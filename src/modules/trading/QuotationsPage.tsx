import { useEffect, useMemo, useState, type FormEvent } from "react";
import { ArrowRightLeft, Ban, Pencil, Plus, Trash2, X } from "lucide-react";
import type { Language } from "../../i18n";
import type { Json, Tables } from "../../lib/database.types";
import { supabase } from "../../lib/supabase";
import { fetchAllRows, fetchRowsInChunks, getDatabaseError, getErpScope, localDateString } from "../../lib/erp";
import { nextDocumentNumber } from "../../lib/documentNumber";
import { getOrLoadCached } from "../../lib/queryCache";
import { useErpRealtimeRefresh } from "../../lib/realtime";
import { originalNote, currencyLabel, formatDate, shortDocumentNumber } from "../../lib/format";
import DateInput from "../../components/DateInput";
import SearchSelect from "../../components/SearchSelect";

type Party = Pick<Tables<"parties">, "id" | "name_ar" | "name_en" | "party_kind" | "payment_terms_days">;
type Variant = Pick<Tables<"product_variants">, "id" | "product_id" | "size_code" | "color_code" | "barcode">;
type ProductUnit = Pick<Tables<"product_units">, "id" | "product_id" | "unit_code" | "conversion_to_base" | "is_sales_unit">;
type Product = Pick<Tables<"products">, "id" | "sku" | "name_ar" | "name_en" | "base_unit" | "default_warehouse_id"> & {
  product_variants: Variant[];
  product_units: ProductUnit[];
};
type Quotation = Pick<Tables<"documents">, "id" | "document_number" | "document_date" | "valid_until" | "party_id" | "currency_code" | "exchange_rate" | "status" | "notes" | "converted_invoice_id">;
type QuotationLine = Pick<Tables<"document_lines">, "id" | "document_id" | "product_id" | "variant_id" | "quantity" | "unit_price" | "discount_amount" | "line_total" | "unit_code" | "conversion_to_base">;
type Warehouse = Pick<Tables<"warehouses">, "id" | "code" | "name_ar" | "name_en">;
type DraftLine = { product_id: string; variant_id: string; unit_code: string; conversion_to_base: string; quantity: string; unit_price: string; discount_amount: string };

