-- The settlement and register views called private.has_permission() once per document and
-- private.invoice_paid_amount / invoice_returned_amount / invoice_refunded_amount /
-- purchase_invoice_additional_cost_for_document once per row, plus
-- private.invoice_manual_settlement_pool once per party. Measured on Production 2026-12-27:
-- invoice_settlement_status took 762 ms for 252 documents and the register list 2.4-5.5 s per page.
--
-- Both views now resolve permissions once per branch, compute the same amounts set-wise, and reach
-- the cash/return tables through two SECURITY DEFINER helpers so a narrow role keeps seeing the same
-- settled amounts it saw through the per-row definer functions.
--
-- Values are unchanged: compared with EXCEPT ALL in both directions (Production and Test), zero rows
-- differ on every column except invoice_register.search_text, whose string_agg never had an ORDER BY.

create or replace function private.invoice_settlement_amounts()
returns table(invoice_document_id uuid, paid_amount numeric, returned_amount numeric, refunded_amount numeric)
language sql
stable
security definer
set search_path = ''
as $function$
  with sales_branches as (
    select b.id from public.branches b
    where private.has_any_permission(array['sales.view','sales.create','sales.post'], b.id)
  ), purchase_branches as (
    select b.id from public.branches b
    where private.has_any_permission(array['purchases.view','purchases.create','purchases.post'], b.id)
  ), docs as (
    select d.id, d.branch_id, d.organization_id, d.document_type
    from public.documents d
    where d.status = 'posted'
      and d.document_type in ('sales_invoice','purchase_invoice')
      and ((d.document_type = 'sales_invoice' and d.branch_id in (select id from sales_branches))
        or (d.document_type = 'purchase_invoice' and d.branch_id in (select id from purchase_branches)))
  ), paid as (
    select a.invoice_document_id, sum(a.allocated_amount) as amount
    from public.cash_document_allocations a
    join public.cash_documents cd on cd.id = a.cash_document_id
    join docs d on d.id = a.invoice_document_id
    where cd.status = 'posted'
      and cd.branch_id = d.branch_id and cd.organization_id = d.organization_id
      and ((d.document_type = 'sales_invoice' and cd.document_type = 'receipt')
        or (d.document_type = 'purchase_invoice' and cd.document_type = 'payment'))
    group by a.invoice_document_id
  ), returned as (
    select x.invoice_document_id, sum(x.total_amount) as amount
    from (
      select r.sales_invoice_document_id as invoice_document_id, r.total_amount
      from public.sales_returns r join docs d on d.id = r.sales_invoice_document_id
      where r.status = 'posted' and d.document_type = 'sales_invoice'
        and r.branch_id = d.branch_id and r.organization_id = d.organization_id
      union all
      select r.purchase_invoice_document_id, r.total_amount
      from public.purchase_returns r join docs d on d.id = r.purchase_invoice_document_id
      where r.status = 'posted' and d.document_type = 'purchase_invoice'
        and r.branch_id = d.branch_id and r.organization_id = d.organization_id
    ) x
    group by x.invoice_document_id
  ), refunded as (
    select x.invoice_document_id, sum(x.allocated_amount) as amount
    from (
      select r.sales_invoice_document_id as invoice_document_id, a.allocated_amount
      from public.cash_document_return_allocations a
      join public.cash_documents cd on cd.id = a.cash_document_id
      join public.sales_returns r on r.id = a.sales_return_id
      join docs d on d.id = r.sales_invoice_document_id
      where cd.status = 'posted' and cd.document_type = 'customer_refund'
        and cd.branch_id = d.branch_id and cd.organization_id = d.organization_id
        and r.status = 'posted' and r.branch_id = d.branch_id and r.organization_id = d.organization_id
        and d.document_type = 'sales_invoice'
      union all
      select r.purchase_invoice_document_id, a.allocated_amount
      from public.cash_document_return_allocations a
      join public.cash_documents cd on cd.id = a.cash_document_id
      join public.purchase_returns r on r.id = a.purchase_return_id
      join docs d on d.id = r.purchase_invoice_document_id
      where cd.status = 'posted' and cd.document_type = 'supplier_refund'
        and cd.branch_id = d.branch_id and cd.organization_id = d.organization_id
        and r.status = 'posted' and r.branch_id = d.branch_id and r.organization_id = d.organization_id
        and d.document_type = 'purchase_invoice'
    ) x
    group by x.invoice_document_id
  )
  select d.id,
         coalesce(p.amount, 0),
         coalesce(r.amount, 0),
         coalesce(f.amount, 0)
  from docs d
  left join paid p on p.invoice_document_id = d.id
  left join returned r on r.invoice_document_id = d.id
  left join refunded f on f.invoice_document_id = d.id
