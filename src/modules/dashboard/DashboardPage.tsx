import { currencyLabel, formatDate, shortDocumentNumber } from "../../lib/format";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useErpRealtimeRefresh } from "../../lib/realtime";
import { Activity, Boxes, Package, Users, ClipboardList, BarChart3, ArrowUpRight, X, ShoppingCart, ShoppingBag, Printer, Share2, ExternalLink, Pencil, Receipt, Banknote, ArrowRightLeft, Undo2, PackagePlus, Factory, History } from "lucide-react";
import { DASHBOARD_SHORTCUTS } from "../../lib/dashboardShortcuts";
import { printInvoiceDocument, shareInvoiceDocument, type InvoiceDocumentData } from "../../lib/invoiceDocument";
import type { Language, TranslationKey } from "../../i18n";
import { supabase } from "../../lib/supabase";
import { getErpScope, getDatabaseError } from "../../lib/erp";
import { getOrLoadCached, invalidateQueryCache } from "../../lib/queryCache";
import DateRangeFilter from "../../components/DateRangeFilter";
import { companyDisplayName, getCachedBranding } from "../../lib/branding";
import { loadDashboardDrilldown, type DrillColumn, type Drilldown } from "./dashboardDrilldown";
import { docStatusLabel } from "../../lib/labels";
import { setDocumentIntent } from "../../lib/documentIntent";

