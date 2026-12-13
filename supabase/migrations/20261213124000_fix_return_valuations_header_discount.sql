-- FIX (accounting audit ACC-H02): return drafts valued lines at the gross
-- invoice line_total, ignoring the header discount, so sales-return credit
-- notes over-credited AR and purchase returns on direct (net-valued)
-- invoices appeared to differ from inventory cost by the header share and
-- were blocked at posting.
-- Creation now prices returned units net of their proportional header
-- share. Posting recomputes the gross returned value from the original
-- invoice lines (so pre-existing drafts are corrected too), derives the
-- net credit, and -- for purchase returns whose inventory is valued gross
-- (receipt-based) -- reverses the header-discount income share through
-- 4910, mirroring purchase posting in 20261212150000. Pre-existing draft
-- return lines keep their stored unit_price display values; the posted
-- journal and total_amount are authoritative.

create or replace function private.create_sales_return_draft_impl(
  p_invoice_document_id uuid,
  p_return_number text,
  p_return_date date,
  p_warehouse_id uuid,
  p_lines jsonb,
  p_reason text,
  p_notes text
) returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_invoice public.documents%rowtype;
  v_meta public.sales_invoices%rowtype;
  v_id uuid;
  v_line jsonb;
  v_alloc record;
  v_qty numeric;
  v_accepted numeric;
  v_rejected numeric;
  v_reserved numeric;
  v_unit_price numeric;
  v_line_total numeric;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
  select * into v_invoice from public.documents
  where id=p_invoice_document_id and document_type='sales_invoice' and status='posted' for share;
  if not found then raise exception 'Posted sales invoice not found' using errcode='P0002'; end if;
  if not private.has_permission('sales.manage',v_invoice.branch_id)
     or not private.has_permission('inventory.move',v_invoice.branch_id) then
    raise exception 'Sales and inventory permissions are required to create a return' using errcode='42501';
  end if;
  select * into v_meta from public.sales_invoices where document_id=p_invoice_document_id;
  if not found then raise exception 'Sales invoice metadata is missing' using errcode='23514'; end if;
  if v_invoice.party_id is null then raise exception 'Sales return requires an identified customer on the original invoice' using errcode='23514'; end if;
  if not exists(select 1 from public.warehouses where id=p_warehouse_id and branch_id=v_invoice.branch_id and is_active) then
    raise exception 'Return warehouse must be active in the invoice branch' using errcode='22023';
  end if;
  if nullif(trim(p_return_number),'') is null or jsonb_typeof(coalesce(p_lines,'[]'::jsonb))<>'array'
     or jsonb_array_length(coalesce(p_lines,'[]'::jsonb))=0 then
    raise exception 'Return number and lines are required' using errcode='22023';
  end if;

  insert into public.sales_returns(
    organization_id,branch_id,return_number,sales_invoice_document_id,party_id,
    warehouse_id,return_date,currency_code,exchange_rate,reason,notes,created_by
  ) values (
    v_invoice.organization_id,v_invoice.branch_id,upper(trim(p_return_number)),p_invoice_document_id,
    v_invoice.party_id,p_warehouse_id,coalesce(p_return_date,current_date),v_invoice.currency_code,
    v_invoice.exchange_rate,p_reason,p_notes,auth.uid()
  ) returning id into v_id;

  for v_line in select value from jsonb_array_elements(p_lines) loop
    if v_meta.sales_order_id is null then
      select a.quantity as allocated_quantity,a.delivery_line_id,il.product_id,il.variant_id,
        il.quantity as invoice_line_quantity,il.line_total,a.unit_cost,il.unit_code,il.conversion_to_base,il.unit_code,il.conversion_to_base
      into v_alloc
      from public.sales_invoice_allocations a
      join public.document_lines il on il.id=a.invoice_line_id
      where a.id=(v_line->>'allocation_id')::uuid and il.document_id=p_invoice_document_id
      for update of a;
      if not found or v_alloc.delivery_line_id is not null or v_alloc.unit_cost is null then
        raise exception 'Return line does not belong to this posted direct invoice or has no saved cost' using errcode='22023';
      end if;
    else
      select a.quantity as allocated_quantity,a.delivery_line_id,il.product_id,il.variant_id,
        il.quantity as invoice_line_quantity,il.line_total,dl.quantity as delivered_quantity,
        sd.sales_order_id,c.unit_cost
      into v_alloc
      from public.sales_invoice_allocations a
      join public.document_lines il on il.id=a.invoice_line_id
      join public.sales_delivery_lines dl on dl.id=a.delivery_line_id
      join public.sales_deliveries sd on sd.id=dl.delivery_id
      join public.document_lines ol on ol.id=dl.sales_order_line_id
        and ol.product_id=il.product_id and ol.variant_id is not distinct from il.variant_id
      left join public.sales_delivery_costs c on c.sales_delivery_line_id=dl.id
      where a.id=(v_line->>'allocation_id')::uuid and il.document_id=p_invoice_document_id
        and sd.status='posted' and sd.sales_order_id=v_meta.sales_order_id
      for update of a;
      if not found then raise exception 'Return line does not belong to this posted invoice and delivery' using errcode='22023'; end if;
    end if;

    v_qty:=coalesce((v_line->>'returned_quantity')::numeric,0);
    v_accepted:=coalesce((v_line->>'accepted_quantity')::numeric,0);
    v_rejected:=coalesce((v_line->>'rejected_quantity')::numeric,0);
    if v_qty<=0 or v_accepted<0 or v_rejected<0 or v_accepted+v_rejected<>v_qty then
      raise exception 'Returned quantity must equal accepted plus rejected quantities' using errcode='23514';
    end if;
    if v_accepted>0 and v_alloc.unit_cost is null then
      raise exception 'Original sales cost is unavailable for accepted returned goods' using errcode='23514';
    end if;
    select coalesce(sum(rl.returned_quantity),0) into v_reserved
    from public.sales_return_lines rl
    join public.sales_returns rh on rh.id=rl.sales_return_id
    where rl.sales_invoice_allocation_id=(v_line->>'allocation_id')::uuid
      and rh.status in ('draft','posted');
    if v_reserved+v_qty>v_alloc.allocated_quantity then
      raise exception 'Sales return exceeds invoiced quantity available for this line (available %, requested %)',
        v_alloc.allocated_quantity-v_reserved,v_qty using errcode='23514';
    end if;

    v_unit_price:=round(v_alloc.line_total/nullif(v_alloc.invoice_line_quantity,0)
      * case when coalesce((select sum(line_total) from public.document_lines where document_id=p_invoice_document_id),0)>0
        then greatest(coalesce((select sum(line_total) from public.document_lines where document_id=p_invoice_document_id),0)-coalesce(v_invoice.header_discount_amount,0),0)
             /(select sum(line_total) from public.document_lines where document_id=p_invoice_document_id)
        else 1 end,6);
    v_line_total:=round(v_qty*v_unit_price,2);
    insert into public.sales_return_lines(
      sales_return_id,sales_invoice_allocation_id,delivery_line_id,product_id,variant_id,
      returned_quantity,accepted_quantity,rejected_quantity,unit_price,unit_cost,line_total,notes,unit_code,conversion_to_base,base_quantity
    ) values (
      v_id,(v_line->>'allocation_id')::uuid,v_alloc.delivery_line_id,v_alloc.product_id,v_alloc.variant_id,
      v_qty,v_accepted,v_rejected,v_unit_price,coalesce(v_alloc.unit_cost,0),v_line_total,v_line->>'notes',
      v_alloc.unit_code,v_alloc.conversion_to_base,v_accepted*v_alloc.conversion_to_base
    );
  end loop;

  update public.sales_returns set total_amount=(
    select coalesce(sum(line_total),0) from public.sales_return_lines where sales_return_id=v_id
  ) where id=v_id;
  insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
  values(v_invoice.organization_id,v_invoice.branch_id,auth.uid(),'sales_return.created','sales_returns',v_id,
    jsonb_build_object('invoice_document_id',p_invoice_document_id,'return_number',p_return_number));
  return v_id;
