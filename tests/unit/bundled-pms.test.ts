import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createCarCareDb, type CarCareDatabase } from '@/lib/db/dexie';
import { createDexieRepositories } from '@/lib/repositories';
import { resetDataChangedListeners } from '@/lib/repositories/dexie/notifications';
import type { ICarCareRepositories } from '@/lib/repositories/interfaces';
import { evaluateMaintenanceItem } from '@/lib/domain/reminder-engine';
import type {
  Attachment,
  BundledServiceVisitInput,
  MaintenanceItem,
  Vehicle,
} from '@/types/domain';

/**
 * End-to-end tests for the atomic "bundled PMS" flow:
 * one service visit saves the log, line items, attachments, maintenance
 * baselines, and vehicle odometer together — and edits/deletes cascade
 * cleanly.
 */

let dbCounter = 0;
let db: CarCareDatabase;
let repos: ICarCareRepositories;

const NOW = '2026-12-25T08:00:00.000Z';
const AS_OF = '2026-12-25';

function makeReceiptBlob(content = '%PDF-1.7 receipt-bytes'): Blob {
  return new Blob([content], { type: 'application/pdf' });
}

async function readBlobText(blob: Blob): Promise<string> {
  return await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(reader.error ?? new Error('read failed'));
    reader.readAsText(blob);
  });
}

async function createVehicle(
  overrides: Partial<Parameters<ICarCareRepositories['vehicles']['create']>[0]> = {},
): Promise<Vehicle> {
  return repos.vehicles.create({
    name: 'Daily Driver',
    make: 'Toyota',
    model: 'Corolla Altis',
    year: 2022,
    type: 'car',
    plateNumber: 'ABC 1234',
    distanceUnit: 'km',
    fuelUnit: 'L',
    currentOdometer: 10_000,
    odometerUpdatedAt: NOW,
    estimatedDailyUsage: 30,
    isArchived: false,
    ...overrides,
  });
}

beforeEach(() => {
  resetDataChangedListeners();
  dbCounter += 1;
  db = createCarCareDb(`car-care-bundled-pms-test-${dbCounter}`);
  repos = createDexieRepositories(db);
});

afterEach(async () => {
  resetDataChangedListeners();
  db.close();
  await db.delete();
});

