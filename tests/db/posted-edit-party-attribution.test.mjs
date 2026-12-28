import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { asSuperuser, asUser, createTestDb } from './harness.mjs';

// Editing a posted invoice must keep the party on the AR line of the reversal and
// of the replacement journal. When it does not, public.party_balances() counts the
// original journal a second time and a fully paid invoice leaves a balance behind
// (production: MGR-SI-146 / MGR-SI-147, 2026-12-27).

const ORG_ID = randomUUID();
const BRANCH_ID = randomUUID();
const USER_ID = randomUUID();

async function seed(db) {
  const PARTY = randomUUID();
  const PRODUCT = randomUUID();
  const LINE = randomUUID();
  const INVOICE = randomUUID();
  const JOURNAL = randomUUID();
  const ACCT = Object.fromEntries(
    ['1200', '4100', '5100', '1320'].map(code => [code, randomUUID()]),
  );

  await asSuperuser(db);
  await db.exec(`
    insert into public.organizations(id,code,name_ar,name_en,base_currency)
    values ('${ORG_ID}','PAATTR','اختبار إسناد الطرف','Party Attribution Test','EGP');
    insert into public.branches(id,organization_id,code,name_ar,name_en)
    values ('${BRANCH_ID}','${ORG_ID}','A','فرع أ','Branch A');
    insert into auth.users(id,email) values ('${USER_ID}','pa@dbtest.local');
    insert into public.roles(code,name_ar,name_en)
    values ('dbtest_party_attr','محاسب إسناد الطرف','Party Attribution Accountant')
    on conflict (code) do nothing;
    insert into public.role_permissions(role_id,permission_id)
    select r.id, p.id from public.roles r cross join public.permissions p
    where r.code='dbtest_party_attr' on conflict do nothing;
    insert into public.user_roles(user_id,role_id)
    select u.id, r.id from (values ('${USER_ID}'::uuid)) u(id)
    cross join public.roles r where r.code='dbtest_party_attr';
    insert into public.user_branch_access(user_id,branch_id) values ('${USER_ID}','${BRANCH_ID}');
    insert into public.permissions(code,description_ar,description_en)
    values ('sales.post','ترحيل المبيعات','Post sales') on conflict (code) do nothing;
    insert into public.role_permissions(role_id,permission_id)
    select r.id, p.id from public.roles r cross join public.permissions p
    where r.code='dbtest_party_attr' and p.code='sales.post' on conflict do nothing;
    insert into public.units_of_measure(code,name_ar,name_en)
    values ('piece','قطعة','Piece') on conflict (code) do nothing;
    insert into public.product_types(organization_id,code,name_ar,name_en,is_system)
    values ('${ORG_ID}','finished_good','منتج تام','Finished Good',true)
    on conflict (organization_id,code) do nothing;
    insert into public.parties(id,organization_id,party_code,name_ar,name_en,party_kind,credit_limit)
    values ('${PARTY}','${ORG_ID}','C-PA','عميل إسناد','Party Customer','customer',0);
    insert into public.products(id,organization_id,sku,name_ar,product_kind,base_unit)
    values ('${PRODUCT}','${ORG_ID}','FG-PA','منتج إسناد','finished_good','piece');
    insert into public.chart_of_accounts(id,organization_id,account_code,name_ar,name_en,account_type,normal_balance)
    values ('${ACCT['1200']}','${ORG_ID}','1200','عملاء','AR','asset','debit'),
           ('${ACCT['4100']}','${ORG_ID}','4100','مبيعات','Sales','revenue','credit'),
           ('${ACCT['5100']}','${ORG_ID}','5100','تكلفة بضاعة مباعة','COGS','cost_of_sales','debit'),
           ('${ACCT['1320']}','${ORG_ID}','1320','مخزون إنتاج تام','Finished Goods','asset','debit');
    insert into public.financial_periods(organization_id,period_code,start_date,end_date,status)
    values ('${ORG_ID}','2026-2027','2026-01-01','2027-12-31','open');
    insert into public.documents(id,organization_id,branch_id,document_type,document_number,document_date,party_id,currency_code,exchange_rate,status,header_discount_amount)
    values ('${INVOICE}','${ORG_ID}','${BRANCH_ID}','sales_invoice','SI-PA-1','2026-12-05','${PARTY}','EGP',1,'posted',0);
    insert into public.document_lines(id,document_id,product_id,quantity,unit_price,discount_amount,line_total)
    values ('${LINE}','${INVOICE}','${PRODUCT}',10,100,0,1000);
    insert into public.journals(id,organization_id,branch_id,journal_number,journal_date,description,status)
    values ('${JOURNAL}','${ORG_ID}','${BRANCH_ID}','SI-JV-SI-PA-1','2026-12-05','Sales invoice SI-PA-1','posted');
    insert into public.journal_lines(journal_id,account_code,account_id,party_id,debit,credit,currency_code,exchange_rate,description)
    values ('${JOURNAL}','1200','${ACCT['1200']}','${PARTY}',1000,0,'EGP',1,'Accounts receivable'),
           ('${JOURNAL}','4100','${ACCT['4100']}',null,0,1000,'EGP',1,'Sales revenue'),
           ('${JOURNAL}','5100','${ACCT['5100']}',null,400,0,'EGP',1,'Cost of goods sold'),
           ('${JOURNAL}','1320','${ACCT['1320']}',null,0,400,'EGP',1,'Inventory issued');
    insert into public.sales_invoices(document_id,journal_id,posted_at)
    values ('${INVOICE}','${JOURNAL}',now());
  `);
  return { PARTY, LINE, INVOICE, JOURNAL };
}

