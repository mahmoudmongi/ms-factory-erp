# MS Factory ERP — Architecture & Workflow Notes

> **تنبيه حداثة وبيئات حاكم (2026-12-19):** يحتوي هذا الملف على قرارات وخط أساس تاريخية؛ بعض أعداد الجداول والمهاجرات وحالات الوحدات وتسميات QA/Production الواردة في الأقسام المؤرخة لم تعد تمثل الحالة الحالية. المرجع التنفيذي هو `docs/DELIVERY_ROADMAP.md` وسجل البيئات `docs/DATABASE_ENVIRONMENTS.md`. Production هو `MS-Factory-ERP` بالمرجع `kgnucuzqiauufyiageez`، ومشروع Test القديم هو `ms-factory-erp-Test` بالمرجع `zscquwqjcjdzswbwzvsc` ولا يجوز استخدامه. لا توجد قاعدة تطوير non-production معتمدة حالياً؛ أوقف الاتصال المحلي والمعاينات والاختبارات والترحيلات حتى اعتماد قاعدة مستقلة. لا تعتبر أي إشارة تاريخية إلى QA تصريحاً باستخدام Production أو Test.

## Application structure

- Frontend: React + TypeScript + Vite.
- UI language: Arabic by default, English fully supported; RTL/LTR switches with language.
- Font: Times New Roman with Arabic fallback fonts, including Noto Naskh Arabic and Traditional Arabic.
- Backend target: a dedicated Supabase project for MS Factory ERP.
- Hosting target: Cloudflare.
- Source control: private GitHub repository.

## Current environment boundary

- **Production:** `MS-Factory-ERP`, Supabase ref `kgnucuzqiauufyiageez`; Worker `ms-factory-erp`. Live operations only.
- **Former Test:** `ms-factory-erp-Test`, Supabase ref `zscquwqjcjdzswbwzvsc`. It remains undeleted pending a separate decision, but is not an approved development or acceptance environment.
- **Development:** no dedicated non-production Supabase project is currently approved. Do not connect local development, previews, CI live tests, or migrations to either existing project.
- The old Development Worker `ms-factory-erp-dev` was connected to Former Test; do not deploy to it or use it for acceptance until it is reconfigured against a separately approved development project.
- Supabase project refs and API URLs remain immutable identifiers even when the project display name changes.
- The dated QA/Production statements below are historical audit records only and do not authorize current routing or operations.

## Current UI implementation status

The item catalog (including size/color variants), parties, warehouses, units, dashboard, inventory read views, and sales/purchase order drafts are connected to the dedicated Supabase database. Sales and purchase drafts are created atomically with their lines. Inventory balances are calculated from stock movements; warehouse transfers support atomic posting with paired ledger movements. Purchase orders can be approved; purchase receiving supports draft receipts, accepted/rejected inspection quantities, partial/full receipts and atomic accepted-stock posting. Sales documents still create drafts only. In-house manufacturing and subcontracting screens still use local sample data; accounting, treasury, company settings and reports require live workflows. Supplier invoices, customer delivery, returns and financial posting remain incomplete. The application is not production-ready.

## Inventory invariants

1. Posted stock movements are the source of truth for on-hand quantity.
2. Do not update a warehouse balance directly.
3. A warehouse transfer posts an outbound movement from the source and an inbound movement to the destination in one database transaction.
4. A physical count posts an adjustment movement for the approved variance; it never overwrites the balance.
5. Quantities are stored in a product's base unit. Alternative purchase/issue units use product-specific conversion factors.
6. Size and color are represented as product variants, not separate duplicate products.

## Manufacturing invariants

### In-house
- Production orders reference the finished product and a versioned bill of materials.
- Material issues, operation completions, output receipts, scrap and production costs are recorded separately.
- Only approved/posted movements affect inventory and production cost.

### Subcontracting
- A subcontract job is a distinct workflow, not a note on a purchase order.
- Record material dispatch to the subcontractor, actual consumption, returns and waste independently.
- Record receipts with accepted and rejected quantities.
- Record labor, transport and other costs separately.
- Reconcile sent quantity against consumed + returned + waste + remaining custody before closing the job.
- Dispatch/return and accepted receipt must create their corresponding stock movements only when posted.

## Accounting invariants

1. Every posted journal must balance: total debit equals total credit.
2. Posting requires an open financial period and an authorized user.
3. Posted journals and inventory movements are immutable; corrections use reversing/adjustment entries.
4. Cash receipts/payments must be linked to the correct cash box or bank account and produce a balanced journal on posting.
5. Customer/supplier allocations cannot exceed the receipt/payment amount or the outstanding invoice balance.
6. Currency and exchange rate are stored on the source document; base-currency values are calculated consistently.

## Security plan

