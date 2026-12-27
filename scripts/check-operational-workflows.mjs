import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const financialServices = readFileSync("src/lib/financialReports.ts", "utf8");
const treasury = readFileSync("src/modules/treasury/TreasuryPage.tsx", "utf8");

// Bank reconciliation must only offer posted entries for the same bank,
// currency and statement cutoff; draft/unposted items are never matchable.
assert.ok(
  treasury.includes('.from("cash_documents").select("id,document_number,document_date,document_type,party_id,payment_method,cash_box_id,bank_account_id,currency_code,exchange_rate,amount,reference_number,notes,status,journal_id,posted_at,production_order_id,subcontract_job_id").eq("branch_id",scope.branchId).eq("status","posted").eq("bank_account_id",activeRecon.bank_account_id).eq("currency_code",reconBank?.currency_code||"").lte("document_date",activeRecon.statement_date)'),
  "Reconciliation candidates must be fetched server-side for the selected bank/currency and statement date"
);
assert.ok(
  treasury.includes('.from("cash_transfers").select("id,transfer_number,transfer_date,source_type,source_cash_box_id,source_bank_account_id,source_wallet_account_id,destination_type,destination_cash_box_id,destination_bank_account_id,destination_wallet_account_id,currency_code,exchange_rate,amount,reference_number,notes,status,journal_id").eq("branch_id",scope.branchId).eq("status","posted").eq("currency_code",reconBank?.currency_code||"").lte("transfer_date",activeRecon.statement_date).or('),
  "Reconciliation candidates must include only server-filtered posted transfers for the selected bank and cutoff"
);
for (const rpc of [
  "create_bank_reconciliation",
  "add_bank_reconciliation_line",
  "match_bank_reconciliation_line",
  "match_bank_reconciliation_transfer_line",
  "complete_bank_reconciliation"
]) {
  assert.ok(treasury.includes(rpc), "Missing bank reconciliation RPC integration: " + rpc);
}
assert.ok(
  treasury.includes('activeReconLines.some(x=>!x.matched)'),
  "The UI must prevent completion while any statement line remains unmatched"
);
assert.ok(
  treasury.includes('activeRecon.status==="draft"'),
  "Only draft reconciliations may expose line editing and completion actions"
);
assert.ok(
  treasury.includes('!line.matched'),
  "Already matched statement lines must not expose another matching action"
);
assert.ok(
  treasury.includes("أضف سطور كشف البنك") &&
  treasury.includes("Add bank statement lines"),
  "Bank reconciliation guidance must describe the implemented workflow in Arabic and English"
);
assert.ok(
  !treasury.includes("سيتم استكمال مطابقة كشوف البنك") &&
  !treasury.includes("will be completed in the next phase"),
  "Obsolete placeholder guidance must not return"
);


const internalProduction = readFileSync("src/modules/production/InternalProductionPage.tsx", "utf8");
const subcontracting = readFileSync("src/modules/production/SubcontractingPage.tsx", "utf8");
const stages = readFileSync("src/modules/production/ProductionStagesPage.tsx", "utf8");
const app = readFileSync("src/App.tsx", "utf8");
const accounting = readFileSync("src/modules/accounting/AccountingPage.tsx", "utf8");

assert.ok(
  stages.includes('const requiresDispatchWarehouse=(op:Operation)=>!op.subcontract_job_id||operations.some(x=>x.subcontract_job_id===op.subcontract_job_id&&x.sequence_no<op.sequence_no)'),
  "The first subcontract external stage must transfer directly from the primary subcontractor; only later stages require a source warehouse"
);
assert.ok(
  stages.includes('p_warehouse_id:needsWarehouse?sendDraft.warehouse_id:null'),
  "First subcontract stage dispatch must send a NULL warehouse; later stages must send the selected WIP warehouse"
);
assert.ok(
  stages.includes('(needsWarehouse&&!sendDraft.warehouse_id)'),
  "Dispatch UI must not require a warehouse for the first subcontract stage"
);


