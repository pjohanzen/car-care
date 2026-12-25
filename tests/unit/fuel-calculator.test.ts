import { describe, expect, it } from 'vitest';
import {
  calculateFuelEfficiency,
  summarizeFuelEfficiency,
  type FuelEfficiencySummary,
} from '@/lib/domain/fuel-calculator';
import type { FuelLog } from '@/types/domain';

const NOW = '2026-12-25T08:00:00.000Z';

function makeLog(overrides: Partial<FuelLog> & Pick<FuelLog, 'id' | 'odometer'>): FuelLog {
  return {
    vehicleId: 'veh_1',
    date: '2026-12-01',
    volume: 20,
    pricePerUnit: 60,
    totalCost: 1200,
    isFullTank: true,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

describe('calculateFuelEfficiency', () => {
  it('computes full-tank-to-full-tank efficiency and cost per distance', () => {
    const logs = [
      makeLog({ id: 'f1', odometer: 1_000, volume: 30, totalCost: 1_800, date: '2026-11-01' }),
      makeLog({ id: 'f2', odometer: 1_500, volume: 25, totalCost: 1_500, date: '2026-11-10' }),
      makeLog({ id: 'f3', odometer: 1_900, volume: 20, totalCost: 1_200, date: '2026-11-20' }),
    ];

    const points = calculateFuelEfficiency(logs);
    expect(points).toHaveLength(3);

    // The opening full tank is only an anchor.
    expect(points[0]).toMatchObject({
      fuelLogId: 'f1',
      distanceTraveled: null,
      consumedVolume: null,
      efficiency: null,
      costPerDistance: null,
    });

    expect(points[1]).toMatchObject({
      fuelLogId: 'f2',
      distanceTraveled: 500,
      consumedVolume: 25,
      efficiency: 20,
      costPerDistance: 3,
    });
    expect(points[2]).toMatchObject({
      fuelLogId: 'f3',
      distanceTraveled: 400,
      consumedVolume: 20,
      efficiency: 20,
      costPerDistance: 3,
    });
  });

  it('accumulates a partial fill-up into the next full-tank segment', () => {
    const logs = [
      makeLog({ id: 'full1', odometer: 1_000, volume: 30, totalCost: 1_800 }),
      makeLog({
        id: 'partial',
        odometer: 1_300,
        volume: 10,
        totalCost: 600,
        isFullTank: false,
        date: '2026-12-02',
      }),
      makeLog({ id: 'full2', odometer: 1_500, volume: 25, totalCost: 1_500, date: '2026-12-03' }),
    ];

    const points = calculateFuelEfficiency(logs);

    expect(points[0]?.efficiency).toBeNull();
    // Partial fill-ups do not produce their own reading.
    expect(points[1]).toMatchObject({
      fuelLogId: 'partial',
      distanceTraveled: null,
      consumedVolume: null,
      efficiency: null,
      costPerDistance: null,
    });

    // 500 km / (10 + 25 L) = 14.2857 km/L; (600 + 1500) / 500 = 4.2 per km
    expect(points[2]?.distanceTraveled).toBe(500);
    expect(points[2]?.consumedVolume).toBe(35);
    expect(points[2]?.efficiency).toBeCloseTo(500 / 35, 10);
    expect(points[2]?.costPerDistance).toBeCloseTo(4.2, 10);
  });

  it('accumulates multiple consecutive partial fill-ups', () => {
    const logs = [
      makeLog({ id: 'full1', odometer: 0, volume: 30, totalCost: 1_800 }),
      makeLog({ id: 'p1', odometer: 100, volume: 5, totalCost: 300, isFullTank: false }),
      makeLog({ id: 'p2', odometer: 250, volume: 7, totalCost: 420, isFullTank: false }),
      makeLog({ id: 'full2', odometer: 400, volume: 8, totalCost: 480 }),
    ];
    const points = calculateFuelEfficiency(logs);

    expect(points.map((p) => p.efficiency)).toEqual([null, null, null, 20]);
    expect(points[3]).toMatchObject({
      distanceTraveled: 400,
      consumedVolume: 20,
      efficiency: 20,
    });
    expect(points[3]?.costPerDistance).toBeCloseTo(1200 / 400, 10);
  });

  it('ignores partial fill-ups before the first full tank', () => {
    const logs = [
      makeLog({ id: 'initialPartial', odometer: 500, volume: 10, totalCost: 600, isFullTank: false }),
      makeLog({ id: 'full1', odometer: 1_000, volume: 30, totalCost: 1_800 }),
      makeLog({ id: 'full2', odometer: 1_500, volume: 25, totalCost: 1_500 }),
    ];
    const points = calculateFuelEfficiency(logs);

    expect(points[0]?.efficiency).toBeNull();
    expect(points[1]?.efficiency).toBeNull();
    expect(points[2]).toMatchObject({
      distanceTraveled: 500,
      consumedVolume: 25,
      efficiency: 20,
      costPerDistance: 3, // 1,500 / 500 km; the ignored pre-anchor partial is not charged
    });
  });

  it('sorts unsorted input ascending by odometer then date', () => {
    const shuffled = [
      makeLog({ id: 'f3', odometer: 1_900, volume: 20, totalCost: 1_200, date: '2026-11-20' }),
      makeLog({ id: 'f1', odometer: 1_000, volume: 30, totalCost: 1_800, date: '2026-11-01' }),
      makeLog({
        id: 'partial',
        odometer: 1_300,
        volume: 10,
        totalCost: 600,
        isFullTank: false,
        date: '2026-11-05',
      }),
      makeLog({ id: 'f2', odometer: 1_500, volume: 15, totalCost: 900, date: '2026-11-10' }),
    ];
    const points = calculateFuelEfficiency(shuffled);

    expect(points.map((p) => p.fuelLogId)).toEqual(['f1', 'partial', 'f2', 'f3']);
    // 500 km / (10 + 15) L = 20 km/L
    expect(points[2]?.efficiency).toBe(20);
    expect(points[3]).toMatchObject({ distanceTraveled: 400, consumedVolume: 20, efficiency: 20 });
  });

  it('breaks odometer ties by date', () => {
    const logs = [
      makeLog({ id: 'later', odometer: 1_000, volume: 30, totalCost: 1_800, date: '2026-12-05' }),
      makeLog({ id: 'earlier', odometer: 1_000, volume: 20, totalCost: 1_200, date: '2026-12-01' }),
    ];
    const points = calculateFuelEfficiency(logs);
    expect(points.map((p) => p.fuelLogId)).toEqual(['earlier', 'later']);
    expect(points[0]?.efficiency).toBeNull();
    expect(points[1]?.efficiency).toBeNull();
  });

  it('handles zero / duplicate odometer full tanks without NaN or Infinity', () => {
    const logs = [
      makeLog({ id: 'full1', odometer: 1_000, volume: 30, totalCost: 1_800, date: '2026-12-01' }),
      makeLog({ id: 'dup', odometer: 1_000, volume: 5, totalCost: 300, date: '2026-12-02' }),
      makeLog({ id: 'full2', odometer: 1_500, volume: 20, totalCost: 1_200, date: '2026-12-03' }),
    ];
    const points = calculateFuelEfficiency(logs);

    expect(points[1]).toMatchObject({
      distanceTraveled: null,
      consumedVolume: null,
      efficiency: null,
      costPerDistance: null,
    });
    for (const point of points) {
      expect(point.efficiency === null || Number.isFinite(point.efficiency)).toBe(true);
      expect(point.costPerDistance === null || Number.isFinite(point.costPerDistance)).toBe(true);
    }
    // The duplicate full tank's volume is still carried into the next segment.
    expect(points[2]?.distanceTraveled).toBe(500);
    expect(points[2]?.consumedVolume).toBe(25);
    expect(points[2]?.efficiency).toBe(20);
  });

  it('supports a starting odometer of 0', () => {
    const logs = [
      makeLog({ id: 'zero', odometer: 0, volume: 30, totalCost: 1_800 }),
      makeLog({ id: 'next', odometer: 250, volume: 10, totalCost: 600 }),
    ];
    const points = calculateFuelEfficiency(logs);
    expect(points[0]?.efficiency).toBeNull();
    expect(points[1]?.efficiency).toBe(25);
  });

  it('returns nulls when there are no full tanks or only one full tank', () => {
    const partialsOnly = [
      makeLog({ id: 'p1', odometer: 100, volume: 10, isFullTank: false }),
      makeLog({ id: 'p2', odometer: 300, volume: 12, isFullTank: false }),
    ];
    const partialsPoints = calculateFuelEfficiency(partialsOnly);
    expect(partialsPoints).toHaveLength(2);
    expect(partialsPoints.every((p) => p.efficiency === null)).toBe(true);

    const singleFull = [makeLog({ id: 'f1', odometer: 1_000, volume: 30 })];
    const singlePoints = calculateFuelEfficiency(singleFull);
    expect(singlePoints).toHaveLength(1);
    expect(singlePoints[0]?.efficiency).toBeNull();
  });

  it('ignores a trailing partial fill-up with no closing full tank', () => {
    const logs = [
      makeLog({ id: 'f1', odometer: 1_000, volume: 30 }),
      makeLog({ id: 'f2', odometer: 1_500, volume: 25, totalCost: 1_500 }),
      makeLog({ id: 'trailing', odometer: 1_700, volume: 9, isFullTank: false }),
    ];
    const points = calculateFuelEfficiency(logs);
    expect(points[1]?.efficiency).toBe(20);
    expect(points[2]?.efficiency).toBeNull();
  });

  it('handles an empty log list', () => {
    expect(calculateFuelEfficiency([])).toEqual([]);
  });
});

describe('summarizeFuelEfficiency', () => {
  it('summarizes valid full-tank segments and totals across all logs', () => {
    const logs = [
      makeLog({ id: 'full1', odometer: 1_000, volume: 30, totalCost: 1_800 }),
      makeLog({ id: 'partial', odometer: 1_300, volume: 10, totalCost: 600, isFullTank: false }),
      makeLog({ id: 'full2', odometer: 1_500, volume: 25, totalCost: 1_500 }),
      makeLog({ id: 'full3', odometer: 1_900, volume: 20, totalCost: 1_200 }),
    ];
    const points = calculateFuelEfficiency(logs);
    const summary = summarizeFuelEfficiency(points, logs);

    const eff1 = 500 / 35;
    const cost1 = 2_100 / 500;
    const eff2 = 20;
    const cost2 = 1_200 / 400;

    expect(summary.validFullTankSegments).toBe(2);
    expect(summary.averageEfficiency).toBeCloseTo((eff1 + eff2) / 2, 10);
    expect(summary.latestEfficiency).toBeCloseTo(eff2, 10);
    expect(summary.bestEfficiency).toBeCloseTo(eff2, 10);
    expect(summary.averageCostPerDistance).toBeCloseTo((cost1 + cost2) / 2, 10);
    expect(summary.totalVolume).toBe(85);
    expect(summary.totalFuelCost).toBe(5_100);
  });

  it('picks the latest and best efficiency independently', () => {
    const logs = [
      makeLog({ id: 'f1', odometer: 1_000, volume: 30, totalCost: 1_800 }),
      makeLog({ id: 'f2', odometer: 1_500, volume: 20, totalCost: 1_200 }), // 25 km/L
      makeLog({ id: 'f3', odometer: 1_900, volume: 25, totalCost: 1_500 }), // 16 km/L
    ];
    const summary = summarizeFuelEfficiency(
      calculateFuelEfficiency(logs),
      logs,
    );
    expect(summary.validFullTankSegments).toBe(2);
    expect(summary.bestEfficiency).toBe(25);
    expect(summary.latestEfficiency).toBe(16);
    expect(summary.averageEfficiency).toBe((25 + 16) / 2);
  });

  it('returns nulls and zero totals for empty or unusable data', () => {
    const empty: FuelEfficiencySummary = summarizeFuelEfficiency([], []);
    expect(empty).toEqual({
      averageEfficiency: null,
      latestEfficiency: null,
      bestEfficiency: null,
      totalVolume: 0,
      totalFuelCost: 0,
      averageCostPerDistance: null,
      validFullTankSegments: 0,
    });

    const partials = [
      makeLog({ id: 'p1', odometer: 100, volume: 10, totalCost: 600, isFullTank: false }),
      makeLog({ id: 'p2', odometer: 250, volume: 8, totalCost: 480, isFullTank: false }),
    ];
    const summary = summarizeFuelEfficiency(
      calculateFuelEfficiency(partials),
      partials,
    );
    expect(summary.averageEfficiency).toBeNull();
    expect(summary.latestEfficiency).toBeNull();
    expect(summary.bestEfficiency).toBeNull();
    expect(summary.averageCostPerDistance).toBeNull();
    expect(summary.validFullTankSegments).toBe(0);
    expect(summary.totalVolume).toBe(18);
    expect(summary.totalFuelCost).toBe(1_080);
  });
});
