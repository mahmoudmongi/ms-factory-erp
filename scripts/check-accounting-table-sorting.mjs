import { readFileSync } from "node:fs";
import { strict as assert } from "node:assert";
const source=readFileSync("src/modules/accounting/AccountingPage.tsx","utf8");
for(const token of ["visibleAccounts.map(a=><tr","visibleJournals.map(j=><Fragment key={j.id}>","sortedJournals.map(j=>{const total=totalsByJournal.get(j.id);","sortedCostCenters.map(c=><tr","sortedPeriods.map(p=><tr"])assert.ok(source.includes(token),"Accounting table/export must use sorted rows: "+token);
for(const token of ["accountSortKey","journalSortKey","accountSortDirection","journalSortDirection","costCenterSortKey","periodSortKey","costCenterSortDirection","periodSortDirection"])assert.ok(source.includes(token),"Missing accounting sort state: "+token);
assert.ok((source.match(/SortHeader\(/g)||[]).length>=8,true,"Accounting tables must sort from clickable headers (accounts, journals, cost centers, periods) with no separate sort selector");
assert.match(source,/localeCompare\(value\(y\),ar\?\"ar\":\"en\",\{numeric:true,sensitivity:\"base\"\}\)/,"Accounting sorting must respect Arabic/English and numeric values");
console.log("Accounting sorting checks passed for accounts, journals, cost centers and financial periods.");
