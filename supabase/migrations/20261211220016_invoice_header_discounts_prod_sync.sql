-- RECOVERY NOTE: Original prod_sync-named source was absent from accessible Git history.
-- Reconstructed from the semantically equivalent reviewed source 20261212150000_invoice_header_discounts.sql on delivery-audit-fixes-20261219.
-- Live Test schema was checked for the resulting columns, functions and views.
-- Do not replay this historical migration; Test already records it as applied.

-- Invoice header discounts (Manager-style): discounts on the whole invoice,
-- applied after line discounts, shown as their own totals-section line.
--
-- * documents.header_discount_amount (document currency, authoritative) and
--   header_discount_rate (the entered %, informational) are added to every
--   header; existing rows default to 0, so posted history is untouched.
-- * Direct one-step invoices accept p_header_discount_amount. For purchases
--   the discount is spread proportionally into accepted-line unit costs at
--   creation time, so inventory is valued net of the discount (the invariant
--   purchase posting already enforced: inventory cost == payable).
-- * Sales posting grosses revenue up when a Sales Discounts Given account
--   (4110) exists: Cr revenue at gross, Dr 4110 for line+header discounts,
--   Dr AR for the net. If 4110 is missing it falls back to today's net
--   revenue posting. Purchase posting credits any remaining difference
--   (e.g. header discount added to a draft later, or order-based invoices)
--   to Purchase Discounts Received (4910) so the journal always balances.
-- * Draft header discounts can be changed through set_invoice_header_discount
--   (drafts only). Posted invoices keep their discount immutable; the
--   edit-posted workflows do not touch it.
-- * private.sales_party_credit_exposure now subtracts the header discount so
--   credit-limit checks use the net receivable.

begin;

alter table public.documents
  add column if not exists header_discount_amount numeric(20,4) not null default 0
    check (header_discount_amount >= 0);
alter table public.documents
  add column if not exists header_discount_rate numeric(10,4) not null default 0
    check (header_discount_rate >= 0 and header_discount_rate <= 100);

-- Sales Discounts Given (contra revenue, debit normal, sibling of 4200).
insert into public.chart_of_accounts(
  organization_id,parent_account_id,account_code,name_ar,name_en,
  account_type,normal_balance,allow_posting,is_active
)
select t.organization_id,t.parent_account_id,'4110',
  'خصومات مسموح بها','Sales Discounts Given','revenue','debit',true,true
from public.chart_of_accounts t
where t.account_code='4100'
  and not exists(select 1 from public.chart_of_accounts x
    where x.organization_id=t.organization_id and x.account_code='4110');

-- Purchase Discounts Received (other income sibling of 4900).
insert into public.chart_of_accounts(
  organization_id,parent_account_id,account_code,name_ar,name_en,
  account_type,normal_balance,allow_posting,is_active
)
select t.organization_id,t.parent_account_id,'4910',
  'خصومات مشتريات مكتسبة','Purchase Discounts Received','revenue','credit',true,true
from public.chart_of_accounts t
where t.account_code='4900'
  and not exists(select 1 from public.chart_of_accounts x
    where x.organization_id=t.organization_id and x.account_code='4910');

-- The 10-argument one-step signatures are dropped because adding
-- p_header_discount_amount would otherwise create an ambiguous overload
-- (same pattern as 20261209090000).
drop function if exists public.create_sales_invoice_one_step(uuid,uuid,uuid,uuid,text,date,text,numeric,jsonb,boolean);
drop function if exists private.create_sales_invoice_one_step_impl(uuid,uuid,uuid,uuid,text,date,text,numeric,jsonb,boolean);
drop function if exists public.create_purchase_invoice_one_step(uuid,uuid,uuid,uuid,text,date,text,numeric,jsonb,boolean);
drop function if exists private.create_purchase_invoice_one_step_impl(uuid,uuid,uuid,uuid,text,date,text,numeric,jsonb,boolean);

-- ---------------------------------------------------------------------------
-- Sales: direct one-step invoice (+ header discount)
-- Body copied from 20261209090000 with the header-discount additions marked.
-- ---------------------------------------------------------------------------
create or replace function private.create_sales_invoice_one_step_impl(
  p_organization_id uuid,
  p_branch_id uuid,
  p_party_id uuid,
  p_warehouse_id uuid,
  p_invoice_number text,
  p_invoice_date date,
  p_currency_code text,
  p_exchange_rate numeric,
  p_lines jsonb,
  p_auto_stock_effect boolean default true,
  p_header_discount_amount numeric default 0
) returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_invoice_id uuid;
  v_line jsonb;
  v_product public.products%rowtype;
  v_party public.parties%rowtype;
  v_warehouse public.warehouses%rowtype;
  v_line_id uuid;
  v_quantity numeric;
  v_unit_code text;
  v_conversion numeric;
  v_price numeric;
  v_discount numeric;
  v_line_total numeric;
  v_total numeric := 0;
  v_auto_stock boolean := coalesce(p_auto_stock_effect,true);
  v_header_discount numeric := round(coalesce(p_header_discount_amount,0),2);
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
  if not exists (
    select 1 from public.branches b
    where b.id=p_branch_id and b.organization_id=p_organization_id
  ) then raise exception 'Branch does not belong to organization' using errcode='22023'; end if;
  if not private.has_permission('sales.create',p_branch_id) then
    raise exception 'Sales create permission is required' using errcode='42501';
  end if;
  if v_auto_stock and (
       not private.has_permission('sales.post',p_branch_id)
       or not private.has_permission('inventory.move',p_branch_id)
       or not private.has_permission('accounting.journal.post',p_branch_id)
     ) then
    raise exception 'Sales post, inventory movement and journal posting permissions are required when stock effect is enabled' using errcode='42501';
  end if;
  if nullif(trim(p_invoice_number),'') is null or p_invoice_date is null
     or p_exchange_rate is null or p_exchange_rate <= 0
     or length(trim(coalesce(p_currency_code,''))) <> 3 then
    raise exception 'Sales invoice header is invalid' using errcode='22023';
  end if;
  if v_header_discount < 0 then raise exception 'Sales invoice header discount is invalid' using errcode='22023'; end if;
  select * into v_party from public.parties
  where id=p_party_id and organization_id=p_organization_id and is_active
    and party_kind in ('customer','both');
  if not found then raise exception 'Select an active customer in this organization' using errcode='22023'; end if;
  select * into v_warehouse from public.warehouses
  where id=p_warehouse_id and branch_id=p_branch_id and is_active;
  if not found then raise exception 'Select an active warehouse in this branch' using errcode='22023'; end if;
  if not exists(select 1 from public.currencies where code=upper(p_currency_code) and is_active) then
    raise exception 'Invoice currency is not active' using errcode='22023';
  end if;
  if jsonb_typeof(coalesce(p_lines,'[]'::jsonb)) <> 'array'
     or jsonb_array_length(coalesce(p_lines,'[]'::jsonb)) = 0 then
    raise exception 'At least one sales invoice line is required' using errcode='22023';
  end if;

  insert into public.documents(
    organization_id,branch_id,document_type,document_number,document_date,
    party_id,currency_code,exchange_rate,status,notes,created_by,header_discount_amount
  ) values (
    p_organization_id,p_branch_id,'sales_invoice',upper(trim(p_invoice_number)),p_invoice_date,
    p_party_id,upper(p_currency_code),p_exchange_rate,'draft',
    case when v_auto_stock then 'Direct sales invoice' else 'Direct sales invoice (draft, no stock effect)' end,
    auth.uid(),v_header_discount
  ) returning id into v_invoice_id;

  insert into public.sales_invoices(document_id,sales_order_id,warehouse_id)
  values(v_invoice_id,null,p_warehouse_id);

  for v_line in select value from jsonb_array_elements(p_lines) loop
    v_quantity := coalesce((v_line->>'quantity')::numeric,0);
    v_price := coalesce((v_line->>'unit_price')::numeric,0);
    v_discount := coalesce((v_line->>'discount_amount')::numeric,0);
    if v_quantity <= 0 or v_price < 0 or v_discount < 0 or v_discount > v_quantity*v_price then
      raise exception 'Sales invoice line quantity, price or discount is invalid' using errcode='22023';
    end if;

    select * into v_product from public.products
    where id=(v_line->>'product_id')::uuid
      and organization_id=p_organization_id and is_active;
    if not found then raise exception 'Sales invoice contains an inactive or unrelated product' using errcode='22023'; end if;
    v_unit_code := coalesce(nullif(trim(v_line->>'unit_code'),''),v_product.base_unit);
    v_conversion := coalesce(nullif(v_line->>'conversion_to_base','')::numeric,1);
    if v_conversion <= 0 or v_unit_code is null then
      raise exception 'Sales invoice unit conversion is invalid' using errcode='22023';
    end if;
    if v_unit_code = v_product.base_unit then
      if v_conversion <> 1 then raise exception 'Base unit conversion must equal one' using errcode='22023'; end if;
    elsif not exists (
      select 1 from public.product_units pu
      where pu.product_id=v_product.id and pu.unit_code=v_unit_code
        and pu.is_sales_unit and pu.conversion_to_base=v_conversion
    ) then raise exception 'Selected unit is not configured as a sales unit for this product' using errcode='22023';
    end if;

    if nullif(v_line->>'variant_id','') is not null and not exists (
      select 1 from public.product_variants pv
      where pv.id=(v_line->>'variant_id')::uuid and pv.product_id=v_product.id
    ) then raise exception 'Sales invoice variant does not belong to its product' using errcode='22023'; end if;

    v_line_total := round(v_quantity*v_price-v_discount,2);
    v_total := v_total+v_line_total;
    insert into public.document_lines(
      document_id,product_id,variant_id,quantity,unit_price,discount_amount,line_total,unit_code,conversion_to_base
    ) values (
      v_invoice_id,v_product.id,nullif(v_line->>'variant_id','')::uuid,
      v_quantity,v_price,v_discount,v_line_total,v_unit_code,v_conversion
    ) returning id into v_line_id;

    insert into public.sales_invoice_allocations(invoice_line_id,delivery_line_id,quantity)
    values(v_line_id,null,v_quantity);
  end loop;

  if v_total <= 0 then raise exception 'Sales invoice total must be positive' using errcode='23514'; end if;
  if v_header_discount >= v_total then
    raise exception 'Sales invoice header discount must be less than the subtotal after line discounts' using errcode='23514';
  end if;
  if v_auto_stock then
    perform private.post_sales_invoice_impl(v_invoice_id);
  end if;
  return v_invoice_id;
