-- Fix invoice settlement totals to include the separately stored tax_amount.
-- Invoice line_total is before tax; omitting documents.tax_amount understated
-- dashboard totals, settlement totals and outstanding balances whenever tax
-- was configured. This preserves header-discount, return/refund and FIFO logic.
begin;

CREATE OR REPLACE FUNCTION public.dashboard_invoice_outstanding(p_branch_id uuid, p_as_of_date date)
 RETURNS TABLE(invoice_id uuid, document_type text, party_id uuid, document_date date, due_date date, exchange_rate numeric, invoice_total numeric, remaining numeric, paid_amount numeric, returned_amount numeric, refunded_amount numeric, document_number text, currency_code text)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if p_branch_id is null then
    raise exception 'A valid branch is required' using errcode = '22023';
  end if;
  if not private.has_any_permission(array['dashboard.view','sales.view','sales.create','sales.post','purchases.view','purchases.create','purchases.post','purchases.receive','accounting.view','reports.view','treasury.view','treasury.manage'], p_branch_id) then
    raise exception 'Invoice outstanding permission required' using errcode = '42501';
  end if;

  return query
  with docs as (
    select d.*
    from public.documents d
    where d.branch_id = p_branch_id
      and d.status = 'posted'
      and (
        (d.document_type='sales_invoice' and private.has_any_permission(array['sales.view','sales.create','sales.post','dashboard.view','reports.view','accounting.view','treasury.view','treasury.manage'],p_branch_id))
        or
        (d.document_type='purchase_invoice' and private.has_any_permission(array['purchases.view','purchases.create','purchases.post','dashboard.view','reports.view','accounting.view','treasury.view','treasury.manage'],p_branch_id))
      )
      and (p_as_of_date is null or d.document_date <= p_as_of_date)
  ),
  line_totals as (
    select dl.document_id, coalesce(sum(dl.line_total), 0) as subtotal
    from public.document_lines dl
    join docs d on d.id = dl.document_id
    group by dl.document_id
  ),
  paid as (
    select d.id as invoice_document_id, private.invoice_paid_amount(d.id) as paid_amount
    from docs d
  ),
  returned as (
    select d.id as agg_invoice_id, private.invoice_returned_amount(d.id) as returned_amount
    from docs d
  ),
  returned_totals as (
    select r.agg_invoice_id, coalesce(sum(r.returned_amount), 0) as returned_amount
    from returned r group by r.agg_invoice_id
  ),
  refunded as (
    select d.id as agg_invoice_id, private.invoice_refunded_amount(d.id) as refunded_amount
    from docs d
  ),
  refunded_totals as (
    select r.agg_invoice_id, coalesce(sum(r.refunded_amount), 0) as refunded_amount
    from refunded r group by r.agg_invoice_id
  ),
  base_calc as (
    select d.id, d.branch_id, d.document_type, d.party_id, d.document_date, d.due_date,
           coalesce(nullif(d.exchange_rate, 0), 1) as rate,
           greatest(coalesce(lt.subtotal, 0) - coalesce(d.header_discount_amount, 0) + coalesce(d.tax_amount, 0), 0) as net_ccy,
           coalesce(p.paid_amount, 0) as voucher_paid_ccy,
           coalesce(rt.returned_amount, 0) as returned_ccy,
           coalesce(rf.refunded_amount, 0) as refunded_ccy,
           d.document_number, d.currency_code
    from docs d
    left join line_totals lt on lt.document_id = d.id
    left join paid p on p.invoice_document_id = d.id
    left join returned_totals rt on rt.agg_invoice_id = d.id
    left join refunded_totals rf on rf.agg_invoice_id = d.id
  ),
  with_before_manual as (
    select *,
           greatest(net_ccy - voucher_paid_ccy - returned_ccy + refunded_ccy, 0) as rem_before_ccy,
           greatest(net_ccy - voucher_paid_ccy - returned_ccy + refunded_ccy, 0)
             * coalesce(nullif(rate, 0), 1) as rem_before_base
    from base_calc
  ),
  manual_pool_keys as (
    select distinct d.branch_id, d.party_id,
      case when d.document_type='sales_invoice' then '1200' else '2100' end as account_code
    from base_calc d
  ),
  manual_pools as (
    select k.branch_id, k.party_id, k.account_code,
      private.invoice_manual_settlement_pool(k.branch_id,k.party_id,k.account_code) as pool_base
    from manual_pool_keys k
  ),
  fifo as (
    select b.*,
           coalesce(m.pool_base, 0) as pool_base,
           coalesce(sum(b.rem_before_base) over (
             partition by b.branch_id, b.party_id, b.document_type
             order by b.document_date asc, b.id asc
             rows between unbounded preceding and 1 preceding), 0) as cum_before_base
    from with_before_manual b
    left join manual_pools m
      on m.branch_id = b.branch_id
     and m.party_id = b.party_id
     and m.account_code = case when b.document_type = 'sales_invoice' then '1200' else '2100' end
  ),
  allocated as (
    select *,
           least(greatest(pool_base - cum_before_base, 0), rem_before_base) as manual_alloc_base
    from fifo
  )
  select
    a.id,
    a.document_type,
    a.party_id,
    a.document_date,
    a.due_date,
    a.rate,
    a.net_ccy,
    greatest(a.net_ccy - a.voucher_paid_ccy - a.manual_alloc_base / a.rate - a.returned_ccy + a.refunded_ccy, 0),
    a.voucher_paid_ccy + a.manual_alloc_base / a.rate,
    a.returned_ccy,
    a.refunded_ccy,
    a.document_number,
    a.currency_code::text
  from allocated a
  order by a.document_date desc;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.invoice_settlement_for_branch(p_branch_id uuid, p_party_id uuid DEFAULT NULL::uuid, p_invoice_ids uuid[] DEFAULT NULL::uuid[], p_open_only boolean DEFAULT false, p_limit integer DEFAULT NULL::integer, p_offset integer DEFAULT 0)
 RETURNS TABLE(invoice_document_id uuid, organization_id uuid, branch_id uuid, document_type text, party_id uuid, currency_code text, document_date date, due_date date, invoice_total numeric, paid_amount numeric, returned_amount numeric, outstanding_amount numeric, payment_status text, journal_settled_amount numeric)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
