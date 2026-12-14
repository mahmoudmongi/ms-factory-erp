import { readFileSync } from "node:fs";
import { strict as assert } from "node:assert";

const source = readFileSync("src/modules/products/ProductsPage.tsx", "utf8");
const styles = readFileSync("src/ux-polish.css", "utf8");
const tableStart = source.indexOf('<div className="table-wrap"><table>');
const tableEnd = source.indexOf("</table>", tableStart);
const picker = source.indexOf('onClick={()=>setShowColumnPicker(v=>!v)}', tableEnd);

assert.ok(tableStart >= 0 && tableEnd > tableStart, "Products table must render");
assert.ok(picker > tableEnd, "Column chooser control must appear after the products table");
assert.match(source, /function toggleSort\(key:string\)/, "Product table must expose a reusable sort toggle");
assert.match(source, /onClick=\{\(\)=>toggleSort\(key\)\}/, "Column headers must be clickable sort controls");
assert.doesNotMatch(source, /sortDirection==="asc"\?"↑":"↓"/, "Sort headers must not show arrow glyphs; the active column is underlined instead");
assert.match(source, /table-sort-button\$\{sortKey===key\?" active":""\}/, "The active sort column must be marked without an arrow glyph");
assert.match(source, /setVisibleColumns\(v=>\(\{\.\.\.v,\[key\]:e\.target\.checked\}\)\)/, "Column chooser must update visible columns");
assert.match(source, /tableColumns\?\.products/, "Product column preferences must load from the signed-in profile");
assert.match(source, /tableColumns:\s*\{\.\.\.\(current\.tableColumns\|\|\{\}\),products:visibleColumns\}/, "Product column visibility must persist in the per-user profile preferences");
assert.match(source, /catalog-modal product-editor-modal/, "Product editor modal must have an isolated layout scope");
assert.match(styles, /\.product-editor-modal \.catalog-form-actions\s*\{[^}]*position:\s*static/s, "Product editor action row must scroll with the form instead of sticking over fields");
assert.doesNotMatch(source, /saveVariantBarcode/, "Sizes/colors must not offer a per-variant barcode editor; the barcode belongs to the product itself");
assert.doesNotMatch(source, /variantDraft\.barcode/, "Add-variant form must not collect a variant barcode");
assert.doesNotMatch(source, /variant\.barcode/, "Variant labels/printing must not use per-variant barcodes");
assert.ok(source.includes('const labels=item.barcode?.trim()?[{barcode:item.barcode.trim(),detail:""}]:[];'), "Barcode label printing must use only the general product barcode");
assert.match(source, /p_barcode:draft\.barcode\.trim\(\)\|\|null/, "Product form must keep the general product barcode field");

console.log("Product table sorting and end-of-table column chooser checks passed.");
