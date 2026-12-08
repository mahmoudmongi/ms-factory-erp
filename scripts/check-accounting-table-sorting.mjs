import { readFileSync } from "node:fs";
import { strict as assert } from "node:assert";
const source=readFileSync("src/modules/accounting/AccountingPage.tsx","utf8");
for(const token of ["sortedAccounts.map(a=><tr","sortedJournals.map(j=><>","sortedJournals.map(j=>{const journalLines="])assert.ok(source.includes(token),"Accounting table/export must use sorted rows: "+token);
for(const token of ["accountSortKey","journalSortKey","accountSortDirection","journalSortDirection"])assert.ok(source.includes(token),"Missing accounting sort state: "+token);
assert.equal((source.match(/aria-label=\{ar\?\"ترتيب حسب\":\"Sort by\"\}/g)||[]).length>=2,true,"Account and journal sort controls must be accessible in Arabic and English");
assert.match(source,/localeCompare\(value\(y\),ar\?\"ar\":\"en\",\{numeric:true,sensitivity:\"base\"\}\)/,"Accounting sorting must respect Arabic/English and numeric values");
console.log("Accounting sorting checks passed for chart of accounts and journal register.");
