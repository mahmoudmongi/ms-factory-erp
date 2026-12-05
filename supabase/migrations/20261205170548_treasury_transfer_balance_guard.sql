-- Prevent cash/bank transfers from creating negative source balances.
-- Serialize transfers by source GL account before reading its posted ledger balance.
create or replace function private.post_cash_transfer_impl(p_transfer_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_transfer public.cash_transfers%rowtype;
  v_source_gl uuid;
  v_destination_gl uuid;
  v_journal uuid;
  v_base_amount numeric;
  v_source_balance numeric;
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode='42501';
  end if;

  select * into v_transfer
  from public.cash_transfers
  where id=p_transfer_id
  for update;

  if not found then
    raise exception 'Cash transfer not found' using errcode='P0002';
  end if;

  if not private.has_permission('treasury.manage',v_transfer.branch_id) then
    raise exception 'Treasury management permission required' using errcode='42501';
  end if;
  if not private.has_permission('accounting.journal.create',v_transfer.branch_id)
     or not private.has_permission('accounting.journal.post',v_transfer.branch_id) then
    raise exception 'Accounting journal create and post permissions are required' using errcode='42501';
  end if;
  if v_transfer.status<>'draft' then
    raise exception 'Only draft transfers can be posted' using errcode='22023';
  end if;

  if v_transfer.source_type='cash' then
    select gl_account_id into v_source_gl
    from public.cash_boxes
    where id=v_transfer.source_cash_box_id
      and branch_id=v_transfer.branch_id
      and is_active
      and currency_code=v_transfer.currency_code
    for update;
  else
    select gl_account_id into v_source_gl
    from public.bank_accounts
    where id=v_transfer.source_bank_account_id
      and branch_id=v_transfer.branch_id
      and is_active
      and currency_code=v_transfer.currency_code
    for update;
  end if;

  if v_transfer.destination_type='cash' then
    select gl_account_id into v_destination_gl
    from public.cash_boxes
    where id=v_transfer.destination_cash_box_id
      and branch_id=v_transfer.branch_id
      and is_active
      and currency_code=v_transfer.currency_code;
  else
    select gl_account_id into v_destination_gl
    from public.bank_accounts
    where id=v_transfer.destination_bank_account_id
      and branch_id=v_transfer.branch_id
      and is_active
      and currency_code=v_transfer.currency_code;
  end if;

  if v_source_gl is null or v_destination_gl is null then
    raise exception 'Source or destination account is no longer valid' using errcode='22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('treasury-source:'||v_transfer.branch_id::text||':'||v_source_gl::text,0)
  );

  select coalesce(sum((jl.debit-jl.credit)/nullif(jl.exchange_rate,0)),0)
  into v_source_balance
  from public.journal_lines jl
  join public.journals j on j.id=jl.journal_id
  where jl.account_id=v_source_gl
    and jl.currency_code=v_transfer.currency_code
    and j.branch_id=v_transfer.branch_id
    and j.status='posted'
    and j.journal_date<=v_transfer.transfer_date;

  if round(v_source_balance,2)+0.005 < round(v_transfer.amount,2) then
    raise exception 'Insufficient source balance: available %, requested % %',
      round(v_source_balance,2),round(v_transfer.amount,2),v_transfer.currency_code
      using errcode='23514';
  end if;

  if v_source_gl=v_destination_gl then
    raise exception 'Source and destination must use different GL accounts' using errcode='22023';
  end if;

  v_base_amount:=round(v_transfer.amount*v_transfer.exchange_rate,2);
  v_journal:=private.create_journal_draft_impl(
    v_transfer.organization_id,
    v_transfer.branch_id,
    'JV-'||v_transfer.transfer_number,
    v_transfer.transfer_date,
    'Cash/bank transfer '||v_transfer.transfer_number,
    jsonb_build_array(
      jsonb_build_object('account_id',v_destination_gl,'debit',v_base_amount,'credit',0,
        'currency_code',v_transfer.currency_code,'exchange_rate',v_transfer.exchange_rate,'description','Transfer in'),
      jsonb_build_object('account_id',v_source_gl,'debit',0,'credit',v_base_amount,
        'currency_code',v_transfer.currency_code,'exchange_rate',v_transfer.exchange_rate,'description','Transfer out')
    )
  );
  perform private.post_journal_impl(v_journal);

  update public.cash_transfers
  set status='posted',journal_id=v_journal,posted_at=now()
  where id=v_transfer.id;

  insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
  values(v_transfer.organization_id,v_transfer.branch_id,auth.uid(),'treasury.transfer.posted',
    'cash_transfers',v_transfer.id,jsonb_build_object(
      'journal_id',v_journal,'base_amount',v_base_amount,
      'source_balance_before',v_source_balance,
      'source_balance_after',round(v_source_balance-v_transfer.amount,2)
    ));

  return v_journal;
end;
$function$;

revoke all on function private.post_cash_transfer_impl(uuid) from public,anon;
grant execute on function private.post_cash_transfer_impl(uuid) to authenticated,service_role;

comment on function private.post_cash_transfer_impl(uuid) is
'Posts a cash/bank transfer atomically, serializes source-account transfers and rejects amounts above the posted source ledger balance.';
