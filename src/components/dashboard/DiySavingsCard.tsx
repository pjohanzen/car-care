'use client';

import Link from 'next/link';
import { ChevronRight, Hammer, Plus, TrendingDown } from 'lucide-react';
import { formatCurrency } from '@/lib/domain/formatters';
import type { DiySavingsSummary } from '@/lib/domain/diy-savings';
import type { AppSettings } from '@/types/domain';

interface DiySavingsCardProps {
  summary: DiySavingsSummary;
  settings: AppSettings;
}

const MAX_RECENT_ENTRIES = 4;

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

/**
 * Dashboard DIY Savings card. Strictly renders real savings computed by
 * `computeDiySavings` — visits without an explicit comparable shop quote are
 * never estimated or counted.
 */
export function DiySavingsCard({ summary, settings }: DiySavingsCardProps) {
  const hasComparableVisits = summary.comparableVisitCount > 0;
  const recentEntries = summary.entries.slice(0, MAX_RECENT_ENTRIES);

  return (
    <section
      aria-labelledby="diy-savings-heading"
      className="cc-card flex min-w-0 flex-col p-4 sm:p-5"
    >
      <div className="flex items-start gap-3">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700">
          <Hammer className="h-4 w-4" aria-hidden="true" />
        </span>
        <div className="min-w-0">
          <h2
            id="diy-savings-heading"
            className="text-base font-semibold tracking-tight text-slate-900"
          >
            DIY Savings
          </h2>
          <p className="mt-0.5 text-xs leading-5 text-slate-500">
            Real savings from DIY visits compared against a shop quote you entered.
          </p>
        </div>
      </div>

      {hasComparableVisits ? (
        <>
          {/* Total savings KPI */}
          <div className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50/70 p-3.5 sm:p-4">
            <div className="flex items-center justify-between gap-2">
              <p className="text-[11px] font-semibold tracking-wide text-emerald-700 uppercase">
                Total DIY Savings
              </p>
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-emerald-100 text-emerald-700">
                <TrendingDown className="h-4 w-4" aria-hidden="true" />
              </span>
            </div>
            <p className="mt-1 text-2xl font-bold tracking-tight text-emerald-700 tabular-nums sm:text-3xl">
              {formatCurrency(summary.totalSaved, settings)}
            </p>
            <p className="mt-0.5 text-xs text-emerald-800/80 tabular-nums">
              {summary.comparableVisitCount} of {summary.totalDiyVisitCount} DIY visits compared
            </p>
          </div>

          {/* Actual vs quoted */}
          <dl className="mt-3 grid grid-cols-2 gap-2.5">
            <div className="min-w-0 rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2.5">
              <dt className="text-[11px] font-semibold tracking-wide text-slate-500 uppercase">
                Actual DIY Spend
              </dt>
              <dd className="mt-0.5 text-sm font-bold break-words text-slate-900 tabular-nums">
                {formatCurrency(summary.totalDiyActualCost, settings)}
              </dd>
            </div>
            <div className="min-w-0 rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2.5">
              <dt className="text-[11px] font-semibold tracking-wide text-slate-500 uppercase">
                Quoted Shop Cost
              </dt>
              <dd className="mt-0.5 text-sm font-bold break-words text-slate-900 tabular-nums">
                {formatCurrency(summary.totalEstimatedShopCost, settings)}
              </dd>
            </div>
          </dl>

          {/* Recent comparable visits */}
          <ul
            aria-label="Recent DIY savings"
            className="mt-3 divide-y divide-slate-100 overflow-hidden rounded-xl border border-slate-200 bg-white"
          >
            {recentEntries.map((entry) => (
              <li
                key={entry.serviceLogId}
                className="flex flex-col gap-1 px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between sm:gap-3"
              >
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-slate-900">{entry.title}</p>
                  <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-xs text-slate-500">
                    <span className="min-w-0 truncate">{entry.vehicleName}</span>
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums">{formatDateLabel(entry.date)}</span>
                  </p>
                </div>
                <div className="shrink-0 text-left sm:text-right">
                  <p className="text-xs font-semibold text-emerald-700 tabular-nums">
                    Saved {formatCurrency(entry.savedAmount, settings)}
                  </p>
                  <p className="mt-0.5 text-[11px] break-words text-slate-500 tabular-nums">
                    {formatCurrency(entry.actualCost, settings)} actual vs{' '}
                    {formatCurrency(entry.estimatedShopCost, settings)} quoted
                  </p>
                </div>
              </li>
            ))}
          </ul>

          <div className="mt-auto flex justify-end pt-3">
            <Link
              href="/service"
              className="inline-flex min-h-[40px] items-center gap-1 rounded-lg px-2 text-sm font-semibold text-sky-700 hover:bg-sky-50 hover:text-sky-800"
            >
              View service history
              <ChevronRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          </div>
        </>
      ) : (
        <div className="mt-4 flex flex-1 flex-col items-center justify-center rounded-xl border border-dashed border-slate-200 bg-slate-50/60 px-4 py-6 text-center">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700">
            <TrendingDown className="h-5 w-5" aria-hidden="true" />
          </span>
          <p className="mt-2 text-sm font-medium text-slate-700">No comparable DIY visits yet</p>
          <p className="mt-1 max-w-sm text-xs leading-5 text-slate-500">
            Add an optional comparable shop quote when logging a DIY service visit to track real savings.
          </p>
          <Link href="/service?new=1" className="cc-btn cc-btn-primary mt-4 px-3.5 text-xs">
            <Plus className="h-4 w-4" aria-hidden="true" />
            Log DIY Visit
          </Link>
        </div>
      )}
    </section>
  );
}