end
$function$;

-- ---------------------------------------------------------------------------
-- Purchase: direct one-step supplier invoice (+ header discount spread into
-- accepted-line unit costs so inventory stays valued net of the discount)
-- Body copied from 20261209090000 with the header-discount additions marked.
-- ---------------------------------------------------------------------------
create or replace function private.create_purchase_invoice_one_step_impl(
  p_organization_id uuid,
  p_branch_id uuid,
  p_party_id uuid,
  p_warehouse_id uuid,
  p_invoice_number text,
  p_invoice_date date,
  p_currency_code text,
  p_exchange_rate numeric,
  p_lines jsonb,
  p_auto_stock_effect boolean default true,
  p_header_discount_amount numeric default 0
) returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_invoice_id uuid;
  v_line jsonb;
  v_product public.products%rowtype;
  v_party public.parties%rowtype;
  v_warehouse public.warehouses%rowtype;
  v_line_id uuid;
  v_received numeric;
  v_accepted numeric;
  v_rejected numeric;
  v_price numeric;
  v_discount numeric;
  v_accepted_discount numeric;
  v_line_total numeric;
  v_unit_cost numeric;
  v_unit_code text;
  v_conversion numeric;
  v_total numeric := 0;
  v_auto_stock boolean := coalesce(p_auto_stock_effect,true);
  v_header_discount numeric := round(coalesce(p_header_discount_amount,0),2);
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
  if not exists (
    select 1 from public.branches b
    where b.id=p_branch_id and b.organization_id=p_organization_id
  ) then raise exception 'Branch does not belong to organization' using errcode='22023'; end if;
  if not private.has_permission('purchases.create',p_branch_id) then
    raise exception 'Purchase create permission is required' using errcode='42501';
  end if;
  if v_auto_stock and (
       not private.has_permission('purchases.post',p_branch_id)
       or not private.has_permission('inventory.move',p_branch_id)
       or not private.has_permission('accounting.journal.post',p_branch_id)
     ) then
    raise exception 'Purchase post, inventory movement and journal posting permissions are required when stock effect is enabled' using errcode='42501';
  end if;
  if nullif(trim(p_invoice_number),'') is null or p_invoice_date is null
     or p_exchange_rate is null or p_exchange_rate <= 0
     or length(trim(coalesce(p_currency_code,''))) <> 3 then
    raise exception 'Purchase invoice header is invalid' using errcode='22023';
  end if;
  if v_header_discount < 0 then raise exception 'Purchase invoice header discount is invalid' using errcode='22023'; end if;
  select * into v_party from public.parties
  where id=p_party_id and organization_id=p_organization_id and is_active
    and party_kind in ('supplier','both','subcontractor');
  if not found then raise exception 'Select an active supplier in this organization' using errcode='22023'; end if;
  select * into v_warehouse from public.warehouses
  where id=p_warehouse_id and branch_id=p_branch_id and is_active;
  if not found then raise exception 'Select an active receiving warehouse in this branch' using errcode='22023'; end if;
  if not exists(select 1 from public.currencies where code=upper(p_currency_code) and is_active) then
    raise exception 'Invoice currency is not active' using errcode='22023';
  end if;
  if jsonb_typeof(coalesce(p_lines,'[]'::jsonb)) <> 'array'
     or jsonb_array_length(coalesce(p_lines,'[]'::jsonb)) = 0 then
    raise exception 'At least one purchase invoice line is required' using errcode='22023';
  end if;

  insert into public.documents(
    organization_id,branch_id,document_type,document_number,document_date,
    party_id,currency_code,exchange_rate,status,notes,created_by,header_discount_amount
  ) values (
    p_organization_id,p_branch_id,'purchase_invoice',upper(trim(p_invoice_number)),p_invoice_date,
    p_party_id,upper(p_currency_code),p_exchange_rate,'draft',
    case when v_auto_stock then 'Direct purchase invoice' else 'Direct purchase invoice (draft, no stock effect)' end,
    auth.uid(),v_header_discount
  ) returning id into v_invoice_id;

  insert into public.purchase_invoices(document_id,purchase_order_id,warehouse_id)
  values(v_invoice_id,null,p_warehouse_id);

  for v_line in select value from jsonb_array_elements(p_lines) loop
    v_received := coalesce((v_line->>'received_quantity')::numeric,(v_line->>'quantity')::numeric,0);
    v_accepted := coalesce((v_line->>'accepted_quantity')::numeric,v_received);
    v_rejected := coalesce((v_line->>'rejected_quantity')::numeric,0);
    v_price := coalesce((v_line->>'unit_price')::numeric,0);
    v_discount := coalesce((v_line->>'discount_amount')::numeric,0);

    if v_received <= 0 or v_accepted < 0 or v_rejected < 0
       or v_received <> v_accepted+v_rejected
       or v_price < 0 or v_discount < 0 or v_discount > v_received*v_price then
      raise exception 'Received, accepted and rejected purchase quantities or price are invalid' using errcode='22023';
    end if;
    select * into v_product from public.products
    where id=(v_line->>'product_id')::uuid
      and organization_id=p_organization_id and is_active;
    if not found then raise exception 'Purchase invoice contains an inactive or unrelated product' using errcode='22023'; end if;
    v_unit_code := coalesce(nullif(trim(v_line->>'unit_code'),''),v_product.base_unit);
    v_conversion := coalesce(nullif(v_line->>'conversion_to_base','')::numeric,1);
    if v_conversion <= 0 or v_unit_code is null then
      raise exception 'Purchase invoice unit conversion is invalid' using errcode='22023';
    end if;
    if v_unit_code = v_product.base_unit then
      if v_conversion <> 1 then raise exception 'Base unit conversion must equal one' using errcode='22023'; end if;
    elsif not exists (
      select 1 from public.product_units pu
      where pu.product_id=v_product.id and pu.unit_code=v_unit_code
        and pu.is_purchase_unit and pu.conversion_to_base=v_conversion
    ) then raise exception 'Selected unit is not configured as a purchase unit for this product' using errcode='22023';
    end if;

    if nullif(v_line->>'variant_id','') is not null and not exists (
      select 1 from public.product_variants pv
      where pv.id=(v_line->>'variant_id')::uuid and pv.product_id=v_product.id
    ) then raise exception 'Purchase invoice variant does not belong to its product' using errcode='22023'; end if;

    if v_accepted > 0 then
      v_accepted_discount := round(v_discount*v_accepted/v_received,2);
      v_line_total := round(v_accepted*v_price-v_accepted_discount,2);
      if v_line_total <= 0 then raise exception 'Accepted purchase line value must be positive' using errcode='23514'; end if;
      v_unit_cost := round((v_line_total/(v_accepted*v_conversion))*p_exchange_rate,6);
      insert into public.document_lines(
        document_id,product_id,variant_id,quantity,unit_price,discount_amount,line_total,
        received_quantity,accepted_quantity,rejected_quantity,unit_code,conversion_to_base
      ) values (
        v_invoice_id,v_product.id,nullif(v_line->>'variant_id','')::uuid,
        v_accepted,v_price,v_accepted_discount,v_line_total,
        v_received,v_accepted,v_rejected,v_unit_code,v_conversion
      ) returning id into v_line_id;

      insert into public.purchase_invoice_allocations(
        invoice_line_id,receipt_line_id,quantity,unit_cost,unit_code,conversion_to_base
      ) values (
        v_line_id,null,v_accepted,v_unit_cost,v_unit_code,v_conversion
      );
      v_total := v_total+v_line_total;
    else
      -- Keep fully rejected lines visible on the invoice without creating stock or payable value.
      insert into public.document_lines(
        document_id,product_id,variant_id,quantity,unit_price,discount_amount,line_total,
        received_quantity,accepted_quantity,rejected_quantity,unit_code,conversion_to_base
      ) values (
        v_invoice_id,v_product.id,nullif(v_line->>'variant_id','')::uuid,
        v_received,v_price,0,0,v_received,0,v_rejected,v_unit_code,v_conversion
      );
    end if;
  end loop;

  if v_total <= 0 then raise exception 'Purchase invoice must contain at least one accepted item with a positive value' using errcode='23514'; end if;
  if v_header_discount >= v_total then
    raise exception 'Purchase invoice header discount must be less than the subtotal after line discounts' using errcode='23514';
  end if;
  if v_header_discount > 0 then
    -- Spread the header discount proportionally into accepted-line unit
    -- costs so stock is valued net and inventory cost equals the payable.
    update public.purchase_invoice_allocations a
    set unit_cost = round(a.unit_cost * ((v_total - v_header_discount) / v_total), 6)
    from public.document_lines il
    where il.id = a.invoice_line_id and il.document_id = v_invoice_id
      and a.unit_cost is not null;
  end if;
  if v_auto_stock then
    perform private.post_purchase_invoice_impl(v_invoice_id);
  end if;
  return v_invoice_id;