$function$;

revoke all on function private.invoice_settlement_amounts() from public, anon;
grant execute on function private.invoice_settlement_amounts() to authenticated;

create or replace function private.invoice_manual_settlement_pools()
returns table(branch_id uuid, party_id uuid, account_code text, pool_base numeric)
language sql
stable
security definer
set search_path = ''
as $function$
  with branch_permission as (
    select b.id as branch_id,
           b.organization_id,
           private.has_any_permission(array['sales.view','sales.create','sales.post','dashboard.view','reports.view','accounting.view','treasury.view','treasury.manage'], b.id) as sales_ok,
           private.has_any_permission(array['purchases.view','purchases.create','purchases.post','dashboard.view','reports.view','accounting.view','treasury.view','treasury.manage'], b.id) as purchase_ok
    from public.branches b
  ), keys as (
    select d.branch_id, d.party_id,
           case when d.document_type = 'sales_invoice' then '1200' else '2100' end::text as account_code
    from public.documents d
    where d.status = 'posted' and d.document_type in ('sales_invoice','purchase_invoice')
    group by 1, 2, 3
  )
  select k.branch_id,
         k.party_id,
         k.account_code,
         greatest(coalesce(sum(
           case k.account_code
             when '1200' then coalesce(jl.credit, 0) - coalesce(jl.debit, 0)
             else coalesce(jl.debit, 0) - coalesce(jl.credit, 0)
           end), 0), 0)
  from keys k
  join branch_permission bp on bp.branch_id = k.branch_id
    and ((k.account_code = '1200' and bp.sales_ok) or (k.account_code = '2100' and bp.purchase_ok))
  join public.parties p on p.id = k.party_id and p.organization_id = bp.organization_id
    and ((k.account_code = '1200' and p.party_kind in ('customer','both'))
      or (k.account_code = '2100' and p.party_kind in ('supplier','both','subcontractor')))
  left join public.journals j on j.branch_id = k.branch_id and j.organization_id = bp.organization_id
    and j.status = 'posted'
    and coalesce(j.journal_number, '') !~ '^MGRJV-P[0-9]+$'
    and coalesce(j.description, '') !~ '^Reversal of MGRJV-P[0-9]+[[:space:]]—'
    and not exists (select 1 from public.sales_invoices si where si.journal_id = j.id)
    and not exists (select 1 from public.purchase_invoices pi where pi.journal_id = j.id)
    and not exists (select 1 from public.cash_documents cd where cd.journal_id = j.id and cd.organization_id = j.organization_id)
    and not exists (select 1 from public.sales_returns sr where sr.journal_id = j.id and sr.organization_id = j.organization_id)
    and not exists (select 1 from public.purchase_returns pr where pr.journal_id = j.id and pr.organization_id = j.organization_id)
    and not exists (select 1 from public.journals original
                    where original.id = j.reversal_of and original.branch_id = j.branch_id
                      and original.journal_number ~ '^MGRJV-P[0-9]+$')
  left join public.journal_lines jl on jl.journal_id = j.id
    and jl.party_id = k.party_id and jl.account_code = k.account_code
  group by 1, 2, 3
$function$;

revoke all on function private.invoice_manual_settlement_pools() from public, anon;
grant execute on function private.invoice_manual_settlement_pools() to authenticated;

