import { describe, expect, it } from 'vitest';
import {
  appSettingsSchema,
  bundledServiceVisitInputSchema,
  carCareBackupV1Schema,
  createVehicleInputSchema,
  fuelLogSchema,
  maintenanceItemSchema,
  renewalSchema,
  serializedAttachmentSchema,
  serviceLogItemSchema,
  serviceLogSchema,
  vehicleSchema,
  vehicleSpecSchema,
} from '@/lib/validation/schemas';
import {
  DEFAULT_APP_SETTINGS,
  type CarCareBackupV1,
  type MaintenanceItem,
  type Vehicle,
} from '@/types/domain';

const NOW = '2026-12-25T08:00:00.000Z';

const validVehicle: Vehicle = {
  id: 'veh_1',
  name: 'Daily Driver',
  make: 'Toyota',
  model: 'Corolla Altis',
  year: 2022,
  type: 'car',
  plateNumber: 'ABC 1234',
  vin: 'JTDBR32E123456789',
  color: 'Pearl White',
  distanceUnit: 'km',
  fuelUnit: 'L',
  currentOdometer: 24_500,
  odometerUpdatedAt: NOW,
  estimatedDailyUsage: 35,
  notes: 'Family sedan',
  isArchived: false,
  createdAt: NOW,
  updatedAt: NOW,
};

const validMaintenanceItem: MaintenanceItem = {
  id: 'mnt_1',
  vehicleId: 'veh_1',
  name: 'Engine oil & filter',
  category: 'fluid',
  intervalDistance: 5_000,
  intervalMonths: 6,
  lastDoneDate: '2026-10-01',
  lastDoneOdometer: 20_000,
  warningDistance: 500,
  warningDays: 14,
  isActive: true,
  notes: 'Use 5W-30 fully synthetic',
  createdAt: NOW,
  updatedAt: NOW,
};

const validSpec = {
  id: 'spec_1',
  vehicleId: 'veh_1',
  oilViscosity: '5W-30',
  oilCapacity: '4.2 L',
  oilFilterPart: '90915-YZZD4',
  tireSizeFront: '205/55R16',
  tirePressureFront: '32 psi',
  customFields: [{ id: 'cf_1', label: 'Spark plug gap', value: '1.1 mm' }],
  updatedAt: NOW,
};

const validServiceLog = {
  id: 'log_1',
  vehicleId: 'veh_1',
  date: '2026-12-01',
  odometer: 24_000,
  title: '25,000 km PMS',
  isDiy: false,
  shopName: 'Toyota Casa',
  totalPartsCost: 3_500,
  totalLaborCost: 1_800,
  totalCost: 5_300,
  warrantyExpiryDate: '2027-12-01',
  notes: 'Replaced oil and filter',
  createdAt: NOW,
  updatedAt: NOW,
};

const validServiceLogItem = {
  id: 'sli_1',
  serviceLogId: 'log_1',
  vehicleId: 'veh_1',
  maintenanceItemId: 'mnt_1',
  itemType: 'scheduled' as const,
  name: 'Engine oil & filter',
  partsCost: 2_500,
  laborCost: 500,
  notes: 'Synthetic 5W-30',
};

const validFuelLog = {
  id: 'fuel_1',
  vehicleId: 'veh_1',
  date: '2026-12-20',
  odometer: 24_400,
  volume: 38.5,
  pricePerUnit: 62.4,
  totalCost: 2_402.4,
  isFullTank: true,
  station: 'Shell',
  notes: 'Full tank after highway trip',
  createdAt: NOW,
  updatedAt: NOW,
};

const validRenewal = {
  id: 'ren_1',
  vehicleId: 'veh_1',
  type: 'insurance_comprehensive' as const,
  title: 'Comprehensive insurance',
  provider: 'Malayan Insurance',
  policyOrRefNumber: 'POL-2026-001',
  issueDate: '2026-01-15',
  expiryDate: '2027-01-15',
  cost: 24_000,
  warningDays: 30,
  notes: 'Includes AOG',
  createdAt: NOW,
  updatedAt: NOW,
};

