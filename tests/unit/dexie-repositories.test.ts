import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createCarCareDb, type CarCareDatabase } from '@/lib/db/dexie';
import { createDexieRepositories, subscribeDataChanged } from '@/lib/repositories';
import { resetDataChangedListeners } from '@/lib/repositories/dexie/notifications';
import type {
  FuelLogCreateInput,
  ICarCareRepositories,
  RenewalCreateInput,
  VehicleCreateInput,
} from '@/lib/repositories/interfaces';
import { carCareBackupV1Schema } from '@/lib/validation/schemas';
import { evaluateVehicleMaintenance, evaluateRenewals } from '@/lib/domain/reminder-engine';
import {
  DEFAULT_APP_SETTINGS,
  type Attachment,
  type BundledServiceVisitInput,
  type CarCareBackupV1,
  type Vehicle,
} from '@/types/domain';

let dbCounter = 0;
let db: CarCareDatabase;
let repos: ICarCareRepositories;

const NOW = '2026-12-25T08:00:00.000Z';

function vehicleInput(overrides: Partial<VehicleCreateInput> = {}): VehicleCreateInput {
  return {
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
    ...overrides,
  };
}

function fuelInput(
  vehicleId: string,
  overrides: Partial<FuelLogCreateInput> = {},
): FuelLogCreateInput {
  return {
    vehicleId,
    date: '2026-12-01',
    odometer: 10_500,
    volume: 25,
    pricePerUnit: 62,
    totalCost: 1_550,
    isFullTank: true,
    station: 'Shell',
    ...overrides,
  };
}

function renewalInput(
  vehicleId: string,
  overrides: Partial<RenewalCreateInput> = {},
): RenewalCreateInput {
  return {
    vehicleId,
    type: 'registration',
    title: 'LTO Registration',
    provider: 'LTO',
    policyOrRefNumber: 'OR-2026-001',
    expiryDate: '2027-05-07',
    cost: 2_300,
    warningDays: 30,
    ...overrides,
  };
}

function visitInput(
  vehicleId: string,
  overrides: Partial<BundledServiceVisitInput> = {},
): BundledServiceVisitInput {
  return {
    vehicleId,
    date: '2026-12-20',
    odometer: 10_800,
    title: 'Bundle service visit',
    isDiy: false,
    shopName: 'Toyota Casa',
    items: [
      {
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
    ...overrides,
  };
}

function makeBlob(content: string, type = 'text/plain'): Blob {
  return new Blob([content], { type });
}

async function readBlobText(blob: Blob): Promise<string> {
  return await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(reader.error ?? new Error('read failed'));
    reader.readAsText(blob);
  });
}

beforeEach(() => {
  resetDataChangedListeners();
  dbCounter += 1;
  db = createCarCareDb(`car-care-test-${dbCounter}`);
  repos = createDexieRepositories(db);
});

afterEach(async () => {
  resetDataChangedListeners();
  db.close();
  await db.delete();
});

async function createVehicle(overrides: Partial<VehicleCreateInput> = {}): Promise<Vehicle> {
  return repos.vehicles.create(vehicleInput(overrides));
}

describe('fresh database', () => {
  it('starts empty with no auto-seeded sample data', async () => {
    expect(await repos.vehicles.list({ includeArchived: true })).toEqual([]);
    expect(await repos.maintenance.listAll({ includeInactive: true })).toEqual([]);
    expect(await repos.serviceLogs.listAll()).toEqual([]);
    expect(await repos.fuelLogs.listAll()).toEqual([]);
    expect(await repos.renewals.listAll()).toEqual([]);
    expect(await repos.attachments.listAll()).toEqual([]);
    expect(await repos.settings.get()).toEqual(DEFAULT_APP_SETTINGS);
  });
});

describe('vehicle repository', () => {
  it('creates, reads, updates, archives, restores, and lists newest first', async () => {
    const first = await createVehicle({ name: 'First Car' });
    const second = await createVehicle({ name: 'Second Car', type: 'motorcycle' });

    expect(first.id).toBeTruthy();
    expect(first.isArchived).toBe(false);
    expect(await repos.vehicles.getById(first.id)).toEqual(first);
    expect(await repos.vehicles.getById('missing')).toBeNull();

    const list = await repos.vehicles.list();
    expect(list.map((vehicle) => vehicle.id)).toEqual([second.id, first.id]);

    const updated = await repos.vehicles.update(first.id, { name: 'Renamed Car', color: 'Blue' });
    expect(updated.name).toBe('Renamed Car');
    expect(updated.color).toBe('Blue');
    expect(updated.createdAt).toBe(first.createdAt);
    expect(updated.id).toBe(first.id);

    await repos.vehicles.archive(first.id);
    expect((await repos.vehicles.getById(first.id))?.isArchived).toBe(true);
    expect((await repos.vehicles.list()).map((v) => v.id)).toEqual([second.id]);
    expect((await repos.vehicles.list({ includeArchived: true })).map((v) => v.id)).toEqual([
      second.id,
      first.id,
    ]);

    await repos.vehicles.restore(first.id);
    expect((await repos.vehicles.getById(first.id))?.isArchived).toBe(false);
    expect((await repos.vehicles.list()).map((v) => v.id)).toEqual([second.id, first.id]);
  });

  it('rejects invalid input and updates for unknown vehicles', async () => {
    await expect(
      repos.vehicles.create(vehicleInput({ year: 1800 })),
    ).rejects.toThrow();
    await expect(
      repos.vehicles.create(vehicleInput({ currentOdometer: -1 })),
    ).rejects.toThrow();
    await expect(
      repos.vehicles.update('missing-id', { name: 'Nope' }),
    ).rejects.toThrow(/not found/i);
    expect(await repos.vehicles.list({ includeArchived: true })).toEqual([]);
  });

  it('updates the odometer and odometerUpdatedAt together, rejecting negatives', async () => {
    const vehicle = await createVehicle();
    const updated = await repos.vehicles.updateOdometer(
      vehicle.id,
      12_345,
      '2026-12-26T09:00:00.000Z',
    );
    expect(updated.currentOdometer).toBe(12_345);
    expect(updated.odometerUpdatedAt).toBe('2026-12-26T09:00:00.000Z');
    expect(updated.updatedAt).toBe('2026-12-26T09:00:00.000Z');

    const autoTimestamp = await repos.vehicles.updateOdometer(vehicle.id, 12_400);
    expect(autoTimestamp.currentOdometer).toBe(12_400);
    expect(autoTimestamp.odometerUpdatedAt).not.toBe(vehicle.odometerUpdatedAt);

    await expect(repos.vehicles.updateOdometer(vehicle.id, -5)).rejects.toThrow();
    await expect(repos.vehicles.updateOdometer('missing', 100)).rejects.toThrow(/not found/i);
    expect((await repos.vehicles.getById(vehicle.id))?.currentOdometer).toBe(12_400);
  });
});

