import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = readFileSync("src/modules/products/ProductsPage.tsx", "utf8");
assert.match(source, /const searchableValues=\[p\.sku,p\.name_ar,p\.name_en \?\? "",p\.barcode \?\? "",\.\.\.p\.variants\.flatMap\(variant=>\[variant\.barcode \?\? "",variant\.size_code \?\? "",variant\.color_code \?\? ""\]\)\]/, "Product search must include variant barcode, size and color");
assert.match(source, /searchableValues\.some\(value => value\.toLocaleLowerCase\(\)\.includes\(needle\)\)/, "Search must match every searchable variant field");
assert.match(source, /variantLabels=item\.variants\.filter\(variant=>variant\.barcode\?\.trim\(\)\)/, "Barcode labels must include barcoded variants");
console.log("Product catalog search checks passed: item codes, names, item barcode, variant barcode, size and color.");
