# Manager ↔ ERP Reconciliation — 2026-12-19

## Scope and evidence

Read-only reconciliation using the user-provided Manager API export ZIP and three spreadsheets:
- Manager API export: 28 production orders, 0 production-order-cost rows, 0 goods-receipt rows, 4 inventory-item-transaction rows, 71 inventory items, 218 sales invoice lines, 203 purchase invoice lines.
- `Items Details.xlsx`: 71 stock items.
- `Sales-Details-New.xlsx`: 218 sales lines.
- `Pur_ Item_Details.xlsx`: 203 purchase lines.

The Manager export does **not** include production-order cost details or goods-receipt detail. The four inventory-item-transaction records are opening journal entries and do not identify inventory item quantities. Therefore production output quantities can be reconciled from the stock snapshot and sales/purchase lines, but production cost and actual receipt evidence remain incomplete.

## Production orders

| ERP order | Manager production | ERP current state | Reconciliation |
|---|---|---|---|
| MGR-PO-25 | Tommy, 360, completed on 2026-11-04 | Completed; 360 receipt and corresponding stock movement exist | Matched |
| MGR-PO-26 | Lacoste, 480; Manager export labels it Complete | ERP In Progress; planned 480; 480 zipper + 600 fabric sent; accepted receipt quantity 0; no receipt rows | Keep open. User-confirmed non-receipt agrees with ERP. The Manager status alone is not proof of physical receipt. |
| MGR-PO-27 | Armani, 320, completed on 2026-11-18 | ERP planned quantity 312; no material dispatch, no receipt, no stock movement; current ERP FIFO stock 0 | Manager output is missing from ERP; planned quantity differs by 8. Do not adjust until the 320 actual units and cost are supported. |
| MGR-PO-28 | Tommy, 360, completed on 2026-11-18 | ERP planned 360; no material dispatch, no receipt, no stock movement | Manager output is missing from ERP by exactly 360 units. |

The Tommy order from 2026-11-04 is already present in ERP as MGR-PO-25, with a 360-unit subcontract receipt. The missing 360 is the later MGR-PO-28, not the earlier Tommy order.

## Quantity bridges

These are quantity reconciliations from Manager item snapshot + sales/purchase lines. Opening quantities are *implied* where the Manager export lacks item-level opening transactions.

### Armani
- Manager production completed: 320.
- Manager purchases: 0; sales: 0; ending stock: 320.
- Implied opening stock: 0.
- ERP MGR-PO-27: planned 312, sent 0, received 0; ERP current stock 0.
- Difference: 320 units; ERP production plan is 8 units below Manager actual.

### Tommy
- Manager production: 360 (Nov 4) + 360 (Nov 18) = 720.
- Manager purchases: 120 + 84 = 204.
- Manager sales: 550.
- Manager ending stock: 374.
- Implied opening stock: 374 - 720 - 204 + 550 = 0.
- ERP contains MGR-PO-25 receipt 360, purchases 204, and sales 550; current ERP stock is 14.
- Difference: 374 - 14 = 360 units, exactly MGR-PO-28.

### Lacoste
- User-confirmed MGR-PO-26 is not received; exclude its planned 480 from production output.
- Manager purchases: 336; sales: 335; ending stock: 481.
- Implied opening stock: 481 - 336 + 335 = 480.
- ERP purchases 336 and sales 335 leave 1 unit; ERP FIFO stock is 1 unit at 430.
- The 480-unit difference is consistent with missing opening stock, not a receipt of MGR-PO-26. Do not receive MGR-PO-26 to force the balance.

## Manager item valuation comparison

| Product | Manager item snapshot | ERP FIFO snapshot | Quantity gap | Value gap |
|---|---:|---:|---:|---:|
| Armani | 320 units / EGP 20,390.00 | 0 / EGP 0.00 | 320 | EGP 20,390.00 |
| Tommy | 374 units / EGP 51,056.94 | 14 / EGP 7,210.00 | 360 | EGP 43,846.94 |
| Lacoste | 481 units / EGP 31,015.00 | 1 / EGP 430.00 | 480 | EGP 30,585.00 |
| **Total** | **EGP 102,461.94** | **EGP 7,640.00** | **1,160** | **EGP 94,821.94** |

The residual value gaps imply EGP 63.71875 per opening Lacoste unit and EGP 121.796 per missing Tommy unit, but these are arithmetic residuals, **not verified production costs**. Do not use them to post production receipts or journals.

