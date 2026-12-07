-- Organization-scoped custom field definitions and branch-aware values.
create table if not exists public.custom_field_definitions(
 id uuid primary key default gen_random_uuid(),
 organization_id uuid not null references public.organizations(id) on delete restrict,
 entity_type text not null check(entity_type in(
  'product','party','trade_document','cash_document','cash_transfer','bank_reconciliation',
  'sales_return','purchase_return','sales_delivery','purchase_receipt',
  'production_order','production_receipt','subcontract_job','subcontract_job_receipt',
  'production_rework_order','quality_inspection','journal','hr_employee','financial_budget'
 )),
 field_key text not null check(field_key ~ '^[a-z][a-z0-9_]{1,49}$'),
 label_ar text not null check(length(trim(label_ar)) between 1 and 120),
 label_en text not null check(length(trim(label_en)) between 1 and 120),
 field_type text not null check(field_type in('text','number','date','select','boolean')),
 is_required boolean not null default false,
 options jsonb not null default '[]'::jsonb check(jsonb_typeof(options)='array'),
 sort_order integer not null default 0 check(sort_order between -10000 and 10000),
 is_active boolean not null default true,
 created_by uuid references auth.users(id) on delete set null,
 updated_by uuid references auth.users(id) on delete set null,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 unique(organization_id,entity_type,field_key),
 unique(organization_id,id)
);

create table if not exists public.custom_field_values(
 id uuid primary key default gen_random_uuid(),
 organization_id uuid not null references public.organizations(id) on delete restrict,
 branch_id uuid references public.branches(id) on delete restrict,
 entity_type text not null check(entity_type in(
  'product','party','trade_document','cash_document','cash_transfer','bank_reconciliation',
  'sales_return','purchase_return','sales_delivery','purchase_receipt',
  'production_order','production_receipt','subcontract_job','subcontract_job_receipt',
  'production_rework_order','quality_inspection','journal','hr_employee','financial_budget'
 )),
 entity_id uuid not null,
 field_id uuid not null references public.custom_field_definitions(id) on delete restrict,
 value jsonb not null,
 created_by uuid references auth.users(id) on delete set null,
 updated_by uuid references auth.users(id) on delete set null,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 unique(field_id,entity_id),
 check((entity_type in('product','party') and branch_id is null) or (entity_type not in('product','party') and branch_id is not null))
);

create index if not exists custom_field_definitions_org_entity_idx
 on public.custom_field_definitions(organization_id,entity_type,is_active,sort_order);
create index if not exists custom_field_values_org_entity_idx
 on public.custom_field_values(organization_id,entity_type,entity_id);
create index if not exists custom_field_values_branch_idx
 on public.custom_field_values(branch_id) where branch_id is not null;
create index if not exists custom_field_values_field_idx on public.custom_field_values(field_id);
create index if not exists custom_field_values_created_by_idx on public.custom_field_values(created_by);
create index if not exists custom_field_values_updated_by_idx on public.custom_field_values(updated_by);

alter table public.custom_field_definitions enable row level security;
alter table public.custom_field_values enable row level security;
revoke all on public.custom_field_definitions,public.custom_field_values from public,anon,authenticated;

create or replace function private.resolve_custom_field_scope(p_entity_type text,p_entity_id uuid)
returns table(organization_id uuid,branch_id uuid,view_permissions text[],manage_permission text)
language plpgsql stable security definer set search_path=public,private,pg_temp
as $$
begin
 if p_entity_type='product' then
  return query select p.organization_id,null::uuid,
   array['products.view','inventory.view','products.manage','sales.view','purchases.view','production.view','production.manage','subcontracting.view','subcontracting.manage','reports.view','quality.view']::text[],
   'products.manage'::text
  from public.products p where p.id=p_entity_id;
 elsif p_entity_type='party' then
  return query select p.organization_id,null::uuid,
   array['parties.view','sales.view','purchases.view','subcontracting.view','treasury.view','treasury.manage','reports.view','parties.manage']::text[],
   'parties.manage'::text
  from public.parties p where p.id=p_entity_id;
 else
  return query select * from private.resolve_document_attachment_scope(p_entity_type,p_entity_id);
 end if;
 if not found then raise exception 'Custom field record was not found' using errcode='P0002'; end if;
