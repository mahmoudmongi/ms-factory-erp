import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { asSuperuser, asUser, createTestDb, expectReject } from './harness.mjs';

const ORG_ID = randomUUID();
const BRANCH_A = randomUUID();
const BRANCH_B = randomUUID();
const USER_A = randomUUID();
const USER_B = randomUUID();
const CASH_ID = randomUUID();
const REVENUE_ID = randomUUID();

async function seedFixture(db) {
  await asSuperuser(db);
  await db.exec(`
    insert into public.organizations(id,code,name_ar,name_en,base_currency)
    values ('${ORG_ID}','DBTEST','اختبار','Test','EGP');

    insert into public.branches(id,organization_id,code,name_ar,name_en)
    values ('${BRANCH_A}','${ORG_ID}','A','فرع أ','Branch A'),
           ('${BRANCH_B}','${ORG_ID}','B','فرع ب','Branch B');

    -- The auth.users trigger creates the matching public.profiles rows.
    insert into auth.users(id,email) values
      ('${USER_A}','a@dbtest.local'), ('${USER_B}','b@dbtest.local');

    insert into public.roles(code,name_ar,name_en)
    values ('dbtest_accountant','محاسب اختبار','Test Accountant')
    on conflict (code) do nothing;
    insert into public.role_permissions(role_id,permission_id)
    select r.id, p.id from public.roles r cross join public.permissions p
    where r.code='dbtest_accountant' on conflict do nothing;
    insert into public.user_roles(user_id,role_id)
    select u.id, r.id from (values ('${USER_A}'::uuid),('${USER_B}'::uuid)) u(id)
    cross join public.roles r where r.code='dbtest_accountant';
    insert into public.user_branch_access(user_id,branch_id) values
      ('${USER_A}','${BRANCH_A}'), ('${USER_B}','${BRANCH_B}');

    insert into public.chart_of_accounts(id,organization_id,account_code,name_ar,name_en,account_type,normal_balance)
    values ('${CASH_ID}','${ORG_ID}','1000','نقدية','Cash','asset','debit'),
           ('${REVENUE_ID}','${ORG_ID}','4000','مبيعات','Sales','revenue','credit');

    insert into public.financial_periods(organization_id,period_code,start_date,end_date,status)
    values ('${ORG_ID}','DBTEST-2026-12','2026-12-01','2026-12-31','open');
  `);
}

async function createJournal(db, branchId, { unbalanced = false, date = '2026-12-09' } = {}) {
  const id = randomUUID();
  await asSuperuser(db);
  await db.exec(`
    insert into public.journals(id,organization_id,branch_id,journal_number,journal_date,description)
    values ('${id}','${ORG_ID}','${branchId}','J-${id}','${date}','test');
    insert into public.journal_lines(journal_id,account_code,account_id,debit,credit,currency_code)
    values ('${id}','1000','${CASH_ID}',100,0,'EGP'),
           ('${id}','4000','${REVENUE_ID}',0,${unbalanced ? 90 : 100},'EGP');
  `);
  return id;
}

async function openDb() {
  const db = await createTestDb();
  await seedFixture(db);
  return db;
}

async function seedTaxSalesInvoice(db, suffix) {
  const PARTY = randomUUID(); const PRODUCT = randomUUID(); const LINE = randomUUID();
  const INVOICE = randomUUID(); const WAREHOUSE = randomUUID();
  const ACCT = Object.fromEntries(['1200','4100','5100','1320','2200'].map(c => [c, randomUUID()]));
  await asSuperuser(db);
  await db.exec(`
    update public.financial_periods set end_date = '2027-12-31' where organization_id = '${ORG_ID}';
    insert into public.units_of_measure(code,name_ar,name_en) values ('piece','قطعة','Piece') on conflict (code) do nothing;
    insert into public.product_types(organization_id,code,name_ar,name_en,is_system)
    values ('${ORG_ID}','finished_good','منتج تام','Finished Good',true) on conflict (organization_id,code) do nothing;
    insert into public.permissions(code,description_ar,description_en)
    values ('sales.post','ترحيل المبيعات','Post sales'),('accounting.journal.post','ترحيل القيود','Post journals') on conflict (code) do nothing;
    insert into public.role_permissions(role_id,permission_id)
    select r.id,p.id from public.roles r cross join public.permissions p
    where r.code='dbtest_accountant' and p.code in ('sales.post','accounting.journal.post') on conflict do nothing;
    insert into public.parties(id,organization_id,party_code,name_ar,name_en,party_kind,credit_limit)
    values ('${PARTY}','${ORG_ID}','CUST-${suffix}','عميل','Customer','customer',0);
    insert into public.products(id,organization_id,sku,name_ar,product_kind,base_unit)
    values ('${PRODUCT}','${ORG_ID}','FG-${suffix}','منتج','finished_good','piece');
    insert into public.warehouses(id,branch_id,code,name_ar,name_en,warehouse_type)
    values ('${WAREHOUSE}','${BRANCH_A}','WH-${suffix}','مخزن','Warehouse','finished_goods');
    insert into public.chart_of_accounts(id,organization_id,account_code,name_ar,name_en,account_type,normal_balance)
    values ('${ACCT['1200']}','${ORG_ID}','1200','عملاء','AR','asset','debit'),
           ('${ACCT['4100']}','${ORG_ID}','4100','مبيعات','Sales','revenue','credit'),
           ('${ACCT['5100']}','${ORG_ID}','5100','تكلفة بضاعة مباعة','COGS','cost_of_sales','debit'),
           ('${ACCT['1320']}','${ORG_ID}','1320','مخزون إنتاج تام','FG','asset','debit'),
           ('${ACCT['2200']}','${ORG_ID}','2200','ضريبة مخرجات','Output VAT','liability','credit')
    on conflict (organization_id,account_code) do nothing;
    insert into public.stock_movements(organization_id,branch_id,warehouse_id,product_id,movement_date,movement_type,quantity_in,quantity_out,unit_cost,created_by,entered_quantity,unit_code,conversion_to_base)
    values ('${ORG_ID}','${BRANCH_A}','${WAREHOUSE}','${PRODUCT}','2026-12-01T00:00:00Z','purchase_invoice',10,0,40,'${USER_A}',10,'piece',1);
    insert into public.documents(id,organization_id,branch_id,document_type,document_number,document_date,party_id,currency_code,exchange_rate,status)
    values ('${INVOICE}','${ORG_ID}','${BRANCH_A}','sales_invoice','SI-${suffix}-1','2026-12-05','${PARTY}','EGP',1,'draft');
    insert into public.document_lines(id,document_id,product_id,quantity,unit_price,discount_amount,line_total,unit_code,conversion_to_base)
    values ('${LINE}','${INVOICE}','${PRODUCT}',10,100,0,1000,'piece',1);
    insert into public.sales_invoices(document_id,sales_order_id,warehouse_id)
    values ('${INVOICE}',null,'${WAREHOUSE}');
    insert into public.sales_invoice_allocations(invoice_line_id,delivery_line_id,quantity)
    values ('${LINE}',null,10);
  `);
  return { PARTY, PRODUCT, LINE, INVOICE, WAREHOUSE, ACCT };
}

