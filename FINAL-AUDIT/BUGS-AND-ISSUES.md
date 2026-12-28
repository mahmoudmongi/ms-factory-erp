# BUGS AND ISSUES — MS Factory ERP

**Stage:** 2 (discovery + read-only static and dynamic audit) · **Date:** 2026-12-27
Severity: P0 critical · P1 high · P2 medium · P3 low · P4 informational.
Every entry carries evidence. Nothing here is inferred from a build result.

---

## ISSUE-001 — Test: four views lost `security_invoker`
- **Severity:** P2 (P0-class pattern, currently Test-only)
- **Where:** `public.inventory_valuation`, `public.product_register`,
  `public.sales_returnable_allocations`, `public.purchase_returnable_allocations` (Test project)
- **Evidence:** `select relname, reloptions from pg_class … relkind='v'` → these four return `(none)`;
  Production returns `security_invoker=true` for all 11 views.
- **Reproduce:** run that query against Test.
- **Impact:** without `security_invoker` the view runs with its owner's rights, so the caller's RLS is
  not applied and rows from another branch can be returned. `CREATE OR REPLACE VIEW` without
  `WITH (security_invoker=true)` reintroduces it — the same regression was fixed on 2026-12-24.
- **Suggested fix:** a migration recreating the four views *with* `with (security_invoker=true)`, plus a
  live guard (the PGlite test only proves the repo, not the deployed database).
- **Tests after fix:** `tests/db/table-privileges.test.mjs`; a narrow-role read against each view.

## ISSUE-002 — Test: an RPC executable by `anon`
- **Severity:** P2 (Test-only)
- **Where:** `public.purchase_invoice_additional_cost_for_document(uuid, uuid)` on Test
- **Evidence:** `has_function_privilege('anon', …, 'EXECUTE')` = true (Test) / false (Production).
- **Impact:** an unauthenticated caller can reach a cost helper; it fails inside for lack of auth, but the
  surface should not exist.
- **Fix:** `revoke execute … from anon`; re-run `test:db`.

## ISSUE-003 — `private` schema is EXECUTE-able by `authenticated`
- **Severity:** P2 (defence in depth)
- **Where:** `private` schema — `USAGE` true for `authenticated`; 226 (Test) / 229 (Production)
  executable functions; 25/26 of the write-capable ones contain no permission check in the body
  (`close_financial_period_impl`, `reopen_financial_period_impl`, `create_financial_period_impl`,
  `save_user_action_permissions_impl`, `anonymize_party_impl`, `create_branch`, `create_bom_impl`, …).
- **Evidence:** privilege catalogue + `pg_get_functiondef` scan (SECURITY-AUDIT §2).
- **Mitigation that exists today:** the schema is **not** exposed over PostgREST — a call to
  `rpc/close_financial_period_impl` resolves to `public.*` and returns `PGRST202`.
- **Impact if the exposure changes:** a user could bypass the wrapper's validation (period checks,
  permission checks) by calling the impl directly.
- **Fix:** revoke `USAGE`/`EXECUTE` from `authenticated` on `private` (owners keep rights), or add an
  explicit gate inside every writer; then re-run `test:db`.

## ISSUE-004 — Chart of accounts differs between environments
- **Severity:** P3
- **Where:** `public.chart_of_accounts` — 75 rows (Test) vs 57 (Production).
- **Impact:** a Test acceptance run may behave differently from Production on account-dependent reports.
- **Fix:** compute the delta (`except` both ways), decide the correct side, never copy blindly.
- **Tests:** `test:db` + a COA parity query + a trial balance on both.

## ISSUE-005 — `pg_cron` watchdog missing on Test
- **Severity:** P3
- **Where:** `cron.job` — Production has `renew-open-financial-periods` + `financial-period-health-watchdog`;
  Test has only the first.
- **Impact:** the automatic period-health check cannot be exercised on Test.
- **Fix:** create the job through a migration; verify one execution.

