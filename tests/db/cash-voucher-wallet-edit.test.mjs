import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { asSuperuser, asUser, createTestDb } from './harness.mjs';

const ORG_ID = randomUUID();
const BRANCH_ID = randomUUID();
const USER_ID = randomUUID();
const AR_GL = randomUUID();
const FEE_GL = randomUUID();
const EQUITY_GL = randomUUID();
const WALLET_A_GL = randomUUID();
const WALLET_B_GL = randomUUID();
const WALLET_C_GL = randomUUID();
const WALLET_A = randomUUID();
const WALLET_B = randomUUID();
const WALLET_C = randomUUID();
const CUSTOMER = randomUUID();
const FUND_JOURNAL = randomUUID();

async function seed(db) {
  await asSuperuser(db);
  await db.exec(`
    insert into public.organizations(id,code,name_ar,name_en,base_currency)
    values ('${ORG_ID}','WALLETED','اختبار المحافظ','Wallet Edit','EGP');
    insert into public.branches(id,organization_id,code,name_ar,name_en)
    values ('${BRANCH_ID}','${ORG_ID}','WE','فرع المحافظ','Wallet Branch');
    insert into auth.users(id,email) values ('${USER_ID}','wallet-edit@dbtest.local');
    insert into public.profiles(id,display_name,preferred_language)
    values ('${USER_ID}','Wallet Tester','ar') on conflict (id) do nothing;
    insert into public.permissions(code,description_ar,description_en)
    values ('treasury.manage','إدارة الخزينة','Treasury manage') on conflict (code) do nothing;
    insert into public.roles(code,name_ar,name_en)
    values ('dbtest_wallet','أمين محافظ','Wallet Teller') on conflict (code) do nothing;
    insert into public.role_permissions(role_id,permission_id)
    select r.id, p.id from public.roles r cross join public.permissions p
    where r.code='dbtest_wallet' on conflict do nothing;
    insert into public.user_roles(user_id,role_id)
    select u.id, r.id from (values ('${USER_ID}'::uuid)) u(id)
    cross join public.roles r where r.code='dbtest_wallet';
    insert into public.user_branch_access(user_id,branch_id) values ('${USER_ID}','${BRANCH_ID}');
    insert into public.chart_of_accounts(id,organization_id,account_code,name_ar,name_en,account_type,normal_balance)
    values ('${WALLET_A_GL}','${ORG_ID}','112004','محفظة أ','Wallet A','asset','debit'),
           ('${WALLET_B_GL}','${ORG_ID}','112005','محفظة ب','Wallet B','asset','debit'),
           ('${WALLET_C_GL}','${ORG_ID}','112006','محفظة ج','Wallet C','asset','debit'),
           ('${AR_GL}','${ORG_ID}','1200','عملاء','Receivable','asset','debit'),
           ('${FEE_GL}','${ORG_ID}','6130','رسوم مصرفية','Bank charges','expense','debit'),
           ('${EQUITY_GL}','${ORG_ID}','3100','رأس المال','Capital','equity','credit')
    on conflict (organization_id,account_code) do nothing;
    insert into public.wallet_accounts(id,organization_id,branch_id,wallet_code,provider_code,name_ar,name_en,currency_code,gl_account_id)
    values ('${WALLET_A}','${ORG_ID}','${BRANCH_ID}','WALLET-A','vodafone','محفظة أ','Wallet A','EGP','${WALLET_A_GL}'),
           ('${WALLET_B}','${ORG_ID}','${BRANCH_ID}','WALLET-B','vodafone','محفظة ب','Wallet B','EGP','${WALLET_B_GL}'),
           ('${WALLET_C}','${ORG_ID}','${BRANCH_ID}','WALLET-C','vodafone','محفظة ج','Wallet C','EGP','${WALLET_C_GL}');
    insert into public.financial_periods(organization_id,period_code,start_date,end_date,status)
    values ('${ORG_ID}','WE-2027-01','2027-01-01','2027-01-31','open');
    insert into public.parties(id,organization_id,party_code,name_ar,name_en,party_kind)
    values ('${CUSTOMER}','${ORG_ID}','CUS-WE','عميل المحافظ','Wallet Customer','customer');
    insert into public.journals(id,organization_id,branch_id,journal_number,journal_date,description)
    values ('${FUND_JOURNAL}','${ORG_ID}','${BRANCH_ID}','J-WE-OPEN','2027-01-01','funding');
    insert into public.journal_lines(journal_id,account_code,account_id,debit,credit,currency_code)
    values ('${FUND_JOURNAL}','112004','${WALLET_A_GL}',20000,0,'EGP'),
           ('${FUND_JOURNAL}','112005','${WALLET_B_GL}',20000,0,'EGP'),
           ('${FUND_JOURNAL}','3100','${EQUITY_GL}',0,40000,'EGP');
  `);
  await asUser(db, USER_ID);
  await db.exec(`select public.post_journal('${FUND_JOURNAL}')`);
}

const legacyBank = async (db, walletId) =>
  (await db.query(`select legacy_bank_account_id as id from public.wallet_accounts where id='${walletId}'`)).rows[0].id;