describe('bundled PMS visit — single visit clears scheduled + ad-hoc work', () => {
  it('resets all 3 maintenance items, advances the odometer, and flips OVERDUE/DUE_SOON back to OK', async () => {
    const vehicle = await createVehicle({ currentOdometer: 10_000, estimatedDailyUsage: 30 });
    const settings = await repos.settings.get();

    // Three scheduled maintenance items: two OVERDUE (oil by distance+time,
    // air filter by time) and one DUE_SOON (brake pads by time).
    const oil = await repos.maintenance.create({
      vehicleId: vehicle.id,
      name: 'Engine oil & filter',
      category: 'fluid',
      intervalDistance: 5_000,
      intervalMonths: 6,
      lastDoneDate: '2026-01-01',
      lastDoneOdometer: 5_000,
      warningDistance: 500,
      warningDays: 14,
      isActive: true,
    });
    const airFilter = await repos.maintenance.create({
      vehicleId: vehicle.id,
      name: 'Air filter',
      category: 'filter',
      intervalDistance: 20_000,
      intervalMonths: 12,
      lastDoneDate: '2025-12-01',
      lastDoneOdometer: 3_000,
      warningDistance: 500,
      warningDays: 14,
      isActive: true,
    });
    const brakePads = await repos.maintenance.create({
      vehicleId: vehicle.id,
      name: 'Brake pads',
      category: 'brakes',
      intervalDistance: 30_000,
      intervalMonths: 24,
      lastDoneDate: '2025-01-01',
      lastDoneOdometer: 0,
      warningDistance: 500,
      warningDays: 14,
      isActive: true,
    });

    const itemsBefore: MaintenanceItem[] = [oil, airFilter, brakePads];
    const evaluationsBefore = itemsBefore.map((item) =>
      evaluateMaintenanceItem(item, vehicle, settings, AS_OF),
    );
    expect(evaluationsBefore.map((evaluation) => evaluation.status)).toEqual([
      'OVERDUE',
      'OVERDUE',
      'DUE_SOON',
    ]);

    const receiptBlob = makeReceiptBlob();
    const savedAt = Date.now();
    const saved = await repos.serviceLogs.saveBundledVisit({
      vehicleId: vehicle.id,
      date: '2026-12-20',
      odometer: 15_200,
      title: '15,000 km PMS + ad-hoc repairs',
      isDiy: false,
      shopName: 'Toyota Casa',
      warrantyExpiryDate: '2027-12-20',
      notes: 'One visit clearing three scheduled items plus two repairs',
      items: [
        {
          maintenanceItemId: oil.id,
          itemType: 'scheduled',
          name: 'Engine oil & filter',
          partsCost: 1_850,
          laborCost: 650,
        },
        {
          maintenanceItemId: airFilter.id,
          itemType: 'scheduled',
          name: 'Air filter',
          partsCost: 900,
          laborCost: 200,
        },
        {
          maintenanceItemId: brakePads.id,
          itemType: 'scheduled',
          name: 'Brake pads',
          partsCost: 4_200,
          laborCost: 1_200,
        },
        {
          itemType: 'repair',
          name: 'Wiper blade replacement',
          partsCost: 480,
          laborCost: 200,
          notes: 'Driver side',
        },
        {
          itemType: 'repair',
          name: 'Battery terminal cleaning',
          partsCost: 150,
          laborCost: 300,
        },
      ],
      newAttachments: [
        {
          fileName: 'pms-receipt.pdf',
          mimeType: 'application/pdf',
          size: receiptBlob.size,
          blob: receiptBlob,
        },
      ],
    });

    // --- Saved bundle -----------------------------------------------------
    expect(saved.log).toMatchObject({
      vehicleId: vehicle.id,
      date: '2026-12-20',
      odometer: 15_200,
      title: '15,000 km PMS + ad-hoc repairs',
      isDiy: false,
      shopName: 'Toyota Casa',
      warrantyExpiryDate: '2027-12-20',
      totalPartsCost: 7_580,
      totalLaborCost: 2_550,
      totalCost: 10_130,
    });
    expect(saved.items).toHaveLength(5);
    const scheduledItems = saved.items.filter((item) => item.itemType === 'scheduled');
    const repairItems = saved.items.filter((item) => item.itemType === 'repair');
    expect(scheduledItems).toHaveLength(3);
    expect(repairItems).toHaveLength(2);
    expect(scheduledItems.map((item) => item.maintenanceItemId).sort()).toEqual(
      [oil.id, airFilter.id, brakePads.id].sort(),
    );
    for (const repair of repairItems) {
      expect(repair.maintenanceItemId).toBeUndefined();
    }
    expect(repairItems.map((item) => item.name).sort()).toEqual([
      'Battery terminal cleaning',
      'Wiper blade replacement',
    ]);

    expect(saved.attachments).toHaveLength(1);
    const receipt = saved.attachments[0] as Attachment;
    expect(receipt).toMatchObject({
      entityType: 'service_log',
      entityId: saved.log.id,
      vehicleId: vehicle.id,
      fileName: 'pms-receipt.pdf',
      mimeType: 'application/pdf',
      size: receiptBlob.size,
    });
    expect(receipt.blob).toBeInstanceOf(Blob);
    expect(await readBlobText(receipt.blob)).toBe('%PDF-1.7 receipt-bytes');

    // --- Maintenance baselines reset to the visit -------------------------
    const refreshedVehicle = await repos.vehicles.getById(vehicle.id);
    expect(refreshedVehicle).not.toBeNull();
    const vehicleAfter = refreshedVehicle as Vehicle;
    expect(vehicleAfter.currentOdometer).toBe(15_200);
    expect(Date.parse(vehicleAfter.odometerUpdatedAt)).toBeGreaterThan(
      Date.parse(vehicle.odometerUpdatedAt),
    );
    expect(Date.parse(vehicleAfter.odometerUpdatedAt)).toBeGreaterThanOrEqual(savedAt);

    const refreshedItems: MaintenanceItem[] = [];
    for (const id of [oil.id, airFilter.id, brakePads.id]) {
      const refreshed = await repos.maintenance.getById(id);
      expect(refreshed).not.toBeNull();
      const item = refreshed as MaintenanceItem;
      expect(item.lastDoneDate).toBe('2026-12-20');
      expect(item.lastDoneOdometer).toBe(15_200);
      refreshedItems.push(item);
    }

    // Every item that was OVERDUE or DUE_SOON is now comfortably OK on both axes.
    const evaluationsAfter = refreshedItems.map((item) =>
      evaluateMaintenanceItem(item, vehicleAfter, settings, AS_OF),
    );
    expect(evaluationsAfter.map((evaluation) => evaluation.status)).toEqual(['OK', 'OK', 'OK']);
    expect(evaluationsAfter.map((evaluation) => evaluation.distanceStatus)).toEqual([
      'OK',
      'OK',
      'OK',
    ]);
    expect(evaluationsAfter.map((evaluation) => evaluation.timeStatus)).toEqual([
      'OK',
      'OK',
      'OK',
    ]);
    // Due odometers moved forward by each item's interval from 15,200.
    expect(evaluationsAfter[0]?.nextDueOdometer).toBe(20_200);
    expect(evaluationsAfter[1]?.nextDueOdometer).toBe(35_200);
    expect(evaluationsAfter[2]?.nextDueOdometer).toBe(45_200);

    // --- Read-back APIs return the complete bundle ------------------------
    const byVehicle = await repos.serviceLogs.listWithDetailsByVehicle(vehicle.id);
    expect(byVehicle).toHaveLength(1);
    expect(byVehicle[0]?.log.id).toBe(saved.log.id);
    expect(byVehicle[0]?.items).toHaveLength(5);
    expect(byVehicle[0]?.attachments).toHaveLength(1);
    expect(await db.serviceLogs.count()).toBe(1);
    expect(await db.serviceLogItems.count()).toBe(5);
    expect(await db.attachments.count()).toBe(1);
  });

  it('rejects an invalid bundled visit atomically (nothing saved, no baselines bumped)', async () => {
    const vehicle = await createVehicle({ currentOdometer: 10_000 });
    const oil = await repos.maintenance.create({
      vehicleId: vehicle.id,
      name: 'Engine oil & filter',
      category: 'fluid',
      intervalDistance: 5_000,
      intervalMonths: 6,
      lastDoneDate: '2026-01-01',
      lastDoneOdometer: 5_000,
      isActive: true,
    });
    const blob = makeReceiptBlob('should not persist');

    await expect(
      repos.serviceLogs.saveBundledVisit({
        vehicleId: vehicle.id,
        date: '2026-12-20',
        odometer: 15_200,
        title: 'Invalid visit',
        isDiy: false,
        items: [
          {
            maintenanceItemId: oil.id,
            itemType: 'scheduled',
            name: 'Engine oil & filter',
            partsCost: 1_000,
            laborCost: 500,
          },
          {
            itemType: 'repair',
            name: '   ', // invalid blank item name
            partsCost: 100,
            laborCost: 0,
          },
        ],
        newAttachments: [
          {
            fileName: 'receipt.pdf',
            mimeType: 'application/pdf',
            size: blob.size,
            blob,
          },
        ],
      }),
    ).rejects.toThrow();

    expect(await db.serviceLogs.count()).toBe(0);
    expect(await db.serviceLogItems.count()).toBe(0);
    expect(await db.attachments.count()).toBe(0);
    expect((await repos.maintenance.getById(oil.id))?.lastDoneOdometer).toBe(5_000);
    expect((await repos.maintenance.getById(oil.id))?.lastDoneDate).toBe('2026-01-01');
    expect((await repos.vehicles.getById(vehicle.id))?.currentOdometer).toBe(10_000);
  });
});

