'use client';

import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { CircleAlert, Info, Loader2, X } from 'lucide-react';
import { getErrorMessage } from '@/hooks/useCarCareData';
import { formatDistance } from '@/lib/domain/formatters';
import { getRepositories } from '@/lib/repositories';
import { isValidIsoDate } from '@/lib/validation/schemas';
import type {
  AppSettings,
  MaintenanceCategory,
  MaintenanceItem,
  Vehicle,
} from '@/types/domain';

export type MaintenanceSaveMode = 'created' | 'updated';

interface MaintenanceItemModalProps {
  open: boolean;
  onClose: () => void;
  vehicles: Vehicle[];
  settings: AppSettings;
  /** When provided the modal edits this item; otherwise it creates a new one. */
  item?: MaintenanceItem | null;
  /** Preselected vehicle when creating a new item. */
  defaultVehicleId?: string;
  onSaved?: (item: MaintenanceItem, mode: MaintenanceSaveMode) => void;
}

const CATEGORY_OPTIONS: Array<{ value: MaintenanceCategory; label: string }> = [
  { value: 'fluid', label: 'Fluid' },
  { value: 'filter', label: 'Filter' },
  { value: 'brakes', label: 'Brakes' },
  { value: 'tires', label: 'Tires' },
  { value: 'electrical', label: 'Electrical' },
  { value: 'engine', label: 'Engine' },
  { value: 'drivetrain', label: 'Drivetrain' },
  { value: 'inspection', label: 'Inspection' },
  { value: 'other', label: 'Other' },
];

interface MaintenanceFormState {
  vehicleId: string;
  name: string;
  category: MaintenanceCategory;
  estimatedCost: string;
  intervalDistance: string;
  intervalMonths: string;
  lastDoneDate: string;
  lastDoneOdometer: string;
  warningDistance: string;
  warningDays: string;
  isActive: boolean;
  notes: string;
}

type MaintenanceErrorKey =
  | 'vehicleId'
  | 'name'
  | 'estimatedCost'
  | 'interval'
  | 'intervalDistance'
  | 'intervalMonths'
  | 'lastDoneDate'
  | 'lastDoneOdometer'
  | 'warningDistance'
  | 'warningDays'
  | 'notes';

type MaintenanceFormErrors = Partial<Record<MaintenanceErrorKey, string>>;

function fieldId(key: string): string {
  if (key === 'interval') return 'maint-field-intervalDistance';
  if (key === 'estimatedCost') return 'mnt-estimatedCost';
  return `maint-field-${key}`;
}

function buildInitialState(
  vehicles: Vehicle[],
  item: MaintenanceItem | null | undefined,
  defaultVehicleId?: string,
): MaintenanceFormState {
  if (item) {
    return {
      vehicleId: item.vehicleId,
      name: item.name,
      category: item.category,
      estimatedCost: item.estimatedCost != null ? String(item.estimatedCost) : '',
      intervalDistance: item.intervalDistance != null ? String(item.intervalDistance) : '',
      intervalMonths: item.intervalMonths != null ? String(item.intervalMonths) : '',
      lastDoneDate: item.lastDoneDate ?? '',
      lastDoneOdometer: item.lastDoneOdometer != null ? String(item.lastDoneOdometer) : '',
      warningDistance: item.warningDistance != null ? String(item.warningDistance) : '',
      warningDays: item.warningDays != null ? String(item.warningDays) : '',
      isActive: item.isActive,
      notes: item.notes ?? '',
    };
  }

  const preferred = vehicles.find((vehicle) => vehicle.id === defaultVehicleId);
  return {
    vehicleId: preferred?.id ?? vehicles[0]?.id ?? '',
    name: '',
    category: 'other',
    estimatedCost: '',
    intervalDistance: '',
    intervalMonths: '',
    lastDoneDate: '',
    lastDoneOdometer: '',
    warningDistance: '',
    warningDays: '',
    isActive: true,
    notes: '',
  };
}

function parseOptionalNumber(raw: string): number | null {
  const trimmed = raw.trim();
  if (trimmed === '') return null;
  const value = Number(trimmed);
  return Number.isFinite(value) ? value : Number.NaN;
}

