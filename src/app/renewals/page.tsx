'use client';

import { Suspense } from 'react';
import { ShieldCheck } from 'lucide-react';
import { AppShell, CycleTwoPlaceholder, PageHeader } from '@/components/layout/AppShell';
import { LoadingRegion, Skeleton } from '@/components/ui/EmptyState';

const PAGE_DESCRIPTION = 'Registration, insurance, inspection, and warranty expiry dates in one place.';

const PLANNED = [
  'Track registration, CTPL and comprehensive insurance, emissions, inspection, and warranty expiry dates',
  'PH LTO renewal window suggestions based on the plate number’s last digit',
  'Configurable reminder windows with OK, Due Soon, and Overdue states',
  'Store policy numbers, providers, costs, notes, and scanned documents per renewal',
];

function RenewalsPlaceholder() {
  return (
    <AppShell>
      <PageHeader title="Renewals" description={PAGE_DESCRIPTION} />
      <CycleTwoPlaceholder
        icon={ShieldCheck}
        feature="Renewals"
        title="Renewal tracking is arriving in Cycle 2"
        description="The next cycle adds expiry tracking for every document that keeps your vehicle legal and covered — with countdown badges and a PH LTO helper for registration."
        planned={PLANNED}
      />
    </AppShell>
  );
}

export default function RenewalsPage() {
  return (
    <Suspense
      fallback={
        <AppShell>
          <PageHeader title="Renewals" description={PAGE_DESCRIPTION} />
          <LoadingRegion className="mx-auto max-w-2xl">
            <Skeleton className="h-96" />
          </LoadingRegion>
        </AppShell>
      }
    >
      <RenewalsPlaceholder />
    </Suspense>
  );
}
