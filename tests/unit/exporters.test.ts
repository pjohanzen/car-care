import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  escapeCsvCell,
  exportBackupToJsonString,
  exportFuelLogsToCsv,
  exportRenewalsToCsv,
  exportServiceLogsToCsv,
  parseAndValidateBackupJson,
  triggerBrowserDownload,
} from '@/lib/domain/exporters';
import {
  DEFAULT_APP_SETTINGS,
  type CarCareBackupV1,
  type CarCareBackupV2,
  type FuelLog,
  type Renewal,
  type ServiceLogWithDetails,
  type Vehicle,
} from '@/types/domain';

const NOW = '2026-12-25T08:00:00.000Z';

function makeVehicle(overrides: Partial<Vehicle> = {}): Vehicle {
  return {
    id: 'veh_1',
    name: 'Daily Driver',
    make: 'Toyota',
    model: 'Corolla Altis',
    year: 2022,
    type: 'car',
    plateNumber: 'ABC 1234',
    distanceUnit: 'km',
    fuelUnit: 'L',
    currentOdometer: 15_000,
    odometerUpdatedAt: NOW,
    isArchived: false,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

function makeBackup(overrides: Partial<CarCareBackupV1> = {}): CarCareBackupV1 {
  return {
    schemaVersion: 1,
    exportedAt: NOW,
    data: {
      appSettings: { ...DEFAULT_APP_SETTINGS },
      vehicles: [makeVehicle()],
      vehicleSpecs: [],
      maintenanceItems: [],
      serviceLogs: [],
      serviceLogItems: [],
      fuelLogs: [],
      renewals: [],
      attachments: [],
    },
    ...overrides,
  };
}

function makeFuelLog(overrides: Partial<FuelLog> & Pick<FuelLog, 'id'>): FuelLog {
  return {
    vehicleId: 'veh_1',
    date: '2026-12-01',
    odometer: 10_000,
    volume: 30,
    pricePerUnit: 60,
    totalCost: 1_800,
    isFullTank: true,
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
    notes: 'Renew online if possible',
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

/** Minimal RFC 4180 parser used to verify exported CSV round-trips. */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (inQuotes) {
      if (char === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += char;
      }
    } else if (char === '"') {
      inQuotes = true;
    } else if (char === ',') {
      row.push(cell);
      cell = '';
    } else if (char === '\r' && text[i + 1] === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      i += 1;
    } else {
      cell += char;
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

describe('JSON backup export / restore parsing', () => {
  it('pretty-prints a backup with 2-space indentation and validates it back', () => {
    const backup = makeBackup();
    const json = exportBackupToJsonString(backup);

    expect(json).toBe(JSON.stringify(backup, null, 2));
    expect(json).toContain('\n  "schemaVersion": 1');
    expect(json).toContain('\n  "data": {');

    const result = parseAndValidateBackupJson(json);
    expect(result).toEqual({ ok: true, backup });
  });

  it('rejects syntactically corrupted JSON without throwing', () => {
    const result = parseAndValidateBackupJson('{ "schemaVersion": 1, "data": ');
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toMatch(/invalid json/i);
    }
  });

  it('rejects non-object top-level JSON values without throwing', () => {
    for (const text of ['[]', '"hello"', 'null', '42']) {
      const result = parseAndValidateBackupJson(text);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error).toMatch(/json object/i);
    }
  });

  it('rejects an unsupported schemaVersion with a clear message naming supported versions', () => {
    const wrongVersion = { ...makeBackup(), schemaVersion: 99 };
    const result = parseAndValidateBackupJson(JSON.stringify(wrongVersion));
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toMatch(/schemaVersion/i);
      expect(result.error).toContain('99');
      expect(result.error).toContain('1');
      expect(result.error).toContain('2');
    }
  });

  it('accepts and round-trips a valid V2 backup with parts, shops, and mods', () => {
    const v2: CarCareBackupV2 = {
      schemaVersion: 2,
      exportedAt: NOW,
      data: {
        ...makeBackup().data,
        partsInventory: [
          {
            id: 'part_1',
            vehicleId: 'veh_1',
            name: 'Toyota Oil Filter 90915-YZZD4',
            category: 'filter',
            quantity: 1,
            unit: 'pcs',
            minQuantity: 2,
            unitCost: 450,
            quickSpecField: 'oilFilterPart',
            createdAt: NOW,
            updatedAt: NOW,
          },
        ],
        shops: [
          {
            id: 'shop_1',
            name: 'RapidAuto Service Center',
            isFavorite: true,
            createdAt: NOW,
            updatedAt: NOW,
          },
        ],
        vehicleMods: [
          {
            id: 'mod_1',
            vehicleId: 'veh_1',
            name: '3M Ceramic IR Window Tint',
            category: 'protection',
            date: '2026-11-01',
            cost: 8_500,
            isDiy: false,
            status: 'installed',
            createdAt: NOW,
            updatedAt: NOW,
          },
        ],
      },
    };
    const json = exportBackupToJsonString(v2);
    expect(json).toContain('\n  "schemaVersion": 2');
    const result = parseAndValidateBackupJson(json);
    expect(result).toEqual({ ok: true, backup: v2 });
  });

  it('rejects a V2 backup missing the Phase 2A sections', () => {
    const v2 = {
      schemaVersion: 2,
      exportedAt: NOW,
      data: makeBackup().data,
    };
    const result = parseAndValidateBackupJson(JSON.stringify(v2));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/invalid backup file/i);
  });

  it('continues to parse legacy V1 backups', () => {
    const json = exportBackupToJsonString(makeBackup());
    const result = parseAndValidateBackupJson(json);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.backup.schemaVersion).toBe(1);
  });

  it('rejects a missing schemaVersion', () => {
    const withoutVersion: Record<string, unknown> = { ...makeBackup() };
    delete withoutVersion.schemaVersion;
    const result = parseAndValidateBackupJson(JSON.stringify(withoutVersion));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/schemaVersion/i);
  });

  it('rejects a backup with missing tables', () => {
    const backup = makeBackup();
    const broken = {
      ...backup,
      data: {
        appSettings: backup.data.appSettings,
        vehicles: backup.data.vehicles,
      },
    };
    const result = parseAndValidateBackupJson(JSON.stringify(broken));
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toMatch(/invalid backup file/i);
      expect(result.error).toContain('data');
    }
  });

  it('rejects unknown extra fields because the schema is strict', () => {
    const backup = makeBackup();
    const withExtra = {
      ...backup,
      data: { ...backup.data, mysteryTable: [] },
    };
    const result = parseAndValidateBackupJson(JSON.stringify(withExtra));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/invalid backup file/i);
  });

  it('rejects a negative vehicle odometer with a field path in the error', () => {
    const backup = makeBackup();
    const broken = {
      ...backup,
      data: {
        ...backup.data,
        vehicles: [{ ...backup.data.vehicles[0]!, currentOdometer: -50 }],
      },
    };
    const result = parseAndValidateBackupJson(JSON.stringify(broken));
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toContain('data.vehicles.0.currentOdometer');
      expect(result.error).toMatch(/odometer/i);
    }
  });

  it('rejects invalid attachment base64 data', () => {
    const backup = makeBackup();
    const broken = {
      ...backup,
      data: {
        ...backup.data,
        attachments: [
          {
            id: 'att_1',
            entityType: 'service_log',
            entityId: 'log_1',
            vehicleId: 'veh_1',
            fileName: 'receipt.pdf',
            mimeType: 'application/pdf',
            size: 3,
            dataBase64: '***not-base64***',
            createdAt: NOW,
          },
        ],
      },
    };
    const result = parseAndValidateBackupJson(JSON.stringify(broken));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/invalid backup file/i);
  });

  it('handles empty string and non-JSON text without throwing', () => {
    expect(parseAndValidateBackupJson('').ok).toBe(false);
    expect(parseAndValidateBackupJson('not json at all').ok).toBe(false);
  });
});

