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

test('posting re-validates cost-center scope (ACC-H11)', async () => {
  const db = await openDb();
  const JOURNAL = randomUUID();
  const CC_A = randomUUID();
  const CC_B = randomUUID();
  await asSuperuser(db);
  await db.exec(`
    insert into public.cost_centers(id,organization_id,branch_id,code,name_ar,name_en)
    values ('${CC_A}','${ORG_ID}','${BRANCH_A}','CC-A','مركز أ','CC A'),
           ('${CC_B}','${ORG_ID}','${BRANCH_B}','CC-B','مركز ب','CC B');
    insert into public.journals(id,organization_id,branch_id,journal_number,journal_date,description)
    values ('${JOURNAL}','${ORG_ID}','${BRANCH_A}','J-CC-H11','2026-12-09','cost center scope test');
    insert into public.journal_lines(journal_id,account_code,account_id,cost_center_id,debit,credit,currency_code)
    values ('${JOURNAL}','1000','${CASH_ID}','${CC_B}',100,0,'EGP'),
           ('${JOURNAL}','4000','${REVENUE_ID}',null,0,100,'EGP');
  `);
  await asUser(db, USER_A);
  await expectReject(
    () => db.exec(`select public.post_journal('${JOURNAL}')`),
    'cross-branch cost center must be rejected at posting',
    '23514',
  );
  await asSuperuser(db);
  await db.exec(`update public.journal_lines set cost_center_id='${CC_A}' where journal_id='${JOURNAL}' and debit>0`);
  await asUser(db, USER_A);
  await db.exec(`select public.post_journal('${JOURNAL}')`);
  await db.close();
});

test('journal posting succeeds for a balanced journal in an open period', async () => {
  const db = await openDb();
  const journalId = await createJournal(db, BRANCH_A);
  await asUser(db, USER_A);
  await db.exec(`select public.post_journal('${journalId}')`);
  await asSuperuser(db);
  const { rows } = await db.query(`select status from public.journals where id='${journalId}'`);
  assert.equal(rows[0].status, 'posted');
  await db.close();
});

test('manual journal direction is enforced, supplier debit stays allowed (ACC-H10)', async () => {
  const db = await openDb();
  const AP = randomUUID();
  const SUPPLIER = randomUUID();
  await asSuperuser(db);
  await db.exec(`
    insert into public.chart_of_accounts(id,organization_id,account_code,name_ar,name_en,account_type,normal_balance)
    values ('${AP}','${ORG_ID}','2100','موردون','AP','liability','credit');
    insert into public.parties(id,organization_id,party_code,name_ar,name_en,party_kind)
    values ('${SUPPLIER}','${ORG_ID}','SUP-DIR','مورد اتجاه','Direction supplier','supplier');
  `);
  await asUser(db, USER_A);
  const mk = (number, debitId, creditId) => db.query(`
    select public.create_journal_draft('${ORG_ID}','${BRANCH_A}','${number}','2026-12-09','direction test',
      '[{"account_id":"${debitId}","debit":100,"credit":0},{"account_id":"${creditId}","debit":0,"credit":100}]'::jsonb) as id
  `);
  // Debit to a credit-normal revenue account contradicts its nature -> reject.
  const bad = await mk('JV-DIR-BAD', REVENUE_ID, CASH_ID);
  await expectReject(
    () => db.exec(`select public.post_journal('${bad.rows[0].id}')`),
    'credit to cash / debit to revenue must be rejected for manual journals',
    '23514',
  );
  // Debit to 2100 (settling/advancing a supplier) remains allowed (Q5).
  // 2100 is a control account: the line must name the supplier the debit advances.
  const ok = await db.query(`
    select public.create_journal_draft('${ORG_ID}','${BRANCH_A}','JV-DIR-OK','2026-12-09','direction test',
      '[{"account_id":"${AP}","party_id":"${SUPPLIER}","debit":100,"credit":0},{"account_id":"${CASH_ID}","debit":0,"credit":100}]'::jsonb) as id
  `);
  await db.exec(`select public.post_journal('${ok.rows[0].id}')`);
  await asSuperuser(db);
  const { rows } = await db.query(`select status,is_manual_entry from public.journals where id='${ok.rows[0].id}'`);
  assert.equal(rows[0].status, 'posted');
  assert.equal(rows[0].is_manual_entry, true);
  await db.close();
});

