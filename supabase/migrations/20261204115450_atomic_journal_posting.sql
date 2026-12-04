-- Secure atomic journal posting with account, balance, permission and open-period validation.
create or replace function private.post_journal_impl(p_journal_id uuid)
returns void language plpgsql security definer
set search_path=public,private,pg_temp as $$
declare v_journal public.journals%rowtype; v_line_count integer; v_debit numeric; v_credit numeric; v_period_count integer;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select * into v_journal from public.journals where id=p_journal_id for update;
 if not found then raise exception 'Journal not found' using errcode='P0002'; end if;
 if not private.has_permission('accounting.journal.post',v_journal.branch_id) then raise exception 'You do not have permission to post journals' using errcode='42501'; end if;
 if v_journal.status<>'draft' then raise exception 'Only draft journals can be posted' using errcode='22023'; end if;
 select count(*),coalesce(sum(debit),0),coalesce(sum(credit),0) into v_line_count,v_debit,v_credit
 from public.journal_lines where journal_id=p_journal_id;
 if v_line_count<2 or v_debit<=0 or v_credit<=0 then raise exception 'A journal needs at least two lines and non-zero debit and credit totals' using errcode='23514'; end if;
 if round(v_debit,2)<>round(v_credit,2) then raise exception 'Journal is not balanced: debit %, credit %',v_debit,v_credit using errcode='23514'; end if;
 if exists(select 1 from public.journal_lines jl left join public.chart_of_accounts ca on ca.id=jl.account_id
  where jl.journal_id=p_journal_id and (jl.account_id is null or ca.id is null or ca.organization_id<>v_journal.organization_id
   or ca.account_code<>jl.account_code or not ca.is_active or not ca.allow_posting or (jl.debit=0 and jl.credit=0))) then
  raise exception 'Journal contains an invalid or non-posting account line' using errcode='23514'; end if;
 select count(*) into v_period_count from public.financial_periods fp where fp.organization_id=v_journal.organization_id
  and v_journal.journal_date between fp.start_date and fp.end_date and fp.status='open' for share;
 if v_period_count<>1 then raise exception 'Journal date must belong to exactly one open financial period' using errcode='23514'; end if;
 update public.journals set status='posted',posted_at=now() where id=p_journal_id;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,before_data,after_data)
 values(v_journal.organization_id,v_journal.branch_id,auth.uid(),'journal.posted','journals',p_journal_id,
  jsonb_build_object('status','draft','debit',v_debit,'credit',v_credit),jsonb_build_object('status','posted','debit',v_debit,'credit',v_credit));
end $$;
create or replace function public.post_journal(p_journal_id uuid)
returns void language sql set search_path=public,private,pg_temp as $$ select private.post_journal_impl(p_journal_id); $$;
revoke all on function private.post_journal_impl(uuid) from public,anon;
grant execute on function private.post_journal_impl(uuid) to authenticated;
revoke all on function public.post_journal(uuid) from public,anon;
grant execute on function public.post_journal(uuid) to authenticated;