describe('vehicle specs repository', () => {
  it('creates on first upsert and replaces on subsequent upserts while keeping one row', async () => {
    const vehicle = await createVehicle();
    const created = await repos.vehicleSpecs.upsert({
      vehicleId: vehicle.id,
      oilViscosity: '0W-20',
      oilCapacity: '3.9 L',
      customFields: [{ id: 'cf_1', label: 'Battery', value: 'NS40' }],
    });
    expect(created.id).toBeTruthy();
    expect(created.vehicleId).toBe(vehicle.id);
    expect(created.oilViscosity).toBe('0W-20');
    expect(created.customFields).toEqual([{ id: 'cf_1', label: 'Battery', value: 'NS40' }]);

    const replaced = await repos.vehicleSpecs.upsert({
      vehicleId: vehicle.id,
      oilViscosity: '5W-30',
      customFields: [],
    });
    expect(replaced.id).toBe(created.id);
    expect(replaced.oilViscosity).toBe('5W-30');
    expect(replaced.oilCapacity).toBeUndefined();
    expect(replaced.customFields).toEqual([]);
    expect(await db.vehicleSpecs.count()).toBe(1);
    expect(await repos.vehicleSpecs.getByVehicleId(vehicle.id)).toEqual(replaced);

    await repos.vehicleSpecs.deleteByVehicleId(vehicle.id);
    expect(await repos.vehicleSpecs.getByVehicleId(vehicle.id)).toBeNull();
  });
});

describe('maintenance repository', () => {
  it('creates, bulk-creates, lists (active/all), updates, and marks items done', async () => {
    const vehicle = await createVehicle();
    const oil = await repos.maintenance.create({
      vehicleId: vehicle.id,
      name: 'Engine oil & filter',
      category: 'fluid',
      intervalDistance: 5_000,
      intervalMonths: 6,
      lastDoneDate: '2026-10-01',
      lastDoneOdometer: 8_000,
      warningDistance: 500,
      warningDays: 14,
      isActive: true,
    });
    expect(oil.id).toBeTruthy();

    const bulk = await repos.maintenance.bulkCreate([
      {
        vehicleId: vehicle.id,
        name: 'Air filter',
        category: 'filter',
        intervalDistance: 20_000,
        intervalMonths: 12,
        isActive: true,
      },
      {
        vehicleId: vehicle.id,
        name: 'Retired item',
        category: 'other',
        isActive: false,
      },
    ]);
    expect(bulk).toHaveLength(2);

    const active = await repos.maintenance.listByVehicle(vehicle.id);
    expect(active.map((item) => item.name).sort()).toEqual(['Air filter', 'Engine oil & filter']);
    const all = await repos.maintenance.listByVehicle(vehicle.id, { includeInactive: true });
    expect(all).toHaveLength(3);
    expect(await repos.maintenance.listAll()).toHaveLength(2);
    expect(await repos.maintenance.listAll({ includeInactive: true })).toHaveLength(3);
    expect(await repos.maintenance.getById('missing')).toBeNull();

    const updated = await repos.maintenance.update(oil.id, {
      name: 'Engine oil & filter (full synthetic)',
      isActive: false,
    });
    expect(updated.name).toBe('Engine oil & filter (full synthetic)');
    expect(updated.isActive).toBe(false);
    expect((await repos.maintenance.listByVehicle(vehicle.id)).map((i) => i.name)).toEqual([
      'Air filter',
    ]);

    const marked = await repos.maintenance.markDone(oil.id, {
      date: '2026-12-20',
      odometer: 10_500,
    });
    expect(marked.lastDoneDate).toBe('2026-12-20');
    expect(marked.lastDoneOdometer).toBe(10_500);
    expect(marked.updatedAt).not.toBe(updated.updatedAt);

    await expect(
      repos.maintenance.markDone(oil.id, { date: 'not-a-date', odometer: 1 }),
    ).rejects.toThrow();
    await expect(repos.maintenance.markDone('missing', { date: '2026-12-20', odometer: 1 })).rejects.toThrow(
      /not found/i,
    );

    await repos.maintenance.delete(oil.id);
    expect(await repos.maintenance.getById(oil.id)).toBeNull();
  });

  it('bulkCreate rolls back atomically when one item is invalid', async () => {
    const vehicle = await createVehicle();
    await expect(
      repos.maintenance.bulkCreate([
        {
          vehicleId: vehicle.id,
          name: 'Valid item',
          category: 'fluid',
          intervalDistance: 5_000,
          isActive: true,
        },
        {
          vehicleId: vehicle.id,
          name: '',
          category: 'fluid',
          isActive: true,
        },
      ]),
    ).rejects.toThrow();
    expect(await repos.maintenance.listAll({ includeInactive: true })).toEqual([]);
  });
});

