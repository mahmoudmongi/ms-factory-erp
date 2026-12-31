// Design System contract — docs/DESIGN_FOUNDATION.md §§11–14.
// The design decisions are only official if the build refuses to drift from
// them: control heights resolve to one token, hover is limited to icon-only
// controls and pointer-navigation rows, and every notes field uses FormNotes.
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

console.log("Design System contract passed: tokens, control heights, hover policy, FormNotes and rule references are all in line.");