end
$function$;

create or replace function private.post_sales_return_impl(p_return_id uuid)
returns void language plpgsql security definer set search_path to 'public','private','pg_temp'
as $function$
declare
 v_return public.sales_returns%rowtype;v_invoice public.documents%rowtype;v_period_count integer;
 v_total numeric;v_base_total numeric;v_accepted_cost numeric;v_base_currency text;v_journal_id uuid;
 v_gross_total numeric;v_invoice_lines_total numeric;v_header_discount numeric;v_header_share numeric;
 v_ar public.chart_of_accounts%rowtype;v_returns public.chart_of_accounts%rowtype;v_cogs public.chart_of_accounts%rowtype;
 v_inv public.chart_of_accounts%rowtype;v_row record;v_line record;v_movement_id uuid;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select * into v_return from public.sales_returns where id=p_return_id for update;
 if not found or v_return.status<>'draft' then raise exception 'Draft sales return not found' using errcode='P0002'; end if;
 if not private.has_permission('sales.post',v_return.branch_id) or not private.has_permission('inventory.move',v_return.branch_id)
   or not private.has_permission('accounting.journal.post',v_return.branch_id) then
  raise exception 'Sales, inventory and accounting posting permissions are required' using errcode='42501'; end if;
 select * into v_invoice from public.documents where id=v_return.sales_invoice_document_id and document_type='sales_invoice' and status='posted';
 if not found then raise exception 'Original sales invoice is not posted' using errcode='23514'; end if;
 if not exists(select 1 from public.sales_return_lines where sales_return_id=p_return_id) then raise exception 'Sales return has no lines' using errcode='23514'; end if;
 if not exists(select 1 from public.warehouses where id=v_return.warehouse_id and branch_id=v_return.branch_id and is_active) then
  raise exception 'Return warehouse is no longer active' using errcode='23514'; end if;

 if exists(
  select 1 from public.sales_return_lines rl
  join public.sales_invoice_allocations a on a.id=rl.sales_invoice_allocation_id
  where rl.sales_return_id=p_return_id and
   (select coalesce(sum(x.returned_quantity),0) from public.sales_return_lines x
    join public.sales_returns r on r.id=x.sales_return_id
    where x.sales_invoice_allocation_id=rl.sales_invoice_allocation_id and r.status in ('draft','posted'))>a.quantity
 ) then raise exception 'Sales return quantity exceeds the original invoiced allocation' using errcode='23514'; end if;

 -- Recompute the gross returned value from the original invoice lines so
 -- older drafts (valued gross) are corrected too, then credit only the
 -- net-of-header-discount share through AR.
 select coalesce(sum(round(rl.returned_quantity*round(il.line_total/nullif(il.quantity,0),6),2)),0)
 into v_gross_total
 from public.sales_return_lines rl
 join public.sales_invoice_allocations a on a.id=rl.sales_invoice_allocation_id
 join public.document_lines il on il.id=a.invoice_line_id
 where rl.sales_return_id=p_return_id;
 select coalesce(sum(line_total),0) into v_invoice_lines_total
 from public.document_lines where document_id=v_return.sales_invoice_document_id;
 v_header_discount:=round(coalesce(v_invoice.header_discount_amount,0),2);
 v_header_share:=case when v_invoice_lines_total>0 then round(v_gross_total*v_header_discount/v_invoice_lines_total,2) else 0 end;
 v_total:=greatest(v_gross_total-v_header_share,0);
 select coalesce(sum(base_quantity*unit_cost),0)
 into v_accepted_cost from public.sales_return_lines where sales_return_id=p_return_id;
 v_base_total:=round(v_total*v_return.exchange_rate,2);
 v_accepted_cost:=round(v_accepted_cost,2);
 perform fp.id from public.financial_periods fp where fp.organization_id=v_return.organization_id
  and v_return.return_date between fp.start_date and fp.end_date for share;
 select count(*) into v_period_count from public.financial_periods fp
 where fp.organization_id=v_return.organization_id and v_return.return_date between fp.start_date and fp.end_date and fp.status='open';
 if v_period_count<>1 then raise exception 'Return date must belong to exactly one open financial period' using errcode='23514'; end if;
 select base_currency into v_base_currency from public.organizations where id=v_return.organization_id;

 if v_base_total>0 then
  select * into v_ar from public.chart_of_accounts where organization_id=v_return.organization_id and account_code='1200' and is_active and allow_posting;
  if not found then raise exception 'Accounts Receivable account 1200 is not configured' using errcode='23514'; end if;
  select * into v_returns from public.chart_of_accounts where organization_id=v_return.organization_id and account_code='4200' and is_active and allow_posting;
  if not found then raise exception 'Sales Returns account 4200 is not configured' using errcode='23514'; end if;
 end if;
 if v_accepted_cost>0 then
  select * into v_cogs from public.chart_of_accounts where organization_id=v_return.organization_id and account_code='5100' and is_active and allow_posting;
  if not found then raise exception 'Cost of Sales account 5100 is not configured' using errcode='23514'; end if;
 end if;

 if v_base_total>0 or v_accepted_cost>0 then
  insert into public.journals(organization_id,branch_id,journal_number,journal_date,description,status,created_by)
  values(v_return.organization_id,v_return.branch_id,'SR-JV-'||v_return.return_number,v_return.return_date,
   'Sales return '||v_return.return_number,'draft',auth.uid()) returning id into v_journal_id;
  if v_base_total>0 then
   insert into public.journal_lines(journal_id,account_code,account_id,description,debit,credit,currency_code,exchange_rate)
   values(v_journal_id,v_returns.account_code,v_returns.id,'Sales returns',v_base_total,0,v_base_currency,1),
    (v_journal_id,v_ar.account_code,v_ar.id,'Customer credit note',0,v_base_total,v_base_currency,1);
  end if;
  if v_accepted_cost>0 then
   for v_row in
    select case p.product_kind when 'finished_good' then '1320' when 'purchased_good' then '1330' else '1300' end as account_code,
     sum(rl.base_quantity*rl.unit_cost) as amount
    from public.sales_return_lines rl join public.products p on p.id=rl.product_id
    where rl.sales_return_id=p_return_id and rl.accepted_quantity>0 group by 1
   loop
    select * into v_inv from public.chart_of_accounts where organization_id=v_return.organization_id
     and account_code=v_row.account_code and is_active and allow_posting;
    if not found then raise exception 'Inventory account % is not configured',v_row.account_code using errcode='23514'; end if;
    insert into public.journal_lines(journal_id,account_code,account_id,description,debit,credit,currency_code,exchange_rate)
    values(v_journal_id,v_inv.account_code,v_inv.id,'Accepted returned goods',round(v_row.amount,2),0,v_base_currency,1);
   end loop;
   insert into public.journal_lines(journal_id,account_code,account_id,description,debit,credit,currency_code,exchange_rate)
   values(v_journal_id,v_cogs.account_code,v_cogs.id,'Reversal of cost of goods sold',0,v_accepted_cost,v_base_currency,1);
  end if;
  perform private.post_journal_impl(v_journal_id);
 end if;

 for v_line in
  select rl.*,p.base_unit from public.sales_return_lines rl join public.products p on p.id=rl.product_id
  where rl.sales_return_id=p_return_id and rl.accepted_quantity>0 for update of rl
 loop
  insert into public.stock_movements(
   organization_id,branch_id,warehouse_id,product_id,variant_id,movement_date,movement_type,
   quantity_in,quantity_out,unit_cost,source_document_id,created_by,entered_quantity,unit_code,
   conversion_to_base,sales_return_id,sales_return_line_id,journal_id
  ) values(
   v_return.organization_id,v_return.branch_id,v_return.warehouse_id,v_line.product_id,v_line.variant_id,
   v_return.return_date::timestamptz,'sales_return',v_line.base_quantity,0,v_line.unit_cost,
   v_return.sales_invoice_document_id,auth.uid(),v_line.accepted_quantity,v_line.unit_code,v_line.conversion_to_base,p_return_id,v_line.id,v_journal_id
  ) returning id into v_movement_id;
  update public.sales_return_lines set stock_movement_id=v_movement_id where id=v_line.id;
 end loop;

 update public.sales_returns set status='posted',journal_id=v_journal_id,posted_at=now(),total_amount=v_total where id=p_return_id;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,before_data,after_data)
 values(v_return.organization_id,v_return.branch_id,auth.uid(),'sales_return.posted','sales_returns',p_return_id,
  jsonb_build_object('status','draft'),jsonb_build_object('status','posted','journal_id',v_journal_id,'total',v_total,'accepted_cost',v_accepted_cost));
