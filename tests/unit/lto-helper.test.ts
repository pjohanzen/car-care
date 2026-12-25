import { describe, expect, it } from 'vitest';
import { getPhLtoRenewalSchedule } from '@/lib/domain/lto-helper';

describe('getPhLtoRenewalSchedule — last digit maps to renewal month', () => {
  const cases: Array<[string, number, string]> = [
    ['ABC 121', 1, 'January'],
    ['ABC 122', 2, 'February'],
    ['ABC 123', 3, 'March'],
    ['ABC 124', 4, 'April'],
    ['ABC 125', 5, 'May'],
    ['ABC 126', 6, 'June'],
    ['ABC 127', 7, 'July'],
    ['ABC 128', 8, 'August'],
    ['ABC 129', 9, 'September'],
    ['ABC 120', 10, 'October'],
  ];

  it.each(cases)('plate ending %s -> month %i (%s)', (plate, expectedMonth, expectedName) => {
    const schedule = getPhLtoRenewalSchedule(plate, '2026-01-01');
    expect(schedule.valid).toBe(true);
    expect(schedule.lastDigit).toBe(Number(plate.slice(-1)));
    expect(schedule.renewalMonth).toBe(expectedMonth);
    expect(schedule.renewalMonthName).toBe(expectedName);
  });
});

describe('getPhLtoRenewalSchedule — second-to-last digit maps to week window', () => {
  const cases: Array<[number, 1 | 2 | 3 | 4, string]> = [
    [1, 1, '1–7'],
    [2, 1, '1–7'],
    [3, 1, '1–7'],
    [4, 2, '8–14'],
    [5, 2, '8–14'],
    [6, 2, '8–14'],
    [7, 3, '15–21'],
    [8, 3, '15–21'],
    [9, 4, '22–end of month'],
    [0, 4, '22–end of month'],
  ];

  it.each(cases)('second-to-last digit %i -> week %i (%s)', (digit, expectedWeek, expectedRange) => {
    const schedule = getPhLtoRenewalSchedule(`XYZ ${digit}1`, '2026-01-01');
    expect(schedule.valid).toBe(true);
    expect(schedule.secondToLastDigit).toBe(digit);
    expect(schedule.lastDigit).toBe(1); // January
    expect(schedule.weekNumber).toBe(expectedWeek);
    expect(schedule.dayRangeLabel).toBe(expectedRange);
  });
});

describe('getPhLtoRenewalSchedule — deadlines and rollover', () => {
  it('computes the next deadline for a car plate (NGA 4825 -> May, week 1)', () => {
    const schedule = getPhLtoRenewalSchedule('NGA 4825', '2026-12-25');
    expect(schedule).toMatchObject({
      valid: true,
      normalizedPlate: 'NGA4825',
      lastDigit: 5,
      secondToLastDigit: 2,
      renewalMonth: 5,
      renewalMonthName: 'May',
      weekNumber: 1,
      dayRangeLabel: '1–7',
      nextSuggestedExpiryDate: '2027-05-07',
    });
    expect(schedule.summary).toContain('May');
    expect(schedule.summary).toContain('Week 1');
    expect(schedule.summary).toContain('2027-05-07');
  });

  it('keeps the current year while the deadline is today or in the future', () => {
    expect(getPhLtoRenewalSchedule('NGA 4825', '2026-05-07').nextSuggestedExpiryDate).toBe(
      '2026-05-07',
    );
    expect(getPhLtoRenewalSchedule('NGA 4825', '2026-01-01').nextSuggestedExpiryDate).toBe(
      '2026-05-07',
    );
  });

  it('rolls to next year once the deadline has passed', () => {
    expect(getPhLtoRenewalSchedule('NGA 4825', '2026-05-08').nextSuggestedExpiryDate).toBe(
      '2027-05-07',
    );
  });

  it('handles week 2 and week 3 deadline days', () => {
    // second-to-last 4 -> week 2 (day 14), last 3 -> March
    expect(getPhLtoRenewalSchedule('ABC 43', '2026-01-01').nextSuggestedExpiryDate).toBe(
      '2026-03-14',
    );
    // second-to-last 8 -> week 3 (day 21), last 7 -> July
    expect(getPhLtoRenewalSchedule('ABC 87', '2026-01-01').nextSuggestedExpiryDate).toBe(
      '2026-07-21',
    );
  });

  it('handles week 4 deadlines as the last day of the renewal month', () => {
    // digits 902 -> week 4 (second-to-last 0), February (last 2)
    expect(getPhLtoRenewalSchedule('AB 902', '2027-01-01').nextSuggestedExpiryDate).toBe(
      '2027-02-28',
    );
    expect(getPhLtoRenewalSchedule('AB 902', '2026-01-01').nextSuggestedExpiryDate).toBe(
      '2026-02-28',
    );
    // Leap year February
    expect(getPhLtoRenewalSchedule('AB 902', '2028-01-01').nextSuggestedExpiryDate).toBe(
      '2028-02-29',
    );
    // Day after deadline rolls to next year
    expect(getPhLtoRenewalSchedule('AB 902', '2027-03-01').nextSuggestedExpiryDate).toBe(
      '2028-02-29',
    );
    // October (last digit 0) week 4 -> Oct 31
    expect(getPhLtoRenewalSchedule('AB 990', '2026-01-01').nextSuggestedExpiryDate).toBe(
      '2026-10-31',
    );
  });

  it('handles a Philippine motorcycle plate (712 KBA -> February, week 1)', () => {
    const schedule = getPhLtoRenewalSchedule('712 KBA', '2026-12-25');
    expect(schedule).toMatchObject({
      valid: true,
      normalizedPlate: '712KBA',
      lastDigit: 2,
      secondToLastDigit: 1,
      renewalMonth: 2,
      renewalMonthName: 'February',
      weekNumber: 1,
      dayRangeLabel: '1–7',
      nextSuggestedExpiryDate: '2027-02-07',
    });
  });

  it('derives the second-to-last digit from the full digit sequence, ignoring letters', () => {
    // Digits are 4, 8, 9, 1 -> last 1 (January), second-to-last 9 (week 4)
    const schedule = getPhLtoRenewalSchedule('NGA 4891', '2026-01-01');
    expect(schedule.lastDigit).toBe(1);
    expect(schedule.secondToLastDigit).toBe(9);
    expect(schedule.weekNumber).toBe(4);
    expect(schedule.nextSuggestedExpiryDate).toBe('2026-01-31');
  });
});

