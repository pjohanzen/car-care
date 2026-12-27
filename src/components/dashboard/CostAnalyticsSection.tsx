'use client';

import { useEffect, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { BarChart3, CalendarDays, CalendarRange, Gauge, PieChart as PieChartIcon, Wallet } from 'lucide-react';
import { formatCurrency, formatDistance } from '@/lib/domain/formatters';
import type { CostAnalyticsSummary, CostCategoryKey } from '@/lib/domain/cost-analytics';
import type { AppSettings } from '@/types/domain';

/** Category palette shared by the stacked bars and the donut breakdown. */
const CATEGORY_COLORS: Record<CostCategoryKey, string> = {
  maintenance: '#0369a1',
  repairs: '#d97706',
  fuel: '#059669',
  paperwork: '#6366f1',
  mods: '#db2777',
};

const FALLBACK_COLOR = '#64748b';
const TOP_BAR_RADIUS: [number, number, number, number] = [4, 4, 0, 0];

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

function formatPercentage(value: number): string {
  const safe = Number.isFinite(value) ? value : 0;
  return `${safe.toFixed(safe > 0 && safe < 10 ? 1 : 0)}%`;
}

interface SpendKpiCardProps {
  label: string;
  value?: string;
  placeholder?: string;
  hint: string;
  icon: typeof Wallet;
  toneClass: string;
  valueClass?: string;
}

function SpendKpiCard({
  label,
  value,
  placeholder,
  hint,
  icon: Icon,
  toneClass,
  valueClass = 'text-slate-900',
}: SpendKpiCardProps) {
  return (
    <div className="cc-card flex flex-col p-4 sm:p-5">
      <div className="flex items-center justify-between gap-2">
        <p className="text-[11px] font-semibold tracking-wide text-slate-500 uppercase sm:text-xs">
          {label}
        </p>
        <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${toneClass}`}>
          <Icon className="h-4 w-4" aria-hidden="true" />
        </span>
      </div>
      {value != null ? (
        <p className={`mt-2 text-2xl font-bold tracking-tight tabular-nums sm:text-3xl ${valueClass}`}>
          {value}
        </p>
      ) : (
        <p className="mt-2.5 text-sm leading-5 font-semibold text-slate-500">{placeholder}</p>
      )}
      <p className="mt-0.5 text-xs text-slate-500">{hint}</p>
    </div>
  );
}

interface CostAnalyticsSectionProps {
  summary: CostAnalyticsSummary;
  settings: AppSettings;
  /** Present when the dashboard is scoped to a single vehicle; omitted for All Vehicles. */
  selectedVehicleName?: string;
  /** Whether installed mods spend is folded into totals, charts, and categories. Defaults to false. */
  includeMods?: boolean;
  /** When provided, renders an accessible switch to include/exclude Mods & Upgrades. */
  onToggleIncludeMods?: (next: boolean) => void;
}

/**
 * Dashboard cost analytics: spend KPIs, a 6-month stacked spend trend, a category
 * donut with an exact ledger, and a per-vehicle cost-per-distance comparison.
 *
 * Charts render only after mount so Recharts never measures a zero-size container
 * during SSR — keeping hydration and the console completely clean.
 */
export function CostAnalyticsSection({
  summary,
  settings,
  selectedVehicleName,
  includeMods = false,
  onToggleIncludeMods,
}: CostAnalyticsSectionProps) {
  const [chartsReady, setChartsReady] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => setChartsReady(true), 0);
    return () => clearTimeout(timer);
  }, []);

  const hasSpend = summary.lifetimeSpend > 0;
  const pieData = summary.categories.filter((category) => category.amount > 0);
  const showPerVehicle = !selectedVehicleName && summary.vehicleCostPerDistance.length > 1;
  const costPerDistance = summary.primaryCostPerDistance;
  const scopeLabel = selectedVehicleName ? selectedVehicleName : 'All vehicles';

  return (
    <section aria-labelledby="cost-analytics-heading" className="space-y-4 sm:space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h2
            id="cost-analytics-heading"
            className="text-base font-semibold tracking-tight text-slate-900 sm:text-lg"
          >
            Cost Analytics
          </h2>
          <p className="mt-0.5 text-sm text-slate-600">
            Spending across{' '}
            {includeMods
              ? 'maintenance, repairs, fuel, paperwork, and mods'
              : 'maintenance, repairs, fuel, and paperwork'}{' '}
            — {scopeLabel}.
          </p>
        </div>
        {onToggleIncludeMods ? (
          <div className="flex flex-wrap items-center gap-2">
            {summary.modsSpend > 0 ? (
              <span
                className={`cc-chip ${
                  includeMods
                    ? 'border-pink-200 bg-pink-50 text-pink-800'
                    : 'border-slate-200 bg-slate-50 text-slate-600'
                }`}
              >
                {includeMods
                  ? 'Mods included'
                  : `Mods excluded (${formatCurrency(summary.modsSpend, settings)})`}
              </span>
            ) : null}
            <button
              type="button"
              role="switch"
              aria-checked={includeMods}
              aria-label="Include Mods & Upgrades"
              onClick={() => onToggleIncludeMods(!includeMods)}
              className="inline-flex min-h-[40px] cursor-pointer items-center gap-2 rounded-full border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition-colors hover:border-sky-300 hover:bg-sky-50 hover:text-sky-800"
            >
              <span
                aria-hidden="true"
                className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                  includeMods ? 'bg-pink-600' : 'bg-slate-300'
                }`}
              >
                <span
                  className={`inline-block h-4 w-4 transform rounded-full bg-white shadow-sm transition-transform ${
                    includeMods ? 'translate-x-4' : 'translate-x-0.5'
                  }`}
                />
              </span>
              Include Mods &amp; Upgrades
            </button>
          </div>
        ) : null}
      </div>

      {/* Spend KPIs */}
      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        <SpendKpiCard
          label="This Month"
          value={formatCurrency(summary.monthSpend, settings)}
          hint="Current calendar month"
          icon={CalendarDays}
          toneClass="bg-sky-50 text-sky-700"
        />
        <SpendKpiCard
          label="This Year"
          value={formatCurrency(summary.yearSpend, settings)}
          hint="Current calendar year"
          icon={CalendarRange}
          toneClass="bg-indigo-50 text-indigo-700"
        />
        <SpendKpiCard
          label="Lifetime Spend"
          value={formatCurrency(summary.lifetimeSpend, settings)}
          hint="All recorded costs"
          icon={Wallet}
          toneClass="bg-emerald-50 text-emerald-700"
        />
        <SpendKpiCard
          label="Cost per Distance"
          value={
            costPerDistance
              ? `${formatCurrency(costPerDistance.value, settings)} / ${costPerDistance.unit}`
              : undefined
          }
          placeholder="Need 2+ odometer logs"
          hint={
            costPerDistance
              ? 'Tracked spend ÷ odometer distance'
              : 'Log odometer readings to unlock this'
          }
          icon={Gauge}
          toneClass="bg-amber-50 text-amber-700"
        />
      </div>

      {/* Charts */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* Monthly spend trend */}
        <div className="cc-card flex min-w-0 flex-col p-4 sm:p-5">
          <div className="mb-3">
            <h3 className="text-sm font-semibold tracking-tight text-slate-900">
              Monthly Spend Trend
            </h3>
            <p className="mt-0.5 text-xs text-slate-500">Last 6 months, stacked by category</p>
          </div>

          {!hasSpend ? (
            <div className="flex h-64 w-full flex-col items-center justify-center rounded-xl border border-dashed border-slate-200 bg-slate-50/60 px-4 text-center">
              <BarChart3 className="h-6 w-6 text-slate-400" aria-hidden="true" />
              <p className="mt-2 text-sm font-medium text-slate-700">No spending recorded yet</p>
              <p className="mt-1 max-w-xs text-xs leading-5 text-slate-500">
                Log a service visit, fuel fill-up, or renewal and your 6-month trend will show up
                here.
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
                <BarChart data={summary.monthlyTrend} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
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
                      const total = payload.reduce((sum, entry) => sum + numericValue(entry.value), 0);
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
                                    style={{ backgroundColor: entry.color ?? FALLBACK_COLOR }}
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
                    dataKey="maintenance"
                    name="Maintenance"
                    stackId="spend"
                    fill={CATEGORY_COLORS.maintenance}
                    maxBarSize={44}
                  />
                  <Bar
                    dataKey="repairs"
                    name="Repairs"
                    stackId="spend"
                    fill={CATEGORY_COLORS.repairs}
                    maxBarSize={44}
                  />
                  <Bar
                    dataKey="fuel"
                    name="Fuel"
                    stackId="spend"
                    fill={CATEGORY_COLORS.fuel}
                    maxBarSize={44}
                  />
                  <Bar
                    dataKey="paperwork"
                    name="Paperwork"
                    stackId="spend"
                    fill={CATEGORY_COLORS.paperwork}
                    radius={includeMods ? undefined : TOP_BAR_RADIUS}
                    maxBarSize={44}
                  />
                  {includeMods ? (
                    <Bar
                      dataKey="mods"
                      name="Mods & Upgrades"
                      stackId="spend"
                      fill={CATEGORY_COLORS.mods}
                      radius={TOP_BAR_RADIUS}
                      maxBarSize={44}
                    />
                  ) : null}
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        {/* Spend breakdown by category */}
        <div className="cc-card flex min-w-0 flex-col p-4 sm:p-5">
          <div className="mb-3">
            <h3 className="text-sm font-semibold tracking-tight text-slate-900">
              Spend Breakdown by Category
            </h3>
            <p className="mt-0.5 text-xs text-slate-500">Lifetime share of recorded costs</p>
          </div>

          {!hasSpend ? (
            <div className="flex h-64 w-full flex-col items-center justify-center rounded-xl border border-dashed border-slate-200 bg-slate-50/60 px-4 text-center">
              <PieChartIcon className="h-6 w-6 text-slate-400" aria-hidden="true" />
              <p className="mt-2 text-sm font-medium text-slate-700">No category breakdown yet</p>
              <p className="mt-1 max-w-xs text-xs leading-5 text-slate-500">
                Once you record a cost, this donut shows how your spend splits across the{' '}
                {includeMods ? 'five' : 'four'} categories.
              </p>
            </div>
          ) : (
            <div className="grid h-64 grid-cols-1 items-center gap-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
              {!chartsReady ? (
                <div className="h-full min-h-40 w-full animate-pulse rounded-xl bg-slate-100" aria-hidden="true" />
              ) : (
                <div className="h-56 w-full min-w-0 sm:h-full">
                  <ResponsiveContainer
                    width="100%"
                    height="100%"
                    minWidth={0}
                    initialDimension={{ width: 220, height: 224 }}
                  >
                    <PieChart>
                      <Tooltip
                        content={({ active, payload }) => {
                          if (!active || !payload || payload.length === 0) return null;
                          const entry = payload[0];
                          if (!entry) return null;
                          const category = pieData.find((item) => item.label === entry.name);
                          return (
                            <div className="rounded-xl border border-slate-200 bg-white/95 px-3 py-2 text-xs shadow-lg backdrop-blur">
                              <p className="flex items-center gap-1.5 font-semibold text-slate-900">
                                <span
                                  className="h-2 w-2 shrink-0 rounded-full"
                                  style={{
                                    backgroundColor:
                                      (category && CATEGORY_COLORS[category.key]) ?? FALLBACK_COLOR,
                                  }}
                                  aria-hidden="true"
                                />
                                {String(entry.name ?? '')}
                              </p>
                              <p className="mt-1 font-semibold text-slate-900 tabular-nums">
                                {formatCurrency(numericValue(entry.value), settings)}
                                {category ? (
                                  <span className="ml-1 font-normal text-slate-500">
                                    ({formatPercentage(category.percentage)})
                                  </span>
                                ) : null}
                              </p>
                            </div>
                          );
                        }}
                      />
                      <Pie
                        data={pieData}
                        dataKey="amount"
                        nameKey="label"
                        innerRadius="58%"
                        outerRadius="84%"
                        paddingAngle={2}
                        stroke="#ffffff"
                        strokeWidth={2}
                      >
                        {pieData.map((category) => (
                          <Cell
                            key={category.key}
                            fill={CATEGORY_COLORS[category.key] ?? FALLBACK_COLOR}
                          />
                        ))}
                      </Pie>
                    </PieChart>
                  </ResponsiveContainer>
                </div>
              )}

              <ul className="space-y-2.5" aria-label="Spend by category">
                {summary.categories.map((category) => (
                  <li key={category.key} className="flex items-start justify-between gap-3">
                    <span className="flex min-w-0 items-center gap-2">
                      <span
                        className="mt-0.5 h-2.5 w-2.5 shrink-0 rounded-full"
                        style={{
                          backgroundColor: CATEGORY_COLORS[category.key] ?? FALLBACK_COLOR,
                        }}
                        aria-hidden="true"
                      />
                      <span className="truncate text-sm text-slate-700">{category.label}</span>
                    </span>
                    <span className="shrink-0 text-right">
                      <span className="block text-sm font-semibold text-slate-900 tabular-nums">
                        {formatCurrency(category.amount, settings)}
                      </span>
                      <span className="block text-[11px] text-slate-500 tabular-nums">
                        {formatPercentage(category.percentage)}
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </div>

      {/* Per-vehicle cost per distance comparison */}
      {showPerVehicle ? (
        <div className="cc-card p-4 sm:p-5">
          <div className="mb-3">
            <h3 className="text-sm font-semibold tracking-tight text-slate-900">
              Cost per Distance by Vehicle
            </h3>
            <p className="mt-0.5 text-xs text-slate-500">
              Compare how much each vehicle costs to run per unit of tracked distance.
            </p>
          </div>
          <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {summary.vehicleCostPerDistance.map((entry) => (
              <li
                key={entry.vehicleId}
                className="flex flex-col rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-3"
              >
                <p className="truncate text-sm font-semibold text-slate-900">{entry.vehicleName}</p>
                <p className="mt-1 text-lg font-bold tracking-tight text-slate-900 tabular-nums">
                  {entry.costPerDistance != null
                    ? `${formatCurrency(entry.costPerDistance, settings)} / ${entry.distanceUnit}`
                    : 'Need 2+ odometer logs'}
                </p>
                <p className="mt-0.5 text-xs text-slate-500 tabular-nums">
                  {formatCurrency(entry.totalSpend, settings)} spent
                  {entry.trackedDistance != null
                    ? ` · ${formatDistance(entry.trackedDistance, entry.distanceUnit)} tracked`
                    : ''}
                </p>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}
