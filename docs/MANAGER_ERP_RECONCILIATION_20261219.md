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

A read-only query found one historical `stock_movements` row linked to MGR-PO-26 with movement type `subcontract_receipt`, `quantity_in=0`, and `quantity_out=0` (unit cost EGP 62.2446). The subcontract job still has no row in `subcontract_job_receipts`; its ERP status remains In Progress and accepted receipt remains 0. The zero-quantity movement has no effect on stock quantity, but it is linked to the original posted receipt journal and its posted reversal; it is a historical reversed-receipt artifact, not an orphan or a current receipt. It was not deleted or altered. This does not change the prior decision: do not receive MGR-PO-26 and do not create any stock or accounting adjustment without documentary evidence.


## Source-backed finished-goods reconciliation — Manager export 2026-12-06

The user-provided source files were examined:
- `Manager-API2-Exports.zip` (API export stamped 2026-12-06 19:21:47).
- `Items Details.xlsx`.
- `Pur_ Item_Details.xlsx`.
- `Sales-Details-New.xlsx`.

The Manager API export contains the three production orders below with status `Complete`, but its `goods-receipts`, `goods-receipt-lines`, and `production-order-costs` exports contain **zero records**. Thus it proves the Manager order status and quantity, but does not provide a receipt/acceptance breakdown or production cost allocation.

### Finished-goods roll-forward (quantities)

| Item | Manager purchase lines | Manager production orders | Manager sales lines | Manager closing qty (Items Details) | ERP posted purchase | ERP posted sales | ERP prior subcontract receipt | ERP current qty | Manager-snapshot delta (not a receipt instruction) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Lacoste jacket | 336 | 480 (2026-11-18, Complete) | 335 | 481 | 336 | 335 | 0 (a zero-qty receipt movement only) | 1 | **480** |
| Armani jacket | 0 | 320 (2026-11-18, Complete) | 0 | 320 | 0 | 0 | 0 | 0 | **320** |
| Tommy jacket | 204 (84 + 120) | 720 (360 on 2026-11-04 + 360 on 2026-11-18, both Complete) | 550 | 374 | 204 | 550 | 360 (2026-11-04) | 14 | **360** |

These arithmetic roll-forwards reconcile exactly:
- Lacoste: 336 purchase + 480 completed Manager production − 335 sales = 481 closing; ERP currently reflects 336 − 335 = 1.
- Armani: 320 completed Manager production = 320 closing; ERP has no stock movement for this finished item.
- Tommy: 204 purchases + 360 earlier production + 360 later Manager production − 550 sales = 374 closing; ERP reflects 204 + 360 − 550 = 14.

ERP posted invoice documents were independently queried and match the source spreadsheets: Lacoste purchase invoice 111 (336) and sales invoice 138 (335); Tommy purchase invoices 97 (84) and 107 (120), and sales invoices 120, 121, 122, 125, 126, 127, 128, 129, 136, 137 totaling 550.

### ERP job state and valuation delta

| ERP job | Item | ERP planned qty | ERP status / accepted receipt | Manager completed qty | Manager closing qty | ERP closing qty | Manager inventory value | ERP inventory value | Value gap |
|---|---|---:|---|---:|---:|---:|---:|---:|---:|
| MGR-PO-26 | Lacoste | 480 | In Progress / 0 accepted / 0 receipt rows | 480 | 481 | 1 | EGP 31,015.00 | EGP 430.00 | **EGP 30,585.00** |
| MGR-PO-27 | Armani | 312 | In Progress / 0 accepted / 0 receipt rows | 320 | 320 | 0 | EGP 20,390.00 | EGP 0.00 | **EGP 20,390.00** |
| MGR-PO-28 | Tommy | 360 | In Progress / 0 accepted / 0 receipt rows | 360 | 374 | 14 | EGP 51,056.94 | EGP 7,210.00 | **EGP 43,846.94** |

Aggregate quantity gap: **1,160 units**. Aggregate value gap from the two snapshots: **EGP 94,821.94**.

### Important exceptions / decision required

