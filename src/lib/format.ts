/** Formats date-only values without timezone shifts using the project-wide dd/mm/yyyy convention. */
export function formatDate(value: string | Date | null | undefined): string {
  if (!value) return "—";
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return "—";
    const day=String(value.getDate()).padStart(2,"0");
    const month=String(value.getMonth()+1).padStart(2,"0");
    return `${day}/${month}/${value.getFullYear()}`;
  }
  const datePart=String(value).slice(0,10);
  const match=/^(\d{4})-(\d{2})-(\d{2})$/.exec(datePart);
  if (match) return `${match[3]}/${match[2]}/${match[1]}`;
  const parsed=new Date(value);
  if (Number.isNaN(parsed.getTime())) return "—";
  return `${String(parsed.getDate()).padStart(2,"0")}/${String(parsed.getMonth()+1).padStart(2,"0")}/${parsed.getFullYear()}`;
}

/** Display label for a currency code: Egyptian pounds read "ج.م" in Arabic;
 *  every other currency keeps its ISO code. */
export function currencyLabel(value: string | null | undefined, arabic: boolean): string {
  const code = String(value ?? "").trim().toUpperCase();
  if (code === "EGP") return arabic ? "ج.م" : "EGP";
  return code;
}

/** Shortens Manager-imported codes for display the way they were coded in
 *  Manager sales ("M-S-138" — three digits). Purchases become "M-P-110";
 *  hex SKUs/party codes ("MGR-019DA21665957C5E") become "M-7C5E"; journal
 *  codes ("MGR-JE-...") become "M-JE-XXXX"; cash receipts ("MGR-R-...")
 *  become "M-R-XXXX"; QA codes ("MGR-QA-RCPT-373") become "M-RCPT-373";
 *  word codes ("MGR-SVC-SUBCONTRACT") drop the MGR- prefix. Native app
 *  codes (SI-/PI-...) pass through unchanged. Display only — the stored
 *  value is never modified — so this helper is applied at every display,
 *  export, print and share site for any code field (sku, barcode aside,
 *  document/journal/receipt/return/delivery numbers, party/warehouse/
 *  operation codes, employee/asset/period codes). Search inputs keep the
 *  raw value and additionally index this shortened form. */
export function shortDocumentNumber(value: string | null | undefined): string {
  const number = String(value ?? "").trim();
  if (!/^MGR-/i.test(number)) return number;
  const rest = number.slice(4);
  const purchase = /^PUR-(?:\d{8}-)?[^-]*?(\d+)(?:-[0-9A-Za-z]{6})?$/i.exec(rest);
  if (purchase) return `M-P-${purchase[1].padStart(3, "0")}`;
  const sales = /^S-(\d+)$/i.exec(rest);
  if (sales) return `M-S-${sales[1].padStart(3, "0")}`;
  const qaTyped = /^QA-([A-Z]+)-(\d+)$/i.exec(rest);
  if (qaTyped) return `M-${qaTyped[1].toUpperCase()}-${qaTyped[2]}`;
  const managerOrder = /^MO-([0-9A-F]+)$/i.exec(rest);
  if (managerOrder) return `M-${managerOrder[1].slice(-4).toUpperCase()}`;
  const journal = /^JE-([0-9A-F]{6,})$/i.exec(rest);
  if (journal) return `M-JE-${journal[1].slice(-4).toUpperCase()}`;
  const receipt = /^R-([0-9A-F]{6,})$/i.exec(rest);
  if (receipt) return `M-R-${receipt[1].slice(-4).toUpperCase()}`;
  const managerHex = /^([0-9A-F]{8,})$/i.exec(rest);
  if (managerHex) return `M-${managerHex[1].slice(-4).toUpperCase()}`;
  if (/^[A-Z][A-Z0-9]*(?:-[A-Z][A-Z0-9]*)+$/i.test(rest) && !/\d/.test(rest)) return rest.toUpperCase();
  const typed = /^([A-Z]+)-.*-(\d+)$/i.exec(rest);
  if (typed) return `M-${typed[1].toUpperCase()}-${typed[2]}`;
  return `M-${rest}`;
}

/** Strips Manager-import reference prefixes from free-text notes/descriptions
 *  for display ("Manager production ref 25 MGR-642129B7FB — فاتورة تطريز…"
 *  shows just "فاتورة تطريز…"). Repeated leading import segments are removed;
 *  ordinary text passes through unchanged. Display only — the stored
 *  notes/description is never modified, and edit fields keep the raw value. */
