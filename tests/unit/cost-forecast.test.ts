import { describe, expect, it } from 'vitest';
import { computeCostForecast } from '@/lib/domain/cost-forecast';
import type {
  AppSettings,
  MaintenanceItem,
  Renewal,
  ServiceLogItem,
  ServiceLogWithDetails,
  Vehicle,
} from '@/types/domain';
import { DEFAULT_APP_SETTINGS } from '@/types/domain';

const NOW = '2026-07-15T08:00:00.000Z';
const AS_OF = '2026-07-15';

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
    currentOdometer: 10_000,
    odometerUpdatedAt: NOW,
    estimatedDailyUsage: null,
    isArchived: false,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

function makeMaintenance(
  overrides: Partial<MaintenanceItem> & Pick<MaintenanceItem, 'id' | 'vehicleId'>,
): MaintenanceItem {
  return {
    name: `Maintenance ${overrides.id}`,
    category: 'fluid',
    intervalDistance: null,
    intervalMonths: 6,
    lastDoneDate: '2026-01-20',
    lastDoneOdometer: null,
    warningDistance: 500,
    warningDays: 14,
    isActive: true,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

function makeVisitItem(
  maintenanceItemId: string | null,
  partsCost: number,
  laborCost: number,
): ServiceLogItem {
  return {
    id: nextId('sli'),
    serviceLogId: nextId('log'),
    vehicleId: 'v1',
    maintenanceItemId,
    itemType: 'scheduled',
    name: 'Service item',
    partsCost,
    laborCost,
  };
}

function makeVisit(
  vehicleId: string,
  date: string,
  items: ServiceLogItem[],
): ServiceLogWithDetails {
  const id = nextId('log');
  return {
    log: {
      id,
      vehicleId,
      date,
      odometer: 10_000,
      title: 'Service visit',
      isDiy: false,
      totalPartsCost: items.reduce((sum, item) => sum + item.partsCost, 0),
      totalLaborCost: items.reduce((sum, item) => sum + item.laborCost, 0),
      totalCost: items.reduce((sum, item) => sum + item.partsCost + item.laborCost, 0),
      createdAt: NOW,
      updatedAt: NOW,
    },
    items: items.map((item) => ({ ...item, serviceLogId: id })),
    attachments: [],
  };
}

function makeRenewal(
  overrides: Partial<Renewal> & Pick<Renewal, 'id' | 'vehicleId'>,
): Renewal {
  return {
    type: 'registration',
    title: `Renewal ${overrides.id}`,
    expiryDate: '2026-08-15',
    cost: 2_300,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

const settings: AppSettings = { ...DEFAULT_APP_SETTINGS };

function baseParams(overrides: Record<string, unknown> = {}) {
  const vehicle = makeVehicle({ id: 'v1', name: 'Toyota Vios' });
  return {
    vehicles: [vehicle],
    maintenanceItems: [] as MaintenanceItem[],
    serviceLogsWithDetails: [] as ServiceLogWithDetails[],
    renewals: [] as Renewal[],
    settings,
    horizonMonths: 3 as const,
    asOfDateIso: AS_OF,
    ...overrides,
  };
}

describe('computeCostForecast — horizon and scoping', () => {
  it('builds exactly horizonMonths buckets starting at the as-of month and computes the horizon end date', () => {
    const three = computeCostForecast(baseParams({ horizonMonths: 3 }));
    expect(three.horizonMonths).toBe(3);
    expect(three.asOfDateIso).toBe(AS_OF);
    expect(three.horizonEndDateIso).toBe('2026-09-30');
    expect(three.monthlyBreakdown.map((bucket) => bucket.monthKey)).toEqual([
      '2026-07',
      '2026-08',
      '2026-09',
    ]);
    expect(three.monthlyBreakdown.map((bucket) => bucket.label)).toEqual([
      "Jul '26",
      "Aug '26",
      "Sep '26",
    ]);

    const six = computeCostForecast(baseParams({ horizonMonths: 6 }));
    expect(six.monthlyBreakdown).toHaveLength(6);
    expect(six.horizonEndDateIso).toBe('2026-12-31');
    expect(six.monthlyBreakdown[5]?.monthKey).toBe('2026-12');

    const twelve = computeCostForecast(baseParams({ horizonMonths: 12 }));
    expect(twelve.monthlyBreakdown).toHaveLength(12);
    expect(twelve.horizonEndDateIso).toBe('2027-06-30');
    expect(twelve.monthlyBreakdown[11]?.monthKey).toBe('2027-06');
  });

  it('includes only active maintenance items, due within horizon, and excludes inactive or out-of-horizon ones', () => {
    const vehicle = makeVehicle({ id: 'v1' });
    const inHorizon = makeMaintenance({
      id: 'm_in',
      vehicleId: 'v1',
      name: 'Oil change',
      lastDoneDate: '2026-05-20',
      intervalMonths: 3,
    });
    const outOfHorizon = makeMaintenance({
      id: 'm_out',
      vehicleId: 'v1',
      name: 'Way later',
      lastDoneDate: '2026-06-01',
      intervalMonths: 6, // 2026-12-01
    });
    const inactive = makeMaintenance({
      id: 'm_inactive',
      vehicleId: 'v1',
      name: 'Inactive',
      lastDoneDate: '2026-04-01',
      intervalMonths: 3,
      isActive: false,
    });
    const noBaseline = makeMaintenance({
      id: 'm_none',
      vehicleId: 'v1',
      name: 'No baseline',
      lastDoneDate: null,
      intervalMonths: 6,
    });

    const summary = computeCostForecast(
      baseParams({
        vehicles: [vehicle],
        maintenanceItems: [inHorizon, outOfHorizon, inactive, noBaseline],
      }),
    );
    expect(summary.items).toHaveLength(1);
    expect(summary.items[0]).toMatchObject({
      id: 'maintenance:m_in',
      sourceId: 'm_in',
      title: 'Oil change',
      dueDate: '2026-08-20',
      monthKey: '2026-08',
      isOverdue: false,
    });
  });

  it('uses the earliest due date between scheduled nextDueDate and usage-projected date', () => {
    const vehicle = makeVehicle({
      id: 'v1',
      currentOdometer: 10_000,
      estimatedDailyUsage: 10,
    });
    // Distance-only item: 500 km remaining at 10 km/day -> 50 days -> 2026-09-03.
    const usageOnly = makeMaintenance({
      id: 'm_usage',
      vehicleId: 'v1',
      name: 'Tire rotation',
      intervalMonths: null,
      intervalDistance: 1_000,
      lastDoneOdometer: 9_500,
      lastDoneDate: null,
    });
    // Both axes: time due 2026-07-20 (earlier) vs distance due ~2026-09-03.
    const bothAxes = makeMaintenance({
      id: 'm_both',
      vehicleId: 'v1',
      name: 'Both axes',
      intervalMonths: 6,
      lastDoneDate: '2026-01-20',
      intervalDistance: 1_000,
      lastDoneOdometer: 9_500,
    });

    const summary = computeCostForecast(
      baseParams({
        vehicles: [vehicle],
        maintenanceItems: [usageOnly, bothAxes],
      }),
    );
    const usageItem = summary.items.find((item) => item.sourceId === 'm_usage');
    expect(usageItem?.dueDate).toBe('2026-09-03');
    expect(usageItem?.monthKey).toBe('2026-09');
    const bothItem = summary.items.find((item) => item.sourceId === 'm_both');
    expect(bothItem?.dueDate).toBe('2026-07-20');
    expect(bothItem?.monthKey).toBe('2026-07');
  });

  it('places overdue items in the first bucket with the real past due date', () => {
    const vehicle = makeVehicle({ id: 'v1' });
    const overdueItem = makeMaintenance({
      id: 'm_overdue',
      vehicleId: 'v1',
      name: 'Brake fluid',
      lastDoneDate: '2025-12-01',
      intervalMonths: 6, // 2026-06-01 (overdue vs 2026-07-15)
      estimatedCost: 1_200,
    });
    const overdueRenewal = makeRenewal({
      id: 'r_overdue',
      vehicleId: 'v1',
      title: 'LTO Registration',
      expiryDate: '2026-06-30',
      cost: 2_300,
    });

    const summary = computeCostForecast(
      baseParams({
        vehicles: [vehicle],
        maintenanceItems: [overdueItem],
        renewals: [overdueRenewal],
      }),
    );
    expect(summary.items).toHaveLength(2);
    for (const item of summary.items) {
      expect(item.isOverdue).toBe(true);
      expect(item.monthKey).toBe('2026-07');
    }
    expect(summary.items.find((item) => item.kind === 'maintenance')?.dueDate).toBe('2026-06-01');
    expect(summary.items.find((item) => item.kind === 'renewal')?.dueDate).toBe('2026-06-30');
    expect(summary.monthlyBreakdown[0]).toMatchObject({
      monthKey: '2026-07',
      maintenanceCost: 1_200,
      renewalCost: 2_300,
      totalCost: 3_500,
      itemCount: 2,
    });
    expect(summary.monthlyBreakdown[1]?.itemCount).toBe(0);
  });

  it('scopes to non-archived vehicles in garage mode and to a single vehicle when vehicleId is set', () => {
    const active = makeVehicle({ id: 'v1', name: 'Active' });
    const archived = makeVehicle({ id: 'v2', name: 'Archived', isArchived: true });

    const items = [
      makeMaintenance({ id: 'm1', vehicleId: 'v1', estimatedCost: 1000 }),
      makeMaintenance({ id: 'm2', vehicleId: 'v2', estimatedCost: 2000 }),
    ];
    const renewals = [
      makeRenewal({ id: 'r1', vehicleId: 'v1', cost: 300 }),
      makeRenewal({ id: 'r2', vehicleId: 'v2', cost: 400 }),
    ];

    const garage = computeCostForecast(
      baseParams({ vehicles: [active, archived], maintenanceItems: items, renewals }),
    );
    expect(garage.items.map((item) => item.sourceId).sort()).toEqual(['m1', 'r1']);
    expect(garage.items.every((item) => item.vehicleName === 'Active')).toBe(true);

    const archivedOnly = computeCostForecast(
      baseParams({
        vehicles: [active, archived],
        maintenanceItems: items,
        renewals,
        vehicleId: 'v2',
      }),
    );
    expect(archivedOnly.items.map((item) => item.sourceId).sort()).toEqual(['m2', 'r2']);
    expect(archivedOnly.items.every((item) => item.vehicleName === 'Archived')).toBe(true);
  });
});

describe('computeCostForecast — strict real-cost rules', () => {
  it('uses explicit estimate, then historical mean, then unestimated (never fabricates a cost)', () => {
    const vehicle = makeVehicle({ id: 'v1' });
    const explicit = makeMaintenance({
      id: 'm_explicit',
      vehicleId: 'v1',
      name: 'Explicit estimate',
      estimatedCost: 1_500,
    });
    const historical = makeMaintenance({
      id: 'm_historical',
      vehicleId: 'v1',
      name: 'Historical average',
    });
    const unestimated = makeMaintenance({
      id: 'm_unestimated',
      vehicleId: 'v1',
      name: 'No estimate',
    });
    const zeroEstimate = makeMaintenance({
      id: 'm_zero',
      vehicleId: 'v1',
      name: 'Free check',
      estimatedCost: 0,
    });

    const visits = [
      makeVisit('v1', '2026-01-10', [
        makeVisitItem('m_historical', 1_000, 500), // 1,500
        makeVisitItem('m_explicit', 5_000, 1_000), // history ignored for explicit
      ]),
      makeVisit('v1', '2026-05-10', [makeVisitItem('m_historical', 2_000, 500)]), // 2,500
    ];

    const summary = computeCostForecast(
      baseParams({
        vehicles: [vehicle],
        maintenanceItems: [explicit, historical, unestimated, zeroEstimate],
        serviceLogsWithDetails: visits,
      }),
    );

    const explicitItem = summary.items.find((item) => item.sourceId === 'm_explicit');
    expect(explicitItem).toMatchObject({
      projectedCost: 1_500,
      costSource: 'user_estimate',
    });
    expect(explicitItem?.historicalSampleCount).toBeUndefined();

    const historicalItem = summary.items.find((item) => item.sourceId === 'm_historical');
    expect(historicalItem).toMatchObject({
      projectedCost: 2_000,
      costSource: 'historical_average',
      historicalSampleCount: 2,
    });

    const unestimatedItem = summary.items.find((item) => item.sourceId === 'm_unestimated');
    expect(unestimatedItem).toMatchObject({
      projectedCost: null,
      costSource: 'unestimated',
    });

    const zeroItem = summary.items.find((item) => item.sourceId === 'm_zero');
    expect(zeroItem).toMatchObject({ projectedCost: 0, costSource: 'user_estimate' });

    // Totals only include real projected costs; unestimated items are counted.
    expect(summary.totalProjectedSpend).toBe(3_500);
    expect(summary.estimatedItemCount).toBe(3);
    expect(summary.unestimatedItemCount).toBe(1);
    expect(summary.items).toHaveLength(4);

    const julyBucket = summary.monthlyBreakdown[0];
    expect(julyBucket).toMatchObject({
      monthKey: '2026-07',
      maintenanceCost: 3_500,
      itemCount: 4,
      unestimatedCount: 1,
    });
  });

  it('prices renewals only when cost > 0, otherwise marks them unestimated', () => {
    const vehicle = makeVehicle({ id: 'v1' });
    const paid = makeRenewal({
      id: 'r_paid',
      vehicleId: 'v1',
      expiryDate: '2026-08-01',
      cost: 2_450.5,
    });
    const free = makeRenewal({
      id: 'r_free',
      vehicleId: 'v1',
      expiryDate: '2026-09-10',
      cost: 0,
    });
    const outOfHorizon = makeRenewal({
      id: 'r_later',
      vehicleId: 'v1',
      expiryDate: '2026-10-01',
      cost: 999,
    });

    const summary = computeCostForecast(
      baseParams({
        vehicles: [vehicle],
        renewals: [paid, free, outOfHorizon],
      }),
    );
    expect(summary.items).toHaveLength(2);
    expect(summary.items.find((item) => item.sourceId === 'r_paid')).toMatchObject({
      kind: 'renewal',
      sourceId: 'r_paid',
      category: 'registration',
      dueDate: '2026-08-01',
      monthKey: '2026-08',
      projectedCost: 2_450.5,
      costSource: 'renewal_cost',
    });
    expect(summary.items.find((item) => item.sourceId === 'r_free')).toMatchObject({
      projectedCost: null,
      costSource: 'unestimated',
    });
    expect(summary.totalProjectedSpend).toBe(2_450.5);
    expect(summary.estimatedItemCount).toBe(1);
    expect(summary.unestimatedItemCount).toBe(1);

    const aug = summary.monthlyBreakdown.find((bucket) => bucket.monthKey === '2026-08');
    expect(aug).toMatchObject({ renewalCost: 2_450.5, totalCost: 2_450.5, itemCount: 1 });
    const sep = summary.monthlyBreakdown.find((bucket) => bucket.monthKey === '2026-09');
    expect(sep).toMatchObject({ renewalCost: 0, totalCost: 0, itemCount: 1, unestimatedCount: 1 });
  });

  it('keeps monthly breakdown totals consistent with the overall projected spend and line items', () => {
    const vehicle = makeVehicle({ id: 'v1' });
    const items = [
      makeMaintenance({ id: 'm_jul', vehicleId: 'v1', lastDoneDate: '2026-01-20', estimatedCost: 1_000 }),
      makeMaintenance({ id: 'm_aug', vehicleId: 'v1', lastDoneDate: '2026-02-10', estimatedCost: 500.25 }),
      makeMaintenance({ id: 'm_unest', vehicleId: 'v1', lastDoneDate: '2026-03-05' }),
    ];
    const renewals = [
      makeRenewal({ id: 'r_sep', vehicleId: 'v1', expiryDate: '2026-09-15', cost: 2_000 }),
    ];

    const summary = computeCostForecast(
      baseParams({ vehicles: [vehicle], maintenanceItems: items, renewals }),
    );
    const bucketTotal = summary.monthlyBreakdown.reduce((sum, bucket) => sum + bucket.totalCost, 0);
    const itemTotal = summary.items.reduce((sum, item) => sum + (item.projectedCost ?? 0), 0);
    const bucketItems = summary.monthlyBreakdown.reduce((sum, bucket) => sum + bucket.itemCount, 0);
    const bucketUnestimated = summary.monthlyBreakdown.reduce(
      (sum, bucket) => sum + bucket.unestimatedCount,
      0,
    );
    expect(summary.totalProjectedSpend).toBe(3_500.25);
    expect(bucketTotal).toBeCloseTo(itemTotal, 10);
    expect(bucketItems).toBe(summary.items.length);
    expect(bucketUnestimated).toBe(summary.unestimatedItemCount);
    expect(summary.monthlyBreakdown.find((b) => b.monthKey === '2026-08')).toMatchObject({
      maintenanceCost: 500.25,
      totalCost: 500.25,
    });
    expect(summary.monthlyBreakdown.find((b) => b.monthKey === '2026-09')).toMatchObject({
      renewalCost: 2_000,
      totalCost: 2_000,
    });
  });
});
