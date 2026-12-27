'use client';

import {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useState,
  type KeyboardEvent,
} from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  CheckCircle2,
  ChevronRight,
  CircleAlert,
  ClipboardList,
  Hammer,
  Loader2,
  MapPin,
  Pencil,
  Phone,
  Plus,
  Scale,
  Search,
  ShieldCheck,
  Star,
  Store,
  Trash2,
} from 'lucide-react';
import { AppShell, PageHeader } from '@/components/layout/AppShell';
import { ShopFormModal, type ShopSaveMode } from '@/components/shops/ShopFormModal';
import { EmptyState, ErrorNotice, LoadingRegion, Skeleton } from '@/components/ui/EmptyState';
import { Badge } from '@/components/ui/StatusBadge';
import { getErrorMessage, useCarCareData } from '@/hooks/useCarCareData';
import { formatCurrency, formatDistance, todayIsoDate } from '@/lib/domain/formatters';
import {
  buildShopDetailSummary,
  computeShopPriceComparisons,
  type ShopDetailSummary,
  type ShopPriceComparisonRow,
} from '@/lib/domain/shop-comparison';
import { getRepositories } from '@/lib/repositories';
import type { AppSettings, ShopProfile, Vehicle } from '@/types/domain';

const PAGE_DESCRIPTION =
  'Your trusted shops and mechanics, visit history, active warranties, and real price comparisons.';

type ShopsTab = 'directory' | 'compare';

function formatDateLabel(isoDate: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDate);
  if (!match) return isoDate;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (!Number.isFinite(year) || !Number.isFinite(month) || !Number.isFinite(day)) return isoDate;
  return new Date(year, month - 1, day).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function normalizeShopText(value: string | null | undefined): string {
  return (value ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
}

// ---------------------------------------------------------------------------
// Shop directory card (left column)
// ---------------------------------------------------------------------------

interface ShopCardProps {
  summary: ShopDetailSummary;
  isSelected: boolean;
  settings: AppSettings;
  favoritePending: boolean;
  onSelect: (shopId: string) => void;
  onToggleFavorite: (shop: ShopProfile) => void;
  onEdit: (shop: ShopProfile) => void;
  onShopDeleted: (shopId: string) => void;
  notify: (message: string) => void;
}

function ShopCard({
  summary,
  isSelected,
  settings,
  favoritePending,
  onSelect,
  onToggleFavorite,
  onEdit,
  onShopDeleted,
  notify,
}: ShopCardProps) {
  const { shop, visitCount, lifetimeSpend, activeWarranties } = summary;
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const handleConfirmDelete = async () => {
    if (deleting) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      await getRepositories().shops.delete(shop.id);
      onShopDeleted(shop.id);
      notify(`“${shop.name}” shop profile deleted.`);
    } catch (err) {
      setDeleteError(getErrorMessage(err, 'Could not delete this shop. Please try again.'));
      setDeleting(false);
    }
  };

  return (
    <article
      className={`cc-card overflow-hidden transition-shadow ${
        isSelected ? 'ring-2 ring-sky-600/60' : ''
      }`}
    >
      <div className="flex items-start gap-2 px-4 pt-4 pb-3">
        <button
          type="button"
          onClick={() => onSelect(shop.id)}
          aria-pressed={isSelected}
          className="min-w-0 flex-1 cursor-pointer text-left"
        >
          <div className="flex flex-wrap items-center gap-1.5">
            <h3 className="text-sm font-semibold tracking-tight break-words text-slate-900">
              {shop.name}
            </h3>
            {shop.isFavorite ? (
              <Badge tone="amber" icon={Star}>
                Favorite
              </Badge>
            ) : null}
          </div>
          {shop.specialty?.trim() ? (
            <span className="cc-chip mt-1.5 max-w-full border-sky-200 bg-sky-50 text-left break-words whitespace-normal text-sky-800">
              {shop.specialty}
            </span>
          ) : null}
        </button>

        <button
          type="button"
          onClick={() => onToggleFavorite(shop)}
          disabled={favoritePending}
          aria-pressed={shop.isFavorite}
          aria-label={
            shop.isFavorite ? `Remove ${shop.name} from favorites` : `Mark ${shop.name} as favorite`
          }
          title={shop.isFavorite ? 'Remove from favorites' : 'Mark as favorite'}
          className="cc-icon-btn -mt-1 -mr-2 shrink-0 disabled:cursor-wait"
        >
          <Star
            className={`h-5 w-5 ${
              shop.isFavorite ? 'fill-amber-400 text-amber-500' : 'text-slate-400'
            }`}
            aria-hidden="true"
          />
        </button>
      </div>

      {shop.phone?.trim() || shop.address?.trim() ? (
        <div className="space-y-1 px-4 pb-3 text-xs text-slate-600">
          {shop.phone?.trim() ? (
            <p className="flex items-start gap-1.5">
              <Phone className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
              <span className="min-w-0 break-words">{shop.phone}</span>
            </p>
          ) : null}
          {shop.address?.trim() ? (
            <p className="flex items-start gap-1.5">
              <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
              <span className="min-w-0 break-words">{shop.address}</span>
            </p>
          ) : null}
        </div>
      ) : null}

      <dl className="grid grid-cols-2 gap-2 border-t border-slate-100 px-4 py-3 text-xs">
        <div className="min-w-0">
          <dt className="font-medium text-slate-500">Visits</dt>
          <dd className="mt-0.5 text-sm font-semibold text-slate-900 tabular-nums">{visitCount}</dd>
        </div>
        <div className="min-w-0">
          <dt className="font-medium text-slate-500">Lifetime Spend</dt>
          <dd className="mt-0.5 text-sm font-semibold break-words text-slate-900 tabular-nums">
            {formatCurrency(lifetimeSpend, settings)}
          </dd>
        </div>
      </dl>

      {activeWarranties.length > 0 ? (
        <div className="border-t border-slate-100 px-4 py-2.5">
          <Badge tone="violet" icon={ShieldCheck}>
            {activeWarranties.length} active{' '}
            {activeWarranties.length === 1 ? 'warranty' : 'warranties'}
          </Badge>
        </div>
      ) : null}

      <div className="flex items-center justify-end gap-1 border-t border-slate-100 bg-slate-50/60 px-4 py-2">
        <button
          type="button"
          className="cc-btn cc-btn-secondary min-h-[40px] px-3 text-xs"
          onClick={() => onEdit(shop)}
          aria-label={`Edit shop ${shop.name}`}
        >
          <Pencil className="h-4 w-4" aria-hidden="true" />
          Edit
        </button>
        <button
          type="button"
          className="cc-btn cc-btn-ghost min-h-[40px] px-2.5 text-xs text-rose-700 hover:bg-rose-50 hover:text-rose-800"
          onClick={() => {
            setConfirming(true);
            setDeleteError(null);
          }}
          aria-label={`Delete shop ${shop.name}`}
        >
          <Trash2 className="h-4 w-4" aria-hidden="true" />
          Delete
        </button>
      </div>

      {confirming ? (
        <div
          role="alertdialog"
          aria-label={`Delete ${shop.name}`}
          className="m-3 rounded-xl border border-rose-200 bg-rose-50 p-3"
        >
          <p className="text-sm font-semibold text-slate-900">Delete “{shop.name}” profile?</p>
          <p className="mt-1 text-xs leading-5 text-slate-600">
            Your service logs keep their recorded shop name and stay in Service History — only this
            shop profile is removed. This cannot be undone.
          </p>
          {deleteError ? (
            <p role="alert" className="cc-error">
              <CircleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="min-w-0">{deleteError}</span>
            </p>
          ) : null}
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              className="cc-btn cc-btn-danger min-h-[40px] px-3 text-xs"
              onClick={() => void handleConfirmDelete()}
              disabled={deleting}
            >
              {deleting ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Trash2 className="h-4 w-4" aria-hidden="true" />
              )}
              {deleting ? 'Deleting…' : 'Delete Shop'}
            </button>
            <button
              type="button"
              className="cc-btn cc-btn-secondary min-h-[40px] px-3 text-xs"
              onClick={() => {
                setConfirming(false);
                setDeleteError(null);
              }}
              disabled={deleting}
            >
              Cancel
            </button>
          </div>
        </div>
      ) : null}
    </article>
  );
}