create or replace view public.invoice_settlement_status
with (security_invoker = true, security_barrier = true) as
WITH sales_branches AS MATERIALIZED (
  SELECT b.id AS branch_id FROM public.branches b
  WHERE private.has_any_permission(ARRAY['sales.view','sales.create','sales.post'], b.id)
), purchase_branches AS MATERIALIZED (
  SELECT b.id AS branch_id FROM public.branches b
  WHERE private.has_any_permission(ARRAY['purchases.view','purchases.create','purchases.post'], b.id)
), all_docs AS MATERIALIZED (
  SELECT d.id, d.organization_id, d.branch_id, d.document_type, d.document_number, d.party_id,
         d.currency_code, d.exchange_rate, d.document_date, d.due_date,
         d.header_discount_amount, d.tax_amount
  FROM public.documents d
  WHERE d.status = 'posted'
    AND d.document_type IN ('sales_invoice','purchase_invoice')
    AND ((d.document_type = 'sales_invoice' AND d.branch_id IN (SELECT branch_id FROM sales_branches))
      OR (d.document_type = 'purchase_invoice' AND d.branch_id IN (SELECT branch_id FROM purchase_branches)))
), line_totals AS (
  SELECT dl.document_id, COALESCE(sum(dl.line_total), 0) AS subtotal
  FROM public.document_lines dl
  JOIN all_docs d ON d.id = dl.document_id
  GROUP BY dl.document_id
), settlement_amounts AS MATERIALIZED (
  SELECT * FROM private.invoice_settlement_amounts()
), purchase_docs AS (
  SELECT d.id, d.branch_id, d.document_number, d.currency_code
  FROM all_docs d
  WHERE d.document_type = 'purchase_invoice' AND d.document_number ~ '^[0-9]+$'
), purchase_companions AS (
  SELECT d.id AS document_id, d.branch_id, j.id AS journal_id
  FROM purchase_docs d
  JOIN public.journals j ON j.branch_id = d.branch_id AND j.status = 'posted'
    AND j.journal_number = 'MGRJV-P' || d.document_number
), purchase_linked_journals AS (
  SELECT c.document_id, c.journal_id FROM purchase_companions c
  UNION
  SELECT c.document_id, j.id
  FROM purchase_companions c
  JOIN public.journals j ON j.reversal_of = c.journal_id AND j.branch_id = c.branch_id AND j.status = 'posted'
  UNION
  SELECT d.id, j.id
  FROM purchase_docs d
  JOIN purchase_companions c ON c.document_id = d.id
  JOIN public.journals j ON j.branch_id = d.branch_id AND j.status = 'posted'
    AND substring(j.description FROM '^Reversal of MGRJV-P([0-9]+)[[:space:]]—') = d.document_number
), purchase_grouped_costs AS (
  SELECT l.document_id, jl.account_id, jl.account_code, COALESCE(jl.currency_code::text, '') AS currency_code,
         sum(COALESCE(jl.debit, 0) - COALESCE(jl.credit, 0)) AS amount
  FROM purchase_linked_journals l
  JOIN public.journal_lines jl ON jl.journal_id = l.journal_id
  GROUP BY l.document_id, jl.account_id, jl.account_code, jl.currency_code
  HAVING abs(sum(COALESCE(jl.debit, 0) - COALESCE(jl.credit, 0))) > 0.005
), purchase_costs AS (
  SELECT d.id AS document_id,
         COALESCE(sum(g.amount) FILTER (
           WHERE g.account_code <> '2100' AND g.account_code <> '0001'
             AND (g.currency_code = '' OR g.currency_code = d.currency_code::text OR d.currency_code IS NULL)
         ), 0) AS additional_cost
  FROM purchase_docs d
  LEFT JOIN purchase_grouped_costs g ON g.document_id = d.id
  GROUP BY d.id
), base_calc AS (
  SELECT d.id, d.organization_id, d.branch_id, d.document_type, d.party_id, d.currency_code,
         d.document_date, d.due_date,
         COALESCE(NULLIF(d.exchange_rate, 0), 1) AS rate,
         GREATEST(
           COALESCE(lt.subtotal, 0) - COALESCE(d.header_discount_amount, 0) + COALESCE(d.tax_amount, 0)
           + CASE WHEN d.document_type = 'purchase_invoice' THEN COALESCE(pc.additional_cost, 0) ELSE 0 END,
           0
         ) AS net_ccy,
         COALESCE(sa.paid_amount, 0) AS voucher_paid_ccy,
         COALESCE(sa.returned_amount, 0) AS returned_ccy,
         COALESCE(sa.refunded_amount, 0) AS refunded_ccy
  FROM all_docs d
  LEFT JOIN line_totals lt ON lt.document_id = d.id
  LEFT JOIN settlement_amounts sa ON sa.invoice_document_id = d.id
  LEFT JOIN purchase_costs pc ON pc.document_id = d.id
), with_before_manual AS (
  SELECT b.id, b.organization_id, b.branch_id, b.document_type, b.party_id, b.currency_code,
         b.document_date, b.due_date, b.rate, b.net_ccy, b.voucher_paid_ccy, b.returned_ccy, b.refunded_ccy,
         GREATEST(b.net_ccy - b.voucher_paid_ccy - b.returned_ccy + b.refunded_ccy, 0) AS rem_before_ccy,
         GREATEST(b.net_ccy - b.voucher_paid_ccy - b.returned_ccy + b.refunded_ccy, 0)
           * COALESCE(NULLIF(b.rate, 0), 1) AS rem_before_base
  FROM base_calc b
), manual_pools AS MATERIALIZED (
  SELECT * FROM private.invoice_manual_settlement_pools()
), fifo AS (
  SELECT b.id, b.organization_id, b.branch_id, b.document_type, b.party_id, b.currency_code,
         b.document_date, b.due_date, b.rate, b.net_ccy, b.voucher_paid_ccy, b.returned_ccy, b.refunded_ccy,
         b.rem_before_ccy, b.rem_before_base,
         COALESCE(m.pool_base, 0) AS pool_base,
         COALESCE(sum(b.rem_before_base) OVER (
           PARTITION BY b.branch_id, b.party_id, b.document_type
           ORDER BY b.document_date, b.id ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING
         ), 0) AS cum_before_base
  FROM with_before_manual b
  LEFT JOIN manual_pools m ON m.branch_id = b.branch_id AND m.party_id = b.party_id
    AND m.account_code = CASE WHEN b.document_type = 'sales_invoice' THEN '1200' ELSE '2100' END
), allocated AS (
  SELECT fifo.id, fifo.organization_id, fifo.branch_id, fifo.document_type, fifo.party_id, fifo.currency_code,
         fifo.document_date, fifo.due_date, fifo.rate, fifo.net_ccy, fifo.voucher_paid_ccy, fifo.returned_ccy,
         fifo.refunded_ccy, fifo.rem_before_ccy, fifo.rem_before_base, fifo.pool_base, fifo.cum_before_base,
         LEAST(GREATEST(fifo.pool_base - fifo.cum_before_base, 0), fifo.rem_before_base) AS manual_alloc_base
  FROM fifo
)
SELECT a.id AS invoice_document_id,
       a.organization_id,
       a.branch_id,
       a.document_type,
       a.party_id,
       a.currency_code,
       a.document_date,
       a.due_date,
       a.net_ccy::numeric(20,4) AS invoice_total,
       LEAST(a.voucher_paid_ccy + a.manual_alloc_base / a.rate,
             GREATEST(a.net_ccy - a.returned_ccy + a.refunded_ccy, 0))::numeric(20,4) AS paid_amount,
       LEAST(a.returned_ccy, a.net_ccy)::numeric(20,4) AS returned_amount,
       GREATEST(a.net_ccy - (a.voucher_paid_ccy + a.manual_alloc_base / a.rate) - a.returned_ccy + a.refunded_ccy, 0)::numeric(20,4) AS outstanding_amount,
       CASE
         WHEN a.net_ccy <= (a.voucher_paid_ccy + a.manual_alloc_base / a.rate + a.returned_ccy - a.refunded_ccy + 0.005) THEN 'settled'
         WHEN (a.voucher_paid_ccy + a.manual_alloc_base / a.rate) > 0 OR a.returned_ccy > 0 THEN 'partial'
         ELSE 'unpaid'
       END AS payment_status,
       (a.manual_alloc_base / a.rate)::numeric(20,4) AS journal_settled_amount