describe('service log repository — saveBundledVisit', () => {
  it('atomically saves log, line items, attachment, maintenance baselines, and vehicle odometer', async () => {
    const vehicle = await createVehicle({ currentOdometer: 10_000 });
    const maintenance = await repos.maintenance.create({
      vehicleId: vehicle.id,
      name: 'Engine oil & filter',
      category: 'fluid',
      intervalDistance: 5_000,
      intervalMonths: 6,
      lastDoneDate: '2026-10-01',
      lastDoneOdometer: 8_000,
      isActive: true,
    });
    const listener = vi.fn();
    subscribeDataChanged(listener);

    const receipt = makeBlob('receipt-bytes', 'application/pdf');
    const saved = await repos.serviceLogs.saveBundledVisit({
      vehicleId: vehicle.id,
      date: '2026-12-20',
      odometer: 10_800,
      title: '10,000 km PMS + wiper fix',
      isDiy: false,
      shopName: 'Toyota Casa',
      warrantyExpiryDate: '2027-12-20',
      notes: 'All good',
      items: [
        {
          maintenanceItemId: maintenance.id,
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
          notes: 'Driver side',
        },
      ],
      newAttachments: [
        {
          fileName: 'receipt.pdf',
          mimeType: 'application/pdf',
          size: receipt.size,
          blob: receipt,
        },
      ],
    });

    expect(listener).toHaveBeenCalledTimes(1);
    expect(saved.log).toMatchObject({
      vehicleId: vehicle.id,
      date: '2026-12-20',
      odometer: 10_800,
      title: '10,000 km PMS + wiper fix',
      isDiy: false,
      shopName: 'Toyota Casa',
      warrantyExpiryDate: '2027-12-20',
      totalPartsCost: 2_330,
      totalLaborCost: 850,
      totalCost: 3_180,
    });
    expect(saved.items).toHaveLength(2);
    expect(saved.items[0]).toMatchObject({
      serviceLogId: saved.log.id,
      vehicleId: vehicle.id,
      maintenanceItemId: maintenance.id,
      itemType: 'scheduled',
      name: 'Engine oil & filter',
      partsCost: 1_850,
      laborCost: 650,
    });
    expect(saved.items[1]).toMatchObject({
      itemType: 'repair',
      name: 'Wiper blade replacement',
      partsCost: 480,
      laborCost: 200,
      notes: 'Driver side',
    });
    expect(saved.items[0]?.maintenanceItemId).toBe(maintenance.id);
    expect(saved.items[1]?.maintenanceItemId).toBeUndefined();

    expect(saved.attachments).toHaveLength(1);
    const attachment = saved.attachments[0] as Attachment;
    expect(attachment).toMatchObject({
      entityType: 'service_log',
      entityId: saved.log.id,
      vehicleId: vehicle.id,
      fileName: 'receipt.pdf',
      mimeType: 'application/pdf',
      size: receipt.size,
    });
    expect(attachment.blob).toBeInstanceOf(Blob);
    expect(await readBlobText(attachment.blob)).toBe('receipt-bytes');

    // Maintenance baseline advanced to the visit.
    const updatedMaintenance = await repos.maintenance.getById(maintenance.id);
    expect(updatedMaintenance?.lastDoneDate).toBe('2026-12-20');
    expect(updatedMaintenance?.lastDoneOdometer).toBe(10_800);

    // Vehicle odometer advanced.
    const updatedVehicle = await repos.vehicles.getById(vehicle.id);
    expect(updatedVehicle?.currentOdometer).toBe(10_800);

    // Read-back APIs return the same bundled details.
    expect(await repos.serviceLogs.getById(saved.log.id)).toEqual(saved.log);
    expect(await repos.serviceLogs.listByVehicle(vehicle.id)).toEqual([saved.log]);
    expect(await repos.serviceLogs.listAll()).toEqual([saved.log]);
    const details = await repos.serviceLogs.getWithDetails(saved.log.id);
    expect(details?.log).toEqual(saved.log);
    expect(details?.items.map((item) => item.name).sort()).toEqual([
      'Engine oil & filter',
      'Wiper blade replacement',
    ]);
    expect(details?.attachments).toHaveLength(1);
    expect(await repos.serviceLogs.getWithDetails('missing')).toBeNull();
    const byVehicleDetails = await repos.serviceLogs.listWithDetailsByVehicle(vehicle.id);
    expect(byVehicleDetails).toHaveLength(1);
    expect(byVehicleDetails[0]?.attachments).toHaveLength(1);
    expect(await repos.serviceLogs.listAllWithDetails()).toHaveLength(1);
  });

  it('rejects invalid bundled input without writing anything', async () => {
    const vehicle = await createVehicle();
    const listener = vi.fn();
    subscribeDataChanged(listener);

    await expect(
      repos.serviceLogs.saveBundledVisit(visitInput(vehicle.id, { items: [] })),
    ).rejects.toThrow();
    await expect(
      repos.serviceLogs.saveBundledVisit(
        visitInput(vehicle.id, {
          items: [{ itemType: 'repair', name: 'Brakes', partsCost: -1, laborCost: 0 }],
        }),
      ),
    ).rejects.toThrow();
    expect(listener).not.toHaveBeenCalled();
    expect(await repos.serviceLogs.listAll()).toEqual([]);
    expect((await repos.vehicles.getById(vehicle.id))?.currentOdometer).toBe(10_000);
  });

  it('does not regress maintenance baselines or vehicle odometer for older visits', async () => {
    const vehicle = await createVehicle({ currentOdometer: 15_000 });
    const maintenance = await repos.maintenance.create({
      vehicleId: vehicle.id,
      name: 'Brake pads',
      category: 'brakes',
      intervalDistance: 30_000,
      intervalMonths: 24,
      lastDoneDate: '2026-10-01',
      lastDoneOdometer: 12_000,
      isActive: true,
    });

    await repos.serviceLogs.saveBundledVisit({
      vehicleId: vehicle.id,
      date: '2026-06-01',
      odometer: 9_000,
      title: 'Older backfilled visit',
      isDiy: true,
      items: [
        {
          maintenanceItemId: maintenance.id,
          itemType: 'scheduled',
          name: 'Brake pads',
          partsCost: 0,
          laborCost: 0,
        },
      ],
    });

    const itemAfter = await repos.maintenance.getById(maintenance.id);
    expect(itemAfter?.lastDoneDate).toBe('2026-10-01');
    expect(itemAfter?.lastDoneOdometer).toBe(12_000);
    expect((await repos.vehicles.getById(vehicle.id))?.currentOdometer).toBe(15_000);

    // Per-axis comparison: newer odometer but older date only advances odometer.
    await repos.serviceLogs.saveBundledVisit({
      vehicleId: vehicle.id,
      date: '2026-05-01',
      odometer: 13_000,
      title: 'Mixed baseline visit',
      isDiy: true,
      items: [
        {
          maintenanceItemId: maintenance.id,
          itemType: 'scheduled',
          name: 'Brake pads',
          partsCost: 100,
          laborCost: 0,
        },
      ],
    });
    const itemAfterMixed = await repos.maintenance.getById(maintenance.id);
    expect(itemAfterMixed?.lastDoneDate).toBe('2026-10-01');
    expect(itemAfterMixed?.lastDoneOdometer).toBe(13_000);
    expect((await repos.vehicles.getById(vehicle.id))?.currentOdometer).toBe(15_000);
  });

  it('sets an unset maintenance baseline regardless of visit values', async () => {
    const vehicle = await createVehicle({ currentOdometer: 5_000 });
    const maintenance = await repos.maintenance.create({
      vehicleId: vehicle.id,
      name: 'Cabin filter',
      category: 'filter',
      intervalMonths: 12,
      isActive: true,
    });
    await repos.serviceLogs.saveBundledVisit({
      vehicleId: vehicle.id,
      date: '2025-01-15',
      odometer: 3_000,
      title: 'Cabin filter replacement',
      isDiy: true,
      items: [
        {
          maintenanceItemId: maintenance.id,
          itemType: 'scheduled',
          name: 'Cabin filter',
          partsCost: 800,
          laborCost: 0,
        },
      ],
    });
    const updated = await repos.maintenance.getById(maintenance.id);
    expect(updated?.lastDoneDate).toBe('2025-01-15');
    expect(updated?.lastDoneOdometer).toBe(3_000);
    // Vehicle odometer at 5,000 is higher, so it stays.
    expect((await repos.vehicles.getById(vehicle.id))?.currentOdometer).toBe(5_000);
  });

  it('updates a bundled visit: replaces line items, removes requested attachments, adds new ones, recomputes totals', async () => {
    const vehicle = await createVehicle();
    const first = await repos.serviceLogs.saveBundledVisit({
      ...visitInput(vehicle.id, { odometer: 10_500 }),
      newAttachments: [
        {
          fileName: 'keep.txt',
          mimeType: 'text/plain',
          size: 4,
          blob: makeBlob('keep'),
        },
        {
          fileName: 'remove.txt',
          mimeType: 'text/plain',
          size: 6,
          blob: makeBlob('remove'),
        },
      ],
    });
    expect(first.attachments).toHaveLength(2);
    const keep = first.attachments.find((a) => a.fileName === 'keep.txt') as Attachment;
    const remove = first.attachments.find((a) => a.fileName === 'remove.txt') as Attachment;

    const updated = await repos.serviceLogs.saveBundledVisit({
      id: first.log.id,
      vehicleId: vehicle.id,
      date: '2026-12-21',
      odometer: 10_900,
      title: 'Edited visit',
      isDiy: true,
      items: [
        {
          itemType: 'repair',
          name: 'Battery replacement',
          partsCost: 5_500,
          laborCost: 250,
        },
      ],
      newAttachments: [
        {
          fileName: 'new-receipt.txt',
          mimeType: 'text/plain',
          size: 3,
          blob: makeBlob('new'),
        },
      ],
      removeAttachmentIds: [remove.id],
    });

    expect(updated.log.id).toBe(first.log.id);
    expect(updated.log.createdAt).toBe(first.log.createdAt);
    expect(updated.log.title).toBe('Edited visit');
    expect(updated.log.isDiy).toBe(true);
    expect(updated.log.totalPartsCost).toBe(5_500);
    expect(updated.log.totalLaborCost).toBe(250);
    expect(updated.log.totalCost).toBe(5_750);
    expect(updated.items).toHaveLength(1);
    expect(updated.items[0]?.name).toBe('Battery replacement');

    const allItems = await db.serviceLogItems.where('serviceLogId').equals(first.log.id).toArray();
    expect(allItems).toHaveLength(1);

    expect(updated.attachments.map((a) => a.id)).not.toContain(remove.id);
    expect(updated.attachments.map((a) => a.id)).toContain(keep.id);
    expect(updated.attachments.map((a) => a.fileName).sort()).toEqual(['keep.txt', 'new-receipt.txt']);
    expect(await repos.attachments.getById(remove.id)).toBeNull();
    expect(await repos.attachments.getById(keep.id)).not.toBeNull();

    // Only one log exists after the update.
    expect(await repos.serviceLogs.listAll()).toHaveLength(1);
    expect((await repos.vehicles.getById(vehicle.id))?.currentOdometer).toBe(10_900);
  });

  it('does not remove attachments owned by other entities if their IDs are passed', async () => {
    const vehicle = await createVehicle();
    const saved = await repos.serviceLogs.saveBundledVisit(visitInput(vehicle.id));
    const foreign = await repos.attachments.create({
      entityType: 'renewal',
      entityId: 'ren_other',
      vehicleId: vehicle.id,
      fileName: 'foreign.txt',
      mimeType: 'text/plain',
      size: 3,
      blob: makeBlob('abc'),
    });

    await repos.serviceLogs.saveBundledVisit({
      id: saved.log.id,
      vehicleId: vehicle.id,
      date: '2026-12-22',
      odometer: 10_900,
      title: 'Updated visit',
      isDiy: false,
      items: [{ itemType: 'repair', name: 'Fix', partsCost: 100, laborCost: 50 }],
      removeAttachmentIds: [foreign.id],
    });

    expect(await repos.attachments.getById(foreign.id)).not.toBeNull();
  });

  it('rejects updating a nonexistent visit id without partial writes', async () => {
    const vehicle = await createVehicle();
    await expect(
      repos.serviceLogs.saveBundledVisit(visitInput(vehicle.id, { id: 'log_missing' })),
    ).rejects.toThrow(/not found/i);
    expect(await repos.serviceLogs.listAll()).toEqual([]);
    expect(await db.serviceLogItems.count()).toBe(0);
    expect(await db.attachments.count()).toBe(0);
  });

  it('rolls back the whole visit if a line item id collides with another visit', async () => {
    const vehicle = await createVehicle();
    const other = await repos.serviceLogs.saveBundledVisit({
      vehicleId: vehicle.id,
      date: '2026-11-01',
      odometer: 10_100,
      title: 'Other visit',
      isDiy: false,
      items: [{ id: 'sli_fixed', itemType: 'repair', name: 'Other work', partsCost: 100, laborCost: 0 }],
    });
    expect(other.items[0]?.id).toBe('sli_fixed');

    const logCountBefore = await db.serviceLogs.count();
    const itemCountBefore = await db.serviceLogItems.count();

    await expect(
      repos.serviceLogs.saveBundledVisit({
        vehicleId: vehicle.id,
        date: '2026-12-20',
        odometer: 10_800,
        title: 'Colliding visit',
        isDiy: false,
        items: [{ id: 'sli_fixed', itemType: 'repair', name: 'Collision', partsCost: 100, laborCost: 0 }],
        newAttachments: [
          {
            fileName: 'receipt.txt',
            mimeType: 'text/plain',
            size: 3,
            blob: makeBlob('abc'),
          },
        ],
      }),
    ).rejects.toThrow();

    expect(await db.serviceLogs.count()).toBe(logCountBefore);
    expect(await db.serviceLogItems.count()).toBe(itemCountBefore);
    expect(await db.attachments.count()).toBe(0);
    expect((await repos.vehicles.getById(vehicle.id))?.currentOdometer).toBe(10_100);
  });

  it('deletes a visit with its line items and attachments', async () => {
    const vehicle = await createVehicle();
    const saved = await repos.serviceLogs.saveBundledVisit({
      ...visitInput(vehicle.id),
      newAttachments: [
        { fileName: 'a.txt', mimeType: 'text/plain', size: 3, blob: makeBlob('abc') },
      ],
    });
    await repos.serviceLogs.delete(saved.log.id);
    expect(await repos.serviceLogs.getById(saved.log.id)).toBeNull();
    expect(await db.serviceLogItems.where('serviceLogId').equals(saved.log.id).count()).toBe(0);
    expect(await db.attachments.count()).toBe(0);
  });
});

