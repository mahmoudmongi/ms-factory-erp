create table public.sales_invoices(
 document_id uuid primary key references public.documents(id) on delete cascade,
 sales_order_id uuid not null references public.documents(id),
 journal_id uuid references public.journals(id),
 posted_at timestamptz,
 created_at timestamptz not null default now()
);
create table public.sales_invoice_allocations(
 id uuid primary key default gen_random_uuid(),
 invoice_line_id uuid not null references public.document_lines(id) on delete cascade,
 delivery_line_id uuid not null references public.sales_delivery_lines(id),
 quantity numeric not null check(quantity>0),
 created_at timestamptz not null default now()
);
create index sales_invoices_order_idx on public.sales_invoices(sales_order_id);
create index sales_invoice_alloc_delivery_idx on public.sales_invoice_allocations(delivery_line_id);
alter table public.sales_invoices enable row level security;
alter table public.sales_invoice_allocations enable row level security;
create policy sales_invoices_select on public.sales_invoices for select to authenticated using(
 exists(select 1 from public.documents d where d.id=document_id and private.has_permission('sales.view',d.branch_id))
);
create policy sales_invoice_allocations_select on public.sales_invoice_allocations for select to authenticated using(
 exists(select 1 from public.documents d join public.sales_invoices si on si.document_id=d.id
  where d.id=invoice_line_id and private.has_permission('sales.view',d.branch_id))
);
revoke all privileges on table public.sales_invoices,public.sales_invoice_allocations from public,anon,authenticated;
grant select on table public.sales_invoices,public.sales_invoice_allocations to authenticated;

-- Sales invoices must be created and edited only through validated RPCs.
drop policy if exists documents_insert on public.documents;
create policy documents_insert on public.documents for insert to authenticated with check(
 status='draft' and (
  (document_type=any(array['sales'::text,'sales_order'::text,'sales_return'::text]) and private.has_permission('sales.create',branch_id))
  or (document_type=any(array['purchase'::text,'purchase_order'::text,'purchase_invoice'::text,'purchase_return'::text]) and private.has_permission('purchases.create',branch_id))
 )
);
drop policy if exists document_lines_insert on public.document_lines;
create policy document_lines_insert on public.document_lines for insert to authenticated with check(
 exists(select 1 from public.documents d where d.id=document_id and d.status='draft' and (
  (d.document_type=any(array['sales'::text,'sales_order'::text,'sales_return'::text]) and private.has_permission('sales.create',d.branch_id))
  or (d.document_type=any(array['purchase'::text,'purchase_order'::text,'purchase_invoice'::text,'purchase_return'::text]) and private.has_permission('purchases.create',d.branch_id))
 ))
);
drop policy if exists documents_update_draft on public.documents;
create policy documents_update_draft on public.documents for update to authenticated using(
 status='draft' and (
  (document_type=any(array['sales'::text,'sales_order'::text,'sales_return'::text]) and private.has_permission('sales.create',branch_id))
  or (document_type=any(array['purchase'::text,'purchase_order'::text,'purchase_invoice'::text,'purchase_return'::text]) and private.has_permission('purchases.create',branch_id))
 )
) with check(
 status='draft' and (
  (document_type=any(array['sales'::text,'sales_order'::text,'sales_return'::text]) and private.has_permission('sales.create',branch_id))
  or (document_type=any(array['purchase'::text,'purchase_order'::text,'purchase_invoice'::text,'purchase_return'::text]) and private.has_permission('purchases.create',branch_id))
 )
);
drop policy if exists document_lines_update on public.document_lines;
create policy document_lines_update on public.document_lines for update to authenticated using(
 exists(select 1 from public.documents d where d.id=document_id and d.status='draft' and (
  (d.document_type=any(array['sales'::text,'sales_order'::text,'sales_return'::text]) and private.has_permission('sales.create',d.branch_id))
  or (d.document_type=any(array['purchase'::text,'purchase_order'::text,'purchase_invoice'::text,'purchase_return'::text]) and private.has_permission('purchases.create',d.branch_id))
 ))
) with check(
 exists(select 1 from public.documents d where d.id=document_id and d.status='draft' and (
  (d.document_type=any(array['sales'::text,'sales_order'::text,'sales_return'::text]) and private.has_permission('sales.create',d.branch_id))
  or (d.document_type=any(array['purchase'::text,'purchase_order'::text,'purchase_invoice'::text,'purchase_return'::text]) and private.has_permission('purchases.create',d.branch_id))
 ))
);