end
$function$;

create or replace function private.create_purchase_return_draft_impl(
  p_invoice_document_id uuid,
  p_return_number text,
  p_return_date date,
  p_warehouse_id uuid,
  p_lines jsonb,
  p_reason text,
  p_notes text
) returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_invoice public.documents%rowtype;
  v_meta public.purchase_invoices%rowtype;
  v_id uuid;
  v_line jsonb;
  v_alloc record;
  v_qty numeric;
  v_reserved numeric;
  v_unit_price numeric;
  v_line_total numeric;
  v_base_quantity numeric;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
  select * into v_invoice from public.documents
  where id=p_invoice_document_id and document_type='purchase_invoice' and status='posted' for share;
  if not found then raise exception 'Posted supplier invoice not found' using errcode='P0002'; end if;
  if not private.has_permission('purchases.manage',v_invoice.branch_id)
     or not private.has_permission('inventory.move',v_invoice.branch_id) then
    raise exception 'Purchasing and inventory permissions are required to create a return' using errcode='42501';
  end if;
  select * into v_meta from public.purchase_invoices where document_id=p_invoice_document_id;
  if not found then raise exception 'Supplier invoice metadata is missing' using errcode='23514'; end if;
  if v_invoice.party_id is null then raise exception 'Purchase return requires an identified supplier on the original invoice' using errcode='23514'; end if;
  if not exists(select 1 from public.warehouses where id=p_warehouse_id and branch_id=v_invoice.branch_id and is_active) then
    raise exception 'Return warehouse must be active in the invoice branch' using errcode='22023';
  end if;
  if v_meta.purchase_order_id is null and p_warehouse_id is distinct from v_meta.warehouse_id then
    raise exception 'Direct purchase return must use the original invoice receiving warehouse' using errcode='22023';
  end if;
  if nullif(trim(p_return_number),'') is null or jsonb_typeof(coalesce(p_lines,'[]'::jsonb))<>'array'
     or jsonb_array_length(coalesce(p_lines,'[]'::jsonb))=0 then
    raise exception 'Return number and lines are required' using errcode='22023';
  end if;

  insert into public.purchase_returns(
    organization_id,branch_id,return_number,purchase_invoice_document_id,party_id,
    warehouse_id,return_date,currency_code,exchange_rate,reason,notes,created_by
  ) values (
    v_invoice.organization_id,v_invoice.branch_id,upper(trim(p_return_number)),p_invoice_document_id,
    v_invoice.party_id,p_warehouse_id,coalesce(p_return_date,current_date),v_invoice.currency_code,
    v_invoice.exchange_rate,p_reason,p_notes,auth.uid()
  ) returning id into v_id;

  for v_line in select value from jsonb_array_elements(p_lines) loop
    if v_meta.purchase_order_id is null then
      select a.quantity as allocated_quantity,a.receipt_line_id,il.product_id,il.variant_id,
        coalesce(a.unit_code,p.base_unit) as unit_code,coalesce(a.conversion_to_base,1) as conversion_to_base,
        a.unit_cost,il.quantity as invoice_line_quantity,il.line_total
      into v_alloc
      from public.purchase_invoice_allocations a
      join public.document_lines il on il.id=a.invoice_line_id
      join public.products p on p.id=il.product_id
      where a.id=(v_line->>'allocation_id')::uuid and il.document_id=p_invoice_document_id
      for update of a;
      if not found or v_alloc.receipt_line_id is not null or v_alloc.unit_cost is null then
        raise exception 'Return line does not belong to this posted direct invoice or has no saved unit cost' using errcode='22023';
      end if;
    else
      select a.quantity as allocated_quantity,rl.id as receipt_line_id,rl.product_id,rl.variant_id,
        rl.unit_code,rl.conversion_to_base,rl.unit_cost,il.quantity as invoice_line_quantity,il.line_total
      into v_alloc
      from public.purchase_invoice_allocations a
      join public.document_lines il on il.id=a.invoice_line_id
      join public.purchase_receipt_lines rl on rl.id=a.receipt_line_id
      join public.purchase_receipts prh on prh.id=rl.receipt_id
      join public.document_lines ol on ol.id=rl.purchase_order_line_id
        and ol.product_id=il.product_id and ol.variant_id is not distinct from il.variant_id
      where a.id=(v_line->>'allocation_id')::uuid and il.document_id=p_invoice_document_id
        and prh.status='posted' and prh.purchase_order_id=v_meta.purchase_order_id
        and prh.warehouse_id=p_warehouse_id
      for update of a,rl;
      if not found then raise exception 'Return line does not belong to this posted supplier invoice or selected warehouse' using errcode='22023'; end if;
    end if;

    v_qty:=coalesce((v_line->>'returned_quantity')::numeric,0);
    if v_qty<=0 then raise exception 'Purchase return quantity must be positive' using errcode='23514'; end if;
    select coalesce(sum(rl.returned_quantity),0) into v_reserved
    from public.purchase_return_lines rl
    join public.purchase_returns rh on rh.id=rl.purchase_return_id
    where rl.purchase_invoice_allocation_id=(v_line->>'allocation_id')::uuid
      and rh.status in ('draft','posted');
    if v_reserved+v_qty>v_alloc.allocated_quantity then
      raise exception 'Purchase return exceeds invoiced accepted quantity (available %, requested %)',
        v_alloc.allocated_quantity-v_reserved,v_qty using errcode='23514';
    end if;

    v_unit_price:=round(v_alloc.line_total/nullif(v_alloc.invoice_line_quantity,0)
      * case when coalesce((select sum(line_total) from public.document_lines where document_id=p_invoice_document_id),0)>0
        then greatest(coalesce((select sum(line_total) from public.document_lines where document_id=p_invoice_document_id),0)-coalesce(v_invoice.header_discount_amount,0),0)
             /(select sum(line_total) from public.document_lines where document_id=p_invoice_document_id)
        else 1 end,6);
    v_line_total:=round(v_qty*v_unit_price,2);
    v_base_quantity:=v_qty*v_alloc.conversion_to_base;
    insert into public.purchase_return_lines(
      purchase_return_id,purchase_invoice_allocation_id,receipt_line_id,product_id,variant_id,
      returned_quantity,base_quantity,unit_code,conversion_to_base,unit_price,unit_cost,line_total,notes
    ) values (
      v_id,(v_line->>'allocation_id')::uuid,v_alloc.receipt_line_id,v_alloc.product_id,v_alloc.variant_id,
      v_qty,v_base_quantity,v_alloc.unit_code,v_alloc.conversion_to_base,v_unit_price,v_alloc.unit_cost,
      v_line_total,v_line->>'notes'
    );
  end loop;

  update public.purchase_returns set total_amount=(
    select coalesce(sum(line_total),0) from public.purchase_return_lines where purchase_return_id=v_id
  ) where id=v_id;
  insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
  values(v_invoice.organization_id,v_invoice.branch_id,auth.uid(),'purchase_return.created','purchase_returns',v_id,
    jsonb_build_object('invoice_document_id',p_invoice_document_id,'return_number',p_return_number));
  return v_id;
