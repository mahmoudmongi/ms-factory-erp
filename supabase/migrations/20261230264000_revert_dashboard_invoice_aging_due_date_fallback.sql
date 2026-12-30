-- Revert the document-date fallback for dashboard due alerts.
--
-- Imported invoices have no due_date and 281,665.00 of receipts plus 450,517.00
-- of payments are not allocated to invoices. Falling back to document_date
-- therefore reported 837,785.52 overdue against only 79,759.00 receivables.
-- That is worse than showing no alert: the card must never exceed the party
-- balance. Keep due alerts on explicit due dates until the imported invoices
-- carry terms and the unallocated vouchers are linked. The invoice-aging
-- report keeps its own document-date fallback for analysis.

create or replace function public.dashboard_invoice_aging(
  p_branch_id uuid,
  p_as_of_date date
)
returns table(
  receivables numeric,
  payables numeric,
  overdue numeric,
  due_soon numeric,
  overdue_count bigint,
  due_soon_count bigint,
  overdue_sales numeric,
  overdue_sales_count bigint,
  overdue_purchases numeric,
  overdue_purchases_count bigint,
  aging_totals numeric[]
)
language sql
stable
set search_path to ''
as $function$
  with invoices as materialized (
    select i.document_type, i.due_date, i.remaining,
      i.remaining * coalesce(nullif(i.exchange_rate, 0), 1) as amount
    from public.dashboard_invoice_outstanding(p_branch_id, p_as_of_date) i
  )
  select
    coalesce(sum(amount) filter (where document_type = 'sales_invoice'), 0),
    coalesce(sum(amount) filter (where document_type <> 'sales_invoice'), 0),
    coalesce(sum(amount) filter (where remaining > 0.005 and due_date < p_as_of_date), 0),
    coalesce(sum(amount) filter (where remaining > 0.005 and due_date between p_as_of_date and p_as_of_date + 7), 0),
    count(*) filter (where remaining > 0.005 and due_date < p_as_of_date),
    count(*) filter (where remaining > 0.005 and due_date between p_as_of_date and p_as_of_date + 7),
    coalesce(sum(amount) filter (where document_type = 'sales_invoice' and remaining > 0.005 and due_date < p_as_of_date), 0),
    count(*) filter (where document_type = 'sales_invoice' and remaining > 0.005 and due_date < p_as_of_date),
    coalesce(sum(amount) filter (where document_type = 'purchase_invoice' and remaining > 0.005 and due_date < p_as_of_date), 0),
    count(*) filter (where document_type = 'purchase_invoice' and remaining > 0.005 and due_date < p_as_of_date),
    array[
      coalesce(sum(amount) filter (where document_type = 'sales_invoice' and remaining > 0.005 and due_date >= p_as_of_date), 0),
      coalesce(sum(amount) filter (where document_type = 'sales_invoice' and remaining > 0.005 and p_as_of_date - due_date between 1 and 30), 0),
      coalesce(sum(amount) filter (where document_type = 'sales_invoice' and remaining > 0.005 and p_as_of_date - due_date between 31 and 60), 0),
      coalesce(sum(amount) filter (where document_type = 'sales_invoice' and remaining > 0.005 and p_as_of_date - due_date between 61 and 90), 0),
      coalesce(sum(amount) filter (where document_type = 'sales_invoice' and remaining > 0.005 and p_as_of_date - due_date > 90), 0)
    ]
  from invoices;
$function$;
