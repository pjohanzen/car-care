'use client';

import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import {
  CarFront,
  CheckCircle2,
  ChevronRight,
  CircleAlert,
  Fuel,
  Gauge,
  Loader2,
  ShieldCheck,
  Wrench,
  X,
  type LucideIcon,
} from 'lucide-react';
import { getRepositories } from '@/lib/repositories';
import { formatDistance } from '@/lib/domain/formatters';
import { getErrorMessage, useCarCareData } from '@/hooks/useCarCareData';

interface QuickLogSheetProps {
  open: boolean;
  onClose: () => void;
  /** Called when the user picks "Add Vehicle" — the parent opens VehicleFormModal. */
  onAddVehicle: () => void;
}

interface QuickAction {
  key: string;
  label: string;
  description: string;
  icon: LucideIcon;
  iconClass: string;
  onClick: () => void;
}

/**
 * Quick Log sheet: bottom sheet on mobile, centered dialog on larger screens.
 *
 * The odometer update is fully inline (pick vehicle → enter reading → save via
 * `repositories.vehicles.updateOdometer`). The other actions hand off to the
 * Add Vehicle modal or the matching route with `?new=1`.
 */
export function QuickLogSheet({ open, onClose, onAddVehicle }: QuickLogSheetProps) {
  const router = useRouter();
  const { vehicles } = useCarCareData();

  const panelRef = useRef<HTMLDivElement>(null);
  const [selectedVehicleId, setSelectedVehicleId] = useState('');
  const [odometerInput, setOdometerInput] = useState('');
  const [odometerError, setOdometerError] = useState<string | null>(null);
  const [odometerSuccess, setOdometerSuccess] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Escape to close, scroll lock, focus management, focus restore.
  useEffect(() => {
    if (!open) return;

    const previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    panelRef.current?.focus();

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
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
  }, [open, onClose]);

  const selectedVehicle = useMemo(
    () => vehicles.find((vehicle) => vehicle.id === selectedVehicleId) ?? vehicles[0] ?? null,
    [vehicles, selectedVehicleId],
  );

  if (!open) return null;

  const selectValue = selectedVehicle?.id ?? '';

  const goTo = (href: string) => {
    onClose();
    router.push(href);
  };

  // Carry the vehicle picked in the odometer section into the new-entry form.
  const vehicleQuery =
    vehicles.length > 0 && selectValue ? `&vehicleId=${encodeURIComponent(selectValue)}` : '';

  const actions: QuickAction[] = [
    {
      key: 'vehicle',
      label: 'Add Vehicle',
      description: 'Register a new car, bike, or EV in your garage',
      icon: CarFront,
      iconClass: 'bg-sky-50 text-sky-700',
      onClick: onAddVehicle,
    },
    {
      key: 'service',
      label: 'Log Service Visit',
      description: 'Bundled PMS visits, ad-hoc repairs, and receipts',
      icon: Wrench,
      iconClass: 'bg-emerald-50 text-emerald-700',
      onClick: () => goTo(`/service?new=1${vehicleQuery}`),
    },
    {
      key: 'fuel',
      label: 'Log Fuel Fill-Up',
      description: 'Fill-ups, full vs. partial tanks, and efficiency',
      icon: Fuel,
      iconClass: 'bg-amber-50 text-amber-700',
      onClick: () => goTo(`/fuel?new=1${vehicleQuery}`),
    },
    {
      key: 'renewal',
      label: 'Add Renewal',
      description: 'Registration, insurance, expiry reminders, and scans',
      icon: ShieldCheck,
      iconClass: 'bg-violet-50 text-violet-700',
      onClick: () => goTo(`/renewals?new=1${vehicleQuery}`),
    },
  ];

  const handleOdometerSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setOdometerSuccess(null);

    if (!selectedVehicle) {
      setOdometerError('Add a vehicle first, then update its odometer here.');
      return;
    }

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
    if (parsed < selectedVehicle.currentOdometer) {
      setOdometerError(
        `New reading must be at least the current odometer (${formatDistance(
          selectedVehicle.currentOdometer,
          selectedVehicle.distanceUnit,
        )}). Use Edit Vehicle to correct a wrong entry.`,
      );
      return;
    }

    setSaving(true);
    setOdometerError(null);
    try {
      const updated = await getRepositories().vehicles.updateOdometer(selectedVehicle.id, parsed);
      setOdometerSuccess(
        `${updated.name} odometer updated to ${formatDistance(updated.currentOdometer, updated.distanceUnit)}.`,
      );
      setOdometerInput('');
    } catch (err) {
      setOdometerError(getErrorMessage(err, 'Could not update the odometer. Please try again.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4">
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-slate-900/50 backdrop-blur-sm"
        onClick={onClose}
      />
      <div
        ref={panelRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="quick-log-title"
        className="relative z-10 flex max-h-[90dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-3xl bg-white shadow-2xl outline-none sm:rounded-2xl"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 px-5 py-4 sm:px-6">
          <div className="min-w-0">
            <h2 id="quick-log-title" className="text-lg font-semibold tracking-tight text-slate-900">
              Quick Log
            </h2>
            <p className="mt-0.5 text-sm text-slate-600">
              Update your odometer or jump straight into a new entry.
            </p>
          </div>
          <button
            type="button"
            className="cc-icon-btn -mt-1 -mr-2 shrink-0"
            aria-label="Close Quick Log"
            onClick={onClose}
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-5 overflow-y-auto px-5 py-5 sm:px-6">
          {/* Inline odometer update */}
          <section aria-labelledby="quick-log-odometer-heading" className="rounded-2xl border border-sky-200 bg-sky-50/70 p-4">
            <div className="flex items-center gap-2.5">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-sky-700 text-white">
                <Gauge className="h-4 w-4" aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <h3 id="quick-log-odometer-heading" className="text-sm font-semibold text-slate-900">
                  Update Odometer
                </h3>
                <p className="text-xs text-slate-600">Keep every reminder accurate with your latest reading.</p>
              </div>
            </div>

            {vehicles.length === 0 ? (
              <p className="mt-3 rounded-lg border border-sky-200 bg-white/80 px-3 py-2.5 text-sm leading-6 text-slate-600">
                Add a vehicle first — then you can update its odometer here anytime.
              </p>
            ) : (
              <form onSubmit={handleOdometerSubmit} noValidate className="mt-3 space-y-3">
                <div>
                  <label htmlFor="quick-log-vehicle" className="cc-label text-xs">
                    Vehicle
                  </label>
                  <select
                    id="quick-log-vehicle"
                    className="cc-input"
                    value={selectValue}
                    onChange={(event) => {
                      setSelectedVehicleId(event.target.value);
                      setOdometerError(null);
                      setOdometerSuccess(null);
                    }}
                    disabled={saving}
                  >
                    {vehicles.map((vehicle) => (
                      <option key={vehicle.id} value={vehicle.id}>
                        {vehicle.name} — {formatDistance(vehicle.currentOdometer, vehicle.distanceUnit)}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="quick-log-odometer" className="cc-label text-xs">
                    New odometer reading{' '}
                    {selectedVehicle ? (
                      <span className="font-normal text-slate-500">({selectedVehicle.distanceUnit})</span>
                    ) : null}
                  </label>
                  <input
                    id="quick-log-odometer"
                    type="number"
                    inputMode="decimal"
                    step="any"
                    min={0}
                    className="cc-input tabular-nums"
                    placeholder={selectedVehicle ? `Current: ${selectedVehicle.currentOdometer}` : '0'}
                    value={odometerInput}
                    onChange={(event) => {
                      setOdometerInput(event.target.value);
                      if (odometerError) setOdometerError(null);
                    }}
                    aria-invalid={odometerError ? true : undefined}
                    aria-describedby={odometerError ? 'quick-log-odometer-error' : undefined}
                    disabled={saving}
                  />
                  {odometerError ? (
                    <p id="quick-log-odometer-error" role="alert" className="cc-error">
                      <CircleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>{odometerError}</span>
                    </p>
                  ) : (
                    <p className="cc-hint">
                      {selectedVehicle
                        ? `Currently recorded at ${formatDistance(selectedVehicle.currentOdometer, selectedVehicle.distanceUnit)}.`
                        : ''}
                    </p>
                  )}
                </div>

                <button type="submit" className="cc-btn cc-btn-primary w-full" disabled={saving}>
                  {saving ? (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <Gauge className="h-4 w-4" aria-hidden="true" />
                  )}
                  {saving ? 'Saving…' : 'Save Odometer'}
                </button>

                {odometerSuccess ? (
                  <p
                    role="status"
                    className="flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm font-medium text-emerald-800"
                  >
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                    <span className="min-w-0">{odometerSuccess}</span>
                  </p>
                ) : null}
              </form>
            )}
          </section>

          {/* Shortcut actions */}
          <section aria-labelledby="quick-log-actions-heading">
            <h3
              id="quick-log-actions-heading"
              className="mb-2 text-xs font-semibold tracking-wide text-slate-500 uppercase"
            >
              New entry
            </h3>
            <ul className="space-y-2">
              {actions.map((action) => {
                const Icon = action.icon;
                return (
                  <li key={action.key}>
                    <button
                      type="button"
                      onClick={action.onClick}
                      className="flex min-h-[60px] w-full cursor-pointer items-center gap-3 rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-left transition hover:border-sky-300 hover:bg-sky-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-600"
                    >
                      <span
                        className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg ${action.iconClass}`}
                      >
                        <Icon className="h-5 w-5" aria-hidden="true" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-semibold text-slate-900">{action.label}</span>
                        <span className="block text-xs leading-5 text-slate-500">{action.description}</span>
                      </span>
                      <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        </div>

        <p className="border-t border-slate-100 px-5 py-3 text-center text-xs text-slate-500 sm:px-6">
          Changes save instantly and stay on this device.
        </p>
      </div>
    </div>
  );
}
