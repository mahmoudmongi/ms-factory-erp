# Manufacturing routing and outsourced operations

## Operating model

MS Factory supports two distinct manufacturing order origins:

- In-house production orders (`production_orders`).
- Subcontract manufacturing jobs (`subcontract_jobs`).

An external operation is a stage within its parent manufacturing order. It is not a separate finished-goods manufacturing order. Examples include embroidery, printing, washing, heat transfer, laser cutting, and specialist finishing.

The same external-operation ledger (`production_operations` and `production_operation_transactions`) can be attached to exactly one parent:
- `production_order_id` for an in-house order.
- `subcontract_job_id` for a subcontract manufacturing job.

## Stage lifecycle

1. Define a stage, its sequence, service provider, and planned quantity.
2. Dispatch a quantity to the service provider. Multiple dispatch batches are supported.
3. Record returned accepted and rejected quantities, service cost, currency, exchange rate, date, and notes. Multiple return batches are supported.
4. A stage is complete only after its planned quantity has been dispatched and all dispatched quantity has been reconciled as accepted or rejected.
5. A later stage cannot be dispatched until the previous external stage is complete; its cumulative dispatch cannot exceed the previous stage's accepted output.
6. Final subcontract output receipt is blocked while any external stage remains incomplete. Once stages are complete, output can be received in multiple batches until cumulative physical receipts equal the planned quantity.
7. Each batch records accepted and rejected output separately. Planned job cost is allocated across planned physical quantity: accepted quantity enters finished-goods inventory, while rejected quantity is charged to manufacturing waste account `7300`.
8. Each receipt batch links to its exact stock movement and inventory journal; rejected quantity also links to its own waste journal. Subcontract costs are locked after the first output receipt so earlier batches cannot be silently revalued.

## Security

- Stage creation and movements are performed through authenticated database RPCs.
- RPCs verify branch-scoped `subcontracting.manage` permission and validate contractor and warehouse organization/branch.
- The transaction table's read policy resolves the parent order and checks the corresponding production or subcontracting view/manage permission.
- Direct writes to the operation transaction ledger remain revoked from authenticated clients.

## Inter-provider custody ledger

Migration `20261204202540_subcontract_operation_custody_ledger.sql` adds an append-only `subcontract_operation_custody_transactions` ledger for external stages inside subcontract jobs. It depends on `20261204202536_subcontract_job_external_operations.sql` and is applied to the configured Supabase test dataset:

- The first external stage records custody moving from the primary subcontractor to the first-stage service provider.
- Every return records the source provider, destination warehouse, total returned quantity, accepted quantity, and rejected quantity.
- A later stage can only dispatch from a warehouse that contains accepted output returned by the immediately preceding stage. Dispatch is serialized by locking the parent subcontract job, and warehouse-specific available quantity is checked before recording the transfer.
- Each custody event is linked one-to-one to its existing `production_operation_transactions` event. Authenticated users receive read-only access under branch-scoped subcontracting RLS; writes occur only inside the protected RPCs.
- The UI shows the custody path (party/warehouse from → party/warehouse to) beside the operation history. The first stage no longer asks for a warehouse when the custody migration is available.

## Remaining accounting and inventory boundary

The custody ledger is a quantity/location subledger; it does **not** create `stock_movements` or separate inventory valuation/accounting postings for every provider-to-provider handoff. Each custody event carries the selected finished-product variant from its parent subcontract job, with a database trigger enforcing the match. The existing subcontract material dispatch/usage/return ledger remains the source for raw-material inventory. Each accepted final-output receipt batch creates its own finished-goods stock movement; rejected output is expensed separately. Do not describe this as complete variant-level inventory valuation or a full warehouse stock ledger.

## Validation results — configured Supabase test dataset

The owner explicitly approved using the existing project because its operational dataset is for testing. The following migrations were applied with Supabase's migration operation and their recorded versions were aligned with the source filenames on `main`:

- `20261204202536_subcontract_job_external_operations.sql`
- `20261204202540_subcontract_operation_custody_ledger.sql`
- `20261204202725_allow_outsourced_operation_cost_type.sql`
- `20261204203652_subcontract_partial_output_receipts.sql`
- `20261204204407_subcontract_output_variant_tracking.sql`
- `20261204205122_internal_production_variant_tracking.sql`
- `20261204210440_sales_purchase_returns.sql`
- `20261204211853_partial_internal_production_receipts.sql`
- `20261204213407_return_credit_cash_settlement.sql`

The configured Supabase test dataset currently has 88 applied migrations, including the HR foundation migration recorded as 20261204215938 (hr_foundation_and_workflows). A disposable three-stage subcontract test was executed and then fully cleaned:

