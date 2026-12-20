import type { Language } from "../../i18n";
import { supabase } from "../../lib/supabase";
import { currencyLabel } from "../../lib/format";
import { docStatusLabel, movementTypeLabel } from "../../lib/labels";

export type DrillFormat = "text" | "number" | "currency" | "qty" | "date";
export type DrillColumn = { key: string; label: string; format?: DrillFormat; sum?: boolean };
export type Drilldown = {
  title: string; columns: DrillColumn[]; rows: Record<string, unknown>[];
  totals: Record<string, number>; currency?: string; showTotals?: boolean; note?: string;
};
export type DrillContext = {
  organizationId: string; branchId: string; language: Language; baseCurrency: string;
  from?: string; to?: string;
};

type ColumnSpec = [string, string, string, DrillFormat?, boolean?];
type Spec = { title: [string,string]; columns: ColumnSpec[]; totals?: boolean };
const c = {
  code: ["code","الكود","Code"] as ColumnSpec,
  name: ["name","الاسم","Name"] as ColumnSpec,
  kind: ["kind","النوع","Type"] as ColumnSpec,
  active: ["active","الحالة","Status"] as ColumnSpec,
  sku: ["sku","الكود","SKU"] as ColumnSpec,
  product: ["product","الصنف","Item"] as ColumnSpec,
  number: ["number","الرقم","No."] as ColumnSpec,
  date: ["date","التاريخ","Date","date"] as ColumnSpec,
  party: ["party","الطرف","Party"] as ColumnSpec,
  currency: ["currency","العملة","Currency"] as ColumnSpec,
  type: ["type","النوع","Type"] as ColumnSpec,
  total: ["total","الإجمالي","Total","currency",false] as ColumnSpec,
  base: ["base","بالعملة الأساسية","Base value","currency"] as ColumnSpec,
  value: ["value","القيمة","Value","currency"] as ColumnSpec,
  qty: ["qty","الكمية","Qty","qty"] as ColumnSpec,
  balance: ["balance","الرصيد","Balance","currency"] as ColumnSpec,
  account: ["account","الحساب","Account"] as ColumnSpec,
  status: ["status","الحالة","Status"] as ColumnSpec,
};
const invoiceColumns: ColumnSpec[] = [c.number,c.date,c.party,c.currency,["total","الإجمالي","Total","currency"]];
const balanceColumns: ColumnSpec[] = [c.code,c.name,c.currency,c.balance];
const accountColumns: ColumnSpec[] = [c.code,c.account,c.value];
const specs: Record<string,Spec> = {
  products: {title:["الأصناف","Items"],columns:[c.sku,c.name,c.kind,["unit","الوحدة","Unit"]],totals:false},
  warehouses: {title:["المخازن","Warehouses"],columns:[c.code,c.name,c.kind,c.active],totals:false},
  parties: {title:["العملاء والموردون","Customers & Suppliers"],columns:[c.code,c.name,c.kind,c.active],totals:false},
  customersOnly: {title:["العملاء","Customers"],columns:[c.code,c.name,c.kind,c.active],totals:false},
  suppliersOnly: {title:["الموردون","Suppliers"],columns:[c.code,c.name,c.kind,c.active],totals:false},
  documents: {title:["المستندات","Documents"],columns:[c.number,c.type,c.date,c.party,c.status],totals:false},
  salesInvoices: {title:["الفواتير المرحلة - مبيعات","Posted sales invoices"],columns:invoiceColumns},
  purchaseInvoices: {title:["الفواتير المرحلة - مشتريات","Posted purchase invoices"],columns:invoiceColumns,totals:false},
  cash: {title:["أرصدة الخزائن","Cash balances"],columns:balanceColumns},
  bank: {title:["أرصدة البنوك","Bank balances"],columns:balanceColumns},
  wallets: {title:["أرصدة المحافظ الإلكترونية","E-wallet balances"],columns:balanceColumns},
  cashBankCombined: {title:["النقدية والبنوك","Cash and banks"],columns:[c.kind,c.code,c.name,c.balance]},
  cashBoxes: {title:["الخزائن والبنوك","Cash boxes & banks"],columns:[c.kind,c.code,c.name,c.balance]},
  inventoryValue: {title:["قيمة المخزون","Inventory value"],columns:[c.sku,c.product,["warehouse","المخزن","Warehouse"],c.qty,c.value]},
  inventoryItems: {title:["أصناف لها رصيد","Items with stock"],columns:[c.sku,c.product,c.qty,c.value]},
  lowStock: {title:["أصناف عند حد إعادة الطلب أو تحته","Items at or below reorder level"],columns:[c.sku,c.product,["qty","الرصيد الحالي","On hand","qty"],["reorder","حد إعادة الطلب","Reorder level","qty",false],c.value]},
  revenue: {title:["الإيرادات","Revenue"],columns:accountColumns},
  expenses: {title:["المصروفات","Expenses"],columns:accountColumns},
  cashIn: {title:["التدفقات الداخلة","Cash inflow"],columns:accountColumns},
  cashOut: {title:["التدفقات الخارجة","Cash outflow"],columns:accountColumns},
  net: {title:["صافي الربح","Net profit"],columns:[["item","البند","Item"],c.value],totals:false},
  grossMargin: {title:["هامش مجمل الربح","Gross margin"],columns:[["item","البند","Item"],c.value],totals:false},
  netCash: {title:["صافي حركة النقدية","Net cash movement"],columns:[c.code,c.account,["inflow","داخل","Inflow","currency"],["outflow","خارج","Outflow","currency"],["net","الصافي","Net","currency"]]},
  overdue: {title:["متأخر السداد","Overdue"],columns:[c.number,c.date,c.party,["due","الاستحقاق","Due","date"],c.currency,["remaining","المتبقي","Remaining","currency",false],c.base]},
  overdueSales: {title:["متأخر السداد - مبيعات","Overdue sales"],columns:[]},
  overduePurchases: {title:["متأخر السداد - مشتريات","Overdue purchases"],columns:[]},
  dueSoon: {title:["مستحق خلال 7 أيام","Due within 7 days"],columns:[]},
  salesReturns: {title:["مرتجعات المبيعات المرحلة","Posted sales returns"],columns:[c.number,c.date,c.party,c.currency,c.total,c.base]},
  purchaseReturns: {title:["مرتجعات المشتريات المرحلة","Posted purchase returns"],columns:[c.number,c.date,c.party,c.currency,c.total,c.base]},
  openOrders: {title:["أوامر تصنيع مفتوحة","Open manufacturing orders"],columns:[["source","المصدر","Source"],c.number,c.product,["qty","المخطط","Planned","qty"],c.status,c.date],totals:false},
  manufactured: {title:["قيمة الإنتاج المستلم","Received production value"],columns:[["source","المصدر","Source"],c.number,c.date,c.qty,["unit","تكلفة الوحدة","Unit cost","currency",false],["total","القيمة","Value","currency"]]},
  producedReceipts: {title:["إيصالات الإنتاج","Production receipts"],columns:[c.number,c.date,c.qty],totals:false},
  stockMovements: {title:["حركات المخزون","Stock movements"],columns:[c.date,c.type,c.product,["warehouse","المخزن","Warehouse"],["qtyIn","وارد","In","qty"],["qtyOut","منصرف","Out","qty"]]},
  periodMoves: {title:["حركات الفترة","Period movements"],columns:[c.type,c.number,c.date,c.party,c.currency,c.total],totals:false},
  receivables: {title:["مستحق من العملاء","Customer receivables"],columns:[c.code,c.party,c.kind,c.balance]},
  payables: {title:["مستحق للموردين","Supplier payables"],columns:[c.code,c.party,c.kind,c.balance]},
  working: {title:["صافي أرصدة العملاء والموردين","Net customer/supplier balances"],columns:[c.code,c.party,["receivables","مستحق له","Receivable","currency"],["payables","مستحق عليه","Payable","currency"],c.balance]},
};
for (const key of ["overdueSales","overduePurchases","dueSoon"]) specs[key].columns=specs.overdue.columns;