end
$function$;

-- ---------------------------------------------------------------------------
-- Public wrappers (11-argument signatures)
-- ---------------------------------------------------------------------------
create or replace function public.create_sales_invoice_one_step(
  p_organization_id uuid,p_branch_id uuid,p_party_id uuid,p_warehouse_id uuid,
  p_invoice_number text,p_invoice_date date,p_currency_code text,p_exchange_rate numeric,p_lines jsonb,
  p_auto_stock_effect boolean default true,
  p_header_discount_amount numeric default 0
) returns uuid language sql set search_path='public','private','pg_temp'
as $function$ select private.create_sales_invoice_one_step_impl($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11); $function$;

create or replace function public.create_purchase_invoice_one_step(
  p_organization_id uuid,p_branch_id uuid,p_party_id uuid,p_warehouse_id uuid,
  p_invoice_number text,p_invoice_date date,p_currency_code text,p_exchange_rate numeric,p_lines jsonb,
  p_auto_stock_effect boolean default true,
  p_header_discount_amount numeric default 0
) returns uuid language sql set search_path='public','private','pg_temp'
as $function$ select private.create_purchase_invoice_one_step_impl($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11); $function$;

revoke all on function private.create_sales_invoice_one_step_impl(uuid,uuid,uuid,uuid,text,date,text,numeric,jsonb,boolean,numeric) from public,anon;
revoke all on function private.create_purchase_invoice_one_step_impl(uuid,uuid,uuid,uuid,text,date,text,numeric,jsonb,boolean,numeric) from public,anon;
grant execute on function private.create_sales_invoice_one_step_impl(uuid,uuid,uuid,uuid,text,date,text,numeric,jsonb,boolean,numeric) to authenticated,service_role;
grant execute on function private.create_purchase_invoice_one_step_impl(uuid,uuid,uuid,uuid,text,date,text,numeric,jsonb,boolean,numeric) to authenticated,service_role;

revoke all on function public.create_sales_invoice_one_step(uuid,uuid,uuid,uuid,text,date,text,numeric,jsonb,boolean,numeric) from public,anon;
revoke all on function public.create_purchase_invoice_one_step(uuid,uuid,uuid,uuid,text,date,text,numeric,jsonb,boolean,numeric) from public,anon;
grant execute on function public.create_sales_invoice_one_step(uuid,uuid,uuid,uuid,text,date,text,numeric,jsonb,boolean,numeric) to authenticated,service_role;
grant execute on function public.create_purchase_invoice_one_step(uuid,uuid,uuid,uuid,text,date,text,numeric,jsonb,boolean,numeric) to authenticated,service_role;

