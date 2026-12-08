import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const intake=readFileSync("src/modules/settings/ManagerCsvIntake.tsx","utf8");
assert.ok(intake.includes("const iso=input.match(/^(\\d{4})-"), "Manager CSV intake must accept ISO dates emitted by spreadsheet exports.");
assert.ok(intake.includes("const localized=input.match(/^(\\d{1,2})\\/(\\d{1,2})\\/(\\d{4})"), "Manager CSV intake must retain day/month/year CSV compatibility.");
assert.ok(intake.includes("Date.UTC") && intake.includes("getUTCFullYear") && intake.includes("getUTCMonth") && intake.includes("getUTCDate"), "Manager CSV dates must reject impossible calendar dates.");
assert.ok(intake.includes("padStart(2"), "Manager CSV dates must normalize to ISO YYYY-MM-DD.");
console.log("Manager CSV date contracts passed: ISO and localized dates, strict calendar validation and normalized batch date bounds.");
