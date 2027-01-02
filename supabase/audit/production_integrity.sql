-- Read-only integrity audit. Safe to run against Production: SELECT statements only.
\echo '1) posted journals unbalanced (> 0.01)'
select j.id, j.journal_number, j.branch_id,
       round(sum(l.debit), 4) as debit_total,
       round(sum(l.credit), 4) as credit_total,
       round(sum(l.debit) - sum(l.credit), 4) as diff
from public.journals j
join public.journal_lines l on l.journal_id = j.id
where j.status = 'posted'
group by j.id, j.journal_number, j.branch_id
having abs(sum(l.debit) - sum(l.credit)) > 0.01
order by abs(sum(l.debit) - sum(l.credit)) desc
limit 50;

\echo '2) posted journals without lines'
select count(*) as posted_journals_without_lines
from public.journals j
where j.status = 'posted'
  and not exists (select 1 from public.journal_lines l where l.journal_id = j.id);

\echo '2b) details of posted journals without lines'
select j.id, j.journal_number, j.journal_date, j.branch_id, j.description, j.posted_at, j.created_by
from public.journals j
where j.status = 'posted'
  and not exists (select 1 from public.journal_lines l where l.journal_id = j.id)
order by j.journal_date;

\echo '3) posted sales invoices without journal_id'
select count(*) as posted_sales_invoices_without_journal
from public.sales_invoices si
where si.posted_at is not null
  and si.journal_id is null;

\echo '4) posted sales invoices whose journal is missing or not posted'
select count(*) as posted_sales_invoices_with_bad_journal
from public.sales_invoices si
left join public.journals j on j.id = si.journal_id
where si.posted_at is not null
  and (si.journal_id is null or j.status is distinct from 'posted');

\echo '5) posted purchase invoices without journal_id'
select count(*) as posted_purchase_invoices_without_journal
from public.purchase_invoices pi
where pi.posted_at is not null
  and pi.journal_id is null;

\echo '6) posted purchase invoices whose journal is missing or not posted'
select count(*) as posted_purchase_invoices_with_bad_journal
from public.purchase_invoices pi
left join public.journals j on j.id = pi.journal_id
where pi.posted_at is not null
  and (pi.journal_id is null or j.status is distinct from 'posted');

\echo '7) negative stock balances'
select warehouse_id, product_id, round(sum(quantity_in - quantity_out), 4) as balance
from public.stock_movements
group by warehouse_id, product_id
having sum(quantity_in - quantity_out) < -0.0001
order by balance asc
limit 50;

\echo '8) zero-quantity stock movements'
select count(*) as zero_quantity_movements
from public.stock_movements
where quantity_in = 0 and quantity_out = 0;

\echo '8b) details of zero-quantity stock movements'
select id, movement_date, movement_type, warehouse_id, product_id, source_document_id, created_by
from public.stock_movements
where quantity_in = 0 and quantity_out = 0
order by movement_date;

\echo '2c) references to the orphan zero-effect posted journals'
with orphan as (
  select id from public.journals
  where status = 'posted'
    and not exists (select 1 from public.journal_lines l where l.journal_id = public.journals.id)
)
select 'sales_invoices' as ref_table, count(*) as ref_count from public.sales_invoices where journal_id in (select id from orphan)
union all select 'purchase_invoices', count(*) from public.purchase_invoices where journal_id in (select id from orphan)
union all select 'cash_documents', count(*) from public.cash_documents where journal_id in (select id from orphan)
union all select 'sales_returns', count(*) from public.sales_returns where journal_id in (select id from orphan)
union all select 'purchase_returns', count(*) from public.purchase_returns where journal_id in (select id from orphan)
union all select 'stock_movements', count(*) from public.stock_movements where journal_id in (select id from orphan)
union all select 'production_cost_entries', count(*) from public.production_cost_entries where journal_id in (select id from orphan)
union all select 'production_receipts', count(*) from public.production_receipts where journal_id in (select id from orphan)
union all select 'subcontract_job_costs', count(*) from public.subcontract_job_costs where journal_id in (select id from orphan)
union all select 'subcontract_job_receipts', count(*) from public.subcontract_job_receipts where journal_id in (select id from orphan)
order by ref_table;