const copy = {
  ar: {
    title: "عروض الأسعار",
    subtitle: "عروض مستقلة للعميل مع صلاحية افتراضية 30 يوماً، وتتحول إلى فاتورة بيع بضغطة واحدة.",
    newQuotation: "عرض سعر جديد",
    editQuotation: "تعديل عرض السعر",
    number: "رقم العرض",
    date: "تاريخ العرض",
    validUntil: "صالح حتى",
    customer: "العميل",
    currency: "العملة",
    rate: "سعر الصرف",
    notes: "ملاحظات",
    item: "الصنف",
    variant: "المقاس / اللون",
    unit: "الوحدة",
    quantity: "الكمية",
    price: "سعر الوحدة",
    discount: "الخصم",
    total: "الإجمالي",
    addLine: "إضافة صنف",
    remove: "حذف",
    save: "حفظ العرض",
    cancel: "إلغاء",
    close: "إغلاق",
    convert: "تحويل إلى فاتورة",
    convertTitle: "تحويل عرض السعر إلى فاتورة بيع",
    convertHelp: "سيتم إنشاء فاتورة بيع كمسودة دون أي تأثير على المخزون أو الحسابات حتى ترحيلها.",
    warehouse: "المخزن",
    invoiceNumber: "رقم الفاتورة",
    confirmConvert: "إنشاء الفاتورة",
    cancelQuotation: "إلغاء العرض",
    cancelTitle: "إلغاء عرض السعر",
    cancelReason: "سبب الإلغاء",
    confirmCancel: "تأكيد الإلغاء",
    status: "الحالة",
    draft: "مسودة",
    sent: "مُرسل",
    accepted: "مقبول",
    expired: "منتهي الصلاحية",
    converted: "تحول إلى فاتورة",
    cancelled: "ملغي",
    search: "ابحث برقم العرض أو العميل...",
    empty: "لا توجد عروض أسعار مسجلة.",
    loading: "جارٍ تحميل عروض الأسعار...",
    required: "أكمل العميل والصنف والكمية والسعر بشكل صحيح.",
    saved: "تم حفظ عرض السعر.",
    convertedMsg: "تم إنشاء فاتورة بيع مسودة من عرض السعر.",
    cancelledMsg: "تم إلغاء عرض السعر.",
    actions: "الإجراءات",
    totalValue: "إجمالي العروض",
    openCount: "عروض مفتوحة",
    convertedCount: "عروض محولة",
    validDays: "أيام الصلاحية",
    noOptions: "أضف عميلاً وصنفاً أولاً.",
    config: "اتصال قاعدة البيانات غير مهيأ.",
    convertedInvoice: "الفاتورة",
  },
  en: {
    title: "Quotations",
    subtitle: "Independent customer quotations with a 30-day default validity, converted to a sales invoice in one click.",
    newQuotation: "New Quotation",
    editQuotation: "Edit Quotation",
    number: "Quotation No.",
    date: "Quotation Date",
    validUntil: "Valid Until",
    customer: "Customer",
    currency: "Currency",
    rate: "Exchange Rate",
    notes: "Notes",
    item: "Item",
    variant: "Size / Color",
    unit: "Unit",
    quantity: "Quantity",
    price: "Unit Price",
    discount: "Discount",
    total: "Total",
    addLine: "Add Item",
    remove: "Remove",
    save: "Save Quotation",
    cancel: "Cancel",
    close: "Close",
    convert: "Convert to Invoice",
    convertTitle: "Convert Quotation to Sales Invoice",
    convertHelp: "A draft sales invoice is created with no stock or accounting effect until it is posted.",
    warehouse: "Warehouse",
    invoiceNumber: "Invoice No.",
    confirmConvert: "Create Invoice",
    cancelQuotation: "Cancel Quotation",
    cancelTitle: "Cancel Quotation",
    cancelReason: "Cancellation reason",
    confirmCancel: "Confirm Cancellation",
    status: "Status",
    draft: "Draft",
    sent: "Sent",
    accepted: "Accepted",
    expired: "Expired",
    converted: "Converted",
    cancelled: "Cancelled",
    search: "Search quotation number or customer...",
    empty: "No quotations recorded.",
    loading: "Loading quotations...",
    required: "Complete the customer, item, quantity and price correctly.",
    saved: "Quotation saved.",
    convertedMsg: "Draft sales invoice created from the quotation.",
    cancelledMsg: "Quotation cancelled.",
    actions: "Actions",
    totalValue: "Quotation Value",
    openCount: "Open Quotations",
    convertedCount: "Converted",
    validDays: "Validity Days",
    noOptions: "Add a customer and item first.",
    config: "Database connection is not configured.",
    convertedInvoice: "Invoice",
  },
};

function addDays(date: string, days: number) {
  const value = new Date(`${date}T12:00:00`);
  value.setDate(value.getDate() + days);
  return value.toISOString().slice(0, 10);
}

function emptyLine(): DraftLine {
  return { product_id: "", variant_id: "", unit_code: "", conversion_to_base: "1", quantity: "1", unit_price: "0", discount_amount: "0" };
}

