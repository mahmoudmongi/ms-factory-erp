-- invoice_settlement_for_branch must preserve the view's effective semantics
-- for narrow-role users: invoice_settlement_status runs with owner rights on
-- its underlying tables (manual pools from journal_lines, voucher sums from
-- cash_documents), filtered per user only by the final has_any_permission
-- predicates. As SECURITY INVOKER (20261215130000) a sales-only user loses
-- the manual-pool allocation entirely (journal_lines RLS requires
-- accounting.view/reports.view), understating paid amounts in registers and
-- the treasury picker. Switch to SECURITY DEFINER (search_path already
-- pinned to '' and every reference schema-qualified) while keeping the
-- auth + broad permission gate and the per-type permission filter inside,
-- so row visibility is unchanged and only the aggregate computation runs
-- with owner rights — exactly like the view it replaces.
-- Narrow-role parity is asserted in tests/db/settlement-rpc.test.mjs.

alter function public.invoice_settlement_for_branch(uuid,uuid,uuid[],boolean,integer,integer)
  security definer;
