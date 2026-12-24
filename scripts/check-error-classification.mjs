import { readFileSync } from "node:fs";
import { strict as assert } from "node:assert";

const errorLog = readFileSync("src/lib/errorLog.ts", "utf8");
const errorPage = readFileSync("src/modules/settings/ErrorLogsPage.tsx", "utf8");
const money = readFileSync("src/lib/money.ts", "utf8");
const erp = readFileSync("src/lib/erp.ts", "utf8");

// Error classification: network/transient issues are warnings, real faults stay errors;
// every entry carries a normalized fingerprint + category in context (no schema change).
assert.match(errorLog, /export function classifyError/, "classifyError must be exported");
assert.match(errorLog, /category: "network", level: "warning"/, "network errors must classify as warning");
assert.match(errorLog, /category: "chunk-load", level: "warning"/, "chunk-load errors must classify as warning");
assert.match(errorLog, /export function errorFingerprint/, "errorFingerprint must be exported");
assert.match(errorLog, /context: \{ \.\.\.context, category: classification\.category, fingerprint \}/, "entries must store category+fingerprint in context");
assert.match(errorPage, /context\?\.fingerprint/, "Error log page must group by fingerprint");
assert.match(errorPage, /categoryLabel/, "Error log page must show the category column");

// Quantity trim formatting exists alongside trimmed money formatting.
assert.match(money, /export function fmtQty/, "fmtQty must exist");
assert.match(money, /minimumFractionDigits: 0,\s*maximumFractionDigits: 4/, "fmtQty must trim trailing zeros up to 4dp");
assert.match(money, /minimumFractionDigits: 0,\s*maximumFractionDigits: 1/, "fmtMoney must keep max 1dp without trailing zeros");

// Inactive / non-posting accounts never reach pickers (history views may still resolve them by id).
const preload = readFileSync("src/lib/referencePreload.ts", "utf8").replace(/\s+/g, " ");
assert.ok(preload.includes('from("chart_of_accounts")') && preload.includes('.eq("is_active", true).eq("allow_posting", true)'), "reference chart-of-accounts cache must exclude inactive/non-posting accounts");
const accounting = readFileSync("src/modules/accounting/AccountingPage.tsx", "utf8");
assert.match(accounting, /accounts\.filter\(a=>a\.is_active&&a\.allow_posting\)\.map/, "journal line picker must exclude inactive/non-posting accounts");
const treasury = readFileSync("src/modules/treasury/TreasuryPage.tsx", "utf8").replace(/\s+/g, " ");
assert.ok(treasury.includes('from("chart_of_accounts")') && treasury.includes('.eq("is_active",true).eq("allow_posting",true)'), "treasury account picker must exclude inactive/non-posting accounts");

// Product classification: explicit false is excluded from manufacture/purchase
// pickers and blocked server-side by guard triggers (migration 20261215230000).
const internal = readFileSync("src/modules/production/InternalProductionPage.tsx", "utf8");
assert.match(internal, /can_manufacture!==false/, "Internal production pickers must exclude can_manufacture=false products");
assert.match(internal, /can_manufacture(?:,|")/, "Internal production must load can_manufacture for its pickers");
const subcontract = readFileSync("src/modules/production/SubcontractingPage.tsx", "utf8");
assert.match(subcontract, /can_manufacture!==false/, "Subcontracting pickers must exclude can_manufacture=false products");
const purchase = readFileSync("src/modules/trading/PurchaseInvoicePage.tsx", "utf8");
assert.match(purchase, /can_purchase_ready!==false/, "Purchase pickers must exclude can_purchase_ready=false products");
const classificationMigration = readFileSync("supabase/migrations/20261215230000_product_classification.sql", "utf8");
assert.match(classificationMigration, /guard_product_manufacture/, "Server guard for manufacturable products must exist");
assert.match(classificationMigration, /guard_product_purchase_ready/, "Server guard for purchasable products must exist");
// Dashboard voucher shortcuts: the non-owning Treasury copy must not consume
// the create intent (returning false keeps it pending for the owning copy).
assert.match(treasury, /if \(!isActive\) return false; if \(!vouchersOnly\) return false; if \(!canWrite\) return;/, "Treasury voucher intent: hidden/wrong copy returns false (keep pending), right copy without write consumes silently");
assert.match(treasury, /if \(!isActive\) return false; if \(vouchersOnly\) return false; if \(!canWrite\) return;/, "Treasury transfer intent: hidden/wrong copy returns false (keep pending), right copy without write consumes silently");


// SQLSTATE 22023 must surface actionable Arabic guidance for manufacturing
// validation failures instead of the generic "send a screenshot" fallback.
assert.match(erp, /if \(code === "22023"\)/, "SQLSTATE 22023 must have a dedicated user-facing classification");
assert.match(erp, /first subcontract stage transfers directly from the primary subcontractor/i, "first subcontract stage must explain that no warehouse is selected");
assert.match(erp, /choose the warehouse holding the accepted output from the previous stage/i, "later subcontract stages must explain the required source warehouse");
assert.match(erp, /subcontractor is invalid or inactive/i, "subcontractor validation must explain the required party type");
assert.match(erp, /dispatch warehouse is invalid|issue warehouse is invalid|finished goods warehouse is invalid/i, "manufacturing warehouse validation must explain branch/active requirements");
assert.match(erp, /production order must have all planned materials issued before external dispatch/i, "external dispatch must explain the all-materials-issued prerequisite");
assert.match(erp, /external operations cannot be dispatched after final production receipt/i, "external dispatch must explain the final-receipt lock");
assert.match(erp, /the previous external operation must be completed first/i, "external dispatch must explain previous-stage sequencing");
assert.match(erp, /production order is not ready for external operation receipt/i, "external receipt must explain the production-order readiness gate");
assert.match(erp, /a later operation has already been dispatched/i, "external receipt must explain the downstream-dispatch lock");
assert.match(erp, /complete all previous production operations before receiving this stage/i, "external receipt must explain the previous-stage completion gate");

console.log("Error classification, qty trim and inactive-account picker contracts passed.");
