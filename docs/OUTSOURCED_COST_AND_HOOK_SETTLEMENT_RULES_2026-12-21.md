# Outsourced manufacturing and supplier-settlement classification rules

Date: 2026-12-21  
Scope: Manager API2 import reconciliation and future batches

## User-approved business meaning

1. **مصنع MS Factory** — the supplier's relevant journal companions represent outsourced manufacturing costs for actual external manufacturing jobs. They are production costs, not supplier payments.
2. **شكري أسعد** — the supplier's relevant journal companions represent outsourced operation-stage costs attached to existing production jobs. They are stage costs, not supplier payments.
3. **مصنع Hook** — references 79 and 81 are supplier-side amounts settled from customer عبد الرحمن الجمل's receivable balance. The settlement is an account-to-account offset, not a cash payment and not a second expense.

## Accounting invariants

- Preserve the supplier-control-account (2100) liability recognition from source companion journals.
- Never classify an invoice companion journal (MGRJV-P*) as a manual settlement or cash payment.
- A separate posted settlement journal may settle the payable. For Hook, MGR-JRN-069 is the settlement evidence: debit 2100 Hook 1,260 + 2,480 and credit 1200 عبد الرحمن الجمل 3,740. Keep this journal as the settlement; do not synthesize a cash document.
- Keep customer and supplier party attribution on their respective 1200/2100 lines.
- Costs linked to manufacturing/operation jobs must be represented once in production costing and once in supplier AP, with no second manual-pool payment.
- Do not alter posted journals, source amounts, invoice balances, stock, or payment allocations as part of classification.

## Import rules for all future batches

### A. Source identity and deduplication

Use the composite source identity:
- batch/source key;
- document type;
- supplier identity;
- invoice date;
- invoice reference;
- source line index/row number.

Never match by invoice reference alone. References can be reused by different suppliers and dates. Enforce idempotency at the source-row level and retain original source cells.

### B. MS Factory outsourced manufacturing

- Trigger only when supplier identity resolves to مصنع MS Factory and the source account is the approved outsourced-manufacturing cost account.
- Resolve the destination to a single existing subcontract job only when there is an exact, auditable link (source reference in the job/stage source notes or an approved allocation map).
- Support one invoice being split across several jobs, but require explicit line-to-job allocation and exact reconciliation to the source line amount.
- Record the cost as a subcontract manufacturing/labor cost against the linked job; do not create a purchase invoice or cash payment from the companion journal.
- If the job is missing, ambiguous, or the allocation total differs, leave the source line pending review. Do not create a new job or guess based on date/amount alone.

### C. شكري أسعد outsourced operation-stage costs

- Trigger only when supplier identity resolves to شكري أسعد and the source account is the approved outsourced-manufacturing cost account.
- Resolve to a specific external operation stage belonging to an existing subcontract job. The operation contractor must be شكري أسعد.
- Store the cost at stage level, preserving the operation ID, job ID, source invoice reference/date, source row, and journal link. If the current schema cannot represent the operation ID, hold the row until the schema enhancement is approved; do not silently collapse it into a generic job cost.
- Apply source discounts against the stage cost, and keep freight/other production charges as separately typed costs when their production relationship is evidenced.
- If a stage/job cannot be uniquely resolved, leave pending review.

### D. Hook customer-receivable-funded supplier settlement

- Preserve supplier invoices and their AP liability as source documents/companion journals.
- Match the posted settlement journal by both supplier AP debit and customer AR credit, with equal total amounts and exact party IDs.
- Classify it as a non-cash customer-receivable-to-supplier-payable settlement. It must reduce both the customer's receivable and the supplier's payable.
- Do not create a cash voucher, bank movement, or production-cost row for the settlement.
- If the customer/supplier lines do not balance or the party IDs are missing/ambiguous, hold for review.

### E. FIFO/manual settlement pool

- Exclude MGRJV-P invoice-companion journals and their reversals from the manual settlement pool.
- Do not exclude the distinct posted settlement journal (e.g. MGR-JRN-069); it is the actual AP settlement evidence.
- Keep the exclusion narrow to source companion journal identity and verified reversals; do not exclude ordinary supplier/customer manual journals.

## Current Production observations (read-only)

