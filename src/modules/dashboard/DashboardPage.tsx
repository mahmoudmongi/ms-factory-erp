import { currencyLabel, formatDate, shortDocumentNumber, originalNote } from "../../lib/format";
import { toCsv } from "../../lib/csv.mjs";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useErpRealtimeRefresh } from "../../lib/realtime";
import { Activity, Boxes, Package, Users, ClipboardList, BarChart3, X, ShoppingCart, ShoppingBag, Printer, ExternalLink, Pencil, Receipt, Banknote, ArrowRightLeft, Undo2, PackagePlus, Factory, History, Wallet, Landmark, AlertTriangle, Clock, LoaderCircle } from "lucide-react";
import { DASHBOARD_SHORTCUTS } from "../../lib/dashboardShortcuts";
import { printInvoiceDocument, shareInvoiceDocument, type InvoiceDocumentData } from "../../lib/invoiceDocument";
import type { Language, TranslationKey } from "../../i18n";
import { supabase } from "../../lib/supabase";
import { getErpScope, getDatabaseError, fetchRowsInChunks, localDateString } from "../../lib/erp";
import { prefetchInvoiceRegister } from "../../lib/invoiceRegisterPrefetch";
import { getOrLoadCached, invalidateQueryCache } from "../../lib/queryCache";
import DateRangeFilter from "../../components/DateRangeFilter";
import ShareDocumentMenu from "../../components/ShareDocumentMenu";
import type { ShareDocumentFormat } from "../../lib/pdf";
import { companyDisplayName, getCachedBranding } from "../../lib/branding";
import { loadDashboardDrilldown, type DrillColumn, type Drilldown } from "./dashboardDrilldown";
import { docStatusLabel } from "../../lib/labels";
import { setDocumentIntent } from "../../lib/documentIntent";
import DocumentQuickEditModal from "./DocumentQuickEditModal";
import { createFinancialIndicators } from "../../lib/financialIndicators";

