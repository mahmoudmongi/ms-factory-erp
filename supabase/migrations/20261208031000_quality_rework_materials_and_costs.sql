-- Rework material issue/return/consumption and additional costs.
-- Rework materials are tracked separately from the original BOM to prevent double consumption.

alter table public.stock_movements
  add column if not exists production_rework_order_id uuid
  references public.production_rework_orders(id) on delete restrict;

alter table public.production_cost_entries
  add column if not exists production_rework_order_id uuid
  references public.production_rework_orders(id) on delete restrict,
  add column if not exists rework_reference text;

alter table public.subcontract_job_costs
  add column if not exists production_rework_order_id uuid
  references public.production_rework_orders(id) on delete restrict,
  add column if not exists rework_reference text;

create unique index if not exists production_cost_entries_rework_reference_uidx
  on public.production_cost_entries(production_rework_order_id,rework_reference)
  where production_rework_order_id is not null and rework_reference is not null;
create unique index if not exists subcontract_job_costs_rework_reference_uidx
  on public.subcontract_job_costs(production_rework_order_id,rework_reference)
  where production_rework_order_id is not null and rework_reference is not null;
create index if not exists stock_movements_production_rework_order_idx
  on public.stock_movements(production_rework_order_id) where production_rework_order_id is not null;

create table if not exists public.quality_rework_material_transactions(
  id uuid primary key default gen_random_uuid(),
  rework_order_id uuid not null references public.production_rework_orders(id) on delete restrict,
  reference_code text not null,
  movement_type text not null check(movement_type in ('issued','returned','consumed','waste')),
  product_id uuid not null references public.products(id),
  variant_id uuid references public.product_variants(id),
  quantity numeric not null check(quantity>0),
  unit_code text not null references public.units_of_measure(code),
  unit_cost numeric not null default 0 check(unit_cost>=0),
  warehouse_id uuid references public.warehouses(id),
  stock_movement_id uuid unique references public.stock_movements(id),
  transaction_date date not null default current_date,
  notes text,
  created_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now(),
  constraint quality_rework_material_reference_uidx unique(rework_order_id,reference_code),
  constraint quality_rework_material_stock_link_check check(
    (movement_type in ('issued','returned') and warehouse_id is not null and stock_movement_id is not null)
    or (movement_type in ('consumed','waste') and stock_movement_id is null)
  )
);

alter table public.quality_rework_material_transactions enable row level security;
revoke all on public.quality_rework_material_transactions from anon,authenticated;
grant select on public.quality_rework_material_transactions to authenticated;
create policy quality_rework_material_transactions_select
on public.quality_rework_material_transactions for select to authenticated
using(exists(
  select 1 from public.production_rework_orders rw
  where rw.id=rework_order_id
    and private.has_permission(case when rw.source_type='production_order' then 'production.manage' else 'subcontracting.manage' end,rw.branch_id)
));

create or replace function private.validate_quality_rework_stock_movement()
returns trigger language plpgsql security definer
set search_path=public,private,pg_temp
as $$
declare rw public.production_rework_orders%rowtype;
begin
 if new.production_rework_order_id is null then return new; end if;
 select * into rw from public.production_rework_orders where id=new.production_rework_order_id;
 if not found then raise exception 'Quality rework order does not exist'; end if;
 if rw.source_type='production_order' then
  if new.production_order_id is distinct from rw.source_id
    or new.subcontract_job_id is not null
    or new.movement_type not in ('production_issue','production_return') then
   raise exception 'Rework stock movement does not match its production order';
  end if;
 else
  if new.subcontract_job_id is distinct from rw.source_id
    or new.production_order_id is not null
    or new.movement_type not in ('subcontract_sent','subcontract_return') then
   raise exception 'Rework stock movement does not match its subcontract job';
  end if;
 end if;
 if new.movement_type in ('production_issue','subcontract_sent') and (new.quantity_out<=0 or new.quantity_in<>0) then
  raise exception 'Rework material issue must be an outbound movement';
 end if;
 if new.movement_type in ('production_return','subcontract_return') and (new.quantity_in<=0 or new.quantity_out<>0) then
  raise exception 'Rework material return must be an inbound movement';
 end if;
 return new;
