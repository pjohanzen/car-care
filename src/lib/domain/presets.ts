import type {
  MaintenanceCategory,
  MaintenanceItem,
  Vehicle,
  VehicleType,
} from '@/types/domain';
import { todayIsoDate } from './formatters';

/**
 * Car Care — Maintenance preset templates
 *
 * Distance intervals are authored in kilometres; `buildPresetMaintenanceItems`
 * converts them to miles when the target vehicle uses `mi`.
 */

export type PresetKey = 'car_gas_diesel' | 'motorcycle' | 'ev_hybrid';

export interface MaintenancePresetTemplate {
  key: PresetKey;
  label: string;
  description: string;
  items: Array<{
    name: string;
    category: MaintenanceCategory;
    intervalDistanceKm: number | null;
    intervalMonths: number | null;
    notes?: string;
  }>;
}

export const MAINTENANCE_PRESETS: Record<PresetKey, MaintenancePresetTemplate> = {
  car_gas_diesel: {
    key: 'car_gas_diesel',
    label: 'Gas/Diesel Car',
    description:
      'Standard preventive maintenance schedule for gasoline or diesel cars, SUVs, and vans.',
    items: [
      {
        name: 'Oil & Filter',
        category: 'fluid',
        intervalDistanceKm: 5000,
        intervalMonths: 6,
        notes: 'Use the viscosity and oil capacity listed in Quick Specs; replace the oil filter every change.',
      },
      {
        name: 'Air Filter',
        category: 'filter',
        intervalDistanceKm: 20000,
        intervalMonths: 12,
        notes: 'Inspect more often in dusty or heavy-traffic conditions.',
      },
      {
        name: 'Cabin Filter',
        category: 'filter',
        intervalDistanceKm: 20000,
        intervalMonths: 12,
        notes: 'Replace annually or when airflow/odour degrades.',
      },
      {
        name: 'Brake Pads',
        category: 'brakes',
        intervalDistanceKm: 30000,
        intervalMonths: 24,
        notes: 'Check pad thickness at every PMS; replace earlier if squealing or pulsing.',
      },
      {
        name: 'Brake Fluid',
        category: 'fluid',
        intervalDistanceKm: null,
        intervalMonths: 24,
        notes: 'Flush and bleed with fresh DOT 3/DOT 4 fluid.',
      },
      {
        name: 'Coolant',
        category: 'fluid',
        intervalDistanceKm: 40000,
        intervalMonths: 24,
        notes: 'Use the manufacturer-specified coolant type; top up with pre-mixed coolant.',
      },
      {
        name: 'Transmission / CVT Fluid',
        category: 'drivetrain',
        intervalDistanceKm: 40000,
        intervalMonths: 24,
        notes: 'Use the exact ATF/CVT fluid specified for the transmission.',
      },
      {
        name: 'Spark Plugs',
        category: 'engine',
        intervalDistanceKm: 40000,
        intervalMonths: 48,
        notes: 'Replace with the specified plug type and gap. Diesel cars use glow plugs/fuel filter instead.',
      },
      {
        name: 'Battery',
        category: 'electrical',
        intervalDistanceKm: null,
        intervalMonths: 36,
        notes: 'Test battery health and clean terminals; replace when cranking weakens.',
      },
      {
        name: 'Tire Rotation / Alignment',
        category: 'tires',
        intervalDistanceKm: 10000,
        intervalMonths: 12,
        notes: 'Rotate tires and check alignment, balancing, and tread depth.',
      },
      {
        name: 'Wipers',
        category: 'other',
        intervalDistanceKm: null,
        intervalMonths: 12,
        notes: 'Replace wiper blades when they streak or chatter.',
      },
      {
        name: 'Timing Belt / Chain',
        category: 'engine',
        intervalDistanceKm: 100000,
        intervalMonths: 60,
        notes: 'Follow the owner’s manual; belt-driven engines should replace tensioner and water pump together.',
      },
    ],
  },
  motorcycle: {
    key: 'motorcycle',
    label: 'Motorcycle',
    description:
      'Preventive maintenance schedule for scooters and motorcycles used for daily riding.',
    items: [
      {
        name: 'Oil & Filter',
        category: 'fluid',
        intervalDistanceKm: 3000,
        intervalMonths: 4,
        notes: 'Use the specified 4T motorcycle oil; clean the oil screen/strainer as needed.',
      },
      {
        name: 'Air Filter',
        category: 'filter',
        intervalDistanceKm: 8000,
        intervalMonths: 12,
        notes: 'Clean or replace the air filter; replace sooner on dusty routes.',
      },
      {
        name: 'Brake Pads',
        category: 'brakes',
        intervalDistanceKm: 12000,
        intervalMonths: 18,
        notes: 'Inspect front and rear pads; replace when near the wear indicator.',
      },
      {
        name: 'Brake Fluid',
        category: 'fluid',
        intervalDistanceKm: null,
        intervalMonths: 24,
        notes: 'Flush hydraulic brake fluid; skip if the bike uses cable-operated drum brakes.',
      },
      {
        name: 'Coolant',
        category: 'fluid',
        intervalDistanceKm: 20000,
        intervalMonths: 24,
        notes: 'For liquid-cooled models only; air-cooled bikes can deactivate this item.',
      },
      {
        name: 'Transmission / CVT Fluid',
        category: 'drivetrain',
        intervalDistanceKm: 8000,
        intervalMonths: 12,
        notes: 'Scooters: CVT gear oil; manual bikes: transmission/gear oil as specified.',
      },
      {
        name: 'Spark Plugs',
        category: 'engine',
        intervalDistanceKm: 12000,
        intervalMonths: 12,
        notes: 'Check electrode wear and gap; replace with the specified plug.',
      },
      {
        name: 'Battery',
        category: 'electrical',
        intervalDistanceKm: null,
        intervalMonths: 24,
        notes: 'Check voltage and terminal condition; keep the battery charged.',
      },
      {
        name: 'Tires',
        category: 'tires',
        intervalDistanceKm: 10000,
        intervalMonths: 24,
        notes: 'Check tread depth, pressure, and sidewall condition.',
      },
      {
        name: 'Drive Chain / Belt',
        category: 'drivetrain',
        intervalDistanceKm: 6000,
        intervalMonths: 6,
        notes: 'Clean, lubricate, and adjust chain slack; inspect CVT belt and rollers on scooters.',
      },
    ],
  },
  ev_hybrid: {
    key: 'ev_hybrid',
    label: 'Hybrid/EV',
    description:
      'Low-maintenance schedule for electric and hybrid vehicles, focusing on fluids, brakes, tires, and system checks.',
    items: [
      {
        name: 'Cabin Filter',
        category: 'filter',
        intervalDistanceKm: 20000,
        intervalMonths: 12,
        notes: 'Replace annually to keep cabin airflow and defogging effective.',
      },
      {
        name: 'Brake Pads',
        category: 'brakes',
        intervalDistanceKm: 40000,
        intervalMonths: 36,
        notes: 'Regenerative braking extends pad life — inspect for rust and uneven wear.',
      },
      {
        name: 'Brake Fluid',
        category: 'fluid',
        intervalDistanceKm: null,
        intervalMonths: 24,
        notes: 'Flush brake fluid on schedule even if pads still look new.',
      },
      {
        name: 'Coolant',
        category: 'fluid',
        intervalDistanceKm: 80000,
        intervalMonths: 48,
        notes: 'Use the specified battery/inverter coolant; do not mix coolant types.',
      },
      {
        name: 'Transmission / Reduction Gear Fluid',
        category: 'drivetrain',
        intervalDistanceKm: 60000,
        intervalMonths: 48,
        notes: 'Inspect for leaks; use the specified EV reduction gear fluid.',
      },
      {
        name: 'Battery',
        category: 'electrical',
        intervalDistanceKm: null,
        intervalMonths: 36,
        notes: 'Test the 12V auxiliary battery and request a high-voltage battery health check.',
      },
      {
        name: 'Tires',
        category: 'tires',
        intervalDistanceKm: 10000,
        intervalMonths: 12,
        notes: 'Rotate tires and check alignment; EVs wear tires faster due to instant torque.',
      },
      {
        name: 'Wipers',
        category: 'other',
        intervalDistanceKm: null,
        intervalMonths: 12,
        notes: 'Replace wiper blades when they streak or chatter.',
      },
      {
        name: 'Hybrid / EV System Inspection',
        category: 'inspection',
        intervalDistanceKm: 20000,
        intervalMonths: 12,
        notes: 'Check HV cables, connectors, cooling fans, and charging equipment for damage.',
      },
    ],
  },
};

