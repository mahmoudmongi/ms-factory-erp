-- Order/receipt-derived invoices are created and posted in one PostgreSQL transaction.
-- The private draft builders remain reusable; these public entry points now wrap
-- creation and posting so a failed journal or inventory post rolls back the draft too.

CREATE OR REPLACE FUNCTION public.create_purchase_invoice_draft(
  p_purchase_order_id uuid,
  p_invoice_number text,
  p_invoice_date date,
  p_allocations jsonb
)
RETURNS uuid
LANGUAGE plpgsql
SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
DECLARE
  v_invoice_id uuid;
BEGIN
  v_invoice_id := private.create_purchase_invoice_draft_impl(
    p_purchase_order_id,
    p_invoice_number,
    p_invoice_date,
    p_allocations
  );

  PERFORM private.post_purchase_invoice_impl(v_invoice_id);
  RETURN v_invoice_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.create_sales_invoice_draft(
  p_sales_order_id uuid,
  p_invoice_number text,
  p_invoice_date date,
  p_allocations jsonb
)
RETURNS uuid
LANGUAGE plpgsql
SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
DECLARE
  v_invoice_id uuid;
BEGIN
  v_invoice_id := private.create_sales_invoice_draft_impl(
    p_sales_order_id,
    p_invoice_number,
    p_invoice_date,
    p_allocations
  );

  PERFORM private.post_sales_invoice_impl(v_invoice_id);
  RETURN v_invoice_id;
END;
$function$;
