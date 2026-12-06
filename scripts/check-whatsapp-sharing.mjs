import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const pdf = readFileSync("src/lib/pdf.ts", "utf8");
const invoicePages = [
  "src/modules/trading/SalesInvoicePage.tsx",
  "src/modules/trading/PurchaseInvoicePage.tsx"
].map(path => ({ path, source: readFileSync(path, "utf8") }));
const treasury = readFileSync("src/modules/treasury/TreasuryPage.tsx", "utf8");

assert.ok(pdf.includes("shareText = \"\""), "PDF sharing may include a prepared message");
assert.ok(
  pdf.includes("...(shareText ? { text: shareText } : {})"),
  "Native PDF sharing must pass the PDF file and optional text"
);
assert.ok(
  pdf.includes("anchor.download = safeName"),
  "Browsers without file sharing must download the actual PDF"
);

for (const { path, source } of invoicePages) {
  assert.ok(source.includes("shareElementAsPdf("), path + " must share the actual PDF file");
  assert.ok(source.includes("مشاركة PDF") || source.includes("Share PDF"), path + " must label the action as PDF sharing");
  assert.ok(!source.includes("buildWhatsAppUrl("), path + " must not build a WhatsApp chat URL");
  assert.ok(!source.includes("window.open(selected"), path + " must not open a WhatsApp chat");
  assert.ok(!source.includes("MessageCircle"), path + " must not expose a direct WhatsApp chat action");
  assert.ok(!/مشاركة PDF[^"]*واتساب|Share PDF[^"]*WhatsApp/i.test(source), path + " must not mention WhatsApp in the PDF action label");
}
assert.ok(treasury.includes("shareElementAsPdf("), "Treasury vouchers must share the actual PDF file");
console.log("PDF sharing contract passed: native file share/download, no automatic WhatsApp chat navigation.");