const validSerializedAttachment = {
  id: 'att_1',
  entityType: 'service_log' as const,
  entityId: 'log_1',
  vehicleId: 'veh_1',
  fileName: 'receipt.pdf',
  mimeType: 'application/pdf',
  size: 4,
  dataBase64: Buffer.from('test').toString('base64'),
  createdAt: NOW,
};

const validBackup: CarCareBackupV1 = {
  schemaVersion: 1,
  exportedAt: NOW,
  data: {
    appSettings: DEFAULT_APP_SETTINGS,
    vehicles: [validVehicle],
    vehicleSpecs: [validSpec],
    maintenanceItems: [validMaintenanceItem],
    serviceLogs: [validServiceLog],
    serviceLogItems: [validServiceLogItem],
    fuelLogs: [validFuelLog],
    renewals: [validRenewal],
    attachments: [validSerializedAttachment],
  },
};

describe('DEFAULT_APP_SETTINGS', () => {
  it('defaults to PHP, km, and the agreed reminder thresholds', () => {
    expect(DEFAULT_APP_SETTINGS).toMatchObject({
      id: 'default',
      currencyCode: 'PHP',
      currencySymbol: '₱',
      defaultDistanceUnit: 'km',
      defaultWarningDistance: 500,
      defaultWarningDays: 14,
      defaultRenewalWarningDays: 30,
      useOdometerProjection: false,
    });
    expect(appSettingsSchema.safeParse(DEFAULT_APP_SETTINGS).success).toBe(true);
  });
});

describe('vehicle schemas', () => {
  it('accepts a valid vehicle', () => {
    expect(vehicleSchema.parse(validVehicle)).toEqual(validVehicle);
  });

  it('accepts a valid create input without server-managed fields', () => {
    const input: Partial<Vehicle> = { ...validVehicle };
    delete input.id;
    delete input.createdAt;
    delete input.updatedAt;
    delete input.isArchived;
    const result = createVehicleInputSchema.safeParse(input);
    expect(result.success).toBe(true);
  });

  it('rejects a negative odometer', () => {
    expect(vehicleSchema.safeParse({ ...validVehicle, currentOdometer: -1 }).success).toBe(false);
  });

  it('rejects years outside 1900..2100', () => {
    expect(vehicleSchema.safeParse({ ...validVehicle, year: 1899 }).success).toBe(false);
    expect(vehicleSchema.safeParse({ ...validVehicle, year: 2101 }).success).toBe(false);
    expect(vehicleSchema.safeParse({ ...validVehicle, year: 1999.5 }).success).toBe(false);
    expect(vehicleSchema.safeParse({ ...validVehicle, year: 1900 }).success).toBe(true);
    expect(vehicleSchema.safeParse({ ...validVehicle, year: 2100 }).success).toBe(true);
  });

  it('rejects unknown fields and invalid enum values', () => {
    expect(vehicleSchema.safeParse({ ...validVehicle, bogus: true }).success).toBe(false);
    expect(vehicleSchema.safeParse({ ...validVehicle, type: 'truck' }).success).toBe(false);
    expect(vehicleSchema.safeParse({ ...validVehicle, distanceUnit: 'miles' }).success).toBe(false);
    expect(vehicleSchema.safeParse({ ...validVehicle, fuelUnit: 'liter' }).success).toBe(false);
  });

  it('rejects invalid ISO timestamps', () => {
    expect(vehicleSchema.safeParse({ ...validVehicle, odometerUpdatedAt: '2026-12-25' }).success).toBe(false);
    expect(vehicleSchema.safeParse({ ...validVehicle, createdAt: 'not-a-date' }).success).toBe(false);
  });

  it('accepts a valid vehicle spec', () => {
    expect(vehicleSpecSchema.parse(validSpec)).toEqual(validSpec);
  });

  it('rejects a vehicle spec with malformed custom fields', () => {
    expect(
      vehicleSpecSchema.safeParse({
        ...validSpec,
        customFields: [{ id: '', label: 'Bad', value: 'x' }],
      }).success,
    ).toBe(false);
  });
});

