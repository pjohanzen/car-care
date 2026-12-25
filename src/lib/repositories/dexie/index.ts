import type { Table } from 'dexie';
import type {
  AppSettings,
  Attachment,
  AttachmentEntityType,
  BundledServiceVisitInput,
  CarCareBackupV1,
  FuelLog,
  MaintenanceItem,
  Renewal,
  SerializedAttachment,
  ServiceLog,
  ServiceLogItem,
  ServiceLogWithDetails,
} from '@/types/domain';
import { DEFAULT_APP_SETTINGS } from '@/types/domain';
import {
  appSettingsSchema,
  attachmentSchema,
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
import type {
  AttachmentCreateInput,
  FuelLogCreateInput,
  FuelLogUpdateInput,
  ICarCareRepositories,
  IAttachmentRepository,
  IDataManagementRepository,
  IFuelLogRepository,
  IMaintenanceRepository,
  IRenewalRepository,
  IServiceLogRepository,
  ISettingsRepository,
  IVehicleRepository,
  IVehicleSpecRepository,
  MaintenanceItemCreateInput,
  MaintenanceItemUpdateInput,
  RenewalCreateInput,
  RenewalUpdateInput,
  SettingsUpdateInput,
  VehicleCreateInput,
  VehicleSpecInput,
  VehicleUpdateInput,
} from '@/lib/repositories/interfaces';
import { getCarCareDb, type CarCareDatabase, type StoredAttachment } from '@/lib/db/dexie';
import {
  base64ToBlob,
  isoAfter,
  newId,
  nowIso,
  prepareAttachmentForStorage,
  readBlobBytes,
  roundMoney,
  serializeAttachment,
  stripUndefined,
} from './helpers';
import { notifyDataChanged } from './notifications';
import { buildSampleGarage } from './sample-garage';

/**
 * Car Care — Dexie repository implementations
 *
 * Every method validates with the shared Zod schemas, persists inside
 * IndexedDB, and publishes a data-change notification after a successful
 * commit. Multi-record mutations run in atomic Dexie `rw` transactions.
 */

// ---------------------------------------------------------------------------
// Shared utilities
// ---------------------------------------------------------------------------

function compareStrings(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

/** Generates an ID whose prefix sorts in insertion order within a parent. */
function orderedId(prefix: string, parentId: string, index: number): string {
  return `${prefix}_${parentId}_${String(index).padStart(4, '0')}_${newId('x').slice(2)}`;
}

function serializeForDb<T extends object>(value: T): T {
  return stripUndefined(value);
}

function deserializeSerializedAttachment(serialized: SerializedAttachment): Attachment {
  const { dataBase64, ...metadata } = serialized;
  const blob = base64ToBlob(dataBase64, serialized.mimeType);
  return attachmentSchema.parse({ ...metadata, blob });
}

// ---------------------------------------------------------------------------
// Vehicles
// ---------------------------------------------------------------------------

function createVehicleRepository(db: CarCareDatabase): IVehicleRepository {
  const repo: IVehicleRepository = {
    async list(options) {
      const all = await db.vehicles.toArray();
      const includeArchived = options?.includeArchived ?? false;
      return all
        .filter((vehicle) => includeArchived || !vehicle.isArchived)
        .sort(
          (a, b) =>
            compareStrings(b.createdAt, a.createdAt) ||
            compareStrings(b.id, a.id),
        );
    },

    async getById(id) {
      return (await db.vehicles.get(id)) ?? null;
    },

    async create(input: VehicleCreateInput) {
      const parsed = createVehicleInputSchema.parse(input);
      const now = nowIso();
      const vehicle = vehicleSchema.parse(
        serializeForDb({
          ...parsed,
          id: newId('veh'),
          isArchived: parsed.isArchived ?? false,
          createdAt: now,
          updatedAt: now,
        }),
      );
      await db.vehicles.add(vehicle);
      notifyDataChanged();
      return vehicle;
    },

    async update(id: string, input: VehicleUpdateInput) {
      const existing = await db.vehicles.get(id);
      if (!existing) throw new Error(`Vehicle not found: ${id}`);
      const updated = vehicleSchema.parse(
        serializeForDb({
          ...existing,
          ...stripUndefined(input),
          id: existing.id,
          createdAt: existing.createdAt,
          updatedAt: isoAfter(existing.updatedAt),
        }),
      );
      await db.vehicles.put(updated);
      notifyDataChanged();
      return updated;
    },

    async updateOdometer(id: string, odometer: number, updatedAt?: string) {
      const existing = await db.vehicles.get(id);
      if (!existing) throw new Error(`Vehicle not found: ${id}`);
      const timestamp = updatedAt ?? isoAfter(existing.updatedAt);
      const updated = vehicleSchema.parse({
        ...existing,
        currentOdometer: odometer,
        odometerUpdatedAt: timestamp,
        updatedAt: timestamp,
      });
      await db.vehicles.put(updated);
      notifyDataChanged();
      return updated;
    },

    async archive(id: string) {
      return repo.update(id, { isArchived: true });
    },

    async restore(id: string) {
      return repo.update(id, { isArchived: false });
    },

    async delete(id: string) {
      await db.transaction(
        'rw',
        [
          db.vehicles,
          db.vehicleSpecs,
          db.maintenanceItems,
          db.serviceLogs,
          db.serviceLogItems,
          db.fuelLogs,
          db.renewals,
          db.attachments,
        ],
        async () => {
          const logIds = (
            await db.serviceLogs.where('vehicleId').equals(id).toArray()
          ).map((log) => log.id);
          const renewalIds = (
            await db.renewals.where('vehicleId').equals(id).toArray()
          ).map((renewal) => renewal.id);

          await db.serviceLogItems.where('vehicleId').equals(id).delete();
          await db.serviceLogs.where('vehicleId').equals(id).delete();
          await db.fuelLogs.where('vehicleId').equals(id).delete();
          await db.renewals.where('vehicleId').equals(id).delete();
          await db.maintenanceItems.where('vehicleId').equals(id).delete();
          await db.vehicleSpecs.where('vehicleId').equals(id).delete();

          if (logIds.length > 0) {
            await db.attachments.where('entityId').anyOf(logIds).delete();
          }
          if (renewalIds.length > 0) {
            await db.attachments.where('entityId').anyOf(renewalIds).delete();
          }
          await db.attachments.where('vehicleId').equals(id).delete();

          await db.vehicles.delete(id);
        },
      );
      notifyDataChanged();
    },
  };
  return repo;
}

// ---------------------------------------------------------------------------
// Vehicle specs
// ---------------------------------------------------------------------------

function createVehicleSpecRepository(db: CarCareDatabase): IVehicleSpecRepository {
  return {
    async getByVehicleId(vehicleId: string) {
      const spec = await db.vehicleSpecs.where('vehicleId').equals(vehicleId).first();
      return spec ?? null;
    },

    async upsert(input: VehicleSpecInput) {
      const existing = await db.vehicleSpecs.where('vehicleId').equals(input.vehicleId).first();
      const spec = vehicleSpecSchema.parse(
        serializeForDb({
          ...input,
          id: existing?.id ?? input.id ?? newId('spec'),
          updatedAt: input.updatedAt ?? (existing ? isoAfter(existing.updatedAt) : nowIso()),
        }),
      );
      await db.vehicleSpecs.put(spec);
      notifyDataChanged();
      return spec;
    },

    async deleteByVehicleId(vehicleId: string) {
      await db.vehicleSpecs.where('vehicleId').equals(vehicleId).delete();
      notifyDataChanged();
    },
  };
}

// ---------------------------------------------------------------------------
// Maintenance items
// ---------------------------------------------------------------------------

function sortMaintenanceItems(a: MaintenanceItem, b: MaintenanceItem): number {
  return compareStrings(a.createdAt, b.createdAt) || compareStrings(a.id, b.id);
}

function createMaintenanceRepository(db: CarCareDatabase): IMaintenanceRepository {
  const buildItem = (input: MaintenanceItemCreateInput, now: string): MaintenanceItem => {
    const item = maintenanceItemSchema.parse(
      serializeForDb({
        ...input,
        id: newId('mnt'),
        createdAt: now,
        updatedAt: now,
      }),
    );
    return item;
  };

  return {
    async listByVehicle(vehicleId, options) {
      const items = await db.maintenanceItems.where('vehicleId').equals(vehicleId).toArray();
      const includeInactive = options?.includeInactive ?? false;
      return items
        .filter((item) => includeInactive || item.isActive)
        .sort(sortMaintenanceItems);
    },

    async listAll(options) {
      const items = await db.maintenanceItems.toArray();
      const includeInactive = options?.includeInactive ?? false;
      return items
        .filter((item) => includeInactive || item.isActive)
        .sort(sortMaintenanceItems);
    },

    async getById(id) {
      return (await db.maintenanceItems.get(id)) ?? null;
    },

    async create(input) {
      const item = buildItem(input, nowIso());
      await db.maintenanceItems.add(item);
      notifyDataChanged();
      return item;
    },

    async bulkCreate(inputs) {
      if (inputs.length === 0) return [];
      const now = nowIso();
      const items: MaintenanceItem[] = [];
      await db.transaction('rw', db.maintenanceItems, async () => {
        for (const input of inputs) {
          items.push(buildItem(input, now));
        }
        await db.maintenanceItems.bulkAdd(items);
      });
      notifyDataChanged();
      return items;
    },

    async update(id, input: MaintenanceItemUpdateInput) {
      const existing = await db.maintenanceItems.get(id);
      if (!existing) throw new Error(`Maintenance item not found: ${id}`);
      const updated = maintenanceItemSchema.parse(
        serializeForDb({
          ...existing,
          ...stripUndefined(input),
          id: existing.id,
          vehicleId: existing.vehicleId,
          createdAt: existing.createdAt,
          updatedAt: isoAfter(existing.updatedAt),
        }),
      );
      await db.maintenanceItems.put(updated);
      notifyDataChanged();
      return updated;
    },

    async delete(id) {
      await db.maintenanceItems.delete(id);
      notifyDataChanged();
    },

    async markDone(id, performed) {
      const existing = await db.maintenanceItems.get(id);
      if (!existing) throw new Error(`Maintenance item not found: ${id}`);
      const updated = maintenanceItemSchema.parse({
        ...existing,
        lastDoneDate: performed.date,
        lastDoneOdometer: performed.odometer,
        updatedAt: isoAfter(existing.updatedAt),
      });
      await db.maintenanceItems.put(updated);
      notifyDataChanged();
      return updated;
    },
  };
}

// ---------------------------------------------------------------------------
// Service logs (bundled visits)
// ---------------------------------------------------------------------------

function sortServiceLogs(a: ServiceLog, b: ServiceLog): number {
  return (
    compareStrings(b.date, a.date) ||
    b.odometer - a.odometer ||
    compareStrings(b.createdAt, a.createdAt) ||
    compareStrings(b.id, a.id)
  );
}

function sortServiceLogItems(a: ServiceLogItem, b: ServiceLogItem): number {
  return compareStrings(a.id, b.id);
}

function sortAttachments(a: Attachment, b: Attachment): number {
  return (
    compareStrings(a.createdAt, b.createdAt) ||
    compareStrings(a.fileName, b.fileName) ||
    compareStrings(a.id, b.id)
  );
}

function createServiceLogRepository(db: CarCareDatabase): IServiceLogRepository {
  const listByVehicle = async (vehicleId: string): Promise<ServiceLog[]> => {
    const logs = await db.serviceLogs.where('vehicleId').equals(vehicleId).toArray();
    return logs.sort(sortServiceLogs);
  };

  const listAll = async (): Promise<ServiceLog[]> => {
    const logs = await db.serviceLogs.toArray();
    return logs.sort(sortServiceLogs);
  };

  return {
    listByVehicle,

    async listWithDetailsByVehicle(vehicleId) {
      const logs = await listByVehicle(vehicleId);
      return loadDetails(db, logs);
    },

    listAll,

    async listAllWithDetails() {
      const logs = await listAll();
      return loadDetails(db, logs);
    },

    async getById(id) {
      return (await db.serviceLogs.get(id)) ?? null;
    },

    async getWithDetails(id) {
      const log = await db.serviceLogs.get(id);
      if (!log) return null;
      const [details] = await loadDetails(db, [log]);
      return details ?? null;
    },

    async saveBundledVisit(input: BundledServiceVisitInput) {
      const parsed = bundledServiceVisitInputSchema.parse(input);

      // Read new attachment bytes before opening the write transaction so no
      // non-Dexie async work happens inside it (keeps the transaction atomic).
      const preparedNewAttachmentBlobs = await Promise.all(
        (parsed.newAttachments ?? []).map(async (attachment) => ({
          attachment,
          blobData: await readBlobBytes(attachment.blob),
        })),
      );

      const saved = await db.transaction(
        'rw',
        [
          db.vehicles,
          db.maintenanceItems,
          db.serviceLogs,
          db.serviceLogItems,
          db.attachments,
        ],
        async (): Promise<ServiceLogWithDetails> => {
          let existingLog: ServiceLog | undefined;
          if (parsed.id) {
            existingLog = await db.serviceLogs.get(parsed.id);
            if (!existingLog) throw new Error(`Service log not found: ${parsed.id}`);
            if (existingLog.vehicleId !== parsed.vehicleId) {
              throw new Error('Cannot change the vehicle of an existing service log');
            }
          }
          const now = existingLog ? isoAfter(existingLog.updatedAt) : nowIso();

          const logId = existingLog?.id ?? newId('log');
          const totalPartsCost = roundMoney(
            parsed.items.reduce((sum, item) => sum + item.partsCost, 0),
          );
          const totalLaborCost = roundMoney(
            parsed.items.reduce((sum, item) => sum + item.laborCost, 0),
          );
          const totalCost = roundMoney(totalPartsCost + totalLaborCost);

          const log = serviceLogSchema.parse(
            serializeForDb({
              id: logId,
              vehicleId: parsed.vehicleId,
              date: parsed.date,
              odometer: parsed.odometer,
              title: parsed.title,
              isDiy: parsed.isDiy,
              shopName: parsed.shopName,
              totalPartsCost,
              totalLaborCost,
              totalCost,
              warrantyExpiryDate: parsed.warrantyExpiryDate,
              notes: parsed.notes,
              createdAt: existingLog?.createdAt ?? now,
              updatedAt: now,
            }),
          );

          // --- Line items (replace wholesale on edit) ---------------------
          if (existingLog) {
            await db.serviceLogItems.where('serviceLogId').equals(logId).delete();
          }

          const itemsToSave: ServiceLogItem[] = parsed.items.map((item, index) =>
            serviceLogItemSchema.parse(
              serializeForDb({
                id: item.id ?? orderedId('sli', logId, index),
                serviceLogId: logId,
                vehicleId: parsed.vehicleId,
                maintenanceItemId: item.maintenanceItemId,
                itemType: item.itemType,
                name: item.name,
                partsCost: item.partsCost,
                laborCost: item.laborCost,
                notes: item.notes,
              }),
            ),
          );

          const itemIds = new Set(itemsToSave.map((item) => item.id));
          if (itemIds.size !== itemsToSave.length) {
            throw new Error('Duplicate service line item IDs');
          }

          await db.serviceLogs.put(log);
          await db.serviceLogItems.bulkAdd(itemsToSave);

          // --- Attachments ------------------------------------------------
          if (existingLog && parsed.removeAttachmentIds && parsed.removeAttachmentIds.length > 0) {
            const removeIds = new Set(parsed.removeAttachmentIds);
            const existingAttachments = await db.attachments
              .where('[entityType+entityId]')
              .equals(['service_log', logId])
              .toArray();
            const idsToDelete = existingAttachments
              .filter((attachment) => removeIds.has(attachment.id))
              .map((attachment) => attachment.id);
            if (idsToDelete.length > 0) {
              await db.attachments.bulkDelete(idsToDelete);
            }
          }

          if (preparedNewAttachmentBlobs.length > 0) {
            const newAttachments: StoredAttachment[] = preparedNewAttachmentBlobs.map(
              ({ attachment, blobData }) => ({
                ...attachmentSchema.parse({
                  id: newId('att'),
                  entityType: 'service_log',
                  entityId: logId,
                  vehicleId: parsed.vehicleId,
                  fileName: attachment.fileName,
                  mimeType: attachment.mimeType,
                  size: attachment.size,
                  blob: attachment.blob,
                  createdAt: now,
                }),
                blobData,
              }),
            );
            await db.attachments.bulkAdd(newAttachments);
          }

          // --- Maintenance baselines -------------------------------------
          const referencedMaintenanceIds = Array.from(
            new Set(
              itemsToSave
                .map((item) => item.maintenanceItemId)
                .filter((value): value is string => value != null),
            ),
          );

          for (const maintenanceId of referencedMaintenanceIds) {
            const maintenanceItem = await db.maintenanceItems.get(maintenanceId);
            if (!maintenanceItem || maintenanceItem.vehicleId !== parsed.vehicleId) continue;

            const odometerQualifies =
              maintenanceItem.lastDoneOdometer == null ||
              parsed.odometer >= maintenanceItem.lastDoneOdometer;
            const dateQualifies =
              maintenanceItem.lastDoneDate == null ||
              parsed.date >= maintenanceItem.lastDoneDate;

            if (!odometerQualifies && !dateQualifies) continue;

            const updatedMaintenance = maintenanceItemSchema.parse({
              ...maintenanceItem,
              lastDoneOdometer: odometerQualifies
                ? parsed.odometer
                : maintenanceItem.lastDoneOdometer,
              lastDoneDate: dateQualifies
                ? parsed.date
                : maintenanceItem.lastDoneDate,
              updatedAt: isoAfter(maintenanceItem.updatedAt),
            });
            await db.maintenanceItems.put(updatedMaintenance);
          }

          // --- Advance vehicle odometer if the visit went further ---------
          const vehicle = await db.vehicles.get(parsed.vehicleId);
          if (vehicle && parsed.odometer > vehicle.currentOdometer) {
            const vehicleTimestamp = isoAfter(vehicle.updatedAt);
            const updatedVehicle = vehicleSchema.parse({
              ...vehicle,
              currentOdometer: parsed.odometer,
              odometerUpdatedAt: vehicleTimestamp,
              updatedAt: vehicleTimestamp,
            });
            await db.vehicles.put(updatedVehicle);
          }

          const finalAttachments = await db.attachments
            .where('[entityType+entityId]')
            .equals(['service_log', logId])
            .toArray();

          return {
            log,
            items: itemsToSave,
            attachments: finalAttachments.sort(sortAttachments),
          };
        },
      );

      notifyDataChanged();
      return saved;
    },

    async delete(id) {
      await db.transaction(
        'rw',
        [db.serviceLogs, db.serviceLogItems, db.attachments],
        async () => {
          await db.serviceLogItems.where('serviceLogId').equals(id).delete();
          await db.attachments
            .where('[entityType+entityId]')
            .equals(['service_log', id])
            .delete();
          await db.serviceLogs.delete(id);
        },
      );
      notifyDataChanged();
    },
  };
}

async function loadDetails(
  db: CarCareDatabase,
  logs: ServiceLog[],
): Promise<ServiceLogWithDetails[]> {
  if (logs.length === 0) return [];
  const logIds = logs.map((log) => log.id);
  const idSet = new Set(logIds);

  const [items, attachments] = await Promise.all([
    db.serviceLogItems.where('serviceLogId').anyOf(logIds).toArray(),
    db.attachments.where('entityId').anyOf(logIds).toArray(),
  ]);

  const itemsByLog = new Map<string, ServiceLogItem[]>();
  for (const item of items.sort(sortServiceLogItems)) {
    const bucket = itemsByLog.get(item.serviceLogId);
    if (bucket) bucket.push(item);
    else itemsByLog.set(item.serviceLogId, [item]);
  }

  const attachmentsByLog = new Map<string, Attachment[]>();
  for (const attachment of attachments.sort(sortAttachments)) {
    if (attachment.entityType !== 'service_log' || !idSet.has(attachment.entityId)) continue;
    const bucket = attachmentsByLog.get(attachment.entityId);
    if (bucket) bucket.push(attachment);
    else attachmentsByLog.set(attachment.entityId, [attachment]);
  }

  return logs.map((log) => ({
    log,
    items: itemsByLog.get(log.id) ?? [],
    attachments: attachmentsByLog.get(log.id) ?? [],
  }));
}

// ---------------------------------------------------------------------------
// Fuel logs
// ---------------------------------------------------------------------------

function sortFuelLogs(a: FuelLog, b: FuelLog): number {
  return (
    compareStrings(b.date, a.date) ||
    b.odometer - a.odometer ||
    compareStrings(b.createdAt, a.createdAt) ||
    compareStrings(b.id, a.id)
  );
}

function createFuelLogRepository(db: CarCareDatabase): IFuelLogRepository {
  return {
    async listByVehicle(vehicleId) {
      const logs = await db.fuelLogs.where('vehicleId').equals(vehicleId).toArray();
      return logs.sort(sortFuelLogs);
    },

    async listAll() {
      const logs = await db.fuelLogs.toArray();
      return logs.sort(sortFuelLogs);
    },

    async getById(id) {
      return (await db.fuelLogs.get(id)) ?? null;
    },

    async create(input: FuelLogCreateInput) {
      const now = nowIso();
      const log = fuelLogSchema.parse(
        serializeForDb({
          ...input,
          id: newId('fuel'),
          createdAt: now,
          updatedAt: now,
        }),
      );

      await db.transaction('rw', [db.fuelLogs, db.vehicles], async () => {
        await db.fuelLogs.add(log);

        const vehicle = await db.vehicles.get(log.vehicleId);
        if (vehicle && log.odometer > vehicle.currentOdometer) {
          const vehicleTimestamp = isoAfter(vehicle.updatedAt);
          const updatedVehicle = vehicleSchema.parse({
            ...vehicle,
            currentOdometer: log.odometer,
            odometerUpdatedAt: vehicleTimestamp,
            updatedAt: vehicleTimestamp,
          });
          await db.vehicles.put(updatedVehicle);
        }
      });

      notifyDataChanged();
      return log;
    },

    async update(id, input: FuelLogUpdateInput) {
      const existing = await db.fuelLogs.get(id);
      if (!existing) throw new Error(`Fuel log not found: ${id}`);
      const updated = fuelLogSchema.parse(
        serializeForDb({
          ...existing,
          ...stripUndefined(input),
          id: existing.id,
          vehicleId: existing.vehicleId,
          createdAt: existing.createdAt,
          updatedAt: isoAfter(existing.updatedAt),
        }),
      );
      await db.fuelLogs.put(updated);
      notifyDataChanged();
      return updated;
    },

    async delete(id) {
      await db.fuelLogs.delete(id);
      notifyDataChanged();
    },
  };
}

// ---------------------------------------------------------------------------
// Renewals
// ---------------------------------------------------------------------------

function sortRenewals(a: Renewal, b: Renewal): number {
  return (
    compareStrings(a.expiryDate, b.expiryDate) ||
    compareStrings(a.title, b.title) ||
    compareStrings(a.id, b.id)
  );
}

function createRenewalRepository(db: CarCareDatabase): IRenewalRepository {
  return {
    async listByVehicle(vehicleId) {
      const renewals = await db.renewals.where('vehicleId').equals(vehicleId).toArray();
      return renewals.sort(sortRenewals);
    },

    async listAll() {
      const renewals = await db.renewals.toArray();
      return renewals.sort(sortRenewals);
    },

    async getById(id) {
      return (await db.renewals.get(id)) ?? null;
    },

    async create(input: RenewalCreateInput) {
      const now = nowIso();
      const renewal = renewalSchema.parse(
        serializeForDb({
          ...input,
          id: newId('ren'),
          createdAt: now,
          updatedAt: now,
        }),
      );
      await db.renewals.add(renewal);
      notifyDataChanged();
      return renewal;
    },

    async update(id, input: RenewalUpdateInput) {
      const existing = await db.renewals.get(id);
      if (!existing) throw new Error(`Renewal not found: ${id}`);
      const updated = renewalSchema.parse(
        serializeForDb({
          ...existing,
          ...stripUndefined(input),
          id: existing.id,
          vehicleId: existing.vehicleId,
          createdAt: existing.createdAt,
          updatedAt: isoAfter(existing.updatedAt),
        }),
      );
      await db.renewals.put(updated);
      notifyDataChanged();
      return updated;
    },

    async delete(id) {
      await db.transaction('rw', [db.renewals, db.attachments], async () => {
        await db.attachments
          .where('[entityType+entityId]')
          .equals(['renewal', id])
          .delete();
        await db.renewals.delete(id);
      });
      notifyDataChanged();
    },
  };
}

// ---------------------------------------------------------------------------
// Attachments
// ---------------------------------------------------------------------------

function createAttachmentRepository(db: CarCareDatabase): IAttachmentRepository {
  return {
    async listByEntity(entityType: AttachmentEntityType, entityId: string) {
      const attachments = await db.attachments
        .where('[entityType+entityId]')
        .equals([entityType, entityId])
        .toArray();
      return attachments.sort(sortAttachments);
    },

    async listByVehicle(vehicleId: string) {
      const attachments = await db.attachments.where('vehicleId').equals(vehicleId).toArray();
      return attachments.sort(sortAttachments);
    },

    async listAll() {
      const attachments = await db.attachments.toArray();
      return attachments.sort(sortAttachments);
    },

    async getById(id: string) {
      return (await db.attachments.get(id)) ?? null;
    },

    async create(input: AttachmentCreateInput) {
      const attachment = attachmentSchema.parse({
        ...stripUndefined(input),
        id: input.id ?? newId('att'),
        createdAt: input.createdAt ?? nowIso(),
      });
      const stored = await prepareAttachmentForStorage(attachment);
      await db.attachments.add(stored);
      notifyDataChanged();
      return attachment;
    },

    async delete(id: string) {
      await db.attachments.delete(id);
      notifyDataChanged();
    },

    async deleteByEntity(entityType: AttachmentEntityType, entityId: string) {
      await db.attachments
        .where('[entityType+entityId]')
        .equals([entityType, entityId])
        .delete();
      notifyDataChanged();
    },

    async listSerialized() {
      const attachments = await db.attachments.toArray();
      const serialized = await Promise.all(
        attachments.sort(sortAttachments).map((attachment) => serializeAttachment(attachment)),
      );
      return serialized.map((item) => serializedAttachmentSchema.parse(item));
    },

    async replaceAllSerialized(attachments: SerializedAttachment[]) {
      // Validate and hydrate before touching the database so bad backup data
      // can never leave attachments partially replaced.
      const validated = attachments.map((attachment) =>
        serializedAttachmentSchema.parse(attachment),
      );
      const hydrated = validated.map((attachment) =>
        deserializeSerializedAttachment(attachment),
      );
      const stored = await Promise.all(
        hydrated.map((attachment) => prepareAttachmentForStorage(attachment)),
      );

      await db.transaction('rw', db.attachments, async () => {
        await db.attachments.clear();
        if (stored.length > 0) await db.attachments.bulkAdd(stored);
      });
      notifyDataChanged();
    },
  };
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

function createSettingsRepository(db: CarCareDatabase): ISettingsRepository {
  const getSettings = async (): Promise<AppSettings> => {
    const stored = await db.appSettings.get('default');
    if (!stored) return { ...DEFAULT_APP_SETTINGS };
    return appSettingsSchema.parse(stored);
  };

  return {
    get: getSettings,

    async update(input: SettingsUpdateInput) {
      const current = await getSettings();
      const updated = appSettingsSchema.parse(
        serializeForDb({
          ...current,
          ...stripUndefined(input),
          id: 'default',
          updatedAt: isoAfter(current.updatedAt),
        }),
      );
      await db.appSettings.put(updated);
      notifyDataChanged();
      return updated;
    },

    async reset() {
      const defaults: AppSettings = { ...DEFAULT_APP_SETTINGS };
      await db.appSettings.put(defaults);
      notifyDataChanged();
      return { ...defaults };
    },
  };
}

// ---------------------------------------------------------------------------
// Data management (backup / restore / clear / sample)
// ---------------------------------------------------------------------------

function createDataManagementRepository(db: CarCareDatabase): IDataManagementRepository {
  const allTables = (): Table[] => [
    db.appSettings,
    db.vehicles,
    db.vehicleSpecs,
    db.maintenanceItems,
    db.serviceLogs,
    db.serviceLogItems,
    db.fuelLogs,
    db.renewals,
    db.attachments,
  ];

  return {
    async exportBackup() {
      const snapshot = await db.transaction('r', allTables(), async () => {
        const [
          appSettingsRow,
          vehicles,
          vehicleSpecs,
          maintenanceItems,
          serviceLogs,
          serviceLogItems,
          fuelLogs,
          renewals,
          attachmentRows,
        ] = await Promise.all([
          db.appSettings.get('default'),
          db.vehicles.toArray(),
          db.vehicleSpecs.toArray(),
          db.maintenanceItems.toArray(),
          db.serviceLogs.toArray(),
          db.serviceLogItems.toArray(),
          db.fuelLogs.toArray(),
          db.renewals.toArray(),
          db.attachments.toArray(),
        ]);

        return {
          appSettings: appSettingsRow ?? { ...DEFAULT_APP_SETTINGS },
          vehicles,
          vehicleSpecs,
          maintenanceItems,
          serviceLogs,
          serviceLogItems,
          fuelLogs,
          renewals,
          attachmentRows,
        };
      });

      const attachments = await Promise.all(
        snapshot.attachmentRows.map((attachment) => serializeAttachment(attachment)),
      );

      const payload: CarCareBackupV1 = {
        schemaVersion: 1,
        exportedAt: nowIso(),
        data: {
          appSettings: snapshot.appSettings,
          vehicles: snapshot.vehicles,
          vehicleSpecs: snapshot.vehicleSpecs,
          maintenanceItems: snapshot.maintenanceItems,
          serviceLogs: snapshot.serviceLogs,
          serviceLogItems: snapshot.serviceLogItems,
          fuelLogs: snapshot.fuelLogs,
          renewals: snapshot.renewals,
          attachments,
        },
      };

      return carCareBackupV1Schema.parse(payload) as CarCareBackupV1;
    },

    async importBackup(backup: CarCareBackupV1) {
      // Validate everything, including base64 payloads and Blob hydration,
      // before clearing anything in IndexedDB.
      const parsed = carCareBackupV1Schema.parse(backup) as CarCareBackupV1;
      const hydratedAttachments = parsed.data.attachments.map((attachment) =>
        deserializeSerializedAttachment(attachment),
      );
      const storedAttachments = await Promise.all(
        hydratedAttachments.map((attachment) => prepareAttachmentForStorage(attachment)),
      );

      await db.transaction('rw', allTables(), async () => {
        for (const table of allTables()) {
          await table.clear();
        }

        await db.appSettings.put(parsed.data.appSettings);
        if (parsed.data.vehicles.length > 0) {
          await db.vehicles.bulkPut(parsed.data.vehicles);
        }
        if (parsed.data.vehicleSpecs.length > 0) {
          await db.vehicleSpecs.bulkPut(parsed.data.vehicleSpecs);
        }
        if (parsed.data.maintenanceItems.length > 0) {
          await db.maintenanceItems.bulkPut(parsed.data.maintenanceItems);
        }
        if (parsed.data.serviceLogs.length > 0) {
          await db.serviceLogs.bulkPut(parsed.data.serviceLogs);
        }
        if (parsed.data.serviceLogItems.length > 0) {
          await db.serviceLogItems.bulkPut(parsed.data.serviceLogItems);
        }
        if (parsed.data.fuelLogs.length > 0) {
          await db.fuelLogs.bulkPut(parsed.data.fuelLogs);
        }
        if (parsed.data.renewals.length > 0) {
          await db.renewals.bulkPut(parsed.data.renewals);
        }
        if (storedAttachments.length > 0) {
          await db.attachments.bulkPut(storedAttachments);
        }
      });

      notifyDataChanged();
    },

    async clearAllData() {
      await db.transaction('rw', allTables(), async () => {
        for (const table of allTables()) {
          await table.clear();
        }
        await db.appSettings.put({ ...DEFAULT_APP_SETTINGS });
      });
      notifyDataChanged();
    },

    async seedSampleGarage() {
      const inserted = await db.transaction(
        'rw',
        [
          db.vehicles,
          db.vehicleSpecs,
          db.maintenanceItems,
          db.serviceLogs,
          db.serviceLogItems,
          db.fuelLogs,
          db.renewals,
        ],
        async (): Promise<boolean> => {
          const vehicleCount = await db.vehicles.count();
          if (vehicleCount > 0) return false;

          const sample = buildSampleGarage(new Date());
          await db.vehicles.bulkPut(sample.vehicles);
          await db.vehicleSpecs.bulkPut(sample.vehicleSpecs);
          await db.maintenanceItems.bulkPut(sample.maintenanceItems);
          await db.serviceLogs.bulkPut(sample.serviceLogs);
          await db.serviceLogItems.bulkPut(sample.serviceLogItems);
          await db.fuelLogs.bulkPut(sample.fuelLogs);
          await db.renewals.bulkPut(sample.renewals);
          return true;
        },
      );

      if (inserted) notifyDataChanged();
    },
  };
}

// ---------------------------------------------------------------------------
// Repository factory
// ---------------------------------------------------------------------------

/**
 * Builds a complete `ICarCareRepositories` bundle for the given database
 * (defaults to the process-wide singleton database).
 */
export function createDexieRepositories(
  db: CarCareDatabase = getCarCareDb(),
): ICarCareRepositories {
  return {
    vehicles: createVehicleRepository(db),
    vehicleSpecs: createVehicleSpecRepository(db),
    maintenance: createMaintenanceRepository(db),
    serviceLogs: createServiceLogRepository(db),
    fuelLogs: createFuelLogRepository(db),
    renewals: createRenewalRepository(db),
    attachments: createAttachmentRepository(db),
    settings: createSettingsRepository(db),
    dataManagement: createDataManagementRepository(db),
  };
}