for (const rpc of [
  "create_bom_with_variant",
  "create_production_order_with_variant",
  "release_production_order",
  "issue_production_materials_selected",
  "add_production_cost",
  "receive_production_output"
]) {
  assert.ok(internalProduction.includes('"'+rpc+'"'), "Missing internal production RPC integration: " + rpc);
}
for (const rpc of [
  "create_subcontract_job_with_variant",
  "dispatch_subcontract_materials",
  "add_subcontract_job_cost",
  "receive_subcontract_output"
]) {
  assert.ok(subcontracting.includes('"'+rpc+'"'), "Missing subcontracting RPC integration: " + rpc);
}
for (const rpc of [
  "create_financial_period",
  "create_journal_draft",
  "close_financial_period",
  "post_journal",
  "reverse_journal"
]) {
  assert.ok(accounting.includes('"'+rpc+'"'), "Missing accounting RPC integration: " + rpc);
}
assert.ok(internalProduction.includes("accepted") && internalProduction.includes("rejected"), "Internal production UI must distinguish accepted and rejected output");
assert.ok(subcontracting.includes("accepted") && subcontracting.includes("rejected"), "Subcontracting UI must distinguish accepted and rejected output");
assert.ok(!internalProduction.includes("record_production_material_usage"), "Internal production UI must not require manual material usage recording (full issue capitalizes cost)");
assert.ok(!subcontracting.includes("record_subcontract_material_usage"), "Subcontracting UI must not require manual material usage recording (full dispatch capitalizes cost)");
assert.ok(internalProduction.includes('mats.some(m=>Number(m.planned_quantity)-Number(m.issued_quantity)>0.000001') || internalProduction.includes("Math.max(0,Number(m.planned_quantity)-Number(m.issued_quantity))"), "Internal production issue modal must derive from issued vs planned quantities");
assert.ok(subcontracting.includes("materialsRemaining=mats.some(m=>Number(m.sent_quantity)<Number(m.planned_quantity))"), "Subcontract dispatch availability must derive from sent vs planned quantities");
assert.ok(subcontracting.includes("physicalReceived=receiptRows.reduce((n,r)=>n+Number(r.received_quantity),0)"), "Physical subcontract receipts must come only from native receipt rows, not legacy accepted quantities");
assert.ok(subcontracting.includes("legacyUnposted"), "Legacy accepted subcontract jobs without stock receipts must be visibly distinguished");
assert.ok(subcontracting.includes("setCustodyError(c.error||cs.error"), "Optional custody view failures must not block the core subcontract job list");
assert.ok(!subcontracting.includes("if(c.error)throw c.error;if(cs.error)throw cs.error"), "Custody valuation/statement errors must remain isolated to their tabs");
assert.ok(app.includes('productionTab==="externalStages"?(has("production")||has("subcontracting"))'), "External stages tab must be valid under production or subcontracting module permission (there is no standalone externalStages module)");
assert.ok(!app.includes('has("externalStages")'), "External stages must not be validated against a non-existent externalStages module code (it resets the tab immediately)");
assert.ok(app.includes('<VisitedPanel active={active==="manufacturing"&&productionTab==="externalStages"}>'), "External stages workspace must be mounted under the productionTab externalStages switch");
assert.ok(app.includes("<ProductionStagesPage") && app.includes('isActive={active==="manufacturing"&&productionTab==="externalStages"}'), "External stages workspace must only be active while its manufacturing tab is selected");
assert.ok(app.includes('productionTab==="externalStages"?"externalStages"'), "External stages page must still compute read-only state from production/subcontracting write levels");
console.log("Operational integration contract checks passed: internal production, subcontracting and general-ledger RPC wiring.");

console.log("Operational workflow contract checks passed: bank reconciliation UI guards and RPC wiring.");
console.log("Database-level permission, concurrency, balance and rollback tests remain mandatory before production.");

const custodyMigration = readFileSync("supabase/migrations/20261205150952_subcontract_custody_valuation.sql", "utf8");
const custodyRollforward = readFileSync("supabase/migrations/20261205151056_subcontract_custody_cost_rollforward.sql", "utf8");
const subcontractUi = readFileSync("src/modules/production/SubcontractingPage.tsx", "utf8");
const databaseTypes = readFileSync("src/lib/database.types.ts", "utf8");
for (const fragment of [
  "unit_cost numeric(20,6)",
  "total_cost numeric(20,4)",
  "private.set_subcontract_custody_valuation",
  "security_invoker = true",
  "public.subcontractor_custody_valuation"
]) {
  assert.ok(custodyMigration.toLowerCase().includes(fragment.toLowerCase()), "Missing subcontract custody valuation contract: " + fragment);
}
assert.ok(custodyRollforward.includes("sum(amount * exchange_rate)"), "External-stage job costs must roll forward into the next stage's unit cost");
assert.ok(subcontractUi.includes('from("subcontractor_custody_valuation")'), "Subcontracting UI must load external custody valuation");
assert.ok(subcontractUi.includes('activeTab==="custody"'), "Subcontracting UI must expose contractor custody valuation");
assert.ok(databaseTypes.includes("subcontractor_custody_valuation:"), "Generated database types must include custody valuation view");
console.log("Subcontractor custody valuation contract checks passed.");