### Manager API valuation inconsistency — Lacoste

- `Items Details.xlsx`: Lacoste 481 units, average cost 64.48, total cost EGP 31,015.
- Manager API `inventory-items` export: same 481 units, average cost about 363.96, total cost EGP 175,065.
- Difference: EGP 144,050 = 335 × EGP 430.
- Manager purchase invoice 111: 336 Lacoste units at EGP 430 (EGP 144,480).
- Manager sales invoice 138: 335 Lacoste units; its API `costOfSales` field is 0.
- The Excel item snapshot value is consistent with one purchased unit remaining plus the implied 480 opening units; the API item total appears to retain the cost of the 335 sold units. This is a Manager export/valuation inconsistency requiring confirmation against a dated stock valuation and COGS ledger. Do not treat the API `totalCost` as authoritative for Lacoste.

Across all 71 inventory items, the Excel snapshot totals EGP 432,428.83 while the API `inventory-items` export totals EGP 576,478.83; the entire EGP 144,050 difference is Lacoste.

## ERP inventory GL ↔ FIFO snapshot (read-only)

Latest Production query, posted journals only:
- Account 1300 GL: EGP 197,339.37.
- Raw-material + accessory FIFO: EGP 197,410.02 (raw 151,118.52 + accessory 46,291.50).
- Difference (GL − FIFO): **−EGP 70.65**.
- Account 1320 GL: EGP 264,191.45.
- Finished-goods FIFO: EGP 231,309.66.
- Difference (GL − FIFO): **+EGP 32,881.79**.
- Total inventory GL: EGP 461,530.82; total FIFO: EGP 428,719.68; net difference: **+EGP 32,811.14**.

Tommy historical movement detail:
- ERP MGR-PO-25 receipt: 360 units at EGP 316.5962.
- Purchases: 84 at EGP 500 and 120 at EGP 515.
- Sales: 550 units were valued in stock movements at an average EGP 386.1252.
- Remaining FIFO layer: 14 units at EGP 515 = EGP 7,210, while net movement valuation is EGP 5,405.76; difference EGP 1,804.24.
- This is evidence of a historical average-cost vs FIFO layer valuation mismatch. Do not run the destructive FIFO rebuild migration without a verified backup/restore and before/after valuation reconciliation.

## Migration and environment status

- QA and Test are the same Supabase project: `zscquwqjcjdzswbwzvsc`. Current migration history after controlled testing: 318.
- Production is separate: `kgnucuzqiauufyiageez`. Its migration history remains 391.
- 26 selected migrations have been applied to QA/Test only. Synthetic writes were executed in explicit transactions and rolled back; no synthetic operational rows remain.
- Production was queried read-only only; no migration, data write, Auth change, or deployment was performed.
- 69 of the original 90 repository migration filenames remain unmatched by name in the baseline reconciliation. Several are destructive/data-dependent, superseded, or may already be represented by differently named migrations. Do not bulk-apply them.

## Required next steps

1. Keep MGR-PO-26 In Progress with 0 accepted receipt; preserve its 480 zipper + 600 fabric dispatch and EGP 225 freight cost evidence.
2. Obtain source documents proving the 320 Armani and 360 Tommy finished-goods receipts, actual completion dates, rejected/scrap quantities, and full material/outsourced costs.
3. Resolve MGR-PO-27 planned 312 vs Manager actual 320; do not silently change the ERP plan.
4. Obtain a dated Manager item valuation and COGS journal for Lacoste invoice 138; resolve the EGP 144,050 API-vs-Excel difference.
5. Obtain item-level opening-stock evidence for Lacoste 480 and its valuation before any opening-balance adjustment.
6. Reconcile Tommy historical FIFO layers vs average-cost movements and all account 1300/1320 journal lines. No FIFO rebuild until backup/restore is proven.
7. Only after the above evidence, prepare an approved, reversible Production adjustment plan. No Production changes are authorized by this read-only reconciliation.


## Organization filter note
The Production project contains both MSF and a separate QA Audit Test Org. The GL figures above are filtered to the MSF organization (`23de778d-b852-42d5-9403-da2b56849425`) and posted journals only. Do not aggregate account codes 1300/1320 across organizations; doing so introduces the QA Audit Test Org's separate balances and distorts the MSF reconciliation.
