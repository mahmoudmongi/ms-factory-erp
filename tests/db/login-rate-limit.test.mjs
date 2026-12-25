import test from 'node:test';
import assert from 'node:assert/strict';
import { ADMIN_ID, asUser, createTestDb, expectReject } from './harness.mjs';

const KEY = 'a'.repeat(64);
const DEFAULT_KEY = 'c'.repeat(64);
const STALE_KEY = 'b'.repeat(64);

async function consume(db, limit = 2, key = KEY) {
  const { rows } = await db.query(
    `select * from public.consume_login_attempt('${key}', ${limit}, 60, 60)`
  );
  return rows[0];
}

async function consumeDefault(db, key) {
  const { rows } = await db.query(
    `select * from public.consume_login_attempt('${key}')`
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
      has_function_privilege('anon','public.cleanup_login_rate_limits(integer)','EXECUTE') as anon_cleanup,
      has_function_privilege('authenticated','public.cleanup_login_rate_limits(integer)','EXECUTE') as authenticated_cleanup,
      has_function_privilege('service_role','public.cleanup_login_rate_limits(integer)','EXECUTE') as service_cleanup,
      (select relrowsecurity from pg_class where oid = 'public.login_rate_limits'::regclass) as rls
  `)).rows[0];
  assert.equal(privileges.authenticated_table, false);
  assert.equal(privileges.anon_exec, false);
  assert.equal(privileges.authenticated_exec, false);
  assert.equal(privileges.service_exec, true);
  assert.equal(privileges.anon_cleanup, false);
  assert.equal(privileges.authenticated_cleanup, false);
  assert.equal(privileges.service_cleanup, true);
  assert.equal(privileges.rls, true);

  await db.query(`
    insert into public.login_rate_limits (key_hash, window_start, attempts, updated_at)
    values ('${STALE_KEY}', now() - interval '2 days', 1, now() - interval '2 days')
  `);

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

  for (let attempt = 1; attempt <= 5; attempt += 1) {
    assert.equal((await consumeDefault(db, DEFAULT_KEY)).allowed, true, `default attempt ${attempt} is allowed`);
  }
  const defaultBlocked = await consumeDefault(db, DEFAULT_KEY);
  assert.equal(defaultBlocked.allowed, false, 'the sixth default attempt is blocked');
  assert.ok(Number(defaultBlocked.retry_after) > 0, 'default block includes Retry-After seconds');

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

  await db.exec('reset role');
  const stale = (await db.query(
    `select count(*)::int as c from public.login_rate_limits where key_hash = '${STALE_KEY}'`
  )).rows[0];
  assert.equal(stale.c, 0, 'stale hashed IP rows are purged');

  await db.close();
});
