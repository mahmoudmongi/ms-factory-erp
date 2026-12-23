\pset pager off
\pset format aligned
select cb.account_code,cb.name_ar,
 round(sum(case when c.document_type='receipt' then c.amount else 0 end),2) as receipts,
 round(sum(case when c.document_type='payment' then c.amount else 0 end),2) as payments,
 round(sum(case when c.document_type='receipt' then c.amount else -c.amount end),2) as net,
 count(c.id) as docs
from public.cash_boxes cb left join public.cash_documents c on c.cash_box_id=cb.id
group by cb.id order by cb.account_code;
\pset format aligned
select ba.bank_code,
 round(sum(case when c.document_type='receipt' then c.amount else 0 end),2) as receipts,
 round(sum(case when c.document_type='payment' then c.amount else 0 end),2) as payments,
 round(sum(case when c.document_type='receipt' then c.amount else -c.amount end),2) as net,
 count(c.id) as docs
from public.bank_accounts ba left join public.cash_documents c on c.bank_account_id=ba.id
group by ba.id order by ba.bank_code;
\echo '=== cash box docs samples ==='
select cb.account_code,c.document_number,c.document_date,c.document_type,c.amount,c.notes
from public.cash_documents c join public.cash_boxes cb on cb.id=c.cash_box_id
where cb.account_code in ('MGR-CASH-2','MGR-CASH-3','MGR-CASH-4')
order by c.document_date desc limit 30;
