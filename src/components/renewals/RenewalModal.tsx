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
  CalendarClock,
  Check,
  CircleAlert,
  Info,
  Loader2,
  Paperclip,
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
import { getPhLtoRenewalSchedule } from '@/lib/domain/lto-helper';
import { getRepositories } from '@/lib/repositories';
import { isValidIsoDate } from '@/lib/validation/schemas';
import type {
  AppSettings,
  Attachment,
  Renewal,
  RenewalType,
  Vehicle,
} from '@/types/domain';

export type RenewalSaveMode = 'created' | 'updated';

interface RenewalModalProps {
  open: boolean;
  onClose: () => void;
  vehicles: Vehicle[];
  settings: AppSettings;
  /** When provided the modal edits this renewal; otherwise it creates a new one. */
  existing?: Renewal | null;
  /** Attachments already stored for the renewal being edited. */
  existingAttachments?: Attachment[];
  /** Preselected vehicle when creating a renewal. */
  defaultVehicleId?: string;
  onSaved?: (renewal: Renewal, mode: RenewalSaveMode, warning?: string) => void;
}

const RENEWAL_TYPE_OPTIONS: Array<{ value: RenewalType; label: string; titlePlaceholder: string }> = [
  { value: 'registration', label: 'Registration (LTO)', titlePlaceholder: 'e.g. LTO Registration' },
  { value: 'insurance_ctpl', label: 'CTPL Insurance', titlePlaceholder: 'e.g. CTPL Insurance' },
  {
    value: 'insurance_comprehensive',
    label: 'Comprehensive Insurance',
    titlePlaceholder: 'e.g. Comprehensive Insurance',
  },
  { value: 'emissions', label: 'Emissions Test', titlePlaceholder: 'e.g. Emissions Test' },
  { value: 'inspection', label: 'Inspection', titlePlaceholder: 'e.g. Annual Inspection' },
  { value: 'warranty', label: 'Warranty', titlePlaceholder: 'e.g. Manufacturer Warranty' },
  { value: 'other', label: 'Other', titlePlaceholder: 'e.g. Roadside Assistance' },
];

const MAX_NEW_ATTACHMENTS = 20;

interface NewFilePayload {
  key: string;
  fileName: string;
  mimeType: string;
  size: number;
  blob: Blob;
}

type RenewalErrorKey =
  | 'vehicleId'
  | 'type'
  | 'title'
  | 'provider'
  | 'policyOrRefNumber'
  | 'issueDate'
  | 'expiryDate'
  | 'cost'
  | 'warningDays'
  | 'notes';

type RenewalErrors = Partial<Record<RenewalErrorKey, string>>;

function fieldId(key: RenewalErrorKey): string {
  return `renewal-field-${key}`;
}

/** `YYYY-MM-DD` → `Mar 21, 2027` without any timezone drift. */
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

