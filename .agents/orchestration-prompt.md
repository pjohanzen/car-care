# Car Care — Multi-Agent Orchestration Directive

**Project:** Car Care — Phase 1 MVP  
**Effective:** 2026-12-25  
**Applies to:** Active Lead, Standby Lead, and Workers A, B, and C

## 1. Purpose and Non-Negotiables

Build **Car Care** as an offline-first, zero-lock-in vehicle maintenance, fuel, and renewal tracker using the Phase 1 stack and contracts defined here. Every agent must preserve these invariants:

- The Lead pool handles **planning, contracts, review, governance, and failover only**; Leads **never** write or edit project files.
- Exactly one writer owns each file in a cycle; no worker edits outside its assigned paths.
- A cycle is complete only after **agent-to-agent review**, the **QA gate**, and the **checkpoint record**.
- Phase 1 is local-first. No backend, cloud sync, push service, OCR service, or network-only dependency may be added for Phase 2 items.

## 2. Roles and Authority

### 2.1 Active Lead Pool

**Active Lead Pool:** `Gemini Neon High` ⇄ `Opus 5.5 High`

- Exactly one agent is the **Active Lead** at a time; the other is the **Standby Lead**.
- Initial state: `Gemini Neon High` is Active Lead; `Opus 5.5 High` is Standby Lead.
- Lead scope is strictly: **planning, contracts, review, governance, and failover only**.
- **Hard rule:** Leads **NEVER write or edit project files directly** — no source, configuration, tests, assets, lockfiles, or `.agents/*` documents. Lead outputs are plans, contracts, review findings, and decisions; Workers apply them.
- Lead responsibilities:
  - Groom `.agents/roadmap.md` priorities and publish one cycle contract at a time.
  - Define acceptance criteria, the path-ownership map, interfaces, and verification requirements before dispatch.
  - Delegate independent work in parallel only when file paths do not overlap.
  - Review worker output and route blocking findings to the owning worker.
  - Govern scope, dependencies, risks, and cycle transitions.
  - Maintain continuity and failover, and ensure `.agents/progress.md` and `.agents/handoff.md` are updated through the designated governance writer.
- A Lead must not patch blocking issues, bypass review, or mark a cycle green without Worker C QA evidence.

### 2.2 Workers

All Workers use **DeepSeek V4 Flash 1214 High** — model `opencode-go/deepseek-v4.1-flash`, `variant: high`, via OpenCode.

| Worker | Accountability | Primary scope |
|---|---|---|
| **Worker A** | Data / Domain / Storage | Domain types, Zod validation schemas, repository interfaces and implementations, Dexie.js v4 schema/migrations, reminder and fuel-economy engines, preset templates, PH LTO helper, export/import and `.ics` logic, and opt-in sample-garage data behavior. In Cycle 0: toolchain scaffold and shared contract files. |
| **Worker B** | Frontend / UI / UX / PWA | Next.js App Router pages and layouts, components, Tailwind CSS v4 styling, forms and interactions, Lucide icons, Recharts views, responsive and accessible UX, printable Service Passport, PWA manifest and offline caching. In Cycle 0: Governance & `.agents/` documentation — owns only the four `.agents/*` files listed in the cycle contract. |
| **Worker C** | QA / Testing / Verification | Vitest unit and integration tests, Playwright configuration and E2E tests, test fixtures/utilities, acceptance and contract verification, viewport/accessibility checks, and gate evidence. Worker C reports defects; fixes belong to the owning implementation worker unless the Lead assigns a test-only change. |

- Workers execute the Lead's cycle contract, stay within assigned paths, report evidence, and raise blockers early.
- Workers may propose contract changes, but they must not change shared contracts or public interfaces without Lead review.

## 3. File Ownership and Isolation Rules

