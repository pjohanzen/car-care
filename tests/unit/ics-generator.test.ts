import { describe, expect, it } from 'vitest';
import {
  buildUpcomingEvents,
  generateIcsCalendar,
  type CalendarEventInput,
} from '@/lib/domain/ics-generator';
import {
  DEFAULT_APP_SETTINGS,
  type AppSettings,
  type MaintenanceItem,
  type Renewal,
  type Vehicle,
} from '@/types/domain';

const NOW = '2026-12-25T08:00:00.000Z';
const AS_OF = '2026-12-25';
const settings: AppSettings = { ...DEFAULT_APP_SETTINGS };

function makeVehicle(overrides: Partial<Vehicle> = {}): Vehicle {
  return {
    id: 'veh_1',
    name: 'Daily Driver',
    make: 'Toyota',
    model: 'Corolla Altis',
    year: 2022,
    type: 'car',
    distanceUnit: 'km',
    fuelUnit: 'L',
    currentOdometer: 10_000,
    odometerUpdatedAt: NOW,
    estimatedDailyUsage: 30,
    isArchived: false,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

function makeItem(overrides: Partial<MaintenanceItem> = {}): MaintenanceItem {
  return {
    id: 'mnt_1',
    vehicleId: 'veh_1',
    name: 'Engine oil & filter',
    category: 'fluid',
    intervalDistance: 5_000,
    intervalMonths: 6,
    lastDoneDate: '2026-10-01',
    lastDoneOdometer: 8_000,
    warningDistance: 500,
    warningDays: 14,
    isActive: true,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

function makeRenewal(overrides: Partial<Renewal> = {}): Renewal {
  return {
    id: 'ren_1',
    vehicleId: 'veh_1',
    type: 'registration',
    title: 'LTO Registration',
    provider: 'LTO',
    policyOrRefNumber: 'OR-2026-001',
    issueDate: '2026-05-07',
    expiryDate: '2027-05-07',
    cost: 2_300,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

const encoder = new TextEncoder();

function physicalLines(ics: string): string[] {
  expect(ics.endsWith('\r\n')).toBe(true);
  return ics.slice(0, -2).split('\r\n');
}

function unfold(ics: string): string {
  return ics.replace(/\r\n /g, '');
}

describe('generateIcsCalendar — RFC 5545 structure', () => {
  it('emits required calendar headers, CRLF endings, and no bare LF', () => {
    const ics = generateIcsCalendar([]);

    const lines = physicalLines(ics);
    expect(lines).toEqual([
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//Car Care//Service Passport//EN',
      'CALSCALE:GREGORIAN',
      'METHOD:PUBLISH',
      'X-WR-CALNAME:Car Care Reminders',
      'END:VCALENDAR',
    ]);
    // Every line break is CRLF.
    expect(ics.replace(/\r\n/g, '')).not.toMatch(/[\r\n]/);
    expect(ics).not.toContain('BEGIN:VEVENT');
  });

  it('uses the provided calendar name (escaped) and falls back for blank names', () => {
    const custom = generateIcsCalendar([], 'My Car, Care; Calendar');
    expect(physicalLines(custom)).toContain('X-WR-CALNAME:My Car\\, Care\\; Calendar');

    const blank = generateIcsCalendar([], '   ');
    expect(physicalLines(blank)).toContain('X-WR-CALNAME:Car Care Reminders');

    const empty = generateIcsCalendar([], '');
    expect(physicalLines(empty)).toContain('X-WR-CALNAME:Car Care Reminders');
  });

  it('serializes an all-day VEVENT with UID, DTSTAMP, DTSTART/DTEND, DESCRIPTION, CATEGORIES, and VALARM', () => {
    const event: CalendarEventInput = {
      uid: 'evt_1',
      title: 'Oil change',
      dateIso: '2027-03-15',
      description: 'Bring 5W-30',
      categories: ['Maintenance', 'fluid'],
    };

    const lines = physicalLines(generateIcsCalendar([event]));

    expect(lines).toContain('UID:evt_1@carcare.local');
    expect(lines).toContain('DTSTART;VALUE=DATE:20270315');
    expect(lines).toContain('DTEND;VALUE=DATE:20270316');
    expect(lines).toContain('SUMMARY:Oil change');
    expect(lines).toContain('DESCRIPTION:Bring 5W-30');
    expect(lines).toContain('CATEGORIES:Maintenance,fluid');

    const ics = generateIcsCalendar([event]);
    expect(ics).toMatch(/\r\nDTSTAMP:\d{8}T\d{6}Z\r\n/);

    const orderedMarkers = [
      'BEGIN:VEVENT',
      'UID:evt_1@carcare.local',
      'DTSTAMP:',
      'DTSTART;VALUE=DATE:20270315',
      'DTEND;VALUE=DATE:20270316',
      'SUMMARY:Oil change',
      'DESCRIPTION:Bring 5W-30',
      'CATEGORIES:Maintenance,fluid',
      'BEGIN:VALARM',
      'ACTION:DISPLAY',
      'TRIGGER:-P7D',
      'DESCRIPTION:Upcoming Car Care reminder',
      'END:VALARM',
      'END:VEVENT',
      'END:VCALENDAR',
    ];
    let cursor = -1;
    for (const marker of orderedMarkers) {
      const next = lines.findIndex((line, index) => index > cursor && line.startsWith(marker));
      expect(next, `expected ${marker} after line ${cursor}`).toBeGreaterThan(cursor);
      cursor = next;
    }
  });

  it('omits optional DESCRIPTION and CATEGORIES when not provided or empty', () => {
    const ics = generateIcsCalendar([
      { uid: 'e1', title: 'Minimal', dateIso: '2027-01-01' },
      { uid: 'e2', title: 'Empty extras', dateIso: '2027-01-02', description: '  ', categories: [] },
    ]);
    const lines = physicalLines(ics);
    expect(lines.filter((line) => line.startsWith('DESCRIPTION:'))).toEqual([
      'DESCRIPTION:Upcoming Car Care reminder',
      'DESCRIPTION:Upcoming Car Care reminder',
    ]);
    expect(lines.filter((line) => line.startsWith('CATEGORIES:'))).toEqual([]);
    expect(lines.filter((line) => line === 'BEGIN:VEVENT')).toHaveLength(2);
  });

  it('processes multiple events in the given order', () => {
    const ics = generateIcsCalendar([
      { uid: 'first', title: 'First', dateIso: '2027-01-02' },
      { uid: 'second', title: 'Second', dateIso: '2027-01-01' },
    ]);
    const lines = physicalLines(ics);
    expect(lines.indexOf('UID:first@carcare.local')).toBeLessThan(
      lines.indexOf('UID:second@carcare.local'),
    );
  });
});

describe('generateIcsCalendar — all-day DTEND rollover', () => {
  const cases: Array<[string, string, string]> = [
    ['2026-01-31', '20260131', '20260201'], // month boundary
    ['2026-12-31', '20261231', '20270101'], // year boundary
    ['2024-02-28', '20240228', '20240229'], // leap year
    ['2024-02-29', '20240229', '20240301'], // day after leap day
    ['2025-02-28', '20250228', '20250301'], // non-leap year
    ['2027-12-31', '20271231', '20280101'], // another year boundary
  ];

  it.each(cases)('rolls DTEND to the next UTC calendar day for %s', (dateIso, start, end) => {
    const lines = physicalLines(
      generateIcsCalendar([{ uid: 'roll', title: 'Rollover', dateIso }]),
    );
    expect(lines).toContain(`DTSTART;VALUE=DATE:${start}`);
    expect(lines).toContain(`DTEND;VALUE=DATE:${end}`);
  });

  it('works across a DST transition because math is done in UTC', () => {
    // US DST starts 2027-03-14; the next day must still be 20270315.
    const lines = physicalLines(
      generateIcsCalendar([{ uid: 'dst', title: 'DST', dateIso: '2027-03-14' }]),
    );
    expect(lines).toContain('DTSTART;VALUE=DATE:20270314');
    expect(lines).toContain('DTEND;VALUE=DATE:20270315');
  });

  it('rejects impossible calendar dates instead of emitting a broken calendar', () => {
    expect(() =>
      generateIcsCalendar([{ uid: 'bad', title: 'Bad', dateIso: '2026-02-30' }]),
    ).toThrow(RangeError);
    expect(() =>
      generateIcsCalendar([{ uid: 'bad', title: 'Bad', dateIso: '2026-13-01' }]),
    ).toThrow(RangeError);
    expect(() =>
      generateIcsCalendar([{ uid: 'bad', title: 'Bad', dateIso: '12/31/2026' }]),
    ).toThrow(RangeError);
  });
});

describe('generateIcsCalendar — text escaping', () => {
  it('escapes backslashes, semicolons, commas, and newlines in TEXT values', () => {
    const ics = generateIcsCalendar([
      {
        uid: 'evt_esc',
        title: 'Oil, filter; brake\\check',
        dateIso: '2027-03-15',
        description: 'Line 1\nLine 2, with; chars\\here',
        categories: ['Maintenance', 'fluid, filter'],
      },
    ]);
    const lines = physicalLines(ics);

    expect(lines).toContain('SUMMARY:Oil\\, filter\\; brake\\\\check');
    expect(lines).toContain('DESCRIPTION:Line 1\\nLine 2\\, with\\; chars\\\\here');
    expect(lines).toContain('CATEGORIES:Maintenance,fluid\\, filter');
  });

  it('normalizes CRLF and lone CR newlines into \\n escapes', () => {
    const lines = physicalLines(
      generateIcsCalendar([
        {
          uid: 'evt_crlf',
          title: 'Multiline',
          dateIso: '2027-03-15',
          description: 'a\r\nb\rc\nd',
        },
      ]),
    );
    expect(lines).toContain('DESCRIPTION:a\\nb\\nc\\nd');
  });

  it('cannot be injected with newlines in the title, description, or UID', () => {
    const lines = physicalLines(
      generateIcsCalendar([
        {
          uid: 'evil\r\nSUMMARY:Injected',
          title: 'Real\r\nBEGIN:VEVENT',
          dateIso: '2027-03-15',
          description: 'Safe\r\nEND:VEVENT',
        },
      ]),
    );
    expect(lines.filter((line) => line === 'BEGIN:VEVENT')).toHaveLength(1);
    expect(lines.filter((line) => line === 'END:VEVENT')).toHaveLength(1);
    expect(lines.filter((line) => line === 'END:VALARM')).toHaveLength(1);
    expect(lines).toContain('UID:evilSUMMARY:Injected@carcare.local');
    expect(lines).toContain('SUMMARY:Real\\nBEGIN:VEVENT');
    expect(lines).toContain('DESCRIPTION:Safe\\nEND:VEVENT');
  });
});

describe('generateIcsCalendar — 75-octet line folding', () => {
  it('never emits a physical line longer than 75 octets and folds long ASCII lines', () => {
    const title = `Long title ${'A'.repeat(160)}`;
    const ics = generateIcsCalendar([
      {
        uid: 'fold_ascii',
        title,
        dateIso: '2027-03-15',
        description: 'Line one is long '.repeat(12),
      },
    ]);

    const lines = physicalLines(ics);
    for (const line of lines) {
      expect(encoder.encode(line).length).toBeLessThanOrEqual(75);
    }
    const continuationLines = lines.filter((line) => line.startsWith(' '));
    expect(continuationLines.length).toBeGreaterThan(0);

    expect(unfold(ics)).toContain(`SUMMARY:${title}`);
  });

  it('folds multi-byte UTF-8 text without splitting code points', () => {
    const title = `₱${'₱'.repeat(40)} é🚗${'é🚗'.repeat(12)}`;
    const ics = generateIcsCalendar([{ uid: 'fold_utf8', title, dateIso: '2027-03-15' }]);

    const lines = physicalLines(ics);
    for (const line of lines) {
      expect(encoder.encode(line).length).toBeLessThanOrEqual(75);
      // A split multi-byte character would leave an invalid/replacement char.
      expect(line).not.toContain('\uFFFD');
    }
    expect(unfold(ics)).toContain(`SUMMARY:${title}`);
  });

  it('keeps every line at or under 75 octets for long real-world event content', () => {
    const vehicle = makeVehicle({ name: 'Toyota Corolla Altis 1.8 Hybrid Touring' });
    const items = [
      makeItem({
        id: 'mnt_fold_1',
        name: 'Engine oil & filter replacement (full synthetic 0W-20)',
      }),
      makeItem({
        id: 'mnt_fold_2',
        name: 'Cabin air filter with activated carbon, HVAC service',
        intervalMonths: 12,
        lastDoneDate: '2026-01-01',
        intervalDistance: null,
        lastDoneOdometer: null,
      }),
    ];
    const renewals = [
      makeRenewal({
        id: 'ren_fold_1',
        title: 'Comprehensive Insurance — Annual Premium Renewal',
        provider: 'Philippine Charter Insurance Corporation',
        policyOrRefNumber: 'PCI-2026-000123456789',
        expiryDate: '2027-05-07',
      }),
    ];
    const events = buildUpcomingEvents({
      vehicles: [vehicle],
      maintenanceItems: items,
      renewals,
      settings,
      asOfDateIso: AS_OF,
    });
    const ics = generateIcsCalendar(events, 'Car Care — Daily Driver Reminders');

    const lines = physicalLines(ics);
    for (const line of lines) {
      expect(encoder.encode(line).length).toBeLessThanOrEqual(75);
    }
    expect(lines.filter((line) => line === 'BEGIN:VEVENT')).toHaveLength(3);
    expect(unfold(ics)).toContain('SUMMARY:Toyota Corolla Altis 1.8 Hybrid Touring: Comprehensive Insurance — Annual Premium Renewal');
  });
});

describe('buildUpcomingEvents', () => {
  it('picks nextDueDate when it is earlier than the usage-based estimate', () => {
    // Time axis: 2026-10-01 + 6 months = 2027-04-01.
    // Distance axis: 8,000 + 5,000 = 13,000; 3,000 km remaining / 30 km/day
    // = 100 days from 2026-12-25 -> 2027-04-04.
    const events = buildUpcomingEvents({
      vehicles: [makeVehicle()],
      maintenanceItems: [makeItem()],
      renewals: [],
      settings,
      asOfDateIso: AS_OF,
    });

    expect(events).toHaveLength(1);
    const event = events[0]!;
    expect(event.dateIso).toBe('2027-04-01');
    expect(event.uid).toBe('maintenance-mnt_1');
    expect(event.title).toBe('Daily Driver: Engine oil & filter');
    expect(event.categories).toEqual(['Maintenance', 'fluid']);
    expect(event.description).toContain('Due odometer: 13000 km');
    expect(event.description).toContain('Due date: 2027-04-01');
    expect(event.description).toContain('Estimated due from usage: 2027-04-04');
  });

  it('picks the usage-based estimate when it comes before nextDueDate', () => {
    // Time axis: 2026-10-01 + 12 months = 2027-10-01 (much later).
    // Usage estimate stays 2027-04-04 -> whichever comes first wins.
    const events = buildUpcomingEvents({
      vehicles: [makeVehicle()],
      maintenanceItems: [makeItem({ intervalMonths: 12 })],
      renewals: [],
      settings,
      asOfDateIso: AS_OF,
    });

    expect(events).toHaveLength(1);
    const event = events[0]!;
    expect(event.dateIso).toBe('2027-04-04');
    // Description still carries both axes.
    expect(event.description).toContain('Due odometer: 13000 km');
    expect(event.description).toContain('Due date: 2027-10-01');
  });

  it('keeps only the time axis when the item has no distance baseline', () => {
    const events = buildUpcomingEvents({
      vehicles: [makeVehicle()],
      maintenanceItems: [
        makeItem({
          intervalDistance: null,
          lastDoneOdometer: null,
          intervalMonths: 6,
          lastDoneDate: '2026-08-01',
        }),
      ],
      renewals: [],
      settings,
      asOfDateIso: AS_OF,
    });

    expect(events).toHaveLength(1);
    expect(events[0]?.dateIso).toBe('2027-02-01');
    expect(events[0]?.description).toContain('Due date: 2027-02-01');
    expect(events[0]?.description).not.toContain('Due odometer');
  });

  it('uses the usage estimate for distance-only items when daily usage is known', () => {
    const events = buildUpcomingEvents({
      vehicles: [makeVehicle()],
      maintenanceItems: [
        makeItem({
          intervalMonths: null,
          lastDoneDate: null,
          intervalDistance: 5_000,
          lastDoneOdometer: 8_000,
        }),
      ],
      renewals: [],
      settings,
      asOfDateIso: AS_OF,
    });

    expect(events).toHaveLength(1);
    expect(events[0]?.dateIso).toBe('2027-04-04');
    expect(events[0]?.description).toContain('Due odometer: 13000 km');
    expect(events[0]?.description).not.toContain('Due date:');
  });

  it('skips items that have no computable due date (no axes or distance-only without usage)', () => {
    const events = buildUpcomingEvents({
      vehicles: [makeVehicle({ estimatedDailyUsage: null })],
      maintenanceItems: [
        makeItem({
          id: 'mnt_none',
          name: 'No intervals',
          intervalDistance: null,
          intervalMonths: null,
          lastDoneDate: null,
          lastDoneOdometer: null,
        }),
        makeItem({
          id: 'mnt_dist_only',
          name: 'Distance only, no usage',
          intervalMonths: null,
          lastDoneDate: null,
          intervalDistance: 5_000,
          lastDoneOdometer: 8_000,
        }),
        makeItem({
          id: 'mnt_unset_distance',
          name: 'Distance unscheduled',
          intervalDistance: 5_000,
          lastDoneOdometer: null,
          intervalMonths: 6,
          lastDoneDate: '2026-10-01',
        }),
      ],
      renewals: [],
      settings,
      asOfDateIso: AS_OF,
    });

    expect(events.map((event) => event.uid)).toEqual(['maintenance-mnt_unset_distance']);
    expect(events[0]?.dateIso).toBe('2027-04-01');
  });

  it('skips inactive items, archived vehicles, and records whose vehicle is missing', () => {
    const activeVehicle = makeVehicle({ id: 'veh_active', name: 'Active Car' });
    const archivedVehicle = makeVehicle({
      id: 'veh_archived',
      name: 'Archived Car',
      isArchived: true,
    });

    const events = buildUpcomingEvents({
      vehicles: [activeVehicle, archivedVehicle],
      maintenanceItems: [
        makeItem({ id: 'mnt_active', vehicleId: activeVehicle.id, name: 'Active item' }),
        makeItem({
          id: 'mnt_inactive',
          vehicleId: activeVehicle.id,
          name: 'Retired item',
          isActive: false,
        }),
        makeItem({ id: 'mnt_archived', vehicleId: archivedVehicle.id, name: 'Archived item' }),
        makeItem({ id: 'mnt_orphan', vehicleId: 'veh_missing', name: 'Orphan item' }),
      ],
      renewals: [
        makeRenewal({ id: 'ren_active', vehicleId: activeVehicle.id, expiryDate: '2027-05-07' }),
        makeRenewal({ id: 'ren_inactive', vehicleId: archivedVehicle.id, expiryDate: '2027-01-01' }),
        makeRenewal({ id: 'ren_orphan', vehicleId: 'veh_missing', expiryDate: '2027-01-02' }),
      ],
      settings,
      asOfDateIso: AS_OF,
    });

    expect(events.map((event) => event.uid).sort()).toEqual([
      'maintenance-mnt_active',
      'renewal-ren_active',
    ]);
  });

  it('builds renewal events from expiryDate with provider, reference, and cost details', () => {
    const events = buildUpcomingEvents({
      vehicles: [makeVehicle()],
      maintenanceItems: [],
      renewals: [makeRenewal()],
      settings,
      asOfDateIso: AS_OF,
    });

    expect(events).toHaveLength(1);
    const event = events[0]!;
    expect(event.dateIso).toBe('2027-05-07');
    expect(event.uid).toBe('renewal-ren_1');
    expect(event.title).toBe('Daily Driver: LTO Registration');
    expect(event.categories).toEqual(['Renewal', 'registration']);
    expect(event.description).toContain('Provider: LTO');
    expect(event.description).toContain('Policy/Ref: OR-2026-001');
    expect(event.description).toContain('Cost: ₱2,300.00');
    expect(event.description).toContain('Expiry date: 2027-05-07');
  });

  it('omits blank optional renewal details from the description', () => {
    const events = buildUpcomingEvents({
      vehicles: [makeVehicle()],
      maintenanceItems: [],
      renewals: [
        makeRenewal({
          provider: undefined,
          policyOrRefNumber: undefined,
          notes: undefined,
          cost: 0,
        }),
      ],
      settings,
      asOfDateIso: AS_OF,
    });

    const description = events[0]?.description ?? '';
    expect(description).not.toContain('Provider:');
    expect(description).not.toContain('Policy/Ref:');
    expect(description).toContain('Cost: ₱0.00');
  });

  it('sorts deterministically by dateIso ascending, then title', () => {
    const events = buildUpcomingEvents({
      vehicles: [makeVehicle()],
      maintenanceItems: [
        makeItem({
          id: 'mnt_later_usage',
          name: 'Brake pads',
          intervalMonths: 12,
          lastDoneDate: '2026-10-01',
        }),
        makeItem({
          id: 'mnt_oil',
          name: 'Engine oil & filter',
        }),
        makeItem({
          id: 'mnt_feb',
          name: 'Cabin filter',
          intervalMonths: 6,
          lastDoneDate: '2026-08-01',
          intervalDistance: null,
          lastDoneOdometer: null,
        }),
      ],
      renewals: [
        makeRenewal({ id: 'ren_may', title: 'LTO Registration', expiryDate: '2027-05-07' }),
        makeRenewal({ id: 'ren_apr_z', title: 'Zeta Insurance', expiryDate: '2027-04-04' }),
        makeRenewal({ id: 'ren_apr_a', title: 'Alpha Insurance', expiryDate: '2027-04-04' }),
      ],
      settings,
      asOfDateIso: AS_OF,
    });

    expect(events.map((event) => [event.dateIso, event.title])).toEqual([
      ['2027-02-01', 'Daily Driver: Cabin filter'],
      ['2027-04-01', 'Daily Driver: Engine oil & filter'],
      ['2027-04-04', 'Daily Driver: Alpha Insurance'],
      ['2027-04-04', 'Daily Driver: Brake pads'],
      ['2027-04-04', 'Daily Driver: Zeta Insurance'],
      ['2027-05-07', 'Daily Driver: LTO Registration'],
    ]);

    // Calling again with a shuffled input yields the same order.
    const shuffled = buildUpcomingEvents({
      vehicles: [makeVehicle()],
      maintenanceItems: [
        makeItem({
          id: 'mnt_feb',
          name: 'Cabin filter',
          intervalMonths: 6,
          lastDoneDate: '2026-08-01',
          intervalDistance: null,
          lastDoneOdometer: null,
        }),
        makeItem({
          id: 'mnt_later_usage',
          name: 'Brake pads',
          intervalMonths: 12,
          lastDoneDate: '2026-10-01',
        }),
        makeItem({
          id: 'mnt_oil',
          name: 'Engine oil & filter',
        }),
      ],
      renewals: [
        makeRenewal({ id: 'ren_apr_a', title: 'Alpha Insurance', expiryDate: '2027-04-04' }),
        makeRenewal({ id: 'ren_may', title: 'LTO Registration', expiryDate: '2027-05-07' }),
        makeRenewal({ id: 'ren_apr_z', title: 'Zeta Insurance', expiryDate: '2027-04-04' }),
      ],
      settings,
      asOfDateIso: AS_OF,
    });
    expect(shuffled.map((event) => event.uid)).toEqual(events.map((event) => event.uid));
  });

  it('produces events that serialize into a valid multi-event calendar', () => {
    const events = buildUpcomingEvents({
      vehicles: [makeVehicle()],
      maintenanceItems: [makeItem()],
      renewals: [makeRenewal()],
      settings,
      asOfDateIso: AS_OF,
    });
    const ics = generateIcsCalendar(events);
    const lines = physicalLines(ics);

    expect(lines.filter((line) => line === 'BEGIN:VEVENT')).toHaveLength(2);
    expect(lines.filter((line) => line === 'END:VEVENT')).toHaveLength(2);
    expect(lines.filter((line) => line === 'BEGIN:VALARM')).toHaveLength(2);
    expect(lines).toContain('UID:maintenance-mnt_1@carcare.local');
    expect(lines).toContain('UID:renewal-ren_1@carcare.local');
    expect(lines).toContain('DTSTART;VALUE=DATE:20270401');
    expect(lines).toContain('DTSTART;VALUE=DATE:20270507');
    for (const line of lines) {
      expect(encoder.encode(line).length).toBeLessThanOrEqual(75);
    }
  });
});
