'use client';

import { Suspense } from 'react';
import { Wrench } from 'lucide-react';
import { AppShell, CycleTwoPlaceholder, PageHeader } from '@/components/layout/AppShell';
import { LoadingRegion, Skeleton } from '@/components/ui/EmptyState';

const PAGE_DESCRIPTION = 'Dual-axis maintenance reminders — whichever comes first, odometer or calendar.';

const PLANNED = [
  'Create, edit, and retire maintenance items with distance, calendar, or dual-axis intervals',
  'See OK, Due Soon, and Overdue states per item with the next due odometer and date',
  'Per-item warning thresholds and notes for the parts and fluids you prefer',
  'One-tap Mark Done, or automatic baseline updates when you log a service visit',
];

function MaintenancePlaceholder() {
  return (
    <AppShell>
      <PageHeader title="Maintenance" description={PAGE_DESCRIPTION} />
      <CycleTwoPlaceholder
        icon={Wrench}
        feature="Maintenance"
        title="Maintenance schedules are arriving in Cycle 2"
        description="The next cycle turns the schedule preview on each vehicle hub into a full editor, so you can add custom service items, tune intervals, and mark work as done."
        planned={PLANNED}
      />
    </AppShell>
  );
}

export default function MaintenancePage() {
  return (
    <Suspense
      fallback={
        <AppShell>
          <PageHeader title="Maintenance" description={PAGE_DESCRIPTION} />
          <LoadingRegion className="mx-auto max-w-2xl">
            <Skeleton className="h-96" />
          </LoadingRegion>
        </AppShell>
      }
    >
      <MaintenancePlaceholder />
    </Suspense>
  );
}
