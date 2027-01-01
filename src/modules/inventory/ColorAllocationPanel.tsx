import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeftRight, FileSpreadsheet, Palette, RotateCcw, Save, X } from "lucide-react";
import type { Language } from "../../i18n";
import ColorPickerDialog from "../../components/ColorPickerDialog";
import FormNotes from "../../components/FormNotes";
import { linkProductColor, loadColors, type ColorRow } from "../../lib/colors";
import { getErpScope, getDatabaseError, fetchAllRows } from "../../lib/erp";
import { shortDocumentNumber } from "../../lib/format";
import { supabase } from "../../lib/supabase";
import { readXlsxFirstSheet } from "../../lib/xlsxImport";

type Item = { id: string; sku: string; name_ar: string; name_en: string | null; base_unit: string; has_colors?: boolean | null };
type Warehouse = { id: string; code: string; name_ar: string; name_en: string | null; warehouse_type: string };
type Allocation = { id: string; product_id: string; allocated_quantity: number; status: string; notes: string | null; created_at: string };
type ImportLine = { sku: string; colorName: string; quantity: number };

const words = {
  ar: {
    title: "توزيع الأرصدة الحالية على الألوان",
    hint: "الأصناف التي لها رصيد مسجل قبل تشغيل الألوان تظهر هنا كرصيد «غير مصنّف». وزّعه على الألوان الفعلية دون تغيير إجمالي الرصيد أو قيمته.",
    warehouse: "المخزن",
    item: "الصنف",
    unit: "الوحدة",
    balance: "الرصيد الحالي",
    allocated: "الموزّع على ألوان",
    unclassified: "غير مصنّف",
    action: "إجراء",
    allocate: "توزيع",
    reverse: "عكس التوزيع",
    noItems: "لا يوجد صنف متتبِّع للألوان عليه رصيد غير مصنّف في هذا المخزن — إما أن أرصدة هذه الأصناف موزعة بالكامل، أو أن الأصناف غير معلَّمة بـ«يتتبع اللون» (فعّلها من بطاقة الصنف).",
    loading: "جارٍ تحميل الأرصدة…",
    pickColors: "حدّد كمية كل لون",
    remaining: "المتبقي غير المصنّف",
    keepRemainder: "الاحتفاظ بالمتبقي غير مصنّف (توزيع جزئي)",
    mustBalance: "مجموع الألوان يجب أن يساوي الرصيد الحالي، أو فعّل «الاحتفاظ بالمتبقي».",
    save: "ترحيل التوزيع",
    saving: "جارٍ الترحيل…",
    cancel: "إلغاء",
    notes: "ملاحظات التوزيع",
    reason: "سبب عكس التوزيع",
    posted: "تم توزيع الرصيد على الألوان دون تغيير إجمالي الرصيد.",
    reversed: "تم عكس التوزيع وإرجاع الكميات إلى «غير مصنّف».",
    importTitle: "توزيع من ملف Excel / CSV",
    importHint: "الأعمدة: كود الصنف، اسم اللون، الكمية. يمكن أن يتكرر كود الصنف بعدد ألوانه.",
    importFile: "اختر ملفاً",
    importPreview: "مراجعة قبل الترحيل",
    importPost: "ترحيل كل الصفوف المطابقة",
    importEmpty: "لم يُقرأ أي صف صالح من الملف.",
    importMismatch: "مجموع كميات الألوان لا يساوي الرصيد الحالي — عدّل الملف ثم أعد المحاولة.",
    importUnknownSku: "كود صنف غير موجود",
    importUnknownColor: "لون غير موجود في الدليل",
    importOk: "مطابق للرصيد",
    importPosted: "تم ترحيل التوزيع من الملف.",
    history: "التوزيعات السابقة",
    noHistory: "لا توجد توزيعات سابقة لهذا الصنف.",
    color: "اللون",
    quantity: "الكمية",
    addColor: "إضافة لون",
    chooseWarehouse: "اختر المخزن أولاً.",
    noPermission: "تحتاج صلاحية حركة المخزون للتوزيع.",
    partialHint: "يمكنك توزيع جزء الآن واستكمال الباقي لاحقاً.",
    linkFirst: "لا لون مرتبط بهذا الصنف بعد. أضف لوناً من الزر أدناه ثم وزّع عليه.",
    noTracking: "هذا الصنف لا يتتبع الألوان. شغّل تتبع الألوان من بطاقة الصنف أولاً.",
    trackedOnly: "تظهر هنا الأصناف المعلَّمة بـ«يتتبع اللون» فقط؛ الصنف غير المتتبِّع لا يظهر — شغّل العلامة من بطاقة الصنف في دليل الأصناف.",
  },
  en: {
    title: "Allocate Current Balances to Colours",
    hint: "Items that held a balance before colours existed show it as an unclassified balance. Split it across the real colours without changing the total quantity or value.",
    warehouse: "Warehouse",
    item: "Item",
    unit: "Unit",
    balance: "Current balance",
    allocated: "Allocated to colours",
    unclassified: "Unclassified",
    action: "Action",
    allocate: "Allocate",
    reverse: "Reverse",
    noItems: "No colour-tracked item has an unclassified balance here — their balances are fully split by colour, or the items are not flagged as tracking colours (turn it on from the item card).",
    loading: "Loading balances…",
    pickColors: "Enter a quantity per colour",
    remaining: "Unclassified remainder",
    keepRemainder: "Keep the remainder unclassified (partial allocation)",
    mustBalance: "The colour quantities must equal the current balance, or tick “keep the remainder”.",
    save: "Post allocation",
    saving: "Posting…",
    cancel: "Cancel",
    notes: "Allocation notes",
    reason: "Reason for reversing",
    posted: "Balance allocated to colours without changing the total.",
    reversed: "Allocation reversed and quantities returned to unclassified.",
    importTitle: "Allocate from an Excel / CSV file",
    importHint: "Columns: item code, colour name, quantity. The item code repeats once per colour.",
    importFile: "Choose file",
    importPreview: "Review before posting",
    importPost: "Post every matching row",
    importEmpty: "No valid rows were read from the file.",
    importMismatch: "The colour quantities do not add up to the current balance — fix the file and try again.",
    importUnknownSku: "Unknown item code",
    importUnknownColor: "Colour not in the catalogue",
    importOk: "Matches the balance",
    importPosted: "Allocations posted from the file.",
    history: "Previous allocations",
    noHistory: "No previous allocations for this item.",
    color: "Colour",
    quantity: "Quantity",
    addColor: "Add colour",
    chooseWarehouse: "Choose a warehouse first.",
    noPermission: "You need the stock-move permission to allocate.",
    partialHint: "You can allocate part now and complete the rest later.",
    linkFirst: "This item has no colour linked yet. Add one below, then allocate to it.",
    noTracking: "This item does not track colours. Turn colour tracking on from the item card first.",
    trackedOnly: "Only items flagged as tracking colours are listed; an untracked item never appears — turn the flag on from its card in the item catalogue.",
  },
};