export default function QuotationsPage({ language, canWrite = false, isActive = true }: { language: Language; canWrite?: boolean; isActive?: boolean }) {
  const ar = language === "ar", t = copy[language];
  const [parties, setParties] = useState<Party[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [quotations, setQuotations] = useState<Quotation[]>([]);
  const [lines, setLines] = useState<QuotationLine[]>([]);
  const [baseCurrency, setBaseCurrency] = useState("EGP");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [query, setQuery] = useState("");
  const [show, setShow] = useState(false);
  const [editingId, setEditingId] = useState("");
  const [draft, setDraft] = useState({ party_id: "", date: localDateString(), validUntil: addDays(localDateString(), 30), currency_code: "", exchange_rate: "1", notes: "" });
  const [draftLines, setDraftLines] = useState<DraftLine[]>([emptyLine()]);
  const [convertTarget, setConvertTarget] = useState<Quotation | null>(null);
  const [convertWarehouse, setConvertWarehouse] = useState("");
  const [convertNumber, setConvertNumber] = useState("");
  const [cancelTarget, setCancelTarget] = useState<Quotation | null>(null);
  const [cancelReason, setCancelReason] = useState("");

  async function load(force = false) {
    if (!supabase) { setError(t.config); setLoading(false); return; }
    setLoading(true); setError("");
    try {
      const scope = await getErpScope();
      const referenceKey = `erp-reference:${scope.userId}:${scope.organizationId}:${scope.branchId}:`;
      const [partyRows, productRows, warehouseRows, quotationRows, organization] = await Promise.all([
        getOrLoadCached<Party[]>(referenceKey + "quotation-parties", async () => {
          const result = await fetchAllRows<Party>(supabase!.from("parties").select("id,name_ar,name_en,party_kind,payment_terms_days").eq("organization_id", scope.organizationId).eq("is_active", true).in("party_kind", ["customer", "both"]).order("name_ar"));
          if (result.error) throw result.error;
          return result.data || [];
        }, { force }),
        getOrLoadCached<Product[]>(referenceKey + "quotation-products-v2", async () => {
          const result = await fetchAllRows<Product>(supabase!.from("products").select("id,sku,name_ar,name_en,base_unit,default_warehouse_id,product_variants(id,product_id,size_code,color_code,barcode),product_units(id,product_id,unit_code,conversion_to_base,is_sales_unit)").eq("organization_id", scope.organizationId).eq("is_active", true).order("sku"));
          if (result.error) throw result.error;
          return result.data || [];
        }, { force }),
        getOrLoadCached<Warehouse[]>(referenceKey + "quotation-warehouses", async () => {
          const result = await fetchAllRows<Warehouse>(supabase!.from("warehouses").select("id,code,name_ar,name_en").eq("branch_id", scope.branchId).eq("is_active", true).order("code"));
          if (result.error) throw result.error;
          return result.data || [];
        }, { force }),
        fetchAllRows<Quotation>(supabase.from("documents").select("id,document_number,document_date,valid_until,party_id,currency_code,exchange_rate,status,notes,converted_invoice_id").eq("branch_id", scope.branchId).eq("document_type", "quotation").order("document_date", { ascending: false }).order("created_at", { ascending: false })),
        supabase.from("organizations").select("base_currency").eq("id", scope.organizationId).single(),
      ]);
      if (quotationRows.error) throw quotationRows.error;
      if (organization.error) throw organization.error;
      const quotationList = quotationRows.data || [];
      const lineRows = quotationList.length
        ? await fetchRowsInChunks<QuotationLine>((chunk) => supabase!.from("document_lines").select("id,document_id,product_id,variant_id,quantity,unit_price,discount_amount,line_total,unit_code,conversion_to_base").in("document_id", chunk), quotationList.map(item => item.id))
        : { data: [] as QuotationLine[], error: null };
      if (lineRows.error) throw lineRows.error;
      setParties(partyRows);
      setProducts(productRows);
      setWarehouses(warehouseRows);
      setQuotations(quotationList);
      setLines(lineRows.data || []);
      setBaseCurrency(organization.data?.base_currency || "EGP");
      setDraft(value => ({ ...value, currency_code: value.currency_code || organization.data?.base_currency || "EGP" }));
    } catch (e) {
      setError(getDatabaseError(e, language));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { void load(); }, []);
  useErpRealtimeRefresh(() => { void load(true); }, ["documents"], isActive);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return quotations.filter(q => !needle || [q.document_number, partyName(q.party_id)].some(value => value.toLowerCase().includes(needle)));
  }, [quotations, query, parties, ar]);

  function partyName(id: string | null) {
    const party = parties.find(item => item.id === id);
    return party ? (ar ? party.name_ar : party.name_en || party.name_ar) : "—";
  }
  function lineTotal(line: DraftLine) {
    return Math.max(0, Number(line.quantity) || 0) * Math.max(0, Number(line.unit_price) || 0) - Math.max(0, Number(line.discount_amount) || 0);
  }
  function quotationTotal(id: string) {
    return lines.filter(line => line.document_id === id).reduce((sum, line) => sum + Number(line.line_total || 0), 0);
  }
  function statusLabel(q: Quotation) {
    if (q.status === "draft" && q.valid_until && q.valid_until < localDateString()) return t.expired;
    return ({ draft: t.draft, sent: t.sent, accepted: t.accepted, converted: t.converted, cancelled: t.cancelled } as Record<string, string>)[q.status] || q.status;
  }
  function canConvert(q: Quotation) {
    return ["draft", "sent", "accepted"].includes(q.status) && !q.converted_invoice_id && (!q.valid_until || q.valid_until >= localDateString());
  }
  function openCreate() {
    const date = localDateString();
    setEditingId("");
    setDraft({ party_id: parties[0]?.id || "", date, validUntil: addDays(date, 30), currency_code: baseCurrency, exchange_rate: "1", notes: "" });
    setDraftLines([emptyLine()]);
    setError(""); setNotice(""); setShow(true);
  }
  function openEdit(q: Quotation) {
    const rows = lines.filter(line => line.document_id === q.id);
    setEditingId(q.id);
    setDraft({ party_id: q.party_id || "", date: q.document_date, validUntil: q.valid_until || addDays(q.document_date, 30), currency_code: q.currency_code, exchange_rate: String(q.exchange_rate || 1), notes: q.notes || "" });
    setDraftLines(rows.length ? rows.map(line => ({
      product_id: line.product_id, variant_id: line.variant_id || "", unit_code: line.unit_code || "",
      conversion_to_base: String(line.conversion_to_base || 1), quantity: String(line.quantity), unit_price: String(line.unit_price), discount_amount: String(line.discount_amount),
    })) : [emptyLine()]);
    setError(""); setNotice(""); setShow(true);
  }
  function updateLine(index: number, patch: Partial<DraftLine>) {
    setDraftLines(values => values.map((line, lineIndex) => lineIndex === index ? { ...line, ...patch } : line));
  }
  function pickProduct(index: number, productId: string) {
    const product = products.find(item => item.id === productId);
    updateLine(index, { product_id: productId, variant_id: product?.product_variants[0]?.id || "", unit_code: product?.base_unit || "", conversion_to_base: "1" });
  }
  function pickUnit(index: number, code: string) {
    const product = products.find(item => item.id === draftLines[index]?.product_id);
    const unit = product?.product_units.find(item => item.unit_code === code && item.is_sales_unit);
    updateLine(index, { unit_code: code, conversion_to_base: String(code === product?.base_unit ? 1 : unit?.conversion_to_base || 1) });
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!supabase || !canWrite) return;
    const payload = draftLines.map(line => ({
      product_id: line.product_id,
      variant_id: line.variant_id || null,
      quantity: Number(line.quantity),
      unit_price: Number(line.unit_price),
      discount_amount: Number(line.discount_amount),
      unit_code: line.unit_code,
      conversion_to_base: Number(line.conversion_to_base),
    }));
    if (!draft.party_id || !draft.date || !draft.validUntil || !draft.currency_code || !payload.length || payload.some(line => !line.product_id || !Number.isFinite(line.quantity) || line.quantity <= 0 || !Number.isFinite(line.unit_price) || line.unit_price < 0 || !Number.isFinite(line.discount_amount) || line.discount_amount < 0 || !line.unit_code || !Number.isFinite(line.conversion_to_base) || line.conversion_to_base <= 0)) {
      setError(t.required); return;
    }
    setSaving(true); setError(""); setNotice("");
    try {
      const scope = await getErpScope();
      const args = {
        p_party_id: draft.party_id,
        p_quotation_date: draft.date,
        p_valid_until: draft.validUntil,
        p_currency_code: draft.currency_code,
        p_exchange_rate: draft.currency_code === baseCurrency ? 1 : Number(draft.exchange_rate),
        p_lines: payload as Json,
        p_notes: draft.notes.trim() || null,
      };
      if (editingId) {
        const { error } = await (supabase as any).rpc("update_quotation_draft", { p_quotation_id: editingId, ...args });
        if (error) throw error;
      } else {
        const number = await nextDocumentNumber("QT");
        const { error } = await (supabase as any).rpc("create_quotation", { p_organization_id: scope.organizationId, p_branch_id: scope.branchId, p_quotation_number: number, ...args });
        if (error) throw error;
      }
      setShow(false); setEditingId(""); setNotice(t.saved); await load(true);
    } catch (e) {
      setError(getDatabaseError(e, language));
    } finally {
      setSaving(false);
    }
  }

  async function openConvert(q: Quotation) {
    const quotationLines = lines.filter(line => line.document_id === q.id);
    const preferredWarehouses = [...new Set(quotationLines.map(line => products.find(product => product.id === line.product_id)?.default_warehouse_id).filter((id): id is string => Boolean(id)))];
    try {
      setConvertNumber(await nextDocumentNumber("SA"));
    } catch (e) {
      setError(getDatabaseError(e, language));
      return;
    }
    setConvertTarget(q);
    setConvertWarehouse(preferredWarehouses.length === 1 && warehouses.some(warehouse => warehouse.id === preferredWarehouses[0]) ? preferredWarehouses[0] : warehouses[0]?.id || "");
    setError(""); setNotice("");
  }
  async function convert() {
    if (!supabase || !convertTarget || !convertWarehouse || !convertNumber.trim()) return;
    setSaving(true); setError(""); setNotice("");
    try {
      const { error } = await (supabase as any).rpc("convert_quotation_to_invoice", { p_quotation_id: convertTarget.id, p_warehouse_id: convertWarehouse, p_invoice_number: convertNumber.trim() });
      if (error) throw error;
      setConvertTarget(null); setNotice(t.convertedMsg); await load(true);
    } catch (e) {
      setError(getDatabaseError(e, language));
    } finally {
      setSaving(false);
    }
  }
  function openCancel(q: Quotation) {
    setCancelTarget(q); setCancelReason(""); setError(""); setNotice("");
  }
  async function cancelQuotation() {
    if (!supabase || !cancelTarget || !cancelReason.trim()) return;
    setSaving(true); setError(""); setNotice("");
    try {
      const { error } = await (supabase as any).rpc("cancel_quotation", { p_quotation_id: cancelTarget.id, p_reason: cancelReason.trim() });
      if (error) throw error;
      setCancelTarget(null); setNotice(t.cancelledMsg); await load(true);
    } catch (e) {
      setError(getDatabaseError(e, language));
    } finally {
      setSaving(false);
    }
  }

  const openCount = quotations.filter(q => canConvert(q)).length;
  const convertedCount = quotations.filter(q => q.status === "converted").length;
  const totalValue = quotations.filter(q => q.status !== "cancelled").reduce((sum, q) => sum + quotationTotal(q.id), 0);

  return <section>
    <div className="module-toolbar"><div><h2>{t.title}</h2><p>{t.subtitle}</p></div><div className="catalog-actions">{canWrite && <button type="button" className="catalog-button primary" onClick={openCreate}><Plus size={16}/>{t.newQuotation}</button>}</div></div>
    <div className="catalog-summary"><article><span>{t.totalValue}</span><strong>{totalValue.toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 1 })}{"\u00A0"}{currencyLabel(baseCurrency, ar)}</strong></article><article><span>{t.openCount}</span><strong>{openCount}</strong></article><article><span>{t.convertedCount}</span><strong>{convertedCount}</strong></article></div>
    {notice && <div className="auth-message success">{notice}</div>}{error && <div className="auth-message error" role="alert">{error}</div>}
    <div className="catalog-filters register-filters"><input value={query} onChange={event => setQuery(event.target.value)} placeholder={t.search} aria-label={t.search}/></div>
    <div className="panel catalog-table-panel"><div className="table-wrap"><table><thead><tr><th>{t.number}</th><th>{t.date}</th><th>{t.validUntil}</th><th>{t.customer}</th><th>{t.total}</th><th>{t.status}</th><th>{t.notes}</th>{canWrite && <th>{t.actions}</th>}</tr></thead><tbody>{filtered.map(q => <tr key={q.id}><td className="document-number">{shortDocumentNumber(q.document_number)}</td><td>{formatDate(q.document_date)}</td><td>{q.valid_until ? formatDate(q.valid_until) : "—"}</td><td>{partyName(q.party_id || "")}</td><td>{quotationTotal(q.id).toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 1 })}{"\u00A0"}{currencyLabel(q.currency_code, ar)}</td><td><span className={`status ${q.status === "converted" ? "status-completed" : q.status === "cancelled" ? "status-open" : "status-open"}`}>{statusLabel(q)}</span></td><td className="register-notes">{originalNote(q.notes)}</td>{canWrite && <td><div className="catalog-actions">{q.status === "draft" && <button type="button" className="catalog-button" onClick={() => openEdit(q)}><Pencil size={15}/>{t.editQuotation}</button>}{canConvert(q) && <button type="button" className="catalog-button primary" onClick={() => void openConvert(q)}><ArrowRightLeft size={15}/>{t.convert}</button>}{["draft", "sent"].includes(q.status) && <button type="button" className="catalog-button" onClick={() => openCancel(q)}><Ban size={15}/>{t.cancelQuotation}</button>}</div></td>}</tr>)}</tbody></table>{loading && <div className="empty-state">{t.loading}</div>}{!loading && !filtered.length && <div className="empty-state">{t.empty}</div>}</div></div>

    {show && <div className="modal-backdrop"><div className="catalog-modal wide" role="dialog" aria-modal="true"><div className="document-detail-heading"><div><span className="eyebrow">{editingId ? t.editQuotation : t.newQuotation}</span><h2>{editingId ? shortDocumentNumber(quotations.find(item => item.id === editingId)?.document_number || "") : t.newQuotation}</h2></div><button type="button" className="catalog-button icon-only-action" onClick={() => setShow(false)} aria-label={t.close}><X size={17}/></button></div><form onSubmit={save}><div className="catalog-form"><label>{t.customer}<select value={draft.party_id} onChange={event => setDraft({ ...draft, party_id: event.target.value })} required>{parties.map(party => <option key={party.id} value={party.id}>{ar ? party.name_ar : party.name_en || party.name_ar}</option>)}</select></label><label>{t.date}<DateInput type="date" value={draft.date} onChange={event => setDraft({ ...draft, date: event.target.value, validUntil: addDays(event.target.value, 30) })} required/></label><label>{t.validUntil}<DateInput type="date" min={draft.date} value={draft.validUntil} onChange={event => setDraft({ ...draft, validUntil: event.target.value })} required/></label><label>{t.currency}<select value={draft.currency_code} onChange={event => setDraft({ ...draft, currency_code: event.target.value })}>{[baseCurrency, ...Array.from(new Set(quotations.map(q => q.currency_code)))].filter((value, index, list) => value && list.indexOf(value) === index).map(code => <option key={code} value={code}>{code}</option>)}</select></label>{draft.currency_code !== baseCurrency && <label>{t.rate}<input type="number" min="0.000001" step="0.000001" dir="ltr" value={draft.exchange_rate} onChange={event => setDraft({ ...draft, exchange_rate: event.target.value })}/></label>}<label className="full">{t.notes}<textarea rows={2} maxLength={1000} value={draft.notes} onChange={event => setDraft({ ...draft, notes: event.target.value })}/></label></div>
      <div className="table-wrap document-detail-lines"><table><thead><tr><th>{t.item}</th><th>{t.variant}</th><th>{t.unit}</th><th>{t.quantity}</th><th>{t.price}</th><th>{t.discount}</th><th>{t.total}</th><th>{t.remove}</th></tr></thead><tbody>{draftLines.map((line, index) => { const product = products.find(item => item.id === line.product_id); const unitOptions = product ? [product.base_unit, ...product.product_units.filter(unit => unit.is_sales_unit && unit.unit_code !== product.base_unit).map(unit => unit.unit_code)] : []; return <tr key={index}><td><SearchSelect value={line.product_id} placeholder={t.item} onChange={id => pickProduct(index, id)} options={products.map(item => ({ id: item.id, name: `${shortDocumentNumber(item.sku)} · ${ar ? item.name_ar : item.name_en || item.name_ar}` }))}/></td><td>{product?.product_variants.length ? <select value={line.variant_id} onChange={event => updateLine(index, { variant_id: event.target.value })}>{product.product_variants.map(variant => <option key={variant.id} value={variant.id}>{variant.size_code || "—"} · {variant.color_code || "—"}</option>)}</select> : "—"}</td><td><select value={line.unit_code} onChange={event => pickUnit(index, event.target.value)}>{unitOptions.map(code => <option key={code} value={code}>{code}</option>)}</select></td><td><input type="number" min="0.0001" step="0.0001" value={line.quantity} onChange={event => updateLine(index, { quantity: event.target.value })} required/></td><td><input type="number" min="0" step="0.01" value={line.unit_price} onChange={event => updateLine(index, { unit_price: event.target.value })} required/></td><td><input type="number" min="0" step="0.01" value={line.discount_amount} onChange={event => updateLine(index, { discount_amount: event.target.value })}/></td><td>{lineTotal(line).toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 1 })}</td><td><button type="button" className="catalog-button icon-only-action" onClick={() => setDraftLines(values => values.length > 1 ? values.filter((_, lineIndex) => lineIndex !== index) : values)} aria-label={t.remove}><Trash2 size={15}/></button></td></tr>; })}</tbody><tfoot><tr><th>{t.total}: {draftLines.length}</th><th/><th/><th>{draftLines.reduce((sum, line) => sum + Number(line.quantity || 0), 0).toLocaleString("en-US")}</th><th/><th/><th>{draftLines.reduce((sum, line) => sum + lineTotal(line), 0).toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 1 })}{"\u00A0"}{currencyLabel(draft.currency_code, ar)}</th><th/></tr></tfoot></table></div>
      <div className="catalog-actions"><button type="button" className="catalog-button" onClick={() => setDraftLines(values => [...values, emptyLine()])}><Plus size={15}/>{t.addLine}</button></div>
      <div className="catalog-form-actions"><button type="button" className="catalog-button" onClick={() => setShow(false)}>{t.cancel}</button><button type="submit" className="catalog-button primary" disabled={saving || !parties.length || !products.length}>{saving ? "…" : t.save}</button></div></form></div></div>}

    {convertTarget && <div className="modal-backdrop"><div className="catalog-modal" role="dialog" aria-modal="true"><h2>{t.convertTitle}</h2><p className="caption">{t.convertHelp}</p><div className="catalog-form"><label>{t.warehouse}<select value={convertWarehouse} onChange={event => setConvertWarehouse(event.target.value)} required>{warehouses.map(warehouse => <option key={warehouse.id} value={warehouse.id}>{shortDocumentNumber(warehouse.code)} · {ar ? warehouse.name_ar : warehouse.name_en || warehouse.name_ar}</option>)}</select></label><label>{t.invoiceNumber}<input dir="ltr" value={convertNumber} onChange={event => setConvertNumber(event.target.value)} required/></label></div><div className="catalog-form-actions"><button type="button" className="catalog-button" onClick={() => setConvertTarget(null)}>{t.cancel}</button><button type="button" className="catalog-button primary" disabled={saving || !convertWarehouse || !convertNumber.trim()} onClick={() => void convert()}>{saving ? "…" : t.confirmConvert}</button></div></div></div>}

    {cancelTarget && <div className="modal-backdrop"><div className="catalog-modal" role="dialog" aria-modal="true"><h2>{t.cancelTitle}</h2><div className="catalog-form"><label className="full">{t.cancelReason}<textarea rows={3} maxLength={500} value={cancelReason} onChange={event => setCancelReason(event.target.value)} required/></label></div><div className="catalog-form-actions"><button type="button" className="catalog-button" onClick={() => setCancelTarget(null)}>{t.cancel}</button><button type="button" className="catalog-button primary" disabled={saving || !cancelReason.trim()} onClick={() => void cancelQuotation()}>{saving ? "…" : t.confirmCancel}</button></div></div></div>}
  </section>;
}
