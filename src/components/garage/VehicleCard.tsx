'use client';

import { useMemo, useState, type FormEvent } from 'react';
import Link from 'next/link';
import {
  Archive,
  ArchiveRestore,
  ArrowRight,
  Bike,
  CalendarClock,
  CarFront,
  Check,
  CheckCircle2,
  CircleAlert,
  Clock,
  Eye,
  Gauge,
  Loader2,
  Pencil,
  Trash2,
  TriangleAlert,
  Truck,
  Zap,
  type LucideIcon,
} from 'lucide-react';
import { Badge } from '@/components/ui/StatusBadge';
import { getErrorMessage } from '@/hooks/useCarCareData';
import { formatDistance, todayIsoDate } from '@/lib/domain/formatters';
import { getPhLtoRenewalSchedule } from '@/lib/domain/lto-helper';
import { evaluateVehicleMaintenance } from '@/lib/domain/reminder-engine';
import { getRepositories } from '@/lib/repositories';
import type { AppSettings, MaintenanceItem, Vehicle, VehicleType } from '@/types/domain';

export const VEHICLE_TYPE_META: Record<
  VehicleType,
  { label: string; icon: LucideIcon; iconClass: string }
> = {
  car: { label: 'Car', icon: CarFront, iconClass: 'bg-sky-50 text-sky-700' },
  motorcycle: { label: 'Motorcycle', icon: Bike, iconClass: 'bg-violet-50 text-violet-700' },
  ev_hybrid: { label: 'Hybrid / EV', icon: Zap, iconClass: 'bg-emerald-50 text-emerald-700' },
  other: { label: 'Other', icon: Truck, iconClass: 'bg-slate-100 text-slate-700' },
};

type CardMode = 'active' | 'archived';
type PendingAction = 'archive' | 'restore' | 'delete';

interface VehicleCardProps {
  vehicle: Vehicle;
  /** All maintenance items owned by the data hook; the card filters to this vehicle. */
  maintenanceItems: MaintenanceItem[];
  settings: AppSettings;
  onEdit: (vehicle: Vehicle) => void;
  /** Optional toast callback so the page can confirm archive/restore/delete. */
  onNotify?: (message: string) => void;
  mode?: CardMode;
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

const CONFIRM_COPY: Record<
  PendingAction,
  { title: (name: string) => string; body: string; button: string; tone: 'primary' | 'danger' }
> = {
  archive: {
    title: (name) => `Archive ${name}?`,
    body: 'It will move out of your active garage. Its schedule, service history, fuel logs, and renewals are kept and can be restored anytime.',
    button: 'Archive Vehicle',
    tone: 'primary',
  },
  restore: {
    title: (name) => `Restore ${name}?`,
    body: 'It will return to your active garage with all of its records intact.',
    button: 'Restore Vehicle',
    tone: 'primary',
  },
  delete: {
    title: (name) => `Delete ${name} permanently?`,
    body: 'This removes the vehicle along with its glovebox specs, maintenance schedule, service history, fuel logs, renewals, and attachments. This cannot be undone.',
    button: 'Delete Permanently',
    tone: 'danger',
  },
};

/**
 * Garage vehicle card: identity, plate + PH LTO pill, odometer with inline
 * update, reminder health badges, hub link, edit, archive/restore, and delete.
 */
export function VehicleCard({
  vehicle,
  maintenanceItems,
  settings,
  onEdit,
  onNotify,
  mode = 'active',
}: VehicleCardProps) {
  const today = useMemo(() => todayIsoDate(), []);
  const isArchived = mode === 'archived' || vehicle.isArchived;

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
  const overdueCount = evaluations.filter((evaluation) => evaluation.status === 'OVERDUE').length;
  const dueSoonCount = evaluations.filter((evaluation) => evaluation.status === 'DUE_SOON').length;
  const okCount = evaluations.length - overdueCount - dueSoonCount;

  const lto = useMemo(() => {
    if (!vehicle.plateNumber) return null;
    return getPhLtoRenewalSchedule(vehicle.plateNumber, today);
  }, [vehicle.plateNumber, today]);

  let ltoPill: string | null = null;
  if (lto?.valid && lto.renewalMonthName) {
    const month = lto.renewalMonthName.slice(0, 3);
    ltoPill = lto.weekNumber ? `LTO · ${month} (Wk ${lto.weekNumber})` : `LTO · ${month}`;
  }

  const [odometerOpen, setOdometerOpen] = useState(false);
  const [odometerInput, setOdometerInput] = useState('');
  const [odometerError, setOdometerError] = useState<string | null>(null);
  const [odometerSuccess, setOdometerSuccess] = useState<string | null>(null);
  const [odometerSaving, setOdometerSaving] = useState(false);

  const [pendingAction, setPendingAction] = useState<PendingAction | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionBusy, setActionBusy] = useState(false);

