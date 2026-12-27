import { test, expect, type Locator, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';

/**
 * Car Care — Phase 2A end-to-end acceptance suite.
 *
 * Covers the Parts Shelf, Shop Directory & price comparison, bundled PMS
 * shop/DIY visits with shelf stock deduction and DIY savings, the 3/6/12-month
 * Cost Forecast with inline estimates, Vehicle Mods, the Dashboard DIY Savings
 * card + Mods toggle, v2 backup round-trip, backward-compatible Phase 1 (v1)
 * import, and responsive/overflow/accessibility/service-worker smoke checks.
 *
 * Runs across the `mobile` (390x844), `tablet` (768x1024), and `desktop`
 * (1440x900) Playwright projects defined in `playwright.config.ts`.
 *
 * Every test attaches strict runtime guards that fail on any `console.error`,
 * uncaught `pageerror`, or React hydration warning.
 */

interface RuntimeIssue {
  kind: string;
  text: string;
}

/** Fails the test on console errors, uncaught page errors, or hydration warnings. */
function attachRuntimeGuards(page: Page): RuntimeIssue[] {
  const issues: RuntimeIssue[] = [];

  page.on('pageerror', (error) => {
    issues.push({ kind: 'pageerror', text: error.message });
  });

  page.on('console', (message) => {
    const text = message.text();
    if (message.type() === 'error') {
      issues.push({ kind: 'console.error', text });
      return;
    }
    if (
      /hydrat|did not match|server rendered html|server-rendered html|text content does not match/i.test(
        text,
      )
    ) {
      issues.push({ kind: `console.${message.type()} (hydration)`, text });
    }
  });

  return issues;
}

function expectNoRuntimeIssues(issues: RuntimeIssue[]): void {
  expect(
    issues.map((issue) => `${issue.kind}: ${issue.text}`),
    'Expected zero console errors, page errors, and React hydration warnings',
  ).toEqual([]);
}

/** Waits until the app shell is mounted and every loading region has settled. */
async function waitForAppReady(page: Page): Promise<void> {
  await expect(page.locator('main#main-content')).toBeVisible();
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
}

async function gotoApp(page: Page, path: string): Promise<void> {
  await page.goto(path);
  await waitForAppReady(page);
}

/**
 * Selects the first `<option>` whose visible label contains `needle` and
 * returns its value. Avoids brittle dependency on dynamic option ordering.
 */
async function selectOptionContaining(select: Locator, needle: string): Promise<string> {
  const value = await select.locator('option').evaluateAll((options, target) => {
    for (const option of options) {
      if ((option.textContent ?? '').includes(target)) {
        return (option as HTMLOptionElement).value;
      }
    }
    return '';
  }, needle);
  expect(value, `Expected an <option> whose label contains "${needle}"`).not.toBe('');
  await select.selectOption(value);
  return value;
}

function firstItem<T>(items: T[], label: string): T {
  const value = items[0];
  if (value === undefined) {
    throw new Error(`Expected at least one ${label}`);
  }
  return value;
}

// Minimal shapes for the downloaded Phase 2A JSON backup so assertions stay type-safe.
interface BackupPart {
  name: string;
  category: string;
  vehicleId?: string | null;
  quantity: number;
  unit: string;
  minQuantity: number;
  unitCost: number;
}

interface BackupShop {
  name: string;
  isFavorite: boolean;
}

interface BackupMod {
  name: string;
  category: string;
  status: string;
  cost: number;
  vehicleId: string;
  isDiy: boolean;
}

interface BackupPartUsage {
  partName: string;
  quantityUsed: number;
  unit: string;
  unitCost: number;
  totalCost: number;
}

interface BackupServiceLog {
  title: string;
  isDiy: boolean;
  shopName?: string;
  shopId?: string | null;
  odometer: number;
  totalPartsCost: number;
  totalLaborCost: number;
  totalCost: number;
  estimatedShopCost?: number | null;
  partsUsed?: BackupPartUsage[];
}

interface BackupMaintenanceItem {
  name: string;
  estimatedCost?: number | null;
}

interface BackupVehicle {
  name: string;
  plateNumber?: string;
  currentOdometer: number;
  distanceUnit: string;
  fuelUnit: string;
}

interface BackupServiceItem {
  name: string;
  itemType: string;
  partsCost: number;
  laborCost: number;
}

interface Phase2ABackupFile {
  schemaVersion: number;
  exportedAt: string;
  data: {
    vehicles: BackupVehicle[];
    maintenanceItems: BackupMaintenanceItem[];
    serviceLogs: BackupServiceLog[];
    serviceLogItems: BackupServiceItem[];
    partsInventory: BackupPart[];
    shops: BackupShop[];
    vehicleMods: BackupMod[];
  };
}

/**
 * Valid synthetic Phase 1 (`schemaVersion: 1`) backup fixture. Intentionally
 * omits `partsInventory`, `shops`, and `vehicleMods` (the strict v1 schema does
 * not accept them) to prove backward-compatible import.
 */
const PHASE1_BACKUP = {
  schemaVersion: 1,
  exportedAt: '2026-01-15T08:00:00.000Z',
  data: {
    appSettings: {
      id: 'default',
      currencyCode: 'PHP',
      currencySymbol: '₱',
      defaultDistanceUnit: 'km',
      defaultWarningDistance: 500,
      defaultWarningDays: 14,
      defaultRenewalWarningDays: 30,
      useOdometerProjection: false,
      updatedAt: '2026-01-15T08:00:00.000Z',
    },
    vehicles: [
      {
        id: 'veh_phase1_honda_civic',
        name: '2020 Honda Civic',
        make: 'Honda',
        model: 'Civic',
        year: 2020,
        type: 'car',
        plateNumber: 'NCA 1234',
        distanceUnit: 'km',
        fuelUnit: 'L',
        currentOdometer: 25000,
        odometerUpdatedAt: '2026-01-15T07:00:00.000Z',
        isArchived: false,
        createdAt: '2026-01-15T07:00:00.000Z',
        updatedAt: '2026-01-15T07:00:00.000Z',
      },
    ],
    vehicleSpecs: [],
    maintenanceItems: [],
    serviceLogs: [],
    serviceLogItems: [],
    fuelLogs: [],
    renewals: [],
    attachments: [],
  },
} as const;

test.describe('Car Care — Phase 2A acceptance', () => {
  test('Test 1 — full Phase 2A lifecycle, DIY savings, forecast, mods, v2 round-trip & v1 import', async ({
    page,
  }, testInfo) => {
    test.setTimeout(180_000);
    const issues = attachRuntimeGuards(page);

    // -----------------------------------------------------------------------
    // 1. Fresh context starts empty — zero fake vehicles or Phase 2A records.
    // -----------------------------------------------------------------------
    await gotoApp(page, '/');
    await expect(
      page.getByRole('heading', { name: /Your garage is empty/ }),
    ).toBeVisible();
    await expect(page.getByRole('link', { name: 'Add Your First Vehicle' })).toBeVisible();
    await expect(page.locator('main article')).toHaveCount(0);

    // -----------------------------------------------------------------------
    // 2. Add 2022 Toyota Vios via /garage?new=1 with starter preset + baseline.
    // -----------------------------------------------------------------------
    await page.goto('/garage?new=1');
    const addDialog = page.getByRole('dialog', { name: 'Add Vehicle' });
    await expect(addDialog).toBeVisible();

    await addDialog.getByLabel('Vehicle Name').fill('2022 Toyota Vios');
    await addDialog.getByLabel(/^Make/).fill('Toyota');
    await addDialog.getByLabel(/^Model/).fill('Vios');
    await addDialog.getByLabel('Year', { exact: true }).fill('2022');
    await addDialog.getByLabel(/^Plate Number/).fill('NGA 4825');
    await addDialog.getByLabel('Distance Unit').selectOption('km');
    await addDialog.getByLabel('Fuel Unit').selectOption('L');
    await addDialog.getByLabel('Current Odometer', { exact: true }).fill('10000');

    await expect(addDialog.locator('#vehicle-apply-preset')).toBeChecked();
    await expect(addDialog.locator('#vehicle-set-baseline')).toBeChecked();
    await expect(
      addDialog.getByRole('radio', { name: /Gas\/Diesel Car/ }),
    ).toBeChecked();

    await addDialog.getByRole('button', { name: 'Add Vehicle & Schedule' }).click();
    await expect(addDialog).toBeHidden();
    await expect(page).toHaveURL(/\/garage$/);
    await expect(page.getByText('2022 Toyota Vios added to your garage.')).toBeVisible();

    const vehicleCard = page.locator('article').filter({ hasText: '2022 Toyota Vios' });
    await expect(vehicleCard).toHaveCount(1);
    await expect(vehicleCard).toContainText('10,000 km');
    const openHubLink = vehicleCard.getByRole('link', { name: 'Open Hub' });
    await expect(openHubLink).toBeVisible();
    const hubHref = await openHubLink.getAttribute('href');
    if (!hubHref) throw new Error('Expected the Open Hub link to have an href');
    expect(hubHref).toMatch(/^\/vehicles\/[^/]+$/);
    const vehicleId = hubHref.split('/')[2] ?? '';
    expect(vehicleId.length).toBeGreaterThan(0);

    // -----------------------------------------------------------------------
    // 3. Parts Shelf: add Oil (4 L) and Filter (1 pcs, min 2 -> Low Stock).
    // -----------------------------------------------------------------------
    await gotoApp(page, '/parts');
    await expect(page.getByRole('heading', { level: 1, name: 'Parts Shelf' })).toBeVisible();
    await expect(
      page.getByRole('heading', { name: 'Your Parts Shelf is empty' }),
    ).toBeVisible();

    await page.getByRole('button', { name: 'Add Part', exact: true }).click();
    let partDialog = page.getByRole('dialog', { name: 'Add Part' });
    await expect(partDialog).toBeVisible();
    await partDialog.getByLabel('Name', { exact: true }).fill('Toyota 0W-20 Oil');
    await partDialog.getByLabel('Category').selectOption('oil_fluid');
    await selectOptionContaining(partDialog.getByLabel('Scope / Vehicle'), '2022 Toyota Vios');
    await partDialog.getByLabel('Quantity').fill('4');
    await partDialog.getByLabel('Unit', { exact: true }).selectOption('L');
    await partDialog.getByLabel('Low-Stock Threshold').fill('2');
    await partDialog.getByLabel('Unit Cost').fill('450');
    await partDialog.getByRole('button', { name: 'Add Part', exact: true }).click();
    await expect(partDialog).toBeHidden();
    await expect(
      page.getByRole('status').filter({ hasText: 'Toyota 0W-20 Oil' }),
    ).toContainText('added to your Parts Shelf');

    const oilPartCard = page.locator('article').filter({ hasText: 'Toyota 0W-20 Oil' });
    await expect(oilPartCard).toHaveCount(1);
    await expect(oilPartCard).toContainText('Oil & Fluid');
    await expect(oilPartCard).toContainText('4 L');
    await expect(oilPartCard).toContainText('Reorder at 2 L');
    await expect(oilPartCard).toContainText('₱450.00 / L');
    await expect(oilPartCard).toContainText('₱1,800.00');
    await expect(oilPartCard.getByRole('link', { name: '2022 Toyota Vios' })).toHaveAttribute(
      'href',
      hubHref,
    );
    await expect(oilPartCard.getByText('Low Stock', { exact: true })).toHaveCount(0);

    await page.getByRole('button', { name: 'Add Part', exact: true }).click();
    partDialog = page.getByRole('dialog', { name: 'Add Part' });
    await expect(partDialog).toBeVisible();
    await partDialog.getByLabel('Name', { exact: true }).fill('Toyota Oil Filter');
    await partDialog.getByLabel('Category').selectOption('filter');
    await selectOptionContaining(partDialog.getByLabel('Scope / Vehicle'), '2022 Toyota Vios');
    await partDialog.getByLabel('Quantity').fill('1');
    await partDialog.getByLabel('Unit', { exact: true }).selectOption('pcs');
    await partDialog.getByLabel('Low-Stock Threshold').fill('2');
    await partDialog.getByLabel('Unit Cost').fill('350');
    await partDialog.getByRole('button', { name: 'Add Part', exact: true }).click();
    await expect(partDialog).toBeHidden();
    await expect(
      page.getByRole('status').filter({ hasText: 'Toyota Oil Filter' }),
    ).toContainText('added to your Parts Shelf');

    const filterPartCard = page.locator('article').filter({ hasText: 'Toyota Oil Filter' });
    await expect(filterPartCard).toHaveCount(1);
    await expect(filterPartCard).toContainText('Filter');
    await expect(filterPartCard).toContainText('1 pcs');
    await expect(filterPartCard).toContainText('Reorder at 2 pcs');
    await expect(filterPartCard.getByText('Low Stock', { exact: true })).toBeVisible();

    const partsSummary = page.locator('section[aria-label="Parts shelf summary"]');
    await expect(
      partsSummary.locator('div.cc-card').filter({ hasText: 'Total Parts' }),
    ).toContainText('2');
    await expect(
      partsSummary.locator('div.cc-card').filter({ hasText: 'Low Stock Items' }),
    ).toContainText('1');
    await expect(
      partsSummary.locator('div.cc-card').filter({ hasText: 'Stock Value' }),
    ).toContainText('₱2,150.00');

    const lowStockToggle = page.getByRole('button', { name: /Low Stock Only/ });
    await expect(lowStockToggle).toHaveAttribute('aria-pressed', 'false');
    await expect(lowStockToggle).toContainText('1');
    await lowStockToggle.click();
    await expect(lowStockToggle).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('main article')).toHaveCount(1);
    await expect(filterPartCard).toBeVisible();
    await expect(oilPartCard).toHaveCount(0);
    await expect(page.getByText(/Showing\s+1\s+of\s+2\s+parts/)).toBeVisible();
    await lowStockToggle.click();
    await expect(lowStockToggle).toHaveAttribute('aria-pressed', 'false');
    await expect(page.locator('main article')).toHaveCount(2);

    // -----------------------------------------------------------------------
    // 4. Shop Directory: add favorite shop RapidAuto PMS.
    // -----------------------------------------------------------------------
    await gotoApp(page, '/shops');
    await expect(
      page.getByRole('heading', { level: 1, name: 'Shops & Mechanics' }),
    ).toBeVisible();
    await expect(page.getByRole('heading', { name: 'No shops saved yet' })).toBeVisible();

    await page.getByRole('button', { name: 'Add Shop', exact: true }).click();
    const shopDialog = page.getByRole('dialog', { name: 'Add Shop' });
    await expect(shopDialog).toBeVisible();
    await shopDialog.getByLabel('Shop Name').fill('RapidAuto PMS');
    await shopDialog.getByRole('checkbox', { name: /Favorite Shop/ }).check();
    await shopDialog.getByRole('button', { name: 'Add Shop', exact: true }).click();
    await expect(shopDialog).toBeHidden();
    await expect(
      page.getByRole('status').filter({ hasText: 'RapidAuto PMS' }),
    ).toContainText('added to your shops');

    const shopCard = page.locator('article').filter({ hasText: 'RapidAuto PMS' });
    await expect(shopCard).toHaveCount(1);
    await expect(shopCard.getByText('Favorite', { exact: true })).toBeVisible();
    const shopDetail = page.locator('section[aria-label="Shop details for RapidAuto PMS"]');
    await expect(shopDetail).toBeVisible();
    await expect(shopDetail.getByRole('heading', { name: 'RapidAuto PMS' })).toBeVisible();
    await expect(
      shopDetail.getByText('Total Visits', { exact: true }).locator('..'),
    ).toContainText('0');
    await expect(
      shopDetail.getByText('Lifetime Spend', { exact: true }).locator('..'),
    ).toContainText('₱0.00');
    await expect(shopDetail).toContainText('No service visits linked to this shop yet');

    // -----------------------------------------------------------------------
    // 5. Shop service visit at RapidAuto PMS: 11,000 km, Oil & Filter 1500 + 800.
    // -----------------------------------------------------------------------
    await gotoApp(page, '/service?new=1');
    let visitDialog = page.getByRole('dialog', { name: 'Log Service Visit' });
    await expect(visitDialog).toBeVisible();
    await expect(
      visitDialog.locator('input[name="visit-performed-by"][value="shop"]'),
    ).toBeChecked();
    await visitDialog.locator('#visit-odometer').fill('11000');
    await visitDialog.getByLabel('Visit Title').fill('11,000 km Shop PMS');
    await selectOptionContaining(visitDialog.locator('#visit-shop-saved'), 'RapidAuto PMS');
    await expect(visitDialog.locator('#visit-shop')).toHaveValue('RapidAuto PMS');

    await visitDialog.getByRole('checkbox', { name: /Oil & Filter/ }).check();
    const shopOilRow = visitDialog
      .locator('li')
      .filter({ has: page.getByRole('checkbox', { name: /Oil & Filter/ }) });
    await expect(shopOilRow).toHaveCount(1);
    await shopOilRow.getByLabel('Parts Cost').fill('1500');
    await shopOilRow.getByLabel('Labor Cost').fill('800');

    const shopSummary = visitDialog.locator('dl[aria-label="Live cost summary"]');
    await expect(shopSummary).toContainText('₱1,500.00');
    await expect(shopSummary).toContainText('₱800.00');
    await expect(shopSummary).toContainText('₱2,300.00');
    await visitDialog.getByRole('button', { name: 'Save Visit' }).click();
    await expect(visitDialog).toBeHidden();
    await expect(page.getByText(/cleared 1 scheduled task/)).toBeVisible();

    const shopVisitArticle = page.locator('article').filter({ hasText: '11,000 km Shop PMS' });
    await expect(shopVisitArticle).toHaveCount(1);
    await expect(shopVisitArticle).toContainText('Shop');
    await expect(shopVisitArticle.getByRole('link', { name: 'RapidAuto PMS' })).toBeVisible();
    await expect(shopVisitArticle).toContainText('11,000 km');
    await expect(shopVisitArticle).toContainText('₱2,300.00');
    const shopVisitLine = shopVisitArticle.locator('li').filter({ hasText: 'Oil & Filter' });
    await expect(shopVisitLine).toHaveCount(1);
    await expect(shopVisitLine).toContainText('Parts ₱1,500.00 · Labor ₱800.00');

    // -----------------------------------------------------------------------
    // 6. DIY PMS visit: 2 L shelf oil + ₱2,500 shop quote -> ₱1,600 savings.
    // -----------------------------------------------------------------------
    await gotoApp(page, '/service?new=1');
    visitDialog = page.getByRole('dialog', { name: 'Log Service Visit' });
    await expect(visitDialog).toBeVisible();
    await visitDialog.getByText('DIY', { exact: true }).click();
    await expect(
      visitDialog.locator('input[name="visit-performed-by"][value="diy"]'),
    ).toBeChecked();
    await expect(visitDialog.locator('#visit-estimated-shop-cost')).toBeVisible();
    await visitDialog.locator('#visit-odometer').fill('12000');
    await visitDialog.getByLabel('Visit Title').fill('12,000 km DIY PMS');

    await visitDialog.getByRole('checkbox', { name: /Oil & Filter/ }).check();
    const diyOilRow = visitDialog
      .locator('li')
      .filter({ has: page.getByRole('checkbox', { name: /Oil & Filter/ }) });
    await expect(diyOilRow).toHaveCount(1);
    await diyOilRow.getByLabel('Parts Cost').fill('0');
    await diyOilRow.getByLabel('Labor Cost').fill('0');

    await selectOptionContaining(visitDialog.locator('#visit-part-select'), 'Toyota 0W-20 Oil');
    await visitDialog.locator('#visit-part-qty').fill('2');
    await expect(visitDialog.locator('#visit-part-add-line-item')).toBeChecked();
    await visitDialog.getByRole('button', { name: 'Add Part', exact: true }).click();

    const chosenParts = visitDialog.locator('ul[aria-label="Chosen shelf parts"] > li');
    await expect(chosenParts).toHaveCount(1);
    await expect(chosenParts).toContainText('Toyota 0W-20 Oil');
    await expect(chosenParts).toContainText('2 L');
    await expect(chosenParts).toContainText('₱900.00');

    const repairRow = visitDialog.locator('li').filter({ hasText: 'Repair 1' });
    await expect(repairRow).toHaveCount(1);
    await expect(repairRow.getByLabel('Repair Item', { exact: true })).toHaveValue(
      'Toyota 0W-20 Oil',
    );
    await expect(repairRow.getByLabel('Parts Cost')).toHaveValue('900');
    await expect(repairRow.getByLabel('Labor Cost')).toHaveValue('0');

    await visitDialog.locator('#visit-estimated-shop-cost').fill('2500');
    await expect(visitDialog.getByText('Est. DIY savings: ₱1,600.00')).toBeVisible();
    const diySummary = visitDialog.locator('dl[aria-label="Live cost summary"]');
    await expect(diySummary).toContainText('₱900.00');
    await expect(diySummary).toContainText('₱0.00');
    await visitDialog.getByRole('button', { name: 'Save Visit' }).click();
    await expect(visitDialog).toBeHidden();
    await expect(page.getByText(/cleared 1 scheduled task/)).toBeVisible();

    const diyVisitArticle = page.locator('article').filter({ hasText: '12,000 km DIY PMS' });
    await expect(diyVisitArticle).toHaveCount(1);
    await expect(diyVisitArticle).toContainText('DIY');
    await expect(diyVisitArticle).toContainText('12,000 km');
    await expect(diyVisitArticle).toContainText('₱900.00');
    await expect(diyVisitArticle).toContainText('DIY Savings: ₱1,600.00');
    const diyScheduledLine = diyVisitArticle.locator('li').filter({ hasText: 'Oil & Filter' });
    await expect(diyScheduledLine).toHaveCount(1);
    await expect(diyScheduledLine).toContainText('Parts ₱0.00 · Labor ₱0.00');
    const diyPartLine = diyVisitArticle.locator('li').filter({ hasText: 'Toyota 0W-20 Oil' });
    await expect(diyPartLine).toHaveCount(1);
    await expect(diyPartLine).toContainText('₱900.00');
    await expect(diyPartLine).toContainText('Parts ₱900.00 · Labor ₱0.00');
    await expect(
      diyVisitArticle.getByText('Parts used from shelf', { exact: true }),
    ).toBeVisible();
    await expect(
      diyVisitArticle.locator('dt').filter({ hasText: /^Toyota 0W-20 Oil$/ }),
    ).toBeVisible();
    await expect(diyVisitArticle.getByText('2 L · ₱900.00', { exact: true })).toBeVisible();

    // -----------------------------------------------------------------------
    // 7. Atomic shelf deduction: Oil 4 L -> 2 L (Low Stock), persists reload.
    // -----------------------------------------------------------------------
    await gotoApp(page, '/parts');
    const oilPartAfter = page.locator('article').filter({ hasText: 'Toyota 0W-20 Oil' });
    await expect(oilPartAfter).toHaveCount(1);
    await expect(oilPartAfter).toContainText('2 L');
    await expect(oilPartAfter).toContainText('Reorder at 2 L');
    await expect(oilPartAfter).toContainText('₱900.00');
    await expect(oilPartAfter.getByText('Low Stock', { exact: true })).toBeVisible();

    const partsSummaryAfter = page.locator('section[aria-label="Parts shelf summary"]');
    await expect(
      partsSummaryAfter.locator('div.cc-card').filter({ hasText: 'Low Stock Items' }),
    ).toContainText('2');
    await expect(
      partsSummaryAfter.locator('div.cc-card').filter({ hasText: 'Stock Value' }),
    ).toContainText('₱1,250.00');

    await page.reload();
    await waitForAppReady(page);
    const oilPartReloaded = page.locator('article').filter({ hasText: 'Toyota 0W-20 Oil' });
    await expect(oilPartReloaded).toHaveCount(1);
    await expect(oilPartReloaded).toContainText('2 L');
    await expect(oilPartReloaded.getByText('Low Stock', { exact: true })).toBeVisible();

    // -----------------------------------------------------------------------
    // 8. Shop detail & Price Comparison: RapidAuto PMS vs DIY from real logs.
    // -----------------------------------------------------------------------
    await gotoApp(page, '/shops');
    const shopCardAfter = page.locator('article').filter({ hasText: 'RapidAuto PMS' });
    await expect(shopCardAfter).toHaveCount(1);
    await expect(
      shopCardAfter.getByText('Visits', { exact: true }).locator('..'),
    ).toContainText('1');
    await expect(
      shopCardAfter.getByText('Lifetime Spend', { exact: true }).locator('..'),
    ).toContainText('₱2,300.00');

    const shopDetailAfter = page.locator('section[aria-label="Shop details for RapidAuto PMS"]');
    await expect(shopDetailAfter).toBeVisible();
    await expect(
      shopDetailAfter.getByText('Total Visits', { exact: true }).locator('..'),
    ).toContainText('1');
    await expect(
      shopDetailAfter.getByText('Lifetime Spend', { exact: true }).locator('..'),
    ).toContainText('₱2,300.00');
    await expect(
      shopDetailAfter.getByText('Active Warranties', { exact: true }).locator('..'),
    ).toContainText('0');
    const shopVisitHistory = shopDetailAfter.locator('ol > li');
    await expect(shopVisitHistory).toHaveCount(1);
    await expect(shopVisitHistory).toContainText('11,000 km Shop PMS');
    await expect(shopVisitHistory).toContainText('2022 Toyota Vios');
    await expect(shopVisitHistory).toContainText('11,000 km');
    await expect(shopVisitHistory).toContainText('₱2,300.00');

    const compareTab = page.getByRole('tab', { name: /Price Comparison/ });
    await compareTab.click();
    await expect(compareTab).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('tabpanel')).toBeVisible();

    const oilComparison = page.locator('article').filter({ hasText: 'Oil & Filter' });
    await expect(oilComparison).toHaveCount(1);
    await expect(oilComparison).toContainText('2 logged occurrences across 2 providers');
    await expect(oilComparison).toContainText('Price Spread');
    await expect(oilComparison).toContainText('Lowest avg ₱0.00');
    await expect(oilComparison).toContainText('Highest avg ₱2,300.00');

    const providerRows = oilComparison.locator('ul > li');
    await expect(providerRows).toHaveCount(2);
    const diyProviderRow = providerRows.filter({ hasText: 'DIY' });
    await expect(diyProviderRow).toHaveCount(1);
    await expect(diyProviderRow.getByText('DIY', { exact: true }).first()).toBeVisible();
    await expect(
      diyProviderRow.getByText('Visits', { exact: true }).locator('..'),
    ).toContainText('1');
    await expect(
      diyProviderRow.getByText('Avg Cost', { exact: true }).locator('..'),
    ).toContainText('₱0.00');
    await expect(
      diyProviderRow.getByText('Avg Cost', { exact: true }).locator('..'),
    ).toContainText('Lowest avg');
    await expect(diyProviderRow).toContainText('₱0.00 – ₱0.00');

    const rapidProviderRow = providerRows.filter({ hasText: 'RapidAuto PMS' });
    await expect(rapidProviderRow).toHaveCount(1);
    await expect(rapidProviderRow.getByRole('link', { name: 'RapidAuto PMS' })).toBeVisible();
    await expect(
      rapidProviderRow.getByText('Avg Cost', { exact: true }).locator('..'),
    ).toContainText('₱2,300.00');
    await expect(rapidProviderRow).toContainText('₱2,300.00 – ₱2,300.00');

    const diyPartComparison = page.locator('article').filter({ hasText: 'Toyota 0W-20 Oil' });
    await expect(diyPartComparison).toHaveCount(1);
    await expect(diyPartComparison).toContainText('1 logged occurrence across 1 provider');
    await expect(diyPartComparison).toContainText('Single provider logged');
    await expect(diyPartComparison).toContainText('₱900.00');

    // -----------------------------------------------------------------------
    // 9. Cost Forecast: 3 / 6 / 12-month horizons + inline estimate updates live.
    //
    // Two real Oil & Filter line items (₱2,300 shop + ₱0 DIY) yield a ₱1,150
    // historical average in the 12-month horizon, so the item is already priced
    // from history; the inline Set estimate overrides it to ₱1,200 live.
    // -----------------------------------------------------------------------
    await gotoApp(page, '/forecast');
    const main = page.locator('main#main-content');
    await expect(main.getByRole('heading', { level: 1, name: 'Cost Forecast' })).toBeVisible();
    const horizonGroup = main.getByRole('group', { name: 'Forecast horizon' });
    const months3 = horizonGroup.getByRole('button', { name: '3 Months' });
    const months6 = horizonGroup.getByRole('button', { name: '6 Months' });
    const months12 = horizonGroup.getByRole('button', { name: '12 Months' });
    await expect(months6).toHaveAttribute('aria-pressed', 'true');

    const forecastSummary = main.locator('section[aria-label="Forecast summary"]');
    const projectedCard = (months: 3 | 6 | 12) =>
      forecastSummary.locator('div.cc-card').filter({ hasText: `Projected Spend (${months} mo)` });
    const unestimatedCard = forecastSummary
      .locator('div.cc-card')
      .filter({ hasText: 'Unestimated Items' });

    await expect(projectedCard(6)).toBeVisible();
    await expect(projectedCard(6)).toContainText('₱0.00');
    await expect(unestimatedCard).toBeVisible();
    await expect(unestimatedCard.locator('p').nth(1)).toHaveText('0');
    await expect(main.getByText('No upcoming items in this horizon')).toBeVisible();

    await months3.click();
    await expect(months3).toHaveAttribute('aria-pressed', 'true');
    await expect(projectedCard(3)).toBeVisible();
    await expect(projectedCard(3)).toContainText('₱0.00');
    await expect(main.getByText('No upcoming items in this horizon')).toBeVisible();

    await months6.click();
    await expect(months6).toHaveAttribute('aria-pressed', 'true');
    await expect(projectedCard(6)).toBeVisible();
    await expect(main.getByText('No upcoming items in this horizon')).toBeVisible();

    await months12.click();
    await expect(months12).toHaveAttribute('aria-pressed', 'true');
    await expect(projectedCard(12)).toBeVisible();
    await expect(projectedCard(12)).toContainText('₱1,150.00');
    await expect(unestimatedCard.locator('p').nth(1)).toHaveText('0');
    await expect(unestimatedCard).toContainText('All upcoming items have a real cost.');

    const forecastSchedule = main.locator('section[aria-labelledby="forecast-schedule-heading"]');
    await expect(forecastSchedule.locator('ul > li')).toHaveCount(1);
    const oilForecastCard = forecastSchedule.locator('ul > li').filter({ hasText: 'Oil & Filter' });
    await expect(oilForecastCard).toHaveCount(1);
    await expect(oilForecastCard.getByRole('heading', { name: 'Oil & Filter' })).toBeVisible();
    await expect(oilForecastCard).toContainText('Avg of 2 past visits');
    await expect(oilForecastCard).toContainText('₱1,150.00');
    await expect(oilForecastCard.getByRole('button', { name: 'Set estimate' })).toBeVisible();

    const unestimatedOnly = main.getByRole('button', { name: /Unestimated Only/ });
    await expect(unestimatedOnly).toContainText('0');
    await unestimatedOnly.click();
    await expect(unestimatedOnly).toHaveAttribute('aria-pressed', 'true');
    await expect(main.getByText('No unestimated items in this horizon')).toBeVisible();
    await main.getByRole('button', { name: /All Upcoming/ }).click();
    await expect(oilForecastCard).toBeVisible();

    await oilForecastCard.getByRole('button', { name: 'Set estimate' }).click();
    const estimateInput = oilForecastCard.getByLabel('Estimated cost for Oil & Filter');
    await expect(estimateInput).toBeVisible();
    await estimateInput.fill('1200');
    await oilForecastCard.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByText('Estimate saved for Oil & Filter.')).toBeVisible();
    await expect(oilForecastCard).toContainText('User estimate');
    await expect(oilForecastCard).toContainText('₱1,200.00');
    await expect(oilForecastCard.getByRole('button', { name: 'Edit estimate' })).toBeVisible();
    await expect(projectedCard(12)).toContainText('₱1,200.00');
    await expect(projectedCard(12)).not.toContainText('₱1,150.00');
    await expect(main.locator('svg.recharts-surface').first()).toBeVisible();

    // -----------------------------------------------------------------------
    // 10. Vehicle Hub Mods log: add installed 3M Ceramic Tint (exterior, 8500).
    // -----------------------------------------------------------------------
    await gotoApp(page, `/vehicles/${vehicleId}`);
    await expect(
      page.getByRole('heading', { level: 1, name: '2022 Toyota Vios' }),
    ).toBeVisible();
    const modsSection = page.locator('section[aria-labelledby="vehicle-mods-heading"]');
    await expect(modsSection).toBeVisible();
    await expect(
      modsSection.getByRole('heading', { name: 'Mods & Upgrades', exact: true }),
    ).toBeVisible();
    await expect(
      modsSection.getByText('Separate from routine maintenance', { exact: true }),
    ).toBeVisible();
    await expect(modsSection.getByText('No mods & upgrades yet')).toBeVisible();

    await modsSection.getByRole('button', { name: 'Add Mod' }).first().click();
    const modDialog = page.getByRole('dialog', { name: 'Add Mod' });
    await expect(modDialog).toBeVisible();
    await modDialog.getByLabel('Name', { exact: true }).fill('3M Ceramic Tint');
    await modDialog.getByLabel('Category').selectOption('exterior');
    await modDialog.getByLabel('Status').selectOption('installed');
    await modDialog.getByLabel('Cost', { exact: true }).fill('8500');
    await modDialog.getByRole('button', { name: 'Add Mod', exact: true }).click();
    await expect(modDialog).toBeHidden();

    const modCard = modsSection.locator('li').filter({ hasText: '3M Ceramic Tint' });
    await expect(modCard).toHaveCount(1);
    await expect(modCard).toContainText('Exterior');
    await expect(modCard).toContainText('Installed');
    await expect(modCard).toContainText('₱8,500.00');
    await expect(
      modsSection.getByText('Installed Mods Total', { exact: true }).locator('..'),
    ).toContainText('₱8,500.00');
    await expect(
      modsSection.getByText('Installed Count', { exact: true }).locator('..'),
    ).toContainText('1');

    await page.reload();
    await waitForAppReady(page);
    const modCardReloaded = page
      .locator('section[aria-labelledby="vehicle-mods-heading"] li')
      .filter({ hasText: '3M Ceramic Tint' });
    await expect(modCardReloaded).toHaveCount(1);
    await expect(modCardReloaded).toContainText('₱8,500.00');

    // -----------------------------------------------------------------------
    // 11. Dashboard: DIY Savings ₱1,600 & Cost Analytics excludes mods by default.
    // -----------------------------------------------------------------------
    await gotoApp(page, '/');
    const dashboard = page.locator('main#main-content');
    await expect(
      dashboard.getByRole('heading', { level: 1, name: 'Overview' }),
    ).toBeVisible();

    const diyCard = dashboard.locator('section[aria-labelledby="diy-savings-heading"]');
    await expect(diyCard).toBeVisible();
    await expect(diyCard.getByRole('heading', { name: 'DIY Savings' })).toBeVisible();
    await expect(diyCard).toContainText('₱1,600.00');
    await expect(diyCard).toContainText('1 of 1 DIY visits compared');
    await expect(diyCard).toContainText('₱900.00');
    await expect(diyCard).toContainText('₱2,500.00');
    const recentSavings = diyCard.locator('ul[aria-label="Recent DIY savings"] > li');
    await expect(recentSavings).toHaveCount(1);
    await expect(recentSavings).toContainText('12,000 km DIY PMS');
    await expect(recentSavings).toContainText('2022 Toyota Vios');
    await expect(recentSavings).toContainText('Saved ₱1,600.00');
    await expect(recentSavings).toContainText('₱900.00 actual vs ₱2,500.00 quoted');

    const analytics = dashboard.locator('section[aria-labelledby="cost-analytics-heading"]');
    await expect(analytics).toBeVisible();
    const includeModsSwitch = analytics.getByRole('switch', {
      name: 'Include Mods & Upgrades',
    });
    await expect(includeModsSwitch).toHaveAttribute('aria-checked', 'false');
    await expect(analytics).toContainText('Mods excluded (₱8,500.00)');
    await expect(analytics).toContainText('maintenance, repairs, fuel, and paperwork');
    await expect(analytics.locator('ul[aria-label="Spend by category"] > li')).toHaveCount(4);

    for (const label of ['This Month', 'This Year', 'Lifetime Spend']) {
      const card = analytics.locator('div.cc-card').filter({ hasText: label });
      await expect(card, `spend KPI ${label} before mods`).toHaveCount(1);
      await expect(card).toContainText('₱3,200.00');
    }
    let categoryRows = analytics.locator('ul[aria-label="Spend by category"] > li');
    await expect(categoryRows.filter({ hasText: 'Maintenance' })).toContainText('₱2,300.00');
    await expect(categoryRows.filter({ hasText: 'Repairs' })).toContainText('₱900.00');
    await expect(categoryRows.filter({ hasText: 'Mods & Upgrades' })).toHaveCount(0);

    await includeModsSwitch.click();
    await expect(includeModsSwitch).toHaveAttribute('aria-checked', 'true');
    await expect(analytics).toContainText('Mods included');
    await expect(analytics).not.toContainText('Mods excluded (₱8,500.00)');
    await expect(analytics).toContainText('maintenance, repairs, fuel, paperwork, and mods');
    for (const label of ['This Month', 'This Year', 'Lifetime Spend']) {
      const card = analytics.locator('div.cc-card').filter({ hasText: label });
      await expect(card, `spend KPI ${label} with mods`).toContainText('₱11,700.00');
    }
    categoryRows = analytics.locator('ul[aria-label="Spend by category"] > li');
    await expect(categoryRows).toHaveCount(5);
    await expect(categoryRows.filter({ hasText: 'Mods & Upgrades' })).toContainText('₱8,500.00');
    await expect(categoryRows.filter({ hasText: 'Maintenance' })).toContainText('₱2,300.00');
    await expect(categoryRows.filter({ hasText: 'Repairs' })).toContainText('₱900.00');
    await expect(analytics.locator('svg.recharts-surface').first()).toBeVisible();
    await expect(analytics.locator('.recharts-bar-rectangle').first()).toBeVisible();

    await includeModsSwitch.click();
    await expect(includeModsSwitch).toHaveAttribute('aria-checked', 'false');
    await expect(
      analytics.locator('div.cc-card').filter({ hasText: 'Lifetime Spend' }),
    ).toContainText('₱3,200.00');

    // -----------------------------------------------------------------------
    // 12. Settings: export v2 backup, clear all data, restore v2 & verify.
    // -----------------------------------------------------------------------
    await gotoApp(page, '/settings');
    await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();

    const [backupDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Export Full Backup (JSON)' }).click(),
    ]);
    expect(backupDownload.suggestedFilename()).toMatch(
      /^car-care-backup-\d{4}-\d{2}-\d{2}\.json$/,
    );
    const backupPath = testInfo.outputPath('phase2a-backup-v2.json');
    await backupDownload.saveAs(backupPath);
    const backupRaw = await readFile(backupPath, 'utf8');
    const backup = JSON.parse(backupRaw) as Phase2ABackupFile;

    expect(backup.schemaVersion).toBe(2);
    expect(backup.data.vehicles).toHaveLength(1);
    expect(firstItem(backup.data.vehicles, 'backup vehicle')).toMatchObject({
      name: '2022 Toyota Vios',
      plateNumber: 'NGA 4825',
      currentOdometer: 12000,
      distanceUnit: 'km',
      fuelUnit: 'L',
    });

    const backupMaintOil = backup.data.maintenanceItems.find(
      (item) => item.name === 'Oil & Filter',
    );
    expect(backupMaintOil?.estimatedCost).toBe(1200);

    expect(backup.data.serviceLogs).toHaveLength(2);
    const backupShopVisit = backup.data.serviceLogs.find(
      (log) => log.title === '11,000 km Shop PMS',
    );
    expect(backupShopVisit).toMatchObject({
      isDiy: false,
      shopName: 'RapidAuto PMS',
      odometer: 11000,
      totalPartsCost: 1500,
      totalLaborCost: 800,
      totalCost: 2300,
    });
    expect(backupShopVisit?.shopId).toBeTruthy();
    expect(backupShopVisit?.partsUsed ?? []).toHaveLength(0);

    const backupDiyVisit = backup.data.serviceLogs.find(
      (log) => log.title === '12,000 km DIY PMS',
    );
    expect(backupDiyVisit).toMatchObject({
      isDiy: true,
      odometer: 12000,
      totalPartsCost: 900,
      totalLaborCost: 0,
      totalCost: 900,
      estimatedShopCost: 2500,
    });
    expect(backupDiyVisit?.partsUsed ?? []).toHaveLength(1);
    expect(firstItem(backupDiyVisit?.partsUsed ?? [], 'DIY parts used')).toMatchObject({
      partName: 'Toyota 0W-20 Oil',
      quantityUsed: 2,
      unit: 'L',
      unitCost: 450,
      totalCost: 900,
    });
    expect(backup.data.serviceLogItems).toHaveLength(3);

    expect(backup.data.partsInventory).toHaveLength(2);
    const backupOil = backup.data.partsInventory.find(
      (part) => part.name === 'Toyota 0W-20 Oil',
    );
    expect(backupOil).toMatchObject({
      category: 'oil_fluid',
      vehicleId,
      quantity: 2,
      unit: 'L',
      minQuantity: 2,
      unitCost: 450,
    });
    const backupFilter = backup.data.partsInventory.find(
      (part) => part.name === 'Toyota Oil Filter',
    );
    expect(backupFilter).toMatchObject({
      category: 'filter',
      vehicleId,
      quantity: 1,
      unit: 'pcs',
      minQuantity: 2,
      unitCost: 350,
    });

    expect(backup.data.shops).toHaveLength(1);
    expect(firstItem(backup.data.shops, 'backup shop')).toMatchObject({
      name: 'RapidAuto PMS',
      isFavorite: true,
    });

    expect(backup.data.vehicleMods).toHaveLength(1);
    expect(firstItem(backup.data.vehicleMods, 'backup mod')).toMatchObject({
      name: '3M Ceramic Tint',
      category: 'exterior',
      status: 'installed',
      cost: 8500,
      vehicleId,
      isDiy: false,
    });

    await page.getByRole('button', { name: 'Clear All Data' }).click();
    const clearDialog = page.getByRole('alertdialog', { name: 'Clear all data?' });
    await expect(clearDialog).toBeVisible();
    await clearDialog
      .getByRole('button', { name: 'Yes, Permanently Clear All Data' })
      .click();
    await expect(clearDialog).toBeHidden();
    await expect(page.getByText(/All data cleared\./)).toBeVisible();

    await gotoApp(page, '/');
    await expect(
      page.getByRole('heading', { name: /Your garage is empty/ }),
    ).toBeVisible();
    await gotoApp(page, '/parts');
    await expect(
      page.getByRole('heading', { name: 'Your Parts Shelf is empty' }),
    ).toBeVisible();
    await expect(page.locator('main article')).toHaveCount(0);
    await gotoApp(page, '/shops');
    await expect(page.getByRole('heading', { name: 'No shops saved yet' })).toBeVisible();
    await expect(page.locator('main article')).toHaveCount(0);

    await gotoApp(page, '/settings');
    await page.locator('#backup-restore-file').setInputFiles(backupPath);
    const restoreDialog = page.getByRole('alertdialog', { name: 'Restore this backup?' });
    await expect(restoreDialog).toBeVisible();
    await expect(restoreDialog).toContainText('Backup preview');
    await expect(restoreDialog).toContainText('Schema v2');
    const previewCount = (label: string) =>
      restoreDialog.locator('dl > div').filter({ hasText: label });
    await expect(previewCount('Vehicles')).toContainText('1');
    await expect(previewCount('Maintenance items')).toContainText('12');
    await expect(previewCount('Service logs')).toContainText('2');
    await expect(previewCount('Parts')).toContainText('2');
    await expect(previewCount('Shops')).toContainText('1');
    await expect(previewCount('Mods')).toContainText('1');
    await restoreDialog.getByRole('button', { name: 'Replace My Data & Restore' }).click();
    await expect(restoreDialog).toBeHidden();
    await expect(page.getByText(/Backup restored — 1 vehicles/)).toBeVisible();

    await gotoApp(page, '/parts');
    const restoredOilCard = page.locator('article').filter({ hasText: 'Toyota 0W-20 Oil' });
    await expect(restoredOilCard).toHaveCount(1);
    await expect(restoredOilCard).toContainText('2 L');
    await expect(restoredOilCard.getByText('Low Stock', { exact: true })).toBeVisible();
    const restoredFilterCard = page.locator('article').filter({ hasText: 'Toyota Oil Filter' });
    await expect(restoredFilterCard).toHaveCount(1);
    await expect(restoredFilterCard).toContainText('1 pcs');
    await expect(restoredFilterCard.getByText('Low Stock', { exact: true })).toBeVisible();

    await gotoApp(page, '/shops');
    const restoredShopCard = page.locator('article').filter({ hasText: 'RapidAuto PMS' });
    await expect(restoredShopCard).toHaveCount(1);
    await expect(restoredShopCard).toContainText('Favorite');
    const restoredShopDetail = page.locator(
      'section[aria-label="Shop details for RapidAuto PMS"]',
    );
    await expect(
      restoredShopDetail.getByText('Total Visits', { exact: true }).locator('..'),
    ).toContainText('1');
    await expect(
      restoredShopDetail.getByText('Lifetime Spend', { exact: true }).locator('..'),
    ).toContainText('₱2,300.00');

    await gotoApp(page, `/vehicles/${vehicleId}`);
    const restoredModCard = page
      .locator('section[aria-labelledby="vehicle-mods-heading"] li')
      .filter({ hasText: '3M Ceramic Tint' });
    await expect(restoredModCard).toHaveCount(1);
    await expect(restoredModCard).toContainText('₱8,500.00');

    await gotoApp(page, '/');
    const restoredDiyCard = page.locator('section[aria-labelledby="diy-savings-heading"]');
    await expect(restoredDiyCard).toContainText('₱1,600.00');
    await expect(
      page.locator('section[aria-labelledby="cost-analytics-heading"]'),
    ).toContainText('Mods excluded (₱8,500.00)');

    // -----------------------------------------------------------------------
    // 13. Backward-compatible Phase 1 (v1) import: 2020 Honda Civic, no Phase 2A.
    // -----------------------------------------------------------------------
    await gotoApp(page, '/settings');
    await page.locator('#backup-restore-file').setInputFiles({
      name: 'phase1-backup.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(PHASE1_BACKUP, null, 2)),
    });
    const v1Dialog = page.getByRole('alertdialog', { name: 'Restore this backup?' });
    await expect(v1Dialog).toBeVisible();
    await expect(v1Dialog).toContainText('Backup preview');
    await expect(v1Dialog).toContainText('Schema v1');
    await expect(v1Dialog).toContainText('Phase 1 backup (Schema v1)');
    await expect(
      v1Dialog.locator('dl > div').filter({ hasText: 'Vehicles' }),
    ).toContainText('1');
    await expect(v1Dialog.locator('dl > div').filter({ hasText: 'Mods' })).toHaveCount(0);
    await v1Dialog.getByRole('button', { name: 'Replace My Data & Restore' }).click();
    await expect(v1Dialog).toBeHidden();
    await expect(page.getByText(/Backup restored — 1 vehicles/)).toBeVisible();

    await gotoApp(page, '/garage');
    const phase1VehicleCard = page.locator('article').filter({ hasText: '2020 Honda Civic' });
    await expect(phase1VehicleCard).toHaveCount(1);
    await expect(phase1VehicleCard).toContainText('NCA 1234');
    await expect(phase1VehicleCard).toContainText('25,000 km');
    await expect(page.locator('article').filter({ hasText: '2022 Toyota Vios' })).toHaveCount(0);

    await gotoApp(page, '/parts');
    await expect(
      page.getByRole('heading', { name: 'Your Parts Shelf is empty' }),
    ).toBeVisible();
    await expect(page.locator('main article')).toHaveCount(0);

    await gotoApp(page, '/shops');
    await expect(page.getByRole('heading', { name: 'No shops saved yet' })).toBeVisible();
    await expect(page.locator('main article')).toHaveCount(0);

    await gotoApp(page, '/vehicles/veh_phase1_honda_civic');
    await expect(
      page.getByRole('heading', { level: 1, name: '2020 Honda Civic' }),
    ).toBeVisible();
    const phase1ModsSection = page.locator('section[aria-labelledby="vehicle-mods-heading"]');
    await expect(phase1ModsSection).toBeVisible();
    await expect(phase1ModsSection.getByText('No mods & upgrades yet')).toBeVisible();

    expectNoRuntimeIssues(issues);
  });

  test('Test 2 — Phase 2A responsive layout, overflow, accessibility & SW smoke across viewports', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const issues = attachRuntimeGuards(page);

    const viewport = page.viewportSize();
    if (!viewport) throw new Error('Expected a configured viewport for this Playwright project');

    // Seed the sample garage via Settings (the only opt-in seed path).
    await gotoApp(page, '/settings');
    await page.getByRole('button', { name: 'Load Sample Garage' }).click();
    await expect(page.getByText(/Sample garage loaded — 2 demo vehicles/)).toBeVisible();

    // Discover the first sample vehicle hub from the Garage UI.
    await gotoApp(page, '/garage');
    const openHubLink = page.getByRole('link', { name: 'Open Hub' }).first();
    await expect(openHubLink).toBeVisible();
    const hubHref = await openHubLink.getAttribute('href');
    if (!hubHref) throw new Error('Expected the Open Hub link to have an href');
    expect(hubHref).toMatch(/^\/vehicles\/[^/]+$/);

    const assertLayout = async (routePath: string) => {
      // Accessible landmarks: skip link + single main landmark.
      const skipLink = page.getByRole('link', { name: 'Skip to main content' });
      await expect(skipLink, `skip link on ${routePath}`).toHaveCount(1);
      await expect(skipLink).toHaveAttribute('href', '#main-content');
      const main = page.locator('main#main-content');
      await expect(main, `main landmark on ${routePath}`).toHaveCount(1);
      await expect(main).toBeVisible();

      // Accessible heading structure: one h1 per route; every image has alt text.
      await expect(page.locator('h1'), `single h1 on ${routePath}`).toHaveCount(1);
      await expect(page.locator('img:not([alt])'), `alt text on ${routePath}`).toHaveCount(0);

      // Zero horizontal overflow at the active project's viewport.
      const metrics = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        bodyScrollWidth: document.body.scrollWidth,
        innerWidth: window.innerWidth,
      }));
      expect(metrics.innerWidth, `viewport width on ${routePath}`).toBe(viewport.width);
      expect(
        metrics.scrollWidth,
        `${routePath} overflows horizontally at ${metrics.innerWidth}px (scrollWidth=${metrics.scrollWidth})`,
      ).toBeLessThanOrEqual(metrics.innerWidth + 1);
      expect(
        metrics.bodyScrollWidth,
        `${routePath} body overflows horizontally at ${metrics.innerWidth}px (bodyScrollWidth=${metrics.bodyScrollWidth})`,
      ).toBeLessThanOrEqual(metrics.innerWidth + 1);
    };

    const routes: Array<{ path: string; ready: () => Promise<void> }> = [
      {
        path: '/',
        ready: async () => {
          await expect(
            page.getByRole('heading', { level: 1, name: 'Overview' }),
          ).toBeVisible();
          await expect(
            page.getByRole('heading', { name: 'Due Next · Attention Queue' }),
          ).toBeVisible();
          await expect(page.getByRole('heading', { name: 'DIY Savings' })).toBeVisible();
          await expect(page.getByRole('heading', { name: 'Cost Analytics' })).toBeVisible();
        },
      },
      {
        path: '/parts',
        ready: async () => {
          await expect(
            page.getByRole('heading', { level: 1, name: 'Parts Shelf' }),
          ).toBeVisible();
          await expect(page.getByRole('button', { name: 'Add Part', exact: true })).toBeVisible();
          await expect(page.locator('main article').first()).toBeVisible();
        },
      },
      {
        path: '/shops',
        ready: async () => {
          await expect(
            page.getByRole('heading', { level: 1, name: 'Shops & Mechanics' }),
          ).toBeVisible();
          await expect(page.getByRole('tablist', { name: 'Shop views' })).toBeVisible();
          await expect(page.locator('main article').first()).toBeVisible();
          await expect(page.locator('section[id="shop-detail-panel"]')).toBeVisible();
        },
      },
      {
        path: '/forecast',
        ready: async () => {
          await expect(
            page.getByRole('heading', { level: 1, name: 'Cost Forecast' }),
          ).toBeVisible();
          await expect(page.getByRole('group', { name: 'Forecast horizon' })).toBeVisible();
          await expect(page.getByText('Projected Spend (6 mo)')).toBeVisible();
          await expect(page.getByRole('heading', { name: 'Upcoming Schedule' })).toBeVisible();
        },
      },
      {
        path: hubHref,
        ready: async () => {
          await expect(page.locator('section[aria-labelledby="vehicle-title"]')).toBeVisible();
          await expect(page.getByRole('heading', { name: 'Quick Specs' })).toBeVisible();
          await expect(
            page.getByRole('heading', { name: 'Mods & Upgrades', exact: true }),
          ).toBeVisible();
          await expect(
            page.locator('section[aria-labelledby="vehicle-mods-heading"]'),
          ).toBeVisible();
        },
      },
    ];

    for (const route of routes) {
      await gotoApp(page, route.path);
      await route.ready();
      await assertLayout(route.path);
    }

    // Interactive responsive checks on Phase 2A controls.
    await gotoApp(page, '/parts');
    const lowStockToggle = page.getByRole('button', { name: /Low Stock Only/ });
    await lowStockToggle.click();
    await expect(lowStockToggle).toHaveAttribute('aria-pressed', 'true');
    await assertLayout('/parts (Low Stock Only)');
    await lowStockToggle.click();
    await expect(lowStockToggle).toHaveAttribute('aria-pressed', 'false');

    await gotoApp(page, '/shops');
    const compareTab = page.getByRole('tab', { name: /Price Comparison/ });
    await compareTab.click();
    await expect(compareTab).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('tabpanel')).toBeVisible();
    await assertLayout('/shops (Price Comparison)');
    await page.getByRole('tab', { name: /^Directory/ }).click();
    await expect(page.getByRole('tab', { name: /^Directory/ })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await assertLayout('/shops (Directory)');

    await gotoApp(page, '/forecast');
    const horizonGroup = page.getByRole('group', { name: 'Forecast horizon' });
    for (const label of ['3 Months', '6 Months', '12 Months'] as const) {
      const horizonButton = horizonGroup.getByRole('button', { name: label });
      await horizonButton.click();
      await expect(horizonButton).toHaveAttribute('aria-pressed', 'true');
      await assertLayout(`/forecast (${label})`);
    }

    await gotoApp(page, '/');
    const includeModsSwitch = page.getByRole('switch', { name: 'Include Mods & Upgrades' });
    await expect(includeModsSwitch).toBeVisible();
    await includeModsSwitch.click();
    await expect(includeModsSwitch).toHaveAttribute('aria-checked', 'true');
    await assertLayout('/ (Mods included)');
    await includeModsSwitch.click();
    await expect(includeModsSwitch).toHaveAttribute('aria-checked', 'false');

    // Keyboard-accessible skip link on a Phase 2A route.
    await gotoApp(page, '/parts');
    await expect(page.getByRole('button', { name: 'Add Part', exact: true })).toBeVisible();
    const skipLink = page.getByRole('link', { name: 'Skip to main content' });
    await page.keyboard.press('Tab');
    await expect(skipLink).toBeFocused();
    await expect(skipLink).toBeVisible();
    expect(await skipLink.evaluate((element) => window.getComputedStyle(element).position)).toBe(
      'fixed',
    );
    await page.keyboard.press('Enter');
    await expect(page.locator('main#main-content')).toBeFocused();

    // Service worker smoke: /sw.js is served JS and precaches Phase 2A routes.
    const swResponse = await page.request.get('/sw.js');
    expect(swResponse.status()).toBe(200);
    const swContentType = swResponse.headers()['content-type'] ?? '';
    expect(swContentType).toMatch(/^(application|text)\/javascript(;|$)/);
    const swBody = await swResponse.text();
    expect(swBody).toContain('car-care-shell');
    for (const routePath of ['/parts', '/shops', '/forecast']) {
      expect(swBody, `service worker precaches ${routePath}`).toContain(`'${routePath}'`);
    }

    const swState = await page.evaluate(async () => {
      if (!('serviceWorker' in navigator)) return { supported: false, active: false };
      const registration = await Promise.race([
        navigator.serviceWorker.ready,
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 10_000)),
      ]);
      return { supported: true, active: Boolean(registration?.active) };
    });
    expect(swState.supported).toBe(true);
    expect(swState.active).toBe(true);

    expectNoRuntimeIssues(issues);
  });
});
