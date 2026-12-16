import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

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

assert.ok(pdf.includes("shareText = \"\""), "PDF sharing may include a prepared message");
assert.ok(
  pdf.includes("...(shareText ? { text: shareText } : {})"),
  "Native PDF sharing must pass the PDF file and optional text"
);
assert.ok(
  pdf.includes("anchor.download = safeName"),
  "Browsers without file sharing must download the actual PDF"
);

const invoiceDocument = readFileSync("src/lib/invoiceDocument.ts", "utf8");
const shareForm = readFileSync("src/lib/shareForm.ts", "utf8");
assert.ok(shareForm.includes("openDocumentShareForm("), "Document sending must use the shared title/phone/message form");
assert.ok(shareForm.includes('"عنوان المستند"') && shareForm.includes('"رقم واتساب"') && shareForm.includes('"نص الرسالة"'), "The share form must ask for the document title, WhatsApp number and message");
assert.ok(pdf.includes("https://wa.me/"), "WhatsApp sending must open a chat only after the form is submitted");
assert.ok(invoiceDocument.includes("shareElementAsPdf(element, filename, message)"), "Clean invoice document must share the actual PDF file");
assert.ok(invoiceDocument.includes("openDocumentShareForm("), "Invoice sharing must ask for the party/date title, phone and message first");
for (const { path, source } of invoicePages) {
  assert.ok(source.includes("shareInvoiceDocument("), path + " must share the actual PDF file");
  assert.ok(source.includes("مشاركة PDF") || source.includes("Share PDF"), path + " must label the action as PDF sharing");
  assert.ok(!source.includes("buildWhatsAppUrl("), path + " must not build a WhatsApp chat URL");
  assert.ok(!source.includes("window.open(selected"), path + " must not open a WhatsApp chat");
  assert.ok(!source.includes("MessageCircle"), path + " must not expose a direct WhatsApp chat action");
  assert.ok(!/مشاركة PDF[^"]*واتساب|Share PDF[^"]*WhatsApp/i.test(source), path + " must not mention WhatsApp in the PDF action label");
}
assert.ok(treasury.includes("shareDocumentPdf("), "Treasury vouchers must open the share form and share the actual PDF file");
assert.ok(treasury.includes("مشاركة PDF"), "Treasury share action must use the exact requested label");
assert.ok(!treasury.includes("buildWhatsAppUrl("), "Treasury must not open a WhatsApp chat automatically");
assert.ok(!treasury.includes("window.open(selectedVoucher"), "Treasury must not navigate directly to WhatsApp");
assert.ok(returns.includes("shareDocumentPdf("), "Sales and purchase returns must open the share form and share the actual PDF file");
assert.ok(returns.includes("مشاركة PDF"), "Return PDF action must use the exact requested label");
assert.ok(parties.includes("shareStatementDocument("), "Party account statements must share the actual PDF file");
assert.ok(parties.includes("exportStatement()"), "Party account statements must be exportable");
assert.ok(parties.includes('x.document_type==="customer_refund"')&&parties.includes('x.document_type==="supplier_refund"'),"Customer and supplier refund vouchers must be reflected in party statements");
assert.ok(parties.includes("downloadExcelFile("), "Party lists and statements must export an Excel workbook");
assert.ok(treasury.includes("downloadExcelFile("), "Treasury voucher/transfer lists must export Excel workbooks");
assert.ok(accounting.includes("downloadExcelFile("), "General ledger journals must export Excel workbooks");
assert.ok(production.includes("downloadExcelFile("), "Internal production orders must export Excel workbooks");
assert.ok(subcontracting.includes("downloadExcelFile("), "Subcontracting and custody statements must export Excel workbooks");
assert.ok(hr.includes("downloadExcelFile("), "HR registers and payroll records must export Excel workbooks");
assert.ok(deliveries.includes("shareSummaryAsPdf(")&&deliveries.includes("sales_delivery_lines"),"Sales delivery PDFs must include their actual document lines");
assert.ok(receiving.includes("shareSummaryAsPdf(")&&receiving.includes("purchase_receipt_lines"),"Purchase receipt PDFs must include received, accepted and rejected line quantities");
assert.ok(inventory.includes("downloadExcelFile(")&&inventory.includes("Inventory-FIFO-Aging"),"Inventory ledgers, counts, transfers and valuations must export Excel workbooks");
console.log("PDF sharing contract passed: share form (title/phone/message), native file share/download, WhatsApp chat only after explicit form submission.");
