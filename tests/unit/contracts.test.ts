import { describe, expect, it } from 'vitest';
import {
  appSettingsSchema,
  bundledServiceVisitInputSchema,
  carCareBackupSchema,
  carCareBackupV1Schema,
  carCareBackupV2Schema,
  createVehicleInputSchema,
  fuelLogSchema,
  maintenanceItemSchema,
  partInventoryItemSchema,
  renewalSchema,
  serializedAttachmentSchema,
  serviceLogItemSchema,
  serviceLogPartUsageSchema,
  serviceLogSchema,
  shopProfileSchema,
  vehicleModSchema,
  vehicleSchema,
  vehicleSpecSchema,
} from '@/lib/validation/schemas';
import {
  DEFAULT_APP_SETTINGS,
  type CarCareBackupV1,
  type CarCareBackupV2,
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

// ---------------------------------------------------------------------------
// Phase 2A contracts
// ---------------------------------------------------------------------------

const validPart = {
  id: 'part_1',
  vehicleId: 'veh_1',
  name: 'Toyota Oil Filter 90915-YZZD4',
  partNumber: '90915-YZZD4',
  brand: 'Toyota Genuine',
  category: 'filter' as const,
  quantity: 2,
  unit: 'pcs' as const,
  minQuantity: 1,
  unitCost: 450,
  storageLocation: 'Garage cabinet',
  quickSpecField: 'oilFilterPart',
  notes: 'For 5,000 km PMS',
  createdAt: NOW,
  updatedAt: NOW,
};

const validPartUsage = {
  partId: 'part_1',
  partName: 'Toyota Oil Filter 90915-YZZD4',
  quantityUsed: 1,
  unit: 'pcs' as const,
  unitCost: 450,
  totalCost: 450,
};

const validShop = {
  id: 'shop_1',
  name: 'RapidAuto Service Center',
  address: '123 Timog Avenue',
  phone: '(02) 8123-4567',
  specialty: 'PMS & brakes',
  notes: 'Friendly staff',
  isFavorite: true,
  createdAt: NOW,
  updatedAt: NOW,
};

const validMod = {
  id: 'mod_1',
  vehicleId: 'veh_1',
  name: '3M Ceramic IR Window Tint',
  category: 'protection' as const,
  date: '2026-11-01',
  odometer: 23_000,
  cost: 8_500,
  isDiy: false,
  shopId: 'shop_1',
  shopName: 'RapidAuto Service Center',
  status: 'installed' as const,
  warrantyUntil: '2031-11-01',
  notes: 'Full windshield + sides',
  createdAt: NOW,
  updatedAt: NOW,
};

const validBackupV2: CarCareBackupV2 = {
  schemaVersion: 2,
  exportedAt: NOW,
  data: {
    ...validBackup.data,
    partsInventory: [validPart],
    shops: [validShop],
    vehicleMods: [validMod],
  },
};

describe('Phase 2A entity schemas', () => {
  it('accepts valid parts, usages, shops, and vehicle mods', () => {
    expect(partInventoryItemSchema.parse(validPart)).toEqual(validPart);
    expect(serviceLogPartUsageSchema.parse(validPartUsage)).toEqual(validPartUsage);
    expect(shopProfileSchema.parse(validShop)).toEqual(validShop);
    expect(vehicleModSchema.parse(validMod)).toEqual(validMod);
  });

  it('allows garage-shared parts (vehicleId null) and unknown quickSpecField', () => {
    const shared = { ...validPart, vehicleId: null, quickSpecField: null };
    expect(partInventoryItemSchema.safeParse(shared).success).toBe(true);
    const missingVehicle = { ...validPart, vehicleId: undefined };
    expect(partInventoryItemSchema.safeParse(missingVehicle).success).toBe(true);
  });

  it('rejects negative quantities, minimums, and costs', () => {
    expect(partInventoryItemSchema.safeParse({ ...validPart, quantity: -1 }).success).toBe(false);
    expect(partInventoryItemSchema.safeParse({ ...validPart, minQuantity: -0.5 }).success).toBe(false);
    expect(partInventoryItemSchema.safeParse({ ...validPart, unitCost: -1 }).success).toBe(false);
    expect(partInventoryItemSchema.safeParse({ ...validPart, category: 'toys' }).success).toBe(false);
    expect(partInventoryItemSchema.safeParse({ ...validPart, unit: 'kg' }).success).toBe(false);
    expect(
      partInventoryItemSchema.safeParse({ ...validPart, quantity: 0, minQuantity: 0, unitCost: 0 }).success,
    ).toBe(true);
    expect(serviceLogPartUsageSchema.safeParse({ ...validPartUsage, quantityUsed: 0 }).success).toBe(false);
    expect(serviceLogPartUsageSchema.safeParse({ ...validPartUsage, quantityUsed: -1 }).success).toBe(false);
    expect(serviceLogPartUsageSchema.safeParse({ ...validPartUsage, unitCost: -1 }).success).toBe(false);
    expect(serviceLogPartUsageSchema.safeParse({ ...validPartUsage, totalCost: -1 }).success).toBe(false);
  });

  it('rejects invalid shop and mod fields', () => {
    expect(shopProfileSchema.safeParse({ ...validShop, name: '' }).success).toBe(false);
    expect(shopProfileSchema.safeParse({ ...validShop, isFavorite: 'yes' }).success).toBe(false);
    expect(vehicleModSchema.safeParse({ ...validMod, cost: -1 }).success).toBe(false);
    expect(vehicleModSchema.safeParse({ ...validMod, category: 'turbo' }).success).toBe(false);
    expect(vehicleModSchema.safeParse({ ...validMod, status: 'wishlist' }).success).toBe(false);
    expect(vehicleModSchema.safeParse({ ...validMod, date: '2026-02-30' }).success).toBe(false);
    expect(vehicleModSchema.safeParse({ ...validMod, odometer: -5 }).success).toBe(false);
    expect(vehicleModSchema.safeParse({ ...validMod, warrantyUntil: '2031-13-01' }).success).toBe(false);
    expect(
      vehicleModSchema.safeParse({ ...validMod, odometer: null, shopId: null, warrantyUntil: null }).success,
    ).toBe(true);
  });

  it('accepts vehicle_mod attachments and optional phase 2A fields on legacy entities', () => {
    expect(
      serializedAttachmentSchema.safeParse({
        ...validSerializedAttachment,
        entityType: 'vehicle_mod',
        entityId: 'mod_1',
      }).success,
    ).toBe(true);
    expect(maintenanceItemSchema.safeParse({ ...validMaintenanceItem, estimatedCost: 1500 }).success).toBe(true);
    expect(maintenanceItemSchema.safeParse({ ...validMaintenanceItem, estimatedCost: null }).success).toBe(true);
    expect(maintenanceItemSchema.safeParse({ ...validMaintenanceItem, estimatedCost: -1 }).success).toBe(false);
    expect(
      serviceLogSchema.safeParse({
        ...validServiceLog,
        shopId: 'shop_1',
        estimatedShopCost: 2400,
        partsUsed: [validPartUsage],
      }).success,
    ).toBe(true);
    expect(
      serviceLogSchema.safeParse({ ...validServiceLog, estimatedShopCost: -1 }).success,
    ).toBe(false);
    expect(
      serviceLogSchema.safeParse({
        ...validServiceLog,
        partsUsed: [{ ...validPartUsage, quantityUsed: 0 }],
      }).success,
    ).toBe(false);
  });

  it('accepts shopId, estimatedShopCost, and partsUsed in bundled service visits', () => {
    const baseVisit = {
      vehicleId: 'veh_1',
      date: '2026-12-20',
      odometer: 24_000,
      title: 'PMS',
      isDiy: false,
      shopId: 'shop_1',
      estimatedShopCost: 2400,
      partsUsed: [{ partId: 'part_1', quantityUsed: 2 }],
      items: [{ itemType: 'scheduled', name: 'Oil change', partsCost: 1500, laborCost: 500 }],
    };
    expect(bundledServiceVisitInputSchema.safeParse(baseVisit).success).toBe(true);
    expect(
      bundledServiceVisitInputSchema.safeParse({
        ...baseVisit,
        estimatedShopCost: -1,
      }).success,
    ).toBe(false);
    expect(
      bundledServiceVisitInputSchema.safeParse({
        ...baseVisit,
        partsUsed: [{ partId: 'part_1', quantityUsed: 0 }],
      }).success,
    ).toBe(false);
  });
});

describe('V2 backup schema and union', () => {
  it('accepts a valid V2 backup with parts, shops, and mods', () => {
    const parsed = carCareBackupV2Schema.parse(validBackupV2);
    expect(parsed.schemaVersion).toBe(2);
    expect(parsed.data.partsInventory).toHaveLength(1);
    expect(parsed.data.shops).toHaveLength(1);
    expect(parsed.data.vehicleMods).toHaveLength(1);
  });

  it('rejects V2 backups with missing or malformed Phase 2A sections', () => {
    const missingShops: Record<string, unknown> = { ...validBackupV2.data };
    delete missingShops.shops;
    expect(carCareBackupV2Schema.safeParse({ ...validBackupV2, data: missingShops }).success).toBe(false);
    expect(
      carCareBackupV2Schema.safeParse({
        ...validBackupV2,
        data: { ...validBackupV2.data, partsInventory: [{ ...validPart, quantity: -1 }] },
      }).success,
    ).toBe(false);
    expect(carCareBackupV2Schema.safeParse({ ...validBackupV2, schemaVersion: 1 }).success).toBe(false);
  });

  it('discriminated union accepts both v1 and v2 and rejects unsupported versions', () => {
    expect(carCareBackupSchema.safeParse(validBackup).success).toBe(true);
    expect(carCareBackupSchema.safeParse(validBackupV2).success).toBe(true);
    expect(carCareBackupSchema.safeParse({ ...validBackupV2, schemaVersion: 0 }).success).toBe(false);
    expect(carCareBackupSchema.safeParse({ ...validBackupV2, schemaVersion: 3 }).success).toBe(false);
    expect(carCareBackupSchema.safeParse({ ...validBackupV2, schemaVersion: 99 }).success).toBe(false);
  });
});
