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

## Important scope boundary

This stage workflow tracks quantities, contractor custody transactions, accepted/rejected returns, and service costs. It does not yet create separate warehouse stock movements for every transfer between one external provider and another. The primary subcontract job's material dispatch/usage/return ledger remains the inventory source for the subcontract job, while external-stage transactions provide the routing and cost subledger. A dedicated inter-provider custody ledger / stock-location model should be completed before claiming end-to-end inventory traceability between multiple outside providers.

## Deployment control

Migration `20261204200000_subcontract_job_external_operations.sql` is source-controlled on `main`. It has not been applied to the production Supabase project. Validate it in an isolated disposable database or Supabase branch before production, then apply only after CI passes and the owner explicitly approves the production migration.
