import test from 'node:test';
import assert from 'node:assert/strict';
import { ADMIN_ID, asUser, createTestDb, expectReject } from './harness.mjs';

const KEY = 'a'.repeat(64);

async function consume(db, limit = 2) {
  const { rows } = await db.query(
    `select * from public.consume_login_attempt('${KEY}', ${limit}, 60, 60)`
  );
  return rows[0];
}

test('login rate limit: service-only atomic window, block, and reset', async () => {
  const db = await createTestDb();

  const privileges = (await db.query(`
    select
      has_table_privilege('authenticated','public.login_rate_limits','SELECT') as authenticated_table,
      has_function_privilege('anon','public.consume_login_attempt(text,integer,integer,integer)','EXECUTE') as anon_exec,
      has_function_privilege('authenticated','public.consume_login_attempt(text,integer,integer,integer)','EXECUTE') as authenticated_exec,
      has_function_privilege('service_role','public.consume_login_attempt(text,integer,integer,integer)','EXECUTE') as service_exec,
      (select relrowsecurity from pg_class where oid = 'public.login_rate_limits'::regclass) as rls
  `)).rows[0];
  assert.equal(privileges.authenticated_table, false);
  assert.equal(privileges.anon_exec, false);
  assert.equal(privileges.authenticated_exec, false);
  assert.equal(privileges.service_exec, true);
  assert.equal(privileges.rls, true);

  await asUser(db, ADMIN_ID);
  await expectReject(
    () => db.query(`select * from public.consume_login_attempt('${KEY}', 2, 60, 60)`),
    'authenticated cannot execute the limiter',
    '42501'
  );
  await expectReject(
    () => db.query(`select count(*) from public.login_rate_limits`),
    'authenticated cannot read the limiter table',
    '42501'
  );
  await expectReject(
    () => db.query(`select public.reset_login_attempts('${KEY}')`),
    'authenticated cannot reset the limiter',
    '42501'
  );

  await db.exec('set role service_role');

  assert.equal((await consume(db)).allowed, true, 'attempt 1 is allowed');
  assert.equal((await consume(db)).allowed, true, 'attempt 2 is allowed');
  const blocked = await consume(db);
  assert.equal(blocked.allowed, false, 'attempt 3 exceeds the limit');
  assert.ok(Number(blocked.retry_after) > 0, 'blocked response includes Retry-After seconds');
  assert.equal((await consume(db)).allowed, false, 'attempt 4 stays blocked');

  await db.query(`select public.reset_login_attempts('${KEY}')`);
  assert.equal((await consume(db)).allowed, true, 'successful login reset restores the allowance');

  await expectReject(
    () => db.query(`select * from public.consume_login_attempt('not-a-hash', 2, 60, 60)`),
    'invalid key rejected',
    '22023'
  );
  await expectReject(
    () => db.query(`select * from public.consume_login_attempt('${KEY}', 0, 60, 60)`),
    'invalid limit rejected',
    '22023'
  );

  await db.close();
});