- The 15 previously flagged MS Factory companion references were 2, 13, 17, 19, 27, 28, 29, 35, 36, 38, 39, 76, 84, 89, 96.
- Existing subcontract jobs and operation rows already contain source-note links for many references. Existing `subcontract_job_costs` contain 13 MS Factory source-reference groups totalling EGP 286,121, but the following need reconciliation before any write:
  - Ref 39 (EGP 1,600) is linked by the user-confirmed source reconciliation to real Manager production order MGR-PO-22. The Manager export identifies that order as dated 2025-08-23, description “تصنيع بواقي التيشيرتات البسكوتة والماجيك”, finished item “تيشيرت بسكوتة نص سوستة”, quantity 34, Complete. The corresponding job is missing in Production and must be restored from this authoritative source record after checking the exact product mapping and confirming there are no dependent receipts/material movements.
  - Ref 96: the API2 export is stale because the invoice was edited after export. The user confirms the correct supplier is مصنع MS Factory; the old export's محمد علامة identity and line details must not be used for any new cost allocation. Obtain/reconcile the latest invoice revision before importing its current lines.
- Existing شكري أسعد operation rows are present for refs 26, 40, 77, 85, and 95. Existing stage/job cost evidence needs correction/reconciliation:
  - Ref 26 source lines total EGP 5,576 before a purchase discount of EGP 76; invoice net is EGP 5,500. Existing linked job-cost rows total EGP 5,576, so the discount treatment must be reconciled before cost is considered final.
  - Ref 77 source export shows outsourced-stage cost EGP 1,600 plus freight EGP 100. The user confirms the operation belongs to MGR-PO-15 and there is no discount. API2 lines show 96 units total with EGP 1,600 fixed embroidery cost (EGP 16.6667 per unit), plus a separate EGP 100 freight line; total EGP 1,700. The existing source-labelled operation is currently attached to MGR-PO-23 (planned quantity 204). MGR-PO-15 is a completed 96-unit job and already has a distinct Shukri embroidery operation for ref 26. The ref 77 operation must remain separately identifiable, be linked to MGR-PO-15, and use the user-confirmed quantity of 96; do not overwrite the ref 26 stage. Keep freight separate and do not apply a discount.
  - Refs 40, 85, and 95 have source-labelled cost rows matching EGP 1,000, EGP 16,500, and EGP 5,400 respectively.
- Hook refs 79 and 81 are EGP 1,260 and EGP 2,480. MGR-JRN-069 (2026-05-19) records the exact settlement: debit Hook AP by EGP 3,740 and credit عبد الرحمن الجمل AR by EGP 3,740. MGRJV-P79/P81 remain invoice-companion journals, not payment journals.
- The private staging table `private.manager_import_manufacturing_costs` currently has zero rows in Production. The application/schema currently stages future API2 manufacturing cost lines for review, but an operation-level destination key is not present in `public.subcontract_job_costs`; stage-specific import must not be marked loaded until this is represented safely.

## Required implementation and release gates

1. Add operation-level cost linkage (operation ID) with referential integrity, source-row idempotency, and audit trail; preserve existing job-level cost behavior.
2. Implement a review queue that suggests destinations only from exact source links and supports explicit multi-job allocations with reconciliation.
3. Implement a separate non-cash settlement classification for Hook-style 1200/2100 offsets; preserve the actual journal and party attribution.
4. Add regression tests for:
   - MS invoice split across multiple subcontract jobs;
   - missing job and supplier/reference collision;
   - Shukri stage cost plus discount and freight;
   - Hook settlement against customer AR without cash movement;
   - companion journals and reversals excluded from manual FIFO while settlement journals remain included;
   - replaying the same source batch does not duplicate costs.
5. Run Test/CI, produce a read-only before/after reconciliation, and obtain explicit approval for each Production schema/data change before applying it.

## Production safety

This document records classification rules and read-only findings only. No Production journal, invoice, cost, party attribution, payment, stock, or migration-ledger data was changed.


## User clarifications received on 2026-12-21

The user resolved the previous open identity and allocation questions:

