'use client';

import { Suspense } from 'react';
import { Fuel } from 'lucide-react';
import { AppShell, CycleTwoPlaceholder, PageHeader } from '@/components/layout/AppShell';
import { LoadingRegion, Skeleton } from '@/components/ui/EmptyState';

const PAGE_DESCRIPTION = 'Fuel fill-ups, costs, and real-world efficiency trends.';

const PLANNED = [
  'Log fill-ups with odometer, volume, price per unit, total cost, and station',
  'Full-tank vs. partial-fill tracking for accurate efficiency calculations',
  'Efficiency trends (km/L, MPG, km/kWh) and cost-per-distance charts',
  'Cost per month and per fill-up in your preferred currency',
];

function FuelPlaceholder() {
  return (
    <AppShell>
      <PageHeader title="Fuel Log" description={PAGE_DESCRIPTION} />
      <CycleTwoPlaceholder
        icon={Fuel}
        feature="Fuel Log"
        title="Fuel tracking and efficiency charts are arriving in Cycle 2"
        description="The next cycle adds fill-up logging and turns consecutive full-tank entries into real-world efficiency and cost-per-distance insights for each vehicle."
        planned={PLANNED}
      />
    </AppShell>
  );
}

export default function FuelPage() {
  return (
    <Suspense
      fallback={
        <AppShell>
          <PageHeader title="Fuel Log" description={PAGE_DESCRIPTION} />
          <LoadingRegion className="mx-auto max-w-2xl">
            <Skeleton className="h-96" />
          </LoadingRegion>
        </AppShell>
      }
    >
      <FuelPlaceholder />
    </Suspense>
  );
}