1. **MGR-PO-27 quantity conflict:** Manager says 320 completed; ERP planned quantity is 312. Do not silently increase the ERP planned quantity or receive 320 until the 8-unit difference is supported.
2. Manager API export has no goods receipt, receipt lines, or production-order cost records. The completion status and item snapshot support the missing quantity roll-forward, but do not establish accepted/rejected quantities, receipt date, scrap, or exact unit cost.
3. ERP MGR-PO-26 has an EGP 225 subcontract-job cost and one zero-quantity `subcontract_receipt` stock-movement row; there is no `subcontract_job_receipts` row. Preserve this as historical evidence.
4. Manager unit-cost snapshots imply the values above, but the missing production-cost breakdown is not sufficient to post WIP/finished-goods journals or rebuild FIFO.
5. The 1,160-unit difference is a source-backed snapshot delta, not authorization or proof of missing receipts. MGR-PO-26's 480-unit receipt was explicitly reversed on 2026-12-15 because the goods were never received; the 2026-12-06 Manager snapshot predates that correction and is stale for this job. MGR-PO-27/28 have no ERP receipt, material movement, cost, or journal records, so their physical acceptance remains unverified. Do not post any receipt without signed production/quality records and explicit accounting approval.

**No production receipt, stock movement, journal, FIFO rebuild, or inventory adjustment was created.** The above is a source-backed reconciliation, not authorization to post the differences.


## Final Production journal-chain verification — 2026-12-20

A targeted read-only recheck of the MGR-PO-26 source chain changes the interpretation of the previously observed zero-quantity receipt movement:

- The zero-quantity `subcontract_receipt` stock-movement row points to original posted journal `MF-D073B12D405147` (debit finished goods 1320 / credit WIP 1310, EGP 29,877.408).
- That original journal has a posted reversal, `MF-62C2AC2137E74F`; its `reversal_of` points to the original journal. Its description explicitly records that the goods were never received and the 480-unit receipt was reversed to zero on 2026-12-15.
- The reversal debits WIP 1310 and credits finished goods 1320 by the same EGP 29,877.408. The original and reversal therefore net to zero in both accounts. The zero-quantity movement remains a historical row only; it is not a receipt and has no stock-quantity effect. There is still no `subcontract_job_receipts` row.
- The two MGR-PO-26 material-issue journals `MF-B674D869506940` (EGP 25,200.000) and `MF-48B54CA7226D41` (EGP 4,677.408) debit WIP. The posted freight cost `MF-A955475FAE7E43` adds EGP 225.000 to WIP. Net WIP for this chain is EGP 30,102.408, matching the Production WIP account balance. Do not create another receipt or reversal.

### Manager API valuation exception and GL/FIFO bridge

- Manager API Lacoste `totalCost` is EGP 175,065.00, while the uploaded `Items Details.xlsx` closing snapshot is EGP 31,015.00. The EGP 144,050.00 difference equals exactly 335 sold units × EGP 430.00. Manager Sales Invoice 138 reports `costOfSales = 0`; this strongly indicates that the API item summary retains the sold units' cost. Use the Excel closing snapshot for the quantity/value roll-forward, not the inflated API totalCost.
- Production GL account 1300 is EGP 197,339.3668 versus raw-material/accessory FIFO EGP 197,410.0184 (difference -EGP 70.6516).
- Production GL account 1320 is EGP 264,191.4467 versus finished-goods FIFO EGP 231,309.6649 (difference +EGP 32,881.7818).
- WIP account 1310 is EGP 30,102.4080, matching the MGR-PO-26 material issues plus freight described above. The original receipt/reversal pair nets to zero and does not explain the finished-goods GL/FIFO difference.
- Total GL 1300 + 1320 is EGP 461,530.8135 versus total raw/accessory/finished-goods FIFO EGP 428,719.6833 (difference +EGP 32,811.1302). Tommy's net stock-movement valuation is EGP 5,405.7554 versus FIFO EGP 7,210.00 (difference EGP 1,804.2446). These residuals require source-document/accounting review; no FIFO rebuild or GL adjustment is authorized.

**No Production stock, receipt, journal, balance, or FIFO data was changed during this verification.**


### Corrected interpretation after the 2026-12-15 reversal

The Manager API export and Items Details snapshot are dated 2026-12-06. They predate the posted Production reversal dated 2026-12-15. Therefore the 480-unit Lacoste delta for MGR-PO-26 is **not** a missing ERP receipt: the ERP contains a posted receipt journal followed by a posted reversal whose description explicitly says the goods were never received. The correct ERP state is 0 accepted receipts and WIP remaining, not finished-goods stock. The Manager snapshot must be treated as stale/overstated for MGR-PO-26 until Manager is corrected or a later source snapshot proves otherwise.

For MGR-PO-27 and MGR-PO-28, ERP currently shows In Progress, zero accepted quantity, zero receipt rows, zero stock movements, zero job costs and zero related journals. Manager marks the production orders Complete and reports 320/360 units, but no signed receiving/quality evidence is present in the export. These two differences remain unverified; do not post.

