\pset pager off
\pset format aligned
select set_config('request.jwt.claims',jsonb_build_object('sub',(select id from public.profiles where username='mahmoud.mongy' and is_active limit 1),'role','authenticated')::text,false);
select metrics from public.report_workflow_display((select id from public.branches order by created_at limit 1),'inventory',null,null,now(),'EGP');
select round(sum(quantity_on_hand),2) qty,round(sum(inventory_value),2) movement_value from public.inventory_branch_balances((select id from public.branches order by created_at limit 1),now());
select round(sum(quantity_on_hand),2) qty,round(sum(inventory_value),2) layer_value from public.inventory_valuation where branch_id=(select id from public.branches order by created_at limit 1);