test('schema replay: all public tables have RLS enabled', async () => {
  const db = await openDb();
  const SHIMMED = ['wallet_accounts', 'custom_field_definitions', 'custom_field_values', 'fixed_assets'];
  const { rows } = await db.query(`
    select c.relname from pg_class c
    join pg_namespace n on n.oid=c.relnamespace
    where n.nspname='public' and c.relkind='r'
      and not c.relrowsecurity
  `);
  const missing = rows.map(r => r.relname).filter(name => !SHIMMED.includes(name));
  assert.deepEqual(missing, [], `RLS missing on: ${missing.join(', ')}`);
  await db.close();
});

test('RLS: a branch user cannot read another branch’s journals', async () => {
  const db = await openDb();
  await createJournal(db, BRANCH_A);
  await createJournal(db, BRANCH_B);

  await asUser(db, USER_A);
  const a = await db.query(`select id, branch_id from public.journals`);
  assert.ok(a.rows.length >= 1);
  assert.ok(a.rows.every(r => r.branch_id === BRANCH_A));

  await asUser(db, USER_B);
  const b = await db.query(`select id, branch_id from public.journals`);
  assert.ok(b.rows.length >= 1);
  assert.ok(b.rows.every(r => r.branch_id === BRANCH_B));
  await db.close();
});

test('journal posting rejects a date outside an open period (SQLSTATE 23514)', async () => {
  const db = await openDb();
  const journalId = await createJournal(db, BRANCH_A, { date: '2026-11-15' });
  await asUser(db, USER_A);
  await expectReject(
    () => db.exec(`select public.post_journal('${journalId}')`),
    'closed/absent period must be rejected',
    '23514',
  );
  await db.close();
});

test('posted cash receipt edit reverses and reposts with corrected party, source and amount', async () => {
  const db = await openDb();
  const CUST_A = randomUUID(); const CUST_B = randomUUID();
  const CB_A = randomUUID(); const CB_B = randomUUID();
  const DOC = randomUUID(); const DOC2 = randomUUID(); const INVOICE = randomUUID();
  const JOURNAL = randomUUID(); const JOURNAL2 = randomUUID();
  const ACCT = Object.fromEntries(['1000', '1011', '1200'].map(code => [code, randomUUID()]));
  await asSuperuser(db);
  await db.exec(`
    update public.financial_periods set end_date = '2027-12-31' where organization_id = '${ORG_ID}';
    insert into public.permissions(code,description_ar,description_en)
    values ('treasury.manage','إدارة الخزينة','Manage treasury'),('accounting.journal.create','إنشاء القيود','Create journals'),('accounting.journal.post','ترحيل القيود','Post journals') on conflict (code) do nothing;
    insert into public.role_permissions(role_id,permission_id)
    select r.id,p.id from public.roles r cross join public.permissions p
    where r.code='dbtest_accountant' and p.code in ('treasury.manage','accounting.journal.create','accounting.journal.post') on conflict do nothing;
    insert into public.parties(id,organization_id,party_code,name_ar,name_en,party_kind)
    values ('${CUST_A}','${ORG_ID}','CUST-CA','عميل أ','Customer A','customer'),
           ('${CUST_B}','${ORG_ID}','CUST-CB','عميل ب','Customer B','customer');
    insert into public.chart_of_accounts(id,organization_id,account_code,name_ar,name_en,account_type,normal_balance)
    values ('${ACCT['1011']}','${ORG_ID}','1011','خزينة فرعية','Sub Cash','asset','debit'),
           ('${ACCT['1200']}','${ORG_ID}','1200','عملاء','AR','asset','debit');
    insert into public.cash_boxes(id,branch_id,account_code,name_ar,name_en,currency_code,gl_account_id)
    values ('${CB_A}','${BRANCH_A}','CB-PW-A','خزينة أ','Cash A','EGP','${CASH_ID}'),
           ('${CB_B}','${BRANCH_A}','CB-PW-B','خزينة ب','Cash B','EGP','${ACCT['1011']}');
    insert into public.journals(id,organization_id,branch_id,journal_number,journal_date,description,status)
    values ('${JOURNAL}','${ORG_ID}','${BRANCH_A}','JV-REC-PW-1','2026-12-05','Cash receipt REC-PW-1','posted'),
           ('${JOURNAL2}','${ORG_ID}','${BRANCH_A}','JV-REC-PW-2','2026-12-05','Cash receipt REC-PW-2','posted');
    insert into public.journal_lines(journal_id,account_code,account_id,debit,credit,currency_code,exchange_rate,description,party_id)
    values ('${JOURNAL}','1000','${CASH_ID}',100,0,'EGP',1,'Cash receipt','${CUST_A}'),
           ('${JOURNAL}','1200','${ACCT['1200']}',0,100,'EGP',1,'Cash receipt','${CUST_A}'),
           ('${JOURNAL2}','1000','${CASH_ID}',200,0,'EGP',1,'Cash receipt','${CUST_A}'),
           ('${JOURNAL2}','1200','${ACCT['1200']}',0,200,'EGP',1,'Cash receipt','${CUST_A}');
    insert into public.cash_documents(id,organization_id,branch_id,document_type,document_number,document_date,payment_method,cash_box_id,party_id,currency_code,exchange_rate,amount,status,journal_id,reference_number)
    values ('${DOC}','${ORG_ID}','${BRANCH_A}','receipt','REC-PW-1','2026-12-05','cash','${CB_A}','${CUST_A}','EGP',1,100,'posted','${JOURNAL}','REF-1'),
           ('${DOC2}','${ORG_ID}','${BRANCH_A}','receipt','REC-PW-2','2026-12-05','cash','${CB_A}','${CUST_A}','EGP',1,200,'posted','${JOURNAL2}',null);
    insert into public.documents(id,organization_id,branch_id,document_type,document_number,document_date,party_id,currency_code,exchange_rate,status)
    values ('${INVOICE}','${ORG_ID}','${BRANCH_A}','sales_invoice','SI-PW-1','2026-12-04','${CUST_A}','EGP',1,'posted');
    insert into public.cash_document_allocations(cash_document_id,invoice_document_id,allocated_amount)
    values ('${DOC2}','${INVOICE}',200);
  `);
  await asUser(db, USER_A);
  await expectReject(
    () => db.exec(`select public.edit_posted_cash_document('${DOC2}','${CUST_B}',null,null,null,null,null,null,null,'تغيير الطرف مع توزيع فواتير')`),
    'party change on an invoice-allocated voucher must be rejected',
    'P0001',
  );
  await db.exec(`
    select public.edit_posted_cash_document(
      '${DOC}','${CUST_B}','${CB_B}',null,null,'2026-12-06',120,'REF-2','corrected','تصحيح السند المرحل')
  `);
  await asSuperuser(db);
  const doc = await db.query(`select party_id,cash_box_id,amount,document_date,journal_id,reference_number from public.cash_documents where id='${DOC}'`);
  assert.equal(doc.rows[0].party_id, CUST_B);
  assert.equal(doc.rows[0].cash_box_id, CB_B);
  assert.equal(Number(doc.rows[0].amount), 120);
  assert.notEqual(doc.rows[0].journal_id, JOURNAL, 'an adjusted journal must be linked');
  const rev = await db.query(`select count(*)::int as n from public.journals where reversal_of='${JOURNAL}'`);
  assert.equal(rev.rows[0].n, 1, 'the original journal must be reversed exactly once');
  const j = await db.query(`select account_code,debit,credit,party_id from public.journal_lines where journal_id='${doc.rows[0].journal_id}' order by id`);
  const cashLine = j.rows.find(r => r.account_code === '1011');
  const arLine = j.rows.find(r => r.account_code === '1200');
  assert.equal(Number(cashLine.debit), 120, 'adjusted journal debits the new cash box GL');
  assert.equal(Number(arLine.credit), 120);
  assert.equal(arLine.party_id, CUST_B, 'control line carries the corrected customer');
  await db.close();
});

