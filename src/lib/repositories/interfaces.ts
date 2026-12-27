import type {
  AppSettings,
  Attachment,
  AttachmentEntityType,
  BundledServiceVisitInput,
  CarCareBackup,
  CarCareBackupV2,
  FuelLog,
  MaintenanceItem,
  PartInventoryItem,
  Renewal,
  SerializedAttachment,
  ServiceLog,
  ServiceLogWithDetails,
  ShopProfile,
  Vehicle,
  VehicleMod,
  VehicleSpec,
} from '@/types/domain';

/**
 * Car Care — Repository contracts
 *
 * All persistence is hidden behind these async interfaces. UI code and domain
 * helpers must depend only on these contracts, never on Dexie directly, so a
 * future Supabase (or other remote) implementation can be swapped in.
 */

export type VehicleCreateInput = Omit<
  Vehicle,
  'id' | 'createdAt' | 'updatedAt' | 'isArchived'
> & {
  isArchived?: boolean;
};

export type VehicleUpdateInput = Partial<Omit<Vehicle, 'id' | 'createdAt' | 'updatedAt'>>;

export type VehicleSpecInput = Omit<VehicleSpec, 'id' | 'updatedAt'> & {
  id?: string;
  updatedAt?: string;
};

export type MaintenanceItemCreateInput = Omit<
  MaintenanceItem,
  'id' | 'createdAt' | 'updatedAt'
>;

export type MaintenanceItemUpdateInput = Partial<
  Omit<MaintenanceItem, 'id' | 'vehicleId' | 'createdAt' | 'updatedAt'>
>;

export type FuelLogCreateInput = Omit<FuelLog, 'id' | 'createdAt' | 'updatedAt'>;

export type FuelLogUpdateInput = Partial<
  Omit<FuelLog, 'id' | 'vehicleId' | 'createdAt' | 'updatedAt'>
>;

export type RenewalCreateInput = Omit<Renewal, 'id' | 'createdAt' | 'updatedAt'>;

export type RenewalUpdateInput = Partial<
  Omit<Renewal, 'id' | 'vehicleId' | 'createdAt' | 'updatedAt'>
>;

export type AttachmentCreateInput = Omit<Attachment, 'id' | 'createdAt'> & {
  id?: string;
  createdAt?: string;
};

export type SettingsUpdateInput = Partial<Omit<AppSettings, 'id' | 'updatedAt'>>;

export type PartInventoryCreateInput = Omit<
  PartInventoryItem,
  'id' | 'createdAt' | 'updatedAt'
>;

export type PartInventoryUpdateInput = Partial<
  Omit<PartInventoryItem, 'id' | 'createdAt' | 'updatedAt'>
>;

export type ShopCreateInput = Omit<ShopProfile, 'id' | 'createdAt' | 'updatedAt'>;

export type ShopUpdateInput = Partial<Omit<ShopProfile, 'id' | 'createdAt' | 'updatedAt'>>;

export type VehicleModCreateInput = Omit<VehicleMod, 'id' | 'createdAt' | 'updatedAt'>;

export type VehicleModUpdateInput = Partial<
  Omit<VehicleMod, 'id' | 'vehicleId' | 'createdAt' | 'updatedAt'>
>;

export interface IVehicleRepository {
  /** Lists vehicles, newest first. Archived vehicles are excluded unless requested. */
  list(options?: { includeArchived?: boolean }): Promise<Vehicle[]>;
  getById(id: string): Promise<Vehicle | null>;
  create(input: VehicleCreateInput): Promise<Vehicle>;
  update(id: string, input: VehicleUpdateInput): Promise<Vehicle>;
  /** Updates the current odometer and `odometerUpdatedAt` together. */
  updateOdometer(id: string, odometer: number, updatedAt?: string): Promise<Vehicle>;
  archive(id: string): Promise<Vehicle>;
  restore(id: string): Promise<Vehicle>;
  /** Permanently deletes a vehicle and all data belonging to it. */
  delete(id: string): Promise<void>;
}

export interface IVehicleSpecRepository {
  getByVehicleId(vehicleId: string): Promise<VehicleSpec | null>;
  /** Creates the vehicle's spec record if missing, otherwise replaces it. */
  upsert(input: VehicleSpecInput): Promise<VehicleSpec>;
  deleteByVehicleId(vehicleId: string): Promise<void>;
}

export interface IMaintenanceRepository {
  /** Lists maintenance items for a vehicle. Inactive items are excluded by default. */
  listByVehicle(
    vehicleId: string,
    options?: { includeInactive?: boolean },
  ): Promise<MaintenanceItem[]>;
  /** Lists maintenance items across all vehicles. Inactive items are excluded by default. */
  listAll(options?: { includeInactive?: boolean }): Promise<MaintenanceItem[]>;
  getById(id: string): Promise<MaintenanceItem | null>;
  create(input: MaintenanceItemCreateInput): Promise<MaintenanceItem>;
  bulkCreate(inputs: MaintenanceItemCreateInput[]): Promise<MaintenanceItem[]>;
  update(id: string, input: MaintenanceItemUpdateInput): Promise<MaintenanceItem>;
  delete(id: string): Promise<void>;
  /**
   * Marks an item as performed and advances its baseline odometer/date.
   * Used when saving a service visit with `maintenanceItemId` references.
   */
  markDone(
    id: string,
    performed: { date: string; odometer: number },
  ): Promise<MaintenanceItem>;
}

