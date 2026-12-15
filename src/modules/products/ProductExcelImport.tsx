import { useState } from "react";
import { X } from "lucide-react";
import type { Language } from "../../i18n";
import { supabase } from "../../lib/supabase";
import { getErpScope, getDatabaseError, fetchAllRows } from "../../lib/erp";
import { invalidateQueryCache } from "../../lib/queryCache";
import ExcelImportButton from "../../components/ExcelImportButton";
import PlaceholderSelect from "../../components/PlaceholderSelect";

type WarehouseOption = { id: string; code: string; name_ar: string; name_en: string | null };
type UnitOption = { code: string; name_ar: string; name_en: string | null };
type ProductTypeOption = { code: string; name_ar: string; name_en: string | null };
type ImportRow = { nameAr: string; nameEn: string; kind: string; unit: string; barcode: string; reorder: number; canManufacture: boolean | null; canPurchaseReady: boolean | null; error: string };

/**
 * Product import from Excel (.xlsx): parse -> validate -> preview ->
 * create through create_product_for_warehouse -> audit in import_logs.
 * Used from the item catalog toolbar and from Settings > Import Tools.
 * Reference lists (warehouses/units/types) come from props when the host
 * page already loaded them, otherwise they are fetched on first use.
 */
export default function ProductExcelImport({
  language,
  canWrite = true,
  warehouses: warehousesProp,
  units: unitsProp,
  productTypes: productTypesProp,
  onImported,
}: {
  language: Language;
  canWrite?: boolean;
  warehouses?: WarehouseOption[];
  units?: UnitOption[];
  productTypes?: ProductTypeOption[];
  onImported?: () => void;
}) {
  const ar = language === "ar";
  const [preview, setPreview] = useState<{ fileName: string; rows: ImportRow[] } | null>(null);
  const [warehouseId, setWarehouseId] = useState("");
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [refs, setRefs] = useState<{ warehouses: WarehouseOption[]; units: UnitOption[]; productTypes: ProductTypeOption[] } | null>(null);
  const warehouses = warehousesProp || refs?.warehouses || [];
  const productTypes = productTypesProp || refs?.productTypes || [];
  const kindLabel = (kind: string) => productTypes.find((x) => x.code === kind)?.[ar ? "name_ar" : "name_en"] || productTypes.find((x) => x.code === kind)?.name_ar || kind;

  async function loadRefs() {
    if (warehousesProp && unitsProp && productTypesProp) return { warehouses: warehousesProp, units: unitsProp, productTypes: productTypesProp };
    if (refs) return refs;
    if (!supabase) throw new Error("no supabase");
    const scope = await getErpScope();
    const [w, u, pt] = await Promise.all([
      fetchAllRows<WarehouseOption>((supabase as any).from("warehouses").select("id,code,name_ar,name_en").eq("branch_id", scope.branchId).eq("is_active", true).order("code")),
      fetchAllRows<UnitOption>(supabase.from("units_of_measure").select("code,name_ar,name_en").eq("is_active", true).order("code")),
      fetchAllRows<ProductTypeOption>((supabase as any).from("product_types").select("code,name_ar,name_en").eq("organization_id", scope.organizationId).eq("is_active", true).order("code")),
    ]);
    const loaded = { warehouses: w.data || [], units: u.data || [], productTypes: pt.data || [] };
    setRefs(loaded);
    return loaded;
  }

  async function prepare(matrix: string[][], fileName: string) {
    setError(""); setNotice("");
    const data = await loadRefs();
    const headers = (matrix[0] || []).map((h) => String(h || "").trim().toLowerCase());
    const findCol = (...aliases: string[]) => headers.findIndex((h) => aliases.includes(h));
    const cols = {
      nameAr: findCol("الاسم بالعربية", "name_ar", "الاسم", "name"),
      nameEn: findCol("الاسم بالإنجليزية", "name_en"),
      kind: findCol("النوع", "type", "product_kind", "kind"),
      unit: findCol("الوحدة الأساسية", "الوحدة", "unit", "base_unit"),
      barcode: findCol("الباركود", "barcode"),
      reorder: findCol("حد إعادة الطلب", "reorder", "reorder_level"),
      canManufacture: findCol("قابل للتصنيع", "can_manufacture"),
      canPurchaseReady: findCol("قابل للشراء جاهزاً", "قابل للشراء جاهزا", "can_purchase_ready"),
    };
    if (cols.nameAr < 0) { setError(ar ? "الملف يجب أن يحتوي عمود «الاسم بالعربية»." : "The file must include an Arabic name column."); return; }
    const parseFlag = (value: string): { value: boolean | null; invalid: boolean } => {
      const v = String(value || "").trim().toLowerCase();
      if (["نعم", "yes", "true", "1"].includes(v)) return { value: true, invalid: false };
      if (["لا", "no", "false", "0"].includes(v)) return { value: false, invalid: false };
      return v === "" ? { value: null, invalid: false } : { value: null, invalid: true };
    };
    const kindByLabel = (value: string): string => {
      const v = String(value || "").trim();
      if (!v) return "raw_material";
      const byCode = data.productTypes.find((x) => x.code === v);
      if (byCode) return byCode.code;
      const byLabel = data.productTypes.find((x) => x.name_ar === v || x.name_en === v);
      return byLabel?.code || v;
    };
    const unitCode = (value: string): string => {
      const v = String(value || "").trim();
      const byCode = data.units.find((x) => x.code === v);
      if (byCode) return byCode.code;
      const byName = data.units.find((x) => x.name_ar === v || x.name_en === v);
      return byName?.code || "";
    };
    const rows: ImportRow[] = matrix.slice(1)
      .filter((row) => row.some((c) => String(c || "").trim() !== ""))
      .map((row) => {
        const nameAr = String(row[cols.nameAr] || "").trim();
        const unit = cols.unit >= 0 ? unitCode(String(row[cols.unit] || "")) : "";
        const kind = cols.kind >= 0 ? kindByLabel(String(row[cols.kind] || "")) : "raw_material";
        const canManufacture = cols.canManufacture >= 0 ? parseFlag(String(row[cols.canManufacture] || "")) : { value: null, invalid: false };
        const canPurchaseReady = cols.canPurchaseReady >= 0 ? parseFlag(String(row[cols.canPurchaseReady] || "")) : { value: null, invalid: false };
        const reorderRaw = cols.reorder >= 0 ? String(row[cols.reorder] || "").trim() : "";
        const reorderInvalid = reorderRaw !== "" && !Number.isFinite(Number(reorderRaw));
        const error = !nameAr ? (ar ? "الاسم مطلوب" : "Name required")
          : !unit ? (ar ? "الوحدة مطلوبة أو غير معروفة" : "Unit required or unknown")
          : !data.productTypes.some((x) => x.code === kind) ? (ar ? "النوع غير معروف" : "Unknown type")
          : (canManufacture.invalid || canPurchaseReady.invalid) ? (ar ? "قيمة تصنيف غير مفهومة (نعم/لا)" : "Unrecognized classification value (yes/no)")
          : reorderInvalid ? (ar ? "حد إعادة طلب غير رقمي" : "Non-numeric reorder level") : "";
        return {
          nameAr, nameEn: cols.nameEn >= 0 ? String(row[cols.nameEn] || "").trim() : "",
          kind, unit, barcode: cols.barcode >= 0 ? String(row[cols.barcode] || "").trim() : "",
          reorder: reorderInvalid ? 0 : Math.max(0, Number(reorderRaw) || 0),
          canManufacture: canManufacture.value, canPurchaseReady: canPurchaseReady.value, error,
        };
      });
    if (!rows.length) { setError(ar ? "لا توجد صفوف بيانات في الملف." : "No data rows in the file."); return; }
    setWarehouseId(data.warehouses[0]?.id || "");
    setPreview({ fileName, rows });
  }

  async function confirm() {
    if (!supabase || !preview || !warehouseId) return;
    setImporting(true); setError("");
    try {
      const scope = await getErpScope();
      const errors: string[] = [];
      let inserted = 0;
      let failed = 0;
      for (const [index, row] of preview.rows.entries()) {
        if (row.error) { failed += 1; errors.push(`#${index + 2}: ${row.error}`); continue; }
        const result = await (supabase as any).rpc("create_product_for_warehouse", {
          p_organization_id: scope.organizationId, p_warehouse_id: warehouseId,
          p_name_ar: row.nameAr, p_name_en: row.nameEn, p_product_kind: row.kind,
          p_base_unit: row.unit, p_barcode: row.barcode || null, p_reorder_level: row.reorder, p_variants: [],
        });
        if (result.error) { failed += 1; errors.push(`#${index + 2}: ${result.error.code || "error"}`); continue; }
        inserted += 1;
        const newId = result.data?.[0]?.id;
        if (newId && (row.canManufacture !== null || row.canPurchaseReady !== null)) {
          const flags = await (supabase as any).from("products").update({ can_manufacture: row.canManufacture, can_purchase_ready: row.canPurchaseReady }).eq("id", newId);
          if (flags.error) errors.push(`#${index + 2}: classification flags not saved (${flags.error.code || "error"})`);
        }
      }
      const logResult = await (supabase as any).from("import_logs").insert({
        organization_id: scope.organizationId, branch_id: scope.branchId, user_id: scope.userId,
        entity_type: "products", file_name: preview.fileName,
        total_rows: preview.rows.length, inserted_rows: inserted, failed_rows: failed,
        status: failed === preview.rows.length ? "failed" : "completed",
        details: { errors: errors.slice(0, 50) },
      });
      if (logResult.error) errors.push(`import_logs: ${logResult.error.code || "error"}`);
      setPreview(null);
      setNotice(ar ? `تم استيراد ${inserted} صنف${failed ? ` وفشل ${failed}` : ""}.` : `Imported ${inserted} item(s)${failed ? `, ${failed} failed` : ""}.`);
      invalidateQueryCache("erp-reference:");
      invalidateQueryCache("products:");
      onImported?.();
    } catch (e) {
      setError(getDatabaseError(e, language));
    } finally {
      setImporting(false);
    }
  }

  if (!canWrite) return null;
  return (
    <>
      <ExcelImportButton language={language} disabled={importing} onRows={prepare} />
      {error && <div className="auth-message error" role="alert">{error}</div>}
      {notice && <div className="auth-message success">{notice}</div>}
      {preview && (
        <div className="modal-backdrop" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget && !importing) setPreview(null); }}>
          <div className="catalog-modal wide" role="dialog" aria-modal="true">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <div>
                <h2>{ar ? "معاينة استيراد الأصناف من Excel" : "Import Items from Excel Preview"}</h2>
                <p>{preview.fileName} · {preview.rows.length} {ar ? "صف" : "row(s)"} · {preview.rows.filter((r) => r.error).length} {ar ? "غير صالح" : "invalid"}</p>
              </div>
              <button className="catalog-button icon-only-action" onClick={() => setPreview(null)} disabled={importing} title={ar ? "إغلاق" : "Close"} aria-label={ar ? "إغلاق" : "Close"}><X size={17} /></button>
            </div>
            <label>{ar ? "المخزن" : "Warehouse"}<PlaceholderSelect value={warehouseId} required hint={ar ? "اختر المخزن" : "Select warehouse"} label={ar ? "المخزن" : "Warehouse"} onChange={(e) => setWarehouseId(e.target.value)}>{warehouses.map((w) => <option key={w.id} value={w.id}>{ar ? w.name_ar : (w.name_en || w.name_ar)}</option>)}</PlaceholderSelect></label>
            <div className="table-wrap" style={{ marginTop: 12 }}>
              <table>
                <thead><tr><th>{ar ? "الاسم بالعربية" : "Arabic Name"}</th><th>{ar ? "النوع" : "Type"}</th><th>{ar ? "الوحدة" : "Unit"}</th><th>{ar ? "الباركود" : "Barcode"}</th><th>{ar ? "الحالة" : "Status"}</th></tr></thead>
                <tbody>{preview.rows.slice(0, 20).map((r, i) => <tr key={i}><td>{r.nameAr || "—"}</td><td>{kindLabel(r.kind)}</td><td>{r.unit || "—"}</td><td>{r.barcode || "—"}</td><td>{r.error ? <span className="negative-value">{r.error}</span> : "✓"}</td></tr>)}</tbody>
                <tfoot><tr><th>{ar ? "الإجمالي" : "Total"}: {preview.rows.length}</th><th /><th /><th /><th /></tr></tfoot>
              </table>
            </div>
            {preview.rows.length > 20 && <p className="caption">{ar ? "يُعرض أول 20 صفاً فقط." : "Showing first 20 rows only."}</p>}
            <div className="catalog-form-actions">
              <button type="button" className="catalog-button" onClick={() => setPreview(null)} disabled={importing}>{ar ? "إلغاء" : "Cancel"}</button>
              <button type="button" className="catalog-button primary" onClick={() => void confirm()} disabled={importing || !warehouseId || preview.rows.every((r) => r.error)}>{importing ? "…" : ar ? "تأكيد الاستيراد" : "Confirm Import"}</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
