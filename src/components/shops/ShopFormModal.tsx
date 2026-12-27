'use client';

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { CircleAlert, Loader2, Star, Store, X } from 'lucide-react';
import { getErrorMessage } from '@/hooks/useCarCareData';
import { getRepositories } from '@/lib/repositories';
import type { ShopProfile } from '@/types/domain';

export type ShopSaveMode = 'created' | 'updated';

interface ShopFormModalProps {
  open: boolean;
  onClose: () => void;
  /** When provided the modal edits this shop; otherwise it creates a new one. */
  shop?: ShopProfile | null;
  /** Prefills the shop name when creating from an unlinked service-log shop name. */
  initialName?: string;
  onSaved?: (shop: ShopProfile, mode: ShopSaveMode) => void;
}

const SPECIALTY_SUGGESTIONS = [
  'General PMS',
  'Tires & Alignment',
  'Electrical / A/C',
  'Casa / Dealership',
  'Motorcycle Specialist',
];

interface ShopFormState {
  name: string;
  specialty: string;
  phone: string;
  address: string;
  notes: string;
  isFavorite: boolean;
}

type ShopFieldKey = 'name' | 'specialty' | 'phone' | 'address' | 'notes';
type ShopFormErrors = Partial<Record<ShopFieldKey, string>>;

function fieldId(key: ShopFieldKey): string {
  return `shop-field-${key}`;
}

function buildInitialState(
  shop: ShopProfile | null | undefined,
  initialName: string | undefined,
): ShopFormState {
  if (shop) {
    return {
      name: shop.name,
      specialty: shop.specialty ?? '',
      phone: shop.phone ?? '',
      address: shop.address ?? '',
      notes: shop.notes ?? '',
      isFavorite: shop.isFavorite,
    };
  }
  return {
    name: initialName?.trim() ?? '',
    specialty: '',
    phone: '',
    address: '',
    notes: '',
    isFavorite: false,
  };
}

function validateShopForm(state: ShopFormState): ShopFormErrors {
  const errors: ShopFormErrors = {};

  const name = state.name.trim();
  if (!name) errors.name = 'Shop name is required.';
  else if (name.length > 200) errors.name = 'Keep the shop name to 200 characters or fewer.';

  if (state.specialty.trim().length > 200) {
    errors.specialty = 'Keep the specialty to 200 characters or fewer.';
  }
  if (state.phone.trim().length > 60) {
    errors.phone = 'Keep the phone number to 60 characters or fewer.';
  }
  if (state.address.trim().length > 500) {
    errors.address = 'Keep the address to 500 characters or fewer.';
  }
  if (state.notes.trim().length > 4000) {
    errors.notes = 'Keep notes to 4,000 characters or fewer.';
  }

  return errors;
}

interface FieldShellProps {
  id: string;
  label: string;
  error?: string;
  optional?: boolean;
  className?: string;
  children: ReactNode;
}

function FieldShell({ id, label, error, optional, className = '', children }: FieldShellProps) {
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
      ) : null}
    </div>
  );
}

/**
 * Create / Edit Shop modal for `ShopProfile` records. Saves through
 * `getRepositories().shops` so all persistence stays behind the repository
 * contract.
 */
