# Car Care — Roadmap (Phase 1 MVP + Phase 2A)

**Product:** Offline-first vehicle maintenance, fuel, and renewal tracker  
**Scope:** Phase 1 MVP (Cycles 0–4) — **COMPLETE**; Phase 2A local-first expansion (Cycles 5–8) — **COMPLETE**  
**Current cycle:** Phase 2A Complete (Cycles 0–8 `DONE`); Cycle 8 closed at `e32856f`; Phase 2B Supabase/push/OCR remains `P3 / FUTURE / OPTIONAL`  
**Last updated:** 2026-12-27  
**Governing directive:** [orchestration-prompt.md](orchestration-prompt.md)

> **Status values:** `PLANNED`, `IN_PROGRESS`, `BLOCKED`, `DONE`. A cycle is `DONE` only after Lead review, Worker C QA gate, and checkpoint. Cycle checklist boxes close at checkpoint, not when work is merely authored.

## Priority Definitions

| Priority | Meaning |
|---|---|
| **P0** | Critical / release-blocking: foundation, data integrity, and flagship flows that must ship in Phase 1. |
| **P1** | High: required Phase 1 MVP capabilities and UX that complete the core product. |
| **P2** | Medium: polish, accessibility, and hardening required before final Phase 1 sign-off. |
| **P3** | Future / optional: explicitly outside Phase 1 MVP (Phase 2+); no implementation in Cycles 0–4. |

## Prioritized Backlog (P0–P3)

| ID | Priority | Backlog Item | Cycle | Done When |
|---|---|---|---|---|
| CC-001 | P0 | Bootstrap, governance, and shared contracts | 0 | Toolchain scaffold and baseline dependencies are wired; `.agents/*` docs exist; `domain.ts`, Zod schemas, and repository interfaces are reviewed and all five gates pass. |
| CC-002 | P0 | Dexie.js v4 schema and repository implementations | 1 | Versioned schema and migrations are in place; UI/domain code consumes only `src/lib/repositories/*` interfaces. |
| CC-003 | P0 | Garage and Vehicle CRUD with Quick Specs | 1 | Vehicles can be created, viewed, edited, and deleted with validation; Quick Specs card is available per vehicle. |
| CC-004 | P0 | Dual-axis reminder engine and fuel economy calculator | 1 | Reminders evaluate time/date and mileage/odometer axes; fuel economy calculations are unit-tested. |
| CC-005 | P1 | Vehicle presets and PH LTO plate-ending helper | 1 | Gas/Diesel Car, Motorcycle, and Hybrid/EV templates are selectable; plate-ending helper returns correct schedules. |
| CC-006 | P1 | App shell and navigation | 1 | Mobile bottom navigation, desktop sidebar, and `+ Quick Log` work responsively with accessible navigation. |
| CC-007 | P1 | Settings and local data controls | 1 | Currency/units preferences work; `Load Sample Garage` is opt-in; `Clear All Data` requires confirmation; fresh installs are empty. |
| CC-008 | P0 | Atomic bundled PMS visit and receipt blobs | 2 | A bundled visit writes all records atomically or rolls back completely; receipt blobs are stored and retrievable. |
| CC-009 | P1 | Maintenance schedule, Bundled Service Visit logger, and Service History | 2 | Schedule view, bundled visit logging, history list, and receipt viewer work end to end. |
| CC-010 | P1 | Fuel Log and efficiency trend | 2 | Fuel entries persist locally and feed the efficiency calculations and trend visual. |
| CC-011 | P1 | Renewals tracker | 2 | Renewal records track due dates/status and surface in reminder views. |
| CC-012 | P0 | JSON/CSV export, validated import, and `.ics` generator | 2 | Export produces usable JSON/CSV; import validates via Zod and rejects invalid data without corruption; `.ics` output opens in calendar clients. |
| CC-013 | P0 | Cost aggregation selectors and Overview Dashboard | 3 | Selectors aggregate maintenance/fuel costs; dashboard shows the Due Next queue and Recharts analytics. |
| CC-014 | P0 | Printable Service Passport | 3 | `/vehicles/[id]/passport` renders a Service Booklet with clean `@media print` output. |
| CC-015 | P0 | PWA manifest and offline caching | 3 | App has an installable manifest and offline caching for the app shell/assets; core routes remain usable offline. |
| CC-016 | P2 | Empty/error/loading polish and responsive refinement | 3 | Main views have consistent empty, error, and loading states across mobile, tablet, and desktop layouts. |
| CC-017 | P0 | Complete unit test suite and three-viewport Playwright E2E | 4 | Unit tests cover domain/storage/engines; E2E runs at mobile `390x844`, tablet `768x1024`, and desktop `1440x900`. |
| CC-018 | P2 | Accessibility audit and remediation | 4 | Keyboard, focus, label, and contrast checks pass for core flows. |
| CC-019 | P0 | Zero console/hydration errors and final verification | 4 | No console or hydration errors in tested flows; all gates pass and final checkpoint is recorded. |
| CC-023 | P1 | Phase 2A schema v2, new repositories, and domain engines | 5 | Additive Dexie v2 schema adds parts inventory, shops, and vehicle mods tables plus service-log `shopId`; repository interfaces/implementations, cost forecast, shop comparison, and DIY savings engines are unit-tested; backup v2 exports and imports v1 backups. |
| CC-024 | P1 | Parts Shelf and Shop Directory UI | 6 | Users can manage a parts inventory shelf (shared/vehicle, low stock, atomic quantity adjust) and a shop directory (create/edit/delete with linked service logs and mods safely unlinked) through repository-backed UI. |
| CC-025 | P1 | Cost Forecast, Shop Comparison & DIY Savings UI | 7 | Forecast, shop comparison, and DIY savings engines surface in dashboard/vehicle views with real-cost-only labeling and no fabricated estimates. |
| CC-026 | P1 | Vehicle Mods UI, Phase 2A E2E coverage and hardening QA gate | 8 | Vehicle mods can be managed with attachments; Phase 2A flows are covered by Vitest and 3-viewport Playwright; all 6 gates pass and Phase 2A checkpoint is recorded. |
| CC-020 | P3 | Supabase auth and cloud sync (Phase 2B / Future / Optional) | Post-MVP | Future only: implemented behind existing repository interfaces; no Phase 1 dependency or network requirement. |
| CC-021 | P3 | Push notifications (Phase 2) | Post-MVP | Future only: reminder delivery beyond local app/`.ics`; not implemented in Phase 1. |
| CC-022 | P3 | OCR receipt scanning (Phase 2 / Future / Optional) | Post-MVP | Future optional only: manual receipt attachment/storage ships in Phase 1; no OCR dependency or external service in Phase 1. |