end $$;

drop trigger if exists validate_quality_rework_stock_movement on public.stock_movements;
create trigger validate_quality_rework_stock_movement
before insert on public.stock_movements
for each row execute function private.validate_quality_rework_stock_movement();

create or replace function private.record_quality_rework_materials_impl(p_rework_order_id uuid,p_lines jsonb)
returns void language plpgsql security definer
set search_path=public,private,pg_temp
as $$
declare
 rw public.production_rework_orders%rowtype;
 ln jsonb;
 v_ref text;
 v_type text;
 v_product uuid;
 v_variant uuid;
 v_qty numeric;
 v_wh uuid;
 v_unit text;
 v_cost numeric;
 v_available numeric;
 v_issued numeric;
 v_used numeric;
 v_movement uuid;
 v_existing public.quality_rework_material_transactions%rowtype;
 v_movement_type text;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 if jsonb_typeof(coalesce(p_lines,'[]'::jsonb))<>'array' or jsonb_array_length(coalesce(p_lines,'[]'::jsonb))=0 then
  raise exception 'At least one rework material line is required' using errcode='22023';
 end if;
 select * into rw from public.production_rework_orders where id=p_rework_order_id for update;
 if not found then raise exception 'Rework order not found' using errcode='P0002'; end if;
 if not private.has_permission(case when rw.source_type='production_order' then 'production.manage' else 'subcontracting.manage' end,rw.branch_id)
   or not private.has_permission('inventory.move',rw.branch_id) then
  raise exception 'Permission denied' using errcode='42501';
 end if;
 if rw.status not in ('open','in_progress') then raise exception 'Rework order is not open for material transactions' using errcode='22023'; end if;
 if (rw.source_type='production_order' and exists(select 1 from public.production_receipts where production_order_id=rw.source_id))
   or (rw.source_type='subcontract_job' and exists(select 1 from public.subcontract_job_receipts where subcontract_job_id=rw.source_id)) then
  raise exception 'Rework material transactions are locked after source output receipt' using errcode='22023';
 end if;

 for ln in select value from jsonb_array_elements(p_lines) loop
  v_ref:=nullif(trim(ln->>'reference_code'),'');
  v_type:=ln->>'movement_type';
  v_product:=nullif(ln->>'product_id','')::uuid;
  v_variant:=nullif(ln->>'variant_id','')::uuid;
  v_qty:=nullif(ln->>'quantity','')::numeric;
  v_wh:=nullif(ln->>'warehouse_id','')::uuid;
  if v_ref is null or length(v_ref)>100 or v_type not in ('issued','returned','consumed','waste')
    or v_product is null or v_qty is null or v_qty<=0 then
   raise exception 'Rework material line is invalid' using errcode='22023';
  end if;

  select * into v_existing from public.quality_rework_material_transactions
   where rework_order_id=rw.id and reference_code=v_ref;
  if found then
   if v_existing.movement_type<>v_type or v_existing.product_id<>v_product
     or v_existing.variant_id is distinct from v_variant or v_existing.quantity<>v_qty
     or v_existing.warehouse_id is distinct from v_wh then
    raise exception 'Rework material reference was already used with different values' using errcode='23505';
   end if;
   continue;
  end if;

  select base_unit into v_unit from public.products
   where id=v_product and organization_id=rw.organization_id and is_active;
  if not found then raise exception 'Rework material product is inactive or outside the organization' using errcode='23503'; end if;
  if v_variant is not null and not exists(select 1 from public.product_variants where id=v_variant and product_id=v_product) then
   raise exception 'Rework material variant does not belong to the product' using errcode='23503';
  end if;

  if v_type='issued' then
   if v_wh is null or not exists(select 1 from public.warehouses where id=v_wh and branch_id=rw.branch_id and is_active) then
    raise exception 'A valid issue warehouse is required' using errcode='22023';
   end if;
   perform pg_advisory_xact_lock(hashtextextended(v_wh::text||':'||v_product::text||':'||coalesce(v_variant::text,''),0));
   select coalesce(sum(quantity_in-quantity_out),0) into v_available from public.stock_movements
    where warehouse_id=v_wh and product_id=v_product and variant_id is not distinct from v_variant;
   if v_available<v_qty then raise exception 'Insufficient stock for rework material: available %, required %',v_available,v_qty using errcode='23514'; end if;
   select case when coalesce(sum(quantity_in-quantity_out),0)>0
     then greatest(0,sum((quantity_in-quantity_out)*unit_cost)/sum(quantity_in-quantity_out)) else 0 end
    into v_cost from public.stock_movements where warehouse_id=v_wh and product_id=v_product and variant_id is not distinct from v_variant;
   v_movement_type:=case when rw.source_type='production_order' then 'production_issue' else 'subcontract_sent' end;
   insert into public.stock_movements(organization_id,branch_id,warehouse_id,product_id,variant_id,movement_date,movement_type,
    quantity_in,quantity_out,unit_cost,created_by,entered_quantity,unit_code,conversion_to_base,production_order_id,subcontract_job_id,production_rework_order_id)
   values(rw.organization_id,rw.branch_id,v_wh,v_product,v_variant,now(),v_movement_type,0,v_qty,v_cost,auth.uid(),v_qty,v_unit,1,
    case when rw.source_type='production_order' then rw.source_id end,
    case when rw.source_type='subcontract_job' then rw.source_id end,rw.id) returning id into v_movement;
  elsif v_type='returned' then
   if v_wh is null or not exists(select 1 from public.warehouses where id=v_wh and branch_id=rw.branch_id and is_active) then
    raise exception 'A valid return warehouse is required' using errcode='22023';
   end if;
   select coalesce(sum(quantity),0),case when coalesce(sum(quantity),0)>0 then sum(quantity*unit_cost)/sum(quantity) else 0 end
    into v_issued,v_cost from public.quality_rework_material_transactions
    where rework_order_id=rw.id and product_id=v_product and variant_id is not distinct from v_variant and movement_type='issued';
   select coalesce(sum(quantity),0) into v_used from public.quality_rework_material_transactions
    where rework_order_id=rw.id and product_id=v_product and variant_id is not distinct from v_variant and movement_type='returned';
   if v_issued-v_used<v_qty then raise exception 'Rework return exceeds the issued balance' using errcode='23514'; end if;
   v_movement_type:=case when rw.source_type='production_order' then 'production_return' else 'subcontract_return' end;
   insert into public.stock_movements(organization_id,branch_id,warehouse_id,product_id,variant_id,movement_date,movement_type,
    quantity_in,quantity_out,unit_cost,created_by,entered_quantity,unit_code,conversion_to_base,production_order_id,subcontract_job_id,production_rework_order_id)
   values(rw.organization_id,rw.branch_id,v_wh,v_product,v_variant,now(),v_movement_type,v_qty,0,v_cost,auth.uid(),v_qty,v_unit,1,
    case when rw.source_type='production_order' then rw.source_id end,
    case when rw.source_type='subcontract_job' then rw.source_id end,rw.id) returning id into v_movement;
  else
   select coalesce(sum(quantity),0) into v_issued from public.quality_rework_material_transactions
    where rework_order_id=rw.id and product_id=v_product and variant_id is not distinct from v_variant and movement_type='issued';
   select coalesce(sum(quantity),0) into v_used from public.quality_rework_material_transactions
    where rework_order_id=rw.id and product_id=v_product and variant_id is not distinct from v_variant and movement_type in ('returned','consumed','waste');
   if v_issued-v_used<v_qty then raise exception 'Rework material usage exceeds the issued balance' using errcode='23514'; end if;
   select coalesce(sum(quantity*unit_cost)/nullif(sum(quantity),0),0) into v_cost from public.quality_rework_material_transactions
    where rework_order_id=rw.id and product_id=v_product and variant_id is not distinct from v_variant and movement_type='issued';
   v_movement:=null;v_wh:=null;
  end if;

  insert into public.quality_rework_material_transactions(rework_order_id,reference_code,movement_type,product_id,variant_id,quantity,
   unit_code,unit_cost,warehouse_id,stock_movement_id,transaction_date,notes,created_by)
  values(rw.id,v_ref,v_type,v_product,v_variant,v_qty,v_unit,coalesce(v_cost,0),v_wh,v_movement,current_date,
   nullif(ln->>'notes',''),auth.uid());
 end loop;
 update public.production_rework_orders set status='in_progress' where id=rw.id and status='open';
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
 values(rw.organization_id,rw.branch_id,auth.uid(),'quality.rework.materials_recorded','production_rework_orders',rw.id,
  jsonb_build_object('line_count',jsonb_array_length(p_lines)));
