import type {
  ServiceLog,
  ServiceLogWithDetails,
  ShopProfile,
} from '@/types/domain';
import { todayIsoDate } from './formatters';

/**
 * Car Care — Shop comparison & shop detail helpers
 *
 * Pure aggregations over real logged service line items. No estimates or
 * synthetic prices are produced: every row reflects what was actually paid.
 */

export interface ShopDetailSummary {
  shop: ShopProfile;
  visits: ServiceLogWithDetails[];
  visitCount: number;
  lifetimeSpend: number;
  activeWarranties: ServiceLog[];
  lastVisitDate: string | null;
}

export interface ShopComparisonProviderStat {
  providerKey: string;
  providerName: string;
  shopId: string | null;
  isDiy: boolean;
  visitCount: number;
  averageCost: number;
  minCost: number;
  maxCost: number;
  lastCost: number;
  lastDate: string;
}

export interface ShopPriceComparisonRow {
  taskKey: string;
  taskName: string;
  providers: ShopComparisonProviderStat[];
  lowestAverageCost: number;
  highestAverageCost: number;
  totalLogs: number;
}

export interface ComputeShopPriceComparisonsParams {
  shops: ShopProfile[];
  serviceLogsWithDetails: ServiceLogWithDetails[];
  vehicleId?: string | null;
}