describe('bundled PMS visit — backdated historical visits never regress baselines', () => {
  it('does not lower vehicle odometer or regress newer maintenance baselines', async () => {
    const vehicle = await createVehicle({ currentOdometer: 15_000 });
    const oil = await repos.maintenance.create({
      vehicleId: vehicle.id,
      name: 'Engine oil & filter',
      category: 'fluid',
      intervalDistance: 5_000,
      intervalMonths: 6,
      lastDoneDate: '2026-10-01',
      lastDoneOdometer: 12_000,
      isActive: true,
    });

    // Backdated visit: both date and odometer are older than current baselines.
    const backdated = await repos.serviceLogs.saveBundledVisit({
      vehicleId: vehicle.id,
      date: '2026-06-01',
      odometer: 9_000,
      title: 'Backdated oil change',
      isDiy: true,
      items: [
        {
          maintenanceItemId: oil.id,
          itemType: 'scheduled',
          name: 'Engine oil & filter',
          partsCost: 1_500,
          laborCost: 0,
        },
      ],
    });
    expect(backdated.log.id).toBeTruthy();
    expect(await repos.serviceLogs.listByVehicle(vehicle.id)).toHaveLength(1);

    const oilAfterBackdated = await repos.maintenance.getById(oil.id);
    expect(oilAfterBackdated?.lastDoneDate).toBe('2026-10-01');
    expect(oilAfterBackdated?.lastDoneOdometer).toBe(12_000);
    expect((await repos.vehicles.getById(vehicle.id))?.currentOdometer).toBe(15_000);

    // Mixed visit: newer odometer (13,000) but older date (2026-05-01).
    // Only the odometer baseline advances; vehicle odometer still stays at 15,000.
    await repos.serviceLogs.saveBundledVisit({
      vehicleId: vehicle.id,
      date: '2026-05-01',
      odometer: 13_000,
      title: 'Mixed baseline visit',
      isDiy: true,
      items: [
        {
          maintenanceItemId: oil.id,
          itemType: 'scheduled',
          name: 'Engine oil & filter',
          partsCost: 100,
          laborCost: 0,
        },
      ],
    });
    const oilAfterMixed = await repos.maintenance.getById(oil.id);
    expect(oilAfterMixed?.lastDoneDate).toBe('2026-10-01');
    expect(oilAfterMixed?.lastDoneOdometer).toBe(13_000);
    const vehicleAfterMixed = await repos.vehicles.getById(vehicle.id);
    expect(vehicleAfterMixed?.currentOdometer).toBe(15_000);
    expect(vehicleAfterMixed?.odometerUpdatedAt).toBe(vehicle.odometerUpdatedAt);

    // Finally, a genuinely newer visit advances both baselines and the vehicle.
    await repos.serviceLogs.saveBundledVisit({
      vehicleId: vehicle.id,
      date: '2026-12-20',
      odometer: 16_000,
      title: 'Latest oil change',
      isDiy: false,
      items: [
        {
          maintenanceItemId: oil.id,
          itemType: 'scheduled',
          name: 'Engine oil & filter',
          partsCost: 1_600,
          laborCost: 400,
        },
      ],
    });
    const oilAfterNewest = await repos.maintenance.getById(oil.id);
    expect(oilAfterNewest?.lastDoneDate).toBe('2026-12-20');
    expect(oilAfterNewest?.lastDoneOdometer).toBe(16_000);
    expect((await repos.vehicles.getById(vehicle.id))?.currentOdometer).toBe(16_000);

    // All three visits were recorded as separate logs.
    expect(await repos.serviceLogs.listByVehicle(vehicle.id)).toHaveLength(3);
  });
});

