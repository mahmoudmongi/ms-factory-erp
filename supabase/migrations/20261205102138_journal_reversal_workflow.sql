-- Reversals are new posted journals; posted journal lines are never edited or deleted.
ALTER TABLE public.journals
  ADD COLUMN reversal_of uuid REFERENCES public.journals(id) ON DELETE RESTRICT;

CREATE UNIQUE INDEX journals_one_reversal_per_original_idx
  ON public.journals(reversal_of)
  WHERE reversal_of IS NOT NULL;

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
  v_lines jsonb;
  v_reversal_id uuid;
  v_number text;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING errcode = '42501';
  END IF;

  SELECT * INTO v_journal
  FROM public.journals
  WHERE id = p_journal_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Journal not found' USING errcode = 'P0002';
  END IF;

  IF v_journal.status <> 'posted' THEN
    RAISE EXCEPTION 'Only posted journals can be reversed' USING errcode = '22023';
  END IF;

  IF v_journal.reversal_of IS NOT NULL THEN
    RAISE EXCEPTION 'A reversal journal cannot itself be reversed' USING errcode = '22023';
  END IF;

  IF NOT private.has_permission('accounting.journal.create', v_journal.branch_id)
     OR NOT private.has_permission('accounting.journal.post', v_journal.branch_id) THEN
    RAISE EXCEPTION 'Journal create and post permissions are required' USING errcode = '42501';
  END IF;

  IF EXISTS (SELECT 1 FROM public.journals WHERE reversal_of = p_journal_id) THEN
    RAISE EXCEPTION 'This journal has already been reversed' USING errcode = '23505';
  END IF;

  IF p_reversal_date IS NULL OR nullif(trim(p_reason), '') IS NULL THEN
    RAISE EXCEPTION 'Reversal date and reason are required' USING errcode = '22023';
  END IF;

  SELECT jsonb_agg(
    jsonb_build_object(
      'account_id', jl.account_id,
      'debit', jl.credit,
      'credit', jl.debit,
      'currency_code', jl.currency_code,
      'exchange_rate', jl.exchange_rate,
      'description', 'Reversal: ' || coalesce(jl.description, v_journal.description, v_journal.journal_number)
    )
    ORDER BY jl.id
  )
  INTO v_lines
  FROM public.journal_lines jl
  WHERE jl.journal_id = p_journal_id;

  IF coalesce(jsonb_array_length(v_lines), 0) < 2 THEN
    RAISE EXCEPTION 'The original journal has no reversible lines' USING errcode = '23514';
  END IF;

  v_number := 'REV-' || to_char(p_reversal_date, 'YYYYMMDD') || '-'
    || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));

  v_reversal_id := private.create_journal_draft_impl(
    v_journal.organization_id,
    v_journal.branch_id,
    v_number,
    p_reversal_date,
    'Reversal of ' || v_journal.journal_number || ' — ' || trim(p_reason),
    v_lines
  );

  UPDATE public.journals
  SET reversal_of = p_journal_id
  WHERE id = v_reversal_id;

  PERFORM private.post_journal_impl(v_reversal_id);

  INSERT INTO public.audit_log (
    organization_id, branch_id, actor_id, action, entity_type, entity_id,
    before_data, after_data
  )
  VALUES (
    v_journal.organization_id, v_journal.branch_id, auth.uid(),
    'journal.reversed', 'journals', p_journal_id,
    jsonb_build_object('journal_number', v_journal.journal_number, 'status', 'posted'),
    jsonb_build_object('reversal_journal_id', v_reversal_id, 'reversal_date', p_reversal_date, 'reason', trim(p_reason))
  );

  RETURN v_reversal_id;
END;
$function$;

REVOKE ALL ON FUNCTION private.reverse_journal_impl(uuid, date, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.reverse_journal_impl(uuid, date, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.reverse_journal(
  p_journal_id uuid,
  p_reversal_date date,
  p_reason text
)
RETURNS uuid
LANGUAGE sql
SECURITY INVOKER
SET search_path = public, private, pg_temp
AS $function$
  SELECT private.reverse_journal_impl($1, $2, $3);
$function$;

REVOKE ALL ON FUNCTION public.reverse_journal(uuid, date, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reverse_journal(uuid, date, text) TO authenticated;
