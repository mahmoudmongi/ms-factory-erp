import { readFileSync } from "node:fs";
import { strict as assert } from "node:assert";

const component = readFileSync("src/components/BarcodeLabelPrinter.tsx", "utf8");
const inventory = readFileSync("src/modules/inventory/InventoryPage.tsx", "utf8");

const patternBlock = component.match(/const PATTERNS = \[([\s\S]*?)\];/);
assert.ok(patternBlock, "Code 128 symbol table must exist");
const patterns = [...patternBlock[1].matchAll(/"([0-9]+)"/g)].map(match => match[1]);
assert.equal(patterns.length, 107, "Code 128 table must contain all 107 standard symbols");
assert.equal(patterns[104], "211214", "Code 128B start symbol must match ISO/IEC 15417");
assert.equal(patterns[106], "2331112", "Code 128 stop symbol must match ISO/IEC 15417");

assert.match(component, /const codes = \[104,/);
assert.match(component, /checksum % 103/);
assert.match(component, /ch\.charCodeAt\(0\) >= 32/);
assert.match(component, /widthMm > 46/);
assert.match(component, /quietZoneModules = 10/);
assert.match(component, /preserveAspectRatio="none"/);
assert.match(component, /shapeRendering="crispEdges"/);
assert.ok(component.includes("${widthMm}mm"), "Barcode SVG must preserve its physical module width");
assert.match(component, /@page\{size:50mm 30mm;margin:0\}/);
assert.match(component, /break-after:page/);
assert.match(component, /Math\.min\(100/);
assert.match(component, /invalid\.length > 0/);
assert.match(inventory, /BarcodeLabelPrinter/);
assert.match(inventory, /Print Barcode Labels/);
assert.match(inventory, /طباعة ملصقات الباركود/);
assert.match(inventory, /products=\{products\} variants=\{variants\}/);

console.log("Barcode label contract passed: Code 128 table, checksum, scannable sizing, print layout and inventory integration.");
