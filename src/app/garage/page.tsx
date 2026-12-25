'use client';

import { Suspense, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  Archive,
  CarFront,
  CheckCircle2,
  ChevronDown,
  Plus,
  Settings,
} from 'lucide-react';
import { AppShell, PageHeader } from '@/components/layout/AppShell';
import { VehicleCard } from '@/components/garage/VehicleCard';
import { VehicleFormModal, type VehicleSaveMode } from '@/components/garage/VehicleFormModal';
import { EmptyState, ErrorNotice, LoadingRegion, Skeleton } from '@/components/ui/EmptyState';
import { useCarCareData } from '@/hooks/useCarCareData';
import type { Vehicle } from '@/types/domain';

function GarageSkeleton() {
  return (
    <LoadingRegion>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        {[0, 1, 2].map((key) => (
          <Skeleton key={key} className="h-80" />
        ))}
      </div>
    </LoadingRegion>
  );
}

function GarageContent() {
  const { vehicles, archivedVehicles, maintenanceItems, settings, isLoading, error, refresh } =
    useCarCareData();
  const searchParams = useSearchParams();
  const router = useRouter();
  const newParam = searchParams.get('new') === '1';

  const [createOpen, setCreateOpen] = useState(false);
  const [editingVehicle, setEditingVehicle] = useState<Vehicle | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 4500);
    return () => clearTimeout(timer);
  }, [toast]);

  const isCreateOpen = createOpen || newParam;

  const closeCreate = useCallback(() => {
    setCreateOpen(false);
    if (newParam) router.replace('/garage', { scroll: false });
  }, [newParam, router]);

  const closeEdit = useCallback(() => setEditingVehicle(null), []);
  const notify = useCallback((message: string) => setToast(message), []);
  const openEdit = useCallback((vehicle: Vehicle) => setEditingVehicle(vehicle), []);

  const handleSaved = useCallback(
    (vehicle: Vehicle, mode: VehicleSaveMode, warning?: string) => {
      setCreateOpen(false);
      setEditingVehicle(null);
      if (newParam) router.replace('/garage', { scroll: false });
      if (warning) setToast(warning);
      else if (mode === 'created') setToast(`${vehicle.name} added to your garage.`);
      else setToast(`${vehicle.name} updated.`);
    },
    [newParam, router],
  );

  /** Only show the archived toggle when there is something archived. */
  const hasArchived = archivedVehicles.length > 0;

  return (
    <AppShell>
      <PageHeader
        title="Garage"
        description="Every vehicle in your ledger — odometer, PH LTO renewal window, and reminder health at a glance."
        actions={
          <button type="button" className="cc-btn cc-btn-primary" onClick={() => setCreateOpen(true)}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            Add Vehicle
          </button>
        }
      />

      {isLoading ? (
        <GarageSkeleton />
      ) : error ? (
        <ErrorNotice message={error} onRetry={() => void refresh()} />
      ) : (
        <div className="space-y-8">
          {vehicles.length === 0 ? (
            hasArchived ? (
              <EmptyState
                icon={Archive}
                title="No active vehicles in your garage"
                description="Everything you’ve added is currently archived. Restore a vehicle from the Archived section below, or add a new one to get rolling again."
              >
                <button
                  type="button"
                  className="cc-btn cc-btn-primary"
                  onClick={() => setCreateOpen(true)}
                >
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  Add Vehicle
                </button>
              </EmptyState>
            ) : (
              <EmptyState
                icon={CarFront}
                title="No vehicles in your garage yet"
                description="Add your first vehicle to start tracking maintenance schedules, service history, fuel costs, and renewals. Everything is stored privately on this device."
              >
                <button
                  type="button"
                  className="cc-btn cc-btn-primary"
                  onClick={() => setCreateOpen(true)}
                >
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  Add Your First Vehicle
                </button>
                <Link href="/settings" className="cc-btn cc-btn-secondary">
                  <Settings className="h-4 w-4" aria-hidden="true" />
                  Load Sample Garage in Settings
                </Link>
              </EmptyState>
            )
          ) : (
            <section aria-label="Active vehicles">
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
                {vehicles.map((vehicle) => (
                  <VehicleCard
                    key={vehicle.id}
                    vehicle={vehicle}
                    maintenanceItems={maintenanceItems}
                    settings={settings}
                    onEdit={openEdit}
                    onNotify={notify}
                    mode="active"
                  />
                ))}
              </div>
            </section>
          )}

          {hasArchived ? (
            <section aria-labelledby="archived-vehicles-heading">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2
                  id="archived-vehicles-heading"
                  className="flex items-center gap-2 text-base font-semibold tracking-tight text-slate-900"
                >
                  <Archive className="h-4 w-4 text-slate-400" aria-hidden="true" />
                  Archived Vehicles
                  <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-600 tabular-nums">
                    {archivedVehicles.length}
                  </span>
                </h2>
                <button
                  type="button"
                  onClick={() => setShowArchived((open) => !open)}
                  aria-expanded={showArchived}
                  aria-controls="archived-vehicles-grid"
                  className="cc-btn cc-btn-secondary px-3 text-xs"
                >
                  {showArchived ? 'Hide archived' : 'Show archived'}
                  <ChevronDown
                    className={`h-4 w-4 transition-transform ${showArchived ? 'rotate-180' : ''}`}
                    aria-hidden="true"
                  />
                </button>
              </div>
              <p className="mt-1 text-sm text-slate-600">
                Archived vehicles are hidden from your active garage and reminders, but their records stay
                intact until you restore or delete them.
              </p>

              {showArchived ? (
                <div id="archived-vehicles-grid" className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
                  {archivedVehicles.map((vehicle) => (
                    <VehicleCard
                      key={vehicle.id}
                      vehicle={vehicle}
                      maintenanceItems={maintenanceItems}
                      settings={settings}
                      onEdit={openEdit}
                      onNotify={notify}
                      mode="archived"
                    />
                  ))}
                </div>
              ) : null}
            </section>
          ) : null}
        </div>
      )}

      {/* Create modal (button or ?new=1) */}
      {isCreateOpen ? (
        <VehicleFormModal
          open
          onClose={closeCreate}
          defaultDistanceUnit={settings.defaultDistanceUnit}
          onSaved={handleSaved}
        />
      ) : null}

      {/* Edit modal */}
      {editingVehicle ? (
        <VehicleFormModal
          open
          vehicle={editingVehicle}
          onClose={closeEdit}
          defaultDistanceUnit={settings.defaultDistanceUnit}
          onSaved={handleSaved}
        />
      ) : null}

      {/* Local toast for archive / restore / delete confirmations */}
      {toast ? (
        <div role="status" aria-live="polite" className="cc-toast print:hidden">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" />
          <span className="min-w-0">{toast}</span>
        </div>
      ) : null}
    </AppShell>
  );
}

export default function GaragePage() {
  return (
    <Suspense
      fallback={
        <AppShell>
          <PageHeader
            title="Garage"
            description="Every vehicle in your ledger — odometer, PH LTO renewal window, and reminder health at a glance."
          />
          <GarageSkeleton />
        </AppShell>
      }
    >
      <GarageContent />
    </Suspense>
  );
}