- RLS is enabled on all 48 public tables; current checks show all public tables covered by policies and anonymous table access revoked.
- RLS policies are based on role permissions and branch membership. The first administrator role is granted only after the first account confirms its email. End-to-end tests with real user accounts are still required.
- Never expose service-role keys in the browser.
- Use authenticated profile/role/permission records, with branch-level access checks.
- Audit sensitive changes and posting/approval actions.
- Apply least privilege to all user roles.

### QA anonymous-access hardening — 2026-12-08

- On QA project `kgnucuzqiauufyiageez`, migration `20261208133934_revoke_anon_public_table_privileges.sql` revoked all existing `anon` privileges from public tables and views, and revoked future table/view defaults for objects created by the `postgres` migration role.
- Post-migration verification: 100/100 public tables have RLS enabled; 0 public tables lack RLS; 0 public table/view objects grant `anon` SELECT or INSERT; 0 public RLS policies target `anon` or `public`.
- Authenticated SELECT/INSERT access to `documents` and SELECT access to the sales/purchase returnable-allocation views remained granted after the change.
- The QA migration role cannot alter default privileges for `supabase_admin` (PostgreSQL returned permission denied). This remains an explicit follow-up: default grants for objects created by that owner role must be reviewed and hardened by an appropriately privileged database owner. Do not grant role membership or elevate privileges merely to bypass this restriction.
- This QA-only change does not authorize applying the migration to Production. End-to-end tests with real authenticated users remain required.


## Prepared migrations

1. `0001_initial_schema.sql`: organization, branch, master data, documents, stock ledger, production, subcontracting, journals and audit foundation.
2. `0002_inventory_foundation.sql`: units of measure, product unit conversions, warehouse transfers and physical stock counts.
3. `0003_manufacturing_subcontracting.sql`: production material issues, production receipts/costs, subcontract material reconciliation, receipts and costs.
4. `0004_accounting_treasury_foundation.sql`: chart of accounts, financial periods, cash boxes, bank accounts, receipts/payments and bank reconciliation.
5. `0005_access_control_and_first_admin_bootstrap.sql`: branch-aware permission helpers, RLS policies, default organization/branch/warehouses, and first-account administrator bootstrap.
6. `0006_transactional_write_guards.sql`: document-type-specific write permissions and blocks direct client inserts into the stock ledger and production/subcontract receipt ledgers until atomic posting routines are implemented.
7. `0007_confirmed_admin_bootstrap.sql`: grants the initial administrator role only after the first account's email is confirmed.
8. `0008_live_master_data_fields.sql`: adds product reorder levels and warehouse locations, plus a permission-checked transactional RPC to create a product and its size/color variants together.
9. `0009_trade_draft_atomic_create.sql`: adds an authenticated, permission-checked transactional RPC to create sales/purchase order headers and all lines atomically.
10. `0010_operational_scope_read_policies.sql`: allows operational roles to resolve organization/branch scope and read warehouses using their relevant permissions without requiring dashboard/settings access.
11. `0011_atomic_stock_transfer_posting.sql`: posts warehouse transfers atomically, checks available source stock, preserves weighted-average unit cost, and writes paired outbound/inbound ledger movements under concurrency locks.
12. `0012_stock_transfer_integrity_checks.sql`: validates organization/branch scope, product variant ownership, and product-specific unit conversion before transfer posting.
13. `0013_private_stock_posting_trigger.sql`: keeps privileged stock ledger writes in a private trigger function; the public RPC runs as SECURITY INVOKER and the trigger validates the status transition and posts movements atomically.
14. `0014_purchase_receiving_workflow.sql`: adds purchase receipt headers/lines, order approval, inspection split, and atomic accepted-quantity inventory posting.
15. `0015_harden_purchase_receiving_security.sql`: removes direct client write privileges from receipt tables and adds receiving staff read scope.
16. `0016_private_purchase_receiving_rpcs.sql`: moves privileged receipt and approval writes to private SECURITY DEFINER implementations behind public SECURITY INVOKER RPCs.
17. `0017_receiving_party_read_scope.sql`: permits receiving staff to read supplier names under the same organization permission check.

The seventeen migrations have been applied to the dedicated project `zscquwqjcjdzswbwzvsc` and verified. RLS is enabled on all 48 public tables; every table has at least one policy; anonymous table access is revoked. Direct client writes to stock ledger, purchase receipt headers and purchase receipt lines are blocked; validated transactional RPCs post only accepted quantities to the stock ledger. The initial account bootstrap grants the administrator role only when no administrator exists. The policies are a secure foundation and still require end-to-end tests with real user accounts before production use.


