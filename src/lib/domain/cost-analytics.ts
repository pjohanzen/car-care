import type {
  DistanceUnit,
  FuelLog,
  Renewal,
  ServiceLogWithDetails,
  Vehicle,
  VehicleMod,
} from '@/types/domain';
import { todayIsoDate } from './formatters';

/**
 * Car Care — Cost analytics engine
 *
 * Pure, deterministic aggregation of lifetime / yearly / monthly spend across
 * the four user-facing cost categories:
 *  - maintenance: scheduled service line items (or un-itemized service log totals)
 *  - repairs: repair line items
 *  - fuel: fuel log totals
 *  - paperwork: renewal costs
 *
 * All month arithmetic is done on calendar keys (`YYYY-MM`) so that timezone
 * and DST shifts never move a record into a neighbouring bucket.
 */

export type CostCategoryKey = 'maintenance' | 'repairs' | 'fuel' | 'paperwork' | 'mods';

export interface CategorySpendItem {
  key: CostCategoryKey;
  label: string;
  amount: number;
  percentage: number;
}

export interface MonthlySpendPoint {
  monthKey: string; // YYYY-MM
  label: string; // e.g. "Jul '26"
  maintenance: number;
  repairs: number;
  fuel: number;
  paperwork: number;
  /** Present only when mods are included in the analytics totals. */
  mods?: number;
  total: number;
}

export interface VehicleCostPerDistance {
  vehicleId: string;
  vehicleName: string;
  distanceUnit: DistanceUnit;
  totalSpend: number;
  trackedDistance: number | null;
  costPerDistance: number | null;
}

export interface CostAnalyticsSummary {
  monthSpend: number;
  yearSpend: number;
  lifetimeSpend: number;
  /** Installed-mods spend in scope, always computed so UI can toggle display. */
  modsSpend: number;
  categories: CategorySpendItem[];
  monthlyTrend: MonthlySpendPoint[];
  vehicleCostPerDistance: VehicleCostPerDistance[];
  primaryCostPerDistance: { value: number; unit: DistanceUnit } | null;
}

export interface ComputeCostAnalyticsParams {
  vehicles: Vehicle[];
  serviceLogsWithDetails: ServiceLogWithDetails[];
  fuelLogs: FuelLog[];
  renewals: Renewal[];
  vehicleMods?: VehicleMod[];
  /** Defaults to false so Phase 1 totals remain unchanged. */
  includeMods?: boolean;
  vehicleId?: string | null;
  asOfDateIso?: string;
  trendMonths?: number;
}

const CATEGORY_ORDER: readonly CostCategoryKey[] = [
  'maintenance',
  'repairs',
  'fuel',
  'paperwork',
];

const CATEGORY_ORDER_WITH_MODS: readonly CostCategoryKey[] = [
  'maintenance',
  'repairs',
  'fuel',
  'paperwork',
  'mods',
];

const CATEGORY_LABELS: Record<CostCategoryKey, string> = {
  maintenance: 'Maintenance',
  repairs: 'Repairs',
  fuel: 'Fuel',
  paperwork: 'Paperwork',
  mods: 'Mods & Upgrades',
};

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

const DEFAULT_TREND_MONTHS = 6;

interface SpendEntry {
  vehicleId: string;
  category: CostCategoryKey;
  amount: number;
  /** `YYYY-MM` bucket, or empty string when the source date is unusable. */
  monthKey: string;
}

function emptyCategoryAmounts(): Record<CostCategoryKey, number> {
  return { maintenance: 0, repairs: 0, fuel: 0, paperwork: 0, mods: 0 };
}

function toAmount(value: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

/** Extracts a `YYYY-MM` key from an ISO date or timestamp; returns `''` if invalid. */
function toMonthKey(value: string | null | undefined): string {
  if (typeof value !== 'string') return '';
  const match = /^(\d{4})-(\d{2})/.exec(value.trim());
  if (!match) return '';
  const year = match[1];
  const month = match[2];
  if (year === undefined || month === undefined) return '';
  return `${year}-${month}`;
}

function formatMonthKey(year: number, month: number): string {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}`;
}

function formatMonthLabel(year: number, month: number): string {
  const monthLabel = MONTH_LABELS[month - 1] ?? '';
  const shortYear = String(year).padStart(4, '0').slice(-2);
  return `${monthLabel} '${shortYear}`;
}

function makeTrendPoint(
  year: number,
  month: number,
  includeMods: boolean,
): MonthlySpendPoint {
  const base: MonthlySpendPoint = {
    monthKey: formatMonthKey(year, month),
    label: formatMonthLabel(year, month),
    maintenance: 0,
    repairs: 0,
    fuel: 0,
    paperwork: 0,
    total: 0,
  };
  if (includeMods) base.mods = 0;
  return base;
}