FROM allocated a
WHERE (a.document_type = 'sales_invoice'
       AND EXISTS (SELECT 1 FROM public.sales_invoices si WHERE si.document_id = a.id AND si.journal_id IS NOT NULL))
   OR (a.document_type = 'purchase_invoice'
       AND EXISTS (SELECT 1 FROM public.purchase_invoices pi WHERE pi.document_id = a.id AND pi.journal_id IS NOT NULL));

create or replace view public.invoice_register
with (security_invoker = true, security_barrier = true) as
WITH sales_branches AS MATERIALIZED (
  SELECT b.id AS branch_id FROM public.branches b
  WHERE private.has_any_permission(ARRAY['sales.view','sales.create','sales.post','sales.manage','reports.view'], b.id)
), purchase_branches AS MATERIALIZED (
  SELECT b.id AS branch_id FROM public.branches b
  WHERE private.has_any_permission(ARRAY['purchases.view','purchases.create','purchases.receive','purchases.manage','reports.view'], b.id)
), register_docs AS NOT MATERIALIZED (
         SELECT d_1.id,
            d_1.organization_id,
            d_1.branch_id,
            d_1.document_type,
            d_1.document_number,
            d_1.document_date,
            d_1.status,
            d_1.party_id,
            d_1.currency_code,
            d_1.due_date,
            d_1.notes,
            d_1.tax_amount,
            d_1.header_discount_amount
           FROM documents d_1
          WHERE (d_1.document_type = ANY (ARRAY['sales_invoice'::text, 'purchase_invoice'::text])) AND ((d_1.document_type = 'sales_invoice'::text AND d_1.branch_id IN (SELECT branch_id FROM sales_branches)) OR (d_1.document_type = 'purchase_invoice'::text AND d_1.branch_id IN (SELECT branch_id FROM purchase_branches)))
        ), line_aggregates AS NOT MATERIALIZED (
         SELECT d_1.id AS document_id,
            COALESCE(sum(dl.line_total), 0::numeric) AS line_subtotal,
            GREATEST(COALESCE(sum(dl.line_total), 0::numeric) - COALESCE(d_1.header_discount_amount, 0::numeric), 0::numeric) AS invoice_total,
            string_agg(concat_ws(' '::text, pr.sku, pr.name_ar, pr.name_en, pr.barcode), ' '::text) AS product_search
           FROM register_docs d_1
             LEFT JOIN document_lines dl ON dl.document_id = d_1.id
             LEFT JOIN products pr ON pr.id = dl.product_id
          GROUP BY d_1.id, d_1.header_discount_amount
        ), purchase_docs AS NOT MATERIALIZED (
         SELECT d_1.id,
            d_1.branch_id,
            d_1.document_number,
            d_1.currency_code
           FROM register_docs d_1
          WHERE d_1.document_type = 'purchase_invoice'::text AND d_1.status = 'posted'::text AND d_1.document_number ~ '^[0-9]+$'::text
        ), purchase_companions AS NOT MATERIALIZED (
         SELECT d_1.id AS document_id,
            d_1.branch_id,
            j.id AS journal_id
           FROM purchase_docs d_1
             JOIN journals j ON j.branch_id = d_1.branch_id AND j.status = 'posted'::text AND j.journal_number = ('MGRJV-P'::text || d_1.document_number)
        ), purchase_linked_journals AS NOT MATERIALIZED (
         SELECT purchase_companions.document_id,
            purchase_companions.journal_id
           FROM purchase_companions
        UNION
         SELECT c.document_id,
            j.id
           FROM purchase_companions c
             JOIN journals j ON j.reversal_of = c.journal_id AND j.branch_id = c.branch_id AND j.status = 'posted'::text
        UNION
         SELECT d_1.id,
            j.id
           FROM purchase_docs d_1
             JOIN purchase_companions c ON c.document_id = d_1.id
             JOIN journals j ON j.branch_id = d_1.branch_id AND j.status = 'posted'::text AND "substring"(j.description, '^Reversal of MGRJV-P([0-9]+)[[:space:]]—'::text) = d_1.document_number
        ), purchase_grouped_costs AS NOT MATERIALIZED (
         SELECT l.document_id,
            jl.account_id,
            jl.account_code,
            COALESCE(jl.currency_code::text, ''::text) AS currency_code,
            sum(COALESCE(jl.debit, 0::numeric) - COALESCE(jl.credit, 0::numeric)) AS amount
           FROM purchase_linked_journals l
             JOIN journal_lines jl ON jl.journal_id = l.journal_id
          GROUP BY l.document_id, jl.account_id, jl.account_code, jl.currency_code
         HAVING abs(sum(COALESCE(jl.debit, 0::numeric) - COALESCE(jl.credit, 0::numeric))) > 0.005
        ), purchase_costs AS NOT MATERIALIZED (
         SELECT d_1.id AS document_id,
            COALESCE(sum(g.amount) FILTER (WHERE g.account_code <> '2100'::text AND g.account_code <> '0001'::text AND (g.currency_code = ''::text OR g.currency_code = d_1.currency_code::text OR d_1.currency_code IS NULL)), 0::numeric) AS additional_cost
           FROM purchase_docs d_1
             LEFT JOIN purchase_grouped_costs g ON g.document_id = d_1.id
          GROUP BY d_1.id
        )
 SELECT d.id AS document_id,
    d.organization_id,
    d.branch_id,
    d.document_type,
    d.document_number,
    d.document_date,
    d.status,
    d.party_id,
    p.party_code,
    p.name_ar AS party_name_ar,
    p.name_en AS party_name_en,
    d.currency_code,
    d.due_date,
    d.notes,
    COALESCE(si.warehouse_id, pi.warehouse_id) AS warehouse_id,
    w.name_ar AS warehouse_name_ar,
    w.name_en AS warehouse_name_en,
    COALESCE(si.journal_id, pi.journal_id) AS journal_id,
        CASE
            WHEN d.document_type = 'purchase_invoice'::text THEN GREATEST(COALESCE(s.invoice_total, COALESCE(lines.line_subtotal, 0::numeric) - COALESCE(d.header_discount_amount, 0::numeric) + COALESCE(d.tax_amount, 0::numeric) + COALESCE(pc.additional_cost, 0::numeric), 0::numeric), 0::numeric)::numeric(20,4)
            ELSE COALESCE(s.invoice_total, lines.invoice_total, 0::numeric)::numeric(20,4)
        END AS invoice_total,
    COALESCE(s.paid_amount, 0::numeric)::numeric(20,4) AS paid_amount,
    COALESCE(s.returned_amount, 0::numeric)::numeric(20,4) AS returned_amount,
        CASE
            WHEN d.document_type = 'purchase_invoice'::text THEN GREATEST(COALESCE(s.outstanding_amount, COALESCE(lines.line_subtotal, 0::numeric) - COALESCE(d.header_discount_amount, 0::numeric) + COALESCE(d.tax_amount, 0::numeric) + COALESCE(pc.additional_cost, 0::numeric)), 0::numeric)::numeric(20,4)
            ELSE COALESCE(s.outstanding_amount, 0::numeric)::numeric(20,4)
        END AS outstanding_amount,
        CASE
            WHEN d.document_type = 'purchase_invoice'::text AND s.invoice_document_id IS NOT NULL THEN
            CASE
                WHEN GREATEST(COALESCE(s.outstanding_amount, 0::numeric), 0::numeric) <= 0.005 THEN 'settled'::text
                WHEN COALESCE(s.paid_amount, 0::numeric) > 0::numeric OR COALESCE(s.returned_amount, 0::numeric) > 0::numeric THEN 'partial'::text
                ELSE 'unpaid'::text
            END
            ELSE s.payment_status
        END AS payment_status,
    concat_ws(' '::text, d.document_number, p.party_code, p.name_ar, p.name_en, lines.product_search) AS search_text,
    COALESCE(d.header_discount_amount, 0::numeric)::numeric(20,4) AS header_discount_amount
   FROM register_docs d
     LEFT JOIN parties p ON p.id = d.party_id
     LEFT JOIN sales_invoices si ON si.document_id = d.id AND d.document_type = 'sales_invoice'::text
     LEFT JOIN purchase_invoices pi ON pi.document_id = d.id AND d.document_type = 'purchase_invoice'::text
     LEFT JOIN warehouses w ON w.id = COALESCE(si.warehouse_id, pi.warehouse_id)
     LEFT JOIN invoice_settlement_status s ON s.invoice_document_id = d.id
     LEFT JOIN line_aggregates lines ON lines.document_id = d.id
     LEFT JOIN purchase_costs pc ON pc.document_id = d.id;