## PWA والتوافق مع الشاشات
تمت إضافة `public/manifest.webmanifest` و`public/sw.js` وأيقونة SVG. يسجل التطبيق Service Worker في وضع الإنتاج فقط. سياسة التخزين offline-first محدودة بقشرة التطبيق وملفات build ذات الأسماء المرقمة؛ لا يتم تخزين طلبات أو استجابات cross-origin، وبالأخص Supabase Auth وRPC وبيانات ERP. يظل تنفيذ العمليات الحساسة متصلاً بالخادم فقط. قواعد CSS تتعامل مع عرض يبدأ من 320px، وواجهة تنقل قابلة للتمرير أفقياً على الهاتف، ومساحات آمنة للأجهزة ذات النتوء.

## دورة تسليم العميل — الأساس الخلفي
أضيفت جداول `sales_deliveries` و`sales_delivery_lines` مع RLS وقراءة فقط للعميل. الاعتماد وإنشاء إذن التسليم وترحيله يتم عبر واجهات RPC عامة SECURITY INVOKER وتنفيذ خاص SECURITY DEFINER. الترحيل يتحقق من صلاحية البيع وصلاحية حركة المخزون، حالة أمر البيع، الكميات المتبقية، توافر المخزون، ويستخدم advisory transaction locks متوافقة مع آلية تحويل المخزون. لا تخصم الكمية إلا عند ترحيل الإذن، ويحدث أمر البيع إلى partially_delivered أو delivered. تم اختبار سيناريو تسليم جزئي ثم كامل مع rollback وعدم بقاء بيانات الاختبار.

- `0018_sales_delivery_workflow.sql`: adds sales order approval and customer delivery notes with controlled atomic inventory issue.
- `0019_sales_delivery_posting_counts_only_posted.sql`: ensures only posted deliveries change sales order fulfilment status.
- `0020_harden_sales_delivery_table_grants.sql`: revokes inherited/explicit anonymous and direct client write grants; authenticated users receive SELECT only under RLS.

- `0021_sales_delivery_draft_cancellation.sql`: permits cancellation of unposted delivery drafts, releases their order-quantity reservation, and keeps the posting trigger limited to draft-to-posted transitions.

- `0022_atomic_journal_posting.sql`: posts journals only through a private SECURITY DEFINER implementation behind a public SECURITY INVOKER RPC; validates permissions, account ownership/postability, debit-credit balance and an open period.
- `0023_fix_journal_period_locking.sql`: locks matching period rows before checking open status and validates branch/organization scope.
- `0024_atomic_journal_draft_creation.sql`: creates journal header and lines in one transaction and resolves account codes from organization-owned chart accounts.
- `0025_secure_financial_period_management.sql`: moves period create/close operations behind permission-checked RPCs; blocks close while draft journals remain and restricts table access to SELECT.
- `0026_serialize_financial_period_creation.sql`: serializes period creation per organization to prevent concurrent overlapping date ranges.

- `0027_sales_delivery_cost_tracking.sql`: captures immutable unit cost per posted delivery line for later COGS recognition.
- `0028_sales_invoice_and_ar_posting.sql`: creates invoices from posted delivery allocations and posts receivables, revenue, COGS and inventory credits atomically.
- `0029_fix_sales_invoice_read_scope_and_integrity.sql`: fixes invoice allocation read scope and validates invoiced quantities against posted delivery quantities.
- `0030_sales_invoice_cancellation_and_read_scope.sql`: allows cancellation of draft invoices only, releasing their delivery quantity reservations.
- `0031_trade_document_read_scope.sql`: aligns document and line read policies with authorized sales/purchase roles.

- `0032_purchase_invoice_and_ap_posting.sql`: creates supplier invoices only from posted goods receipts and accepted quantities; posts inventory debits and AP credit in a balanced journal, and restricts invoice document creation/editing to RPCs.
- `0033_purchase_invoice_receipt_read_scope.sql`: grants purchasing invoice roles the RLS-scoped read access needed to match posted receipt lines.


## Production release control
The PWA-only snapshot `45b230cefec8486ab59208e9f325ce207fe5c454` is the current production deployment (Worker version `338271e6-0da1-4401-9ca0-85af793d4ed4`). Cloudflare build trigger branch filtering is temporarily restricted to `manual-release-only`; main remains the development branch and no further automatic deployments will occur before the final consolidated release.


## Manufacturing and WIP accounting (migrations 0034–0038)
- Internal production: versioned BOM creation, production orders, release-time material requirements, locked stock issue, material consumption/return/waste reconciliation, additional cost capture, and final finished-goods receipt.
- Outsourced manufacturing: contractor job creation, material dispatch, consumption/return/waste reconciliation, subcontract cost capture, and final accepted/rejected output receipt.
- Stock movement and production/subcontract cost inserts automatically create balanced WIP journals: inventory to WIP, accrued manufacturing cost to WIP, and WIP to finished goods. The accrued manufacturing account is 2210.
- Direct authenticated INSERT/UPDATE/DELETE on `stock_movements` is revoked; inventory changes must pass through transactional RPCs.
- Current release limitation: internal and subcontract output is received as one final receipt covering the planned quantity; partial finished-output receipts and operation routing remain on the roadmap. Subcontract costs accrue to account 2210 but are not yet supplier-invoice/AP-subledger documents.

