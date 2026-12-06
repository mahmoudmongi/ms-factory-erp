-- Post approved payroll into the general ledger atomically.
-- One balanced journal is created per payroll currency. This migration is prepared for review only.
create table if not exists public.hr_payroll_journals (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  branch_id uuid not null references public.branches(id),
  payroll_period_id uuid not null references public.hr_payroll_periods(id) on delete restrict,
  journal_id uuid not null references public.journals(id) on delete restrict,
  currency_code char(3) not null references public.currencies(code),
  exchange_rate numeric(20,8) not null check (exchange_rate > 0),
  created_at timestamptz not null default now(),
  unique (payroll_period_id, currency_code),
  unique (journal_id)
);

create index if not exists hr_payroll_journals_branch_idx
  on public.hr_payroll_journals(branch_id, payroll_period_id);

alter table public.hr_payroll_journals enable row level security;
drop policy if exists hr_payroll_journals_read on public.hr_payroll_journals;
create policy hr_payroll_journals_read
  on public.hr_payroll_journals for select to authenticated
  using (
    private.has_permission('hr.view', branch_id)
    or private.has_permission('hr.manage', branch_id)
  );

grant select on public.hr_payroll_journals to authenticated;
revoke insert, update, delete on public.hr_payroll_journals from anon, authenticated;