describe('fuel log repository', () => {
  it('creates a log and advances the vehicle odometer only when the log odometer is higher', async () => {
    const vehicle = await createVehicle({ currentOdometer: 10_000 });

    const first = await repos.fuelLogs.create(fuelInput(vehicle.id, { odometer: 10_500 }));
    expect(first.id).toBeTruthy();
    expect(first.totalCost).toBe(1_550);
    expect((await repos.vehicles.getById(vehicle.id))?.currentOdometer).toBe(10_500);

    // Lower odometer does not regress the vehicle.
    await repos.fuelLogs.create(fuelInput(vehicle.id, { odometer: 10_200, date: '2026-11-20' }));
    expect((await repos.vehicles.getById(vehicle.id))?.currentOdometer).toBe(10_500);

    const list = await repos.fuelLogs.listByVehicle(vehicle.id);
    expect(list.map((log) => log.odometer)).toEqual([10_500, 10_200]);
    expect(await repos.fuelLogs.listAll()).toHaveLength(2);
    expect(await repos.fuelLogs.getById(first.id)).toEqual(first);
    expect(await repos.fuelLogs.getById('missing')).toBeNull();
  });

  it('validates input and supports update/delete', async () => {
    const vehicle = await createVehicle({ currentOdometer: 10_000 });
    await expect(
      repos.fuelLogs.create(fuelInput(vehicle.id, { volume: 0 })),
    ).rejects.toThrow();
    await expect(
      repos.fuelLogs.create(fuelInput(vehicle.id, { totalCost: -1 })),
    ).rejects.toThrow();
    expect(await repos.fuelLogs.listAll()).toEqual([]);
    expect((await repos.vehicles.getById(vehicle.id))?.currentOdometer).toBe(10_000);

    const log = await repos.fuelLogs.create(fuelInput(vehicle.id));
    const updated = await repos.fuelLogs.update(log.id, {
      volume: 30,
      totalCost: 1_860,
      notes: 'Corrected',
    });
    expect(updated.id).toBe(log.id);
    expect(updated.volume).toBe(30);
    expect(updated.notes).toBe('Corrected');
    expect(updated.createdAt).toBe(log.createdAt);

    await repos.fuelLogs.delete(log.id);
    expect(await repos.fuelLogs.getById(log.id)).toBeNull();
    await expect(repos.fuelLogs.update('missing', { volume: 1 })).rejects.toThrow(/not found/i);
  });

  it('persists even if the referenced vehicle does not exist', async () => {
    const log = await repos.fuelLogs.create(fuelInput('veh_missing'));
    expect(log.vehicleId).toBe('veh_missing');
    expect(await repos.fuelLogs.getById(log.id)).toEqual(log);
  });
});

