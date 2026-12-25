import type { FuelEfficiencyPoint, FuelLog } from '@/types/domain';

/**
 * Car Care — Fuel economy calculator
 *
 * Implements accurate full-tank-to-full-tank efficiency:
 *  - A segment begins at a full fill-up (the odometer anchor).
 *  - Partial fill-ups between two full tanks are accumulated into the next
 *    full-tank segment (both volume and cost) instead of producing bogus readings.
 *  - A fill-up is only treated as a segment closing point when it is marked
 *    `isFullTank` and the odometer advanced past the anchor.
 *  - Logs are sorted ascending by odometer, then date, so unsorted input works.
 */

export interface FuelEfficiencySummary {
  averageEfficiency: number | null;
  latestEfficiency: number | null;
  bestEfficiency: number | null;
  totalVolume: number;
  totalFuelCost: number;
  averageCostPerDistance: number | null;
  validFullTankSegments: number;
}

function sortFuelLogs(logs: FuelLog[]): FuelLog[] {
  return [...logs].sort((a, b) => {
    if (a.odometer !== b.odometer) return a.odometer - b.odometer;
    if (a.date !== b.date) return a.date < b.date ? -1 : 1;
    if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? -1 : 1;
    if (a.id !== b.id) return a.id < b.id ? -1 : 1;
    return 0;
  });
}

function makePoint(
  log: FuelLog,
  overrides: Partial<Omit<FuelEfficiencyPoint, 'fuelLogId' | 'date' | 'odometer'>> = {},
): FuelEfficiencyPoint {
  return {
    fuelLogId: log.id,
    date: log.date,
    odometer: log.odometer,
    distanceTraveled: overrides.distanceTraveled ?? null,
    consumedVolume: overrides.consumedVolume ?? null,
    efficiency: overrides.efficiency ?? null,
    costPerDistance: overrides.costPerDistance ?? null,
  };
}

/**
 * Calculates per-log efficiency points. The returned array has one point per
 * input log in ascending odometer/date order. Only logs that close a valid
 * full-tank segment carry non-null distance/volume/efficiency/cost values;
 * partial fill-ups and the opening full tank keep nulls.
 */
export function calculateFuelEfficiency(logs: FuelLog[]): FuelEfficiencyPoint[] {
  const sorted = sortFuelLogs(logs);
  const points: FuelEfficiencyPoint[] = [];

  let anchorOdometer: number | null = null;
  let pendingVolume = 0;
  let pendingCost = 0;

  for (const log of sorted) {
    if (anchorOdometer === null) {
      // Before the first full tank we have no known starting point, so partial
      // fill-ups cannot be attributed to a measurable segment.
      if (log.isFullTank) {
        anchorOdometer = log.odometer;
        pendingVolume = 0;
        pendingCost = 0;
      }
      points.push(makePoint(log));
      continue;
    }

    pendingVolume += log.volume;
    pendingCost += log.totalCost;

    if (!log.isFullTank) {
      points.push(makePoint(log));
      continue;
    }

    const distanceTraveled = log.odometer - anchorOdometer;
    if (distanceTraveled <= 0 || pendingVolume <= 0) {
      // Duplicate/zero odometer (or unusable volume): do not emit a division by
      // zero; keep accumulating so the next real full tank still accounts for it.
      points.push(makePoint(log));
      continue;
    }

    const efficiency = distanceTraveled / pendingVolume;
    const costPerDistance = pendingCost / distanceTraveled;

    points.push(
      makePoint(log, {
        distanceTraveled,
        consumedVolume: pendingVolume,
        efficiency,
        costPerDistance,
      }),
    );

    // Start a fresh segment at this full tank.
    anchorOdometer = log.odometer;
    pendingVolume = 0;
    pendingCost = 0;
  }

  return points;
}

/**
 * Summarizes efficiency across valid full-tank segments. Averages are
 * arithmetic means over the valid segments (logs with a computed efficiency).
 */
export function summarizeFuelEfficiency(
  points: FuelEfficiencyPoint[],
  logs: FuelLog[],
): FuelEfficiencySummary {
  const validPoints = points.filter(
    (point) =>
      point.efficiency !== null &&
      Number.isFinite(point.efficiency) &&
      point.distanceTraveled !== null &&
      point.distanceTraveled > 0 &&
      point.consumedVolume !== null &&
      point.consumedVolume > 0,
  );

  const efficiencies = validPoints.map((point) => point.efficiency as number);
  const costPerDistances = validPoints
    .map((point) => point.costPerDistance)
    .filter((value): value is number => value !== null && Number.isFinite(value));

  const validFullTankSegments = validPoints.length;

  const averageEfficiency =
    validFullTankSegments > 0
      ? efficiencies.reduce((sum, value) => sum + value, 0) / validFullTankSegments
      : null;

  const latestEfficiency =
    validFullTankSegments > 0 ? (efficiencies[efficiencies.length - 1] as number) : null;

  const bestEfficiency =
    validFullTankSegments > 0 ? Math.max(...efficiencies) : null;

  const averageCostPerDistance =
    costPerDistances.length > 0
      ? costPerDistances.reduce((sum, value) => sum + value, 0) / costPerDistances.length
      : null;

  let totalVolume = 0;
  let totalFuelCost = 0;
  for (const log of logs) {
    totalVolume += log.volume;
    totalFuelCost += log.totalCost;
  }

  return {
    averageEfficiency,
    latestEfficiency,
    bestEfficiency,
    totalVolume,
    totalFuelCost,
    averageCostPerDistance,
    validFullTankSegments,
  };
}
