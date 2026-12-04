
create table if not exists public.cash_transfers(
 id uuid primary key default gen_random_uuid(),
 organization_id uuid not null references public.organizations(id),
 branch_id uuid not null references public.branches(id),
 transfer_number text not null,
 transfer_date date not null,
 source_type text not null check(source_type in ('cash','bank')),
 source_cash_box_id uuid references public.cash_boxes(id),
 source_bank_account_id uuid references public.bank_accounts(id),
 destination_type text not null check(destination_type in ('cash','bank')),
 destination_cash_box_id uuid references public.cash_boxes(id),
 destination_bank_account_id uuid references public.bank_accounts(id),
 currency_code char(3) not null references public.currencies(code),
 exchange_rate numeric(18,6) not null check(exchange_rate>0),
 amount numeric(18,2) not null check(amount>0),
 reference_number text,
 notes text,
 status text not null default 'draft' check(status in ('draft','posted','cancelled')),
 journal_id uuid references public.journals(id),
 created_by uuid references public.profiles(id),
 posted_at timestamptz,
 created_at timestamptz not null default now(),
 constraint cash_transfer_source_one check((source_type='cash' and source_cash_box_id is not null and source_bank_account_id is null) or (source_type='bank' and source_bank_account_id is not null and source_cash_box_id is null)),
 constraint cash_transfer_destination_one check((destination_type='cash' and destination_cash_box_id is not null and destination_bank_account_id is null) or (destination_type='bank' and destination_bank_account_id is not null and destination_cash_box_id is null)),
 constraint cash_transfer_number_uq unique(branch_id,transfer_number)
);
create index if not exists cash_transfers_branch_date_idx on public.cash_transfers(branch_id,transfer_date desc);
alter table public.cash_transfers enable row level security;
drop policy if exists cash_transfers_select on public.cash_transfers;
create policy cash_transfers_select on public.cash_transfers for select to authenticated using(private.has_any_permission(array['treasury.view','treasury.manage'],branch_id));
revoke insert,update,delete on public.cash_transfers from anon,authenticated;
grant select on public.cash_transfers to authenticated;

create or replace function private.create_cash_transfer_draft_impl(p_organization_id uuid,p_branch_id uuid,p_transfer_number text,p_transfer_date date,p_source_type text,p_source_id uuid,p_destination_type text,p_destination_id uuid,p_currency_code text,p_exchange_rate numeric,p_amount numeric,p_reference_number text default null,p_notes text default null)
returns uuid language plpgsql security definer set search_path='' as $function$
declare v_source_gl uuid;v_destination_gl uuid;v_source_currency text;v_destination_currency text;v_id uuid;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 if not private.has_permission('treasury.manage',p_branch_id) then raise exception 'Treasury management permission required' using errcode='42501'; end if;
 if not exists(select 1 from public.branches where id=p_branch_id and organization_id=p_organization_id) then raise exception 'Branch does not belong to organization' using errcode='22023'; end if;
 if p_source_type not in ('cash','bank') or p_destination_type not in ('cash','bank') or p_source_type=p_destination_type and p_source_id=p_destination_id
  or p_amount<=0 or p_exchange_rate<=0 or p_transfer_date is null or nullif(trim(p_transfer_number),'') is null then
  raise exception 'Transfer details are invalid' using errcode='22023'; end if;
 if p_source_type='cash' then select gl_account_id,currency_code into v_source_gl,v_source_currency from public.cash_boxes where id=p_source_id and branch_id=p_branch_id and is_active;
 else select gl_account_id,currency_code into v_source_gl,v_source_currency from public.bank_accounts where id=p_source_id and branch_id=p_branch_id and is_active; end if;
 if p_destination_type='cash' then select gl_account_id,currency_code into v_destination_gl,v_destination_currency from public.cash_boxes where id=p_destination_id and branch_id=p_branch_id and is_active;
 else select gl_account_id,currency_code into v_destination_gl,v_destination_currency from public.bank_accounts where id=p_destination_id and branch_id=p_branch_id and is_active; end if;
 if v_source_gl is null or v_destination_gl is null then raise exception 'Both source and destination accounts must be active and configured' using errcode='22023'; end if;
 if v_source_currency<>upper(p_currency_code) or v_destination_currency<>upper(p_currency_code) then raise exception 'Transfer currency must match both accounts' using errcode='22023'; end if;
 if v_source_gl=v_destination_gl then raise exception 'Source and destination must use different GL accounts' using errcode='22023'; end if;
 insert into public.cash_transfers(organization_id,branch_id,transfer_number,transfer_date,source_type,source_cash_box_id,source_bank_account_id,destination_type,destination_cash_box_id,destination_bank_account_id,currency_code,exchange_rate,amount,reference_number,notes,status,created_by)
 values(p_organization_id,p_branch_id,upper(trim(p_transfer_number)),p_transfer_date,p_source_type,case when p_source_type='cash' then p_source_id end,case when p_source_type='bank' then p_source_id end,
  p_destination_type,case when p_destination_type='cash' then p_destination_id end,case when p_destination_type='bank' then p_destination_id end,
  upper(p_currency_code),p_exchange_rate,p_amount,nullif(trim(p_reference_number),''),nullif(trim(p_notes),''),'draft',auth.uid()) returning id into v_id;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
 values(p_organization_id,p_branch_id,auth.uid(),'treasury.transfer.created','cash_transfers',v_id,jsonb_build_object('amount',p_amount,'currency',upper(p_currency_code),'source_type',p_source_type,'destination_type',p_destination_type));
 return v_id;
