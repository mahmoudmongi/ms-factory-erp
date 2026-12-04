
create or replace function private.match_bank_reconciliation_line_impl(p_line_id uuid,p_cash_document_id uuid)
returns void language plpgsql security definer set search_path='' as $function$
declare v_line public.bank_reconciliation_lines%rowtype;v_recon public.bank_reconciliations%rowtype;v_bank public.bank_accounts%rowtype;v_doc public.cash_documents%rowtype;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select * into v_line from public.bank_reconciliation_lines where id=p_line_id for update;
 if not found then raise exception 'Statement line not found' using errcode='P0002'; end if;
 select * into v_recon from public.bank_reconciliations where id=v_line.reconciliation_id for update;
 select * into v_bank from public.bank_accounts where id=v_recon.bank_account_id;
 if not private.has_permission('treasury.manage',v_bank.branch_id) then raise exception 'Treasury management permission required' using errcode='42501'; end if;
 if v_recon.status<>'draft' then raise exception 'Completed reconciliation cannot be changed' using errcode='22023'; end if;
 if p_cash_document_id is null then
  update public.bank_reconciliation_lines set cash_document_id=null,matched=false,matched_by=null,matched_at=null where id=v_line.id; return;
 end if;
 select * into v_doc from public.cash_documents where id=p_cash_document_id and status='posted' and bank_account_id=v_bank.id
  and currency_code=v_bank.currency_code and document_date<=v_recon.statement_date;
 if not found then raise exception 'Choose a posted voucher from this bank account and statement period' using errcode='22023'; end if;
 if (v_doc.document_type='receipt' and (v_line.statement_credit<=0 or abs(v_doc.amount-v_line.statement_credit)>0.005))
  or (v_doc.document_type='payment' and (v_line.statement_debit<=0 or abs(v_doc.amount-v_line.statement_debit)>0.005)) then
  raise exception 'Voucher amount and statement debit/credit do not match' using errcode='23514'; end if;
 update public.bank_reconciliation_lines set cash_document_id=v_doc.id,matched=true,matched_by=auth.uid(),matched_at=now() where id=v_line.id;
end;$function$;