test('journal posting rejects unbalanced lines (SQLSTATE 23514)', async () => {
  const db = await openDb();
  const journalId = await createJournal(db, BRANCH_A, { unbalanced: true });
  await asUser(db, USER_A);
  await expectReject(
    () => db.exec(`select public.post_journal('${journalId}')`),
    'unbalanced journal must be rejected',
    '23514',
  );
  await db.close();
});

test('full edit of a posted direct sales invoice: quantity delta and header discount (ACC-H15)', async () => {
  const db = await openDb();
  const PARTY = randomUUID();
  const PRODUCT = randomUUID();
  const LINE = randomUUID();
  const INVOICE = randomUUID();
  const JOURNAL = randomUUID();
  const WAREHOUSE = randomUUID();
  const ACCT = Object.fromEntries(['1200', '4100', '4110', '5100', '1320'].map(code => [code, randomUUID()]));
  await asSuperuser(db);
  await db.exec(`
    update public.financial_periods set end_date = '2027-12-31' where organization_id = '${ORG_ID}';
    insert into public.units_of_measure(code,name_ar,name_en) values ('piece','قطعة','Piece') on conflict (code) do nothing;
    insert into public.product_types(organization_id,code,name_ar,name_en,is_system)
    values ('${ORG_ID}','finished_good','منتج تام','Finished Good',true) on conflict (organization_id,code) do nothing;
    insert into public.permissions(code,description_ar,description_en) values ('sales.post','ترحيل المبيعات','Post sales') on conflict (code) do nothing;
    insert into public.role_permissions(role_id,permission_id)
    select r.id,p.id from public.roles r cross join public.permissions p
    where r.code='dbtest_accountant' and p.code='sales.post' on conflict do nothing;
    insert into public.parties(id,organization_id,party_code,name_ar,name_en,party_kind,credit_limit)
    values ('${PARTY}','${ORG_ID}','CUST-H15','عميل اختبار','Test Customer','customer',0);
    insert into public.products(id,organization_id,sku,name_ar,product_kind,base_unit)
    values ('${PRODUCT}','${ORG_ID}','FG-H15','منتج اختبار','finished_good','piece');
    insert into public.warehouses(id,branch_id,code,name_ar,name_en,warehouse_type)
    values ('${WAREHOUSE}','${BRANCH_A}','WH-H15','مخزن','Warehouse','finished_goods');
    insert into public.chart_of_accounts(id,organization_id,account_code,name_ar,name_en,account_type,normal_balance)
    values ('${ACCT['1200']}','${ORG_ID}','1200','عملاء','AR','asset','debit'),
           ('${ACCT['4100']}','${ORG_ID}','4100','مبيعات','Sales','revenue','credit'),
           ('${ACCT['4110']}','${ORG_ID}','4110','خصومات مسموح بها','Sales Discounts','revenue','debit'),
           ('${ACCT['5100']}','${ORG_ID}','5100','تكلفة بضاعة مباعة','COGS','cost_of_sales','debit'),
           ('${ACCT['1320']}','${ORG_ID}','1320','مخزون إنتاج تام','Finished Goods','asset','debit');
    -- Original direct posting: 10 x 100, line discount 50, header 20 ->
    -- AR 930, revenue 1000, discounts 70, COGS 400 (allocation cost 40).
    insert into public.documents(id,organization_id,branch_id,document_type,document_number,document_date,party_id,currency_code,exchange_rate,status,header_discount_amount)
    values ('${INVOICE}','${ORG_ID}','${BRANCH_A}','sales_invoice','SI-H15-1','2026-12-05','${PARTY}','EGP',1,'posted',20);
    insert into public.document_lines(id,document_id,product_id,quantity,unit_price,discount_amount,line_total,unit_code,conversion_to_base)
    values ('${LINE}','${INVOICE}','${PRODUCT}',10,100,50,950,'piece',1);
    insert into public.journals(id,organization_id,branch_id,journal_number,journal_date,description,status)
    values ('${JOURNAL}','${ORG_ID}','${BRANCH_A}','SI-JV-SI-H15-1','2026-12-05','Sales invoice SI-H15-1','posted');
    insert into public.journal_lines(journal_id,account_code,account_id,party_id,debit,credit,currency_code,exchange_rate,description)
    values ('${JOURNAL}','1200','${ACCT['1200']}','${PARTY}',930,0,'EGP',1,'Accounts receivable'),
           ('${JOURNAL}','4100','${ACCT['4100']}',null,0,1000,'EGP',1,'Sales revenue'),
           ('${JOURNAL}','4110','${ACCT['4110']}',null,70,0,'EGP',1,'Sales discounts given'),
           ('${JOURNAL}','5100','${ACCT['5100']}',null,400,0,'EGP',1,'Cost of goods sold'),
           ('${JOURNAL}','1320','${ACCT['1320']}',null,0,400,'EGP',1,'Inventory issued');
    insert into public.sales_invoices(document_id,warehouse_id,journal_id,posted_at)
    values ('${INVOICE}','${WAREHOUSE}','${JOURNAL}',now());
    insert into public.sales_invoice_allocations(invoice_line_id,delivery_line_id,quantity,unit_cost)
    values ('${LINE}',null,10,40);
    -- Stock: a 100-unit layer at 40, of which the original posting took 10.
    insert into public.stock_movements(organization_id,branch_id,warehouse_id,product_id,movement_date,movement_type,quantity_in,quantity_out,unit_cost,created_by,entered_quantity,unit_code,conversion_to_base)
    values ('${ORG_ID}','${BRANCH_A}','${WAREHOUSE}','${PRODUCT}','2026-12-01T00:00:00Z','purchase_invoice',100,0,40,'${USER_A}',100,'piece',1);
    insert into public.stock_movements(organization_id,branch_id,warehouse_id,product_id,movement_date,movement_type,quantity_in,quantity_out,unit_cost,source_document_id,created_by,entered_quantity,unit_code,conversion_to_base,journal_id)
    values ('${ORG_ID}','${BRANCH_A}','${WAREHOUSE}','${PRODUCT}','2026-12-05T00:00:00Z','sales_invoice',0,10,40,'${INVOICE}','${USER_A}',10,'piece',1,'${JOURNAL}');
  `);
  await asUser(db, USER_A);
  // Increase quantity 10 -> 12 and header discount 20 -> 50: gross 1200,
  // discounts 100, AR 1100, COGS 400 + 2 x 40 = 480 via a compensating
  // outbound movement dated today; the original movement stays untouched.
  await db.exec(`
    select public.edit_posted_sales_invoice(
      p_invoice_id => '${INVOICE}',
      p_lines => '[{"id":"${LINE}","quantity":12,"unit_price":100,"discount_amount":50}]'::jsonb,
      p_reason => 'quantity and header discount correction',
      p_header_discount => 50
    )
  `);
  await asSuperuser(db);
  let j = await db.query(`
    select jl.account_code, jl.debit, jl.credit from public.sales_invoices si
    join public.journal_lines jl on jl.journal_id = si.journal_id
    where si.document_id = '${INVOICE}' order by jl.account_code, jl.id
  `);
  let byCode = code => j.rows.find(r => r.account_code === code);
  assert.equal(Number(byCode('1200').debit), 1100, 'AR must reflect quantity and header-discount changes');
  assert.equal(Number(byCode('4100').credit), 1200);
  assert.equal(Number(byCode('4110').debit), 100);
  assert.equal(Number(byCode('5100').debit), 480, 'COGS must absorb the compensating outbound cost');
  assert.equal(Number(byCode('1320').credit), 480);
  let moves = await db.query(`
    select coalesce(sum(quantity_out),0)::float as qty_out, coalesce(sum(quantity_in),0)::float as qty_in
    from public.stock_movements where source_document_id = '${INVOICE}' and movement_type = 'sales_invoice'
  `);
  assert.equal(moves.rows[0].qty_out, 12, 'original 10 plus compensating 2 outbound');
  assert.equal(moves.rows[0].qty_in, 0);
  const alloc = await db.query(`
    select quantity, unit_cost from public.sales_invoice_allocations where invoice_line_id = '${LINE}'
  `);
  assert.equal(Number(alloc.rows[0].quantity), 12);
  assert.equal(Number(alloc.rows[0].unit_cost), 40);
  const layer = await db.query(`
    select coalesce(sum(quantity_remaining),0)::float as remaining from public.stock_cost_layers
    where warehouse_id = '${WAREHOUSE}' and product_id = '${PRODUCT}'
  `);
  assert.equal(layer.rows[0].remaining, 88, 'FIFO layer must be relieved by the compensating outbound');

  // Decrease back 12 -> 11: compensating inbound 1 at the original cost 40,
  // gross 1050, discounts 100, AR 1000, COGS 440.
  await asUser(db, USER_A);
  await db.exec(`
    select public.edit_posted_sales_invoice(
      p_invoice_id => '${INVOICE}',
      p_lines => '[{"id":"${LINE}","quantity":11,"unit_price":100,"discount_amount":50}]'::jsonb,
      p_reason => 'quantity decrease correction'
    )
  `);
  await asSuperuser(db);
  j = await db.query(`
    select jl.account_code, jl.debit, jl.credit from public.sales_invoices si
    join public.journal_lines jl on jl.journal_id = si.journal_id
    where si.document_id = '${INVOICE}' order by jl.account_code, jl.id
  `);
  byCode = code => j.rows.find(r => r.account_code === code);
  assert.equal(Number(byCode('1200').debit), 1000);
  assert.equal(Number(byCode('5100').debit), 440, 'COGS must release the returned unit cost');
  assert.equal(Number(byCode('1320').credit), 440);
  moves = await db.query(`
    select coalesce(sum(quantity_out),0)::float as qty_out, coalesce(sum(quantity_in),0)::float as qty_in
    from public.stock_movements where source_document_id = '${INVOICE}' and movement_type = 'sales_invoice'
  `);
  assert.equal(moves.rows[0].qty_out, 12);
  assert.equal(moves.rows[0].qty_in, 1, 'decrease must arrive as a compensating inbound movement');
  const layer2 = await db.query(`
    select coalesce(sum(quantity_remaining),0)::float as remaining from public.stock_cost_layers
    where warehouse_id = '${WAREHOUSE}' and product_id = '${PRODUCT}'
  `);
  assert.equal(layer2.rows[0].remaining, 89, 'the returned unit must create a fresh layer');
  await db.close();
});