end;$function$;

create or replace function private.post_cash_transfer_impl(p_transfer_id uuid)
returns uuid language plpgsql security definer set search_path='' as $function$
declare v_transfer public.cash_transfers%rowtype;v_source_gl uuid;v_destination_gl uuid;v_journal uuid;v_base_amount numeric;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select * into v_transfer from public.cash_transfers where id=p_transfer_id for update;
 if not found then raise exception 'Cash transfer not found' using errcode='P0002'; end if;
 if not private.has_permission('treasury.manage',v_transfer.branch_id) then raise exception 'Treasury management permission required' using errcode='42501'; end if;
 if not private.has_permission('accounting.journal.create',v_transfer.branch_id) or not private.has_permission('accounting.journal.post',v_transfer.branch_id) then raise exception 'Accounting journal create and post permissions are required' using errcode='42501'; end if;
 if v_transfer.status<>'draft' then raise exception 'Only draft transfers can be posted' using errcode='22023'; end if;
 if v_transfer.source_type='cash' then select gl_account_id into v_source_gl from public.cash_boxes where id=v_transfer.source_cash_box_id and branch_id=v_transfer.branch_id and is_active and currency_code=v_transfer.currency_code;
 else select gl_account_id into v_source_gl from public.bank_accounts where id=v_transfer.source_bank_account_id and branch_id=v_transfer.branch_id and is_active and currency_code=v_transfer.currency_code; end if;
 if v_transfer.destination_type='cash' then select gl_account_id into v_destination_gl from public.cash_boxes where id=v_transfer.destination_cash_box_id and branch_id=v_transfer.branch_id and is_active and currency_code=v_transfer.currency_code;
 else select gl_account_id into v_destination_gl from public.bank_accounts where id=v_transfer.destination_bank_account_id and branch_id=v_transfer.branch_id and is_active and currency_code=v_transfer.currency_code; end if;
 if v_source_gl is null or v_destination_gl is null then raise exception 'Source or destination account is no longer valid' using errcode='22023'; end if;
 v_base_amount:=round(v_transfer.amount*v_transfer.exchange_rate,2);
 v_journal:=private.create_journal_draft_impl(v_transfer.organization_id,v_transfer.branch_id,'JV-'||v_transfer.transfer_number,v_transfer.transfer_date,
  'Cash/bank transfer '||v_transfer.transfer_number,
  jsonb_build_array(
   jsonb_build_object('account_id',v_destination_gl,'debit',v_base_amount,'credit',0,'currency_code',v_transfer.currency_code,'exchange_rate',v_transfer.exchange_rate,'description','Transfer in'),
   jsonb_build_object('account_id',v_source_gl,'debit',0,'credit',v_base_amount,'currency_code',v_transfer.currency_code,'exchange_rate',v_transfer.exchange_rate,'description','Transfer out')
  ));
 perform private.post_journal_impl(v_journal);
 update public.cash_transfers set status='posted',journal_id=v_journal,posted_at=now() where id=v_transfer.id;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
 values(v_transfer.organization_id,v_transfer.branch_id,auth.uid(),'treasury.transfer.posted','cash_transfers',v_transfer.id,jsonb_build_object('journal_id',v_journal,'base_amount',v_base_amount));
 return v_journal;