describe('maintenance item schema', () => {
  it('accepts valid positive intervals', () => {
    expect(maintenanceItemSchema.parse(validMaintenanceItem)).toEqual(validMaintenanceItem);
  });

  it('accepts omitted or null intervals', () => {
    const result = maintenanceItemSchema.safeParse({
      ...validMaintenanceItem,
      intervalDistance: null,
      intervalMonths: null,
    });
    expect(result.success).toBe(true);
  });

  it('rejects zero or negative intervals when provided', () => {
    expect(maintenanceItemSchema.safeParse({ ...validMaintenanceItem, intervalDistance: 0 }).success).toBe(false);
    expect(maintenanceItemSchema.safeParse({ ...validMaintenanceItem, intervalDistance: -5000 }).success).toBe(false);
    expect(maintenanceItemSchema.safeParse({ ...validMaintenanceItem, intervalMonths: 0 }).success).toBe(false);
    expect(maintenanceItemSchema.safeParse({ ...validMaintenanceItem, intervalMonths: -6 }).success).toBe(false);
    expect(maintenanceItemSchema.safeParse({ ...validMaintenanceItem, intervalMonths: 1.5 }).success).toBe(false);
  });

  it('rejects a negative lastDoneOdometer or invalid lastDoneDate', () => {
    expect(
      maintenanceItemSchema.safeParse({ ...validMaintenanceItem, lastDoneOdometer: -10 }).success,
    ).toBe(false);
    expect(
      maintenanceItemSchema.safeParse({ ...validMaintenanceItem, lastDoneDate: '2026-02-30' }).success,
    ).toBe(false);
  });
});

describe('service log and attachment schemas', () => {
  it('accepts a valid service log and line item', () => {
    expect(serviceLogSchema.safeParse(validServiceLog).success).toBe(true);
    expect(serviceLogItemSchema.safeParse(validServiceLogItem).success).toBe(true);
  });

  it('rejects negative costs and odometer', () => {
    expect(serviceLogSchema.safeParse({ ...validServiceLog, odometer: -1 }).success).toBe(false);
    expect(serviceLogSchema.safeParse({ ...validServiceLog, totalPartsCost: -1 }).success).toBe(false);
    expect(serviceLogSchema.safeParse({ ...validServiceLog, totalLaborCost: -1 }).success).toBe(false);
    expect(serviceLogSchema.safeParse({ ...validServiceLog, totalCost: -1 }).success).toBe(false);
    expect(serviceLogItemSchema.safeParse({ ...validServiceLogItem, partsCost: -1 }).success).toBe(false);
    expect(serviceLogItemSchema.safeParse({ ...validServiceLogItem, laborCost: -0.01 }).success).toBe(false);
  });

  it('rejects invalid calendar dates', () => {
    expect(serviceLogSchema.safeParse({ ...validServiceLog, date: '2026-02-30' }).success).toBe(false);
    expect(serviceLogSchema.safeParse({ ...validServiceLog, date: '12/01/2026' }).success).toBe(false);
    expect(serviceLogSchema.safeParse({ ...validServiceLog, date: '2026-13-01' }).success).toBe(false);
    expect(serviceLogSchema.safeParse({ ...validServiceLog, warrantyExpiryDate: '2027-1-1' }).success).toBe(false);
  });

  it('accepts a valid serialized attachment and rejects malformed base64', () => {
    expect(serializedAttachmentSchema.parse(validSerializedAttachment)).toEqual(validSerializedAttachment);
    expect(
      serializedAttachmentSchema.safeParse({ ...validSerializedAttachment, dataBase64: '***not-base64***' })
        .success,
    ).toBe(false);
    expect(serializedAttachmentSchema.safeParse({ ...validSerializedAttachment, size: -1 }).success).toBe(false);
  });
});