export function cleanDisplayNote(value: string | null | undefined): string {
  const raw = String(value ?? "").trim();
  // Manager imports keep the original document statement in a technical
  // "وصف المصدر" segment; the statement is the user-facing note.
  const sourceDescription = /(?:^|\|)\s*(?:وصف المصدر|Source description)\s*:\s*([^|]+)/i.exec(raw);
  if (sourceDescription?.[1]?.trim()) return cleanDisplayNote(sourceDescription[1].trim());
  let text = raw;
  const importedPrefix = /^(?:manager\b[^—–\n]{0,80}?mgr-[a-z0-9][a-z0-9-]*\s*(?:—|–|-|$)\s*|manager\b[^—–\n]{0,40}?\bref\s*\d+\s*(?:mgr-[a-z0-9][a-z0-9-]*\s*)?(?:—|–|-|$)\s*|mgr-[a-z0-9][a-z0-9-]*\s*(?:—|–|-|$)\s*)/i;
  while (importedPrefix.test(text)) text = text.replace(importedPrefix, "").trim();
  text = text.replace(/\s*(?:—|–|-)\s*manager\b[^—–\n]{0,80}?mgr-[a-z0-9][a-z0-9-]*\s*$/i, "").trim();
  text = text.replace(/\s*(?:—|–|-)\s*manager\b[^—–\n]{0,40}?\bref\s*\d+\s*(?:mgr-[a-z0-9][a-z0-9-]*\s*)?$/i, "").trim();
  // Import markers that are not part of what the owner typed: "استيراد Manager: …"
  // and "· Manager payment ref 202" segments pasted into the statement text.
  text = text.replace(/^(?:(?:استيراد|import)\s+)?manager\s*[:：]\s*/i, "").trim();
  const segments = text.split(/\s*[·•]\s*/);
  if (segments.length > 1) {
    const kept = segments.filter(segment => !/^(?:(?:استيراد|import)\s+)?manager\b/i.test(segment.trim()));
    if (kept.length) text = kept.join(" · ").trim();
  }
  return text;
}

/** User-facing statement text only: the source note/description, never a
 *  generated journal label. Missing text stays empty so callers can leave the
 *  cell blank instead of inventing a fallback. */
export function originalNote(value: string | null | undefined): string {
  const text = cleanDisplayNote(value);
  if (!text) return "";
  if (/^manager\s+(?:manual\s+)?journal\b/i.test(text)) return "";
  if (/^(?:cash|bank|wallet)\s+(?:receipt|payment|refund)\b.*\b(?:MGR|JV|RV|PV|SI|PI|CN|DN)-/i.test(text)) return "";
  if (/^(?:sales|purchase)\s+(?:invoice|return)\b.*\b(?:MGR|JV|SI|PI|CN|DN)-/i.test(text)) return "";
  if (/^(?:customer|supplier)\s+refund\b.*\b(?:MGR|JV|RV|PV)-/i.test(text)) return "";
  if (/^(?:journal|entry)\b.*\b(?:MGR|JV)-/i.test(text)) return "";
  if (/^(?:MGR|JV|RV|PV|SI|PI|CN|DN)-[A-Z0-9-]+$/i.test(text)) return "";
  if (/^(?:سند|قيد)\s+(?:قبض|صرف|محاسبي|يدوي)\b.*\b(?:MGR|JV|RV|PV)-/i.test(text)) return "";
  const withoutManagerPrefix = text
    .replace(/^manager\s+(?:manual\s+)?(?:journal|payment|receipt|refund|invoice|entry)\s*[:：-]?\s*/i, "")
    .trim();
  return withoutManagerPrefix;
}

/** Shortens a real journal number for display in journal columns. Journal
 *  numbers are built by prefixing the source document number, which repeats
 *  the type: purchase invoice PI-2026-000123 posts journal
 *  "PI-JV-PI-2026-000123" → shown "PI-JV-2026-000123". Cash vouchers post
 *  "JV-RCPT-2026-000123" → shown "RCPT-2026-000123" (the column already says
 *  "Journal"). Manager journals delegate to the MGR- shortening above.
 *  Display only — stored journal_number is never modified — and any other
 *  shape (manual journals) passes through unchanged. */
export function shortJournalNumber(value: string | null | undefined): string {
  const number = String(value ?? "").trim();
  if (!number) return "";
  if (/^MGR-/i.test(number)) return shortDocumentNumber(number);
  const duplicated = /^([A-Z]{2})-JV-\1-(.+)$/i.exec(number);
  if (duplicated) return `${duplicated[1].toUpperCase()}-JV-${duplicated[2]}`;
  const stock = /^JV-STOCK-[A-Z]+-(\d{4}-.+)$/i.exec(number);
  if (stock) return `STOCK-${stock[1]}`;
  const voucher = /^JV-([A-Z]+)-(\d{4})-(\d+)$/i.exec(number);
  if (voucher) return `${voucher[1].toUpperCase()}-${voucher[2]}-${voucher[3]}`;
  return number;
}
