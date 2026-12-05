-- Apply one shared source-account balance guard to transfers, cash vouchers and payroll disbursements.
create or replace function private.assert_treasury_source_balance(
  p_branch_id uuid,
  p_account_id uuid,
  p_currency_code text,
  p_as_of_date date,
  p_amount numeric
)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_available numeric;
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode='42501';
  end if;
  if not private.has_permission('treasury.manage',p_branch_id) then
    raise exception 'Treasury management permission required' using errcode='42501';
  end if;
  if p_branch_id is null or p_account_id is null or p_currency_code is null
     or p_as_of_date is null or p_amount is null or p_amount<=0 then
    raise exception 'Treasury balance check inputs are invalid' using errcode='22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('treasury-source:'||p_branch_id::text||':'||p_account_id::text,0)
  );

  select coalesce(sum((jl.debit-jl.credit)/nullif(jl.exchange_rate,0)),0)
  into v_available
  from public.journal_lines jl
  join public.journals j on j.id=jl.journal_id
  where jl.account_id=p_account_id
    and jl.currency_code=upper(p_currency_code)
    and j.branch_id=p_branch_id
    and j.status='posted'
    and j.journal_date<=p_as_of_date;

  if round(v_available,2)+0.005 < round(p_amount,2) then
    raise exception 'Insufficient source balance: available %, requested % %',
      round(v_available,2),round(p_amount,2),upper(p_currency_code)
      using errcode='23514';
  end if;
end;
$function$;

revoke all on function private.assert_treasury_source_balance(uuid,uuid,text,date,numeric) from public,anon;
grant execute on function private.assert_treasury_source_balance(uuid,uuid,text,date,numeric) to authenticated,service_role;

do $migration$
declare
  v_definition text;
  v_anchor text;
  v_insert text;
begin
  select pg_get_functiondef('private.post_cash_document_impl(uuid)'::regprocedure) into v_definition;
  v_anchor := ' v_journal:=private.create_journal_draft_impl(v_doc.organization_id,v_doc.branch_id,';
  v_insert := $snippet$
 if v_doc.document_type in ('payment','customer_refund') then
  for v_tender in
   select (entry.value->>'account_id')::uuid as account_id,
          upper(entry.value->>'currency_code') as currency_code,
          sum((entry.value->>'credit')::numeric /
              nullif((entry.value->>'exchange_rate')::numeric,0)) as amount
   from jsonb_array_elements(v_lines) as entry(value)
   where coalesce((entry.value->>'credit')::numeric,0)>0
   group by (entry.value->>'account_id')::uuid,upper(entry.value->>'currency_code')
  loop
   perform private.assert_treasury_source_balance(
    v_doc.branch_id,v_tender.account_id,v_tender.currency_code,v_doc.document_date,v_tender.amount
   );
  end loop;
 end if;
$snippet$ || v_anchor;
  if position(v_anchor in v_definition)=0 then raise exception 'Could not locate cash document posting insertion point'; end if;
  execute replace(v_definition,v_anchor,v_insert);

  select pg_get_functiondef('private.hr_post_payroll_disbursement_impl(uuid)'::regprocedure) into v_definition;
  v_anchor := '  v_journal:=private.create_journal_draft_impl(v_doc.organization_id,v_doc.branch_id,';
  v_insert := $snippet$
  perform private.assert_treasury_source_balance(
    v_doc.branch_id,v_cash_gl,v_doc.currency_code,v_doc.disbursement_date,
    round(v_base_amount/nullif(v_doc.exchange_rate,0),2)
  );
$snippet$ || v_anchor;
  if position(v_anchor in v_definition)=0 then raise exception 'Could not locate payroll disbursement posting insertion point'; end if;
  execute replace(v_definition,v_anchor,v_insert);
end;
$migration$;

comment on function private.assert_treasury_source_balance(uuid,uuid,text,date,numeric) is
'Serializes all treasury outflows for a branch/GL account and rejects an outflow above the posted source-currency ledger balance.';
