import { useEffect, useState } from "react";
import { X, FileSpreadsheet, ListChecks } from "lucide-react";
import type { Language } from "../../i18n";
import { supabase } from "../../lib/supabase";
import { getErpScope, getDatabaseError, fetchAllRows, localDateString } from "../../lib/erp";
import { invalidateQueryCache } from "../../lib/queryCache";
import ExcelImportButton from "../../components/ExcelImportButton";
import PlaceholderSelect from "../../components/PlaceholderSelect";
import { downloadExcelFile } from "../../lib/export";

type WarehouseOption = { id: string; code: string; name_ar: string; name_en: string | null };
type UnitOption = { code: string; name_ar: string; name_en: string | null };
type ProductTypeOption = { code: string; name_ar: string; name_en: string | null };
type PartyOption = { id: string; party_code: string; name_ar: string; name_en: string | null; party_kind: string };
type ProductOption = { id: string; sku: string; barcode: string | null; name_ar: string; name_en: string | null; base_unit: string; product_kind: string };
type VariantOption = { id: string; product_id: string; size_code: string | null; color_code: string | null };
type AccountOption = { id: string; code: string; name_ar: string; name_en: string | null; currency_code?: string | null; legacy_bank_account_id?: string | null };
type ImportEntity = "products" | "sales" | "purchases" | "receipts" | "payments" | "parties" | "warehouses";
type ImportJob = { label: string; error: string; run: (scope: Awaited<ReturnType<typeof getErpScope>>) => Promise<string | null> };
type Refs = {
  warehouses: WarehouseOption[]; units: UnitOption[]; productTypes: ProductTypeOption[];
  parties: PartyOption[]; products: ProductOption[]; variants: VariantOption[];
  cashBoxes: AccountOption[]; banks: AccountOption[]; wallets: AccountOption[];
  currencies: string[]; baseCurrency: string;
};

const ENTITIES: Array<{ key: ImportEntity; ar: string; en: string }> = [
  { key: "products", ar: "الأصناف", en: "Items" },
  { key: "sales", ar: "فواتير المبيعات", en: "Sales Invoices" },
  { key: "purchases", ar: "فواتير المشتريات", en: "Purchase Invoices" },
  { key: "receipts", ar: "سندات القبض", en: "Receipt Vouchers" },
  { key: "payments", ar: "سندات الصرف", en: "Payment Vouchers" },
  { key: "parties", ar: "العملاء والموردون", en: "Customers & Suppliers" },
  { key: "warehouses", ar: "المخازن", en: "Warehouses" },
];

function num(value: unknown): number { return Number(String(value ?? "").replace(/,/g, "").trim()); }
function parseDate(value: unknown): string {
  const v = String(value ?? "").trim();
  if (!v) return "";
  if (/^\d{4}-\d{2}-\d{2}/.test(v)) return v.slice(0, 10);
  const dmy = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(v);
  if (dmy) return `${dmy[3]}-${dmy[2].padStart(2, "0")}-${dmy[1].padStart(2, "0")}`;
  const serial = Number(v);
  if (Number.isFinite(serial) && serial > 20000 && serial < 80000) {
    const d = new Date(Date.UTC(1899, 11, 30) + Math.floor(serial) * 86400000);
    return d.toISOString().slice(0, 10);
  }
  return "";
}

/**
 * Excel import engine (Settings > Import Tools, plus the quick button in the
 * item catalog). Every entity ships a downloadable template; imports are
 * validated row-by-row, previewed, then created as DRAFTS through the same
 * RPCs/inserts the screens use (sales/purchase one-step RPCs with
 * auto_stock_effect=false, cash-document draft RPC, direct party/warehouse
 * inserts) and audited in import_logs. Nothing is ever posted by import.
 */