#variable_conflict use_column
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if p_branch_id is null then
    raise exception 'A valid branch is required' using errcode = '22023';
  end if;
  if not private.has_any_permission(array['sales.view','sales.create','sales.post','purchases.view','purchases.create','purchases.post','treasury.view','treasury.manage','dashboard.view','reports.view','accounting.view'], p_branch_id) then
    raise exception 'Invoice settlement permission required' using errcode = '42501';
  end if;

  return query
  with scoped_parties as (
    select distinct d0.party_id as party_id
    from public.documents d0
    where p_invoice_ids is not null
      and d0.id = any (p_invoice_ids)
      and d0.branch_id = p_branch_id
      and d0.party_id is not null
  ),
  all_docs as (
    select d.*
    from public.documents d
    where d.status = 'posted'
      and d.document_type in ('sales_invoice', 'purchase_invoice')
      and d.branch_id = p_branch_id
      and (
        (d.document_type='sales_invoice' and private.has_any_permission(array['sales.view','sales.create','sales.post'],d.branch_id))
        or
        (d.document_type='purchase_invoice' and private.has_any_permission(array['purchases.view','purchases.create','purchases.post'],d.branch_id))
      )
      and (p_party_id is null or d.party_id = p_party_id)
      and (p_invoice_ids is null or d.party_id in (select sp.party_id from scoped_parties sp))
  ),
  line_totals as (
    select dl.document_id, coalesce(sum(dl.line_total), 0) as subtotal
    from public.document_lines dl
    join all_docs d on d.id = dl.document_id
    group by dl.document_id
  ),
  voucher_paid as (
    select d.id as invoice_document_id, private.invoice_paid_amount(d.id) as paid_amount
    from all_docs d
  ),
  returned_agg as (
    select d.id as agg_invoice_id, private.invoice_returned_amount(d.id) as returned_amount
    from all_docs d
  ),
  returned_totals as (
    select agg_invoice_id, coalesce(sum(returned_amount), 0) as returned_amount
    from returned_agg group by agg_invoice_id
  ),
  refunded_agg as (
    select d.id as agg_invoice_id, private.invoice_refunded_amount(d.id) as refunded_amount
    from all_docs d
  ),
  refunded_totals as (
    select agg_invoice_id, coalesce(sum(refunded_amount), 0) as refunded_amount
    from refunded_agg group by agg_invoice_id
  ),
  base_calc as (
    select d.id, d.organization_id, d.branch_id, d.document_type, d.party_id,
           d.currency_code, d.document_date, d.due_date,
           coalesce(nullif(d.exchange_rate, 0), 1) as rate,
           greatest(coalesce(lt.subtotal, 0) - coalesce(d.header_discount_amount, 0) + coalesce(d.tax_amount, 0), 0) as net_ccy,
           coalesce(vp.paid_amount, 0) as voucher_paid_ccy,
           coalesce(rt.returned_amount, 0) as returned_ccy,
           coalesce(rf.refunded_amount, 0) as refunded_ccy
    from all_docs d
    left join line_totals lt on lt.document_id = d.id
    left join voucher_paid vp on vp.invoice_document_id = d.id
    left join returned_totals rt on rt.agg_invoice_id = d.id
    left join refunded_totals rf on rf.agg_invoice_id = d.id
  ),
  with_before_manual as (
    select *,
           greatest(net_ccy - voucher_paid_ccy - returned_ccy + refunded_ccy, 0) as rem_before_ccy,
           greatest(net_ccy - voucher_paid_ccy - returned_ccy + refunded_ccy, 0)
             * coalesce(nullif(rate, 0), 1) as rem_before_base
    from base_calc
  ),
  manual_pool_keys as (
    select distinct d.branch_id, d.party_id,
      case when d.document_type='sales_invoice' then '1200' else '2100' end as account_code
    from with_before_manual d
  ),
  manual_pools as (
    select k.branch_id, k.party_id, k.account_code,
      private.invoice_manual_settlement_pool(k.branch_id,k.party_id,k.account_code) as pool_base
    from manual_pool_keys k
  ),
  fifo as (
    select b.*,
           coalesce(m.pool_base, 0) as pool_base,
           coalesce(sum(b.rem_before_base) over (
             partition by b.branch_id, b.party_id, b.document_type
             order by b.document_date asc, b.id asc
             rows between unbounded preceding and 1 preceding), 0) as cum_before_base
    from with_before_manual b
    left join manual_pools m
      on m.branch_id = b.branch_id
     and m.party_id = b.party_id
     and m.account_code = case when b.document_type = 'sales_invoice' then '1200' else '2100' end
  ),
  allocated as (
    select *,
           least(greatest(pool_base - cum_before_base, 0), rem_before_base) as manual_alloc_base
    from fifo
  ),
  settled as (
    select
      a.id as invoice_document_id,
      a.organization_id,
      a.branch_id,
      a.document_type::text,
      a.party_id,
      a.currency_code::text,
      a.document_date,
      a.due_date,
      a.net_ccy::numeric(20,4) as invoice_total,
      least(
        a.voucher_paid_ccy + a.manual_alloc_base / a.rate,
        greatest(a.net_ccy - a.returned_ccy + a.refunded_ccy, 0)
      )::numeric(20,4) as paid_amount,
      least(a.returned_ccy, a.net_ccy)::numeric(20,4) as returned_amount,
      greatest(
        a.net_ccy
        - (a.voucher_paid_ccy + a.manual_alloc_base / a.rate)
        - a.returned_ccy
        + a.refunded_ccy,
        0
      )::numeric(20,4) as outstanding_amount,
      case
        when a.net_ccy <= ((a.voucher_paid_ccy + a.manual_alloc_base / a.rate) + a.returned_ccy - a.refunded_ccy + 0.005) then 'settled'
        when (a.voucher_paid_ccy + a.manual_alloc_base / a.rate) > 0 or a.returned_ccy > 0 then 'partial'
        else 'unpaid'
      end as payment_status,
      (a.manual_alloc_base / a.rate)::numeric(20,4) as journal_settled_amount
    from allocated a
    where (
        a.document_type = 'sales_invoice'
          and exists (
            select 1 from public.sales_invoices si
            where si.document_id = a.id and si.journal_id is not null
          )
          and private.has_any_permission(array['sales.view','sales.create','sales.post'], a.branch_id)
        or a.document_type = 'purchase_invoice'
          and exists (
            select 1 from public.purchase_invoices pi
            where pi.document_id = a.id and pi.journal_id is not null
          )
          and private.has_any_permission(array['purchases.view','purchases.create','purchases.post'], a.branch_id)
      )
  )
  select s.*
  from settled s
  where (p_invoice_ids is null or s.invoice_document_id = any (p_invoice_ids))
    and (coalesce(p_open_only, false) = false
         or s.outstanding_amount > 0.005
         or s.returned_amount > 0.005)
  order by s.document_date desc, s.invoice_document_id asc
  offset coalesce(p_offset, 0)
  limit p_limit;
