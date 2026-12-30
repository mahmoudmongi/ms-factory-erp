#!/usr/bin/env node
/**
 * Links posted return documents to the journal entry that already moved the
 * party balance, so the account statement shows the return instead of the
 * journal and stops treating the document as unposted.
 *
 * Only an exact match is linked: same party, same signed control amount
 * (1200 credit for a sales return, 2100 debit for a purchase return), and one
 * single unlinked posted journal within LINK_WINDOW_DAYS of the document date.
 * Anything else is reported and left untouched — guessing the journal would
 * change what the ledger says.
 *
 * Test only. Demo: node supabase/repairs/link_returns_to_journals_20261230.mjs
 * Apply: node supabase/repairs/link_returns_to_journals_20261230.mjs --apply
 */
import pg from "pg";

const TEST_PROJECT_REF = "kgnucuzqiauufyiageez";
const LINK_WINDOW_DAYS = 180;
const apply = process.argv.includes("--apply");
const url = process.env.TEST_DATABASE_URL || "";
if (!url.includes(TEST_PROJECT_REF)) {
  console.error("Refusing to run: TEST_DATABASE_URL does not point at the Test project.");
  process.exit(1);
}

const db = new pg.Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
await db.connect();

const money = (value) => Number(value || 0).toFixed(2);
const unlinkedDocs = async () => (await db.query(`
  select d.id, d.party_id, d.organization_id, d.document_number, d.document_date, d.document_type,
         coalesce((select sum(line_total) from document_lines where document_id = d.id), 0)::numeric(18,2) amount,
         p.party_code, p.name_ar,
         case when d.document_type = 'sales_return' then -1 else 1 end sign
    from documents d join parties p on p.id = d.party_id
   where d.status = 'posted' and d.party_id is not null
     and coalesce((select journal_id from sales_invoices where document_id = d.id),
                  (select journal_id from purchase_invoices where document_id = d.id)) is null
   order by p.party_code, d.document_date`)).rows;

const partyBalances = async () => new Map((await db.query(`
  select l.party_id, sum(l.debit - l.credit)::numeric(18,2) net
    from journal_lines l join journals j on j.id = l.journal_id
   where j.status = 'posted' and l.account_code in ('1200','2100') and l.party_id is not null
   group by 1`)).rows.map((row) => [row.party_id, Number(row.net)]));

const before = await partyBalances();
const docs = await unlinkedDocs();
const linked = [], skipped = [];

for (const doc of docs) {
  const expected = doc.sign * Number(doc.amount);
  const candidates = (await db.query(`
    select j.id, j.journal_number, j.journal_date, j.description,
           sum(l.debit - l.credit)::numeric(18,2) net
      from journal_lines l join journals j on j.id = l.journal_id
     where l.party_id = $1 and l.account_code in ('1200','2100') and j.status = 'posted'
       and abs(j.journal_date - $2::date) <= $3
       and j.organization_id = $4
       and j.id not in (
         select journal_id from sales_invoices where journal_id is not null
         union select journal_id from purchase_invoices where journal_id is not null
         union select journal_id from cash_documents where journal_id is not null
         union select journal_id from sales_returns where journal_id is not null
         union select journal_id from purchase_returns where journal_id is not null)
     group by j.id, j.journal_number, j.journal_date, j.description
     having abs(sum(l.debit - l.credit) - $5::numeric) < 0.01
     order by abs(j.journal_date - $2::date)`,
    [doc.party_id, doc.document_date, LINK_WINDOW_DAYS, doc.organization_id, expected])).rows;

  if (candidates.length !== 1) {
    skipped.push({ doc, reason: candidates.length ? `${candidates.length} candidate journals` : "no journal with this amount" });
    continue;
  }
  const journal = candidates[0];
  const table = doc.document_type === "sales_return" ? "sales_returns" : "purchase_returns";
  const returnRow = (await db.query(`select id, total_amount::numeric(18,2) amount from ${table}
    where organization_id = $1 and return_number = $2 and journal_id is null`,
    [doc.organization_id, doc.document_number])).rows[0];
  if (!returnRow) {
    skipped.push({ doc, reason: `no unlinked ${table} row numbered ${doc.document_number}` });
    continue;
  }
  if (Math.abs(Number(returnRow.amount) - Number(doc.amount)) > 0.009) {
    skipped.push({ doc, reason: `document amount differs from ${table} amount` });
    continue;
  }
  const recordId = returnRow.id;
  linked.push({ doc, journal, table, recordId });
}

console.log(`Unlinked posted documents: ${docs.length}`);
for (const item of linked) {
  console.log(`LINK  ${item.doc.party_code} ${item.doc.document_number} ${String(item.doc.document_date).slice(0, 10)} ` +
    `${String(item.doc.document_type).padEnd(15)} ${money(item.doc.amount).padStart(11)} -> ${item.journal.journal_number} ` +
    `(${String(item.journal.journal_date).slice(0, 10)} «${String(item.journal.description || "").slice(0, 45)}»)`);
}
for (const item of skipped) {
  console.log(`SKIP  ${item.doc.party_code} ${item.doc.document_number} ${String(item.doc.document_date).slice(0, 10)} ` +
    `${String(item.doc.document_type).padEnd(15)} ${money(item.doc.amount).padStart(11)} — ${item.reason}`);
}

if (!apply) {
  console.log("\nDry run. Re-run with --apply to write the links.");
  await db.end();
  process.exit(0);
}

await db.query("begin");
for (const item of linked) {
  const updated = await db.query(`update ${item.table} set journal_id = $1 where id = $2 and journal_id is null`,
    [item.journal.id, item.recordId]);
  if (updated.rowCount !== 1) throw new Error(`Link failed for ${item.doc.document_number}`);
}
await db.query("commit");

const after = await partyBalances();
let drift = 0;
for (const [partyId, net] of before) if (Math.abs(net - (after.get(partyId) || 0)) > 0.005) drift++;
console.log(`\nLinked ${linked.length} document(s). Unlinked now: ${(await unlinkedDocs()).length}. Party balance drift: ${drift}`);
await db.end();
