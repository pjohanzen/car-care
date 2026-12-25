'use client';

import {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import {
  CarFront,
  Check,
  CheckCircle2,
  CircleAlert,
  Clock,
  Gauge,
  Info,
  Loader2,
  Pencil,
  Plus,
  Search,
  Settings,
  Sparkles,
  Trash2,
  TriangleAlert,
  Wrench,
  X,
  type LucideIcon,
} from 'lucide-react';
import { AppShell, PageHeader } from '@/components/layout/AppShell';
import { MaintenanceItemModal, type MaintenanceSaveMode } from '@/components/maintenance/MaintenanceItemModal';
import { EmptyState, ErrorNotice, LoadingRegion, Skeleton } from '@/components/ui/EmptyState';
import { Badge, StatusBadge } from '@/components/ui/StatusBadge';
import { getErrorMessage, useCarCareData } from '@/hooks/useCarCareData';
import { formatDistance, todayIsoDate } from '@/lib/domain/formatters';
import {
  MAINTENANCE_PRESETS,
  buildPresetMaintenanceItems,
  getDefaultPresetForVehicleType,
  type PresetKey,
} from '@/lib/domain/presets';
import { evaluateVehicleMaintenance } from '@/lib/domain/reminder-engine';
import { getRepositories } from '@/lib/repositories';
import type {
  DistanceUnit,
  MaintenanceCategory,
  MaintenanceEvaluation,
  MaintenanceItem,
  ReminderStatus,
  Vehicle,
} from '@/types/domain';

const PAGE_DESCRIPTION =
  'Dual-axis maintenance reminders — whichever comes first, odometer or calendar.';

const CATEGORY_LABELS: Record<MaintenanceCategory, string> = {
  fluid: 'Fluid',
  filter: 'Filter',
  brakes: 'Brakes',
  tires: 'Tires',
  electrical: 'Electrical',
  engine: 'Engine',
  drivetrain: 'Drivetrain',
  inspection: 'Inspection',
  other: 'Other',
};

const CATEGORY_ORDER: MaintenanceCategory[] = [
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

const STATUS_RANK: Record<ReminderStatus, number> = { OVERDUE: 0, DUE_SOON: 1, OK: 2 };

const PRESET_ORDER: PresetKey[] = ['car_gas_diesel', 'motorcycle', 'ev_hybrid'];

type StatusFilter = 'all' | ReminderStatus;
type CategoryFilter = 'all' | MaintenanceCategory;

interface EvaluatedRow {
  vehicle: Vehicle;
  evaluation: MaintenanceEvaluation;
}

/** `YYYY-MM-DD` (or ISO timestamp) → `Mar 21, 2027` without timezone drift. */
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

function pluralizeDays(days: number): string {
  const absolute = Math.abs(days);
  return `${absolute} ${absolute === 1 ? 'day' : 'days'}`;
}

/** Rough "days until due" so distance and date countdowns sort together. */
function urgencyKey(evaluation: MaintenanceEvaluation): number {
  const candidates: number[] = [];
  if (evaluation.remainingDays != null) candidates.push(evaluation.remainingDays);
  if (evaluation.remainingDistance != null) candidates.push(evaluation.remainingDistance / 30);
  if (candidates.length === 0) return Number.POSITIVE_INFINITY;
  return Math.min(...candidates);
}

function sortRows(a: EvaluatedRow, b: EvaluatedRow): number {
  const rank = STATUS_RANK[a.evaluation.status] - STATUS_RANK[b.evaluation.status];
  if (rank !== 0) return rank;
  const aKey = urgencyKey(a.evaluation);
  const bKey = urgencyKey(b.evaluation);
  if (aKey !== bKey) {
    const diff = aKey - bKey;
    if (!Number.isNaN(diff)) return diff;
  }
  const vehicleCompare = a.vehicle.name.localeCompare(b.vehicle.name);
  if (vehicleCompare !== 0) return vehicleCompare;
  return a.evaluation.item.name.localeCompare(b.evaluation.item.name);
}

function describeDistanceRemaining(remainingDistance: number | null, unit: DistanceUnit): string | null {
  if (remainingDistance == null) return null;
  const rounded = Math.round(remainingDistance);
  if (rounded < 0) return `${formatDistance(Math.abs(rounded), unit)} overdue`;
  if (rounded === 0) return 'Due now';
  return `${formatDistance(rounded, unit)} left`;
}

function describeTimeRemaining(remainingDays: number | null): string | null {
  if (remainingDays == null) return null;
  if (remainingDays < 0) return `${pluralizeDays(remainingDays)} overdue`;
  if (remainingDays === 0) return 'Due today';
  return `in ${pluralizeDays(remainingDays)}`;
}

function remainingTone(status: ReminderStatus | 'UNSET'): string {
  if (status === 'OVERDUE') return 'text-rose-700';
  if (status === 'DUE_SOON') return 'text-amber-700';
  if (status === 'OK') return 'text-slate-500';
  return 'text-slate-500';
}

// ---------------------------------------------------------------------------
// Presentational pieces
// ---------------------------------------------------------------------------

interface AxisCardProps {
  icon: LucideIcon;
  title: string;
  primaryText: string;
  dueText: string | null;
  remainingText: string | null;
  remainingClass: string;
  pausedText: string | null;
}

function AxisCard({
  icon: Icon,
  title,
  primaryText,
  dueText,
  remainingText,
  remainingClass,
  pausedText,
}: AxisCardProps) {
  return (
    <div className="min-w-0 rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2.5">
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5">
        <p className="flex items-center gap-1.5 text-[11px] font-semibold tracking-wide text-slate-500 uppercase">
          <Icon className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
          {title}
        </p>
        {remainingText ? (
          <span className={`text-xs font-semibold tabular-nums ${remainingClass}`}>{remainingText}</span>
        ) : null}
      </div>
      <p className="mt-1 text-sm font-medium text-slate-800 tabular-nums">{primaryText}</p>
      {dueText ? <p className="mt-0.5 text-xs text-slate-500 tabular-nums">{dueText}</p> : null}
      {pausedText ? (
        <p className="mt-1 flex items-start gap-1.5 text-xs leading-5 text-slate-500">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
          <span>{pausedText}</span>
        </p>
      ) : null}
    </div>
  );
}

interface StatusPillProps {
  active: boolean;
  label: string;
  count: number;
  onClick: () => void;
  tone: 'all' | ReminderStatus;
}

function StatusPill({ active, label, count, onClick, tone }: StatusPillProps) {
  const activeClass =
    tone === 'OVERDUE'
      ? 'border-rose-300 bg-rose-50 text-rose-800'
      : tone === 'DUE_SOON'
        ? 'border-amber-300 bg-amber-50 text-amber-800'
        : tone === 'OK'
          ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
          : 'border-sky-600 bg-sky-50 text-sky-800';
  const dotClass =
    tone === 'OVERDUE'
      ? 'bg-rose-500'
      : tone === 'DUE_SOON'
        ? 'bg-amber-500'
        : tone === 'OK'
          ? 'bg-emerald-500'
          : 'bg-sky-500';

  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={`inline-flex min-h-[40px] cursor-pointer items-center gap-1.5 rounded-full border px-3 text-xs font-semibold transition ${
        active
          ? activeClass
          : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:bg-slate-50'
      }`}
    >
      <span className={`h-2 w-2 shrink-0 rounded-full ${dotClass}`} aria-hidden="true" />
      {label}
      <span
        className={`rounded-full px-1.5 py-0.5 text-[11px] font-semibold tabular-nums ${
          active ? 'bg-white/80' : 'bg-slate-100 text-slate-600'
        }`}
      >
        {count}
      </span>
    </button>
  );
}

// ---------------------------------------------------------------------------
// Starter preset dialog
// ---------------------------------------------------------------------------

interface StarterPresetDialogProps {
  vehicle: Vehicle;
  existingItems: MaintenanceItem[];
  onClose: () => void;
  onApplied: (count: number, vehicle: Vehicle) => void;
}

function StarterPresetDialog({ vehicle, existingItems, onClose, onApplied }: StarterPresetDialogProps) {
  const [presetKey, setPresetKey] = useState<PresetKey>(() => getDefaultPresetForVehicleType(vehicle.type));
  const [setBaseline, setSetBaseline] = useState(true);
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const panelRef = useRef<HTMLDivElement>(null);
  const busyRef = useRef(false);
  const today = useMemo(() => todayIsoDate(), []);

  useEffect(() => {
    busyRef.current = applying;
  }, [applying]);

  useEffect(() => {
    const previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    panelRef.current?.focus();

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busyRef.current) {
        event.preventDefault();
        onClose();
      }
    };

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    document.addEventListener('keydown', handleKeyDown);

    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.body.style.overflow = previousOverflow;
      previouslyFocused?.focus?.();
    };
  }, [onClose]);

  const existingNames = useMemo(
    () =>
      new Set(
        existingItems
          .filter((item) => item.vehicleId === vehicle.id)
          .map((item) => item.name.trim().toLowerCase()),
      ),
    [existingItems, vehicle.id],
  );

  const preset = MAINTENANCE_PRESETS[presetKey];
  const newItemNames = preset.items
    .filter((item) => !existingNames.has(item.name.trim().toLowerCase()))
    .map((item) => item.name);
  const skippedCount = preset.items.length - newItemNames.length;

  const handleApply = async () => {
    if (applying || newItemNames.length === 0) return;
    setApplying(true);
    setError(null);
    try {
      const baseline = setBaseline ? { date: today, odometer: vehicle.currentOdometer } : {};
      const items = buildPresetMaintenanceItems(vehicle, presetKey, baseline).filter(
        (item) => !existingNames.has(item.name.trim().toLowerCase()),
      );
      if (items.length === 0) {
        setError('Every item in this preset is already on the schedule.');
        return;
      }
      await getRepositories().maintenance.bulkCreate(items);
      onApplied(items.length, vehicle);
    } catch (err) {
      setError(getErrorMessage(err, 'Could not apply the starter preset. Please try again.'));
    } finally {
      setApplying(false);
    }
  };

  const handleClose = () => {
    if (busyRef.current) return;
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4">
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-slate-900/50 backdrop-blur-sm"
        onClick={handleClose}
      />
      <div
        ref={panelRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="starter-preset-title"
        className="relative z-10 flex max-h-[92dvh] w-full max-w-xl flex-col overflow-hidden rounded-t-3xl bg-white shadow-2xl outline-none sm:rounded-2xl"
      >
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-4 sm:px-6">
          <div className="min-w-0">
            <h2 id="starter-preset-title" className="text-lg font-semibold tracking-tight text-slate-900">
              Apply Starter Preset
            </h2>
            <p className="mt-0.5 text-sm text-slate-600">
              Add a proven service schedule to {vehicle.name} in one click. Existing items are never
              duplicated.
            </p>
          </div>
          <button
            type="button"
            className="cc-icon-btn -mt-1 -mr-2 shrink-0"
            aria-label="Close starter preset dialog"
            onClick={handleClose}
            disabled={applying}
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-5 sm:px-6">
          {error ? (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800"
            >
              <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <p className="leading-6">{error}</p>
            </div>
          ) : null}

          <fieldset>
            <legend className="cc-label">Preset</legend>
            <div className="grid grid-cols-1 gap-2">
              {PRESET_ORDER.map((key) => {
                const option = MAINTENANCE_PRESETS[key];
                const checked = presetKey === key;
                return (
                  <label
                    key={key}
                    className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3 transition has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-sky-600 has-[:focus-visible]:ring-offset-2 ${
                      checked
                        ? 'border-sky-600 bg-sky-50/60 ring-2 ring-sky-600/20'
                        : 'border-slate-200 bg-white hover:border-slate-300'
                    }`}
                  >
                    <input
                      type="radio"
                      name="starter-preset"
                      value={key}
                      checked={checked}
                      onChange={() => setPresetKey(key)}
                      disabled={applying}
                      className="sr-only"
                    />
                    <span
                      aria-hidden="true"
                      className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${
                        checked ? 'border-sky-700 bg-sky-700' : 'border-slate-300 bg-white'
                      }`}
                    >
                      {checked ? <Check className="h-3 w-3 text-white" /> : null}
                    </span>
                    <span className="min-w-0">
                      <span className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-slate-900">{option.label}</span>
                        <span className="text-[11px] font-medium text-slate-500">
                          {option.items.length} items
                        </span>
                      </span>
                      <span className="mt-0.5 block text-xs leading-5 text-slate-600">
                        {option.description}
                      </span>
                    </span>
                  </label>
                );
              })}
            </div>
          </fieldset>

          <label
            htmlFor="starter-preset-baseline"
            className="flex cursor-pointer items-start gap-3 rounded-xl border border-slate-200 bg-slate-50/80 p-3"
          >
            <input
              id="starter-preset-baseline"
              type="checkbox"
              checked={setBaseline}
              onChange={(event) => setSetBaseline(event.target.checked)}
              disabled={applying}
              className="mt-0.5 h-5 w-5 shrink-0 rounded border-slate-300 accent-sky-700"
            />
            <span className="min-w-0">
              <span className="block text-sm font-medium text-slate-900">
                Start every countdown from today &amp; the current odometer
              </span>
              <span className="mt-0.5 block text-xs leading-5 text-slate-600">
                {setBaseline
                  ? `Each new item records last done as today at ${formatDistance(vehicle.currentOdometer, vehicle.distanceUnit)}, so reminders start fresh.`
                  : 'Leaves last-done values empty. Reminders stay paused until you record a baseline for each item.'}
              </span>
            </span>
          </label>

          <p className="flex items-start gap-2 rounded-xl border border-sky-200 bg-sky-50 px-3.5 py-2.5 text-xs leading-5 text-sky-900">
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-sky-700" aria-hidden="true" />
            <span>
              {newItemNames.length === 0
                ? `All ${preset.items.length} items in this preset are already on ${vehicle.name}’s schedule.`
                : `Adds ${newItemNames.length} new ${newItemNames.length === 1 ? 'item' : 'items'} to ${vehicle.name}${
                    skippedCount > 0 ? ` and skips ${skippedCount} already on the schedule` : ''
                  }.`}
            </span>
          </p>
        </div>

        <div className="flex flex-col-reverse gap-2 border-t border-slate-200 bg-slate-50 px-5 py-4 sm:flex-row sm:items-center sm:justify-end sm:px-6">
          <button type="button" className="cc-btn cc-btn-secondary" onClick={handleClose} disabled={applying}>
            Cancel
          </button>
          <button
            type="button"
            className="cc-btn cc-btn-primary"
            onClick={() => void handleApply()}
            disabled={applying || newItemNames.length === 0}
          >
            {applying ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <Sparkles className="h-4 w-4" aria-hidden="true" />
            )}
            {applying
              ? 'Applying…'
              : newItemNames.length === 0
                ? 'Nothing New to Add'
                : `Apply ${newItemNames.length} ${newItemNames.length === 1 ? 'Item' : 'Items'}`}
          </button>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Loading skeleton
