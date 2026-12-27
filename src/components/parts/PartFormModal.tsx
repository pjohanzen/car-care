'use client';

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import {
  CheckCircle2,
  CircleAlert,
  ClipboardCopy,
  Loader2,
  X,
} from 'lucide-react';
import { getErrorMessage } from '@/hooks/useCarCareData';
import { formatCurrency } from '@/lib/domain/formatters';
import { getRepositories } from '@/lib/repositories';
import type {
  PartInventoryCreateInput,
  PartInventoryUpdateInput,
} from '@/lib/repositories/interfaces';
import type {
  AppSettings,
  PartCategory,
  PartInventoryItem,
  PartUnit,
  Vehicle,
  VehicleSpec,
} from '@/types/domain';

export type PartSaveMode = 'created' | 'updated';

interface PartFormModalProps {
  open: boolean;
  onClose: () => void;
  vehicles: Vehicle[];
  settings: AppSettings;
  /** When provided the modal edits this part; otherwise it creates a new one. */
  part?: PartInventoryItem | null;
  /** Preselected vehicle when creating a new part (omit for garage-wide). */
  defaultVehicleId?: string;
  onSaved?: (part: PartInventoryItem, mode: PartSaveMode) => void;
}

export const PART_CATEGORY_LABELS: Record<PartCategory, string> = {
  oil_fluid: 'Oil & Fluid',
  filter: 'Filter',
  brakes: 'Brakes',
  tires: 'Tires',
  electrical: 'Electrical',
  wipers: 'Wipers',
  belts_hoses: 'Belts & Hoses',
  spark_plugs: 'Spark Plugs',
  consumable: 'Consumable',
  other: 'Other',
};

const CATEGORY_OPTIONS: Array<{ value: PartCategory; label: string }> = (
  Object.keys(PART_CATEGORY_LABELS) as PartCategory[]
).map((value) => ({ value, label: PART_CATEGORY_LABELS[value] }));

const UNIT_OPTIONS: PartUnit[] = ['pcs', 'L', 'qt', 'set', 'bottle', 'box', 'pair'];

type QuickSpecFieldKey =
  | 'oilViscosity'
  | 'oilCapacity'
  | 'oilFilterPart'
  | 'airFilterPart'
  | 'cabinFilterPart'
  | 'tireSizeFront'
  | 'tireSizeRear'
  | 'batteryGroup'
  | 'wiperSizeDriver'
  | 'wiperSizePassenger'
  | 'wiperSizeRear'
  | 'bulbCodes';

const QUICK_SPEC_OPTIONS: Array<{ value: QuickSpecFieldKey; label: string }> = [
  { value: 'oilViscosity', label: 'Oil Viscosity' },
  { value: 'oilCapacity', label: 'Oil Capacity' },
  { value: 'oilFilterPart', label: 'Oil Filter Part #' },
  { value: 'airFilterPart', label: 'Air Filter Part #' },
  { value: 'cabinFilterPart', label: 'Cabin Filter Part #' },
  { value: 'tireSizeFront', label: 'Front Tire Size' },
  { value: 'tireSizeRear', label: 'Rear Tire Size' },
  { value: 'batteryGroup', label: 'Battery Group' },
  { value: 'wiperSizeDriver', label: 'Wiper Size — Driver' },
  { value: 'wiperSizePassenger', label: 'Wiper Size — Passenger' },
  { value: 'wiperSizeRear', label: 'Wiper Size — Rear' },
  { value: 'bulbCodes', label: 'Bulb Codes' },
];

interface PartFormState {
  name: string;
  category: PartCategory;
  vehicleId: string;
  brand: string;
  partNumber: string;
  quantity: string;
  unit: PartUnit;
  minQuantity: string;
  unitCost: string;
  storageLocation: string;
  quickSpecField: string;
  notes: string;
}

type PartErrorKey =
  | 'name'
  | 'category'
  | 'vehicleId'
  | 'brand'
  | 'partNumber'
  | 'quantity'
  | 'unit'
  | 'minQuantity'
  | 'unitCost'
  | 'storageLocation'
  | 'quickSpecField'
  | 'notes';

type PartFormErrors = Partial<Record<PartErrorKey, string>>;

function fieldId(key: PartErrorKey): string {
  return `part-field-${key}`;
}

