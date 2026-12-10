-- Product images ride on the existing document_attachments system (private
-- bucket ms-factory-attachments, create/finalize/delete RPCs, signed URLs):
-- entity_type 'product' resolves the organization from the product and the
-- branch from its default warehouse (falling back to the caller's branch),
-- viewable by anyone who can see products/inventory/invoices, manageable by
-- products.manage. One uploaded attachment per product acts as its image
-- (the latest uploaded one wins in the UI; replacing deletes the previous).
alter table public.document_attachments
  drop constraint document_attachments_entity_type_check;

alter table public.document_attachments
  add constraint document_attachments_entity_type_check
  check (entity_type = any (array[
    'trade_document','cash_document','cash_transfer','bank_reconciliation',
    'sales_return','purchase_return','sales_delivery','purchase_receipt',
    'production_order','production_receipt','subcontract_job',
    'subcontract_job_receipt','production_rework_order','quality_inspection',
    'journal','hr_employee','financial_budget','product'
  ]));

create or replace function private.resolve_document_attachment_scope(p_entity_type text, p_entity_id uuid)
 returns table(organization_id uuid, branch_id uuid, view_permissions text[], manage_permission text)
 language plpgsql
 security definer
 set search_path to 'public', 'private', 'pg_temp'
as $function$
begin
 if p_entity_id is null then raise exception 'Attachment entity is required' using errcode='22023'; end if;
 case p_entity_type
  when 'trade_document' then
   return query
   select d.organization_id,d.branch_id,
    case when d.document_type like 'sales%' then
      array['sales.view','sales.create','sales.post','accounting.view','reports.view','treasury.view','treasury.manage']::text[]
     else
      array['purchases.view','purchases.create','purchases.receive','purchases.post','accounting.view','reports.view','treasury.view','treasury.manage']::text[]
    end,
    case when d.document_type like 'sales%' then 'sales.create' else 'purchases.create' end
   from public.documents d
   where d.id=p_entity_id and d.document_type in(
    'sales_invoice','purchase_invoice','sales_order','purchase_order','sales_return','purchase_return'
   );
  when 'cash_document' then
   return query select d.organization_id,d.branch_id,
    array['treasury.view','treasury.manage','reports.view']::text[],'treasury.manage'::text
   from public.cash_documents d where d.id=p_entity_id;
  when 'cash_transfer' then
   return query select d.organization_id,d.branch_id,
    array['treasury.view','treasury.manage']::text[],'treasury.manage'::text
   from public.cash_transfers d where d.id=p_entity_id;
  when 'bank_reconciliation' then
   return query select b.organization_id,b.branch_id,
    array['treasury.view','treasury.manage']::text[],'treasury.manage'::text
   from public.bank_reconciliations r join public.bank_accounts b on b.id=r.bank_account_id
   where r.id=p_entity_id;
  when 'sales_return' then
   return query select r.organization_id,r.branch_id,
    array['sales.view','sales.create','sales.post','reports.view']::text[],'sales.create'::text
   from public.sales_returns r where r.id=p_entity_id;
  when 'purchase_return' then
   return query select r.organization_id,r.branch_id,
    array['purchases.view','purchases.create','purchases.post','reports.view']::text[],'purchases.create'::text
   from public.purchase_returns r where r.id=p_entity_id;
  when 'sales_delivery' then
   return query select d.organization_id,d.branch_id,
    array['sales.view','sales.create','sales.post']::text[],'sales.create'::text
   from public.sales_deliveries d where d.id=p_entity_id;
  when 'purchase_receipt' then
   return query select r.organization_id,r.branch_id,
    array['purchases.view','purchases.create','purchases.receive','purchases.post']::text[],'purchases.receive'::text
   from public.purchase_receipts r where r.id=p_entity_id;
  when 'production_order' then
   return query select o.organization_id,o.branch_id,
    array['production.view','production.manage','reports.view']::text[],'production.manage'::text
   from public.production_orders o where o.id=p_entity_id;
  when 'production_receipt' then
   return query select o.organization_id,o.branch_id,
    array['production.view','production.manage','reports.view']::text[],'production.manage'::text
   from public.production_receipts r join public.production_orders o on o.id=r.production_order_id
   where r.id=p_entity_id;
  when 'subcontract_job' then
   return query select j.organization_id,j.branch_id,
    array['subcontracting.view','subcontracting.manage','reports.view']::text[],'subcontracting.manage'::text
   from public.subcontract_jobs j where j.id=p_entity_id;
  when 'subcontract_job_receipt' then
   return query select j.organization_id,j.branch_id,
    array['subcontracting.view','subcontracting.manage','reports.view']::text[],'subcontracting.manage'::text
   from public.subcontract_job_receipts r join public.subcontract_jobs j on j.id=r.subcontract_job_id
   where r.id=p_entity_id;
  when 'production_rework_order' then
   return query select r.organization_id,r.branch_id,
    array['quality.view']::text[],'quality.rework.manage'::text
   from public.production_rework_orders r where r.id=p_entity_id;
  when 'quality_inspection' then
   return query select q.organization_id,q.branch_id,
    array['quality.view']::text[],'quality.inspect'::text
   from public.quality_inspections q where q.id=p_entity_id;
  when 'journal' then
   return query select j.organization_id,j.branch_id,
    array['accounting.view','reports.view']::text[],'accounting.journal.create'::text
   from public.journals j where j.id=p_entity_id;
  when 'hr_employee' then
   return query select e.organization_id,e.branch_id,
    array['hr.view','hr.manage']::text[],'hr.manage'::text
   from public.hr_employees e where e.id=p_entity_id;
  when 'financial_budget' then
   return query select b.organization_id,b.branch_id,
    array['accounting.view','reports.view','accounting.budget.manage','accounting.budget.approve','accounting.budget.close']::text[],
    'accounting.budget.manage'::text
   from public.financial_budgets b where b.id=p_entity_id;
  when 'product' then
   return query select p.organization_id,
    coalesce(w.branch_id, private.current_user_branch_id()),
    array['products.view','products.manage','warehouses.view','inventory.view','sales.view','sales.create','sales.post','purchases.view','purchases.create','purchases.receive','purchases.post','accounting.view','reports.view']::text[],
    'products.manage'::text
   from public.products p
   left join public.warehouses w on w.id=p.default_warehouse_id
   where p.id=p_entity_id;
  else
   raise exception 'Unsupported attachment entity type' using errcode='22023';
 end case;
 if not found then raise exception 'Attachment entity was not found' using errcode='P0002'; end if;
end;
$function$;

create index if not exists document_attachments_entity_status_idx
  on public.document_attachments (entity_type, entity_id, status, created_at desc);
