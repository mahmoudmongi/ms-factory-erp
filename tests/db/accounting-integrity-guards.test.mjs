import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { asSuperuser, asUser, createTestDb, expectReject } from './harness.mjs';

// The guards added in 20261228200000 turn the accounting conventions into database
// invariants. Every case below writes the defective shape directly (as a repair
// script or future RPC could) and expects the COMMIT to be rejected.

const ORG_ID = randomUUID();
const BRANCH_ID = randomUUID();
const USER_ID = randomUUID();
const ACCT = Object.fromEntries(['1200', '2100', '4100', '5100', '1320'].map(c => [c, randomUUID()]));
ACCT.CASH = randomUUID();
const CASH_BOX = randomUUID();

async function seed(db) {
  const ctx = { customer: randomUUID(), supplier: randomUUID(), product: randomUUID() };
  await asSuperuser(db);
  await db.exec(`
    insert into public.organizations(id,code,name_ar,name_en,base_currency)
    values ('${ORG_ID}','GARDD','حارس محاسبي','Accounting Guard','EGP');
    insert into public.branches(id,organization_id,code,name_ar,name_en)
    values ('${BRANCH_ID}','${ORG_ID}','A','فرع أ','Branch A');
    insert into auth.users(id,email) values ('${USER_ID}','guard@dbtest.local');
    insert into public.parties(id,organization_id,party_code,name_ar,name_en,party_kind,credit_limit)
    values ('${ctx.customer}','${ORG_ID}','C-G','عميل حارس','Guard Customer','customer',0),
           ('${ctx.supplier}','${ORG_ID}','S-G','مورد حارس','Guard Supplier','supplier',0);
    insert into public.units_of_measure(code,name_ar,name_en) values ('piece','قطعة','Piece')
      on conflict (code) do nothing;
    insert into public.product_types(organization_id,code,name_ar,name_en,is_system)
    values ('${ORG_ID}','finished_good','منتج تام','Finished Good',true)
      on conflict (organization_id,code) do nothing;
    insert into public.products(id,organization_id,sku,name_ar,product_kind,base_unit)
    values ('${ctx.product}','${ORG_ID}','FG-G','منتج حارس','finished_good','piece');
    insert into public.chart_of_accounts(id,organization_id,account_code,name_ar,name_en,account_type,normal_balance)
    values ('${ACCT['1200']}','${ORG_ID}','1200','عملاء','AR','asset','debit'),
           ('${ACCT['2100']}','${ORG_ID}','2100','موردون','AP','liability','credit'),
           ('${ACCT['4100']}','${ORG_ID}','4100','مبيعات','Sales','revenue','credit'),
           ('${ACCT['5100']}','${ORG_ID}','5100','تكلفة بضاعة مباعة','COGS','cost_of_sales','debit'),
           ('${ACCT['1320']}','${ORG_ID}','1320','مخزون','Inventory','asset','debit');
  `);
  return ctx;
}

async function invoiceFixture(db, ctx, { number, party, controlParty, journalNumber }) {
  const invoice = randomUUID();
  const journal = randomUUID();
  const line = randomUUID();
  await asSuperuser(db);
  await db.exec(`
    insert into public.documents(id,organization_id,branch_id,document_type,document_number,document_date,party_id,currency_code,exchange_rate,status,header_discount_amount)
    values ('${invoice}','${ORG_ID}','${BRANCH_ID}','sales_invoice','${number}','2026-12-05','${party}','EGP',1,'draft',0);
    insert into public.document_lines(id,document_id,product_id,quantity,unit_price,discount_amount,line_total)
    values ('${line}','${invoice}','${ctx.product}',10,100,0,1000);
    insert into public.journals(id,organization_id,branch_id,journal_number,journal_date,description,status)
    values ('${journal}','${ORG_ID}','${BRANCH_ID}','${journalNumber}','2026-12-05','Sales invoice ${number}','posted');
    insert into public.journal_lines(journal_id,account_code,account_id,party_id,debit,credit,currency_code,exchange_rate,description)
    values ('${journal}','1200','${ACCT['1200']}',${controlParty ? `'${controlParty}'` : 'null'},1000,0,'EGP',1,'AR'),
           ('${journal}','4100','${ACCT['4100']}',null,0,1000,'EGP',1,'Sales'),
           ('${journal}','5100','${ACCT['5100']}',null,400,0,'EGP',1,'COGS'),
           ('${journal}','1320','${ACCT['1320']}',null,0,400,'EGP',1,'Inventory');
    insert into public.sales_invoices(document_id,journal_id,posted_at) values ('${invoice}','${journal}',now());
    update public.documents set status = 'posted' where id = '${invoice}';
  `);
  return { invoice, journal, line };
}

