import { useState, type ChangeEvent } from "react";
import { FileSpreadsheet, Upload, X } from "lucide-react";
import type { Language } from "../../i18n";
import { supabase } from "../../lib/supabase";
import { getDatabaseError } from "../../lib/erp";
import { readXlsxFirstSheet } from "../../lib/xlsxImport";
import { sourceLabel, words, type LeadSource } from "./crmShared";

type Props = { language: Language; organizationId: string; branchId: string; sources: LeadSource[]; onClose: () => void; onImported: () => void | Promise<void> };

type Row = { full_name: string; company_name: string; phone: string; phone_alt: string; email: string; governorate: string; city: string; address: string; business_activity: string; interested_products: string; source_code: string; notes: string };

const FIELD_ALIASES: Record<keyof Row, string[]> = {
  full_name: ["الاسم", "اسم العميل", "الاسم الكامل", "name", "full name", "lead name", "customer"],
  company_name: ["الشركة", "المصنع", "اسم الشركة", "company", "factory", "company name"],
  phone: ["الهاتف", "رقم الهاتف", "الموبايل", "phone", "mobile", "primary phone"],
  phone_alt: ["هاتف بديل", "رقم بديل", "alternate phone", "phone 2", "alt phone"],
  email: ["البريد", "البريد الإلكتروني", "email", "e-mail"],
  governorate: ["المحافظة", "governorate", "province", "region"],
  city: ["المدينة", "city", "town"],
  address: ["العنوان", "address"],
  business_activity: ["النشاط", "النشاط التجاري", "activity", "business activity"],
  interested_products: ["المنتجات", "المنتجات المهتم بها", "products", "interested products"],
  source_code: ["المصدر", "source", "lead source"],
  notes: ["ملاحظات", "notes", "remarks"],
};

function normalise(value: string) {
  return value.trim().toLowerCase().replace(/[\s_\-]+/g, " ");
}

function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quoted) {
      if (char === '"' && text[index + 1] === '"') { cell += '"'; index += 1; }
      else if (char === '"') quoted = false;
      else cell += char;
      continue;
    }
    if (char === '"') { quoted = true; continue; }
    if (char === "," || char === ";" || char === "\t") { row.push(cell); cell = ""; continue; }
    if (char === "\n") { row.push(cell); rows.push(row); row = []; cell = ""; continue; }
    if (char === "\r") continue;
    cell += char;
  }
  if (cell.length || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((line) => line.some((value) => value.trim().length));
}

