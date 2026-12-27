import type { ServiceLog, Vehicle } from '@/types/domain';

/**
 * Car Care — DIY savings engine
 *
 * Strict rule: savings only compare DIY visits that carry an explicit
 * `estimatedShopCost` against their real `totalCost`; never fabricate an
 * estimate for visits without one.
 */

export interface DiySavingsEntry {
  serviceLogId: string;
  vehicleId: string;
  vehicleName: string;
  date: string;
  title: string;
  actualCost: number;
  estimatedShopCost: number;
  savedAmount: number;
}

export interface DiySavingsSummary {
  totalSaved: number;
  totalDiyActualCost: number;
  totalEstimatedShopCost: number;
  comparableVisitCount: number;
  totalDiyVisitCount: number;
  entries: DiySavingsEntry[];
}

export interface ComputeDiySavingsParams {
  vehicles: Vehicle[];
  serviceLogs: ServiceLog[];
  vehicleId?: string | null;
}

function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function toAmount(value: number | null | undefined): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function compareStrings(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

/** Computes real DIY savings for the garage or a single vehicle. */
export function computeDiySavings(params: ComputeDiySavingsParams): DiySavingsSummary {
  const { vehicles, serviceLogs, vehicleId } = params;
  const selectedVehicleId = typeof vehicleId === 'string' ? vehicleId.trim() : '';

  const vehicleNameById = new Map(vehicles.map((vehicle) => [vehicle.id, vehicle.name]));

  const scopedLogs = serviceLogs.filter((log) => {
    if (selectedVehicleId && log.vehicleId !== selectedVehicleId) return false;
    return true;
  });

  const diyLogs = scopedLogs.filter((log) => log.isDiy);
  const comparableLogs = diyLogs.filter(
    (log) => typeof log.estimatedShopCost === 'number' && Number.isFinite(log.estimatedShopCost),
  );

  const entries: DiySavingsEntry[] = comparableLogs.map((log) => {
    const actualCost = toAmount(log.totalCost);
    const estimatedShopCost = toAmount(log.estimatedShopCost);
    const savedAmount = roundMoney(Math.max(0, estimatedShopCost - actualCost));
    return {
      serviceLogId: log.id,
      vehicleId: log.vehicleId,
      vehicleName: vehicleNameById.get(log.vehicleId) ?? 'Unknown Vehicle',
      date: log.date,
      title: log.title,
      actualCost: roundMoney(actualCost),
      estimatedShopCost: roundMoney(estimatedShopCost),
      savedAmount,
    };
  });

  entries.sort(
    (a, b) =>
      compareStrings(b.date, a.date) ||
      compareStrings(b.serviceLogId, a.serviceLogId),
  );

  let totalSaved = 0;
  let totalDiyActualCost = 0;
  let totalEstimatedShopCost = 0;
  for (const entry of entries) {
    totalSaved += entry.savedAmount;
    totalDiyActualCost += entry.actualCost;
    totalEstimatedShopCost += entry.estimatedShopCost;
  }

  return {
    totalSaved: roundMoney(totalSaved),
    totalDiyActualCost: roundMoney(totalDiyActualCost),
    totalEstimatedShopCost: roundMoney(totalEstimatedShopCost),
    comparableVisitCount: entries.length,
    totalDiyVisitCount: diyLogs.length,
    entries,
  };
}
