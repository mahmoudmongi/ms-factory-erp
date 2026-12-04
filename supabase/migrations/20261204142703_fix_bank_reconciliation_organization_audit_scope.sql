
create or replace function private.create_bank_reconciliation_impl(p_bank_account_id uuid,p_statement_date date,p_opening_balance numeric,p_closing_balance numeric,p_notes text default null)
returns uuid language plpgsql security definer set search_path='' as $function$
declare v_bank public.bank_accounts%rowtype;v_id uuid;v_org uuid;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select * into v_bank from public.bank_accounts where id=p_bank_account_id and is_active;
 if not found then raise exception 'Active bank account not found' using errcode='P0002'; end if;
 if not private.has_permission('treasury.manage',v_bank.branch_id) then raise exception 'Treasury management permission required' using errcode='42501'; end if;
 if p_statement_date is null then raise exception 'Statement date is required' using errcode='22023'; end if;
 select organization_id into v_org from public.branches where id=v_bank.branch_id;
 insert into public.bank_reconciliations(bank_account_id,statement_date,statement_opening_balance,statement_closing_balance,status,prepared_by,notes)
 values(p_bank_account_id,p_statement_date,p_opening_balance,p_closing_balance,'draft',auth.uid(),nullif(trim(p_notes),'')) returning id into v_id;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
 values(v_org,v_bank.branch_id,auth.uid(),'treasury.bank_reconciliation.created','bank_reconciliations',v_id,
 jsonb_build_object('bank_account_id',p_bank_account_id,'statement_date',p_statement_date,'opening',p_opening_balance,'closing',p_closing_balance));
 return v_id;
end;$function$;

create or replace function private.complete_bank_reconciliation_impl(p_reconciliation_id uuid)
returns void language plpgsql security definer set search_path='' as $function$
declare v_recon public.bank_reconciliations%rowtype;v_bank public.bank_accounts%rowtype;v_statement numeric;v_book numeric;v_difference numeric;v_org uuid;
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
 select coalesce(sum((jl.debit-jl.credit)/nullif(jl.exchange_rate,0)),0) into v_book
 from public.journal_lines jl join public.journals j on j.id=jl.journal_id
 where jl.account_id=v_bank.gl_account_id and jl.currency_code=v_bank.currency_code and j.branch_id=v_bank.branch_id
  and j.status='posted' and j.journal_date<=v_recon.statement_date;
 v_difference:=round(v_recon.statement_closing_balance-v_book,2);
 if abs(v_difference)>0.005 then raise exception 'Bank statement and ledger balances differ by %',v_difference using errcode='23514'; end if;
 select organization_id into v_org from public.branches where id=v_bank.branch_id;
 update public.bank_reconciliations set status='completed',reviewed_by=auth.uid(),completed_at=now(),book_closing_balance=v_book,reconciliation_difference=v_difference where id=v_recon.id;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
 values(v_org,v_bank.branch_id,auth.uid(),'treasury.bank_reconciliation.completed','bank_reconciliations',v_recon.id,
 jsonb_build_object('statement_closing',v_recon.statement_closing_balance,'book_closing',v_book,'difference',v_difference));
end;$function$;
