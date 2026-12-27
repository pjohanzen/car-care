'use client';

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
} from 'react';
import {
  CalendarClock,
  CheckCircle2,
  CircleAlert,
  Database,
  Download,
  FileText,
  Info,
  Loader2,
  ShieldCheck,
  TriangleAlert,
  Upload,
} from 'lucide-react';
import { getErrorMessage, useCarCareData } from '@/hooks/useCarCareData';
import {
  exportBackupToJsonString,
  exportFuelLogsToCsv,
  exportRenewalsToCsv,
  exportServiceLogsToCsv,
  parseAndValidateBackupJson,
  triggerBrowserDownload,
} from '@/lib/domain/exporters';
import { todayIsoDate } from '@/lib/domain/formatters';
import { buildUpcomingEvents, generateIcsCalendar } from '@/lib/domain/ics-generator';
import { getRepositories } from '@/lib/repositories';
import type { CarCareBackup, Vehicle } from '@/types/domain';

interface BackupExportCardProps {
  /** Optional hook so the Settings page can reset its own transient feedback after a restore. */
  onRestored?: () => void | Promise<void>;
}

interface BackupFeedback {
  kind: 'success' | 'error' | 'info';
  message: string;
}

type CsvKind = 'service' | 'fuel' | 'renewals';

function FeedbackBanner({ feedback }: { feedback: BackupFeedback }) {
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
      <p className="min-w-0 break-words">{feedback.message}</p>
    </div>
  );
}

