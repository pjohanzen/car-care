import type { ReactNode } from 'react';
import { CheckCircle2, Clock, TriangleAlert, type LucideIcon } from 'lucide-react';
import type { ReminderStatus } from '@/types/domain';

export type BadgeTone = 'slate' | 'sky' | 'emerald' | 'amber' | 'rose' | 'violet';

const TONE_CLASSES: Record<BadgeTone, string> = {
  slate: 'border-slate-200 bg-slate-100 text-slate-700',
  sky: 'border-sky-200 bg-sky-50 text-sky-800',
  emerald: 'border-emerald-200 bg-emerald-50 text-emerald-800',
  amber: 'border-amber-200 bg-amber-50 text-amber-800',
  rose: 'border-rose-200 bg-rose-50 text-rose-800',
  violet: 'border-violet-200 bg-violet-50 text-violet-800',
};

interface BadgeProps {
  tone?: BadgeTone;
  icon?: LucideIcon;
  children: ReactNode;
  className?: string;
}

/** Compact semantic pill used for vehicle types, plates, LTO windows, and counts. */
export function Badge({ tone = 'slate', icon: Icon, children, className = '' }: BadgeProps) {
  return (
    <span className={`cc-chip ${TONE_CLASSES[tone]} ${className}`}>
      {Icon ? <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" /> : null}
      {children}
    </span>
  );
}

export const REMINDER_STATUS_LABELS: Record<ReminderStatus, string> = {
  OK: 'OK',
  DUE_SOON: 'Due Soon',
  OVERDUE: 'Overdue',
};

const REMINDER_STATUS_STYLES: Record<
  ReminderStatus,
  { tone: BadgeTone; icon: LucideIcon; defaultLabel: string }
> = {
  OK: { tone: 'emerald', icon: CheckCircle2, defaultLabel: 'OK' },
  DUE_SOON: { tone: 'amber', icon: Clock, defaultLabel: 'Due Soon' },
  OVERDUE: { tone: 'rose', icon: TriangleAlert, defaultLabel: 'Overdue' },
};

interface StatusBadgeProps {
  status: ReminderStatus;
  /** Overrides the default "OK" / "Due Soon" / "Overdue" text. */
  label?: string;
  className?: string;
}

/** Semantic reminder status pill: emerald OK, amber Due Soon, rose Overdue. */
export function StatusBadge({ status, label, className = '' }: StatusBadgeProps) {
  const config = REMINDER_STATUS_STYLES[status];
  return (
    <Badge tone={config.tone} icon={config.icon} className={className}>
      {label ?? config.defaultLabel}
    </Badge>
  );
}
