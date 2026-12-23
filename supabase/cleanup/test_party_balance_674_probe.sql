\pset pager off
\pset format aligned
select set_config('request.jwt.claims',jsonb_build_object('sub',(select id from public.profiles where username='mahmoud.mongy' and is_active limit 1),'role','authenticated')::text,false);
select p.name_ar,p.party_kind,b.balance
from public.party_balances((select organization_id from public.branches order by created_at limit 1),'2026-12-23') b
join public.parties p on p.id=b.party_id
where abs(b.balance)>0.005
order by b.balance desc;
