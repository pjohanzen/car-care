'use client';

import {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useState,
  type FormEvent,
} from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  BarChart3,
  CalendarRange,
  CarFront,
  CheckCircle2,
  CircleAlert,
  Clock,
  ClipboardList,
  Loader2,
  Pencil,
  ShieldCheck,
  TriangleAlert,
  Wallet,
  Wrench,
  type LucideIcon,
} from 'lucide-react';
import { AppShell, PageHeader } from '@/components/layout/AppShell';
import { EmptyState, ErrorNotice, LoadingRegion, Skeleton } from '@/components/ui/EmptyState';
import { Badge } from '@/components/ui/StatusBadge';
import { getErrorMessage, useCarCareData } from '@/hooks/useCarCareData';
import {
  computeCostForecast,
  type ForecastCostSource,
  type ForecastHorizonMonths,
  type ForecastLineItem,
} from '@/lib/domain/cost-forecast';
import { formatCurrency, todayIsoDate } from '@/lib/domain/formatters';
import { getRepositories } from '@/lib/repositories';
import type {
  AppSettings,
  MaintenanceCategory,
  RenewalType,
} from '@/types/domain';

const PAGE_DESCRIPTION =
  'Projected maintenance and renewal costs over 3, 6, or 12 months based solely on your intervals, renewals, and real logged or entered estimates.';

const HORIZON_OPTIONS: ForecastHorizonMonths[] = [3, 6, 12];

const HORIZON_LABELS: Record<ForecastHorizonMonths, string> = {
  3: '3 Months',
  6: '6 Months',
  12: '12 Months',
};

const MAINTENANCE_CATEGORY_LABELS: Record<MaintenanceCategory, string> = {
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
  emissions: 'Emissions',
  inspection: 'Inspection',
  warranty: 'Warranty',
  other: 'Other',
};

const SOURCE_BADGE_CLASSES: Record<ForecastCostSource, string> = {
  user_estimate: 'border-sky-200 bg-sky-50 text-sky-800',
  historical_average: 'border-emerald-200 bg-emerald-50 text-emerald-800',
  renewal_cost: 'border-indigo-200 bg-indigo-50 text-indigo-800',
  unestimated: 'border-amber-200 bg-amber-50 text-amber-800',
};

const CHART_COLORS = {
  maintenance: '#0369a1',
  renewals: '#6366f1',
  fallback: '#64748b',
};

function parseHorizon(value: string | null): ForecastHorizonMonths {
  if (value === '3') return 3;
  if (value === '12') return 12;
  return 6;
}

/** `YYYY-MM-DD` → `Mar 21, 2027` without timezone drift. */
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

