-- Optional cost-center attribution for quality rework, inherited by material and cost journals.
alter table public.production_rework_orders
 add column if not exists cost_center_id uuid references public.cost_centers(id);
alter table public.production_cost_entries
 add column if not exists cost_center_id uuid references public.cost_centers(id);
alter table public.subcontract_job_costs
 add column if not exists cost_center_id uuid references public.cost_centers(id);

create index if not exists production_rework_cost_center_idx on public.production_rework_orders(cost_center_id) where cost_center_id is not null;
create index if not exists production_cost_entries_cost_center_idx on public.production_cost_entries(cost_center_id) where cost_center_id is not null;
create index if not exists subcontract_job_costs_cost_center_idx on public.subcontract_job_costs(cost_center_id) where cost_center_id is not null;

drop policy if exists cost_centers_select_manufacturing on public.cost_centers;
create policy cost_centers_select_manufacturing on public.cost_centers
 for select to authenticated
 using(private.has_permission('production.manage',branch_id) or private.has_permission('subcontracting.manage',branch_id));

create or replace function private.set_quality_rework_cost_center_impl(p_rework_order_id uuid,p_cost_center_id uuid)
returns void language plpgsql security definer
set search_path=public,private,pg_temp
as $$
declare rw public.production_rework_orders%rowtype;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select * into rw from public.production_rework_orders where id=p_rework_order_id for update;
 if not found then raise exception 'Rework order not found' using errcode='P0002'; end if;
 if not private.has_permission(case when rw.source_type='production_order' then 'production.manage' else 'subcontracting.manage' end,rw.branch_id) then
  raise exception 'Permission denied' using errcode='42501';
 end if;
 if rw.status not in ('open','in_progress') then raise exception 'Cost center is locked after rework completion' using errcode='22023'; end if;
 if exists(select 1 from public.quality_rework_material_transactions where rework_order_id=rw.id)
  or exists(select 1 from public.production_cost_entries where production_rework_order_id=rw.id)
  or exists(select 1 from public.subcontract_job_costs where production_rework_order_id=rw.id) then
  raise exception 'Cost center must be assigned before recording rework materials or costs' using errcode='22023';
 end if;
 if p_cost_center_id is not null and not exists(
  select 1 from public.cost_centers where id=p_cost_center_id and branch_id=rw.branch_id and is_active
 ) then raise exception 'Cost center must be active and belong to the rework branch' using errcode='23503'; end if;
 update public.production_rework_orders set cost_center_id=p_cost_center_id where id=rw.id;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,before_data,after_data)
 values(rw.organization_id,rw.branch_id,auth.uid(),'quality.rework.cost_center_assigned','production_rework_orders',rw.id,
  jsonb_build_object('cost_center_id',rw.cost_center_id),jsonb_build_object('cost_center_id',p_cost_center_id));
end $$;

create or replace function public.set_quality_rework_cost_center(p_rework_order_id uuid,p_cost_center_id uuid)
returns void language sql
set search_path=public,private,pg_temp
as $$ select private.set_quality_rework_cost_center_impl(p_rework_order_id,p_cost_center_id); $$;

create or replace function private.set_rework_cost_center_on_cost_entry()
returns trigger language plpgsql security definer
set search_path=public,private,pg_temp
as $$
declare v_cost_center uuid;
begin
 if new.production_rework_order_id is not null then
  select cost_center_id into v_cost_center from public.production_rework_orders where id=new.production_rework_order_id;
  if new.cost_center_id is not null and new.cost_center_id is distinct from v_cost_center then
   raise exception 'Rework cost center must match the rework order';
  end if;
  new.cost_center_id:=v_cost_center;
 end if;
 return new;
end $$;

create or replace function private.apply_rework_stock_cost_center_to_journal()
returns trigger language plpgsql security definer
set search_path=public,private,pg_temp
as $$
declare v_cost_center uuid;
begin
 if new.production_rework_order_id is null or new.journal_id is null or new.journal_id is not distinct from old.journal_id then return new; end if;
 select cost_center_id into v_cost_center from public.production_rework_orders where id=new.production_rework_order_id;
 if v_cost_center is not null then
  update public.journal_lines set cost_center_id=v_cost_center where journal_id=new.journal_id;
 end if;
 return new;
end $$;

create or replace function private.apply_production_cost_center_to_journal()
returns trigger language plpgsql security definer
set search_path=public,private,pg_temp
as $$
begin
 if new.journal_id is not null and new.journal_id is distinct from old.journal_id and new.cost_center_id is not null then
  update public.journal_lines set cost_center_id=new.cost_center_id where journal_id=new.journal_id;
 end if;
 return new;
end $$;

create or replace function private.apply_subcontract_cost_center_to_journal()
returns trigger language plpgsql security definer
set search_path=public,private,pg_temp
as $$
begin
 if new.journal_id is not null and new.journal_id is distinct from old.journal_id and new.cost_center_id is not null then
  update public.journal_lines set cost_center_id=new.cost_center_id where journal_id=new.journal_id;
 end if;
 return new;
end $$;

drop trigger if exists set_rework_cost_center_on_production_entry on public.production_cost_entries;
create trigger set_rework_cost_center_on_production_entry before insert on public.production_cost_entries
 for each row execute function private.set_rework_cost_center_on_cost_entry();
drop trigger if exists set_rework_cost_center_on_subcontract_entry on public.subcontract_job_costs;
create trigger set_rework_cost_center_on_subcontract_entry before insert on public.subcontract_job_costs
 for each row execute function private.set_rework_cost_center_on_cost_entry();

drop trigger if exists apply_rework_stock_cost_center_to_journal on public.stock_movements;
create trigger apply_rework_stock_cost_center_to_journal after update of journal_id on public.stock_movements
 for each row execute function private.apply_rework_stock_cost_center_to_journal();
drop trigger if exists apply_production_cost_center_to_journal on public.production_cost_entries;
create trigger apply_production_cost_center_to_journal after update of journal_id on public.production_cost_entries
 for each row execute function private.apply_production_cost_center_to_journal();
drop trigger if exists apply_subcontract_cost_center_to_journal on public.subcontract_job_costs;
create trigger apply_subcontract_cost_center_to_journal after update of journal_id on public.subcontract_job_costs
 for each row execute function private.apply_subcontract_cost_center_to_journal();

revoke all on function private.set_quality_rework_cost_center_impl(uuid,uuid),
 private.set_rework_cost_center_on_cost_entry(),private.apply_rework_stock_cost_center_to_journal(),
 private.apply_production_cost_center_to_journal(),private.apply_subcontract_cost_center_to_journal()
from public,anon,authenticated;
revoke all on function public.set_quality_rework_cost_center(uuid,uuid) from public,anon;
grant execute on function public.set_quality_rework_cost_center(uuid,uuid) to authenticated;
grant execute on function private.set_quality_rework_cost_center_impl(uuid,uuid) to authenticated;
