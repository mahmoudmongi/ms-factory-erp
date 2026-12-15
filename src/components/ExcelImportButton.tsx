import { useRef, useState } from "react";
import { Upload } from "lucide-react";
import type { Language } from "../i18n";
import { readXlsxFirstSheet } from "../lib/xlsxImport";

/**
 * Reusable Excel (.xlsx) import entry point: picks a file, parses its first
 * worksheet with the dependency-free reader in lib/xlsxImport, and hands
 * the raw matrix (header row first) to the host page, which owns column
 * mapping, validation and the actual inserts.
 */
export default function ExcelImportButton({
  language,
  disabled = false,
  onRows,
}: {
  language: Language;
  disabled?: boolean;
  onRows: (rows: string[][], fileName: string) => void | Promise<void>;
}) {
  const ar = language === "ar";
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function handleFile(file: File) {
    setBusy(true);
    setError("");
    try {
      if (file.size > 10 * 1024 * 1024) throw new Error("file too large");
      const rows = await readXlsxFirstSheet(await file.arrayBuffer());
      if (!rows.length) throw new Error(ar ? "الملف فارغ." : "The file is empty.");
      if (rows.length > 5000) throw new Error("too many rows");
      await onRows(rows, file.name);
    } catch {
      setError(ar ? "تعذر قراءة ملف Excel. تأكد أنه ملف .xlsx سليم ثم حاول مجدداً." : "Could not read the Excel file. Make sure it is a valid .xlsx file and try again.");
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  }

  return (
    <>
      <button
        type="button"
        className="catalog-button"
        disabled={disabled || busy}
        onClick={() => inputRef.current?.click()}
        title={ar ? "استيراد من Excel (.xlsx)" : "Import from Excel (.xlsx)"}
      >
        <Upload size={15} />{busy ? "…" : ar ? "استيراد Excel" : "Import Excel"}
      </button>
      <input
        ref={inputRef}
        type="file"
        accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        hidden
        onChange={(e) => { const file = e.target.files?.[0]; if (file) void handleFile(file); }}
      />
      {error && <span className="auth-message error" role="alert" style={{ marginInlineStart: 8 }}>{error}</span>}
    </>
  );
}