function buildInitialState(
  vehicles: Vehicle[],
  part: PartInventoryItem | null | undefined,
  defaultVehicleId?: string,
): PartFormState {
  if (part) {
    return {
      name: part.name,
      category: part.category,
      vehicleId: part.vehicleId ?? '',
      brand: part.brand ?? '',
      partNumber: part.partNumber ?? '',
      quantity: String(part.quantity),
      unit: part.unit,
      minQuantity: String(part.minQuantity),
      unitCost: String(part.unitCost),
      storageLocation: part.storageLocation ?? '',
      quickSpecField: part.quickSpecField ?? '',
      notes: part.notes ?? '',
    };
  }

  const preferred = defaultVehicleId
    ? vehicles.find((vehicle) => vehicle.id === defaultVehicleId)
    : null;

  return {
    name: '',
    category: 'oil_fluid',
    vehicleId: preferred?.id ?? '',
    brand: '',
    partNumber: '',
    quantity: '1',
    unit: 'pcs',
    minQuantity: '0',
    unitCost: '',
    storageLocation: '',
    quickSpecField: '',
    notes: '',
  };
}

function parseNumberField(raw: string): number {
  const trimmed = raw.trim();
  if (trimmed === '') return Number.NaN;
  return Number(trimmed);
}

function parseOptionalNumber(raw: string): number | null {
  const trimmed = raw.trim();
  if (trimmed === '') return null;
  const value = Number(trimmed);
  return Number.isFinite(value) ? value : Number.NaN;
}

