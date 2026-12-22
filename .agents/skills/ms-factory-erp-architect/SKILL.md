---
name: ms-factory-erp-architect
description: Architecture guide for the MS Factory ERP project (garment trading + manufacturing). Use when planning features, tracing module dependencies, designing workflows, or reasoning about how sales, purchases, inventory, production, treasury, accounting, HR, and reporting integrate. Explains the React 19 + Vite SPA, Supabase/Postgres backend, manual routing, branch/organization isolation, and where each concern lives in the codebase.
triggers:
  - erp-architect
  - /erp-architect
  - erp architecture
  - ms factory erp architecture
  - module dependencies
  - module dependency
  - how do the modules connect
---

# MS Factory ERP — Architect

Read `AGENTS.md`, `PROJECT_RULES.md`, and `docs/DELIVERY_ROADMAP.md` first; they outrank this skill when they conflict. This skill is a map, not a replacement for the repository instructions.

## Non-negotiables (inherit from AGENTS.md)

- Work on `main` only. Never create branches, worktrees, or pull requests. Never push without explicit approval.
- Do not invoke PR-based tooling or plugin sub-skills (for example the `onboarding` plugin's `setup-pr-review`) against this repository.
- Never change ERP business logic, migrations, or workflows while doing unrelated work.
- Treat the project as **not production-ready**. A screen, table, function, or green build does not prove a business rule is complete.
- The old HR project is out of scope. Do not use or import from it.

## Stack

- Frontend: React 19 + TypeScript 5.7 (strict, `noUnusedLocals/Parameters`) + Vite 6. No router library, no external state library.
- Backend: Supabase (Postgres, PostgREST, Auth, Storage, Realtime) + Deno Edge Functions.
- Hosting: Cloudflare Workers serving `dist/` with SPA fallback (`wrangler.jsonc` prod, `wrangler.dev.jsonc` dev).
- Tests: PGlite replay of all migrations (`npm run test:db`) + 75 `scripts/check-*.mjs` contract scripts (`npm run check:all`). No frontend unit/E2E framework.

## Application shell

- Entry `src/main.tsx` → `src/App.tsx`.
- Routing is manual: `?page=<key>` + `history.pushState`/`popstate`. Navigation keys are defined in `src/App.tsx` (`navigation`).
- Pages are `lazy()`-loaded from `src/modules/<area>/` except `AuthPage` and `PasswordUpdateModal`.
- Opened pages stay mounted in hidden containers via `workspaceTabs`/`activeTabId`/`VisitedPanel`. Any timer, subscription, or effect must run only when visible: pass/respect `isActive`. Hidden pages must not keep fetching.
- Global concerns in `src/lib/`: `supabase.ts` (client, `null` if unconfigured), `erp.ts` (`getErpScope`, bulk fetch helpers, error mapping), `queryCache.ts` (SWR cache), `realtime.ts` (branch-scoped realtime), `money.ts`, `pdf.ts`, `export.ts`, `attachments.ts`, `i18n` via `src/i18n.ts`.

## Scope and isolation (multi-organization / multi-branch)

- Derive scope **only** through `getErpScope()` in `src/lib/erp.ts`. Never hardcode a branch or assume `MAIN`.
- Cache keys must include the scope (`organizationId`/`branchId`/`userId`). A key without scope leaks data across branches.
- Server side: RLS + `private.has_permission` / `has_any_permission` / `has_org_permission`; grants live in `user_branch_access` and `user_module_access`.
- UI `moduleAccessLevels` comes from the `get_my_module_access` RPC; `canWrite` is a convenience, not a security boundary. RLS and RPCs enforce authorization.

## Module dependency map

- Dashboard → read-only aggregates + treasury balances + drilldowns (`dashboard_drilldown_display`, `dashboard_party_kind_counts`, `get_treasury_balances`).
- Sales → `TradingPage` (orders) → `SalesDeliveryPage` (stock on post) → `SalesInvoicePage` (AR + revenue + COGS) → `ReturnsPage` (settlement). Depends on products, warehouses/inventory, parties (credit limit), accounting, treasury.
- Purchases → `PurchaseInvoicePage` + `PurchaseReceivingPage` (accepted qty only) + returns. Depends on products, warehouses, parties (AP), accounting, treasury.
- Products / Warehouses / Inventory / Units → master data + `stock_movements` + FIFO valuation + transfers + counts.
- In-house manufacturing → `ProductionPage`/`InternalProductionPage` → BOM, issue, usage, costs, output receipt. Posts WIP journals.
- Subcontracting → `SubcontractingPage` + external stages; separate custody ledger; posts cost/AP.
- Quality/Rework → `QualityPage`; inspection → rework → re-inspection; feeds inventory.
- Accounting → chart of accounts, financial periods, journals; consumed by every posting path. `BudgetsPage`, `FixedAssetsPage`.
- Treasury → cash boxes/banks/wallets, vouchers, transfers, bank reconciliation; allocations against invoices.
- HR/Payroll → `HRPage`; payroll journal then separate disbursement.
- Reports/Timeline → read across modules + Excel export (`ReportsPage`, `MovementTimelinePage`, `ReportSourceDetail`).
- Users/Settings → RBAC tables, org/branch config, branding, Manager CSV import.

## Workflow boundaries (draft ≠ approved ≠ posted)

- Sales: order draft → approve (no stock) → delivery draft → post (stock out); invoice one-step or draft → post (stock + journal + receivable).
- Purchases: order draft → approve → receipt draft → post (accepted qty in); or invoice one-step → post.
- Inventory: transfer draft → post (paired out/in); count → adjustment movement.
- Manufacturing: BOM → order → release → issue → usage → costs → receive output (rejected → scrap).
- Subcontracting: job → dispatch (custody) → usage → costs → receive; reconcile sent = consumed + returned + waste + remaining custody.
- Accounting: journal draft → post → reverse/cancel.
- Treasury: voucher draft → approve → post; transfer draft → post; bank reconciliation.
- Payroll: attendance/leave → calculate → approve → post (journal) → disbursement (cash effect).

Drafts must not create stock or accounting effects. Posted documents are immutable; corrections use reversal/adjustment.

## Where to change what

- UI screen: `src/modules/<area>/*Page.tsx`; shared widgets in `src/components/`.
- Shared logic/formatting: `src/lib/`.
- Strings: `src/i18n.ts` (`translations.ar` + `translations.en` together).
- Styling: `src/styles.css` → `src/mobile-ux-overrides.css` → `src/ux-polish.css` (single owner per `@media`+selector+property; `check:css-conflicts` gates it).
- Data/posting: `supabase/migrations/` (see `ms-factory-supabase-expert`).
- Edge Functions: `supabase/functions/`.

## Required verification

Follow `references/testing-and-qa.md` in this skill. Only these exist: `npm run typecheck`, `npm run check:all`, `npm run test:db`, `npm run build` (plus `npm run check:<name>`). Never invent `npm test` or `npm run lint`.

## Anti-patterns

- Adding React Router or a state library.
- Fetching in a hidden workspace or ignoring `isActive`.
- Cache keys missing scope.
- Hardcoding branch/org IDs.
- Duplicating accounting/inventory rules in the UI instead of calling the owning RPC.
- Changing a screen while silently breaking a linked report/export.
