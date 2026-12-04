
drop policy if exists chart_accounts_select on public.chart_of_accounts;
create policy chart_accounts_select on public.chart_of_accounts for select to authenticated
using(private.has_org_permission(array['accounting.view','reports.view','treasury.view','treasury.manage','settings.manage'],organization_id));
drop policy if exists documents_select on public.documents;
create policy documents_select on public.documents for select to authenticated
using(private.has_any_permission(array['sales.view','sales.create','sales.post','purchases.view','purchases.create','purchases.receive','accounting.view','reports.view','treasury.view','treasury.manage'],branch_id));
drop policy if exists document_lines_select on public.document_lines;
create policy document_lines_select on public.document_lines for select to authenticated
using(exists(select 1 from public.documents d where d.id=document_lines.document_id
 and private.has_any_permission(array['sales.view','sales.create','sales.post','purchases.view','purchases.create','purchases.receive','accounting.view','reports.view','treasury.view','treasury.manage'],d.branch_id)));
drop policy if exists parties_select on public.parties;
create policy parties_select on public.parties for select to authenticated
using(private.has_org_permission(array['parties.view','sales.view','purchases.view','subcontracting.view','treasury.view','treasury.manage','reports.view','parties.manage'],organization_id));
drop policy if exists products_select on public.products;
create policy products_select on public.products for select to authenticated
using(private.has_org_permission(array['products.view','inventory.view','products.manage','sales.view','purchases.view','production.view','production.manage','subcontracting.view','subcontracting.manage','reports.view'],organization_id));
drop policy if exists warehouses_select on public.warehouses;
create policy warehouses_select on public.warehouses for select to authenticated
using(private.has_any_permission(array['warehouses.view','inventory.view','warehouses.manage','reports.view'],branch_id));
drop policy if exists stock_movements_select on public.stock_movements;
create policy stock_movements_select on public.stock_movements for select to authenticated
using(private.has_any_permission(array['inventory.view','reports.view'],branch_id));
drop policy if exists journals_select on public.journals;
create policy journals_select on public.journals for select to authenticated
using(private.has_any_permission(array['accounting.view','reports.view'],branch_id));
drop policy if exists journal_lines_select on public.journal_lines;
create policy journal_lines_select on public.journal_lines for select to authenticated
using(exists(select 1 from public.journals j where j.id=journal_lines.journal_id and private.has_any_permission(array['accounting.view','reports.view'],j.branch_id)));
drop policy if exists production_orders_select on public.production_orders;
create policy production_orders_select on public.production_orders for select to authenticated
using(private.has_any_permission(array['production.view','production.manage','reports.view'],branch_id));
drop policy if exists production_receipts_select on public.production_receipts;
create policy production_receipts_select on public.production_receipts for select to authenticated
using(exists(select 1 from public.production_orders o where o.id=production_receipts.production_order_id and private.has_any_permission(array['production.view','production.manage','reports.view'],o.branch_id)));
drop policy if exists subcontract_jobs_select on public.subcontract_jobs;
create policy subcontract_jobs_select on public.subcontract_jobs for select to authenticated
using(private.has_any_permission(array['subcontracting.view','subcontracting.manage','reports.view'],branch_id));
drop policy if exists subcontract_receipts_select on public.subcontract_job_receipts;
create policy subcontract_receipts_select on public.subcontract_job_receipts for select to authenticated
using(exists(select 1 from public.subcontract_jobs j where j.id=subcontract_job_receipts.subcontract_job_id and private.has_any_permission(array['subcontracting.view','subcontracting.manage','reports.view'],j.branch_id)));
drop policy if exists subcontract_costs_select on public.subcontract_job_costs;
create policy subcontract_costs_select on public.subcontract_job_costs for select to authenticated
using(exists(select 1 from public.subcontract_jobs j where j.id=subcontract_job_costs.subcontract_job_id and private.has_any_permission(array['subcontracting.view','subcontracting.manage','accounting.view','reports.view'],j.branch_id)));
