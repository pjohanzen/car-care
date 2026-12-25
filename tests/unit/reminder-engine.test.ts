import { describe, expect, it } from 'vitest';
import {
  addMonthsIso,
  daysBetweenIso,
  evaluateMaintenanceItem,
  evaluateRenewal,
  evaluateRenewals,
  evaluateVehicleMaintenance,
  projectOdometer,
} from '@/lib/domain/reminder-engine';
import {
  DEFAULT_APP_SETTINGS,
  type AppSettings,
  type MaintenanceItem,
  type Renewal,
  type Vehicle,
} from '@/types/domain';

const NOW = '2026-12-25T08:00:00.000Z';

function makeVehicle(overrides: Partial<Vehicle> = {}): Vehicle {
  return {
    id: 'veh_1',
    name: 'Test Car',
    make: 'Toyota',
    model: 'Corolla',
    year: 2022,
    type: 'car',
    distanceUnit: 'km',
    fuelUnit: 'L',
    currentOdometer: 25_000,
    odometerUpdatedAt: NOW,
    estimatedDailyUsage: null,
    isArchived: false,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

function makeItem(overrides: Partial<MaintenanceItem> = {}): MaintenanceItem {
  return {
    id: 'mnt_1',
    vehicleId: 'veh_1',
    name: 'Engine oil & filter',
    category: 'fluid',
    isActive: true,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

const settings: AppSettings = { ...DEFAULT_APP_SETTINGS };

function makeRenewal(overrides: Partial<Renewal> = {}): Renewal {
  return {
    id: 'ren_1',
    vehicleId: 'veh_1',
    type: 'registration',
    title: 'LTO Registration',
    expiryDate: '2027-01-04',
    cost: 2300,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

describe('addMonthsIso', () => {
  it('adds whole months preserving the day when possible', () => {
    expect(addMonthsIso('2026-01-15', 6)).toBe('2026-07-15');
    expect(addMonthsIso('2026-12-25', 1)).toBe('2027-01-25');
    expect(addMonthsIso('2026-03-31', -1)).toBe('2026-02-28');
  });

  it('clamps to month end (Jan 31 + 1 month -> Feb 28)', () => {
    expect(addMonthsIso('2026-01-31', 1)).toBe('2026-02-28');
    expect(addMonthsIso('2024-01-31', 1)).toBe('2024-02-29');
    expect(addMonthsIso('2026-01-31', 2)).toBe('2026-03-31');
    expect(addMonthsIso('2026-03-31', -1)).toBe('2026-02-28');
    expect(addMonthsIso('2026-08-31', 6)).toBe('2027-02-28');
    expect(addMonthsIso('2026-08-31', 18)).toBe('2028-02-29');
  });

  it('handles year rollover in both directions', () => {
    expect(addMonthsIso('2026-12-31', 2)).toBe('2027-02-28');
    expect(addMonthsIso('2026-01-31', -2)).toBe('2025-11-30');
    expect(addMonthsIso('2026-06-15', -18)).toBe('2024-12-15');
  });
});

describe('daysBetweenIso', () => {
  it('returns whole-day differences in UTC', () => {
    expect(daysBetweenIso('2026-12-25', '2026-12-25')).toBe(0);
    expect(daysBetweenIso('2026-12-25', '2027-01-04')).toBe(10);
    expect(daysBetweenIso('2027-01-04', '2026-12-25')).toBe(-10);
    expect(daysBetweenIso('2024-02-28', '2024-03-01')).toBe(2);
    expect(daysBetweenIso('2025-02-28', '2025-03-01')).toBe(1);
    expect(daysBetweenIso('2026-01-01', '2027-01-01')).toBe(365);
  });
});

describe('projectOdometer', () => {
  const vehicle = makeVehicle({
    currentOdometer: 20_000,
    odometerUpdatedAt: '2026-12-01T15:30:00.000Z',
    estimatedDailyUsage: 30,
  });

  it('returns current odometer when projection is disabled', () => {
    expect(projectOdometer(vehicle, '2026-12-11', false)).toBe(20_000);
  });

  it('projects current odometer plus usage times elapsed days', () => {
    expect(projectOdometer(vehicle, '2026-12-11', true)).toBe(20_300);
    expect(projectOdometer(vehicle, '2026-12-01', true)).toBe(20_000);
  });

  it('does not project backwards when the as-of date precedes the reading', () => {
    expect(projectOdometer(vehicle, '2026-11-20', true)).toBe(20_000);
  });

  it('returns current odometer when usage is missing or non-positive', () => {
    expect(projectOdometer(makeVehicle({ estimatedDailyUsage: null }), '2026-12-11', true)).toBe(
      25_000,
    );
    expect(projectOdometer(makeVehicle({ estimatedDailyUsage: 0 }), '2026-12-11', true)).toBe(
      25_000,
    );
  });
});

describe('evaluateMaintenanceItem — distance axis', () => {
  const vehicle = makeVehicle({ currentOdometer: 25_500 });

  it('flags OVERDUE when the next due odometer is reached or passed', () => {
    const item = makeItem({ intervalDistance: 5_000, lastDoneOdometer: 20_000 });
    const result = evaluateMaintenanceItem(item, vehicle, settings, '2026-12-25');

    expect(result.status).toBe('OVERDUE');
    expect(result.distanceStatus).toBe('OVERDUE');
    expect(result.timeStatus).toBe('UNSET');
    expect(result.triggerAxis).toBe('distance');
    expect(result.nextDueOdometer).toBe(25_000);
    expect(result.remainingDistance).toBe(-500);
    expect(result.nextDueDate).toBeNull();
    expect(result.remainingDays).toBeNull();
    expect(result.projectedOdometer).toBe(25_500);
  });

  it('treats remainingDistance === 0 as OVERDUE', () => {
    const item = makeItem({ intervalDistance: 5_000, lastDoneOdometer: 20_000 });
    const result = evaluateMaintenanceItem(item, makeVehicle({ currentOdometer: 25_000 }), settings, '2026-12-25');
    expect(result.remainingDistance).toBe(0);
    expect(result.status).toBe('OVERDUE');
  });

  it('flags DUE_SOON within the warning distance and OK beyond it', () => {
    const item = makeItem({ intervalDistance: 5_000, lastDoneOdometer: 20_000 });

    const dueSoon = evaluateMaintenanceItem(item, makeVehicle({ currentOdometer: 24_700 }), settings, '2026-12-25');
    expect(dueSoon.remainingDistance).toBe(300);
    expect(dueSoon.status).toBe('DUE_SOON');
    expect(dueSoon.distanceStatus).toBe('DUE_SOON');

    const ok = evaluateMaintenanceItem(item, makeVehicle({ currentOdometer: 24_000 }), settings, '2026-12-25');
    expect(ok.remainingDistance).toBe(1_000);
    expect(ok.status).toBe('OK');
    expect(ok.distanceStatus).toBe('OK');
  });

  it('uses item.warningDistance override over settings default', () => {
    const item = makeItem({
      intervalDistance: 5_000,
      lastDoneOdometer: 20_000,
      warningDistance: 100,
    });
    const result = evaluateMaintenanceItem(item, makeVehicle({ currentOdometer: 24_700 }), settings, '2026-12-25');
    expect(result.remainingDistance).toBe(300);
    expect(result.status).toBe('OK');
  });

  it('supports a lastDoneOdometer of 0', () => {
    const item = makeItem({ intervalDistance: 5_000, lastDoneOdometer: 0 });
    const result = evaluateMaintenanceItem(item, makeVehicle({ currentOdometer: 4_600 }), settings, '2026-12-25');
    expect(result.nextDueOdometer).toBe(5_000);
    expect(result.remainingDistance).toBe(400);
    expect(result.status).toBe('DUE_SOON');
  });
});

describe('evaluateMaintenanceItem — time axis', () => {
  const vehicle = makeVehicle();

  it('flags OVERDUE when the due date has passed', () => {
    const item = makeItem({ intervalMonths: 6, lastDoneDate: '2026-01-31' });
    const result = evaluateMaintenanceItem(item, vehicle, settings, '2026-08-01');

    expect(result.nextDueDate).toBe('2026-07-31'); // month-end clamped
    expect(result.remainingDays).toBe(-1);
    expect(result.status).toBe('OVERDUE');
    expect(result.timeStatus).toBe('OVERDUE');
    expect(result.distanceStatus).toBe('UNSET');
    expect(result.triggerAxis).toBe('time');
    expect(result.nextDueOdometer).toBeNull();
    expect(result.remainingDistance).toBeNull();
  });

  it('flags DUE_SOON within warning days and OK beyond it', () => {
    const item = makeItem({ intervalMonths: 6, lastDoneDate: '2026-01-15' });

    const dueSoon = evaluateMaintenanceItem(item, vehicle, settings, '2026-07-05');
    expect(dueSoon.nextDueDate).toBe('2026-07-15');
    expect(dueSoon.remainingDays).toBe(10);
    expect(dueSoon.status).toBe('DUE_SOON');

    const ok = evaluateMaintenanceItem(item, vehicle, settings, '2026-06-30');
    expect(ok.remainingDays).toBe(15);
    expect(ok.status).toBe('OK');
    expect(ok.timeStatus).toBe('OK');
  });

  it('treats the due date itself as OVERDUE and uses item.warningDays override', () => {
    const item = makeItem({ intervalMonths: 6, lastDoneDate: '2026-01-15', warningDays: 5 });

    const onDueDate = evaluateMaintenanceItem(item, vehicle, settings, '2026-07-15');
    expect(onDueDate.remainingDays).toBe(0);
    expect(onDueDate.status).toBe('OVERDUE');

    const tenDaysLeft = evaluateMaintenanceItem(item, vehicle, settings, '2026-07-05');
    expect(tenDaysLeft.remainingDays).toBe(10);
    expect(tenDaysLeft.status).toBe('OK');
  });
});

describe('evaluateMaintenanceItem — whichever comes first', () => {
  const vehicle = makeVehicle({ currentOdometer: 20_000 });

  it('reports OVERDUE with the time axis when distance is OK', () => {
    const item = makeItem({
      intervalDistance: 5_000,
      lastDoneOdometer: 19_000, // remaining 4000 -> OK
      intervalMonths: 6,
      lastDoneDate: '2026-01-01', // due 2026-07-01, overdue on 2026-07-10
    });
    const result = evaluateMaintenanceItem(item, vehicle, settings, '2026-07-10');
    expect(result.distanceStatus).toBe('OK');
    expect(result.timeStatus).toBe('OVERDUE');
    expect(result.status).toBe('OVERDUE');
    expect(result.triggerAxis).toBe('time');
  });

  it('reports DUE_SOON with the distance axis when time is OK', () => {
    const item = makeItem({
      intervalDistance: 5_000,
      lastDoneOdometer: 15_200, // next 20,200 -> remaining 200 -> DUE_SOON
      intervalMonths: 6,
      lastDoneDate: '2026-07-01', // due 2027-01-01, far away -> OK
    });
    const result = evaluateMaintenanceItem(item, vehicle, settings, '2026-07-10');
    expect(result.distanceStatus).toBe('DUE_SOON');
    expect(result.timeStatus).toBe('OK');
    expect(result.status).toBe('DUE_SOON');
    expect(result.triggerAxis).toBe('distance');
  });

  it('picks the worse axis when both are due differently', () => {
    const item = makeItem({
      intervalDistance: 5_000,
      lastDoneOdometer: 15_200, // DUE_SOON
      intervalMonths: 6,
      lastDoneDate: '2025-12-01', // OVERDUE
    });
    const result = evaluateMaintenanceItem(item, vehicle, settings, '2026-07-10');
    expect(result.distanceStatus).toBe('DUE_SOON');
    expect(result.timeStatus).toBe('OVERDUE');
    expect(result.status).toBe('OVERDUE');
    expect(result.triggerAxis).toBe('time');
  });

  it('reports triggerAxis both when both axes share the same worst status', () => {
    const bothDueSoon = makeItem({
      intervalDistance: 5_000,
      lastDoneOdometer: 15_200, // DUE_SOON
      intervalMonths: 6,
      lastDoneDate: '2026-01-05', // due 2026-07-05 -> remaining 5 -> DUE_SOON
    });
    const result = evaluateMaintenanceItem(bothDueSoon, vehicle, settings, '2026-06-30');
    expect(result.distanceStatus).toBe('DUE_SOON');
    expect(result.timeStatus).toBe('DUE_SOON');
    expect(result.status).toBe('DUE_SOON');
    expect(result.triggerAxis).toBe('both');

    const bothOk = makeItem({
      intervalDistance: 5_000,
      lastDoneOdometer: 19_000,
      intervalMonths: 6,
      lastDoneDate: '2026-06-01',
    });
    const okResult = evaluateMaintenanceItem(bothOk, vehicle, settings, '2026-06-30');
    expect(okResult.distanceStatus).toBe('OK');
    expect(okResult.timeStatus).toBe('OK');
    expect(okResult.status).toBe('OK');
    expect(okResult.triggerAxis).toBe('both');
  });
});

describe('evaluateMaintenanceItem — unset baselines and edges', () => {
  it('returns a neutral OK/none result when intervals exist but no baseline is set', () => {
    const item = makeItem({
      intervalDistance: 5_000,
      intervalMonths: 6,
      lastDoneOdometer: null,
      lastDoneDate: null,
    });
    const result = evaluateMaintenanceItem(item, makeVehicle({ estimatedDailyUsage: 30 }), settings, '2026-12-25');
    expect(result.status).toBe('OK');
    expect(result.triggerAxis).toBe('none');
    expect(result.distanceStatus).toBe('UNSET');
    expect(result.timeStatus).toBe('UNSET');
    expect(result.nextDueOdometer).toBeNull();
    expect(result.nextDueDate).toBeNull();
    expect(result.remainingDistance).toBeNull();
    expect(result.remainingDays).toBeNull();
    expect(result.estimatedDueDateFromUsage).toBeNull();
    expect(result.projectedOdometer).toBe(25_000);
  });

  it('treats an item with no intervals as neutral OK/none', () => {
    const result = evaluateMaintenanceItem(makeItem(), makeVehicle(), settings, '2026-12-25');
    expect(result.status).toBe('OK');
    expect(result.triggerAxis).toBe('none');
    expect(result.distanceStatus).toBe('UNSET');
    expect(result.timeStatus).toBe('UNSET');
  });

  it('only activates an axis when both its interval and its baseline are present', () => {
    const distanceOnly = evaluateMaintenanceItem(
      makeItem({ intervalDistance: 5_000, lastDoneOdometer: 22_000, intervalMonths: 6, lastDoneDate: null }),
      makeVehicle(),
      settings,
      '2026-12-25',
    );
    expect(distanceOnly.distanceStatus).toBe('OK');
    expect(distanceOnly.remainingDistance).toBe(2_000);
    expect(distanceOnly.status).toBe('OK');
    expect(distanceOnly.timeStatus).toBe('UNSET');
    expect(distanceOnly.triggerAxis).toBe('distance');

    const timeOnly = evaluateMaintenanceItem(
      makeItem({ intervalDistance: 5_000, lastDoneOdometer: null, intervalMonths: 6, lastDoneDate: '2026-12-01' }),
      makeVehicle(),
      settings,
      '2026-12-25',
    );
    expect(timeOnly.distanceStatus).toBe('UNSET');
    expect(timeOnly.timeStatus).toBe('OK'); // due 2027-06-01
    expect(timeOnly.triggerAxis).toBe('time');
  });

  it('uses projected odometer when settings.useOdometerProjection is enabled', () => {
    const projectedVehicle = makeVehicle({
      currentOdometer: 20_000,
      odometerUpdatedAt: '2026-01-01T00:00:00.000Z',
      estimatedDailyUsage: 30,
    });
    const item = makeItem({ intervalDistance: 5_000, lastDoneOdometer: 15_800 });

    const withoutProjection = evaluateMaintenanceItem(item, projectedVehicle, settings, '2026-01-11');
    expect(withoutProjection.projectedOdometer).toBe(20_000);
    expect(withoutProjection.remainingDistance).toBe(800);
    expect(withoutProjection.status).toBe('OK');

    const withProjection = evaluateMaintenanceItem(
      item,
      projectedVehicle,
      { ...settings, useOdometerProjection: true },
      '2026-01-11',
    );
    expect(withProjection.projectedOdometer).toBe(20_300);
    expect(withProjection.remainingDistance).toBe(500);
    expect(withProjection.status).toBe('DUE_SOON');
  });

  it('estimates the due date from daily usage, including zero/negative remaining distances', () => {
    const usageVehicle = makeVehicle({ currentOdometer: 20_000, estimatedDailyUsage: 50 });

    const future = evaluateMaintenanceItem(
      makeItem({ intervalDistance: 5_000, lastDoneOdometer: 16_500 }), // nextDue 21,500 -> remaining 1,500
      usageVehicle,
      settings,
      '2026-12-25',
    );
    expect(future.remainingDistance).toBe(1_500);
    expect(future.estimatedDueDateFromUsage).toBe('2027-01-24'); // ceil(1500/50)=30 days

    const notYet = evaluateMaintenanceItem(
      makeItem({ intervalDistance: 5_000, lastDoneOdometer: 14_980 }), // nextDue 19,980 -> remaining -20
      usageVehicle,
      settings,
      '2026-12-25',
    );
    expect(notYet.remainingDistance).toBe(-20);
    expect(notYet.estimatedDueDateFromUsage).toBe('2026-12-25'); // ceil(-0.4)=0

    const overdue = evaluateMaintenanceItem(
      makeItem({ intervalDistance: 5_000, lastDoneOdometer: 14_900 }), // nextDue 19,900 -> remaining -100
      usageVehicle,
      settings,
      '2026-12-25',
    );
    expect(overdue.remainingDistance).toBe(-100);
    expect(overdue.estimatedDueDateFromUsage).toBe('2026-12-23'); // -2 days

    const noUsage = evaluateMaintenanceItem(
      makeItem({ intervalDistance: 5_000, lastDoneOdometer: 16_500 }),
      makeVehicle({ currentOdometer: 20_000, estimatedDailyUsage: null }),
      settings,
      '2026-12-25',
    );
    expect(noUsage.estimatedDueDateFromUsage).toBeNull();
  });
});

describe('evaluateVehicleMaintenance', () => {
  it('evaluates every item with the same vehicle/settings/as-of date', () => {
    const vehicle = makeVehicle({ currentOdometer: 25_500 });
    const items = [
      makeItem({ id: 'a', intervalDistance: 5_000, lastDoneOdometer: 20_000 }), // OVERDUE
      makeItem({ id: 'b', intervalDistance: 5_000, lastDoneOdometer: 22_000 }), // OK (remaining 1500)
      makeItem({ id: 'c', intervalMonths: 6, lastDoneDate: '2026-12-20' }), // DUE_SOON (due 2027-06-20? far -> OK)
    ];
    const results = evaluateVehicleMaintenance(items, vehicle, settings, '2026-12-25');
    expect(results).toHaveLength(3);
    expect(results.map((r) => r.item.id)).toEqual(['a', 'b', 'c']);
    expect(results[0]?.status).toBe('OVERDUE');
    expect(results[1]?.status).toBe('OK');
    expect(results[2]?.status).toBe('OK');
  });
});

describe('evaluateRenewal', () => {
  it('classifies expired, imminent, and distant renewals', () => {
    const overdue = evaluateRenewal(makeRenewal({ expiryDate: '2026-12-24' }), settings, '2026-12-25');
    expect(overdue.remainingDays).toBe(-1);
    expect(overdue.status).toBe('OVERDUE');

    const onExpiry = evaluateRenewal(makeRenewal({ expiryDate: '2026-12-25' }), settings, '2026-12-25');
    expect(onExpiry.remainingDays).toBe(0);
    expect(onExpiry.status).toBe('OVERDUE');

    const dueSoon = evaluateRenewal(makeRenewal({ expiryDate: '2027-01-24' }), settings, '2026-12-25');
    expect(dueSoon.remainingDays).toBe(30); // defaultRenewalWarningDays = 30
    expect(dueSoon.status).toBe('DUE_SOON');

    const ok = evaluateRenewal(makeRenewal({ expiryDate: '2027-01-25' }), settings, '2026-12-25');
    expect(ok.remainingDays).toBe(31);
    expect(ok.status).toBe('OK');
  });

  it('honors renewal.warningDays over settings.defaultRenewalWarningDays', () => {
    const renewal = makeRenewal({ expiryDate: '2027-01-04', warningDays: 5 }); // 10 days away
    expect(evaluateRenewal(renewal, settings, '2026-12-25').status).toBe('OK');

    const renewalNoOverride = makeRenewal({ expiryDate: '2027-01-04', warningDays: null });
    expect(evaluateRenewal(renewalNoOverride, { ...settings, defaultRenewalWarningDays: 10 }, '2026-12-25').status).toBe('DUE_SOON');
  });

  it('evaluateRenewals maps a list', () => {
    const renewals = [
      makeRenewal({ id: 'r1', expiryDate: '2026-12-20' }),
      makeRenewal({ id: 'r2', expiryDate: '2027-06-01' }),
    ];
    const results = evaluateRenewals(renewals, settings, '2026-12-25');
    expect(results.map((r) => r.renewal.id)).toEqual(['r1', 'r2']);
    expect(results.map((r) => r.status)).toEqual(['OVERDUE', 'OK']);
  });
});