  const meta = VEHICLE_TYPE_META[vehicle.type] ?? VEHICLE_TYPE_META.other;
  const TypeIcon = meta.icon;
  const title = [vehicle.year, vehicle.make, vehicle.model].filter(Boolean).join(' ');

  const toggleOdometerForm = () => {
    setOdometerOpen((open) => !open);
    setOdometerError(null);
    setOdometerSuccess(null);
    setOdometerInput('');
  };

  const handleOdometerSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setOdometerSuccess(null);

    const raw = odometerInput.trim();
    const parsed = Number(raw);
    if (raw === '' || !Number.isFinite(parsed)) {
      setOdometerError('Enter a valid odometer reading.');
      return;
    }
    if (parsed < 0) {
      setOdometerError('Odometer reading cannot be negative.');
      return;
    }
    if (parsed < vehicle.currentOdometer) {
      setOdometerError(
        `New reading must be at least the current odometer (${formatDistance(
          vehicle.currentOdometer,
          vehicle.distanceUnit,
        )}). Use Edit to correct a wrong entry.`,
      );
      return;
    }

    setOdometerSaving(true);
    setOdometerError(null);
    try {
      const updated = await getRepositories().vehicles.updateOdometer(vehicle.id, parsed);
      setOdometerSuccess(
        `Odometer updated to ${formatDistance(updated.currentOdometer, updated.distanceUnit)}.`,
      );
      setOdometerInput('');
      setOdometerOpen(false);
    } catch (err) {
      setOdometerError(getErrorMessage(err, 'Could not update the odometer. Please try again.'));
    } finally {
      setOdometerSaving(false);
    }
  };

  const handleConfirmAction = async () => {
    if (!pendingAction) return;
    setActionBusy(true);
    setActionError(null);
    try {
      const repos = getRepositories();
      if (pendingAction === 'archive') {
        await repos.vehicles.archive(vehicle.id);
        onNotify?.(`${vehicle.name} archived. You can restore it from the Archived section.`);
      } else if (pendingAction === 'restore') {
        await repos.vehicles.restore(vehicle.id);
        onNotify?.(`${vehicle.name} restored to your active garage.`);
      } else {
        await repos.vehicles.delete(vehicle.id);
        onNotify?.(`${vehicle.name} and all of its records were deleted.`);
      }
      setPendingAction(null);
    } catch (err) {
      setActionError(getErrorMessage(err, 'That action could not be completed. Please try again.'));
    } finally {
      setActionBusy(false);
    }
  };

  const confirm = pendingAction ? CONFIRM_COPY[pendingAction] : null;

  return (
    <article className="flex h-full flex-col rounded-2xl border border-slate-200 bg-white p-5 shadow-sm transition hover:border-slate-300 hover:shadow-md print:break-inside-avoid">
      {/* Identity */}
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          <span
            className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ${meta.iconClass}`}
          >
            <TypeIcon className="h-5 w-5" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <h3 className="truncate text-base font-semibold text-slate-900">{vehicle.name}</h3>
            <p className="mt-0.5 truncate text-sm text-slate-600">
              {title || 'Year, make, and model not set'}
            </p>
          </div>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
          <Badge tone="slate">{meta.label}</Badge>
          {isArchived ? (
            <Badge tone="amber" icon={Archive}>
              Archived
            </Badge>
          ) : null}
        </div>
      </div>

      {/* Plate + PH LTO pill */}
      {vehicle.plateNumber || ltoPill ? (
        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          {vehicle.plateNumber ? (
            <span className="cc-chip border-slate-300 bg-white font-mono text-[11px] font-semibold tracking-wide text-slate-800">
              {vehicle.plateNumber}
            </span>
          ) : null}
          {ltoPill ? (
            <Badge tone="sky" icon={CalendarClock}>
              {ltoPill}
            </Badge>
          ) : null}
        </div>
      ) : null}

      {/* Odometer */}
      <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50/80 px-4 py-3">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[11px] font-semibold tracking-wide text-slate-500 uppercase">
              Current odometer
            </p>
            <p className="mt-0.5 text-2xl font-bold tracking-tight text-slate-900 tabular-nums">
              {formatDistance(vehicle.currentOdometer, vehicle.distanceUnit)}
            </p>
            <p className="mt-0.5 text-xs text-slate-500">
              Updated {formatDateLabel(vehicle.odometerUpdatedAt)}
            </p>
          </div>
          {!isArchived ? (
            <button
              type="button"
              onClick={toggleOdometerForm}
              aria-label={`Update odometer for ${vehicle.name}`}
              aria-expanded={odometerOpen}
              aria-controls={`odometer-form-${vehicle.id}`}
              title="Update odometer"
              className={`cc-icon-btn -mt-1 -mr-2 shrink-0 border ${
                odometerOpen
                  ? 'border-sky-300 bg-sky-50 text-sky-700'
                  : 'border-slate-200 bg-white text-slate-600'
              }`}
            >
              <Gauge className="h-5 w-5" aria-hidden="true" />
            </button>
          ) : null}
        </div>

        {odometerOpen && !isArchived ? (
          <form
            id={`odometer-form-${vehicle.id}`}
            onSubmit={handleOdometerSubmit}
            noValidate
            className="mt-3 space-y-2 border-t border-slate-200 pt-3"
          >
            <label htmlFor={`odometer-input-${vehicle.id}`} className="cc-label text-xs">
              New odometer reading ({vehicle.distanceUnit})
            </label>
            <div className="flex items-start gap-2">
              <div className="min-w-0 flex-1">
                <input
                  id={`odometer-input-${vehicle.id}`}
                  type="number"
                  inputMode="decimal"
                  step="any"
                  min={0}
                  autoFocus
                  value={odometerInput}
                  onChange={(event) => {
                    setOdometerInput(event.target.value);
                    if (odometerError) setOdometerError(null);
                  }}
                  className="cc-input tabular-nums"
                  placeholder={`Current: ${vehicle.currentOdometer}`}
                  aria-invalid={odometerError ? true : undefined}
                  aria-describedby={odometerError ? `odometer-error-${vehicle.id}` : undefined}
                  disabled={odometerSaving}
                />
              </div>
              <button
                type="submit"
                className="cc-btn cc-btn-primary shrink-0 px-3.5"
                disabled={odometerSaving}
              >
                {odometerSaving ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Check className="h-4 w-4" aria-hidden="true" />
                )}
                {odometerSaving ? 'Saving…' : 'Save'}
              </button>
            </div>
            {odometerError ? (
              <p id={`odometer-error-${vehicle.id}`} role="alert" className="cc-error">
                <CircleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span className="min-w-0">{odometerError}</span>
              </p>
            ) : null}
            <button
              type="button"
              onClick={toggleOdometerForm}
              disabled={odometerSaving}
              className="inline-flex min-h-[36px] items-center text-xs font-medium text-slate-500 underline-offset-2 hover:text-slate-800 hover:underline"
            >
              Cancel
            </button>
          </form>
        ) : null}

        {odometerSuccess ? (
          <p role="status" className="mt-2 flex items-start gap-1.5 text-xs font-medium text-emerald-700">
            <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span className="min-w-0">{odometerSuccess}</span>
          </p>
        ) : null}
      </div>

      {/* Reminder health summary */}
      <div className="mt-3 flex flex-wrap items-center gap-1.5">
        {evaluations.length === 0 ? (
          <Badge tone="slate">No schedule yet</Badge>
        ) : overdueCount > 0 || dueSoonCount > 0 ? (
          <>
            {overdueCount > 0 ? (
              <Badge tone="rose" icon={TriangleAlert}>
                {overdueCount} Overdue
              </Badge>
            ) : null}
            {dueSoonCount > 0 ? (
              <Badge tone="amber" icon={Clock}>
                {dueSoonCount} Due Soon
              </Badge>
            ) : null}
            {okCount > 0 ? (
              <Badge tone="emerald" icon={CheckCircle2}>
                {okCount} OK
              </Badge>
            ) : null}
          </>
        ) : (
          <Badge tone="emerald" icon={CheckCircle2}>
            All Good
          </Badge>
        )}
      </div>

      {/* Inline confirmation for archive / restore / delete */}
      {pendingAction && confirm ? (
        <div
          role="alertdialog"
          aria-label={confirm.title(vehicle.name)}
          className={`mt-3 rounded-xl border p-3 ${
            confirm.tone === 'danger' ? 'border-rose-200 bg-rose-50' : 'border-sky-200 bg-sky-50'
          }`}
        >
          <p className="text-sm font-semibold text-slate-900">{confirm.title(vehicle.name)}</p>
          <p className="mt-1 text-xs leading-5 text-slate-600">{confirm.body}</p>
          {actionError ? (
            <p role="alert" className="cc-error">
              <CircleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="min-w-0">{actionError}</span>
            </p>
          ) : null}
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={handleConfirmAction}
              disabled={actionBusy}
              className={`cc-btn min-h-[40px] px-3 text-xs ${
                confirm.tone === 'danger' ? 'cc-btn-danger' : 'cc-btn-primary'
              }`}
            >
              {actionBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : null}
              {confirm.button}
            </button>
            <button
              type="button"
              onClick={() => {
                setPendingAction(null);
                setActionError(null);
              }}
              disabled={actionBusy}
              className="cc-btn cc-btn-secondary min-h-[40px] px-3 text-xs"
            >
              Cancel
            </button>
          </div>
        </div>
      ) : null}

      {/* Footer actions */}
      <div className="mt-auto pt-4">
        <div className="border-t border-slate-100 pt-4">
          {!isArchived ? (
            <>
              <div className="flex items-center gap-2">
                <Link href={`/vehicles/${vehicle.id}`} className="cc-btn cc-btn-primary flex-1">
                  Open Hub
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
                <button
                  type="button"
                  onClick={() => onEdit(vehicle)}
                  aria-label={`Edit ${vehicle.name}`}
                  className="cc-btn cc-btn-secondary px-3"
                >
                  <Pencil className="h-4 w-4" aria-hidden="true" />
                  Edit
                </button>
              </div>
              <div className="mt-1 flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setPendingAction('archive');
                    setActionError(null);
                  }}
                  className="cc-btn cc-btn-ghost min-h-[40px] px-2 text-xs"
                >
                  <Archive className="h-4 w-4" aria-hidden="true" />
                  Archive
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPendingAction('delete');
                    setActionError(null);
                  }}
                  className="cc-btn cc-btn-ghost min-h-[40px] px-2 text-xs text-rose-700 hover:bg-rose-50 hover:text-rose-800"
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                  Delete
                </button>
              </div>
            </>
          ) : (
            <>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setPendingAction('restore');
                    setActionError(null);
                  }}
                  className="cc-btn cc-btn-primary flex-1"
                >
                  <ArchiveRestore className="h-4 w-4" aria-hidden="true" />
                  Restore Vehicle
                </button>
                <Link
                  href={`/vehicles/${vehicle.id}`}
                  aria-label={`View hub for ${vehicle.name}`}
                  className="cc-btn cc-btn-secondary px-3"
                >
                  <Eye className="h-4 w-4" aria-hidden="true" />
                  View
                </Link>
              </div>
              <div className="mt-1 flex justify-end">
                <button
                  type="button"
                  onClick={() => {
                    setPendingAction('delete');
                    setActionError(null);
                  }}
                  className="cc-btn cc-btn-ghost min-h-[40px] px-2 text-xs text-rose-700 hover:bg-rose-50 hover:text-rose-800"
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                  Delete Permanently
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </article>
  );
}
