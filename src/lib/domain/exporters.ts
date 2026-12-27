import type {
  CarCareBackup,
  FuelEfficiencyPoint,
  FuelLog,
  Renewal,
  ServiceLogWithDetails,
  Vehicle,
} from '@/types/domain';
import { carCareBackupSchema } from '@/lib/validation/schemas';
import { calculateFuelEfficiency } from './fuel-calculator';
import { formatEfficiencyUnit } from './formatters';

/**
 * Car Care — data portability helpers
 *
 * Pure serializers for full JSON backups and human-friendly CSV exports, plus
 * a small browser download trigger. All parsing helpers return result objects
 * and never throw on malformed user input.
 */

// ---------------------------------------------------------------------------
// JSON backup export / restore parsing
// ---------------------------------------------------------------------------

/** Serializes a validated backup payload as pretty-printed 2-space JSON. */
export function exportBackupToJsonString(backup: CarCareBackup): string {
  return JSON.stringify(backup, null, 2);
}

export type ParseBackupResult =
  | { ok: true; backup: CarCareBackup }
  | { ok: false; error: string };

function formatZodIssues(issues: ReadonlyArray<{ path: ReadonlyArray<PropertyKey>; message: string }>): string {
  const maxIssues = 5;
  const shown = issues.slice(0, maxIssues).map((issue) => {
    const path = issue.path.length > 0 ? issue.path.map((segment) => String(segment)).join('.') : 'backup';
    return `${path}: ${issue.message}`;
  });
  const remaining = issues.length - shown.length;
  const suffix = remaining > 0 ? ` (and ${remaining} more issue${remaining === 1 ? '' : 's'})` : '';
  return `Invalid backup file: ${shown.join('; ')}${suffix}`;
}

/**
 * Parses a backup JSON string and validates it strictly against the supported
 * V1 and V2 schemas. Returns a concise, human-readable error instead of throwing.
 */
export function parseAndValidateBackupJson(jsonText: string): ParseBackupResult {
  try {
    let parsed: unknown;
    try {
      parsed = JSON.parse(jsonText);
    } catch (error) {
      const detail = error instanceof Error ? error.message : 'unexpected token';
      return { ok: false, error: `Invalid JSON: ${detail}` };
    }

    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return { ok: false, error: 'Invalid backup file: expected a JSON object at the top level.' };
    }

    const record = parsed as Record<string, unknown>;
    if (!('schemaVersion' in record) || record.schemaVersion === undefined) {
      return {
        ok: false,
        error: 'Invalid backup file: missing schemaVersion. Expected schemaVersion 1 or 2.',
      };
    }
    if (record.schemaVersion !== 1 && record.schemaVersion !== 2) {
      return {
        ok: false,
        error: `Unsupported backup schemaVersion "${String(record.schemaVersion)}". Supported versions are 1 and 2.`,
      };
    }

    const result = carCareBackupSchema.safeParse(parsed);
    if (!result.success) {
      return { ok: false, error: formatZodIssues(result.error.issues) };
    }

    return { ok: true, backup: result.data as CarCareBackup };
  } catch (error) {
    const detail = error instanceof Error ? error.message : 'unknown error';
    return { ok: false, error: `Could not read backup file: ${detail}` };
  }
}

// ---------------------------------------------------------------------------
// CSV export helpers
// ---------------------------------------------------------------------------

/**
 * Escapes a single CSV cell per RFC 4180: cells containing a comma, quote,
 * CR, or LF are wrapped in double quotes with internal quotes doubled.
 * `null` and `undefined` become empty cells.
 */
