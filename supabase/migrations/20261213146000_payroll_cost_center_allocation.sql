-- Payroll cost-center allocation (ACC-H13, management decision 2026-12-13:
-- "do what is accounting-appropriate" for the outstanding item 7).
--
-- Before: the payroll accrual journal debited account 6110 (salary expense)
-- in one unallocated line, so no salary cost could be traced to a cost
-- center (journal_lines.cost_center_id was empty on QA).
--
-- Policy implemented:
--   * hr_departments.cost_center_id is the department default salary cost
--     center. hr_employees.cost_center_id is an optional per-employee
--     override that wins over the department default.
--   * At posting, hr_post_payroll_impl emits one 6110 debit line per
--     employee carrying the resolved cost_center_id (validated active and
--     in-branch; posting fails loudly instead of silently dropping the
--     allocation). Employees with neither mapping stay unallocated (null),
--     preserving backward compatibility.
--   * Rounding: components are rounded per employee in base currency and
--     each employee's gross line is the exact sum of rounded components;
--     credit totals (2220 net payable, 2230 deductions payable, 1250
--     advance recovery) are sums of the same rounded components, so the
--     journal balances by construction.

alter table public.hr_departments
  add column if not exists cost_center_id uuid references public.cost_centers(id) on delete set null;
alter table public.hr_employees
  add column if not exists cost_center_id uuid references public.cost_centers(id) on delete set null;
create index if not exists hr_departments_cost_center_idx on public.hr_departments(cost_center_id);
create index if not exists hr_employees_cost_center_idx on public.hr_employees(cost_center_id);

-- Body below is the live hr_post_payroll_impl with only the debit-side
-- construction replaced (per-employee cost-centered lines); the approval,
-- balance, credit-side, journal-link and audit logic is unchanged.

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
  v_emp record;
  v_r_net numeric(20,4);
  v_r_ded numeric(20,4);
  v_r_adv numeric(20,4);
  v_r_gross numeric(20,4);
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

    -- Cost-center allocation (ACC-H13): one salary-expense debit line per
    -- employee, tagged with the employee's cost-center override, else the
    -- department's mapped center, else unallocated (null). Journal amounts
    -- are in base currency. Each component is rounded per employee and the
    -- per-employee gross is the exact sum of its rounded components; credit
    -- totals below are sums of the same rounded components, so the journal
    -- balances by construction at any exchange rate.
    v_lines := '[]'::jsonb;
    v_base_gross := 0;
    v_base_net := 0;
    v_base_deductions := 0;
    v_base_advance_deduction := 0;
    for v_emp in
      select e.employee_number, i.net_salary, i.deduction_amount, i.advance_deduction,
             coalesce(e.cost_center_id, d.cost_center_id) as cost_center_id
      from public.hr_payroll_items i
      join public.hr_employees e on e.id = i.employee_id
      left join public.hr_departments d on d.id = e.department_id
      where i.payroll_period_id = p_period_id
        and upper(i.currency_code::text) = v_currency
      order by e.employee_number, i.employee_id
    loop
      if v_emp.cost_center_id is not null and not exists (
        select 1 from public.cost_centers cc
        where cc.id = v_emp.cost_center_id
          and cc.branch_id = v_period.branch_id
          and cc.organization_id = v_period.organization_id
          and cc.is_active
      ) then
        raise exception 'Payroll cost center for employee % is inactive or outside the branch', v_emp.employee_number
          using errcode = '23514';
      end if;
      v_r_net := round(v_emp.net_salary * v_exchange_rate, 2);
      v_r_ded := round(v_emp.deduction_amount * v_exchange_rate, 2);
      v_r_adv := round(v_emp.advance_deduction * v_exchange_rate, 2);
      v_r_gross := v_r_net + v_r_ded + v_r_adv;
      v_base_net := v_base_net + v_r_net;
      v_base_deductions := v_base_deductions + v_r_ded;
      v_base_advance_deduction := v_base_advance_deduction + v_r_adv;
      v_base_gross := v_base_gross + v_r_gross;
      if v_r_gross > 0 then
        v_lines := v_lines || jsonb_build_array(jsonb_build_object(
          'account_id', v_salary_expense,
          'cost_center_id', v_emp.cost_center_id,
          'debit', v_r_gross,
          'credit', 0,
          'currency_code', v_currency,
          'exchange_rate', v_exchange_rate,
          'description', 'Payroll expense - ' || v_period.period_code || ' - ' || v_emp.employee_number
        ));
      end if;
    end loop;

    if v_base_gross <= 0 then
      raise exception 'Converted payroll total must be greater than zero for currency %', v_currency
        using errcode = '23514';
    end if;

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