// ---------------------------------------------------------------------------

function MaintenanceSkeleton() {
  return (
    <LoadingRegion>
      <Skeleton className="h-40" />
      <div className="mt-5 space-y-3">
        {[0, 1, 2].map((key) => (
          <Skeleton key={key} className="h-48" />
        ))}
      </div>
    </LoadingRegion>
  );
}

// ---------------------------------------------------------------------------
// Page content
// ---------------------------------------------------------------------------

function MaintenanceContent() {
  const { vehicles, maintenanceItems, settings, isLoading, error, refresh } = useCarCareData();
  const searchParams = useSearchParams();
  const today = useMemo(() => todayIsoDate(), []);

  const [vehicleChoice, setVehicleChoice] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');

  const [createOpen, setCreateOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<MaintenanceItem | null>(null);
  const [presetOpen, setPresetOpen] = useState(false);

  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 4500);
    return () => clearTimeout(timer);
  }, [toast]);

  const notify = useCallback((message: string) => setToast(message), []);

  const urlVehicleId = searchParams.get('vehicleId');
  const defaultVehicleId =
    urlVehicleId && vehicles.some((vehicle) => vehicle.id === urlVehicleId) ? urlVehicleId : 'all';
  const selectedVehicleId =
    vehicleChoice !== null &&
    (vehicleChoice === 'all' || vehicles.some((vehicle) => vehicle.id === vehicleChoice))
      ? vehicleChoice
      : defaultVehicleId;
  const selectedVehicle = vehicles.find((vehicle) => vehicle.id === selectedVehicleId) ?? null;

  // Every active item for the vehicle scope, evaluated and sorted most urgent first.
  const scopedVehicleRows = useMemo(() => {
    const scopeVehicles = selectedVehicle ? [selectedVehicle] : vehicles;
    const rows: EvaluatedRow[] = [];
    for (const vehicle of scopeVehicles) {
      const items = maintenanceItems.filter(
        (item) => item.vehicleId === vehicle.id && item.isActive,
      );
      if (items.length === 0) continue;
      for (const evaluation of evaluateVehicleMaintenance(items, vehicle, settings, today)) {
        rows.push({ vehicle, evaluation });
      }
    }
    return rows.sort(sortRows);
  }, [vehicles, selectedVehicle, maintenanceItems, settings, today]);

  const normalizedQuery = searchQuery.trim().toLowerCase();

  // Vehicle + category + search scope (before the status pill is applied) so the
  // pill counts always reflect the current vehicle, category, and search.
  const scopedRows = useMemo(() => {
    return scopedVehicleRows.filter(({ vehicle, evaluation }) => {
      if (categoryFilter !== 'all' && evaluation.item.category !== categoryFilter) return false;
      if (normalizedQuery) {
        const haystack = `${evaluation.item.name} ${evaluation.item.notes ?? ''} ${vehicle.name}`.toLowerCase();
        if (!haystack.includes(normalizedQuery)) return false;
      }
      return true;
    });
  }, [scopedVehicleRows, categoryFilter, normalizedQuery]);

  const counts = useMemo(() => {
    const result = { all: scopedRows.length, OVERDUE: 0, DUE_SOON: 0, OK: 0 };
    for (const row of scopedRows) {
      result[row.evaluation.status] += 1;
    }
    return result;
  }, [scopedRows]);

  const visibleRows = useMemo(
    () =>
      statusFilter === 'all'
        ? scopedRows
        : scopedRows.filter((row) => row.evaluation.status === statusFilter),
    [scopedRows, statusFilter],
  );

  const hasAnyItems = maintenanceItems.some((item) => item.isActive);
  const hasActiveFilters =
    statusFilter !== 'all' || categoryFilter !== 'all' || searchQuery.trim() !== '';
  const showVehicleBadge = selectedVehicleId === 'all';

  const clearFilters = () => {
    setStatusFilter('all');
    setCategoryFilter('all');
    setSearchQuery('');
  };

  const handleSaved = useCallback(
    (saved: MaintenanceItem, mode: MaintenanceSaveMode) => {
      setCreateOpen(false);
      setEditingItem(null);
      const vehicleName = vehicles.find((vehicle) => vehicle.id === saved.vehicleId)?.name;
      if (mode === 'created') {
        notify(`${saved.name}${vehicleName ? ` added to ${vehicleName}’s schedule` : ' added to the schedule'}.`);
      } else {
        notify(`${saved.name} updated.`);
      }
    },
    [vehicles, notify],
  );

  const handleConfirmDelete = useCallback(async (item: MaintenanceItem) => {
    setDeleteBusy(true);
    setDeleteError(null);
    try {
      await getRepositories().maintenance.delete(item.id);
      setPendingDeleteId(null);
      setToast(`${item.name} removed from the schedule.`);
    } catch (err) {
      setDeleteError(getErrorMessage(err, 'Could not delete this item. Please try again.'));
    } finally {
      setDeleteBusy(false);
    }
  }, []);

  const openCreate = () => setCreateOpen(true);
  const closeCreate = useCallback(() => setCreateOpen(false), []);
  const closeEdit = useCallback(() => setEditingItem(null), []);
  const closePreset = useCallback(() => setPresetOpen(false), []);

  return (
    <AppShell>
      <PageHeader
        title="Maintenance"
        description={PAGE_DESCRIPTION}
        actions={
          vehicles.length > 0 ? (
            <button type="button" className="cc-btn cc-btn-primary" onClick={openCreate}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              Add Schedule Item
            </button>
          ) : null
        }
      />

      {isLoading ? (
        <MaintenanceSkeleton />
      ) : error ? (
        <ErrorNotice message={error} onRetry={() => void refresh()} />
      ) : vehicles.length === 0 ? (
        <EmptyState
          icon={CarFront}
          title="Add a vehicle to start your maintenance schedule"
          description="Maintenance reminders are tracked per vehicle. Add a car, motorcycle, or EV to your garage — then create schedule items or apply a starter preset and Car Care will count down by distance and by date, whichever comes first."
        >
          <Link href="/garage?new=1" className="cc-btn cc-btn-primary">
            <Plus className="h-4 w-4" aria-hidden="true" />
            Add Your First Vehicle
          </Link>
          <Link href="/settings" className="cc-btn cc-btn-secondary">
            <Settings className="h-4 w-4" aria-hidden="true" />
            Load Sample Garage in Settings
          </Link>
        </EmptyState>
      ) : (
        <div>
          {/* Filters toolbar */}
          <section aria-label="Filter maintenance schedule" className="cc-card mb-5 p-4">
            <div className="grid grid-cols-1 gap-3 lg:grid-cols-12 lg:items-end">
              <div className="lg:col-span-4">
                <label htmlFor="maintenance-vehicle-filter" className="cc-label text-xs">
                  Vehicle
                </label>
                <select
                  id="maintenance-vehicle-filter"
                  className="cc-input"
                  value={selectedVehicleId}
                  onChange={(event) => setVehicleChoice(event.target.value)}
                >
                  <option value="all">All Vehicles</option>
                  {vehicles.map((vehicle) => (
                    <option key={vehicle.id} value={vehicle.id}>
                      {vehicle.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="lg:col-span-3">
                <label htmlFor="maintenance-category-filter" className="cc-label text-xs">
                  Category
                </label>
                <select
                  id="maintenance-category-filter"
                  className="cc-input"
                  value={categoryFilter}
                  onChange={(event) => setCategoryFilter(event.target.value as CategoryFilter)}
                >
                  <option value="all">All Categories</option>
                  {CATEGORY_ORDER.map((category) => (
                    <option key={category} value={category}>
                      {CATEGORY_LABELS[category]}
                    </option>
                  ))}
                </select>
              </div>

              <div className="lg:col-span-5">
                <label htmlFor="maintenance-search" className="cc-label text-xs">
                  Search
                </label>
                <div className="relative">
                  <Search
                    className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400"
                    aria-hidden="true"
                  />
                  <input
                    id="maintenance-search"
                    type="search"
                    className="cc-input pl-9"
                    placeholder="Search items, notes, or vehicles…"
                    value={searchQuery}
                    onChange={(event) => setSearchQuery(event.target.value)}
                    autoComplete="off"
                  />
                </div>
              </div>
            </div>

            <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
              <div
                className="flex flex-wrap items-center gap-1.5"
                role="group"
                aria-label="Filter by status"
              >
                <StatusPill
                  tone="all"
                  label="All"
                  count={counts.all}
                  active={statusFilter === 'all'}
                  onClick={() => setStatusFilter('all')}
                />
                <StatusPill
                  tone="OVERDUE"
                  label="Overdue"
                  count={counts.OVERDUE}
                  active={statusFilter === 'OVERDUE'}
                  onClick={() => setStatusFilter('OVERDUE')}
                />
                <StatusPill
                  tone="DUE_SOON"
                  label="Due Soon"
                  count={counts.DUE_SOON}
                  active={statusFilter === 'DUE_SOON'}
                  onClick={() => setStatusFilter('DUE_SOON')}
                />
                <StatusPill
                  tone="OK"
                  label="OK"
                  count={counts.OK}
                  active={statusFilter === 'OK'}
                  onClick={() => setStatusFilter('OK')}
                />
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {hasActiveFilters ? (
                  <button
                    type="button"
                    className="cc-btn cc-btn-ghost min-h-[40px] px-2.5 text-xs"
                    onClick={clearFilters}
                  >
                    Clear filters
                  </button>
                ) : null}
                {selectedVehicle ? (
                  <button
                    type="button"
                    className="cc-btn cc-btn-secondary min-h-[40px] px-3 text-xs"
                    onClick={() => setPresetOpen(true)}
                  >
                    <Sparkles className="h-4 w-4 text-sky-700" aria-hidden="true" />
                    Apply Starter Preset
                  </button>
                ) : null}
              </div>
            </div>
          </section>

          {/* Schedule list / empty states */}
          {!hasAnyItems ? (
            <EmptyState
              icon={Wrench}
              title={
                selectedVehicle
                  ? `${selectedVehicle.name} has no maintenance schedule yet`
                  : 'No maintenance schedule items yet'
              }
              description={
                selectedVehicle
                  ? `Apply a starter preset to fill ${selectedVehicle.name}’s schedule with proven intervals in one click, or add your own custom items with distance, calendar, or dual-axis intervals.`
                  : 'Choose a vehicle above to apply a starter preset in one click, or add your own custom schedule items with distance, calendar, or dual-axis intervals.'
              }
            >
              <button type="button" className="cc-btn cc-btn-primary" onClick={openCreate}>
                <Plus className="h-4 w-4" aria-hidden="true" />
                Add Schedule Item
              </button>
              {selectedVehicle ? (
                <button
                  type="button"
                  className="cc-btn cc-btn-secondary"
                  onClick={() => setPresetOpen(true)}
                >
                  <Sparkles className="h-4 w-4 text-sky-700" aria-hidden="true" />
                  Apply Starter Preset
                </button>
              ) : null}
            </EmptyState>
          ) : scopedVehicleRows.length === 0 ? (
            <div className="cc-card px-5 py-8 text-center">
              <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-100 text-slate-500">
                <Wrench className="h-5 w-5" aria-hidden="true" />
              </span>
              <h2 className="mt-3 text-sm font-semibold text-slate-900">
                No schedule items for {selectedVehicle ? selectedVehicle.name : 'your garage'}
              </h2>
              <p className="mx-auto mt-1 max-w-md text-sm leading-6 text-slate-600">
                Other vehicles have schedules. Switch the vehicle filter to view them, or add an item to{' '}
                {selectedVehicle ? selectedVehicle.name : 'this vehicle'}.
              </p>
              <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  className="cc-btn cc-btn-secondary"
                  onClick={() => setVehicleChoice('all')}
                >
                  View All Vehicles
                </button>
                <button type="button" className="cc-btn cc-btn-primary" onClick={openCreate}>
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  Add Schedule Item
                </button>
              </div>
            </div>
          ) : visibleRows.length === 0 ? (
            <div className="cc-card px-5 py-8 text-center">
              <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-100 text-slate-500">
                <Search className="h-5 w-5" aria-hidden="true" />
              </span>
              <h2 className="mt-3 text-sm font-semibold text-slate-900">No items match these filters</h2>
              <p className="mx-auto mt-1 max-w-md text-sm leading-6 text-slate-600">
                Try a different status, category, or search term to see more of your schedule.
              </p>
              <button type="button" className="cc-btn cc-btn-secondary mt-4" onClick={clearFilters}>
                Clear filters
              </button>
            </div>
          ) : (
            <>
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm text-slate-600">
                  Showing{' '}
                  <span className="font-semibold text-slate-900 tabular-nums">{visibleRows.length}</span>{' '}
                  of <span className="tabular-nums">{scopedRows.length}</span>{' '}
                  {scopedRows.length === 1 ? 'item' : 'items'}
                  {selectedVehicle ? ` for ${selectedVehicle.name}` : ' across your garage'} — most urgent
                  first.
                </p>
                <p className="flex items-center gap-1.5 text-xs text-slate-500">
                  <Info className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  Whichever comes first: odometer distance or calendar time.
                </p>
              </div>

              <ul className="cc-card divide-y divide-slate-100 overflow-hidden">
                {visibleRows.map(({ vehicle, evaluation }) => {
                  const { item } = evaluation;
                  const unit = vehicle.distanceUnit;

                  let triggerLabel: string | null = null;
                  if (evaluation.status !== 'OK') {
                    if (evaluation.triggerAxis === 'distance') triggerLabel = 'Distance due first';
                    else if (evaluation.triggerAxis === 'time') triggerLabel = 'Time due first';
                    else if (evaluation.triggerAxis === 'both') triggerLabel = 'Both due';
                  }

                  const distanceActive = item.intervalDistance != null;
                  const timeActive = item.intervalMonths != null;

                  const distancePrimary = distanceActive
                    ? `Every ${formatDistance(item.intervalDistance as number, unit)}`
                    : 'Not tracked by distance';
                  const distanceDue =
                    distanceActive && evaluation.nextDueOdometer != null
                      ? `Next due at ${formatDistance(evaluation.nextDueOdometer, unit)}`
                      : null;
                  const distanceRemaining = distanceActive
                    ? describeDistanceRemaining(evaluation.remainingDistance, unit)
                    : null;
                  const distancePaused =
                    distanceActive && evaluation.nextDueOdometer == null
                      ? `Add a last-done odometer to start the countdown (current: ${formatDistance(
                          vehicle.currentOdometer,
                          unit,
                        )}).`
                      : null;

                  const monthsValue = item.intervalMonths;
                  const timePrimary = timeActive
                    ? `Every ${monthsValue} ${monthsValue === 1 ? 'month' : 'months'}`
                    : 'Not tracked by time';
                  const timeDue =
                    timeActive && evaluation.nextDueDate != null
                      ? `Next due ${formatDateLabel(evaluation.nextDueDate)}`
                      : null;
                  const timeRemaining = timeActive ? describeTimeRemaining(evaluation.remainingDays) : null;
                  const timePaused =
                    timeActive && evaluation.nextDueDate == null
                      ? 'Add a last-done date to start the calendar countdown.'
                      : null;

                  const hasBaseline =
                    item.lastDoneDate != null || item.lastDoneOdometer != null;

                  return (
                    <li key={item.id} className="px-4 py-4 sm:px-5">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <h3 className="text-sm font-semibold text-slate-900 sm:text-base">
                              {item.name}
                            </h3>
                            <StatusBadge status={evaluation.status} />
                            {showVehicleBadge ? (
                              <Link
                                href={`/vehicles/${vehicle.id}`}
                                className="cc-chip border-slate-200 bg-slate-50 text-slate-700 transition hover:border-sky-300 hover:bg-sky-50 hover:text-sky-800"
                              >
                                {vehicle.name}
                              </Link>
                            ) : null}
                            {triggerLabel ? (
                              <Badge
                                tone={evaluation.status === 'OVERDUE' ? 'rose' : 'amber'}
                                icon={evaluation.status === 'OVERDUE' ? TriangleAlert : Clock}
                              >
                                {triggerLabel}
                              </Badge>
                            ) : null}
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500">
                            <span>{CATEGORY_LABELS[item.category] ?? 'Other'}</span>
                            {evaluation.estimatedDueDateFromUsage &&
                            evaluation.status !== 'OVERDUE' ? (
                              <>
                                <span aria-hidden="true">·</span>
                                <span>
                                  Est. due from daily usage:{' '}
                                  <span className="font-medium text-slate-700 tabular-nums">
                                    {formatDateLabel(evaluation.estimatedDueDateFromUsage)}
                                  </span>
                                </span>
                              </>
                            ) : null}
                          </div>
                          {item.notes?.trim() ? (
                            <p className="mt-1.5 text-sm leading-6 text-slate-600">{item.notes}</p>
                          ) : null}
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5">
                          <Link
                            href={`/service?new=1&vehicleId=${vehicle.id}&maintenanceItemId=${item.id}`}
                            className="cc-btn cc-btn-primary min-h-[40px] px-3 text-xs"
                          >
                            <Wrench className="h-4 w-4" aria-hidden="true" />
                            Log Service
                          </Link>
                          <button
                            type="button"
                            className="cc-btn cc-btn-secondary min-h-[40px] px-3 text-xs"
                            onClick={() => setEditingItem(item)}
                            aria-label={`Edit ${item.name}`}
                          >
                            <Pencil className="h-4 w-4" aria-hidden="true" />
                            Edit
                          </button>
                          <button
                            type="button"
                            className="cc-btn cc-btn-ghost min-h-[40px] px-2.5 text-xs text-rose-700 hover:bg-rose-50 hover:text-rose-800"
                            onClick={() => {
                              setPendingDeleteId(item.id);
                              setDeleteError(null);
                            }}
                            aria-label={`Delete ${item.name}`}
                          >
                            <Trash2 className="h-4 w-4" aria-hidden="true" />
                            Delete
                          </button>
                        </div>
                      </div>

                      {/* Dual-axis whichever-comes-first breakdown */}
                      <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                        <AxisCard
                          icon={Gauge}
                          title="Distance axis"
                          primaryText={distancePrimary}
                          dueText={distanceDue}
                          remainingText={distanceRemaining}
                          remainingClass={remainingTone(evaluation.distanceStatus)}
                          pausedText={distancePaused}
                        />
                        <AxisCard
                          icon={Clock}
                          title="Time axis"
                          primaryText={timePrimary}
                          dueText={timeDue}
                          remainingText={timeRemaining}
                          remainingClass={remainingTone(evaluation.timeStatus)}
                          pausedText={timePaused}
                        />
                      </div>

                      <p className="mt-2 text-[11px] text-slate-500 tabular-nums">
                        Last done:{' '}
                        <span className="font-medium text-slate-600">
                          {item.lastDoneDate ? formatDateLabel(item.lastDoneDate) : '—'}
                        </span>
                        {' · '}
                        <span className="font-medium text-slate-600">
                          {item.lastDoneOdometer != null
                            ? formatDistance(item.lastDoneOdometer, unit)
                            : '—'}
                        </span>
                        {hasBaseline ? null : (
                          <span className="text-slate-400"> (countdown paused until a baseline is set)</span>
                        )}
                      </p>

                      {/* Inline delete confirmation */}
                      {pendingDeleteId === item.id ? (
                        <div
                          role="alertdialog"
                          aria-label={`Delete ${item.name}`}
                          className="mt-3 rounded-xl border border-rose-200 bg-rose-50 p-3"
                        >
                          <p className="text-sm font-semibold text-slate-900">
                            Delete “{item.name}” from {vehicle.name}’s schedule?
                          </p>
                          <p className="mt-1 text-xs leading-5 text-slate-600">
                            Reminders for this item stop immediately. Past service visits stay in your
                            history.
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
                              onClick={() => void handleConfirmDelete(item)}
                              disabled={deleteBusy}
                            >
                              {deleteBusy ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                              ) : (
                                <Trash2 className="h-4 w-4" aria-hidden="true" />
                              )}
                              {deleteBusy ? 'Deleting…' : 'Delete Item'}
                            </button>
                            <button
                              type="button"
                              className="cc-btn cc-btn-secondary min-h-[40px] px-3 text-xs"
                              onClick={() => {
                                setPendingDeleteId(null);
                                setDeleteError(null);
                              }}
                              disabled={deleteBusy}
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </div>
      )}

      {/* Create modal */}
      {createOpen && vehicles.length > 0 ? (
        <MaintenanceItemModal
          open
          onClose={closeCreate}
          vehicles={vehicles}
          settings={settings}
          defaultVehicleId={selectedVehicle?.id}
          onSaved={handleSaved}
        />
      ) : null}

      {/* Edit modal */}
      {editingItem ? (
        <MaintenanceItemModal
          key={editingItem.id}
          open
          onClose={closeEdit}
          vehicles={vehicles}
          settings={settings}
          item={editingItem}
          onSaved={handleSaved}
        />
      ) : null}

      {/* Starter preset dialog */}
      {presetOpen && selectedVehicle ? (
        <StarterPresetDialog
          key={selectedVehicle.id}
          vehicle={selectedVehicle}
          existingItems={maintenanceItems}
          onClose={closePreset}
          onApplied={(count, vehicle) => {
            setPresetOpen(false);
            notify(
              `Added ${count} starter ${count === 1 ? 'item' : 'items'} to ${vehicle.name}’s schedule.`,
            );
          }}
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

export default function MaintenancePage() {
  return (
    <Suspense
      fallback={
        <AppShell>
          <PageHeader title="Maintenance" description={PAGE_DESCRIPTION} />
          <MaintenanceSkeleton />
        </AppShell>
      }
    >
      <MaintenanceContent />
    </Suspense>
  );
}
