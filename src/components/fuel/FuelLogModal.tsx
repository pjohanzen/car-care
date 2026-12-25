'use client';

import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { CircleAlert, Fuel, Gauge, Info, Loader2, X } from 'lucide-react';
import { getErrorMessage } from '@/hooks/useCarCareData';
import { formatDistance, todayIsoDate } from '@/lib/domain/formatters';
import { getRepositories } from '@/lib/repositories';
import { isValidIsoDate } from '@/lib/validation/schemas';
import type { AppSettings, FuelLog, Vehicle } from '@/types/domain';

export type FuelLogSaveMode = 'created' | 'updated';

interface FuelLogModalProps {
  open: boolean;
  onClose: () => void;
  vehicles: Vehicle[];
  settings: AppSettings;
  /** When provided the modal edits this log; otherwise it creates a new one. */
  existing?: FuelLog | null;
  /** Preselected vehicle when creating a log. */
  defaultVehicleId?: string;
  onSaved?: (log: FuelLog, mode: FuelLogSaveMode) => void;
}

type FuelErrorKey =
  | 'vehicleId'
  | 'date'
  | 'odometer'
  | 'volume'
  | 'pricePerUnit'
  | 'totalCost'
  | 'station'
  | 'notes';

type FuelErrors = Partial<Record<FuelErrorKey, string>>;

function fieldId(key: FuelErrorKey): string {
  return `fuel-field-${key}`;
}

