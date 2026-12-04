create table public.purchase_invoices(
 document_id uuid primary key references public.documents(id) on delete cascade,
 purchase_order_id uuid not null references public.documents(id),
 journal_id uuid references public.journals(id),posted_at timestamptz,created_at timestamptz not null default now()
);
create table public.purchase_invoice_allocations(
 id uuid primary key default gen_random_uuid(),invoice_line_id uuid not null references public.document_lines(id) on delete cascade,
 receipt_line_id uuid not null references public.purchase_receipt_lines(id),quantity numeric not null check(quantity>0),
 created_at timestamptz not null default now()
);
create index purchase_invoices_order_idx on public.purchase_invoices(purchase_order_id);
create index purchase_invoice_alloc_receipt_idx on public.purchase_invoice_allocations(receipt_line_id);
alter table public.purchase_invoices enable row level security;
alter table public.purchase_invoice_allocations enable row level security;
create policy purchase_invoices_select on public.purchase_invoices for select to authenticated using(
 exists(select 1 from public.documents d where d.id=purchase_invoices.document_id and
 (private.has_permission('purchases.view',d.branch_id) or private.has_permission('purchases.create',d.branch_id) or private.has_permission('purchases.post',d.branch_id))));
create policy purchase_invoice_allocations_select on public.purchase_invoice_allocations for select to authenticated using(
 exists(select 1 from public.document_lines il join public.documents d on d.id=il.document_id
 where il.id=purchase_invoice_allocations.invoice_line_id and
 (private.has_permission('purchases.view',d.branch_id) or private.has_permission('purchases.create',d.branch_id) or private.has_permission('purchases.post',d.branch_id))));
