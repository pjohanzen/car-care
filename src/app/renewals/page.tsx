'use client';

import {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  CalendarClock,
  CarFront,
  CheckCircle2,
  CircleAlert,
  ClipboardCheck,
  Download,
  FileText,
  Leaf,
  Loader2,
  Paperclip,
  Pencil,
  Plus,
  Search,
  Settings,
  Shield,
  ShieldCheck,
  Trash2,
  type LucideIcon,
} from 'lucide-react';
import { AppShell, PageHeader } from '@/components/layout/AppShell';
import { RenewalModal, type RenewalSaveMode } from '@/components/renewals/RenewalModal';
import { ReceiptViewerModal } from '@/components/service/ReceiptViewerModal';
import { EmptyState, ErrorNotice, LoadingRegion, Skeleton } from '@/components/ui/EmptyState';
import { Badge, StatusBadge, type BadgeTone } from '@/components/ui/StatusBadge';
import { getErrorMessage, useCarCareData } from '@/hooks/useCarCareData';
import { formatFileSize } from '@/lib/domain/attachments';
import {
  exportRenewalsToCsv,
  triggerBrowserDownload,
} from '@/lib/domain/exporters';
import { formatCurrency, todayIsoDate } from '@/lib/domain/formatters';
import { generateIcsCalendar, buildUpcomingEvents } from '@/lib/domain/ics-generator';
import { evaluateRenewals } from '@/lib/domain/reminder-engine';
import { getRepositories, subscribeDataChanged } from '@/lib/repositories';
import type {
  AppSettings,
  Attachment,
  ReminderStatus,
  Renewal,
  RenewalEvaluation,
  RenewalType,
  Vehicle,
} from '@/types/domain';

const PAGE_DESCRIPTION =
  'Registration, insurance, inspection, and warranty expiry dates in one place.';

const RENEWAL_TYPE_META: Record<
  RenewalType,
  { label: string; tone: BadgeTone; icon: LucideIcon; iconClass: string }
> = {
  registration: {
    label: 'Registration',
    tone: 'sky',
    icon: CalendarClock,
    iconClass: 'bg-sky-50 text-sky-700 ring-sky-100',
  },
  insurance_ctpl: {
    label: 'CTPL Insurance',
    tone: 'violet',
    icon: ShieldCheck,
    iconClass: 'bg-violet-50 text-violet-700 ring-violet-100',
  },
  insurance_comprehensive: {
    label: 'Comprehensive Insurance',
    tone: 'violet',
    icon: ShieldCheck,
    iconClass: 'bg-violet-50 text-violet-700 ring-violet-100',
  },
  emissions: {
    label: 'Emissions',
    tone: 'emerald',
    icon: Leaf,
    iconClass: 'bg-emerald-50 text-emerald-700 ring-emerald-100',
  },
  inspection: {
    label: 'Inspection',
    tone: 'amber',
    icon: ClipboardCheck,
    iconClass: 'bg-amber-50 text-amber-700 ring-amber-100',
  },
  warranty: {
    label: 'Warranty',
    tone: 'slate',
    icon: Shield,
    iconClass: 'bg-slate-100 text-slate-700 ring-slate-200',
  },
  other: {
    label: 'Other',
    tone: 'slate',
    icon: FileText,
    iconClass: 'bg-slate-100 text-slate-700 ring-slate-200',
  },
};

type StatusFilter = 'all' | ReminderStatus;

/** `YYYY-MM-DD` → `Mar 21, 2027` without timezone drift. */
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

function pluralizeDays(days: number): string {
  const absolute = Math.abs(days);
  return `${absolute} ${absolute === 1 ? 'day' : 'days'}`;
}

function describeCountdown(remainingDays: number): string {
  if (remainingDays < 0) return `Expired ${pluralizeDays(remainingDays)} ago`;
  if (remainingDays === 0) return 'Expires today';
  return `Expires in ${pluralizeDays(remainingDays)}`;
}

function countdownTone(status: ReminderStatus): string {
  if (status === 'OVERDUE') return 'text-rose-700';
  if (status === 'DUE_SOON') return 'text-amber-700';
  return 'text-emerald-700';
}

function slugify(value: string): string {
  const slug = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || 'vehicle';
}

// ---------------------------------------------------------------------------
// Status filter pill
// ---------------------------------------------------------------------------

