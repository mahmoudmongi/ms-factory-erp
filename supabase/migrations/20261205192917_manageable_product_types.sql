create table if not exists public.product_types (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  code text not null check (code ~ '^[a-z][a-z0-9_]{1,39}$'),
  name_ar text not null check (length(trim(name_ar))>0),
  name_en text,
  is_system boolean not null default false,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  constraint product_types_org_code_key unique(organization_id,code)
);
alter table public.product_types enable row level security;
drop policy if exists product_types_read on public.product_types;
create policy product_types_read on public.product_types for select to authenticated
using (private.has_org_permission(array['products.read','products.manage','settings.manage']::text[],organization_id));
drop policy if exists product_types_insert on public.product_types;
create policy product_types_insert on public.product_types for insert to authenticated
with check (private.has_org_permission(array['settings.manage']::text[],organization_id) and is_system=false);
drop policy if exists product_types_update on public.product_types;
create policy product_types_update on public.product_types for update to authenticated
using (private.has_org_permission(array['settings.manage']::text[],organization_id) and is_system=false)
with check (private.has_org_permission(array['settings.manage']::text[],organization_id) and is_system=false);
drop policy if exists product_types_delete on public.product_types;
create policy product_types_delete on public.product_types for delete to authenticated
using (private.has_org_permission(array['settings.manage']::text[],organization_id) and is_system=false);
insert into public.product_types(organization_id,code,name_ar,name_en,is_system)
select distinct p.organization_id,p.product_kind,
  case p.product_kind when 'raw_material' then 'خامة' when 'accessory' then 'إكسسوار' when 'finished_good' then 'منتج مصنع' when 'purchased_good' then 'بضاعة مشتراة' when 'service' then 'خدمة' else p.product_kind end,
  case p.product_kind when 'raw_material' then 'Raw Material' when 'accessory' then 'Accessory' when 'finished_good' then 'Finished Good' when 'purchased_good' then 'Purchased Good' when 'service' then 'Service' else p.product_kind end,
  true
from public.products p
on conflict(organization_id,code) do nothing;
alter table public.products drop constraint if exists products_product_kind_check;
alter table public.products add constraint products_org_product_kind_fk
foreign key(organization_id,product_kind) references public.product_types(organization_id,code)
on update cascade on delete restrict;
create index if not exists products_organization_product_kind_idx
  on public.products(organization_id, product_kind);
