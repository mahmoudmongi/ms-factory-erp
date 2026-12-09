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

/** Shortens Manager-imported document numbers for display the way they were
 *  coded in Manager sales ("M-S-138" — three digits). Purchases become
 *  "M-P-110". Native app codes (SI-/PI-...) pass through unchanged, and the
 *  original reference stays untouched in the database and official documents. */
export function shortDocumentNumber(value: string | null | undefined): string {
  const number = String(value ?? "").trim();
  const purchase = /^MGR-PUR-(?:\d{8}-)?[^-]*?(\d+)(?:-[0-9A-Za-z]{6})?$/i.exec(number);
  if (purchase) return `M-P-${purchase[1].padStart(3, "0")}`;
  const sales = /^MGR-S-(\d+)$/i.exec(number);
  if (sales) return `M-S-${sales[1].padStart(3, "0")}`;
  const managerOrder = /^MGR-MO-([0-9A-F]+)$/i.exec(number);
  if (managerOrder) return `M-${managerOrder[1].slice(-4).toUpperCase()}`;
  const managerHex = /^MGR-([0-9A-F]{12,})$/i.exec(number);
  if (managerHex) return `M-${managerHex[1].slice(-4).toUpperCase()}`;
  return number;
}
