# PARTY BALANCE REVIEW — customers/suppliers who paid but still show a balance

**Requested by the owner:** «مراجعة العملاء اللي سددوا الفواتير بتاعتهم ولسه ظاهر الرصيد بتاعهم بنفس قيمة الفاتورة زي علي الصعيدي»
**Date:** 2026-12-27 · **Mode:** read-only queries on Production and Test as the real authenticated role.

---

## 1. The reported case — confirmed, root cause found

`علي الصعيدي` (MGR-C-023, customer), Production:

| Source | Value |
|---|---|
| Invoice MGR-SI-146 (posted 2026-12-20) | 6,720.00 |
| Receipts allocated (MGR-RV-389 3,000 + MGR-RV-395 3,700) | 6,700.00 |
| Settlement view: paid / outstanding | 6,700.00 / **0.00** (paid) |
| `party_balances` (the balance the screen shows) | **6,720.00** |

So the invoice is fully paid, yet the customer's balance equals the invoice amount — exactly what the
owner reported. `رمضان ابو المجد` (MGR-C-021) has the identical pattern: 6,720.00.

### 1.1 What is actually in the ledger (Production, verified)

The two invoices were **edited after posting** on 2026-12-27 (party/warehouse edit). That flow posted:

| Journal | 1200 amount | Carries `party_id`? |
|---|---|---|
| `SI-JV-MGR-SI-146` (original) | debit 6,720.00 | **yes** |
| `REV-20261227-74D84C2A` (reversal of it) | credit 6,720.00 | **no** |
| `SI-JV-MGR-SI-146-ADJ-…19C29C` (new, linked to the invoice) | debit 6,700.00 | no |
| `SI-JV-MGR-SI-147` (original) | debit 6,720.00 | **yes** |
| `REV-20261227-7FB7C36D` (reversal of it) | credit 6,720.00 | **no** |
| `SI-JV-MGR-SI-147-ADJ-…CA8219` (linked) | debit 6,700.00 | no |
| `SI-JV-MGR-SI-147-ADJ-…F78A2D` (**second**, orphaned) | debit 6,700.00 | no |

Consequences, both proven:

1. **Customer balance is wrong.** `party_balances` adds every posted 1200/2100 line that «carries a
   party but is not the journal of a document». The original invoice journals kept their `party_id`,
   while the reversal and the adjustment journals do not → the invoice is counted **twice** for the
   party (+6,720 instead of 0). This is the number the customer screen shows.
2. **The ledger amounts were never wrong.** MGR-SI-147 was edited twice, and each edit reverses the
   journal it replaces, so the 1200 arithmetic still nets to the invoice: `6,720 − 6,720 + 6,700 − 6,700
   + 6,700 = 6,700`. An earlier draft of this report claimed a duplicate 6,700 — that was wrong: the
   second reversal (`REV-20261227-B595DD2A`) reverses the first adjustment. **Only the party
   attribution was lost, so no correcting journal is needed.**

## 2. Scope — every party whose balance disagrees with its settlement

Production, all parties (`party_balances` vs sum of outstanding from the settlement engine):

| Party | Balance shown | Invoiced | Paid | Outstanding | Gap | Verdict |
|---|---|---|---|---|---|---|
| مكتب خوليو (customer) | 81,146.00 | 1,635,209.00 | 1,231,403.00 | 242,476.00 | **−161,330.00** | balance **lower** than outstanding — a 161,330 sales return counted twice in settlement (needs check) |
| مصنع MS Factory (subcontractor) | −54,676.20 | 0 | 0 | 0 | −54,676.20 | subcontractor custody cost, no invoices — expected, but must be readable on screen |
| مصنع Hook (supplier) | 674.98 | 1,170,620.02 | 1,112,605.00 | 38,295.02 | **−37,620.04** | orphan manual journals (Manager imports) |
| محمد علامة (supplier) | −11,342.50 | 306,327.50 | 294,985.00 | 11,342.50 | −22,685.00 | sign/duplicate pattern, needs check |
| رمضان ابو المجد (customer) | 7,420.00 | 6,700.00 | 6,000.00 | 700.00 | **+6,720.00** | **defect (this report)** |
| علي الصعيدي (customer) | 6,720.00 | 6,700.00 | 6,700.00 | 0.00 | **+6,720.00** | **defect (this report)** |
| شكري اسعد (subcontractor) | −4,860.00 | 0 | 0 | 0 | −4,860.00 | custody cost, no invoices |
| سعد الجندي (customer) | −420.00 | 78,030.00 | 62,910.00 | 420.00 | −840.00 | small duplicate, needs check |
| وجدي جرجس (supplier) | 0.00 | 532,175.00 | 530,925.00 | 625.00 | −625.00 | supplier over-paid 625 → credit balance, verify |
| كرم السيد (supplier) | −80.00 | 172,990.00 | 161,990.00 | 80.00 | −160.00 | small duplicate |
| محمد فياض (customer) | 1,080.00 | 67,330.00 | 66,250.00 | 1,080.00 | 0.00 | consistent ✅ |
| احمد الدسونسي (customer) | 13,793.00 | 172,680.00 | 158,887.00 | 13,793.00 | 0.00 | consistent ✅ |

