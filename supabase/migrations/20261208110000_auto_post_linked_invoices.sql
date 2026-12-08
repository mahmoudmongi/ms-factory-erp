-- Keep the existing RPC names for client compatibility, but make linked invoice creation
-- and posting one atomic transaction. Direct one-step invoice RPCs already use the same
-- create + post sequence inside their private implementations.
create or replace function public.create_purchase_invoice_draft(
  p_purchase_order_id uuid,
  p_invoice_number text,
  p_invoice_date date,
  p_allocations jsonb
)
returns uuid
language plpgsql
set search_path to 'public', 'private', 'pg_temp'
as $function$
declare
  v_invoice_id uuid;
begin
  v_invoice_id := private.create_purchase_invoice_draft_impl(
    p_purchase_order_id, p_invoice_number, p_invoice_date, p_allocations
  );
  perform private.post_purchase_invoice_impl(v_invoice_id);
  return v_invoice_id;
end;
$function$;

create or replace function public.create_sales_invoice_draft(
  p_sales_order_id uuid,
  p_invoice_number text,
  p_invoice_date date,
  p_allocations jsonb
)
returns uuid
language plpgsql
set search_path to 'public', 'private', 'pg_temp'
as $function$
declare
  v_invoice_id uuid;
begin
  v_invoice_id := private.create_sales_invoice_draft_impl(
    p_sales_order_id, p_invoice_number, p_invoice_date, p_allocations
  );
  perform private.post_sales_invoice_impl(v_invoice_id);
  return v_invoice_id;
end;
$function$;

comment on function public.create_purchase_invoice_draft(uuid,text,date,jsonb) is
  'Creates and posts a purchase invoice atomically; name retained for backward-compatible RPC callers.';
comment on function public.create_sales_invoice_draft(uuid,text,date,jsonb) is
  'Creates and posts a sales invoice atomically; name retained for backward-compatible RPC callers.';
