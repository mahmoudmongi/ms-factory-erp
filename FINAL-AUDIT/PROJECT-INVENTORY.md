# PROJECT-INVENTORY — MS Factory ERP

**Audit stage:** 1 — Project Discovery
**Audit date:** 2026-12-27 (UTC)
**Audited commit:** `201f27d` (`main`), after production rollout of `20261227200000_document_detail_bundle`
**Mode of inspection:** read-only. No project file was modified, no production write was executed,
no migration was applied, no workflow was triggered during this stage.

---

## 1. What the system is

A single-tenant (multi-organization capable) garment trading + manufacturing ERP.

| Layer | Technology | Evidence |
|---|---|---|
| Frontend | React 19 + Vite (rolldown), TypeScript strict, manual routing (`?page=`), no router/state library | `src/main.tsx`, `src/App.tsx`, `package.json` dependencies: `react`, `react-dom`, `@supabase/supabase-js`, `lucide-react`, `xlsx`, `jspdf` |
| Backend | Supabase (PostgreSQL 17.12) — RPC-only business logic, RLS for isolation, 2 Deno Edge Functions | `supabase/migrations/` (513 files), `supabase/functions/{admin-create-user,username-login}` |
| Hosting | Cloudflare Workers static asset hosting (`ms-factory-erp` prod, `ms-factory-erp-dev` dev) | `wrangler.jsonc`, `wrangler.dev.jsonc`, `.github/workflows/production-deploy.yml`, `preview-deploy.yml` |
| Automation | GitHub Actions (25 workflows) | `.github/workflows/` |
| CI contract | 80 `check:*` scripts + 39 PGlite DB test files | `package.json` scripts, `scripts/check-*.mjs`, `tests/db/*.test.mjs` |

Frontend source: 95 files (`.ts/.tsx/.css`), 18 shared components, 15 lazily loaded pages,
140 distinct RPC names invoked from the client.

---

## 2. Module map (frontend)

| Module | Pages | Domain |
|---|---|---|
| `trading` | `TradingPage`, `SalesInvoicePage`, `PurchaseInvoicePage`, `PurchaseReceivingPage`, `SalesDeliveryPage`, `ReturnsPage`, `QuotationsPage` | Sales/purchase documents, receiving, delivery, returns, quotations |
| `inventory` | `InventoryPage` | Stock movements, transfers, counts |
| `production` | `ProductionPage`, `InternalProductionPage`, `SubcontractingPage`, `ProductionStagesPage`, `QualityPage` | Manufacturing orders, internal production, subcontracting, quality |
| `accounting` | `AccountingPage`, `BudgetsPage`, `FixedAssetsPage` | Journals, COA, periods, budgets, fixed assets |
| `treasury` | `TreasuryPage` | Vouchers, receipts, transfers, bank reconciliation |
| `parties` | `PartiesPage` | Customers, suppliers, subcontractors, balances |
| `products` / `units` / `warehouses` | `ProductsPage`, `ProductExcelImport`, `UnitsPage`, `WarehousesPage` | Master data |
| `reports` | `ReportsPage`, `MovementTimelinePage` | Financial statements, registers, movement timeline |
| `hr` | `HRPage` | Employees, attendance, payroll, advances |
| `dashboard` | `DashboardPage`, `DocumentQuickEditModal`, `dashboardDrilldown.ts` | KPI cards, recent documents, drilldown, document panel |
| `settings` | `SettingsPage`, `ErrorLogsPage`, `ManagerCsvIntake`, `PrivacyDataSection` | Settings, error log, Manager.io import, PII anonymization |
| `users` / `auth` | `UsersPage`, `UserPermissionsDialog`, `AuthPage`, `PasswordUpdateModal` | Users, roles, permission matrix, login |

Cross-cutting libs: `src/lib/erp.ts` (scope + paged fetch), `queryCache.ts` (scoped SWR cache),
`realtime.ts`, `money.ts` (signed balances / GL display rules), `export.ts` + `pdf.ts` (Excel/PDF),
`labels.ts`, `errorLog.ts`, `actionPermissions.ts`, `i18n.ts` (ar/en dictionary).

---

## 3. Database model (live, read-only)

Both environments: **PostgreSQL 17.12**.

| Metric | Test (`kgnucuzqiauufyiageez`) | Production (`zscquwqjcjdzswbwzvsc`) |
|---|---|---|
| `public` tables | 107 | 107 |
| Tables without RLS | 0 | 0 |
| Policies | 192 | 192 |
| `public` views | 11 (**7** with `security_invoker`) | 11 (**11** with `security_invoker`) |
| `public` functions | 262 (29 SECURITY DEFINER) | 262 (29 SECURITY DEFINER) |
| `private` functions | 281 | 284 |
| Routines executable by `anon` | **1** | 0 |
| `float`/`real` columns | 0 | 0 |
| Tables granted to `anon` | 0 | 0 |
| Migration ledger rows | 473 (last `20261227200000`) | 470 (last `20261227200000`) |
| Chart of accounts rows | 75 | 57 |
| `pg_cron` jobs | 1 (`renew-open-financial-periods`) | 2 (same + `financial-period-health-watchdog`) |