describe('escapeCsvCell (RFC 4180)', () => {
  it('leaves plain values unquoted', () => {
    expect(escapeCsvCell('hello')).toBe('hello');
    expect(escapeCsvCell(42)).toBe('42');
    expect(escapeCsvCell(0)).toBe('0');
    expect(escapeCsvCell(true)).toBe('true');
    expect(escapeCsvCell(false)).toBe('false');
  });

  it('returns an empty cell for null and undefined', () => {
    expect(escapeCsvCell(null)).toBe('');
    expect(escapeCsvCell(undefined)).toBe('');
  });

  it('quotes cells containing commas, quotes, CR, or LF', () => {
    expect(escapeCsvCell('a,b')).toBe('"a,b"');
    expect(escapeCsvCell('say "hi"')).toBe('"say ""hi"""');
    expect(escapeCsvCell('line1\nline2')).toBe('"line1\nline2"');
    expect(escapeCsvCell('line1\r\nline2')).toBe('"line1\r\nline2"');
    expect(escapeCsvCell('line1\rline2')).toBe('"line1\rline2"');
    expect(escapeCsvCell('comma, and "quote"')).toBe('"comma, and ""quote"""');
  });
});

describe('service logs CSV export', () => {
  it('writes the exact header and one row per bundled visit', () => {
    const vehicle = makeVehicle();
    const logs: ServiceLogWithDetails[] = [
      {
        log: {
          id: 'log_1',
          vehicleId: vehicle.id,
          date: '2026-12-20',
          odometer: 15_000,
          title: '10,000 km PMS',
          isDiy: false,
          shopName: 'Toyota Casa',
          totalPartsCost: 2_330,
          totalLaborCost: 850,
          totalCost: 3_180,
          warrantyExpiryDate: '2027-12-20',
          notes: 'All good',
          createdAt: NOW,
          updatedAt: NOW,
        },
        items: [
          {
            id: 'sli_1',
            serviceLogId: 'log_1',
            vehicleId: vehicle.id,
            maintenanceItemId: 'mnt_1',
            itemType: 'scheduled',
            name: 'Engine oil & filter',
            partsCost: 1_850,
            laborCost: 650,
          },
          {
            id: 'sli_2',
            serviceLogId: 'log_1',
            vehicleId: vehicle.id,
            itemType: 'repair',
            name: 'Wiper blade',
            partsCost: 480,
            laborCost: 200,
          },
        ],
        attachments: [],
      },
      {
        log: {
          id: 'log_2',
          vehicleId: vehicle.id,
          date: '2026-11-01',
          odometer: 14_200,
          title: 'DIY oil change',
          isDiy: true,
          totalPartsCost: 1_200,
          totalLaborCost: 0,
          totalCost: 1_200,
          createdAt: NOW,
          updatedAt: NOW,
        },
        items: [
          {
            id: 'sli_3',
            serviceLogId: 'log_2',
            vehicleId: vehicle.id,
            itemType: 'scheduled',
            name: 'Oil',
            partsCost: 1_200,
            laborCost: 0,
          },
        ],
        attachments: [],
      },
    ];

    const csv = exportServiceLogsToCsv(logs, { [vehicle.id]: vehicle });
    expect(csv.endsWith('\r\n')).toBe(true);

    const rows = parseCsv(csv);
    expect(rows[0]).toEqual([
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
    ]);
    expect(rows).toHaveLength(3);
    expect(rows[1]).toEqual([
      '2026-12-20',
      'Daily Driver',
      'ABC 1234',
      '15000',
      'km',
      '10,000 km PMS',
      'Toyota Casa',
      'Engine oil & filter; Wiper blade',
      '2330',
      '850',
      '3180',
      '2027-12-20',
      'All good',
    ]);
    // DIY provider is literal "DIY" and optional fields become blank cells.
    expect(rows[2]).toEqual([
      '2026-11-01',
      'Daily Driver',
      'ABC 1234',
      '14200',
      'km',
      'DIY oil change',
      'DIY',
      'Oil',
      '1200',
      '0',
      '1200',
      '',
      '',
    ]);
  });

  it('quotes titles, shop names, item names, and notes with special characters', () => {
    const vehicle = makeVehicle({ name: 'Car, "The" Daily' });
    const logs: ServiceLogWithDetails[] = [
      {
        log: {
          id: 'log_1',
          vehicleId: vehicle.id,
          date: '2026-12-20',
          odometer: 1_000,
          title: 'PMS, "full" service',
          isDiy: false,
          shopName: 'Shop; "Best"\nBranch',
          totalPartsCost: 100,
          totalLaborCost: 50,
          totalCost: 150,
          notes: 'Line one\nLine two, with comma',
          createdAt: NOW,
          updatedAt: NOW,
        },
        items: [
          {
            id: 'sli_1',
            serviceLogId: 'log_1',
            vehicleId: vehicle.id,
            itemType: 'repair',
            name: 'Belt, "serpentine"',
            partsCost: 100,
            laborCost: 50,
          },
        ],
        attachments: [],
      },
    ];

    const csv = exportServiceLogsToCsv(logs, { [vehicle.id]: vehicle });
    const rows = parseCsv(csv);
    expect(rows[1]?.[1]).toBe('Car, "The" Daily');
    expect(rows[1]?.[5]).toBe('PMS, "full" service');
    expect(rows[1]?.[6]).toBe('Shop; "Best"\nBranch');
    expect(rows[1]?.[7]).toBe('Belt, "serpentine"');
    expect(rows[1]?.[12]).toBe('Line one\nLine two, with comma');
  });

  it('leaves vehicle columns blank when the vehicle is unknown', () => {
    const logs: ServiceLogWithDetails[] = [
      {
        log: {
          id: 'log_1',
          vehicleId: 'veh_missing',
          date: '2026-12-20',
          odometer: 100,
          title: 'Orphan visit',
          isDiy: true,
          totalPartsCost: 0,
          totalLaborCost: 0,
          totalCost: 0,
          createdAt: NOW,
          updatedAt: NOW,
        },
        items: [],
        attachments: [],
      },
    ];
    const rows = parseCsv(exportServiceLogsToCsv(logs, {}));
    expect(rows[1]?.slice(0, 7)).toEqual(['2026-12-20', '', '', '100', '', 'Orphan visit', 'DIY']);
  });
});

