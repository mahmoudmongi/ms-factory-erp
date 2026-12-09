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

test('schema replay: authenticated has no direct INSERT on stock_movements', async () => {
  const db = await openDb();
  const { rows } = await db.query(`
    select has_table_privilege('authenticated','public.stock_movements','INSERT') as allowed
  `);
  assert.equal(rows[0].allowed, false);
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

test('journal posting rejects a second post of an already posted journal (SQLSTATE 22023)', async () => {
  const db = await openDb();
  const journalId = await createJournal(db, BRANCH_A);
  await asUser(db, USER_A);
  await db.exec(`select public.post_journal('${journalId}')`);
  await expectReject(
    () => db.exec(`select public.post_journal('${journalId}')`),
    'second post must be rejected',
    '22023',
  );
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
