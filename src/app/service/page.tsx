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
  CarFront,
  CheckCircle2,
  CircleAlert,
  ClipboardList,
  Download,
  Hammer,
  Loader2,
  Package,
  Paperclip,
  Pencil,
  Plus,
  Search,
  Settings,
  ShieldCheck,
  Store,
  Trash2,
  TrendingDown,
  Wrench,
} from 'lucide-react';
import { AppShell, PageHeader } from '@/components/layout/AppShell';
import {
  BundledVisitModal,
  type BundledVisitSaveMode,
} from '@/components/service/BundledVisitModal';
import { ReceiptViewerModal } from '@/components/service/ReceiptViewerModal';
import { EmptyState, ErrorNotice, LoadingRegion, Skeleton } from '@/components/ui/EmptyState';
import { Badge, type BadgeTone } from '@/components/ui/StatusBadge';
import { getErrorMessage, useCarCareData } from '@/hooks/useCarCareData';
import { formatFileSize } from '@/lib/domain/attachments';
import { exportServiceLogsToCsv, triggerBrowserDownload } from '@/lib/domain/exporters';
import { formatCurrency, formatDistance, todayIsoDate } from '@/lib/domain/formatters';
import { daysBetweenIso } from '@/lib/domain/reminder-engine';
import { getRepositories, subscribeDataChanged } from '@/lib/repositories';
import type {
  AppSettings,
  Attachment,
  ServiceLogWithDetails,
  ShopProfile,
  Vehicle,
} from '@/types/domain';

const PAGE_DESCRIPTION = 'Every repair, DIY job, and receipt in one service timeline.';

/** `YYYY-MM-DD` (or ISO timestamp) → `Mar 21, 2027` without timezone drift. */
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

function dateTileParts(isoDate: string): { month: string; day: string } {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDate);
  if (!match) return { month: '', day: '' };
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (!Number.isFinite(year) || !Number.isFinite(month) || !Number.isFinite(day)) {
    return { month: '', day: '' };
  }
  const date = new Date(year, month - 1, day);
  const monthLabel = date.toLocaleDateString('en-US', { month: 'short' }).toUpperCase();
  return { month: monthLabel, day: String(day) };
}

function formatQuantity(value: number): string {
  const safe = Number.isFinite(value) ? value : 0;
  return safe.toLocaleString('en-US', { maximumFractionDigits: 3 });
}

function slugify(value: string): string {
  const slug = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || 'vehicle';
}

// ---------------------------------------------------------------------------
// Service visit card
// ---------------------------------------------------------------------------

interface ServiceVisitCardProps {
  details: ServiceLogWithDetails;
  vehicle: Vehicle | null;
  linkedShop: ShopProfile | null;
  settings: AppSettings;
  today: string;
  onEdit: (details: ServiceLogWithDetails) => void;
  onViewAttachment: (attachment: Attachment) => void;
  onDeleted: (message: string) => void;
}

