-- Keep posted journals reversible even after a posting account is later disabled
-- or converted into a control/header account. Only the original account IDs may
-- be used by a journal explicitly linked as its reversal.
CREATE OR REPLACE FUNCTION private.post_journal_impl(p_journal_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
DECLARE
  v_journal public.journals%rowtype;
  v_line_count integer;
  v_debit numeric;
  v_credit numeric;
  v_period_count integer;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING errcode = '42501';
  END IF;
  SELECT * INTO v_journal FROM public.journals WHERE id=p_journal_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Journal not found' USING errcode='P0002'; END IF;
  IF NOT private.has_permission('accounting.journal.post',v_journal.branch_id) THEN
    RAISE EXCEPTION 'You do not have permission to post journals' USING errcode='42501';
  END IF;
  IF v_journal.status<>'draft' THEN
    RAISE EXCEPTION 'Only draft journals can be posted' USING errcode='22023';
  END IF;
  IF NOT EXISTS(SELECT 1 FROM public.branches b WHERE b.id=v_journal.branch_id AND b.organization_id=v_journal.organization_id) THEN
    RAISE EXCEPTION 'Journal branch does not belong to its organization' USING errcode='23514';
  END IF;

  SELECT count(*),coalesce(sum(debit),0),coalesce(sum(credit),0)
  INTO v_line_count,v_debit,v_credit
  FROM public.journal_lines WHERE journal_id=p_journal_id;
  IF v_line_count<2 OR v_debit<=0 OR v_credit<=0 THEN
    RAISE EXCEPTION 'A journal needs at least two lines and non-zero debit and credit totals' USING errcode='23514';
  END IF;
  IF round(v_debit,2)<>round(v_credit,2) THEN
    RAISE EXCEPTION 'Journal is not balanced: debit %, credit %',v_debit,v_credit USING errcode='23514';
  END IF;

  IF EXISTS(
    SELECT 1
    FROM public.journal_lines jl
    LEFT JOIN public.chart_of_accounts ca ON ca.id=jl.account_id
    WHERE jl.journal_id=p_journal_id AND (
      jl.account_id IS NULL OR ca.id IS NULL OR ca.organization_id<>v_journal.organization_id
      OR ca.account_code<>jl.account_code
      OR (
        (NOT ca.is_active OR NOT ca.allow_posting)
        AND NOT (
          v_journal.reversal_of IS NOT NULL
          AND EXISTS (
            SELECT 1 FROM public.journal_lines original_line
            WHERE original_line.journal_id=v_journal.reversal_of
              AND original_line.account_id=jl.account_id
          )
        )
      )
      OR (jl.debit=0 AND jl.credit=0)
    )
  ) THEN
    RAISE EXCEPTION 'Journal contains an invalid or non-posting account line' USING errcode='23514';
  END IF;

  PERFORM fp.id FROM public.financial_periods fp
  WHERE fp.organization_id=v_journal.organization_id
    AND v_journal.journal_date BETWEEN fp.start_date AND fp.end_date
  FOR SHARE;
  SELECT count(*) INTO v_period_count FROM public.financial_periods fp
  WHERE fp.organization_id=v_journal.organization_id
    AND v_journal.journal_date BETWEEN fp.start_date AND fp.end_date
    AND fp.status='open';
  IF v_period_count<>1 THEN
    RAISE EXCEPTION 'Journal date must belong to exactly one open financial period' USING errcode='23514';
  END IF;

  UPDATE public.journals SET status='posted',posted_at=now() WHERE id=p_journal_id;
  INSERT INTO public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,before_data,after_data)
  VALUES(v_journal.organization_id,v_journal.branch_id,auth.uid(),'journal.posted','journals',p_journal_id,
    jsonb_build_object('status','draft','debit',v_debit,'credit',v_credit),
    jsonb_build_object('status','posted','debit',v_debit,'credit',v_credit));
END;
$function$;