- **MGR-PO-22 is a real external production order** and must exist in the ERP. Its absence from the current subcontract-job register is a missing-master-data issue, not evidence that the order is invalid. It must be reconstructed from the authoritative Manager production-order source record and validated against product, variant, quantity, dates, and existing receipts/material movements before insertion. Do not invent missing fields or create a duplicate.
- **MS Factory purchase reference 96 belongs to مصنع MS Factory.** The invoice was edited after the Manager API2 export was generated; the older export's supplier identity (محمد علامة) is stale and must not override the user's confirmation. Reconcile the latest invoice revision before importing its line details. Keep the existing AP journal intact.
- **Shukri Asaad reference 26:** EGP 76 is a supplier discount. The gross source-line amount EGP 5,576 must be reduced by the discount to EGP 5,500 net cost. Represent the discount distinctly (or as a negative adjustment) so gross and net remain auditable.
- **Shukri Asaad reference 77:** belongs to external subcontract job MGR-PO-15, not MGR-PO-23. Source lines show 80 × EGP 20 = EGP 1,600 embroidery plus EGP 100 freight; the user confirms no discount. Total EGP 1,700. Preserve freight as a separate cost and use quantity 96 for the distinct embroidery stage.

### Updated hold/release decisions

- Ref 39 is confirmed for MGR-PO-22. The exact Manager order record has source key afc71916-4e74-4266-ac1a-4e6e291f75fd, date 2025-08-23, finished item “تيشيرت بسكوتة نص سوستة”, quantity 34, status Complete. The mapped ERP product is confirmed as active finished-good SKU MGR-C478CD458B09, name “تيشيرت بسكوتة نص سوستة” (ERP product id 1d19223b-3a3a-46fd-b640-a9f3328bce5c; Manager source item key c478cd45-8b09-43d1-a654-f652d4c35096). Source order quantity is 34 and date is 2025-08-23. No duplicate receipts or material movements may be synthesized.
- Ref 96 is no longer a supplier-identity hold: supplier is confirmed as مصنع MS Factory. It remains on hold for latest-invoice-line reconciliation because the supplied API2 export predates the invoice edit.
- Ref 26 must be reduced by its confirmed EGP 76 discount (gross EGP 5,576, net EGP 5,500). Ref 77 has no discount: EGP 1,600 embroidery + EGP 100 freight = EGP 1,700.
- Ref 77 must be corrected from the current operation/job association (MGR-PO-23) to MGR-PO-15. Existing MGR-PO-15 already has a distinct Shukri operation for ref 26, so the ref 77 stage must remain separately identifiable and must not overwrite the ref 26 operation.
- These clarifications authorize classification and implementation work, but do not authorize any Production financial-data, stock, journal, or supplier-balance mutation. Production changes still require a separate explicit approval after an exact before/after plan is presented.


### Correction received after the initial clarification — 2026-12-21 09:47

The user explicitly confirms there is **no discount** on Shukri Asaad ref 77. The confirmed components are:
- Embroidery operation cost: EGP 1,600.
- Freight: EGP 100, kept as a separate cost type.
- Discount: EGP 0.
- **Total production cost: EGP 1,700.**

This supersedes all earlier statements that ref 77 had an EGP 28 or EGP 128 discount. The user corrected the source quantity to 96 units while keeping the EGP 1,600 fixed embroidery total; calculated unit cost is EGP 16.6667. Keep ref 77 attached to MGR-PO-15 and separately identifiable from ref 26. At the time of that read-only audit, no Production data had been changed; subsequent owner-approved corrections are recorded below.


## Live Production read-only confirmation — 2026-12-21

