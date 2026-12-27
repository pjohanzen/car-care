'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import {
  Archive,
  ArchiveRestore,
  ArrowLeft,
  CalendarClock,
  CheckCircle2,
  ChevronRight,
  CircleAlert,
  ClipboardList,
  Fuel,
  Gauge,
  Info,
  Loader2,
  Pencil,
  Printer,
  ShieldCheck,
  Trash2,
  TriangleAlert,
  Wrench,
  type LucideIcon,
} from 'lucide-react';
import { AppShell } from '@/components/layout/AppShell';
import { QuickSpecsCard } from '@/components/garage/QuickSpecsCard';
import { VEHICLE_TYPE_META } from '@/components/garage/VehicleCard';
import { VehicleFormModal } from '@/components/garage/VehicleFormModal';
import { VehicleModsSection } from '@/components/mods/VehicleModsSection';
import { EmptyState, ErrorNotice, LoadingRegion, Skeleton } from '@/components/ui/EmptyState';
import { Badge, StatusBadge } from '@/components/ui/StatusBadge';
import { getErrorMessage, useVehicleDetails } from '@/hooks/useCarCareData';
import { formatDistance, todayIsoDate } from '@/lib/domain/formatters';
import { getPhLtoRenewalSchedule } from '@/lib/domain/lto-helper';
import { evaluateVehicleMaintenance } from '@/lib/domain/reminder-engine';
import { getRepositories } from '@/lib/repositories';
import type {
  DistanceUnit,
  MaintenanceCategory,
  MaintenanceEvaluation,
  ReminderStatus,
  Vehicle,
} from '@/types/domain';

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

const STATUS_RANK: Record<ReminderStatus, number> = { OVERDUE: 0, DUE_SOON: 1, OK: 2 };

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

function describeMaintenanceDue(evaluation: MaintenanceEvaluation, unit: DistanceUnit): string {
  const parts: string[] = [];
  if (evaluation.nextDueOdometer != null) parts.push(formatDistance(evaluation.nextDueOdometer, unit));
  if (evaluation.nextDueDate) parts.push(formatDateLabel(evaluation.nextDueDate));
  const first = parts[0];
  const second = parts[1];
  if (first && second) return `${first} or ${second}`;
  return first ?? 'No interval set';
}

function describeMaintenanceRemaining(evaluation: MaintenanceEvaluation, unit: DistanceUnit): string {
  const segments: string[] = [];
  const distanceRelevant = evaluation.triggerAxis === 'distance' || evaluation.triggerAxis === 'both';
  const timeRelevant = evaluation.triggerAxis === 'time' || evaluation.triggerAxis === 'both';

  if (distanceRelevant && evaluation.remainingDistance != null) {
    const remaining = Math.round(evaluation.remainingDistance);
    if (remaining < 0) segments.push(`${formatDistance(Math.abs(remaining), unit)} overdue`);
    else if (remaining === 0) segments.push('due now');
    else segments.push(`in ${formatDistance(remaining, unit)}`);
  }

  if (timeRelevant && evaluation.remainingDays != null) {
    if (evaluation.remainingDays < 0) segments.push(`${pluralizeDays(evaluation.remainingDays)} overdue`);
    else if (evaluation.remainingDays === 0) segments.push('due today');
    else segments.push(`in ${pluralizeDays(evaluation.remainingDays)}`);
  }

  return segments.join(' · ');
}

function urgencyKey(evaluation: MaintenanceEvaluation): number {
  const candidates: number[] = [];
  if (evaluation.remainingDays != null) candidates.push(evaluation.remainingDays);
  if (evaluation.remainingDistance != null) candidates.push(evaluation.remainingDistance / 30);
  if (candidates.length === 0) return Number.POSITIVE_INFINITY;
  return Math.min(...candidates);
}

function sortEvaluations(evaluations: MaintenanceEvaluation[]): MaintenanceEvaluation[] {
  return [...evaluations].sort((a, b) => {
    const rank = STATUS_RANK[a.status] - STATUS_RANK[b.status];
    if (rank !== 0) return rank;
    const aKey = urgencyKey(a);
    const bKey = urgencyKey(b);
    if (aKey !== bKey) {
      const diff = aKey - bKey;
      if (!Number.isNaN(diff)) return diff;
    }
    return a.item.name.localeCompare(b.item.name);
  });
}

// ---------------------------------------------------------------------------
// Odometer panel (inline update)
// ---------------------------------------------------------------------------

