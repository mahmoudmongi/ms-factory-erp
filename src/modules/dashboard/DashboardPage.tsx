import { currencyLabel, formatDate, shortDocumentNumber, cleanDisplayNote } from "../../lib/format";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useErpRealtimeRefresh } from "../../lib/realtime";
import { Activity, Boxes, Package, Users, ClipboardList, BarChart3, X, ShoppingCart, ShoppingBag, Printer, Share2, ExternalLink, Pencil, Receipt, Banknote, ArrowRightLeft, Undo2, PackagePlus, Factory, History, Wallet, Landmark, AlertTriangle, Clock, LoaderCircle } from "lucide-react";
import { DASHBOARD_SHORTCUTS } from "../../lib/dashboardShortcuts";
import { printInvoiceDocument, shareInvoiceDocument, type InvoiceDocumentData } from "../../lib/invoiceDocument";
import type { Language, TranslationKey } from "../../i18n";
import { supabase } from "../../lib/supabase";
import { getErpScope, getDatabaseError, fetchRowsInChunks, fetchAllRows, localDateString } from "../../lib/erp";
import { getOrLoadCached, invalidateQueryCache } from "../../lib/queryCache";
import DateRangeFilter from "../../components/DateRangeFilter";
import { companyDisplayName, getCachedBranding } from "../../lib/branding";
import { loadDashboardDrilldown, type DrillColumn, type Drilldown } from "./dashboardDrilldown";
import { docStatusLabel } from "../../lib/labels";
import { fetchPartyBalancesMap } from "../../lib/partyBalances";
import { setDocumentIntent } from "../../lib/documentIntent";
import DocumentQuickEditModal from "./DocumentQuickEditModal";

