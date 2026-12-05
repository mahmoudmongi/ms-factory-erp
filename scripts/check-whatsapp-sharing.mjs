import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const helper = readFileSync("src/lib/whatsapp.ts", "utf8");
const pdf = readFileSync("src/lib/pdf.ts", "utf8");
const pages = [
  "src/modules/trading/SalesInvoicePage.tsx",
  "src/modules/trading/PurchaseInvoicePage.tsx",
  "src/modules/treasury/TreasuryPage.tsx"
].map(path => ({ path, source: readFileSync(path, "utf8") }));

for (const fragment of [
  "export function buildWhatsAppUrl",
  'replace(/\\D/g, "")',
  'digits.startsWith("00")',
  'digits.startsWith("0")',
  '"20" + digits.slice(1)',
  "digits.length < 8 || digits.length > 15",
  "https://wa.me/",
  "encodeURIComponent(message)"
]) assert.ok(helper.includes(fragment), "WhatsApp URL helper is missing: " + fragment);

assert.ok(pdf.includes("shareText = \"\""), "PDF sharing must accept a prepared WhatsApp message");
assert.ok(
  pdf.includes("...(shareText ? { text: shareText } : {})"),
  "Native PDF file sharing must include the prepared message"
);
assert.ok(
  pdf.includes("anchor.download = safeName"),
  "Browsers without file sharing must download the actual PDF"
);

for (const { path, source } of pages) {
  assert.ok(source.includes('from "../../lib/whatsapp"'), path + " must use the WhatsApp helper");
  assert.ok(source.includes("phone"), path + " must load the party phone number");
  assert.ok(source.includes("buildWhatsAppUrl("), path + " must build a party-specific chat URL");
  assert.ok(source.includes("window.open(selected") && source.includes('"noopener,noreferrer"'), path + " must open WhatsApp safely");
  assert.ok(source.includes("shareElementAsPdf(") && source.includes("selectedInvoiceShareMessage") || source.includes("selectedVoucherShareMessage"), path + " must share the PDF with a prepared message");
  assert.ok(source.includes("MessageCircle"), path + " must expose the WhatsApp chat action");
}
console.log("WhatsApp PDF sharing and click-to-chat contract checks passed.");
