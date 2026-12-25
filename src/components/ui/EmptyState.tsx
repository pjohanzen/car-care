import type { ReactNode } from 'react';
import { RotateCcw, TriangleAlert, type LucideIcon } from 'lucide-react';

interface EmptyStateProps {
  icon: LucideIcon;
  title: string;
  description: string;
  /** Primary / secondary actions (buttons or links). */
  children?: ReactNode;
  className?: string;
}

/** Friendly, action-oriented empty state used whenever a collection has no records yet. */
export function EmptyState({ icon: Icon, title, description, children, className = '' }: EmptyStateProps) {
  return (
    <section
      className={`flex flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-12 text-center shadow-sm sm:px-10 sm:py-16 ${className}`}
    >
      <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-sky-50 text-sky-700 ring-1 ring-sky-100">
        <Icon className="h-7 w-7" aria-hidden="true" />
      </span>
      <h2 className="mt-4 text-lg font-semibold tracking-tight text-slate-900 sm:text-xl">{title}</h2>
      <p className="mt-2 max-w-md text-sm leading-6 text-slate-600">{description}</p>
      {children ? (
        <div className="mt-6 flex w-full flex-col items-stretch justify-center gap-2 sm:w-auto sm:flex-row sm:items-center">
          {children}
        </div>
      ) : null}
    </section>
  );
}

interface ErrorNoticeProps {
  message: string;
  onRetry?: () => void;
  className?: string;
}

/** Inline error banner with an optional retry action. */
export function ErrorNotice({ message, onRetry, className = '' }: ErrorNoticeProps) {
  return (
    <div
      role="alert"
      className={`flex flex-col gap-3 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800 sm:flex-row sm:items-center sm:justify-between ${className}`}
    >
      <div className="flex items-start gap-2">
        <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <p className="leading-6">{message}</p>
      </div>
      {onRetry ? (
        <button
          type="button"
          onClick={onRetry}
          className="cc-btn cc-btn-secondary min-h-[40px] shrink-0 border-rose-200 bg-white text-rose-800 hover:border-rose-300 hover:bg-rose-100"
        >
          <RotateCcw className="h-4 w-4" aria-hidden="true" />
          Try Again
        </button>
      ) : null}
    </div>
  );
}

/** Neutral pulsing placeholder block for loading states. */
export function Skeleton({ className = '' }: { className?: string }) {
  return <div aria-hidden="true" className={`animate-pulse rounded-xl bg-slate-200/80 ${className}`} />;
}

/** Accessible wrapper announcing that content is loading while showing skeletons. */
export function LoadingRegion({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <div role="status" aria-live="polite" aria-busy="true" className={className}>
      <span className="sr-only">Loading your Car Care data…</span>
      {children}
    </div>
  );
}