Evidence queries (run with the read-only `pg` client against both projects):

```
select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace
  where n.nspname='public' and c.relkind='r';                       -- 107 / 107
select count(*) filter (where coalesce(array_to_string(reloptions,','),'') like '%security_invoker%')
  from pg_class ... where relkind='v';                              -- test 7/11, prod 11/11
select proname ... has_function_privilege('anon', oid, 'EXECUTE');   -- test 1, prod 0
```

### 3.1 Verified drift between Test and Production (observations for stage 2/4)

1. **Test: 4 views without `security_invoker`** — `inventory_valuation`, `product_register`,
   `purchase_returnable_allocations`, `sales_returnable_allocations`.
   Production has all 11 views with `security_invoker`.
   Owning migrations in the repo (grep): `20261213147000_fifo_layer_rebuild_and_valuation.sql`,
   `20261215130100_product_register_classification.sql`, `20261205232145_true_direct_invoice_workflows.sql`,
   `20261206180000_sales_return_unit_conversion.sql`.
   `CREATE OR REPLACE VIEW` resets reloptions when `WITH (...)` is omitted — the same regression class
   that was already fixed once on 2026-12-24. Production is currently clean; Test is not.
2. **Test: `public.purchase_invoice_additional_cost_for_document(uuid, uuid)` executable by `anon`.**
   Production: not executable by `anon`.
3. **Chart of accounts: 75 rows on Test vs 57 on Production.**
4. **`pg_cron`: `financial-period-health-watchdog` exists on Production only.**

These are stage-2 verification targets, not yet classified as defects.

### 3.2 Data volumes (Production, read-only)

| Object | Count / range |
|---|---|
| Posted documents | `sales_invoice` 155, `purchase_invoice` 97 |
| Journal lines | 3,269 (2,844 on Test) |
| Posted journals | 1,268 (+130 cancelled) |
| `stock_movements` | 492 rows, 2025-01-10 → 2026-12-23 |
| Products | 73 (all active) |
| Cash documents | 519 |
| Subcontract jobs | 27 |
| Sales / purchase returns | 11 / 9 |
| Stock transfers / counts | 0 / 6 |
| Production orders | 0 |
| Payroll periods / fixed assets | 0 / 0 |
| Users (`profiles`) | 1 |
| Financial periods | 1 open: `MGR-2025-2026`, 2025-01-01 → 2027-03-28 |

**Journal balance check (independent, Production):**
```
sum(debit)=20,328,300.93   sum(credit)=20,328,300.93
journals whose debit-credit != 0 : 0
```
Same on Test: 16,963,556.43 = 16,963,556.43, 0 unbalanced.

### 3.3 Permission model

- 45 permission codes in `public.permissions` (`sales.*`, `purchases.*`, `inventory.*`, `production.*`,
  `quality.*`, `subcontracting.*`, `treasury.*`, `accounting.*`, `hr.*`, `parties.*`, `products.*`,
  `reports.*`, `users.*`, `settings.*`, `warehouses.*`, `dashboard.view`).
- 12 roles: `super_admin`, `admin`, `accountant`, `sales`, `storekeeper`, `production`,
  `subcontract_manager`, `quality_manager`, `quality_supervisor`, `quality_inspector`, `hr_manager`,
  and (Test only) `qa_audit_test`.
- Three authorization layers: `role_permissions` (role level), `user_module_access`
  (module × branch × `read|write`), `user_action_access` (per-action), plus `user_branch_access`.
- Frontend mirrors the model through `moduleAccessLevels` / `canWrite` / `useErpScope()`; the database
  re-checks with `private.has_any_permission()` inside RPCs and RLS policies.

---

## 4. Business domains present in the schema (107 tables)

- **Documents core:** `documents`, `document_lines`, `document_number_sequences`, `document_attachments`,
  `custom_field_definitions`, `custom_field_values`, `approval_requests`, `audit_log`.
- **Sales:** `sales_invoices`, `sales_invoice_allocations`, `sales_deliveries`, `sales_delivery_lines`,
  `sales_delivery_costs`, `sales_returns`, `sales_return_lines`.
- **Purchases:** `purchase_invoices`, `purchase_invoice_allocations`, `purchase_invoice_freight_lines`,
  `purchase_receipts`, `purchase_receipt_lines`, `purchase_returns`, `purchase_return_lines`.
