-- Align Test with Production's manual journal account-nature posting guard.
-- No existing journal rows are changed; future manual journal postings are
-- rejected when debit/credit direction contradicts the account's normal balance.
begin;

CREATE OR REPLACE FUNCTION private.post_journal_impl(p_journal_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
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
$function$
;

commit;
