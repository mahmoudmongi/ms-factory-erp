-- Create a journal header and all lines atomically; account codes are resolved from the organization chart.
create or replace function private.create_journal_draft_impl(
 p_organization_id uuid,p_branch_id uuid,p_journal_number text,p_journal_date date,p_description text,p_lines jsonb
) returns uuid language plpgsql security definer set search_path=public,private,pg_temp as $$
declare v_id uuid; v_line jsonb; v_account public.chart_of_accounts%rowtype; v_debit numeric; v_credit numeric;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 if not private.has_permission('accounting.journal.create',p_branch_id) then raise exception 'You do not have permission to create journals' using errcode='42501'; end if;
 if not exists(select 1 from public.branches b where b.id=p_branch_id and b.organization_id=p_organization_id) then raise exception 'Journal branch does not belong to organization' using errcode='22023'; end if;
 if nullif(trim(p_journal_number),'') is null then raise exception 'Journal number is required' using errcode='22023'; end if;
 if jsonb_typeof(coalesce(p_lines,'[]'::jsonb))<>'array' or jsonb_array_length(coalesce(p_lines,'[]'::jsonb))<2 then raise exception 'At least two journal lines are required' using errcode='22023'; end if;
 insert into public.journals(organization_id,branch_id,journal_number,journal_date,description,status,created_by)
 values(p_organization_id,p_branch_id,upper(trim(p_journal_number)),p_journal_date,nullif(trim(p_description),''),'draft',auth.uid()) returning id into v_id;
 for v_line in select value from jsonb_array_elements(p_lines) loop
  v_debit:=coalesce((v_line->>'debit')::numeric,0); v_credit:=coalesce((v_line->>'credit')::numeric,0);
  if v_debit<0 or v_credit<0 or (v_debit>0 and v_credit>0) or (v_debit=0 and v_credit=0) then raise exception 'Journal line debit/credit values are invalid' using errcode='22023'; end if;
  select * into v_account from public.chart_of_accounts where id=(v_line->>'account_id')::uuid and organization_id=p_organization_id and is_active and allow_posting;
  if not found then raise exception 'Journal line account is invalid or does not allow posting' using errcode='22023'; end if;
  insert into public.journal_lines(journal_id,account_code,account_id,description,debit,credit,currency_code,exchange_rate)
  values(v_id,v_account.account_code,v_account.id,nullif(trim(v_line->>'description'),''),v_debit,v_credit,
   coalesce(nullif(v_line->>'currency_code',''),'EGP'),coalesce(nullif(v_line->>'exchange_rate','')::numeric,1));
 end loop;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
 values(p_organization_id,p_branch_id,auth.uid(),'journal.created','journals',v_id,jsonb_build_object('status','draft'));
 return v_id;
end $$;
create or replace function public.create_journal_draft(p_organization_id uuid,p_branch_id uuid,p_journal_number text,p_journal_date date,p_description text,p_lines jsonb)
returns uuid language sql set search_path=public,private,pg_temp as $$
 select private.create_journal_draft_impl(p_organization_id,p_branch_id,p_journal_number,p_journal_date,p_description,p_lines);
$$;
revoke all on function private.create_journal_draft_impl(uuid,uuid,text,date,text,jsonb) from public,anon;
grant execute on function private.create_journal_draft_impl(uuid,uuid,text,date,text,jsonb) to authenticated;
revoke all on function public.create_journal_draft(uuid,uuid,text,date,text,jsonb) from public,anon;
grant execute on function public.create_journal_draft(uuid,uuid,text,date,text,jsonb) to authenticated;