test('sales return credits only the net-of-header-discount share (ACC-H02)', async () => {
  const db = await openDb();
  const PARTY = randomUUID();
  const PRODUCT = randomUUID();
  const LINE = randomUUID();
  const INVOICE = randomUUID();
  const JOURNAL = randomUUID();
  const WAREHOUSE = randomUUID();
  const ACCT = Object.fromEntries(
    ['1200', '4200', '5100', '1320'].map(code => [code, randomUUID()]),
  );
  await asSuperuser(db);
  await db.exec(`
    update public.financial_periods set end_date = '2027-12-31' where organization_id = '${ORG_ID}';
    insert into public.units_of_measure(code,name_ar,name_en) values ('piece','قطعة','Piece') on conflict (code) do nothing;
    insert into public.product_types(organization_id,code,name_ar,name_en,is_system)
    values ('${ORG_ID}','finished_good','منتج تام','Finished Good',true) on conflict (organization_id,code) do nothing;
    insert into public.permissions(code,description_ar,description_en) values ('sales.post','ترحيل المبيعات','Post sales'),('sales.manage','إدارة المبيعات','Manage sales'),('inventory.move','حركة المخزون','Move inventory') on conflict (code) do nothing;
    insert into public.role_permissions(role_id,permission_id)
    select r.id,p.id from public.roles r cross join public.permissions p
    where r.code='dbtest_accountant' and p.code in ('sales.post','sales.manage','inventory.move') on conflict do nothing;
    insert into public.parties(id,organization_id,party_code,name_ar,name_en,party_kind,credit_limit)
    values ('${PARTY}','${ORG_ID}','CUST-H02S','عميل','Customer','customer',0);
    insert into public.products(id,organization_id,sku,name_ar,product_kind,base_unit)
    values ('${PRODUCT}','${ORG_ID}','FG-H02S','منتج','finished_good','piece');
    insert into public.warehouses(id,branch_id,code,name_ar,name_en,warehouse_type)
    values ('${WAREHOUSE}','${BRANCH_A}','WH-H02S','مخزن','Warehouse','finished_goods');
    insert into public.chart_of_accounts(id,organization_id,account_code,name_ar,name_en,account_type,normal_balance)
    values ('${ACCT['1200']}','${ORG_ID}','1200','عملاء','AR','asset','debit'),
           ('${ACCT['4200']}','${ORG_ID}','4200','مردودات مبيعات','Sales Returns','revenue','debit'),
           ('${ACCT['5100']}','${ORG_ID}','5100','تكلفة بضاعة مباعة','COGS','cost_of_sales','debit'),
           ('${ACCT['1320']}','${ORG_ID}','1320','مخزون إنتاج تام','Finished Goods','asset','debit');
    insert into public.documents(id,organization_id,branch_id,document_type,document_number,document_date,party_id,currency_code,exchange_rate,status,header_discount_amount)
    values ('${INVOICE}','${ORG_ID}','${BRANCH_A}','sales_invoice','SI-H02S-1','2026-12-05','${PARTY}','EGP',1,'posted',20);
    insert into public.document_lines(id,document_id,product_id,quantity,unit_price,discount_amount,line_total)
    values ('${LINE}','${INVOICE}','${PRODUCT}',10,100,50,950);
    insert into public.journals(id,organization_id,branch_id,journal_number,journal_date,description,status)
    values ('${JOURNAL}','${ORG_ID}','${BRANCH_A}','SI-JV-SI-H02S-1','2026-12-05','Sales invoice','posted');
    insert into public.sales_invoices(document_id,journal_id,posted_at) values ('${INVOICE}','${JOURNAL}',now());
  `);
  const { rows: allocRows } = await db.query(`
    insert into public.sales_invoice_allocations(invoice_line_id,quantity,unit_cost)
    values ('${LINE}',10,40) returning id
  `);
  const ALLOC = allocRows[0].id;
  await asUser(db, USER_A);
  const { rows } = await db.query(`
    select public.create_sales_return_draft(
      '${INVOICE}','SR-H02S-1','2026-12-10','${WAREHOUSE}',
      '[{"allocation_id":"${ALLOC}","returned_quantity":10,"accepted_quantity":10,"rejected_quantity":0}]'::jsonb,
      'test return') as id
  `);
  await db.exec(`select public.post_sales_return('${rows[0].id}')`);
  await asSuperuser(db);
  const j = await db.query(`
    select jl.account_code, jl.debit, jl.credit, jl.party_id from public.sales_returns sr
    join public.journal_lines jl on jl.journal_id = sr.journal_id
    where sr.id = '${rows[0].id}' order by jl.account_code, jl.id
  `);
  const byCode = code => j.rows.find(r => r.account_code === code);
  assert.equal(Number(byCode('4200').debit), 930, 'returns debit must be net of header discount');
  assert.equal(Number(byCode('1200').credit), 930, 'AR credit must be net of header discount');
  assert.equal(byCode('1200').party_id, PARTY, 'the customer credit note must name the customer');
  assert.equal(Number(byCode('1320').debit), 400);
  assert.equal(Number(byCode('5100').credit), 400);
  await db.close();
});

test('quality receipt links are written only through a private permission-checked definer helper (ACC-H09)', async () => {
  const db = await openDb();
  const { rows } = await db.query(`
    select p.proname,p.prosecdef,p.proconfig,
      has_function_privilege('anon',p.oid,'EXECUTE') as anon_execute,
      has_function_privilege('authenticated',p.oid,'EXECUTE') as authenticated_execute,
      has_function_privilege('service_role',p.oid,'EXECUTE') as service_role_execute,
      pg_get_functiondef(p.oid) as definition
    from pg_proc p
    where p.oid in (
      'public.receive_production_output(uuid,uuid,numeric,numeric,numeric,date,text)'::regprocedure,
      'public.receive_subcontract_output(uuid,uuid,numeric,numeric,numeric,date,text)'::regprocedure
    )
    order by p.proname
  `);
  assert.equal(rows.length, 2, 'both production and subcontract receipt wrappers must exist');
  for (const row of rows) {
    assert.equal(row.prosecdef, false, `${row.proname} must remain SECURITY INVOKER`);
    assert.ok((row.proconfig ?? []).some(x => x === 'search_path=""' || x === 'search_path='), `${row.proname} must pin an empty search_path`);
    assert.equal(row.anon_execute, false, `${row.proname} must not be callable by anon`);
    assert.equal(row.authenticated_execute, true, `${row.proname} must remain callable by authenticated users`);
    assert.equal(row.service_role_execute, true, `${row.proname} must remain callable by service_role`);
    assert.match(row.definition, /private\.quality_inspection_for_receipt/);
    assert.match(row.definition, /private\.receive_(production|subcontract)_output_impl/);
    assert.match(row.definition, /private\.link_quality_receipt_impl/);
  }
  const { rows: helperRows } = await db.query(`
    select p.prosecdef,p.proconfig,
      has_function_privilege('anon',p.oid,'EXECUTE') as anon_execute,
      has_function_privilege('authenticated',p.oid,'EXECUTE') as authenticated_execute,
      has_function_privilege('service_role',p.oid,'EXECUTE') as service_role_execute,
      pg_get_functiondef(p.oid) as definition
    from pg_proc p
    where p.oid='private.link_quality_receipt_impl(uuid,text,uuid,uuid,numeric,numeric,numeric)'::regprocedure
  `);
  assert.equal(helperRows.length, 1, 'private link helper must exist');
  assert.equal(helperRows[0].prosecdef, true, 'only the private helper may run as SECURITY DEFINER');
  assert.ok((helperRows[0].proconfig ?? []).some(x => x === 'search_path=""' || x === 'search_path='), 'private helper must pin an empty search_path');
  assert.equal(helperRows[0].anon_execute, false, 'anon must not call the private helper');
  assert.equal(helperRows[0].authenticated_execute, true, 'authenticated receipt workflow must call the helper');
  assert.equal(helperRows[0].service_role_execute, true, 'service role compatibility must be retained');
  assert.match(helperRows[0].definition, /Only the receipt creator can link its quality inspection/);
  assert.match(helperRows[0].definition, /Quality dispositions do not match receipt accepted\/rejected quantities/);
  const tableAccess = await db.query(`
    select has_table_privilege('authenticated','public.quality_receipt_links','INSERT') as authenticated_insert,
           has_table_privilege('anon','public.quality_receipt_links','INSERT') as anon_insert
  `);
  assert.equal(tableAccess.rows[0].authenticated_insert, false, 'do not expose direct quality link insertion');
  assert.equal(tableAccess.rows[0].anon_insert, false, 'anon must never insert quality links');
  await db.close();
});

