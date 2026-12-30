import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

const pdf = readFileSync("src/lib/pdf.ts", "utf8");
const invoicePages = [
  "src/modules/trading/SalesInvoicePage.tsx",
  "src/modules/trading/PurchaseInvoicePage.tsx"
].map(path => ({ path, source: readFileSync(path, "utf8") }));
const treasury = readFileSync("src/modules/treasury/TreasuryPage.tsx", "utf8");
const returns = readFileSync("src/modules/trading/ReturnsPage.tsx", "utf8");
const parties = readFileSync("src/modules/parties/PartiesPage.tsx", "utf8");
const hr = readFileSync("src/modules/hr/HRPage.tsx", "utf8");
const accounting = readFileSync("src/modules/accounting/AccountingPage.tsx", "utf8");
const production = readFileSync("src/modules/production/InternalProductionPage.tsx", "utf8");
const subcontracting = readFileSync("src/modules/production/SubcontractingPage.tsx", "utf8");
const deliveries = readFileSync("src/modules/trading/SalesDeliveryPage.tsx", "utf8");
const receiving = readFileSync("src/modules/trading/PurchaseReceivingPage.tsx", "utf8");
const inventory = readFileSync("src/modules/inventory/InventoryPage.tsx", "utf8");
const invoiceDocument = readFileSync("src/lib/invoiceDocument.ts", "utf8");
const dashboard = readFileSync("src/modules/dashboard/DashboardPage.tsx", "utf8");
const timeline = readFileSync("src/modules/reports/MovementTimelinePage.tsx", "utf8");
const shareMenu = readFileSync("src/components/ShareDocumentMenu.tsx", "utf8");
const polishCss = readFileSync("src/ux-polish.css", "utf8");

