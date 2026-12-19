-- READ-ONLY inventory GL ↔ stock movement ↔ FIFO bridge
-- Organization scope: MSF. This script contains SELECT statements only.
-- Do not use its output to post an adjustment without source-document review
-- and Finance approval.

WITH org AS (
  SELECT id FROM public.organizations WHERE code = 'MSF'
)
-- 1) General-ledger inventory and WIP balances.
SELECT l.account_code,
       ROUND(SUM(COALESCE(l.debit,0)-COALESCE(l.credit,0)),2) AS net_debit_balance
FROM public.journal_lines l
JOIN public.journals j ON j.id=l.journal_id AND j.status='posted'
JOIN org o ON o.id=j.organization_id
WHERE l.account_code IN ('1300','1310','1320')
GROUP BY l.account_code
ORDER BY l.account_code;

-- 2) Remaining FIFO layers by product kind.
WITH org AS (SELECT id FROM public.organizations WHERE code='MSF')
SELECT p.product_kind,
       COUNT(DISTINCT p.id) AS products,
       COUNT(l.id) AS layers,
       ROUND(SUM(l.quantity_remaining),4) AS remaining_quantity,
       ROUND(SUM(l.quantity_remaining*l.unit_cost),2) AS remaining_fifo_value
FROM public.stock_cost_layers l
JOIN public.products p ON p.id=l.product_id
JOIN org o ON o.id=l.organization_id
GROUP BY p.product_kind
ORDER BY p.product_kind;

-- 3) Net stock movement value by product kind and movement type.
WITH org AS (SELECT id FROM public.organizations WHERE code='MSF')
SELECT p.product_kind,m.movement_type,
       COUNT(*) AS movement_rows,
       ROUND(SUM((m.quantity_in-m.quantity_out)*m.unit_cost),2) AS net_movement_value,
       ROUND(SUM(m.quantity_in*m.unit_cost),2) AS inbound_value,
       ROUND(SUM(m.quantity_out*m.unit_cost),2) AS outbound_value
FROM public.stock_movements m
JOIN public.products p ON p.id=m.product_id
JOIN org o ON o.id=m.organization_id
GROUP BY p.product_kind,m.movement_type
ORDER BY p.product_kind,m.movement_type;

-- 4) Posted sales invoices: total stock COGS vs GL COGS by inventory account.
-- Product kinds are listed separately so an accessory/raw-material invoice
-- is not incorrectly treated as a finished-good (1320) posting.
WITH org AS (SELECT id FROM public.organizations WHERE code='MSF'),
invoice_movements AS (
  SELECT m.source_document_id,
         SUM(m.quantity_out*m.unit_cost) AS movement_cogs,
         string_agg(DISTINCT p.product_kind, ', ' ORDER BY p.product_kind) AS product_kinds
  FROM public.stock_movements m
  JOIN public.products p ON p.id=m.product_id
  JOIN org o ON o.id=m.organization_id
  WHERE m.movement_type='sales_invoice'
  GROUP BY m.source_document_id
),
invoice_gl AS (
  SELECT journal_id,
         SUM(CASE WHEN account_code='1300' THEN COALESCE(credit,0)-COALESCE(debit,0) ELSE 0 END) AS gl_cogs_1300,
         SUM(CASE WHEN account_code='1320' THEN COALESCE(credit,0)-COALESCE(debit,0) ELSE 0 END) AS gl_cogs_1320
  FROM public.journal_lines
  GROUP BY journal_id
)
SELECT d.document_number,d.document_date,im.product_kinds,
       ROUND(COALESCE(im.movement_cogs,0),2) AS movement_cogs,
       ROUND(COALESCE(ig.gl_cogs_1300,0),2) AS gl_cogs_1300,
       ROUND(COALESCE(ig.gl_cogs_1320,0),2) AS gl_cogs_1320
FROM public.sales_invoices si
JOIN public.documents d ON d.id=si.document_id
JOIN org o ON o.id=d.organization_id
LEFT JOIN invoice_movements im ON im.source_document_id=d.id
LEFT JOIN invoice_gl ig ON ig.journal_id=si.journal_id
WHERE d.status='posted'
ORDER BY d.document_date,d.document_number;

-- 5) Subcontract finished-goods receipts: receipt GL vs movement vs remaining layer.
WITH org AS (SELECT id FROM public.organizations WHERE code='MSF')
SELECT j.job_number,r.receipt_date,r.accepted_quantity,r.unit_cost,
       ROUND(r.accepted_quantity*r.unit_cost,2) AS expected_receipt_value,
       ROUND(COALESCE(gl.gl_1320,0),2) AS gl_1320_value,
       ROUND(COALESCE(m.movement_value,0),2) AS movement_value,
       ROUND(COALESCE(fl.remaining_layer_value,0),2) AS remaining_layer_value
FROM public.subcontract_job_receipts r
JOIN public.subcontract_jobs j ON j.id=r.subcontract_job_id
JOIN org o ON o.id=j.organization_id
LEFT JOIN LATERAL (
  SELECT SUM(COALESCE(l.debit,0)-COALESCE(l.credit,0)) AS gl_1320
  FROM public.journal_lines l
  WHERE l.journal_id=r.journal_id AND l.account_code='1320'
) gl ON true
LEFT JOIN LATERAL (
  SELECT SUM((m.quantity_in-m.quantity_out)*m.unit_cost) AS movement_value
  FROM public.stock_movements m WHERE m.id=r.stock_movement_id
) m ON true
LEFT JOIN LATERAL (
  SELECT SUM(l.quantity_remaining*l.unit_cost) AS remaining_layer_value
  FROM public.stock_cost_layers l WHERE l.source_movement_id=r.stock_movement_id
) fl ON true
ORDER BY r.receipt_date,j.job_number;