-- ---------------------------------------------------------------------------
-- Credit exposure must use the net (after header discount) receivable.
-- Body copied from 20261207100000 with the header-discount subtraction.
-- ---------------------------------------------------------------------------
create or replace function private.sales_party_credit_exposure(
 p_organization_id uuid,p_party_id uuid,p_exclude_document_id uuid default null
) returns numeric
language sql
stable
security definer
set search_path = ''
as $function$
 select coalesce(round(sum(greatest(
   coalesce(lines.invoice_total,0)
   - least(coalesce(payments.paid_amount,0),greatest(coalesce(lines.invoice_total,0)-coalesce(returns.returned_amount,0),0))
   - coalesce(returns.returned_amount,0),
   0
 ) * coalesce(d.exchange_rate,1)),2),0)::numeric
 from public.documents d
 join public.sales_invoices si on si.document_id=d.id and si.journal_id is not null
 left join lateral (
   select greatest(coalesce(sum(dl.line_total),0)-coalesce(d.header_discount_amount,0),0) as invoice_total
   from public.document_lines dl where dl.document_id=d.id
 ) lines on true
 left join lateral (
   select coalesce(sum(a.allocated_amount),0) as paid_amount
   from public.cash_document_allocations a
   join public.cash_documents cd on cd.id=a.cash_document_id
   where a.invoice_document_id=d.id and cd.status='posted' and cd.document_type='receipt'
 ) payments on true
 left join lateral (
   select coalesce(sum(r.total_amount),0) as returned_amount
   from public.sales_returns r where r.sales_invoice_document_id=d.id and r.status='posted'
 ) returns on true
 where d.organization_id=p_organization_id
   and d.party_id=p_party_id
   and d.document_type='sales_invoice'
   and d.status='posted'
   and d.id is distinct from p_exclude_document_id
   and not exists(select 1 from public.journals reversal where reversal.reversal_of=si.journal_id);
$function$;

revoke all on function private.sales_party_credit_exposure(uuid,uuid,uuid) from public,anon,authenticated;

