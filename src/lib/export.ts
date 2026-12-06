export type ExcelCell = string | number | boolean | null | undefined;

function xml(value: ExcelCell) {
  return String(value ?? "").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;").replace(/'/g,"&apos;");
}

export function downloadExcelFile(filename: string, headers: string[], rows: ExcelCell[][]) {
  const allRows: ExcelCell[][] = [headers, ...rows];
  const sheetRows = allRows.map(row => "<Row>" + row.map(value => {
    const numeric = typeof value === "number" && Number.isFinite(value);
    return '<Cell><Data ss:Type="' + (numeric ? "Number" : "String") + '">' + xml(value) + "</Data></Cell>";
  }).join("") + "</Row>").join("");
  const workbook = '<?xml version="1.0" encoding="UTF-8"?><?mso-application progid="Excel.Sheet"?><Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"><Worksheet ss:Name="MS Factory"><Table>' + sheetRows + "</Table></Worksheet></Workbook>";
  const blob = new Blob(["\uFEFF", workbook], { type: "application/vnd.ms-excel;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename.toLowerCase().endsWith(".xls") ? filename : filename + ".xls";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
