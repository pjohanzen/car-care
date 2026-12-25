'use client';

import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { CalendarClock, Check, CircleAlert, Loader2, Sparkles, X } from 'lucide-react';
import { getRepositories } from '@/lib/repositories';
import { getErrorMessage } from '@/hooks/useCarCareData';
import { todayIsoDate } from '@/lib/domain/formatters';
import { getPhLtoRenewalSchedule } from '@/lib/domain/lto-helper';
import {
  MAINTENANCE_PRESETS,
  buildPresetMaintenanceItems,
  getDefaultPresetForVehicleType,
  type PresetKey,
} from '@/lib/domain/presets';
import type { DistanceUnit, FuelUnit, Vehicle, VehicleType } from '@/types/domain';

export type VehicleSaveMode = 'created' | 'updated';

interface VehicleFormModalProps {
  open: boolean;
  onClose: () => void;
  /** When provided the modal edits this vehicle; otherwise it creates a new one. */
  vehicle?: Vehicle | null;
  defaultDistanceUnit?: DistanceUnit;
  onSaved?: (vehicle: Vehicle, mode: VehicleSaveMode, warning?: string) => void;
}

const PRESET_ORDER: PresetKey[] = ['car_gas_diesel', 'motorcycle', 'ev_hybrid'];

const VEHICLE_TYPE_OPTIONS: Array<{ value: VehicleType; label: string }> = [
  { value: 'car', label: 'Car' },
  { value: 'motorcycle', label: 'Motorcycle' },
  { value: 'ev_hybrid', label: 'Hybrid / EV' },
  { value: 'other', label: 'Other' },
];

const DISTANCE_UNIT_OPTIONS: Array<{ value: DistanceUnit; label: string }> = [
  { value: 'km', label: 'Kilometers (km)' },
  { value: 'mi', label: 'Miles (mi)' },
  { value: 'hrs', label: 'Engine hours (hrs)' },
];

const FUEL_UNIT_OPTIONS: Array<{ value: FuelUnit; label: string }> = [
  { value: 'L', label: 'Liters (L)' },
  { value: 'gal', label: 'Gallons (gal)' },
  { value: 'kWh', label: 'Kilowatt-hours (kWh)' },
];

interface VehicleFormState {
  name: string;
  make: string;
  model: string;
  year: string;
  type: VehicleType;
  plateNumber: string;
  vin: string;
  color: string;
  distanceUnit: DistanceUnit;
  fuelUnit: FuelUnit;
  currentOdometer: string;
  estimatedDailyUsage: string;
  notes: string;
  presetKey: PresetKey;
  setBaseline: boolean;
}

type VehicleFieldKey = keyof VehicleFormState;
type VehicleErrorKey =
  | 'name'
  | 'make'
  | 'model'
  | 'year'
  | 'plateNumber'
  | 'vin'
  | 'color'
  | 'currentOdometer'
  | 'estimatedDailyUsage'
  | 'notes';

type VehicleFormErrors = Partial<Record<VehicleErrorKey, string>>;

function fieldId(key: VehicleFieldKey | VehicleErrorKey): string {
  return `vehicle-field-${key}`;
}

function buildInitialState(
  vehicle: Vehicle | null | undefined,
  defaultDistanceUnit: DistanceUnit,
): VehicleFormState {
  if (vehicle) {
    return {
      name: vehicle.name,
      make: vehicle.make,
      model: vehicle.model,
      year: String(vehicle.year),
      type: vehicle.type,
      plateNumber: vehicle.plateNumber ?? '',
      vin: vehicle.vin ?? '',
      color: vehicle.color ?? '',
      distanceUnit: vehicle.distanceUnit,
      fuelUnit: vehicle.fuelUnit,
      currentOdometer: String(vehicle.currentOdometer),
      estimatedDailyUsage:
        vehicle.estimatedDailyUsage != null ? String(vehicle.estimatedDailyUsage) : '',
      notes: vehicle.notes ?? '',
      presetKey: getDefaultPresetForVehicleType(vehicle.type),
      setBaseline: false,
    };
  }

  return {
    name: '',
    make: '',
    model: '',
    year: '',
    type: 'car',
    plateNumber: '',
    vin: '',
    color: '',
    distanceUnit: defaultDistanceUnit,
    fuelUnit: 'L',
    currentOdometer: '',
    estimatedDailyUsage: '',
    notes: '',
    presetKey: getDefaultPresetForVehicleType('car'),
    setBaseline: true,
  };
}