## Cycle Breakdown

### Cycle 0 — Bootstrap & Contracts (`DONE`)

**Goal:** Stand up a runnable, verified toolchain and freeze shared contracts and governance before feature work.  
**Priority items:** CC-001.  
**Execution note:** Worker A scaffolds the toolchain and authors the shared contract files; Worker B authors the Cycle 0 `.agents/*` governance and tracking documents; Worker C owns the QA gate; the Lead owns planning, contract review, and checkpoint.

- [x] Next.js 16.5 App Router scaffold with strict TypeScript and Tailwind CSS v4.
- [x] Baseline dependencies installed and wired: Dexie.js v4, Zod, Lucide, Recharts, Vitest, Playwright.
- [x] `.agents/orchestration-prompt.md`, `.agents/roadmap.md`, `.agents/progress.md`, and `.agents/handoff.md`.
- [x] `src/types/domain.ts` — shared domain types.
- [x] `src/lib/validation/schemas.ts` — Zod validation schemas.
- [x] `src/lib/repositories/interfaces.ts` — repository abstractions.

**Exit criteria:** All five gates (`tsc`, `lint`, `vitest`, `build`, `playwright`) pass with Worker C evidence; Lead review approved; commit hash and checkpoint recorded; Cycle 0 status set to `DONE`.

**Checkpoint:** `DONE` 2026-12-25 — code commit `d74d494`. Worker C QA gate green on `tsc`, `lint`, `vitest` (1 file / 29 tests), and `build`; Playwright 1.66.1 + Chromium 161.0.8219.4 verified launchable, with E2E execution deferred to Cycles 3–4 because no `tests/e2e` specs exist yet (see `.agents/progress.md`).

### Cycle 1 — Data Engine & Core Garage (`DONE`)

**Goal:** Deliver the offline local data engine, core vehicle management, and the reminder, fuel, preset, and plate-ending logic.  
**Priority items:** CC-002 through CC-007.  
**Depends on:** Cycle 0 contracts and a green toolchain.

