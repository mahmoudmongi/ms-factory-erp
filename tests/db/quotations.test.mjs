import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { asSuperuser, asUser, createTestDb, expectReject } from './harness.mjs';

const ORG = randomUUID();
const BRANCH = randomUUID();
const USER = randomUUID();
const PARTY = randomUUID();
const PRODUCT = randomUUID();
const WAREHOUSE = randomUUID();

async function openDb() {
  const db = await createTestDb();
  await asSuperuser(db);
  await db.exec(`
    insert into public.currencies(code,name_ar,name_en) values ('EGP','جنيه مصري','Egyptian Pound') on conflict (code) do nothing;
    insert into public.units_of_measure(code,name_ar,name_en) values ('piece','قطعة','Piece') on conflict (code) do nothing;
    insert into public.organizations(id,code,name_ar,name_en,base_currency)
      values ('${ORG}','QT-ORG','منشأة','Quotation Org','EGP');
    insert into public.branches(id,organization_id,code,name_ar,name_en)
      values ('${BRANCH}','${ORG}','QT-B','فرع','Quotation Branch');
    insert into auth.users(id,email) values ('${USER}','quotations@dbtest.local');
    insert into public.roles(code,name_ar,name_en) values ('quotation_writer','كاتب عروض','Quotation writer') on conflict (code) do nothing;
    insert into public.permissions(code,description_ar,description_en)
      values ('sales.create','إنشاء مبيعات','Create sales') on conflict (code) do nothing;
    insert into public.role_permissions(role_id,permission_id)
      select r.id,p.id from public.roles r cross join public.permissions p
      where r.code='quotation_writer' and p.code='sales.create' on conflict do nothing;
    insert into public.user_roles(user_id,role_id)
      select '${USER}'::uuid,r.id from public.roles r where r.code='quotation_writer';
    insert into public.user_branch_access(user_id,branch_id) values ('${USER}','${BRANCH}');
    insert into public.product_types(organization_id,code,name_ar,name_en,is_system)
      values ('${ORG}','finished_good','منتج تام','Finished good',true) on conflict (organization_id,code) do nothing;
    insert into public.products(id,organization_id,sku,name_ar,product_kind,base_unit)
      values ('${PRODUCT}','${ORG}','QT-P','منتج','finished_good','piece');
    insert into public.parties(id,organization_id,party_code,name_ar,name_en,party_kind,payment_terms_days)
      values ('${PARTY}','${ORG}','QT-C','عميل','Customer','customer',45);
    insert into public.warehouses(id,branch_id,code,name_ar,name_en,is_active,warehouse_type)
      values ('${WAREHOUSE}','${BRANCH}','QT-WH','مخزن','Warehouse',true,'finished_goods');
  `);
  return db;
}

function linePayload(quantity = 2, price = 100, discount = 0) {
  return JSON.stringify([{
    product_id: PRODUCT,
    variant_id: null,
    quantity,
    unit_price: price,
    discount_amount: discount,
    unit_code: 'piece',
    conversion_to_base: 1,
  }]);
}

async function createQuotation(db, number = 'QT-001', validDays = 30) {
  const { rows } = await db.query(`
    select public.create_quotation(
      '${ORG}','${BRANCH}','${PARTY}','${number}',current_date,current_date+${validDays},
      'EGP',1,'${linePayload()}'::jsonb,'quotation note'
    ) as id
  `);
  return rows[0].id;
}

test('quotations: anon cannot execute quotation RPCs', async () => {
  const db = await createTestDb();
  for (const signature of [
    'create_quotation(uuid,uuid,uuid,text,date,date,text,numeric,jsonb,text)',
    'update_quotation_draft(uuid,uuid,date,date,text,numeric,jsonb,text)',
    'cancel_quotation(uuid,text)',
    'convert_quotation_to_invoice(uuid,uuid,text)',
  ]) {
    const { rows } = await db.query(`select has_function_privilege('anon','public.${signature}','EXECUTE') as allowed`);
    assert.equal(rows[0].allowed, false, `anon must not execute ${signature}`);
  }
  await db.close();
});

