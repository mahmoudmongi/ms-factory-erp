
alter table public.bank_reconciliation_lines
 add column if not exists statement_reference text,
 add column if not exists matched_by uuid references public.profiles(id),
 add column if not exists matched_at timestamptz;
alter table public.bank_reconciliations
 add column if not exists book_closing_balance numeric,
 add column if not exists reconciliation_difference numeric;
create unique index if not exists bank_recon_account_date_uq on public.bank_reconciliations(bank_account_id,statement_date);
create unique index if not exists bank_recon_cash_document_uq on public.bank_reconciliation_lines(cash_document_id) where cash_document_id is not null;
drop policy if exists bank_reconciliations_insert on public.bank_reconciliations;
drop policy if exists bank_reconciliations_update on public.bank_reconciliations;
drop policy if exists bank_reconciliation_lines_insert on public.bank_reconciliation_lines;
drop policy if exists bank_reconciliation_lines_update on public.bank_reconciliation_lines;
revoke insert,update,delete on public.bank_reconciliations from anon,authenticated;
revoke insert,update,delete on public.bank_reconciliation_lines from anon,authenticated;
grant select on public.bank_reconciliations,public.bank_reconciliation_lines to authenticated;

create or replace function private.create_bank_reconciliation_impl(p_bank_account_id uuid,p_statement_date date,p_opening_balance numeric,p_closing_balance numeric,p_notes text default null)
returns uuid language plpgsql security definer set search_path='' as $function$
declare v_bank public.bank_accounts%rowtype;v_id uuid;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select * into v_bank from public.bank_accounts where id=p_bank_account_id and is_active;
 if not found then raise exception 'Active bank account not found' using errcode='P0002'; end if;
 if not private.has_permission('treasury.manage',v_bank.branch_id) then raise exception 'Treasury management permission required' using errcode='42501'; end if;
 if p_statement_date is null or p_opening_balance<0 or p_closing_balance<0 then raise exception 'Statement date and balances are invalid' using errcode='22023'; end if;
 insert into public.bank_reconciliations(bank_account_id,statement_date,statement_opening_balance,statement_closing_balance,status,prepared_by,notes)
 values(p_bank_account_id,p_statement_date,p_opening_balance,p_closing_balance,'draft',auth.uid(),nullif(trim(p_notes),'')) returning id into v_id;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
 values(v_bank.organization_id,v_bank.branch_id,auth.uid(),'treasury.bank_reconciliation.created','bank_reconciliations',v_id,
 jsonb_build_object('bank_account_id',p_bank_account_id,'statement_date',p_statement_date,'opening',p_opening_balance,'closing',p_closing_balance));
 return v_id;
end;$function$;

create or replace function private.add_bank_reconciliation_line_impl(p_reconciliation_id uuid,p_transaction_date date,p_description text,p_statement_debit numeric,p_statement_credit numeric,p_reference text default null)
returns uuid language plpgsql security definer set search_path='' as $function$
declare v_recon public.bank_reconciliations%rowtype;v_bank public.bank_accounts%rowtype;v_id uuid;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select * into v_recon from public.bank_reconciliations where id=p_reconciliation_id for update;
 if not found then raise exception 'Bank reconciliation not found' using errcode='P0002'; end if;
 select * into v_bank from public.bank_accounts where id=v_recon.bank_account_id;
 if not private.has_permission('treasury.manage',v_bank.branch_id) then raise exception 'Treasury management permission required' using errcode='42501'; end if;
 if v_recon.status<>'draft' then raise exception 'Completed reconciliation cannot be changed' using errcode='22023'; end if;
 if p_transaction_date is null or p_transaction_date>v_recon.statement_date or p_statement_debit<0 or p_statement_credit<0
  or (p_statement_debit>0 and p_statement_credit>0) or (p_statement_debit=0 and p_statement_credit=0) then
  raise exception 'Statement line date and debit/credit values are invalid' using errcode='22023'; end if;
 insert into public.bank_reconciliation_lines(reconciliation_id,transaction_date,description,statement_debit,statement_credit,statement_reference)
 values(p_reconciliation_id,p_transaction_date,nullif(trim(p_description),''),p_statement_debit,p_statement_credit,nullif(trim(p_reference),'')) returning id into v_id;
 return v_id;
end;$function$;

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
  update public.bank_reconciliation_lines set cash_document_id=null,matched=false,matched_by=null,matched_at=null where id=v_line.id;
  return;
 end if;
 select * into v_doc from public.cash_documents where id=p_cash_document_id and status='posted' and bank_account_id=v_bank.id and currency_code=v_bank.currency_code;
 if not found then raise exception 'Choose a posted voucher from this bank account and currency' using errcode='22023'; end if;
 if (v_doc.document_type='receipt' and (v_line.statement_credit<=0 or abs(v_doc.amount-v_line.statement_credit)>0.005))
  or (v_doc.document_type='payment' and (v_line.statement_debit<=0 or abs(v_doc.amount-v_line.statement_debit)>0.005)) then
  raise exception 'Voucher amount and statement debit/credit do not match' using errcode='23514'; end if;
 update public.bank_reconciliation_lines set cash_document_id=v_doc.id,matched=true,matched_by=auth.uid(),matched_at=now() where id=v_line.id;