- [x] Dexie.js v4 schema, versioning, and repositories implementing `src/lib/repositories/*` interfaces.
- [x] Dual-axis reminder engine (time/date and mileage/odometer).
- [x] Fuel economy calculator.
- [x] Preset templates: Gas/Diesel Car, Motorcycle, Hybrid/EV.
- [x] PH LTO plate-ending helper.
- [x] App shell: mobile bottom navigation + desktop sidebar + `+ Quick Log`.
- [x] Garage & Vehicle CRUD.
- [x] Quick Specs card.
- [x] Settings: currency/units, opt-in `Load Sample Garage`, and `Clear All Data`.

**Exit criteria:** New domain/storage logic has passing Vitest coverage; fresh installs are empty with sample data available only via opt-in; all UI data access goes through repository interfaces; the core flows work offline.

**Checkpoint:** `DONE` 2026-12-25 — code commit `e1872fa` (`feat(cycle-1): implement Dexie v4 data engine, reminder/fuel/LTO logic, app shell, garage CRUD, quick specs & settings`). Worker C QA gate green on `tsc`, `lint`, `vitest` (6 files / 152 tests), and `build`; architecture checks confirm zero `dexie`/`@/lib/db` imports in `src/app`, `src/components`, and `src/hooks`, `seedSampleGarage` is invoked only from the Settings opt-in click handler, and no stray `AGENTS.md`/temp files exist in the workspace root (see `.agents/progress.md`).

### Cycle 2 — Bundled PMS, Fuel & Renewals (`DONE`)

**Goal:** Deliver bundled preventive maintenance logging, fuel and renewal tracking, receipt handling, and user-owned data portability.  
**Priority items:** CC-008 through CC-012.  
**Depends on:** Cycle 1 data engine, repositories, and reminder/fuel calculators.

- [x] Atomic bundled PMS visit transaction.
- [x] Receipt blob storage and retrieval.
- [x] JSON/CSV export and validated import.
- [x] `.ics` generator for calendar/reminder export.
- [x] Maintenance schedule view.
- [x] Bundled Service Visit logger.
- [x] Service History + receipt viewer.
- [x] Fuel Log + efficiency trend.
- [x] Renewals tracker.

**Exit criteria:** A bundled visit is all-or-nothing; receipts remain attached to visits; invalid imports are rejected through Zod validation without corrupting existing data; exported data round-trips; all flows work offline.

**Checkpoint:** `DONE` 2026-12-25 — code commit `5021e4d` (`feat(cycle-2): add bundled PMS visit logger, maintenance schedule, fuel & renewals trackers, receipt viewer & JSON/CSV/ICS portability`). Worker C QA gate green on `tsc`, `lint`, `vitest` (10 files / 228 tests), and `build`; architecture checks confirm zero `dexie`/`@/lib/db` imports in `src/app`, `src/components`, and `src/hooks`, and no stray root `AGENTS.md` in the workspace tree (see `.agents/progress.md`).

### Cycle 3 — Dashboard, Service Passport PDF & PWA (`DONE`)

**Goal:** Turn collected data into actionable visibility and a portable, printable vehicle record, and make the app an installable offline PWA.  
**Priority items:** CC-013 through CC-016.  
**Depends on:** Cycle 2 workflows and persisted records.

- [x] Cost aggregation selectors.
- [x] PWA manifest and offline caching.
- [x] Overview Dashboard with the Due Next queue.
- [x] Recharts analytics on the Overview Dashboard.
- [x] Printable Service Booklet at `/vehicles/[id]/passport` with `@media print` (browser print/save-to-PDF; no proprietary PDF dependency).
- [x] Empty/error/loading state polish across main views.

**Exit criteria:** Dashboard figures reconcile with local records; Service Passport prints cleanly without app chrome; the PWA shell and core data flows work offline; empty/error/loading states are reviewed.

**Checkpoint:** `DONE` 2026-12-25 — code commit `33e03b6` (`feat(cycle-3): add cost analytics dashboard with Recharts, printable Service Passport PDF view & offline PWA`). Worker C QA gate green on `tsc`, `lint`, `vitest` (11 files / 239 tests), and `build` (10 routes including `/vehicles/[id]/passport`); architecture checks confirm zero `dexie`/`@/lib/db` imports in `src/app`, `src/components`, and `src/hooks`; `public/manifest.webmanifest` is valid JSON with all three icons present and `node --check public/sw.js` passes; no root `AGENTS.md` present (see `.agents/progress.md`).

### Cycle 4 — Hardening, Accessibility & Final QA Gate (`DONE`)

**Goal:** Prove the Phase 1 MVP is complete, accessible, stable, and error-free across target viewports.  
**Priority items:** CC-017 through CC-019.  
**Depends on:** Green Cycles 0–3 checkpoints.