const accountingReportMigration = readFileSync("supabase/migrations/20261205203400_accounting_financial_statements.sql", "utf8");
const accountingReportFix = readFileSync("supabase/migrations/20261205203402_accounting_report_branch_filter.sql", "utf8");
const accountingUi = readFileSync("src/modules/accounting/AccountingPage.tsx", "utf8");
for (const fragment of [
  "accounting_financial_statement",
  "security invoker",
  "private.has_permission('reports.view'",
  "income_statement",
  "balance_sheet",
  "current period profit"
]) {
  assert.ok(accountingReportMigration.toLowerCase().includes(fragment.toLowerCase()), "Missing financial statement contract: " + fragment);
}
assert.ok(accountingReportFix.includes("case when j.id is not null then jl.debit"), "Financial statement totals must exclude unposted and other-branch journal lines");
assert.ok(accountingUi.includes('financialReports.workspaceDisplay(') && financialServices.includes('"accounting_workspace_display"'), "Accounting UI must load reports through the protected RPC");
assert.ok(accountingUi.includes('tab==="reports"'), "Accounting UI must expose financial reports");
assert.ok(readFileSync("src/lib/database.types.ts", "utf8").includes("accounting_financial_statement:"), "Generated types must include the financial statement RPC");
console.log("Financial statement contract checks passed: trial balance, income statement and balance sheet.");

const costCenterMigration = readFileSync("supabase/migrations/20261205203404_accounting_cost_centers.sql", "utf8");
for (const fragment of [
  "public.cost_centers",
  "enable row level security",
  "private.has_permission('accounting.journal.create'",
  "cost_center_id uuid",
  "v_cost_center_id",
  "cost center is inactive or belongs to another branch"
]) {
  assert.ok(costCenterMigration.toLowerCase().includes(fragment.toLowerCase()), "Missing cost center control: " + fragment);
}
assert.ok(accountingUi.includes('from("cost_centers")'), "Accounting UI must load branch cost centers");
assert.ok(accountingUi.includes("cost_center_id:line.costCenterId||null"), "Journal draft payload must include the selected cost center");
assert.ok(accountingUi.includes('tab==="cost_centers"'), "Accounting UI must expose cost center management");
assert.ok(readFileSync("src/lib/database.types.ts", "utf8").includes("cost_centers:"), "Generated types must include cost centers");
console.log("Cost center workflow contract checks passed: branch-scoped CRUD and journal-line tagging.");

const costCenterReportMigration = readFileSync("supabase/migrations/20261205203405_accounting_cost_center_statement.sql", "utf8");
for (const fragment of [
  "accounting_cost_center_statement",
  "security invoker",
  "private.has_permission('reports.view'",
  "revenue_credit",
  "operating_cost_debit",
  "is_unallocated"
]) {
  assert.ok(costCenterReportMigration.toLowerCase().includes(fragment.toLowerCase()), "Missing cost center analysis contract: " + fragment);
}
assert.ok(accountingUi.includes('financialReports.costCenterDisplay(') && financialServices.includes('"accounting_cost_center_display"'), "Accounting UI must load cost center analysis");
assert.ok(accountingUi.includes('reportType==="cost_center"'), "Financial reports UI must expose cost center analysis");
assert.ok(readFileSync("src/lib/database.types.ts", "utf8").includes("accounting_cost_center_statement:"), "Generated types must include cost center analysis RPC");
console.log("Cost center profitability report contract checks passed.");


const treasuryBalanceGuard = readFileSync("supabase/migrations/20261205170548_treasury_transfer_balance_guard.sql", "utf8");
for (const fragment of [
  "pg_advisory_xact_lock",
  "treasury-source:",
  "sum((jl.debit-jl.credit)/nullif(jl.exchange_rate,0))",
  "Insufficient source balance",
  "status='posted'",
  "for update"
]) {
  assert.ok(treasuryBalanceGuard.toLowerCase().includes(fragment.toLowerCase()), "Missing treasury source-balance guard: " + fragment);
}
console.log("Treasury transfer safety contract checks passed: source ledger balance, FX normalization and serialized posting.");

