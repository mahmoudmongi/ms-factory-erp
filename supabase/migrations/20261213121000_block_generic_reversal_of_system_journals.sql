-- FIX (accounting audit ACC-H05 / ACC-M02): the generic journal reversal
-- mirrored only GL lines, so reversing a treasury-voucher, transfer,
-- payroll, fixed-asset, stock or production journal restored GL control
-- accounts while the source document stayed 'posted' with its allocations
-- still counting as settled — a silent subledger/GL divergence.
--
-- Generic reversal is now refused for every journal owned by a source
-- document (the existing invoice-journal refusal is extended to cash
-- documents/transfers, opening balances, returns, payroll journals and
-- disbursements, depreciation/disposal, stock counts/movements and
-- production/subcontract cost and receipt journals). Corrections must use
-- the document-level workflows (credit/debit notes, refund vouchers,
-- invoice edit-with-reversal, rework flows). Free manual journals remain
-- reversible. The reversal copy now also carries cost_center_id and
-- party_id so allocations net to zero per dimension, not only per account.

CREATE OR REPLACE FUNCTION private.reverse_journal_impl(p_journal_id uuid, p_reversal_date date, p_reason text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_journal public.journals%rowtype; v_reversal_id uuid; v_number text; v_line_count integer;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Authentication required' USING errcode='42501'; END IF;
  SELECT * INTO v_journal FROM public.journals WHERE id=p_journal_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Journal not found' USING errcode='P0002'; END IF;
  IF EXISTS(SELECT 1 FROM public.sales_invoices WHERE journal_id=p_journal_id)
     OR EXISTS(SELECT 1 FROM public.purchase_invoices WHERE journal_id=p_journal_id)
     OR EXISTS(SELECT 1 FROM public.sales_returns WHERE journal_id=p_journal_id)
     OR EXISTS(SELECT 1 FROM public.purchase_returns WHERE journal_id=p_journal_id)
     OR EXISTS(SELECT 1 FROM public.cash_documents WHERE journal_id=p_journal_id)
     OR EXISTS(SELECT 1 FROM public.cash_transfers WHERE journal_id=p_journal_id)
     OR EXISTS(SELECT 1 FROM public.treasury_opening_balances WHERE journal_id=p_journal_id)
     OR EXISTS(SELECT 1 FROM public.hr_payroll_journals WHERE journal_id=p_journal_id)
     OR EXISTS(SELECT 1 FROM public.hr_payroll_disbursements WHERE journal_id=p_journal_id)
     OR EXISTS(SELECT 1 FROM public.fixed_asset_depreciations WHERE journal_id=p_journal_id)
     OR EXISTS(SELECT 1 FROM public.fixed_assets WHERE disposal_journal_id=p_journal_id)
     OR EXISTS(SELECT 1 FROM public.stock_counts WHERE journal_id=p_journal_id)
     OR EXISTS(SELECT 1 FROM public.stock_movements WHERE journal_id=p_journal_id)
     OR EXISTS(SELECT 1 FROM public.production_cost_entries WHERE journal_id=p_journal_id)
     OR EXISTS(SELECT 1 FROM public.subcontract_job_costs WHERE journal_id=p_journal_id)
     OR EXISTS(SELECT 1 FROM public.production_receipts WHERE journal_id=p_journal_id OR scrap_journal_id=p_journal_id)
     OR EXISTS(SELECT 1 FROM public.subcontract_job_receipts WHERE journal_id=p_journal_id OR waste_journal_id=p_journal_id) THEN
    RAISE EXCEPTION 'This journal belongs to a posted source document and cannot use generic journal reversal because subledger effects require the document-level correction workflow (return, refund voucher, or invoice edit)' USING errcode='23514';
  END IF;
  IF v_journal.status<>'posted' THEN RAISE EXCEPTION 'Only posted journals can be reversed' USING errcode='22023'; END IF;
  IF v_journal.reversal_of IS NOT NULL THEN RAISE EXCEPTION 'A reversal journal cannot itself be reversed' USING errcode='22023'; END IF;
  IF NOT private.has_permission('accounting.journal.create',v_journal.branch_id) OR NOT private.has_permission('accounting.journal.post',v_journal.branch_id) THEN RAISE EXCEPTION 'Journal create and post permissions are required' USING errcode='42501'; END IF;
  IF EXISTS(SELECT 1 FROM public.journals WHERE reversal_of=p_journal_id) THEN RAISE EXCEPTION 'This journal has already been reversed' USING errcode='23505'; END IF;
  IF p_reversal_date IS NULL OR p_reversal_date<v_journal.journal_date OR nullif(trim(p_reason),'') IS NULL THEN RAISE EXCEPTION 'Reversal date must not precede the original date and a reason is required' USING errcode='22023'; END IF;
  SELECT count(*) INTO v_line_count FROM public.journal_lines WHERE journal_id=p_journal_id;
  IF v_line_count<2 THEN RAISE EXCEPTION 'The original journal has no reversible lines' USING errcode='23514'; END IF;
  v_number := 'REV-' || to_char(p_reversal_date,'YYYYMMDD') || '-' || upper(substr(replace(gen_random_uuid()::text,'-',''),1,8));
  INSERT INTO public.journals(organization_id,branch_id,journal_number,journal_date,description,status,created_by,reversal_of)
  VALUES(v_journal.organization_id,v_journal.branch_id,v_number,p_reversal_date,'Reversal of '||v_journal.journal_number||' — '||trim(p_reason),'draft',auth.uid(),p_journal_id)
  RETURNING id INTO v_reversal_id;
  INSERT INTO public.journal_lines(journal_id,account_code,account_id,cost_center_id,party_id,description,debit,credit,currency_code,exchange_rate)
  SELECT v_reversal_id,ca.account_code,jl.account_id,jl.cost_center_id,jl.party_id,'Reversal: '||coalesce(jl.description,v_journal.description,v_journal.journal_number),
    jl.credit,jl.debit,jl.currency_code,jl.exchange_rate
  FROM public.journal_lines jl JOIN public.chart_of_accounts ca ON ca.id=jl.account_id
  WHERE jl.journal_id=p_journal_id AND ca.organization_id=v_journal.organization_id;
  INSERT INTO public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
  VALUES(v_journal.organization_id,v_journal.branch_id,auth.uid(),'journal.reversal.created','journals',v_reversal_id,
    jsonb_build_object('reversal_of',p_journal_id,'reason',trim(p_reason)));
  PERFORM private.post_journal_impl(v_reversal_id);
  INSERT INTO public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,before_data,after_data)
  VALUES(v_journal.organization_id,v_journal.branch_id,auth.uid(),'journal.reversed','journals',p_journal_id,
    jsonb_build_object('journal_number',v_journal.journal_number,'status','posted'),
    jsonb_build_object('reversal_journal_id',v_reversal_id,'reversal_date',p_reversal_date,'reason',trim(p_reason)));
  RETURN v_reversal_id;
END;
$function$;

REVOKE ALL ON FUNCTION private.reverse_journal_impl(uuid,date,text) FROM PUBLIC, ANON, AUTHENTICATED;
GRANT EXECUTE ON FUNCTION private.reverse_journal_impl(uuid,date,text) TO AUTHENTICATED;
