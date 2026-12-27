'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import {
  CalendarClock,
  CarFront,
  CheckCircle2,
  ChevronRight,
  ClipboardList,
  Clock,
  FileText,
  Plus,
  Settings,
  ShieldCheck,
  TriangleAlert,
  type LucideIcon,
} from 'lucide-react';
import { AppShell, PageHeader } from '@/components/layout/AppShell';
import { CostAnalyticsSection } from '@/components/dashboard/CostAnalyticsSection';
import { DiySavingsCard } from '@/components/dashboard/DiySavingsCard';
import { VEHICLE_TYPE_META } from '@/components/garage/VehicleCard';
import { EmptyState, ErrorNotice, LoadingRegion, Skeleton } from '@/components/ui/EmptyState';
import { Badge, StatusBadge } from '@/components/ui/StatusBadge';
import { useCarCareData } from '@/hooks/useCarCareData';
import { computeCostAnalytics } from '@/lib/domain/cost-analytics';
import { computeCostForecast, type CostForecastSummary } from '@/lib/domain/cost-forecast';
import { computeDiySavings } from '@/lib/domain/diy-savings';
import { formatCurrency, formatDistance, todayIsoDate } from '@/lib/domain/formatters';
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
  /** Set for maintenance entries so "Log Service" can pre-fill the item. */
  maintenanceItemId?: string;
  title: string;
  subtitle: string;
  dueText: string;
  remainingText: string;
  actionHref: string;
  actionLabel: string;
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
      const itemId = evaluation.item.id;
      entries.push({
        id: `maintenance-${itemId}`,
        kind: 'maintenance',
        status: evaluation.status,
        vehicle,
        maintenanceItemId: itemId,
        title: evaluation.item.name,
        subtitle: `${vehicle.name} · ${CATEGORY_LABELS[evaluation.item.category] ?? 'Maintenance'}`,
        dueText: describeMaintenanceDue(evaluation, vehicle.distanceUnit),
        remainingText: describeMaintenanceRemaining(evaluation, vehicle.distanceUnit),
        actionHref: `/service?new=1&vehicleId=${encodeURIComponent(vehicle.id)}&maintenanceItemId=${encodeURIComponent(itemId)}`,
        actionLabel: 'Log Service',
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
        actionHref: `/renewals?vehicleId=${encodeURIComponent(vehicle.id)}`,
        actionLabel: 'View Renewal',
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
    <div className="cc-card flex flex-col overflow-hidden transition hover:border-sky-300 hover:shadow-md">
      <Link href={`/vehicles/${vehicle.id}`} className="group flex flex-col p-4">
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
      <div className="mt-auto grid grid-cols-2 divide-x divide-slate-100 border-t border-slate-100">
        <Link
          href={`/vehicles/${vehicle.id}`}
          className="flex min-h-[44px] items-center justify-center gap-1.5 px-2 text-xs font-semibold text-slate-600 transition hover:bg-slate-50 hover:text-sky-800"
        >
          <CarFront className="h-3.5 w-3.5" aria-hidden="true" />
          Vehicle Hub
        </Link>
        <Link
          href={`/vehicles/${vehicle.id}/passport`}
          className="flex min-h-[44px] items-center justify-center gap-1.5 px-2 text-xs font-semibold text-slate-600 transition hover:bg-slate-50 hover:text-sky-800"
        >
          <FileText className="h-3.5 w-3.5" aria-hidden="true" />
          Service Passport
        </Link>
      </div>
    </div>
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

function ForecastPreviewCard({
  forecast,
  settings,
}: {
  forecast: CostForecastSummary;
  settings: AppSettings;
}) {
  const maxMonthTotal = Math.max(
    1,
    ...forecast.monthlyBreakdown.map((bucket) => bucket.totalCost),
  );
  const hasItems = forecast.items.length > 0;

  return (
    <section
      aria-labelledby="forecast-preview-heading"
      className="cc-card flex min-w-0 flex-col p-4 sm:p-5"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-start gap-3">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-sky-50 text-sky-700">
            <CalendarClock className="h-4 w-4" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <h2
              id="forecast-preview-heading"
              className="text-base font-semibold tracking-tight text-slate-900"
            >
              Upcoming 6-Month Forecast
            </h2>
            <p className="mt-0.5 text-xs leading-5 text-slate-500">
              Projected maintenance and renewal costs from your recorded estimates.
            </p>
          </div>
        </div>
        <Link
          href="/forecast"
          className="inline-flex min-h-[40px] shrink-0 items-center gap-0.5 rounded-lg px-2 text-sm font-semibold text-sky-700 hover:bg-sky-50 hover:text-sky-800"
        >
          Forecast
          <ChevronRight className="h-4 w-4" aria-hidden="true" />
        </Link>
      </div>

      {hasItems ? (
        <>
          <div className="mt-4 rounded-xl border border-sky-200 bg-sky-50/70 p-3.5 sm:p-4">
            <p className="text-[11px] font-semibold tracking-wide text-sky-700 uppercase">
              Projected Spend
            </p>
            <p className="mt-1 text-2xl font-bold tracking-tight text-slate-900 tabular-nums sm:text-3xl">
              {formatCurrency(forecast.totalProjectedSpend, settings)}
            </p>
            <p className="mt-0.5 text-xs leading-5 text-slate-600 tabular-nums">
              {forecast.estimatedItemCount}{' '}
              {forecast.estimatedItemCount === 1 ? 'item' : 'items'} estimated
              {forecast.unestimatedItemCount > 0
                ? ` · ${forecast.unestimatedItemCount} without an estimate`
                : ''}
            </p>
          </div>

          <ul
            aria-label="Projected spend by month"
            className="mt-3 grid grid-cols-6 gap-1.5 sm:gap-2"
          >
            {forecast.monthlyBreakdown.map((bucket) => {
              const heightPct =
                bucket.totalCost > 0
                  ? Math.max(10, Math.round((bucket.totalCost / maxMonthTotal) * 100))
                  : 0;
              return (
                <li
                  key={bucket.monthKey}
                  className="flex min-w-0 flex-col items-center justify-end gap-1"
                >
                  <div className="flex h-16 w-full items-end justify-center">
                    {heightPct > 0 ? (
                      <span
                        className="w-full max-w-[28px] rounded-t-md bg-sky-600"
                        style={{ height: `${heightPct}%` }}
                        title={`${bucket.label}: ${formatCurrency(bucket.totalCost, settings)}`}
                      />
                    ) : (
                      <span
                        className="h-1 w-full max-w-[28px] rounded-full bg-slate-200"
                        aria-hidden="true"
                      />
                    )}
                  </div>
                  <span className="w-full truncate text-center text-[10px] text-slate-500 tabular-nums">
                    {bucket.label}
                  </span>
                  <span className="sr-only">
                    {formatCurrency(bucket.totalCost, settings)}
                  </span>
                </li>
              );
            })}
          </ul>
        </>
      ) : (
        <div className="mt-4 flex flex-1 flex-col items-center justify-center rounded-xl border border-dashed border-slate-200 bg-slate-50/60 px-4 py-6 text-center">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-sky-50 text-sky-700">
            <CalendarClock className="h-5 w-5" aria-hidden="true" />
          </span>
          <p className="mt-2 text-sm font-medium text-slate-700">Nothing projected yet</p>
          <p className="mt-1 max-w-sm text-xs leading-5 text-slate-500">
            Add due dates or cost estimates to maintenance items and renewals to preview your next
            six months.
          </p>
          <Link href="/forecast" className="cc-btn cc-btn-secondary mt-4 px-3.5 text-xs">
            Open Forecast
          </Link>
        </div>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

export default function OverviewPage() {
  const {
    vehicles,
    archivedVehicles,
    maintenanceItems,
    renewals,
    fuelLogs,
    serviceLogs,
    serviceLogsWithDetails,
    vehicleMods,
    partsInventory,
    shops,
    settings,
    isLoading,
    error,
    refresh,
  } = useCarCareData();
  const today = useMemo(() => todayIsoDate(), []);
  const [selectedVehicleId, setSelectedVehicleId] = useState<string | null>(null);
  const [includeMods, setIncludeMods] = useState(false);

  // If the selected vehicle is archived or deleted, gracefully fall back to All Vehicles.
  const activeVehicle = useMemo(
    () => (selectedVehicleId ? (vehicles.find((vehicle) => vehicle.id === selectedVehicleId) ?? null) : null),
    [selectedVehicleId, vehicles],
  );
  const activeVehicleId = activeVehicle?.id ?? null;

  const scopedVehicles = useMemo(
    () => (activeVehicle ? [activeVehicle] : vehicles),
    [activeVehicle, vehicles],
  );

  const scopedMaintenanceItems = useMemo(
    () =>
      activeVehicle
        ? maintenanceItems.filter((item) => item.vehicleId === activeVehicle.id)
        : maintenanceItems,
    [activeVehicle, maintenanceItems],
  );

  const scopedRenewals = useMemo(
    () =>
      activeVehicle ? renewals.filter((renewal) => renewal.vehicleId === activeVehicle.id) : renewals,
    [activeVehicle, renewals],
  );

  const scopedFuelLogs = useMemo(
    () => (activeVehicle ? fuelLogs.filter((log) => log.vehicleId === activeVehicle.id) : fuelLogs),
    [activeVehicle, fuelLogs],
  );

  const scopedServiceLogsWithDetails = useMemo(
    () =>
      activeVehicle
        ? serviceLogsWithDetails.filter((entry) => entry.log.vehicleId === activeVehicle.id)
        : serviceLogsWithDetails,
    [activeVehicle, serviceLogsWithDetails],
  );

  const scopedVehicleMods = useMemo(
    () =>
      activeVehicle
        ? vehicleMods.filter((mod) => mod.vehicleId === activeVehicle.id)
        : vehicleMods,
    [activeVehicle, vehicleMods],
  );

  const queue = useMemo(
    () => buildAttentionQueue(scopedVehicles, scopedMaintenanceItems, scopedRenewals, settings, today),
    [scopedVehicles, scopedMaintenanceItems, scopedRenewals, settings, today],
  );

  const costAnalytics = useMemo(
    () =>
      computeCostAnalytics({
        vehicles: scopedVehicles,
        serviceLogsWithDetails: scopedServiceLogsWithDetails,
        fuelLogs: scopedFuelLogs,
        renewals: scopedRenewals,
        vehicleMods: scopedVehicleMods,
        includeMods,
        vehicleId: activeVehicleId,
        asOfDateIso: today,
        trendMonths: 6,
      }),
    [
      scopedVehicles,
      scopedServiceLogsWithDetails,
      scopedFuelLogs,
      scopedRenewals,
      scopedVehicleMods,
      includeMods,
      activeVehicleId,
      today,
    ],
  );

  const diySavings = useMemo(
    () =>
      computeDiySavings({
        vehicles: scopedVehicles,
        serviceLogs,
        vehicleId: activeVehicleId,
      }),
    [scopedVehicles, serviceLogs, activeVehicleId],
  );

  const costForecast = useMemo(
    () =>
      computeCostForecast({
        vehicles: scopedVehicles,
        maintenanceItems: scopedMaintenanceItems,
        serviceLogsWithDetails: scopedServiceLogsWithDetails,
        renewals: scopedRenewals,
        settings,
        horizonMonths: 6,
        vehicleId: activeVehicleId,
        asOfDateIso: today,
      }),
    [
      scopedVehicles,
      scopedMaintenanceItems,
      scopedServiceLogsWithDetails,
      scopedRenewals,
      settings,
      activeVehicleId,
      today,
    ],
  );

  const overdueTotal = queue.filter((entry) => entry.status === 'OVERDUE').length;
  const dueSoonTotal = queue.filter((entry) => entry.status === 'DUE_SOON').length;
  const renewalAttentionCount = queue.filter((entry) => entry.kind === 'renewal').length;
  const scopeName = activeVehicle ? activeVehicle.name : 'your garage';

  return (
    <AppShell>
      <PageHeader
        title="Overview"
        description="A live pulse of every vehicle in your garage — what’s overdue, what’s coming up, and what it all costs."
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
        <div
          className="space-y-6 sm:space-y-8"
          data-shop-count={shops.length}
          data-parts-count={partsInventory.length}
        >
          {/* Vehicle scope filter */}
          <section aria-labelledby="vehicle-scope-heading" className="print:hidden">
            <div className="flex flex-wrap items-center gap-2">
              <h2
                id="vehicle-scope-heading"
                className="mr-1 text-xs font-semibold tracking-wide text-slate-500 uppercase"
              >
                View
              </h2>
              <div role="group" aria-label="Vehicle scope" className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setSelectedVehicleId(null)}
                  aria-pressed={activeVehicleId === null}
                  className={`inline-flex min-h-[40px] cursor-pointer items-center gap-1.5 rounded-full border px-3.5 text-sm font-semibold transition-colors ${
                    activeVehicleId === null
                      ? 'border-sky-700 bg-sky-700 text-white shadow-sm'
                      : 'border-slate-300 bg-white text-slate-700 hover:border-sky-300 hover:bg-sky-50 hover:text-sky-800'
                  }`}
                >
                  <CarFront className="h-4 w-4" aria-hidden="true" />
                  All Vehicles
                  <span
                    className={`rounded-full px-1.5 text-[11px] font-bold tabular-nums ${
                      activeVehicleId === null ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    {vehicles.length}
                  </span>
                </button>
                {vehicles.map((vehicle) => {
                  const active = activeVehicleId === vehicle.id;
                  return (
                    <button
                      key={vehicle.id}
                      type="button"
                      onClick={() => setSelectedVehicleId(vehicle.id)}
                      aria-pressed={active}
                      className={`inline-flex min-h-[40px] max-w-full cursor-pointer items-center gap-1.5 rounded-full border px-3.5 text-sm font-semibold transition-colors ${
                        active
                          ? 'border-sky-700 bg-sky-700 text-white shadow-sm'
                          : 'border-slate-300 bg-white text-slate-700 hover:border-sky-300 hover:bg-sky-50 hover:text-sky-800'
                      }`}
                    >
                      <span className="truncate">{vehicle.name}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </section>

          {/* Top status summary strip */}
          <section aria-label="Garage summary" className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
            <StatCard
              label="Active Vehicles"
              value={scopedVehicles.length}
              hint={
                activeVehicle
                  ? 'in current view'
                  : archivedVehicles.length > 0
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
                  Due Next · Attention Queue
                </h2>
                <p className="mt-0.5 text-sm text-slate-600">
                  Overdue and due-soon maintenance and renewals for {scopeName}, most urgent first.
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
                    Every tracked maintenance item and renewal for {scopeName} is currently in good
                    standing. Keep your odometer readings fresh so it stays that way.
                  </p>
                </div>
              </div>
            ) : (
              <ul className="cc-card divide-y divide-slate-100 overflow-hidden">
                {queue.map((entry) => (
                  <li
                    key={entry.id}
                    className="flex flex-col gap-3 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:gap-4 sm:px-5"
                  >
                    <div className="flex min-w-0 flex-1 items-start gap-3">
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
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                          <span className="text-sm font-semibold text-slate-900">{entry.title}</span>
                          <StatusBadge status={entry.status} />
                          <Badge tone={entry.kind === 'renewal' ? 'violet' : 'slate'}>
                            {entry.kind === 'renewal' ? 'Renewal' : 'Maintenance'}
                          </Badge>
                        </div>
                        <p className="mt-0.5 text-xs text-slate-500">{entry.subtitle}</p>
                        <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-slate-600">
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
                        </div>
                      </div>
                    </div>
                    <Link
                      href={entry.actionHref}
                      className="cc-btn cc-btn-primary min-h-[40px] shrink-0 self-start px-3.5 text-xs sm:self-center"
                    >
                      {entry.kind === 'maintenance' ? (
                        <ClipboardList className="h-3.5 w-3.5" aria-hidden="true" />
                      ) : (
                        <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      {entry.actionLabel}
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {/* Cost analytics */}
          <CostAnalyticsSection
            summary={costAnalytics}
            settings={settings}
            selectedVehicleName={activeVehicle?.name}
            includeMods={includeMods}
            onToggleIncludeMods={setIncludeMods}
          />

          {/* Savings & upcoming forecast */}
          <div className="grid grid-cols-1 gap-3 sm:gap-4 lg:grid-cols-2">
            <DiySavingsCard summary={diySavings} settings={settings} />
            <ForecastPreviewCard forecast={costForecast} settings={settings} />
          </div>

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
                  Jump into a vehicle hub for specs, schedule, and history — or open its printable
                  Service Passport.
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