describe('bundled service visit input schema', () => {
  const baseVisit = {
    vehicleId: 'veh_1',
    date: '2026-12-01',
    odometer: 24_000,
    title: '25,000 km PMS + brake fix',
    isDiy: false,
    shopName: 'Toyota Casa',
  };

  it('accepts multi-item visits containing scheduled and repair items', () => {
    const result = bundledServiceVisitInputSchema.safeParse({
      ...baseVisit,
      items: [
        {
          maintenanceItemId: 'mnt_1',
          itemType: 'scheduled',
          name: 'Engine oil & filter',
          partsCost: 2_500,
          laborCost: 500,
        },
        {
          itemType: 'repair',
          name: 'Front brake pad replacement',
          partsCost: 4_200,
          laborCost: 1_200,
          notes: 'OEM pads',
        },
        {
          maintenanceItemId: null,
          itemType: 'scheduled',
          name: 'Tire rotation',
          partsCost: 0,
          laborCost: 300,
        },
      ],
      newAttachments: [
        {
          fileName: 'receipt.pdf',
          mimeType: 'application/pdf',
          size: 4,
          blob: new Blob(['test'], { type: 'application/pdf' }),
        },
      ],
      removeAttachmentIds: ['att_old'],
    });
    expect(result.success).toBe(true);
  });

  it('accepts an existing visit id for edits', () => {
    const result = bundledServiceVisitInputSchema.safeParse({
      ...baseVisit,
      id: 'log_1',
      items: [
        {
          id: 'sli_1',
          itemType: 'scheduled',
          name: 'Engine oil & filter',
          partsCost: 2_500,
          laborCost: 500,
        },
      ],
    });
    expect(result.success).toBe(true);
  });

  it('rejects an empty item list, invalid item types, negative odometer, and missing item names', () => {
    expect(bundledServiceVisitInputSchema.safeParse({ ...baseVisit, items: [] }).success).toBe(false);
    expect(
      bundledServiceVisitInputSchema.safeParse({
        ...baseVisit,
        items: [
          { itemType: 'upgrade', name: 'Something', partsCost: 0, laborCost: 0 },
        ],
      }).success,
    ).toBe(false);
    expect(
      bundledServiceVisitInputSchema.safeParse({
        ...baseVisit,
        odometer: -5,
        items: [{ itemType: 'scheduled', name: 'Oil', partsCost: 0, laborCost: 0 }],
      }).success,
    ).toBe(false);
    expect(
      bundledServiceVisitInputSchema.safeParse({
        ...baseVisit,
        items: [{ itemType: 'repair', name: '', partsCost: 0, laborCost: 0 }],
      }).success,
    ).toBe(false);
    expect(
      bundledServiceVisitInputSchema.safeParse({
        ...baseVisit,
        items: [{ itemType: 'repair', name: 'Fix', partsCost: -1, laborCost: 0 }],
      }).success,
    ).toBe(false);
  });
});