function ServiceVisitCard({
  details,
  vehicle,
  linkedShop,
  settings,
  today,
  onEdit,
  onViewAttachment,
  onDeleted,
}: ServiceVisitCardProps) {
  const { log, items, attachments } = details;
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const tile = dateTileParts(log.date);
  const unit = vehicle?.distanceUnit ?? settings.defaultDistanceUnit;
  const canEdit = vehicle != null && !vehicle.isArchived;

  let warranty: { label: string; tone: BadgeTone } | null = null;
  if (log.warrantyExpiryDate) {
    let remaining: number | null = null;
    try {
      remaining = daysBetweenIso(today, log.warrantyExpiryDate);
    } catch {
      remaining = null;
    }
    if (remaining != null) {
      if (remaining < 0) {
        warranty = {
          label: `Warranty ended ${formatDateLabel(log.warrantyExpiryDate)}`,
          tone: 'slate',
        };
      } else if (remaining === 0) {
        warranty = { label: 'Warranty ends today', tone: 'amber' };
      } else {
        warranty = {
          label: `Warranty to ${formatDateLabel(log.warrantyExpiryDate)}`,
          tone: 'violet',
        };
      }
    }
  }

  const handleConfirmDelete = async () => {
    if (deleting) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      await getRepositories().serviceLogs.delete(log.id);
      onDeleted(`“${log.title}” deleted from service history.`);
    } catch (err) {
      setDeleteError(getErrorMessage(err, 'Could not delete this visit. Please try again.'));
      setDeleting(false);
    }
  };

  return (
    <article className="cc-card overflow-hidden print:break-inside-avoid">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 px-4 py-4 sm:px-5">
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <span
            className="flex h-13 w-13 shrink-0 flex-col items-center justify-center rounded-xl bg-sky-50 text-sky-800 ring-1 ring-sky-100"
            style={{ width: '3.25rem', height: '3.25rem' }}
          >
            <span className="text-[10px] leading-none font-bold tracking-wide">{tile.month}</span>
            <span className="mt-0.5 text-lg leading-none font-bold tabular-nums">{tile.day}</span>
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <h3 className="text-base font-semibold tracking-tight text-slate-900">{log.title}</h3>
              <Badge tone={log.isDiy ? 'emerald' : 'sky'} icon={log.isDiy ? Hammer : Wrench}>
                {log.isDiy ? 'DIY' : 'Shop'}
              </Badge>
              {!log.isDiy && log.shopId && linkedShop ? (
                <Link
                  href={`/shops?shopId=${encodeURIComponent(log.shopId)}`}
                  className="cc-chip border-sky-200 bg-sky-50 text-sky-800 transition hover:border-sky-300 hover:bg-sky-100"
                >
                  <Store className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  {linkedShop.name}
                </Link>
              ) : null}
              {log.isDiy &&
              log.estimatedShopCost != null &&
              log.estimatedShopCost > log.totalCost ? (
                <Badge tone="emerald" icon={TrendingDown} className="tabular-nums">
                  DIY Savings: {formatCurrency(log.estimatedShopCost - log.totalCost, settings)}
                </Badge>
              ) : null}
              {warranty ? (
                <Badge tone={warranty.tone} icon={ShieldCheck}>
                  {warranty.label}
                </Badge>
              ) : null}
            </div>
            <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500">
              <span className="font-medium text-slate-700">{vehicle?.name ?? 'Unknown vehicle'}</span>
              {vehicle?.plateNumber ? (
                <span className="font-mono text-[11px] font-semibold tracking-wide text-slate-600">
                  {vehicle.plateNumber}
                </span>
              ) : null}
              {vehicle?.isArchived ? <Badge tone="amber">Archived</Badge> : null}
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">{formatDateLabel(log.date)}</span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">{formatDistance(log.odometer, unit)}</span>
              {!log.isDiy && log.shopName && !(log.shopId && linkedShop) ? (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{log.shopName}</span>
                </>
              ) : null}
            </p>
          </div>
        </div>

        <div className="text-right">
          <p className="text-[11px] font-semibold tracking-wide text-slate-500 uppercase">Total</p>
          <p className="text-lg font-bold tracking-tight text-slate-900 tabular-nums">
            {formatCurrency(log.totalCost, settings)}
          </p>
          <p className="text-[11px] text-slate-500 tabular-nums">
            Parts {formatCurrency(log.totalPartsCost, settings)} · Labor{' '}
            {formatCurrency(log.totalLaborCost, settings)}
          </p>
        </div>
      </div>

      {/* Body */}
      <div className="space-y-3 px-4 py-3.5 sm:px-5">
        {items.length > 0 ? (
          <ul className="space-y-2">
            {items.map((item) => (
              <li
                key={item.id}
                className="flex flex-wrap items-start justify-between gap-2 rounded-xl border border-slate-100 bg-slate-50/80 px-3 py-2.5"
              >
                <div className="flex min-w-0 flex-1 items-start gap-2">
                  <Badge tone={item.itemType === 'scheduled' ? 'sky' : 'amber'}>
                    {item.itemType === 'scheduled' ? 'Scheduled' : 'Repair'}
                  </Badge>
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-slate-900">{item.name}</p>
                    {item.notes?.trim() ? (
                      <p className="mt-0.5 text-xs leading-5 text-slate-500">{item.notes}</p>
                    ) : null}
                  </div>
                </div>
                <div className="shrink-0 text-right text-xs text-slate-500 tabular-nums">
                  <p className="text-sm font-semibold text-slate-900">
                    {formatCurrency(item.partsCost + item.laborCost, settings)}
                  </p>
                  <p>
                    Parts {formatCurrency(item.partsCost, settings)} · Labor{' '}
                    {formatCurrency(item.laborCost, settings)}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="rounded-xl border border-dashed border-slate-200 px-3 py-2.5 text-xs text-slate-500">
            No line items recorded for this visit.
          </p>
        )}

        {log.partsUsed && log.partsUsed.length > 0 ? (
          <div className="rounded-xl border border-emerald-100 bg-emerald-50/50 px-3 py-2.5">
            <p className="flex items-center gap-1.5 text-[11px] font-semibold tracking-wide text-emerald-800 uppercase">
              <Package className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              Parts used from shelf
            </p>
            <dl className="mt-1.5 space-y-1">
              {log.partsUsed.map((usage) => (
                <div
                  key={usage.partId}
                  className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 text-xs"
                >
                  <dt className="font-medium text-slate-800">{usage.partName}</dt>
                  <dd className="text-slate-600 tabular-nums">
                    {formatQuantity(usage.quantityUsed)} {usage.unit} ·{' '}
                    {formatCurrency(usage.totalCost, settings)}
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        ) : null}

        {log.notes?.trim() ? (
          <p className="rounded-xl bg-slate-50 px-3 py-2.5 text-sm leading-6 whitespace-pre-line text-slate-600">
            {log.notes}
          </p>
        ) : null}
      </div>

      {/* Footer: receipt chips + actions */}
      <div className="flex flex-col gap-2 border-t border-slate-100 bg-slate-50/60 px-4 py-2.5 sm:flex-row sm:items-center sm:justify-between sm:px-5">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          {attachments.length > 0 ? (
            attachments.map((attachment) => (
              <button
                key={attachment.id}
                type="button"
                onClick={() => onViewAttachment(attachment)}
                className="inline-flex min-h-[36px] max-w-full cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:border-sky-300 hover:bg-sky-50 hover:text-sky-900"
                aria-label={`View receipt ${attachment.fileName}`}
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
            <span className="text-xs text-slate-400">No receipts attached</span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1 self-end sm:self-auto">
          <button
            type="button"
            className="cc-btn cc-btn-secondary min-h-[40px] px-3 text-xs"
            onClick={() => onEdit(details)}
            disabled={!canEdit}
            title={canEdit ? undefined : 'Restore this vehicle to edit its visits.'}
            aria-label={`Edit visit ${log.title}`}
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
            aria-label={`Delete visit ${log.title}`}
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
          aria-label={`Delete ${log.title}`}
          className="m-3 rounded-xl border border-rose-200 bg-rose-50 p-3 sm:m-4"
        >
          <p className="text-sm font-semibold text-slate-900">Delete “{log.title}” from service history?</p>
          <p className="mt-1 text-xs leading-5 text-slate-600">
            This removes the visit, its {items.length} line {items.length === 1 ? 'item' : 'items'}, and{' '}
            {attachments.length} attached {attachments.length === 1 ? 'receipt' : 'receipts'}. This cannot
            be undone. Maintenance baselines that were already advanced are not reverted.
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
              {deleting ? 'Deleting…' : 'Delete Visit'}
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

function ServiceSkeleton() {
  return (
    <LoadingRegion>
      <Skeleton className="h-24" />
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

function ServiceContent() {
  const {
    vehicles,
    archivedVehicles,
    maintenanceItems,
    settings,
    partsInventory,
    shops,
    isLoading,
    error,
    refresh,
  } = useCarCareData();
  const searchParams = useSearchParams();
  const router = useRouter();
  const today = useMemo(() => todayIsoDate(), []);

  const newParam = searchParams.get('new') === '1';
  const maintenanceItemParam = searchParams.get('maintenanceItemId');

  // Service visits with line items + attachments (loaded through the repository).
  const [visits, setVisits] = useState<ServiceLogWithDetails[]>([]);
  const [visitsLoading, setVisitsLoading] = useState(true);
  const [visitsError, setVisitsError] = useState<string | null>(null);
  const visitsRequestRef = useRef(0);
  const visitsMountedRef = useRef(false);

  const loadVisits = useCallback(async () => {
    const requestId = ++visitsRequestRef.current;
    try {
      const details = await getRepositories().serviceLogs.listAllWithDetails();
      if (!visitsMountedRef.current || requestId !== visitsRequestRef.current) return;
      setVisits(details);
      setVisitsError(null);
    } catch (err) {
      if (!visitsMountedRef.current || requestId !== visitsRequestRef.current) return;
      console.error('[ServicePage] Failed to load service history:', err);
      setVisitsError(getErrorMessage(err, 'Unable to load your service history. Please try again.'));
    } finally {
      if (visitsMountedRef.current && requestId === visitsRequestRef.current) {
        setVisitsLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    visitsMountedRef.current = true;

    let unsubscribe: (() => void) | undefined;
    try {
      unsubscribe = subscribeDataChanged(() => {
        void loadVisits();
      });
    } catch (err) {
      console.error('[ServicePage] Failed to subscribe to data changes:', err);
    }

    const initialLoadTimer = setTimeout(() => {
      void loadVisits();
    }, 0);

    return () => {
      clearTimeout(initialLoadTimer);
      visitsMountedRef.current = false;
      unsubscribe?.();
    };
  }, [loadVisits]);

  const [vehicleChoice, setVehicleChoice] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');

  const [createOpen, setCreateOpen] = useState(false);
  const [editingVisit, setEditingVisit] = useState<ServiceLogWithDetails | null>(null);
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

  const shopsById = useMemo(() => {
    const map: Record<string, ShopProfile> = {};
    for (const shop of shops) map[shop.id] = shop;
    return map;
  }, [shops]);

  const urlVehicleId = searchParams.get('vehicleId');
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
        ? `/service?vehicleId=${encodeURIComponent(selectedVehicle.id)}`
        : '/service',
    [selectedVehicle],
  );

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const filteredVisits = useMemo(() => {
    return visits.filter(({ log, items }) => {
      if (selectedVehicle && log.vehicleId !== selectedVehicle.id) return false;
      if (normalizedQuery) {
        const haystack = [
          log.title,
          log.shopName ?? '',
          log.notes ?? '',
          ...items.map((item) => `${item.name} ${item.notes ?? ''}`),
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(normalizedQuery)) return false;
      }
      return true;
    });
  }, [visits, selectedVehicle, normalizedQuery]);

  const totalSpend = useMemo(
    () => filteredVisits.reduce((sum, entry) => sum + entry.log.totalCost, 0),
    [filteredVisits],
  );

  const hasFilters = Boolean(selectedVehicle) || searchQuery.trim() !== '';

  const clearFilters = () => {
    setVehicleChoice('all');
    setSearchQuery('');
  };

  const handleExportCsv = () => {
    if (filteredVisits.length === 0) return;
    const csv = exportServiceLogsToCsv(filteredVisits, vehiclesById);
    const scope = selectedVehicle ? `-${slugify(selectedVehicle.name)}` : '';
    const fileName = `car-care-service-history${scope}-${today}.csv`;
    triggerBrowserDownload(csv, fileName, 'text/csv;charset=utf-8');
    notify(
      `Exported ${filteredVisits.length} service ${filteredVisits.length === 1 ? 'visit' : 'visits'} to ${fileName}.`,
    );
  };

  const handleCloseCreate = useCallback(() => {
    setCreateOpen(false);
    if (newParam) router.replace(cleanUrl, { scroll: false });
  }, [newParam, router, cleanUrl]);

  const closeEdit = useCallback(() => setEditingVisit(null), []);
  const closeViewer = useCallback(() => setViewerAttachment(null), []);
  const openEdit = useCallback((details: ServiceLogWithDetails) => setEditingVisit(details), []);
  const openViewer = useCallback((attachment: Attachment) => setViewerAttachment(attachment), []);
  const handleDeleted = useCallback((message: string) => notify(message), [notify]);

  const handleSaved = useCallback(
    (saved: ServiceLogWithDetails, mode: BundledVisitSaveMode) => {
      setCreateOpen(false);
      setEditingVisit(null);
      if (newParam) router.replace(cleanUrl, { scroll: false });
      const { log, items } = saved;
      const vehicleName = vehiclesById[log.vehicleId]?.name;
      if (mode === 'created') {
        const cleared = items.filter((item) => item.itemType === 'scheduled').length;
        notify(
          `Logged “${log.title}”${vehicleName ? ` for ${vehicleName}` : ''}${
            cleared > 0
              ? ` — cleared ${cleared} scheduled ${cleared === 1 ? 'task' : 'tasks'}`
              : ''
          }.`,
        );
      } else {
        notify(`“${log.title}” updated.`);
      }
    },
    [newParam, router, cleanUrl, vehiclesById, notify],
  );

  const handleRetry = () => {
    void refresh();
    void loadVisits();
  };

  const loading = isLoading || visitsLoading;
  const loadError = error ?? visitsError;
  const showCreateModal = (createOpen || newParam) && !loading && vehicles.length > 0;

  return (
    <AppShell>
      <PageHeader
        title="Service History"
        description={PAGE_DESCRIPTION}
        actions={
          vehicles.length > 0 ? (
            <>
              <button
                type="button"
                className="cc-btn cc-btn-secondary"
                onClick={handleExportCsv}
                disabled={loading || filteredVisits.length === 0}
              >
                <Download className="h-4 w-4" aria-hidden="true" />
                Export CSV
              </button>
              <button type="button" className="cc-btn cc-btn-primary" onClick={() => setCreateOpen(true)}>
                <Plus className="h-4 w-4" aria-hidden="true" />
                Log Service Visit
              </button>
            </>
          ) : null
        }
      />

      {loading ? (
        <ServiceSkeleton />
      ) : loadError ? (
        <ErrorNotice message={loadError} onRetry={handleRetry} />
      ) : vehicles.length === 0 ? (
        <EmptyState
          icon={CarFront}
          title="Add a vehicle to start your service history"
          description="Service visits are logged against a vehicle. Add a car, motorcycle, or EV to your garage — then record bundled PMS visits, ad-hoc repairs, costs, and receipts in one place."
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
      ) : visits.length === 0 ? (
        <EmptyState
          icon={ClipboardList}
          title="No service visits logged yet"
          description="Log your first visit — a casa PMS, a shop repair, or a DIY oil change. Check every scheduled task the visit covered and Car Care will reset their countdowns automatically."
        >
          <button type="button" className="cc-btn cc-btn-primary" onClick={() => setCreateOpen(true)}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            Log Service Visit
          </button>
          <Link href="/maintenance" className="cc-btn cc-btn-secondary">
            <Wrench className="h-4 w-4" aria-hidden="true" />
            View Maintenance Schedule
          </Link>
        </EmptyState>
      ) : (
        <div>
          {/* Filters toolbar */}
          <section aria-label="Filter service history" className="cc-card mb-5 p-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-12 sm:items-end">
              <div className="sm:col-span-4">
                <label htmlFor="service-vehicle-filter" className="cc-label text-xs">
                  Vehicle
                </label>
                <select
                  id="service-vehicle-filter"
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
              <div className="sm:col-span-8">
                <label htmlFor="service-search" className="cc-label text-xs">
                  Search
                </label>
                <div className="relative">
                  <Search
                    className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400"
                    aria-hidden="true"
                  />
                  <input
                    id="service-search"
                    type="search"
                    className="cc-input pl-9"
                    placeholder="Search titles, shops, line items, or notes…"
                    value={searchQuery}
                    onChange={(event) => setSearchQuery(event.target.value)}
                    autoComplete="off"
                  />
                </div>
              </div>
            </div>
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
              <p>
                Showing{' '}
                <span className="font-semibold text-slate-800 tabular-nums">{filteredVisits.length}</span>{' '}
                of <span className="tabular-nums">{visits.length}</span>{' '}
                {visits.length === 1 ? 'visit' : 'visits'}
                {selectedVehicle ? ` for ${selectedVehicle.name}` : ' across your garage'} · Total spend{' '}
                <span className="font-semibold text-slate-800 tabular-nums">
                  {formatCurrency(totalSpend, settings)}
                </span>
              </p>
              {hasFilters ? (
                <button
                  type="button"
                  className="cc-btn cc-btn-ghost min-h-[36px] px-2.5 text-xs"
                  onClick={clearFilters}
                >
                  Clear filters
                </button>
              ) : null}
            </div>
          </section>

          {filteredVisits.length === 0 ? (
            <div className="cc-card px-5 py-8 text-center">
              <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-100 text-slate-500">
                <Search className="h-5 w-5" aria-hidden="true" />
              </span>
              <h2 className="mt-3 text-sm font-semibold text-slate-900">No service visits match</h2>
              <p className="mx-auto mt-1 max-w-md text-sm leading-6 text-slate-600">
                Try a different vehicle or search term to see more of your service timeline.
              </p>
              <button type="button" className="cc-btn cc-btn-secondary mt-4" onClick={clearFilters}>
                Clear filters
              </button>
            </div>
          ) : (
            <ol className="space-y-4">
              {filteredVisits.map((details) => (
                <li key={details.log.id}>
                  <ServiceVisitCard
                    details={details}
                    vehicle={vehiclesById[details.log.vehicleId] ?? null}
                    linkedShop={
                      details.log.shopId ? (shopsById[details.log.shopId] ?? null) : null
                    }
                    settings={settings}
                    today={today}
                    onEdit={openEdit}
                    onViewAttachment={openViewer}
                    onDeleted={handleDeleted}
                  />
                </li>
              ))}
            </ol>
          )}
        </div>
      )}

      {/* Create modal (button or ?new=1) */}
      {showCreateModal ? (
        <BundledVisitModal
          open
          onClose={handleCloseCreate}
          vehicles={vehicles}
          maintenanceItems={maintenanceItems}
          settings={settings}
          shops={shops}
          partsInventory={partsInventory}
          defaultVehicleId={selectedVehicle?.id}
          defaultMaintenanceItemId={maintenanceItemParam ?? undefined}
          onSaved={handleSaved}
        />
      ) : null}

      {/* Edit modal */}
      {editingVisit ? (
        <BundledVisitModal
          key={editingVisit.log.id}
          open
          onClose={closeEdit}
          vehicles={vehicles}
          maintenanceItems={maintenanceItems}
          settings={settings}
          shops={shops}
          partsInventory={partsInventory}
          existing={editingVisit}
          existingAttachments={editingVisit.attachments}
          onSaved={handleSaved}
        />
      ) : null}

      {/* Receipt / invoice viewer */}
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

export default function ServicePage() {
  return (
    <Suspense
      fallback={
        <AppShell>
          <PageHeader title="Service History" description={PAGE_DESCRIPTION} />
          <ServiceSkeleton />
        </AppShell>
      }
    >
      <ServiceContent />
    </Suspense>
  );
}