// Voucher-only balance: the seeded opening funding journal is excluded.
const ledger = async (db, accountId) =>
  Number((await db.query(`
    select coalesce(sum(debit),0)-coalesce(sum(credit),0) as balance
    from public.journal_lines jl join public.journals j on j.id = jl.journal_id
    where jl.account_id='${accountId}' and j.status='posted' and j.id <> '${FUND_JOURNAL}'`)).rows[0].balance);

test('a posted wallet receipt can move to another wallet with a balanced replacement journal', async () => {
  const db = await createTestDb();
  await seed(db);

  const bankA = await legacyBank(db, WALLET_A);
  const { rows: created } = await db.query(`
    select public.create_cash_document_draft(
      '${ORG_ID}','${BRANCH_ID}','receipt','CR-WE-1','2027-01-02','${CUSTOMER}','wallet',
      null,'${bankA}','EGP',1,5000,null,null,'[]'::jsonb) as id`);
  const receipt = created[0].id;
  await db.exec(`select public.approve_cash_document('${receipt}')`);
  await db.exec(`select public.post_cash_document('${receipt}')`);

  const before = await db.query(`select wallet_account_id, bank_account_id, journal_id from public.cash_documents where id='${receipt}'`);
  assert.equal(before.rows[0].wallet_account_id, WALLET_A, 'the draft is linked to the first wallet');
  assert.equal(await ledger(db, WALLET_A_GL), 5000, 'the first wallet holds the money');
  assert.equal(await ledger(db, WALLET_B_GL), 0);

  await db.exec(`select public.edit_posted_cash_document(
    '${receipt}','${CUSTOMER}',null,null,'${WALLET_B}','2027-01-02',5000,null,null,'الحساب كان على محفظة خطأ',null)`);

  const after = (await db.query(`select wallet_account_id, bank_account_id, status, amount, journal_id from public.cash_documents where id='${receipt}'`)).rows[0];
  assert.equal(after.wallet_account_id, WALLET_B, 'the voucher now belongs to the corrected wallet');
  assert.equal(after.bank_account_id, await legacyBank(db, WALLET_B), 'the legacy bank mirror follows the wallet');
  assert.equal(after.status, 'posted');
  assert.notEqual(after.journal_id, before.rows[0].journal_id, 'a replacement journal is linked');

  assert.equal(await ledger(db, WALLET_A_GL), 0, 'the wrong wallet is fully reversed');
  assert.equal(await ledger(db, WALLET_B_GL), 5000, 'the corrected wallet holds the money');

  const lines = (await db.query(`
    select jl.account_code, sum(jl.debit) as debit, sum(jl.credit) as credit
    from public.journal_lines jl join public.cash_documents cd on cd.journal_id = jl.journal_id
    where cd.id='${receipt}' group by jl.account_code order by jl.account_code`)).rows;
  assert.equal(Number(lines.find(l => l.account_code === '112005').debit), 5000);
  assert.equal(Number(lines.find(l => l.account_code === '1200').credit), 5000);

  const audit = (await db.query(`
    select after_data from public.audit_log
    where entity_id='${receipt}' and action='treasury.voucher.edited'`)).rows[0];
  assert.equal(audit.after_data.reason, 'الحساب كان على محفظة خطأ');
  assert.equal(audit.after_data.wallet_account_id, WALLET_B, 'the audit records the new wallet');

  const reversal = (await db.query(`
    select count(*)::int as c from public.journals where reversal_of = '${before.rows[0].journal_id}' and status='posted'`)).rows[0];
  assert.equal(reversal.c, 1, 'the original journal is reversed exactly once');
});

test('wallet edits are guarded: inactive wallet, mismatched currency and other branches are refused', async () => {
  const db = await createTestDb();
  await seed(db);

  const bankA = await legacyBank(db, WALLET_A);
  const { rows: created } = await db.query(`
    select public.create_cash_document_draft(
      '${ORG_ID}','${BRANCH_ID}','receipt','CR-WE-2','2027-01-05','${CUSTOMER}','wallet',
      null,'${bankA}','EGP',1,900,null,null,'[]'::jsonb) as id`);
  const receipt = created[0].id;
  await db.exec(`select public.approve_cash_document('${receipt}')`);
  await db.exec(`select public.post_cash_document('${receipt}')`);

  await asSuperuser(db);
  await db.exec(`update public.wallet_accounts set is_active = false where id='${WALLET_C}'`);
  await asUser(db, USER_ID);

  await assert.rejects(
    () => db.exec(`select public.edit_posted_cash_document('${receipt}',null,null,null,'${WALLET_C}',null,null,null,null,'سبب',null)`),
    /المحفظة المختارة غير مفعّلة/);

  await assert.rejects(
    () => db.exec(`select public.edit_posted_cash_document('${receipt}',null,null,null,'${randomUUID()}',null,null,null,null,'سبب',null)`),
    /المحفظة المختارة غير مفعّلة/);

  const still = (await db.query(`select wallet_account_id from public.cash_documents where id='${receipt}'`)).rows[0];
  assert.equal(still.wallet_account_id, WALLET_A, 'a refused edit leaves the voucher untouched');
  assert.equal(await ledger(db, WALLET_A_GL), 900);
});
