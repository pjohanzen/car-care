'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import Link from 'next/link';
import {
  ArrowRight,
  CheckCircle2,
  CircleAlert,
  Database,
  Download,
  Info,
  Loader2,
  Save,
  ShieldAlert,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  TriangleAlert,
  Wallet,
} from 'lucide-react';
import { AppShell, PageHeader } from '@/components/layout/AppShell';
import { ErrorNotice, LoadingRegion, Skeleton } from '@/components/ui/EmptyState';
import { getErrorMessage, useCarCareData } from '@/hooks/useCarCareData';
import { formatCurrency } from '@/lib/domain/formatters';
import { getRepositories } from '@/lib/repositories';
import type { AppSettings, DistanceUnit } from '@/types/domain';

interface SettingsFeedback {
  kind: 'success' | 'error' | 'info';
  message: string;
}

const CURRENCY_PRESETS = [
  { code: 'PHP', symbol: '₱', label: 'Philippine Peso' },
  { code: 'USD', symbol: '$', label: 'US Dollar' },
  { code: 'EUR', symbol: '€', label: 'Euro' },
  { code: 'GBP', symbol: '£', label: 'British Pound' },
  { code: 'JPY', symbol: '¥', label: 'Japanese Yen' },
  { code: 'SGD', symbol: 'S$', label: 'Singapore Dollar' },
  { code: 'AUD', symbol: 'A$', label: 'Australian Dollar' },
] as const;

const DISTANCE_UNIT_OPTIONS: Array<{ value: DistanceUnit; label: string; hint: string }> = [
  { value: 'km', label: 'Kilometers (km)', hint: 'Odometer measured in km' },
  { value: 'mi', label: 'Miles (mi)', hint: 'Odometer measured in miles' },
  { value: 'hrs', label: 'Engine Hours (hrs)', hint: 'For equipment & generators' },
];

// ---------------------------------------------------------------------------
// Small presentational helpers
// ---------------------------------------------------------------------------

function FeedbackBanner({ feedback }: { feedback: SettingsFeedback }) {
  const toneClass =
    feedback.kind === 'success'
      ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
      : feedback.kind === 'error'
        ? 'border-rose-200 bg-rose-50 text-rose-800'
        : 'border-sky-200 bg-sky-50 text-sky-900';
  const Icon = feedback.kind === 'success' ? CheckCircle2 : feedback.kind === 'error' ? CircleAlert : Info;

  return (
    <div
      role={feedback.kind === 'error' ? 'alert' : 'status'}
      className={`flex items-start gap-2 rounded-xl border px-4 py-3 text-sm leading-6 ${toneClass}`}
    >
      <Icon className="mt-1 h-4 w-4 shrink-0" aria-hidden="true" />
      <p className="min-w-0">{feedback.message}</p>
    </div>
  );
}

interface SettingFieldProps {
  id: string;
  label: string;
  error?: string;
  hint?: string;
  children: ReactNode;
}

