-- Correct payroll proration when an employee terminates during a payroll period.
-- The eligible service window ends at the earlier of period_end and termination_date.
CREATE OR REPLACE FUNCTION private.hr_create_payroll_draft_impl(p_period_id uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
DECLARE
  v_period public.hr_payroll_periods%rowtype;
  v_total_days integer;
BEGIN
  SELECT * INTO v_period
  FROM public.hr_payroll_periods
  WHERE id = p_period_id
  FOR UPDATE;

  IF NOT FOUND OR NOT private.has_permission('hr.manage', v_period.branch_id) THEN
    RAISE EXCEPTION 'You do not have permission to prepare payroll'
      USING errcode = '42501';
  END IF;

  IF v_period.status <> 'draft' THEN
    RAISE EXCEPTION 'Only draft payroll periods can be recalculated'
      USING errcode = '22023';
  END IF;

  DELETE FROM public.hr_payroll_items
  WHERE payroll_period_id = p_period_id;

  v_total_days := EXTRACT(
    DAY FROM (
      date_trunc('month', v_period.period_start::timestamp)
      + INTERVAL '1 month - 1 day'
    )
  )::integer;

  INSERT INTO public.hr_payroll_items (
    payroll_period_id,
    employee_id,
    base_salary,
    currency_code
  )
  SELECT
    v_period.id,
    e.id,
    ROUND(
      e.monthly_salary
      * (
          LEAST(v_period.period_end, COALESCE(e.termination_date, v_period.period_end))
          - GREATEST(v_period.period_start, e.hire_date)
          + 1
        )::numeric
      / v_total_days,
      4
    ),
    e.currency_code
  FROM public.hr_employees e
  WHERE e.branch_id = v_period.branch_id
    AND e.employment_status IN ('active', 'on_leave')
    AND e.hire_date <= v_period.period_end
    AND (e.termination_date IS NULL OR e.termination_date >= v_period.period_start);

  IF NOT EXISTS (
    SELECT 1 FROM public.hr_payroll_items WHERE payroll_period_id = p_period_id
  ) THEN
    RAISE EXCEPTION 'No eligible employees were found for this payroll period'
      USING errcode = '22023';
  END IF;

  INSERT INTO public.audit_log (
    organization_id, branch_id, actor_id, action, entity_type, entity_id, after_data
  )
  VALUES (
    v_period.organization_id,
    v_period.branch_id,
    auth.uid(),
    'hr.payroll.calculated',
    'hr_payroll_periods',
    p_period_id,
    jsonb_build_object(
      'period_code', v_period.period_code,
      'employees', (
        SELECT COUNT(*) FROM public.hr_payroll_items WHERE payroll_period_id = p_period_id
      )
    )
  );

  RETURN p_period_id;
END;
$function$;
