import { readFileSync } from "node:fs";
import { strict as assert } from "node:assert";

const pdf = readFileSync("src/lib/pdf.ts", "utf8");
assert.match(pdf, /export async function printElementAsA4\(element: HTMLElement, title: string\)/, "A4 print helper must be exported");
assert.match(pdf, /window\.open\("", "_blank"\)/, "A4 print window must open synchronously from the user gesture");
assert.match(pdf, /@page\{size:A4;margin:12mm\}/, "A4 page size and margins must be explicit");
assert.match(pdf, /clone\.outerHTML/, "A4 output must preserve selectable HTML text rather than rasterizing a canvas");
assert.match(pdf, /copyComputedStyles\(element, clone\);\s*clone\.querySelectorAll\("\.invoice-print-actions, button"\)/, "Styles must be copied before removing print controls so child styles stay aligned");
assert.match(pdf, /invoice-print-actions, button/, "Interactive actions must not appear in printed output");
assert.match(pdf, /await inlineImageSources\(clone\)/, "Images must be preserved in standalone print output");
assert.match(pdf, /export async function shareElementAsPdf/, "Existing native PDF file sharing must remain available");

// Document print form: readable A4 columns (numbers never wrap), clean
// document padding, absolute image paths resolved inside the print window,
// and the dialog waiting for the popup document/images before printing.
assert.match(pdf, /clone\.classList\.add\("erp-print-document"\)/, "Print clones must carry the print-document class for the A4 overrides");
assert.match(pdf, /th\.inv-num,td\.inv-num\{white-space:nowrap!important/, "Numeric print cells must never wrap mid-number");
assert.match(pdf, /\.erp-print-document\{[^}]*padding:8px 14px 16px!important/, "Print documents must use printable-width padding instead of modal padding");
assert.match(pdf, /<base href="' \+ printOrigin \+ '\/">/, "Standalone print documents must resolve relative image URLs against the app origin");
assert.match(pdf, /async function printElementAsA4Internal[\s\S]*?await inlineImageSources\(clone\);[\s\S]*?printWindow\.document\.write\(/, "Print path must inline images before writing the standalone window");
assert.match(pdf, /const waitForPopupReady = \(\) => new Promise<void>/, "Print dialog must wait for the popup document/images to be ready");
assert.match(pdf, /function isPrintLayoutGeometry\(property: string\)/, "Print style copying must ignore on-screen geometry px values");
assert.match(pdf, /copyComputedStyles\(element, clone, true\)/, "Print path must copy computed styles without freezing modal widths");
assert.ok(pdf.includes(".document-detail-lines,.table-wrap{width:100%!important;max-width:100%!important;min-width:0!important"), "Printed modal tables must expand to the printable A4 width");
assert.ok(pdf.includes(".company-print-header{display:flex!important"), "Printed modal documents must show the company logo header");
assert.ok(pdf.includes("grid-template-columns:repeat(4,minmax(0,1fr))!important"), "Printed document meta must reflow into A4 columns");
assert.ok(pdf.includes(".voucher-match-panel,.catalog-form,") && pdf.includes(".catalog-actions,.catalog-form-actions,.invoice-print-actions"), "Printed modal documents must hide interactive panels/actions");
const stylesCss = readFileSync("src/styles.css", "utf8");
assert.ok(stylesCss.includes(".invoice-print-modal .table-wrap,.party-statement-modal .table-wrap { width:100% !important;"), "Browser print fallback must expand voucher/return tables to the page width");
assert.ok(stylesCss.includes(".party-statement-modal,.party-statement-modal *") || stylesCss.includes(".party-statement-modal, .party-statement-modal *"), "Browser print fallback must include party statements as well as invoice-print modals");
assert.match(stylesCss, /\.invoice-print-modal th\.inv-num,\.invoice-print-modal td\.inv-num,[\s\S]*?white-space:nowrap !important/, "Browser print fallback must keep numeric cells on one line");

const integrations = [
  ["src/modules/trading/ReturnsPage.tsx", "returnPdfRef.current", "selectedReturn.return_number"],
  ["src/modules/treasury/TreasuryPage.tsx", "voucherPdfRef.current", "selectedVoucher.document_number"],
];
for (const [path, ref, title] of integrations) {
  const source = readFileSync(path, "utf8");
  assert.ok(source.includes("import { printElementAsA4") && source.includes('from "../../lib/pdf";'), path + " must import the shared print helper");
  assert.ok(source.includes("printElementAsA4(" + ref), path + " must print the correct document element");
  assert.ok(source.includes(title), path + " must provide a document-specific title");
}

// Sales and purchase invoices use the clean standalone invoice document
// (built from invoice data) instead of printing/sharing the app modal.
const invoiceDocument = readFileSync("src/lib/invoiceDocument.ts", "utf8");
assert.ok(invoiceDocument.includes("Billed To"), "Invoice document must include the billed-to block");
assert.ok(invoiceDocument.includes("فاتورة إلى"), "Invoice document must include the Arabic billed-to label");
assert.ok(invoiceDocument.includes("Thank you for your business"), "Invoice document must include the thank-you footer");
assert.ok(invoiceDocument.includes("maxHeight: \"56px\""), "Invoice document must show the company logo prominently");
assert.ok(invoiceDocument.includes('ar ? "م" : "No."'), "Document tables must head the row-number column with م");
assert.ok(invoiceDocument.includes("data.payments && data.payments.length > 0"), "Settlements section must appear only when payments exist");
assert.ok(!invoiceDocument.includes("لا توجد سدادات مسجلة على هذه الفاتورة"), "No empty settlements message when there are no payments — only the outstanding total remains");
assert.ok(invoiceDocument.includes("&& ((data.paid || 0) > 0 || (data.payments?.length || 0) > 0)"), "Paid row must be hidden when nothing was paid");
assert.ok(invoiceDocument.includes("tableLayout: \"fixed\"") && invoiceDocument.includes("addColumns(table,"), "Document tables must use fixed columns that fit the A4 page");
assert.ok(invoiceDocument.includes("addColumns(table, [5, 32, 10, 8, 15, 10, 20])"), "Invoice print columns must give totals/price enough width so amounts do not wrap on A4");
assert.ok(invoiceDocument.includes('td.className = "inv-num"') && invoiceDocument.includes('th.className = "inv-num"'), "Invoice numeric headers/cells must be marked as non-wrapping");
assert.ok(invoiceDocument.includes("appendCompanyFooter"), "Shared documents must carry the company address footer");
assert.ok(invoiceDocument.includes("options?.shared"), "Signatures must be omitted when sharing/sending, keeping them only for print");
assert.ok(invoiceDocument.includes("overflowWrap: \"anywhere\""), "Long document numbers must wrap inside their table cells");
assert.ok(invoiceDocument.includes("Goods Sold") && invoiceDocument.includes("Goods Purchased"), "Invoice document must label the sold/purchased goods clearly");
assert.ok(invoiceDocument.includes("Payments Made Against This Invoice"), "Invoice document must list the settlements made against the invoice");
assert.ok(invoiceDocument.includes("Total Paid"), "Invoice document must total the settlements made");
assert.match(invoiceDocument, /shareElementAsPdf\(element, filename\)/, "Invoice document share must reuse the native PDF share helper with the customer name - dd-mm-yyyy file name");
assert.match(invoiceDocument, /printInlineElementAsA4\(element, data\.documentNumber\)/, "Invoice document print must reuse the inline A4 print helper (percentage widths preserved)");
for (const path of ["src/modules/trading/SalesInvoicePage.tsx", "src/modules/trading/PurchaseInvoicePage.tsx"]) {
  const source = readFileSync(path, "utf8");
  assert.match(source, /from "\.\.\/\.\.\/lib\/invoiceDocument";/, path + " must import the invoice document helpers");
  assert.ok(source.includes("shareInvoiceDocument("), path + " must share the clean invoice document");
  assert.ok(source.includes("printInvoiceDocument("), path + " must print the clean invoice document");
  assert.ok(source.includes("buildSelectedInvoiceDocument"), path + " must build the document from the selected invoice data");
  assert.ok(source.includes("payments:"), path + " must include the settlements made against the invoice in the document");
  assert.ok(!source.includes("printElementAsA4(invoicePdfRef"), path + " must not print the app modal screenshot");
}

// Party account statements use the same formal clean-document family with
// the company logo, and official documents keep a restrained navy palette.
assert.ok(invoiceDocument.includes("Account Statement") && invoiceDocument.includes("كشف حساب"), "Statement document must be a formal account statement");
assert.ok(invoiceDocument.includes("Closing Balances"), "Statement document must show closing balances per currency");
assert.ok(invoiceDocument.includes("showCurrencyColumn") && invoiceDocument.includes("statementCurrencies.size > 1"), "Statement currency column must appear only when movements mix currencies");
assert.ok(invoiceDocument.includes("[5, 13, 25, 16, 13, 13, 15]"), "Statement table must reclaim the currency column width with a single currency");
assert.ok(invoiceDocument.includes("icons/ms-factory.svg"), "Official documents must fall back to the built-in company emblem when no logo is uploaded");
assert.ok(!invoiceDocument.includes("#059669") && !invoiceDocument.includes("#d97706"), "Official documents must keep the formal navy palette, not colorful section accents");
assert.ok(invoiceDocument.includes("#2f6fb2") && invoiceDocument.includes("#1d4e79"), "Official documents must use the formal navy palette");
{
  const source = readFileSync("src/modules/parties/PartiesPage.tsx", "utf8");
  assert.match(source, /from "\.\.\/\.\.\/lib\/invoiceDocument";/, "Parties page must import the statement document helpers");
  assert.ok(source.includes("shareStatementDocument("), "Parties page must share the clean statement document");
  assert.ok(source.includes("printStatementDocument("), "Parties page must print the clean statement document");
  assert.ok(source.includes("buildStatementDocumentData"), "Parties page must build the statement from the loaded movements");
  assert.ok(!source.includes("printElementAsA4(statementPdfRef"), "Parties page must not print the app modal screenshot");
}

const pkg = JSON.parse(readFileSync("package.json", "utf8"));
assert.equal(pkg.scripts["check:printable"], "node scripts/check-printable-a4.mjs", "A4 print regression test must be runnable");
console.log("A4 text-selectable print contracts passed for invoices, returns, treasury vouchers and party statements.");