test('profile ui_preferences can be updated by its owner', async () => {
  const db = await openDb();
  const { rows } = await db.query(`
    select has_column_privilege('authenticated','public.profiles','ui_preferences','UPDATE') as allowed
  `);
  assert.equal(rows[0].allowed, true);
  await asUser(db, USER_A);
  await db.exec(`update public.profiles set ui_preferences='{"darkMode":true}'::jsonb where id='${USER_A}'`);
  await asSuperuser(db);
  const after = await db.query(`select ui_preferences from public.profiles where id='${USER_A}'`);
  assert.equal(after.rows[0].ui_preferences.darkMode, true);
  await db.close();
});

test('payment voucher settles a party without any purchase invoice (ACC-H12/Q5/Q6)', async () => {
  const db = await openDb();
  const CONTRACTOR = randomUUID(); const SUPPLIER = randomUUID(); const CASH_BOX = randomUUID();
  const AP = randomUUID(); const FUND_JOURNAL = randomUUID();
  await asSuperuser(db);
  await db.exec(`
    insert into public.permissions(code,description_ar,description_en)
    values ('settings.manage','x','x') on conflict (code) do nothing;
    insert into public.chart_of_accounts(id,organization_id,account_code,name_ar,name_en,account_type,normal_balance)
    values ('${AP}','${ORG_ID}','2100','موردون','AP','liability','credit');
    insert into public.parties(id,organization_id,party_code,name_ar,name_en,party_kind)
    values ('${CONTRACTOR}','${ORG_ID}','CON-H12','مقاول','Contractor','subcontractor'),
           ('${SUPPLIER}','${ORG_ID}','SUP-H12','مورد','Supplier','supplier');
    insert into public.cash_boxes(id,branch_id,account_code,name_ar,name_en,currency_code,gl_account_id)
    values ('${CASH_BOX}','${BRANCH_A}','CB-H12','خزينة','Cash','EGP','${CASH_ID}');
    -- Funding journal so the treasury source balance check passes.
    insert into public.journals(id,organization_id,branch_id,journal_number,journal_date,description)
    values ('${FUND_JOURNAL}','${ORG_ID}','${BRANCH_A}','J-H12-FUND','2026-12-02','funding');
    insert into public.journal_lines(journal_id,account_code,account_id,debit,credit,currency_code)
    values ('${FUND_JOURNAL}','1000','${CASH_ID}',10000,0,'EGP'),
           ('${FUND_JOURNAL}','4000','${REVENUE_ID}',0,10000,'EGP');
  `);
  const fund = { rows: [{ id: FUND_JOURNAL }] };
  await asUser(db, USER_A);
  await db.exec(`select public.post_journal('${fund.rows[0].id}')`);
  const payContractor = await db.query(`
    select private.create_cash_document_draft_impl('${ORG_ID}','${BRANCH_A}','payment','CP-H12-1','2026-12-10','${CONTRACTOR}','cash','${CASH_BOX}',null,'EGP',1,500,null,'contractor settlement','[]'::jsonb) as id`);
  await db.exec(`select public.approve_cash_document('${payContractor.rows[0].id}')`);
  await db.exec(`select public.post_cash_document('${payContractor.rows[0].id}')`);
  // Q5: advance/overpayment to a supplier, also without an invoice.
  const advance = await db.query(`
    select private.create_cash_document_draft_impl('${ORG_ID}','${BRANCH_A}','payment','CP-H12-2','2026-12-10','${SUPPLIER}','cash','${CASH_BOX}',null,'EGP',1,700,null,'supplier advance','[]'::jsonb) as id`);
  await db.exec(`select public.approve_cash_document('${advance.rows[0].id}')`);
  await db.exec(`select public.post_cash_document('${advance.rows[0].id}')`);
  await asSuperuser(db);
  const lines = await db.query(`
    select jl.account_code,jl.debit,jl.credit,jl.party_id from public.journal_lines jl
    join public.cash_documents cd on cd.journal_id=jl.journal_id
    where cd.id in ('${payContractor.rows[0].id}','${advance.rows[0].id}')
    order by cd.document_number,jl.account_code`);
  const apLines = lines.rows.filter(r => r.account_code === '2100');
  assert.equal(apLines.length, 2);
  assert.equal(Number(apLines[0].debit), 500);
  assert.equal(apLines[0].party_id, CONTRACTOR, 'contractor settlement must carry party attribution');
  assert.equal(Number(apLines[1].debit), 700);
  assert.equal(apLines[1].party_id, SUPPLIER, 'supplier advance must carry party attribution');
  await db.close();
});