CREATE OR REPLACE FUNCTION private.reverse_journal_impl(
  p_journal_id uuid,
  p_reversal_date date,
  p_reason text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_journal public.journals%rowtype;
  v_reversal_id uuid;
  v_number text;
  v_line_count integer;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Authentication required' USING errcode='42501'; END IF;
  SELECT * INTO v_journal FROM public.journals WHERE id=p_journal_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Journal not found' USING errcode='P0002'; END IF;
  IF v_journal.status<>'posted' THEN RAISE EXCEPTION 'Only posted journals can be reversed' USING errcode='22023'; END IF;
  IF v_journal.reversal_of IS NOT NULL THEN RAISE EXCEPTION 'A reversal journal cannot itself be reversed' USING errcode='22023'; END IF;
  IF NOT private.has_permission('accounting.journal.create',v_journal.branch_id)
     OR NOT private.has_permission('accounting.journal.post',v_journal.branch_id) THEN
    RAISE EXCEPTION 'Journal create and post permissions are required' USING errcode='42501';
  END IF;
  IF EXISTS(SELECT 1 FROM public.journals WHERE reversal_of=p_journal_id) THEN
    RAISE EXCEPTION 'This journal has already been reversed' USING errcode='23505';
  END IF;
  IF p_reversal_date IS NULL OR p_reversal_date<v_journal.journal_date OR nullif(trim(p_reason),'') IS NULL THEN
    RAISE EXCEPTION 'Reversal date must not precede the original date and a reason is required' USING errcode='22023';
  END IF;
  SELECT count(*) INTO v_line_count FROM public.journal_lines WHERE journal_id=p_journal_id;
  IF v_line_count<2 THEN RAISE EXCEPTION 'The original journal has no reversible lines' USING errcode='23514'; END IF;

  v_number := 'REV-' || to_char(p_reversal_date,'YYYYMMDD') || '-'
    || upper(substr(replace(gen_random_uuid()::text,'-',''),1,8));

  INSERT INTO public.journals(
    organization_id,branch_id,journal_number,journal_date,description,status,created_by,reversal_of
  )
  VALUES(
    v_journal.organization_id,v_journal.branch_id,v_number,p_reversal_date,
    'Reversal of '||v_journal.journal_number||' — '||trim(p_reason),'draft',auth.uid(),p_journal_id
  )
  RETURNING id INTO v_reversal_id;

  INSERT INTO public.journal_lines(
    journal_id,account_code,account_id,description,debit,credit,currency_code,exchange_rate
  )
  SELECT
    v_reversal_id,ca.account_code,jl.account_id,
    'Reversal: '||coalesce(jl.description,v_journal.description,v_journal.journal_number),
    jl.credit,jl.debit,jl.currency_code,jl.exchange_rate
  FROM public.journal_lines jl
  JOIN public.chart_of_accounts ca ON ca.id=jl.account_id
  WHERE jl.journal_id=p_journal_id
    AND ca.organization_id=v_journal.organization_id;

  INSERT INTO public.audit_log(
    organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data
  )
  VALUES(
    v_journal.organization_id,v_journal.branch_id,auth.uid(),'journal.reversal.created','journals',v_reversal_id,
    jsonb_build_object('reversal_of',p_journal_id,'reason',trim(p_reason))
  );

  PERFORM private.post_journal_impl(v_reversal_id);

  INSERT INTO public.audit_log(
    organization_id,branch_id,actor_id,action,entity_type,entity_id,before_data,after_data
  )
  VALUES(
    v_journal.organization_id,v_journal.branch_id,auth.uid(),'journal.reversed','journals',p_journal_id,
    jsonb_build_object('journal_number',v_journal.journal_number,'status','posted'),
    jsonb_build_object('reversal_journal_id',v_reversal_id,'reversal_date',p_reversal_date,'reason',trim(p_reason))
  );
  RETURN v_reversal_id;
END;
$function$;