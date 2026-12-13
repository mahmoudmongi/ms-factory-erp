import { fetchAllRows } from "../../lib/erp";
import type { Language } from "../../i18n";
import { supabase } from "../../lib/supabase";
import { currencyLabel } from "../../lib/format";
import { docStatusLabel, movementTypeLabel } from "../../lib/labels";
import { fetchPartyBalancesMap } from "../../lib/partyBalances";

export type DrillFormat = "text" | "number" | "currency" | "qty" | "date";

export type DrillColumn = {
  key: string;
  label: string;
  format?: DrillFormat;
  sum?: boolean;
};

export type Drilldown = {
  title: string;
  columns: DrillColumn[];
  rows: Record<string, unknown>[];
  currency?: string;
  showTotals?: boolean;
};

export type DrillContext = {
  organizationId: string;
  branchId: string;
  language: Language;
  baseCurrency: string;
  from?: string;
  to?: string;
};

const ar = (ctx: DrillContext) => ctx.language === "ar";
const label = (ctx: DrillContext, row: any) =>
  ar(ctx) ? row?.name_ar || row?.name_en || "" : row?.name_en || row?.name_ar || "";

function productKindLabel(kind: string, ctx: DrillContext) {
  const map: Record<string, [string, string]> = {
    raw_material: ["خامات", "Raw material"],
    accessory: ["إكسسوار", "Accessory"],
    finished_good: ["منتج مصنع", "Finished good"],
    purchased_good: ["بضاعة مشتراة", "Purchased good"],
    service: ["خدمة", "Service"],
  };
  const found = map[kind];
  return found ? (ar(ctx) ? found[0] : found[1]) : (ar(ctx) ? "صنف" : "Item");
}

function warehouseKindLabel(kind: string, ctx: DrillContext) {
  const map: Record<string, [string, string]> = {
    raw_materials: ["خامات", "Raw materials"],
    work_in_progress: ["تحت التشغيل", "Work in progress"],
    finished_goods: ["منتج تام", "Finished goods"],
    purchased_goods: ["بضاعة مشتراة", "Purchased goods"],
    scrap: ["هالك", "Scrap"],
    subcontractor: ["عهدة لدى الغير", "Subcontractor custody"],
  };
  const found = map[kind];
  return found ? (ar(ctx) ? found[0] : found[1]) : (ar(ctx) ? "مخزن" : "Warehouse");
}

function partyKindLabel(kind: string, ctx: DrillContext) {
  const map: Record<string, [string, string]> = {
    customer: ["عميل", "Customer"],
    supplier: ["مورد", "Supplier"],
    both: ["عميل ومورد", "Customer & supplier"],
    subcontractor: ["مصنع / ورشة تشغيل", "Subcontractor"],
  };
  const found = map[kind];
  return found ? (ar(ctx) ? found[0] : found[1]) : (ar(ctx) ? "طرف" : "Party");
}

function db(ctx: DrillContext) {
  if (!supabase) throw new Error(ar(ctx) ? "اتصال قاعدة البيانات غير مهيأ. تحقق من إعدادات الاتصال ثم حاول مرة أخرى." : "Database connection is not configured. Check the connection settings and try again.");
  return supabase;
}

async function all<T = any>(query: any): Promise<T[]> {
  const result = await fetchAllRows<T>(query);
  if (result.error) throw result.error;
  return result.data || [];
}

// Same URI-length guard as DashboardPage: one `.in()` over every posted
// journal/invoice id exceeds PostgREST's request-URI limit (HTTP 500 on QA
// at 417 journal ids, live). Fetch in 40-id chunks, query built fresh each.
async function allInChunks<T = any>(build: (chunk: string[]) => any, ids: string[]): Promise<T[]> {
  const chunks: string[][] = [];
  for (let i = 0; i < ids.length; i += 40) chunks.push(ids.slice(i, i + 40));
  const parts = await Promise.all(chunks.map((chunk) => all<T>(build(chunk))));
  return parts.flat() as T[];
}

const invoiceTypes = ["sales_invoice", "purchase_invoice"];

function invoiceName(type: string, ctx: DrillContext) {
  if (type === "sales_invoice") return ar(ctx) ? "فاتورة بيع" : "Sales invoice";
  if (type === "purchase_invoice") return ar(ctx) ? "فاتورة شراء" : "Purchase invoice";
  return ar(ctx) ? "مستند" : "Document";
}

