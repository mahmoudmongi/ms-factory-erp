import test from 'node:test';
import assert from 'node:assert/strict';
import { createTestDb, expectReject } from './harness.mjs';

// Security review 2026-12-26 (P1-2). The guard must hold for every caller that
// bypasses RLS (service_role, SECURITY DEFINER functions), not just for the
// browser, and the one audited admin path must still be able to remove a whole
// operation through the explicit erp.allow_posted_edit flag.
const ORG = '11111111-1111-1111-1111-111111111111';
const BRANCH = '22222222-2222-2222-2222-222222222222';
const ACCOUNT_DEBIT = '33333333-3333-3333-3333-333333333333';
const ACCOUNT_CREDIT = '44444444-4444-4444-4444-444444444444';

async function seed(db, status) {
  await db.exec(`
    insert into public.organizations(id,code,name_ar,name_en,base_currency)
      values ('${ORG}','TST','منظمة','Org','EGP') on conflict do nothing;
    insert into public.branches(id,organization_id,code,name_ar,name_en)
      values ('${BRANCH}','${ORG}','BR','فرع','Branch') on conflict do nothing;
    insert into public.chart_of_accounts(id,organization_id,account_code,name_ar,name_en,account_type,normal_balance)
      values ('${ACCOUNT_DEBIT}','${ORG}','9998','حساب مدين','Debit','asset','debit') on conflict do nothing;
    insert into public.chart_of_accounts(id,organization_id,account_code,name_ar,name_en,account_type,normal_balance)
      values ('${ACCOUNT_CREDIT}','${ORG}','9997','حساب دائن','Credit','liability','credit') on conflict do nothing;
    insert into public.journals(id,organization_id,branch_id,journal_number,journal_date,description,status)
      values ('55555555-5555-5555-5555-555555555555','${ORG}','${BRANCH}','TST-1',current_date,'قيد اختبار','draft');
    insert into public.journal_lines(journal_id,account_id,account_code,currency_code,debit,credit,description)
      values ('55555555-5555-5555-5555-555555555555','${ACCOUNT_DEBIT}','9998','EGP',100,0,'مدين'),
             ('55555555-5555-5555-5555-555555555555','${ACCOUNT_CREDIT}','9997','EGP',0,100,'دائن');
  `);
  if (status === 'posted') {
    await db.exec(`update public.journals set status='posted', posted_at=now()
                    where id='55555555-5555-5555-5555-555555555555'`);
  }
}

test('posted journals reject header updates and deletes from any caller', async () => {
  const db = await createTestDb();
  await seed(db, 'posted');

  await expectReject(
    () => db.exec(`update public.journals set description='تعديل' where id='55555555-5555-5555-5555-555555555555'`),
    'posted journal update must be rejected',
    '42501',
  );
  await expectReject(
    () => db.exec(`delete from public.journals where id='55555555-5555-5555-5555-555555555555'`),
    'posted journal delete must be rejected',
    '42501',
  );
});

test('line edits on a posted journal stay allowed but are audited', async () => {
  const db = await createTestDb();
  await seed(db, 'posted');

  await db.exec(`
    update public.journal_lines set debit=150, credit=0
     where journal_id='55555555-5555-5555-5555-555555555555' and debit=100;
    update public.journal_lines set credit=150
     where journal_id='55555555-5555-5555-5555-555555555555' and credit=100;
  `);
  const audited = (await db.query(`
    select count(*)::int n from public.audit_log
     where entity_type = 'journal_lines' and action = 'journal_line.update.posted_journal'
  `)).rows[0].n;
  assert.ok(audited > 0, 'a change to a posted journal line must leave an audit row');
});

test('draft journals stay editable and the approved flag still allows the admin path', async () => {
  const db = await createTestDb();
  await seed(db, 'draft');

  await db.exec(`update public.journals set description='تعديل مسودة' where id='55555555-5555-5555-5555-555555555555'`);
  await db.exec(`
    update public.journal_lines set debit=150 where journal_id='55555555-5555-5555-5555-555555555555' and debit=100;
    update public.journal_lines set credit=150 where journal_id='55555555-5555-5555-5555-555555555555' and credit=100;
  `);

  // Flip to posted, then prove the documented escape hatch works inside one
  // transaction (this is how public.delete_operation_permanently removes an
  // audited operation).
  await db.exec(`update public.journals set status='posted', posted_at=now() where id='55555555-5555-5555-5555-555555555555'`);
  await db.exec(`
    begin;
    select set_config('erp.allow_posted_edit','on',true);
    delete from public.journals where id='55555555-5555-5555-5555-555555555555';
    select set_config('erp.allow_posted_edit','off',true);
    commit;
  `);
  const left = (await db.query(`select count(*)::int n from public.journals where id='55555555-5555-5555-5555-555555555555'`)).rows[0].n;
  assert.equal(left, 0, 'the flag must let the audited admin path remove the journal');
});
