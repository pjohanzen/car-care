# Car Care — Phase 1 MVP Roadmap

**Product:** Offline-first vehicle maintenance, fuel, and renewal tracker  
**Scope:** Phase 1 MVP (Cycles 0–4) — **COMPLETE**  
**Current cycle:** Phase 1 MVP Complete — Cycle 4 `DONE` (Cycles 0–4 all `DONE`)  
**Last updated:** 2026-12-25  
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
| CC-020 | P3 | Supabase auth and cloud sync (Phase 2) | Post-MVP | Future only: implemented behind existing repository interfaces; no Phase 1 dependency or network requirement. |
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

## Phase 2 / Future / Optional (Out of Scope for Phase 1)

**Status of all items below: `P3 / FUTURE / OPTIONAL` — not started, not implemented, and explicitly outside the completed Phase 1 MVP.**

These items are recorded for architectural awareness only. **Do not implement them, add their dependencies, create active UI toggles for them, or require network access for them during Cycles 0–4.**

| Item | Priority | Guardrails for Phase 1 |
|---|---|---|
| **Supabase auth and cloud sync** | P3 | Keep all persistence behind `src/lib/repositories/*` interfaces so a future adapter can be added; no Supabase dependency, auth flow, or network requirement in Phase 1. |
| **Push notifications** | P3 | Reminders stay local and exportable via `.ics`; no push service, subscription backend, or service-worker push handling in Phase 1. |
| **OCR receipt scanning** | P3 | Phase 1 stores receipt blobs manually; no OCR library, external API, or camera-scanning pipeline. Marked **Phase 2 / Future / Optional**. |

## Sequencing Notes

- Cycle 1 starts only after Cycle 0 reaches `DONE` at checkpoint, so feature work builds on reviewed contract files. (Cycle 0 is `DONE` at `d74d494`; Cycle 1 is `DONE` at `e1872fa`; Cycle 2 is `DONE` at `5021e4d`; Cycle 3 is `DONE` at `33e03b6`; Cycle 4 is `DONE` at `e581c52`.) **All Phase 1 MVP cycles (0–4) are `DONE` — Phase 1 MVP is COMPLETE.**
- Cycle 2 builds on Cycle 1 repositories and calculators; Cycle 3 builds on Cycle 2 data flows; Cycle 4 verifies everything delivered in Cycles 0–3.
- Phase 2 work is not scheduled; any Phase 2 scope (Supabase sync behind `src/lib/repositories/*`, push notifications, optional OCR) remains `P3 / FUTURE / OPTIONAL` and starts only after explicit user acceptance of Phase 1 and a new Lead-approved plan.
- Any scope, priority, contract, or dependency change is approved by the Active Lead and reflected in `.agents/roadmap.md` at the next checkpoint.
