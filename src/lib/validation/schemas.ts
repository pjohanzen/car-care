import { z } from 'zod';

/**
 * Car Care — Zod validation schemas
 *
 * These schemas mirror `src/types/domain.ts` and enforce business invariants
 * for persisted entities, form inputs, backups, and bundled service visits.
 */

const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const BASE64_PATTERN = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

/** Returns true only for real calendar dates in strict `YYYY-MM-DD` form. */
export function isValidIsoDate(value: string): boolean {
  if (!ISO_DATE_PATTERN.test(value)) return false;
  const [yearPart, monthPart, dayPart] = value.split('-');
  const year = Number(yearPart);
  const month = Number(monthPart);
  const day = Number(dayPart);
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return false;
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

/** Returns true for ISO-8601 timestamps such as `2026-01-31T08:30:00.000Z`. */
export function isValidIsoDateTime(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:?\d{2})$/.test(value)) {
    return false;
  }
  return !Number.isNaN(Date.parse(value));
}

export const isoDateSchema = z
  .string()
  .refine(isValidIsoDate, { message: 'Expected a valid date in YYYY-MM-DD format' });

export const isoDateTimeSchema = z
  .string()
  .refine(isValidIsoDateTime, { message: 'Expected a valid ISO-8601 timestamp' });

const idSchema = z.string().trim().min(1, 'ID is required');
const nonEmptyText = (label: string, max = 200) =>
  z.string().trim().min(1, `${label} is required`).max(max);
const optionalText = (max = 2000) => z.string().max(max).optional();
const nonNegativeCost = z.number().min(0, 'Cost must be zero or greater');
const odometerSchema = z.number().min(0, 'Odometer must be zero or greater');
const nonNegativeInt = z.number().int('Must be a whole number').min(0, 'Must be zero or greater');

// ---------------------------------------------------------------------------
// Enumerations
// ---------------------------------------------------------------------------

export const vehicleTypeSchema = z.enum(['car', 'motorcycle', 'ev_hybrid', 'other']);
export const distanceUnitSchema = z.enum(['km', 'mi', 'hrs']);
export const fuelUnitSchema = z.enum(['L', 'gal', 'kWh']);
export const maintenanceCategorySchema = z.enum([
  'fluid',
  'filter',
  'brakes',
  'tires',
  'electrical',
  'engine',
  'drivetrain',
  'inspection',
  'other',
]);
export const reminderStatusSchema = z.enum(['OK', 'DUE_SOON', 'OVERDUE']);
export const serviceLogItemTypeSchema = z.enum(['scheduled', 'repair']);
export const attachmentEntityTypeSchema = z.enum([
  'service_log',
  'renewal',
  'vehicle_mod',
]);
export const renewalTypeSchema = z.enum([
  'registration',
  'insurance_ctpl',
  'insurance_comprehensive',
  'emissions',
  'inspection',
  'warranty',
  'other',
]);
export const partCategorySchema = z.enum([
  'oil_fluid',
  'filter',
  'brakes',
  'tires',
  'electrical',
  'wipers',
  'belts_hoses',
  'spark_plugs',
  'consumable',
  'other',
]);
export const partUnitSchema = z.enum(['pcs', 'L', 'qt', 'set', 'bottle', 'box', 'pair']);
export const modCategorySchema = z.enum([
  'performance',
  'suspension',
  'exterior',
  'interior',
  'audio_electronics',
  'lighting',
  'wheels_tires',
  'protection',
  'utility',
  'other',
]);
export const modStatusSchema = z.enum(['installed', 'planned', 'removed']);

// ---------------------------------------------------------------------------
// Parts inventory, shops & vehicle mods
// ---------------------------------------------------------------------------

export const serviceLogPartUsageSchema = z
  .object({
    partId: idSchema,
    partName: nonEmptyText('Part name', 200),
    quantityUsed: z.number().positive('Quantity used must be greater than zero'),
    unit: partUnitSchema,
    unitCost: nonNegativeCost,
    totalCost: nonNegativeCost,
  })
  .strict();

export const partInventoryItemSchema = z
  .object({
    id: idSchema,
    vehicleId: idSchema.nullable().optional(),
    name: nonEmptyText('Part name', 200),
    partNumber: optionalText(100),
    brand: optionalText(100),
    category: partCategorySchema,
    quantity: z.number().min(0, 'Quantity cannot be negative'),
    unit: partUnitSchema,
    minQuantity: z.number().min(0, 'Minimum quantity cannot be negative'),
    unitCost: nonNegativeCost,
    storageLocation: optionalText(200),
    quickSpecField: optionalText(100).nullable().optional(),
    notes: optionalText(2000),
    createdAt: isoDateTimeSchema,
    updatedAt: isoDateTimeSchema,
  })
  .strict();

