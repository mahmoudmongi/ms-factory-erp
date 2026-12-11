-- Fixed asset disposal (Manager-style lifecycle completion):
-- depreciation already existed; disposal now zeroes the book value through a
-- posted journal (Dr accumulated depreciation + Dr proceeds account + Dr loss
-- on disposal when proceeds < book value  /  Cr asset at cost + Cr gain on
-- disposal when proceeds > book value) and marks the asset disposed.

alter table public.fixed_assets
  add column if not exists disposal_date date,
  add column if not exists disposal_proceeds numeric,
  add column if not exists disposal_journal_id uuid references public.journals(id) on delete set null,
  add column if not exists disposed_by uuid references auth.users(id) on delete set null;

create or replace function private.dispose_fixed_asset_impl(
  p_asset_id uuid, p_disposal_date date, p_proceeds numeric,
  p_proceeds_account_id uuid, p_gain_account_id uuid, p_loss_account_id uuid
)
returns uuid language plpgsql security definer set search_path=public,private,pg_temp
as $$
declare
  v_asset public.fixed_assets%rowtype;
  v_accum numeric;
  v_book numeric;
  v_diff numeric;
  v_proceeds numeric;
  v_journal uuid;
  v_no text;
  v_currency text;
  v_lines jsonb := '[]'::jsonb;
  v_a public.chart_of_accounts%rowtype;
  v_d public.chart_of_accounts%rowtype;
  v_pa public.chart_of_accounts%rowtype;
  v_ga public.chart_of_accounts%rowtype;
  v_la public.chart_of_accounts%rowtype;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
  select * into v_asset from public.fixed_assets where id=p_asset_id for update;
  if not found then raise exception 'Fixed asset not found' using errcode='P0002'; end if;
  if not private.has_permission('accounting.journal.create',v_asset.branch_id)
     or not private.has_permission('accounting.journal.post',v_asset.branch_id) then
    raise exception 'You need journal create and post permissions to dispose fixed assets' using errcode='42501';
  end if;
  if v_asset.status not in ('active','suspended','fully_depreciated') then
    raise exception 'Only an active, suspended or fully depreciated asset can be disposed' using errcode='22023';
  end if;
  if p_disposal_date is null or p_disposal_date < v_asset.in_service_date or p_disposal_date > current_date then
    raise exception 'Disposal date is invalid' using errcode='22023';
  end if;
  if p_proceeds is null or p_proceeds < 0 then
    raise exception 'Disposal proceeds are invalid' using errcode='22023';
  end if;
  v_proceeds := round(p_proceeds,2);

  select coalesce(sum(depreciation_amount),0) into v_accum
  from public.fixed_asset_depreciations where asset_id=p_asset_id;
  v_accum := round(v_accum,2);
  v_book := round(v_asset.acquisition_cost - v_accum,2);
  v_diff := round(v_proceeds - v_book,2);

  select * into v_a from public.chart_of_accounts
  where id=v_asset.asset_account_id and organization_id=v_asset.organization_id;
  select * into v_d from public.chart_of_accounts
  where id=v_asset.accumulated_depreciation_account_id and organization_id=v_asset.organization_id;
  if v_a.id is null or v_d.id is null then
    raise exception 'A fixed asset posting account is no longer available' using errcode='23514';
  end if;

  if v_proceeds > 0 then
    if p_proceeds_account_id is null then
      raise exception 'A proceeds account is required when disposal proceeds are positive' using errcode='22023';
    end if;
    select * into v_pa from public.chart_of_accounts
    where id=p_proceeds_account_id and organization_id=v_asset.organization_id and is_active and allow_posting;
    if not found then raise exception 'Proceeds account is invalid' using errcode='23514'; end if;
    if v_pa.id in (v_a.id, v_d.id) then
      raise exception 'Proceeds account must differ from the asset accounts' using errcode='23514';
    end if;
  end if;

  if v_diff > 0 then
    if p_gain_account_id is null then
      raise exception 'A gain-on-disposal account is required when proceeds exceed book value' using errcode='22023';
    end if;
    select * into v_ga from public.chart_of_accounts
    where id=p_gain_account_id and organization_id=v_asset.organization_id and is_active and allow_posting;
    if not found then raise exception 'Gain-on-disposal account is invalid' using errcode='23514'; end if;
    if v_ga.id in (v_a.id, v_d.id) or (v_pa.id is not null and v_ga.id = v_pa.id) then
      raise exception 'Gain-on-disposal account must differ from the other disposal accounts' using errcode='23514';
    end if;
  end if;

  if v_diff < 0 then
    if p_loss_account_id is null then
      raise exception 'A loss-on-disposal account is required when proceeds are below book value' using errcode='22023';
    end if;
    select * into v_la from public.chart_of_accounts
    where id=p_loss_account_id and organization_id=v_asset.organization_id and is_active and allow_posting;
    if not found then raise exception 'Loss-on-disposal account is invalid' using errcode='23514'; end if;
    if v_la.id in (v_a.id, v_d.id) or (v_pa.id is not null and v_la.id = v_pa.id) then
      raise exception 'Loss-on-disposal account must differ from the other disposal accounts' using errcode='23514';
    end if;
  end if;

  select coalesce(base_currency,'EGP') into v_currency
  from public.organizations where id=v_asset.organization_id;

  if v_accum > 0 then
    v_lines := v_lines || jsonb_build_object(
      'account_id', v_d.id, 'debit', v_accum, 'credit', 0,
      'description', 'Accumulated depreciation reversed · '||v_asset.asset_code,
      'cost_center_id', null, 'currency_code', v_currency, 'exchange_rate', 1);
  end if;
  if v_proceeds > 0 then
    v_lines := v_lines || jsonb_build_object(
      'account_id', v_pa.id, 'debit', v_proceeds, 'credit', 0,
      'description', 'Disposal proceeds · '||v_asset.asset_code,
      'cost_center_id', null, 'currency_code', v_currency, 'exchange_rate', 1);
  end if;
  if v_diff < 0 then
    v_lines := v_lines || jsonb_build_object(
      'account_id', v_la.id, 'debit', -v_diff, 'credit', 0,
      'description', 'Loss on disposal · '||v_asset.asset_code,
      'cost_center_id', v_asset.cost_center_id, 'currency_code', v_currency, 'exchange_rate', 1);
  end if;
  v_lines := v_lines || jsonb_build_object(
    'account_id', v_a.id, 'debit', 0, 'credit', round(v_asset.acquisition_cost,2),
    'description', 'Asset cost removed on disposal · '||v_asset.asset_code,
    'cost_center_id', null, 'currency_code', v_currency, 'exchange_rate', 1);
  if v_diff > 0 then
    v_lines := v_lines || jsonb_build_object(
      'account_id', v_ga.id, 'debit', 0, 'credit', v_diff,
      'description', 'Gain on disposal · '||v_asset.asset_code,
      'cost_center_id', v_asset.cost_center_id, 'currency_code', v_currency, 'exchange_rate', 1);
  end if;

  v_no := 'FADIS-'||to_char(p_disposal_date,'YYYYMM')||'-'||upper(substr(replace(gen_random_uuid()::text,'-',''),1,8));
  v_journal := private.create_journal_draft_impl(
    v_asset.organization_id, v_asset.branch_id, v_no, p_disposal_date,
    'Fixed asset disposal · '||v_asset.asset_code||' · '||coalesce(nullif(trim(v_asset.name_en),''),v_asset.name_ar),
    v_lines);
  perform private.post_journal_impl(v_journal);

  update public.fixed_assets
  set status='disposed', disposal_date=p_disposal_date, disposal_proceeds=v_proceeds,
      disposal_journal_id=v_journal, disposed_by=auth.uid()
  where id=p_asset_id;

  insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,before_data,after_data)
  values(v_asset.organization_id,v_asset.branch_id,auth.uid(),'fixed_asset.disposed','fixed_assets',p_asset_id,
    jsonb_build_object('status',v_asset.status),
    jsonb_build_object('status','disposed','disposal_date',p_disposal_date,'proceeds',v_proceeds,
      'accumulated_depreciation',v_accum,'book_value',v_book,'gain_loss',v_diff,'journal_id',v_journal));
  return v_journal;
