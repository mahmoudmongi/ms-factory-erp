import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { asSuperuser, asUser, createTestDb } from './harness.mjs';

const PAYROLL_RPCS = [
  'hr_create_payroll_draft(uuid)',
  'hr_update_payroll_item(uuid,numeric,numeric,numeric,numeric)',
  'hr_approve_payroll(uuid)',
  'hr_post_payroll(uuid)',
  'hr_create_payroll_disbursement(uuid,date,text,uuid,uuid,text,numeric,numeric,text,text)',
  'hr_approve_payroll_disbursement(uuid)',
  'hr_post_payroll_disbursement(uuid)',
  'hr_cancel_payroll_disbursement(uuid)',
];

test('payroll: anon cannot execute payroll RPCs', async () => {
  const db = await createTestDb();
  for (const signature of PAYROLL_RPCS) {
    const { rows } = await db.query(`
      select has_function_privilege('anon', 'public.${signature}', 'EXECUTE') as allowed
    `);
    assert.equal(rows[0].allowed, false, `anon must not execute ${signature}`);
  }
  await db.close();
});

test('payroll: RLS is enabled on payroll tables', async () => {
  const db = await createTestDb();
  const { rows } = await db.query(`
    select c.relname from pg_class c
    join pg_namespace n on n.oid=c.relnamespace
    where n.nspname='public' and c.relkind='r'
      and c.relname in (
        'hr_payroll_periods','hr_payroll_items','hr_payroll_disbursements',
        'hr_employees','hr_attendance_penalty_policies'
      ) and not c.relrowsecurity
    order by c.relname
  `);
  assert.deepEqual(rows.map(r => r.relname), []);
  await db.close();
});

test('payroll posting allocates salary expense to cost centers (ACC-H13)', async () => {
  const db = await createTestDb();
  const ORG = randomUUID(); const BR = randomUUID(); const USER = randomUUID();
  const CC_PROD = randomUUID(); const CC_ADMIN = randomUUID(); const DEPT = randomUUID();
  const E1 = randomUUID(); const E2 = randomUUID(); const E3 = randomUUID(); const PERIOD = randomUUID();
  const acct = code => db.query(`select id from public.chart_of_accounts where organization_id='${ORG}' and account_code='${code}'`).then(r => r.rows[0].id);
  await asSuperuser(db);
  await db.exec(`
    insert into public.organizations(id,code,name_ar,name_en,base_currency)
    values ('${ORG}','HRTEST','اختبار رواتب','HR Test','EGP');
    insert into public.branches(id,organization_id,code,name_ar,name_en)
    values ('${BR}','${ORG}','A','فرع أ','Branch A');
    insert into auth.users(id,email) values ('${USER}','hr@dbtest.local');
    insert into public.roles(code,name_ar,name_en) values ('dbtest_hr','محاسب رواتب','HR Accountant')
    on conflict (code) do nothing;
    insert into public.role_permissions(role_id,permission_id)
    select r.id, p.id from public.roles r cross join public.permissions p
    where r.code='dbtest_hr' on conflict do nothing;
    insert into public.user_roles(user_id,role_id)
    select '${USER}', r.id from public.roles r where r.code='dbtest_hr';
    insert into public.user_branch_access(user_id,branch_id) values ('${USER}','${BR}');
    insert into public.chart_of_accounts(id,organization_id,account_code,name_ar,name_en,account_type,normal_balance)
    values (gen_random_uuid(),'${ORG}','6110','مصروفات رواتب','Salary Expense','expense','debit'),
           (gen_random_uuid(),'${ORG}','2220','رواتب مستحقة','Payroll Payable','liability','credit'),
           (gen_random_uuid(),'${ORG}','2230','خصومات مستحقة','Deductions Payable','liability','credit'),
           (gen_random_uuid(),'${ORG}','1250','سلف موظفين','Employee Advances','asset','debit');
    insert into public.financial_periods(organization_id,period_code,start_date,end_date,status)
    values ('${ORG}','HRTEST-2026-12','2026-12-01','2026-12-31','open');
    insert into public.cost_centers(id,organization_id,branch_id,code,name_ar,name_en)
    values ('${CC_PROD}','${ORG}','${BR}','PROD','إنتاج','Production'),
           ('${CC_ADMIN}','${ORG}','${BR}','ADMIN','إدارة','Admin');
    insert into public.hr_departments(id,organization_id,branch_id,code,name_ar,name_en,cost_center_id)
    values ('${DEPT}','${ORG}','${BR}','PROD-DEPT','قسم الإنتاج','Production Dept','${CC_PROD}');
    insert into public.hr_employees(id,organization_id,branch_id,employee_number,full_name_ar,department_id,hire_date,monthly_salary,currency_code,cost_center_id)
    values ('${E1}','${ORG}','${BR}','E01','موظف 1','${DEPT}','2026-01-01',5000,'EGP',null),
           ('${E2}','${ORG}','${BR}','E02','موظف 2','${DEPT}','2026-01-01',4000,'EGP','${CC_ADMIN}'),
           ('${E3}','${ORG}','${BR}','E03','موظف 3',null,'2026-01-01',2000,'EGP',null);
    insert into public.hr_payroll_periods(id,organization_id,branch_id,period_code,period_start,period_end,status)
    values ('${PERIOD}','${ORG}','${BR}','2026-12','2026-12-01','2026-12-31','approved');
    insert into public.hr_payroll_items(payroll_period_id,employee_id,base_salary,overtime_amount,bonus_amount,deduction_amount,advance_deduction,currency_code)
    values ('${PERIOD}','${E1}',5000,500,0,300,200,'EGP'),
           ('${PERIOD}','${E2}',4000,0,0,0,1000,'EGP'),
           ('${PERIOD}','${E3}',2000,0,0,200,0,'EGP');
  `);
  await asUser(db, USER);
  await db.exec(`select public.hr_post_payroll('${PERIOD}')`);
  await asSuperuser(db);
  const period = await db.query(`select status from public.hr_payroll_periods where id='${PERIOD}'`);
  assert.equal(period.rows[0].status, 'posted');
  const lines = await db.query(`
    select jl.account_code, jl.debit, jl.credit, jl.cost_center_id
    from public.journal_lines jl
    join public.hr_payroll_journals pj on pj.journal_id = jl.journal_id
    where pj.payroll_period_id = '${PERIOD}' order by jl.debit desc`);
  const debits = lines.rows.filter(r => r.account_code === '6110');
  assert.equal(debits.length, 3, 'one salary line per employee');
  const byAmount = amt => debits.find(r => Number(r.debit) === amt);
  assert.equal(byAmount(5500).cost_center_id, CC_PROD, 'department default center applies');
  assert.equal(byAmount(4000).cost_center_id, CC_ADMIN, 'employee override wins over department');
  assert.equal(byAmount(2000).cost_center_id, null, 'unmapped employee stays unallocated');
  const credit = code => Number(lines.rows.find(r => r.account_code === code).credit);
  assert.equal(credit('2220'), 9800);
  assert.equal(credit('2230'), 500);
  assert.equal(credit('1250'), 1200);
  const totalDr = lines.rows.reduce((s, r) => s + Number(r.debit), 0);
  const totalCr = lines.rows.reduce((s, r) => s + Number(r.credit), 0);
  assert.equal(totalDr, totalCr, 'payroll journal must balance');
  await db.close();
});