end;
$$;

create or replace function private.assert_custom_field_options(p_field_type text,p_options jsonb)
returns void language plpgsql immutable set search_path=public,pg_temp
as $$
declare v_option jsonb;v_value text;
begin
 if p_options is null or jsonb_typeof(p_options)<>'array' then raise exception 'Custom field options must be a JSON array' using errcode='22023'; end if;
 if p_field_type='select' then
  if jsonb_array_length(p_options)=0 then raise exception 'Select fields require at least one option' using errcode='23514'; end if;
  for v_option in select value from jsonb_array_elements(p_options) loop
   if jsonb_typeof(v_option)<>'object'
    or nullif(trim(v_option->>'value'),'') is null
    or nullif(trim(v_option->>'label_ar'),'') is null
    or nullif(trim(v_option->>'label_en'),'') is null
    or length(v_option->>'value')>80 or length(v_option->>'label_ar')>120 or length(v_option->>'label_en')>120 then
    raise exception 'Each select option requires a value and Arabic and English labels' using errcode='23514';
   end if;
   v_value:=v_option->>'value';
   if (select count(*) from jsonb_array_elements(p_options) x where x->>'value'=v_value)>1 then
    raise exception 'Select option values must be unique' using errcode='23505';
   end if;
  end loop;
 elsif jsonb_array_length(p_options)>0 then
  raise exception 'Only select fields may define options' using errcode='23514';
 end if;
end;
$$;