function resolveReferenceDate(asOfDateIso?: string): { year: number; month: number } {
  const candidates: Array<string | undefined> = [asOfDateIso, todayIsoDate()];
  for (const candidate of candidates) {
    if (typeof candidate !== 'string') continue;
    const match = /^(\d{4})-(\d{2})/.exec(candidate.trim());
    if (!match) continue;
    const year = Number(match[1]);
    const month = Number(match[2]);
    if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) {
      continue;
    }
    return { year, month };
  }
  const now = new Date();
  return { year: now.getFullYear(), month: now.getMonth() + 1 };
}

function resolveTrendMonths(trendMonths?: number): number {
  if (typeof trendMonths !== 'number' || !Number.isFinite(trendMonths)) {
    return DEFAULT_TREND_MONTHS;
  }
  return Math.max(1, Math.floor(trendMonths));
}

/**
 * A renewal is dated by the policy/document issue date when present, otherwise
 * by the day it was captured, otherwise by its expiry date.
 */
function renewalDateSource(renewal: Renewal): string | null {
  const issueDate = typeof renewal.issueDate === 'string' ? renewal.issueDate.trim() : '';
  if (issueDate.length > 0) return issueDate;
  const createdAt = typeof renewal.createdAt === 'string' ? renewal.createdAt.trim() : '';
  if (createdAt.length > 0) return createdAt.slice(0, 10);
  return renewal.expiryDate;
}

/**
 * Computes the cost analytics summary for the garage (or a single vehicle).
 *
 * Scope:
 *  - When `vehicleId` is a non-empty string, only that vehicle and its records
 *    are included.
 *  - Otherwise all non-archived vehicles and their records are included.
 */