- **Inventory:** `stock_movements`, `stock_cost_layers`, `stock_transfers`, `stock_transfer_lines`,
  `stock_counts`, `stock_count_lines`, `warehouses`, `product_units`.
- **Manufacturing:** `production_orders`, `production_order_materials`, `production_receipts`,
  `production_cost_entries`, `production_operations`, `production_operation_transactions`,
  `production_material_transactions`, `production_rework_orders`, `boms`, `bom_lines`.
- **Subcontracting:** `subcontract_jobs`, `subcontract_job_materials`, `subcontract_job_material_transactions`,
  `subcontract_job_receipts`, `subcontract_job_costs`, `subcontract_operation_custody_transactions`.
- **Quality:** `quality_inspections`, `quality_inspection_defects`, `quality_defect_codes`,
  `quality_dispositions`, `quality_receipt_links`, `quality_rework_material_transactions`.
- **Treasury/banking:** `cash_documents`, `cash_document_allocations`, `cash_document_account_allocations`,
  `cash_document_return_allocations`, `cash_document_tenders`, `cash_transfers`, `cash_boxes`,
  `bank_accounts`, `bank_reconciliations`, `bank_reconciliation_lines`, `wallet_accounts`,
  `treasury_opening_balances`.
- **Accounting:** `chart_of_accounts`, `journals`, `journal_lines`, `financial_periods`,
  `financial_budgets`, `financial_budget_lines`, `fixed_assets`, `fixed_asset_depreciations`,
  `cost_centers`, `currencies`, `exchange_rates`.
- **HR:** `hr_employees`, `hr_departments`, `hr_positions`, `hr_shifts`, `hr_attendance`,
  `hr_attendance_penalty_policies`, `hr_leave_requests`, `hr_employee_advances`, `hr_advance_repayments`,
  `hr_payroll_periods`, `hr_payroll_items`, `hr_payroll_journals`, `hr_payroll_disbursements`.
- **Platform:** `organizations`, `branches`, `profiles`, `roles`, `role_permissions`, `permissions`,
  `user_roles`, `user_branch_access`, `user_module_access`, `user_action_access`, `login_rate_limits`,
  `notifications`, `error_logs`, `import_logs`, `products`, `product_variants`, `product_types`,
  `units_of_measure`, `parties`.

Views (11, names and options verified live on Production):
`cash_invoice_allocation_reservations`, `cash_transfer_register`, `cash_voucher_register`,
`inventory_valuation`, `invoice_register`, `invoice_settlement_status`, `product_register`,
`purchase_returnable_allocations`, `sales_returnable_allocations`,
`subcontractor_custody_statement`, `subcontractor_custody_valuation` —
all with `security_invoker=true` on Production (several also `security_barrier`); on Test four of them
lack `security_invoker`, see 3.1.

---

## 5. Backend surface

- **262 public functions** = the API. 140 distinct names are used by the frontend; the rest are
  reporting/settlement/dashboard helpers and public wrappers around `private` implementations
  (`public wrapper → private impl → private helper` is the recurring pattern).
- **281/284 private functions** hold the real posting logic (`private.post_*_impl`,
  `private.has_any_permission`, `private.document_net_amount(s)`, `private.invoice_settlement_amounts`, …).
- **2 Edge Functions:** `username-login` (username → email login with rate limiting) and
  `admin-create-user` (service-role user creation). Both are Deno-checked in CI.
- **`login_rate_limits`** table + rate-limit functions hardened on 2026-12-24/25 in both environments.

---

## 6. Environments and deployment

| Item | Test | Production |
|---|---|---|
| Supabase project | `kgnucuzqiauufyiageez` | `zscquwqjcjdzswbwzvsc` |
| Worker | `ms-factory-erp-dev` | `ms-factory-erp` |
| Deploy workflow | `preview-deploy.yml` | `production-deploy.yml` (refuses a bundle containing the Test ref) |
| Migration workflow | `test-migrate.yml` | `production-migrate.yml` (**requires a successful `backup.yml` run id**) |
| Backup | QA workflow | `backup.yml`: `pg_dump` → B2 upload → **restore into an isolated PostgreSQL** |
| Reset/cleanup tooling | `test-cleanup.yml`, `test-reset-defaults.yml` (manual, confirm-gated) | none (correct) |

Verified evidence for the production chain (from the immediately preceding rollout, same commit):
`backup.yml` run `52153002863` **success** → `production-migrate.yml` run `52153361174` **success**
→ `production-deploy.yml` run `52153535153` **success**; served chunk `DashboardPage-B6RtewX5.js`
carries the new RPC. This also means the production backup + restore drill, recorded as an open
blocker on 2026-12-20 (missing Actions secrets), **now executes successfully** — to be re-verified in
stage 10 rather than assumed.