describe('renewal repository', () => {
  it('creates, lists, updates, and deletes renewals with their attachments', async () => {
    const vehicle = await createVehicle();
    const renewal = await repos.renewals.create(renewalInput(vehicle.id));
    expect(renewal.id).toBeTruthy();

    const second = await repos.renewals.create(
      renewalInput(vehicle.id, {
        type: 'insurance_comprehensive',
        title: 'Comprehensive Insurance',
        expiryDate: '2027-01-15',
        cost: 24_500,
      }),
    );

    const byVehicle = await repos.renewals.listByVehicle(vehicle.id);
    expect(byVehicle.map((r) => r.id)).toEqual([second.id, renewal.id]); // soonest expiry first
    expect(await repos.renewals.listAll()).toHaveLength(2);
    expect(await repos.renewals.getById(renewal.id)).toEqual(renewal);
    expect(await repos.renewals.getById('missing')).toBeNull();

    const updated = await repos.renewals.update(renewal.id, {
      expiryDate: '2027-06-01',
      cost: 2_500,
    });
    expect(updated.expiryDate).toBe('2027-06-01');
    expect(updated.cost).toBe(2_500);
    expect(updated.vehicleId).toBe(vehicle.id);

    const attachment = await repos.attachments.create({
      entityType: 'renewal',
      entityId: renewal.id,
      vehicleId: vehicle.id,
      fileName: 'or.pdf',
      mimeType: 'application/pdf',
      size: 3,
      blob: makeBlob('abc'),
    });
    const otherAttachment = await repos.attachments.create({
      entityType: 'renewal',
      entityId: second.id,
      vehicleId: vehicle.id,
      fileName: 'policy.pdf',
      mimeType: 'application/pdf',
      size: 3,
      blob: makeBlob('xyz'),
    });

    await repos.renewals.delete(renewal.id);
    expect(await repos.renewals.getById(renewal.id)).toBeNull();
    expect(await repos.attachments.getById(attachment.id)).toBeNull();
    expect(await repos.attachments.getById(otherAttachment.id)).not.toBeNull();

    await expect(repos.renewals.update('missing', { title: 'No' })).rejects.toThrow(/not found/i);
  });
});

describe('attachment repository', () => {
  it('creates, filters, serializes, and replaces attachments including binary data', async () => {
    const vehicle = await createVehicle();
    const bytes = new Uint8Array([0, 1, 2, 253, 254, 255, 65, 66]);
    const blob = new Blob([bytes], { type: 'application/octet-stream' });
    const created = await repos.attachments.create({
      entityType: 'service_log',
      entityId: 'log_1',
      vehicleId: vehicle.id,
      fileName: 'scan.bin',
      mimeType: 'application/octet-stream',
      size: bytes.length,
      blob,
    });
    expect(created.id).toBeTruthy();
    expect(created.createdAt).toBeTruthy();

    await repos.attachments.create({
      entityType: 'renewal',
      entityId: 'ren_1',
      vehicleId: vehicle.id,
      fileName: 'policy.txt',
      mimeType: 'text/plain',
      size: 3,
      blob: makeBlob('abc'),
    });
    const otherVehicle = await createVehicle({ name: 'Other car' });
    await repos.attachments.create({
      entityType: 'renewal',
      entityId: 'ren_2',
      vehicleId: otherVehicle.id,
      fileName: 'other.txt',
      mimeType: 'text/plain',
      size: 3,
      blob: makeBlob('def'),
    });

    expect(await repos.attachments.listByEntity('service_log', 'log_1')).toHaveLength(1);
    expect(await repos.attachments.listByEntity('renewal', 'ren_1')).toHaveLength(1);
    expect(await repos.attachments.listByEntity('service_log', 'missing')).toEqual([]);
    expect(await repos.attachments.listByVehicle(vehicle.id)).toHaveLength(2);
    expect(await repos.attachments.listAll()).toHaveLength(3);
    expect(await repos.attachments.getById(created.id)).toEqual(created);
    expect(await repos.attachments.getById('missing')).toBeNull();

    const serialized = await repos.attachments.listSerialized();
    expect(serialized).toHaveLength(3);
    const serializedBinary = serialized.find((item) => item.id === created.id);
    expect(serializedBinary?.dataBase64).toBeTypeOf('string');
    expect(serializedBinary?.dataBase64.length).toBeGreaterThan(0);
    expect(JSON.parse(JSON.stringify(serialized))).toHaveLength(3);

    // Round-trip through replaceAllSerialized.
    await repos.attachments.replaceAllSerialized(serialized);
    const reloaded = await repos.attachments.getById(created.id);
    expect(reloaded?.blob).toBeInstanceOf(Blob);
    expect(reloaded?.blob.size).toBe(bytes.length);
    expect(reloaded?.blob.type).toBe('application/octet-stream');
    const reloadedBytes = new Uint8Array(await reloaded!.blob.arrayBuffer());
    expect(Array.from(reloadedBytes)).toEqual(Array.from(bytes));

    // Invalid serialized payloads reject before modifying existing data.
    await expect(
      repos.attachments.replaceAllSerialized([
        { ...(serializedBinary as NonNullable<typeof serializedBinary>), dataBase64: '***bad***' },
      ]),
    ).rejects.toThrow();
    expect(await repos.attachments.listAll()).toHaveLength(3);

    await repos.attachments.delete(created.id);
    expect(await repos.attachments.getById(created.id)).toBeNull();
    await repos.attachments.deleteByEntity('renewal', 'ren_1');
    expect(await repos.attachments.listByEntity('renewal', 'ren_1')).toEqual([]);
  });
});