describe('bundled PMS visit — editing', () => {
  it('replaces line items, removes specified attachments, adds new attachments, and keeps the rest intact', async () => {
    const vehicle = await createVehicle({ currentOdometer: 10_000 });
    const oil = await repos.maintenance.create({
      vehicleId: vehicle.id,
      name: 'Engine oil & filter',
      category: 'fluid',
      intervalDistance: 5_000,
      intervalMonths: 6,
      lastDoneDate: '2026-01-01',
      lastDoneOdometer: 5_000,
      isActive: true,
    });
    const brakePads = await repos.maintenance.create({
      vehicleId: vehicle.id,
      name: 'Brake pads',
      category: 'brakes',
      intervalDistance: 30_000,
      intervalMonths: 24,
      isActive: true,
    });

    const receiptBlob = makeReceiptBlob('old receipt');
    const inspectionBlob = new Blob(['fake-png-bytes'], { type: 'image/png' });

    const initialInput: BundledServiceVisitInput = {
      vehicleId: vehicle.id,
      date: '2026-12-20',
      odometer: 15_200,
      title: 'Original visit',
      isDiy: false,
      shopName: 'Toyota Casa',
      items: [
        {
          maintenanceItemId: oil.id,
          itemType: 'scheduled',
          name: 'Engine oil & filter',
          partsCost: 1_850,
          laborCost: 650,
        },
        {
          itemType: 'repair',
          name: 'Wiper blade refill',
          partsCost: 480,
          laborCost: 0,
        },
      ],
      newAttachments: [
        {
          fileName: 'receipt.pdf',
          mimeType: 'application/pdf',
          size: receiptBlob.size,
          blob: receiptBlob,
        },
        {
          fileName: 'inspection.png',
          mimeType: 'image/png',
          size: inspectionBlob.size,
          blob: inspectionBlob,
        },
      ],
    };

    const first = await repos.serviceLogs.saveBundledVisit(initialInput);
    expect(first.items).toHaveLength(2);
    expect(first.attachments).toHaveLength(2);

    const receipt = first.attachments.find((a) => a.fileName === 'receipt.pdf') as Attachment;
    const inspection = first.attachments.find((a) => a.fileName === 'inspection.png') as Attachment;
    expect(receipt).toBeTruthy();
    expect(inspection).toBeTruthy();

    const warrantyBlob = makeReceiptBlob('warranty certificate');
    const edited = await repos.serviceLogs.saveBundledVisit({
      id: first.log.id,
      vehicleId: vehicle.id,
      date: '2026-12-21',
      odometer: 16_000,
      title: 'Edited visit',
      isDiy: false,
      shopName: 'Toyota Casa North',
      notes: 'Corrected line items',
      items: [
        {
          itemType: 'repair',
          name: 'Battery replacement',
          partsCost: 5_500,
          laborCost: 250,
        },
        {
          maintenanceItemId: brakePads.id,
          itemType: 'scheduled',
          name: 'Brake pads',
          partsCost: 3_000,
          laborCost: 500,
        },
      ],
      removeAttachmentIds: [receipt.id],
      newAttachments: [
        {
          fileName: 'warranty-certificate.pdf',
          mimeType: 'application/pdf',
          size: warrantyBlob.size,
          blob: warrantyBlob,
        },
      ],
    });

    // --- Log updated in place, totals recomputed --------------------------
    expect(edited.log.id).toBe(first.log.id);
    expect(edited.log.createdAt).toBe(first.log.createdAt);
    expect(edited.log.title).toBe('Edited visit');
    expect(edited.log.shopName).toBe('Toyota Casa North');
    expect(edited.log.date).toBe('2026-12-21');
    expect(edited.log.odometer).toBe(16_000);
    expect(edited.log.totalPartsCost).toBe(8_500);
    expect(edited.log.totalLaborCost).toBe(750);
    expect(edited.log.totalCost).toBe(9_250);
    expect(await repos.serviceLogs.listAll()).toHaveLength(1);

    // --- Line items replaced wholesale ------------------------------------
    expect(edited.items).toHaveLength(2);
    expect(edited.items.map((item) => item.name).sort()).toEqual([
      'Battery replacement',
      'Brake pads',
    ]);
    const storedItems = await db.serviceLogItems
      .where('serviceLogId')
      .equals(first.log.id)
      .toArray();
    expect(storedItems).toHaveLength(2);
    expect(storedItems.map((item) => item.name)).not.toContain('Wiper blade refill');
    expect(storedItems.find((item) => item.name === 'Battery replacement')?.maintenanceItemId).toBeUndefined();
    expect(storedItems.find((item) => item.name === 'Brake pads')?.maintenanceItemId).toBe(
      brakePads.id,
    );

    // --- Attachments: receipt removed, inspection kept, new one added ----
    expect(edited.attachments).toHaveLength(2);
    expect(edited.attachments.map((a) => a.id)).not.toContain(receipt.id);
    expect(edited.attachments.map((a) => a.id)).toContain(inspection.id);
    expect(edited.attachments.map((a) => a.fileName).sort()).toEqual([
      'inspection.png',
      'warranty-certificate.pdf',
    ]);
    expect(await repos.attachments.getById(receipt.id)).toBeNull();
    const keptAttachment = await repos.attachments.getById(inspection.id);
    expect(keptAttachment).not.toBeNull();
    expect(await readBlobText((keptAttachment as Attachment).blob)).toBe('fake-png-bytes');
    const added = edited.attachments.find(
      (a) => a.fileName === 'warranty-certificate.pdf',
    ) as Attachment;
    expect(await readBlobText(added.blob)).toBe('warranty certificate');
    expect(await db.attachments.count()).toBe(2);

    // --- Baselines & odometer ---------------------------------------------
    // Newly referenced brake pads baseline is set from the edited visit.
    const updatedBrakes = await repos.maintenance.getById(brakePads.id);
    expect(updatedBrakes?.lastDoneDate).toBe('2026-12-21');
    expect(updatedBrakes?.lastDoneOdometer).toBe(16_000);
    // Oil baseline from the original visit remains (edits don't erase history).
    const oilAfterEdit = await repos.maintenance.getById(oil.id);
    expect(oilAfterEdit?.lastDoneDate).toBe('2026-12-20');
    expect(oilAfterEdit?.lastDoneOdometer).toBe(15_200);
    // Vehicle odometer advances with the edited visit.
    expect((await repos.vehicles.getById(vehicle.id))?.currentOdometer).toBe(16_000);

    // --- Read-back returns the edited bundle ------------------------------
    const details = await repos.serviceLogs.getWithDetails(first.log.id);
    expect(details?.items).toHaveLength(2);
    expect(details?.attachments.map((a) => a.fileName).sort()).toEqual([
      'inspection.png',
      'warranty-certificate.pdf',
    ]);
  });

  it('does not remove attachments that belong to another entity even if their IDs are passed', async () => {
    const vehicle = await createVehicle();
    const visit = await repos.serviceLogs.saveBundledVisit({
      vehicleId: vehicle.id,
      date: '2026-12-20',
      odometer: 10_500,
      title: 'Visit with attachment',
      isDiy: true,
      items: [{ itemType: 'repair', name: 'Fix', partsCost: 100, laborCost: 0 }],
      newAttachments: [
        { fileName: 'visit.pdf', mimeType: 'application/pdf', size: 3, blob: makeReceiptBlob('abc') },
      ],
    });
    const foreign = await repos.attachments.create({
      entityType: 'renewal',
      entityId: 'ren_other',
      vehicleId: vehicle.id,
      fileName: 'policy.pdf',
      mimeType: 'application/pdf',
      size: 3,
      blob: makeReceiptBlob('xyz'),
    });

    const edited = await repos.serviceLogs.saveBundledVisit({
      id: visit.log.id,
      vehicleId: vehicle.id,
      date: '2026-12-20',
      odometer: 10_500,
      title: 'Visit edited',
      isDiy: true,
      items: [{ itemType: 'repair', name: 'Fix', partsCost: 100, laborCost: 0 }],
      removeAttachmentIds: [foreign.id],
    });

    expect(edited.attachments.map((a) => a.fileName)).toEqual(['visit.pdf']);
    expect(await repos.attachments.getById(foreign.id)).not.toBeNull();
  });
});

