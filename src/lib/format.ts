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

/** Shortens Manager-imported document numbers for display so they match the
 *  native sales/purchase code style (e.g. PI-20261206-000110). The original
 *  reference stays untouched in the database and on official documents. */
export function shortDocumentNumber(value: string | null | undefined): string {
  const number = String(value ?? "").trim();
  const purchase = /^MGR-PUR-(\d{8})-(\d+)-PURXLS$/i.exec(number);
  if (purchase) return `PI-${purchase[1]}-${purchase[2].padStart(6, "0")}`;
  const sales = /^MGR-S-(\d+)$/i.exec(number);
  if (sales) return `SI-${sales[1].padStart(6, "0")}`;
  return number;
}
