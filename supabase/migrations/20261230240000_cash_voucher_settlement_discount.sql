-- Settlement discount after a receipt/payment has been posted.
-- The voucher keeps its cash amount; the discount is a separate posted journal:
--   payment: Dr 2100 / Cr 4910 purchase discounts received
--   receipt: Dr 4110 sales discounts given / Cr 1200
-- A payment voucher linked to a production/subcontract order reduces the order
-- cost instead: Dr 2100 / Cr 1310 WIP, 1320 on-hand, 7350 sold or 7300 rejected,
-- mirroring the original cost capitalization split.
-- An optional invoice allocation is increased by the discount so the invoice
-- register and aging settle without touching the cash amount.

alter table public.cash_documents
  add column if not exists discount_amount numeric(20,4) not null default 0
  check (discount_amount >= 0);

comment on column public.cash_documents.discount_amount is
  'Settlement discount recorded after posting; cash amount stays net.';

create or replace view public.cash_voucher_register
with (security_barrier=true, security_invoker=true) as
select
 cd.id,cd.organization_id,cd.branch_id,cd.document_type,cd.document_number,cd.document_date,
 cd.party_id,p.party_code,p.name_ar as party_name_ar,p.name_en as party_name_en,
 cd.payment_method,cd.cash_box_id,cd.bank_account_id,cd.wallet_account_id,
 cd.currency_code,cd.exchange_rate,cd.amount,cd.reference_number,cd.notes,cd.status,
 cd.journal_id,cd.posted_at,
 concat_ws(' ',cd.document_number,cd.reference_number,cd.notes,cd.currency_code,p.party_code,p.name_ar,p.name_en,po.order_number,sj.job_number) as search_text,
 cd.production_order_id,cd.subcontract_job_id,
 po.order_number as production_order_number,sj.job_number as subcontract_job_number,cd.discount_amount
from public.cash_documents cd
left join public.parties p on p.id=cd.party_id
left join public.production_orders po on po.id=cd.production_order_id
left join public.subcontract_jobs sj on sj.id=cd.subcontract_job_id
where private.has_any_permission(array['treasury.view','treasury.manage','reports.view'],cd.branch_id);

