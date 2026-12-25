'use client';

import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  Check,
  CheckCircle2,
  CircleAlert,
  ClipboardCopy,
  Copy,
  Loader2,
  Pencil,
  Plus,
  Save,
  Trash2,
} from 'lucide-react';
import { getErrorMessage } from '@/hooks/useCarCareData';
import { getRepositories } from '@/lib/repositories';
import type { VehicleSpecInput } from '@/lib/repositories/interfaces';
import type { CustomSpecField, VehicleSpec } from '@/types/domain';

type SpecFieldKey =
  | 'oilViscosity'
  | 'oilCapacity'
  | 'oilFilterPart'
  | 'airFilterPart'
  | 'cabinFilterPart'
  | 'tireSizeFront'
  | 'tirePressureFront'
  | 'tireSizeRear'
  | 'tirePressureRear'
  | 'lugTorque'
  | 'batteryGroup'
  | 'wiperSizeDriver'
  | 'wiperSizePassenger'
  | 'wiperSizeRear'
  | 'bulbCodes';

interface SpecFieldDef {
  key: SpecFieldKey;
  label: string;
  placeholder: string;
  maxLength: number;
}

interface SpecGroupDef {
  id: string;
  title: string;
  fields: SpecFieldDef[];
}

/** Pinned glovebox fields, grouped the way you'd read them at the parts counter. */
const SPEC_GROUPS: SpecGroupDef[] = [
  {
    id: 'fluids',
    title: 'Fluids & Filters',
    fields: [
      { key: 'oilViscosity', label: 'Oil Viscosity', placeholder: 'e.g. 5W-30', maxLength: 60 },
      { key: 'oilCapacity', label: 'Oil Capacity', placeholder: 'e.g. 4.2 L', maxLength: 60 },
      { key: 'oilFilterPart', label: 'Oil Filter Part #', placeholder: 'e.g. 90915-YZZD4', maxLength: 100 },
      { key: 'airFilterPart', label: 'Air Filter Part #', placeholder: 'e.g. 17801-0T040', maxLength: 100 },
      { key: 'cabinFilterPart', label: 'Cabin Filter Part #', placeholder: 'e.g. 87139-0D070', maxLength: 100 },
    ],
  },
  {
    id: 'tires',
    title: 'Tires & Wheels',
    fields: [
      { key: 'tireSizeFront', label: 'Front Tire Size', placeholder: 'e.g. 205/55R16', maxLength: 60 },
      { key: 'tirePressureFront', label: 'Front Tire PSI', placeholder: 'e.g. 32 psi', maxLength: 60 },
      { key: 'tireSizeRear', label: 'Rear Tire Size', placeholder: 'e.g. 205/55R16', maxLength: 60 },
      { key: 'tirePressureRear', label: 'Rear Tire PSI', placeholder: 'e.g. 32 psi', maxLength: 60 },
      { key: 'lugTorque', label: 'Lug Torque', placeholder: 'e.g. 103 Nm / 76 ft-lb', maxLength: 60 },
    ],
  },
  {
    id: 'electrical',
    title: 'Electrical & Wipers',
    fields: [
      { key: 'batteryGroup', label: 'Battery Group', placeholder: 'e.g. DIN H5 / 24F', maxLength: 60 },
      { key: 'wiperSizeDriver', label: 'Wiper — Driver', placeholder: 'e.g. 26 in', maxLength: 60 },
      { key: 'wiperSizePassenger', label: 'Wiper — Passenger', placeholder: 'e.g. 18 in', maxLength: 60 },
      { key: 'wiperSizeRear', label: 'Wiper — Rear', placeholder: 'e.g. 12 in', maxLength: 60 },
      {
        key: 'bulbCodes',
        label: 'Bulb Codes',
        placeholder: 'e.g. Low H11 · High 9005 · Park 7443',
        maxLength: 300,
      },
    ],
  },
];