type DocumentRow={id:string;document_number:string;document_type:string;document_date:string;status:string;party_id:string|null;currency_code:string;header_discount_amount:number|null;exchange_rate:number|null};
type RecentMeta={party?:string;total?:number;warehouse?:string;paid?:number;outstanding?:number;paymentStatus?:string};
type Stats={products:number;warehouses:number;parties:number;documents:number;salesInvoices:number;purchaseInvoices:number};
type Monthly={key:string;label:string;count:number;sales:number;purchases:number};
type FinanceTotal={currency:string;sales:number;purchases:number};
type TreasurySnapshot={currency:string;cash:number;bank:number;wallets:number};
type ArApSnapshot={currency:string;receivables:number;payables:number};
type DueSnapshot={currency:string;overdue:number;dueSoon:number;overdueCount:number;dueSoonCount:number;overdueSales:number;overdueSalesCount:number;overduePurchases:number;overduePurchasesCount:number};
type ProfitCashSnapshot={currency:string;revenue:number;costs:number;expenses:number;net:number;cashIn:number;cashOut:number};
type InventorySnapshot={currency:string;value:number;items:number};
type RankRow={label:string;value:number};
type OutputSnapshot={planned:number;accepted:number};
type ReturnsSnapshot={sales:number;purchases:number};
async function fetchAll(query:any){const result=await fetchAllRows<any>(query);if(result.error)throw result.error;return result.data||[];}
async function cachedRows<T>(query:any,key:string,force=false){return getOrLoadCached<T[]>(key,async()=>fetchAll(query),{force,ttlMs:120_000});}
async function cachedResult<T>(query:any,key:string,force=false):Promise<T>{return getOrLoadCached<T>(key,async()=>{const result=await query;if(result.error)throw result.error;return result;},{force,ttlMs:120_000});}
const copy={
 ar:{title:"لوحة التحكم",subtitle:"ملخص مباشر للبيانات المسجلة في قاعدة بيانات الشركة",products:"الأصناف",warehouses:"المخازن",parties:"العملاء والموردون",documents:"المستندات",salesInvoices:"قيمة المبيعات المرحلة",purchaseInvoices:"قيمة المشتريات المرحلة",recent:"أحدث المستندات",number:"رقم المستند",type:"النوع",date:"التاريخ",status:"الحالة",party:"الطرف",total:"الإجمالي",warehouse:"المخزن",paidAmt:"المدفوع",outstandingAmt:"المتبقي",paymentStatus:"حالة السداد",empty:"لا توجد مستندات مسجلة حتى الآن.",loading:"جارٍ تحميل ملخص النظام...",refresh:"تحديث",error:"تعذر تحميل ملخص النظام.",sales:"بيع",sales_order:"أمر بيع",sales_invoice:"فاتورة بيع",purchase:"شراء",purchase_order:"أمر شراء",purchase_invoice:"فاتورة شراء",sales_return:"مرتجع بيع",purchase_return:"مرتجع شراء",draft:"مسودة",posted:"مرحل",cancelled:"ملغي",other:"مستند",active:"مسجل",notConfigured:"إعداد الاتصال بقاعدة البيانات غير مكتمل.",analytics:"مركز التحليلات",trend:"حركة المستندات خلال آخر 6 أشهر",volume:"عدد المستندات",open:"فتح التفاصيل",noChart:"لا توجد بيانات كافية لعرض الرسم البياني.",period:"آخر 6 أشهر",comparison:"المبيعات والمشتريات والتصنيع",typeDistribution:"توزيع المستندات حسب النوع",salesLabel:"مبيعات",purchasesLabel:"مشتريات",financialSnapshot:"ملخص القيم المالية",lastSixMonths:"آخر 6 أشهر",salesValue:"قيمة المبيعات المرحلة",purchaseValue:"قيمة المشتريات المرحلة",dueAlerts:"تنبيهات الاستحقاق",overdue:"متأخر السداد",dueSoon:"مستحق خلال 7 أيام",topCustomersChart:"أفضل العملاء حسب المبيعات",topProductsChart:"أفضل الأصناف حسب المبيعات",productionChart:"إنتاج التصنيع الداخلي",subcontractingChart:"إنتاج التصنيع لدى الغير",warehouseChart:"قيمة المخزون حسب المخزن",planned:"المخطط",accepted:"المقبول",expensesChart:"توزيع المصروفات",purchasesWarehouseChart:"المشتريات حسب المخزن",topProductsQtyChart:"أفضل الأصناف بالكمية المباعة",alerts:"تنبيهات",lowStock:"أصناف تحتاج إعادة طلب",openOrders:"أوامر تصنيع مفتوحة",manufacturedValue:"قيمة الإنتاج المستلم",salesReturnsLabel:"مرتجعات المبيعات",purchaseReturnsLabel:"مرتجعات المشتريات",expensesLabel:"المصروفات",kManufactured:"قيمة التصنيع",kCash:"النقدية والبنوك",kReceivable:"مستحق لنا",kPayable:"مستحق علينا",kAvgSale:"متوسط الفاتورة",kSalesCount:"عدد فواتير البيع",kPurCount:"عدد فواتير الشراء",kAvgPur:"متوسط فاتورة الشراء",kNetProfit:"صافي الربح",kStockValue:"قيمة المخزون",kMargin:"هامش صافي الربح %",kSaleReturns:"مرتجعات البيع",kPurReturns:"مرتجعات الشراء",kCashIn:"داخل الخزائن والبنوك",kCashOut:"خارج الخزائن والبنوك",kNetCash:"صافي حركة النقدية",kWorking:"صافي أرصدة العملاء والموردين",kProduced:"إيصالات الإنتاج",kStockMovements:"حركات المخزون",kLowStock:"أصناف تحت الحد",kCustomers:"عدد العملاء",kSuppliers:"عدد الموردين",kIncome:"الإيرادات",kExpensesVal:"المصروفات",kGrossMargin:"هامش مجمل الربح %",kCashBoxes:"عدد الخزائن والبنوك",kOpenProduction:"أوامر إنتاج جارية",kMoves:"حركات الفترة",kStockUnits:"وحدات المخزون",cashMovementChart:"حركة النقدية والبنوك",cashInLabel:"داخل",cashOutLabel:"خارج",agingChart:"أعمار الذمم المدينة",purchasesTypeChart:"المشتريات حسب نوع المخزن",alertsChart:"تنبيهات",manufacturingLabel:"التصنيع",overdueDocsLabel:"مستندات متأخرة",dueSoonDocsLabel:"مستندات مستحقة قريبًا"},
 en:{title:"Dashboard",subtitle:"Live summary of records stored in the company database",products:"Items",warehouses:"Warehouses",parties:"Customers & Suppliers",documents:"Documents",salesInvoices:"Posted sales value",purchaseInvoices:"Posted purchase value",recent:"Recent Documents",number:"Document No.",type:"Type",date:"Date",status:"Status",party:"Party",total:"Total",warehouse:"Warehouse",paidAmt:"Paid",outstandingAmt:"Outstanding",paymentStatus:"Payment status",empty:"No documents have been recorded yet.",loading:"Loading system summary...",refresh:"Refresh",error:"Unable to load the dashboard.",sales:"Sales",sales_order:"Sales Order",sales_invoice:"Sales Invoice",purchase:"Purchase",purchase_order:"Purchase Order",purchase_invoice:"Purchase Invoice",sales_return:"Sales Return",purchase_return:"Purchase Return",draft:"Draft",posted:"Posted",cancelled:"Cancelled",other:"Document",active:"Recorded",notConfigured:"Database connection is not configured.",analytics:"Analytics Center",trend:"Document activity over the last 6 months",volume:"Documents",open:"Open details",noChart:"Not enough data to display this chart.",period:"Last 6 months",comparison:"Sales, purchases and manufacturing",typeDistribution:"Documents by type",salesLabel:"Sales",purchasesLabel:"Purchases",financialSnapshot:"Financial Snapshot",lastSixMonths:"Last 6 months",salesValue:"Posted Sales Value",purchaseValue:"Posted Purchase Value",dueAlerts:"Payment Due Alerts",overdue:"Overdue",dueSoon:"Due within 7 days",topCustomersChart:"Top Customers by Sales",topProductsChart:"Top Products by Sales",productionChart:"In-house Production Output",subcontractingChart:"Subcontracting Output",warehouseChart:"Stock Value by Warehouse",planned:"Planned",accepted:"Accepted",expensesChart:"Expense Distribution",purchasesWarehouseChart:"Purchases by Warehouse",topProductsQtyChart:"Top Products by Quantity Sold",alerts:"Alerts",lowStock:"Items Needing Reorder",openOrders:"Open Manufacturing Orders",manufacturedValue:"Received Production Value",salesReturnsLabel:"Sales Returns",purchaseReturnsLabel:"Purchase Returns",expensesLabel:"Expenses",kManufactured:"Manufacturing value",kCash:"Cash and banks",kReceivable:"Receivable",kPayable:"Payable",kAvgSale:"Average invoice",kSalesCount:"Sales invoices",kPurCount:"Purchase invoices",kAvgPur:"Average purchase",kNetProfit:"Net profit",kStockValue:"Inventory value",kMargin:"Net profit margin %",kSaleReturns:"Sales returns",kPurReturns:"Purchase returns",kCashIn:"Cash inflow",kCashOut:"Cash outflow",kNetCash:"Net cash movement",kWorking:"Net customer/supplier balances",kProduced:"Production receipts",kStockMovements:"Stock movements",kLowStock:"Items below minimum",kCustomers:"Customers",kSuppliers:"Suppliers",kIncome:"Revenue",kExpensesVal:"Expenses",kGrossMargin:"Gross margin %",kCashBoxes:"Cash boxes and banks",kOpenProduction:"Open production orders",kMoves:"Period movements",kStockUnits:"Stock units",cashMovementChart:"Cash and bank movement",cashInLabel:"In",cashOutLabel:"Out",agingChart:"Receivables aging",purchasesTypeChart:"Purchases by warehouse type",alertsChart:"Alerts",manufacturingLabel:"Manufacturing",overdueDocsLabel:"Overdue documents",dueSoonDocsLabel:"Due soon documents"}
};
const SHORTCUT_ICONS:Record<string,typeof ClipboardList>={newPurchaseInvoice:ShoppingCart,newSalesInvoice:ShoppingBag,newReceiptVoucher:Receipt,newPaymentVoucher:Banknote,newTransfer:ArrowRightLeft,purchaseOrder:ClipboardList,salesOrder:ClipboardList,goodsReceipt:Package,salesReturn:Undo2,purchaseReturn:Undo2,newProduct:PackagePlus,productionOrder:Factory,stockCount:Boxes,partyStatement:Users,reports:BarChart3,timeline:History};
export default function DashboardPage({language,onNavigate,widgetKeys,chartKeys,shortcutKeys,financialKeys,isActive=true,canWriteSales=false,canWritePurchases=false}:{language:Language;onNavigate?:(key:TranslationKey,voucherSide?: "receipt"|"payment",shortcutKey?:string)=>void;widgetKeys?:string[];chartKeys?:string[];shortcutKeys?:string[];financialKeys?:string[];isActive?:boolean;canWriteSales?:boolean;canWritePurchases?:boolean}){
 const ar=language==="ar",t=copy[language];
 const [quickEditOpen,setQuickEditOpen]=useState(false);
 const pullStartRef=useRef<number|null>(null);
 const pullFiredRef=useRef(false);
 const pullReadyRef=useRef(false);
 const pullStartedAtRef=useRef(0);
 const pullScrollerRef=useRef<HTMLElement|null>(null);
 const [pullReady,setPullReady]=useState(false);
 const realtimeReloadRef=useRef(0),realtimeTimerRef=useRef<ReturnType<typeof setTimeout>|null>(null);
 const [pullY,setPullY]=useState(0);
 const [stats,setStats]=useState<Stats>({products:0,warehouses:0,parties:0,documents:0,salesInvoices:0,purchaseInvoices:0}),[recent,setRecent]=useState<DocumentRow[]>([]),[recentMeta,setRecentMeta]=useState<Record<string,RecentMeta>>({}),[trendRows,setTrendRows]=useState<{document_date:string;document_type:string;status:string}[]>([]),[financeTotals,setFinanceTotals]=useState<FinanceTotal[]>([]),[baseCurrency,setBaseCurrency]=useState("EGP"),[treasurySnapshot,setTreasurySnapshot]=useState<TreasurySnapshot|null>(null),[arApSnapshot,setArApSnapshot]=useState<ArApSnapshot|null>(null),[dueSnapshot,setDueSnapshot]=useState<DueSnapshot|null>(null),[profitCashSnapshot,setProfitCashSnapshot]=useState<ProfitCashSnapshot|null>(null),[inventorySnapshot,setInventorySnapshot]=useState<InventorySnapshot|null>(null),[topCustomers,setTopCustomers]=useState<RankRow[]>([]),[topProducts,setTopProducts]=useState<RankRow[]>([]),[topWarehouses,setTopWarehouses]=useState<RankRow[]>([]),[returnsSnapshot,setReturnsSnapshot]=useState<ReturnsSnapshot|null>(null),[lowStockCount,setLowStockCount]=useState<number|null>(null),[openOrdersCount,setOpenOrdersCount]=useState<number|null>(null),[manufacturedValue,setManufacturedValue]=useState<number|null>(null),[expensesByAccount,setExpensesByAccount]=useState<RankRow[]>([]),[purchasesByWarehouse,setPurchasesByWarehouse]=useState<RankRow[]>([]),[topProductsQty,setTopProductsQty]=useState<RankRow[]>([]),[productionSnapshot,setProductionSnapshot]=useState<OutputSnapshot|null>(null),[subcontractSnapshot,setSubcontractSnapshot]=useState<OutputSnapshot|null>(null),[loading,setLoading]=useState(true),[dateRange,setDateRange]=useState({from:"",to:""}),[error,setError]=useState(""),[view,setView]=useState<"overview"|"analytics">("overview"),[selectedDocument,setSelectedDocument]=useState<DocumentRow|null>(null),[documentDetail,setDocumentDetail]=useState<any>(null),[detailLoading,setDetailLoading]=useState(false),[detailError,setDetailError]=useState(""),[monthlyValues,setMonthlyValues]=useState<Record<string,{sales:number;purchases:number}>>({}),[drilldown,setDrilldown]=useState<{title:string;loading:boolean;error:string;data:Drilldown|null}|null>(null),[periodCounts,setPeriodCounts]=useState({sales:0,purchases:0,moves:0}),[partyKindCounts,setPartyKindCounts]=useState<{customers:number;suppliers:number}|null>(null),[cashBoxesCount,setCashBoxesCount]=useState<number|null>(null),[stockUnitsTotal,setStockUnitsTotal]=useState<number|null>(null),[stockMovementsCount,setStockMovementsCount]=useState<number|null>(null),[productionReceiptsCount,setProductionReceiptsCount]=useState<number|null>(null),[agingRows,setAgingRows]=useState<RankRow[]>([]),[cashMonthly,setCashMonthly]=useState<{key:string;balance:number}[]>([]),[manufacturedByMonth,setManufacturedByMonth]=useState<Record<string,number>>({}),[purchasesByWarehouseType,setPurchasesByWarehouseType]=useState<RankRow[]>([]);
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
    cachedResult<any>(supabase.from("documents").select("id,document_number,document_type,document_date,status,party_id,currency_code,header_discount_amount,exchange_rate",{count:"exact"}).eq("branch_id",scope.branchId).order("document_date",{ascending:false}).limit(8),dashboardKey+"recent-documents",force),
    view==="analytics"?cachedRows<{document_date:string;document_type:string;status:string}>(withDashboardDateRange(supabase.from("documents").select("document_date,document_type,status").eq("branch_id",scope.branchId),"document_date").order("document_date",{ascending:true}),dashboardKey+"trend:"+periodKey,force).then(data=>({data,error:null})):Promise.resolve({data:[],error:null}),
    cachedResult<any>(supabase.from("documents").select("id",{count:"exact",head:true}).eq("branch_id",scope.branchId).eq("document_type","sales_invoice").eq("status","posted"),dashboardKey+"sales-count",force),
    cachedResult<any>(supabase.from("documents").select("id",{count:"exact",head:true}).eq("branch_id",scope.branchId).eq("document_type","purchase_invoice").eq("status","posted"),dashboardKey+"purchase-count",force)
   ]);
   for(const x of [p,w,pa,d,tr,si,pi])if(x.error)throw x.error;
   setStats({products:p.count||0,warehouses:w.count||0,parties:pa.count||0,documents:d.count||0,salesInvoices:si.count||0,purchaseInvoices:pi.count||0});
   setRecent((d.data||[]) as DocumentRow[]);setTrendRows((tr.data||[]) as {document_date:string;document_type:string;status:string}[]);
   // Reveal the dashboard as soon as its core counts and recent documents are ready.
   // Financial/treasury aggregates continue in the background and fill their cards independently.
   setLoading(false);
   await new Promise(resolve=>setTimeout(resolve,60));
   { const recentDocs=(d.data||[]) as DocumentRow[]; if(recentDocs.length){ void (async()=>{ try{
    const recentPartyIds=[...new Set(recentDocs.map(x=>x.party_id).filter(Boolean))] as string[],recentDocIds=recentDocs.map(x=>x.id);
    const recentDocIdsKey=recentDocIds.join(",");
    const [recentPartyRes,recentLineRows,recentSettleRes,recentMetaSales,recentMetaPurch,recentMovRes]=await Promise.all([
     recentPartyIds.length?cachedResult<any>(supabase.from("parties").select("id,name_ar,name_en").in("id",recentPartyIds),dashboardKey+"recent-parties:"+recentPartyIds.join(","),force):Promise.resolve({data:[],error:null} as any),
     getOrLoadCached<any>(dashboardKey+"recent-lines:"+recentDocIdsKey,()=>fetchAll((supabase as any).from("document_lines").select("document_id,line_total").in("document_id",recentDocIds)),{force,ttlMs:120_000}),
     cachedResult<any>((supabase as any).rpc("invoice_settlement_for_branch",{p_branch_id:scope.branchId,p_invoice_ids:recentDocIds}),dashboardKey+"recent-settlements:"+recentDocIdsKey,force),
     cachedResult<any>(supabase.from("sales_invoices").select("document_id,warehouse_id").in("document_id",recentDocIds),dashboardKey+"recent-sales-meta:"+recentDocIdsKey,force),
     cachedResult<any>(supabase.from("purchase_invoices").select("document_id,warehouse_id").in("document_id",recentDocIds),dashboardKey+"recent-purchase-meta:"+recentDocIdsKey,force),
     cachedResult<any>(supabase.from("stock_movements").select("source_document_id,warehouse_id").in("source_document_id",recentDocIds),dashboardKey+"recent-movements:"+recentDocIdsKey,force)
    ]);
    const recentPartyMap=new Map<string,string>((((recentPartyRes as any).data)||[]).map((x:any)=>[x.id,ar?x.name_ar:(x.name_en||x.name_ar)]));
    const recentTotals=new Map<string,number>();for(const line of recentLineRows as any[])recentTotals.set(line.document_id,(recentTotals.get(line.document_id)||0)+Number(line.line_total||0));
    const recentSettleMap=new Map<string,any>((((recentSettleRes as any).data)||[]).map((x:any)=>[x.invoice_document_id,x]));
    const recentWhMap=new Map<string,string>();
    for(const metaRow of [...((((recentMetaSales as any).data)||[]) as any[]),...((((recentMetaPurch as any).data)||[]) as any[])])if(metaRow.warehouse_id&&!recentWhMap.has(metaRow.document_id))recentWhMap.set(metaRow.document_id,metaRow.warehouse_id);
    for(const movRow of (((recentMovRes as any).data)||[]) as any[])if(movRow.warehouse_id&&!recentWhMap.has(movRow.source_document_id))recentWhMap.set(movRow.source_document_id,movRow.warehouse_id);
    const recentWhIds=[...new Set(recentWhMap.values())];
    const recentWhRes=recentWhIds.length?await cachedResult<any>(supabase.from("warehouses").select("id,code,name_ar,name_en").in("id",recentWhIds),dashboardKey+"recent-warehouses:"+recentWhIds.join(","),force):{data:[],error:null} as any;
    const recentWhNames=new Map<string,string>((((recentWhRes as any).data)||[]).map((x:any)=>[x.id,`${ar?x.name_ar:(x.name_en||x.name_ar)}`]));
    const nextMeta:Record<string,RecentMeta>={};
    for(const doc of recentDocs){const settle=recentSettleMap.get(doc.id);nextMeta[doc.id]={party:doc.party_id?recentPartyMap.get(doc.party_id):undefined,total:recentTotals.has(doc.id)?Math.max(0,(recentTotals.get(doc.id)||0)-Number(doc.header_discount_amount||0)):undefined,warehouse:recentWhNames.get(recentWhMap.get(doc.id)||""),paid:settle?Number(settle.paid_amount||0):undefined,outstanding:settle?Number(settle.outstanding_amount||0):undefined,paymentStatus:settle?.payment_status};}
    setRecentMeta(nextMeta);
   }catch{/* recent party/total/warehouse/settlement columns are supplementary */} })(); } }
   // Independent first-phase loads start now and overlap the finance
   // chain below instead of waiting behind it: returns, treasury bundle,
   // analytics names, and the production/subcontract receipt chains.
   const returnsPromise=Promise.all([cachedResult<any>(withDashboardDateRange(supabase.from("sales_returns").select("id",{count:"exact",head:true}).eq("branch_id",scope.branchId).eq("status","posted"),"return_date"),dashboardKey+"sales-returns-count:"+periodKey,force),cachedResult<any>(withDashboardDateRange(supabase.from("purchase_returns").select("id",{count:"exact",head:true}).eq("branch_id",scope.branchId).eq("status","posted"),"return_date"),dashboardKey+"purchase-returns-count:"+periodKey,force)]);returnsPromise.catch(()=>{});
   const treasuryPromise=Promise.all([cachedResult<any>(supabase.rpc("get_treasury_balances",{p_branch_id:scope.branchId}),dashboardKey+"treasury-balances",force),cachedResult<any>(supabase.from("cash_boxes").select("gl_account_id").eq("branch_id",scope.branchId).eq("is_active",true),dashboardKey+"cash-boxes",force),cachedResult<any>(supabase.from("bank_accounts").select("gl_account_id,wallet_account_id").eq("branch_id",scope.branchId).eq("is_active",true),dashboardKey+"bank-accounts-v2",force),cachedResult<any>((supabase as any).from("wallet_accounts").select("gl_account_id").eq("branch_id",scope.branchId).eq("is_active",true),dashboardKey+"wallet-accounts",force),cachedResult<any>(supabase.from("organizations").select("base_currency").eq("id",scope.organizationId).single(),dashboardKey+"organization",force)]);treasuryPromise.catch(()=>{});
   // Top party/product names are returned by dashboard_finance_summary.
   const productionSummaryPromise=view==="analytics"?cachedResult<any>((supabase as any).rpc("dashboard_production_summary",{p_branch_id:scope.branchId,p_from_date:dateRange.from||null,p_to_date:dateRange.to||null}),dashboardKey+"production-summary:"+periodKey,force):null;if(productionSummaryPromise)productionSummaryPromise.catch(()=>{});
   // Production/subcontract outputs come from dashboard_production_summary above.
   const financeResult=await cachedResult<any>((supabase as any).rpc("dashboard_finance_summary",{p_branch_id:scope.branchId,p_from_date:dateRange.from||null,p_to_date:dateRange.to||null}),dashboardKey+"finance-summary:"+periodKey,force);
   if(financeResult.error)throw financeResult.error;
   const financeRows:any[]=financeResult.data||[];
   const financeCountsRow=financeRows.find((row:any)=>row.row_kind==="counts");
   const financeSalesCount=Number(financeCountsRow?.sales_count||0),financePurchaseCount=Number(financeCountsRow?.purchase_count||0);
   let salesReturnsCount=0,purchaseReturnsCount=0;
    try{const [salesReturnsCountResult,purchaseReturnsCountResult]=await returnsPromise;if(!salesReturnsCountResult.error)salesReturnsCount=salesReturnsCountResult.count||0;if(!purchaseReturnsCountResult.error)purchaseReturnsCount=purchaseReturnsCountResult.count||0;}catch{/* counts stay zero; server totals still shown */}
     const monthFinanceRows=financeRows.filter((row:any)=>row.row_kind==="month");
     setReturnsSnapshot({sales:monthFinanceRows.reduce((sum:number,row:any)=>sum+Number(row.sales_returns||0),0),purchases:monthFinanceRows.reduce((sum:number,row:any)=>sum+Number(row.purchase_returns||0),0)});
     setFinanceTotals(financeRows.filter((row:any)=>row.row_kind==="currency").map((row:any)=>({currency:row.currency_code,sales:Number(row.sales_amount||0)-Number(row.sales_returns||0),purchases:Number(row.purchase_amount||0)-Number(row.purchase_returns||0)})).sort((a,b)=>a.currency.localeCompare(b.currency)));
     setMonthlyValues(Object.fromEntries(monthFinanceRows.map((row:any)=>[row.month_key,{sales:Number(row.sales_amount||0)-Number(row.sales_returns||0),purchases:Number(row.purchase_amount||0)-Number(row.purchase_returns||0)}])));
    if(view==="analytics"){
     try{
      const topRows=(kind:string)=>financeRows.filter((row:any)=>row.row_kind===kind).map((row:any)=>({label:String((ar?(row.ref_name_ar||row.ref_name_en):(row.ref_name_en||row.ref_name_ar))||row.ref_id||""),value:Number(row.total_amount||row.quantity||0)})).sort((a,b)=>b.value-a.value).slice(0,5);
      setTopCustomers(topRows("party"));
      setTopProducts(topRows("product"));
      setTopProductsQty(topRows("product_qty"));
     }catch{setTopCustomers([]);setTopProducts([]);setTopProductsQty([]);}
     try{
      const productionResult=productionSummaryPromise?await productionSummaryPromise:null;
      if(!productionResult||productionResult.error)throw productionResult?.error||new Error("production summary unavailable");
      const productionRows:any[]=productionResult.data||[];
      const productionRow=productionRows.find((row:any)=>row.row_kind==="production");
      const subcontractRow=productionRows.find((row:any)=>row.row_kind==="subcontract");
      setProductionSnapshot({planned:Number(productionRow?.planned_quantity||0),accepted:Number(productionRow?.accepted_quantity||0)});
      setSubcontractSnapshot({planned:Number(subcontractRow?.planned_quantity||0),accepted:Number(subcontractRow?.accepted_quantity||0)});
     }catch{setProductionSnapshot(null);setSubcontractSnapshot(null);}
    }else{setTopCustomers([]);setTopProducts([]);setTopProductsQty([]);setProductionSnapshot(null);setSubcontractSnapshot(null);}
   const [treasuryBalances,cashAccounts,bankAccounts,walletAccounts,organization]=await treasuryPromise;
   if(!organization.error) setBaseCurrency(organization.data?.base_currency||"EGP");
    {setPeriodCounts({sales:financeSalesCount,purchases:financePurchaseCount,moves:financeSalesCount+financePurchaseCount+salesReturnsCount+purchaseReturnsCount});if(!cashAccounts.error&&!bankAccounts.error)setCashBoxesCount((cashAccounts.data||[]).length+(bankAccounts.data||[]).filter((row:any)=>!row.wallet_account_id).length);}
   if(!treasuryBalances.error&&!cashAccounts.error&&!bankAccounts.error&&!(walletAccounts as any).error&&!organization.error){
    const balanceMap=new Map((treasuryBalances.data||[]).map((row:any)=>[row.account_id,Number(row.balance_base)]));
    const cash= (cashAccounts.data||[]).reduce((sum:any,row:any)=>sum+(balanceMap.get(row.gl_account_id)||0),0);
    const bank= (bankAccounts.data||[]).filter((row:any)=>!row.wallet_account_id).reduce((sum:any,row:any)=>sum+(balanceMap.get(row.gl_account_id)||0),0);
     const wallets= (walletAccounts.data||[]).reduce((sum:any,row:any)=>sum+(balanceMap.get(row.gl_account_id)||0),0);
    setTreasurySnapshot({currency:organization.data?.base_currency||"EGP",cash,bank,wallets});
   }else setTreasurySnapshot(null);
   // Core dashboard content is already visible. The remaining snapshots below
   // (AR/AP aging, profit/cash over all journals, inventory valuation) fill in as they finish.
   await new Promise(resolve=>setTimeout(resolve,60));
   // Heavy snapshots are independent (AR/AP, profit/cash, inventory,
   // analytics movements, low-stock counts): run them concurrently instead
   // of sequentially, so each card appears when its own data lands rather
   // than after every earlier block (was ~7.7s cold for net profit).
   await Promise.all([
    (async()=>{try{
     const asOf=dateRange.to||localDateString();
     const ledgerPromise=fetchPartyBalancesMap({organizationId:scope.organizationId,branchId:scope.branchId,userId:scope.userId},force,supabase as any,asOf);ledgerPromise.catch(()=>{});
     const outstandingResult=await cachedResult<any>((supabase as any).rpc("dashboard_invoice_outstanding",{p_branch_id:scope.branchId,p_as_of_date:asOf}),dashboardKey+"invoice-outstanding:"+asOf,force);
     if(outstandingResult.error)throw outstandingResult.error;
     const invoiceRows:any[]=outstandingResult.data||[];
     let ledgerReceivables:number|null=0,ledgerPayables=0;
     try{const ledgerBalances=await ledgerPromise;for(const rawBalance of ledgerBalances.values()){if(rawBalance>0)ledgerReceivables+=rawBalance;else if(rawBalance<0)ledgerPayables-=rawBalance;}}catch{ledgerReceivables=null;}
     let receivables=0,payables=0,overdue=0,dueSoon=0,overdueCount=0,dueSoonCount=0,overdueSales=0,overdueSalesCount=0,overduePurchases=0,overduePurchasesCount=0;const agingTotals=[0,0,0,0,0];
     const dueSoonDate=(()=>{const d=new Date(asOf+"T00:00:00");d.setDate(d.getDate()+7);return localDateString(d);})();
     for(const doc of invoiceRows){
      const remaining=Number(doc.remaining||0),outstanding=remaining*Number(doc.exchange_rate||1);
      if(doc.document_type==="sales_invoice"){receivables+=outstanding;if(remaining>0.005&&doc.due_date){const agingDue=doc.due_date;const agingDays=Math.floor((new Date(asOf+"T12:00:00").getTime()-new Date(agingDue+"T12:00:00").getTime())/86400000);const agingBand=agingDays<=0?0:agingDays<=30?1:agingDays<=60?2:agingDays<=90?3:4;agingTotals[agingBand]+=outstanding;}}
      else payables+=outstanding;
      if(remaining>0.005&&doc.due_date){const dueDate=doc.due_date;if(dueDate<asOf){overdue+=outstanding;overdueCount++;if(doc.document_type==="sales_invoice"){overdueSales+=outstanding;overdueSalesCount++;}else{overduePurchases+=outstanding;overduePurchasesCount++;}}else if(dueDate<=dueSoonDate){dueSoon+=outstanding;dueSoonCount++;}}
     }
     const baseCurrency=organization?.data?.base_currency||"EGP";
     if(ledgerReceivables!==null){receivables=ledgerReceivables;payables=ledgerPayables;}
     setAgingRows(agingTotals.map((value,i)=>({label:(ar?["غير مستحقة بعد","1 إلى 30 يوم","31 إلى 60 يوم","61 إلى 90 يوم","أكثر من 90 يوم"]:["Not yet due","1 to 30 days","31 to 60 days","61 to 90 days","Over 90 days"])[i],value})));
     setArApSnapshot({currency:baseCurrency,receivables,payables});
     setDueSnapshot({currency:baseCurrency,overdue,dueSoon,overdueCount,dueSoonCount,overdueSales,overdueSalesCount,overduePurchases,overduePurchasesCount});
    }catch{setArApSnapshot(null);setDueSnapshot(null);setAgingRows([]);} })(),
    (async()=>{try{
     const totalsResult=await cachedResult<any>((supabase as any).rpc("dashboard_journal_account_totals",{p_branch_id:scope.branchId,p_from_date:dateRange.from||null,p_to_date:dateRange.to||null}),dashboardKey+"journal-account-totals:"+periodKey,force);
     if(totalsResult.error)throw totalsResult.error;
     const accountRows:any[]=totalsResult.data||[];
     const cashGlIds=new Set<string>(),cashOnlyIds=new Set<string>(),bankOnlyIds=new Set<string>();
     for(const r of (cashAccounts.data||[]))if(r.gl_account_id){cashGlIds.add(r.gl_account_id);cashOnlyIds.add(r.gl_account_id);}
     for(const r of (bankAccounts.data||[]))if(!r.wallet_account_id&&r.gl_account_id){cashGlIds.add(r.gl_account_id);bankOnlyIds.add(r.gl_account_id);}
     let revenue=0,costs=0,expenses=0,cashIn=0,cashOut=0;const expenseTotals=new Map<string,{label:string;value:number}>();
     for(const row of accountRows){
      const debit=Number(row.period_debit||0),credit=Number(row.period_credit||0);
      if(row.account_type==="revenue")revenue+=credit-debit;
      else if(row.account_type==="cost_of_sales")costs+=debit-credit;
      else if(row.account_type==="expense"){const value=debit-credit;expenses+=value;const current=expenseTotals.get(row.account_id)||{label:String((ar?(row.account_name_ar||row.account_name_en):(row.account_name_en||row.account_name_ar))||"—"),value:0};current.value+=value;expenseTotals.set(row.account_id,current);}
      if(cashGlIds.has(row.account_id)){cashIn+=debit;cashOut+=credit;}
     }
     setProfitCashSnapshot({currency:organization?.data?.base_currency||"EGP",revenue,costs,expenses,net:revenue-costs-expenses,cashIn,cashOut});
     const expenseRows=[...expenseTotals.values()].filter(row=>row.value!==0).sort((a,b)=>b.value-a.value);
     setExpensesByAccount([...expenseRows.slice(0,5),...(expenseRows.length>5?[{label:ar?"أخرى":"Other",value:expenseRows.slice(5).reduce((sum,row)=>sum+row.value,0)}]:[])]);
     {const cashEnd=dateRange.to||localDateString();try{
       const monthlyResult=await cachedResult<any>((supabase as any).rpc("dashboard_cash_monthly",{p_branch_id:scope.branchId,p_to_date:cashEnd,p_cash_account_ids:[...cashOnlyIds],p_bank_account_ids:[...bankOnlyIds]}),dashboardKey+"cash-monthly:"+cashEnd+"-"+cashOnlyIds.size+"-"+bankOnlyIds.size,force);
       if(monthlyResult.error)throw monthlyResult.error;
       const monthRows:any[]=monthlyResult.data||[];
       let running=0,cashAsOf=0,bankAsOf=0;const balances:{key:string;balance:number}[]=[];
       for(const row of monthRows){const cashNet=Number(row.cash_net||0),bankNet=Number(row.bank_net||0);cashAsOf+=cashNet;bankAsOf+=bankNet;running+=cashNet+bankNet;balances.push({key:String(row.month_key||""),balance:running});}
       setCashMonthly(balances);
       if(monthRows.length)setTreasurySnapshot(prev=>({currency:organization?.data?.base_currency||"EGP",cash:cashAsOf,bank:bankAsOf,wallets:prev?.wallets||0}));
      }catch{setCashMonthly([]);}}
    }catch{setProfitCashSnapshot(null);setExpensesByAccount([]);setCashMonthly([]);} })(),
   (async()=>{try{
    const summaryResult=await cachedResult<any>((supabase as any).rpc("dashboard_inventory_summary",{p_branch_id:scope.branchId}),dashboardKey+"inventory-summary",force);
    if(summaryResult.error)throw summaryResult.error;
    const summary=Array.isArray(summaryResult.data)?summaryResult.data[0]:summaryResult.data;
    const warehouses:any[]=Array.isArray(summary?.warehouses)?summary.warehouses:[];
    setTopWarehouses(view==="analytics"?warehouses.filter((row:any)=>Number(row.value)>0).slice(0,5).map((row:any)=>({label:String(ar?row.label_ar:(row.label_en||row.label_ar)),value:Number(row.value)})):[]);
    setInventorySnapshot({currency:organization.data?.base_currency||"EGP",value:Number(summary?.total_value||0),items:Number(summary?.item_count||0)});
    setLowStockCount(Number(summary?.low_stock_count||0));
    setStockUnitsTotal(Number(summary?.total_units||0));
   }catch{setInventorySnapshot(null);setTopWarehouses([]);setLowStockCount(null);setStockUnitsTotal(null);} })(),
    (async()=>{try{
     const movementResult=await cachedResult<any>((supabase as any).rpc("dashboard_stock_movement_summary",{p_branch_id:scope.branchId,p_from_date:dateRange.from||null,p_to_date:dateRange.to||null}),dashboardKey+"stock-movement-summary:"+periodKey,force);
     if(movementResult.error)throw movementResult.error;
     const movementRows:any[]=movementResult.data||[];
     const productionRows=movementRows.filter((row:any)=>row.movement_type==="production_receipt");
     setManufacturedValue(productionRows.reduce((sum:number,row:any)=>sum+Number(row.total_value||0),0));
     setProductionReceiptsCount(productionRows.reduce((sum:number,row:any)=>sum+Number(row.movement_count||0),0));
     {const byMonth:Record<string,number>={};for(const row of productionRows){const mk=String(row.month_key||"");byMonth[mk]=(byMonth[mk]||0)+Number(row.total_value||0);}setManufacturedByMonth(byMonth);}
     {const allMovementsCount=await cachedResult<any>(withDashboardDateRange(supabase.from("stock_movements").select("id",{count:"exact",head:true}).eq("branch_id",scope.branchId),"movement_date"),dashboardKey+"stock-movements-count:"+periodKey,force);if(!allMovementsCount.error)setStockMovementsCount(allMovementsCount.count||0);}
     const byWarehouse=new Map<string,number>();
     for(const row of movementRows.filter((row:any)=>row.movement_type==="purchase_invoice")){const warehouseLabel=(ar?(row.warehouse_name_ar):(row.warehouse_name_en||row.warehouse_name_ar));byWarehouse.set(warehouseLabel,(byWarehouse.get(warehouseLabel)||0)+Number(row.total_value||0));}
     setPurchasesByWarehouse([...byWarehouse.entries()].map(([label,value])=>({label,value})).filter(row=>row.value>0).sort((a,b)=>b.value-a.value).slice(0,8));
     {const typeLabels:Record<string,[string,string]>={raw_materials:["خامات","Raw materials"],work_in_progress:["تحت التشغيل","Work in progress"],finished_goods:["منتج تام","Finished goods"],purchased_goods:["بضاعة مشتراة","Purchased goods"],scrap:["هالك","Scrap"],subcontractor:["عهدة لدى الغير","Subcontractor custody"]};const byType=new Map<string,number>();for(const row of movementRows.filter((row:any)=>row.movement_type==="purchase_invoice")){const kind=String(row.warehouse_type||"other");const label=typeLabels[kind]?(ar?typeLabels[kind][0]:typeLabels[kind][1]):(ar?"أخرى":"Other");byType.set(label,(byType.get(label)||0)+Number(row.total_value||0));}setPurchasesByWarehouseType([...byType.entries()].map(([label,value])=>({label,value})).filter(row=>row.value>0).sort((a,b)=>b.value-a.value));}
    }catch{setManufacturedValue(null);setPurchasesByWarehouse([]);setProductionReceiptsCount(null);setManufacturedByMonth({});setPurchasesByWarehouseType([]);} })(),
    (async()=>{try{
     const [openProd,openSub,partyKindResult]=await Promise.all([
      cachedResult<any>(supabase.from("production_orders").select("id",{count:"exact",head:true}).eq("branch_id",scope.branchId).in("status",["draft","released","in_progress","ready_to_receive"]),dashboardKey+"open-production-orders",force),
      cachedResult<any>(supabase.from("subcontract_jobs").select("id",{count:"exact",head:true}).eq("branch_id",scope.branchId).in("status",["draft","in_progress","ready_to_receive"]),dashboardKey+"open-subcontract-jobs",force),
      cachedResult<any>((supabase as any).rpc("dashboard_party_kind_counts",{p_organization_id:scope.organizationId}),dashboardKey+"party-kind-counts",force)
     ]);
     setOpenOrdersCount((openProd.count||0)+(openSub.count||0));
     const counts=Array.isArray(partyKindResult.data)?partyKindResult.data[0]:partyKindResult.data;
     setPartyKindCounts({customers:Number(counts?.customers||0),suppliers:Number(counts?.suppliers||0)});
    }catch{setOpenOrdersCount(null);} })()]);
  }catch(e){setError(getDatabaseError(e,language));}finally{setLoading(false);}
 }
 async function openDocument(row:DocumentRow){
  if(!supabase)return;setSelectedDocument(row);setDocumentDetail(null);setDetailError("");setDetailLoading(true);
  try{
   const [doc,lines]=await Promise.all([
    supabase.from("documents").select("id,document_number,document_type,document_date,due_date,status,party_id,currency_code,exchange_rate,notes,header_discount_amount,header_discount_rate").eq("id",row.id).single(),
    supabase.from("document_lines").select("id,product_id,variant_id,quantity,unit_price,discount_amount,line_total,unit_code,conversion_to_base,received_quantity,accepted_quantity,rejected_quantity,legacy_source_item_name").eq("document_id",row.id)
   ]);
   if(doc.error)throw doc.error;if(lines.error&&lines.error.code!=="42P01")throw lines.error;
   let party:any=null;if(doc.data.party_id){const result=await supabase.from("parties").select("name_ar,name_en,party_code,phone,tax_number").eq("id",doc.data.party_id).maybeSingle();if(!result.error)party=result.data;}
   const lineRows=lines.data||[],productIds=[...new Set(lineRows.map(x=>x.product_id))],variantIds=[...new Set(lineRows.map(x=>x.variant_id).filter(Boolean))];
   const [products,variants]=await Promise.all([
    productIds.length?fetchRowsInChunks<any>((chunk)=>(supabase as any).from("products").select("id,sku,name_ar,name_en").in("id",chunk),productIds):Promise.resolve({data:[],error:null}),
    variantIds.length?fetchRowsInChunks<any>((chunk)=>(supabase as any).from("product_variants").select("id,size_code,color_code").in("id",chunk),variantIds as string[]):Promise.resolve({data:[],error:null})
   ]);
   if(products.error)throw products.error;if(variants.error)throw variants.error;
   const productMap=new Map((products.data||[]).map(x=>[x.id,x])),variantMap=new Map((variants.data||[]).map(x=>[x.id,x]));
   const unitCodes=[...new Set(lineRows.map(x=>x.unit_code).filter(Boolean))];
   const [unitRows,movementRows]=await Promise.all([
    unitCodes.length?fetchRowsInChunks<any>((chunk)=>(supabase as any).from("units_of_measure").select("code,name_ar,name_en").in("code",chunk),unitCodes as string[]):Promise.resolve({data:[],error:null} as any),
    supabase.from("stock_movements").select("warehouse_id").eq("source_document_id",row.id)
   ]);
   const unitNames:Record<string,string>={};for(const unit of ((unitRows as any).data||[]) as any[])unitNames[unit.code]=ar?unit.name_ar:(unit.name_en||unit.name_ar);
    let settlement:any=null,metaWarehouse:any=null,relatedDocs:any[]=[];
    try{
     const detailScope=await getErpScope();
     const metaTable=doc.data.document_type==="sales_invoice"?"sales_invoices":doc.data.document_type==="purchase_invoice"?"purchase_invoices":null;
     const metaSelect=metaTable==="sales_invoices"?"warehouse_id,sales_order_id":metaTable==="purchase_invoices"?"warehouse_id,purchase_order_id":"warehouse_id";
     const [settleRes,metaRes]=await Promise.all([
      (supabase as any).rpc("invoice_settlement_for_branch",{p_branch_id:detailScope.branchId,p_invoice_ids:[row.id]}),
      metaTable?supabase.from(metaTable).select(metaSelect).eq("document_id",row.id).maybeSingle():Promise.resolve({data:null,error:null} as any)
     ]);
     if(!settleRes.error)settlement=(settleRes.data as any)?.[0]??null;
     const metaWhId=(metaRes as any)?.data?.warehouse_id;
     if(metaWhId){const whRes=await supabase.from("warehouses").select("id,code,name_ar,name_en").eq("id",metaWhId).maybeSingle();if(!whRes.error&&whRes.data)metaWarehouse={id:whRes.data.id,label:`${ar?whRes.data.name_ar:(whRes.data.name_en||whRes.data.name_ar)}`};}
     if(metaTable&&doc.data.status==="posted"){
       try{
         const isSales=metaTable==="sales_invoices";
         const allocRes=await (supabase as any).from("cash_document_allocations").select("cash_document_id,allocated_amount").eq("invoice_document_id",row.id);
         const cashIds=[...new Set((((allocRes as any).data)||[]).map((x:any)=>x.cash_document_id).filter(Boolean))] as string[];
         if(cashIds.length){const vch=await fetchRowsInChunks<any>((chunk)=>(supabase as any).from("cash_documents").select("id,document_number,document_date,status").in("id",chunk),cashIds);const byId=new Map((((vch as any).data)||[]).map((x:any)=>[x.id,x]));for(const a of (((allocRes as any).data)||[]) as any[]){const v:any=byId.get(a.cash_document_id);if(v&&v.status==="posted")relatedDocs.push({kind:"voucher",number:v.document_number||"—",date:v.document_date||"",status:v.status||"",amount:Number(a.allocated_amount||0),currency:doc.data.currency_code||""});}}
         const retRes=await (supabase as any).from(isSales?"sales_returns":"purchase_returns").select("return_number,return_date,total_amount,currency_code,status").eq(isSales?"sales_invoice_document_id":"purchase_invoice_document_id",row.id);
         for(const r of (((retRes as any).data)||[]) as any[])relatedDocs.push({kind:"return",number:r.return_number||"—",date:r.return_date||"",status:r.status||"",amount:Number(r.total_amount||0),currency:r.currency_code||""});
         const orderId=(metaRes as any)?.data?.[isSales?"sales_order_id":"purchase_order_id"];
         if(orderId){const ord=await (supabase as any).from("documents").select("document_number,document_date,status").eq("id",orderId).maybeSingle();if(ord.data)relatedDocs.push({kind:"order",number:ord.data.document_number||"—",date:ord.data.document_date||"",status:ord.data.status||"",amount:null,currency:""});}
       }catch{/* related documents are supplementary */}
     }
    }catch{/* settlement/meta are supplementary */}
   const warehouseIds=[...new Set((((movementRows as any).data||[]) as any[]).map(x=>x.warehouse_id).filter(Boolean))];
   const warehouseRows=warehouseIds.length?await fetchRowsInChunks<any>((chunk)=>(supabase as any).from("warehouses").select("id,code,name_ar,name_en").in("id",chunk),warehouseIds as string[]):{data:[],error:null} as any;
   const warehousesList=(((warehouseRows as any).data||[]) as any[]).map((w:any)=>({id:w.id,label:`${ar?w.name_ar:(w.name_en||w.name_ar)}`}));
   setDocumentDetail({...doc.data,party,settlement,relatedDocs,warehouses:metaWarehouse?[metaWarehouse,...warehousesList.filter(w=>w.id!==metaWarehouse.id)]:warehousesList,unitNames,lines:lineRows.map(line=>({...line,received_quantity:doc.data.document_type==="purchase_invoice"?(line.received_quantity??line.quantity):line.received_quantity,accepted_quantity:doc.data.document_type==="purchase_invoice"?(line.accepted_quantity??line.quantity):line.accepted_quantity,rejected_quantity:line.rejected_quantity,product:productMap.get(line.product_id),variant:variantMap.get(line.variant_id||"")}))});
  }catch(e){setDetailError(getDatabaseError(e,language));}
  finally{setDetailLoading(false);}
 }
 useErpRealtimeRefresh(() => { invalidateQueryCache("erp-dashboard:"); if(!isActive)return; const now=Date.now(); const wait=Math.max(0,8000-(now-realtimeReloadRef.current)); if(wait===0){realtimeReloadRef.current=now;void load(true);return;} if(realtimeTimerRef.current)return; realtimeTimerRef.current=setTimeout(()=>{realtimeTimerRef.current=null;realtimeReloadRef.current=Date.now();if(isActive)void load(true);},wait); }, ["documents","stock_movements","journals","cash_documents","cash_transfers","sales_deliveries","purchase_receipts","sales_returns","purchase_returns","stock_counts","stock_transfers","production_orders","subcontract_jobs","cash_boxes","bank_accounts","treasury_opening_balances","warehouses","cost_centers"], isActive);
 useEffect(()=>()=>{if(realtimeTimerRef.current)clearTimeout(realtimeTimerRef.current);},[]);
 async function openDrilldown(key:string){
   const drillAliases:Record<string,string>={kManufactured:"manufactured",kCash:"cashBankCombined",kReceivable:"receivables",kPayable:"payables",kAvgSale:"salesInvoices",kSalesCount:"salesInvoices",kPurCount:"purchaseInvoices",kAvgPur:"purchaseInvoices",kNetProfit:"net",kStockValue:"inventoryValue",kMargin:"net",kSaleReturns:"salesReturns",kPurReturns:"purchaseReturns",kCashIn:"cashIn",kCashOut:"cashOut",kNetCash:"netCash",kWorking:"working",kProduced:"producedReceipts",kStockMovements:"stockMovements",kLowStock:"lowStock",kCustomers:"customersOnly",kSuppliers:"suppliersOnly",kIncome:"revenue",kExpensesVal:"expenses",kGrossMargin:"grossMargin",kCashBoxes:"cashBoxes",kOpenProduction:"openOrders",kMoves:"periodMoves",kStockUnits:"inventoryItems"};
  const drillKey=drillAliases[key]||key;
  setDrilldown({title:"",loading:true,error:"",data:null});
  try{
   const scope=await getErpScope();
   // Drilldown results reuse the cards' 120s scoped cache (key under the
   // erp-dashboard: prefix, so realtime invalidation clears them too):
   // reopening a card's details is then instant instead of a fresh
   // multi-table aggregation on every click.
   const data=await getOrLoadCached<Drilldown>(`erp-dashboard:${scope.userId}:${scope.organizationId}:${scope.branchId}:drilldown:${drillKey}:${dateRange.from||""}:${dateRange.to||""}:${language}:${baseCurrency}`,()=>loadDashboardDrilldown(drillKey,{organizationId:scope.organizationId,branchId:scope.branchId,language,baseCurrency,from:dateRange.from||undefined,to:dateRange.to||undefined}),{ttlMs:120_000});
   setDrilldown({title:data.title,loading:false,error:"",data});
  }catch(e){setDrilldown({title:"",loading:false,error:getDatabaseError(e,language),data:null});}
 }
 useEffect(()=>{void load();},[language,dateRange.from,dateRange.to,view]);
 const buildDetailDocument=():InvoiceDocumentData=>{
   const partyName=documentDetail?.party?(ar?documentDetail.party.name_ar:(documentDetail.party.name_en||documentDetail.party.name_ar)):"—";
   const branding=getCachedBranding();
   const posted=documentDetail?.status==="posted";
   return {kind:documentDetail?.document_type==="purchase_invoice"?"purchase":"sales",language:ar?"ar":"en",companyName:companyDisplayName(branding,ar?"ar":"en"),logoUrl:branding.logoUrl||undefined,
    partyName,partyPhone:documentDetail?.party?.phone||undefined,partyTaxNumber:documentDetail?.party?.tax_number||undefined,
    documentNumber:shortDocumentNumber(documentDetail?.document_number||""),documentDateLabel:formatDate(documentDetail?.document_date||""),
    dueDateLabel:documentDetail?.due_date?formatDate(documentDetail.due_date):undefined,
    warehouseName:documentDetail?.warehouses?.[0]?.label,
    statusLabel:statusName(documentDetail?.status||""),currency:documentDetail?.currency_code||baseCurrency,headerDiscount:Math.max(0,Number(documentDetail?.header_discount_amount||0)),
    ...(posted&&documentDetail?.settlement?{paid:Number(documentDetail.settlement.paid_amount||0),outstanding:Number(documentDetail.settlement.outstanding_amount||0)}:{}),
    lines:(documentDetail?.lines||[]).map((line:any)=>({name:(ar?line.product?.name_ar:(line.product?.name_en||line.product?.name_ar))||line.product?.sku||line.legacy_source_item_name||"—",variant:[line.variant?.size_code,line.variant?.color_code].filter(Boolean).join(" / ")||undefined,quantity:Number(line.quantity)||0,unitPrice:Number(line.unit_price)||0,discount:Number(line.discount_amount)||0,unit:line.unit_code?(documentDetail.unitNames?.[line.unit_code]||line.unit_code):undefined,total:Number(line.line_total)||0})),
    notes:cleanDisplayNote(documentDetail?.notes)||undefined};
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

 const baseFinance=financeTotals.find(row=>row.currency===baseCurrency);const cards=[{key:"products",value:stats.products,icon:Package,dest:"products" as TranslationKey},{key:"warehouses",value:stats.warehouses,icon:Boxes,dest:"warehouses" as TranslationKey},{key:"parties",value:stats.parties,icon:Users,dest:"parties" as TranslationKey},{key:"documents",value:stats.documents,icon:Activity,dest:"reports" as TranslationKey},{key:"salesInvoices",value:baseFinance?.sales??0,icon:ShoppingCart,dest:"sales" as TranslationKey},{key:"purchaseInvoices",value:baseFinance?.purchases??0,icon:ShoppingBag,dest:"purchases" as TranslationKey},
  {key:"kAvgSale",value:periodCounts.sales?(baseFinance?.sales||0)/periodCounts.sales:0,icon:ShoppingCart,dest:"sales" as TranslationKey},
  {key:"kSalesCount",value:periodCounts.sales,icon:ClipboardList,dest:"sales" as TranslationKey},
  {key:"kPurCount",value:periodCounts.purchases,icon:ShoppingBag,dest:"purchases" as TranslationKey},
  {key:"kAvgPur",value:periodCounts.purchases?(baseFinance?.purchases||0)/periodCounts.purchases:0,icon:ShoppingBag,dest:"purchases" as TranslationKey},
  {key:"kMargin",value:(baseFinance?.sales?((profitCashSnapshot?.net||0)/(baseFinance.sales))*100:0),icon:BarChart3,dest:"reports" as TranslationKey},
  {key:"kNetCash",value:profitCashSnapshot?profitCashSnapshot.cashIn-profitCashSnapshot.cashOut:0,icon:Banknote,dest:"reports" as TranslationKey},
  {key:"kWorking",value:(arApSnapshot?(arApSnapshot.receivables-arApSnapshot.payables):0),icon:Users,dest:"reports" as TranslationKey},
  {key:"kProduced",value:productionReceiptsCount??0,icon:Factory,dest:"reports" as TranslationKey},
  {key:"kStockMovements",value:stockMovementsCount??0,icon:Activity,dest:"reports" as TranslationKey},
  {key:"kCustomers",value:partyKindCounts?.customers??0,icon:Users,dest:"parties" as TranslationKey},
  {key:"kSuppliers",value:partyKindCounts?.suppliers??0,icon:Users,dest:"parties" as TranslationKey},
  {key:"kGrossMargin",value:(profitCashSnapshot?.revenue?((profitCashSnapshot.revenue-profitCashSnapshot.costs)/profitCashSnapshot.revenue)*100:0),icon:BarChart3,dest:"reports" as TranslationKey},
  {key:"kCashBoxes",value:cashBoxesCount??0,icon:Banknote,dest:"reports" as TranslationKey},
  {key:"kMoves",value:periodCounts.moves,icon:Activity,dest:"reports" as TranslationKey},
  {key:"kStockUnits",value:stockUnitsTotal??0,icon:Boxes,dest:"reports" as TranslationKey}];
 const moneyCardKeys=["salesInvoices","purchaseInvoices","kAvgSale","kAvgPur","kNetCash","kWorking"];
 const visibleCards=cards.filter(card=>widgetKeys?widgetKeys.includes(card.key):true).sort((a,b)=>(widgetKeys||[]).indexOf(a.key)-(widgetKeys||[]).indexOf(b.key));
 const visibleCharts=chartKeys||["trend","comparison","typeDistribution"];
 const finHas=(key:string)=>!financialKeys||financialKeys.includes(key);
 const finOrder=(key:string)=>{const i=(financialKeys||[]).indexOf(key);return i<0?999:i;};
  const FinCard=({k,icon:Icon,label,sub,value,order}:{k:string;icon:any;label:string;sub?:string;value:ReactNode;order?:number})=>(
    <article className="metric-card metric-card-clickable" role="button" tabIndex={0} style={order!==undefined?{order}:undefined} onClick={()=>void openDrilldown(k)} onKeyDown={e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();void openDrilldown(k);}}}>
      <div className="metric-top"><span>{label}</span><div className="metric-icon"><Icon size={19}/></div></div>
      <strong>{value}</strong>
      {sub&&<small>{sub}</small>}
    </article>);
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
  rows.push([t.products,stats.products,""],[t.warehouses,stats.warehouses,""],[t.parties,stats.parties,""],[t.documents,stats.documents,""],[t.salesInvoices,baseFinance?.sales??0,baseCurrency],[t.purchaseInvoices,baseFinance?.purchases??0,baseCurrency],[t.kSalesCount,periodCounts.sales,""],[t.kPurCount,periodCounts.purchases,""]);
  if(treasurySnapshot)rows.push([ar?"رصيد الخزائن":"Cash balance",treasurySnapshot.cash,treasurySnapshot.currency],[ar?"رصيد البنوك":"Bank balance",treasurySnapshot.bank,treasurySnapshot.currency],[ar?"رصيد المحافظ الإلكترونية":"E-wallet balance",treasurySnapshot.wallets,treasurySnapshot.currency]);
  if(inventorySnapshot)rows.push([ar?"قيمة المخزون":"Inventory value",inventorySnapshot.value,inventorySnapshot.currency],[ar?"أصناف لها رصيد":"Items with stock",inventorySnapshot.items,""]);
  if(profitCashSnapshot)rows.push([ar?"الإيرادات":"Revenue",profitCashSnapshot.revenue,profitCashSnapshot.currency],[ar?"تكلفة المبيعات":"Cost of sales",profitCashSnapshot.costs,profitCashSnapshot.currency],[ar?"المصروفات":"Expenses",profitCashSnapshot.expenses,profitCashSnapshot.currency],[ar?"صافي الربح":"Net profit",profitCashSnapshot.net,profitCashSnapshot.currency]);
  if(arApSnapshot)rows.push([ar?"مستحقات العملاء":"Customer receivables",arApSnapshot.receivables,arApSnapshot.currency],[ar?"مستحقات الموردين":"Supplier payables",arApSnapshot.payables,arApSnapshot.currency]);
  if(dueSnapshot)rows.push([t.overdue,dueSnapshot.overdue,dueSnapshot.currency],[t.dueSoon,dueSnapshot.dueSoon,dueSnapshot.currency]);
   if(returnsSnapshot)rows.push([t.salesReturnsLabel,returnsSnapshot.sales,baseCurrency],[t.purchaseReturnsLabel,returnsSnapshot.purchases,baseCurrency]);
   if(manufacturedValue!==null)rows.push([t.manufacturedValue,manufacturedValue,baseCurrency]);
   if(lowStockCount!==null)rows.push([t.lowStock,lowStockCount,""]);
   if(openOrdersCount!==null)rows.push([t.openOrders,openOrdersCount,""]);
  for(const total of financeTotals)rows.push([t.salesValue,total.sales,total.currency],[t.purchaseValue,total.purchases,total.currency]);
  rows.push([], [t.recent,t.number,t.type,t.date,t.party,t.warehouse,t.total,t.paidAmt,t.outstandingAmt,t.paymentStatus,t.status]);
  for(const doc of recent){const meta=recentMeta[doc.id];rows.push(["",shortDocumentNumber(doc.document_number),documentName(doc.document_type),doc.document_date,meta?.party||"",meta?.warehouse||"",meta?.total??"",meta?.paid??"",meta?.outstanding??"",meta?.paymentStatus||"",statusName(doc.status)]);}
  const csv="\uFEFF"+rows.map(row=>row.map(value=>'"'+String(value??"").replace(/"/g,'""')+'"').join(",")).join("\r\n");
  const url=URL.createObjectURL(new Blob([csv],{type:"text/csv;charset=utf-8"}));
  const link=document.createElement("a");link.href=url;link.download="ms-factory-dashboard-"+(dateRange.from||"all")+"-"+(dateRange.to||"today")+".csv";
  document.body.appendChild(link);link.click();link.remove();window.setTimeout(()=>URL.revokeObjectURL(url),1000);
 };

 const chartColors=["#3b82f6","#10b981","#f59e0b","#a78bfa","#f472b6","#06b6d4","#f97316","#94a3b8"];
 const chartNumber=(value:number)=>value.toLocaleString("en-US",{maximumFractionDigits:2});
 const renderChart=(key:string)=>{
  const ranking=(title:string,rows:RankRow[],showCurrency=true)=>{
   const max=Math.max(1,...rows.map(row=>row.value));
   return <article className="panel analytics-panel"><div className="panel-heading"><div><h2>{title}</h2><p>{t.period}{showCurrency?" · "+currencyLabel(baseCurrency,ar):""}</p></div><BarChart3 size={20}/></div>{rows.length===0?<div className="empty-state">{t.noChart}</div>:<div className="ranking-chart">{rows.map((row,i)=><div className="ranking-row" key={row.label}><div className="ranking-label"><span>{row.label}</span><strong>{chartNumber(row.value)}</strong></div><div className="ranking-track"><span style={{width:`${Math.max(0,row.value/max*100)}%`,background:chartColors[i%chartColors.length]}}/></div></div>)}</div>}</article>;
  };
  const outputChart=(title:string,data:OutputSnapshot|null,icon:ReactNode)=>{
   const max=Math.max(1,data?.planned||0,data?.accepted||0);
   return <article className="panel analytics-panel"><div className="panel-heading"><div><h2>{title}</h2><p>{t.period}</p></div>{icon}</div>{!data?<div className="empty-state">{t.noChart}</div>:<div className="output-chart">{[{label:t.planned,value:data.planned,color:"#64748b"},{label:t.accepted,value:data.accepted,color:"#10b981"}].map(row=><div className="output-chart-row" key={row.label}><div><span>{row.label}</span><strong>{chartNumber(row.value)}</strong></div><div className="output-chart-track"><span style={{width:`${row.value/max*100}%`,background:row.color}}/></div></div>)}</div>}</article>;
  };
  if(key==="expenses")return ranking(t.expensesChart,expensesByAccount);
   if(key==="aging")return ranking(t.agingChart,agingRows);
   if(key==="purchasesByWarehouseType")return ranking(t.purchasesTypeChart,purchasesByWarehouseType);
   if(key==="alerts")return ranking(t.alertsChart,[{label:t.overdueDocsLabel,value:(dueSnapshot?.overdueSalesCount||0)+(dueSnapshot?.overduePurchasesCount||0)},{label:t.dueSoonDocsLabel,value:dueSnapshot?.dueSoonCount||0},{label:t.lowStock,value:lowStockCount||0},{label:t.openOrders,value:openOrdersCount||0}],false);
   if(key==="cashMovement"){
     const values=monthly.slice(-6).map(m=>{const row=cashMonthly.find(c=>c.key===m.key);return {label:m.label,balance:row?.balance??null};});
     const known=values.filter(v=>v.balance!==null) as {label:string;balance:number}[];
     const hasValues=known.length>0;
     const minV=Math.min(0,...known.map(v=>v.balance)),maxV=Math.max(0,...known.map(v=>v.balance)),span=Math.max(1,maxV-minV);
     const yOf=(v:number)=>118-((v-minV)/span)*92;
     const points=known.map((v,idx)=>({x:28+idx*60,y:yOf(v.balance),...v}));
     return <article className="panel analytics-panel"><div className="panel-heading"><div><h2>{t.cashMovementChart}</h2><p>{ar?"رصيد النقدية والبنوك في نهاية كل شهر":"Cash & bank balance at each month end"} · {currencyLabel(baseCurrency,ar)}</p></div><Banknote size={20}/></div>{!hasValues?<div className="empty-state">{t.noChart}</div>:<div className="svg-chart-wrap"><svg className="svg-chart line-chart" viewBox="0 0 360 166" role="img" aria-label={t.cashMovementChart}><line x1="20" y1="28" x2="342" y2="28" className="chart-gridline"/><line x1="20" y1="73" x2="342" y2="73" className="chart-gridline"/><line x1="20" y1="118" x2="342" y2="118" className="chart-gridline"/>{points.length>1&&<polyline points={points.map(p=>`${p.x},${p.y}`).join(" ")} className="chart-line"/>}{points.map((p,idx)=><g key={idx}><circle cx={p.x} cy={p.y} r="4" className="chart-point"><title>{p.label}: {chartNumber(p.balance)}</title></circle><text x={p.x} y="151" textAnchor="middle" className="chart-axis-label">{p.label}</text><text x={p.x} y={Math.max(15,p.y-10)} textAnchor="middle" className="chart-value-label">{chartNumber(p.balance)}</text></g>)}</svg></div>}</article>;
    }
    if(key==="purchasesByWarehouse")return ranking(t.purchasesWarehouseChart,purchasesByWarehouse);
   if(key==="topProductsQty")return ranking(t.topProductsQtyChart,topProductsQty,false);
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
   const values=monthly.slice(-6).map(m=>({label:m.label,sales:monthlyValues[m.key]?.sales||0,purchases:monthlyValues[m.key]?.purchases||0,manufactured:manufacturedByMonth[m.key]||0}));
   const max=Math.max(1,...values.flatMap(v=>[v.sales,v.purchases,v.manufactured]));
   const hasValues=values.some(v=>v.sales>0||v.purchases>0||v.manufactured>0);
   return <article className="panel analytics-panel"><div className="panel-heading"><div><h2>{t.comparison}</h2><p>{ar?"القيم الشهرية بالعملة الأساسية":"Monthly values in base currency"}</p></div><ShoppingCart size={20}/></div>{!hasValues?<div className="empty-state">{t.noChart}</div>:<><div className="svg-chart-wrap"><svg className="svg-chart grouped-chart" viewBox="0 0 360 166" role="img" aria-label={t.comparison}><line x1="18" y1="126" x2="344" y2="126" className="chart-gridline"/><line x1="18" y1="76" x2="344" y2="76" className="chart-gridline"/>{values.map((v,i)=>{const x=27+i*54;const sh=v.sales/max*92,ph=v.purchases/max*92,mh=v.manufactured/max*92;return <g key={i}><rect x={x} y={126-sh} width="13" height={sh} rx="4" fill="#3b82f6"><title>{t.salesLabel}: {chartNumber(v.sales)}</title></rect><rect x={x+16} y={126-ph} width="13" height={ph} rx="4" fill="#10b981"><title>{t.purchasesLabel}: {chartNumber(v.purchases)}</title></rect><rect x={x+32} y={126-mh} width="13" height={mh} rx="4" fill="#f59e0b"><title>{t.manufacturingLabel}: {chartNumber(v.manufactured)}</title></rect><text x={x+18} y="148" textAnchor="middle" className="chart-axis-label">{v.label}</text></g>;})}</svg></div><div className="chart-legend"><span><i className="legend-sales"/>{t.salesLabel}</span><span><i className="legend-purchases"/>{t.purchasesLabel}</span><span><i style={{background:"#f59e0b"}}/>{t.manufacturingLabel}</span></div></>}</article>;
  }
  if(key==="typeDistribution"){
   const total=typeCounts.reduce((sum,[,count])=>sum+count,0),circumference=2*Math.PI*48;
   let offset=0;
   return <article className="panel analytics-panel"><div className="panel-heading"><div><h2>{t.typeDistribution}</h2><p>{t.period}</p></div><ClipboardList size={20}/></div>{!total?<div className="empty-state">{t.noChart}</div>:<div className="donut-chart-layout"><div className="donut-chart-wrap"><svg viewBox="0 0 140 140" className="donut-chart" role="img" aria-label={t.typeDistribution}><circle cx="70" cy="70" r="48" fill="none" stroke="var(--chart-track)" strokeWidth="18"/>{typeCounts.map(([type,count],i)=>{const length=count/total*circumference;const current=offset;offset+=length;return <circle key={type} cx="70" cy="70" r="48" fill="none" stroke={chartColors[i%chartColors.length]} strokeWidth="18" strokeDasharray={`${length} ${circumference-length}`} strokeDashoffset={-current} transform="rotate(-90 70 70)"><title>{documentName(type)}: {count}</title></circle>;})}<text x="70" y="66" textAnchor="middle" className="donut-total">{total.toLocaleString("en-US")}</text><text x="70" y="83" textAnchor="middle" className="donut-caption">{ar?"مستند":"Documents"}</text></svg></div><div className="donut-legend">{typeCounts.map(([type,count],i)=><div key={type}><span><i style={{background:chartColors[i%chartColors.length]}}/>{documentName(type)}</span><strong className={(((count/total*100))<0?"negative-value":"")}>{(count/total*100).toLocaleString("en-US",{maximumFractionDigits:1})}%</strong></div>)}</div></div>}</article>;
  }
  return null;
 };
 // Mobile pull-to-refresh: a deliberate drag at the very top reloads the
  // whole application. The threshold is on the raw drag distance and the
  // reload happens on release, so a short accidental swipe does nothing.
  const resetPull=()=>{pullStartRef.current=null;pullReadyRef.current=false;setPullReady(false);setPullY(0);};
  const pullAtTop=(scroller:HTMLElement|null)=>scroller?scroller.scrollTop<=0:window.scrollY<=0;
  const pullHandlers={
   onTouchStart:(e:React.TouchEvent)=>{const scroller=e.currentTarget.closest(".content") as HTMLElement|null;pullScrollerRef.current=scroller;if(!isActive||!pullAtTop(scroller)||e.touches.length!==1){pullStartRef.current=null;return;}pullStartRef.current=e.touches[0]?.clientY??null;pullStartedAtRef.current=Date.now();pullFiredRef.current=false;pullReadyRef.current=false;setPullReady(false);},
   onTouchMove:(e:React.TouchEvent)=>{if(pullStartRef.current===null||!pullAtTop(pullScrollerRef.current)||e.touches.length!==1)return;const delta=(e.touches[0]?.clientY??0)-pullStartRef.current;if(delta<=0){if(pullY!==0)setPullY(0);if(pullReadyRef.current){pullReadyRef.current=false;setPullReady(false);}return;}setPullY(Math.min(delta*0.45,96));const ready=delta>=170;if(ready!==pullReadyRef.current){pullReadyRef.current=ready;setPullReady(ready);}},
   onTouchEnd:()=>{const shouldReload=pullReadyRef.current&&Date.now()-pullStartedAtRef.current>=250&&!pullFiredRef.current;pullStartRef.current=null;if(shouldReload){pullFiredRef.current=true;setPullY(96);window.location.reload();return;}resetPull();},
   onTouchCancel:resetPull,
  };
  return <section {...pullHandlers}>
   {pullY>0&&<div className={`pull-refresh-indicator${pullReady?" ready":""}`} style={{height:pullY}} aria-hidden="true"><LoaderCircle size={20} className="pull-refresh-spin" style={{opacity:Math.min(1,pullY/60)}}/></div>}
  <div className="page-heading"><div><div className="eyebrow">MS Factory ERP</div><h1>{t.title}</h1><p>{t.subtitle}</p></div><div className="dashboard-actions"><div className="dashboard-tabs"><button className={view==="overview"?"selected":""} onClick={()=>setView("overview")}>{t.title}</button><button className={view==="analytics"?"selected":""} onClick={()=>setView("analytics")}><BarChart3 size={15}/>{t.analytics}</button></div></div></div>
  {shortcutKeys&&shortcutKeys.length>0&&<div className="dashboard-shortcuts"><strong>{ar?"اختصارات سريعة":"Quick actions"}</strong><div className="dashboard-shortcuts-row">{shortcutKeys.map(key=>{const s=DASHBOARD_SHORTCUTS.find(x=>x.key===key);if(!s)return null;const Icon=SHORTCUT_ICONS[key]||ClipboardList;return <button key={key} type="button" className="catalog-button dashboard-shortcut" onClick={()=>onNavigate?.(s.page as TranslationKey,s.voucherSide,s.action||s.key)} title={ar?s.labelAr:s.labelEn}><Icon size={16}/>{ar?s.labelAr:s.labelEn}</button>;})}</div></div>}
  <DateRangeFilter language={language} onChange={(from,to)=>setDateRange({from,to})} onExport={exportDashboardExcel}/>
  {error&&<div className="auth-message error" role="alert">{error}</div>}
  {selectedDocument&&<div className="modal-backdrop document-detail-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget&&!detailLoading)setSelectedDocument(null);}}><div className="catalog-modal wide document-detail-modal" role="dialog" aria-modal="true"><div className="document-detail-heading"><div><span className="eyebrow">{ar?"تفاصيل المستند":"Document details"}</span><h2>{shortDocumentNumber(selectedDocument.document_number)}</h2><p>{formatDate(selectedDocument.document_date)}</p></div><button className="catalog-button icon-only-action" onClick={()=>setSelectedDocument(null)} disabled={detailLoading} title={ar?"إغلاق":"Close"} aria-label={ar?"إغلاق":"Close"}><X size={17}/></button></div>{detailLoading?<div className="empty-state">{t.loading}</div>:detailError?<div className="auth-message error">{detailError}</div>:documentDetail&&<><div className="document-detail-meta"><div><small>{t.type}</small><strong>{documentName(documentDetail.document_type)}</strong></div><div><small>{t.date}</small><strong>{formatDate(documentDetail.document_date)}</strong></div><div><small>{ar?"الطرف":"Party"}</small><strong>{documentDetail.party?((ar?documentDetail.party.name_ar:(documentDetail.party.name_en||documentDetail.party.name_ar))+(documentDetail.party.party_code?` · ${shortDocumentNumber(documentDetail.party.party_code)}`:"")):"—"}</strong></div><div><small>{t.status}</small><strong>{statusName(documentDetail.status)}</strong></div><div><small>{ar?"تاريخ الاستحقاق":"Due date"}</small><strong>{documentDetail.due_date?formatDate(documentDetail.due_date):"—"}</strong></div><div><small>{ar?"العملة":"Currency"}</small><strong>{currencyLabel(documentDetail.currency_code,ar)}</strong></div><div><small>{ar?"سعر الصرف":"Exchange rate"}</small><strong>{Number(documentDetail.exchange_rate||1).toLocaleString("en-US")}</strong></div><div><small>{ar?"المخزن":"Warehouse"}</small><strong>{documentDetail.warehouses?.length?documentDetail.warehouses.map((w:any)=>w.label).join("، "):"—"}</strong></div>{documentDetail.settlement&&<><div><small>{ar?"المدفوع":"Paid"}</small><strong><span className={documentDetail.settlement.paid_amount<0?"negative-value":""}>{Number(documentDetail.settlement.paid_amount||0).toLocaleString("en-US")}</span> <span className="currency-suffix">{currencyLabel(documentDetail.currency_code,ar)}</span></strong></div><div><small>{ar?"المتبقي":"Outstanding"}</small><strong><span className={documentDetail.settlement.outstanding_amount<0?"negative-value":""}>{Number(documentDetail.settlement.outstanding_amount||0).toLocaleString("en-US")}</span> <span className="currency-suffix">{currencyLabel(documentDetail.currency_code,ar)}</span></strong></div><div><small>{ar?"المرتجع":"Returned"}</small><strong>{Number(documentDetail.settlement.returned_amount||0).toLocaleString("en-US")}</strong></div><div><small>{ar?"حالة السداد":"Payment status"}</small><strong>{(documentDetail.settlement.payment_status==="settled"||documentDetail.settlement.payment_status==="paid")?(ar?"مسددة":"Paid"):(documentDetail.settlement.payment_status==="partial"||documentDetail.settlement.payment_status==="partially_paid")?(ar?"مسددة جزئياً":"Partially paid"):(ar?"غير مسددة":"Unpaid")}</strong></div></>}{Number(documentDetail.header_discount_rate||0)>0&&<div><small>{ar?"خصم الفاتورة (%)":"Invoice discount (%)"}</small><strong>{Number(documentDetail.header_discount_rate).toLocaleString("en-US")}%</strong></div>}</div>{cleanDisplayNote(documentDetail.notes)&&<p>{cleanDisplayNote(documentDetail.notes)}</p>}<div className="table-wrap document-detail-lines"><table><thead><tr><th>{ar?"الصنف":"Item"}</th><th>{ar?"المقاس/اللون":"Variant"}</th><th>{ar?"الكمية":"Qty"}</th><th>{ar?"الوحدة":"Unit"}</th>{documentDetail.document_type==="purchase_invoice"&&<><th>{ar?"وارد":"Received"}</th><th>{ar?"مقبول":"Accepted"}</th><th>{ar?"مرفوض":"Rejected"}</th></>}<th>{ar?"سعر الوحدة":"Unit price"}</th><th>{ar?"الخصم":"Discount"}</th><th>{ar?"الإجمالي":"Total"}</th></tr></thead><tbody>{documentDetail.lines.map((line:any)=><tr key={line.id}><td data-label={ar?"الصنف":"Item"}>{ar?line.product?.name_ar:(line.product?.name_en||line.product?.name_ar)||line.product?.sku||line.legacy_source_item_name||"—"}</td><td data-label={ar?"المقاس/اللون":"Variant"}>{[line.variant?.size_code,line.variant?.color_code].filter(Boolean).join(" / ")||"—"}</td><td data-label={ar?"الكمية":"Qty"} className={((Number(line.quantity))<0?"negative-value":"")}>{Number(line.quantity).toLocaleString("en-US")}</td><td data-label={ar?"الوحدة":"Unit"}>{line.unit_code?(documentDetail.unitNames?.[line.unit_code]||line.unit_code):"—"}</td>{documentDetail.document_type==="purchase_invoice"&&<><td data-label={ar?"وارد":"Received"}>{line.received_quantity!=null?Number(line.received_quantity).toLocaleString("en-US"):"—"}</td><td data-label={ar?"مقبول":"Accepted"}>{line.accepted_quantity!=null?Number(line.accepted_quantity).toLocaleString("en-US"):"—"}</td><td data-label={ar?"مرفوض":"Rejected"}>{line.rejected_quantity!=null?Number(line.rejected_quantity).toLocaleString("en-US"):"—"}</td></>}<td data-label={ar?"سعر الوحدة":"Unit price"} className={((Number(line.unit_price))<0?"negative-value":"")}>{Number(line.unit_price).toLocaleString("en-US")}</td><td data-label={ar?"الخصم":"Discount"} className={((Number(line.discount_amount))<0?"negative-value":"")}>{Number(line.discount_amount).toLocaleString("en-US")}</td><td data-label={ar?"الإجمالي":"Total"} className={((Number(line.line_total))<0?"negative-value":"")}>{Number(line.line_total).toLocaleString("en-US")}</td></tr>)}</tbody><tfoot><tr><th>{ar?"الإجمالي":"Total"}: {documentDetail.lines.length}</th><th/><th className={documentDetail.lines.reduce((sum:number,line:any)=>sum+Number(line.quantity),0)<0?"negative-value":""}>{documentDetail.lines.reduce((sum:number,line:any)=>sum+Number(line.quantity),0).toLocaleString("en-US")}</th><th/>{documentDetail.document_type==="purchase_invoice"&&<><th>{documentDetail.lines.reduce((sum:number,line:any)=>sum+Number(line.received_quantity||0),0).toLocaleString("en-US")}</th><th>{documentDetail.lines.reduce((sum:number,line:any)=>sum+Number(line.accepted_quantity||0),0).toLocaleString("en-US")}</th><th>{documentDetail.lines.reduce((sum:number,line:any)=>sum+Number(line.rejected_quantity||0),0).toLocaleString("en-US")}</th></>}<th/><th className={documentDetail.lines.reduce((sum:number,line:any)=>sum+Number(line.discount_amount||0),0)<0?"negative-value":""}>{documentDetail.lines.reduce((sum:number,line:any)=>sum+Number(line.discount_amount||0),0).toLocaleString("en-US")}</th><th className={documentDetail.lines.reduce((sum:number,line:any)=>sum+Number(line.line_total),0)<0?"negative-value":""}>{documentDetail.lines.reduce((sum:number,line:any)=>sum+Number(line.line_total),0).toLocaleString("en-US")}</th></tr></tfoot></table></div>{Number(documentDetail.header_discount_amount||0)>0&&<div className="document-detail-total"><span>{ar?"خصم الفاتورة":"Invoice Discount"}</span><strong>-{Number(documentDetail.header_discount_amount||0).toLocaleString("en-US")} <span className="currency-suffix">{currencyLabel(documentDetail.currency_code,ar)}</span></strong></div>}<div className="document-detail-total"><span>{ar?"إجمالي المستند":"Document total"}</span><strong className={((Math.max(0,documentDetail.lines.reduce((sum:number,line:any)=>sum+Number(line.line_total),0)-Number(documentDetail.header_discount_amount||0)))<0?"negative-value":"")}>{Math.max(0,documentDetail.lines.reduce((sum:number,line:any)=>sum+Number(line.line_total),0)-Number(documentDetail.header_discount_amount||0)).toLocaleString("en-US")} <span className="currency-suffix">{currencyLabel(documentDetail.currency_code,ar)}</span></strong></div>{(documentDetail.document_type==="sales_invoice"||documentDetail.document_type==="purchase_invoice")&&documentDetail.status==="posted"&&<div className="document-detail-related"><h3>{ar?"المستندات المرتبطة":"Related Documents"}</h3><div className="table-wrap"><table><thead><tr><th>{ar?"النوع":"Type"}</th><th>{ar?"الرقم":"Number"}</th><th>{ar?"التاريخ":"Date"}</th><th>{ar?"الحالة":"Status"}</th><th>{ar?"المبلغ":"Amount"}</th></tr></thead><tbody>{(documentDetail.relatedDocs||[]).map((d:any,i:number)=><tr key={d.kind+d.number+i}><td>{d.kind==="voucher"?(ar?"سند قبض/صرف":"Cash voucher"):d.kind==="return"?(ar?"فاتورة مرتجع":"Return invoice"):(ar?"أمر مرتبط":"Linked order")}</td><td>{shortDocumentNumber(d.number)}</td><td>{d.date?formatDate(d.date):"—"}</td><td>{docStatusLabel(d.status,ar)}</td><td>{d.amount===null?"—":`${Number(d.amount).toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:2})} ${currencyLabel(d.currency||documentDetail.currency_code,ar)}`}</td></tr>)}</tbody></table>{!(documentDetail.relatedDocs||[]).length&&<div className="empty-state">{ar?"لا توجد مستندات مرتبطة بهذا المستند.":"No related documents for this document."}</div>}</div></div>}<div className="document-detail-actions">{(documentDetail.document_type==="sales_invoice"||documentDetail.document_type==="purchase_invoice")&&<button type="button" className="catalog-button primary" onClick={()=>{const isDraftInvoice=documentDetail.status==="draft";const canWriteThis=documentDetail.document_type==="sales_invoice"?canWriteSales:canWritePurchases;if(isDraftInvoice&&canWriteThis){setSelectedDocument(null);setQuickEditOpen(true);return;}setDocumentIntent({id:documentDetail.id,type:documentDetail.document_type});setSelectedDocument(null);onNavigate?.((documentDetail.document_type.startsWith("sales")?"sales":"purchases") as TranslationKey);}} title={ar?"تعديل المستند":"Edit document"}><Pencil size={15}/>{ar?"تعديل":"Edit"}</button>}{(documentDetail.document_type.startsWith("sales")||documentDetail.document_type.startsWith("purchase"))&&<button type="button" className="catalog-button" onClick={()=>{setSelectedDocument(null);onNavigate?.((documentDetail.document_type.startsWith("sales")?"sales":"purchases") as TranslationKey);}} title={ar?"فتح في السجل":"Open in register"}><ExternalLink size={15}/>{ar?"فتح في السجل":"Open in register"}</button>}{(documentDetail.document_type==="sales_invoice"||documentDetail.document_type==="purchase_invoice")&&<><button type="button" className="catalog-button primary" onClick={()=>{void printInvoiceDocument(buildDetailDocument()).then(opened=>{if(!opened)window.print();});}} title={ar?"طباعة":"Print"}><Printer size={15}/>{ar?"طباعة":"Print"}</button><button type="button" className="catalog-button" onClick={()=>void shareInvoiceDocument(buildDetailDocument())} title={ar?"مشاركة PDF":"Share PDF"}><Share2 size={15}/>{ar?"مشاركة PDF":"Share PDF"}</button></>}</div></>}</div></div>}
  {quickEditOpen&&documentDetail&&(documentDetail.document_type==="sales_invoice"||documentDetail.document_type==="purchase_invoice")&&<DocumentQuickEditModal detail={documentDetail} canWrite={documentDetail.document_type==="sales_invoice"?canWriteSales:canWritePurchases} language={language} onClose={()=>setQuickEditOpen(false)} onSaved={()=>{setQuickEditOpen(false);invalidateQueryCache("erp-dashboard:");void load(true);}}/>}
  {drilldown&&<div className="modal-backdrop document-detail-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget&&!drilldown.loading)setDrilldown(null);}}><div className="catalog-modal wide document-detail-modal" role="dialog" aria-modal="true" aria-label={drilldown.title||(ar?"تفاصيل المؤشر":"Metric details")}><div className="document-detail-heading"><div><span className="eyebrow">{ar?"تفاصيل المؤشر":"Metric details"}</span><h2>{drilldown.title||(ar?"جارٍ التحميل...":"Loading...")}</h2>{drilldown.data&&<p>{drilldown.data.rows.length.toLocaleString("en-US")} {ar?"سجل":"records"}</p>}{drilldown.data?.note&&<p>{drilldown.data.note}</p>}</div><button type="button" className="catalog-button icon-only-action" onClick={()=>setDrilldown(null)} disabled={drilldown.loading} title={ar?"إغلاق":"Close"} aria-label={ar?"إغلاق":"Close"}><X size={17}/></button></div>{drilldown.loading?<div className="empty-state">{t.loading}</div>:drilldown.error?<div className="auth-message error" role="alert">{drilldown.error}</div>:drilldown.data&&<><div className="table-wrap"><table><thead><tr>{drilldown.data.columns.map(col=><th key={col.key}>{col.label}</th>)}</tr></thead><tbody>{drilldown.data.rows.map((row,ri)=><tr key={ri}>{drilldown.data!.columns.map(col=>{const value=row[col.key];const numeric=col.format==="number"||col.format==="qty"||col.format==="currency";const negative=numeric&&Number(value)<0;return <td key={col.key} className={negative?"negative-value":""}>{drilldownCell(value,col,drilldown.data!)}</td>;})}</tr>)}</tbody>{drilldown.data.showTotals!==false&&<tfoot><tr>{drilldown.data.columns.map((col,ci)=>{const numeric=col.format==="number"||col.format==="qty"||col.format==="currency";if(ci===0)return <th key={col.key}>{ar?"الإجمالي":"Total"}: {drilldown.data!.rows.length}</th>;if(!numeric||col.sum===false)return <th key={col.key}/>;const total=drilldown.data!.rows.reduce((sum,row)=>sum+Number(row[col.key]||0),0);return <th key={col.key} className={total<0?"negative-value":""}>{total.toLocaleString("en-US",{minimumFractionDigits:col.format==="currency"?2:0,maximumFractionDigits:col.format==="currency"?2:0})}{col.format==="currency"&&drilldown.data!.currency&&<span className="currency-suffix"> {currencyLabel(drilldown.data!.currency,ar)}</span>}</th>;})}</tr></tfoot>}</table></div>{drilldown.data.rows.length===0&&<div className="empty-state">{ar?"لا توجد بيانات لهذا المؤشر.":"No data for this metric."}</div>}</>}</div></div>}
  {view==="overview"?<>
   <section className="dashboard-financial-summary dashboard-financial-unified">
   <div className="panel-heading"><div><h2>{ar?"المؤشرات المالية":"Financial Indicators"}</h2><p>{ar?"كل مؤشرات الأداء المالية والتشغيلية في مكان واحد — اضغط أي بطاقة لعرض تفاصيلها":"All financial and operational indicators in one place — click any card for details"}</p></div><Activity size={19}/></div>
   {visibleCards.filter(c=>["salesInvoices","purchaseInvoices","kAvgSale","kAvgPur","kSalesCount","kPurCount"].includes(c.key)).length>0&&<div className="dashboard-financial-group"><h3 className="dashboard-financial-group-label">{ar?"المبيعات والمشتريات":"Sales & Purchases"}</h3><div className="dashboard-financial-grid">{visibleCards.filter(c=>["salesInvoices","purchaseInvoices","kAvgSale","kAvgPur","kSalesCount","kPurCount"].includes(c.key)).map(({key,value,icon:Icon})=><FinCard key={key} k={key} icon={Icon} order={finOrder(key)} label={t[key as keyof typeof t]} value={<><span className={value<0?"negative-value":""}>{moneyCardKeys.includes(key)?value.toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1}):value.toLocaleString("en-US")}</span>{moneyCardKeys.includes(key)&&<span className="currency-suffix"> {currencyLabel(baseFinance?.currency||baseCurrency,ar)}</span>}</>} sub={t.open}/>)}</div></div>}
   {(dueSnapshot||lowStockCount!==null||openOrdersCount!==null)&&(finHas("overdueSales")||finHas("overduePurchases")||finHas("lowStock")||finHas("openOrders"))&&<div className="dashboard-financial-group"><h3 className="dashboard-financial-group-label">{ar?"متابعة فورية":"Immediate Follow-up"}</h3><div className="dashboard-financial-grid">
    {dueSnapshot&&finHas("overdueSales")&&<FinCard k="overdueSales" icon={AlertTriangle} order={finOrder("overdueSales")} label={ar?"متأخر - مبيعات":"Overdue sales"} sub={`${dueSnapshot.overdueSalesCount.toLocaleString("en-US")} ${ar?"مستند":"documents"}`} value={<><span className={dueSnapshot.overdueSales<0?"negative-value":""}>{dueSnapshot.overdueSales.toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})}</span> <span className="currency-suffix">{currencyLabel(dueSnapshot.currency,ar)}</span></>}/>}
    {dueSnapshot&&finHas("overduePurchases")&&<FinCard k="overduePurchases" icon={Clock} order={finOrder("overduePurchases")} label={ar?"متأخر - مشتريات":"Overdue purchases"} sub={`${dueSnapshot.overduePurchasesCount.toLocaleString("en-US")} ${ar?"مستند":"documents"}`} value={<><span className={dueSnapshot.overduePurchases<0?"negative-value":""}>{dueSnapshot.overduePurchases.toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})}</span> <span className="currency-suffix">{currencyLabel(dueSnapshot.currency,ar)}</span></>}/>}
    {lowStockCount!==null&&finHas("lowStock")&&<FinCard k="lowStock" icon={AlertTriangle} order={finOrder("lowStock")} label={t.lowStock} sub={ar?"صنف":"items"} value={lowStockCount.toLocaleString("en-US")}/>}
    {openOrdersCount!==null&&finHas("openOrders")&&<FinCard k="openOrders" icon={Factory} order={finOrder("openOrders")} label={t.openOrders} sub={ar?"أمر":"orders"} value={openOrdersCount.toLocaleString("en-US")}/>}
   </div></div>}
   {treasurySnapshot&&(finHas("cash")||finHas("bank")||finHas("wallets"))&&<div className="dashboard-financial-group"><h3 className="dashboard-financial-group-label">{ar?"النقدية والبنوك والمحافظ":"Cash, Banks & Wallets"}</h3><div className="dashboard-financial-grid">
    {finHas("cash")&&<FinCard k="cash" icon={Banknote} order={finOrder("cash")} label={ar?"الخزائن":"Cash"} sub={ar?"الرصيد":"Balance"} value={<><span className={treasurySnapshot.cash<0?"negative-value":""}>{treasurySnapshot.cash.toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})}</span> <span className="currency-suffix">{currencyLabel(treasurySnapshot.currency,ar)}</span></>}/>}
    {finHas("bank")&&<FinCard k="bank" icon={Landmark} order={finOrder("bank")} label={ar?"البنوك":"Banks"} sub={ar?"الرصيد":"Balance"} value={<><span className={treasurySnapshot.bank<0?"negative-value":""}>{treasurySnapshot.bank.toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})}</span> <span className="currency-suffix">{currencyLabel(treasurySnapshot.currency,ar)}</span></>}/>}
    {finHas("wallets")&&<FinCard k="wallets" icon={Wallet} order={finOrder("wallets")} label={ar?"المحافظ الإلكترونية":"E-Wallets"} sub={ar?"الرصيد":"Balance"} value={<><span className={treasurySnapshot.wallets<0?"negative-value":""}>{treasurySnapshot.wallets.toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})}</span> <span className="currency-suffix">{currencyLabel(treasurySnapshot.currency,ar)}</span></>}/>}
   </div></div>}
   {inventorySnapshot&&(finHas("inventoryValue")||finHas("inventoryItems"))&&<div className="dashboard-financial-group"><h3 className="dashboard-financial-group-label">{ar?"المخزون":"Inventory"}</h3><div className="dashboard-financial-grid">
    {finHas("inventoryValue")&&<FinCard k="inventoryValue" icon={Boxes} order={finOrder("inventoryValue")} label={ar?"قيمة المخزون":"Inventory Value"} sub={ar?"القيمة":"Value"} value={<><span className={inventorySnapshot.value<0?"negative-value":""}>{inventorySnapshot.value.toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})}</span> <span className="currency-suffix">{currencyLabel(inventorySnapshot.currency,ar)}</span></>}/>}
    {finHas("inventoryItems")&&<FinCard k="inventoryItems" icon={Package} order={finOrder("inventoryItems")} label={ar?"أصناف لها رصيد":"Items with Stock"} sub={ar?"عدد الأصناف":"Items"} value={inventorySnapshot.items.toLocaleString("en-US")}/>}
   </div></div>}
   {profitCashSnapshot&&(finHas("revenue")||finHas("net")||finHas("cashIn")||finHas("cashOut")||finHas("expenses"))&&<div className="dashboard-financial-group"><h3 className="dashboard-financial-group-label">{ar?"التدفق والربحية":"Flow & Profitability"}</h3><div className="dashboard-financial-grid">
    {finHas("revenue")&&<FinCard k="revenue" icon={BarChart3} order={finOrder("revenue")} label={ar?"الإيرادات":"Revenue"} sub={ar?"القيمة":"Value"} value={<><span className={profitCashSnapshot.revenue<0?"negative-value":""}>{profitCashSnapshot.revenue.toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})}</span> <span className="currency-suffix">{currencyLabel(profitCashSnapshot.currency,ar)}</span></>}/>}
    {finHas("net")&&<FinCard k="net" icon={BarChart3} order={finOrder("net")} label={ar?"صافي الربح":"Net Profit"} sub={ar?"صافي":"Net"} value={<><span className={profitCashSnapshot.net<0?"negative-value":""}>{profitCashSnapshot.net.toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})}</span> <span className="currency-suffix">{currencyLabel(profitCashSnapshot.currency,ar)}</span></>}/>}
    {finHas("cashIn")&&<FinCard k="cashIn" icon={Banknote} order={finOrder("cashIn")} label={ar?"التدفقات الداخلة":"Cash Inflow"} sub={ar?"القيمة":"Value"} value={<><span className={profitCashSnapshot.cashIn<0?"negative-value":""}>{profitCashSnapshot.cashIn.toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})}</span> <span className="currency-suffix">{currencyLabel(profitCashSnapshot.currency,ar)}</span></>}/>}
    {finHas("cashOut")&&<FinCard k="cashOut" icon={Banknote} order={finOrder("cashOut")} label={ar?"التدفقات الخارجة":"Cash Outflow"} sub={ar?"القيمة":"Value"} value={<><span className={profitCashSnapshot.cashOut<0?"negative-value":""}>{profitCashSnapshot.cashOut.toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})}</span> <span className="currency-suffix">{currencyLabel(profitCashSnapshot.currency,ar)}</span></>}/>}
    {finHas("expenses")&&<FinCard k="expenses" icon={ClipboardList} order={finOrder("expenses")} label={t.expensesLabel} sub={ar?"القيمة":"Value"} value={<><span className={profitCashSnapshot.expenses<0?"negative-value":""}>{profitCashSnapshot.expenses.toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})}</span> <span className="currency-suffix">{currencyLabel(profitCashSnapshot.currency,ar)}</span></>}/>}
    {visibleCards.filter(c=>["kNetCash","kMargin","kGrossMargin"].includes(c.key)).map(({key,value,icon:Icon})=>{const isPct=key==="kMargin"||key==="kGrossMargin";const display=value.toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})+(isPct?"%":"");return <FinCard key={key} k={key} icon={Icon} order={finOrder(key)} label={t[key as keyof typeof t]} sub={t.open} value={<><span className={value<0?"negative-value":""}>{display}</span>{key==="kNetCash"&&<span className="currency-suffix"> {currencyLabel(baseFinance?.currency||baseCurrency,ar)}</span>}</>}/>;})}
   </div></div>}
   {(returnsSnapshot||manufacturedValue!==null)&&(finHas("salesReturns")||finHas("purchaseReturns")||finHas("manufactured"))&&<div className="dashboard-financial-group"><h3 className="dashboard-financial-group-label">{ar?"المرتجعات والتصنيع":"Returns & Manufacturing"}</h3><div className="dashboard-financial-grid">
    {returnsSnapshot&&finHas("salesReturns")&&<FinCard k="salesReturns" icon={Undo2} order={finOrder("salesReturns")} label={t.salesReturnsLabel} sub={ar?"القيمة":"Value"} value={<><span className={returnsSnapshot.sales<0?"negative-value":""}>{returnsSnapshot.sales.toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})}</span> <span className="currency-suffix">{currencyLabel(baseCurrency,ar)}</span></>}/>}
    {returnsSnapshot&&finHas("purchaseReturns")&&<FinCard k="purchaseReturns" icon={Undo2} order={finOrder("purchaseReturns")} label={t.purchaseReturnsLabel} sub={ar?"القيمة":"Value"} value={<><span className={returnsSnapshot.purchases<0?"negative-value":""}>{returnsSnapshot.purchases.toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})}</span> <span className="currency-suffix">{currencyLabel(baseCurrency,ar)}</span></>}/>}
    {manufacturedValue!==null&&finHas("manufactured")&&<FinCard k="manufactured" icon={Factory} order={finOrder("manufactured")} label={t.manufacturedValue} sub={ar?"القيمة":"Value"} value={<><span className={manufacturedValue<0?"negative-value":""}>{manufacturedValue.toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})}</span> <span className="currency-suffix">{currencyLabel(baseCurrency,ar)}</span></>}/>}
   </div></div>}
   {arApSnapshot&&(finHas("receivables")||finHas("payables")||visibleCards.some(c=>c.key==="kWorking"))&&<div className="dashboard-financial-group"><h3 className="dashboard-financial-group-label">{ar?"الذمم":"Receivables & Payables"}</h3><div className="dashboard-financial-grid">
    {finHas("receivables")&&<FinCard k="receivables" icon={Users} order={finOrder("receivables")} label={ar?"مستحق من العملاء":"Customer Receivables"} sub={ar?"الرصيد":"Balance"} value={<><span className={arApSnapshot.receivables<0?"negative-value":""}>{arApSnapshot.receivables.toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})}</span> <span className="currency-suffix">{currencyLabel(arApSnapshot.currency,ar)}</span></>}/>}
    {finHas("payables")&&<FinCard k="payables" icon={Users} order={finOrder("payables")} label={ar?"مستحق للموردين":"Supplier Payables"} sub={ar?"الرصيد":"Balance"} value={<><span className={arApSnapshot.payables<0?"negative-value":""}>{arApSnapshot.payables.toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})}</span> <span className="currency-suffix">{currencyLabel(arApSnapshot.currency,ar)}</span></>}/>}
    {visibleCards.filter(c=>c.key==="kWorking").map(({key,value,icon:Icon})=><FinCard key={key} k={key} icon={Icon} order={finOrder(key)} label={t[key as keyof typeof t]} sub={t.open} value={<><span className={value<0?"negative-value":""}>{value.toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})}</span> <span className="currency-suffix">{currencyLabel(baseFinance?.currency||baseCurrency,ar)}</span></>}/>)}
   </div></div>}
   {visibleCards.filter(c=>!["salesInvoices","purchaseInvoices","kAvgSale","kAvgPur","kSalesCount","kPurCount","kNetCash","kMargin","kGrossMargin","kWorking"].includes(c.key)).length>0&&<div className="dashboard-financial-group"><h3 className="dashboard-financial-group-label">{ar?"مؤشرات عامة":"General Indicators"}</h3><div className="dashboard-financial-grid">{visibleCards.filter(c=>!["salesInvoices","purchaseInvoices","kAvgSale","kAvgPur","kSalesCount","kPurCount","kNetCash","kMargin","kGrossMargin","kWorking"].includes(c.key)).map(({key,value,icon:Icon})=><FinCard key={key} k={key} icon={Icon} order={finOrder(key)} label={t[key as keyof typeof t]} sub={t.open} value={<span className={value<0?"negative-value":""}>{value.toLocaleString("en-US")}</span>}/>)}</div></div>}
   {financeTotals.some(row=>row.currency!==baseCurrency)&&finHas("foreignTotals")&&<div className="dashboard-financial-group"><h3 className="dashboard-financial-group-label">{ar?"عملات أخرى":"Other Currencies"}</h3><div className="dashboard-financial-grid">{financeTotals.filter(row=>row.currency!==baseCurrency).map(row=><FinCard key={currencyLabel(row.currency,ar)} k={`currency:${row.currency}`} icon={Banknote} label={currencyLabel(row.currency,ar)} sub={`${t.purchaseValue}: ${row.purchases.toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})}`} value={<span className={row.sales<0?"negative-value":""}>{row.sales.toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})}</span>}/>)}</div></div>}
  </section>
   <article className="panel activity-panel"><div className="panel-heading"><div><h2>{t.recent}</h2><p>{t.subtitle}</p></div><ClipboardList size={20}/></div>
    <div className="table-wrap"><table><thead><tr><th>{t.number}</th><th>{t.type}</th><th>{t.date}</th><th>{t.party}</th><th>{t.warehouse}</th><th>{t.total}</th><th>{t.paymentStatus}</th><th>{t.status}</th></tr></thead><tbody>{recent.map(row=>{const meta=recentMeta[row.id];return <tr key={row.id} className="clickable-document-row" onClick={()=>void openDocument(row)} tabIndex={0} onKeyDown={e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();void openDocument(row);}}}><td className="document-number">{shortDocumentNumber(row.document_number)}</td><td>{documentName(row.document_type)}</td><td>{formatDate(row.document_date)}</td><td>{meta?.party||"—"}</td><td>{meta?.warehouse||"—"}</td><td>{meta?.total!==undefined?<><span className={meta.total<0?"negative-value":""}>{meta.total.toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:2})}</span> <span className="currency-suffix">{currencyLabel(row.currency_code||baseCurrency,ar)}</span></>:"—"}</td><td>{meta?.paid!==undefined?<><small>{t.paidAmt}:</small> <span className={(meta.paid||0)<0?"negative-value":""}>{Number(meta.paid||0).toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:2})}</span> · <small>{t.outstandingAmt}:</small> <span className={(meta.outstanding||0)<0?"negative-value":""}>{Number(meta.outstanding||0).toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:2})}</span> <span className="currency-suffix">{currencyLabel(row.currency_code||baseCurrency,ar)}</span></>:"—"}</td><td><span className={`status status-${row.status}`}>{statusName(row.status)}</span></td></tr>;})}</tbody><tfoot><tr><th>{ar?"الإجمالي":"Total"}: {recent.length}</th><th/><th/><th/><th/><th/><th/><th/></tr></tfoot></table>{loading&&<div className="empty-state">{t.loading}</div>}{!loading&&recent.length===0&&<div className="empty-state">{t.empty}</div>}</div>
   </article>
  </>:<div className="analytics-workspace"><div className="dashboard-chart-grid">{visibleCharts.map(key=><div className="dashboard-chart-slot" key={key}>{renderChart(key)}</div>)}</div>{visibleCharts.length===0&&<div className="empty-state">{ar?"لم تختر أي رسم بياني. يمكنك تفعيل الرسوم من الإعدادات.":"No charts selected. Enable charts in Settings."}</div>}</div>}
 </section>;
}