function StatusPill({
  active,
  label,
  count,
  onClick,
  tone,
}: {
  active: boolean;
  label: string;
  count: number;
  onClick: () => void;
  tone: 'all' | ReminderStatus;
}) {
  const activeClass =
    tone === 'OVERDUE'
      ? 'border-rose-300 bg-rose-50 text-rose-800'
      : tone === 'DUE_SOON'
        ? 'border-amber-300 bg-amber-50 text-amber-800'
        : tone === 'OK'
          ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
          : 'border-sky-600 bg-sky-50 text-sky-800';
  const dotClass =
    tone === 'OVERDUE'
      ? 'bg-rose-500'
      : tone === 'DUE_SOON'
        ? 'bg-amber-500'
        : tone === 'OK'
          ? 'bg-emerald-500'
          : 'bg-sky-500';

  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={`inline-flex min-h-[40px] cursor-pointer items-center gap-1.5 rounded-full border px-3 text-xs font-semibold transition ${
        active
          ? activeClass
          : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:bg-slate-50'
      }`}
    >
      <span className={`h-2 w-2 shrink-0 rounded-full ${dotClass}`} aria-hidden="true" />
      {label}
      <span
        className={`rounded-full px-1.5 py-0.5 text-[11px] font-semibold tabular-nums ${
          active ? 'bg-white/80' : 'bg-slate-100 text-slate-600'
        }`}
      >
        {count}
      </span>
    </button>
  );
}

// ---------------------------------------------------------------------------
// Renewal card
// ---------------------------------------------------------------------------

interface RenewalCardProps {
  evaluation: RenewalEvaluation;
  vehicle: Vehicle | null;
  attachments: Attachment[];
  settings: AppSettings;
  showVehicleBadge: boolean;
  onEdit: (renewal: Renewal) => void;
  onViewAttachment: (attachment: Attachment) => void;
  notify: (message: string) => void;
}

