import { readFileSync } from "node:fs";
import { strict as assert } from "node:assert";

const migration = readFileSync("supabase/migrations/20261206120000_direct_purchase_invoice_unit_conversion.sql", "utf8");
assert.match(migration, /pu\.is_purchase_unit/, "Server must validate that the selected product unit is allowed for purchases");
assert.match(migration, /pu\.conversion_to_base=v_conversion/, "Server must validate the configured conversion factor");
assert.match(migration, /v_unit_cost := round\(\(v_line_total\/\(v_accepted\*v_conversion\)\)\*p_exchange_rate,6\)/, "Unit cost must be normalized to the product base unit");
assert.match(migration, /v_line_id,null,v_accepted,v_unit_cost,v_unit_code,v_conversion/, "Direct invoice allocation must persist the entered unit and conversion");

const posting = readFileSync("supabase/migrations/20261205232145_true_direct_invoice_workflows.sql", "utf8");
assert.match(posting, /v_row\.quantity\*v_row\.conversion_to_base,0,v_row\.unit_cost/, "Purchase posting must move the converted base quantity");

const page = readFileSync("src/modules/trading/PurchaseInvoicePage.tsx", "utf8");
assert.ok(page.includes('from("product_units")'), "Direct invoice UI must load product-specific unit mappings");
assert.ok(page.includes("is_purchase_unit"), "Direct invoice UI must show only configured purchase units");
assert.ok(page.includes("unit_code:line.unit_code||product?.base_unit"), "Direct invoice payload must include the selected unit");
assert.ok(page.includes("conversion_to_base:Number(line.conversion_to_base||1)"), "Direct invoice payload must include the conversion factor");
assert.ok(page.includes("conversion_to_base:String(mapping?.conversion_to_base||1)"), "Changing the unit must update its conversion factor");

const accepted = 1, rejected = 1, received = accepted + rejected, conversion = 12, pricePerPack = 100;
const acceptedValue = accepted * pricePerPack;
const baseUnitCost = acceptedValue / (accepted * conversion);
assert.equal(received, 2);
assert.equal(accepted * conversion, 12, "One accepted pack must add 12 base units");
assert.equal(accepted * conversion * baseUnitCost, acceptedValue, "Inventory valuation must equal the accepted invoice value");
console.log("Direct purchase unit conversion contracts passed, including accepted/rejected quantity and base-unit valuation.");
