import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { asSuperuser, createTestDb } from './harness.mjs';

// A customer receipt carrying a settlement discount posts to 4110; Production
// had 4910 for purchases but no 4110, so the posting failed with
// "Discount account 4110 is not configured". Every organization must get it.

test('a new organization receives a postable sales discount account', async () => {
  const db = await createTestDb();
  await asSuperuser(db);
  const org = randomUUID();
  await db.exec(`
    insert into public.organizations(id,code,name_ar,name_en,base_currency)
    values ('${org}','SD4110','اختبار خصم المبيعات','Sales discount test','EGP');
    insert into public.chart_of_accounts(id,organization_id,account_code,name_ar,name_en,account_type,normal_balance,allow_posting)
    values ('${randomUUID()}','${org}','4100','مبيعات','Sales','revenue','credit',true);
    select private.ensure_control_accounts('${org}');
  `);
  const row = (
    await db.query(
      `select account_code,name_ar,name_en,account_type,normal_balance,allow_posting,is_active,cash_flow_category
         from public.chart_of_accounts
        where organization_id=$1 and account_code='4110'`,
      [org],
    )
  ).rows[0];
  assert.ok(row, '4110 must exist for every organization');
  assert.equal(row.account_type, 'revenue');
  assert.equal(row.normal_balance, 'debit');
  assert.equal(row.allow_posting, true);
  assert.equal(row.is_active, true);
  assert.equal(row.cash_flow_category, 'operating');
});