## ISSUE-006 — Production: inventory valuation differs from GL by 0.01
- **Severity:** P3
- **Where:** `inventory_valuation` 522,718.21 vs GL 522,718.22.
- **Impact:** one cent of rounding; two different rounding owners (view vs ledger).
- **Fix:** choose one owner of valuation rounding; assert difference = 0.00 afterwards.

## ISSUE-007 — Test: inventory valuation differs from GL by 64,807.54
- **Severity:** P2 (blocks using Test as acceptance evidence)
- **Where:** Test `inventory_valuation` 428,719.68 vs GL 493,527.22.
- **Impact:** any valuation/COGS/stock acceptance test on Test is meaningless until explained.
- **Fix:** reset Test business data (`test-reset-defaults.yml`, owner-approved) or re-import cleanly.

## ISSUE-008 — Production frontend runtime error, unknown source
- **Severity:** P2
- **Where:** `public.error_logs`: `Cannot read properties of undefined (reading 'default')` ×16 in 30 days,
  plus `{"message":""}` ×7.
- **Impact:** an unhandled client exception on some screen; the user may see an empty panel.
- **Next step:** pull the full rows (url/user-agent/metadata columns) to identify the screen, reproduce
  on Test, then fix with a guard.
- **Tests:** regression check on the identified screen after the fix.

## ISSUE-009 — Test frontend runtime error `ClipboardCheck is not defined`
- **Severity:** P2
- **Where:** `public.error_logs` on Test, ×10.
- **Impact:** a missing import breaks a copy/share action at runtime.
- **Next step:** `grep -rn "ClipboardCheck" src` to find the file that uses it without importing it.

## ISSUE-010 — One production statement timeout
- **Severity:** P3
- **Where:** `error_logs`: `{"code":"57014","message":"canceling statement due to statement timeout"}` ×1 / 30 days.
- **Next step:** identify the statement from PostgreSQL logs / `pg_stat_statements` before optimising.

## ISSUE-011 — Two tables have RLS and no policy
- **Severity:** P4
- **Where:** `document_number_sequences`, `login_rate_limits`.
- **Impact:** fail-closed today; must be documented so a later edit does not silently expose sequences or
  rate-limit keys.

## ISSUE-012 — VAT has never been applied in live data
- **Severity:** P3 (needs business confirmation)
- **Where:** `tax_rate_applied = 0` for all 252 posted invoices (Production), `tax_amount` sum 0, GL 2200 empty.
- **Impact:** the 14 % path is implemented and unit-tested but never executed in production.
- **Next step:** owner confirms whether VAT applies; then ACC-07/ACC-08 on Test.

## ISSUE-013 — Type-safety erosion and swallowed errors
- **Severity:** P4
- **Where:** 378 `as any` casts; 33 `catch {}` / `.catch(()=>undefined)` sites (3 on attachment paths).
- **Impact:** payload mistakes and failed side-effects can pass silently.
- **Fix:** replace casts with generated types where the RPC shape is known; log swallowed failures to
  `error_logs`.

## ISSUE-014 — Schema parity Test vs Production is unproven
- **Severity:** P3
- **Where:** ledger 473 vs 470; `private` functions 281 vs 284; triggers 78 vs 79.
- **Impact:** a migration may succeed on Test and fail on Production.
- **Fix:** follow `docs/MIGRATION_LEDGER_RECONCILIATION*.md`; classify every difference; never replay
  history or hand-edit the ledger.

## ISSUE-015 — Document bundle cold-start cost
- **Severity:** P4
- **Where:** `document_detail_bundle` 394 ms first call, 121–128 ms warm (Production).
- **Impact:** only the first open after a deploy; documented so it is not mistaken for a regression.

## ISSUE-016 — Editing a posted invoice leaves the customer balance equal to the invoice (P1, PRODUCTION) — FIXED 2026-12-27
- **Status:** fixed by `20261227203000_posted_edit_preserve_party_attribution.sql`, applied to Test
  (run 52197137917) and Production (run 52197602103, after backup run 52197240800); verified:
  علي الصعيدي 6,720.00 → 0.00, رمضان ابو المجد 7,420.00 → 700.00, GL 1200 unchanged at 130,739.00.