test('period closing transfers the result to retained earnings (ACC-H04)', async () => {
  const db = await openDb();
  const EXP = randomUUID(); const RET = randomUUID();
  const J1 = randomUUID(); const J2 = randomUUID();
  await asSuperuser(db);
  await db.exec(`
    update public.financial_periods set end_date='2026-12-10' where organization_id='${ORG_ID}';
    insert into public.permissions(code,description_ar,description_en)
    values ('settings.manage','إدارة الإعدادات','Manage settings'),('reports.view','عرض التقارير','View reports'),('accounting.view','عرض المحاسبة','View accounting') on conflict (code) do nothing;
    insert into public.role_permissions(role_id,permission_id)
    select r.id,p.id from public.roles r cross join public.permissions p
    where r.code='dbtest_accountant' and p.code in ('settings.manage','reports.view','accounting.view') on conflict do nothing;
    insert into public.chart_of_accounts(id,organization_id,account_code,name_ar,name_en,account_type,normal_balance)
    values ('${EXP}','${ORG_ID}','5000','مصروفات','Expenses','expense','debit'),
           ('${RET}','${ORG_ID}','3200','أرباح محتجزة','Retained Earnings','equity','credit');
    insert into public.journals(id,organization_id,branch_id,journal_number,journal_date,description)
    values ('${J1}','${ORG_ID}','${BRANCH_A}','J-H04-1','2026-12-05','sale');
    insert into public.journal_lines(journal_id,account_code,account_id,debit,credit,currency_code)
    values ('${J1}','1000','${CASH_ID}',1000,0,'EGP'),
           ('${J1}','4000','${REVENUE_ID}',0,1000,'EGP');
    insert into public.journals(id,organization_id,branch_id,journal_number,journal_date,description)
    values ('${J2}','${ORG_ID}','${BRANCH_A}','J-H04-2','2026-12-06','expense');
    insert into public.journal_lines(journal_id,account_code,account_id,debit,credit,currency_code)
    values ('${J2}','5000','${EXP}',300,0,'EGP'),
           ('${J2}','1000','${CASH_ID}',0,300,'EGP');
  `);
  await asUser(db, USER_A);
  await db.exec(`select public.post_journal('${J1}')`);
  await db.exec(`select public.post_journal('${J2}')`);
  const closed = await db.query(`
    select public.close_financial_period_with_closing(
      (select id from public.financial_periods where organization_id='${ORG_ID}' limit 1),'CLOSE_PERIOD') as id`);
  await asSuperuser(db);
  const period = await db.query(`select status,closing_journal_id from public.financial_periods where organization_id='${ORG_ID}'`);
  assert.equal(period.rows[0].status, 'closed');
  assert.ok(period.rows[0].closing_journal_id);
  const lines = await db.query(`
    select jl.account_code,jl.debit,jl.credit from public.journal_lines jl
    where jl.journal_id='${period.rows[0].closing_journal_id}' order by jl.account_code`);
  const byCode = c => lines.rows.find(r => r.account_code === c);
  assert.equal(Number(byCode('4000').debit), 1000, 'revenue closed by debit');
  assert.equal(Number(byCode('5000').credit), 300, 'expense closed by credit');
  assert.equal(Number(byCode('3200').credit), 700, 'net profit to retained earnings');
  // Income statement of the closed period still shows the result (closing
  // journals excluded), and the balance sheet does not double-count profit.
  await asUser(db, USER_A);
  const inc = await db.query(`select account_code,period_debit,period_credit from public.accounting_financial_statement('${BRANCH_A}','2026-12-01','2026-12-10','income_statement')`);
  assert.equal(Number(inc.rows.find(r => r.account_code === '4000').period_credit), 1000);
  assert.equal(Number(inc.rows.find(r => r.account_code === '5000').period_debit), 300);
  const bal = await db.query(`select account_code,closing_credit,is_synthetic from public.accounting_financial_statement('${BRANCH_A}','2026-12-01','2026-12-10','balance_sheet')`);
  assert.equal(bal.rows.some(r => r.account_code === '3999'), false, 'profit already in 3200 must not repeat as 3999');
  assert.equal(Number(bal.rows.find(r => r.account_code === '3200').closing_credit), 700);
  await db.close();
});