export function computeCostAnalytics(
  params: ComputeCostAnalyticsParams,
): CostAnalyticsSummary {
  const {
    vehicles,
    serviceLogsWithDetails,
    fuelLogs,
    renewals,
    vehicleMods,
    includeMods = false,
    vehicleId,
    asOfDateIso,
    trendMonths,
  } = params;

  const selectedVehicleId = typeof vehicleId === 'string' ? vehicleId.trim() : '';
  const isVehicleScoped = selectedVehicleId.length > 0;

  const scopedVehicles = isVehicleScoped
    ? vehicles.filter((vehicle) => vehicle.id === selectedVehicleId)
    : vehicles.filter((vehicle) => !vehicle.isArchived);
  const scopedVehicleIds = new Set(scopedVehicles.map((vehicle) => vehicle.id));

  const isInScope = (recordVehicleId: string): boolean =>
    isVehicleScoped
      ? recordVehicleId === selectedVehicleId
      : scopedVehicleIds.has(recordVehicleId);

  const entries: SpendEntry[] = [];
  const addSpend = (
    recordVehicleId: string,
    category: CostCategoryKey,
    rawAmount: number,
    rawDate: string | null | undefined,
  ): void => {
    if (!isInScope(recordVehicleId)) return;
    entries.push({
      vehicleId: recordVehicleId,
      category,
      amount: toAmount(rawAmount),
      monthKey: toMonthKey(rawDate),
    });
  };

  // --- Collect attributed spend entries ----------------------------------
  for (const entry of serviceLogsWithDetails) {
    const { log, items } = entry;
    if (!isInScope(log.vehicleId)) continue;

    if (items.length === 0) {
      // Legacy / quick service log without line items: treat as maintenance.
      addSpend(log.vehicleId, 'maintenance', log.totalCost, log.date);
      continue;
    }

    for (const item of items) {
      const category: CostCategoryKey =
        item.itemType === 'repair' ? 'repairs' : 'maintenance';
      addSpend(
        log.vehicleId,
        category,
        toAmount(item.partsCost) + toAmount(item.laborCost),
        log.date,
      );
    }
  }

  for (const log of fuelLogs) {
    addSpend(log.vehicleId, 'fuel', log.totalCost, log.date);
  }

  for (const renewal of renewals) {
    addSpend(renewal.vehicleId, 'paperwork', renewal.cost, renewalDateSource(renewal));
  }

  // Installed mods spend is always summarized; only included in the spend
  // entries (and therefore totals/categories/trend) when `includeMods` is true.
  let modsSpend = 0;
  for (const mod of vehicleMods ?? []) {
    if (!isInScope(mod.vehicleId) || mod.status !== 'installed') continue;
    const amount = toAmount(mod.cost);
    modsSpend += amount;
    if (includeMods) {
      addSpend(mod.vehicleId, 'mods', amount, mod.date);
    }
  }

  // --- Time windows & monthly trend scaffolding ----------------------------
  const reference = resolveReferenceDate(asOfDateIso);
  const referenceMonthKey = formatMonthKey(reference.year, reference.month);
  const referenceYearKey = String(reference.year).padStart(4, '0');
  const monthCount = resolveTrendMonths(trendMonths);

  const monthlyTrend: MonthlySpendPoint[] = [];
  const trendByMonth = new Map<string, MonthlySpendPoint>();
  const referenceMonthIndex = reference.year * 12 + (reference.month - 1);
  for (let offset = monthCount - 1; offset >= 0; offset -= 1) {
    const monthIndex = referenceMonthIndex - offset;
    const year = Math.floor(monthIndex / 12);
    const month = (((monthIndex % 12) + 12) % 12) + 1;
    const point = makeTrendPoint(year, month, includeMods);
    monthlyTrend.push(point);
    trendByMonth.set(point.monthKey, point);
  }

  // --- Aggregate -----------------------------------------------------------
  const categoryTotals = emptyCategoryAmounts();
  const perVehicleSpend = new Map<string, number>();
  let monthSpend = 0;
  let yearSpend = 0;
  let lifetimeSpend = 0;

  for (const entry of entries) {
    categoryTotals[entry.category] += entry.amount;
    lifetimeSpend += entry.amount;
    perVehicleSpend.set(
      entry.vehicleId,
      (perVehicleSpend.get(entry.vehicleId) ?? 0) + entry.amount,
    );

    if (entry.monthKey === '') continue;

    if (entry.monthKey === referenceMonthKey) monthSpend += entry.amount;
    if (entry.monthKey.slice(0, 4) === referenceYearKey) yearSpend += entry.amount;

    const trendPoint = trendByMonth.get(entry.monthKey);
    if (trendPoint) {
      if (entry.category === 'mods') {
        trendPoint.mods = (trendPoint.mods ?? 0) + entry.amount;
      } else {
        trendPoint[entry.category] += entry.amount;
      }
      trendPoint.total += entry.amount;
    }
  }

  const categoryOrder = includeMods ? CATEGORY_ORDER_WITH_MODS : CATEGORY_ORDER;
  const categories: CategorySpendItem[] = categoryOrder.map((key) => {
    const amount = categoryTotals[key];
    return {
      key,
      label: CATEGORY_LABELS[key],
      amount,
      percentage: lifetimeSpend > 0 ? (amount / lifetimeSpend) * 100 : 0,
    };
  });

  // --- Distance tracking -----------------------------------------------------
  const odometersByVehicle = new Map<string, number[]>();
  const addOdometer = (recordVehicleId: string, value: number | null | undefined): void => {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return;
    if (!isInScope(recordVehicleId)) return;
    const existing = odometersByVehicle.get(recordVehicleId);
    if (existing) {
      existing.push(value);
    } else {
      odometersByVehicle.set(recordVehicleId, [value]);
    }
  };

  for (const vehicle of scopedVehicles) {
    addOdometer(vehicle.id, vehicle.currentOdometer);
  }
  for (const entry of serviceLogsWithDetails) {
    addOdometer(entry.log.vehicleId, entry.log.odometer);
  }
  for (const log of fuelLogs) {
    addOdometer(log.vehicleId, log.odometer);
  }

  const vehicleCostPerDistance: VehicleCostPerDistance[] = scopedVehicles.map((vehicle) => {
    const readings = odometersByVehicle.get(vehicle.id) ?? [];
    let minOdometer = Number.POSITIVE_INFINITY;
    let maxOdometer = Number.NEGATIVE_INFINITY;
    for (const reading of readings) {
      if (reading < minOdometer) minOdometer = reading;
      if (reading > maxOdometer) maxOdometer = reading;
    }
    const span = readings.length > 0 ? maxOdometer - minOdometer : 0;
    const trackedDistance = span > 0 ? span : null;
    const totalSpend = perVehicleSpend.get(vehicle.id) ?? 0;

    return {
      vehicleId: vehicle.id,
      vehicleName: vehicle.name,
      distanceUnit: vehicle.distanceUnit,
      totalSpend,
      trackedDistance,
      costPerDistance: trackedDistance !== null ? totalSpend / trackedDistance : null,
    };
  });

  // --- Combined cost-per-distance (only when units are comparable) -----------
  const eligible = vehicleCostPerDistance.filter(
    (entry) => entry.trackedDistance !== null && entry.trackedDistance > 0,
  );
  let primaryCostPerDistance: CostAnalyticsSummary['primaryCostPerDistance'] = null;
  const firstEligible = eligible[0];
  if (firstEligible !== undefined) {
    const unit = firstEligible.distanceUnit;
    let sameUnit = true;
    let totalSpendSum = 0;
    let totalDistanceSum = 0;
    for (const entry of eligible) {
      if (entry.distanceUnit !== unit) {
        sameUnit = false;
        break;
      }
      totalSpendSum += entry.totalSpend;
      totalDistanceSum += entry.trackedDistance ?? 0;
    }
    if (sameUnit && totalDistanceSum > 0) {
      primaryCostPerDistance = { value: totalSpendSum / totalDistanceSum, unit };
    }
  }

  return {
    monthSpend,
    yearSpend,
    lifetimeSpend,
    modsSpend,
    categories,
    monthlyTrend,
    vehicleCostPerDistance,
    primaryCostPerDistance,
  };
}