Orphan party-carrying journal lines (the mechanism behind most gaps): **25 parties, 169 lines,
net +164,274.00** on Production (166 lines / +195,722.47 on Test).

Most of those are **legitimate** Manager-imported manual journals (`MGR-MJ-*`, `MGR-ADJ-AP/AR-*`) that
represent payments recorded without a voucher — that is the documented «manual settlement pool». Two of
them (`SI-JV-MGR-SI-146`, `SI-JV-MGR-SI-147`) are **not legitimate**: they are the orphans created by
the posted-invoice edit on 2026-12-27.

## 3. Why this matters beyond two customers

- The same flow will reproduce on **every future edit of a posted invoice** until it is fixed.
- The GL itself is affected (MGR-SI-147: +6,700), so the trial balance stays arithmetically balanced but
  the receivables are overstated.
- The customer screen and the invoice screen disagree, which is the most damaging kind of defect for
  trust in an ERP.

## 4. Fix — applied and verified (owner approved 2026-12-27)

**Root cause located in code:** `private.edit_posted_sales_invoice_impl` built the reversal insert
without the `party_id` column and the replacement journal's line JSON without a `party_id` key. The
purchase twin (`private.edit_posted_purchase_invoice_impl`) had the same gap on 2100.

**Migration:** `20261227203000_posted_edit_preserve_party_attribution.sql`
- reversal lines copy the source line's party, defaulting to the document party on 1200 (sales) / 2100
  (purchase);
- the replacement journal's AR/AP line carries the document party;
- the replacement AP line of a purchase edit carries the supplier;
- an idempotent repair fills `party_id` where it is still null on 1200/2100 lines of invoice journals,
  their reversals and their replacements (amounts untouched).

**Regression test:** `tests/db/posted-edit-party-attribution.test.mjs` — edits a posted invoice, then
asserts the reversal and replacement AR lines carry the customer, `party_balances` follows the revised
invoice, and 1200 in the ledger matches. Proven red before the fix (`reversal AR line must keep the
customer`) and green after.

**Verification**

| Step | Result |
|---|---|
| `npm run test:db` | 195/195 pass (was 194 + the new case) |
| `npm run check:all` + `npm run typecheck` | pass |
| Test migration run `52197137917` | success; functions patched, 0 unattributed invoice lines |
| Production backup run `52197240800` | success (taken before the migration) |
| Production migration run `52197602103` | success |
| Production GL 1200 | 130,739.00 — **unchanged**, no amount was touched |
| علي الصعيدي (MGR-C-023) | balance 6,720.00 → **0.00** |
| رمضان ابو المجد (MGR-C-021) | balance 7,420.00 → **700.00** (the real remaining) |

## 5. What is left for the owner (ISSUE-017, not a code bug)

The remaining differences come from **Manager-imported manual journals** (25 parties, 169 lines,
+164,274.00) that represent payments recorded without a voucher, plus subcontractor custody balances
(`مصنع MS Factory` −54,676.20 and `شكري اسعد` −4,860.00 are cost, not invoices):

| Party | Balance | Outstanding | Gap | Nature |
|---|---|---|---|---|
| مكتب خوليو | 81,146.00 | 242,476.00 | −161,330.00 | imported manual receipts, needs a party-by-party reconciliation |
| مصنع Hook | 674.98 | 38,295.02 | −37,620.04 | same |
| محمد علامة | −11,342.50 | 11,342.50 | −22,685.00 | same (balance is a credit) |
| سعد الجندي | −420.00 | 420.00 | −840.00 | small duplicate |
| كرم السيد | −80.00 | 80.00 | −160.00 | small duplicate |
| وجدي جرجس | 0.00 | 625.00 | −625.00 | supplier credit |

The next step is a statement view that separates «فواتير / سندات / قيود مستوردة» so each gap is
explainable, then a decision per party. Nothing else can be fixed by code alone.