- [x] Complete unit test suite covering domain, validation, repositories, engines/calculators, export/import, and `.ics` generation.
- [x] Playwright E2E covering core user journeys.
- [x] Viewport coverage: mobile (`390x844`), tablet (`768x1024`), desktop (`1440x900`).
- [x] Zero console errors and zero hydration errors.
- [x] Accessibility audit and remediation (keyboard, focus, labels, contrast).
- [x] Final verification of `tsc`, `lint`, `vitest`, `build`, and `playwright`; final checkpoint and Phase 1 sign-off.

**Exit criteria:** All cycles are `DONE`; full unit and E2E suites pass at all three viewports; zero open release-blocking findings; `last_green_commit` and final evidence are recorded in `.agents/progress.md` and `.agents/handoff.md`.

**Checkpoint:** `DONE` 2026-12-25 — code commit `e581c52` (`test(cycle-4): add Playwright E2E suite covering full offline lifecycle, backup round-trip, print passport & 3 viewports`), which adds `tests/e2e/car-care.spec.ts` (2 acceptance tests executed across `mobile` 390x844, `tablet` 768x1024, and `desktop` 1440x900 = 6 E2E runs). Worker C QA gate green on all 5 gates: `tsc` exit 0 (no output); `lint` exit 0 (zero findings); `vitest` 11 files / 239 tests; `build` exit 0 (10 routes); `playwright` `6 passed (16.5s)` with zero console errors, zero `pageerror`s, zero hydration warnings, zero horizontal overflow across all 9 checked routes per viewport, skip-link/main-landmark/keyboard checks, and PWA manifest + icons + `/sw.js` + active service worker verified. **Phase 1 MVP (Cycles 0–4) is COMPLETE.** Playwright stress run (`--repeat-each=2`) passed `12 passed (27.9s)`. No open release-blocking findings (see `.agents/progress.md`).

## Phase 2A — Local-First Expansion (Cycles 5–8) — COMPLETE

**Status:** **COMPLETE** — Cycles 5–8 all `DONE` (Cycle 8 closed at `e32856f`); Phase 2A QA-verified across all 6 gates and 3 viewports.
**Scope:** Additive offline-first data layer, domain engines, and local UI surfaces for parts inventory, shops, vehicle mods, cost forecasting, shop comparison, and DIY savings. No network dependency, no auth, and no new external services.

### Cycle 5 — Phase 2A: Schema, Repositories & Domain Engines (`DONE`)

**Goal:** Extend the offline-first local data layer and pure domain engines for Phase 2A without breaking Phase 1 data, exports, or workflows.  
**Priority items:** CC-023.  
**Depends on:** Green Cycle 4 checkpoint (`e581c52`).

- [x] Dexie schema v2 as an additive, lossless upgrade from v1: `partsInventory`, `shops`, and `vehicleMods` tables plus `shopId` indexed on `serviceLogs`.
- [x] Repository contracts and Dexie implementations for parts inventory (shared/vehicle filtering, low-stock filter, atomic quantity adjustment), shops (delete atomically clears linked `shopId` while preserving `shopName`), and vehicle mods (delete cleans up attachments).
- [x] Cost forecast engine (`src/lib/domain/cost-forecast.ts`) with 3/6/12-month horizons and strict real-cost sourcing (`user_estimate`, `historical_average`, `renewal_cost`, or `unestimated` with `projectedCost: null`).
- [x] Shop comparison & detail helpers (`src/lib/domain/shop-comparison.ts`) aggregating real logged line items only, and DIY savings engine (`src/lib/domain/diy-savings.ts`) comparing only explicit `estimatedShopCost` against actual DIY cost.
- [x] Domain types, Zod validation schemas, backup export v2 with v1 import compatibility, hook/repository wiring, and unit tests covering new repositories and engines.

**Exit criteria:** All 6 gates pass; schema v2 exports and v1 backups import cleanly; no fabricated cost estimates; UI/app code imports repositories only (zero `dexie`/`@/lib/db` imports); all unit suites green.  
**Checkpoint:** `DONE` 2026-12-27 — code commit `eae25aa` (`feat(cycle-5): upgrade Dexie schema to v2, add parts/shops/mods repositories, forecast/comparison/DIY engines & unit tests`). Worker C QA gate green on all 6 gates: `typecheck` exit `0`; `lint` exit `0`; `vitest` 14 files / 284 tests; `build` exit `0` (10 routes); `playwright` `6 passed (19.9s)` across `mobile`/`tablet`/`desktop`; `git grep -n '<user-home>/'` empty. Test-only E2E spec updates assert `schemaVersion: 2` and the restore preview `Schema v2` (no `src/**` edits by Worker C); architecture grep clean; no root `AGENTS.md`/stray temp files (see `.agents/progress.md`).