const treasuryAccountGuard = readFileSync("supabase/migrations/20261205174615_validate_treasury_gl_account_mapping.sql", "utf8");
for (const fragment of [
  "private.validate_treasury_gl_account_mapping",
  "before insert or update of branch_id, gl_account_id",
  "allow_posting",
  "account_type <> 'asset'",
  "v_account.account_code not like '10%' and v_account.account_code not like '11%'"
]) {
  assert.ok(treasuryAccountGuard.toLowerCase().includes(fragment.toLowerCase()), "Missing treasury GL mapping guard: " + fragment);
}
assert.ok(treasury.includes("a.is_active&&a.allow_posting&&a.account_type===\"asset\""), "Treasury UI must only offer active posting asset accounts");
assert.ok(treasury.includes("isValidTreasuryGlAccount(cashDraft.gl_account_id)") && treasury.includes("isValidTreasuryGlAccount(bankDraft.gl_account_id)"), "Treasury UI must validate GL mappings when saving cash/bank accounts");
assert.ok(!treasury.includes('{!isValidTreasuryGlAccount(x.gl_account_id)&&<span className="stock-pill">{t.invalidGlAccount}</span>}'), "Treasury tables must not show invalid-GL pills on rows");
console.log("Treasury GL mapping contract checks passed: active posting asset accounts only, enforced by database trigger and UI.");


const sharedTreasuryGuard = readFileSync("supabase/migrations/20261205170908_shared_treasury_source_balance_guard.sql", "utf8");
for (const fragment of [
  "private.assert_treasury_source_balance",
  "private.post_cash_document_impl(uuid)",
  "private.hr_post_payroll_disbursement_impl(uuid)",
  "pg_advisory_xact_lock",
  "jsonb_array_elements(v_lines)",
  "Insufficient source balance"
]) {
  assert.ok(sharedTreasuryGuard.toLowerCase().includes(fragment.toLowerCase()), "Missing shared treasury outflow protection: " + fragment);
}
console.log("Shared treasury outflow contract checks passed: multi-tender vouchers and payroll disbursements use the same source-account lock.");


const cashFlowMigration = readFileSync("supabase/migrations/20261205171213_accounting_cash_flow_reporting.sql", "utf8");
for (const fragment of [
  "cash_flow_category",
  "accounting_set_cash_flow_category",
  "accounting_cash_flow_statement",
  "security invoker",
  "private.has_permission('reports.view'",
  "cash_accounts",
  "unclassified",
  "excluded"
]) {
  assert.ok(cashFlowMigration.toLowerCase().includes(fragment.toLowerCase()), "Missing cash flow reporting contract: " + fragment);
}
assert.ok(accountingUi.includes('financialReports.accountingCashDisplay(') && financialServices.includes('"accounting_cash_flow_display"'), "Accounting UI must load the direct cash flow statement through the protected RPC");
assert.ok(accountingUi.includes('rpc("accounting_set_cash_flow_category"'), "Cash flow account classification must use the protected RPC");
assert.ok(accountingUi.includes('value="cash_flow"'), "Financial reports UI must expose the cash flow statement");
const cashDisplaySql=readFileSync("supabase/migrations/20261220113052_accounting_cash_flow_and_journal_display.sql","utf8");
assert.ok(accountingUi.includes("cashMetrics.inflow") && cashDisplaySql.includes("cash_flow_category<>'excluded'"), "Excluded accounts must not affect cash flow totals");
assert.ok(databaseTypes.includes("accounting_cash_flow_statement:"), "Generated types must include cash flow report RPC");
assert.ok(databaseTypes.includes("cash_flow_category: string"), "Generated types must include account cash flow classification");
console.log("Cash flow statement contract checks passed: cash/bank counterpart mapping, account classification, branch permission and UI integration.");


const cashFlowSecurityFix = readFileSync("supabase/migrations/20261205171654_harden_cash_flow_category_rpc.sql", "utf8");
assert.ok(cashFlowSecurityFix.includes("security invoker"), "Public cash flow classification RPC must use SECURITY INVOKER");
assert.ok(cashFlowSecurityFix.includes("private.accounting_set_cash_flow_category_impl"), "Audited classification write must be isolated in a private implementation");
assert.ok(cashFlowSecurityFix.includes("private.has_permission('accounting.manage'"), "Private classification implementation must enforce accounting management permission");
assert.ok(cashFlowSecurityFix.includes("revoke all on function public.accounting_set_cash_flow_category"), "Public execute grants must be explicit");
console.log("Cash flow classification security contract checks passed: public invoker wrapper and permission-checked private implementation.");


const custodyStatementMigration = readFileSync("supabase/migrations/20261205172848_subcontractor_custody_statement.sql", "utf8");
for (const fragment of [
  "public.subcontractor_custody_statement",
  "security_invoker = true",
  "signed_custody_quantity",
  "signed_custody_value",
  "source_party_name_ar",
  "destination_party_name_ar",
  "accepted_quantity",
  "rejected_quantity"
]) {
  assert.ok(custodyStatementMigration.toLowerCase().includes(fragment.toLowerCase()), "Missing subcontractor custody statement contract: " + fragment);
}
assert.ok(subcontractUi.includes('from("subcontractor_custody_statement")'), "Subcontracting UI must load detailed custody movements from the protected view");
assert.ok(subcontractUi.includes('activeTab==="statement"'), "Subcontracting UI must expose the detailed custody statement tab");
assert.ok(databaseTypes.includes("subcontractor_custody_statement:"), "Generated types must include the detailed custody statement view");
console.log("Subcontractor custody statement contracts passed: detailed source/destination movement trail, value, acceptance/rejection and UI wiring.");