create or replace function private.hr_post_payroll_impl(p_period_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_period public.hr_payroll_periods%rowtype;
  v_base_currency text;
  v_currency text;
  v_exchange_rate numeric(20,8);
  v_gross numeric(20,4);
  v_net numeric(20,4);
  v_deductions numeric(20,4);
  v_advance_deduction numeric(20,4);
  v_base_gross numeric(20,4);
  v_base_net numeric(20,4);
  v_base_deductions numeric(20,4);
  v_base_advance_deduction numeric(20,4);
  v_salary_expense uuid;
  v_payroll_payable uuid;
  v_advance_receivable uuid;
  v_deductions_payable uuid;
  v_lines jsonb;
  v_journal_id uuid;
  v_journal_number text;
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  select * into v_period
  from public.hr_payroll_periods
  where id = p_period_id
  for update;

  if not found
     or not private.has_permission('hr.payroll.post', v_period.branch_id)
     or not private.has_permission('accounting.journal.create', v_period.branch_id)
     or not private.has_permission('accounting.journal.post', v_period.branch_id) then
    raise exception 'You do not have permission to post payroll to the ledger'
      using errcode = '42501';
  end if;

  if v_period.status = 'posted' then
    if exists (select 1 from public.hr_payroll_journals where payroll_period_id = p_period_id) then
      return;
    end if;
    raise exception 'Payroll is marked posted but has no journal links; administrator review is required'
      using errcode = '23514';
  end if;

  if v_period.status <> 'approved' then
    raise exception 'Only approved payroll periods can be posted'
      using errcode = '22023';
  end if;

  if not exists (
    select 1 from public.hr_payroll_items where payroll_period_id = p_period_id
  ) then
    raise exception 'Payroll has no calculated items' using errcode = '22023';
  end if;

  select base_currency into v_base_currency
  from public.organizations
  where id = v_period.organization_id;

  if v_base_currency is null then
    raise exception 'Organization base currency is not configured' using errcode = '23514';
  end if;

  select id into v_salary_expense
  from public.chart_of_accounts
  where organization_id = v_period.organization_id
    and account_code = '6110' and is_active and allow_posting;

  select id into v_payroll_payable
  from public.chart_of_accounts
  where organization_id = v_period.organization_id
    and account_code = '2220' and is_active and allow_posting;

  if v_salary_expense is null or v_payroll_payable is null then
    raise exception 'Activate posting accounts 6110 (salary expense) and 2220 (payroll payable) first'
      using errcode = '23514';
  end if;

  for v_currency in
    select distinct upper(currency_code::text)
    from public.hr_payroll_items
    where payroll_period_id = p_period_id
    order by 1
  loop
    select
      coalesce(sum(base_salary + overtime_amount + bonus_amount), 0),
      coalesce(sum(net_salary), 0),
      coalesce(sum(deduction_amount), 0),
      coalesce(sum(advance_deduction), 0)
    into v_gross, v_net, v_deductions, v_advance_deduction
    from public.hr_payroll_items
    where payroll_period_id = p_period_id
      and upper(currency_code::text) = v_currency;

    if v_gross <= 0
       or abs(v_gross - v_net - v_deductions - v_advance_deduction) > 0.0001 then
      raise exception 'Payroll totals do not balance for currency %', v_currency
        using errcode = '23514';
    end if;

    if v_currency = upper(v_base_currency) then
      v_exchange_rate := 1;
    else
      select rate_to_base into v_exchange_rate
      from public.exchange_rates
      where upper(currency_code::text) = v_currency
        and rate_date <= v_period.period_end
      order by rate_date desc
      limit 1;

      if v_exchange_rate is null then
        raise exception 'No approved exchange rate for % on or before %',
          v_currency, v_period.period_end using errcode = '23514';
      end if;
    end if;

    -- Journal debit/credit amounts are stored in the organization's base currency.
    -- Round each liability component first, then derive gross as their exact sum so
    -- the journal remains balanced even when foreign-currency components round differently.
    v_base_net := round(v_net * v_exchange_rate, 2);
    v_base_deductions := round(v_deductions * v_exchange_rate, 2);
    v_base_advance_deduction := round(v_advance_deduction * v_exchange_rate, 2);
    v_base_gross := v_base_net + v_base_deductions + v_base_advance_deduction;

    if v_base_gross <= 0 then
      raise exception 'Converted payroll total must be greater than zero for currency %', v_currency
        using errcode = '23514';
    end if;

    v_lines := jsonb_build_array(jsonb_build_object(
      'account_id', v_salary_expense,
      'debit', v_base_gross,
      'credit', 0,
      'currency_code', v_currency,
      'exchange_rate', v_exchange_rate,
      'description', 'Payroll expense - ' || v_period.period_code
    ));

    if v_base_net > 0 then
      v_lines := v_lines || jsonb_build_array(jsonb_build_object(
        'account_id', v_payroll_payable,
        'debit', 0,
        'credit', v_base_net,
        'currency_code', v_currency,
        'exchange_rate', v_exchange_rate,
        'description', 'Net payroll payable - ' || v_period.period_code
      ));
    end if;

    if v_base_deductions > 0 then
      select id into v_deductions_payable
      from public.chart_of_accounts
      where organization_id = v_period.organization_id
        and account_code = '2230' and is_active and allow_posting;

      if v_deductions_payable is null then
        raise exception 'Activate posting account 2230 (payroll deductions payable) first'
          using errcode = '23514';
      end if;

      v_lines := v_lines || jsonb_build_array(jsonb_build_object(
        'account_id', v_deductions_payable,
        'debit', 0,
        'credit', v_base_deductions,
        'currency_code', v_currency,
        'exchange_rate', v_exchange_rate,
        'description', 'Payroll deductions - ' || v_period.period_code
      ));
    end if;

    if v_base_advance_deduction > 0 then
      select id into v_advance_receivable
      from public.chart_of_accounts
      where organization_id = v_period.organization_id
        and account_code = '1250' and is_active and allow_posting;

      if v_advance_receivable is null then
        raise exception 'Activate posting account 1250 (employee advances) first'
          using errcode = '23514';
      end if;

      v_lines := v_lines || jsonb_build_array(jsonb_build_object(
        'account_id', v_advance_receivable,
        'debit', 0,
        'credit', v_base_advance_deduction,
        'currency_code', v_currency,
        'exchange_rate', v_exchange_rate,
        'description', 'Employee advance recovery - ' || v_period.period_code
      ));
    end if;

    v_journal_number := 'PAY-' ||
      left(regexp_replace(upper(v_period.period_code), '[^A-Z0-9_-]+', '-', 'g'), 35)
      || '-' || v_currency;

    v_journal_id := private.create_journal_draft_impl(
      v_period.organization_id,
      v_period.branch_id,
      v_journal_number,
      v_period.period_end,
      'Payroll posting - ' || v_period.period_code || ' - ' || v_currency,
      v_lines
    );

    perform private.post_journal_impl(v_journal_id);

    insert into public.hr_payroll_journals (
      organization_id, branch_id, payroll_period_id, journal_id, currency_code, exchange_rate
    )
    values (
      v_period.organization_id, v_period.branch_id, p_period_id,
      v_journal_id, v_currency, v_exchange_rate
    );
  end loop;

  update public.hr_payroll_periods
  set status = 'posted'
  where id = p_period_id;

  insert into public.audit_log (
    organization_id, branch_id, actor_id, action, entity_type, entity_id, after_data
  )
  values (
    v_period.organization_id,
    v_period.branch_id,
    auth.uid(),
    'hr.payroll.posted',
    'hr_payroll_periods',
    p_period_id,
    jsonb_build_object(
      'period_code', v_period.period_code,
      'journals', (
        select jsonb_agg(jsonb_build_object(
          'journal_id', journal_id,
          'currency_code', currency_code,
          'exchange_rate', exchange_rate
        ))
        from public.hr_payroll_journals
        where payroll_period_id = p_period_id
      )
    )
  );
end;
$function$;

create or replace function public.hr_post_payroll(p_period_id uuid)
returns void
language sql
set search_path = public, private, pg_temp
as $function$
  select private.hr_post_payroll_impl(p_period_id);
$function$;

revoke all on function private.hr_post_payroll_impl(uuid) from public, anon;
grant execute on function private.hr_post_payroll_impl(uuid) to authenticated;
revoke all on function public.hr_post_payroll(uuid) from public, anon;
grant execute on function public.hr_post_payroll(uuid) to authenticated;
