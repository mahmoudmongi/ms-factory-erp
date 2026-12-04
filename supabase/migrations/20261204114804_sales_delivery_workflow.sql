-- Sales order approval and controlled customer delivery posting.
alter table public.documents
  add column if not exists approved_at timestamptz,
  add column if not exists approved_by uuid references public.profiles(id);

create table if not exists public.sales_deliveries (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  branch_id uuid not null references public.branches(id),
  sales_order_id uuid not null references public.documents(id),
  warehouse_id uuid not null references public.warehouses(id),
  delivery_number text not null,
  delivery_date date not null,
  status text not null default 'draft' check (status in ('draft','posted')),
  notes text,
  created_by uuid references public.profiles(id),
  posted_at timestamptz,
  created_at timestamptz not null default now(),
  unique (branch_id, delivery_number)
);

create table if not exists public.sales_delivery_lines (
  id uuid primary key default gen_random_uuid(),
  delivery_id uuid not null references public.sales_deliveries(id) on delete cascade,
  sales_order_line_id uuid not null references public.document_lines(id),
  quantity numeric not null check (quantity > 0),
  created_at timestamptz not null default now()
);

create index if not exists sales_deliveries_order_idx on public.sales_deliveries(sales_order_id, status);
create index if not exists sales_delivery_lines_order_line_idx on public.sales_delivery_lines(sales_order_line_id);

alter table public.sales_deliveries enable row level security;
alter table public.sales_delivery_lines enable row level security;

drop policy if exists sales_deliveries_select on public.sales_deliveries;
create policy sales_deliveries_select on public.sales_deliveries
for select to authenticated
using (
  private.has_permission('sales.view', branch_id)
  or private.has_permission('sales.create', branch_id)
  or private.has_permission('sales.post', branch_id)
);

drop policy if exists sales_delivery_lines_select on public.sales_delivery_lines;
create policy sales_delivery_lines_select on public.sales_delivery_lines
for select to authenticated
using (exists (
  select 1 from public.sales_deliveries d
  where d.id = delivery_id
    and (
      private.has_permission('sales.view', d.branch_id)
      or private.has_permission('sales.create', d.branch_id)
      or private.has_permission('sales.post', d.branch_id)
    )
));

revoke insert, update, delete on public.sales_deliveries from anon, authenticated;
revoke insert, update, delete on public.sales_delivery_lines from anon, authenticated;
grant select on public.sales_deliveries, public.sales_delivery_lines to authenticated;

create or replace function private.approve_sales_order_impl(p_document_id uuid)
returns void
language plpgsql
security definer
set search_path = public, private, pg_temp
as $$
declare v_document public.documents%rowtype;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
  select * into v_document from public.documents where id=p_document_id for update;
  if not found or v_document.document_type <> 'sales_order' then
    raise exception 'Sales order not found' using errcode='P0002';
  end if;
  if not private.has_permission('sales.approve',v_document.branch_id) then
    raise exception 'You do not have permission to approve sales orders' using errcode='42501';
  end if;
  if v_document.status <> 'draft' then
    raise exception 'Only draft sales orders can be approved' using errcode='22023';
  end if;
  if not exists(select 1 from public.document_lines l where l.document_id=p_document_id) then
    raise exception 'Sales order has no lines' using errcode='22023';
  end if;
  update public.documents set status='approved', approved_at=now(), approved_by=auth.uid()
  where id=p_document_id;
  insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,before_data,after_data)
  values(v_document.organization_id,v_document.branch_id,auth.uid(),'sales_order.approved','documents',
    p_document_id,jsonb_build_object('status',v_document.status),jsonb_build_object('status','approved'));
end;
$$;

create or replace function public.approve_sales_order(p_document_id uuid)
returns void
language plpgsql
set search_path = public, private, pg_temp
as $$
begin
  perform private.approve_sales_order_impl(p_document_id);
end;
$$;

