import type {
  AppSettings,
  MaintenanceItem,
  Renewal,
  Vehicle,
} from '@/types/domain';
import {
  addDaysIso,
  evaluateMaintenanceItem,
} from './reminder-engine';
import { formatCurrency, todayIsoDate } from './formatters';

/**
 * Car Care — iCalendar (RFC 5545) export
 *
 * Builds deterministic all-day reminder events for maintenance due dates and
 * renewal expiries, then serializes them into a standards-compliant `.ics`
 * calendar with CRLF line endings, text escaping, and 75-octet line folding.
 */

export interface CalendarEventInput {
  uid: string;
  title: string;
  dateIso: string;
  description?: string;
  categories?: string[];
}

const DEFAULT_CALENDAR_NAME = 'Car Care Reminders';
const PROD_ID = '-//Car Care//Service Passport//EN';
const MAX_LINE_OCTETS = 75;

// ---------------------------------------------------------------------------
// Event building
// ---------------------------------------------------------------------------

function earliestIsoDate(candidates: Array<string | null>): string | null {
  let earliest: string | null = null;
  for (const candidate of candidates) {
    if (candidate == null) continue;
    if (earliest === null || candidate < earliest) earliest = candidate;
  }
  return earliest;
}

/**
 * Builds all-day reminder events for every active maintenance item on a
 * non-archived vehicle and every renewal on a non-archived vehicle.
 *
 * For dual-axis maintenance items the reminder lands on whichever due date
 * comes first: the time-based `nextDueDate` or the usage-projected
 * `estimatedDueDateFromUsage`. Results are sorted by date, then title.
 */
export function buildUpcomingEvents(params: {
  vehicles: Vehicle[];
  maintenanceItems: MaintenanceItem[];
  renewals: Renewal[];
  settings: AppSettings;
  asOfDateIso?: string;
}): CalendarEventInput[] {
  const { vehicles, maintenanceItems, renewals, settings } = params;
  const asOfDateIso = params.asOfDateIso ?? todayIsoDate();

  const vehiclesById = new Map<string, Vehicle>();
  for (const vehicle of vehicles) {
    vehiclesById.set(vehicle.id, vehicle);
  }

  const events: CalendarEventInput[] = [];

  // --- Maintenance reminders ----------------------------------------------
  for (const item of maintenanceItems) {
    if (!item.isActive) continue;
    const vehicle = vehiclesById.get(item.vehicleId);
    if (!vehicle || vehicle.isArchived) continue;

    const evaluation = evaluateMaintenanceItem(item, vehicle, settings, asOfDateIso);
    const dateIso = earliestIsoDate([
      evaluation.nextDueDate,
      evaluation.estimatedDueDateFromUsage,
    ]);
    if (dateIso === null) continue;

    const descriptionLines: string[] = [`Vehicle: ${vehicle.name}`];
    if (evaluation.nextDueOdometer != null) {
      descriptionLines.push(
        `Due odometer: ${evaluation.nextDueOdometer} ${vehicle.distanceUnit}`,
      );
    }
    if (evaluation.nextDueDate != null) {
      descriptionLines.push(`Due date: ${evaluation.nextDueDate}`);
    }
    if (evaluation.estimatedDueDateFromUsage != null) {
      descriptionLines.push(
        `Estimated due from usage: ${evaluation.estimatedDueDateFromUsage}`,
      );
    }
    descriptionLines.push(`Reminder date (whichever comes first): ${dateIso}`);

    events.push({
      uid: `maintenance-${item.id}`,
      title: `${vehicle.name}: ${item.name}`,
      dateIso,
      description: descriptionLines.join('\n'),
      categories: ['Maintenance', item.category],
    });
  }

  // --- Renewal reminders ---------------------------------------------------
  for (const renewal of renewals) {
    const vehicle = vehiclesById.get(renewal.vehicleId);
    if (!vehicle || vehicle.isArchived) continue;

    const descriptionLines: string[] = [
      `Vehicle: ${vehicle.name}`,
      `Type: ${renewal.type}`,
    ];
    if (renewal.provider) {
      descriptionLines.push(`Provider: ${renewal.provider}`);
    }
    if (renewal.policyOrRefNumber) {
      descriptionLines.push(`Policy/Ref: ${renewal.policyOrRefNumber}`);
    }
    descriptionLines.push(`Expiry date: ${renewal.expiryDate}`);
    descriptionLines.push(`Cost: ${formatCurrency(renewal.cost, settings)}`);
    if (renewal.notes) {
      descriptionLines.push(`Notes: ${renewal.notes}`);
    }

    events.push({
      uid: `renewal-${renewal.id}`,
      title: `${vehicle.name}: ${renewal.title}`,
      dateIso: renewal.expiryDate,
      description: descriptionLines.join('\n'),
      categories: ['Renewal', renewal.type],
    });
  }

  return events.sort((a, b) => {
    if (a.dateIso !== b.dateIso) return a.dateIso < b.dateIso ? -1 : 1;
    if (a.title !== b.title) return a.title < b.title ? -1 : 1;
    if (a.uid !== b.uid) return a.uid < b.uid ? -1 : 1;
    return 0;
  });
}

