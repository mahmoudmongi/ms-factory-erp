import { useEffect, useState } from "react";
import { ExternalLink } from "lucide-react";
import { cleanDisplayNote, currencyLabel, formatDate, shortDocumentNumber } from "../lib/format";
import { supabase } from "../lib/supabase";
import { fetchRowsInChunks, getDatabaseError, getErpScope } from "../lib/erp";
import { reportSourceKindLabel, type ReportSourceTarget } from "../lib/reportSource";
import type { Language } from "../i18n";

type MetaItem = { label: string; value: string };
type DetailTable = { title: string; columns: string[]; rows: (string | number)[][]; footer?: (string | number)[] };
type DetailData = {
  eyebrow: string;
  title: string;
  subtitle?: string;
  meta: MetaItem[];
  notes?: string;
  tables: DetailTable[];
  totals?: { label: string; value: string }[];
};

const words = {
  ar: {
    details: "تفاصيل المستند",
    close: "إغلاق",
    loading: "جارٍ تحميل تفاصيل المستند...",
    error: "تعذر تحميل تفاصيل المستند.",
    openInPage: "فتح في الشاشة",
    notFound: "المستند غير موجود.",
    type: "النوع",
    date: "التاريخ",
    dueDate: "تاريخ الاستحقاق",
    party: "الطرف",
    status: "الحالة",
    currency: "العملة",
    exchangeRate: "سعر الصرف",
    warehouse: "المخزن",
    notes: "ملاحظات",
    reason: "السبب",
    item: "الصنف",
    variant: "المقاس/اللون",
    quantity: "الكمية",
    unit: "الوحدة",
    price: "سعر الوحدة",
    discount: "الخصم",
    total: "الإجمالي",
    received: "وارد",
    accepted: "مقبول",
    rejected: "مرفوض",
    unitCost: "تكلفة الوحدة",
    lines: "البنود",
    invoice: "الفاتورة",
    paymentMethod: "طريقة الدفع",
    reference: "المرجع",
    amount: "المبلغ",
    paid: "المدفوع",
    outstanding: "المتبقي",
    returned: "المرتجع",
    paymentStatus: "حالة السداد",
    settled: "مسددة",
    partial: "مسددة جزئياً",
    unpaid: "غير مسددة",
    discountRate: "خصم الفاتورة %",
    allocations: "توزيع الحسابات المقابلة",
    account: "الحساب",
    allocation: "المبلغ",
    invoiceAllocations: "توزيع السند على الفواتير",
    tenders: "مصادر التحصيل/الدفع",
    month: "الشهر",
    product: "المنتج",
    planned: "المخطط",
    produced: "المنتج المقبول",
    plannedStart: "بداية مخططة",
    plannedEnd: "نهاية مخططة",
    expectedReturn: "تاريخ العودة المتوقع",
    subcontractor: "المصنع المتعاقد",
    materials: "الخامات",
    issued: "منصرف",
    sent: "مُرسل",
    consumed: "مستهلك",
    waste: "هالك",
    plannedQty: "كمية مخططة",
    receipts: "دفعات الاستلام",
    costs: "التكاليف",
    costType: "نوع التكلفة",
    description: "البيان",
    employee: "الموظف",
    baseSalary: "الراتب الأساسي",
    overtime: "إضافي",
    bonus: "حافز",
    deductions: "الخصومات",
    netSalary: "صافي الراتب",
    itemsCount: "عدد الموظفين",
    periodStart: "بداية الفترة",
    periodEnd: "نهاية الفترة",
    periodCode: "كود الفترة",
    journal: "القيد",
  },
  en: {
    details: "Document details",
    close: "Close",
    loading: "Loading document details...",
    error: "Unable to load document details.",
    openInPage: "Open in screen",
    notFound: "Document not found.",
    type: "Type",
    date: "Date",
    dueDate: "Due date",
    party: "Party",
    status: "Status",
    currency: "Currency",
    exchangeRate: "Exchange rate",
    warehouse: "Warehouse",
    notes: "Notes",
    reason: "Reason",
    item: "Item",
    variant: "Size / Color",
    quantity: "Quantity",
    unit: "Unit",
    price: "Unit price",
    discount: "Discount",
    total: "Total",
    received: "Received",
    accepted: "Accepted",
    rejected: "Rejected",
    unitCost: "Unit cost",
    lines: "Lines",
    invoice: "Invoice",
    paymentMethod: "Payment method",
    reference: "Reference",
    amount: "Amount",
    paid: "Paid",
    outstanding: "Outstanding",
    returned: "Returned",
    paymentStatus: "Payment status",
    settled: "Paid",
    partial: "Partially paid",
    unpaid: "Unpaid",
    discountRate: "Invoice discount %",
    allocations: "General ledger allocations",
    account: "Account",
    allocation: "Amount",
    invoiceAllocations: "Invoice allocations",
    tenders: "Collection / payment sources",
    month: "Month",
    product: "Product",
    planned: "Planned",
    produced: "Accepted produced",
    plannedStart: "Planned start",
    plannedEnd: "Planned end",
    expectedReturn: "Expected return date",
    subcontractor: "Subcontractor",
    materials: "Materials",
    issued: "Issued",
    sent: "Sent",
    consumed: "Consumed",
    waste: "Waste",
    plannedQty: "Planned quantity",
    receipts: "Receipt batches",
    costs: "Costs",
    costType: "Cost type",
    description: "Description",
    employee: "Employee",
    baseSalary: "Base salary",
    overtime: "Overtime",
    bonus: "Bonus",
    deductions: "Deductions",
    netSalary: "Net salary",
    itemsCount: "Employees",
    periodStart: "Period start",
    periodEnd: "Period end",
    periodCode: "Period code",
    journal: "Journal",
  },
} as const;

