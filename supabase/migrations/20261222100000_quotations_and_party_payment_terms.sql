-- Independent quotations (no sales order required) and party payment terms.
-- Quotations reuse documents/document_lines as a draft-only document type and
-- never create stock movements or journals. Conversion creates a draft sales
-- invoice through the existing one-step invoice implementation.

alter table public.parties
  add column if not exists payment_terms_days integer not null default 30
  check (payment_terms_days between 0 and 365);

alter table public.documents
  add column if not exists valid_until date,
  add column if not exists converted_invoice_id uuid references public.documents(id);

create index if not exists documents_quotation_open_idx
  on public.documents(branch_id,valid_until)
  where document_type='quotation' and status in ('draft','sent','accepted');

create index if not exists documents_converted_invoice_idx
  on public.documents(converted_invoice_id)
  where converted_invoice_id is not null;

create or replace function private.set_invoice_due_date_default()
returns trigger
language plpgsql
set search_path=''
as $function$
declare
  v_days integer;
begin
  if new.document_type in ('sales_invoice','purchase_invoice')
     and new.due_date is null
     and new.document_date is not null then
    if new.party_id is not null then
      select payment_terms_days into v_days from public.parties where id=new.party_id;
    end if;
    new.due_date:=new.document_date+coalesce(v_days,30);
  end if;
  return new;
end;
$function$;

create or replace function private.replace_quotation_lines(
  p_quotation_id uuid,
  p_organization_id uuid,
  p_lines jsonb
) returns numeric
language plpgsql
security definer
set search_path=''
as $function$
declare
  v_line jsonb;
  v_product public.products%rowtype;
  v_quantity numeric;
  v_price numeric;
  v_discount numeric;
  v_unit_code text;
  v_conversion numeric;
  v_line_total numeric;
  v_total numeric := 0;
begin
  if jsonb_typeof(coalesce(p_lines,'[]'::jsonb)) <> 'array'
     or jsonb_array_length(coalesce(p_lines,'[]'::jsonb)) = 0 then
    raise exception 'At least one quotation line is required' using errcode='22023';
  end if;

  delete from public.document_lines where document_id=p_quotation_id;

  for v_line in select value from jsonb_array_elements(p_lines) loop
    v_quantity := coalesce((v_line->>'quantity')::numeric,0);
    v_price := coalesce((v_line->>'unit_price')::numeric,0);
    v_discount := coalesce((v_line->>'discount_amount')::numeric,0);
    if v_quantity <= 0 or v_price < 0 or v_discount < 0 or v_discount > v_quantity*v_price then
      raise exception 'Quotation line quantity, price or discount is invalid' using errcode='22023';
    end if;

    select * into v_product from public.products
    where id=(v_line->>'product_id')::uuid
      and organization_id=p_organization_id and is_active;
    if not found then
      raise exception 'Quotation contains an inactive or unrelated product' using errcode='22023';
    end if;

    v_unit_code := coalesce(nullif(trim(v_line->>'unit_code'),''),v_product.base_unit);
    v_conversion := coalesce(nullif(v_line->>'conversion_to_base','')::numeric,1);
    if v_conversion <= 0 or v_unit_code is null then
      raise exception 'Quotation unit conversion is invalid' using errcode='22023';
    end if;
    if v_unit_code = v_product.base_unit then
      if v_conversion <> 1 then
        raise exception 'Base unit conversion must equal one' using errcode='22023';
      end if;
    elsif not exists (
      select 1 from public.product_units pu
      where pu.product_id=v_product.id and pu.unit_code=v_unit_code
        and pu.is_sales_unit and pu.conversion_to_base=v_conversion
    ) then
      raise exception 'Selected unit is not configured as a sales unit for this product' using errcode='22023';
    end if;

    if nullif(v_line->>'variant_id','') is not null and not exists (
      select 1 from public.product_variants pv
      where pv.id=(v_line->>'variant_id')::uuid and pv.product_id=v_product.id
    ) then
      raise exception 'Quotation variant does not belong to its product' using errcode='22023';
    end if;

    v_line_total := round(v_quantity*v_price-v_discount,2);
    v_total := v_total+v_line_total;
    insert into public.document_lines(
      document_id,product_id,variant_id,quantity,unit_price,discount_amount,line_total,unit_code,conversion_to_base
    ) values (
      p_quotation_id,v_product.id,nullif(v_line->>'variant_id','')::uuid,
      v_quantity,v_price,v_discount,v_line_total,v_unit_code,v_conversion
    );
  end loop;

  if v_total <= 0 then
    raise exception 'Quotation total must be positive' using errcode='23514';
  end if;
  return v_total;
end;
$function$;