const purchaseInvoiceUi = readFileSync("src/modules/trading/PurchaseInvoicePage.tsx", "utf8");
assert.ok(purchaseInvoiceUi.includes("Supplier invoice total must be positive") === false, "Database error text should not leak as a UI placeholder");
assert.ok(purchaseInvoiceUi.includes("invoiceNetTotal<=0"), "Purchase invoice UI must reject zero or negative net totals before calling the database");
assert.ok(purchaseInvoiceUi.includes("إجمالي الفاتورة بعد الخصم يجب أن يكون أكبر من صفر"), "Purchase invoice zero-total validation must be actionable in Arabic");
assert.ok(purchaseInvoiceUi.includes('from("inventory_valuation").select("product_id,warehouse_id,quantity_on_hand")'), "Purchase item selector must load warehouse-specific stock");
assert.ok(purchaseInvoiceUi.includes("warehouseProducts.map(p=>"), "Purchase item choices must list every active item regardless of the selected warehouse");
assert.ok(purchaseInvoiceUi.includes("create_product_for_warehouse"), "New purchase materials must be created against the selected warehouse");
console.log("Purchase invoice acceptance contracts passed: positive net total, Arabic validation, all-warehouse item selection and new material creation.");

const productsPage = readFileSync("src/modules/products/ProductsPage.tsx", "utf8");
const partiesPage = readFileSync("src/modules/parties/PartiesPage.tsx", "utf8");
assert.ok(productsPage.includes("DateRangeFilter") && productsPage.includes('productQuery.gte("created_at"'), "Product catalog must filter by creation date");
assert.ok(partiesPage.includes("DateRangeFilter") && partiesPage.includes("p.created_at.slice(0,10)"), "Party directory must filter by creation date");

const reportsPage = readFileSync("src/modules/reports/ReportsPage.tsx", "utf8");
const reportPeriodRow = reportsPage.match(/<div className="period-filter-actions" dir="ltr">([\s\S]*?)<\/div>/)?.[1] || "";
const reportActionOrder = [
  'className="catalog-button export-excel-button"',
  "onClick={clearPeriod}",
  'periodType==="custom"',
  'periodType==="year"',
  'periodType==="month"',
  'periodType==="week"',
  'periodType==="today"'
];
let previousActionIndex = -1;
for (const action of reportActionOrder) {
  const actionIndex = reportPeriodRow.indexOf(action);
  assert.ok(actionIndex > previousActionIndex, "Arabic reports action row must preserve left-to-right order: Export, Clear, Custom, Year, Month, Week, Today");
  previousActionIndex = actionIndex;
}
assert.ok(/className="period-filter-actions" dir="ltr"/.test(reportsPage), "Reports period actions must be explicitly left-to-right regardless of Arabic RTL page direction");
console.log("Reports filter order contract passed: Export → Clear → Select period → Year → Month → Week → Today.");

const costCentersMigration = readFileSync("supabase/migrations/20261205203404_accounting_cost_centers.sql", "utf8");
for (const policy of ["cost_centers_select_branch", "cost_centers_insert_branch", "cost_centers_update_branch", "cost_centers_delete_branch"]) {
  assert.ok(costCentersMigration.includes(`drop policy if exists ${policy} on public.cost_centers`), `Cost center migration must safely recreate existing policy: ${policy}`);
}
for (const index of ["cost_centers_parent_branch_org_idx", "cost_centers_organization_id_idx", "cost_centers_created_by_idx"]) {
  assert.ok(costCentersMigration.includes(index), `Missing cost center foreign-key index: ${index}`);
}
assert.ok(costCentersMigration.includes("products_organization_product_kind_idx"), "Cost center migration must index the existing product type foreign key");
console.log("Cost center/product type migration contracts passed: repeatable policy setup and foreign-key indexes.");

const costCenterScopeFix = readFileSync("supabase/migrations/20261208140821_fix_cost_center_org_scope_rls.sql", "utf8");
assert.ok(costCenterScopeFix.includes("b.organization_id = cost_centers.organization_id"), "Cost center RLS must compare branch organization to the row organization explicitly");
assert.ok(!/b\.organization_id\s*=\s*organization_id/.test(costCenterScopeFix), "Cost center RLS must not use an ambiguous unqualified organization_id");
assert.ok(costCenterScopeFix.includes("create policy cost_centers_insert_branch") && costCenterScopeFix.includes("create policy cost_centers_update_branch"), "Cost center insert and update RLS policies must both enforce organization scope");
console.log("Cost center organization-scope RLS regression contract passed.");


