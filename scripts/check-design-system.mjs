// Design System contract — docs/DESIGN_FOUNDATION.md §§11–14 + §17.
// The design decisions are only official if the build refuses to drift from
// them: control heights resolve to one token, hover is limited to icon-only
// controls and pointer-navigation rows, every notes field uses FormNotes, and
// no selection control opens on pointerdown or on touch-driven focus.
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const DOC = "docs/DESIGN_FOUNDATION.md";
const POLISH = "src/ux-polish.css";
const LAYERS = ["src/styles.css", "src/mobile-ux-overrides.css", POLISH];

// ── 1. The standard itself must exist and keep its binding chapters.
const doc = readFileSync(DOC, "utf8");
for (const section of [
  "## 11) الارتفاعات والمقاسات المعتمدة",
  "## 12) الحالات والتفاعل (Hover / Focus / Disabled)",
  "## 13) النماذج والمودالات (ترتيب الحقول الإلزامي)",
  "## 14) الفلاتر وترتيب الأقسام",
  "## 15) الحراسة الآلية",
  "## 17) Mobile Touch Interaction Standards",
  "## 18) Mobile Button Content & Text Containment Standards",
]) {
  assert.ok(doc.includes(section), `Design System document is missing "${section}"`);
}

// ── 2. Every token the document promises is declared once, in the final layer.
const css = readFileSync(POLISH, "utf8");
const documentedTokens = [...new Set([...doc.matchAll(/`(--(?:erp|mobile)-[a-z0-9-]+)`/g)].map((m) => m[1]))];
assert.ok(documentedTokens.length >= 8, "the token table in §11/§12 looks empty");
for (const token of documentedTokens) {
  const declared = (css.match(new RegExp(`${token}\\s*:`, "g")) || []).length;
  assert.equal(declared, 1, `${token} must be declared exactly once in ${POLISH} (found ${declared})`);
}

// ── 3. Height tokens cannot be re-declared by an earlier or later layer.
const HEIGHT_TOKENS = ["--erp-control-height", "--erp-control-height-sm", "--mobile-control-height", "--erp-notes-height", "--mobile-touch-target"];
for (const file of LAYERS) {
  const layer = readFileSync(file, "utf8");
  for (const token of HEIGHT_TOKENS) {
    if (file === POLISH) continue;
    assert.ok(!new RegExp(`${token}\\s*:`).test(layer), `${file} must not redefine ${token} — edit ${POLISH} instead`);
  }
}

