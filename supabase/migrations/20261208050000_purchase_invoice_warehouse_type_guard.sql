-- Enforce warehouse routing for supplier inventory by the product's ERP kind.
-- RAW receives raw_material; PUR receives purchased_good; FG receives finished_good.
-- The guard is applied both when a draft warehouse is changed and immediately before
-- a purchase_invoice stock movement is written, so RPC callers cannot bypass the UI.

create or replace function private.enforce_purchase_invoice_warehouse_type()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_invoice_id uuid;
  v_warehouse_id uuid;
  v_document_type text;
  v_warehouse_type text;
  v_purchase_order_id uuid;
begin
  if tg_table_name = 'purchase_invoices' then
    if tg_op = 'UPDATE' and new.warehouse_id is not distinct from old.warehouse_id then
      return new;
    end if;
    v_invoice_id := new.document_id;
    v_warehouse_id := new.warehouse_id;
  elsif tg_table_name = 'stock_movements' then
    if new.movement_type <> 'purchase_invoice' or new.source_document_id is null then
      return new;
    end if;
    v_invoice_id := new.source_document_id;
    v_warehouse_id := new.warehouse_id;
  else
    return new;
  end if;

  select d.document_type, pi.purchase_order_id
    into v_document_type, v_purchase_order_id
  from public.documents d
  join public.purchase_invoices pi on pi.document_id = d.id
  where d.id = v_invoice_id;

  if v_document_type is distinct from 'purchase_invoice' or v_warehouse_id is null then
    return new;
  end if;

  select w.warehouse_type into v_warehouse_type
  from public.warehouses w
  where w.id = v_warehouse_id and w.is_active;

  if not found then
    raise exception 'Purchase invoice requires an active warehouse'
      using errcode = '23514';
  end if;

  if exists (
    select 1
    from public.document_lines dl
    join public.products p on p.id = dl.product_id
    where dl.document_id = v_invoice_id
      and case p.product_kind
        when 'raw_material' then 'raw_materials'
        when 'purchased_good' then 'purchased_goods'
        when 'finished_good' then 'finished_goods'
        else 'unsupported'
      end is distinct from v_warehouse_type
  ) then
    raise exception 'Purchase invoice warehouse type does not match its product kinds; use RAW for raw materials, PUR for purchased goods, and FG for finished goods. Split mixed invoices before posting.'
      using errcode = '23514';
  end if;

  return new;
end;
$function$;

drop trigger if exists purchase_invoice_warehouse_type_guard on public.purchase_invoices;
create trigger purchase_invoice_warehouse_type_guard
before update of warehouse_id on public.purchase_invoices
for each row execute function private.enforce_purchase_invoice_warehouse_type();

drop trigger if exists purchase_stock_movement_warehouse_type_guard on public.stock_movements;
create trigger purchase_stock_movement_warehouse_type_guard
before insert on public.stock_movements
for each row execute function private.enforce_purchase_invoice_warehouse_type();

revoke all on function private.enforce_purchase_invoice_warehouse_type() from public, anon, authenticated;
