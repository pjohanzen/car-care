'use client';

import { useEffect, useState } from 'react';
import { WifiOff } from 'lucide-react';

/**
 * Registers the offline service worker and surfaces a compact status bar while
 * the device has no network connection.
 *
 * Everything runs inside an effect (never during render) so SSR and the first
 * client render stay identical — no hydration mismatches. Registration and
 * online/offline listeners are strictly no-ops on the server.
 */
export function PwaRegistrar() {
  const [isOffline, setIsOffline] = useState(false);

  useEffect(() => {
    // 1. Service worker registration (only on http/https origins).
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      const protocol = window.location.protocol;
      if (protocol === 'http:' || protocol === 'https:') {
        void navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch((error: unknown) => {
          // Registration can legitimately fail in private windows or dev tunnels;
          // never let it surface as an unhandled rejection.
          console.warn('[Car Care] Service worker registration skipped:', error);
        });
      }
    }

    // 2. Online / offline tracking.
    const syncStatus = () => {
      setIsOffline(!navigator.onLine);
    };

    // Defer the initial read to a timer callback so state is never set
    // synchronously inside the effect body.
    const initialTimer = setTimeout(syncStatus, 0);
    window.addEventListener('online', syncStatus);
    window.addEventListener('offline', syncStatus);

    return () => {
      clearTimeout(initialTimer);
      window.removeEventListener('online', syncStatus);
      window.removeEventListener('offline', syncStatus);
    };
  }, []);

  if (!isOffline) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="print:hidden sticky top-14 z-10 border-b border-amber-200 bg-amber-50 px-4 py-2 text-center text-xs font-medium text-amber-900 lg:top-0"
    >
      <span className="inline-flex items-center justify-center gap-1.5">
        <WifiOff className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>Offline mode — viewing and saving records locally on this device</span>
      </span>
    </div>
  );
}
