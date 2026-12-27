'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  Archive,
  CalendarDays,
  CheckCircle2,
  CircleAlert,
  Clock,
  Gauge,
  Hammer,
  Loader2,
  Paperclip,
  Pencil,
  Plus,
  ShieldCheck,
  Sparkles,
  Store,
  Trash2,
  type LucideIcon,
} from 'lucide-react';
import { ReceiptViewerModal } from '@/components/service/ReceiptViewerModal';
import { Badge, type BadgeTone } from '@/components/ui/StatusBadge';
import { getErrorMessage } from '@/hooks/useCarCareData';
import { formatFileSize } from '@/lib/domain/attachments';
import { formatCurrency, formatDistance, todayIsoDate } from '@/lib/domain/formatters';
import { getRepositories } from '@/lib/repositories';
import { MOD_CATEGORY_LABELS, ModFormModal, type ModSaveMode } from './ModFormModal';
import type {
  AppSettings,
  Attachment,
  ModStatus,
  ShopProfile,
  Vehicle,
  VehicleMod,
} from '@/types/domain';

interface VehicleModsSectionProps {
  vehicle: Vehicle;
  vehicleMods: VehicleMod[];
  shops: ShopProfile[];
  /** Attachments for this vehicle filtered to `entityType === 'vehicle_mod'`. */
  attachments: Attachment[];
  settings: AppSettings;
}

type ModFilter = 'all' | ModStatus;

const STATUS_META: Record<
  ModStatus,
  { label: string; tone: BadgeTone; icon: LucideIcon }
> = {
  installed: { label: 'Installed', tone: 'emerald', icon: CheckCircle2 },
  planned: { label: 'Planned', tone: 'sky', icon: Clock },
  removed: { label: 'Removed', tone: 'slate', icon: Archive },
};

const FILTER_OPTIONS: Array<{ value: ModFilter; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'installed', label: 'Installed' },
  { value: 'planned', label: 'Planned' },
  { value: 'removed', label: 'Removed' },
];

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

function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

/**
 * Vehicle Hub "Mods & Upgrades" section. Visually separated from routine
 * maintenance, with status filters, a spend summary, receipt viewing, and
 * create/edit/delete flows through `getRepositories().vehicleMods`.
 */