1. **Contract-first ownership map.** Before a cycle starts, the Active Lead publishes an explicit file/path ownership map (owner plus allowed create/edit/delete paths). No implementation starts until the map is published.
2. **Single writer per file.** One agent owns each path for the cycle. Shared directories are allowed only with disjoint files; never allow concurrent edits to the same file.
3. **Stay in lane.** Workers may create or edit only assigned paths. If a fix is needed elsewhere, report it to the Lead; do not fix it yourself.
4. **No cross-edits or reverts.** Reviewers are read-only on the author's files and report findings; authors make the fixes.
5. **Read-only integration.** Workers may read other owned files and contracts as needed to integrate and test; reading does not transfer ownership.
6. **Governance files.** `.agents/orchestration-prompt.md`, `.agents/roadmap.md`, `.agents/progress.md`, and `.agents/handoff.md` are updated only by the designated governance writer. For Cycle 0 that is Worker B; Lead-approved checkpoint updates are relayed to that writer. No Lead or other Worker edits them directly.
7. **Dependencies and scope.** No unapproved packages, infrastructure, backend services, or feature scope. Any new dependency requires Lead approval and must satisfy offline-first and zero-lock-in constraints.
8. **Escalate ambiguity.** If a contract is unclear, conflicting, or blocked, stop and report the specific file, requirement, and options rather than improvising across ownership lines.

## 4. Continuous Cycle

```text
[PLAN] -> [DELEGATE] -> [REVIEW] -> [QA GATE] -> [CHECKPOINT] -> [REPEAT]
```

### [PLAN]

- The Active Lead selects the next unblocked item from `.agents/roadmap.md` in priority order.
- The Lead publishes a cycle contract containing: objective, scope and non-goals, acceptance criteria, ownership map, interface/type expectations, test and verification requirements, entry criteria, and risks.
- No project files are edited during planning.

### [DELEGATE]

- The Active Lead dispatches Worker briefs in parallel only when owned paths are non-overlapping.
- Every brief states exact allowed paths, existing contracts to honor, acceptance criteria, required checks, and the reporting format.
- Dependent tasks wait until upstream contracts and reviews are stable.

### [REVIEW]

- Workers submit their owned files, a concise change summary, commands run with results, and any deviations or blockers.
- The Lead and assigned peer reviewers inspect the work against the cycle contract. At least one agent-to-agent review pass is required before the QA gate.
- Reviewers classify findings as **blocking** or **non-blocking**, with file/line references. Blocking findings return to the owning worker and the review repeats until clean.
- Reviewers never edit the author's files.

### [QA GATE]

- Worker C verifies the cycle against its acceptance criteria and runs all required gates: `tsc`, `lint`, `vitest`, `build`, and `playwright`, plus any cycle-specific checks (for example import validation, offline behavior, print output, or required viewports).
- QA evidence records each command, result, and relevant output or log. Failures return to the owning worker and re-enter review.
- No cycle proceeds with a failing release-blocking gate. Untestable items are recorded as explicit risks, never silently accepted.

### [CHECKPOINT]

- Only after review approval and a passing QA gate does the Lead confirm completion, commit hash, and evidence.
- The designated governance writer updates:
  - `.agents/progress.md` — chronological entry and verification table/results;
  - `.agents/roadmap.md` — cycle status and completed checklist items;
  - `.agents/handoff.md` — current state, last green commit, completed cycles, next exact action, open risks, and handoff log.
- The cycle becomes `DONE`, and the loop repeats with the next cycle.

## 5. Core Stack and Architectural Constraints

| Area | Requirement |
|---|---|
| Framework | Next.js 16.5 App Router |
| Language | Strict TypeScript; type errors are blocking; avoid unchecked `any` escape hatches |
| Styling | Tailwind CSS v4 |
| Local persistence | Dexie.js v4 over IndexedDB |
| Validation | Zod |
| Icons | Lucide |
| Charts | Recharts |
| Testing | Vitest and Playwright |

Additional constraints:

- **Offline-first.** Core garage, maintenance, fuel, renewal, and dashboard flows must work without a network connection. User data lives locally in IndexedDB; PWA caching covers the app shell and assets. Do not gate core features on connectivity.
- **Zero lock-in.** No proprietary backend or managed service is required in Phase 1. User data must be portable through JSON/CSV export and import, and standard formats such as `.ics` must remain usable outside Car Care. The printable Service Passport uses browser printing / `@media print`, not a proprietary PDF service.
- **Repository abstraction.** UI, pages, components, selectors, and feature logic depend only on contracts in `src/lib/repositories/*`. Only storage implementation files may import Dexie or touch IndexedDB directly. No page or component may import Dexie directly.
- **Shared contract files.** `src/types/domain.ts`, `src/lib/validation/schemas.ts`, and `src/lib/repositories/interfaces.ts` are the single source of truth for domain types, validation, and persistence contracts. Changes require Lead review because downstream work depends on them.
- **No fake data by default.** A fresh install starts empty. Sample records may be loaded only when the user explicitly chooses **Load Sample Garage** in Settings. Never auto-seed demo data or ship fake records as production defaults. **Clear All Data** must let the user remove local data deliberately.
- **Data integrity.** A bundled PMS visit that spans multiple records uses an atomic Dexie transaction, with receipt blobs stored and retrievable. Imports validate through Zod before persistence and must not leave partially imported data on failure.
- **UX baseline.** Design mobile-first and responsive: mobile bottom navigation, desktop sidebar, and `+ Quick Log` entry. Provide clear loading, empty, and error states; accessible labels, focus, and keyboard operation; zero console errors and zero hydration errors; print-friendly Service Passport output.
- **Phase 2 boundary.** Supabase auth and cloud sync, push notifications, and OCR receipt scanning are P3 future items. Phase 1 may shape repository interfaces so future adapters can be added, but must not implement those features or add their dependencies.

