
create table if not exists public.treasury_opening_balances(
 id uuid primary key default gen_random_uuid(),
 organization_id uuid not null references public.organizations(id),
 branch_id uuid not null references public.branches(id),
 cash_box_id uuid references public.cash_boxes(id),
 bank_account_id uuid references public.bank_accounts(id),
 opening_date date not null,
 currency_code char(3) not null references public.currencies(code),
 exchange_rate numeric(18,6) not null check(exchange_rate>0),
 amount numeric(18,2) not null check(amount<>0),
 equity_account_id uuid not null references public.chart_of_accounts(id),
 journal_id uuid not null references public.journals(id),
 created_by uuid references public.profiles(id),
 created_at timestamptz not null default now(),
 constraint treasury_opening_account_one check((cash_box_id is not null and bank_account_id is null) or (cash_box_id is null and bank_account_id is not null))
);
create unique index if not exists treasury_opening_cash_box_uq on public.treasury_opening_balances(cash_box_id) where cash_box_id is not null;
create unique index if not exists treasury_opening_bank_account_uq on public.treasury_opening_balances(bank_account_id) where bank_account_id is not null;
create index if not exists treasury_opening_branch_idx on public.treasury_opening_balances(branch_id,opening_date);
alter table public.treasury_opening_balances enable row level security;
drop policy if exists treasury_opening_balances_select on public.treasury_opening_balances;
create policy treasury_opening_balances_select on public.treasury_opening_balances for select to authenticated using(private.has_any_permission(array['treasury.view','treasury.manage'],branch_id));
revoke insert,update,delete on public.treasury_opening_balances from anon,authenticated;
grant select on public.treasury_opening_balances to authenticated;

create or replace function private.post_treasury_opening_balance_impl(p_branch_id uuid,p_account_type text,p_account_id uuid,p_opening_date date,p_currency_code text,p_exchange_rate numeric,p_amount numeric,p_equity_account_id uuid)
returns uuid language plpgsql security definer set search_path='' as $function$
declare v_branch public.branches%rowtype;v_gl_account uuid;v_account_currency text;v_account_code text;v_equity public.chart_of_accounts%rowtype;v_journal uuid;v_opening_id uuid;v_base_amount numeric;v_number text;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select * into v_branch from public.branches where id=p_branch_id;
 if not found then raise exception 'Branch not found' using errcode='P0002'; end if;
 if not private.has_permission('treasury.manage',p_branch_id) or not private.has_permission('accounting.journal.create',p_branch_id) or not private.has_permission('accounting.journal.post',p_branch_id) then
  raise exception 'Treasury management and accounting journal permissions are required' using errcode='42501'; end if;
 if p_account_type='cash' then
  select gl_account_id,currency_code,account_code into v_gl_account,v_account_currency,v_account_code from public.cash_boxes where id=p_account_id and branch_id=p_branch_id and is_active;
 elsif p_account_type='bank' then
  select gl_account_id,currency_code,bank_code into v_gl_account,v_account_currency,v_account_code from public.bank_accounts where id=p_account_id and branch_id=p_branch_id and is_active;
 else raise exception 'Account type must be cash or bank' using errcode='22023'; end if;
 if v_gl_account is null or v_account_currency<>upper(p_currency_code) then raise exception 'Treasury account is inactive or currency does not match' using errcode='22023'; end if;
 if p_amount=0 or p_exchange_rate<=0 or p_opening_date is null then raise exception 'Opening balance values are invalid' using errcode='22023'; end if;
 select * into v_equity from public.chart_of_accounts where id=p_equity_account_id and organization_id=v_branch.organization_id and is_active and allow_posting and account_type='equity';
 if not found then raise exception 'Choose an active posting equity account' using errcode='22023'; end if;
 if (p_account_type='cash' and exists(select 1 from public.treasury_opening_balances where cash_box_id=p_account_id))
  or (p_account_type='bank' and exists(select 1 from public.treasury_opening_balances where bank_account_id=p_account_id)) then
  raise exception 'An opening balance has already been recorded for this account' using errcode='23505'; end if;
 v_base_amount:=round(abs(p_amount)*p_exchange_rate,2);
 v_number:='JV-OPEN-'||v_account_code||'-'||to_char(clock_timestamp(),'YYYYMMDDHH24MISSMS');
 v_journal:=private.create_journal_draft_impl(v_branch.organization_id,p_branch_id,v_number,p_opening_date,'Treasury opening balance '||v_account_code,
  jsonb_build_array(
   jsonb_build_object('account_id',v_gl_account,'debit',case when p_amount>0 then v_base_amount else 0 end,'credit',case when p_amount<0 then v_base_amount else 0 end,'currency_code',upper(p_currency_code),'exchange_rate',p_exchange_rate,'description','Opening balance'),
   jsonb_build_object('account_id',p_equity_account_id,'debit',case when p_amount<0 then v_base_amount else 0 end,'credit',case when p_amount>0 then v_base_amount else 0 end,'currency_code',upper(p_currency_code),'exchange_rate',p_exchange_rate,'description','Opening balance counterpart')
  ));
 perform private.post_journal_impl(v_journal);
 insert into public.treasury_opening_balances(organization_id,branch_id,cash_box_id,bank_account_id,opening_date,currency_code,exchange_rate,amount,equity_account_id,journal_id,created_by)
 values(v_branch.organization_id,p_branch_id,case when p_account_type='cash' then p_account_id end,case when p_account_type='bank' then p_account_id end,
  p_opening_date,upper(p_currency_code),p_exchange_rate,p_amount,p_equity_account_id,v_journal,auth.uid()) returning id into v_opening_id;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
 values(v_branch.organization_id,p_branch_id,auth.uid(),'treasury.opening_balance.posted','treasury_opening_balances',v_opening_id,
 jsonb_build_object('account_type',p_account_type,'account_id',p_account_id,'amount',p_amount,'currency',upper(p_currency_code),'journal_id',v_journal));
 return v_journal;
end;$function$;
create or replace function public.post_treasury_opening_balance(p_branch_id uuid,p_account_type text,p_account_id uuid,p_opening_date date,p_currency_code text,p_exchange_rate numeric,p_amount numeric,p_equity_account_id uuid)
returns uuid language sql set search_path='public','private','pg_temp' as $function$ select private.post_treasury_opening_balance_impl($1,$2,$3,$4,$5,$6,$7,$8); $function$;
revoke all on function private.post_treasury_opening_balance_impl(uuid,text,uuid,date,text,numeric,numeric,uuid) from public,anon;
grant execute on function private.post_treasury_opening_balance_impl(uuid,text,uuid,date,text,numeric,numeric,uuid) to authenticated;
revoke all on function public.post_treasury_opening_balance(uuid,text,uuid,date,text,numeric,numeric,uuid) from public,anon;
grant execute on function public.post_treasury_opening_balance(uuid,text,uuid,date,text,numeric,numeric,uuid) to authenticated;