describe('fuel logs CSV export', () => {
  it('computes efficiency per vehicle and formats computed values to 2 decimals', () => {
    const vehicle = makeVehicle();
    const carLogs: FuelLog[] = [
      // Opening full tank: serves only as the anchor -> blank efficiency.
      makeFuelLog({
        id: 'f1',
        odometer: 10_000,
        volume: 30,
        totalCost: 1_800,
        date: '2026-11-01',
        station: 'Shell',
      }),
      // Partial fill-up: accumulated into the next full-tank segment.
      makeFuelLog({
        id: 'f2',
        odometer: 10_300,
        volume: 10,
        totalCost: 600,
        date: '2026-11-10',
        isFullTank: false,
        station: 'Petron',
      }),
      // Closing full tank: distance 500 / consumed 10 + 25 = 35 -> 14.285714...
      makeFuelLog({
        id: 'f3',
        odometer: 10_500,
        volume: 25,
        totalCost: 1_500,
        date: '2026-11-20',
        station: 'Caltex',
        notes: 'Full tank, highway',
      }),
    ];

    const csv = exportFuelLogsToCsv(carLogs, { [vehicle.id]: vehicle });
    expect(csv.endsWith('\r\n')).toBe(true);

    const rows = parseCsv(csv);
    expect(rows[0]).toEqual([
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
    ]);
    expect(rows).toHaveLength(4);

    expect(rows[1]).toEqual([
      '2026-11-01',
      'Daily Driver',
      'ABC 1234',
      '10000',
      'km',
      '30',
      'L',
      '60',
      '1800',
      'true',
      '',
      'km/L',
      'Shell',
      '',
    ]);
    expect(rows[2]?.[9]).toBe('false');
    expect(rows[2]?.[10]).toBe('');
    expect(rows[2]?.[12]).toBe('Petron');
    expect(rows[3]?.[9]).toBe('true');
    expect(rows[3]?.[10]).toBe('14.29');
    expect(rows[3]?.[11]).toBe('km/L');
    expect(rows[3]?.[12]).toBe('Caltex');
    expect(rows[3]?.[13]).toBe('Full tank, highway');
  });

  it('keeps per-vehicle efficiency histories independent and preserves input order', () => {
    const car = makeVehicle({ id: 'veh_car', name: 'Car', distanceUnit: 'mi', fuelUnit: 'gal' });
    const bike = makeVehicle({
      id: 'veh_bike',
      name: 'Bike',
      plateNumber: undefined,
      distanceUnit: 'km',
      fuelUnit: 'L',
    });

    const logs: FuelLog[] = [
      makeFuelLog({ id: 'b1', vehicleId: bike.id, odometer: 1_000, volume: 10 }),
      makeFuelLog({ id: 'c1', vehicleId: car.id, odometer: 5_000, volume: 12 }),
      makeFuelLog({ id: 'b2', vehicleId: bike.id, odometer: 1_500, volume: 20 }),
      makeFuelLog({ id: 'c2', vehicleId: car.id, odometer: 5_300, volume: 10 }),
    ];

    const rows = parseCsv(exportFuelLogsToCsv(logs, { [car.id]: car, [bike.id]: bike }));
    // Header + 4 rows in the caller's original order.
    expect(rows.slice(1).map((row) => row[0])).toEqual([
      '2026-12-01',
      '2026-12-01',
      '2026-12-01',
      '2026-12-01',
    ]);
    expect(rows).toHaveLength(5);
    // Bike: b1 anchor blank, b2 = 500 / 20 = 25.00.
    expect(rows[1]?.[1]).toBe('Bike');
    expect(rows[1]?.[10]).toBe('');
    expect(rows[1]?.[11]).toBe('km/L');
    expect(rows[3]?.[1]).toBe('Bike');
    expect(rows[3]?.[10]).toBe('25.00');
    // Car: c1 anchor blank, c2 = 300 / 10 = 30.00 with MPG label.
    expect(rows[2]?.[1]).toBe('Car');
    expect(rows[2]?.[10]).toBe('');
    expect(rows[2]?.[11]).toBe('MPG');
    expect(rows[4]?.[1]).toBe('Car');
    expect(rows[4]?.[10]).toBe('30.00');
    expect(rows[4]?.[11]).toBe('MPG');
    // Missing plate for the bike stays blank.
    expect(rows[1]?.[2]).toBe('');
  });

  it('leaves efficiency and vehicle-derived fields blank for unknown vehicles', () => {
    const logs: FuelLog[] = [makeFuelLog({ id: 'f1', vehicleId: 'veh_missing' })];
    const rows = parseCsv(exportFuelLogsToCsv(logs, {}));
    expect(rows[1]?.[1]).toBe('');
    expect(rows[1]?.[4]).toBe('');
    expect(rows[1]?.[6]).toBe('');
    expect(rows[1]?.[10]).toBe('');
    expect(rows[1]?.[11]).toBe('');
  });
});

