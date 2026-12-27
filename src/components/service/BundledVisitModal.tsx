'use client';

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from 'react';
import {
  CheckCircle2,
  CircleAlert,
  Hammer,
  Info,
  Loader2,
  Package,
  Paperclip,
  Plus,
  Store,
  Trash2,
  TrendingDown,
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
import { evaluateVehicleMaintenance } from '@/lib/domain/reminder-engine';
import { getRepositories } from '@/lib/repositories';
import { isValidIsoDate } from '@/lib/validation/schemas';
import { Badge, StatusBadge } from '@/components/ui/StatusBadge';
import type {
  AppSettings,
  Attachment,
  BundledServiceVisitInput,
  MaintenanceCategory,
  MaintenanceItem,
  PartInventoryItem,
  ReminderStatus,
  ServiceLogItem,
  ServiceLogWithDetails,
  ShopProfile,
  Vehicle,
} from '@/types/domain';

export type BundledVisitSaveMode = 'created' | 'updated';

interface BundledVisitModalProps {
  open: boolean;
  onClose: () => void;
  vehicles: Vehicle[];
  /** All maintenance items (active items for the chosen vehicle become checklist rows). */
  maintenanceItems: MaintenanceItem[];
  settings: AppSettings;
  /** When provided the modal edits this visit; otherwise it creates a new one. */
  existing?: ServiceLogWithDetails | null;
  /** Attachments already stored for the visit being edited (shown with a remove toggle). */
  existingAttachments?: Attachment[];
  /** Preselected vehicle when creating a new visit. */
  defaultVehicleId?: string;
  /** Optional maintenance item to pre-check when creating a new visit. */
  defaultMaintenanceItemId?: string;
  /** Saved shop profiles for the Shop / Mechanic picker. */
  shops?: ShopProfile[];
  /** Parts inventory available for the "Use Parts from Shelf" picker. */
  partsInventory?: PartInventoryItem[];
  onSaved?: (visit: ServiceLogWithDetails, mode: BundledVisitSaveMode) => void;
}

const CATEGORY_LABELS: Record<MaintenanceCategory, string> = {
  fluid: 'Fluid',
  filter: 'Filter',
  brakes: 'Brakes',
  tires: 'Tires',
  electrical: 'Electrical',
  engine: 'Engine',
  drivetrain: 'Drivetrain',
  inspection: 'Inspection',
  other: 'Other',
};

const STATUS_RANK: Record<ReminderStatus, number> = { OVERDUE: 0, DUE_SOON: 1, OK: 2 };

const MAX_NEW_ATTACHMENTS = 20;

const HELP_BANNER =
  'Checking items automatically updates their Last Done Date & Odometer and advances your vehicle odometer if higher.';

interface ScheduledRow {
  key: string;
  maintenanceItemId: string | null;
  name: string;
  category: MaintenanceCategory | null;
  status: ReminderStatus | null;
  existingItemId?: string;
  checked: boolean;
  partsCost: string;
  laborCost: string;
}

interface RepairRow {
  key: string;
  existingItemId?: string;
  name: string;
  partsCost: string;
  laborCost: string;
  notes: string;
  /** Set when the repair row was auto-added from the parts shelf. */
  shelfPartId?: string;
}

interface ChosenShelfPart {
  partId: string;
  quantityUsed: number;
}

interface NewFilePayload {
  key: string;
  fileName: string;
  mimeType: string;
  size: number;
  blob: Blob;
}

type VisitErrors = Record<string, string>;

// ---------------------------------------------------------------------------
// Pure helpers
// ---------------------------------------------------------------------------

function findInitialVehicle(
  vehicles: Vehicle[],
  existing: ServiceLogWithDetails | null | undefined,
  defaultVehicleId?: string,
): Vehicle | null {
  if (existing) return vehicles.find((vehicle) => vehicle.id === existing.log.vehicleId) ?? null;
  return vehicles.find((vehicle) => vehicle.id === defaultVehicleId) ?? vehicles[0] ?? null;
}

/**
 * Builds the scheduled maintenance checklist for a vehicle, overlaying the
 * existing visit's scheduled line items when editing. Scheduled items whose
 * maintenance item is no longer active are preserved as "off-schedule" rows so
 * an edit never silently drops them.
 */
function buildScheduledRows(
  vehicle: Vehicle | null,
  maintenanceItems: MaintenanceItem[],
  settings: AppSettings,
  today: string,
  existing: ServiceLogWithDetails | null | undefined,
  preselectedMaintenanceItemId?: string,
): ScheduledRow[] {
  if (!vehicle) return [];

  const activeItems = maintenanceItems.filter(
    (item) => item.vehicleId === vehicle.id && item.isActive,
  );
  const evaluations = evaluateVehicleMaintenance(activeItems, vehicle, settings, today);

  const existingByMaintenanceId = new Map<string, ServiceLogItem>();
  if (existing) {
    for (const item of existing.items) {
      if (item.itemType === 'scheduled' && item.maintenanceItemId) {
        existingByMaintenanceId.set(item.maintenanceItemId, item);
      }
    }
  }

  const rows: ScheduledRow[] = [];
  for (const evaluation of evaluations) {
    const item = evaluation.item;
    const existingItem = existingByMaintenanceId.get(item.id);
    const checked = existingItem != null || (!existing && item.id === preselectedMaintenanceItemId);
    rows.push({
      key: item.id,
      maintenanceItemId: item.id,
      name: item.name,
      category: item.category,
      status: evaluation.status,
      ...(existingItem ? { existingItemId: existingItem.id } : {}),
      checked,
      partsCost: existingItem ? String(existingItem.partsCost) : '',
      laborCost: existingItem ? String(existingItem.laborCost) : '',
    });
  }

  rows.sort((a, b) => {
    const rank = STATUS_RANK[a.status ?? 'OK'] - STATUS_RANK[b.status ?? 'OK'];
    if (rank !== 0) return rank;
    return a.name.localeCompare(b.name);
  });

  if (existing) {
    const activeKeys = new Set(rows.map((row) => row.key));
    for (const item of existing.items) {
      if (item.itemType !== 'scheduled') continue;
      if (item.maintenanceItemId && activeKeys.has(item.maintenanceItemId)) continue;
      rows.push({
        key: `existing-${item.id}`,
        maintenanceItemId: item.maintenanceItemId ?? null,
        name: item.name,
        category: null,
        status: null,
        existingItemId: item.id,
        checked: true,
        partsCost: String(item.partsCost),
        laborCost: String(item.laborCost),
      });
    }
  }

  return rows;
}

function buildRepairRows(existing: ServiceLogWithDetails | null | undefined): RepairRow[] {
  if (!existing) return [];
  return existing.items
    .filter((item) => item.itemType === 'repair')
    .map((item) => ({
      key: `existing-${item.id}`,
      existingItemId: item.id,
      name: item.name,
      partsCost: String(item.partsCost),
      laborCost: String(item.laborCost),
      notes: item.notes ?? '',
    }));
}

/** Parses a cost input; blank counts as 0, invalid/negative values return NaN. */
function parseCost(raw: string): number {
  const trimmed = raw.trim();
  if (trimmed === '') return 0;
  const value = Number(trimmed);
  if (!Number.isFinite(value) || value < 0) return Number.NaN;
  return value;
}

function safeCost(raw: string): number {
  const value = parseCost(raw);
  return Number.isNaN(value) ? 0 : value;
}

function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function formatQuantity(value: number): string {
  const safe = Number.isFinite(value) ? value : 0;
  return safe.toLocaleString('en-US', { maximumFractionDigits: 3 });
}

function removeError(errors: VisitErrors, id: string): VisitErrors {
  if (!(id in errors)) return errors;
  const next = { ...errors };
  delete next[id];
  return next;
}

function removeErrorsWithPrefix(errors: VisitErrors, prefix: string): VisitErrors {
  const keys = Object.keys(errors).filter((key) => key === prefix || key.startsWith(prefix));
  if (keys.length === 0) return errors;
  const next = { ...errors };
  for (const key of keys) delete next[key];
  return next;
}

function FieldError({ id, message }: { id: string; message: string }) {
  return (
    <p id={`${id}-error`} role="alert" className="cc-error">
      <CircleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span className="min-w-0">{message}</span>
    </p>
  );
}

function MoneyInput({
  id,
  label,
  value,
  currencySymbol,
  onChange,
  error,
  disabled,
}: {
  id: string;
  label: string;
  value: string;
  currencySymbol: string;
  onChange: (value: string) => void;
  error?: string;
  disabled: boolean;
}) {
  return (
    <div className="min-w-0">
      <label htmlFor={id} className="cc-label text-xs">
        {label}
      </label>
      <div className="relative">
        <span
          className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-sm text-slate-500"
          aria-hidden="true"
        >
          {currencySymbol}
        </span>
        <input
          id={id}
          type="number"
          inputMode="decimal"
          step="0.01"
          min={0}
          className="cc-input pl-9 tabular-nums"
          placeholder="0.00"
          value={value}
          onChange={(event) => onChange(event.target.value)}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : undefined}
          disabled={disabled}
        />
      </div>
      {error ? <FieldError id={id} message={error} /> : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Modal
// ---------------------------------------------------------------------------

/**
 * Bundled PMS Visit Logger — the flagship "1 visit clears multiple tasks" flow.
 *
 * One save atomically records the visit, every scheduled task checked (and
 * advances each maintenance item's last-done baseline), ad-hoc repairs, new
 * receipt attachments, removed attachments, and the vehicle odometer.
 */
export function BundledVisitModal({
  open,
  onClose,
  vehicles,
  maintenanceItems,
  settings,
  existing = null,
  existingAttachments = [],
  defaultVehicleId,
  defaultMaintenanceItemId,
  shops = [],
  partsInventory = [],
  onSaved,
}: BundledVisitModalProps) {
  const isEdit = Boolean(existing);
  const panelRef = useRef<HTMLDivElement>(null);
  const submittingRef = useRef(false);
  const repairCounterRef = useRef(0);
  const fileCounterRef = useRef(0);

  const today = useMemo(() => todayIsoDate(), []);

  const [vehicleId, setVehicleId] = useState<string>(
    () => findInitialVehicle(vehicles, existing, defaultVehicleId)?.id ?? '',
  );
  const [date, setDate] = useState<string>(() => existing?.log.date ?? today);
  const [odometer, setOdometer] = useState<string>(() => {
    if (existing) return String(existing.log.odometer);
    const vehicle = findInitialVehicle(vehicles, null, defaultVehicleId);
    return vehicle ? String(vehicle.currentOdometer) : '';
  });
  const [title, setTitle] = useState<string>(() => existing?.log.title ?? '');
  const [isDiy, setIsDiy] = useState<boolean>(() => existing?.log.isDiy ?? false);
  const [shopName, setShopName] = useState<string>(() => existing?.log.shopName ?? '');
  const [warrantyExpiryDate, setWarrantyExpiryDate] = useState<string>(
    () => existing?.log.warrantyExpiryDate ?? '',
  );
  const [notes, setNotes] = useState<string>(() => existing?.log.notes ?? '');
  const [shopId, setShopId] = useState<string | null>(() => existing?.log.shopId ?? null);
  const [estimatedShopCost, setEstimatedShopCost] = useState<string>(() =>
    existing?.log.estimatedShopCost != null ? String(existing.log.estimatedShopCost) : '',
  );
  const [chosenParts, setChosenParts] = useState<ChosenShelfPart[]>(() =>
    (existing?.log.partsUsed ?? []).map((usage) => ({
      partId: usage.partId,
      quantityUsed: usage.quantityUsed,
    })),
  );
  const [selectedPartId, setSelectedPartId] = useState('');
  const [partQty, setPartQty] = useState('1');
  const [addPartLineItem, setAddPartLineItem] = useState(true);
  const [partPickerError, setPartPickerError] = useState<string | null>(null);
  const [savingShop, setSavingShop] = useState(false);
  const [shopSaveError, setShopSaveError] = useState<string | null>(null);
  const [shopSavedMessage, setShopSavedMessage] = useState<string | null>(null);

  const [scheduledRows, setScheduledRows] = useState<ScheduledRow[]>(() => {
    const vehicle = findInitialVehicle(vehicles, existing, defaultVehicleId);
    return buildScheduledRows(
      vehicle,
      maintenanceItems,
      settings,
      today,
      existing,
      defaultMaintenanceItemId,
    );
  });
  const [repairRows, setRepairRows] = useState<RepairRow[]>(() => buildRepairRows(existing));

  const [removedAttachmentIds, setRemovedAttachmentIds] = useState<string[]>([]);
  const [newFiles, setNewFiles] = useState<NewFilePayload[]>([]);
  const [attachmentError, setAttachmentError] = useState<string | null>(null);

  const [errors, setErrors] = useState<VisitErrors>({});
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

  if (!open) return null;

  const selectedVehicle = vehicles.find((vehicle) => vehicle.id === vehicleId) ?? null;
  const unit = selectedVehicle?.distanceUnit ?? settings.defaultDistanceUnit;
  const checkedScheduled = scheduledRows.filter((row) => row.checked);
  const lineItemCount = checkedScheduled.length + repairRows.length;

  const partsSubtotal = roundMoney(
    checkedScheduled.reduce((sum, row) => sum + safeCost(row.partsCost), 0) +
      repairRows.reduce((sum, row) => sum + safeCost(row.partsCost), 0),
  );
  const laborSubtotal = roundMoney(
    checkedScheduled.reduce((sum, row) => sum + safeCost(row.laborCost), 0) +
      repairRows.reduce((sum, row) => sum + safeCost(row.laborCost), 0),
  );
  const grandTotal = roundMoney(partsSubtotal + laborSubtotal);

  // Saved shop picker + save-as-profile state.
  const sortedShops = [...shops].sort((a, b) => {
    if (a.isFavorite !== b.isFavorite) return a.isFavorite ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
  const trimmedShopName = shopName.trim();
  const matchingSavedShop = trimmedShopName
    ? (shops.find(
        (shop) => shop.name.trim().toLowerCase() === trimmedShopName.toLowerCase(),
      ) ?? null)
    : null;
  const canSaveShopProfile =
    !isDiy && trimmedShopName.length > 0 && !shopId && !matchingSavedShop;

  // DIY estimated shop quote.
  const trimmedEstimate = estimatedShopCost.trim();
  const parsedEstimate = trimmedEstimate === '' ? null : Number(trimmedEstimate);
  const estimateIsValid =
    parsedEstimate !== null && Number.isFinite(parsedEstimate) && parsedEstimate >= 0;
  const estimatedSavings =
    isDiy && estimateIsValid && parsedEstimate !== null && parsedEstimate > grandTotal
      ? roundMoney(parsedEstimate - grandTotal)
      : null;

  // Parts shelf picker state.
  const existingPartUsage = new Map<string, number>();
  for (const usage of existing?.log.partsUsed ?? []) {
    const previousQty = existingPartUsage.get(usage.partId) ?? 0;
    existingPartUsage.set(usage.partId, previousQty + usage.quantityUsed);
  }
  const chosenQtyByPart = new Map<string, number>();
  for (const chosen of chosenParts) {
    const previousQty = chosenQtyByPart.get(chosen.partId) ?? 0;
    chosenQtyByPart.set(chosen.partId, previousQty + chosen.quantityUsed);
  }
  const eligibleParts = partsInventory.filter(
    (part) => !part.vehicleId || part.vehicleId === selectedVehicle?.id,
  );
  const getPartVisitStock = (part: PartInventoryItem): number => {
    const existingQty = existingPartUsage.get(part.id) ?? 0;
    return Math.max(0, Math.round((part.quantity + existingQty) * 1000) / 1000);
  };
  const getPartRemainingStock = (part: PartInventoryItem): number => {
    const existingQty = existingPartUsage.get(part.id) ?? 0;
    const chosenQty = chosenQtyByPart.get(part.id) ?? 0;
    return Math.max(0, Math.round((part.quantity + existingQty - chosenQty) * 1000) / 1000);
  };
  const chosenPartDetails = chosenParts.map((chosen) => {
    const part = partsInventory.find((item) => item.id === chosen.partId) ?? null;
    const snapshot =
      existing?.log.partsUsed?.find((usage) => usage.partId === chosen.partId) ?? null;
    const name = part?.name ?? snapshot?.partName ?? 'Removed part';
    const unit = part?.unit ?? snapshot?.unit ?? 'pcs';
    const unitCost = part?.unitCost ?? snapshot?.unitCost ?? 0;
    return {
      ...chosen,
      name,
      unit,
      totalCost: roundMoney(chosen.quantityUsed * unitCost),
    };
  });

  const handleClose = () => {
    if (submittingRef.current) return;
    onClose();
  };

  const clearVisitError = (id: string) => setErrors((previous) => removeError(previous, id));

  const handleModeChange = (nextIsDiy: boolean) => {
    if (nextIsDiy === isDiy) return;
    setIsDiy(nextIsDiy);
    setErrors((previous) => removeError(previous, 'visit-estimated-shop-cost'));
    setSubmitError(null);
    if (!nextIsDiy) setEstimatedShopCost('');
  };

  const handleSavedShopChange = (nextShopId: string) => {
    setShopSavedMessage(null);
    setShopSaveError(null);
    clearVisitError('visit-shop');
    if (!nextShopId) {
      const previousShop = shopId ? (shops.find((shop) => shop.id === shopId) ?? null) : null;
      setShopId(null);
      if (previousShop && shopName.trim() === previousShop.name.trim()) {
        setShopName('');
      }
      return;
    }
    const shop = shops.find((item) => item.id === nextShopId) ?? null;
    setShopId(nextShopId);
    if (shop) setShopName(shop.name);
  };

  const handleShopNameChange = (value: string) => {
    setShopName(value);
    clearVisitError('visit-shop');
    setShopSaveError(null);
    setShopSavedMessage(null);
    if (shopId) {
      const linkedShop = shops.find((shop) => shop.id === shopId) ?? null;
      if (!linkedShop || value.trim() !== linkedShop.name.trim()) {
        setShopId(null);
      }
    }
  };

  const handleSaveShopProfile = async () => {
    const name = shopName.trim();
    if (!name || savingShop) return;
    if (name.length > 200) {
      setErrors((previous) => ({
        ...previous,
        'visit-shop': 'Keep the shop name to 200 characters or fewer.',
      }));
      return;
    }
    setSavingShop(true);
    setShopSaveError(null);
    setShopSavedMessage(null);
    try {
      const created = await getRepositories().shops.create({ name, isFavorite: false });
      setShopId(created.id);
      setShopName(created.name);
      setShopSavedMessage(`Saved “${created.name}” to your Shops directory.`);
    } catch (err) {
      setShopSaveError(
        getErrorMessage(err, 'Could not save this shop profile. Please try again.'),
      );
    } finally {
      setSavingShop(false);
    }
  };

  const handleAddShelfPart = () => {
    setPartPickerError(null);
    const part = eligibleParts.find((item) => item.id === selectedPartId) ?? null;
    if (!part) {
      setPartPickerError('Choose a part from your shelf.');
      return;
    }
    const trimmedQty = partQty.trim();
    const parsedQty = trimmedQty === '' ? Number.NaN : Number(trimmedQty);
    if (!Number.isFinite(parsedQty) || parsedQty <= 0) {
      setPartPickerError('Enter a quantity greater than 0.');
      return;
    }
    const qty = Math.round(parsedQty * 1000) / 1000;
    if (qty <= 0) {
      setPartPickerError('Enter a quantity greater than 0.');
      return;
    }
    const remaining = getPartRemainingStock(part);
    if (qty > remaining + 1e-9) {
      setPartPickerError(
        remaining <= 0
          ? `No stock left for ${part.name} on this visit.`
          : `Only ${formatQuantity(remaining)} ${part.unit} of ${part.name} available.`,
      );
      return;
    }

    setChosenParts((previous) => {
      const existingChosen = previous.find((entry) => entry.partId === part.id);
      if (existingChosen) {
        return previous.map((entry) =>
          entry.partId === part.id
            ? {
                ...entry,
                quantityUsed:
                  Math.round((entry.quantityUsed + qty) * 1000) / 1000,
              }
            : entry,
        );
      }
      return [...previous, { partId: part.id, quantityUsed: qty }];
    });

    if (addPartLineItem) {
      repairCounterRef.current += 1;
      const key = `new-repair-${repairCounterRef.current}`;
      const partsCost = roundMoney(qty * part.unitCost);
      setRepairRows((previous) => [
        ...previous,
        {
          key,
          name: part.name,
          partsCost: String(partsCost),
          laborCost: '0',
          notes: '',
          shelfPartId: part.id,
        },
      ]);
      setErrors((previous) => removeError(previous, 'visit-items'));
    }

    setSelectedPartId('');
    setPartQty('1');
  };

  const handleRemoveShelfPart = (partId: string) => {
    setChosenParts((previous) => previous.filter((entry) => entry.partId !== partId));
    setRepairRows((previous) => previous.filter((row) => row.shelfPartId !== partId));
    setPartPickerError(null);
  };

  const handleVehicleChange = (nextVehicleId: string) => {
    if (isEdit) return;
    setVehicleId(nextVehicleId);
    const nextVehicle = vehicles.find((vehicle) => vehicle.id === nextVehicleId) ?? null;
    setOdometer(nextVehicle ? String(nextVehicle.currentOdometer) : '');
    setScheduledRows(
      buildScheduledRows(nextVehicle, maintenanceItems, settings, today, null, defaultMaintenanceItemId),
    );
    setSelectedPartId('');
    setPartQty('1');
    setPartPickerError(null);
    setChosenParts([]);
    setRepairRows((previous) => previous.filter((row) => !row.shelfPartId));
    setErrors({});
    setSubmitError(null);
  };

  const toggleScheduledRow = (key: string, checked: boolean) => {
    setScheduledRows((previous) =>
      previous.map((row) => (row.key === key ? { ...row, checked } : row)),
    );
    setErrors((previous) => removeError(previous, 'visit-items'));
  };

  const updateScheduledCost = (key: string, field: 'partsCost' | 'laborCost', value: string) => {
    setScheduledRows((previous) =>
      previous.map((row) => (row.key === key ? { ...row, [field]: value } : row)),
    );
    const fieldSuffix = field === 'partsCost' ? 'parts' : 'labor';
    clearVisitError(`visit-sched-${key}-${fieldSuffix}`);
  };

  const addRepairRow = () => {
    repairCounterRef.current += 1;
    const key = `new-repair-${repairCounterRef.current}`;
    setRepairRows((previous) => [
      ...previous,
      { key, name: '', partsCost: '', laborCost: '', notes: '' },
    ]);
    setErrors((previous) => removeError(previous, 'visit-items'));
  };

  const updateRepairRow = (
    key: string,
    field: 'name' | 'partsCost' | 'laborCost' | 'notes',
    value: string,
  ) => {
    setRepairRows((previous) =>
      previous.map((row) => (row.key === key ? { ...row, [field]: value } : row)),
    );
    const suffix =
      field === 'partsCost' ? 'parts' : field === 'laborCost' ? 'labor' : field;
    clearVisitError(`visit-repair-${key}-${suffix}`);
  };

  const removeRepairRow = (key: string) => {
    setRepairRows((previous) => previous.filter((row) => row.key !== key));
    setErrors((previous) => removeErrorsWithPrefix(previous, `visit-repair-${key}-`));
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
        `You can attach up to ${MAX_NEW_ATTACHMENTS} new files per visit. ${accepted.length - room} ${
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

    const nextErrors: VisitErrors = {};

    if (!selectedVehicle) nextErrors['visit-vehicle'] = 'Choose a vehicle for this visit.';
    if (!date || !isValidIsoDate(date)) nextErrors['visit-date'] = 'Choose a valid date.';

    const odometerValue = Number(odometer.trim());
    if (odometer.trim() === '' || !Number.isFinite(odometerValue)) {
      nextErrors['visit-odometer'] = 'Enter the odometer reading at this visit.';
    } else if (odometerValue < 0) {
      nextErrors['visit-odometer'] = 'Odometer reading cannot be negative.';
    }

    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      nextErrors['visit-title'] = 'Give this visit a title, like “10,000 km PMS”.';
    } else if (trimmedTitle.length > 200) {
      nextErrors['visit-title'] = 'Keep the title to 200 characters or fewer.';
    }

    if (shopName.trim().length > 200) {
      nextErrors['visit-shop'] = 'Keep the shop name to 200 characters or fewer.';
    }
    if (warrantyExpiryDate.trim() !== '' && !isValidIsoDate(warrantyExpiryDate.trim())) {
      nextErrors['visit-warranty'] = 'Enter a valid warranty expiry date.';
    }
    if (isDiy) {
      const trimmedEstimateValue = estimatedShopCost.trim();
      if (trimmedEstimateValue !== '') {
        const value = Number(trimmedEstimateValue);
        if (!Number.isFinite(value) || value < 0) {
          nextErrors['visit-estimated-shop-cost'] =
            'Enter a valid estimated shop quote of 0 or more.';
        }
      }
    }
    if (notes.trim().length > 4000) {
      nextErrors['visit-notes'] = 'Notes must be 4,000 characters or fewer.';
    }

    const checked = scheduledRows.filter((row) => row.checked);
    if (checked.length === 0 && repairRows.length === 0) {
      nextErrors['visit-items'] =
        'Add at least one line item — check a scheduled maintenance item or add a repair.';
    }

    for (const row of checked) {
      if (Number.isNaN(parseCost(row.partsCost))) {
        nextErrors[`visit-sched-${row.key}-parts`] = 'Enter a cost of 0 or more.';
      }
      if (Number.isNaN(parseCost(row.laborCost))) {
        nextErrors[`visit-sched-${row.key}-labor`] = 'Enter a cost of 0 or more.';
      }
    }

    for (const row of repairRows) {
      const name = row.name.trim();
      if (!name) {
        nextErrors[`visit-repair-${row.key}-name`] = 'Repair item name is required.';
      } else if (name.length > 200) {
        nextErrors[`visit-repair-${row.key}-name`] = 'Keep the name to 200 characters or fewer.';
      }
      if (Number.isNaN(parseCost(row.partsCost))) {
        nextErrors[`visit-repair-${row.key}-parts`] = 'Enter a cost of 0 or more.';
      }
      if (Number.isNaN(parseCost(row.laborCost))) {
        nextErrors[`visit-repair-${row.key}-labor`] = 'Enter a cost of 0 or more.';
      }
      if (row.notes.trim().length > 2000) {
        nextErrors[`visit-repair-${row.key}-notes`] = 'Keep notes to 2,000 characters or fewer.';
      }
    }

    const firstErrorId = Object.keys(nextErrors)[0];
    if (firstErrorId) {
      setErrors(nextErrors);
      setSubmitError(null);
      if (typeof document !== 'undefined') {
        const targetId = firstErrorId === 'visit-items' ? 'visit-items-section' : firstErrorId;
        const element = document.getElementById(targetId);
        if (element) {
          element.focus({ preventScroll: true });
          if (typeof element.scrollIntoView === 'function') {
            element.scrollIntoView({ block: 'center', behavior: 'smooth' });
          }
        }
      }
      return;
    }

    if (!selectedVehicle) return;

    setErrors({});
    setSubmitError(null);
    setSubmitting(true);
    submittingRef.current = true;

    const items: BundledServiceVisitInput['items'] = [
      ...checked.map((row) => ({
        ...(row.existingItemId ? { id: row.existingItemId } : {}),
        maintenanceItemId: row.maintenanceItemId,
        itemType: 'scheduled' as const,
        name: row.name,
        partsCost: roundMoney(safeCost(row.partsCost)),
        laborCost: roundMoney(safeCost(row.laborCost)),
      })),
      ...repairRows.map((row) => ({
        ...(row.existingItemId ? { id: row.existingItemId } : {}),
        maintenanceItemId: null,
        itemType: 'repair' as const,
        name: row.name.trim(),
        partsCost: roundMoney(safeCost(row.partsCost)),
        laborCost: roundMoney(safeCost(row.laborCost)),
        ...(row.notes.trim() ? { notes: row.notes.trim() } : {}),
      })),
    ];

    const trimmedEstimateInput = estimatedShopCost.trim();
    const parsedEstimateInput =
      trimmedEstimateInput === '' ? null : Number(trimmedEstimateInput);
    const estimatedShopCostPayload =
      isDiy &&
      parsedEstimateInput !== null &&
      Number.isFinite(parsedEstimateInput) &&
      parsedEstimateInput >= 0
        ? roundMoney(parsedEstimateInput)
        : null;

    const input: BundledServiceVisitInput = {
      ...(existing ? { id: existing.log.id } : {}),
      vehicleId: selectedVehicle.id,
      date,
      odometer: odometerValue,
      title: trimmedTitle,
      isDiy,
      ...(isDiy ? {} : shopName.trim() ? { shopName: shopName.trim() } : {}),
      shopId: isDiy ? null : shopId,
      estimatedShopCost: estimatedShopCostPayload,
      partsUsed: chosenParts.map((entry) => ({
        partId: entry.partId,
        quantityUsed: entry.quantityUsed,
      })),
      warrantyExpiryDate: warrantyExpiryDate.trim() || null,
      ...(notes.trim() ? { notes: notes.trim() } : {}),
      items,
      ...(newFiles.length > 0
        ? {
            newAttachments: newFiles.map((file) => ({
              fileName: file.fileName,
              mimeType: file.mimeType,
              size: file.size,
              blob: file.blob,
            })),
          }
        : {}),
      ...(removedAttachmentIds.length > 0 ? { removeAttachmentIds: removedAttachmentIds } : {}),
    };

    try {
      const saved = await getRepositories().serviceLogs.saveBundledVisit(input);
      onSaved?.(saved, isEdit ? 'updated' : 'created');
    } catch (err) {
      setSubmitError(getErrorMessage(err, 'Could not save this service visit. Please try again.'));
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  const visibleExistingAttachments = existingAttachments;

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
        aria-labelledby="bundled-visit-title"
        className="relative z-10 flex max-h-[94dvh] w-full max-w-3xl flex-col overflow-hidden rounded-t-3xl bg-white shadow-2xl outline-none sm:rounded-2xl"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-4 sm:px-6">
          <div className="min-w-0">
            <h2 id="bundled-visit-title" className="text-lg font-semibold tracking-tight text-slate-900">
              {isEdit ? 'Edit Service Visit' : 'Log Service Visit'}
            </h2>
            <p className="mt-0.5 text-sm text-slate-600">
              {isEdit
                ? 'Update this visit, its line items, or its receipts. Linked maintenance baselines follow the saved visit.'
                : 'One visit can cover several scheduled tasks plus any ad-hoc repairs — everything saves together.'}
            </p>
          </div>
          <button
            type="button"
            className="cc-icon-btn -mt-1 -mr-2 shrink-0"
            aria-label="Close service visit form"
            onClick={handleClose}
            disabled={submitting}
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <form id="bundled-visit-form" onSubmit={handleSubmit} noValidate className="flex min-h-0 flex-1 flex-col">
          <div className="flex-1 space-y-6 overflow-y-auto px-5 py-5 sm:px-6">
            {submitError ? (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800"
              >
                <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <p className="leading-6">{submitError}</p>
              </div>
            ) : null}

            {vehicles.length === 0 ? (
              <p className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm leading-6 text-amber-900">
                Add a vehicle to your garage first — then you can log service visits against it.
              </p>
            ) : (
              <p className="flex items-start gap-2 rounded-xl border border-sky-200 bg-sky-50 px-4 py-3 text-sm leading-6 text-sky-900">
                <Info className="mt-1 h-4 w-4 shrink-0 text-sky-700" aria-hidden="true" />
                <span>{HELP_BANNER}</span>
              </p>
            )}

            {/* Visit details */}
            <section aria-labelledby="visit-details-heading" className="space-y-4">
              <h3
                id="visit-details-heading"
                className="text-xs font-semibold tracking-wide text-slate-500 uppercase"
              >
                Visit Details
              </h3>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="visit-vehicle" className="cc-label">
                    Vehicle
                  </label>
                  <select
                    id="visit-vehicle"
                    className="cc-input"
                    value={vehicleId}
                    onChange={(event) => handleVehicleChange(event.target.value)}
                    aria-invalid={errors['visit-vehicle'] ? true : undefined}
                    aria-describedby={errors['visit-vehicle'] ? 'visit-vehicle-error' : undefined}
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
                  {errors['visit-vehicle'] ? (
                    <FieldError id="visit-vehicle" message={errors['visit-vehicle']} />
                  ) : isEdit ? (
                    <p className="cc-hint">The vehicle can’t be changed on an existing visit.</p>
                  ) : null}
                </div>

                <div>
                  <label htmlFor="visit-date" className="cc-label">
                    Date
                  </label>
                  <input
                    id="visit-date"
                    type="date"
                    className="cc-input tabular-nums"
                    value={date}
                    onChange={(event) => {
                      setDate(event.target.value);
                      clearVisitError('visit-date');
                    }}
                    aria-invalid={errors['visit-date'] ? true : undefined}
                    aria-describedby={errors['visit-date'] ? 'visit-date-error' : undefined}
                    disabled={submitting}
                  />
                  {errors['visit-date'] ? (
                    <FieldError id="visit-date" message={errors['visit-date']} />
                  ) : null}
                </div>

                <div>
                  <label htmlFor="visit-odometer" className="cc-label">
                    Odometer {selectedVehicle ? <span className="font-normal text-slate-500">({unit})</span> : null}
                  </label>
                  <input
                    id="visit-odometer"
                    type="number"
                    inputMode="decimal"
                    step="any"
                    min={0}
                    className="cc-input tabular-nums"
                    placeholder={selectedVehicle ? `Current: ${selectedVehicle.currentOdometer}` : '0'}
                    value={odometer}
                    onChange={(event) => {
                      setOdometer(event.target.value);
                      clearVisitError('visit-odometer');
                    }}
                    aria-invalid={errors['visit-odometer'] ? true : undefined}
                    aria-describedby={
                      errors['visit-odometer'] ? 'visit-odometer-error' : 'visit-odometer-hint'
                    }
                    disabled={submitting}
                  />
                  {errors['visit-odometer'] ? (
                    <FieldError id="visit-odometer" message={errors['visit-odometer']} />
                  ) : (
                    <p id="visit-odometer-hint" className="cc-hint">
                      {selectedVehicle
                        ? `Current reading: ${formatDistance(selectedVehicle.currentOdometer, unit)}. A higher value advances the vehicle odometer.`
                        : 'Enter the odometer reading shown at this visit.'}
                    </p>
                  )}
                </div>

                <div>
                  <label htmlFor="visit-title" className="cc-label">
                    Visit Title
                  </label>
                  <input
                    id="visit-title"
                    type="text"
                    className="cc-input"
                    placeholder="e.g. 10,000 km PMS"
                    maxLength={200}
                    value={title}
                    onChange={(event) => {
                      setTitle(event.target.value);
                      clearVisitError('visit-title');
                    }}
                    aria-invalid={errors['visit-title'] ? true : undefined}
                    aria-describedby={errors['visit-title'] ? 'visit-title-error' : undefined}
                    disabled={submitting}
                    autoComplete="off"
                  />
                  {errors['visit-title'] ? (
                    <FieldError id="visit-title" message={errors['visit-title']} />
                  ) : null}
                </div>
              </div>

              {/* Shop vs DIY */}
              <fieldset>
                <legend className="cc-label">Who did the work?</legend>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <label
                    className={`flex cursor-pointer items-center gap-3 rounded-xl border px-3 py-2.5 transition has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-sky-600 has-[:focus-visible]:ring-offset-2 ${
                      !isDiy
                        ? 'border-sky-600 bg-sky-50/70 ring-2 ring-sky-600/20'
                        : 'border-slate-200 bg-white hover:border-slate-300'
                    }`}
                  >
                    <input
                      type="radio"
                      name="visit-performed-by"
                      value="shop"
                      checked={!isDiy}
                      onChange={() => handleModeChange(false)}
                      disabled={submitting}
                      className="sr-only"
                    />
                    <span
                      aria-hidden="true"
                      className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${
                        !isDiy ? 'bg-sky-700 text-white' : 'bg-slate-100 text-slate-500'
                      }`}
                    >
                      <Wrench className="h-4 w-4" />
                    </span>
                    <span className="min-w-0">
                      <span className="block text-sm font-semibold text-slate-900">Shop / Mechanic</span>
                      <span className="block text-xs text-slate-500">Work done by a shop or mechanic</span>
                    </span>
                  </label>

                  <label
                    className={`flex cursor-pointer items-center gap-3 rounded-xl border px-3 py-2.5 transition has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-sky-600 has-[:focus-visible]:ring-offset-2 ${
                      isDiy
                        ? 'border-sky-600 bg-sky-50/70 ring-2 ring-sky-600/20'
                        : 'border-slate-200 bg-white hover:border-slate-300'
                    }`}
                  >
                    <input
                      type="radio"
                      name="visit-performed-by"
                      value="diy"
                      checked={isDiy}
                      onChange={() => handleModeChange(true)}
                      disabled={submitting}
                      className="sr-only"
                    />
                    <span
                      aria-hidden="true"
                      className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${
                        isDiy ? 'bg-emerald-700 text-white' : 'bg-slate-100 text-slate-500'
                      }`}
                    >
                      <Hammer className="h-4 w-4" />
                    </span>
                    <span className="min-w-0">
                      <span className="block text-sm font-semibold text-slate-900">DIY</span>
                      <span className="block text-xs text-slate-500">You did the work yourself</span>
                    </span>
                  </label>
                </div>
              </fieldset>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                {!isDiy ? (
                  <>
                    <div>
                      <label htmlFor="visit-shop-saved" className="cc-label">
                        Saved Shop <span className="font-normal text-slate-400">(optional)</span>
                      </label>
                      <select
                        id="visit-shop-saved"
                        className="cc-input"
                        value={shopId ?? ''}
                        onChange={(event) => handleSavedShopChange(event.target.value)}
                        disabled={submitting || savingShop}
                      >
                        <option value="">Custom / Unlisted Shop</option>
                        {shopId && !shops.some((shop) => shop.id === shopId) ? (
                          <option value={shopId}>{shopName.trim() || 'Saved shop'}</option>
                        ) : null}
                        {sortedShops.map((shop) => (
                          <option key={shop.id} value={shop.id}>
                            {shop.isFavorite ? `★ ${shop.name}` : shop.name}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label htmlFor="visit-shop" className="cc-label">
                        Shop / Mechanic Name{' '}
                        <span className="font-normal text-slate-400">(optional)</span>
                      </label>
                      <div className="flex flex-wrap items-stretch gap-2">
                        <input
                          id="visit-shop"
                          type="text"
                          className="cc-input min-w-0 flex-1"
                          placeholder="e.g. Casa Service Center"
                          maxLength={200}
                          value={shopName}
                          onChange={(event) => handleShopNameChange(event.target.value)}
                          aria-invalid={errors['visit-shop'] ? true : undefined}
                          aria-describedby={errors['visit-shop'] ? 'visit-shop-error' : undefined}
                          disabled={submitting}
                          autoComplete="off"
                        />
                        {canSaveShopProfile ? (
                          <button
                            type="button"
                            className="cc-btn cc-btn-secondary min-h-[44px] shrink-0 px-3 text-xs"
                            onClick={() => void handleSaveShopProfile()}
                            disabled={submitting || savingShop}
                          >
                            {savingShop ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                            ) : (
                              <Store className="h-4 w-4" aria-hidden="true" />
                            )}
                            {savingShop ? 'Saving…' : 'Save as Shop Profile'}
                          </button>
                        ) : null}
                      </div>
                      {errors['visit-shop'] ? (
                        <FieldError id="visit-shop" message={errors['visit-shop']} />
                      ) : null}
                      {shopSaveError ? (
                        <p role="alert" className="cc-error">
                          <CircleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                          <span className="min-w-0">{shopSaveError}</span>
                        </p>
                      ) : null}
                      {shopSavedMessage ? (
                        <p
                          role="status"
                          className="mt-1.5 flex items-start gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs leading-5 font-medium text-emerald-800"
                        >
                          <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                          <span className="min-w-0">{shopSavedMessage}</span>
                        </p>
                      ) : null}
                    </div>
                  </>
                ) : (
                  <div>
                    <label htmlFor="visit-estimated-shop-cost" className="cc-label">
                      Estimated Shop Quote (optional)
                    </label>
                    <div className="relative">
                      <span
                        className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-sm text-slate-500"
                        aria-hidden="true"
                      >
                        {settings.currencySymbol}
                      </span>
                      <input
                        id="visit-estimated-shop-cost"
                        type="number"
                        inputMode="decimal"
                        step="0.01"
                        min={0}
                        className="cc-input pl-9 tabular-nums"
                        placeholder="0.00"
                        value={estimatedShopCost}
                        onChange={(event) => {
                          setEstimatedShopCost(event.target.value);
                          clearVisitError('visit-estimated-shop-cost');
                        }}
                        aria-invalid={errors['visit-estimated-shop-cost'] ? true : undefined}
                        aria-describedby={
                          errors['visit-estimated-shop-cost']
                            ? 'visit-estimated-shop-cost-error'
                            : 'visit-estimated-shop-cost-hint'
                        }
                        disabled={submitting}
                      />
                    </div>
                    {errors['visit-estimated-shop-cost'] ? (
                      <FieldError
                        id="visit-estimated-shop-cost"
                        message={errors['visit-estimated-shop-cost']}
                      />
                    ) : (
                      <p id="visit-estimated-shop-cost-hint" className="cc-hint">
                        Enter what a shop quoted for this job to track DIY savings.
                      </p>
                    )}
                    {estimatedSavings != null ? (
                      <p className="mt-2">
                        <Badge tone="emerald" icon={TrendingDown} className="tabular-nums">
                          Est. DIY savings: {formatCurrency(estimatedSavings, settings)}
                        </Badge>
                      </p>
                    ) : null}
                  </div>
                )}

                <div>
                  <label htmlFor="visit-warranty" className="cc-label">
                    Warranty Expiry Date{' '}
                    <span className="font-normal text-slate-400">(optional)</span>
                  </label>
                  <input
                    id="visit-warranty"
                    type="date"
                    className="cc-input tabular-nums"
                    value={warrantyExpiryDate}
                    onChange={(event) => {
                      setWarrantyExpiryDate(event.target.value);
                      clearVisitError('visit-warranty');
                    }}
                    aria-invalid={errors['visit-warranty'] ? true : undefined}
                    aria-describedby={
                      errors['visit-warranty'] ? 'visit-warranty-error' : 'visit-warranty-hint'
                    }
                    disabled={submitting}
                  />
                  {errors['visit-warranty'] ? (
                    <FieldError id="visit-warranty" message={errors['visit-warranty']} />
                  ) : (
                    <p id="visit-warranty-hint" className="cc-hint">
                      Set this if the shop or parts carry a warranty — reminders can track it for you.
                    </p>
                  )}
                </div>

                <div className="sm:col-span-2">
                  <label htmlFor="visit-notes" className="cc-label">
                    Notes <span className="font-normal text-slate-400">(optional)</span>
                  </label>
                  <textarea
                    id="visit-notes"
                    rows={3}
                    className="cc-input min-h-[84px] resize-y"
                    placeholder="Advice from the mechanic, parts used, or anything worth remembering."
                    maxLength={4000}
                    value={notes}
                    onChange={(event) => {
                      setNotes(event.target.value);
                      clearVisitError('visit-notes');
                    }}
                    aria-invalid={errors['visit-notes'] ? true : undefined}
                    aria-describedby={errors['visit-notes'] ? 'visit-notes-error' : undefined}
                    disabled={submitting}
                  />
                  {errors['visit-notes'] ? (
                    <FieldError id="visit-notes" message={errors['visit-notes']} />
                  ) : null}
                </div>
              </div>
            </section>

            {/* Scheduled maintenance checklist */}
            <section
              id="visit-items-section"
              tabIndex={-1}
              aria-labelledby="visit-scheduled-heading"
              className="space-y-3 outline-none"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3
                  id="visit-scheduled-heading"
                  className="text-xs font-semibold tracking-wide text-slate-500 uppercase"
                >
                  Scheduled Maintenance Checklist
                </h3>
                {checkedScheduled.length > 0 ? (
                  <Badge tone="sky">
                    {checkedScheduled.length} selected
                  </Badge>
                ) : null}
              </div>

              {errors['visit-items'] ? (
                <p
                  id="visit-items-error"
                  role="alert"
                  className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs leading-5 font-medium text-rose-800"
                >
                  <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <span className="min-w-0">{errors['visit-items']}</span>
                </p>
              ) : null}

              {scheduledRows.length === 0 ? (
                <p className="rounded-xl border border-dashed border-slate-300 bg-slate-50 px-4 py-3 text-sm leading-6 text-slate-600">
                  No active scheduled maintenance items for {selectedVehicle?.name ?? 'this vehicle'}. Add
                  intervals on the Maintenance page, or log this visit with a repair item below.
                </p>
              ) : (
                <ul className="space-y-2">
                  {scheduledRows.map((row) => {
                    const checkboxId = `visit-sched-check-${row.key}`;
                    const partsId = `visit-sched-${row.key}-parts`;
                    const laborId = `visit-sched-${row.key}-labor`;
                    const panelId = `visit-sched-panel-${row.key}`;
                    return (
                      <li
                        key={row.key}
                        className={`overflow-hidden rounded-xl border transition ${
                          row.checked ? 'border-sky-300 bg-sky-50/50' : 'border-slate-200 bg-white'
                        }`}
                      >
                        <div className="flex items-start gap-3 px-3 py-2.5">
                          <input
                            id={checkboxId}
                            type="checkbox"
                            checked={row.checked}
                            onChange={(event) => toggleScheduledRow(row.key, event.target.checked)}
                            disabled={submitting}
                            className="mt-0.5 h-5 w-5 shrink-0 cursor-pointer rounded border-slate-300 accent-sky-700"
                          />
                          <label htmlFor={checkboxId} className="min-w-0 flex-1 cursor-pointer">
                            <span className="flex flex-wrap items-center gap-1.5">
                              <span className="text-sm font-semibold text-slate-900">{row.name}</span>
                              {row.status ? (
                                <StatusBadge status={row.status} />
                              ) : (
                                <Badge tone="slate">No longer on schedule</Badge>
                              )}
                              {row.category ? (
                                <span className="text-xs text-slate-500">
                                  {CATEGORY_LABELS[row.category]}
                                </span>
                              ) : null}
                            </span>
                            {row.checked ? (
                              <span className="mt-0.5 block text-xs text-slate-500">
                                Last done date &amp; odometer will update when you save.
                              </span>
                            ) : (
                              <span className="mt-0.5 block text-xs text-slate-500">
                                Check to include this task in the visit.
                              </span>
                            )}
                          </label>
                        </div>

                        {row.checked ? (
                          <div
                            id={panelId}
                            className="grid grid-cols-1 gap-3 border-t border-sky-200/70 bg-white/70 px-3 py-3 sm:grid-cols-2"
                          >
                            <MoneyInput
                              id={partsId}
                              label="Parts Cost"
                              value={row.partsCost}
                              currencySymbol={settings.currencySymbol}
                              onChange={(value) => updateScheduledCost(row.key, 'partsCost', value)}
                              error={errors[partsId]}
                              disabled={submitting}
                            />
                            <MoneyInput
                              id={laborId}
                              label="Labor Cost"
                              value={row.laborCost}
                              currencySymbol={settings.currencySymbol}
                              onChange={(value) => updateScheduledCost(row.key, 'laborCost', value)}
                              error={errors[laborId]}
                              disabled={submitting}
                            />
                          </div>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>

            {/* Use Parts from Shelf */}
            <section aria-labelledby="visit-shelf-parts-heading" className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3
                  id="visit-shelf-parts-heading"
                  className="flex items-center gap-1.5 text-xs font-semibold tracking-wide text-slate-500 uppercase"
                >
                  <Package className="h-3.5 w-3.5" aria-hidden="true" />
                  Use Parts from Shelf
                </h3>
                {chosenParts.length > 0 ? (
                  <Badge tone="emerald">
                    {chosenParts.length} {chosenParts.length === 1 ? 'part' : 'parts'} selected
                  </Badge>
                ) : null}
              </div>

              {eligibleParts.length === 0 ? (
                <p className="rounded-xl border border-dashed border-slate-300 bg-slate-50 px-4 py-3 text-sm leading-6 text-slate-600">
                  No parts on your shelf match this vehicle yet. Add parts on the Parts Shelf page and
                  they&apos;ll appear here with live stock counts.
                </p>
              ) : (
                <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3 sm:p-3.5">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-12 sm:items-end">
                    <div className="sm:col-span-7">
                      <label htmlFor="visit-part-select" className="cc-label text-xs">
                        Part from Shelf
                      </label>
                      <select
                        id="visit-part-select"
                        className="cc-input"
                        value={selectedPartId}
                        onChange={(event) => {
                          setSelectedPartId(event.target.value);
                          setPartPickerError(null);
                        }}
                        disabled={submitting}
                      >
                        <option value="">Choose a part…</option>
                        {eligibleParts.map((part) => (
                          <option key={part.id} value={part.id}>
                            {`${part.name} (${formatQuantity(getPartVisitStock(part))} ${part.unit} in stock · ${formatCurrency(part.unitCost, settings)}/${part.unit})`}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="sm:col-span-2">
                      <label htmlFor="visit-part-qty" className="cc-label text-xs">
                        Qty
                      </label>
                      <input
                        id="visit-part-qty"
                        type="number"
                        inputMode="decimal"
                        step="any"
                        min={0}
                        className="cc-input tabular-nums"
                        value={partQty}
                        onChange={(event) => {
                          setPartQty(event.target.value);
                          setPartPickerError(null);
                        }}
                        disabled={submitting}
                      />
                    </div>

                    <div className="sm:col-span-3">
                      <button
                        type="button"
                        className="cc-btn cc-btn-secondary min-h-[44px] w-full px-3 text-xs"
                        onClick={handleAddShelfPart}
                        disabled={submitting}
                      >
                        <Plus className="h-4 w-4" aria-hidden="true" />
                        Add Part
                      </button>
                    </div>
                  </div>

                  <div className="mt-3 flex items-start gap-2">
                    <input
                      id="visit-part-add-line-item"
                      type="checkbox"
                      checked={addPartLineItem}
                      onChange={(event) => setAddPartLineItem(event.target.checked)}
                      disabled={submitting}
                      aria-describedby="visit-part-add-line-item-hint"
                      className="mt-0.5 h-4 w-4 shrink-0 cursor-pointer rounded border-slate-300 accent-sky-700"
                    />
                    <div className="min-w-0">
                      <label
                        htmlFor="visit-part-add-line-item"
                        className="cursor-pointer text-xs font-medium text-slate-800"
                      >
                        Add part cost as editable line item
                      </label>
                      <p id="visit-part-add-line-item-hint" className="text-xs leading-5 text-slate-500">
                        Adds a repair line item with the shelf cost so totals update — you can edit it
                        before saving.
                      </p>
                    </div>
                  </div>

                  {partPickerError ? (
                    <p role="alert" className="cc-error">
                      <CircleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span className="min-w-0">{partPickerError}</span>
                    </p>
                  ) : null}

                  {chosenPartDetails.length > 0 ? (
                    <ul className="mt-3 space-y-1.5" aria-label="Chosen shelf parts">
                      {chosenPartDetails.map((chosen) => (
                        <li
                          key={chosen.partId}
                          className="flex items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-white px-3 py-2 text-xs"
                        >
                          <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-slate-700">
                            <span className="font-semibold text-slate-900">{chosen.name}</span>
                            <span aria-hidden="true">·</span>
                            <span className="tabular-nums">
                              {formatQuantity(chosen.quantityUsed)} {chosen.unit}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span className="font-semibold text-slate-900 tabular-nums">
                              {formatCurrency(chosen.totalCost, settings)}
                            </span>
                          </span>
                          <button
                            type="button"
                            className="cc-btn cc-btn-ghost min-h-[36px] shrink-0 px-2 text-xs text-rose-700 hover:bg-rose-50 hover:text-rose-800"
                            onClick={() => handleRemoveShelfPart(chosen.partId)}
                            disabled={submitting}
                            aria-label={`Remove ${chosen.name} from this visit`}
                          >
                            Remove
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="mt-2 text-xs leading-5 text-slate-500">
                      Shelf parts you add here are deducted from inventory when you save this visit.
                    </p>
                  )}
                </div>
              )}
            </section>

            {/* Ad-hoc repairs */}
            <section aria-labelledby="visit-repairs-heading" className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3
                  id="visit-repairs-heading"
                  className="text-xs font-semibold tracking-wide text-slate-500 uppercase"
                >
                  Ad-Hoc Repair Line Items
                </h3>
                <button
                  type="button"
                  className="cc-btn cc-btn-secondary min-h-[40px] px-3 text-xs"
                  onClick={addRepairRow}
                  disabled={submitting}
                >
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  Add Repair Item
                </button>
              </div>

              {repairRows.length === 0 ? (
                <p className="rounded-xl border border-dashed border-slate-300 bg-slate-50 px-4 py-3 text-sm leading-6 text-slate-600">
                  No ad-hoc repairs added. Use Add Repair Item for one-off fixes that aren’t part of the
                  regular schedule — they’re saved with this visit without resetting any maintenance
                  baseline.
                </p>
              ) : (
                <ul className="space-y-3">
                  {repairRows.map((row, index) => {
                    const nameId = `visit-repair-${row.key}-name`;
                    const partsId = `visit-repair-${row.key}-parts`;
                    const laborId = `visit-repair-${row.key}-labor`;
                    const notesId = `visit-repair-${row.key}-notes`;
                    return (
                      <li
                        key={row.key}
                        className="rounded-xl border border-slate-200 bg-slate-50/60 p-3"
                      >
                        <div className="mb-2 flex items-center justify-between gap-2">
                          <p className="text-xs font-semibold text-slate-600">Repair {index + 1}</p>
                          <button
                            type="button"
                            className="cc-btn cc-btn-ghost min-h-[36px] px-2 text-xs text-rose-700 hover:bg-rose-50 hover:text-rose-800"
                            onClick={() => removeRepairRow(row.key)}
                            disabled={submitting}
                            aria-label={`Remove repair item ${index + 1}`}
                          >
                            <Trash2 className="h-4 w-4" aria-hidden="true" />
                            Remove
                          </button>
                        </div>
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                          <div className="sm:col-span-2">
                            <label htmlFor={nameId} className="cc-label text-xs">
                              Repair Item
                            </label>
                            <input
                              id={nameId}
                              type="text"
                              className="cc-input"
                              placeholder="e.g. Replace wiper motor"
                              maxLength={200}
                              value={row.name}
                              onChange={(event) => updateRepairRow(row.key, 'name', event.target.value)}
                              aria-invalid={errors[nameId] ? true : undefined}
                              aria-describedby={errors[nameId] ? `${nameId}-error` : undefined}
                              disabled={submitting}
                              autoComplete="off"
                            />
                            {errors[nameId] ? <FieldError id={nameId} message={errors[nameId]} /> : null}
                          </div>
                          <MoneyInput
                            id={partsId}
                            label="Parts Cost"
                            value={row.partsCost}
                            currencySymbol={settings.currencySymbol}
                            onChange={(value) => updateRepairRow(row.key, 'partsCost', value)}
                            error={errors[partsId]}
                            disabled={submitting}
                          />
                          <MoneyInput
                            id={laborId}
                            label="Labor Cost"
                            value={row.laborCost}
                            currencySymbol={settings.currencySymbol}
                            onChange={(value) => updateRepairRow(row.key, 'laborCost', value)}
                            error={errors[laborId]}
                            disabled={submitting}
                          />
                          <div className="sm:col-span-2">
                            <label htmlFor={notesId} className="cc-label text-xs">
                              Notes <span className="font-normal text-slate-400">(optional)</span>
                            </label>
                            <input
                              id={notesId}
                              type="text"
                              className="cc-input"
                              placeholder="e.g. OEM part, 6-month warranty"
                              maxLength={2000}
                              value={row.notes}
                              onChange={(event) => updateRepairRow(row.key, 'notes', event.target.value)}
                              aria-invalid={errors[notesId] ? true : undefined}
                              aria-describedby={errors[notesId] ? `${notesId}-error` : undefined}
                              disabled={submitting}
                              autoComplete="off"
                            />
                            {errors[notesId] ? <FieldError id={notesId} message={errors[notesId]} /> : null}
                          </div>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>

            {/* Receipts / invoices */}
            <section aria-labelledby="visit-receipts-heading" className="space-y-3">
              <h3
                id="visit-receipts-heading"
                className="text-xs font-semibold tracking-wide text-slate-500 uppercase"
              >
                Receipts / Invoices
              </h3>
              <div>
                <label htmlFor="visit-receipt-files" className="cc-label">
                  Attach Receipt / Invoice Files{' '}
                  <span className="font-normal text-slate-400">(optional)</span>
                </label>
                <input
                  id="visit-receipt-files"
                  type="file"
                  multiple
                  accept="image/*,application/pdf"
                  onChange={handleFilesSelected}
                  disabled={submitting}
                  aria-describedby="visit-receipt-files-hint"
                  className="block w-full cursor-pointer rounded-lg border border-dashed border-slate-300 bg-slate-50/60 px-3 py-2 text-sm text-slate-600 file:mr-3 file:cursor-pointer file:rounded-lg file:border-0 file:bg-sky-50 file:px-3 file:py-2 file:text-sm file:font-semibold file:text-sky-800 hover:file:bg-sky-100 disabled:cursor-not-allowed disabled:opacity-60"
                />
                <p id="visit-receipt-files-hint" className="cc-hint">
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

              {visibleExistingAttachments.length > 0 || newFiles.length > 0 ? (
                <ul className="space-y-1.5">
                  {visibleExistingAttachments.map((attachment) => {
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

          {/* Sticky footer: live cost summary + actions */}
          <div className="border-t border-slate-200 bg-slate-50 px-5 py-3.5 sm:px-6">
            <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
              <dl aria-label="Live cost summary" className="flex flex-wrap items-baseline gap-x-5 gap-y-1.5">
                <div className="flex items-baseline gap-1.5">
                  <dt className="text-xs font-medium text-slate-500">Parts</dt>
                  <dd className="text-sm font-semibold text-slate-800 tabular-nums">
                    {formatCurrency(partsSubtotal, settings)}
                  </dd>
                </div>
                <div className="flex items-baseline gap-1.5">
                  <dt className="text-xs font-medium text-slate-500">Labor</dt>
                  <dd className="text-sm font-semibold text-slate-800 tabular-nums">
                    {formatCurrency(laborSubtotal, settings)}
                  </dd>
                </div>
                <div className="flex items-baseline gap-1.5">
                  <dt className="text-xs font-medium text-slate-500">Grand Total</dt>
                  <dd className="text-lg font-bold tracking-tight text-slate-900 tabular-nums">
                    {formatCurrency(grandTotal, settings)}
                  </dd>
                </div>
              </dl>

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
                  {submitting ? 'Saving…' : isEdit ? 'Save Changes' : 'Save Visit'}
                </button>
              </div>
            </div>
            <p
              className={`mt-2 text-xs ${
                lineItemCount === 0 ? 'font-medium text-amber-700' : 'text-slate-500'
              }`}
            >
              {lineItemCount === 0
                ? 'Check at least one scheduled item or add a repair item to save this visit.'
                : `${lineItemCount} line ${lineItemCount === 1 ? 'item' : 'items'} · totals update as you type.`}
            </p>
          </div>
        </form>
      </div>
    </div>
  );
}