end
$function$;

create or replace function private.post_purchase_return_impl(p_return_id uuid)
returns void language plpgsql security definer set search_path to 'public','private','pg_temp'
as $function$
declare
 v_return public.purchase_returns%rowtype;v_invoice public.documents%rowtype;v_period_count integer;
 v_total numeric;v_base_total numeric;v_inventory_cost numeric;v_base_currency text;v_journal_id uuid;
 v_ap public.chart_of_accounts%rowtype;v_inv public.chart_of_accounts%rowtype;v_row record;v_line record;
 v_disc public.chart_of_accounts%rowtype;
 v_available numeric;v_lock_key text;v_movement_id uuid;
 v_gross_total numeric;v_gross_base numeric;v_invoice_lines_total numeric;
 v_header_discount numeric;v_header_share numeric;v_header_share_base numeric;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select * into v_return from public.purchase_returns where id=p_return_id for update;
 if not found or v_return.status<>'draft' then raise exception 'Draft purchase return not found' using errcode='P0002'; end if;
 if not private.has_permission('purchases.post',v_return.branch_id) or not private.has_permission('inventory.move',v_return.branch_id)
   or not private.has_permission('accounting.journal.post',v_return.branch_id) then
  raise exception 'Purchasing, inventory and accounting posting permissions are required' using errcode='42501'; end if;
 select * into v_invoice from public.documents where id=v_return.purchase_invoice_document_id and document_type='purchase_invoice' and status='posted';
 if not found then raise exception 'Original supplier invoice is not posted' using errcode='23514'; end if;
 if not exists(select 1 from public.purchase_return_lines where purchase_return_id=p_return_id) then raise exception 'Purchase return has no lines' using errcode='23514'; end if;
 if not exists(select 1 from public.warehouses where id=v_return.warehouse_id and branch_id=v_return.branch_id and is_active) then
  raise exception 'Return warehouse is no longer active' using errcode='23514'; end if;
 if exists(
  select 1 from public.purchase_return_lines rl
  join public.purchase_invoice_allocations a on a.id=rl.purchase_invoice_allocation_id
  where rl.purchase_return_id=p_return_id and
   (select coalesce(sum(x.returned_quantity),0) from public.purchase_return_lines x
    join public.purchase_returns r on r.id=x.purchase_return_id
    where x.purchase_invoice_allocation_id=rl.purchase_invoice_allocation_id and r.status in ('draft','posted'))>a.quantity
 ) then raise exception 'Purchase return quantity exceeds original invoiced allocation' using errcode='23514'; end if;

 -- Recompute gross from the original invoice lines (older drafts were
 -- valued gross), then net of the proportional header-discount share.
 -- Inventory may be valued net (direct invoices: discount spread into
 -- unit costs) or gross (receipt-based); accept either basis like
 -- purchase posting, and reverse the discount-income share via 4910 in
 -- the gross case below.
 select coalesce(sum(round(rl.returned_quantity*round(il.line_total/nullif(il.quantity,0),6),2)),0)
 into v_gross_total
 from public.purchase_return_lines rl
 join public.purchase_invoice_allocations a on a.id=rl.purchase_invoice_allocation_id
 join public.document_lines il on il.id=a.invoice_line_id
 where rl.purchase_return_id=p_return_id;
 select coalesce(sum(line_total),0) into v_invoice_lines_total
 from public.document_lines where document_id=v_return.purchase_invoice_document_id;
 v_header_discount:=round(coalesce(v_invoice.header_discount_amount,0),2);
 v_header_share:=case when v_invoice_lines_total>0 then round(v_gross_total*v_header_discount/v_invoice_lines_total,2) else 0 end;
 v_total:=greatest(v_gross_total-v_header_share,0);
 v_gross_base:=round(v_gross_total*v_return.exchange_rate,2);
 v_base_total:=round(v_total*v_return.exchange_rate,2);
 v_header_share_base:=v_gross_base-v_base_total;
 select coalesce(sum(base_quantity*unit_cost),0)
 into v_inventory_cost from public.purchase_return_lines where purchase_return_id=p_return_id;
 v_inventory_cost:=round(v_inventory_cost,2);
 if abs(v_base_total-v_inventory_cost)>0.02 and abs(v_gross_base-v_inventory_cost)>0.02 then
  raise exception 'Purchase return value differs from returned inventory cost; resolve price variance before posting' using errcode='23514'; end if;
 perform fp.id from public.financial_periods fp where fp.organization_id=v_return.organization_id
  and v_return.return_date between fp.start_date and fp.end_date for share;
 select count(*) into v_period_count from public.financial_periods fp
 where fp.organization_id=v_return.organization_id and v_return.return_date between fp.start_date and fp.end_date and fp.status='open';
 if v_period_count<>1 then raise exception 'Return date must belong to exactly one open financial period' using errcode='23514'; end if;
 select base_currency into v_base_currency from public.organizations where id=v_return.organization_id;
 select * into v_ap from public.chart_of_accounts where organization_id=v_return.organization_id and account_code='2100' and is_active and allow_posting;
 if not found then raise exception 'Accounts Payable account 2100 is not configured' using errcode='23514'; end if;

 for v_line in select rl.*,p.product_kind from public.purchase_return_lines rl join public.products p on p.id=rl.product_id
  where rl.purchase_return_id=p_return_id for update of rl
 loop
  v_lock_key:=v_return.warehouse_id::text||':'||v_line.product_id::text||':'||coalesce(v_line.variant_id::text,'');
  perform pg_advisory_xact_lock(hashtextextended(v_lock_key,0));
  select coalesce(sum(sm.quantity_in-sm.quantity_out),0) into v_available
  from public.stock_movements sm where sm.warehouse_id=v_return.warehouse_id
   and sm.product_id=v_line.product_id and sm.variant_id is not distinct from v_line.variant_id;
  if v_available<v_line.base_quantity then
   raise exception 'Insufficient stock to return product %: available %, requested %',
    v_line.product_id,v_available,v_line.base_quantity using errcode='23514'; end if;

  insert into public.stock_movements(
   organization_id,branch_id,warehouse_id,product_id,variant_id,movement_date,movement_type,
   quantity_in,quantity_out,unit_cost,source_document_id,created_by,entered_quantity,unit_code,
   conversion_to_base,purchase_return_id,purchase_return_line_id
  ) values(
   v_return.organization_id,v_return.branch_id,v_return.warehouse_id,v_line.product_id,v_line.variant_id,
   v_return.return_date::timestamptz,'purchase_return',0,v_line.base_quantity,v_line.unit_cost,
   v_return.purchase_invoice_document_id,auth.uid(),v_line.returned_quantity,v_line.unit_code,
   v_line.conversion_to_base,p_return_id,v_line.id
  ) returning id into v_movement_id;
  update public.purchase_return_lines set stock_movement_id=v_movement_id where id=v_line.id;
 end loop;

 if v_base_total>0 then
  insert into public.journals(organization_id,branch_id,journal_number,journal_date,description,status,created_by)
  values(v_return.organization_id,v_return.branch_id,'PR-JV-'||v_return.return_number,v_return.return_date,
   'Purchase return '||v_return.return_number,'draft',auth.uid()) returning id into v_journal_id;
  insert into public.journal_lines(journal_id,account_code,account_id,description,debit,credit,currency_code,exchange_rate)
  values(v_journal_id,v_ap.account_code,v_ap.id,'Supplier credit note',v_base_total,0,v_base_currency,1);
  if abs(v_gross_base-v_inventory_cost)<abs(v_base_total-v_inventory_cost) and v_header_share_base>0.005 then
   select * into v_disc from public.chart_of_accounts where organization_id=v_return.organization_id and account_code='4910' and is_active and allow_posting;
   if not found then raise exception 'Purchase Discounts Received account 4910 is not configured' using errcode='23514'; end if;
   insert into public.journal_lines(journal_id,account_code,account_id,description,debit,credit,currency_code,exchange_rate)
   values(v_journal_id,v_disc.account_code,v_disc.id,'Reversal of purchase discounts received',v_header_share_base,0,v_base_currency,1);
  end if;
  for v_row in
   select case p.product_kind when 'finished_good' then '1320' when 'purchased_good' then '1330' else '1300' end as account_code,
    sum(rl.base_quantity*rl.unit_cost) as amount
   from public.purchase_return_lines rl join public.products p on p.id=rl.product_id
   where rl.purchase_return_id=p_return_id group by 1
  loop
   select * into v_inv from public.chart_of_accounts where organization_id=v_return.organization_id
    and account_code=v_row.account_code and is_active and allow_posting;
   if not found then raise exception 'Inventory account % is not configured',v_row.account_code using errcode='23514'; end if;
   insert into public.journal_lines(journal_id,account_code,account_id,description,debit,credit,currency_code,exchange_rate)
   values(v_journal_id,v_inv.account_code,v_inv.id,'Returned inventory to supplier',0,round(v_row.amount,2),v_base_currency,1);
  end loop;
  perform private.post_journal_impl(v_journal_id);
 end if;

 if v_journal_id is not null then update public.stock_movements set journal_id=v_journal_id where purchase_return_id=p_return_id; end if;
 update public.purchase_returns set status='posted',journal_id=v_journal_id,posted_at=now(),total_amount=v_total where id=p_return_id;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,before_data,after_data)
 values(v_return.organization_id,v_return.branch_id,auth.uid(),'purchase_return.posted','purchase_returns',p_return_id,
  jsonb_build_object('status','draft'),jsonb_build_object('status','posted','journal_id',v_journal_id,'total',v_total,'inventory_cost',v_inventory_cost));
end
$function$;