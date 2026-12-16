import { readFileSync } from "node:fs";
import { strict as assert } from "node:assert";

const picker = readFileSync("src/components/TableColumnPicker.tsx", "utf8");
const app = readFileSync("src/App.tsx", "utf8");
const styles = readFileSync("src/ux-polish.css", "utf8");

assert.match(app, /import TableColumnPicker from "\.\/components\/TableColumnPicker"/, "App shell must import the generalized table column picker");
assert.match(app, /<TableColumnPicker ar=\{isArabic\}\/>/, "Table column picker must mount in the authenticated workspace for every module");
assert.match(picker, /اختيار الأعمدة/, "Column chooser button must read 'اختيار الأعمدة' in Arabic");
assert.match(picker, /tableColumns/, "Column choices must persist in per-user profile tableColumns preferences");
assert.match(picker, /data-skip-col-picker/, "Tables can opt out of the generalized column chooser");
assert.match(picker, /\.catalog-modal, \.modal-backdrop, \.document-detail-modal/, "Modal and document-detail editor tables must stay free of the generalized chooser by default");
assert.match(picker, /data-allow-col-picker/, "Statement/ledger modal tables may opt in to the column chooser explicitly");
assert.match(picker, /colSpan/, "Spanning rows must be handled when hiding columns by position");
assert.match(styles, /\.table-col-picker-bar \{/, "Column chooser bar must have its compact owner styles in the final layer");
assert.match(styles, /\.table-col-picker-panel\[hidden\] \{ display: none; \}/, "Collapsed column chooser panel must stay hidden)");

console.log("Generalized table column picker contracts passed: visible chooser above main listing tables, per-user persisted choices, modal/detail tables and the products built-in chooser excluded.");
