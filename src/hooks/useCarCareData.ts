'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { getRepositories, subscribeDataChanged } from '@/lib/repositories';
import type {
  AppSettings,
  Attachment,
  FuelLog,
  MaintenanceItem,
  PartInventoryItem,
  Renewal,
  ServiceLog,
  ServiceLogWithDetails,
  ShopProfile,
  Vehicle,
  VehicleMod,
  VehicleSpec,
} from '@/types/domain';
import { DEFAULT_APP_SETTINGS } from '@/types/domain';

/**
 * Car Care — client data hooks
 *
 * All persistence is read through `getRepositories()` and kept fresh through
 * `subscribeDataChanged()`. Nothing in here (or in any component) touches
 * Dexie or IndexedDB directly.
 */

/** Normalizes an unknown thrown value into a short, user-safe message. */
export function getErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message.trim().length > 0) return error.message;
  if (typeof error === 'string' && error.trim().length > 0) return error;
  return fallback;
}

// ---------------------------------------------------------------------------
// Cross-garage data
// ---------------------------------------------------------------------------

interface CarCareSnapshot {
  settings: AppSettings;
  vehicles: Vehicle[];
  archivedVehicles: Vehicle[];
  maintenanceItems: MaintenanceItem[];
  renewals: Renewal[];
  fuelLogs: FuelLog[];
  serviceLogs: ServiceLog[];
  serviceLogsWithDetails: ServiceLogWithDetails[];
  partsInventory: PartInventoryItem[];
  shops: ShopProfile[];
  vehicleMods: VehicleMod[];
}

const EMPTY_SNAPSHOT: CarCareSnapshot = {
  settings: DEFAULT_APP_SETTINGS,
  vehicles: [],
  archivedVehicles: [],
  maintenanceItems: [],
  renewals: [],
  fuelLogs: [],
  serviceLogs: [],
  serviceLogsWithDetails: [],
  partsInventory: [],
  shops: [],
  vehicleMods: [],
};

export interface CarCareData extends CarCareSnapshot {
  isLoading: boolean;
  error: string | null;
  refresh: () => Promise<void>;
}

/**
 * Loads settings, active + archived vehicles, and every related collection.
 * Data loads in an effect (never during render) to keep SSR and the first
 * client render identical — zero hydration mismatches.
 */