\echo '8) stock movement totals per item and movement type (read-only)'
select p.sku, p.name_ar, sm.movement_type,
       count(*) as movement_rows,
       round(sum(sm.quantity_in), 4) as qty_in,
       round(sum(sm.quantity_out), 4) as qty_out
from public.stock_movements sm
join public.products p on p.id = sm.product_id
group by p.sku, p.name_ar, sm.movement_type
order by p.name_ar, sm.movement_type;

\echo '9) stock balance per item (read-only)'
select p.sku, p.name_ar,
       round(sum(sm.quantity_in - sm.quantity_out), 4) as balance,
       count(*) as movement_rows
from public.stock_movements sm
join public.products p on p.id = sm.product_id
group by p.sku, p.name_ar
order by p.name_ar;

\echo '10) stock movements by type (read-only)'
select sm.movement_type,
       count(*) as movement_rows,
       count(distinct sm.product_id) as products,
       round(sum(sm.quantity_in), 2) as qty_in,
       round(sum(sm.quantity_out), 2) as qty_out
from public.stock_movements sm
group by sm.movement_type
order by sm.movement_type;

\echo '11) posted vs total invoices (read-only)'
select 'sales_invoice' as kind,
       count(*) filter (where si.posted_at is not null) as posted,
       count(*) as total
from public.sales_invoices si
union all
select 'purchase_invoice',
       count(*) filter (where pi.posted_at is not null),
       count(*)
from public.purchase_invoices pi;

\echo '12) document notes markers (read-only, counts only)'
select d.document_type, d.status, count(*) as documents,
       count(*) filter (where d.notes like '%استيراد Manager API2%') as manager_import_notes,
       count(*) filter (where d.notes like '%وصف المصدر%') as with_source_description
from public.documents d
group by d.document_type, d.status
order by d.document_type, d.status;

\echo '13) document note prefixes (read-only, format diagnosis)'
select left(regexp_replace(coalesce(d.notes,''),'[0-9]+','#','g'), 40) as note_prefix, count(*) as documents
from public.documents d
where d.notes is not null and btrim(d.notes) <> ''
group by 1
order by 2 desc
limit 25;

\echo '14) manager import staging coverage (read-only)'
select b.source_filename, b.source_format, b.parse_status,
       count(distinct r.document_type) as document_types,
       count(r.source_row_number) as source_rows
from private.manager_import_batches b
left join private.manager_import_source_rows r on r.batch_id = b.id
group by b.id, b.source_filename, b.source_format, b.parse_status
order by b.imported_at desc;

\echo '15) source row document types and header key sets (read-only)'
select r.document_type, r.document_subtype, count(*) as rows,
       (select string_agg(k, ',' order by k)
        from (select jsonb_object_keys(r2.raw_cells) as k
              from private.manager_import_source_rows r2
              where r2.document_type = r.document_type and r2.document_subtype = r.document_subtype
              limit 1) keys) as sample_keys
from private.manager_import_source_rows r
group by r.document_type, r.document_subtype
order by r.document_type, r.document_subtype;

\echo '16) imported document numbers and note text sample (read-only)'
select d.document_type, d.document_number, d.document_date,
       left(coalesce(d.notes,''), 70) as note_sample
from public.documents d
where d.document_type = 'sales_invoice'
order by d.document_date desc
limit 5;

\echo '17) generic direct-invoice notes (read-only)'
select d.document_type, d.status, count(*) as documents,
       count(*) filter (where d.notes like 'Direct sales invoice%') as direct_sales,
       count(*) filter (where d.notes like 'Direct purchase invoice%') as direct_purchase
from public.documents d
group by d.document_type, d.status
order by d.document_type, d.status;

