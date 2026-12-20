# Manager ↔ ERP Reconciliation — 2026-12-19

## Scope and evidence quality

Read-only reconciliation based on the user-provided Manager API export ZIP and:
- `Items Details.xlsx` — 71 stock items.
- `Sales-Details-New.xlsx` — 218 sales invoice lines.
- `Pur_ Item_Details.xlsx` — 203 purchase invoice lines.
- Manager API export — 28 production orders, 0 production-order-cost rows, 0 goods-receipt rows, 4 inventory-item-transaction rows, 71 inventory items.

The export does not contain production-order cost details or goods-receipt detail. The four inventory-item-transaction rows are opening journal entries and do not identify item quantities. Therefore quantities can be bridged from stock snapshots and purchase/sales lines, but production costs and actual physical receipt dates are not independently evidenced by this export.

The Manager export snapshot is dated 2026-12-06. Confirm current Manager data before any operational adjustment.

## Production orders

| ERP order | Manager production | ERP state/evidence | Decision |
|---|---|---|---|
| MGR-PO-25 | Tommy, 360, completed 2026-11-04 | ERP has completed 360-unit receipt and corresponding stock movement | Matched |
| MGR-PO-26 | Lacoste, 480; Manager export labels Complete | ERP In Progress; planned 480; 480 zipper + 600 fabric dispatched; accepted receipt 0; no receipt rows; freight 225 | Keep open. User explicitly confirmed it was not received. Do not receive it. |
| MGR-PO-27 | Armani, 320, completed 2026-11-18 | ERP planned 312; no materials dispatched, no receipt, no stock movement; ERP FIFO stock 0 | 320-unit gap and 8-unit plan discrepancy. Require source evidence; do not adjust. |
| MGR-PO-28 | Tommy, 360, completed 2026-11-18 | ERP planned 360; no materials dispatched, no receipt, no stock movement | 360-unit gap. Require source evidence; do not adjust. |

The earlier Tommy 360-unit order is MGR-PO-25 and is already received in ERP. The missing 360 units correspond to the later MGR-PO-28.

## Quantity bridges

Opening quantities below are implied from Manager's ending stock and purchase/sales lines because item-level opening transactions are not included in the export.

### Armani
- Manager production completed: 320.
- Purchases: 0; sales: 0; ending stock: 320.
- Implied opening stock: 0.
- ERP MGR-PO-27: planned 312, sent 0, received 0; current ERP stock 0.
- Difference: 320 units; ERP plan is 8 below Manager-reported output.

### Tommy
- Manager production: 360 (Nov 4) + 360 (Nov 18) = 720.
- Purchases: 120 + 84 = 204.
- Sales: 550.
- Ending stock: 374.
- Implied opening stock: 374 - 720 - 204 + 550 = 0.
- ERP contains MGR-PO-25 receipt 360, purchases 204, sales 550; current ERP stock 14.
- Difference: 374 - 14 = 360 units, matching MGR-PO-28.

### Lacoste
- MGR-PO-26's planned 480 is excluded from production output because the user confirmed no receipt.
- Manager purchases: 336; sales: 335; ending stock: 481.
- Implied opening stock: 481 - 336 + 335 = 480.
- ERP purchases 336 and sales 335 leave 1 unit; ERP FIFO stock is 1 unit at 430.
- The 480-unit difference is consistent with an opening-stock gap, not proof of MGR-PO-26 receipt. Do not receive MGR-PO-26 to force a balance.

## Manager item valuation comparison

| Product | Manager item snapshot | ERP FIFO snapshot | Quantity gap | Value gap |
|---|---:|---:|---:|---:|
| Armani | 320 units / EGP 20,390.00 | 0 / EGP 0.00 | 320 | EGP 20,390.00 |
| Tommy | 374 units / EGP 51,056.94 | 14 / EGP 7,210.00 | 360 | EGP 43,846.94 |
| Lacoste | 481 units / EGP 31,015.00 | 1 / EGP 430.00 | 480 | EGP 30,585.00 |
| **Total** | **EGP 102,461.94** | **EGP 7,640.00** | **1,160** | **EGP 94,821.94** |

Residual values imply EGP 63.71875 per opening Lacoste unit and EGP 121.796 per missing Tommy unit. These are arithmetic residuals, not verified production costs. Do not use them to post receipts or journals.

### Lacoste Manager API valuation inconsistency

