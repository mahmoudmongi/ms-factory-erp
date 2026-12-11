import { fetchAllRows } from "../../lib/erp";
import type { Language } from "../../i18n";
import { supabase } from "../../lib/supabase";
import { currencyLabel } from "../../lib/format";
import { docStatusLabel } from "../../lib/labels";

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
    const lines = ids.length ? await all<any>(dbc.from("document_lines").select("document_id,line_total").in("document_id", ids)) : [];
    const totals = new Map<string, number>();
    for (const line of lines) totals.set(line.document_id, (totals.get(line.document_id) || 0) + Number(line.line_total || 0));
    const partyIds = [...new Set(docs.map((row) => row.party_id).filter(Boolean))];
    const parties = partyIds.length ? await all<any>(dbc.from("parties").select("id,name_ar,name_en").in("id", partyIds)) : [];
    const partyMap = new Map(parties.map((party: any) => [party.id, label(ctx, party)]));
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
        total: Math.max(0, (totals.get(row.id) || 0) - Number(row.header_discount_amount || 0)),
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
    try {
      const balances = await dbc.rpc("get_treasury_balances", { p_branch_id: ctx.branchId });
      if (!balances.error) balanceMap = new Map((balances.data || []).map((row: any) => [row.account_id, Number(row.balance_base || 0)]));
    } catch { /* balances stay empty; the list still opens */ }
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
          all<any>(dbc.from("journal_lines").select("journal_id,account_id,debit,credit").in("journal_id", ids)),
          all<any>(dbc.from("chart_of_accounts").select("id,account_code,name_ar,name_en,account_type").eq("organization_id", ctx.organizationId)),
        ])
      : [[], []];
    const accountMap = new Map(accounts.map((account: any) => [account.id, account]));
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
        if (account.account_code.startsWith("10") || account.account_code.startsWith("11")) {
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
    let lines: any[] = [], allocations: any[] = [], cashDocs: any[] = [], returns: any[] = [], returnAllocations: any[] = [];
    if (ids.length) {
      [lines, allocations, cashDocs] = await Promise.all([
        all<any>(dbc.from("document_lines").select("document_id,line_total").in("document_id", ids)),
        all<any>(dbc.from("cash_document_allocations").select("cash_document_id,invoice_document_id,allocated_amount").in("invoice_document_id", ids)),
        all<any>(dbc.from("cash_documents").select("id,status").eq("branch_id", ctx.branchId)),
      ]);
      if (type === "sales_invoice") {
        returns = await all<any>(dbc.from("sales_returns").select("id,sales_invoice_document_id,total_amount").in("sales_invoice_document_id", ids));
      } else {
        returns = await all<any>(dbc.from("purchase_returns").select("id,purchase_invoice_document_id,total_amount").in("purchase_invoice_document_id", ids));
      }
      const returnIds = returns.map((row) => row.id);
      if (returnIds.length) {
        returnAllocations = await all<any>(dbc.from("cash_document_return_allocations").select("cash_document_id,sales_return_id,purchase_return_id,allocated_amount").or(`sales_return_id.in.(${returnIds.join(",")}),purchase_return_id.in.(${returnIds.join(",")})`));
      }
    }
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
    const partyIds = [...new Set(docs.map((row) => row.party_id).filter(Boolean))];
    const parties = partyIds.length ? await all<any>(dbc.from("parties").select("id,name_ar,name_en").in("id", partyIds)) : [];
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
          all<any>(dbc.from("journal_lines").select("journal_id,account_id,debit,credit").in("journal_id", ids)),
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
    const [prodReceipts, subReceipts, orders, jobs] = await Promise.all([
      all<any>(applyPeriod(dbc.from("production_receipts").select("id,production_order_id,receipt_date,accepted_quantity,unit_cost"), "receipt_date").order("receipt_date", { ascending: false })),
      all<any>(applyPeriod(dbc.from("subcontract_job_receipts").select("id,subcontract_job_id,receipt_date,accepted_quantity,unit_cost"), "receipt_date").order("receipt_date", { ascending: false })),
      all<any>(dbc.from("production_orders").select("id,order_number").eq("branch_id", ctx.branchId)),
      all<any>(dbc.from("subcontract_jobs").select("id,job_number").eq("branch_id", ctx.branchId)),
    ]);
    const orderMap = new Map(orders.map((o: any) => [o.id, o.order_number]));
    const jobMap = new Map(jobs.map((j: any) => [j.id, j.job_number]));
    const rows = [
      ...prodReceipts.filter((r: any) => orderMap.has(r.production_order_id)).map((r: any) => ({ source: arText ? "تصنيع داخلي" : "In-house", number: orderMap.get(r.production_order_id), date: r.receipt_date, qty: Number(r.accepted_quantity || 0), unit: Number(r.unit_cost || 0), total: Number(r.accepted_quantity || 0) * Number(r.unit_cost || 0) })),
      ...subReceipts.filter((r: any) => jobMap.has(r.subcontract_job_id)).map((r: any) => ({ source: arText ? "تعهيد" : "Subcontract", number: jobMap.get(r.subcontract_job_id), date: r.receipt_date, qty: Number(r.accepted_quantity || 0), unit: Number(r.unit_cost || 0), total: Number(r.accepted_quantity || 0) * Number(r.unit_cost || 0) })),
    ].sort((a, b) => String(b.date).localeCompare(String(a.date)));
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
    const lines = ids.length ? await all<any>(dbc.from("document_lines").select("document_id,line_total").in("document_id", ids)) : [];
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

  throw new Error(arText ? "لا توجد تفاصيل متاحة لهذا المؤشر." : "No details are available for this metric.");
}
