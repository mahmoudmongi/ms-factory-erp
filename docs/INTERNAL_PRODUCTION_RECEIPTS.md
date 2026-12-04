# Partial Internal Production Receipts

Migration source: `supabase/migrations/20261204211853_partial_internal_production_receipts.sql`.

## Workflow

Internal production orders can now receive finished output in multiple batches after all issued material has been reconciled.

- Each receipt batch records received, accepted, and rejected quantities.
- The sum of accepted and rejected quantities must equal the batch received quantity.
- Cumulative received quantity cannot exceed the order's planned quantity.
- The order remains ready_to_receive while planned quantity remains. It becomes completed only when cumulative accepted + rejected quantity equals planned quantity.
- production_orders.produced_quantity stores cumulative accepted output; production_orders.rejected_quantity stores cumulative rejected output.
- Material usage and additional production costs are locked after the first receipt so the cost basis cannot change after inventory has been valued.

## Cost allocation and accounting

The total order cost is calculated from consumed and wasted materials at their issue cost, plus additional production cost entries converted to base currency.

The unit cost is fixed as:

  total production cost / planned output quantity

For each batch:

- Accepted quantity is received into finished-goods inventory at that unit cost. The stock-movement journal debits 1320 and credits WIP 1310.
- Rejected quantity is not added to inventory. Its proportional cost is expensed to 7300 Manufacturing Waste and credited to WIP 1310.
- This allocates the full production cost across accepted inventory and rejected output without capitalizing the full order cost on the first partial receipt.

Each production receipt has its own stock movement, inventory journal, and optional scrap journal. The stock movement now references the exact production_receipt_id, so a later batch cannot overwrite the journal link on an earlier receipt.

## Validation performed on the current test database

- Planned output: 10 units; consumed material cost: 50; fixed unit cost: 5.
- First batch: 4 received, 3 accepted, 1 rejected. Inventory received 3 units at 5 (15); scrap expense posted 5.
- Second batch: 6 received, 6 accepted, 0 rejected. Inventory received 6 units at 5 (30).
- Final order: 10 received, 9 accepted, 1 rejected; status completed.
- Both receipt batches retained their own stock movement and journal IDs. All four manufacturing journals (material issue, two accepted receipts, and scrap) balanced.
- An attempted receipt of 7 units when only 6 remained was rejected.
- A second variant-specific order was received in two batches; the same size/color variant ID was preserved in both receipt records and stock movements.
- QA production orders, BOMs, BOM lines, products, variants, material transactions, and stock movements were removed. The immutable audit trail remains. One posted QA receipt journal could not be deleted through the protected accounting ledger; a compensating reversal was posted, leaving the QA inventory/WIP accounts net zero. The four QA accounts were marked inactive and the QA financial period was closed.

## Current boundary

The workflow does not yet support cancelling or reducing a production order after one or more partial receipts. Such an action needs a dedicated WIP settlement/reversal workflow and must not be implemented as a direct status edit.
