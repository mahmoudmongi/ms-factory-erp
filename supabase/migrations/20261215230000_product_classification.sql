-- Product classification: manufactured vs ready-to-purchase (item 6).
-- Two nullable flags kept independent of the accounting product_kind:
--   can_manufacture    NULL = unclassified (legacy), true = may be produced
--                      in-house/outsourced, false = must never enter a
--                      production order or subcontract job.
--   can_purchase_ready NULL = unclassified, true = may be bought ready,
--                      false = must never be a purchase-invoice line.
-- Backfill is evidence-only (never by name): a BOM, a production order or a
-- subcontract job proves manufacture; a purchase invoice line proves
-- ready purchase. Everything else stays NULL for manual review.
-- product_kind / valuation accounts (1320/1330) are unchanged.
-- Reversible: drop the two columns and the guard triggers/functions.

alter table public.products
  add column if not exists can_manufacture boolean,
  add column if not exists can_purchase_ready boolean;

comment on column public.products.can_manufacture is
  'NULL=unclassified, true=manufacturable, false=blocked from production/subcontracting';
comment on column public.products.can_purchase_ready is
  'NULL=unclassified, true=purchasable ready-made, false=blocked from purchase invoice lines';

update public.products p
set can_manufacture = true
where p.can_manufacture is null
  and (
    exists (select 1 from public.boms b where b.product_id = p.id)
    or exists (select 1 from public.production_orders o where o.product_id = p.id)
    or exists (select 1 from public.subcontract_jobs j where j.product_id = p.id)
  );

update public.products p
set can_purchase_ready = true
where p.can_purchase_ready is null
  and exists (
    select 1
    from public.document_lines dl
    join public.documents d on d.id = dl.document_id
    where dl.product_id = p.id
      and d.document_type = 'purchase_invoice'
  );

-- Server-side guards: an explicit false blocks new misuse even if a client
-- picker is bypassed; NULL (unclassified) and true pass, so legacy data and
-- historical documents are never affected.
create or replace function public.guard_product_manufacture()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_can boolean;
begin
  select can_manufacture into v_can from public.products where id = new.product_id;
  if v_can is false then
    raise exception 'Product % is classified as not manufacturable', new.product_id
      using errcode = '23514';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_guard_product_manufacture_orders on public.production_orders;
create trigger trg_guard_product_manufacture_orders
  before insert or update of product_id on public.production_orders
  for each row execute function public.guard_product_manufacture();

drop trigger if exists trg_guard_product_manufacture_jobs on public.subcontract_jobs;
create trigger trg_guard_product_manufacture_jobs
  before insert or update of product_id on public.subcontract_jobs
  for each row execute function public.guard_product_manufacture();

create or replace function public.guard_product_purchase_ready()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_can boolean;
  v_type text;
begin
  if new.product_id is null then
    return new;
  end if;
  select document_type into v_type from public.documents where id = new.document_id;
  if v_type is distinct from 'purchase_invoice' then
    return new;
  end if;
  select can_purchase_ready into v_can from public.products where id = new.product_id;
  if v_can is false then
    raise exception 'Product % is classified as not purchasable ready-made', new.product_id
      using errcode = '23514';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_guard_product_purchase_ready on public.document_lines;
create trigger trg_guard_product_purchase_ready
  before insert or update of product_id on public.document_lines
  for each row execute function public.guard_product_purchase_ready();

revoke all on function public.guard_product_manufacture() from public, anon;
revoke all on function public.guard_product_purchase_ready() from public, anon;