type DocumentRow={id:string;document_number:string;document_type:string;document_date:string;status:string;party_id:string|null;currency_code:string};
type Stats={products:number;warehouses:number;parties:number;documents:number;salesInvoices:number;purchaseInvoices:number};
type Monthly={key:string;label:string;count:number;sales:number;purchases:number};
type FinanceTotal={currency:string;sales:number;purchases:number};
type TreasurySnapshot={currency:string;cash:number;bank:number};
type ArApSnapshot={currency:string;receivables:number;payables:number};
type DueSnapshot={currency:string;overdue:number;dueSoon:number;overdueCount:number;dueSoonCount:number};
type ProfitCashSnapshot={currency:string;revenue:number;costs:number;expenses:number;net:number;cashIn:number;cashOut:number};
type InventorySnapshot={currency:string;value:number;items:number};
type RankRow={label:string;value:number};
type OutputSnapshot={planned:number;accepted:number};
async function fetchAll(query:any){const rows:any[]=[];let offset=0;while(true){const {data,error}=await query.range(offset,offset+999);if(error)throw error;const page=data||[];rows.push(...page);if(page.length<1000)break;offset+=1000;}return rows;}
async function cachedRows<T>(query:any,key:string,force=false){return getOrLoadCached<T[]>(key,async()=>fetchAll(query),{force,ttlMs:120_000});}
async function cachedResult<T>(query:any,key:string,force=false):Promise<T>{return getOrLoadCached<T>(key,async()=>{const result=await query;if(result.error)throw result.error;return result;},{force,ttlMs:120_000});}
const copy={
 ar:{title:"لوحة التحكم",subtitle:"ملخص مباشر للبيانات المسجلة في قاعدة بيانات الشركة",products:"الأصناف",warehouses:"المخازن",parties:"العملاء والموردون",documents:"المستندات",salesInvoices:"قيمة المبيعات المرحلة",purchaseInvoices:"قيمة المشتريات المرحلة",recent:"أحدث المستندات",number:"رقم المستند",type:"النوع",date:"التاريخ",status:"الحالة",empty:"لا توجد مستندات مسجلة حتى الآن.",loading:"جارٍ تحميل ملخص النظام...",refresh:"تحديث",error:"تعذر تحميل ملخص النظام.",sales:"بيع",sales_order:"أمر بيع",sales_invoice:"فاتورة بيع",purchase:"شراء",purchase_order:"أمر شراء",purchase_invoice:"فاتورة شراء",sales_return:"مرتجع بيع",purchase_return:"مرتجع شراء",draft:"مسودة",posted:"مرحل",cancelled:"ملغي",other:"مستند",active:"مسجل",notConfigured:"إعداد الاتصال بقاعدة البيانات غير مكتمل.",analytics:"مركز التحليلات",trend:"حركة المستندات خلال آخر 6 أشهر",volume:"عدد المستندات",open:"فتح التفاصيل",noChart:"لا توجد بيانات كافية لعرض الرسم البياني.",period:"آخر 6 أشهر",comparison:"مقارنة البيع والشراء",typeDistribution:"توزيع المستندات حسب النوع",salesLabel:"مبيعات",purchasesLabel:"مشتريات",financialSnapshot:"ملخص القيم المالية",lastSixMonths:"آخر 6 أشهر",salesValue:"قيمة المبيعات المرحلة",purchaseValue:"قيمة المشتريات المرحلة",dueAlerts:"تنبيهات الاستحقاق",overdue:"متأخر السداد",dueSoon:"مستحق خلال 7 أيام",topCustomersChart:"أفضل العملاء حسب المبيعات",topProductsChart:"أفضل الأصناف حسب المبيعات",productionChart:"إنتاج التصنيع الداخلي",subcontractingChart:"إنتاج التصنيع لدى الغير",warehouseChart:"قيمة المخزون حسب المخزن",planned:"المخطط",accepted:"المقبول"},
 en:{title:"Dashboard",subtitle:"Live summary of records stored in the company database",products:"Items",warehouses:"Warehouses",parties:"Customers & Suppliers",documents:"Documents",salesInvoices:"Posted sales value",purchaseInvoices:"Posted purchase value",recent:"Recent Documents",number:"Document No.",type:"Type",date:"Date",status:"Status",empty:"No documents have been recorded yet.",loading:"Loading system summary...",refresh:"Refresh",error:"Unable to load the dashboard.",sales:"Sales",sales_order:"Sales Order",sales_invoice:"Sales Invoice",purchase:"Purchase",purchase_order:"Purchase Order",purchase_invoice:"Purchase Invoice",sales_return:"Sales Return",purchase_return:"Purchase Return",draft:"Draft",posted:"Posted",cancelled:"Cancelled",other:"Document",active:"Recorded",notConfigured:"Database connection is not configured.",analytics:"Analytics Center",trend:"Document activity over the last 6 months",volume:"Documents",open:"Open details",noChart:"Not enough data to display this chart.",period:"Last 6 months",comparison:"Sales vs Purchases",typeDistribution:"Documents by type",salesLabel:"Sales",purchasesLabel:"Purchases",financialSnapshot:"Financial Snapshot",lastSixMonths:"Last 6 months",salesValue:"Posted Sales Value",purchaseValue:"Posted Purchase Value",dueAlerts:"Payment Due Alerts",overdue:"Overdue",dueSoon:"Due within 7 days",topCustomersChart:"Top Customers by Sales",topProductsChart:"Top Products by Sales",productionChart:"In-house Production Output",subcontractingChart:"Subcontracting Output",warehouseChart:"Stock Value by Warehouse",planned:"Planned",accepted:"Accepted"}
};
const SHORTCUT_ICONS:Record<string,typeof ClipboardList>={newPurchaseInvoice:ShoppingCart,newSalesInvoice:ShoppingBag,newReceiptVoucher:Receipt,newPaymentVoucher:Banknote,newTransfer:ArrowRightLeft,purchaseOrder:ClipboardList,salesOrder:ClipboardList,goodsReceipt:Package,salesReturn:Undo2,purchaseReturn:Undo2,newProduct:PackagePlus,productionOrder:Factory,stockCount:Boxes,partyStatement:Users,reports:BarChart3,timeline:History};
export default function DashboardPage({language,onNavigate,widgetKeys,chartKeys,shortcutKeys,isActive=true}:{language:Language;onNavigate?:(key:TranslationKey)=>void;widgetKeys?:string[];chartKeys?:string[];shortcutKeys?:string[];isActive?:boolean}){
 const ar=language==="ar",t=copy[language];
 const [stats,setStats]=useState<Stats>({products:0,warehouses:0,parties:0,documents:0,salesInvoices:0,purchaseInvoices:0}),[recent,setRecent]=useState<DocumentRow[]>([]),[trendRows,setTrendRows]=useState<{document_date:string;document_type:string;status:string}[]>([]),[financeTotals,setFinanceTotals]=useState<FinanceTotal[]>([]),[baseCurrency,setBaseCurrency]=useState("EGP"),[treasurySnapshot,setTreasurySnapshot]=useState<TreasurySnapshot|null>(null),[arApSnapshot,setArApSnapshot]=useState<ArApSnapshot|null>(null),[dueSnapshot,setDueSnapshot]=useState<DueSnapshot|null>(null),[profitCashSnapshot,setProfitCashSnapshot]=useState<ProfitCashSnapshot|null>(null),[inventorySnapshot,setInventorySnapshot]=useState<InventorySnapshot|null>(null),[topCustomers,setTopCustomers]=useState<RankRow[]>([]),[topProducts,setTopProducts]=useState<RankRow[]>([]),[topWarehouses,setTopWarehouses]=useState<RankRow[]>([]),[productionSnapshot,setProductionSnapshot]=useState<OutputSnapshot|null>(null),[subcontractSnapshot,setSubcontractSnapshot]=useState<OutputSnapshot|null>(null),[loading,setLoading]=useState(true),[dateRange,setDateRange]=useState({from:"",to:""}),[error,setError]=useState(""),[view,setView]=useState<"overview"|"analytics">("overview"),[selectedDocument,setSelectedDocument]=useState<DocumentRow|null>(null),[documentDetail,setDocumentDetail]=useState<any>(null),[detailLoading,setDetailLoading]=useState(false),[detailError,setDetailError]=useState(""),[monthlyValues,setMonthlyValues]=useState<Record<string,{sales:number;purchases:number}>>({}),[drilldown,setDrilldown]=useState<{title:string;loading:boolean;error:string;data:Drilldown|null}|null>(null);
 async function load(force=false){
  if(!supabase){setError(t.notConfigured);setLoading(false);return;}
  setLoading(true);setError("");
  try{
   const scope=await getErpScope();
   const dashboardKey=`erp-dashboard:${scope.userId}:${scope.organizationId}:${scope.branchId}:`;
   const periodKey=JSON.stringify({from:dateRange.from,to:dateRange.to,view,language});
   const withDashboardDateRange=(query:any,column:string)=>{if(dateRange.from)query=query.gte(column,dateRange.from);if(dateRange.to)query=query.lte(column,dateRange.to);return query;};
   const [p,w,pa,d,tr,si,pi]=await Promise.all([
    cachedResult<any>(supabase.from("products").select("id",{count:"exact",head:true}),dashboardKey+"product-count",force),
    cachedResult<any>(supabase.from("warehouses").select("id",{count:"exact",head:true}).eq("branch_id",scope.branchId),dashboardKey+"warehouse-count",force),
    cachedResult<any>(supabase.from("parties").select("id",{count:"exact",head:true}),dashboardKey+"party-count",force),
    cachedResult<any>(supabase.from("documents").select("id,document_number,document_type,document_date,status,party_id,currency_code",{count:"exact"}).eq("branch_id",scope.branchId).order("document_date",{ascending:false}).limit(8),dashboardKey+"recent-documents",force),
    view==="analytics"?cachedRows<{document_date:string;document_type:string;status:string}>(withDashboardDateRange(supabase.from("documents").select("document_date,document_type,status").eq("branch_id",scope.branchId),"document_date").order("document_date",{ascending:true}),dashboardKey+"trend:"+periodKey,force).then(data=>({data,error:null})):Promise.resolve({data:[],error:null}),
    cachedResult<any>(supabase.from("documents").select("id",{count:"exact",head:true}).eq("branch_id",scope.branchId).eq("document_type","sales_invoice").eq("status","posted"),dashboardKey+"sales-count",force),
    cachedResult<any>(supabase.from("documents").select("id",{count:"exact",head:true}).eq("branch_id",scope.branchId).eq("document_type","purchase_invoice").eq("status","posted"),dashboardKey+"purchase-count",force)
   ]);
   for(const x of [p,w,pa,d,tr,si,pi])if(x.error)throw x.error;
   setStats({products:p.count||0,warehouses:w.count||0,parties:pa.count||0,documents:d.count||0,salesInvoices:si.count||0,purchaseInvoices:pi.count||0});
   setRecent((d.data||[]) as DocumentRow[]);setTrendRows((tr.data||[]) as {document_date:string;document_type:string;status:string}[]);
   const financeDocs=await cachedRows<any>(withDashboardDateRange(supabase.from("documents").select("id,document_type,currency_code,party_id,exchange_rate,document_date").eq("branch_id",scope.branchId).eq("status","posted").in("document_type",["sales_invoice","purchase_invoice"]),"document_date"),dashboardKey+"finance-documents:"+periodKey,force);
   const financeIds=financeDocs.map((row:any)=>row.id);
   const financeLines=financeIds.length?await cachedRows<any>(supabase.from("document_lines").select("document_id,product_id,line_total").in("document_id",financeIds),dashboardKey+"finance-lines:"+periodKey,force):[];
   const totalsByDoc=new Map<string,number>();
   for(const line of financeLines)totalsByDoc.set(line.document_id,(totalsByDoc.get(line.document_id)||0)+Number(line.line_total));
   const totalsByCurrency=new Map<string,FinanceTotal>();
   for(const doc of financeDocs){const row=totalsByCurrency.get(doc.currency_code)||{currency:doc.currency_code,sales:0,purchases:0};if(doc.document_type==="sales_invoice")row.sales+=totalsByDoc.get(doc.id)||0;else row.purchases+=totalsByDoc.get(doc.id)||0;totalsByCurrency.set(doc.currency_code,row);}
   setFinanceTotals([...totalsByCurrency.values()].sort((a,b)=>a.currency.localeCompare(b.currency)));
    {const byMonth:Record<string,{sales:number;purchases:number}>={};
    for(const doc of financeDocs){const key=String(doc.document_date||"").slice(0,7);if(!/^\d{4}-\d{2}$/.test(key))continue;const row=byMonth[key]||(byMonth[key]={sales:0,purchases:0});const value=(totalsByDoc.get(doc.id)||0)*Number(doc.exchange_rate||1);if(doc.document_type==="sales_invoice")row.sales+=value;else row.purchases+=value;}
    setMonthlyValues(byMonth);}
   if(view==="analytics"){
    try{
     const salesDocs=financeDocs.filter((row:any)=>row.document_type==="sales_invoice");
     const [partyRows,productRows]=await Promise.all([
      cachedRows<any>(supabase.from("parties").select("id,name_ar,name_en").eq("organization_id",scope.organizationId),dashboardKey+"party-names:"+language,force),
      cachedRows<any>(supabase.from("products").select("id,name_ar,name_en").eq("organization_id",scope.organizationId),dashboardKey+"product-names:"+language,force)
     ]);
     const partyNames=new Map(partyRows.map((row:any)=>[row.id,ar?(row.name_ar):(row.name_en||row.name_ar)]));
     const productNames=new Map(productRows.map((row:any)=>[row.id,ar?(row.name_ar):(row.name_en||row.name_ar)]));
     const salesDocMap=new Map(salesDocs.map((row:any)=>[row.id,{partyId:row.party_id,exchangeRate:Number(row.exchange_rate||1)}]));
     const partyTotals=new Map<string,number>(),productTotals=new Map<string,number>();
     for(const line of financeLines){const salesInfo=salesDocMap.get(line.document_id);if(salesInfo){const baseValue=Number(line.line_total)*salesInfo.exchangeRate;if(salesInfo.partyId)partyTotals.set(salesInfo.partyId,(partyTotals.get(salesInfo.partyId)||0)+baseValue);if(line.product_id)productTotals.set(line.product_id,(productTotals.get(line.product_id)||0)+baseValue);}}
     setTopCustomers([...partyTotals.entries()].map(([id,value])=>({label:String(partyNames.get(id)||id),value})).sort((a,b)=>b.value-a.value).slice(0,5));
     setTopProducts([...productTotals.entries()].map(([id,value])=>({label:String(productNames.get(id)||id),value})).sort((a,b)=>b.value-a.value).slice(0,5));
    }catch{setTopCustomers([]);setTopProducts([]);}
   }else{setTopCustomers([]);setTopProducts([]);}
   if(view==="analytics"){
    try{
     const orders=await cachedRows<any>(withDashboardDateRange(supabase.from("production_orders").select("id,planned_quantity").eq("branch_id",scope.branchId),"created_at"),dashboardKey+"production-orders:"+periodKey,force);
     const orderIds=orders.map((row:any)=>row.id);
     const receipts=orderIds.length?await cachedRows<any>(supabase.from("production_receipts").select("production_order_id,accepted_quantity").in("production_order_id",orderIds),dashboardKey+"production-receipts:"+periodKey,force):[];
     setProductionSnapshot({planned:orders.reduce((sum:number,row:any)=>sum+Number(row.planned_quantity),0),accepted:receipts.reduce((sum:number,row:any)=>sum+Number(row.accepted_quantity),0)});
    }catch{setProductionSnapshot(null);}
    try{
     const jobs=await cachedRows<any>(withDashboardDateRange(supabase.from("subcontract_jobs").select("id,planned_quantity").eq("branch_id",scope.branchId),"created_at"),dashboardKey+"subcontract-jobs:"+periodKey,force);
     const jobIds=jobs.map((row:any)=>row.id);
     const receipts=jobIds.length?await cachedRows<any>(supabase.from("subcontract_job_receipts").select("subcontract_job_id,accepted_quantity").in("subcontract_job_id",jobIds),dashboardKey+"subcontract-receipts:"+periodKey,force):[];
     setSubcontractSnapshot({planned:jobs.reduce((sum:number,row:any)=>sum+Number(row.planned_quantity),0),accepted:receipts.reduce((sum:number,row:any)=>sum+Number(row.accepted_quantity),0)});
    }catch{setSubcontractSnapshot(null);}
   }else{setProductionSnapshot(null);setSubcontractSnapshot(null);}
   const [treasuryBalances,cashAccounts,bankAccounts,organization]=await Promise.all([
    cachedResult<any>(supabase.rpc("get_treasury_balances",{p_branch_id:scope.branchId}),dashboardKey+"treasury-balances",force),
    cachedResult<any>(supabase.from("cash_boxes").select("gl_account_id").eq("branch_id",scope.branchId).eq("is_active",true),dashboardKey+"cash-boxes",force),
    cachedResult<any>(supabase.from("bank_accounts").select("gl_account_id").eq("branch_id",scope.branchId).eq("is_active",true),dashboardKey+"bank-accounts",force),
    cachedResult<any>(supabase.from("organizations").select("base_currency").eq("id",scope.organizationId).single(),dashboardKey+"organization",force)
   ]);
   if(!organization.error) setBaseCurrency(organization.data?.base_currency||"EGP");
   if(!treasuryBalances.error&&!cashAccounts.error&&!bankAccounts.error&&!organization.error){
    const balanceMap=new Map((treasuryBalances.data||[]).map((row:any)=>[row.account_id,Number(row.balance_base)]));
    const cash= (cashAccounts.data||[]).reduce((sum:any,row:any)=>sum+(balanceMap.get(row.gl_account_id)||0),0);
    const bank= (bankAccounts.data||[]).reduce((sum:any,row:any)=>sum+(balanceMap.get(row.gl_account_id)||0),0);
    setTreasurySnapshot({currency:organization.data?.base_currency||"EGP",cash,bank});
   }else setTreasurySnapshot(null);
   // First paint first: counts, recent documents, finance totals and treasury
   // above are enough for the opening screen. The heavier snapshots below
   // (AR/AP aging, profit/cash over all journals, inventory valuation) load
   // immediately after in the same pass - they must not delay first paint.
   setLoading(false);
   await new Promise(resolve=>setTimeout(resolve,60));
   try{
    const asOf=new Date().toISOString().slice(0,10);
    let invoiceDocs:any[];
    try{invoiceDocs=await cachedRows<any>(supabase.from("documents").select("id,document_type,exchange_rate,document_date,due_date").eq("branch_id",scope.branchId).eq("status","posted").in("document_type",["sales_invoice","purchase_invoice"]).lte("document_date",asOf),dashboardKey+"ar-ap-invoices",force);}
    catch{invoiceDocs=await cachedRows<any>(supabase.from("documents").select("id,document_type,exchange_rate,document_date").eq("branch_id",scope.branchId).eq("status","posted").in("document_type",["sales_invoice","purchase_invoice"]).lte("document_date",asOf),dashboardKey+"ar-ap-invoices-fallback",force);}
    const invoiceIds=invoiceDocs.map((row:any)=>row.id);
    if(invoiceIds.length){
     const [invoiceLines,invoiceAllocations,salesReturns,purchaseReturns]=await Promise.all([
      cachedRows<any>(supabase.from("document_lines").select("document_id,line_total").in("document_id",invoiceIds),dashboardKey+"ar-ap-lines",force),
      cachedRows<any>(supabase.from("cash_document_allocations").select("cash_document_id,invoice_document_id,allocated_amount").in("invoice_document_id",invoiceIds),dashboardKey+"ar-ap-allocations",force),
      cachedRows<any>(supabase.from("sales_returns").select("id,sales_invoice_document_id,total_amount").in("sales_invoice_document_id",invoiceIds),dashboardKey+"ar-ap-sales-returns",force),
      cachedRows<any>(supabase.from("purchase_returns").select("id,purchase_invoice_document_id,total_amount").in("purchase_invoice_document_id",invoiceIds),dashboardKey+"ar-ap-purchase-returns",force)
     ]);
     const returnRows=[...salesReturns.map((row:any)=>({...row,invoice_id:row.sales_invoice_document_id})),...purchaseReturns.map((row:any)=>({...row,invoice_id:row.purchase_invoice_document_id}))];
     const returnIds=returnRows.map((row:any)=>row.id);
     const returnAllocations=returnIds.length?await cachedRows<any>(supabase.from("cash_document_return_allocations").select("cash_document_id,sales_return_id,purchase_return_id,allocated_amount").in("sales_return_id",salesReturns.map((row:any)=>row.id).concat(["00000000-0000-0000-0000-000000000000"])),dashboardKey+"ar-ap-sales-return-allocations",force):[];
     const purchaseReturnAllocations=returnIds.length?await cachedRows<any>(supabase.from("cash_document_return_allocations").select("cash_document_id,sales_return_id,purchase_return_id,allocated_amount").in("purchase_return_id",purchaseReturns.map((row:any)=>row.id).concat(["00000000-0000-0000-0000-000000000000"])),dashboardKey+"ar-ap-purchase-return-allocations",force):[];
     const allReturnAllocations=[...returnAllocations,...purchaseReturnAllocations];
     const cashIds=[...new Set([...invoiceAllocations,...allReturnAllocations].map((row:any)=>row.cash_document_id))];
     const cashDocs=cashIds.length?await cachedRows<any>(supabase.from("cash_documents").select("id,status").in("id",cashIds),dashboardKey+"ar-ap-cash-documents",force):[];
     const postedCash=new Set(cashDocs.filter((row:any)=>row.status==="posted").map((row:any)=>row.id));
     const totals=new Map<string,number>();for(const row of invoiceLines)totals.set(row.document_id,(totals.get(row.document_id)||0)+Number(row.line_total));
     const paid=new Map<string,number>();for(const row of invoiceAllocations)if(postedCash.has(row.cash_document_id))paid.set(row.invoice_document_id,(paid.get(row.invoice_document_id)||0)+Number(row.allocated_amount));
     const returned=new Map<string,number>(),refunded=new Map<string,number>(),returnInvoiceMap=new Map(returnRows.map((row:any)=>[row.id,row.invoice_id]));
     for(const row of returnRows)returned.set(row.invoice_id,(returned.get(row.invoice_id)||0)+Number(row.total_amount));
     for(const row of allReturnAllocations)if(postedCash.has(row.cash_document_id)){const returnId=row.sales_return_id||row.purchase_return_id;const invoiceId=returnInvoiceMap.get(returnId);if(invoiceId)refunded.set(invoiceId,(refunded.get(invoiceId)||0)+Number(row.allocated_amount));}
     let receivables=0,payables=0,overdue=0,dueSoon=0,overdueCount=0,dueSoonCount=0;
     const dueSoonDate=new Date(Date.now()+7*86400000).toISOString().slice(0,10);
     for(const doc of invoiceDocs){
      const remaining=Math.max(0,(totals.get(doc.id)||0)-(paid.get(doc.id)||0)-(returned.get(doc.id)||0)+(refunded.get(doc.id)||0));
      const outstanding=remaining*Number(doc.exchange_rate||1);
      if(doc.document_type==="sales_invoice")receivables+=outstanding;else payables+=outstanding;
      if(remaining>0.005){const dueDate=doc.due_date||doc.document_date;if(dueDate<asOf){overdue+=outstanding;overdueCount++;}else if(dueDate<=dueSoonDate){dueSoon+=outstanding;dueSoonCount++;}}
     }
     const baseCurrency=organization?.data?.base_currency||"EGP";
     setArApSnapshot({currency:baseCurrency,receivables,payables});
     setDueSnapshot({currency:baseCurrency,overdue,dueSoon,overdueCount,dueSoonCount});
    }else{const baseCurrency=organization?.data?.base_currency||"EGP";setArApSnapshot({currency:baseCurrency,receivables:0,payables:0});setDueSnapshot({currency:baseCurrency,overdue:0,dueSoon:0,overdueCount:0,dueSoonCount:0});}
   }catch{setArApSnapshot(null);setDueSnapshot(null);}
   try{
    const journals=await cachedRows<any>(supabase.from("journals").select("id,journal_date").eq("branch_id",scope.branchId).eq("status","posted").order("journal_date",{ascending:false}),dashboardKey+"journals",force);
    const journalIds=journals.map((row:any)=>row.id);
    if(journalIds.length){
     const [journalLines,accounts]=await Promise.all([
      cachedRows<any>(supabase.from("journal_lines").select("journal_id,account_id,debit,credit").in("journal_id",journalIds),dashboardKey+"journal-lines",force),
      cachedRows<any>(supabase.from("chart_of_accounts").select("id,account_code,account_type").eq("organization_id",scope.organizationId),dashboardKey+"accounts",force)
     ]);
     const accountMap=new Map(accounts.map((row:any)=>[row.id,row]));
     let revenue=0,costs=0,expenses=0,cashIn=0,cashOut=0;
     for(const line of journalLines){const account:any=accountMap.get(line.account_id);if(!account)continue;const debit=Number(line.debit),credit=Number(line.credit);
      if(account.account_type==="revenue")revenue+=credit-debit;
      else if(account.account_type==="cost_of_sales")costs+=debit-credit;
      else if(account.account_type==="expense")expenses+=debit-credit;
      if(account.account_code.startsWith("10")||account.account_code.startsWith("11")){cashIn+=debit;cashOut+=credit;}
     }
     setProfitCashSnapshot({currency:organization?.data?.base_currency||"EGP",revenue,costs,expenses,net:revenue-costs-expenses,cashIn,cashOut});
    }else setProfitCashSnapshot({currency:organization?.data?.base_currency||"EGP",revenue:0,costs:0,expenses:0,net:0,cashIn:0,cashOut:0});
   }catch{setProfitCashSnapshot(null);}
   try{
    const stockRows=await cachedRows<any>(supabase.from("inventory_valuation").select("product_id,warehouse_id,warehouse_name_ar,warehouse_name_en,quantity_on_hand,inventory_value").eq("branch_id",scope.branchId).gt("quantity_on_hand",0),dashboardKey+"inventory-valuation",force);
    const organizationForStock=organization;
    const stockByWarehouse=new Map<string,{label:string;value:number}>();
    for(const row of stockRows){
     const current=stockByWarehouse.get(row.warehouse_id)||{label:String(ar?(row.warehouse_name_ar):(row.warehouse_name_en||row.warehouse_name_ar)),value:0};
     current.value+=Number(row.inventory_value||0);stockByWarehouse.set(row.warehouse_id,current);
    }
    if(view==="analytics")setTopWarehouses([...stockByWarehouse.values()].filter(row=>row.value>0).sort((a,b)=>b.value-a.value).slice(0,5));
    else setTopWarehouses([]);
    setInventorySnapshot({currency:organizationForStock.data?.base_currency||"EGP",value:stockRows.reduce((sum:number,row:any)=>sum+Number(row.inventory_value||0),0),items:new Set(stockRows.map((row:any)=>row.product_id)).size});
   }catch{setInventorySnapshot(null);setTopWarehouses([]);}
  }catch(e){setError(getDatabaseError(e,language));}finally{setLoading(false);}
 }
 async function openDocument(row:DocumentRow){
  if(!supabase)return;setSelectedDocument(row);setDocumentDetail(null);setDetailError("");setDetailLoading(true);
  try{
   const [doc,lines]=await Promise.all([
    supabase.from("documents").select("id,document_number,document_type,document_date,status,party_id,currency_code,notes").eq("id",row.id).single(),
    supabase.from("document_lines").select("id,product_id,variant_id,quantity,unit_price,discount_amount,line_total").eq("document_id",row.id)
   ]);
   if(doc.error)throw doc.error;if(lines.error&&lines.error.code!=="42P01")throw lines.error;
   let party:any=null;if(doc.data.party_id){const result=await supabase.from("parties").select("name_ar,name_en,party_code").eq("id",doc.data.party_id).maybeSingle();if(!result.error)party=result.data;}
   const lineRows=lines.data||[],productIds=[...new Set(lineRows.map(x=>x.product_id))],variantIds=[...new Set(lineRows.map(x=>x.variant_id).filter(Boolean))];
   const [products,variants]=await Promise.all([
    productIds.length?supabase.from("products").select("id,sku,name_ar,name_en").in("id",productIds):Promise.resolve({data:[],error:null}),
    variantIds.length?supabase.from("product_variants").select("id,size_code,color_code").in("id",variantIds as string[]):Promise.resolve({data:[],error:null})
   ]);
   if(products.error)throw products.error;if(variants.error)throw variants.error;
   const productMap=new Map((products.data||[]).map(x=>[x.id,x])),variantMap=new Map((variants.data||[]).map(x=>[x.id,x]));
   setDocumentDetail({...doc.data,party,lines:lineRows.map(line=>({...line,product:productMap.get(line.product_id),variant:variantMap.get(line.variant_id||"")}))});
  }catch(e){setDetailError(getDatabaseError(e,language));}
  finally{setDetailLoading(false);}
 }
 useErpRealtimeRefresh(() => { invalidateQueryCache("erp-dashboard:"); if(isActive)void load(true); }, ["documents","stock_movements","journals","cash_documents","cash_transfers","sales_deliveries","purchase_receipts","sales_returns","purchase_returns","stock_counts","stock_transfers","production_orders","subcontract_jobs","cash_boxes","bank_accounts","treasury_opening_balances","warehouses","cost_centers"]);
 async function openDrilldown(key:string){
  setDrilldown({title:"",loading:true,error:"",data:null});
  try{
   const scope=await getErpScope();
   const data=await loadDashboardDrilldown(key,{organizationId:scope.organizationId,branchId:scope.branchId,language,baseCurrency});
   setDrilldown({title:data.title,loading:false,error:"",data});
  }catch(e){setDrilldown({title:"",loading:false,error:getDatabaseError(e,language),data:null});}
 }
 useEffect(()=>{void load();},[language,dateRange.from,dateRange.to,view]);
 const buildDetailDocument=():InvoiceDocumentData=>{
   const partyName=documentDetail?.party?(ar?documentDetail.party.name_ar:(documentDetail.party.name_en||documentDetail.party.name_ar)):"—";
   const branding=getCachedBranding();
   return {kind:documentDetail?.document_type==="purchase_invoice"?"purchase":"sales",language:ar?"ar":"en",companyName:companyDisplayName(branding,ar?"ar":"en"),logoUrl:branding.logoUrl||undefined,
    partyName,documentNumber:shortDocumentNumber(documentDetail?.document_number||""),documentDateLabel:formatDate(documentDetail?.document_date||""),
    statusLabel:statusName(documentDetail?.status||""),currency:documentDetail?.currency_code||baseCurrency,
    lines:(documentDetail?.lines||[]).map((line:any)=>({name:(ar?line.product?.name_ar:(line.product?.name_en||line.product?.name_ar))||line.product?.sku||"—",variant:[line.variant?.size_code,line.variant?.color_code].filter(Boolean).join(" / ")||undefined,quantity:Number(line.quantity)||0,unitPrice:Number(line.unit_price)||0,discount:Number(line.discount_amount)||0,total:Number(line.line_total)||0})),
    notes:documentDetail?.notes||undefined};
  };
  const monthly=useMemo<Monthly[]>(()=>{
  const months:Monthly[]=[];const now=new Date();
  const endDate=dateRange.to?new Date(dateRange.to+"T00:00:00"):now;
  const firstTrendDate=trendRows.map(row=>row.document_date).filter(Boolean).sort()[0];
  let startDate=dateRange.from?new Date(dateRange.from+"T00:00:00"):firstTrendDate?new Date(firstTrendDate+"T00:00:00"):new Date(now.getFullYear(),now.getMonth(),1);
  const monthSpan=(endDate.getFullYear()-startDate.getFullYear())*12+endDate.getMonth()-startDate.getMonth();
  if(monthSpan>11)startDate=new Date(endDate.getFullYear(),endDate.getMonth()-11,1);
  for(let d=new Date(startDate.getFullYear(),startDate.getMonth(),1);d<=endDate;d.setMonth(d.getMonth()+1)){
   const key=d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0");
   const rows=trendRows.filter(r=>r.document_date.slice(0,7)===key);
   const count=rows.length,sales=rows.filter(r=>r.document_type.startsWith("sales")).length,purchases=rows.filter(r=>r.document_type.startsWith("purchase")).length;
   months.push({key,label:d.toLocaleDateString(ar?"en-US":"en-GB",{month:"short",year:"2-digit"}),count,sales,purchases});
  }
  return months;
 },[trendRows,ar,dateRange]);
 const typeCounts=useMemo(()=>{const map=new Map<string,number>();for(const row of trendRows)map.set(row.document_type,(map.get(row.document_type)||0)+1);return [...map.entries()].sort((a,b)=>b[1]-a[1]).slice(0,8);},[trendRows]);

 const baseFinance=financeTotals.find(row=>row.currency===baseCurrency);const cards=[{key:"products",value:stats.products,icon:Package,dest:"products" as TranslationKey},{key:"warehouses",value:stats.warehouses,icon:Boxes,dest:"warehouses" as TranslationKey},{key:"parties",value:stats.parties,icon:Users,dest:"parties" as TranslationKey},{key:"documents",value:stats.documents,icon:Activity,dest:"reports" as TranslationKey},{key:"salesInvoices",value:baseFinance?.sales??0,icon:ShoppingCart,dest:"sales" as TranslationKey},{key:"purchaseInvoices",value:baseFinance?.purchases??0,icon:ShoppingBag,dest:"purchases" as TranslationKey}];
 const visibleCards=cards.filter(card=>widgetKeys?widgetKeys.includes(card.key):true).sort((a,b)=>(widgetKeys||[]).indexOf(a.key)-(widgetKeys||[]).indexOf(b.key));
 const visibleCharts=chartKeys||["trend","comparison","typeDistribution"];
 const drilldownCell=(value:unknown,col:DrillColumn,data:Drilldown)=>{
  if(value===null||value===undefined||value==="")return "—";
  if(col.format==="date")return formatDate(String(value));
  if(col.format==="currency")return <>{Number(value).toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:2})}{data.currency&&<span className="currency-suffix"> {currencyLabel(data.currency,ar)}</span>}</>;
  if(col.format==="number"||col.format==="qty")return Number(value).toLocaleString("en-US");
  return String(value);
 };
 const documentName=(v:string)=>t[v as keyof typeof t]||t.other,statusName=(v:string)=>t[v as keyof typeof t]||docStatusLabel(v,ar);
 const exportDashboardExcel=()=>{
  const rows:(string|number)[][]=[[ar?"المؤشر":"Metric",ar?"القيمة":"Value",ar?"العملة":"Currency"]];
  rows.push([t.products,stats.products,""],[t.warehouses,stats.warehouses,""],[t.parties,stats.parties,""],[t.documents,stats.documents,""],[t.salesInvoices,stats.salesInvoices,""],[t.purchaseInvoices,stats.purchaseInvoices,""]);
  if(treasurySnapshot)rows.push([ar?"رصيد الخزائن":"Cash balance",treasurySnapshot.cash,treasurySnapshot.currency],[ar?"رصيد البنوك":"Bank balance",treasurySnapshot.bank,treasurySnapshot.currency]);
  if(inventorySnapshot)rows.push([ar?"قيمة المخزون":"Inventory value",inventorySnapshot.value,inventorySnapshot.currency],[ar?"أصناف لها رصيد":"Items with stock",inventorySnapshot.items,""]);
  if(profitCashSnapshot)rows.push([ar?"الإيرادات":"Revenue",profitCashSnapshot.revenue,profitCashSnapshot.currency],[ar?"تكلفة المبيعات":"Cost of sales",profitCashSnapshot.costs,profitCashSnapshot.currency],[ar?"المصروفات":"Expenses",profitCashSnapshot.expenses,profitCashSnapshot.currency],[ar?"صافي الربح":"Net profit",profitCashSnapshot.net,profitCashSnapshot.currency]);
  if(arApSnapshot)rows.push([ar?"مستحقات العملاء":"Customer receivables",arApSnapshot.receivables,arApSnapshot.currency],[ar?"مستحقات الموردين":"Supplier payables",arApSnapshot.payables,arApSnapshot.currency]);
  if(dueSnapshot)rows.push([t.overdue,dueSnapshot.overdue,dueSnapshot.currency],[t.dueSoon,dueSnapshot.dueSoon,dueSnapshot.currency]);
  for(const total of financeTotals)rows.push([t.salesValue,total.sales,total.currency],[t.purchaseValue,total.purchases,total.currency]);
  rows.push([], [t.recent,t.number,t.type,t.date,t.status]);
  for(const doc of recent)rows.push(["",shortDocumentNumber(doc.document_number),documentName(doc.document_type),doc.document_date,statusName(doc.status)]);
  const csv="\uFEFF"+rows.map(row=>row.map(value=>'"'+String(value??"").replace(/"/g,'""')+'"').join(",")).join("\r\n");
  const url=URL.createObjectURL(new Blob([csv],{type:"text/csv;charset=utf-8"}));
  const link=document.createElement("a");link.href=url;link.download="ms-factory-dashboard-"+(dateRange.from||"all")+"-"+(dateRange.to||"today")+".csv";
  document.body.appendChild(link);link.click();link.remove();window.setTimeout(()=>URL.revokeObjectURL(url),1000);
 };

 const chartColors=["#3b82f6","#10b981","#f59e0b","#a78bfa","#f472b6","#06b6d4","#f97316","#94a3b8"];
 const chartNumber=(value:number)=>value.toLocaleString("en-US",{maximumFractionDigits:2});
 const renderChart=(key:string)=>{
  const ranking=(title:string,rows:RankRow[])=>{
   const max=Math.max(1,...rows.map(row=>row.value));
   return <article className="panel analytics-panel"><div className="panel-heading"><div><h2>{title}</h2><p>{t.period} · {currencyLabel(baseCurrency,ar)}</p></div><BarChart3 size={20}/></div>{rows.length===0?<div className="empty-state">{t.noChart}</div>:<div className="ranking-chart">{rows.map((row,i)=><div className="ranking-row" key={row.label}><div className="ranking-label"><span>{row.label}</span><strong>{chartNumber(row.value)}</strong></div><div className="ranking-track"><span style={{width:`${Math.max(0,row.value/max*100)}%`,background:chartColors[i%chartColors.length]}}/></div></div>)}</div>}</article>;
  };
  const outputChart=(title:string,data:OutputSnapshot|null,icon:ReactNode)=>{
   const max=Math.max(1,data?.planned||0,data?.accepted||0);
   return <article className="panel analytics-panel"><div className="panel-heading"><div><h2>{title}</h2><p>{t.period}</p></div>{icon}</div>{!data?<div className="empty-state">{t.noChart}</div>:<div className="output-chart">{[{label:t.planned,value:data.planned,color:"#64748b"},{label:t.accepted,value:data.accepted,color:"#10b981"}].map(row=><div className="output-chart-row" key={row.label}><div><span>{row.label}</span><strong>{chartNumber(row.value)}</strong></div><div className="output-chart-track"><span style={{width:`${row.value/max*100}%`,background:row.color}}/></div></div>)}</div>}</article>;
  };
  if(key==="topCustomers")return ranking(t.topCustomersChart,topCustomers);
  if(key==="topProducts")return ranking(t.topProductsChart,topProducts);
  if(key==="topWarehouses")return ranking(t.warehouseChart,topWarehouses);
  if(key==="production")return outputChart(t.productionChart,productionSnapshot,<Boxes size={20}/>);
  if(key==="subcontracting")return outputChart(t.subcontractingChart,subcontractSnapshot,<ShoppingBag size={20}/>);
  if(key==="trend"){
   const max=Math.max(1,...monthly.map(m=>m.count));
   const points=monthly.map((m,i)=>({x:28+i*60,y:126-(m.count/max)*98,...m}));
   return <article className="panel analytics-panel"><div className="panel-heading"><div><h2>{t.trend}</h2><p>{t.period}</p></div><Activity size={20}/></div>{trendRows.length===0?<div className="empty-state">{t.noChart}</div>:<div className="svg-chart-wrap"><svg className="svg-chart line-chart" viewBox="0 0 360 166" role="img" aria-label={t.trend}><line x1="20" y1="28" x2="342" y2="28" className="chart-gridline"/><line x1="20" y1="77" x2="342" y2="77" className="chart-gridline"/><line x1="20" y1="126" x2="342" y2="126" className="chart-gridline"/><polyline points={points.map(p=>`${p.x},${p.y}`).join(" ")} className="chart-line"/>{points.map((p,i)=><g key={i}><circle cx={p.x} cy={p.y} r="4" className="chart-point"><title>{p.label}: {p.count}</title></circle><text x={p.x} y="151" textAnchor="middle" className="chart-axis-label">{p.label}</text><text x={p.x} y={Math.max(15,p.y-10)} textAnchor="middle" className="chart-value-label">{p.count}</text></g>)}</svg></div>}<div className="analytics-footnote">{t.volume}: <strong>{trendRows.length.toLocaleString("en-US")}</strong></div></article>;
  }
  if(key==="comparison"){
   const values=monthly.slice(-6).map(m=>({label:m.label,sales:monthlyValues[m.key]?.sales||0,purchases:monthlyValues[m.key]?.purchases||0}));
   const max=Math.max(1,...values.flatMap(v=>[v.sales,v.purchases]));
   const hasValues=values.some(v=>v.sales>0||v.purchases>0);
   return <article className="panel analytics-panel"><div className="panel-heading"><div><h2>{t.comparison}</h2><p>{ar?"القيم الشهرية بالعملة الأساسية":"Monthly values in base currency"}</p></div><ShoppingCart size={20}/></div>{!hasValues?<div className="empty-state">{t.noChart}</div>:<><div className="svg-chart-wrap"><svg className="svg-chart grouped-chart" viewBox="0 0 360 166" role="img" aria-label={t.comparison}><line x1="18" y1="126" x2="344" y2="126" className="chart-gridline"/><line x1="18" y1="76" x2="344" y2="76" className="chart-gridline"/>{values.map((v,i)=>{const x=27+i*54;const sh=v.sales/max*92,ph=v.purchases/max*92;return <g key={i}><rect x={x} y={126-sh} width="17" height={sh} rx="4" fill="#3b82f6"><title>{t.salesLabel}: {chartNumber(v.sales)}</title></rect><rect x={x+20} y={126-ph} width="17" height={ph} rx="4" fill="#10b981"><title>{t.purchasesLabel}: {chartNumber(v.purchases)}</title></rect><text x={x+18} y="148" textAnchor="middle" className="chart-axis-label">{v.label}</text></g>;})}</svg></div><div className="chart-legend"><span><i className="legend-sales"/>{t.salesLabel}</span><span><i className="legend-purchases"/>{t.purchasesLabel}</span></div></>}</article>;
  }
  if(key==="typeDistribution"){
   const total=typeCounts.reduce((sum,[,count])=>sum+count,0),circumference=2*Math.PI*48;
   let offset=0;
   return <article className="panel analytics-panel"><div className="panel-heading"><div><h2>{t.typeDistribution}</h2><p>{t.period}</p></div><ClipboardList size={20}/></div>{!total?<div className="empty-state">{t.noChart}</div>:<div className="donut-chart-layout"><div className="donut-chart-wrap"><svg viewBox="0 0 140 140" className="donut-chart" role="img" aria-label={t.typeDistribution}><circle cx="70" cy="70" r="48" fill="none" stroke="var(--chart-track)" strokeWidth="18"/>{typeCounts.map(([type,count],i)=>{const length=count/total*circumference;const current=offset;offset+=length;return <circle key={type} cx="70" cy="70" r="48" fill="none" stroke={chartColors[i%chartColors.length]} strokeWidth="18" strokeDasharray={`${length} ${circumference-length}`} strokeDashoffset={-current} transform="rotate(-90 70 70)"><title>{documentName(type)}: {count}</title></circle>;})}<text x="70" y="66" textAnchor="middle" className="donut-total">{total.toLocaleString("en-US")}</text><text x="70" y="83" textAnchor="middle" className="donut-caption">{ar?"مستند":"Documents"}</text></svg></div><div className="donut-legend">{typeCounts.map(([type,count],i)=><div key={type}><span><i style={{background:chartColors[i%chartColors.length]}}/>{documentName(type)}</span><strong className={(((count/total*100))<0?"negative-value":"")}>{(count/total*100).toLocaleString("en-US",{maximumFractionDigits:1})}%</strong></div>)}</div></div>}</article>;
  }
  return null;
 };
 return <section>
  <div className="page-heading"><div><div className="eyebrow">MS Factory ERP</div><h1>{t.title}</h1><p>{t.subtitle}</p></div><div className="dashboard-actions"><div className="dashboard-tabs"><button className={view==="overview"?"selected":""} onClick={()=>setView("overview")}>{t.title}</button><button className={view==="analytics"?"selected":""} onClick={()=>setView("analytics")}><BarChart3 size={15}/>{t.analytics}</button></div></div></div>
  {shortcutKeys&&shortcutKeys.length>0&&<div className="dashboard-shortcuts"><strong>{ar?"اختصارات سريعة":"Quick actions"}</strong><div className="dashboard-shortcuts-row">{shortcutKeys.map(key=>{const s=DASHBOARD_SHORTCUTS.find(x=>x.key===key);if(!s)return null;const Icon=SHORTCUT_ICONS[key]||ClipboardList;return <button key={key} type="button" className="catalog-button dashboard-shortcut" onClick={()=>onNavigate?.(s.page as TranslationKey)} title={ar?s.labelAr:s.labelEn}><Icon size={16}/>{ar?s.labelAr:s.labelEn}</button>;})}</div></div>}
  <DateRangeFilter language={language} onChange={(from,to)=>setDateRange({from,to})} onExport={exportDashboardExcel}/>
  {error&&<div className="auth-message error" role="alert">{error}</div>}
  {selectedDocument&&<div className="modal-backdrop document-detail-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget&&!detailLoading)setSelectedDocument(null);}}><div className="catalog-modal wide document-detail-modal" role="dialog" aria-modal="true"><div className="document-detail-heading"><div><span className="eyebrow">{ar?"تفاصيل المستند":"Document details"}</span><h2>{shortDocumentNumber(selectedDocument.document_number)}</h2><p>{formatDate(selectedDocument.document_date)}</p></div><button className="catalog-button icon-only-action" onClick={()=>setSelectedDocument(null)} disabled={detailLoading} title={ar?"إغلاق":"Close"} aria-label={ar?"إغلاق":"Close"}><X size={17}/></button></div>{detailLoading?<div className="empty-state">{t.loading}</div>:detailError?<div className="auth-message error">{detailError}</div>:documentDetail&&<><div className="document-detail-meta"><div><small>{t.type}</small><strong>{documentName(documentDetail.document_type)}</strong></div><div><small>{t.date}</small><strong>{formatDate(documentDetail.document_date)}</strong></div><div><small>{ar?"الطرف":"Party"}</small><strong>{documentDetail.party?(ar?documentDetail.party.name_ar:(documentDetail.party.name_en||documentDetail.party.name_ar)):"—"}</strong></div><div><small>{t.status}</small><strong>{statusName(documentDetail.status)}</strong></div></div>{documentDetail.notes&&<p>{documentDetail.notes}</p>}<div className="table-wrap document-detail-lines"><table><thead><tr><th>{ar?"الصنف":"Item"}</th><th>{ar?"المقاس/اللون":"Variant"}</th><th>{ar?"الكمية":"Qty"}</th><th>{ar?"سعر الوحدة":"Unit price"}</th><th>{ar?"الخصم":"Discount"}</th><th>{t.volume}</th></tr></thead><tbody>{documentDetail.lines.map((line:any)=><tr key={line.id}><td data-label={ar?"الصنف":"Item"}>{ar?line.product?.name_ar:(line.product?.name_en||line.product?.name_ar)||line.product?.sku||"—"}</td><td data-label={ar?"المقاس/اللون":"Variant"}>{[line.variant?.size_code,line.variant?.color_code].filter(Boolean).join(" / ")||"—"}</td><td data-label={ar?"الكمية":"Qty"} className={((Number(line.quantity))<0?"negative-value":"")}>{Number(line.quantity).toLocaleString("en-US")}</td><td data-label={ar?"سعر الوحدة":"Unit price"} className={((Number(line.unit_price))<0?"negative-value":"")}>{Number(line.unit_price).toLocaleString("en-US")}</td><td data-label={ar?"الخصم":"Discount"} className={((Number(line.discount_amount))<0?"negative-value":"")}>{Number(line.discount_amount).toLocaleString("en-US")}</td><td data-label={t.volume} className={((Number(line.line_total))<0?"negative-value":"")}>{Number(line.line_total).toLocaleString("en-US")}</td></tr>)}</tbody><tfoot><tr><th>{ar?"الإجمالي":"Total"}: {documentDetail.lines.length}</th><th/><th className={documentDetail.lines.reduce((sum:number,line:any)=>sum+Number(line.quantity),0)<0?"negative-value":""}>{documentDetail.lines.reduce((sum:number,line:any)=>sum+Number(line.quantity),0).toLocaleString("en-US")}</th><th/><th className={documentDetail.lines.reduce((sum:number,line:any)=>sum+Number(line.discount_amount||0),0)<0?"negative-value":""}>{documentDetail.lines.reduce((sum:number,line:any)=>sum+Number(line.discount_amount||0),0).toLocaleString("en-US")}</th><th className={documentDetail.lines.reduce((sum:number,line:any)=>sum+Number(line.line_total),0)<0?"negative-value":""}>{documentDetail.lines.reduce((sum:number,line:any)=>sum+Number(line.line_total),0).toLocaleString("en-US")}</th></tr></tfoot></table></div><div className="document-detail-total"><span>{ar?"إجمالي المستند":"Document total"}</span><strong className={((documentDetail.lines.reduce((sum:number,line:any)=>sum+Number(line.line_total),0))<0?"negative-value":"")}>{documentDetail.lines.reduce((sum:number,line:any)=>sum+Number(line.line_total),0).toLocaleString("en-US")} <span className="currency-suffix">{currencyLabel(documentDetail.currency_code,ar)}</span></strong></div><div className="document-detail-actions">{(documentDetail.document_type==="sales_invoice"||documentDetail.document_type==="purchase_invoice")&&<button type="button" className="catalog-button primary" onClick={()=>{setDocumentIntent({id:documentDetail.id,type:documentDetail.document_type});setSelectedDocument(null);onNavigate?.((documentDetail.document_type.startsWith("sales")?"sales":"purchases") as TranslationKey);}} title={ar?"تعديل المستند":"Edit document"}><Pencil size={15}/>{ar?"تعديل":"Edit"}</button>}{(documentDetail.document_type.startsWith("sales")||documentDetail.document_type.startsWith("purchase"))&&<button type="button" className="catalog-button" onClick={()=>{setSelectedDocument(null);onNavigate?.((documentDetail.document_type.startsWith("sales")?"sales":"purchases") as TranslationKey);}} title={ar?"فتح في السجل":"Open in register"}><ExternalLink size={15}/>{ar?"فتح في السجل":"Open in register"}</button>}{(documentDetail.document_type==="sales_invoice"||documentDetail.document_type==="purchase_invoice")&&<><button type="button" className="catalog-button primary" onClick={()=>{void printInvoiceDocument(buildDetailDocument()).then(opened=>{if(!opened)window.print();});}} title={ar?"طباعة":"Print"}><Printer size={15}/>{ar?"طباعة":"Print"}</button><button type="button" className="catalog-button" onClick={()=>void shareInvoiceDocument(buildDetailDocument(),`${ar?"مرفق":"Please find"} ${buildDetailDocument().documentNumber} · ${buildDetailDocument().documentDateLabel}`)} title={ar?"مشاركة PDF":"Share PDF"}><Share2 size={15}/>{ar?"مشاركة PDF":"Share PDF"}</button></>}</div></>}</div></div>}
  {drilldown&&<div className="modal-backdrop document-detail-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget&&!drilldown.loading)setDrilldown(null);}}><div className="catalog-modal wide document-detail-modal" role="dialog" aria-modal="true" aria-label={drilldown.title||(ar?"تفاصيل المؤشر":"Metric details")}><div className="document-detail-heading"><div><span className="eyebrow">{ar?"تفاصيل المؤشر":"Metric details"}</span><h2>{drilldown.title||(ar?"جارٍ التحميل...":"Loading...")}</h2>{drilldown.data&&<p>{drilldown.data.rows.length.toLocaleString("en-US")} {ar?"سجل":"records"}</p>}</div><button type="button" className="catalog-button icon-only-action" onClick={()=>setDrilldown(null)} disabled={drilldown.loading} title={ar?"إغلاق":"Close"} aria-label={ar?"إغلاق":"Close"}><X size={17}/></button></div>{drilldown.loading?<div className="empty-state">{t.loading}</div>:drilldown.error?<div className="auth-message error" role="alert">{drilldown.error}</div>:drilldown.data&&<><div className="table-wrap"><table><thead><tr>{drilldown.data.columns.map(col=><th key={col.key}>{col.label}</th>)}</tr></thead><tbody>{drilldown.data.rows.map((row,ri)=><tr key={ri}>{drilldown.data!.columns.map(col=>{const value=row[col.key];const numeric=col.format==="number"||col.format==="qty"||col.format==="currency";const negative=numeric&&Number(value)<0;return <td key={col.key} className={negative?"negative-value":""}>{drilldownCell(value,col,drilldown.data!)}</td>;})}</tr>)}</tbody>{drilldown.data.showTotals!==false&&<tfoot><tr>{drilldown.data.columns.map((col,ci)=>{const numeric=col.format==="number"||col.format==="qty"||col.format==="currency";if(ci===0)return <th key={col.key}>{ar?"الإجمالي":"Total"}: {drilldown.data!.rows.length}</th>;if(!numeric||col.sum===false)return <th key={col.key}/>;const total=drilldown.data!.rows.reduce((sum,row)=>sum+Number(row[col.key]||0),0);return <th key={col.key} className={total<0?"negative-value":""}>{total.toLocaleString("en-US",{minimumFractionDigits:col.format==="currency"?2:0,maximumFractionDigits:col.format==="currency"?2:0})}{col.format==="currency"&&drilldown.data!.currency&&<span className="currency-suffix"> {currencyLabel(drilldown.data!.currency,ar)}</span>}</th>;})}</tr></tfoot>}</table></div>{drilldown.data.rows.length===0&&<div className="empty-state">{ar?"لا توجد بيانات لهذا المؤشر.":"No data for this metric."}</div>}</>}</div></div>}
  {view==="overview"?<>
   <section className="metrics">{visibleCards.map(({key,value,icon:Icon})=><button type="button" className="metric-card metric-card-clickable" data-metric={key} key={key} onClick={()=>void openDrilldown(key)}><div className="metric-top"><span>{t[key as keyof typeof t]}</span><div className="metric-icon"><Icon size={19}/></div></div><strong><span className={value<0?"negative-value":""}>{value.toLocaleString("en-US")}</span>{(key==="salesInvoices"||key==="purchaseInvoices")&&<span className="currency-suffix"> {currencyLabel(baseFinance?.currency||baseCurrency,ar)}</span>}</strong><small>{t.open}<ArrowUpRight size={12}/></small></button>)}</section>{treasurySnapshot&&<section className="dashboard-financial-summary"><div className="panel-heading"><div><h2>{ar?"أرصدة الخزائن والبنوك":"Cash & Bank Balances"}</h2><p>{ar?"بالعملة الأساسية":"In base currency"}</p></div><Activity size={19}/></div><div className="dashboard-financial-grid"><article className="panel dashboard-financial-card dashboard-financial-card-clickable" role="button" tabIndex={0} onClick={()=>void openDrilldown("cash")} onKeyDown={e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();void openDrilldown("cash");}}}><strong>{ar?"الخزائن":"Cash"}</strong><div><span>{ar?"الرصيد":"Balance"}</span><b><span className={treasurySnapshot.cash<0?"negative-value":""}>{treasurySnapshot.cash.toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:2})}</span> <span className="currency-suffix">{currencyLabel(treasurySnapshot.currency,ar)}</span></b></div></article><article className="panel dashboard-financial-card dashboard-financial-card-clickable" role="button" tabIndex={0} onClick={()=>void openDrilldown("bank")} onKeyDown={e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();void openDrilldown("bank");}}}><strong>{ar?"البنوك":"Banks"}</strong><div><span>{ar?"الرصيد":"Balance"}</span><b><span className={treasurySnapshot.bank<0?"negative-value":""}>{treasurySnapshot.bank.toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:2})}</span> <span className="currency-suffix">{currencyLabel(treasurySnapshot.currency,ar)}</span></b></div></article></div></section>}{inventorySnapshot&&<section className="dashboard-financial-summary"><div className="panel-heading"><div><h2>{ar?"تقييم المخزون":"Inventory Valuation"}</h2><p>{ar?"حسب حركات المخزون المسجلة":"Based on recorded stock movements"}</p></div><Boxes size={19}/></div><div className="dashboard-financial-grid"><article className="panel dashboard-financial-card dashboard-financial-card-clickable" role="button" tabIndex={0} onClick={()=>void openDrilldown("inventoryValue")} onKeyDown={e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();void openDrilldown("inventoryValue");}}}><strong>{ar?"قيمة المخزون":"Inventory Value"}</strong><div><span>{ar?"القيمة":"Value"}</span><b><span className={inventorySnapshot.value<0?"negative-value":""}>{inventorySnapshot.value.toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:2})}</span> <span className="currency-suffix">{currencyLabel(inventorySnapshot.currency,ar)}</span></b></div></article><article className="panel dashboard-financial-card dashboard-financial-card-clickable" role="button" tabIndex={0} onClick={()=>void openDrilldown("inventoryItems")} onKeyDown={e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();void openDrilldown("inventoryItems");}}}><strong>{ar?"أصناف لها رصيد":"Items with Stock"}</strong><div><span>{ar?"عدد الأصناف":"Items"}</span><b>{inventorySnapshot.items.toLocaleString("en-US")}</b></div></article></div></section>}{profitCashSnapshot&&<section className="dashboard-financial-summary"><div className="panel-heading"><div><h2>{ar?"الربحية والتدفقات النقدية":"Profitability & Cash Flow"}</h2><p>{ar?"محسوبة من القيود اليومية المرحلة فقط":"Calculated from posted journal entries only"}</p></div><Activity size={19}/></div><div className="dashboard-financial-grid">{[{key:"revenue",label:ar?"الإيرادات":"Revenue",value:profitCashSnapshot.revenue},{key:"net",label:ar?"صافي الربح":"Net Profit",value:profitCashSnapshot.net},{key:"cashIn",label:ar?"التدفقات الداخلة":"Cash Inflow",value:profitCashSnapshot.cashIn},{key:"cashOut",label:ar?"التدفقات الخارجة":"Cash Outflow",value:profitCashSnapshot.cashOut}].map(item=><article className="panel dashboard-financial-card dashboard-financial-card-clickable" role="button" tabIndex={0} key={item.key} onClick={()=>void openDrilldown(item.key)} onKeyDown={e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();void openDrilldown(item.key);}}}><strong>{item.label}</strong><div><span>{item.key==="net"?(ar?"صافي":"Net"):(ar?"القيمة":"Value")}</span><b><span className={item.value<0?"negative-value":""}>{item.value.toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:2})}</span> <span className="currency-suffix">{currencyLabel(profitCashSnapshot.currency,ar)}</span></b></div></article>)}</div></section>}{dueSnapshot&&(dueSnapshot.overdueCount>0||dueSnapshot.dueSoonCount>0)&&<section className="dashboard-financial-summary"><div className="panel-heading"><div><h2>{t.dueAlerts}</h2><p>{ar?"الفواتير المرحلة المستحقة":"Posted invoices with outstanding balances"}</p></div><Activity size={19}/></div><div className="dashboard-financial-grid"><article className="panel dashboard-financial-card dashboard-financial-card-clickable" role="button" tabIndex={0} onClick={()=>void openDrilldown("overdue")} onKeyDown={e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();void openDrilldown("overdue");}}}><strong>{t.overdue}</strong><div><span>{dueSnapshot.overdueCount.toLocaleString("en-US")} {ar?"مستند":"documents"}</span><b><span className={dueSnapshot.overdue<0?"negative-value":""}>{dueSnapshot.overdue.toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:2})}</span> <span className="currency-suffix">{currencyLabel(dueSnapshot.currency,ar)}</span></b></div></article><article className="panel dashboard-financial-card dashboard-financial-card-clickable" role="button" tabIndex={0} onClick={()=>void openDrilldown("dueSoon")} onKeyDown={e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();void openDrilldown("dueSoon");}}}><strong>{t.dueSoon}</strong><div><span>{dueSnapshot.dueSoonCount.toLocaleString("en-US")} {ar?"مستند":"documents"}</span><b><span className={dueSnapshot.dueSoon<0?"negative-value":""}>{dueSnapshot.dueSoon.toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:2})}</span> <span className="currency-suffix">{currencyLabel(dueSnapshot.currency,ar)}</span></b></div></article></div></section>}{arApSnapshot&&<section className="dashboard-financial-summary"><div className="panel-heading"><div><h2>{ar?"المديونيات القائمة":"Outstanding Receivables & Payables"}</h2><p>{ar?"بعد التسويات والمرتجعات المرحلة":"After posted allocations and returns"}</p></div><Activity size={19}/></div><div className="dashboard-financial-grid"><article className="panel dashboard-financial-card dashboard-financial-card-clickable" role="button" tabIndex={0} onClick={()=>void openDrilldown("receivables")} onKeyDown={e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();void openDrilldown("receivables");}}}><strong>{ar?"مستحق من العملاء":"Customer Receivables"}</strong><div><span>{ar?"الرصيد":"Balance"}</span><b><span className={arApSnapshot.receivables<0?"negative-value":""}>{arApSnapshot.receivables.toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:2})}</span> <span className="currency-suffix">{currencyLabel(arApSnapshot.currency,ar)}</span></b></div></article><article className="panel dashboard-financial-card dashboard-financial-card-clickable" role="button" tabIndex={0} onClick={()=>void openDrilldown("payables")} onKeyDown={e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();void openDrilldown("payables");}}}><strong>{ar?"مستحق للموردين":"Supplier Payables"}</strong><div><span>{ar?"الرصيد":"Balance"}</span><b><span className={arApSnapshot.payables<0?"negative-value":""}>{arApSnapshot.payables.toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:2})}</span> <span className="currency-suffix">{currencyLabel(arApSnapshot.currency,ar)}</span></b></div></article></div></section>}{financeTotals.some(row=>row.currency!==baseCurrency)&&<section className="dashboard-financial-summary"><div className="panel-heading"><div><h2>{t.financialSnapshot}</h2><p>{t.lastSixMonths}</p></div><Activity size={19}/></div><div className="dashboard-financial-grid">{financeTotals.filter(row=>row.currency!==baseCurrency).map(row=><article className="panel dashboard-financial-card dashboard-financial-card-clickable" role="button" tabIndex={0} key={currencyLabel(row.currency,ar)} onClick={()=>void openDrilldown(`currency:${row.currency}`)} onKeyDown={e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();void openDrilldown(`currency:${row.currency}`);}}}><strong>{currencyLabel(row.currency,ar)}</strong><div><span>{t.salesValue}</span><b><span className={row.sales<0?"negative-value":""}>{row.sales.toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:2})}</span></b></div><div><span>{t.purchaseValue}</span><b><span className={row.purchases<0?"negative-value":""}>{row.purchases.toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:2})}</span></b></div></article>)}</div></section>}
   <article className="panel activity-panel"><div className="panel-heading"><div><h2>{t.recent}</h2><p>{t.subtitle}</p></div><ClipboardList size={20}/></div>
    <div className="table-wrap"><table><thead><tr><th>{t.number}</th><th>{t.type}</th><th>{t.date}</th><th>{t.status}</th></tr></thead><tbody>{recent.map(row=><tr key={row.id} className="clickable-document-row" onClick={()=>void openDocument(row)} tabIndex={0} onKeyDown={e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();void openDocument(row);}}}><td className="document-number">{shortDocumentNumber(row.document_number)}</td><td>{documentName(row.document_type)}</td><td>{formatDate(row.document_date)}</td><td><span className={`status status-${row.status}`}>{statusName(row.status)}</span></td></tr>)}</tbody><tfoot><tr><th>{ar?"الإجمالي":"Total"}: {recent.length}</th><th/><th/><th/></tr></tfoot></table>{loading&&<div className="empty-state">{t.loading}</div>}{!loading&&recent.length===0&&<div className="empty-state">{t.empty}</div>}</div>
   </article>
  </>:<div className="analytics-workspace"><div className="dashboard-chart-grid">{visibleCharts.map(key=><div className="dashboard-chart-slot" key={key}>{renderChart(key)}</div>)}</div>{visibleCharts.length===0&&<div className="empty-state">{ar?"لم تختر أي رسم بياني. يمكنك تفعيل الرسوم من الإعدادات.":"No charts selected. Enable charts in Settings."}</div>}</div>}
 </section>;
}