function validateVehicleForm(state: VehicleFormState): VehicleFormErrors {
  const errors: VehicleFormErrors = {};

  const name = state.name.trim();
  if (!name) errors.name = 'Vehicle name is required.';
  else if (name.length > 100) errors.name = 'Keep the name to 100 characters or fewer.';

  if (state.make.trim().length > 100) errors.make = 'Keep the make to 100 characters or fewer.';
  if (state.model.trim().length > 100) errors.model = 'Keep the model to 100 characters or fewer.';

  const yearText = state.year.trim();
  if (!yearText) {
    errors.year = 'Year is required.';
  } else {
    const year = Number(yearText);
    if (!Number.isInteger(year)) errors.year = 'Enter a whole year, like 2022.';
    else if (year < 1900 || year > 2100) errors.year = 'Year must be between 1900 and 2100.';
  }

  const odometerText = state.currentOdometer.trim();
  if (odometerText === '') {
    errors.currentOdometer = 'Enter the current odometer reading (0 for a brand-new vehicle).';
  } else {
    const odometer = Number(odometerText);
    if (!Number.isFinite(odometer)) errors.currentOdometer = 'Enter a valid number.';
    else if (odometer < 0) errors.currentOdometer = 'Odometer reading cannot be negative.';
  }

  const usageText = state.estimatedDailyUsage.trim();
  if (usageText !== '') {
    const usage = Number(usageText);
    if (!Number.isFinite(usage)) errors.estimatedDailyUsage = 'Enter a valid number or leave blank.';
    else if (usage < 0) errors.estimatedDailyUsage = 'Daily usage cannot be negative.';
    else if (usage > 100000) errors.estimatedDailyUsage = 'That looks too high — please double-check.';
  }

  if (state.plateNumber.trim().length > 40) {
    errors.plateNumber = 'Plate number must be 40 characters or fewer.';
  }
  if (state.vin.trim().length > 40) errors.vin = 'VIN must be 40 characters or fewer.';
  if (state.color.trim().length > 60) errors.color = 'Color must be 60 characters or fewer.';
  if (state.notes.trim().length > 4000) errors.notes = 'Notes must be 4,000 characters or fewer.';

  return errors;
}