function validateForm(state: MaintenanceFormState): MaintenanceFormErrors {
  const errors: MaintenanceFormErrors = {};

  if (!state.vehicleId) errors.vehicleId = 'Choose a vehicle for this schedule item.';

  const name = state.name.trim();
  if (!name) errors.name = 'Item name is required.';
  else if (name.length > 150) errors.name = 'Keep the name to 150 characters or fewer.';

  const estimatedCost = parseOptionalNumber(state.estimatedCost);
  if (estimatedCost !== null) {
    if (Number.isNaN(estimatedCost)) errors.estimatedCost = 'Enter a valid number.';
    else if (estimatedCost < 0) errors.estimatedCost = 'Estimated cost cannot be negative.';
  }

  const distance = parseOptionalNumber(state.intervalDistance);
  if (distance !== null) {
    if (Number.isNaN(distance)) errors.intervalDistance = 'Enter a valid number.';
    else if (distance <= 0) errors.intervalDistance = 'Distance interval must be greater than zero.';
  }

  const months = parseOptionalNumber(state.intervalMonths);
  if (months !== null) {
    if (Number.isNaN(months)) errors.intervalMonths = 'Enter a valid number.';
    else if (!Number.isInteger(months)) errors.intervalMonths = 'Use a whole number of months.';
    else if (months <= 0) errors.intervalMonths = 'Month interval must be greater than zero.';
    else if (months > 1200) errors.intervalMonths = 'That looks too long — use 1,200 months or fewer.';
  }

  if (distance === null && months === null) {
    errors.interval = 'Set a distance interval, a time interval, or both — whichever comes first.';
  }

  const lastDoneDate = state.lastDoneDate.trim();
  if (lastDoneDate !== '' && !isValidIsoDate(lastDoneDate)) {
    errors.lastDoneDate = 'Enter a valid last-done date.';
  }

  const lastDoneOdometer = parseOptionalNumber(state.lastDoneOdometer);
  if (lastDoneOdometer !== null) {
    if (Number.isNaN(lastDoneOdometer)) errors.lastDoneOdometer = 'Enter a valid number.';
    else if (lastDoneOdometer < 0) errors.lastDoneOdometer = 'Odometer reading cannot be negative.';
  }

  const warningDistance = parseOptionalNumber(state.warningDistance);
  if (warningDistance !== null) {
    if (Number.isNaN(warningDistance)) errors.warningDistance = 'Enter a valid number.';
    else if (warningDistance < 0) errors.warningDistance = 'Warning distance cannot be negative.';
  }

  const warningDays = parseOptionalNumber(state.warningDays);
  if (warningDays !== null) {
    if (Number.isNaN(warningDays)) errors.warningDays = 'Enter a valid number.';
    else if (!Number.isInteger(warningDays)) errors.warningDays = 'Use a whole number of days.';
    else if (warningDays < 0) errors.warningDays = 'Warning days cannot be negative.';
    else if (warningDays > 3650) errors.warningDays = 'Use 3,650 days or fewer.';
  }

  if (state.notes.trim().length > 2000) {
    errors.notes = 'Notes must be 2,000 characters or fewer.';
  }

  return errors;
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
 * Create / Edit maintenance schedule item modal.
 *
 * Supports dual-axis "whichever comes first" intervals (distance and/or
 * months), an optional last-done baseline per axis, and custom warning
 * thresholds that override the app defaults.
 */
export function MaintenanceItemModal({
  open,
  onClose,
  vehicles,
  settings,
  item = null,
  defaultVehicleId,
  onSaved,
}: MaintenanceItemModalProps) {
  const isEdit = Boolean(item);
  const [form, setForm] = useState<MaintenanceFormState>(() =>
    buildInitialState(vehicles, item, defaultVehicleId),
  );
  const [errors, setErrors] = useState<MaintenanceFormErrors>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const panelRef = useRef<HTMLDivElement>(null);
  const submittingRef = useRef(false);
  const today = useMemo(() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  }, []);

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

  const selectedVehicle = vehicles.find((vehicle) => vehicle.id === form.vehicleId) ?? null;
  const distanceUnit = selectedVehicle?.distanceUnit ?? settings.defaultDistanceUnit;
  const unitWord = distanceUnit === 'hrs' ? 'engine hours' : distanceUnit;

  const handleClose = () => {
    if (submittingRef.current) return;
    onClose();
  };

  const updateField = <K extends keyof MaintenanceFormState,>(key: K, value: MaintenanceFormState[K]) => {
    setForm((previous) => ({ ...previous, [key]: value }));
    setErrors((previous) => {
      let changed = false;
      const next = { ...previous };
      const clear = (errorKey: MaintenanceErrorKey) => {
        if (errorKey in next) {
          delete next[errorKey];
          changed = true;
        }
      };
      if (key === 'vehicleId') clear('vehicleId');
      if (key === 'name') clear('name');
      if (key === 'estimatedCost') clear('estimatedCost');
      if (key === 'category' || key === 'isActive') return previous;
      if (key === 'intervalDistance' || key === 'intervalMonths') {
        clear('intervalDistance');
        clear('intervalMonths');
        clear('interval');
      }
      if (key === 'lastDoneDate') clear('lastDoneDate');
      if (key === 'lastDoneOdometer') clear('lastDoneOdometer');
      if (key === 'warningDistance') clear('warningDistance');
      if (key === 'warningDays') clear('warningDays');
      if (key === 'notes') clear('notes');
      return changed ? next : previous;
    });
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submittingRef.current) return;

    const nextErrors = validateForm(form);
    const firstErrorKey = Object.keys(nextErrors)[0] as MaintenanceErrorKey | undefined;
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

    const estimatedCost = parseOptionalNumber(form.estimatedCost);
    const intervalDistance = parseOptionalNumber(form.intervalDistance);
    const intervalMonths = parseOptionalNumber(form.intervalMonths);
    const lastDoneOdometer = parseOptionalNumber(form.lastDoneOdometer);
    const warningDistance = parseOptionalNumber(form.warningDistance);
    const warningDays = parseOptionalNumber(form.warningDays);

    const payload = {
      name: form.name.trim(),
      category: form.category,
      estimatedCost,
      intervalDistance,
      intervalMonths,
      lastDoneDate: form.lastDoneDate.trim() || null,
      lastDoneOdometer,
      warningDistance,
      warningDays,
      isActive: form.isActive,
      notes: form.notes.trim(),
    };

    try {
      const repos = getRepositories();
      if (item) {
        const updated = await repos.maintenance.update(item.id, payload);
        onSaved?.(updated, 'updated');
      } else {
        const created = await repos.maintenance.create({
          vehicleId: form.vehicleId,
          ...payload,
        });
        onSaved?.(created, 'created');
      }
    } catch (err) {
      setSubmitError(getErrorMessage(err, 'Could not save this maintenance item. Please try again.'));
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  const distanceValue = parseOptionalNumber(form.intervalDistance);
  const monthsValue = parseOptionalNumber(form.intervalMonths);
  const distanceBaselineMissing =
    distanceValue !== null && !Number.isNaN(distanceValue) && distanceValue > 0 && form.lastDoneOdometer.trim() === '';
  const timeBaselineMissing =
    monthsValue !== null && !Number.isNaN(monthsValue) && monthsValue > 0 && form.lastDoneDate.trim() === '';
  const pausedAxisMessages: string[] = [];
  if (distanceBaselineMissing) pausedAxisMessages.push('the distance countdown');
  if (timeBaselineMissing) pausedAxisMessages.push('the time countdown');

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
        aria-labelledby="maintenance-item-modal-title"
        className="relative z-10 flex max-h-[92dvh] w-full max-w-2xl flex-col overflow-hidden rounded-t-3xl bg-white shadow-2xl outline-none sm:rounded-2xl"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-4 sm:px-6">
          <div className="min-w-0">
            <h2
              id="maintenance-item-modal-title"
              className="text-lg font-semibold tracking-tight text-slate-900"
            >
              {isEdit ? 'Edit Schedule Item' : 'Add Schedule Item'}
            </h2>
            <p className="mt-0.5 text-sm text-slate-600">
              {isEdit
                ? 'Update intervals, warnings, or the last-done baseline for this item.'
                : 'Track a service on whichever comes first — distance or calendar time.'}
            </p>
          </div>
          <button
            type="button"
            className="cc-icon-btn -mt-1 -mr-2 shrink-0"
            aria-label="Close maintenance item form"
            onClick={handleClose}
            disabled={submitting}
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        {/* Body */}
        <form
          id="maintenance-item-form"
          onSubmit={handleSubmit}
          noValidate
          className="flex min-h-0 flex-1 flex-col"
        >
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

            {/* Vehicle + name */}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <FieldShell
                id={fieldId('vehicleId')}
                label="Vehicle"
                error={errors.vehicleId}
                hint={isEdit ? 'The vehicle can’t be changed after an item is created.' : undefined}
              >
                <select
                  id={fieldId('vehicleId')}
                  className="cc-input"
                  value={form.vehicleId}
                  onChange={(event) => updateField('vehicleId', event.target.value)}
                  aria-invalid={errors.vehicleId ? true : undefined}
                  aria-describedby={errors.vehicleId ? `${fieldId('vehicleId')}-error` : undefined}
                  disabled={submitting || isEdit}
                >
                  {vehicles.length === 0 ? <option value="">No vehicles in garage</option> : null}
                  {vehicles.map((vehicle) => (
                    <option key={vehicle.id} value={vehicle.id}>
                      {vehicle.name}
                    </option>
                  ))}
                </select>
              </FieldShell>

              <FieldShell id={fieldId('name')} label="Item Name" error={errors.name}>
                <input
                  id={fieldId('name')}
                  type="text"
                  className="cc-input"
                  placeholder="e.g. Engine Oil & Filter"
                  maxLength={150}
                  value={form.name}
                  onChange={(event) => updateField('name', event.target.value)}
                  aria-invalid={errors.name ? true : undefined}
                  aria-describedby={errors.name ? `${fieldId('name')}-error` : undefined}
                  disabled={submitting}
                  autoComplete="off"
                />
              </FieldShell>

              <FieldShell id={fieldId('category')} label="Category">
                <select
                  id={fieldId('category')}
                  className="cc-input"
                  value={form.category}
                  onChange={(event) => updateField('category', event.target.value as MaintenanceCategory)}
                  disabled={submitting}
                >
                  {CATEGORY_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </FieldShell>

              <div className="flex items-end">
                <label
                  htmlFor="maint-field-isActive"
                  className="flex w-full cursor-pointer items-start justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/80 px-3 py-2.5"
                >
                  <span className="min-w-0">
                    <span className="block text-sm font-medium text-slate-900">Active</span>
                    <span className="mt-0.5 block text-xs leading-5 text-slate-500">
                      Include this item in reminders and the service checklist.
                    </span>
                  </span>
                  <span className="relative mt-0.5 inline-flex shrink-0 items-center">
                    <input
                      id="maint-field-isActive"
                      type="checkbox"
                      role="switch"
                      checked={form.isActive}
                      onChange={(event) => updateField('isActive', event.target.checked)}
                      disabled={submitting}
                      className="peer sr-only"
                    />
                    <span
                      aria-hidden="true"
                      className="h-7 w-12 rounded-full bg-slate-300 transition-colors peer-checked:bg-sky-700 peer-focus-visible:ring-2 peer-focus-visible:ring-sky-600 peer-focus-visible:ring-offset-2"
                    />
                    <span
                      aria-hidden="true"
                      className="absolute left-1 h-5 w-5 rounded-full bg-white shadow-sm transition-transform peer-checked:translate-x-5"
                    />
                  </span>
                </label>
              </div>
            </div>

            {/* Estimated cost */}
            <FieldShell
              id="mnt-estimatedCost"
              label="Estimated Cost"
              error={errors.estimatedCost}
              hint="Used by Cost Forecast when set; otherwise falls back to historical average cost."
              optional
              className="max-w-md"
            >
              <input
                id="mnt-estimatedCost"
                type="number"
                inputMode="decimal"
                step="any"
                min={0}
                className="cc-input tabular-nums"
                placeholder="e.g. 2500"
                value={form.estimatedCost}
                onChange={(event) => updateField('estimatedCost', event.target.value)}
                aria-invalid={errors.estimatedCost ? true : undefined}
                aria-describedby={
                  errors.estimatedCost ? 'mnt-estimatedCost-error' : 'mnt-estimatedCost-hint'
                }
                disabled={submitting}
              />
            </FieldShell>

            {/* Intervals */}
            <fieldset className="rounded-xl border border-slate-200 bg-slate-50/60 p-4">
              <legend className="px-1 text-sm font-semibold text-slate-900">Whichever Comes First</legend>
              <p className="mb-3 text-xs leading-5 text-slate-600">
                Set a distance interval, a time interval, or both. Car Care flags the item as soon as either
                axis reaches its due point or warning threshold.
              </p>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <FieldShell
                  id={fieldId('intervalDistance')}
                  label={`Every (${unitWord})`}
                  error={errors.intervalDistance}
                  optional
                >
                  <input
                    id={fieldId('intervalDistance')}
                    type="number"
                    inputMode="decimal"
                    step="any"
                    min={0}
                    className="cc-input tabular-nums"
                    placeholder={distanceUnit === 'mi' ? 'e.g. 5000' : 'e.g. 5000'}
                    value={form.intervalDistance}
                    onChange={(event) => updateField('intervalDistance', event.target.value)}
                    aria-invalid={errors.intervalDistance ? true : undefined}
                    aria-describedby={
                      errors.intervalDistance ? `${fieldId('intervalDistance')}-error` : undefined
                    }
                    disabled={submitting}
                  />
                </FieldShell>

                <FieldShell
                  id={fieldId('intervalMonths')}
                  label="Every (months)"
                  error={errors.intervalMonths}
                  optional
                >
                  <input
                    id={fieldId('intervalMonths')}
                    type="number"
                    inputMode="numeric"
                    step={1}
                    min={0}
                    className="cc-input tabular-nums"
                    placeholder="e.g. 6"
                    value={form.intervalMonths}
                    onChange={(event) => updateField('intervalMonths', event.target.value)}
                    aria-invalid={errors.intervalMonths ? true : undefined}
                    aria-describedby={errors.intervalMonths ? `${fieldId('intervalMonths')}-error` : undefined}
                    disabled={submitting}
                  />
                </FieldShell>
              </div>
              {errors.interval ? (
                <p id={`${fieldId('interval')}-error`} role="alert" className="cc-error">
                  <CircleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>{errors.interval}</span>
                </p>
              ) : null}
            </fieldset>

            {/* Last done baseline */}
            <fieldset className="rounded-xl border border-slate-200 bg-white p-4">
              <legend className="px-1 text-sm font-semibold text-slate-900">Last Done Baseline</legend>
              <p className="mb-3 text-xs leading-5 text-slate-600">
                When was this last performed? Each axis counts forward from its own baseline.
              </p>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <FieldShell
                  id={fieldId('lastDoneDate')}
                  label="Last Done Date"
                  error={errors.lastDoneDate}
                  optional
                >
                  <input
                    id={fieldId('lastDoneDate')}
                    type="date"
                    className="cc-input tabular-nums"
                    max={today}
                    value={form.lastDoneDate}
                    onChange={(event) => updateField('lastDoneDate', event.target.value)}
                    aria-invalid={errors.lastDoneDate ? true : undefined}
                    aria-describedby={errors.lastDoneDate ? `${fieldId('lastDoneDate')}-error` : undefined}
                    disabled={submitting}
                  />
                </FieldShell>

                <FieldShell
                  id={fieldId('lastDoneOdometer')}
                  label={`Last Done Odometer (${distanceUnit})`}
                  error={errors.lastDoneOdometer}
                  optional
                  hint={
                    selectedVehicle
                      ? `Current reading: ${formatDistance(selectedVehicle.currentOdometer, selectedVehicle.distanceUnit)}`
                      : undefined
                  }
                >
                  <input
                    id={fieldId('lastDoneOdometer')}
                    type="number"
                    inputMode="decimal"
                    step="any"
                    min={0}
                    className="cc-input tabular-nums"
                    placeholder={selectedVehicle ? `e.g. ${selectedVehicle.currentOdometer}` : 'e.g. 45200'}
                    value={form.lastDoneOdometer}
                    onChange={(event) => updateField('lastDoneOdometer', event.target.value)}
                    aria-invalid={errors.lastDoneOdometer ? true : undefined}
                    aria-describedby={
                      errors.lastDoneOdometer
                        ? `${fieldId('lastDoneOdometer')}-error`
                        : selectedVehicle
                          ? `${fieldId('lastDoneOdometer')}-hint`
                          : undefined
                    }
                    disabled={submitting}
                  />
                </FieldShell>
              </div>
              {pausedAxisMessages.length > 0 ? (
                <p className="mt-3 flex items-start gap-2 rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-xs leading-5 text-sky-900">
                  <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-sky-700" aria-hidden="true" />
                  <span>
                    Without a baseline, {pausedAxisMessages.join(' and ')} stays paused until you record a
                    last-done value. You can still save now and fill it in later.
                  </span>
                </p>
              ) : null}
            </fieldset>

            {/* Warning thresholds */}
            <fieldset className="rounded-xl border border-slate-200 bg-white p-4">
              <legend className="px-1 text-sm font-semibold text-slate-900">Warning Thresholds</legend>
              <p className="mb-3 text-xs leading-5 text-slate-600">
                Leave blank to use your settings defaults ({formatDistance(settings.defaultWarningDistance, distanceUnit)}{' '}
                and {settings.defaultWarningDays} {settings.defaultWarningDays === 1 ? 'day' : 'days'}).
              </p>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <FieldShell
                  id={fieldId('warningDistance')}
                  label={`Warn Early by Distance (${distanceUnit})`}
                  error={errors.warningDistance}
                  optional
                >
                  <input
                    id={fieldId('warningDistance')}
                    type="number"
                    inputMode="decimal"
                    step="any"
                    min={0}
                    className="cc-input tabular-nums"
                    placeholder={`Default: ${settings.defaultWarningDistance}`}
                    value={form.warningDistance}
                    onChange={(event) => updateField('warningDistance', event.target.value)}
                    aria-invalid={errors.warningDistance ? true : undefined}
                    aria-describedby={
                      errors.warningDistance ? `${fieldId('warningDistance')}-error` : undefined
                    }
                    disabled={submitting}
                  />
                </FieldShell>

                <FieldShell
                  id={fieldId('warningDays')}
                  label="Warn Early by Days"
                  error={errors.warningDays}
                  optional
                >
                  <input
                    id={fieldId('warningDays')}
                    type="number"
                    inputMode="numeric"
                    step={1}
                    min={0}
                    className="cc-input tabular-nums"
                    placeholder={`Default: ${settings.defaultWarningDays}`}
                    value={form.warningDays}
                    onChange={(event) => updateField('warningDays', event.target.value)}
                    aria-invalid={errors.warningDays ? true : undefined}
                    aria-describedby={errors.warningDays ? `${fieldId('warningDays')}-error` : undefined}
                    disabled={submitting}
                  />
                </FieldShell>
              </div>
            </fieldset>

            <FieldShell id={fieldId('notes')} label="Notes" error={errors.notes} optional>
              <textarea
                id={fieldId('notes')}
                rows={3}
                className="cc-input min-h-[88px] resize-y"
                placeholder="Preferred oil viscosity, part numbers, or shop notes."
                maxLength={2000}
                value={form.notes}
                onChange={(event) => updateField('notes', event.target.value)}
                aria-invalid={errors.notes ? true : undefined}
                aria-describedby={errors.notes ? `${fieldId('notes')}-error` : undefined}
                disabled={submitting}
              />
            </FieldShell>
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
              {submitting ? 'Saving…' : isEdit ? 'Save Changes' : 'Add Schedule Item'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
