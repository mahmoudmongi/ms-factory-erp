-- FIX (accounting audit ACC-H10): manual journals could post any balanced
-- direction on any account (e.g. credit to cash, debit to suppliers without
-- a settlement reason silently inverted). Direction is now enforced at
-- posting for MANUAL journals only:
--   journals.is_manual_entry is set by the public create_journal_draft RPC
--   (the Accounting-page path). System journals created inside posting RPCs
--   keep is_manual_entry = false and are untouched.
-- Rules for manual journals (reversals and closing entries exempt):
--   * a credit-normal account may not receive a debit line, except 2100
--     (supplier settlement / advance debit -- e.g. paying a supplier more
--     than an invoice, or settling a contractor accrual) and the
--     debit-nature contra-revenue accounts 4110/4200;
--   * a debit-normal account may not receive a credit line, except 1200
--     (customer settlement credit) and cash/bank/wallet accounts (10%/11% --
--     paying out of treasury by manual journal stays possible, while
--     crediting inventory, expenses or other assets remains blocked so
--     stock adjustments cannot bypass stock movements).
-- create_journal_draft_impl also learns party_id per line (validated
-- against the organization) so partner settlements can be attributed.
alter table public.journals
  add column if not exists is_manual_entry boolean not null default false,
  add column if not exists is_closing_entry boolean not null default false,
  add column if not exists closing_period_id uuid references public.financial_periods(id);
create unique index if not exists journals_one_closing_per_branch_period_idx
  on public.journals(branch_id, closing_period_id)
  where closing_period_id is not null;