create or replace function private.create_sales_delivery_draft_impl(
  p_sales_order_id uuid,
  p_warehouse_id uuid,
  p_delivery_number text,
  p_delivery_date date,
  p_lines jsonb,
  p_notes text default null
)
returns uuid
language plpgsql
security definer
set search_path = public, private, pg_temp
as $$
declare
  v_order public.documents%rowtype;
  v_delivery_id uuid;
  v_line jsonb;
  v_order_line public.document_lines%rowtype;
  v_requested numeric;
  v_already_delivered numeric;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
  select * into v_order from public.documents where id=p_sales_order_id for update;
  if not found or v_order.document_type <> 'sales_order' then
    raise exception 'Sales order not found' using errcode='P0002';
  end if;
  if not private.has_permission('sales.create',v_order.branch_id) then
    raise exception 'You do not have permission to create deliveries' using errcode='42501';
  end if;
  if v_order.status not in ('approved','partially_delivered') then
    raise exception 'Sales order must be approved and not fully delivered' using errcode='22023';
  end if;
  if nullif(trim(p_delivery_number),'') is null then
    raise exception 'Delivery number is required' using errcode='22023';
  end if;
  if not exists (
    select 1 from public.warehouses w
    where w.id=p_warehouse_id and w.branch_id=v_order.branch_id and w.is_active
  ) then raise exception 'Warehouse is invalid or inactive' using errcode='22023'; end if;
  if jsonb_typeof(coalesce(p_lines,'[]'::jsonb)) <> 'array'
     or jsonb_array_length(coalesce(p_lines,'[]'::jsonb))=0 then
    raise exception 'At least one delivery line is required' using errcode='22023';
  end if;

  insert into public.sales_deliveries(
    organization_id,branch_id,sales_order_id,warehouse_id,delivery_number,delivery_date,status,notes,created_by
  ) values (
    v_order.organization_id,v_order.branch_id,v_order.id,p_warehouse_id,
    upper(trim(p_delivery_number)),p_delivery_date,'draft',nullif(trim(p_notes),''),auth.uid()
  ) returning id into v_delivery_id;

  for v_line in select value from jsonb_array_elements(p_lines)
  loop
    if nullif(v_line->>'sales_order_line_id','') is null then
      raise exception 'Sales order line is required' using errcode='22023';
    end if;
    v_requested := coalesce((v_line->>'quantity')::numeric,0);
    if v_requested <= 0 then raise exception 'Delivery quantity must be positive' using errcode='22023'; end if;

    select * into v_order_line from public.document_lines
    where id=(v_line->>'sales_order_line_id')::uuid and document_id=v_order.id;
    if not found then raise exception 'Delivery line does not belong to this sales order' using errcode='22023'; end if;

    select coalesce(sum(dl.quantity),0) into v_already_delivered
    from public.sales_delivery_lines dl
    join public.sales_deliveries d on d.id=dl.delivery_id
    where dl.sales_order_line_id=v_order_line.id and d.status in ('draft','posted');
    if v_already_delivered + v_requested > v_order_line.quantity then
      raise exception 'Delivery quantity exceeds the remaining ordered quantity for line %',v_order_line.id using errcode='23514';
    end if;

    insert into public.sales_delivery_lines(delivery_id,sales_order_line_id,quantity)
    values(v_delivery_id,v_order_line.id,v_requested);
  end loop;
  return v_delivery_id;
end;
$$;

create or replace function public.create_sales_delivery_draft(
  p_sales_order_id uuid,
  p_warehouse_id uuid,
  p_delivery_number text,
  p_delivery_date date,
  p_lines jsonb,
  p_notes text default null
)
returns uuid
language sql
set search_path = public, private, pg_temp
as $$
  select private.create_sales_delivery_draft_impl(
    p_sales_order_id,p_warehouse_id,p_delivery_number,p_delivery_date,p_lines,p_notes
  );
$$;

create or replace function private.apply_sales_delivery_posting()
returns trigger
language plpgsql
security definer
set search_path = public, private, pg_temp
as $$
declare
  v_line record;
  v_order public.documents%rowtype;
  v_order_line public.document_lines%rowtype;
  v_available numeric;
  v_unit_cost numeric;
  v_requested numeric;
  v_delivered numeric;
  v_total_ordered numeric;
  v_total_delivered numeric;
  v_lock_key text;