test('purchase freight is capitalized into inventory cost and accrued to 2240, never to the supplier payable', async () => {
  const db = await openDb();
  const PARTY = randomUUID(); const PRODUCT = randomUUID(); const WAREHOUSE = randomUUID();
  const ACCT = Object.fromEntries(['2100','1300','2240'].map(c => [c, randomUUID()]));
  await asSuperuser(db);
  await db.exec(`
    update public.financial_periods set end_date = '2027-12-31' where organization_id = '${ORG_ID}';
    insert into public.currencies(code,name_ar,name_en) values ('EGP','جنيه مصري','Egyptian Pound') on conflict (code) do nothing;
    insert into public.units_of_measure(code,name_ar,name_en) values ('piece','قطعة','Piece') on conflict (code) do nothing;
    insert into public.product_types(organization_id,code,name_ar,name_en,is_system)
    values ('${ORG_ID}','raw_material','خامة','Raw Material',true) on conflict (organization_id,code) do nothing;
    insert into public.permissions(code,description_ar,description_en)
    values ('purchases.create','إنشاء المشتريات','Create purchases'),('purchases.post','ترحيل المشتريات','Post purchases'),
           ('inventory.move','حركة المخزون','Move inventory'),('accounting.journal.post','ترحيل القيود','Post journals')
    on conflict (code) do nothing;
    insert into public.role_permissions(role_id,permission_id)
    select r.id,p.id from public.roles r cross join public.permissions p
    where r.code='dbtest_accountant' and p.code in ('purchases.create','purchases.post','inventory.move','accounting.journal.post') on conflict do nothing;
    insert into public.parties(id,organization_id,party_code,name_ar,name_en,party_kind)
    values ('${PARTY}','${ORG_ID}','SUP-FRT','مورد','Supplier','supplier');
    insert into public.products(id,organization_id,sku,name_ar,product_kind,base_unit)
    values ('${PRODUCT}','${ORG_ID}','RM-FRT','خامة','raw_material','piece');
    insert into public.warehouses(id,branch_id,code,name_ar,name_en,warehouse_type)
    values ('${WAREHOUSE}','${BRANCH_A}','WH-FRT','مخزن','Warehouse','raw_materials');
    insert into public.chart_of_accounts(id,organization_id,account_code,name_ar,name_en,account_type,normal_balance)
    values ('${ACCT['2100']}','${ORG_ID}','2100','موردون','AP','liability','credit'),
           ('${ACCT['1300']}','${ORG_ID}','1300','مخزون خامات','Raw Inventory','asset','debit'),
           ('${ACCT['2240']}','${ORG_ID}','2240','شحن وبضائع مستحقة','Freight Payable','liability','credit')
    on conflict (organization_id,account_code) do nothing;
  `);
  const line = (qty, price) => `[{"product_id":"${PRODUCT}","received_quantity":${qty},"accepted_quantity":${qty},"rejected_quantity":0,"unit_price":${price},"discount_amount":0,"unit_code":"piece","conversion_to_base":1}]`;

  // One-step with immediate posting: goods 10 x 50 = 500, freight 100 itemized.
  await asUser(db, USER_A);
  await expectReject(
    () => db.exec(`select public.create_purchase_invoice_one_step('${ORG_ID}','${BRANCH_A}','${PARTY}','${WAREHOUSE}','PI-FRT-X','2026-12-05','EGP',1,'${line(10, 50)}'::jsonb,true,0,100,'[{"description":"شحن","amount":90}]'::jsonb)`),
    'freight lines total must equal the freight amount', '22023');
  const created = await db.query(`select public.create_purchase_invoice_one_step('${ORG_ID}','${BRANCH_A}','${PARTY}','${WAREHOUSE}','PI-FRT-1','2026-12-05','EGP',1,'${line(10, 50)}'::jsonb,true,0,100,'[{"description":"شحن","amount":70},{"description":"إكراميات","amount":30}]'::jsonb) as id`);
  const invoiceId = created.rows[0].id;
  await asSuperuser(db);
  const doc = (await db.query(`select status,freight_amount from public.documents where id='${invoiceId}'`)).rows[0];
  assert.equal(doc.status, 'posted');
  assert.equal(Number(doc.freight_amount), 100);
  const freightRows = (await db.query(`select description,amount,currency_code,sort_order from public.purchase_invoice_freight_lines where document_id='${invoiceId}' order by sort_order`)).rows;
  assert.equal(freightRows.length, 2, 'both freight items are recorded on the invoice');
  assert.equal(freightRows[0].description, 'شحن');
  assert.equal(Number(freightRows[0].amount), 70);
  assert.equal(freightRows[1].description, 'إكراميات');
  assert.equal(Number(freightRows[1].amount), 30);
  assert.equal(freightRows[0].currency_code, 'EGP');
  const movement = (await db.query(`select quantity_in,unit_cost from public.stock_movements where source_document_id='${invoiceId}' and movement_type='purchase_invoice'`)).rows;
  assert.equal(movement.length, 1);
  assert.equal(Number(movement[0].quantity_in), 10);
  assert.equal(Number(movement[0].unit_cost), 60, 'freight is capitalized pro-rata into the received unit cost');
  let jlines = (await db.query(`
    select jl.account_code,jl.debit,jl.credit from public.journal_lines jl
    join public.purchase_invoices pi on pi.journal_id=jl.journal_id where pi.document_id='${invoiceId}'`)).rows;
  assert.equal(Number(jlines.find(r => r.account_code === '1300').debit), 600);
  assert.equal(Number(jlines.find(r => r.account_code === '2100').credit), 500, 'supplier payable excludes freight');
  assert.equal(Number(jlines.find(r => r.account_code === '2240').credit), 100, 'freight accrues to Freight Payable');
  assert.equal(jlines.some(r => r.account_code === '4910'), false, 'no purchase-discount line on a freight invoice');
  let totals = jlines.reduce((acc, r) => ({ d: acc.d + Number(r.debit), c: acc.c + Number(r.credit) }), { d: 0, c: 0 });
  assert.equal(totals.d, totals.c, 'freight journal must balance');

  // Draft first (no stock effect), then post from the register path.
  await asUser(db, USER_A);
  const draft = await db.query(`select public.create_purchase_invoice_one_step('${ORG_ID}','${BRANCH_A}','${PARTY}','${WAREHOUSE}','PI-FRT-2','2026-12-06','EGP',1,'${line(4, 50)}'::jsonb,false,0,50,'[{"description":"شحن","amount":50}]'::jsonb) as id`);
  const draftId = draft.rows[0].id;
  await asSuperuser(db);
  assert.equal((await db.query(`select count(*) n from public.stock_movements where source_document_id='${draftId}'`)).rows[0].n, 0, 'draft creates no stock movement');
  await asUser(db, USER_A);
  await db.exec(`select public.post_purchase_invoice('${draftId}')`);
  await asSuperuser(db);
  const draftMovement = (await db.query(`select unit_cost from public.stock_movements where source_document_id='${draftId}' and movement_type='purchase_invoice'`)).rows;
  assert.equal(Number(draftMovement[0].unit_cost), 62.5, 'draft freight capitalizes at posting time');
  jlines = (await db.query(`
    select jl.account_code,jl.debit,jl.credit from public.journal_lines jl
    join public.purchase_invoices pi on pi.journal_id=jl.journal_id where pi.document_id='${draftId}'`)).rows;
  assert.equal(Number(jlines.find(r => r.account_code === '1300').debit), 250);
  assert.equal(Number(jlines.find(r => r.account_code === '2100').credit), 200);
  assert.equal(Number(jlines.find(r => r.account_code === '2240').credit), 50);
  totals = jlines.reduce((acc, r) => ({ d: acc.d + Number(r.debit), c: acc.c + Number(r.credit) }), { d: 0, c: 0 });
  assert.equal(totals.d, totals.c, 'draft-posted freight journal must balance');

  await asUser(db, USER_A);
  const noted = await db.query(`select public.create_purchase_invoice_one_step_with_notes('${ORG_ID}','${BRANCH_A}','${PARTY}','${WAREHOUSE}','PI-NOTE-1','2026-12-07','EGP',1,'${line(2, 50)}'::jsonb,false,0,0,'[]'::jsonb,'ملاحظة فاتورة') as id`);
  await asSuperuser(db);
  const notedDoc = (await db.query(`select status,notes from public.documents where id='${noted.rows[0].id}'`)).rows[0];
  assert.equal(notedDoc.status, 'draft');
  assert.equal(notedDoc.notes, 'ملاحظة فاتورة');
  await db.close();
});

