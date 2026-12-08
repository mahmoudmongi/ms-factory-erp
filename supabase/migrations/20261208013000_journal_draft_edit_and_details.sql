create or replace function private.update_journal_draft_impl(p_journal_id uuid,p_journal_date date,p_description text,p_lines jsonb)
returns void language plpgsql security definer set search_path=public,private,pg_temp as $$
declare v_journal public.journals%rowtype; v_line jsonb; v_account public.chart_of_accounts%rowtype; v_debit numeric; v_credit numeric; v_total_debit numeric:=0; v_total_credit numeric:=0;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select * into v_journal from public.journals where id=p_journal_id for update;
 if not found then raise exception 'Journal not found' using errcode='P0002'; end if;
 if v_journal.status<>'draft' then raise exception 'Only draft journals can be edited' using errcode='22023'; end if;
 if not private.has_permission('accounting.journal.create',v_journal.branch_id) then raise exception 'You do not have permission to edit journal drafts' using errcode='42501'; end if;
 if jsonb_typeof(coalesce(p_lines,'[]'::jsonb))<>'array' or jsonb_array_length(coalesce(p_lines,'[]'::jsonb))<2 then raise exception 'At least two journal lines are required' using errcode='22023'; end if;
 for v_line in select value from jsonb_array_elements(p_lines) loop
  v_debit:=coalesce((v_line->>'debit')::numeric,0); v_credit:=coalesce((v_line->>'credit')::numeric,0);
  if v_debit<0 or v_credit<0 or (v_debit>0 and v_credit>0) or (v_debit=0 and v_credit=0) then raise exception 'Journal line debit/credit values are invalid' using errcode='22023'; end if;
  select * into v_account from public.chart_of_accounts where id=(v_line->>'account_id')::uuid and organization_id=v_journal.organization_id and is_active and allow_posting;
  if not found then raise exception 'Journal line account is invalid or does not allow posting' using errcode='22023'; end if;
  v_total_debit:=v_total_debit+v_debit; v_total_credit:=v_total_credit+v_credit;
 end loop;
 if v_total_debit<=0 or abs(v_total_debit-v_total_credit)>0.000001 then raise exception 'Journal is unbalanced' using errcode='22023'; end if;
 delete from public.journal_lines where journal_id=p_journal_id;
 for v_line in select value from jsonb_array_elements(p_lines) loop
  select * into v_account from public.chart_of_accounts where id=(v_line->>'account_id')::uuid and organization_id=v_journal.organization_id and is_active and allow_posting;
  insert into public.journal_lines(journal_id,account_code,account_id,cost_center_id,description,debit,credit,currency_code,exchange_rate)
  values(p_journal_id,v_account.account_code,v_account.id,nullif(v_line->>'cost_center_id','')::uuid,nullif(trim(v_line->>'description'),''),coalesce((v_line->>'debit')::numeric,0),coalesce((v_line->>'credit')::numeric,0),coalesce(nullif(v_line->>'currency_code',''),'EGP'),coalesce(nullif(v_line->>'exchange_rate','')::numeric,1));
 end loop;
 update public.journals set journal_date=p_journal_date,description=nullif(trim(p_description),'') where id=p_journal_id;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,before_data,after_data)
 values(v_journal.organization_id,v_journal.branch_id,auth.uid(),'journal.draft_updated','journals',p_journal_id,jsonb_build_object('journal_date',v_journal.journal_date,'description',v_journal.description),jsonb_build_object('journal_date',p_journal_date,'description',nullif(trim(p_description),''),'debit',v_total_debit,'credit',v_total_credit));
end $$;
create or replace function public.update_journal_draft(p_journal_id uuid,p_journal_date date,p_description text,p_lines jsonb)
returns void language sql set search_path=public,private,pg_temp as $$ select private.update_journal_draft_impl(p_journal_id,p_journal_date,p_description,p_lines); $$;
revoke all on function private.update_journal_draft_impl(uuid,date,text,jsonb) from public,anon;
grant execute on function private.update_journal_draft_impl(uuid,date,text,jsonb) to authenticated;
revoke all on function public.update_journal_draft(uuid,date,text,jsonb) from public,anon;
grant execute on function public.update_journal_draft(uuid,date,text,jsonb) to authenticated;
