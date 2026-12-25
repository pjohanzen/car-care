'use client';

import { useMemo } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { ArrowLeft, FileText, Gauge, Printer } from 'lucide-react';
import { AppShell } from '@/components/layout/AppShell';
import { VEHICLE_TYPE_META } from '@/components/garage/VehicleCard';
import { EmptyState, ErrorNotice, LoadingRegion, Skeleton } from '@/components/ui/EmptyState';
import { Badge, StatusBadge } from '@/components/ui/StatusBadge';
import { useVehicleDetails } from '@/hooks/useCarCareData';
import {
  computeCostAnalytics,
  type CategorySpendItem,
  type CostCategoryKey,
} from '@/lib/domain/cost-analytics';
import { calculateFuelEfficiency, summarizeFuelEfficiency } from '@/lib/domain/fuel-calculator';
import {
  formatCurrency,
  formatDistance,
  formatEfficiencyUnit,
  todayIsoDate,
} from '@/lib/domain/formatters';
import { getPhLtoRenewalSchedule } from '@/lib/domain/lto-helper';
import { evaluateRenewal, evaluateVehicleMaintenance } from '@/lib/domain/reminder-engine';
import type {
  AppSettings,
  Attachment,
  FuelLog,
  MaintenanceCategory,
  MaintenanceEvaluation,
  MaintenanceItem,
  ReminderStatus,
  Renewal,
  RenewalType,
  ServiceLogItem,
  ServiceLogWithDetails,
  Vehicle,
  VehicleSpec,
} from '@/types/domain';

// ---------------------------------------------------------------------------
// Labels & helpers
// ---------------------------------------------------------------------------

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

const STATUS_RANK: Record<ReminderStatus, number> = { OVERDUE: 0, DUE_SOON: 1, OK: 2 };

type SpecTextFieldKey = Exclude<keyof VehicleSpec, 'id' | 'vehicleId' | 'customFields' | 'updatedAt'>;

const SPEC_FIELDS: Array<{ key: SpecTextFieldKey; label: string }> = [
  { key: 'oilViscosity', label: 'Oil Viscosity' },
  { key: 'oilCapacity', label: 'Oil Capacity' },
  { key: 'oilFilterPart', label: 'Oil Filter Part #' },
  { key: 'airFilterPart', label: 'Air Filter Part #' },
  { key: 'cabinFilterPart', label: 'Cabin Filter Part #' },
  { key: 'tireSizeFront', label: 'Front Tire Size' },
  { key: 'tirePressureFront', label: 'Front Tire PSI' },
  { key: 'tireSizeRear', label: 'Rear Tire Size' },
  { key: 'tirePressureRear', label: 'Rear Tire PSI' },
  { key: 'lugTorque', label: 'Lug Torque' },
  { key: 'batteryGroup', label: 'Battery Group' },
  { key: 'wiperSizeDriver', label: 'Wiper — Driver' },
  { key: 'wiperSizePassenger', label: 'Wiper — Passenger' },
  { key: 'wiperSizeRear', label: 'Wiper — Rear' },
  { key: 'bulbCodes', label: 'Bulb Codes' },
];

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

function categoryAmount(categories: CategorySpendItem[], key: CostCategoryKey): number {
  return categories.find((category) => category.key === key)?.amount ?? 0;
}

// ---------------------------------------------------------------------------
// Small building blocks
// ---------------------------------------------------------------------------

function SectionHeading({
  id,
  number,
  title,
  aside,
}: {
  id: string;
  number: string;
  title: string;
  aside?: string;
}) {
  return (
    <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 border-b border-slate-200 pb-1.5 break-after-avoid">
      <div className="flex items-baseline gap-2">
        <span className="font-mono text-xs font-bold text-sky-700">{number}.</span>
        <h2 id={id} className="text-sm font-bold tracking-wide text-slate-900 uppercase">
          {title}
        </h2>
      </div>
      {aside ? <span className="text-[11px] text-slate-500">{aside}</span> : null}
    </div>
  );
}

