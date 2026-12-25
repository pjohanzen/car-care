'use client';

import {
  Fragment,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  CarFront,
  CheckCircle2,
  CircleAlert,
  Download,
  Fuel,
  Gauge,
  Loader2,
  Pencil,
  Plus,
  Settings,
  Trash2,
  TrendingUp,
  Wallet,
  type LucideIcon,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { AppShell, PageHeader } from '@/components/layout/AppShell';
import { FuelLogModal, type FuelLogSaveMode } from '@/components/fuel/FuelLogModal';
import { EmptyState, ErrorNotice, LoadingRegion, Skeleton } from '@/components/ui/EmptyState';
import { Badge } from '@/components/ui/StatusBadge';
import { getErrorMessage, useCarCareData } from '@/hooks/useCarCareData';
import { exportFuelLogsToCsv, triggerBrowserDownload } from '@/lib/domain/exporters';
import {
  formatCurrency,
  formatDistance,
  formatEfficiencyUnit,
  todayIsoDate,
} from '@/lib/domain/formatters';
import {
  calculateFuelEfficiency,
  summarizeFuelEfficiency,
} from '@/lib/domain/fuel-calculator';
import { getRepositories } from '@/lib/repositories';
import type {
  AppSettings,
  DistanceUnit,
  FuelEfficiencyPoint,
  FuelLog,
} from '@/types/domain';

const PAGE_DESCRIPTION = 'Fuel fill-ups, costs, and real-world efficiency trends.';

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

/** `YYYY-MM-DD` → `Mar 21` for compact chart axis labels. */
function formatShortDateLabel(isoDate: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDate);
  if (!match) return isoDate;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (!Number.isFinite(year) || !Number.isFinite(month) || !Number.isFinite(day)) return isoDate;
  return new Date(year, month - 1, day).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
  });
}