\echo '18) stock valuation vs GL stock accounts (read-only)'
with val as (
  select v.branch_id, round(sum(v.inventory_value),2) value, round(sum(v.quantity_on_hand),4) qty
  from public.inventory_valuation v group by v.branch_id
), gl as (
  select j.branch_id, jl.account_code, round(sum(jl.debit-jl.credit),2) bal
  from public.journals j join public.journal_lines jl on jl.journal_id=j.id
  where j.status='posted' and jl.account_code in ('1300','1310','1320','1330','1390')
  group by j.branch_id, jl.account_code
), gl_sum as (
  select branch_id,
         round(sum(bal) filter (where account_code in ('1300','1320','1330','1390')),2) stock_gl,
         round(sum(bal) filter (where account_code='1310'),2) wip_gl,
         round(sum(bal) filter (where account_code='1390'),2) suspense_gl
  from gl group by branch_id
), layers as (
  select branch_id, round(sum(quantity_remaining*unit_cost),2) val, round(sum(quantity_remaining),4) qty
  from public.stock_cost_layers group by branch_id
), sm as (
  select sm.id, sm.movement_type, sm.journal_id,
         round((sm.quantity_in-sm.quantity_out)*sm.unit_cost,2) value, j.status jstatus
  from public.stock_movements sm left join public.journals j on j.id=sm.journal_id
)
select 'production_branches' k, coalesce(jsonb_agg(jsonb_build_object(
    'branch_id',b.id,'branch',b.name_ar,
    'valuation',coalesce(v.value,0),'valuation_qty',coalesce(v.qty,0),
    'gl_1300',coalesce(g.bal_1300,0),'gl_1310_wip',coalesce(gs.wip_gl,0),
    'gl_1320',coalesce(g.bal_1320,0),'gl_1330',coalesce(g.bal_1330,0),
    'gl_1390',coalesce(gs.suspense_gl,0),
    'gl_stock_total',coalesce(gs.stock_gl,0),
    'diff_valuation_minus_gl',round(coalesce(v.value,0)-coalesce(gs.stock_gl,0),2),
    'layers_value',coalesce(l.val,0),'layers_qty',coalesce(l.qty,0)) order by b.id),'[]'::jsonb)::text v
from public.branches b
left join val v on v.branch_id=b.id
left join layers l on l.branch_id=b.id
left join gl_sum gs on gs.branch_id=b.id
left join lateral (
  select
    coalesce(sum(gl.bal) filter (where gl.account_code='1300'),0) bal_1300,
    coalesce(sum(gl.bal) filter (where gl.account_code='1320'),0) bal_1320,
    coalesce(sum(gl.bal) filter (where gl.account_code='1330'),0) bal_1330
  from gl where gl.branch_id=b.id
) g on true
union all
select 'total_valuation', jsonb_build_object('val',coalesce(round(sum(inventory_value),2),0),'qty',coalesce(round(sum(quantity_on_hand),4),0))::text from public.inventory_valuation
union all
select 'total_gl_stock', jsonb_build_object('val',coalesce(round(sum(jl.debit-jl.credit),2),0))::text
  from public.journals j join public.journal_lines jl on jl.journal_id=j.id
  where j.status='posted' and jl.account_code in ('1300','1320','1330','1390')
union all
select 'total_gl_stock_by_account', coalesce(jsonb_agg(jsonb_build_object('code',account_code,'net',net) order by account_code),'[]'::jsonb)::text
  from (select jl.account_code, round(sum(jl.debit-jl.credit),2) net
        from public.journals j join public.journal_lines jl on jl.journal_id=j.id
        where j.status='posted' and jl.account_code in ('1300','1310','1320','1330','1390')
        group by jl.account_code) t
union all
select 'diff_valuation_minus_gl_total', coalesce(round(
  (select sum(inventory_value) from public.inventory_valuation)
  - (select sum(jl.debit-jl.credit) from public.journals j join public.journal_lines jl on jl.journal_id=j.id
     where j.status='posted' and jl.account_code in ('1300','1320','1330','1390')),2),0)::text
union all
select 'layers_total', jsonb_build_object('val',coalesce(round(sum(quantity_remaining*unit_cost),2),0),'qty',coalesce(round(sum(quantity_remaining),4),0))::text from public.stock_cost_layers
union all
select 'movements_total', jsonb_build_object('val',coalesce(round(sum(value),2),0),'n',count(*))::text from sm
union all
select 'movements_without_posted_journal', jsonb_build_object('val',coalesce(round(sum(value),2),0),'n',count(*))::text
  from sm where journal_id is null or jstatus is distinct from 'posted'
