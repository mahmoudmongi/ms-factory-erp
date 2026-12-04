
-- Per-user, per-branch module access overrides. Role grants remain the default
-- unless an explicit module override exists for the user and branch.
create table public.user_module_access (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  branch_id uuid references public.branches(id) on delete cascade,
  module_code text not null check (module_code in
    ('dashboard','sales','purchases','parties','products','warehouses','inventory',
     'production','subcontracting','accounting','treasury','reports','users','settings')),
  access_level text not null check (access_level in ('none','read','write')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index user_module_access_scope_uq
  on public.user_module_access(user_id, coalesce(branch_id,'00000000-0000-0000-0000-000000000000'::uuid), module_code);
create index user_module_access_user_idx on public.user_module_access(user_id,branch_id);
alter table public.user_module_access enable row level security;
create policy user_module_access_select on public.user_module_access for select to authenticated
using (private.has_permission('users.manage'));
revoke all on public.user_module_access from public,anon,authenticated;
grant select on public.user_module_access to authenticated;

insert into public.permissions(code,description_ar,description_en)
values
 ('parties.view','عرض العملاء والموردين','View customers and suppliers'),
 ('products.view','عرض الأصناف','View products'),
 ('warehouses.view','عرض المخازن','View warehouses'),
 ('production.view','عرض التصنيع الداخلي','View in-house manufacturing'),
 ('subcontracting.view','عرض التصنيع لدى الغير','View subcontracting'),
 ('treasury.view','عرض الخزينة والبنوك','View treasury and banks'),
 ('users.view','عرض المستخدمين والصلاحيات','View users and permissions'),
 ('settings.view','عرض الإعدادات','View settings')
on conflict (code) do nothing;

create or replace function private.has_permission(p_code text, p_branch_id uuid default null)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_user uuid := (select auth.uid());
  v_module text := split_part(p_code,'.',1);
  v_access text;
begin
  if v_user is null or not exists (
    select 1 from public.profiles pr where pr.id=v_user and pr.is_active
  ) then return false; end if;
  if p_branch_id is not null and not exists (
    select 1 from public.user_branch_access uba where uba.user_id=v_user and uba.branch_id=p_branch_id
  ) then return false; end if;

  select uma.access_level into v_access
  from public.user_module_access uma
  where uma.user_id=v_user and uma.module_code=v_module
    and (uma.branch_id is null or uma.branch_id=p_branch_id)
  order by (uma.branch_id is not null) desc
  limit 1;

  if v_access is not null then
    if v_access='none' then return false; end if;
    if v_access='write' then return true; end if;
    return p_code = v_module || '.view';
  end if;

  return exists (
    select 1
    from public.user_roles ur
    join public.role_permissions rp on rp.role_id=ur.role_id
    join public.permissions pe on pe.id=rp.permission_id
    where ur.user_id=v_user and pe.code=p_code
  );
end;
$function$;

create or replace function private.has_any_permission(p_codes text[], p_branch_id uuid default null)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select exists (
    select 1 from unnest(coalesce(p_codes,'{}'::text[])) c(code)
    where private.has_permission(c.code,p_branch_id)
  );
$function$;

create or replace function private.has_org_permission(p_codes text[], p_organization_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select exists (
    select 1 from public.branches b
    join public.user_branch_access uba on uba.branch_id=b.id and uba.user_id=(select auth.uid())
    where b.organization_id=p_organization_id
      and exists (
        select 1 from unnest(coalesce(p_codes,'{}'::text[])) c(code)
        where private.has_permission(c.code,b.id)
      )
  );
$function$;

-- Master data read scopes.
drop policy if exists parties_select on public.parties;
create policy parties_select on public.parties for select to authenticated
using (private.has_org_permission(array['parties.view','sales.view','purchases.view','subcontracting.view','parties.manage'],organization_id));

drop policy if exists products_select on public.products;
create policy products_select on public.products for select to authenticated
using (private.has_org_permission(array['products.view','inventory.view','products.manage','sales.view','purchases.view','production.view','production.manage','subcontracting.view','subcontracting.manage'],organization_id));

drop policy if exists variants_select on public.product_variants;
create policy variants_select on public.product_variants for select to authenticated
using (exists(select 1 from public.products p where p.id=product_variants.product_id
 and private.has_org_permission(array['products.view','inventory.view','products.manage','sales.view','purchases.view','production.view','production.manage','subcontracting.view','subcontracting.manage'],p.organization_id)));

drop policy if exists product_units_select on public.product_units;
create policy product_units_select on public.product_units for select to authenticated
using (exists(select 1 from public.products p where p.id=product_units.product_id
 and private.has_org_permission(array['products.view','inventory.view','products.manage'],p.organization_id)));

drop policy if exists warehouses_select on public.warehouses;
create policy warehouses_select on public.warehouses for select to authenticated
using (private.has_any_permission(array['warehouses.view','inventory.view','warehouses.manage'],branch_id));

drop policy if exists units_select on public.units_of_measure;
create policy units_select on public.units_of_measure for select to authenticated
using (private.has_any_permission(array['warehouses.view','inventory.view','products.view','products.manage','production.view','production.manage','subcontracting.view','subcontracting.manage']));

-- Manufacturing read scopes.
drop policy if exists boms_select on public.boms;
create policy boms_select on public.boms for select to authenticated
using (exists(select 1 from public.products p where p.id=boms.product_id
 and private.has_org_permission(array['production.view','production.manage'],p.organization_id)));
drop policy if exists bom_lines_select on public.bom_lines;
create policy bom_lines_select on public.bom_lines for select to authenticated
using (exists(select 1 from public.boms b join public.products p on p.id=b.product_id
 where b.id=bom_lines.bom_id and private.has_org_permission(array['production.view','production.manage'],p.organization_id)));
drop policy if exists production_orders_select on public.production_orders;
create policy production_orders_select on public.production_orders for select to authenticated
using (private.has_any_permission(array['production.view','production.manage'],branch_id));
drop policy if exists production_materials_select on public.production_order_materials;
create policy production_materials_select on public.production_order_materials for select to authenticated
using (exists(select 1 from public.production_orders o where o.id=production_order_materials.production_order_id
 and private.has_any_permission(array['production.view','production.manage'],o.branch_id)));
drop policy if exists production_operations_select on public.production_operations;
create policy production_operations_select on public.production_operations for select to authenticated
using (exists(select 1 from public.production_orders o where o.id=production_operations.production_order_id
 and private.has_any_permission(array['production.view','production.manage'],o.branch_id)));
drop policy if exists production_receipts_select on public.production_receipts;
create policy production_receipts_select on public.production_receipts for select to authenticated
using (exists(select 1 from public.production_orders o where o.id=production_receipts.production_order_id
 and private.has_any_permission(array['production.view','production.manage'],o.branch_id)));
drop policy if exists production_costs_select on public.production_cost_entries;
create policy production_costs_select on public.production_cost_entries for select to authenticated
using (exists(select 1 from public.production_orders o where o.id=production_cost_entries.production_order_id
 and private.has_any_permission(array['production.view','production.manage','accounting.view'],o.branch_id)));
drop policy if exists production_material_transactions_select on public.production_material_transactions;
create policy production_material_transactions_select on public.production_material_transactions for select to authenticated
using (exists(select 1 from public.production_orders o where o.id=production_material_transactions.production_order_id
 and private.has_any_permission(array['production.view','production.manage','accounting.view'],o.branch_id)));

-- Subcontracting read scopes.
drop policy if exists subcontract_jobs_select on public.subcontract_jobs;
create policy subcontract_jobs_select on public.subcontract_jobs for select to authenticated
using (private.has_any_permission(array['subcontracting.view','subcontracting.manage'],branch_id));
drop policy if exists subcontract_job_materials_select on public.subcontract_job_materials;
create policy subcontract_job_materials_select on public.subcontract_job_materials for select to authenticated
using (exists(select 1 from public.subcontract_jobs j where j.id=subcontract_job_materials.subcontract_job_id
 and private.has_any_permission(array['subcontracting.view','subcontracting.manage','accounting.view'],j.branch_id)));
drop policy if exists subcontract_materials_select on public.subcontract_job_material_transactions;
create policy subcontract_materials_select on public.subcontract_job_material_transactions for select to authenticated
using (exists(select 1 from public.subcontract_jobs j where j.id=subcontract_job_material_transactions.subcontract_job_id
 and private.has_any_permission(array['subcontracting.view','subcontracting.manage'],j.branch_id)));
drop policy if exists subcontract_receipts_select on public.subcontract_job_receipts;
create policy subcontract_receipts_select on public.subcontract_job_receipts for select to authenticated
using (exists(select 1 from public.subcontract_jobs j where j.id=subcontract_job_receipts.subcontract_job_id
 and private.has_any_permission(array['subcontracting.view','subcontracting.manage'],j.branch_id)));
drop policy if exists subcontract_costs_select on public.subcontract_job_costs;
create policy subcontract_costs_select on public.subcontract_job_costs for select to authenticated
using (exists(select 1 from public.subcontract_jobs j where j.id=subcontract_job_costs.subcontract_job_id
 and private.has_any_permission(array['subcontracting.view','subcontracting.manage','accounting.view'],j.branch_id)));

-- Treasury read scopes.
drop policy if exists bank_accounts_select on public.bank_accounts;
create policy bank_accounts_select on public.bank_accounts for select to authenticated
using (private.has_any_permission(array['treasury.view','treasury.manage'],branch_id));
drop policy if exists cash_boxes_select on public.cash_boxes;
create policy cash_boxes_select on public.cash_boxes for select to authenticated
using (private.has_any_permission(array['treasury.view','treasury.manage'],branch_id));
drop policy if exists cash_documents_select on public.cash_documents;
create policy cash_documents_select on public.cash_documents for select to authenticated
using (private.has_any_permission(array['treasury.view','treasury.manage'],branch_id));
drop policy if exists cash_allocations_select on public.cash_document_allocations;
create policy cash_allocations_select on public.cash_document_allocations for select to authenticated
using (exists(select 1 from public.cash_documents c where c.id=cash_document_allocations.cash_document_id
 and private.has_any_permission(array['treasury.view','treasury.manage'],c.branch_id)));
drop policy if exists bank_reconciliations_select on public.bank_reconciliations;
create policy bank_reconciliations_select on public.bank_reconciliations for select to authenticated
using (exists(select 1 from public.bank_accounts b where b.id=bank_reconciliations.bank_account_id
 and private.has_any_permission(array['treasury.view','treasury.manage'],b.branch_id)));
drop policy if exists bank_reconciliation_lines_select on public.bank_reconciliation_lines;
create policy bank_reconciliation_lines_select on public.bank_reconciliation_lines for select to authenticated
using (exists(select 1 from public.bank_reconciliations r join public.bank_accounts b on b.id=r.bank_account_id
 where r.id=bank_reconciliation_lines.reconciliation_id and private.has_any_permission(array['treasury.view','treasury.manage'],b.branch_id)));

-- User administration read scopes.
drop policy if exists profiles_select on public.profiles;
create policy profiles_select on public.profiles for select to authenticated
using (id=(select auth.uid()) or private.has_permission('users.view') or private.has_permission('users.manage'));
drop policy if exists roles_select on public.roles;
create policy roles_select on public.roles for select to authenticated
using (private.has_permission('users.view') or private.has_permission('users.manage'));
drop policy if exists permissions_select on public.permissions;
create policy permissions_select on public.permissions for select to authenticated
using (private.has_permission('users.view') or private.has_permission('users.manage'));
drop policy if exists role_permissions_select on public.role_permissions;
create policy role_permissions_select on public.role_permissions for select to authenticated
using (private.has_permission('users.view') or private.has_permission('users.manage'));
drop policy if exists user_roles_select on public.user_roles;
create policy user_roles_select on public.user_roles for select to authenticated
using (user_id=(select auth.uid()) or private.has_permission('users.view') or private.has_permission('users.manage'));
drop policy if exists user_branch_access_select on public.user_branch_access;
create policy user_branch_access_select on public.user_branch_access for select to authenticated
using (user_id=(select auth.uid()) or private.has_permission('users.view') or private.has_permission('users.manage'));

-- Company structure read scopes.
drop policy if exists branches_select on public.branches;
create policy branches_select on public.branches for select to authenticated
using (private.has_any_permission(array['dashboard.view','settings.view','settings.manage','products.view','products.manage','parties.view','parties.manage','sales.view','sales.create','purchases.view','purchases.create','inventory.view','warehouses.view','warehouses.manage','production.view','production.manage','subcontracting.view','subcontracting.manage','accounting.view','treasury.view','treasury.manage'],id));
drop policy if exists organizations_select on public.organizations;
create policy organizations_select on public.organizations for select to authenticated
using (private.has_org_permission(array['dashboard.view','settings.view','settings.manage','products.view','products.manage','parties.view','parties.manage','sales.view','sales.create','purchases.view','purchases.create','inventory.view','warehouses.view','warehouses.manage','production.view','production.manage','subcontracting.view','subcontracting.manage','accounting.view','treasury.view','treasury.manage'],id));