const pdfUtility = readFileSync("src/lib/pdf.ts", "utf8");
for (const contract of ["application/pdf", "image/png", "canShare", "shareNavigator.share", "makePdf", "canvasJpeg", "image/jpeg"]) {
  assert.ok(pdfUtility.includes(contract), `PDF export utility is missing required file/share contract: ${contract}`);
}
const invoiceDocumentUtility = readFileSync("src/lib/invoiceDocument.ts", "utf8");
assert.ok(invoiceDocumentUtility.includes("shareElementAsPdf(element, filename)"), "Clean invoice document must share the real PDF file through the shared utility");
assert.ok(invoiceDocumentUtility.includes("shareElementAsImage(element, filename)"), "Clean invoice document must offer an image share with the same layout");
for (const path of ["src/modules/trading/SalesInvoicePage.tsx", "src/modules/trading/PurchaseInvoicePage.tsx"]) {
  const page = readFileSync(path, "utf8");
  assert.ok(page.includes("shareInvoiceDocument("), `Document screen must provide real PDF file sharing: ${path}`);
  assert.ok(page.includes("ShareDocumentMenu"), `Document screen must expose a PDF/image share menu: ${path}`);
  assert.ok(page.includes("ShareDocumentFormat"), `Document screen must accept both PDF and image formats: ${path}`);
  assert.ok(page.includes("invoicePdfRef"), `Document screen must bind the document preview for PDF generation: ${path}`);
}
{
  const page = readFileSync("src/modules/treasury/TreasuryPage.tsx", "utf8");
  assert.ok(page.includes("shareInvoiceDocument("), "Document screen must provide real document file sharing: src/modules/treasury/TreasuryPage.tsx");
  assert.ok(page.includes("ShareDocumentMenu"), "Document screen must expose a PDF/image share menu: src/modules/treasury/TreasuryPage.tsx");
  assert.ok(page.includes("ShareDocumentFormat"), "Document screen must accept both PDF and image formats: src/modules/treasury/TreasuryPage.tsx");
  assert.ok(page.includes("voucherPdfRef"), "Document screen must bind the document preview for PDF generation: src/modules/treasury/TreasuryPage.tsx");
}
console.log("PDF file-sharing contracts passed: generated PDF Blob/File, Web Share file support and download fallback on sales, purchase and treasury screens.");

const wranglerConfig = readFileSync("wrangler.jsonc", "utf8");
assert.ok(/"previews"\s*:\s*\{\s*\}/.test(wranglerConfig), "Workers preview command requires a previews block in wrangler.jsonc");
console.log("Cloudflare preview configuration contract passed.");

const customFieldValidationMigration = readFileSync("supabase/migrations/20261207171000_fix_custom_field_value_validation.sql", "utf8");
assert.ok(
  /from public\.custom_field_definitions defs\s+where defs\.id=/.test(customFieldValidationMigration),
  "Custom field validation must use the same SQL alias for the definition lookup"
);
assert.ok(
  !/from public\.custom_field_definitions d\s+where defs\./.test(customFieldValidationMigration),
  "Custom field validation must not reference an undefined SQL alias"
);
console.log("Custom field validation migration contract passed: definition lookup alias is consistent.");