function validateForm(state: PartFormState): PartFormErrors {
  const errors: PartFormErrors = {};

  const name = state.name.trim();
  if (!name) errors.name = 'Part name is required.';
  else if (name.length > 200) errors.name = 'Keep the name to 200 characters or fewer.';

  if (state.brand.trim().length > 100) {
    errors.brand = 'Keep the brand to 100 characters or fewer.';
  }
  if (state.partNumber.trim().length > 100) {
    errors.partNumber = 'Keep the part number to 100 characters or fewer.';
  }

  const quantity = parseNumberField(state.quantity);
  if (Number.isNaN(quantity)) {
    errors.quantity = 'Enter a quantity of 0 or more.';
  } else if (quantity < 0) {
    errors.quantity = 'Quantity cannot be negative.';
  }

  const minQuantity = parseOptionalNumber(state.minQuantity);
  if (minQuantity !== null) {
    if (Number.isNaN(minQuantity)) {
      errors.minQuantity = 'Enter a valid low-stock threshold.';
    } else if (minQuantity < 0) {
      errors.minQuantity = 'Low-stock threshold cannot be negative.';
    }
  }

  const unitCost = parseOptionalNumber(state.unitCost);
  if (unitCost !== null) {
    if (Number.isNaN(unitCost)) {
      errors.unitCost = 'Enter a valid unit cost of 0 or more.';
    } else if (unitCost < 0) {
      errors.unitCost = 'Unit cost cannot be negative.';
    }
  }

  if (state.storageLocation.trim().length > 200) {
    errors.storageLocation = 'Keep the storage location to 200 characters or fewer.';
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

function FieldShell({
  id,
  label,
  error,
  hint,
  optional,
  className = '',
  children,
}: FieldShellProps) {
  return (
    <div className={className}>
      <label htmlFor={id} className="cc-label text-xs">
        {label}
        {optional ? <span className="ml-1 font-normal text-slate-400">(optional)</span> : null}
      </label>
      {children}
      {error ? (
        <p id={`${id}-error`} className="cc-error" role="alert">
          <CircleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span className="min-w-0">{error}</span>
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
 * Create / Edit part modal for the DIY Parts Shelf.
 *
 * Tracks stock quantity, low-stock threshold, unit cost, storage location,
 * and an optional Quick Specs link so a part number can be filled from the
 * selected vehicle's glovebox spec in one tap.
 */
export function PartFormModal({
  open,
  onClose,
  vehicles,
  settings,
  part = null,
  defaultVehicleId,
  onSaved,
}: PartFormModalProps) {
  const isEdit = Boolean(part);
  const panelRef = useRef<HTMLDivElement>(null);
  const submittingRef = useRef(false);

  const [form, setForm] = useState<PartFormState>(() =>
    buildInitialState(vehicles, part, defaultVehicleId),
  );
  const [errors, setErrors] = useState<PartFormErrors>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [spec, setSpec] = useState<VehicleSpec | null>(null);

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

  // Load the selected vehicle's Quick Specs so the linked field can be filled.
  useEffect(() => {
    if (!open) return;

    let cancelled = false;
    const vehicleId = form.vehicleId;

    void Promise.resolve()
      .then(() =>
        vehicleId
          ? getRepositories().vehicleSpecs.getByVehicleId(vehicleId)
          : Promise.resolve(null),
      )
      .then((loaded) => {
        if (!cancelled) setSpec(loaded ?? null);
      })
      .catch(() => {
        if (!cancelled) setSpec(null);
      });

    return () => {
      cancelled = true;
    };
  }, [open, form.vehicleId]);

  if (!open) return null;

  const handleClose = () => {
    if (submittingRef.current) return;
    onClose();
  };

  const updateField = <K extends keyof PartFormState,>(key: K, value: PartFormState[K]) => {
    setForm((previous) => ({ ...previous, [key]: value }));
    setErrors((previous) => {
      const errorKey = key as PartErrorKey;
      if (!(errorKey in previous)) return previous;
      const next = { ...previous };
      delete next[errorKey];
      return next;
    });
    if (key === 'vehicleId' || key === 'quickSpecField') {
      setSubmitError(null);
    }
  };

  const selectedQuickSpec =
    QUICK_SPEC_OPTIONS.find((option) => option.value === form.quickSpecField) ?? null;
  const quickSpecValue =
    selectedQuickSpec && spec ? (spec[selectedQuickSpec.value] ?? '').trim() : '';

  const handleFillPartNumber = () => {
    if (!quickSpecValue) return;
    setForm((previous) => ({ ...previous, partNumber: quickSpecValue }));
    setErrors((previous) => {
      if (!('partNumber' in previous)) return previous;
      const next = { ...previous };
      delete next.partNumber;
      return next;
    });
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submittingRef.current) return;

    const nextErrors = validateForm(form);
    const firstErrorKey = Object.keys(nextErrors)[0] as PartErrorKey | undefined;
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

    const quantity = Number(form.quantity.trim());
    const minQuantity = parseOptionalNumber(form.minQuantity);
    const unitCost = parseOptionalNumber(form.unitCost);

    const payload = {
      vehicleId: form.vehicleId ? form.vehicleId : null,
      name: form.name.trim(),
      partNumber: form.partNumber.trim(),
      brand: form.brand.trim(),
      category: form.category,
      quantity,
      unit: form.unit,
      minQuantity: minQuantity ?? 0,
      unitCost: unitCost ?? 0,
      storageLocation: form.storageLocation.trim(),
      quickSpecField: form.quickSpecField ? form.quickSpecField : null,
      notes: form.notes.trim(),
    };

    try {
      const repos = getRepositories();
      if (part) {
        const updatePayload: PartInventoryUpdateInput = payload;
        const updated = await repos.partsInventory.update(part.id, updatePayload);
        onSaved?.(updated, 'updated');
      } else {
        const createPayload: PartInventoryCreateInput = payload;
        const created = await repos.partsInventory.create(createPayload);
        onSaved?.(created, 'created');
      }
    } catch (err) {
      setSubmitError(getErrorMessage(err, 'Could not save this part. Please try again.'));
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
        aria-labelledby="part-form-title"
        className="relative z-10 flex max-h-[92dvh] w-full max-w-2xl flex-col overflow-hidden rounded-t-3xl bg-white shadow-2xl outline-none sm:rounded-2xl"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-4 sm:px-6">
          <div className="min-w-0">
            <h2 id="part-form-title" className="text-lg font-semibold tracking-tight text-slate-900">
              {isEdit ? 'Edit Part' : 'Add Part'}
            </h2>
            <p className="mt-0.5 text-sm text-slate-600">
              {isEdit
                ? 'Update stock levels, costs, storage location, or the linked quick spec.'
                : 'Track a spare part, fluid, or filter so stock and visit costs stay accurate.'}
            </p>
          </div>
          <button
            type="button"
            className="cc-icon-btn -mt-1 -mr-2 shrink-0"
            aria-label="Close part form"
            onClick={handleClose}
            disabled={submitting}
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        {/* Body */}
        <form id="part-form" onSubmit={handleSubmit} noValidate className="flex min-h-0 flex-1 flex-col">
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

            <FieldShell id={fieldId('name')} label="Name" error={errors.name}>
              <input
                id={fieldId('name')}
                type="text"
                className="cc-input"
                placeholder="e.g. Toyota 0W-20 Synthetic Oil"
                maxLength={200}
                value={form.name}
                onChange={(event) => updateField('name', event.target.value)}
                aria-invalid={errors.name ? true : undefined}
                aria-describedby={errors.name ? `${fieldId('name')}-error` : undefined}
                aria-required="true"
                disabled={submitting}
                autoComplete="off"
              />
            </FieldShell>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <FieldShell id={fieldId('category')} label="Category">
                <select
                  id={fieldId('category')}
                  className="cc-input"
                  value={form.category}
                  onChange={(event) =>
                    updateField('category', event.target.value as PartCategory)
                  }
                  disabled={submitting}
                >
                  {CATEGORY_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </FieldShell>

              <FieldShell
                id={fieldId('vehicleId')}
                label="Scope / Vehicle"
                hint="Shared parts are available to every vehicle in your garage."
              >
                <select
                  id={fieldId('vehicleId')}
                  className="cc-input"
                  value={form.vehicleId}
                  onChange={(event) => updateField('vehicleId', event.target.value)}
                  disabled={submitting}
                >
                  <option value="">Garage-wide (Shared)</option>
                  {vehicles.map((vehicle) => (
                    <option key={vehicle.id} value={vehicle.id}>
                      {vehicle.name}
                      {vehicle.plateNumber ? ` · ${vehicle.plateNumber}` : ''}
                    </option>
                  ))}
                </select>
              </FieldShell>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <FieldShell id={fieldId('brand')} label="Brand" error={errors.brand} optional>
                <input
                  id={fieldId('brand')}
                  type="text"
                  className="cc-input"
                  placeholder="e.g. Toyota Genuine"
                  maxLength={100}
                  value={form.brand}
                  onChange={(event) => updateField('brand', event.target.value)}
                  aria-invalid={errors.brand ? true : undefined}
                  aria-describedby={errors.brand ? `${fieldId('brand')}-error` : undefined}
                  disabled={submitting}
                  autoComplete="off"
                />
              </FieldShell>

              <FieldShell
                id={fieldId('partNumber')}
                label="Part Number"
                error={errors.partNumber}
                optional
              >
                <input
                  id={fieldId('partNumber')}
                  type="text"
                  className="cc-input font-mono"
                  placeholder="e.g. 90915-YZZD4"
                  maxLength={100}
                  value={form.partNumber}
                  onChange={(event) => updateField('partNumber', event.target.value)}
                  aria-invalid={errors.partNumber ? true : undefined}
                  aria-describedby={errors.partNumber ? `${fieldId('partNumber')}-error` : undefined}
                  disabled={submitting}
                  autoComplete="off"
                />
              </FieldShell>
            </div>

            <fieldset className="rounded-xl border border-slate-200 bg-slate-50/60 p-4">
              <legend className="px-1 text-sm font-semibold text-slate-900">Stock &amp; Cost</legend>
              <div className="mt-2 grid grid-cols-1 gap-4 sm:grid-cols-3">
                <FieldShell id={fieldId('quantity')} label="Quantity" error={errors.quantity}>
                  <input
                    id={fieldId('quantity')}
                    type="number"
                    inputMode="decimal"
                    step="any"
                    min={0}
                    className="cc-input tabular-nums"
                    placeholder="e.g. 3.5"
                    value={form.quantity}
                    onChange={(event) => updateField('quantity', event.target.value)}
                    aria-invalid={errors.quantity ? true : undefined}
                    aria-describedby={errors.quantity ? `${fieldId('quantity')}-error` : undefined}
                    aria-required="true"
                    disabled={submitting}
                  />
                </FieldShell>

                <FieldShell id={fieldId('unit')} label="Unit">
                  <select
                    id={fieldId('unit')}
                    className="cc-input"
                    value={form.unit}
                    onChange={(event) => updateField('unit', event.target.value as PartUnit)}
                    disabled={submitting}
                  >
                    {UNIT_OPTIONS.map((unit) => (
                      <option key={unit} value={unit}>
                        {unit}
                      </option>
                    ))}
                  </select>
                </FieldShell>

                <FieldShell
                  id={fieldId('minQuantity')}
                  label="Low-Stock Threshold"
                  error={errors.minQuantity}
                >
                  <input
                    id={fieldId('minQuantity')}
                    type="number"
                    inputMode="decimal"
                    step="any"
                    min={0}
                    className="cc-input tabular-nums"
                    placeholder="e.g. 1"
                    value={form.minQuantity}
                    onChange={(event) => updateField('minQuantity', event.target.value)}
                    aria-invalid={errors.minQuantity ? true : undefined}
                    aria-describedby={
                      errors.minQuantity ? `${fieldId('minQuantity')}-error` : undefined
                    }
                    disabled={submitting}
                  />
                </FieldShell>
              </div>

              <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
                <FieldShell
                  id={fieldId('unitCost')}
                  label="Unit Cost"
                  error={errors.unitCost}
                  hint={`Cost per 1 ${form.unit} in ${settings.currencyCode}.`}
                >
                  <div className="relative">
                    <span
                      className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-sm text-slate-500"
                      aria-hidden="true"
                    >
                      {settings.currencySymbol}
                    </span>
                    <input
                      id={fieldId('unitCost')}
                      type="number"
                      inputMode="decimal"
                      step="0.01"
                      min={0}
                      className="cc-input pl-9 tabular-nums"
                      placeholder="0.00"
                      value={form.unitCost}
                      onChange={(event) => updateField('unitCost', event.target.value)}
                      aria-invalid={errors.unitCost ? true : undefined}
                      aria-describedby={
                        errors.unitCost
                          ? `${fieldId('unitCost')}-error`
                          : `${fieldId('unitCost')}-hint`
                      }
                      disabled={submitting}
                    />
                  </div>
                  {form.unitCost.trim() !== '' &&
                  Number.isFinite(Number(form.unitCost.trim())) &&
                  Number(form.unitCost.trim()) >= 0 ? (
                    <p className="cc-hint tabular-nums">
                      = {formatCurrency(Number(form.unitCost.trim()), settings)} per {form.unit}
                    </p>
                  ) : null}
                </FieldShell>

                <FieldShell
                  id={fieldId('storageLocation')}
                  label="Storage Location"
                  error={errors.storageLocation}
                  optional
                >
                  <input
                    id={fieldId('storageLocation')}
                    type="text"
                    className="cc-input"
                    placeholder="e.g. Garage shelf B, Trunk organizer"
                    maxLength={200}
                    value={form.storageLocation}
                    onChange={(event) => updateField('storageLocation', event.target.value)}
                    aria-invalid={errors.storageLocation ? true : undefined}
                    aria-describedby={
                      errors.storageLocation ? `${fieldId('storageLocation')}-error` : undefined
                    }
                    disabled={submitting}
                    autoComplete="off"
                  />
                </FieldShell>
              </div>
            </fieldset>

            <FieldShell
              id={fieldId('quickSpecField')}
              label="Optional Quick Spec Link"
              hint="Link this part to a glovebox spec so its part number can be filled in one tap."
              optional
            >
              <select
                id={fieldId('quickSpecField')}
                className="cc-input"
                value={form.quickSpecField}
                onChange={(event) => updateField('quickSpecField', event.target.value)}
                disabled={submitting}
              >
                <option value="">No quick spec link</option>
                {QUICK_SPEC_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </FieldShell>

            {quickSpecValue ? (
              <div className="flex flex-wrap items-center gap-2">
                <span className="cc-chip border-sky-200 bg-sky-50 text-sky-800">
                  <ClipboardCopy className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>
                    Quick Spec: <span className="font-mono font-semibold">{quickSpecValue}</span>
                  </span>
                </span>
                <button
                  type="button"
                  className="cc-btn cc-btn-secondary min-h-[36px] px-2.5 text-xs"
                  onClick={handleFillPartNumber}
                  disabled={submitting}
                >
                  Fill Part #
                </button>
              </div>
            ) : selectedQuickSpec && form.vehicleId ? (
              <p className="flex items-start gap-1.5 text-xs leading-5 text-slate-500">
                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
                <span>
                  No {selectedQuickSpec.label} saved for this vehicle yet. Add it on the vehicle&apos;s
                  Garage page to enable one-tap Fill Part #.
                </span>
              </p>
            ) : null}

            <FieldShell id={fieldId('notes')} label="Notes" error={errors.notes} optional>
              <textarea
                id={fieldId('notes')}
                rows={3}
                className="cc-input min-h-[84px] resize-y"
                placeholder="Fitment notes, reorder reminders, or which vehicle uses this part."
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
            <button type="submit" className="cc-btn cc-btn-primary" disabled={submitting}>
              {submitting ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : null}
              {submitting ? 'Saving…' : isEdit ? 'Save Changes' : 'Add Part'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