- `Items Details.xlsx`: 481 units, average cost 64.48, total EGP 31,015.
- Manager API `inventory-items`: same 481 units, average cost about 363.96, total EGP 175,065.
- Difference: EGP 144,050 = 335 × EGP 430.
- Manager purchase invoice #111: 336 Lacoste units × EGP 430 = EGP 144,480.
- Manager sales invoice #138: 335 units; API `costOfSales` is 0.
- Across all 71 inventory items, Excel totals EGP 432,428.83 while API totals EGP 576,478.83; the entire EGP 144,050 difference is Lacoste.

The Excel value is consistent with one purchased unit remaining plus the implied 480 opening units. The API value appears to retain the cost of the 335 sold units. This is an export/valuation inconsistency requiring a dated stock valuation and COGS ledger. Do not treat API `totalCost` as authoritative.

## ERP inventory GL ↔ FIFO snapshot (read-only)

Latest Production query, posted journals only, filtered to the MSF organization:
- Account 1300 GL: EGP 197,339.37.
- Raw-material + accessory FIFO: EGP 197,410.02 (raw 151,118.52 + accessory 46,291.50).
- Difference (GL − FIFO): **−EGP 70.65**.
- Account 1320 GL: EGP 264,191.45.
- Finished-goods FIFO: EGP 231,309.66.
- Difference (GL − FIFO): **+EGP 32,881.79**.
- Total inventory GL: EGP 461,530.82; total FIFO: EGP 428,719.68; net difference: **+EGP 32,811.14**.

The Production project also contains a separate QA Audit Test Org. Do not aggregate account codes across organizations.

### Tommy historical cost variance
- ERP MGR-PO-25 receipt: 360 units at EGP 316.5962.
- Purchases: 84 at EGP 500 and 120 at EGP 515.
- Sales: 550 units were valued in stock movements at average EGP 386.1252.
- Remaining FIFO layer: 14 × EGP 515 = EGP 7,210; net movement valuation is EGP 5,405.76; difference EGP 1,804.24.
- This indicates a historical average-cost vs FIFO-layer valuation mismatch. Do not run the destructive FIFO rebuild without a verified backup/restore and before/after valuation reconciliation.

## Database environment status — refreshed 2026-12-19

- Approved Test: `ms-factory-erp-Test`, project `zscquwqjcjdzswbwzvsc`, migration history **352**.
- Production: `MS-Factory-ERP`, project `kgnucuzqiauufyiageez`, migration history **391**.
- Both projects were observed `ACTIVE_HEALTHY`, PostgreSQL 17.12.0.002.
- The earlier checkpoint in this investigation recorded Test at 318 migrations; subsequent controlled changes brought the live count to 352. Production remains 391.
- Production was queried read-only only. No Production migrations, writes, Auth changes, inventory/accounting adjustments, or deployments were performed.

## Required next steps

1. Keep MGR-PO-26 In Progress with accepted receipt 0; preserve its 480 zipper + 600 fabric dispatch and EGP 225 freight evidence.
2. Obtain original source documents proving Armani 320 and Tommy 360 receipts, actual dates, accepted/rejected/scrap quantities, and full material/outsourced costs.
3. Resolve MGR-PO-27 planned 312 vs Manager actual 320 without silently changing the ERP plan.
4. Obtain a dated Manager stock valuation and COGS journal for Lacoste invoice #138; resolve the EGP 144,050 API-vs-Excel difference.
5. Obtain item-level opening-stock proof and valuation for Lacoste 480.
6. Reconcile Tommy FIFO layers vs average-cost movements and all account 1300/1320 journal lines.
7. Only after source evidence, prepare an approved, reversible Production adjustment plan. This report does not authorize any Production adjustment.

**Hard safety rule:** No receipt, stock adjustment, journal, FIFO rebuild, or Production data change is authorized by this reconciliation.


## Additional Production stock-ledger observation — 2026-12-20

A read-only query found one historical `stock_movements` row linked to MGR-PO-26 with movement type `subcontract_receipt`, `quantity_in=0`, and `quantity_out=0` (unit cost EGP 62.2446). The subcontract job still has no row in `subcontract_job_receipts`; its ERP status remains In Progress and accepted receipt remains 0. The zero-quantity movement has no effect on stock quantity, but it is an orphan/placeholder ledger artifact requiring original Manager/ERP source review. It was not deleted or altered. This does not change the prior decision: do not receive MGR-PO-26 and do not create any stock or accounting adjustment without documentary evidence.
