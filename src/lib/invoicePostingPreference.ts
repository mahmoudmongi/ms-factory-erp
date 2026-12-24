const STORAGE_KEY = "ms-factory-invoice-post-immediately";

/** Remember the last explicit choice without changing the product default. */
export function readInvoicePostImmediately(defaultValue = true): boolean {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    return stored === null ? defaultValue : stored === "true";
  } catch {
    return defaultValue;
  }
}

export function rememberInvoicePostImmediately(value: boolean): void {
  try {
    localStorage.setItem(STORAGE_KEY, String(value));
  } catch {
    /* Storage can be unavailable in private mode; the checkbox still works for this session. */
  }
}
