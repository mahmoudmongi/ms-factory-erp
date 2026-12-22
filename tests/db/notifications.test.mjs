import test from 'node:test';
import assert from 'node:assert/strict';
import { ADMIN_ID, asUser, createTestDb, expectReject } from './harness.mjs';

const ORG = '11111111-1111-4111-8111-111111111111';
const BRANCH = '22222222-2222-4222-8222-222222222222';
const USER_A = '33333333-3333-4333-8333-333333333333';
const USER_B = '44444444-4444-4444-8444-444444444444';

test('notifications: recipients only see and read their own rows; only managers can send', async () => {
  const db = await createTestDb();
  await db.exec(`
    insert into auth.users(id,email) values
      ('${USER_A}','notification-a@dbtest.local'),
      ('${USER_B}','notification-b@dbtest.local');
    insert into public.profiles(id,display_name,preferred_language) values
      ('${USER_A}','Notification A','ar'),
      ('${USER_B}','Notification B','ar')
    on conflict (id) do nothing;
    insert into public.organizations(id,code,name_ar,name_en) values
      ('${ORG}','NOTIF','إشعارات','Notifications');
    insert into public.branches(id,organization_id,code,name_ar,name_en) values
      ('${BRANCH}','${ORG}','NB','فرع الإشعارات','Notifications Branch');
    insert into public.user_branch_access(user_id,branch_id) values
      ('${USER_A}','${BRANCH}'),('${USER_B}','${BRANCH}'),('${ADMIN_ID}','${BRANCH}');
  `);

  await db.query(`
    select private.notify_users(
      array['${USER_A}'::uuid, '${USER_B}'::uuid],
      '${ORG}'::uuid, '${BRANCH}'::uuid, 'system', 'info',
      'عنوان', 'Title', null, null, null, null, null, 'notification-test:1', null
    )
  `);

  await asUser(db, USER_A);
  const aRows = (await db.query(`select id,user_id,read_at from public.notifications order by created_at`)).rows;
  assert.equal(aRows.length, 1);
  assert.equal(aRows[0].user_id, USER_A);
  await db.query(`select public.notifications_mark_read('${aRows[0].id}')`);
  assert.ok((await db.query(`select read_at from public.notifications where id='${aRows[0].id}'`)).rows[0].read_at);

  await asUser(db, USER_B);
  const bRows = (await db.query(`select id,user_id,read_at from public.notifications order by created_at`)).rows;
  assert.equal(bRows.length, 1);
  assert.equal(bRows[0].user_id, USER_B);
  assert.equal(bRows[0].read_at, null, 'marking A read must not touch B');

  await asUser(db, USER_A);
  await expectReject(
    () => db.query(`select public.notifications_send('${ORG}','${BRANCH}','x','x',null,null,null,null)`),
    'plain user cannot broadcast',
    '42501'
  );

  await asUser(db, ADMIN_ID);
  await db.query(`select public.notifications_send('${ORG}','${BRANCH}','رسالة إدارية','Admin message','نص','Body',null,'${USER_B}')`);
  await asUser(db, USER_B);
  const sent = (await db.query(`select title_ar,read_at from public.notifications where user_id='${USER_B}' order by created_at desc`)).rows;
  assert.equal(sent[0].title_ar, 'رسالة إدارية');
  assert.equal(sent[0].read_at, null);

  await db.close();
});