revoke all privileges on table public.purchase_invoices,public.purchase_invoice_allocations from public,anon,authenticated;
grant select on table public.purchase_invoices,public.purchase_invoice_allocations to authenticated;
drop policy if exists documents_insert on public.documents;
create policy documents_insert on public.documents for insert to authenticated with check(status='draft' and (
 (document_type=any(array['sales'::text,'sales_order'::text,'sales_return'::text]) and private.has_permission('sales.create',branch_id))
 or (document_type=any(array['purchase'::text,'purchase_order'::text,'purchase_return'::text]) and private.has_permission('purchases.create',branch_id))
));
drop policy if exists document_lines_insert on public.document_lines;
create policy document_lines_insert on public.document_lines for insert to authenticated with check(exists(select 1 from public.documents d where d.id=document_id and d.status='draft' and (
 (d.document_type=any(array['sales'::text,'sales_order'::text,'sales_return'::text]) and private.has_permission('sales.create',d.branch_id))
 or (d.document_type=any(array['purchase'::text,'purchase_order'::text,'purchase_return'::text]) and private.has_permission('purchases.create',d.branch_id))
)));
drop policy if exists documents_update_draft on public.documents;
create policy documents_update_draft on public.documents for update to authenticated using(status='draft' and (
 (document_type=any(array['sales'::text,'sales_order'::text,'sales_return'::text]) and private.has_permission('sales.create',branch_id))
 or (document_type=any(array['purchase'::text,'purchase_order'::text,'purchase_return'::text]) and private.has_permission('purchases.create',branch_id))
)) with check(status='draft' and (
 (document_type=any(array['sales'::text,'sales_order'::text,'sales_return'::text]) and private.has_permission('sales.create',branch_id))
 or (document_type=any(array['purchase'::text,'purchase_order'::text,'purchase_return'::text]) and private.has_permission('purchases.create',branch_id))
));
drop policy if exists document_lines_update on public.document_lines;
create policy document_lines_update on public.document_lines for update to authenticated using(exists(select 1 from public.documents d where d.id=document_id and d.status='draft' and (
 (d.document_type=any(array['sales'::text,'sales_order'::text,'sales_return'::text]) and private.has_permission('sales.create',d.branch_id))
 or (d.document_type=any(array['purchase'::text,'purchase_order'::text,'purchase_return'::text]) and private.has_permission('purchases.create',d.branch_id))
))) with check(exists(select 1 from public.documents d where d.id=document_id and d.status='draft' and (
 (d.document_type=any(array['sales'::text,'sales_order'::text,'sales_return'::text]) and private.has_permission('sales.create',d.branch_id))
 or (d.document_type=any(array['purchase'::text,'purchase_order'::text,'purchase_return'::text]) and private.has_permission('purchases.create',d.branch_id))
)));
CREATE OR REPLACE FUNCTION private.create_purchase_invoice_draft_impl(p_purchase_order_id uuid, p_invoice_number text, p_invoice_date date, p_allocations jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
declare v_order public.documents%rowtype; v_invoice_id uuid; v_alloc jsonb; v_receipt_line public.purchase_receipt_lines%rowtype;
 v_receipt public.purchase_receipts%rowtype; v_order_line public.document_lines%rowtype;
 v_qty numeric; v_invoiced numeric; v_discount numeric; v_invoice_line_id uuid;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select * into v_order from public.documents where id=p_purchase_order_id for update;
 if not found or v_order.document_type<>'purchase_order' then raise exception 'Purchase order not found' using errcode='P0002'; end if;
 if not private.has_permission('purchases.create',v_order.branch_id) then raise exception 'You do not have permission to create supplier invoices' using errcode='42501'; end if;
 if v_order.status not in ('partially_received','received') then raise exception 'Purchase order must have posted receipts before invoicing' using errcode='22023'; end if;
 if nullif(trim(p_invoice_number),'') is null then raise exception 'Supplier invoice number is required' using errcode='22023'; end if;
 if jsonb_typeof(coalesce(p_allocations,'[]'::jsonb))<>'array' or jsonb_array_length(coalesce(p_allocations,'[]'::jsonb))=0 then
  raise exception 'At least one accepted receipt allocation is required' using errcode='22023'; end if;
 insert into public.documents(organization_id,branch_id,document_type,document_number,document_date,party_id,currency_code,exchange_rate,status,notes,created_by)
 values(v_order.organization_id,v_order.branch_id,'purchase_invoice',upper(trim(p_invoice_number)),p_invoice_date,
  v_order.party_id,v_order.currency_code,v_order.exchange_rate,'draft','Invoice against purchase order '||v_order.document_number,auth.uid())
 returning id into v_invoice_id;
 insert into public.purchase_invoices(document_id,purchase_order_id) values(v_invoice_id,p_purchase_order_id);
 for v_alloc in select value from jsonb_array_elements(p_allocations) loop
  v_qty:=coalesce((v_alloc->>'quantity')::numeric,0);
  if v_qty<=0 or nullif(v_alloc->>'receipt_line_id','') is null then raise exception 'Supplier invoice allocation is invalid' using errcode='22023'; end if;
  select * into v_receipt_line from public.purchase_receipt_lines where id=(v_alloc->>'receipt_line_id')::uuid;
  if not found then raise exception 'Purchase receipt line not found' using errcode='P0002'; end if;
  select * into v_receipt from public.purchase_receipts where id=v_receipt_line.receipt_id;
  if v_receipt.status<>'posted' or v_receipt.purchase_order_id<>p_purchase_order_id then
   raise exception 'Only posted receipts from the selected purchase order can be invoiced' using errcode='22023'; end if;
  if v_qty>v_receipt_line.accepted_quantity then raise exception 'Invoice quantity exceeds accepted receipt quantity' using errcode='23514'; end if;
  select * into v_order_line from public.document_lines where id=v_receipt_line.purchase_order_line_id;
  select coalesce(sum(a.quantity),0) into v_invoiced
  from public.purchase_invoice_allocations a join public.document_lines il on il.id=a.invoice_line_id
  join public.documents inv on inv.id=il.document_id
  where a.receipt_line_id=v_receipt_line.id and inv.status in ('draft','posted');
  if v_invoiced+v_qty>v_receipt_line.accepted_quantity then raise exception 'Invoice quantity exceeds uninvoiced accepted quantity' using errcode='23514'; end if;
  v_discount:=case when v_order_line.quantity>0 then round(v_order_line.discount_amount*v_qty/v_order_line.quantity,2) else 0 end;
  insert into public.document_lines(document_id,product_id,variant_id,quantity,unit_price,discount_amount,line_total)
  values(v_invoice_id,v_receipt_line.product_id,v_receipt_line.variant_id,v_qty,v_order_line.unit_price,v_discount,
   greatest(0,v_qty*v_order_line.unit_price-v_discount)) returning id into v_invoice_line_id;
  insert into public.purchase_invoice_allocations(invoice_line_id,receipt_line_id,quantity)
  values(v_invoice_line_id,v_receipt_line.id,v_qty);
 end loop;
 return v_invoice_id;
end $function$

CREATE OR REPLACE FUNCTION public.create_purchase_invoice_draft(p_purchase_order_id uuid, p_invoice_number text, p_invoice_date date, p_allocations jsonb)
 RETURNS uuid
 LANGUAGE sql
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
 select private.create_purchase_invoice_draft_impl(p_purchase_order_id,p_invoice_number,p_invoice_date,p_allocations);
$function$

CREATE OR REPLACE FUNCTION private.post_purchase_invoice_impl(p_invoice_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
declare
 v_invoice public.documents%rowtype; v_meta public.purchase_invoices%rowtype; v_total numeric; v_base_total numeric;
 v_inventory_cost numeric; v_period_count integer; v_journal_id uuid; v_base_currency text; v_ap public.chart_of_accounts%rowtype;
 v_inv public.chart_of_accounts%rowtype; v_row record;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select * into v_invoice from public.documents where id=p_invoice_id and document_type='purchase_invoice' for update;
 if not found then raise exception 'Supplier invoice not found' using errcode='P0002'; end if;
 if v_invoice.status<>'draft' then raise exception 'Only draft supplier invoices can be posted' using errcode='22023'; end if;
 if not private.has_permission('purchases.post',v_invoice.branch_id) or not private.has_permission('accounting.journal.post',v_invoice.branch_id) then
  raise exception 'You do not have permission to post supplier invoices' using errcode='42501'; end if;
 select * into v_meta from public.purchase_invoices where document_id=p_invoice_id for update;
 if not found then raise exception 'Supplier invoice metadata is missing' using errcode='23514'; end if;
 if not exists(select 1 from public.purchase_invoice_allocations a join public.document_lines il on il.id=a.invoice_line_id where il.document_id=p_invoice_id) then
  raise exception 'Supplier invoice has no receipt allocations' using errcode='23514'; end if;
 if exists(
  select 1 from (
   select a.receipt_line_id,sum(a.quantity) as invoiced_quantity
   from public.purchase_invoice_allocations a join public.document_lines il on il.id=a.invoice_line_id
   join public.documents inv on inv.id=il.document_id where inv.status in ('draft','posted')
   group by a.receipt_line_id
  ) totals join public.purchase_receipt_lines rl on rl.id=totals.receipt_line_id
  where totals.invoiced_quantity>rl.accepted_quantity
 ) then raise exception 'Invoiced quantity exceeds accepted receipt quantity' using errcode='23514'; end if;
 select coalesce(sum(line_total),0) into v_total from public.document_lines where document_id=p_invoice_id;
 if v_total<=0 then raise exception 'Supplier invoice total must be positive' using errcode='23514'; end if;
 v_base_total:=round(v_total*v_invoice.exchange_rate,2);
 select coalesce(sum(a.quantity*rl.conversion_to_base*rl.unit_cost),0) into v_inventory_cost
 from public.purchase_invoice_allocations a join public.document_lines il on il.id=a.invoice_line_id
 join public.purchase_receipt_lines rl on rl.id=a.receipt_line_id where il.document_id=p_invoice_id;
 if abs(v_base_total-v_inventory_cost)>0.02 then
  raise exception 'Supplier invoice value differs from accepted receipt cost; resolve purchase price variance before posting' using errcode='23514'; end if;
 perform fp.id from public.financial_periods fp where fp.organization_id=v_invoice.organization_id
  and v_invoice.document_date between fp.start_date and fp.end_date for share;
 select count(*) into v_period_count from public.financial_periods fp where fp.organization_id=v_invoice.organization_id
  and v_invoice.document_date between fp.start_date and fp.end_date and fp.status='open';
 if v_period_count<>1 then raise exception 'Invoice date must belong to exactly one open financial period' using errcode='23514'; end if;
 select base_currency into v_base_currency from public.organizations where id=v_invoice.organization_id;
 select * into v_ap from public.chart_of_accounts where organization_id=v_invoice.organization_id and account_code='2100' and is_active and allow_posting;
 if not found then raise exception 'Accounts Payable account 2100 is not configured' using errcode='23514'; end if;
 insert into public.journals(organization_id,branch_id,journal_number,journal_date,description,status,created_by)
 values(v_invoice.organization_id,v_invoice.branch_id,'PI-JV-'||v_invoice.document_number,v_invoice.document_date,
  'Supplier invoice '||v_invoice.document_number,'draft',auth.uid()) returning id into v_journal_id;
 for v_row in
  select case p.product_kind when 'finished_good' then '1320' when 'purchased_good' then '1330' else '1300' end as account_code,
   sum(a.quantity*rl.conversion_to_base*rl.unit_cost) as amount
  from public.purchase_invoice_allocations a join public.document_lines il on il.id=a.invoice_line_id
  join public.purchase_receipt_lines rl on rl.id=a.receipt_line_id join public.products p on p.id=rl.product_id
  where il.document_id=p_invoice_id group by 1
 loop
  select * into v_inv from public.chart_of_accounts where organization_id=v_invoice.organization_id
   and account_code=v_row.account_code and is_active and allow_posting;
  if not found then raise exception 'Inventory account % is not configured',v_row.account_code using errcode='23514'; end if;
  insert into public.journal_lines(journal_id,account_code,account_id,description,debit,credit,currency_code,exchange_rate)
  values(v_journal_id,v_inv.account_code,v_inv.id,'Accepted inventory received',v_row.amount,0,v_base_currency,1);
 end loop;
 insert into public.journal_lines(journal_id,account_code,account_id,description,debit,credit,currency_code,exchange_rate)
 values(v_journal_id,v_ap.account_code,v_ap.id,'Accounts payable',0,v_base_total,v_base_currency,1);
 perform private.post_journal_impl(v_journal_id);
 update public.documents set status='posted' where id=p_invoice_id;
 update public.purchase_invoices set journal_id=v_journal_id,posted_at=now() where document_id=p_invoice_id;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,before_data,after_data)
 values(v_invoice.organization_id,v_invoice.branch_id,auth.uid(),'purchase_invoice.posted','documents',p_invoice_id,
 jsonb_build_object('status','draft'),jsonb_build_object('status','posted','journal_id',v_journal_id,'total',v_total));
end $function$

CREATE OR REPLACE FUNCTION public.post_purchase_invoice(p_invoice_id uuid)
 RETURNS void
 LANGUAGE sql
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$ select private.post_purchase_invoice_impl(p_invoice_id); $function$

CREATE OR REPLACE FUNCTION private.cancel_purchase_invoice_impl(p_invoice_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
declare v_invoice public.documents%rowtype; v_meta public.purchase_invoices%rowtype;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select * into v_invoice from public.documents where id=p_invoice_id and document_type='purchase_invoice' for update;
 if not found then raise exception 'Supplier invoice not found' using errcode='P0002'; end if;
 if not private.has_permission('purchases.create',v_invoice.branch_id) then raise exception 'You do not have permission to cancel this supplier invoice' using errcode='42501'; end if;
 if v_invoice.status<>'draft' then raise exception 'Only draft supplier invoices can be cancelled' using errcode='22023'; end if;
 select * into v_meta from public.purchase_invoices where document_id=p_invoice_id for update;
 perform 1 from public.documents where id=v_meta.purchase_order_id for update;
 update public.documents set status='cancelled' where id=p_invoice_id;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,before_data,after_data)
 values(v_invoice.organization_id,v_invoice.branch_id,auth.uid(),'purchase_invoice.cancelled','documents',p_invoice_id,
 jsonb_build_object('status','draft'),jsonb_build_object('status','cancelled'));
end $function$

CREATE OR REPLACE FUNCTION public.cancel_purchase_invoice(p_invoice_id uuid)
 RETURNS void
 LANGUAGE sql
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$ select private.cancel_purchase_invoice_impl(p_invoice_id); $function$

revoke all on function private.create_purchase_invoice_draft_impl(uuid,text,date,jsonb) from public,anon;
revoke all on function private.post_purchase_invoice_impl(uuid) from public,anon;
revoke all on function private.cancel_purchase_invoice_impl(uuid) from public,anon;
grant execute on function private.create_purchase_invoice_draft_impl(uuid,text,date,jsonb) to authenticated;
grant execute on function private.post_purchase_invoice_impl(uuid) to authenticated;
grant execute on function private.cancel_purchase_invoice_impl(uuid) to authenticated;
revoke all on function public.create_purchase_invoice_draft(uuid,text,date,jsonb) from public,anon;
revoke all on function public.post_purchase_invoice(uuid) from public,anon;
revoke all on function public.cancel_purchase_invoice(uuid) from public,anon;
grant execute on function public.create_purchase_invoice_draft(uuid,text,date,jsonb) to authenticated;
grant execute on function public.post_purchase_invoice(uuid) to authenticated;
grant execute on function public.cancel_purchase_invoice(uuid) to authenticated;
