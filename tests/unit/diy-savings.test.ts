import { describe, expect, it } from 'vitest';
import { computeDiySavings } from '@/lib/domain/diy-savings';
import type { ServiceLog, Vehicle } from '@/types/domain';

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
    currentOdometer: 10_000,
    odometerUpdatedAt: NOW,
    isArchived: false,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

function makeLog(overrides: Partial<ServiceLog> = {}): ServiceLog {
  return {
    id: overrides.id ?? nextId('log'),
    vehicleId: 'v1',
    date: '2026-07-10',
    odometer: 10_000,
    title: 'Service visit',
    isDiy: true,
    totalPartsCost: 1_150,
    totalLaborCost: 0,
    totalCost: 1_150,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

describe('computeDiySavings', () => {
  const vios = makeVehicle({ id: 'v1', name: 'Toyota Vios' });
  const click = makeVehicle({ id: 'v2', name: 'Honda Click' });

  it('computes savings only for DIY logs with an explicit estimatedShopCost', () => {
    const logs: ServiceLog[] = [
      makeLog({
        id: 'diy_filters',
        vehicleId: 'v1',
        date: '2026-07-05',
        title: 'DIY cabin & air filter replacement',
        totalCost: 1_150,
        estimatedShopCost: 2_400,
      }),
      makeLog({
        id: 'diy_oil',
        vehicleId: 'v2',
        date: '2026-06-20',
        title: 'DIY oil change',
        totalCost: 900,
        estimatedShopCost: 1_500,
      }),
      // DIY without an estimate must be excluded from comparable totals.
      makeLog({
        id: 'diy_no_estimate',
        vehicleId: 'v1',
        date: '2026-07-01',
        title: 'DIY wiper swap',
        totalCost: 500,
      }),
      // Shop visit with an estimatedShopCost still must not count (not DIY).
      makeLog({
        id: 'shop_visit',
        vehicleId: 'v1',
        date: '2026-07-02',
        title: 'Shop PMS',
        isDiy: false,
        shopName: 'RapidAuto',
        totalCost: 2_000,
        estimatedShopCost: 3_000,
      }),
    ];

    const summary = computeDiySavings({ vehicles: [vios, click], serviceLogs: logs });

    expect(summary.totalDiyVisitCount).toBe(3);
    expect(summary.comparableVisitCount).toBe(2);
    expect(summary.totalSaved).toBe(1_250 + 600);
    expect(summary.totalDiyActualCost).toBe(1_150 + 900);
    expect(summary.totalEstimatedShopCost).toBe(2_400 + 1_500);

    // Entries sorted by date descending.
    expect(summary.entries.map((entry) => entry.serviceLogId)).toEqual([
      'diy_filters',
      'diy_oil',
    ]);
    expect(summary.entries[0]).toEqual({
      serviceLogId: 'diy_filters',
      vehicleId: 'v1',
      vehicleName: 'Toyota Vios',
      date: '2026-07-05',
      title: 'DIY cabin & air filter replacement',
      actualCost: 1_150,
      estimatedShopCost: 2_400,
      savedAmount: 1_250,
    });
    expect(summary.entries[1]).toMatchObject({
      vehicleName: 'Honda Click',
      savedAmount: 600,
    });
  });

  it('clamps negative savings to zero when DIY cost meets or exceeds the shop estimate', () => {
    const logs: ServiceLog[] = [
      makeLog({
        id: 'over_estimate',
        totalCost: 3_000,
        estimatedShopCost: 2_400,
      }),
      makeLog({
        id: 'equal_estimate',
        date: '2026-07-01',
        totalCost: 1_500,
        estimatedShopCost: 1_500,
      }),
      makeLog({
        id: 'zero_estimate',
        date: '2026-06-01',
        totalCost: 800,
        estimatedShopCost: 0,
      }),
    ];

    const summary = computeDiySavings({ vehicles: [vios], serviceLogs: logs });
    expect(summary.comparableVisitCount).toBe(3);
    expect(summary.entries.every((entry) => entry.savedAmount === 0)).toBe(true);
    expect(summary.totalSaved).toBe(0);
    expect(summary.totalDiyActualCost).toBe(5_300);
    expect(summary.totalEstimatedShopCost).toBe(3_900);
  });

  it('filters by vehicleId and handles empty inputs', () => {
    const logs: ServiceLog[] = [
      makeLog({
        id: 'v1_log',
        vehicleId: 'v1',
        totalCost: 1_000,
        estimatedShopCost: 1_800,
      }),
      makeLog({
        id: 'v2_log',
        vehicleId: 'v2',
        totalCost: 500,
        estimatedShopCost: 900,
      }),
    ];

    const v1Only = computeDiySavings({ vehicles: [vios, click], serviceLogs: logs, vehicleId: 'v1' });
    expect(v1Only.comparableVisitCount).toBe(1);
    expect(v1Only.totalDiyVisitCount).toBe(1);
    expect(v1Only.totalSaved).toBe(800);
    expect(v1Only.entries[0]?.vehicleName).toBe('Toyota Vios');

    const empty = computeDiySavings({ vehicles: [], serviceLogs: [] });
    expect(empty).toEqual({
      totalSaved: 0,
      totalDiyActualCost: 0,
      totalEstimatedShopCost: 0,
      comparableVisitCount: 0,
      totalDiyVisitCount: 0,
      entries: [],
    });
  });

  it('rounds monetary totals and resolves unknown vehicle names safely', () => {
    const logs: ServiceLog[] = [
      makeLog({
        id: 'floating',
        vehicleId: 'v_unknown',
        totalCost: 100.1,
        estimatedShopCost: 150.25,
      }),
      makeLog({
        id: 'floating_2',
        vehicleId: 'v_unknown',
        date: '2026-07-01',
        totalCost: 0.2,
        estimatedShopCost: 0.3,
      }),
    ];

    const summary = computeDiySavings({ vehicles: [vios], serviceLogs: logs });
    expect(summary.entries.find((entry) => entry.serviceLogId === 'floating')?.savedAmount).toBe(50.15);
    expect(summary.entries.find((entry) => entry.serviceLogId === 'floating_2')?.savedAmount).toBe(0.1);
    expect(summary.totalSaved).toBe(50.25);
    expect(summary.entries[0]?.vehicleName).toBe('Unknown Vehicle');
  });
});