### Cycle 6 — Parts Shelf & Shop Directory UI (`DONE`)

**Goal:** Surface the Phase 2A inventory and shop repositories in responsive, repository-backed UI.  
**Priority items:** CC-024.  
**Depends on:** Cycle 5 checkpoint (`eae25aa`).

- [x] Parts Shelf UI: list/search/filter parts (shared vs vehicle, low stock), create/edit/delete, atomic quantity +/− adjustment, and low-stock indicators.
- [x] Shop Directory UI: list/search shops, favorite toggle, create/edit/delete, and safe unlink behavior for linked service logs and mods.
- [x] Wire parts/shop selection into vehicle/service workflows where applicable; keep loading/empty/error states polished across mobile, tablet, and desktop.
- [x] Add unit/component coverage as appropriate; keep all 6 gates green including 3-viewport Playwright.

**Exit criteria:** Parts Shelf and Shop Directory flows work offline end to end through repository interfaces, with no direct Dexie/DB imports in `src/app`, `src/components`, or `src/hooks`; all 6 gates pass; checkpoint recorded.

**Checkpoint:** `DONE` 2026-12-27 — code commit `228f9ea` (`feat(cycle-6): add Parts Shelf inventory UI, Bundled PMS parts/shop/DIY-quote integration, Shop Directory & price comparison UI`). Worker C QA gate green on all 6 gates: `typecheck` exit `0`; `lint` exit `0`; `vitest` 14 files / 284 tests; `build` exit `0` (12 routes including static `/parts` and `/shops`); `playwright` `6 passed (24.8s)` across `mobile`/`tablet`/`desktop` with zero console/hydration errors; architecture grep empty, `node --check public/sw.js` exit `0`, `git grep -n '<user-home>/'` empty. Cycle 6 code commit staged only `src/**` and `public/sw.js` (8 files changed, 4212 insertions, 36 deletions); `.agents/*` committed separately (see `.agents/progress.md`).

### Cycle 7 — Cost Forecast, Shop Comparison & DIY Savings UI (`DONE`)

**Goal:** Expose the Phase 2A cost forecast, shop comparison, and DIY savings engines in actionable dashboard and vehicle views.  
**Priority items:** CC-025.  
**Depends on:** Cycle 6 checkpoint (`228f9ea`).

- [x] Cost forecast surface with 3/6/12-month horizon toggle and explicit `unestimated` handling (never invent prices).
- [x] Shop comparison and shop detail view backed by real logged line items only.
- [x] DIY savings summary with explicit-estimate-only comparisons.
- [x] Responsive/accessible UI states and tests; all 6 gates green.

**Exit criteria:** Forecast, comparison, and DIY savings views reconcile with local records and label real vs estimated figures honestly; all 6 gates pass; checkpoint recorded.

**Checkpoint:** `DONE` 2026-12-27 — code commit `44c19b6` (`feat(cycle-7): add 3/6/12-month Cost Forecast UI, Vehicle Mods log, DIY Savings card & Dashboard Mods toggle`). Worker C QA gate green on all 6 gates: `typecheck` exit `0`; `lint` exit `0`; `vitest` 14 files / 284 tests; `build` exit `0` (13 routes including static `/forecast`); `playwright` `6 passed (49.0s)` across `mobile`/`tablet`/`desktop` with zero console/hydration errors; architecture grep empty; `node --check public/sw.js` exit `0` (cache `car-care-shell-v3` including `/forecast`); `git grep -n '<user-home>/'` empty. Code commit staged only `src/**` and `public/sw.js` (10 files changed, 2970 insertions, 11 deletions); `.agents/*` committed separately (see `.agents/progress.md`).

### Cycle 8 — Full Phase 2A E2E, Responsive Polish & Checkpoint (`DONE`)

**Goal:** Complete the local-first Phase 2A surface area, prove it with end-to-end coverage, and sign off Phase 2A.  
**Priority items:** CC-026.  
**Depends on:** Cycle 7 checkpoint.

