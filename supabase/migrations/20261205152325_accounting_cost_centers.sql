-- Branch-scoped cost centers and journal-line allocation.
create table if not exists public.cost_centers (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  branch_id uuid not null references public.branches(id) on delete cascade,
  code text not null,
  name_ar text not null,
  name_en text,
  parent_id uuid,
  is_active boolean not null default true,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint cost_centers_code_branch_key unique(branch_id, code),
  constraint cost_centers_id_branch_org_key unique(id, branch_id, organization_id),
  constraint cost_centers_parent_same_branch_fk
    foreign key(parent_id, branch_id, organization_id)
    references public.cost_centers(id, branch_id, organization_id)
    on delete restrict,
  constraint cost_centers_code_nonempty check (length(trim(code)) > 0),
  constraint cost_centers_name_nonempty check (length(trim(name_ar)) > 0)
);

alter table public.cost_centers enable row level security;

-- The cost-centers table and policies may already exist in an environment
-- where the foundation migration was applied before this delivery branch.
drop policy if exists cost_centers_select_branch on public.cost_centers;
drop policy if exists cost_centers_insert_branch on public.cost_centers;
drop policy if exists cost_centers_update_branch on public.cost_centers;
drop policy if exists cost_centers_delete_branch on public.cost_centers;

create policy cost_centers_select_branch
on public.cost_centers for select to authenticated
using (
  private.has_permission('accounting.view', branch_id)
  or private.has_permission('reports.view', branch_id)
);

create policy cost_centers_insert_branch
on public.cost_centers for insert to authenticated
with check (
  private.has_permission('accounting.journal.create', branch_id)
  and exists(select 1 from public.branches b where b.id=branch_id and b.organization_id=organization_id)
);

create policy cost_centers_update_branch
on public.cost_centers for update to authenticated
using (private.has_permission('accounting.journal.create', branch_id))
with check (
  private.has_permission('accounting.journal.create', branch_id)
  and exists(select 1 from public.branches b where b.id=branch_id and b.organization_id=organization_id)
);

create policy cost_centers_delete_branch
on public.cost_centers for delete to authenticated
using (private.has_permission('accounting.journal.create', branch_id));

create index if not exists cost_centers_branch_active_idx
  on public.cost_centers(branch_id, is_active, code);
create index if not exists cost_centers_parent_idx
  on public.cost_centers(parent_id);
create index if not exists cost_centers_parent_branch_org_idx
  on public.cost_centers(parent_id, branch_id, organization_id);
create index if not exists cost_centers_organization_id_idx
  on public.cost_centers(organization_id);
create index if not exists cost_centers_created_by_idx
  on public.cost_centers(created_by);
create index if not exists products_organization_product_kind_idx
  on public.products(organization_id, product_kind);

alter table public.journal_lines
  add column if not exists cost_center_id uuid
  references public.cost_centers(id) on delete restrict;
create index if not exists journal_lines_cost_center_idx
  on public.journal_lines(cost_center_id)
  where cost_center_id is not null;

create or replace function private.create_journal_draft_impl(
  p_organization_id uuid,
  p_branch_id uuid,
  p_journal_number text,
  p_journal_date date,
  p_description text,
  p_lines jsonb
)
returns uuid
language plpgsql
security definer
set search_path = 'public', 'private', 'pg_temp'
as $function$
declare
  v_id uuid;
  v_line jsonb;
  v_account public.chart_of_accounts%rowtype;
  v_debit numeric;
  v_credit numeric;
  v_cost_center_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode='42501';
  end if;
  if not private.has_permission('accounting.journal.create',p_branch_id) then
    raise exception 'You do not have permission to create journals' using errcode='42501';
  end if;
  if not exists(select 1 from public.branches b where b.id=p_branch_id and b.organization_id=p_organization_id) then
    raise exception 'Journal branch does not belong to organization' using errcode='22023';
  end if;
  if nullif(trim(p_journal_number),'') is null then
    raise exception 'Journal number is required' using errcode='22023';
  end if;
  if jsonb_typeof(coalesce(p_lines,'[]'::jsonb))<>'array'
     or jsonb_array_length(coalesce(p_lines,'[]'::jsonb))<2 then
    raise exception 'At least two journal lines are required' using errcode='22023';
  end if;

  insert into public.journals(
    organization_id,branch_id,journal_number,journal_date,description,status,created_by
  )
  values(
    p_organization_id,p_branch_id,upper(trim(p_journal_number)),p_journal_date,
    nullif(trim(p_description),''),'draft',auth.uid()
  )
  returning id into v_id;

  for v_line in select value from jsonb_array_elements(p_lines) loop
    v_debit:=coalesce((v_line->>'debit')::numeric,0);
    v_credit:=coalesce((v_line->>'credit')::numeric,0);
    v_cost_center_id:=nullif(v_line->>'cost_center_id','')::uuid;

    if v_debit<0 or v_credit<0 or (v_debit>0 and v_credit>0) or (v_debit=0 and v_credit=0) then
      raise exception 'Journal line debit/credit values are invalid' using errcode='22023';
    end if;

    select * into v_account
    from public.chart_of_accounts
    where id=(v_line->>'account_id')::uuid
      and organization_id=p_organization_id
      and is_active and allow_posting;
    if not found then
      raise exception 'Journal line account is invalid or does not allow posting' using errcode='22023';
    end if;

    if v_cost_center_id is not null and not exists(
      select 1 from public.cost_centers cc
      where cc.id=v_cost_center_id
        and cc.organization_id=p_organization_id
        and cc.branch_id=p_branch_id
        and cc.is_active
    ) then
      raise exception 'Journal line cost center is inactive or belongs to another branch' using errcode='22023';
    end if;

    insert into public.journal_lines(
      journal_id,account_code,account_id,cost_center_id,description,debit,credit,currency_code,exchange_rate
    )
    values(
      v_id,v_account.account_code,v_account.id,v_cost_center_id,
      nullif(trim(v_line->>'description'),''),v_debit,v_credit,
      coalesce(nullif(v_line->>'currency_code',''),'EGP'),
      coalesce(nullif(v_line->>'exchange_rate','')::numeric,1)
    );
  end loop;

  insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
  values(p_organization_id,p_branch_id,auth.uid(),'journal.created','journals',v_id,jsonb_build_object('status','draft'));
  return v_id;
end;
$function$;

comment on table public.cost_centers is
'Branch-scoped cost centers used to allocate manual and system journal lines for management reporting.';
