import { readFileSync } from "node:fs";
import { strict as assert } from "node:assert";

const units = readFileSync("src/modules/units/UnitsPage.tsx", "utf8");
const parties = readFileSync("src/modules/parties/PartiesPage.tsx", "utf8");
const warehouses = readFileSync("src/modules/warehouses/WarehousesPage.tsx", "utf8");
const users = readFileSync("src/modules/users/UsersPage.tsx", "utf8");
const styles = readFileSync("src/ux-polish.css", "utf8");

for (const [name, source] of [["units", units], ["parties", parties]]) {
  assert.match(source, /function toggleSort\(/, name + " must expose a reusable sort toggle");
  assert.match(source, /function sortHeader\(/, name + " headers must expose accessible sort controls");
  assert.match(source, /localeCompare\(/, name + " text sorting must be locale-aware");
  assert.match(source, /sortDirection===\"asc\"\?1:-1/, name + " must support both sort directions");
  assert.match(source, /\.sort\(\(a,b\)=>/, name + " must sort the filtered rows without mutating source state");
}
for (const key of ["party_code", "name", "party_kind", "phone", "email", "credit_limit", "is_active"]) {
  assert.ok(parties.includes('sortHeader(t.' + (key === "party_code" ? "code" : key === "name" ? "name" : key === "party_kind" ? "kind" : key === "phone" ? "phone" : key === "email" ? "email" : key === "credit_limit" ? "credit" : "status") + ',"' + key + '")'), "Party register missing sort field " + key);
}
for (const key of ["username", "email", "role", "branches", "status"]) assert.ok(users.includes('sortHeader(t.' + (key === "username" ? "name" : key === "branches" ? "branch" : key) + ',"' + key + '")'), "User register missing sort field " + key);
for (const key of ["code", "name", "kind", "location", "status"]) assert.ok(warehouses.includes('value="' + key + '"'), "Warehouse cards missing sort option " + key);
assert.match(warehouses, /setSortDirection\(value=>value===\"asc\"\?\"desc\":\"asc\"\)/, "Warehouse cards must reverse sort direction");
assert.match(styles, /\.table-sort-trigger:focus-visible/, "Sortable table headers must be keyboard accessible");
assert.match(styles, /\.warehouse-sort-control/, "Warehouse sort controls must have a responsive layout");
console.log("Reference catalog sorting checks passed for units, parties, users and warehouses.");