test('editing a posted sales invoice recognises the 6120 discount account (ACC-H01b)', async () => {
  const db = await openDb();
  const PARTY = randomUUID();
  const PRODUCT = randomUUID();
  const LINE = randomUUID();
  const INVOICE = randomUUID();
  const JOURNAL = randomUUID();
  const ACCT = Object.fromEntries(
    ['1200', '4100', '6120', '5100', '1320'].map(code => [code, randomUUID()]),
  );
  await asSuperuser(db);
  await db.exec(`
    update public.financial_periods set end_date = '2027-12-31' where organization_id = '${ORG_ID}';
    insert into public.units_of_measure(code,name_ar,name_en)
    values ('piece','قطعة','Piece') on conflict (code) do nothing;
    insert into public.product_types(organization_id,code,name_ar,name_en,is_system)
    values ('${ORG_ID}','finished_good','منتج تام','Finished Good',true)
    on conflict (organization_id,code) do nothing;
    insert into public.parties(id,organization_id,party_code,name_ar,name_en,party_kind,credit_limit)
    values ('${PARTY}','${ORG_ID}','CUST-H01B','عميل اختبار','Test Customer','customer',0);
    insert into public.products(id,organization_id,sku,name_ar,product_kind,base_unit)
    values ('${PRODUCT}','${ORG_ID}','FG-H01B','منتج اختبار','finished_good','piece');
    insert into public.chart_of_accounts(id,organization_id,account_code,name_ar,name_en,account_type,normal_balance)
    values ('${ACCT['1200']}','${ORG_ID}','1200','عملاء','AR','asset','debit'),
           ('${ACCT['4100']}','${ORG_ID}','4100','مبيعات','Sales','revenue','credit'),
           ('${ACCT['6120']}','${ORG_ID}','6120','خصومات مبيعات','Sales Discounts','expense','debit'),
           ('${ACCT['5100']}','${ORG_ID}','5100','تكلفة بضاعة مباعة','COGS','cost_of_sales','debit'),
           ('${ACCT['1320']}','${ORG_ID}','1320','مخزون إنتاج تام','Finished Goods','asset','debit');
    insert into public.documents(id,organization_id,branch_id,document_type,document_number,document_date,party_id,currency_code,exchange_rate,status,header_discount_amount)
    values ('${INVOICE}','${ORG_ID}','${BRANCH_A}','sales_invoice','SI-H01B-1','2026-12-05','${PARTY}','EGP',1,'posted',20);
    insert into public.document_lines(id,document_id,product_id,quantity,unit_price,discount_amount,line_total)
    values ('${LINE}','${INVOICE}','${PRODUCT}',10,100,50,950);
    insert into public.journals(id,organization_id,branch_id,journal_number,journal_date,description,status)
    values ('${JOURNAL}','${ORG_ID}','${BRANCH_A}','SI-JV-SI-H01B-1','2026-12-05','Sales invoice SI-H01B-1','posted');
    insert into public.journal_lines(journal_id,account_code,account_id,party_id,debit,credit,currency_code,exchange_rate,description)
    values ('${JOURNAL}','1200','${ACCT['1200']}','${PARTY}',930,0,'EGP',1,'Accounts receivable'),
           ('${JOURNAL}','4100','${ACCT['4100']}',null,0,1000,'EGP',1,'Sales revenue'),
           ('${JOURNAL}','6120','${ACCT['6120']}',null,70,0,'EGP',1,'Sales discounts given'),
           ('${JOURNAL}','5100','${ACCT['5100']}',null,400,0,'EGP',1,'Cost of goods sold'),
           ('${JOURNAL}','1320','${ACCT['1320']}',null,0,400,'EGP',1,'Inventory issued');
    insert into public.sales_invoices(document_id,journal_id,posted_at)
    values ('${INVOICE}','${JOURNAL}',now());
    insert into public.permissions(code,description_ar,description_en)
    values ('sales.post','ترحيل المبيعات','Post sales') on conflict (code) do nothing;
    insert into public.role_permissions(role_id,permission_id)
    select r.id, p.id from public.roles r cross join public.permissions p
    where r.code = 'dbtest_accountant' and p.code = 'sales.post'
    on conflict do nothing;
  `);
  await asUser(db, USER_A);
  await db.exec(`
    select public.edit_posted_sales_invoice(
      '${INVOICE}',
      '[{"id":"${LINE}","unit_price":120,"discount_amount":50}]'::jsonb,
      'price correction'
    )
  `);
  await asSuperuser(db);
  const adjusted = await db.query(`
    select jl.account_code, jl.debit, jl.credit
    from public.sales_invoices si
    join public.journal_lines jl on jl.journal_id = si.journal_id
    where si.document_id = '${INVOICE}'
    order by jl.account_code, jl.id
  `);
  const byCode = code => adjusted.rows.find(r => r.account_code === code);
  assert.equal(Number(byCode('1200').debit), 1130);
  assert.equal(Number(byCode('4100').credit), 1200);
  assert.equal(Number(byCode('6120').debit), 70);
  const totals = adjusted.rows.reduce(
    (acc, r) => ({ d: acc.d + Number(r.debit), c: acc.c + Number(r.credit) }),
    { d: 0, c: 0 },
  );
  assert.equal(totals.d, totals.c, 'adjusted journal must balance');
  await db.close();
});

