-- A reversed posted disbursement no longer reserves payroll payable.
-- Keep approval reservation semantics aligned with creation and posting.
create or replace function private.hr_approve_payroll_disbursement_impl(p_disbursement_id uuid)
returns void language plpgsql security definer set search_path=''
as $function$
declare
  v_doc public.hr_payroll_disbursements%rowtype;
  v_period public.hr_payroll_periods%rowtype;
  v_total_due numeric(20,4);
  v_reserved numeric(20,4);
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode='42501';
  end if;

  select * into v_doc
  from public.hr_payroll_disbursements
  where id=p_disbursement_id;
  if not found then
    raise exception 'Payroll disbursement not found' using errcode='P0002';
  end if;

  select * into v_period
  from public.hr_payroll_periods
  where id=v_doc.payroll_period_id
  for update;

  select * into v_doc
  from public.hr_payroll_disbursements
  where id=p_disbursement_id
  for update;

  if not private.has_permission('hr.payroll.post',v_doc.branch_id)
     or not private.has_permission('treasury.manage',v_doc.branch_id) then
    raise exception 'Payroll disbursement permission required' using errcode='42501';
  end if;
  if v_period.status<>'posted' then
    raise exception 'Payroll period is no longer posted' using errcode='22023';
  end if;
  if not exists(
    select 1
    from public.hr_payroll_journals pj
    join public.journals accrual on accrual.id=pj.journal_id
    where pj.payroll_period_id=v_doc.payroll_period_id
      and upper(pj.currency_code::text)=upper(v_doc.currency_code::text)
      and accrual.status='posted'
      and not exists(
        select 1 from public.journals reversal
        where reversal.reversal_of=accrual.id and reversal.status='posted'
      )
  ) then
    raise exception 'Payroll accrual journal is missing or reversed' using errcode='23514';
  end if;
  if v_doc.status<>'draft' then
    raise exception 'Only draft disbursements can be approved' using errcode='22023';
  end if;

  select coalesce(sum(net_salary),0)
  into v_total_due
  from public.hr_payroll_items
  where payroll_period_id=v_doc.payroll_period_id
    and upper(currency_code::text)=upper(v_doc.currency_code::text);

  select coalesce(sum(reservation.amount),0)
  into v_reserved
  from public.hr_payroll_disbursements reservation
  where reservation.payroll_period_id=v_doc.payroll_period_id
    and upper(reservation.currency_code::text)=upper(v_doc.currency_code::text)
    and (
      reservation.status='approved'
      or (
        reservation.status='posted'
        and not exists(
          select 1 from public.journals reversal
          where reversal.reversal_of=reservation.journal_id
            and reversal.status='posted'
        )
      )
    );

  if v_doc.amount>v_total_due-v_reserved then
    raise exception 'Remaining payroll payable is insufficient for this disbursement' using errcode='23514';
  end if;

  update public.hr_payroll_disbursements
  set status='approved',approved_by=auth.uid(),approved_at=now()
  where id=p_disbursement_id;

  insert into public.audit_log(
    organization_id,branch_id,actor_id,action,entity_type,entity_id,before_data,after_data
  )
  values(
    v_doc.organization_id,v_doc.branch_id,auth.uid(),'hr.payroll.disbursement.approved',
    'hr_payroll_disbursements',v_doc.id,
    jsonb_build_object('status','draft'),
    jsonb_build_object('status','approved')
  );
end;
$function$;
