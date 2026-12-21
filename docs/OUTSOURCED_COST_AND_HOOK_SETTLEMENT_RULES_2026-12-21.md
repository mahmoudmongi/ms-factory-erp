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
  - Ref 39 (EGP 1,600) has no corresponding MGR-PO-22 subcontract job in Production; no automatic job creation is permitted.
  - Ref 96 is a source-identity conflict: the Manager API2 export identifies invoice 96 as supplier محمد علامة, description "شريط تومي", with two "نثريات انتاج" lines (EGP 700 + 580), while the ERP companion journal MGRJV-P96 currently attributes the AP line to مصنع MS Factory and debits account 7110. It must remain held until the source/vendor discrepancy is resolved.
- Existing شكري أسعد operation rows are present for refs 26, 40, 77, 85, and 95. Existing stage/job cost evidence needs correction/reconciliation:
  - Ref 26 source lines total EGP 5,576 before a purchase discount of EGP 76; invoice net is EGP 5,500. Existing linked job-cost rows total EGP 5,576, so the discount treatment must be reconciled before cost is considered final.
  - Ref 77 source includes outsourced-stage cost EGP 1,600 plus freight EGP 100. A specific operation exists, but there is no matching source-labelled cost row; an unrelated/generic EGP 1,260 cost row on the same job must not be presumed to be this invoice.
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
- **Shukri Asaad reference 77:** belongs to external production order MGR-PO-15, not MGR-PO-23. The supplier granted an EGP 128 discount. Reconcile the source invoice gross, discount, and net; attach the operation-stage cost to the exact operation under MGR-PO-15 and preserve any freight as a separate cost if present.

### Updated hold/release decisions

- Ref 39 may be linked to MGR-PO-22 only after the missing job master is reconstructed and verified against the Manager source record. The source invoice is EGP 1,600 and the order/source relationship is recorded in the reconciliation evidence.
- Ref 96 is no longer a supplier-identity hold. It remains subject to latest-invoice-line reconciliation because the supplied API2 export predates the invoice edit.
- Ref 26 and ref 77 must not be loaded at gross amount. Their respective discounts (EGP 76 and EGP 128) must be included in net-cost reconciliation.
- Ref 77 must be remapped from the current operation/job association to MGR-PO-15 only after verifying the exact operation record and avoiding duplicate stage/job cost rows.
- These clarifications authorize classification and implementation work, but do not authorize any Production financial-data, stock, journal, or supplier-balance mutation. Production changes still require a separate explicit approval after an exact before/after plan is presented.