test('quotations: create, edit and cancel keep the quotation draft-only', async () => {
  const db = await openDb();
  await asUser(db, USER);
  const id = await createQuotation(db);

  const header = (await db.query(`select document_type,status,valid_until=current_date+30 as valid_ok,party_id from public.documents where id='${id}'`)).rows[0];
  assert.equal(header.document_type, 'quotation');
  assert.equal(header.status, 'draft');
  assert.equal(header.valid_ok, true);
  assert.equal((await db.query(`select count(*)::int as n from public.document_lines where document_id='${id}'`)).rows[0].n, 1);
  assert.equal((await db.query(`select count(*)::int as n from public.stock_movements where source_document_id='${id}'`)).rows[0].n, 0);

  await db.query(`
    select public.update_quotation_draft('${id}','${PARTY}',current_date,current_date+10,'EGP',1,
      '${JSON.stringify([{ product_id: PRODUCT, quantity: 3, unit_price: 50, discount_amount: 10, unit_code: 'piece', conversion_to_base: 1 }])}'::jsonb,
      'edited')
  `);
  const edited = (await db.query(`select quantity,unit_price,discount_amount,line_total from public.document_lines where document_id='${id}'`)).rows[0];
  assert.equal(Number(edited.quantity), 3);
  assert.equal(Number(edited.line_total), 140);
  assert.equal((await db.query(`select notes from public.documents where id='${id}'`)).rows[0].notes, 'edited');

  await db.query(`select public.cancel_quotation('${id}','customer declined')`);
  assert.equal((await db.query(`select status from public.documents where id='${id}'`)).rows[0].status, 'cancelled');
  await expectReject(
    () => db.query(`select public.convert_quotation_to_invoice('${id}','${WAREHOUSE}','SI-CANCELLED')`),
    'cancelled quotation conversion',
    '22023'
  );
  await db.close();
});

test('quotations: conversion creates a draft invoice, copies lines and applies party payment terms', async () => {
  const db = await openDb();
  await asUser(db, USER);
  const id = await createQuotation(db, 'QT-002', 20);

  const { rows } = await db.query(`select public.convert_quotation_to_invoice('${id}','${WAREHOUSE}','SI-FROM-QT') as invoice_id`);
  const invoiceId = rows[0].invoice_id;
  const invoice = (await db.query(`
    select document_type,status,due_date=current_date+45 as due_ok,tax_amount,party_id,currency_code
    from public.documents where id='${invoiceId}'
  `)).rows[0];
  assert.equal(invoice.document_type, 'sales_invoice');
  assert.equal(invoice.status, 'draft');
  assert.equal(Number(invoice.tax_amount), 0);
  assert.equal(invoice.party_id, PARTY);
  assert.equal(invoice.due_ok, true);
  assert.equal((await db.query(`select count(*)::int as n from public.document_lines where document_id='${invoiceId}'`)).rows[0].n, 1);
  assert.equal((await db.query(`select count(*)::int as n from public.stock_movements where source_document_id='${invoiceId}'`)).rows[0].n, 0);

  const quotation = (await db.query(`select status,converted_invoice_id from public.documents where id='${id}'`)).rows[0];
  assert.equal(quotation.status, 'converted');
  assert.equal(quotation.converted_invoice_id, invoiceId);

  await expectReject(
    () => db.query(`select public.convert_quotation_to_invoice('${id}','${WAREHOUSE}','SI-AGAIN')`),
    'double conversion',
    '22023'
  );
  await db.close();
});

test('quotations: expired quotations cannot be converted', async () => {
  const db = await openDb();
  await asUser(db, USER);
  const { rows } = await db.query(`
    select public.create_quotation(
      '${ORG}','${BRANCH}','${PARTY}','QT-OLD',current_date-10,current_date-1,
      'EGP',1,'${linePayload()}'::jsonb,null
    ) as id
  `);
  await expectReject(
    () => db.query(`select public.convert_quotation_to_invoice('${rows[0].id}','${WAREHOUSE}','SI-EXPIRED')`),
    'expired quotation conversion',
    '22023'
  );
  await db.close();
});
