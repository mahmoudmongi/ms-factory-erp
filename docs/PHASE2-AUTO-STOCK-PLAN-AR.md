-- DRAFT (for review) — Phase 2 requirements from product decisions:
-- 1) Journals created automatically must be POSTED immediately (no manual posting step in the intended flow).
-- 2) Sales/Purchase invoices: checkbox "Record as delivery/receipt note immediately on save" (default ON).
--    - When ON and executing/saving as final action: record stock movement (outbound sales / inbound purchase)
--      AND post invoice + posted journals in the same transaction.
--    - When OFF or when the invoice remains a draft: do NOT affect balances/stock.
-- 3) Editing posted invoices at any time: create a comprehensive reversing journal entry and reapply new journal
--    (and update related balances/movements as designed). This requires careful design and is NOT fully specified here.
--
-- This file is a draft outline. Implementers must:
-- - Review existing impls: private.create_sales_invoice_one_step_impl, private.create_purchase_invoice_one_step_impl,
--   private.post_sales_invoice_impl, private.post_purchase_invoice_impl, and related journal helpers.
-- - Apply changes on Supabase QA (development-next) only, never production/main without approval.
-- - Test rollback paths and RLS/permissions.

BEGIN;

-- Example shape (NOT executed logic shown here): extend one-step RPCs to accept p_auto_stock_effect boolean DEFAULT true.
-- If p_auto_stock_effect is false, the flow should create a draft invoice only (no stock, no post) OR follow an explicit
-- "draft-only" path defined by business rules. Current one-step functions always approve/create receipt/delivery and post invoice.
--
-- TODO:
--   ALTER FUNCTION signatures (private + public wrappers) to add p_auto_stock_effect boolean DEFAULT true
--   In create_sales_invoice_one_step_impl:
--     - if p_auto_stock_effect:
--         keep current behavior BUT ensure journal posting is explicit POSTED (see post_*_invoice_impl)
--     - else:
--         create draft trade docs/allocations as needed BUT do not post delivery/receipt, do not post invoice, do not move stock
--         (define exact draft shape consistent with UI "draft" state)
--   In create_purchase_invoice_one_step_impl: mirror the above for receipts/inbound.
--
-- TODO (journals posted immediately):
--   Audit private.post_sales_invoice_impl / private.post_purchase_invoice_impl and any helpers that insert into journals/journal_lines.
--   Ensure they set status='posted' (or equivalent) and perform all required validations in the same transaction.
--   Remove/disable any UI "Post journal" workflow that conflicts, or clearly document the new flow.

-- TODO (edit posted invoices -> comprehensive reversal):
--   Define: "comprehensive reversing journal" means reverse ALL journal lines of the original posted invoice journal(s)
--   in a new posted reversal journal, then post the adjusted invoice journals per new lines/amounts.
--   Also define impact on stock movements if invoice lines/prices change after stock was posted (often not allowed without
--   stock adjustments; requires product decision). Add constraints/RPCs accordingly.

COMMIT;

-- End draft. Invoices side (frontend) changes already stubbed:
-- - SalesInvoicePage: oneStepDraft.auto_stock_effect + checkbox above warehouse (default true). Must pass p_auto_stock_effect to RPC.
-- - PurchaseInvoicePage: needs same checkbox + pass-through to create_purchase_invoice_one_step.