create or replace function public.create_quotation(
  p_organization_id uuid,
  p_branch_id uuid,
  p_party_id uuid,
  p_quotation_number text,
  p_quotation_date date,
  p_valid_until date,
  p_currency_code text,
  p_exchange_rate numeric,
  p_lines jsonb,
  p_notes text default null
) returns uuid
language plpgsql
security definer
set search_path=''
as $function$
declare
  v_id uuid;
  v_total numeric;
  v_number text := upper(trim(coalesce(p_quotation_number,'')));
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
  if not private.has_permission('sales.create',p_branch_id) then
    raise exception 'Sales create permission is required' using errcode='42501';
  end if;
  if not exists (select 1 from public.branches b where b.id=p_branch_id and b.organization_id=p_organization_id) then
    raise exception 'Branch does not belong to organization' using errcode='22023';
  end if;
  if v_number='' then raise exception 'Quotation number is required' using errcode='22023'; end if;
  if p_quotation_date is null or p_valid_until is null or p_valid_until < p_quotation_date then
    raise exception 'Quotation validity must end on or after its date' using errcode='22023';
  end if;
  if p_valid_until > p_quotation_date + 365 then
    raise exception 'Quotation validity cannot exceed one year' using errcode='22023';
  end if;
  if p_exchange_rate is null or p_exchange_rate <= 0 then
    raise exception 'Quotation exchange rate is invalid' using errcode='22023';
  end if;
  if not exists (
    select 1 from public.parties p
    where p.id=p_party_id and p.organization_id=p_organization_id and p.is_active
      and p.party_kind in ('customer','both')
  ) then
    raise exception 'Select an active customer in this organization' using errcode='22023';
  end if;
  if not exists (select 1 from public.currencies where code=upper(p_currency_code) and is_active) then
    raise exception 'Quotation currency is not active' using errcode='22023';
  end if;

  insert into public.documents(
    organization_id,branch_id,document_type,document_number,document_date,
    party_id,currency_code,exchange_rate,status,notes,created_by,valid_until
  ) values (
    p_organization_id,p_branch_id,'quotation',v_number,p_quotation_date,
    p_party_id,upper(p_currency_code),p_exchange_rate,'draft',p_notes,auth.uid(),p_valid_until
  ) returning id into v_id;

  v_total := private.replace_quotation_lines(v_id,p_organization_id,p_lines);
  insert into public.audit_log(
    organization_id,branch_id,actor_id,action,entity_type,entity_id,before_data,after_data
  ) values (
    p_organization_id,p_branch_id,auth.uid(),'quotation.created','documents',v_id,null,
    jsonb_build_object('document_number',v_number,'total',v_total,'valid_until',p_valid_until)
  );
  return v_id;
end;
$function$;

create or replace function public.update_quotation_draft(
  p_quotation_id uuid,
  p_party_id uuid,
  p_quotation_date date,
  p_valid_until date,
  p_currency_code text,
  p_exchange_rate numeric,
  p_lines jsonb,
  p_notes text default null
) returns void
language plpgsql
security definer
set search_path=''
as $function$
declare
  v_doc public.documents%rowtype;
  v_total numeric;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
  select * into v_doc from public.documents where id=p_quotation_id for update;
  if not found or v_doc.document_type <> 'quotation' then
    raise exception 'Quotation not found' using errcode='P0002';
  end if;
  if v_doc.status <> 'draft' then
    raise exception 'Only draft quotations can be edited' using errcode='22023';
  end if;
  if not private.has_permission('sales.create',v_doc.branch_id) then
    raise exception 'Sales create permission is required' using errcode='42501';
  end if;
  if p_quotation_date is null or p_valid_until is null or p_valid_until < p_quotation_date then
    raise exception 'Quotation validity must end on or after its date' using errcode='22023';
  end if;
  if p_valid_until > p_quotation_date + 365 then
    raise exception 'Quotation validity cannot exceed one year' using errcode='22023';
  end if;
  if p_exchange_rate is null or p_exchange_rate <= 0 then
    raise exception 'Quotation exchange rate is invalid' using errcode='22023';
  end if;
  if not exists (
    select 1 from public.parties p
    where p.id=p_party_id and p.organization_id=v_doc.organization_id and p.is_active
      and p.party_kind in ('customer','both')
  ) then
    raise exception 'Select an active customer in this organization' using errcode='22023';
  end if;
  if not exists (select 1 from public.currencies where code=upper(p_currency_code) and is_active) then
    raise exception 'Quotation currency is not active' using errcode='22023';
  end if;

  update public.documents
  set party_id=p_party_id,document_date=p_quotation_date,valid_until=p_valid_until,
      currency_code=upper(p_currency_code),exchange_rate=p_exchange_rate,notes=p_notes
  where id=p_quotation_id;

  v_total := private.replace_quotation_lines(p_quotation_id,v_doc.organization_id,p_lines);
  insert into public.audit_log(
    organization_id,branch_id,actor_id,action,entity_type,entity_id,before_data,after_data
  ) values (
    v_doc.organization_id,v_doc.branch_id,auth.uid(),'quotation.updated','documents',p_quotation_id,
    jsonb_build_object('document_number',v_doc.document_number,'party_id',v_doc.party_id,'valid_until',v_doc.valid_until),
    jsonb_build_object('party_id',p_party_id,'valid_until',p_valid_until,'total',v_total)
  );
end;
$function$;

