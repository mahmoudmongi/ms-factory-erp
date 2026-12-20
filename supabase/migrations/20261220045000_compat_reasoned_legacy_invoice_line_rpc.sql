-- Temporary backward-compatible bridge for the currently deployed Production
-- frontend. Older clients still call update_draft_invoice_line without a reason.
-- Route that call through the audited reasoned RPC with an explicit compatibility
-- reason until the new frontend is deployed to the Production Worker.
begin;

create or replace function public.update_draft_invoice_line(
  p_invoice_id uuid,
  p_line_id uuid,
  p_product_id uuid,
  p_variant_id uuid,
  p_quantity numeric,
  p_unit_price numeric,
  p_discount_amount numeric,
  p_unit_code text,
  p_conversion_to_base numeric,
  p_received_quantity numeric,
  p_accepted_quantity numeric,
  p_rejected_quantity numeric
)
returns void
language plpgsql
set search_path to ''
as $function$
begin
  perform public.update_draft_invoice_line_with_reason(
    p_invoice_id,
    p_line_id,
    p_product_id,
    p_variant_id,
    p_quantity,
    p_unit_price,
    p_discount_amount,
    p_unit_code,
    p_conversion_to_base,
    p_received_quantity,
    p_accepted_quantity,
    p_rejected_quantity,
    'Legacy compatibility: client did not provide an edit reason'
  );
end;
$function$;

revoke all on function public.update_draft_invoice_line(uuid,uuid,uuid,uuid,numeric,numeric,numeric,text,numeric,numeric,numeric,numeric)
  from public, anon, service_role;
grant execute on function public.update_draft_invoice_line(uuid,uuid,uuid,uuid,numeric,numeric,numeric,text,numeric,numeric,numeric,numeric)
  to authenticated;

commit;
