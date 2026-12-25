'use client';

import { Suspense } from 'react';
import { ClipboardList } from 'lucide-react';
import { AppShell, CycleTwoPlaceholder, PageHeader } from '@/components/layout/AppShell';
import { LoadingRegion, Skeleton } from '@/components/ui/EmptyState';

const PAGE_DESCRIPTION = 'Every repair, DIY job, and receipt in one service timeline.';

const PLANNED = [
  'Log service visits with line items for scheduled maintenance and one-off repairs',
  'Track parts cost, labor cost, shop name, DIY vs. shop work, and warranty expiry',
  'Attach receipts, invoices, and photos to each visit',
  'Advance maintenance baselines automatically and print a clean Service Passport',
];

function ServicePlaceholder() {
  return (
    <AppShell>
      <PageHeader title="Service History" description={PAGE_DESCRIPTION} />
      <CycleTwoPlaceholder
        icon={ClipboardList}
        feature="Service History"
        title="Service history and receipts are arriving in Cycle 2"
        description="The next cycle adds a complete service ledger for every vehicle — what was done, when, at what odometer, what it cost, and proof in the form of attached receipts."
        planned={PLANNED}
      />
    </AppShell>
  );
}

export default function ServicePage() {
  return (
    <Suspense
      fallback={
        <AppShell>
          <PageHeader title="Service History" description={PAGE_DESCRIPTION} />
          <LoadingRegion className="mx-auto max-w-2xl">
            <Skeleton className="h-96" />
          </LoadingRegion>
        </AppShell>
      }
    >
      <ServicePlaceholder />
    </Suspense>
  );
}
