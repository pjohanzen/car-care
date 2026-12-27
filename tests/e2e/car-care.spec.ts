import { test, expect, type Locator, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';

/**
 * Car Care — Phase 1 MVP end-to-end acceptance suite.
 *
 * Runs across the `mobile` (390x844), `tablet` (768x1024), and `desktop`
 * (1440x900) Playwright projects defined in `playwright.config.ts`.
 *
 * Every test attaches strict runtime guards that fail on any `console.error`,
 * uncaught `pageerror`, or React hydration warning.
 */

/** Valid 1x1 PNG used as a synthetic receipt attachment. */
const PNG_RECEIPT = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64',
);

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

function firstItem<T>(items: T[], label: string): T {
  const value = items[0];
  if (value === undefined) {
    throw new Error(`Expected at least one ${label}`);
  }
  return value;
}

// Minimal shapes for the downloaded JSON backup so assertions stay type-safe.
interface BackupVehicle {
  name: string;
  make: string;
  model: string;
  year: number;
  plateNumber?: string;
  currentOdometer: number;
  distanceUnit: string;
  fuelUnit: string;
}

interface BackupSpec {
  oilViscosity?: string;
  oilFilterPart?: string;
  tirePressureFront?: string;
  customFields?: Array<{ label: string; value: string }>;
}

interface BackupMaintenanceItem {
  name: string;
  lastDoneOdometer: number | null;
}

interface BackupServiceLog {
  title: string;
  odometer: number;
  totalCost: number;
  totalPartsCost: number;
  totalLaborCost: number;
}

interface BackupServiceItem {
  itemType: string;
  name: string;
  partsCost: number;
  laborCost: number;
}

interface BackupFuelLog {
  odometer: number;
  volume: number;
  pricePerUnit: number;
  totalCost: number;
  isFullTank: boolean;
}

interface BackupRenewal {
  title: string;
  type: string;
  expiryDate: string;
  cost: number;
}

interface BackupAttachment {
  fileName: string;
  mimeType: string;
  size: number;
}

interface BackupFile {
  schemaVersion: number;
  exportedAt: string;
  data: {
    vehicles: BackupVehicle[];
    vehicleSpecs: BackupSpec[];
    maintenanceItems: BackupMaintenanceItem[];
    serviceLogs: BackupServiceLog[];
    serviceLogItems: BackupServiceItem[];
    fuelLogs: BackupFuelLog[];
    renewals: BackupRenewal[];
    attachments: BackupAttachment[];
  };
}