### Verified MGR-PO-26 accounting chain

- Original receipt journal: `MF-D073B12D405147`, posted 2026-11-18, Dr 1320 finished goods EGP 29,877.408 / Cr 1310 WIP EGP 29,877.408.
- Posted reversal: `MF-62C2AC2137E74F`, dated 2026-12-15, linked by `reversal_of`, Dr 1310 WIP / Cr 1320 finished goods EGP 29,877.408. The description explicitly states goods were never received and the 480-unit receipt was reversed to zero.
- The zero-quantity `stock_movements` row points to the original receipt journal; it remains historical only and is not a current receipt.
- Material issue journals: `MF-B674D869506940` EGP 25,200.000 and `MF-48B54CA7226D41` EGP 4,677.408, both posted 2026-12-11.
- Freight journal: `MF-A955475FAE7E43` EGP 225.000, posted 2026-11-25.
- Net Production WIP account 1310 balance for the production organization/branch is EGP 30,102.408, exactly 25,200 + 4,677.408 + 225.000. The receipt/reversal pair nets to zero. No additional receipt/reversal is warranted.

### Main Production branch GL ↔ FIFO bridge (read-only)

All amounts below are scoped to Production organization `23de778d-b852-42d5-9403-da2b56849425`, branch `614f90b7-0da2-4d21-9e5d-d795d775a9d8`. Do not sum the separate legacy branch `22222222-2222-4222-8222-222222222222` into these figures.

| Account | Posted GL balance | FIFO valuation | Difference (GL − FIFO) |
|---|---:|---:|---:|
| 1300 Raw materials/accessories | EGP 197,339.3668 | EGP 197,410.0184 | **−EGP 70.6516** |
| 1310 WIP | EGP 30,102.4080 | Not a stock-cost-layer total | Matches MGR-PO-26 issue + freight chain |
| 1320 Finished goods | EGP 264,191.4467 | EGP 231,309.6649 | **+EGP 32,881.7818** |
| 1300 + 1320 | EGP 461,530.8135 | EGP 428,719.6833 | **+EGP 32,811.1302** |

Tommy finished-goods stock movements net to 14 units and EGP 5,405.7554 movement value, while its remaining FIFO layer is EGP 7,210.00; difference EGP 1,804.2446. This requires accounting/source review; no FIFO rebuild or GL adjustment was performed.

### Manager Lacoste API valuation caveat

The Manager API export reports Lacoste `qtyOnHand=481`, `averageCost=363.96`, `totalCost=175,065`. The Excel closing snapshot reports EGP 31,015. The EGP 144,050 difference is exactly 335 × EGP 430, matching Manager Sales Invoice 138 (335 units) whose API `costOfSales=0`. The API `totalCost` therefore appears to retain the sold units' cost and should not be used as the closing inventory value. The 2026-12-06 quantity/value snapshot also predates the 2026-12-15 reversal, so it is stale for MGR-PO-26.


### Account 1320 journals without stock-movement links

A Production read-only query identified 15 posted Main-branch journals that affect finished-goods account 1320 but have no matching `stock_movements.journal_id`; their aggregate net effect on account 1320 is a credit of EGP 66,751.7227. Examples include:
- `FIFO-RESTATE-2026`: debit EGP 50,071.2500.
- `FIFO-CUT-PHANTOM`: debit EGP 3,364.9500.
- `MF-62C2AC2137E74F`: MGR-PO-26 receipt reversal, credit EGP 29,877.4080.
- `MF-D038B39AE12D48`: Lacoste invoice-138 COGS correction, credit EGP 72,469.4465.
- `ADJREC09`: credit EGP 16,922.6749.

These are GL-only correction/reclassification entries, not physical stock movements. Their supporting approval and source-document chain must be reviewed individually. The net credit does not by itself reconcile the remaining positive account-1320 GL/FIFO difference of EGP 32,881.7818. Do not recreate stock movements, rebuild FIFO or reverse these journals without documentary authorization.


### Product-level stock-movement value vs FIFO-layer diagnostic — read-only

For the main Production organization/branch, all 76 product/warehouse combinations have matching net quantity between stock movements and FIFO layers (0 quantity mismatches). However, 12 combinations have a value difference greater than EGP 0.01; aggregate FIFO-layer value minus movement-derived value is **EGP 4,313.981513**.