export interface IServiceLogRepository {
  listByVehicle(vehicleId: string): Promise<ServiceLog[]>;
  listWithDetailsByVehicle(vehicleId: string): Promise<ServiceLogWithDetails[]>;
  listAll(): Promise<ServiceLog[]>;
  listAllWithDetails(): Promise<ServiceLogWithDetails[]>;
  getById(id: string): Promise<ServiceLog | null>;
  getWithDetails(id: string): Promise<ServiceLogWithDetails | null>;
  /**
   * Atomically creates or updates a service visit along with its line items,
   * new attachments, removed attachments, and linked maintenance baselines.
   */
  saveBundledVisit(input: BundledServiceVisitInput): Promise<ServiceLogWithDetails>;
  /** Deletes a service visit, its line items, and its attachments. */
  delete(id: string): Promise<void>;
}

export interface IFuelLogRepository {
  listByVehicle(vehicleId: string): Promise<FuelLog[]>;
  listAll(): Promise<FuelLog[]>;
  getById(id: string): Promise<FuelLog | null>;
  create(input: FuelLogCreateInput): Promise<FuelLog>;
  update(id: string, input: FuelLogUpdateInput): Promise<FuelLog>;
  delete(id: string): Promise<void>;
}

export interface IRenewalRepository {
  listByVehicle(vehicleId: string): Promise<Renewal[]>;
  listAll(): Promise<Renewal[]>;
  getById(id: string): Promise<Renewal | null>;
  create(input: RenewalCreateInput): Promise<Renewal>;
  update(id: string, input: RenewalUpdateInput): Promise<Renewal>;
  /** Deletes a renewal and its attachments. */
  delete(id: string): Promise<void>;
}

export interface IAttachmentRepository {
  listByEntity(entityType: AttachmentEntityType, entityId: string): Promise<Attachment[]>;
  listByVehicle(vehicleId: string): Promise<Attachment[]>;
  listAll(): Promise<Attachment[]>;
  getById(id: string): Promise<Attachment | null>;
  create(input: AttachmentCreateInput): Promise<Attachment>;
  delete(id: string): Promise<void>;
  deleteByEntity(entityType: AttachmentEntityType, entityId: string): Promise<void>;
  /** Converts stored attachments to base64 form for backup export. */
  listSerialized(): Promise<SerializedAttachment[]>;
  /** Replaces all stored attachment blobs from serialized backup data. */
  replaceAllSerialized(attachments: SerializedAttachment[]): Promise<void>;
}

export interface ISettingsRepository {
  /** Returns persisted settings, or DEFAULT_APP_SETTINGS when none are stored. */
  get(): Promise<AppSettings>;
  update(input: SettingsUpdateInput): Promise<AppSettings>;
  reset(): Promise<AppSettings>;
}

export interface IPartInventoryRepository {
  list(options?: {
    vehicleId?: string | null;
    includeShared?: boolean;
    lowStockOnly?: boolean;
  }): Promise<PartInventoryItem[]>;
  listAll(): Promise<PartInventoryItem[]>;
  getById(id: string): Promise<PartInventoryItem | null>;
  create(input: PartInventoryCreateInput): Promise<PartInventoryItem>;
  update(id: string, input: PartInventoryUpdateInput): Promise<PartInventoryItem>;
  /** Atomically adjusts stock; throws if the resulting quantity would be negative. */
  adjustQuantity(id: string, delta: number): Promise<PartInventoryItem>;
  delete(id: string): Promise<void>;
}

export interface IShopRepository {
  listAll(): Promise<ShopProfile[]>;
  getById(id: string): Promise<ShopProfile | null>;
  create(input: ShopCreateInput): Promise<ShopProfile>;
  update(id: string, input: ShopUpdateInput): Promise<ShopProfile>;
  /**
   * Deletes a shop and atomically clears `shopId` on linked service logs and
   * vehicle mods while preserving their denormalized `shopName`.
   */
  delete(id: string): Promise<void>;
}

export interface IVehicleModRepository {
  listByVehicle(vehicleId: string): Promise<VehicleMod[]>;
  listAll(): Promise<VehicleMod[]>;
  getById(id: string): Promise<VehicleMod | null>;
  create(input: VehicleModCreateInput): Promise<VehicleMod>;
  update(id: string, input: VehicleModUpdateInput): Promise<VehicleMod>;
  /** Deletes a mod and its attachments atomically. */
  delete(id: string): Promise<void>;
}

export interface IDataManagementRepository {
  exportBackup(): Promise<CarCareBackupV2>;
  /** Validates and atomically replaces all stored data with the backup contents (v1 or v2). */
  importBackup(backup: CarCareBackup): Promise<void>;
  /** Clears every table and restores DEFAULT_APP_SETTINGS. */
  clearAllData(): Promise<void>;
  /** Inserts a realistic demo vehicle with related records if the garage is empty. */
  seedSampleGarage(): Promise<void>;
}

export interface ICarCareRepositories {
  vehicles: IVehicleRepository;
  vehicleSpecs: IVehicleSpecRepository;
  maintenance: IMaintenanceRepository;
  serviceLogs: IServiceLogRepository;
  fuelLogs: IFuelLogRepository;
  renewals: IRenewalRepository;
  attachments: IAttachmentRepository;
  settings: ISettingsRepository;
  partsInventory: IPartInventoryRepository;
  shops: IShopRepository;
  vehicleMods: IVehicleModRepository;
  dataManagement: IDataManagementRepository;
}
