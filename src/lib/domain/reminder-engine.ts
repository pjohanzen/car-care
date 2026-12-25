import type {
  AppSettings,
  MaintenanceEvaluation,
  MaintenanceItem,
  Renewal,
  RenewalEvaluation,
  ReminderStatus,
  Vehicle,
} from '@/types/domain';
import { todayIsoDate } from './formatters';

/**
 * Car Care — Dual-axis "whichever comes first" reminder engine
 *
 * Evaluates maintenance items on two independent axes:
 *  - Distance/odometer axis (`intervalDistance` + `lastDoneOdometer`)
 *  - Time/date axis (`intervalMonths` + `lastDoneDate`)
 *
 * All date math is performed on calendar dates in UTC so that DST changes never
 * shift a result by a day.
 */

const MS_PER_DAY = 86_400_000;

interface IsoDateParts {
  year: number;
  month: number; // 1-12
  day: number;
}

function parseIsoDateParts(isoDate: string): IsoDateParts {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!match) throw new RangeError(`Invalid ISO date: ${isoDate}`);
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (
    probe.getUTCFullYear() !== year ||
    probe.getUTCMonth() !== month - 1 ||
    probe.getUTCDate() !== day
  ) {
    throw new RangeError(`Invalid ISO date: ${isoDate}`);
  }
  return { year, month, day };
}

function formatIsoDateParts(year: number, month: number, day: number): string {
  const yearText = String(year).padStart(4, '0');
  const monthText = String(month).padStart(2, '0');
  const dayText = String(day).padStart(2, '0');
  return `${yearText}-${monthText}-${dayText}`;
}