- MGR-PO-22 is absent from both `public.subcontract_jobs` and `public.production_orders`; no job receipt exists for that order number. The source order is 34 units, Complete, dated 2025-08-23. The matching active ERP finished-good product is SKU MGR-C478CD458B09. The current Production active subcontractor party for مصنع MS Factory is verified as 8ca38b62-0719-4382-93c9-88d736663141 (the same party attributed on MGRJV-P39). Use this live party mapping rather than any stale identifier embedded in an older conversion migration. Do not create a receipt or stock movement from the source order alone.
- Posted journal MGRJV-P39 exists and records Dr 7200 EGP 1,600 / Cr 2100 MS Factory EGP 1,600. No subcontract-job cost row currently references invoice 39. A future job-cost capitalization must use the established WIP path and must not recreate the supplier invoice/AP journal.
- Posted journal MGRJV-P77 exists and records Dr 7200 EGP 1,600 + Dr 6120 freight EGP 100 / Cr 2100 Shukri Asaad EGP 1,700. The existing operation note for ref 77 is incorrectly attached to MGR-PO-23 (planned/completed 204); its current planned/completed quantities are 204 and stage cost fields are zero. It has no operation transaction, no custody transaction, and no linked subcontract-job cost row. Source invoice lines establish 96 units total with EGP 1,600 fixed embroidery cost (EGP 16.6667 per unit) plus EGP 100 freight. The target MGR-PO-15 job is completed at 96 units and already has a separate ref 26 embroidery operation. A correction must preserve that ref 26 operation and keep ref 77 as a distinct 80-unit stage.
- Posted journal MGRJV-P26 records Dr 7200 EGP 5,576 / Cr 2100 Shukri Asaad EGP 5,500 / Cr 4910 purchase discounts EGP 76. Existing job-cost rows for ref 26 total EGP 5,576 across MGR-PO-14/15/16/17 (1,400 / 1,728 / 1,008 / 1,440). The user confirms net production cost must be EGP 5,500. The cost table rejects negative amounts and its insert trigger creates a WIP journal (Dr 1310 / Cr 2210), so a discount cannot safely be represented as an ordinary negative cost row. Proposed accounting-safe adjustment is to reduce WIP and contractor payable by EGP 76 using explicit adjustment records/journals. If allocated proportionally to existing gross job costs, the rounded distribution is: PO-14 EGP 19.08, PO-15 EGP 23.55, PO-16 EGP 13.74, PO-17 EGP 19.63. This allocation is a proposal only and requires owner approval.
- Ref 96 remains unchanged: MGRJV-P96 is posted for EGP 1,280 with supplier AP attributed to MS Factory. The user's supplier correction is consistent with the existing party attribution. The API2 export predates the invoice edit, so no new production cost allocation should be made until the latest invoice lines and total are supplied/reconciled.
- No Production rows, journals, supplier balances, operation links, costs, receipts, or stock movements were changed during the initial read-only audit. Subsequent owner-approved corrections are recorded below.


- The current Production party master confirms MS Factory is active as a subcontractor under the party ID used by existing MGR-PO jobs and MGRJV-P39; the older conversion migration's hard-coded party UUID does not match the current live party master and must not be copied into a repair script.


## User approval and quantity correction — 2026-12-21

The owner approved the previously presented Production repair plan, with this explicit amendment: Shukri Asaad ref 77 embroidery quantity is **96 pieces**, not 80; MGR-PO-15 quantity is also **96 pieces**. Live Production already has MGR-PO-15 planned and received at 96, so no quantity change is needed on the job itself. The ref 77 operation currently belongs to MGR-PO-23 (204 pieces) and must be re-parented to MGR-PO-15 and set to 96 pieces, retaining EGP 1,600 embroidery + EGP 100 freight, zero discount, total EGP 1,700. The derived unit embroidery rate is EGP 16.6667. Keep it as a distinct operation (sequence 3) because PO-15 already has a separate embroidery operation for ref 26 (sequence 2).

The owner also approved creating the missing MGR-PO-22 source order (34 pieces) and the approved ref 26 discount correction of EGP 76 using the previously documented proportional allocation. No Production write is to be made until a fresh verified Production backup and isolated restore drill succeeds.


## Owner-approved Production corrections executed — 2026-12-21

The owner approved the correction plan with the amendment that ref 77 and MGR-PO-15 both use 96 pieces. The following changes were committed in one guarded Production transaction after a successful dry-run:

1. Created `MGR-PO-22` as a completed 34-piece subcontract job for the verified active finished-good product SKU `MGR-C478CD458B09` and MS Factory. Source order date 2025-08-23; no receipt, custody, or stock movement was fabricated.
2. Added its 34-piece external manufacturing operation and allocated EGP 1,600 from posted invoice `MGRJV-P39`. The cost row generated WIP/accrual journal `MF-73DA7448545841`.
3. Re-parented the existing ref 77 embroidery operation from `MGR-PO-23` to `MGR-PO-15`, changed its sequence to 3 (sequence 2 remains the separate ref 26 embroidery stage), and set planned/completed/sent quantity to 96. Stage cost is EGP 1,600 / 96 = EGP 16.6666666667 per piece; discount is zero.
4. Added separate ref 77 cost rows: EGP 1,600 outsourced embroidery and EGP 100 freight, total EGP 1,700. Their initial WIP/accrual journals are `MF-9479D805557B40` and `MF-0697FB1CDD8047`.
5. Applied the EGP 76 ref 26 discount proportionally to the four existing job allocations: PO-14 EGP 19.08, PO-15 EGP 23.55, PO-16 EGP 13.74, PO-17 EGP 19.63. Net job-cost rows now total EGP 5,500. Matching operation stage cost/discount fields and cached labor_cost values were updated. Four posted discount adjustment journals total EGP 76.
6. MGR-PO-15 itself was already planned and received at 96 pieces; it was verified and left at 96.
7. Ref 96 was not changed. Its posted AP line already attributes EGP 1,280 to MS Factory; the post-export invoice edit still requires its latest invoice lines before any cost allocation.