type DocumentRow={id:string;document_number:string;document_type:string;document_date:string;status:string;party_id:string|null;currency_code:string;header_discount_amount:number|null;exchange_rate:number|null};
type RecentMeta={party?:string;total?:number;warehouse?:string;paid?:number;outstanding?:number;paymentStatus?:string};
type Stats={products:number;warehouses:number;parties:number;documents:number;salesInvoices:number;purchaseInvoices:number};
type ActivityRow={row_kind:string;month_key:string|null;document_type:string|null;document_count:number;sales_count:number;purchase_count:number};
type FinancialMetrics={averageSale:number;averagePurchase:number;netMargin:number;grossMargin:number;netCash:number;working:number};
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
async function cachedResult<T>(query:any,key:string,force=false):Promise<T>{return getOrLoadCached<T>(key,async()=>{const result=await query;if(result.error)throw result.error;return result;},{force,ttlMs:120_000});}
const copy={
 ar:{title:"لوحة التحكم",subtitle:"ملخص مباشر للبيانات المسجلة في قاعدة بيانات الشركة",products:"الأصناف",warehouses:"المخازن",parties:"العملاء والموردون",documents:"المستندات",salesInvoices:"قيمة المبيعات المرحلة",purchaseInvoices:"قيمة المشتريات المرحلة",recent:"أحدث المستندات",number:"رقم المستند",type:"النوع",date:"التاريخ",status:"الحالة",party:"الطرف",total:"الإجمالي",warehouse:"المخزن",paidAmt:"المدفوع",outstandingAmt:"المتبقي",paymentStatus:"حالة السداد",empty:"لا توجد مستندات مسجلة حتى الآن.",loading:"جارٍ تحميل ملخص النظام...",refresh:"تحديث",error:"تعذر تحميل ملخص النظام.",sales:"بيع",sales_order:"أمر بيع",sales_invoice:"فاتورة بيع",purchase:"شراء",purchase_order:"أمر شراء",purchase_invoice:"فاتورة شراء",sales_return:"مرتجع بيع",purchase_return:"مرتجع شراء",draft:"مسودة",posted:"مرحل",cancelled:"ملغي",other:"مستند",active:"مسجل",notConfigured:"إعداد الاتصال بقاعدة البيانات غير مكتمل.",analytics:"مركز التحليلات",trend:"حركة المستندات خلال آخر 6 أشهر",volume:"عدد المستندات",open:"فتح التفاصيل",noChart:"لا توجد بيانات كافية لعرض الرسم البياني.",period:"آخر 6 أشهر",comparison:"المبيعات والمشتريات والتصنيع",typeDistribution:"توزيع المستندات حسب النوع",salesLabel:"مبيعات",purchasesLabel:"مشتريات",financialSnapshot:"ملخص القيم المالية",lastSixMonths:"آخر 6 أشهر",salesValue:"قيمة المبيعات المرحلة",purchaseValue:"قيمة المشتريات المرحلة",dueAlerts:"تنبيهات الاستحقاق",overdue:"متأخر السداد",dueSoon:"مستحق خلال 7 أيام",topCustomersChart:"أفضل العملاء حسب المبيعات",topProductsChart:"أفضل الأصناف حسب المبيعات",productionChart:"إنتاج التصنيع الداخلي",subcontractingChart:"إنتاج التصنيع لدى الغير",warehouseChart:"قيمة المخزون حسب المخزن",planned:"المخطط",accepted:"المقبول",expensesChart:"توزيع المصروفات",purchasesWarehouseChart:"المشتريات حسب المخزن",topProductsQtyChart:"أفضل الأصناف بالكمية المباعة",alerts:"تنبيهات",lowStock:"أصناف تحتاج إعادة طلب",openOrders:"أوامر تصنيع مفتوحة",manufacturedValue:"قيمة الإنتاج المستلم",salesReturnsLabel:"مرتجعات المبيعات",purchaseReturnsLabel:"مرتجعات المشتريات",expensesLabel:"المصروفات",kManufactured:"قيمة التصنيع",kCash:"النقدية والبنوك",kReceivable:"مستحق لنا",kPayable:"مستحق علينا",kAvgSale:"متوسط الفاتورة",kSalesCount:"عدد فواتير البيع",kPurCount:"عدد فواتير الشراء",kAvgPur:"متوسط فاتورة الشراء",kNetProfit:"صافي الربح",kStockValue:"قيمة المخزون",kMargin:"هامش صافي الربح %",kSaleReturns:"مرتجعات البيع",kPurReturns:"مرتجعات الشراء",kCashIn:"داخل الخزائن والبنوك",kCashOut:"خارج الخزائن والبنوك",kNetCash:"صافي حركة النقدية",kWorking:"صافي أرصدة العملاء والموردين",kProduced:"إيصالات الإنتاج",kStockMovements:"حركات المخزون",kLowStock:"أصناف تحت الحد",kCustomers:"عدد العملاء",kSuppliers:"عدد الموردين",kIncome:"الإيرادات",kExpensesVal:"المصروفات",kGrossMargin:"هامش مجمل الربح %",kCashBoxes:"عدد الخزائن والبنوك",kOpenProduction:"أوامر إنتاج جارية",kMoves:"حركات الفترة",kStockUnits:"وحدات المخزون",cashMovementChart:"حركة النقدية والبنوك",cashInLabel:"داخل",cashOutLabel:"خارج",agingChart:"أعمار الذمم المدينة",purchasesTypeChart:"المشتريات حسب نوع المخزن",alertsChart:"تنبيهات",manufacturingLabel:"التصنيع",overdueDocsLabel:"مستندات متأخرة",dueSoonDocsLabel:"مستندات مستحقة قريبًا"},
 en:{title:"Dashboard",subtitle:"Live summary of records stored in the company database",products:"Items",warehouses:"Warehouses",parties:"Customers & Suppliers",documents:"Documents",salesInvoices:"Posted sales value",purchaseInvoices:"Posted purchase value",recent:"Recent Documents",number:"Document No.",type:"Type",date:"Date",status:"Status",party:"Party",total:"Total",warehouse:"Warehouse",paidAmt:"Paid",outstandingAmt:"Outstanding",paymentStatus:"Payment status",empty:"No documents have been recorded yet.",loading:"Loading system summary...",refresh:"Refresh",error:"Unable to load the dashboard.",sales:"Sales",sales_order:"Sales Order",sales_invoice:"Sales Invoice",purchase:"Purchase",purchase_order:"Purchase Order",purchase_invoice:"Purchase Invoice",sales_return:"Sales Return",purchase_return:"Purchase Return",draft:"Draft",posted:"Posted",cancelled:"Cancelled",other:"Document",active:"Recorded",notConfigured:"Database connection is not configured.",analytics:"Analytics Center",trend:"Document activity over the last 6 months",volume:"Documents",open:"Open details",noChart:"Not enough data to display this chart.",period:"Last 6 months",comparison:"Sales, purchases and manufacturing",typeDistribution:"Documents by type",salesLabel:"Sales",purchasesLabel:"Purchases",financialSnapshot:"Financial Snapshot",lastSixMonths:"Last 6 months",salesValue:"Posted Sales Value",purchaseValue:"Posted Purchase Value",dueAlerts:"Payment Due Alerts",overdue:"Overdue",dueSoon:"Due within 7 days",topCustomersChart:"Top Customers by Sales",topProductsChart:"Top Products by Sales",productionChart:"In-house Production Output",subcontractingChart:"Subcontracting Output",warehouseChart:"Stock Value by Warehouse",planned:"Planned",accepted:"Accepted",expensesChart:"Expense Distribution",purchasesWarehouseChart:"Purchases by Warehouse",topProductsQtyChart:"Top Products by Quantity Sold",alerts:"Alerts",lowStock:"Items Needing Reorder",openOrders:"Open Manufacturing Orders",manufacturedValue:"Received Production Value",salesReturnsLabel:"Sales Returns",purchaseReturnsLabel:"Purchase Returns",expensesLabel:"Expenses",kManufactured:"Manufacturing value",kCash:"Cash and banks",kReceivable:"Receivable",kPayable:"Payable",kAvgSale:"Average invoice",kSalesCount:"Sales invoices",kPurCount:"Purchase invoices",kAvgPur:"Average purchase",kNetProfit:"Net profit",kStockValue:"Inventory value",kMargin:"Net profit margin %",kSaleReturns:"Sales returns",kPurReturns:"Purchase returns",kCashIn:"Cash inflow",kCashOut:"Cash outflow",kNetCash:"Net cash movement",kWorking:"Net customer/supplier balances",kProduced:"Production receipts",kStockMovements:"Stock movements",kLowStock:"Items below minimum",kCustomers:"Customers",kSuppliers:"Suppliers",kIncome:"Revenue",kExpensesVal:"Expenses",kGrossMargin:"Gross margin %",kCashBoxes:"Cash boxes and banks",kOpenProduction:"Open production orders",kMoves:"Period movements",kStockUnits:"Stock units",cashMovementChart:"Cash and bank movement",cashInLabel:"In",cashOutLabel:"Out",agingChart:"Receivables aging",purchasesTypeChart:"Purchases by warehouse type",alertsChart:"Alerts",manufacturingLabel:"Manufacturing",overdueDocsLabel:"Overdue documents",dueSoonDocsLabel:"Due soon documents"}
};
const SHORTCUT_ICONS:Record<string,typeof ClipboardList>={newPurchaseInvoice:ShoppingCart,newSalesInvoice:ShoppingBag,newReceiptVoucher:Receipt,newPaymentVoucher:Banknote,newTransfer:ArrowRightLeft,purchaseOrder:ClipboardList,salesOrder:ClipboardList,goodsReceipt:Package,salesReturn:Undo2,purchaseReturn:Undo2,newProduct:PackagePlus,productionOrder:Factory,subcontractingOrder:Factory,stockCount:Boxes,partyStatement:Users,reports:BarChart3,timeline:History};
export default function DashboardPage({language,onNavigate,widgetKeys,chartKeys,shortcutKeys,financialKeys,isActive=true,canWriteSales=false,canWritePurchases=false}:{language:Language;onNavigate?:(key:TranslationKey,voucherSide?: "receipt"|"payment",shortcutKey?:string)=>void;widgetKeys?:string[];chartKeys?:string[];shortcutKeys?:string[];financialKeys?:string[];isActive?:boolean;canWriteSales?:boolean;canWritePurchases?:boolean}){
 const ar=language==="ar",t=copy[language];
 const lastLoadKeyRef=useRef("");
 const dashboardDirtyRef=useRef(false);
 const chartSelectionKey=JSON.stringify(chartKeys??null);
 const [quickEditOpen,setQuickEditOpen]=useState(false);
 const pullStartRef=useRef<number|null>(null);
 const pullFiredRef=useRef(false);
 const pullReadyRef=useRef(false);
 const pullStartedAtRef=useRef(0);
 const pullScrollerRef=useRef<HTMLElement|null>(null);
 const [pullReady,setPullReady]=useState(false);
 const realtimeReloadRef=useRef(0),realtimeTimerRef=useRef<ReturnType<typeof setTimeout>|null>(null);
 const [pullY,setPullY]=useState(0);
 const [stats,setStats]=useState<Stats>({products:0,warehouses:0,parties:0,documents:0,salesInvoices:0,purchaseInvoices:0}),[recent,setRecent]=useState<DocumentRow[]>([]),[recentMeta,setRecentMeta]=useState<Record<string,RecentMeta>>({}),[trendRows,setTrendRows]=useState<ActivityRow[]>([]),[financeTotals,setFinanceTotals]=useState<FinanceTotal[]>([]),[baseCurrency,setBaseCurrency]=useState("EGP"),[treasurySnapshot,setTreasurySnapshot]=useState<TreasurySnapshot|null>(null),[arApSnapshot,setArApSnapshot]=useState<ArApSnapshot|null>(null),[dueSnapshot,setDueSnapshot]=useState<DueSnapshot|null>(null),[profitCashSnapshot,setProfitCashSnapshot]=useState<ProfitCashSnapshot|null>(null),[inventorySnapshot,setInventorySnapshot]=useState<InventorySnapshot|null>(null),[topCustomers,setTopCustomers]=useState<RankRow[]>([]),[topProducts,setTopProducts]=useState<RankRow[]>([]),[topWarehouses,setTopWarehouses]=useState<RankRow[]>([]),[returnsSnapshot,setReturnsSnapshot]=useState<ReturnsSnapshot|null>(null),[lowStockCount,setLowStockCount]=useState<number|null>(null),[openOrdersCount,setOpenOrdersCount]=useState<number|null>(null),[manufacturedValue,setManufacturedValue]=useState<number|null>(null),[expensesByAccount,setExpensesByAccount]=useState<RankRow[]>([]),[purchasesByWarehouse,setPurchasesByWarehouse]=useState<RankRow[]>([]),[topProductsQty,setTopProductsQty]=useState<RankRow[]>([]),[productionSnapshot,setProductionSnapshot]=useState<OutputSnapshot|null>(null),[subcontractSnapshot,setSubcontractSnapshot]=useState<OutputSnapshot|null>(null),[loading,setLoading]=useState(true),[statsReady,setStatsReady]=useState(false),[financeReady,setFinanceReady]=useState(false),[heavySettled,setHeavySettled]=useState(false),[dateRange,setDateRange]=useState({from:"",to:""}),[error,setError]=useState(""),[view,setView]=useState<"overview"|"analytics">("overview"),[selectedDocument,setSelectedDocument]=useState<DocumentRow|null>(null),[documentDetail,setDocumentDetail]=useState<any>(null),[detailLoading,setDetailLoading]=useState(false),[detailError,setDetailError]=useState(""),[monthlyValues,setMonthlyValues]=useState<Record<string,{sales:number;purchases:number}>>({}),[drilldown,setDrilldown]=useState<{title:string;loading:boolean;error:string;data:Drilldown|null}|null>(null),[periodCounts,setPeriodCounts]=useState({sales:0,purchases:0,moves:0}),[partyKindCounts,setPartyKindCounts]=useState<{customers:number;suppliers:number}|null>(null),[cashBoxesCount,setCashBoxesCount]=useState<number|null>(null),[stockUnitsTotal,setStockUnitsTotal]=useState<number|null>(null),[stockMovementsCount,setStockMovementsCount]=useState<number|null>(null),[productionReceiptsCount,setProductionReceiptsCount]=useState<number|null>(null),[agingRows,setAgingRows]=useState<RankRow[]>([]),[cashMonthly,setCashMonthly]=useState<{key:string;balance:number}[]>([]),[manufacturedByMonth,setManufacturedByMonth]=useState<Record<string,number>>({}),[purchasesByWarehouseType,setPurchasesByWarehouseType]=useState<RankRow[]>([]);
 const [financialMetrics,setFinancialMetrics]=useState<FinancialMetrics>({averageSale:0,averagePurchase:0,netMargin:0,grossMargin:0,netCash:0,working:0});
 async function load(force=false,silent=false){
  if(!supabase){setError(t.notConfigured);setLoading(false);return;}
  if(!silent){setLoading(true);setError("");}
  try{
   const scope=await getErpScope();
   const indicators=createFinancialIndicators(scope,force);
   const dashboardKey=`erp-dashboard:${scope.userId}:${scope.organizationId}:${scope.branchId}:`;
   const periodKey=JSON.stringify({from:dateRange.from,to:dateRange.to,view,language});
   const needsTrend=view==="analytics"&&(!chartKeys||chartKeys.some(key=>["trend","typeDistribution","comparison"].includes(key)));
   const core=await indicators.coreDisplay();
   const coreRow:any=core.data?.[0]||{};
   const counts:any=coreRow.stats||{};
   const recentDocs:DocumentRow[]=coreRow.recent||[];
   setStats({products:Number(counts.products||0),warehouses:Number(counts.warehouses||0),parties:Number(counts.parties||0),
     documents:Number(counts.documents||0),salesInvoices:Number(counts.salesInvoices||0),purchaseInvoices:Number(counts.purchaseInvoices||0)});
   setRecent(recentDocs);
   setStatsReady(true);
   setTrendRows([]);
   // Reveal the dashboard as soon as its core counts and recent documents are ready.
   // Financial/treasury aggregates continue in the background and fill their cards independently.
   setLoading(false);
   await new Promise(resolve=>setTimeout(resolve,60));
   if(needsTrend)void indicators.documentActivity(dateRange,periodKey).then(result=>setTrendRows((result.data||[]) as unknown as ActivityRow[])).catch(()=>{});
   if(recentDocs.length){ void (async()=>{ try{
      const result=await indicators.recentDisplay(recentDocs.map(doc=>doc.id));
      const nextMeta:Record<string,RecentMeta>={};
      for(const row of (result.data||[]) as any[]){
        nextMeta[row.document_id]={party:ar?row.party_name_ar:(row.party_name_en||row.party_name_ar),
          warehouse:ar?row.warehouse_name_ar:(row.warehouse_name_en||row.warehouse_name_ar),
          total:row.total==null?undefined:Number(row.total),paid:row.paid==null?undefined:Number(row.paid),
          outstanding:row.outstanding==null?undefined:Number(row.outstanding),paymentStatus:row.payment_status};
      }
      setRecentMeta(nextMeta);
    }catch{/* supplementary metadata */} })(); }
    // Independent first-phase loads start now and overlap the finance
   // chain below instead of waiting behind it: returns, treasury bundle,
   // analytics names, and the production/subcontract receipt chains.
   const treasuryPromise=indicators.treasuryDisplay();treasuryPromise.catch(()=>{});
   // These cards are independent of the finance/treasury chain; start their
   // RPCs now so their 0.4-1.0s work overlaps it instead of starting after it.
   const asOfDate=dateRange.to||localDateString();
   const receivablesPromise=indicators.receivablesDisplay(asOfDate);receivablesPromise.catch(()=>{});
   const inventoryPromise=indicators.inventorySummary();inventoryPromise.catch(()=>{});
   const operationalPromise=indicators.operationalDisplay(dateRange,periodKey);operationalPromise.catch(()=>{});
   const cashHistoryPromise=indicators.cashHistory(asOfDate);cashHistoryPromise.catch(()=>{});
    // Top party/product names are returned by dashboard_finance_summary.
   const productionSummaryPromise=view==="analytics"&&(!chartKeys||chartKeys.some(key=>["production","subcontracting"].includes(key)))?indicators.productionSummary(dateRange,periodKey):null;if(productionSummaryPromise)productionSummaryPromise.catch(()=>{});
   const stockMovementPromise=view==="analytics"&&(!chartKeys||chartKeys.includes("comparison"))?indicators.stockMovements(dateRange,periodKey):null;if(stockMovementPromise)stockMovementPromise.catch(()=>{});
   // Production/subcontract outputs come from dashboard_production_summary above.
   const financeResult=await indicators.financeDisplay(dateRange,periodKey,view==="analytics");
   if(financeResult.error)throw financeResult.error;
   const display:any=financeResult.data?.[0]||{};
    const financeRows:any[]=display.summary_rows||[],performance:any=display.performance||{},metrics:any=display.metrics||{};
    const financeSalesCount=Number(metrics.sales_count||0),financePurchaseCount=Number(metrics.purchase_count||0);
    setFinancialMetrics(prev=>({...prev,averageSale:Number(metrics.average_sale||0),averagePurchase:Number(metrics.average_purchase||0),
      netMargin:Number(metrics.net_margin||0),grossMargin:Number(metrics.gross_margin||0),netCash:Number(metrics.net_cash||0)}));
    setReturnsSnapshot({sales:Number(metrics.sales_returns||0),purchases:Number(metrics.purchase_returns||0)});
    setFinanceTotals(financeRows.filter(row=>row.row_kind==="currency").map(row=>({currency:row.currency_code,sales:Number(row.net_sales||0),purchases:Number(row.net_purchases||0)})).sort((a,b)=>a.currency.localeCompare(b.currency)));
    setMonthlyValues(Object.fromEntries(financeRows.filter(row=>row.row_kind==="month").map(row=>[row.month_key,{sales:Number(row.net_sales||0),purchases:Number(row.net_purchases||0)}])));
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
   let displayCurrency=baseCurrency;
   try{
     const treasury=await treasuryPromise;
     const row:any=treasury.data?.[0];
     if(row){displayCurrency=row.currency_code||"EGP";setBaseCurrency(displayCurrency);setCashBoxesCount(Number(row.account_count||0));
       setTreasurySnapshot({currency:row.currency_code||"EGP",cash:Number(row.cash||0),bank:Number(row.bank||0),wallets:Number(row.wallets||0)});}
     else setTreasurySnapshot(null);
   }catch{setTreasurySnapshot(null);}
   setPeriodCounts({sales:financeSalesCount,purchases:financePurchaseCount,moves:Number(metrics.movement_count||0)});
   setFinanceReady(true);
    // Core dashboard content is already visible. The remaining snapshots below
   // (AR/AP aging, profit/cash over all journals, inventory valuation) fill in as they finish.
   await new Promise(resolve=>setTimeout(resolve,60));
   // Heavy snapshots are independent (AR/AP, profit/cash, inventory,
   // analytics movements, low-stock counts): run them concurrently instead
   // of sequentially, so each card appears when its own data lands rather
   // than after every earlier block (was ~7.7s cold for net profit).
   await Promise.all([
    (async()=>{try{
     const result=await receivablesPromise;
     const row:any=(result.data?.[0] as any)?.result||{};
     const currency=displayCurrency;
     const receivables=Number(row.receivables||0),payables=Number(row.payables||0);
     setFinancialMetrics(prev=>({...prev,working:Number(row.net||0)}));
     const {overdue,overdue_count,due_soon,due_soon_count,overdue_sales,overdue_sales_count,overdue_purchases,overdue_purchases_count}=row;
     const labels=ar?["غير مستحقة بعد","1 إلى 30 يوم","31 إلى 60 يوم","61 إلى 90 يوم","أكثر من 90 يوم"]:["Not yet due","1 to 30 days","31 to 60 days","61 to 90 days","Over 90 days"];
     setAgingRows((row.aging_totals||[]).map((value:number,i:number)=>({label:labels[i],value:Number(value)})));
     setArApSnapshot({currency,receivables,payables});
     setDueSnapshot({currency,overdue:Number(overdue||0),dueSoon:Number(due_soon||0),overdueCount:Number(overdue_count||0),dueSoonCount:Number(due_soon_count||0),
       overdueSales:Number(overdue_sales||0),overdueSalesCount:Number(overdue_sales_count||0),overduePurchases:Number(overdue_purchases||0),overduePurchasesCount:Number(overdue_purchases_count||0)});
     }catch{setArApSnapshot(null);setDueSnapshot(null);setAgingRows([]);} })(),
    (async()=>{try{
     const currency=displayCurrency;
     setProfitCashSnapshot({currency,revenue:Number(performance.revenue||0),costs:Number(performance.costs||0),expenses:Number(performance.expenses||0),
       net:Number(performance.net||0),cashIn:Number(performance.cash_in||0),cashOut:Number(performance.cash_out||0)});
     setExpensesByAccount((performance.expense_rows||[]).map((row:any)=>({label:String(ar?row.name_ar:(row.name_en||row.name_ar)),value:Number(row.value||0)})));
     try{
       const history=await cashHistoryPromise;
       const rows:any[]=history.data||[];
       setCashMonthly(rows.map(row=>({key:String(row.month_key),balance:Number(row.balance||0)})));
       const last=rows[rows.length-1];
       if(last)setTreasurySnapshot(prev=>({currency:prev?.currency||currency,cash:Number(last.cash_balance||0),bank:Number(last.bank_balance||0),wallets:prev?.wallets||0}));
     }catch{setCashMonthly([]);}
     }catch{setProfitCashSnapshot(null);setExpensesByAccount([]);setCashMonthly([]);} })(),
   (async()=>{try{
    const summaryResult=await inventoryPromise;
    if(summaryResult.error)throw summaryResult.error;
    const summary=Array.isArray(summaryResult.data)?summaryResult.data[0]:summaryResult.data;
    const warehouses:any[]=Array.isArray(summary?.warehouses)?summary.warehouses:[];
    setTopWarehouses(view==="analytics"?warehouses.filter((row:any)=>Number(row.value)>0).slice(0,5).map((row:any)=>({label:String(ar?row.label_ar:(row.label_en||row.label_ar)),value:Number(row.value)})):[]);
    setInventorySnapshot({currency:displayCurrency,value:Number(summary?.total_value||0),items:Number(summary?.item_count||0)});
    setLowStockCount(Number(summary?.low_stock_count||0));
    setStockUnitsTotal(Number(summary?.total_units||0));
   }catch{setInventorySnapshot(null);setTopWarehouses([]);setLowStockCount(null);setStockUnitsTotal(null);} })(),
    (async()=>{try{
     const result=await operationalPromise;
     const display:any=result.data?.[0]||{},metrics=display.metrics||{};
     setManufacturedValue(Number(metrics.manufactured||0));
     setProductionReceiptsCount(Number(metrics.production_count||0));
     setStockMovementsCount(Number(metrics.movement_count||0));
     setOpenOrdersCount(Number(metrics.open_orders||0));
     let manufacturedMonths:Record<string,number>={...(display.production_months||{})};
     if(stockMovementPromise){
       try{
         const movementResult=await stockMovementPromise;
         if(!movementResult.error){
           const fromMovements:Record<string,number>={};
           for(const row of (movementResult.data||[]) as any[]){
             if(!["production_receipt","subcontract_receipt"].includes(String(row.movement_type))||!row.month_key)continue;
             fromMovements[row.month_key]=(fromMovements[row.month_key]||0)+Number(row.total_value||0);
           }
           if(Object.keys(fromMovements).length)manufacturedMonths=fromMovements;
         }
       }catch{/* keep the production-only fallback */}
     }
     setManufacturedByMonth(manufacturedMonths);
     setPurchasesByWarehouse((display.purchases_warehouses||[]).map((row:any)=>({label:String(ar?row.name_ar:(row.name_en||row.name_ar)),value:Number(row.value||0)})));
     const labels:Record<string,[string,string]>={raw_materials:["خامات","Raw materials"],work_in_progress:["تحت التشغيل","Work in progress"],finished_goods:["منتج تام","Finished goods"],purchased_goods:["بضاعة مشتراة","Purchased goods"],scrap:["هالك","Scrap"],subcontractor:["عهدة لدى الغير","Subcontractor custody"],other:["أخرى","Other"]};
     setPurchasesByWarehouseType((display.purchases_types||[]).map((row:any)=>({label:(labels[row.kind]||labels.other)[ar?0:1],value:Number(row.value||0)})));
    }catch{setManufacturedValue(null);setPurchasesByWarehouse([]);setProductionReceiptsCount(null);setManufacturedByMonth({});setPurchasesByWarehouseType([]);} })(),
    (async()=>{try{
     const [partyKindResult]=await Promise.all([
      cachedResult<any>((supabase as any).rpc("dashboard_party_kind_counts",{p_organization_id:scope.organizationId}),dashboardKey+"party-kind-counts",force)
     ]);
     
     const counts=Array.isArray(partyKindResult.data)?partyKindResult.data[0]:partyKindResult.data;
     setPartyKindCounts({customers:Number(counts?.customers||0),suppliers:Number(counts?.suppliers||0)});
    }catch{setOpenOrdersCount(null);} })()]);
   setHeavySettled(true);
  }catch(e){lastLoadKeyRef.current="";if(!silent)setError(getDatabaseError(e,language));}finally{if(!silent)setLoading(false);}
 }
 async function openDocument(row:DocumentRow){
  if(!supabase)return;setSelectedDocument(row);setDocumentDetail(null);setDetailError("");setDetailLoading(true);
  const client=supabase;
  const isInvoice=row.document_type==="sales_invoice"||row.document_type==="purchase_invoice";
  const isSalesDoc=row.document_type==="sales_invoice";
  try{
   // Opening a document used to walk eleven dependent requests (party, then products,
   // then units, then the settlement, …). Each query answers in tens of milliseconds,
   // so a phone spent seconds on round trips. Everything keyed by the clicked row now
   // starts together; header-dependent lookups form a second wave and the order /
   // warehouse names a third.
   const [doc,lines,scope,movementRows,allocRes,retRes]=await Promise.all([
    client.from("documents").select("id,document_number,document_type,document_date,due_date,status,party_id,currency_code,exchange_rate,notes,header_discount_amount,header_discount_rate").eq("id",row.id).single(),
    client.from("document_lines").select("id,product_id,variant_id,quantity,unit_price,discount_amount,line_total,unit_code,conversion_to_base,received_quantity,accepted_quantity,rejected_quantity,legacy_source_item_name").eq("document_id",row.id),
    getErpScope(),
    client.from("stock_movements").select("warehouse_id").eq("source_document_id",row.id),
    isInvoice&&row.status==="posted"?(client as any).from("cash_document_allocations").select("cash_document_id,allocated_amount").eq("invoice_document_id",row.id):Promise.resolve({data:[],error:null}),
    isInvoice&&row.status==="posted"?(client as any).from(isSalesDoc?"sales_returns":"purchase_returns").select("return_number,return_date,total_amount,currency_code,status").eq(isSalesDoc?"sales_invoice_document_id":"purchase_invoice_document_id",row.id):Promise.resolve({data:[],error:null})
   ]);
   if(doc.error)throw doc.error;if(lines.error&&lines.error.code!=="42P01")throw lines.error;
   const lineRows=lines.data||[];
   const productIds=[...new Set(lineRows.map(x=>x.product_id))];
   const variantIds=[...new Set(lineRows.map(x=>x.variant_id).filter(Boolean))];
   const unitCodes=[...new Set(lineRows.map(x=>x.unit_code).filter(Boolean))];
   const allocationRows=(((allocRes as any).data)||[]) as any[];
   const cashIds=[...new Set(allocationRows.map(x=>x.cash_document_id).filter(Boolean))] as string[];
   const metaTable=doc.data.document_type==="sales_invoice"?"sales_invoices":doc.data.document_type==="purchase_invoice"?"purchase_invoices":null;
   const metaSelect=metaTable==="sales_invoices"?"warehouse_id,sales_order_id":metaTable==="purchase_invoices"?"warehouse_id,purchase_order_id":"warehouse_id";
   const [partyRes,products,variants,unitRows,settleRes,metaRes,cashRes]=await Promise.all([
    doc.data.party_id?client.from("parties").select("name_ar,name_en,party_code,phone,tax_number").eq("id",doc.data.party_id).maybeSingle():Promise.resolve({data:null,error:null} as any),
    productIds.length?fetchRowsInChunks<any>((chunk)=>(client as any).from("products").select("id,sku,name_ar,name_en").in("id",chunk),productIds):Promise.resolve({data:[],error:null}),
    variantIds.length?fetchRowsInChunks<any>((chunk)=>(client as any).from("product_variants").select("id,size_code,color_code").in("id",chunk),variantIds as string[]):Promise.resolve({data:[],error:null}),
    unitCodes.length?fetchRowsInChunks<any>((chunk)=>(client as any).from("units_of_measure").select("code,name_ar,name_en").in("code",chunk),unitCodes as string[]):Promise.resolve({data:[],error:null} as any),
    (client as any).rpc("invoice_settlement_for_branch",{p_branch_id:scope.branchId,p_invoice_ids:[row.id]}),
    metaTable?client.from(metaTable).select(metaSelect).eq("document_id",row.id).maybeSingle():Promise.resolve({data:null,error:null} as any),
    cashIds.length?fetchRowsInChunks<any>((chunk)=>(client as any).from("cash_documents").select("id,document_number,document_date,status").in("id",chunk),cashIds):Promise.resolve({data:[],error:null})
   ]);
   if(products.error)throw products.error;if(variants.error)throw variants.error;
   const productMap=new Map((products.data||[]).map(x=>[x.id,x])),variantMap=new Map((variants.data||[]).map(x=>[x.id,x]));
   const unitNames:Record<string,string>={};for(const unit of (((unitRows as any).data)||[]) as any[])unitNames[unit.code]=ar?unit.name_ar:(unit.name_en||unit.name_ar);
   const party=((partyRes as any).error?null:((partyRes as any).data??null)) as any;
   const settlement=settleRes.error?null:((settleRes.data as any)?.[0]??null);
   const meta=((metaRes as any)?.data||null) as any;
   const metaWhId=meta?.warehouse_id||null;
   const orderId=meta?(doc.data.document_type==="sales_invoice"?meta.sales_order_id:meta.purchase_order_id):null;
   const warehouseIds=[...new Set([...((((movementRows as any).data)||[]) as any[]).map(x=>x.warehouse_id),metaWhId].filter(Boolean))];
   const [orderRes,warehouseRows]=await Promise.all([
    orderId?client.from("documents").select("document_number,document_date,status").eq("id",orderId).maybeSingle():Promise.resolve({data:null,error:null} as any),
    warehouseIds.length?fetchRowsInChunks<any>((chunk)=>(client as any).from("warehouses").select("id,code,name_ar,name_en").in("id",chunk),warehouseIds as string[]):Promise.resolve({data:[],error:null} as any)
   ]);
   const relatedDocs:any[]=[];
   if(metaTable&&doc.data.status==="posted"){
    try{
     const cashById=new Map(((((cashRes as any)?.data)||[]) as any[]).map((x:any)=>[x.id,x]));
     for(const a of allocationRows){const v:any=cashById.get(a.cash_document_id);if(v&&v.status==="posted")relatedDocs.push({kind:"voucher",number:v.document_number||"—",date:v.document_date||"",status:v.status||"",amount:Number(a.allocated_amount||0),currency:doc.data.currency_code||""});}
     for(const r of ((((retRes as any)?.data)||[]) as any[]))relatedDocs.push({kind:"return",number:r.return_number||"—",date:r.return_date||"",status:r.status||"",amount:Number(r.total_amount||0),currency:r.currency_code||""});
     const order=(orderRes as any)?.data;
     if(order)relatedDocs.push({kind:"order",number:order.document_number||"—",date:order.document_date||"",status:order.status||"",amount:null,currency:""});
    }catch{/* related documents are supplementary */}
   }
   const warehousesList=(((((warehouseRows as any)?.data)||[]) as any[])).map((w:any)=>({id:w.id,label:`${ar?w.name_ar:(w.name_en||w.name_ar)}`}));
   const metaWarehouse=metaWhId?warehousesList.find((w:any)=>w.id===metaWhId)??null:null;
   setDocumentDetail({...doc.data,party,settlement,relatedDocs,warehouses:metaWarehouse?[metaWarehouse,...warehousesList.filter(w=>w.id!==metaWarehouse.id)]:warehousesList,unitNames,lines:lineRows.map(line=>({...line,received_quantity:doc.data.document_type==="purchase_invoice"?(line.received_quantity??line.quantity):line.received_quantity,accepted_quantity:doc.data.document_type==="purchase_invoice"?(line.accepted_quantity??line.quantity):line.accepted_quantity,rejected_quantity:line.rejected_quantity,product:productMap.get(line.product_id),variant:variantMap.get(line.variant_id||"")}))});
  }catch(e){setDetailError(getDatabaseError(e,language));}
  finally{setDetailLoading(false);}
 }
 useErpRealtimeRefresh(() => { invalidateQueryCache("erp-dashboard:"); if(!isActive){dashboardDirtyRef.current=true;return;} const now=Date.now(); const wait=Math.max(0,8000-(now-realtimeReloadRef.current)); if(wait===0){realtimeReloadRef.current=now;void load(true,true);return;} if(realtimeTimerRef.current)return; realtimeTimerRef.current=setTimeout(()=>{realtimeTimerRef.current=null;realtimeReloadRef.current=Date.now();if(isActive)void load(true,true);},wait); }, ["documents","stock_movements","journals","cash_documents","cash_transfers","sales_deliveries","purchase_receipts","sales_returns","purchase_returns","stock_counts","stock_transfers","production_orders","subcontract_jobs","cash_boxes","bank_accounts","treasury_opening_balances","warehouses","cost_centers"], isActive);
 useEffect(()=>()=>{if(realtimeTimerRef.current)clearTimeout(realtimeTimerRef.current);},[]);
 useEffect(()=>{
  if(!isActive)return;
  const timer=window.setTimeout(()=>{void getErpScope().then(scope=>prefetchInvoiceRegister(scope,"sales_invoice").then(()=>prefetchInvoiceRegister(scope,"purchase_invoice"))).catch(()=>undefined);},1500);
  return ()=>window.clearTimeout(timer);
 },[isActive]);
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
 useEffect(()=>{
  if(!isActive)return;
  const key=JSON.stringify([language,dateRange.from,dateRange.to,view,chartSelectionKey]);
  if(lastLoadKeyRef.current===key&&!dashboardDirtyRef.current)return;
  lastLoadKeyRef.current=key;dashboardDirtyRef.current=false;void load();
 },[language,dateRange.from,dateRange.to,view,isActive,chartSelectionKey]);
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
    notes:originalNote(documentDetail?.notes)||undefined};
  };
  const monthly=useMemo<Monthly[]>(()=>{
  const months:Monthly[]=[];const now=new Date();
  const endDate=dateRange.to?new Date(dateRange.to+"T00:00:00"):now;
  const firstTrendDate=trendRows.map(row=>row.month_key).filter((v):v is string=>!!v).sort()[0];
  let startDate=dateRange.from?new Date(dateRange.from+"T00:00:00"):firstTrendDate?new Date(firstTrendDate+"-01T00:00:00"):new Date(now.getFullYear(),now.getMonth(),1);
  const monthSpan=(endDate.getFullYear()-startDate.getFullYear())*12+endDate.getMonth()-startDate.getMonth();
  if(monthSpan>11)startDate=new Date(endDate.getFullYear(),endDate.getMonth()-11,1);
  for(let d=new Date(startDate.getFullYear(),startDate.getMonth(),1);d<=endDate;d.setMonth(d.getMonth()+1)){
   const key=d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0");
   const row=trendRows.find(r=>r.row_kind==="month"&&r.month_key===key);
   const count=Number(row?.document_count||0),sales=Number(row?.sales_count||0),purchases=Number(row?.purchase_count||0);
   months.push({key,label:d.toLocaleDateString(ar?"en-US":"en-GB",{month:"short",year:"2-digit"}),count,sales,purchases});
  }
  return months;
 },[trendRows,ar,dateRange]);
 const typeCounts=useMemo(()=>trendRows.filter(row=>row.row_kind==="type").map(row=>[String(row.document_type||""),Number(row.document_count||0)] as [string,number]),[trendRows]);

 const baseFinance=financeTotals.find(row=>row.currency===baseCurrency);const cards=[{key:"products",value:stats.products,icon:Package,dest:"products" as TranslationKey},{key:"warehouses",value:stats.warehouses,icon:Boxes,dest:"warehouses" as TranslationKey},{key:"parties",value:stats.parties,icon:Users,dest:"parties" as TranslationKey},{key:"documents",value:stats.documents,icon:Activity,dest:"reports" as TranslationKey},{key:"salesInvoices",value:baseFinance?.sales??0,icon:ShoppingCart,dest:"sales" as TranslationKey},{key:"purchaseInvoices",value:baseFinance?.purchases??0,icon:ShoppingBag,dest:"purchases" as TranslationKey},
  {key:"kAvgSale",value:financialMetrics.averageSale,icon:ShoppingCart,dest:"sales" as TranslationKey},
  {key:"kSalesCount",value:periodCounts.sales,icon:ClipboardList,dest:"sales" as TranslationKey},
  {key:"kPurCount",value:periodCounts.purchases,icon:ShoppingBag,dest:"purchases" as TranslationKey},
  {key:"kAvgPur",value:financialMetrics.averagePurchase,icon:ShoppingBag,dest:"purchases" as TranslationKey},
  {key:"kMargin",value:financialMetrics.netMargin,icon:BarChart3,dest:"reports" as TranslationKey},
  {key:"kNetCash",value:financialMetrics.netCash,icon:Banknote,dest:"reports" as TranslationKey},
  {key:"kWorking",value:financialMetrics.working,icon:Users,dest:"reports" as TranslationKey},
  {key:"kProduced",value:productionReceiptsCount??0,icon:Factory,dest:"reports" as TranslationKey},
  {key:"kStockMovements",value:stockMovementsCount??0,icon:Activity,dest:"reports" as TranslationKey},
  {key:"kCustomers",value:partyKindCounts?.customers??0,icon:Users,dest:"parties" as TranslationKey},
  {key:"kSuppliers",value:partyKindCounts?.suppliers??0,icon:Users,dest:"parties" as TranslationKey},
  {key:"kGrossMargin",value:financialMetrics.grossMargin,icon:BarChart3,dest:"reports" as TranslationKey},
  {key:"kCashBoxes",value:cashBoxesCount??0,icon:Banknote,dest:"reports" as TranslationKey},
  {key:"kMoves",value:periodCounts.moves,icon:Activity,dest:"reports" as TranslationKey},
  {key:"kStockUnits",value:stockUnitsTotal??0,icon:Boxes,dest:"reports" as TranslationKey}];
 const moneyCardKeys=["salesInvoices","purchaseInvoices","kAvgSale","kAvgPur","kNetCash","kWorking"];
 const visibleCards=cards.filter(card=>widgetKeys?widgetKeys.includes(card.key):true).sort((a,b)=>(widgetKeys||[]).indexOf(a.key)-(widgetKeys||[]).indexOf(b.key));
 const visibleCharts=chartKeys||["trend","comparison","typeDistribution"];
 const treasury=treasurySnapshot??{currency:baseCurrency,cash:0,bank:0,wallets:0};
 const due=dueSnapshot??{currency:baseCurrency,overdue:0,dueSoon:0,overdueCount:0,dueSoonCount:0,overdueSales:0,overdueSalesCount:0,overduePurchases:0,overduePurchasesCount:0};
 const profit=profitCashSnapshot??{currency:baseCurrency,revenue:0,costs:0,expenses:0,net:0,cashIn:0,cashOut:0};
 const inventory=inventorySnapshot??{currency:baseCurrency,value:0,items:0};
 const returns=returnsSnapshot??{sales:0,purchases:0};
 const arAp=arApSnapshot??{currency:baseCurrency,receivables:0,payables:0};
 const cardReady=(key:string)=>
  ["salesInvoices","purchaseInvoices","kAvgSale","kAvgPur","kSalesCount","kPurCount","kNetCash","kMargin","kGrossMargin","kWorking","kMoves"].includes(key)?financeReady
  :key==="kProduced"?productionReceiptsCount!==null
  :key==="kStockMovements"?stockMovementsCount!==null
  :key==="kCustomers"||key==="kSuppliers"?partyKindCounts!==null
  :key==="kCashBoxes"?cashBoxesCount!==null
  :key==="kStockUnits"?stockUnitsTotal!==null
  :statsReady;
 const cardSettled=(key:string)=>
  ["kProduced","kStockMovements","kCustomers","kSuppliers","kStockUnits"].includes(key)?heavySettled
  :["salesInvoices","purchaseInvoices","kAvgSale","kAvgPur","kSalesCount","kPurCount","kNetCash","kMargin","kGrossMargin","kWorking","kMoves"].includes(key)?financeReady
  :statsReady;
 const finHas=(key:string)=>!financialKeys||financialKeys.includes(key);
 const finOrder=(key:string)=>{const i=(financialKeys||[]).indexOf(key);return i<0?999:i;};
  const FinCard=({k,icon:Icon,label,sub,value,order,ready=true,settled=true}:{k:string;icon:any;label:string;sub?:string;value:ReactNode;order?:number;ready?:boolean;settled?:boolean})=>(
    <article className="metric-card metric-card-clickable" role="button" tabIndex={0} aria-busy={!ready} style={order!==undefined?{order}:undefined} onClick={()=>void openDrilldown(k)} onKeyDown={e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();void openDrilldown(k);}}}>
      <div className="metric-top"><span>{label}</span><div className="metric-icon"><Icon size={17}/></div></div>
      <strong>{ready?value:settled?<span className="metric-missing" aria-hidden="true">—</span>:<span className="metric-pending" aria-hidden="true"/>}</strong>
      {sub&&<small>{sub}</small>}
    </article>);
 const drilldownCell=(value:unknown,col:DrillColumn,data:Drilldown)=>{
  if(value===null||value===undefined||value==="")return "—";
  if(col.format==="date")return formatDate(String(value));
  if(col.format==="currency")return <>{Number(value).toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})}{data.currency&&<span className="currency-suffix"> {currencyLabel(data.currency,ar)}</span>}</>;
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
  const csv=toCsv(rows);
  const url=URL.createObjectURL(new Blob([csv],{type:"text/csv;charset=utf-8"}));
  const link=document.createElement("a");link.href=url;link.download="ms-factory-dashboard-"+(dateRange.from||"all")+"-"+(dateRange.to||"today")+".csv";
  document.body.appendChild(link);link.click();link.remove();window.setTimeout(()=>URL.revokeObjectURL(url),1000);
 };

 const chartColors=["#3b82f6","#10b981","#f59e0b","#a78bfa","#f472b6","#06b6d4","#f97316","#94a3b8"];
 const chartNumber=(value:number)=>value.toLocaleString("en-US",{maximumFractionDigits:2});
 const compactNumber=(value:number)=>new Intl.NumberFormat("en-US",{notation:"compact",maximumFractionDigits:1}).format(value);
 const renderChart=(key:string)=>{
  const ranking=(title:string,rows:RankRow[],showCurrency=true)=>{
   const max=Math.max(1,...rows.map(row=>row.value));
   return <article className="panel analytics-panel"><div className="panel-heading"><div><h2>{title}</h2><p>{t.period}{showCurrency?" · "+currencyLabel(baseCurrency,ar):""}</p></div><BarChart3 size={20}/></div>{rows.length===0?<div className="empty-state">{t.noChart}</div>:<div className="ranking-chart">{rows.map((row,i)=><div className="ranking-row" key={row.label}><div className="ranking-label"><span>{row.label}</span><strong>{chartNumber(row.value)}</strong></div><div className="ranking-track"><span style={{width:`${Math.max(0,row.value/max*100)}%`,background:chartColors[i%chartColors.length]}}/></div></div>)}</div>}</article>;
  };
  const compositionChart=(key:string,rows:RankRow[],icon:ReactNode)=>{
   const total=rows.reduce((sum,row)=>sum+Math.max(0,row.value),0);
   const circumference=2*Math.PI*48;
   let offset=0;
   const title=key==="expenses"?t.expensesChart:t.purchasesTypeChart;
   const subtitle=key==="expenses"?(ar?"توزيع المصروفات حسب الحساب":"Expenses by account"):(ar?"توزيع المشتريات حسب نوع المخزن":"Purchases by warehouse type");
   return <article className="panel analytics-panel"><div className="panel-heading"><div><h2>{title}</h2><p>{subtitle} · {currencyLabel(baseCurrency,ar)}</p></div>{icon}</div>{!total?<div className="empty-state">{t.noChart}</div>:<div className="donut-chart-layout"><div className="donut-chart-wrap"><svg viewBox="0 0 140 140" className="donut-chart" role="img" aria-label={title}><circle cx="70" cy="70" r="48" fill="none" stroke="var(--chart-track)" strokeWidth="18"/>{rows.map((row,i)=>{const length=Math.max(0,row.value)/total*circumference;const current=offset;offset+=length;return <circle key={row.label} cx="70" cy="70" r="48" fill="none" stroke={chartColors[i%chartColors.length]} strokeWidth="18" strokeDasharray={`${length} ${circumference-length}`} strokeDashoffset={-current} transform="rotate(-90 70 70)"><title>{row.label}: {chartNumber(row.value)}</title></circle>;})}<text x="70" y="66" textAnchor="middle" className="donut-total">{compactNumber(total)}</text><text x="70" y="83" textAnchor="middle" className="donut-caption">{currencyLabel(baseCurrency,ar)}</text></svg></div><div className="donut-legend">{rows.map((row,i)=><div key={row.label}><span><i style={{background:chartColors[i%chartColors.length]}}/>{row.label}</span><strong>{chartNumber(row.value)}</strong></div>)}</div></div>}</article>;
  };
  const orderedColumns=(key:string,rows:RankRow[],icon:ReactNode)=>{
   const title=key==="aging"?t.agingChart:t.alertsChart;
   const max=Math.max(1,...rows.map(row=>Math.max(0,row.value)));
   return <article className="panel analytics-panel"><div className="panel-heading"><div><h2>{title}</h2><p>{key==="aging"?(ar?"توزيع الأرصدة على شرائح التأخير":"Receivables by aging bucket"):(ar?"تنبيهات تحتاج متابعة":"Items needing attention")}</p></div>{icon}</div>{!rows.length?<div className="empty-state">{t.noChart}</div>:key==="alerts"?<div className="analytics-kpi-grid">{rows.map(row=><article key={row.label}><span>{row.label}</span><strong>{chartNumber(row.value)}</strong></article>)}</div>:<div className="bucket-chart">{rows.map((row,i)=>{const height=Math.max(3,Math.max(0,row.value)/max*104);return <div className="bucket-column" key={row.label}><strong>{chartNumber(row.value)}</strong><div className="bucket-track"><span style={{height,background:chartColors[i%chartColors.length]}}/></div><small>{row.label}</small></div>;})}</div>}</article>;
  };
  const outputChart=(title:string,data:OutputSnapshot|null,icon:ReactNode)=>{
   const max=Math.max(1,data?.planned||0,data?.accepted||0);
   return <article className="panel analytics-panel"><div className="panel-heading"><div><h2>{title}</h2><p>{t.period}</p></div>{icon}</div>{!data?<div className="empty-state">{t.noChart}</div>:<div className="output-chart">{[{label:t.planned,value:data.planned,color:"#64748b"},{label:t.accepted,value:data.accepted,color:"#10b981"}].map(row=><div className="output-chart-row" key={row.label}><div><span>{row.label}</span><strong>{chartNumber(row.value)}</strong></div><div className="output-chart-track"><span style={{width:`${row.value/max*100}%`,background:row.color}}/></div></div>)}</div>}</article>;
  };
  if(key==="expenses")return compositionChart("expenses",expensesByAccount,<Package size={20}/>);
   if(key==="aging")return orderedColumns("aging",agingRows,<BarChart3 size={20}/>);
   if(key==="purchasesByWarehouseType")return compositionChart("purchasesByWarehouseType",purchasesByWarehouseType,<ShoppingBag size={20}/>);
   if(key==="alerts")return orderedColumns("alerts",[{label:t.overdueDocsLabel,value:(dueSnapshot?.overdueSalesCount||0)+(dueSnapshot?.overduePurchasesCount||0)},{label:t.dueSoonDocsLabel,value:dueSnapshot?.dueSoonCount||0},{label:t.lowStock,value:lowStockCount||0},{label:t.openOrders,value:openOrdersCount||0}],<ClipboardList size={20}/>);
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
   const months=monthly.slice(-6);
   const max=Math.max(1,...months.map(m=>m.count));
   const step=months.length>1?284/(months.length-1):0;
   const points=months.map((m,i)=>({x:months.length>1?28+i*step:180,y:126-(m.count/max)*98,...m}));
   return <article className="panel analytics-panel"><div className="panel-heading"><div><h2>{t.trend}</h2><p>{t.period}</p></div><Activity size={20}/></div>{trendRows.length===0?<div className="empty-state">{t.noChart}</div>:<div className="svg-chart-wrap"><svg className="svg-chart line-chart" viewBox="0 0 360 166" role="img" aria-label={t.trend}><line x1="20" y1="28" x2="342" y2="28" className="chart-gridline"/><line x1="20" y1="77" x2="342" y2="77" className="chart-gridline"/><line x1="20" y1="126" x2="342" y2="126" className="chart-gridline"/>{points.length>1&&<polyline points={points.map(p=>`${p.x},${p.y}`).join(" ")} className="chart-line"/>}{points.map((p,i)=><g key={i}><circle cx={p.x} cy={p.y} r="4" className="chart-point"><title>{p.label}: {p.count}</title></circle><text x={p.x} y="151" textAnchor="middle" className="chart-axis-label">{p.label}</text><text x={p.x} y={Math.max(15,p.y-10)} textAnchor="middle" className="chart-value-label">{p.count}</text></g>)}</svg></div>}<div className="analytics-footnote">{t.volume}: <strong>{months.reduce((sum,m)=>sum+m.count,0).toLocaleString("en-US")}</strong></div></article>;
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
  <div className="page-heading"><div><div className="eyebrow">MS Factory ERP</div><h1>{t.title}</h1><p>{t.subtitle}</p></div><div className="dashboard-actions"><div className="dashboard-tabs" role="group" aria-label={ar?"عرض لوحة التحكم":"Dashboard view"}><button aria-pressed={view==="overview"} className={view==="overview"?"selected":""} onClick={()=>setView("overview")}>{t.title}</button><button aria-pressed={view==="analytics"} className={view==="analytics"?"selected":""} onClick={()=>setView("analytics")}><BarChart3 size={15}/>{t.analytics}</button></div></div></div>
  {shortcutKeys&&shortcutKeys.length>0&&<div className="dashboard-shortcuts"><strong>{ar?"اختصارات سريعة":"Quick actions"}</strong><div className="dashboard-shortcuts-row">{shortcutKeys.map(key=>{const s=DASHBOARD_SHORTCUTS.find(x=>x.key===key);if(!s)return null;const Icon=SHORTCUT_ICONS[key]||ClipboardList;return <button key={key} type="button" className="catalog-button dashboard-shortcut" onClick={()=>onNavigate?.(s.page as TranslationKey,s.voucherSide,s.action||s.key)} title={ar?s.labelAr:s.labelEn}><span className="dashboard-shortcut-icon"><Icon size={16}/></span>{ar?s.labelAr:s.labelEn}</button>;})}</div></div>}
  <DateRangeFilter language={language} onChange={(from,to)=>setDateRange({from,to})} onExport={exportDashboardExcel}/>
  {error&&<div className="auth-message error" role="alert">{error}</div>}
  {selectedDocument&&<div className="modal-backdrop document-detail-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget&&!detailLoading)setSelectedDocument(null);}}><div className="catalog-modal wide document-detail-modal" role="dialog" aria-modal="true"><div className="document-detail-heading"><div><span className="eyebrow">{ar?"تفاصيل المستند":"Document details"}</span><h2>{shortDocumentNumber(selectedDocument.document_number)}</h2><p>{formatDate(selectedDocument.document_date)}</p></div><button className="catalog-button icon-only-action" onClick={()=>setSelectedDocument(null)} disabled={detailLoading} title={ar?"إغلاق":"Close"} aria-label={ar?"إغلاق":"Close"}><X size={17}/></button></div>{detailLoading?<div className="empty-state">{t.loading}</div>:detailError?<div className="auth-message error">{detailError}</div>:documentDetail&&<><div className="document-detail-meta"><div><small>{t.type}</small><strong>{documentName(documentDetail.document_type)}</strong></div><div><small>{t.date}</small><strong>{formatDate(documentDetail.document_date)}</strong></div><div><small>{ar?"الطرف":"Party"}</small><strong>{documentDetail.party?((ar?documentDetail.party.name_ar:(documentDetail.party.name_en||documentDetail.party.name_ar))+(documentDetail.party.party_code?` · ${shortDocumentNumber(documentDetail.party.party_code)}`:"")):"—"}</strong></div><div><small>{t.status}</small><strong>{statusName(documentDetail.status)}</strong></div><div><small>{ar?"تاريخ الاستحقاق":"Due date"}</small><strong>{documentDetail.due_date?formatDate(documentDetail.due_date):"—"}</strong></div><div><small>{ar?"العملة":"Currency"}</small><strong>{currencyLabel(documentDetail.currency_code,ar)}</strong></div><div><small>{ar?"سعر الصرف":"Exchange rate"}</small><strong>{Number(documentDetail.exchange_rate||1).toLocaleString("en-US")}</strong></div><div><small>{ar?"المخزن":"Warehouse"}</small><strong>{documentDetail.warehouses?.length?documentDetail.warehouses.map((w:any)=>w.label).join("، "):"—"}</strong></div>{documentDetail.settlement&&<><div><small>{ar?"المدفوع":"Paid"}</small><strong><span className={documentDetail.settlement.paid_amount<0?"negative-value":""}>{Number(documentDetail.settlement.paid_amount||0).toLocaleString("en-US")}</span>{"\u00A0"}<span className="currency-suffix">{currencyLabel(documentDetail.currency_code,ar)}</span></strong></div><div><small>{ar?"المتبقي":"Outstanding"}</small><strong><span className={documentDetail.settlement.outstanding_amount<0?"negative-value":""}>{Number(documentDetail.settlement.outstanding_amount||0).toLocaleString("en-US")}</span>{"\u00A0"}<span className="currency-suffix">{currencyLabel(documentDetail.currency_code,ar)}</span></strong></div><div><small>{ar?"المرتجع":"Returned"}</small><strong>{Number(documentDetail.settlement.returned_amount||0).toLocaleString("en-US")}</strong></div><div><small>{ar?"حالة السداد":"Payment status"}</small><strong>{(documentDetail.settlement.payment_status==="settled"||documentDetail.settlement.payment_status==="paid")?(ar?"مسددة":"Paid"):(documentDetail.settlement.payment_status==="partial"||documentDetail.settlement.payment_status==="partially_paid")?(ar?"مسددة جزئياً":"Partially paid"):(ar?"غير مسددة":"Unpaid")}</strong></div></>}{Number(documentDetail.header_discount_rate||0)>0&&<div><small>{ar?"خصم الفاتورة (%)":"Invoice discount (%)"}</small><strong>{Number(documentDetail.header_discount_rate).toLocaleString("en-US")}%</strong></div>}</div>{originalNote(documentDetail.notes)&&<p>{originalNote(documentDetail.notes)}</p>}<div className="table-wrap document-detail-lines"><table><thead><tr><th>{ar?"الصنف":"Item"}</th><th>{ar?"المقاس/اللون":"Variant"}</th><th>{ar?"الكمية":"Qty"}</th><th>{ar?"الوحدة":"Unit"}</th>{documentDetail.document_type==="purchase_invoice"&&<><th>{ar?"وارد":"Received"}</th><th>{ar?"مقبول":"Accepted"}</th><th>{ar?"مرفوض":"Rejected"}</th></>}<th>{ar?"سعر الوحدة":"Unit price"}</th><th>{ar?"الخصم":"Discount"}</th><th>{ar?"الإجمالي":"Total"}</th></tr></thead><tbody>{documentDetail.lines.map((line:any)=><tr key={line.id}><td data-label={ar?"الصنف":"Item"}>{ar?line.product?.name_ar:(line.product?.name_en||line.product?.name_ar)||line.product?.sku||line.legacy_source_item_name||"—"}</td><td data-label={ar?"المقاس/اللون":"Variant"}>{[line.variant?.size_code,line.variant?.color_code].filter(Boolean).join(" / ")||"—"}</td><td data-label={ar?"الكمية":"Qty"} className={((Number(line.quantity))<0?"negative-value":"")}>{Number(line.quantity).toLocaleString("en-US")}</td><td data-label={ar?"الوحدة":"Unit"}>{line.unit_code?(documentDetail.unitNames?.[line.unit_code]||line.unit_code):"—"}</td>{documentDetail.document_type==="purchase_invoice"&&<><td data-label={ar?"وارد":"Received"}>{line.received_quantity!=null?Number(line.received_quantity).toLocaleString("en-US"):"—"}</td><td data-label={ar?"مقبول":"Accepted"}>{line.accepted_quantity!=null?Number(line.accepted_quantity).toLocaleString("en-US"):"—"}</td><td data-label={ar?"مرفوض":"Rejected"}>{line.rejected_quantity!=null?Number(line.rejected_quantity).toLocaleString("en-US"):"—"}</td></>}<td data-label={ar?"سعر الوحدة":"Unit price"} className={((Number(line.unit_price))<0?"negative-value":"")}>{Number(line.unit_price).toLocaleString("en-US")}</td><td data-label={ar?"الخصم":"Discount"} className={((Number(line.discount_amount))<0?"negative-value":"")}>{Number(line.discount_amount).toLocaleString("en-US")}</td><td data-label={ar?"الإجمالي":"Total"} className={((Number(line.line_total))<0?"negative-value":"")}>{Number(line.line_total).toLocaleString("en-US")}</td></tr>)}</tbody><tfoot><tr><th>{ar?"الإجمالي":"Total"}: {documentDetail.lines.length}</th><th/><th className={documentDetail.lines.reduce((sum:number,line:any)=>sum+Number(line.quantity),0)<0?"negative-value":""}>{documentDetail.lines.reduce((sum:number,line:any)=>sum+Number(line.quantity),0).toLocaleString("en-US")}</th><th/>{documentDetail.document_type==="purchase_invoice"&&<><th>{documentDetail.lines.reduce((sum:number,line:any)=>sum+Number(line.received_quantity||0),0).toLocaleString("en-US")}</th><th>{documentDetail.lines.reduce((sum:number,line:any)=>sum+Number(line.accepted_quantity||0),0).toLocaleString("en-US")}</th><th>{documentDetail.lines.reduce((sum:number,line:any)=>sum+Number(line.rejected_quantity||0),0).toLocaleString("en-US")}</th></>}<th/><th className={documentDetail.lines.reduce((sum:number,line:any)=>sum+Number(line.discount_amount||0),0)<0?"negative-value":""}>{documentDetail.lines.reduce((sum:number,line:any)=>sum+Number(line.discount_amount||0),0).toLocaleString("en-US")}</th><th className={documentDetail.lines.reduce((sum:number,line:any)=>sum+Number(line.line_total),0)<0?"negative-value":""}>{documentDetail.lines.reduce((sum:number,line:any)=>sum+Number(line.line_total),0).toLocaleString("en-US")}</th></tr></tfoot></table></div>{Number(documentDetail.header_discount_amount||0)>0&&<div className="document-detail-total"><span>{ar?"خصم الفاتورة":"Invoice Discount"}</span><strong>-{Number(documentDetail.header_discount_amount||0).toLocaleString("en-US")}{"\u00A0"}<span className="currency-suffix">{currencyLabel(documentDetail.currency_code,ar)}</span></strong></div>}<div className="document-detail-total"><span>{ar?"إجمالي المستند":"Document total"}</span><strong className={((Math.max(0,documentDetail.lines.reduce((sum:number,line:any)=>sum+Number(line.line_total),0)-Number(documentDetail.header_discount_amount||0)))<0?"negative-value":"")}>{Math.max(0,documentDetail.lines.reduce((sum:number,line:any)=>sum+Number(line.line_total),0)-Number(documentDetail.header_discount_amount||0)).toLocaleString("en-US")}{"\u00A0"}<span className="currency-suffix">{currencyLabel(documentDetail.currency_code,ar)}</span></strong></div>{(documentDetail.document_type==="sales_invoice"||documentDetail.document_type==="purchase_invoice")&&documentDetail.status==="posted"&&<div className="document-detail-related"><h3>{ar?"المستندات المرتبطة":"Related Documents"}</h3><div className="table-wrap"><table><thead><tr><th>{ar?"النوع":"Type"}</th><th>{ar?"الرقم":"Number"}</th><th>{ar?"التاريخ":"Date"}</th><th>{ar?"الحالة":"Status"}</th><th>{ar?"المبلغ":"Amount"}</th></tr></thead><tbody>{(documentDetail.relatedDocs||[]).map((d:any,i:number)=><tr key={d.kind+d.number+i}><td>{d.kind==="voucher"?(ar?"سند قبض/صرف":"Cash voucher"):d.kind==="return"?(ar?"فاتورة مرتجع":"Return invoice"):(ar?"أمر مرتبط":"Linked order")}</td><td>{shortDocumentNumber(d.number)}</td><td>{d.date?formatDate(d.date):"—"}</td><td>{docStatusLabel(d.status,ar)}</td><td>{d.amount===null?"—":`${Number(d.amount).toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})}\u00A0${currencyLabel(d.currency||documentDetail.currency_code,ar)}`}</td></tr>)}</tbody></table>{!(documentDetail.relatedDocs||[]).length&&<div className="empty-state">{ar?"لا توجد مستندات مرتبطة بهذا المستند.":"No related documents for this document."}</div>}</div></div>}<div className="document-detail-actions">{(documentDetail.document_type==="sales_invoice"||documentDetail.document_type==="purchase_invoice")&&<button type="button" className="catalog-button primary" onClick={()=>{const isDraftInvoice=documentDetail.status==="draft";const canWriteThis=documentDetail.document_type==="sales_invoice"?canWriteSales:canWritePurchases;if(isDraftInvoice&&canWriteThis){setSelectedDocument(null);setQuickEditOpen(true);return;}setDocumentIntent({id:documentDetail.id,type:documentDetail.document_type});setSelectedDocument(null);onNavigate?.((documentDetail.document_type.startsWith("sales")?"sales":"purchases") as TranslationKey);}} title={ar?"تعديل المستند":"Edit document"}><Pencil size={15}/>{ar?"تعديل":"Edit"}</button>}{(documentDetail.document_type.startsWith("sales")||documentDetail.document_type.startsWith("purchase"))&&<button type="button" className="catalog-button" onClick={()=>{setSelectedDocument(null);onNavigate?.((documentDetail.document_type.startsWith("sales")?"sales":"purchases") as TranslationKey);}} title={ar?"فتح في السجل":"Open in register"}><ExternalLink size={15}/>{ar?"فتح في السجل":"Open in register"}</button>}{(documentDetail.document_type==="sales_invoice"||documentDetail.document_type==="purchase_invoice")&&<><button type="button" className="catalog-button primary" onClick={()=>{void printInvoiceDocument(buildDetailDocument()).then(opened=>{if(!opened)window.print();});}} title={ar?"طباعة":"Print"}><Printer size={15}/>{ar?"طباعة":"Print"}</button><ShareDocumentMenu language={language} onShare={(format: ShareDocumentFormat)=>void shareInvoiceDocument(buildDetailDocument(), format)} /></>}</div></>}</div></div>}
  {quickEditOpen&&documentDetail&&(documentDetail.document_type==="sales_invoice"||documentDetail.document_type==="purchase_invoice")&&<DocumentQuickEditModal detail={documentDetail} canWrite={documentDetail.document_type==="sales_invoice"?canWriteSales:canWritePurchases} language={language} onClose={()=>setQuickEditOpen(false)} onSaved={()=>{setQuickEditOpen(false);invalidateQueryCache("erp-dashboard:");void load(true,true);}}/>}
  {drilldown&&<div className="modal-backdrop document-detail-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget&&!drilldown.loading)setDrilldown(null);}}><div className="catalog-modal wide document-detail-modal" role="dialog" aria-modal="true" aria-label={drilldown.title||(ar?"تفاصيل المؤشر":"Metric details")}><div className="document-detail-heading"><div><span className="eyebrow">{ar?"تفاصيل المؤشر":"Metric details"}</span><h2>{drilldown.title||(ar?"جارٍ التحميل...":"Loading...")}</h2>{drilldown.data&&<p>{drilldown.data.rows.length.toLocaleString("en-US")} {ar?"سجل":"records"}</p>}{drilldown.data?.note&&<p>{drilldown.data.note}</p>}</div><button type="button" className="catalog-button icon-only-action" onClick={()=>setDrilldown(null)} disabled={drilldown.loading} title={ar?"إغلاق":"Close"} aria-label={ar?"إغلاق":"Close"}><X size={17}/></button></div>{drilldown.loading?<div className="empty-state">{t.loading}</div>:drilldown.error?<div className="auth-message error" role="alert">{drilldown.error}</div>:drilldown.data&&<><div className="table-wrap"><table><thead><tr>{drilldown.data.columns.map(col=><th key={col.key}>{col.label}</th>)}</tr></thead><tbody>{drilldown.data.rows.map((row,ri)=><tr key={ri}>{drilldown.data!.columns.map(col=>{const value=row[col.key];const numeric=col.format==="number"||col.format==="qty"||col.format==="currency";const negative=numeric&&Number(value)<0;return <td key={col.key} className={negative?"negative-value":""}>{drilldownCell(value,col,drilldown.data!)}</td>;})}</tr>)}</tbody>{drilldown.data.showTotals!==false&&<tfoot><tr>{drilldown.data.columns.map((col,ci)=>{const numeric=col.format==="number"||col.format==="qty"||col.format==="currency";if(ci===0)return <th key={col.key}>{ar?"الإجمالي":"Total"}: {drilldown.data!.rows.length}</th>;if(!numeric||col.sum===false)return <th key={col.key}/>;const total=Number(drilldown.data!.totals[col.key]||0);return <th key={col.key} className={total<0?"negative-value":""}>{total.toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:col.format==="currency"?1:0})}{col.format==="currency"&&drilldown.data!.currency&&<span className="currency-suffix"> {currencyLabel(drilldown.data!.currency,ar)}</span>}</th>;})}</tr></tfoot>}</table></div>{drilldown.data.rows.length===0&&<div className="empty-state">{ar?"لا توجد بيانات لهذا المؤشر.":"No data for this metric."}</div>}</>}</div></div>}
  {view==="overview"?<>
   <section className="dashboard-financial-summary dashboard-financial-unified">
   <div className="panel-heading"><div><h2>{ar?"المؤشرات المالية":"Financial Indicators"}</h2><p>{ar?"كل مؤشرات الأداء المالية والتشغيلية في مكان واحد — اضغط أي بطاقة لعرض تفاصيلها":"All financial and operational indicators in one place — click any card for details"}</p></div></div>
   {visibleCards.filter(c=>["salesInvoices","purchaseInvoices","kAvgSale","kAvgPur","kSalesCount","kPurCount"].includes(c.key)).length>0&&<div className="dashboard-financial-group"><h3 className="dashboard-financial-group-label">{ar?"المبيعات والمشتريات":"Sales & Purchases"}</h3><div className="dashboard-financial-grid">{visibleCards.filter(c=>["salesInvoices","purchaseInvoices","kAvgSale","kAvgPur","kSalesCount","kPurCount"].includes(c.key)).map(({key,value,icon:Icon})=><FinCard key={key} k={key} icon={Icon} order={finOrder(key)} settled={cardSettled(key)} ready={cardReady(key)} label={t[key as keyof typeof t]} value={<><span className={value<0?"negative-value":""}>{moneyCardKeys.includes(key)?value.toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1}):value.toLocaleString("en-US")}</span>{moneyCardKeys.includes(key)&&<span className="currency-suffix"> {currencyLabel(baseFinance?.currency||baseCurrency,ar)}</span>}</>} sub={t.open}/>)}</div></div>}
   {(finHas("overdueSales")||finHas("overduePurchases")||finHas("lowStock")||finHas("openOrders"))&&<div className="dashboard-financial-group"><h3 className="dashboard-financial-group-label">{ar?"متابعة فورية":"Immediate Follow-up"}</h3><div className="dashboard-financial-grid">
    {finHas("overdueSales")&&<FinCard k="overdueSales" icon={AlertTriangle} order={finOrder("overdueSales")} settled={heavySettled} ready={!!dueSnapshot} label={ar?"متأخر - مبيعات":"Overdue sales"} sub={`${due.overdueSalesCount.toLocaleString("en-US")} ${ar?"مستند":"documents"}`} value={<><span className={due.overdueSales<0?"negative-value":""}>{due.overdueSales.toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})}</span>{"\u00A0"}<span className="currency-suffix">{currencyLabel(due.currency,ar)}</span></>}/>}
    {finHas("overduePurchases")&&<FinCard k="overduePurchases" icon={Clock} order={finOrder("overduePurchases")} settled={heavySettled} ready={!!dueSnapshot} label={ar?"متأخر - مشتريات":"Overdue purchases"} sub={`${due.overduePurchasesCount.toLocaleString("en-US")} ${ar?"مستند":"documents"}`} value={<><span className={due.overduePurchases<0?"negative-value":""}>{due.overduePurchases.toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})}</span>{"\u00A0"}<span className="currency-suffix">{currencyLabel(due.currency,ar)}</span></>}/>}
    {finHas("lowStock")&&<FinCard k="lowStock" icon={AlertTriangle} order={finOrder("lowStock")} settled={heavySettled} ready={lowStockCount!==null} label={t.lowStock} sub={ar?"صنف":"items"} value={(lowStockCount??0).toLocaleString("en-US")}/>}
    {finHas("openOrders")&&<FinCard k="openOrders" icon={Factory} order={finOrder("openOrders")} settled={heavySettled} ready={openOrdersCount!==null} label={t.openOrders} sub={ar?"أمر":"orders"} value={(openOrdersCount??0).toLocaleString("en-US")}/>}
   </div></div>}
   {(finHas("cash")||finHas("bank")||finHas("wallets"))&&<div className="dashboard-financial-group"><h3 className="dashboard-financial-group-label">{ar?"النقدية والبنوك والمحافظ":"Cash, Banks & Wallets"}</h3><div className="dashboard-financial-grid">
    {finHas("cash")&&<FinCard k="cash" icon={Banknote} order={finOrder("cash")} settled={financeReady} ready={!!treasurySnapshot} label={ar?"الخزائن":"Cash"} sub={ar?"الرصيد":"Balance"} value={<><span className={treasury.cash<0?"negative-value":""}>{treasury.cash.toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})}</span>{"\u00A0"}<span className="currency-suffix">{currencyLabel(treasury.currency,ar)}</span></>}/>}
    {finHas("bank")&&<FinCard k="bank" icon={Landmark} order={finOrder("bank")} settled={financeReady} ready={!!treasurySnapshot} label={ar?"البنوك":"Banks"} sub={ar?"الرصيد":"Balance"} value={<><span className={treasury.bank<0?"negative-value":""}>{treasury.bank.toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})}</span>{"\u00A0"}<span className="currency-suffix">{currencyLabel(treasury.currency,ar)}</span></>}/>}
    {finHas("wallets")&&<FinCard k="wallets" icon={Wallet} order={finOrder("wallets")} settled={financeReady} ready={!!treasurySnapshot} label={ar?"المحافظ الإلكترونية":"E-Wallets"} sub={ar?"الرصيد":"Balance"} value={<><span className={treasury.wallets<0?"negative-value":""}>{treasury.wallets.toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})}</span>{"\u00A0"}<span className="currency-suffix">{currencyLabel(treasury.currency,ar)}</span></>}/>}
   </div></div>}
   {(finHas("inventoryValue")||finHas("inventoryItems"))&&<div className="dashboard-financial-group"><h3 className="dashboard-financial-group-label">{ar?"المخزون":"Inventory"}</h3><div className="dashboard-financial-grid">
    {finHas("inventoryValue")&&<FinCard k="inventoryValue" icon={Boxes} order={finOrder("inventoryValue")} settled={heavySettled} ready={!!inventorySnapshot} label={ar?"قيمة المخزون":"Inventory Value"} sub={ar?"القيمة":"Value"} value={<><span className={inventory.value<0?"negative-value":""}>{inventory.value.toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})}</span>{"\u00A0"}<span className="currency-suffix">{currencyLabel(inventory.currency,ar)}</span></>}/>}
    {finHas("inventoryItems")&&<FinCard k="inventoryItems" icon={Package} order={finOrder("inventoryItems")} settled={heavySettled} ready={!!inventorySnapshot} label={ar?"أصناف لها رصيد":"Items with Stock"} sub={ar?"عدد الأصناف":"Items"} value={inventory.items.toLocaleString("en-US")}/>}
   </div></div>}
   {(finHas("revenue")||finHas("net")||finHas("cashIn")||finHas("cashOut")||finHas("expenses"))&&<div className="dashboard-financial-group"><h3 className="dashboard-financial-group-label">{ar?"التدفق والربحية":"Flow & Profitability"}</h3><div className="dashboard-financial-grid">
    {finHas("revenue")&&<FinCard k="revenue" icon={BarChart3} order={finOrder("revenue")} settled={heavySettled} ready={!!profitCashSnapshot} label={ar?"الإيرادات":"Revenue"} sub={ar?"القيمة":"Value"} value={<><span className={profit.revenue<0?"negative-value":""}>{profit.revenue.toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})}</span>{"\u00A0"}<span className="currency-suffix">{currencyLabel(profit.currency,ar)}</span></>}/>}
    {finHas("net")&&<FinCard k="net" icon={BarChart3} order={finOrder("net")} settled={heavySettled} ready={!!profitCashSnapshot} label={ar?"صافي الربح":"Net Profit"} sub={ar?"صافي":"Net"} value={<><span className={profit.net<0?"negative-value":""}>{profit.net.toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})}</span>{"\u00A0"}<span className="currency-suffix">{currencyLabel(profit.currency,ar)}</span></>}/>}
    {finHas("cashIn")&&<FinCard k="cashIn" icon={Banknote} order={finOrder("cashIn")} settled={heavySettled} ready={!!profitCashSnapshot} label={ar?"التدفقات الداخلة":"Cash Inflow"} sub={ar?"القيمة":"Value"} value={<><span className={profit.cashIn<0?"negative-value":""}>{profit.cashIn.toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})}</span>{"\u00A0"}<span className="currency-suffix">{currencyLabel(profit.currency,ar)}</span></>}/>}
    {finHas("cashOut")&&<FinCard k="cashOut" icon={Banknote} order={finOrder("cashOut")} settled={heavySettled} ready={!!profitCashSnapshot} label={ar?"التدفقات الخارجة":"Cash Outflow"} sub={ar?"القيمة":"Value"} value={<><span className={profit.cashOut<0?"negative-value":""}>{profit.cashOut.toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})}</span>{"\u00A0"}<span className="currency-suffix">{currencyLabel(profit.currency,ar)}</span></>}/>}
    {finHas("expenses")&&<FinCard k="expenses" icon={ClipboardList} order={finOrder("expenses")} settled={heavySettled} ready={!!profitCashSnapshot} label={t.expensesLabel} sub={ar?"القيمة":"Value"} value={<><span className={profit.expenses<0?"negative-value":""}>{profit.expenses.toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})}</span>{"\u00A0"}<span className="currency-suffix">{currencyLabel(profit.currency,ar)}</span></>}/>}
    {visibleCards.filter(c=>["kNetCash","kMargin","kGrossMargin"].includes(c.key)).map(({key,value,icon:Icon})=>{const isPct=key==="kMargin"||key==="kGrossMargin";const display=value.toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})+(isPct?"%":"");return <FinCard key={key} k={key} icon={Icon} order={finOrder(key)} settled={cardSettled(key)} ready={cardReady(key)} label={t[key as keyof typeof t]} sub={t.open} value={<><span className={value<0?"negative-value":""}>{display}</span>{key==="kNetCash"&&<span className="currency-suffix"> {currencyLabel(baseFinance?.currency||baseCurrency,ar)}</span>}</>}/>;})}
   </div></div>}
   {(finHas("salesReturns")||finHas("purchaseReturns")||finHas("manufactured"))&&<div className="dashboard-financial-group"><h3 className="dashboard-financial-group-label">{ar?"المرتجعات والتصنيع":"Returns & Manufacturing"}</h3><div className="dashboard-financial-grid">
    {finHas("salesReturns")&&<FinCard k="salesReturns" icon={Undo2} order={finOrder("salesReturns")} settled={heavySettled} ready={!!returnsSnapshot} label={t.salesReturnsLabel} sub={ar?"القيمة":"Value"} value={<><span className={returns.sales<0?"negative-value":""}>{returns.sales.toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})}</span>{"\u00A0"}<span className="currency-suffix">{currencyLabel(baseCurrency,ar)}</span></>}/>}
    {finHas("purchaseReturns")&&<FinCard k="purchaseReturns" icon={Undo2} order={finOrder("purchaseReturns")} settled={heavySettled} ready={!!returnsSnapshot} label={t.purchaseReturnsLabel} sub={ar?"القيمة":"Value"} value={<><span className={returns.purchases<0?"negative-value":""}>{returns.purchases.toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})}</span>{"\u00A0"}<span className="currency-suffix">{currencyLabel(baseCurrency,ar)}</span></>}/>}
    {finHas("manufactured")&&<FinCard k="manufactured" icon={Factory} order={finOrder("manufactured")} settled={heavySettled} ready={manufacturedValue!==null} label={t.manufacturedValue} sub={ar?"القيمة":"Value"} value={<><span className={(manufacturedValue??0)<0?"negative-value":""}>{(manufacturedValue??0).toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})}</span>{"\u00A0"}<span className="currency-suffix">{currencyLabel(baseCurrency,ar)}</span></>}/>}
   </div></div>}
   {(finHas("receivables")||finHas("payables")||visibleCards.some(c=>c.key==="kWorking"))&&<div className="dashboard-financial-group"><h3 className="dashboard-financial-group-label">{ar?"الذمم":"Receivables & Payables"}</h3><div className="dashboard-financial-grid">
    {finHas("receivables")&&<FinCard k="receivables" icon={Users} order={finOrder("receivables")} settled={heavySettled} ready={!!arApSnapshot} label={ar?"مستحق من العملاء":"Customer Receivables"} sub={ar?"الرصيد":"Balance"} value={<><span className={arAp.receivables<0?"negative-value":""}>{arAp.receivables.toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})}</span>{"\u00A0"}<span className="currency-suffix">{currencyLabel(arAp.currency,ar)}</span></>}/>}
    {finHas("payables")&&<FinCard k="payables" icon={Users} order={finOrder("payables")} settled={heavySettled} ready={!!arApSnapshot} label={ar?"مستحق للموردين":"Supplier Payables"} sub={ar?"الرصيد":"Balance"} value={<><span className={arAp.payables<0?"negative-value":""}>{arAp.payables.toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})}</span>{"\u00A0"}<span className="currency-suffix">{currencyLabel(arAp.currency,ar)}</span></>}/>}
    {visibleCards.filter(c=>c.key==="kWorking").map(({key,value,icon:Icon})=><FinCard key={key} k={key} icon={Icon} order={finOrder(key)} settled={cardSettled(key)} ready={cardReady(key)} label={t[key as keyof typeof t]} sub={t.open} value={<><span className={value<0?"negative-value":""}>{value.toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})}</span>{"\u00A0"}<span className="currency-suffix">{currencyLabel(baseFinance?.currency||baseCurrency,ar)}</span></>}/>)}
   </div></div>}
   {visibleCards.filter(c=>!["salesInvoices","purchaseInvoices","kAvgSale","kAvgPur","kSalesCount","kPurCount","kNetCash","kMargin","kGrossMargin","kWorking"].includes(c.key)).length>0&&<div className="dashboard-financial-group"><h3 className="dashboard-financial-group-label">{ar?"مؤشرات عامة":"General Indicators"}</h3><div className="dashboard-financial-grid">{visibleCards.filter(c=>!["salesInvoices","purchaseInvoices","kAvgSale","kAvgPur","kSalesCount","kPurCount","kNetCash","kMargin","kGrossMargin","kWorking"].includes(c.key)).map(({key,value,icon:Icon})=><FinCard key={key} k={key} icon={Icon} order={finOrder(key)} settled={cardSettled(key)} ready={cardReady(key)} label={t[key as keyof typeof t]} sub={t.open} value={<span className={value<0?"negative-value":""}>{value.toLocaleString("en-US")}</span>}/>)}</div></div>}
   {financeTotals.some(row=>row.currency!==baseCurrency)&&finHas("foreignTotals")&&<div className="dashboard-financial-group"><h3 className="dashboard-financial-group-label">{ar?"عملات أخرى":"Other Currencies"}</h3><div className="dashboard-financial-grid">{financeTotals.filter(row=>row.currency!==baseCurrency).map(row=><FinCard key={currencyLabel(row.currency,ar)} k={`currency:${row.currency}`} icon={Banknote} label={currencyLabel(row.currency,ar)} sub={`${t.purchaseValue}: ${row.purchases.toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})}`} value={<span className={row.sales<0?"negative-value":""}>{row.sales.toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})}</span>}/>)}</div></div>}
  </section>
   <article className="panel activity-panel"><div className="panel-heading"><div><h2>{t.recent}</h2><p>{t.subtitle}</p></div><ClipboardList size={20}/></div>
    <div className="table-wrap"><table><thead><tr><th>{t.number}</th><th>{t.type}</th><th>{t.date}</th><th>{t.party}</th><th>{t.warehouse}</th><th>{t.total}</th><th>{t.paymentStatus}</th><th>{t.status}</th></tr></thead><tbody>{recent.map(row=>{const meta=recentMeta[row.id];return <tr key={row.id} className="clickable-document-row" onClick={()=>void openDocument(row)} tabIndex={0} onKeyDown={e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();void openDocument(row);}}}><td className="document-number">{shortDocumentNumber(row.document_number)}</td><td>{documentName(row.document_type)}</td><td>{formatDate(row.document_date)}</td><td>{meta?.party||"—"}</td><td>{meta?.warehouse||"—"}</td><td>{meta?.total!==undefined?<><span className={meta.total<0?"negative-value":""}>{meta.total.toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})}</span>{"\u00A0"}<span className="currency-suffix">{currencyLabel(row.currency_code||baseCurrency,ar)}</span></>:"—"}</td><td>{meta?.paid!==undefined?<><small>{t.paidAmt}:</small> <span className={(meta.paid||0)<0?"negative-value":""}>{Number(meta.paid||0).toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})}</span> · <small>{t.outstandingAmt}:</small> <span className={(meta.outstanding||0)<0?"negative-value":""}>{Number(meta.outstanding||0).toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})}</span>{"\u00A0"}<span className="currency-suffix">{currencyLabel(row.currency_code||baseCurrency,ar)}</span></>:"—"}</td><td><span className={`status status-${row.status}`}>{statusName(row.status)}</span></td></tr>;})}</tbody><tfoot><tr><th>{ar?"الإجمالي":"Total"}: {recent.length}</th><th/><th/><th/><th/><th/><th/><th/></tr></tfoot></table>{loading&&<div className="empty-state">{t.loading}</div>}{!loading&&recent.length===0&&<div className="empty-state">{t.empty}</div>}</div>
   </article>
  </>:<div className="analytics-workspace"><div className="dashboard-chart-grid">{visibleCharts.map(key=><div className="dashboard-chart-slot" key={key}>{renderChart(key)}</div>)}</div>{visibleCharts.length===0&&<div className="empty-state">{ar?"لم تختر أي رسم بياني. يمكنك تفعيل الرسوم من الإعدادات.":"No charts selected. Enable charts in Settings."}</div>}</div>}
 </section>;
}
