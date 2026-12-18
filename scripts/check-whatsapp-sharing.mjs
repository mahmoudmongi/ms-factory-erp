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
assert.ok(shareForm.includes("openDocumentShareForm("), "Document sending must use the shared customer/date/phone/message form");
assert.ok(shareForm.includes('"اسم العميل"') && shareForm.includes('"Customer name"'), "The share form must ask for the customer name");
assert.ok(shareForm.includes('"التاريخ"') && shareForm.includes('"Date"'), "The share form must ask for the date");
assert.ok(shareForm.includes('"رقم واتساب"') && shareForm.includes('"WhatsApp number"'), "The share form must ask for the WhatsApp number");
assert.ok(shareForm.includes('"نص الرسالة"') && shareForm.includes('"Message"'), "The share form must ask for the message");
assert.ok(!shareForm.includes('"عنوان المستند"') && !shareForm.includes('"Document title"'), "The share form must replace the free document title with customer name + date");
assert.ok(
  shareForm.includes("const title = [customerName, date].filter(Boolean).join(\" - \")"),
  "The sent document title/filename must compose customer name + date"
);
assert.ok(
  shareForm.includes("if (!customerName && !date)"),
  "The share form must require customer name and date before sending"
);
assert.ok(pdf.includes("https://wa.me/"), "WhatsApp sending must open a chat only after the form is submitted");
assert.ok(invoiceDocument.includes("shareElementAsPdf(element, filename, message)"), "Clean invoice document must share the actual PDF file");
assert.ok(invoiceDocument.includes("openDocumentShareForm("), "Invoice sharing must ask for the customer name, date, phone and message first");
assert.ok(
  /shareInvoiceDocument[\s\S]*?withDocumentElement\(buildInvoiceDocumentElement\(data\), element =>/.test(invoiceDocument),
  "Shared invoice copies must use the exact same printed invoice layout (no reduced shared variant)"
);
assert.ok(
  !/shareInvoiceDocument[\s\S]*?buildInvoiceDocumentElement\(data, \{ shared: true \}\)/.test(invoiceDocument),
  "Shared invoice copies must not drop signature boxes or use a different layout than the printed invoice"
);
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

// Task 11-12: WhatsApp share prefills customer name/phone from the document
// party data, and every share message is plain prose without document codes.
const dashboard = readFileSync("src/modules/dashboard/DashboardPage.tsx", "utf8");
const timeline = readFileSync("src/modules/reports/MovementTimelinePage.tsx", "utf8");
assert.ok(shareForm.includes('replace(/^—$/, "")'), "The share form must not prefill a missing customer name with a dash");
for (const { path, source } of invoicePages) {
  const message = source.match(/const selectedInvoiceShareMessage=[\s\S]*?\}\)\(\):"";/)?.[0] || "";
  assert.ok(message && !message.includes("shortDocumentNumber"), path + " share message must not include the document number/code");
  assert.ok(source.includes("partyPhone:party?.phone||undefined"), path + " must prefill the document party phone for sharing");
}
const voucherMessage = treasury.match(/const selectedVoucherShareMessage=[\s\S]*?\}\)\(\):"";/)?.[0] || "";
assert.ok(voucherMessage && !voucherMessage.includes("shortDocumentNumber") && !voucherMessage.includes("voucherPartyLabel") && !voucherMessage.includes("costOrderLabel"), "Treasury voucher share message must be prose only without document numbers or cost-order labels");
assert.ok(treasury.includes('phone:selectedVoucher.party_id?(parties.find(p=>p.id===selectedVoucher.party_id)?.phone||"")'), "Treasury share form must prefill the party phone");
const returnShare = returns.match(/async function shareReturnPdf\(\)\{[\s\S]*?\n \}/)?.[0] || "";
assert.ok(returnShare.includes('phone:party?.phone||""') && returns.includes('select("id,party_code,name_ar,name_en,phone")'), "Returns share form must prefill the party phone from party data");
assert.ok(returnShare && !returnShare.includes("shortDocumentNumber"), "Returns share message must not include the return number/code");
const detailShare = dashboard.match(/const detailShareMessage=\(\):string=>\{[\s\S]*?\n  \};/)?.[0] || "";
assert.ok(detailShare && !detailShare.includes("documentNumber") && !detailShare.includes("shortDocumentNumber"), "Dashboard share message must be prose only without document codes");
assert.ok(dashboard.includes("partyPhone:documentDetail?.party?.phone||undefined"), "Dashboard share document must carry the party phone");
const timelineShare = timeline.match(/function detailShareMessage\(\): string \{[\s\S]*?\n  \}/)?.[0] || "";
assert.ok(timelineShare && !timelineShare.includes("shortDocumentNumber") && !timelineShare.includes("detailRow.number"), "Movement timeline share message must be prose only without document codes");
assert.ok(timeline.includes('select("name_ar,name_en,party_code,phone")') && timeline.includes('select("name_ar,name_en,phone")'), "Movement timeline party lookup must load the phone for share prefilling");
assert.ok(timeline.includes("partyPhone: detail.party?.phone || undefined") && timeline.includes('phone: detail.party?.phone || ""'), "Movement timeline share paths must pass the party phone");
assert.ok(parties.includes("partyPhone:selectedParty.phone||undefined") && parties.includes("مرفق كشف الحساب بتاريخ"), "Party statement sharing must prefill phone and use a prose-only message");
assert.ok(!invoiceDocument.includes("fallbackTitle: data.documentNumber"), "Invoice share form fallback must not use the document number");
assert.ok(pdf.includes("openDocumentShareForm") && deliveries.includes('phone:party?.phone||""'), "Sales delivery sharing must open the shared form and prefill the party phone");
assert.ok(receiving.includes('phone:party?.phone||""') && receiving.includes('"id" | "name_ar" | "name_en" | "party_code" | "phone"'), "Purchase receipt sharing must prefill the party phone");
for (const [name, source] of [
  ["Sales delivery", deliveries],
  ["Purchase receipt", receiving],
]) {
  const msg = source.match(/const message=ar\?[\s\S]*?;const result=await shareSummaryAsPdf/)?.[0] || "";
  assert.ok(msg && !msg.includes("d.delivery_number") && !msg.includes("r.receipt_number") && !msg.includes("shortDocumentNumber"), name + " share message must be prose only without document codes");
}
assert.ok(inventory.includes("downloadExcelFile(")&&inventory.includes("Inventory-FIFO-Aging"),"Inventory ledgers, counts, transfers and valuations must export Excel workbooks");
console.log("PDF sharing contract passed: share form (customer name + date/phone/message), shared invoice uses the printed layout, native file share/download, WhatsApp chat only after explicit form submission, and share messages are prose only with party name/phone prefilled.");