end;
$$;

create or replace function public.dispose_fixed_asset(
  p_asset_id uuid, p_disposal_date date, p_proceeds numeric,
  p_proceeds_account_id uuid, p_gain_account_id uuid, p_loss_account_id uuid
)
returns uuid language sql security invoker set search_path=public,private,pg_temp
as $$ select private.dispose_fixed_asset_impl(p_asset_id,p_disposal_date,p_proceeds,p_proceeds_account_id,p_gain_account_id,p_loss_account_id); $$;

revoke all on function private.dispose_fixed_asset_impl(uuid,date,numeric,uuid,uuid,uuid) from public, anon;
grant execute on function private.dispose_fixed_asset_impl(uuid,date,numeric,uuid,uuid,uuid) to authenticated;
revoke all on function public.dispose_fixed_asset(uuid,date,numeric,uuid,uuid,uuid) from public, anon;
grant execute on function public.dispose_fixed_asset(uuid,date,numeric,uuid,uuid,uuid) to authenticated;

comment on column public.fixed_assets.disposal_date is 'Date the asset was disposed (sale, scrap or write-off).';
comment on column public.fixed_assets.disposal_proceeds is 'Cash proceeds received on disposal in base currency (0 when scrapped).';
comment on column public.fixed_assets.disposal_journal_id is 'Posted journal that reversed accumulated depreciation, removed cost and booked gain/loss.';