| Product | Warehouse | Net qty | Movement-derived value | Remaining FIFO-layer value | FIFO − movement |
|---|---|---:|---:|---:|---:|
| جاكت بامب وتر بروف | Finished goods | 0 | −3,412.5000 | 0 | +3,412.5000 |
| تيشيرت صيفي | Finished goods | 1 | 2,641.6093 | 180.0000 | −2,461.6093 |
| جاكت وتر بروف Tommy | Finished goods | 14 | 5,405.7554 | 7,210.0000 | +1,804.2446 |
| قماش وتربروف | Raw materials | 937 | 39,354.0000 | 40,948.5000 | +1,594.5000 |
| ديربي جاكت | Raw materials | 155.88 | 33,528.6633 | 32,490.0201 | −1,038.6432 |
| سوستة | Raw materials | 210 | 2,046.3468 | 2,720.0000 | +673.6532 |
| بطانة سادة | Raw materials | 907 | 24,715.7500 | 24,935.5000 | +219.7500 |
| بطانة كابوتنيه | Raw materials | 398 | 18,407.5000 | 18,586.0000 | +178.5000 |
| جاكت وتر بروف | Finished goods | 0 | 73.1122 | 0 | −73.1122 |
| جاكت بيسبول وتر بروف | Finished goods | 0 | −25.5585 | 0 | +25.5585 |
| قميص اكسفورد مستورد | Finished goods | 48 | 11,163.3296 | 11,142.1920 | −21.1376 |
| قماش بسكوتة قطن تيشيرت | Raw materials | 0 | 0.2284 | 0 | −0.2284 |

Tommy detail: inbound layers were 84 @ EGP 500 (PI-JV-97), 360 @ EGP 316.5962 (MGR-PO-25 receipt), and 120 @ EGP 515 (PI-JV-107), total 564 units / EGP 217,774.632. The 550 sales units were posted on 2026-12-11 with historical movement dates 2026-10-28 through 2026-11-28, all at EGP 386.1252/386.1253 (the blended average of all 564 inbound units). The remaining FIFO layer is 14 units from PI-JV-107 at EGP 515 = EGP 7,210, while movement-derived residual is EGP 5,405.7554. Difference: EGP 1,804.2446.

The Tommy sales movements were created on 2026-12-11, before the FIFO cutover migrations dated 2026-12-13. Their blended EGP 386.1252/386.1253 unit costs are consistent with the pre-cutover weighted-average costing described in the FIFO migration header. The FIFO layer rebuild then reconstructed the remaining 14 units from PI-JV-107 at EGP 515. Test and Production currently have identical hashes for `private.fifo_unit_cost` and `private.post_sales_invoice_impl`; the current FIFO code path is aligned. Thus this movement-vs-layer difference is a historical cost-method transition, not evidence of a current code divergence. The current FIFO helper has no as-of date argument, so future backdated postings that exceed stock available on their document date still need a policy/chronological-replay review. Do not reprice historical movements or rebuild layers without accounting approval.


## تحديث حي للإنتاج — 2026-12-21: تفصيل رصيد WIP وفواتير الأوامر المكتملة

هذه قراءة فقط من Production؛ لا قيود أو تسويات أو حركات مخزون أُنشئت أو عُدلت.

### أرصدة GL مقابل FIFO الحالية

| الحساب | GL posted | قيمة FIFO | الفرق (GL − FIFO) |
|---|---:|---:|---:|
| 1300 خامات | 197,339.37 | 197,410.02 | -70.65 |
| 1320 تام | 264,191.45 | 231,309.66 | +32,881.79 |
| 1310 تحت التشغيل | 33,326.41 | — | — |

القيم 1300 و1320 ما زالت تحمل نفس فروق المراجعة السابقة. أما 1310 فقد تم تفكيكه حسب رقم أمر التشغيل، واتضح أن 30,102.41 تخص MGR-PO-26 فقط وليست كامل رصيد WIP.

### مكونات حساب 1310