// ---------------------------------------------------------------------------
// Shop detail panel (right column)
// ---------------------------------------------------------------------------

interface ShopDetailPanelProps {
  summary: ShopDetailSummary;
  settings: AppSettings;
  vehiclesById: Record<string, Vehicle>;
  onEdit: (shop: ShopProfile) => void;
}

function ShopDetailPanel({ summary, settings, vehiclesById, onEdit }: ShopDetailPanelProps) {
  const { shop, visits, visitCount, lifetimeSpend, activeWarranties } = summary;

  return (
    <section
      id="shop-detail-panel"
      aria-label={`Shop details for ${shop.name}`}
      className="cc-card scroll-mt-20 overflow-hidden"
    >
      {/* Header */}
      <div className="border-b border-slate-100 px-4 py-4 sm:px-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <h2 className="text-lg font-bold tracking-tight break-words text-slate-900">
                {shop.name}
              </h2>
              {shop.isFavorite ? (
                <Badge tone="amber" icon={Star}>
                  Favorite
                </Badge>
              ) : null}
            </div>
            {shop.specialty?.trim() ? (
              <p className="mt-1 text-sm break-words text-slate-600">{shop.specialty}</p>
            ) : null}
            <div className="mt-2 space-y-1 text-sm text-slate-600">
              {shop.phone?.trim() ? (
                <p className="flex items-start gap-2">
                  <Phone
                    className="mt-0.5 h-4 w-4 shrink-0 text-slate-400"
                    aria-hidden="true"
                  />
                  <span className="min-w-0 break-words">{shop.phone}</span>
                </p>
              ) : null}
              {shop.address?.trim() ? (
                <p className="flex items-start gap-2">
                  <MapPin
                    className="mt-0.5 h-4 w-4 shrink-0 text-slate-400"
                    aria-hidden="true"
                  />
                  <span className="min-w-0 break-words">{shop.address}</span>
                </p>
              ) : null}
              {shop.notes?.trim() ? (
                <p className="rounded-xl bg-slate-50 px-3 py-2 text-sm leading-6 break-words whitespace-pre-line text-slate-600">
                  {shop.notes}
                </p>
              ) : null}
            </div>
          </div>
          <button
            type="button"
            className="cc-btn cc-btn-secondary min-h-[40px] shrink-0 px-3 text-xs"
            onClick={() => onEdit(shop)}
            aria-label={`Edit shop ${shop.name}`}
          >
            <Pencil className="h-4 w-4" aria-hidden="true" />
            Edit
          </button>
        </div>
      </div>

      {/* KPI cards */}
      <div className="grid grid-cols-3 gap-2 px-4 py-4 sm:gap-3 sm:px-5">
        <div className="min-w-0 rounded-xl border border-slate-100 bg-slate-50/80 px-2.5 py-3 sm:px-3.5">
          <p className="text-[10px] font-semibold tracking-wide text-slate-500 uppercase sm:text-[11px]">
            Total Visits
          </p>
          <p className="mt-1 text-sm font-bold tracking-tight break-words text-slate-900 tabular-nums sm:text-xl">
            {visitCount}
          </p>
        </div>
        <div className="min-w-0 rounded-xl border border-slate-100 bg-slate-50/80 px-2.5 py-3 sm:px-3.5">
          <p className="text-[10px] font-semibold tracking-wide text-slate-500 uppercase sm:text-[11px]">
            Lifetime Spend
          </p>
          <p className="mt-1 text-sm font-bold tracking-tight break-words text-slate-900 tabular-nums sm:text-xl">
            {formatCurrency(lifetimeSpend, settings)}
          </p>
        </div>
        <div className="min-w-0 rounded-xl border border-slate-100 bg-slate-50/80 px-2.5 py-3 sm:px-3.5">
          <p className="text-[10px] font-semibold tracking-wide text-slate-500 uppercase sm:text-[11px]">
            Active Warranties
          </p>
          <p className="mt-1 text-sm font-bold tracking-tight break-words text-slate-900 tabular-nums sm:text-xl">
            {activeWarranties.length}
          </p>
        </div>
      </div>

      {/* Active warranties */}
      {activeWarranties.length > 0 ? (
        <div className="border-t border-slate-100 px-4 py-4 sm:px-5">
          <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
            <ShieldCheck className="h-4 w-4 shrink-0 text-violet-600" aria-hidden="true" />
            Active Warranties
          </h3>
          <ul className="mt-2.5 space-y-2">
            {activeWarranties.map((log) => {
              const vehicle = vehiclesById[log.vehicleId] ?? null;
              return (
                <li
                  key={log.id}
                  className="rounded-xl border border-violet-100 bg-violet-50/60 px-3 py-2.5"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-sm font-medium break-words text-slate-900">{log.title}</p>
                      <p className="mt-0.5 text-xs text-slate-600">
                        {vehicle?.name ?? 'Unknown vehicle'}
                        <span aria-hidden="true"> · </span>
                        <span className="tabular-nums">{formatDateLabel(log.date)}</span>
                      </p>
                    </div>
                    {log.warrantyExpiryDate ? (
                      <Badge tone="violet" icon={ShieldCheck}>
                        Until {formatDateLabel(log.warrantyExpiryDate)}
                      </Badge>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}

      {/* Visit history */}
      <div className="border-t border-slate-100 px-4 py-4 sm:px-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-slate-900">Visit History at this Shop</h3>
          <Link
            href="/service"
            className="inline-flex min-h-[36px] items-center gap-1 text-xs font-semibold text-sky-700 hover:text-sky-900 hover:underline"
          >
            View in Service History
            <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </div>

        {visits.length === 0 ? (
          <p className="mt-3 rounded-xl border border-dashed border-slate-200 px-3 py-4 text-sm leading-6 text-slate-500">
            No service visits linked to this shop yet. Log a visit and pick this shop to start
            building its history.
          </p>
        ) : (
          <ol className="mt-3 space-y-3">
            {visits.map(({ log, items }) => {
              const vehicle = vehiclesById[log.vehicleId] ?? null;
              const unit = vehicle?.distanceUnit ?? settings.defaultDistanceUnit;
              return (
                <li
                  key={log.id}
                  className="rounded-xl border border-slate-100 bg-slate-50/60 px-3 py-3"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-semibold break-words text-slate-900">
                        {log.title}
                      </p>
                      <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-slate-500">
                        <span className="font-medium text-slate-700">
                          {vehicle?.name ?? 'Unknown vehicle'}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">{formatDateLabel(log.date)}</span>
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">
                          {formatDistance(log.odometer, unit)}
                        </span>
                      </p>
                    </div>
                    <p className="shrink-0 text-sm font-bold text-slate-900 tabular-nums">
                      {formatCurrency(log.totalCost, settings)}
                    </p>
                  </div>
                  {items.length > 0 ? (
                    <ul className="mt-2 space-y-1 border-t border-slate-200/70 pt-2">
                      {items.map((item) => (
                        <li
                          key={item.id}
                          className="flex flex-wrap items-start justify-between gap-2 text-xs text-slate-600"
                        >
                          <span className="min-w-0 break-words">{item.name}</span>
                          <span className="shrink-0 font-medium text-slate-700 tabular-nums">
                            {formatCurrency(item.partsCost + item.laborCost, settings)}
                          </span>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </li>
              );
            })}
          </ol>
        )}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Price comparison card
// ---------------------------------------------------------------------------

interface ComparisonCardProps {
  row: ShopPriceComparisonRow;
  settings: AppSettings;
  knownShopIds: Set<string>;
  onOpenShop: (shopId: string) => void;
}

function ComparisonCard({ row, settings, knownShopIds, onOpenShop }: ComparisonCardProps) {
  const hasMultipleProviders = row.providers.length > 1;

  return (
    <article className="cc-card overflow-hidden">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 px-4 py-3.5 sm:px-5">
        <div className="min-w-0">
          <h3 className="text-base font-semibold tracking-tight break-words text-slate-900">
            {row.taskName}
          </h3>
          <p className="mt-0.5 text-xs text-slate-500">
            <span className="font-semibold text-slate-700 tabular-nums">{row.totalLogs}</span>{' '}
            logged {row.totalLogs === 1 ? 'occurrence' : 'occurrences'} across{' '}
            <span className="font-semibold text-slate-700 tabular-nums">
              {row.providers.length}
            </span>{' '}
            {row.providers.length === 1 ? 'provider' : 'providers'}
          </p>
        </div>
        <div className="min-w-0 text-left sm:text-right">
          {hasMultipleProviders ? (
            <>
              <p className="text-[11px] font-semibold tracking-wide text-slate-500 uppercase">
                Price Spread
              </p>
              <p className="mt-0.5 text-xs font-medium break-words text-slate-700 tabular-nums">
                Lowest avg {formatCurrency(row.lowestAverageCost, settings)}
                <span className="mx-1 text-slate-400">vs</span>
                Highest avg {formatCurrency(row.highestAverageCost, settings)}
              </p>
            </>
          ) : (
            <p className="text-xs font-medium text-slate-500">Single provider logged</p>
          )}
        </div>
      </div>

      <ul className="divide-y divide-slate-100">
        {row.providers.map((provider) => {
          const isLowest = hasMultipleProviders && provider.averageCost === row.lowestAverageCost;
          const canLink = Boolean(provider.shopId && knownShopIds.has(provider.shopId));
          return (
            <li
              key={provider.providerKey}
              className={`px-4 py-3 sm:px-5 ${isLowest ? 'bg-emerald-50/40' : ''}`}
            >
              <div className="grid grid-cols-2 gap-x-4 gap-y-2.5 sm:grid-cols-12 sm:items-center">
                <div className="col-span-2 min-w-0 sm:col-span-3">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {canLink && provider.shopId ? (
                      <Link
                        href={`/shops?shopId=${encodeURIComponent(provider.shopId)}`}
                        onClick={() => onOpenShop(provider.shopId!)}
                        className="text-sm font-semibold break-words text-sky-800 underline-offset-2 hover:underline"
                      >
                        {provider.providerName}
                      </Link>
                    ) : (
                      <span className="text-sm font-semibold break-words text-slate-900">
                        {provider.providerName}
                      </span>
                    )}
                    {provider.isDiy ? (
                      <Badge tone="emerald" icon={Hammer}>
                        DIY
                      </Badge>
                    ) : null}
                  </div>
                </div>

                <div className="min-w-0 sm:col-span-1">
                  <p className="text-[10px] font-semibold tracking-wide text-slate-500 uppercase">
                    Visits
                  </p>
                  <p className="text-sm font-medium text-slate-900 tabular-nums">
                    {provider.visitCount}
                  </p>
                </div>

                <div className="min-w-0 sm:col-span-3">
                  <p className="text-[10px] font-semibold tracking-wide text-slate-500 uppercase">
                    Avg Cost
                  </p>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <p className="text-sm font-bold text-slate-900 tabular-nums">
                      {formatCurrency(provider.averageCost, settings)}
                    </p>
                    {isLowest ? (
                      <span className="cc-chip border-emerald-200 bg-emerald-50 text-emerald-800">
                        Lowest avg
                      </span>
                    ) : null}
                  </div>
                </div>

                <div className="min-w-0 sm:col-span-2">
                  <p className="text-[10px] font-semibold tracking-wide text-slate-500 uppercase">
                    Min / Max
                  </p>
                  <p className="text-xs font-medium break-words text-slate-700 tabular-nums">
                    {formatCurrency(provider.minCost, settings)} –{' '}
                    {formatCurrency(provider.maxCost, settings)}
                  </p>
                </div>

                <div className="min-w-0 sm:col-span-3">
                  <p className="text-[10px] font-semibold tracking-wide text-slate-500 uppercase">
                    Last Paid
                  </p>
                  <p className="text-xs font-medium break-words text-slate-700 tabular-nums">
                    {formatCurrency(provider.lastCost, settings)}
                    <span className="mx-1 text-slate-400">·</span>
                    {formatDateLabel(provider.lastDate)}
                  </p>
                </div>
              </div>
            </li>
          );
        })}
      </ul>
    </article>
  );
}

// ---------------------------------------------------------------------------
// Loading skeleton
// ---------------------------------------------------------------------------

function ShopsSkeleton() {
  return (
    <LoadingRegion>
      <Skeleton className="h-16" />
      <div className="mt-5 grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="space-y-3 lg:col-span-5">
          {[0, 1, 2].map((key) => (
            <Skeleton key={key} className="h-44" />
          ))}
        </div>
        <div className="lg:col-span-7">
          <Skeleton className="h-80" />
        </div>
      </div>
    </LoadingRegion>
  );
}

// ---------------------------------------------------------------------------
// Page content
// ---------------------------------------------------------------------------

interface UnlinkedShopSuggestion {
  key: string;
  name: string;
  visitCount: number;
  totalSpend: number;
}

function ShopsContent() {
  const { vehicles, archivedVehicles, serviceLogsWithDetails, shops, settings, isLoading, error, refresh } =
    useCarCareData();
  const searchParams = useSearchParams();
  const router = useRouter();
  const today = useMemo(() => todayIsoDate(), []);

  const newParam = searchParams.get('new') === '1';
  const urlShopId = searchParams.get('shopId');
  const urlTab: ShopsTab = searchParams.get('tab') === 'compare' ? 'compare' : 'directory';

  const [tabChoice, setTabChoice] = useState<ShopsTab | null>(null);
  const activeTab: ShopsTab = tabChoice ?? urlTab;

  const [directoryQuery, setDirectoryQuery] = useState('');
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [selectedShopIdChoice, setSelectedShopIdChoice] = useState<string | null>(null);

  const [compareVehicleChoice, setCompareVehicleChoice] = useState<string | null>(null);
  const [compareQuery, setCompareQuery] = useState('');
  const [multiOnly, setMultiOnly] = useState(false);

  const [createOpen, setCreateOpen] = useState(false);
  const [createInitialName, setCreateInitialName] = useState('');
  const [editingShop, setEditingShop] = useState<ShopProfile | null>(null);
  const [favoritePendingId, setFavoritePendingId] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 4500);
    return () => clearTimeout(timer);
  }, [toast]);

  const notify = useCallback((message: string) => setToast(message), []);

  const allVehicles = useMemo(
    () => [...vehicles, ...archivedVehicles],
    [vehicles, archivedVehicles],
  );

  const vehiclesById = useMemo(() => {
    const map: Record<string, Vehicle> = {};
    for (const vehicle of allVehicles) map[vehicle.id] = vehicle;
    return map;
  }, [allVehicles]);

  // Per-shop summaries derived strictly from real logged service visits.
  const shopSummaries = useMemo(
    () =>
      [...shops]
        .sort(
          (a, b) =>
            Number(b.isFavorite) - Number(a.isFavorite) ||
            a.name.localeCompare(b.name) ||
            a.id.localeCompare(b.id),
        )
        .map((shop) => buildShopDetailSummary(shop, serviceLogsWithDetails, today)),
    [shops, serviceLogsWithDetails, today],
  );

  const filteredShopSummaries = useMemo(() => {
    const query = directoryQuery.trim().toLowerCase();
    return shopSummaries.filter(({ shop }) => {
      if (favoritesOnly && !shop.isFavorite) return false;
      if (!query) return true;
      const haystack = [shop.name, shop.specialty ?? '', shop.address ?? '', shop.notes ?? '']
        .join(' ')
        .toLowerCase();
      return haystack.includes(query);
    });
  }, [shopSummaries, directoryQuery, favoritesOnly]);

  const requestedShopId = selectedShopIdChoice ?? urlShopId;
  const selectedSummary = useMemo(
    () =>
      shopSummaries.find(({ shop }) => shop.id === requestedShopId) ??
      shopSummaries[0] ??
      null,
    [shopSummaries, requestedShopId],
  );

  // Unlinked plain-text shop names from service logs without a matching profile.
  const unlinkedShopSuggestions = useMemo<UnlinkedShopSuggestion[]>(() => {
    const knownIds = new Set(shops.map((shop) => shop.id));
    const knownNames = new Set(
      shops.map((shop) => normalizeShopText(shop.name)).filter((name) => name.length > 0),
    );
    const suggestions = new Map<string, UnlinkedShopSuggestion>();

    for (const { log } of serviceLogsWithDetails) {
      if (log.isDiy) continue;
      if (log.shopId && knownIds.has(log.shopId)) continue;
      const name = log.shopName?.trim() ?? '';
      if (!name) continue;
      const key = normalizeShopText(name);
      if (!key || knownNames.has(key)) continue;
      const existing = suggestions.get(key);
      if (existing) {
        existing.visitCount += 1;
        existing.totalSpend += log.totalCost;
      } else {
        suggestions.set(key, { key, name, visitCount: 1, totalSpend: log.totalCost });
      }
    }

    return Array.from(suggestions.values()).sort(
      (a, b) => b.visitCount - a.visitCount || a.name.localeCompare(b.name),
    );
  }, [shops, serviceLogsWithDetails]);

  // Price comparison (strictly computed from real logged line items).
  const comparisonVehicleId =
    compareVehicleChoice !== null &&
    (compareVehicleChoice === 'all' || vehicles.some((vehicle) => vehicle.id === compareVehicleChoice))
      ? compareVehicleChoice
      : 'all';

  const comparisonRows = useMemo(
    () =>
      computeShopPriceComparisons({
        shops,
        serviceLogsWithDetails,
        vehicleId: comparisonVehicleId === 'all' ? null : comparisonVehicleId,
      }),
    [shops, serviceLogsWithDetails, comparisonVehicleId],
  );

  const filteredComparisonRows = useMemo(() => {
    const query = compareQuery.trim().toLowerCase();
    return comparisonRows.filter((row) => {
      if (multiOnly && row.providers.length < 2) return false;
      if (query && !row.taskName.toLowerCase().includes(query)) return false;
      return true;
    });
  }, [comparisonRows, compareQuery, multiOnly]);

  const multiProviderCount = useMemo(
    () => comparisonRows.filter((row) => row.providers.length > 1).length,
    [comparisonRows],
  );

  const knownShopIds = useMemo(() => new Set(shops.map((shop) => shop.id)), [shops]);

  const hasDirectoryFilters = directoryQuery.trim() !== '' || favoritesOnly;
  const hasCompareFilters =
    comparisonVehicleId !== 'all' || compareQuery.trim() !== '' || multiOnly;

  const clearDirectoryFilters = () => {
    setDirectoryQuery('');
    setFavoritesOnly(false);
  };

  const clearCompareFilters = () => {
    setCompareVehicleChoice('all');
    setCompareQuery('');
    setMultiOnly(false);
  };

  const setTab = useCallback((tab: ShopsTab) => setTabChoice(tab), []);

  const handleTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, current: ShopsTab) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const next: ShopsTab = current === 'directory' ? 'compare' : 'directory';
    setTabChoice(next);
    if (typeof document !== 'undefined') {
      document.getElementById(`shops-tab-${next}`)?.focus();
    }
  };

  const cleanUrl = useMemo(() => {
    const params = new URLSearchParams();
    if (urlTab === 'compare') params.set('tab', 'compare');
    const shopId = selectedShopIdChoice ?? urlShopId;
    if (shopId) params.set('shopId', shopId);
    const query = params.toString();
    return query ? `/shops?${query}` : '/shops';
  }, [urlTab, selectedShopIdChoice, urlShopId]);

  const selectShop = useCallback((shopId: string) => {
    setSelectedShopIdChoice(shopId);
    if (typeof window !== 'undefined' && window.matchMedia('(max-width: 1023px)').matches) {
      window.requestAnimationFrame(() => {
        document.getElementById('shop-detail-panel')?.scrollIntoView({
          behavior: 'smooth',
          block: 'start',
        });
      });
    }
  }, []);

  const openCreate = useCallback((initialName = '') => {
    setCreateInitialName(initialName);
    setEditingShop(null);
    setCreateOpen(true);
  }, []);

  const openEdit = useCallback((shop: ShopProfile) => {
    setCreateOpen(false);
    setEditingShop(shop);
  }, []);

  const handleCloseCreate = useCallback(() => {
    setCreateOpen(false);
    setCreateInitialName('');
    if (newParam) router.replace(cleanUrl, { scroll: false });
  }, [newParam, router, cleanUrl]);

  const closeEdit = useCallback(() => setEditingShop(null), []);

  const handleSaved = useCallback(
    (saved: ShopProfile, mode: ShopSaveMode) => {
      setCreateOpen(false);
      setCreateInitialName('');
      setEditingShop(null);
      if (newParam) router.replace(cleanUrl, { scroll: false });
      setSelectedShopIdChoice(saved.id);
      setTabChoice('directory');
      notify(
        mode === 'created'
          ? `“${saved.name}” added to your shops.`
          : `“${saved.name}” updated.`,
      );
    },
    [newParam, router, cleanUrl, notify],
  );

  const handleToggleFavorite = useCallback(
    async (shop: ShopProfile) => {
      if (favoritePendingId) return;
      setFavoritePendingId(shop.id);
      try {
        await getRepositories().shops.update(shop.id, { isFavorite: !shop.isFavorite });
      } catch (err) {
        notify(getErrorMessage(err, 'Could not update favorite shop. Please try again.'));
      } finally {
        setFavoritePendingId((current) => (current === shop.id ? null : current));
      }
    },
    [favoritePendingId, notify],
  );

  const handleShopDeleted = useCallback((shopId: string) => {
    setSelectedShopIdChoice((current) => (current === shopId ? null : current));
  }, []);

  const handleOpenComparisonShop = useCallback((shopId: string) => {
    setSelectedShopIdChoice(shopId);
    setTabChoice('directory');
  }, []);

  const showCreateModal = (createOpen || newParam) && !isLoading;
  const effectiveInitialName = createOpen ? createInitialName : '';
  const tabs: Array<{ id: ShopsTab; label: string; icon: typeof Store; count: number }> = [
    { id: 'directory', label: 'Directory', icon: Store, count: shops.length },
    { id: 'compare', label: 'Price Comparison', icon: Scale, count: comparisonRows.length },
  ];

  return (
    <AppShell>
      <PageHeader
        title="Shops & Mechanics"
        description={PAGE_DESCRIPTION}
        actions={
          <button
            type="button"
            className="cc-btn cc-btn-primary"
            onClick={() => openCreate()}
            disabled={isLoading}
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            Add Shop
          </button>
        }
      />

      {isLoading ? (
        <ShopsSkeleton />
      ) : error ? (
        <ErrorNotice message={error} onRetry={() => void refresh()} />
      ) : (
        <div>
          {/* Tabs */}
          <div
            role="tablist"
            aria-label="Shop views"
            className="mb-5 inline-flex w-full max-w-md rounded-xl border border-slate-200 bg-white p-1 shadow-sm"
          >
            {tabs.map((tab) => {
              const active = activeTab === tab.id;
              const Icon = tab.icon;
              return (
                <button
                  key={tab.id}
                  id={`shops-tab-${tab.id}`}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  aria-controls={`shops-panel-${tab.id}`}
                  tabIndex={active ? 0 : -1}
                  onClick={() => setTab(tab.id)}
                  onKeyDown={(event) => handleTabKeyDown(event, tab.id)}
                  className={`flex min-h-[44px] flex-1 cursor-pointer items-center justify-center gap-2 rounded-lg px-3 text-sm font-semibold transition-colors ${
                    active
                      ? 'bg-sky-700 text-white shadow-sm'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                  {tab.label}
                  <span
                    aria-hidden="true"
                    className={`rounded-full px-1.5 py-0.5 text-[11px] font-semibold tabular-nums ${
                      active ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    {tab.count}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Directory tab */}
          {activeTab === 'directory' ? (
            <div
              id="shops-panel-directory"
              role="tabpanel"
              aria-labelledby="shops-tab-directory"
            >
              {/* Unlinked shop suggestions */}
              {unlinkedShopSuggestions.length > 0 ? (
                <section
                  aria-label="Unlinked shop suggestions"
                  className="cc-card mb-5 border-amber-200 bg-amber-50/60 p-4"
                >
                  <div className="flex items-start gap-3">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-100 text-amber-700 ring-1 ring-amber-200">
                      <Store className="h-4.5 w-4.5" aria-hidden="true" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <h2 className="text-sm font-semibold text-slate-900">
                        Save shops from your service history
                      </h2>
                      <p className="mt-0.5 text-xs leading-5 text-slate-600">
                        These shop names appear on your logged visits but don’t have a profile yet.
                        Save one to track visits, warranties, and price comparisons.
                      </p>
                      <ul className="mt-3 space-y-2">
                        {unlinkedShopSuggestions.map((suggestion) => (
                          <li
                            key={suggestion.key}
                            className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200/80 bg-white px-3 py-2.5"
                          >
                            <div className="min-w-0">
                              <p className="text-sm font-medium break-words text-slate-900">
                                {suggestion.name}
                              </p>
                              <p className="mt-0.5 text-xs text-slate-500">
                                <span className="tabular-nums">{suggestion.visitCount}</span>{' '}
                                {suggestion.visitCount === 1 ? 'visit' : 'visits'} ·{' '}
                                <span className="tabular-nums">
                                  {formatCurrency(suggestion.totalSpend, settings)}
                                </span>
                              </p>
                            </div>
                            <button
                              type="button"
                              className="cc-btn cc-btn-secondary min-h-[40px] shrink-0 px-3 text-xs"
                              onClick={() => openCreate(suggestion.name)}
                              aria-label={`Save profile for ${suggestion.name}`}
                            >
                              <Plus className="h-4 w-4" aria-hidden="true" />
                              Save Profile
                            </button>
                          </li>
                        ))}
                      </ul>
                    </div>
                  </div>
                </section>
              ) : null}

              {shops.length === 0 ? (
                <EmptyState
                  icon={Store}
                  title="No shops saved yet"
                  description="Add the shops, casas, or mechanics you trust. Each profile tracks visits, lifetime spend, active warranties, and how prices compare across providers — all from your real service history."
                >
                  <button
                    type="button"
                    className="cc-btn cc-btn-primary"
                    onClick={() => openCreate()}
                  >
                    <Plus className="h-4 w-4" aria-hidden="true" />
                    Add Your First Shop
                  </button>
                </EmptyState>
              ) : (
                <div>
                  {/* Directory filters */}
                  <section aria-label="Filter shops" className="cc-card mb-5 p-4">
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-12 sm:items-end">
                      <div className="sm:col-span-8">
                        <label htmlFor="shops-search" className="cc-label text-xs">
                          Search
                        </label>
                        <div className="relative">
                          <Search
                            className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400"
                            aria-hidden="true"
                          />
                          <input
                            id="shops-search"
                            type="search"
                            className="cc-input pl-9"
                            placeholder="Search name, specialty, address, or notes…"
                            value={directoryQuery}
                            onChange={(event) => setDirectoryQuery(event.target.value)}
                            autoComplete="off"
                          />
                        </div>
                      </div>
                      <div className="sm:col-span-4">
                        <label
                          htmlFor="shops-favorites-only"
                          className="flex min-h-[44px] cursor-pointer items-center gap-2.5 rounded-lg border border-slate-200 bg-slate-50/80 px-3 text-sm font-medium text-slate-700"
                        >
                          <input
                            id="shops-favorites-only"
                            type="checkbox"
                            checked={favoritesOnly}
                            onChange={(event) => setFavoritesOnly(event.target.checked)}
                            className="h-4.5 w-4.5 shrink-0 rounded border-slate-300 accent-sky-700"
                          />
                          <Star
                            className={`h-4 w-4 shrink-0 ${
                              favoritesOnly ? 'fill-amber-400 text-amber-500' : 'text-slate-400'
                            }`}
                            aria-hidden="true"
                          />
                          Favorites Only
                        </label>
                      </div>
                    </div>
                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                      <p>
                        Showing{' '}
                        <span className="font-semibold text-slate-800 tabular-nums">
                          {filteredShopSummaries.length}
                        </span>{' '}
                        of <span className="tabular-nums">{shops.length}</span>{' '}
                        {shops.length === 1 ? 'shop' : 'shops'}, favorites first.
                      </p>
                      {hasDirectoryFilters ? (
                        <button
                          type="button"
                          className="cc-btn cc-btn-ghost min-h-[36px] px-2.5 text-xs"
                          onClick={clearDirectoryFilters}
                        >
                          Clear filters
                        </button>
                      ) : null}
                    </div>
                  </section>

                  {/* Master-detail */}
                  <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
                    <section aria-label="Shop directory" className="min-w-0 lg:col-span-5">
                      {filteredShopSummaries.length === 0 ? (
                        <div className="cc-card px-5 py-8 text-center">
                          <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-100 text-slate-500">
                            <Search className="h-5 w-5" aria-hidden="true" />
                          </span>
                          <h2 className="mt-3 text-sm font-semibold text-slate-900">
                            No shops match these filters
                          </h2>
                          <p className="mx-auto mt-1 max-w-md text-sm leading-6 text-slate-600">
                            Try a different search term or turn off the Favorites Only filter.
                          </p>
                          <button
                            type="button"
                            className="cc-btn cc-btn-secondary mt-4"
                            onClick={clearDirectoryFilters}
                          >
                            Clear filters
                          </button>
                        </div>
                      ) : (
                        <ul className="space-y-3">
                          {filteredShopSummaries.map((summary) => (
                            <li key={summary.shop.id}>
                              <ShopCard
                                summary={summary}
                                isSelected={selectedSummary?.shop.id === summary.shop.id}
                                settings={settings}
                                favoritePending={favoritePendingId === summary.shop.id}
                                onSelect={selectShop}
                                onToggleFavorite={(shop) => void handleToggleFavorite(shop)}
                                onEdit={openEdit}
                                onShopDeleted={handleShopDeleted}
                                notify={notify}
                              />
                            </li>
                          ))}
                        </ul>
                      )}
                    </section>

                    <div className="min-w-0 lg:col-span-7">
                      {selectedSummary ? (
                        <ShopDetailPanel
                          summary={selectedSummary}
                          settings={settings}
                          vehiclesById={vehiclesById}
                          onEdit={openEdit}
                        />
                      ) : (
                        <div className="cc-card px-5 py-8 text-center text-sm text-slate-500">
                          Select a shop from the directory to see its details.
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div
              id="shops-panel-compare"
              role="tabpanel"
              aria-labelledby="shops-tab-compare"
            >
              {comparisonRows.length === 0 ? (
                <EmptyState
                  icon={ClipboardList}
                  title="No comparable line items yet"
                  description="Price comparisons are built only from real logged service line items — no estimates or fake prices. Log visits with line items at shops or DIY, and Car Care will compare what each provider actually charged."
                >
                  <Link href="/service" className="cc-btn cc-btn-primary">
                    <Plus className="h-4 w-4" aria-hidden="true" />
                    Log a Service Visit
                  </Link>
                </EmptyState>
              ) : (
                <div>
                  {/* Compare filters */}
                  <section aria-label="Filter price comparisons" className="cc-card mb-5 p-4">
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-12 sm:items-end">
                      <div className="sm:col-span-4">
                        <label htmlFor="compare-vehicle-filter" className="cc-label text-xs">
                          Vehicle
                        </label>
                        <select
                          id="compare-vehicle-filter"
                          className="cc-input"
                          value={comparisonVehicleId}
                          onChange={(event) => setCompareVehicleChoice(event.target.value)}
                        >
                          <option value="all">All Vehicles</option>
                          {vehicles.map((vehicle) => (
                            <option key={vehicle.id} value={vehicle.id}>
                              {vehicle.name}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="sm:col-span-5">
                        <label htmlFor="compare-search" className="cc-label text-xs">
                          Search task
                        </label>
                        <div className="relative">
                          <Search
                            className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400"
                            aria-hidden="true"
                          />
                          <input
                            id="compare-search"
                            type="search"
                            className="cc-input pl-9"
                            placeholder="Search task names, e.g. oil filter…"
                            value={compareQuery}
                            onChange={(event) => setCompareQuery(event.target.value)}
                            autoComplete="off"
                          />
                        </div>
                      </div>
                      <div className="sm:col-span-3">
                        <label
                          htmlFor="compare-multi-only"
                          className="flex min-h-[44px] cursor-pointer items-center gap-2.5 rounded-lg border border-slate-200 bg-slate-50/80 px-3 text-sm font-medium text-slate-700"
                        >
                          <input
                            id="compare-multi-only"
                            type="checkbox"
                            checked={multiOnly}
                            onChange={(event) => setMultiOnly(event.target.checked)}
                            className="h-4.5 w-4.5 shrink-0 rounded border-slate-300 accent-sky-700"
                          />
                          Compare 2+ providers only
                        </label>
                      </div>
                    </div>
                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                      <p>
                        Showing{' '}
                        <span className="font-semibold text-slate-800 tabular-nums">
                          {filteredComparisonRows.length}
                        </span>{' '}
                        of <span className="tabular-nums">{comparisonRows.length}</span>{' '}
                        {comparisonRows.length === 1 ? 'task' : 'tasks'} ·{' '}
                        <span className="font-semibold text-slate-800 tabular-nums">
                          {multiProviderCount}
                        </span>{' '}
                        with 2+ providers
                        {comparisonVehicleId !== 'all'
                          ? ` for ${
                              vehicles.find((vehicle) => vehicle.id === comparisonVehicleId)?.name ??
                              'this vehicle'
                            }`
                          : ' across your garage'}
                        .
                      </p>
                      {hasCompareFilters ? (
                        <button
                          type="button"
                          className="cc-btn cc-btn-ghost min-h-[36px] px-2.5 text-xs"
                          onClick={clearCompareFilters}
                        >
                          Clear filters
                        </button>
                      ) : null}
                    </div>
                  </section>

                  {filteredComparisonRows.length === 0 ? (
                    <div className="cc-card px-5 py-8 text-center">
                      <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-100 text-slate-500">
                        <Search className="h-5 w-5" aria-hidden="true" />
                      </span>
                      <h2 className="mt-3 text-sm font-semibold text-slate-900">
                        No price comparisons match
                      </h2>
                      <p className="mx-auto mt-1 max-w-md text-sm leading-6 text-slate-600">
                        Try a different vehicle, search term, or turn off the 2+ providers filter.
                      </p>
                      <button
                        type="button"
                        className="cc-btn cc-btn-secondary mt-4"
                        onClick={clearCompareFilters}
                      >
                        Clear filters
                      </button>
                    </div>
                  ) : (
                    <div className="space-y-4">
                      {filteredComparisonRows.map((row) => (
                        <ComparisonCard
                          key={row.taskKey}
                          row={row}
                          settings={settings}
                          knownShopIds={knownShopIds}
                          onOpenShop={handleOpenComparisonShop}
                        />
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Create modal (button, suggestion, or ?new=1) */}
      {showCreateModal ? (
        <ShopFormModal
          key={`create-${newParam && !createOpen ? 'param' : effectiveInitialName}`}
          open
          onClose={handleCloseCreate}
          initialName={effectiveInitialName || undefined}
          onSaved={handleSaved}
        />
      ) : null}

      {/* Edit modal */}
      {editingShop ? (
        <ShopFormModal
          key={`edit-${editingShop.id}`}
          open
          onClose={closeEdit}
          shop={editingShop}
          onSaved={handleSaved}
        />
      ) : null}

      {/* Toast */}
      {toast ? (
        <div role="status" aria-live="polite" className="cc-toast print:hidden">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" />
          <span className="min-w-0">{toast}</span>
        </div>
      ) : null}
    </AppShell>
  );
}

export default function ShopsPage() {
  return (
    <Suspense
      fallback={
        <AppShell>
          <PageHeader title="Shops & Mechanics" description={PAGE_DESCRIPTION} />
          <ShopsSkeleton />
        </AppShell>
      }
    >
      <ShopsContent />
    </Suspense>
  );
}