end;
$function$
;

create or replace view public.invoice_settlement_status
with (security_barrier=true, security_invoker=true) as
 WITH all_docs AS (
         SELECT d.id,
            d.organization_id,
            d.branch_id,
            d.document_type,
            d.document_number,
            d.document_date,
            d.party_id,
            d.currency_code,
            d.exchange_rate,
            d.status,
            d.notes,
            d.created_by,
            d.created_at,
            d.approved_at,
            d.approved_by,
            d.due_date,
            d.header_discount_amount,
            d.header_discount_rate,
            d.tax_amount
           FROM documents d
          WHERE d.status = 'posted'::text AND (d.document_type = ANY (ARRAY['sales_invoice'::text, 'purchase_invoice'::text])) AND (d.document_type = 'sales_invoice'::text AND private.has_any_permission(ARRAY['sales.view'::text, 'sales.create'::text, 'sales.post'::text], d.branch_id) OR d.document_type = 'purchase_invoice'::text AND private.has_any_permission(ARRAY['purchases.view'::text, 'purchases.create'::text, 'purchases.post'::text], d.branch_id))
        ), line_totals AS (
         SELECT dl.document_id,
            COALESCE(sum(dl.line_total), 0::numeric) AS subtotal
           FROM document_lines dl
             JOIN all_docs d ON d.id = dl.document_id
          GROUP BY dl.document_id
        ), voucher_paid AS (
         SELECT d.id AS invoice_document_id,
            private.invoice_paid_amount(d.id) AS paid_amount
           FROM all_docs d
        ), returned_agg AS (
         SELECT d.id AS agg_invoice_id,
            private.invoice_returned_amount(d.id) AS returned_amount
           FROM all_docs d
        ), returned_totals AS (
         SELECT returned_agg.agg_invoice_id,
            COALESCE(sum(returned_agg.returned_amount), 0::numeric) AS returned_amount
           FROM returned_agg
          GROUP BY returned_agg.agg_invoice_id
        ), refunded_agg AS (
         SELECT d.id AS agg_invoice_id,
            private.invoice_refunded_amount(d.id) AS refunded_amount
           FROM all_docs d
        ), refunded_totals AS (
         SELECT refunded_agg.agg_invoice_id,
            COALESCE(sum(refunded_agg.refunded_amount), 0::numeric) AS refunded_amount
           FROM refunded_agg
          GROUP BY refunded_agg.agg_invoice_id
        ), base_calc AS (
         SELECT d.id,
            d.organization_id,
            d.branch_id,
            d.document_type,
            d.party_id,
            d.currency_code,
            d.document_date,
            d.due_date,
            COALESCE(NULLIF(d.exchange_rate, 0::numeric), 1::numeric) AS rate,
            GREATEST(COALESCE(lt.subtotal, 0::numeric) - COALESCE(d.header_discount_amount, 0::numeric) + COALESCE(d.tax_amount, 0::numeric), 0::numeric) AS net_ccy,
            COALESCE(vp.paid_amount, 0::numeric) AS voucher_paid_ccy,
            COALESCE(rt.returned_amount, 0::numeric) AS returned_ccy,
            COALESCE(rf.refunded_amount, 0::numeric) AS refunded_ccy
           FROM all_docs d
             LEFT JOIN line_totals lt ON lt.document_id = d.id
             LEFT JOIN voucher_paid vp ON vp.invoice_document_id = d.id
             LEFT JOIN returned_totals rt ON rt.agg_invoice_id = d.id
             LEFT JOIN refunded_totals rf ON rf.agg_invoice_id = d.id
        ), with_before_manual AS (
         SELECT base_calc.id,
            base_calc.organization_id,
            base_calc.branch_id,
            base_calc.document_type,
            base_calc.party_id,
            base_calc.currency_code,
            base_calc.document_date,
            base_calc.due_date,
            base_calc.rate,
            base_calc.net_ccy,
            base_calc.voucher_paid_ccy,
            base_calc.returned_ccy,
            base_calc.refunded_ccy,
            GREATEST(base_calc.net_ccy - base_calc.voucher_paid_ccy - base_calc.returned_ccy + base_calc.refunded_ccy, 0::numeric) AS rem_before_ccy,
            GREATEST(base_calc.net_ccy - base_calc.voucher_paid_ccy - base_calc.returned_ccy + base_calc.refunded_ccy, 0::numeric) * COALESCE(NULLIF(base_calc.rate, 0::numeric), 1::numeric) AS rem_before_base
           FROM base_calc
        ), manual_pool_keys AS (
         SELECT DISTINCT b.branch_id,
            b.party_id,
                CASE
                    WHEN b.document_type = 'sales_invoice'::text THEN '1200'::text
                    ELSE '2100'::text
                END AS account_code
           FROM with_before_manual b
        ), manual_pools AS (
         SELECT k.branch_id,
            k.party_id,
            k.account_code,
            private.invoice_manual_settlement_pool(k.branch_id, k.party_id, k.account_code) AS pool_base
           FROM manual_pool_keys k
        ), fifo AS (
         SELECT b.id,
            b.organization_id,
            b.branch_id,
            b.document_type,
            b.party_id,
            b.currency_code,
            b.document_date,
            b.due_date,
            b.rate,
            b.net_ccy,
            b.voucher_paid_ccy,
            b.returned_ccy,
            b.refunded_ccy,
            b.rem_before_ccy,
            b.rem_before_base,
            COALESCE(m.pool_base, 0::numeric) AS pool_base,
            COALESCE(sum(b.rem_before_base) OVER (PARTITION BY b.branch_id, b.party_id, b.document_type ORDER BY b.document_date, b.id ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), 0::numeric) AS cum_before_base
           FROM with_before_manual b
             LEFT JOIN manual_pools m ON m.branch_id = b.branch_id AND m.party_id = b.party_id AND m.account_code =
                CASE
                    WHEN b.document_type = 'sales_invoice'::text THEN '1200'::text
                    ELSE '2100'::text
                END
        ), allocated AS (
         SELECT fifo.id,
            fifo.organization_id,
            fifo.branch_id,
            fifo.document_type,
            fifo.party_id,
            fifo.currency_code,
            fifo.document_date,
            fifo.due_date,
            fifo.rate,
            fifo.net_ccy,
            fifo.voucher_paid_ccy,
            fifo.returned_ccy,
            fifo.refunded_ccy,
            fifo.rem_before_ccy,
            fifo.rem_before_base,
            fifo.pool_base,
            fifo.cum_before_base,
            LEAST(GREATEST(fifo.pool_base - fifo.cum_before_base, 0::numeric), fifo.rem_before_base) AS manual_alloc_base
           FROM fifo
        )
 SELECT id AS invoice_document_id,
    organization_id,
    branch_id,
    document_type,
    party_id,
    currency_code,
    document_date,
    due_date,
    net_ccy::numeric(20,4) AS invoice_total,
    LEAST(voucher_paid_ccy + manual_alloc_base / rate, GREATEST(net_ccy - returned_ccy + refunded_ccy, 0::numeric))::numeric(20,4) AS paid_amount,
    LEAST(returned_ccy, net_ccy)::numeric(20,4) AS returned_amount,
    GREATEST(net_ccy - (voucher_paid_ccy + manual_alloc_base / rate) - returned_ccy + refunded_ccy, 0::numeric)::numeric(20,4) AS outstanding_amount,
        CASE
            WHEN net_ccy <= (voucher_paid_ccy + manual_alloc_base / rate + returned_ccy - refunded_ccy + 0.005) THEN 'settled'::text
            WHEN (voucher_paid_ccy + manual_alloc_base / rate) > 0::numeric OR returned_ccy > 0::numeric THEN 'partial'::text
            ELSE 'unpaid'::text
        END AS payment_status,
    (manual_alloc_base / rate)::numeric(20,4) AS journal_settled_amount
   FROM allocated a
  WHERE document_type = 'sales_invoice'::text AND (EXISTS ( SELECT 1
           FROM sales_invoices si
          WHERE si.document_id = a.id AND si.journal_id IS NOT NULL)) AND private.has_any_permission(ARRAY['sales.view'::text, 'sales.create'::text, 'sales.post'::text], branch_id) OR document_type = 'purchase_invoice'::text AND (EXISTS ( SELECT 1
           FROM purchase_invoices pi
          WHERE pi.document_id = a.id AND pi.journal_id IS NOT NULL)) AND private.has_any_permission(ARRAY['purchases.view'::text, 'purchases.create'::text, 'purchases.post'::text], branch_id);;

commit;