create or replace function private.create_sales_invoice_draft_impl(
 p_sales_order_id uuid,p_invoice_number text,p_invoice_date date,p_allocations jsonb
) returns uuid language plpgsql security definer set search_path=public,private,pg_temp as $$
declare
 v_order public.documents%rowtype; v_invoice_id uuid; v_alloc jsonb; v_delivery_line public.sales_delivery_lines%rowtype;
 v_delivery public.sales_deliveries%rowtype; v_order_line public.document_lines%rowtype;
 v_qty numeric; v_invoiced numeric; v_discount numeric; v_invoice_line_id uuid;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select * into v_order from public.documents where id=p_sales_order_id for update;
 if not found or v_order.document_type<>'sales_order' then raise exception 'Sales order not found' using errcode='P0002'; end if;
 if not private.has_permission('sales.create',v_order.branch_id) then raise exception 'You do not have permission to create sales invoices' using errcode='42501'; end if;
 if v_order.status not in ('partially_delivered','delivered') then raise exception 'Sales order must have posted deliveries before invoicing' using errcode='22023'; end if;
 if nullif(trim(p_invoice_number),'') is null then raise exception 'Invoice number is required' using errcode='22023'; end if;
 if jsonb_typeof(coalesce(p_allocations,'[]'::jsonb))<>'array' or jsonb_array_length(coalesce(p_allocations,'[]'::jsonb))=0 then
  raise exception 'At least one delivery allocation is required' using errcode='22023'; end if;

 insert into public.documents(organization_id,branch_id,document_type,document_number,document_date,party_id,currency_code,exchange_rate,status,notes,created_by)
 values(v_order.organization_id,v_order.branch_id,'sales_invoice',upper(trim(p_invoice_number)),p_invoice_date,
  v_order.party_id,v_order.currency_code,v_order.exchange_rate,'draft','Invoice from sales order '||v_order.document_number,auth.uid())
 returning id into v_invoice_id;
 insert into public.sales_invoices(document_id,sales_order_id) values(v_invoice_id,p_sales_order_id);

 for v_alloc in select value from jsonb_array_elements(p_allocations) loop
  v_qty:=coalesce((v_alloc->>'quantity')::numeric,0);
  if v_qty<=0 or nullif(v_alloc->>'delivery_line_id','') is null then raise exception 'Invoice allocation is invalid' using errcode='22023'; end if;
  select * into v_delivery_line from public.sales_delivery_lines where id=(v_alloc->>'delivery_line_id')::uuid;
  if not found then raise exception 'Delivery line not found' using errcode='P0002'; end if;
  select * into v_delivery from public.sales_deliveries where id=v_delivery_line.delivery_id;
  if v_delivery.status<>'posted' or v_delivery.sales_order_id<>p_sales_order_id then
   raise exception 'Only posted deliveries from the selected order can be invoiced' using errcode='22023'; end if;
  select * into v_order_line from public.document_lines where id=v_delivery_line.sales_order_line_id;
  select coalesce(sum(a.quantity),0) into v_invoiced
  from public.sales_invoice_allocations a join public.document_lines il on il.id=a.invoice_line_id
  join public.documents inv on inv.id=il.document_id
  where a.delivery_line_id=v_delivery_line.id and inv.status in ('draft','posted');
  if v_invoiced+v_qty>v_delivery_line.quantity then raise exception 'Invoice quantity exceeds the uninvoiced delivered quantity' using errcode='23514'; end if;
  v_discount:=case when v_order_line.quantity>0 then round(v_order_line.discount_amount*v_qty/v_order_line.quantity,2) else 0 end;
  insert into public.document_lines(document_id,product_id,variant_id,quantity,unit_price,discount_amount,line_total)
  values(v_invoice_id,v_order_line.product_id,v_order_line.variant_id,v_qty,v_order_line.unit_price,v_discount,
    greatest(0,v_qty*v_order_line.unit_price-v_discount)) returning id into v_invoice_line_id;
  insert into public.sales_invoice_allocations(invoice_line_id,delivery_line_id,quantity)
  values(v_invoice_line_id,v_delivery_line.id,v_qty);
 end loop;
 return v_invoice_id;
end $$;

