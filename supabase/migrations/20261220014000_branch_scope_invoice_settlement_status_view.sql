-- Replace legacy cross-branch manual settlement aggregation with the Test-verified
-- branch-scoped definition. Output columns remain unchanged.
CREATE OR REPLACE VIEW public.invoice_settlement_status AS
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
ALTER VIEW public.invoice_settlement_status SET (security_invoker = true, security_barrier = true);
