\pset pager off
\pset format aligned
select set_config('request.jwt.claims',jsonb_build_object('sub',(select id from public.profiles where username='mahmoud.mongy' and is_active limit 1),'role','authenticated')::text,false);
select o.id org_id,o.name_ar org,b.id branch_id,b.name_ar branch from public.organizations o join public.branches b on b.organization_id=o.id order by o.created_at,b.created_at;
select * from public.dashboard_inventory_summary((select id from public.branches order by created_at limit 1));
select * from public.dashboard_core_display((select id from public.branches order by created_at limit 1));
select * from public.dashboard_financial_performance((select id from public.branches order by created_at limit 1),null,null);
select * from public.dashboard_treasury_display((select id from public.branches order by created_at limit 1));
select * from public.dashboard_receivables_display((select id from public.branches order by created_at limit 1),'2026-12-23');
