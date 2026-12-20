-- The voucher picker receives net collectible amounts from the settlement service.
create or replace function public.treasury_invoice_picker_display(
  p_branch_id uuid,p_invoice_ids uuid[] default null,p_open_only boolean default false,
  p_limit integer default null,p_offset integer default 0
)
returns table(invoice_document_id uuid,organization_id uuid,branch_id uuid,document_type text,party_id uuid,
  currency_code text,document_date date,due_date date,invoice_total numeric,paid_amount numeric,
  returned_amount numeric,outstanding_amount numeric,payment_status text,journal_settled_amount numeric,collectible_total numeric)
language sql stable security invoker set search_path = ''
as $$
  select s.invoice_document_id,s.organization_id,s.branch_id,s.document_type,s.party_id,s.currency_code,
    s.document_date,s.due_date,s.invoice_total,s.paid_amount,s.returned_amount,s.outstanding_amount,
    s.payment_status,s.journal_settled_amount,
    greatest(0,coalesce(s.outstanding_amount,0)+coalesce(s.paid_amount,0)-coalesce(s.journal_settled_amount,0))
  from public.invoice_settlement_for_branch(p_branch_id,p_invoice_ids=>p_invoice_ids,p_open_only=>p_open_only,
    p_limit=>p_limit,p_offset=>p_offset) s;
$$;
