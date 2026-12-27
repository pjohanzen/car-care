'use client';

import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  CarFront,
  CheckCircle2,
  CircleAlert,
  ClipboardCopy,
  Loader2,
  MapPin,
  Package,
  Pencil,
  Plus,
  Search,
  TriangleAlert,
  Trash2,
  Wallet,
} from 'lucide-react';
import { AppShell, PageHeader } from '@/components/layout/AppShell';
import {
  PART_CATEGORY_LABELS,
  PartFormModal,
  type PartSaveMode,
} from '@/components/parts/PartFormModal';
import { EmptyState, ErrorNotice, LoadingRegion, Skeleton } from '@/components/ui/EmptyState';
import { Badge, type BadgeTone } from '@/components/ui/StatusBadge';
import { getErrorMessage, useCarCareData } from '@/hooks/useCarCareData';
import { formatCurrency } from '@/lib/domain/formatters';
import { getRepositories } from '@/lib/repositories';
import type {
  AppSettings,
  PartCategory,
  PartInventoryItem,
  Vehicle,
} from '@/types/domain';

const PAGE_DESCRIPTION =
  'DIY spare parts, fluids, and filters with stock levels, reorder warnings, and costs.';

const CATEGORY_ORDER: PartCategory[] = [
  'oil_fluid',
  'filter',
  'brakes',
  'tires',
  'electrical',
  'wipers',
  'belts_hoses',
  'spark_plugs',
  'consumable',
  'other',
];

const QUICK_SPEC_LABELS: Record<string, string> = {
  oilViscosity: 'Oil Viscosity',
  oilCapacity: 'Oil Capacity',
  oilFilterPart: 'Oil Filter Part #',
  airFilterPart: 'Air Filter Part #',
  cabinFilterPart: 'Cabin Filter Part #',
  tireSizeFront: 'Front Tire Size',
  tireSizeRear: 'Rear Tire Size',
  batteryGroup: 'Battery Group',
  wiperSizeDriver: 'Wiper Size — Driver',
  wiperSizePassenger: 'Wiper Size — Passenger',
  wiperSizeRear: 'Wiper Size — Rear',
  bulbCodes: 'Bulb Codes',
};

function formatQty(value: number): string {
  const safe = Number.isFinite(value) ? value : 0;
  return safe.toLocaleString('en-US', { maximumFractionDigits: 3 });
}

function isLowStock(part: PartInventoryItem): boolean {
  return part.quantity <= part.minQuantity;
}

function partTotalValue(part: PartInventoryItem): number {
  return Math.round((part.quantity * part.unitCost + Number.EPSILON) * 100) / 100;
}

// ---------------------------------------------------------------------------
// Part card
// ---------------------------------------------------------------------------

interface PartCardProps {
  part: PartInventoryItem;
  vehicle: Vehicle | null;
  settings: AppSettings;
  onEdit: (part: PartInventoryItem) => void;
  onDeleted: (part: PartInventoryItem) => void;
}