test('full edit of a posted purchase invoice: product change, added line, header discount (ACC-H14)', async () => {
  const db = await openDb();
  const PARTY = randomUUID();
  const PRODUCT_A = randomUUID();
  const PRODUCT_B = randomUUID();
  const LINE = randomUUID();
  const INVOICE = randomUUID();
  const JOURNAL = randomUUID();
  const WAREHOUSE = randomUUID();
  const ACCT = Object.fromEntries(['2100', '1300', '1320', '4910'].map(code => [code, randomUUID()]));
  await asSuperuser(db);
  await db.exec(`
    update public.financial_periods set end_date = '2027-12-31' where organization_id = '${ORG_ID}';
    insert into public.units_of_measure(code,name_ar,name_en) values ('piece','قطعة','Piece') on conflict (code) do nothing;
    insert into public.product_types(organization_id,code,name_ar,name_en,is_system)
    values ('${ORG_ID}','raw_material','خامة','Raw Material',true),
           ('${ORG_ID}','finished_good','منتج تام','Finished Good',true)
    on conflict (organization_id,code) do nothing;
    insert into public.permissions(code,description_ar,description_en) values ('purchases.post','ترحيل المشتريات','Post purchases') on conflict (code) do nothing;
    insert into public.role_permissions(role_id,permission_id)
    select r.id,p.id from public.roles r cross join public.permissions p
    where r.code='dbtest_accountant' and p.code='purchases.post' on conflict do nothing;
    insert into public.parties(id,organization_id,party_code,name_ar,name_en,party_kind)
    values ('${PARTY}','${ORG_ID}','SUP-H14','مورد','Supplier','supplier');
    insert into public.products(id,organization_id,sku,name_ar,product_kind,base_unit)
    values ('${PRODUCT_A}','${ORG_ID}','RM-H14A','خامة أ','raw_material','piece'),
           ('${PRODUCT_B}','${ORG_ID}','FG-H14B','منتج ب','finished_good','piece');
    insert into public.warehouses(id,branch_id,code,name_ar,name_en,warehouse_type)
    values ('${WAREHOUSE}','${BRANCH_A}','WH-H14','مخزن','Warehouse','raw_materials');
    insert into public.chart_of_accounts(id,organization_id,account_code,name_ar,name_en,account_type,normal_balance)
    values ('${ACCT['2100']}','${ORG_ID}','2100','موردون','AP','liability','credit'),
           ('${ACCT['1300']}','${ORG_ID}','1300','مخزون خامات','Raw Inventory','asset','debit'),
           ('${ACCT['1320']}','${ORG_ID}','1320','مخزون إنتاج تام','Finished Goods','asset','debit'),
           ('${ACCT['4910']}','${ORG_ID}','4910','خصومات مكتسبة','Purchase Discounts','revenue','credit');
    -- Original posting: 10 x 100 on raw material, header 20 -> AP/inventory 980.
    insert into public.documents(id,organization_id,branch_id,document_type,document_number,document_date,party_id,currency_code,exchange_rate,status,header_discount_amount)
    values ('${INVOICE}','${ORG_ID}','${BRANCH_A}','purchase_invoice','PI-H14-1','2026-12-05','${PARTY}','EGP',1,'posted',20);
    insert into public.document_lines(id,document_id,product_id,quantity,unit_price,discount_amount,line_total,received_quantity,accepted_quantity,rejected_quantity,unit_code,conversion_to_base)
    values ('${LINE}','${INVOICE}','${PRODUCT_A}',10,100,0,1000,10,10,0,'piece',1);
    insert into public.journals(id,organization_id,branch_id,journal_number,journal_date,description,status)
    values ('${JOURNAL}','${ORG_ID}','${BRANCH_A}','PI-JV-PI-H14-1','2026-12-05','Supplier invoice','posted');
    insert into public.journal_lines(journal_id,account_code,account_id,party_id,debit,credit,currency_code,exchange_rate,description)
    values ('${JOURNAL}','1300','${ACCT['1300']}',null,980,0,'EGP',1,'Accepted inventory received'),
           ('${JOURNAL}','2100','${ACCT['2100']}','${PARTY}',0,980,'EGP',1,'Accounts payable');
    insert into public.purchase_invoices(document_id,purchase_order_id,warehouse_id,journal_id,posted_at)
    values ('${INVOICE}',null,'${WAREHOUSE}','${JOURNAL}',now());
    insert into public.purchase_invoice_allocations(invoice_line_id,receipt_line_id,quantity,unit_cost,unit_code,conversion_to_base)
    values ('${LINE}',null,10,98,'piece',1);
    insert into public.stock_movements(organization_id,branch_id,warehouse_id,product_id,movement_date,movement_type,quantity_in,quantity_out,unit_cost,source_document_id,created_by,entered_quantity,unit_code,conversion_to_base,journal_id)
    values ('${ORG_ID}','${BRANCH_A}','${WAREHOUSE}','${PRODUCT_A}','2026-12-05T00:00:00Z','purchase_invoice',10,0,98,'${INVOICE}','${USER_A}',10,'piece',1,'${JOURNAL}');
  `);
  await asUser(db, USER_A);
  // Full edit: line 1 becomes the finished good, a new raw-material line is
  // added (5 x 50), header discount 20 -> 100. Gross 1250, net 1150; free
  // allocations re-spread by 1150/1250 so inventory stays on the net basis:
  // 1320 = 920, 1300 = 230, AP = 1150, no 4910.
  await db.exec(`
    select public.edit_posted_purchase_invoice(
      '${INVOICE}','2026-12-05',null,'',
      '[{"id":"${LINE}","product_id":"${PRODUCT_B}","received_quantity":10,"accepted_quantity":10,"rejected_quantity":0,"unit_price":100,"discount_amount":0},
        {"product_id":"${PRODUCT_A}","received_quantity":5,"accepted_quantity":5,"rejected_quantity":0,"unit_price":50,"discount_amount":0,"unit_code":"piece","conversion_to_base":1}]'::jsonb,
      'full edit correction', 100
    )
  `);
  await asSuperuser(db);
  const j = await db.query(`
    select jl.account_code, jl.debit, jl.credit from public.purchase_invoices pi
    join public.journal_lines jl on jl.journal_id = pi.journal_id
    where pi.document_id = '${INVOICE}' order by jl.account_code, jl.id
  `);
  const byCode = code => j.rows.find(r => r.account_code === code);
  assert.equal(Number(byCode('2100').credit), 1150, 'AP must be net of the revised header discount');
  assert.equal(Number(byCode('1320').debit), 920, 'changed finished-good line must land on 1320 net');
  assert.equal(Number(byCode('1300').debit), 230, 'added raw-material line must land on 1300 net');
  assert.equal(byCode('4910'), undefined, 'no discount-income line on the net basis');
  const lines = await db.query(`
    select count(*)::int as n from public.document_lines where document_id = '${INVOICE}'
  `);
  assert.equal(lines.rows[0].n, 2, 'the added line must exist');
  const changed = await db.query(`select product_id from public.document_lines where id = '${LINE}'`);
  assert.equal(changed.rows[0].product_id, PRODUCT_B, 'the existing line product must be changed');
  const doc = await db.query(`select header_discount_amount from public.documents where id = '${INVOICE}'`);
  assert.equal(Number(doc.rows[0].header_discount_amount), 100);
  const moves = await db.query(`
    select coalesce(sum(quantity_in),0)::float as qty_in, count(*)::int as n
    from public.stock_movements where source_document_id = '${INVOICE}' and movement_type = 'purchase_invoice'
  `);
  assert.equal(moves.rows[0].n, 2, 'stock movements must be rebuilt for both lines');
  assert.equal(moves.rows[0].qty_in, 15);
  await db.close();
});