test('editing a posted invoice keeps the customer on the reversal and replacement AR lines', async () => {
  const db = await createTestDb();
  const fx = await seed(db);

  await asUser(db, USER_ID);
  const before = await db.query(
    `select coalesce(balance,0) as balance from public.party_balances('${ORG_ID}','2026-12-31') where party_id = '${fx.PARTY}'`,
  );
  assert.equal(Number(before.rows[0]?.balance ?? 0), 1000, 'posted invoice starts at 1,000');

  await db.exec(`
    select public.edit_posted_sales_invoice(
      '${fx.INVOICE}',
      '[{"id":"${fx.LINE}","unit_price":90,"discount_amount":0}]'::jsonb,
      'discount at settlement'
    )
  `);
  await asSuperuser(db);

  const journals = await db.query(`
    select j.journal_number, j.reversal_of, jl.party_id, jl.debit, jl.credit
    from public.journals j
    join public.journal_lines jl on jl.journal_id = j.id
    where jl.account_code = '1200'
      and (j.id = '${fx.JOURNAL}' or j.reversal_of = '${fx.JOURNAL}'
           or j.id = (select journal_id from public.sales_invoices where document_id = '${fx.INVOICE}'))
    order by j.journal_number
  `);
  const reversal = journals.rows.find(r => r.reversal_of === fx.JOURNAL);
  const replacement = journals.rows.find(
    r => r.reversal_of === null && r.journal_number !== 'SI-JV-SI-PA-1',
  );
  assert.ok(reversal, 'the edit must post a reversal journal');
  assert.ok(replacement, 'the edit must post a replacement journal');
  assert.equal(reversal.party_id, fx.PARTY, 'reversal AR line must keep the customer');
  assert.equal(replacement.party_id, fx.PARTY, 'replacement AR line must keep the customer');

  await asUser(db, USER_ID);
  const after = await db.query(
    `select coalesce(balance,0) as balance from public.party_balances('${ORG_ID}','2026-12-31') where party_id = '${fx.PARTY}'`,
  );
  assert.equal(
    Number(after.rows[0]?.balance ?? 0),
    900,
    'party balance must follow the revised invoice (900), not the invoice plus the orphaned original (1,900)',
  );

  const gl = await db.query(`
    select round(sum(coalesce(jl.debit,0) - coalesce(jl.credit,0)),2) as net
    from public.journal_lines jl
    join public.journals j on j.id = jl.journal_id
    where jl.account_code = '1200' and j.organization_id = '${ORG_ID}' and j.status = 'posted'
  `);
  assert.equal(Number(gl.rows[0].net), 900, 'AR in the ledger must equal the revised invoice');
  await db.close();
});
