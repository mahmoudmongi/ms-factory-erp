-- Align Test with Production's guard against editing cash vouchers tied to
-- production/subcontract cost orders. Function-only change; no cash documents
-- or journal entries are modified.
begin;

CREATE OR REPLACE FUNCTION public.edit_posted_cash_document(p_cash_document_id uuid, p_party_id uuid, p_cash_box_id uuid, p_bank_account_id uuid, p_document_date date, p_amount numeric, p_reference_number text, p_notes text, p_reason text)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_linked boolean;
begin
  select (production_order_id is not null or subcontract_job_id is not null) into v_linked
  from public.cash_documents where id = p_cash_document_id;
  if coalesce(v_linked, false) then
    raise exception 'Payment vouchers linked to a cost order cannot be edited after posting; post an adjusting voucher instead'
      using errcode = '22023';
  end if;
  perform private.edit_posted_cash_document_impl($1, $2, $3, $4, $5, $6, $7, $8, $9);
end;
$function$
;

commit;
