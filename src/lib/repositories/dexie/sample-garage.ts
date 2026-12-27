import type {
  FuelLog,
  MaintenanceCategory,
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
import { todayIsoDate } from '@/lib/domain/formatters';
import { addDaysIso, addMonthsIso } from '@/lib/domain/reminder-engine';
import { getPhLtoRenewalSchedule } from '@/lib/domain/lto-helper';
import { roundMoney } from './helpers';

/**
 * Car Care — opt-in sample garage data
 *
 * Built only when the user explicitly chooses "Load Sample Garage" and the
 * garage is empty. Dates are generated relative to the seed date so the demo
 * always contains a realistic mix of OK, DUE_SOON, and OVERDUE items.
 */

export interface SampleGarageData {
  vehicles: Vehicle[];
  vehicleSpecs: VehicleSpec[];
  maintenanceItems: MaintenanceItem[];
  serviceLogs: ServiceLog[];
  serviceLogItems: ServiceLogItem[];
  fuelLogs: FuelLog[];
  renewals: Renewal[];
  partsInventory: PartInventoryItem[];
  shops: ShopProfile[];
  vehicleMods: VehicleMod[];
}

interface SampleMaintenanceSeed {
  id: string;
  vehicleId: string;
  name: string;
  category: MaintenanceCategory;
  intervalDistance: number | null;
  intervalMonths: number | null;
  lastDoneOdometer: number | null;
  lastDoneDate: string | null;
  estimatedCost?: number;
  notes: string;
}

export function buildSampleGarage(now: Date = new Date()): SampleGarageData {
  const today = todayIsoDate(now);
  const nowIso = now.toISOString();

  /**
   * Produces a `lastDoneDate` such that `addMonthsIso(lastDoneDate, months)` is
   * approximately `today + remainingDays` (tolerating month-end clamping).
   */
  const dateDueIn = (months: number, remainingDays: number): string =>
    addDaysIso(addMonthsIso(today, -months), remainingDays);

  // -----------------------------------------------------------------------
  // Vehicle 1 — 2022 Toyota Vios 1.3 XLE (car, km/L)
  // -----------------------------------------------------------------------
  const viosId = 'veh_sample_vios';
  const viosOdometer = 24650;

  const vios: Vehicle = {
    id: viosId,
    name: 'Toyota Vios 1.3 XLE',
    make: 'Toyota',
    model: 'Vios 1.3 XLE',
    year: 2022,
    type: 'car',
    plateNumber: 'NGA 4825',
    vin: 'JTDBR32E123456789',
    color: 'Pearl White',
    distanceUnit: 'km',
    fuelUnit: 'L',
    currentOdometer: viosOdometer,
    odometerUpdatedAt: nowIso,
    estimatedDailyUsage: 35,
    notes: 'Daily Metro Manila commuter; Casa-maintained until 20,000 km.',
    isArchived: false,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  const viosSpec: VehicleSpec = {
    id: 'spec_sample_vios',
    vehicleId: viosId,
    oilViscosity: '0W-20',
    oilCapacity: '3.9 L',
    oilFilterPart: '90915-YZZD4',
    airFilterPart: '17801-0M020',
    cabinFilterPart: '87139-0N010',
    tireSizeFront: '185/60R15',
    tireSizeRear: '185/60R15',
    tirePressureFront: '33 psi',
    tirePressureRear: '33 psi',
    batteryGroup: 'NS40 / 46B24L',
    wiperSizeDriver: '24 in',
    wiperSizePassenger: '16 in',
    lugTorque: '103 Nm',
    bulbCodes: 'H4 low/high, T10 park, 7440 rear',
    customFields: [
      { id: 'cf_sample_vios_1', label: 'Spark plug type', value: 'Denso SC16HR11 (gap 1.1 mm)' },
      { id: 'cf_sample_vios_2', label: 'Battery terminal', value: 'Negative ground' },
    ],
    updatedAt: nowIso,
  };

  const viosOilDate = dateDueIn(6, 60);
  const viosCabinDate = dateDueIn(12, 7);
  const viosCvtDate = dateDueIn(24, 10);
  const viosBrakeFluidDate = dateDueIn(24, -20);
  const viosTiresDate = dateDueIn(6, -5);

  // Mix: 4 OK, 2 DUE_SOON, 2 OVERDUE as of the seed date.
  const viosMaintenanceSeeds: SampleMaintenanceSeed[] = [
    {
      id: 'mnt_sample_vios_oil',
      vehicleId: viosId,
      name: 'Engine oil & filter',
      category: 'fluid',
      intervalDistance: 5000,
      intervalMonths: 6,
      lastDoneOdometer: 21000,
      lastDoneDate: viosOilDate,
      notes: 'Toyota Genuine Motor Oil 0W-20 (3.9 L) + 90915-YZZD4 oil filter.',
    },
    {
      id: 'mnt_sample_vios_air',
      vehicleId: viosId,
      name: 'Engine air filter',
      category: 'filter',
      intervalDistance: 20000,
      intervalMonths: 12,
      lastDoneOdometer: 10000,
      lastDoneDate: dateDueIn(12, 45),
      notes: 'Replace at 40,000 km; inspect sooner during dusty season.',
    },
    {
      id: 'mnt_sample_vios_cabin',
      vehicleId: viosId,
      name: 'Cabin air filter',
      category: 'filter',
      intervalDistance: 20000,
      intervalMonths: 12,
      lastDoneOdometer: 20000,
      lastDoneDate: viosCabinDate,
      estimatedCost: 2400,
      notes: 'DUE_SOON: cabin filter renewal is due this week.',
    },
    {
      id: 'mnt_sample_vios_brake_pads',
      vehicleId: viosId,
      name: 'Brake pads (front)',
      category: 'brakes',
      intervalDistance: 30000,
      intervalMonths: 24,
      lastDoneOdometer: 10000,
      lastDoneDate: dateDueIn(24, 120),
      estimatedCost: 4500,
      notes: 'Inspect pad thickness at every PMS; OEM front pads.',
    },
    {
      id: 'mnt_sample_vios_brake_fluid',
      vehicleId: viosId,
      name: 'Brake fluid',
      category: 'fluid',
      intervalDistance: null,
      intervalMonths: 24,
      lastDoneOdometer: null,
      lastDoneDate: viosBrakeFluidDate,
      estimatedCost: 1200,
      notes: 'OVERDUE: flush and bleed with DOT 4 brake fluid.',
    },
    {
      id: 'mnt_sample_vios_coolant',
      vehicleId: viosId,
      name: 'Engine coolant',
      category: 'fluid',
      intervalDistance: 40000,
      intervalMonths: 24,
      lastDoneOdometer: 5000,
      lastDoneDate: dateDueIn(24, 200),
      estimatedCost: 2200,
      notes: 'Use pre-mixed Toyota Super Long Life Coolant.',
    },
    {
      id: 'mnt_sample_vios_cvt',
      vehicleId: viosId,
      name: 'CVT transmission fluid',
      category: 'drivetrain',
      intervalDistance: 40000,
      intervalMonths: 24,
      lastDoneOdometer: 12000,
      lastDoneDate: viosCvtDate,
      estimatedCost: 4800,
      notes: 'DUE_SOON: CVT fluid service due within the warning window (40,000 km / 24 months).',
    },
    {
      id: 'mnt_sample_vios_tires',
      vehicleId: viosId,
      name: 'Tire rotation & alignment',
      category: 'tires',
      intervalDistance: 10000,
      intervalMonths: 6,
      lastDoneOdometer: 14000,
      lastDoneDate: viosTiresDate,
      notes: 'OVERDUE: rotate tires and check alignment, balancing, and tread depth.',
    },
  ];

  const viosMaintenanceItems: MaintenanceItem[] = viosMaintenanceSeeds.map((seed) => ({
    ...seed,
    warningDistance: 500,
    warningDays: 14,
    isActive: true,
    createdAt: nowIso,
    updatedAt: nowIso,
  }));

  // -----------------------------------------------------------------------
  // Vehicle 2 — 2023 Honda Click 160 (motorcycle, km/L)
  // -----------------------------------------------------------------------
  const clickId = 'veh_sample_click';
  const clickOdometer = 8450;

  const click: Vehicle = {
    id: clickId,
    name: 'Honda Click 160',
    make: 'Honda',
    model: 'Click 160',
    year: 2023,
    type: 'motorcycle',
    plateNumber: '712 KBA',
    color: 'Matte Black',
    distanceUnit: 'km',
    fuelUnit: 'L',
    currentOdometer: clickOdometer,
    odometerUpdatedAt: nowIso,
    estimatedDailyUsage: 18,
    notes: 'Weekday scooter for errands and short rides around Quezon City.',
    isArchived: false,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  const clickSpec: VehicleSpec = {
    id: 'spec_sample_click',
    vehicleId: clickId,
    oilViscosity: '10W-30 (JASO MA)',
    oilCapacity: '0.8 L',
    oilFilterPart: '15412-K1Z-T01',
    airFilterPart: '17220-K1Z-T00',
    tireSizeFront: '100/80-14',
    tireSizeRear: '120/70-14',
    tirePressureFront: '29 psi',
    tirePressureRear: '33 psi',
    batteryGroup: 'YTZ6S',
    lugTorque: '49 Nm',
    bulbCodes: 'LED headlight, T10 position',
    customFields: [
      { id: 'cf_sample_click_1', label: 'Drive belt part', value: '23100-K1Z-T01' },
      { id: 'cf_sample_click_2', label: 'Spark plug', value: 'CPR6EA-9 (gap 0.8 mm)' },
    ],
    updatedAt: nowIso,
  };

  const clickOilDate = dateDueIn(4, 60);

  // Mix: 4 OK, 1 DUE_SOON, 1 OVERDUE as of the seed date.
  const clickMaintenanceSeeds: SampleMaintenanceSeed[] = [
    {
      id: 'mnt_sample_click_oil',
      vehicleId: clickId,
      name: 'Engine oil & filter',
      category: 'fluid',
      intervalDistance: 3000,
      intervalMonths: 4,
      lastDoneOdometer: 6500,
      lastDoneDate: clickOilDate,
      notes: 'Honda 4T 10W-30 SJ MA engine oil, 0.8 L.',
    },
    {
      id: 'mnt_sample_click_air',
      vehicleId: clickId,
      name: 'Air filter',
      category: 'filter',
      intervalDistance: 8000,
      intervalMonths: 12,
      lastDoneOdometer: 1000,
      lastDoneDate: dateDueIn(12, 90),
      estimatedCost: 350,
      notes: 'Clean or replace the air filter; replace sooner on dusty routes.',
    },
    {
      id: 'mnt_sample_click_belt',
      vehicleId: clickId,
      name: 'Drive belt / CVT',
      category: 'drivetrain',
      intervalDistance: 8000,
      intervalMonths: 12,
      lastDoneOdometer: 4000,
      lastDoneDate: dateDueIn(12, 7),
      estimatedCost: 1500,
      notes: 'DUE_SOON: inspect CVT belt, rollers, and gear oil within the warning window.',
    },
    {
      id: 'mnt_sample_click_plug',
      vehicleId: clickId,
      name: 'Spark plug',
      category: 'engine',
      intervalDistance: 12000,
      intervalMonths: 12,
      lastDoneOdometer: 1000,
      lastDoneDate: dateDueIn(12, 120),
      estimatedCost: 900,
      notes: 'NGK CPR6EA-9 (gap 0.8 mm).',
    },
    {
      id: 'mnt_sample_click_brake_fluid',
      vehicleId: clickId,
      name: 'Brake fluid',
      category: 'fluid',
      intervalDistance: null,
      intervalMonths: 24,
      lastDoneOdometer: null,
      lastDoneDate: dateDueIn(24, -15),
      estimatedCost: 800,
      notes: 'OVERDUE: flush hydraulic brake fluid.',
    },
    {
      id: 'mnt_sample_click_tires',
      vehicleId: clickId,
      name: 'Tires',
      category: 'tires',
      intervalDistance: 10000,
      intervalMonths: 24,
      lastDoneOdometer: 500,
      lastDoneDate: dateDueIn(24, 150),
      estimatedCost: 3000,
      notes: 'Check tread depth, sidewalls, and tire pressure weekly.',
    },
  ];

  const clickMaintenanceItems: MaintenanceItem[] = clickMaintenanceSeeds.map((seed) => ({
    ...seed,
    warningDistance: 500,
    warningDays: 14,
    isActive: true,
    createdAt: nowIso,
    updatedAt: nowIso,
  }));

  // -----------------------------------------------------------------------
  // Shops
  // -----------------------------------------------------------------------
  const rapidAutoShopId = 'shop_sample_rapidauto';
  const metroShopId = 'shop_sample_metro';

  const shops: ShopProfile[] = [
    {
      id: rapidAutoShopId,
      name: 'RapidAuto Service Center',
      address: '123 Timog Avenue, Quezon City',
      phone: '(02) 8123-4567',
      specialty: 'General PMS, brakes & suspension',
      notes: 'Favorite neighborhood shop; accepts walk-ins on weekday mornings.',
      isFavorite: true,
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: metroShopId,
      name: 'Metro Tire & Brake Specialists',
      address: '45 E. Rodriguez Sr. Avenue, Quezon City',
      phone: '(02) 8987-6543',
      specialty: 'Tires, wheel alignment & brake systems',
      notes: 'Good for tire rotation, balancing, and alignment packages.',
      isFavorite: false,
      createdAt: nowIso,
      updatedAt: nowIso,
    },
  ];

  // -----------------------------------------------------------------------
  // Service logs (bundled visits with line items)
  // -----------------------------------------------------------------------
  const viosPmsLogId = 'log_sample_vios_pms';
  const viosBrakeLogId = 'log_sample_vios_brakes';
  const viosDiyFiltersLogId = 'log_sample_vios_diy_filters';
  const clickPmsLogId = 'log_sample_click_pms';

  const serviceLogs: ServiceLog[] = [
    {
      id: viosPmsLogId,
      vehicleId: viosId,
      date: viosOilDate,
      odometer: 21000,
      title: '21,000 km PMS – Engine oil & filter',
      isDiy: false,
      shopName: 'Toyota Casa – Quezon Avenue',
      totalPartsCost: 2330,
      totalLaborCost: 650,
      totalCost: 2980,
      notes: 'Synthetic 0W-20 oil change with OEM filter; multipoint inspection passed.',
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: viosBrakeLogId,
      vehicleId: viosId,
      date: addDaysIso(today, -20),
      odometer: 24500,
      title: 'Front brake pad replacement',
      isDiy: false,
      shopId: rapidAutoShopId,
      shopName: 'RapidAuto Service Center',
      totalPartsCost: 3850,
      totalLaborCost: 900,
      totalCost: 4750,
      warrantyExpiryDate: addDaysIso(today, 345),
      notes: 'OEM front pads; rotors resurfaced. 12-month / 20,000 km warranty on parts and labor.',
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: viosDiyFiltersLogId,
      vehicleId: viosId,
      date: addDaysIso(today, -12),
      odometer: 24200,
      title: 'DIY cabin & engine air filter replacement',
      isDiy: true,
      totalPartsCost: 1150,
      totalLaborCost: 0,
      totalCost: 1150,
      estimatedShopCost: 2400,
      notes: 'Replaced both filters at home with OEM parts; a shop quoted ₱2,400 for the same job.',
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: clickPmsLogId,
      vehicleId: clickId,
      date: clickOilDate,
      odometer: 6500,
      title: '6,500 km PMS – Engine oil & filter',
      isDiy: false,
      shopName: 'Honda DreamShop – Ortigas',
      totalPartsCost: 420,
      totalLaborCost: 150,
      totalCost: 570,
      notes: 'Honda 4T 10W-30 SJ MA engine oil (0.8 L); chain lubricated and adjusted.',
      createdAt: nowIso,
      updatedAt: nowIso,
    },
  ];

  const serviceLogItems: ServiceLogItem[] = [
    {
      id: `${viosPmsLogId}_sli_000`,
      serviceLogId: viosPmsLogId,
      vehicleId: viosId,
      maintenanceItemId: 'mnt_sample_vios_oil',
      itemType: 'scheduled',
      name: 'Engine oil & filter',
      partsCost: 1850,
      laborCost: 650,
      notes: 'Toyota Genuine Motor Oil 0W-20 (3.9 L) + 90915-YZZD4 filter.',
    },
    {
      id: `${viosPmsLogId}_sli_001`,
      serviceLogId: viosPmsLogId,
      vehicleId: viosId,
      maintenanceItemId: null,
      itemType: 'repair',
      name: 'Wiper blade refill',
      partsCost: 480,
      laborCost: 0,
      notes: 'Driver-side wiper refill.',
    },
    {
      id: `${viosBrakeLogId}_sli_000`,
      serviceLogId: viosBrakeLogId,
      vehicleId: viosId,
      maintenanceItemId: null,
      itemType: 'repair',
      name: 'Front brake pad set (OEM)',
      partsCost: 3200,
      laborCost: 900,
      notes: 'Resurfaced front rotors; cleaned and greased caliper pins.',
    },
    {
      id: `${viosBrakeLogId}_sli_001`,
      serviceLogId: viosBrakeLogId,
      vehicleId: viosId,
      maintenanceItemId: null,
      itemType: 'repair',
      name: 'Wiper blade set',
      partsCost: 650,
      laborCost: 0,
      notes: 'Pair of frameless wiper blades.',
    },
    {
      id: `${clickPmsLogId}_sli_000`,
      serviceLogId: clickPmsLogId,
      vehicleId: clickId,
      maintenanceItemId: 'mnt_sample_click_oil',
      itemType: 'scheduled',
      name: 'Engine oil & filter',
      partsCost: 420,
      laborCost: 150,
      notes: 'Honda 4T 10W-30 SJ MA, 0.8 L.',
    },
    {
      id: `${viosDiyFiltersLogId}_sli_000`,
      serviceLogId: viosDiyFiltersLogId,
      vehicleId: viosId,
      maintenanceItemId: null,
      itemType: 'scheduled',
      name: 'Cabin air filter',
      partsCost: 650,
      laborCost: 0,
      notes: 'OEM cabin filter 87139-0N010.',
    },
    {
      id: `${viosDiyFiltersLogId}_sli_001`,
      serviceLogId: viosDiyFiltersLogId,
      vehicleId: viosId,
      maintenanceItemId: null,
      itemType: 'scheduled',
      name: 'Engine air filter',
      partsCost: 500,
      laborCost: 0,
      notes: 'OEM air filter 17801-0M020.',
    },
  ];

  // -----------------------------------------------------------------------
  // Fuel logs (Vios includes a partial fill-up between two full tanks)
  // -----------------------------------------------------------------------
  const fuelLogs: FuelLog[] = [
    {
      id: 'fuel_sample_vios_1',
      vehicleId: viosId,
      date: addDaysIso(today, -24),
      odometer: 23900,
      volume: 36,
      pricePerUnit: 62.5,
      totalCost: 2250,
      isFullTank: true,
      station: 'Shell – EDSA',
      notes: 'Full tank before a highway trip.',
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: 'fuel_sample_vios_2',
      vehicleId: viosId,
      date: addDaysIso(today, -17),
      odometer: 24120,
      volume: 10,
      pricePerUnit: 62.8,
      totalCost: 628,
      isFullTank: false,
      station: 'Petron – Timog',
      notes: 'Partial top-up (10 L) — carried into the next full-tank computation.',
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: 'fuel_sample_vios_3',
      vehicleId: viosId,
      date: addDaysIso(today, -9),
      odometer: 24350,
      volume: 22,
      pricePerUnit: 62.9,
      totalCost: roundMoney(22 * 62.9),
      isFullTank: true,
      station: 'Petron – Timog',
      notes: 'Full tank; includes the 10 L partial fill-up from 24,120 km.',
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: 'fuel_sample_vios_4',
      vehicleId: viosId,
      date: addDaysIso(today, -2),
      odometer: 24650,
      volume: 29.5,
      pricePerUnit: 63.1,
      totalCost: roundMoney(29.5 * 63.1),
      isFullTank: true,
      station: 'Caltex – C5',
      notes: 'Full tank after city driving.',
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: 'fuel_sample_click_1',
      vehicleId: clickId,
      date: addDaysIso(today, -22),
      odometer: 8100,
      volume: 4.2,
      pricePerUnit: 63,
      totalCost: roundMoney(4.2 * 63),
      isFullTank: true,
      station: 'Shell – Katipunan',
      notes: 'Full tank.',
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: 'fuel_sample_click_2',
      vehicleId: clickId,
      date: addDaysIso(today, -11),
      odometer: 8320,
      volume: 5,
      pricePerUnit: 62.8,
      totalCost: roundMoney(5 * 62.8),
      isFullTank: true,
      station: 'Petron – Aurora',
      notes: 'Full tank after mixed city rides.',
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: 'fuel_sample_click_3',
      vehicleId: clickId,
      date: addDaysIso(today, -3),
      odometer: 8450,
      volume: 3.2,
      pricePerUnit: 63.2,
      totalCost: roundMoney(3.2 * 63.2),
      isFullTank: true,
      station: 'Shell – Katipunan',
      notes: 'Full tank.',
      createdAt: nowIso,
      updatedAt: nowIso,
    },
  ];

  // -----------------------------------------------------------------------
  // Renewals (LTO registration + comprehensive insurance)
  // -----------------------------------------------------------------------
  const viosLtoExpiry =
    getPhLtoRenewalSchedule('NGA 4825', today).nextSuggestedExpiryDate ??
    addDaysIso(today, 120);
  const clickLtoExpiry =
    getPhLtoRenewalSchedule('712 KBA', today).nextSuggestedExpiryDate ??
    addDaysIso(today, 120);

  const renewals: Renewal[] = [
    {
      id: 'ren_sample_vios_lto',
      vehicleId: viosId,
      type: 'registration',
      title: 'LTO Registration',
      provider: 'Land Transportation Office',
      policyOrRefNumber: 'OR 2026-0012345',
      issueDate: addDaysIso(viosLtoExpiry, -365),
      expiryDate: viosLtoExpiry,
      cost: 2300,
      warningDays: 30,
      notes: 'Renew at LTO District Office; bring OR/CR and TPL insurance.',
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: 'ren_sample_vios_insurance',
      vehicleId: viosId,
      type: 'insurance_comprehensive',
      title: 'Comprehensive Insurance',
      provider: 'Malayan Insurance',
      policyOrRefNumber: 'POL-2026-001',
      issueDate: addDaysIso(today, -340),
      expiryDate: addDaysIso(today, 25),
      cost: 24500,
      warningDays: 30,
      notes: 'Includes AOG and 24/7 roadside assistance.',
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: 'ren_sample_click_lto',
      vehicleId: clickId,
      type: 'registration',
      title: 'LTO Registration (Motorcycle)',
      provider: 'Land Transportation Office',
      policyOrRefNumber: 'OR 2026-0067890',
      issueDate: addDaysIso(clickLtoExpiry, -365),
      expiryDate: clickLtoExpiry,
      cost: 650,
      warningDays: 30,
      notes: 'Annual motorcycle registration renewal; bring OR/CR and TPL insurance.',
      createdAt: nowIso,
      updatedAt: nowIso,
    },
  ];

  // -----------------------------------------------------------------------
  // Parts inventory
  // -----------------------------------------------------------------------
  const partsInventory: PartInventoryItem[] = [
    {
      id: 'part_sample_vios_oil',
      vehicleId: viosId,
      name: 'Toyota 0W-20 Synthetic Oil',
      partNumber: '08880-10705',
      brand: 'Toyota Genuine',
      category: 'oil_fluid',
      quantity: 4,
      unit: 'L',
      minQuantity: 3,
      unitCost: 620,
      storageLocation: 'Garage shelf – fluids',
      quickSpecField: 'oilViscosity',
      notes: 'For Vios 3.9 L oil changes.',
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: 'part_sample_vios_oil_filter',
      vehicleId: viosId,
      name: 'Toyota Oil Filter 90915-YZZD4',
      partNumber: '90915-YZZD4',
      brand: 'Toyota Genuine',
      category: 'filter',
      quantity: 1,
      unit: 'pcs',
      minQuantity: 2,
      unitCost: 450,
      storageLocation: 'Garage cabinet – filters',
      quickSpecField: 'oilFilterPart',
      notes: 'LOW STOCK — reorder before the next PMS.',
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: 'part_sample_click_oil',
      vehicleId: clickId,
      name: 'Honda 10W-30 Scooter Oil',
      partNumber: '08C35-GY0-000',
      brand: 'Honda Genuine',
      category: 'oil_fluid',
      quantity: 2,
      unit: 'bottle',
      minQuantity: 1,
      unitCost: 280,
      storageLocation: 'Garage shelf – scooter supplies',
      quickSpecField: 'oilViscosity',
      notes: '0.8 L bottles for the Click 160.',
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: 'part_sample_shared_brake_fluid',
      vehicleId: null,
      name: 'DOT 4 Brake Fluid',
      partNumber: 'DOT4-500',
      brand: 'Castrol',
      category: 'oil_fluid',
      quantity: 1,
      unit: 'bottle',
      minQuantity: 1,
      unitCost: 380,
      storageLocation: 'Garage shelf – fluids',
      quickSpecField: null,
      notes: 'Shared garage stock for brake flushes.',
      createdAt: nowIso,
      updatedAt: nowIso,
    },
  ];

  // -----------------------------------------------------------------------
  // Vehicle mods (installed + planned on the Vios)
  // -----------------------------------------------------------------------
  const vehicleMods: VehicleMod[] = [
    {
      id: 'mod_sample_vios_tint',
      vehicleId: viosId,
      name: '3M Ceramic IR Window Tint',
      category: 'protection',
      date: addDaysIso(today, -18),
      odometer: 24200,
      cost: 8500,
      isDiy: false,
      shopId: null,
      shopName: 'Roadstar Detailing – Quezon City',
      status: 'installed',
      warrantyUntil: addDaysIso(today, 365 * 5),
      notes: 'Full windshield + sides; 5-year anti-fade warranty.',
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: 'mod_sample_vios_dashcam',
      vehicleId: viosId,
      name: 'Front & Rear Dashcam Hardwire',
      category: 'audio_electronics',
      date: addDaysIso(today, 14),
      odometer: null,
      cost: 4500,
      isDiy: true,
      shopId: null,
      status: 'planned',
      warrantyUntil: null,
      notes: 'DIY hardwire install with parking-mode fuse tap.',
      createdAt: nowIso,
      updatedAt: nowIso,
    },
  ];

  return {
    vehicles: [vios, click],
    vehicleSpecs: [viosSpec, clickSpec],
    maintenanceItems: [...viosMaintenanceItems, ...clickMaintenanceItems],
    serviceLogs,
    serviceLogItems,
    fuelLogs,
    renewals,
    partsInventory,
    shops,
    vehicleMods,
  };
}
