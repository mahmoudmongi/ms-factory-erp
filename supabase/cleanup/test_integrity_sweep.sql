\pset pager off
\echo '=== MGR-ADJ-MANAGER-FINAL lines ==='
select l.account_code, left(coalesce(l.description,''),45) as descr, round(l.debit,2) as dr, round(l.credit,2) as cr
from public.journal_lines l join public.journals j on j.id=l.journal_id
where j.journal_number = 'MGR-ADJ-MANAGER-FINAL' order by l.account_code;

\echo '=== full description ==='
select journal_number, description from public.journals where journal_number = 'MGR-ADJ-MANAGER-FINAL';

\echo '=== production orders (Armani / last) ==='
select po.order_number, po.status, po.planned_quantity, po.accepted_quantity, po.rejected_quantity,
       p.name_ar, po.created_at::date
from public.production_orders po join public.products p on p.id=po.product_id
order by po.created_at desc limit 8;

\echo '=== subcontract jobs open ==='
select count(*) filter (where status <> 'completed') as open_jobs, count(*) as total
from public.subcontract_jobs;