test('generic reversal is blocked for journals owned by a treasury document (ACC-H05)', async () => {
  const db = await openDb();
  const journalId = await createJournal(db, BRANCH_A);
  await asUser(db, USER_A);
  await db.exec(`select public.post_journal('${journalId}')`);
  await asSuperuser(db);
  const CASH_BOX = randomUUID();
  await db.exec(`
    insert into public.cash_boxes(id,branch_id,account_code,name_ar,name_en,currency_code,gl_account_id)
    values ('${CASH_BOX}','${BRANCH_A}','ACC-H05-CASH','خزينة اختبار','Test Cash','EGP','${CASH_ID}');
    insert into public.cash_documents(organization_id,branch_id,document_type,document_number,document_date,payment_method,cash_box_id,currency_code,amount,status,journal_id)
    values ('${ORG_ID}','${BRANCH_A}','receipt','RCP-H05-1','2026-12-09','cash','${CASH_BOX}','EGP',100,'posted','${journalId}');
  `);
  await asUser(db, USER_A);
  await expectReject(
    () => db.exec(`select public.reverse_journal('${journalId}','2026-12-10','trying to reverse a treasury journal')`),
    'system journal reversal must be rejected',
    '23514',
  );
  await db.close();
});

test('production receipt and plan edit are guarded by the sold/consumed quantity', async () => {
  const db = await openDb();
  const FG = randomUUID(); const ORDER = randomUUID();
  const WH_FG = randomUUID();
  const ACCT = Object.fromEntries(['1310', '1320', '7300'].map(c => [c, randomUUID()]));
  await asSuperuser(db);
  await db.exec(`
    update public.financial_periods set end_date = '2027-12-31' where organization_id = '${ORG_ID}';
    insert into public.units_of_measure(code,name_ar,name_en) values ('piece','قطعة','Piece') on conflict (code) do nothing;
    insert into public.product_types(organization_id,code,name_ar,name_en,is_system)
    values ('${ORG_ID}','finished_good','منتج تام','Finished Good',true) on conflict (organization_id,code) do nothing;
    insert into public.permissions(code,description_ar,description_en)
    values ('production.manage','إدارة الإنتاج','Manage production'),('inventory.move','حركة المخزون','Move inventory'),('accounting.journal.post','ترحيل القيود','Post journals') on conflict (code) do nothing;
    insert into public.role_permissions(role_id,permission_id)
    select r.id,p.id from public.roles r cross join public.permissions p
    where r.code='dbtest_accountant' and p.code in ('production.manage','inventory.move','accounting.journal.post') on conflict do nothing;
    insert into public.chart_of_accounts(id,organization_id,account_code,name_ar,name_en,account_type,normal_balance)
    values ('${ACCT['1310']}','${ORG_ID}','1310','تحت التشغيل','WIP','asset','debit'),
           ('${ACCT['1320']}','${ORG_ID}','1320','مخزون إنتاج تام','FG','asset','debit'),
           ('${ACCT['7300']}','${ORG_ID}','7300','هالك تصنيع','Scrap','cost_of_sales','debit');
    insert into public.products(id,organization_id,sku,name_ar,product_kind,base_unit)
    values ('${FG}','${ORG_ID}','FG-EDIT','منتج','finished_good','piece');
    insert into public.warehouses(id,branch_id,code,name_ar,name_en,warehouse_type)
    values ('${WH_FG}','${BRANCH_A}','WH-EDIT','مخزن تام','Finished','finished_goods');
    insert into public.production_orders(id,organization_id,branch_id,order_number,product_id,planned_quantity,status)
    values ('${ORDER}','${ORG_ID}','${BRANCH_A}','PO-EDIT-1','${FG}',10,'ready_to_receive');
  `);
  await asUser(db, USER_A);
  const receipt = await db.query(`select private.receive_production_output_impl('${ORDER}','${WH_FG}',10,8,2,'2026-12-10','test receipt') as id`);
  const receiptId = receipt.rows[0].id;
  await asSuperuser(db);
  // Sell 6 of the 8 accepted units: consumed (sold) = 6, on-hand layer = 2.
  await db.exec(`
    insert into public.stock_movements(organization_id,branch_id,warehouse_id,product_id,movement_date,movement_type,quantity_in,quantity_out,unit_cost,created_by,entered_quantity,unit_code,conversion_to_base)
    values ('${ORG_ID}','${BRANCH_A}','${WH_FG}','${FG}','2026-12-11T00:00:00Z','sales_delivery',0,6,0,'${USER_A}',6,'piece',1);
  `);
  await asUser(db, USER_A);
  await expectReject(
    () => db.exec(`select public.edit_production_receipt('${receiptId}',7,5,2,'خفض المقبول بعد البيع')`),
    'accepted below the sold quantity must be rejected with the Arabic guard',
    'P0001',
  );
  await expectReject(
    () => db.exec(`select public.edit_production_order_plan('${ORDER}',5,'خفض المخطط بعد الاستلام')`),
    'plan below the received quantity must be rejected',
    'P0001',
  );
  // Accepted 8 -> 7 stays above the sold 6: movement and layer shrink by 1.
  await db.exec(`select public.edit_production_receipt('${receiptId}',9,7,2,'تصحيح كمية الدفعة')`);
  await asSuperuser(db);
  const r = await db.query(`select received_quantity,accepted_quantity,rejected_quantity from public.production_receipts where id='${receiptId}'`);
  assert.equal(Number(r.rows[0].accepted_quantity), 7);
  assert.equal(Number(r.rows[0].received_quantity), 9);
  const m = await db.query(`
    select quantity_in from public.stock_movements where production_receipt_id='${receiptId}'`);
  assert.equal(Number(m.rows[0].quantity_in), 7, 'receipt movement must shrink by the accepted delta');
  const layer = await db.query(`
    select quantity_remaining from public.stock_cost_layers
    where source_movement_id in (select id from public.stock_movements where production_receipt_id='${receiptId}')`);
  assert.equal(Number(layer.rows[0].quantity_remaining), 1, 'layer remaining = on-hand 2 - delta 1');
  const ord = await db.query(`select status,produced_quantity from public.production_orders where id='${ORDER}'`);
  assert.equal(ord.rows[0].status, 'ready_to_receive');
  assert.equal(Number(ord.rows[0].produced_quantity), 7);
  // Plan 10 -> 9 now equals the received total: order completes.
  await asUser(db, USER_A);
  await db.exec(`select public.edit_production_order_plan('${ORDER}',9,'مطابقة المخطط للمستلم')`);
  await asSuperuser(db);
  const ord2 = await db.query(`select planned_quantity,status from public.production_orders where id='${ORDER}'`);
  assert.equal(Number(ord2.rows[0].planned_quantity), 9);
  assert.equal(ord2.rows[0].status, 'completed');
  await db.close();
});

