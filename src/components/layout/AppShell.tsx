'use client';

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  CalendarRange,
  Car,
  CarFront,
  CheckCircle2,
  ClipboardList,
  Fuel,
  Info,
  LayoutDashboard,
  Menu,
  Package,
  Plus,
  Settings,
  ShieldCheck,
  Store,
  Wrench,
  type LucideIcon,
} from 'lucide-react';
import { QuickLogSheet } from '@/components/layout/QuickLogSheet';
import { PwaRegistrar } from '@/components/pwa/PwaRegistrar';
import { VehicleFormModal } from '@/components/garage/VehicleFormModal';
import type { Vehicle } from '@/types/domain';

interface NavItem {
  href: string;
  label: string;
  icon: LucideIcon;
  /** Extra path prefixes that should light up this tab (e.g. /vehicles → Garage). */
  match?: string[];
}

const PRIMARY_NAV: NavItem[] = [
  { href: '/', label: 'Overview', icon: LayoutDashboard },
  { href: '/garage', label: 'Garage', icon: CarFront, match: ['/garage', '/vehicles'] },
  { href: '/maintenance', label: 'Maintenance', icon: Wrench },
  { href: '/service', label: 'Service History', icon: ClipboardList },
  { href: '/fuel', label: 'Fuel Log', icon: Fuel },
  { href: '/renewals', label: 'Renewals', icon: ShieldCheck },
  { href: '/parts', label: 'Parts Shelf', icon: Package },
  { href: '/shops', label: 'Shops', icon: Store },
  { href: '/forecast', label: 'Cost Forecast', icon: CalendarRange },
  { href: '/settings', label: 'Settings', icon: Settings },
];

const MOBILE_NAV: NavItem[] = [
  { href: '/', label: 'Overview', icon: LayoutDashboard },
  { href: '/garage', label: 'Garage', icon: CarFront, match: ['/garage', '/vehicles'] },
  { href: '/maintenance', label: 'Schedule', icon: Wrench },
  { href: '/fuel', label: 'Fuel', icon: Fuel },
  { href: '/settings', label: 'Settings', icon: Settings },
];

const MOBILE_MORE_NAV: NavItem[] = [
  { href: '/service', label: 'Service History', icon: ClipboardList },
  { href: '/renewals', label: 'Renewals', icon: ShieldCheck },
  { href: '/parts', label: 'Parts Shelf', icon: Package },
  { href: '/shops', label: 'Shops', icon: Store },
  { href: '/forecast', label: 'Cost Forecast', icon: CalendarRange },
];

function isNavActive(pathname: string | null, item: NavItem): boolean {
  if (!pathname) return false;
  if (item.href === '/') return pathname === '/';
  const roots = item.match ?? [item.href];
  return roots.some((root) => pathname === root || pathname.startsWith(`${root}/`));
}

interface AppShellProps {
  children: ReactNode;
}

/**
 * Persistent application frame:
 *  - Desktop (lg+): fixed left sidebar (w-64) with brand, nav, and + Quick Log.
 *  - Mobile/tablet (< lg): sticky top header, 5-tab bottom nav, and a floating
 *    + Quick Log button.
 *
 * The sidebar, mobile header, bottom nav, floating button, sheets, and toasts
 * are all `print:hidden` so printable pages (Service Passport in Cycle 3)
 * render cleanly.
 */