## QA security and integrity verification — 2026-12-08

All changes in this section were applied to the dedicated QA project only (kgnucuzqiauufyiageez). No production database or Cloudflare deployment was changed.

- Applied 20261208133934_revoke_anon_public_table_privileges: removed current anon table/view privileges in public and corrected postgres default table privileges. The default ACL owned by supabase_admin remains a platform-role limitation: the SQL session runs as postgres, which is not a member of supabase_admin; Supabase Support guidance is still pending.
- Applied 20261208135521_harden_manager_manufacturing_cost_trigger_search_path: the manager manufacturing-cost staging trigger now uses an empty search_path; PUBLIC and anon execution were revoked.
- Applied 20261208135707_revoke_public_execute_from_private_trigger_functions: revoked PUBLIC and anon execution on the document-line defaulting and unmapped-manager-invoice guard trigger functions. Verification confirms all three trigger functions remain attached, use explicit empty search_path, and are not executable by anon.
- Verified 181 private SECURITY DEFINER functions have an explicit search_path; zero are executable by anon. Application roles cannot create objects in public or private.
- Ran a rollback-only functional check for the manager manufacturing-cost staging trigger. It staged the expected pending-review cost row inside the test transaction, then rolled back; a follow-up query confirmed zero test batches/rows remained.
- QA data integrity snapshot: zero posted unbalanced/empty journals; zero posted sales/purchase invoices without a posted journal; zero posted cash documents without a posted journal; zero negative stock balances; zero stock movements with invalid conversion factors or zero movement quantities.
- Current Supabase advisors report 25 uncovered foreign-key columns and 288 unused indexes. The uncovered keys include newly added fixed-asset, wallet, and unit-reference relationships. No indexes were removed or added solely to silence advisors; query plans and real workload must guide index changes. Leaked Password Protection remains disabled and requires an Auth dashboard/plan decision.
- UI smoke testing with real interactive browser actions, multi-user/multi-branch RLS acceptance, concurrency/failure-injection tests, and load tests remain open. CI success is not a substitute for these acceptance tests.

## Follow-up verification — 2026-12-08 (after disabling automatic Dev builds)

- Cloudflare Worker Builds configuration for `ms-factory-erp-dev` was deleted after owner approval. The Worker itself and its current version were left untouched. A subsequent API read returned `404 No build configuration associated with that script tag`; no rollback or manual deployment was performed. GitHub remains the development source of truth, but pushes to `development-next` no longer trigger this Cloudflare build integration.
- Latest CI run `48076002111` completed successfully: full application contract suite, dependency audit, TypeScript/Vite build, artifact upload, and Supabase Edge Function typecheck. Artifact upload is not a deployment.
- QA security recheck: zero public-schema functions are executable by `anon`; zero public `SECURITY DEFINER` functions are missing an explicit safe `search_path` or use `search_path=public`. Supabase security advisor reports zero critical findings; the only warning returned is `Leaked Password Protection Disabled`, which remains an Auth dashboard/plan decision and was not changed.
- Foreign-key advisor review returned 20 uncovered FK columns in the current public-schema query; the highest estimated row counts are `document_lines.unit_code` (325), `sales_invoices.warehouse_id` (136), `purchase_invoice_allocations.unit_code` (80), and `purchase_invoices.warehouse_id` (73). These small QA table estimates do not establish a production performance issue; no speculative indexes were added.
- No Production resources, Production data, or Worker deployments were modified in this follow-up.

## Cost-center RLS organization-scope correction — QA only (2026-12-08)

- A broader policy-expression audit found that the original `cost_centers_insert_branch` and `cost_centers_update_branch` checks compared `b.organization_id` with an unqualified `organization_id`. PostgreSQL resolved both sides to the inner `branches` row, making the organization comparison tautological and failing to bind the cost-center row to the branch organization.
- Applied QA migration `20261208140821_fix_cost_center_org_scope_rls`: both policies now explicitly compare `b.organization_id = cost_centers.organization_id`; branch permission checks are retained. The migration is committed on `development-next`.
- Verified the installed QA policy expressions contain the explicit outer-row reference and that existing QA cost centers have zero branch/organization mismatches.
- Added a regression contract to `scripts/check-operational-workflows.mjs`; CI run `48078025910` passed, including the full contract suite, dependency audit, TypeScript/Vite build, and Edge Function typecheck.
- A live authenticated negative-write test was not performed: QA currently has only one organization, one branch, and one active profile; that profile does not hold `accounting.journal.create`. No extra organization, branch, role, or cost-center data was created just to force the test.