function RenewalCard({
  evaluation,
  vehicle,
  attachments,
  settings,
  showVehicleBadge,
  onEdit,
  onViewAttachment,
  notify,
}: RenewalCardProps) {
  const { renewal, status, remainingDays } = evaluation;
  const meta = RENEWAL_TYPE_META[renewal.type] ?? RENEWAL_TYPE_META.other;
  const TypeIcon = meta.icon;

  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const handleConfirmDelete = async () => {
    if (deleting) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      await getRepositories().renewals.delete(renewal.id);
      notify(`“${renewal.title}” deleted from renewals.`);
    } catch (err) {
      setDeleteError(getErrorMessage(err, 'Could not delete this renewal. Please try again.'));
      setDeleting(false);
    }
  };

  return (
    <article className="cc-card overflow-hidden print:break-inside-avoid">
      <div className="flex flex-wrap items-start justify-between gap-3 px-4 py-4 sm:px-5">
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <span
            className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ring-1 ${meta.iconClass}`}
          >
            <TypeIcon className="h-5 w-5" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <h3 className="text-sm font-semibold tracking-tight text-slate-900 sm:text-base">
                {renewal.title}
              </h3>
              <StatusBadge status={status} />
              <Badge tone={meta.tone} icon={TypeIcon}>
                {meta.label}
              </Badge>
              {showVehicleBadge ? (
                vehicle ? (
                  <Link
                    href={`/vehicles/${vehicle.id}`}
                    className="cc-chip border-slate-200 bg-slate-50 text-slate-700 transition hover:border-sky-300 hover:bg-sky-50 hover:text-sky-800"
                  >
                    {vehicle.name}
                  </Link>
                ) : null
              ) : null}
            </div>
            <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500">
              <span className={`font-semibold ${countdownTone(status)}`}>
                {describeCountdown(remainingDays)}
              </span>
              <span aria-hidden="true">·</span>
              <span>
                Expiry:{' '}
                <span className="font-medium text-slate-700 tabular-nums">
                  {formatDateLabel(renewal.expiryDate)}
                </span>
              </span>
              {vehicle?.plateNumber ? (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono text-[11px] font-semibold tracking-wide text-slate-600">
                    {vehicle.plateNumber}
                  </span>
                </>
              ) : null}
              {vehicle?.isArchived ? <Badge tone="amber">Archived</Badge> : null}
            </p>
          </div>
        </div>

        <div className="text-right">
          <p className="text-[11px] font-semibold tracking-wide text-slate-500 uppercase">Cost</p>
          <p className="text-base font-bold tracking-tight text-slate-900 tabular-nums">
            {formatCurrency(renewal.cost, settings)}
          </p>
        </div>
      </div>

      <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 border-t border-slate-100 px-4 py-3 text-xs sm:grid-cols-4 sm:px-5">
        <div className="min-w-0">
          <dt className="font-medium text-slate-500">Provider</dt>
          <dd className="mt-0.5 font-medium break-words text-slate-800">
            {renewal.provider?.trim() || '—'}
          </dd>
        </div>
        <div className="min-w-0">
          <dt className="font-medium text-slate-500">Policy / Ref #</dt>
          <dd className="mt-0.5 font-mono font-medium break-all text-slate-800">
            {renewal.policyOrRefNumber?.trim() || '—'}
          </dd>
        </div>
        <div className="min-w-0">
          <dt className="font-medium text-slate-500">Issue Date</dt>
          <dd className="mt-0.5 font-medium text-slate-800 tabular-nums">
            {renewal.issueDate ? formatDateLabel(renewal.issueDate) : '—'}
          </dd>
        </div>
        <div className="min-w-0">
          <dt className="font-medium text-slate-500">Warning Window</dt>
          <dd className="mt-0.5 font-medium text-slate-800 tabular-nums">
            {renewal.warningDays != null
              ? `${renewal.warningDays} ${renewal.warningDays === 1 ? 'day' : 'days'}`
              : `${settings.defaultRenewalWarningDays} ${
                  settings.defaultRenewalWarningDays === 1 ? 'day' : 'days'
                } (default)`}
          </dd>
        </div>
      </dl>

      {renewal.notes?.trim() ? (
        <p className="border-t border-slate-100 px-4 py-3 text-sm leading-6 whitespace-pre-line text-slate-600 sm:px-5">
          {renewal.notes}
        </p>
      ) : null}

      {/* Footer: document chips + actions */}
      <div className="flex flex-col gap-2 border-t border-slate-100 bg-slate-50/60 px-4 py-2.5 sm:flex-row sm:items-center sm:justify-between sm:px-5">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          {attachments.length > 0 ? (
            attachments.map((attachment) => (
              <button
                key={attachment.id}
                type="button"
                onClick={() => onViewAttachment(attachment)}
                className="inline-flex min-h-[36px] max-w-full cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:border-sky-300 hover:bg-sky-50 hover:text-sky-900"
                aria-label={`View document ${attachment.fileName}`}
                title={`View ${attachment.fileName}`}
              >
                <Paperclip className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
                <span className="max-w-[12rem] truncate">{attachment.fileName}</span>
                <span className="shrink-0 text-[11px] text-slate-400 tabular-nums">
                  {formatFileSize(attachment.size)}
                </span>
              </button>
            ))
          ) : (
            <span className="text-xs text-slate-400">No documents attached</span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1 self-end sm:self-auto">
          <button
            type="button"
            className="cc-btn cc-btn-secondary min-h-[40px] px-3 text-xs"
            onClick={() => onEdit(renewal)}
            aria-label={`Edit renewal ${renewal.title}`}
          >
            <Pencil className="h-4 w-4" aria-hidden="true" />
            Edit
          </button>
          <button
            type="button"
            className="cc-btn cc-btn-ghost min-h-[40px] px-2.5 text-xs text-rose-700 hover:bg-rose-50 hover:text-rose-800"
            onClick={() => {
              setConfirming(true);
              setDeleteError(null);
            }}
            aria-label={`Delete renewal ${renewal.title}`}
          >
            <Trash2 className="h-4 w-4" aria-hidden="true" />
            Delete
          </button>
        </div>
      </div>

      {/* Inline delete confirmation */}
      {confirming ? (
        <div
          role="alertdialog"
          aria-label={`Delete ${renewal.title}`}
          className="m-3 rounded-xl border border-rose-200 bg-rose-50 p-3 sm:m-4"
        >
          <p className="text-sm font-semibold text-slate-900">Delete “{renewal.title}” from renewals?</p>
          <p className="mt-1 text-xs leading-5 text-slate-600">
            This removes the renewal, its expiry reminders, and{' '}
            {attachments.length} attached {attachments.length === 1 ? 'document' : 'documents'}. This
            cannot be undone.
          </p>
          {deleteError ? (
            <p role="alert" className="cc-error">
              <CircleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="min-w-0">{deleteError}</span>
            </p>
          ) : null}
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              className="cc-btn cc-btn-danger min-h-[40px] px-3 text-xs"
              onClick={() => void handleConfirmDelete()}
              disabled={deleting}
            >
              {deleting ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Trash2 className="h-4 w-4" aria-hidden="true" />
              )}
              {deleting ? 'Deleting…' : 'Delete Renewal'}
            </button>
            <button
              type="button"
              className="cc-btn cc-btn-secondary min-h-[40px] px-3 text-xs"
              onClick={() => {
                setConfirming(false);
                setDeleteError(null);
              }}
              disabled={deleting}
            >
              Cancel
            </button>
          </div>
        </div>
      ) : null}
    </article>
  );
}

// ---------------------------------------------------------------------------
// Loading skeleton
// ---------------------------------------------------------------------------

function RenewalsSkeleton() {
  return (
    <LoadingRegion>
      <Skeleton className="h-32" />
      <div className="mt-5 space-y-4">
        {[0, 1, 2].map((key) => (
          <Skeleton key={key} className="h-56" />
        ))}
      </div>
    </LoadingRegion>
  );
}

// ---------------------------------------------------------------------------
// Page content
// ---------------------------------------------------------------------------

function RenewalsContent() {
  const {
    vehicles,
    archivedVehicles,
    maintenanceItems,
    renewals,
    settings,
    isLoading,
    error,
    refresh,
  } = useCarCareData();
  const searchParams = useSearchParams();
  const router = useRouter();
  const today = useMemo(() => todayIsoDate(), []);

  const newParam = searchParams.get('new') === '1';
  const urlVehicleId = searchParams.get('vehicleId');

  // All stored attachments, kept fresh through repository change notifications.
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const attachmentsRequestRef = useRef(0);
  const attachmentsMountedRef = useRef(false);

  const loadAttachments = useCallback(async () => {
    const requestId = ++attachmentsRequestRef.current;
    try {
      const all = await getRepositories().attachments.listAll();
      if (!attachmentsMountedRef.current || requestId !== attachmentsRequestRef.current) return;
      setAttachments(all);
    } catch (err) {
      if (!attachmentsMountedRef.current || requestId !== attachmentsRequestRef.current) return;
      console.error('[RenewalsPage] Failed to load attachments:', err);
    }
  }, []);

  useEffect(() => {
    attachmentsMountedRef.current = true;

    let unsubscribe: (() => void) | undefined;
    try {
      unsubscribe = subscribeDataChanged(() => {
        void loadAttachments();
      });
    } catch (err) {
      console.error('[RenewalsPage] Failed to subscribe to data changes:', err);
    }

    const initialLoadTimer = setTimeout(() => {
      void loadAttachments();
    }, 0);

    return () => {
      clearTimeout(initialLoadTimer);
      attachmentsMountedRef.current = false;
      unsubscribe?.();
    };
  }, [loadAttachments]);

  const [vehicleChoice, setVehicleChoice] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');

  const [createOpen, setCreateOpen] = useState(false);
  const [editingRenewal, setEditingRenewal] = useState<Renewal | null>(null);
  const [viewerAttachment, setViewerAttachment] = useState<Attachment | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 4500);
    return () => clearTimeout(timer);
  }, [toast]);

  const notify = useCallback((message: string) => setToast(message), []);

  const allVehicles = useMemo(
    () => [...vehicles, ...archivedVehicles],
    [vehicles, archivedVehicles],
  );

  const vehiclesById = useMemo(() => {
    const map: Record<string, Vehicle> = {};
    for (const vehicle of allVehicles) map[vehicle.id] = vehicle;
    return map;
  }, [allVehicles]);

  const defaultVehicleId =
    urlVehicleId && vehicles.some((vehicle) => vehicle.id === urlVehicleId) ? urlVehicleId : 'all';
  const selectedVehicleId =
    vehicleChoice !== null &&
    (vehicleChoice === 'all' || vehicles.some((vehicle) => vehicle.id === vehicleChoice))
      ? vehicleChoice
      : defaultVehicleId;
  const selectedVehicle = vehicles.find((vehicle) => vehicle.id === selectedVehicleId) ?? null;

  const cleanUrl = useMemo(
    () =>
      selectedVehicle
        ? `/renewals?vehicleId=${encodeURIComponent(selectedVehicle.id)}`
        : '/renewals',
    [selectedVehicle],
  );

  const scopeRenewals = useMemo(
    () =>
      selectedVehicle
        ? renewals.filter((renewal) => renewal.vehicleId === selectedVehicle.id)
        : renewals,
    [renewals, selectedVehicle],
  );

  // Evaluated and sorted by remaining days ascending (most urgent first).
  const evaluations = useMemo(
    () =>
      evaluateRenewals(scopeRenewals, settings, today).sort(
        (a, b) =>
          a.remainingDays - b.remainingDays ||
          a.renewal.title.localeCompare(b.renewal.title) ||
          a.renewal.id.localeCompare(b.renewal.id),
      ),
    [scopeRenewals, settings, today],
  );

  const counts = useMemo(() => {
    const result = { all: evaluations.length, OVERDUE: 0, DUE_SOON: 0, OK: 0 };
    for (const evaluation of evaluations) result[evaluation.status] += 1;
    return result;
  }, [evaluations]);

  const visibleEvaluations = useMemo(
    () =>
      statusFilter === 'all'
        ? evaluations
        : evaluations.filter((evaluation) => evaluation.status === statusFilter),
    [evaluations, statusFilter],
  );

  const attachmentsByRenewal = useMemo(() => {
    const map = new Map<string, Attachment[]>();
    for (const attachment of attachments) {
      if (attachment.entityType !== 'renewal') continue;
      const bucket = map.get(attachment.entityId);
      if (bucket) bucket.push(attachment);
      else map.set(attachment.entityId, [attachment]);
    }
    return map;
  }, [attachments]);

  const upcomingEvents = useMemo(() => {
    const scopeVehicles = selectedVehicle ? [selectedVehicle] : vehicles;
    const scopeIds = new Set(scopeVehicles.map((vehicle) => vehicle.id));
    return buildUpcomingEvents({
      vehicles: scopeVehicles,
      maintenanceItems: maintenanceItems.filter((item) => scopeIds.has(item.vehicleId)),
      renewals: renewals.filter((renewal) => scopeIds.has(renewal.vehicleId)),
      settings,
      asOfDateIso: today,
    });
  }, [selectedVehicle, vehicles, maintenanceItems, renewals, settings, today]);

  const hasFilters = Boolean(selectedVehicle) || statusFilter !== 'all';
  const showVehicleBadge = selectedVehicleId === 'all';

  const clearFilters = () => {
    setVehicleChoice('all');
    setStatusFilter('all');
  };

  const handleExportCsv = () => {
    if (evaluations.length === 0) return;
    const ordered = evaluations.map((evaluation) => evaluation.renewal);
    const csv = exportRenewalsToCsv(ordered, vehiclesById);
    const scope = selectedVehicle ? `-${slugify(selectedVehicle.name)}` : '';
    const fileName = `car-care-renewals${scope}-${today}.csv`;
    triggerBrowserDownload(csv, fileName, 'text/csv;charset=utf-8');
    notify(
      `Exported ${ordered.length} renewal${ordered.length === 1 ? '' : 's'} to ${fileName}.`,
    );
  };

  const handleExportIcs = () => {
    if (upcomingEvents.length === 0) {
      notify('Nothing upcoming to add to your calendar yet — add a renewal or maintenance baseline first.');
      return;
    }
    const calendarName = selectedVehicle
      ? `Car Care — ${selectedVehicle.name}`
      : 'Car Care Reminders';
    const ics = generateIcsCalendar(upcomingEvents, calendarName);
    const scope = selectedVehicle ? `-${slugify(selectedVehicle.name)}` : '';
    const fileName = `car-care-reminders${scope}-${today}.ics`;
    triggerBrowserDownload(ics, fileName, 'text/calendar;charset=utf-8');
    notify(
      `Exported ${upcomingEvents.length} upcoming reminder${
        upcomingEvents.length === 1 ? '' : 's'
      } to ${fileName}.`,
    );
  };

  const handleCloseCreate = useCallback(() => {
    setCreateOpen(false);
    if (newParam) router.replace(cleanUrl, { scroll: false });
  }, [newParam, router, cleanUrl]);

  const closeEdit = useCallback(() => setEditingRenewal(null), []);
  const closeViewer = useCallback(() => setViewerAttachment(null), []);
  const openEdit = useCallback((renewal: Renewal) => setEditingRenewal(renewal), []);
  const openViewer = useCallback((attachment: Attachment) => setViewerAttachment(attachment), []);

  const handleSaved = useCallback(
    (saved: Renewal, mode: RenewalSaveMode, warning?: string) => {
      setCreateOpen(false);
      setEditingRenewal(null);
      if (newParam) router.replace(cleanUrl, { scroll: false });
      if (warning) {
        notify(warning);
        return;
      }
      const vehicleName = vehiclesById[saved.vehicleId]?.name;
      if (mode === 'created') {
        notify(`“${saved.title}” added${vehicleName ? ` for ${vehicleName}` : ''}.`);
      } else {
        notify(`“${saved.title}” updated.`);
      }
    },
    [newParam, router, cleanUrl, vehiclesById, notify],
  );

  const loading = isLoading;
  const showCreateModal = (createOpen || newParam) && !loading && vehicles.length > 0;

  return (
    <AppShell>
      <PageHeader
        title="Renewals"
        description={PAGE_DESCRIPTION}
        actions={
          vehicles.length > 0 ? (
            <>
              <button
                type="button"
                className="cc-btn cc-btn-secondary"
                onClick={handleExportCsv}
                disabled={loading || evaluations.length === 0}
              >
                <Download className="h-4 w-4" aria-hidden="true" />
                Export CSV
              </button>
              <button
                type="button"
                className="cc-btn cc-btn-secondary"
                onClick={handleExportIcs}
                disabled={loading || evaluations.length === 0}
              >
                <CalendarClock className="h-4 w-4" aria-hidden="true" />
                Export .ics
              </button>
              <button type="button" className="cc-btn cc-btn-primary" onClick={() => setCreateOpen(true)}>
                <Plus className="h-4 w-4" aria-hidden="true" />
                Add Renewal
              </button>
            </>
          ) : null
        }
      />

      {loading ? (
        <RenewalsSkeleton />
      ) : error ? (
        <ErrorNotice message={error} onRetry={() => void refresh()} />
      ) : vehicles.length === 0 ? (
        <EmptyState
          icon={CarFront}
          title="Add a vehicle to track renewals"
          description="Registration, insurance, inspection, and warranty expiry dates are tracked per vehicle. Add a car, motorcycle, or EV to your garage — then add renewals with countdown reminders and document scans."
        >
          <Link href="/garage?new=1" className="cc-btn cc-btn-primary">
            <Plus className="h-4 w-4" aria-hidden="true" />
            Add Your First Vehicle
          </Link>
          <Link href="/settings" className="cc-btn cc-btn-secondary">
            <Settings className="h-4 w-4" aria-hidden="true" />
            Load Sample Garage in Settings
          </Link>
        </EmptyState>
      ) : renewals.length === 0 ? (
        <EmptyState
          icon={ShieldCheck}
          title="No renewals tracked yet"
          description="Add your LTO registration, CTPL or comprehensive insurance, emissions test, inspection, or warranty expiry. Car Care counts down the days and flags anything due soon or overdue — and for PH registrations it suggests the LTO renewal window from your plate number."
        >
          <button type="button" className="cc-btn cc-btn-primary" onClick={() => setCreateOpen(true)}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            Add Renewal
          </button>
        </EmptyState>
      ) : (
        <div>
          {/* Filters toolbar */}
          <section aria-label="Filter renewals" className="cc-card mb-5 p-4">
            <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
              <div className="w-full lg:max-w-sm">
                <label htmlFor="renewals-vehicle-filter" className="cc-label text-xs">
                  Vehicle
                </label>
                <select
                  id="renewals-vehicle-filter"
                  className="cc-input"
                  value={selectedVehicleId}
                  onChange={(event) => setVehicleChoice(event.target.value)}
                >
                  <option value="all">All Vehicles</option>
                  {vehicles.map((vehicle) => (
                    <option key={vehicle.id} value={vehicle.id}>
                      {vehicle.name}
                    </option>
                  ))}
                </select>
              </div>

              <div
                className="flex flex-wrap items-center gap-1.5"
                role="group"
                aria-label="Filter by status"
              >
                <StatusPill
                  tone="all"
                  label="All"
                  count={counts.all}
                  active={statusFilter === 'all'}
                  onClick={() => setStatusFilter('all')}
                />
                <StatusPill
                  tone="OVERDUE"
                  label="Overdue"
                  count={counts.OVERDUE}
                  active={statusFilter === 'OVERDUE'}
                  onClick={() => setStatusFilter('OVERDUE')}
                />
                <StatusPill
                  tone="DUE_SOON"
                  label="Due Soon"
                  count={counts.DUE_SOON}
                  active={statusFilter === 'DUE_SOON'}
                  onClick={() => setStatusFilter('DUE_SOON')}
                />
                <StatusPill
                  tone="OK"
                  label="OK"
                  count={counts.OK}
                  active={statusFilter === 'OK'}
                  onClick={() => setStatusFilter('OK')}
                />
                {hasFilters ? (
                  <button
                    type="button"
                    className="cc-btn cc-btn-ghost min-h-[40px] px-2.5 text-xs"
                    onClick={clearFilters}
                  >
                    Clear filters
                  </button>
                ) : null}
              </div>
            </div>
            <p className="mt-3 text-xs text-slate-500">
              Showing{' '}
              <span className="font-semibold text-slate-700 tabular-nums">
                {visibleEvaluations.length}
              </span>{' '}
              of <span className="tabular-nums">{evaluations.length}</span>{' '}
              {evaluations.length === 1 ? 'renewal' : 'renewals'}
              {selectedVehicle ? ` for ${selectedVehicle.name}` : ' across your garage'}, soonest expiry
              first.
            </p>
          </section>

          {visibleEvaluations.length === 0 ? (
            <div className="cc-card px-5 py-8 text-center">
              <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-100 text-slate-500">
                <Search className="h-5 w-5" aria-hidden="true" />
              </span>
              <h2 className="mt-3 text-sm font-semibold text-slate-900">
                {evaluations.length === 0
                  ? `No renewals tracked for ${selectedVehicle?.name ?? 'this vehicle'} yet`
                  : 'No renewals match these filters'}
              </h2>
              <p className="mx-auto mt-1 max-w-md text-sm leading-6 text-slate-600">
                {evaluations.length === 0
                  ? 'Switch back to all vehicles to see other renewals, or add one for this vehicle.'
                  : 'Try a different vehicle or status filter to see more of your renewals.'}
              </p>
              <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                {evaluations.length === 0 && selectedVehicle ? (
                  <button
                    type="button"
                    className="cc-btn cc-btn-secondary"
                    onClick={() => setVehicleChoice('all')}
                  >
                    View All Vehicles
                  </button>
                ) : hasFilters ? (
                  <button type="button" className="cc-btn cc-btn-secondary" onClick={clearFilters}>
                    Clear filters
                  </button>
                ) : null}
                <button type="button" className="cc-btn cc-btn-primary" onClick={() => setCreateOpen(true)}>
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  Add Renewal
                </button>
              </div>
            </div>
          ) : (
            <ul className="space-y-4">
              {visibleEvaluations.map((evaluation) => (
                <li key={evaluation.renewal.id}>
                  <RenewalCard
                    evaluation={evaluation}
                    vehicle={vehiclesById[evaluation.renewal.vehicleId] ?? null}
                    attachments={attachmentsByRenewal.get(evaluation.renewal.id) ?? []}
                    settings={settings}
                    showVehicleBadge={showVehicleBadge}
                    onEdit={openEdit}
                    onViewAttachment={openViewer}
                    notify={notify}
                  />
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* Create modal (button or ?new=1) */}
      {showCreateModal ? (
        <RenewalModal
          open
          onClose={handleCloseCreate}
          vehicles={vehicles}
          settings={settings}
          defaultVehicleId={selectedVehicle?.id}
          onSaved={handleSaved}
        />
      ) : null}

      {/* Edit modal */}
      {editingRenewal ? (
        <RenewalModal
          key={editingRenewal.id}
          open
          onClose={closeEdit}
          vehicles={vehicles}
          settings={settings}
          existing={editingRenewal}
          existingAttachments={attachmentsByRenewal.get(editingRenewal.id) ?? []}
          onSaved={handleSaved}
        />
      ) : null}

      {/* Document viewer */}
      {viewerAttachment ? (
        <ReceiptViewerModal
          key={viewerAttachment.id}
          attachment={viewerAttachment}
          onClose={closeViewer}
        />
      ) : null}

      {/* Toast */}
      {toast ? (
        <div role="status" aria-live="polite" className="cc-toast print:hidden">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" />
          <span className="min-w-0">{toast}</span>
        </div>
      ) : null}
    </AppShell>
  );
}

export default function RenewalsPage() {
  return (
    <Suspense
      fallback={
        <AppShell>
          <PageHeader title="Renewals" description={PAGE_DESCRIPTION} />
          <RenewalsSkeleton />
        </AppShell>
      }
    >
      <RenewalsContent />
    </Suspense>
  );
}