// ---------------------------------------------------------------------------
// RFC 5545 serialization
// ---------------------------------------------------------------------------

/** Escapes TEXT values per RFC 5545 section 3.3.11. */
function escapeIcsText(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/\r\n|\r|\n/g, '\\n')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,');
}

const textEncoder = new TextEncoder();

/**
 * Folds a content line so no physical line exceeds 75 octets, using CRLF plus
 * a single space as the continuation marker. Multi-byte UTF-8 characters are
 * never split across lines.
 */
function foldIcsLine(line: string): string {
  if (textEncoder.encode(line).length <= MAX_LINE_OCTETS) return line;

  const segments: string[] = [];
  let current = '';
  let currentOctets = 0;
  let limit = MAX_LINE_OCTETS;

  for (const char of line) {
    const charOctets = textEncoder.encode(char).length;
    if (currentOctets + charOctets > limit && current.length > 0) {
      segments.push(current);
      current = char;
      currentOctets = charOctets;
      // Continuation lines begin with a single space octet.
      limit = MAX_LINE_OCTETS - 1;
    } else {
      current += char;
      currentOctets += charOctets;
    }
  }
  if (current.length > 0) segments.push(current);

  return segments.join('\r\n ');
}

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

/** Formats a Date as an RFC 5545 UTC timestamp, e.g. `20261225T080000Z`. */
function formatUtcTimestamp(date: Date): string {
  return (
    `${String(date.getUTCFullYear()).padStart(4, '0')}` +
    `${pad2(date.getUTCMonth() + 1)}` +
    `${pad2(date.getUTCDate())}` +
    `T${pad2(date.getUTCHours())}${pad2(date.getUTCMinutes())}${pad2(date.getUTCSeconds())}Z`
  );
}

/**
 * Converts a strict `YYYY-MM-DD` calendar date to the RFC 5545 compact date
 * form `YYYYMMDD`, validating that the date is a real calendar day.
 */
function toIcsDate(isoDate: string): string {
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
  return `${match[1]}${match[2]}${match[3]}`;
}

/** Strips line breaks from UIDs so a crafted value cannot inject properties. */
function sanitizeUid(uid: string): string {
  return uid.replace(/[\r\n]+/g, '');
}

/**
 * Serializes events into an RFC 5545 iCalendar document using CRLF line
 * endings. Each all-day event spans one day (DTEND is the next calendar day)
 * and carries a 7-day display alarm.
 */
export function generateIcsCalendar(
  events: CalendarEventInput[],
  calendarName?: string,
): string {
  const resolvedCalendarName = calendarName?.trim() || DEFAULT_CALENDAR_NAME;
  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    `PRODID:${PROD_ID}`,
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${escapeIcsText(resolvedCalendarName)}`,
  ];

  const dtStamp = formatUtcTimestamp(new Date());

  for (const event of events) {
    const startDate = toIcsDate(event.dateIso);
    const endDate = toIcsDate(addDaysIso(event.dateIso, 1));

    lines.push('BEGIN:VEVENT');
    lines.push(`UID:${sanitizeUid(event.uid)}@carcare.local`);
    lines.push(`DTSTAMP:${dtStamp}`);
    lines.push(`DTSTART;VALUE=DATE:${startDate}`);
    lines.push(`DTEND;VALUE=DATE:${endDate}`);
    lines.push(`SUMMARY:${escapeIcsText(event.title)}`);

    if (event.description && event.description.trim().length > 0) {
      lines.push(`DESCRIPTION:${escapeIcsText(event.description)}`);
    }
    if (event.categories && event.categories.length > 0) {
      lines.push(
        `CATEGORIES:${event.categories.map((category) => escapeIcsText(category)).join(',')}`,
      );
    }

    lines.push('BEGIN:VALARM');
    lines.push('ACTION:DISPLAY');
    lines.push('TRIGGER:-P7D');
    lines.push('DESCRIPTION:Upcoming Car Care reminder');
    lines.push('END:VALARM');
    lines.push('END:VEVENT');
  }

  lines.push('END:VCALENDAR');

  return `${lines.map(foldIcsLine).join('\r\n')}\r\n`;
}