export function ShopFormModal({
  open,
  onClose,
  shop = null,
  initialName,
  onSaved,
}: ShopFormModalProps) {
  const isEdit = Boolean(shop);
  const [form, setForm] = useState<ShopFormState>(() => buildInitialState(shop, initialName));
  const [errors, setErrors] = useState<ShopFormErrors>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const panelRef = useRef<HTMLDivElement>(null);
  const submittingRef = useRef(false);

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

  const handleClose = () => {
    if (submittingRef.current) return;
    onClose();
  };

  const updateField = <K extends ShopFieldKey>(key: K, value: ShopFormState[K]) => {
    setForm((previous) => ({ ...previous, [key]: value }));
    setErrors((previous) => {
      if (!(key in previous)) return previous;
      const next = { ...previous };
      delete next[key];
      return next;
    });
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submittingRef.current) return;

    const nextErrors = validateShopForm(form);
    const firstErrorKey = Object.keys(nextErrors)[0] as ShopFieldKey | undefined;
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

    const repos = getRepositories();
    const trimmedName = form.name.trim();
    const specialty = form.specialty.trim();
    const phone = form.phone.trim();
    const address = form.address.trim();
    const notes = form.notes.trim();

    try {
      if (shop) {
        const updated = await repos.shops.update(shop.id, {
          name: trimmedName,
          specialty,
          phone,
          address,
          notes,
          isFavorite: form.isFavorite,
        });
        onSaved?.(updated, 'updated');
        return;
      }

      const created = await repos.shops.create({
        name: trimmedName,
        specialty: specialty || undefined,
        phone: phone || undefined,
        address: address || undefined,
        notes: notes || undefined,
        isFavorite: form.isFavorite,
      });
      onSaved?.(created, 'created');
    } catch (err) {
      setSubmitError(
        getErrorMessage(err, 'Could not save this shop profile. Please try again.'),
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
        aria-labelledby="shop-form-title"
        className="relative z-10 flex max-h-[92dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-3xl bg-white shadow-2xl outline-none sm:rounded-2xl"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-4 sm:px-6">
          <div className="flex min-w-0 items-start gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-sky-50 text-sky-700 ring-1 ring-sky-100">
              <Store className="h-5 w-5" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <h2
                id="shop-form-title"
                className="text-lg font-semibold tracking-tight text-slate-900"
              >
                {isEdit ? 'Edit Shop' : 'Add Shop'}
              </h2>
              <p className="mt-0.5 text-sm text-slate-600">
                {isEdit
                  ? 'Update this shop or mechanic profile. Linked service history stays intact.'
                  : 'Save a shop or mechanic profile to track visits, warranties, and prices.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            className="cc-icon-btn -mt-1 -mr-2 shrink-0"
            aria-label="Close shop form"
            onClick={handleClose}
            disabled={submitting}
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        {/* Body */}
        <form
          id="shop-form"
          onSubmit={handleSubmit}
          noValidate
          className="flex min-h-0 flex-1 flex-col"
        >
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

            <FieldShell id={fieldId('name')} label="Shop Name" error={errors.name}>
              <input
                id={fieldId('name')}
                type="text"
                className="cc-input"
                placeholder="e.g. RapidAuto Service Center"
                maxLength={200}
                value={form.name}
                onChange={(event) => updateField('name', event.target.value)}
                aria-invalid={errors.name ? true : undefined}
                aria-describedby={errors.name ? `${fieldId('name')}-error` : undefined}
                disabled={submitting}
                autoComplete="off"
                autoFocus
              />
            </FieldShell>

            <FieldShell id={fieldId('specialty')} label="Specialty" error={errors.specialty} optional>
              <input
                id={fieldId('specialty')}
                type="text"
                className="cc-input"
                placeholder="e.g. General PMS, Tires & Alignment"
                maxLength={200}
                list="shop-specialty-suggestions"
                value={form.specialty}
                onChange={(event) => updateField('specialty', event.target.value)}
                aria-invalid={errors.specialty ? true : undefined}
                aria-describedby={errors.specialty ? `${fieldId('specialty')}-error` : undefined}
                disabled={submitting}
                autoComplete="off"
              />
              <datalist id="shop-specialty-suggestions">
                {SPECIALTY_SUGGESTIONS.map((suggestion) => (
                  <option key={suggestion} value={suggestion} />
                ))}
              </datalist>
            </FieldShell>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <FieldShell id={fieldId('phone')} label="Phone" error={errors.phone} optional>
                <input
                  id={fieldId('phone')}
                  type="tel"
                  className="cc-input"
                  placeholder="e.g. (02) 8123-4567"
                  maxLength={60}
                  value={form.phone}
                  onChange={(event) => updateField('phone', event.target.value)}
                  aria-invalid={errors.phone ? true : undefined}
                  aria-describedby={errors.phone ? `${fieldId('phone')}-error` : undefined}
                  disabled={submitting}
                  autoComplete="off"
                />
              </FieldShell>

              <FieldShell
                id={fieldId('address')}
                label="Address"
                error={errors.address}
                optional
                className="sm:col-span-2"
              >
                <input
                  id={fieldId('address')}
                  type="text"
                  className="cc-input"
                  placeholder="e.g. 123 Quezon Avenue, Quezon City"
                  maxLength={500}
                  value={form.address}
                  onChange={(event) => updateField('address', event.target.value)}
                  aria-invalid={errors.address ? true : undefined}
                  aria-describedby={errors.address ? `${fieldId('address')}-error` : undefined}
                  disabled={submitting}
                  autoComplete="off"
                />
              </FieldShell>
            </div>

            <FieldShell id={fieldId('notes')} label="Notes" error={errors.notes} optional>
              <textarea
                id={fieldId('notes')}
                rows={3}
                className="cc-input min-h-[88px] resize-y"
                placeholder="Preferred mechanic, turnaround quirks, warranty terms, or anything worth remembering."
                maxLength={4000}
                value={form.notes}
                onChange={(event) => updateField('notes', event.target.value)}
                aria-invalid={errors.notes ? true : undefined}
                aria-describedby={errors.notes ? `${fieldId('notes')}-error` : undefined}
                disabled={submitting}
              />
            </FieldShell>

            <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-4">
              <label
                htmlFor="shop-field-favorite"
                className="flex cursor-pointer items-start gap-3"
              >
                <input
                  id="shop-field-favorite"
                  type="checkbox"
                  checked={form.isFavorite}
                  onChange={(event) =>
                    setForm((previous) => ({ ...previous, isFavorite: event.target.checked }))
                  }
                  disabled={submitting}
                  className="mt-0.5 h-5 w-5 shrink-0 rounded border-slate-300 accent-sky-700"
                />
                <span>
                  <span className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                    <Star
                      className={`h-4 w-4 ${form.isFavorite ? 'fill-amber-400 text-amber-500' : 'text-slate-400'}`}
                      aria-hidden="true"
                    />
                    Favorite Shop
                  </span>
                  <span className="mt-0.5 block text-xs leading-5 text-slate-600">
                    Pin this shop to the top of your directory for quick access.
                  </span>
                </span>
              </label>
            </div>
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
              {submitting ? 'Saving…' : isEdit ? 'Save Changes' : 'Add Shop'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
