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

const integrations = [
  ["src/modules/trading/SalesInvoicePage.tsx", "invoicePdfRef.current", "selectedInvoice.document_number"],
  ["src/modules/trading/PurchaseInvoicePage.tsx", "invoicePdfRef.current", "selectedInvoice.document_number"],
  ["src/modules/trading/ReturnsPage.tsx", "returnPdfRef.current", "selectedReturn.return_number"],
  ["src/modules/treasury/TreasuryPage.tsx", "voucherPdfRef.current", "selectedVoucher.document_number"],
  ["src/modules/parties/PartiesPage.tsx", "statementPdfRef.current", "كشف-حساب-"],
];
for (const [path, ref, title] of integrations) {
  const source = readFileSync(path, "utf8");
  assert.match(source, /import \{ printElementAsA4, shareElementAsPdf \} from "\.\.\/\.\.\/lib\/pdf";/, path + " must import the shared print helper");
  assert.ok(source.includes("printElementAsA4(" + ref), path + " must print the correct document element");
  assert.ok(source.includes(title), path + " must provide a document-specific title");
}

const pkg = JSON.parse(readFileSync("package.json", "utf8"));
assert.equal(pkg.scripts["check:printable"], "node scripts/check-printable-a4.mjs", "A4 print regression test must be runnable");
console.log("A4 text-selectable print contracts passed for invoices, returns, treasury vouchers and party statements.");
