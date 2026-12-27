import Dexie, { type Table } from 'dexie';
import type {
  AppSettings,
  Attachment,
  FuelLog,
  MaintenanceItem,
  PartInventoryItem,
  Renewal,
  ServiceLog,
  ServiceLogItem,
  ShopProfile,
  Vehicle,
  VehicleMod,
  VehicleSpec,
} from '@/types/domain';

/**
 * Car Care — Dexie (IndexedDB) database
 *
 * Schema versioning lives here. Only repository implementation modules may
 * import this file; UI and domain code depend on repository interfaces.
 */

export const CAR_CARE_DB_NAME = 'car-care';
export const CAR_CARE_DB_VERSION = 2;

/**
 * Internal storage shape for attachments.
 *
 * Real browsers persist `Blob`s natively in IndexedDB, but lightweight test
 * environments (jsdom + fake-indexeddb) silently clone jsdom `Blob`s into empty
 * objects. To keep attachment bytes intact everywhere, repository writes also
 * persist `blobData` (the raw bytes) and reads transparently rebuild a `Blob`
 * when the stored `blob` did not survive structured cloning.
 */
export type StoredAttachment = Attachment & { blobData?: ArrayBuffer };

/** Rehydrates a stored attachment record into a contract `Attachment`. */
export function hydrateStoredAttachment(record: StoredAttachment): Attachment {
  const { blobData, ...metadata } = record;
  const storedBlob: unknown = metadata.blob;
  if (typeof Blob !== 'undefined' && storedBlob instanceof Blob) {
    return { ...metadata, blob: storedBlob };
  }
  if (blobData) {
    return { ...metadata, blob: new Blob([blobData], { type: metadata.mimeType }) };
  }
  return { ...metadata, blob: metadata.blob };
}

export class CarCareDatabase extends Dexie {
  vehicles!: Table<Vehicle, string>;
  vehicleSpecs!: Table<VehicleSpec, string>;
  maintenanceItems!: Table<MaintenanceItem, string>;
  serviceLogs!: Table<ServiceLog, string>;
  serviceLogItems!: Table<ServiceLogItem, string>;
  fuelLogs!: Table<FuelLog, string>;
  renewals!: Table<Renewal, string>;
  attachments!: Table<Attachment, string>;
  appSettings!: Table<AppSettings, string>;
  partsInventory!: Table<PartInventoryItem, string>;
  shops!: Table<ShopProfile, string>;
  vehicleMods!: Table<VehicleMod, string>;

  constructor(name: string = CAR_CARE_DB_NAME) {
    super(name);
    // Phase 1 schema — kept byte-for-byte so existing installations upgrade
    // cleanly without losing data.
    this.version(1).stores({
      vehicles: 'id, type, isArchived, updatedAt',
      vehicleSpecs: 'id, &vehicleId, updatedAt',
      maintenanceItems: 'id, vehicleId, category, isActive, [vehicleId+isActive]',
      serviceLogs: 'id, vehicleId, date, odometer, [vehicleId+date]',
      serviceLogItems: 'id, serviceLogId, vehicleId, maintenanceItemId',
      fuelLogs: 'id, vehicleId, date, odometer, [vehicleId+odometer]',
      renewals: 'id, vehicleId, type, expiryDate, [vehicleId+expiryDate]',
      attachments: 'id, entityId, vehicleId, [entityType+entityId]',
      appSettings: 'id',
    });

    // Phase 2A schema — additive: indexes shopId on service logs and adds the
    // parts inventory, shops, and vehicle mods tables.
    this.version(2).stores({
      vehicles: 'id, type, isArchived, updatedAt',
      vehicleSpecs: 'id, &vehicleId, updatedAt',
      maintenanceItems: 'id, vehicleId, category, isActive, [vehicleId+isActive]',
      serviceLogs: 'id, vehicleId, date, odometer, shopId, [vehicleId+date]',
      serviceLogItems: 'id, serviceLogId, vehicleId, maintenanceItemId',
      fuelLogs: 'id, vehicleId, date, odometer, [vehicleId+odometer]',
      renewals: 'id, vehicleId, type, expiryDate, [vehicleId+expiryDate]',
      attachments: 'id, entityId, vehicleId, [entityType+entityId]',
      appSettings: 'id',
      partsInventory: 'id, vehicleId, category, name, updatedAt',
      shops: 'id, name, isFavorite, updatedAt',
      vehicleMods: 'id, vehicleId, category, status, date, shopId, [vehicleId+status]',
    });

    // Transparently hydrate attachment blobs on every read path (repositories
    // and any direct low-level inspection alike). Dexie may invoke the hook
    // with `undefined` for missing keys, which must pass through untouched.
    this.attachments.hook('reading', (record) => {
      if (!record) return record;
      return hydrateStoredAttachment(record as unknown as StoredAttachment);
    });
  }
}

/** Creates a new database handle (optionally with a custom name for tests). */
export function createCarCareDb(name: string = CAR_CARE_DB_NAME): CarCareDatabase {
  return new CarCareDatabase(name);
}

let singletonDb: CarCareDatabase | null = null;

/** Returns the lazily-created process-wide default database handle. */
export function getCarCareDb(): CarCareDatabase {
  if (!singletonDb) {
    singletonDb = createCarCareDb();
  }
  return singletonDb;
}