describe('vehicle cascade delete', () => {
  it('removes the vehicle and every related record in one transaction', async () => {
    const vehicle = await createVehicle({ currentOdometer: 10_000 });
    const otherVehicle = await createVehicle({ name: 'Keep me' });

    const maintenance = await repos.maintenance.create({
      vehicleId: vehicle.id,
      name: 'Engine oil & filter',
      category: 'fluid',
      intervalDistance: 5_000,
      intervalMonths: 6,
      isActive: true,
    });
    await repos.vehicleSpecs.upsert({ vehicleId: vehicle.id, oilViscosity: '0W-20', customFields: [] });
    const visit = await repos.serviceLogs.saveBundledVisit({
      ...visitInput(vehicle.id),
      items: [
        {
          maintenanceItemId: maintenance.id,
          itemType: 'scheduled',
          name: 'Engine oil & filter',
          partsCost: 1_000,
          laborCost: 500,
        },
      ],
      newAttachments: [
        { fileName: 'receipt.txt', mimeType: 'text/plain', size: 3, blob: makeBlob('abc') },
      ],
    });
    await repos.fuelLogs.create(fuelInput(vehicle.id, { odometer: 10_300 }));
    const renewal = await repos.renewals.create(renewalInput(vehicle.id));
    await repos.attachments.create({
      entityType: 'renewal',
      entityId: renewal.id,
      vehicleId: vehicle.id,
      fileName: 'or.txt',
      mimeType: 'text/plain',
      size: 3,
      blob: makeBlob('or!'),
    });

    // Unrelated data on the other vehicle must survive.
    const otherMaintenance = await repos.maintenance.create({
      vehicleId: otherVehicle.id,
      name: 'Other oil',
      category: 'fluid',
      isActive: true,
    });
    await repos.fuelLogs.create(fuelInput(otherVehicle.id, { odometer: 500 }));
    await repos.serviceLogs.saveBundledVisit(visitInput(otherVehicle.id, { odometer: 400 }));

    expect(await db.serviceLogs.get(visit.log.id)).toBeTruthy();

    await repos.vehicles.delete(vehicle.id);

    expect(await repos.vehicles.getById(vehicle.id)).toBeNull();
    expect(await repos.vehicleSpecs.getByVehicleId(vehicle.id)).toBeNull();
    expect(await repos.maintenance.getById(maintenance.id)).toBeNull();
    expect(await repos.serviceLogs.getById(visit.log.id)).toBeNull();
    expect(await db.serviceLogItems.where('vehicleId').equals(vehicle.id).count()).toBe(0);
    expect(await db.attachments.where('vehicleId').equals(vehicle.id).count()).toBe(0);
    expect(await db.fuelLogs.where('vehicleId').equals(vehicle.id).count()).toBe(0);
    expect(await db.renewals.where('vehicleId').equals(vehicle.id).count()).toBe(0);

    // Other vehicle untouched.
    expect(await repos.vehicles.getById(otherVehicle.id)).not.toBeNull();
    expect(await repos.maintenance.getById(otherMaintenance.id)).not.toBeNull();
    expect(await repos.fuelLogs.listByVehicle(otherVehicle.id)).toHaveLength(1);
    expect(await repos.serviceLogs.listByVehicle(otherVehicle.id)).toHaveLength(1);
  });
});

describe('settings repository', () => {
  it('returns defaults, applies partial updates, validates, and resets', async () => {
    expect(await repos.settings.get()).toEqual(DEFAULT_APP_SETTINGS);

    const updated = await repos.settings.update({
      currencyCode: 'USD',
      currencySymbol: '$',
      defaultWarningDistance: 300,
      useOdometerProjection: true,
    });
    expect(updated).toMatchObject({
      id: 'default',
      currencyCode: 'USD',
      currencySymbol: '$',
      defaultWarningDistance: 300,
      useOdometerProjection: true,
      defaultWarningDays: DEFAULT_APP_SETTINGS.defaultWarningDays,
      defaultRenewalWarningDays: DEFAULT_APP_SETTINGS.defaultRenewalWarningDays,
    });
    expect(await repos.settings.get()).toEqual(updated);

    await expect(repos.settings.update({ defaultWarningDays: -1 })).rejects.toThrow();
    expect((await repos.settings.get()).defaultWarningDays).toBe(
      DEFAULT_APP_SETTINGS.defaultWarningDays,
    );

    const reset = await repos.settings.reset();
    expect(reset).toEqual(DEFAULT_APP_SETTINGS);
    expect(await repos.settings.get()).toEqual(DEFAULT_APP_SETTINGS);
  });
});