function roundTo(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

function formatNumberInput(value: number, decimals: number): string {
  return String(roundTo(value, decimals));
}

function findInitialVehicle(
  vehicles: Vehicle[],
  existing: FuelLog | null | undefined,
  defaultVehicleId?: string,
): Vehicle | null {
  if (existing) return vehicles.find((vehicle) => vehicle.id === existing.vehicleId) ?? null;
  return vehicles.find((vehicle) => vehicle.id === defaultVehicleId) ?? vehicles[0] ?? null;
}

/**
 * Create / Edit fuel fill-up modal.
 *
 * Smart cost linking:
 *  - Editing Volume or Price per Unit recomputes Total Cost (when both are valid).
 *  - Editing Total Cost (with Volume > 0) back-computes Price per Unit.
 *
 * Saving goes through `repositories.fuelLogs.create/update`, which advances the
 * vehicle's odometer when the fill-up reading is higher.
 */
export function FuelLogModal({
  open,
  onClose,
  vehicles,
  settings,
  existing = null,
  defaultVehicleId,
  onSaved,
}: FuelLogModalProps) {
  const isEdit = Boolean(existing);
  const panelRef = useRef<HTMLDivElement>(null);
  const submittingRef = useRef(false);

  const today = useMemo(() => todayIsoDate(), []);

  const [vehicleId, setVehicleId] = useState<string>(
    () => findInitialVehicle(vehicles, existing, defaultVehicleId)?.id ?? '',
  );
  const [date, setDate] = useState<string>(() => existing?.date ?? today);
  const [odometer, setOdometer] = useState<string>(() => {
    if (existing) return String(existing.odometer);
    const vehicle = findInitialVehicle(vehicles, null, defaultVehicleId);
    return vehicle ? String(vehicle.currentOdometer) : '';
  });
  const [volume, setVolume] = useState<string>(() => (existing ? String(existing.volume) : ''));
  const [pricePerUnit, setPricePerUnit] = useState<string>(() =>
    existing ? String(existing.pricePerUnit) : '',
  );
  const [totalCost, setTotalCost] = useState<string>(() =>
    existing ? String(existing.totalCost) : '',
  );
  const [isFullTank, setIsFullTank] = useState<boolean>(() => existing?.isFullTank ?? true);
  const [station, setStation] = useState<string>(() => existing?.station ?? '');
  const [notes, setNotes] = useState<string>(() => existing?.notes ?? '');

  const [errors, setErrors] = useState<FuelErrors>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Escape to close, scroll lock, focus management, focus restore.
  useEffect(() => {
    if (!open) return;

    const previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    panelRef.current?.focus();

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !submittingRef.current) {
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

  if (!open) return null;

  const selectedVehicle = vehicles.find((vehicle) => vehicle.id === vehicleId) ?? null;
  const fuelUnit = selectedVehicle?.fuelUnit ?? 'L';
  const distanceUnit = selectedVehicle?.distanceUnit ?? settings.defaultDistanceUnit;

  const clearError = (key: FuelErrorKey) => {
    setErrors((previous) => {
      if (!(key in previous)) return previous;
      const next = { ...previous };
      delete next[key];
      return next;
    });
  };

  const handleClose = () => {
    if (submittingRef.current) return;
    onClose();
  };

  /** Volume or price changed → recompute Total Cost when both values are valid. */
  const recalcTotalFromVolumeAndPrice = (volumeRaw: string, priceRaw: string) => {
    const volumeValue = Number(volumeRaw);
    const priceValue = Number(priceRaw);
    if (
      volumeRaw.trim() === '' ||
      priceRaw.trim() === '' ||
      !Number.isFinite(volumeValue) ||
      !Number.isFinite(priceValue) ||
      volumeValue <= 0 ||
      priceValue < 0
    ) {
      return;
    }
    setTotalCost(formatNumberInput(volumeValue * priceValue, 2));
    setErrors((previous) => {
      if (!('totalCost' in previous)) return previous;
      const next = { ...previous };
      delete next.totalCost;
      return next;
    });
  };

  const handleVolumeChange = (value: string) => {
    setVolume(value);
    clearError('volume');
    recalcTotalFromVolumeAndPrice(value, pricePerUnit);
  };

  const handlePriceChange = (value: string) => {
    setPricePerUnit(value);
    clearError('pricePerUnit');
    recalcTotalFromVolumeAndPrice(volume, value);
  };

  /** Total Cost changed → back-compute price per unit when volume is known. */
  const handleTotalChange = (value: string) => {
    setTotalCost(value);
    clearError('totalCost');
    const volumeValue = Number(volume);
    const totalValue = Number(value);
    if (
      volume.trim() === '' ||
      value.trim() === '' ||
      !Number.isFinite(volumeValue) ||
      !Number.isFinite(totalValue) ||
      volumeValue <= 0 ||
      totalValue < 0
    ) {
      return;
    }
    setPricePerUnit(formatNumberInput(totalValue / volumeValue, 4));
    setErrors((previous) => {
      if (!('pricePerUnit' in previous)) return previous;
      const next = { ...previous };
      delete next.pricePerUnit;
      return next;
    });
  };

  const handleVehicleChange = (nextVehicleId: string) => {
    if (isEdit) return;
    setVehicleId(nextVehicleId);
    const nextVehicle = vehicles.find((vehicle) => vehicle.id === nextVehicleId) ?? null;
    setOdometer(nextVehicle ? String(nextVehicle.currentOdometer) : '');
    clearError('vehicleId');
    clearError('odometer');
  };

  const validate = (): FuelErrors => {
    const next: FuelErrors = {};

    if (!selectedVehicle) next.vehicleId = 'Choose a vehicle for this fill-up.';
    if (!date || !isValidIsoDate(date)) next.date = 'Choose a valid date.';

    const odometerRaw = odometer.trim();
    const odometerValue = Number(odometerRaw);
    if (odometerRaw === '' || !Number.isFinite(odometerValue)) {
      next.odometer = 'Enter the odometer reading at this fill-up.';
    } else if (odometerValue < 0) {
      next.odometer = 'Odometer reading cannot be negative.';
    }

    const volumeRaw = volume.trim();
    const volumeValue = Number(volumeRaw);
    if (volumeRaw === '' || !Number.isFinite(volumeValue)) {
      next.volume = `Enter the fuel volume in ${fuelUnit}.`;
    } else if (volumeValue <= 0) {
      next.volume = 'Volume must be greater than zero.';
    }

    const priceRaw = pricePerUnit.trim();
    const priceValue = Number(priceRaw);
    if (priceRaw === '' || !Number.isFinite(priceValue)) {
      next.pricePerUnit = `Enter the price per ${fuelUnit}.`;
    } else if (priceValue < 0) {
      next.pricePerUnit = 'Price per unit cannot be negative.';
    }

    const totalRaw = totalCost.trim();
    const totalValue = Number(totalRaw);
    if (totalRaw === '' || !Number.isFinite(totalValue)) {
      next.totalCost = 'Enter the total amount paid.';
    } else if (totalValue < 0) {
      next.totalCost = 'Total cost cannot be negative.';
    }

    if (station.trim().length > 200) next.station = 'Keep the station name to 200 characters or fewer.';
    if (notes.trim().length > 2000) next.notes = 'Notes must be 2,000 characters or fewer.';

    return next;
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submittingRef.current) return;

    const nextErrors = validate();
    const firstErrorKey = Object.keys(nextErrors)[0] as FuelErrorKey | undefined;
    if (firstErrorKey) {
      setErrors(nextErrors);
      setSubmitError(null);
      if (typeof document !== 'undefined') {
        document.getElementById(fieldId(firstErrorKey))?.focus();
      }
      return;
    }

    if (!selectedVehicle) return;

    setErrors({});
    setSubmitError(null);
    setSubmitting(true);
    submittingRef.current = true;

    const payload = {
      date,
      odometer: Number(odometer.trim()),
      volume: Number(volume.trim()),
      pricePerUnit: Number(pricePerUnit.trim()),
      totalCost: Number(totalCost.trim()),
      isFullTank,
      station: station.trim(),
      notes: notes.trim(),
    };

    try {
      const repos = getRepositories();
      if (existing) {
        const updated = await repos.fuelLogs.update(existing.id, payload);
        onSaved?.(updated, 'updated');
      } else {
        const created = await repos.fuelLogs.create({
          vehicleId: selectedVehicle.id,
          ...payload,
        });
        onSaved?.(created, 'created');
      }
    } catch (err) {
      setSubmitError(getErrorMessage(err, 'Could not save this fill-up. Please try again.'));
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4">
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-slate-900/50 backdrop-blur-sm"
        onClick={handleClose}
      />
      <div
        ref={panelRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="fuel-log-modal-title"
        className="relative z-10 flex max-h-[92dvh] w-full max-w-2xl flex-col overflow-hidden rounded-t-3xl bg-white shadow-2xl outline-none sm:rounded-2xl"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-4 sm:px-6">
          <div className="min-w-0">
            <h2 id="fuel-log-modal-title" className="text-lg font-semibold tracking-tight text-slate-900">
              {isEdit ? 'Edit Fuel Fill-Up' : 'Log Fuel Fill-Up'}
            </h2>
            <p className="mt-0.5 text-sm text-slate-600">
              {isEdit
                ? 'Update the volume, price, odometer, or tank status for this fill-up.'
                : 'Consecutive full-tank fill-ups produce real-world efficiency for this vehicle.'}
            </p>
          </div>
          <button
            type="button"
            className="cc-icon-btn -mt-1 -mr-2 shrink-0"
            aria-label="Close fuel log form"
            onClick={handleClose}
            disabled={submitting}
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <form id="fuel-log-form" onSubmit={handleSubmit} noValidate className="flex min-h-0 flex-1 flex-col">
          <div className="flex-1 space-y-5 overflow-y-auto px-5 py-5 sm:px-6">
            {submitError ? (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800"
              >
                <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <p className="leading-6">{submitError}</p>
              </div>
            ) : null}

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor={fieldId('vehicleId')} className="cc-label">
                  Vehicle
                </label>
                <select
                  id={fieldId('vehicleId')}
                  className="cc-input"
                  value={vehicleId}
                  onChange={(event) => handleVehicleChange(event.target.value)}
                  aria-invalid={errors.vehicleId ? true : undefined}
                  aria-describedby={errors.vehicleId ? `${fieldId('vehicleId')}-error` : undefined}
                  disabled={submitting || isEdit}
                >
                  {vehicles.length === 0 ? <option value="">No vehicles in garage</option> : null}
                  {vehicles.map((vehicle) => (
                    <option key={vehicle.id} value={vehicle.id}>
                      {vehicle.name}
                      {vehicle.plateNumber ? ` · ${vehicle.plateNumber}` : ''}
                    </option>
                  ))}
                </select>
                {errors.vehicleId ? (
                  <p id={`${fieldId('vehicleId')}-error`} role="alert" className="cc-error">
                    <CircleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>{errors.vehicleId}</span>
                  </p>
                ) : isEdit ? (
                  <p className="cc-hint">The vehicle can’t be changed on an existing fill-up.</p>
                ) : null}
              </div>

              <div>
                <label htmlFor={fieldId('date')} className="cc-label">
                  Date
                </label>
                <input
                  id={fieldId('date')}
                  type="date"
                  className="cc-input tabular-nums"
                  value={date}
                  max={today}
                  onChange={(event) => {
                    setDate(event.target.value);
                    clearError('date');
                  }}
                  aria-invalid={errors.date ? true : undefined}
                  aria-describedby={errors.date ? `${fieldId('date')}-error` : undefined}
                  disabled={submitting}
                />
                {errors.date ? (
                  <p id={`${fieldId('date')}-error`} role="alert" className="cc-error">
                    <CircleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>{errors.date}</span>
                  </p>
                ) : null}
              </div>

              <div>
                <label htmlFor={fieldId('odometer')} className="cc-label">
                  Odometer{' '}
                  <span className="font-normal text-slate-500">({distanceUnit})</span>
                </label>
                <input
                  id={fieldId('odometer')}
                  type="number"
                  inputMode="decimal"
                  step="any"
                  min={0}
                  className="cc-input tabular-nums"
                  placeholder={selectedVehicle ? `Current: ${selectedVehicle.currentOdometer}` : 'e.g. 45200'}
                  value={odometer}
                  onChange={(event) => {
                    setOdometer(event.target.value);
                    clearError('odometer');
                  }}
                  aria-invalid={errors.odometer ? true : undefined}
                  aria-describedby={
                    errors.odometer ? `${fieldId('odometer')}-error` : `${fieldId('odometer')}-hint`
                  }
                  disabled={submitting}
                />
                {errors.odometer ? (
                  <p id={`${fieldId('odometer')}-error`} role="alert" className="cc-error">
                    <CircleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>{errors.odometer}</span>
                  </p>
                ) : (
                  <p id={`${fieldId('odometer')}-hint`} className="cc-hint">
                    {selectedVehicle
                      ? `Current: ${formatDistance(selectedVehicle.currentOdometer, distanceUnit)}. A higher reading updates the vehicle odometer automatically.`
                      : 'The odometer reading shown at the pump.'}
                  </p>
                )}
              </div>

              <div>
                <label htmlFor={fieldId('volume')} className="cc-label">
                  Volume <span className="font-normal text-slate-500">({fuelUnit})</span>
                </label>
                <input
                  id={fieldId('volume')}
                  type="number"
                  inputMode="decimal"
                  step="any"
                  min={0}
                  className="cc-input tabular-nums"
                  placeholder={fuelUnit === 'kWh' ? 'e.g. 42.5' : 'e.g. 38.5'}
                  value={volume}
                  onChange={(event) => handleVolumeChange(event.target.value)}
                  aria-invalid={errors.volume ? true : undefined}
                  aria-describedby={errors.volume ? `${fieldId('volume')}-error` : undefined}
                  disabled={submitting}
                />
                {errors.volume ? (
                  <p id={`${fieldId('volume')}-error`} role="alert" className="cc-error">
                    <CircleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>{errors.volume}</span>
                  </p>
                ) : null}
              </div>

              <div>
                <label htmlFor={fieldId('pricePerUnit')} className="cc-label">
                  Price per {fuelUnit}{' '}
                  <span className="font-normal text-slate-500">({settings.currencyCode})</span>
                </label>
                <div className="relative">
                  <span
                    className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-sm text-slate-500"
                    aria-hidden="true"
                  >
                    {settings.currencySymbol}
                  </span>
                  <input
                    id={fieldId('pricePerUnit')}
                    type="number"
                    inputMode="decimal"
                    step="any"
                    min={0}
                    className="cc-input pl-9 tabular-nums"
                    placeholder="e.g. 58.90"
                    value={pricePerUnit}
                    onChange={(event) => handlePriceChange(event.target.value)}
                    aria-invalid={errors.pricePerUnit ? true : undefined}
                    aria-describedby={
                      errors.pricePerUnit ? `${fieldId('pricePerUnit')}-error` : undefined
                    }
                    disabled={submitting}
                  />
                </div>
                {errors.pricePerUnit ? (
                  <p id={`${fieldId('pricePerUnit')}-error`} role="alert" className="cc-error">
                    <CircleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>{errors.pricePerUnit}</span>
                  </p>
                ) : null}
              </div>

              <div>
                <label htmlFor={fieldId('totalCost')} className="cc-label">
                  Total Cost{' '}
                  <span className="font-normal text-slate-500">({settings.currencyCode})</span>
                </label>
                <div className="relative">
                  <span
                    className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-sm text-slate-500"
                    aria-hidden="true"
                  >
                    {settings.currencySymbol}
                  </span>
                  <input
                    id={fieldId('totalCost')}
                    type="number"
                    inputMode="decimal"
                    step="0.01"
                    min={0}
                    className="cc-input pl-9 tabular-nums"
                    placeholder="e.g. 2267.65"
                    value={totalCost}
                    onChange={(event) => handleTotalChange(event.target.value)}
                    aria-invalid={errors.totalCost ? true : undefined}
                    aria-describedby={
                      errors.totalCost ? `${fieldId('totalCost')}-error` : undefined
                    }
                    disabled={submitting}
                  />
                </div>
                {errors.totalCost ? (
                  <p id={`${fieldId('totalCost')}-error`} role="alert" className="cc-error">
                    <CircleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>{errors.totalCost}</span>
                  </p>
                ) : null}
              </div>
            </div>

            <p className="flex items-start gap-2 rounded-xl border border-sky-200 bg-sky-50 px-3.5 py-2.5 text-xs leading-5 text-sky-900">
              <Info className="mt-0.5 h-4 w-4 shrink-0 text-sky-700" aria-hidden="true" />
              <span>
                Total updates automatically as you type volume and price — or enter the total receipt
                amount and Car Care works out the price per {fuelUnit} for you.
              </span>
            </p>

            {/* Full tank vs partial tank */}
            <fieldset>
              <legend className="cc-label">Fill Type</legend>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <label
                  className={`flex cursor-pointer items-start gap-3 rounded-xl border px-3 py-2.5 transition has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-sky-600 has-[:focus-visible]:ring-offset-2 ${
                    isFullTank
                      ? 'border-sky-600 bg-sky-50/70 ring-2 ring-sky-600/20'
                      : 'border-slate-200 bg-white hover:border-slate-300'
                  }`}
                >
                  <input
                    type="radio"
                    name="fuel-fill-type"
                    value="full"
                    checked={isFullTank}
                    onChange={() => setIsFullTank(true)}
                    disabled={submitting}
                    className="sr-only"
                  />
                  <span
                    aria-hidden="true"
                    className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${
                      isFullTank ? 'bg-sky-700 text-white' : 'bg-slate-100 text-slate-500'
                    }`}
                  >
                    <Fuel className="h-4 w-4" />
                  </span>
                  <span className="min-w-0">
                    <span className="block text-sm font-semibold text-slate-900">Full Tank</span>
                    <span className="block text-xs leading-5 text-slate-500">
                      Tank filled to full — closes this efficiency segment.
                    </span>
                  </span>
                </label>

                <label
                  className={`flex cursor-pointer items-start gap-3 rounded-xl border px-3 py-2.5 transition has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-sky-600 has-[:focus-visible]:ring-offset-2 ${
                    !isFullTank
                      ? 'border-sky-600 bg-sky-50/70 ring-2 ring-sky-600/20'
                      : 'border-slate-200 bg-white hover:border-slate-300'
                  }`}
                >
                  <input
                    type="radio"
                    name="fuel-fill-type"
                    value="partial"
                    checked={!isFullTank}
                    onChange={() => setIsFullTank(false)}
                    disabled={submitting}
                    className="sr-only"
                  />
                  <span
                    aria-hidden="true"
                    className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${
                      !isFullTank ? 'bg-sky-700 text-white' : 'bg-slate-100 text-slate-500'
                    }`}
                  >
                    <Gauge className="h-4 w-4" />
                  </span>
                  <span className="min-w-0">
                    <span className="block text-sm font-semibold text-slate-900">Partial Tank</span>
                    <span className="block text-xs leading-5 text-slate-500">
                      Top-up only — volume rolls into your next full tank.
                    </span>
                  </span>
                </label>
              </div>
              <p className="cc-hint">
                {isFullTank
                  ? 'Full-tank fill-ups are used to calculate distance ÷ fuel between consecutive full tanks.'
                  : 'Partial tanks don’t produce an efficiency reading on their own. Their volume and cost accumulate until your next full fill-up.'}
              </p>
            </fieldset>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor={fieldId('station')} className="cc-label">
                  Station <span className="font-normal text-slate-400">(optional)</span>
                </label>
                <input
                  id={fieldId('station')}
                  type="text"
                  className="cc-input"
                  placeholder="e.g. Shell EDSA"
                  maxLength={200}
                  value={station}
                  onChange={(event) => {
                    setStation(event.target.value);
                    clearError('station');
                  }}
                  aria-invalid={errors.station ? true : undefined}
                  aria-describedby={errors.station ? `${fieldId('station')}-error` : undefined}
                  disabled={submitting}
                  autoComplete="off"
                />
                {errors.station ? (
                  <p id={`${fieldId('station')}-error`} role="alert" className="cc-error">
                    <CircleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>{errors.station}</span>
                  </p>
                ) : null}
              </div>

              <div>
                <label htmlFor={fieldId('notes')} className="cc-label">
                  Notes <span className="font-normal text-slate-400">(optional)</span>
                </label>
                <textarea
                  id={fieldId('notes')}
                  rows={2}
                  className="cc-input min-h-[44px] resize-y"
                  placeholder="e.g. Highway trip, tire pressure checked"
                  maxLength={2000}
                  value={notes}
                  onChange={(event) => {
                    setNotes(event.target.value);
                    clearError('notes');
                  }}
                  aria-invalid={errors.notes ? true : undefined}
                  aria-describedby={errors.notes ? `${fieldId('notes')}-error` : undefined}
                  disabled={submitting}
                />
                {errors.notes ? (
                  <p id={`${fieldId('notes')}-error`} role="alert" className="cc-error">
                    <CircleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>{errors.notes}</span>
                  </p>
                ) : null}
              </div>
            </div>
          </div>

          {/* Footer */}
          <div className="flex flex-col-reverse gap-2 border-t border-slate-200 bg-slate-50 px-5 py-4 sm:flex-row sm:items-center sm:justify-end sm:px-6">
            <button
              type="button"
              className="cc-btn cc-btn-secondary"
              onClick={handleClose}
              disabled={submitting}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="cc-btn cc-btn-primary"
              disabled={submitting || vehicles.length === 0}
            >
              {submitting ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
              {submitting ? 'Saving…' : isEdit ? 'Save Changes' : 'Save Fill-Up'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