function SettingField({ id, label, error, hint, children }: SettingFieldProps) {
  return (
    <div>
      <label htmlFor={id} className="cc-label">
        {label}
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

// ---------------------------------------------------------------------------
// Preferences card
// ---------------------------------------------------------------------------

interface PreferencesFormState {
  currencyCode: string;
  currencySymbol: string;
  defaultDistanceUnit: DistanceUnit;
  defaultWarningDistance: string;
  defaultWarningDays: string;
  defaultRenewalWarningDays: string;
  useOdometerProjection: boolean;
}

type PreferenceErrorKey =
  | 'currencyCode'
  | 'currencySymbol'
  | 'defaultWarningDistance'
  | 'defaultWarningDays'
  | 'defaultRenewalWarningDays';

type PreferenceErrors = Partial<Record<PreferenceErrorKey, string>>;

function toFormState(settings: AppSettings): PreferencesFormState {
  return {
    currencyCode: settings.currencyCode,
    currencySymbol: settings.currencySymbol,
    defaultDistanceUnit: settings.defaultDistanceUnit,
    defaultWarningDistance: String(settings.defaultWarningDistance),
    defaultWarningDays: String(settings.defaultWarningDays),
    defaultRenewalWarningDays: String(settings.defaultRenewalWarningDays),
    useOdometerProjection: settings.useOdometerProjection,
  };
}

function parseWholeNumber(raw: string, min: number, max: number): number | null {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const value = Number(trimmed);
  if (!Number.isInteger(value) || value < min || value > max) return null;
  return value;
}

interface PreferencesCardProps {
  settings: AppSettings;
  feedback: SettingsFeedback | null;
  onFeedback: (feedback: SettingsFeedback | null) => void;
}

function PreferencesCard({ settings, feedback, onFeedback }: PreferencesCardProps) {
  const [form, setForm] = useState<PreferencesFormState>(() => toFormState(settings));
  const [errors, setErrors] = useState<PreferenceErrors>({});
  const [saving, setSaving] = useState(false);

  const clearError = (key: PreferenceErrorKey) => {
    setErrors((previous) => {
      if (!previous[key]) return previous;
      const next = { ...previous };
      delete next[key];
      return next;
    });
  };

  const setField = <K extends keyof PreferencesFormState,>(key: K, value: PreferencesFormState[K]) => {
    setForm((previous) => ({ ...previous, [key]: value }));
    if (key in errors) clearError(key as PreferenceErrorKey);
    if (feedback) onFeedback(null);
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (saving) return;

    const currencyCode = form.currencyCode.trim();
    const currencySymbol = form.currencySymbol.trim();
    const warningDistance = parseWholeNumber(form.defaultWarningDistance, 0, 100000);
    const warningDays = parseWholeNumber(form.defaultWarningDays, 0, 365);
    const renewalWarningDays = parseWholeNumber(form.defaultRenewalWarningDays, 0, 365);

    const nextErrors: PreferenceErrors = {};
    if (!currencyCode) nextErrors.currencyCode = 'Currency code is required.';
    else if (currencyCode.length > 10) nextErrors.currencyCode = 'Use 10 characters or fewer.';

    if (!currencySymbol) nextErrors.currencySymbol = 'Currency symbol is required.';
    else if (currencySymbol.length > 8) nextErrors.currencySymbol = 'Use 8 characters or fewer.';

    if (warningDistance === null) {
      nextErrors.defaultWarningDistance = 'Enter a whole number from 0 to 100,000.';
    }
    if (warningDays === null) {
      nextErrors.defaultWarningDays = 'Enter a whole number from 0 to 365.';
    }
    if (renewalWarningDays === null) {
      nextErrors.defaultRenewalWarningDays = 'Enter a whole number from 0 to 365.';
    }

    const firstErrorKey = Object.keys(nextErrors)[0] as PreferenceErrorKey | undefined;
    if (
      firstErrorKey ||
      warningDistance === null ||
      warningDays === null ||
      renewalWarningDays === null
    ) {
      setErrors(nextErrors);
      onFeedback({ kind: 'error', message: 'Please fix the highlighted fields before saving.' });
      if (firstErrorKey && typeof document !== 'undefined') {
        document.getElementById(`setting-${firstErrorKey}`)?.focus();
      }
      return;
    }

    setErrors({});
    setSaving(true);
    try {
      await getRepositories().settings.update({
        currencyCode,
        currencySymbol,
        defaultDistanceUnit: form.defaultDistanceUnit,
        defaultWarningDistance: warningDistance,
        defaultWarningDays: warningDays,
        defaultRenewalWarningDays: renewalWarningDays,
        useOdometerProjection: form.useOdometerProjection,
      });
      onFeedback({
        kind: 'success',
        message: 'Preferences saved. New vehicles and reminder thresholds will use these values.',
      });
    } catch (err) {
      onFeedback({
        kind: 'error',
        message: getErrorMessage(err, 'Could not save your preferences. Please try again.'),
      });
    } finally {
      setSaving(false);
    }
  };

  const previewCode = form.currencyCode.trim() || 'PHP';
  const previewSymbol = form.currencySymbol.trim() || '₱';
  const distanceSuffix = form.defaultDistanceUnit === 'hrs' ? 'hrs' : form.defaultDistanceUnit;

  return (
    <section aria-labelledby="preferences-heading" className="cc-card overflow-hidden">
      <div className="flex items-start gap-3 border-b border-slate-100 px-4 py-4 sm:px-5">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-sky-50 text-sky-700 ring-1 ring-sky-100">
          <SlidersHorizontal className="h-5 w-5" aria-hidden="true" />
        </span>
        <div className="min-w-0">
          <h2 id="preferences-heading" className="text-base font-semibold tracking-tight text-slate-900">
            Preferences
          </h2>
          <p className="text-xs leading-5 text-slate-500">
            Currency, distance units, and how early reminders should warn you.
          </p>
        </div>
      </div>

      <form onSubmit={handleSubmit} noValidate className="space-y-6 px-4 py-5 sm:px-5">
        {feedback ? <FeedbackBanner feedback={feedback} /> : null}

        {/* Currency */}
        <fieldset>
          <legend className="cc-label">Currency</legend>
          <div className="flex flex-wrap gap-2" role="group" aria-label="Currency presets">
            {CURRENCY_PRESETS.map((preset) => {
              const selected =
                form.currencyCode.trim().toUpperCase() === preset.code &&
                form.currencySymbol.trim() === preset.symbol;
              return (
                <button
                  key={preset.code}
                  type="button"
                  aria-pressed={selected}
                  title={preset.label}
                  onClick={() => {
                    setForm((previous) => ({
                      ...previous,
                      currencyCode: preset.code,
                      currencySymbol: preset.symbol,
                    }));
                    clearError('currencyCode');
                    clearError('currencySymbol');
                    if (feedback) onFeedback(null);
                  }}
                  disabled={saving}
                  className={`inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-xl border px-3 text-sm font-semibold transition disabled:cursor-not-allowed disabled:opacity-60 ${
                    selected
                      ? 'border-sky-600 bg-sky-50 text-sky-800 ring-2 ring-sky-600/20'
                      : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50'
                  }`}
                >
                  <span>{preset.code}</span>
                  <span className="tabular-nums">{preset.symbol}</span>
                </button>
              );
            })}
          </div>
          <p className="cc-hint">Pick a quick preset, or enter any custom code and symbol below.</p>

          <div className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-2">
            <SettingField id="setting-currencyCode" label="Currency Code" error={errors.currencyCode}>
              <input
                id="setting-currencyCode"
                type="text"
                className="cc-input uppercase"
                placeholder="e.g. PHP"
                maxLength={10}
                value={form.currencyCode}
                onChange={(event) => setField('currencyCode', event.target.value)}
                aria-invalid={errors.currencyCode ? true : undefined}
                aria-describedby={errors.currencyCode ? 'setting-currencyCode-error' : undefined}
                disabled={saving}
                autoComplete="off"
              />
            </SettingField>
            <SettingField id="setting-currencySymbol" label="Currency Symbol" error={errors.currencySymbol}>
              <input
                id="setting-currencySymbol"
                type="text"
                className="cc-input"
                placeholder="e.g. ₱"
                maxLength={8}
                value={form.currencySymbol}
                onChange={(event) => setField('currencySymbol', event.target.value)}
                aria-invalid={errors.currencySymbol ? true : undefined}
                aria-describedby={errors.currencySymbol ? 'setting-currencySymbol-error' : undefined}
                disabled={saving}
                autoComplete="off"
              />
            </SettingField>
          </div>

          <p className="mt-3 flex items-center gap-2 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600">
            <Wallet className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
            <span>
              Preview:{' '}
              <span className="font-semibold text-slate-900 tabular-nums">
                {formatCurrency(1250, { currencyCode: previewCode, currencySymbol: previewSymbol })}
              </span>
            </span>
          </p>
        </fieldset>

        {/* Distance unit */}
        <fieldset>
          <legend className="cc-label">Default Distance Unit</legend>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            {DISTANCE_UNIT_OPTIONS.map((option) => {
              const checked = form.defaultDistanceUnit === option.value;
              return (
                <label
                  key={option.value}
                  className={`flex cursor-pointer items-center gap-3 rounded-xl border px-3 py-2.5 transition has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-sky-600 has-[:focus-visible]:ring-offset-2 ${
                    checked
                      ? 'border-sky-600 bg-sky-50/70 ring-2 ring-sky-600/20'
                      : 'border-slate-200 bg-white hover:border-slate-300'
                  }`}
                >
                  <input
                    type="radio"
                    name="defaultDistanceUnit"
                    value={option.value}
                    checked={checked}
                    onChange={() => setField('defaultDistanceUnit', option.value)}
                    disabled={saving}
                    className="sr-only"
                  />
                  <span
                    aria-hidden="true"
                    className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${
                      checked ? 'border-sky-700 bg-sky-700' : 'border-slate-300 bg-white'
                    }`}
                  >
                    {checked ? <span className="h-1.5 w-1.5 rounded-full bg-white" /> : null}
                  </span>
                  <span className="min-w-0">
                    <span className="block text-sm font-medium text-slate-900">{option.label}</span>
                    <span className="block text-xs text-slate-500">{option.hint}</span>
                  </span>
                </label>
              );
            })}
          </div>
          <p className="cc-hint">
            Used as the starting unit for new vehicles. Each existing vehicle keeps its own unit.
          </p>
        </fieldset>

        {/* Warning thresholds */}
        <fieldset>
          <legend className="cc-label">Warning Thresholds</legend>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <SettingField
              id="setting-defaultWarningDistance"
              label="Maintenance Warning Distance"
              error={errors.defaultWarningDistance}
              hint={`Flag distance-based items as Due Soon within this many ${distanceSuffix}.`}
            >
              <input
                id="setting-defaultWarningDistance"
                type="number"
                inputMode="numeric"
                step={1}
                min={0}
                className="cc-input tabular-nums"
                value={form.defaultWarningDistance}
                onChange={(event) => setField('defaultWarningDistance', event.target.value)}
                aria-invalid={errors.defaultWarningDistance ? true : undefined}
                aria-describedby={
                  errors.defaultWarningDistance
                    ? 'setting-defaultWarningDistance-error'
                    : 'setting-defaultWarningDistance-hint'
                }
                disabled={saving}
              />
            </SettingField>

            <SettingField
              id="setting-defaultWarningDays"
              label="Maintenance Warning Days"
              error={errors.defaultWarningDays}
              hint="Flag time-based maintenance items as Due Soon within this many days."
            >
              <input
                id="setting-defaultWarningDays"
                type="number"
                inputMode="numeric"
                step={1}
                min={0}
                className="cc-input tabular-nums"
                value={form.defaultWarningDays}
                onChange={(event) => setField('defaultWarningDays', event.target.value)}
                aria-invalid={errors.defaultWarningDays ? true : undefined}
                aria-describedby={
                  errors.defaultWarningDays
                    ? 'setting-defaultWarningDays-error'
                    : 'setting-defaultWarningDays-hint'
                }
                disabled={saving}
              />
            </SettingField>

            <SettingField
              id="setting-defaultRenewalWarningDays"
              label="Renewal Warning Days"
              error={errors.defaultRenewalWarningDays}
              hint="Flag renewals as Due Soon within this many days of expiry."
            >
              <input
                id="setting-defaultRenewalWarningDays"
                type="number"
                inputMode="numeric"
                step={1}
                min={0}
                className="cc-input tabular-nums"
                value={form.defaultRenewalWarningDays}
                onChange={(event) => setField('defaultRenewalWarningDays', event.target.value)}
                aria-invalid={errors.defaultRenewalWarningDays ? true : undefined}
                aria-describedby={
                  errors.defaultRenewalWarningDays
                    ? 'setting-defaultRenewalWarningDays-error'
                    : 'setting-defaultRenewalWarningDays-hint'
                }
                disabled={saving}
              />
            </SettingField>
          </div>
        </fieldset>

        {/* Odometer projection toggle */}
        <label
          htmlFor="setting-useOdometerProjection"
          className="flex cursor-pointer items-start justify-between gap-4 rounded-xl border border-slate-200 bg-slate-50/80 p-4"
        >
          <span className="min-w-0">
            <span className="block text-sm font-semibold text-slate-900">
              Enable Odometer Projection from Estimated Daily Usage
            </span>
            <span className="mt-1 block text-xs leading-5 text-slate-600">
              When on, vehicles with an estimated daily usage project their odometer forward from the last
              reading date, so distance-based reminders can warn you before you hit the next service.
            </span>
          </span>
          <span className="relative mt-0.5 inline-flex shrink-0 items-center">
            <input
              id="setting-useOdometerProjection"
              type="checkbox"
              role="switch"
              checked={form.useOdometerProjection}
              onChange={(event) => setField('useOdometerProjection', event.target.checked)}
              disabled={saving}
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

        <div className="flex justify-end border-t border-slate-100 pt-4">
          <button type="submit" className="cc-btn cc-btn-primary w-full sm:w-auto" disabled={saving}>
            {saving ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <Save className="h-4 w-4" aria-hidden="true" />
            )}
            {saving ? 'Saving…' : 'Save Preferences'}
          </button>
        </div>
      </form>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Clear-all-data confirmation dialog
// ---------------------------------------------------------------------------

interface ClearDataDialogProps {
  vehicleCount: number;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

function ClearDataDialog({ vehicleCount, busy, onCancel, onConfirm }: ClearDataDialogProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const busyRef = useRef(busy);

  useEffect(() => {
    busyRef.current = busy;
  }, [busy]);

  useEffect(() => {
    const previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    panelRef.current?.focus();

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busyRef.current) {
        event.preventDefault();
        onCancel();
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
  }, [onCancel]);

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4">
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-slate-900/50 backdrop-blur-sm"
        onClick={() => {
          if (!busyRef.current) onCancel();
        }}
      />
      <div
        ref={panelRef}
        tabIndex={-1}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="clear-data-title"
        aria-describedby="clear-data-desc"
        className="relative z-10 w-full max-w-md rounded-t-3xl bg-white p-5 shadow-2xl outline-none sm:rounded-2xl sm:p-6"
      >
        <div className="flex items-start gap-3">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-rose-50 text-rose-600">
            <TriangleAlert className="h-5 w-5" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <h2 id="clear-data-title" className="text-lg font-semibold tracking-tight text-slate-900">
              Clear all data?
            </h2>
            <p id="clear-data-desc" className="mt-1 text-sm leading-6 text-slate-600">
              This permanently deletes every vehicle{vehicleCount > 0 ? ` (${vehicleCount} on this device)` : ''},
              glovebox spec sheet, maintenance item, service visit, fuel log, renewal, and attachment stored
              on this device. Your preferences are reset to defaults. This cannot be undone.
            </p>
          </div>
        </div>

        <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button type="button" className="cc-btn cc-btn-secondary" onClick={onCancel} disabled={busy} autoFocus>
            Cancel
          </button>
          <button type="button" className="cc-btn cc-btn-danger" onClick={onConfirm} disabled={busy}>
            {busy ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <Trash2 className="h-4 w-4" aria-hidden="true" />
            )}
            {busy ? 'Clearing…' : 'Yes, Permanently Clear All Data'}
          </button>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Demo & data management card
// ---------------------------------------------------------------------------

interface DataManagementCardProps {
  vehicleCount: number;
  onRefresh: () => Promise<void>;
  onDataCleared: () => void;
}

function DataManagementCard({ vehicleCount, onRefresh, onDataCleared }: DataManagementCardProps) {
  const [seeding, setSeeding] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [feedback, setFeedback] = useState<SettingsFeedback | null>(null);

  const busy = seeding || clearing;
  const closeDialog = useCallback(() => setConfirmOpen(false), []);

  const handleSeed = async () => {
    if (busy) return;
    setSeeding(true);
    setFeedback(null);
    try {
      const repos = getRepositories();
      const before = await repos.vehicles.list({ includeArchived: true });
      await repos.dataManagement.seedSampleGarage();
      await onRefresh();
      const after = await repos.vehicles.list({ includeArchived: true });

      if (before.length > 0) {
        setFeedback({
          kind: 'info',
          message:
            'Your garage already has vehicles, so the sample garage was not loaded. Sample data only seeds an empty garage — nothing you saved was touched.',
        });
      } else if (after.length > 0) {
        setFeedback({
          kind: 'success',
          message: `Sample garage loaded — ${after.length} demo ${after.length === 1 ? 'vehicle' : 'vehicles'} with a starter schedule, service history, fuel logs, and renewals. Open Overview to explore it.`,
        });
      } else {
        setFeedback({ kind: 'info', message: 'No sample data was added to your garage.' });
      }
    } catch (err) {
      setFeedback({
        kind: 'error',
        message: getErrorMessage(err, 'Could not load the sample garage. Please try again.'),
      });
    } finally {
      setSeeding(false);
    }
  };

  const handleConfirmClear = async () => {
    setClearing(true);
    try {
      await getRepositories().dataManagement.clearAllData();
      await onRefresh();
      onDataCleared();
      setConfirmOpen(false);
      setFeedback({
        kind: 'success',
        message: 'All data cleared. Car Care has been reset to a fresh start, and preferences are back to defaults.',
      });
    } catch (err) {
      setConfirmOpen(false);
      setFeedback({
        kind: 'error',
        message: getErrorMessage(err, 'Could not clear all data. Please try again.'),
      });
    } finally {
      setClearing(false);
    }
  };

  return (
    <section aria-labelledby="data-management-heading" className="cc-card overflow-hidden">
      <div className="flex items-start gap-3 border-b border-slate-100 px-4 py-4 sm:px-5">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-slate-100 text-slate-700 ring-1 ring-slate-200">
          <Database className="h-5 w-5" aria-hidden="true" />
        </span>
        <div className="min-w-0">
          <h2 id="data-management-heading" className="text-base font-semibold tracking-tight text-slate-900">
            Demo &amp; Data Management
          </h2>
          <p className="text-xs leading-5 text-slate-500">
            Everything lives in this browser on this device. Nothing is uploaded anywhere.
          </p>
        </div>
      </div>

      <div className="space-y-5 px-4 py-5 sm:px-5">
        {feedback ? <FeedbackBanner feedback={feedback} /> : null}

        {/* Load sample garage */}
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0">
            <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <Sparkles className="h-4 w-4 text-sky-700" aria-hidden="true" />
              Load Sample Garage
            </h3>
            <p className="mt-1 max-w-xl text-sm leading-6 text-slate-600">
              Adds a realistic demo vehicle with a starter schedule, service history, fuel logs, and
              renewals so you can explore Car Care. It only seeds an empty garage — your own data is never
              overwritten.
            </p>
            {vehicleCount > 0 ? (
              <p className="mt-1.5 flex items-start gap-1.5 text-xs leading-5 text-slate-500">
                <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>
                  Your garage currently has {vehicleCount} {vehicleCount === 1 ? 'vehicle' : 'vehicles'}, so
                  there is nothing to seed. Clear all data first if you want to start from the sample.
                </span>
              </p>
            ) : null}
          </div>
          <button
            type="button"
            onClick={() => void handleSeed()}
            disabled={busy}
            className="cc-btn cc-btn-secondary w-full shrink-0 sm:w-auto"
          >
            {seeding ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <Sparkles className="h-4 w-4" aria-hidden="true" />
            )}
            {seeding ? 'Loading Sample…' : 'Load Sample Garage'}
          </button>
        </div>

        <hr className="border-slate-100" />

        {/* Clear all data */}
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0">
            <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <ShieldAlert className="h-4 w-4 text-rose-600" aria-hidden="true" />
              Clear All Data
            </h3>
            <p className="mt-1 max-w-xl text-sm leading-6 text-slate-600">
              Permanently deletes every vehicle and all related records stored on this device, and resets
              your preferences to defaults. You’ll be asked to confirm first.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setFeedback(null);
              setConfirmOpen(true);
            }}
            disabled={busy}
            className="cc-btn cc-btn-danger-outline w-full shrink-0 sm:w-auto"
          >
            <Trash2 className="h-4 w-4" aria-hidden="true" />
            Clear All Data
          </button>
        </div>

        <hr className="border-slate-100" />

        {/* What's coming next */}
        <div className="flex items-start gap-2.5 rounded-xl border border-slate-200 bg-slate-50/80 px-4 py-3 text-xs leading-5 text-slate-600">
          <Download className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
          <p>
            <span className="font-semibold text-slate-800">Backup &amp; export tools arrive in Cycle 2:</span>{' '}
            portable JSON backups, CSV exports for service and fuel records, and .ics calendar reminders for
            renewals. Nothing to configure today.
          </p>
        </div>
      </div>

      {confirmOpen ? (
        <ClearDataDialog
          vehicleCount={vehicleCount}
          busy={clearing}
          onCancel={closeDialog}
          onConfirm={() => void handleConfirmClear()}
        />
      ) : null}
    </section>
  );
}

function SettingsSkeleton() {
  return (
    <LoadingRegion className="max-w-3xl space-y-6">
      <Skeleton className="h-[34rem]" />
      <Skeleton className="h-72" />
    </LoadingRegion>
  );
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

export default function SettingsPage() {
  const { vehicles, archivedVehicles, settings, isLoading, error, refresh } = useCarCareData();
  const [prefFeedback, setPrefFeedback] = useState<SettingsFeedback | null>(null);
  const totalVehicles = vehicles.length + archivedVehicles.length;

  return (
    <AppShell>
      <PageHeader
        title="Settings"
        description="Currency, units, reminder thresholds, and the data stored on this device."
      />

      {isLoading ? (
        <SettingsSkeleton />
      ) : error ? (
        <ErrorNotice message={error} onRetry={() => void refresh()} />
      ) : (
        <div className="max-w-3xl space-y-6">
          <PreferencesCard
            key={settings.updatedAt}
            settings={settings}
            feedback={prefFeedback}
            onFeedback={setPrefFeedback}
          />

          <DataManagementCard
            vehicleCount={totalVehicles}
            onRefresh={refresh}
            onDataCleared={() => setPrefFeedback(null)}
          />

          <div className="flex flex-col gap-2 rounded-2xl border border-sky-200 bg-sky-50/70 px-4 py-4 text-sm leading-6 text-sky-900 sm:flex-row sm:items-center sm:justify-between sm:px-5">
            <p className="flex items-start gap-2">
              <Info className="mt-1 h-4 w-4 shrink-0 text-sky-700" aria-hidden="true" />
              <span>
                <span className="font-semibold">Fresh-start tip:</span> Car Care starts empty on purpose.
                Add your own vehicle from the Garage, or load the sample garage above to try things out.
              </span>
            </p>
            <Link href="/garage" className="cc-btn cc-btn-primary w-full shrink-0 sm:w-auto">
              Open Garage
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          </div>
        </div>
      )}
    </AppShell>
  );
}
