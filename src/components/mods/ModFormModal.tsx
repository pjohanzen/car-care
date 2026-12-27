'use client';

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
  type ReactNode,
} from 'react';
import {
  CircleAlert,
  Hammer,
  Loader2,
  Paperclip,
  Store,
  Wrench,
  X,
} from 'lucide-react';
import { getErrorMessage } from '@/hooks/useCarCareData';
import {
  MAX_ATTACHMENT_SIZE_BYTES,
  fileToAttachmentPayload,
  formatFileSize,
  validateAttachmentFile,
} from '@/lib/domain/attachments';
import { formatCurrency, formatDistance, todayIsoDate } from '@/lib/domain/formatters';
import { getRepositories } from '@/lib/repositories';
import { isValidIsoDate } from '@/lib/validation/schemas';
import type {
  AppSettings,
  Attachment,
  ModCategory,
  ModStatus,
  ShopProfile,
  Vehicle,
  VehicleMod,
} from '@/types/domain';

export type ModSaveMode = 'created' | 'updated';

interface ModFormModalProps {
  open: boolean;
  onClose: () => void;
  vehicle: Vehicle;
  settings: AppSettings;
  /** Saved shop profiles for the Shop / Mechanic picker. */
  shops?: ShopProfile[];
  /** When provided the modal edits this mod; otherwise it creates a new one. */
  mod?: VehicleMod | null;
  /** Attachments already stored for the mod being edited (shown with a remove toggle). */
  existingAttachments?: Attachment[];
  onSaved?: (mod: VehicleMod, mode: ModSaveMode) => void;
}

export const MOD_CATEGORY_LABELS: Record<ModCategory, string> = {
  performance: 'Performance',
  suspension: 'Suspension',
  exterior: 'Exterior',
  interior: 'Interior',
  audio_electronics: 'Audio & Electronics',
  lighting: 'Lighting',
  wheels_tires: 'Wheels & Tires',
  protection: 'Protection',
  utility: 'Utility',
  other: 'Other',
};

const CATEGORY_OPTIONS: Array<{ value: ModCategory; label: string }> = (
  Object.keys(MOD_CATEGORY_LABELS) as ModCategory[]
).map((value) => ({ value, label: MOD_CATEGORY_LABELS[value] }));

const STATUS_OPTIONS: Array<{ value: ModStatus; label: string }> = [
  { value: 'installed', label: 'Installed' },
  { value: 'planned', label: 'Planned' },
  { value: 'removed', label: 'Removed' },
];

const MAX_NEW_ATTACHMENTS = 20;

interface ModFormState {
  name: string;
  category: ModCategory;
  status: ModStatus;
  date: string;
  odometer: string;
  cost: string;
  isDiy: boolean;
  shopId: string | null;
  shopName: string;
  warrantyUntil: string;
  notes: string;
}

type ModErrorKey =
  | 'name'
  | 'date'
  | 'odometer'
  | 'cost'
  | 'shopName'
  | 'warrantyUntil'
  | 'notes';

type ModFormErrors = Partial<Record<ModErrorKey, string>>;

function fieldId(key: ModErrorKey): string {
  return `mod-field-${key}`;
}

interface NewFilePayload {
  key: string;
  fileName: string;
  mimeType: string;
  size: number;
  blob: Blob;
}

function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function buildInitialState(
  mod: VehicleMod | null | undefined,
  today: string,
): ModFormState {
  if (mod) {
    return {
      name: mod.name,
      category: mod.category,
      status: mod.status,
      date: mod.date,
      odometer: mod.odometer != null ? String(mod.odometer) : '',
      cost: String(mod.cost),
      isDiy: mod.isDiy,
      shopId: mod.shopId ?? null,
      shopName: mod.shopName ?? '',
      warrantyUntil: mod.warrantyUntil ?? '',
      notes: mod.notes ?? '',
    };
  }
  return {
    name: '',
    category: 'protection',
    status: 'installed',
    date: today,
    odometer: '',
    cost: '',
    isDiy: false,
    shopId: null,
    shopName: '',
    warrantyUntil: '',
    notes: '',
  };
}