end;$function$;

create or replace function private.complete_bank_reconciliation_impl(p_reconciliation_id uuid)
returns void language plpgsql security definer set search_path='' as $function$
declare v_recon public.bank_reconciliations%rowtype;v_bank public.bank_accounts%rowtype;v_statement numeric;v_book numeric;v_difference numeric;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select * into v_recon from public.bank_reconciliations where id=p_reconciliation_id for update;
 if not found then raise exception 'Bank reconciliation not found' using errcode='P0002'; end if;
 select * into v_bank from public.bank_accounts where id=v_recon.bank_account_id;
 if not private.has_permission('treasury.manage',v_bank.branch_id) then raise exception 'Treasury management permission required' using errcode='42501'; end if;
 if v_recon.status<>'draft' then raise exception 'Reconciliation is already completed' using errcode='22023'; end if;
 if exists(select 1 from public.bank_reconciliation_lines where reconciliation_id=v_recon.id and not matched) then raise exception 'Match every bank statement line before completion' using errcode='23514'; end if;
 v_statement:=v_recon.statement_opening_balance+coalesce((select sum(statement_credit-statement_debit) from public.bank_reconciliation_lines where reconciliation_id=v_recon.id),0);
 if abs(v_statement-v_recon.statement_closing_balance)>0.005 then raise exception 'Statement opening, movement lines and closing balance do not reconcile' using errcode='23514'; end if;
 select coalesce(sum(jl.debit-jl.credit),0) into v_book
 from public.journal_lines jl join public.journals j on j.id=jl.journal_id
 where jl.account_id=v_bank.gl_account_id and j.branch_id=v_bank.branch_id and j.status='posted' and j.journal_date<=v_recon.statement_date;
 v_difference:=round(v_recon.statement_closing_balance-v_book,2);
 if abs(v_difference)>0.005 then raise exception 'Bank statement and ledger balances differ by %',v_difference using errcode='23514'; end if;
 update public.bank_reconciliations set status='completed',reviewed_by=auth.uid(),completed_at=now(),book_closing_balance=v_book,reconciliation_difference=v_difference where id=v_recon.id;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
 values(v_bank.organization_id,v_bank.branch_id,auth.uid(),'treasury.bank_reconciliation.completed','bank_reconciliations',v_recon.id,
 jsonb_build_object('statement_closing',v_recon.statement_closing_balance,'book_closing',v_book,'difference',v_difference));
end;$function$;

create or replace function public.create_bank_reconciliation(p_bank_account_id uuid,p_statement_date date,p_opening_balance numeric,p_closing_balance numeric,p_notes text default null)
returns uuid language sql set search_path='public','private','pg_temp' as $function$ select private.create_bank_reconciliation_impl($1,$2,$3,$4,$5); $function$;
create or replace function public.add_bank_reconciliation_line(p_reconciliation_id uuid,p_transaction_date date,p_description text,p_statement_debit numeric,p_statement_credit numeric,p_reference text default null)
returns uuid language sql set search_path='public','private','pg_temp' as $function$ select private.add_bank_reconciliation_line_impl($1,$2,$3,$4,$5,$6); $function$;
create or replace function public.match_bank_reconciliation_line(p_line_id uuid,p_cash_document_id uuid)
returns void language sql set search_path='public','private','pg_temp' as $function$ select private.match_bank_reconciliation_line_impl($1,$2); $function$;
create or replace function public.complete_bank_reconciliation(p_reconciliation_id uuid)
returns void language sql set search_path='public','private','pg_temp' as $function$ select private.complete_bank_reconciliation_impl($1); $function$;

revoke all on function private.create_bank_reconciliation_impl(uuid,date,numeric,numeric,text) from public,anon;
revoke all on function private.add_bank_reconciliation_line_impl(uuid,date,text,numeric,numeric,text) from public,anon;
revoke all on function private.match_bank_reconciliation_line_impl(uuid,uuid) from public,anon;
revoke all on function private.complete_bank_reconciliation_impl(uuid) from public,anon;
grant execute on function private.create_bank_reconciliation_impl(uuid,date,numeric,numeric,text) to authenticated;
grant execute on function private.add_bank_reconciliation_line_impl(uuid,date,text,numeric,numeric,text) to authenticated;
grant execute on function private.match_bank_reconciliation_line_impl(uuid,uuid) to authenticated;
grant execute on function private.complete_bank_reconciliation_impl(uuid) to authenticated;
revoke all on function public.create_bank_reconciliation(uuid,date,numeric,numeric,text) from public,anon;
revoke all on function public.add_bank_reconciliation_line(uuid,date,text,numeric,numeric,text) from public,anon;
revoke all on function public.match_bank_reconciliation_line(uuid,uuid) from public,anon;
revoke all on function public.complete_bank_reconciliation(uuid) from public,anon;
grant execute on function public.create_bank_reconciliation(uuid,date,numeric,numeric,text) to authenticated;
grant execute on function public.add_bank_reconciliation_line(uuid,date,text,numeric,numeric,text) to authenticated;
grant execute on function public.match_bank_reconciliation_line(uuid,uuid) to authenticated;
grant execute on function public.complete_bank_reconciliation(uuid) to authenticated;
