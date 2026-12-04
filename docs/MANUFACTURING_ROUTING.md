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
6. Final subcontract output receipt is blocked while any external stage remains incomplete.
7. The external service cost is recorded in `subcontract_job_costs`; the existing final subcontract receipt cost calculation includes those costs in finished-good unit cost.

## Security

- Stage creation and movements are performed through authenticated database RPCs.
- RPCs verify branch-scoped `subcontracting.manage` permission and validate contractor and warehouse organization/branch.
- The transaction table's read policy resolves the parent order and checks the corresponding production or subcontracting view/manage permission.
- Direct writes to the operation transaction ledger remain revoked from authenticated clients.

## Inter-provider custody ledger

The source migration `20261204210000_subcontract_operation_custody_ledger.sql` adds an append-only `subcontract_operation_custody_transactions` ledger for external stages inside subcontract jobs:

- The first external stage records custody moving from the primary subcontractor to the first-stage service provider.
- Every return records the source provider, destination warehouse, total returned quantity, accepted quantity, and rejected quantity.
- A later stage can only dispatch from a warehouse that contains accepted output returned by the immediately preceding stage. Dispatch is serialized by locking the parent subcontract job, and warehouse-specific available quantity is checked before recording the transfer.
- Each custody event is linked one-to-one to its existing `production_operation_transactions` event. Authenticated users receive read-only access under branch-scoped subcontracting RLS; writes occur only inside the protected RPCs.
- The UI shows the custody path (party/warehouse from → party/warehouse to) beside the operation history. The first stage no longer asks for a warehouse when the custody migration is available.

## Remaining accounting and inventory boundary

The custody ledger is a quantity/location subledger; it does **not** create `stock_movements` or separate inventory valuation/accounting postings for every provider-to-provider handoff. It currently tracks the parent subcontract job's product, but does not yet carry product-variant identity. The existing subcontract material dispatch/usage/return ledger remains the source for raw-material inventory and the existing final receipt remains the finished-goods posting. Do not describe this as complete variant-level inventory valuation or a full warehouse stock ledger.

## Deployment and validation control

Migrations `20261204200000_subcontract_job_external_operations.sql` and `20261204210000_subcontract_operation_custody_ledger.sql` are source-controlled on `main`; neither has been applied to the production Supabase project. The custody migration depends on the external-operation parent migration. Both must be validated in an isolated disposable database, including sequential stages, partial dispatch/return batches, rejected quantities, wrong-warehouse rejection, insufficient available custody, RLS, and transaction atomicity. Do not use a production `BEGIN/ROLLBACK` as a dry-run. Apply to production only after isolated validation, CI passes, and the owner explicitly approves the production migration.
