-- Read-only diagnostic for report consistency on Test (no writes).
-- Run through Test SQL Read workflow only.
select set_config('request.jwt.claim.sub', coalesce((select ur.user_id::text from public.user_roles ur join public.roles r on r.id=ur.role_id where r.code in ('admin','super_admin') order by (r.code='super_admin') desc limit 1), (select id::text from public.profiles limit 1)), false);
select set_config('request.jwt.claim.role', 'authenticated', false);
with b as (
  select id, organization_id from public.branches
  order by created_at nulls last limit 1
), gl as (
  select jl.account_code, sum(jl.debit - jl.credit) as balance
  from public.journals j
  join public.journal_lines jl on jl.journal_id = j.id
  cross join b
  where j.branch_id = b.id and j.status = 'posted'
  group by jl.account_code
), vals as (
  select 'branch' k, b.id::text v from b
  union all
  select 'profitability_metrics', (select metrics::text from public.report_operational_finance_display((select id from b),'profitability',null,null))
  union all
  select 'profitability_rows_count', (select jsonb_array_length(rows)::text from public.report_operational_finance_display((select id from b),'profitability',null,null))
  union all
  select 'profitability_rows_summary', (select jsonb_build_object('revenue',sum((x->>'revenue_base')::numeric),'cost',sum((x->>'cost_base')::numeric),'profit',sum((x->>'profit_base')::numeric),'n',count(*))::text
    from jsonb_array_elements((select rows from public.report_operational_finance_display((select id from b),'profitability',null,null))) e(x))
  union all
  select 'profitability_table', (select jsonb_build_object('metrics',metrics,'rows',jsonb_array_length(rows))::text
    from public.report_table_display((select id from b),'profitability',null,null,current_date,null,null,now(),'EGP'))
  union all
  select 'ar_aging_metrics', (select jsonb_build_object('metrics',metrics,'rows',rows)::text
    from public.report_invoice_aging_display((select id from b),'sales_invoice',current_date))
  union all
  select 'invoice_remaining_125_138_139', (select jsonb_agg(jsonb_build_object('doc',document_number,'remaining',remaining_base) order by document_number)::text
    from public.report_invoice_remaining((select id from b),'sales_invoice',current_date)
    where document_number in ('125','138','139'))
  union all
  select 'invoice_allocations_metrics', (select metrics::text from public.report_cash_settlement_display((select id from b),'invoiceAllocations',null,null))
  union all
  select 'party_aging_metrics', (select metrics::text from public.report_party_aging_display((select id from b),current_date))
  union all
  select 'dashboard_receivables', (select result::text from public.dashboard_receivables_display((select id from b),current_date))
  union all
  select 'dashboard_party_balance_totals', (select row_to_json(t)::text from public.dashboard_party_balance_totals((select organization_id from b),current_date) t)
  union all
  select 'gl_1200_2100', (select jsonb_build_object('1200',(select balance from gl where account_code='1200'),'2100',(select balance from gl where account_code='2100'))::text)
  union all
  select 'party_balances_sum', (select jsonb_build_object('positive',sum(case when balance>0 then balance else 0 end),'negative',sum(case when balance<0 then -balance else 0 end))::text
    from public.party_balances((select organization_id from b),current_date))
  union all
  select 'dashboard_inventory_summary', (select row_to_json(t)::text from public.dashboard_inventory_summary((select id from b)) t)
  union all
  select 'inventory_report', (select jsonb_build_object('metrics',metrics,'sum_rows',(select sum((x->>'inventory_value')::numeric) from jsonb_array_elements(rows) e(x)),'neg_rows',(select count(*) from jsonb_array_elements(rows) e(x) where (x->>'quantity_on_hand')::numeric<0))::text
    from public.report_workflow_display((select id from b),'inventory',null,null,current_date::timestamptz,'EGP'))
  union all
  select 'gl_stock_accounts', (select jsonb_build_object('1300',(select balance from gl where account_code='1300'),'1320',(select balance from gl where account_code='1320'),'1330',(select balance from gl where account_code='1330'),'1390',(select balance from gl where account_code='1390'),'sum',(select coalesce(sum(balance),0) from gl where account_code in ('1300','1320','1330','1390')))::text)
  union all
  select 'dashboard_operational', (select metrics::text from public.dashboard_operational_display((select id from b),null,null))
  union all
  select 'production_receipts_sum', (select jsonb_build_object('count',count(*),'accepted',sum(r.accepted_quantity),'value',sum(r.received_quantity*r.unit_cost))::text from public.subcontract_job_receipts r join public.subcontract_jobs j on j.id=r.subcontract_job_id cross join b where j.branch_id=b.id)
  union all
  select 'subcontract_movements_sum', (select jsonb_build_object('count',count(*),'qty',sum(sm.quantity_in),'value',sum(sm.quantity_in*sm.unit_cost))::text from public.stock_movements sm cross join b where sm.branch_id=b.id and sm.movement_type='subcontract_receipt')
  union all
  select 'sales_report_metrics', (select metrics::text from public.report_operational_finance_display((select id from b),'sales',null,null))
  union all
  select 'dashboard_finance_metrics', (select metrics::text from public.dashboard_finance_display((select id from b),null,null,false))
  union all
  select 'income_statement_metrics', (select metrics::text from public.accounting_statement_display((select id from b),'1900-01-01',current_date,'income_statement'))
  union all
  select 'gl_revenue_5100_4110_4190', (select jsonb_build_object('4100',(select balance from gl where account_code='4100'),'4110',(select balance from gl where account_code='4110'),'5100',(select balance from gl where account_code='5100'),'4190',(select balance from gl where account_code='4190'))::text)
)
select k, v from vals order by k;
