import { describe, expect, it } from 'vitest';
import {
  MAINTENANCE_PRESETS,
  buildPresetMaintenanceItems,
  getDefaultPresetForVehicleType,
  type PresetKey,
} from '@/lib/domain/presets';
import { todayIsoDate } from '@/lib/domain/formatters';
import { maintenanceItemSchema } from '@/lib/validation/schemas';
import type { MaintenanceCategory, VehicleType } from '@/types/domain';

const CATEGORIES: MaintenanceCategory[] = [
  'fluid',
  'filter',
  'brakes',
  'tires',
  'electrical',
  'engine',
  'drivetrain',
  'inspection',
  'other',
];

describe('MAINTENANCE_PRESETS', () => {
  it('contains all three preset templates with the required item counts', () => {
    const keys: PresetKey[] = ['car_gas_diesel', 'motorcycle', 'ev_hybrid'];
    expect(Object.keys(MAINTENANCE_PRESETS).sort()).toEqual([...keys].sort());
    expect(MAINTENANCE_PRESETS.car_gas_diesel.items).toHaveLength(12);
    expect(MAINTENANCE_PRESETS.motorcycle.items).toHaveLength(10);
    expect(MAINTENANCE_PRESETS.ev_hybrid.items).toHaveLength(9);
  });

  it('exposes key, label, and description on every template', () => {
    expect(MAINTENANCE_PRESETS.car_gas_diesel.key).toBe('car_gas_diesel');
    expect(MAINTENANCE_PRESETS.car_gas_diesel.label).toMatch(/Gas\/Diesel Car/i);
    expect(MAINTENANCE_PRESETS.car_gas_diesel.description.length).toBeGreaterThan(10);

    expect(MAINTENANCE_PRESETS.motorcycle.key).toBe('motorcycle');
    expect(MAINTENANCE_PRESETS.motorcycle.label).toMatch(/motorcycle/i);

    expect(MAINTENANCE_PRESETS.ev_hybrid.key).toBe('ev_hybrid');
    expect(MAINTENANCE_PRESETS.ev_hybrid.label).toMatch(/hybrid\/ev/i);
  });

  it('covers the required maintenance examples in the Gas/Diesel Car preset', () => {
    const names = MAINTENANCE_PRESETS.car_gas_diesel.items.map((item) => item.name.toLowerCase());
    expect(names).toHaveLength(12);
    expect(new Set(names).size).toBe(12);

    const expectedFragments = [
      'oil',
      'air filter',
      'cabin filter',
      'brake pads',
      'brake fluid',
      'coolant',
      'transmission',
      'spark plugs',
      'battery',
      'tire rotation',
      'wipers',
      'timing belt',
    ];
    for (const fragment of expectedFragments) {
      expect(names.some((name) => name.includes(fragment))).toBe(true);
    }
  });

  it('covers oil, filters, brakes, fluids, spark plugs, battery, tires, and drivetrain in the Motorcycle preset', () => {
    const names = MAINTENANCE_PRESETS.motorcycle.items.map((item) => item.name.toLowerCase());
    expect(new Set(names).size).toBe(10);
    for (const fragment of [
      'oil',
      'air filter',
      'brake pads',
      'brake fluid',
      'coolant',
      'transmission',
      'spark plugs',
      'battery',
      'tire',
      'drive',
    ]) {
      expect(names.some((name) => name.includes(fragment))).toBe(true);
    }
  });

  it('focuses the Hybrid/EV preset on filters, brakes, fluids, battery, tires, wipers, and inspection', () => {
    const names = MAINTENANCE_PRESETS.ev_hybrid.items.map((item) => item.name.toLowerCase());
    expect(new Set(names).size).toBe(9);
    for (const fragment of [
      'cabin filter',
      'brake pads',
      'brake fluid',
      'coolant',
      'transmission',
      'battery',
      'tire',
      'wipers',
      'inspection',
    ]) {
      expect(names.some((name) => name.includes(fragment))).toBe(true);
    }
  });

  it('uses valid categories and positive/null intervals across every template', () => {
    for (const key of Object.keys(MAINTENANCE_PRESETS) as PresetKey[]) {
      const template = MAINTENANCE_PRESETS[key];
      for (const item of template.items) {
        expect(item.name.trim().length).toBeGreaterThan(0);
        expect(CATEGORIES).toContain(item.category);
        if (item.intervalDistanceKm !== null) expect(item.intervalDistanceKm).toBeGreaterThan(0);
        if (item.intervalMonths !== null) {
          expect(Number.isInteger(item.intervalMonths)).toBe(true);
          expect(item.intervalMonths).toBeGreaterThan(0);
        }
        expect(item.intervalDistanceKm !== null || item.intervalMonths !== null).toBe(true);
      }
    }
  });
});

describe('getDefaultPresetForVehicleType', () => {
  const cases: Array<[VehicleType, PresetKey]> = [
    ['car', 'car_gas_diesel'],
    ['motorcycle', 'motorcycle'],
    ['ev_hybrid', 'ev_hybrid'],
    ['other', 'car_gas_diesel'],
  ];

  it.each(cases)('maps %s -> %s', (vehicleType, expected) => {
    expect(getDefaultPresetForVehicleType(vehicleType)).toBe(expected);
  });
});