create or replace function public.create_sales_invoice_draft(p_sales_order_id uuid,p_invoice_number text,p_invoice_date date,p_allocations jsonb)
returns uuid language sql set search_path=public,private,pg_temp as $$
 select private.create_sales_invoice_draft_impl(p_sales_order_id,p_invoice_number,p_invoice_date,p_allocations);
$$;

create or replace function private.post_sales_invoice_impl(p_invoice_id uuid)
returns void language plpgsql security definer set search_path=public,private,pg_temp as $$
declare
 v_invoice public.documents%rowtype; v_meta public.sales_invoices%rowtype; v_order public.documents%rowtype;
 v_total numeric; v_base_total numeric; v_cogs numeric; v_period_count integer; v_journal_id uuid; v_number text;
 v_base_currency text; v_ar public.chart_of_accounts%rowtype; v_revenue public.chart_of_accounts%rowtype;
 v_cogs_account public.chart_of_accounts%rowtype; v_inv_account public.chart_of_accounts%rowtype; v_row record;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select * into v_invoice from public.documents where id=p_invoice_id and document_type='sales_invoice' for update;
 if not found then raise exception 'Sales invoice not found' using errcode='P0002'; end if;
 if v_invoice.status<>'draft' then raise exception 'Only draft sales invoices can be posted' using errcode='22023'; end if;
 if not private.has_permission('sales.post',v_invoice.branch_id) or not private.has_permission('accounting.journal.post',v_invoice.branch_id) then
  raise exception 'You do not have permission to post sales invoices' using errcode='42501'; end if;
 select * into v_meta from public.sales_invoices where document_id=p_invoice_id for update;
 select * into v_order from public.documents where id=v_meta.sales_order_id;
 if not found then raise exception 'Source sales order not found' using errcode='P0002'; end if;
 if not exists(select 1 from public.sales_invoice_allocations a join public.document_lines il on il.id=a.invoice_line_id where il.document_id=p_invoice_id) then
  raise exception 'Sales invoice has no delivery allocations' using errcode='23514'; end if;
 if exists(
  select 1 from public.sales_invoice_allocations a
  join public.document_lines il on il.id=a.invoice_line_id
  join public.sales_delivery_lines dl on dl.id=a.delivery_line_id
  join public.sales_deliveries sd on sd.id=dl.delivery_id
  where il.document_id=p_invoice_id and (sd.status<>'posted' or sd.sales_order_id<>v_meta.sales_order_id)
 ) then raise exception 'Invoice contains a non-posted or unrelated delivery allocation' using errcode='23514'; end if;
 if exists(
  select 1 from public.sales_invoice_allocations a
  join public.document_lines il on il.id=a.invoice_line_id
  join public.sales_invoice_allocations other on other.delivery_line_id=a.delivery_line_id
  join public.document_lines oil on oil.id=other.invoice_line_id
  join public.documents od on od.id=oil.document_id
  where il.document_id=p_invoice_id and od.status in ('draft','posted')
  group by a.delivery_line_id
  having sum(other.quantity)>max((select quantity from public.sales_delivery_lines where id=a.delivery_line_id))
 ) then raise exception 'Invoiced quantity exceeds delivered quantity' using errcode='23514'; end if;

 select coalesce(sum(line_total),0) into v_total from public.document_lines where document_id=p_invoice_id;
 if v_total<=0 then raise exception 'Invoice total must be positive' using errcode='23514'; end if;
 v_base_total:=round(v_total*v_invoice.exchange_rate,2);
 perform fp.id from public.financial_periods fp where fp.organization_id=v_invoice.organization_id
  and v_invoice.document_date between fp.start_date and fp.end_date for share;
 select count(*) into v_period_count from public.financial_periods fp where fp.organization_id=v_invoice.organization_id
  and v_invoice.document_date between fp.start_date and fp.end_date and fp.status='open';
 if v_period_count<>1 then raise exception 'Invoice date must belong to exactly one open financial period' using errcode='23514'; end if;
 select base_currency into v_base_currency from public.organizations where id=v_invoice.organization_id;
 select * into v_ar from public.chart_of_accounts where organization_id=v_invoice.organization_id and account_code='1200' and is_active and allow_posting;
 if not found then raise exception 'Accounts Receivable account 1200 is not configured' using errcode='23514'; end if;
 select * into v_revenue from public.chart_of_accounts where organization_id=v_invoice.organization_id and account_code='4100' and is_active and allow_posting;
 if not found then raise exception 'Sales Revenue account 4100 is not configured' using errcode='23514'; end if;
 select * into v_cogs_account from public.chart_of_accounts where organization_id=v_invoice.organization_id and account_code='5100' and is_active and allow_posting;
 if not found then raise exception 'Cost of Sales account 5100 is not configured' using errcode='23514'; end if;

 select coalesce(sum(a.quantity*c.unit_cost),0) into v_cogs
 from public.sales_invoice_allocations a join public.document_lines il on il.id=a.invoice_line_id
 join public.sales_delivery_costs c on c.sales_delivery_line_id=a.delivery_line_id
 where il.document_id=p_invoice_id;

 v_number:='SI-JV-'||v_invoice.document_number;
 insert into public.journals(organization_id,branch_id,journal_number,journal_date,description,status,created_by)
 values(v_invoice.organization_id,v_invoice.branch_id,v_number,v_invoice.document_date,'Sales invoice '||v_invoice.document_number,'draft',auth.uid())
 returning id into v_journal_id;
 insert into public.journal_lines(journal_id,account_code,account_id,description,debit,credit,currency_code,exchange_rate)
 values(v_journal_id,v_ar.account_code,v_ar.id,'Accounts receivable',v_base_total,0,v_base_currency,1),
       (v_journal_id,v_revenue.account_code,v_revenue.id,'Sales revenue',0,v_base_total,v_base_currency,1);

 if v_cogs>0 then
  insert into public.journal_lines(journal_id,account_code,account_id,description,debit,credit,currency_code,exchange_rate)
  values(v_journal_id,v_cogs_account.account_code,v_cogs_account.id,'Cost of goods sold',v_cogs,0,v_base_currency,1);
  for v_row in
   select case p.product_kind when 'finished_good' then '1320' when 'purchased_good' then '1330' else '1300' end as account_code,
    sum(a.quantity*c.unit_cost) as amount
   from public.sales_invoice_allocations a join public.document_lines il on il.id=a.invoice_line_id
   join public.sales_delivery_lines dl on dl.id=a.delivery_line_id
   join public.document_lines ol on ol.id=dl.sales_order_line_id
   join public.products p on p.id=ol.product_id
   join public.sales_delivery_costs c on c.sales_delivery_line_id=a.delivery_line_id
   where il.document_id=p_invoice_id group by 1
  loop
   select * into v_inv_account from public.chart_of_accounts where organization_id=v_invoice.organization_id
    and account_code=v_row.account_code and is_active and allow_posting;
   if not found then raise exception 'Inventory account % is not configured',v_row.account_code using errcode='23514'; end if;
   insert into public.journal_lines(journal_id,account_code,account_id,description,debit,credit,currency_code,exchange_rate)
   values(v_journal_id,v_inv_account.account_code,v_inv_account.id,'Inventory issued',0,v_row.amount,v_base_currency,1);
  end loop;
 end if;

 perform private.post_journal_impl(v_journal_id);
 update public.documents set status='posted' where id=p_invoice_id;
 update public.sales_invoices set journal_id=v_journal_id,posted_at=now() where document_id=p_invoice_id;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,before_data,after_data)
 values(v_invoice.organization_id,v_invoice.branch_id,auth.uid(),'sales_invoice.posted','documents',p_invoice_id,
 jsonb_build_object('status','draft'),jsonb_build_object('status','posted','journal_id',v_journal_id,'total',v_total));
end $$;

create or replace function public.post_sales_invoice(p_invoice_id uuid)
returns void language sql set search_path=public,private,pg_temp as $$ select private.post_sales_invoice_impl(p_invoice_id); $$;

revoke all on function private.create_sales_invoice_draft_impl(uuid,text,date,jsonb) from public,anon;
revoke all on function private.post_sales_invoice_impl(uuid) from public,anon;
grant execute on function private.create_sales_invoice_draft_impl(uuid,text,date,jsonb) to authenticated;
grant execute on function private.post_sales_invoice_impl(uuid) to authenticated;
revoke all on function public.create_sales_invoice_draft(uuid,text,date,jsonb) from public,anon;
revoke all on function public.post_sales_invoice(uuid) from public,anon;
grant execute on function public.create_sales_invoice_draft(uuid,text,date,jsonb) to authenticated;
grant execute on function public.post_sales_invoice(uuid) to authenticated;