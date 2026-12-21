-- Display/report RPCs created after the anon hardening migrations inherited
-- PostgreSQL's default EXECUTE grant to PUBLIC, so `anon` could invoke them.
-- They are SECURITY INVOKER and depend on tables anon cannot read, so no data
-- leaked, but the project invariant is that no application routine is
-- executable by anon. Revoke PUBLIC/anon and keep authenticated and service_role access
-- explicit (these routines previously relied on the PUBLIC grant only).
revoke execute on function public.accounting_cash_flow_display(p_branch_id uuid, p_start_date date, p_end_date date) from public, anon;
grant execute on function public.accounting_cash_flow_display(p_branch_id uuid, p_start_date date, p_end_date date) to authenticated, service_role;
revoke execute on function public.accounting_cost_center_display(p_branch_id uuid, p_start_date date, p_end_date date) from public, anon;
grant execute on function public.accounting_cost_center_display(p_branch_id uuid, p_start_date date, p_end_date date) to authenticated, service_role;
revoke execute on function public.accounting_journal_display(p_branch_id uuid, p_journal_ids uuid[]) from public, anon;
grant execute on function public.accounting_journal_display(p_branch_id uuid, p_journal_ids uuid[]) to authenticated, service_role;
revoke execute on function public.accounting_statement_display(p_branch_id uuid, p_start_date date, p_end_date date, p_statement_type text) from public, anon;
grant execute on function public.accounting_statement_display(p_branch_id uuid, p_start_date date, p_end_date date, p_statement_type text) to authenticated, service_role;
revoke execute on function public.accounting_workspace_display(p_branch_id uuid, p_start_date date, p_end_date date, p_statement_type text) from public, anon;
grant execute on function public.accounting_workspace_display(p_branch_id uuid, p_start_date date, p_end_date date, p_statement_type text) to authenticated, service_role;
revoke execute on function public.dashboard_cash_history(p_branch_id uuid, p_to_date date) from public, anon;
grant execute on function public.dashboard_cash_history(p_branch_id uuid, p_to_date date) to authenticated, service_role;
revoke execute on function public.dashboard_core_display(p_branch_id uuid) from public, anon;
grant execute on function public.dashboard_core_display(p_branch_id uuid) to authenticated, service_role;
revoke execute on function public.dashboard_document_activity(p_branch_id uuid, p_from_date date, p_to_date date) from public, anon;
grant execute on function public.dashboard_document_activity(p_branch_id uuid, p_from_date date, p_to_date date) to authenticated, service_role;
revoke execute on function public.dashboard_drilldown_display(p_branch_id uuid, p_key text, p_from date, p_to date) from public, anon;
grant execute on function public.dashboard_drilldown_display(p_branch_id uuid, p_key text, p_from date, p_to date) to authenticated, service_role;
revoke execute on function public.dashboard_finance_display(p_branch_id uuid, p_from_date date, p_to_date date, p_include_rankings boolean) from public, anon;
grant execute on function public.dashboard_finance_display(p_branch_id uuid, p_from_date date, p_to_date date, p_include_rankings boolean) to authenticated, service_role;
revoke execute on function public.dashboard_financial_performance(p_branch_id uuid, p_from_date date, p_to_date date) from public, anon;
grant execute on function public.dashboard_financial_performance(p_branch_id uuid, p_from_date date, p_to_date date) to authenticated, service_role;
revoke execute on function public.dashboard_invoice_aging(p_branch_id uuid, p_as_of_date date) from public, anon;
grant execute on function public.dashboard_invoice_aging(p_branch_id uuid, p_as_of_date date) to authenticated, service_role;
revoke execute on function public.dashboard_operational_display(p_branch_id uuid, p_from_date date, p_to_date date) from public, anon;
grant execute on function public.dashboard_operational_display(p_branch_id uuid, p_from_date date, p_to_date date) to authenticated, service_role;
revoke execute on function public.dashboard_party_balance_totals(p_organization_id uuid, p_as_of_date date) from public, anon;
grant execute on function public.dashboard_party_balance_totals(p_organization_id uuid, p_as_of_date date) to authenticated, service_role;
revoke execute on function public.dashboard_receivables_display(p_branch_id uuid, p_as_of_date date) from public, anon;
grant execute on function public.dashboard_receivables_display(p_branch_id uuid, p_as_of_date date) to authenticated, service_role;
revoke execute on function public.dashboard_recent_document_display(p_branch_id uuid, p_document_ids uuid[]) from public, anon;
grant execute on function public.dashboard_recent_document_display(p_branch_id uuid, p_document_ids uuid[]) to authenticated, service_role;
revoke execute on function public.dashboard_treasury_display(p_branch_id uuid) from public, anon;
grant execute on function public.dashboard_treasury_display(p_branch_id uuid) to authenticated, service_role;
revoke execute on function public.financial_budget_display(p_budget_id uuid) from public, anon;
grant execute on function public.financial_budget_display(p_budget_id uuid) to authenticated, service_role;
revoke execute on function public.purchase_invoice_display(p_branch_id uuid, p_ids uuid[], p_include_costs boolean) from public, anon;
grant execute on function public.purchase_invoice_display(p_branch_id uuid, p_ids uuid[], p_include_costs boolean) to authenticated, service_role;
revoke execute on function public.purchase_invoice_register_display(p_branch_id uuid, p_ids uuid[]) from public, anon;
grant execute on function public.purchase_invoice_register_display(p_branch_id uuid, p_ids uuid[]) to authenticated, service_role;
revoke execute on function public.report_account_ledger_display(p_branch_id uuid, p_account_ref text, p_from date, p_to date) from public, anon;
grant execute on function public.report_account_ledger_display(p_branch_id uuid, p_account_ref text, p_from date, p_to date) to authenticated, service_role;
revoke execute on function public.report_cash_flow_display(p_branch_id uuid, p_start_date date, p_end_date date) from public, anon;
grant execute on function public.report_cash_flow_display(p_branch_id uuid, p_start_date date, p_end_date date) to authenticated, service_role;
revoke execute on function public.report_cash_settlement_display(p_branch_id uuid, p_kind text, p_from date, p_to date) from public, anon;
grant execute on function public.report_cash_settlement_display(p_branch_id uuid, p_kind text, p_from date, p_to date) to authenticated, service_role;
revoke execute on function public.report_invoice_aging_display(p_branch_id uuid, p_document_type text, p_as_of date) from public, anon;
grant execute on function public.report_invoice_aging_display(p_branch_id uuid, p_document_type text, p_as_of date) to authenticated, service_role;
revoke execute on function public.report_operational_finance_display(p_branch_id uuid, p_kind text, p_from date, p_to date) from public, anon;
grant execute on function public.report_operational_finance_display(p_branch_id uuid, p_kind text, p_from date, p_to date) to authenticated, service_role;
revoke execute on function public.report_party_aging_display(p_branch_id uuid, p_as_of date) from public, anon;
grant execute on function public.report_party_aging_display(p_branch_id uuid, p_as_of date) to authenticated, service_role;
revoke execute on function public.report_party_aging_summary(p_branch_id uuid, p_as_of date) from public, anon;
grant execute on function public.report_party_aging_summary(p_branch_id uuid, p_as_of date) to authenticated, service_role;
revoke execute on function public.report_table_display(p_branch_id uuid, p_kind text, p_from date, p_to date, p_as_of date, p_from_ts timestamp with time zone, p_to_ts timestamp with time zone, p_as_of_ts timestamp with time zone, p_currency text, p_ids text[], p_totals_only boolean) from public, anon;
grant execute on function public.report_table_display(p_branch_id uuid, p_kind text, p_from date, p_to date, p_as_of date, p_from_ts timestamp with time zone, p_to_ts timestamp with time zone, p_as_of_ts timestamp with time zone, p_currency text, p_ids text[], p_totals_only boolean) to authenticated, service_role;
revoke execute on function public.report_workflow_display(p_branch_id uuid, p_kind text, p_from timestamp with time zone, p_to timestamp with time zone, p_as_of timestamp with time zone, p_currency text) from public, anon;
grant execute on function public.report_workflow_display(p_branch_id uuid, p_kind text, p_from timestamp with time zone, p_to timestamp with time zone, p_as_of timestamp with time zone, p_currency text) to authenticated, service_role;
revoke execute on function public.treasury_invoice_picker_display(p_branch_id uuid, p_invoice_ids uuid[], p_open_only boolean, p_limit integer, p_offset integer) from public, anon;
grant execute on function public.treasury_invoice_picker_display(p_branch_id uuid, p_invoice_ids uuid[], p_open_only boolean, p_limit integer, p_offset integer) to authenticated, service_role;
revoke execute on function public.treasury_statement_display(p_branch_id uuid, p_account_id uuid, p_from date, p_to date) from public, anon;
grant execute on function public.treasury_statement_display(p_branch_id uuid, p_account_id uuid, p_from date, p_to date) to authenticated, service_role;
