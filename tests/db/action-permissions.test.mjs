import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createTestDb, asUser, asSuperuser, expectReject } from './harness.mjs';

// Owner-approved 2026-12-26: permissions are decided per screen action. The module
// level still governs whether the screen exists; the action level governs what the
// person may do inside it. The resolver must never grant more than the old
// module/role logic did until an explicit override is written.

const ORG_ID = randomUUID();
const BRANCH_ID = randomUUID();
const MANAGER = randomUUID();
const CLERK = randomUUID();
const OWNER = randomUUID();

async function seed(db) {
  await asSuperuser(db);
  await db.exec(`
    insert into public.organizations(id,code,name_ar,name_en,base_currency)
    values ('${ORG_ID}','ACLTEST','اختبار صلاحيات','ACL Test','EGP');
    insert into public.branches(id,organization_id,code,name_ar,name_en)
    values ('${BRANCH_ID}','${ORG_ID}','ACL','فرع اختبار','ACL Branch');
    insert into auth.users(id,email)
    values ('${MANAGER}','acl.manager@dbtest.local'),('${CLERK}','acl.clerk@dbtest.local'),('${OWNER}','acl.owner@dbtest.local');
    insert into public.profiles(id,display_name,preferred_language)
    values ('${MANAGER}','ACL Manager','ar'),('${CLERK}','ACL Clerk','ar'),('${OWNER}','ACL Owner','ar')
    on conflict (id) do nothing;
    insert into public.permissions(code,description_ar,description_en) values
      ('sales.view','عرض المبيعات','View sales'),
      ('sales.create','إنشاء فاتورة مبيعات','Create sales invoice'),
      ('sales.post','ترحيل فاتورة مبيعات','Post sales invoice'),
      ('users.manage','إدارة المستخدمين','Manage users'),
      ('users.view','عرض المستخدمين','View users')
    on conflict (code) do nothing;
    insert into public.roles(code,name_ar,name_en) values
      ('dbtest_acl_clerk','كاتب اختبار','ACL Clerk'),
      ('dbtest_acl_owner','مدير اختبار','ACL Owner')
    on conflict (code) do nothing;
    insert into public.role_permissions(role_id,permission_id)
    select r.id,p.id from public.roles r join public.permissions p on p.code in ('sales.view','sales.create','sales.post')
    where r.code='dbtest_acl_clerk' on conflict do nothing;
    insert into public.role_permissions(role_id,permission_id)
    select r.id,p.id from public.roles r join public.permissions p on p.code in ('users.manage','users.view')
    where r.code='dbtest_acl_owner' on conflict do nothing;
    insert into public.user_roles(user_id,role_id)
    select u.id,r.id from (values ('${CLERK}'::uuid)) u(id) cross join public.roles r where r.code='dbtest_acl_clerk';
    insert into public.user_roles(user_id,role_id)
    select u.id,r.id from (values ('${OWNER}'::uuid)) u(id) cross join public.roles r where r.code='dbtest_acl_owner';
    insert into public.user_branch_access(user_id,branch_id)
    values ('${MANAGER}','${BRANCH_ID}'),('${CLERK}','${BRANCH_ID}'),('${OWNER}','${BRANCH_ID}');
  `);
}

const level = async (db, code) => (await db.query('select private.effective_permission_level($1,$2) as l', [code, BRANCH_ID])).rows[0].l;

test('a role grant is unchanged: view codes read, action codes write', async () => {
  const db = await createTestDb();
  await seed(db);
  await asUser(db, CLERK);
  assert.equal(await level(db, 'sales.view'), 'read');
  assert.equal(await level(db, 'sales.post'), 'write');
  assert.equal(await level(db, 'users.manage'), 'none');
});

test('a module read level leaves only the view code inside the screen', async () => {
  const db = await createTestDb();
  await seed(db);
  await asSuperuser(db);
  await db.exec(`insert into public.user_module_access(user_id,branch_id,module_code,access_level)
    values ('${CLERK}','${BRANCH_ID}','sales','read')`);
  await asUser(db, CLERK);
  assert.equal(await level(db, 'sales.view'), 'read');
  assert.equal(await level(db, 'sales.create'), 'none');
  assert.equal(await level(db, 'sales.post'), 'none');
});

test('an action override narrows one button without closing the screen', async () => {
  const db = await createTestDb();
  await seed(db);
  await asSuperuser(db);
  await db.exec(`insert into public.user_module_access(user_id,branch_id,module_code,access_level)
    values ('${CLERK}','${BRANCH_ID}','sales','write')`);
  await asUser(db, CLERK);
  assert.equal(await level(db, 'sales.post'), 'write');

  await asSuperuser(db);
  await db.exec(`insert into public.user_action_access(user_id,branch_id,permission_code,access_level)
    values ('${CLERK}','${BRANCH_ID}','sales.post','none')`);
  await asUser(db, CLERK);
  assert.equal(await level(db, 'sales.post'), 'none', 'the override removes the posting right');
  assert.equal(await level(db, 'sales.create'), 'write', 'the rest of the screen still works');
  assert.equal(await level(db, 'sales.view'), 'read');
});

test('an action read override never grants a non-view action', async () => {
  const db = await createTestDb();
  await seed(db);
  await asSuperuser(db);
  await db.exec(`insert into public.user_action_access(user_id,branch_id,permission_code,access_level)
    values ('${CLERK}','${BRANCH_ID}','sales.post','read')`);
  await asUser(db, CLERK);
  assert.equal(await level(db, 'sales.post'), 'none');
});