/** Picks the most fitting preset for a vehicle type. */
export function getDefaultPresetForVehicleType(type: VehicleType): PresetKey {
  if (type === 'motorcycle') return 'motorcycle';
  if (type === 'ev_hybrid') return 'ev_hybrid';
  return 'car_gas_diesel';
}

const KM_TO_MI = 0.621371192237334;

function convertKmToVehicleUnits(km: number | null, distanceUnit: Vehicle['distanceUnit']): number | null {
  if (km === null) return null;
  if (distanceUnit === 'mi') return km * KM_TO_MI;
  // `km` and engine-hour (`hrs`) vehicles keep authored distance intervals.
  return km;
}

export interface PresetBaseline {
  date?: string | null;
  odometer?: number | null;
}

/**
 * Builds `MaintenanceItemCreateInput` records for a vehicle from a preset.
 *
 * Baseline semantics:
 *  - When `baseline` is omitted, every item starts from the vehicle's current
 *    odometer and today's date (a fresh countdown from now).
 *  - When `baseline` is supplied, exactly the supplied date/odometer are used
 *    (missing/null fields stay unset, so the UI can show "Baseline not set").
 */
export function buildPresetMaintenanceItems(
  vehicle: Pick<Vehicle, 'id' | 'distanceUnit' | 'currentOdometer'>,
  presetKey: PresetKey,
  baseline?: PresetBaseline,
): Array<Omit<MaintenanceItem, 'id' | 'createdAt' | 'updatedAt'>> {
  const template = MAINTENANCE_PRESETS[presetKey];
  const lastDoneDate =
    baseline === undefined ? todayIsoDate() : baseline.date ?? null;
  const lastDoneOdometer =
    baseline === undefined ? vehicle.currentOdometer : baseline.odometer ?? null;

  return template.items.map((item) => {
    const result: Omit<MaintenanceItem, 'id' | 'createdAt' | 'updatedAt'> = {
      vehicleId: vehicle.id,
      name: item.name,
      category: item.category,
      intervalDistance: convertKmToVehicleUnits(item.intervalDistanceKm, vehicle.distanceUnit),
      intervalMonths: item.intervalMonths,
      lastDoneDate,
      lastDoneOdometer,
      warningDistance: 500,
      warningDays: 14,
      isActive: true,
    };
    if (item.notes !== undefined) result.notes = item.notes;
    return result;
  });
}
