-- MS Factory ERP: branch-aware authorization and first-admin bootstrap.
create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to authenticated;

create or replace function private.has_permission(p_code text, p_branch_id uuid default null)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select
    auth.uid() is not null
    and exists (
      select 1 from public.profiles pr
      where pr.id = (select auth.uid()) and pr.is_active
    )
    and exists (
      select 1
      from public.user_roles ur
      join public.role_permissions rp on rp.role_id = ur.role_id
      join public.permissions pe on pe.id = rp.permission_id
      where ur.user_id = (select auth.uid()) and pe.code = p_code
    )
    and (
      p_branch_id is null
      or exists (
        select 1 from public.user_branch_access uba
        where uba.user_id = (select auth.uid()) and uba.branch_id = p_branch_id
      )
    );
$$;

create or replace function private.has_any_permission(p_codes text[], p_branch_id uuid default null)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select
    auth.uid() is not null
    and exists (
      select 1 from public.profiles pr
      where pr.id = (select auth.uid()) and pr.is_active
    )
    and exists (
      select 1
      from public.user_roles ur
      join public.role_permissions rp on rp.role_id = ur.role_id
      join public.permissions pe on pe.id = rp.permission_id
      where ur.user_id = (select auth.uid()) and pe.code = any(p_codes)
    )
    and (
      p_branch_id is null
      or exists (
        select 1 from public.user_branch_access uba
        where uba.user_id = (select auth.uid()) and uba.branch_id = p_branch_id
      )
    );
$$;