-- 6) Posted 1320 journal lines with no directly linked stock movement.
-- These may be legitimate cutover/revaluation/COGS corrections; review each
-- journal's source and counter-account before treating it as an exception.
WITH org AS (SELECT id FROM public.organizations WHERE code='MSF')
SELECT j.journal_number,j.journal_date,j.description,
       ROUND(SUM(COALESCE(l.debit,0)-COALESCE(l.credit,0)),2) AS net_debit_1320,
       COUNT(*) AS line_count
FROM public.journals j
JOIN public.journal_lines l ON l.journal_id=j.id
JOIN org o ON o.id=j.organization_id
WHERE j.status='posted' AND l.account_code='1320'
  AND NOT EXISTS (
    SELECT 1 FROM public.stock_movements m WHERE m.journal_id=j.id
  )
GROUP BY j.id,j.journal_number,j.journal_date,j.description
ORDER BY ABS(SUM(COALESCE(l.debit,0)-COALESCE(l.credit,0))) DESC,j.journal_number;

-- 7) Detailed counter-account review for known cutover/reconciliation entries.
WITH org AS (SELECT id FROM public.organizations WHERE code='MSF')
SELECT j.journal_number,j.journal_date,j.description,l.account_code,
       l.description AS line_description,
       ROUND(COALESCE(l.debit,0),2) AS debit,
       ROUND(COALESCE(l.credit,0),2) AS credit,
       ROUND(COALESCE(l.debit,0)-COALESCE(l.credit,0),2) AS net
FROM public.journals j
JOIN public.journal_lines l ON l.journal_id=j.id
JOIN org o ON o.id=j.organization_id
WHERE j.status='posted'
  AND j.journal_number IN (
    'FIFO-RESTATE-2026','FIFO-CUT-PHANTOM','ADJREC05','ADJREC08',
    'ADJREC09','ADJREC10','JV-CP-20261217-8C1794',
    'MGR-JRN-040','FIFO-CUT-REV040','MGR-JRN-083','MGR-JRN-089',
    'MGR-COR2','FIFO-CUT-REVCOR2','ADJREC06','JV-STOCK-MGR-WO-1','MF-D038B39AE12D48',
    'MF-62C2AC2137E74F','MF-D073B12D405147'
  )
ORDER BY j.journal_date,j.journal_number,l.account_code;

-- 8) Manager-imported subcontract orders vs materials, receipts, movements,
-- FIFO layers and job costs. This is a reconciliation report only: no writes.
WITH org AS (SELECT id FROM public.organizations WHERE code='MSF')
SELECT j.job_number,p.name_ar AS finished_product,j.status,
       j.planned_quantity,j.received_quantity,
       COALESCE(r.receipt_rows,0) AS receipt_rows,
       ROUND(COALESCE(r.accepted_quantity,0),4) AS accepted_receipt_quantity,
       COALESCE(m.movement_rows,0) AS receipt_movement_rows,
       ROUND(COALESCE(m.receipt_quantity,0),4) AS receipt_movement_quantity,
       ROUND(COALESCE(l.remaining_quantity,0),4) AS remaining_fifo_quantity,
       ROUND(COALESCE(l.remaining_value,0),2) AS remaining_fifo_value,
       COALESCE(sm.material_lines,0) AS material_lines,
       ROUND(COALESCE(sm.planned_material_quantity,0),4) AS planned_material_quantity,
       ROUND(COALESCE(sm.sent_material_quantity,0),4) AS sent_material_quantity,
       COALESCE(mt.material_transactions,0) AS material_transactions,
       COALESCE(c.cost_rows,0) AS job_cost_rows,
       ROUND(COALESCE(c.total_job_cost,0),2) AS total_job_cost
FROM public.subcontract_jobs j
JOIN public.products p ON p.id=j.product_id
JOIN org o ON o.id=j.organization_id
LEFT JOIN LATERAL (
  SELECT COUNT(*) AS receipt_rows,SUM(accepted_quantity) AS accepted_quantity
  FROM public.subcontract_job_receipts r WHERE r.subcontract_job_id=j.id
) r ON true
LEFT JOIN LATERAL (
  SELECT COUNT(*) AS movement_rows,SUM(quantity_in) AS receipt_quantity
  FROM public.stock_movements m
  WHERE m.subcontract_job_id=j.id AND m.movement_type='subcontract_receipt'
) m ON true
LEFT JOIN LATERAL (
  SELECT SUM(l.quantity_remaining) AS remaining_quantity,
         SUM(l.quantity_remaining*l.unit_cost) AS remaining_value
  FROM public.stock_cost_layers l
  WHERE l.source_movement_id IN (
    SELECT m.id FROM public.stock_movements m
    WHERE m.subcontract_job_id=j.id AND m.movement_type='subcontract_receipt'
  )
) l ON true
LEFT JOIN LATERAL (
  SELECT COUNT(*) AS material_lines,
         SUM(planned_quantity) AS planned_material_quantity,
         SUM(sent_quantity) AS sent_material_quantity
  FROM public.subcontract_job_materials sm WHERE sm.subcontract_job_id=j.id
) sm ON true
LEFT JOIN LATERAL (
  SELECT COUNT(*) AS material_transactions
  FROM public.subcontract_job_material_transactions mt WHERE mt.subcontract_job_id=j.id
) mt ON true
LEFT JOIN LATERAL (
  SELECT COUNT(*) AS cost_rows,SUM(amount) AS total_job_cost
  FROM public.subcontract_job_costs c WHERE c.subcontract_job_id=j.id
) c ON true
WHERE j.job_number LIKE 'MGR-PO-%'
ORDER BY j.job_number;