-- Body copied from 20261205203404 (latest definition) with party_id support.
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
  v_party_id uuid;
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
    v_party_id:=nullif(v_line->>'party_id','')::uuid;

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

    if v_party_id is not null and not exists(
      select 1 from public.parties pt
      where pt.id=v_party_id and pt.organization_id=p_organization_id and pt.is_active
    ) then
      raise exception 'Journal line party is inactive or belongs to another organization' using errcode='22023';
    end if;

    insert into public.journal_lines(
      journal_id,account_code,account_id,cost_center_id,party_id,description,debit,credit,currency_code,exchange_rate
    )
    values(
      v_id,v_account.account_code,v_account.id,v_cost_center_id,v_party_id,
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

-- Public manual-journal RPC: same signature as before, but flags the draft
-- as a manual entry so posting enforces account direction (ACC-H10).
-- System flows call the private impl directly and stay unflagged.
create or replace function public.create_journal_draft(
  p_organization_id uuid,p_branch_id uuid,p_journal_number text,p_journal_date date,p_description text,p_lines jsonb
) returns uuid language plpgsql security definer set search_path=''
as $function$
declare v_id uuid;
begin
  v_id:=private.create_journal_draft_impl(p_organization_id,p_branch_id,p_journal_number,p_journal_date,p_description,p_lines);
  update public.journals set is_manual_entry=true where id=v_id;
  return v_id;
end;
$function$;
revoke all on function public.create_journal_draft(uuid,uuid,text,date,text,jsonb) from public,anon;
grant execute on function public.create_journal_draft(uuid,uuid,text,date,text,jsonb) to authenticated;

-- Body copied from 20261213130000 with the manual-direction check added.
create or replace function private.post_journal_impl(p_journal_id uuid)
returns void
language plpgsql
security definer
set search_path=public,private,pg_temp
as $$
declare
  v_journal public.journals%rowtype;
  v_rework public.production_rework_orders%rowtype;
  v_line_count integer;
  v_debit numeric;
  v_credit numeric;
  v_period_count integer;
  v_bad_code text;
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode='42501';
  end if;

  select * into v_journal from public.journals where id=p_journal_id for update;
  if not found then raise exception 'Journal not found' using errcode='P0002'; end if;

  if v_journal.production_rework_order_id is not null then
    select * into v_rework
    from public.production_rework_orders
    where id=v_journal.production_rework_order_id
    for share;
    if not found
      or v_rework.organization_id<>v_journal.organization_id
      or v_rework.branch_id<>v_journal.branch_id then
      raise exception 'Rework journal source is invalid' using errcode='23514';
    end if;
    if not private.has_permission('quality.rework.manage',v_rework.branch_id) then
      raise exception 'Quality rework permission is required to post this generated journal' using errcode='42501';
    end if;
    if not (
      exists(select 1 from public.stock_movements sm
        where sm.production_rework_order_id=v_rework.id
          and sm.organization_id=v_journal.organization_id and sm.branch_id=v_journal.branch_id)
      or exists(select 1 from public.production_cost_entries pc
        where pc.production_rework_order_id=v_rework.id
          and pc.production_order_id=v_rework.source_id
          and pc.branch_id=v_journal.branch_id)
      or exists(select 1 from public.subcontract_job_costs sc
        where sc.production_rework_order_id=v_rework.id
          and sc.subcontract_job_id=v_rework.source_id
          and sc.branch_id=v_journal.branch_id)
    ) then
      raise exception 'Rework journal must originate from a linked rework material or cost transaction' using errcode='23514';
    end if;
  elsif not private.has_permission('accounting.journal.post',v_journal.branch_id) then
    raise exception 'You do not have permission to post journals' using errcode='42501';
  end if;

  if v_journal.status<>'draft' then
    raise exception 'Only draft journals can be posted' using errcode='22023';
  end if;
  if not exists(
    select 1 from public.branches b
    where b.id=v_journal.branch_id and b.organization_id=v_journal.organization_id
  ) then
    raise exception 'Journal branch does not belong to its organization' using errcode='23514';
  end if;

  select count(*),coalesce(sum(debit),0),coalesce(sum(credit),0)
  into v_line_count,v_debit,v_credit
  from public.journal_lines where journal_id=p_journal_id;
  if v_line_count<2 or v_debit<=0 or v_credit<=0 then
    raise exception 'A journal needs at least two lines and non-zero debit and credit totals' using errcode='23514';
  end if;
  if round(v_debit,2)<>round(v_credit,2) then
    raise exception 'Journal is not balanced: debit %, credit %',v_debit,v_credit using errcode='23514';
  end if;

  if exists(
    select 1
    from public.journal_lines jl
    left join public.chart_of_accounts ca on ca.id=jl.account_id
    where jl.journal_id=p_journal_id and (
      jl.account_id is null or ca.id is null or ca.organization_id<>v_journal.organization_id
      or ca.account_code<>jl.account_code
      or (
        (not ca.is_active or not ca.allow_posting)
        and not (
          v_journal.reversal_of is not null
          and exists(select 1 from public.journal_lines original_line
            where original_line.journal_id=v_journal.reversal_of
              and original_line.account_id=jl.account_id)
        )
      )
      or (jl.debit=0 and jl.credit=0)
    )
  ) then
    raise exception 'Journal contains an invalid or non-posting account line' using errcode='23514';
  end if;

  -- ACC-H11: re-validate cost-center scope at posting time.
  if exists(
    select 1
    from public.journal_lines jl
    left join public.cost_centers cc on cc.id=jl.cost_center_id
    where jl.journal_id=p_journal_id and jl.cost_center_id is not null and (
      cc.id is null or not cc.is_active
      or cc.organization_id<>v_journal.organization_id
      or cc.branch_id<>v_journal.branch_id
    )
  ) then
    raise exception 'Journal contains a line with an invalid cost center for this branch' using errcode='23514';
  end if;

  -- ACC-H10: account-nature direction for manual journals only.
  if coalesce(v_journal.is_manual_entry,false)
     and v_journal.reversal_of is null
     and not coalesce(v_journal.is_closing_entry,false) then
    select ca.account_code into v_bad_code
    from public.journal_lines jl
    join public.chart_of_accounts ca on ca.id=jl.account_id
    where jl.journal_id=p_journal_id and (
      (ca.normal_balance='debit' and jl.credit>0 and ca.account_code<>'1200'
       and ca.account_code not like '10%' and ca.account_code not like '11%')
      or (ca.normal_balance='credit' and jl.debit>0 and ca.account_code not in ('2100','4110','4200'))
    )
    order by ca.account_code
    limit 1;
    if v_bad_code is not null then
      raise exception 'Manual journal line direction contradicts account nature for account % (settlements on 1200/2100 remain allowed)',v_bad_code using errcode='23514';
    end if;
  end if;

  perform fp.id
  from public.financial_periods fp
  where fp.organization_id=v_journal.organization_id
    and v_journal.journal_date between fp.start_date and fp.end_date
  for share;

  select count(*) into v_period_count
  from public.financial_periods fp
  where fp.organization_id=v_journal.organization_id
    and v_journal.journal_date between fp.start_date and fp.end_date
    and fp.status='open';
  if v_period_count<>1 then
    raise exception 'Journal date must belong to exactly one open financial period' using errcode='23514';
  end if;

  update public.journals set status='posted',posted_at=now() where id=p_journal_id;
  insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,before_data,after_data)
  values(v_journal.organization_id,v_journal.branch_id,auth.uid(),'journal.posted','journals',p_journal_id,
    jsonb_build_object('status','draft','debit',v_debit,'credit',v_credit),
    jsonb_build_object('status','posted','debit',v_debit,'credit',v_credit,
      'production_rework_order_id',v_journal.production_rework_order_id));
end;
$$;
