/**
 * Shared behaviour for the two searchable dropdowns (SearchSelect, ProductPicker).
 *
 * Both components keep their own open/highlight state; everything that decides
 * *which* row a keyboard action commits lives here so the rule can never drift
 * between screens: Tab adopts an explicitly highlighted row or the single
 * remaining match, never an arbitrary first row.
 */
export type ComboboxItem = { id: string; name: string; searchText?: string };

export const COMBOBOX_RESULT_LIMIT = 12;

export function dedupeOptions<T extends ComboboxItem>(options: T[]): T[] {
  const seen = new Set<string>();
  const unique: T[] = [];
  for (const option of options) {
    if (seen.has(option.id)) continue;
    seen.add(option.id);
    unique.push(option);
  }
  return unique;
}

export function filterOptions<T extends ComboboxItem>(options: T[], query: string, limit = COMBOBOX_RESULT_LIMIT): T[] {
  const needle = query.trim().toLowerCase();
  const matches = needle
    ? options.filter(o => `${o.name} ${o.searchText || ""}`.toLowerCase().includes(needle))
    : options;
  return matches.slice(0, limit);
}

/**
 * Row committed by Tab. Requires either an explicit highlight (arrow keys or
 * pointer) or exactly one remaining match after the user typed something, so a
 * plain Tab through an untouched field never picks a random row.
 */
export function tabCommitTarget<T extends ComboboxItem>(
  rows: T[],
  highlight: number,
  highlightTouched: boolean,
  query: string,
): T | null {
  if (!rows.length) return null;
  if (highlightTouched) return rows[highlight] || null;
  if (query.trim() && rows.length === 1) return rows[0];
  return null;
}

export function stepHighlight(current: number, length: number, direction: 1 | -1): number {
  if (length <= 0) return 0;
  if (direction === 1) return Math.min(current + 1, length - 1);
  return Math.max(current - 1, 0);
}

/** Copy shown when nothing matches; a dead end without a next step is a UX defect. */
export function noResultsText(language: string | undefined, fallback?: string): string {
  if (fallback) return fallback;
  return language === "en" ? "No matching results — try another word" : "لا توجد نتائج مطابقة — جرّب كلمة أخرى";
}
