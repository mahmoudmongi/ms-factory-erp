import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Project rule (PROJECT_RULES.md § مراجعة التعارضات): after ANY edit, study
// conflicts in everything related to the edit and remove them at the source
// — never paper over a conflicting rule with a later override. For CSS that
// means one owner per (media, selector, property) in the final layer:
//   1. No fully-shadowed declaration in any stylesheet: a declaration that
//      loses the cascade for EVERY selector it serves (same file) is dead
//      weight that misleads the next editor — delete it at the source and
//      keep the winner as the single owner.
//   2. ux-polish.css (the final layer) must have NO duplicate
//      (media, selector, property) with different values at all — not even
//      partial ones from grouped selector lists; split the list instead.
//   3. Same-block progressive fallbacks (e.g. min-height:100vh; …:100dvh)
//      are intentional and exempt.
// Cross-file layering (styles.css → mobile-ux-overrides.css → ux-polish.css)
// is the designed architecture: later files are the theme/UX owners and may
// restyle base values. New shadowing must be added in the owning layer only.

const FILES = ["src/styles.css", "src/mobile-ux-overrides.css", "src/ux-polish.css"];
const FINAL_LAYER = "src/ux-polish.css";

function parse(rawText) {
  // Strip comments (preserving offsets/lines) so a comment before an @media
  // header can never be mistaken for part of the selector.
  const text = rawText.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "));
  const blocks = [];
  const mediaStack = [];
  let i = 0, segStart = 0, block = null;
  const skipString = (j) => { const q = text[j]; j++; while (j < text.length) { if (text[j] === "\\") { j += 2; continue; } if (text[j] === q) return j + 1; j++; } return j; };
  const skipComment = (j) => { const e = text.indexOf("*/", j + 2); return e < 0 ? text.length : e + 2; };
  const lineAt = (idx) => { let n = 1; for (let k = 0; k < idx; k++) if (text[k] === "\n") n++; return n; };
  while (i < text.length) {
    const ch = text[i];
    if (ch === '"' || ch === "'") { i = skipString(i); continue; }
    if (ch === "/" && text[i + 1] === "*") { i = skipComment(i); continue; }
    if (!block && ch === "{") {
      const rawHeader = text.slice(segStart, i);
      const header = rawHeader.trim().replace(/\s+/g, " ");
      const headerStart = segStart + (rawHeader.length - rawHeader.trimStart().length);
      if (header.startsWith("@")) mediaStack.push(header);
      else if (header) {
        block = { headerStart, line: lineAt(headerStart), bodyStart: i + 1,
          media: mediaStack.join(">"),
          selectors: header.split(",").map((s) => s.trim().replace(/\s+/g, " ")).filter(Boolean), decls: [] };
      }
      segStart = i + 1; i++; continue;
    }
    if (block && ch === "}") {
      let dStart = block.bodyStart, j = block.bodyStart, depth = 0;
      const pushDecl = (end) => {
        const slice = text.slice(dStart, end); const ci = slice.indexOf(":");
        if (ci < 0) return;
        const prop = slice.slice(0, ci).trim().toLowerCase();
        const val = slice.slice(ci + 1).trim().replace(/\s+/g, " ");
        if (!prop || !val || prop.startsWith("/*")) return;
        block.decls.push({ prop, value: val });
      };
      while (j < i) {
        const c = text[j];
        if (c === '"' || c === "'") { j = skipString(j); continue; }
        if (c === "/" && text[j + 1] === "*") { j = skipComment(j); continue; }
        if (c === "(") depth++; else if (c === ")") depth = Math.max(0, depth - 1);
        else if (c === ";" && depth === 0) { pushDecl(j); dStart = j + 1; }
        j++;
      }
      pushDecl(i);
      blocks.push(block); block = null; segStart = i + 1; i++; continue;
    }
    if (!block && ch === "}") { mediaStack.pop(); segStart = i + 1; i++; continue; }
    i++;
  }
  return blocks;
}

const failures = [];
for (const file of FILES) {
  const blocks = parse(readFileSync(file, "utf8"));
  blocks.forEach((b, bi) => { b.id = bi; b.decls.forEach((d, di) => { d.id = bi + ":" + di; d.blockLine = b.line; }); });
  const groups = new Map();
  for (const b of blocks) {
    if (b.media.includes("keyframes")) continue;
    for (const d of b.decls) for (const sel of b.selectors) {
      if (sel.includes("&")) continue;
      const key = b.media + "|" + sel + "|" + d.prop;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push({ decl: d, sel });
    }
  }
  const verdict = new Map();
  for (const [key, entries] of groups) {
    const decls = entries.map((e) => e.decl);
    if (decls.length === 1) {
      const v = verdict.get(decls[0].id) || { wins: false, loses: false };
      v.wins = true; verdict.set(decls[0].id, v);
      continue;
    }
    if (new Set(decls.map((d) => d.value)).size < 2) {
      for (const d of decls) { const v = verdict.get(d.id) || { wins: false, loses: false }; v.wins = true; verdict.set(d.id, v); }
      continue;
    }
    const blockIds = decls.map((d) => d.id.split(":")[0]);
    if (new Set(blockIds).size !== blockIds.length) continue; // same-block fallback
    const imp = (d) => /!important\s*$/.test(d.value) ? 1 : 0;
    let winner = decls[0];
    for (const d of decls) if (imp(d) >= imp(winner)) winner = d;
    const [media, sel, prop] = key.split("|");
    if (file === FINAL_LAYER) {
      failures.push(`${file}:${entries[0].decl.blockLine} duplicate "${prop}" for "${sel}"${media ? " in " + media : ""} — final layer must have a single owner (values: ${[...new Set(decls.map((d) => d.value))].join(" | ")}). Split the selector list or delete the shadowed declaration at the source.`);
    }
    for (const d of decls) {
      const v = verdict.get(d.id) || { wins: false, loses: false };
      if (d === winner) v.wins = true; else v.loses = true;
      verdict.set(d.id, v);
    }
  }
  for (const b of blocks) for (const d of b.decls) {
    const v = verdict.get(d.id);
    if (v && v.loses && !v.wins) {
      failures.push(`${file}:${d.blockLine} fully-shadowed declaration "${d.prop}: ${d.value}" under "${b.selectors.join(", ")}" never wins — delete it at the source (keep the winning owner).`);
    }
  }
}

// Table/code ownership spot-checks (the original wrapping disaster):
const ux = readFileSync(FINAL_LAYER, "utf8");
assert.match(ux, /td:not\(\.document-number\) \{ overflow-wrap: anywhere; \}/, "Mobile anywhere-breaks must exclude .document-number code cells at the source.");
assert.match(ux, /td\.document-number[^{]*\{ white-space: nowrap/, "Code cells must own a nowrap rule in the final CSS layer.");
assert.match(ux, /\.table-wrap th, \.table-wrap td \{ padding: 6px 9px; \}/, "Table cell padding must have its single owner rule in ux-polish.css.");
assert.doesNotMatch(ux, /\.table-wrap th, \.table-wrap td \{ padding: 7px 10px; \}/, "Shadowed table-cell padding rule must stay deleted (single owner above).");

assert.deepEqual(failures, [], "CSS conflicts found (remove at the source, keep the winner):\n" + failures.join("\n"));
console.log("CSS conflict contracts passed: no fully-shadowed declarations, final layer has a single owner per selector+property, code cells never break mid-code.");