function DetailItem({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-[10px] font-semibold tracking-wide text-slate-500 uppercase">{label}</dt>
      <dd className="mt-0.5 text-sm font-semibold break-words text-slate-900 tabular-nums">{value}</dd>
    </div>
  );
}

function SummaryTile({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="bg-white px-3 py-2.5 print-break-avoid">
      <dt className="text-[10px] font-semibold tracking-wide text-slate-500 uppercase">{label}</dt>
      <dd className="mt-1 text-base font-bold tracking-tight break-words text-slate-900 tabular-nums">
        {value}
      </dd>
      {hint ? <p className="mt-0.5 text-[11px] text-slate-500">{hint}</p> : null}
    </div>
  );
}

function VisitItemGroup({
  title,
  items,
  settings,
}: {
  title: string;
  items: ServiceLogItem[];
  settings: AppSettings;
}) {
  if (items.length === 0) return null;
  return (
    <div>
      <p className="text-[10px] font-semibold tracking-wide text-slate-500 uppercase">{title}</p>
      <ul className="mt-1 space-y-1">
        {items.map((item) => (
          <li
            key={item.id}
            className="flex flex-col gap-0.5 text-xs sm:flex-row sm:items-baseline sm:justify-between sm:gap-3"
          >
            <span className="min-w-0 font-medium break-words text-slate-800">
              {item.name}
              {item.notes?.trim() ? (
                <span className="font-normal text-slate-500"> — {item.notes.trim()}</span>
              ) : null}
            </span>
            <span className="shrink-0 text-[11px] text-slate-500 tabular-nums">
              Parts {formatCurrency(item.partsCost, settings)}
              <span aria-hidden="true"> · </span>
              Labor {formatCurrency(item.laborCost, settings)}
              <span aria-hidden="true"> · </span>
              <span className="font-semibold text-slate-800">
                Subtotal {formatCurrency(item.partsCost + item.laborCost, settings)}
              </span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Passport document
// ---------------------------------------------------------------------------

interface PassportContentProps {
  vehicle: Vehicle;
  spec: VehicleSpec | null;
  maintenanceItems: MaintenanceItem[];
  serviceLogsWithDetails: ServiceLogWithDetails[];
  attachments: Attachment[];
  fuelLogs: FuelLog[];
  renewals: Renewal[];
  settings: AppSettings;
  today: string;
}

function PassportContent({
  vehicle,
  spec,
  maintenanceItems,
  serviceLogsWithDetails,
  attachments,
  fuelLogs,
  renewals,
  settings,
  today,
}: PassportContentProps) {
  const meta = VEHICLE_TYPE_META[vehicle.type] ?? VEHICLE_TYPE_META.other;
  const titleLine = [vehicle.year, vehicle.make, vehicle.model].filter(Boolean).join(' ');

  const lto = vehicle.plateNumber ? getPhLtoRenewalSchedule(vehicle.plateNumber, today) : null;
  const ltoText =
    lto && lto.valid && lto.renewalMonthName
      ? `LTO — ${lto.renewalMonthName}${lto.weekNumber ? ` (Week ${lto.weekNumber})` : ''}`
      : null;

  const populatedSpecs = useMemo(() => {
    const rows: Array<{ label: string; value: string }> = [];
    for (const field of SPEC_FIELDS) {
      const value = (spec?.[field.key] ?? '').trim();
      if (value) rows.push({ label: field.label, value });
    }
    for (const custom of spec?.customFields ?? []) {
      const label = custom.label.trim();
      const value = custom.value.trim();
      if (label && value) rows.push({ label, value });
    }
    return rows;
  }, [spec]);

  const scheduleEvaluations = useMemo(() => {
    const active = maintenanceItems.filter((item) => item.isActive);
    return [...evaluateVehicleMaintenance(active, vehicle, settings, today)].sort((a, b) => {
      const rank = STATUS_RANK[a.status] - STATUS_RANK[b.status];
      if (rank !== 0) return rank;
      return a.item.name.localeCompare(b.item.name);
    });
  }, [maintenanceItems, vehicle, settings, today]);

  const sortedVisits = useMemo(
    () =>
      [...serviceLogsWithDetails].sort((a, b) => {
        if (a.log.date !== b.log.date) return a.log.date < b.log.date ? 1 : -1;
        if (a.log.odometer !== b.log.odometer) return b.log.odometer - a.log.odometer;
        if (a.log.createdAt !== b.log.createdAt) return a.log.createdAt < b.log.createdAt ? 1 : -1;
        return a.log.id.localeCompare(b.log.id);
      }),
    [serviceLogsWithDetails],
  );

  const sortedRenewals = useMemo(
    () =>
      [...renewals].sort((a, b) => {
        if (a.expiryDate !== b.expiryDate) return a.expiryDate < b.expiryDate ? -1 : 1;
        return a.title.localeCompare(b.title);
      }),
    [renewals],
  );

  const costAnalytics = useMemo(
    () =>
      computeCostAnalytics({
        vehicles: [vehicle],
        serviceLogsWithDetails,
        fuelLogs,
        renewals,
        vehicleId: vehicle.id,
        asOfDateIso: today,
        trendMonths: 6,
      }),
    [vehicle, serviceLogsWithDetails, fuelLogs, renewals, today],
  );

  const fuelEfficiency = useMemo(() => {
    const points = calculateFuelEfficiency(fuelLogs);
    return summarizeFuelEfficiency(points, fuelLogs);
  }, [fuelLogs]);

  const averageEfficiencyText =
    fuelEfficiency.averageEfficiency != null
      ? `${fuelEfficiency.averageEfficiency.toFixed(2)} ${formatEfficiencyUnit(
          vehicle.distanceUnit,
          vehicle.fuelUnit,
        )}`
      : 'Need 2+ full tanks';

  const costPerDistanceText = costAnalytics.primaryCostPerDistance
    ? `${formatCurrency(costAnalytics.primaryCostPerDistance.value, settings)} / ${
        costAnalytics.primaryCostPerDistance.unit
      }`
    : 'Need 2+ odometer logs';

  const visitCount = serviceLogsWithDetails.length;
  const recordSummary = `${visitCount} ${visitCount === 1 ? 'visit' : 'visits'} · ${
    renewals.length
  } ${renewals.length === 1 ? 'renewal' : 'renewals'} · ${fuelLogs.length} ${
    fuelLogs.length === 1 ? 'fill-up' : 'fill-ups'
  }`;

  return (
    <>
      {/* Screen-only action bar */}
      <div className="print:hidden mb-4 flex flex-col gap-3 sm:mb-5 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <Link
            href={`/vehicles/${vehicle.id}`}
            className="inline-flex min-h-[40px] items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-slate-900"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            Back to {vehicle.name}
          </Link>
          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
            <Badge tone="sky" icon={FileText}>
              Service Passport
            </Badge>
            <span className="text-xs text-slate-500 tabular-nums">{recordSummary}</span>
          </div>
        </div>
        <button
          type="button"
          onClick={() => window.print()}
          className="cc-btn cc-btn-primary shrink-0"
        >
          <Printer className="h-4 w-4" aria-hidden="true" />
          Print / Save as PDF
        </button>
      </div>
      <p className="print:hidden mb-4 text-xs leading-5 text-slate-500">
        Tip: choose “Save as PDF” as the destination in the print dialog to keep a digital copy for
        resale or your glovebox.
      </p>

      {/* Printable document */}
      <article className="passport-sheet space-y-7 rounded-2xl border border-slate-200 bg-white p-6 text-slate-900 shadow-sm sm:p-10 print:space-y-5 print:rounded-none print:border-0 print:p-0 print:shadow-none">
        {/* 1. Passport header */}
        <header className="border-b-2 border-slate-900 pb-5">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
            <p className="text-[11px] font-bold tracking-[0.18em] text-sky-700 uppercase">
              Car Care — Vehicle Service Passport
            </p>
            <p className="text-[11px] text-slate-500 tabular-nums">
              Generated on {formatDateLabel(today)}
            </p>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <h1 className="text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
              {vehicle.name}
            </h1>
            <span className="cc-chip border-slate-300 bg-slate-50 text-[11px] text-slate-700">
              {meta.label}
            </span>
          </div>
          <p className="mt-1 text-sm font-medium text-slate-600">
            {titleLine || 'Year, make, and model not set'}
          </p>

          <dl className="mt-5 grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-3">
            <DetailItem label="Vehicle Type" value={meta.label} />
            <DetailItem label="Plate Number" value={vehicle.plateNumber?.trim() || '—'} />
            {ltoText ? <DetailItem label="LTO Renewal Window" value={ltoText} /> : null}
            <DetailItem label="VIN" value={vehicle.vin?.trim() || '—'} />
            <DetailItem label="Color" value={vehicle.color?.trim() || '—'} />
            <DetailItem
              label="Current Odometer"
              value={formatDistance(vehicle.currentOdometer, vehicle.distanceUnit)}
            />
            <DetailItem
              label="Odometer Updated"
              value={formatDateLabel(vehicle.odometerUpdatedAt)}
            />
          </dl>
        </header>

        {/* 2. Glovebox quick specs reference */}
        <section aria-labelledby="passport-specs-heading">
          <SectionHeading id="passport-specs-heading" number="2" title="Glovebox Quick Specs Reference" />
          {populatedSpecs.length === 0 ? (
            <p className="rounded-xl border border-dashed border-slate-300 px-3 py-4 text-sm text-slate-500">
              No specifications recorded yet.
            </p>
          ) : (
            <dl className="grid grid-cols-2 overflow-hidden rounded-lg border-t border-l border-slate-200 sm:grid-cols-3 print:grid-cols-3">
              {populatedSpecs.map((entry, index) => (
                <div
                  key={`${entry.label}-${index}`}
                  className="min-w-0 border-r border-b border-slate-200 bg-white px-3 py-2 print-break-avoid"
                >
                  <dt className="text-[10px] font-semibold tracking-wide text-slate-500 uppercase">
                    {entry.label}
                  </dt>
                  <dd className="mt-0.5 text-sm font-semibold break-words text-slate-900">
                    {entry.value}
                  </dd>
                </div>
              ))}
            </dl>
          )}
        </section>

        {/* 3. Ownership & cost summary */}
        <section aria-labelledby="passport-summary-heading">
          <SectionHeading
            id="passport-summary-heading"
            number="3"
            title="Ownership & Cost Summary"
          />
          <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-slate-200 bg-slate-200 sm:grid-cols-4 print:grid-cols-4">
            <SummaryTile
              label="Total Service Visits"
              value={String(visitCount)}
              hint={visitCount === 1 ? 'recorded visit' : 'recorded visits'}
            />
            <SummaryTile
              label="Lifetime Spend"
              value={formatCurrency(costAnalytics.lifetimeSpend, settings)}
              hint="services + fuel + paperwork"
            />
            <SummaryTile
              label="Maintenance"
              value={formatCurrency(
                categoryAmount(costAnalytics.categories, 'maintenance'),
                settings,
              )}
            />
            <SummaryTile
              label="Repairs"
              value={formatCurrency(categoryAmount(costAnalytics.categories, 'repairs'), settings)}
            />
            <SummaryTile
              label="Fuel"
              value={formatCurrency(categoryAmount(costAnalytics.categories, 'fuel'), settings)}
            />
            <SummaryTile
              label="Paperwork"
              value={formatCurrency(categoryAmount(costAnalytics.categories, 'paperwork'), settings)}
            />
            <SummaryTile
              label="Average Fuel Efficiency"
              value={averageEfficiencyText}
              hint={
                fuelEfficiency.validFullTankSegments > 0
                  ? `${fuelEfficiency.validFullTankSegments} full-tank ${
                      fuelEfficiency.validFullTankSegments === 1 ? 'segment' : 'segments'
                    }`
                  : undefined
              }
            />
            <SummaryTile
              label="Tracked Cost per Distance"
              value={costPerDistanceText}
              hint="tracked spend ÷ odometer distance"
            />
          </dl>
        </section>

        {/* 4. Maintenance schedule snapshot */}
        <section aria-labelledby="passport-schedule-heading">
          <SectionHeading
            id="passport-schedule-heading"
            number="4"
            title="Maintenance Schedule Snapshot"
            aside={`${scheduleEvaluations.length} active ${
              scheduleEvaluations.length === 1 ? 'item' : 'items'
            }`}
          />
          {scheduleEvaluations.length === 0 ? (
            <p className="rounded-xl border border-dashed border-slate-300 px-3 py-4 text-sm text-slate-500">
              No active maintenance items recorded yet.
            </p>
          ) : (
            <div className="overflow-x-auto print:overflow-visible">
              <table className="w-full min-w-[680px] border-collapse text-left text-xs print:min-w-0">
                <thead>
                  <tr>
                    {[
                      'Item',
                      'Category',
                      'Intervals',
                      'Last Done',
                      'Next Due',
                      'Status',
                    ].map((heading) => (
                      <th
                        key={heading}
                        scope="col"
                        className="border-b border-slate-300 pr-3 pb-1.5 text-[10px] font-semibold tracking-wide text-slate-500 uppercase"
                      >
                        {heading}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {scheduleEvaluations.map((evaluation: MaintenanceEvaluation) => {
                    const item = evaluation.item;
                    return (
                      <tr key={item.id} className="print-break-avoid">
                        <td className="border-b border-slate-100 py-2 pr-3 align-top font-semibold text-slate-900">
                          {item.name}
                        </td>
                        <td className="border-b border-slate-100 py-2 pr-3 align-top text-slate-600">
                          {CATEGORY_LABELS[item.category] ?? 'Other'}
                        </td>
                        <td className="border-b border-slate-100 py-2 pr-3 align-top text-slate-600 tabular-nums">
                          <span className="block">
                            Distance:{' '}
                            {item.intervalDistance != null
                              ? formatDistance(item.intervalDistance, vehicle.distanceUnit)
                              : '—'}
                          </span>
                          <span className="block">
                            Time:{' '}
                            {item.intervalMonths != null ? `${item.intervalMonths} mo` : '—'}
                          </span>
                        </td>
                        <td className="border-b border-slate-100 py-2 pr-3 align-top text-slate-600 tabular-nums">
                          <span className="block">
                            {item.lastDoneDate ? formatDateLabel(item.lastDoneDate) : '—'}
                          </span>
                          <span className="block">
                            {item.lastDoneOdometer != null
                              ? formatDistance(item.lastDoneOdometer, vehicle.distanceUnit)
                              : '—'}
                          </span>
                        </td>
                        <td className="border-b border-slate-100 py-2 pr-3 align-top text-slate-600 tabular-nums">
                          <span className="block">
                            {evaluation.nextDueOdometer != null
                              ? formatDistance(evaluation.nextDueOdometer, vehicle.distanceUnit)
                              : '—'}
                          </span>
                          <span className="block">
                            {evaluation.nextDueDate ? formatDateLabel(evaluation.nextDueDate) : '—'}
                          </span>
                        </td>
                        <td className="border-b border-slate-100 py-2 pr-3 align-top">
                          <StatusBadge status={evaluation.status} label={evaluation.status} />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* 5. Chronological service history ledger */}
        <section aria-labelledby="passport-history-heading">
          <SectionHeading
            id="passport-history-heading"
            number="5"
            title="Chronological Service History Ledger"
            aside={`${sortedVisits.length} ${sortedVisits.length === 1 ? 'visit' : 'visits'} · newest first`}
          />
          {sortedVisits.length === 0 ? (
            <p className="rounded-xl border border-dashed border-slate-300 px-3 py-4 text-sm text-slate-500">
              No service visits recorded yet.
            </p>
          ) : (
            <div className="space-y-3">
              {sortedVisits.map((visit) => {
                const { log } = visit;
                const scheduledItems = visit.items.filter((item) => item.itemType === 'scheduled');
                const repairItems = visit.items.filter((item) => item.itemType === 'repair');
                const receipts =
                  visit.attachments.length > 0
                    ? visit.attachments
                    : attachments.filter(
                        (attachment) =>
                          attachment.entityType === 'service_log' && attachment.entityId === log.id,
                      );
                const shopLabel = log.isDiy ? 'DIY' : log.shopName?.trim() || 'Shop';

                return (
                  <article
                    key={log.id}
                    className="print-break-avoid break-inside-avoid rounded-xl border border-slate-200 px-3.5 py-3"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                          <h3 className="text-sm font-bold break-words text-slate-900">{log.title}</h3>
                          <span className="cc-chip border-slate-200 bg-slate-50 text-[10px] text-slate-600">
                            {shopLabel}
                          </span>
                        </div>
                        <p className="mt-0.5 text-xs text-slate-500 tabular-nums">
                          {formatDateLabel(log.date)}
                          <span aria-hidden="true"> · </span>
                          {formatDistance(log.odometer, vehicle.distanceUnit)}
                          {log.warrantyExpiryDate ? (
                            <>
                              <span aria-hidden="true"> · </span>
                              Warranty until {formatDateLabel(log.warrantyExpiryDate)}
                            </>
                          ) : null}
                        </p>
                      </div>
                      <p className="shrink-0 text-sm font-bold text-slate-900 tabular-nums">
                        {formatCurrency(log.totalCost, settings)}
                      </p>
                    </div>

                    {visit.items.length > 0 ? (
                      <div className="mt-2.5 space-y-2 border-t border-slate-100 pt-2.5">
                        <VisitItemGroup
                          title="Scheduled Maintenance"
                          items={scheduledItems}
                          settings={settings}
                        />
                        <VisitItemGroup title="Repairs" items={repairItems} settings={settings} />
                      </div>
                    ) : null}

                    <div className="mt-2.5 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 border-t border-slate-100 pt-2 text-[11px] text-slate-500 tabular-nums">
                      <span>
                        Parts {formatCurrency(log.totalPartsCost, settings)}
                        <span aria-hidden="true"> · </span>
                        Labor {formatCurrency(log.totalLaborCost, settings)}
                      </span>
                      <span className="font-semibold text-slate-800">
                        Visit total: {formatCurrency(log.totalCost, settings)}
                      </span>
                    </div>

                    {receipts.length > 0 ? (
                      <p className="mt-1.5 flex items-start gap-1.5 text-[11px] leading-5 text-slate-600">
                        <FileText
                          className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400"
                          aria-hidden="true"
                        />
                        <span className="min-w-0">
                          <span className="font-semibold text-slate-700">Receipts:</span>{' '}
                          {receipts.map((receipt) => receipt.fileName).join(', ')}
                        </span>
                      </p>
                    ) : null}

                    {log.notes?.trim() ? (
                      <p className="mt-1.5 text-xs leading-5 break-words text-slate-600">
                        <span className="font-semibold text-slate-700">Notes:</span>{' '}
                        {log.notes.trim()}
                      </p>
                    ) : null}
                  </article>
                );
              })}
            </div>
          )}
        </section>

        {/* 6. Paperwork & renewals ledger */}
        <section aria-labelledby="passport-renewals-heading">
          <SectionHeading
            id="passport-renewals-heading"
            number="6"
            title="Paperwork & Renewals Ledger"
            aside={`${sortedRenewals.length} tracked`}
          />
          {sortedRenewals.length === 0 ? (
            <p className="rounded-xl border border-dashed border-slate-300 px-3 py-4 text-sm text-slate-500">
              No paperwork or renewals recorded yet.
            </p>
          ) : (
            <div className="overflow-x-auto print:overflow-visible">
              <table className="w-full min-w-[760px] border-collapse text-left text-xs print:min-w-0">
                <thead>
                  <tr>
                    {[
                      'Type',
                      'Title',
                      'Provider',
                      'Policy / Ref #',
                      'Issue Date',
                      'Expiry Date',
                      'Cost',
                      'Status',
                    ].map((heading) => (
                      <th
                        key={heading}
                        scope="col"
                        className="border-b border-slate-300 pr-3 pb-1.5 text-[10px] font-semibold tracking-wide text-slate-500 uppercase"
                      >
                        {heading}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {sortedRenewals.map((renewal) => {
                    const evaluation = evaluateRenewal(renewal, settings, today);
                    return (
                      <tr key={renewal.id} className="print-break-avoid">
                        <td className="border-b border-slate-100 py-2 pr-3 align-top text-slate-600">
                          {RENEWAL_TYPE_LABELS[renewal.type] ?? 'Other'}
                        </td>
                        <td className="border-b border-slate-100 py-2 pr-3 align-top font-semibold text-slate-900">
                          {renewal.title}
                        </td>
                        <td className="border-b border-slate-100 py-2 pr-3 align-top text-slate-600">
                          {renewal.provider?.trim() || '—'}
                        </td>
                        <td className="border-b border-slate-100 py-2 pr-3 align-top font-mono text-[11px] text-slate-600">
                          {renewal.policyOrRefNumber?.trim() || '—'}
                        </td>
                        <td className="border-b border-slate-100 py-2 pr-3 align-top text-slate-600 tabular-nums">
                          {renewal.issueDate ? formatDateLabel(renewal.issueDate) : '—'}
                        </td>
                        <td className="border-b border-slate-100 py-2 pr-3 align-top text-slate-600 tabular-nums">
                          {formatDateLabel(renewal.expiryDate)}
                        </td>
                        <td className="border-b border-slate-100 py-2 pr-3 align-top text-slate-700 tabular-nums">
                          {formatCurrency(renewal.cost, settings)}
                        </td>
                        <td className="border-b border-slate-100 py-2 pr-3 align-top">
                          <StatusBadge status={evaluation.status} label={evaluation.status} />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* 7. Passport footer */}
        <footer className="border-t border-slate-300 pt-3 text-center text-[11px] leading-5 text-slate-500">
          Generated locally from Car Care (offline-first service passport) — verify receipts for
          resale transfers.
        </footer>
      </article>
    </>
  );
}

// ---------------------------------------------------------------------------
// Loading / error / not-found states
// ---------------------------------------------------------------------------

function PassportSkeleton() {
  return (
    <LoadingRegion>
      <Skeleton className="h-10 w-48" />
      <Skeleton className="mt-4 h-[720px]" />
    </LoadingRegion>
  );
}

function PassportBackLink() {
  return (
    <Link
      href="/garage"
      className="mb-3 inline-flex min-h-[40px] items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-slate-900"
    >
      <ArrowLeft className="h-4 w-4" aria-hidden="true" />
      Back to Garage
    </Link>
  );
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

function VehiclePassport({ vehicleId }: { vehicleId: string }) {
  const {
    vehicle,
    spec,
    maintenanceItems,
    serviceLogsWithDetails,
    attachments,
    fuelLogs,
    renewals,
    settings,
    isLoading,
    error,
    refresh,
  } = useVehicleDetails(vehicleId);
  const today = useMemo(() => todayIsoDate(), []);

  if (isLoading) {
    return (
      <AppShell>
        <PassportSkeleton />
      </AppShell>
    );
  }

  if (error) {
    return (
      <AppShell>
        <PassportBackLink />
        <ErrorNotice message={error} onRetry={() => void refresh()} />
      </AppShell>
    );
  }

  if (!vehicle) {
    return (
      <AppShell>
        <EmptyState
          icon={Gauge}
          title="Vehicle not found"
          description="This vehicle may have been deleted, or the link is out of date. Head back to your garage to pick another vehicle and print its Service Passport."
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

  return (
    <AppShell>
      <PassportContent
        vehicle={vehicle}
        spec={spec}
        maintenanceItems={maintenanceItems}
        serviceLogsWithDetails={serviceLogsWithDetails}
        attachments={attachments}
        fuelLogs={fuelLogs}
        renewals={renewals}
        settings={settings}
        today={today}
      />
    </AppShell>
  );
}

export default function VehiclePassportPage() {
  const params = useParams();
  const rawId = params?.id;
  const vehicleId = (Array.isArray(rawId) ? rawId[0] : rawId) ?? '';

  return <VehiclePassport key={vehicleId} vehicleId={vehicleId} />;
}