describe('buildPresetMaintenanceItems', () => {
  const vehicle = { id: 'veh_1', distanceUnit: 'km' as const, currentOdometer: 24_650 };
  const now = '2026-12-25T08:00:00.000Z';

  it('builds km-based item inputs with a fresh baseline from the vehicle by default', () => {
    const items = buildPresetMaintenanceItems(vehicle, 'car_gas_diesel');
    expect(items).toHaveLength(12);

    for (const item of items) {
      expect(item.vehicleId).toBe('veh_1');
      expect(item.isActive).toBe(true);
      expect(item.warningDistance).toBe(500);
      expect(item.warningDays).toBe(14);
      expect(item.lastDoneOdometer).toBe(24_650);
      expect(item.lastDoneDate).toBe(todayIsoDate());
      const parsed = maintenanceItemSchema.safeParse({
        ...item,
        id: 'mnt_x',
        createdAt: now,
        updatedAt: now,
      });
      expect(parsed.success).toBe(true);
    }

    const oil = items.find((item) => item.name === 'Oil & Filter');
    expect(oil).toMatchObject({
      category: 'fluid',
      intervalDistance: 5_000,
      intervalMonths: 6,
    });
    expect(oil?.notes).toBeTruthy();

    const timing = items.find((item) => item.name === 'Timing Belt / Chain');
    expect(timing).toMatchObject({
      category: 'engine',
      intervalDistance: 100_000,
      intervalMonths: 60,
    });

    const brakeFluid = items.find((item) => item.name === 'Brake Fluid');
    expect(brakeFluid?.intervalDistance).toBeNull();
    expect(brakeFluid?.intervalMonths).toBe(24);
  });

  it('builds the motorcycle and EV/Hybrid presets', () => {
    const motoItems = buildPresetMaintenanceItems(vehicle, 'motorcycle');
    expect(motoItems).toHaveLength(10);
    expect(motoItems[0]).toMatchObject({
      name: 'Oil & Filter',
      intervalDistance: 3_000,
      intervalMonths: 4,
    });

    const evItems = buildPresetMaintenanceItems(vehicle, 'ev_hybrid');
    expect(evItems).toHaveLength(9);
    expect(evItems.some((item) => item.category === 'inspection')).toBe(true);
    for (const item of [...motoItems, ...evItems]) {
      expect(item.vehicleId).toBe('veh_1');
      expect(item.lastDoneOdometer).toBe(24_650);
      expect(item.lastDoneDate).toBe(todayIsoDate());
    }
  });

  it('applies an explicit baseline date and odometer to every item', () => {
    const items = buildPresetMaintenanceItems(vehicle, 'car_gas_diesel', {
      date: '2026-06-15',
      odometer: 12_000,
    });
    expect(items).toHaveLength(12);
    for (const item of items) {
      expect(item.lastDoneDate).toBe('2026-06-15');
      expect(item.lastDoneOdometer).toBe(12_000);
    }
  });

  it('leaves baseline fields unset when explicitly passed null or omitted inside a baseline object', () => {
    const nulls = buildPresetMaintenanceItems(vehicle, 'car_gas_diesel', {
      date: null,
      odometer: null,
    });
    expect(nulls.every((item) => item.lastDoneDate === null && item.lastDoneOdometer === null)).toBe(true);

    const empty = buildPresetMaintenanceItems(vehicle, 'car_gas_diesel', {});
    expect(empty.every((item) => item.lastDoneDate === null && item.lastDoneOdometer === null)).toBe(true);

    const dateOnly = buildPresetMaintenanceItems(vehicle, 'ev_hybrid', { date: '2026-03-01' });
    expect(dateOnly.every((item) => item.lastDoneDate === '2026-03-01')).toBe(true);
    expect(dateOnly.every((item) => item.lastDoneOdometer === null)).toBe(true);

    const odoOnly = buildPresetMaintenanceItems(vehicle, 'motorcycle', { odometer: 5_000 });
    expect(odoOnly.every((item) => item.lastDoneOdometer === 5_000)).toBe(true);
    expect(odoOnly.every((item) => item.lastDoneDate === null)).toBe(true);
  });

  it('converts km intervals to miles for mi vehicles while keeping months and baseline odometer', () => {
    const milesVehicle = { id: 'veh_mi', distanceUnit: 'mi' as const, currentOdometer: 15_000 };
    const items = buildPresetMaintenanceItems(milesVehicle, 'car_gas_diesel', {
      date: '2026-01-01',
      odometer: 12_000,
    });
    const byName = (name: string) => items.find((item) => item.name === name);

    expect(byName('Oil & Filter')?.intervalDistance).toBeCloseTo(5_000 * 0.621371192237334, 8);
    expect(byName('Oil & Filter')?.intervalMonths).toBe(6);
    expect(byName('Timing Belt / Chain')?.intervalDistance).toBeCloseTo(
      100_000 * 0.621371192237334,
      6,
    );
    expect(byName('Brake Fluid')?.intervalDistance).toBeNull();
    expect(byName('Brake Fluid')?.intervalMonths).toBe(24);
    expect(items.every((item) => item.lastDoneOdometer === 12_000)).toBe(true);
    expect(items.every((item) => item.lastDoneDate === '2026-01-01')).toBe(true);

    // Ensure converted intervals are valid against the schema.
    for (const item of items) {
      expect(
        maintenanceItemSchema.safeParse({
          ...item,
          id: 'mnt_x',
          createdAt: now,
          updatedAt: now,
        }).success,
      ).toBe(true);
    }
  });

  it('does not mutate the preset templates', () => {
    const before = JSON.stringify(MAINTENANCE_PRESETS);
    const items = buildPresetMaintenanceItems(vehicle, 'car_gas_diesel');
    items[0]!.name = 'Mutated';
    items[0]!.intervalDistance = 1;
    expect(JSON.stringify(MAINTENANCE_PRESETS)).toBe(before);
  });
});