| أمر التشغيل | رصيد WIP | الحالة/الدليل الحي | التقييم |
|---|---:|---|---|
| MGR-PO-26 | 30,102.4080 | `in_progress`, المستلم 0، بلا إيصال. يشمل 29,877.408 مواد و225 شحن. | WIP مفتوح؛ لا يُقفل قبل إثبات الاستلام الفعلي. |
| MGR-PO-15 | 1,676.4468 | مكتمل، مستلم 96، وله إيصال رسمي بتاريخ 2025-05-13. أضيفت لاحقاً في 2026-05-17 تكاليف فاتورة 77: تشغيل خارجي 1,600 وشحن 100، مع قيد خصم 23.55 مرتبط بفاتورة 26 وليس بفاتورة 77. ملفات API2 و`Pur_ Item_Details.xlsx` تعرض فاتورة 77 بإجمالي 1,700 (1,600+100) دون سطر خصم؛ ملاحظة المالك السابقة عن خصم 128 على المرجع 77 لم تتأكد من هذه الملفات أو القيد الحي، ويجب حسمها قبل أي معالجة. المنتج المرتبط `MGR-234D88D6C523` رصيده الحالي صفر. | تكلفة لاحقة بعد الإيصال وبضاعة مستنفدة؛ مرشح لتكلفة مبيعات/مصروف، وليس مخزوناً متبقياً. يحتاج اعتماداً محاسبياً. |
| MGR-PO-22 | 1,600.0000 | مكتمل ومستلم 34 في سجل أمر التشغيل، لكن لا يوجد أي صف في `subcontract_job_receipts`. تكلفة فاتورة 39 مثبتة بقيد `MF-73DA7448545841` مدين 1310/دائن 2210 بقيمة 1,600. | توجد مخاطرة ازدواج: قيد مخزون مستقل `JV-STOCK-MGR-PO-22` بتاريخ 2026-12-11 أثبت 34 قطعة كزيادة جرد من صفر إلى 34 بسعر 47.0588، مدين 1320/دائن 4900 بقيمة 1,600. حركة الجرد لا ترتبط بأمر التشغيل أو بإيصال مقاول، والمنتج `MGR-C478CD458B09` رصيده الحالي صفر. يلزم قرار محاسبي ومصدر استلام قبل أي تسوية. |

- صافي بقايا الخصومات/التقريب في أوامر مكتملة أخرى يقارب `-52.45`، مع قيد تقريب غير منسوب يقارب `+0.03`. هذه البقايا داخلة في إجمالي 1310 البالغ 33,326.41.
- تكاليف MGR-PO-15 المتأخرة موثقة في القيدين `MF-9479D805557B40` (1,600) و`MF-0697FB1CDD8047` (100)، والخصم 23.55 في `MF-CF80C76E20FA48` مرتبط صراحة بفاتورة 26. إيصال الـ96 قطعة سابق لهذه التكاليف، والمنتج صفر حالياً.
- تكلفة MGR-PO-22 البالغة 1,600 ما زالت في 1310 رغم قيد زيادة الجرد الذي أثبت 34 قطعة في 1320. لا نفترض أن قيد الجرد بديل عن إيصال إنتاج/مقاول.
- لذلك فإن وصف 1310 السابق بأنه 30,102.41 فقط كان ناقصاً: هذا هو مكون MGR-PO-26، بينما توجد 3,276.45 تقريباً من أرصدة أوامر مكتملة/مستنفدة تحتاج تصنيفاً محاسبياً قبل أي إعادة بناء FIFO.

### إعادة التحقق من MGR-PO-27 وMGR-PO-28

- في Production: `MGR-PO-27` حالته `in_progress`, المخطط 312، المستلم صفر، بلا إيصالات أو تكاليف أو حركات مواد. `MGR-PO-28` حالته `in_progress`, المخطط 360، المستلم صفر، وبلا إيصالات أو تكاليف أو حركات مواد.
- ملف API2 ZIP المرفوع يحتوي 28 أمر إنتاج، لكن مصفوفات `production-order-costs` و`goods-receipts` و`goods-receipt-lines` كلها صفر. معاملات الأصناف الأربعة الموجودة هي أرصدة افتتاحية فقط، وليست إيصالات إنتاج.
- ملف `Items Details.xlsx` يعرض أرصدة إجمالية حالية: Tommy 374، Armani 320، Lacoste 481. هذه أرصدة أصناف عامة ولا تثبت استلاماً فعلياً خاصاً بأمري 27/28.
- لا يوجد دليل مادي كافٍ لإنشاء إيصالات 27/28. تظل أي كمية مستلمة أو تكلفة أو حركة مخزون متوقفة حتى تقديم مستند استلام/تأكيد فعلي.

### بوابة القرار

لا تنفذ إعادة تصنيف لـ1,676.45 أو 1,600 أو البقايا الصغيرة، ولا تعِد بناء FIFO، ولا تعدّل أرصدة 1300/1320 قبل مراجعة المستندات واعتماد المعالجة المحاسبية. لا تُنشئ إيصالات لـ27/28 اعتماداً على حالة Manager وحدها.


