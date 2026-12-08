-- Read-only, RLS-invoker treasury register projections.
create or replace view public.cash_voucher_register
with (security_barrier=true, security_invoker=true) as
select
 cd.id,cd.organization_id,cd.branch_id,cd.document_type,cd.document_number,cd.document_date,
 cd.party_id,p.party_code,p.name_ar as party_name_ar,p.name_en as party_name_en,
 cd.payment_method,cd.cash_box_id,cd.bank_account_id,cd.wallet_account_id,
 cd.currency_code,cd.exchange_rate,cd.amount,cd.reference_number,cd.notes,cd.status,
 cd.journal_id,cd.posted_at,
 concat_ws(' ',cd.document_number,cd.reference_number,cd.notes,cd.currency_code,p.party_code,p.name_ar,p.name_en) as search_text
from public.cash_documents cd
left join public.parties p on p.id=cd.party_id
where private.has_any_permission(array['treasury.view','treasury.manage','reports.view'],cd.branch_id);

create or replace view public.cash_invoice_allocation_reservations
with (security_barrier=true, security_invoker=true) as
select cd.branch_id,a.invoice_document_id,
       sum(a.allocated_amount)::numeric(20,4) as reserved_amount
from public.cash_document_allocations a
join public.cash_documents cd on cd.id=a.cash_document_id
where cd.status in ('draft','approved','posted')
 and private.has_any_permission(array['treasury.view','treasury.manage','reports.view'],cd.branch_id)
group by cd.branch_id,a.invoice_document_id;

revoke all on public.cash_voucher_register,public.cash_invoice_allocation_reservations from anon,public;
grant select on public.cash_voucher_register,public.cash_invoice_allocation_reservations to authenticated;