union all
select 'movements_without_posted_journal_by_type', coalesce(jsonb_agg(jsonb_build_object('t',movement_type,'n',n,'val',val) order by val desc),'[]'::jsonb)::text
  from (select movement_type, count(*) n, round(sum(value),2) val from sm
        where journal_id is null or jstatus is distinct from 'posted' group by movement_type) t
union all
select 'opening_balance_movements', jsonb_build_object('n',count(*),'val',coalesce(round(sum(value),2),0))::text
  from sm where movement_type='opening_balance'
union all
select 'recent_movements_since_20261230', coalesce(jsonb_agg(jsonb_build_object('d',d,'t',movement_type,'qty',qty,'val',val,'jid',journal_id,'jstatus',jstatus) order by d,movement_type),'[]'::jsonb)::text
  from (select sm2.movement_date::date d, sm2.movement_type,
               round(sm2.quantity_in-sm2.quantity_out,3) qty,
               round((sm2.quantity_in-sm2.quantity_out)*sm2.unit_cost,2) val,
               sm2.journal_id, j.status jstatus
        from public.stock_movements sm2 left join public.journals j on j.id=sm2.journal_id
        where sm2.movement_date::date > '2026-12-30') r;

\echo '19) detail of stock movements without a posted journal (read-only)'
with sm as (
  select sm.movement_date::date d, sm.movement_type t, w.name_ar wh, p.sku, p.name_ar pn,
         round(sm.quantity_in-sm.quantity_out,3) qty, sm.unit_cost cost,
         round((sm.quantity_in-sm.quantity_out)*sm.unit_cost,2) val,
         sm.source_document_id, doc.document_type dtype, doc.document_number dnum,
         sm.journal_id, j.journal_number jnum, j.status jstatus
  from public.stock_movements sm
  join public.warehouses w on w.id=sm.warehouse_id
  join public.products p on p.id=sm.product_id
  left join public.documents doc on doc.id=sm.source_document_id
  left join public.journals j on j.id=sm.journal_id
  where sm.journal_id is null or j.status is distinct from 'posted'
)
select 'no_journal_by_type' k, coalesce(jsonb_agg(jsonb_build_object('t',t,'n',n,'val',val) order by val desc),'[]'::jsonb)::text
  from (select t, count(*) n, round(sum(val),2) val from sm group by t) x
union all
select 'no_journal_by_year', coalesce(jsonb_agg(jsonb_build_object('y',y,'n',n,'val',val) order by y),'[]'::jsonb)::text
  from (select extract(year from d)::int y, count(*) n, round(sum(val),2) val from sm group by 1) x
union all
select 'no_journal_has_document', jsonb_build_object(
  'with_source_document', count(*) filter (where source_document_id is not null),
  'without_source_document', count(*) filter (where source_document_id is null))::text from sm
union all
select 'no_journal_rows', coalesce(jsonb_agg(jsonb_build_object(
  'd',d,'t',t,'wh',wh,'sku',sku,'item',pn,'qty',qty,'cost',cost,'val',val,
  'doc_type',dtype,'doc_num',dnum,'jid',journal_id,'jnum',jnum,'jstatus',jstatus) order by d,t,sku),'[]'::jsonb)::text
  from sm;