## تحقق تسلسل الحركات للصنفين المرتبطين بـ MGR-PO-15 وMGR-PO-22 — 2026-12-21

- **MGR-PO-15 / المنتج `MGR-234D88D6C523`:** حركة إيصال مقاول 96 قطعة بتاريخ 2025-05-13، ثم حركات بيع بإجمالي 96 قطعة عبر 7 فواتير حتى 2025-08-30. الرصيد الحالي صفر. تكاليف التشغيل الخارجي 1,600 والشحن 100 أضيفت بتاريخ 2026-05-17، أي بعد بيع كامل الكمية، مع قيد خصم 23.55 المرتبط بفاتورة 26 لا بفاتورة 77؛ ملفات API2 و`Pur_ Item_Details.xlsx` تعرض المرجع 77 بإجمالي 1,700 دون سطر خصم، بينما ملاحظة المالك السابقة عن خصم 128 لم تتأكد من الملف أو القيود الحالية. لذلك فإن رصيد WIP الصافي 1,676.4468 يتعلق ببضاعة مباعة/مستنفدة، وليس بمخزون متبقٍ. التصنيف النهائي بين تكلفة المبيعات والمصروف يحتاج مراجعة محاسبية.
- **MGR-PO-22 / المنتج `MGR-C478CD458B09`:** سجل الحركة يبين استلاماً سابقاً 348 قطعة من أمر مقاول آخر، ثم مبيعات بإجمالي 382 قطعة عبر 7 فواتير حتى 2025-08-23؛ أي أن الرصيد كان سالباً 34 قطعة. في 2026-12-11 أضاف جرد `MGR-PO-22` مقدار 34 قطعة من رصيد نظامي صفر بسعر 47.0588، فأعاد صافي الرصيد إلى صفر ولم يترك مخزوناً حالياً. حركة الجرد مرتبطة بـ`stock_count_id` فقط، وحقول `subcontract_job_id` و`subcontract_job_receipt_id` و`source_document_id` كلها NULL؛ وملاحظة الجرد تقول "Manager production order ref 22 (no components)".
- قيد تكلفة PO-22 البالغ 1,600 (`MF-73DA7448545841`) مؤرخ 2025-08-24، بعد بيع آخر 34 قطعة بيوم، وما زال مديناً على 1310. وقيد الجرد `JV-STOCK-MGR-PO-22` أثبت 1,600 على 1320 مقابل 4900، بينما لا يوجد إيصال مقاول رسمي للأمر. هذه قرائن قوية على أن تكلفة الأمر تحتاج تصنيفاً محاسبياً مقابل البضاعة التي بيعت، لكنها لا تبرر قيداً آلياً أو عكس جرد دون اعتماد.
- هذا التسلسل يثبت أن رصيد PO-22 البالغ 34 قطعة لم يبقَ في المخزون بعد الجرد؛ الجرد عالج عجزاً سابقاً نتج عن بيع 34 قطعة أكثر من الاستلام السابق. لا يُعامل كرصيد حالي أو كإيصال إنتاج موثق.


## فصل حركة الصنف عن رقم أمر التشغيل — MGR-PO-27/28 — 2026-12-21

- صنف MGR-PO-27 (Armani) لا توجد له أي حركات مخزون في Production.
- صنف MGR-PO-28 (Tommy) له حركات على مستوى الصنف بإجمالي 564 داخل و550 خارج، لكن لا توجد أي حركة مرتبطة بمعرّف أمر MGR-PO-28 نفسه.
- إيصال التعهيد الوحيد بكمية 360 بتاريخ 2026-11-04 مرتبط صراحة بالأمر `MGR-PO-25`، وملاحظة الإيصال تقول `Manager production order ref 25`. لا يجوز نسبته إلى MGR-PO-28 لمجرد تطابق الصنف والكمية.
- باقي حركات صنف Tommy هي فواتير شراء ومبيعات لا تثبت استلام PO-28. كما أن ملف API2 ZIP لا يحتوي على النصين الحرفيين `MGR-PO-27` أو `MGR-PO-28`، فلا يمكنه وحده ربط سجلات أوامر الإنتاج الـ28 بهذين الرقمين.
- لذلك تظل حالة PO-27/28 كما هي: لا إيصال مقاول ولا تكلفة ولا حركة مرتبطة بالأمر. حركات الصنف العامة لا تُعد دليلاً على إتمام هذين الأمرين.