test('a hidden module stays hidden even if an action row says write', async () => {
  const db = await createTestDb();
  await seed(db);
  await asSuperuser(db);
  await db.exec(`insert into public.user_module_access(user_id,branch_id,module_code,access_level)
    values ('${CLERK}','${BRANCH_ID}','sales','none');
    insert into public.user_action_access(user_id,branch_id,permission_code,access_level)
    values ('${CLERK}','${BRANCH_ID}','sales.post','write')`);
  await asUser(db, CLERK);
  assert.equal(await level(db, 'sales.post'), 'none');
  assert.equal(await level(db, 'sales.view'), 'none');
});

test('the admin saves action levels, the audit keeps the change, inherit removes it', async () => {
  const db = await createTestDb();
  await seed(db);
  await asUser(db, OWNER);
  const saved = await db.query(`select public.save_user_action_permissions($1,$2,$3::jsonb) as n`,
    [CLERK, BRANCH_ID, JSON.stringify([{ code: 'sales.post', level: 'none' }, { code: 'sales.create', level: 'read' }])]);
  assert.equal(saved.rows[0].n, 2);

  await asUser(db, CLERK);
  assert.equal(await level(db, 'sales.post'), 'none');
  assert.equal(await level(db, 'sales.create'), 'none', 'read on a create action is not a grant');

  await asSuperuser(db);
  const audit = await db.query(`select action, actor_id from public.audit_log where entity_id=$1 and action='user.permissions.updated'`, [CLERK]);
  assert.equal(audit.rows.length, 1);
  assert.equal(audit.rows[0].actor_id, OWNER);

  await asUser(db, OWNER);
  await db.query(`select public.save_user_action_permissions($1,$2,$3::jsonb)`,
    [CLERK, BRANCH_ID, JSON.stringify([{ code: 'sales.post', level: 'inherit' }])]);
  await asSuperuser(db);
  const left = await db.query(`select count(*)::int as n from public.user_action_access where user_id=$1 and permission_code='sales.post'`, [CLERK]);
  assert.equal(left.rows[0].n, 0, 'inherit deletes the override row');
});

test('permission changes are refused for non-admins and for yourself', async () => {
  const db = await createTestDb();
  await seed(db);

  await asUser(db, CLERK);
  await expectReject(
    () => db.query(`select public.save_user_action_permissions($1,$2,$3::jsonb)`, [MANAGER, BRANCH_ID, JSON.stringify([{ code: 'sales.post', level: 'write' }])]),
    'a clerk cannot grant permissions',
    '42501'
  );

  await asUser(db, OWNER);
  await expectReject(
    () => db.query(`select public.save_user_action_permissions($1,$2,$3::jsonb)`, [OWNER, BRANCH_ID, JSON.stringify([{ code: 'sales.post', level: 'write' }])]),
    'an admin cannot edit their own permissions',
    '42501'
  );

  await asUser(db, OWNER);
  await expectReject(
    () => db.query(`select public.save_user_action_permissions($1,$2,$3::jsonb)`, [CLERK, BRANCH_ID, JSON.stringify([{ code: 'sales.post', level: 'maybe' }])]),
    'an unknown level is rejected',
    '22023'
  );
});

test('the matrix returns the effective level and the raw override', async () => {
  const db = await createTestDb();
  await seed(db);
  await asSuperuser(db);
  await db.exec(`insert into public.user_action_access(user_id,branch_id,permission_code,access_level)
    values ('${CLERK}','${BRANCH_ID}','sales.post','none')`);
  await asUser(db, OWNER);
  const { rows } = await db.query(`select permission_code, module_code, level, override_level
    from public.get_user_permission_matrix($1,$2) where permission_code in ('sales.view','sales.post') order by permission_code`, [CLERK, BRANCH_ID]);
  assert.deepEqual(rows.map(r => r.permission_code), ['sales.post', 'sales.view']);
  assert.equal(rows[0].level, 'none');
  assert.equal(rows[0].override_level, 'none');
  assert.equal(rows[1].module_code, 'sales');
  assert.equal(rows[1].level, 'read');
  assert.equal(rows[1].override_level, null);
});

test('exporting a report is its own decision, and reports stay readable without it', async () => {
  const db = await createTestDb();
  await seed(db);
  await asSuperuser(db);
  const permission = await db.query("select id from public.permissions where code = 'reports.export'");
  assert.equal(permission.rows.length, 1, 'reports.export must exist as its own permission');

  // A reader keeps the screen and loses the export button; a writer keeps both.
  await db.exec(`insert into public.roles(code,name_ar,name_en) values ('dbtest_reports_reader','قارئ تقارير','Reports reader') on conflict (code) do nothing;
    insert into public.role_permissions(role_id,permission_id)
    select r.id, p.id from public.roles r, public.permissions p
    where r.code='dbtest_reports_reader' and p.code='reports.view';
    insert into public.user_roles(user_id,role_id) select '${OWNER}', id from public.roles where code='dbtest_reports_reader';
    insert into public.user_module_access(user_id,branch_id,module_code,access_level)
    values ('${CLERK}','${BRANCH_ID}','reports','write')`);

  await asUser(db, CLERK);
  assert.equal(await level(db, 'reports.view'), 'read');
  assert.equal(await level(db, 'reports.export'), 'write', 'module write covers the new export action');

  await asUser(db, OWNER);
  assert.equal(await level(db, 'reports.view'), 'read');
  assert.equal(await level(db, 'reports.export'), 'none', 'a role that only reads reports cannot export them');
});