create or replace function private.has_org_permission(p_codes text[], p_organization_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select
    auth.uid() is not null
    and exists (
      select 1 from public.profiles pr
      where pr.id = (select auth.uid()) and pr.is_active
    )
    and exists (
      select 1
      from public.user_roles ur
      join public.role_permissions rp on rp.role_id = ur.role_id
      join public.permissions pe on pe.id = rp.permission_id
      where ur.user_id = (select auth.uid()) and pe.code = any(p_codes)
    )
    and exists (
      select 1
      from public.branches b
      join public.user_branch_access uba on uba.branch_id = b.id
      where b.organization_id = p_organization_id
        and uba.user_id = (select auth.uid())
    );
$$;

revoke all on function private.has_permission(text, uuid) from public, anon;
revoke all on function private.has_any_permission(text[], uuid) from public, anon;
revoke all on function private.has_org_permission(text[], uuid) from public, anon;
grant execute on function private.has_permission(text, uuid) to authenticated;
grant execute on function private.has_any_permission(text[], uuid) to authenticated;
grant execute on function private.has_org_permission(text[], uuid) to authenticated;

-- Default company/branch and operational warehouses; the display name can be edited in Settings.
insert into public.organizations (code, name_ar, name_en, base_currency)
values ('MSF', 'MS Factory', 'MS Factory', 'EGP')
on conflict (code) do nothing;

insert into public.branches (organization_id, code, name_ar, name_en)
select id, 'MAIN', 'الفرع الرئيسي', 'Main Branch'
from public.organizations where code = 'MSF'
on conflict (organization_id, code) do nothing;

insert into public.warehouses (branch_id, code, name_ar, name_en, warehouse_type)
select b.id, v.code, v.name_ar, v.name_en, v.warehouse_type
from public.branches b
cross join (values
  ('RAW', 'مخزن الخامات', 'Raw Materials', 'raw_materials'),
  ('WIP', 'مخزن تحت التشغيل', 'Work in Progress', 'work_in_progress'),
  ('FG', 'مخزن المنتج التام', 'Finished Goods', 'finished_goods'),
  ('PUR', 'مخزن البضاعة الجاهزة المشتراة', 'Purchased Goods', 'purchased_goods'),
  ('SCR', 'مخزن الهالك', 'Scrap', 'scrap'),
  ('SUB', 'عهدة التصنيع لدى الغير', 'Subcontractor Custody', 'subcontractor')
) as v(code, name_ar, name_en, warehouse_type)
where b.code = 'MAIN'
on conflict (branch_id, code) do nothing;

-- First confirmed account receives the administrator role and main-branch access.
create or replace function private.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin_role uuid;
  v_branch uuid;
begin
  insert into public.profiles (id, display_name, preferred_language)
  values (
    new.id,
    coalesce(nullif(new.raw_user_meta_data ->> 'display_name', ''), split_part(coalesce(new.email, 'user'), '@', 1)),
    case when new.raw_user_meta_data ->> 'preferred_language' = 'en' then 'en' else 'ar' end
  )
  on conflict (id) do nothing;

  perform pg_advisory_xact_lock(hashtext('ms_factory_first_admin_bootstrap'));

  select id into v_admin_role from public.roles where code = 'admin';
  select id into v_branch from public.branches where code = 'MAIN' order by created_at limit 1;

  if v_admin_role is not null and v_branch is not null
     and not exists (
       select 1 from public.user_roles ur
       join public.roles r on r.id = ur.role_id
       where r.code = 'admin'
     ) then
    insert into public.user_roles (user_id, role_id)
    values (new.id, v_admin_role)
    on conflict do nothing;

    insert into public.user_branch_access (user_id, branch_id)
    values (new.id, v_branch)
    on conflict do nothing;
  end if;

  return new;
end;
$$;

revoke all on function private.handle_new_auth_user() from public, anon, authenticated;
drop trigger if exists ms_factory_auth_user_created on auth.users;
create trigger ms_factory_auth_user_created
after insert on auth.users
for each row execute function private.handle_new_auth_user();

-- Remove anonymous table access; authenticated access is constrained by policies below.
revoke all on all tables in schema public from anon;
grant select, insert, update on all tables in schema public to authenticated;
revoke delete on all tables in schema public from authenticated;
revoke update on public.profiles from authenticated;
grant update (display_name, preferred_language) on public.profiles to authenticated;

-- Profiles and user administration.
create policy profiles_select on public.profiles for select to authenticated
using (id = (select auth.uid()) or private.has_permission('users.manage'));
create policy profiles_update_self on public.profiles for update to authenticated
using (id = (select auth.uid()))
with check (id = (select auth.uid()));

create policy roles_select on public.roles for select to authenticated
using (private.has_permission('users.manage'));
create policy permissions_select on public.permissions for select to authenticated
using (private.has_permission('users.manage'));
create policy role_permissions_select on public.role_permissions for select to authenticated
using (private.has_permission('users.manage'));
create policy role_permissions_insert on public.role_permissions for insert to authenticated
with check (private.has_permission('users.manage'));

create policy user_roles_select on public.user_roles for select to authenticated
using (user_id = (select auth.uid()) or private.has_permission('users.manage'));
create policy user_roles_insert on public.user_roles for insert to authenticated
with check (private.has_permission('users.manage'));
create policy user_branch_access_select on public.user_branch_access for select to authenticated
using (user_id = (select auth.uid()) or private.has_permission('users.manage'));
create policy user_branch_access_insert on public.user_branch_access for insert to authenticated
with check (private.has_permission('users.manage'));

-- Company and branch setup.
create policy organizations_select on public.organizations for select to authenticated
using (private.has_org_permission(array['dashboard.view','settings.manage'], id));
create policy organizations_update on public.organizations for update to authenticated
using (private.has_permission('settings.manage'))
with check (private.has_permission('settings.manage'));
create policy branches_select on public.branches for select to authenticated
using (private.has_permission('dashboard.view', id));
create policy branches_insert on public.branches for insert to authenticated
with check (private.has_permission('settings.manage'));
create policy branches_update on public.branches for update to authenticated
using (private.has_permission('settings.manage'))
with check (private.has_permission('settings.manage'));

-- Shared reference data.
create policy currencies_select on public.currencies for select to authenticated
using (private.has_any_permission(array['dashboard.view','sales.view','purchases.view','inventory.view','accounting.view','treasury.manage','settings.manage']));
create policy currencies_update on public.currencies for update to authenticated
using (private.has_permission('settings.manage'))
with check (private.has_permission('settings.manage'));
create policy exchange_rates_select on public.exchange_rates for select to authenticated
using (private.has_any_permission(array['dashboard.view','sales.view','purchases.view','accounting.view','treasury.manage','settings.manage']));
create policy exchange_rates_insert on public.exchange_rates for insert to authenticated
with check (private.has_permission('settings.manage'));
create policy exchange_rates_update on public.exchange_rates for update to authenticated
using (private.has_permission('settings.manage'))
with check (private.has_permission('settings.manage'));
create policy units_select on public.units_of_measure for select to authenticated
using (private.has_any_permission(array['dashboard.view','inventory.view','products.manage','production.manage','subcontracting.manage']));
create policy units_update on public.units_of_measure for update to authenticated
using (private.has_permission('products.manage'))
with check (private.has_permission('products.manage'));

-- Warehouses, parties, products and product structures.
create policy warehouses_select on public.warehouses for select to authenticated
using (private.has_permission('inventory.view', branch_id));
create policy warehouses_insert on public.warehouses for insert to authenticated
with check (private.has_permission('warehouses.manage', branch_id));
create policy warehouses_update on public.warehouses for update to authenticated
using (private.has_permission('warehouses.manage', branch_id))
with check (private.has_permission('warehouses.manage', branch_id));

create policy parties_select on public.parties for select to authenticated
using (private.has_org_permission(array['sales.view','purchases.view','subcontracting.manage','parties.manage'], organization_id));
create policy parties_insert on public.parties for insert to authenticated
with check (private.has_org_permission(array['parties.manage'], organization_id));
create policy parties_update on public.parties for update to authenticated
using (private.has_org_permission(array['parties.manage'], organization_id))
with check (private.has_org_permission(array['parties.manage'], organization_id));

create policy products_select on public.products for select to authenticated
using (private.has_org_permission(array['inventory.view','products.manage','sales.view','purchases.view','production.manage','subcontracting.manage'], organization_id));
create policy products_insert on public.products for insert to authenticated
with check (private.has_org_permission(array['products.manage'], organization_id));
create policy products_update on public.products for update to authenticated
using (private.has_org_permission(array['products.manage'], organization_id))
with check (private.has_org_permission(array['products.manage'], organization_id));

create policy variants_select on public.product_variants for select to authenticated
using (exists (select 1 from public.products p where p.id = product_id and private.has_org_permission(array['inventory.view','products.manage','sales.view','purchases.view','production.manage','subcontracting.manage'], p.organization_id)));
create policy variants_insert on public.product_variants for insert to authenticated
with check (exists (select 1 from public.products p where p.id = product_id and private.has_org_permission(array['products.manage'], p.organization_id)));
create policy variants_update on public.product_variants for update to authenticated
using (exists (select 1 from public.products p where p.id = product_id and private.has_org_permission(array['products.manage'], p.organization_id)))
with check (exists (select 1 from public.products p where p.id = product_id and private.has_org_permission(array['products.manage'], p.organization_id)));

create policy product_units_select on public.product_units for select to authenticated
using (exists (select 1 from public.products p where p.id = product_id and private.has_org_permission(array['inventory.view','products.manage'], p.organization_id)));
create policy product_units_insert on public.product_units for insert to authenticated
with check (exists (select 1 from public.products p where p.id = product_id and private.has_org_permission(array['products.manage'], p.organization_id)));
create policy product_units_update on public.product_units for update to authenticated
using (exists (select 1 from public.products p where p.id = product_id and private.has_org_permission(array['products.manage'], p.organization_id)))
with check (exists (select 1 from public.products p where p.id = product_id and private.has_org_permission(array['products.manage'], p.organization_id)));

create policy boms_select on public.boms for select to authenticated
using (exists (select 1 from public.products p where p.id = product_id and private.has_org_permission(array['production.manage'], p.organization_id)));
create policy boms_insert on public.boms for insert to authenticated
with check (exists (select 1 from public.products p where p.id = product_id and private.has_org_permission(array['production.manage'], p.organization_id)));
create policy boms_update on public.boms for update to authenticated
using (exists (select 1 from public.products p where p.id = product_id and private.has_org_permission(array['production.manage'], p.organization_id)))
with check (exists (select 1 from public.products p where p.id = product_id and private.has_org_permission(array['production.manage'], p.organization_id)));
create policy bom_lines_select on public.bom_lines for select to authenticated
using (exists (select 1 from public.boms b join public.products p on p.id=b.product_id where b.id=bom_id and private.has_org_permission(array['production.manage'], p.organization_id)));
create policy bom_lines_insert on public.bom_lines for insert to authenticated
with check (exists (select 1 from public.boms b join public.products p on p.id=b.product_id where b.id=bom_id and private.has_org_permission(array['production.manage'], p.organization_id)));
create policy bom_lines_update on public.bom_lines for update to authenticated
using (exists (select 1 from public.boms b join public.products p on p.id=b.product_id where b.id=bom_id and private.has_org_permission(array['production.manage'], p.organization_id)))
with check (exists (select 1 from public.boms b join public.products p on p.id=b.product_id where b.id=bom_id and private.has_org_permission(array['production.manage'], p.organization_id)));

-- Sales and purchasing documents remain editable only while draft.
create policy documents_select on public.documents for select to authenticated
using (private.has_any_permission(array['sales.view','purchases.view','accounting.view'], branch_id));
create policy documents_insert on public.documents for insert to authenticated
with check (
  status = 'draft' and (
    (document_type in ('sales','sales_order','sales_invoice','sales_return') and private.has_permission('sales.create', branch_id))
    or (document_type in ('purchase','purchase_order','purchase_invoice','purchase_return') and private.has_permission('purchases.create', branch_id))
  )
);
create policy documents_update_draft on public.documents for update to authenticated
using (status = 'draft' and private.has_any_permission(array['sales.create','purchases.create'], branch_id))
with check (status = 'draft' and private.has_any_permission(array['sales.create','purchases.create'], branch_id));
create policy document_lines_select on public.document_lines for select to authenticated
using (exists (select 1 from public.documents d where d.id=document_id and private.has_any_permission(array['sales.view','purchases.view','accounting.view'], d.branch_id)));
create policy document_lines_insert on public.document_lines for insert to authenticated
with check (exists (select 1 from public.documents d where d.id=document_id and d.status='draft' and private.has_any_permission(array['sales.create','purchases.create'], d.branch_id)));
create policy document_lines_update on public.document_lines for update to authenticated
using (exists (select 1 from public.documents d where d.id=document_id and d.status='draft' and private.has_any_permission(array['sales.create','purchases.create'], d.branch_id)))
with check (exists (select 1 from public.documents d where d.id=document_id and d.status='draft' and private.has_any_permission(array['sales.create','purchases.create'], d.branch_id)));

-- Stock ledger is append-only; corrections use new adjustment movements.
create policy stock_movements_select on public.stock_movements for select to authenticated
using (private.has_permission('inventory.view', branch_id));
create policy stock_movements_insert on public.stock_movements for insert to authenticated
with check (private.has_permission('inventory.move', branch_id));

-- Warehouse transfers and physical counts.
create policy stock_transfers_select on public.stock_transfers for select to authenticated
using (private.has_permission('inventory.view', branch_id));
create policy stock_transfers_insert on public.stock_transfers for insert to authenticated
with check (status='draft' and private.has_permission('inventory.move', branch_id));
create policy stock_transfers_update on public.stock_transfers for update to authenticated
using (status='draft' and private.has_permission('inventory.move', branch_id))
with check (status='draft' and private.has_permission('inventory.move', branch_id));
create policy stock_transfer_lines_select on public.stock_transfer_lines for select to authenticated
using (exists (select 1 from public.stock_transfers t where t.id=transfer_id and private.has_permission('inventory.view', t.branch_id)));
create policy stock_transfer_lines_insert on public.stock_transfer_lines for insert to authenticated
with check (exists (select 1 from public.stock_transfers t where t.id=transfer_id and t.status='draft' and private.has_permission('inventory.move', t.branch_id)));
create policy stock_transfer_lines_update on public.stock_transfer_lines for update to authenticated
using (exists (select 1 from public.stock_transfers t where t.id=transfer_id and t.status='draft' and private.has_permission('inventory.move', t.branch_id)))
with check (exists (select 1 from public.stock_transfers t where t.id=transfer_id and t.status='draft' and private.has_permission('inventory.move', t.branch_id)));

create policy stock_counts_select on public.stock_counts for select to authenticated
using (private.has_permission('inventory.view', branch_id));
create policy stock_counts_insert on public.stock_counts for insert to authenticated
with check (status in ('draft','counting') and private.has_permission('inventory.adjust', branch_id));
create policy stock_counts_update on public.stock_counts for update to authenticated
using (status in ('draft','counting','review') and private.has_permission('inventory.adjust', branch_id))
with check (status in ('draft','counting','review') and private.has_permission('inventory.adjust', branch_id));
create policy stock_count_lines_select on public.stock_count_lines for select to authenticated
using (exists (select 1 from public.stock_counts c where c.id=stock_count_id and private.has_permission('inventory.view', c.branch_id)));
create policy stock_count_lines_insert on public.stock_count_lines for insert to authenticated
with check (exists (select 1 from public.stock_counts c where c.id=stock_count_id and c.status in ('draft','counting','review') and private.has_permission('inventory.adjust', c.branch_id)));
create policy stock_count_lines_update on public.stock_count_lines for update to authenticated
using (exists (select 1 from public.stock_counts c where c.id=stock_count_id and c.status in ('draft','counting','review') and private.has_permission('inventory.adjust', c.branch_id)))
with check (exists (select 1 from public.stock_counts c where c.id=stock_count_id and c.status in ('draft','counting','review') and private.has_permission('inventory.adjust', c.branch_id)));

-- In-house manufacturing.
create policy production_orders_select on public.production_orders for select to authenticated
using (private.has_permission('production.manage', branch_id));
create policy production_orders_insert on public.production_orders for insert to authenticated
with check (status='draft' and private.has_permission('production.manage', branch_id));
create policy production_orders_update on public.production_orders for update to authenticated
using (status='draft' and private.has_permission('production.manage', branch_id))
with check (status='draft' and private.has_permission('production.manage', branch_id));
create policy production_operations_select on public.production_operations for select to authenticated
using (exists (select 1 from public.production_orders o where o.id=production_order_id and private.has_permission('production.manage', o.branch_id)));
create policy production_operations_insert on public.production_operations for insert to authenticated
with check (exists (select 1 from public.production_orders o where o.id=production_order_id and o.status='draft' and private.has_permission('production.manage', o.branch_id)));
create policy production_operations_update on public.production_operations for update to authenticated
using (exists (select 1 from public.production_orders o where o.id=production_order_id and o.status='draft' and private.has_permission('production.manage', o.branch_id)))
with check (exists (select 1 from public.production_orders o where o.id=production_order_id and o.status='draft' and private.has_permission('production.manage', o.branch_id)));
create policy production_materials_select on public.production_order_materials for select to authenticated
using (exists (select 1 from public.production_orders o where o.id=production_order_id and private.has_permission('production.manage', o.branch_id)));
create policy production_materials_insert on public.production_order_materials for insert to authenticated
with check (exists (select 1 from public.production_orders o where o.id=production_order_id and o.status='draft' and private.has_permission('production.manage', o.branch_id)));
create policy production_materials_update on public.production_order_materials for update to authenticated
using (exists (select 1 from public.production_orders o where o.id=production_order_id and o.status='draft' and private.has_permission('production.manage', o.branch_id)))
with check (exists (select 1 from public.production_orders o where o.id=production_order_id and o.status='draft' and private.has_permission('production.manage', o.branch_id)));
create policy production_receipts_select on public.production_receipts for select to authenticated
using (exists (select 1 from public.production_orders o where o.id=production_order_id and private.has_permission('production.manage', o.branch_id)));
create policy production_receipts_insert on public.production_receipts for insert to authenticated
with check (exists (select 1 from public.production_orders o where o.id=production_order_id and private.has_permission('production.manage', o.branch_id)));
create policy production_costs_select on public.production_cost_entries for select to authenticated
using (exists (select 1 from public.production_orders o where o.id=production_order_id and private.has_any_permission(array['production.manage','accounting.view'], o.branch_id)));
create policy production_costs_insert on public.production_cost_entries for insert to authenticated
with check (exists (select 1 from public.production_orders o where o.id=production_order_id and private.has_permission('production.manage', o.branch_id)));

-- Subcontracting is an independent production flow with separate custody, reconciliation, receipts and costs.
create policy subcontract_jobs_select on public.subcontract_jobs for select to authenticated
using (private.has_permission('subcontracting.manage', branch_id));
create policy subcontract_jobs_insert on public.subcontract_jobs for insert to authenticated
with check (status='draft' and private.has_permission('subcontracting.manage', branch_id));
create policy subcontract_jobs_update on public.subcontract_jobs for update to authenticated
using (status='draft' and private.has_permission('subcontracting.manage', branch_id))
with check (status='draft' and private.has_permission('subcontracting.manage', branch_id));
create policy subcontract_materials_select on public.subcontract_job_material_transactions for select to authenticated
using (exists (select 1 from public.subcontract_jobs j where j.id=subcontract_job_id and private.has_permission('subcontracting.manage', j.branch_id)));
create policy subcontract_materials_insert on public.subcontract_job_material_transactions for insert to authenticated
with check (exists (select 1 from public.subcontract_jobs j where j.id=subcontract_job_id and j.status='draft' and private.has_permission('subcontracting.manage', j.branch_id)));
create policy subcontract_receipts_select on public.subcontract_job_receipts for select to authenticated
using (exists (select 1 from public.subcontract_jobs j where j.id=subcontract_job_id and private.has_permission('subcontracting.manage', j.branch_id)));
create policy subcontract_receipts_insert on public.subcontract_job_receipts for insert to authenticated
with check (exists (select 1 from public.subcontract_jobs j where j.id=subcontract_job_id and private.has_permission('subcontracting.manage', j.branch_id)));
create policy subcontract_costs_select on public.subcontract_job_costs for select to authenticated
using (exists (select 1 from public.subcontract_jobs j where j.id=subcontract_job_id and private.has_any_permission(array['subcontracting.manage','accounting.view'], j.branch_id)));
create policy subcontract_costs_insert on public.subcontract_job_costs for insert to authenticated
with check (exists (select 1 from public.subcontract_jobs j where j.id=subcontract_job_id and private.has_permission('subcontracting.manage', j.branch_id)));

-- General ledger, financial periods and treasury.
create policy chart_accounts_select on public.chart_of_accounts for select to authenticated
using (private.has_org_permission(array['accounting.view','settings.manage'], organization_id));
create policy chart_accounts_insert on public.chart_of_accounts for insert to authenticated
with check (private.has_org_permission(array['settings.manage'], organization_id));
create policy chart_accounts_update on public.chart_of_accounts for update to authenticated
using (private.has_org_permission(array['settings.manage'], organization_id))
with check (private.has_org_permission(array['settings.manage'], organization_id));
create policy financial_periods_select on public.financial_periods for select to authenticated
using (private.has_org_permission(array['accounting.view'], organization_id));
create policy financial_periods_insert on public.financial_periods for insert to authenticated
with check (private.has_org_permission(array['settings.manage'], organization_id));
create policy financial_periods_update on public.financial_periods for update to authenticated
using (private.has_org_permission(array['settings.manage'], organization_id))
with check (private.has_org_permission(array['settings.manage'], organization_id));

create policy journals_select on public.journals for select to authenticated
using (private.has_permission('accounting.view', branch_id));
create policy journals_insert on public.journals for insert to authenticated
with check (status='draft' and private.has_permission('accounting.journal.create', branch_id));
create policy journals_update_draft on public.journals for update to authenticated
using (status='draft' and private.has_permission('accounting.journal.create', branch_id))
with check (status='draft' and private.has_permission('accounting.journal.create', branch_id));
create policy journal_lines_select on public.journal_lines for select to authenticated
using (exists (select 1 from public.journals j where j.id=journal_id and private.has_permission('accounting.view', j.branch_id)));
create policy journal_lines_insert on public.journal_lines for insert to authenticated
with check (exists (select 1 from public.journals j where j.id=journal_id and j.status='draft' and private.has_permission('accounting.journal.create', j.branch_id)));
create policy journal_lines_update on public.journal_lines for update to authenticated
using (exists (select 1 from public.journals j where j.id=journal_id and j.status='draft' and private.has_permission('accounting.journal.create', j.branch_id)))
with check (exists (select 1 from public.journals j where j.id=journal_id and j.status='draft' and private.has_permission('accounting.journal.create', j.branch_id)));

create policy cash_boxes_select on public.cash_boxes for select to authenticated
using (private.has_permission('treasury.manage', branch_id));
create policy cash_boxes_insert on public.cash_boxes for insert to authenticated
with check (private.has_permission('settings.manage', branch_id));
create policy cash_boxes_update on public.cash_boxes for update to authenticated
using (private.has_permission('settings.manage', branch_id))
with check (private.has_permission('settings.manage', branch_id));
create policy bank_accounts_select on public.bank_accounts for select to authenticated
using (private.has_permission('treasury.manage', branch_id));
create policy bank_accounts_insert on public.bank_accounts for insert to authenticated
with check (private.has_permission('settings.manage', branch_id));
create policy bank_accounts_update on public.bank_accounts for update to authenticated
using (private.has_permission('settings.manage', branch_id))
with check (private.has_permission('settings.manage', branch_id));

create policy cash_documents_select on public.cash_documents for select to authenticated
using (private.has_permission('treasury.manage', branch_id));
create policy cash_documents_insert on public.cash_documents for insert to authenticated
with check (status='draft' and private.has_permission('treasury.manage', branch_id));
create policy cash_documents_update on public.cash_documents for update to authenticated
using (status='draft' and private.has_permission('treasury.manage', branch_id))
with check (status='draft' and private.has_permission('treasury.manage', branch_id));
create policy cash_allocations_select on public.cash_document_allocations for select to authenticated
using (exists (select 1 from public.cash_documents c where c.id=cash_document_id and private.has_permission('treasury.manage', c.branch_id)));
create policy cash_allocations_insert on public.cash_document_allocations for insert to authenticated
with check (exists (select 1 from public.cash_documents c where c.id=cash_document_id and c.status='draft' and private.has_permission('treasury.manage', c.branch_id)));
create policy bank_reconciliations_select on public.bank_reconciliations for select to authenticated
using (exists (select 1 from public.bank_accounts b where b.id=bank_account_id and private.has_permission('treasury.manage', b.branch_id)));
create policy bank_reconciliations_insert on public.bank_reconciliations for insert to authenticated
with check (exists (select 1 from public.bank_accounts b where b.id=bank_account_id and private.has_permission('treasury.manage', b.branch_id)));
create policy bank_reconciliations_update on public.bank_reconciliations for update to authenticated
using (status <> 'completed' and exists (select 1 from public.bank_accounts b where b.id=bank_account_id and private.has_permission('treasury.manage', b.branch_id)))
with check (status <> 'completed' and exists (select 1 from public.bank_accounts b where b.id=bank_account_id and private.has_permission('treasury.manage', b.branch_id)));
create policy bank_reconciliation_lines_select on public.bank_reconciliation_lines for select to authenticated
using (exists (select 1 from public.bank_reconciliations r join public.bank_accounts b on b.id=r.bank_account_id where r.id=reconciliation_id and private.has_permission('treasury.manage', b.branch_id)));
create policy bank_reconciliation_lines_insert on public.bank_reconciliation_lines for insert to authenticated
with check (exists (select 1 from public.bank_reconciliations r join public.bank_accounts b on b.id=r.bank_account_id where r.id=reconciliation_id and r.status <> 'completed' and private.has_permission('treasury.manage', b.branch_id)));
create policy bank_reconciliation_lines_update on public.bank_reconciliation_lines for update to authenticated
using (exists (select 1 from public.bank_reconciliations r join public.bank_accounts b on b.id=r.bank_account_id where r.id=reconciliation_id and r.status <> 'completed' and private.has_permission('treasury.manage', b.branch_id)))
with check (exists (select 1 from public.bank_reconciliations r join public.bank_accounts b on b.id=r.bank_account_id where r.id=reconciliation_id and r.status <> 'completed' and private.has_permission('treasury.manage', b.branch_id)));

-- Approvals and audit trail.
create policy approvals_select on public.approval_requests for select to authenticated
using (private.has_any_permission(array['settings.manage','accounting.view','sales.view','purchases.view'], branch_id));
create policy approvals_insert on public.approval_requests for insert to authenticated
with check (private.has_permission('settings.manage', branch_id));
create policy approvals_update on public.approval_requests for update to authenticated
using (private.has_permission('settings.manage', branch_id))
with check (private.has_permission('settings.manage', branch_id));
create policy audit_log_select on public.audit_log for select to authenticated
using (
  private.has_permission('settings.manage')
  or (branch_id is not null and private.has_permission('accounting.view', branch_id))
);

comment on schema private is 'Internal authorization helpers; not exposed through the Supabase Data API.';