// ── 4. No bespoke control heights: a field/button/tab may only size to a token.
const CONTROL_SELECTOR = /(input|select|textarea|button|catalog-button|inventory-tabs|dashboard-tabs|primary-button|report-filters|catalog-filters|form-grid|catalog-form)/;
const RECORDED_EXCEPTIONS = [
  /nav-item/,            // mobile sidebar rows: 42px reading/touch row, not a field
  /menu-toggle|theme-toggle/, // 38px icon toggles (touch target)
  /icon-only-action|row-icon-button/, // icon-only buttons keep a 30–32px touch square
  /bottom-nav|bottom-more/, // fixed mobile bottom navigation
  /global-filter-bar/,   // container bar, not a control
  /unit-mapping-check|unit-mapping-card/, // checkbox row + icon square
  /company-logo-upload/, // image drop zone
  /balance-value-link/,  // inline link row
  /statement-filter-count/, // read-only counter chip
];
const ruleBlocks = (source) => {
  const blocks = [];
  const re = /([^{}]+)\{([^{}]*)\}/g;
  let match;
  while ((match = re.exec(source))) blocks.push({ selector: match[1].trim().replace(/\s+/g, " "), body: match[2] });
  return blocks;
};
// ── 3b. .form-notes owns its full-width rule alone. A comma group with focus
// selectors would give every focused input width:100% and reflow toolbars.
for (const { selector, body } of ruleBlocks(css.replace(/\/\*[\s\S]*?\*\//g, ""))) {
  const parts = selector.split(",").map((part) => part.trim()).filter(Boolean);
  if (!parts.some((part) => /\.form-notes$/.test(part))) continue;
  assert.equal(parts.length, 1, `"${selector}" groups .form-notes with other selectors — keep its layout rule separate`);
  assert.match(body, /grid-column\s*:\s*1\s*\/\s*-1/, "the .form-notes rule must own grid-column: 1 / -1");
  assert.match(body, /width\s*:\s*100%/, "the .form-notes rule must own width: 100%");
}
for (const file of LAYERS) {
  for (const { selector, body } of ruleBlocks(readFileSync(file, "utf8"))) {
    const heights = [...body.matchAll(/min-height\s*:\s*(\d+(?:\.\d+)?)px/g)].map((m) => Number(m[1]));
    if (!heights.length) continue;
    if (!CONTROL_SELECTOR.test(selector)) continue;
    if (RECORDED_EXCEPTIONS.some((allowed) => allowed.test(selector))) continue;
    for (const height of heights) {
      assert.ok(
        height < 28 || height > 48,
        `${file}: "${selector}" sets min-height:${height}px on a control — use --erp-control-height / --erp-control-height-sm / --mobile-control-height (docs/DESIGN_FOUNDATION.md §11)`,
      );
    }
  }
}

// ── 5. Hover policy: icon-only buttons and pointer-navigation rows only.
const HOVER_ALLOWED = [
  /workspace-tab-close/,
  /search-select-clear/,
  /erp-select-option/,
  /product-picker-list/,
  /erp-date-pick/,
  /notification-delete/,
  /global-filter-clear/,
  /row-icon-button/,
  /nav-order-actions/,
  /menu-toggle/,
  /account-action/,
  /clickable-document-row/,
  /product-name-link|balance-value-link/,
  /color-swatch-option|color-palette-swatch/, // colour picker: option list + icon-only swatch buttons
  /color-tracking-chip|color-swatch-trigger/, // colour chips are selection toggles inside the item card
  /treasury-summary-card|crm-card|financial-card-clickable/, // interactive navigation cards (no arrow of their own)
];
for (const file of LAYERS) {
  for (const { selector } of ruleBlocks(readFileSync(file, "utf8"))) {
    if (!selector.includes(":hover")) continue;
    for (const part of selector.split(",").map((s) => s.trim()).filter(Boolean)) {
      if (!part.includes(":hover")) continue;
      assert.ok(
        HOVER_ALLOWED.some((allowed) => allowed.test(part)),
        `${file}: hover on "${part}" is not allowed — hover belongs to icon-only buttons and pointer-navigation rows (docs/DESIGN_FOUNDATION.md §12)`,
      );
    }
  }
}

// ── 6. Notes fields: the shared component owns position, size and spacing.
const walk = (dir) => readdirSync(dir).flatMap((name) => {
  const path = join(dir, name);
  return statSync(path).isDirectory() ? walk(path) : path.endsWith(".tsx") ? [path] : [];
});
for (const file of walk("src")) {
  if (file.endsWith(join("components", "FormNotes.tsx"))) continue;
  const source = readFileSync(file, "utf8");
  const handwritten = source.match(/<textarea[^>]*value=\{[^}]*[Nn]otes[^}]*\}/);
  assert.equal(
    handwritten,
    null,
    `${file}: notes textarea must use <FormNotes/> (docs/DESIGN_FOUNDATION.md §13) — found ${handwritten?.[0].slice(0, 60)}`,
  );
}

// ── 7. The rule files must point at the standard.
for (const file of ["AGENTS.md", "PROJECT_RULES.md"]) {
  assert.ok(readFileSync(file, "utf8").includes("DESIGN_FOUNDATION.md"), `${file} must reference docs/DESIGN_FOUNDATION.md as the binding design standard`);
}

// ── 8. Mobile touch standards (§17): a selection list opens on a completed tap.
const tapSource = readFileSync("src/lib/tapIntent.ts", "utf8");
assert.match(tapSource, /TAP_MOVE_LIMIT\s*=\s*\d+/, "tapIntent must define the movement threshold");
assert.match(tapSource, /TAP_TIME_LIMIT\s*=\s*\d+/, "tapIntent must define the press-time limit");
assert.match(tapSource, /pointercancel/i, "tapIntent must drop a tap when the browser takes the gesture for scrolling");