create or replace function private.assert_custom_field_value(p_field_type text,p_value jsonb,p_options jsonb)
returns void language plpgsql immutable set search_path=public,pg_temp
as $$
declare v_text text;v_date date;
begin
 if p_value is null or p_value='null'::jsonb then return; end if;
 case p_field_type
  when 'text' then
   if jsonb_typeof(p_value)<>'string' or length(p_value#>>'{}')>2000 then
    raise exception 'Custom text field value is invalid' using errcode='23514';
   end if;
  when 'number' then
   if jsonb_typeof(p_value)<>'number' or abs((p_value#>>'{}')::numeric)>999999999999 then
    raise exception 'Custom number field value is invalid' using errcode='23514';
   end if;
  when 'date' then
   if jsonb_typeof(p_value)<>'string' then raise exception 'Custom date field value is invalid' using errcode='23514'; end if;
   v_text:=p_value#>>'{}';
   if v_text !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then raise exception 'Custom date field value must use YYYY-MM-DD' using errcode='23514'; end if;
   begin v_date:=v_text::date; exception when others then raise exception 'Custom date field value is invalid' using errcode='23514'; end;
   if to_char(v_date,'YYYY-MM-DD')<>v_text then raise exception 'Custom date field value is invalid' using errcode='23514'; end if;
  when 'select' then
   if jsonb_typeof(p_value)<>'string' or not exists(select 1 from jsonb_array_elements(p_options) o where o->>'value'=p_value#>>'{}') then
    raise exception 'Custom select value is not one of the configured options' using errcode='23514';
   end if;
  when 'boolean' then
   if jsonb_typeof(p_value)<>'boolean' then raise exception 'Custom boolean field value is invalid' using errcode='23514'; end if;
  else
   raise exception 'Unsupported custom field type' using errcode='22023';
 end case;
end;
$$;

create or replace function private.list_custom_field_definitions_impl(p_organization_id uuid,p_entity_type text)
returns table(id uuid,entity_type text,field_key text,label_ar text,label_en text,field_type text,is_required boolean,options jsonb,sort_order integer,is_active boolean,created_at timestamptz,updated_at timestamptz)
language plpgsql stable security definer set search_path=public,private,pg_temp
as $$
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 if not private.has_org_permission(array['settings.manage']::text[],p_organization_id) then
  raise exception 'You do not have permission to manage custom fields' using errcode='42501';
 end if;
 return query select d.id,d.entity_type,d.field_key,d.label_ar,d.label_en,d.field_type,d.is_required,d.options,d.sort_order,d.is_active,d.created_at,d.updated_at
 from public.custom_field_definitions d where d.organization_id=p_organization_id and d.entity_type=p_entity_type
 order by d.sort_order,d.created_at,d.field_key;
end;
$$;

create or replace function private.create_custom_field_definition_impl(
 p_organization_id uuid,p_entity_type text,p_field_key text,p_label_ar text,p_label_en text,
 p_field_type text,p_is_required boolean,p_options jsonb,p_sort_order integer
)
returns uuid language plpgsql security definer set search_path=public,private,pg_temp
as $$
declare v_id uuid;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 if not private.has_org_permission(array['settings.manage']::text[],p_organization_id) then
  raise exception 'You do not have permission to manage custom fields' using errcode='42501';
 end if;
 if p_entity_type not in(
  'product','party','trade_document','cash_document','cash_transfer','bank_reconciliation',
  'sales_return','purchase_return','sales_delivery','purchase_receipt','production_order',
  'production_receipt','subcontract_job','subcontract_job_receipt','production_rework_order',
  'quality_inspection','journal','hr_employee','financial_budget'
 ) or p_field_key !~ '^[a-z][a-z0-9_]{1,49}$'
 or nullif(trim(p_label_ar),'') is null or length(p_label_ar)>120
 or nullif(trim(p_label_en),'') is null or length(p_label_en)>120
 or p_field_type not in('text','number','date','select','boolean')
 or p_sort_order is null or p_sort_order not between -10000 and 10000 then
  raise exception 'Custom field definition is invalid' using errcode='22023';
 end if;
 perform private.assert_custom_field_options(p_field_type,coalesce(p_options,'[]'::jsonb));
 insert into public.custom_field_definitions(organization_id,entity_type,field_key,label_ar,label_en,field_type,is_required,options,sort_order,created_by,updated_by)
 values(p_organization_id,p_entity_type,p_field_key,trim(p_label_ar),trim(p_label_en),p_field_type,coalesce(p_is_required,false),coalesce(p_options,'[]'::jsonb),p_sort_order,auth.uid(),auth.uid())
 returning id into v_id;
 insert into public.audit_log(organization_id,actor_id,action,entity_type,entity_id,after_data)
 values(p_organization_id,auth.uid(),'custom_field.created','custom_field_definitions',v_id,
  jsonb_build_object('entity_type',p_entity_type,'field_key',p_field_key,'field_type',p_field_type,'is_required',coalesce(p_is_required,false)));
 return v_id;
end;
$$;

create or replace function private.update_custom_field_definition_impl(
 p_field_id uuid,p_label_ar text,p_label_en text,p_is_required boolean,p_options jsonb,p_sort_order integer
)
returns void language plpgsql security definer set search_path=public,private,pg_temp
as $$
declare d public.custom_field_definitions%rowtype;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select * into d from public.custom_field_definitions where id=p_field_id for update;
 if not found then raise exception 'Custom field definition was not found' using errcode='P0002'; end if;
 if not private.has_org_permission(array['settings.manage']::text[],d.organization_id) then
  raise exception 'You do not have permission to manage custom fields' using errcode='42501';
 end if;
 if nullif(trim(p_label_ar),'') is null or length(p_label_ar)>120
 or nullif(trim(p_label_en),'') is null or length(p_label_en)>120
 or p_sort_order is null or p_sort_order not between -10000 and 10000 then
  raise exception 'Custom field labels or sort order are invalid' using errcode='22023';
 end if;
 perform private.assert_custom_field_options(d.field_type,coalesce(p_options,'[]'::jsonb));
 if d.field_type='select' and exists(
  select 1 from public.custom_field_values v
  where v.field_id=d.id and not exists(
   select 1 from jsonb_array_elements(coalesce(p_options,'[]'::jsonb)) o
   where o->>'value'=v.value#>>'{}'
  )
 ) then raise exception 'Existing values use select options that cannot be removed' using errcode='23514'; end if;
 update public.custom_field_definitions set label_ar=trim(p_label_ar),label_en=trim(p_label_en),
  is_required=coalesce(p_is_required,false),options=coalesce(p_options,'[]'::jsonb),
  sort_order=p_sort_order,updated_by=auth.uid(),updated_at=now()
 where id=d.id;
 insert into public.audit_log(organization_id,actor_id,action,entity_type,entity_id,before_data,after_data)
 values(d.organization_id,auth.uid(),'custom_field.updated','custom_field_definitions',d.id,
  jsonb_build_object('label_ar',d.label_ar,'label_en',d.label_en,'is_required',d.is_required,'options',d.options),
  jsonb_build_object('label_ar',trim(p_label_ar),'label_en',trim(p_label_en),'is_required',coalesce(p_is_required,false),'options',coalesce(p_options,'[]'::jsonb)));
end;
$$;

create or replace function private.deactivate_custom_field_definition_impl(p_field_id uuid)
returns void language plpgsql security definer set search_path=public,private,pg_temp
as $$
declare d public.custom_field_definitions%rowtype;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select * into d from public.custom_field_definitions where id=p_field_id for update;
 if not found then raise exception 'Custom field definition was not found' using errcode='P0002'; end if;
 if not private.has_org_permission(array['settings.manage']::text[],d.organization_id) then
  raise exception 'You do not have permission to manage custom fields' using errcode='42501';
 end if;
 update public.custom_field_definitions set is_active=false,updated_by=auth.uid(),updated_at=now() where id=d.id;
 insert into public.audit_log(organization_id,actor_id,action,entity_type,entity_id,before_data,after_data)
 values(d.organization_id,auth.uid(),'custom_field.deactivated','custom_field_definitions',d.id,
  jsonb_build_object('is_active',d.is_active),jsonb_build_object('is_active',false));
end;
$$;

create or replace function private.get_custom_fields_impl(p_entity_type text,p_entity_id uuid)
returns jsonb language plpgsql stable security definer set search_path=public,private,pg_temp
as $$
declare s record;v_can_view boolean;v_can_manage boolean;v_fields jsonb;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select * into s from private.resolve_custom_field_scope(p_entity_type,p_entity_id);
 if s.branch_id is null then
  v_can_view:=private.has_org_permission(s.view_permissions,s.organization_id);
  v_can_manage:=private.has_org_permission(array[s.manage_permission]::text[],s.organization_id);
 else
  v_can_view:=private.has_any_permission(s.view_permissions,s.branch_id);
  v_can_manage:=private.has_permission(s.manage_permission,s.branch_id);
 end if;
 if not v_can_view then raise exception 'You do not have permission to view custom fields for this record' using errcode='42501'; end if;
 select coalesce(jsonb_agg(jsonb_build_object(
  'field_id',d.id,'field_key',d.field_key,'label_ar',d.label_ar,'label_en',d.label_en,
  'field_type',d.field_type,'is_required',d.is_required,'options',d.options,'sort_order',d.sort_order,'value',v.value
 ) order by d.sort_order,d.created_at,d.field_key),'[]'::jsonb)
 into v_fields
 from public.custom_field_definitions d
 left join public.custom_field_values v
  on v.field_id=d.id and v.entity_id=p_entity_id and v.entity_type=p_entity_type
   and v.organization_id=s.organization_id and v.branch_id is not distinct from s.branch_id
 where d.organization_id=s.organization_id and d.entity_type=p_entity_type and d.is_active;
 return jsonb_build_object('can_manage',v_can_manage,'fields',v_fields);
end;
$$;

create or replace function private.save_custom_field_values_impl(p_entity_type text,p_entity_id uuid,p_values jsonb)
returns integer language plpgsql security definer set search_path=public,private,pg_temp
as $$
declare s record;v_can_manage boolean;v_item jsonb;d public.custom_field_definitions%rowtype;
 v_value jsonb;v_found boolean;v_count integer:=0;v_total integer;v_distinct integer;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 if p_values is null or jsonb_typeof(p_values)<>'array' or jsonb_array_length(p_values)>100 then
  raise exception 'Custom field values must be a JSON array with at most 100 entries' using errcode='22023';
 end if;
 select * into s from private.resolve_custom_field_scope(p_entity_type,p_entity_id);
 if s.branch_id is null then v_can_manage:=private.has_org_permission(array[s.manage_permission]::text[],s.organization_id);
 else v_can_manage:=private.has_permission(s.manage_permission,s.branch_id); end if;
 if not v_can_manage then raise exception 'You do not have permission to edit custom fields for this record' using errcode='42501'; end if;

 select count(*),count(distinct x.item->>'field_id') into v_total,v_distinct
 from jsonb_array_elements(p_values) x(item);
 if v_total<>v_distinct then raise exception 'Custom field values contain duplicate field identifiers' using errcode='22023'; end if;

 for v_item in select value from jsonb_array_elements(p_values) loop
  if nullif(v_item->>'field_id','') is null then raise exception 'Each custom field value requires a field identifier' using errcode='22023'; end if;
  if not exists(select 1 from public.custom_field_definitions defs
   where defs.id=(v_item->>'field_id')::uuid and defs.organization_id=s.organization_id
    and defs.entity_type=p_entity_type and defs.is_active) then
   raise exception 'Custom field does not belong to this record type or is inactive' using errcode='42501';
  end if;
 end loop;

 for d in select * from public.custom_field_definitions
  where organization_id=s.organization_id and entity_type=p_entity_type and is_active
  order by sort_order,created_at,field_key
 loop
  select x.item->'value' into v_value from jsonb_array_elements(p_values) x(item)
   where x.item->>'field_id'=d.id::text;
  v_found:=found;
  if not v_found then
   if d.is_required then raise exception 'Required custom field is missing: %',d.field_key using errcode='23514'; end if;
   continue;
  end if;
  if v_value is null or v_value='null'::jsonb or (d.field_type='text' and nullif(trim(v_value#>>'{}'),'') is null) then
   if d.is_required then raise exception 'Required custom field is empty: %',d.field_key using errcode='23514'; end if;
   delete from public.custom_field_values where field_id=d.id and entity_id=p_entity_id;
   v_count:=v_count+1;
   continue;
  end if;
  perform private.assert_custom_field_value(d.field_type,v_value,d.options);
  insert into public.custom_field_values(organization_id,branch_id,entity_type,entity_id,field_id,value,created_by,updated_by)
  values(s.organization_id,s.branch_id,p_entity_type,p_entity_id,d.id,v_value,auth.uid(),auth.uid())
  on conflict(field_id,entity_id) do update set value=excluded.value,updated_by=auth.uid(),updated_at=now();
  v_count:=v_count+1;
 end loop;

 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
 values(s.organization_id,s.branch_id,auth.uid(),'custom_fields.values_saved',p_entity_type,p_entity_id,
  jsonb_build_object('field_count',v_count));
 return v_count;
end;
$$;

revoke all on function private.resolve_custom_field_scope(text,uuid),
 private.assert_custom_field_options(text,jsonb),private.assert_custom_field_value(text,jsonb,jsonb)
from public,anon,authenticated;
revoke all on function private.list_custom_field_definitions_impl(uuid,text),
 private.create_custom_field_definition_impl(uuid,text,text,text,text,text,boolean,jsonb,integer),
 private.update_custom_field_definition_impl(uuid,text,text,boolean,jsonb,integer),
 private.deactivate_custom_field_definition_impl(uuid),
 private.get_custom_fields_impl(text,uuid),private.save_custom_field_values_impl(text,uuid,jsonb)
from public,anon;
grant execute on function private.list_custom_field_definitions_impl(uuid,text),
 private.create_custom_field_definition_impl(uuid,text,text,text,text,text,boolean,jsonb,integer),
 private.update_custom_field_definition_impl(uuid,text,text,boolean,jsonb,integer),
 private.deactivate_custom_field_definition_impl(uuid),
 private.get_custom_fields_impl(text,uuid),private.save_custom_field_values_impl(text,uuid,jsonb)
to authenticated;

create or replace function public.list_custom_field_definitions(p_organization_id uuid,p_entity_type text)
returns table(id uuid,entity_type text,field_key text,label_ar text,label_en text,field_type text,is_required boolean,options jsonb,sort_order integer,is_active boolean,created_at timestamptz,updated_at timestamptz)
language sql security invoker set search_path=public,private,pg_temp
as $$ select * from private.list_custom_field_definitions_impl(p_organization_id,p_entity_type); $$;

create or replace function public.create_custom_field_definition(
 p_organization_id uuid,p_entity_type text,p_field_key text,p_label_ar text,p_label_en text,
 p_field_type text,p_is_required boolean,p_options jsonb,p_sort_order integer
)
returns uuid language sql security invoker set search_path=public,private,pg_temp
as $$ select private.create_custom_field_definition_impl(p_organization_id,p_entity_type,p_field_key,p_label_ar,p_label_en,p_field_type,p_is_required,p_options,p_sort_order); $$;

create or replace function public.update_custom_field_definition(p_field_id uuid,p_label_ar text,p_label_en text,p_is_required boolean,p_options jsonb,p_sort_order integer)
returns void language sql security invoker set search_path=public,private,pg_temp
as $$ select private.update_custom_field_definition_impl(p_field_id,p_label_ar,p_label_en,p_is_required,p_options,p_sort_order); $$;

create or replace function public.deactivate_custom_field_definition(p_field_id uuid)
returns void language sql security invoker set search_path=public,private,pg_temp
as $$ select private.deactivate_custom_field_definition_impl(p_field_id); $$;

create or replace function public.get_custom_fields(p_entity_type text,p_entity_id uuid)
returns jsonb language sql stable security invoker set search_path=public,private,pg_temp
as $$ select private.get_custom_fields_impl(p_entity_type,p_entity_id); $$;

create or replace function public.save_custom_field_values(p_entity_type text,p_entity_id uuid,p_values jsonb)
returns integer language sql security invoker set search_path=public,private,pg_temp
as $$ select private.save_custom_field_values_impl(p_entity_type,p_entity_id,p_values); $$;

revoke all on function public.list_custom_field_definitions(uuid,text),
 public.create_custom_field_definition(uuid,text,text,text,text,text,boolean,jsonb,integer),
 public.update_custom_field_definition(uuid,text,text,boolean,jsonb,integer),
 public.deactivate_custom_field_definition(uuid),public.get_custom_fields(text,uuid),
 public.save_custom_field_values(text,uuid,jsonb)
from public,anon;
grant execute on function public.list_custom_field_definitions(uuid,text),
 public.create_custom_field_definition(uuid,text,text,text,text,text,boolean,jsonb,integer),
 public.update_custom_field_definition(uuid,text,text,boolean,jsonb,integer),
 public.deactivate_custom_field_definition(uuid),public.get_custom_fields(text,uuid),
 public.save_custom_field_values(text,uuid,jsonb)
to authenticated;
