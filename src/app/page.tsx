'use client';

import { useMemo } from 'react';
import Link from 'next/link';
import {
  CarFront,
  CheckCircle2,
  ChevronRight,
  Clock,
  Plus,
  Settings,
  ShieldCheck,
  TriangleAlert,
  type LucideIcon,
} from 'lucide-react';
import { AppShell, PageHeader } from '@/components/layout/AppShell';
import { VEHICLE_TYPE_META } from '@/components/garage/VehicleCard';
import { EmptyState, ErrorNotice, LoadingRegion, Skeleton } from '@/components/ui/EmptyState';
import { Badge, StatusBadge } from '@/components/ui/StatusBadge';
import { useCarCareData } from '@/hooks/useCarCareData';
import { formatDistance, todayIsoDate } from '@/lib/domain/formatters';
import { evaluateRenewal, evaluateVehicleMaintenance } from '@/lib/domain/reminder-engine';
import type {
  AppSettings,
  DistanceUnit,
  MaintenanceCategory,
  MaintenanceEvaluation,
  MaintenanceItem,
  ReminderStatus,
  Renewal,
  RenewalEvaluation,
  RenewalType,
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

const RENEWAL_TYPE_LABELS: Record<RenewalType, string> = {
  registration: 'Registration',
  insurance_ctpl: 'CTPL Insurance',
  insurance_comprehensive: 'Comprehensive Insurance',
  emissions: 'Emissions Test',
  inspection: 'Inspection',
  warranty: 'Warranty',
  other: 'Other',
};

interface AttentionEntry {
  id: string;
  kind: 'maintenance' | 'renewal';
  status: ReminderStatus;
  vehicle: Vehicle;
  title: string;
  subtitle: string;
  dueText: string;
  remainingText: string;
  sortKey: number;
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

function describeRenewalRemaining(evaluation: RenewalEvaluation): string {
  if (evaluation.remainingDays < 0) return `${pluralizeDays(evaluation.remainingDays)} overdue`;
  if (evaluation.remainingDays === 0) return 'expires today';
  return `in ${pluralizeDays(evaluation.remainingDays)}`;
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

/** Rough "days until due" so distance and date countdowns sort together. */
function urgencyKey(remainingDays: number | null, remainingDistance: number | null): number {
  const candidates: number[] = [];
  if (remainingDays != null) candidates.push(remainingDays);
  if (remainingDistance != null) candidates.push(remainingDistance / 30);
  if (candidates.length === 0) return Number.POSITIVE_INFINITY;
  return Math.min(...candidates);
}

function buildAttentionQueue(
  vehicles: Vehicle[],
  maintenanceItems: MaintenanceItem[],
  renewals: Renewal[],
  settings: AppSettings,
  today: string,
): AttentionEntry[] {
  const entries: AttentionEntry[] = [];

  for (const vehicle of vehicles) {
    const items = maintenanceItems.filter((item) => item.vehicleId === vehicle.id && item.isActive);
    for (const evaluation of evaluateVehicleMaintenance(items, vehicle, settings, today)) {
      if (evaluation.status === 'OK') continue;
      entries.push({
        id: `maintenance-${evaluation.item.id}`,
        kind: 'maintenance',
        status: evaluation.status,
        vehicle,
        title: evaluation.item.name,
        subtitle: `${vehicle.name} · ${CATEGORY_LABELS[evaluation.item.category] ?? 'Maintenance'}`,
        dueText: describeMaintenanceDue(evaluation, vehicle.distanceUnit),
        remainingText: describeMaintenanceRemaining(evaluation, vehicle.distanceUnit),
        sortKey: urgencyKey(evaluation.remainingDays, evaluation.remainingDistance),
      });
    }

    for (const renewal of renewals.filter((entry) => entry.vehicleId === vehicle.id)) {
      const evaluation = evaluateRenewal(renewal, settings, today);
      if (evaluation.status === 'OK') continue;
      entries.push({
        id: `renewal-${renewal.id}`,
        kind: 'renewal',
        status: evaluation.status,
        vehicle,
        title: renewal.title,
        subtitle: `${vehicle.name} · ${RENEWAL_TYPE_LABELS[renewal.type] ?? 'Renewal'}`,
        dueText: formatDateLabel(renewal.expiryDate),
        remainingText: describeRenewalRemaining(evaluation),
        sortKey: urgencyKey(evaluation.remainingDays, null),
      });
    }
  }

  const statusRank: Record<ReminderStatus, number> = { OVERDUE: 0, DUE_SOON: 1, OK: 2 };
  return entries.sort((a, b) => {
    const rank = statusRank[a.status] - statusRank[b.status];
    if (rank !== 0) return rank;
    if (a.sortKey !== b.sortKey) {
      const diff = a.sortKey - b.sortKey;
      if (!Number.isNaN(diff)) return diff;
    }
    return a.id.localeCompare(b.id);
  });
}

// ---------------------------------------------------------------------------
// Presentational pieces (module-level to keep renders stable)
// ---------------------------------------------------------------------------

interface StatCardProps {
  label: string;
  value: number;
  hint: string;
  icon: LucideIcon;
  toneClass: string;
  valueClass?: string;
}

function StatCard({ label, value, hint, icon: Icon, toneClass, valueClass = 'text-slate-900' }: StatCardProps) {
  return (
    <div className="cc-card flex flex-col p-4 sm:p-5">
      <div className="flex items-center justify-between gap-2">
        <p className="text-[11px] font-semibold tracking-wide text-slate-500 uppercase sm:text-xs">{label}</p>
        <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${toneClass}`}>
          <Icon className="h-4 w-4" aria-hidden="true" />
        </span>
      </div>
      <p className={`mt-2 text-3xl font-bold tracking-tight tabular-nums ${valueClass}`}>{value}</p>
      <p className="mt-0.5 text-xs text-slate-500">{hint}</p>
    </div>
  );
}

function OverviewVehicleCard({
  vehicle,
  maintenanceItems,
  settings,
  today,
}: {
  vehicle: Vehicle;
  maintenanceItems: MaintenanceItem[];
  settings: AppSettings;
  today: string;
}) {
  const evaluations = useMemo(
    () =>
      evaluateVehicleMaintenance(
        maintenanceItems.filter((item) => item.vehicleId === vehicle.id && item.isActive),
        vehicle,
        settings,
        today,
      ),
    [maintenanceItems, vehicle, settings, today],
  );
  const overdue = evaluations.filter((evaluation) => evaluation.status === 'OVERDUE').length;
  const dueSoon = evaluations.filter((evaluation) => evaluation.status === 'DUE_SOON').length;
  const meta = VEHICLE_TYPE_META[vehicle.type] ?? VEHICLE_TYPE_META.other;
  const TypeIcon = meta.icon;

  return (
    <Link
      href={`/vehicles/${vehicle.id}`}
      className="cc-card group flex flex-col p-4 transition hover:border-sky-300 hover:shadow-md"
    >
      <div className="flex items-start gap-3">
        <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${meta.iconClass}`}>
          <TypeIcon className="h-5 w-5" aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold text-slate-900 group-hover:text-sky-800">
            {vehicle.name}
          </p>
          <p className="truncate text-xs text-slate-500">
            {[vehicle.year, vehicle.make, vehicle.model].filter(Boolean).join(' ') || meta.label}
          </p>
        </div>
        <ChevronRight
          className="mt-1 h-4 w-4 shrink-0 text-slate-400 transition group-hover:translate-x-0.5 group-hover:text-sky-700"
          aria-hidden="true"
        />
      </div>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm font-semibold text-slate-800 tabular-nums">
          {formatDistance(vehicle.currentOdometer, vehicle.distanceUnit)}
        </span>
        <div className="flex flex-wrap items-center gap-1.5">
          {overdue > 0 ? <Badge tone="rose">{overdue} Overdue</Badge> : null}
          {dueSoon > 0 ? <Badge tone="amber">{dueSoon} Due Soon</Badge> : null}
          {overdue === 0 && dueSoon === 0 ? (
            <Badge tone="emerald" icon={CheckCircle2}>
              {evaluations.length > 0 ? 'All Good' : 'No Schedule'}
            </Badge>
          ) : null}
        </div>
      </div>
    </Link>
  );
}

function OverviewSkeleton() {
  return (
    <LoadingRegion>
      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        {[0, 1, 2, 3].map((key) => (
          <Skeleton key={key} className="h-28" />
        ))}
      </div>
      <Skeleton className="mt-6 h-64 sm:mt-8" />
      <Skeleton className="mt-6 h-44 sm:mt-8" />
    </LoadingRegion>
  );
}

function EmptyGarage() {
  return (
    <EmptyState
      icon={CarFront}
      title="Your garage is empty — let’s add your first vehicle"
      description="Add a vehicle to start tracking maintenance schedules, service history, fuel costs, and renewals. Everything is stored privately on this device — no account needed."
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
  );
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

export default function OverviewPage() {
  const { vehicles, archivedVehicles, maintenanceItems, renewals, settings, isLoading, error, refresh } =
    useCarCareData();
  const today = useMemo(() => todayIsoDate(), []);

  const queue = useMemo(
    () => buildAttentionQueue(vehicles, maintenanceItems, renewals, settings, today),
    [vehicles, maintenanceItems, renewals, settings, today],
  );

  const overdueTotal = queue.filter((entry) => entry.status === 'OVERDUE').length;
  const dueSoonTotal = queue.filter((entry) => entry.status === 'DUE_SOON').length;
  const renewalAttentionCount = queue.filter((entry) => entry.kind === 'renewal').length;

  return (
    <AppShell>
      <PageHeader
        title="Overview"
        description="A live pulse of every vehicle in your garage — what’s overdue, what’s coming up, and what needs a quick look."
        actions={
          vehicles.length > 0 ? (
            <>
              <Link href="/garage" className="cc-btn cc-btn-secondary">
                <CarFront className="h-4 w-4" aria-hidden="true" />
                Open Garage
              </Link>
              <Link href="/garage?new=1" className="cc-btn cc-btn-primary">
                <Plus className="h-4 w-4" aria-hidden="true" />
                Add Vehicle
              </Link>
            </>
          ) : null
        }
      />

      {isLoading ? (
        <OverviewSkeleton />
      ) : error ? (
        <ErrorNotice message={error} onRetry={() => void refresh()} />
      ) : vehicles.length === 0 ? (
        <EmptyGarage />
      ) : (
        <div className="space-y-6 sm:space-y-8">
          {/* KPI summary */}
          <section aria-label="Garage summary" className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
            <StatCard
              label="Active Vehicles"
              value={vehicles.length}
              hint={
                archivedVehicles.length > 0
                  ? `${archivedVehicles.length} archived ${archivedVehicles.length === 1 ? 'vehicle' : 'vehicles'}`
                  : 'in your active garage'
              }
              icon={CarFront}
              toneClass="bg-sky-50 text-sky-700"
            />
            <StatCard
              label="Overdue Items"
              value={overdueTotal}
              hint={overdueTotal > 0 ? 'need attention now' : 'nothing overdue'}
              icon={TriangleAlert}
              toneClass="bg-rose-50 text-rose-700"
              valueClass={overdueTotal > 0 ? 'text-rose-700' : 'text-slate-900'}
            />
            <StatCard
              label="Due Soon Items"
              value={dueSoonTotal}
              hint={dueSoonTotal > 0 ? 'coming up shortly' : 'nothing due soon'}
              icon={Clock}
              toneClass="bg-amber-50 text-amber-700"
              valueClass={dueSoonTotal > 0 ? 'text-amber-700' : 'text-slate-900'}
            />
            <StatCard
              label="Expiring Renewals"
              value={renewalAttentionCount}
              hint={renewalAttentionCount > 0 ? 'due soon or already lapsed' : 'all renewals are current'}
              icon={ShieldCheck}
              toneClass="bg-violet-50 text-violet-700"
              valueClass={renewalAttentionCount > 0 ? 'text-violet-800' : 'text-slate-900'}
            />
          </section>

          {/* Attention Queue */}
          <section aria-labelledby="attention-queue-heading">
            <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
              <div>
                <h2
                  id="attention-queue-heading"
                  className="text-base font-semibold tracking-tight text-slate-900 sm:text-lg"
                >
                  Attention Queue
                </h2>
                <p className="mt-0.5 text-sm text-slate-600">
                  Overdue and due-soon maintenance and renewals across your garage, most urgent first.
                </p>
              </div>
              {queue.length > 0 ? (
                <Badge tone={overdueTotal > 0 ? 'rose' : 'amber'}>
                  {queue.length} {queue.length === 1 ? 'item' : 'items'}
                </Badge>
              ) : null}
            </div>

            {queue.length === 0 ? (
              <div className="cc-card flex items-start gap-3 p-5">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700">
                  <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
                </span>
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-slate-900">
                    All clear — nothing overdue or due soon
                  </p>
                  <p className="mt-1 text-sm leading-6 text-slate-600">
                    Every tracked maintenance item and renewal across your garage is currently in good
                    standing. Keep your odometer readings fresh so it stays that way.
                  </p>
                </div>
              </div>
            ) : (
              <ul className="cc-card divide-y divide-slate-100 overflow-hidden">
                {queue.map((entry) => (
                  <li key={entry.id}>
                    <Link
                      href={`/vehicles/${entry.vehicle.id}`}
                      className="flex items-start gap-3 px-4 py-3.5 transition hover:bg-slate-50 sm:px-5"
                    >
                      <span
                        className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
                          entry.status === 'OVERDUE'
                            ? 'bg-rose-50 text-rose-600'
                            : 'bg-amber-50 text-amber-600'
                        }`}
                      >
                        {entry.status === 'OVERDUE' ? (
                          <TriangleAlert className="h-4 w-4" aria-hidden="true" />
                        ) : (
                          <Clock className="h-4 w-4" aria-hidden="true" />
                        )}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                          <span className="text-sm font-semibold text-slate-900">{entry.title}</span>
                          <StatusBadge status={entry.status} />
                          <Badge tone={entry.kind === 'renewal' ? 'violet' : 'slate'}>
                            {entry.kind === 'renewal' ? 'Renewal' : 'Maintenance'}
                          </Badge>
                        </span>
                        <span className="mt-0.5 block text-xs text-slate-500">{entry.subtitle}</span>
                        <span className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-slate-600">
                          <span>
                            Due:{' '}
                            <span className="font-medium text-slate-800 tabular-nums">{entry.dueText}</span>
                          </span>
                          {entry.remainingText ? (
                            <span
                              className={
                                entry.status === 'OVERDUE'
                                  ? 'font-semibold text-rose-700'
                                  : 'font-semibold text-amber-700'
                              }
                            >
                              {entry.remainingText}
                            </span>
                          ) : null}
                        </span>
                      </span>
                      <ChevronRight className="mt-1 h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {/* Quick Garage grid */}
          <section aria-labelledby="overview-garage-heading">
            <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
              <div>
                <h2
                  id="overview-garage-heading"
                  className="text-base font-semibold tracking-tight text-slate-900 sm:text-lg"
                >
                  Your Garage
                </h2>
                <p className="mt-0.5 text-sm text-slate-600">
                  Jump straight into a vehicle hub for specs, schedule, and history.
                </p>
              </div>
              <Link
                href="/garage"
                className="inline-flex min-h-[40px] items-center gap-1 rounded-lg px-2 text-sm font-semibold text-sky-700 hover:bg-sky-50 hover:text-sky-800"
              >
                Manage garage
                <ChevronRight className="h-4 w-4" aria-hidden="true" />
              </Link>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4 xl:grid-cols-3">
              {vehicles.map((vehicle) => (
                <OverviewVehicleCard
                  key={vehicle.id}
                  vehicle={vehicle}
                  maintenanceItems={maintenanceItems}
                  settings={settings}
                  today={today}
                />
              ))}
            </div>
          </section>
        </div>
      )}
    </AppShell>
  );
}