const ALL_SPEC_FIELDS: SpecFieldDef[] = SPEC_GROUPS.flatMap((group) => group.fields);

const EMPTY_SPEC_FORM = Object.fromEntries(
  ALL_SPEC_FIELDS.map((field) => [field.key, '']),
) as Record<SpecFieldKey, string>;

function createRowId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
  } catch {
    // Fall through to the timestamp-based id below.
  }
  return `spec-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall back to the legacy selection-based copy below.
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.top = '0';
    textarea.style.left = '0';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    const copied = document.execCommand('copy');
    document.body.removeChild(textarea);
    return copied;
  } catch {
    return false;
  }
}

interface QuickSpecsCardProps {
  vehicleId: string;
  vehicleName?: string;
  spec: VehicleSpec | null;
  /** Re-reads the vehicle hub data after a successful save. */
  onRefresh?: () => Promise<void> | void;
}

/**
 * Glovebox "Quick Specs" card.
 *
 * View mode lists only the specs that have values, each with a one-click copy
 * button. Edit mode exposes every pinned field plus dynamic custom rows and
 * saves the whole record through `repositories.vehicleSpecs.upsert`.
 */
export function QuickSpecsCard({ vehicleId, vehicleName, spec, onRefresh }: QuickSpecsCardProps) {
  const [isEditing, setIsEditing] = useState(false);
  const [formValues, setFormValues] = useState<Record<SpecFieldKey, string>>(EMPTY_SPEC_FORM);
  const [customRows, setCustomRows] = useState<CustomSpecField[]>([]);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [savedMessage, setSavedMessage] = useState<string | null>(null);

  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [copiedAnnouncement, setCopiedAnnouncement] = useState('');
  const [copyError, setCopyError] = useState<string | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    },
    [],
  );

  const populatedGroups = useMemo(
    () =>
      SPEC_GROUPS.map((group) => ({
        id: group.id,
        title: group.title,
        entries: group.fields
          .map((field) => ({
            key: field.key as string,
            label: field.label,
            value: (spec?.[field.key] ?? '').trim(),
          }))
          .filter((entry) => entry.value !== ''),
      })).filter((group) => group.entries.length > 0),
    [spec],
  );

  const populatedCustom = useMemo(
    () =>
      (spec?.customFields ?? [])
        .map((field) => ({ key: `custom-${field.id}`, label: field.label.trim(), value: field.value.trim() }))
        .filter((entry) => entry.label !== '' && entry.value !== ''),
    [spec],
  );

  const hasAnySpec = populatedGroups.length > 0 || populatedCustom.length > 0;

  const handleCopy = async (key: string, label: string, value: string) => {
    const copied = await copyTextToClipboard(value);
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);

    if (copied) {
      setCopiedKey(key);
      setCopiedAnnouncement(`${label} copied to clipboard`);
      setCopyError(null);
      copyTimerRef.current = setTimeout(() => {
        copyTimerRef.current = null;
        setCopiedKey(null);
      }, 1800);
    } else {
      setCopiedKey(null);
      setCopiedAnnouncement('');
      setCopyError(`Couldn’t copy “${label}”. Select the value and copy it manually.`);
    }
  };

  const handleStartEdit = () => {
    const nextValues = { ...EMPTY_SPEC_FORM };
    for (const field of ALL_SPEC_FIELDS) {
      nextValues[field.key] = spec?.[field.key] ?? '';
    }
    setFormValues(nextValues);
    setCustomRows((spec?.customFields ?? []).map((row) => ({ ...row })));
    setFormError(null);
    setSavedMessage(null);
    setCopyError(null);
    setIsEditing(true);
  };

  const handleCancelEdit = () => {
    setIsEditing(false);
    setFormError(null);
    setCustomRows([]);
  };

  const handleAddCustomRow = () => {
    setCustomRows((rows) => [...rows, { id: createRowId(), label: '', value: '' }]);
  };

  const updateCustomRow = (id: string, field: 'label' | 'value', value: string) => {
    setCustomRows((rows) => rows.map((row) => (row.id === id ? { ...row, [field]: value } : row)));
    if (formError) setFormError(null);
  };

  const handleRemoveCustomRow = (id: string) => {
    setCustomRows((rows) => rows.filter((row) => row.id !== id));
  };

  const handleSave = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (saving) return;

    const cleanedCustom: CustomSpecField[] = [];
    for (const row of customRows) {
      const label = row.label.trim();
      const value = row.value.trim();
      if (!label && !value) continue;
      if (!label || !value) {
        setFormError('Each custom spec row needs both a label and a value — or remove the blank row.');
        return;
      }
      cleanedCustom.push({ id: row.id, label, value });
    }

    const payload: VehicleSpecInput = {
      ...(spec ? { id: spec.id } : {}),
      vehicleId,
      oilViscosity: formValues.oilViscosity.trim(),
      oilCapacity: formValues.oilCapacity.trim(),
      oilFilterPart: formValues.oilFilterPart.trim(),
      airFilterPart: formValues.airFilterPart.trim(),
      cabinFilterPart: formValues.cabinFilterPart.trim(),
      tireSizeFront: formValues.tireSizeFront.trim(),
      tirePressureFront: formValues.tirePressureFront.trim(),
      tireSizeRear: formValues.tireSizeRear.trim(),
      tirePressureRear: formValues.tirePressureRear.trim(),
      lugTorque: formValues.lugTorque.trim(),
      batteryGroup: formValues.batteryGroup.trim(),
      wiperSizeDriver: formValues.wiperSizeDriver.trim(),
      wiperSizePassenger: formValues.wiperSizePassenger.trim(),
      wiperSizeRear: formValues.wiperSizeRear.trim(),
      bulbCodes: formValues.bulbCodes.trim(),
      customFields: cleanedCustom,
    };

    setSaving(true);
    setFormError(null);
    try {
      await getRepositories().vehicleSpecs.upsert(payload);
      setIsEditing(false);
      setCustomRows([]);
      setSavedMessage(
        cleanedCustom.length === 0 && ALL_SPEC_FIELDS.every((field) => formValues[field.key].trim() === '')
          ? 'Quick specs cleared.'
          : `Quick specs saved${vehicleName ? ` for ${vehicleName}` : ''}.`,
      );
      void onRefresh?.();
    } catch (err) {
      setFormError(getErrorMessage(err, 'Could not save your quick specs. Please try again.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <section aria-labelledby="quick-specs-heading" className="cc-card @container overflow-hidden">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 px-4 py-4 sm:px-5">
        <div className="flex min-w-0 items-start gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-sky-50 text-sky-700 ring-1 ring-sky-100">
            <ClipboardCopy className="h-5 w-5" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <h2 id="quick-specs-heading" className="text-base font-semibold tracking-tight text-slate-900">
              Quick Specs
            </h2>
            <p className="text-xs leading-5 text-slate-500">
              Glovebox reference — copy a part number or value in one tap.
            </p>
          </div>
        </div>
        {!isEditing ? (
          <button type="button" onClick={handleStartEdit} className="cc-btn cc-btn-secondary shrink-0 px-3 text-xs">
            <Pencil className="h-4 w-4" aria-hidden="true" />
            {hasAnySpec ? 'Edit' : 'Add Specs'}
          </button>
        ) : null}
      </div>

      {/* Live region for copy feedback */}
      <span role="status" aria-live="polite" className="sr-only">
        {copiedAnnouncement}
      </span>

      {savedMessage && !isEditing ? (
        <p
          role="status"
          className="mx-4 mt-4 flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-800 sm:mx-5"
        >
          <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span className="min-w-0">{savedMessage}</span>
        </p>
      ) : null}

      {copyError && !isEditing ? (
        <p
          role="alert"
          className="mx-4 mt-4 flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-800 sm:mx-5"
        >
          <CircleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span className="min-w-0">{copyError}</span>
        </p>
      ) : null}

      {/* View mode */}
      {!isEditing ? (
        hasAnySpec ? (
          <div className="space-y-5 px-4 py-4 sm:px-5 sm:py-5">
            {populatedGroups.map((group) => (
              <div key={group.id}>
                <h3 className="text-xs font-semibold tracking-wide text-slate-500 uppercase">{group.title}</h3>
                <dl className="mt-2 grid grid-cols-1 gap-2 @md:grid-cols-2">
                  {group.entries.map((entry) => (
                    <div
                      key={entry.key}
                      className="flex items-start justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2.5"
                    >
                      <div className="min-w-0">
                        <dt className="text-[11px] font-semibold tracking-wide text-slate-500 uppercase">
                          {entry.label}
                        </dt>
                        <dd className="mt-0.5 text-sm font-semibold break-words text-slate-900">{entry.value}</dd>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleCopy(entry.key, entry.label, entry.value)}
                        aria-label={copiedKey === entry.key ? `${entry.label} copied` : `Copy ${entry.label}`}
                        title={`Copy ${entry.label}`}
                        className="cc-icon-btn -mt-1.5 -mr-2 min-h-[40px] min-w-[40px] shrink-0"
                      >
                        {copiedKey === entry.key ? (
                          <Check className="h-4 w-4 text-emerald-600" aria-hidden="true" />
                        ) : (
                          <Copy className="h-4 w-4" aria-hidden="true" />
                        )}
                      </button>
                    </div>
                  ))}
                </dl>
              </div>
            ))}

            {populatedCustom.length > 0 ? (
              <div>
                <h3 className="text-xs font-semibold tracking-wide text-slate-500 uppercase">Custom Specs</h3>
                <dl className="mt-2 grid grid-cols-1 gap-2 @md:grid-cols-2">
                  {populatedCustom.map((entry) => (
                    <div
                      key={entry.key}
                      className="flex items-start justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2.5"
                    >
                      <div className="min-w-0">
                        <dt className="text-[11px] font-semibold tracking-wide text-slate-500 uppercase">
                          {entry.label}
                        </dt>
                        <dd className="mt-0.5 text-sm font-semibold break-words text-slate-900">{entry.value}</dd>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleCopy(entry.key, entry.label, entry.value)}
                        aria-label={copiedKey === entry.key ? `${entry.label} copied` : `Copy ${entry.label}`}
                        title={`Copy ${entry.label}`}
                        className="cc-icon-btn -mt-1.5 -mr-2 min-h-[40px] min-w-[40px] shrink-0"
                      >
                        {copiedKey === entry.key ? (
                          <Check className="h-4 w-4 text-emerald-600" aria-hidden="true" />
                        ) : (
                          <Copy className="h-4 w-4" aria-hidden="true" />
                        )}
                      </button>
                    </div>
                  ))}
                </dl>
              </div>
            ) : null}
          </div>
        ) : (
          <div className="px-5 py-8 text-center">
            <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-100 text-slate-500">
              <ClipboardCopy className="h-5 w-5" aria-hidden="true" />
            </span>
            <h3 className="mt-3 text-sm font-semibold text-slate-900">No specs saved yet</h3>
            <p className="mx-auto mt-1 max-w-xs text-sm leading-6 text-slate-600">
              Pin oil viscosity, filter part numbers, tire sizes and PSI, battery group, wiper sizes, lug
              torque, and anything else you always have to look up.
            </p>
            <button type="button" onClick={handleStartEdit} className="cc-btn cc-btn-primary mt-4 w-full sm:w-auto">
              <Plus className="h-4 w-4" aria-hidden="true" />
              Add Quick Specs
            </button>
          </div>
        )
      ) : (
        /* Edit mode */
        <form onSubmit={handleSave} noValidate className="space-y-5 px-4 py-4 sm:px-5 sm:py-5">
          {SPEC_GROUPS.map((group) => (
            <fieldset key={group.id}>
              <legend className="text-xs font-semibold tracking-wide text-slate-500 uppercase">
                {group.title}
              </legend>
              <div className="mt-2 grid grid-cols-1 gap-3 @md:grid-cols-2">
                {group.fields.map((field) => {
                  const id = `spec-${vehicleId}-${field.key}`;
                  return (
                    <div key={field.key} className={field.key === 'bulbCodes' ? '@md:col-span-2' : undefined}>
                      <label htmlFor={id} className="cc-label text-xs">
                        {field.label}
                      </label>
                      <input
                        id={id}
                        type="text"
                        className="cc-input"
                        placeholder={field.placeholder}
                        maxLength={field.maxLength}
                        value={formValues[field.key]}
                        onChange={(event) => {
                          const value = event.target.value;
                          setFormValues((previous) => ({ ...previous, [field.key]: value }));
                        }}
                        disabled={saving}
                        autoComplete="off"
                      />
                    </div>
                  );
                })}
              </div>
            </fieldset>
          ))}

          <fieldset>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <legend className="text-xs font-semibold tracking-wide text-slate-500 uppercase">
                Custom Specs
              </legend>
              <button
                type="button"
                onClick={handleAddCustomRow}
                disabled={saving || customRows.length >= 100}
                className="cc-btn cc-btn-secondary min-h-[40px] px-3 text-xs"
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                Add Spec Row
              </button>
            </div>

            {customRows.length === 0 ? (
              <p className="mt-2 rounded-xl border border-dashed border-slate-200 px-3 py-3 text-xs leading-5 text-slate-500">
                Have something else worth pinning — like a key code, fuse map, or coolant type? Add your own
                row.
              </p>
            ) : (
              <ul className="mt-2 space-y-2">
                {customRows.map((row, index) => (
                  <li key={row.id} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-end gap-2">
                    <div className="min-w-0">
                      <label htmlFor={`custom-label-${row.id}`} className="cc-label text-xs">
                        Label
                      </label>
                      <input
                        id={`custom-label-${row.id}`}
                        type="text"
                        className="cc-input"
                        placeholder="e.g. Coolant Type"
                        maxLength={100}
                        value={row.label}
                        onChange={(event) => updateCustomRow(row.id, 'label', event.target.value)}
                        disabled={saving}
                        autoComplete="off"
                      />
                    </div>
                    <div className="min-w-0">
                      <label htmlFor={`custom-value-${row.id}`} className="cc-label text-xs">
                        Value
                      </label>
                      <input
                        id={`custom-value-${row.id}`}
                        type="text"
                        className="cc-input"
                        placeholder="e.g. Pink SLLC"
                        maxLength={500}
                        value={row.value}
                        onChange={(event) => updateCustomRow(row.id, 'value', event.target.value)}
                        disabled={saving}
                        autoComplete="off"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => handleRemoveCustomRow(row.id)}
                      disabled={saving}
                      aria-label={`Remove custom spec row ${index + 1}`}
                      title="Remove row"
                      className="cc-icon-btn text-rose-600 hover:bg-rose-50 hover:text-rose-700"
                    >
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </fieldset>

          {formError ? (
            <p role="alert" className="cc-error mt-0 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2">
              <CircleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="min-w-0">{formError}</span>
            </p>
          ) : null}

          <div className="flex flex-col-reverse gap-2 border-t border-slate-100 pt-4 sm:flex-row sm:justify-end">
            <button type="button" className="cc-btn cc-btn-secondary" onClick={handleCancelEdit} disabled={saving}>
              Cancel
            </button>
            <button type="submit" className="cc-btn cc-btn-primary" disabled={saving}>
              {saving ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Save className="h-4 w-4" aria-hidden="true" />
              )}
              {saving ? 'Saving…' : 'Save Specs'}
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