describe('renewals CSV export', () => {
  it('writes the exact header and renewal rows with all fields', () => {
    const vehicle = makeVehicle();
    const renewals: Renewal[] = [
      makeRenewal(),
      makeRenewal({
        id: 'ren_2',
        type: 'insurance_comprehensive',
        title: 'Comprehensive Insurance',
        provider: undefined,
        policyOrRefNumber: undefined,
        issueDate: null,
        expiryDate: '2027-01-15',
        cost: 24_500,
        notes: undefined,
      }),
    ];

    const csv = exportRenewalsToCsv(renewals, { [vehicle.id]: vehicle });
    expect(csv.endsWith('\r\n')).toBe(true);

    const rows = parseCsv(csv);
    expect(rows[0]).toEqual([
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
    ]);
    expect(rows).toHaveLength(3);
    expect(rows[1]).toEqual([
      'Daily Driver',
      'ABC 1234',
      'registration',
      'LTO Registration',
      'LTO',
      'OR-2026-001',
      '2026-05-07',
      '2027-05-07',
      '2300',
      'Renew online if possible',
    ]);
    expect(rows[2]).toEqual([
      'Daily Driver',
      'ABC 1234',
      'insurance_comprehensive',
      'Comprehensive Insurance',
      '',
      '',
      '',
      '2027-01-15',
      '24500',
      '',
    ]);
  });

  it('escapes commas and quotes in renewal notes and titles', () => {
    const vehicle = makeVehicle();
    const csv = exportRenewalsToCsv(
      [
        makeRenewal({
          title: 'Insurance, "Year 2"',
          notes: 'Pay via bank\nRef: 123,456',
        }),
      ],
      { [vehicle.id]: vehicle },
    );
    const rows = parseCsv(csv);
    expect(rows[1]?.[3]).toBe('Insurance, "Year 2"');
    expect(rows[1]?.[9]).toBe('Pay via bank\nRef: 123,456');
  });
});

