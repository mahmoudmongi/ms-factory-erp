# UI / UX AUDIT — MS Factory ERP

**Stage:** 2 (source + design-system level) · **Date:** 2026-12-27
**Status: PARTIAL.** Pixel-level and interaction-level checks require an authenticated browser session and
are `BLOCKED`. This report states only what the source and CSS actually establish.

## 1. Design system as implemented

| Concern | Implementation | Evidence |
|---|---|---|
| CSS layering | `styles.css` → `mobile-ux-overrides.css` → `ux-polish.css` (three layers, no fourth) | `src/main.tsx` import order |
| Single owner per declaration | enforced by `check:css-conflicts` (part of `check:all`, which passes) | `scripts/check-css-conflicts.mjs` |
| Semantic buttons | `.export-excel-button`, `.clear-filters-button`, `.signout-button`, `.selected`, `.primary` | `src/ux-polish.css` |
| Phone breakpoint | 760 px (cards, pinned totals, safe-area) | `src/mobile-ux-overrides.css` |
| Typography | Times New Roman family, `tabular-nums` for money | `src/styles.css` |
| RTL / LTR | `dir` driven by language; both dictionaries required | `src/i18n.ts`, `TranslationKey = keyof typeof translations.ar` |
| Dark theme | `html[data-theme="dark"]` rules per surface; theme persisted in `localStorage["ms-factory-theme"]` | `src/App.tsx`, CSS |
| Print | dedicated print styles + `jspdf` documents, A4 | `src/lib/pdf.ts`, `check:printable-a4` |

## 2. Source-level risks (no runtime proof yet)

| ID | Risk | Severity |
|---|---|---|
| UX-R1 | New surfaces must be added to the dark-theme rules; `check:all` does not catch a *missing* dark rule for a brand-new class | P3 |
| UX-R2 | `App.tsx` hosts the shell, tabs and navigation; a hidden tab that ignores `isActive` silently keeps polling | P3 |
| UX-R3 | 378 `as any` casts can let a malformed RPC payload render as blank fields rather than as an explicit error | P3 |
| UX-R4 | Print/PDF fidelity has automated structural checks only; no visual comparison was executed | P3 |

## 3. Blocked checks

| ID | Check | Blocker |
|---|---|---|
| UX-01 | 390 / 902 / 1440 px layouts, overlap, pinned totals, safe-area | authenticated browser session |
| UX-02 | Dark mode on every surface | same |
| UX-03 | ar/en completeness in the running UI (no raw keys) | same |
| UX-04 | Keyboard, focus trap, ARIA on modals/pickers | same |
| UX-05 | WCAG AA contrast on semantic colours | same (needs rendered colours) |
| UX-06 | A4 print of each document type | same |

## 4. Verdict

`INCOMPLETE — no visual or interaction claim is certified.` The design-system rules exist, are enforced
by contract scripts, and the layering is disciplined; that is a strong foundation, but it is not the same
as an accepted UI.