- Stage 1: 10 units dispatched from the primary subcontractor; 8 accepted and 2 rejected returned to WIP.
- Stage 2: dispatched in two batches of 4; first return accepted 4, second return accepted 3 and rejected 1.
- Stage 3: 7 accepted units dispatched and returned to finished goods; service cost EGP 100.
- A later stage was blocked before the prior stage completed; a wrong warehouse was blocked with available quantity 0; final receipt was blocked while a later stage remained pending.
- Final subcontract receipt succeeded only after all stages completed: planned/received 10, accepted 7, rejected 3. The service cost was included in final unit cost (EGP 14.2857 per accepted unit), and the cost and stock journals were posted balanced.
- Authenticated clients have SELECT but no direct INSERT privilege on the custody ledger; anon has no SELECT. The branch-scoped SELECT policy is present.
- A failed service-cost write left no partial receipt/custody transaction. All QA jobs, stages, transaction rows, receipt, stock movement, journals, test parties/products, temporary chart accounts, temporary financial period, and QA audit entries were removed. Follow-up count checks returned zero.

An in-house variant test created an L/black finished-good variant and a black material variant, then created a matching variant-specific BOM and production order. Releasing the order copied the material variant into the production requirement (10 output units required 21 material units including 5% expected waste). Final receipt and stock movement both retained the output variant. All QA BOMs, orders, receipts, movements, variants, products, and audit rows were deleted and zero-count checks passed.

A variant traceability test created a finished-good variant (size M / blue) and a blue material variant. The variant-aware subcontract creation RPC accepted matching product/material variants and rejected cross-product variant IDs. The selected output variant was automatically carried into both custody events, the final receipt, and its stock movement; the material line retained its own variant. All variant QA rows and related transactions were removed and zero-count checks passed.

A separate partial-output test was executed and fully cleaned: a 10-unit subcontract job with EGP 100 cost was received in two batches (4 units: 3 accepted/1 rejected; 6 units: 4 accepted/2 rejected). Each batch retained its own stock movement and journal links; accepted inventory value totaled EGP 70, rejected-output manufacturing waste totaled EGP 30, and the original job cost journal totaled EGP 100. All five journals were posted and balanced. The job stayed ready after the first batch, completed after cumulative physical receipts reached 10, and an additional receipt was rejected. All QA receipts, movements, journals, costs, product/party/job, temporary accounts, period, and audit rows were deleted and zero-count checks passed.


A further regression pass was executed directly against the same configured test dataset using a separate, explicitly marked fixture (job `ZZ-TEST-JOB-001`, finished variant M/black). It verified two external stages with partial dispatch/return batches and variant propagation:

- Stage 1 dispatched 60 + 40 units directly from the primary subcontractor; returns were 50 accepted/10 rejected and 38 accepted/2 rejected. The stage completed at 88 accepted and 12 rejected.
- Stage 2 dispatched 50 + 38 units from the WIP warehouse; returns were 45 accepted/5 rejected and 38 accepted/0 rejected. The stage completed at 83 accepted and 5 rejected.
- Dispatch from a different warehouse was rejected because its available accepted quantity was zero. A final receipt while a later stage was pending was rejected. A 51-unit final receipt against 50 units remaining was also rejected.
- Final output was received in two 50-unit batches: 45 accepted/5 rejected, then 38 accepted/12 rejected. The job completed at 100 received, 83 accepted, and 17 rejected. Unit cost was EGP 4.3000; four outsourced-operation cost journals and four final-output inventory/waste journals were posted and each journal balanced.
- The first cost-posting attempt correctly rolled back atomically when the test chart lacked active 1310 WIP and 2210 subcontractor-payable accounts. For the successful rerun, the pre-existing QA 1310/1320/7300 accounts were temporarily activated and a QA-only 2210 account was added; those changes were fully restored/removed after the test.
- All fixture parties, products, variant, job, stages, transactions, custody rows, costs, receipts, stock movements, journals, and related audit rows were removed. Verification queries returned zero test rows; the pre-existing account states were restored. No migration was applied during this regression pass.

The current test dataset contains archived QA entries for 1310 (WIP), 1320 (finished goods), and 7300 (manufacturing waste); 2210 (subcontractor payable) was not present. The regression pass temporarily enabled the three existing QA entries and added a QA-only 2210 account, then restored the three archived entries and deleted 2210. An existing open QA financial period was used and was not changed. **Before business use, run the existing «تهيئة دليل حسابات افتراضي» action in the Accounting screen (or configure the organization's mapped accounts) and ensure exactly one open financial period covers posting dates.** Inventory unit cost columns currently store four decimal places; partial subcontract receipts allocate planned cost across planned physical quantity. Temporary QA accounts 1310, 1320, 2210, 7300 and an open QA period were created solely to exercise the automatic journals and then removed. **Before using cost posting, run the existing «تهيئة دليل حسابات افتراضي» action in the Accounting screen (or configure the organization's own mapped accounts), then create an open financial period.** The default chart now includes 7300 (manufacturing waste). Inventory unit cost columns currently store four decimal places; partial subcontract receipts allocate planned cost across planned physical quantity, avoiding the previous accepted-only division that could create an avoidable valuation mismatch.