describe('fuel log, renewal, and settings schemas', () => {
  it('accepts a valid fuel log', () => {
    expect(fuelLogSchema.safeParse(validFuelLog).success).toBe(true);
  });

  it('rejects zero or negative fuel volume and negative costs', () => {
    expect(fuelLogSchema.safeParse({ ...validFuelLog, volume: 0 }).success).toBe(false);
    expect(fuelLogSchema.safeParse({ ...validFuelLog, volume: -12 }).success).toBe(false);
    expect(fuelLogSchema.safeParse({ ...validFuelLog, odometer: -1 }).success).toBe(false);
    expect(fuelLogSchema.safeParse({ ...validFuelLog, pricePerUnit: -1 }).success).toBe(false);
    expect(fuelLogSchema.safeParse({ ...validFuelLog, totalCost: -1 }).success).toBe(false);
  });

  it('accepts a valid renewal', () => {
    expect(renewalSchema.safeParse(validRenewal).success).toBe(true);
  });

  it('rejects renewals with invalid type, expiry date, cost, or warningDays', () => {
    expect(renewalSchema.safeParse({ ...validRenewal, type: 'tax' }).success).toBe(false);
    expect(renewalSchema.safeParse({ ...validRenewal, expiryDate: '2027-02-29' }).success).toBe(false);
    expect(renewalSchema.safeParse({ ...validRenewal, cost: -1 }).success).toBe(false);
    expect(renewalSchema.safeParse({ ...validRenewal, warningDays: 2.5 }).success).toBe(false);
    expect(renewalSchema.safeParse({ ...validRenewal, warningDays: -1 }).success).toBe(false);
  });

  it('rejects invalid app settings', () => {
    expect(appSettingsSchema.safeParse({ ...DEFAULT_APP_SETTINGS, id: 'other' }).success).toBe(false);
    expect(appSettingsSchema.safeParse({ ...DEFAULT_APP_SETTINGS, currencySymbol: '' }).success).toBe(false);
    expect(appSettingsSchema.safeParse({ ...DEFAULT_APP_SETTINGS, defaultWarningDays: -1 }).success).toBe(false);
    expect(appSettingsSchema.safeParse({ ...DEFAULT_APP_SETTINGS, defaultRenewalWarningDays: 1.5 }).success).toBe(false);
    expect(
      appSettingsSchema.safeParse({ ...DEFAULT_APP_SETTINGS, defaultDistanceUnit: 'miles' }).success,
    ).toBe(false);
  });
});

describe('backup schema', () => {
  it('accepts a complete valid V1 backup', () => {
    const parsed = carCareBackupV1Schema.parse(validBackup);
    expect(parsed.schemaVersion).toBe(1);
    expect(parsed.data.vehicles).toHaveLength(1);
  });

  it('accepts a backup with empty collections', () => {
    const emptyBackup: CarCareBackupV1 = {
      schemaVersion: 1,
      exportedAt: NOW,
      data: {
        appSettings: DEFAULT_APP_SETTINGS,
        vehicles: [],
        vehicleSpecs: [],
        maintenanceItems: [],
        serviceLogs: [],
        serviceLogItems: [],
        fuelLogs: [],
        renewals: [],
        attachments: [],
      },
    };
    expect(carCareBackupV1Schema.safeParse(emptyBackup).success).toBe(true);
  });

  it('rejects unsupported schemaVersion values', () => {
    expect(carCareBackupV1Schema.safeParse({ ...validBackup, schemaVersion: 2 }).success).toBe(false);
    expect(carCareBackupV1Schema.safeParse({ ...validBackup, schemaVersion: 0 }).success).toBe(false);
    expect(carCareBackupV1Schema.safeParse({ ...validBackup, schemaVersion: '1' }).success).toBe(false);
    const withoutVersion: Record<string, unknown> = { ...validBackup };
    delete withoutVersion.schemaVersion;
    expect(carCareBackupV1Schema.safeParse(withoutVersion).success).toBe(false);
  });

  it('rejects backups with invalid nested records or missing sections', () => {
    expect(
      carCareBackupV1Schema.safeParse({
        ...validBackup,
        data: { ...validBackup.data, vehicles: [{ ...validVehicle, year: 1800 }] },
      }).success,
    ).toBe(false);
    expect(
      carCareBackupV1Schema.safeParse({
        ...validBackup,
        data: { ...validBackup.data, fuelLogs: [{ ...validFuelLog, volume: 0 }] },
      }).success,
    ).toBe(false);
    const missingRenewals: Record<string, unknown> = { ...validBackup.data };
    delete missingRenewals.renewals;
    expect(carCareBackupV1Schema.safeParse({ ...validBackup, data: missingRenewals }).success).toBe(false);
  });
});