describe('bundled PMS visit — deleting', () => {
  it('cascades line items and attachments for the deleted log only', async () => {
    const vehicle = await createVehicle({ currentOdometer: 10_000 });
    const oil = await repos.maintenance.create({
      vehicleId: vehicle.id,
      name: 'Engine oil & filter',
      category: 'fluid',
      intervalDistance: 5_000,
      intervalMonths: 6,
      lastDoneDate: '2026-01-01',
      lastDoneOdometer: 5_000,
      isActive: true,
    });

    const firstBlob = makeReceiptBlob('first receipt');
    const secondBlob = makeReceiptBlob('second receipt');
    const first = await repos.serviceLogs.saveBundledVisit({
      vehicleId: vehicle.id,
      date: '2026-12-20',
      odometer: 15_200,
      title: 'First visit (to delete)',
      isDiy: false,
      shopName: 'Toyota Casa',
      items: [
        {
          maintenanceItemId: oil.id,
          itemType: 'scheduled',
          name: 'Engine oil & filter',
          partsCost: 1_850,
          laborCost: 650,
        },
        {
          itemType: 'repair',
          name: 'Wiper blade replacement',
          partsCost: 480,
          laborCost: 200,
        },
      ],
      newAttachments: [
        { fileName: 'first-a.pdf', mimeType: 'application/pdf', size: firstBlob.size, blob: firstBlob },
        { fileName: 'first-b.pdf', mimeType: 'application/pdf', size: firstBlob.size, blob: firstBlob },
      ],
    });
    const second = await repos.serviceLogs.saveBundledVisit({
      vehicleId: vehicle.id,
      date: '2026-12-22',
      odometer: 15_600,
      title: 'Second visit (must survive)',
      isDiy: true,
      items: [{ itemType: 'repair', name: 'Cabin filter', partsCost: 800, laborCost: 0 }],
      newAttachments: [
        { fileName: 'second.pdf', mimeType: 'application/pdf', size: secondBlob.size, blob: secondBlob },
      ],
    });

    expect(first.attachments).toHaveLength(2);
    expect(second.attachments).toHaveLength(1);
    const firstAttachmentIds = first.attachments.map((a) => a.id);
    const secondAttachmentId = second.attachments[0]!.id;

    expect(await db.serviceLogs.count()).toBe(2);
    expect(await db.serviceLogItems.count()).toBe(3);
    expect(await db.attachments.count()).toBe(3);

    await repos.serviceLogs.delete(first.log.id);

    // Deleted log and everything scoped to it are gone.
    expect(await repos.serviceLogs.getById(first.log.id)).toBeNull();
    expect(await repos.serviceLogs.getWithDetails(first.log.id)).toBeNull();
    expect(await db.serviceLogItems.where('serviceLogId').equals(first.log.id).count()).toBe(0);
    expect(await db.serviceLogItems.count()).toBe(1);
    expect(await db.attachments.where('entityId').equals(first.log.id).count()).toBe(0);
    for (const id of firstAttachmentIds) {
      expect(await repos.attachments.getById(id)).toBeNull();
    }
    expect(await db.attachments.count()).toBe(1);

    // The other visit and its bundle are untouched.
    const surviving = await repos.serviceLogs.getWithDetails(second.log.id);
    expect(surviving).not.toBeNull();
    expect(surviving?.log).toEqual(second.log);
    expect(surviving?.items).toHaveLength(1);
    expect(surviving?.items[0]?.name).toBe('Cabin filter');
    expect(surviving?.attachments).toHaveLength(1);
    expect(surviving?.attachments[0]?.id).toBe(secondAttachmentId);
    expect(await readBlobText(surviving!.attachments[0]!.blob)).toBe('second receipt');

    // The vehicle and its maintenance record still exist; deletion does not
    // touch the vehicle odometer or maintenance baselines.
    expect(await repos.vehicles.getById(vehicle.id)).not.toBeNull();
    expect((await repos.vehicles.getById(vehicle.id))?.currentOdometer).toBe(15_600);
    const oilAfterDelete = await repos.maintenance.getById(oil.id);
    expect(oilAfterDelete?.lastDoneDate).toBe('2026-12-20');
    expect(oilAfterDelete?.lastDoneOdometer).toBe(15_200);

    // Deleting the remaining visit leaves no orphaned items or attachments.
    await repos.serviceLogs.delete(second.log.id);
    expect(await db.serviceLogs.count()).toBe(0);
    expect(await db.serviceLogItems.count()).toBe(0);
    expect(await db.attachments.count()).toBe(0);
  });
});