function OdometerPanel({ vehicle }: { vehicle: Vehicle }) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [success, setSuccess] = useState<string | null>(null);

  const toggleOpen = () => {
    setOpen((previous) => !previous);
    setError(null);
    setSuccess(null);
    setValue('');
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSuccess(null);

    const raw = value.trim();
    const parsed = Number(raw);
    if (raw === '' || !Number.isFinite(parsed)) {
      setError('Enter a valid odometer reading.');
      return;
    }
    if (parsed < 0) {
      setError('Odometer reading cannot be negative.');
      return;
    }
    if (parsed < vehicle.currentOdometer) {
      setError(
        `New reading must be at least the current odometer (${formatDistance(
          vehicle.currentOdometer,
          vehicle.distanceUnit,
        )}). Use Edit Vehicle to correct a wrong entry.`,
      );
      return;
    }

    setSaving(true);
    setError(null);
    try {
      const updated = await getRepositories().vehicles.updateOdometer(vehicle.id, parsed);
      setSuccess(`Odometer updated to ${formatDistance(updated.currentOdometer, updated.distanceUnit)}.`);
      setValue('');
      setOpen(false);
    } catch (err) {
      setError(getErrorMessage(err, 'Could not update the odometer. Please try again.'));
    } finally {
      setSaving(false);
    }
  };

  const dailyUsage =
    vehicle.estimatedDailyUsage != null && vehicle.estimatedDailyUsage > 0
      ? `${formatDistance(vehicle.estimatedDailyUsage, vehicle.distanceUnit)} per day`
      : null;

  return (
    <div className="mt-4 rounded-2xl border border-slate-200 bg-slate-50/80 p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[11px] font-semibold tracking-wide text-slate-500 uppercase">
            Current odometer
          </p>
          <p className="mt-1 text-3xl font-bold tracking-tight text-slate-900 tabular-nums sm:text-4xl">
            {formatDistance(vehicle.currentOdometer, vehicle.distanceUnit)}
          </p>
          <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500">
            <span>Updated {formatDateLabel(vehicle.odometerUpdatedAt)}</span>
            {dailyUsage ? (
              <>
                <span aria-hidden="true">·</span>
                <span>Est. usage {dailyUsage}</span>
              </>
            ) : null}
          </p>
        </div>
        <button
          type="button"
          onClick={toggleOpen}
          aria-expanded={open}
          aria-controls="hub-odometer-form"
          className="cc-btn cc-btn-secondary shrink-0 px-3 text-xs"
        >
          <Gauge className="h-4 w-4" aria-hidden="true" />
          {open ? 'Close' : 'Update Odometer'}
        </button>
      </div>

      {open ? (
        <form
          id="hub-odometer-form"
          onSubmit={handleSubmit}
          noValidate
          className="mt-4 space-y-2.5 border-t border-slate-200 pt-4"
        >
          <label htmlFor="hub-odometer-input" className="cc-label text-xs">
            New odometer reading ({vehicle.distanceUnit})
          </label>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-start">
            <div className="min-w-0 flex-1">
              <input
                id="hub-odometer-input"
                type="number"
                inputMode="decimal"
                step="any"
                min={0}
                autoFocus
                value={value}
                onChange={(event) => {
                  setValue(event.target.value);
                  if (error) setError(null);
                }}
                className="cc-input tabular-nums"
                placeholder={`Current: ${vehicle.currentOdometer}`}
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? 'hub-odometer-error' : 'hub-odometer-hint'}
                disabled={saving}
              />
            </div>
            <div className="flex gap-2">
              <button type="submit" className="cc-btn cc-btn-primary flex-1 px-3.5 sm:flex-none" disabled={saving}>
                {saving ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                )}
                {saving ? 'Saving…' : 'Save Reading'}
              </button>
              <button
                type="button"
                onClick={toggleOpen}
                className="cc-btn cc-btn-secondary px-3"
                disabled={saving}
              >
                Cancel
              </button>
            </div>
          </div>
          {error ? (
            <p id="hub-odometer-error" role="alert" className="cc-error">
              <CircleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="min-w-0">{error}</span>
            </p>
          ) : (
            <p id="hub-odometer-hint" className="cc-hint">
              Enter the latest reading shown on your dashboard. Reminders update instantly.
            </p>
          )}
        </form>
      ) : null}

      {success ? (
        <p role="status" className="mt-3 flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm font-medium text-emerald-800">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="min-w-0">{success}</span>
        </p>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Supporting cards
// ---------------------------------------------------------------------------

function QuickLinkCard({
  href,
  icon: Icon,
  label,
  meta,
  toneClass,
}: {
  href: string;
  icon: LucideIcon;
  label: string;
  meta: string;
  toneClass: string;
}) {
  return (
    <Link
      href={href}
      className="cc-card group flex flex-col gap-2 p-3.5 transition hover:border-sky-300 hover:shadow-md"
    >
      <span className={`flex h-9 w-9 items-center justify-center rounded-xl ${toneClass}`}>
        <Icon className="h-4.5 w-4.5" aria-hidden="true" />
      </span>
      <span className="min-w-0">
        <span className="flex items-center gap-1 text-sm font-semibold text-slate-900 group-hover:text-sky-800">
          {label}
          <ChevronRight
            className="h-3.5 w-3.5 shrink-0 text-slate-400 transition group-hover:translate-x-0.5 group-hover:text-sky-700"
            aria-hidden="true"
          />
        </span>
        <span className="mt-0.5 block text-xs text-slate-500 tabular-nums">{meta}</span>
      </span>
    </Link>
  );
}

function VehicleInfoCard({ vehicle }: { vehicle: Vehicle }) {
  const rows: Array<{ label: string; value: string }> = [
    { label: 'VIN', value: vehicle.vin?.trim() || '—' },
    { label: 'Color', value: vehicle.color?.trim() || '—' },
    { label: 'Distance unit', value: vehicle.distanceUnit },
    { label: 'Fuel unit', value: vehicle.fuelUnit },
    {
      label: 'Est. daily usage',
      value:
        vehicle.estimatedDailyUsage != null && vehicle.estimatedDailyUsage > 0
          ? `${formatDistance(vehicle.estimatedDailyUsage, vehicle.distanceUnit)} / day`
          : 'Not set',
    },
    { label: 'Added', value: formatDateLabel(vehicle.createdAt) },
    { label: 'Notes', value: vehicle.notes?.trim() || '—' },
  ];

  return (
    <section aria-labelledby="vehicle-info-heading" className="cc-card overflow-hidden">
      <div className="border-b border-slate-100 px-4 py-4 sm:px-5">
        <h2 id="vehicle-info-heading" className="text-base font-semibold tracking-tight text-slate-900">
          Vehicle Info
        </h2>
        <p className="text-xs leading-5 text-slate-500">Registration details and units stored for this vehicle.</p>
      </div>
      <dl className="divide-y divide-slate-100 px-4 sm:px-5">
        {rows.map((row) => (
          <div key={row.label} className="flex items-start justify-between gap-4 py-2.5">
            <dt className="shrink-0 text-xs font-medium text-slate-500">{row.label}</dt>
            <dd className="min-w-0 text-right text-sm font-medium break-words text-slate-900">{row.value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Delete confirmation dialog
// ---------------------------------------------------------------------------

interface DeleteVehicleDialogProps {
  vehicle: Vehicle;
  busy: boolean;
  error: string | null;
  onCancel: () => void;
  onConfirm: () => void;
}

function DeleteVehicleDialog({ vehicle, busy, error, onCancel, onConfirm }: DeleteVehicleDialogProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const busyRef = useRef(busy);

  useEffect(() => {
    busyRef.current = busy;
  }, [busy]);

  useEffect(() => {
    const previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    panelRef.current?.focus();

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busyRef.current) {
        event.preventDefault();
        onCancel();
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
  }, [onCancel]);

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4">
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-slate-900/50 backdrop-blur-sm"
        onClick={() => {
          if (!busyRef.current) onCancel();
        }}
      />
      <div
        ref={panelRef}
        tabIndex={-1}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="delete-vehicle-title"
        aria-describedby="delete-vehicle-desc"
        className="relative z-10 w-full max-w-md rounded-t-3xl bg-white p-5 shadow-2xl outline-none sm:rounded-2xl sm:p-6"
      >
        <div className="flex items-start gap-3">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-rose-50 text-rose-600">
            <TriangleAlert className="h-5 w-5" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <h2 id="delete-vehicle-title" className="text-lg font-semibold tracking-tight text-slate-900">
              Delete {vehicle.name}?
            </h2>
            <p id="delete-vehicle-desc" className="mt-1 text-sm leading-6 text-slate-600">
              This permanently removes the vehicle along with its glovebox specs, maintenance schedule,
              service history, fuel logs, renewals, and attachments. This cannot be undone.
            </p>
          </div>
        </div>

        {error ? (
          <p
            role="alert"
            className="mt-4 flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800"
          >
            <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="min-w-0">{error}</span>
          </p>
        ) : null}

        <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button type="button" className="cc-btn cc-btn-secondary" onClick={onCancel} disabled={busy} autoFocus>
            Cancel
          </button>
          <button type="button" className="cc-btn cc-btn-danger" onClick={onConfirm} disabled={busy}>
            {busy ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <Trash2 className="h-4 w-4" aria-hidden="true" />
            )}
            {busy ? 'Deleting…' : 'Delete Vehicle Permanently'}
          </button>
        </div>
      </div>
    </div>
  );
}

function HubSkeleton() {
  return (
    <LoadingRegion>
      <Skeleton className="h-10 w-40" />
      <Skeleton className="mt-4 h-56" />
      <div className="mt-6 grid grid-cols-1 gap-6 xl:grid-cols-3">
        <div className="space-y-6 xl:col-span-2">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[0, 1, 2, 3].map((key) => (
              <Skeleton key={key} className="h-24" />
            ))}
          </div>
          <Skeleton className="h-72" />
        </div>
        <Skeleton className="h-96" />
      </div>
    </LoadingRegion>
  );
}

// ---------------------------------------------------------------------------
// Vehicle Hub
// ---------------------------------------------------------------------------

function VehicleHub({ vehicleId }: { vehicleId: string }) {
  const {
    vehicle,
    spec,
    maintenanceItems,
    serviceLogs,
    fuelLogs,
    renewals,
    attachments,
    shops,
    vehicleMods,
    settings,
    isLoading,
    error,
    refresh,
  } = useVehicleDetails(vehicleId);
  const router = useRouter();
  const today = useMemo(() => todayIsoDate(), []);

  const [editOpen, setEditOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [restoring, setRestoring] = useState(false);
  const [deleted, setDeleted] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 4500);
    return () => clearTimeout(timer);
  }, [toast]);

  const closeEdit = useCallback(() => setEditOpen(false), []);
  const closeDelete = useCallback(() => {
    setDeleteOpen(false);
    setDeleteError(null);
  }, []);

  const handleSaved = useCallback((updated: Vehicle, mode: 'created' | 'updated', warning?: string) => {
    setEditOpen(false);
    setToast(warning ?? (mode === 'updated' ? `${updated.name} updated.` : `${updated.name} saved.`));
  }, []);

  const handleAskDelete = useCallback(() => {
    setDeleteError(null);
    setDeleteOpen(true);
  }, []);

  const handleConfirmDelete = useCallback(async () => {
    if (!vehicle) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      await getRepositories().vehicles.delete(vehicle.id);
      setDeleted(true);
      setDeleteOpen(false);
      router.push('/garage');
    } catch (err) {
      setDeleteError(getErrorMessage(err, 'Could not delete this vehicle. Please try again.'));
      setDeleting(false);
    }
  }, [vehicle, router]);

  const handleRestore = useCallback(async () => {
    if (!vehicle) return;
    setRestoring(true);
    try {
      const restored = await getRepositories().vehicles.restore(vehicle.id);
      setToast(`${restored.name} restored to your active garage.`);
    } catch (err) {
      setToast(getErrorMessage(err, 'Could not restore this vehicle. Please try again.'));
    } finally {
      setRestoring(false);
    }
  }, [vehicle]);

  const evaluations = useMemo(
    () =>
      vehicle
        ? sortEvaluations(
            evaluateVehicleMaintenance(
              maintenanceItems.filter((item) => item.isActive),
              vehicle,
              settings,
              today,
            ),
          )
        : [],
    [vehicle, maintenanceItems, settings, today],
  );

  const overdueCount = evaluations.filter((evaluation) => evaluation.status === 'OVERDUE').length;
  const dueSoonCount = evaluations.filter((evaluation) => evaluation.status === 'DUE_SOON').length;

  // Pure string math — cheap enough to derive on every render, and it always
  // reflects edits to the plate number immediately.
  const lto = vehicle?.plateNumber ? getPhLtoRenewalSchedule(vehicle.plateNumber, today) : null;

  let ltoBadgeText: string | null = null;
  if (lto?.valid && lto.renewalMonthName) {
    const month = lto.renewalMonthName.slice(0, 3);
    ltoBadgeText = lto.weekNumber ? `LTO · ${month} (Wk ${lto.weekNumber})` : `LTO · ${month}`;
  }
  const ltoDetails =
    lto && lto.valid && (lto.summary || lto.renewalMonthName || lto.nextSuggestedExpiryDate) ? lto : null;

  if (isLoading) {
    return (
      <AppShell>
        <HubSkeleton />
      </AppShell>
    );
  }

  if (error) {
    return (
      <AppShell>
        <Link
          href="/garage"
          className="mb-3 inline-flex min-h-[40px] items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-slate-900"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Back to Garage
        </Link>
        <ErrorNotice message={error} onRetry={() => void refresh()} />
      </AppShell>
    );
  }

  if (deleted) {
    return (
      <AppShell>
        <div className="mx-auto max-w-md py-16 text-center">
          <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-700">
            <CheckCircle2 className="h-6 w-6" aria-hidden="true" />
          </span>
          <h1 className="mt-4 text-xl font-semibold tracking-tight text-slate-900">Vehicle deleted</h1>
          <p className="mt-1 text-sm leading-6 text-slate-600">
            Returning you to your garage…
          </p>
          <Link href="/garage" className="cc-btn cc-btn-primary mt-5">
            Back to Garage
          </Link>
        </div>
      </AppShell>
    );
  }

  if (!vehicle) {
    return (
      <AppShell>
        <EmptyState
          icon={Gauge}
          title="Vehicle not found"
          description="This vehicle may have been deleted, or the link is out of date. Head back to your garage to pick another vehicle."
        >
          <Link href="/garage" className="cc-btn cc-btn-primary">
            Back to Garage
          </Link>
          <Link href="/" className="cc-btn cc-btn-secondary">
            Go to Overview
          </Link>
        </EmptyState>
      </AppShell>
    );
  }

  const meta = VEHICLE_TYPE_META[vehicle.type] ?? VEHICLE_TYPE_META.other;
  const TypeIcon = meta.icon;
  const titleLine = [vehicle.year, vehicle.make, vehicle.model].filter(Boolean).join(' ');

  return (
    <AppShell>
      <Link
        href="/garage"
        className="mb-3 inline-flex min-h-[40px] items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-slate-900"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden="true" />
        Back to Garage
      </Link>

      {/* Vehicle header */}
      <section aria-labelledby="vehicle-title" className="cc-card p-5 sm:p-6">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div className="flex min-w-0 items-start gap-3.5">
            <span className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl ${meta.iconClass}`}>
              <TypeIcon className="h-6 w-6" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 id="vehicle-title" className="text-2xl font-bold tracking-tight text-slate-900">
                  {vehicle.name}
                </h1>
                <Badge tone="slate">{meta.label}</Badge>
                {vehicle.isArchived ? (
                  <Badge tone="amber" icon={Archive}>
                    Archived
                  </Badge>
                ) : null}
              </div>
              <p className="mt-1 text-sm text-slate-600">
                {titleLine || 'Year, make, and model not set'}
              </p>
              <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                {vehicle.plateNumber ? (
                  <span className="cc-chip border-slate-300 bg-white font-mono text-[11px] font-semibold tracking-wide text-slate-800">
                    {vehicle.plateNumber}
                  </span>
                ) : null}
                {ltoBadgeText ? (
                  <Badge tone="sky" icon={CalendarClock}>
                    {ltoBadgeText}
                  </Badge>
                ) : null}
                {vehicle.color?.trim() ? <Badge tone="slate">{vehicle.color.trim()}</Badge> : null}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 lg:shrink-0">
            {vehicle.isArchived ? (
              <button
                type="button"
                className="cc-btn cc-btn-primary px-3"
                onClick={() => void handleRestore()}
                disabled={restoring}
              >
                {restoring ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <ArchiveRestore className="h-4 w-4" aria-hidden="true" />
                )}
                {restoring ? 'Restoring…' : 'Restore Vehicle'}
              </button>
            ) : null}
            <Link
              href={`/vehicles/${vehicle.id}/passport`}
              className="cc-btn cc-btn-secondary px-3"
              title="Open the printable Service Passport (Print / Save as PDF)"
            >
              <Printer className="h-4 w-4" aria-hidden="true" />
              Service Passport
            </Link>
            <button type="button" className="cc-btn cc-btn-secondary px-3" onClick={() => setEditOpen(true)}>
              <Pencil className="h-4 w-4" aria-hidden="true" />
              Edit Vehicle
            </button>
            <button type="button" className="cc-btn cc-btn-danger-outline px-3" onClick={handleAskDelete}>
              <Trash2 className="h-4 w-4" aria-hidden="true" />
              Delete Vehicle
            </button>
          </div>
        </div>

        {ltoDetails ? (
          <div className="mt-4 flex items-start gap-2 rounded-xl border border-sky-200 bg-sky-50 px-4 py-3 text-sm leading-6 text-sky-900">
            <CalendarClock className="mt-1 h-4 w-4 shrink-0 text-sky-700" aria-hidden="true" />
            <p className="min-w-0">
              <span className="font-semibold">PH LTO renewal window:</span>{' '}
              {ltoDetails.summary ? (
                ltoDetails.summary
              ) : (
                <>
                  {ltoDetails.renewalMonthName ?? 'Scheduled'}
                  {ltoDetails.dayRangeLabel ? ` · days ${ltoDetails.dayRangeLabel}` : ''}
                  {ltoDetails.nextSuggestedExpiryDate
                    ? `. Suggested deadline: ${formatDateLabel(ltoDetails.nextSuggestedExpiryDate)}.`
                    : '.'}
                </>
              )}
            </p>
          </div>
        ) : null}

        <OdometerPanel vehicle={vehicle} />
      </section>

      {/* Body grid */}
      <div className="mt-6 grid grid-cols-1 gap-6 xl:grid-cols-3">
        <div className="min-w-0 space-y-6 xl:col-span-2">
          {/* Quick links to records */}
          <section aria-labelledby="vehicle-records-heading">
            <h2
              id="vehicle-records-heading"
              className="mb-2 text-base font-semibold tracking-tight text-slate-900"
            >
              Records &amp; Tools
            </h2>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <QuickLinkCard
                href={`/maintenance?vehicleId=${vehicle.id}`}
                icon={Wrench}
                label="Maintenance"
                meta={`${maintenanceItems.length} ${maintenanceItems.length === 1 ? 'item' : 'items'}`}
                toneClass="bg-sky-50 text-sky-700"
              />
              <QuickLinkCard
                href={`/service?vehicleId=${vehicle.id}`}
                icon={ClipboardList}
                label="Service History"
                meta={`${serviceLogs.length} ${serviceLogs.length === 1 ? 'visit' : 'visits'}`}
                toneClass="bg-emerald-50 text-emerald-700"
              />
              <QuickLinkCard
                href={`/fuel?vehicleId=${vehicle.id}`}
                icon={Fuel}
                label="Fuel Log"
                meta={`${fuelLogs.length} ${fuelLogs.length === 1 ? 'fill-up' : 'fill-ups'}`}
                toneClass="bg-amber-50 text-amber-700"
              />
              <QuickLinkCard
                href={`/renewals?vehicleId=${vehicle.id}`}
                icon={ShieldCheck}
                label="Renewals"
                meta={`${renewals.length} tracked`}
                toneClass="bg-violet-50 text-violet-700"
              />
            </div>
          </section>

          {/* Maintenance schedule preview */}
          <section aria-labelledby="schedule-heading" className="cc-card overflow-hidden">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 px-4 py-4 sm:px-5">
              <div className="min-w-0">
                <h2 id="schedule-heading" className="text-base font-semibold tracking-tight text-slate-900">
                  Maintenance Schedule
                </h2>
                <p className="mt-0.5 text-sm leading-6 text-slate-600">
                  Whichever comes first — odometer or calendar. Open Maintenance to add or edit items.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {overdueCount > 0 ? <Badge tone="rose">{overdueCount} Overdue</Badge> : null}
                {dueSoonCount > 0 ? <Badge tone="amber">{dueSoonCount} Due Soon</Badge> : null}
                {evaluations.length > 0 && overdueCount === 0 && dueSoonCount === 0 ? (
                  <Badge tone="emerald" icon={CheckCircle2}>
                    All Good
                  </Badge>
                ) : null}
              </div>
            </div>

            {evaluations.length === 0 ? (
              <div className="px-5 py-8 text-center">
                <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-100 text-slate-500">
                  <Wrench className="h-5 w-5" aria-hidden="true" />
                </span>
                <h3 className="mt-3 text-sm font-semibold text-slate-900">No maintenance schedule yet</h3>
                <p className="mx-auto mt-1 max-w-sm text-sm leading-6 text-slate-600">
                  Starter schedules are applied when you add a vehicle — this one doesn’t have any
                  items yet. Add custom intervals on the Maintenance page.
                </p>
                <Link
                  href={`/maintenance?vehicleId=${vehicle.id}`}
                  className="cc-btn cc-btn-secondary mt-4"
                >
                  <Wrench className="h-4 w-4" aria-hidden="true" />
                  Open Maintenance
                </Link>
              </div>
            ) : (
              <ul className="divide-y divide-slate-100">
                {evaluations.map((evaluation) => {
                  const dueText = describeMaintenanceDue(evaluation, vehicle.distanceUnit);
                  const remainingText = describeMaintenanceRemaining(evaluation, vehicle.distanceUnit);
                  const isBoth = evaluation.nextDueOdometer != null && evaluation.nextDueDate != null;
                  const hasBaseline = evaluation.nextDueOdometer != null || evaluation.nextDueDate != null;
                  return (
                    <li key={evaluation.item.id} className="px-4 py-3.5 sm:px-5">
                      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1.5">
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-slate-900">{evaluation.item.name}</p>
                          <p className="mt-0.5 text-xs text-slate-500">
                            {CATEGORY_LABELS[evaluation.item.category] ?? 'Maintenance'}
                          </p>
                        </div>
                        <StatusBadge status={evaluation.status} />
                      </div>
                      <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-slate-600">
                        <span>
                          Next due:{' '}
                          <span className="font-medium text-slate-800 tabular-nums">{dueText}</span>
                          {isBoth ? <span className="text-slate-500"> (whichever comes first)</span> : null}
                        </span>
                        {remainingText ? (
                          <span
                            className={
                              evaluation.status === 'OVERDUE'
                                ? 'font-semibold text-rose-700'
                                : evaluation.status === 'DUE_SOON'
                                  ? 'font-semibold text-amber-700'
                                  : 'text-slate-500'
                            }
                          >
                            {remainingText}
                          </span>
                        ) : null}
                      </div>
                      {evaluation.estimatedDueDateFromUsage && evaluation.status !== 'OVERDUE' ? (
                        <p className="mt-1 text-xs text-slate-500">
                          Estimated from daily usage:{' '}
                          <span className="font-medium text-slate-700 tabular-nums">
                            {formatDateLabel(evaluation.estimatedDueDateFromUsage)}
                          </span>
                        </p>
                      ) : null}
                      {!hasBaseline ? (
                        <p className="mt-1 flex items-start gap-1.5 text-xs leading-5 text-slate-500">
                          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                          <span>
                            No last-done baseline recorded yet, so this item isn’t counting down. Add a
                            last-done date and odometer from the Maintenance page to activate it.
                          </span>
                        </p>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </div>

        {/* Right column: glovebox specs + vehicle info */}
        <div className="min-w-0 space-y-6">
          <QuickSpecsCard
            vehicleId={vehicle.id}
            vehicleName={vehicle.name}
            spec={spec}
            onRefresh={refresh}
          />
          <VehicleInfoCard vehicle={vehicle} />
        </div>
      </div>

      {/* Mods & Upgrades — separated from routine maintenance */}
      <div className="mt-6">
        <VehicleModsSection
          vehicle={vehicle}
          vehicleMods={vehicleMods}
          shops={shops}
          attachments={attachments.filter((attachment) => attachment.entityType === 'vehicle_mod')}
          settings={settings}
        />
      </div>

      {/* Edit modal */}
      {editOpen ? (
        <VehicleFormModal
          open
          vehicle={vehicle}
          onClose={closeEdit}
          defaultDistanceUnit={settings.defaultDistanceUnit}
          onSaved={handleSaved}
        />
      ) : null}

      {/* Delete confirmation */}
      {deleteOpen ? (
        <DeleteVehicleDialog
          vehicle={vehicle}
          busy={deleting}
          error={deleteError}
          onCancel={closeDelete}
          onConfirm={() => void handleConfirmDelete()}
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

export default function VehicleDetailPage() {
  const params = useParams();
  const rawId = params?.id;
  const vehicleId = (Array.isArray(rawId) ? rawId[0] : rawId) ?? '';

  return <VehicleHub key={vehicleId} vehicleId={vehicleId} />;
}