function numericValue(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

function formatCompactCurrency(amount: number, settings: AppSettings): string {
  const symbol = settings.currencySymbol;
  const safe = Number.isFinite(amount) ? amount : 0;
  const absolute = Math.abs(safe);
  if (absolute >= 1_000_000) return `${symbol}${(safe / 1_000_000).toFixed(1)}M`;
  if (absolute >= 1_000) return `${symbol}${(safe / 1_000).toFixed(1)}k`;
  return `${symbol}${Math.round(safe)}`;
}

function categoryLabel(item: ForecastLineItem): string {
  if (item.kind === 'maintenance') {
    return MAINTENANCE_CATEGORY_LABELS[item.category as MaintenanceCategory] ?? item.category;
  }
  return RENEWAL_TYPE_LABELS[item.category as RenewalType] ?? item.category;
}

function sourceBadgeLabel(item: ForecastLineItem): string {
  switch (item.costSource) {
    case 'user_estimate':
      return 'User estimate';
    case 'historical_average':
      return `Avg of ${item.historicalSampleCount ?? 0} past visits`;
    case 'renewal_cost':
      return 'Renewal fee';
    case 'unestimated':
      return 'Unestimated';
  }
}

// ---------------------------------------------------------------------------
// KPI card
// ---------------------------------------------------------------------------

interface ForecastKpiCardProps {
  label: string;
  value: string;
  hint: string;
  icon: LucideIcon;
  toneClass: string;
  valueClass?: string;
}

function ForecastKpiCard({
  label,
  value,
  hint,
  icon: Icon,
  toneClass,
  valueClass = 'text-slate-900',
}: ForecastKpiCardProps) {
  return (
    <div className="cc-card flex min-w-0 flex-col p-4 sm:p-5">
      <div className="flex items-center justify-between gap-2">
        <p className="text-[11px] font-semibold tracking-wide text-slate-500 uppercase sm:text-xs">
          {label}
        </p>
        <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${toneClass}`}>
          <Icon className="h-4 w-4" aria-hidden="true" />
        </span>
      </div>
      <p className={`mt-2 text-2xl font-bold tracking-tight tabular-nums sm:text-3xl ${valueClass}`}>
        {value}
      </p>
      <p className="mt-0.5 text-xs leading-5 text-slate-500">{hint}</p>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Filter pill
// ---------------------------------------------------------------------------

interface FilterPillProps {
  active: boolean;
  label: string;
  count: number;
  onClick: () => void;
  tone: 'all' | 'unestimated';
}

function FilterPill({ active, label, count, onClick, tone }: FilterPillProps) {
  const activeClass =
    tone === 'unestimated'
      ? 'border-amber-300 bg-amber-50 text-amber-800'
      : 'border-sky-600 bg-sky-50 text-sky-800';
  const dotClass = tone === 'unestimated' ? 'bg-amber-500' : 'bg-sky-500';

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
// Loading skeleton
// ---------------------------------------------------------------------------

function ForecastSkeleton() {
  return (
    <LoadingRegion>
      <Skeleton className="h-28" />
      <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-3 sm:gap-4">
        <Skeleton className="h-32" />
        <Skeleton className="h-32" />
        <Skeleton className="h-32" />
      </div>
      <Skeleton className="mt-5 h-72" />
      <div className="mt-5 space-y-3">
        {[0, 1, 2].map((key) => (
          <Skeleton key={key} className="h-28" />
        ))}
      </div>
    </LoadingRegion>
  );
}

// ---------------------------------------------------------------------------
// Page content
// ---------------------------------------------------------------------------

type ItemFilter = 'all' | 'unestimated';

function ForecastContent() {
  const {
    settings,
    vehicles,
    maintenanceItems,
    serviceLogsWithDetails,
    renewals,
    isLoading,
    error,
    refresh,
  } = useCarCareData();
  const searchParams = useSearchParams();
  const asOfDate = useMemo(() => todayIsoDate(), []);

  const [chartsReady, setChartsReady] = useState(false);
  const [vehicleChoice, setVehicleChoice] = useState<string | null>(null);
  const [horizonChoice, setHorizonChoice] = useState<ForecastHorizonMonths | null>(null);
  const [itemFilter, setItemFilter] = useState<ItemFilter>('all');

  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [editValue, setEditValue] = useState('');
  const [editError, setEditError] = useState<string | null>(null);
  const [savingItemId, setSavingItemId] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  // Charts render only after mount so Recharts never measures a zero-size
  // container during SSR — keeping hydration and the console completely clean.
  useEffect(() => {
    const timer = setTimeout(() => setChartsReady(true), 0);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 4500);
    return () => clearTimeout(timer);
  }, [toast]);

  const urlHorizon = parseHorizon(searchParams.get('horizon'));
  const horizon = horizonChoice ?? urlHorizon;

  const urlVehicleId = searchParams.get('vehicleId');
  const defaultVehicleId =
    urlVehicleId && vehicles.some((vehicle) => vehicle.id === urlVehicleId) ? urlVehicleId : 'all';
  const selectedVehicleId =
    vehicleChoice !== null &&
    (vehicleChoice === 'all' || vehicles.some((vehicle) => vehicle.id === vehicleChoice))
      ? vehicleChoice
      : defaultVehicleId;
  const scopedVehicleId =
    selectedVehicleId === 'all' ? null : (vehicles.find((vehicle) => vehicle.id === selectedVehicleId)?.id ?? null);
  const showVehicleBadge = scopedVehicleId === null;

  const forecast = useMemo(
    () =>
      computeCostForecast({
        vehicles,
        maintenanceItems,
        serviceLogsWithDetails,
        renewals,
        settings,
        horizonMonths: horizon,
        vehicleId: scopedVehicleId,
        asOfDateIso: asOfDate,
      }),
    [
      vehicles,
      maintenanceItems,
      serviceLogsWithDetails,
      renewals,
      settings,
      horizon,
      scopedVehicleId,
      asOfDate,
    ],
  );

  const visibleItems = useMemo(
    () =>
      itemFilter === 'all'
        ? forecast.items
        : forecast.items.filter((item) => item.costSource === 'unestimated'),
    [forecast.items, itemFilter],
  );

  const cancelEdit = useCallback(() => {
    setEditingItemId(null);
    setEditValue('');
    setEditError(null);
  }, []);

  const startEdit = (item: ForecastLineItem) => {
    if (savingItemId) return;
    setEditingItemId(item.id);
    setEditError(null);
    if (item.kind === 'maintenance') {
      const existing = maintenanceItems.find((entry) => entry.id === item.sourceId);
      const initial =
        existing?.estimatedCost != null
          ? String(existing.estimatedCost)
          : item.projectedCost != null
            ? String(item.projectedCost)
            : '';
      setEditValue(initial);
    } else {
      const existing = renewals.find((entry) => entry.id === item.sourceId);
      setEditValue(existing && existing.cost > 0 ? String(existing.cost) : '');
    }
  };

  const handleSaveEstimate = async (
    event: FormEvent<HTMLFormElement>,
    item: ForecastLineItem,
  ) => {
    event.preventDefault();
    if (savingItemId) return;

    const trimmed = editValue.trim();
    if (trimmed === '') {
      setEditError('Enter a cost of 0 or more.');
      return;
    }
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed) || parsed < 0) {
      setEditError('Enter a valid amount of 0 or more.');
      return;
    }

    setSavingItemId(item.id);
    setEditError(null);
    try {
      const repos = getRepositories();
      if (item.kind === 'maintenance') {
        await repos.maintenance.update(item.sourceId, { estimatedCost: parsed });
        setToast(`Estimate saved for ${item.title}.`);
      } else {
        await repos.renewals.update(item.sourceId, { cost: parsed });
        setToast(`Cost saved for ${item.title}.`);
      }
      await refresh();
      setEditingItemId(null);
      setEditValue('');
    } catch (err) {
      setEditError(getErrorMessage(err, 'Could not save this cost. Please try again.'));
    } finally {
      setSavingItemId(null);
    }
  };

  const unestimatedDetail =
    forecast.unestimatedItemCount > 0
      ? 'Not included in total until you enter an estimate or log history.'
      : 'All upcoming items have a real cost.';

  const chartEmptyDetail =
    forecast.unestimatedItemCount > 0
      ? `${forecast.unestimatedItemCount} unestimated ${
          forecast.unestimatedItemCount === 1 ? 'item is' : 'items are'
        } waiting for a cost — set an estimate below to include ${
          forecast.unestimatedItemCount === 1 ? 'it' : 'them'
        }.`
      : 'Set estimates on upcoming items or log past service costs to project spending.';

  return (
    <AppShell>
      <PageHeader title="Cost Forecast" description={PAGE_DESCRIPTION} />

      {isLoading ? (
        <ForecastSkeleton />
      ) : error ? (
        <ErrorNotice message={error} onRetry={() => void refresh()} />
      ) : vehicles.length === 0 ? (
        <EmptyState
          icon={CarFront}
          title="Add a vehicle to project upcoming costs"
          description="Cost Forecast projects maintenance and renewal spending from your schedule intervals, renewals, and real logged or entered costs. Add a vehicle to your garage to get started."
        >
          <Link href="/garage" className="cc-btn cc-btn-primary">
            Go to Garage
          </Link>
        </EmptyState>
      ) : (
        <div className="space-y-6 sm:space-y-8">
          {/* Controls */}
          <section aria-label="Forecast controls" className="cc-card print:hidden p-4 sm:p-5">
            <div className="flex flex-col gap-4">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                <span className="text-xs font-semibold tracking-wide text-slate-500 uppercase">
                  Horizon
                </span>
                <div
                  role="group"
                  aria-label="Forecast horizon"
                  className="flex flex-wrap items-center gap-2"
                >
                  {HORIZON_OPTIONS.map((option) => {
                    const active = horizon === option;
                    return (
                      <button
                        key={option}
                        type="button"
                        onClick={() => setHorizonChoice(option)}
                        aria-pressed={active}
                        className={`inline-flex min-h-[40px] cursor-pointer items-center gap-1.5 rounded-full border px-3.5 text-sm font-semibold transition-colors ${
                          active
                            ? 'border-sky-700 bg-sky-700 text-white shadow-sm'
                            : 'border-slate-300 bg-white text-slate-700 hover:border-sky-300 hover:bg-sky-50 hover:text-sky-800'
                        }`}
                      >
                        {HORIZON_LABELS[option]}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <span className="mr-1 text-xs font-semibold tracking-wide text-slate-500 uppercase">
                  Vehicle
                </span>
                <div
                  role="group"
                  aria-label="Vehicle scope"
                  className="flex flex-wrap items-center gap-2"
                >
                  <button
                    type="button"
                    onClick={() => setVehicleChoice('all')}
                    aria-pressed={scopedVehicleId === null}
                    className={`inline-flex min-h-[40px] cursor-pointer items-center gap-1.5 rounded-full border px-3.5 text-sm font-semibold transition-colors ${
                      scopedVehicleId === null
                        ? 'border-sky-700 bg-sky-700 text-white shadow-sm'
                        : 'border-slate-300 bg-white text-slate-700 hover:border-sky-300 hover:bg-sky-50 hover:text-sky-800'
                    }`}
                  >
                    <CarFront className="h-4 w-4" aria-hidden="true" />
                    All Vehicles
                    <span
                      className={`rounded-full px-1.5 text-[11px] font-bold tabular-nums ${
                        scopedVehicleId === null
                          ? 'bg-white/20 text-white'
                          : 'bg-slate-100 text-slate-600'
                      }`}
                    >
                      {vehicles.length}
                    </span>
                  </button>
                  {vehicles.map((vehicle) => {
                    const active = scopedVehicleId === vehicle.id;
                    return (
                      <button
                        key={vehicle.id}
                        type="button"
                        onClick={() => setVehicleChoice(vehicle.id)}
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
            </div>
          </section>

          {/* Summary KPIs */}
          <section aria-label="Forecast summary" className="grid grid-cols-1 gap-3 sm:grid-cols-3 sm:gap-4">
            <ForecastKpiCard
              label={`Projected Spend (${horizon} mo)`}
              value={formatCurrency(forecast.totalProjectedSpend, settings)}
              hint={`Next ${horizon} months, including this month`}
              icon={Wallet}
              toneClass="bg-sky-50 text-sky-700"
            />
            <ForecastKpiCard
              label="Estimated Upcoming Items"
              value={String(forecast.estimatedItemCount)}
              hint="Priced from estimates, history, or renewal fees"
              icon={ClipboardList}
              toneClass="bg-emerald-50 text-emerald-700"
            />
            <ForecastKpiCard
              label="Unestimated Items"
              value={String(forecast.unestimatedItemCount)}
              hint={unestimatedDetail}
              icon={TriangleAlert}
              toneClass={
                forecast.unestimatedItemCount > 0
                  ? 'bg-amber-50 text-amber-700'
                  : 'bg-slate-100 text-slate-500'
              }
              valueClass={
                forecast.unestimatedItemCount > 0 ? 'text-amber-700' : 'text-slate-900'
              }
            />
          </section>

          {/* Monthly breakdown chart */}
          <section
            aria-labelledby="forecast-chart-heading"
            className="cc-card flex min-w-0 flex-col p-4 sm:p-5"
          >
            <div className="mb-3">
              <h2
                id="forecast-chart-heading"
                className="text-base font-semibold tracking-tight text-slate-900 sm:text-lg"
              >
                Monthly Breakdown
              </h2>
              <p className="mt-0.5 text-xs text-slate-500 sm:text-sm">
                Projected maintenance and renewal spend by month
              </p>
            </div>

            {forecast.totalProjectedSpend === 0 ? (
              <div className="flex h-64 w-full flex-col items-center justify-center rounded-xl border border-dashed border-slate-200 bg-slate-50/60 px-4 text-center">
                <BarChart3 className="h-6 w-6 text-slate-400" aria-hidden="true" />
                <p className="mt-2 text-sm font-medium text-slate-700">
                  No estimated upcoming costs in this horizon yet
                </p>
                <p className="mt-1 max-w-sm text-xs leading-5 text-slate-500">
                  {chartEmptyDetail}
                </p>
              </div>
            ) : !chartsReady ? (
              <div
                className="h-64 w-full min-w-0 animate-pulse rounded-xl bg-slate-100"
                aria-hidden="true"
              />
            ) : (
              <div className="h-64 w-full min-w-0">
                <ResponsiveContainer
                  width="100%"
                  height="100%"
                  minWidth={0}
                  initialDimension={{ width: 480, height: 256 }}
                >
                  <BarChart
                    data={forecast.monthlyBreakdown}
                    margin={{ top: 8, right: 8, left: 0, bottom: 0 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                    <XAxis
                      dataKey="label"
                      tickLine={false}
                      axisLine={false}
                      tick={{ fontSize: 11, fill: '#64748b' }}
                    />
                    <YAxis
                      width={52}
                      tickLine={false}
                      axisLine={false}
                      tick={{ fontSize: 11, fill: '#64748b' }}
                      tickFormatter={(value) => formatCompactCurrency(Number(value), settings)}
                    />
                    <Tooltip
                      cursor={{ fill: 'rgba(148, 163, 184, 0.16)' }}
                      content={({ active, payload, label }) => {
                        if (!active || !payload || payload.length === 0) return null;
                        const total = payload.reduce(
                          (sum, entry) => sum + numericValue(entry.value),
                          0,
                        );
                        const bucket = payload[0]?.payload as
                          | { unestimatedCount?: number }
                          | undefined;
                        const unestimatedCount = bucket?.unestimatedCount ?? 0;
                        return (
                          <div className="rounded-xl border border-slate-200 bg-white/95 px-3 py-2.5 text-xs shadow-lg backdrop-blur">
                            <p className="mb-1.5 font-semibold text-slate-900">{label}</p>
                            <ul className="space-y-1">
                              {payload.map((entry) => (
                                <li
                                  key={String(entry.dataKey ?? entry.name)}
                                  className="flex items-center justify-between gap-4"
                                >
                                  <span className="flex items-center gap-1.5 text-slate-600">
                                    <span
                                      className="h-2 w-2 shrink-0 rounded-full"
                                      style={{
                                        backgroundColor: entry.color ?? CHART_COLORS.fallback,
                                      }}
                                      aria-hidden="true"
                                    />
                                    {String(entry.name ?? entry.dataKey ?? '')}
                                  </span>
                                  <span className="font-semibold text-slate-900 tabular-nums">
                                    {formatCurrency(numericValue(entry.value), settings)}
                                  </span>
                                </li>
                              ))}
                            </ul>
                            <div className="mt-1.5 flex items-center justify-between gap-4 border-t border-slate-100 pt-1.5">
                              <span className="font-medium text-slate-600">Total</span>
                              <span className="font-semibold text-slate-900 tabular-nums">
                                {formatCurrency(total, settings)}
                              </span>
                            </div>
                            {unestimatedCount > 0 ? (
                              <p className="mt-1.5 text-[11px] text-amber-700">
                                {unestimatedCount} unestimated not included
                              </p>
                            ) : null}
                          </div>
                        );
                      }}
                    />
                    <Legend
                      iconType="circle"
                      iconSize={8}
                      wrapperStyle={{ fontSize: 12, paddingTop: 8 }}
                    />
                    <Bar
                      dataKey="maintenanceCost"
                      name="Maintenance"
                      stackId="forecast"
                      fill={CHART_COLORS.maintenance}
                      maxBarSize={44}
                    />
                    <Bar
                      dataKey="renewalCost"
                      name="Renewals"
                      stackId="forecast"
                      fill={CHART_COLORS.renewals}
                      radius={[4, 4, 0, 0]}
                      maxBarSize={44}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </section>

          {/* Itemized upcoming schedule */}
          <section aria-labelledby="forecast-schedule-heading" className="space-y-3 sm:space-y-4">
            <div className="flex flex-wrap items-end justify-between gap-2">
              <div className="min-w-0">
                <h2
                  id="forecast-schedule-heading"
                  className="text-base font-semibold tracking-tight text-slate-900 sm:text-lg"
                >
                  Upcoming Schedule
                </h2>
                <p className="mt-0.5 text-xs text-slate-500 sm:text-sm">
                  Due between {formatDateLabel(forecast.asOfDateIso)} and{' '}
                  {formatDateLabel(forecast.horizonEndDateIso)}
                </p>
              </div>
              <div
                role="group"
                aria-label="Filter upcoming items"
                className="flex flex-wrap items-center gap-1.5"
              >
                <FilterPill
                  tone="all"
                  label="All Upcoming"
                  count={forecast.items.length}
                  active={itemFilter === 'all'}
                  onClick={() => setItemFilter('all')}
                />
                <FilterPill
                  tone="unestimated"
                  label="Unestimated Only"
                  count={forecast.unestimatedItemCount}
                  active={itemFilter === 'unestimated'}
                  onClick={() => setItemFilter('unestimated')}
                />
              </div>
            </div>

            {forecast.items.length === 0 ? (
              <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-10 text-center">
                <CalendarRange className="h-6 w-6 text-slate-400" aria-hidden="true" />
                <p className="mt-2 text-sm font-semibold text-slate-800">
                  No upcoming items in this horizon
                </p>
                <p className="mt-1 max-w-md text-xs leading-5 text-slate-500">
                  No active maintenance schedules or renewals fall due within the next {horizon}{' '}
                  months. Try a longer horizon or add schedules and renewals for your vehicles.
                </p>
              </div>
            ) : visibleItems.length === 0 ? (
              <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-slate-200 bg-slate-50/60 px-6 py-8 text-center">
                <CheckCircle2 className="h-6 w-6 text-emerald-500" aria-hidden="true" />
                <p className="mt-2 text-sm font-medium text-slate-700">
                  No unestimated items in this horizon
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  Every upcoming cost already has a real price.
                </p>
              </div>
            ) : (
              <ul className="space-y-3">
                {visibleItems.map((item) => {
                  const isEditing = editingItemId === item.id;
                  const isSaving = savingItemId === item.id;
                  const inputId = `forecast-edit-${item.kind}-${item.sourceId}`;
                  const triggerLabel =
                    item.kind === 'maintenance'
                      ? item.costSource === 'user_estimate'
                        ? 'Edit estimate'
                        : 'Set estimate'
                      : 'Set cost';
                  const inputAriaLabel =
                    item.kind === 'maintenance'
                      ? `Estimated cost for ${item.title}`
                      : `Cost for ${item.title}`;

                  return (
                    <li
                      key={item.id}
                      className="cc-card print-break-avoid min-w-0 p-4"
                    >
                      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                        <div className="min-w-0 flex-1 space-y-2">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <h3 className="min-w-0 text-sm font-semibold break-words text-slate-900">
                              {item.title}
                            </h3>
                            <Badge
                              tone={item.kind === 'maintenance' ? 'sky' : 'violet'}
                              icon={item.kind === 'maintenance' ? Wrench : ShieldCheck}
                            >
                              {item.kind === 'maintenance' ? 'Maintenance' : 'Renewal'}
                            </Badge>
                            {showVehicleBadge ? (
                              <Badge tone="slate" icon={CarFront}>
                                {item.vehicleName}
                              </Badge>
                            ) : null}
                            {item.isOverdue ? (
                              <Badge tone="rose" icon={TriangleAlert}>
                                Overdue
                              </Badge>
                            ) : null}
                          </div>

                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
                            <span className="inline-flex items-center gap-1">
                              <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                              Due {formatDateLabel(item.dueDate)}
                            </span>
                            <span>{categoryLabel(item)}</span>
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className={`cc-chip ${SOURCE_BADGE_CLASSES[item.costSource]}`}
                            >
                              {sourceBadgeLabel(item)}
                            </span>
                          </div>
                        </div>

                        <div className="flex shrink-0 flex-wrap items-center gap-2 sm:flex-col sm:items-end sm:gap-2">
                          <p
                            className={`text-base font-bold tabular-nums ${
                              item.projectedCost == null
                                ? 'text-amber-700'
                                : 'text-slate-900'
                            }`}
                          >
                            {item.projectedCost != null
                              ? formatCurrency(item.projectedCost, settings)
                              : 'Unestimated'}
                          </p>
                          {!isEditing ? (
                            <button
                              type="button"
                              onClick={() => startEdit(item)}
                              disabled={savingItemId !== null}
                              className="cc-btn cc-btn-secondary min-h-[40px] px-3 text-xs"
                            >
                              <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                              {triggerLabel}
                            </button>
                          ) : null}
                        </div>
                      </div>

                      {isEditing ? (
                        <form
                          onSubmit={(event) => void handleSaveEstimate(event, item)}
                          noValidate
                          className="mt-3 rounded-xl border border-sky-200 bg-sky-50/60 p-3"
                        >
                          <div className="flex flex-wrap items-end gap-2">
                            <div className="min-w-0 flex-1 sm:max-w-xs">
                              <label
                                htmlFor={inputId}
                                className="cc-label text-xs"
                              >
                                {item.kind === 'maintenance'
                                  ? `Estimated cost (${settings.currencyCode})`
                                  : `Renewal cost (${settings.currencyCode})`}
                              </label>
                              <input
                                id={inputId}
                                type="number"
                                inputMode="decimal"
                                min={0}
                                step="any"
                                className="cc-input min-h-[40px] w-full tabular-nums"
                                placeholder="0.00"
                                value={editValue}
                                onChange={(event) => {
                                  setEditValue(event.target.value);
                                  if (editError) setEditError(null);
                                }}
                                aria-label={inputAriaLabel}
                                aria-invalid={editError ? true : undefined}
                                aria-describedby={editError ? `${inputId}-error` : undefined}
                                disabled={isSaving}
                              />
                            </div>
                            <button
                              type="submit"
                              className="cc-btn cc-btn-primary min-h-[40px] px-3 text-xs"
                              disabled={isSaving}
                            >
                              {isSaving ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                              ) : null}
                              {isSaving ? 'Saving…' : 'Save'}
                            </button>
                            <button
                              type="button"
                              className="cc-btn cc-btn-secondary min-h-[40px] px-3 text-xs"
                              onClick={cancelEdit}
                              disabled={isSaving}
                            >
                              Cancel
                            </button>
                          </div>
                          {editError ? (
                            <p
                              id={`${inputId}-error`}
                              role="alert"
                              className="cc-error"
                            >
                              <CircleAlert
                                className="mt-0.5 h-3.5 w-3.5 shrink-0"
                                aria-hidden="true"
                              />
                              <span>{editError}</span>
                            </p>
                          ) : null}
                        </form>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </div>
      )}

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

export default function ForecastPage() {
  return (
    <Suspense
      fallback={
        <AppShell>
          <PageHeader title="Cost Forecast" description={PAGE_DESCRIPTION} />
          <ForecastSkeleton />
        </AppShell>
      }
    >
      <ForecastContent />
    </Suspense>
  );
}
