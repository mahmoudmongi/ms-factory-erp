
alter table public.bank_reconciliation_lines add column if not exists cash_transfer_id uuid references public.cash_transfers(id);
create unique index if not exists bank_recon_cash_transfer_uq on public.bank_reconciliation_lines(cash_transfer_id) where cash_transfer_id is not null;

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
  update public.bank_reconciliation_lines set cash_document_id=null,cash_transfer_id=null,matched=false,matched_by=null,matched_at=null where id=v_line.id; return;
 end if;
 select * into v_doc from public.cash_documents where id=p_cash_document_id and status='posted' and bank_account_id=v_bank.id
  and currency_code=v_bank.currency_code and document_date<=v_recon.statement_date;
 if not found then raise exception 'Choose a posted voucher from this bank account and statement period' using errcode='22023'; end if;
 if (v_doc.document_type='receipt' and (v_line.statement_credit<=0 or abs(v_doc.amount-v_line.statement_credit)>0.005))
  or (v_doc.document_type='payment' and (v_line.statement_debit<=0 or abs(v_doc.amount-v_line.statement_debit)>0.005)) then
  raise exception 'Voucher amount and statement debit/credit do not match' using errcode='23514'; end if;
 update public.bank_reconciliation_lines set cash_document_id=v_doc.id,cash_transfer_id=null,matched=true,matched_by=auth.uid(),matched_at=now() where id=v_line.id;
end;$function$;

create or replace function private.match_bank_reconciliation_transfer_line_impl(p_line_id uuid,p_cash_transfer_id uuid)
returns void language plpgsql security definer set search_path='' as $function$
declare v_line public.bank_reconciliation_lines%rowtype;v_recon public.bank_reconciliations%rowtype;v_bank public.bank_accounts%rowtype;v_transfer public.cash_transfers%rowtype;v_incoming boolean;v_outgoing boolean;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select * into v_line from public.bank_reconciliation_lines where id=p_line_id for update;
 if not found then raise exception 'Statement line not found' using errcode='P0002'; end if;
 select * into v_recon from public.bank_reconciliations where id=v_line.reconciliation_id for update;
 select * into v_bank from public.bank_accounts where id=v_recon.bank_account_id;
 if not private.has_permission('treasury.manage',v_bank.branch_id) then raise exception 'Treasury management permission required' using errcode='42501'; end if;
 if v_recon.status<>'draft' then raise exception 'Completed reconciliation cannot be changed' using errcode='22023'; end if;
 select * into v_transfer from public.cash_transfers where id=p_cash_transfer_id and status='posted' and currency_code=v_bank.currency_code and transfer_date<=v_recon.statement_date;
 if not found then raise exception 'Choose a posted transfer from this statement period and currency' using errcode='22023'; end if;
 v_incoming:=v_transfer.destination_type='bank' and v_transfer.destination_bank_account_id=v_bank.id;
 v_outgoing:=v_transfer.source_type='bank' and v_transfer.source_bank_account_id=v_bank.id;
 if not v_incoming and not v_outgoing then raise exception 'Transfer does not affect the selected bank account' using errcode='22023'; end if;
 if (v_incoming and (v_line.statement_credit<=0 or abs(v_transfer.amount-v_line.statement_credit)>0.005))
  or (v_outgoing and (v_line.statement_debit<=0 or abs(v_transfer.amount-v_line.statement_debit)>0.005)) then
  raise exception 'Transfer amount and statement debit/credit do not match' using errcode='23514'; end if;
 update public.bank_reconciliation_lines set cash_document_id=null,cash_transfer_id=v_transfer.id,matched=true,matched_by=auth.uid(),matched_at=now() where id=v_line.id;
end;$function$;

create or replace function public.match_bank_reconciliation_transfer_line(p_line_id uuid,p_cash_transfer_id uuid)
returns void language sql set search_path='public','private','pg_temp' as $function$ select private.match_bank_reconciliation_transfer_line_impl($1,$2); $function$;
revoke all on function private.match_bank_reconciliation_transfer_line_impl(uuid,uuid) from public,anon;
grant execute on function private.match_bank_reconciliation_transfer_line_impl(uuid,uuid) to authenticated;
revoke all on function public.match_bank_reconciliation_transfer_line(uuid,uuid) from public,anon;
grant execute on function public.match_bank_reconciliation_transfer_line(uuid,uuid) to authenticated;
