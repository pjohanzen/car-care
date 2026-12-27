import type {
  AppSettings,
  MaintenanceItem,
  Renewal,
  ServiceLogWithDetails,
  Vehicle,
} from '@/types/domain';
import { todayIsoDate } from './formatters';
import { addDaysIso, addMonthsIso, evaluateMaintenanceItem } from './reminder-engine';

/**
 * Car Care — Cost forecast engine
 *
 * Projects upcoming maintenance and renewal costs over a calendar horizon.
 * Strict real-cost rule: no fabricated estimates are ever invented. A line
 * item is priced from an explicit user estimate, the historical mean of real
 * line-item costs, or a renewal's recorded cost — otherwise it is surfaced as
 * `unestimated` with `projectedCost: null`.
 */

export type ForecastHorizonMonths = 3 | 6 | 12;

export type ForecastCostSource =
  | 'user_estimate'
  | 'historical_average'
  | 'renewal_cost'
  | 'unestimated';

export interface ForecastLineItem {
  id: string;
  kind: 'maintenance' | 'renewal';
  sourceId: string;
  vehicleId: string;
  vehicleName: string;
  title: string;
  category: string;
  dueDate: string;
  monthKey: string;
  isOverdue: boolean;
  projectedCost: number | null;
  costSource: ForecastCostSource;
  historicalSampleCount?: number;
}

export interface ForecastMonthBucket {
  monthKey: string;
  label: string;
  maintenanceCost: number;
  renewalCost: number;
  totalCost: number;
  itemCount: number;
  unestimatedCount: number;
}

export interface CostForecastSummary {
  horizonMonths: ForecastHorizonMonths;
  asOfDateIso: string;
  horizonEndDateIso: string;
  totalProjectedSpend: number;
  estimatedItemCount: number;
  unestimatedItemCount: number;
  items: ForecastLineItem[];
  monthlyBreakdown: ForecastMonthBucket[];
}

export interface ComputeCostForecastParams {
  vehicles: Vehicle[];
  maintenanceItems: MaintenanceItem[];
  serviceLogsWithDetails: ServiceLogWithDetails[];
  renewals: Renewal[];
  settings: AppSettings;
  horizonMonths: ForecastHorizonMonths;
  vehicleId?: string | null;
  asOfDateIso?: string;
}

const MONTH_LABELS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function toAmount(value: number | null | undefined): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function formatMonthLabel(monthKey: string): string {
  const year = monthKey.slice(0, 4);
  const month = Number(monthKey.slice(5, 7));
  const label = MONTH_LABELS[month - 1] ?? '';
  return `${label} '${year.slice(-2)}`;
}

function isValidIsoDateString(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  try {
    addDaysIso(value, 0);
    return true;
  } catch {
    return false;
  }
}