test.describe('Car Care — Phase 1 MVP acceptance', () => {
  test('Test 1 — full offline-first lifecycle, reload persistence, backup round-trip, dashboard & print passport', async ({
    page,
  }, testInfo) => {
    test.setTimeout(120_000);
    const issues = attachRuntimeGuards(page);

    // -----------------------------------------------------------------------
    // 1. Fresh context starts empty — zero fake vehicles.
    // -----------------------------------------------------------------------
    await gotoApp(page, '/');
    await expect(
      page.getByRole('heading', { name: /Your garage is empty/ }),
    ).toBeVisible();
    await expect(page.getByRole('link', { name: 'Add Your First Vehicle' })).toBeVisible();
    await expect(page.locator('main article')).toHaveCount(0);
    await expect(page.getByText('Toyota Vios')).toHaveCount(0);

    // -----------------------------------------------------------------------
    // 2. Add a vehicle via /garage?new=1 with starter preset + baseline.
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

    // Starter maintenance preset enabled with baseline at 10,000 km.
    await expect(addDialog.locator('#vehicle-apply-preset')).toBeChecked();
    await expect(addDialog.locator('#vehicle-set-baseline')).toBeChecked();
    await expect(
      addDialog.getByRole('radio', { name: /Gas\/Diesel Car/ }),
    ).toBeChecked();

    // PH LTO preview: plate 4825 → last digit 5 = May, second-to-last 2 = Week 1.
    await expect(addDialog.getByText('PH LTO renewal preview')).toBeVisible();
    await expect(addDialog.getByText('Month: May')).toBeVisible();
    await expect(addDialog.getByText(/^Week 1/)).toBeVisible();

    await addDialog.getByRole('button', { name: 'Add Vehicle & Schedule' }).click();
    await expect(addDialog).toBeHidden();
    await expect(page).toHaveURL(/\/garage$/);
    await expect(page.getByText('2022 Toyota Vios added to your garage.')).toBeVisible();

    const vehicleCard = page.locator('article').filter({ hasText: '2022 Toyota Vios' });
    await expect(vehicleCard).toHaveCount(1);
    await expect(vehicleCard).toContainText('NGA 4825');
    await expect(vehicleCard).toContainText('10,000 km');
    await expect(vehicleCard).toContainText('LTO · May (Wk 1)');
    await expect(vehicleCard).toContainText('All Good');

    // Reload → vehicle persists in IndexedDB.
    await page.reload();
    await waitForAppReady(page);
    await expect(vehicleCard).toBeVisible();
    await expect(vehicleCard).toContainText('10,000 km');
    await expect(page.locator('main article')).toHaveCount(1);

    // -----------------------------------------------------------------------
    // 3. Vehicle Hub: Quick Specs persistence + odometer advance → OVERDUE.
    // -----------------------------------------------------------------------
    await vehicleCard.getByRole('link', { name: 'Open Hub' }).click();
    await expect(page).toHaveURL(/\/vehicles\/[^/]+$/);
    const vehicleId =
      new URL(page.url()).pathname.split('/').filter(Boolean)[1] ?? '';
    expect(vehicleId.length).toBeGreaterThan(0);
    await waitForAppReady(page);
    await expect(
      page.getByRole('heading', { level: 1, name: '2022 Toyota Vios' }),
    ).toBeVisible();

    const specsSection = page.locator('section[aria-labelledby="quick-specs-heading"]');
    await expect(specsSection).toBeVisible();
    await specsSection.getByRole('button', { name: 'Add Quick Specs' }).click();
    await specsSection.getByLabel('Oil Viscosity').fill('0W-20');
    await specsSection.getByLabel('Oil Filter Part #').fill('90915-YZZN1');
    await specsSection.getByLabel('Front Tire PSI').fill('32 PSI');
    await specsSection.getByRole('button', { name: 'Add Spec Row' }).click();
    await specsSection.getByLabel('Label', { exact: true }).fill('Coolant Type');
    await specsSection.getByLabel('Value', { exact: true }).fill('Pink SLLC');
    await specsSection.getByRole('button', { name: 'Save Specs' }).click();
    await expect(
      specsSection.getByText('Quick specs saved for 2022 Toyota Vios.'),
    ).toBeVisible();

    // Reload → Quick Specs persist.
    await page.reload();
    await waitForAppReady(page);
    for (const value of ['0W-20', '90915-YZZN1', '32 PSI', 'Coolant Type', 'Pink SLLC']) {
      await expect(
        specsSection.getByText(value, { exact: true }).first(),
        `Quick Specs value "${value}" after reload`,
      ).toBeVisible();
    }
    await expect(
      specsSection.getByRole('button', { name: 'Edit', exact: true }),
    ).toBeVisible();

    // Advance odometer to 15,500 → Oil & Filter (5,000 km interval from 10,000) is OVERDUE.
    await page.getByRole('button', { name: 'Update Odometer' }).click();
    await page.getByLabel('New odometer reading (km)').fill('15500');
    await page.getByRole('button', { name: 'Save Reading' }).click();
    await expect(page.getByText('Odometer updated to 15,500 km.')).toBeVisible();

    const scheduleSection = page.locator('section[aria-labelledby="schedule-heading"]');
    const hubOilRow = scheduleSection.locator('li').filter({ hasText: 'Oil & Filter' });
    await expect(hubOilRow).toHaveCount(1);
    await expect(hubOilRow.getByText('Overdue', { exact: true })).toBeVisible();
    await expect(hubOilRow).toContainText('15,000 km');
    await expect(hubOilRow).toContainText('500 km overdue');
    await expect(scheduleSection.getByText('1 Overdue', { exact: true })).toBeVisible();

    // -----------------------------------------------------------------------
    // 4. Maintenance Schedule → Log Service → 1 bundled PMS visit.
    // -----------------------------------------------------------------------
    await gotoApp(page, '/maintenance');
    const statusGroup = page.getByRole('group', { name: 'Filter by status' });
    await expect(statusGroup.getByRole('button', { name: /Overdue/ })).toContainText('1');

    const maintenanceOilRow = page
      .locator('main ul.cc-card > li')
      .filter({ hasText: 'Oil & Filter' });
    await expect(maintenanceOilRow).toHaveCount(1);
    await expect(maintenanceOilRow.getByText('Overdue', { exact: true })).toBeVisible();
    await expect(maintenanceOilRow).toContainText('Next due at 15,000 km');
    await maintenanceOilRow.getByRole('link', { name: 'Log Service' }).click();

    const visitDialog = page.getByRole('dialog', { name: 'Log Service Visit' });
    await expect(visitDialog).toBeVisible();

    const oilCheckbox = visitDialog.getByRole('checkbox', { name: /Oil & Filter/ });
    await expect(oilCheckbox).toBeChecked();
    const airCheckbox = visitDialog.getByRole('checkbox', { name: /Air Filter/ });
    await airCheckbox.check();

    await visitDialog.getByLabel('Visit Title').fill('15,600 km PMS');
    await visitDialog.locator('#visit-odometer').fill('15600');

    // Scheduled line item costs: Oil & Filter 1500 + 500, Air Filter 400 + 100.
    const oilModalRow = visitDialog
      .locator('li')
      .filter({ has: page.getByRole('checkbox', { name: /Oil & Filter/ }) });
    await oilModalRow.getByLabel('Parts Cost').fill('1500');
    await oilModalRow.getByLabel('Labor Cost').fill('500');

    const airModalRow = visitDialog
      .locator('li')
      .filter({ has: page.getByRole('checkbox', { name: /Air Filter/ }) });
    await airModalRow.getByLabel('Parts Cost').fill('400');
    await airModalRow.getByLabel('Labor Cost').fill('100');

    // One ad-hoc repair item: 800 parts + 300 labor.
    await visitDialog.getByRole('button', { name: 'Add Repair Item' }).click();
    const repairRow = visitDialog
      .locator('li')
      .filter({ has: page.getByRole('button', { name: 'Remove repair item 1' }) });
    await expect(repairRow).toHaveCount(1);
    await repairRow.getByLabel('Repair Item', { exact: true }).fill('Replaced wiper motor');
    await repairRow.getByLabel('Parts Cost').fill('800');
    await repairRow.getByLabel('Labor Cost').fill('300');
    await repairRow.getByLabel(/^Notes/).fill('OEM wiper motor, 6-month warranty');

    // Attach a synthetic PNG receipt.
    await visitDialog.locator('#visit-receipt-files').setInputFiles({
      name: 'receipt-15600-pms.png',
      mimeType: 'image/png',
      buffer: PNG_RECEIPT,
    });
    await expect(visitDialog.getByText('receipt-15600-pms.png')).toBeVisible();

    const liveSummary = visitDialog.locator('dl[aria-label="Live cost summary"]');
    await expect(liveSummary).toContainText('₱2,700.00');
    await expect(liveSummary).toContainText('₱900.00');
    await expect(liveSummary).toContainText('₱3,600.00');

    await visitDialog.getByRole('button', { name: 'Save Visit' }).click();
    await expect(visitDialog).toBeHidden();
    await expect(page).toHaveURL(/\/service/);
    await expect(page.getByText(/cleared 2 scheduled tasks/)).toBeVisible();

    // -----------------------------------------------------------------------
    // 5. Service History: visit, totals, line items, receipt viewer (Escape).
    // -----------------------------------------------------------------------
    const visitArticle = page.locator('article').filter({ hasText: '15,600 km PMS' });
    await expect(visitArticle).toHaveCount(1);
    await expect(visitArticle).toContainText('2022 Toyota Vios');
    await expect(visitArticle).toContainText('NGA 4825');
    await expect(visitArticle).toContainText('15,600 km');
    await expect(visitArticle).toContainText('₱3,600.00');

    const expectedLineItems = [
      { name: 'Oil & Filter', total: '₱2,000.00', breakdown: 'Parts ₱1,500.00 · Labor ₱500.00' },
      { name: 'Air Filter', total: '₱500.00', breakdown: 'Parts ₱400.00 · Labor ₱100.00' },
      {
        name: 'Replaced wiper motor',
        total: '₱1,100.00',
        breakdown: 'Parts ₱800.00 · Labor ₱300.00',
      },
    ];
    for (const expected of expectedLineItems) {
      const line = visitArticle.locator('li').filter({ hasText: expected.name });
      await expect(line, `line item ${expected.name}`).toHaveCount(1);
      await expect(line).toContainText(expected.total);
      await expect(line).toContainText(expected.breakdown);
    }

    const receiptChip = visitArticle.getByRole('button', {
      name: 'View receipt receipt-15600-pms.png',
    });
    await expect(receiptChip).toBeVisible();
    await receiptChip.click();

    const viewer = page.getByRole('dialog', { name: 'receipt-15600-pms.png' });
    await expect(viewer).toBeVisible();
    await expect(
      viewer.getByRole('img', { name: 'receipt-15600-pms.png' }),
    ).toBeVisible();
    await expect(viewer).toContainText('image/png');
    await page.keyboard.press('Escape');
    await expect(viewer).toBeHidden();

    // -----------------------------------------------------------------------
    // 6. Atomic schedule reset + odometer advanced to 15,600.
    // -----------------------------------------------------------------------
    await gotoApp(page, '/maintenance');
    await expect(
      page.getByRole('group', { name: 'Filter by status' }).getByRole('button', { name: /Overdue/ }),
    ).toContainText('0');

    const oilRowAfter = page
      .locator('main ul.cc-card > li')
      .filter({ hasText: 'Oil & Filter' });
    await expect(oilRowAfter).toHaveCount(1);
    await expect(oilRowAfter.getByText('OK', { exact: true })).toBeVisible();
    await expect(oilRowAfter).toContainText('Next due at 20,600 km');
    await expect(oilRowAfter).toContainText('15,600 km');

    const airRowAfter = page
      .locator('main ul.cc-card > li')
      .filter({ hasText: 'Air Filter' });
    await expect(airRowAfter).toHaveCount(1);
    await expect(airRowAfter.getByText('OK', { exact: true })).toBeVisible();
    await expect(airRowAfter).toContainText('Next due at 35,600 km');

    await gotoApp(page, `/vehicles/${vehicleId}`);
    await expect(
      page
        .locator('section[aria-labelledby="vehicle-title"]')
        .getByText('15,600 km', { exact: true }),
    ).toBeVisible();
    await expect(
      page.locator('section[aria-labelledby="schedule-heading"]').getByText('All Good', { exact: true }),
    ).toBeVisible();

    // -----------------------------------------------------------------------
    // 7. Fuel Log: Full 15,600 → Partial 15,800 (10 L) → Full 16,100 = 14.29 km/L.
    // -----------------------------------------------------------------------
    await gotoApp(page, '/fuel');
    await expect(page.getByRole('heading', { level: 1, name: 'Fuel Log' })).toBeVisible();
    await expect(page.locator('#fuel-vehicle-filter')).toHaveValue(vehicleId);

    const addFuelLog = async (
      odometer: number,
      volume: number,
      pricePerUnit: number,
      partial = false,
    ) => {
      await page.getByRole('button', { name: 'Log Fill-Up' }).click();
      const fuelDialog = page.getByRole('dialog', { name: 'Log Fuel Fill-Up' });
      await expect(fuelDialog).toBeVisible();
      await fuelDialog.locator('#fuel-field-odometer').fill(String(odometer));
      await fuelDialog.locator('#fuel-field-volume').fill(String(volume));
      await fuelDialog.locator('#fuel-field-pricePerUnit').fill(String(pricePerUnit));
      await expect(fuelDialog.locator('#fuel-field-totalCost')).toHaveValue(
        String(volume * pricePerUnit),
      );
      if (partial) {
        await fuelDialog.getByText('Partial Tank', { exact: true }).click();
        await expect(
          fuelDialog.locator('input[name="fuel-fill-type"][value="partial"]'),
        ).toBeChecked();
      } else {
        await expect(
          fuelDialog.locator('input[name="fuel-fill-type"][value="full"]'),
        ).toBeChecked();
      }
      await fuelDialog.getByRole('button', { name: 'Save Fill-Up' }).click();
      await expect(fuelDialog).toBeHidden();
    };

    await addFuelLog(15600, 30, 65);
    await addFuelLog(15800, 10, 65, true);
    await addFuelLog(16100, 25, 65);

    const fuelSummary = page.locator('section[aria-label="Fuel efficiency summary"] div.cc-card');
    const averageCard = fuelSummary.filter({ hasText: 'Average Efficiency' });
    await expect(averageCard).toContainText('14.29');
    await expect(averageCard).toContainText('km/L');
    await expect(fuelSummary.filter({ hasText: 'Latest Fill-Up Efficiency' })).toContainText('14.29');
    await expect(fuelSummary.filter({ hasText: 'Best Efficiency' })).toContainText('14.29');
    await expect(fuelSummary.filter({ hasText: 'Total Fuel Spend' })).toContainText('₱4,225.00');

    const fuelTableRows = page.locator('table tbody tr');
    await expect(fuelTableRows).toHaveCount(3);

    const secondFullRow = fuelTableRows.filter({ hasText: '16,100 km' });
    await expect(secondFullRow).toHaveCount(1);
    await expect(secondFullRow).toContainText('25 L');
    await expect(secondFullRow).toContainText('Full');
    await expect(secondFullRow).toContainText('14.29');
    await expect(secondFullRow).toContainText('km/L');

    const partialRow = fuelTableRows.filter({ hasText: '15,800 km' });
    await expect(partialRow).toContainText('10 L');
    await expect(partialRow).toContainText('Partial');

    const firstFullRow = fuelTableRows.filter({ hasText: '15,600 km' });
    await expect(firstFullRow).toContainText('30 L');
    await expect(firstFullRow).toContainText('Full');

    // -----------------------------------------------------------------------
    // 8. Renewals: registration + PH LTO helper + suggested expiry.
    // -----------------------------------------------------------------------
    await gotoApp(page, '/renewals');
    await expect(page.getByRole('heading', { level: 1, name: 'Renewals' })).toBeVisible();
    await page.getByRole('button', { name: 'Add Renewal' }).first().click();

    const renewalDialog = page.getByRole('dialog', { name: 'Add Renewal' });
    await expect(renewalDialog).toBeVisible();
    await expect(renewalDialog.locator('#renewal-field-type')).toHaveValue('registration');
    await expect(renewalDialog.getByText('PH LTO renewal window')).toBeVisible();
    await expect(renewalDialog.getByText('Month: May')).toBeVisible();
    await expect(renewalDialog.getByText(/Week 1: days 1/)).toBeVisible();

    await renewalDialog.locator('#renewal-field-title').fill('LTO Registration');
    await renewalDialog
      .locator('#renewal-field-provider')
      .fill('Land Transportation Office');
    await renewalDialog.locator('#renewal-field-cost').fill('2300');
    await renewalDialog.getByRole('button', { name: 'Use Suggested Expiry Date' }).click();
    await expect(renewalDialog.getByText('Applied to expiry date')).toBeVisible();

    const suggestedExpiry = await renewalDialog
      .locator('#renewal-field-expiryDate')
      .inputValue();
    expect(suggestedExpiry).toMatch(/^\d{4}-05-07$/);
    const todayIso = await page.evaluate(() => {
      const now = new Date();
      const year = now.getFullYear();
      const month = String(now.getMonth() + 1).padStart(2, '0');
      const day = String(now.getDate()).padStart(2, '0');
      return `${year}-${month}-${day}`;
    });
    expect(suggestedExpiry >= todayIso).toBe(true);

    await renewalDialog.getByRole('button', { name: 'Add Renewal' }).click();
    await expect(renewalDialog).toBeHidden();

    const renewalCard = page.locator('article').filter({ hasText: 'LTO Registration' });
    await expect(renewalCard).toHaveCount(1);
    await expect(renewalCard).toContainText('Registration');
    await expect(renewalCard).toContainText('₱2,300.00');
    await expect(renewalCard).toContainText(/Expires (in \d+ days?|today)/);

    // -----------------------------------------------------------------------
    // 9. Settings: .ics export, JSON backup, Clear All Data, Restore round-trip.
    // -----------------------------------------------------------------------
    await gotoApp(page, '/settings');
    await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();

    const [icsDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Export Upcoming Reminders (.ics)' }).click(),
    ]);
    expect(icsDownload.suggestedFilename()).toMatch(
      /^car-care-reminders-\d{4}-\d{2}-\d{2}\.ics$/,
    );
    const icsPath = await icsDownload.path();
    if (!icsPath) throw new Error('Expected the .ics download to be saved to disk');
    const icsText = await readFile(icsPath, 'utf8');
    expect(icsText).toContain('BEGIN:VCALENDAR');
    expect(icsText).toContain('BEGIN:VEVENT');
    expect(icsText).toContain('BEGIN:VALARM');
    expect(icsText).toContain('END:VALARM');
    expect(icsText).toContain('END:VCALENDAR');

    const [backupDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Export Full Backup (JSON)' }).click(),
    ]);
    expect(backupDownload.suggestedFilename()).toMatch(
      /^car-care-backup-\d{4}-\d{2}-\d{2}\.json$/,
    );
    const backupPath = testInfo.outputPath('car-care-backup.json');
    await backupDownload.saveAs(backupPath);
    const backupRaw = await readFile(backupPath, 'utf8');
    const backup = JSON.parse(backupRaw) as BackupFile;

    expect(backup.schemaVersion).toBe(2);
    expect(backup.data.vehicles).toHaveLength(1);
    expect(firstItem(backup.data.vehicles, 'backup vehicle')).toMatchObject({
      name: '2022 Toyota Vios',
      make: 'Toyota',
      model: 'Vios',
      year: 2022,
      plateNumber: 'NGA 4825',
      // The later fuel fill-ups at 16,100 km advance the vehicle odometer.
      currentOdometer: 16100,
      distanceUnit: 'km',
      fuelUnit: 'L',
    });

    expect(backup.data.vehicleSpecs).toHaveLength(1);
    const backupSpec = firstItem(backup.data.vehicleSpecs, 'backup vehicle spec');
    expect(backupSpec.oilViscosity).toBe('0W-20');
    expect(backupSpec.oilFilterPart).toBe('90915-YZZN1');
    expect(backupSpec.tirePressureFront).toBe('32 PSI');
    expect(backupSpec.customFields ?? []).toEqual(
      expect.arrayContaining([expect.objectContaining({ label: 'Coolant Type', value: 'Pink SLLC' })]),
    );

    expect(backup.data.maintenanceItems.length).toBeGreaterThanOrEqual(12);
    const backupOil = backup.data.maintenanceItems.find((item) => item.name === 'Oil & Filter');
    expect(backupOil?.lastDoneOdometer).toBe(15600);
    const backupAir = backup.data.maintenanceItems.find((item) => item.name === 'Air Filter');
    expect(backupAir?.lastDoneOdometer).toBe(15600);

    expect(backup.data.serviceLogs).toHaveLength(1);
    expect(firstItem(backup.data.serviceLogs, 'backup service log')).toMatchObject({
      title: '15,600 km PMS',
      odometer: 15600,
      totalCost: 3600,
      totalPartsCost: 2700,
      totalLaborCost: 900,
    });
    expect(backup.data.serviceLogItems).toHaveLength(3);
    expect(
      backup.data.serviceLogItems.map((item) => `${item.itemType}:${item.name}`).sort(),
    ).toEqual(['repair:Replaced wiper motor', 'scheduled:Air Filter', 'scheduled:Oil & Filter']);
    const backupRepair = backup.data.serviceLogItems.find((item) => item.itemType === 'repair');
    expect(backupRepair).toMatchObject({ partsCost: 800, laborCost: 300 });

    expect(backup.data.fuelLogs).toHaveLength(3);
    expect(
      backup.data.fuelLogs
        .map((log) => `${log.odometer}:${log.volume}:${log.isFullTank}`)
        .sort(),
    ).toEqual(['15600:30:true', '15800:10:false', '16100:25:true']);
    const backupFuel = backup.data.fuelLogs.find((log) => log.odometer === 16100);
    expect(backupFuel).toMatchObject({ pricePerUnit: 65, totalCost: 1625, isFullTank: true });

    expect(backup.data.renewals).toHaveLength(1);
    expect(firstItem(backup.data.renewals, 'backup renewal')).toMatchObject({
      title: 'LTO Registration',
      type: 'registration',
      expiryDate: suggestedExpiry,
      cost: 2300,
    });

    expect(backup.data.attachments).toHaveLength(1);
    expect(firstItem(backup.data.attachments, 'backup attachment')).toMatchObject({
      fileName: 'receipt-15600-pms.png',
      mimeType: 'image/png',
      size: PNG_RECEIPT.length,
    });

    // Clear All Data → confirm alertdialog → garage is empty.
    await page.getByRole('button', { name: 'Clear All Data' }).click();
    const clearDialog = page.getByRole('alertdialog', { name: 'Clear all data?' });
    await expect(clearDialog).toBeVisible();
    await clearDialog
      .getByRole('button', { name: 'Yes, Permanently Clear All Data' })
      .click();
    await expect(clearDialog).toBeHidden();
    await expect(page.getByText(/All data cleared\./)).toBeVisible();

    await gotoApp(page, '/garage');
    await expect(
      page.getByRole('heading', { name: 'No vehicles in your garage yet' }),
    ).toBeVisible();
    await expect(page.locator('main article')).toHaveCount(0);

    // Restore the downloaded JSON backup → preview dialog → confirm.
    await gotoApp(page, '/settings');
    await page.locator('#backup-restore-file').setInputFiles(backupPath);

    const restoreDialog = page.getByRole('alertdialog', { name: 'Restore this backup?' });
    await expect(restoreDialog).toBeVisible();
    await expect(restoreDialog).toContainText('Backup preview');
    await expect(restoreDialog).toContainText('Schema v2');
    for (const label of [
      'Vehicles',
      'Maintenance items',
      'Service logs',
      'Fuel logs',
      'Renewals',
      'Attachments',
    ]) {
      await expect(restoreDialog.getByText(label, { exact: true })).toBeVisible();
    }
    const previewCount = (label: string) =>
      restoreDialog.locator('dl > div').filter({ hasText: label });
    await expect(previewCount('Vehicles')).toContainText('1');
    await expect(previewCount('Service logs')).toContainText('1');
    await expect(previewCount('Fuel logs')).toContainText('3');
    await expect(previewCount('Renewals')).toContainText('1');
    await expect(previewCount('Attachments')).toContainText('1');

    await restoreDialog.getByRole('button', { name: 'Replace My Data & Restore' }).click();
    await expect(restoreDialog).toBeHidden();
    await expect(page.getByText(/Backup restored — 1 vehicles/)).toBeVisible();

    // Verify ALL data restored cleanly across every page.
    await gotoApp(page, '/garage');
    const restoredCard = page.locator('article').filter({ hasText: '2022 Toyota Vios' });
    await expect(restoredCard).toHaveCount(1);
    await expect(restoredCard).toContainText('NGA 4825');
    await expect(restoredCard).toContainText('16,100 km');

    await gotoApp(page, `/vehicles/${vehicleId}`);
    await expect(
      specsSection.getByText('0W-20', { exact: true }).first(),
    ).toBeVisible();
    await expect(
      specsSection.getByText('Pink SLLC', { exact: true }).first(),
    ).toBeVisible();

    await gotoApp(page, '/service');
    const restoredVisit = page.locator('article').filter({ hasText: '15,600 km PMS' });
    await expect(restoredVisit).toHaveCount(1);
    await expect(restoredVisit).toContainText('₱3,600.00');
    const restoredReceipt = restoredVisit.getByRole('button', {
      name: 'View receipt receipt-15600-pms.png',
    });
    await expect(restoredReceipt).toBeVisible();
    await restoredReceipt.click();
    const restoredViewer = page.getByRole('dialog', { name: 'receipt-15600-pms.png' });
    await expect(
      restoredViewer.getByRole('img', { name: 'receipt-15600-pms.png' }),
    ).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(restoredViewer).toBeHidden();

    await gotoApp(page, '/fuel');
    await expect(page.locator('table tbody tr')).toHaveCount(3);
    const restoredEfficiencyRow = page.locator('table tbody tr').filter({ hasText: '16,100 km' });
    await expect(restoredEfficiencyRow).toContainText('14.29');
    const restoredAverage = page
      .locator('section[aria-label="Fuel efficiency summary"] div.cc-card')
      .filter({ hasText: 'Average Efficiency' });
    await expect(restoredAverage).toContainText('14.29');

    await gotoApp(page, '/renewals');
    const restoredRenewal = page.locator('article').filter({ hasText: 'LTO Registration' });
    await expect(restoredRenewal).toHaveCount(1);
    await expect(restoredRenewal).toContainText(/Expires (in \d+ days?|today)/);

    // -----------------------------------------------------------------------
    // 10. Overview Dashboard: spend KPIs, Attention Queue, Recharts SVG.
    // -----------------------------------------------------------------------
    await gotoApp(page, '/');
    const main = page.locator('main#main-content');
    await expect(main.getByRole('heading', { level: 1, name: 'Overview' })).toBeVisible();

    // Lifetime spend = maintenance 2,500 + repairs 1,100 + fuel 4,225 + paperwork 2,300.
    for (const label of ['This Month', 'This Year', 'Lifetime Spend']) {
      const kpiCard = main.locator('div.cc-card').filter({ hasText: label });
      await expect(kpiCard, `spend KPI ${label}`).toHaveCount(1);
      await expect(kpiCard).toContainText('₱10,125.00');
    }
    await expect(main.getByText('Cost per Distance')).toBeVisible();

    const queueSection = main.locator('section[aria-labelledby="attention-queue-heading"]');
    await expect(queueSection).toBeVisible();
    await expect(
      queueSection.getByRole('heading', { name: 'Due Next · Attention Queue' }),
    ).toBeVisible();
    const queueItems = queueSection.locator('ul.cc-card > li');
    if ((await queueItems.count()) === 0) {
      await expect(queueSection).toContainText('All clear — nothing overdue or due soon');
    } else {
      await expect(queueItems.first()).toBeVisible();
    }

    const chartSurfaces = main.locator('svg.recharts-surface');
    await expect(main.locator('.recharts-bar-rectangle').first()).toBeVisible();
    await expect(main.locator('.recharts-pie-sector').first()).toBeVisible();
    await expect(chartSurfaces.first()).toBeVisible();
    expect(await chartSurfaces.count()).toBeGreaterThanOrEqual(2);

    const categoryBreakdown = main.locator('ul[aria-label="Spend by category"] > li');
    await expect(categoryBreakdown).toHaveCount(4);
    const expectedCategories = [
      { label: 'Maintenance', amount: '₱2,500.00' },
      { label: 'Repairs', amount: '₱1,100.00' },
      { label: 'Fuel', amount: '₱4,225.00' },
      { label: 'Paperwork', amount: '₱2,300.00' },
    ];
    for (const category of expectedCategories) {
      const row = categoryBreakdown.filter({ hasText: category.label });
      await expect(row, `category ${category.label}`).toHaveCount(1);
      await expect(row).toContainText(category.amount);
    }

    // -----------------------------------------------------------------------
    // 11. Printable Service Passport + @media print chrome hiding.
    // -----------------------------------------------------------------------
    await gotoApp(page, `/vehicles/${vehicleId}/passport`);
    const passport = page.locator('article.passport-sheet');
    await expect(passport).toBeVisible();
    await expect(passport).toContainText('Car Care — Vehicle Service Passport');
    await expect(
      passport.getByRole('heading', { level: 1, name: '2022 Toyota Vios' }),
    ).toBeVisible();
    await expect(
      passport.getByRole('heading', { name: 'Glovebox Quick Specs Reference' }),
    ).toBeVisible();
    await expect(
      passport.getByRole('heading', { name: 'Maintenance Schedule Snapshot' }),
    ).toBeVisible();
    await expect(
      passport.getByRole('heading', { name: 'Chronological Service History Ledger' }),
    ).toBeVisible();
    await expect(
      passport.getByRole('heading', { name: 'Paperwork & Renewals Ledger' }),
    ).toBeVisible();

    for (const value of ['0W-20', '90915-YZZN1', '32 PSI', 'Coolant Type', 'Pink SLLC']) {
      await expect(
        passport.getByText(value, { exact: true }).first(),
        `passport value "${value}"`,
      ).toBeVisible();
    }
    await expect(passport.getByText('15,600 km PMS')).toBeVisible();
    await expect(passport.getByText('LTO Registration')).toBeVisible();
    await expect(passport.getByText('15,600 km', { exact: true }).first()).toBeVisible();
    await expect(passport.getByText('16,100 km', { exact: true }).first()).toBeVisible();
    await expect(passport.getByText('Replaced wiper motor')).toBeVisible();

    const computedDisplay = (target: Locator) =>
      target.evaluate((element) => window.getComputedStyle(element).display);

    await page.emulateMedia({ media: 'print' });
    const sidebar = page.locator('aside');
    await expect(sidebar).toHaveCount(1);
    expect(await computedDisplay(sidebar), 'desktop sidebar must be hidden in print').toBe('none');

    const mobileNav = page.locator('nav[aria-label="Primary mobile"]');
    await expect(mobileNav).toHaveCount(1);
    expect(await computedDisplay(mobileNav), 'mobile bottom nav must be hidden in print').toBe(
      'none',
    );

    const appHeader = page.locator('header.sticky');
    await expect(appHeader).toHaveCount(1);
    expect(await computedDisplay(appHeader), 'mobile/tablet header must be hidden in print').toBe(
      'none',
    );

    const printActionBar = page
      .locator('div[class~="print:hidden"]')
      .filter({ hasText: 'Print / Save as PDF' });
    await expect(printActionBar).toHaveCount(1);
    expect(await computedDisplay(printActionBar), 'print action bar must be hidden in print').toBe(
      'none',
    );

    // The passport document itself stays visible for printing.
    expect(await computedDisplay(passport), 'passport sheet must remain visible in print').not.toBe(
      'none',
    );
    await expect(passport).toBeVisible();

    await page.emulateMedia({ media: 'screen' });
    await expect(passport).toBeVisible();

    expectNoRuntimeIssues(issues);
  });

  test('Test 2 — responsive layout, overflow, accessibility & PWA smoke across viewports', async ({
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
        },
      },
      {
        path: '/garage',
        ready: async () => {
          await expect(
            page.getByRole('heading', { level: 1, name: 'Garage' }),
          ).toBeVisible();
          await expect(page.getByRole('link', { name: 'Open Hub' }).first()).toBeVisible();
        },
      },
      {
        path: '/maintenance',
        ready: async () => {
          await expect(
            page.getByRole('heading', { level: 1, name: 'Maintenance' }),
          ).toBeVisible();
          await expect(page.getByRole('group', { name: 'Filter by status' })).toBeVisible();
        },
      },
      {
        path: '/service',
        ready: async () => {
          await expect(
            page.getByRole('heading', { level: 1, name: 'Service History' }),
          ).toBeVisible();
          await expect(page.locator('main article').first()).toBeVisible();
        },
      },
      {
        path: '/fuel',
        ready: async () => {
          await expect(page.getByRole('heading', { level: 1, name: 'Fuel Log' })).toBeVisible();
          await expect(page.getByText('Average Efficiency')).toBeVisible();
        },
      },
      {
        path: '/renewals',
        ready: async () => {
          await expect(page.getByRole('heading', { level: 1, name: 'Renewals' })).toBeVisible();
          await expect(page.locator('main article').first()).toBeVisible();
        },
      },
      {
        path: '/settings',
        ready: async () => {
          await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
          await expect(
            page.getByRole('heading', { name: 'Backup, Export & Restore' }),
          ).toBeVisible();
        },
      },
      {
        path: hubHref,
        ready: async () => {
          await expect(page.locator('section[aria-labelledby="vehicle-title"]')).toBeVisible();
          await expect(page.getByRole('heading', { name: 'Quick Specs' })).toBeVisible();
        },
      },
      {
        path: `${hubHref}/passport`,
        ready: async () => {
          await expect(page.locator('article.passport-sheet')).toBeVisible();
        },
      },
    ];

    for (const route of routes) {
      await gotoApp(page, route.path);
      await route.ready();

      // Accessible landmarks: skip link + single main landmark.
      const skipLink = page.getByRole('link', { name: 'Skip to main content' });
      await expect(skipLink, `skip link on ${route.path}`).toHaveCount(1);
      await expect(skipLink).toHaveAttribute('href', '#main-content');
      const main = page.locator('main#main-content');
      await expect(main, `main landmark on ${route.path}`).toHaveCount(1);
      await expect(main).toBeVisible();

      // Accessible heading structure: one h1 per route; every image has alt text.
      await expect(page.locator('h1'), `single h1 on ${route.path}`).toHaveCount(1);
      await expect(page.locator('img:not([alt])'), `alt text on ${route.path}`).toHaveCount(0);

      // Zero horizontal overflow at the active project's viewport.
      const metrics = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        bodyScrollWidth: document.body.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
        innerWidth: window.innerWidth,
      }));
      expect(metrics.innerWidth, `viewport width on ${route.path}`).toBe(viewport.width);
      expect(
        metrics.scrollWidth,
        `${route.path} overflows horizontally at ${metrics.innerWidth}px (scrollWidth=${metrics.scrollWidth})`,
      ).toBeLessThanOrEqual(metrics.innerWidth + 1);
      expect(
        metrics.bodyScrollWidth,
        `${route.path} body overflows horizontally at ${metrics.innerWidth}px (bodyScrollWidth=${metrics.bodyScrollWidth})`,
      ).toBeLessThanOrEqual(metrics.innerWidth + 1);
    }

    // Keyboard-accessible skip link: first Tab reveals it and Enter moves focus to main.
    await gotoApp(page, '/garage');
    await expect(page.getByRole('link', { name: 'Open Hub' }).first()).toBeVisible();
    const skipLink = page.getByRole('link', { name: 'Skip to main content' });
    await page.keyboard.press('Tab');
    await expect(skipLink).toBeFocused();
    await expect(skipLink).toBeVisible();
    expect(await skipLink.evaluate((element) => window.getComputedStyle(element).position)).toBe(
      'fixed',
    );
    await page.keyboard.press('Enter');
    await expect(page.locator('main#main-content')).toBeFocused();

    // PWA smoke: manifest link, manifest payload + icons, and service worker.
    await expect(page.locator('link[rel="manifest"]')).toHaveAttribute(
      'href',
      '/manifest.webmanifest',
    );

    const manifestResponse = await page.request.get('/manifest.webmanifest');
    expect(manifestResponse.status()).toBe(200);
    const manifest = (await manifestResponse.json()) as {
      short_name?: string;
      display?: string;
      start_url?: string;
      icons?: Array<{ src: string; sizes: string; type: string }>;
    };
    expect(manifest.short_name).toBe('Car Care');
    expect(manifest.display).toBe('standalone');
    expect(manifest.start_url).toBe('/');
    expect(Array.isArray(manifest.icons)).toBe(true);
    expect(manifest.icons?.length ?? 0).toBeGreaterThanOrEqual(3);
    for (const icon of manifest.icons ?? []) {
      expect(icon.src, 'manifest icon src').toBeTruthy();
      const iconResponse = await page.request.get(icon.src);
      expect(iconResponse.status(), `manifest icon ${icon.src}`).toBe(200);
    }

    const swResponse = await page.request.get('/sw.js');
    expect(swResponse.status()).toBe(200);
    const swContentType = swResponse.headers()['content-type'] ?? '';
    expect(swContentType).toMatch(/^(application|text)\/javascript(;|$)/);
    const swBody = await swResponse.text();
    expect(swBody).toContain('car-care-shell');

    // Runtime service worker registration settles to an active worker.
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