begin
  if old.status <> 'draft' or new.status <> 'posted' then
    raise exception 'Invalid sales delivery status transition' using errcode='22023';
  end if;
  if auth.uid() is null
     or not private.has_permission('sales.post',new.branch_id)
     or not private.has_permission('inventory.move',new.branch_id) then
    raise exception 'You do not have permission to post customer deliveries' using errcode='42501';
  end if;

  select * into v_order from public.documents
  where id=new.sales_order_id and document_type='sales_order'
  for update;
  if not found or v_order.status not in ('approved','partially_delivered') then
    raise exception 'Sales order is not open for delivery' using errcode='22023';
  end if;

  if not exists(select 1 from public.sales_delivery_lines where delivery_id=new.id) then
    raise exception 'Delivery has no lines' using errcode='22023';
  end if;

  for v_line in
    select dl.id,dl.quantity,ol.id as order_line_id,ol.product_id,ol.variant_id,ol.quantity as ordered_quantity,
           p.base_unit
    from public.sales_delivery_lines dl
    join public.document_lines ol on ol.id=dl.sales_order_line_id
    join public.products p on p.id=ol.product_id
    where dl.delivery_id=new.id
    order by ol.product_id,coalesce(ol.variant_id,'00000000-0000-0000-0000-000000000000'::uuid),dl.id
  loop
    if v_line.quantity <= 0 then raise exception 'Delivery quantity must be positive' using errcode='22023'; end if;
    if not exists(select 1 from public.products p where p.id=v_line.product_id
      and p.organization_id=new.organization_id and p.is_active) then
      raise exception 'Delivery contains an invalid or inactive product' using errcode='22023';
    end if;

    v_lock_key := new.warehouse_id::text || ':' || v_line.product_id::text || ':' || coalesce(v_line.variant_id::text,'');
    perform pg_advisory_xact_lock(hashtextextended(v_lock_key,0));

    select coalesce(sum(m.quantity_in-m.quantity_out),0) into v_available
    from public.stock_movements m
    where m.warehouse_id=new.warehouse_id and m.product_id=v_line.product_id
      and m.variant_id is not distinct from v_line.variant_id;
    if v_available < v_line.quantity then
      raise exception 'Insufficient stock for product %: available %, requested %',
        v_line.product_id,v_available,v_line.quantity using errcode='23514';
    end if;

    select case when coalesce(sum(m.quantity_in-m.quantity_out),0)>0
      then greatest(0,sum(m.quantity_in*m.unit_cost-m.quantity_out*m.unit_cost)
        /sum(m.quantity_in-m.quantity_out)) else 0 end
      into v_unit_cost
    from public.stock_movements m
    where m.warehouse_id=new.warehouse_id and m.product_id=v_line.product_id
      and m.variant_id is not distinct from v_line.variant_id;

    select coalesce(sum(dl.quantity),0) into v_delivered
    from public.sales_delivery_lines dl
    join public.sales_deliveries d on d.id=dl.delivery_id
    where dl.sales_order_line_id=v_line.order_line_id and d.status in ('draft','posted');
    if v_delivered > v_line.ordered_quantity then
      raise exception 'Total delivered quantity exceeds ordered quantity' using errcode='23514';
    end if;

    insert into public.stock_movements(
      organization_id,branch_id,warehouse_id,product_id,variant_id,movement_date,movement_type,
      quantity_in,quantity_out,unit_cost,source_document_id,created_by,entered_quantity,unit_code,conversion_to_base
    ) values (
      new.organization_id,new.branch_id,new.warehouse_id,v_line.product_id,v_line.variant_id,
      new.delivery_date::timestamptz,'sales_delivery',0,v_line.quantity,v_unit_cost,
      new.sales_order_id,auth.uid(),v_line.quantity,v_line.base_unit,1
    );
  end loop;

  select coalesce(sum(ol.quantity),0) into v_total_ordered
  from public.document_lines ol where ol.document_id=new.sales_order_id;
  select coalesce(sum(dl.quantity),0) into v_total_delivered
  from public.sales_delivery_lines dl
  join public.sales_deliveries d on d.id=dl.delivery_id
  where d.sales_order_id=new.sales_order_id and d.status in ('draft','posted');

  update public.documents
  set status=case when v_total_delivered >= v_total_ordered then 'delivered' else 'partially_delivered' end
  where id=new.sales_order_id;

  insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,before_data,after_data)
  values(new.organization_id,new.branch_id,auth.uid(),'sales_delivery.posted','sales_deliveries',new.id,
    jsonb_build_object('status','draft'),jsonb_build_object('status','posted','sales_order_id',new.sales_order_id));
  return new;
end;
$$;

drop trigger if exists apply_sales_delivery_posting on public.sales_deliveries;
create trigger apply_sales_delivery_posting
after update of status on public.sales_deliveries
for each row when (old.status is distinct from new.status)
execute function private.apply_sales_delivery_posting();

create or replace function private.post_sales_delivery_impl(p_delivery_id uuid)
returns void
language plpgsql
security definer
set search_path = public, private, pg_temp
as $$
declare v_branch_id uuid;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
  select branch_id into v_branch_id from public.sales_deliveries
  where id=p_delivery_id and status='draft' for update;
  if not found then raise exception 'Delivery not found or already posted' using errcode='P0002'; end if;
  if not private.has_permission('sales.post',v_branch_id)
     or not private.has_permission('inventory.move',v_branch_id) then
    raise exception 'You do not have permission to post customer deliveries' using errcode='42501';
  end if;
  update public.sales_deliveries set status='posted',posted_at=now() where id=p_delivery_id;
end;
$$;

create or replace function public.post_sales_delivery(p_delivery_id uuid)
returns void
language sql
set search_path = public, private, pg_temp
as $$
  select private.post_sales_delivery_impl(p_delivery_id);
$$;

revoke all on function private.approve_sales_order_impl(uuid) from public, anon;
revoke all on function private.create_sales_delivery_draft_impl(uuid,uuid,text,date,jsonb,text) from public, anon;
revoke all on function private.post_sales_delivery_impl(uuid) from public, anon;
revoke all on function private.apply_sales_delivery_posting() from public, anon, authenticated;
grant execute on function private.approve_sales_order_impl(uuid) to authenticated;
grant execute on function private.create_sales_delivery_draft_impl(uuid,uuid,text,date,jsonb,text) to authenticated;
grant execute on function private.post_sales_delivery_impl(uuid) to authenticated;

revoke all on function public.approve_sales_order(uuid) from public, anon;
revoke all on function public.create_sales_delivery_draft(uuid,uuid,text,date,jsonb,text) from public, anon;
revoke all on function public.post_sales_delivery(uuid) from public, anon;
grant execute on function public.approve_sales_order(uuid) to authenticated;
grant execute on function public.create_sales_delivery_draft(uuid,uuid,text,date,jsonb,text) to authenticated;
grant execute on function public.post_sales_delivery(uuid) to authenticated;