create or replace function public.cancel_quotation(p_quotation_id uuid,p_reason text)
returns void
language plpgsql
security definer
set search_path=''
as $function$
declare
  v_doc public.documents%rowtype;
  v_reason text := btrim(coalesce(p_reason,''));
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
  if v_reason='' or length(v_reason)>500 then
    raise exception 'A cancellation reason of at most 500 characters is required' using errcode='22023';
  end if;
  select * into v_doc from public.documents where id=p_quotation_id for update;
  if not found or v_doc.document_type <> 'quotation' then
    raise exception 'Quotation not found' using errcode='P0002';
  end if;
  if v_doc.status not in ('draft','sent') then
    raise exception 'Only open quotations can be cancelled' using errcode='22023';
  end if;
  if not private.has_permission('sales.create',v_doc.branch_id) then
    raise exception 'Sales create permission is required' using errcode='42501';
  end if;
  update public.documents set status='cancelled' where id=p_quotation_id;
  insert into public.audit_log(
    organization_id,branch_id,actor_id,action,entity_type,entity_id,before_data,after_data
  ) values (
    v_doc.organization_id,v_doc.branch_id,auth.uid(),'quotation.cancelled','documents',p_quotation_id,
    jsonb_build_object('status',v_doc.status),jsonb_build_object('status','cancelled','reason',v_reason)
  );
end;
$function$;

create or replace function public.convert_quotation_to_invoice(
  p_quotation_id uuid,
  p_warehouse_id uuid,
  p_invoice_number text
) returns uuid
language plpgsql
security definer
set search_path=''
as $function$
declare
  v_doc public.documents%rowtype;
  v_lines jsonb;
  v_invoice uuid;
  v_number text := upper(trim(coalesce(p_invoice_number,'')));
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
  select * into v_doc from public.documents where id=p_quotation_id for update;
  if not found or v_doc.document_type <> 'quotation' then
    raise exception 'Quotation not found' using errcode='P0002';
  end if;
  if v_doc.converted_invoice_id is not null or v_doc.status='converted' then
    raise exception 'Quotation has already been converted' using errcode='22023';
  end if;
  if v_doc.status not in ('draft','sent','accepted') then
    raise exception 'This quotation cannot be converted' using errcode='22023';
  end if;
  if v_doc.valid_until is not null and v_doc.valid_until < current_date then
    raise exception 'Quotation has expired' using errcode='22023';
  end if;
  if v_number='' then raise exception 'Invoice number is required' using errcode='22023'; end if;
  if not private.has_permission('sales.create',v_doc.branch_id) then
    raise exception 'Sales create permission is required' using errcode='42501';
  end if;
  if not exists (
    select 1 from public.warehouses w
    where w.id=p_warehouse_id and w.branch_id=v_doc.branch_id and w.is_active
  ) then
    raise exception 'Select an active warehouse in this branch' using errcode='22023';
  end if;

  select jsonb_agg(jsonb_build_object(
    'product_id',l.product_id,
    'variant_id',l.variant_id,
    'quantity',l.quantity,
    'unit_price',l.unit_price,
    'discount_amount',l.discount_amount,
    'unit_code',l.unit_code,
    'conversion_to_base',l.conversion_to_base
  )) into v_lines
  from public.document_lines l where l.document_id=p_quotation_id;

  v_invoice := private.create_sales_invoice_one_step_impl(
    v_doc.organization_id,v_doc.branch_id,v_doc.party_id,p_warehouse_id,v_number,
    current_date,v_doc.currency_code,v_doc.exchange_rate,v_lines,false,0
  );

  update public.documents
  set status='converted',converted_invoice_id=v_invoice
  where id=p_quotation_id;

  insert into public.audit_log(
    organization_id,branch_id,actor_id,action,entity_type,entity_id,before_data,after_data
  ) values (
    v_doc.organization_id,v_doc.branch_id,auth.uid(),'quotation.converted','documents',p_quotation_id,
    jsonb_build_object('status',v_doc.status),
    jsonb_build_object('status','converted','invoice_id',v_invoice,'invoice_number',v_number)
  );
  return v_invoice;
end;
$function$;

revoke all on function private.replace_quotation_lines(uuid,uuid,jsonb) from public,anon,authenticated;
revoke all on function public.create_quotation(uuid,uuid,uuid,text,date,date,text,numeric,jsonb,text) from public,anon;
revoke all on function public.update_quotation_draft(uuid,uuid,date,date,text,numeric,jsonb,text) from public,anon;
revoke all on function public.cancel_quotation(uuid,text) from public,anon;
revoke all on function public.convert_quotation_to_invoice(uuid,uuid,text) from public,anon;
grant execute on function public.create_quotation(uuid,uuid,uuid,text,date,date,text,numeric,jsonb,text) to authenticated;
grant execute on function public.update_quotation_draft(uuid,uuid,date,date,text,numeric,jsonb,text) to authenticated;
grant execute on function public.cancel_quotation(uuid,text) to authenticated;
grant execute on function public.convert_quotation_to_invoice(uuid,uuid,text) to authenticated;
