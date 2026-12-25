import { todayIsoDate } from './formatters';

/**
 * Car Care — Philippine LTO plate-ending renewal helper
 *
 * LTO's annual registration schedule is keyed to the last digit of the plate
 * (renewal month) and the second-to-last digit (week window within that month):
 *
 *   Last digit:        1=Jan 2=Feb 3=Mar 4=Apr 5=May 6=Jun 7=Jul 8=Aug 9=Sep 0=Oct
 *   Second-to-last:    1,2,3 -> Week 1 (days 1–7)
 *                      4,5,6 -> Week 2 (days 8–14)
 *                      7,8   -> Week 3 (days 15–21)
 *                      9,0   -> Week 4 (days 22–end of month)
 *
 * This is a scheduling helper only; it does not constitute legal advice.
 */

export interface PhLtoSchedule {
  valid: boolean;
  normalizedPlate: string;
  lastDigit?: number;
  secondToLastDigit?: number;
  renewalMonth?: number;
  renewalMonthName?: string;
  weekNumber?: 1 | 2 | 3 | 4;
  dayRangeLabel?: string;
  summary?: string;
  nextSuggestedExpiryDate?: string;
}

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

const WEEK_WINDOWS: Record<number, { week: 1 | 2 | 3 | 4; range: string }> = {
  1: { week: 1, range: '1–7' },
  2: { week: 1, range: '1–7' },
  3: { week: 1, range: '1–7' },
  4: { week: 2, range: '8–14' },
  5: { week: 2, range: '8–14' },
  6: { week: 2, range: '8–14' },
  7: { week: 3, range: '15–21' },
  8: { week: 3, range: '15–21' },
  9: { week: 4, range: '22–end of month' },
  0: { week: 4, range: '22–end of month' },
};

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

function formatIsoDate(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, '0')}-${pad2(month)}-${pad2(day)}`;
}

function lastDayOfMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function normalizeReferenceDate(referenceDateIso?: string): string {
  if (referenceDateIso) {
    const candidate = referenceDateIso.slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(candidate)) {
      const [y, m, d] = candidate.split('-').map(Number);
      const probe = new Date(Date.UTC(y as number, (m as number) - 1, d as number));
      if (
        probe.getUTCFullYear() === y &&
        probe.getUTCMonth() === (m as number) - 1 &&
        probe.getUTCDate() === d
      ) {
        return candidate;
      }
    }
  }
  return todayIsoDate();
}

/** Maps the plate's last digit to its LTO renewal month (1=Jan … 9=Sep, 0=Oct). */
function monthFromLastDigit(lastDigit: number): number {
  return lastDigit === 0 ? 10 : lastDigit;
}

function weekDeadlineDay(week: 1 | 2 | 3 | 4, year: number, month: number): number {
  if (week === 1) return 7;
  if (week === 2) return 14;
  if (week === 3) return 21;
  return lastDayOfMonth(year, month);
}

/**
 * Builds the LTO renewal schedule for a plate number as of a reference date
 * (defaults to today). `nextSuggestedExpiryDate` is the next upcoming deadline
 * day for the plate's week window, rolling to the following year once the
 * current year's deadline has passed.
 */
export function getPhLtoRenewalSchedule(
  plateNumber: string,
  referenceDateIso?: string,
): PhLtoSchedule {
  const normalizedPlate = (plateNumber ?? '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
  const digitCharacters = normalizedPlate.replace(/\D/g, '');

  if (digitCharacters.length === 0) {
    return { valid: false, normalizedPlate };
  }

  const lastDigit = Number(digitCharacters[digitCharacters.length - 1]);
  const secondToLastDigit =
    digitCharacters.length >= 2
      ? Number(digitCharacters[digitCharacters.length - 2])
      : undefined;

  const renewalMonth = monthFromLastDigit(lastDigit);
  const renewalMonthName = MONTH_NAMES[renewalMonth - 1] as string;

  const referenceDate = normalizeReferenceDate(referenceDateIso);
  const referenceYear = Number(referenceDate.slice(0, 4));

  const base: PhLtoSchedule = {
    valid: true,
    normalizedPlate,
    lastDigit,
    renewalMonth,
    renewalMonthName,
  };
  if (secondToLastDigit !== undefined) base.secondToLastDigit = secondToLastDigit;

  if (secondToLastDigit === undefined) {
    // Only one digit: month is known, but the week window cannot be determined.
    // Suggest the latest safe deadline — the last day of the renewal month.
    let deadlineYear = referenceYear;
    let deadline = formatIsoDate(
      deadlineYear,
      renewalMonth,
      lastDayOfMonth(deadlineYear, renewalMonth),
    );
    if (deadline < referenceDate) {
      deadlineYear += 1;
      deadline = formatIsoDate(
        deadlineYear,
        renewalMonth,
        lastDayOfMonth(deadlineYear, renewalMonth),
      );
    }
    return {
      ...base,
      summary: `Renew in ${renewalMonthName}; week window unavailable from this plate — renew by ${deadline}.`,
      nextSuggestedExpiryDate: deadline,
    };
  }

  const window = WEEK_WINDOWS[secondToLastDigit] as { week: 1 | 2 | 3 | 4; range: string };

  let deadlineYear = referenceYear;
  let deadlineDay = weekDeadlineDay(window.week, deadlineYear, renewalMonth);
  let deadline = formatIsoDate(deadlineYear, renewalMonth, deadlineDay);
  if (deadline < referenceDate) {
    deadlineYear += 1;
    deadlineDay = weekDeadlineDay(window.week, deadlineYear, renewalMonth);
    deadline = formatIsoDate(deadlineYear, renewalMonth, deadlineDay);
  }

  return {
    ...base,
    weekNumber: window.week,
    dayRangeLabel: window.range,
    summary: `Renew in ${renewalMonthName} (Week ${window.week}, days ${window.range}). Suggested deadline: ${deadline}.`,
    nextSuggestedExpiryDate: deadline,
  };
}