## Remaining accounting and inventory boundary

The custody ledger is a quantity/location subledger; it does **not** create `stock_movements` or separate inventory valuation/accounting postings for every provider-to-provider handoff. Subcontract jobs now carry a selected finished-product variant, material lines already carry their own variants, and the selected output variant is propagated through external-stage custody, partial receipts, and finished-goods stock movements. Internal production now also supports variant-specific BOMs and orders; material variants are copied into production requirements, and the selected output variant is propagated to the receipt and finished-goods stock movement. Sales/purchase document lines and the new return workflows preserve variant IDs; full end-to-end variant validation across order, invoice, delivery, and receipt screens remains separate work. Do not describe this as complete variant-level inventory valuation or a full warehouse stock ledger.

## Deployment control

The nine manufacturing/returns migrations above, plus the HR foundation migration, are applied to the configured Supabase test dataset. They are not a declaration that the ERP is production-ready: complete the remaining inventory-location/valuation work, variant-level tracking, and the broader acceptance cycle before live business use. Do not use a production `BEGIN/ROLLBACK` as a DDL dry-run.


## Direct sales and purchase invoice workflows

Both invoice screens now support two independent entry paths:

- **Direct invoice (default):** the user enters the customer/supplier, warehouse, items, quantities, prices, and currency directly on the invoice. The database workflow atomically creates and posts the underlying sales/purchase order and delivery/receipt, updates stock, posts the invoice, and creates the balanced journal. The user does not have to create a separate order or delivery/receipt first.
- **Use an existing delivery/receipt:** the previous allocation-based workflow remains available when an order and posted delivery/receipt already exist.

The New Invoice button remains available even when no delivery or receipt exists, and opening a new invoice resets the form to the direct path.

A direct-flow acceptance test was executed on the configured test dataset after default account setup:

- Direct purchase invoice created a purchase order and goods receipt automatically, received 10 units into the purchased-goods warehouse, posted the supplier invoice, and produced a balanced EGP 1,000 journal.
- Direct sales invoice then created its sales order and delivery automatically, delivered 5 units from the same stock, posted the customer invoice, and produced a balanced EGP 1,250 journal (EGP 750 receivable/revenue plus EGP 500 cost of sales/inventory relief).
- The stock ledger showed 10 units received and 5 units issued. Both invoices and their generated orders, receipts/delivery, movements, journals, audit entries, and test product were deleted after verification; zero-count checks passed.

The Accounting screen's default-chart setup now repairs account names, type, normal balance, parent, posting flag, and active status for existing default leaves instead of silently ignoring archived or misnamed accounts. The default chart includes 1250 Employee Advances Receivable, 1300 Raw Materials, 1310 WIP, 1320 Finished Goods, 1330 Purchased Goods, 2210 Subcontractor Payables, 2220 Payroll Payable, 2230 Payroll Deductions Payable, 6110 Salaries and Wages Expense, and 7300 Manufacturing Waste. These workflow accounts are active and postable in the configured test dataset.

## HR foundation validation and remaining work

Migration 20261204215938_hr_foundation_and_workflows.sql is aligned with database version 20261204215938. The 10 HR tables, 30 branch-scoped RLS policies, and five workflow RPCs were verified. The database currently has 92 applied migrations, including the return settlement guard, cash-draft revalidation, return-report read scope, and merged return read policies. Migration 20261204221553_hr_rpc_security_wrappers.sql moved the five SECURITY DEFINER implementations into the private schema and replaced the public RPCs with SECURITY INVOKER wrappers. The HR RPCs were retested successfully, and the authenticated SECURITY DEFINER linter warnings disappeared.

A disposable HR workflow test passed:
- Employee creation and profile edits.
- Leave request approval through hr_review_leave.
- EGP 1,000 employee advance and EGP 400 repayment; the remaining EGP 600 balance stayed open.
- December payroll draft calculation and approval: EGP 30,000 base + 200 overtime + 100 bonus - 300 deductions - 500 advance deduction = EGP 29,500 net.
- All test employee, leave, advance, repayment, and payroll business rows were deleted; zero-count checks passed. The corresponding immutable audit events were retained.

The HR screen now supports editing existing employee records as well as creating them. The following are still incomplete and must not be described as production-ready: payroll journal posting and actual cash/bank disbursement, payroll multi-currency conversion, and automated attendance/absence/overtime calculation from shift rules. These require their own accounting design and acceptance tests.

## Current acceptance gaps

