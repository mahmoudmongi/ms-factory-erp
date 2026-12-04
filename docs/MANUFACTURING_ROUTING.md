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

The custody ledger is a quantity/location subledger; it does **not** create `stock_movements` or separate inventory valuation/accounting postings for every provider-to-provider handoff. It currently tracks the parent subcontract job's product, but does not yet carry product-variant identity. The existing subcontract material dispatch/usage/return ledger remains the source for raw-material inventory. Each accepted final-output receipt batch creates its own finished-goods stock movement; rejected output is expensed separately. Do not describe this as complete variant-level inventory valuation or a full warehouse stock ledger.

## Validation results — configured Supabase test dataset

The owner explicitly approved using the existing project because its operational dataset is for testing. The following migrations were applied with Supabase's migration operation and their recorded versions were aligned with the source filenames on `main`:

- `20261204202536_subcontract_job_external_operations.sql`
- `20261204202540_subcontract_operation_custody_ledger.sql`
- `20261204202725_allow_outsourced_operation_cost_type.sql`
- `20261204203652_subcontract_partial_output_receipts.sql`
- `20261204204407_subcontract_output_variant_tracking.sql`
- `20261204205122_internal_production_variant_tracking.sql`
- `20261204203652_subcontract_partial_output_receipts.sql`

A disposable three-stage subcontract test was executed and then fully cleaned:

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

The test dataset initially had no chart-of-accounts rows and no open financial period. Temporary QA accounts 1310, 1320, 2210, 7300 and an open QA period were created solely to exercise the automatic journals and then removed. **Before using cost posting, run the existing «تهيئة دليل حسابات افتراضي» action in the Accounting screen (or configure the organization's own mapped accounts), then create an open financial period.** The default chart now includes 7300 (manufacturing waste). Inventory unit cost columns currently store four decimal places; partial subcontract receipts allocate planned cost across planned physical quantity, avoiding the previous accepted-only division that could create an avoidable valuation mismatch.


## Remaining accounting and inventory boundary

The custody ledger is a quantity/location subledger; it does **not** create `stock_movements` or separate inventory valuation/accounting postings for every provider-to-provider handoff. Subcontract jobs now carry a selected finished-product variant, material lines already carry their own variants, and the selected output variant is propagated through external-stage custody, partial receipts, and finished-goods stock movements. Internal production now also supports variant-specific BOMs and orders; material variants are copied into production requirements, and the selected output variant is propagated to the receipt and finished-goods stock movement. Sales/purchase document lines and the new return workflows preserve variant IDs; full end-to-end variant validation across order, invoice, delivery, and receipt screens remains separate work. Do not describe this as complete variant-level inventory valuation or a full warehouse stock ledger.

## Deployment control

The six migrations above are applied to the configured Supabase test dataset. They are not a declaration that the ERP is production-ready: complete the remaining inventory-location/valuation work, variant-level tracking, and the broader acceptance cycle before live business use. Do not use a production `BEGIN/ROLLBACK` as a DDL dry-run.
