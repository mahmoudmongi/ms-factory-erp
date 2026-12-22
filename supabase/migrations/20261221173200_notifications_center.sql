-- In-app notification center: per-user, branch-scoped messages with realtime
-- delivery, read state, admin broadcast, and automatic low-stock /
-- production-deviation / approval-request alerts.

create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  branch_id uuid not null references public.branches(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  kind text not null default 'system' check (kind in ('system','approval','inventory','production','sales','purchases','accounting','hr','message')),
  severity text not null default 'info' check (severity in ('info','success','warning','critical')),
  title_ar text not null check (length(trim(title_ar)) between 1 and 200),
  title_en text not null check (length(trim(title_en)) between 1 and 200),
  body_ar text check (body_ar is null or length(body_ar) <= 2000),
  body_en text check (body_en is null or length(body_en) <= 2000),
  link_page text check (link_page is null or link_page ~ '^[a-z_]+$'),
  entity_type text,
  entity_id uuid,
  dedupe_key text,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  read_at timestamptz,
  unique (user_id, dedupe_key)
);

create index if not exists notifications_user_unread_idx
  on public.notifications(user_id, read_at, created_at desc);
create index if not exists notifications_branch_created_idx
  on public.notifications(branch_id, created_at desc);

alter table public.notifications enable row level security;
revoke all on public.notifications from anon, authenticated;
grant select on public.notifications to authenticated;

create policy notifications_select_own on public.notifications
  for select to authenticated
  using (user_id = auth.uid());

do $publication$
begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    create publication supabase_realtime;
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'notifications'
  ) then
    alter publication supabase_realtime add table public.notifications;
  end if;
end
$publication$;

create or replace function private.notify_users(
  p_user_ids uuid[],
  p_organization_id uuid,
  p_branch_id uuid,
  p_kind text,
  p_severity text,
  p_title_ar text,
  p_title_en text,
  p_body_ar text,
  p_body_en text,
  p_link_page text,
  p_entity_type text,
  p_entity_id uuid,
  p_dedupe_key text,
  p_created_by uuid
) returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_count integer;
begin
  insert into public.notifications(
    organization_id, branch_id, user_id, kind, severity,
    title_ar, title_en, body_ar, body_en, link_page,
    entity_type, entity_id, dedupe_key, created_by
  )
  select
    p_organization_id, p_branch_id, recipient_id, p_kind, p_severity,
    p_title_ar, p_title_en, p_body_ar, p_body_en, p_link_page,
    p_entity_type, p_entity_id, p_dedupe_key, p_created_by
  from unnest(p_user_ids) as recipient_id
  where exists (
    select 1 from public.profiles pr
    where pr.id = recipient_id and pr.is_active
  )
  on conflict (user_id, dedupe_key) do nothing;

  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function private.notify_users(uuid[], uuid, uuid, text, text, text, text, text, text, text, text, uuid, text, uuid) from public, anon, authenticated;

create or replace function private.notify_branch_users(
  p_organization_id uuid,
  p_branch_id uuid,
  p_kind text,
  p_severity text,
  p_title_ar text,
  p_title_en text,
  p_body_ar text,
  p_body_en text,
  p_link_page text,
  p_entity_type text,
  p_entity_id uuid,
  p_dedupe_key text,
  p_permission_codes text[],
  p_created_by uuid
) returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_users uuid[];
begin
  select array_agg(distinct uba.user_id)
  into v_users
  from public.user_branch_access uba
  join public.profiles pr on pr.id = uba.user_id and pr.is_active
  where uba.branch_id = p_branch_id
    and (
      p_permission_codes is null
      or exists (
        select 1
        from public.user_roles ur
        join public.roles r on r.id = ur.role_id
        where ur.user_id = uba.user_id and r.code in ('admin', 'super_admin')
      )
      or exists (
        select 1
        from public.user_roles ur
        join public.role_permissions rp on rp.role_id = ur.role_id
        join public.permissions pe on pe.id = rp.permission_id
        where ur.user_id = uba.user_id and pe.code = any(p_permission_codes)
      )
    );

  if v_users is null then
    return 0;
  end if;

  return private.notify_users(
    v_users, p_organization_id, p_branch_id, p_kind, p_severity,
    p_title_ar, p_title_en, p_body_ar, p_body_en, p_link_page,
    p_entity_type, p_entity_id, p_dedupe_key, p_created_by
  );
end;
$$;

revoke all on function private.notify_branch_users(uuid, uuid, text, text, text, text, text, text, text, text, uuid, text, text[], uuid) from public, anon, authenticated;