function formatNumber(value: number, decimals = 2): string {
  const safe = Number.isFinite(value) ? value : 0;
  return safe.toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

function formatVolume(value: number, fuelUnit: string): string {
  const safe = Number.isFinite(value) ? value : 0;
  return `${safe.toLocaleString('en-US', { maximumFractionDigits: 2 })} ${fuelUnit}`;
}

function slugify(value: string): string {
  const slug = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || 'vehicle';
}

function sortLogsDescending(logs: FuelLog[]): FuelLog[] {
  return [...logs].sort((a, b) => {
    if (a.date !== b.date) return a.date < b.date ? 1 : -1;
    if (a.odometer !== b.odometer) return b.odometer - a.odometer;
    if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? 1 : -1;
    if (a.id !== b.id) return a.id < b.id ? 1 : -1;
    return 0;
  });
}

// ---------------------------------------------------------------------------
// KPI card
// ---------------------------------------------------------------------------

interface FuelKpiCardProps {
  label: string;
  value: string;
  unit?: string;
  hint: string;
  icon: LucideIcon;
  toneClass: string;
  valueClass?: string;
  compact?: boolean;
}

function FuelKpiCard({
  label,
  value,
  unit,
  hint,
  icon: Icon,
  toneClass,
  valueClass = 'text-slate-900',
  compact = false,
}: FuelKpiCardProps) {
  return (
    <div className="cc-card flex flex-col p-4 sm:p-5">
      <div className="flex items-center justify-between gap-2">
        <p className="text-[11px] font-semibold tracking-wide text-slate-500 uppercase sm:text-xs">{label}</p>
        <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${toneClass}`}>
          <Icon className="h-4 w-4" aria-hidden="true" />
        </span>
      </div>
      <p className="mt-2 flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
        <span
          className={`font-bold tracking-tight tabular-nums ${
            compact ? 'text-xl sm:text-2xl' : 'text-2xl sm:text-3xl'
          } ${valueClass}`}
        >
          {value}
        </span>
        {unit ? <span className="text-xs font-semibold text-slate-500">{unit}</span> : null}
      </p>
      <p className="mt-0.5 text-xs leading-5 text-slate-500">{hint}</p>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Efficiency trend chart
// ---------------------------------------------------------------------------

interface EfficiencyChartDatum {
  date: string;
  label: string;
  efficiency: number;
  distanceTraveled: number | null;
  costPerDistance: number | null;
}

interface EfficiencyTooltipProps {
  active?: boolean;
  payload?: ReadonlyArray<{ payload?: EfficiencyChartDatum }>;
  settings: AppSettings;
  distanceUnit: DistanceUnit;
  efficiencyUnit: string;
}

function EfficiencyTooltip({
  active,
  payload,
  settings,
  distanceUnit,
  efficiencyUnit,
}: EfficiencyTooltipProps) {
  if (!active || !payload || payload.length === 0) return null;
  const datum = payload[0]?.payload;
  if (!datum) return null;

  return (
    <div className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs shadow-lg">
      <p className="font-semibold text-slate-900">{formatDateLabel(datum.date)}</p>
      <p className="mt-1 text-slate-600">
        Efficiency:{' '}
        <span className="font-semibold text-sky-800 tabular-nums">
          {datum.efficiency.toFixed(2)} {efficiencyUnit}
        </span>
      </p>
      {datum.distanceTraveled != null ? (
        <p className="mt-0.5 text-slate-600">
          Distance:{' '}
          <span className="font-medium text-slate-800 tabular-nums">
            {formatDistance(datum.distanceTraveled, distanceUnit)}
          </span>
        </p>
      ) : null}
      {datum.costPerDistance != null ? (
        <p className="mt-0.5 text-slate-600">
          Fuel cost:{' '}
          <span className="font-medium text-slate-800 tabular-nums">
            {formatCurrency(datum.costPerDistance, settings)} / {distanceUnit}
          </span>
        </p>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Loading skeleton
// ---------------------------------------------------------------------------

function FuelSkeleton() {
  return (
    <LoadingRegion>
      <Skeleton className="h-20" />
      <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {[0, 1, 2, 3].map((key) => (
          <Skeleton key={key} className="h-32" />
        ))}
      </div>
      <Skeleton className="mt-5 h-80" />
      <Skeleton className="mt-5 h-64" />
    </LoadingRegion>
  );
}

// ---------------------------------------------------------------------------
// Page content
// ---------------------------------------------------------------------------

function FuelContent() {
  const { vehicles, fuelLogs, settings, isLoading, error, refresh } = useCarCareData();
  const searchParams = useSearchParams();
  const router = useRouter();
  const today = useMemo(() => todayIsoDate(), []);

  const newParam = searchParams.get('new') === '1';
  const urlVehicleId = searchParams.get('vehicleId');

  const [vehicleChoice, setVehicleChoice] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [editingLog, setEditingLog] = useState<FuelLog | null>(null);
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const [deleteBusyId, setDeleteBusyId] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 4500);
    return () => clearTimeout(timer);
  }, [toast]);

  const notify = useCallback((message: string) => setToast(message), []);

  const defaultVehicleId =
    urlVehicleId && vehicles.some((vehicle) => vehicle.id === urlVehicleId)
      ? urlVehicleId
      : (vehicles[0]?.id ?? '');
  const selectedVehicleId =
    vehicleChoice !== null && vehicles.some((vehicle) => vehicle.id === vehicleChoice)
      ? vehicleChoice
      : defaultVehicleId;
  const selectedVehicle = vehicles.find((vehicle) => vehicle.id === selectedVehicleId) ?? null;

  const cleanUrl = useMemo(
    () =>
      selectedVehicle
        ? `/fuel?vehicleId=${encodeURIComponent(selectedVehicle.id)}`
        : '/fuel',
    [selectedVehicle],
  );

  // Ascending by odometer then date — the order the efficiency calculator expects.
  const vehicleLogsAsc = useMemo(() => {
    if (!selectedVehicle) return [];
    const logs = fuelLogs.filter((log) => log.vehicleId === selectedVehicle.id);
    return [...logs].sort((a, b) => {
      if (a.odometer !== b.odometer) return a.odometer - b.odometer;
      if (a.date !== b.date) return a.date < b.date ? -1 : 1;
      if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? -1 : 1;
      if (a.id !== b.id) return a.id < b.id ? -1 : 1;
      return 0;
    });
  }, [fuelLogs, selectedVehicle]);

  const points = useMemo(() => calculateFuelEfficiency(vehicleLogsAsc), [vehicleLogsAsc]);
  const summary = useMemo(
    () => summarizeFuelEfficiency(points, vehicleLogsAsc),
    [points, vehicleLogsAsc],
  );

  const pointsByLogId = useMemo(() => {
    const map = new Map<string, FuelEfficiencyPoint>();
    for (const point of points) map.set(point.fuelLogId, point);
    return map;
  }, [points]);

  const historyRows = useMemo(() => sortLogsDescending(vehicleLogsAsc), [vehicleLogsAsc]);

  const efficiencyUnit = selectedVehicle
    ? formatEfficiencyUnit(selectedVehicle.distanceUnit, selectedVehicle.fuelUnit)
    : '';

  const chartData = useMemo<EfficiencyChartDatum[]>(() => {
    const data: EfficiencyChartDatum[] = [];
    for (const point of points) {
      if (point.efficiency == null || !Number.isFinite(point.efficiency)) continue;
      data.push({
        date: point.date,
        label: formatShortDateLabel(point.date),
        efficiency: Math.round(point.efficiency * 100) / 100,
        distanceTraveled: point.distanceTraveled,
        costPerDistance: point.costPerDistance,
      });
    }
    return data;
  }, [points]);

  const handleCloseCreate = useCallback(() => {
    setCreateOpen(false);
    if (newParam) router.replace(cleanUrl, { scroll: false });
  }, [newParam, router, cleanUrl]);

  const closeEdit = useCallback(() => setEditingLog(null), []);

  const handleSaved = useCallback(
    (saved: FuelLog, mode: FuelLogSaveMode) => {
      setCreateOpen(false);
      setEditingLog(null);
      if (newParam) router.replace(cleanUrl, { scroll: false });
      const vehicleName = vehicles.find((vehicle) => vehicle.id === saved.vehicleId)?.name;
      if (mode === 'created') {
        notify(
          `Fill-up logged${vehicleName ? ` for ${vehicleName}` : ''}${
            saved.isFullTank ? '' : ' (partial tank)'
          }.`,
        );
      } else {
        notify('Fill-up updated.');
      }
    },
    [newParam, router, cleanUrl, vehicles, notify],
  );

  const handleConfirmDelete = useCallback(async (log: FuelLog) => {
    setDeleteBusyId(log.id);
    setDeleteError(null);
    try {
      await getRepositories().fuelLogs.delete(log.id);
      setPendingDeleteId(null);
      setToast(`Fill-up on ${formatDateLabel(log.date)} deleted.`);
    } catch (err) {
      setDeleteError(getErrorMessage(err, 'Could not delete this fill-up. Please try again.'));
    } finally {
      setDeleteBusyId(null);
    }
  }, []);

  const handleExportCsv = () => {
    if (!selectedVehicle || historyRows.length === 0) return;
    const csv = exportFuelLogsToCsv(historyRows, { [selectedVehicle.id]: selectedVehicle });
    const fileName = `car-care-fuel-${slugify(selectedVehicle.name)}-${today}.csv`;
    triggerBrowserDownload(csv, fileName, 'text/csv;charset=utf-8');
    notify(
      `Exported ${historyRows.length} ${historyRows.length === 1 ? 'fill-up' : 'fill-ups'} to ${fileName}.`,
    );
  };

  const loading = isLoading;
  const showCreateModal = (createOpen || newParam) && !loading && vehicles.length > 0;

  let body: ReactNode;
  if (loading) {
    body = <FuelSkeleton />;
  } else if (error) {
    body = <ErrorNotice message={error} onRetry={() => void refresh()} />;
  } else if (vehicles.length === 0 || !selectedVehicle) {
    body = (
      <EmptyState
        icon={CarFront}
        title="Add a vehicle to start tracking fuel"
        description="Fuel fill-ups, costs, and efficiency trends are tracked per vehicle, using that vehicle’s distance unit and fuel unit. Add a car, motorcycle, or EV to your garage to begin."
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
  } else {
    const unit = selectedVehicle.distanceUnit;
    const fuelUnit = selectedVehicle.fuelUnit;

    const averageEfficiency = summary.averageEfficiency;
    const latestEfficiency = summary.latestEfficiency;
    const bestEfficiency = summary.bestEfficiency;
    const totalSpendHint =
      summary.averageCostPerDistance != null
        ? `Avg ${formatCurrency(summary.averageCostPerDistance, settings)} / ${unit} · ${formatVolume(
            summary.totalVolume,
            fuelUnit,
          )} total`
        : summary.totalFuelCost > 0
          ? `${formatVolume(summary.totalVolume, fuelUnit)} across ${historyRows.length} ${
              historyRows.length === 1 ? 'fill-up' : 'fill-ups'
            }`
          : 'No fill-ups logged for this vehicle yet';

    body = (
      <>
        {/* Vehicle selector */}
        <section aria-label="Fuel log vehicle" className="cc-card mb-5 p-4">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
            <div className="w-full lg:max-w-sm">
              <label htmlFor="fuel-vehicle-filter" className="cc-label text-xs">
                Vehicle
              </label>
              <select
                id="fuel-vehicle-filter"
                className="cc-input"
                value={selectedVehicle.id}
                onChange={(event) => setVehicleChoice(event.target.value)}
              >
                {vehicles.map((vehicle) => (
                  <option key={vehicle.id} value={vehicle.id}>
                    {vehicle.name}
                    {vehicle.plateNumber ? ` · ${vehicle.plateNumber}` : ''}
                  </option>
                ))}
              </select>
            </div>
            <dl className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-slate-600">
              <div className="flex items-center gap-1.5">
                <dt className="flex items-center gap-1 text-slate-500">
                  <Gauge className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                  Odometer
                </dt>
                <dd className="font-semibold text-slate-900 tabular-nums">
                  {formatDistance(selectedVehicle.currentOdometer, unit)}
                </dd>
              </div>
              <div className="flex items-center gap-1.5">
                <dt className="flex items-center gap-1 text-slate-500">
                  <Fuel className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                  Fuel unit
                </dt>
                <dd className="font-semibold text-slate-900">{fuelUnit}</dd>
              </div>
              <div className="flex items-center gap-1.5">
                <dt className="text-slate-500">Efficiency unit</dt>
                <dd className="font-semibold text-slate-900">{efficiencyUnit}</dd>
              </div>
            </dl>
          </div>
        </section>

        {/* KPI cards */}
        <section aria-label="Fuel efficiency summary" className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4 lg:grid-cols-4">
          <FuelKpiCard
            label="Average Efficiency"
            value={averageEfficiency != null ? formatNumber(averageEfficiency, 2) : '—'}
            unit={averageEfficiency != null ? efficiencyUnit : undefined}
            hint={
              summary.validFullTankSegments > 0
                ? `Across ${summary.validFullTankSegments} full-tank ${
                    summary.validFullTankSegments === 1 ? 'segment' : 'segments'
                  }`
                : 'Needs two full-tank fill-ups to start'
            }
            icon={Gauge}
            toneClass="bg-sky-50 text-sky-700"
          />
          <FuelKpiCard
            label="Latest Fill-Up Efficiency"
            value={latestEfficiency != null ? formatNumber(latestEfficiency, 2) : '—'}
            unit={latestEfficiency != null ? efficiencyUnit : undefined}
            hint={
              latestEfficiency != null
                ? 'Most recent completed full-tank segment'
                : 'No completed full-tank segment yet'
            }
            icon={Fuel}
            toneClass="bg-emerald-50 text-emerald-700"
          />
          <FuelKpiCard
            label="Best Efficiency"
            value={bestEfficiency != null ? formatNumber(bestEfficiency, 2) : '—'}
            unit={bestEfficiency != null ? efficiencyUnit : undefined}
            hint={
              bestEfficiency != null
                ? 'Highest full-tank segment on record'
                : 'No completed full-tank segment yet'
            }
            icon={TrendingUp}
            toneClass="bg-amber-50 text-amber-700"
            valueClass={bestEfficiency != null ? 'text-emerald-700' : 'text-slate-900'}
          />
          <FuelKpiCard
            label="Total Fuel Spend"
            value={formatCurrency(summary.totalFuelCost, settings)}
            hint={totalSpendHint}
            icon={Wallet}
            toneClass="bg-violet-50 text-violet-700"
            compact
          />
        </section>

        {/* Efficiency trend chart */}
        <section aria-labelledby="fuel-trend-heading" className="cc-card mt-5 overflow-hidden">
          <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-100 px-4 py-4 sm:px-5">
            <div className="min-w-0">
              <h2 id="fuel-trend-heading" className="text-base font-semibold tracking-tight text-slate-900">
                Fuel Efficiency Trend
              </h2>
              <p className="mt-0.5 text-sm leading-6 text-slate-600">
                Full-tank-to-full-tank efficiency for {selectedVehicle.name} in {efficiencyUnit}.
              </p>
            </div>
            {summary.validFullTankSegments >= 2 ? (
              <Badge tone="sky">
                {summary.validFullTankSegments} full-tank segments
              </Badge>
            ) : null}
          </div>

          <div className="px-4 py-4 sm:px-5">
            {chartData.length >= 2 ? (
              <div className="h-64 w-full min-w-0 sm:h-72">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={chartData} margin={{ top: 8, right: 12, left: -8, bottom: 0 }}>
                    <defs>
                      <linearGradient id="fuelEfficiencyFill" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#0369a1" stopOpacity={0.28} />
                        <stop offset="95%" stopColor="#0369a1" stopOpacity={0.02} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                    <XAxis
                      dataKey="label"
                      tick={{ fontSize: 11, fill: '#64748b' }}
                      tickLine={false}
                      axisLine={{ stroke: '#cbd5e1' }}
                      minTickGap={16}
                    />
                    <YAxis
                      tick={{ fontSize: 11, fill: '#64748b' }}
                      tickLine={false}
                      axisLine={false}
                      width={44}
                      domain={['auto', 'auto']}
                      tickFormatter={(value) => Number(value).toFixed(1)}
                    />
                    <Tooltip
                      content={
                        <EfficiencyTooltip
                          settings={settings}
                          distanceUnit={unit}
                          efficiencyUnit={efficiencyUnit}
                        />
                      }
                      cursor={{ stroke: '#cbd5e1', strokeDasharray: '3 3' }}
                    />
                    <Area
                      type="monotone"
                      dataKey="efficiency"
                      name="Efficiency"
                      stroke="#0369a1"
                      strokeWidth={2}
                      fill="url(#fuelEfficiencyFill)"
                      dot={{ r: 3, fill: '#0369a1', strokeWidth: 0 }}
                      activeDot={{ r: 5 }}
                      isAnimationActive={false}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 bg-slate-50 px-6 py-10 text-center">
                <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-sky-50 text-sky-700 ring-1 ring-sky-100">
                  <TrendingUp className="h-5 w-5" aria-hidden="true" />
                </span>
                <p className="mt-3 text-sm font-semibold text-slate-900">
                  Log at least 2 full-tank fill-ups to plot your efficiency trend
                </p>
                <p className="mt-1 max-w-md text-sm leading-6 text-slate-600">
                  Efficiency is calculated between consecutive full tanks in {efficiencyUnit}. Partial
                  fill-ups in between are accumulated into the next full-tank segment.
                  {chartData.length === 1
                    ? ' You have 1 valid full-tank segment so far — log one more to unlock the chart.'
                    : ''}
                </p>
              </div>
            )}
          </div>
        </section>

        {/* Fill-up history */}
        <section aria-labelledby="fuel-history-heading" className="cc-card mt-5 overflow-hidden">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 px-4 py-4 sm:px-5">
            <div className="min-w-0">
              <h2 id="fuel-history-heading" className="text-base font-semibold tracking-tight text-slate-900">
                Fill-Up History
              </h2>
              <p className="mt-0.5 text-sm leading-6 text-slate-600">
                {historyRows.length} {historyRows.length === 1 ? 'fill-up' : 'fill-ups'} for{' '}
                {selectedVehicle.name}, newest first.
              </p>
            </div>
            <button
              type="button"
              className="cc-btn cc-btn-secondary min-h-[40px] px-3 text-xs"
              onClick={handleExportCsv}
              disabled={historyRows.length === 0}
            >
              <Download className="h-4 w-4" aria-hidden="true" />
              Export CSV
            </button>
          </div>

          {historyRows.length === 0 ? (
            <div className="px-5 py-10 text-center">
              <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-50 text-amber-700 ring-1 ring-amber-100">
                <Fuel className="h-5 w-5" aria-hidden="true" />
              </span>
              <h3 className="mt-3 text-sm font-semibold text-slate-900">
                No fill-ups logged for {selectedVehicle.name} yet
              </h3>
              <p className="mx-auto mt-1 max-w-md text-sm leading-6 text-slate-600">
                Record your next fill-up with the odometer reading and mark whether it filled the tank. The
                second full tank unlocks your first real efficiency reading.
              </p>
              <button
                type="button"
                className="cc-btn cc-btn-primary mt-4"
                onClick={() => setCreateOpen(true)}
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                Log First Fill-Up
              </button>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[820px] text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-100 bg-slate-50/70 text-[11px] tracking-wide text-slate-500 uppercase">
                    <th scope="col" className="px-4 py-2.5 font-semibold sm:px-5">
                      Date
                    </th>
                    <th scope="col" className="px-3 py-2.5 font-semibold">
                      Odometer
                    </th>
                    <th scope="col" className="px-3 py-2.5 font-semibold">
                      Volume
                    </th>
                    <th scope="col" className="px-3 py-2.5 font-semibold">
                      Price / {fuelUnit}
                    </th>
                    <th scope="col" className="px-3 py-2.5 font-semibold">
                      Total Cost
                    </th>
                    <th scope="col" className="px-3 py-2.5 font-semibold">
                      Tank
                    </th>
                    <th scope="col" className="px-3 py-2.5 font-semibold">
                      Efficiency
                    </th>
                    <th scope="col" className="px-3 py-2.5 font-semibold">
                      Station
                    </th>
                    <th scope="col" className="px-4 py-2.5 text-right font-semibold sm:px-5">
                      Actions
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {historyRows.map((log) => {
                    const point = pointsByLogId.get(log.id);
                    const isConfirming = pendingDeleteId === log.id;
                    const isDeleting = deleteBusyId === log.id;
                    return (
                      <Fragment key={log.id}>
                        <tr className={isConfirming ? 'bg-rose-50/60' : 'hover:bg-slate-50/60'}>
                          <td className="px-4 py-3 align-top whitespace-nowrap sm:px-5">
                            <span className="block font-medium text-slate-900 tabular-nums">
                              {formatDateLabel(log.date)}
                            </span>
                            {log.notes?.trim() ? (
                              <span
                                className="mt-0.5 block max-w-[14rem] truncate text-xs text-slate-500"
                                title={log.notes}
                              >
                                {log.notes}
                              </span>
                            ) : null}
                          </td>
                          <td className="px-3 py-3 align-top whitespace-nowrap text-slate-700 tabular-nums">
                            {formatDistance(log.odometer, unit)}
                          </td>
                          <td className="px-3 py-3 align-top whitespace-nowrap text-slate-700 tabular-nums">
                            {formatVolume(log.volume, fuelUnit)}
                          </td>
                          <td className="px-3 py-3 align-top whitespace-nowrap text-slate-700 tabular-nums">
                            {formatCurrency(log.pricePerUnit, settings)}
                          </td>
                          <td className="px-3 py-3 align-top font-semibold whitespace-nowrap text-slate-900 tabular-nums">
                            {formatCurrency(log.totalCost, settings)}
                          </td>
                          <td className="px-3 py-3 align-top whitespace-nowrap">
                            <Badge tone={log.isFullTank ? 'emerald' : 'slate'}>
                              {log.isFullTank ? 'Full' : 'Partial'}
                            </Badge>
                          </td>
                          <td className="px-3 py-3 align-top whitespace-nowrap tabular-nums">
                            {point?.efficiency != null ? (
                              <span className="font-semibold text-slate-900">
                                {formatNumber(point.efficiency, 2)}{' '}
                                <span className="text-xs font-normal text-slate-500">
                                  {efficiencyUnit}
                                </span>
                              </span>
                            ) : (
                              <span
                                className="text-slate-400"
                                title={
                                  log.isFullTank
                                    ? 'Baseline full tank or no earlier full tank to compare against'
                                    : 'Partial fill-ups are rolled into the next full tank'
                                }
                              >
                                —
                              </span>
                            )}
                          </td>
                          <td
                            className="max-w-[11rem] truncate px-3 py-3 align-top text-slate-600"
                            title={log.station || undefined}
                          >
                            {log.station?.trim() || '—'}
                          </td>
                          <td className="px-4 py-3 text-right align-top whitespace-nowrap sm:px-5">
                            <div className="inline-flex items-center gap-0.5">
                              <button
                                type="button"
                                className="cc-icon-btn h-9 min-h-[36px] w-9 min-w-[36px]"
                                aria-label={`Edit fill-up on ${formatDateLabel(log.date)}`}
                                title="Edit fill-up"
                                onClick={() => setEditingLog(log)}
                              >
                                <Pencil className="h-4 w-4" aria-hidden="true" />
                              </button>
                              <button
                                type="button"
                                className="cc-icon-btn h-9 min-h-[36px] w-9 min-w-[36px] text-rose-700 hover:bg-rose-50 hover:text-rose-800"
                                aria-label={`Delete fill-up on ${formatDateLabel(log.date)}`}
                                title="Delete fill-up"
                                onClick={() => {
                                  setPendingDeleteId(log.id);
                                  setDeleteError(null);
                                }}
                              >
                                <Trash2 className="h-4 w-4" aria-hidden="true" />
                              </button>
                            </div>
                          </td>
                        </tr>

                        {isConfirming ? (
                          <tr className="bg-rose-50/60">
                            <td colSpan={9} className="px-4 py-3 sm:px-5">
                              <div
                                role="alertdialog"
                                aria-label={`Delete fill-up on ${formatDateLabel(log.date)}`}
                                className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between"
                              >
                                <div className="min-w-0">
                                  <p className="text-sm font-semibold text-slate-900">
                                    Delete the {formatDateLabel(log.date)} fill-up?
                                  </p>
                                  <p className="mt-0.5 text-xs leading-5 text-slate-600">
                                    It will be removed from {selectedVehicle.name}’s fuel history and
                                    efficiency trend. This cannot be undone.
                                  </p>
                                  {deleteError ? (
                                    <p role="alert" className="cc-error">
                                      <CircleAlert
                                        className="mt-0.5 h-3.5 w-3.5 shrink-0"
                                        aria-hidden="true"
                                      />
                                      <span className="min-w-0">{deleteError}</span>
                                    </p>
                                  ) : null}
                                </div>
                                <div className="flex shrink-0 flex-wrap gap-2">
                                  <button
                                    type="button"
                                    className="cc-btn cc-btn-danger min-h-[40px] px-3 text-xs"
                                    onClick={() => void handleConfirmDelete(log)}
                                    disabled={isDeleting}
                                  >
                                    {isDeleting ? (
                                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                                    ) : (
                                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                                    )}
                                    {isDeleting ? 'Deleting…' : 'Delete Fill-Up'}
                                  </button>
                                  <button
                                    type="button"
                                    className="cc-btn cc-btn-secondary min-h-[40px] px-3 text-xs"
                                    onClick={() => {
                                      setPendingDeleteId(null);
                                      setDeleteError(null);
                                    }}
                                    disabled={isDeleting}
                                  >
                                    Cancel
                                  </button>
                                </div>
                              </div>
                            </td>
                          </tr>
                        ) : null}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </>
    );
  }

  return (
    <AppShell>
      <PageHeader
        title="Fuel Log"
        description={PAGE_DESCRIPTION}
        actions={
          vehicles.length > 0 ? (
            <button type="button" className="cc-btn cc-btn-primary" onClick={() => setCreateOpen(true)}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              Log Fill-Up
            </button>
          ) : null
        }
      />

      {body}

      {/* Create modal (button or ?new=1) */}
      {showCreateModal ? (
        <FuelLogModal
          open
          onClose={handleCloseCreate}
          vehicles={vehicles}
          settings={settings}
          defaultVehicleId={selectedVehicle?.id}
          onSaved={handleSaved}
        />
      ) : null}

      {/* Edit modal */}
      {editingLog ? (
        <FuelLogModal
          key={editingLog.id}
          open
          onClose={closeEdit}
          vehicles={vehicles}
          settings={settings}
          existing={editingLog}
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

export default function FuelPage() {
  return (
    <Suspense
      fallback={
        <AppShell>
          <PageHeader title="Fuel Log" description={PAGE_DESCRIPTION} />
          <FuelSkeleton />
        </AppShell>
      }
    >
      <FuelContent />
    </Suspense>
  );
}