function findInitialVehicle(
  vehicles: Vehicle[],
  existing: Renewal | null | undefined,
  defaultVehicleId?: string,
): Vehicle | null {
  if (existing) return vehicles.find((vehicle) => vehicle.id === existing.vehicleId) ?? null;
  return vehicles.find((vehicle) => vehicle.id === defaultVehicleId) ?? vehicles[0] ?? null;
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
 * Create / Edit renewal modal.
 *
 * Includes the PH LTO plate-ending helper for registrations (with a one-click
 * "Use Suggested Expiry Date" action) and document scan attachments stored
 * through `repositories.attachments`.
 */
export function RenewalModal({
  open,
  onClose,
  vehicles,
  settings,
  existing = null,
  existingAttachments = [],
  defaultVehicleId,
  onSaved,
}: RenewalModalProps) {
  const isEdit = Boolean(existing);
  const panelRef = useRef<HTMLDivElement>(null);
  const submittingRef = useRef(false);
  const fileCounterRef = useRef(0);

  const today = useMemo(() => todayIsoDate(), []);

  const [vehicleId, setVehicleId] = useState<string>(
    () => findInitialVehicle(vehicles, existing, defaultVehicleId)?.id ?? '',
  );
  const [type, setType] = useState<RenewalType>(() => existing?.type ?? 'registration');
  const [title, setTitle] = useState<string>(() => existing?.title ?? '');
  const [provider, setProvider] = useState<string>(() => existing?.provider ?? '');
  const [policyOrRefNumber, setPolicyOrRefNumber] = useState<string>(
    () => existing?.policyOrRefNumber ?? '',
  );
  const [issueDate, setIssueDate] = useState<string>(() => existing?.issueDate ?? '');
  const [expiryDate, setExpiryDate] = useState<string>(() => existing?.expiryDate ?? '');
  const [cost, setCost] = useState<string>(() => (existing ? String(existing.cost) : ''));
  const [warningDays, setWarningDays] = useState<string>(() =>
    existing?.warningDays != null ? String(existing.warningDays) : '',
  );
  const [notes, setNotes] = useState<string>(() => existing?.notes ?? '');

  const [removedAttachmentIds, setRemovedAttachmentIds] = useState<string[]>([]);
  const [newFiles, setNewFiles] = useState<NewFilePayload[]>([]);
  const [attachmentError, setAttachmentError] = useState<string | null>(null);

  const [errors, setErrors] = useState<RenewalErrors>({});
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

  const selectedVehicle = vehicles.find((vehicle) => vehicle.id === vehicleId) ?? null;
  const plateNumber = selectedVehicle?.plateNumber?.trim() ?? '';

  // Pure, cheap string math — derived on every render so it always reflects the
  // selected vehicle's current plate number and type.
  const lto =
    type === 'registration' && plateNumber ? getPhLtoRenewalSchedule(plateNumber, today) : null;

  if (!open) return null;

  const selectedTypeOption = RENEWAL_TYPE_OPTIONS.find((option) => option.value === type);

  const clearError = (key: RenewalErrorKey) => {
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
        `You can attach up to ${MAX_NEW_ATTACHMENTS} new scans per renewal. ${accepted.length - room} ${
          accepted.length - room === 1 ? 'file was' : 'files were'
        } skipped.`,
      );
    }

    const toAdd: NewFilePayload[] = accepted.slice(0, room).map((payload) => {
      fileCounterRef.current += 1;
      return { ...payload, key: `renewal-file-${fileCounterRef.current}` };
    });

    if (toAdd.length > 0) setNewFiles((previous) => [...previous, ...toAdd]);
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

  const applySuggestedExpiry = () => {
    if (!lto?.nextSuggestedExpiryDate) return;
    setExpiryDate(lto.nextSuggestedExpiryDate);
    clearError('expiryDate');
  };

  const validate = (): RenewalErrors => {
    const next: RenewalErrors = {};

    if (!selectedVehicle) next.vehicleId = 'Choose a vehicle for this renewal.';

    const trimmedTitle = title.trim();
    if (!trimmedTitle) next.title = 'Give this renewal a title, like “LTO Registration”.';
    else if (trimmedTitle.length > 200) next.title = 'Keep the title to 200 characters or fewer.';

    if (provider.trim().length > 200) next.provider = 'Keep the provider to 200 characters or fewer.';
    if (policyOrRefNumber.trim().length > 100) {
      next.policyOrRefNumber = 'Keep the reference number to 100 characters or fewer.';
    }

    const issue = issueDate.trim();
    if (issue !== '' && !isValidIsoDate(issue)) {
      next.issueDate = 'Enter a valid issue date.';
    }

    const expiry = expiryDate.trim();
    if (!expiry || !isValidIsoDate(expiry)) {
      next.expiryDate = 'Choose the expiry date.';
    } else if (issue !== '' && isValidIsoDate(issue) && issue > expiry) {
      next.issueDate = 'Issue date can’t be after the expiry date.';
    }

    const costRaw = cost.trim();
    if (costRaw !== '') {
      const costValue = Number(costRaw);
      if (!Number.isFinite(costValue)) next.cost = 'Enter a valid amount.';
      else if (costValue < 0) next.cost = 'Cost cannot be negative.';
    }

    const warningRaw = warningDays.trim();
    if (warningRaw !== '') {
      const warningValue = Number(warningRaw);
      if (!Number.isFinite(warningValue)) next.warningDays = 'Enter a valid number.';
      else if (!Number.isInteger(warningValue)) next.warningDays = 'Use a whole number of days.';
      else if (warningValue < 0) next.warningDays = 'Warning days cannot be negative.';
      else if (warningValue > 3650) next.warningDays = 'Use 3,650 days or fewer.';
    }

    if (notes.trim().length > 2000) next.notes = 'Notes must be 2,000 characters or fewer.';

    return next;
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submittingRef.current) return;

    const nextErrors = validate();
    const firstErrorKey = Object.keys(nextErrors)[0] as RenewalErrorKey | undefined;
    if (firstErrorKey) {
      setErrors(nextErrors);
      setSubmitError(null);
      if (typeof document !== 'undefined') {
        document.getElementById(fieldId(firstErrorKey))?.focus();
      }
      return;
    }

    if (!selectedVehicle) return;

    const parsedCost = cost.trim() === '' ? 0 : Number(cost.trim());
    const parsedWarningDays = warningDays.trim() === '' ? null : Number(warningDays.trim());

    setErrors({});
    setSubmitError(null);
    setSubmitting(true);
    submittingRef.current = true;

    const payload = {
      type,
      title: title.trim(),
      provider: provider.trim(),
      policyOrRefNumber: policyOrRefNumber.trim(),
      issueDate: issueDate.trim() || null,
      expiryDate: expiryDate.trim(),
      cost: parsedCost,
      warningDays: parsedWarningDays,
      notes: notes.trim(),
    };

    try {
      const repos = getRepositories();
      let saved: Renewal;
      if (existing) {
        saved = await repos.renewals.update(existing.id, payload);
      } else {
        saved = await repos.renewals.create({ vehicleId: selectedVehicle.id, ...payload });
      }

      let warning: string | undefined;
      if (removedAttachmentIds.length > 0 || newFiles.length > 0) {
        try {
          for (const attachmentId of removedAttachmentIds) {
            await repos.attachments.delete(attachmentId);
          }
          for (const file of newFiles) {
            await repos.attachments.create({
              entityType: 'renewal',
              entityId: saved.id,
              vehicleId: saved.vehicleId,
              fileName: file.fileName,
              mimeType: file.mimeType,
              size: file.size,
              blob: file.blob,
            });
          }
        } catch (attachmentErr) {
          console.error('[RenewalModal] Document attachment update failed:', attachmentErr);
          warning = 'The renewal was saved, but some document scans could not be attached.';
        }
      }

      onSaved?.(saved, existing ? 'updated' : 'created', warning);
    } catch (err) {
      setSubmitError(getErrorMessage(err, 'Could not save this renewal. Please try again.'));
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  const suggestedApplied =
    Boolean(lto?.nextSuggestedExpiryDate) && expiryDate === lto?.nextSuggestedExpiryDate;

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
        aria-labelledby="renewal-modal-title"
        className="relative z-10 flex max-h-[92dvh] w-full max-w-2xl flex-col overflow-hidden rounded-t-3xl bg-white shadow-2xl outline-none sm:rounded-2xl"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-4 sm:px-6">
          <div className="min-w-0">
            <h2 id="renewal-modal-title" className="text-lg font-semibold tracking-tight text-slate-900">
              {isEdit ? 'Edit Renewal' : 'Add Renewal'}
            </h2>
            <p className="mt-0.5 text-sm text-slate-600">
              {isEdit
                ? 'Update dates, provider, cost, or attached document scans for this renewal.'
                : 'Track a registration, insurance policy, inspection, or warranty expiry date.'}
            </p>
          </div>
          <button
            type="button"
            className="cc-icon-btn -mt-1 -mr-2 shrink-0"
            aria-label="Close renewal form"
            onClick={handleClose}
            disabled={submitting}
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <form id="renewal-form" onSubmit={handleSubmit} noValidate className="flex min-h-0 flex-1 flex-col">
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
              <FieldShell
                id={fieldId('vehicleId')}
                label="Vehicle"
                error={errors.vehicleId}
                hint={isEdit ? 'The vehicle can’t be changed on an existing renewal.' : undefined}
              >
                <select
                  id={fieldId('vehicleId')}
                  className="cc-input"
                  value={vehicleId}
                  onChange={(event) => {
                    setVehicleId(event.target.value);
                    clearError('vehicleId');
                  }}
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
              </FieldShell>

              <FieldShell id={fieldId('type')} label="Renewal Type">
                <select
                  id={fieldId('type')}
                  className="cc-input"
                  value={type}
                  onChange={(event) => setType(event.target.value as RenewalType)}
                  disabled={submitting}
                >
                  {RENEWAL_TYPE_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </FieldShell>
            </div>

            {/* PH LTO plate-ending helper for registrations */}
            {type === 'registration' && selectedVehicle ? (
              <div aria-live="polite">
                {plateNumber === '' ? (
                  <p className="flex items-start gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs leading-5 text-slate-600">
                    <CalendarClock className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
                    <span>
                      Add a plate number to {selectedVehicle.name} in Garage to see its PH LTO renewal
                      month and week window here.
                    </span>
                  </p>
                ) : lto?.valid && lto.renewalMonthName ? (
                  <div className="rounded-xl border border-sky-200 bg-sky-50 px-3.5 py-3 text-xs leading-5 text-sky-900">
                    <div className="flex items-start gap-2">
                      <CalendarClock className="mt-0.5 h-4 w-4 shrink-0 text-sky-700" aria-hidden="true" />
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-semibold">
                          PH LTO renewal window
                          <span className="ml-1.5 font-mono text-[11px] font-semibold tracking-wide text-sky-800">
                            {lto.normalizedPlate}
                          </span>
                        </p>
                        {lto.summary ? <p className="mt-0.5 text-slate-700">{lto.summary}</p> : null}
                        <div className="mt-2 flex flex-wrap items-center gap-1.5">
                          <span className="cc-chip border-sky-200 bg-white text-sky-800">
                            Month: {lto.renewalMonthName}
                          </span>
                          {lto.weekNumber ? (
                            <span className="cc-chip border-sky-200 bg-white text-sky-800">
                              Week {lto.weekNumber}
                              {lto.dayRangeLabel ? `: days ${lto.dayRangeLabel}` : ''}
                            </span>
                          ) : null}
                          {lto.nextSuggestedExpiryDate ? (
                            <span className="cc-chip border-sky-200 bg-white text-sky-800 tabular-nums">
                              Suggested deadline: {formatDateLabel(lto.nextSuggestedExpiryDate)}
                            </span>
                          ) : null}
                        </div>
                        {lto.nextSuggestedExpiryDate ? (
                          <div className="mt-2.5 flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              className="cc-btn cc-btn-secondary min-h-[36px] border-sky-300 bg-white px-3 text-xs text-sky-800 hover:border-sky-400 hover:bg-sky-100"
                              onClick={applySuggestedExpiry}
                              disabled={submitting}
                            >
                              {suggestedApplied ? (
                                <Check className="h-4 w-4 text-emerald-600" aria-hidden="true" />
                              ) : (
                                <CalendarClock className="h-4 w-4" aria-hidden="true" />
                              )}
                              Use Suggested Expiry Date
                            </button>
                            {suggestedApplied ? (
                              <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700">
                                <Check className="h-3.5 w-3.5" aria-hidden="true" />
                                Applied to expiry date
                              </span>
                            ) : null}
                          </div>
                        ) : null}
                        <p className="mt-2 text-[11px] leading-4 text-sky-800/80">
                          Scheduling helper only, based on the plate’s last two digits — always confirm
                          with LTO.
                        </p>
                      </div>
                    </div>
                  </div>
                ) : (
                  <p className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs leading-5 text-amber-900">
                    <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>
                      No digit ending found in “{plateNumber}”. Use the standard format like “ABC 1234”
                      (update it in Garage) to preview the LTO renewal month.
                    </span>
                  </p>
                )}
              </div>
            ) : null}

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <FieldShell
                id={fieldId('title')}
                label="Title"
                error={errors.title}
                className="sm:col-span-2"
              >
                <input
                  id={fieldId('title')}
                  type="text"
                  className="cc-input"
                  placeholder={selectedTypeOption?.titlePlaceholder ?? 'e.g. Renewal'}
                  maxLength={200}
                  value={title}
                  onChange={(event) => {
                    setTitle(event.target.value);
                    clearError('title');
                  }}
                  aria-invalid={errors.title ? true : undefined}
                  aria-describedby={errors.title ? `${fieldId('title')}-error` : undefined}
                  disabled={submitting}
                  autoComplete="off"
                />
              </FieldShell>

              <FieldShell id={fieldId('provider')} label="Provider" error={errors.provider} optional>
                <input
                  id={fieldId('provider')}
                  type="text"
                  className="cc-input"
                  placeholder="e.g. LTO, Prudential Guarantee, AXA"
                  maxLength={200}
                  value={provider}
                  onChange={(event) => {
                    setProvider(event.target.value);
                    clearError('provider');
                  }}
                  aria-invalid={errors.provider ? true : undefined}
                  aria-describedby={errors.provider ? `${fieldId('provider')}-error` : undefined}
                  disabled={submitting}
                  autoComplete="off"
                />
              </FieldShell>

              <FieldShell
                id={fieldId('policyOrRefNumber')}
                label="Policy / Reference #"
                error={errors.policyOrRefNumber}
                optional
              >
                <input
                  id={fieldId('policyOrRefNumber')}
                  type="text"
                  className="cc-input font-mono"
                  placeholder="e.g. PG-2026-001234"
                  maxLength={100}
                  value={policyOrRefNumber}
                  onChange={(event) => {
                    setPolicyOrRefNumber(event.target.value);
                    clearError('policyOrRefNumber');
                  }}
                  aria-invalid={errors.policyOrRefNumber ? true : undefined}
                  aria-describedby={
                    errors.policyOrRefNumber ? `${fieldId('policyOrRefNumber')}-error` : undefined
                  }
                  disabled={submitting}
                  autoComplete="off"
                />
              </FieldShell>

              <FieldShell id={fieldId('issueDate')} label="Issue Date" error={errors.issueDate} optional>
                <input
                  id={fieldId('issueDate')}
                  type="date"
                  className="cc-input tabular-nums"
                  value={issueDate}
                  onChange={(event) => {
                    setIssueDate(event.target.value);
                    clearError('issueDate');
                  }}
                  aria-invalid={errors.issueDate ? true : undefined}
                  aria-describedby={errors.issueDate ? `${fieldId('issueDate')}-error` : undefined}
                  disabled={submitting}
                />
              </FieldShell>

              <FieldShell id={fieldId('expiryDate')} label="Expiry Date" error={errors.expiryDate}>
                <input
                  id={fieldId('expiryDate')}
                  type="date"
                  className="cc-input tabular-nums"
                  value={expiryDate}
                  onChange={(event) => {
                    setExpiryDate(event.target.value);
                    clearError('expiryDate');
                    clearError('issueDate');
                  }}
                  aria-invalid={errors.expiryDate ? true : undefined}
                  aria-describedby={
                    errors.expiryDate ? `${fieldId('expiryDate')}-error` : `${fieldId('expiryDate')}-hint`
                  }
                  disabled={submitting}
                />
                {errors.expiryDate ? null : (
                  <p id={`${fieldId('expiryDate')}-hint`} className="cc-hint">
                    Reminders count down to this date and switch to Overdue once it passes.
                  </p>
                )}
              </FieldShell>

              <FieldShell id={fieldId('cost')} label="Cost" error={errors.cost} optional>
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
                    value={cost}
                    onChange={(event) => {
                      setCost(event.target.value);
                      clearError('cost');
                    }}
                    aria-invalid={errors.cost ? true : undefined}
                    aria-describedby={errors.cost ? `${fieldId('cost')}-error` : `${fieldId('cost')}-hint`}
                    disabled={submitting}
                  />
                </div>
                {errors.cost ? null : (
                  <p id={`${fieldId('cost')}-hint`} className="cc-hint">
                    Premium, fees, or estimated renewal cost. Leave blank if not yet known.
                  </p>
                )}
              </FieldShell>

              <FieldShell
                id={fieldId('warningDays')}
                label="Custom Warning Days"
                error={errors.warningDays}
                optional
                hint={`Leave blank to use the default of ${settings.defaultRenewalWarningDays} ${
                  settings.defaultRenewalWarningDays === 1 ? 'day' : 'days'
                } from Settings.`}
              >
                <input
                  id={fieldId('warningDays')}
                  type="number"
                  inputMode="numeric"
                  step={1}
                  min={0}
                  className="cc-input tabular-nums"
                  placeholder={`Default: ${settings.defaultRenewalWarningDays}`}
                  value={warningDays}
                  onChange={(event) => {
                    setWarningDays(event.target.value);
                    clearError('warningDays');
                  }}
                  aria-invalid={errors.warningDays ? true : undefined}
                  aria-describedby={
                    errors.warningDays
                      ? `${fieldId('warningDays')}-error`
                      : `${fieldId('warningDays')}-hint`
                  }
                  disabled={submitting}
                />
              </FieldShell>

              <FieldShell
                id={fieldId('notes')}
                label="Notes"
                error={errors.notes}
                optional
                className="sm:col-span-2"
              >
                <textarea
                  id={fieldId('notes')}
                  rows={3}
                  className="cc-input min-h-[84px] resize-y"
                  placeholder="Agent contact, branch, requirements, or anything worth remembering."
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
              </FieldShell>
            </div>

            {/* Document scans */}
            <section aria-labelledby="renewal-documents-heading" className="space-y-3">
              <h3
                id="renewal-documents-heading"
                className="text-xs font-semibold tracking-wide text-slate-500 uppercase"
              >
                Document Scans
              </h3>
              <div>
                <label htmlFor="renewal-document-files" className="cc-label">
                  Attach Scans or Photos{' '}
                  <span className="font-normal text-slate-400">(optional)</span>
                </label>
                <input
                  id="renewal-document-files"
                  type="file"
                  multiple
                  accept="image/*,application/pdf"
                  onChange={handleFilesSelected}
                  disabled={submitting}
                  aria-describedby="renewal-document-files-hint"
                  className="block w-full cursor-pointer rounded-lg border border-dashed border-slate-300 bg-slate-50/60 px-3 py-2 text-sm text-slate-600 file:mr-3 file:cursor-pointer file:rounded-lg file:border-0 file:bg-sky-50 file:px-3 file:py-2 file:text-sm file:font-semibold file:text-sky-800 hover:file:bg-sky-100 disabled:cursor-not-allowed disabled:opacity-60"
                />
                <p id="renewal-document-files-hint" className="cc-hint">
                  Images (JPEG, PNG, WebP, GIF, HEIC) or PDF · up to{' '}
                  {formatFileSize(MAX_ATTACHMENT_SIZE_BYTES)} each · max {MAX_NEW_ATTACHMENTS} new scans.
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
                            removed ? `Keep ${attachment.fileName}` : `Remove ${attachment.fileName}`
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
              ) : (
                <p className="flex items-start gap-2 rounded-xl border border-dashed border-slate-300 bg-slate-50 px-3.5 py-2.5 text-xs leading-5 text-slate-600">
                  <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
                  <span>
                    Attach a photo or PDF of the OR/CR, insurance policy, or inspection certificate so
                    it’s always one tap away when you need it.
                  </span>
                </p>
              )}
            </section>
          </div>

          {/* Footer */}
          <div className="flex flex-col-reverse gap-2 border-t border-slate-200 bg-slate-50 px-5 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
            <p className="text-xs text-slate-500 tabular-nums">
              {cost.trim() !== '' && Number.isFinite(Number(cost))
                ? `Cost: ${formatCurrency(Number(cost), settings)}`
                : selectedVehicle
                  ? `${selectedVehicle.name}${selectedVehicle.plateNumber ? ` · ${selectedVehicle.plateNumber}` : ''}${
                      selectedVehicle.currentOdometer != null
                        ? ` · ${formatDistance(selectedVehicle.currentOdometer, selectedVehicle.distanceUnit)}`
                        : ''
                    }`
                  : ''}
            </p>
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center">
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
                {submitting ? 'Saving…' : isEdit ? 'Save Changes' : 'Add Renewal'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