test('period auto-renewal never extends into the next period (ACC-H03)', async () => {
  const db = await openDb();
  await asSuperuser(db);
  await db.exec(`
    insert into public.financial_periods(organization_id,period_code,start_date,end_date,status)
    values ('${ORG_ID}','H03-P1','2026-01-01','2026-01-31','open'),
           ('${ORG_ID}','H03-P2','2026-02-01','2026-02-28','open');
    select private.renew_open_financial_periods();
  `);
  const { rows } = await db.query(`
    select period_code, end_date::text as end_date from public.financial_periods
    where period_code in ('H03-P1','H03-P2') order by period_code
  `);
  assert.equal(rows[0].end_date.slice(0, 10), '2026-01-31', 'first period must not swallow the second');
  assert.ok(rows[1].end_date.slice(0, 10) < '2026-12-01', 'second period capped before the December period');
  await db.close();
});

test('rework waste and consumed materials discharge WIP (ACC-H08)', async () => {
  const db = await openDb();
  const RAW = randomUUID();
  const FG = randomUUID();
  const ORDER = randomUUID();
  const INSP = randomUUID();
  const DISP = randomUUID();
  const REWORK = randomUUID();
  const WH_RAW = randomUUID();
  const WH_FG = randomUUID();
  const ACCT = Object.fromEntries(
    ['1300', '1310', '1320', '7300'].map(code => [code, randomUUID()]),
  );
  await asSuperuser(db);
  await db.exec(`
    update public.financial_periods set end_date = '2027-12-31' where organization_id = '${ORG_ID}';
    insert into public.units_of_measure(code,name_ar,name_en) values ('piece','قطعة','Piece') on conflict (code) do nothing;
    insert into public.product_types(organization_id,code,name_ar,name_en,is_system)
    values ('${ORG_ID}','raw_material','خامة','Raw Material',true),('${ORG_ID}','finished_good','منتج تام','Finished Good',true)
    on conflict (organization_id,code) do nothing;
    insert into public.permissions(code,description_ar,description_en)
    values ('quality.rework.manage','إدارة إعادة التشغيل','Manage rework'),
           ('production.manage','إدارة الإنتاج','Manage production'),
           ('inventory.move','حركة المخزون','Move inventory'),
           ('accounting.journal.post','ترحيل القيود','Post journals')
    on conflict (code) do nothing;
    insert into public.role_permissions(role_id,permission_id)
    select r.id,p.id from public.roles r cross join public.permissions p
    where r.code='dbtest_accountant'
      and p.code in ('quality.rework.manage','production.manage','inventory.move','accounting.journal.post')
    on conflict do nothing;
    insert into public.chart_of_accounts(id,organization_id,account_code,name_ar,name_en,account_type,normal_balance)
    values ('${ACCT['1300']}','${ORG_ID}','1300','مخزون خامات','Raw Inventory','asset','debit'),
           ('${ACCT['1310']}','${ORG_ID}','1310','تحت التشغيل','WIP','asset','debit'),
           ('${ACCT['1320']}','${ORG_ID}','1320','مخزون إنتاج تام','Finished Goods','asset','debit'),
           ('${ACCT['7300']}','${ORG_ID}','7300','هالك تصنيع','Manufacturing Scrap','expense','debit');
    insert into public.products(id,organization_id,sku,name_ar,product_kind,base_unit)
    values ('${RAW}','${ORG_ID}','RM-H08','خامة','raw_material','piece'),
           ('${FG}','${ORG_ID}','FG-H08','منتج','finished_good','piece');
    insert into public.warehouses(id,branch_id,code,name_ar,name_en,warehouse_type)
    values ('${WH_RAW}','${BRANCH_A}','WH-H08R','مخزن خامات','Raw','raw_materials'),
           ('${WH_FG}','${BRANCH_A}','WH-H08F','مخزن تام','Finished','finished_goods');
    insert into public.production_orders(id,organization_id,branch_id,order_number,product_id,planned_quantity,status)
    values ('${ORDER}','${ORG_ID}','${BRANCH_A}','PO-H08-1','${FG}',10,'ready_to_receive');
    insert into public.quality_inspections(id,organization_id,branch_id,source_type,source_id,inspection_number,presented_quantity,status,inspector_id,created_by)
    values ('${INSP}','${ORG_ID}','${BRANCH_A}','production_order','${ORDER}','INSP-H08-1',10,'finalized','${USER_A}','${USER_A}');
    insert into public.quality_dispositions(id,inspection_id,decision,quantity,created_by)
    values ('${DISP}','${INSP}','rework',2,'${USER_A}');
    insert into public.production_rework_orders(id,organization_id,branch_id,source_type,source_id,source_inspection_id,source_disposition_id,rework_number,rework_quantity,created_by)
    values ('${REWORK}','${ORG_ID}','${BRANCH_A}','production_order','${ORDER}','${INSP}','${DISP}','RW-H08-1',2,'${USER_A}');
    insert into public.stock_movements(organization_id,branch_id,warehouse_id,product_id,movement_date,movement_type,quantity_in,quantity_out,unit_cost,created_by,entered_quantity,unit_code,conversion_to_base)
    values ('${ORG_ID}','${BRANCH_A}','${WH_RAW}','${RAW}','2026-12-05T00:00:00Z','purchase_invoice',10,0,50,'${USER_A}',10,'piece',1);
  `);
  await asUser(db, USER_A);
  await db.exec(`
    select public.record_quality_rework_materials('${REWORK}',
      '[{"reference_code":"H08-ISS","movement_type":"issued","product_id":"${RAW}","quantity":3,"warehouse_id":"${WH_RAW}"}]'::jsonb);
    select public.record_quality_rework_materials('${REWORK}',
      '[{"reference_code":"H08-WST","movement_type":"waste","product_id":"${RAW}","quantity":1}]'::jsonb);
    select public.record_quality_rework_materials('${REWORK}',
      '[{"reference_code":"H08-CON","movement_type":"consumed","product_id":"${RAW}","quantity":2}]'::jsonb);
  `);
  await db.exec(`
    select private.receive_production_output_impl('${ORDER}','${WH_FG}',10,8,2,'2026-12-10','test receipt')
  `);
  await asSuperuser(db);
  const sum = async code => {
    const { rows } = await db.query(
      `select coalesce(sum(debit-credit),0) as net from public.journal_lines where account_code='${code}'`,
    );
    return Number(rows[0].net);
  };
  assert.equal(await sum('1320'), 80, 'consumed rework cost reaches finished goods');
  assert.equal(await sum('7300'), 70, 'waste 50 + rejected-share 20 must hit scrap');
  assert.equal(await sum('1310'), 0, 'WIP must be fully discharged');
  await db.close();
});

