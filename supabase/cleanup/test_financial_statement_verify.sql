\pset pager off
\pset format aligned
select set_config('request.jwt.claims',jsonb_build_object('sub',(select id from public.profiles where username='mahmoud.mongy' and is_active limit 1),'role','authenticated')::text,false);
select account_code,account_name_ar,account_type,period_debit,period_credit,closing_debit,closing_credit
from public.accounting_financial_statement((select id from public.branches order by created_at limit 1),'2025-01-01','2026-12-23','income_statement')
order by account_code;
select account_code,account_name_ar,account_type,period_debit,period_credit,closing_debit,closing_credit
from public.accounting_financial_statement((select id from public.branches order by created_at limit 1),'2025-01-01','2026-12-23','balance_sheet')
order by account_code;
select round(sum(period_debit),2) debit,round(sum(period_credit),2) credit,round(sum(period_debit-period_credit),2) diff
from public.accounting_financial_statement((select id from public.branches order by created_at limit 1),'2025-01-01','2026-12-23','trial_balance');