/** Minimal CSV reader: comma or semicolon separated, quotes allowed around a value. */
function parseDelimited(text: string): string[][] {
  return text.split(/\r?\n/).filter(line => line.trim()).map(line => {
    const cells: string[] = [];
    let cell = "";
    let quoted = false;
    for (let index = 0; index < line.length; index += 1) {
      const char = line[index];
      if (char === '"') { quoted = !quoted; continue; }
      if (!quoted && (char === "," || char === ";" || char === "\t")) { cells.push(cell); cell = ""; continue; }
      cell += char;
    }
    cells.push(cell);
    return cells;
  });
}

const num = (value: string | number) => Number(value) || 0;
const fmt = (value: number) => value.toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 4 });

export default function ColorAllocationPanel({ language, canWrite, isActive }: { language: Language; canWrite: boolean; isActive: boolean }) {
  const ar = language === "ar";
  const t = words[language];
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [warehouseId, setWarehouseId] = useState("");
  const [items, setItems] = useState<Array<Item & { unclassified: number; allocated: number }>>([]);
  const untrackedSkus = useRef(new Set<string>());
  const [colors, setColors] = useState<ColorRow[]>([]);
  const [allocations, setAllocations] = useState<Allocation[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [activeItem, setActiveItem] = useState<(Item & { unclassified: number; allocated: number }) | null>(null);
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  const [keepRemainder, setKeepRemainder] = useState(false);
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const [reversing, setReversing] = useState("");
  const [reason, setReason] = useState("");
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [linkedColorIds, setLinkedColorIds] = useState<string[]>([]);
  const [importOpen, setImportOpen] = useState(false);
  const [importRows, setImportRows] = useState<Array<ImportLine & { status: "ok" | "mismatch" | "sku" | "color" | "noTracking"; item?: Item & { unclassified: number; allocated: number }; colorId?: string }>>([]);
  const [importBusy, setImportBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const reloadColors = useCallback(async (force = false) => {
    try { setColors(await loadColors(force)); } catch { setColors([]); }
  }, []);

  const load = useCallback(async () => {
    if (!supabase) { setLoading(false); return; }
    setLoading(true); setError("");
    try {
      const scope = await getErpScope();
      const [warehouseRows, balanceRows, productRows, allocationRows] = await Promise.all([
        fetchAllRows<Warehouse>((supabase as any).from("warehouses").select("id,code,name_ar,name_en,warehouse_type").eq("branch_id", scope.branchId).eq("is_active", true).order("code")),
        fetchAllRows<{ product_id: string; quantity: number; color_id: string | null }>((supabase as any).from("stock_balances_by_color").select("product_id,color_id,quantity").eq("warehouse_id", warehouseId || scope.branchId)),
        fetchAllRows<Item>((supabase as any).from("products").select("id,sku,name_ar,name_en,base_unit,has_colors").eq("organization_id", scope.organizationId)),
        fetchAllRows<Allocation>((supabase as any).from("stock_color_allocations").select("id,product_id,allocated_quantity,status,notes,created_at").order("created_at", { ascending: false })),
      ]);
      const warehouseList = (warehouseRows.data || []).filter(row => row.id !== scope.branchId);
      setWarehouses(warehouseList);
      const productById = new Map((productRows.data || []).map(row => [row.id, row]));
      setAllocations(allocationRows.data || []);
      if (!warehouseId) { setItems([]); setLoading(false); return; }
      const buckets = new Map<string, { unclassified: number; allocated: number }>();
      for (const row of balanceRows.data || []) {
        const bucket = buckets.get(row.product_id) || { unclassified: 0, allocated: 0 };
        if (row.color_id) bucket.allocated += num(row.quantity);
        else bucket.unclassified += num(row.quantity);
        buckets.set(row.product_id, bucket);
      }
      const rows = [...buckets.entries()]
        .map(([productId, bucket]) => ({ ...(productById.get(productId) || { id: productId, sku: "—", name_ar: "—", name_en: null, base_unit: "", has_colors: false }), ...bucket }))
        .filter(row => Math.abs(row.unclassified) > 0.00005);
      untrackedSkus.current = new Set(rows.filter(row => row.has_colors !== true).map(row => row.sku.toLowerCase()));
      setItems(rows.filter(row => row.has_colors === true).sort((a, b) => a.sku.localeCompare(b.sku)));
    } catch (caught) {
      setError(getDatabaseError(caught, language));
    } finally {
      setLoading(false);
    }
  }, [language, warehouseId]);

  useEffect(() => {
    if (!isActive) return;
    void reloadColors();
    void load();
  }, [isActive, load, reloadColors]);

  useEffect(() => {
    if (!warehouseId && warehouses.length) setWarehouseId(warehouses[0].id);
  }, [warehouseId, warehouses]);

  const itemAllocations = useMemo(
    () => (activeItem ? allocations.filter(row => row.product_id === activeItem.id && row.status === "posted") : []),
    [activeItem, allocations],
  );

  const enteredTotal = useMemo(
    () => Object.values(quantities).reduce((sum, value) => sum + num(value), 0),
    [quantities],
  );
  const remainder = activeItem ? activeItem.unclassified - enteredTotal : 0;
  const balanced = Math.abs(remainder) < 0.00005;

  function openItem(item: Item & { unclassified: number; allocated: number }) {
    setActiveItem(item);
    setQuantities({});
    setLinkedColorIds([]);
    void loadLinkedColors(item.id);
    setKeepRemainder(false);
    setNotes("");
    setReason("");
    setError("");
    setNotice("");
  }

  async function loadLinkedColors(productId: string) {
    if (!supabase) return;
    const { data } = await (supabase as any)
      .from("product_variants")
      .select("color_id")
      .eq("product_id", productId)
      .eq("is_active", true)
      .not("color_id", "is_null");
    setLinkedColorIds((data || []).map((row: { color_id: string | null }) => row.color_id).filter(Boolean) as string[]);
  }

  async function postAllocation() {
    if (!supabase || !activeItem || !warehouseId) return;
    const lines = Object.entries(quantities)
      .map(([colorId, value]) => ({ color_id: colorId, quantity: num(value) }))
      .filter(line => line.quantity > 0);
    if (!lines.length) { setError(t.pickColors); return; }
    if (!balanced && !keepRemainder) { setError(t.mustBalance); return; }
    if (enteredTotal > activeItem.unclassified + 0.00005) { setError(t.mustBalance); return; }
    setSaving(true); setError("");
    try {
      const { error: rpcError } = await (supabase as any).rpc("post_stock_color_allocation", {
        p_warehouse_id: warehouseId,
        p_product_id: activeItem.id,
        p_lines: lines,
        p_notes: notes.trim() || null,
        p_keep_remainder_unclassified: keepRemainder,
      });
      if (rpcError) throw rpcError;
      setActiveItem(null);
      setNotice(t.posted);
      await load();
    } catch (caught) {
      setError(getDatabaseError(caught, language));
    } finally {
      setSaving(false);
    }
  }

  async function reverseAllocation(allocationId: string) {
    if (!supabase || !reason.trim()) return;
    setReversing(allocationId); setError("");
    try {
      const { error: rpcError } = await (supabase as any).rpc("reverse_stock_color_allocation", {
        p_allocation_id: allocationId,
        p_reason: reason.trim(),
      });
      if (rpcError) throw rpcError;
      setReason("");
      setNotice(t.reversed);
      await load();
    } catch (caught) {
      setError(getDatabaseError(caught, language));
    } finally {
      setReversing("");
    }
  }

  async function readImportFile(file: File) {
    setImportBusy(true); setError("");
    try {
      const buffer = await file.arrayBuffer();
      const table = /\.(csv|txt)$/i.test(file.name)
        ? parseDelimited(new TextDecoder("utf-8").decode(buffer))
        : await readXlsxFirstSheet(buffer);
      const rows: ImportLine[] = [];
      for (const cells of table) {
        const [skuRaw, colorRaw, qtyRaw] = (cells || []).map(cell => String(cell ?? "").trim());
        if (!skuRaw || !colorRaw || !qtyRaw) continue;
        const quantity = num(qtyRaw.replace(/,/g, ""));
        if (!quantity) continue;
        if (/^(sku|كود|code)/i.test(skuRaw)) continue;
        rows.push({ sku: skuRaw, colorName: colorRaw, quantity });
      }
      if (!rows.length) { setError(t.importEmpty); setImportRows([]); return; }
      const bySku = new Map(items.map(item => [item.sku.toLowerCase(), item]));
      const byColor = new Map<string, ColorRow>();
      for (const color of colors) {
        byColor.set(color.name_ar.trim().toLowerCase(), color);
        if (color.name_en) byColor.set(color.name_en.trim().toLowerCase(), color);
      }
      const preview: typeof importRows = rows.map(row => {
        const item = bySku.get(row.sku.toLowerCase());
        const color = byColor.get(row.colorName.toLowerCase());
        if (!item) return { ...row, status: untrackedSkus.current.has(row.sku.toLowerCase()) ? ("noTracking" as const) : ("sku" as const) };
        if (!color) return { ...row, status: "color" as const, item };
        return { ...row, status: "ok" as const, item, colorId: color.id };
      });
      // The server owns this rule: a file may allocate part of the unclassified balance (the rest
      // stays unclassified); only over-allocating is refused.
      const totals = new Map<string, number>();
      for (const row of preview) if (row.status === "ok" && row.item) totals.set(row.item.id, (totals.get(row.item.id) || 0) + row.quantity);
      for (const row of preview) {
        if (row.status !== "ok" || !row.item) continue;
        const total = totals.get(row.item.id) || 0;
        if (total - row.item.unclassified > 0.00005) row.status = "mismatch";
      }
      setImportRows(preview);
    } catch (caught) {
      setError(getDatabaseError(caught, language));
    } finally {
      setImportBusy(false);
    }
  }

  async function postImport() {
    if (!supabase || !warehouseId) return;
    const ready = importRows.filter(row => row.status === "ok" && row.item && row.colorId);
    if (!ready.length) { setError(t.importEmpty); return; }
    setImportBusy(true); setError("");
    try {
      // One call for the whole file: the server re-validates every row and posts all allocations
      // in a single transaction, so a rejected row never leaves a half-imported file behind.
      const { error: rpcError } = await (supabase as any).rpc("import_stock_color_allocations", {
        p_rows: ready.map(row => ({
          sku: row.sku,
          color_id: row.colorId,
          warehouse_id: warehouseId,
          quantity: row.quantity,
        })),
        p_notes: ar ? "توزيع من ملف" : "Allocated from file",
      });
      if (rpcError) throw rpcError;
      setImportOpen(false);
      setImportRows([]);
      setNotice(t.importPosted);
      await load();
    } catch (caught) {
      setError(getDatabaseError(caught, language));
    } finally {
      setImportBusy(false);
    }
  }

  const canAllocate = canWrite;

  return (
    <div className="color-allocation">
      <div className="color-allocation-head">
        <div>
          <h2>{t.title}</h2>
          <p className="caption">{t.hint}</p>
        </div>
        <div className="catalog-actions">
          <label className="inline-field">{t.warehouse}
            <select value={warehouseId} onChange={event => setWarehouseId(event.target.value)}>
              <option value="">{ar ? "اختر المخزن" : "Select warehouse"}</option>
              {warehouses.map(row => <option key={row.id} value={row.id}>{row.code} · {ar ? row.name_ar : row.name_en || row.name_ar}</option>)}
            </select>
          </label>
          <button type="button" className="catalog-button" disabled={!canAllocate || !warehouseId} onClick={() => { setImportOpen(true); setImportRows([]); setError(""); }}>
            <FileSpreadsheet size={15}/>{t.importTitle}
          </button>
        </div>
      </div>

      {!canAllocate && <div className="auth-message error">{t.noPermission}</div>}
      {error && <div className="auth-message error" role="alert">{error}</div>}
      {notice && <div className="auth-message success" role="status">{notice}</div>}
      {loading && <div className="caption">{t.loading}</div>}

      {!loading && warehouseId && items.length === 0 && <div className="empty-state">{t.noItems}</div>}

      {!loading && items.length > 0 && <div className="caption">{t.trackedOnly}</div>}

      {!loading && items.length > 0 && (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>{t.item}</th>
                <th>{t.unit}</th>
                <th>{t.balance}</th>
                <th>{t.allocated}</th>
                <th>{t.unclassified}</th>
                <th>{t.action}</th>
              </tr>
            </thead>
            <tbody>
              {items.map(item => (
                <tr key={item.id}>
                  <td data-label={t.item}>{shortDocumentNumber(item.sku)} · {ar ? item.name_ar : item.name_en || item.name_ar}</td>
                  <td data-label={t.unit}>{item.base_unit}</td>
                  <td data-label={t.balance} className="tabular-nums">{fmt(item.unclassified + item.allocated)}</td>
                  <td data-label={t.allocated} className="tabular-nums">{fmt(item.allocated)}</td>
                  <td data-label={t.unclassified} className="tabular-nums">{fmt(item.unclassified)}</td>
                  <td data-label={t.action}>
                    <button type="button" className="catalog-button primary" disabled={!canAllocate} onClick={() => openItem(item)}>
                      <Palette size={15}/>{t.allocate}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {activeItem && (
        <div className="modal-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) setActiveItem(null); }}>
          <div className="catalog-modal" role="dialog" aria-modal="true" aria-label={t.allocate}>
            <h2>{t.allocate} — {shortDocumentNumber(activeItem.sku)} · {ar ? activeItem.name_ar : activeItem.name_en || activeItem.name_ar}</h2>
            <p className="caption">{t.pickColors} · {t.balance}: {fmt(activeItem.unclassified)} {activeItem.base_unit} · {t.partialHint}</p>
            <div className="color-allocation-lines">
              {colors.filter(color => color.is_active && linkedColorIds.includes(color.id)).map(color => (
                <label key={color.id} className="color-allocation-line">
                  <span className="color-swatch-dot" style={color.hex_code ? { background: color.hex_code } : undefined} aria-hidden="true"/>
                  <span className="color-allocation-name">{ar ? color.name_ar : color.name_en || color.name_ar}</span>
                  <input
                    type="number"
                    min="0"
                    step="0.0001"
                    dir="ltr"
                    value={quantities[color.id] ?? ""}
                    onChange={event => setQuantities(current => ({ ...current, [color.id]: event.target.value }))}
                    aria-label={`${t.quantity} — ${color.name_ar}`}
                  />
                </label>
              ))}
            </div>
            {!linkedColorIds.length && <p className="caption">{t.linkFirst}</p>}
            <div className="catalog-actions">
              <button type="button" className="catalog-button" onClick={() => setPaletteOpen(true)}><Palette size={14}/>{t.addColor}</button>
            </div>
            <label className="checkbox-line">
              <input type="checkbox" checked={keepRemainder} onChange={event => setKeepRemainder(event.target.checked)}/>
              {t.keepRemainder}
            </label>
            <div className={`color-allocation-summary${balanced || keepRemainder ? "" : " invalid"}`}>
              <span>{t.remaining}</span>
              <strong className="tabular-nums">{fmt(remainder)} {activeItem.base_unit}</strong>
            </div>
            {!balanced && !keepRemainder && <div className="field-error">{t.mustBalance}</div>}
            <FormNotes value={notes} onChange={setNotes} label={t.notes} maxLength={500}/>
            {itemAllocations.length > 0 && (
              <div className="color-allocation-history">
                <h3>{t.history}</h3>
                {itemAllocations.map(allocation => (
                  <div className="color-allocation-history-row" key={allocation.id}>
                    <span>{new Date(allocation.created_at).toLocaleDateString(ar ? "ar-EG" : "en-GB")} · {fmt(num(allocation.allocated_quantity))}</span>
                    <span className="catalog-actions">
                      <input value={reason} onChange={event => setReason(event.target.value)} placeholder={t.reason} aria-label={t.reason}/>
                      <button type="button" className="catalog-button" disabled={!reason.trim() || reversing === allocation.id} onClick={() => void reverseAllocation(allocation.id)}>
                        <RotateCcw size={14}/>{reversing === allocation.id ? "…" : t.reverse}
                      </button>
                    </span>
                  </div>
                ))}
              </div>
            )}
            {!itemAllocations.length && <p className="caption">{t.noHistory}</p>}
            <div className="catalog-form-actions">
              <button type="button" className="catalog-button" onClick={() => setActiveItem(null)} disabled={saving}>{t.cancel}</button>
              <button type="button" className="catalog-button primary" onClick={() => void postAllocation()} disabled={saving || enteredTotal <= 0 || (!balanced && !keepRemainder)}>
                <Save size={15}/>{saving ? t.saving : t.save}
              </button>
            </div>
          </div>
        </div>
      )}

      {importOpen && (
        <div className="modal-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) setImportOpen(false); }}>
          <div className="catalog-modal" role="dialog" aria-modal="true" aria-label={t.importTitle}>
            <div className="modal-head"><h2>{t.importTitle}</h2><button type="button" className="catalog-button icon-only-action" onClick={() => setImportOpen(false)} aria-label={t.cancel}><X size={16}/></button></div>
            <p className="caption">{t.importHint}</p>
            <input
              ref={fileRef}
              type="file"
              accept=".xlsx,.csv,.txt"
              className="hidden-input"
              onChange={event => { const file = event.target.files?.[0]; if (file) void readImportFile(file); }}
            />
            <div className="catalog-actions">
              <button type="button" className="catalog-button" onClick={() => fileRef.current?.click()} disabled={importBusy}><FileSpreadsheet size={15}/>{t.importFile}</button>
            </div>
            {importRows.length > 0 && (
              <>
                <h3>{t.importPreview}</h3>
                <div className="table-wrap">
                  <table>
                    <thead><tr><th>{t.item}</th><th>{t.color}</th><th>{t.quantity}</th><th>{t.importPreview}</th></tr></thead>
                    <tbody>
                      {importRows.map((row, index) => (
                        <tr key={`${index}-${row.colorName}`}>
                          <td data-label={t.item}>{shortDocumentNumber(row.sku)}{row.item ? ` · ${ar ? row.item.name_ar : row.item.name_en || row.item.name_ar}` : ""}</td>
                          <td data-label={t.color}>{row.colorName}</td>
                          <td data-label={t.quantity} className="tabular-nums">{fmt(row.quantity)}</td>
                          <td data-label={t.importPreview} className={row.status === "ok" ? "" : "negative-value"}>
                            {row.status === "ok" ? t.importOk : row.status === "sku" ? t.importUnknownSku : row.status === "noTracking" ? t.noTracking : row.status === "color" ? t.importUnknownColor : t.importMismatch}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
            <div className="catalog-form-actions">
              <button type="button" className="catalog-button" onClick={() => setImportOpen(false)} disabled={importBusy}>{t.cancel}</button>
              <button type="button" className="catalog-button primary" onClick={() => void postImport()} disabled={importBusy || !importRows.some(row => row.status === "ok")}>
                <ArrowLeftRight size={15}/>{importBusy ? "…" : t.importPost}
              </button>
            </div>
          </div>
        </div>
      )}

      <ColorPickerDialog
        open={paletteOpen}
        colors={colors}
        canManage={canWrite}
        language={language}
        onClose={() => setPaletteOpen(false)}
        onCreated={async color => {
          await reloadColors(true);
          if (!activeItem) return;
          // The catalogue entry alone cannot receive stock: it has to be linked to this item first,
          // which is also what the posting RPC verifies.
          await linkProductColor(activeItem.id, color.id);
          await loadLinkedColors(activeItem.id);
        }}
      />
    </div>
  );
}