function numberText(value: unknown, digits = 0) {
  const n = Number(value || 0);
  return n.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits || 3 });
}

function moneyText(value: unknown, currency: string | undefined, ar: boolean) {
  return `${numberText(value, 2)}${currency ? " " + currencyLabel(currency, ar) : ""}`;
}

export default function ReportSourceDetail({
  language,
  target,
  onClose,
  onOpenInPage,
}: {
  language: Language;
  target: ReportSourceTarget;
  onClose: () => void;
  onOpenInPage?: (target: ReportSourceTarget) => void;
}) {
  const ar = language === "ar";
  const t = words[language];
  const db = supabase as any;
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [detail, setDetail] = useState<DetailData | null>(null);

  useEffect(() => {
    if (!target || !db) return;
    let alive = true;
    setLoading(true);
    setError("");
    setDetail(null);

    const displayName = (row: any) => (row ? (ar ? row.name_ar : row.name_en || row.name_ar) || row.name_ar || row.name_en || "—" : "—");
    const statusLabel = (value: unknown) => {
      const code = String(value || "");
      const map: Record<string, string> = {
        draft: ar ? "مسودة" : "Draft",
        approved: ar ? "معتمد" : "Approved",
        posted: ar ? "مرحل" : "Posted",
        cancelled: ar ? "ملغي" : "Cancelled",
        planned: ar ? "مخطط" : "Planned",
        released: ar ? "معتمد للصرف" : "Released",
        in_progress: ar ? "جارٍ التشغيل" : "In progress",
        ready_to_receive: ar ? "جاهز للاستلام" : "Ready to receive",
        completed: ar ? "مكتمل" : "Completed",
      };
      return map[code] || code || "—";
    };
    const paymentMethodLabel = (value: unknown) => {
      const map: Record<string, string> = {
        cash: ar ? "نقدي" : "Cash",
        bank: ar ? "بنك" : "Bank",
        check: ar ? "شيك" : "Check",
        wallet: ar ? "محفظة" : "Wallet",
      };
      return map[String(value || "")] || String(value || "—");
    };
    const costTypeLabel = (value: unknown) => {
      const map: Record<string, string> = {
        labor: ar ? "أجور" : "Labor",
        outsourced_operation: ar ? "تشغيل خارجي" : "Outsourced operation",
        transport: ar ? "نقل" : "Transport",
        freight: ar ? "شحن" : "Freight",
        tips: ar ? "إكراميات" : "Tips",
        fees: ar ? "رسوم" : "Fees",
        packaging: ar ? "تعبئة وتغليف" : "Packaging",
        overhead: ar ? "مصروفات صناعية" : "Overhead",
        other: ar ? "أخرى" : "Other",
      };
      return map[String(value || "")] || String(value || "—");
    };
    const fetchNameMap = async (table: string, ids: string[], selection: string) => {
      const unique = [...new Set(ids.filter(Boolean))];
      if (!unique.length) return new Map<string, any>();
      const res = await fetchRowsInChunks<any>((chunk) => db.from(table).select(selection).in("id", chunk), unique);
      if (res.error) throw res.error;
      return new Map<string, any>((res.data || []).map((row: any) => [row.id, row]));
    };
    const loadParty = async (id?: string | null) => {
      if (!id) return null;
      const res = await db.from("parties").select("name_ar,name_en,party_code,phone,tax_number").eq("id", id).maybeSingle();
      return res.error ? null : res.data;
    };
    const loadUnitNames = async (codes: string[]) => {
      const unique = [...new Set(codes.filter(Boolean))];
      const names = new Map<string, string>();
      if (!unique.length) return names;
      const res = await fetchRowsInChunks<any>((chunk) => db.from("units_of_measure").select("code,name_ar,name_en").in("code", chunk), unique);
      if (!res.error) for (const row of (res.data || []) as any[]) names.set(row.code, ar ? row.name_ar : row.name_en || row.name_ar);
      return names;
    };
    const variantLabel = (row: any) => (row ? [row.size_code, row.color_code].filter(Boolean).join(" / ") || "—" : "—");
    const unique = (values: unknown[]) => [...new Set(values.filter(Boolean))] as string[];

    async function load(): Promise<DetailData> {
      switch (target.kind) {
        case "sales_invoice":
        case "purchase_invoice": {
          const isPurchase = target.kind === "purchase_invoice";
          const docRes = await db
            .from("documents")
            .select("id,document_number,document_type,document_date,due_date,status,party_id,currency_code,exchange_rate,notes,header_discount_amount,header_discount_rate")
            .eq("id", target.id)
            .maybeSingle();
          if (docRes.error) throw docRes.error;
          const doc = docRes.data;
          if (!doc) throw new Error(t.notFound);
          const [party, linesRes, metaRes] = await Promise.all([
            loadParty(doc.party_id),
            db
              .from("document_lines")
              .select("id,product_id,variant_id,quantity,unit_price,discount_amount,line_total,unit_code,received_quantity,accepted_quantity,rejected_quantity,legacy_source_item_name")
              .eq("document_id", target.id),
            (async () => {
              const metaTable = isPurchase ? "purchase_invoices" : "sales_invoices";
              const r = await db.from(metaTable).select("warehouse_id").eq("document_id", target.id).maybeSingle();
              if (r.error || !r.data?.warehouse_id) return null;
              const wh = await db.from("warehouses").select("id,name_ar,name_en").eq("id", r.data.warehouse_id).maybeSingle();
              return wh.error ? null : wh.data;
            })(),
          ]);
          if (linesRes.error) throw linesRes.error;
          const lines = (linesRes.data || []) as any[];
          const [products, variants, unitNames] = await Promise.all([
            fetchNameMap("products", unique(lines.map((l) => l.product_id)), "id,sku,name_ar,name_en"),
            fetchNameMap("product_variants", unique(lines.map((l) => l.variant_id)), "id,size_code,color_code"),
            loadUnitNames(unique(lines.map((l) => l.unit_code))),
          ]);
          let settlement: any = null;
          try {
            const scope = await getErpScope();
            const settleRes = await db.rpc("invoice_settlement_for_branch", { p_branch_id: scope.branchId, p_invoice_ids: [target.id] });
            if (!settleRes.error) settlement = (settleRes.data || [])[0] || null;
          } catch {
            /* settlement is supplementary */
          }
          const currency = doc.currency_code || "";
          const meta: MetaItem[] = [
            { label: t.type, value: isPurchase ? (ar ? "فاتورة شراء" : "Purchase invoice") : ar ? "فاتورة بيع" : "Sales invoice" },
            { label: t.date, value: formatDate(doc.document_date) },
            { label: t.dueDate, value: doc.due_date ? formatDate(doc.due_date) : "—" },
            { label: t.party, value: party ? `${displayName(party)}${party.party_code ? " · " + shortDocumentNumber(party.party_code) : ""}` : "—" },
            { label: t.status, value: statusLabel(doc.status) },
            { label: t.currency, value: currencyLabel(currency, ar) },
            { label: t.exchangeRate, value: numberText(doc.exchange_rate || 1, 4) },
            { label: t.warehouse, value: metaRes ? displayName(metaRes) : "—" },
          ];
          if (Number(doc.header_discount_rate || 0) > 0) meta.push({ label: t.discountRate, value: `${numberText(doc.header_discount_rate, 2)}%` });
          if (settlement) {
            meta.push(
              { label: t.paid, value: moneyText(settlement.paid_amount, currency, ar) },
              { label: t.outstanding, value: moneyText(settlement.outstanding_amount, currency, ar) },
              { label: t.returned, value: moneyText(settlement.returned_amount, currency, ar) },
              {
                label: t.paymentStatus,
                value: ["settled", "paid"].includes(settlement.payment_status) ? t.settled : ["partial", "partially_paid"].includes(settlement.payment_status) ? t.partial : t.unpaid,
              },
            );
          }
          const columns = [t.item, t.variant, t.quantity, t.unit, ...(isPurchase ? [t.received, t.accepted, t.rejected] : []), t.price, t.discount, t.total];
          const rows = lines.map((line) => {
            const product = products.get(line.product_id);
            return [
              displayName(product) !== "—" ? displayName(product) : line.legacy_source_item_name || "—",
              variantLabel(variants.get(line.variant_id)),
              numberText(line.quantity),
              line.unit_code ? unitNames.get(line.unit_code) || line.unit_code : "—",
              ...(isPurchase ? [numberText(line.received_quantity ?? line.quantity), numberText(line.accepted_quantity ?? line.quantity), numberText(line.rejected_quantity ?? 0)] : []),
              numberText(line.unit_price, 2),
              numberText(line.discount_amount, 2),
              numberText(line.line_total, 2),
            ] as (string | number)[];
          });
          const footerRow = [
            `${ar ? "الإجمالي" : "Total"}: ${lines.length}`,
            "",
            numberText(lines.reduce((sum, line) => sum + Number(line.quantity || 0), 0)),
            "",
            ...(isPurchase
              ? [
                  numberText(lines.reduce((sum, line) => sum + Number(line.received_quantity ?? line.quantity ?? 0), 0)),
                  numberText(lines.reduce((sum, line) => sum + Number(line.accepted_quantity ?? line.quantity ?? 0), 0)),
                  numberText(lines.reduce((sum, line) => sum + Number(line.rejected_quantity || 0), 0)),
                ]
              : []),
            "",
            numberText(lines.reduce((sum, line) => sum + Number(line.discount_amount || 0), 0), 2),
            numberText(lines.reduce((sum, line) => sum + Number(line.line_total || 0), 0), 2),
          ];
          const headerDiscount = Number(doc.header_discount_amount || 0);
          const lineTotal = lines.reduce((sum, line) => sum + Number(line.line_total || 0), 0);
          const totals = headerDiscount > 0 ? [{ label: t.discount, value: `-${moneyText(headerDiscount, currency, ar)}` }, { label: t.total, value: moneyText(lineTotal - headerDiscount, currency, ar) }] : [{ label: t.total, value: moneyText(lineTotal, currency, ar) }];
          return {
            eyebrow: isPurchase ? (ar ? "فاتورة شراء" : "Purchase invoice") : ar ? "فاتورة بيع" : "Sales invoice",
            title: shortDocumentNumber(doc.document_number),
            subtitle: formatDate(doc.document_date),
            meta,
            notes: cleanDisplayNote(doc.notes) || undefined,
            tables: [{ title: t.lines, columns, rows, footer: footerRow }],
            totals,
          };
        }
        case "sales_return":
        case "purchase_return": {
          const isSales = target.kind === "sales_return";
          const table = isSales ? "sales_returns" : "purchase_returns";
          const fk = isSales ? "sales_return_id" : "purchase_return_id";
          const invoiceFk = isSales ? "sales_invoice_document_id" : "purchase_invoice_document_id";
          const headRes = await db
            .from(table)
            .select(`id,return_number,${invoiceFk},party_id,warehouse_id,return_date,currency_code,exchange_rate,total_amount,status,reason,notes`)
            .eq("id", target.id)
            .maybeSingle();
          if (headRes.error) throw headRes.error;
          const head = headRes.data;
          if (!head) throw new Error(t.notFound);
          const linesRes = await db
            .from(isSales ? "sales_return_lines" : "purchase_return_lines")
            .select(
              isSales
                ? "id,sales_return_id,product_id,variant_id,returned_quantity,accepted_quantity,rejected_quantity,unit_price,unit_cost,line_total,unit_code,notes"
                : "id,purchase_return_id,product_id,variant_id,returned_quantity,unit_price,unit_cost,line_total,unit_code,notes",
            )
            .eq(fk, target.id)
            .order("created_at");
          if (linesRes.error) throw linesRes.error;
          const lines = (linesRes.data || []) as any[];
          const [party, warehouseRes, invoiceRes, products, variants, unitNames] = await Promise.all([
            loadParty(head.party_id),
            head.warehouse_id ? db.from("warehouses").select("name_ar,name_en").eq("id", head.warehouse_id).maybeSingle() : Promise.resolve({ data: null, error: null } as any),
            head[invoiceFk] ? db.from("documents").select("document_number").eq("id", head[invoiceFk]).maybeSingle() : Promise.resolve({ data: null, error: null } as any),
            fetchNameMap("products", unique(lines.map((l) => l.product_id)), "id,sku,name_ar,name_en"),
            fetchNameMap("product_variants", unique(lines.map((l) => l.variant_id)), "id,size_code,color_code"),
            loadUnitNames(unique(lines.map((l) => l.unit_code))),
          ]);
          const currency = head.currency_code || "";
          const meta: MetaItem[] = [
            { label: t.date, value: formatDate(head.return_date) },
            { label: t.invoice, value: invoiceRes?.data ? shortDocumentNumber(invoiceRes.data.document_number) : "—" },
            { label: t.party, value: party ? displayName(party) : "—" },
            { label: t.warehouse, value: warehouseRes?.data ? displayName(warehouseRes.data) : "—" },
            { label: t.status, value: statusLabel(head.status) },
            { label: t.total, value: moneyText(head.total_amount, currency, ar) },
          ];
          if (head.reason) meta.push({ label: t.reason, value: String(head.reason) });
          const columns = [t.item, t.variant, t.unit, t.quantity, ...(isSales ? [t.accepted, t.rejected] : []), t.price, t.total];
          const rows = lines.map((line) => [
            displayName(products.get(line.product_id)),
            variantLabel(variants.get(line.variant_id)),
            line.unit_code ? unitNames.get(line.unit_code) || line.unit_code : "—",
            numberText(line.returned_quantity),
            ...(isSales ? [numberText(line.accepted_quantity || 0), numberText(line.rejected_quantity || 0)] : []),
            numberText(line.unit_price || line.unit_cost || 0, 2),
            numberText(line.line_total || 0, 2),
          ] as (string | number)[]);
          const footerRow = [
            `${ar ? "الإجمالي" : "Total"}: ${lines.length}`,
            "",
            "",
            numberText(lines.reduce((sum, line) => sum + Number(line.returned_quantity || 0), 0)),
            ...(isSales
              ? [numberText(lines.reduce((sum, line) => sum + Number(line.accepted_quantity || 0), 0)), numberText(lines.reduce((sum, line) => sum + Number(line.rejected_quantity || 0), 0))]
              : []),
            "",
            numberText(lines.reduce((sum, line) => sum + Number(line.line_total || 0), 0), 2),
          ];
          return {
            eyebrow: isSales ? (ar ? "مردود بيع" : "Sales return") : ar ? "مردود شراء" : "Purchase return",
            title: shortDocumentNumber(head.return_number),
            subtitle: formatDate(head.return_date),
            meta,
            notes: cleanDisplayNote(head.notes) || undefined,
            tables: [{ title: t.lines, columns, rows, footer: footerRow }],
            totals: [{ label: t.total, value: moneyText(head.total_amount, currency, ar) }],
          };
        }
        case "cash_document": {
          const res = await db
            .from("cash_documents")
            .select("id,document_number,document_date,document_type,party_id,payment_method,cash_box_id,bank_account_id,wallet_account_id,currency_code,exchange_rate,amount,reference_number,notes,status,journal_id,posted_at")
            .eq("id", target.id)
            .maybeSingle();
          if (res.error) throw res.error;
          const voucher = res.data;
          if (!voucher) throw new Error(t.notFound);
          const [party, accountRes, invoiceAllocRes, tenderRes] = await Promise.all([
            loadParty(voucher.party_id),
            db.from("cash_document_account_allocations").select("id,account_id,allocated_amount,memo").eq("cash_document_id", target.id),
            db.from("cash_document_allocations").select("cash_document_id,invoice_document_id,allocated_amount").eq("cash_document_id", target.id),
            db.from("cash_document_tenders").select("id,payment_method,currency_code,amount,reference_number").eq("cash_document_id", target.id),
          ]);
          const accountAllocations = accountRes.error ? [] : ((accountRes.data || []) as any[]);
          const invoiceAllocations = invoiceAllocRes.error ? [] : ((invoiceAllocRes.data || []) as any[]);
          const tenders = tenderRes.error ? [] : ((tenderRes.data || []) as any[]);
          const [accounts, invoices] = await Promise.all([
            fetchNameMap("chart_of_accounts", unique(accountAllocations.map((a) => a.account_id)), "id,account_code,name_ar,name_en"),
            fetchNameMap("documents", unique(invoiceAllocations.map((a) => a.invoice_document_id)), "id,document_number,document_date,currency_code"),
          ]);
          const currency = voucher.currency_code || "";
          const typeLabels: Record<string, string> = {
            receipt: ar ? "سند قبض" : "Receipt voucher",
            payment: ar ? "سند صرف" : "Payment voucher",
            customer_refund: ar ? "رد مبلغ لعميل" : "Customer refund",
            supplier_refund: ar ? "تحصيل من مورد" : "Supplier refund",
          };
          const meta: MetaItem[] = [
            { label: t.type, value: typeLabels[voucher.document_type] || voucher.document_type || "—" },
            { label: t.date, value: formatDate(voucher.document_date) },
            { label: t.party, value: party ? displayName(party) : "—" },
            { label: t.status, value: statusLabel(voucher.status) },
            { label: t.currency, value: currencyLabel(currency, ar) },
            { label: t.exchangeRate, value: numberText(voucher.exchange_rate || 1, 4) },
            { label: t.amount, value: moneyText(voucher.amount, currency, ar) },
            { label: t.paymentMethod, value: paymentMethodLabel(voucher.payment_method) },
            { label: t.reference, value: voucher.reference_number || "—" },
          ];
          const tables: DetailTable[] = [];
          if (accountAllocations.length) {
            tables.push({
              title: t.allocations,
              columns: [t.account, t.allocation, t.notes],
              rows: accountAllocations.map((a) => {
                const account = accounts.get(a.account_id);
                return [account ? `${account.account_code} · ${ar ? account.name_ar : account.name_en || account.name_ar}` : "—", moneyText(a.allocated_amount, currency, ar), cleanDisplayNote(a.memo) || "—"];
              }),
              footer: [`${ar ? "الإجمالي" : "Total"}: ${accountAllocations.length}`, moneyText(accountAllocations.reduce((sum, a) => sum + Number(a.allocated_amount || 0), 0), currency, ar), ""],
            });
          }
          if (invoiceAllocations.length) {
            tables.push({
              title: t.invoiceAllocations,
              columns: [t.invoice, t.date, t.allocation],
              rows: invoiceAllocations.map((a) => {
                const inv = invoices.get(a.invoice_document_id);
                return [inv ? shortDocumentNumber(inv.document_number) : "—", inv ? formatDate(inv.document_date) : "—", moneyText(a.allocated_amount, currency, ar)];
              }),
              footer: [`${ar ? "الإجمالي" : "Total"}: ${invoiceAllocations.length}`, "", moneyText(invoiceAllocations.reduce((sum, a) => sum + Number(a.allocated_amount || 0), 0), currency, ar)],
            });
          }
          if (tenders.length) {
            tables.push({
              title: t.tenders,
              columns: [t.paymentMethod, t.amount, t.reference],
              rows: tenders.map((tender) => [paymentMethodLabel(tender.payment_method), moneyText(tender.amount, tender.currency_code || currency, ar), tender.reference_number || "—"]),
              footer: [`${ar ? "الإجمالي" : "Total"}: ${tenders.length}`, "", ""],
            });
          }
          return {
            eyebrow: typeLabels[voucher.document_type] || reportSourceKindLabel(target.kind, ar),
            title: shortDocumentNumber(voucher.document_number),
            subtitle: formatDate(voucher.document_date),
            meta,
            notes: cleanDisplayNote(voucher.notes) || undefined,
            tables,
            totals: [{ label: t.amount, value: moneyText(voucher.amount, currency, ar) }],
          };
        }
        case "production_order": {
          const res = await db
            .from("production_orders")
            .select("id,order_number,product_id,variant_id,bom_id,planned_quantity,produced_quantity,rejected_quantity,status,planned_start,planned_end,created_at")
            .eq("id", target.id)
            .maybeSingle();
          if (res.error) throw res.error;
          const order = res.data;
          if (!order) throw new Error(t.notFound);
          const [materialsRes, receiptsRes, costsRes] = await Promise.all([
            db.from("production_order_materials").select("id,material_product_id,variant_id,unit_code,planned_quantity,issued_quantity,consumed_quantity,returned_quantity,waste_quantity,unit_cost").eq("production_order_id", target.id),
            db.from("production_receipts").select("id,received_quantity,accepted_quantity,rejected_quantity,unit_cost,receipt_date,notes").eq("production_order_id", target.id).order("created_at"),
            db.from("production_cost_entries").select("id,cost_type,description,amount,currency_code,cost_date").eq("production_order_id", target.id).order("cost_date", { ascending: false }),
          ]);
          if (materialsRes.error) throw materialsRes.error;
          if (receiptsRes.error) throw receiptsRes.error;
          if (costsRes.error) throw costsRes.error;
          const materials = (materialsRes.data || []) as any[];
          const receipts = (receiptsRes.data || []) as any[];
          const costs = (costsRes.data || []) as any[];
          const [products, variants, units] = await Promise.all([
            fetchNameMap("products", unique([order.product_id, ...materials.map((m) => m.material_product_id)]), "id,sku,name_ar,name_en"),
            fetchNameMap("product_variants", unique([order.variant_id, ...materials.map((m) => m.variant_id)]), "id,size_code,color_code"),
            loadUnitNames(unique(materials.map((m) => m.unit_code))),
          ]);
          const meta: MetaItem[] = [
            { label: t.product, value: displayName(products.get(order.product_id)) },
            { label: t.variant, value: variantLabel(variants.get(order.variant_id)) },
            { label: t.status, value: statusLabel(order.status) },
            { label: t.plannedQty, value: numberText(order.planned_quantity) },
            { label: t.produced, value: numberText(order.produced_quantity) },
            { label: t.rejected, value: numberText(order.rejected_quantity) },
            { label: t.plannedStart, value: order.planned_start ? formatDate(order.planned_start) : "—" },
            { label: t.plannedEnd, value: order.planned_end ? formatDate(order.planned_end) : "—" },
          ];
          const tables: DetailTable[] = [];
          if (materials.length) {
            tables.push({
              title: t.materials,
              columns: [t.item, t.variant, t.unit, t.planned, t.issued, t.consumed, t.returned, t.waste, t.unitCost],
              rows: materials.map((m) => [
                displayName(products.get(m.material_product_id)),
                variantLabel(variants.get(m.variant_id)),
                m.unit_code ? units.get(m.unit_code) || m.unit_code : "—",
                numberText(m.planned_quantity),
                numberText(m.issued_quantity),
                numberText(m.consumed_quantity),
                numberText(m.returned_quantity),
                numberText(m.waste_quantity),
                numberText(m.unit_cost, 2),
              ]),
            });
          }
          if (receipts.length) {
            tables.push({
              title: t.receipts,
              columns: [t.date, t.received, t.accepted, t.rejected, t.unitCost, t.notes],
              rows: receipts.map((r) => [
                r.receipt_date ? formatDate(r.receipt_date) : "—",
                numberText(r.received_quantity),
                numberText(r.accepted_quantity),
                numberText(r.rejected_quantity),
                numberText(r.unit_cost, 2),
                cleanDisplayNote(r.notes) || "—",
              ]),
            });
          }
          if (costs.length) {
            tables.push({
              title: t.costs,
              columns: [t.date, t.costType, t.description, t.amount],
              rows: costs.map((c) => [
                c.cost_date ? formatDate(c.cost_date) : "—",
                costTypeLabel(c.cost_type),
                c.description || "—",
                moneyText(c.amount, c.currency_code, ar),
              ]),
            });
          }
          return {
            eyebrow: reportSourceKindLabel(target.kind, ar),
            title: shortDocumentNumber(order.order_number),
            subtitle: order.created_at ? formatDate(order.created_at) : undefined,
            meta,
            tables,
          };
        }
        case "subcontract_job": {
          const res = await db
            .from("subcontract_jobs")
            .select("id,job_number,subcontractor_id,product_id,variant_id,planned_quantity,received_quantity,status,expected_return_date,created_at")
            .eq("id", target.id)
            .maybeSingle();
          if (res.error) throw res.error;
          const job = res.data;
          if (!job) throw new Error(t.notFound);
          const [materialsRes, receiptsRes, costsRes, subcontractor] = await Promise.all([
            db.from("subcontract_job_materials").select("id,material_product_id,variant_id,unit_code,planned_quantity,sent_quantity,consumed_quantity,returned_quantity,waste_quantity,unit_cost").eq("subcontract_job_id", target.id),
            db.from("subcontract_job_receipts").select("id,received_quantity,accepted_quantity,rejected_quantity,unit_cost,receipt_date,notes").eq("subcontract_job_id", target.id).order("created_at"),
            db.from("subcontract_job_costs").select("id,cost_type,description,amount,currency_code,cost_date").eq("subcontract_job_id", target.id).order("cost_date", { ascending: false }),
            loadParty(job.subcontractor_id),
          ]);
          if (materialsRes.error) throw materialsRes.error;
          if (receiptsRes.error) throw receiptsRes.error;
          if (costsRes.error) throw costsRes.error;
          const materials = (materialsRes.data || []) as any[];
          const receipts = (receiptsRes.data || []) as any[];
          const costs = (costsRes.data || []) as any[];
          const [products, variants, units] = await Promise.all([
            fetchNameMap("products", unique([job.product_id, ...materials.map((m) => m.material_product_id)]), "id,sku,name_ar,name_en"),
            fetchNameMap("product_variants", unique([job.variant_id, ...materials.map((m) => m.variant_id)]), "id,size_code,color_code"),
            loadUnitNames(unique(materials.map((m) => m.unit_code))),
          ]);
          const meta: MetaItem[] = [
            { label: t.subcontractor, value: subcontractor ? displayName(subcontractor) : "—" },
            { label: t.product, value: displayName(products.get(job.product_id)) },
            { label: t.variant, value: variantLabel(variants.get(job.variant_id)) },
            { label: t.status, value: statusLabel(job.status) },
            { label: t.plannedQty, value: numberText(job.planned_quantity) },
            { label: t.received, value: numberText(job.received_quantity) },
            { label: t.expectedReturn, value: job.expected_return_date ? formatDate(job.expected_return_date) : "—" },
          ];
          const tables: DetailTable[] = [];
          if (materials.length) {
            tables.push({
              title: t.materials,
              columns: [t.item, t.variant, t.unit, t.planned, t.sent, t.consumed, t.returned, t.waste, t.unitCost],
              rows: materials.map((m) => [
                displayName(products.get(m.material_product_id)),
                variantLabel(variants.get(m.variant_id)),
                m.unit_code ? units.get(m.unit_code) || m.unit_code : "—",
                numberText(m.planned_quantity),
                numberText(m.sent_quantity),
                numberText(m.consumed_quantity),
                numberText(m.returned_quantity),
                numberText(m.waste_quantity),
                numberText(m.unit_cost, 2),
              ]),
            });
          }
          if (receipts.length) {
            tables.push({
              title: t.receipts,
              columns: [t.date, t.received, t.accepted, t.rejected, t.unitCost, t.notes],
              rows: receipts.map((r) => [
                r.receipt_date ? formatDate(r.receipt_date) : "—",
                numberText(r.received_quantity),
                numberText(r.accepted_quantity),
                numberText(r.rejected_quantity),
                numberText(r.unit_cost, 2),
                cleanDisplayNote(r.notes) || "—",
              ]),
            });
          }
          if (costs.length) {
            tables.push({
              title: t.costs,
              columns: [t.date, t.costType, t.description, t.amount],
              rows: costs.map((c) => [
                c.cost_date ? formatDate(c.cost_date) : "—",
                costTypeLabel(c.cost_type),
                c.description || "—",
                moneyText(c.amount, c.currency_code, ar),
              ]),
            });
          }
          return {
            eyebrow: reportSourceKindLabel(target.kind, ar),
            title: shortDocumentNumber(job.job_number),
            subtitle: job.created_at ? formatDate(job.created_at) : undefined,
            meta,
            tables,
          };
        }
        case "payroll_period": {
          const res = await db.from("hr_payroll_periods").select("id,period_code,period_start,period_end,status").eq("id", target.id).maybeSingle();
          if (res.error) throw res.error;
          const period = res.data;
          if (!period) throw new Error(t.notFound);
          const itemsRes = await db
            .from("hr_payroll_items")
            .select("id,payroll_period_id,employee_id,base_salary,overtime_amount,bonus_amount,deduction_amount,attendance_deduction,advance_deduction,net_salary,currency_code")
            .eq("payroll_period_id", target.id)
            .order("employee_id");
          if (itemsRes.error) throw itemsRes.error;
          const items = (itemsRes.data || []) as any[];
          const employees = await fetchNameMap("hr_employees", unique(items.map((i) => i.employee_id)), "id,employee_number,full_name_ar,full_name_en");
          const meta: MetaItem[] = [
            { label: t.periodCode, value: shortDocumentNumber(period.period_code) },
            { label: t.periodStart, value: formatDate(period.period_start) },
            { label: t.periodEnd, value: formatDate(period.period_end) },
            { label: t.status, value: statusLabel(period.status) },
            { label: t.itemsCount, value: String(items.length) },
          ];
          const totalsByCurrency = new Map<string, number>();
          for (const item of items) totalsByCurrency.set(item.currency_code || "", (totalsByCurrency.get(item.currency_code || "") || 0) + Number(item.net_salary || 0));
          const tables: DetailTable[] = [
            {
              title: t.lines,
              columns: [t.employee, t.baseSalary, t.overtime, t.bonus, t.deductions, t.netSalary, t.currency],
              rows: items.map((item) => {
                const employee = employees.get(item.employee_id);
                const name = employee ? (ar ? employee.full_name_ar : employee.full_name_en || employee.full_name_ar) : "—";
                const deductions = Number(item.deduction_amount || 0) + Number(item.attendance_deduction || 0) + Number(item.advance_deduction || 0);
                return [
                  employee?.employee_number ? `${employee.employee_number} · ${name}` : name,
                  numberText(item.base_salary, 2),
                  numberText(item.overtime_amount, 2),
                  numberText(item.bonus_amount, 2),
                  numberText(deductions, 2),
                  numberText(item.net_salary, 2),
                  currencyLabel(item.currency_code || "", ar),
                ];
              }),
              footer: [
                `${ar ? "الإجمالي" : "Total"}: ${items.length}`,
                "",
                "",
                "",
                "",
                numberText(items.reduce((sum, item) => sum + Number(item.net_salary || 0), 0), 2),
                "",
              ],
            },
          ];
          return {
            eyebrow: reportSourceKindLabel(target.kind, ar),
            title: shortDocumentNumber(period.period_code),
            subtitle: `${formatDate(period.period_start)} — ${formatDate(period.period_end)}`,
            meta,
            tables,
            totals: [...totalsByCurrency.entries()].map(([currency, total]) => ({ label: `${t.netSalary} (${currencyLabel(currency, ar)})`, value: moneyText(total, currency, ar) })),
          };
        }
        default:
          throw new Error(t.notFound);
      }
    }

    load()
      .then((result) => {
        if (alive) setDetail(result);
      })
      .catch((e) => {
        if (alive) setError(`${t.error} ${getDatabaseError(e, language)}`.trim());
      })
      .finally(() => {
        if (alive) setLoading(false);
      });

    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    }
    document.addEventListener("keydown", onKey);
    return () => {
      alive = false;
      document.removeEventListener("keydown", onKey);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target.kind, target.id, language]);

  return (
    <div
      className="modal-backdrop report-source-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !loading) onClose();
      }}
    >
      <div
        className="catalog-modal wide document-detail-modal report-source-modal"
        role="dialog"
        aria-modal="true"
        aria-label={`${t.details}: ${detail?.title || reportSourceKindLabel(target.kind, ar)}`}
        dir={ar ? "rtl" : "ltr"}
      >
        <div className="document-detail-heading">
          <div>
            <span className="eyebrow">{detail?.eyebrow || reportSourceKindLabel(target.kind, ar)} · {t.details}</span>
            <h2>{detail?.title || reportSourceKindLabel(target.kind, ar)}</h2>
            {detail?.subtitle && <p>{detail.subtitle}</p>}
          </div>
          <button type="button" className="catalog-button" onClick={onClose}>{t.close}</button>
        </div>
        {loading ? (
          <div className="empty-state">{t.loading}</div>
        ) : error ? (
          <div className="auth-message error" role="alert">{error}</div>
        ) : detail ? (
          <>
            <div className="document-detail-meta">
              {detail.meta.map((item, index) => (
                <div key={item.label + index}>
                  <small>{item.label}</small>
                  <strong>{item.value}</strong>
                </div>
              ))}
            </div>
            {detail.notes && <p>{detail.notes}</p>}
            {detail.tables.map((table) => (
              <div className="document-detail-related" key={table.title}>
                <h3>{table.title}</h3>
                <div className="table-wrap document-detail-lines">
                  <table>
                    <thead>
                      <tr>
                        {table.columns.map((column, index) => (
                          <th key={column + index}>{column}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {table.rows.map((row, rowIndex) => (
                        <tr key={rowIndex}>
                          {row.map((cell, cellIndex) => (
                            <td key={cellIndex} className={typeof cell === "string" && cell.trim().startsWith("-") ? "negative-value" : ""}>
                              {cell}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                    {table.footer && (
                      <tfoot>
                        <tr>
                          {table.footer.map((cell, index) => (
                            <th key={index}>{cell}</th>
                          ))}
                        </tr>
                      </tfoot>
                    )}
                  </table>
                  {table.rows.length === 0 && <div className="empty-state">—</div>}
                </div>
              </div>
            ))}
            {detail.totals && detail.totals.length > 0 && (
              <div className="document-detail-totals">
                {detail.totals.map((total) => (
                  <div className="document-detail-total" key={total.label}>
                    <span>{total.label}</span>
                    <strong className={total.value.trim().startsWith("-") ? "negative-value" : ""}>{total.value}</strong>
                  </div>
                ))}
              </div>
            )}
            {onOpenInPage && (
              <div className="document-detail-actions">
                <button type="button" className="catalog-button" onClick={() => onOpenInPage(target)}>
                  <ExternalLink size={15} />
                  {t.openInPage}
                </button>
              </div>
            )}
          </>
        ) : null}
      </div>
    </div>
  );
}
