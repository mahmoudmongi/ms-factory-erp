import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { asSuperuser, createTestDb } from './harness.mjs';

const batchA=randomUUID();
const batchB=randomUUID();
const batchPlain=randomUUID();
const invoiceKey='manager-invoice-ref-26';
const sourceHash='a'.repeat(64);
const date='2025-05-14';
const supplier='شكري اسعد';

function sourceRows(batchId,includeManufacturing=true){
  const rows=[
    {n:1,type:'manager-api2-header',cells:{key:invoiceKey,issueDate:date,reference:'26',supplier,invoiceAmount:{value:5500,currency:'001'}}},
    {n:2,type:'manager-api2-line',cells:{issueDate:date,reference:'26',supplier,item:null,account:'خصومات المشتريات',qty:null,unitPrice:{value:-76,currency:'001'},amount:{value:-76,currency:'001'}}},
    {n:3,type:'manager-api2-line',cells:{issueDate:date,reference:'26',supplier,item:null,account:'مصروفات شحن',qty:null,unitPrice:{value:100,currency:'001'},amount:{value:100,currency:'001'}}}
  ];
  if(includeManufacturing) rows.push({n:4,type:'manager-api2-line',cells:{issueDate:date,reference:'26',supplier,item:null,account:'مصروفات التصنيع لدى الغير',qty:56,unitPrice:{value:25,currency:'001'},amount:{value:1400,currency:'001'}}});
  return rows.map(r=>"('"+batchId+"',"+r.n+",'purchase_invoice','"+r.type+"','"+JSON.stringify(r.cells).replace(/'/g,"''")+"'::jsonb)").join(',');
}

test('Manager manufacturing invoice stages freight and discounts with source identity and holds cross-batch replays',async()=>{
  const db=await createTestDb();
  await asSuperuser(db);
  const userA=randomUUID(),userB=randomUUID(),userPlain=randomUUID();
  await db.exec("insert into private.manager_import_batches(id,source_format,source_sha256,imported_by) values "+
    "('"+batchA+"','manager-api2-json','"+sourceHash+"','"+userA+"'),"+
    "('"+batchB+"','manager-api2-json','"+sourceHash+"','"+userB+"'),"+
    "('"+batchPlain+"','manager-api2-json','"+'b'.repeat(64)+"','"+userPlain+"')");
  await db.exec("insert into private.manager_import_source_rows(batch_id,source_row_number,document_type,document_subtype,raw_cells) values "+sourceRows(batchA,true));
  const first=(await db.query("select source_row_number,component_type,source_amount,source_invoice_key,source_line_index,source_line_key,source_line_hash,review_status,source_journal_id,source_expense_account_id,production_operation_id,clearing_journal_id from private.manager_import_manufacturing_costs where batch_id='"+batchA+"' order by source_row_number")).rows;
  assert.equal(first.length,3,'manufacturing, freight and discount rows are preserved');
  assert.deepEqual(first.map(r=>r.component_type),['purchase_discount','freight','outsourced_operation']);
  assert.equal(Number(first[0].source_amount),-76,'discount source amount remains signed');
  assert.equal(first[0].source_invoice_key,invoiceKey);
  assert.equal(first[0].source_line_key,invoiceKey+':line:1');
  assert.equal(first[1].source_line_key,invoiceKey+':line:2');
  assert.equal(first[2].source_line_key,invoiceKey+':line:3');
  assert.ok(first.every(r=>r.source_line_hash&&r.review_status==='pending_review'));
  assert.ok(first.every(r=>!r.source_journal_id&&!r.source_expense_account_id&&!r.production_operation_id&&!r.clearing_journal_id),
    'source/account/operation/clearing links remain unresolved; nothing is loaded');

  await db.exec("insert into private.manager_import_source_rows(batch_id,source_row_number,document_type,document_subtype,raw_cells) values "+sourceRows(batchB,true));
  const replay=(await db.query("select review_status,duplicate_of_id from private.manager_import_manufacturing_costs where batch_id='"+batchB+"' order by source_row_number")).rows;
  assert.equal(replay.length,3);
  assert.ok(replay.every(r=>r.review_status==='held'&&r.duplicate_of_id),
    're-imported invoice lines are held and linked to their first source row');

  const plainRows=[
    {n:1,type:'manager-api2-header',cells:{key:'plain-invoice',issueDate:date,reference:'200',supplier:'Supplier'}},
    {n:2,type:'manager-api2-line',cells:{issueDate:date,reference:'200',supplier:'Supplier',account:'خصومات المشتريات',amount:{value:-10,currency:'001'}}},
    {n:3,type:'manager-api2-line',cells:{issueDate:date,reference:'200',supplier:'Supplier',account:'مصروفات شحن',amount:{value:50,currency:'001'}}}
  ];
  await db.exec("insert into private.manager_import_source_rows(batch_id,source_row_number,document_type,document_subtype,raw_cells) values "+
    plainRows.map(r=>"('"+batchPlain+"',"+r.n+",'purchase_invoice','"+r.type+"','"+JSON.stringify(r.cells).replace(/'/g,"''")+"'::jsonb)").join(','));
  const plain=(await db.query("select count(*)::int n from private.manager_import_manufacturing_costs where batch_id='"+batchPlain+"'")).rows[0];
  assert.equal(plain.n,0,'ordinary freight/discount invoices without manufacturing cost are not misclassified');
  await db.close();
});