end;$function$;

create or replace function private.cancel_cash_transfer_impl(p_transfer_id uuid)
returns void language plpgsql security definer set search_path='' as $function$
declare v_transfer public.cash_transfers%rowtype;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select * into v_transfer from public.cash_transfers where id=p_transfer_id for update;
 if not found then raise exception 'Cash transfer not found' using errcode='P0002'; end if;
 if not private.has_permission('treasury.manage',v_transfer.branch_id) then raise exception 'Treasury management permission required' using errcode='42501'; end if;
 if v_transfer.status<>'draft' then raise exception 'Only draft transfers can be cancelled' using errcode='22023'; end if;
 update public.cash_transfers set status='cancelled' where id=v_transfer.id;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
 values(v_transfer.organization_id,v_transfer.branch_id,auth.uid(),'treasury.transfer.cancelled','cash_transfers',v_transfer.id,jsonb_build_object('status','cancelled'));
end;$function$;

create or replace function public.create_cash_transfer_draft(p_organization_id uuid,p_branch_id uuid,p_transfer_number text,p_transfer_date date,p_source_type text,p_source_id uuid,p_destination_type text,p_destination_id uuid,p_currency_code text,p_exchange_rate numeric,p_amount numeric,p_reference_number text default null,p_notes text default null)
returns uuid language sql set search_path='public','private','pg_temp' as $function$ select private.create_cash_transfer_draft_impl($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13); $function$;
create or replace function public.post_cash_transfer(p_transfer_id uuid)
returns uuid language sql set search_path='public','private','pg_temp' as $function$ select private.post_cash_transfer_impl($1); $function$;
create or replace function public.cancel_cash_transfer(p_transfer_id uuid)
returns void language sql set search_path='public','private','pg_temp' as $function$ select private.cancel_cash_transfer_impl($1); $function$;

revoke all on function private.create_cash_transfer_draft_impl(uuid,uuid,text,date,text,uuid,text,uuid,text,numeric,numeric,text,text) from public,anon;
revoke all on function private.post_cash_transfer_impl(uuid) from public,anon;
revoke all on function private.cancel_cash_transfer_impl(uuid) from public,anon;
grant execute on function private.create_cash_transfer_draft_impl(uuid,uuid,text,date,text,uuid,text,uuid,text,numeric,numeric,text,text) to authenticated;
grant execute on function private.post_cash_transfer_impl(uuid) to authenticated;
grant execute on function private.cancel_cash_transfer_impl(uuid) to authenticated;
revoke all on function public.create_cash_transfer_draft(uuid,uuid,text,date,text,uuid,text,uuid,text,numeric,numeric,text,text) from public,anon;
revoke all on function public.post_cash_transfer(uuid) from public,anon;
revoke all on function public.cancel_cash_transfer(uuid) from public,anon;
grant execute on function public.create_cash_transfer_draft(uuid,uuid,text,date,text,uuid,text,uuid,text,numeric,numeric,text,text) to authenticated;
grant execute on function public.post_cash_transfer(uuid) to authenticated;
grant execute on function public.cancel_cash_transfer(uuid) to authenticated;
