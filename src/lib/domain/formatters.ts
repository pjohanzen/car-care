import type { AppSettings, DistanceUnit, FuelUnit } from '@/types/domain';

/**
 * Car Care — display formatters
 *
 * Pure, locale-stable formatting helpers used by the UI and tests.
 */

/** Formats a Date (default: now) as `YYYY-MM-DD` in local time. */
export function todayIsoDate(now: Date = new Date()): string {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

const currencyNumberFormatter = new Intl.NumberFormat('en-US', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/**
 * Formats an amount with thousands separators, two decimals, and the
 * user-configured currency symbol (e.g. `₱1,250.00`).
 */
export function formatCurrency(
  amount: number,
  settings: Pick<AppSettings, 'currencySymbol' | 'currencyCode'>,
): string {
  const safeAmount = Number.isFinite(amount) ? amount : 0;
  const absolute = currencyNumberFormatter.format(Math.abs(safeAmount));
  return safeAmount < 0
    ? `-${settings.currencySymbol}${absolute}`
    : `${settings.currencySymbol}${absolute}`;
}

const distanceNumberFormatter = new Intl.NumberFormat('en-US', {
  maximumFractionDigits: 2,
});

/** Formats a distance value with grouping, e.g. `12,450 km` or `1,250 hrs`. */
export function formatDistance(value: number, unit: DistanceUnit): string {
  const safeValue = Number.isFinite(value) ? value : 0;
  return `${distanceNumberFormatter.format(safeValue)} ${unit}`;
}

/**
 * Returns the conventional fuel-economy unit label for a distance/fuel unit
 * combination, e.g. `km/L`, `MPG`, `km/kWh`, `mi/kWh`, or `hrs/L`.
 */
export function formatEfficiencyUnit(distanceUnit: DistanceUnit, fuelUnit: FuelUnit): string {
  if (distanceUnit === 'mi' && fuelUnit === 'gal') return 'MPG';
  return `${distanceUnit}/${fuelUnit}`;
}
