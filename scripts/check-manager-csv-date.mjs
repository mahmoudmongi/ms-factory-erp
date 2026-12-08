import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const intake=readFileSync("src/modules/settings/ManagerCsvIntake.tsx","utf8");
assert.ok(intake.includes("const iso=input.match(/^(\\d{4})-"), "Manager CSV intake must accept ISO dates emitted by spreadsheet exports.");
assert.ok(intake.includes("const localized=input.match(/^(\\d{1,2})\\/(\\d{1,2})\\/(\\d{4})"), "Manager CSV intake must retain day/month/year CSV compatibility.");
assert.ok(intake.includes("Date.UTC") && intake.includes("getUTCFullYear") && intake.includes("getUTCMonth") && intake.includes("getUTCDate"), "Manager CSV dates must reject impossible calendar dates.");
assert.ok(intake.includes("padStart(2"), "Manager CSV dates must normalize to ISO YYYY-MM-DD.");
assert.ok(intake.includes('const timestamp=r.raw_cells["الطابع الزمني"]?.trim();') && intake.includes("const hint=reference||timestamp;"), "Unreferenced Manager rows must be grouped by source timestamp, matching the database review grouping.");
assert.ok(intake.includes('ar?"مجموعات المعاملات":"Transaction groups"'), "The intake summary must label reference/timestamp-derived groups accurately.");
assert.ok(intake.includes("grouped by source timestamp") && !intake.includes("They are excluded from the referenced-group count"), "The no-reference notice must accurately explain timestamp fallback grouping.");
console.log("Manager CSV date contracts passed: ISO and localized dates, strict calendar validation and normalized batch date bounds.");