\echo '20) origin of the 1,040.00 balance in account 1390 (read-only)'
with a1390 as (
  select distinct on (account_code) account_code, name_ar, name_en from public.chart_of_accounts where account_code='1390' order by account_code limit 1
), j1390 as (
  select j.id, j.journal_number, j.journal_date, j.description, j.status, j.posted_at, j.created_by
  from public.journals j
  where j.status='posted'
    and exists (select 1 from public.journal_lines jl where jl.journal_id=j.id and jl.account_code='1390')
), lines as (
  select jl.journal_id, jsonb_agg(jsonb_build_object('code',jl.account_code,'debit',jl.debit,'credit',jl.credit,'descr',jl.description) order by jl.account_code) lines
  from public.journal_lines jl where jl.journal_id in (select id from j1390) group by jl.journal_id
), links as (
  select j.id journal_id,
    (select coalesce(jsonb_agg(jsonb_build_object('doc_type',d.document_type,'doc_num',d.document_number,'doc_date',d.document_date,'notes',left(coalesce(d.notes,''),200))),'[]'::jsonb)
       from public.purchase_invoices pi join public.documents d on d.id=pi.document_id where pi.journal_id=j.id) pi_docs,
    (select coalesce(jsonb_agg(jsonb_build_object('doc_type',d.document_type,'doc_num',d.document_number,'doc_date',d.document_date)),'[]'::jsonb)
       from public.sales_invoices si join public.documents d on d.id=si.document_id where si.journal_id=j.id) si_docs,
    (select count(*) from public.stock_movements sm where sm.journal_id=j.id) sm_count
  from j1390 j
)
select 'account_1390' k, coalesce((select jsonb_build_object('code',account_code,'name_ar',name_ar,'name_en',name_en)::text from a1390),'null') v
union all
select 'journals_with_1390', coalesce(jsonb_agg(jsonb_build_object(
  'jid',j.id,'num',j.journal_number,'date',j.journal_date,'descr',left(coalesce(j.description,''),200),
  'posted_at',j.posted_at,'created_by',j.created_by,'lines',l.lines,
  'purchase_docs',k.pi_docs,'sales_docs',k.si_docs,'stock_movements',k.sm_count) order by j.journal_date),'[]'::jsonb)::text
  from j1390 j left join lines l on l.journal_id=j.id left join links k on k.journal_id=j.id
union all
select 'mgr_import_docs_with_1390_line', coalesce(jsonb_agg(jsonb_build_object(
  'doc_type',d.document_type,'doc_num',d.document_number,'doc_date',d.document_date,
  'notes',left(coalesce(d.notes,''),300))),'[]'::jsonb)::text
  from public.documents d
  where d.notes ilike '%MGR-PI-01038%' or d.document_number ilike '%MGR-PI-01038%';

\echo '21) detail of the imported purchase invoice behind the 1390 balance (read-only)'
with j as (
  select j.id from public.journals j where j.journal_number='MGR-PI-01038' limit 1
), doc as (
  select d.id, d.document_number, d.document_date, d.notes
  from public.purchase_invoices pi join public.documents d on d.id=pi.document_id
  where pi.journal_id in (select id from j)
)
select 'invoice_header' k, coalesce((select jsonb_build_object('doc_num',document_number,'date',document_date,'notes',notes) from doc),'null'::jsonb)::text v
union all
select 'invoice_lines', coalesce((select jsonb_agg(jsonb_build_object(
  'sku',p.sku,'item',p.name_ar,'qty',dl.quantity,'price',dl.unit_price,'discount',dl.discount_amount,'line_total',dl.line_total) order by p.sku)
  from public.document_lines dl join public.products p on p.id=dl.product_id where dl.document_id in (select id from doc)),'[]'::jsonb)::text
union all
select 'invoice_lines_total', coalesce((select jsonb_build_object('n',count(*),'qty',sum(dl.quantity),'total',round(sum(dl.line_total),2))
  from public.document_lines dl where dl.document_id in (select id from doc)),'null'::jsonb)::text
union all
select 'journal_totals_by_account', coalesce((select jsonb_agg(jsonb_build_object('code',g.code,'debit',g.debit,'credit',g.credit,'net',g.net) order by g.code)
  from (select jl.account_code code, round(sum(jl.debit),2) debit, round(sum(jl.credit),2) credit, round(sum(jl.debit-jl.credit),2) net
        from public.journal_lines jl where jl.journal_id in (select id from j) group by jl.account_code) g),'[]'::jsonb)::text
union all
select 'invoice_stock_movements', coalesce((select jsonb_agg(jsonb_build_object('d',sm.movement_date::date,'t',sm.movement_type,'sku',p.sku,'qty',round(sm.quantity_in-sm.quantity_out,3),'cost',sm.unit_cost,'val',round((sm.quantity_in-sm.quantity_out)*sm.unit_cost,2)) order by p.sku)
  from public.stock_movements sm join public.products p on p.id=sm.product_id where sm.journal_id in (select id from j)),'[]'::jsonb)::text;
