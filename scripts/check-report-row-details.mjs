import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const reports = readFileSync("src/modules/reports/ReportsPage.tsx", "utf8");
const styles = readFileSync("src/styles.css", "utf8");

// Every report row (all 23 reports share renderReportRow) must open a details
// dialog on mouse click and keyboard activation, while the account drill
// button keeps opening the ledger drill without triggering the row dialog.
assert.match(reports, /const renderReportRow=\(row:Row\)=><tr key=\{row\.id\} className="clickable-document-row report-detail-row" tabIndex=\{0\} onClick=\{\(\)=>setDetailRow\(row\)\}/, "Report rows must be clickable and keyboard-focusable to open row details.");
assert.match(reports, /onKeyDown=\{e=>\{if\(e\.target!==e\.currentTarget\)return;if\(e\.key==="Enter"\|\|e\.key===" "\)\{e\.preventDefault\(\);setDetailRow\(row\);\}\}\}/, "Report rows must open details with Enter or Space without hijacking nested controls.");
assert.match(reports, /onClick=\{e=>\{e\.stopPropagation\(\);void openAccountDrill\(row\);\}\} onKeyDown=\{e=>e\.stopPropagation\(\)\}/, "Account drill button must stop propagation so it does not open row details.");
assert.match(reports, /:visibleRows\.map\(renderReportRow\)/, "The report table must render every visible row through renderReportRow.");
assert.match(reports, /\.\.\.rows\.map\(renderReportRow\)/, "Income-statement section rows must also open row details.");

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

// Styling reuses the single owner for clickable table rows (hover + focus +
// dark hover), so no new conflicting CSS layer is introduced.
assert.match(styles, /\.clickable-document-row \{ cursor:pointer; \}/, "Clickable row cursor must stay owned by styles.css.");
assert.match(styles, /\.clickable-document-row:hover \{ background:#f4f7fd; \}/, "Clickable row hover must stay owned by styles.css.");
assert.match(styles, /\.clickable-document-row:focus-visible \{ outline:2px solid #4778d6; outline-offset:-2px; \}/, "Clickable row keyboard focus ring must stay owned by styles.css.");
assert.match(styles, /html\[data-theme="dark"\] \.clickable-document-row:hover \{ background:#25354d; \}/, "Clickable row dark-theme hover must stay covered.");

console.log("Report row details contracts passed: every row clickable/keyboard-openable, account drill isolated, dialog reuses document-detail modal with explicit close/Escape/backdrop, bilingual labels, single CSS owner.");