end $$;

create or replace function public.record_quality_rework_materials(p_rework_order_id uuid,p_lines jsonb)
returns void language sql set search_path=public,private,pg_temp
as $$ select private.record_quality_rework_materials_impl(p_rework_order_id,p_lines); $$;

create or replace function private.add_quality_rework_cost_impl(
 p_rework_order_id uuid,p_reference text,p_description text,p_amount numeric,p_currency_code text,p_exchange_rate numeric,p_cost_date date
) returns uuid language plpgsql security definer set search_path=public,private,pg_temp
as $$
declare
 rw public.production_rework_orders%rowtype;
 v_id uuid;
 v_existing_amount numeric;
 v_existing_currency text;
 v_existing_rate numeric;
 v_existing_description text;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 if nullif(trim(p_reference),'') is null or length(p_reference)>100 or nullif(trim(p_description),'') is null
   or p_amount is null or p_amount<=0 or p_exchange_rate is null or p_exchange_rate<=0
   or p_currency_code is null or p_cost_date is null then
  raise exception 'Rework cost details are invalid' using errcode='22023';
 end if;
 select * into rw from public.production_rework_orders where id=p_rework_order_id for update;
 if not found then raise exception 'Rework order not found' using errcode='P0002'; end if;
 if not private.has_permission(case when rw.source_type='production_order' then 'production.manage' else 'subcontracting.manage' end,rw.branch_id) then
  raise exception 'Permission denied' using errcode='42501';
 end if;
 if rw.status not in ('open','in_progress') then raise exception 'Rework cost is locked after completion' using errcode='22023'; end if;
 if (rw.source_type='production_order' and exists(select 1 from public.production_receipts where production_order_id=rw.source_id))
  or (rw.source_type='subcontract_job' and exists(select 1 from public.subcontract_job_receipts where subcontract_job_id=rw.source_id)) then
  raise exception 'Rework cost is locked after source output receipt' using errcode='22023';
 end if;

 if rw.source_type='production_order' then
  select id,amount,currency_code,exchange_rate,description into v_id,v_existing_amount,v_existing_currency,v_existing_rate,v_existing_description
   from public.production_cost_entries where production_rework_order_id=rw.id and rework_reference=trim(p_reference);
 else
  select id,amount,currency_code,exchange_rate,description into v_id,v_existing_amount,v_existing_currency,v_existing_rate,v_existing_description
   from public.subcontract_job_costs where production_rework_order_id=rw.id and rework_reference=trim(p_reference);
 end if;
 if v_id is not null then
  if v_existing_amount<>p_amount or v_existing_currency<>p_currency_code or v_existing_rate<>p_exchange_rate or v_existing_description<>trim(p_description) then
   raise exception 'Rework cost reference was already used with different values' using errcode='23505';
  end if;
  return v_id;
 end if;

 if rw.source_type='production_order' then
  insert into public.production_cost_entries(production_order_id,cost_type,description,amount,currency_code,exchange_rate,cost_date,created_by,production_rework_order_id,rework_reference)
  values(rw.source_id,'other','Rework / '||rw.rework_number||' / '||trim(p_description),p_amount,p_currency_code,p_exchange_rate,p_cost_date,auth.uid(),rw.id,trim(p_reference))
  returning id into v_id;
 else
  insert into public.subcontract_job_costs(subcontract_job_id,cost_type,description,amount,currency_code,exchange_rate,cost_date,created_by,production_rework_order_id,rework_reference)
  values(rw.source_id,'other','Rework / '||rw.rework_number||' / '||trim(p_description),p_amount,p_currency_code,p_exchange_rate,p_cost_date,auth.uid(),rw.id,trim(p_reference))
  returning id into v_id;
 end if;
 update public.production_rework_orders set additional_cost_base=additional_cost_base+round(p_amount*p_exchange_rate,4) where id=rw.id;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
 values(rw.organization_id,rw.branch_id,auth.uid(),'quality.rework.cost_recorded','production_rework_orders',rw.id,
  jsonb_build_object('cost_entry_id',v_id,'amount',p_amount,'currency_code',p_currency_code,'exchange_rate',p_exchange_rate,'base_amount',round(p_amount*p_exchange_rate,4)));
 return v_id;