describe('data management — sample garage, clear, backup round-trip', () => {
  it('seedSampleGarage inserts two realistic vehicles and is a no-op when vehicles exist', async () => {
    const listener = vi.fn();
    subscribeDataChanged(listener);

    await repos.dataManagement.seedSampleGarage();
    expect(listener).toHaveBeenCalledTimes(1);

    const vehicles = await repos.vehicles.list({ includeArchived: true });
    expect(vehicles).toHaveLength(2);
    const vios = vehicles.find((v) => v.name === 'Toyota Vios 1.3 XLE');
    const click = vehicles.find((v) => v.name === 'Honda Click 160');
    expect(vios).toMatchObject({
      type: 'car',
      plateNumber: 'NGA 4825',
      distanceUnit: 'km',
      fuelUnit: 'L',
      currentOdometer: 24_650,
      estimatedDailyUsage: 35,
    });
    expect(click).toMatchObject({
      type: 'motorcycle',
      plateNumber: '712 KBA',
      distanceUnit: 'km',
      fuelUnit: 'L',
      currentOdometer: 8_450,
      estimatedDailyUsage: 18,
    });

    // Quick Specs exist for both.
    expect(await repos.vehicleSpecs.getByVehicleId(vios!.id)).not.toBeNull();
    expect(await repos.vehicleSpecs.getByVehicleId(click!.id)).not.toBeNull();

    // 8 maintenance items for the Vios, 6 for the Click.
    const viosMaintenance = await repos.maintenance.listByVehicle(vios!.id);
    const clickMaintenance = await repos.maintenance.listByVehicle(click!.id);
    expect(viosMaintenance).toHaveLength(8);
    expect(clickMaintenance).toHaveLength(6);

    // 2 bundled service logs for the Vios, 1 for the Click, all with line items.
    const viosLogs = await repos.serviceLogs.listWithDetailsByVehicle(vios!.id);
    const clickLogs = await repos.serviceLogs.listWithDetailsByVehicle(click!.id);
    expect(viosLogs).toHaveLength(2);
    expect(clickLogs).toHaveLength(1);
    expect(viosLogs.every((entry) => entry.items.length > 0)).toBe(true);
    expect(clickLogs.every((entry) => entry.items.length > 0)).toBe(true);

    // 4 fuel logs for the Vios (one partial between full tanks), 3 for the Click.
    const viosFuel = await repos.fuelLogs.listByVehicle(vios!.id);
    const clickFuel = await repos.fuelLogs.listByVehicle(click!.id);
    expect(viosFuel).toHaveLength(4);
    expect(clickFuel).toHaveLength(3);
    expect(viosFuel.filter((log) => !log.isFullTank)).toHaveLength(1);
    expect(viosFuel.filter((log) => log.isFullTank)).toHaveLength(3);

    // 2 renewals for the Vios (LTO + comprehensive insurance), 1 for the Click.
    const viosRenewals = await repos.renewals.listByVehicle(vios!.id);
    const clickRenewals = await repos.renewals.listByVehicle(click!.id);
    expect(viosRenewals).toHaveLength(2);
    expect(clickRenewals).toHaveLength(1);
    expect(viosRenewals.map((r) => r.type).sort()).toEqual([
      'insurance_comprehensive',
      'registration',
    ]);
    expect(clickRenewals[0]?.type).toBe('registration');

    // Sample maintenance items produce a realistic mix of statuses today.
    const settings = await repos.settings.get();
    const viosStatuses = evaluateVehicleMaintenance(
      viosMaintenance,
      vios!,
      settings,
    ).map((evaluation) => evaluation.status);
    expect(viosStatuses).toContain('OK');
    expect(viosStatuses).toContain('DUE_SOON');
    expect(viosStatuses).toContain('OVERDUE');
    const clickStatuses = evaluateVehicleMaintenance(clickMaintenance, click!, settings).map(
      (evaluation) => evaluation.status,
    );
    expect(clickStatuses).toContain('OK');
    expect(clickStatuses).toContain('DUE_SOON');
    expect(clickStatuses).toContain('OVERDUE');

    // Renewal statuses are valid too.
    const renewalEvaluations = evaluateRenewals(
      [...viosRenewals, ...clickRenewals],
      settings,
    );
    expect(renewalEvaluations.every((entry) => ['OK', 'DUE_SOON', 'OVERDUE'].includes(entry.status))).toBe(true);

    // Calling seed again must not overwrite existing data.
    await repos.vehicles.update(vios!.id, { name: 'My Renamed Vios' });
    listener.mockClear();
    await repos.dataManagement.seedSampleGarage();
    expect(listener).not.toHaveBeenCalled();
    expect(await repos.vehicles.list({ includeArchived: true })).toHaveLength(2);
    expect((await repos.vehicles.getById(vios!.id))?.name).toBe('My Renamed Vios');
    expect(await repos.maintenance.listAll()).toHaveLength(14);
  });

  it('clearAllData clears all nine tables and restores default settings', async () => {
    await repos.dataManagement.seedSampleGarage();
    await repos.settings.update({ currencyCode: 'USD', currencySymbol: '$' });
    await repos.serviceLogs.saveBundledVisit({
      ...visitInput((await repos.vehicles.list())[0]!.id),
      newAttachments: [
        { fileName: 'x.txt', mimeType: 'text/plain', size: 3, blob: makeBlob('abc') },
      ],
    });
    expect(await repos.attachments.listAll()).toHaveLength(1);

    await repos.dataManagement.clearAllData();

    expect(await db.vehicles.count()).toBe(0);
    expect(await db.vehicleSpecs.count()).toBe(0);
    expect(await db.maintenanceItems.count()).toBe(0);
    expect(await db.serviceLogs.count()).toBe(0);
    expect(await db.serviceLogItems.count()).toBe(0);
    expect(await db.fuelLogs.count()).toBe(0);
    expect(await db.renewals.count()).toBe(0);
    expect(await db.attachments.count()).toBe(0);
    expect(await repos.settings.get()).toEqual(DEFAULT_APP_SETTINGS);
  });

  it('exportBackup -> clearAllData -> importBackup round-trips all data including Blob attachments', async () => {
    await repos.dataManagement.seedSampleGarage();
    await repos.settings.update({
      currencyCode: 'USD',
      currencySymbol: '$',
      defaultWarningDistance: 250,
      useOdometerProjection: true,
    });
    const vehicle = (await repos.vehicles.list())[0]!;
    const blobBytes = new Uint8Array([80, 75, 3, 4, 0, 255, 10, 13]);
    const receiptBlob = new Blob([blobBytes], { type: 'application/pdf' });
    const savedVisit = await repos.serviceLogs.saveBundledVisit({
      vehicleId: vehicle.id,
      date: '2026-12-24',
      odometer: 24_700,
      title: 'Backup test visit',
      isDiy: false,
      items: [{ itemType: 'repair', name: 'Test repair', partsCost: 100, laborCost: 50 }],
      newAttachments: [
        {
          fileName: 'receipt.pdf',
          mimeType: 'application/pdf',
          size: receiptBlob.size,
          blob: receiptBlob,
        },
      ],
    });
    const attachmentId = savedVisit.attachments[0]!.id;

    const snapshot = {
      vehicles: await repos.vehicles.list({ includeArchived: true }),
      specs: await db.vehicleSpecs.toArray(),
      maintenance: await db.maintenanceItems.toArray(),
      serviceLogs: await db.serviceLogs.toArray(),
      serviceLogItems: await db.serviceLogItems.toArray(),
      fuelLogs: await db.fuelLogs.toArray(),
      renewals: await db.renewals.toArray(),
      settings: await repos.settings.get(),
    };

    const backup = await repos.dataManagement.exportBackup();
    expect(backup.schemaVersion).toBe(1);
    expect(carCareBackupV1Schema.safeParse(backup).success).toBe(true);
    expect(backup.data.vehicles).toHaveLength(2);
    expect(backup.data.attachments).toHaveLength(1);
    expect(backup.data.attachments[0]?.id).toBe(attachmentId);
    expect(backup.data.attachments[0]?.dataBase64.length).toBeGreaterThan(0);

    // JSON serialization must work (it's what a user downloads/uploads).
    const jsonRoundTrip = JSON.parse(JSON.stringify(backup)) as CarCareBackupV1;

    await repos.dataManagement.clearAllData();
    expect(await db.vehicles.count()).toBe(0);
    expect(await db.attachments.count()).toBe(0);

    await repos.dataManagement.importBackup(jsonRoundTrip);

    expect(await db.vehicles.count()).toBe(2);
    expect(await repos.vehicles.list({ includeArchived: true })).toEqual(snapshot.vehicles);
    expect(await db.vehicleSpecs.toArray()).toEqual(snapshot.specs);
    expect(await db.maintenanceItems.toArray()).toEqual(snapshot.maintenance);
    expect(await db.serviceLogs.toArray()).toEqual(snapshot.serviceLogs);
    expect(await db.serviceLogItems.toArray()).toEqual(snapshot.serviceLogItems);
    expect(await db.fuelLogs.toArray()).toEqual(snapshot.fuelLogs);
    expect(await db.renewals.toArray()).toEqual(snapshot.renewals);
    expect(await repos.settings.get()).toEqual(snapshot.settings);

    const restored = await repos.attachments.getById(attachmentId);
    expect(restored).not.toBeNull();
    expect(restored?.fileName).toBe('receipt.pdf');
    expect(restored?.mimeType).toBe('application/pdf');
    expect(restored?.blob).toBeInstanceOf(Blob);
    expect(restored?.blob.type).toBe('application/pdf');
    expect(restored?.blob.size).toBe(blobBytes.length);
    const restoredBytes = new Uint8Array(await restored!.blob.arrayBuffer());
    expect(Array.from(restoredBytes)).toEqual(Array.from(blobBytes));

    const details = await repos.serviceLogs.getWithDetails(savedVisit.log.id);
    expect(details?.attachments).toHaveLength(1);
    expect(details?.items).toHaveLength(1);
  });

  it('importBackup rejects invalid backups before clearing any existing data', async () => {
    const vehicle = await createVehicle({ name: 'Keep me safe' });
    await repos.fuelLogs.create(fuelInput(vehicle.id));

    const validBackup = await repos.dataManagement.exportBackup();

    const badVehicleBackup = JSON.parse(JSON.stringify(validBackup)) as CarCareBackupV1;
    (badVehicleBackup.data.vehicles[0] as { year: number }).year = 1700;
    await expect(repos.dataManagement.importBackup(badVehicleBackup)).rejects.toThrow();

    const badBase64Backup = JSON.parse(JSON.stringify(validBackup)) as CarCareBackupV1;
    badBase64Backup.data.attachments = [
      {
        id: 'att_bad',
        entityType: 'service_log',
        entityId: 'log_x',
        vehicleId: vehicle.id,
        fileName: 'bad.txt',
        mimeType: 'text/plain',
        size: 3,
        dataBase64: '***not-base64***',
        createdAt: NOW,
      },
    ];
    await expect(repos.dataManagement.importBackup(badBase64Backup)).rejects.toThrow();

    const wrongVersion = {
      ...JSON.parse(JSON.stringify(validBackup)),
      schemaVersion: 2,
    } as unknown as CarCareBackupV1;
    await expect(repos.dataManagement.importBackup(wrongVersion)).rejects.toThrow();

    // Existing data untouched.
    expect(await repos.vehicles.list({ includeArchived: true })).toHaveLength(1);
    expect((await repos.vehicles.list())[0]?.name).toBe('Keep me safe');
    expect(await repos.fuelLogs.listAll()).toHaveLength(1);
  });

  it('importBackup rolls back atomically if a write fails inside the transaction', async () => {
    const vehicle = await createVehicle({ name: 'Original' });
    const backup = await repos.dataManagement.exportBackup();

    // Duplicate primary keys inside the backup: the second put overwrites in
    // bulkPut, so instead inject a duplicate unique vehicleSpec.vehicleId for
    // two different spec rows, which violates the &vehicleId index and aborts.
    const conflicting = JSON.parse(JSON.stringify(backup)) as CarCareBackupV1;
    conflicting.data.vehicles = [
      { ...conflicting.data.vehicles[0]!, id: 'veh_new_1', name: 'New 1' },
      { ...conflicting.data.vehicles[0]!, id: 'veh_new_2', name: 'New 2' },
    ];
    conflicting.data.vehicleSpecs = [
      {
        id: 'spec_dup_1',
        vehicleId: 'veh_new_1',
        customFields: [],
        updatedAt: NOW,
      },
      {
        id: 'spec_dup_2',
        vehicleId: 'veh_new_1', // duplicate unique vehicleId
        customFields: [],
        updatedAt: NOW,
      },
    ];
    conflicting.data.maintenanceItems = [];
    conflicting.data.serviceLogs = [];
    conflicting.data.serviceLogItems = [];
    conflicting.data.fuelLogs = [];
    conflicting.data.renewals = [];
    conflicting.data.attachments = [];

    await expect(repos.dataManagement.importBackup(conflicting)).rejects.toThrow();

    // Rolled back to the original data.
    expect(await repos.vehicles.list({ includeArchived: true })).toEqual([vehicle]);
    expect(await db.vehicleSpecs.count()).toBe(0);
  });
});