/** `YYYY-MM-DD` → `Mar 21, 2027` without any timezone drift. */
function formatIsoDateLabel(isoDate: string): string {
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

interface FieldShellProps {
  id: string;
  label: string;
  error?: string;
  hint?: string;
  optional?: boolean;
  className?: string;
  children: ReactNode;
}

function FieldShell({ id, label, error, hint, optional, className = '', children }: FieldShellProps) {
  return (
    <div className={className}>
      <label htmlFor={id} className="cc-label">
        {label}
        {optional ? <span className="ml-1 font-normal text-slate-400">(optional)</span> : null}
      </label>
      {children}
      {error ? (
        <p id={`${id}-error`} className="cc-error" role="alert">
          <CircleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </p>
      ) : hint ? (
        <p id={`${id}-hint`} className="cc-hint">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

/**
 * Create / Edit Vehicle modal.
 *
 * On create it can also apply a starter maintenance preset through
 * `repositories.maintenance.bulkCreate(...)` — with an optional baseline so
 * every countdown starts from today's odometer and date.
 */
export function VehicleFormModal({
  open,
  onClose,
  vehicle = null,
  defaultDistanceUnit = 'km',
  onSaved,
}: VehicleFormModalProps) {
  const isEdit = Boolean(vehicle);
  const [form, setForm] = useState<VehicleFormState>(() =>
    buildInitialState(vehicle, defaultDistanceUnit),
  );
  const [applyPreset, setApplyPreset] = useState(true);
  const [errors, setErrors] = useState<VehicleFormErrors>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const panelRef = useRef<HTMLDivElement>(null);
  const submittingRef = useRef(false);
  const today = useMemo(() => todayIsoDate(), []);

  const lto = useMemo(
    () => getPhLtoRenewalSchedule(form.plateNumber, today),
    [form.plateNumber, today],
  );
  const hasLtoDetails = Boolean(
    lto.summary || lto.renewalMonthName || lto.nextSuggestedExpiryDate,
  );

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

  const handleClose = () => {
    if (submittingRef.current) return;
    onClose();
  };

  const updateField = <K extends VehicleFieldKey,>(key: K, value: VehicleFormState[K]) => {
    setForm((previous) => ({ ...previous, [key]: value }));
    setErrors((previous) => {
      if (!(key in previous)) return previous;
      const next = { ...previous };
      delete next[key as VehicleErrorKey];
      return next;
    });
  };

  const handleTypeChange = (nextType: VehicleType) => {
    setForm((previous) => ({
      ...previous,
      type: nextType,
      presetKey: getDefaultPresetForVehicleType(nextType),
      fuelUnit: nextType === 'ev_hybrid' ? 'kWh' : previous.fuelUnit === 'kWh' ? 'L' : previous.fuelUnit,
    }));
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submittingRef.current) return;

    const nextErrors = validateVehicleForm(form);
    const firstErrorKey = Object.keys(nextErrors)[0] as VehicleErrorKey | undefined;
    if (firstErrorKey) {
      setErrors(nextErrors);
      setSubmitError(null);
      if (typeof document !== 'undefined') {
        document.getElementById(fieldId(firstErrorKey))?.focus();
      }
      return;
    }

    setErrors({});
    setSubmitError(null);
    setSubmitting(true);
    submittingRef.current = true;

    const repos = getRepositories();
    const trimmedName = form.name.trim();
    const year = Number(form.year.trim());
    const odometer = Number(form.currentOdometer.trim());
    const usageText = form.estimatedDailyUsage.trim();
    const estimatedDailyUsage = usageText === '' ? null : Number(usageText);
    const nowIso = new Date().toISOString();

    try {
      if (vehicle) {
        const odometerChanged = odometer !== vehicle.currentOdometer;
        const updated = await repos.vehicles.update(vehicle.id, {
          name: trimmedName,
          make: form.make.trim(),
          model: form.model.trim(),
          year,
          type: form.type,
          plateNumber: form.plateNumber.trim(),
          vin: form.vin.trim(),
          color: form.color.trim(),
          distanceUnit: form.distanceUnit,
          fuelUnit: form.fuelUnit,
          currentOdometer: odometer,
          ...(odometerChanged ? { odometerUpdatedAt: nowIso } : {}),
          estimatedDailyUsage,
          notes: form.notes.trim(),
        });
        onSaved?.(updated, 'updated');
        return;
      }

      let created: Vehicle;
      try {
        created = await repos.vehicles.create({
          name: trimmedName,
          make: form.make.trim(),
          model: form.model.trim(),
          year,
          type: form.type,
          plateNumber: form.plateNumber.trim() || undefined,
          vin: form.vin.trim() || undefined,
          color: form.color.trim() || undefined,
          distanceUnit: form.distanceUnit,
          fuelUnit: form.fuelUnit,
          currentOdometer: odometer,
          odometerUpdatedAt: nowIso,
          estimatedDailyUsage,
          notes: form.notes.trim() || undefined,
        });
      } catch (err) {
        setSubmitError(getErrorMessage(err, 'Could not save this vehicle. Please try again.'));
        return;
      }

      let warning: string | undefined;
      if (applyPreset) {
        try {
          // Baseline semantics of buildPresetMaintenanceItems:
          //  - `{ date, odometer }` → every starter item starts fresh from today
          //    at the current odometer reading.
          //  - `{}` → last-done values stay empty, so reminders stay paused until
          //    the user records their own baselines.
          const baseline = form.setBaseline
            ? { date: todayIsoDate(), odometer }
            : {};
          const starterItems = buildPresetMaintenanceItems(created, form.presetKey, baseline);
          if (starterItems.length > 0) {
            await repos.maintenance.bulkCreate(starterItems);
          }
        } catch (err) {
          console.error('[VehicleFormModal] Starter schedule could not be applied:', err);
          warning = `${created.name} was added, but the starter maintenance schedule could not be applied.`;
        }
      }

      onSaved?.(created, 'created', warning);
    } catch (err) {
      setSubmitError(getErrorMessage(err, 'Could not save this vehicle. Please try again.'));
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  const inputClass = 'cc-input';
  const describedBy = (key: VehicleErrorKey, hintId?: string) =>
    errors[key] ? `${fieldId(key)}-error` : hintId;

  const selectedPreset = MAINTENANCE_PRESETS[form.presetKey];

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
        aria-labelledby="vehicle-form-title"
        className="relative z-10 flex max-h-[92dvh] w-full max-w-2xl flex-col overflow-hidden rounded-t-3xl bg-white shadow-2xl outline-none sm:rounded-2xl"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-4 sm:px-6">
          <div className="min-w-0">
            <h2 id="vehicle-form-title" className="text-lg font-semibold tracking-tight text-slate-900">
              {isEdit ? 'Edit Vehicle' : 'Add Vehicle'}
            </h2>
            <p className="mt-0.5 text-sm text-slate-600">
              {isEdit
                ? 'Update the details for this vehicle. Existing history is kept.'
                : 'Add a vehicle to your garage to start tracking maintenance, service, fuel, and renewals.'}
            </p>
          </div>
          <button
            type="button"
            className="cc-icon-btn -mt-1 -mr-2 shrink-0"
            aria-label="Close vehicle form"
            onClick={handleClose}
            disabled={submitting}
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        {/* Body */}
        <form id="vehicle-form" onSubmit={handleSubmit} noValidate className="flex min-h-0 flex-1 flex-col">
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

            {/* Identity */}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <FieldShell id={fieldId('name')} label="Vehicle Name" error={errors.name} className="sm:col-span-2">
                <input
                  id={fieldId('name')}
                  type="text"
                  className={inputClass}
                  placeholder={isEdit ? undefined : 'e.g. Daily Driver, Family Van'}
                  maxLength={100}
                  value={form.name}
                  onChange={(event) => updateField('name', event.target.value)}
                  aria-invalid={errors.name ? true : undefined}
                  aria-describedby={describedBy('name')}
                  disabled={submitting}
                  autoComplete="off"
                />
              </FieldShell>

              <FieldShell id={fieldId('make')} label="Make" error={errors.make} optional>
                <input
                  id={fieldId('make')}
                  type="text"
                  className={inputClass}
                  placeholder="e.g. Toyota"
                  maxLength={100}
                  value={form.make}
                  onChange={(event) => updateField('make', event.target.value)}
                  aria-invalid={errors.make ? true : undefined}
                  aria-describedby={describedBy('make')}
                  disabled={submitting}
                  autoComplete="off"
                />
              </FieldShell>

              <FieldShell id={fieldId('model')} label="Model" error={errors.model} optional>
                <input
                  id={fieldId('model')}
                  type="text"
                  className={inputClass}
                  placeholder="e.g. Corolla Altis"
                  maxLength={100}
                  value={form.model}
                  onChange={(event) => updateField('model', event.target.value)}
                  aria-invalid={errors.model ? true : undefined}
                  aria-describedby={describedBy('model')}
                  disabled={submitting}
                  autoComplete="off"
                />
              </FieldShell>

              <FieldShell id={fieldId('year')} label="Year" error={errors.year}>
                <input
                  id={fieldId('year')}
                  type="number"
                  inputMode="numeric"
                  step={1}
                  min={1900}
                  max={2100}
                  className={`${inputClass} tabular-nums`}
                  placeholder="e.g. 2022"
                  value={form.year}
                  onChange={(event) => updateField('year', event.target.value)}
                  aria-invalid={errors.year ? true : undefined}
                  aria-describedby={describedBy('year')}
                  disabled={submitting}
                />
              </FieldShell>

              <FieldShell id={fieldId('type')} label="Vehicle Type">
                <select
                  id={fieldId('type')}
                  className={inputClass}
                  value={form.type}
                  onChange={(event) => handleTypeChange(event.target.value as VehicleType)}
                  disabled={submitting}
                >
                  {VEHICLE_TYPE_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </FieldShell>
            </div>

            {/* Plate + PH LTO preview */}
            <div>
              <FieldShell
                id={fieldId('plateNumber')}
                label="Plate Number"
                error={errors.plateNumber}
                optional
                hint="Used to preview the Philippine LTO renewal window by plate ending."
              >
                <input
                  id={fieldId('plateNumber')}
                  type="text"
                  className={`${inputClass} font-mono uppercase tracking-wide`}
                  placeholder="e.g. ABC 1234"
                  maxLength={40}
                  value={form.plateNumber}
                  onChange={(event) => updateField('plateNumber', event.target.value)}
                  aria-invalid={errors.plateNumber ? true : undefined}
                  aria-describedby={
                    errors.plateNumber
                      ? `${fieldId('plateNumber')}-error`
                      : `${fieldId('plateNumber')}-hint`
                  }
                  disabled={submitting}
                  autoComplete="off"
                  autoCapitalize="characters"
                />
              </FieldShell>

              <div
                aria-live="polite"
                className={`mt-2 rounded-xl border px-3 py-2.5 text-xs leading-5 ${
                  form.plateNumber.trim() === ''
                    ? 'border-slate-200 bg-slate-50 text-slate-500'
                    : lto.valid && hasLtoDetails
                      ? 'border-sky-200 bg-sky-50 text-sky-900'
                      : 'border-amber-200 bg-amber-50 text-amber-800'
                }`}
              >
                {form.plateNumber.trim() === '' ? (
                  <p className="flex items-start gap-2">
                    <CalendarClock className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>
                      Enter a plate number to preview the PH LTO renewal month and week (based on the last
                      digit).
                    </span>
                  </p>
                ) : lto.valid && hasLtoDetails ? (
                  <div className="flex items-start gap-2">
                    <CalendarClock className="mt-0.5 h-4 w-4 shrink-0 text-sky-700" aria-hidden="true" />
                    <div className="min-w-0">
                      <p className="font-semibold">
                        PH LTO renewal preview
                        {lto.normalizedPlate ? (
                          <span className="ml-1.5 font-mono text-[11px] font-semibold tracking-wide text-sky-800">
                            {lto.normalizedPlate}
                          </span>
                        ) : null}
                      </p>
                      {lto.summary ? <p className="mt-0.5 text-slate-700">{lto.summary}</p> : null}
                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                        {lto.renewalMonthName ? (
                          <span className="cc-chip border-sky-200 bg-white text-sky-800">
                            Month: {lto.renewalMonthName}
                          </span>
                        ) : null}
                        {lto.weekNumber ? (
                          <span className="cc-chip border-sky-200 bg-white text-sky-800">
                            Week {lto.weekNumber}
                            {lto.dayRangeLabel ? `: ${lto.dayRangeLabel}` : ''}
                          </span>
                        ) : null}
                        {lto.nextSuggestedExpiryDate ? (
                          <span className="cc-chip border-sky-200 bg-white text-sky-800">
                            Next expiry: {formatIsoDateLabel(lto.nextSuggestedExpiryDate)}
                          </span>
                        ) : null}
                      </div>
                    </div>
                  </div>
                ) : (
                  <p className="flex items-start gap-2">
                    <CircleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>
                      {lto.summary ??
                        'No digit ending found yet. Try the standard format like “ABC 1234” or “NCT 1234” to preview the LTO renewal month.'}
                    </span>
                  </p>
                )}
              </div>
            </div>

            {/* Registration details */}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <FieldShell id={fieldId('vin')} label="VIN" error={errors.vin} optional>
                <input
                  id={fieldId('vin')}
                  type="text"
                  className={`${inputClass} font-mono uppercase tracking-wide`}
                  placeholder="e.g. 1HGCM82633A004352"
                  maxLength={40}
                  value={form.vin}
                  onChange={(event) => updateField('vin', event.target.value)}
                  aria-invalid={errors.vin ? true : undefined}
                  aria-describedby={describedBy('vin')}
                  disabled={submitting}
                  autoComplete="off"
                  autoCapitalize="characters"
                />
              </FieldShell>

              <FieldShell id={fieldId('color')} label="Color" error={errors.color} optional>
                <input
                  id={fieldId('color')}
                  type="text"
                  className={inputClass}
                  placeholder="e.g. Pearl White"
                  maxLength={60}
                  value={form.color}
                  onChange={(event) => updateField('color', event.target.value)}
                  aria-invalid={errors.color ? true : undefined}
                  aria-describedby={describedBy('color')}
                  disabled={submitting}
                  autoComplete="off"
                />
              </FieldShell>
            </div>

            {/* Units & odometer */}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <FieldShell id={fieldId('distanceUnit')} label="Distance Unit">
                <select
                  id={fieldId('distanceUnit')}
                  className={inputClass}
                  value={form.distanceUnit}
                  onChange={(event) => updateField('distanceUnit', event.target.value as DistanceUnit)}
                  disabled={submitting}
                >
                  {DISTANCE_UNIT_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </FieldShell>

              <FieldShell id={fieldId('fuelUnit')} label="Fuel Unit">
                <select
                  id={fieldId('fuelUnit')}
                  className={inputClass}
                  value={form.fuelUnit}
                  onChange={(event) => updateField('fuelUnit', event.target.value as FuelUnit)}
                  disabled={submitting}
                >
                  {FUEL_UNIT_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </FieldShell>

              <FieldShell
                id={fieldId('currentOdometer')}
                label="Current Odometer"
                error={errors.currentOdometer}
                hint={`Reading in ${form.distanceUnit === 'hrs' ? 'engine hours' : form.distanceUnit}.`}
              >
                <input
                  id={fieldId('currentOdometer')}
                  type="number"
                  inputMode="decimal"
                  step="any"
                  min={0}
                  className={`${inputClass} tabular-nums`}
                  placeholder="e.g. 45200"
                  value={form.currentOdometer}
                  onChange={(event) => updateField('currentOdometer', event.target.value)}
                  aria-invalid={errors.currentOdometer ? true : undefined}
                  aria-describedby={
                    errors.currentOdometer
                      ? `${fieldId('currentOdometer')}-error`
                      : `${fieldId('currentOdometer')}-hint`
                  }
                  disabled={submitting}
                />
              </FieldShell>

              <FieldShell
                id={fieldId('estimatedDailyUsage')}
                label="Estimated Daily Usage"
                error={errors.estimatedDailyUsage}
                optional
                hint={`Average ${form.distanceUnit === 'hrs' ? 'hours' : form.distanceUnit} driven per day. Powers odometer projection when enabled in Settings.`}
              >
                <input
                  id={fieldId('estimatedDailyUsage')}
                  type="number"
                  inputMode="decimal"
                  step="any"
                  min={0}
                  className={`${inputClass} tabular-nums`}
                  placeholder={`e.g. 35 ${form.distanceUnit === 'hrs' ? 'hrs' : form.distanceUnit}/day`}
                  value={form.estimatedDailyUsage}
                  onChange={(event) => updateField('estimatedDailyUsage', event.target.value)}
                  aria-invalid={errors.estimatedDailyUsage ? true : undefined}
                  aria-describedby={
                    errors.estimatedDailyUsage
                      ? `${fieldId('estimatedDailyUsage')}-error`
                      : `${fieldId('estimatedDailyUsage')}-hint`
                  }
                  disabled={submitting}
                />
              </FieldShell>
            </div>

            <FieldShell id={fieldId('notes')} label="Notes" error={errors.notes} optional>
              <textarea
                id={fieldId('notes')}
                rows={3}
                className={`${inputClass} min-h-[88px] resize-y`}
                placeholder="Insurance agent, preferred shop, quirks, or anything else worth remembering."
                maxLength={4000}
                value={form.notes}
                onChange={(event) => updateField('notes', event.target.value)}
                aria-invalid={errors.notes ? true : undefined}
                aria-describedby={describedBy('notes')}
                disabled={submitting}
              />
            </FieldShell>

            {/* Starter maintenance schedule (create only) */}
            {!isEdit ? (
              <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-4">
                <label htmlFor="vehicle-apply-preset" className="flex cursor-pointer items-start gap-3">
                  <input
                    id="vehicle-apply-preset"
                    type="checkbox"
                    checked={applyPreset}
                    onChange={(event) => setApplyPreset(event.target.checked)}
                    disabled={submitting}
                    className="mt-0.5 h-5 w-5 shrink-0 rounded border-slate-300 accent-sky-700"
                  />
                  <span>
                    <span className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                      <Sparkles className="h-4 w-4 text-sky-700" aria-hidden="true" />
                      Apply starter maintenance schedule
                    </span>
                    <span className="mt-0.5 block text-xs leading-5 text-slate-600">
                      Pre-fills proven service intervals (oil, filters, brakes, tires, and more) so your
                      reminders work from day one.
                    </span>
                  </span>
                </label>

                {applyPreset ? (
                  <div className="mt-4 space-y-3 border-t border-slate-200 pt-4">
                    <fieldset>
                      <legend className="cc-label">Starter preset</legend>
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                        {PRESET_ORDER.map((key) => {
                          const preset = MAINTENANCE_PRESETS[key];
                          const checked = form.presetKey === key;
                          return (
                            <label
                              key={key}
                              className={`relative flex cursor-pointer flex-col gap-1 rounded-xl border p-3 transition has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-sky-600 has-[:focus-visible]:ring-offset-2 ${
                                checked
                                  ? 'border-sky-600 bg-white ring-2 ring-sky-600/20'
                                  : 'border-slate-200 bg-white/70 hover:border-slate-300'
                              }`}
                            >
                              <input
                                type="radio"
                                name="vehicle-preset"
                                value={key}
                                checked={checked}
                                onChange={() => updateField('presetKey', key)}
                                disabled={submitting}
                                className="sr-only"
                              />
                              <span className="flex items-center justify-between gap-2">
                                <span className="text-sm font-semibold text-slate-900">{preset.label}</span>
                                {checked ? (
                                  <Check className="h-4 w-4 shrink-0 text-sky-700" aria-hidden="true" />
                                ) : null}
                              </span>
                              <span className="text-xs leading-5 text-slate-600">{preset.description}</span>
                              <span className="mt-auto pt-1 text-[11px] font-medium text-slate-500">
                                {preset.items.length} items
                              </span>
                            </label>
                          );
                        })}
                      </div>
                    </fieldset>

                    <label
                      htmlFor="vehicle-set-baseline"
                      className="flex cursor-pointer items-start gap-3 rounded-lg bg-white/70 p-1"
                    >
                      <input
                        id="vehicle-set-baseline"
                        type="checkbox"
                        checked={form.setBaseline}
                        onChange={(event) => updateField('setBaseline', event.target.checked)}
                        disabled={submitting}
                        className="mt-0.5 h-5 w-5 shrink-0 rounded border-slate-300 accent-sky-700"
                      />
                      <span>
                        <span className="block text-sm font-medium text-slate-800">
                          Set last done to current odometer &amp; today
                        </span>
                        <span className="mt-0.5 block text-xs leading-5 text-slate-600">
                          {form.setBaseline
                            ? `Marks every ${selectedPreset.label} item as last done today at your current odometer, so all countdowns start fresh.`
                            : `Leaves last-done values empty. Reminders stay paused until you record a last-done date and odometer for each item.`}
                        </span>
                      </span>
                    </label>
                  </div>
                ) : null}
              </div>
            ) : null}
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
            <button type="submit" className="cc-btn cc-btn-primary" disabled={submitting}>
              {submitting ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
              {submitting
                ? 'Saving…'
                : isEdit
                  ? 'Save Changes'
                  : applyPreset
                    ? 'Add Vehicle & Schedule'
                    : 'Add Vehicle'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