end $$;

create or replace function public.add_quality_rework_cost(
 p_rework_order_id uuid,p_reference text,p_description text,p_amount numeric,p_currency_code text,p_exchange_rate numeric,p_cost_date date
) returns uuid language sql set search_path=public,private,pg_temp
as $$ select private.add_quality_rework_cost_impl(p_rework_order_id,p_reference,p_description,p_amount,p_currency_code,p_exchange_rate,p_cost_date); $$;

create or replace function private.complete_quality_rework_impl(p_id uuid,p_notes text)
returns void language plpgsql security definer set search_path=public,private,pg_temp
as $$
declare rw public.production_rework_orders%rowtype;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select * into rw from public.production_rework_orders where id=p_id for update;
 if not found then raise exception 'Rework order not found' using errcode='P0002'; end if;
 if not private.has_permission(case when rw.source_type='production_order' then 'production.manage' else 'subcontracting.manage' end,rw.branch_id)
   or not private.has_permission('inventory.move',rw.branch_id) then raise exception 'Permission denied' using errcode='42501'; end if;
 if rw.status not in ('open','in_progress') then raise exception 'Rework order is not open' using errcode='22023'; end if;
 if exists(
  select 1 from public.quality_rework_material_transactions issued
  where issued.rework_order_id=rw.id and issued.movement_type='issued'
   and issued.quantity > coalesce((select sum(done.quantity) from public.quality_rework_material_transactions done
    where done.rework_order_id=rw.id and done.product_id=issued.product_id
      and done.variant_id is not distinct from issued.variant_id
      and done.movement_type in ('returned','consumed','waste')),0)
 ) then raise exception 'Rework materials must be consumed, returned or written off before completion' using errcode='23514'; end if;
 update public.production_rework_orders set status='completed',completed_quantity=rework_quantity,completed_at=now(),completion_notes=p_notes where id=p_id;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,before_data,after_data)
 values(rw.organization_id,rw.branch_id,auth.uid(),'quality.rework.completed','production_rework_orders',p_id,
  jsonb_build_object('status',rw.status),jsonb_build_object('status','completed','completed_quantity',rw.rework_quantity,
   'additional_cost_base',rw.additional_cost_base,'requires_reinspection',true));
end $$;

revoke all on function private.validate_quality_rework_stock_movement(),private.record_quality_rework_materials_impl(uuid,jsonb),
 private.add_quality_rework_cost_impl(uuid,text,text,numeric,text,numeric,date),
 private.complete_quality_rework_impl(uuid,text) from public,anon,authenticated;
revoke all on function public.record_quality_rework_materials(uuid,jsonb),
 public.add_quality_rework_cost(uuid,text,text,numeric,text,numeric,date) from public,anon;
grant execute on function public.record_quality_rework_materials(uuid,jsonb),
 public.add_quality_rework_cost(uuid,text,text,numeric,text,numeric,date) to authenticated;