function lastDayOfMonth(year: number, month: number): number {
  // Day 0 of the next month is the last day of the requested month.
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/**
 * Adds calendar months to an ISO date, clamping the day to the target month's
 * last day (e.g. `2026-01-31` + 1 month -> `2026-02-28`).
 */
export function addMonthsIso(isoDate: string, months: number): string {
  const { year, month, day } = parseIsoDateParts(isoDate);
  const totalMonths = year * 12 + (month - 1) + Math.trunc(months);
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonthIndex = ((totalMonths % 12) + 12) % 12; // 0-11
  const targetMonth = targetMonthIndex + 1;
  const clampedDay = Math.min(day, lastDayOfMonth(targetYear, targetMonth));
  return formatIsoDateParts(targetYear, targetMonth, clampedDay);
}

/** Adds calendar days to an ISO date. */
export function addDaysIso(isoDate: string, days: number): string {
  const { year, month, day } = parseIsoDateParts(isoDate);
  const date = new Date(Date.UTC(year, month - 1, day + Math.trunc(days)));
  return formatIsoDateParts(
    date.getUTCFullYear(),
    date.getUTCMonth() + 1,
    date.getUTCDate(),
  );
}

/** Whole-day difference `to - from` between two ISO dates. */
export function daysBetweenIso(fromIso: string, toIso: string): number {
  const from = parseIsoDateParts(fromIso);
  const to = parseIsoDateParts(toIso);
  const fromMs = Date.UTC(from.year, from.month - 1, from.day);
  const toMs = Date.UTC(to.year, to.month - 1, to.day);
  return Math.round((toMs - fromMs) / MS_PER_DAY);
}

/**
 * Projects the vehicle odometer for `asOfDateIso` from the last recorded
 * odometer reading and estimated daily usage. Returns the last recorded
 * odometer unchanged when projection is disabled/unavailable or when the
 * reference date precedes the odometer reading date.
 */
export function projectOdometer(
  vehicle: Vehicle,
  asOfDateIso: string,
  useProjection: boolean,
): number {
  const usage = vehicle.estimatedDailyUsage;
  if (!useProjection || usage == null || usage <= 0) return vehicle.currentOdometer;

  const readingDate = vehicle.odometerUpdatedAt.slice(0, 10);
  let elapsedDays: number;
  try {
    elapsedDays = daysBetweenIso(readingDate, asOfDateIso);
  } catch {
    return vehicle.currentOdometer;
  }
  if (elapsedDays <= 0) return vehicle.currentOdometer;
  return vehicle.currentOdometer + usage * elapsedDays;
}

function statusFromRemaining(
  remaining: number,
  warningThreshold: number,
): ReminderStatus {
  if (remaining <= 0) return 'OVERDUE';
  if (remaining <= warningThreshold) return 'DUE_SOON';
  return 'OK';
}

const STATUS_SEVERITY: Record<ReminderStatus, number> = {
  OK: 0,
  DUE_SOON: 1,
  OVERDUE: 2,
};

function worstStatus(a: ReminderStatus, b: ReminderStatus): ReminderStatus {
  return STATUS_SEVERITY[a] >= STATUS_SEVERITY[b] ? a : b;
}

/**
 * Evaluates a maintenance item on both axes and returns the combined,
 * whichever-comes-first result.
 */
export function evaluateMaintenanceItem(
  item: MaintenanceItem,
  vehicle: Vehicle,
  settings: AppSettings,
  asOfDateIso: string = todayIsoDate(),
): MaintenanceEvaluation {
  const projectedOdometer = projectOdometer(vehicle, asOfDateIso, settings.useOdometerProjection);

  // --- Distance axis -----------------------------------------------------
  const distanceActive = item.intervalDistance != null && item.lastDoneOdometer != null;
  let distanceStatus: ReminderStatus | 'UNSET' = 'UNSET';
  let nextDueOdometer: number | null = null;
  let remainingDistance: number | null = null;

  if (distanceActive && item.intervalDistance != null && item.lastDoneOdometer != null) {
    nextDueOdometer = item.lastDoneOdometer + item.intervalDistance;
    remainingDistance = nextDueOdometer - projectedOdometer;
    const warningDistance = item.warningDistance ?? settings.defaultWarningDistance;
    distanceStatus = statusFromRemaining(remainingDistance, warningDistance);
  }

  // --- Time axis ---------------------------------------------------------
  const timeActive = item.intervalMonths != null && item.lastDoneDate != null;
  let timeStatus: ReminderStatus | 'UNSET' = 'UNSET';
  let nextDueDate: string | null = null;
  let remainingDays: number | null = null;

  if (timeActive && item.intervalMonths != null && item.lastDoneDate != null) {
    nextDueDate = addMonthsIso(item.lastDoneDate, item.intervalMonths);
    remainingDays = daysBetweenIso(asOfDateIso, nextDueDate);
    const warningDays = item.warningDays ?? settings.defaultWarningDays;
    timeStatus = statusFromRemaining(remainingDays, warningDays);
  }

  // --- Combined result ---------------------------------------------------
  const hasDistance = distanceStatus !== 'UNSET';
  const hasTime = timeStatus !== 'UNSET';

  let status: ReminderStatus = 'OK';
  let triggerAxis: MaintenanceEvaluation['triggerAxis'] = 'none';

  if (hasDistance && hasTime) {
    const distance = distanceStatus as ReminderStatus;
    const time = timeStatus as ReminderStatus;
    status = worstStatus(distance, time);
    if (distance === time) {
      triggerAxis = 'both';
    } else if (STATUS_SEVERITY[distance] > STATUS_SEVERITY[time]) {
      triggerAxis = 'distance';
    } else {
      triggerAxis = 'time';
    }
  } else if (hasDistance) {
    status = distanceStatus as ReminderStatus;
    triggerAxis = 'distance';
  } else if (hasTime) {
    status = timeStatus as ReminderStatus;
    triggerAxis = 'time';
  }

  // --- Usage-based due-date estimate ------------------------------------
  let estimatedDueDateFromUsage: string | null = null;
  const dailyUsage = vehicle.estimatedDailyUsage;
  if (remainingDistance != null && dailyUsage != null && dailyUsage > 0) {
    const daysUntilDue = Math.ceil(remainingDistance / dailyUsage);
    try {
      estimatedDueDateFromUsage = addDaysIso(asOfDateIso, daysUntilDue);
    } catch {
      estimatedDueDateFromUsage = null;
    }
  }

  return {
    item,
    status,
    distanceStatus,
    timeStatus,
    triggerAxis,
    nextDueOdometer,
    remainingDistance,
    nextDueDate,
    remainingDays,
    projectedOdometer,
    estimatedDueDateFromUsage,
  };
}

/** Evaluates a list of maintenance items for the same vehicle/settings. */
export function evaluateVehicleMaintenance(
  items: MaintenanceItem[],
  vehicle: Vehicle,
  settings: AppSettings,
  asOfDateIso: string = todayIsoDate(),
): MaintenanceEvaluation[] {
  return items.map((item) =>
    evaluateMaintenanceItem(item, vehicle, settings, asOfDateIso),
  );
}

/** Evaluates a renewal's expiry countdown against the configured warning window. */
export function evaluateRenewal(
  renewal: Renewal,
  settings: AppSettings,
  asOfDateIso: string = todayIsoDate(),
): RenewalEvaluation {
  const remainingDays = daysBetweenIso(asOfDateIso, renewal.expiryDate);
  const warningDays = renewal.warningDays ?? settings.defaultRenewalWarningDays;
  const status = statusFromRemaining(remainingDays, warningDays);
  return { renewal, status, remainingDays };
}

/** Evaluates a list of renewals. */
export function evaluateRenewals(
  renewals: Renewal[],
  settings: AppSettings,
  asOfDateIso: string = todayIsoDate(),
): RenewalEvaluation[] {
  return renewals.map((renewal) => evaluateRenewal(renewal, settings, asOfDateIso));
}