export const shopProfileSchema = z
  .object({
    id: idSchema,
    name: nonEmptyText('Shop name', 200),
    address: optionalText(500),
    phone: optionalText(60),
    specialty: optionalText(200),
    notes: optionalText(4000),
    isFavorite: z.boolean(),
    createdAt: isoDateTimeSchema,
    updatedAt: isoDateTimeSchema,
  })
  .strict();

export const vehicleModSchema = z
  .object({
    id: idSchema,
    vehicleId: idSchema,
    name: nonEmptyText('Modification name', 200),
    category: modCategorySchema,
    date: isoDateSchema,
    odometer: odometerSchema.nullable().optional(),
    cost: nonNegativeCost,
    isDiy: z.boolean(),
    shopId: idSchema.nullable().optional(),
    shopName: optionalText(200),
    status: modStatusSchema,
    warrantyUntil: isoDateSchema.nullable().optional(),
    notes: optionalText(4000),
    createdAt: isoDateTimeSchema,
    updatedAt: isoDateTimeSchema,
  })
  .strict();

// ---------------------------------------------------------------------------
// Vehicle & specs
// ---------------------------------------------------------------------------

export const vehicleSchema = z
  .object({
    id: idSchema,
    name: nonEmptyText('Vehicle name', 100),
    make: z.string().trim().max(100),
    model: z.string().trim().max(100),
    year: z
      .number()
      .int('Year must be a whole number')
      .min(1900, 'Year must be 1900 or later')
      .max(2100, 'Year must be 2100 or earlier'),
    type: vehicleTypeSchema,
    plateNumber: optionalText(40),
    vin: optionalText(40),
    color: optionalText(60),
    distanceUnit: distanceUnitSchema,
    fuelUnit: fuelUnitSchema,
    currentOdometer: odometerSchema,
    odometerUpdatedAt: isoDateTimeSchema,
    estimatedDailyUsage: z
      .number()
      .min(0, 'Estimated daily usage cannot be negative')
      .nullable()
      .optional(),
    notes: optionalText(4000),
    isArchived: z.boolean(),
    createdAt: isoDateTimeSchema,
    updatedAt: isoDateTimeSchema,
  })
  .strict();

export const createVehicleInputSchema = vehicleSchema
  .omit({ id: true, createdAt: true, updatedAt: true, isArchived: true })
  .extend({
    isArchived: z.boolean().optional(),
  })
  .strict();

export const customSpecFieldSchema = z
  .object({
    id: idSchema,
    label: nonEmptyText('Field label', 100),
    value: z.string().max(500),
  })
  .strict();

export const vehicleSpecSchema = z
  .object({
    id: idSchema,
    vehicleId: idSchema,
    oilViscosity: optionalText(60),
    oilCapacity: optionalText(60),
    oilFilterPart: optionalText(100),
    airFilterPart: optionalText(100),
    cabinFilterPart: optionalText(100),
    tireSizeFront: optionalText(60),
    tireSizeRear: optionalText(60),
    tirePressureFront: optionalText(60),
    tirePressureRear: optionalText(60),
    batteryGroup: optionalText(60),
    wiperSizeDriver: optionalText(60),
    wiperSizePassenger: optionalText(60),
    wiperSizeRear: optionalText(60),
    lugTorque: optionalText(60),
    bulbCodes: optionalText(300),
    customFields: z.array(customSpecFieldSchema).max(100),
    updatedAt: isoDateTimeSchema,
  })
  .strict();

// ---------------------------------------------------------------------------
// Maintenance items
// ---------------------------------------------------------------------------

export const maintenanceItemSchema = z
  .object({
    id: idSchema,
    vehicleId: idSchema,
    name: nonEmptyText('Maintenance item name', 150),
    category: maintenanceCategorySchema,
    intervalDistance: z
      .number()
      .positive('Distance interval must be greater than zero')
      .nullable()
      .optional(),
    intervalMonths: z
      .number()
      .int('Month interval must be a whole number')
      .positive('Month interval must be greater than zero')
      .nullable()
      .optional(),
    lastDoneDate: isoDateSchema.nullable().optional(),
    lastDoneOdometer: odometerSchema.nullable().optional(),
    warningDistance: z
      .number()
      .min(0, 'Warning distance cannot be negative')
      .nullable()
      .optional(),
    warningDays: nonNegativeInt.nullable().optional(),
    estimatedCost: nonNegativeCost.nullable().optional(),
    isActive: z.boolean(),
    notes: optionalText(2000),
    createdAt: isoDateTimeSchema,
    updatedAt: isoDateTimeSchema,
  })
  .strict();

