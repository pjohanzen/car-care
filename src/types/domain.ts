/**
 * Car Care — Domain Contracts
 *
 * Framework-agnostic entity and value types shared by the UI, validation
 * schemas, and repository layer. Repository implementations (Dexie now,
 * Supabase later) must conform to these shapes.
 */

export type VehicleType = 'car' | 'motorcycle' | 'ev_hybrid' | 'other';

export type DistanceUnit = 'km' | 'mi' | 'hrs';

export type FuelUnit = 'L' | 'gal' | 'kWh';

export interface Vehicle {
  id: string;
  name: string;
  make: string;
  model: string;
  year: number;
  type: VehicleType;
  plateNumber?: string;
  vin?: string;
  color?: string;
  distanceUnit: DistanceUnit;
  fuelUnit: FuelUnit;
  currentOdometer: number;
  odometerUpdatedAt: string;
  estimatedDailyUsage?: number | null;
  notes?: string;
  isArchived: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CustomSpecField {
  id: string;
  label: string;
  value: string;
}

export interface VehicleSpec {
  id: string;
  vehicleId: string;
  oilViscosity?: string;
  oilCapacity?: string;
  oilFilterPart?: string;
  airFilterPart?: string;
  cabinFilterPart?: string;
  tireSizeFront?: string;
  tireSizeRear?: string;
  tirePressureFront?: string;
  tirePressureRear?: string;
  batteryGroup?: string;
  wiperSizeDriver?: string;
  wiperSizePassenger?: string;
  wiperSizeRear?: string;
  lugTorque?: string;
  bulbCodes?: string;
  customFields: CustomSpecField[];
  updatedAt: string;
}

export type MaintenanceCategory =
  | 'fluid'
  | 'filter'
  | 'brakes'
  | 'tires'
  | 'electrical'
  | 'engine'
  | 'drivetrain'
  | 'inspection'
  | 'other';

export type ReminderStatus = 'OK' | 'DUE_SOON' | 'OVERDUE';

export interface MaintenanceItem {
  id: string;
  vehicleId: string;
  name: string;
  category: MaintenanceCategory;
  intervalDistance?: number | null;
  intervalMonths?: number | null;
  lastDoneDate?: string | null;
  lastDoneOdometer?: number | null;
  warningDistance?: number | null;
  warningDays?: number | null;
  isActive: boolean;
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

export interface MaintenanceEvaluation {
  item: MaintenanceItem;
  status: ReminderStatus;
  distanceStatus: ReminderStatus | 'UNSET';
  timeStatus: ReminderStatus | 'UNSET';
  triggerAxis: 'distance' | 'time' | 'both' | 'none';
  nextDueOdometer: number | null;
  remainingDistance: number | null;
  nextDueDate: string | null;
  remainingDays: number | null;
  projectedOdometer: number;
  estimatedDueDateFromUsage: string | null;
}

export interface ServiceLog {
  id: string;
  vehicleId: string;
  date: string;
  odometer: number;
  title: string;
  isDiy: boolean;
  shopName?: string;
  totalPartsCost: number;
  totalLaborCost: number;
  totalCost: number;
  warrantyExpiryDate?: string | null;
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

export type ServiceLogItemType = 'scheduled' | 'repair';

export interface ServiceLogItem {
  id: string;
  serviceLogId: string;
  vehicleId: string;
  maintenanceItemId?: string | null;
  itemType: ServiceLogItemType;
  name: string;
  partsCost: number;
  laborCost: number;
  notes?: string;
}

export type AttachmentEntityType = 'service_log' | 'renewal';

export interface Attachment {
  id: string;
  entityType: AttachmentEntityType;
  entityId: string;
  vehicleId: string;
  fileName: string;
  mimeType: string;
  size: number;
  blob: Blob;
  createdAt: string;
}

export type SerializedAttachment = Omit<Attachment, 'blob'> & { dataBase64: string };

export interface FuelLog {
  id: string;
  vehicleId: string;
  date: string;
  odometer: number;
  volume: number;
  pricePerUnit: number;
  totalCost: number;
  isFullTank: boolean;
  station?: string;
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

export interface FuelEfficiencyPoint {
  fuelLogId: string;
  date: string;
  odometer: number;
  distanceTraveled: number | null;
  consumedVolume: number | null;
  efficiency: number | null;
  costPerDistance: number | null;
}

export type RenewalType =
  | 'registration'
  | 'insurance_ctpl'
  | 'insurance_comprehensive'
  | 'emissions'
  | 'inspection'
  | 'warranty'
  | 'other';

export interface Renewal {
  id: string;
  vehicleId: string;
  type: RenewalType;
  title: string;
  provider?: string;
  policyOrRefNumber?: string;
  issueDate?: string | null;
  expiryDate: string;
  cost: number;
  warningDays?: number | null;
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

export interface RenewalEvaluation {
  renewal: Renewal;
  status: ReminderStatus;
  remainingDays: number;
}

export interface AppSettings {
  id: 'default';
  currencyCode: string;
  currencySymbol: string;
  defaultDistanceUnit: DistanceUnit;
  defaultWarningDistance: number;
  defaultWarningDays: number;
  defaultRenewalWarningDays: number;
  useOdometerProjection: boolean;
  updatedAt: string;
}

export const DEFAULT_APP_SETTINGS: AppSettings = Object.freeze({
  id: 'default',
  currencyCode: 'PHP',
  currencySymbol: '₱',
  defaultDistanceUnit: 'km',
  defaultWarningDistance: 500,
  defaultWarningDays: 14,
  defaultRenewalWarningDays: 30,
  useOdometerProjection: false,
  updatedAt: new Date(0).toISOString(),
});

/** Input used to save a complete service visit (log + line items + attachments) atomically. */
export interface BundledServiceVisitInput {
  id?: string;
  vehicleId: string;
  date: string;
  odometer: number;
  title: string;
  isDiy: boolean;
  shopName?: string;
  warrantyExpiryDate?: string | null;
  notes?: string;
  items: Array<{
    id?: string;
    maintenanceItemId?: string | null;
    itemType: ServiceLogItemType;
    name: string;
    partsCost: number;
    laborCost: number;
    notes?: string;
  }>;
  newAttachments?: Array<{
    fileName: string;
    mimeType: string;
    size: number;
    blob: Blob;
  }>;
  removeAttachmentIds?: string[];
}

export interface ServiceLogWithDetails {
  log: ServiceLog;
  items: ServiceLogItem[];
  attachments: Attachment[];
}

export interface CarCareBackupV1 {
  schemaVersion: 1;
  exportedAt: string;
  data: {
    appSettings: AppSettings;
    vehicles: Vehicle[];
    vehicleSpecs: VehicleSpec[];
    maintenanceItems: MaintenanceItem[];
    serviceLogs: ServiceLog[];
    serviceLogItems: ServiceLogItem[];
    fuelLogs: FuelLog[];
    renewals: Renewal[];
    attachments: SerializedAttachment[];
  };
}
