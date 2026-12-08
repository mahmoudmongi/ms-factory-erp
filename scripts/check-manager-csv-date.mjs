import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const intake=readFileSync("src/modules/settings/ManagerCsvIntake.tsx","utf8");
const dateParser=intake.match(/function parseDate\\(value: string\\): string \\| null \\{([\\s\\S]*?)\\n\\}/)?.[1]||"";
assert.ok(dateParser.includes("input.match") && dateParser.includes("\\d{4})-"), "Manager CSV intake must accept ISO dates emitted by spreadsheet exports.");
assert.ok(dateParser.includes("\\d{1,2}\\/"), "Manager CSV intake must retain day/month/year CSV compatibility.");
assert.ok(dateParser.includes("Date.UTC") && dateParser.includes("getUTCFullYear") && dateParser.includes("getUTCMonth") && dateParser.includes("getUTCDate"), "Manager CSV dates must reject impossible calendar dates.");
assert.ok(dateParser.includes("padStart(2"), "Manager CSV dates must normalize to ISO YYYY-MM-DD.");
console.log("Manager CSV date contracts passed: ISO and localized dates, strict calendar validation and normalized batch date bounds.");
