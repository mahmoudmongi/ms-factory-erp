\pset pager off
\pset format aligned
select set_config('request.jwt.claims',jsonb_build_object('sub',(select id from public.profiles where username='mahmoud.mongy' and is_active limit 1),'role','authenticated')::text,false);
select i.document_number,i.document_type,p.name_ar,i.document_date,i.invoice_total,i.remaining,i.exchange_rate
from public.dashboard_invoice_outstanding((select id from public.branches order by created_at limit 1),'2026-12-23') i
left join public.parties p on p.id=i.party_id
where abs(i.remaining*coalesce(nullif(i.exchange_rate,0),1)-674.98)<0.05
   or abs(i.remaining*coalesce(nullif(i.exchange_rate,0),1)+674.98)<0.05
order by i.document_type,i.document_number;
select d.document_number,count(*) from public.documents d
where d.branch_id=(select id from public.branches order by created_at limit 1)
 and d.document_type='sales_invoice' and d.status='posted'
group by d.document_number having count(*)>1;
select count(*) filter(where document_type='sales_invoice') sales,count(*) filter(where document_type='purchase_invoice') purchases
from public.documents where branch_id=(select id from public.branches order by created_at limit 1) and status='posted';