### Post-correction verification

- Ref 26 net cost rows: EGP 5,500.
- Ref 39 cost linked to MGR-PO-22: EGP 1,600.
- Ref 77 embroidery + freight linked to MGR-PO-15: EGP 1,700.
- Four ref 26 discount adjustment journals: Dr 2210 / Cr 1310, total EGP 76.
- Ref 39 and ref 77 source purchase journals and supplier AP lines remain unchanged.
- MGR-PO-22 has zero receipts and zero stock movements; ref 77 has zero operation transactions and zero custody transactions.
- All created cost and adjustment journals are posted and balanced. Audit log rows were written for the order import, operation correction, cost journal creation, and each discount allocation.

### Additional accounting reconciliation pending owner approval

The existing subcontract cost trigger posts Dr 1310 / Cr 2210 for every cost row. The corresponding source purchase journals already debit expense accounts 7200 (and 6120 freight for ref 77) and credit supplier AP 2100. The cost rows now total EGP 8,800 across refs 26, 39 and 77; their WIP/accrual postings also net to EGP 8,800. To avoid leaving both the supplier AP and a duplicate accrued-cost liability/expense, a separate seven-journal clearing/reclassification package is proposed but **not yet executed**:

- Ref 26: Dr 2210 / Cr 7200 for PO-14 EGP 1,380.92; PO-15 EGP 1,704.45; PO-16 EGP 994.26; PO-17 EGP 1,420.37.
- Ref 39 / MGR-PO-22: Dr 2210 / Cr 7200 EGP 1,600.
- Ref 77 / MGR-PO-15 embroidery: Dr 2210 / Cr 7200 EGP 1,600.
- Ref 77 freight: Dr 2210 / Cr 6120 EGP 100.

Total proposed clearing: Dr 2210 EGP 8,800; Cr 7200 EGP 8,700; Cr 6120 EGP 100. This clears the related accrual and reverses the source expense while preserving WIP EGP 8,800 and leaving supplier AP 2100 untouched. Do not post until the owner explicitly approves this additional financial reclassification. This review applies only to refs 26, 39 and 77; other legacy invoice-backed cost rows require a separate audit before applying the same pattern.


### Backup and CI evidence

A fresh Production backup was completed before the owner-approved data transaction on 2026-12-21. GitHub Actions backup run `50757215754` completed successfully: dump and remote upload succeeded, remote SHA/size validation succeeded, and restore into an isolated PostgreSQL service plus key-table checks succeeded. The associated CI run `50757215652` passed build, Edge Functions, and DB invariants.


## Owner approval and accounting clearing executed — 2026-12-21

The owner explicitly approved the seven-journal clearing/reclassification package. Before posting, the Production source journals, exact account UUIDs, branch permission, and open financial periods were revalidated. A dry-run transaction created and posted all seven journals successfully, then rolled back. The production transaction was then committed.

### Posted clearing journals

| Journal | Source allocation | Debit | Credit | Amount EGP |
|---|---|---:|---:|---:|
| MFS-CLR-MGR-P26-PO14 | Ref 26 / MGR-PO-14 | 2210 | 7200 | 1,380.92 |
| MFS-CLR-MGR-P26-PO15 | Ref 26 / MGR-PO-15 | 2210 | 7200 | 1,704.45 |
| MFS-CLR-MGR-P26-PO16 | Ref 26 / MGR-PO-16 | 2210 | 7200 | 994.26 |
| MFS-CLR-MGR-P26-PO17 | Ref 26 / MGR-PO-17 | 2210 | 7200 | 1,420.37 |
| MFS-CLR-MGR-P39-PO22 | Ref 39 / MGR-PO-22 | 2210 | 7200 | 1,600.00 |
| MFS-CLR-MGR-P77-PO15-EMB | Ref 77 embroidery / MGR-PO-15 | 2210 | 7200 | 1,600.00 |
| MFS-CLR-MGR-P77-PO15-FRT | Ref 77 freight / MGR-PO-15 | 2210 | 6120 | 100.00 |