export default function ImportLeadsModal({ language, organizationId, branchId, sources, onClose, onImported }: Props) {
  const ar = language === "ar";
  const t = words(language);
  const db = supabase as any;
  const [rows, setRows] = useState<Row[]>([]);
  const [headers, setHeaders] = useState<string[]>([]);
  const [fileName, setFileName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<{ inserted: number; skipped: { row: number; reason: string; full_name?: string; existing?: string }[] } | null>(null);

  async function pickFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    setError(""); setResult(null); setFileName(file.name);
    try {
      const buffer = await file.arrayBuffer();
      const table = /\.(csv|txt)$/i.test(file.name) ? parseCsv(new TextDecoder("utf-8").decode(buffer)) : await readXlsxFirstSheet(buffer);
      if (!table.length) throw new Error(ar ? "الملف فارغ." : "The file is empty.");
      const head = table[0].map((value) => String(value || ""));
      const index: Partial<Record<keyof Row, number>> = {};
      head.forEach((label, position) => {
        const key = normalise(label);
        for (const field of Object.keys(FIELD_ALIASES) as (keyof Row)[]) {
          if (index[field] !== undefined) continue;
          if (FIELD_ALIASES[field].some((alias) => normalise(alias) === key)) { index[field] = position; return; }
        }
      });
      if (index.full_name === undefined) throw new Error(ar ? "لم يُعثر على عمود الاسم." : "No name column found.");
      const parsed: Row[] = table.slice(1).map((line) => {
        const read = (field: keyof Row) => {
          const position = index[field];
          return position === undefined ? "" : String(line[position] ?? "").trim();
        };
        return {
          full_name: read("full_name"), company_name: read("company_name"), phone: read("phone"), phone_alt: read("phone_alt"),
          email: read("email"), governorate: read("governorate"), city: read("city"), address: read("address"),
          business_activity: read("business_activity"), interested_products: read("interested_products"),
          source_code: read("source_code"), notes: read("notes"),
        };
      }).filter((line) => line.full_name);
      setHeaders(head);
      setRows(parsed);
    } catch (cause) {
      const reason = cause instanceof Error ? cause.message : String(cause);
      setError(ar ? `تعذر قراءة الملف: ${reason}` : `Unable to read the file: ${reason}`);
      setRows([]);
    }
  }

  const validRows = rows.filter((row) => row.full_name && (row.phone || row.email));

  async function commit() {
    if (!db || !validRows.length) return;
    setBusy(true); setError("");
    try {
      const payload = validRows.map((row) => ({ ...row, source_code: resolveSourceCode(row.source_code) }));
      const { data, error: rpcError } = await db.rpc("crm_import_leads", {
        p_organization_id: organizationId, p_branch_id: branchId, p_rows: payload, p_skip_duplicates: true,
      });
      if (rpcError) throw rpcError;
      setResult(data as { inserted: number; skipped: { row: number; reason: string; full_name?: string; existing?: string }[] });
      await onImported();
    } catch (cause) {
      setError(getDatabaseError(cause, language));
    } finally { setBusy(false); }
  }

  function resolveSourceCode(value: string) {
    if (!value) return "";
    const match = sources.find((source) =>
      [source.code, source.name_ar, source.name_en || ""].some((label) => normalise(label) === normalise(value)));
    return match ? match.code : "";
  }

  return <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <div className="catalog-modal wide crm-import-modal" role="dialog" aria-modal="true" aria-label={t.importTitle}>
      <div className="crm-modal-head">
        <div><h2>{t.importTitle}</h2><p>{t.importHint}</p></div>
        <button className="catalog-button icon-only-action" onClick={onClose} aria-label={t.close}><X size={17}/></button>
      </div>

      {error && <div className="auth-message error" role="alert">{error}</div>}

      <div className="crm-import-toolbar">
        <label className="catalog-button">
          <FileSpreadsheet size={15}/>{t.chooseFile}
          <input type="file" accept=".xlsx,.xls,.csv,.txt" hidden onChange={(event) => void pickFile(event)}/>
        </label>
        {fileName && <span className="crm-muted">{fileName}</span>}
        <span className="crm-muted">{t.importRows}: {rows.length} · {t.importValid}: {validRows.length}</span>
        <button className="catalog-button primary" disabled={busy || !validRows.length} onClick={() => void commit()}><Upload size={15}/>{t.importSave}</button>
      </div>

      {!!result && <div className="notice" role="status">
        {t.importDone}: {result.inserted} · {t.importSkipped}: {result.skipped.length}
        {!!result.skipped.length && <ul>{result.skipped.slice(0, 8).map((row) => <li key={`${row.row}-${row.reason}`}>#{row.row} · {row.reason}{row.full_name ? ` · ${row.full_name}` : ""}{row.existing ? ` · ${row.existing}` : ""}</li>)}</ul>}
      </div>}

      {!!rows.length && <div className="panel catalog-table-panel"><div className="table-wrap"><table>
        <thead><tr><th>#</th><th>{t.name}</th><th>{t.company}</th><th>{t.phone}</th><th>{t.email}</th><th>{t.governorate}</th><th>{t.source}</th></tr></thead>
        <tbody>{rows.slice(0, 200).map((row, position) => {
          const valid = !!row.full_name && !!(row.phone || row.email);
          return <tr key={position} className={valid ? "" : "crm-import-invalid"}>
            <td>{position + 1}</td>
            <td>{row.full_name || "—"}</td>
            <td>{row.company_name || "—"}</td>
            <td dir="ltr">{row.phone || "—"}</td>
            <td dir="ltr">{row.email || "—"}</td>
            <td>{row.governorate || "—"}</td>
            <td>{row.source_code ? sourceLabel(sources.find((source) => source.code === resolveSourceCode(row.source_code)), ar) : "—"}</td>
          </tr>;
        })}</tbody>
      </table></div>
        {rows.length > 200 && <div className="empty-state">{ar ? "تُعرض أول 200 صف فقط." : "Showing the first 200 rows only."}</div>}
        <p className="crm-muted">{headers.length ? `${ar ? "الأعمدة" : "Columns"}: ${headers.join(" · ")}` : ""}</p>
      </div>}
    </div>
  </div>;
}