function validateForm(state: ModFormState): ModFormErrors {
  const errors: ModFormErrors = {};

  const name = state.name.trim();
  if (!name) errors.name = 'Mod name is required.';
  else if (name.length > 200) errors.name = 'Keep the name to 200 characters or fewer.';

  if (!state.date.trim() || !isValidIsoDate(state.date.trim())) {
    errors.date = 'Choose a valid date.';
  }

  const odometerRaw = state.odometer.trim();
  if (odometerRaw !== '') {
    const odometer = Number(odometerRaw);
    if (!Number.isFinite(odometer)) {
      errors.odometer = 'Enter a valid odometer reading.';
    } else if (odometer < 0) {
      errors.odometer = 'Odometer reading cannot be negative.';
    }
  }

  const costRaw = state.cost.trim();
  if (costRaw !== '') {
    const cost = Number(costRaw);
    if (!Number.isFinite(cost)) {
      errors.cost = 'Enter a valid cost of 0 or more.';
    } else if (cost < 0) {
      errors.cost = 'Cost cannot be negative.';
    }
  }

  if (!state.isDiy && state.shopName.trim().length > 200) {
    errors.shopName = 'Keep the shop name to 200 characters or fewer.';
  }

  const warrantyRaw = state.warrantyUntil.trim();
  if (warrantyRaw !== '' && !isValidIsoDate(warrantyRaw)) {
    errors.warrantyUntil = 'Enter a valid warranty expiry date.';
  }

  if (state.notes.trim().length > 4000) {
    errors.notes = 'Notes must be 4,000 characters or fewer.';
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
 * Create / Edit Vehicle Mod modal. Saves through `getRepositories().vehicleMods`
 * and keeps optional receipt/invoice attachments in sync through the attachment
 * repository (`entityType: 'vehicle_mod'`).
 */
export function ModFormModal({
  open,
  onClose,
  vehicle,
  settings,
  shops = [],
  mod = null,
  existingAttachments = [],
  onSaved,
}: ModFormModalProps) {
  const isEdit = Boolean(mod);
  const panelRef = useRef<HTMLDivElement>(null);
  const submittingRef = useRef(false);
  const fileCounterRef = useRef(0);

  const today = useMemo(() => todayIsoDate(), []);

  const [form, setForm] = useState<ModFormState>(() => buildInitialState(mod, today));
  const [errors, setErrors] = useState<ModFormErrors>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const [removedAttachmentIds, setRemovedAttachmentIds] = useState<string[]>([]);
  const [newFiles, setNewFiles] = useState<NewFilePayload[]>([]);
  const [attachmentError, setAttachmentError] = useState<string | null>(null);

  // Escape to close, scroll lock, focus management, focus restore.
  useEffect(() => {
    if (!open) return;

    const previouslyFocused =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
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

  const sortedShops = [...shops].sort((a, b) => {
    if (a.isFavorite !== b.isFavorite) return a.isFavorite ? -1 : 1;
    return a.name.localeCompare(b.name);
  });

  const handleClose = () => {
    if (submittingRef.current) return;
    onClose();
  };

  const clearError = (key: ModErrorKey) => {
    setErrors((previous) => {
      if (!(key in previous)) return previous;
      const next = { ...previous };
      delete next[key];
      return next;
    });
  };

  const updateField = <K extends keyof ModFormState>(key: K, value: ModFormState[K]) => {
    setForm((previous) => ({ ...previous, [key]: value }));
    if (key === 'name' || key === 'date' || key === 'odometer' || key === 'cost' || key === 'warrantyUntil' || key === 'notes' || key === 'shopName') {
      clearError(key);
    }
    setSubmitError(null);
  };

  const handleInstallerChange = (nextIsDiy: boolean) => {
    if (nextIsDiy === form.isDiy) return;
    setForm((previous) => ({ ...previous, isDiy: nextIsDiy }));
    clearError('shopName');
    setSubmitError(null);
  };

  const handleSavedShopChange = (nextShopId: string) => {
    setSubmitError(null);
    if (!nextShopId) {
      const previousShop = form.shopId
        ? (shops.find((shop) => shop.id === form.shopId) ?? null)
        : null;
      setForm((previous) => ({
        ...previous,
        shopId: null,
        shopName:
          previousShop && previous.shopName.trim() === previousShop.name.trim()
            ? ''
            : previous.shopName,
      }));
      return;
    }
    const shop = shops.find((item) => item.id === nextShopId) ?? null;
    setForm((previous) => ({
      ...previous,
      shopId: nextShopId,
      shopName: shop ? shop.name : previous.shopName,
    }));
  };

  const handleShopNameChange = (value: string) => {
    setForm((previous) => {
      const next: ModFormState = { ...previous, shopName: value };
      if (previous.shopId) {
        const linkedShop = shops.find((shop) => shop.id === previous.shopId) ?? null;
        if (!linkedShop || value.trim() !== linkedShop.name.trim()) {
          next.shopId = null;
        }
      }
      return next;
    });
    clearError('shopName');
    setSubmitError(null);
  };

  const handleFilesSelected = (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    event.target.value = '';
    if (files.length === 0) return;

    const problems: string[] = [];
    const accepted: Array<{ fileName: string; mimeType: string; size: number; blob: Blob }> = [];

    for (const file of files) {
      const validation = validateAttachmentFile(file);
      if (!validation.valid) {
        problems.push(`${file.name || 'File'}: ${validation.error}`);
        continue;
      }
      accepted.push(fileToAttachmentPayload(file));
    }

    const room = Math.max(0, MAX_NEW_ATTACHMENTS - newFiles.length);
    if (accepted.length > room) {
      problems.push(
        `You can attach up to ${MAX_NEW_ATTACHMENTS} new files per mod. ${accepted.length - room} ${
          accepted.length - room === 1 ? 'file was' : 'files were'
        } skipped.`,
      );
    }

    const toAdd: NewFilePayload[] = accepted.slice(0, room).map((payload) => {
      fileCounterRef.current += 1;
      return { ...payload, key: `new-file-${fileCounterRef.current}` };
    });

    if (toAdd.length > 0) {
      setNewFiles((previous) => [...previous, ...toAdd]);
    }
    setAttachmentError(problems.length > 0 ? problems.join(' ') : null);
  };

  const removeNewFile = (key: string) => {
    setNewFiles((previous) => previous.filter((file) => file.key !== key));
    setAttachmentError(null);
  };

  const toggleRemoveExistingAttachment = (attachmentId: string) => {
    setRemovedAttachmentIds((previous) =>
      previous.includes(attachmentId)
        ? previous.filter((id) => id !== attachmentId)
        : [...previous, attachmentId],
    );
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submittingRef.current) return;

    const nextErrors = validateForm(form);
    const firstErrorKey = Object.keys(nextErrors)[0] as ModErrorKey | undefined;
    if (firstErrorKey) {
      setErrors(nextErrors);
      setSubmitError(null);
      if (typeof document !== 'undefined') {
        const element = document.getElementById(fieldId(firstErrorKey));
        if (element) {
          element.focus({ preventScroll: true });
          if (typeof element.scrollIntoView === 'function') {
            element.scrollIntoView({ block: 'center', behavior: 'smooth' });
          }
        }
      }
      return;
    }

    setErrors({});
    setSubmitError(null);
    setSubmitting(true);
    submittingRef.current = true;

    const trimmedShopName = form.shopName.trim();
    const odometerRaw = form.odometer.trim();
    const odometerValue = odometerRaw === '' ? null : Number(odometerRaw);
    const costRaw = form.cost.trim();
    const costValue = costRaw === '' ? 0 : roundMoney(Number(costRaw));
    const warrantyRaw = form.warrantyUntil.trim();
    const notes = form.notes.trim();

    const payload = {
      vehicleId: vehicle.id,
      name: form.name.trim(),
      category: form.category,
      status: form.status,
      date: form.date.trim(),
      odometer: odometerValue,
      cost: costValue,
      isDiy: form.isDiy,
      shopId: form.isDiy ? null : form.shopId,
      shopName: form.isDiy ? '' : trimmedShopName,
      warrantyUntil: warrantyRaw === '' ? null : warrantyRaw,
      notes,
    };

    try {
      const repos = getRepositories();
      const saved = mod
        ? await repos.vehicleMods.update(mod.id, payload)
        : await repos.vehicleMods.create(payload);

      for (const attachmentId of removedAttachmentIds) {
        await repos.attachments.delete(attachmentId);
      }
      for (const file of newFiles) {
        await repos.attachments.create({
          entityType: 'vehicle_mod',
          entityId: saved.id,
          vehicleId: vehicle.id,
          fileName: file.fileName,
          mimeType: file.mimeType,
          size: file.size,
          blob: file.blob,
        });
      }

      onSaved?.(saved, isEdit ? 'updated' : 'created');
    } catch (err) {
      setSubmitError(
        getErrorMessage(err, 'Could not save this mod. Please try again.'),
      );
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
        aria-labelledby="mod-form-title"
        className="relative z-10 flex max-h-[92dvh] w-full max-w-2xl flex-col overflow-hidden rounded-t-3xl bg-white shadow-2xl outline-none sm:rounded-2xl"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-4 sm:px-6">
          <div className="flex min-w-0 items-start gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-pink-50 text-pink-700 ring-1 ring-pink-100">
              <Hammer className="h-5 w-5" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <h2 id="mod-form-title" className="text-lg font-semibold tracking-tight text-slate-900">
                {isEdit ? 'Edit Mod' : 'Add Mod'}
              </h2>
              <p className="mt-0.5 text-sm text-slate-600">
                {isEdit
                  ? 'Update this upgrade, its installer, cost, warranty, or receipts.'
                  : 'Track a modification or accessory separately from routine maintenance.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            className="cc-icon-btn -mt-1 -mr-2 shrink-0"
            aria-label="Close mod form"
            onClick={handleClose}
            disabled={submitting}
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        {/* Body */}
        <form id="mod-form" onSubmit={handleSubmit} noValidate className="flex min-h-0 flex-1 flex-col">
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
                placeholder="e.g. 3M Ceramic IR Window Tint"
                maxLength={200}
                value={form.name}
                onChange={(event) => updateField('name', event.target.value)}
                aria-invalid={errors.name ? true : undefined}
                aria-describedby={errors.name ? `${fieldId('name')}-error` : undefined}
                aria-required="true"
                disabled={submitting}
                autoComplete="off"
                autoFocus
              />
            </FieldShell>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <FieldShell id="mod-field-category" label="Category">
                <select
                  id="mod-field-category"
                  className="cc-input"
                  value={form.category}
                  onChange={(event) =>
                    updateField('category', event.target.value as ModCategory)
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

              <FieldShell id="mod-field-status" label="Status">
                <select
                  id="mod-field-status"
                  className="cc-input"
                  value={form.status}
                  onChange={(event) => updateField('status', event.target.value as ModStatus)}
                  disabled={submitting}
                >
                  {STATUS_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </FieldShell>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <FieldShell id={fieldId('date')} label="Date" error={errors.date}>
                <input
                  id={fieldId('date')}
                  type="date"
                  className="cc-input tabular-nums"
                  value={form.date}
                  onChange={(event) => updateField('date', event.target.value)}
                  aria-invalid={errors.date ? true : undefined}
                  aria-describedby={errors.date ? `${fieldId('date')}-error` : undefined}
                  aria-required="true"
                  disabled={submitting}
                />
              </FieldShell>

              <FieldShell
                id={fieldId('odometer')}
                label={`Odometer (${vehicle.distanceUnit})`}
                error={errors.odometer}
                optional
              >
                <input
                  id={fieldId('odometer')}
                  type="number"
                  inputMode="decimal"
                  step="any"
                  min={0}
                  className="cc-input tabular-nums"
                  placeholder={
                    form.odometer.trim() === ''
                      ? `Current: ${formatDistance(vehicle.currentOdometer, vehicle.distanceUnit)}`
                      : undefined
                  }
                  value={form.odometer}
                  onChange={(event) => updateField('odometer', event.target.value)}
                  aria-invalid={errors.odometer ? true : undefined}
                  aria-describedby={errors.odometer ? `${fieldId('odometer')}-error` : undefined}
                  disabled={submitting}
                />
              </FieldShell>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <FieldShell
                id={fieldId('cost')}
                label="Cost"
                error={errors.cost}
                hint={`Amount in ${settings.currencyCode} (${settings.currencySymbol}).`}
              >
                <div className="relative">
                  <span
                    className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-sm text-slate-500"
                    aria-hidden="true"
                  >
                    {settings.currencySymbol}
                  </span>
                  <input
                    id={fieldId('cost')}
                    type="number"
                    inputMode="decimal"
                    step="0.01"
                    min={0}
                    className="cc-input pl-9 tabular-nums"
                    placeholder="0.00"
                    value={form.cost}
                    onChange={(event) => updateField('cost', event.target.value)}
                    aria-invalid={errors.cost ? true : undefined}
                    aria-describedby={
                      errors.cost ? `${fieldId('cost')}-error` : `${fieldId('cost')}-hint`
                    }
                    disabled={submitting}
                  />
                </div>
                {form.cost.trim() !== '' &&
                Number.isFinite(Number(form.cost.trim())) &&
                Number(form.cost.trim()) >= 0 ? (
                  <p className="cc-hint tabular-nums">
                    = {formatCurrency(Number(form.cost.trim()), settings)}
                  </p>
                ) : null}
              </FieldShell>

              <FieldShell
                id={fieldId('warrantyUntil')}
                label="Warranty Until"
                error={errors.warrantyUntil}
                optional
              >
                <input
                  id={fieldId('warrantyUntil')}
                  type="date"
                  className="cc-input tabular-nums"
                  value={form.warrantyUntil}
                  onChange={(event) => updateField('warrantyUntil', event.target.value)}
                  aria-invalid={errors.warrantyUntil ? true : undefined}
                  aria-describedby={
                    errors.warrantyUntil ? `${fieldId('warrantyUntil')}-error` : undefined
                  }
                  disabled={submitting}
                />
              </FieldShell>
            </div>

            {/* Installer: Shop vs DIY */}
            <fieldset>
              <legend className="cc-label">Installer</legend>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <label
                  className={`flex cursor-pointer items-center gap-3 rounded-xl border px-3 py-2.5 transition has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-sky-600 has-[:focus-visible]:ring-offset-2 ${
                    !form.isDiy
                      ? 'border-sky-600 bg-sky-50/70 ring-2 ring-sky-600/20'
                      : 'border-slate-200 bg-white hover:border-slate-300'
                  }`}
                >
                  <input
                    type="radio"
                    name="mod-performed-by"
                    value="shop"
                    checked={!form.isDiy}
                    onChange={() => handleInstallerChange(false)}
                    disabled={submitting}
                    className="sr-only"
                  />
                  <span
                    aria-hidden="true"
                    className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${
                      !form.isDiy ? 'bg-sky-700 text-white' : 'bg-slate-100 text-slate-500'
                    }`}
                  >
                    <Wrench className="h-4 w-4" />
                  </span>
                  <span className="min-w-0">
                    <span className="block text-sm font-semibold text-slate-900">Shop / Mechanic</span>
                    <span className="block text-xs text-slate-500">Installed by a shop or specialist</span>
                  </span>
                </label>

                <label
                  className={`flex cursor-pointer items-center gap-3 rounded-xl border px-3 py-2.5 transition has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-sky-600 has-[:focus-visible]:ring-offset-2 ${
                    form.isDiy
                      ? 'border-emerald-600 bg-emerald-50/70 ring-2 ring-emerald-600/20'
                      : 'border-slate-200 bg-white hover:border-slate-300'
                  }`}
                >
                  <input
                    type="radio"
                    name="mod-performed-by"
                    value="diy"
                    checked={form.isDiy}
                    onChange={() => handleInstallerChange(true)}
                    disabled={submitting}
                    className="sr-only"
                  />
                  <span
                    aria-hidden="true"
                    className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${
                      form.isDiy ? 'bg-emerald-700 text-white' : 'bg-slate-100 text-slate-500'
                    }`}
                  >
                    <Hammer className="h-4 w-4" />
                  </span>
                  <span className="min-w-0">
                    <span className="block text-sm font-semibold text-slate-900">DIY</span>
                    <span className="block text-xs text-slate-500">You installed it yourself</span>
                  </span>
                </label>
              </div>
            </fieldset>

            {!form.isDiy ? (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <FieldShell id="mod-field-shopId" label="Saved Shop" optional>
                  <select
                    id="mod-field-shopId"
                    className="cc-input"
                    value={form.shopId ?? ''}
                    onChange={(event) => handleSavedShopChange(event.target.value)}
                    disabled={submitting}
                  >
                    <option value="">Custom / Unlisted Shop</option>
                    {form.shopId && !shops.some((shop) => shop.id === form.shopId) ? (
                      <option value={form.shopId}>
                        {form.shopName.trim() || 'Saved shop'}
                      </option>
                    ) : null}
                    {sortedShops.map((shop) => (
                      <option key={shop.id} value={shop.id}>
                        {shop.isFavorite ? `★ ${shop.name}` : shop.name}
                      </option>
                    ))}
                  </select>
                </FieldShell>

                <FieldShell
                  id={fieldId('shopName')}
                  label="Shop Name"
                  error={errors.shopName}
                  optional
                >
                  <input
                    id={fieldId('shopName')}
                    type="text"
                    className="cc-input"
                    placeholder="e.g. Roadstar Detailing"
                    maxLength={200}
                    value={form.shopName}
                    onChange={(event) => handleShopNameChange(event.target.value)}
                    aria-invalid={errors.shopName ? true : undefined}
                    aria-describedby={
                      errors.shopName ? `${fieldId('shopName')}-error` : undefined
                    }
                    disabled={submitting}
                    autoComplete="off"
                  />
                </FieldShell>

                {shops.length === 0 ? (
                  <p className="cc-hint flex items-start gap-1.5 sm:col-span-2">
                    <Store className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
                    <span>
                      No saved shops yet. Type the shop name here, or add shops from the Shops page to
                      link your mods to them.
                    </span>
                  </p>
                ) : null}
              </div>
            ) : null}

            <FieldShell id={fieldId('notes')} label="Notes" error={errors.notes} optional>
              <textarea
                id={fieldId('notes')}
                rows={3}
                className="cc-input min-h-[84px] resize-y"
                placeholder="Part numbers, installer notes, tuning details, or warranty terms."
                maxLength={4000}
                value={form.notes}
                onChange={(event) => updateField('notes', event.target.value)}
                aria-invalid={errors.notes ? true : undefined}
                aria-describedby={errors.notes ? `${fieldId('notes')}-error` : undefined}
                disabled={submitting}
              />
            </FieldShell>

            {/* Receipts / invoices */}
            <section aria-labelledby="mod-receipts-heading" className="space-y-3">
              <h3
                id="mod-receipts-heading"
                className="text-xs font-semibold tracking-wide text-slate-500 uppercase"
              >
                Receipts / Invoices
              </h3>
              <div>
                <label htmlFor="mod-receipt-files" className="cc-label text-xs">
                  Attach Receipt / Invoice Files{' '}
                  <span className="font-normal text-slate-400">(optional)</span>
                </label>
                <input
                  id="mod-receipt-files"
                  type="file"
                  multiple
                  accept="image/*,application/pdf"
                  onChange={handleFilesSelected}
                  disabled={submitting}
                  aria-describedby="mod-receipt-files-hint"
                  className="block w-full cursor-pointer rounded-lg border border-dashed border-slate-300 bg-slate-50/60 px-3 py-2 text-sm text-slate-600 file:mr-3 file:cursor-pointer file:rounded-lg file:border-0 file:bg-sky-50 file:px-3 file:py-2 file:text-sm file:font-semibold file:text-sky-800 hover:file:bg-sky-100 disabled:cursor-not-allowed disabled:opacity-60"
                />
                <p id="mod-receipt-files-hint" className="cc-hint">
                  Images (JPEG, PNG, WebP, GIF, HEIC) or PDF · up to{' '}
                  {formatFileSize(MAX_ATTACHMENT_SIZE_BYTES)} each · max {MAX_NEW_ATTACHMENTS} new files.
                </p>
                {attachmentError ? (
                  <p role="alert" className="cc-error">
                    <CircleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span className="min-w-0">{attachmentError}</span>
                  </p>
                ) : null}
              </div>

              {existingAttachments.length > 0 || newFiles.length > 0 ? (
                <ul className="space-y-1.5">
                  {existingAttachments.map((attachment) => {
                    const removed = removedAttachmentIds.includes(attachment.id);
                    return (
                      <li
                        key={attachment.id}
                        className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-sm ${
                          removed ? 'border-rose-200 bg-rose-50/70' : 'border-slate-200 bg-white'
                        }`}
                      >
                        <span className="flex min-w-0 flex-1 items-center gap-2">
                          <Paperclip className="h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
                          <span
                            className={`truncate font-medium ${
                              removed ? 'text-slate-400 line-through' : 'text-slate-800'
                            }`}
                          >
                            {attachment.fileName}
                          </span>
                          <span className="shrink-0 text-xs text-slate-500 tabular-nums">
                            {formatFileSize(attachment.size)}
                          </span>
                          {removed ? (
                            <span className="cc-chip shrink-0 border-rose-200 bg-white text-rose-700">
                              Will be removed
                            </span>
                          ) : null}
                        </span>
                        <button
                          type="button"
                          className="cc-btn cc-btn-ghost min-h-[36px] shrink-0 px-2 text-xs"
                          onClick={() => toggleRemoveExistingAttachment(attachment.id)}
                          disabled={submitting}
                          aria-label={
                            removed
                              ? `Keep ${attachment.fileName}`
                              : `Remove ${attachment.fileName}`
                          }
                        >
                          {removed ? 'Undo' : 'Remove'}
                        </button>
                      </li>
                    );
                  })}

                  {newFiles.map((file) => (
                    <li
                      key={file.key}
                      className="flex items-center justify-between gap-2 rounded-lg border border-sky-200 bg-sky-50/70 px-3 py-2 text-sm"
                    >
                      <span className="flex min-w-0 flex-1 items-center gap-2">
                        <Paperclip className="h-4 w-4 shrink-0 text-sky-600" aria-hidden="true" />
                        <span className="truncate font-medium text-slate-800">{file.fileName}</span>
                        <span className="shrink-0 text-xs text-slate-500 tabular-nums">
                          {formatFileSize(file.size)}
                        </span>
                        <span className="cc-chip shrink-0 border-sky-200 bg-white text-sky-700">
                          New
                        </span>
                      </span>
                      <button
                        type="button"
                        className="cc-btn cc-btn-ghost min-h-[36px] shrink-0 px-2 text-xs text-rose-700 hover:bg-rose-50 hover:text-rose-800"
                        onClick={() => removeNewFile(file.key)}
                        disabled={submitting}
                        aria-label={`Remove ${file.fileName}`}
                      >
                        Remove
                      </button>
                    </li>
                  ))}
                </ul>
              ) : null}
            </section>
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
              {submitting ? 'Saving…' : isEdit ? 'Save Changes' : 'Add Mod'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
