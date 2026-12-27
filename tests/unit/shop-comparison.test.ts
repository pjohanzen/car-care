import { describe, expect, it } from 'vitest';
import {
  buildShopDetailSummary,
  computeShopPriceComparisons,
} from '@/lib/domain/shop-comparison';
import type {
  ServiceLog,
  ServiceLogItem,
  ServiceLogItemType,
  ServiceLogWithDetails,
  ShopProfile,
} from '@/types/domain';

const NOW = '2026-07-15T08:00:00.000Z';

let idCounter = 0;
function nextId(prefix: string): string {
  idCounter += 1;
  return `${prefix}_${idCounter}`;
}

function makeShop(overrides: Partial<ShopProfile> & Pick<ShopProfile, 'id'>): ShopProfile {
  return {
    name: `Shop ${overrides.id}`,
    isFavorite: false,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

interface ItemInput {
  name: string;
  partsCost: number;
  laborCost: number;
  itemType?: ServiceLogItemType;
}

interface LogInput {
  id?: string;
  vehicleId?: string;
  date: string;
  isDiy?: boolean;
  shopId?: string | null;
  shopName?: string;
  totalCost?: number;
  warrantyExpiryDate?: string | null;
  items?: ItemInput[];
}

function makeLog(input: LogInput): ServiceLogWithDetails {
  const id = input.id ?? nextId('log');
  const vehicleId = input.vehicleId ?? 'v1';
  const items: ServiceLogItem[] = (input.items ?? []).map((item, index) => ({
    id: `${id}_item_${index + 1}`,
    serviceLogId: id,
    vehicleId,
    itemType: item.itemType ?? 'scheduled',
    name: item.name,
    partsCost: item.partsCost,
    laborCost: item.laborCost,
  }));
  const totalPartsCost = (input.items ?? []).reduce((sum, item) => sum + item.partsCost, 0);
  const totalLaborCost = (input.items ?? []).reduce((sum, item) => sum + item.laborCost, 0);
  const log: ServiceLog = {
    id,
    vehicleId,
    date: input.date,
    odometer: 10_000,
    title: 'Service visit',
    isDiy: input.isDiy ?? false,
    shopId: input.shopId,
    shopName: input.shopName,
    totalPartsCost,
    totalLaborCost,
    totalCost: input.totalCost ?? totalPartsCost + totalLaborCost,
    warrantyExpiryDate: input.warrantyExpiryDate,
    createdAt: NOW,
    updatedAt: NOW,
  };
  return { log, items, attachments: [] };
}

describe('buildShopDetailSummary', () => {
  const shop = makeShop({
    id: 'shop_1',
    name: 'RapidAuto Service Center',
    isFavorite: true,
  });

  it('matches visits by shopId or by normalized legacy shopName (non-DIY only)', () => {
    const linked = makeLog({
      id: 'l_linked',
      date: '2026-06-10',
      shopId: 'shop_1',
      shopName: 'Old Name',
      totalCost: 4750,
      warrantyExpiryDate: '2026-12-01',
    });
    const legacyName = makeLog({
      id: 'l_legacy',
      date: '2026-07-01',
      shopName: '  rapidAuto   service center ',
      totalCost: 3000.5,
      warrantyExpiryDate: '2026-07-14',
    });
    const diyWithSameName = makeLog({
      id: 'l_diy',
      date: '2026-07-05',
      isDiy: true,
      shopName: 'RapidAuto Service Center',
      totalCost: 999,
    });
    const otherShop = makeLog({
      id: 'l_other',
      date: '2026-07-02',
      shopId: 'shop_2',
      shopName: 'RapidAuto Service Center',
      totalCost: 500,
    });

    const summary = buildShopDetailSummary(
      shop,
      [linked, legacyName, diyWithSameName, otherShop],
      '2026-07-15',
    );

    expect(summary.shop).toBe(shop);
    expect(summary.visitCount).toBe(2);
    expect(summary.visits.map((v) => v.log.id)).toEqual(['l_legacy', 'l_linked']);
    expect(summary.lastVisitDate).toBe('2026-07-01');
    expect(summary.lifetimeSpend).toBe(7750.5);
    // Warranty expiring exactly on asOf is still active; past expiry is not.
    expect(summary.activeWarranties.map((log) => log.id)).toEqual(['l_linked']);
  });

  it('returns an empty summary when there are no matching visits', () => {
    const summary = buildShopDetailSummary(shop, [], '2026-07-15');
    expect(summary.visitCount).toBe(0);
    expect(summary.visits).toEqual([]);
    expect(summary.lifetimeSpend).toBe(0);
    expect(summary.activeWarranties).toEqual([]);
    expect(summary.lastVisitDate).toBeNull();
  });
});

describe('computeShopPriceComparisons', () => {
  const shopA = makeShop({ id: 'shop_a', name: 'RapidAuto Service Center' });
  const shopB = makeShop({ id: 'shop_b', name: 'Metro Tire & Brake Specialists' });

  it('groups normalized task names and computes avg/min/max/last per provider', () => {
    const logs: ServiceLogWithDetails[] = [
      makeLog({
        id: 'l1',
        date: '2026-01-10',
        shopId: 'shop_a',
        items: [{ name: 'Engine Oil & Filter', partsCost: 1500, laborCost: 500 }], // 2,000
      }),
      makeLog({
        id: 'l2',
        date: '2026-06-10',
        shopId: 'shop_a',
        items: [{ name: '  engine   oil & filter ', partsCost: 2300, laborCost: 700 }], // 3,000
      }),
      makeLog({
        id: 'l3',
        date: '2026-03-05',
        shopId: 'shop_b',
        items: [{ name: 'Engine oil & filter', partsCost: 1300, laborCost: 500 }], // 1,800
      }),
    ];

    const rows = computeShopPriceComparisons({
      shops: [shopA, shopB],
      serviceLogsWithDetails: logs,
    });

    expect(rows).toHaveLength(1);
    const row = rows[0]!;
    expect(row.taskKey).toBe('engine oil & filter');
    expect(row.taskName).toBe('Engine Oil & Filter');
    expect(row.totalLogs).toBe(3);
    expect(row.lowestAverageCost).toBe(1_800);
    expect(row.highestAverageCost).toBe(2_500);

    // Providers sorted lowest average first.
    expect(row.providers.map((p) => p.providerName)).toEqual([
      'Metro Tire & Brake Specialists',
      'RapidAuto Service Center',
    ]);
    expect(row.providers[0]).toMatchObject({
      providerKey: 'shop:shop_b',
      shopId: 'shop_b',
      isDiy: false,
      visitCount: 1,
      averageCost: 1_800,
      minCost: 1_800,
      maxCost: 1_800,
      lastCost: 1_800,
      lastDate: '2026-03-05',
    });
    expect(row.providers[1]).toMatchObject({
      providerKey: 'shop:shop_a',
      shopId: 'shop_a',
      isDiy: false,
      visitCount: 2,
      averageCost: 2_500,
      minCost: 2_000,
      maxCost: 3_000,
      lastCost: 3_000,
      lastDate: '2026-06-10',
    });
  });

  it('resolves provider names from linked shops, legacy name matches, DIY, and fallbacks', () => {
    const logs: ServiceLogWithDetails[] = [
      // Linked shopId wins over stale denormalized shopName.
      makeLog({
        id: 'l1',
        date: '2026-05-01',
        shopId: 'shop_a',
        shopName: 'Stale Name',
        items: [{ name: 'Brake pads', partsCost: 3200, laborCost: 900 }],
      }),
      // No shopId but matching legacy shopName resolves to shop profile.
      makeLog({
        id: 'l2',
        date: '2026-05-02',
        shopName: ' metro tire & brake specialists ',
        items: [{ name: 'Brake pads', partsCost: 3500, laborCost: 800 }],
      }),
      // DIY provider.
      makeLog({
        id: 'l3',
        date: '2026-05-03',
        isDiy: true,
        items: [{ name: 'Brake pads', partsCost: 2000, laborCost: 0 }],
      }),
      // Unknown shop name.
      makeLog({
        id: 'l4',
        date: '2026-05-04',
        shopName: '  Corner Garage  ',
        items: [{ name: 'Wiper blades', partsCost: 480, laborCost: 0 }],
      }),
      // Missing shopName and not DIY.
      makeLog({
        id: 'l5',
        date: '2026-05-05',
        items: [{ name: 'Battery check', partsCost: 1500, laborCost: 100 }],
      }),
    ];

    const rows = computeShopPriceComparisons({
      shops: [shopA, shopB],
      serviceLogsWithDetails: logs,
    });

    const brakes = rows.find((row) => row.taskKey === 'brake pads')!;
    expect(brakes.providers.map((p) => [p.providerKey, p.providerName, p.shopId, p.isDiy])).toEqual([
      ['diy', 'DIY', null, true],
      ['shop:shop_a', 'RapidAuto Service Center', 'shop_a', false],
      ['shop:shop_b', 'Metro Tire & Brake Specialists', 'shop_b', false],
    ]);
    expect(brakes.providers.find((p) => p.isDiy)).toMatchObject({
      averageCost: 2_000,
      lastCost: 2_000,
    });

    const wipers = rows.find((row) => row.taskKey === 'wiper blades')!;
    expect(wipers.providers[0]).toMatchObject({
      providerKey: 'name:corner garage',
      providerName: 'Corner Garage',
      shopId: null,
      isDiy: false,
    });

    const battery = rows.find((row) => row.taskKey === 'battery check')!;
    expect(battery.providers[0]).toMatchObject({
      providerName: 'Unspecified Shop',
      shopId: null,
      isDiy: false,
    });
  });

  it('sorts multi-provider comparisons first and then single-provider rows by task name', () => {
    const logs: ServiceLogWithDetails[] = [
      makeLog({
        id: 'l1',
        date: '2026-04-01',
        shopId: 'shop_a',
        items: [{ name: 'Zeta single', partsCost: 100, laborCost: 0 }],
      }),
      makeLog({
        id: 'l2',
        date: '2026-04-02',
        shopId: 'shop_a',
        items: [{ name: 'Alpha single', partsCost: 200, laborCost: 0 }],
      }),
      makeLog({
        id: 'l3',
        date: '2026-04-03',
        shopId: 'shop_a',
        items: [{ name: 'Shared task', partsCost: 300, laborCost: 0 }],
      }),
      makeLog({
        id: 'l4',
        date: '2026-04-04',
        isDiy: true,
        items: [{ name: 'Shared task', partsCost: 150, laborCost: 0 }],
      }),
    ];

    const rows = computeShopPriceComparisons({
      shops: [shopA, shopB],
      serviceLogsWithDetails: logs,
    });
    expect(rows.map((row) => row.taskName)).toEqual([
      'Shared task',
      'Alpha single',
      'Zeta single',
    ]);
    expect(rows[0]?.providers).toHaveLength(2);
  });

  it('filters by vehicleId and skips logs with no line items', () => {
    const logs: ServiceLogWithDetails[] = [
      makeLog({
        id: 'l_v1',
        vehicleId: 'v1',
        date: '2026-05-01',
        shopId: 'shop_a',
        items: [{ name: 'Oil change', partsCost: 1500, laborCost: 500 }],
      }),
      makeLog({
        id: 'l_v2',
        vehicleId: 'v2',
        date: '2026-05-02',
        shopId: 'shop_b',
        items: [{ name: 'Oil change', partsCost: 1800, laborCost: 300 }],
      }),
      makeLog({
        id: 'l_empty',
        vehicleId: 'v1',
        date: '2026-05-03',
        shopId: 'shop_a',
        items: [],
      }),
    ];

    const all = computeShopPriceComparisons({
      shops: [shopA, shopB],
      serviceLogsWithDetails: logs,
    });
    expect(all).toHaveLength(1);
    expect(all[0]?.providers).toHaveLength(2);
    expect(all[0]?.totalLogs).toBe(2);

    const v1Only = computeShopPriceComparisons({
      shops: [shopA, shopB],
      serviceLogsWithDetails: logs,
      vehicleId: 'v1',
    });
    expect(v1Only).toHaveLength(1);
    expect(v1Only[0]?.providers).toHaveLength(1);
    expect(v1Only[0]?.providers[0]?.providerName).toBe('RapidAuto Service Center');
    expect(v1Only[0]?.totalLogs).toBe(1);

    const none = computeShopPriceComparisons({
      shops: [shopA, shopB],
      serviceLogsWithDetails: [],
    });
    expect(none).toEqual([]);
  });
});
