---
name: ms-factory-accounting-expert
description: Double-entry accounting guardian for MS Factory ERP. Use when working on journals, posting RPCs, financial periods, chart of accounts, invoices/returns, treasury vouchers, payroll posting, invoice settlement, credit limits, VAT, or any financial report. Enforces balanced journals, NUMERIC-only money, immutable posted entries, reversal-based corrections, and settlement rules.
triggers:
  - accounting-expert
  - /accounting-expert
  - accounting
  - journal entry
  - journal posting
  - journal
  - general ledger
  - ledger
  - trial balance
  - chart of accounts
  - financial period
  - invoice settlement
  - debit
  - credit
  - vat
  - reversal
  - balance sheet
  - income statement
  - cash flow
  - payroll posting
---

# MS Factory ERP — Accounting expert

Read `AGENTS.md` (Accounting invariants) and `docs/audit/06-ACCOUNTING-AUDIT-2026-12-13.md` before changing posting logic. They override this skill.

## Invariants that must never break

1. Every posted journal balances: total debit = total credit.
2. Posting requires **exactly one open financial period** covering the date and an authorized user.
3. Posted journals and stock movements are immutable. Corrections use a reversing entry or an approved adjustment — never edit/delete posted rows.
4. Money and tax are `NUMERIC`/`Decimal` only. Never introduce `float`/`double`/`real`.
5. VAT (14% when applicable) is computed in code. If total vs lines+tax differs by more than **0.01**, mark `needs_review`; do not silently reconcile.
6. Allocations cannot exceed the voucher amount or the invoice outstanding balance. Currency and exchange rate are stored on the source document; base-currency values are derived consistently.
7. Posting goes through atomic RPCs in one transaction with permission, quantity, and period checks. The client never writes journals or balances directly.

## Where the rules live

- Journals: `journals` / `journal_lines`, `chart_of_accounts`, `financial_periods`.
- Posting RPCs (public wrapper → private impl): sales invoice (`create_sales_invoice_one_step`, `post_sales_invoice`, `cancel_sales_invoice`, `edit_posted_sales_invoice`), purchase invoice (`create_purchase_invoice_one_step`, `post_purchase_invoice`, `cancel_purchase_invoice`, `edit_posted_purchase_invoice`), returns (`post_sales_return`, `post_purchase_return`), treasury (`post_cash_document`, `post_cash_transfer`), payroll (`hr_post_payroll` + disbursement), journals (`create_journal_draft` → journal posting impl, `cancel_journal_draft`).
- Settlement: view `invoice_settlement_status`, RPC `invoice_settlement_for_branch`. Paid/returned/refunded/manual-pool helpers must stay consistent across branches.
- Control accounts (examples; verify against `chart_of_accounts`): customers/receivables `1200`, suppliers/payables `2100`, WIP `1310`, accrued manufacturing `2210`, scrap `7300`, payroll expense/payable around `6110`/`2220`. Confirm the actual mapping in the migration/COA before relying on a number.

## Reports that must stay correct

Any change to postings, COGS, valuation, or settlement can affect: trial balance, income statement, balance sheet, cash flow, inventory valuation, invoice registers, and party statements. For every such change, identify the affected reports/exports and re-check them.

## Invoice settlement rules

- A voucher may allocate only against posted invoices of the same party and currency.
- Allocation ≤ outstanding and ≤ voucher amount; total allocations must equal the voucher amount.
- Manual settlement pool is branch-scoped; do not widen it to organization scope.
- Credit limit is enforced at posting against the organization base currency; blocking is correct, not a bug.

## Required verification

- `npm run test:db` (accounting, settlement, returns, payroll, full-cost tests).
- `npm run check:payroll`, `npm run check:invoice-settlement`, `npm run check:credit-limits`, `npm run check:auto-post-derived-invoices`, `npm run check:posted-invoice-edit` as relevant, then `npm run check:all`.
- For any posted-document change, run the full create → approve → post → view/print/export path and the rejection cases (closed period, unbalanced, duplicate, over-allocation, credit limit).
- See `ms-factory-erp-architect/references/testing-and-qa.md`. Never invent `npm test`/`npm run lint`.

## Anti-patterns

- Editing or deleting a posted journal/invoice instead of reversing.
- Computing a journal in the browser and writing it directly.
- Using floating point for money or tax.
- "Fixing" a 0.01 difference by force-balancing instead of `needs_review`.
- Reversing an invoice journal from the generic journal screen (it would leave stock/settlement effects behind).
- Widening settlement visibility across branches.