assert.ok(stages.includes("canWriteSubcontracting") && stages.includes("canWriteProduction"), "External stages must enforce separate production and subcontracting permissions.");
assert.ok(app.includes('allowedModules.includes("production")||allowedModules.includes("subcontracting")'), "Subcontracting-only users must be able to open external stages.");
assert.ok(stages.includes("p_warehouse_id:needsWarehouse?sendDraft.warehouse_id:null"), "External-stage dispatch must omit the warehouse for the first subcontract stage and send it for later stages or internal production.");
assert.ok(!stages.includes("شكري اسعد"), "External stage defaults must not hard-code a contractor.");
assert.ok(stages.includes("dispatchableQuantity(op)"), "Stage dispatch quantity must be capped by prior accepted output.");
assert.ok(stages.includes('!["in_progress","ready_to_receive"].includes(jobResult.data.status)'), "External subcontract stage dispatch must re-read and validate the parent job status before the RPC.");
assert.ok(databaseTypes.includes("create_external_subcontract_operation") && databaseTypes.includes("dispatch_subcontract_external_operation") && databaseTypes.includes("receive_subcontract_external_operation"), "External subcontract RPC typings must exist.");
assert.ok(stages.includes('contractor_id:draft.parent_type==="subcontract"&&row&&"subcontractor_id" in row'), "Selecting a subcontract job must default its own subcontractor as the stage provider (explicit pick only; no open-time preset).");
assert.ok(stages.includes('orders.filter(o=>["draft","released","in_progress"].includes(o.status))'), "Stage creation must not offer completed production orders.");
assert.ok(subcontracting.includes('parties.filter(p=>p.party_kind==="subcontractor")'), "Subcontract factory picker must only offer parties classified as factory/workshop.");
assert.ok(stages.includes('parties.filter(p=>p.party_kind==="subcontractor")') && stages.includes('x.party_kind==="subcontractor"'), "External stage contractor picker and default must only offer parties classified as factory/workshop.");
assert.ok(!subcontracting.includes('["subcontractor","supplier","both"]') && !stages.includes('["subcontractor","supplier","both"]'), "Manufacturing execution pickers must not offer customers or suppliers as contracted factories.");
const subcontractorKindMigration = readFileSync("supabase/migrations/20261212190000_subcontractor_party_kind_only.sql", "utf8");
assert.ok((subcontractorKindMigration.match(/party_kind='subcontractor'/g)||[]).length===3 && !subcontractorKindMigration.includes("party_kind in ('subcontractor','supplier','both')"), "Subcontract execution RPCs must accept only factory/workshop parties.");
const stageCostMigration = readFileSync("supabase/migrations/20261217090000_external_operation_stage_cost.sql", "utf8");
assert.match(stageCostMigration, /alter table public\.production_operations[\s\S]*stage_unit_cost numeric[\s\S]*stage_discount numeric[\s\S]*stage_currency_code char\(3\)[\s\S]*stage_exchange_rate numeric/, "External stages must persist planned stage cost, discount, currency and exchange rate on the operation.");
assert.match(stageCostMigration, /insert into public\.production_cost_entries[\s\S]*'outsourced_operation'[\s\S]*v_cost/, "Receiving an external production stage must post its stage cost share into production cost entries.");
assert.match(stageCostMigration, /insert into public\.subcontract_job_costs[\s\S]*'outsourced_operation'[\s\S]*v_cost/, "Receiving an external subcontract stage must post its stage cost share into subcontract job costs.");
assert.match(stageCostMigration, /p_cost_amount is null[\s\S]*stage_unit_cost/, "A receipt without an explicit cost must derive the batch share from the saved stage cost.");
assert.ok(stages.includes('p_stage_unit_cost:Number(draft.unit_cost)||0') && stages.includes('p_stage_discount:Number(draft.discount)||0'), "The external stage form must send the stage unit cost and discount to the create RPC.");
assert.ok(stages.includes('stage_unit_cost') && stages.includes('unit_cost:String(Number(op.stage_unit_cost||0))'), "Receiving a stage must prefill its cost fields from the saved stage cost.");
assert.ok(databaseTypes.includes("stage_unit_cost: number") && databaseTypes.includes("p_stage_unit_cost?: number"), "Generated database types must include external stage cost columns and RPC arguments.");
assert.ok(readFileSync("src/modules/production/SubcontractingPage.tsx", "utf8").includes("outsourced_operation:"), "Subcontract job cost labels must render outsourced stage costs added on receipt.");

// Manufacturing order wording (task: rename "أمر تعهيد" to "أمر تصنيع") and lump-sum cost entry.
assert.ok(subcontracting.includes('new:"أمر تصنيع جديد"') && subcontracting.includes('empty:"لا توجد أوامر تصنيع."'), "Subcontracting screens must present the visible document as a manufacturing order in Arabic.");
assert.ok(subcontracting.includes('new:"New Manufacturing Order"') && subcontracting.includes('empty:"No manufacturing orders found."'), "Subcontracting screens must present the visible document as a manufacturing order in English.");
assert.ok(!subcontracting.includes("أمر تعهيد") && !subcontracting.includes("أمر التعهيد"), "Visible subcontracting copy must not keep the obsolete custody-based document name.");
assert.ok(!stages.includes("تعهيد") && !treasury.includes("أمر تعهيد"), "Cross-screen cost-order labels must use manufacturing-order wording.");
assert.ok(
  subcontracting.includes('["in_progress","ready_to_receive","completed"].includes(j.status)&&<button type="button" className="catalog-button" disabled={subcontractingLocked} onClick={()=>void action(j.id,"cost")}'),
  "Manufacturing order details must expose lump-sum add-cost for in-progress, ready and completed jobs."
);
assert.ok(
  internalProduction.includes('["in_progress","ready_to_receive","completed"].includes(o.status)&&<button disabled={productionLocked} type="button" className="catalog-button" onClick={()=>void runAction(o.id,"cost")}'),
  "Production order details must expose lump-sum add-cost for in-progress, ready and completed orders."
);
assert.ok(subcontracting.includes("تُسجَّل التكلفة كمبلغ إجمالي") && internalProduction.includes("تُسجَّل التكلفة كمبلغ إجمالي"), "Lump-sum cost modals must explain that the amount is recorded like an external stage total.");
assert.ok(subcontracting.includes("{t.totalCost}<MoneyInput") && internalProduction.includes("{t.totalCost}<MoneyInput"), "Lump-sum cost modals must label the amount as total cost.");

