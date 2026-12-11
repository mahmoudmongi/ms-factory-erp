import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

// Manager-imported codes (MGR-…) are shortened for DISPLAY only via
// shortDocumentNumber (M-S-###, M-P-###, M-<last4 hex>, M-JE-XXXX, M-R-XXXX,
// M-<QA type>-### …). Stored values, payloads, sort keys, barcode scans and
// editable inputs stay raw; search indexes keep the raw value and add the
// shortened form. This guard bans the raw display patterns creeping back.
// EXCEPTION: `barcode` is deliberately NOT in FIELDS — barcodes are shown
// full for scanning, camera matching and label printing (never shortened).

const FIELDS = ["sku", "document_number", "journal_number", "receipt_number", "return_number", "delivery_number", "transfer_number", "count_number", "order_number", "job_number", "disbursement_number", "party_code", "warehouse_code", "operation_code", "contractor_code", "employee_number", "asset_code", "period_code", "source_party_code", "destination_party_code", "source_warehouse_code", "destination_warehouse_code"];
const CHAIN = "[A-Za-z_$][\\w$]*(?:(?:\\?\\.|\\.)[A-Za-z_$][\\w$]*)*?(?:\\?\\.|\\.)(?:" + FIELDS.join("|") + ")\\b";
const FALLBACK = "(?:\\s*\\|\\|\\s*(?:\"[^\"]*\"|'[^']*'|null|[A-Za-z_$][\\w$.]*))*";

function walk(dir) {
  let out = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(p));
    else if (/\.tsx$/.test(e.name)) out.push(p);
  }
  return out;
}
function searchTextSpans(text) {
  const spans = [];
  const re = /searchText:\s*`[^`]*`/g;
  let m;
  while ((m = re.exec(text))) spans.push([m.index, m.index + m[0].length]);
  return spans;
}
const inSpans = (spans, idx) => spans.some(([a, b]) => idx >= a && idx < b);
const before = (text, idx) => text.slice(Math.max(0, idx - 40), idx);
const isInputValue = (text, idx) => /(?:value|defaultValue|key)\s*=\s*$/.test(before(text, idx));
const isWrapped = (text, idx) => /shortDocumentNumber\(\s*$/.test(before(text, idx));
const rootOf = (expr) => /^([A-Za-z_$][\w$]*)/.exec(expr)?.[1] ?? "";

const violations = [];
for (const file of walk("src/modules")) {
  const text = readFileSync(file, "utf8");
  const spans = searchTextSpans(text);

  // Editable inputs must NEVER show the shortened code: typing into such an
  // input would persist the shortened text back over the stored code.
  assert.doesNotMatch(text, /(?:value|defaultValue)=\{shortDocumentNumber\(/, `${file}: editable input value/defaultValue must stay raw (shortDocumentNumber banned).`);
  assert.doesNotMatch(text, /[A-Za-z]shortDocumentNumber\(/, `${file}: shortDocumentNumber must not be glued to another identifier.`);

  // Raw JSX display: {expr} / {expr||fallback}
  const jsxRe = new RegExp("\\{(" + CHAIN + FALLBACK + ")\\}", "g");
  let m;
  while ((m = jsxRe.exec(text))) {
    const expr = m[1];
    if (text[m.index - 1] === "$") continue; // template interpolation — checked below
    if (isWrapped(text, m.index) || isInputValue(text, m.index)) continue;
    if (rootOf(expr) === "t") continue; // translation dictionaries use .sku etc. as labels
    violations.push(`${file} JSX raw display: {${expr}}`);
  }

  // Raw template display: ${expr} outside searchText indexes.
  const tplRe = new RegExp("\\$\\{(" + CHAIN + "(?:\\s*\\|\\|\\s*\"[^\"]*\")?)\\}", "g");
  while ((m = tplRe.exec(text))) {
    if (inSpans(spans, m.index) || isWrapped(text, m.index)) continue;
    if (rootOf(m[1]) === "t") continue;
    violations.push(`${file} template raw display: \${${m[1]}}`);
  }
}
assert.deepEqual(violations, [], "Raw Manager code fields must be displayed through shortDocumentNumber:\n" + violations.join("\n"));

// --- The shortening helper itself -------------------------------------------
const format = readFileSync("src/lib/format.ts", "utf8");
assert.match(format, /export function shortDocumentNumber/, "shortDocumentNumber helper must exist.");
assert.match(format, /M-P-/, "Purchases shorten to M-P-###.");
assert.match(format, /M-S-/, "Sales shorten to M-S-###.");
assert.match(format, /QA-/, "QA typed codes (MGR-QA-RCPT-373 …) shorten to M-<TYPE>-###.");
assert.match(format, /JE-/, "Journal codes (MGR-JE-…) shorten to M-JE-<last4>.");
assert.match(format, /if \(!\/\^MGR-\/i\.test\(number\)\) return number;/, "Native app codes (SI-/PI-…) pass through unchanged.");

// --- CSS ownership: code cells never break mid-code --------------------------
const ux = readFileSync("src/ux-polish.css", "utf8");
assert.match(ux, /td:not\(\.document-number\) \{ overflow-wrap: anywhere; \}/, "Mobile anywhere-breaks must exclude .document-number code cells at the source.");
assert.match(ux, /td\.document-number[^{]*\{ white-space: nowrap/, "Code cells must own a nowrap rule in the final CSS layer.");
assert.doesNotMatch(ux, /^\s*td \{ overflow-wrap: anywhere; \}/m, "Generic td anywhere-break must not apply to code cells.");

console.log("Manager code display contracts passed: every MGR code field displays shortened (raw only in inputs, payloads, sorts, scans and search indexes) and code cells stay on one line.");