export function useCarCareData(): CarCareData {
  const [snapshot, setSnapshot] = useState<CarCareSnapshot>(EMPTY_SNAPSHOT);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const requestIdRef = useRef(0);
  const mountedRef = useRef(false);

  const load = useCallback(async (showSpinner: boolean) => {
    const requestId = ++requestIdRef.current;
    if (showSpinner) setIsLoading(true);

    try {
      const repos = getRepositories();
      const [
        settings,
        allVehicles,
        maintenanceItems,
        renewals,
        fuelLogs,
        serviceLogsWithDetails,
        partsInventory,
        shops,
        vehicleMods,
      ] = await Promise.all([
        repos.settings.get(),
        repos.vehicles.list({ includeArchived: true }),
        repos.maintenance.listAll(),
        repos.renewals.listAll(),
        repos.fuelLogs.listAll(),
        // Loading visits with their line items once avoids a second query for the
        // dashboard analytics and keeps the plain `serviceLogs` list derived.
        repos.serviceLogs.listAllWithDetails(),
        repos.partsInventory.listAll(),
        repos.shops.listAll(),
        repos.vehicleMods.listAll(),
      ]);

      if (!mountedRef.current || requestId !== requestIdRef.current) return;

      setSnapshot({
        settings,
        vehicles: allVehicles.filter((vehicle) => !vehicle.isArchived),
        archivedVehicles: allVehicles.filter((vehicle) => vehicle.isArchived),
        maintenanceItems,
        renewals,
        fuelLogs,
        serviceLogs: serviceLogsWithDetails.map((entry) => entry.log),
        serviceLogsWithDetails,
        partsInventory,
        shops,
        vehicleMods,
      });
      setError(null);
    } catch (err) {
      if (!mountedRef.current || requestId !== requestIdRef.current) return;
      console.error('[useCarCareData] Failed to load data:', err);
      setError(getErrorMessage(err, 'Unable to load your Car Care data. Please try again.'));
    } finally {
      if (mountedRef.current && requestId === requestIdRef.current) {
        setIsLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;

    let unsubscribe: (() => void) | undefined;
    try {
      unsubscribe = subscribeDataChanged(() => {
        void load(false);
      });
    } catch (err) {
      console.error('[useCarCareData] Failed to subscribe to data changes:', err);
    }

    // Kick off the initial load asynchronously (a timer callback is an external
    // async boundary, so state is never set synchronously inside the effect).
    const initialLoadTimer = setTimeout(() => {
      void load(false);
    }, 0);

    return () => {
      clearTimeout(initialLoadTimer);
      mountedRef.current = false;
      unsubscribe?.();
    };
  }, [load]);

  const refresh = useCallback(async () => {
    await load(false);
  }, [load]);

  return { ...snapshot, isLoading, error, refresh };
}

// ---------------------------------------------------------------------------
// Single-vehicle details
// ---------------------------------------------------------------------------

interface VehicleDetailsSnapshot {
  vehicleId: string;
  vehicle: Vehicle | null;
  spec: VehicleSpec | null;
  maintenanceItems: MaintenanceItem[];
  serviceLogs: ServiceLog[];
  serviceLogsWithDetails: ServiceLogWithDetails[];
  attachments: Attachment[];
  fuelLogs: FuelLog[];
  renewals: Renewal[];
  partsInventory: PartInventoryItem[];
  shops: ShopProfile[];
  vehicleMods: VehicleMod[];
  settings: AppSettings;
  isLoading: boolean;
  error: string | null;
}

const EMPTY_DETAILS: VehicleDetailsSnapshot = {
  vehicleId: '',
  vehicle: null,
  spec: null,
  maintenanceItems: [],
  serviceLogs: [],
  serviceLogsWithDetails: [],
  attachments: [],
  fuelLogs: [],
  renewals: [],
  partsInventory: [],
  shops: [],
  vehicleMods: [],
  settings: DEFAULT_APP_SETTINGS,
  isLoading: true,
  error: null,
};

export interface VehicleDetailsData {
  vehicle: Vehicle | null;
  spec: VehicleSpec | null;
  maintenanceItems: MaintenanceItem[];
  serviceLogs: ServiceLog[];
  serviceLogsWithDetails: ServiceLogWithDetails[];
  attachments: Attachment[];
  fuelLogs: FuelLog[];
  renewals: Renewal[];
  partsInventory: PartInventoryItem[];
  shops: ShopProfile[];
  vehicleMods: VehicleMod[];
  settings: AppSettings;
  isLoading: boolean;
  error: string | null;
  refresh: () => Promise<void>;
}

/**
 * Loads everything needed for a single Vehicle Hub: the vehicle, its glovebox
 * spec sheet, maintenance items, service logs, fuel logs, renewals, and
 * settings. Stays in sync with repository change notifications.
 */
export function useVehicleDetails(vehicleId: string): VehicleDetailsData {
  const [details, setDetails] = useState<VehicleDetailsSnapshot>(EMPTY_DETAILS);
  const requestIdRef = useRef(0);
  const mountedRef = useRef(false);

  const load = useCallback(async () => {
    const requestId = ++requestIdRef.current;

    try {
      if (!vehicleId) {
        // Yield once so no state is set synchronously inside the effect.
        await Promise.resolve();
        if (!mountedRef.current || requestId !== requestIdRef.current) return;
        setDetails({ ...EMPTY_DETAILS, vehicleId, isLoading: false });
        return;
      }

      const repos = getRepositories();
      const vehicle = await repos.vehicles.getById(vehicleId);
      if (!mountedRef.current || requestId !== requestIdRef.current) return;

      if (!vehicle) {
        setDetails({ ...EMPTY_DETAILS, vehicleId, isLoading: false });
        return;
      }

      const [
        spec,
        maintenanceItems,
        serviceLogsWithDetails,
        attachments,
        fuelLogs,
        renewals,
        partsInventory,
        shops,
        vehicleMods,
        settings,
      ] = await Promise.all([
        repos.vehicleSpecs.getByVehicleId(vehicleId),
        repos.maintenance.listByVehicle(vehicleId),
        repos.serviceLogs.listWithDetailsByVehicle(vehicleId),
        repos.attachments.listByVehicle(vehicleId),
        repos.fuelLogs.listByVehicle(vehicleId),
        repos.renewals.listByVehicle(vehicleId),
        repos.partsInventory.list({ vehicleId, includeShared: true }),
        repos.shops.listAll(),
        repos.vehicleMods.listByVehicle(vehicleId),
        repos.settings.get(),
      ]);

      if (!mountedRef.current || requestId !== requestIdRef.current) return;

      setDetails({
        vehicleId,
        vehicle,
        spec,
        maintenanceItems,
        serviceLogs: serviceLogsWithDetails.map((entry) => entry.log),
        serviceLogsWithDetails,
        attachments,
        fuelLogs,
        renewals,
        partsInventory,
        shops,
        vehicleMods,
        settings,
        isLoading: false,
        error: null,
      });
    } catch (err) {
      if (!mountedRef.current || requestId !== requestIdRef.current) return;
      console.error('[useVehicleDetails] Failed to load vehicle:', err);
      setDetails({
        ...EMPTY_DETAILS,
        vehicleId,
        isLoading: false,
        error: getErrorMessage(err, 'Unable to load this vehicle. Please try again.'),
      });
    }
  }, [vehicleId]);

  useEffect(() => {
    mountedRef.current = true;

    let unsubscribe: (() => void) | undefined;
    try {
      unsubscribe = subscribeDataChanged(() => {
        void load();
      });
    } catch (err) {
      console.error('[useVehicleDetails] Failed to subscribe to data changes:', err);
    }

    // Kick off the load asynchronously so state is never set synchronously
    // inside the effect body.
    const loadTimer = setTimeout(() => {
      void load();
    }, 0);

    return () => {
      clearTimeout(loadTimer);
      mountedRef.current = false;
      unsubscribe?.();
    };
  }, [load]);

  const refresh = useCallback(async () => {
    await load();
  }, [load]);

  const isCurrent = details.vehicleId === vehicleId;

  return {
    vehicle: isCurrent ? details.vehicle : null,
    spec: isCurrent ? details.spec : null,
    maintenanceItems: isCurrent ? details.maintenanceItems : [],
    serviceLogs: isCurrent ? details.serviceLogs : [],
    serviceLogsWithDetails: isCurrent ? details.serviceLogsWithDetails : [],
    attachments: isCurrent ? details.attachments : [],
    fuelLogs: isCurrent ? details.fuelLogs : [],
    renewals: isCurrent ? details.renewals : [],
    partsInventory: isCurrent ? details.partsInventory : [],
    shops: isCurrent ? details.shops : [],
    vehicleMods: isCurrent ? details.vehicleMods : [],
    settings: isCurrent ? details.settings : DEFAULT_APP_SETTINGS,
    isLoading: details.isLoading || !isCurrent,
    error: isCurrent ? details.error : null,
    refresh,
  };
}