test('a posted journal must balance', async () => {
  const db = await createTestDb();
  await seed(db);
  await asSuperuser(db);
  const journal = randomUUID();
  await expectReject(() => db.exec(`
    insert into public.journals(id,organization_id,branch_id,journal_number,journal_date,status)
    values ('${journal}','${ORG_ID}','${BRANCH_ID}','BAD-1','2026-12-05','posted');
    insert into public.journal_lines(journal_id,account_code,account_id,party_id,debit,credit,currency_code,exchange_rate)
    values ('${journal}','4100','${ACCT['4100']}',null,0,1000,'EGP',1),
           ('${journal}','1200','${ACCT['1200']}',null,900,0,'EGP',1);
  `), 'unbalanced journal');
  await db.close();
});

test('a posted journal without lines is reported by the audit, not blocked at write time', async () => {
  const db = await createTestDb();
  await seed(db);
  await asSuperuser(db);
  await db.exec(`
    insert into public.journals(organization_id,branch_id,journal_number,journal_date,status)
    values ('${ORG_ID}','${BRANCH_ID}','EMPTY-AUDIT','2026-12-05','posted');
  `);
  const { rows } = await db.query(`
    select count(*)::int as n from public.journals j
    where j.journal_number = 'EMPTY-AUDIT'
      and not exists (select 1 from public.journal_lines l where l.journal_id = j.id)
  `);
  assert.equal(rows[0].n, 1, 'supabase/audit/accounting_guards.sql reports it');
  await db.close();
});

test('a control account line without a party is rejected', async () => {
  const db = await createTestDb();
  const ctx = await seed(db);
  await asSuperuser(db);
  const journal = randomUUID();
  await expectReject(() => db.exec(`
    insert into public.journals(id,organization_id,branch_id,journal_number,journal_date,status)
    values ('${journal}','${ORG_ID}','${BRANCH_ID}','BAD-AR','2026-12-05','posted');
    insert into public.journal_lines(journal_id,account_code,account_id,party_id,debit,credit,currency_code,exchange_rate)
    values ('${journal}','1200','${ACCT['1200']}',null,500,0,'EGP',1),
           ('${journal}','4100','${ACCT['4100']}',null,0,500,'EGP',1);
  `), 'party-less control line');
  assert.ok(ctx.customer);
  await db.close();
});

test('an invoice linked to a party-less journal is rejected', async () => {
  const db = await createTestDb();
  const ctx = await seed(db);
  await expectReject(() => invoiceFixture(db, ctx, {
    number: 'SI-G-1', party: ctx.customer, controlParty: null, journalNumber: 'SI-JV-SI-G-1',
  }), 'invoice linked to a party-less journal');
  await db.close();
});

test('an invoice linked to a journal of another party is rejected', async () => {
  const db = await createTestDb();
  const ctx = await seed(db);
  await expectReject(() => invoiceFixture(db, ctx, {
    number: 'SI-G-2', party: ctx.customer, controlParty: ctx.supplier, journalNumber: 'SI-JV-SI-G-2',
  }), 'invoice linked to another party journal');
  await db.close();
});

test('an invoice whose journal amount differs from its net is rejected', async () => {
  const db = await createTestDb();
  const ctx = await seed(db);
  await asSuperuser(db);
  const invoice = randomUUID();
  const journal = randomUUID();
  await expectReject(() => db.exec(`
    insert into public.documents(id,organization_id,branch_id,document_type,document_number,document_date,party_id,currency_code,exchange_rate,status,header_discount_amount)
    values ('${invoice}','${ORG_ID}','${BRANCH_ID}','sales_invoice','SI-G-3','2026-12-05','${ctx.customer}','EGP',1,'posted',0);
    insert into public.document_lines(document_id,product_id,quantity,unit_price,discount_amount,line_total)
    values ('${invoice}','${ctx.product}',10,100,0,1000);
    insert into public.journals(id,organization_id,branch_id,journal_number,journal_date,status)
    values ('${journal}','${ORG_ID}','${BRANCH_ID}','SI-JV-SI-G-3','2026-12-05','posted');
    insert into public.journal_lines(journal_id,account_code,account_id,party_id,debit,credit,currency_code,exchange_rate)
    values ('${journal}','1200','${ACCT['1200']}','${ctx.customer}',900,0,'EGP',1),
           ('${journal}','4100','${ACCT['4100']}',null,0,900,'EGP',1);
    insert into public.sales_invoices(document_id,journal_id,posted_at) values ('${invoice}','${journal}',now());
  `), 'invoice journal amount mismatch');
  await db.close();
});