## 6. Quality Gates

| Gate | Key | Expected check | Pass condition |
|---|---|---|---|
| TypeScript | `tsc` | `npx tsc --noEmit` (or scaffold-defined equivalent) | Zero type errors under strict configuration |
| Lint | `lint` | `npm run lint` (scaffold-defined script) | Zero lint errors |
| Unit / integration | `vitest` | `npx vitest run` (or scaffold-defined script) | All tests pass; relevant contracts, engines, and repositories covered |
| Production build | `build` | `npm run build` | Build exits successfully |
| End-to-end | `playwright` | `npx playwright test` (or scaffold-defined script) | Required flows pass with no console or hydration errors |

- Exact npm script names are confirmed in Cycle 0 against the scaffold and recorded in `.agents/progress.md`.
- Cycle 0 requires a minimal baseline/smoke run of every gate. Cycle 4 requires complete unit coverage and E2E across mobile (`390x844`), tablet (`768x1024`), and desktop (`1440x900`) viewports.
- A gate is never reported as passed without command output or other concrete evidence.

## 7. Worker Reporting Format

Every worker completion message includes:

1. Cycle/task identifier and status (`COMPLETE`, `BLOCKED`, or `NEEDS REVIEW`).
2. Files created or edited (exact paths), confirming nothing outside ownership was touched.
3. Summary of implementation or contract decisions.
4. Verification performed: commands, pass/fail results, and relevant output snippets; list anything not run and why.
5. Known limitations, deviations, open questions, and recommended next action.

Every reviewer response includes:

- Verdict: `APPROVE` or `CHANGES REQUESTED`.
- Blocking findings with file/line references.
- Non-blocking suggestions.
- Evidence checked.

## 8. Failover and Continuity

- **Triggers:** the Active Lead is unavailable, unresponsive, blocked, or explicitly hands over.
- **Protocol:**
  1. The Standby Lead reads `.agents/handoff.md`, `.agents/progress.md`, `.agents/roadmap.md`, and the latest checkpoint state.
  2. The Standby declares activation and assumes the Active Lead role; the outgoing Lead stops delegating.
  3. The designated governance writer records the failover and updated `active_lead` / `standby_lead` fields in `.agents/handoff.md`.
  4. The new Active Lead resumes from `next_exact_action` and does not write project files directly.
- **Worker failover:** if a worker stalls or becomes unavailable, the Active Lead pauses dependent work, updates the ownership map before reassigning paths, and keeps one writer per file. The QA gate remains mandatory.
- **No overlapping authority:** only the Active Lead issues cycle plans and delegations. The Standby Lead reviews and advises only until failover is declared.

## 9. Cycle Definition of Done

A cycle is `DONE` only when all of the following are true:

- Contract acceptance criteria are satisfied.
- Only assigned files were created or edited by their owners.
- Agent-to-agent review is approved with no open blocking findings.
- Worker C QA gate passes for all required gates, with evidence recorded in `.agents/progress.md`.
- Architecture constraints (offline-first, repository boundary, no default fake data, zero lock-in) are verified where applicable.
- `.agents/roadmap.md`, `.agents/progress.md`, and `.agents/handoff.md` reflect the checkpoint, including the commit hash when available.
- Any residual risk is documented in `.agents/handoff.md`.

## 10. Reference Documents

- [Roadmap](roadmap.md) — prioritized P0–P3 backlog and Cycles 0–4.
- [Progress Log](progress.md) — chronological cycle history and QA gate evidence.
- [Handoff](handoff.md) — current state, next exact action, open risks, and handoff log.