- Complete payroll journal posting, actual cash/bank disbursement, multi-currency payroll conversion, and automated attendance/absence/overtime calculations.
- Complete a single integrated acceptance run from purchase through production/subcontracting, direct invoice, collection/payment, returns, and financial statements using the same linked transaction chain.
- Validate all financial reports against a broader set of posted transactions; AR/AP aging now includes posted returns and return cash settlements.
- Complete multi-branch permission isolation, backup/restore drills, and authenticated browser end-to-end testing.

The direct invoice workflows default to the one-step mode. The sales invoice automatically creates its linked sales order and delivery, while the purchase invoice automatically creates its purchase order and receipt, all in one transaction; the user does not need to open separate order or delivery/receipt screens. The existing order-first workflow remains available when desired. These workflows are verified at the database level. Purchase/sales returns, paid-credit refund controls, and both manufacturing material cycles are also tested on the configured QA database. The remaining items above are open acceptance work, not claims of completed functionality.


## Build and deployment verification

The latest application-code commit on main is 18e9a26d9295bd85956059d142281027f7cc374f. GitHub Actions CI run 693 passed both the frontend typecheck/build and Supabase Edge Function typecheck. The configured Cloudflare Worker ms-factory-erp is deployed at version 148 with 100% traffic. The application URL is https://ms-factory-erp.msfsys.workers.dev; a full authenticated browser login and multi-branch end-to-end session has not yet been verified, so that remains an acceptance gap.


## Manufacturing material-cost acceptance tests

Both manufacturing paths were tested against the configured default chart with real purchase-receipt stock, material issue, consumption, return, waste, partial output, and accounting journals.

**Subcontracting material cycle**
- Purchased 100 units of a raw material at EGP 10 each through the direct purchase invoice path.
- A subcontract job planned 10 finished units and 50 material units. Dispatch from the wrong warehouse was rejected; dispatch from the warehouse holding the stock succeeded.
- Reconciled 50 issued units as 35 consumed, 10 returned, and 5 material waste. The job reached ready-to-receive only after the full dispatch balance reconciled.
- Received 10 finished units: 9 accepted and 1 rejected. Total material cost was EGP 400 and finished unit cost EGP 40.
- Four balanced manufacturing journals moved EGP 500 from raw inventory to WIP, returned EGP 100 from WIP to raw inventory, capitalized EGP 360 to finished goods, and expensed EGP 40 rejected output to manufacturing waste. All three stock movements had their journal IDs linked; WIP cleared to zero.

**Internal production material cycle**
- Used the same 100-unit raw-material purchase pattern, a 10-unit BOM, and a 10-unit production order requiring 50 material units.
- Issued 50 units, reconciled 35 consumed, 10 returned, and 5 waste, then received 10 output units: 9 accepted and 1 rejected.
- Unit cost was EGP 40. The issue, return, accepted output, and rejected output each produced a balanced linked journal for EGP 500, EGP 100, EGP 360, and EGP 40 respectively. Production completed with 9 accepted and 1 rejected.
- Both paths locked material usage after output receipt. Attempts to change the reconciled material quantities after receipt were rejected.

All manufacturing test products, purchase documents, BOM, production/subcontract jobs, receipts, stock movements, and journals were deleted after verification. Zero-count checks passed. Audit events are retained as audit history where generated by the HR deletion triggers; they are not operational master or transaction records.

## Returns and settlement acceptance tests

- Posted a customer return for 2 accepted units from a 5-unit sales invoice. The EGP 300 credit note journal balanced at EGP 500 including the EGP 200 inventory/COGS reversal.
- Posted a supplier return for 2 units from a 10-unit purchase invoice. The EGP 200 supplier credit journal balanced and stock was reduced by 2 units.
- Posted the matching EGP 300 customer cash refund and EGP 200 supplier cash refund. Both cash documents were approved and posted, and each settlement journal balanced.
- Negative tests rejected a sales return above the remaining invoiced allocation, a supplier return exceeding available stock, and a cash refund above the remaining return credit.
- A second acceptance run verified paid-credit controls: when the original sales/purchase invoices were fully paid, the EGP 300 customer refund and EGP 200 supplier refund were allowed and the AR/AP control balances returned to zero. When invoices were unpaid, those refunds were rejected; the invoice settlement workflow then accepted only the remaining EGP 450 customer balance and EGP 800 supplier balance, and rejected attempts to collect/pay the original gross totals.
- All 14 journals in that run were balanced. Cash-draft creation and approval both revalidate return-adjusted invoice balances. AR/AP aging reports now subtract posted returns and add posted return cash settlements.
- Return, settlement, invoice, and stock fixtures were removed after the test; no ZZ-TEST business documents, returns, cash documents, products, movements, or journals remained.


The current Supabase warning set contains only the leaked-password-protection warning. It remains disabled pending an explicit plan/cost decision; no paid security feature was enabled.