-- ---------------------------------------------------------------------------
-- Sales posting: net receivable after ALL discounts; revenue grossed up with
-- a Dr to Sales Discounts Given (4110) when that account exists.
-- Body copied from 20261207100000 (credit-limit version) with the
-- header-discount additions marked.
-- ---------------------------------------------------------------------------
create or replace function private.post_sales_invoice_impl(p_invoice_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_invoice public.documents%rowtype;
  v_meta public.sales_invoices%rowtype;
  v_party public.parties%rowtype;
  v_credit_exposure numeric;
  v_order public.documents%rowtype;
  v_total numeric;
  v_lines_total numeric;
  v_gross_doc numeric;
  v_line_discounts_doc numeric;
  v_header_discount numeric;
  v_gross_base numeric;
  v_discounts_base numeric;
  v_base_total numeric;
  v_cogs numeric := 0;
  v_period_count integer;
  v_journal_id uuid;
  v_number text;
  v_base_currency text;
  v_ar public.chart_of_accounts%rowtype;
  v_revenue public.chart_of_accounts%rowtype;
  v_discounts_account public.chart_of_accounts%rowtype;
  v_cogs_account public.chart_of_accounts%rowtype;
  v_inv_account public.chart_of_accounts%rowtype;
  v_row record;
  v_available numeric;
  v_cost numeric;
  v_lock_key text;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
  select * into v_invoice from public.documents
  where id=p_invoice_id and document_type='sales_invoice' for update;
  if not found then raise exception 'Sales invoice not found' using errcode='P0002'; end if;
  if v_invoice.status<>'draft' then raise exception 'Only draft sales invoices can be posted' using errcode='22023'; end if;
  if not private.has_permission('sales.post',v_invoice.branch_id)
     or not private.has_permission('accounting.journal.post',v_invoice.branch_id) then
    raise exception 'You do not have permission to post sales invoices' using errcode='42501';
  end if;
  select * into v_meta from public.sales_invoices where document_id=p_invoice_id for update;
  if not found then raise exception 'Sales invoice metadata is missing' using errcode='23514'; end if;
  select * into v_party from public.parties
  where id=v_invoice.party_id and organization_id=v_invoice.organization_id
  for update;
  if not found then raise exception 'Sales invoice customer is missing from this organization' using errcode='23514'; end if;

  if v_meta.sales_order_id is null then
    if v_meta.warehouse_id is null or not exists (
      select 1 from public.warehouses w
      where w.id=v_meta.warehouse_id and w.branch_id=v_invoice.branch_id and w.is_active
    ) then raise exception 'Direct sales invoice requires an active warehouse in its branch' using errcode='23514'; end if;
    if not exists (
      select 1 from public.sales_invoice_allocations a
      join public.document_lines il on il.id=a.invoice_line_id
      where il.document_id=p_invoice_id
    ) then raise exception 'Direct sales invoice has no invoice-line allocations' using errcode='23514'; end if;
    if exists (
      select 1 from public.document_lines il
      left join (
        select a.invoice_line_id,sum(a.quantity) as allocated
        from public.sales_invoice_allocations a group by a.invoice_line_id
      ) a on a.invoice_line_id=il.id
      where il.document_id=p_invoice_id
        and (coalesce(a.allocated,0)<>il.quantity)
    ) then raise exception 'Direct sales invoice allocation does not match invoice quantity' using errcode='23514'; end if;
    if exists (
      select 1 from public.sales_invoice_allocations a
      join public.document_lines il on il.id=a.invoice_line_id
      where il.document_id=p_invoice_id and a.delivery_line_id is not null
    ) then raise exception 'Direct sales invoice cannot mix delivery and direct allocations' using errcode='23514'; end if;

    for v_row in
      select a.id as allocation_id,a.quantity,il.conversion_to_base,il.unit_code,il.product_id,il.variant_id,p.base_unit
      from public.sales_invoice_allocations a
      join public.document_lines il on il.id=a.invoice_line_id
      join public.products p on p.id=il.product_id
      where il.document_id=p_invoice_id
      order by il.product_id,coalesce(il.variant_id,'00000000-0000-0000-0000-000000000000'::uuid),a.id
      for update of a
    loop
      v_lock_key:=v_meta.warehouse_id::text||':'||v_row.product_id::text||':'||coalesce(v_row.variant_id::text,'');
      perform pg_advisory_xact_lock(hashtextextended(v_lock_key,0));
      select coalesce(sum(sm.quantity_in-sm.quantity_out),0) into v_available
      from public.stock_movements sm
      where sm.warehouse_id=v_meta.warehouse_id and sm.product_id=v_row.product_id
        and sm.variant_id is not distinct from v_row.variant_id;
      if v_available < v_row.quantity*v_row.conversion_to_base then
        raise exception 'Insufficient stock for product %: available %, requested %',
          v_row.product_id,v_available,v_row.quantity*v_row.conversion_to_base using errcode='23514';
      end if;
      select case when coalesce(sum(sm.quantity_in-sm.quantity_out),0)>0 then greatest(0,
        sum(sm.quantity_in*sm.unit_cost-sm.quantity_out*sm.unit_cost)
        /sum(sm.quantity_in-sm.quantity_out)) else 0 end into v_cost
      from public.stock_movements sm
      where sm.warehouse_id=v_meta.warehouse_id and sm.product_id=v_row.product_id
        and sm.variant_id is not distinct from v_row.variant_id;
      update public.sales_invoice_allocations set unit_cost=v_cost where id=v_row.allocation_id;
      insert into public.stock_movements(
        organization_id,branch_id,warehouse_id,product_id,variant_id,movement_date,movement_type,
        quantity_in,quantity_out,unit_cost,source_document_id,created_by,entered_quantity,unit_code,conversion_to_base
      ) values (
        v_invoice.organization_id,v_invoice.branch_id,v_meta.warehouse_id,v_row.product_id,v_row.variant_id,
        v_invoice.document_date::timestamptz,'sales_invoice',0,v_row.quantity*v_row.conversion_to_base,v_cost,
        p_invoice_id,auth.uid(),v_row.quantity,v_row.unit_code,v_row.conversion_to_base
      );
    end loop;
    select coalesce(sum(a.quantity*il.conversion_to_base*a.unit_cost),0) into v_cogs
    from public.sales_invoice_allocations a
    join public.document_lines il on il.id=a.invoice_line_id
    where il.document_id=p_invoice_id;
  else
    select * into v_order from public.documents
    where id=v_meta.sales_order_id and document_type='sales_order';
    if not found then raise exception 'Source sales order not found' using errcode='P0002'; end if;
    if not exists (
      select 1 from public.sales_invoice_allocations a
      join public.document_lines il on il.id=a.invoice_line_id
      where il.document_id=p_invoice_id
    ) then raise exception 'Sales invoice has no delivery allocations' using errcode='23514'; end if;
    if exists (
      select 1 from public.sales_invoice_allocations a
      join public.document_lines il on il.id=a.invoice_line_id
      join public.sales_delivery_lines dl on dl.id=a.delivery_line_id
      join public.sales_deliveries sd on sd.id=dl.delivery_id
      where il.document_id=p_invoice_id and (sd.status<>'posted' or sd.sales_order_id<>v_meta.sales_order_id)
    ) then raise exception 'Invoice contains a non-posted or unrelated delivery allocation' using errcode='23514'; end if;
    if exists (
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

    select coalesce(sum(a.quantity*c.unit_cost),0) into v_cogs
    from public.sales_invoice_allocations a
    join public.document_lines il on il.id=a.invoice_line_id
    join public.sales_delivery_costs c on c.sales_delivery_line_id=a.delivery_line_id
    where il.document_id=p_invoice_id;
  end if;

  select coalesce(sum(line_total),0), coalesce(sum(quantity*unit_price),0), coalesce(sum(discount_amount),0)
  into v_lines_total, v_gross_doc, v_line_discounts_doc
  from public.document_lines where document_id=p_invoice_id;
  v_header_discount := round(coalesce(v_invoice.header_discount_amount,0),2);
  if v_header_discount < 0 or v_header_discount >= v_lines_total then
    raise exception 'Sales invoice header discount is invalid' using errcode='23514';
  end if;
  v_total := v_lines_total - v_header_discount;
  if v_total<=0 then raise exception 'Invoice total must be positive' using errcode='23514'; end if;
  v_base_total:=round(v_total*v_invoice.exchange_rate,2);
  if v_party.party_kind in ('customer','both') and coalesce(v_party.credit_limit,0)>0 then
    v_credit_exposure:=private.sales_party_credit_exposure(v_invoice.organization_id,v_invoice.party_id,null);
    if v_credit_exposure+v_base_total>v_party.credit_limit+0.005 then
      raise exception 'Credit limit exceeded. Existing exposure: %, new invoice: %, credit limit: %',
        v_credit_exposure,v_base_total,v_party.credit_limit using errcode='23514';
    end if;
  end if;
  perform fp.id from public.financial_periods fp
  where fp.organization_id=v_invoice.organization_id
    and v_invoice.document_date between fp.start_date and fp.end_date for share;
  select count(*) into v_period_count from public.financial_periods fp
  where fp.organization_id=v_invoice.organization_id
    and v_invoice.document_date between fp.start_date and fp.end_date and fp.status='open';
  if v_period_count<>1 then raise exception 'Invoice date must belong to exactly one open financial period' using errcode='23514'; end if;
  select base_currency into v_base_currency from public.organizations where id=v_invoice.organization_id;
  select * into v_ar from public.chart_of_accounts where organization_id=v_invoice.organization_id and account_code='1200' and is_active and allow_posting;
  if not found then raise exception 'Accounts Receivable account 1200 is not configured' using errcode='23514'; end if;
  select * into v_revenue from public.chart_of_accounts where organization_id=v_invoice.organization_id and account_code='4100' and is_active and allow_posting;
  if not found then raise exception 'Sales Revenue account 4100 is not configured' using errcode='23514'; end if;
  select * into v_cogs_account from public.chart_of_accounts where organization_id=v_invoice.organization_id and account_code='5100' and is_active and allow_posting;
  if not found then raise exception 'Cost of Sales account 5100 is not configured' using errcode='23514'; end if;
  select * into v_discounts_account from public.chart_of_accounts where organization_id=v_invoice.organization_id and account_code='4110' and is_active and allow_posting;
  if not found then v_discounts_account := null; end if;

  v_number:='SI-JV-'||v_invoice.document_number;
  insert into public.journals(organization_id,branch_id,journal_number,journal_date,description,status,created_by)
  values(v_invoice.organization_id,v_invoice.branch_id,v_number,v_invoice.document_date,
    'Sales invoice '||v_invoice.document_number,'draft',auth.uid())
  returning id into v_journal_id;
  if v_discounts_account.id is not null and (v_line_discounts_doc + v_header_discount) > 0 then
    v_gross_base := round(v_gross_doc * v_invoice.exchange_rate, 2);
    v_discounts_base := round((v_line_discounts_doc + v_header_discount) * v_invoice.exchange_rate, 2);
    insert into public.journal_lines(journal_id,account_code,account_id,description,debit,credit,currency_code,exchange_rate)
    values(v_journal_id,v_ar.account_code,v_ar.id,'Accounts receivable',v_gross_base - v_discounts_base,0,v_base_currency,1),
          (v_journal_id,v_revenue.account_code,v_revenue.id,'Sales revenue',0,v_gross_base,v_base_currency,1),
          (v_journal_id,v_discounts_account.account_code,v_discounts_account.id,'Sales discounts given',v_discounts_base,0,v_base_currency,1);
  else
    insert into public.journal_lines(journal_id,account_code,account_id,description,debit,credit,currency_code,exchange_rate)
    values(v_journal_id,v_ar.account_code,v_ar.id,'Accounts receivable',v_base_total,0,v_base_currency,1),
          (v_journal_id,v_revenue.account_code,v_revenue.id,'Sales revenue',0,v_base_total,v_base_currency,1);
  end if;

  if v_cogs>0 then
    insert into public.journal_lines(journal_id,account_code,account_id,description,debit,credit,currency_code,exchange_rate)
    values(v_journal_id,v_cogs_account.account_code,v_cogs_account.id,'Cost of goods sold',v_cogs,0,v_base_currency,1);
    for v_row in
      select case p.product_kind when 'finished_good' then '1320' when 'purchased_good' then '1330' else '1300' end as account_code,
        sum(a.quantity*il.conversion_to_base*coalesce(a.unit_cost,c.unit_cost)) as amount
      from public.sales_invoice_allocations a
      join public.document_lines il on il.id=a.invoice_line_id
      left join public.sales_delivery_lines dl on dl.id=a.delivery_line_id
      left join public.document_lines ol on ol.id=dl.sales_order_line_id
      join public.products p on p.id=coalesce(ol.product_id,il.product_id)
      left join public.sales_delivery_costs c on c.sales_delivery_line_id=a.delivery_line_id
      where il.document_id=p_invoice_id group by 1
    loop
      select * into v_inv_account from public.chart_of_accounts
      where organization_id=v_invoice.organization_id and account_code=v_row.account_code and is_active and allow_posting;
      if not found then raise exception 'Inventory account % is not configured',v_row.account_code using errcode='23514'; end if;
      insert into public.journal_lines(journal_id,account_code,account_id,description,debit,credit,currency_code,exchange_rate)
      values(v_journal_id,v_inv_account.account_code,v_inv_account.id,'Inventory issued',0,v_row.amount,v_base_currency,1);
    end loop;
  end if;

  perform private.post_journal_impl(v_journal_id);
  update public.stock_movements set journal_id=v_journal_id
    where source_document_id=p_invoice_id and movement_type='sales_invoice' and journal_id is null;
  update public.documents set status='posted' where id=p_invoice_id;
  update public.sales_invoices set journal_id=v_journal_id,posted_at=now() where document_id=p_invoice_id;
  insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,before_data,after_data)
  values(v_invoice.organization_id,v_invoice.branch_id,auth.uid(),'sales_invoice.posted','documents',p_invoice_id,
    jsonb_build_object('status','draft'),
    jsonb_build_object('status','posted','journal_id',v_journal_id,'total',v_total,'header_discount',v_header_discount,'line_discounts',v_line_discounts_doc,'direct_invoice',v_meta.sales_order_id is null));
end
$function$;

grant execute on function private.post_sales_invoice_impl(uuid) to authenticated,service_role;

-- ---------------------------------------------------------------------------
-- Purchase posting: payable is net of the header discount. Direct invoices
-- already spread the discount into unit costs at creation (inventory cost
-- == payable, difference zero); any remaining difference (header discount
-- added to a draft later, or order-based invoices whose receipts valued
-- stock gross) is credited to Purchase Discounts Received (4910).
-- Body copied from 20261205232145 with the header-discount additions marked.
-- ---------------------------------------------------------------------------
create or replace function private.post_purchase_invoice_impl(p_invoice_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_invoice public.documents%rowtype;
  v_meta public.purchase_invoices%rowtype;
  v_total numeric;
  v_lines_total numeric;
  v_header_discount numeric;
  v_discount_income numeric;
  v_base_total numeric;
  v_inventory_cost numeric;
  v_period_count integer;
  v_journal_id uuid;
  v_base_currency text;
  v_ap public.chart_of_accounts%rowtype;
  v_inv public.chart_of_accounts%rowtype;
  v_discount_account public.chart_of_accounts%rowtype;
  v_row record;
  v_lock_key text;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
  select * into v_invoice from public.documents
  where id=p_invoice_id and document_type='purchase_invoice' for update;
  if not found then raise exception 'Supplier invoice not found' using errcode='P0002'; end if;
  if v_invoice.status<>'draft' then raise exception 'Only draft supplier invoices can be posted' using errcode='22023'; end if;
  if not private.has_permission('purchases.post',v_invoice.branch_id)
     or not private.has_permission('accounting.journal.post',v_invoice.branch_id) then
    raise exception 'You do not have permission to post supplier invoices' using errcode='42501';
  end if;
  select * into v_meta from public.purchase_invoices where document_id=p_invoice_id for update;
  if not found then raise exception 'Supplier invoice metadata is missing' using errcode='23514'; end if;

  if v_meta.purchase_order_id is null then
    if v_meta.warehouse_id is null or not exists (
      select 1 from public.warehouses w
      where w.id=v_meta.warehouse_id and w.branch_id=v_invoice.branch_id and w.is_active
    ) then raise exception 'Direct purchase invoice requires an active receiving warehouse in its branch' using errcode='23514'; end if;
    if not exists (
      select 1 from public.purchase_invoice_allocations a
      join public.document_lines il on il.id=a.invoice_line_id
      where il.document_id=p_invoice_id
    ) then raise exception 'Direct purchase invoice has no accepted inventory lines' using errcode='23514'; end if;
    if exists (
      select 1 from public.purchase_invoice_allocations a
      join public.document_lines il on il.id=a.invoice_line_id
      where il.document_id=p_invoice_id
        and (a.receipt_line_id is not null or a.unit_cost is null or a.unit_code is null
          or a.conversion_to_base is null or a.quantity<>coalesce(il.accepted_quantity,il.quantity))
    ) then raise exception 'Direct purchase invoice allocation is incomplete' using errcode='23514'; end if;
    if exists (
      select 1 from public.document_lines il
      left join (
        select a.invoice_line_id,sum(a.quantity) as allocated
        from public.purchase_invoice_allocations a group by a.invoice_line_id
      ) a on a.invoice_line_id=il.id
      where il.document_id=p_invoice_id and coalesce(il.accepted_quantity,il.quantity)>0
        and coalesce(a.allocated,0)<>coalesce(il.accepted_quantity,il.quantity)
    ) then raise exception 'Accepted purchase quantity is not fully allocated to inventory' using errcode='23514'; end if;

    select coalesce(sum(a.quantity*a.conversion_to_base*a.unit_cost),0) into v_inventory_cost
    from public.purchase_invoice_allocations a
    join public.document_lines il on il.id=a.invoice_line_id
    where il.document_id=p_invoice_id;

    for v_row in
      select a.id as allocation_id,a.quantity,a.conversion_to_base,a.unit_cost,a.unit_code,
        il.product_id,il.variant_id
      from public.purchase_invoice_allocations a
      join public.document_lines il on il.id=a.invoice_line_id
      where il.document_id=p_invoice_id
      order by il.product_id,coalesce(il.variant_id,'00000000-0000-0000-0000-000000000000'::uuid),a.id
      for update of a
    loop
      v_lock_key:=v_meta.warehouse_id::text||':'||v_row.product_id::text||':'||coalesce(v_row.variant_id::text,'');
      perform pg_advisory_xact_lock(hashtextextended(v_lock_key,0));
      insert into public.stock_movements(
        organization_id,branch_id,warehouse_id,product_id,variant_id,movement_date,movement_type,
        quantity_in,quantity_out,unit_cost,source_document_id,created_by,entered_quantity,unit_code,conversion_to_base
      ) values (
        v_invoice.organization_id,v_invoice.branch_id,v_meta.warehouse_id,v_row.product_id,v_row.variant_id,
        v_invoice.document_date::timestamptz,'purchase_invoice',
        v_row.quantity*v_row.conversion_to_base,0,v_row.unit_cost,p_invoice_id,auth.uid(),
        v_row.quantity,v_row.unit_code,v_row.conversion_to_base
      );
    end loop;
  else
    if not exists (
      select 1 from public.purchase_invoice_allocations a
      join public.document_lines il on il.id=a.invoice_line_id
      where il.document_id=p_invoice_id
    ) then raise exception 'Supplier invoice has no receipt allocations' using errcode='23514'; end if;
    if exists (
      select 1 from (
        select a.receipt_line_id,sum(a.quantity) as invoiced_quantity
        from public.purchase_invoice_allocations a
        join public.document_lines il on il.id=a.invoice_line_id
        join public.documents inv on inv.id=il.document_id
        where inv.status in ('draft','posted')
        group by a.receipt_line_id
      ) totals join public.purchase_receipt_lines rl on rl.id=totals.receipt_line_id
      where totals.invoiced_quantity>rl.accepted_quantity
    ) then raise exception 'Invoiced quantity exceeds accepted receipt quantity' using errcode='23514'; end if;
    select coalesce(sum(a.quantity*rl.conversion_to_base*rl.unit_cost),0) into v_inventory_cost
    from public.purchase_invoice_allocations a
    join public.document_lines il on il.id=a.invoice_line_id
    join public.purchase_receipt_lines rl on rl.id=a.receipt_line_id
    where il.document_id=p_invoice_id;
  end if;

  select coalesce(sum(line_total),0) into v_lines_total
  from public.document_lines where document_id=p_invoice_id;
  v_header_discount := round(coalesce(v_invoice.header_discount_amount,0),2);
  if v_header_discount < 0 or v_header_discount > v_lines_total then
    raise exception 'Purchase invoice header discount is invalid' using errcode='23514';
  end if;
  v_total := v_lines_total - v_header_discount;
  if v_total<=0 then raise exception 'Supplier invoice total must be positive' using errcode='23514'; end if;
  v_base_total:=round(v_total*v_invoice.exchange_rate,2);
  -- Accept either valuation basis: inventory already net of the header
  -- discount (difference zero, the direct-invoice path) or still gross
  -- (difference equals the header discount, credited to 4910 below).
  if abs(v_inventory_cost-v_base_total)>0.02
     and abs((v_inventory_cost-v_base_total)-round(v_header_discount*v_invoice.exchange_rate,2))>0.02 then
    raise exception 'Supplier invoice value differs from accepted inventory cost; resolve price variance before posting' using errcode='23514';
  end if;

  perform fp.id from public.financial_periods fp
  where fp.organization_id=v_invoice.organization_id
    and v_invoice.document_date between fp.start_date and fp.end_date for share;
  select count(*) into v_period_count from public.financial_periods fp
  where fp.organization_id=v_invoice.organization_id
    and v_invoice.document_date between fp.start_date and fp.end_date and fp.status='open';
  if v_period_count<>1 then raise exception 'Invoice date must belong to exactly one open financial period' using errcode='23514'; end if;
  select base_currency into v_base_currency from public.organizations where id=v_invoice.organization_id;
  select * into v_ap from public.chart_of_accounts
  where organization_id=v_invoice.organization_id and account_code='2100' and is_active and allow_posting;
  if not found then raise exception 'Accounts Payable account 2100 is not configured' using errcode='23514'; end if;

  insert into public.journals(organization_id,branch_id,journal_number,journal_date,description,status,created_by)
  values(v_invoice.organization_id,v_invoice.branch_id,'PI-JV-'||v_invoice.document_number,
    v_invoice.document_date,'Supplier invoice '||v_invoice.document_number,'draft',auth.uid())
  returning id into v_journal_id;

  for v_row in
    select case p.product_kind when 'finished_good' then '1320' when 'purchased_good' then '1330' else '1300' end as account_code,
      sum(a.quantity*coalesce(a.conversion_to_base,rl.conversion_to_base)*coalesce(a.unit_cost,rl.unit_cost)) as amount
    from public.purchase_invoice_allocations a
    join public.document_lines il on il.id=a.invoice_line_id
    left join public.purchase_receipt_lines rl on rl.id=a.receipt_line_id
    join public.products p on p.id=coalesce(rl.product_id,il.product_id)
    where il.document_id=p_invoice_id group by 1
  loop
    select * into v_inv from public.chart_of_accounts
    where organization_id=v_invoice.organization_id and account_code=v_row.account_code and is_active and allow_posting;
    if not found then raise exception 'Inventory account % is not configured',v_row.account_code using errcode='23514'; end if;
    insert into public.journal_lines(journal_id,account_code,account_id,description,debit,credit,currency_code,exchange_rate)
    values(v_journal_id,v_inv.account_code,v_inv.id,'Accepted inventory received',v_row.amount,0,v_base_currency,1);
  end loop;

  insert into public.journal_lines(journal_id,account_code,account_id,description,debit,credit,currency_code,exchange_rate)
  values(v_journal_id,v_ap.account_code,v_ap.id,'Accounts payable',0,v_base_total,v_base_currency,1);
  v_discount_income := round(v_inventory_cost - v_base_total, 2);
  if v_discount_income > 0.005 then
    select * into v_discount_account from public.chart_of_accounts
    where organization_id=v_invoice.organization_id and account_code='4910' and is_active and allow_posting;
    if not found then raise exception 'Purchase Discounts Received account 4910 is not configured' using errcode='23514'; end if;
    insert into public.journal_lines(journal_id,account_code,account_id,description,debit,credit,currency_code,exchange_rate)
    values(v_journal_id,v_discount_account.account_code,v_discount_account.id,'Purchase discounts received',0,v_discount_income,v_base_currency,1);
  end if;
  perform private.post_journal_impl(v_journal_id);
  update public.stock_movements set journal_id=v_journal_id
    where source_document_id=p_invoice_id and movement_type='purchase_invoice' and journal_id is null;
  update public.documents set status='posted' where id=p_invoice_id;
  update public.purchase_invoices set journal_id=v_journal_id,posted_at=now() where document_id=p_invoice_id;
  insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,before_data,after_data)
  values(v_invoice.organization_id,v_invoice.branch_id,auth.uid(),'purchase_invoice.posted','documents',p_invoice_id,
    jsonb_build_object('status','draft'),
    jsonb_build_object('status','posted','journal_id',v_journal_id,'total',v_total,'header_discount',v_header_discount,'purchase_discounts_received',v_discount_income,'direct_invoice',v_meta.purchase_order_id is null));
end
$function$;

grant execute on function private.post_purchase_invoice_impl(uuid) to authenticated,service_role;

-- ---------------------------------------------------------------------------
-- Draft-only header discount maintenance (amount + informational rate).
-- ---------------------------------------------------------------------------
create or replace function private.set_invoice_header_discount(
  p_invoice_id uuid,
  p_amount numeric,
  p_rate numeric default 0
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_doc public.documents%rowtype;
  v_subtotal numeric;
  v_inv numeric;
  v_target numeric;
  v_amount numeric := round(coalesce(p_amount,0),2);
  v_rate numeric := coalesce(p_rate,0);
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;

  select * into v_doc from public.documents where id=p_invoice_id for update;
  if not found then raise exception 'Invoice not found' using errcode='P0002'; end if;
  if v_doc.document_type not in ('sales_invoice','purchase_invoice') then
    raise exception 'Only sales and purchase invoices support a header discount' using errcode='22023';
  end if;
  if v_doc.status <> 'draft' then
    raise exception 'Only draft invoices can change their header discount' using errcode='22023';
  end if;
  if v_doc.document_type = 'sales_invoice' and not private.has_permission('sales.create',v_doc.branch_id) then
    raise exception 'Missing sales.create permission' using errcode='42501';
  end if;
  if v_doc.document_type = 'purchase_invoice' and not private.has_permission('purchases.create',v_doc.branch_id) then
    raise exception 'Missing purchases.create permission' using errcode='42501';
  end if;
  if v_amount < 0 or v_rate < 0 or v_rate > 100 then
    raise exception 'Invalid header discount values' using errcode='22023';
  end if;

  select coalesce(sum(line_total),0) into v_subtotal
  from public.document_lines where document_id=p_invoice_id;
  if v_amount > v_subtotal then
    raise exception 'Header discount exceeds the invoice subtotal after line discounts' using errcode='23514';
  end if;

  -- Purchase invoices value accepted stock net of the header discount.
  -- Rescale allocation unit costs proportionally so the new discount keeps
  -- inventory cost == payable whatever discount was applied at creation.
  -- (Order-based allocations carry no unit_cost and are skipped; posting
  -- credits their difference to Purchase Discounts Received instead.)
  if v_doc.document_type = 'purchase_invoice' then
    select coalesce(sum(a.quantity*a.conversion_to_base*a.unit_cost),0) into v_inv
    from public.purchase_invoice_allocations a
    join public.document_lines il on il.id=a.invoice_line_id
    where il.document_id=p_invoice_id and a.unit_cost is not null;
    v_target := round((v_subtotal - v_amount) * coalesce(v_doc.exchange_rate,1), 2);
    if v_inv > 0 and v_target > 0 and abs(v_target - v_inv) > 0.005 then
      update public.purchase_invoice_allocations a
      set unit_cost = round(a.unit_cost * (v_target / v_inv), 6)
      from public.document_lines il
      where il.id=a.invoice_line_id and il.document_id=p_invoice_id and a.unit_cost is not null;
    end if;
  end if;

  update public.documents
  set header_discount_amount=v_amount, header_discount_rate=round(v_rate,4)
  where id=p_invoice_id;
end;
$$;

revoke all on function private.set_invoice_header_discount(uuid,numeric,numeric) from public;
grant execute on function private.set_invoice_header_discount(uuid,numeric,numeric) to authenticated;

create or replace function public.set_invoice_header_discount(
  p_invoice_id uuid,
  p_amount numeric,
  p_rate numeric default 0
)
returns void
language sql
security invoker
set search_path = ''
as $$
  select private.set_invoice_header_discount(p_invoice_id,p_amount,p_rate);
$$;

revoke all on function public.set_invoice_header_discount(uuid,numeric,numeric) from public, anon;
grant execute on function public.set_invoice_header_discount(uuid,numeric,numeric) to authenticated;

-- ---------------------------------------------------------------------------
-- Settlement/register views: invoice_total must be net of the header
-- discount (bodies copied from 20261207110000 / 20261208133000 with the
-- subtraction marked). The register additionally exposes the discount
-- itself (appended last: CREATE OR REPLACE VIEW cannot reorder columns).
-- ---------------------------------------------------------------------------
create or replace view public.invoice_settlement_status
with (security_barrier=true, security_invoker=true) as
select
 d.id as invoice_document_id,
 d.organization_id,
 d.branch_id,
 d.document_type,
 d.party_id,
 d.currency_code,
 d.document_date,
 d.due_date,
 coalesce(lines.invoice_total,0)::numeric(20,4) as invoice_total,
 least(coalesce(payments.paid_amount,0),greatest(coalesce(lines.invoice_total,0)-coalesce(returns.returned_amount,0),0))::numeric(20,4) as paid_amount,
 least(coalesce(returns.returned_amount,0),coalesce(lines.invoice_total,0))::numeric(20,4) as returned_amount,
 greatest(coalesce(lines.invoice_total,0)-coalesce(payments.paid_amount,0)-coalesce(returns.returned_amount,0),0)::numeric(20,4) as outstanding_amount,
 case
  when coalesce(lines.invoice_total,0)<=coalesce(payments.paid_amount,0)+coalesce(returns.returned_amount,0)+0.005 then 'settled'
  when coalesce(payments.paid_amount,0)>0 or coalesce(returns.returned_amount,0)>0 then 'partial'
  else 'unpaid'
 end as payment_status
from public.documents d
left join lateral (
 select greatest(coalesce(sum(dl.line_total),0)-coalesce(d.header_discount_amount,0),0) as invoice_total
 from public.document_lines dl where dl.document_id=d.id
) lines on true
left join lateral (
 select private.invoice_paid_amount(d.id) as paid_amount
) payments on true
left join lateral (
 select case when d.document_type='sales_invoice' then
   coalesce((select sum(r.total_amount) from public.sales_returns r
    where r.sales_invoice_document_id=d.id and r.status='posted'),0)
  else
   coalesce((select sum(r.total_amount) from public.purchase_returns r
    where r.purchase_invoice_document_id=d.id and r.status='posted'),0)
 end as returned_amount
) returns on true
where d.status='posted'
 and d.document_type in ('sales_invoice','purchase_invoice')
 and (
  (d.document_type='sales_invoice'
   and exists(select 1 from public.sales_invoices si where si.document_id=d.id and si.journal_id is not null)
   and private.has_any_permission(array['sales.view','sales.create','sales.post'],d.branch_id))
  or
  (d.document_type='purchase_invoice'
   and exists(select 1 from public.purchase_invoices pi where pi.document_id=d.id and pi.journal_id is not null)
   and private.has_any_permission(array['purchases.view','purchases.create','purchases.post'],d.branch_id))
 );

revoke all on public.invoice_settlement_status from anon,public;
grant select on public.invoice_settlement_status to authenticated;

create or replace view public.invoice_register
with (security_barrier=true, security_invoker=true) as
select
 d.id as document_id,
 d.organization_id,
 d.branch_id,
 d.document_type,
 d.document_number,
 d.document_date,
 d.status,
 d.party_id,
 p.party_code,
 p.name_ar as party_name_ar,
 p.name_en as party_name_en,
 d.currency_code,
 d.due_date,
 d.notes,
 coalesce(si.warehouse_id,pi.warehouse_id) as warehouse_id,
 w.name_ar as warehouse_name_ar,
 w.name_en as warehouse_name_en,
 coalesce(si.journal_id,pi.journal_id) as journal_id,
 coalesce(s.invoice_total,lines.invoice_total,0)::numeric(20,4) as invoice_total,
 coalesce(s.paid_amount,0)::numeric(20,4) as paid_amount,
 coalesce(s.returned_amount,0)::numeric(20,4) as returned_amount,
 coalesce(s.outstanding_amount,0)::numeric(20,4) as outstanding_amount,
 s.payment_status,
 concat_ws(' ',d.document_number,p.party_code,p.name_ar,p.name_en,lines.product_search) as search_text,
 coalesce(d.header_discount_amount,0)::numeric(20,4) as header_discount_amount
from public.documents d
left join public.parties p on p.id=d.party_id
left join public.sales_invoices si on si.document_id=d.id and d.document_type='sales_invoice'
left join public.purchase_invoices pi on pi.document_id=d.id and d.document_type='purchase_invoice'
left join public.warehouses w on w.id=coalesce(si.warehouse_id,pi.warehouse_id)
left join lateral (
 select ss.invoice_total,ss.paid_amount,ss.returned_amount,ss.outstanding_amount,ss.payment_status
 from public.invoice_settlement_status ss
 where ss.invoice_document_id=d.id
 limit 1
) s on true
left join lateral (
 select greatest(coalesce(sum(dl.line_total),0)-coalesce(d.header_discount_amount,0),0) as invoice_total,
        string_agg(concat_ws(' ',pr.sku,pr.name_ar,pr.name_en,pr.barcode), ' ') as product_search
 from public.document_lines dl
 left join public.products pr on pr.id=dl.product_id
 where dl.document_id=d.id
) lines on true
where d.document_type in ('sales_invoice','purchase_invoice')
 and (
  (d.document_type='sales_invoice' and private.has_any_permission(array['sales.view','sales.create','sales.post','sales.manage','reports.view'],d.branch_id))
  or
  (d.document_type='purchase_invoice' and private.has_any_permission(array['purchases.view','purchases.create','purchases.receive','purchases.manage','reports.view'],d.branch_id))
 );

revoke all on public.invoice_register from anon,public;
grant select on public.invoice_register to authenticated;

commit;


