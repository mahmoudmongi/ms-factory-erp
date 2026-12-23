\pset pager off
\pset format aligned
select id,account_code,name_ar,name_en,account_type,normal_balance,parent_account_id,is_active,allow_posting
from public.chart_of_accounts
where account_code like '112%' or account_code='1120'
order by account_code;
select id,name_ar,account_id,currency_code from public.wallet_accounts order by name_ar;