// ---------------------------------------------------------------------------
// Service logs & attachments
// ---------------------------------------------------------------------------

export const serviceLogSchema = z
  .object({
    id: idSchema,
    vehicleId: idSchema,
    date: isoDateSchema,
    odometer: odometerSchema,
    title: nonEmptyText('Service title', 200),
    isDiy: z.boolean(),
    shopId: idSchema.nullable().optional(),
    shopName: optionalText(200),
    totalPartsCost: nonNegativeCost,
    totalLaborCost: nonNegativeCost,
    totalCost: nonNegativeCost,
    estimatedShopCost: nonNegativeCost.nullable().optional(),
    partsUsed: z.array(serviceLogPartUsageSchema).max(200).optional(),
    warrantyExpiryDate: isoDateSchema.nullable().optional(),
    notes: optionalText(4000),
    createdAt: isoDateTimeSchema,
    updatedAt: isoDateTimeSchema,
  })
  .strict();

export const serviceLogItemSchema = z
  .object({
    id: idSchema,
    serviceLogId: idSchema,
    vehicleId: idSchema,
    maintenanceItemId: idSchema.nullable().optional(),
    itemType: serviceLogItemTypeSchema,
    name: nonEmptyText('Item name', 200),
    partsCost: nonNegativeCost,
    laborCost: nonNegativeCost,
    notes: optionalText(2000),
  })
  .strict();

const attachmentMetadataShape = {
  id: idSchema,
  entityType: attachmentEntityTypeSchema,
  entityId: idSchema,
  vehicleId: idSchema,
  fileName: nonEmptyText('File name', 255),
  mimeType: nonEmptyText('MIME type', 150),
  size: z.number().int('File size must be a whole number').min(0, 'File size cannot be negative'),
  createdAt: isoDateTimeSchema,
};

export const attachmentSchema = z
  .object({
    ...attachmentMetadataShape,
    blob: z.instanceof(Blob, { message: 'Attachment blob must be a Blob' }),
  })
  .strict();

export const serializedAttachmentSchema = z
  .object({
    ...attachmentMetadataShape,
    dataBase64: z.string().regex(BASE64_PATTERN, 'Attachment data must be valid base64'),
  })
  .strict();

// ---------------------------------------------------------------------------
// Bundled service visit input
// ---------------------------------------------------------------------------

export const bundledServiceVisitItemInputSchema = z
  .object({
    id: idSchema.optional(),
    maintenanceItemId: idSchema.nullable().optional(),
    itemType: serviceLogItemTypeSchema,
    name: nonEmptyText('Item name', 200),
    partsCost: nonNegativeCost,
    laborCost: nonNegativeCost,
    notes: optionalText(2000),
  })
  .strict();

export const bundledServiceVisitAttachmentInputSchema = z
  .object({
    fileName: nonEmptyText('File name', 255),
    mimeType: nonEmptyText('MIME type', 150),
    size: z.number().int('File size must be a whole number').min(0, 'File size cannot be negative'),
    blob: z.instanceof(Blob, { message: 'Attachment blob must be a Blob' }),
  })
  .strict();

export const bundledServiceVisitPartUsageInputSchema = z
  .object({
    partId: idSchema,
    quantityUsed: z.number().positive('Quantity used must be greater than zero'),
  })
  .strict();

export const bundledServiceVisitInputSchema = z
  .object({
    id: idSchema.optional(),
    vehicleId: idSchema,
    date: isoDateSchema,
    odometer: odometerSchema,
    title: nonEmptyText('Service title', 200),
    isDiy: z.boolean(),
    shopId: idSchema.nullable().optional(),
    shopName: optionalText(200),
    estimatedShopCost: nonNegativeCost.nullable().optional(),
    partsUsed: z.array(bundledServiceVisitPartUsageInputSchema).max(200).optional(),
    warrantyExpiryDate: isoDateSchema.nullable().optional(),
    notes: optionalText(4000),
    items: z
      .array(bundledServiceVisitItemInputSchema)
      .min(1, 'At least one service line item is required')
      .max(200),
    newAttachments: z.array(bundledServiceVisitAttachmentInputSchema).max(20).optional(),
    removeAttachmentIds: z.array(idSchema).max(50).optional(),
  })
  .strict();

