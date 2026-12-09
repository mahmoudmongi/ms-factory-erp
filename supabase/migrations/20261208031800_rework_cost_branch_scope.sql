-- Add branch ownership to all rework material/cost ledgers so realtime stays branch-scoped.
alter table public.quality_rework_material_transactions
 add column if not exists branch_id uuid references public.branches(id);
alter table public.production_cost_entries
 add column if not exists branch_id uuid references public.branches(id);
alter table public.subcontract_job_costs
 add column if not exists branch_id uuid references public.branches(id);

update public.quality_rework_material_transactions t
 set branch_id=rw.branch_id
from public.production_rework_orders rw
where rw.id=t.rework_order_id and t.branch_id is null;
update public.production_cost_entries t
 set branch_id=o.branch_id
from public.production_orders o
where o.id=t.production_order_id and t.branch_id is null;
update public.subcontract_job_costs t
 set branch_id=j.branch_id
from public.subcontract_jobs j
where j.id=t.subcontract_job_id and t.branch_id is null;

alter table public.quality_rework_material_transactions alter column branch_id set not null;
alter table public.production_cost_entries alter column branch_id set not null;
alter table public.subcontract_job_costs alter column branch_id set not null;

create index if not exists quality_rework_material_branch_idx on public.quality_rework_material_transactions(branch_id);
create index if not exists production_cost_entries_branch_idx on public.production_cost_entries(branch_id);
create index if not exists subcontract_job_costs_branch_idx on public.subcontract_job_costs(branch_id);

create or replace function private.set_quality_rework_material_branch()
returns trigger language plpgsql security definer
set search_path=public,private,pg_temp
as $$
declare v_branch uuid;
begin
 select branch_id into v_branch from public.production_rework_orders where id=new.rework_order_id;
 if not found then raise exception 'Rework order does not exist'; end if;
 if new.branch_id is not null and new.branch_id<>v_branch then raise exception 'Rework material branch mismatch'; end if;
 new.branch_id:=v_branch;
 return new;
end $$;

create or replace function private.set_production_cost_entry_branch()
returns trigger language plpgsql security definer
set search_path=public,private,pg_temp
as $$
declare v_branch uuid;
begin
 select branch_id into v_branch from public.production_orders where id=new.production_order_id;
 if not found then raise exception 'Production order does not exist'; end if;
 if new.branch_id is not null and new.branch_id<>v_branch then raise exception 'Production cost branch mismatch'; end if;
 new.branch_id:=v_branch;
 return new;
end $$;

create or replace function private.set_subcontract_cost_entry_branch()
returns trigger language plpgsql security definer
set search_path=public,private,pg_temp
as $$
declare v_branch uuid;
begin
 select branch_id into v_branch from public.subcontract_jobs where id=new.subcontract_job_id;
 if not found then raise exception 'Subcontract job does not exist'; end if;
 if new.branch_id is not null and new.branch_id<>v_branch then raise exception 'Subcontract cost branch mismatch'; end if;
 new.branch_id:=v_branch;
 return new;
end $$;

drop trigger if exists set_quality_rework_material_branch on public.quality_rework_material_transactions;
create trigger set_quality_rework_material_branch before insert or update of rework_order_id,branch_id
on public.quality_rework_material_transactions for each row execute function private.set_quality_rework_material_branch();

drop trigger if exists set_production_cost_entry_branch on public.production_cost_entries;
create trigger set_production_cost_entry_branch before insert or update of production_order_id,branch_id
on public.production_cost_entries for each row execute function private.set_production_cost_entry_branch();

drop trigger if exists set_subcontract_cost_entry_branch on public.subcontract_job_costs;
create trigger set_subcontract_cost_entry_branch before insert or update of subcontract_job_id,branch_id
on public.subcontract_job_costs for each row execute function private.set_subcontract_cost_entry_branch();

revoke all on function private.set_quality_rework_material_branch(),
 private.set_production_cost_entry_branch(),private.set_subcontract_cost_entry_branch()
from public,anon,authenticated;