describe('data change notifications', () => {
  it('notifies subscribers after writes and supports unsubscribing', async () => {
    const listener = vi.fn();
    const unsubscribe = subscribeDataChanged(listener);

    const vehicle = await createVehicle();
    expect(listener).toHaveBeenCalledTimes(1);

    await repos.vehicles.update(vehicle.id, { name: 'Updated' });
    expect(listener).toHaveBeenCalledTimes(2);

    await repos.vehicles.archive(vehicle.id);
    expect(listener).toHaveBeenCalledTimes(3);

    await repos.vehicles.delete(vehicle.id);
    expect(listener).toHaveBeenCalledTimes(4);

    unsubscribe();
    await createVehicle();
    expect(listener).toHaveBeenCalledTimes(4);
  });

  it('keeps notifying other listeners when one listener throws', async () => {
    const bad = vi.fn(() => {
      throw new Error('boom');
    });
    const good = vi.fn();
    subscribeDataChanged(bad);
    subscribeDataChanged(good);

    await createVehicle();
    expect(bad).toHaveBeenCalledTimes(1);
    expect(good).toHaveBeenCalledTimes(1);
  });

  it('does not notify when a write fails validation', async () => {
    const listener = vi.fn();
    subscribeDataChanged(listener);
    await expect(repos.vehicles.create(vehicleInput({ year: 1800 }))).rejects.toThrow();
    await expect(repos.vehicles.updateOdometer('missing', 100)).rejects.toThrow();
    expect(listener).not.toHaveBeenCalled();
  });
});