// ---------------------------------------------------------------------------
// Fuel logs
// ---------------------------------------------------------------------------

export const fuelLogSchema = z
  .object({
    id: idSchema,
    vehicleId: idSchema,
    date: isoDateSchema,
    odometer: odometerSchema,
    volume: z.number().positive('Fuel volume must be greater than zero'),
    pricePerUnit: z.number().min(0, 'Price per unit cannot be negative'),
    totalCost: nonNegativeCost,
    isFullTank: z.boolean(),
    station: optionalText(200),
    notes: optionalText(2000),
    createdAt: isoDateTimeSchema,
    updatedAt: isoDateTimeSchema,
  })
  .strict();

// ---------------------------------------------------------------------------
// Renewals
// ---------------------------------------------------------------------------

export const renewalSchema = z
  .object({
    id: idSchema,
    vehicleId: idSchema,
    type: renewalTypeSchema,
    title: nonEmptyText('Renewal title', 200),
    provider: optionalText(200),
    policyOrRefNumber: optionalText(100),
    issueDate: isoDateSchema.nullable().optional(),
    expiryDate: isoDateSchema,
    cost: nonNegativeCost,
    warningDays: nonNegativeInt.nullable().optional(),
    notes: optionalText(2000),
    createdAt: isoDateTimeSchema,
    updatedAt: isoDateTimeSchema,
  })
  .strict();

// ---------------------------------------------------------------------------
// App settings & backups
// ---------------------------------------------------------------------------

export const appSettingsSchema = z
  .object({
    id: z.literal('default'),
    currencyCode: z.string().trim().min(1, 'Currency code is required').max(10),
    currencySymbol: z.string().trim().min(1, 'Currency symbol is required').max(8),
    defaultDistanceUnit: distanceUnitSchema,
    defaultWarningDistance: nonNegativeInt,
    defaultWarningDays: nonNegativeInt,
    defaultRenewalWarningDays: nonNegativeInt,
    useOdometerProjection: z.boolean(),
    updatedAt: isoDateTimeSchema,
  })
  .strict();

export const carCareBackupV1Schema = z
  .object({
    schemaVersion: z.literal(1),
    exportedAt: isoDateTimeSchema,
    data: z
      .object({
        appSettings: appSettingsSchema,
        vehicles: z.array(vehicleSchema),
        vehicleSpecs: z.array(vehicleSpecSchema),
        maintenanceItems: z.array(maintenanceItemSchema),
        serviceLogs: z.array(serviceLogSchema),
        serviceLogItems: z.array(serviceLogItemSchema),
        fuelLogs: z.array(fuelLogSchema),
        renewals: z.array(renewalSchema),
        attachments: z.array(serializedAttachmentSchema),
      })
      .strict(),
  })
  .strict();

export const carCareBackupV2Schema = z
  .object({
    schemaVersion: z.literal(2),
    exportedAt: isoDateTimeSchema,
    data: z
      .object({
        appSettings: appSettingsSchema,
        vehicles: z.array(vehicleSchema),
        vehicleSpecs: z.array(vehicleSpecSchema),
        maintenanceItems: z.array(maintenanceItemSchema),
        serviceLogs: z.array(serviceLogSchema),
        serviceLogItems: z.array(serviceLogItemSchema),
        fuelLogs: z.array(fuelLogSchema),
        renewals: z.array(renewalSchema),
        attachments: z.array(serializedAttachmentSchema),
        partsInventory: z.array(partInventoryItemSchema),
        shops: z.array(shopProfileSchema),
        vehicleMods: z.array(vehicleModSchema),
      })
      .strict(),
  })
  .strict();

export const carCareBackupSchema = z.discriminatedUnion('schemaVersion', [
  carCareBackupV1Schema,
  carCareBackupV2Schema,
]);

// ---------------------------------------------------------------------------
// Inferred input helpers
// ---------------------------------------------------------------------------

export type CreateVehicleInput = z.infer<typeof createVehicleInputSchema>;
export type BundledServiceVisitInputData = z.infer<typeof bundledServiceVisitInputSchema>;
export type CarCareBackupV1Data = z.infer<typeof carCareBackupV1Schema>;
export type CarCareBackupV2Data = z.infer<typeof carCareBackupV2Schema>;
export type CarCareBackupData = z.infer<typeof carCareBackupSchema>;
