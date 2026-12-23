\pset pager off
\pset format aligned
select p.id,p.name_ar,p.party_kind,b.balance
from public.parties p join public.party_balances((select organization_id from public.branches order by created_at limit 1),current_date) b on b.party_id=p.id
where p.name_ar ilike '%Hook%' or p.name_ar ilike '%هوك%'
order by b.balance;
select p.name_ar,b.balance from public.parties p join public.party_balances((select organization_id from public.branches order by created_at limit 1),current_date) b on b.party_id=p.id
where abs(b.balance)>0.005 order by b.balance limit 10;