export async function loadDashboardDrilldown(key: string, ctx: DrillContext): Promise<Drilldown> {
  if (!supabase) throw new Error(ctx.language === "ar" ? "اتصال قاعدة البيانات غير مهيأ." : "Database connection is not configured.");
  const currencyKey=key.startsWith("currency:");
  const spec=currencyKey
    ? {title: [`فواتير بعملة ${currencyLabel(key.slice(9),true)}`,`Invoices in ${currencyLabel(key.slice(9),false)}`] as [string,string],columns:[c.number,c.type,c.date,c.party,c.total],totals:false}
    : specs[key];
  if (!spec) throw new Error(ctx.language === "ar" ? "لا توجد تفاصيل لهذا المؤشر." : "No details are available for this metric.");
  const client=supabase as unknown as { rpc: (name: string,args: object) => PromiseLike<{data: any; error: any}> };
  const result=await client.rpc("dashboard_drilldown_display",{p_branch_id:ctx.branchId,p_key:key,p_from:ctx.from||null,p_to:ctx.to||null});
  if (result.error) throw result.error;
  const display=result.data?.[0] || {};
  const isAr=ctx.language==="ar";
  const name=(row: any,prefix: string) => (isAr ? row[prefix+"_ar"]||row[prefix+"_en"] : row[prefix+"_en"]||row[prefix+"_ar"]) || "—";
  const rows=(display.rows||[]).map((row: any) => {
    const out={...row};
    for (const field of ["name","party","account","product","warehouse"]) {
      if (row[field+"_ar"]!==undefined || row[field+"_en"]!==undefined) out[field]=name(row,field);
    }
    if (row.product_name_ar!==undefined || row.product_name_en!==undefined) out.product=name(row,"product_name");
    if (row.warehouse_name_ar!==undefined || row.warehouse_name_en!==undefined) out.warehouse=name(row,"warehouse_name");
    if (row.account_name_ar!==undefined || row.account_name_en!==undefined) out.account=name(row,"account_name");
    if (key==="stockMovements" && row.sku) out.product=row.sku+" · "+name(row,"product");
    if (row.currency) out.currency=currencyLabel(row.currency,isAr);
    if (["cash","bank","wallets"].includes(key)) out.currency=currencyLabel(ctx.baseCurrency,isAr);
      if (row.kind) {
      const labels: Record<string,[string,string]> = {
        raw_material:["خامات","Raw material"],accessory:["إكسسوار","Accessory"],finished_good:["منتج مصنع","Finished good"],
        purchased_good:["بضاعة مشتراة","Purchased good"],service:["خدمة","Service"],
        raw_materials:["خامات","Raw materials"],work_in_progress:["تحت التشغيل","Work in progress"],
        finished_goods:["منتج تام","Finished goods"],purchased_goods:["بضاعة مشتراة","Purchased goods"],scrap:["هالك","Scrap"],subcontractor:["مصنع / ورشة تشغيل","Subcontractor"],
        customer:["عميل","Customer"],supplier:["مورد","Supplier"],both:["عميل ومورد","Customer & supplier"],
        cash:["خزينة","Cash box"],bank:["بنك","Bank"],wallet:["محفظة","Wallet"]
      };
      const pair=labels[row.kind]; if(pair) out.kind=pair[isAr?0:1];
    }
    if (row.active!==undefined) out.active=row.active?(isAr?"فعال":"Active"):(isAr?"موقوف":"Inactive");
    if (row.status) out.status=docStatusLabel(row.status,isAr,true);
    if (row.type) {
      const names: Record<string,[string,string]>={sales_invoice:["فاتورة بيع","Sales invoice"],purchase_invoice:["فاتورة شراء","Purchase invoice"],sales_return:["مرتجع بيع","Sales return"],purchase_return:["مرتجع شراء","Purchase return"]};
      out.type=key==="stockMovements"?movementTypeLabel(row.type,isAr):(names[row.type]?.[isAr?0:1]||row.type);
    }
    if (row.source) out.source=row.source==="internal"?(isAr?"تصنيع داخلي":"In-house"):(isAr?"تشغيل لدى الغير":"Subcontracting");
    if (row.item) {
      const names: Record<string,[string,string]>={revenue:["الإيرادات","Revenue"],costs:["تكلفة المبيعات","Cost of sales"],expenses:["المصروفات","Expenses"],net:["صافي الربح","Net profit"],gross:["مجمل الربح","Gross profit"]};
      out.item=names[row.item]?.[isAr?0:1]||row.item;
    }
    return out;
  });
  const totals: Record<string,number>={...display.totals};
  const invoiceList=key==="salesInvoices"||key==="purchaseInvoices";
  const invoiceCurrency=invoiceList?display.rows?.[0]?.currency:undefined;
  const sameCurrency=!invoiceList || (display.rows||[]).every((r:any)=>r.currency===invoiceCurrency);
  return {title:spec.title[isAr?0:1],columns:spec.columns.map(([key,ar,en,format,sum])=>({key,label:isAr?ar:en,format,sum})),
    rows,totals,currency:currencyKey?key.slice(9):invoiceCurrency||ctx.baseCurrency,showTotals:spec.totals!==false && sameCurrency,
    note:["overdue","overdueSales","overduePurchases","dueSoon"].includes(key)?(isAr
      ?"المبالغ بعد تخصيص السندات وتسويات القيود المرحلة للطرف نفسه."
      :"Amounts reflect allocated vouchers and posted journal settlements for the same party."):undefined};
}
