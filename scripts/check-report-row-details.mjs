import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const reports = readFileSync("src/modules/reports/ReportsPage.tsx", "utf8");
const styles = readFileSync("src/styles.css", "utf8");
const reportSource = readFileSync("src/lib/reportSource.ts", "utf8");
const app = readFileSync("src/App.tsx", "utf8");
const trading = readFileSync("src/modules/trading/TradingPage.tsx", "utf8");
const returns = readFileSync("src/modules/trading/ReturnsPage.tsx", "utf8");
const treasury = readFileSync("src/modules/treasury/TreasuryPage.tsx", "utf8");
const internalProduction = readFileSync("src/modules/production/InternalProductionPage.tsx", "utf8");
const subcontracting = readFileSync("src/modules/production/SubcontractingPage.tsx", "utf8");
const production = readFileSync("src/modules/production/ProductionPage.tsx", "utf8");
const hr = readFileSync("src/modules/hr/HRPage.tsx", "utf8");
const sourceDetail = readFileSync("src/components/ReportSourceDetail.tsx", "utf8");

// Every report row (all 23 reports share renderReportRow) must resolve its
// source document: clicking/activating a document-backed row opens that source
// document directly, while rows without a single source document open the
// details dialog. Nested account drill and source links keep their own actions
// without triggering the row activation.
assert.match(reports, /const renderReportRow=\(row:Row\)=>\{const rowSource=resolveReportSource\(report,row\);const canOpenSource=!!rowSource;const activateRow=\(\)=>\{if\(canOpenSource\)openSourceTarget\(rowSource!\);else setDetailRow\(row\);\};return <tr key=\{row\.id\} className="clickable-document-row report-detail-row" tabIndex=\{0\} onClick=\{activateRow\}/, "Report rows must resolve their source document and open it directly on click.");
assert.match(reports, /onKeyDown=\{e=>\{if\(e\.target!==e\.currentTarget\)return;if\(e\.key==="Enter"\|\|e\.key===" "\)\{e\.preventDefault\(\);activateRow\(\);\}\}\} aria-label=\{\(canOpenSource\?t\.openSourceDocument:t\.rowDetails\)\+": "\+cells\(row\)\[0\]\}/, "Report rows must activate on Enter or Space without hijacking nested controls, with a label reflecting the action.");
assert.match(reports, /onClick=\{e=>\{e\.stopPropagation\(\);void openAccountDrill\(row\);\}\} onKeyDown=\{e=>e\.stopPropagation\(\)\}/, "Account drill button must stop propagation so it does not open row details.");
assert.match(reports, /className="table-sort-trigger report-account-link report-source-link" title=\{t\.openSourceDocument\+": "\+reportSourceKindLabel\(rowSource!\.kind,ar\)\} onClick=\{e=>\{e\.stopPropagation\(\);openSourceTarget\(rowSource!\);\}\} onKeyDown=\{e=>e\.stopPropagation\(\)\}/, "Source document cell link must open the source document without triggering row details.");
assert.match(reports, /:visibleRows\.map\(renderReportRow\)/, "The report table must render every visible row through renderReportRow.");
assert.match(reports, /\.\.\.rows\.map\(renderReportRow\)/, "Income-statement section rows must also open row details.");

// Source-document resolution: only document-backed report rows resolve; aging
// and allocation rows reuse invoice ids; returns encode their kind in the id;
// aggregate rows have no single source document.
assert.match(reportSource, /export type ReportSourceKind =[\s\S]*"sales_invoice"[\s\S]*"purchase_invoice"[\s\S]*"sales_return"[\s\S]*"purchase_return"[\s\S]*"cash_document"[\s\S]*"production_order"[\s\S]*"subcontract_job"[\s\S]*"payroll_period"/, "Report source kinds must cover invoices, returns, vouchers, production orders, subcontract jobs and payroll periods.");
for (const reportName of ["sales", "arAging", "invoiceAllocations"]) {
  assert.ok(reportSource.includes(`case "${reportName}":`), `${reportName} rows must resolve to their source invoice.`);
}
for (const reportName of ["purchases", "apAging"]) {
  assert.ok(reportSource.includes(`case "${reportName}":`), `${reportName} rows must resolve to their source invoice.`);
}
assert.match(reportSource, /case "returns":[\s\S]*raw\.startsWith\("sales-"\)[\s\S]*raw\.startsWith\("purchase-"\)/, "Return rows must resolve sales/purchase return ids from the encoded row id.");
assert.match(reportSource, /case "treasury":\s*return \{ kind: "cash_document", id: raw \};/, "Treasury rows must resolve to their cash document.");
assert.match(reportSource, /case "production":\s*return \{ kind: "production_order", id: raw \};/, "Production rows must resolve to their production order.");
assert.match(reportSource, /case "subcontracting":\s*return \{ kind: "subcontract_job", id: raw \};/, "Subcontracting rows must resolve to their subcontract job.");
assert.match(reportSource, /case "payroll": \{[\s\S]*raw\.split\("\|"\)\[0\][\s\S]*kind: "payroll_period"/, "Payroll rows must resolve the payroll period id from the composite row id.");
assert.match(reportSource, /default:\s*return null;/, "Aggregate reports without a single source document must resolve to null.");

// Details dialog: reusable document-detail pattern, explicit close text, Escape
// and backdrop dismissal, all column labels/values from the active report.
assert.match(reports, /\{detailRow&&<div className="modal-backdrop" role="presentation" onMouseDown=\{e=>\{if\(e\.target===e\.currentTarget\)setDetailRow\(null\);\}\}>/, "Row details must open in a dismissible modal dialog.");
assert.match(reports, /className="catalog-modal wide document-detail-modal report-row-detail-modal" role="dialog" aria-modal="true"/, "Row details must reuse the wide document detail dialog shell.");
assert.match(reports, /headers\.map\(\(h,i\)=>\{const value=cells\(detailRow\)\[i\];return <div key=\{h\+i\}><small>\{h\}<\/small><strong>\{value\}<\/strong><\/div>;\}\)/, "Row details must show every report column label and formatted value.");
assert.match(reports, /onClick=\{\(\)=>setDetailRow\(null\)\}>\{t\.close\}<\/button>/, "Row details close button must use explicit text, not an icon only.");
assert.match(reports, /if\(event\.key==="Escape"\)setDetailRow\(null\)/, "Escape must close the row details dialog.");
assert.match(reports, /rowDetails:"تفاصيل الصف",close:"إغلاق",rowDetailsHint:"اضغط على أي صف لعرض كل قيمه"/, "Arabic row-details labels must be present.");
assert.match(reports, /rowDetails:"Row details",close:"Close",rowDetailsHint:"Click any row to view all of its values"/, "English row-details labels must be present.");
assert.match(reports, /className="field-hint report-row-hint">\{t\.rowDetailsHint\}/, "Reports must show a short hint that rows open details.");
assert.match(reports, /const detailSourceTarget=detailRow\?resolveReportSource\(report,detailRow\):null;/, "Row details modal must resolve the same source document.");
assert.match(reports, /\{detailSourceTarget&&<div className="document-detail-actions"><button type="button" className="catalog-button primary report-source-open" onClick=\{\(\)=>openSourceTarget\(detailSourceTarget\)\}><ExternalLink size=\{15\}\/>\{t\.openSourceDocument\}<\/button><\/div>\}/, "Row details modal must offer an explicit open-source-document action when resolvable.");

// Source document overlay: opened in place above the report, never by leaving
// the reports screen, so closing it keeps the same report/filters/scroll and
// another row can be opened immediately.
assert.match(reports, /function openSourceTarget\(target:ReportSourceTarget\)\{setDetailRow\(null\);setSourceTarget\(target\);\}/, "Opening a source document must show an in-place overlay instead of navigating away.");
assert.match(reports, /\{sourceTarget&&<ReportSourceDetail language=\{language\} target=\{sourceTarget\} onClose=\{\(\)=>setSourceTarget\(null\)\} onOpenInPage=\{onOpenSource\?\(target\)=>\{setSourceTarget\(null\);onOpenSource\(target\);\}:undefined\}\/>\}/, "Reports must render the source document overlay on top of the report and close back to it.");
assert.match(sourceDetail, /className="modal-backdrop report-source-backdrop"[\s\S]{0,160}?onMouseDown=\{\(event\) => \{[\s\S]{0,160}?if \(event\.target === event\.currentTarget && !loading\) onClose\(\);/, "Source document overlay must dismiss from the backdrop without navigating.");
assert.match(sourceDetail, /className="catalog-modal wide document-detail-modal report-source-modal"[\s\S]{0,160}?aria-modal="true"/, "Source document overlay must reuse the document detail dialog shell.");
assert.match(sourceDetail, /onClick=\{onClose\}>\s*\{t\.close\}<\/button>/, "Source document overlay must use an explicit close button that returns to the report.");
assert.match(sourceDetail, /if \(event\.key === "Escape"\) \{[\s\S]{0,160}?onClose\(\);/, "Escape must close the source document overlay and stay on the report.");
for (const kind of ["sales_invoice", "purchase_invoice", "sales_return", "purchase_return", "cash_document", "production_order", "subcontract_job", "payroll_period"]) {
  assert.ok(sourceDetail.includes(`case "${kind}":`), `Source document overlay must load the details of ${kind}.`);
}
assert.match(sourceDetail, /openInPage: "فتح في الشاشة"|openInPage: "Open in screen"/, "Source document overlay must keep an explicit optional open-in-screen action.");
assert.ok(!sourceDetail.includes("onOpenInPage?.(target)") || sourceDetail.includes("onOpenInPage(target)"), "Overlay navigation must only happen from the explicit action, never on open.");

// App wiring: every source kind navigates to the owning page and passes the
// exact record id; the pages must open that record in their detail views.
assert.match(app, /function openReportSource\(target:ReportSourceTarget\)\{/, "App must provide the report source navigation handler.");
assert.ok(app.includes('case "sales_invoice": setDocumentIntent({id:target.id,type:"sales_invoice"});navigatePage("sales");break;'), "Sales invoice source must navigate to sales with a document intent.");
assert.ok(app.includes('case "purchase_invoice": setDocumentIntent({id:target.id,type:"purchase_invoice"});navigatePage("purchases");break;'), "Purchase invoice source must navigate to purchases with a document intent.");
assert.ok(app.includes('case "sales_return": setDocumentIntent({id:target.id,type:"sales_return"});navigatePage("sales");break;'), "Sales return source must navigate to sales with a return intent.");
assert.ok(app.includes('case "purchase_return": setDocumentIntent({id:target.id,type:"purchase_return"});navigatePage("purchases");break;'), "Purchase return source must navigate to purchases with a return intent.");
assert.ok(app.includes('case "cash_document": setVoucherInitialId(target.id);navigatePage("vouchers");break;'), "Cash document source must navigate to vouchers with the voucher id.");
assert.ok(app.includes('case "production_order": setInitialProductionOrderId(target.id);setProductionTab("inHouse");navigatePage("manufacturing");break;'), "Production order source must open the in-house manufacturing tab with the order id.");
assert.ok(app.includes('case "subcontract_job": setInitialSubcontractJobId(target.id);setProductionTab("subcontracting");navigatePage("manufacturing");break;'), "Subcontract job source must open the subcontracting tab with the job id.");
assert.ok(app.includes('case "payroll_period": setInitialPayrollId(target.id);navigatePage("hr");break;'), "Payroll period source must navigate to HR with the period id.");
assert.ok(app.includes("<ReportsPage language={language} isActive={active===\"reports\"} onOpenSource={openReportSource}/>"), "Workspace reports page must receive the source navigation handler.");
assert.match(trading, /intent\.type==="sales_return"\|\|intent\.type==="purchase_return"[\s\S]*setIntentReturnId\(intent\.id\)[\s\S]*setSalesView\("returns"\)|setPurchaseView\("returns"\)/, "TradingPage must route return intents to the returns view.");
assert.match(trading, /initialReturnId=\{intentReturnId\} onReturnOpened=\{\(\)=>setIntentReturnId\(""\)\}/, "TradingPage must pass the return intent id into ReturnsPage.");
assert.match(returns, /initialReturnHandledRef=useRef\("?"\)?[\s\S]*headers\.find\(h=>h\.id===initialReturnId\)[\s\S]*void openReturnDetail\(header\)[\s\S]*db\.from\(table\)[\s\S]*eq\("id",initialReturnId\)\.single\(\)[\s\S]*onReturnOpened\?\.\(\)/, "ReturnsPage must open the requested return directly from the current page or fetch it by id when it is outside the loaded page.");
assert.match(treasury, /initialVoucherId="",onVoucherOpened[\s\S]*if\(!initialVoucherId\|\|!isActive\|\|!db\)return;[\s\S]*openVoucherDetails\(voucher,loadedAllocations,loadedAccountAllocations\);[\s\S]*onVoucherOpened\?\.\(\)/, "TreasuryPage must open the requested voucher detail once active.");
assert.match(internalProduction, /initialOrderId="",onOrderOpened[\s\S]*orders\.find\(x=>x\.id===initialOrderId\)[\s\S]*setExpandedId\(order\.id\);[\s\S]*ensureOrderChildren\(\[order\.id\]\)/, "InternalProductionPage must expand the requested production order and load its children.");
assert.match(subcontracting, /initialJobId="",onJobOpened[\s\S]*jobs\.find\(x=>x\.id===initialJobId\)[\s\S]*setExpandedId\(job\.id\);[\s\S]*ensureJobChildren\(\[job\.id\]\)/, "SubcontractingPage must expand the requested subcontract job and load its children.");
assert.match(production, /initialOrderId[\s\S]*initialJobId[\s\S]*InternalProductionPage[\s\S]*initialOrderId=\{initialOrderId\} onOrderOpened=\{onOrderOpened\}[\s\S]*SubcontractingPage[\s\S]*initialJobId=\{initialJobId\} onJobOpened=\{onJobOpened\}/, "ProductionPage must pass through initial order/job ids to its child pages.");
assert.match(hr, /initialPayrollId="",onPayrollOpened[\s\S]*payrolls\.some\(p=>p\.id===initialPayrollId\)[\s\S]*setTab\("payroll"\);setSelectedPayrollId\(initialPayrollId\);[\s\S]*onPayrollOpened\?\.\(\)/, "HRPage must open the requested payroll period when active.");

// Styling reuses the single owner for clickable table rows (hover + focus +
// dark hover), so no new conflicting CSS layer is introduced.
assert.match(styles, /\.clickable-document-row \{ cursor:pointer; \}/, "Clickable row cursor must stay owned by styles.css.");
assert.match(styles, /\.clickable-document-row:hover \{ background:#f4f7fd; \}/, "Clickable row hover must stay owned by styles.css.");
assert.match(styles, /\.clickable-document-row:focus-visible \{ outline:2px solid #4778d6; outline-offset:-2px; \}/, "Clickable row keyboard focus ring must stay owned by styles.css.");
assert.match(styles, /html\[data-theme="dark"\] \.clickable-document-row:hover \{ background:#25354d; \}/, "Clickable row dark-theme hover must stay covered.");

console.log("Report row details contracts passed: every row clickable/keyboard-openable, account drill isolated, dialog reuses document-detail modal with explicit close/Escape/backdrop, bilingual labels, single CSS owner.");
