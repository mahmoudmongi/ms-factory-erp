import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { csvCell, toCsv } from "../src/lib/csv.mjs";

// A spreadsheet runs any cell that starts with = + - @, so an exported customer
// name like "=cmd|'/c calc'!A1" would execute on the accountant's machine.
assert.equal(csvCell("=HYPERLINK(\"http://evil\",\"x\")"), "\"'=HYPERLINK(\"\"http://evil\"\",\"\"x\"\")\"");
assert.equal(csvCell("+1+1"), "\"'+1+1\"");
assert.equal(csvCell("-1+1"), "\"'-1+1\"");
assert.equal(csvCell("@SUM(A1)"), "\"'@SUM(A1)\"");
assert.equal(csvCell("\tTAB"), "\"'\tTAB\"");
assert.equal(csvCell("customer"), "\"customer\"");
assert.equal(csvCell('say "hi"'), "\"say \"\"hi\"\"\"");
assert.equal(csvCell(null), "\"\"");
assert.equal(csvCell(undefined), "\"\"");

// A signed amount is a number, not a formula: it must survive as a number.
assert.equal(csvCell(-12.5), "\"-12.5\"");
assert.equal(csvCell("+30.25"), "\"+30.25\"");
assert.equal(csvCell("1e-7"), "\"1e-7\"");

assert.ok(toCsv([["a", 1], []]).startsWith("\uFEFF"), "the BOM is what makes Excel read Arabic correctly");
assert.equal(toCsv([["=1", "b"]]), "\uFEFF\"'=1\",\"b\"");

// Every CSV a browser can download must go through the helper.
const files = [];
const walk = dir => { for (const entry of readdirSync(dir, { withFileTypes: true })) {
  const path = `${dir}/${entry.name}`;
  if (entry.isDirectory()) walk(path);
  else if (/\.tsx?$/.test(entry.name)) files.push(path);
} };
walk("src");
const csvProducers = files.filter(path => /new Blob\([^)]*text\/csv/.test(readFileSync(path, "utf8")));
assert.ok(csvProducers.length > 0, "expected at least one CSV export");
for (const path of csvProducers) {
  const source = readFileSync(path, "utf8");
  assert.match(source, /from "(\.\.\/)+(lib\/)?csv(\.mjs)?"/, `${path} builds a CSV without the csvCell/toCsv helper`);
  assert.doesNotMatch(source, /row\.map\(value=>'"'\+String/, `${path} still escapes CSV cells by hand`);
}
console.log(`Export safety: ${csvProducers.length} CSV producer(s) use the guarded helper.`);