describe('triggerBrowserDownload', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    Reflect.deleteProperty(URL, 'createObjectURL');
    Reflect.deleteProperty(URL, 'revokeObjectURL');
  });

  it('creates an object URL, clicks a temporary anchor, removes it, and revokes later', () => {
    vi.useFakeTimers();
    const createObjectURL = vi.fn((blob: Blob) => {
      void blob;
      return 'blob:car-care-test';
    });
    const revokeObjectURL = vi.fn();
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      writable: true,
      value: createObjectURL,
    });
    Object.defineProperty(URL, 'revokeObjectURL', {
      configurable: true,
      writable: true,
      value: revokeObjectURL,
    });

    let clickedDownload = '';
    let clickedHref = '';
    let wasInDomAtClick = false;
    const clickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(function (this: HTMLAnchorElement) {
        clickedDownload = this.download;
        clickedHref = this.getAttribute('href') ?? '';
        wasInDomAtClick = document.body.contains(this);
      });

    triggerBrowserDownload('a,b\n1,2\n', 'service-logs.csv', 'text/csv');

    expect(createObjectURL).toHaveBeenCalledTimes(1);
    const passedBlob = createObjectURL.mock.calls[0]?.[0] as Blob;
    expect(passedBlob).toBeInstanceOf(Blob);
    expect(passedBlob.type).toBe('text/csv');
    expect(passedBlob.size).toBe('a,b\n1,2\n'.length);

    expect(clickSpy).toHaveBeenCalledTimes(1);
    expect(clickedDownload).toBe('service-logs.csv');
    expect(clickedHref).toBe('blob:car-care-test');
    expect(wasInDomAtClick).toBe(true);

    // Anchor is removed immediately after clicking.
    expect(document.querySelectorAll('a[download="service-logs.csv"]')).toHaveLength(0);

    // URL revocation happens asynchronously after 1 second.
    expect(revokeObjectURL).not.toHaveBeenCalled();
    vi.advanceTimersByTime(999);
    expect(revokeObjectURL).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(revokeObjectURL).toHaveBeenCalledTimes(1);
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:car-care-test');
  });

  it('passes an existing Blob through untouched', () => {
    const createObjectURL = vi.fn((blob: Blob) => {
      void blob;
      return 'blob:existing';
    });
    const revokeObjectURL = vi.fn();
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      writable: true,
      value: createObjectURL,
    });
    Object.defineProperty(URL, 'revokeObjectURL', {
      configurable: true,
      writable: true,
      value: revokeObjectURL,
    });
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    const blob = new Blob(['pdf-bytes'], { type: 'application/pdf' });
    triggerBrowserDownload(blob, 'receipt.pdf', 'application/pdf');

    expect(createObjectURL).toHaveBeenCalledWith(blob);
    expect(revokeObjectURL).not.toHaveBeenCalled();
  });
});