export function VehicleModsSection({
  vehicle,
  vehicleMods: mods,
  shops,
  attachments,
  settings,
}: VehicleModsSectionProps) {
  const today = useMemo(() => todayIsoDate(), []);
  const [filter, setFilter] = useState<ModFilter>('all');
  const [modalOpen, setModalOpen] = useState(false);
  const [editingMod, setEditingMod] = useState<VehicleMod | null>(null);
  const [viewerAttachment, setViewerAttachment] = useState<Attachment | null>(null);
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 4500);
    return () => clearTimeout(timer);
  }, [toast]);

  const closeModal = useCallback(() => {
    setModalOpen(false);
    setEditingMod(null);
  }, []);

  const closeViewer = useCallback(() => setViewerAttachment(null), []);

  const openCreate = () => {
    setEditingMod(null);
    setModalOpen(true);
  };

  const openEdit = (mod: VehicleMod) => {
    setEditingMod(mod);
    setModalOpen(true);
  };

  const handleSaved = useCallback((saved: VehicleMod, mode: ModSaveMode) => {
    setModalOpen(false);
    setEditingMod(null);
    setToast(mode === 'updated' ? `“${saved.name}” updated.` : `“${saved.name}” added.`);
  }, []);

  const handleDelete = async (mod: VehicleMod) => {
    setDeletingId(mod.id);
    setDeleteError(null);
    try {
      await getRepositories().vehicleMods.delete(mod.id);
      setConfirmingId(null);
      setToast(`“${mod.name}” deleted.`);
    } catch (err) {
      setDeleteError(getErrorMessage(err, 'Could not delete this mod. Please try again.'));
    } finally {
      setDeletingId(null);
    }
  };

  const counts: Record<ModFilter, number> = {
    all: mods.length,
    installed: mods.filter((mod) => mod.status === 'installed').length,
    planned: mods.filter((mod) => mod.status === 'planned').length,
    removed: mods.filter((mod) => mod.status === 'removed').length,
  };

  const installedTotal = roundMoney(
    mods
      .filter((mod) => mod.status === 'installed')
      .reduce((sum, mod) => sum + (Number.isFinite(mod.cost) ? mod.cost : 0), 0),
  );
  const plannedBudget = roundMoney(
    mods
      .filter((mod) => mod.status === 'planned')
      .reduce((sum, mod) => sum + (Number.isFinite(mod.cost) ? mod.cost : 0), 0),
  );

  const visibleMods =
    filter === 'all' ? mods : mods.filter((mod) => mod.status === filter);

  const editingAttachments = editingMod
    ? attachments.filter(
        (attachment) =>
          attachment.entityType === 'vehicle_mod' && attachment.entityId === editingMod.id,
      )
    : [];

  return (
    <section aria-labelledby="vehicle-mods-heading" className="cc-card overflow-hidden">
      {/* Header */}
      <div className="border-b border-slate-100 px-4 py-4 sm:px-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-pink-50 text-pink-700">
                <Sparkles className="h-4.5 w-4.5" aria-hidden="true" />
              </span>
              <h2
                id="vehicle-mods-heading"
                className="text-base font-semibold tracking-tight text-slate-900"
              >
                Mods &amp; Upgrades
              </h2>
              <Badge tone="violet">Separate from routine maintenance</Badge>
            </div>
            <p className="mt-1 text-sm leading-6 text-slate-600">
              Track aftermarket upgrades, accessories, warranties, and planned builds for{' '}
              {vehicle.name}.
            </p>
          </div>
          <button
            type="button"
            className="cc-btn cc-btn-primary min-h-[40px] shrink-0 px-3.5 text-xs"
            onClick={openCreate}
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            Add Mod
          </button>
        </div>

        {/* Status filter pills */}
        <div
          role="group"
          aria-label="Filter mods by status"
          className="mt-3 flex flex-wrap items-center gap-2"
        >
          {FILTER_OPTIONS.map((option) => {
            const active = filter === option.value;
            return (
              <button
                key={option.value}
                type="button"
                aria-pressed={active}
                onClick={() => {
                  setFilter(option.value);
                  setConfirmingId(null);
                  setDeleteError(null);
                }}
                className={`inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 rounded-full border px-3 text-xs font-semibold transition-colors ${
                  active
                    ? 'border-sky-700 bg-sky-700 text-white shadow-sm'
                    : 'border-slate-300 bg-white text-slate-700 hover:border-sky-300 hover:bg-sky-50 hover:text-sky-800'
                }`}
              >
                {option.label}
                <span
                  className={`rounded-full px-1.5 text-[11px] font-bold tabular-nums ${
                    active ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-600'
                  }`}
                >
                  {counts[option.value]}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Summary strip */}
      <dl className="grid grid-cols-1 gap-2 border-b border-slate-100 bg-slate-50/70 px-4 py-3 sm:grid-cols-3 sm:gap-3 sm:px-5">
        <div className="flex items-baseline justify-between gap-2 sm:block">
          <dt className="text-[11px] font-semibold tracking-wide text-slate-500 uppercase">
            Installed Mods Total
          </dt>
          <dd className="text-lg font-bold tracking-tight text-slate-900 tabular-nums">
            {formatCurrency(installedTotal, settings)}
          </dd>
        </div>
        <div className="flex items-baseline justify-between gap-2 sm:block">
          <dt className="text-[11px] font-semibold tracking-wide text-slate-500 uppercase">
            Planned Budget
          </dt>
          <dd className="text-lg font-bold tracking-tight text-slate-900 tabular-nums">
            {formatCurrency(plannedBudget, settings)}
          </dd>
        </div>
        <div className="flex items-baseline justify-between gap-2 sm:block">
          <dt className="text-[11px] font-semibold tracking-wide text-slate-500 uppercase">
            Installed Count
          </dt>
          <dd className="text-lg font-bold tracking-tight text-slate-900 tabular-nums">
            {counts.installed}
          </dd>
        </div>
      </dl>

      {/* Mod cards */}
      {mods.length === 0 ? (
        <div className="px-5 py-10 text-center">
          <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-pink-50 text-pink-700">
            <Sparkles className="h-5 w-5" aria-hidden="true" />
          </span>
          <h3 className="mt-3 text-sm font-semibold text-slate-900">No mods &amp; upgrades yet</h3>
          <p className="mx-auto mt-1 max-w-sm text-sm leading-6 text-slate-600">
            Add window tint, wheels, audio, lighting, or planned builds here. Mods are tracked
            separately from routine maintenance and only counted in cost analytics when you include
            them.
          </p>
          <button
            type="button"
            className="cc-btn cc-btn-secondary mt-4"
            onClick={openCreate}
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            Add Mod
          </button>
        </div>
      ) : visibleMods.length === 0 ? (
        <div className="px-5 py-8 text-center">
          <p className="text-sm font-medium text-slate-700">
            No {filter} mods yet.
          </p>
          <button
            type="button"
            className="cc-btn cc-btn-secondary mt-3 min-h-[40px] px-3 text-xs"
            onClick={() => setFilter('all')}
          >
            Show all mods
          </button>
        </div>
      ) : (
        <ul className="space-y-3 p-4 sm:p-5">
          {visibleMods.map((mod) => {
            const statusMeta = STATUS_META[mod.status];
            const StatusIcon = statusMeta.icon;
            const modAttachments = attachments.filter(
              (attachment) =>
                attachment.entityType === 'vehicle_mod' && attachment.entityId === mod.id,
            );
            const linkedShop = mod.shopId
              ? (shops.find((shop) => shop.id === mod.shopId) ?? null)
              : null;
            const shopLabel =
              mod.shopName?.trim() || linkedShop?.name || (mod.shopId ? 'View shop' : '');
            const warrantyActive = mod.warrantyUntil ? mod.warrantyUntil >= today : false;
            const confirming = confirmingId === mod.id;
            const deleting = deletingId === mod.id;

            return (
              <li
                key={mod.id}
                className="rounded-xl border border-slate-200 bg-slate-50/50 p-3.5 sm:p-4"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <h3 className="min-w-0 text-sm font-semibold break-words text-slate-900">
                        {mod.name}
                      </h3>
                      <Badge tone="violet">
                        {MOD_CATEGORY_LABELS[mod.category] ?? 'Other'}
                      </Badge>
                      <Badge tone={statusMeta.tone} icon={StatusIcon}>
                        {statusMeta.label}
                      </Badge>
                    </div>

                    <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1.5 text-xs text-slate-600">
                      <span className="inline-flex items-center gap-1">
                        <CalendarDays className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
                        <span className="tabular-nums">{formatDateLabel(mod.date)}</span>
                      </span>

                      {mod.odometer != null ? (
                        <span className="inline-flex items-center gap-1 tabular-nums">
                          <Gauge className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
                          {formatDistance(mod.odometer, vehicle.distanceUnit)}
                        </span>
                      ) : null}

                      {mod.isDiy ? (
                        <Badge tone="emerald" icon={Hammer}>
                          DIY
                        </Badge>
                      ) : mod.shopId ? (
                        <Link
                          href={`/shops?shopId=${encodeURIComponent(mod.shopId)}`}
                          className="cc-chip max-w-full min-h-[28px] border-sky-200 bg-sky-50 text-sky-800 transition hover:border-sky-300 hover:bg-sky-100"
                          title="Open shop profile"
                        >
                          <Store className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                          <span className="max-w-[12rem] truncate">{shopLabel}</span>
                        </Link>
                      ) : shopLabel ? (
                        <span className="cc-chip max-w-full border-sky-200 bg-sky-50 text-sky-800">
                          <Store className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                          <span className="max-w-[12rem] truncate">{shopLabel}</span>
                        </span>
                      ) : null}

                      {mod.warrantyUntil ? (
                        <Badge
                          tone={warrantyActive ? 'emerald' : 'amber'}
                          icon={ShieldCheck}
                        >
                          {warrantyActive ? 'Warranty to ' : 'Warranty ended '}
                          {formatDateLabel(mod.warrantyUntil)}
                        </Badge>
                      ) : null}
                    </div>
                  </div>

                  <p className="shrink-0 text-base font-bold tracking-tight text-slate-900 tabular-nums">
                    {formatCurrency(mod.cost, settings)}
                  </p>
                </div>

                {mod.notes?.trim() ? (
                  <p className="mt-2.5 rounded-lg bg-white px-3 py-2 text-xs leading-5 whitespace-pre-line text-slate-600 ring-1 ring-slate-100">
                    {mod.notes}
                  </p>
                ) : null}

                {/* Footer: receipt chips + actions */}
                <div className="mt-3 flex flex-col gap-2 border-t border-slate-200/70 pt-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                    {modAttachments.length > 0 ? (
                      modAttachments.map((attachment) => (
                        <button
                          key={attachment.id}
                          type="button"
                          onClick={() => setViewerAttachment(attachment)}
                          className="inline-flex min-h-[36px] max-w-full cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:border-sky-300 hover:bg-sky-50 hover:text-sky-900"
                          aria-label={`View receipt ${attachment.fileName}`}
                          title={`View ${attachment.fileName}`}
                        >
                          <Paperclip className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
                          <span className="max-w-[10rem] truncate">{attachment.fileName}</span>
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
                      onClick={() => openEdit(mod)}
                      aria-label={`Edit mod ${mod.name}`}
                    >
                      <Pencil className="h-4 w-4" aria-hidden="true" />
                      Edit
                    </button>
                    <button
                      type="button"
                      className="cc-btn cc-btn-ghost min-h-[40px] px-2.5 text-xs text-rose-700 hover:bg-rose-50 hover:text-rose-800"
                      onClick={() => {
                        setConfirmingId(mod.id);
                        setDeleteError(null);
                      }}
                      aria-label={`Delete mod ${mod.name}`}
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
                    aria-label={`Delete ${mod.name}`}
                    className="mt-3 rounded-xl border border-rose-200 bg-rose-50 p-3"
                  >
                    <p className="text-sm font-medium text-rose-900">
                      Delete “{mod.name}”?
                    </p>
                    <p className="mt-0.5 text-xs leading-5 text-rose-800">
                      This also removes any attached receipts. This cannot be undone.
                    </p>
                    {deleteError ? (
                      <p role="alert" className="cc-error">
                        <CircleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span className="min-w-0">{deleteError}</span>
                      </p>
                    ) : null}
                    <div className="mt-2.5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                      <button
                        type="button"
                        className="cc-btn cc-btn-secondary min-h-[40px] px-3 text-xs"
                        onClick={() => {
                          setConfirmingId(null);
                          setDeleteError(null);
                        }}
                        disabled={deleting}
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        className="cc-btn cc-btn-danger min-h-[40px] px-3 text-xs"
                        onClick={() => void handleDelete(mod)}
                        disabled={deleting}
                      >
                        {deleting ? (
                          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                        ) : (
                          <Trash2 className="h-4 w-4" aria-hidden="true" />
                        )}
                        {deleting ? 'Deleting…' : 'Delete Mod'}
                      </button>
                    </div>
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}

      {/* Create / edit modal */}
      {modalOpen ? (
        <ModFormModal
          key={editingMod?.id ?? 'new-mod'}
          open
          onClose={closeModal}
          vehicle={vehicle}
          settings={settings}
          shops={shops}
          mod={editingMod}
          existingAttachments={editingAttachments}
          onSaved={handleSaved}
        />
      ) : null}

      {/* Receipt viewer */}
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
    </section>
  );
}
