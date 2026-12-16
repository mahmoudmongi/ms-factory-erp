import { readFileSync } from "node:fs";
import { strict as assert } from "node:assert";

// Clicking any cash box / bank account / e-wallet row must open its account
// statement: GL journal lines of the linked account (same source as trial
// balance and treasury balances — never a parallel treasury-only calc),
// posted journals only, with a filter row (period, direction, search).
const source = readFileSync("src/modules/treasury/TreasuryPage.tsx", "utf8");

assert.match(source, /async function openAccountStatement\(/, "Account statement loader must exist");
assert.match(source, /\.from\("journal_lines"\)\.select\("id,journal_id,debit,credit,description,currency_code,exchange_rate"\)\.eq\("account_id",glAccountId\)/, "Statement must read journal_lines (incl. exchange_rate) of the linked GL account");
assert.match(source, /const toCurrency=\(value:any,rate:any\)=>\{const r=Number\(rate\);return r>0\?Number\(value\|\|0\)\/r:0;\};/, "Statement amounts must convert base->account currency by exchange_rate, mirroring get_treasury_balances");
assert.match(source, /\.from\("journals"\)\.select\("id,journal_number,journal_date,description,status"\)\.eq\("branch_id",scope\.branchId\)/, "Statement journals must be branch-scoped like get_treasury_balances");
assert.match(source, /acctStmtRequestRef/, "Statement loader must guard against stale responses overwriting a newer account");
assert.match(source, /journalMap\.get\(l\.journal_id\)\?\.status==="posted"/, "Statement must include posted journals only");
assert.match(source, /fetchAllRows\(db\.from\("journal_lines"\)/, "Statement lines must page via fetchAllRows (no silent 1000-row cap)");

for (const kind of ["cash", "bank", "wallet"]) {
  assert.match(source, new RegExp(`openAccountStatement\\("${kind}"`), `The ${kind} tab rows must open the account statement`);
}
assert.match(source, /className="clickable-document-row" tabIndex=\{0\} onClick=\{\(\)=>void openAccountStatement\("cash"/, "Cash rows must be clickable-document-rows opening the statement");
assert.match(source, /db\.from\("wallet_accounts"\)\.update/, "Wallet activate/deactivate must remain");
assert.match(source, /e\.stopPropagation\(\);setSaving\(true\);setError\(""\)/, "Wallet toggle must stop propagation so row click does not open the statement");

assert.match(source, /<DateRangeFilter key=\{acctFilterKey\} language=\{language\} hideClear onChange=\{\(from,to\)=>setAcctRange\(\{from,to\}\)\}\/>/, "Statement must have a period filter row (DateRangeFilter, hideClear)");
assert.match(source, /acctDir/, "Statement must filter by direction (debit/credit/all)");
assert.match(source, /className="catalog-button clear-filters-button"/, "Statement filters must include the shared clear-filters button");
assert.match(source, /downloadExcelFile\("Account-Statement-/, "Statement must export Excel");
assert.match(source, /acctStmtRunning/, "Statement must show a running balance");
assert.match(source, /رصيد أول الفترة|Opening balance for the period/, "Statement must show the period opening balance when a from-date is set");

assert.match(source, /catalog-modal wide document-detail-modal/, "Statement must use the shared document-detail modal surface");
assert.match(source, /document-detail-meta/, "Statement must show the shared summary meta strip (opening/debit/credit/current)");
assert.match(source, /hideClear/, "Statement period filter must hide its own clear (the shared clear-filters button owns clearing)");
assert.match(source, /toggleJournalLines\(r\.journal_id\)/, "Clicking a statement row must expand that transaction's journal lines");
assert.match(source, /<th>\{fmt\(acctStmtFiltered\.reduce/, "Statement footer amounts must be proper th cells (bare spans under tr distort layout)");
assert.match(source, /className="catalog-filters register-filters" style=\{\{display:"grid",gridTemplateColumns:"repeat\(auto-fit,minmax\(160px,1fr\)\)",gap:10,marginBottom:12\}\}/, "Statement filters must use the shared register-filters grid pattern");
assert.match(source, /<DateRangeFilter key=\{acctFilterKey\} language=\{language\} hideClear/, "Statement period filter must sit in its own row like the registers");

assert.match(source, /useState<\{key:"date"\|"journal"\|"description"\|"debit"\|"credit"\|"balance";dir:"asc"\|"desc"\}>\(\{key:"date",dir:"desc"\}\)/, "Statement must default to newest-first (date desc)");
assert.match(source, /table-sort-trigger\$\{active\?" active":""\}/, "Statement headers must be clickable sort triggers like the registers");
assert.match(source, /acctSortTh\(t\.date,"date"\)/, "Statement date header must be sortable");
assert.match(source, /acctStmtRows\[acctStmtRows\.length-1\]/, "Statement footer balance must use the chronological last row, not display order");

assert.match(source, /\.eq\("journal_id",journalId\)\.order\("account_code"\)/, "Expanded journal lines loader must remain journal-scoped");
assert.match(source, /currency_code,exchange_rate"\)\.eq\("journal_id",journalId\)/, "Expanded journal lines must fetch exchange_rate");
assert.match(source, /Number\(line\.debit\)>0\?fmt\(Number\(line\.debit\)\/Number\(line\.exchange_rate\|\|1\),currency\)/, "Expanded journal lines must convert base amounts by exchange_rate like the statement");
assert.match(source, /<th>\{fmt\(journalLines\.reduce/, "Expanded journal lines footer amounts must be proper th cells");

console.log("Treasury account statement contracts passed.");
