-- Imported invoices carry no due_date, while the invoice-aging report already
-- falls back to document_date (report_invoice_aging_display). The dashboard's
-- due alerts used due_date directly, so every invoice looked "not yet due"
-- and both overdue cards stayed at zero. Use the same fallback here.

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
    select i.document_type,
           coalesce(i.due_date, i.document_date) as due_date,
           i.remaining,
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