All seven journals are posted and balanced (14 lines). Total debit is EGP 8,800; total credit is EGP 8,800. The journals use the exact account IDs already present on the original source and cost journals, not an ambiguous account-code lookup.

### Verified accounting treatment

- Production cost/WIP remains EGP 8,800: ref 26 net EGP 5,500, ref 39 EGP 1,600, ref 77 EGP 1,700.
- Accrued manufacturing liability 2210 is cleared for these seven allocations by Dr 2210 EGP 8,800.
- Expense reclassification is Cr 7200 EGP 8,700 and Cr 6120 EGP 100.
- Ref 26 source journal remains intact: Dr 7200 EGP 5,576, Cr supplier AP 2100 EGP 5,500, Cr purchase discount 4910 EGP 76. The EGP 5,500 reclassification is the net capitalized cost; the separate EGP 76 discount remains visible in 4910.
- Ref 39 source journal remains intact: Dr 7200 / Cr supplier AP 2100 EGP 1,600.
- Ref 77 source journal remains intact: Dr 7200 EGP 1,600 + Dr 6120 EGP 100 / Cr supplier AP 2100 EGP 1,700.
- Original supplier AP credit across refs 26/39/77 remains EGP 8,800. No AP line, supplier attribution, payment allocation, source invoice, stock quantity, receipt, or stock movement was changed by the clearing package.
- Each journal was posted through `private.post_journal_impl`, which performed standard balance, account, permission, and open-period validation and wrote its posting audit record.

### Mandatory rule for every future Manager import batch

The above seven journals are a concrete accounting pattern to apply only after source evidence and destination allocation are validated. Do not blindly replay these amounts or assume every supplier invoice is a manufacturing cost.

For any future invoice where (a) the source companion journal already debits an expense account and credits supplier AP, and (b) the same invoice line is capitalized into a production/subcontract cost row that triggers Dr 1310 / Cr 2210:

1. Keep the original source companion journal and supplier AP line unchanged. It is the invoice liability; it is not a payment and must not be duplicated.
2. Link each cost row to the exact source invoice line and exact production job/operation allocation using immutable batch/source-row identity. Require explicit allocations when one source line is split across jobs.
3. Calculate the net production allocation after documented discounts. Never apply a discount twice. Keep freight and other separately evidenced production charges in distinct cost types and expense accounts.
4. The production-cost trigger posts WIP Dr 1310 / accrued manufacturing Cr 2210. For the amount actually capitalized, create the corresponding clearing/reclassification entry Dr 2210 / Cr the exact source expense account (e.g. 7200 for outsourced operation, 6120 for freight). Use exact account IDs from the source journal; do not select a possibly duplicated account by code alone.
5. Reconcile the clearing amount to the net production-cost allocation, not the gross invoice total. A discount already credited to 4910 remains separately recorded; do not reverse it or reclassify it again.
6. Require idempotency by source batch + document type + supplier + invoice date + invoice reference + source line key/index + destination allocation. A replay must not create another cost row or another clearing journal.
7. If supplier, source expense account, source invoice journal, destination job/operation, discount allocation, freight classification, or amount reconciliation is ambiguous, keep the line pending review. Never infer a job from date/amount alone.
8. Do not create a clearing entry for a cost that is not actually capitalized into WIP. Do not clear unrelated source invoice expenses, supplier AP, or payment settlements.
9. The import should commit cost rows, linked source identities, and clearing journals atomically after a complete dry-run. If any line fails validation, roll back the entire linked allocation batch or leave it in a review state; do not partially mark the batch loaded.
10. Until operation-level cost linkage and source-row idempotency are implemented and tested in Test, keep stage-specific imports in review; do not mark them loaded or silently store them as generic job costs.

### Future import acceptance checks

For each batch, produce a source-to-destination reconciliation showing gross source lines, discounts, freight, net capitalized cost, job/operation allocations, source AP credits, WIP debits, accrued-liability clearings, and expense reclassifications. Require:
- allocated net production cost = posted WIP amount = clearing debit to 2210;
- clearing credits by expense account = capitalized net amounts by source expense account;
- supplier AP remains equal to the source invoice journal and is never touched by the clearing journal;
- every journal is balanced and posted once;
- duplicate source-row replay produces zero additional financial or production records;
- ambiguous or stale source rows remain pending and visible.

**Scope warning:** This rule is validated for the three reconciled references 26, 39, and 77 only. Other historical Manager invoice references must be audited individually before any automatic reclassification is applied.
