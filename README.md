# Car Care

An offline-first, installable web app for tracking vehicle maintenance, bundled PMS visits, fuel economy, renewals, glovebox specs, and portable service history across a multi-vehicle garage. Built for owners and small households who want dependable records without an account, server, or network connection.

![Next.js 16.5](https://img.shields.io/badge/Next.js-16.5-000000?logo=nextdotjs&logoColor=white)
![React 19](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)
![TypeScript 5.9](https://img.shields.io/badge/TypeScript-5.9-3178C6?logo=typescript&logoColor=white)
![Tailwind CSS 4](https://img.shields.io/badge/Tailwind_CSS-4-06B6D4?logo=tailwindcss&logoColor=white)
![Dexie.js 4](https://img.shields.io/badge/Dexie.js-4-4B5563)
![Zod 4](https://img.shields.io/badge/Zod-4-3E67B1)
![Vitest 5](https://img.shields.io/badge/Vitest-5-6E9F18?logo=vitest&logoColor=white)
![Playwright 1.66](https://img.shields.io/badge/Playwright-1.66-2EAD33?logo=playwright&logoColor=white)

## Key Features (Implemented)

- **Multi-vehicle garage** — `car`, `motorcycle`, `ev_hybrid`, and `other` vehicle types, each with its own distance unit (`km`, `mi`, `hrs`) and fuel unit (`L`, `gal`, `kWh`). Currency is configurable with presets (default `PHP / ₱`), plus custom code and symbol.
- **Dual-axis maintenance reminders** — evaluates every item on both distance and time intervals and triggers on whichever comes first. Items surface as `OK`, `DUE_SOON`, or `OVERDUE`, with optional odometer projection from estimated daily usage and starter presets for Gas/Diesel Car, Motorcycle, and Hybrid/EV.
- **Bundled PMS visit logging** — clear multiple scheduled maintenance tasks and add ad-hoc repairs (parts + labor) in one atomic transaction that updates `lastDoneDate`, `lastDoneOdometer`, and the vehicle odometer (when the visit is newer than the recorded baseline). Receipts and invoices are stored locally as IndexedDB `Blob`s with inline image and PDF viewing.
- **Glovebox Quick Specs card** — pinned fluid capacities, filter part numbers, tire sizes and pressures, battery group, wiper sizes, lug torque, bulb codes, and custom rows, each with one-click copy.
- **Paperwork and renewals tracker** — registration (with an optional Philippine LTO plate-ending schedule helper), CTPL and comprehensive insurance, emissions, inspection, warranties, and other renewals, with document scan attachments and expiry countdowns.
- **Fuel and odometer log** — accurate full-tank-to-full-tank efficiency calculation that accumulates intermediate partial fill-ups rather than discarding them, plus a Recharts efficiency trend and per-fill-up cost per distance.
- **Overview dashboard** — cross-garage Due Next queue for overdue and due-soon maintenance and renewals, spend KPIs (Month, Year, Lifetime, Cost per Distance), and Recharts monthly stacked spend and category breakdown charts. Filterable to a single vehicle.
- **Portable data without lock-in** — full JSON backup and Zod-validated restore (attachments serialized as base64), RFC-4180 CSV exports for service history, fuel logs, and renewals, RFC-5545 `.ics` upcoming reminder export, and a print-optimized Service Passport at `/vehicles/[id]/passport` with `@media print` styling.
- **Offline-first installable PWA** — web app manifest, dependency-free service worker with app-shell and route caching, responsive desktop sidebar, mobile bottom navigation, a Quick Log sheet, and dedicated empty states. Fresh installs start with an empty garage; sample data is opt-in via **Settings → Load Sample Garage**.
- **DIY Parts Shelf (Garage Inventory)** — vehicle-scoped or garage-wide spare parts with stock levels, low-stock threshold alerts, unit costs, Quick Spec linking, inline stock controls, and atomic stock deduction inside the Bundled PMS visit logger that prevents negative stock.
- **Shop & Mechanic Directory + Price Comparison** — saved shop profiles with favorites, visit history, active warranty tracking, 1-click saving of plain-text shop names, and real logged cost comparisons across shops and DIY per task.
- **Upcoming Cost Forecast (3 / 6 / 12 Months)** — projects upcoming maintenance and renewal costs strictly from user-entered estimates, historical averages, and renewal fees, explicitly flagging unestimated items instead of inventing market prices, with inline quick-set estimates and a Recharts monthly stacked breakdown.
- **Mods / Upgrades Log & DIY Savings Tracker** — per-vehicle aftermarket mods log (`installed`, `planned`, `removed`, optional receipts) kept separate from routine maintenance with an explicit dashboard include/exclude toggle, plus real DIY savings calculated strictly from DIY visits with comparable shop quotes.

## Tech Stack and Architecture

| Layer | Technology | Version |
| --- | --- | --- |
| Framework | Next.js (App Router) | 16.5.3 |
| UI | React / React DOM | 19.3.1 |
| Language | TypeScript (strict) | 5.9.3 |
| Styling | Tailwind CSS | 4.3.5 |
| Local persistence | Dexie.js / dexie-react-hooks | 4.4.7 / 4.4.0 |
| Runtime validation | Zod | 4.6.7 |
| Charts | Recharts | 3.11.3 |
| Icons | Lucide React | 1.96.0 |
| Unit / integration tests | Vitest, Testing Library, jsdom, fake-indexeddb | 5.1.2, 16.3.3, 31.3.0, 6.2.9 |
| End-to-end tests | Playwright | 1.66.1 |
| Linting | ESLint, eslint-config-next | 9.39.5, 16.5.3 |

**Architecture notes**

- **Repository boundary:** All persistence goes through async contracts in [`src/lib/repositories/interfaces.ts`](src/lib/repositories/interfaces.ts) (`IVehicleRepository`, `IServiceLogRepository`, and so on). UI components and hooks obtain repositories only from [`src/lib/repositories/index.ts`](src/lib/repositories/index.ts) and never import Dexie directly, keeping a future Supabase or remote adapter swappable.
- **Dexie v4 store:** [`src/lib/db/dexie.ts`](src/lib/db/dexie.ts) defines a schema-versioned IndexedDB database with 12 tables across schema v2 (an additive migration from v1): `vehicles`, `vehicleSpecs`, `maintenanceItems`, `serviceLogs`, `serviceLogItems`, `fuelLogs`, `renewals`, `attachments`, `appSettings`, `partsInventory`, `shops`, and `vehicleMods`. Composite indexes back common queries, and attachment records are transparently hydrated to `Blob`s on read. Multi-record mutations (bundled visits, stock deduction, backup restore, deletes) run in atomic Dexie transactions.
- **Pure domain engines:** Reminder evaluation ([`reminder-engine.ts`](src/lib/domain/reminder-engine.ts)), fuel efficiency ([`fuel-calculator.ts`](src/lib/domain/fuel-calculator.ts)), cost analytics ([`cost-analytics.ts`](src/lib/domain/cost-analytics.ts)), upcoming cost forecasting ([`cost-forecast.ts`](src/lib/domain/cost-forecast.ts)), shop price comparison ([`shop-comparison.ts`](src/lib/domain/shop-comparison.ts)), DIY savings ([`diy-savings.ts`](src/lib/domain/diy-savings.ts)), presets, LTO scheduling, CSV/JSON/ICS serialization, and attachment validation are framework-agnostic TypeScript modules under `src/lib/domain/`. Date math is calendar-date based in UTC to avoid DST and timezone drift.
- **Backup schema versioning:** JSON backups are written in Schema v2 (including parts inventory, shops, and vehicle mods), and restore accepts both Schema v2 and legacy Schema v1 backups for backward-compatible imports.
- **Runtime validation:** [`src/lib/validation/schemas.ts`](src/lib/validation/schemas.ts) mirrors the domain contracts with Zod and validates persisted entities, form inputs, backups, and bundled visits at the boundaries.

## Getting Started

**Prerequisites**

- Node.js 20.9+ and npm (Next.js 16 requires Node.js 20.9 or later).
- No database server, backend, external services, or API keys are required.

**Clone and install**

```bash
git clone https://github.com/pjohanzen/car-care.git
cd car-care
npm install
```

**Environment variables**

None. Car Care runs fully locally in the browser, so no `.env` file or API keys are needed.

**Run locally**

```bash
npm run dev
```

Open `http://localhost:3000`.

**Production build**

```bash
npm run build
npm run start
```

**Sample data**

Fresh installs start empty by design. To explore with demo records, open **Settings → Load Sample Garage**. It only seeds an empty garage and does not overwrite existing vehicles.

## Project Structure

```text
src/
  app/                 Next.js App Router pages
                       /, /garage, /maintenance, /service, /fuel,
                       /renewals, /parts, /shops, /forecast, /settings,
                       /vehicles/[id], /vehicles/[id]/passport
  components/          UI by feature area (layout, dashboard, garage,
                       maintenance, service, fuel, renewals, parts,
                       shops, mods, settings, pwa, ui)
  hooks/               Data hooks (useCarCareData, useVehicleDetails)
  lib/
    db/                Dexie schema and database handle
    domain/            Pure engines: reminders, fuel, costs, cost forecast,
                       shop comparison, DIY savings, presets, LTO helper,
                       exporters, ICS, attachments, formatters
    repositories/      Repository interfaces, Dexie implementation,
                       change notifications, sample garage seed
    validation/        Zod schemas and parsers
  types/               Framework-agnostic domain contracts (domain.ts)
public/
  manifest.webmanifest  PWA manifest
  sw.js                 App-shell service worker
  icons/                App icons (192, 512, SVG)
tests/
  unit/                 Vitest suites for domain engines, exporters,
                        contracts, and Dexie repositories
  e2e/                  Playwright end-to-end specs covering Phase 1 and
                        Phase 2A flows
```

## Scripts and Quality Checks

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start the Next.js development server |
| `npm run build` | Create a production build |
| `npm run start` | Serve the production build |
| `npm run lint` | Run ESLint across the repository |
| `npm run typecheck` | Run `tsc --noEmit` in strict mode |
| `npm test` | Run all Vitest unit and repository tests once |
| `npm run test:watch` | Run Vitest in watch mode |
| `npm run test:e2e` | Run Playwright end-to-end tests |

`npm run test:e2e` runs against a production build served at `http://127.0.0.1:3100` (started automatically by Playwright via `npm run start -- --port 3100 --hostname 127.0.0.1`). Run `npm run build` first. It executes the suite across three Desktop Chrome projects: `mobile` (`390×844`), `tablet` (`768×1024`), and `desktop` (`1440×900`).

## Roadmap (Planned)

The following are **Planned / Future (Phase 2B)** and are **not yet implemented**:

- Supabase authentication and cloud sync behind the existing repository interfaces.
- Push notifications for due and overdue reminders.
- Optional OCR receipt scanning to pre-fill service visit line items.

## License and Notes

No `LICENSE` file is currently included in this repository. All rights reserved.

The Philippine LTO plate-ending renewal helper is provided for scheduling convenience only and is not legal advice; always confirm deadlines with the LTO.