test('subcontract receipt/plan and external operation plan edits are guarded by linked quantities', async () => {
  const db = await openDb();
  const FG = randomUUID(); const JOB = randomUUID(); const ORDER = randomUUID(); const OP = randomUUID();
  const SUB = randomUUID(); const WH_FG = randomUUID();
  await asSuperuser(db);
  await db.exec(`
    update public.financial_periods set end_date = '2027-12-31' where organization_id = '${ORG_ID}';
    insert into public.units_of_measure(code,name_ar,name_en) values ('piece','قطعة','Piece') on conflict (code) do nothing;
    insert into public.product_types(organization_id,code,name_ar,name_en,is_system)
    values ('${ORG_ID}','finished_good','منتج تام','Finished Good',true) on conflict (organization_id,code) do nothing;
    insert into public.permissions(code,description_ar,description_en)
    values ('subcontracting.manage','إدارة التعهيد','Manage subcontracting'),('production.manage','إدارة الإنتاج','Manage production'),('inventory.move','حركة المخزون','Move inventory'),('accounting.journal.post','ترحيل القيود','Post journals') on conflict (code) do nothing;
    insert into public.role_permissions(role_id,permission_id)
    select r.id,p.id from public.roles r cross join public.permissions p
    where r.code='dbtest_accountant' and p.code in ('subcontracting.manage','production.manage','inventory.move','accounting.journal.post') on conflict do nothing;
    insert into public.parties(id,organization_id,party_code,name_ar,name_en,party_kind)
    values ('${SUB}','${ORG_ID}','SUB-EDIT','متعهد','Subcontractor','subcontractor');
    insert into public.products(id,organization_id,sku,name_ar,product_kind,base_unit)
    values ('${FG}','${ORG_ID}','FG-SUBEDIT','منتج','finished_good','piece');
    insert into public.warehouses(id,branch_id,code,name_ar,name_en,warehouse_type)
    values ('${WH_FG}','${BRANCH_A}','WH-SUBEDIT','مخزن تام','Finished','finished_goods');
    insert into public.subcontract_jobs(id,organization_id,branch_id,job_number,subcontractor_id,product_id,planned_quantity,status)
    values ('${JOB}','${ORG_ID}','${BRANCH_A}','JOB-EDIT-1','${SUB}','${FG}',10,'ready_to_receive');
    insert into public.production_orders(id,organization_id,branch_id,order_number,product_id,planned_quantity,status)
    values ('${ORDER}','${ORG_ID}','${BRANCH_A}','PO-EXT-1','${FG}',10,'released');
    insert into public.production_operations(id,production_order_id,operation_type,operation_code,name_ar,sequence_no,planned_quantity,completed_quantity,rejected_quantity,sent_quantity,status)
    values ('${OP}','${ORDER}','external','EXT-1','خدمة خارجية',1,10,4,1,6,'in_progress');
  `);
  await asUser(db, USER_A);
  const receipt = await db.query(`select private.receive_subcontract_output_impl('${JOB}','${WH_FG}',10,8,2,'2026-12-10','test receipt') as id`);
  const receiptId = receipt.rows[0].id;
  await asSuperuser(db);
  // Sell 6 of the 8 accepted units from the receipt layer.
  await db.exec(`
    insert into public.stock_movements(organization_id,branch_id,warehouse_id,product_id,movement_date,movement_type,quantity_in,quantity_out,unit_cost,created_by,entered_quantity,unit_code,conversion_to_base)
    values ('${ORG_ID}','${BRANCH_A}','${WH_FG}','${FG}','2026-12-11T00:00:00Z','sales_delivery',0,6,0,'${USER_A}',6,'piece',1);
  `);
  await asUser(db, USER_A);
  await expectReject(
    () => db.exec(`select public.edit_subcontract_receipt('${receiptId}',7,5,2,'خفض المقبول بعد البيع')`),
    'accepted below the sold quantity must be rejected',
    'P0001',
  );
  await expectReject(
    () => db.exec(`select public.edit_subcontract_job_plan('${JOB}',5,'خفض المخطط بعد الاستلام')`),
    'plan below the received quantity must be rejected',
    'P0001',
  );
  await expectReject(
    () => db.exec(`select public.edit_external_operation_plan('${OP}',5,'خفض خطة الخدمة الخارجية')`),
    'external plan below the dispatched quantity must be rejected',
    'P0001',
  );
  await db.exec(`select public.edit_subcontract_receipt('${receiptId}',9,7,2,'تصحيح كمية الدفعة')`);
  await db.exec(`select public.edit_external_operation_plan('${OP}',6,'مطابقة الخطة للكمية المرسلة')`);
  await asSuperuser(db);
  const r = await db.query(`select accepted_quantity,received_quantity from public.subcontract_job_receipts where id='${receiptId}'`);
  assert.equal(Number(r.rows[0].accepted_quantity), 7);
  assert.equal(Number(r.rows[0].received_quantity), 9);
  const op = await db.query(`select planned_quantity from public.production_operations where id='${OP}'`);
  assert.equal(Number(op.rows[0].planned_quantity), 6, 'plan equal to the dispatched quantity is accepted');
  await db.close();
});

