-- Both return postings wrote the customer/supplier credit note line with NO party,
-- so a posted return never moved the party balance and the settlement readers could
-- not tie it to the invoice (the same defect family as invoice SA-0002, another path).
-- Found while hunting that root cause: these two functions were the only control-account
-- writers that omitted the column. Bodies are the live definitions plus party_id.
CREATE OR REPLACE FUNCTION private.post_sales_return_impl(p_return_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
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
 if exists(
  select 1 from public.sales_return_lines
  where sales_return_id=p_return_id and accepted_quantity>0
    and (unit_cost is null or unit_cost<=0)
 ) then
  raise exception 'A returned line has no saved cost, so the cost-of-sales reversal cannot be computed; recreate the return from a posted invoice allocation'
   using errcode='23514';
 end if;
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
   insert into public.journal_lines(journal_id,account_code,account_id,party_id,description,debit,credit,currency_code,exchange_rate)
   values
   (v_journal_id, v_returns.account_code, v_returns.id, null, 'Sales returns', v_base_total, 0, v_base_currency, 1),
   (v_journal_id, v_ar.account_code, v_ar.id, v_return.party_id, 'Customer credit note', 0, v_base_total, v_base_currency, 1);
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

CREATE OR REPLACE FUNCTION private.post_purchase_return_impl(p_return_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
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
  insert into public.journal_lines(journal_id,account_code,account_id,party_id,description,debit,credit,currency_code,exchange_rate)
  values
   (v_journal_id, v_ap.account_code, v_ap.id, v_return.party_id, 'Supplier credit note', v_base_total, 0, v_base_currency, 1);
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

revoke all on function private.post_sales_return_impl(uuid) from public, anon;
revoke all on function private.post_purchase_return_impl(uuid) from public, anon;
grant execute on function private.post_sales_return_impl(uuid) to authenticated, service_role;
grant execute on function private.post_purchase_return_impl(uuid) to authenticated, service_role;
