drop policy if exists sales_invoice_allocations_select on public.sales_invoice_allocations;
create policy sales_invoice_allocations_select on public.sales_invoice_allocations for select to authenticated using(
 exists(select 1 from public.document_lines il join public.documents d on d.id=il.document_id
 where il.id=sales_invoice_allocations.invoice_line_id and
 (private.has_permission('sales.view',d.branch_id) or private.has_permission('sales.create',d.branch_id) or private.has_permission('sales.post',d.branch_id))));
drop policy if exists sales_invoices_select on public.sales_invoices;
create policy sales_invoices_select on public.sales_invoices for select to authenticated using(
 exists(select 1 from public.documents d where d.id=sales_invoices.document_id and
 (private.has_permission('sales.view',d.branch_id) or private.has_permission('sales.create',d.branch_id) or private.has_permission('sales.post',d.branch_id))));
CREATE OR REPLACE FUNCTION private.post_sales_invoice_impl(p_invoice_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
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
 if not found then raise exception 'Sales invoice metadata is missing' using errcode='23514'; end if;
 select * into v_order from public.documents where id=v_meta.sales_order_id and document_type='sales_order';
 if not found then raise exception 'Source sales order not found' using errcode='P0002'; end if;
 if not exists(select 1 from public.sales_invoice_allocations a join public.document_lines il on il.id=a.invoice_line_id where il.document_id=p_invoice_id) then
  raise exception 'Sales invoice has no delivery allocations' using errcode='23514'; end if;
 if exists(
  select 1 from public.sales_invoice_allocations a join public.document_lines il on il.id=a.invoice_line_id
  join public.sales_delivery_lines dl on dl.id=a.delivery_line_id join public.sales_deliveries sd on sd.id=dl.delivery_id
  where il.document_id=p_invoice_id and (sd.status<>'posted' or sd.sales_order_id<>v_meta.sales_order_id)
 ) then raise exception 'Invoice contains a non-posted or unrelated delivery allocation' using errcode='23514'; end if;
 if exists(
  select 1 from (
   select a.delivery_line_id,sum(a.quantity) as invoiced_quantity
   from public.sales_invoice_allocations a
   join public.document_lines il on il.id=a.invoice_line_id
   join public.documents inv on inv.id=il.document_id
   where inv.status in ('draft','posted')
   group by a.delivery_line_id
  ) totals
  join public.sales_delivery_lines dl on dl.id=totals.delivery_line_id
  where totals.invoiced_quantity>dl.quantity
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
   join public.sales_delivery_lines dl on dl.id=a.delivery_line_id join public.document_lines ol on ol.id=dl.sales_order_line_id
   join public.products p on p.id=ol.product_id join public.sales_delivery_costs c on c.sales_delivery_line_id=a.delivery_line_id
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
end $function$