function normalizeText(value: string | null | undefined): string {
  return (value ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function toAmount(value: number | null | undefined): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function compareStrings(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

function sortVisits(a: ServiceLogWithDetails, b: ServiceLogWithDetails): number {
  return (
    compareStrings(b.log.date, a.log.date) ||
    compareStrings(b.log.createdAt, a.log.createdAt) ||
    compareStrings(b.log.id, a.log.id)
  );
}

/**
 * Builds the detail summary for a single shop: linked visits (by shopId, or
 * legacy denormalized name match), lifetime spend, and still-active warranties.
 */
export function buildShopDetailSummary(
  shop: ShopProfile,
  serviceLogsWithDetails: ServiceLogWithDetails[],
  asOfDateIso: string = todayIsoDate(),
): ShopDetailSummary {
  const normalizedShopName = normalizeText(shop.name);

  const visits = serviceLogsWithDetails
    .filter(({ log }) => {
      if (log.shopId === shop.id) return true;
      if (log.shopId || log.isDiy) return false;
      return normalizeText(log.shopName) === normalizedShopName;
    })
    .sort(sortVisits);

  const lifetimeSpend = roundMoney(
    visits.reduce((sum, entry) => sum + toAmount(entry.log.totalCost), 0),
  );

  const activeWarranties = visits
    .map((entry) => entry.log)
    .filter(
      (log) =>
        typeof log.warrantyExpiryDate === 'string' &&
        log.warrantyExpiryDate.length > 0 &&
        log.warrantyExpiryDate >= asOfDateIso,
    );

  const lastVisitDate = visits.length > 0 ? visits[0]!.log.date : null;

  return {
    shop,
    visits,
    visitCount: visits.length,
    lifetimeSpend,
    activeWarranties,
    lastVisitDate,
  };
}

interface ProviderAccumulator {
  providerKey: string;
  providerName: string;
  shopId: string | null;
  isDiy: boolean;
  logIds: Set<string>;
  costSum: number;
  costCount: number;
  minCost: number;
  maxCost: number;
  lastCost: number;
  lastDate: string;
  lastCreatedAt: string;
}

interface TaskAccumulator {
  taskKey: string;
  taskName: string;
  providers: Map<string, ProviderAccumulator>;
  logIds: Set<string>;
}

/**
 * Groups real logged service line items by normalized task name and compares
 * what each provider (shop or DIY) actually charged for that task.
 */
export function computeShopPriceComparisons(
  params: ComputeShopPriceComparisonsParams,
): ShopPriceComparisonRow[] {
  const { shops, serviceLogsWithDetails, vehicleId } = params;
  const selectedVehicleId = typeof vehicleId === 'string' ? vehicleId.trim() : '';

  const shopById = new Map(shops.map((shop) => [shop.id, shop]));
  const shopByNormalizedName = new Map<string, ShopProfile>();
  for (const shop of shops) {
    const normalized = normalizeText(shop.name);
    if (normalized && !shopByNormalizedName.has(normalized)) {
      shopByNormalizedName.set(normalized, shop);
    }
  }

  const tasks = new Map<string, TaskAccumulator>();

  for (const entry of serviceLogsWithDetails) {
    const { log, items } = entry;
    if (selectedVehicleId && log.vehicleId !== selectedVehicleId) continue;

    let providerKey: string;
    let providerName: string;
    let shopId: string | null = null;
    let isDiy = false;

    if (log.isDiy) {
      isDiy = true;
      providerKey = 'diy';
      providerName = 'DIY';
    } else {
      const linkedShop = log.shopId ? shopById.get(log.shopId) : undefined;
      const nameMatchedShop =
        !linkedShop && log.shopName
          ? shopByNormalizedName.get(normalizeText(log.shopName))
          : undefined;
      const shop = linkedShop ?? nameMatchedShop;
      if (shop) {
        shopId = shop.id;
        providerName = shop.name;
        providerKey = `shop:${shop.id}`;
      } else if (log.shopId) {
        shopId = log.shopId;
        providerName = log.shopName?.trim() || 'Unspecified Shop';
        providerKey = `shop:${log.shopId}`;
      } else {
        const trimmedName = log.shopName?.trim() ?? '';
        providerName = trimmedName || 'Unspecified Shop';
        const normalizedName = normalizeText(providerName);
        providerKey = normalizedName ? `name:${normalizedName}` : 'name:unspecified';
      }
    }

    for (const item of items) {
      const taskKey = normalizeText(item.name);
      if (!taskKey) continue;
      const taskName = item.name.trim();
      const cost = roundMoney(toAmount(item.partsCost) + toAmount(item.laborCost));

      let task = tasks.get(taskKey);
      if (!task) {
        task = {
          taskKey,
          taskName,
          providers: new Map(),
          logIds: new Set(),
        };
        tasks.set(taskKey, task);
      }
      task.logIds.add(log.id);

      let provider = task.providers.get(providerKey);
      if (!provider) {
        provider = {
          providerKey,
          providerName,
          shopId,
          isDiy,
          logIds: new Set(),
          costSum: cost,
          costCount: 1,
          minCost: cost,
          maxCost: cost,
          lastCost: cost,
          lastDate: log.date,
          lastCreatedAt: log.createdAt,
        };
        task.providers.set(providerKey, provider);
      } else {
        provider.costSum += cost;
        provider.costCount += 1;
        if (cost < provider.minCost) provider.minCost = cost;
        if (cost > provider.maxCost) provider.maxCost = cost;
        const isNewer =
          compareStrings(log.date, provider.lastDate) > 0 ||
          (log.date === provider.lastDate &&
            compareStrings(log.createdAt, provider.lastCreatedAt) > 0);
        if (isNewer) {
          provider.lastCost = cost;
          provider.lastDate = log.date;
          provider.lastCreatedAt = log.createdAt;
        }
      }
      provider.logIds.add(log.id);
    }
  }

  const rows: ShopPriceComparisonRow[] = [];
  for (const task of tasks.values()) {
    const providers: ShopComparisonProviderStat[] = Array.from(task.providers.values())
      .map((provider) => ({
        providerKey: provider.providerKey,
        providerName: provider.providerName,
        shopId: provider.shopId,
        isDiy: provider.isDiy,
        visitCount: provider.logIds.size,
        averageCost: roundMoney(provider.costSum / provider.costCount),
        minCost: roundMoney(provider.minCost),
        maxCost: roundMoney(provider.maxCost),
        lastCost: roundMoney(provider.lastCost),
        lastDate: provider.lastDate,
      }))
      .sort(
        (a, b) =>
          a.averageCost - b.averageCost ||
          compareStrings(a.providerName.toLowerCase(), b.providerName.toLowerCase()) ||
          compareStrings(a.providerKey, b.providerKey),
      );

    if (providers.length === 0) continue;
    const lowestAverageCost = providers[0]!.averageCost;
    const highestAverageCost = providers[providers.length - 1]!.averageCost;

    rows.push({
      taskKey: task.taskKey,
      taskName: task.taskName,
      providers,
      lowestAverageCost,
      highestAverageCost,
      totalLogs: task.logIds.size,
    });
  }

  // Multi-provider comparisons first; then most providers, then task name.
  rows.sort((a, b) => {
    const aMulti = a.providers.length > 1 ? 0 : 1;
    const bMulti = b.providers.length > 1 ? 0 : 1;
    return (
      aMulti - bMulti ||
      b.providers.length - a.providers.length ||
      compareStrings(a.taskName.toLowerCase(), b.taskName.toLowerCase()) ||
      compareStrings(a.taskKey, b.taskKey)
    );
  });

  return rows;
}