export function escapeCsvCell(value: string | number | boolean | null | undefined): string {
  if (value === null || value === undefined) return '';
  const text = String(value);
  if (/[",\r\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

type CsvValue = string | number | boolean | null | undefined;

function buildCsv(header: ReadonlyArray<string>, rows: ReadonlyArray<ReadonlyArray<CsvValue>>): string {
  const lines: string[] = [header.map((cell) => escapeCsvCell(cell)).join(',')];
  for (const row of rows) {
    lines.push(row.map((cell) => escapeCsvCell(cell)).join(','));
  }
  return `${lines.join('\r\n')}\r\n`;
}

const SERVICE_LOG_HEADER = [
  'Date',
  'Vehicle',
  'Plate',
  'Odometer',
  'Distance Unit',
  'Title',
  'Provider',
  'Items',
  'Parts Cost',
  'Labor Cost',
  'Total Cost',
  'Warranty Expiry',
  'Notes',
] as const;

/** Exports bundled service visits (log + line items) to CSV. */
export function exportServiceLogsToCsv(
  logs: ServiceLogWithDetails[],
  vehiclesById: Record<string, Vehicle>,
): string {
  const rows = logs.map((entry): CsvValue[] => {
    const { log, items } = entry;
    const vehicle = vehiclesById[log.vehicleId];
    return [
      log.date,
      vehicle?.name ?? '',
      vehicle?.plateNumber ?? '',
      log.odometer,
      vehicle?.distanceUnit ?? '',
      log.title,
      log.isDiy ? 'DIY' : (log.shopName ?? ''),
      items.map((item) => item.name).join('; '),
      log.totalPartsCost,
      log.totalLaborCost,
      log.totalCost,
      log.warrantyExpiryDate ?? '',
      log.notes ?? '',
    ];
  });
  return buildCsv(SERVICE_LOG_HEADER, rows);
}

const FUEL_LOG_HEADER = [
  'Date',
  'Vehicle',
  'Plate',
  'Odometer',
  'Distance Unit',
  'Volume',
  'Fuel Unit',
  'Price Per Unit',
  'Total Cost',
  'Full Tank',
  'Efficiency',
  'Efficiency Unit',
  'Station',
  'Notes',
] as const;

/** Exports fuel logs to CSV, including full-tank-to-full-tank efficiency. */
export function exportFuelLogsToCsv(
  logs: FuelLog[],
  vehiclesById: Record<string, Vehicle>,
): string {
  // Efficiency is only meaningful within a vehicle's own fill-up history.
  const logsByVehicle = new Map<string, FuelLog[]>();
  for (const log of logs) {
    const bucket = logsByVehicle.get(log.vehicleId);
    if (bucket) bucket.push(log);
    else logsByVehicle.set(log.vehicleId, [log]);
  }

  const efficiencyByLogId = new Map<string, FuelEfficiencyPoint>();
  for (const vehicleLogs of logsByVehicle.values()) {
    for (const point of calculateFuelEfficiency(vehicleLogs)) {
      efficiencyByLogId.set(point.fuelLogId, point);
    }
  }

  const rows = logs.map((log): CsvValue[] => {
    const vehicle = vehiclesById[log.vehicleId];
    const point = efficiencyByLogId.get(log.id);
    const efficiency =
      point?.efficiency != null && Number.isFinite(point.efficiency)
        ? point.efficiency.toFixed(2)
        : '';
    const efficiencyUnit = vehicle
      ? formatEfficiencyUnit(vehicle.distanceUnit, vehicle.fuelUnit)
      : '';
    return [
      log.date,
      vehicle?.name ?? '',
      vehicle?.plateNumber ?? '',
      log.odometer,
      vehicle?.distanceUnit ?? '',
      log.volume,
      vehicle?.fuelUnit ?? '',
      log.pricePerUnit,
      log.totalCost,
      log.isFullTank,
      efficiency,
      efficiencyUnit,
      log.station ?? '',
      log.notes ?? '',
    ];
  });
  return buildCsv(FUEL_LOG_HEADER, rows);
}

const RENEWAL_HEADER = [
  'Vehicle',
  'Plate',
  'Type',
  'Title',
  'Provider',
  'Policy / Ref',
  'Issue Date',
  'Expiry Date',
  'Cost',
  'Notes',
] as const;

/** Exports renewals (registration, insurance, inspections, ...) to CSV. */
export function exportRenewalsToCsv(
  renewals: Renewal[],
  vehiclesById: Record<string, Vehicle>,
): string {
  const rows = renewals.map((renewal): CsvValue[] => {
    const vehicle = vehiclesById[renewal.vehicleId];
    return [
      vehicle?.name ?? '',
      vehicle?.plateNumber ?? '',
      renewal.type,
      renewal.title,
      renewal.provider ?? '',
      renewal.policyOrRefNumber ?? '',
      renewal.issueDate ?? '',
      renewal.expiryDate,
      renewal.cost,
      renewal.notes ?? '',
    ];
  });
  return buildCsv(RENEWAL_HEADER, rows);
}

// ---------------------------------------------------------------------------
// Browser download helper
// ---------------------------------------------------------------------------

/**
 * Triggers a client-side file download for text or binary content. No-ops in
 * non-browser environments where DOM/object URLs are unavailable.
 */
export function triggerBrowserDownload(
  content: string | Blob,
  fileName: string,
  mimeType: string,
): void {
  if (
    typeof document === 'undefined' ||
    typeof URL === 'undefined' ||
    typeof URL.createObjectURL !== 'function'
  ) {
    return;
  }

  const blob = typeof content === 'string' ? new Blob([content], { type: mimeType }) : content;
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.download = fileName;
  anchor.style.display = 'none';
  anchor.rel = 'noopener';
  document.body.appendChild(anchor);
  try {
    anchor.click();
  } finally {
    anchor.remove();
    setTimeout(() => {
      URL.revokeObjectURL(objectUrl);
    }, 1000);
  }
}
