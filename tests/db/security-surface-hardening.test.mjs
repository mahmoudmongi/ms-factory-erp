import test from 'node:test';
import assert from 'node:assert/strict';
import { createTestDb, asUser, asSuperuser, ADMIN_ID, expectReject } from './harness.mjs';

// Guards the P3 items of the 2026-12-26 security review that must not regress:
// anonymous error rows, schema CREATE (search_path shadowing), and the two
// server-only tables that intentionally carry no policy.

test('error logs are always attributed to the caller that inserted them', async () => {
  const db = await createTestDb();
  await asUser(db, ADMIN_ID);
  await db.query(`
    insert into public.error_logs(level, source, message, user_id)
    values ('error', 'test.attribution', 'anonymous row', null)`);
  const { rows } = await db.query(`select user_id from public.error_logs where source = 'test.attribution'`);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].user_id, ADMIN_ID, 'a null user_id must be filled from auth.uid()');
});

test('an authenticated user cannot write an error row for someone else', async () => {
  const db = await createTestDb();
  await asUser(db, ADMIN_ID);
  await expectReject(
    () => db.query(`insert into public.error_logs(level, source, message, user_id) values ('error','test.impersonate','x',$1)`,
      ['11111111-1111-4111-8111-111111111111']),
    'impersonated error row',
    '42501',
  );
});

test('an error row cannot be used as bulk storage', async () => {
  const db = await createTestDb();
  await asUser(db, ADMIN_ID);
  await expectReject(
    () => db.query(`insert into public.error_logs(level, source, message) values ('error','test.oversized',$1)`, ['x'.repeat(4001)]),
    'oversized message',
    '23514',
  );
});

test('no client role may create objects in public or private', async () => {
  const db = await createTestDb();
  const { rows } = await db.query(`
    select role_name, has_schema_privilege(role_name, 'public', 'CREATE') public_create,
           has_schema_privilege(role_name, 'private', 'CREATE') private_create
    from unnest(array['authenticated','anon']) role_name`);
  for (const row of rows) {
    assert.equal(row.public_create, false, `${row.role_name} must not create in public (search_path shadowing)`);
    assert.equal(row.private_create, false, `${row.role_name} must not create in private`);
  }
});

test('every definer function keeps pg_temp last in its search_path', async () => {
  const db = await createTestDb();
  const { rows } = await db.query(`
    select p.proname as name, coalesce(array_to_string(p.proconfig, ','), '') config
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where p.prosecdef and n.nspname in ('public', 'private')`);
  assert.ok(rows.length > 200, 'expected the definer surface');
  for (const row of rows) {
    const path = /search_path=([^,]*)/.exec(row.config)?.[1] ?? '';
    assert.ok(path === '""' || /,\s*pg_temp$/.test(row.config) || /^search_path=pg_temp$/.test(row.config),
      `${row.name} must pin search_path (pg_temp last) but has: ${row.config || '(none)'}`);
  }
});

test('server-only tables stay RLS-enabled with no policy at all', async () => {
  const db = await createTestDb();
  for (const table of ['document_number_sequences', 'login_rate_limits']) {
    const state = (await db.query(`
      select c.relrowsecurity as rls, (select count(*)::int from pg_policies p where p.schemaname='public' and p.tablename=c.relname) as policies
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname='public' and c.relname=$1`, [table])).rows[0];
    assert.equal(state.rls, true, `${table} must keep RLS enabled`);
    assert.equal(state.policies, 0, `${table} is server-only: any client policy would expose the counter`);

    await asUser(db, ADMIN_ID);
    await expectReject(() => db.query(`select 1 from public.${table} limit 1`), `${table} read`, '42501');
    await asSuperuser(db);
  }
});