export default function ProductExcelImport({
  language,
  canWrite = true,
  panel = false,
  warehouses: warehousesProp,
  units: unitsProp,
  productTypes: productTypesProp,
  onImported,
}: {
  language: Language;
  canWrite?: boolean;
  panel?: boolean;
  warehouses?: WarehouseOption[];
  units?: UnitOption[];
  productTypes?: ProductTypeOption[];
  onImported?: () => void;
}) {
  const ar = language === "ar";
  const [entity, setEntity] = useState<ImportEntity>("products");
  const [preview, setPreview] = useState<{ entity: ImportEntity; fileName: string; jobs: ImportJob[] } | null>(null);
  const [warehouseId, setWarehouseId] = useState("");
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [refs, setRefs] = useState<Refs | null>(null);
  const [history, setHistory] = useState<Array<{ id: string; entity_type: string; file_name: string | null; total_rows: number; inserted_rows: number; failed_rows: number; status: string; created_at: string }>>([]);

  async function loadHistory() {
    if (!supabase) return;
    const { data, error: histError } = await (supabase as any).from("import_logs").select("id,entity_type,file_name,total_rows,inserted_rows,failed_rows,status,created_at").order("created_at", { ascending: false }).limit(20);
    if (!histError) setHistory(data || []);
  }
  useEffect(() => { if (panel) void loadHistory(); }, [panel]); // eslint-disable-line react-hooks/exhaustive-deps

  async function loadRefs(): Promise<Refs> {
    if (refs) return refs;
    if (!supabase) throw new Error("no supabase");
    const scope = await getErpScope();
    const db = supabase as any;
    const [w, u, pt, parties, products, variants, cashBoxes, banks, wallets, currencies, org] = await Promise.all([
      warehousesProp ? { data: warehousesProp, error: null } : fetchAllRows<WarehouseOption>(db.from("warehouses").select("id,code,name_ar,name_en").eq("branch_id", scope.branchId).eq("is_active", true).order("code")),
      unitsProp ? { data: unitsProp, error: null } : fetchAllRows<UnitOption>(db.from("units_of_measure").select("code,name_ar,name_en").eq("is_active", true).order("code")),
      productTypesProp ? { data: productTypesProp, error: null } : fetchAllRows<ProductTypeOption>(db.from("product_types").select("code,name_ar,name_en").eq("organization_id", scope.organizationId).eq("is_active", true).order("code")),
      fetchAllRows<PartyOption>(db.from("parties").select("id,party_code,name_ar,name_en,party_kind").eq("organization_id", scope.organizationId).eq("is_active", true).order("party_code")),
      fetchAllRows<ProductOption>(db.from("products").select("id,sku,barcode,name_ar,name_en,base_unit,product_kind").eq("organization_id", scope.organizationId).eq("is_active", true).order("sku")),
      fetchAllRows<VariantOption>(db.from("product_variants").select("id,product_id,size_code,color_code").eq("organization_id", scope.organizationId)),
      fetchAllRows<AccountOption & { account_code: string }>(db.from("cash_boxes").select("id,account_code,name_ar,name_en,currency_code").eq("branch_id", scope.branchId).eq("is_active", true).order("account_code")).then((r) => ({ data: (r.data || []).map((x) => ({ id: x.id, code: x.account_code, name_ar: x.name_ar, name_en: x.name_en, currency_code: x.currency_code })), error: r.error })),
      fetchAllRows<any>(db.from("bank_accounts").select("id,bank_code,bank_name_ar,bank_name_en,currency_code,wallet_account_id").eq("branch_id", scope.branchId).eq("is_active", true).is("wallet_account_id", null).order("bank_code")).then((r) => ({ data: (r.data || []).map((x) => ({ id: x.id, code: x.bank_code, name_ar: x.bank_name_ar, name_en: x.bank_name_en, currency_code: x.currency_code })), error: r.error })),
      fetchAllRows<any>(db.from("wallet_accounts").select("id,wallet_code,name_ar,name_en,legacy_bank_account_id").eq("branch_id", scope.branchId).eq("is_active", true).order("wallet_code")).then((r) => ({ data: (r.data || []).map((x) => ({ id: x.id, code: x.wallet_code, name_ar: x.name_ar, name_en: x.name_en, legacy_bank_account_id: x.legacy_bank_account_id })), error: r.error })),
      fetchAllRows<{ code: string }>(db.from("currencies").select("code").eq("is_active", true).order("code")),
      db.from("organizations").select("base_currency").eq("id", scope.organizationId).single(),
    ]);
    const loaded: Refs = {
      warehouses: (w.data as WarehouseOption[]) || [], units: (u.data as UnitOption[]) || [], productTypes: (pt.data as ProductTypeOption[]) || [],
      parties: (parties.data as PartyOption[]) || [], products: (products.data as ProductOption[]) || [], variants: (variants.data as VariantOption[]) || [],
      cashBoxes: (cashBoxes.data as AccountOption[]) || [], banks: (banks.data as AccountOption[]) || [], wallets: (wallets.data as AccountOption[]) || [],
      currencies: (((currencies.data as Array<{ code: string }>) || []).map((c) => c.code)),
      baseCurrency: org.data?.base_currency || "EGP",
    };
    setRefs(loaded);
    return loaded;
  }

  const findParty = (data: Refs, value: string) => {
    const v = value.trim();
    return data.parties.find((p) => p.party_code === v) || data.parties.find((p) => p.name_ar === v || p.name_en === v) || null;
  };
  const findWarehouse = (data: Refs, value: string) => {
    const v = value.trim();
    return data.warehouses.find((w) => w.code === v) || data.warehouses.find((w) => w.name_ar === v || w.name_en === v) || null;
  };
  const findProduct = (data: Refs, value: string) => {
    const v = value.trim();
    return data.products.find((p) => p.sku === v) || data.products.find((p) => p.barcode === v) || data.products.find((p) => p.name_ar === v || p.name_en === v) || null;
  };
  const findVariant = (data: Refs, productId: string, value: string) => {
    const v = value.trim();
    if (!v) return null;
    const parts = v.split("/").map((x) => x.trim());
    return data.variants.find((x) => x.product_id === productId && ((x.size_code || "") === parts[0] || (x.color_code || "") === parts[0] || [x.size_code, x.color_code].filter(Boolean).join(" / ") === v)) || null;
  };
  const genNumber = (prefix: string, date: string) => `${prefix}-${(date || localDateString()).replaceAll("-", "")}-${crypto.randomUUID().slice(0, 6).toUpperCase()}`;

  function templateFor(key: ImportEntity, data: Refs) {
    const wh = data.warehouses[0]?.code || "WH-001";
    const partyCode = data.parties[0]?.party_code || "CUST-001";
    const sku = data.products[0]?.sku || "SKU-001";
    const unit = data.units[0]?.code || "";
    const kind = data.productTypes.find((x) => x.code === "raw_material")?.code || data.productTypes[0]?.code || "raw_material";
    const cashCode = data.cashBoxes[0]?.code || "CASH-001";
    const cur = data.baseCurrency;
    switch (key) {
      case "products": return { file: ar ? "قالب-الأصناف" : "Template-Items", headers: [ar ? "الاسم بالعربية" : "name_ar", ar ? "الاسم بالإنجليزية" : "name_en", ar ? "النوع" : "product_kind", ar ? "الوحدة الأساسية" : "base_unit", ar ? "الباركود" : "barcode", ar ? "حد إعادة الطلب" : "reorder_level", ar ? "قابل للتصنيع" : "can_manufacture", ar ? "قابل للشراء جاهزاً" : "can_purchase_ready"], row: [ar ? "مثال: صنف جديد" : "Example: New Item", "Example Item", kind, unit, "", 0, ar ? "نعم" : "yes", ar ? "لا" : "no"] };
      case "parties": return { file: ar ? "قالب-الأطراف" : "Template-Parties", headers: [ar ? "الكود" : "party_code", ar ? "الاسم بالعربية" : "name_ar", ar ? "الاسم بالإنجليزية" : "name_en", ar ? "النوع" : "party_kind", ar ? "الهاتف" : "phone", ar ? "البريد الإلكتروني" : "email", ar ? "الرقم الضريبي" : "tax_number", ar ? "حد الائتمان" : "credit_limit"], row: ["CUST-001", ar ? "مثال: عميل جديد" : "Example: New Customer", "Example Customer", ar ? "عميل" : "customer", "", "", "", 0] };
      case "warehouses": return { file: ar ? "قالب-المخازن" : "Template-Warehouses", headers: [ar ? "الكود" : "code", ar ? "الاسم بالعربية" : "name_ar", ar ? "الاسم بالإنجليزية" : "name_en", ar ? "النوع" : "warehouse_type", ar ? "الموقع" : "location"], row: ["WH-001", ar ? "مثال: مخزن جديد" : "Example: New Warehouse", "Example Warehouse", "raw_materials", ""] };
      case "sales": return { file: ar ? "قالب-فواتير-المبيعات" : "Template-Sales-Invoices", headers: [ar ? "رقم الفاتورة" : "invoice_number", ar ? "العميل" : "party_code", ar ? "التاريخ" : "invoice_date", ar ? "المخزن" : "warehouse_code", ar ? "العملة" : "currency", ar ? "سعر الصرف" : "exchange_rate", ar ? "الصنف (SKU)" : "sku", ar ? "المقاس / اللون" : "variant", ar ? "البيان" : "description", ar ? "الكمية" : "quantity", ar ? "سعر الوحدة" : "unit_price", ar ? "الخصم" : "discount"], row: ["SI-001", partyCode, localDateString(), wh, cur, 1, sku, "", "", 1, 100, 0] };
      case "purchases": return { file: ar ? "قالب-فواتير-المشتريات" : "Template-Purchase-Invoices", headers: [ar ? "رقم الفاتورة" : "invoice_number", ar ? "المورد" : "party_code", ar ? "التاريخ" : "invoice_date", ar ? "المخزن" : "warehouse_code", ar ? "العملة" : "currency", ar ? "سعر الصرف" : "exchange_rate", ar ? "الصنف (SKU)" : "sku", ar ? "المقاس / اللون" : "variant", ar ? "البيان" : "description", ar ? "الوارد" : "received_quantity", ar ? "المرفوض" : "rejected_quantity", ar ? "سعر الوحدة" : "unit_price", ar ? "الخصم" : "discount"], row: ["PI-001", partyCode, localDateString(), wh, cur, 1, sku, "", "", 1, 0, 100, 0] };
      case "receipts": return { file: ar ? "قالب-سندات-القبض" : "Template-Receipts", headers: [ar ? "التاريخ" : "date", ar ? "الطرف" : "party_code", ar ? "طريقة الدفع" : "payment_method", ar ? "الخزنة / البنك / المحفظة" : "account_code", ar ? "المبلغ" : "amount", ar ? "العملة" : "currency", ar ? "سعر الصرف" : "exchange_rate", ar ? "مرجع" : "reference", ar ? "البيان" : "description"], row: [localDateString(), partyCode, ar ? "نقدي" : "cash", cashCode, 100, cur, 1, "", ""] };
      case "payments": return { file: ar ? "قالب-سندات-الصرف" : "Template-Payments", headers: [ar ? "التاريخ" : "date", ar ? "الطرف" : "party_code", ar ? "طريقة الدفع" : "payment_method", ar ? "الخزنة / البنك / المحفظة" : "account_code", ar ? "المبلغ" : "amount", ar ? "العملة" : "currency", ar ? "سعر الصرف" : "exchange_rate", ar ? "مرجع" : "reference", ar ? "البيان" : "description"], row: [localDateString(), partyCode, ar ? "نقدي" : "cash", cashCode, 100, cur, 1, "", ""] };
    }
  }

  async function downloadTemplate(key: ImportEntity) {
    const data = await loadRefs();
    const t = templateFor(key, data);
    downloadExcelFile(t.file, t.headers, [t.row]);
  }

  function colIndex(headers: string[], ...aliases: string[]) { return headers.findIndex((h) => aliases.includes(h)); }

  async function prepare(matrix: string[][], fileName: string) {
    setError(""); setNotice("");
    const data = await loadRefs();
    const activeEntity: ImportEntity = panel ? entity : "products";
    const headers = (matrix[0] || []).map((h) => String(h || "").trim().toLowerCase());
    const rows = matrix.slice(1).filter((row) => row.some((c) => String(c || "").trim() !== ""));
    const jobs: ImportJob[] = [];
    const cell = (row: string[], idx: number) => (idx >= 0 ? String(row[idx] || "").trim() : "");

    if (activeEntity === "products") {
      const cols = { nameAr: colIndex(headers, "الاسم بالعربية", "name_ar", "الاسم", "name"), nameEn: colIndex(headers, "الاسم بالإنجليزية", "name_en"), kind: colIndex(headers, "النوع", "type", "product_kind", "kind"), unit: colIndex(headers, "الوحدة الأساسية", "الوحدة", "unit", "base_unit"), barcode: colIndex(headers, "الباركود", "barcode"), reorder: colIndex(headers, "حد إعادة الطلب", "reorder", "reorder_level"), canManufacture: colIndex(headers, "قابل للتصنيع", "can_manufacture"), canPurchaseReady: colIndex(headers, "قابل للشراء جاهزاً", "قابل للشراء جاهزا", "can_purchase_ready") };
      if (cols.nameAr < 0) { setError(ar ? "الملف يجب أن يحتوي عمود «الاسم بالعربية»." : "The file must include an Arabic name column."); return; }
      const parseFlag = (value: string): { value: boolean | null; invalid: boolean } => {
        const v = String(value || "").trim().toLowerCase();
        if (["نعم", "yes", "true", "1"].includes(v)) return { value: true, invalid: false };
        if (["لا", "no", "false", "0"].includes(v)) return { value: false, invalid: false };
        return v === "" ? { value: null, invalid: false } : { value: null, invalid: true };
      };
      for (const [index, row] of rows.entries()) {
        const nameAr = cell(row, cols.nameAr);
        const unitRaw = cell(row, cols.unit);
        const unit = data.units.find((x) => x.code === unitRaw) || data.units.find((x) => x.name_ar === unitRaw || x.name_en === unitRaw);
        const kindRaw = cols.kind >= 0 ? cell(row, cols.kind) : "";
        const kind = data.productTypes.find((x) => x.code === kindRaw) || data.productTypes.find((x) => x.name_ar === kindRaw || x.name_en === kindRaw);
        const kindCode = kind?.code || (kindRaw === "" ? "raw_material" : kindRaw);
        const cm = cols.canManufacture >= 0 ? parseFlag(cell(row, cols.canManufacture)) : { value: null, invalid: false };
        const cp = cols.canPurchaseReady >= 0 ? parseFlag(cell(row, cols.canPurchaseReady)) : { value: null, invalid: false };
        const reorderRaw = cols.reorder >= 0 ? cell(row, cols.reorder) : "";
        const reorderInvalid = reorderRaw !== "" && !Number.isFinite(num(reorderRaw));
        const rowError = !nameAr ? (ar ? "الاسم مطلوب" : "Name required")
          : !unit ? (ar ? "الوحدة مطلوبة أو غير معروفة" : "Unit required or unknown")
          : !data.productTypes.some((x) => x.code === kindCode) ? (ar ? "النوع غير معروف" : "Unknown type")
          : (cm.invalid || cp.invalid) ? (ar ? "قيمة تصنيف غير مفهومة (نعم/لا)" : "Unrecognized classification value (yes/no)")
          : reorderInvalid ? (ar ? "حد إعادة طلب غير رقمي" : "Non-numeric reorder level") : "";
        jobs.push({
          label: nameAr || `#${index + 2}`, error: rowError,
          run: async (scope) => {
            const result = await (supabase as any).rpc("create_product_for_warehouse", { p_organization_id: scope.organizationId, p_warehouse_id: warehouseId, p_name_ar: nameAr, p_name_en: cell(row, cols.nameEn), p_product_kind: kindCode, p_base_unit: unit!.code, p_barcode: cols.barcode >= 0 ? cell(row, cols.barcode) || null : null, p_reorder_level: Math.max(0, num(reorderRaw) || 0), p_variants: [] });
            if (result.error) return result.error.code || "error";
            const newId = result.data?.[0]?.id;
            if (newId && (cm.value !== null || cp.value !== null)) {
              const flags = await (supabase as any).from("products").update({ can_manufacture: cm.value, can_purchase_ready: cp.value }).eq("id", newId);
              if (flags.error) return `flags:${flags.error.code || "error"}`;
            }
            return null;
          },
        });
      }
    } else if (activeEntity === "parties") {
      const cols = { code: colIndex(headers, "الكود", "party_code", "code"), nameAr: colIndex(headers, "الاسم بالعربية", "name_ar", "الاسم"), nameEn: colIndex(headers, "الاسم بالإنجليزية", "name_en"), kind: colIndex(headers, "النوع", "party_kind", "kind"), phone: colIndex(headers, "الهاتف", "phone"), email: colIndex(headers, "البريد الإلكتروني", "email"), tax: colIndex(headers, "الرقم الضريبي", "tax_number", "tax"), credit: colIndex(headers, "حد الائتمان", "credit_limit") };
      const kindMap: Record<string, string> = { "عميل": "customer", "customer": "customer", "مورد": "supplier", "supplier": "supplier", "مقاول": "subcontractor", "subcontractor": "subcontractor", "كلاهما": "both", "both": "both", "مصنع": "subcontractor", "factory": "subcontractor" };
      for (const [index, row] of rows.entries()) {
        const code = cell(row, cols.code).toUpperCase();
        const nameAr = cell(row, cols.nameAr);
        const kindRaw = cell(row, cols.kind).toLowerCase();
        const kind = kindMap[kindRaw] || kindRaw || "customer";
        const rowError = !code ? (ar ? "الكود مطلوب" : "Code required") : !nameAr ? (ar ? "الاسم مطلوب" : "Name required") : !["customer", "supplier", "subcontractor", "both"].includes(kind) ? (ar ? "النوع غير معروف" : "Unknown party kind") : "";
        jobs.push({
          label: `${code || `#${index + 2}`} — ${nameAr}`, error: rowError,
          run: async (scope) => {
            const { error: insError } = await (supabase as any).from("parties").insert({ organization_id: scope.organizationId, party_code: code, name_ar: nameAr, name_en: cell(row, cols.nameEn) || null, party_kind: kind, phone: cell(row, cols.phone) || null, email: cell(row, cols.email) || null, tax_number: cell(row, cols.tax) || null, credit_limit: Math.max(0, num(cell(row, cols.credit)) || 0) });
            return insError ? (insError.code === "23505" ? "duplicate" : insError.code || "error") : null;
          },
        });
      }
    } else if (activeEntity === "warehouses") {
      const cols = { code: colIndex(headers, "الكود", "code"), nameAr: colIndex(headers, "الاسم بالعربية", "name_ar", "الاسم"), nameEn: colIndex(headers, "الاسم بالإنجليزية", "name_en"), kind: colIndex(headers, "النوع", "warehouse_type", "kind"), location: colIndex(headers, "الموقع", "location") };
      const kindMap: Record<string, string> = { "خامات": "raw_materials", "raw_materials": "raw_materials", "تحت التشغيل": "work_in_progress", "work_in_progress": "work_in_progress", "منتجات تامة": "finished_goods", "finished_goods": "finished_goods", "بضاعة مشتراة": "purchased_goods", "purchased_goods": "purchased_goods", "هالك": "scrap", "scrap": "scrap", "تعهيد": "subcontractor", "subcontractor": "subcontractor" };
      for (const [index, row] of rows.entries()) {
        const code = cell(row, cols.code).toUpperCase();
        const nameAr = cell(row, cols.nameAr);
        const kind = kindMap[cell(row, cols.kind).toLowerCase()] || cell(row, cols.kind).toLowerCase() || "raw_materials";
        const rowError = !code ? (ar ? "الكود مطلوب" : "Code required") : !nameAr ? (ar ? "الاسم مطلوب" : "Name required") : !["raw_materials", "work_in_progress", "finished_goods", "purchased_goods", "scrap", "subcontractor"].includes(kind) ? (ar ? "النوع غير معروف" : "Unknown warehouse type") : "";
        jobs.push({
          label: `${code || `#${index + 2}`} — ${nameAr}`, error: rowError,
          run: async (scope) => {
            const { error: insError } = await (supabase as any).from("warehouses").insert({ branch_id: scope.branchId, code, name_ar: nameAr, name_en: cell(row, cols.nameEn) || nameAr, warehouse_type: kind, location: cell(row, cols.location) });
            return insError ? (insError.code === "23505" ? "duplicate" : insError.code || "error") : null;
          },
        });
      }
    } else if (activeEntity === "sales" || activeEntity === "purchases") {
      const isSales = activeEntity === "sales";
      const cols = { number: colIndex(headers, "رقم الفاتورة", "invoice_number", "number"), party: colIndex(headers, "العميل", "المورد", "الطرف", "party", "party_code"), date: colIndex(headers, "التاريخ", "date", "invoice_date"), warehouse: colIndex(headers, "المخزن", "warehouse", "warehouse_code"), currency: colIndex(headers, "العملة", "currency"), rate: colIndex(headers, "سعر الصرف", "exchange_rate"), item: colIndex(headers, "الصنف", "الصنف (SKU)", "product", "sku", "item"), variant: colIndex(headers, "المقاس / اللون", "variant"), qty: colIndex(headers, "الكمية", "الوارد", "received_quantity", "quantity", "qty"), rejected: colIndex(headers, "المرفوض", "rejected_quantity", "rejected"), price: colIndex(headers, "سعر الوحدة", "unit_price", "price"), discount: colIndex(headers, "الخصم", "discount", "discount_amount"), desc: colIndex(headers, "البيان", "description", "الوصف", "notes", "ملاحظات") };
      type Group = { key: string; number: string; partyValue: string; date: string; warehouseValue: string; currency: string; rate: number; lines: Array<{ product: ProductOption; variantId: string | null; quantity: number; accepted: number; rejected: number; price: number; discount: number; description: string }>; error: string };
      const groups = new Map<string, Group>();
      const ordered: Group[] = [];
      for (const [index, row] of rows.entries()) {
        const number = cell(row, cols.number);
        const partyValue = cell(row, cols.party);
        const date = parseDate(cell(row, cols.date)) || localDateString();
        const warehouseValue = cell(row, cols.warehouse);
        // Numbered invoices group by number; unnumbered rows continue the
        // previous group while party/date/warehouse stay the same.
        let group: Group | undefined;
        if (number) group = groups.get(`n:${number}`);
        else {
          const last = ordered[ordered.length - 1];
          if (last && !last.number && last.partyValue === partyValue && last.date === date && last.warehouseValue === warehouseValue) group = last;
        }
        if (!group) {
          group = { key: number || `seq${ordered.length}`, number, partyValue, date, warehouseValue, currency: (cell(row, cols.currency) || data.baseCurrency).toUpperCase(), rate: num(cell(row, cols.rate)) || 1, lines: [], error: "" };
          if (number) groups.set(`n:${number}`, group);
          ordered.push(group);
        }
        const product = findProduct(data, cell(row, cols.item));
        const qty = num(cell(row, cols.qty));
        const rejected = isSales ? 0 : Math.max(0, num(cell(row, cols.rejected)) || 0);
        const price = num(cell(row, cols.price));
        const discount = num(cell(row, cols.discount)) || 0;
        if (!group.error) {
          const party = findParty(data, partyValue);
          const warehouse = findWarehouse(data, warehouseValue);
          const variant = product ? findVariant(data, product.id, cell(row, cols.variant)) : null;
          const productVariants = product ? data.variants.filter((v) => v.product_id === product.id) : [];
          if (!party) group.error = ar ? "الطرف غير موجود" : "Party not found";
          else if (isSales && !["customer", "both"].includes(party.party_kind)) group.error = ar ? "الطرف ليس عميلاً" : "Party is not a customer";
          else if (!isSales && !["supplier", "both", "subcontractor"].includes(party.party_kind)) group.error = ar ? "الطرف ليس مورداً" : "Party is not a supplier";
          else if (!warehouse) group.error = ar ? "المخزن غير موجود" : "Warehouse not found";
          else if (!product) group.error = ar ? "الصنف غير موجود" : "Item not found";
          else if (productVariants.length && !variant) group.error = ar ? "المقاس / اللون مطلوب لهذا الصنف" : "Variant required for this item";
          else if (!(qty > 0)) group.error = ar ? "الكمية يجب أن تكون أكبر من صفر" : "Quantity must be positive";
          else if (rejected > qty) group.error = ar ? "المرفوض أكبر من الوارد" : "Rejected exceeds received";
          else if (!(price >= 0)) group.error = ar ? "سعر غير صحيح" : "Invalid price";
          else if (discount < 0 || discount > qty * price) group.error = ar ? "الخصم غير صحيح" : "Invalid discount";
          else group.lines.push({ product, variantId: variant?.id || null, quantity: qty, accepted: qty - rejected, rejected, price, discount, description: cell(row, cols.desc) });
        }
        void index;
      }
      for (const group of ordered) {
        const party = findParty(data, group.partyValue);
        const warehouse = findWarehouse(data, group.warehouseValue);
        const rowError = group.error || (!group.lines.length ? (ar ? "لا توجد بنود صالحة" : "No valid lines") : "") || (group.currency !== data.baseCurrency && !(group.rate > 0 && Number.isFinite(group.rate)) ? (ar ? "سعر الصرف مطلوب لعملة غير الأساس" : "Exchange rate required for foreign currency") : "");
        jobs.push({
          label: `${group.number || genNumber(isSales ? "SI" : "PI", group.date)} — ${group.partyValue} (${group.lines.length} ${ar ? "بند" : "lines"})`,
          error: rowError,
          run: async (scope) => {
            const number = group.number || genNumber(isSales ? "SI" : "PI", group.date);
            const linePayload = group.lines.map((l) => isSales
              ? { product_id: l.product.id, variant_id: l.variantId, quantity: l.quantity, unit_price: l.price, discount_amount: l.discount, unit_code: l.product.base_unit, conversion_to_base: 1 }
              : { product_id: l.product.id, variant_id: l.variantId, quantity: l.quantity, unit_price: l.price, discount_amount: l.discount, received_quantity: l.quantity, accepted_quantity: l.accepted, rejected_quantity: l.rejected, unit_code: l.product.base_unit, conversion_to_base: 1 });
            const base = { p_organization_id: scope.organizationId, p_branch_id: scope.branchId, p_party_id: party!.id, p_warehouse_id: warehouse!.id, p_invoice_number: number, p_invoice_date: group.date, p_currency_code: group.currency, p_exchange_rate: group.currency === data.baseCurrency ? 1 : group.rate, p_lines: linePayload, p_auto_stock_effect: false, p_header_discount_amount: 0 };
            const result = isSales
              ? await (supabase as any).rpc("create_sales_invoice_one_step", base)
              : await (supabase as any).rpc("create_purchase_invoice_one_step", { ...base, p_freight_amount: 0, p_freight_lines: [] });
            if (result.error) return result.error.code || "error";
            // البيان يُحفظ حرفياً: قيم الصفوف الفريدة بترتيبها في ملاحظات
            // المستند المسودة (documents.notes) — لا يُفقد أي نص من الملف.
            const descriptions = [...new Set(group.lines.map((l) => l.description).filter(Boolean))];
            if (descriptions.length && typeof result.data === "string") {
              const upd = await (supabase as any).from("documents").update({ notes: descriptions.join("\n") }).eq("id", result.data).eq("status", "draft");
              if (upd.error) return upd.error.code || "error";
            }
            return null;
          },
        });
      }
    } else {
      // receipts / payments vouchers — one draft per row.
      const isReceipt = activeEntity === "receipts";
      const cols = { date: colIndex(headers, "التاريخ", "date", "document_date"), party: colIndex(headers, "الطرف", "party", "party_code"), method: colIndex(headers, "طريقة الدفع", "payment_method"), account: colIndex(headers, "الخزنة / البنك / المحفظة", "account", "account_code", "cash_box", "bank_account", "wallet"), amount: colIndex(headers, "المبلغ", "amount"), currency: colIndex(headers, "العملة", "currency"), rate: colIndex(headers, "سعر الصرف", "exchange_rate"), reference: colIndex(headers, "مرجع", "reference", "reference_number"), notes: colIndex(headers, "البيان", "description", "ملاحظات", "notes") };
      const methodMap: Record<string, string> = { "نقدي": "cash", "cash": "cash", "بنك": "bank", "bank": "bank", "تحويل بنكي": "bank", "شيك": "check", "check": "check", "محفظة": "wallet", "wallet": "wallet", "محفظة إلكترونية": "wallet" };
      for (const [index, row] of rows.entries()) {
        const date = parseDate(cell(row, cols.date)) || localDateString();
        const party = findParty(data, cell(row, cols.party));
        const method = methodMap[cell(row, cols.method).toLowerCase()] || cell(row, cols.method).toLowerCase();
        const amount = num(cell(row, cols.amount));
        const currency = (cell(row, cols.currency) || data.baseCurrency).toUpperCase();
        const rate = num(cell(row, cols.rate)) || 1;
        const accountValue = cell(row, cols.account);
        const cashBox = data.cashBoxes.find((x) => x.code === accountValue || x.name_ar === accountValue || x.name_en === accountValue) || null;
        const bank = data.banks.find((x) => x.code === accountValue || x.name_ar === accountValue || x.name_en === accountValue) || null;
        const wallet = data.wallets.find((x) => x.code === accountValue || x.name_ar === accountValue || x.name_en === accountValue) || null;
        const rowError = !party ? (ar ? "الطرف مطلوب وموجود" : "Party required and must exist")
          : !["cash", "bank", "check", "wallet"].includes(method) ? (ar ? "طريقة دفع غير معروفة" : "Unknown payment method")
          : !(amount > 0) ? (ar ? "المبلغ يجب أن يكون أكبر من صفر" : "Amount must be positive")
          : method === "cash" && !cashBox ? (ar ? "الخزنة غير موجودة" : "Cash box not found")
          : method !== "cash" && method !== "wallet" && !bank ? (ar ? "الحساب البنكي غير موجود" : "Bank account not found")
          : method === "wallet" && (!wallet || !wallet.legacy_bank_account_id) ? (ar ? "المحفظة غير موجودة أو غير مربوطة ببنك" : "Wallet not found or not linked to a bank")
          : currency !== data.baseCurrency && !(rate > 0) ? (ar ? "سعر الصرف مطلوب" : "Exchange rate required") : "";
        jobs.push({
          label: `#${index + 2} — ${cell(row, cols.party)} (${amount})`, error: rowError,
          run: async (scope) => {
            const number = genNumber(isReceipt ? "CR" : "CP", date);
            const result = await (supabase as any).rpc("create_cash_document_draft", {
              p_organization_id: scope.organizationId, p_branch_id: scope.branchId, p_document_type: isReceipt ? "receipt" : "payment",
              p_document_number: number, p_document_date: date, p_party_id: party!.id, p_payment_method: method,
              p_cash_box_id: method === "cash" ? cashBox!.id : null,
              p_bank_account_id: method === "wallet" ? wallet!.legacy_bank_account_id : method !== "cash" ? bank!.id : null,
              p_currency_code: currency, p_exchange_rate: currency === data.baseCurrency ? 1 : rate,
              p_amount: amount, p_reference_number: cell(row, cols.reference) || null, p_notes: cell(row, cols.notes) || null, p_allocations: [],
            });
            return result.error ? result.error.code || "error" : null;
          },
        });
      }
    }

    if (!jobs.length) { setError(ar ? "لا توجد صفوف بيانات في الملف." : "No data rows in the file."); return; }
    setWarehouseId(data.warehouses[0]?.id || "");
    setPreview({ entity: activeEntity, fileName, jobs });
  }

  async function confirm() {
    if (!supabase || !preview || (preview.entity === "products" && !warehouseId)) return;
    setImporting(true); setError("");
    try {
      const scope = await getErpScope();
      const errors: string[] = [];
      let inserted = 0;
      let failed = 0;
      for (const [index, job] of preview.jobs.entries()) {
        if (job.error) { failed += 1; errors.push(`#${index + 1}: ${job.error}`); continue; }
        const code = await job.run(scope);
        if (code) {
          const warnOnly = code.startsWith("flags:");
          if (!warnOnly) failed += 1; else inserted += 1;
          errors.push(`#${index + 1}: ${code}`);
        } else inserted += 1;
      }
      const logResult = await (supabase as any).from("import_logs").insert({
        organization_id: scope.organizationId, branch_id: scope.branchId, user_id: scope.userId,
        entity_type: preview.entity, file_name: preview.fileName,
        total_rows: preview.jobs.length, inserted_rows: inserted, failed_rows: failed,
        status: failed === preview.jobs.length ? "failed" : "completed",
        details: { errors: errors.slice(0, 50) },
      });
      if (logResult.error) errors.push(`import_logs: ${logResult.error.code || "error"}`);
      setPreview(null);
      setNotice(ar ? `تم استيراد ${inserted}${failed ? ` وفشل ${failed}` : ""}.` : `Imported ${inserted}${failed ? `, ${failed} failed` : ""}.`);
      invalidateQueryCache("erp-reference:");
      invalidateQueryCache("products:");
      invalidateQueryCache("parties:");
      invalidateQueryCache("warehouses:");
      onImported?.();
      if (panel) void loadHistory();
    } catch (e) {
      setError(getDatabaseError(e, language));
    } finally {
      setImporting(false);
    }
  }

  if (!canWrite) return null;
  const entityLabel = (key: ImportEntity) => ENTITIES.find((x) => x.key === key);
  return (
    <>
      {panel && <div className="module-toolbar" style={{ padding: 0, marginBottom: 12 }}>
        <div>
          <h2>{ar ? "استيراد البيانات من Excel" : "Import Data from Excel"}</h2>
          <p>{ar ? "اختر نوع البيانات، نزّل القالب الجاهز واملأه (احذف صف المثال)، ثم ارفع الملف للمعاينة والتحقق قبل الإنشاء. الفواتير والسندات تُستورد كمسودات فقط وتُراجع وتُرحَّل من شاشاتها. كل عملية تُسجَّل في سجل الاستيراد بالأسفل." : "Pick the data type, download its ready template and fill it in (delete the example row), then upload the file to preview and validate before creating. Invoices and vouchers are imported as drafts only and are reviewed/posted from their screens. Every run is recorded in the import log below."}</p>
        </div>
      </div>}
      {panel && <div className="catalog-form" style={{ marginBottom: 12 }}>
        <label>{ar ? "نوع البيانات المستوردة" : "Data type to import"}
          <PlaceholderSelect value={entity} hint={ar ? "اختر النوع" : "Select type"} label={ar ? "نوع البيانات" : "Data type"} onChange={(e) => setEntity(e.target.value as ImportEntity)}>
            {ENTITIES.map((x) => <option key={x.key} value={x.key}>{ar ? x.ar : x.en}</option>)}
          </PlaceholderSelect>
        </label>
        <div>
          <span className="field-label">{ar ? "قوالب جاهزة للتنزيل" : "Ready templates to download"}</span>
          <div className="catalog-actions" style={{ flexWrap: "wrap", marginTop: 6 }}>
            {ENTITIES.map((x) => (
              <button key={x.key} type="button" className="catalog-button export-excel-button" onClick={() => void downloadTemplate(x.key)} disabled={importing}>
                <FileSpreadsheet size={15} />{ar ? x.ar : x.en}
              </button>
            ))}
          </div>
        </div>
      </div>}
      <ExcelImportButton language={language} disabled={importing} onRows={prepare} />
      {error && <div className="auth-message error" role="alert">{error}</div>}
      {notice && <div className="auth-message success">{notice}</div>}
      {panel && <div style={{ marginTop: 18 }}>
        <h3 style={{ display: "flex", alignItems: "center", gap: 8 }}><ListChecks size={17} />{ar ? "سجل عمليات الاستيراد" : "Import History"}</h3>
        <div className="table-wrap" style={{ marginTop: 8 }}>
          <table>
            <thead><tr><th>{ar ? "التاريخ" : "Date"}</th><th>{ar ? "النوع" : "Type"}</th><th>{ar ? "الملف" : "File"}</th><th>{ar ? "الصفوف" : "Rows"}</th><th>{ar ? "أُدخل" : "Inserted"}</th><th>{ar ? "فشل" : "Failed"}</th><th>{ar ? "الحالة" : "Status"}</th></tr></thead>
            <tbody>{history.map((h) => <tr key={h.id}><td>{new Date(h.created_at).toLocaleString(ar ? "ar-EG" : "en-GB")}</td><td>{entityLabel(h.entity_type as ImportEntity) ? (ar ? entityLabel(h.entity_type as ImportEntity)!.ar : entityLabel(h.entity_type as ImportEntity)!.en) : h.entity_type}</td><td>{h.file_name || "—"}</td><td>{h.total_rows}</td><td>{h.inserted_rows}</td><td className={h.failed_rows > 0 ? "negative-value" : ""}>{h.failed_rows}</td><td><span className="type-chip">{h.status}</span></td></tr>)}</tbody>
            <tfoot><tr><th>{ar ? "الإجمالي" : "Total"}: {history.length}</th><th /><th /><th /><th /><th /><th /></tr></tfoot>
          </table>
          {!history.length && <div className="empty-state">{ar ? "لا توجد عمليات استيراد مسجلة بعد." : "No import runs recorded yet."}</div>}
        </div>
      </div>}
      {preview && (
        <div className="modal-backdrop" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget && !importing) setPreview(null); }}>
          <div className="catalog-modal wide" role="dialog" aria-modal="true">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <div>
                <h2>{ar ? "معاينة الاستيراد" : "Import Preview"} — {preview.entity === "products" ? (ar ? "الأصناف" : "Items") : preview.entity === "sales" ? (ar ? "فواتير المبيعات" : "Sales Invoices") : preview.entity === "purchases" ? (ar ? "فواتير المشتريات" : "Purchase Invoices") : preview.entity === "receipts" ? (ar ? "سندات القبض" : "Receipts") : preview.entity === "payments" ? (ar ? "سندات الصرف" : "Payments") : preview.entity === "parties" ? (ar ? "الأطراف" : "Parties") : (ar ? "المخازن" : "Warehouses")}</h2>
                <p>{preview.fileName} · {preview.jobs.length} {ar ? "صف" : "row(s)"} · {preview.jobs.filter((r) => r.error).length} {ar ? "غير صالح" : "invalid"}</p>
              </div>
              <button className="catalog-button icon-only-action" onClick={() => setPreview(null)} disabled={importing} title={ar ? "إغلاق" : "Close"} aria-label={ar ? "إغلاق" : "Close"}><X size={17} /></button>
            </div>
            {preview.entity === "products" && <label>{ar ? "المخزن" : "Warehouse"}<PlaceholderSelect value={warehouseId} required hint={ar ? "اختر المخزن" : "Select warehouse"} label={ar ? "المخزن" : "Warehouse"} onChange={(e) => setWarehouseId(e.target.value)}>{(warehousesProp || refs?.warehouses || []).map((w) => <option key={w.id} value={w.id}>{ar ? w.name_ar : (w.name_en || w.name_ar)}</option>)}</PlaceholderSelect></label>}
            <div className="table-wrap" style={{ marginTop: 12 }}>
              <table>
                <thead><tr><th>{ar ? "البيان" : "Item"}</th><th>{ar ? "الحالة" : "Status"}</th></tr></thead>
                <tbody>{preview.jobs.slice(0, 20).map((r, i) => <tr key={i}><td>{r.label || "—"}</td><td>{r.error ? <span className="negative-value">{r.error}</span> : "✓"}</td></tr>)}</tbody>
                <tfoot><tr><th>{ar ? "الإجمالي" : "Total"}: {preview.jobs.length}</th><th /></tr></tfoot>
              </table>
            </div>
            {preview.jobs.length > 20 && <p className="caption">{ar ? "يُعرض أول 20 صفاً فقط." : "Showing first 20 rows only."}</p>}
            <div className="catalog-form-actions">
              <button type="button" className="catalog-button" onClick={() => setPreview(null)} disabled={importing}>{ar ? "إلغاء" : "Cancel"}</button>
              <button type="button" className="catalog-button primary" onClick={() => void confirm()} disabled={importing || (preview.entity === "products" && !warehouseId) || preview.jobs.every((r) => r.error)}>{importing ? "…" : ar ? "تأكيد الاستيراد" : "Confirm Import"}</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
