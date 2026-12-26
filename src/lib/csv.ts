const FORMULA_START = /^[=+\-@\t\r]/;
const PLAIN_NUMBER = /^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/;

// Spreadsheet apps execute any cell that starts with = + - @, so a customer name
// typed as "=HYPERLINK(...)" would run on the accountant's machine. Numbers must
// stay numbers (a negative amount is not a formula), so only non-numeric cells
// get the text marker.
export function csvCell(value: unknown): string {
  const text = String(value ?? "");
  const guarded = text && !PLAIN_NUMBER.test(text) && FORMULA_START.test(text) ? "'" + text : text;
  return '"' + guarded.replace(/"/g, '""') + '"';
}

export function toCsv(rows: unknown[][]): string {
  return "\uFEFF" + rows.map(row => row.map(csvCell).join(",")).join("\r\n");
}
