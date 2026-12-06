-- Sales returns preserve the invoice's entered unit and convert accepted returns back to stock base units.
alter table public.sales_return_lines
  add column if not exists unit_code text references public.units_of_measure(code),
  add column if not exists conversion_to_base numeric(20,8) not null default 1,
  add column if not exists base_quantity numeric(20,4) not null default 0;

update public.sales_return_lines rl
set unit_code=p.base_unit,conversion_to_base=1,base_quantity=rl.accepted_quantity
from public.products p where p.id=rl.product_id and rl.unit_code is null;

do $block$ begin
  if not exists (select 1 from pg_constraint where conname='sales_return_lines_conversion_to_base_positive') then
    alter table public.sales_return_lines add constraint sales_return_lines_conversion_to_base_positive check (conversion_to_base>0);
  end if;
  if not exists (select 1 from pg_constraint where conname='sales_return_lines_base_quantity_nonnegative') then
    alter table public.sales_return_lines add constraint sales_return_lines_base_quantity_nonnegative check (base_quantity>=0);
  end if;
end $block$;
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

    v_unit_price:=round(v_alloc.line_total/nullif(v_alloc.invoice_line_quantity,0),6);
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

 select coalesce(sum(line_total),0),coalesce(sum(base_quantity*unit_cost),0)
 into v_total,v_accepted_cost from public.sales_return_lines where sales_return_id=p_return_id;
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
create or replace view public.sales_returnable_allocations
with (security_invoker=true)
as
select
  a.id as allocation_id,
  inv.id as invoice_document_id,
  inv.document_number as invoice_number,
  inv.document_date as invoice_date,
  inv.party_id,
  p.party_code,
  p.name_ar as party_name_ar,
  p.name_en as party_name_en,
  il.product_id,
  il.variant_id,
  pr.sku,
  pr.name_ar as product_name_ar,
  pr.name_en as product_name_en,
  v.size_code,
  v.color_code,
  dl.id as delivery_line_id,
  coalesce(sd.warehouse_id,si.warehouse_id) as original_warehouse_id,
  a.quantity as allocated_quantity,
  coalesce(sum(srl.returned_quantity) filter (where sr.id is not null),0) as returned_quantity,
  a.quantity-coalesce(sum(srl.returned_quantity) filter (where sr.id is not null),0) as available_quantity,
  round(il.line_total/nullif(il.quantity,0),6) as unit_price,
  coalesce(a.unit_cost,c.unit_cost) as unit_cost,
  il.unit_code,
  il.conversion_to_base
from public.sales_invoice_allocations a
join public.document_lines il on il.id=a.invoice_line_id
join public.documents inv on inv.id=il.document_id
  and inv.document_type='sales_invoice' and inv.status='posted'
join public.sales_invoices si on si.document_id=inv.id
left join public.sales_delivery_lines dl on dl.id=a.delivery_line_id
left join public.sales_deliveries sd on sd.id=dl.delivery_id
  and sd.status='posted' and sd.sales_order_id=si.sales_order_id
left join public.document_lines ol on ol.id=dl.sales_order_line_id
  and ol.product_id=il.product_id and ol.variant_id is not distinct from il.variant_id
left join public.sales_delivery_costs c on c.sales_delivery_line_id=dl.id
join public.products pr on pr.id=il.product_id
left join public.parties p on p.id=inv.party_id
left join public.product_variants v on v.id=il.variant_id
left join public.sales_return_lines srl on srl.sales_invoice_allocation_id=a.id
left join public.sales_returns sr on sr.id=srl.sales_return_id and sr.status in ('draft','posted')
where
  (si.sales_order_id is null and a.delivery_line_id is null)
  or (si.sales_order_id is not null and sd.id is not null and ol.id is not null)
group by
  a.id,inv.id,inv.document_number,inv.document_date,inv.party_id,
  p.party_code,p.name_ar,p.name_en,il.product_id,il.variant_id,
  pr.sku,pr.name_ar,pr.name_en,v.size_code,v.color_code,
  dl.id,sd.warehouse_id,si.warehouse_id,a.quantity,il.line_total,il.quantity,
  a.unit_cost,c.unit_cost,il.unit_code,il.conversion_to_base;
