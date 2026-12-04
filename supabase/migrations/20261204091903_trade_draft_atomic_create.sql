-- Atomic draft document creation: header and all lines are committed together.
create or replace function public.create_draft_trade_document(
  p_organization_id uuid,
  p_branch_id uuid,
  p_document_type text,
  p_document_number text,
  p_document_date date,
  p_party_id uuid,
  p_currency_code text,
  p_exchange_rate numeric,
  p_notes text,
  p_lines jsonb
)
returns uuid
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_document_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if p_document_type not in ('sales_order','purchase_order') then
    raise exception 'Unsupported trade document type' using errcode = '22023';
  end if;
  if nullif(trim(p_document_number), '') is null then
    raise exception 'Document number is required' using errcode = '22023';
  end if;
  if p_exchange_rate is null or p_exchange_rate <= 0 then
    raise exception 'Exchange rate must be greater than zero' using errcode = '22023';
  end if;
  if jsonb_typeof(coalesce(p_lines, '[]'::jsonb)) <> 'array'
     or jsonb_array_length(coalesce(p_lines, '[]'::jsonb)) = 0 then
    raise exception 'At least one document line is required' using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_lines) l
    where coalesce((l->>'quantity')::numeric, 0) <= 0
       or coalesce((l->>'unit_price')::numeric, -1) < 0
       or coalesce((l->>'discount_amount')::numeric, 0) < 0
       or coalesce((l->>'discount_amount')::numeric, 0) >
          coalesce((l->>'quantity')::numeric, 0) * coalesce((l->>'unit_price')::numeric, 0)
  ) then
    raise exception 'Document line quantity, price or discount is invalid' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.parties p
    where p.id = p_party_id and p.organization_id = p_organization_id
      and (
        (p_document_type = 'sales_order' and p.party_kind in ('customer','both'))
        or (p_document_type = 'purchase_order' and p.party_kind in ('supplier','both'))
      )
  ) then
    raise exception 'Party is not valid for this document type' using errcode = '22023';
  end if;
  if exists (
    select 1
    from jsonb_array_elements(p_lines) l
    left join public.products p on p.id = (l->>'product_id')::uuid
    where p.id is null or p.organization_id <> p_organization_id or not p.is_active
  ) then
    raise exception 'One or more products are invalid or inactive' using errcode = '22023';
  end if;
  if exists (
    select 1
    from jsonb_array_elements(p_lines) l
    where nullif(l->>'variant_id','') is not null
      and not exists (
        select 1 from public.product_variants v
        where v.id = (l->>'variant_id')::uuid and v.product_id = (l->>'product_id')::uuid
      )
  ) then
    raise exception 'A product variant does not belong to its product' using errcode = '22023';
  end if;

  insert into public.documents (
    organization_id, branch_id, document_type, document_number, document_date,
    party_id, currency_code, exchange_rate, status, notes, created_by
  ) values (
    p_organization_id, p_branch_id, p_document_type, upper(trim(p_document_number)),
    p_document_date, p_party_id, p_currency_code, p_exchange_rate, 'draft',
    nullif(trim(p_notes), ''), auth.uid()
  )
  returning id into v_document_id;

  insert into public.document_lines (
    document_id, product_id, variant_id, quantity, unit_price, discount_amount, line_total
  )
  select
    v_document_id,
    (l->>'product_id')::uuid,
    nullif(l->>'variant_id','')::uuid,
    (l->>'quantity')::numeric,
    (l->>'unit_price')::numeric,
    coalesce((l->>'discount_amount')::numeric, 0),
    (l->>'quantity')::numeric * (l->>'unit_price')::numeric
      - coalesce((l->>'discount_amount')::numeric, 0)
  from jsonb_array_elements(p_lines) l;

  return v_document_id;
end;
$$;

revoke all on function public.create_draft_trade_document(uuid,uuid,text,text,date,uuid,text,numeric,text,jsonb) from public, anon;
grant execute on function public.create_draft_trade_document(uuid,uuid,text,text,date,uuid,text,numeric,text,jsonb) to authenticated;