// Sharing must open the native share sheet directly with the PDF file and no
// intermediate form or prepared message.
assert.ok(!existsSync("src/lib/shareForm.ts"), "The intermediate document share form must be removed");
assert.ok(pdf.includes("export async function shareElementAsPdf"), "Native PDF file sharing must remain available");
assert.ok(pdf.includes("export function buildDocumentShareFilename"), "Shared PDF files must use the customer name - dd-mm-yyyy helper");
assert.ok(pdf.includes("export function normalizeShareDate"), "Share dates must be normalized to dd-mm-yyyy");
assert.ok(pdf.includes("${match[3]}-${match[2]}-${match[1]}"), "ISO dates must become dd-mm-yyyy in the shared file name");
assert.ok(pdf.includes("`${match[1].padStart(2, \"0\")}-${match[2].padStart(2, \"0\")}-${match[3]}`"), "dd/mm/yyyy dates must become dd-mm-yyyy in the shared file name");
assert.ok(pdf.includes("raw.replace(/[\\\\/:*?\"<>|\\u0000-\\u001f]+/g, \" \")"), "Shared file names must strip path separators and forbidden characters");
assert.ok(!pdf.includes("openDocumentShareForm") && !pdf.includes("shareForm"), "PDF sharing must not open a share form modal");
assert.ok(!pdf.includes("https://wa.me/") && !pdf.includes("whatsappPhone"), "PDF sharing must not open a WhatsApp chat URL");
assert.ok(!pdf.includes("shareText"), "PDF sharing must not prepare or send a text message");
assert.ok(
  /shareNavigator\.share\(\{\s*files:\s*\[file\],\s*title:/.test(pdf) && !/shareNavigator\.share\(\{[^}]*\btext\b/.test(pdf),
  "Native sharing must pass the PDF file without a message"
);
assert.ok(
  pdf.includes("shareNavigator.canShare?.({ files: [file] }) === true"),
  "Native share sheet must be used only when the browser can share files"
);
assert.ok(
  pdf.includes("anchor.download = safeName"),
  "Browsers without file sharing must download the actual PDF"
);

assert.ok(!invoiceDocument.includes("openDocumentShareForm"), "Invoice sharing must not open a share form");
assert.ok(invoiceDocument.includes("buildDocumentShareFilename("), "Invoice and statement sharing must build the customer name - dd-mm-yyyy file name");
assert.ok(invoiceDocument.includes("shareElementAsPdf(element, filename)"), "Clean invoice document must share the actual PDF file");
assert.ok(
  /shareInvoiceDocument[\s\S]*?withDocumentElement\(buildInvoiceDocumentElement\(data\), element =>/.test(invoiceDocument),
  "Shared invoice copies must use the exact same printed invoice layout (no reduced shared variant)"
);
assert.ok(
  !/shareInvoiceDocument[\s\S]*?buildInvoiceDocumentElement\(data, \{ shared: true \}\)/.test(invoiceDocument),
  "Shared invoice copies must not drop signature boxes or use a different layout than the printed invoice"
);
for (const { path, source } of invoicePages) {
  assert.ok(source.includes("shareInvoiceDocument(documentData, format)"), path + " must share the actual PDF/image file directly");
  assert.ok(!source.includes("selectedInvoiceShareMessage"), path + " must not build a share message");
  assert.ok(source.includes("ShareDocumentMenu"), path + " must expose the PDF/image share menu");
  assert.ok(source.includes("ShareDocumentFormat"), path + " must support both PDF and image sharing");
  assert.ok(!source.includes("buildWhatsAppUrl("), path + " must not build a WhatsApp chat URL");
  assert.ok(!source.includes("window.open(selected"), path + " must not open a WhatsApp chat");
  assert.ok(!source.includes("MessageCircle"), path + " must not expose a direct WhatsApp chat action");
  assert.ok(!/مشاركة PDF[^"]*واتساب|Share PDF[^"]*WhatsApp/i.test(source), path + " must not mention WhatsApp in the PDF action label");
}
assert.ok(treasury.includes("shareInvoiceDocument("), "Treasury vouchers must share the actual document file directly");
assert.ok(treasury.includes('from "../../lib/pdf"'), "Treasury must import the PDF/image share helper directly");
assert.ok(!treasury.includes("selectedVoucherShareMessage") && !treasury.includes("shareMessage"), "Treasury must not build a share message");
assert.ok(treasury.includes("ShareDocumentMenu"), "Treasury share action must expose the PDF/image menu");
assert.ok(!treasury.includes("buildWhatsAppUrl("), "Treasury must not open a WhatsApp chat automatically");
assert.ok(!treasury.includes("window.open(selectedVoucher"), "Treasury must not navigate directly to WhatsApp");
assert.ok(returns.includes("shareInvoiceDocument("), "Sales and purchase returns must share the actual document file directly");
assert.ok(returns.includes('from "../../lib/pdf"'), "Returns must import the PDF/image share helper directly");
assert.ok(returns.includes("ShareDocumentMenu"), "Return action must expose the PDF/image menu");
assert.ok(parties.includes("shareStatementDocument(data,format)"), "Party account statements must share the actual PDF/image file directly");
assert.ok(!parties.includes("مرفق كشف الحساب بتاريخ"), "Party statement sharing must not build a message");
assert.ok(parties.includes("exportStatement()"), "Party account statements must be exportable");
assert.ok(parties.includes('customer_refund:["رد نقدي للعميل"')&&parties.includes('supplier_refund:["تحصيل رد مورد"'),"Refund vouchers must keep their own statement label");
// Refunds reach the statement like every other voucher: through the party
// control lines of their journal, so one ledger drives both the statement and
// the parties list.
assert.ok(parties.includes('from("cash_documents")')&&parties.includes('if(!x.journal_id)continue;'),"Every posted voucher (receipts, payments and refunds) must reach the party statement through its journal");
assert.ok(parties.includes("downloadExcelFile("), "Party lists and statements must export an Excel workbook");
assert.ok(treasury.includes("downloadExcelFile("), "Treasury voucher/transfer lists must export Excel workbooks");
assert.ok(accounting.includes("downloadExcelFile("), "General ledger journals must export Excel workbooks");
assert.ok(production.includes("downloadExcelFile("), "Internal production orders must export Excel workbooks");
assert.ok(subcontracting.includes("downloadExcelFile("), "Subcontracting and custody statements must export Excel workbooks");
assert.ok(hr.includes("downloadExcelFile("), "HR registers and payroll records must export Excel workbooks");
assert.ok(deliveries.includes("shareSummaryAsPdf(")&&deliveries.includes("sales_delivery_lines"),"Sales delivery PDFs must include their actual document lines");
assert.ok(receiving.includes("shareSummaryAsPdf(")&&receiving.includes("purchase_receipt_lines"),"Purchase receipt PDFs must include received, accepted and rejected line quantities");
assert.ok(!deliveries.includes("const message=") && !deliveries.includes("phone:party?.phone"), "Sales delivery sharing must not build a message or require a phone");
assert.ok(!receiving.includes("const message=") && !receiving.includes("phone:party?.phone"), "Purchase receipt sharing must not build a message or require a phone");
assert.ok(dashboard.includes("shareInvoiceDocument(buildDetailDocument(), format)"), "Dashboard document details must share the PDF/image directly");
assert.ok(!dashboard.includes("detailShareMessage"), "Dashboard sharing must not build a message");
assert.ok(timeline.includes("shareInvoiceDocument(data, format)"), "Movement timeline invoices must share the PDF/image directly");
assert.ok(timeline.includes("shareDocumentFile(detailRef.current, { partyName, dateLabel, fallbackTitle }, format)"), "Movement timeline vouchers must share the PDF/image directly");
assert.ok(shareMenu.includes('left: position.left ?? "auto", right: position.right ?? "auto"'), "Share menu must set both physical edges so it stays attached to its button in RTL and LTR");
assert.ok(!/\.share-document-options\s*\{[^}]*inset-inline-end/.test(polishCss), "Share menu must not mix logical inset with fixed left/right positioning");
assert.ok(!timeline.includes("detailShareMessage"), "Movement timeline must not build a message");
assert.ok(inventory.includes("downloadExcelFile(")&&inventory.includes("Inventory-FIFO-Aging"),"Inventory ledgers, counts, transfers and valuations must export Excel workbooks");
console.log("PDF sharing contract passed: direct native PDF file share named customer name - dd-mm-yyyy without a share form or text message, printed invoice layout, download fallback, and Excel exports intact.");