function formatDateTimeLabel(isoTimestamp: string): string {
  const date = new Date(isoTimestamp);
  if (Number.isNaN(date.getTime())) return isoTimestamp;
  return date.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function vehiclesToMap(vehicles: Vehicle[]): Record<string, Vehicle> {
  const map: Record<string, Vehicle> = {};
  for (const vehicle of vehicles) map[vehicle.id] = vehicle;
  return map;
}

// ---------------------------------------------------------------------------
// Restore confirmation dialog
// ---------------------------------------------------------------------------

interface RestoreConfirmDialogProps {
  backup: CarCareBackup;
  importing: boolean;
  error: string | null;
  onCancel: () => void;
  onConfirm: () => void;
}

function RestoreConfirmDialog({
  backup,
  importing,
  error,
  onCancel,
  onConfirm,
}: RestoreConfirmDialogProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const busyRef = useRef(importing);

  useEffect(() => {
    busyRef.current = importing;
  }, [importing]);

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

  const counts: Array<{ label: string; value: number }> = [
    { label: 'Vehicles', value: backup.data.vehicles.length },
    { label: 'Maintenance items', value: backup.data.maintenanceItems.length },
    { label: 'Service logs', value: backup.data.serviceLogs.length },
    { label: 'Fuel logs', value: backup.data.fuelLogs.length },
    { label: 'Renewals', value: backup.data.renewals.length },
    { label: 'Attachments', value: backup.data.attachments.length },
  ];
  if (backup.schemaVersion === 2) {
    counts.push(
      { label: 'Parts', value: backup.data.partsInventory.length },
      { label: 'Shops', value: backup.data.shops.length },
      { label: 'Mods', value: backup.data.vehicleMods.length },
    );
  }
  const totalAttachmentsBytes = backup.data.attachments.reduce(
    (sum, attachment) => sum + (Number.isFinite(attachment.size) ? attachment.size : 0),
    0,
  );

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
        aria-labelledby="restore-backup-title"
        aria-describedby="restore-backup-desc"
        className="relative z-10 flex max-h-[92dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-3xl bg-white shadow-2xl outline-none sm:rounded-2xl"
      >
        <div className="flex-1 overflow-y-auto p-5 sm:p-6">
          <div className="flex items-start gap-3">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-amber-50 text-amber-700">
              <TriangleAlert className="h-5 w-5" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <h2 id="restore-backup-title" className="text-lg font-semibold tracking-tight text-slate-900">
                Restore this backup?
              </h2>
              <p id="restore-backup-desc" className="mt-1 text-sm leading-6 text-slate-600">
                Restoring <span className="font-semibold text-slate-800">replaces everything</span>{' '}
                currently stored on this device — vehicles, schedules, service visits, fuel logs,
                renewals, attachments, and preferences — with the backup’s contents. This cannot be
                undone.
              </p>
            </div>
          </div>

          <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50/80 p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-semibold tracking-wide text-slate-500 uppercase">
                Backup preview
              </p>
              <p className="text-xs text-slate-500 tabular-nums">
                Exported {formatDateTimeLabel(backup.exportedAt)}
              </p>
            </div>
            <dl className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
              {counts.map((entry) => (
                <div
                  key={entry.label}
                  className="rounded-lg border border-slate-200 bg-white px-3 py-2"
                >
                  <dt className="text-[11px] font-medium text-slate-500">{entry.label}</dt>
                  <dd className="mt-0.5 text-lg font-bold text-slate-900 tabular-nums">{entry.value}</dd>
                </div>
              ))}
            </dl>
            <p className="mt-2.5 text-[11px] leading-4 text-slate-500 tabular-nums">
              Schema v{backup.schemaVersion} · {backup.data.vehicleSpecs.length} glovebox spec sheets ·{' '}
              {backup.data.serviceLogItems.length} service line items ·{' '}
              {totalAttachmentsBytes > 0
                ? `${Math.round((totalAttachmentsBytes / (1024 * 1024)) * 10) / 10} MB of attachments`
                : 'no attachment data'}
            </p>
            {backup.schemaVersion === 1 ? (
              <p className="mt-1.5 text-[11px] leading-4 text-slate-500">
                Phase 1 backup (Schema v1) — imports cleanly with empty Parts, Shops, and Mods.
              </p>
            ) : null}
          </div>

          {error ? (
            <div
              role="alert"
              className="mt-4 flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-sm text-rose-800"
            >
              <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <p className="min-w-0 leading-6">{error}</p>
            </div>
          ) : null}
        </div>

        <div className="flex flex-col-reverse gap-2 border-t border-slate-200 bg-slate-50 px-5 py-4 sm:flex-row sm:items-center sm:justify-end sm:px-6">
          <button
            type="button"
            className="cc-btn cc-btn-secondary"
            onClick={onCancel}
            disabled={importing}
            autoFocus
          >
            Cancel
          </button>
          <button
            type="button"
            className="cc-btn cc-btn-danger"
            onClick={onConfirm}
            disabled={importing}
          >
            {importing ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <Upload className="h-4 w-4" aria-hidden="true" />
            )}
            {importing ? 'Restoring…' : 'Replace My Data & Restore'}
          </button>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Backup, export & restore card
// ---------------------------------------------------------------------------

/**
 * Backup, export, and validated restore tools for the Settings page.
 *
 *  - Full JSON backup download (`dataManagement.exportBackup`)
 *  - Validated JSON restore with a preview + confirmation dialog before any
 *    data is touched (`parseAndValidateBackupJson` → `importBackup`)
 *  - RFC 5545 `.ics` calendar export of upcoming reminders
 *  - CSV reports for service history, fuel logs, and renewals
 */
export function BackupExportCard({ onRestored }: BackupExportCardProps) {
  const { vehicles, maintenanceItems, serviceLogs, fuelLogs, renewals, refresh } = useCarCareData();

  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<BackupFeedback | null>(null);
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const [pendingRestore, setPendingRestore] = useState<CarCareBackup | null>(null);
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const busy = busyAction !== null || importing;

  const handleExportBackup = async () => {
    if (busy) return;
    setBusyAction('backup-export');
    setFeedback(null);
    setRestoreError(null);
    try {
      const repos = getRepositories();
      const backup = await repos.dataManagement.exportBackup();
      const json = exportBackupToJsonString(backup);
      const fileName = `car-care-backup-${todayIsoDate()}.json`;
      triggerBrowserDownload(json, fileName, 'application/json;charset=utf-8');
      const { data } = backup;
      setFeedback({
        kind: 'success',
        message: `Backup downloaded as ${fileName} — ${data.vehicles.length} vehicles, ${data.maintenanceItems.length} maintenance items, ${data.serviceLogs.length} service logs, ${data.fuelLogs.length} fuel logs, ${data.renewals.length} renewals, and ${data.attachments.length} attachments. Keep the file somewhere safe.`,
      });
    } catch (err) {
      setFeedback({
        kind: 'error',
        message: getErrorMessage(err, 'Could not export your backup. Please try again.'),
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleRestoreFileSelected = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    setBusyAction('restore-read');
    setFeedback(null);
    setRestoreError(null);
    try {
      const jsonText = await file.text();
      const result = parseAndValidateBackupJson(jsonText);
      if (!result.ok) {
        setPendingRestore(null);
        setRestoreError(result.error);
        return;
      }
      setPendingRestore(result.backup);
    } catch (err) {
      setPendingRestore(null);
      setRestoreError(
        `Could not read “${file.name}”: ${getErrorMessage(err, 'the file could not be read')}`,
      );
    } finally {
      setBusyAction(null);
    }
  };

  const closeRestoreDialog = useCallback(() => {
    if (importing) return;
    setPendingRestore(null);
    setImportError(null);
  }, [importing]);

  const handleConfirmImport = useCallback(async () => {
    if (!pendingRestore || importing) return;
    const backup = pendingRestore;
    setImporting(true);
    setImportError(null);
    try {
      await getRepositories().dataManagement.importBackup(backup);
      await refresh();
      await onRestored?.();
      setPendingRestore(null);
      const { data } = backup;
      setFeedback({
        kind: 'success',
        message: `Backup restored — ${data.vehicles.length} vehicles, ${data.maintenanceItems.length} maintenance items, ${data.serviceLogs.length} service logs, ${data.fuelLogs.length} fuel logs, ${data.renewals.length} renewals, and ${data.attachments.length} attachments are now on this device.`,
      });
    } catch (err) {
      setImportError(
        getErrorMessage(err, 'Could not restore this backup. Your existing data was left untouched.'),
      );
    } finally {
      setImporting(false);
    }
  }, [pendingRestore, importing, refresh, onRestored]);

  const handleExportIcs = async () => {
    if (busy) return;
    setBusyAction('ics');
    setFeedback(null);
    setRestoreError(null);
    try {
      const repos = getRepositories();
      const [activeVehicles, items, allRenewals, appSettings] = await Promise.all([
        repos.vehicles.list(),
        repos.maintenance.listAll(),
        repos.renewals.listAll(),
        repos.settings.get(),
      ]);
      const events = buildUpcomingEvents({
        vehicles: activeVehicles,
        maintenanceItems: items,
        renewals: allRenewals,
        settings: appSettings,
        asOfDateIso: todayIsoDate(),
      });
      if (events.length === 0) {
        setFeedback({
          kind: 'info',
          message:
            'Nothing upcoming to add to your calendar yet. Add a maintenance baseline or a renewal expiry first, then export again.',
        });
        return;
      }
      const ics = generateIcsCalendar(events, 'Car Care Reminders');
      const fileName = `car-care-reminders-${todayIsoDate()}.ics`;
      triggerBrowserDownload(ics, fileName, 'text/calendar;charset=utf-8');
      setFeedback({
        kind: 'success',
        message: `Exported ${events.length} upcoming reminder${events.length === 1 ? '' : 's'} to ${fileName}. Import it into Google Calendar, Apple Calendar, or Outlook.`,
      });
    } catch (err) {
      setFeedback({
        kind: 'error',
        message: getErrorMessage(err, 'Could not build your calendar file. Please try again.'),
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleExportCsv = async (kind: CsvKind) => {
    if (busy) return;
    setBusyAction(`csv-${kind}`);
    setFeedback(null);
    setRestoreError(null);
    try {
      const repos = getRepositories();
      const today = todayIsoDate();

      if (kind === 'service') {
        const [allVehicles, details] = await Promise.all([
          repos.vehicles.list({ includeArchived: true }),
          repos.serviceLogs.listAllWithDetails(),
        ]);
        if (details.length === 0) {
          setFeedback({ kind: 'info', message: 'No service visits to export yet.' });
          return;
        }
        const csv = exportServiceLogsToCsv(details, vehiclesToMap(allVehicles));
        const fileName = `car-care-service-history-${today}.csv`;
        triggerBrowserDownload(csv, fileName, 'text/csv;charset=utf-8');
        setFeedback({
          kind: 'success',
          message: `Exported ${details.length} service visit${details.length === 1 ? '' : 's'} to ${fileName}.`,
        });
        return;
      }

      if (kind === 'fuel') {
        const [allVehicles, logs] = await Promise.all([
          repos.vehicles.list({ includeArchived: true }),
          repos.fuelLogs.listAll(),
        ]);
        if (logs.length === 0) {
          setFeedback({ kind: 'info', message: 'No fuel fill-ups to export yet.' });
          return;
        }
        const csv = exportFuelLogsToCsv(logs, vehiclesToMap(allVehicles));
        const fileName = `car-care-fuel-log-${today}.csv`;
        triggerBrowserDownload(csv, fileName, 'text/csv;charset=utf-8');
        setFeedback({
          kind: 'success',
          message: `Exported ${logs.length} fill-up${logs.length === 1 ? '' : 's'} to ${fileName}.`,
        });
        return;
      }

      const [allVehicles, allRenewals] = await Promise.all([
        repos.vehicles.list({ includeArchived: true }),
        repos.renewals.listAll(),
      ]);
      if (allRenewals.length === 0) {
        setFeedback({ kind: 'info', message: 'No renewals to export yet.' });
        return;
      }
      const csv = exportRenewalsToCsv(allRenewals, vehiclesToMap(allVehicles));
      const fileName = `car-care-renewals-${today}.csv`;
      triggerBrowserDownload(csv, fileName, 'text/csv;charset=utf-8');
      setFeedback({
        kind: 'success',
        message: `Exported ${allRenewals.length} renewal${allRenewals.length === 1 ? '' : 's'} to ${fileName}.`,
      });
    } catch (err) {
      setFeedback({
        kind: 'error',
        message: getErrorMessage(err, 'Could not export that report. Please try again.'),
      });
    } finally {
      setBusyAction(null);
    }
  };

  const csvButtons: Array<{ kind: CsvKind; label: string; loadingLabel: string }> = [
    { kind: 'service', label: 'Service History CSV', loadingLabel: 'Exporting…' },
    { kind: 'fuel', label: 'Fuel Log CSV', loadingLabel: 'Exporting…' },
    { kind: 'renewals', label: 'Renewals CSV', loadingLabel: 'Exporting…' },
  ];

  return (
    <section aria-labelledby="backup-export-heading" className="cc-card overflow-hidden">
      <div className="flex items-start gap-3 border-b border-slate-100 px-4 py-4 sm:px-5">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700 ring-1 ring-emerald-100">
          <Database className="h-5 w-5" aria-hidden="true" />
        </span>
        <div className="min-w-0">
          <h2 id="backup-export-heading" className="text-base font-semibold tracking-tight text-slate-900">
            Backup, Export &amp; Restore
          </h2>
          <p className="text-xs leading-5 text-slate-500">
            Portable JSON backups, CSV reports, and calendar reminders — generated on this device.
          </p>
        </div>
      </div>

      <div className="space-y-5 px-4 py-5 sm:px-5">
        {feedback ? <FeedbackBanner feedback={feedback} /> : null}

        {/* Full backup */}
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0">
            <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <Download className="h-4 w-4 text-sky-700" aria-hidden="true" />
              Export Full Backup (JSON)
            </h3>
            <p className="mt-1 max-w-xl text-sm leading-6 text-slate-600">
              Downloads one portable file with every vehicle, glovebox spec sheet, maintenance item,
              service visit, fuel log, renewal, receipt attachment, and your preferences.
            </p>
            <p className="mt-1.5 flex items-start gap-1.5 text-xs leading-5 text-slate-500">
              <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="tabular-nums">
                On this device right now: {vehicles.length} {vehicles.length === 1 ? 'vehicle' : 'vehicles'} ·{' '}
                {maintenanceItems.length} maintenance items · {serviceLogs.length} service visits ·{' '}
                {fuelLogs.length} fill-ups · {renewals.length} renewals
              </span>
            </p>
          </div>
          <button
            type="button"
            onClick={() => void handleExportBackup()}
            disabled={busy}
            className="cc-btn cc-btn-primary w-full shrink-0 sm:w-auto"
          >
            {busyAction === 'backup-export' ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <Download className="h-4 w-4" aria-hidden="true" />
            )}
            {busyAction === 'backup-export' ? 'Preparing Backup…' : 'Export Full Backup (JSON)'}
          </button>
        </div>

        <hr className="border-slate-100" />

        {/* Restore backup */}
        <div>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="min-w-0">
              <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                <Upload className="h-4 w-4 text-sky-700" aria-hidden="true" />
                Restore From Backup (JSON)
              </h3>
              <p className="mt-1 max-w-xl text-sm leading-6 text-slate-600">
                Load a Car Care backup file. The file is strictly validated first and you’ll see a
                preview with a confirmation step — nothing changes on this device unless the backup is
                valid and you confirm.
              </p>
            </div>
            <input
              ref={fileInputRef}
              id="backup-restore-file"
              type="file"
              accept=".json,application/json"
              onChange={(event) => void handleRestoreFileSelected(event)}
              disabled={busy}
              tabIndex={-1}
              aria-label="Choose backup JSON file"
              className="sr-only"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={busy}
              className="cc-btn cc-btn-secondary w-full shrink-0 sm:w-auto"
            >
              {busyAction === 'restore-read' ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Upload className="h-4 w-4" aria-hidden="true" />
              )}
              {busyAction === 'restore-read' ? 'Reading File…' : 'Restore From Backup'}
            </button>
          </div>
          {restoreError ? (
            <div
              role="alert"
              className="mt-3 flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-3 text-sm text-rose-800"
            >
              <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <div className="min-w-0">
                <p className="font-semibold">Backup not restored — nothing was changed.</p>
                <p className="mt-0.5 text-xs leading-5 break-words">{restoreError}</p>
              </div>
            </div>
          ) : null}
        </div>

        <hr className="border-slate-100" />

        {/* Calendar export */}
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0">
            <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <CalendarClock className="h-4 w-4 text-sky-700" aria-hidden="true" />
              Export Upcoming Reminders (.ics)
            </h3>
            <p className="mt-1 max-w-xl text-sm leading-6 text-slate-600">
              Generates an RFC 5545 calendar file with all-day reminders for due maintenance and renewal
              expiries across your active vehicles, each with a 7-day early alert.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void handleExportIcs()}
            disabled={busy}
            className="cc-btn cc-btn-secondary w-full shrink-0 sm:w-auto"
          >
            {busyAction === 'ics' ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <CalendarClock className="h-4 w-4" aria-hidden="true" />
            )}
            {busyAction === 'ics' ? 'Building Calendar…' : 'Export Upcoming Reminders (.ics)'}
          </button>
        </div>

        <hr className="border-slate-100" />

        {/* CSV reports */}
        <div>
          <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            <FileText className="h-4 w-4 text-sky-700" aria-hidden="true" />
            Export CSV Reports
          </h3>
          <p className="mt-1 max-w-xl text-sm leading-6 text-slate-600">
            Spreadsheet-ready CSV files for every record on this device. Service history includes line
            items and totals; fuel logs include computed full-tank efficiency.
          </p>
          <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:flex-wrap">
            {csvButtons.map((button) => {
              const active = busyAction === `csv-${button.kind}`;
              return (
                <button
                  key={button.kind}
                  type="button"
                  onClick={() => void handleExportCsv(button.kind)}
                  disabled={busy}
                  className="cc-btn cc-btn-secondary w-full sm:w-auto"
                >
                  {active ? (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <Download className="h-4 w-4" aria-hidden="true" />
                  )}
                  {active ? button.loadingLabel : button.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex items-start gap-2 rounded-xl border border-slate-200 bg-slate-50/80 px-4 py-3 text-xs leading-5 text-slate-600">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
          <p>
            Every file is built locally in your browser — nothing is uploaded. Store backups somewhere
            safe; anyone with the file can read the data inside it, including attached receipts.
          </p>
        </div>
      </div>

      {pendingRestore ? (
        <RestoreConfirmDialog
          backup={pendingRestore}
          importing={importing}
          error={importError}
          onCancel={closeRestoreDialog}
          onConfirm={() => void handleConfirmImport()}
        />
      ) : null}
    </section>
  );
}
