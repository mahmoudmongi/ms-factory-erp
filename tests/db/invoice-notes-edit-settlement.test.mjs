import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { asSuperuser, asUser, createTestDb } from './harness.mjs';

// Owner report 2026-12-28 (مثال مكتب Hero — sales invoice SA-0002 on Production):
// editing only the notes of a posted invoice marked it settled. The invoice
// journal was posted without party_id on the AR line; the edit reversal carried
// the party, so invoice_manual_settlement_pools() counted the reversal credit
// as a customer payment and FIFO-settled the invoice. party_balances() also
// lost the receivable. After the fix the original journal line is attributed
// and the reversal nets to zero.

const ORG_ID = randomUUID();
const BRANCH_ID = randomUUID();
const USER_ID = randomUUID();
const PARTY = randomUUID();
const PRODUCT = randomUUID();
const LINE = randomUUID();
const INVOICE = randomUUID();
const JOURNAL = randomUUID();
const ACCT = Object.fromEntries(
  ['1200', '4100', '5100', '1320'].map(code => [code, randomUUID()]),
);

async function seed(db) {
  await asSuperuser(db);
  await db.exec(`
    insert into public.organizations(id,code,name_ar,name_en,base_currency)
    values ('${ORG_ID}','NOTESET','اختبار ملاحظات الفاتورة','Invoice Notes Test','EGP');
    insert into public.branches(id,organization_id,code,name_ar,name_en)
    values ('${BRANCH_ID}','${ORG_ID}','A','فرع أ','Branch A');
    insert into auth.users(id,email) values ('${USER_ID}','noteset@dbtest.local');
    insert into public.profiles(id,display_name,preferred_language)
    values ('${USER_ID}','Notes Tester','ar') on conflict (id) do nothing;
    insert into public.permissions(code,description_ar,description_en)
    values ('sales.post','ترحيل المبيعات','Post sales'),
           ('accounting.journal.create','إنشاء قيود','Create journals'),
           ('accounting.journal.post','ترحيل قيود','Post journals') on conflict (code) do nothing;
    insert into public.roles(code,name_ar,name_en)
    values ('dbtest_noteset','محاسب اختبار الملاحظات','Notes Tester') on conflict (code) do nothing;
    insert into public.role_permissions(role_id,permission_id)
    select r.id, p.id from public.roles r cross join public.permissions p
    where r.code='dbtest_noteset' on conflict do nothing;
    insert into public.user_roles(user_id,role_id)
    select u.id, r.id from (values ('${USER_ID}'::uuid)) u(id)
    cross join public.roles r where r.code='dbtest_noteset';
    insert into public.user_branch_access(user_id,branch_id) values ('${USER_ID}','${BRANCH_ID}');
    insert into public.units_of_measure(code,name_ar,name_en)
    values ('piece','قطعة','Piece') on conflict (code) do nothing;
    insert into public.product_types(organization_id,code,name_ar,name_en,is_system)
    values ('${ORG_ID}','finished_good','منتج تام','Finished Good',true)
    on conflict (organization_id,code) do nothing;
    insert into public.parties(id,organization_id,party_code,name_ar,name_en,party_kind,credit_limit)
    values ('${PARTY}','${ORG_ID}','HM-001','مكتب Hero','Hero Office','customer',0);
    insert into public.products(id,organization_id,sku,name_ar,product_kind,base_unit)
    values ('${PRODUCT}','${ORG_ID}','FG-NOTESET','منتج اختبار','finished_good','piece');
    insert into public.chart_of_accounts(id,organization_id,account_code,name_ar,name_en,account_type,normal_balance)
    values ('${ACCT['1200']}','${ORG_ID}','1200','عملاء','AR','asset','debit'),
           ('${ACCT['4100']}','${ORG_ID}','4100','مبيعات','Sales','revenue','credit'),
           ('${ACCT['5100']}','${ORG_ID}','5100','تكلفة بضاعة مباعة','COGS','cost_of_sales','debit'),
           ('${ACCT['1320']}','${ORG_ID}','1320','مخزون إنتاج تام','Finished Goods','asset','debit');
    insert into public.financial_periods(organization_id,period_code,start_date,end_date,status)
    values ('${ORG_ID}','2026-2027','2026-01-01','2027-12-31','open');
    insert into public.documents(id,organization_id,branch_id,document_type,document_number,document_date,party_id,currency_code,exchange_rate,status,header_discount_amount,notes)
    values ('${INVOICE}','${ORG_ID}','${BRANCH_ID}','sales_invoice','SA-0002','2026-12-26','${PARTY}','EGP',1,'posted',0,'3 أطقم');
    insert into public.document_lines(id,document_id,product_id,quantity,unit_price,discount_amount,line_total)
    values ('${LINE}','${INVOICE}','${PRODUCT}',10,100,0,1000);
    -- Legacy shape: a journal written before the attribution guard existed. The guard
    -- now rejects this, so the fixture switches it off for the seed only.
    alter table public.journal_lines disable trigger journal_lines_assert_integrity;
    alter table public.sales_invoices disable trigger sales_invoices_assert_link;
    alter table public.journals disable trigger journals_assert_integrity;
    insert into public.journals(id,organization_id,branch_id,journal_number,journal_date,description,status)
    values ('${JOURNAL}','${ORG_ID}','${BRANCH_ID}','SI-JV-SA-0002','2026-12-26','Sales invoice SA-0002','posted');
    insert into public.journal_lines(journal_id,account_code,account_id,party_id,debit,credit,currency_code,exchange_rate,description)
    values ('${JOURNAL}','1200','${ACCT['1200']}',null,1000,0,'EGP',1,'Accounts receivable'),
           ('${JOURNAL}','4100','${ACCT['4100']}',null,0,1000,'EGP',1,'Sales revenue'),
           ('${JOURNAL}','5100','${ACCT['5100']}',null,400,0,'EGP',1,'Cost of goods sold'),
           ('${JOURNAL}','1320','${ACCT['1320']}',null,0,400,'EGP',1,'Inventory issued');
    insert into public.sales_invoices(document_id,journal_id,posted_at)
    values ('${INVOICE}','${JOURNAL}',now());
    alter table public.journal_lines enable trigger journal_lines_assert_integrity;
    alter table public.sales_invoices enable trigger sales_invoices_assert_link;
    alter table public.journals enable trigger journals_assert_integrity;
  `);
}