- [x] Vehicle Mods UI with status/category/date/shop wiring and attachment support (`vehicle_mod` entity type).
- [x] Extend Playwright E2E for Phase 2A parts/shops/mods/forecast/comparison/DIY flows across mobile, tablet, and desktop.
- [x] Phase 2A hardening, accessibility, overflow, and zero-console/hydration checks.
- [x] Run all 6 gates, record verbatim evidence, and write the Phase 2A checkpoint.

**Exit criteria:** All Phase 2A cycles `DONE`; all 6 gates green including 3-viewport Playwright; Phase 2B items remain `FUTURE / OPTIONAL`; checkpoint recorded.

**Checkpoint:** `DONE` 2026-12-27 — code commit `e32856f` (`test(cycle-8): add 3-viewport Phase 2A Playwright E2E suite and update README`), which adds `tests/e2e/phase2a.spec.ts` (2 Phase 2A acceptance tests executed across `mobile` 390x844, `tablet` 768x1024, and `desktop` 1440x900 = 12/12 total Playwright runs with the existing Phase 1 suite) and updates `README.md`. Worker C QA gate green on all 6 gates: `typecheck` exit `0` (no output); `lint` exit `0`; `vitest` 14 files / 284 tests; `build` exit `0` (13 routes, 12 static pages); `playwright` `12 passed (48.6s)` across `mobile` 4/4, `tablet` 4/4, `desktop` 4/4 with zero console/page/hydration errors; `git grep -n '<user-home>/'` empty (exit `1`); UI Dexie/DB boundary grep empty (exit `1`); `node --check public/sw.js` exit `0`. **Phase 2A (Cycles 5–8) is COMPLETE.** Phase 2B (Supabase auth/cloud sync, push notifications, optional OCR) remains `P3 / FUTURE / OPTIONAL` (see `.agents/progress.md`).

## Phase 2B / Future / Optional (Out of Scope)

**Status of all items below: `P3 / FUTURE / OPTIONAL` — not started, not implemented, and explicitly outside Phase 1 MVP and Phase 2A (Cycles 0–8).**

These items are recorded for architectural awareness only. **Do not implement them, add their dependencies, create active UI toggles for them, or require network access for them during Cycles 0–8.**

| Item | Priority | Guardrails for Phase 1 |
|---|---|---|
| **Supabase auth and cloud sync** | P3 | Keep all persistence behind `src/lib/repositories/*` interfaces so a future adapter can be added; no Supabase dependency, auth flow, or network requirement in Phase 1. |
| **Push notifications** | P3 | Reminders stay local and exportable via `.ics`; no push service, subscription backend, or service-worker push handling in Phase 1. |
| **OCR receipt scanning** | P3 | Phase 1 stores receipt blobs manually; no OCR library, external API, or camera-scanning pipeline. Marked **Phase 2 / Future / Optional**. |

## Sequencing Notes

- Cycle 1 starts only after Cycle 0 reaches `DONE` at checkpoint, so feature work builds on reviewed contract files. (Cycle 0 is `DONE` at `d74d494`; Cycle 1 is `DONE` at `e1872fa`; Cycle 2 is `DONE` at `5021e4d`; Cycle 3 is `DONE` at `33e03b6`; Cycle 4 is `DONE` at `e581c52`; Cycle 5 is `DONE` at `eae25aa`; Cycle 6 is `DONE` at `228f9ea`; Cycle 7 is `DONE` at `44c19b6`; Cycle 8 is `DONE` at `e32856f`.) **All Phase 1 MVP cycles (0–4) are `DONE` — Phase 1 MVP is COMPLETE. Phase 2A (Cycles 5–8) is COMPLETE and QA-verified across all 6 gates and 3 viewports.**
- Cycle 2 builds on Cycle 1 repositories and calculators; Cycle 3 builds on Cycle 2 data flows; Cycle 4 verifies everything delivered in Cycles 0–3.
- Cycle 5 establishes the Phase 2A schema/repository/engine foundation; Cycle 6 adds Parts Shelf & Shop Directory UI; Cycle 7 surfaces forecast/comparison/DIY savings; Cycle 8 adds Vehicle Mods UI, Phase 2A E2E coverage, and the Phase 2A QA checkpoint.
- Phase 2B work (Supabase sync behind `src/lib/repositories/*`, push notifications, optional OCR) is **not scheduled** and remains `P3 / FUTURE / OPTIONAL`; it starts only after explicit user acceptance and a new Lead-approved plan.
- Any scope, priority, contract, or dependency change is approved by the Active Lead and reflected in `.agents/roadmap.md` at the next checkpoint.
