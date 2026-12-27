import { describe, expect, it } from 'vitest';
import { computeCostAnalytics } from '@/lib/domain/cost-analytics';
import type {
  FuelLog,
  Renewal,
  ServiceLogItem,
  ServiceLogItemType,
  ServiceLogWithDetails,
  Vehicle,
  VehicleMod,
} from '@/types/domain';

const NOW = '2026-07-15T08:00:00.000Z';

let idCounter = 0;
function nextId(prefix: string): string {
  idCounter += 1;
  return `${prefix}_${idCounter}`;
}

function makeVehicle(overrides: Partial<Vehicle> & Pick<Vehicle, 'id'>): Vehicle {
  return {
    name: `Vehicle ${overrides.id}`,
    make: 'Toyota',
    model: 'Vios',
    year: 2022,
    type: 'car',
    distanceUnit: 'km',
    fuelUnit: 'L',
    currentOdometer: 0,
    odometerUpdatedAt: NOW,
    isArchived: false,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

interface VisitItemInput {
  itemType: ServiceLogItemType;
  name?: string;
  partsCost: number;
  laborCost: number;
}

function makeVisit(params: {
  id?: string;
  vehicleId?: string;
  date: string;
  odometer?: number;
  createdAt?: string;
  totalCost?: number;
  items?: VisitItemInput[];
}): ServiceLogWithDetails {
  const id = params.id ?? nextId('svc');
  const vehicleId = params.vehicleId ?? 'v1';
  const odometer = params.odometer ?? 0;
  const createdAt = params.createdAt ?? NOW;
  const itemInputs = params.items ?? [];

  const items: ServiceLogItem[] = itemInputs.map((item, index) => ({
    id: `${id}_item_${index + 1}`,
    serviceLogId: id,
    vehicleId,
    itemType: item.itemType,
    name: item.name ?? `${item.itemType} item ${index + 1}`,
    partsCost: item.partsCost,
    laborCost: item.laborCost,
  }));

  const totalPartsCost = itemInputs.reduce((sum, item) => sum + item.partsCost, 0);
  const totalLaborCost = itemInputs.reduce((sum, item) => sum + item.laborCost, 0);

  return {
    log: {
      id,
      vehicleId,
      date: params.date,
      odometer,
      title: 'Service visit',
      isDiy: false,
      totalPartsCost,
      totalLaborCost,
      totalCost: params.totalCost ?? totalPartsCost + totalLaborCost,
      createdAt,
      updatedAt: createdAt,
    },
    items,
    attachments: [],
  };
}

function makeFuel(overrides: Partial<FuelLog> & Pick<FuelLog, 'date'>): FuelLog {
  return {
    id: nextId('fuel'),
    vehicleId: 'v1',
    odometer: 0,
    volume: 10,
    pricePerUnit: 60,
    totalCost: 600,
    isFullTank: true,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

function makeRenewal(overrides: Partial<Renewal> & Pick<Renewal, 'cost'>): Renewal {
  return {
    id: nextId('ren'),
    vehicleId: 'v1',
    type: 'registration',
    title: 'Registration',
    expiryDate: '2026-12-31',
    issueDate: null,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

function categoryAmounts(summary: ReturnType<typeof computeCostAnalytics>) {
  return Object.fromEntries(summary.categories.map((category) => [category.key, category.amount]));
}

function categoryPercentages(summary: ReturnType<typeof computeCostAnalytics>) {
  return Object.fromEntries(
    summary.categories.map((category) => [category.key, category.percentage]),
  );
}

describe('computeCostAnalytics', () => {
  it('returns a fully zeroed summary for empty inputs', () => {
    const summary = computeCostAnalytics({
      vehicles: [],
      serviceLogsWithDetails: [],
      fuelLogs: [],
      renewals: [],
      asOfDateIso: '2026-07-15',
    });

    expect(summary.monthSpend).toBe(0);
    expect(summary.yearSpend).toBe(0);
    expect(summary.lifetimeSpend).toBe(0);

    expect(summary.categories).toEqual([
      { key: 'maintenance', label: 'Maintenance', amount: 0, percentage: 0 },
      { key: 'repairs', label: 'Repairs', amount: 0, percentage: 0 },
      { key: 'fuel', label: 'Fuel', amount: 0, percentage: 0 },
      { key: 'paperwork', label: 'Paperwork', amount: 0, percentage: 0 },
    ]);

    expect(summary.monthlyTrend).toHaveLength(6);
    expect(summary.monthlyTrend.map((point) => point.monthKey)).toEqual([
      '2026-02',
      '2026-03',
      '2026-04',
      '2026-05',
      '2026-06',
      '2026-07',
    ]);
    expect(summary.monthlyTrend.map((point) => point.label)).toEqual([
      "Feb '26",
      "Mar '26",
      "Apr '26",
      "May '26",
      "Jun '26",
      "Jul '26",
    ]);
    for (const point of summary.monthlyTrend) {
      expect(point).toMatchObject({
        maintenance: 0,
        repairs: 0,
        fuel: 0,
        paperwork: 0,
        total: 0,
      });
    }

    expect(summary.vehicleCostPerDistance).toEqual([]);
    expect(summary.primaryCostPerDistance).toBeNull();
  });

  it('separates scheduled and repair line items from one bundled service visit', () => {
    const vehicle = makeVehicle({ id: 'v1', currentOdometer: 15_000 });
    const visit = makeVisit({
      vehicleId: 'v1',
      date: '2026-07-10',
      odometer: 14_500,
      // Must be ignored in favour of the line-item sums.
      totalCost: 99_999,
      items: [
        { itemType: 'scheduled', name: 'Oil change', partsCost: 1_500, laborCost: 500 },
        { itemType: 'scheduled', name: 'Cabin filter', partsCost: 800, laborCost: 200 },
        { itemType: 'repair', name: 'Brake pads', partsCost: 2_000, laborCost: 1_000 },
      ],
    });

    const summary = computeCostAnalytics({
      vehicles: [vehicle],
      serviceLogsWithDetails: [visit],
      fuelLogs: [],
      renewals: [],
      asOfDateIso: '2026-07-15',
    });

    expect(summary.monthSpend).toBe(6_000);
    expect(summary.yearSpend).toBe(6_000);
    expect(summary.lifetimeSpend).toBe(6_000);

    expect(categoryAmounts(summary)).toEqual({
      maintenance: 3_000,
      repairs: 3_000,
      fuel: 0,
      paperwork: 0,
    });
    const percentages = categoryPercentages(summary);
    expect(percentages.maintenance).toBeCloseTo(50);
    expect(percentages.repairs).toBeCloseTo(50);
    expect(percentages.fuel).toBe(0);
    expect(percentages.paperwork).toBe(0);

    expect(summary.monthlyTrend[5]).toMatchObject({
      monthKey: '2026-07',
      label: "Jul '26",
      maintenance: 3_000,
      repairs: 3_000,
      fuel: 0,
      paperwork: 0,
      total: 6_000,
    });

    // 14,500 odometer on the visit to 15,000 current odometer.
    expect(summary.vehicleCostPerDistance[0]).toMatchObject({
      vehicleId: 'v1',
      totalSpend: 6_000,
      trackedDistance: 500,
      costPerDistance: 12,
    });
  });

  it('attributes an un-itemized service log total to maintenance', () => {
    const visit = makeVisit({
      vehicleId: 'v1',
      date: '2026-07-10',
      odometer: 1_000,
      totalCost: 2_500,
      items: [],
    });

    const summary = computeCostAnalytics({
      vehicles: [makeVehicle({ id: 'v1', currentOdometer: 1_000 })],
      serviceLogsWithDetails: [visit],
      fuelLogs: [],
      renewals: [],
      asOfDateIso: '2026-07-15',
    });

    expect(categoryAmounts(summary)).toEqual({
      maintenance: 2_500,
      repairs: 0,
      fuel: 0,
      paperwork: 0,
    });
    expect(summary.lifetimeSpend).toBe(2_500);
  });

  it('attributes fuel to fuel and renewals to paperwork using issueDate -> createdAt -> expiryDate', () => {
    const vehicle = makeVehicle({ id: 'v1' });

    const fuel = makeFuel({
      vehicleId: 'v1',
      date: '2026-07-05',
      totalCost: 1_200,
      // createdAt in June must not influence the fuel bucketing.
      createdAt: '2026-06-25T00:00:00.000Z',
    });

    // issueDate wins over createdAt.
    const renewalWithIssueDate = makeRenewal({
      vehicleId: 'v1',
      cost: 3_000,
      issueDate: '2026-07-01',
      createdAt: '2026-06-20T01:02:03.000Z',
      expiryDate: '2026-12-31',
    });

    // No issueDate: falls back to createdAt's date part.
    const renewalWithCreatedAt = makeRenewal({
      vehicleId: 'v1',
      cost: 1_800,
      issueDate: null,
      createdAt: '2026-07-03T02:00:00.000Z',
      expiryDate: '2026-12-31',
    });

    // Empty issueDate and createdAt: falls back to expiryDate.
    const renewalWithExpiryOnly = makeRenewal({
      vehicleId: 'v1',
      cost: 500,
      issueDate: '',
      createdAt: '',
      expiryDate: '2026-05-15',
    });

    const summary = computeCostAnalytics({
      vehicles: [vehicle],
      serviceLogsWithDetails: [],
      fuelLogs: [fuel],
      renewals: [renewalWithIssueDate, renewalWithCreatedAt, renewalWithExpiryOnly],
      asOfDateIso: '2026-07-15',
    });

    expect(summary.monthSpend).toBe(6_000);
    expect(summary.yearSpend).toBe(6_500);
    expect(summary.lifetimeSpend).toBe(6_500);

    expect(categoryAmounts(summary)).toEqual({
      maintenance: 0,
      repairs: 0,
      fuel: 1_200,
      paperwork: 5_300,
    });

    const percentages = categoryPercentages(summary);
    expect(percentages.fuel).toBeCloseTo((1_200 / 6_500) * 100);
    expect(percentages.paperwork).toBeCloseTo((5_300 / 6_500) * 100);

    const trendByMonth = Object.fromEntries(summary.monthlyTrend.map((point) => [point.monthKey, point]));

    // 2026-05 only receives the expiry-dated renewal.
    expect(trendByMonth['2026-05']).toMatchObject({
      fuel: 0,
      paperwork: 500,
      total: 500,
    });
    // June is empty: the issueDated renewal must not leak into its createdAt month.
    expect(trendByMonth['2026-06']).toMatchObject({
      maintenance: 0,
      repairs: 0,
      fuel: 0,
      paperwork: 0,
      total: 0,
    });
    // July: fuel 1,200 + issueDated renewal 3,000 + createdAt-dated renewal 1,800.
    expect(trendByMonth['2026-07']).toMatchObject({
      fuel: 1_200,
      paperwork: 4_800,
      total: 6_000,
    });
  });

  it('computes month, year, and lifetime spend boundaries across years', () => {
    const vehicle = makeVehicle({ id: 'v1' });
    const fuelLogs = [
      makeFuel({
        vehicleId: 'v1',
        date: '2026-02-03',
        totalCost: 100,
        createdAt: '2025-01-01T00:00:00.000Z',
      }),
      makeFuel({
        vehicleId: 'v1',
        date: '2026-01-20',
        totalCost: 200,
        createdAt: '2026-02-10T00:00:00.000Z',
      }),
      makeFuel({
        vehicleId: 'v1',
        date: '2025-12-20',
        totalCost: 400,
        // createdAt in 2026 must not pull this record into 2026's year total.
        createdAt: '2026-02-10T00:00:00.000Z',
      }),
      makeFuel({ vehicleId: 'v1', date: '2025-11-05', totalCost: 800 }),
      makeFuel({ vehicleId: 'v1', date: '2024-06-15', totalCost: 1_600 }),
    ];

    const summary = computeCostAnalytics({
      vehicles: [vehicle],
      serviceLogsWithDetails: [],
      fuelLogs,
      renewals: [],
      asOfDateIso: '2026-02-15',
    });

    // Only the 2026-02 record.
    expect(summary.monthSpend).toBe(100);
    // 2026-02 + 2026-01.
    expect(summary.yearSpend).toBe(300);
    // Everything, including prior years.
    expect(summary.lifetimeSpend).toBe(3_100);
    expect(categoryAmounts(summary).fuel).toBe(3_100);
    expect(categoryPercentages(summary).fuel).toBeCloseTo(100);
  });

  it('excludes archived vehicles by default and can scope to a single vehicle', () => {
    const v1 = makeVehicle({ id: 'v1', currentOdometer: 1_000 });
    const v2 = makeVehicle({ id: 'v2', currentOdometer: 2_000 });
    const v3Archived = makeVehicle({ id: 'v3', currentOdometer: 3_000, isArchived: true });

    const serviceLogs = [
      makeVisit({
        vehicleId: 'v1',
        date: '2026-07-01',
        odometer: 900,
        items: [{ itemType: 'scheduled', partsCost: 300, laborCost: 200 }],
      }),
      makeVisit({
        vehicleId: 'v3',
        date: '2026-07-01',
        odometer: 2_900,
        items: [{ itemType: 'repair', partsCost: 900, laborCost: 100 }],
      }),
    ];
    const fuelLogs = [
      makeFuel({ vehicleId: 'v1', date: '2026-07-02', odometer: 1_000, totalCost: 100 }),
      makeFuel({ vehicleId: 'v2', date: '2026-07-02', odometer: 1_950, totalCost: 200 }),
      makeFuel({ vehicleId: 'v3', date: '2026-07-02', odometer: 2_950, totalCost: 400 }),
    ];
    const renewals = [
      makeRenewal({ vehicleId: 'v2', cost: 50, issueDate: '2026-07-04' }),
      makeRenewal({ vehicleId: 'v3', cost: 75, issueDate: '2026-07-04' }),
    ];

    const baseInput = {
      vehicles: [v1, v2, v3Archived],
      serviceLogsWithDetails: serviceLogs,
      fuelLogs,
      renewals,
      asOfDateIso: '2026-07-15',
    };

    const garage = computeCostAnalytics(baseInput);
    // v1: 500 + 100 = 600; v2: 200 + 50 = 250; archived v3 excluded.
    expect(garage.lifetimeSpend).toBe(850);
    expect(garage.monthSpend).toBe(850);
    expect(garage.yearSpend).toBe(850);
    expect(garage.vehicleCostPerDistance.map((entry) => entry.vehicleId)).toEqual(['v1', 'v2']);
    expect(garage.vehicleCostPerDistance[0]).toMatchObject({
      vehicleName: 'Vehicle v1',
      distanceUnit: 'km',
      totalSpend: 600,
      trackedDistance: 100,
      costPerDistance: 6,
    });
    expect(garage.vehicleCostPerDistance[1]).toMatchObject({
      totalSpend: 250,
      trackedDistance: 50,
      costPerDistance: 5,
    });
    // Weighted across vehicles: (600 + 250) / (100 + 50).
    expect(garage.primaryCostPerDistance).toEqual({ value: 850 / 150, unit: 'km' });

    // Empty / null vehicleId behaves like the garage-wide view.
    const emptyScope = computeCostAnalytics({ ...baseInput, vehicleId: '' });
    expect(emptyScope.lifetimeSpend).toBe(850);
    expect(emptyScope.vehicleCostPerDistance.map((entry) => entry.vehicleId)).toEqual(['v1', 'v2']);
    const nullScope = computeCostAnalytics({ ...baseInput, vehicleId: null });
    expect(nullScope.lifetimeSpend).toBe(850);
    expect(nullScope.primaryCostPerDistance).toEqual({ value: 850 / 150, unit: 'km' });

    const v1Only = computeCostAnalytics({ ...baseInput, vehicleId: 'v1' });
    expect(v1Only.lifetimeSpend).toBe(600);
    expect(v1Only.monthSpend).toBe(600);
    expect(v1Only.yearSpend).toBe(600);
    expect(v1Only.categories).toHaveLength(4);
    expect(categoryAmounts(v1Only)).toEqual({
      maintenance: 500,
      repairs: 0,
      fuel: 100,
      paperwork: 0,
    });
    expect(v1Only.vehicleCostPerDistance).toHaveLength(1);
    expect(v1Only.vehicleCostPerDistance[0]).toMatchObject({
      vehicleId: 'v1',
      totalSpend: 600,
      trackedDistance: 100,
      costPerDistance: 6,
    });
    expect(v1Only.primaryCostPerDistance).toEqual({ value: 6, unit: 'km' });

    const v2Only = computeCostAnalytics({ ...baseInput, vehicleId: 'v2' });
    expect(v2Only.lifetimeSpend).toBe(250);
    expect(categoryAmounts(v2Only)).toEqual({
      maintenance: 0,
      repairs: 0,
      fuel: 200,
      paperwork: 50,
    });
    expect(v2Only.vehicleCostPerDistance).toHaveLength(1);
    expect(v2Only.vehicleCostPerDistance[0]).toMatchObject({ vehicleId: 'v2', totalSpend: 250 });
    expect(v2Only.primaryCostPerDistance).toEqual({ value: 5, unit: 'km' });

    // Explicitly selecting an archived vehicle still includes it and its records.
    const archivedScope = computeCostAnalytics({ ...baseInput, vehicleId: 'v3' });
    expect(archivedScope.lifetimeSpend).toBe(1_475); // 1,000 service + 400 fuel + 75 renewal
    expect(archivedScope.vehicleCostPerDistance).toHaveLength(1);
    expect(archivedScope.vehicleCostPerDistance[0]).toMatchObject({
      vehicleId: 'v3',
      totalSpend: 1_475,
      trackedDistance: 100,
      costPerDistance: 14.75,
    });
    expect(archivedScope.primaryCostPerDistance).toEqual({ value: 14.75, unit: 'km' });
  });

  it('computes tracked distance and cost per distance per vehicle and returns null primary for mixed units', () => {
    const v1 = makeVehicle({
      id: 'v1',
      name: 'Daily Driver',
      distanceUnit: 'km',
      currentOdometer: 2_000,
    });
    const v2 = makeVehicle({
      id: 'v2',
      name: 'Weekend Truck',
      distanceUnit: 'mi',
      currentOdometer: 5_000,
    });
    const v3 = makeVehicle({
      id: 'v3',
      name: 'Single Reading',
      distanceUnit: 'km',
      currentOdometer: 8_000,
    });

    const serviceLogs = [
      makeVisit({
        vehicleId: 'v1',
        date: '2026-07-01',
        odometer: 1_000,
        items: [{ itemType: 'scheduled', partsCost: 1_500, laborCost: 500 }],
      }),
      makeVisit({
        vehicleId: 'v2',
        date: '2026-07-01',
        odometer: 4_000,
        items: [{ itemType: 'repair', partsCost: 200, laborCost: 0 }],
      }),
    ];
    const fuelLogs = [
      makeFuel({ vehicleId: 'v1', date: '2026-07-02', odometer: 1_500, totalCost: 1_000 }),
      makeFuel({ vehicleId: 'v2', date: '2026-07-02', odometer: 4_000, totalCost: 800 }),
      makeFuel({ vehicleId: 'v3', date: '2026-07-02', odometer: 8_000, totalCost: 400 }),
    ];

    const summary = computeCostAnalytics({
      vehicles: [v1, v2, v3],
      serviceLogsWithDetails: serviceLogs,
      fuelLogs,
      renewals: [],
      asOfDateIso: '2026-07-15',
    });

    expect(summary.vehicleCostPerDistance).toEqual([
      {
        vehicleId: 'v1',
        vehicleName: 'Daily Driver',
        distanceUnit: 'km',
        totalSpend: 3_000,
        trackedDistance: 1_000, // 1,000 -> 2,000
        costPerDistance: 3,
      },
      {
        vehicleId: 'v2',
        vehicleName: 'Weekend Truck',
        distanceUnit: 'mi',
        totalSpend: 1_000,
        trackedDistance: 1_000, // 4,000 -> 5,000
        costPerDistance: 1,
      },
      {
        vehicleId: 'v3',
        vehicleName: 'Single Reading',
        distanceUnit: 'km',
        totalSpend: 400,
        trackedDistance: null, // only one distinct reading (8,000)
        costPerDistance: null,
      },
    ]);

    // km + mi cannot be combined, and v3 has no distance to contribute.
    expect(summary.primaryCostPerDistance).toBeNull();
    expect(summary.lifetimeSpend).toBe(4_400);
  });

  it('returns a distance-weighted primary cost per distance when all tracked vehicles share a unit', () => {
    const v1 = makeVehicle({ id: 'v1', distanceUnit: 'km', currentOdometer: 2_000 });
    const v2 = makeVehicle({ id: 'v2', distanceUnit: 'km', currentOdometer: 2_500 });
    const v3 = makeVehicle({ id: 'v3', distanceUnit: 'km', currentOdometer: 4_000 });

    const summary = computeCostAnalytics({
      vehicles: [v1, v2, v3],
      serviceLogsWithDetails: [
        makeVisit({
          vehicleId: 'v1',
          date: '2026-07-01',
          odometer: 1_000,
          items: [{ itemType: 'scheduled', partsCost: 2_500, laborCost: 500 }],
        }),
      ],
      fuelLogs: [
        // v2: 2,000 -> 2,500 = 500 km, 1,000 spend.
        makeFuel({ vehicleId: 'v2', date: '2026-07-02', odometer: 2_000, totalCost: 1_000 }),
        // v3 has spend but a single odometer reading (no tracked distance).
        makeFuel({ vehicleId: 'v3', date: '2026-07-02', odometer: 4_000, totalCost: 750 }),
      ],
      renewals: [],
      asOfDateIso: '2026-07-15',
    });

    expect(summary.vehicleCostPerDistance[0]).toMatchObject({
      vehicleId: 'v1',
      totalSpend: 3_000,
      trackedDistance: 1_000,
      costPerDistance: 3,
    });
    expect(summary.vehicleCostPerDistance[1]).toMatchObject({
      vehicleId: 'v2',
      totalSpend: 1_000,
      trackedDistance: 500,
      costPerDistance: 2,
    });
    expect(summary.vehicleCostPerDistance[2]).toMatchObject({
      vehicleId: 'v3',
      totalSpend: 750,
      trackedDistance: null,
      costPerDistance: null,
    });

    // Weighted average: (3,000 + 1,000) / (1,000 + 500), excluding v3.
    expect(summary.primaryCostPerDistance).toEqual({
      value: 4_000 / 1_500,
      unit: 'km',
    });
  });

  it('ignores negative and non-finite odometers when tracking distance', () => {
    const v1 = makeVehicle({ id: 'v1', distanceUnit: 'km', currentOdometer: -50 });
    const v2 = makeVehicle({ id: 'v2', distanceUnit: 'km', currentOdometer: -1 });

    const summary = computeCostAnalytics({
      vehicles: [v1, v2],
      serviceLogsWithDetails: [
        makeVisit({
          vehicleId: 'v1',
          date: '2026-07-01',
          odometer: 1_000,
          items: [{ itemType: 'scheduled', partsCost: 400, laborCost: 0 }],
        }),
        makeVisit({
          vehicleId: 'v1',
          date: '2026-07-05',
          odometer: 1_200,
          totalCost: 600,
          items: [],
        }),
      ],
      fuelLogs: [
        makeFuel({ vehicleId: 'v1', date: '2026-07-02', odometer: Number.NaN, totalCost: 300 }),
        makeFuel({ vehicleId: 'v1', date: '2026-07-03', odometer: -10, totalCost: 200 }),
        makeFuel({ vehicleId: 'v2', date: '2026-07-03', odometer: Number.NaN, totalCost: 100 }),
      ],
      renewals: [],
      asOfDateIso: '2026-07-15',
    });

    expect(summary.vehicleCostPerDistance[0]).toMatchObject({
      vehicleId: 'v1',
      totalSpend: 1_500,
      trackedDistance: 200, // 1,000 -> 1,200 (negative/NaN odometers ignored)
      costPerDistance: 7.5,
    });
    expect(summary.vehicleCostPerDistance[1]).toMatchObject({
      vehicleId: 'v2',
      totalSpend: 100,
      trackedDistance: null,
      costPerDistance: null,
    });
    // v2 is not eligible, so the primary figure reflects v1 alone.
    expect(summary.primaryCostPerDistance).toEqual({ value: 7.5, unit: 'km' });
  });

  it('builds a 6-month trend spanning a year boundary ending on the as-of month', () => {
    const vehicle = makeVehicle({ id: 'v1' });
    const serviceLogs = [
      // Before the 6-month window.
      makeVisit({
        vehicleId: 'v1',
        date: '2025-08-20',
        odometer: 10,
        items: [{ itemType: 'scheduled', partsCost: 999, laborCost: 0 }],
      }),
      // 2025-09: maintenance 500, repairs 300.
      makeVisit({
        vehicleId: 'v1',
        date: '2025-09-05',
        odometer: 20,
        items: [
          { itemType: 'scheduled', partsCost: 400, laborCost: 100 },
          { itemType: 'repair', partsCost: 250, laborCost: 50 },
        ],
      }),
      // 2025-12: repairs 700.
      makeVisit({
        vehicleId: 'v1',
        date: '2025-12-25',
        odometer: 30,
        items: [{ itemType: 'repair', partsCost: 700, laborCost: 0 }],
      }),
      // 2026-02: maintenance 1,000.
      makeVisit({
        vehicleId: 'v1',
        date: '2026-02-10',
        odometer: 40,
        items: [{ itemType: 'scheduled', partsCost: 1_000, laborCost: 0 }],
      }),
      // After the as-of month.
      makeVisit({
        vehicleId: 'v1',
        date: '2026-03-01',
        odometer: 50,
        items: [{ itemType: 'scheduled', partsCost: 2_000, laborCost: 0 }],
      }),
    ];
    const fuelLogs = [
      makeFuel({ vehicleId: 'v1', date: '2025-11-11', odometer: 35, totalCost: 800 }),
    ];
    const renewals = [
      makeRenewal({ vehicleId: 'v1', issueDate: '2026-01-15', cost: 1_200 }),
      makeRenewal({ vehicleId: 'v1', issueDate: '2026-02-20', cost: 300 }),
    ];

    const summary = computeCostAnalytics({
      vehicles: [vehicle],
      serviceLogsWithDetails: serviceLogs,
      fuelLogs,
      renewals,
      asOfDateIso: '2026-02-15',
    });

    expect(summary.monthlyTrend).toHaveLength(6);
    expect(summary.monthlyTrend.map((point) => point.monthKey)).toEqual([
      '2025-09',
      '2025-10',
      '2025-11',
      '2025-12',
      '2026-01',
      '2026-02',
    ]);
    expect(summary.monthlyTrend.map((point) => point.label)).toEqual([
      "Sep '25",
      "Oct '25",
      "Nov '25",
      "Dec '25",
      "Jan '26",
      "Feb '26",
    ]);

    expect(summary.monthlyTrend).toEqual([
      {
        monthKey: '2025-09',
        label: "Sep '25",
        maintenance: 500,
        repairs: 300,
        fuel: 0,
        paperwork: 0,
        total: 800,
      },
      {
        monthKey: '2025-10',
        label: "Oct '25",
        maintenance: 0,
        repairs: 0,
        fuel: 0,
        paperwork: 0,
        total: 0,
      },
      {
        monthKey: '2025-11',
        label: "Nov '25",
        maintenance: 0,
        repairs: 0,
        fuel: 800,
        paperwork: 0,
        total: 800,
      },
      {
        monthKey: '2025-12',
        label: "Dec '25",
        maintenance: 0,
        repairs: 700,
        fuel: 0,
        paperwork: 0,
        total: 700,
      },
      {
        monthKey: '2026-01',
        label: "Jan '26",
        maintenance: 0,
        repairs: 0,
        fuel: 0,
        paperwork: 1_200,
        total: 1_200,
      },
      {
        monthKey: '2026-02',
        label: "Feb '26",
        maintenance: 1_000,
        repairs: 0,
        fuel: 0,
        paperwork: 300,
        total: 1_300,
      },
    ]);

    expect(summary.monthSpend).toBe(1_300);
    expect(summary.yearSpend).toBe(4_500); // Jan 1,200 + Feb 1,300 + Mar 2,000
    expect(summary.lifetimeSpend).toBe(7_799); // includes out-of-window Aug 2025 & Mar 2026
  });

  it('respects custom trendMonths and clamps it to at least 1', () => {
    const vehicle = makeVehicle({ id: 'v1' });
    const serviceLogs = [
      makeVisit({
        vehicleId: 'v1',
        date: '2025-08-20',
        odometer: 10,
        items: [{ itemType: 'scheduled', partsCost: 999, laborCost: 0 }],
      }),
      makeVisit({
        vehicleId: 'v1',
        date: '2026-02-10',
        odometer: 20,
        items: [{ itemType: 'scheduled', partsCost: 1_000, laborCost: 0 }],
      }),
    ];
    const baseInput = {
      vehicles: [vehicle],
      serviceLogsWithDetails: serviceLogs,
      fuelLogs: [],
      renewals: [],
      asOfDateIso: '2026-02-15',
    };

    const twelveMonths = computeCostAnalytics({ ...baseInput, trendMonths: 12 });
    expect(twelveMonths.monthlyTrend).toHaveLength(12);
    expect(twelveMonths.monthlyTrend[0]?.monthKey).toBe('2025-03');
    expect(twelveMonths.monthlyTrend[11]?.monthKey).toBe('2026-02');
    expect(twelveMonths.monthlyTrend.find((point) => point.monthKey === '2025-08')?.total).toBe(
      999,
    );

    const oneMonth = computeCostAnalytics({ ...baseInput, trendMonths: 1 });
    expect(oneMonth.monthlyTrend).toEqual([
      {
        monthKey: '2026-02',
        label: "Feb '26",
        maintenance: 1_000,
        repairs: 0,
        fuel: 0,
        paperwork: 0,
        total: 1_000,
      },
    ]);

    for (const requested of [0, -4, 0.5]) {
      const clamped = computeCostAnalytics({ ...baseInput, trendMonths: requested });
      expect(clamped.monthlyTrend).toHaveLength(1);
      expect(clamped.monthlyTrend[0]?.monthKey).toBe('2026-02');
      expect(clamped.monthlyTrend[0]?.total).toBe(1_000);
    }
  });
});

function makeMod(overrides: Partial<VehicleMod> & Pick<VehicleMod, 'id'>): VehicleMod {
  return {
    vehicleId: 'v1',
    name: `Mod ${overrides.id}`,
    category: 'exterior',
    date: '2026-07-10',
    odometer: 0,
    cost: 1_000,
    isDiy: false,
    status: 'installed',
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

describe('computeCostAnalytics — vehicle mods toggle', () => {
  const vehicle = makeVehicle({ id: 'v1', currentOdometer: 15_000 });

  const baseVisit = makeVisit({
    vehicleId: 'v1',
    date: '2026-07-10',
    odometer: 14_500,
    items: [
      { itemType: 'scheduled', name: 'Oil change', partsCost: 1_500, laborCost: 500 },
      { itemType: 'repair', name: 'Brake pads', partsCost: 2_000, laborCost: 1_000 },
    ],
  });

  const fuel = makeFuel({ vehicleId: 'v1', date: '2026-07-05', totalCost: 1_200, odometer: 14_800 });
  const renewal = makeRenewal({
    vehicleId: 'v1',
    cost: 3_000,
    issueDate: '2026-07-01',
  });
  const mods: VehicleMod[] = [
    makeMod({ id: 'm1', vehicleId: 'v1', cost: 8_500, date: '2026-07-09', status: 'installed' }),
    makeMod({ id: 'm2', vehicleId: 'v1', cost: 4_500, date: '2026-07-09', status: 'planned' }),
    makeMod({ id: 'm3', vehicleId: 'v1', cost: 2_000, date: '2026-07-09', status: 'removed' }),
  ];

  const baseParams = {
    vehicles: [vehicle],
    serviceLogsWithDetails: [baseVisit],
    fuelLogs: [fuel],
    renewals: [renewal],
    vehicleMods: mods,
    asOfDateIso: '2026-07-15',
  };

  it('keeps Phase 1 totals, categories, and trend identical by default (includeMods false)', () => {
    const summary = computeCostAnalytics(baseParams);

    // Phase 1 total: maintenance 2,000 + repairs 3,000 + fuel 1,200 + paperwork 3,000.
    expect(summary.monthSpend).toBe(9_200);
    expect(summary.yearSpend).toBe(9_200);
    expect(summary.lifetimeSpend).toBe(9_200);
    expect(summary.modsSpend).toBe(8_500);
    expect(summary.categories).toEqual([
      { key: 'maintenance', label: 'Maintenance', amount: 2_000, percentage: (2_000 / 9_200) * 100 },
      { key: 'repairs', label: 'Repairs', amount: 3_000, percentage: (3_000 / 9_200) * 100 },
      { key: 'fuel', label: 'Fuel', amount: 1_200, percentage: (1_200 / 9_200) * 100 },
      { key: 'paperwork', label: 'Paperwork', amount: 3_000, percentage: (3_000 / 9_200) * 100 },
    ]);
    const july = summary.monthlyTrend.find((point) => point.monthKey === '2026-07');
    expect(july).toEqual({
      monthKey: '2026-07',
      label: "Jul '26",
      maintenance: 2_000,
      repairs: 3_000,
      fuel: 1_200,
      paperwork: 3_000,
      total: 9_200,
    });
    expect(summary.vehicleCostPerDistance[0]?.totalSpend).toBe(9_200);
    expect(summary.vehicleCostPerDistance[0]?.costPerDistance).toBeCloseTo(9_200 / 500);
  });

  it('includes only installed mods in totals, categories, trend, and cost-per-distance when enabled', () => {
    const summary = computeCostAnalytics({ ...baseParams, includeMods: true });

    expect(summary.modsSpend).toBe(8_500);
    expect(summary.monthSpend).toBe(9_200 + 8_500);
    expect(summary.yearSpend).toBe(9_200 + 8_500);
    expect(summary.lifetimeSpend).toBe(9_200 + 8_500);

    const categories = Object.fromEntries(
      summary.categories.map((category) => [category.key, category.amount]),
    );
    expect(summary.categories).toHaveLength(5);
    expect(summary.categories[4]).toMatchObject({ key: 'mods', label: 'Mods & Upgrades', amount: 8_500 });
    expect(categories).toEqual({
      maintenance: 2_000,
      repairs: 3_000,
      fuel: 1_200,
      paperwork: 3_000,
      mods: 8_500,
    });

    const july = summary.monthlyTrend.find((point) => point.monthKey === '2026-07');
    expect(july).toMatchObject({ mods: 8_500, total: 9_200 + 8_500 });
    // Other months carry a zeroed mods field when mods are enabled.
    const june = summary.monthlyTrend.find((point) => point.monthKey === '2026-06');
    expect(june).toMatchObject({ mods: 0, total: 0 });

    expect(summary.vehicleCostPerDistance[0]?.totalSpend).toBe(9_200 + 8_500);
    expect(summary.vehicleCostPerDistance[0]?.costPerDistance).toBeCloseTo((9_200 + 8_500) / 500);
  });

  it('scopes mods by vehicle and excludes archived vehicles in garage scope', () => {
    const v2 = makeVehicle({ id: 'v2', name: 'Second car', currentOdometer: 5_000 });
    const archived = makeVehicle({ id: 'v3', name: 'Sold car', isArchived: true, currentOdometer: 1_000 });
    const scopedMods: VehicleMod[] = [
      makeMod({ id: 'm1', vehicleId: 'v1', cost: 1_000 }),
      makeMod({ id: 'm2', vehicleId: 'v2', cost: 2_000 }),
      makeMod({ id: 'm3', vehicleId: 'v3', cost: 4_000 }),
    ];
    const params = {
      vehicles: [vehicle, v2, archived],
      serviceLogsWithDetails: [],
      fuelLogs: [],
      renewals: [],
      vehicleMods: scopedMods,
    };

    const garage = computeCostAnalytics(params);
    expect(garage.modsSpend).toBe(3_000);
    expect(garage.lifetimeSpend).toBe(0);

    const v1Only = computeCostAnalytics({ ...params, vehicleId: 'v1' });
    expect(v1Only.modsSpend).toBe(1_000);
    expect(v1Only.categories).toHaveLength(4);

    const v1WithMods = computeCostAnalytics({ ...params, vehicleId: 'v1', includeMods: true });
    expect(v1WithMods.lifetimeSpend).toBe(1_000);
    expect(v1WithMods.categories.find((category) => category.key === 'mods')?.amount).toBe(1_000);

    const v2WithMods = computeCostAnalytics({ ...params, vehicleId: 'v2', includeMods: true });
    expect(v2WithMods.lifetimeSpend).toBe(2_000);
    expect(v2WithMods.modsSpend).toBe(2_000);
  });
});
