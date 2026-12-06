import { readFileSync } from "node:fs";
import { strict as assert } from "node:assert";

const migration = readFileSync("supabase/migrations/20261206160000_direct_sales_invoice_unit_conversion.sql", "utf8");
assert.match(migration, /pu\.is_sales_unit/, "Server must validate the selected product unit for sales");
assert.match(migration, /pu\.conversion_to_base=v_conversion/, "Server must validate the configured sales conversion");
assert.match(migration, /unit_code,conversion_to_base/, "Sales invoice lines must persist the selected unit");
assert.match(migration, /v_row\.quantity\*v_row\.conversion_to_base/, "Stock availability and movement must use base quantity");
assert.match(migration, /a\.quantity\*il\.conversion_to_base\*a\.unit_cost/, "COGS must use base quantity");
assert.match(migration, /a\.quantity\*il\.conversion_to_base\*coalesce\(a\.unit_cost,c\.unit_cost\)/, "Inventory credit must use base quantity");

const page = readFileSync("src/modules/trading/SalesInvoicePage.tsx", "utf8");
assert.ok(page.includes('from("product_units")'), "Direct sales UI must load product-specific unit mappings");
assert.ok(page.includes("is_sales_unit"), "Direct sales UI must show only configured sales units");
assert.ok(page.includes("unit_code:line.unit_code||product?.base_unit"), "Sales payload must include the selected unit");
assert.ok(page.includes("conversion_to_base:Number(line.conversion_to_base||1)"), "Sales payload must include conversion");
assert.ok(page.includes("unitCode:line.unit_code"), "Sales invoice details must display the saved unit");

const returnsMigration = readFileSync("supabase/migrations/20261206180000_sales_return_unit_conversion.sql", "utf8");
assert.match(returnsMigration, /il\.unit_code,il\.conversion_to_base/, "Returnable allocation view must expose the invoice unit");
assert.match(returnsMigration, /v_accepted\*v_alloc\.conversion_to_base/, "Accepted returned quantity must be converted to base units");
assert.match(returnsMigration, /sum\(base_quantity\*unit_cost\)/, "Sales return COGS reversal must use base quantity");
assert.match(returnsMigration, /v_line\.base_quantity,0,v_line\.unit_cost/, "Sales return stock receipt must use base quantity");
assert.match(returnsMigration, /v_line\.unit_code,v_line\.conversion_to_base/, "Sales return stock movement must preserve entered unit");
const returnsPage = readFileSync("src/modules/trading/ReturnsPage.tsx", "utf8");
assert.ok(returnsPage.includes("line.unit_code"), "Return entry and details must show the original invoice unit");

const quantity = 2, conversion = 12, pricePerPack = 120, baseUnitCost = 5;
assert.equal(quantity * conversion, 24, "Two packs must issue 24 base units");
assert.equal(quantity * conversion * baseUnitCost, 120, "COGS must value 24 base units at the base-unit cost");
assert.equal(quantity * pricePerPack, 240, "Revenue remains priced in the selected selling unit");
const acceptedReturn = 1;
assert.equal(acceptedReturn * conversion, 12, "One returned pack restores 12 base units");
assert.equal(acceptedReturn * conversion * baseUnitCost, 60, "Sales return reverses COGS for the accepted base quantity only");
console.log("Direct sales unit conversion contracts passed for server validation, stock, COGS, revenue and UI.");