export function AppShell({ children }: AppShellProps) {
  const pathname = usePathname();
  const [quickLogOpen, setQuickLogOpen] = useState(false);
  const [addVehicleOpen, setAddVehicleOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [toast, setToast] = useState<{ message: string; tone: 'success' | 'warning' } | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const moreMenuRef = useRef<HTMLDivElement>(null);

  const closeMore = useCallback(() => setMoreOpen(false), []);

  const notify = useCallback((message: string, tone: 'success' | 'warning' = 'success') => {
    setToast({ message, tone });
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => {
      toastTimerRef.current = null;
      setToast(null);
    }, 4500);
  }, []);

  useEffect(
    () => () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    },
    [],
  );

  // Close the mobile quick-links menu on Escape or outside pointer interaction.
  useEffect(() => {
    if (!moreOpen) return;

    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') setMoreOpen(false);
    };

    const handlePointerDown = (event: PointerEvent) => {
      if (moreMenuRef.current && !moreMenuRef.current.contains(event.target as Node)) {
        setMoreOpen(false);
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    document.addEventListener('pointerdown', handlePointerDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('pointerdown', handlePointerDown);
    };
  }, [moreOpen]);

  const openQuickLog = useCallback(() => setQuickLogOpen(true), []);
  const closeQuickLog = useCallback(() => setQuickLogOpen(false), []);
  const closeAddVehicle = useCallback(() => setAddVehicleOpen(false), []);

  const handleAddVehicleFromQuickLog = useCallback(() => {
    setQuickLogOpen(false);
    setAddVehicleOpen(true);
  }, []);

  const handleVehicleCreated = useCallback(
    (vehicle: Vehicle, mode: 'created' | 'updated', warning?: string) => {
      setAddVehicleOpen(false);
      if (warning) notify(warning, 'warning');
      else if (mode === 'updated') notify(`${vehicle.name} updated.`);
      else notify(`${vehicle.name} added to your garage.`);
    },
    [notify],
  );

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 print:bg-white">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[60] focus:rounded-lg focus:bg-sky-700 focus:px-4 focus:py-2.5 focus:text-sm focus:font-semibold focus:text-white focus:shadow-lg"
      >
        Skip to main content
      </a>

      {/* Desktop sidebar */}
      <aside className="print:hidden fixed inset-y-0 left-0 z-30 hidden w-64 flex-col border-r border-slate-200 bg-white lg:flex">
        <div className="flex items-center gap-3 px-5 pt-6 pb-5">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-sky-700 text-white shadow-sm shadow-sky-900/20">
            <Car className="h-6 w-6" aria-hidden="true" />
          </span>
          <span className="min-w-0">
            <span className="block text-lg leading-6 font-bold tracking-tight text-slate-900">Car Care</span>
            <span className="block text-xs text-slate-500">Vehicle ledger &amp; passport</span>
          </span>
        </div>

        <div className="px-4 pb-4">
          <button
            type="button"
            onClick={openQuickLog}
            className="cc-btn cc-btn-primary w-full shadow-sm shadow-sky-900/10"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            Quick Log
          </button>
        </div>

        <nav aria-label="Primary" className="flex-1 overflow-y-auto px-3 pb-4">
          <ul className="space-y-1">
            {PRIMARY_NAV.map((item) => {
              const active = isNavActive(pathname, item);
              const Icon = item.icon;
              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    aria-current={active ? 'page' : undefined}
                    className={`flex min-h-[44px] items-center gap-3 rounded-lg px-3 text-sm font-medium transition-colors ${
                      active
                        ? 'bg-sky-50 text-sky-800 ring-1 ring-sky-100'
                        : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                    }`}
                  >
                    <Icon
                      className={`h-4.5 w-4.5 shrink-0 ${active ? 'text-sky-700' : 'text-slate-400'}`}
                      aria-hidden="true"
                    />
                    {item.label}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>

        <div className="border-t border-slate-100 px-5 py-4">
          <p className="flex items-start gap-2 text-xs leading-5 text-slate-500">
            <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" aria-hidden="true" />
            <span>Offline-first. Your records stay private on this device.</span>
          </p>
        </div>
      </aside>

      {/* Mobile / tablet header */}
      <header className="print:hidden sticky top-0 z-20 flex h-14 items-center justify-between gap-3 border-b border-slate-200 bg-white/95 px-4 backdrop-blur supports-[backdrop-filter]:bg-white/85 lg:hidden">
        <Link href="/" className="flex min-h-[44px] items-center gap-2.5 rounded-lg">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-sky-700 text-white">
            <Car className="h-4.5 w-4.5" aria-hidden="true" />
          </span>
          <span className="text-base font-bold tracking-tight text-slate-900">Car Care</span>
        </Link>
        <div ref={moreMenuRef} className="relative flex items-center gap-1">
          <button
            type="button"
            onClick={() => setMoreOpen((open) => !open)}
            aria-label="More pages"
            aria-haspopup="true"
            aria-expanded={moreOpen}
            aria-controls="mobile-more-menu"
            className={`cc-icon-btn print:hidden ${moreOpen ? 'bg-sky-50 text-sky-700' : ''}`}
          >
            <Menu className="h-5 w-5" aria-hidden="true" />
          </button>
          <Link
            href="/settings"
            aria-label="Open settings"
            className={`cc-icon-btn print:hidden ${
              pathname === '/settings' || pathname === '/settings/' ? 'bg-sky-50 text-sky-700' : ''
            }`}
          >
            <Settings className="h-5 w-5" aria-hidden="true" />
          </Link>
          {moreOpen ? (
            <nav
              id="mobile-more-menu"
              aria-label="More pages"
              className="print:hidden absolute top-full right-0 z-30 mt-2 w-56 rounded-xl border border-slate-200 bg-white p-1.5 shadow-xl"
            >
              <ul className="space-y-0.5">
                {MOBILE_MORE_NAV.map((item) => {
                  const active = isNavActive(pathname, item);
                  const Icon = item.icon;
                  return (
                    <li key={item.href}>
                      <Link
                        href={item.href}
                        onClick={closeMore}
                        aria-current={active ? 'page' : undefined}
                        className={`flex min-h-[44px] items-center gap-2.5 rounded-lg px-3 text-sm font-medium transition-colors ${
                          active
                            ? 'bg-sky-50 text-sky-800'
                            : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                        }`}
                      >
                        <Icon
                          className={`h-4 w-4 shrink-0 ${active ? 'text-sky-700' : 'text-slate-400'}`}
                          aria-hidden="true"
                        />
                        {item.label}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </nav>
          ) : null}
        </div>
      </header>

      {/* Content column */}
      <div className="lg:pl-64 print:pl-0">
        <PwaRegistrar />
        <main
          id="main-content"
          tabIndex={-1}
          className="mx-auto w-full max-w-6xl px-4 pt-4 pb-28 outline-none sm:px-6 sm:pt-6 lg:px-8 lg:pt-8 lg:pb-12 print:max-w-none print:p-0"
        >
          {children}
        </main>
      </div>

      {/* Floating Quick Log button (mobile / tablet) */}
      <button
        type="button"
        onClick={openQuickLog}
        aria-label="Open Quick Log"
        className="print:hidden fixed right-4 bottom-20 z-30 flex min-h-[48px] cursor-pointer items-center gap-2 rounded-full bg-sky-700 px-5 text-sm font-semibold text-white shadow-lg shadow-sky-900/25 transition-colors hover:bg-sky-800 active:bg-sky-900 lg:hidden"
      >
        <Plus className="h-4.5 w-4.5" aria-hidden="true" />
        Quick Log
      </button>

      {/* Mobile bottom navigation */}
      <nav
        aria-label="Primary mobile"
        className="print:hidden fixed inset-x-0 bottom-0 z-30 border-t border-slate-200 bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur supports-[backdrop-filter]:bg-white/90 lg:hidden"
      >
        <ul className="mx-auto grid max-w-xl grid-cols-5">
          {MOBILE_NAV.map((item) => {
            const active = isNavActive(pathname, item);
            const Icon = item.icon;
            return (
              <li key={item.href}>
                <Link
                  href={item.href}
                  aria-current={active ? 'page' : undefined}
                  className={`flex min-h-[56px] flex-col items-center justify-center gap-0.5 px-1 text-[11px] font-medium transition-colors ${
                    active ? 'text-sky-700' : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  <span
                    className={`flex h-7 w-12 items-center justify-center rounded-full transition-colors ${
                      active ? 'bg-sky-50' : ''
                    }`}
                  >
                    <Icon className="h-5 w-5" aria-hidden="true" />
                  </span>
                  {item.label}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>

      {/* Quick Log sheet */}
      {quickLogOpen ? (
        <QuickLogSheet open onClose={closeQuickLog} onAddVehicle={handleAddVehicleFromQuickLog} />
      ) : null}

      {/* Add Vehicle modal launched from Quick Log */}
      {addVehicleOpen ? (
        <VehicleFormModal open onClose={closeAddVehicle} onSaved={handleVehicleCreated} />
      ) : null}

      {/* Toast */}
      {toast ? (
        <div role="status" aria-live="polite" className="cc-toast print:hidden">
          {toast.tone === 'warning' ? (
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" aria-hidden="true" />
          ) : (
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" />
          )}
          <span className="min-w-0">{toast.message}</span>
        </div>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Shared page header
// ---------------------------------------------------------------------------

interface PageHeaderProps {
  title: string;
  description?: string;
  actions?: ReactNode;
  eyebrow?: string;
}

export function PageHeader({ title, description, actions, eyebrow }: PageHeaderProps) {
  return (
    <div className="mb-6 flex flex-col gap-3 sm:mb-8 sm:flex-row sm:items-end sm:justify-between sm:gap-6">
      <div className="min-w-0">
        {eyebrow ? (
          <p className="mb-1 text-xs font-semibold tracking-wide text-sky-700 uppercase">{eyebrow}</p>
        ) : null}
        <h1 className="text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">{title}</h1>
        {description ? (
          <p className="mt-1 max-w-2xl text-sm leading-6 text-slate-600">{description}</p>
        ) : null}
      </div>
      {actions ? <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}

