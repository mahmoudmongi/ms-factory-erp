import { readFileSync } from "node:fs";
import { strict as assert } from "node:assert";
const source = readFileSync("src/components/DateRangeFilter.tsx", "utf8");
assert.match(source, /useEffect, useRef, useState/, "Date range component must retain a stable initial callback");
assert.match(source, /const initialRange=useRef\(\{from,to\}\)/, "Initial visible dates must be retained");
assert.match(source, /useEffect\(\(\)=>\{onChangeRef\.current\(initialRange\.current\.from,initialRange\.current\.to\);\},\[\]\)/, "Default visible period must be applied to the parent query state on mount");
const toolbar = source.slice(source.indexOf('return <div className="erp-period-filter"'));
const expected = ["onExport&&", "Clear filters", "Select period", "Year", "Month", "Week", "Today"];
let previous = -1;
for (const token of expected) { const index = toolbar.indexOf(token); assert.ok(index > previous, "Toolbar order must remain Export → Clear → Period → Year → Month → Week → Today"); previous = index; }
console.log("Date range initial state synchronization and toolbar order contracts passed.");