create or replace function private.record_cash_document_discount_impl(
  p_cash_document_id uuid,
  p_discount_amount numeric,
  p_invoice_document_id uuid,
  p_reason text
) returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_doc public.cash_documents%rowtype;
  v_invoice public.documents%rowtype;
  v_control public.chart_of_accounts%rowtype;
  v_discount_account public.chart_of_accounts%rowtype;
  v_discount_code text;
  v_expected_type text;
  v_discount numeric;
  v_base numeric;
  v_remaining numeric;
  v_lines jsonb;
  v_journal uuid;
  v_cost_order boolean := false;
  v_cost_entry_id uuid;
  v_cost_amount numeric;
  v_order public.production_orders%rowtype;
  v_job public.subcontract_jobs%rowtype;
  v_order_number text := '';
  v_accepted numeric := 0;
  v_rejected numeric := 0;
  v_first_receipt_date date;
  v_sold_raw numeric;
  v_sold_qty numeric := 0;
  v_onhand_qty numeric := 0;
  v_planned numeric := 0;
  v_total_received numeric := 0;
  v_denom numeric := 0;
  v_delta numeric := 0;
  v_onhand_amt numeric := 0;
  v_sold_amt numeric := 0;
  v_rejected_amt numeric := 0;
  v_wip_amt numeric := 0;
  v_stock_delta numeric := 0;
  v_acct uuid;
  v_adjust numeric;
  v_take numeric;
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  select * into v_doc from public.cash_documents where id = p_cash_document_id for update;
  if not found then
    raise exception 'Cash voucher not found' using errcode = 'P0002';
  end if;
  if not private.has_permission('treasury.manage', v_doc.branch_id) then
    raise exception 'Treasury management permission required' using errcode = '42501';
  end if;
  if not private.has_permission('accounting.journal.create', v_doc.branch_id)
     or not private.has_permission('accounting.journal.post', v_doc.branch_id) then
    raise exception 'Accounting journal create and post permissions are required' using errcode = '42501';
  end if;
  if v_doc.status <> 'posted' then
    raise exception 'Record the discount only after the voucher is posted' using errcode = '22023';
  end if;
  if v_doc.document_type not in ('receipt', 'payment') then
    raise exception 'Settlement discounts apply to receipts and payments only' using errcode = '22023';
  end if;
  if v_doc.party_id is null then
    raise exception 'A party is required to record a settlement discount' using errcode = '22023';
  end if;
  if p_discount_amount is null or p_discount_amount <= 0 then
    raise exception 'Discount amount must be greater than zero' using errcode = '22023';
  end if;
  if coalesce(trim(p_reason), '') = '' then
    raise exception 'A reason is required for the settlement discount' using errcode = '22023';
  end if;

  v_discount := round(p_discount_amount, 2);
  v_base := round(v_discount * v_doc.exchange_rate, 2);
  if v_base <= 0 then
    raise exception 'Discount base amount must be greater than zero' using errcode = '22023';
  end if;
  v_cost_order := v_doc.production_order_id is not null or v_doc.subcontract_job_id is not null;
  if v_cost_order and p_invoice_document_id is not null then
    raise exception 'A cost-order discount cannot be allocated to an invoice' using errcode = '22023';
  end if;

  select * into v_control from public.chart_of_accounts
   where organization_id = v_doc.organization_id
     and account_code = case when v_doc.document_type = 'payment' then '2100' else '1200' end
     and is_active and allow_posting;
  if not found then
    raise exception 'Control account is not configured' using errcode = '23514';
  end if;

  if v_cost_order then
    if v_doc.production_order_id is not null then
      select * into v_order from public.production_orders where id = v_doc.production_order_id for update;
      if not found then raise exception 'Production order not found' using errcode = 'P0002'; end if;
      v_order_number := v_order.order_number;
      select id, amount into v_cost_entry_id, v_cost_amount
        from public.production_cost_entries
       where production_order_id = v_order.id and journal_id = v_doc.journal_id
       order by cost_date desc, id limit 1 for update;
      select coalesce(sum(accepted_quantity),0), coalesce(sum(rejected_quantity),0), min(receipt_date)
        into v_accepted, v_rejected, v_first_receipt_date
        from public.production_receipts where production_order_id = v_order.id;
      if v_accepted = 0 and v_rejected = 0 and v_order.status = 'completed' then
        v_accepted := coalesce(v_order.produced_quantity,0);
        v_rejected := coalesce(v_order.rejected_quantity,0);
      end if;
      if v_first_receipt_date is not null and v_accepted > 0 then
        select greatest(0,
          coalesce(sum(case when sm.movement_type in ('sales_invoice','sales_delivery') then sm.quantity_out else 0 end),0)
          - coalesce(sum(case when sm.quantity_in > 0
              and not (sm.movement_type = 'production_receipt' and sm.production_order_id = v_order.id)
            then sm.quantity_in else 0 end),0)
        ) into v_sold_raw
        from public.stock_movements sm
        where sm.organization_id = v_order.organization_id
          and sm.product_id = v_order.product_id
          and sm.variant_id is not distinct from v_order.variant_id
          and sm.warehouse_id in (select pr.warehouse_id from public.production_receipts pr where pr.production_order_id = v_order.id)
          and sm.movement_date >= v_first_receipt_date::timestamptz;
        v_sold_qty := least(v_accepted, coalesce(v_sold_raw,0));
      end if;
      v_onhand_qty := greatest(0, v_accepted - v_sold_qty);
      v_planned := v_order.planned_quantity;
    else
      select * into v_job from public.subcontract_jobs where id = v_doc.subcontract_job_id for update;
      if not found then raise exception 'Subcontract job not found' using errcode = 'P0002'; end if;
      v_order_number := v_job.job_number;
      select id, amount into v_cost_entry_id, v_cost_amount
        from public.subcontract_job_costs
       where subcontract_job_id = v_job.id and journal_id = v_doc.journal_id
       order by cost_date desc, id limit 1 for update;
      select coalesce(sum(accepted_quantity),0), coalesce(sum(rejected_quantity),0), min(receipt_date)
        into v_accepted, v_rejected, v_first_receipt_date
        from public.subcontract_job_receipts where subcontract_job_id = v_job.id;
      if v_accepted = 0 and v_rejected = 0 and v_job.status = 'completed' then
        v_accepted := coalesce(v_job.received_quantity,0);
        v_rejected := 0;
      end if;
      if v_first_receipt_date is not null and v_accepted > 0 then
        select greatest(0,
          coalesce(sum(case when sm.movement_type in ('sales_invoice','sales_delivery') then sm.quantity_out else 0 end),0)
          - coalesce(sum(case when sm.quantity_in > 0
              and not (sm.movement_type = 'subcontract_receipt' and sm.subcontract_job_id = v_job.id)
            then sm.quantity_in else 0 end),0)
        ) into v_sold_raw
        from public.stock_movements sm
        where sm.organization_id = v_job.organization_id
          and sm.product_id = v_job.product_id
          and sm.variant_id is not distinct from v_job.variant_id
          and sm.warehouse_id in (select sr.warehouse_id from public.subcontract_job_receipts sr where sr.subcontract_job_id = v_job.id)
          and sm.movement_date >= v_first_receipt_date::timestamptz;
        v_sold_qty := least(v_accepted, coalesce(v_sold_raw,0));
      end if;
      v_onhand_qty := greatest(0, v_accepted - v_sold_qty);
      v_planned := v_job.planned_quantity;
    end if;

    if v_cost_entry_id is null then
      raise exception 'The voucher has no linked cost row; record the cost first' using errcode = '22023';
    end if;
    if v_discount > coalesce(v_cost_amount,0) + 0.005 then
      raise exception 'Discount exceeds the linked cost amount' using errcode = '23514';
    end if;
    if coalesce(v_planned,0) <= 0 then
      raise exception 'Cost order planned quantity is invalid' using errcode = '22023';
    end if;

    v_total_received := v_accepted + v_rejected;
    if v_total_received <= 0 then
      v_wip_amt := v_base;
    else
      v_denom := greatest(v_planned, v_total_received);
      v_delta := v_base / v_denom;
      if v_onhand_qty > 0 then v_onhand_amt := round(v_onhand_qty * v_delta, 2); end if;
      if v_sold_qty > 0 then v_sold_amt := round(v_sold_qty * v_delta, 2); end if;
      if v_rejected > 0 then v_rejected_amt := round(v_rejected * v_delta, 2); end if;
      v_wip_amt := v_base - v_onhand_amt - v_sold_amt - v_rejected_amt;
      if v_wip_amt < 0 then
        v_adjust := -v_wip_amt;
        if v_onhand_amt > 0 then v_take := least(v_onhand_amt, v_adjust); v_onhand_amt := v_onhand_amt - v_take; v_adjust := v_adjust - v_take; end if;
        if v_adjust > 0 and v_sold_amt > 0 then v_take := least(v_sold_amt, v_adjust); v_sold_amt := v_sold_amt - v_take; v_adjust := v_adjust - v_take; end if;
        if v_adjust > 0 and v_rejected_amt > 0 then v_take := least(v_rejected_amt, v_adjust); v_rejected_amt := v_rejected_amt - v_take; v_adjust := v_adjust - v_take; end if;
        v_wip_amt := v_base - v_onhand_amt - v_sold_amt - v_rejected_amt;
      end if;
    end if;

    v_lines := jsonb_build_array(jsonb_build_object(
      'account_id', v_control.id, 'debit', v_base, 'credit', 0,
      'party_id', v_doc.party_id, 'currency_code', v_doc.currency_code,
      'exchange_rate', v_doc.exchange_rate,
      'description', 'Settlement discount / ' || v_doc.document_number || ' / ' || v_order_number));
    if v_onhand_amt > 0 then
      select id into v_acct from public.chart_of_accounts where organization_id = v_doc.organization_id and account_code = '1320' and is_active and allow_posting;
      if v_acct is null then raise exception 'Manufacturing account 1320 is not configured' using errcode = '23514'; end if;
      v_lines := v_lines || jsonb_build_array(jsonb_build_object('account_id', v_acct, 'debit', 0, 'credit', v_onhand_amt,
        'currency_code', v_doc.currency_code, 'exchange_rate', v_doc.exchange_rate,
        'description', 'Production discount on on-hand output / ' || v_order_number));
    end if;
    if v_sold_amt > 0 then
      select id into v_acct from public.chart_of_accounts where organization_id = v_doc.organization_id and account_code = '7350' and is_active and allow_posting;
      if v_acct is null then raise exception 'Manufacturing account 7350 is not configured' using errcode = '23514'; end if;
      v_lines := v_lines || jsonb_build_array(jsonb_build_object('account_id', v_acct, 'debit', 0, 'credit', v_sold_amt,
        'currency_code', v_doc.currency_code, 'exchange_rate', v_doc.exchange_rate,
        'description', 'Production discount on sold output / ' || v_order_number));
    end if;
    if v_rejected_amt > 0 then
      select id into v_acct from public.chart_of_accounts where organization_id = v_doc.organization_id and account_code = '7300' and is_active and allow_posting;
      if v_acct is null then raise exception 'Manufacturing account 7300 is not configured' using errcode = '23514'; end if;
      v_lines := v_lines || jsonb_build_array(jsonb_build_object('account_id', v_acct, 'debit', 0, 'credit', v_rejected_amt,
        'currency_code', v_doc.currency_code, 'exchange_rate', v_doc.exchange_rate,
        'description', 'Production discount on rejected output / ' || v_order_number));
    end if;
    if v_wip_amt > 0 then
      select id into v_acct from public.chart_of_accounts where organization_id = v_doc.organization_id and account_code = '1310' and is_active and allow_posting;
      if v_acct is null then raise exception 'Manufacturing account 1310 is not configured' using errcode = '23514'; end if;
      v_lines := v_lines || jsonb_build_array(jsonb_build_object('account_id', v_acct, 'debit', 0, 'credit', v_wip_amt,
        'currency_code', v_doc.currency_code, 'exchange_rate', v_doc.exchange_rate,
        'description', 'Production discount in WIP / ' || v_order_number));
    end if;

    if v_doc.production_order_id is not null then
      update public.production_cost_entries set amount = amount - v_discount where id = v_cost_entry_id;
    else
      update public.subcontract_job_costs set amount = amount - v_discount where id = v_cost_entry_id;
    end if;
    if v_accepted > 0 and v_onhand_qty > 0 then
      v_stock_delta := round(v_delta * v_onhand_qty / v_accepted, 4);
      if v_doc.production_order_id is not null then
        update public.stock_movements set unit_cost = greatest(0, unit_cost - v_stock_delta)
         where production_order_id = v_order.id and movement_type = 'production_receipt';
      else
        update public.stock_movements set unit_cost = greatest(0, unit_cost - v_stock_delta)
         where subcontract_job_id = v_job.id and movement_type = 'subcontract_receipt';
      end if;
    end if;
  else
    if v_doc.document_type = 'payment' then
      v_discount_code := '4910';
    else
      v_discount_code := '4110';
    end if;
    select * into v_discount_account from public.chart_of_accounts
     where organization_id = v_doc.organization_id and account_code = v_discount_code
       and is_active and allow_posting;
    if not found then
      raise exception 'Discount account % is not configured', v_discount_code using errcode = '23514';
    end if;

    if p_invoice_document_id is not null then
      v_expected_type := case when v_doc.document_type = 'receipt' then 'sales_invoice' else 'purchase_invoice' end;
      select * into v_invoice from public.documents d
       where d.id = p_invoice_document_id
         and d.organization_id = v_doc.organization_id
         and d.branch_id = v_doc.branch_id
         and d.party_id = v_doc.party_id
         and d.document_type = v_expected_type
         and d.status = 'posted'
         and d.currency_code = v_doc.currency_code
       for update;
      if not found then
        raise exception 'Invoice is not posted, belongs to another party, or uses another currency' using errcode = '22023';
      end if;
      if abs(coalesce(v_invoice.exchange_rate,1) - v_doc.exchange_rate) > 0.000001 then
        raise exception 'Invoice and voucher exchange rates differ' using errcode = '23514';
      end if;
      select o.remaining into v_remaining
        from public.dashboard_invoice_outstanding(v_doc.branch_id, current_date) o
       where o.invoice_id = p_invoice_document_id;
      if not found or coalesce(v_remaining,0) + 0.005 < v_discount then
        raise exception 'Discount exceeds the remaining invoice balance' using errcode = '23514';
      end if;
      insert into public.cash_document_allocations(cash_document_id, invoice_document_id, allocated_amount)
      values(v_doc.id, p_invoice_document_id, v_discount)
      on conflict (cash_document_id, invoice_document_id)
      do update set allocated_amount = public.cash_document_allocations.allocated_amount + excluded.allocated_amount;
    end if;

    if v_doc.document_type = 'payment' then
      v_lines := jsonb_build_array(
        jsonb_build_object('account_id', v_control.id, 'debit', v_base, 'credit', 0,
          'party_id', v_doc.party_id, 'currency_code', v_doc.currency_code,
          'exchange_rate', v_doc.exchange_rate, 'description', 'Settlement discount / ' || v_doc.document_number),
        jsonb_build_object('account_id', v_discount_account.id, 'debit', 0, 'credit', v_base,
          'currency_code', v_doc.currency_code, 'exchange_rate', v_doc.exchange_rate,
          'description', 'Purchase discount received / ' || v_doc.document_number)
      );
    else
      v_lines := jsonb_build_array(
        jsonb_build_object('account_id', v_discount_account.id, 'debit', v_base, 'credit', 0,
          'currency_code', v_doc.currency_code, 'exchange_rate', v_doc.exchange_rate,
          'description', 'Sales discount given / ' || v_doc.document_number),
        jsonb_build_object('account_id', v_control.id, 'debit', 0, 'credit', v_base,
          'party_id', v_doc.party_id, 'currency_code', v_doc.currency_code,
          'exchange_rate', v_doc.exchange_rate, 'description', 'Settlement discount / ' || v_doc.document_number)
      );
    end if;
  end if;

  v_journal := private.create_journal_draft_impl(
    v_doc.organization_id, v_doc.branch_id,
    'JV-DISC-' || v_doc.document_number || '-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 6),
    v_doc.document_date, 'Settlement discount / ' || v_doc.document_number || ' / ' || trim(p_reason), v_lines
  );
  perform private.post_journal_impl(v_journal);
  update public.cash_documents
     set discount_amount = coalesce(discount_amount, 0) + v_discount
   where id = v_doc.id;

  insert into public.audit_log(organization_id, branch_id, actor_id, action, entity_type, entity_id, before_data, after_data)
  values(v_doc.organization_id, v_doc.branch_id, auth.uid(), 'treasury.voucher.discount_recorded',
    'cash_documents', v_doc.id,
    jsonb_build_object('discount_amount', v_doc.discount_amount),
    jsonb_build_object('discount_amount', coalesce(v_doc.discount_amount, 0) + v_discount,
      'invoice_document_id', p_invoice_document_id, 'journal_id', v_journal,
      'cost_order', v_cost_order, 'cost_entry_id', v_cost_entry_id, 'reason', trim(p_reason)));
  return v_journal;
end;
$function$;

create or replace function public.record_cash_document_discount(
  p_cash_document_id uuid,
  p_discount_amount numeric,
  p_invoice_document_id uuid default null,
  p_reason text default null
) returns uuid
language sql
security invoker
set search_path = ''
as $function$
  select private.record_cash_document_discount_impl($1, $2, $3, $4);
$function$;

revoke all on function private.record_cash_document_discount_impl(uuid, numeric, uuid, text) from public, anon;
revoke all on function public.record_cash_document_discount(uuid, numeric, uuid, text) from public, anon;
grant execute on function private.record_cash_document_discount_impl(uuid, numeric, uuid, text) to authenticated;
grant execute on function public.record_cash_document_discount(uuid, numeric, uuid, text) to authenticated, service_role;