const selectSource = readFileSync("src/lib/searchableSelect.ts", "utf8");
assert.ok(selectSource.includes('from "./tapIntent"'), "searchableSelect must use the shared tap guard");
const pointerDownBody = selectSource.slice(selectSource.indexOf("function onPointerDown"), selectSource.indexOf("function onPointerMove"));
assert.ok(!/\bopen\(select/.test(pointerDownBody), "searchableSelect must not open on pointerdown — open on the completed tap (§17)");
assert.ok(!/e\.preventDefault\(/.test(pointerDownBody), "searchableSelect must not preventDefault on pointerdown: that blocks page scrolling (§17)");
assert.ok(selectSource.includes("function onPointerUp"), "searchableSelect must open on pointerup (a completed tap)");
assert.ok(/pointercancel/.test(selectSource), "searchableSelect must cancel the pending tap when scrolling starts");

for (const file of ["src/components/SearchSelect.tsx", "src/components/ProductPicker.tsx"]) {
  const source = readFileSync(file, "utf8");
  assert.ok(source.includes("useTapGesture"), `${file} must open through the shared tap gesture (§17)`);
  assert.match(source, /focusedByPointer\(\)/, `${file} must not open on focus that a pointer produced (§17)`);
  assert.match(source, /onPointerUp=\{tap\.onPointerUp\}/, `${file} must open on the completed pointer tap (§17)`);
}

// No file may open a list from the raw start of a press.
for (const file of walk("src")) {
  const source = readFileSync(file, "utf8");
  const rawOpen = source.match(/on(?:PointerDown|TouchStart|MouseDown)=\{[^}]*setOpen\(true\)/);
  assert.equal(rawOpen, null, `${file}: opening a list on press-start is forbidden — open on a completed tap (docs/DESIGN_FOUNDATION.md §17)`);
  assert.equal(
    /touch-action\s*:\s*none/.test(source) && file.endsWith(".css"),
    false,
    `${file}: touch-action:none is forbidden on page/field level — it kills natural scrolling (§17)`,
  );
}

// ── 9. Button text containment (§18): the label stays inside the control.
const BUTTON_SELECTOR = /(\.catalog-button|\.dashboard-shortcut|\.primary-button|\.export-excel-button|\.clear-filters-button|\.signout-button|\.settings-section-toggle)/;
const ICON_ONLY = /icon-only-action|row-icon-button|menu-toggle|theme-toggle/;
for (const file of LAYERS) {
  for (const { selector, body } of ruleBlocks(readFileSync(file, "utf8"))) {
    for (const part of selector.split(",").map((s) => s.trim()).filter(Boolean)) {
      if (!BUTTON_SELECTOR.test(part) || ICON_ONLY.test(part)) continue;
      // Only the control itself: a descendant (icon, label span) owns its own box.
      if (!/(\.catalog-button|\.dashboard-shortcut|\.primary-button|\.export-excel-button|\.clear-filters-button|\.signout-button|\.settings-section-toggle)(?::[a-z-]+(?:\([^)]*\))?)?$/.test(part)) continue;
      assert.ok(
        !/(^|;)\s*height\s*:/.test(body),
        `${file}: "${part}" sets a fixed height — a text button must grow with its label, keep min-height from the token (docs/DESIGN_FOUNDATION.md §18)`,
      );
      assert.ok(
        !/(^|;)\s*text-overflow\s*:/.test(body),
        `${file}: "${part}" clips its label with text-overflow — clipping button text is forbidden (§18)`,
      );
      assert.ok(
        !/(^|;)\s*overflow\s*:\s*hidden/.test(body),
        `${file}: "${part}" hides overflow on a text button — the label must never be clipped (§18)`,
      );
    }
  }
}
const shortcutChips = (readFileSync(POLISH, "utf8").match(/\.dashboard-shortcuts-row \.dashboard-shortcut \{([^}]*)\}/g) || []).pop();
assert.ok(shortcutChips, "dashboard quick-action chips must be styled in the final layer");
assert.ok(!/(^|;)\s*height\s*:/.test(shortcutChips), "a quick-action chip must not lock its height — a wrapped label must grow the box (§18)");
assert.match(readFileSync(POLISH, "utf8"), /@media \(max-width: 760px\) \{[\s\S]{0,700}?\.dashboard-shortcuts-row \{ display: grid; grid-template-columns: repeat\(2, minmax\(0, 1fr\)\); gap: 6px; \}/, "dashboard quick actions are two equal columns on phones, sized by the widest label (§18)");

console.log("Design System contract passed: tokens, control heights, hover policy, FormNotes, mobile touch standards, button text containment and rule references are all in line.");