function PartCard({ part, vehicle, settings, onEdit, onDeleted }: PartCardProps) {
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [adjusting, setAdjusting] = useState(false);
  const [stockError, setStockError] = useState<string | null>(null);

  const lowStock = isLowStock(part);
  const outOfStock = part.quantity === 0;
  const specField = part.quickSpecField?.trim() ?? '';
  const specLabel = specField ? (QUICK_SPEC_LABELS[specField] ?? specField) : '';
  const categoryLabel = PART_CATEGORY_LABELS[part.category] ?? part.category;
  const categoryTone: BadgeTone =
    part.category === 'oil_fluid'
      ? 'sky'
      : part.category === 'filter'
        ? 'violet'
        : part.category === 'brakes'
          ? 'rose'
          : 'slate';

  const handleAdjust = async (delta: -1 | 1) => {
    if (adjusting || deleting) return;
    setAdjusting(true);
    setStockError(null);
    try {
      await getRepositories().partsInventory.adjustQuantity(part.id, delta);
    } catch (err) {
      setStockError(getErrorMessage(err, 'Could not update stock. Please try again.'));
    } finally {
      setAdjusting(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (deleting) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      await getRepositories().partsInventory.delete(part.id);
      onDeleted(part);
    } catch (err) {
      setDeleteError(getErrorMessage(err, 'Could not delete this part. Please try again.'));
      setDeleting(false);
    }
  };

  return (
    <article
      className={`cc-card flex h-full flex-col overflow-hidden ${
        outOfStock ? 'border-rose-200' : lowStock ? 'border-amber-200' : ''
      }`}
    >
      <div className="flex-1 space-y-3 px-4 py-4 sm:px-5">
        {/* Name + stock badge */}
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-base font-semibold tracking-tight text-slate-900">{part.name}</h2>
            <div className="mt-1 flex flex-wrap items-center gap-1.5">
              {part.brand?.trim() ? (
                <span className="text-xs font-medium text-slate-500">{part.brand.trim()}</span>
              ) : null}
              {part.partNumber?.trim() ? (
                <span className="rounded-md border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-mono text-[11px] font-semibold tracking-wide text-slate-700">
                  {part.partNumber.trim()}
                </span>
              ) : null}
            </div>
          </div>
          {outOfStock ? (
            <Badge tone="rose" icon={CircleAlert} className="shrink-0">
              Out of stock
            </Badge>
          ) : lowStock ? (
            <Badge tone="amber" icon={TriangleAlert} className="shrink-0">
              Low Stock
            </Badge>
          ) : null}
        </div>

        {/* Category, scope, quick spec */}
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge tone={categoryTone}>{categoryLabel}</Badge>
          {part.vehicleId ? (
            vehicle ? (
              <Link
                href={`/vehicles/${part.vehicleId}`}
                className="cc-chip border-slate-200 bg-slate-50 text-slate-700 transition hover:border-sky-300 hover:bg-sky-50 hover:text-sky-800"
              >
                <CarFront className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                {vehicle.name}
              </Link>
            ) : (
              <Badge tone="sky" icon={CarFront}>
                Vehicle part
              </Badge>
            )
          ) : (
            <Badge tone="slate">Shared</Badge>
          )}
          {specField ? (
            part.vehicleId ? (
              <Link
                href={`/vehicles/${part.vehicleId}`}
                className="cc-chip border-sky-200 bg-sky-50 text-sky-800 transition hover:border-sky-300 hover:bg-sky-100"
              >
                <ClipboardCopy className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                Quick Spec: {specLabel}
              </Link>
            ) : (
              <span className="cc-chip border-sky-200 bg-sky-50 text-sky-800">
                <ClipboardCopy className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                Quick Spec: {specLabel}
              </span>
            )
          ) : null}
        </div>

        {/* Stock controls */}
        <div className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2.5">
          <div className="min-w-0">
            <p className="text-[11px] font-semibold tracking-wide text-slate-500 uppercase">
              In Stock
            </p>
            <p
              className={`mt-0.5 text-lg leading-6 font-bold tracking-tight tabular-nums ${
                outOfStock ? 'text-rose-700' : lowStock ? 'text-amber-800' : 'text-slate-900'
              }`}
            >
              {formatQty(part.quantity)} {part.unit}
            </p>
            <p className="mt-0.5 text-[11px] text-slate-500 tabular-nums">
              Reorder at {formatQty(part.minQuantity)} {part.unit}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              className="cc-btn cc-btn-secondary min-h-[40px] min-w-[44px] px-2.5 text-xs tabular-nums"
              onClick={() => void handleAdjust(-1)}
              disabled={part.quantity < 1 || adjusting || deleting}
              title={`Remove 1 ${part.unit} from ${part.name}`}
            >
              -1
            </button>
            <button
              type="button"
              className="cc-btn cc-btn-secondary min-h-[40px] min-w-[44px] px-2.5 text-xs tabular-nums"
              onClick={() => void handleAdjust(1)}
              disabled={adjusting || deleting}
              title={`Add 1 ${part.unit} to ${part.name}`}
            >
              +1
            </button>
          </div>
        </div>

        {stockError ? (
          <p role="alert" className="cc-error mt-0 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2">
            <CircleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span className="min-w-0">{stockError}</span>
          </p>
        ) : null}

        {/* Cost + storage */}
        <dl className="grid grid-cols-2 gap-3 text-xs">
          <div>
            <dt className="font-semibold tracking-wide text-slate-500 uppercase">Unit Cost</dt>
            <dd className="mt-0.5 font-semibold text-slate-900 tabular-nums">
              {formatCurrency(part.unitCost, settings)}
              <span className="font-normal text-slate-500"> / {part.unit}</span>
            </dd>
          </div>
          <div>
            <dt className="font-semibold tracking-wide text-slate-500 uppercase">Total Value</dt>
            <dd className="mt-0.5 font-semibold text-slate-900 tabular-nums">
              {formatCurrency(partTotalValue(part), settings)}
            </dd>
          </div>
          <div className="col-span-2">
            <dt className="font-semibold tracking-wide text-slate-500 uppercase">
              Storage Location
            </dt>
            <dd className="mt-0.5 flex items-start gap-1.5 font-medium text-slate-800">
              {part.storageLocation?.trim() ? (
                <>
                  <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
                  <span className="min-w-0 break-words">{part.storageLocation.trim()}</span>
                </>
              ) : (
                <span className="font-normal text-slate-400">Not set</span>
              )}
            </dd>
          </div>
        </dl>

        {part.notes?.trim() ? (
          <p className="rounded-xl bg-slate-50 px-3 py-2 text-xs leading-5 whitespace-pre-line text-slate-600">
            {part.notes.trim()}
          </p>
        ) : null}
      </div>

      {/* Footer actions */}
      <div className="flex items-center justify-end gap-1 border-t border-slate-100 bg-slate-50/60 px-4 py-2">
        <button
          type="button"
          className="cc-btn cc-btn-secondary min-h-[40px] px-3 text-xs"
          onClick={() => onEdit(part)}
          aria-label={`Edit part ${part.name}`}
          disabled={deleting}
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
          aria-label={`Delete part ${part.name}`}
          disabled={deleting}
        >
          <Trash2 className="h-4 w-4" aria-hidden="true" />
          Delete
        </button>
      </div>

      {/* Inline delete confirmation */}
      {confirming ? (
        <div
          role="alertdialog"
          aria-label={`Delete ${part.name}`}
          className="m-3 rounded-xl border border-rose-200 bg-rose-50 p-3 sm:m-4"
        >
          <p className="text-sm font-semibold text-slate-900">
            Delete “{part.name}” from your Parts Shelf?
          </p>
          <p className="mt-1 text-xs leading-5 text-slate-600">
            This removes the part and its stock record. Saved service visits keep their recorded
            part snapshots.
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
              {deleting ? 'Deleting…' : 'Delete Part'}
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
// Loading skeleton
// ---------------------------------------------------------------------------

function PartsSkeleton() {
  return (
    <LoadingRegion>
      <div className="mb-5 grid grid-cols-1 gap-3 sm:grid-cols-3">
        {[0, 1, 2].map((key) => (
          <Skeleton key={key} className="h-28" />
        ))}
      </div>
      <Skeleton className="mb-5 h-36" />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {[0, 1, 2].map((key) => (
          <Skeleton key={key} className="h-72" />
        ))}
      </div>
    </LoadingRegion>
  );
}

// ---------------------------------------------------------------------------
// Page content
// ---------------------------------------------------------------------------

function PartsContent() {
  const { vehicles, archivedVehicles, partsInventory, settings, isLoading, error, refresh } =
    useCarCareData();
  const searchParams = useSearchParams();
  const router = useRouter();

  const newParam = searchParams.get('new') === '1';
  const urlVehicleId = searchParams.get('vehicleId');

  const [vehicleChoice, setVehicleChoice] = useState<string | null>(null);
  const [categoryFilter, setCategoryFilter] = useState<'all' | PartCategory>('all');
  const [lowStockOnly, setLowStockOnly] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  const [createOpen, setCreateOpen] = useState(false);
  const [editingPart, setEditingPart] = useState<PartInventoryItem | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 4500);
    return () => clearTimeout(timer);
  }, [toast]);

  const notify = useCallback((message: string) => setToast(message), []);

  const defaultVehicleFilter =
    urlVehicleId && vehicles.some((vehicle) => vehicle.id === urlVehicleId)
      ? urlVehicleId
      : 'all';
  const selectedVehicleFilter =
    vehicleChoice !== null &&
    (vehicleChoice === 'all' ||
      vehicleChoice === 'shared' ||
      vehicles.some((vehicle) => vehicle.id === vehicleChoice))
      ? vehicleChoice
      : defaultVehicleFilter;
  const selectedVehicle =
    vehicles.find((vehicle) => vehicle.id === selectedVehicleFilter) ?? null;

  const vehiclesById = useMemo(() => {
    const map: Record<string, Vehicle> = {};
    for (const vehicle of vehicles) map[vehicle.id] = vehicle;
    for (const vehicle of archivedVehicles) map[vehicle.id] = vehicle;
    return map;
  }, [vehicles, archivedVehicles]);

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const lowStockCount = useMemo(
    () => partsInventory.filter((part) => isLowStock(part)).length,
    [partsInventory],
  );

  const stockValue = useMemo(
    () => partsInventory.reduce((sum, part) => sum + partTotalValue(part), 0),
    [partsInventory],
  );

  const filteredParts = useMemo(() => {
    return partsInventory.filter((part) => {
      if (selectedVehicleFilter === 'shared' && part.vehicleId) return false;
      if (
        selectedVehicleFilter !== 'all' &&
        selectedVehicleFilter !== 'shared' &&
        part.vehicleId !== selectedVehicleFilter
      ) {
        return false;
      }
      if (categoryFilter !== 'all' && part.category !== categoryFilter) return false;
      if (lowStockOnly && !isLowStock(part)) return false;
      if (normalizedQuery) {
        const haystack = [
          part.name,
          part.partNumber ?? '',
          part.brand ?? '',
          part.storageLocation ?? '',
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(normalizedQuery)) return false;
      }
      return true;
    });
  }, [partsInventory, selectedVehicleFilter, categoryFilter, lowStockOnly, normalizedQuery]);

  const hasFilters =
    selectedVehicleFilter !== 'all' ||
    categoryFilter !== 'all' ||
    lowStockOnly ||
    normalizedQuery !== '';

  const clearFilters = () => {
    setVehicleChoice('all');
    setCategoryFilter('all');
    setLowStockOnly(false);
    setSearchQuery('');
  };

  const urlVehicleIdForClean =
    selectedVehicleFilter !== 'all' && selectedVehicleFilter !== 'shared'
      ? selectedVehicleFilter
      : null;
  const cleanUrl = useMemo(
    () => (urlVehicleIdForClean ? `/parts?vehicleId=${encodeURIComponent(urlVehicleIdForClean)}` : '/parts'),
    [urlVehicleIdForClean],
  );

  const handleCloseCreate = useCallback(() => {
    setCreateOpen(false);
    if (newParam) router.replace(cleanUrl, { scroll: false });
  }, [newParam, router, cleanUrl]);

  const closeEdit = useCallback(() => setEditingPart(null), []);
  const openEdit = useCallback((part: PartInventoryItem) => setEditingPart(part), []);
  const openCreate = useCallback(() => setCreateOpen(true), []);

  const handleSaved = useCallback(
    (saved: PartInventoryItem, mode: PartSaveMode) => {
      setCreateOpen(false);
      setEditingPart(null);
      if (newParam) router.replace(cleanUrl, { scroll: false });
      notify(
        mode === 'created'
          ? `“${saved.name}” added to your Parts Shelf.`
          : `“${saved.name}” updated.`,
      );
    },
    [newParam, router, cleanUrl, notify],
  );

  const handleDeleted = useCallback(
    (part: PartInventoryItem) => notify(`“${part.name}” removed from your Parts Shelf.`),
    [notify],
  );

  const loading = isLoading;
  const showCreateModal = (createOpen || newParam) && !loading && !error;

  return (
    <AppShell>
      <PageHeader
        title="Parts Shelf"
        description={PAGE_DESCRIPTION}
        actions={
          <button
            type="button"
            className="cc-btn cc-btn-primary"
            onClick={openCreate}
            disabled={loading}
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            Add Part
          </button>
        }
      />

      {loading ? (
        <PartsSkeleton />
      ) : error ? (
        <ErrorNotice message={error} onRetry={() => void refresh()} />
      ) : partsInventory.length === 0 ? (
        <EmptyState
          icon={Package}
          title="Your Parts Shelf is empty"
          description="Add the oils, filters, fluids, and spare parts you keep on hand. Car Care tracks stock levels, warns you before you run out, and deducts parts automatically when you log a DIY visit."
        >
          <button type="button" className="cc-btn cc-btn-primary" onClick={openCreate}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            Add Your First Part
          </button>
          <Link href="/service" className="cc-btn cc-btn-secondary">
            <ClipboardCopy className="h-4 w-4" aria-hidden="true" />
            View Service History
          </Link>
        </EmptyState>
      ) : (
        <div>
          {/* Summary KPI cards */}
          <section
            aria-label="Parts shelf summary"
            className="mb-5 grid grid-cols-1 gap-3 sm:grid-cols-3"
          >
            <div className="cc-card p-4">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-semibold tracking-wide text-slate-500 uppercase">
                  Total Parts
                </p>
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-sky-50 text-sky-700 ring-1 ring-sky-100">
                  <Package className="h-4 w-4" aria-hidden="true" />
                </span>
              </div>
              <p className="mt-2 text-2xl font-bold tracking-tight text-slate-900 tabular-nums">
                {partsInventory.length}
              </p>
              <p className="mt-0.5 text-xs text-slate-500">SKUs tracked</p>
            </div>

            <div className="cc-card p-4">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-semibold tracking-wide text-slate-500 uppercase">
                  Stock Value
                </p>
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-emerald-50 text-emerald-700 ring-1 ring-emerald-100">
                  <Wallet className="h-4 w-4" aria-hidden="true" />
                </span>
              </div>
              <p className="mt-2 text-2xl font-bold tracking-tight text-slate-900 tabular-nums">
                {formatCurrency(stockValue, settings)}
              </p>
              <p className="mt-0.5 text-xs text-slate-500">Current on-hand value</p>
            </div>

            <div
              className={`cc-card p-4 ${lowStockCount > 0 ? 'border-amber-200 bg-amber-50/60' : ''}`}
            >
              <div className="flex items-center justify-between gap-2">
                <p
                  className={`text-xs font-semibold tracking-wide uppercase ${
                    lowStockCount > 0 ? 'text-amber-800' : 'text-slate-500'
                  }`}
                >
                  Low Stock Items
                </p>
                <span
                  className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ring-1 ${
                    lowStockCount > 0
                      ? 'bg-amber-100 text-amber-800 ring-amber-200'
                      : 'bg-slate-100 text-slate-600 ring-slate-200'
                  }`}
                >
                  <TriangleAlert className="h-4 w-4" aria-hidden="true" />
                </span>
              </div>
              <p
                className={`mt-2 text-2xl font-bold tracking-tight tabular-nums ${
                  lowStockCount > 0 ? 'text-amber-800' : 'text-slate-900'
                }`}
              >
                {lowStockCount}
              </p>
              <p
                className={`mt-0.5 text-xs ${
                  lowStockCount > 0 ? 'text-amber-800/80' : 'text-slate-500'
                }`}
              >
                {lowStockCount > 0 ? 'At or below reorder threshold' : 'All stock levels healthy'}
              </p>
            </div>
          </section>

          {/* Filters toolbar */}
          <section aria-label="Filter parts" className="cc-card mb-5 p-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-12 lg:items-end">
              <div className="lg:col-span-3">
                <label htmlFor="parts-vehicle-filter" className="cc-label text-xs">
                  Vehicle
                </label>
                <select
                  id="parts-vehicle-filter"
                  className="cc-input"
                  value={selectedVehicleFilter}
                  onChange={(event) => setVehicleChoice(event.target.value)}
                >
                  <option value="all">All Parts</option>
                  <option value="shared">Shared / Garage-Wide</option>
                  {vehicles.map((vehicle) => (
                    <option key={vehicle.id} value={vehicle.id}>
                      {vehicle.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="lg:col-span-3">
                <label htmlFor="parts-category-filter" className="cc-label text-xs">
                  Category
                </label>
                <select
                  id="parts-category-filter"
                  className="cc-input"
                  value={categoryFilter}
                  onChange={(event) =>
                    setCategoryFilter(event.target.value as 'all' | PartCategory)
                  }
                >
                  <option value="all">All Categories</option>
                  {CATEGORY_ORDER.map((category) => (
                    <option key={category} value={category}>
                      {PART_CATEGORY_LABELS[category]}
                    </option>
                  ))}
                </select>
              </div>

              <div className="lg:col-span-6">
                <label htmlFor="parts-search" className="cc-label text-xs">
                  Search
                </label>
                <div className="relative">
                  <Search
                    className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400"
                    aria-hidden="true"
                  />
                  <input
                    id="parts-search"
                    type="search"
                    className="cc-input pl-9"
                    placeholder="Search names, part numbers, brands, or storage locations…"
                    value={searchQuery}
                    onChange={(event) => setSearchQuery(event.target.value)}
                    autoComplete="off"
                  />
                </div>
              </div>
            </div>

            <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  aria-pressed={lowStockOnly}
                  onClick={() => setLowStockOnly((previous) => !previous)}
                  className={`inline-flex min-h-[40px] cursor-pointer items-center gap-1.5 rounded-full border px-3 text-xs font-semibold transition ${
                    lowStockOnly
                      ? 'border-amber-300 bg-amber-50 text-amber-800'
                      : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:bg-slate-50'
                  }`}
                >
                  <TriangleAlert className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  Low Stock Only
                  <span
                    className={`rounded-full px-1.5 py-0.5 text-[11px] font-semibold tabular-nums ${
                      lowStockOnly ? 'bg-white/80' : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    {lowStockCount}
                  </span>
                </button>
                {hasFilters ? (
                  <button
                    type="button"
                    className="cc-btn cc-btn-ghost min-h-[40px] px-2.5 text-xs"
                    onClick={clearFilters}
                  >
                    Clear filters
                  </button>
                ) : null}
              </div>
              <p className="text-xs text-slate-500">
                Showing{' '}
                <span className="font-semibold text-slate-800 tabular-nums">
                  {filteredParts.length}
                </span>{' '}
                of <span className="tabular-nums">{partsInventory.length}</span>{' '}
                {partsInventory.length === 1 ? 'part' : 'parts'}
                {selectedVehicle
                  ? ` for ${selectedVehicle.name}`
                  : selectedVehicleFilter === 'shared'
                    ? ' shared garage-wide'
                    : ' across your garage'}
                .
              </p>
            </div>
          </section>

          {filteredParts.length === 0 ? (
            <div className="cc-card px-5 py-8 text-center">
              <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-100 text-slate-500">
                <Search className="h-5 w-5" aria-hidden="true" />
              </span>
              <h2 className="mt-3 text-sm font-semibold text-slate-900">No parts match these filters</h2>
              <p className="mx-auto mt-1 max-w-md text-sm leading-6 text-slate-600">
                Try a different vehicle, category, or search term to see more of your parts shelf.
              </p>
              <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                <button type="button" className="cc-btn cc-btn-secondary" onClick={clearFilters}>
                  Clear filters
                </button>
              </div>
            </div>
          ) : (
            <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {filteredParts.map((part) => (
                <li key={part.id}>
                  <PartCard
                    part={part}
                    vehicle={part.vehicleId ? (vehiclesById[part.vehicleId] ?? null) : null}
                    settings={settings}
                    onEdit={openEdit}
                    onDeleted={handleDeleted}
                  />
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* Create modal (button or ?new=1) */}
      {showCreateModal ? (
        <PartFormModal
          open
          onClose={handleCloseCreate}
          vehicles={vehicles}
          settings={settings}
          defaultVehicleId={selectedVehicle?.id}
          onSaved={handleSaved}
        />
      ) : null}

      {/* Edit modal */}
      {editingPart ? (
        <PartFormModal
          key={editingPart.id}
          open
          onClose={closeEdit}
          vehicles={vehicles}
          settings={settings}
          part={editingPart}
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

export default function PartsPage() {
  return (
    <Suspense
      fallback={
        <AppShell>
          <PageHeader title="Parts Shelf" description={PAGE_DESCRIPTION} />
          <PartsSkeleton />
        </AppShell>
      }
    >
      <PartsContent />
    </Suspense>
  );
}