test('editing a tax-bearing posted sales invoice is refused (ACC-H01c)', async () => {
  const db = await openDb();
  const PARTY = randomUUID();
  const PRODUCT = randomUUID();
  const LINE = randomUUID();
  const INVOICE = randomUUID();
  const JOURNAL = randomUUID();
  const ACCT = Object.fromEntries(
    ['1200', '4100', '2200', '5100', '1320'].map(code => [code, randomUUID()]),
  );
  await asSuperuser(db);
  await db.exec(`
    update public.financial_periods set end_date = '2027-12-31' where organization_id = '${ORG_ID}';
    insert into public.units_of_measure(code,name_ar,name_en)
    values ('piece','قطعة','Piece') on conflict (code) do nothing;
    insert into public.product_types(organization_id,code,name_ar,name_en,is_system)
    values ('${ORG_ID}','finished_good','منتج تام','Finished Good',true)
    on conflict (organization_id,code) do nothing;
    insert into public.parties(id,organization_id,party_code,name_ar,name_en,party_kind,credit_limit)
    values ('${PARTY}','${ORG_ID}','CUST-H01C','عميل اختبار','Test Customer','customer',0);
    insert into public.products(id,organization_id,sku,name_ar,product_kind,base_unit)
    values ('${PRODUCT}','${ORG_ID}','FG-H01C','منتج اختبار','finished_good','piece');
    insert into public.chart_of_accounts(id,organization_id,account_code,name_ar,name_en,account_type,normal_balance)
    values ('${ACCT['1200']}','${ORG_ID}','1200','عملاء','AR','asset','debit'),
           ('${ACCT['4100']}','${ORG_ID}','4100','مبيعات','Sales','revenue','credit'),
           ('${ACCT['2200']}','${ORG_ID}','2200','ضريبة مبيعات','VAT','liability','credit'),
           ('${ACCT['5100']}','${ORG_ID}','5100','تكلفة بضاعة مباعة','COGS','cost_of_sales','debit'),
           ('${ACCT['1320']}','${ORG_ID}','1320','مخزون إنتاج تام','Finished Goods','asset','debit');
    insert into public.documents(id,organization_id,branch_id,document_type,document_number,document_date,party_id,currency_code,exchange_rate,status,header_discount_amount,tax_amount)
    values ('${INVOICE}','${ORG_ID}','${BRANCH_A}','sales_invoice','SI-H01C-1','2026-12-05','${PARTY}','EGP',1,'posted',0,140);
    insert into public.document_lines(id,document_id,product_id,quantity,unit_price,discount_amount,line_total)
    values ('${LINE}','${INVOICE}','${PRODUCT}',10,100,0,1000);
    insert into public.journals(id,organization_id,branch_id,journal_number,journal_date,description,status)
    values ('${JOURNAL}','${ORG_ID}','${BRANCH_A}','SI-JV-SI-H01C-1','2026-12-05','Sales invoice SI-H01C-1','posted');
    insert into public.journal_lines(journal_id,account_code,account_id,party_id,debit,credit,currency_code,exchange_rate,description)
    values ('${JOURNAL}','1200','${ACCT['1200']}','${PARTY}',1140,0,'EGP',1,'Accounts receivable'),
           ('${JOURNAL}','4100','${ACCT['4100']}',null,0,1000,'EGP',1,'Sales revenue'),
           ('${JOURNAL}','2200','${ACCT['2200']}',null,0,140,'EGP',1,'Output VAT payable'),
           ('${JOURNAL}','5100','${ACCT['5100']}',null,400,0,'EGP',1,'Cost of goods sold'),
           ('${JOURNAL}','1320','${ACCT['1320']}',null,0,400,'EGP',1,'Inventory issued');
    insert into public.sales_invoices(document_id,journal_id,posted_at)
    values ('${INVOICE}','${JOURNAL}',now());
    insert into public.permissions(code,description_ar,description_en)
    values ('sales.post','ترحيل المبيعات','Post sales') on conflict (code) do nothing;
    insert into public.role_permissions(role_id,permission_id)
    select r.id, p.id from public.roles r cross join public.permissions p
    where r.code = 'dbtest_accountant' and p.code = 'sales.post'
    on conflict do nothing;
  `);
  await asUser(db, USER_A);
  await expectReject(
    () => db.exec(`
      select public.edit_posted_sales_invoice(
        '${INVOICE}',
        '[{"id":"${LINE}","unit_price":120,"discount_amount":0}]'::jsonb,
        'price correction'
      )
    `),
    'tax-bearing sales invoice edit must be refused',
    '23514',
  );
  await db.close();
});
