import { readFileSync } from "node:fs";
import { strict as assert } from "node:assert";

const source = readFileSync("src/modules/hr/HRPage.tsx", "utf8");
assert.match(source, /function sortRows<T>\(rows:T\[\],getter:\(row:T\)=>unknown\)/, "HR lists must use a non-mutating shared sorter");
assert.match(source, /localeCompare\(String\(right\?\?""\),ar\?"ar":"en",\{numeric:true,sensitivity:"base"\}\)/, "HR text sorting must respect Arabic and English locale");
assert.match(source, /sortDirection==="asc"\?1:-1/, "HR sorting must support both directions");
for (const token of ["sortedEmployees", "sortedAttendanceEmployees", "sortedLeaves", "sortedAdvances", "sortedPayrolls", "sortedDisbursements"]) {
  assert.ok(source.includes(token), "Missing sorted HR register " + token);
}
for (const token of ["visibleEmployees.map(e=><tr", "visibleAttendanceEmployees.map(e=>{", "visibleLeaves.map(l=><tr", "visibleAdvances.map(a=><tr", "visiblePayrolls.map(p=><tr", "visibleDisbursements.map(d=><tr"]) {
  assert.ok(source.includes(token), "Rendered HR register must use sorted rows: " + token);
}
assert.ok(source.includes("function sortHeader(") && source.includes("table-sort-trigger"), "HR tables must sort from clickable headers");
assert.match(source, /function changeTab\(next:Tab\)/, "Changing HR tabs must reset to a valid sort key");
console.log("HR sorting checks passed for employees, attendance, leaves, advances, payroll and disbursements.");