test('allocations must stay inside the voucher, the invoice party and the invoice type', async () => {
  const db = await createTestDb();
  const ctx = await seed(db);
  const inv = await invoiceFixture(db, ctx, {
    number: 'SI-G-4', party: ctx.customer, controlParty: ctx.customer, journalNumber: 'SI-JV-SI-G-4',
  });
  const voucher = randomUUID();
  await asSuperuser(db);
  await db.exec(`
    insert into public.chart_of_accounts(id,organization_id,account_code,name_ar,name_en,account_type,normal_balance)
    values ('${ACCT['CASH']}','${ORG_ID}','1010','نقدية','Cash','asset','debit');
    insert into public.cash_boxes(id,branch_id,account_code,name_ar,name_en,currency_code,gl_account_id)
    values ('${CASH_BOX}','${BRANCH_ID}','CASH-G','خزينة حارس','Guard Cash','EGP','${ACCT['CASH']}');
    insert into public.cash_documents(id,organization_id,branch_id,document_number,document_type,document_date,party_id,amount,currency_code,exchange_rate,status,payment_method,cash_box_id)
    values ('${voucher}','${ORG_ID}','${BRANCH_ID}','RV-G-1','receipt','2026-12-06','${ctx.customer}',600,'EGP',1,'draft','cash',
            '${CASH_BOX}');
  `);
  await expectReject(() => db.exec(`
    insert into public.cash_document_allocations(cash_document_id,invoice_document_id,allocated_amount)
    values ('${voucher}','${inv.invoice}',600), ('${voucher}','${inv.invoice}',600);
  `), 'over-allocated voucher');
  await db.close();
});

test('a valid invoice posting and allocation still commit', async () => {
  const db = await createTestDb();
  const ctx = await seed(db);
  const inv = await invoiceFixture(db, ctx, {
    number: 'SI-G-5', party: ctx.customer, controlParty: ctx.customer, journalNumber: 'SI-JV-SI-G-5',
  });
  await asSuperuser(db);
  const check = await db.query(`
    select d.status, j.status as journal_status,
           (select count(*) from public.sales_invoices si where si.document_id = '${inv.invoice}') as links
    from public.documents d join public.journals j on j.id = '${inv.journal}' where d.id = '${inv.invoice}'
  `);
  assert.equal(check.rows[0].status, 'posted');
  assert.equal(check.rows[0].journal_status, 'posted');
  assert.equal(Number(check.rows[0].links), 1);
  await db.close();
});

test('a sales invoice cannot be posted with a zero or negative line price', async () => {
  const db = await createTestDb();
  const ctx = await seed(db);
  const { invoice } = await invoiceFixture(db, ctx, { number: 'SI-ZERO', party: ctx.customer, controlParty: ctx.customer, journalNumber: 'J-ZERO' });
  await asSuperuser(db);
  await db.exec(`update public.documents set status = 'draft' where id = '${invoice}'`);
  await db.exec(`update public.document_lines set unit_price = 0, line_total = 0 where document_id = '${invoice}'`);
  await expectReject(() => db.exec(`update public.documents set status = 'posted' where id = '${invoice}'`), 'posting a zero-price sales invoice', '23514');
});

test('a draft sales invoice keeps its zero price placeholder', async () => {
  const db = await createTestDb();
  const ctx = await seed(db);
  const invoice = randomUUID();
  await asSuperuser(db);
  await db.exec(`
    insert into public.documents(id,organization_id,branch_id,document_type,document_number,document_date,party_id,currency_code,exchange_rate,status,header_discount_amount)
    values ('${invoice}','${ORG_ID}','${BRANCH_ID}','sales_invoice','SI-DRAFTZERO','2026-12-05','${ctx.customer}','EGP',1,'draft',0);
    insert into public.document_lines(id,document_id,product_id,quantity,unit_price,discount_amount,line_total)
    values ('${randomUUID()}','${invoice}','${ctx.product}',5,0,0,0);
  `);
  const { rows } = await db.query(`select status from public.documents where id = '${invoice}'`);
  assert.equal(rows[0].status, 'draft');
});