create or replace function public.notifications_mark_read(p_notification_id uuid)
returns void
language sql
security definer
set search_path = public, pg_temp
as $$
  update public.notifications
  set read_at = coalesce(read_at, now())
  where id = p_notification_id and user_id = auth.uid();
$$;

create or replace function public.notifications_mark_all_read(p_branch_id uuid)
returns integer
language sql
security definer
set search_path = public, pg_temp
as $$
  with updated as (
    update public.notifications
    set read_at = now()
    where user_id = auth.uid() and branch_id = p_branch_id and read_at is null
    returning 1
  )
  select count(*)::integer from updated;
$$;

create or replace function public.notifications_delete(p_notification_id uuid)
returns void
language sql
security definer
set search_path = public, pg_temp
as $$
  delete from public.notifications
  where id = p_notification_id and user_id = auth.uid();
$$;

create or replace function public.notifications_send(
  p_organization_id uuid,
  p_branch_id uuid,
  p_title_ar text,
  p_title_en text,
  p_body_ar text,
  p_body_en text,
  p_link_page text,
  p_user_id uuid default null
) returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_users uuid[];
begin
  if not (
    private.has_permission('users.manage', p_branch_id)
    or private.has_permission('settings.manage', p_branch_id)
  ) then
    raise exception 'Not allowed to send notifications' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.branches b
    where b.id = p_branch_id and b.organization_id = p_organization_id
  ) then
    raise exception 'Branch does not belong to the organization' using errcode = '22023';
  end if;
  if p_user_id is not null then
    if not exists (
      select 1 from public.user_branch_access
      where user_id = p_user_id and branch_id = p_branch_id
    ) then
      raise exception 'Recipient has no access to this branch' using errcode = '22023';
    end if;
    v_users := array[p_user_id];
  else
    select array_agg(distinct uba.user_id)
    into v_users
    from public.user_branch_access uba
    join public.profiles pr on pr.id = uba.user_id and pr.is_active
    where uba.branch_id = p_branch_id;
  end if;

  if v_users is null then
    return 0;
  end if;

  return private.notify_users(
    v_users, p_organization_id, p_branch_id, 'message', 'info',
    p_title_ar, p_title_en, p_body_ar, p_body_en,
    nullif(trim(coalesce(p_link_page, '')), ''),
    null, null, null, auth.uid()
  );
end;
$$;

revoke all on function public.notifications_mark_read(uuid) from public, anon;
revoke all on function public.notifications_mark_all_read(uuid) from public, anon;
revoke all on function public.notifications_delete(uuid) from public, anon;
revoke all on function public.notifications_send(uuid, uuid, text, text, text, text, text, uuid) from public, anon;
grant execute on function public.notifications_mark_read(uuid) to authenticated;
grant execute on function public.notifications_mark_all_read(uuid) to authenticated;
grant execute on function public.notifications_delete(uuid) to authenticated;
grant execute on function public.notifications_send(uuid, uuid, text, text, text, text, text, uuid) to authenticated;

create or replace function private.notify_low_stock()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_product record;
  v_delta numeric;
  v_balance numeric;
  v_previous numeric;
begin
  select p.organization_id, w.branch_id, p.reorder_level, p.name_ar, p.name_en
  into v_product
  from public.products p
  join public.warehouses w on w.id = new.warehouse_id
  where p.id = new.product_id;

  if v_product is null or coalesce(v_product.reorder_level, 0) <= 0 then
    return new;
  end if;

  v_delta := coalesce(new.quantity_in, 0) - coalesce(new.quantity_out, 0);
  if v_delta >= 0 then
    return new;
  end if;

  select coalesce(sum(coalesce(quantity_in, 0) - coalesce(quantity_out, 0)), 0)
  into v_balance
  from public.stock_movements
  where product_id = new.product_id and warehouse_id = new.warehouse_id;

  v_previous := v_balance - v_delta;
  if v_balance <= v_product.reorder_level and v_previous > v_product.reorder_level then
    perform private.notify_branch_users(
      v_product.organization_id, v_product.branch_id, 'inventory', 'warning',
      'مخزون منخفض: ' || v_product.name_ar,
      'Low stock: ' || coalesce(nullif(v_product.name_en, ''), v_product.name_ar),
      'الرصيد الحالي ' || v_balance || ' أقل من أو يساوي حد إعادة الطلب ' || v_product.reorder_level || '.',
      'Current balance ' || v_balance || ' is at or below the reorder level ' || v_product.reorder_level || '.',
      'warehouses', 'product', new.product_id,
      'low-stock:' || new.product_id || ':' || new.warehouse_id,
      array['inventory.view', 'warehouses.manage', 'products.manage'],
      null
    );
  end if;
  return new;