Local `.env.example` intentionally points at Test; `check:env-isolation` fails the build if a
non-Test project reference appears.

---

## 7. Quality gates available (inputs to the test plan)

- `npm run typecheck` — strict `tsc -b`.
- `npm run check:all` — 80 contract scripts (repo-wide greps and structural assertions; not behavioural).
- `npm run test:db` — 39 PGlite test files replaying all 513 migrations on a throwaway Postgres, then
  assert accounting, settlement, returns, FIFO, manufacturing, payroll, RLS, privilege and security
  surfaces. Never touches Test or Production.
- `npm run build` — `check:all` + `tsc -b` + `vite build`.
- Deno `check` for the two Edge Functions (CI).
- Manual SQL gates in `supabase/tests/*.sql` (not executed by CI).

## 8. Documented project self-assessment

`docs/DELIVERY_ROADMAP.md` (last section, lines ~1795–1964) still records
**“Current disposition: NOT READY — REMAINING BLOCKERS”**, with open items including: private-schema
least-privilege review, leaked-password protection (needs dashboard access), UI acceptance /
authenticated manufacturing dispatch end-to-end, production backup-restore drill, and
Manager-vs-ERP evidence for some historical figures. Those items are inputs to this audit, not
conclusions of it; each will be re-tested independently.

---

## 9. Runtime evidence already collected (leads for stage 2/3, unconfirmed)

`public.error_logs`, last 30 days:

| Environment | Rows | Top messages |
|---|---|---|
| Production | 24 | `Cannot read properties of undefined (reading 'default')` ×16; `{"message":""}` ×7; `{"code":"57014","message":"canceling statement due to timeout"}` ×1 |
| Test | 79 | `ClipboardCheck is not defined` ×10; `Failed to fetch dynamically imported module: http://localhost:4173/...` ×7 (local dev noise) |

These are **leads only**. Each needs a reproduction path before it can be classified as a defect.

---

## 10. Scope of this audit

**In scope (will be audited and tested):**
1. Architecture and code quality of the SPA, the RPC layer, and the 513-migration history.
2. Functional behaviour of every page in the module map, end-to-end (create → approve → post → view →
   print/export), including rejection paths.
3. Accounting correctness: journal balance, posting rules, period control, settlement, VAT, COGS,
   FIFO valuation, trial balance / income statement / balance sheet / cash-flow consistency.
4. Inventory and manufacturing correctness: `stock_movements` as the single source, transfers, counts,
   production receipts, subcontract custody equation.
5. Database integrity: constraints, immutability of posted rows, triggers, RLS coverage, `private`
   schema exposure, view security, migration ledger parity.
6. Security: authentication, authorization (three layers), `anon` surface, SECURITY DEFINER
   `search_path`, secrets handling, Edge Function origin policy.
7. UI/UX and accessibility at 390/902/1440 px, RTL, dark mode, i18n completeness.
8. Performance: RPC latency measured server-side as the authenticated user, dashboard/document flows,
   bundle size, N+1 patterns.
9. Integrations: Supabase Auth, Realtime, Edge Functions, Cloudflare Workers, Excel/CSV import,
   Manager.io import, PDF/WhatsApp sharing.
10. Error handling and edge cases: empty/zero/negative values, multi-currency, 0.01 tolerance,
    closed period, over-allocation, credit limit, concurrency.
11. Deployment and backup: workflow chain, secret requirements, rollback path, restore drill.

**Out of scope (with reason):**
- The legacy HR project (explicitly excluded by `AGENTS.md`).
- Any write to Production data, any migration apply, any secret rotation — the audit is read-only;
  recommendations requiring writes are delivered as proposals for the owner to approve separately.
- Business decisions about historical Manager.io figures (Q4 2025 closing) — audited only for
  arithmetic consistency, not for business intent.
- Penetration testing of Supabase/Cloudflare infrastructure itself (third-party platforms).

---

## 11. Deliverables planned

`FINAL-AUDIT/` will contain the 13 requested reports. This file is the first one; the rest follow the
stages, each with reproducible evidence (query + output, file + line, or command + result).

## 12. Tooling notes for reproducibility

- Database probes use a read-only `pg` client against `TEST_DATABASE_URL` / `PRODUCTION_DATABASE_URL`;
  every multi-statement check runs inside `BEGIN … ROLLBACK`.
- Authenticated behaviour is exercised with `set local role authenticated` +
  `set_config('request.jwt.claims', …)` so RLS and permission gates are actually evaluated.
- Server-side timings come from `EXPLAIN (ANALYZE)` as the real role, never from wall clock alone.
