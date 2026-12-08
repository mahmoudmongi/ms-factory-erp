create or replace view public.cash_transfer_register
with (security_barrier=true, security_invoker=true) as
select
 ct.*,
 coalesce(sc.name_ar,sb.bank_name_ar,sw.name_ar) as source_name_ar,
 coalesce(sc.name_en,sb.bank_name_en,sw.name_en) as source_name_en,
 coalesce(dc.name_ar,dbank.bank_name_ar,dw.name_ar) as destination_name_ar,
 coalesce(dc.name_en,dbank.bank_name_en,dw.name_en) as destination_name_en,
 concat_ws(' ',ct.transfer_number,ct.reference_number,ct.notes,ct.currency_code,
   sc.name_ar,sc.name_en,sb.bank_name_ar,sb.bank_name_en,sw.name_ar,sw.name_en,
   dc.name_ar,dc.name_en,dbank.bank_name_ar,dbank.bank_name_en,dw.name_ar,dw.name_en) as search_text
from public.cash_transfers ct
left join public.cash_boxes sc on sc.id=ct.source_cash_box_id
left join public.bank_accounts sb on sb.id=ct.source_bank_account_id
left join public.wallet_accounts sw on sw.id=ct.source_wallet_account_id
left join public.cash_boxes dc on dc.id=ct.destination_cash_box_id
left join public.bank_accounts dbank on dbank.id=ct.destination_bank_account_id
left join public.wallet_accounts dw on dw.id=ct.destination_wallet_account_id
where private.has_any_permission(array['treasury.view','treasury.manage'],ct.branch_id);

revoke all on public.cash_transfer_register from anon,public;
grant select on public.cash_transfer_register to authenticated;