function compareStrings(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

/**
 * Computes the projected maintenance + renewal spend for the garage (or one
 * vehicle) over the next `horizonMonths` calendar months, including the
 * current month. Overdue items are placed in the current-month bucket.
 */
export function computeCostForecast(params: ComputeCostForecastParams): CostForecastSummary {
  const {
    vehicles,
    maintenanceItems,
    serviceLogsWithDetails,
    renewals,
    settings,
    horizonMonths,
    vehicleId,
    asOfDateIso,
  } = params;

  const rawAsOf = typeof asOfDateIso === 'string' ? asOfDateIso.trim() : '';
  const asOf = rawAsOf.length > 0 && isValidIsoDateString(rawAsOf) ? rawAsOf : todayIsoDate();
  const firstMonthStart = `${asOf.slice(0, 7)}-01`;
  const horizonEndDateIso = addDaysIso(addMonthsIso(firstMonthStart, horizonMonths), -1);

  // --- Monthly buckets: current month through the (N-1)th following month --
  const monthlyBreakdown: ForecastMonthBucket[] = [];
  const bucketByMonth = new Map<string, ForecastMonthBucket>();
  for (let offset = 0; offset < horizonMonths; offset += 1) {
    const monthKey = addMonthsIso(firstMonthStart, offset).slice(0, 7);
    const bucket: ForecastMonthBucket = {
      monthKey,
      label: formatMonthLabel(monthKey),
      maintenanceCost: 0,
      renewalCost: 0,
      totalCost: 0,
      itemCount: 0,
      unestimatedCount: 0,
    };
    monthlyBreakdown.push(bucket);
    bucketByMonth.set(monthKey, bucket);
  }
  const firstMonthKey = monthlyBreakdown[0]?.monthKey ?? asOf.slice(0, 7);
  const lastMonthKey =
    monthlyBreakdown[monthlyBreakdown.length - 1]?.monthKey ?? firstMonthKey;

  // --- Vehicle scope -------------------------------------------------------
  const selectedVehicleId = typeof vehicleId === 'string' ? vehicleId.trim() : '';
  const isVehicleScoped = selectedVehicleId.length > 0;
  const scopedVehicles = isVehicleScoped
    ? vehicles.filter((vehicle) => vehicle.id === selectedVehicleId)
    : vehicles.filter((vehicle) => !vehicle.isArchived);
  const vehicleById = new Map(scopedVehicles.map((vehicle) => [vehicle.id, vehicle]));

  // --- Historical maintenance line-item averages ---------------------------
  const historyByMaintenanceId = new Map<string, { sum: number; count: number }>();
  for (const entry of serviceLogsWithDetails) {
    for (const item of entry.items) {
      if (!item.maintenanceItemId) continue;
      const cost = toAmount(item.partsCost) + toAmount(item.laborCost);
      const existing = historyByMaintenanceId.get(item.maintenanceItemId);
      if (existing) {
        existing.sum += cost;
        existing.count += 1;
      } else {
        historyByMaintenanceId.set(item.maintenanceItemId, { sum: cost, count: 1 });
      }
    }
  }

  const items: ForecastLineItem[] = [];

  // --- Maintenance items ---------------------------------------------------
  for (const item of maintenanceItems) {
    if (!item.isActive) continue;
    const vehicle = vehicleById.get(item.vehicleId);
    if (!vehicle) continue;

    const evaluation = evaluateMaintenanceItem(item, vehicle, settings, asOf);
    const dueCandidates: string[] = [];
    if (evaluation.nextDueDate) dueCandidates.push(evaluation.nextDueDate);
    if (evaluation.estimatedDueDateFromUsage) {
      dueCandidates.push(evaluation.estimatedDueDateFromUsage);
    }
    if (dueCandidates.length === 0) continue;
    dueCandidates.sort(compareStrings);
    const dueDate = dueCandidates[0]!;
    if (dueDate > horizonEndDateIso) continue;

    const isOverdue = dueDate < asOf;
    const naturalMonthKey = dueDate.slice(0, 7);
    const monthKey = isOverdue
      ? firstMonthKey
      : bucketByMonth.has(naturalMonthKey)
        ? naturalMonthKey
        : lastMonthKey;

    let projectedCost: number | null = null;
    let costSource: ForecastCostSource = 'unestimated';
    let historicalSampleCount: number | undefined;

    if (
      typeof item.estimatedCost === 'number' &&
      Number.isFinite(item.estimatedCost) &&
      item.estimatedCost >= 0
    ) {
      projectedCost = roundMoney(item.estimatedCost);
      costSource = 'user_estimate';
    } else {
      const aggregate = historyByMaintenanceId.get(item.id);
      if (aggregate && aggregate.count > 0) {
        projectedCost = roundMoney(aggregate.sum / aggregate.count);
        costSource = 'historical_average';
        historicalSampleCount = aggregate.count;
      }
    }

    const lineItem: ForecastLineItem = {
      id: `maintenance:${item.id}`,
      kind: 'maintenance',
      sourceId: item.id,
      vehicleId: vehicle.id,
      vehicleName: vehicle.name,
      title: item.name,
      category: item.category,
      dueDate,
      monthKey,
      isOverdue,
      projectedCost,
      costSource,
    };
    if (historicalSampleCount !== undefined) {
      lineItem.historicalSampleCount = historicalSampleCount;
    }
    items.push(lineItem);
  }

  // --- Renewals ------------------------------------------------------------
  for (const renewal of renewals) {
    const vehicle = vehicleById.get(renewal.vehicleId);
    if (!vehicle) continue;
    const dueDate = renewal.expiryDate;
    if (typeof dueDate !== 'string' || dueDate.length === 0) continue;
    if (dueDate > horizonEndDateIso) continue;

    const isOverdue = dueDate < asOf;
    const naturalMonthKey = dueDate.slice(0, 7);
    const monthKey = isOverdue
      ? firstMonthKey
      : bucketByMonth.has(naturalMonthKey)
        ? naturalMonthKey
        : lastMonthKey;

    const cost = toAmount(renewal.cost);
    const hasCost = cost > 0;

    items.push({
      id: `renewal:${renewal.id}`,
      kind: 'renewal',
      sourceId: renewal.id,
      vehicleId: vehicle.id,
      vehicleName: vehicle.name,
      title: renewal.title,
      category: renewal.type,
      dueDate,
      monthKey,
      isOverdue,
      projectedCost: hasCost ? roundMoney(cost) : null,
      costSource: hasCost ? 'renewal_cost' : 'unestimated',
    });
  }

  // --- Sort & aggregate ----------------------------------------------------
  items.sort(
    (a, b) =>
      compareStrings(a.monthKey, b.monthKey) ||
      compareStrings(a.dueDate, b.dueDate) ||
      compareStrings(a.kind, b.kind) ||
      compareStrings(a.title, b.title) ||
      compareStrings(a.id, b.id),
  );

  let totalProjectedSpend = 0;
  let estimatedItemCount = 0;
  let unestimatedItemCount = 0;

  for (const item of items) {
    const bucket = bucketByMonth.get(item.monthKey);
    if (bucket) bucket.itemCount += 1;

    if (item.projectedCost === null) {
      unestimatedItemCount += 1;
      if (bucket) bucket.unestimatedCount += 1;
      continue;
    }

    estimatedItemCount += 1;
    totalProjectedSpend += item.projectedCost;
    if (bucket) {
      if (item.kind === 'maintenance') {
        bucket.maintenanceCost = roundMoney(bucket.maintenanceCost + item.projectedCost);
      } else {
        bucket.renewalCost = roundMoney(bucket.renewalCost + item.projectedCost);
      }
      bucket.totalCost = roundMoney(bucket.maintenanceCost + bucket.renewalCost);
    }
  }

  return {
    horizonMonths,
    asOfDateIso: asOf,
    horizonEndDateIso,
    totalProjectedSpend: roundMoney(totalProjectedSpend),
    estimatedItemCount,
    unestimatedItemCount,
    items,
    monthlyBreakdown,
  };
}