// Full-cost helpers and net-value breakdown (internal production & subcontracting).
assert.ok(internalProduction.includes("orderMaterialsValue") && internalProduction.includes("orderAdditionalCostsTotal") && internalProduction.includes("orderReworkValue") && internalProduction.includes("orderCostTotal"), "Internal production must compute net materials value, additional costs, rework value and full order cost total");
assert.ok(subcontracting.includes("jobMaterialsValue") && subcontracting.includes("jobAdditionalCostsTotal") && subcontracting.includes("jobReworkValue") && subcontracting.includes("jobCostTotal"), "Subcontracting must compute net sent materials value, additional costs, rework value and full job cost total");
assert.ok(internalProduction.includes("materialsValue") && internalProduction.includes("additionalCosts") && internalProduction.includes("reworkValue") && internalProduction.includes("additionalCostsTotal") && internalProduction.includes("totalCost"), "Internal production translations must include full-cost labels");
assert.ok(subcontracting.includes("materialsValue") && subcontracting.includes("additionalCosts") && subcontracting.includes("reworkValue") && subcontracting.includes("additionalCostsTotal") && subcontracting.includes("totalCost"), "Subcontracting translations must include full-cost labels");
assert.ok(internalProduction.includes("Net Issued Value") && subcontracting.includes("Net Sent Value"), "Material line footers must show net issued/sent value");
console.log("Full-cost helpers and net-value breakdown contract checks passed.");

assert.ok(!subcontracting.includes("استيراد") && !stages.includes("استيراد"), "Subcontracting screens must not expose the prohibited wording.");

 
// SQLSTATE 22023 prevention: re-read parent/order, stage sequence and branch-scoped active warehouse before dispatch RPCs.
assert.ok(internalProduction.includes('select("id,status").eq("id",activeOrder).eq("organization_id",scope.organizationId).eq("branch_id",scope.branchId).maybeSingle()'), "Internal material issue must re-read the production order in the authenticated branch before RPC.");
assert.ok(internalProduction.includes('select("id").eq("id",warehouseId).eq("branch_id",scope.branchId).eq("is_active",true).maybeSingle()'), "Internal material issue must validate an active same-branch warehouse before RPC.");
assert.ok(subcontracting.includes('select("id,status").eq("id",activeJob).eq("organization_id",scope.organizationId).eq("branch_id",scope.branchId).maybeSingle()'), "Subcontract material dispatch must re-read the parent job in the authenticated branch before RPC.");
assert.ok(subcontracting.includes('select("id").eq("id",warehouseId).eq("branch_id",scope.branchId).eq("is_active",true).maybeSingle()'), "Subcontract material dispatch must validate an active same-branch warehouse before RPC.");
assert.ok(stages.includes("hasIncompletePriorStage(active)") && stages.includes("requiresDispatchWarehouse(active)"), "External stage dispatch must block incomplete prior stages and determine whether a warehouse is required.");
assert.ok(stages.includes("p_warehouse_id:needsWarehouse?sendDraft.warehouse_id:null"), "The first external subcontract stage must dispatch without a factory warehouse; later stages pass the selected warehouse.");


// Independent production reference requests must start together once their
// parent IDs are known; avoid serial waits for BOM lines and subcontract receipts.
assert.ok(
  internalProduction.includes("const [vr,pu,bl]=await Promise.all([") &&
  internalProduction.indexOf('from("bom_lines")') > internalProduction.indexOf("const [vr,pu,bl]=await Promise.all(["),
  "BOM lines must load in parallel with product variants and units after BOM/product IDs are available"
);
assert.ok(
  subcontracting.includes("const [vr,pu,r]=await Promise.all([") &&
  subcontracting.indexOf('from("subcontract_job_receipts")') > subcontracting.indexOf("const [vr,pu,r]=await Promise.all(["),
  "Subcontract receipts must load in parallel with product variants and units after job/product IDs are available"
);
console.log("Production reference-loading parallelism checks passed.");