describe('getPhLtoRenewalSchedule — normalization, single digit, and invalid plates', () => {
  it('normalizes case, spaces, and punctuation', () => {
    const schedule = getPhLtoRenewalSchedule('  nga-4825 ', '2026-12-25');
    expect(schedule.valid).toBe(true);
    expect(schedule.normalizedPlate).toBe('NGA4825');
    expect(schedule.renewalMonthName).toBe('May');
  });

  it('returns invalid for empty, whitespace, or digit-less plates', () => {
    for (const plate of ['', '   ', 'ABC', 'ABC DEF', '!@#$%']) {
      const schedule = getPhLtoRenewalSchedule(plate, '2026-12-25');
      expect(schedule.valid).toBe(false);
      expect(schedule.renewalMonth).toBeUndefined();
      expect(schedule.weekNumber).toBeUndefined();
      expect(schedule.nextSuggestedExpiryDate).toBeUndefined();
      expect(schedule.summary).toBeUndefined();
    }
    expect(getPhLtoRenewalSchedule('', '2026-12-25').normalizedPlate).toBe('');
    expect(getPhLtoRenewalSchedule('abc', '2026-12-25').normalizedPlate).toBe('ABC');
  });

  it('handles a single-digit plate with month info but no week window', () => {
    const schedule = getPhLtoRenewalSchedule('A 5', '2026-12-25');
    expect(schedule.valid).toBe(true);
    expect(schedule.normalizedPlate).toBe('A5');
    expect(schedule.lastDigit).toBe(5);
    expect(schedule.secondToLastDigit).toBeUndefined();
    expect(schedule.renewalMonth).toBe(5);
    expect(schedule.renewalMonthName).toBe('May');
    expect(schedule.weekNumber).toBeUndefined();
    expect(schedule.dayRangeLabel).toBeUndefined();
    // Latest safe deadline: end of May; 2026-05-31 already passed by reference date.
    expect(schedule.nextSuggestedExpiryDate).toBe('2027-05-31');
    expect(schedule.summary).toContain('May');
  });

  it('computes the single-digit month-end deadline in the current year when upcoming', () => {
    const schedule = getPhLtoRenewalSchedule('A 5', '2026-01-01');
    expect(schedule.nextSuggestedExpiryDate).toBe('2026-05-31');
  });

  it('accepts a full ISO timestamp as the reference date', () => {
    const schedule = getPhLtoRenewalSchedule('NGA 4825', '2026-05-08T12:30:00.000Z');
    expect(schedule.nextSuggestedExpiryDate).toBe('2027-05-07');
  });

  it('falls back to today when the reference date is invalid', () => {
    const schedule = getPhLtoRenewalSchedule('NGA 4825', 'not-a-date');
    expect(schedule.valid).toBe(true);
    expect(schedule.nextSuggestedExpiryDate).toMatch(/^\d{4}-05-07$/);
  });
});