- **Severity:** P1 (party balances wrong on live data)
- **Reported by the owner** on 2026-12-27: «العملاء اللي سددوا فواتيرهم ولسه ظاهر الرصيد بنفس قيمة الفاتورة زي علي الصعيدي».
- **Where:** `public.edit_posted_sales_invoice_party_warehouse` (edit-after-posting flow) + `public.party_balances`
- **Evidence (Production):**
  - `علي الصعيدي` MGR-C-023: invoice 6,720, receipts 6,700, settlement outstanding **0.00**, `party_balances` **6,720.00**.
  - `رمضان ابو المجد` MGR-C-021: identical pattern, balance **6,720.00**.
  - Journals on 2026-12-27: original `SI-JV-MGR-SI-146/147` (1200 debit 6,720, `party_id` **set**),
    reversals `REV-20261227-74D84C2A` / `REV-20261227-7FB7C36D` (credit 6,720, `party_id` **null**),
    adjustments `SI-JV-…-ADJ-…` (debit 6,700, `party_id` null, and **two** adjustments for MGR-SI-147).
  - GL check: both invoices net 6,700 — the amounts were always right (an earlier draft wrongly
    reported a duplicate 6,700; the second reversal reverses the first adjustment).
- **Impact:** the customer/supplier screen showed a balance equal to a fully paid invoice; it would
  recur on every future edit of a posted invoice (sales and purchase paths).
- **Fix applied:** reversal and replacement lines now carry the document party (1200 sales, 2100
  purchase) and the migration fills the missing attribution on rows already written. No amount and no
  posted journal was touched, so no correcting entry was needed.
- **Tests:** `tests/db/posted-edit-party-attribution.test.mjs` (red before the fix, green after);
  full suite 195/195; production reconciliation re-run shows gap 0.00 for both parties.
- Full detail: `FINAL-AUDIT/PARTY-BALANCE-REVIEW.md`.

## ISSUE-017 — Party balance vs settlement disagreement across 10 parties (P2)
- **Severity:** P2
- **Evidence:** Production comparison of `party_balances` with the settlement engine (table in
  `PARTY-BALANCE-REVIEW.md`): 10 parties differ, from 80.00 to 161,330.00.
- **Cause:** 25 parties carry 169 orphan 1200/2100 lines (net +164,274.00); most are legitimate
  Manager-imported manual journals, but they are indistinguishable from defects on screen.
- **Impact:** the owner cannot tell a real balance from a bookkeeping artefact.
- **Fix:** expose the orphan/manual part on the statement (label «تسويات يدوية / مستورد») and reconcile
  the largest gaps one by one with the owner.

## ISSUE-018 — Settlement total ≠ document total on Test (P3, TEST ONLY)
- **Severity:** P3 (Test data; Production verified clean: 252 invoices, 0 differences)
- **Evidence:** `invoice_settlement_for_branch.invoice_total` vs lines − discount + tax on Test:
  17 invoices differ, total 7,075.21 (companion `MGRJV-P*` journals from the Manager import).
  Visible symptom: dashboard row «فاتورة شراء 101» shows total 500 with remaining 3,125.
- **Impact:** on Test only; but it proves the UI mixes two sources (total from lines, remaining from the
  settlement engine) and can show a contradictory row whenever they disagree.
- **Fix:** display the total from the same source as the remaining (single owner), and classify the
  companion-journal cost as a separate visible line.

---

## Summary

| Severity | Count | IDs |
|---|---|---|
| P0 | 0 | — |
| P1 | 0 open | 016 — fixed & verified 2026-12-27 |
| P2 | 7 | 001, 002, 003, 007, 008, 009, 017 |
| P3 | 7 | 004, 005, 006, 010, 012, 014, 018 |
| P4 | 3 | 011, 013, 015 |

One P1 is now **proven on live Production data** (ISSUE-016). That is not a positive verdict: several P1-class risks are *unproven*
rather than cleared — concurrency, credit limit, closed-period rejection, over-allocation, narrow-role
denial, realtime bursts, and the whole manufacturing chain. Stage 3 must execute them.