test('editing only the notes of a posted invoice keeps it unpaid and keeps the customer balance', async () => {
  const db = await createTestDb();
  await seed(db);
  await asUser(db, USER_ID);
  const before = await db.query(
    `select payment_status, paid_amount, outstanding_amount
     from public.invoice_settlement_status where invoice_document_id = '${INVOICE}'`);
  assert.equal(before.rows[0].payment_status, 'unpaid');
  assert.equal(Number(before.rows[0].outstanding_amount), 1000);

  await db.exec(`
    select public.edit_posted_sales_invoice(
      p_invoice_id => '${INVOICE}',
      p_lines => '[{"id":"${LINE}","unit_price":100,"discount_amount":0}]'::jsonb,
      p_reason => 'كتابة الملاحظات',
      p_notes => 'ملاحظة جديدة'
    )
  `);

  const after = await db.query(
    `select payment_status, paid_amount, outstanding_amount
     from public.invoice_settlement_status where invoice_document_id = '${INVOICE}'`);
  assert.equal(after.rows[0].payment_status, 'unpaid', 'the invoice must stay unpaid');
  assert.equal(Number(after.rows[0].paid_amount), 0, 'no payment may be invented by the edit');
  assert.equal(Number(after.rows[0].outstanding_amount), 1000);

  const bal = await db.query(
    `select coalesce(balance,0) as balance from public.party_balances('${ORG_ID}','2026-12-31')
     where party_id = '${PARTY}'`);
  assert.equal(Number(bal.rows[0]?.balance ?? 0), 1000, 'the customer still owes the invoice');

  await asSuperuser(db);
  const pools = await db.query(
    `select pool_base from private.invoice_manual_settlement_pools() where party_id = '${PARTY}'`);
  assert.equal(Number(pools.rows[0]?.pool_base ?? 0), 0, 'original and reversal must cancel in the pool');
  const notes = await db.query(`select notes from public.documents where id = '${INVOICE}'`);
  assert.equal(notes.rows[0].notes, 'ملاحظة جديدة', 'the notes edit itself must be saved');
  const original = await db.query(
    `select party_id from public.journal_lines where journal_id = '${JOURNAL}' and account_code = '1200'`);
  assert.equal(original.rows[0].party_id, PARTY, 'legacy AR line gains the invoice party');
  await db.close();
});

test('a notes-only edit through the details path posts no journal at all', async () => {
  const db = await createTestDb();
  await seed(db);
  await asSuperuser(db);
  const before = await db.query(`select count(*)::int as n from public.journals`);

  await asUser(db, USER_ID);
  await db.exec(`
    select public.edit_posted_sales_invoice_details(
      p_invoice_id => '${INVOICE}',
      p_due_date => '2027-01-25',
      p_notes => 'ملاحظة عبر المسار الخفيف',
      p_reason => 'تصحيح ملاحظة'
    )
  `);

  const settle = await db.query(
    `select payment_status, outstanding_amount from public.invoice_settlement_status where invoice_document_id = '${INVOICE}'`);
  const audit = await db.query(
    `select action from public.audit_log where entity_id = '${INVOICE}' and action = 'sales_invoice.details_edited_in_place'`);
  assert.equal(settle.rows[0].payment_status, 'unpaid');
  assert.equal(Number(settle.rows[0].outstanding_amount), 1000);
  assert.equal(audit.rows.length, 1, 'the in-place edit must be audited');

  await asSuperuser(db);
  const after = await db.query(`select count(*)::int as n from public.journals`);
  assert.equal(after.rows[0].n, before.rows[0].n, 'no reversal and no replacement journal may be created');

  const doc = await db.query(`select notes, due_date from public.documents where id = '${INVOICE}'`);
  assert.equal(doc.rows[0].notes, 'ملاحظة عبر المسار الخفيف');
  assert.equal(new Date(doc.rows[0].due_date).toISOString().slice(0, 10), '2027-01-25');

  await db.close();
});