end;
$$;

create or replace function private.notify_production_deviation()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_order record;
begin
  if coalesce(new.rejected_quantity, 0) <= 0 then
    return new;
  end if;
  select o.organization_id, o.branch_id, o.order_number, p.name_ar, p.name_en
  into v_order
  from public.production_orders o
  join public.products p on p.id = new.product_id
  where o.id = new.production_order_id;

  if v_order is null then
    return new;
  end if;

  perform private.notify_branch_users(
    v_order.organization_id, v_order.branch_id, 'production', 'warning',
    'هالك في أمر التصنيع ' || v_order.order_number,
    'Rejected output on production order ' || v_order.order_number,
    'تم تسجيل كمية مرفوضة ' || new.rejected_quantity || ' من ' || new.received_quantity || ' للصنف ' || v_order.name_ar || '.',
    new.rejected_quantity || ' of ' || new.received_quantity || ' received units were rejected for ' || coalesce(nullif(v_order.name_en, ''), v_order.name_ar) || '.',
    'manufacturing', 'production_order', new.production_order_id,
    'production-rejected:' || new.id,
    array['production.manage', 'quality.inspect', 'quality.approve', 'dashboard.view'],
    null
  );
  return new;
end;
$$;

create or replace function private.notify_subcontract_deviation()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_job record;
begin
  if coalesce(new.rejected_quantity, 0) <= 0 then
    return new;
  end if;
  select j.organization_id, j.branch_id, j.job_number, p.name_ar, p.name_en
  into v_job
  from public.subcontract_jobs j
  join public.products p on p.id = new.product_id
  where j.id = new.subcontract_job_id;

  if v_job is null then
    return new;
  end if;

  perform private.notify_branch_users(
    v_job.organization_id, v_job.branch_id, 'production', 'warning',
    'هالك في أمر التصنيع لدى الغير ' || v_job.job_number,
    'Rejected output on subcontract job ' || v_job.job_number,
    'تم تسجيل كمية مرفوضة ' || new.rejected_quantity || ' من ' || new.received_quantity || ' للصنف ' || v_job.name_ar || '.',
    new.rejected_quantity || ' of ' || new.received_quantity || ' received units were rejected for ' || coalesce(nullif(v_job.name_en, ''), v_job.name_ar) || '.',
    'manufacturing', 'subcontract_job', new.subcontract_job_id,
    'subcontract-rejected:' || new.id,
    array['subcontracting.manage', 'quality.inspect', 'quality.approve', 'dashboard.view'],
    null
  );
  return new;
end;
$$;

create or replace function private.notify_approval_request()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if new.status <> 'pending' then
    return new;
  end if;
  perform private.notify_branch_users(
    new.organization_id, new.branch_id, 'approval', 'info',
    'طلب اعتماد جديد',
    'New approval request',
    'هناك طلب اعتماد جديد على ' || new.entity_type || ' بانتظار المراجعة.',
    'A new approval request for ' || new.entity_type || ' is waiting for review.',
    'dashboard', 'approval_request', new.id,
    'approval-request:' || new.id,
    array['sales.approve', 'purchases.approve', 'accounting.journal.post', 'settings.manage'],
    null
  );
  return new;
end;
$$;

revoke all on function private.notify_low_stock() from public, anon, authenticated;
revoke all on function private.notify_production_deviation() from public, anon, authenticated;
revoke all on function private.notify_subcontract_deviation() from public, anon, authenticated;
revoke all on function private.notify_approval_request() from public, anon, authenticated;

drop trigger if exists notify_low_stock_after_insert on public.stock_movements;
create trigger notify_low_stock_after_insert
  after insert on public.stock_movements
  for each row execute function private.notify_low_stock();

drop trigger if exists notify_production_deviation_after_insert on public.production_receipts;
create trigger notify_production_deviation_after_insert
  after insert on public.production_receipts
  for each row execute function private.notify_production_deviation();

drop trigger if exists notify_subcontract_deviation_after_insert on public.subcontract_job_receipts;
create trigger notify_subcontract_deviation_after_insert
  after insert on public.subcontract_job_receipts
  for each row execute function private.notify_subcontract_deviation();

drop trigger if exists notify_approval_request_after_insert on public.approval_requests;
create trigger notify_approval_request_after_insert
  after insert on public.approval_requests
  for each row execute function private.notify_approval_request();
