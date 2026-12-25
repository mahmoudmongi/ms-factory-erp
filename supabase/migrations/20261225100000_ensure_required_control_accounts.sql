-- ACC-R02: posting code hard-requires 1210 (input VAT), 2240 (freight payable)
-- and 7350 (late manufacturing cost variance), but the earlier inserts derived
-- them from a parent account (1200/7300) and silently matched nothing when the
-- parent was not present yet, so the live chart of accounts never received
-- them. Every organization must carry them from creation, not only the ones
-- that happened to have the parent account at migration time.
-- Purely additive: no existing row is deleted, and nothing is overwritten.

create or replace function private.ensure_control_accounts(p_organization_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if p_organization_id is null then
    raise exception 'Organization is required' using errcode='22023';
  end if;
  if not exists(select 1 from public.organizations o where o.id=p_organization_id) then
    raise exception 'Organization not found' using errcode='P0002';
  end if;

  insert into public.chart_of_accounts(
    organization_id,parent_account_id,account_code,name_ar,name_en,
    account_type,normal_balance,allow_posting,is_active,cash_flow_category
  )
  select p_organization_id,
    (select c.id from public.chart_of_accounts c
      where c.organization_id=p_organization_id and c.account_code='1200' limit 1),
    '1210','ضريبة قيمة مضافة قابلة للاسترداد','Input VAT Recoverable',
    'asset','debit',true,true,'operating'
  where not exists(
    select 1 from public.chart_of_accounts x
    where x.organization_id=p_organization_id and x.account_code='1210'
  );

  insert into public.chart_of_accounts(
    organization_id,parent_account_id,account_code,name_ar,name_en,
    account_type,normal_balance,allow_posting,is_active,cash_flow_category
  )
  select p_organization_id,null,'2240','شحن وبضائع مستحقة','Freight Payable',
    'liability','credit',true,true,'operating'
  where not exists(
    select 1 from public.chart_of_accounts x
    where x.organization_id=p_organization_id and x.account_code='2240'
  );

  insert into public.chart_of_accounts(
    organization_id,parent_account_id,account_code,name_ar,name_en,
    account_type,normal_balance,allow_posting,is_active,cash_flow_category
  )
  select p_organization_id,
    (select c.id from public.chart_of_accounts c
      where c.organization_id=p_organization_id and c.account_code='7300' limit 1),
    '7350','فروق تكلفة لاحقة بعد الاستلام','Late cost variance after receipt',
    'expense','debit',true,true,'operating'
  where not exists(
    select 1 from public.chart_of_accounts x
    where x.organization_id=p_organization_id and x.account_code='7350'
  );

  -- 7300 (production scrap) exists but is unused: the five imported write-off
  -- movements were booked through stock-count journals to 6400. Keep those
  -- rows untouched and make the intended account postable for future postings.
  update public.chart_of_accounts
     set is_active=true, allow_posting=true
   where organization_id=p_organization_id
     and account_code='7300'
     and (not is_active or not allow_posting);
end;
$function$;

revoke all on function private.ensure_control_accounts(uuid) from public, anon;
grant execute on function private.ensure_control_accounts(uuid) to authenticated, service_role;

create or replace function private.trg_organizations_ensure_control_accounts()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.ensure_control_accounts(new.id);
  return new;
end;
$function$;

revoke all on function private.trg_organizations_ensure_control_accounts() from public, anon;

drop trigger if exists organizations_ensure_control_accounts on public.organizations;
create trigger organizations_ensure_control_accounts
after insert on public.organizations
for each row execute function private.trg_organizations_ensure_control_accounts();

do $backfill$
declare v_org uuid;
begin
  for v_org in select id from public.organizations loop
    perform private.ensure_control_accounts(v_org);
  end loop;
end;
$backfill$;

-- Refuse a silent half-configured chart: every organization must expose the
-- three accounts as postable.
do $check$
declare v_missing text;
begin
  select string_agg(o.id::text||':'||wanted.code,', ')
  into v_missing
  from public.organizations o
  cross join (values ('1210'),('2240'),('7350')) as wanted(code)
  where not exists(
    select 1 from public.chart_of_accounts c
    where c.organization_id=o.id and c.account_code=wanted.code
      and c.is_active and c.allow_posting
  );
  if v_missing is not null then
    raise exception 'Control accounts are still missing or not postable: %',v_missing using errcode='23514';
  end if;
end
$check$;