test('import logs cannot cross the organization boundary of an authorized branch', async () => {
  const db = await openDb();
  const OTHER_ORG = randomUUID();
  const LOG_ID = randomUUID();
  await asSuperuser(db);
  await db.exec(`
    insert into public.organizations(id,code,name_ar,name_en,base_currency)
    values ('${OTHER_ORG}','DBTEST-OTHER','منظمة أخرى','Other Organization','EGP');
    -- Simulate a malformed historical row: the user's branch is valid, but
    -- the row claims a different organization.
    insert into public.import_logs(id,organization_id,branch_id,user_id,entity_type,file_name)
    values ('${LOG_ID}','${OTHER_ORG}','${BRANCH_A}','${USER_A}','products','malformed.xlsx');
  `);
  await asUser(db, USER_A);
  const visible = await db.query(`select count(*)::int as n from public.import_logs where id='${LOG_ID}'`);
  assert.equal(visible.rows[0].n, 0, 'branch access must not expose a row owned by another organization');
  await db.exec(`delete from public.import_logs where id='${LOG_ID}'`);
  await expectReject(
    () => db.exec(`
      insert into public.import_logs(organization_id,branch_id,user_id,entity_type,file_name)
      values ('${OTHER_ORG}','${BRANCH_A}','${USER_A}','products','forged.xlsx')
    `),
    'import log insert with a branch/organization mismatch must be rejected',
    '42501',
  );
  await asSuperuser(db);
  const remaining = await db.query(`select count(*)::int as n from public.import_logs where id='${LOG_ID}'`);
  assert.equal(remaining.rows[0].n, 1, 'RLS must also prevent deleting the mismatched historical row');
  await db.close();
});