export async function loadDashboardDrilldown(key: string, ctx: DrillContext): Promise<Drilldown> {
  const dbc = db(ctx);
  const arText = ar(ctx);
  const applyPeriod = (query: any, column = "document_date") => {
    if (ctx.from) query = query.gte(column, ctx.from);
    if (ctx.to) query = query.lte(column, ctx.to);
    return query;
  };
  const inPeriod = (date: string) => (!ctx.from || date >= ctx.from) && (!ctx.to || date <= ctx.to);
  const asOf = ctx.to || new Date().toISOString().slice(0, 10);
  const treasuryGlIds = async () => {
    const [cashRows, bankRows] = await Promise.all([
      all<any>(dbc.from("cash_boxes").select("id,account_code,name_ar,name_en,gl_account_id,is_active").eq("branch_id", ctx.branchId)),
      all<any>(dbc.from("bank_accounts").select("id,bank_code,bank_name_ar,bank_name_en,gl_account_id,wallet_account_id,is_active").eq("branch_id", ctx.branchId)),
    ]);
    const ids = new Set<string>();
    for (const r of cashRows) if (r.gl_account_id && r.is_active) ids.add(r.gl_account_id);
    for (const r of bankRows) if (r.gl_account_id && r.is_active && !r.wallet_account_id) ids.add(r.gl_account_id);
    return { cashRows, bankRows, ids };
  };
  const glBalancesAsOf = async (ids: Set<string>) => {
    const map = new Map<string, number>();
    if (!ids.size) return map;
    const journals = await all<any>(dbc.from("journals").select("id").eq("branch_id", ctx.branchId).eq("status", "posted").lte("journal_date", asOf));
    const jids = journals.map((j: any) => j.id);
    if (!jids.length) return map;
    const lines = await allInChunks<any>((chunk) => dbc.from("journal_lines").select("account_id,debit,credit").in("journal_id", chunk).in("account_id", [...ids]), jids);
    for (const l of lines) map.set(l.account_id, (map.get(l.account_id) || 0) + Number(l.debit || 0) - Number(l.credit || 0));
    return map;
  };

  if (key === "products") {
    const rows = await all<any>(dbc.from("products").select("sku,name_ar,name_en,product_kind,base_unit,is_active").eq("organization_id", ctx.organizationId).order("sku"));
    return {
      title: arText ? "الأصناف" : "Items",
      columns: [
        { key: "sku", label: arText ? "الكود" : "SKU" },
        { key: "name", label: arText ? "اسم الصنف" : "Item name" },
        { key: "kind", label: arText ? "النوع" : "Type" },
        { key: "unit", label: arText ? "الوحدة" : "Unit" },
      ],
      rows: rows.map((row) => ({ sku: row.sku, name: label(ctx, row), kind: productKindLabel(row.product_kind, ctx), unit: row.base_unit })),
      showTotals: false,
    };
  }

  if (key === "warehouses") {
    const rows = await all<any>(dbc.from("warehouses").select("code,name_ar,name_en,warehouse_type,is_active").eq("branch_id", ctx.branchId).order("code"));
    return {
      title: arText ? "المخازن" : "Warehouses",
      columns: [
        { key: "code", label: arText ? "الكود" : "Code" },
        { key: "name", label: arText ? "اسم المخزن" : "Warehouse" },
        { key: "kind", label: arText ? "النوع" : "Type" },
        { key: "active", label: arText ? "الحالة" : "Status" },
      ],
      rows: rows.map((row) => ({ code: row.code, name: label(ctx, row), kind: warehouseKindLabel(row.warehouse_type, ctx), active: row.is_active ? (arText ? "فعال" : "Active") : (arText ? "موقوف" : "Inactive") })),
      showTotals: false,
    };
  }

  if (key === "parties") {
    const rows = await all<any>(dbc.from("parties").select("party_code,name_ar,name_en,party_kind,is_active").eq("organization_id", ctx.organizationId).order("party_code"));
    return {
      title: arText ? "العملاء والموردون" : "Customers & Suppliers",
      columns: [
        { key: "code", label: arText ? "الكود" : "Code" },
        { key: "name", label: arText ? "الاسم" : "Name" },
        { key: "kind", label: arText ? "النوع" : "Type" },
        { key: "active", label: arText ? "الحالة" : "Status" },
      ],
      rows: rows.map((row) => ({ code: row.party_code, name: label(ctx, row), kind: partyKindLabel(row.party_kind, ctx), active: row.is_active ? (arText ? "فعال" : "Active") : (arText ? "موقوف" : "Inactive") })),
      showTotals: false,
    };
  }

  if (key === "documents") {
    const rows = await all<any>(applyPeriod(dbc.from("documents").select("id,document_number,document_type,document_date,status,party_id,currency_code").eq("branch_id", ctx.branchId)).order("document_date", { ascending: false }));
    const partyIds = [...new Set(rows.map((row) => row.party_id).filter(Boolean))];
    const parties = partyIds.length ? await all<any>(dbc.from("parties").select("id,name_ar,name_en").in("id", partyIds)) : [];
    const partyMap = new Map(parties.map((party: any) => [party.id, label(ctx, party)]));
    return {
      title: arText ? "المستندات" : "Documents",
      columns: [
        { key: "number", label: arText ? "رقم المستند" : "Document No." },
        { key: "type", label: arText ? "النوع" : "Type" },
        { key: "date", label: arText ? "التاريخ" : "Date", format: "date" },
        { key: "party", label: arText ? "الطرف" : "Party" },
        { key: "status", label: arText ? "الحالة" : "Status" },
      ],
      rows: rows.map((row) => ({
        number: row.document_number,
        type: invoiceName(row.document_type, ctx),
        date: row.document_date,
        party: row.party_id ? partyMap.get(row.party_id) || "—" : "—",
        status: docStatusLabel(row.status, arText, true),
      })),
      showTotals: false,
    };
  }

  if (key === "salesInvoices" || key === "purchaseInvoices") {
    const type = key === "salesInvoices" ? "sales_invoice" : "purchase_invoice";
    const docs = await all<any>(applyPeriod(dbc.from("documents").select("id,document_number,document_date,party_id,currency_code,header_discount_amount").eq("branch_id", ctx.branchId).eq("document_type", type).eq("status", "posted")).order("document_date", { ascending: false }));
    const ids = docs.map((row) => row.id);
    const lines = ids.length ? await allInChunks<any>((chunk) => dbc.from("document_lines").select("document_id,line_total").in("document_id", chunk), ids) : [];
    const totals = new Map<string, number>();
    for (const line of lines) totals.set(line.document_id, (totals.get(line.document_id) || 0) + Number(line.line_total || 0));
    const partyIds = [...new Set(docs.map((row) => row.party_id).filter(Boolean))];
    const parties = partyIds.length ? await all<any>(dbc.from("parties").select("id,name_ar,name_en").in("id", partyIds)) : [];
    const partyMap = new Map(parties.map((party: any) => [party.id, label(ctx, party)]));
    const retTable = type === "sales_invoice" ? "sales_returns" : "purchase_returns";
    const retCol = type === "sales_invoice" ? "sales_invoice_document_id" : "purchase_invoice_document_id";
    const retRows = ids.length ? await allInChunks<any>((chunk) => dbc.from(retTable).select(`${retCol},total_amount,status`).in(retCol, chunk).eq("status", "posted"), ids) : [];
    const returnedByDoc = new Map<string, number>();
    for (const r of retRows) returnedByDoc.set(r[retCol], (returnedByDoc.get(r[retCol]) || 0) + Number(r.total_amount || 0));
    const currencies = [...new Set(docs.map((row) => row.currency_code))];
    return {
      title: arText ? (type === "sales_invoice" ? "الفواتير المرحلة - مبيعات" : "الفواتير المرحلة - مشتريات") : (type === "sales_invoice" ? "Posted sales invoices" : "Posted purchase invoices"),
      columns: [
        { key: "number", label: arText ? "رقم الفاتورة" : "Invoice No." },
        { key: "date", label: arText ? "التاريخ" : "Date", format: "date" },
        { key: "party", label: arText ? "الطرف" : "Party" },
        { key: "currency", label: arText ? "العملة" : "Currency" },
        { key: "total", label: arText ? "الإجمالي" : "Total", format: "currency" },
      ],
      rows: docs.map((row) => ({
        number: row.document_number,
        date: row.document_date,
        party: row.party_id ? partyMap.get(row.party_id) || "—" : "—",
        currency: currencyLabel(row.currency_code, arText),
        total: Math.max(0, (totals.get(row.id) || 0) - Number(row.header_discount_amount || 0) - (returnedByDoc.get(row.id) || 0)),
      })),
      currency: currencies.length === 1 ? currencies[0] : undefined,
      showTotals: currencies.length <= 1,
    };
  }

  if (key === "cash" || key === "bank") {
    const table = key === "cash" ? "cash_boxes" : "bank_accounts";
    const codeKey = key === "cash" ? "account_code" : "bank_code";
    const nameAr = key === "cash" ? "name_ar" : "bank_name_ar";
    const nameEn = key === "cash" ? "name_en" : "bank_name_en";
    const query = dbc.from(table).select(`id,${codeKey},${nameAr},${nameEn},gl_account_id,is_active`).eq("branch_id", ctx.branchId).order(codeKey);
    if (key === "bank") query.is("wallet_account_id", null);
    const accounts = await all<any>(query);
    let balanceMap = new Map<string, number>();
    try { balanceMap = await glBalancesAsOf(new Set(accounts.map((a: any) => a.gl_account_id).filter(Boolean))); } catch { /* balances stay empty; the list still opens */ }
    return {
      title: arText ? (key === "cash" ? "أرصدة الخزائن" : "أرصدة البنوك") : (key === "cash" ? "Cash balances" : "Bank balances"),
      columns: [
        { key: "code", label: arText ? "الكود" : "Code" },
        { key: "name", label: arText ? "الاسم" : "Name" },
        { key: "currency", label: arText ? "العملة" : "Currency" },
        { key: "balance", label: arText ? "الرصيد" : "Balance", format: "currency" },
      ],
      rows: accounts.map((row) => ({
        code: row[codeKey],
        name: arText ? row[nameAr] : row[nameEn] || row[nameAr],
        currency: ctx.baseCurrency,
        balance: balanceMap.get(row.gl_account_id) || 0,
      })),
      currency: ctx.baseCurrency,
      showTotals: true,
    };
  }

  if (key === "inventoryValue" || key === "inventoryItems") {
    const rows = await all<any>(dbc.from("inventory_valuation").select("product_id,sku,product_name_ar,product_name_en,warehouse_name_ar,warehouse_name_en,quantity_on_hand,inventory_value").eq("branch_id", ctx.branchId).gt("quantity_on_hand", 0));
    if (key === "inventoryValue") {
      return {
        title: arText ? "قيمة المخزون" : "Inventory value",
        columns: [
          { key: "sku", label: arText ? "الكود" : "SKU" },
          { key: "product", label: arText ? "الصنف" : "Item" },
          { key: "warehouse", label: arText ? "المخزن" : "Warehouse" },
          { key: "qty", label: arText ? "الكمية" : "Qty", format: "qty" },
          { key: "value", label: arText ? "القيمة" : "Value", format: "currency" },
        ],
        rows: rows.map((row) => ({
          sku: row.sku,
          product: arText ? row.product_name_ar : row.product_name_en || row.product_name_ar,
          warehouse: arText ? row.warehouse_name_ar : row.warehouse_name_en || row.warehouse_name_ar,
          qty: Number(row.quantity_on_hand || 0),
          value: Number(row.inventory_value || 0),
        })),
        currency: ctx.baseCurrency,
      };
    }
    const grouped = new Map<string, any>();
    for (const row of rows) {
      const current = grouped.get(row.product_id) || { sku: row.sku, product: arText ? row.product_name_ar : row.product_name_en || row.product_name_ar, qty: 0, value: 0 };
      current.qty += Number(row.quantity_on_hand || 0);
      current.value += Number(row.inventory_value || 0);
      grouped.set(row.product_id, current);
    }
    return {
      title: arText ? "أصناف لها رصيد" : "Items with stock",
      columns: [
        { key: "sku", label: arText ? "الكود" : "SKU" },
        { key: "product", label: arText ? "الصنف" : "Item" },
        { key: "qty", label: arText ? "الكمية" : "Qty", format: "qty" },
        { key: "value", label: arText ? "القيمة" : "Value", format: "currency" },
      ],
      rows: [...grouped.values()].sort((a, b) => b.value - a.value),
      currency: ctx.baseCurrency,
    };
  }

  if (key === "revenue" || key === "net" || key === "cashIn" || key === "cashOut") {
    const journals = await all<any>(dbc.from("journals").select("id,journal_date").eq("branch_id", ctx.branchId).eq("status", "posted"));
    const ids = journals.filter((row) => inPeriod(row.journal_date)).map((row) => row.id);
    const [lines, accounts] = ids.length
      ? await Promise.all([
          allInChunks<any>((chunk) => dbc.from("journal_lines").select("journal_id,account_id,debit,credit").in("journal_id", chunk), ids),
          all<any>(dbc.from("chart_of_accounts").select("id,account_code,name_ar,name_en,account_type").eq("organization_id", ctx.organizationId)),
        ])
      : [[], []];
    const accountMap = new Map(accounts.map((account: any) => [account.id, account]));
    const { ids: treasuryIds } = await treasuryGlIds();
    const totals = new Map<string, { code: string; nameAr: string; nameEn: string; value: number }>();
    let revenue = 0, costs = 0, expenses = 0;
    for (const line of lines) {
      const account: any = accountMap.get(line.account_id);
      if (!account) continue;
      const debit = Number(line.debit || 0), credit = Number(line.credit || 0);
      if (account.account_type === "revenue") {
        const value = credit - debit;
        revenue += value;
        const current = totals.get(account.id) || { code: account.account_code, nameAr: account.name_ar, nameEn: account.name_en, value: 0 };
        current.value += value;
        totals.set(account.id, current);
      } else if (account.account_type === "cost_of_sales") costs += debit - credit;
      else if (account.account_type === "expense") expenses += debit - credit;
      if (key === "cashIn" || key === "cashOut") {
        if (treasuryIds.has(account.id)) {
          const value = key === "cashIn" ? debit : credit;
          if (value === 0) continue;
          const current = totals.get(account.id) || { code: account.account_code, nameAr: account.name_ar, nameEn: account.name_en, value: 0 };
          current.value += value;
          totals.set(account.id, current);
        }
      }
    }
    if (key === "net") {
      const net = revenue - costs - expenses;
      return {
        title: arText ? "صافي الربح" : "Net profit",
        columns: [
          { key: "item", label: arText ? "البند" : "Item" },
          { key: "value", label: arText ? "القيمة" : "Value", format: "currency" },
        ],
        rows: [
          { item: arText ? "الإيرادات" : "Revenue", value: revenue },
          { item: arText ? "تكلفة المبيعات" : "Cost of sales", value: -costs },
          { item: arText ? "المصروفات" : "Expenses", value: -expenses },
          { item: arText ? "صافي الربح" : "Net profit", value: net },
        ],
        currency: ctx.baseCurrency,
      };
    }
    const titles: Record<string, string> = {
      revenue: arText ? "الإيرادات" : "Revenue",
      cashIn: arText ? "التدفقات الداخلة" : "Cash inflow",
      cashOut: arText ? "التدفقات الخارجة" : "Cash outflow",
    };
    return {
      title: titles[key],
      columns: [
        { key: "code", label: arText ? "كود الحساب" : "Account code" },
        { key: "account", label: arText ? "الحساب" : "Account" },
        { key: "value", label: arText ? "القيمة" : "Value", format: "currency" },
      ],
      rows: [...totals.values()].map((row) => ({ code: row.code, account: arText ? row.nameAr : row.nameEn || row.nameAr, value: row.value })).sort((a, b) => b.value - a.value),
      currency: ctx.baseCurrency,
    };
  }

  if (key === "receivables" || key === "payables" || key === "overdue" || key === "dueSoon" || key === "overdueSales" || key === "overduePurchases") {
    const type = key === "payables" || key === "overduePurchases" ? "purchase_invoice" : "sales_invoice";
    const docs = await all<any>(dbc.from("documents").select("id,document_number,document_date,due_date,party_id,currency_code,exchange_rate,header_discount_amount").eq("branch_id", ctx.branchId).eq("status", "posted").eq("document_type", type).lte("document_date", asOf).order("document_date", { ascending: false }));
    const ids = docs.map((row) => row.id);
    const partyIds = [...new Set(docs.map((row) => row.party_id).filter(Boolean))];
    let lines: any[] = [], allocations: any[] = [], cashDocs: any[] = [], returns: any[] = [], parties: any[] = [];
    if (ids.length) {
      // Independent loads run together (lines, allocations, cash docs,
      // returns, party names): one round instead of four sequential ones.
      [lines, allocations, cashDocs, returns, parties] = await Promise.all([
        allInChunks<any>((chunk) => dbc.from("document_lines").select("document_id,line_total").in("document_id", chunk), ids),
        allInChunks<any>((chunk) => dbc.from("cash_document_allocations").select("cash_document_id,invoice_document_id,allocated_amount").in("invoice_document_id", chunk), ids),
        all<any>(dbc.from("cash_documents").select("id,status").eq("branch_id", ctx.branchId)),
        type === "sales_invoice"
          ? allInChunks<any>((chunk) => dbc.from("sales_returns").select("id,sales_invoice_document_id,total_amount").in("sales_invoice_document_id", chunk), ids)
          : allInChunks<any>((chunk) => dbc.from("purchase_returns").select("id,purchase_invoice_document_id,total_amount").in("purchase_invoice_document_id", chunk), ids),
        partyIds.length ? allInChunks<any>((chunk) => dbc.from("parties").select("id,name_ar,name_en").in("id", chunk), partyIds) : Promise.resolve([]),
      ]);
    }
    const returnIds = returns.map((row) => row.id);
    // Chunked like every other unbounded id list: the previous single
    // `.or()` over all return ids had the same request-URI-length hazard
    // that failed the dashboard journal-lines query with HTTP 500.
    const returnAllocations = returnIds.length
      ? await allInChunks<any>((chunk) => dbc.from("cash_document_return_allocations").select("cash_document_id,sales_return_id,purchase_return_id,allocated_amount").in(type === "sales_invoice" ? "sales_return_id" : "purchase_return_id", chunk), returnIds)
      : [];
    const postedCash = new Set(cashDocs.filter((row) => row.status === "posted").map((row) => row.id));
    const totals = new Map<string, number>();
    for (const line of lines) totals.set(line.document_id, (totals.get(line.document_id) || 0) + Number(line.line_total || 0));
    const paid = new Map<string, number>();
    for (const row of allocations) if (postedCash.has(row.cash_document_id)) paid.set(row.invoice_document_id, (paid.get(row.invoice_document_id) || 0) + Number(row.allocated_amount || 0));
    const returned = new Map<string, number>();
    for (const row of returns) { const id = row.sales_invoice_document_id || row.purchase_invoice_document_id; returned.set(id, (returned.get(id) || 0) + Number(row.total_amount || 0)); }
    const refunded = new Map<string, number>();
    const returnInvoiceMap = new Map(returns.map((row) => [row.id, row.sales_invoice_document_id || row.purchase_invoice_document_id]));
    for (const row of returnAllocations) if (postedCash.has(row.cash_document_id)) {
      const invoiceId = returnInvoiceMap.get(row.sales_return_id || row.purchase_return_id);
      if (invoiceId) refunded.set(invoiceId, (refunded.get(invoiceId) || 0) + Number(row.allocated_amount || 0));
    }
    const partyMap = new Map(parties.map((party: any) => [party.id, label(ctx, party)]));
    const today = asOf;
    const soon = new Date(new Date(asOf + "T00:00:00").getTime() + 7 * 86400000).toISOString().slice(0, 10);
    const rows = docs.map((doc) => {
      const remaining = Math.max(0, (totals.get(doc.id) || 0) - Number(doc.header_discount_amount || 0) - (paid.get(doc.id) || 0) - (returned.get(doc.id) || 0) + (refunded.get(doc.id) || 0));
      return {
        number: doc.document_number,
        date: doc.document_date,
        party: doc.party_id ? partyMap.get(doc.party_id) || "—" : "—",
        due: doc.due_date || doc.document_date,
        currency: currencyLabel(doc.currency_code, arText),
        remaining,
        base: remaining * Number(doc.exchange_rate || 1),
      };
    });
    const filtered = rows.filter((row) => {
      if (row.remaining <= 0.005) return false;
      if (key === "overdue" || key === "overdueSales" || key === "overduePurchases") return row.due < today;
      if (key === "dueSoon") return row.due >= today && row.due <= soon;
      return true;
    });
    const titles: Record<string, string> = {
      receivables: arText ? "مستحق من العملاء" : "Customer receivables",
      payables: arText ? "مستحق للموردين" : "Supplier payables",
      overdue: arText ? "متأخر السداد" : "Overdue",
      overdueSales: arText ? "متأخر السداد - مبيعات" : "Overdue sales",
      overduePurchases: arText ? "متأخر السداد - مشتريات" : "Overdue purchases",
      dueSoon: arText ? "مستحق خلال 7 أيام" : "Due within 7 days",
    };
    return {
      title: titles[key],
      columns: [
        { key: "number", label: arText ? "رقم الفاتورة" : "Invoice No." },
        { key: "date", label: arText ? "التاريخ" : "Date", format: "date" },
        { key: "party", label: arText ? "الطرف" : "Party" },
        { key: "due", label: arText ? "الاستحقاق" : "Due", format: "date" },
        { key: "currency", label: arText ? "العملة" : "Currency" },
        { key: "remaining", label: arText ? "المتبقي" : "Remaining", format: "currency", sum: false },
        { key: "base", label: arText ? "بالعملة الأساسية" : "Base value", format: "currency" },
      ],
      rows: filtered,
      currency: ctx.baseCurrency,
    };
  }


  if (key === "salesReturns" || key === "purchaseReturns") {
    const isSales = key === "salesReturns";
    const table = isSales ? "sales_returns" : "purchase_returns";
    const rows = await all<any>(applyPeriod(dbc.from(table).select("id,return_number,return_date,party_id,currency_code,total_amount,exchange_rate,status").eq("branch_id", ctx.branchId).eq("status", "posted"), "return_date").order("return_date", { ascending: false }));
    const partyIds = [...new Set(rows.map((row) => row.party_id).filter(Boolean))];
    const parties = partyIds.length ? await all<any>(dbc.from("parties").select("id,name_ar,name_en").in("id", partyIds)) : [];
    const partyMap = new Map(parties.map((party: any) => [party.id, label(ctx, party)]));
    return {
      title: arText ? (isSales ? "مرتجعات المبيعات المرحلة" : "مرتجعات المشتريات المرحلة") : (isSales ? "Posted sales returns" : "Posted purchase returns"),
      columns: [
        { key: "number", label: arText ? "رقم المرتجع" : "Return No." },
        { key: "date", label: arText ? "التاريخ" : "Date", format: "date" },
        { key: "party", label: arText ? "الطرف" : "Party" },
        { key: "currency", label: arText ? "العملة" : "Currency" },
        { key: "total", label: arText ? "الإجمالي" : "Total", format: "currency", sum: false },
        { key: "base", label: arText ? "بالعملة الأساسية" : "Base value", format: "currency" },
      ],
      rows: rows.map((row) => ({
        number: row.return_number,
        date: row.return_date,
        party: row.party_id ? partyMap.get(row.party_id) || "—" : "—",
        currency: currencyLabel(row.currency_code, arText),
        total: Number(row.total_amount || 0),
        base: Number(row.total_amount || 0) * Number(row.exchange_rate || 1),
      })),
      currency: ctx.baseCurrency,
    };
  }

  if (key === "expenses") {
    const journals = await all<any>(dbc.from("journals").select("id,journal_date").eq("branch_id", ctx.branchId).eq("status", "posted"));
    const ids = journals.filter((row) => inPeriod(row.journal_date)).map((row) => row.id);
    const [lines, accounts] = ids.length
      ? await Promise.all([
          allInChunks<any>((chunk) => dbc.from("journal_lines").select("journal_id,account_id,debit,credit").in("journal_id", chunk), ids),
          all<any>(dbc.from("chart_of_accounts").select("id,account_code,name_ar,name_en,account_type").eq("organization_id", ctx.organizationId).eq("account_type", "expense")),
        ])
      : [[], []];
    const accountMap = new Map(accounts.map((account: any) => [account.id, account]));
    const totals = new Map<string, { code: string; nameAr: string; nameEn: string; value: number }>();
    for (const line of lines) {
      const account: any = accountMap.get(line.account_id);
      if (!account) continue;
      const current = totals.get(account.id) || { code: account.account_code, nameAr: account.name_ar, nameEn: account.name_en, value: 0 };
      current.value += Number(line.debit || 0) - Number(line.credit || 0);
      totals.set(account.id, current);
    }
    return {
      title: arText ? "المصروفات" : "Expenses",
      columns: [
        { key: "code", label: arText ? "كود الحساب" : "Account code" },
        { key: "account", label: arText ? "الحساب" : "Account" },
        { key: "value", label: arText ? "القيمة" : "Value", format: "currency" },
      ],
      rows: [...totals.values()].map((row) => ({ code: row.code, account: arText ? row.nameAr : row.nameEn || row.nameAr, value: row.value })).sort((a, b) => b.value - a.value),
      currency: ctx.baseCurrency,
    };
  }

  if (key === "lowStock") {
    const [products, valuation] = await Promise.all([
      all<any>(dbc.from("products").select("id,sku,name_ar,name_en,reorder_level").eq("organization_id", ctx.organizationId).eq("is_active", true).gt("reorder_level", 0)),
      all<any>(dbc.from("inventory_valuation").select("product_id,quantity_on_hand,inventory_value").eq("branch_id", ctx.branchId)),
    ]);
    const stock = new Map<string, { qty: number; value: number }>();
    for (const row of valuation) {
      const current = stock.get(row.product_id) || { qty: 0, value: 0 };
      current.qty += Number(row.quantity_on_hand || 0);
      current.value += Number(row.inventory_value || 0);
      stock.set(row.product_id, current);
    }
    return {
      title: arText ? "أصناف عند حد إعادة الطلب أو تحته" : "Items at or below reorder level",
      columns: [
        { key: "sku", label: arText ? "الكود" : "SKU" },
        { key: "product", label: arText ? "الصنف" : "Item" },
        { key: "qty", label: arText ? "الرصيد الحالي" : "On hand", format: "qty" },
        { key: "reorder", label: arText ? "حد إعادة الطلب" : "Reorder level", format: "qty", sum: false },
        { key: "value", label: arText ? "القيمة" : "Value", format: "currency" },
      ],
      rows: products
        .map((row: any) => ({ sku: row.sku, product: label(ctx, row), qty: stock.get(row.id)?.qty || 0, reorder: Number(row.reorder_level || 0), value: stock.get(row.id)?.value || 0 }))
        .filter((row: any) => row.qty <= row.reorder)
        .sort((a: any, b: any) => a.qty - b.qty),
      currency: ctx.baseCurrency,
    };
  }

  if (key === "openOrders") {
    const openStatuses = ["draft", "released", "in_progress", "ready_to_receive"];
    const [orders, jobs, products] = await Promise.all([
      all<any>(dbc.from("production_orders").select("id,order_number,product_id,planned_quantity,status,created_at").eq("branch_id", ctx.branchId).in("status", openStatuses)),
      all<any>(dbc.from("subcontract_jobs").select("id,job_number,product_id,planned_quantity,status,created_at").eq("branch_id", ctx.branchId).in("status", openStatuses)),
      all<any>(dbc.from("products").select("id,sku,name_ar,name_en").eq("organization_id", ctx.organizationId)),
    ]);
    const productMap = new Map(products.map((p: any) => [p.id, p]));
    const statusLabel = (v: string) => docStatusLabel(v, arText, true);
    const rows = [
      ...orders.map((row: any) => { const p = productMap.get(row.product_id); return { source: arText ? "تصنيع داخلي" : "In-house", number: row.order_number, product: p ? label(ctx, p) : "—", qty: Number(row.planned_quantity || 0), status: statusLabel(row.status), date: row.created_at }; }),
      ...jobs.map((row: any) => { const p = productMap.get(row.product_id); return { source: arText ? "تعهيد" : "Subcontract", number: row.job_number, product: p ? label(ctx, p) : "—", qty: Number(row.planned_quantity || 0), status: statusLabel(row.status), date: row.created_at }; }),
    ].sort((a, b) => String(b.date).localeCompare(String(a.date)));
    return {
      title: arText ? "أوامر تصنيع مفتوحة" : "Open manufacturing orders",
      columns: [
        { key: "source", label: arText ? "المصدر" : "Source" },
        { key: "number", label: arText ? "رقم الأمر" : "Order No." },
        { key: "product", label: arText ? "المنتج" : "Product" },
        { key: "qty", label: arText ? "المخطط" : "Planned", format: "qty" },
        { key: "status", label: arText ? "الحالة" : "Status" },
        { key: "date", label: arText ? "الإنشاء" : "Created", format: "date" },
      ],
      rows,
      showTotals: false,
    };
  }

  if (key === "manufactured") {
    const [prodReceipts, orders] = await Promise.all([
      all<any>(applyPeriod(dbc.from("production_receipts").select("id,production_order_id,receipt_date,accepted_quantity,unit_cost"), "receipt_date").order("receipt_date", { ascending: false })),
      all<any>(dbc.from("production_orders").select("id,order_number").eq("branch_id", ctx.branchId)),
    ]);
    const orderMap = new Map(orders.map((o: any) => [o.id, o.order_number]));
    const rows = prodReceipts.filter((r: any) => orderMap.has(r.production_order_id)).map((r: any) => ({ source: arText ? "تصنيع داخلي" : "In-house", number: orderMap.get(r.production_order_id), date: r.receipt_date, qty: Number(r.accepted_quantity || 0), unit: Number(r.unit_cost || 0), total: Number(r.accepted_quantity || 0) * Number(r.unit_cost || 0) })).sort((a, b) => String(b.date).localeCompare(String(a.date)));
    return {
      title: arText ? "قيمة الإنتاج المستلم" : "Received production value",
      columns: [
        { key: "source", label: arText ? "المصدر" : "Source" },
        { key: "number", label: arText ? "رقم الأمر" : "Order No." },
        { key: "date", label: arText ? "التاريخ" : "Date", format: "date" },
        { key: "qty", label: arText ? "المقبول" : "Accepted", format: "qty" },
        { key: "unit", label: arText ? "تكلفة الوحدة" : "Unit cost", format: "currency", sum: false },
        { key: "total", label: arText ? "القيمة" : "Value", format: "currency" },
      ],
      rows,
      currency: ctx.baseCurrency,
    };
  }

  if (key.startsWith("currency:")) {
    const code = key.slice("currency:".length);
    const docs = await all<any>(applyPeriod(dbc.from("documents").select("id,document_number,document_date,document_type,party_id,currency_code,header_discount_amount").eq("branch_id", ctx.branchId).eq("status", "posted").in("document_type", invoiceTypes).eq("currency_code", code)).order("document_date", { ascending: false }));
    const ids = docs.map((row) => row.id);
    const lines = ids.length ? await allInChunks<any>((chunk) => dbc.from("document_lines").select("document_id,line_total").in("document_id", chunk), ids) : [];
    const totals = new Map<string, number>();
    for (const line of lines) totals.set(line.document_id, (totals.get(line.document_id) || 0) + Number(line.line_total || 0));
    const partyIds = [...new Set(docs.map((row) => row.party_id).filter(Boolean))];
    const parties = partyIds.length ? await all<any>(dbc.from("parties").select("id,name_ar,name_en").in("id", partyIds)) : [];
    const partyMap = new Map(parties.map((party: any) => [party.id, label(ctx, party)]));
    return {
      title: arText ? `فواتير بعملة ${currencyLabel(code, arText)}` : `Invoices in ${currencyLabel(code, arText)}`,
      columns: [
        { key: "number", label: arText ? "رقم الفاتورة" : "Invoice No." },
        { key: "type", label: arText ? "النوع" : "Type" },
        { key: "date", label: arText ? "التاريخ" : "Date", format: "date" },
        { key: "party", label: arText ? "الطرف" : "Party" },
        { key: "total", label: arText ? "الإجمالي" : "Total", format: "currency" },
      ],
      rows: docs.map((row) => ({
        number: row.document_number,
        type: invoiceName(row.document_type, ctx),
        date: row.document_date,
        party: row.party_id ? partyMap.get(row.party_id) || "—" : "—",
        total: Math.max(0, (totals.get(row.id) || 0) - Number(row.header_discount_amount || 0)),
      })),
      currency: code,
    };
  }


  const ledgerRows = async () => {
    const balances = await fetchPartyBalancesMap({ organizationId: ctx.organizationId, branchId: ctx.branchId }, false, supabase as any, asOf);
    const ids = [...balances.keys()];
    const parties = ids.length ? await all<any>(dbc.from("parties").select("id,party_code,name_ar,name_en,party_kind").in("id", ids)) : [];
    const pmap = new Map(parties.map((p: any) => [p.id, p]));
    return ids.map((id) => { const p = pmap.get(id); const b = balances.get(id) || 0; return { code: p?.party_code || "—", party: p ? label(ctx, p) : id, kind: p ? partyKindLabel(p.party_kind, ctx) : "—", balance: b, receivables: Math.max(0, b), payables: Math.max(0, -b) }; }).filter((r) => Math.abs(r.balance) > 0.005).sort((x, y) => Math.abs(y.balance) - Math.abs(x.balance));
  };

  if (key === "receivables" || key === "payables") {
    const rows = (await ledgerRows()).filter((r) => key === "receivables" ? r.balance > 0 : r.balance < 0).map((r) => ({ code: r.code, party: r.party, kind: r.kind, balance: key === "receivables" ? r.balance : -r.balance }));
    return {
      title: arText ? (key === "receivables" ? "مستحق من العملاء" : "مستحق للموردين") : (key === "receivables" ? "Customer receivables" : "Supplier payables"),
      columns: [
        { key: "code", label: arText ? "الكود" : "Code" },
        { key: "party", label: arText ? "الطرف" : "Party" },
        { key: "kind", label: arText ? "النوع" : "Type" },
        { key: "balance", label: arText ? "الرصيد" : "Balance", format: "currency" },
      ],
      rows, currency: ctx.baseCurrency,
    };
  }

  if (key === "working") {
    const rows = await ledgerRows();
    return {
      title: arText ? "صافي أرصدة العملاء والموردين" : "Net customer/supplier balances",
      columns: [
        { key: "code", label: arText ? "الكود" : "Code" },
        { key: "party", label: arText ? "الطرف" : "Party" },
        { key: "receivables", label: arText ? "مستحق له" : "Receivable", format: "currency" },
        { key: "payables", label: arText ? "مستحق عليه" : "Payable", format: "currency" },
        { key: "balance", label: arText ? "الصافي" : "Net", format: "currency" },
      ],
      rows, currency: ctx.baseCurrency,
    };
  }

  if (key === "cashBankCombined" || key === "cashBoxes") {
    const { cashRows, bankRows, ids } = await treasuryGlIds();
    const balances = await glBalancesAsOf(ids);
    const rows = [
      ...cashRows.filter((r: any) => r.is_active).map((r: any) => ({ kind: arText ? "خزينة" : "Cash box", code: r.account_code, name: arText ? r.name_ar : r.name_en || r.name_ar, balance: balances.get(r.gl_account_id) || 0 })),
      ...bankRows.filter((r: any) => r.is_active && !r.wallet_account_id).map((r: any) => ({ kind: arText ? "بنك" : "Bank", code: r.bank_code, name: arText ? r.bank_name_ar : r.bank_name_en || r.bank_name_ar, balance: balances.get(r.gl_account_id) || 0 })),
    ].sort((a, b) => String(a.code).localeCompare(String(b.code)));
    return {
      title: arText ? (key === "cashBoxes" ? "الخزائن والبنوك" : "النقدية والبنوك") : (key === "cashBoxes" ? "Cash boxes & banks" : "Cash and banks"),
      columns: [
        { key: "kind", label: arText ? "النوع" : "Type" },
        { key: "code", label: arText ? "الكود" : "Code" },
        { key: "name", label: arText ? "الاسم" : "Name" },
        { key: "balance", label: arText ? "الرصيد" : "Balance", format: "currency" },
      ],
      rows, currency: ctx.baseCurrency,
    };
  }

  if (key === "netCash") {
    const { ids: treasuryIds } = await treasuryGlIds();
    const journals = await all<any>(dbc.from("journals").select("id,journal_date").eq("branch_id", ctx.branchId).eq("status", "posted"));
    const jids = journals.filter((j: any) => inPeriod(j.journal_date)).map((j: any) => j.id);
    const [lines, accounts] = jids.length && treasuryIds.size ? await Promise.all([
      allInChunks<any>((chunk) => dbc.from("journal_lines").select("account_id,debit,credit").in("journal_id", chunk).in("account_id", [...treasuryIds]), jids),
      all<any>(dbc.from("chart_of_accounts").select("id,account_code,name_ar,name_en").eq("organization_id", ctx.organizationId)),
    ]) : [[], []];
    const amap = new Map(accounts.map((a: any) => [a.id, a]));
    const totals = new Map<string, any>();
    for (const l of lines) { const a = amap.get(l.account_id); const cur = totals.get(l.account_id) || { code: a?.account_code || "—", account: a ? label(ctx, a) : "—", inflow: 0, outflow: 0, net: 0 }; cur.inflow += Number(l.debit || 0); cur.outflow += Number(l.credit || 0); cur.net += Number(l.debit || 0) - Number(l.credit || 0); totals.set(l.account_id, cur); }
    return {
      title: arText ? "صافي حركة النقدية" : "Net cash movement",
      columns: [
        { key: "code", label: arText ? "كود الحساب" : "Account code" },
        { key: "account", label: arText ? "الحساب" : "Account" },
        { key: "inflow", label: arText ? "داخل" : "Inflow", format: "currency" },
        { key: "outflow", label: arText ? "خارج" : "Outflow", format: "currency" },
        { key: "net", label: arText ? "الصافي" : "Net", format: "currency" },
      ],
      rows: [...totals.values()].sort((a, b) => b.net - a.net), currency: ctx.baseCurrency,
    };
  }

  if (key === "grossMargin") {
    const journals = await all<any>(dbc.from("journals").select("id,journal_date").eq("branch_id", ctx.branchId).eq("status", "posted"));
    const jids = journals.filter((j: any) => inPeriod(j.journal_date)).map((j: any) => j.id);
    const [lines, accounts] = jids.length ? await Promise.all([
      allInChunks<any>((chunk) => dbc.from("journal_lines").select("account_id,debit,credit").in("journal_id", chunk), jids),
      all<any>(dbc.from("chart_of_accounts").select("id,account_type").eq("organization_id", ctx.organizationId)),
    ]) : [[], []];
    const amap = new Map(accounts.map((a: any) => [a.id, a.account_type]));
    let revenue = 0, costs = 0;
    for (const l of lines) { const t = amap.get(l.account_id); if (t === "revenue") revenue += Number(l.credit || 0) - Number(l.debit || 0); else if (t === "cost_of_sales") costs += Number(l.debit || 0) - Number(l.credit || 0); }
    return {
      title: arText ? "هامش مجمل الربح" : "Gross margin",
      columns: [{ key: "item", label: arText ? "البند" : "Item" }, { key: "value", label: arText ? "القيمة" : "Value", format: "currency" }],
      rows: [
        { item: arText ? "الإيرادات" : "Revenue", value: revenue },
        { item: arText ? "تكلفة المبيعات" : "Cost of sales", value: -costs },
        { item: arText ? "مجمل الربح" : "Gross profit", value: revenue - costs },
      ],
      currency: ctx.baseCurrency,
    };
  }

  if (key === "producedReceipts") {
    const [receipts, orders] = await Promise.all([
      all<any>(applyPeriod(dbc.from("production_receipts").select("id,production_order_id,receipt_date,accepted_quantity").eq("branch_id", ctx.branchId), "receipt_date").order("receipt_date", { ascending: false })),
      all<any>(dbc.from("production_orders").select("id,order_number").eq("branch_id", ctx.branchId)),
    ]);
    const omap = new Map(orders.map((o: any) => [o.id, o.order_number]));
    return {
      title: arText ? "إيصالات الإنتاج" : "Production receipts",
      columns: [
        { key: "number", label: arText ? "رقم الأمر" : "Order No." },
        { key: "date", label: arText ? "التاريخ" : "Date", format: "date" },
        { key: "qty", label: arText ? "المقبول" : "Accepted", format: "qty" },
      ],
      rows: receipts.filter((r: any) => omap.has(r.production_order_id)).map((r: any) => ({ number: omap.get(r.production_order_id), date: r.receipt_date, qty: Number(r.accepted_quantity || 0) })),
      showTotals: false,
    };
  }

  if (key === "stockMovements") {
    const rowsRaw = await all<any>(applyPeriod(dbc.from("stock_movements").select("movement_date,movement_type,quantity_in,quantity_out,warehouse_id,product_id").eq("branch_id", ctx.branchId), "movement_date").order("movement_date", { ascending: false }));
    const [whs, prods] = await Promise.all([
      all<any>(dbc.from("warehouses").select("id,code,name_ar,name_en").eq("branch_id", ctx.branchId)),
      all<any>(dbc.from("products").select("id,sku,name_ar,name_en").eq("organization_id", ctx.organizationId)),
    ]);
    const wmap = new Map(whs.map((w: any) => [w.id, w.code ? w.code + " · " + label(ctx, w) : label(ctx, w)]));
    const pmap = new Map(prods.map((p: any) => [p.id, p.sku + " · " + label(ctx, p)]));
    return {
      title: arText ? "حركات المخزون" : "Stock movements",
      columns: [
        { key: "date", label: arText ? "التاريخ" : "Date", format: "date" },
        { key: "type", label: arText ? "النوع" : "Type" },
        { key: "product", label: arText ? "الصنف" : "Item" },
        { key: "warehouse", label: arText ? "المخزن" : "Warehouse" },
        { key: "qtyIn", label: arText ? "وارد" : "In", format: "qty" },
        { key: "qtyOut", label: arText ? "منصرف" : "Out", format: "qty" },
      ],
      rows: rowsRaw.map((r: any) => ({ date: r.movement_date, type: movementTypeLabel(r.movement_type, arText), product: pmap.get(r.product_id) || "—", warehouse: wmap.get(r.warehouse_id) || "—", qtyIn: Number(r.quantity_in || 0), qtyOut: Number(r.quantity_out || 0) })),
    };
  }

  if (key === "periodMoves") {
    const docs = await all<any>(applyPeriod(dbc.from("documents").select("id,document_number,document_type,document_date,party_id,currency_code,header_discount_amount").eq("branch_id", ctx.branchId).eq("status", "posted").in("document_type", invoiceTypes)).order("document_date", { ascending: false }));
    const ids = docs.map((d: any) => d.id);
    const lines = ids.length ? await allInChunks<any>((chunk) => dbc.from("document_lines").select("document_id,line_total").in("document_id", chunk), ids) : [];
    const totals = new Map<string, number>();
    for (const l of lines) totals.set(l.document_id, (totals.get(l.document_id) || 0) + Number(l.line_total || 0));
    const [sr, pr] = await Promise.all([
      all<any>(applyPeriod(dbc.from("sales_returns").select("return_number,return_date,party_id,currency_code,total_amount").eq("branch_id", ctx.branchId).eq("status", "posted"), "return_date")),
      all<any>(applyPeriod(dbc.from("purchase_returns").select("return_number,return_date,party_id,currency_code,total_amount").eq("branch_id", ctx.branchId).eq("status", "posted"), "return_date")),
    ]);
    const partyIds = [...new Set([...docs.map((d: any) => d.party_id), ...sr.map((r: any) => r.party_id), ...pr.map((r: any) => r.party_id)].filter(Boolean))];
    const parties = partyIds.length ? await all<any>(dbc.from("parties").select("id,name_ar,name_en").in("id", partyIds)) : [];
    const pmap = new Map(parties.map((p: any) => [p.id, label(ctx, p)]));
    const typeLabel = (t: string) => t === "sales_invoice" ? (arText ? "فاتورة بيع" : "Sales invoice") : t === "purchase_invoice" ? (arText ? "فاتورة شراء" : "Purchase invoice") : t === "sales_return" ? (arText ? "مرتجع بيع" : "Sales return") : (arText ? "مرتجع شراء" : "Purchase return");
    const rows = [
      ...docs.map((d: any) => ({ type: typeLabel(d.document_type), number: d.document_number, date: d.document_date, party: d.party_id ? pmap.get(d.party_id) || "—" : "—", currency: currencyLabel(d.currency_code, arText), total: Math.max(0, (totals.get(d.id) || 0) - Number(d.header_discount_amount || 0)) })),
      ...sr.map((r: any) => ({ type: typeLabel("sales_return"), number: r.return_number, date: r.return_date, party: r.party_id ? pmap.get(r.party_id) || "—" : "—", currency: currencyLabel(r.currency_code, arText), total: Number(r.total_amount || 0) })),
      ...pr.map((r: any) => ({ type: typeLabel("purchase_return"), number: r.return_number, date: r.return_date, party: r.party_id ? pmap.get(r.party_id) || "—" : "—", currency: currencyLabel(r.currency_code, arText), total: Number(r.total_amount || 0) })),
    ].sort((a, b) => String(b.date).localeCompare(String(a.date)));
    return {
      title: arText ? "حركات الفترة" : "Period movements",
      columns: [
        { key: "type", label: arText ? "النوع" : "Type" },
        { key: "number", label: arText ? "الرقم" : "No." },
        { key: "date", label: arText ? "التاريخ" : "Date", format: "date" },
        { key: "party", label: arText ? "الطرف" : "Party" },
        { key: "currency", label: arText ? "العملة" : "Currency" },
        { key: "total", label: arText ? "الإجمالي" : "Total", format: "currency", sum: false },
      ],
      rows, showTotals: false,
    };
  }

  if (key === "customersOnly" || key === "suppliersOnly") {
    const kinds = key === "customersOnly" ? ["customer", "both"] : ["supplier", "both"];
    const rows = await all<any>(dbc.from("parties").select("party_code,name_ar,name_en,party_kind,is_active").eq("organization_id", ctx.organizationId).in("party_kind", kinds).order("party_code"));
    return {
      title: arText ? (key === "customersOnly" ? "العملاء" : "الموردون") : (key === "customersOnly" ? "Customers" : "Suppliers"),
      columns: [
        { key: "code", label: arText ? "الكود" : "Code" },
        { key: "name", label: arText ? "الاسم" : "Name" },
        { key: "kind", label: arText ? "النوع" : "Type" },
        { key: "active", label: arText ? "الحالة" : "Status" },
      ],
      rows: rows.map((r: any) => ({ code: r.party_code, name: label(ctx, r), kind: partyKindLabel(r.party_kind, ctx), active: r.is_active ? (arText ? "فعال" : "Active") : (arText ? "موقوف" : "Inactive") })),
      showTotals: false,
    };
  }

  throw new Error(arText ? "لا توجد تفاصيل متاحة لهذا المؤشر." : "No details are available for this metric.");
}
