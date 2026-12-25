-- Persist invoice header notes from the one-step create forms.
-- The draft is created first, its notes are written while it is still a
-- draft, then the existing posting RPC runs in the same transaction when the
-- caller asked for immediate posting.

create or replace function public.create_sales_invoice_one_step_with_notes(
  p_organization_id uuid,
  p_branch_id uuid,
  p_party_id uuid,
  p_warehouse_id uuid,
  p_invoice_number text,
  p_invoice_date date,
  p_currency_code text,
  p_exchange_rate numeric,
  p_lines jsonb,
  p_auto_stock_effect boolean default true,
  p_header_discount_amount numeric default 0,
  p_notes text default null
) returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_invoice_id uuid;
begin
  v_invoice_id := public.create_sales_invoice_one_step(
    p_organization_id, p_branch_id, p_party_id, p_warehouse_id,
    p_invoice_number, p_invoice_date, p_currency_code, p_exchange_rate,
    p_lines, false, p_header_discount_amount
  );
  update public.documents
     set notes = nullif(trim(p_notes), '')
   where id = v_invoice_id and status = 'draft';
  if coalesce(p_auto_stock_effect, true) then
    perform public.post_sales_invoice(v_invoice_id);
  end if;
  return v_invoice_id;
end;
$function$;

create or replace function public.create_purchase_invoice_one_step_with_notes(
  p_organization_id uuid,
  p_branch_id uuid,
  p_party_id uuid,
  p_warehouse_id uuid,
  p_invoice_number text,
  p_invoice_date date,
  p_currency_code text,
  p_exchange_rate numeric,
  p_lines jsonb,
  p_auto_stock_effect boolean default true,
  p_header_discount_amount numeric default 0,
  p_freight_amount numeric default 0,
  p_freight_lines jsonb default '[]'::jsonb,
  p_notes text default null
) returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_invoice_id uuid;
begin
  v_invoice_id := public.create_purchase_invoice_one_step(
    p_organization_id, p_branch_id, p_party_id, p_warehouse_id,
    p_invoice_number, p_invoice_date, p_currency_code, p_exchange_rate,
    p_lines, false, p_header_discount_amount, p_freight_amount, p_freight_lines
  );
  update public.documents
     set notes = nullif(trim(p_notes), '')
   where id = v_invoice_id and status = 'draft';
  if coalesce(p_auto_stock_effect, true) then
    perform public.post_purchase_invoice(v_invoice_id);
  end if;
  return v_invoice_id;
end;
$function$;

revoke all on function public.create_sales_invoice_one_step_with_notes(uuid,uuid,uuid,uuid,text,date,text,numeric,jsonb,boolean,numeric,text) from public, anon;
revoke all on function public.create_purchase_invoice_one_step_with_notes(uuid,uuid,uuid,uuid,text,date,text,numeric,jsonb,boolean,numeric,numeric,jsonb,text) from public, anon;
grant execute on function public.create_sales_invoice_one_step_with_notes(uuid,uuid,uuid,uuid,text,date,text,numeric,jsonb,boolean,numeric,text) to authenticated, service_role;
grant execute on function public.create_purchase_invoice_one_step_with_notes(uuid,uuid,uuid,uuid,text,date,text,numeric,jsonb,boolean,numeric,numeric,jsonb,text) to authenticated, service_role;
