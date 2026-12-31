import { readFileSync } from "node:fs";
import { strict as assert } from "node:assert";

// Clicking any cash box / bank account / e-wallet row must open its account
// statement: GL journal lines of the linked account (same source as trial
// balance and treasury balances — never a parallel treasury-only calc),
// posted journals only, with a filter row (period, direction, search).
const source = readFileSync("src/modules/treasury/TreasuryPage.tsx", "utf8");
const journalSource = readFileSync("src/lib/journalSource.ts", "utf8");

assert.match(source, /async function openAccountStatement\(/, "Account statement loader must exist");
const financialServices=readFileSync("src/lib/financialReports.ts","utf8");
assert.ok(source.includes("fetchAllRpc<any>(()=>financialReports.treasuryStatementDisplay(") && financialServices.includes('"treasury_statement_display"'), "Statement must page through the treasury service");
assert.doesNotMatch(source, /\.from\("journal_lines"\)\.select\("id,journal_id,debit,credit,description,currency_code,exchange_rate,party_id,journals!inner/, "Statement must not download raw journal_lines + embedded journals to aggregate in the browser");
assert.match(source, /journal_desc:l\.journal_description\|\|"",journal_kind:journalKindFromRow\(l\)/, "Statement must map the RPC journal header fields into the same row shape (desc/type)");
assert.match(source, /acctStmtRequestRef/, "Statement loader must guard against stale responses overwriting a newer account");
assert.ok(source.includes("financialReports.accountBalanceBefore(") && financialServices.includes('"account_balance_as_of"'), "Opening balance must use the shared account balance service");
const c3Migration = readFileSync("supabase/migrations/20261218090000_server_aggregation_c3.sql", "utf8");
assert.match(c3Migration, /create or replace function public\.treasury_account_statement\(/, "Server-side treasury statement RPC migration must exist");
assert.match(c3Migration, /language plpgsql stable security invoker set search_path = ''/, "Statement RPC must be security invoker with a pinned search_path");
assert.match(c3Migration, /and j\.branch_id = p_branch_id\s+and j\.status = 'posted'\s+and \(p_from is null or j\.journal_date >= p_from\)\s+and \(p_to is null or j\.journal_date <= p_to\)/, "Statement RPC must filter branch, posted status and period server-side");
assert.match(c3Migration, /case when coalesce\(jl\.exchange_rate, 0\) > 0 then jl\.debit \/ jl\.exchange_rate else 0 end/, "Statement RPC must convert base debit by exchange_rate like the old toCurrency helper");
assert.match(c3Migration, /has_any_permission\(array\['treasury\.view', 'treasury\.manage'\], p_branch_id\)/, "Statement RPC must require treasury read permission on the branch");
assert.match(c3Migration, /revoke all on function public\.treasury_account_statement\(uuid, uuid, date, date\) from public, anon;/, "Statement RPC must not be callable by anon");
assert.match(c3Migration, /grant execute on function public\.treasury_account_statement\(uuid, uuid, date, date\) to authenticated;/, "Statement RPC must be executable by authenticated");

for (const kind of ["cash", "bank", "wallet"]) {
  assert.match(source, new RegExp(`openAccountStatement\\("${kind}"`), `The ${kind} tab rows must open the account statement`);
}
assert.match(source, /className="clickable-document-row" tabIndex=\{0\} onClick=\{\(\)=>void openAccountStatement\("cash"/, "Cash rows must be clickable-document-rows opening the statement");
assert.match(source, /db\.from\("wallet_accounts"\)\.update/, "Wallet activate/deactivate must remain");
assert.match(source, /e\.stopPropagation\(\);setSaving\(true\);setError\(""\)/, "Wallet toggle must stop propagation so row click does not open the statement");

assert.match(source, /<DateRangeFilter key=\{acctFilterKey\} language=\{language\} onChange=\{\(from,to\)=>setAcctRange\(\{from,to\}\)\}\/>/, "Statement must have a period filter row (DateRangeFilter) with its own clear-period button");
assert.match(source, /acctDir/, "Statement must filter by direction (debit/credit/all)");
assert.match(source, /className="catalog-button clear-filters-button"/, "Statement filters must include the shared clear-filters button");
assert.match(source, /downloadExcelFile\("Account-Statement-/, "Statement must export Excel");
assert.match(source, /acctStmtRunning/, "Statement must show a running balance");
assert.match(source, /رصيد أول الفترة|Opening balance for the period/, "Statement must show the period opening balance when a from-date is set");

assert.match(source, /catalog-modal wide document-detail-modal/, "Statement must use the shared document-detail modal surface");
assert.match(source, /document-detail-meta/, "Statement must show the shared summary meta strip (opening/debit/credit/current)");
assert.doesNotMatch(source, /hideClear/, "Statement period filter must keep its own clear-period button (first in the period row)");
assert.match(source, /toggleJournalLines\(r\.journal_id\)/, "Clicking a statement row must expand that transaction's journal lines");
assert.match(source, /<th>\{fmt\(acctStmtFiltered\.reduce/, "Statement footer amounts must be proper th cells (bare spans under tr distort layout)");
assert.match(source, /className="catalog-filters register-filters acct-stmt-filters"/, "Statement filters must sit in ONE compact row (search + direction + clear + period) to save vertical space");
assert.doesNotMatch(source, /acct-stmt-filters" style=\{\{/, "Statement filter row layout must come from the scoped CSS class, not inline styles");
assert.doesNotMatch(source, /<DateRangeFilter key=\{acctFilterKey\} language=\{language\} hideClear/, "Statement period filter must expose its clear-period button");

assert.match(source, /useState<\{key:"date"\|"journal"\|"description"\|"type"\|"party"\|"debit"\|"credit"\|"balance";dir:"asc"\|"desc"\}>\(\{key:"date",dir:"desc"\}\)/, "Statement must default to newest-first (date desc)");
assert.match(source, /table-sort-trigger\$\{active\?" active":""\}/, "Statement headers must be clickable sort triggers like the registers");
assert.match(source, /acctSortTh\(t\.date,"date"\)/, "Statement date header must be sortable");
assert.match(source, /acctStmtRows\[acctStmtRows\.length-1\]/, "Statement footer balance must use the chronological last row, not display order");

assert.match(source, /\.eq\("journal_id",journalId\)\.order\("account_code"\)/, "Expanded journal lines loader must remain journal-scoped");
assert.match(source, /currency_code,exchange_rate"\)\.eq\("journal_id",journalId\)/, "Expanded journal lines must fetch exchange_rate");
assert.match(source, /Number\(line\.debit\)>0\?fmt\(Number\(line\.debit\)\/Number\(line\.exchange_rate\|\|1\),currency\)/, "Expanded journal lines must convert base amounts by exchange_rate like the statement");
assert.match(source, /<th>\{fmt\(journalLines\.reduce/, "Expanded journal lines footer amounts must be proper th cells");

assert.match(source, /fetchJournalSourceDetails/, "Statement must resolve source-document details (type/party) via the shared helper");
assert.match(source, /acctSortTh\(ar\?"النوع":"Type","type"\)/, "Statement must show the movement type column (receipt/payment/invoice/...)");
assert.match(source, /acctSortTh\(t\.party,"party"\)/, "Statement must show the party column");
assert.match(source, /data-allow-col-picker="true"/, "Statement table must opt in to the shared column chooser");
assert.match(source, /journalSourceLabel\(src\.kind,ar\)/, "Expanded journal panel must show the source movement type");

assert.doesNotMatch(source, /acct-opening-row/, "No opening-balance row inside the statement body (opening shows in the summary meta strip only)");
assert.doesNotMatch(source, /style=\{\{padding:"2px 5px",flex:"0 0 auto"\}\}/, "Clear-filters compact sizing must live in the scoped CSS class, not an inline style");
assert.doesNotMatch(source, /style=\{\{flex:"0 0 120px",minWidth:0,fontSize:11,padding:"3px 5px"\}\}/, "Direction select compact sizing must live in the scoped CSS class, not an inline style");
assert.match(source, /acct-stmt-filters/, "Statement filter row must carry the scoped class that wins over the wide-desktop grid rule");
assert.match(source, /const acctDescOf=\(r:any\)=>\{const s=acctStmtSources\.get\(r\.journal_id\);return \(s\?\.notes\|\|""\)\.trim\(\);\}/, "Statement البيان must show only the source document's own notes and stay blank when absent");

assert.match(source, /acct-stmt-table/, "Statement table must carry the scoped class keeping the date column compact");
assert.match(source, /className="acct-stmt-nowrap"/, "Statement date/journal cells must not wrap");
assert.match(source, /className="acct-stmt-amount"/, "Statement amount cells must use tabular numeric alignment");
// Mobile: the shared .catalog-filters > * rule forces 44% widths and crushed
// the period wrapper, pushing the chip row out of the clipped modal.
const styles = readFileSync("src/ux-polish.css", "utf8");
assert.match(styles, /\.acct-stmt-filters > \.acct-stmt-period \{ flex: 1 0 100% !important; min-width: 0 !important; \}/, "Statement period chips must take their own full-width row on phones (not a 44% squeezed wrapper)");
assert.match(styles, /\.acct-stmt-filters \{ flex-wrap: wrap !important; overflow-x: visible !important; \}/, "Statement filter row must wrap on phones so the period row is not clipped");
assert.match(styles, /\.acct-stmt-filters > select \{ flex: 0 0 120px !important; \}/, "Direction select must stay compact (120px) so the single filter row fits");
assert.match(styles, /\.acct-stmt-filters > button \{ flex: 0 0 auto !important; \}/, "Clear-filters button must stay compact so the single filter row fits");

// Source-document enrichment must not block the table, and it must target the
// tables that actually carry journal_id (documents has none).
assert.match(source, /if\(request===acctStmtRequestRef\.current\)setAcctStmtLoading\(false\);\s*\n\s*try\{\s*\n\s*const sources=await fetchJournalSourceDetails/, "Statement rows must render before source-document enrichment (never block the table behind 9 source queries)");
assert.doesNotMatch(journalSource, /from\("documents"\)\.select\("journal_id/, "Invoice sources must not query documents.journal_id (that column does not exist)");
assert.doesNotMatch(journalSource, /from\("invoice_register"\)\.select\("journal_id/, "Invoice sources must not page-scan invoice_register (its COALESCE journal join forces a full invoice scan per chunk)");
assert.match(journalSource, /from\("sales_invoices"\)\.select\("journal_id,document_id"\)/, "Invoice sources must walk the indexed sales_invoices.journal_id link");
assert.match(journalSource, /from\("purchase_invoices"\)\.select\("journal_id,document_id"\)/, "Invoice sources must walk the indexed purchase_invoices.journal_id link");
assert.match(journalSource, /Math\.max\(\(totals\.get\(link\.document_id\) \|\| 0\) - Number\(doc\.header_discount_amount \|\| 0\), 0\)/, "Invoice amount must mirror invoice_register (line totals minus header discount, clamped at zero)");
assert.match(journalSource, /\] = await Promise\.all\(\[/, "Source tables must load in parallel, not as a serial chain of per-chunk requests");
assert.match(journalSource, /for \(const list of \[cashDocs, transfers, invoices/, "Source priority must stay deterministic after parallel loading");

// Server-side period filtering requires the opening-balance RPC migration.
const asOfMigration = readFileSync("supabase/migrations/20261216140000_account_balance_as_of.sql", "utf8");
assert.match(asOfMigration, /create or replace function private\.account_balance_as_of_impl\(p_branch_id uuid,p_account_id uuid,p_before_date date\)/, "Opening-balance RPC implementation must exist");
assert.match(asOfMigration, /j\.status='posted' and jl\.account_id=p_account_id and j\.journal_date < p_before_date/, "Opening balance must count posted lines of that account strictly before the period start");
assert.match(asOfMigration, /\(jl\.debit-jl\.credit\)\/nullif\(jl\.exchange_rate,0\)/, "Opening balance must convert base amounts by exchange_rate exactly like get_treasury_balances");
assert.match(asOfMigration, /has_any_permission\(array\['treasury\.view','treasury\.manage'\],p_branch_id\)/, "Opening balance must require treasury read permission on the branch");
assert.match(asOfMigration, /revoke all on function public\.account_balance_as_of\(uuid,uuid,date\) from public,anon;/, "Opening-balance RPC must not be callable by anon");
assert.match(source, /const acctStmtOpening=acctRange\.from\?acctOpeningBase:0;/, "Statement opening balance must come from the RPC when a period is active");

console.log("Treasury account statement contracts passed.");
