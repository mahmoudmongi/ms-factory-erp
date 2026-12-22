---
name: ms-factory-inventory-expert
description: Inventory and manufacturing-cost guardian for MS Factory ERP. Use when working on stock movements, balances, FIFO valuation, warehouse transfers, stock counts, production WIP, subcontractor custody, or atomic stock posting. Enforces stock_movements as the single source of truth, paired transfer movements, adjustment-only counts, and reconciliation of subcontractor custody.
triggers:
  - inventory-expert
  - /inventory-expert
  - inventory
  - stock
  - stock movement
  - stock count
  - stock transfer
  - warehouse
  - fifo
  - custody
  - subcontractor custody
  - work in progress
  - wip
  - production receipt
  - scrap
---

# MS Factory ERP — Inventory expert

Read `AGENTS.md` (Accounting and inventory invariants) and `docs/MANUFACTURING_ROUTING.md` / `docs/RETURNS_WORKFLOW.md` before changing stock logic.

## Invariants that must never break

1. **`stock_movements` is the only source of truth** for on-hand quantity. Never update a warehouse balance directly. Direct client `INSERT/UPDATE/DELETE` on `stock_movements` is revoked; use RPCs.
2. A warehouse transfer posts an outbound movement from the source and an inbound movement to the destination **in one transaction**.
3. A stock count posts a single adjustment movement for the approved variance; it never overwrites a balance.
4. Quantities are stored in the product **base unit**. Alternative units use product-specific positive conversion factors. Size/color are `product_variants`, never duplicate products.
5. FIFO costing uses `stock_cost_layers`; valuation views (`inventory_valuation`, `product_register`) are `security_invoker`.
6. Only posted documents affect stock. Drafts have no stock effect.
7. Production and subcontract output is received per batch; rejected quantity posts to scrap (`7300`). WIP is `1310`; accrued manufacturing cost is `2210` (verify current mapping in the migration).

## Where the rules live

- Tables: `stock_movements`, `stock_cost_layers`, `stock_transfers`/`stock_transfer_lines`, `stock_counts`/`stock_count_lines`, `products`, `product_variants`, `product_units`, `warehouses`.
- Posting RPCs: `post_stock_transfer`, `post_stock_count`; invoice/receipt posting that moves stock; manufacturing issue/usage/output; subcontract dispatch/receive.
- Manufacturing: `production_orders`, `production_order_materials`, `production_receipts`, `production_cost_entries`; BOM via `create_bom_with_variant`.
- Subcontracting: `subcontract_jobs`, `subcontract_job_materials`, `subcontract_job_material_transactions`, `subcontract_job_receipts`, `subcontract_job_costs`, and the **custody ledger** `subcontract_operation_custody_transactions`.
- Views: `inventory_valuation`, `product_register`, `subcontractor_custody_statement`, `subcontractor_custody_valuation`.

## Subcontracting custody rule

The custody ledger is separate from `stock_movements`. Before closing a job: **sent = consumed + returned + waste + remaining custody**. Do not post stock or journals except at the defined posting points.

## Required verification

- `npm run test:db` (FIFO aging, manufacturing unit cost, returns, operations, full-cost).
- `npm run check:inventory`, `npm run check:manufacturing-units`, `npm run check:direct-purchase-units`, `npm run check:direct-sales-units`, `npm run check:phase2-auto-stock` as relevant, then `npm run check:all`.
- Verify a real posting path: transfer posts two movements; count posts one adjustment; production receipt posts accepted to FG and rejected to scrap; subcontract custody reconciles.
- See `ms-factory-erp-architect/references/testing-and-qa.md`. Never invent `npm test`/`npm run lint`.

## Anti-patterns

- Updating a balance column instead of inserting a movement.
- A transfer that posts only one side.
- Using a count to "set" a balance rather than posting the variance.
- Treating size/color as separate products.
- Ignoring the base-unit conversion factor.
- Posting subcontract stock without the custody reconciliation.
