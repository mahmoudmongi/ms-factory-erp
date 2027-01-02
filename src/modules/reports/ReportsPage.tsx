import { currencyLabel, shortDocumentNumber, formatDate, originalNote } from "../../lib/format";
import { fmtMoneyTrimmed } from "../../lib/money";
import { useEffect, useMemo, useRef, useState } from "react";
import { useErpRealtimeRefresh } from "../../lib/realtime";
import { ChartNoAxesCombined, Printer, FileSpreadsheet, RefreshCw, ExternalLink } from "lucide-react";
import { resolveReportSource, reportSourceKindLabel, type ReportSourceTarget } from "../../lib/reportSource";
import ReportSourceDetail from "../../components/ReportSourceDetail";
import type { Language } from "../../i18n";
import { supabase } from "../../lib/supabase";
import { financialReports } from "../../lib/financialReports";
import { getOrLoadCached } from "../../lib/queryCache";
import { getErpScope, getDatabaseError, localDateString, localDateBoundaryIso } from "../../lib/erp";
import DateInput from "../../components/DateInput";
import { downloadExcelFile } from "../../lib/export";
import SearchSelect from "../../components/SearchSelect";
import { useActionPermissions } from "../../lib/actionPermissions";

type Report="sales"|"purchases"|"returns"|"treasury"|"inventory"|"production"|"subcontracting"|"trialBalance"|"financialPosition"|"balanceSheet"|"incomeStatement"|"cashFlow"|"arAging"|"apAging"|"payroll"|"topCustomers"|"topSuppliers"|"topProducts"|"profitability"|"partyAging"|"dailyCashFlow"|"lowStock"|"movementLedger"|"treasuryBalances"|"invoiceAllocations"|"colorBalances"|"colorFlow";
type Row={id:string;document?:string;date?:string;party?:string;amount?:number;currency?:string;status?:string;sku?:string;item?:string;warehouse?:string;quantity?:number;value?:number;planned?:number;received?:number;accepted?:number;rejected?:number;cost?:number;profitMargin?:number;accountCode?:string;account?:string;category?:string;bucket?:string;debit?:number;credit?:number;balance?:number;opening?:number;inflow?:number;outflow?:number;closing?:number;glAccountId?:string;cashPaid?:number;journalPaid?:number;returned?:number;paid?:number;outstanding?:number;color?:string;purchased?:number;consumed?:number;net?:number;sold?:number;other?:number};
type Metrics={total:number;count:number;average:number;secondary:number;extra?:number;difference?:number};
type TableSummary={key:string;totals:Record<string,number>;sections:Record<string,number>;currencyCount:number};
function reportTableArgs(branch:string,report:Report,from:string,to:string,today:string,currency:string){
 return {p_branch_id:branch,p_kind:report,p_from:from||null,p_to:to||null,p_as_of:to||today,
  p_from_ts:from?(report==="payroll"?from+"T00:00:00Z":localDateBoundaryIso(from)):null,
  p_to_ts:to?(report==="payroll"?to+"T23:59:59Z":localDateBoundaryIso(to,true)):null,
  p_as_of_ts:localDateBoundaryIso(to||today,true),p_currency:currency};
}
const words={
 ar:{today:"اليوم",week:"الأسبوع",month:"الشهر",year:"السنة",custom:"فترة مخصصة",clear:"مسح الفترة",filters:"الفلاتر",hideFilters:"إخفاء الفلاتر",title:"التقارير",subtitle:"تقارير تشغيلية ومالية مستخرجة مباشرة من المستندات والقيود وحركات المخزون المرحلة.",sales:"المبيعات",purchases:"المشتريات",returns:"المرتجعات",treasury:"الخزائن والبنوك",inventory:"المخزون",production:"التصنيع الداخلي",subcontracting:"التصنيع لدى الغير",trialBalance:"ميزان المراجعة",financialPosition:"المركز المالي",balanceSheet:"الميزانية العمومية",incomeStatement:"قائمة الدخل",cashFlow:"حركة النقدية والبنوك",payroll:"مسير الرواتب",arAging:"أعمار ديون العملاء",apAging:"أعمار ديون الموردين",dueDate:"تاريخ الاستحقاق",from:"من تاريخ",to:"حتى تاريخ",branch:"الفرع",metric1:"إجمالي القيمة",metric2:"عدد السجلات",metric3:"متوسط القيمة",metric4:"قيمة/رصيد إضافي",itemsWithStock:"أصناف لها رصيد",assets:"إجمالي الأصول",equity:"حقوق الملكية",liabilitiesEquity:"الالتزامات وحقوق الملكية",difference:"الفرق",revenue:"الإيرادات",expenses:"التكاليف والمصروفات",netProfit:"صافي الربح",opening:"رصيد أول الفترة",inflow:"مقبوضات",outflow:"مدفوعات",closing:"رصيد آخر الفترة",bucket:"شريحة التأخير",current:"حتى 30 يوم",days31:"31–60 يوم",days61:"61–90 يوم",days90:"أكثر من 90 يوم",currentProfit:"صافي ربح الفترة",overdue:"الرصيد المتأخر",category:"التصنيف",document:"المستند",date:"التاريخ",party:"الطرف",amount:"القيمة",status:"الحالة",item:"الصنف",warehouse:"المخزن",quantity:"الرصيد",value:"قيمة المخزون",planned:"المخطط",received:"المستلم",accepted:"المقبول",rejected:"المرفوض",cost:"التكلفة",account:"الحساب",debit:"مدين",credit:"دائن",balance:"الرصيد حتى التاريخ",print:"طباعة",export:"تصدير Excel",refresh:"تحديث",empty:"لا توجد بيانات في الفترة المحددة.",loading:"جارٍ استخراج التقرير من قاعدة البيانات...",error:"تعذر تحميل التقرير.",posted:"مرحل",released:"تم إصداره",pending:"متأخر",cancelled:"ملغي",open:"مفتوح",inProgress:"تحت التشغيل",completed:"مكتمل",totalDebit:"إجمالي المدين",totalCredit:"إجمالي الدائن",balanced:"الفرق بين المدين والدائن",noCurrency:"لا توجد عملة أساسية محددة",topCustomers:"أفضل العملاء",topSuppliers:"أفضل الموردين",topProducts:"أفضل الأصناف مبيعًا",profitability:"ربحية الأصناف",dailyCashFlow:"التدفق النقدي اليومي",lowStock:"أصناف تحت حد الطلب",movementLedger:"سجل حركات المخزون",partyAging:"ملخص الديون حسب الطرف",treasuryBalances:"أرصدة الحسابات النقدية",partiesCount:"عدد الأطراف",productsCount:"عدد الأصناف",largestParty:"أكبر طرف",largestProduct:"أكبر صنف",netFlow:"صافي التدفق",daysCount:"عدد الأيام",qtyIn:"كمية واردة",qtyOut:"كمية منصرفة",reorderLevel:"حد إعادة الطلب",deficit:"العجز",soldQty:"كمية مباعة",profitMargin:"هامش الربح",oldestDue:"أقدم تاريخ استحقاق",cashOnly:"الخزائن",banksOnly:"البنوك",walletsOnly:"المحافظ",docCount:"عدد المستندات",receivables:"مستحق من العملاء",payables:"مستحق للموردين",employeesCount:"عدد الموظفين",gOperational:"التشغيل والمخزون",gFinancial:"القوائم المالية والنقدية",gParties:"الأطراف والديون",reportsNav:"قائمة التقارير",assetsCat:"الأصول",liabilitiesCat:"الالتزامات",equityCat:"حقوق الملكية",hideList:"إخفاء القائمة",showList:"إظهار القائمة",accountDetails:"تفاصيل الحساب",amountFrom:"القيمة من",amountTo:"القيمة إلى",dueFromF:"الاستحقاق من",dueToF:"الاستحقاق إلى",allValues:"الكل",runningBalance:"الرصيد التراكمي في الفترة",invoiceAllocations:"تخصيصات الفواتير",cashPaid:"سندات التحصيل",journalPaid:"تسويات قيود يدوية",returned:"مرتجع",paid:"المدفوع",outstanding:"المتبقي",settled:"مسددة",partial:"مسددة جزئياً",unpaid:"غير مسددة",allocationsNote:"المدفوع = سندات التحصيل + تسويات القيود اليدوية. المتبقي وفق تعريف التسوية الموحد.",rowDetails:"تفاصيل الصف",close:"إغلاق",rowDetailsHint:"اضغط على أي صف لعرض كل قيمه",openSourceDocument:"فتح المستند المصدر",gColors:"الألوان",colorBalances:"أرصدة المخزون حسب اللون",colorFlow:"حركة الأصناف حسب اللون",color:"اللون",purchased:"وارد مشتريات",productionIn:"وارد إنتاج",consumed:"صرف للتصنيع",netChange:"صافي حركة الفترة",unclassifiedColor:"غير مصنّف",colorSource:"مصدر اللون",otherAdjust:"تسويات وأخرى"},
 en:{today:"Today",week:"Week",month:"Month",year:"Year",custom:"Custom period",clear:"Clear filter",filters:"Filters",hideFilters:"Hide filters",title:"Reports",subtitle:"Live operational and financial reports sourced from posted documents, journals and stock movements.",sales:"Sales",purchases:"Purchases",returns:"Returns",treasury:"Treasury & Banks",inventory:"Inventory",production:"In-house Production",subcontracting:"Subcontracting",trialBalance:"Trial Balance",financialPosition:"Financial Position",balanceSheet:"Balance Sheet",incomeStatement:"Income Statement",cashFlow:"Cash & Bank Flow",payroll:"Payroll",arAging:"Customer Aging",apAging:"Supplier Aging",dueDate:"Due Date",from:"From Date",to:"Through Date",branch:"Branch",metric1:"Total Value",metric2:"Records",metric3:"Average Value",metric4:"Additional Value / Balance",itemsWithStock:"Items with Stock",assets:"Total Assets",equity:"Equity",liabilitiesEquity:"Liabilities & Equity",difference:"Difference",revenue:"Revenue",expenses:"Costs & Expenses",netProfit:"Net Profit",opening:"Opening Balance",inflow:"Cash In",outflow:"Cash Out",closing:"Closing Balance",bucket:"Aging Bucket",current:"Up to 30 days",days31:"31–60 days",days61:"61–90 days",days90:"Over 90 days",currentProfit:"Current Period Earnings",overdue:"Overdue Balance",category:"Category",document:"Document",date:"Date",party:"Party",amount:"Value",status:"Status",item:"Item",warehouse:"Warehouse",quantity:"On Hand",value:"Inventory Value",planned:"Planned",received:"Received",accepted:"Accepted",rejected:"Rejected",cost:"Cost",account:"Account",debit:"Debit",credit:"Credit",balance:"Balance to Date",print:"Print",export:"Export Excel",refresh:"Refresh",empty:"No data for the selected period.",loading:"Building report from live database records...",error:"Unable to load report.",posted:"Posted",released:"Released",pending:"Pending",cancelled:"Cancelled",open:"Open",inProgress:"In Progress",completed:"Completed",totalDebit:"Total Debit",totalCredit:"Total Credit",balanced:"Debit / Credit Difference",noCurrency:"No organization base currency is configured",topCustomers:"Top Customers",topSuppliers:"Top Suppliers",topProducts:"Top Selling Products",profitability:"Product Profitability",dailyCashFlow:"Daily Cash Flow",lowStock:"Below Reorder Level",movementLedger:"Stock Movement Ledger",partyAging:"Aging Summary by Party",treasuryBalances:"Treasury Account Balances",partiesCount:"Parties",productsCount:"Products",largestParty:"Largest Party",largestProduct:"Largest Product",netFlow:"Net Flow",daysCount:"Days",qtyIn:"Qty In",qtyOut:"Qty Out",reorderLevel:"Reorder Level",deficit:"Deficit",soldQty:"Qty Sold",profitMargin:"Profit Margin",oldestDue:"Oldest Due Date",cashOnly:"Cash",banksOnly:"Banks",walletsOnly:"Wallets",docCount:"Documents",receivables:"Receivables",payables:"Payables",employeesCount:"Employees",gOperational:"Operations & Inventory",gFinancial:"Financial Statements & Cash",gParties:"Parties & Aging",reportsNav:"Reports list",assetsCat:"Assets",liabilitiesCat:"Liabilities",equityCat:"Equity",hideList:"Hide list",showList:"Show list",accountDetails:"Account details",amountFrom:"Amount from",amountTo:"Amount to",dueFromF:"Due from",dueToF:"Due to",allValues:"All",runningBalance:"Running balance in period",invoiceAllocations:"Invoice Allocations",cashPaid:"Collection vouchers",journalPaid:"Manual journal settlements",returned:"Returned",paid:"Paid",outstanding:"Outstanding",settled:"Settled",partial:"Partially settled",unpaid:"Unpaid",allocationsNote:"Paid = collection vouchers + manual journal settlements. Outstanding follows the unified settlement definition.",rowDetails:"Row details",close:"Close",rowDetailsHint:"Click any row to view all of its values",openSourceDocument:"Open source document",gColors:"Colours",colorBalances:"Stock by Colour",colorFlow:"Item Flow by Colour",color:"Colour",purchased:"Purchased",productionIn:"Production in",consumed:"Issued to production",netChange:"Net movement",unclassifiedColor:"Unclassified",colorSource:"Colour source",otherAdjust:"Adjustments & other"}
};
function colorRowLabel(row:any,ar:boolean){const name=ar?(row.color_name_ar||row.color_name_en):(row.color_name_en||row.color_name_ar);return name||(ar?"غير مصنّف":"Unclassified");}
function colorSourceLabel(source:string|undefined,ar:boolean){return source==="legacy_text"?(ar?"لون نصي قديم":"Legacy text"):source==="unclassified"?(ar?"غير مصنّف":"Unclassified"):(ar?"دليل الألوان":"Colour catalogue");}
export default function ReportsPage({language,isActive=true,onOpenSource}:{language:Language;isActive?:boolean;onOpenSource?:(target:ReportSourceTarget)=>void}){
 const ar=language==="ar",t=words[language]
 const perms=useActionPermissions();
 const exportLocked=!perms.can("reports.export");
 const exportLockedHint=ar?"لا تملك صلاحية تصدير وطباعة التقارير":"You do not have the export/print permission";;
 const movementLabel=(type:string)=>{const map:Record<string,string>={opening_balance:ar?"رصيد افتتاحي":"Opening balance",purchase_in:ar?"وارد شراء":"Purchase in",purchase:ar?"وارد شراء":"Purchase in",purchase_return:ar?"منصرف مرتجع شراء":"Purchase return out",purchase_return_out:ar?"منصرف مرتجع شراء":"Purchase return out",sales_out:ar?"منصرف بيع":"Sales out",sales:ar?"منصرف بيع":"Sales out",sales_return:ar?"وارد مرتجع بيع":"Sales return in",sales_return_in:ar?"وارد مرتجع بيع":"Sales return in",production_in:ar?"وارد إنتاج":"Production in",production_out:ar?"صرف إنتاج":"Production out",transfer_in:ar?"تحويل وارد":"Transfer in",transfer_out:ar?"تحويل منصرف":"Transfer out",stock_transfer_in:ar?"تحويل وارد":"Transfer in",stock_transfer_out:ar?"تحويل منصرف":"Transfer out",adjustment_in:ar?"تسوية وارد":"Adjustment in",adjustment_out:ar?"تسوية منصرف":"Adjustment out",stock_count_in:ar?"تسوية جرد وارد":"Count in",stock_count_out:ar?"تسوية جرد منصرف":"Count out",stock_count_adjustment:ar?"تسوية جرد":"Stock count adjustment",stock_write_off:ar?"شطب مخزون":"Stock write-off",subcontract_in:ar?"وارد تصنيع لدى الغير":"Subcontract in",subcontract_out:ar?"صرف تصنيع لدى الغير":"Subcontract out",manual_in:ar?"إضافة يدوية":"Manual in",manual_out:ar?"صرف يدوي":"Manual out"};return map[type]||(ar?"حركة مخزون":"Stock movement");};
 const todayText=localDateString();
 const [report,setReport]=useState<Report>("sales"),[from,setFrom]=useState(""),[to,setTo]=useState("");
 const [periodType,setPeriodType]=useState<"today"|"week"|"month"|"year"|"custom"|"all">("all"),[periodIndex,setPeriodIndex]=useState(0);
 function applyPeriod(type:"today"|"week"|"month"|"year"){
  const now=new Date(),index=periodType===type?periodIndex+1:0;let start=new Date(now),end=new Date(now);
  if(type==="today"){start.setDate(start.getDate()-index);end=new Date(start);}
  if(type==="week"){const day=(now.getDay()+6)%7;start.setDate(now.getDate()-day-index*7);end=new Date(start);end.setDate(start.getDate()+6);}
  if(type==="month"){start=new Date(now.getFullYear(),now.getMonth()-index,1);end=new Date(now.getFullYear(),now.getMonth()-index+1,0);}
  if(type==="year"){start=new Date(now.getFullYear()-index,0,1);end=new Date(now.getFullYear()-index,11,31);}
  setPeriodType(type);setPeriodIndex(index);setFrom(localDateString(start));setTo(localDateString(end));
 }
 function clearPeriod(){setPeriodType("all");setPeriodIndex(0);setFrom("");setTo("");}
 function changeFrom(value:string){setFrom(value);setPeriodType("custom");setPeriodIndex(0);}
 function changeTo(value:string){setTo(value);setPeriodType("custom");setPeriodIndex(0);}
 const [rows,setRows]=useState<Row[]>([]),[metrics,setMetrics]=useState<Metrics>({total:0,count:0,average:0,secondary:0});
 const [tableSummary,setTableSummary]=useState<TableSummary|null>(null);
 const [filteredSummary,setFilteredSummary]=useState<TableSummary|null>(null);
 const tableKey=JSON.stringify([report,from,to,language]);
 const [baseCurrency,setBaseCurrency]=useState("EGP"),[branchName,setBranchName]=useState(""),[companyLogoUrl,setCompanyLogoUrl]=useState(""),[loading,setLoading]=useState(true),[error,setError]=useState("");
 const [rowSearch,setRowSearch]=useState(""),[partyFilter,setPartyFilter]=useState("all"),[warehouseFilter,setWarehouseFilter]=useState("all"),[itemFilter,setItemFilter]=useState("all"),[statusFilter,setStatusFilter]=useState("all");
 const [columnFilters,setColumnFilters]=useState<Record<string,string>>({});
 const [reportSort,setReportSort]=useState<{index:number;direction:"asc"|"desc"}|null>(null);
 const [sidebarHidden,setSidebarHidden]=useState(()=>{try{return localStorage.getItem("ms-factory-reports-sidebar-hidden")==="1";}catch{return false;}});
 const [filtersOpen,setFiltersOpen]=useState(false);
 const [drillMetrics,setDrillMetrics]=useState({count:0,debit:0,credit:0,balance:0});
 const [drillAccount,setDrillAccount]=useState<Row|null>(null),[drillLines,setDrillLines]=useState<any[]>([]),[drillLoading,setDrillLoading]=useState(false),[drillError,setDrillError]=useState("");
 const [detailRow,setDetailRow]=useState<Row|null>(null);
 const [sourceTarget,setSourceTarget]=useState<ReportSourceTarget|null>(null);
 useEffect(()=>{
  if(!detailRow)return;
  const onKeyDown=(event:KeyboardEvent)=>{if(event.key==="Escape")setDetailRow(null);};
  window.addEventListener("keydown",onKeyDown);
  return ()=>window.removeEventListener("keydown",onKeyDown);
 },[detailRow]);
 function toggleSidebar(){setSidebarHidden(v=>{const next=!v;try{localStorage.setItem("ms-factory-reports-sidebar-hidden",next?"1":"0");}catch{}return next;});}
 function cycleReportSort(index:number){setReportSort(cur=>{if(!cur||cur.index!==index)return {index,direction:"desc"};if(cur.direction==="desc")return {index,direction:"asc"};return null;});}
 async function openAccountDrill(row:Row){
  if(!supabase){setDrillAccount(row);setDrillError(ar?"اتصال قاعدة البيانات غير مهيأ.":"Database connection is not configured.");return;}
  setDrillAccount(row);setDrillLines([]);setDrillError("");setDrillLoading(true);
  try{
   const scope=await getErpScope();
   const result=await financialReports.accountLedgerDisplay({p_branch_id:scope.branchId,
     p_account_ref:row.glAccountId||(row.accountCode&&row.accountCode!=="—"?row.accountCode:row.id),p_from:from||null,p_to:to||null});
   if(result.error)throw result.error;
   const display:any=result.data?.[0]||{},m=display.metrics||{};
   setDrillLines(display.rows||[]);setDrillMetrics({count:Number(m.count||0),debit:Number(m.debit||0),credit:Number(m.credit||0),balance:Number(m.balance||0)});
  }catch(e){setDrillError(getDatabaseError(e,language));}
  finally{setDrillLoading(false);}
 }
 // Last computed result per (scope, report, period, language), kept for 5 minutes:
 // revisiting the same report shows the stored result instantly instead of
 // downloading and re-aggregating every document/journal/stock movement again.
 // Writes from realtime changes bypass the cache (load(true)); the stored
 // result is only ever written after a successful load (see save effect below).
 const REPORT_CACHE_TTL_MS=5*60*1000;
 const reportCacheRef=useRef(new Map<string,{rows:Row[];metrics:Metrics;summary:TableSummary|null;baseCurrency:string;branchName:string;companyLogoUrl:string;createdAt:number}>());
 const loadedReportKeyRef=useRef("");
 const reportRequestRef=useRef(0);
 const [reportUpdatedAt,setReportUpdatedAt]=useState(0);
 const reportGroups:{title:string;items:Report[]}[]=[{title:t.gOperational,items:["sales","purchases","returns","treasury","inventory","production","subcontracting","payroll","lowStock","movementLedger","topProducts","profitability"]},{title:t.gFinancial,items:["trialBalance","financialPosition","balanceSheet","incomeStatement","cashFlow","dailyCashFlow","treasuryBalances"]},{title:t.gParties,items:["topCustomers","topSuppliers","partyAging","arAging","apAging","invoiceAllocations"]},{title:t.gColors,items:["colorBalances","colorFlow"]}];
 const reportSetters={setRows,setMetrics,setTableSummary,setBaseCurrency,setBranchName,setCompanyLogoUrl,setLoading,setError,setReportUpdatedAt};
 async function load(force=false){
  const request=++reportRequestRef.current;
  const setters=reportSetters;
  const setRows=(value:Row[])=>{if(request===reportRequestRef.current)setters.setRows(value);};
  const setMetrics=(value:Metrics)=>{if(request===reportRequestRef.current)setters.setMetrics(value);};
  const setTableSummary=(value:TableSummary|null)=>{if(request===reportRequestRef.current)setters.setTableSummary(value);};
  const setBaseCurrency=(value:string)=>{if(request===reportRequestRef.current)setters.setBaseCurrency(value);};
  const setBranchName=(value:string)=>{if(request===reportRequestRef.current)setters.setBranchName(value);};
  const setCompanyLogoUrl=(value:string)=>{if(request===reportRequestRef.current)setters.setCompanyLogoUrl(value);};
  const setLoading=(value:boolean)=>{if(request===reportRequestRef.current)setters.setLoading(value);};
  const setError=(value:string)=>{if(request===reportRequestRef.current)setters.setError(value);};
  const setReportUpdatedAt=(value:number)=>{if(request===reportRequestRef.current)setters.setReportUpdatedAt(value);};
  if(!supabase){setError(ar?"اتصال قاعدة البيانات غير مهيأ. تحقق من إعدادات الاتصال ثم حاول مرة أخرى.":"Database connection is not configured. Check the connection settings and try again.");setLoading(false);return;}
  setLoading(true);setError("");
  let cacheKey="";
  try{
   const scope=await getErpScope();
   if(request!==reportRequestRef.current)return;
   cacheKey=`erp-report:${scope.userId}:${scope.organizationId}:${scope.branchId}:${report}:${from}:${to}:${language}`;
   if(!force){
    const cachedReport=reportCacheRef.current.get(cacheKey);
    if(cachedReport&&Date.now()-cachedReport.createdAt<REPORT_CACHE_TTL_MS){
     loadedReportKeyRef.current="";
     setReportUpdatedAt(cachedReport.createdAt);
     setRows(cachedReport.rows);setMetrics(cachedReport.metrics);setTableSummary(cachedReport.summary);setBaseCurrency(cachedReport.baseCurrency);setBranchName(cachedReport.branchName);setCompanyLogoUrl(cachedReport.companyLogoUrl);
     return;
    }
    if(cachedReport)reportCacheRef.current.delete(cacheKey);
   }
   const metadata=await getOrLoadCached(
    `erp-report-reference:${scope.userId}:${scope.organizationId}:${scope.branchId}`,
    async()=>{
     const [org,branch]=await Promise.all([
      (supabase as any).from("organizations").select("base_currency,logo_path").eq("id",scope.organizationId).single(),
      supabase!.from("branches").select("code,name_ar,name_en").eq("id",scope.branchId).single()
     ]);
     if(org.error)throw org.error;if(branch.error)throw branch.error;
     return {currency:org.data?.base_currency||"EGP",logoUrl:org.data?.logo_path?supabase!.storage.from("ms-factory-branding").getPublicUrl(org.data.logo_path).data.publicUrl:"",
      branchAr:branch.data?.name_ar||branch.data?.code||"",branchEn:branch.data?.name_en||branch.data?.code||""};
    },{force,ttlMs:300_000,staleMs:0});
   if(request!==reportRequestRef.current)return;
   const currency=metadata.currency;setBaseCurrency(currency);setCompanyLogoUrl(metadata.logoUrl);setBranchName(ar?metadata.branchAr:metadata.branchEn);
   const tableResponse=await financialReports.reportTableDisplay(reportTableArgs(scope.branchId,report,from,to,todayText,currency));
   if(tableResponse.error)throw tableResponse.error;
   const tableDisplay:any=tableResponse.data?.[0]||{};
   setTableSummary({key:tableKey,totals:tableDisplay.totals||{},sections:tableDisplay.sections||{},currencyCount:Number(tableDisplay.currency_count||0)});
   const applyDisplayMetrics=(m:any)=>setMetrics({total:Number(m.total||0),count:Number(m.count||0),average:Number(m.average||0),secondary:Number(m.secondary||0),extra:Number(m.extra||0),difference:Number(m.difference||0)});
   const operationalDisplay=async()=>{applyDisplayMetrics(tableDisplay.metrics||{});return (tableDisplay.rows||[]) as any[];};
   const workflowDisplay=operationalDisplay;
   const cashDisplay=operationalDisplay;
   if(report==="sales"||report==="purchases"){
    const docs=await operationalDisplay();
    setRows(docs.map((x:any)=>({id:x.id,document:shortDocumentNumber(x.document_number),date:x.document_date,
      party:x.party_id?((ar?x.party_name_ar:(x.party_name_en||x.party_name_ar))||"—"):"—",amount:Number(x.amount_base||0),status:t.posted})));
   }else if(report==="returns"){
    const returnsData=await operationalDisplay();
    setRows(returnsData.map((row:any)=>({id:(row.kind==="sales"?"sales-":"purchase-")+row.id,document:shortDocumentNumber(row.return_number),date:row.return_date,
      party:row.party_id?((ar?row.party_name_ar:(row.party_name_en||row.party_name_ar))||"—"):"—",
      category:row.kind==="sales"?(ar?"مرتجع مبيعات":"Sales Return"):(ar?"مرتجع مشتريات":"Purchase Return"),amount:Number(row.amount_base||0),status:row.status})));
   }else if(report==="treasury"){
    const vouchers=await operationalDisplay();
    setRows(vouchers.map((row:any)=>({id:row.id,document:shortDocumentNumber(row.document_number),date:row.document_date,
      party:row.party_id?((ar?row.party_name_ar:(row.party_name_en||row.party_name_ar))||"—"):"—",
      category:((row.document_type==="receipt"?(ar?"سند قبض":"Receipt"):row.document_type==="payment"?(ar?"سند صرف":"Payment"):row.document_type==="customer_refund"?(ar?"رد على عميل":"Customer refund"):row.document_type==="supplier_refund"?(ar?"رد إلى مورد":"Supplier refund"):(ar?"سند خزينة":"Treasury voucher"))+" · "+(row.payment_method==="cash"?(ar?"نقدي":"Cash"):row.payment_method==="check"?(ar?"شيك":"Check"):row.payment_method==="wallet"?(ar?"محفظة إلكترونية":"E-wallet"):row.payment_method==="mixed"?(ar?"مختلط":"Mixed"):(ar?"تحويل بنكي":"Bank transfer"))),
      amount:Number(row.amount_base||0),status:row.status})));
   }else if(report==="payroll"){
    const rows=await workflowDisplay();
    setRows(rows.map((x:any)=>({id:x.period_id+"|"+x.currency_code,document:x.period_code,date:x.period_end,
      party:((ar?x.names_ar:x.names_en)||[]).join(", ")+(Number(x.employee_count||0)>3?(ar?" وآخرون":" + others"):""),
      category:x.currency_code,amount:Number(x.amount||0),currency:x.currency_code,status:x.status})));
   }else if(report==="inventory"){
    const rows=await workflowDisplay();
    setRows(rows.map((x:any)=>({id:x.product_id+"|"+x.warehouse_id,sku:x.sku,item:ar?x.product_name_ar:(x.product_name_en||x.product_name_ar),
      warehouse:ar?x.warehouse_name_ar:(x.warehouse_name_en||x.warehouse_name_ar),quantity:Number(x.quantity_on_hand||0),value:Number(x.inventory_value||0)})));
   }else if(report==="production"){
    const rows=await workflowDisplay();
    setRows(rows.map((o:any)=>({id:o.id,document:shortDocumentNumber(o.order_number),item:(ar?o.product_name_ar:(o.product_name_en||o.product_name_ar))||"—",
      planned:Number(o.planned_quantity),received:Number(o.received_sum||0),accepted:Number(o.accepted_sum||0),rejected:Number(o.rejected_sum||0),status:o.status})));
   }else if(report==="subcontracting"){
    const rows=await workflowDisplay();
    setRows(rows.map((j:any)=>({id:j.id,document:shortDocumentNumber(j.job_number),party:j.contractor_id?((ar?j.contractor_name_ar:(j.contractor_name_en||j.contractor_name_ar))||"—"):"—",
      item:(ar?j.product_name_ar:(j.product_name_en||j.product_name_ar))||"—",planned:Number(j.planned_quantity),received:Number(j.received_sum||0),
      accepted:Number(j.accepted_sum||0),rejected:Number(j.rejected_sum||0),cost:Number(j.cost_base||0),status:j.status})));
   }else if(report==="topCustomers"||report==="topSuppliers"){
     const parties=await operationalDisplay();
     setRows(parties.map((x:any)=>({id:x.party_id||"",party:x.party_id?((ar?x.party_name_ar:(x.party_name_en||x.party_name_ar))||"—"):"—",
       amount:Number(x.amount_base||0),quantity:Number(x.doc_count||0)})));
    }else if(report==="topProducts"||report==="profitability"){
     const products=await operationalDisplay();
     setRows(products.map((x:any)=>({
       id:x.product_id,sku:x.sku||"",item:(ar?x.product_name_ar:(x.product_name_en||x.product_name_ar))||"—",
       quantity:Number(x.quantity||0),amount:Number(x.revenue_base||0),cost:Number(x.cost_base||0),value:Number(x.profit_base||0),profitMargin:x.profit_margin==null?undefined:Number(x.profit_margin)})));
    }else if(report==="partyAging"){
     const display:any=tableDisplay,metrics=display.metrics||{};
     const agingRows:Row[]=(display.rows||[]).map((p:any)=>({id:p.party_id||"",party:(ar?p.party_name_ar:(p.party_name_en||p.party_name_ar))||"—",
       inflow:Number(p.receivable||0),outflow:Number(p.payable||0),balance:Number(p.balance||0),quantity:Number(p.document_count||0),date:p.oldest_due||"",value:Number(p.overdue_base||0)}));
     setRows(agingRows);applyDisplayMetrics(metrics);
     }else if(report==="dailyCashFlow"){
     const rows=await cashDisplay();
     setRows(rows.map((x:any)=>({id:x.doc_date,date:x.doc_date,inflow:Number(x.inflow_base||0),outflow:Number(x.outflow_base||0),balance:Number(x.balance||0)})));
   }else if(report==="colorBalances"){
    const colourRows=await workflowDisplay();
    setRows(colourRows.map((x:any)=>({id:x.id,sku:x.sku||"",item:(ar?x.product_name_ar:(x.product_name_en||x.product_name_ar))||"—",
      warehouse:(ar?x.warehouse_name_ar:(x.warehouse_name_en||x.warehouse_name_ar))||"—",color:colorRowLabel(x,ar),
      category:colorSourceLabel(x.color_source,ar),quantity:Number(x.quantity||0),value:Number(x.value||0)})));
   }else if(report==="colorFlow"){
    const flowRows=await workflowDisplay();
    setRows(flowRows.map((x:any)=>({id:x.id,sku:x.sku||"",item:(ar?x.product_name_ar:(x.product_name_en||x.product_name_ar))||"—",
      color:colorRowLabel(x,ar),category:colorSourceLabel(x.color_source,ar),purchased:Number(x.purchased||0),
      received:Number(x.received||0),sold:Number(x.sold||0),consumed:Number(x.consumed||0),returned:Number(x.returned||0),
      other:Number(x.other||0),net:Number(x.net||0),balance:Number(x.balance||0)})));
   }else if(report==="lowStock"){
    const rows=await workflowDisplay();
    setRows(rows.map((x:any)=>({id:x.product_id+"|"+x.warehouse_id,sku:x.sku,item:ar?x.product_name_ar:(x.product_name_en||x.product_name_ar),
      warehouse:ar?x.warehouse_name_ar:(x.warehouse_name_en||x.warehouse_name_ar),quantity:Number(x.quantity_on_hand||0),
      balance:Number(x.reorder_level||0),value:Number(x.deficit||0)})));
   }else if(report==="movementLedger"){
    const rows=await workflowDisplay();
    setRows(rows.map((m:any)=>({id:m.id,date:m.movement_date,sku:m.sku||"",item:(ar?m.product_name_ar:(m.product_name_en||m.product_name_ar))||"—",
      warehouse:(ar?m.warehouse_name_ar:(m.warehouse_name_en||m.warehouse_name_ar))||"",category:movementLabel(m.movement_type),
      quantity:Number(m.quantity_in||0),balance:Number(m.quantity_out||0),value:Number(m.value_base||0)})));
   }else if(report==="treasuryBalances"){
     const rows=await cashDisplay();
     setRows(rows.map((x:any)=>({id:x.id,glAccountId:x.gl_account_id,accountCode:x.code,
       account:ar?x.name_ar:(x.name_en||x.name_ar),category:x.kind==="cash"?t.cashOnly:x.kind==="bank"?t.banksOnly:t.walletsOnly,balance:Number(x.balance||0)})));
    }else if(report==="invoiceAllocations"){
     const rows=await cashDisplay();
     setRows(rows.map((x:any)=>({id:x.invoice_document_id,document:x.document_number?shortDocumentNumber(x.document_number):"—",date:x.document_date,
       party:ar?(x.party_name_ar||"—"):(x.party_name_en||x.party_name_ar||"—"),currency:x.currency_code||currency,
       amount:Number(x.invoice_total||0),cashPaid:Number(x.cash_paid||0),journalPaid:Number(x.journal_paid||0),
       returned:Number(x.returned_amount||0),paid:Number(x.paid_amount||0),outstanding:Number(x.outstanding_amount||0),status:x.payment_status})));
   }else if(report==="arAging"||report==="apAging"){
     const display:any=tableDisplay,m=display.metrics||{},buckets=[t.current,t.days31,t.days61,t.days90];
     const result:Row[]=(display.rows||[]).map((d:any)=>({id:d.id,document:shortDocumentNumber(d.document_number),
       date:d.due_date||d.document_date,party:d.party_id?((ar?d.party_name_ar:(d.party_name_en||d.party_name_ar))||"—"):"—",
       amount:Number(d.remaining_base||0),bucket:buckets[Number(d.bucket_index||0)],status:d.age>0?t.pending:t.open}));
     setRows(result);applyDisplayMetrics(m);
    }else if(report==="cashFlow"){
     const display:any=tableDisplay,m=display.metrics||{};
     const result:Row[]=(display.rows||[]).map((x:any)=>({id:x.account_id,accountCode:x.account_code,
       account:ar?x.account_name_ar:(x.account_name_en||x.account_name_ar),opening:Number(x.opening_balance||0),
       inflow:Number(x.cash_inflow||0),outflow:Number(x.cash_outflow||0),closing:Number(x.closing_balance||0)}));
     setRows(result);applyDisplayMetrics(m);
    }else{
     const display:any=tableDisplay,m=display.metrics||{};
     const result:Row[]=(display.rows||[]).map((x:any)=>{
       const account=x.is_synthetic?t.currentProfit:(ar?x.account_name_ar:(x.account_name_en||x.account_name_ar));
       const common={id:x.account_id||x.account_code,glAccountId:x.account_id||undefined,accountCode:x.is_synthetic?"—":x.account_code,account};
       if(report==="trialBalance")return {...common,debit:Number(x.debit||0),credit:Number(x.credit||0),balance:Number(x.amount||0)};
       if(report==="incomeStatement")return {...common,category:x.category==="revenue"?t.revenue:x.category==="cost_of_sales"?t.cost:t.expenses,amount:Number(x.amount||0)};
       const category=x.category==="asset"?(report==="financialPosition"?t.assetsCat:t.assets):x.category==="liability"?(report==="financialPosition"?t.liabilitiesCat:t.liabilitiesEquity):(report==="financialPosition"?t.equityCat:t.equity);
       return {...common,category,debit:Number(x.debit||0),credit:Number(x.credit||0),balance:Number(x.amount||0)};
     });
     setRows(result);applyDisplayMetrics(m);
    }
if(request===reportRequestRef.current)loadedReportKeyRef.current=cacheKey;
   }catch(e){if(request!==reportRequestRef.current)return;loadedReportKeyRef.current="";setError(getDatabaseError(e,language));setRows([]);setMetrics({total:0,count:0,average:0,secondary:0});}
  finally{setLoading(false);}
 }
 useErpRealtimeRefresh(() => { void load(true); }, ["documents","stock_movements","journals","cash_documents","cash_transfers","sales_returns","purchase_returns","production_orders","subcontract_jobs"], isActive);
 useEffect(()=>{const timer=window.setTimeout(()=>{if(isActive)void load();},250);return ()=>window.clearTimeout(timer);},[report,from,to,language,isActive]);
 // Persist only a successfully loaded result (loadedReportKeyRef is set at the
 // end of a successful load and cleared on error/cache-hit), so an error or a
 // stale previous report can never overwrite a good cached entry.
 useEffect(()=>{
  if(loading||!loadedReportKeyRef.current)return;
  const savedAt=Date.now();
  const cache=reportCacheRef.current,key=loadedReportKeyRef.current;
  cache.delete(key);
  if(cache.size>=24){const oldest=cache.keys().next().value;if(oldest!==undefined)cache.delete(oldest);}
  cache.set(key,{rows,metrics,summary:tableSummary,baseCurrency,branchName,companyLogoUrl,createdAt:savedAt});
  setReportUpdatedAt(savedAt);
 },[loading,rows,metrics,tableSummary,baseCurrency,branchName,companyLogoUrl]);
 useEffect(()=>{setRowSearch("");setPartyFilter("all");setWarehouseFilter("all");setItemFilter("all");setStatusFilter("all");setColumnFilters({});setReportSort(null);},[report]);
 function printReport(){document.title=`MS-Factory-${report}-${from}-${to}`;window.print();}
 const itemOptions=useMemo(()=>Array.from(new Set(rows.map(row=>row.item||row.sku).filter((value):value is string=>!!value))).sort((a,b)=>a.localeCompare(b)),[rows]);
 const filtered=useMemo(()=>rows.filter(row=>{
  const needle=rowSearch.trim().toLocaleLowerCase();
  const haystack=[row.document,row.party,row.sku,shortDocumentNumber(row.sku),row.item,row.warehouse,row.account,row.accountCode,row.category,row.bucket].filter(Boolean).join(" ").toLocaleLowerCase();
  const cf=columnFilters;
  const rowAmount=row.amount??row.balance??row.value??row.closing??row.cost;
  const amountOk=(cf.amountMin===undefined||cf.amountMin===""||(rowAmount!==undefined&&rowAmount>=Number(cf.amountMin)))&&(cf.amountMax===undefined||cf.amountMax===""||(rowAmount!==undefined&&rowAmount<=Number(cf.amountMax)));
  return (!needle||haystack.includes(needle))
   &&(partyFilter==="all"||row.party===partyFilter)
   &&(warehouseFilter==="all"||row.warehouse===warehouseFilter)
   &&(itemFilter==="all"||row.item===itemFilter||row.sku===itemFilter)
   &&(statusFilter==="all"||row.status===statusFilter)
   &&(!cf.partyText||String(row.party||"").toLocaleLowerCase().includes(cf.partyText.toLocaleLowerCase()))
   &&(!cf.account||String(row.account||"").toLocaleLowerCase().includes(cf.account.toLocaleLowerCase()))
   &&(!cf.category||row.category===cf.category)
   &&(!cf.bucket||row.bucket===cf.bucket)
   &&(!cf.warehouse||row.warehouse===cf.warehouse)
   &&(!cf.item||String(row.item||row.sku||"").toLocaleLowerCase().includes(cf.item.toLocaleLowerCase()))
   &&(!cf.document||String(row.document||"").toLocaleLowerCase().includes(cf.document.toLocaleLowerCase()))
   &&(!cf.dueFrom||String(row.date||"")>=cf.dueFrom)
   &&(!cf.dueTo||String(row.date||"")<=cf.dueTo)
   &&amountOk;
 }),[rows,rowSearch,partyFilter,warehouseFilter,itemFilter,statusFilter,columnFilters]);
 const hasTableFilters=!!rowSearch.trim()||partyFilter!=="all"||warehouseFilter!=="all"||itemFilter!=="all"||statusFilter!=="all"||Object.values(columnFilters).some(Boolean);
 const filterKey=JSON.stringify([tableKey,rowSearch,partyFilter,warehouseFilter,itemFilter,statusFilter,columnFilters]);
 const [filteredSummaryError,setFilteredSummaryError]=useState("");
 useEffect(()=>{
  let active=true;
  setFilteredSummary(null);setFilteredSummaryError("");
  if(!isActive||!hasTableFilters||tableSummary?.key!==tableKey)return;
  const timer=window.setTimeout(async()=>{
   try{
    const scope=await getErpScope();
    if(!active)return;
    const result=await financialReports.reportTableDisplay({...reportTableArgs(scope.branchId,report,from,to,todayText,baseCurrency),
      p_ids:filtered.map(row=>row.id),p_totals_only:true});
    if(result.error)throw result.error;
    const display:any=result.data?.[0]||{};
    if(active)setFilteredSummary({key:filterKey,totals:display.totals||{},sections:display.sections||{},currencyCount:Number(display.currency_count||0)});
   }catch(e){if(active)setFilteredSummaryError(getDatabaseError(e,language));}
  },400);
  return ()=>{active=false;window.clearTimeout(timer);};
 },[isActive,hasTableFilters,tableSummary?.key,tableKey,filterKey,filtered,report,from,to,todayText,baseCurrency,language]);
 const activeTableSummary=hasTableFilters?(filteredSummary?.key===filterKey?filteredSummary:null):(tableSummary?.key===tableKey?tableSummary:null);
 const [shownRows,setShownRows]=useState(100);
 useEffect(()=>{setShownRows(100);},[report,rowSearch,partyFilter,warehouseFilter,itemFilter,statusFilter,columnFilters,reportSort,from,to]);
 const partyOptions=useMemo(()=>[...new Set(rows.map(row=>row.party).filter((value):value is string=>!!value))].sort((a,b)=>a.localeCompare(b)),[rows]);
 const warehouseOptions=useMemo(()=>[...new Set(rows.map(row=>row.warehouse).filter((value):value is string=>!!value))].sort((a,b)=>a.localeCompare(b)),[rows]);
 const statusOptions=useMemo(()=>[...new Set(rows.map(row=>row.status).filter((value):value is string=>!!value))].sort(),[rows]);
 const distinctOptions=(field:string)=>[...new Set(rows.map(row=>(row as any)[field]).filter((value):value is string=>!!value))].sort((a,b)=>a.localeCompare(b,ar?"ar":"en",{numeric:true}));
 // Dynamic per-report column filters: one box per filterable column of the
 // active report (existing party/warehouse/status selects stay as they are;
 // these complement them and feed the same filtered/exported/printable set).
 const columnFilterDefs:{field:string;label:string;kind:"select"|"text"|"amountRange"|"dateRange"}[]=
  report==="invoiceAllocations"?[{field:"partyText",label:t.party,kind:"text"},{field:"amountRange",label:t.amount,kind:"amountRange"}]
  :report==="arAging"||report==="apAging"?[{field:"bucket",label:t.bucket,kind:"select"},{field:"dueRange",label:t.dueDate,kind:"dateRange"},{field:"amountRange",label:t.amount,kind:"amountRange"}]
  :report==="financialPosition"||report==="balanceSheet"||report==="trialBalance"||report==="incomeStatement"?[{field:"account",label:t.account,kind:"text"},{field:"category",label:t.category,kind:"select"},{field:"amountRange",label:t.balance,kind:"amountRange"}]
  :report==="cashFlow"?[{field:"account",label:t.account,kind:"text"},{field:"amountRange",label:t.closing,kind:"amountRange"}]
  :report==="treasuryBalances"?[{field:"category",label:t.category,kind:"select"},{field:"account",label:t.account,kind:"text"}]
  :report==="inventory"?[{field:"item",label:t.item,kind:"text"},{field:"amountRange",label:t.value,kind:"amountRange"}]
  :report==="movementLedger"?[{field:"warehouse",label:t.warehouse,kind:"select"},{field:"category",label:t.category,kind:"select"},{field:"item",label:t.item,kind:"text"}]
  :report==="lowStock"?[{field:"warehouse",label:t.warehouse,kind:"select"},{field:"item",label:t.item,kind:"text"}]
  :report==="production"?[{field:"item",label:t.item,kind:"text"}]
  :report==="subcontracting"?[{field:"item",label:t.item,kind:"text"}]
  :report==="topCustomers"||report==="topSuppliers"?[{field:"partyText",label:t.party,kind:"text"},{field:"amountRange",label:t.amount,kind:"amountRange"}]
  :report==="topProducts"||report==="profitability"?[{field:"item",label:t.item,kind:"text"},{field:"amountRange",label:t.amount,kind:"amountRange"}]
  :report==="partyAging"?[{field:"partyText",label:t.party,kind:"text"}]
  :report==="dailyCashFlow"?[{field:"amountRange",label:t.inflow,kind:"amountRange"}]
  :report==="returns"||report==="treasury"||report==="payroll"?[{field:"category",label:t.category,kind:"select"},{field:"amountRange",label:t.amount,kind:"amountRange"}]
  :[{field:"document",label:t.document,kind:"text"},{field:"amountRange",label:t.amount,kind:"amountRange"}];
 const fmt=(n:number)=>n.toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1});
 const money=(n:number)=>fmt(n)+"\u00A0"+currencyLabel(baseCurrency,ar);
 const rowMoney=(n:number,currency?:string)=>fmt(n)+"\u00A0"+currencyLabel(currency||baseCurrency,ar);
  const moneyNode=(n:number)=><><span className={n<0?"negative-value":""}>{fmtMoneyTrimmed(n)}</span>{"\u00A0"}<span className="currency-suffix">{currencyLabel(baseCurrency,ar)}</span></>;
 const statusText=(s:string)=>s==="posted"?t.posted:s==="released"?t.released:s==="pending"?(ar?"متأخر":"Overdue"):s==="completed"?t.completed:s==="cancelled"?t.cancelled:s==="in_progress"?t.inProgress:s==="sent"?t.inProgress:s==="draft"?(ar?"مسودة":"Draft"):s==="approved"?(ar?"معتمد":"Approved"):s==="open"?(ar?"مفتوح":"Open"):s==="settled"?t.settled:s==="partial"?t.partial:s==="unpaid"?t.unpaid:"—";
 const heading=t[report];
 const asOfReport=report==="colorBalances"||report==="inventory"||report==="balanceSheet"||report==="financialPosition"||report==="arAging"||report==="apAging"||report==="partyAging"||report==="lowStock"||report==="treasuryBalances";
 const allocationMultiCurrency=report==="invoiceAllocations"&&(tableSummary?.currencyCount||0)>1;
 const metricLabels=report==="colorBalances"?[t.value,t.metric2,t.metric3,t.itemsWithStock]:report==="colorFlow"?[t.soldQty,t.consumed,t.purchased,t.netChange]:report==="financialPosition"?[t.assets,t.metric2,t.liabilitiesCat,t.equityCat]:report==="trialBalance"?[t.totalDebit,t.metric2,t.totalCredit,t.balanced]:report==="balanceSheet"?[t.assets,t.metric2,t.liabilitiesEquity,t.difference]:report==="incomeStatement"?[t.revenue,t.metric2,t.expenses,t.netProfit]:report==="cashFlow"?[t.opening,t.inflow,t.outflow,t.closing]:report==="arAging"||report==="apAging"?[t.metric1,t.metric2,t.metric3,t.overdue]:report==="inventory"?[t.value,t.metric2,t.metric3,t.itemsWithStock]:report==="production"?[t.planned,t.metric2,t.accepted,t.rejected]:report==="subcontracting"?[t.cost,t.metric2,t.rejected,t.accepted]:report==="topCustomers"||report==="topSuppliers"?[t.metric1,t.partiesCount,t.metric3,t.largestParty]:report==="topProducts"?[t.metric1,t.productsCount,t.metric3,t.largestProduct]:report==="profitability"?[t.revenue,t.metric2,t.cost,t.netProfit]:report==="partyAging"?[t.receivables,t.payables,t.partiesCount,t.balance]:report==="dailyCashFlow"?[t.inflow,t.outflow,t.netFlow,t.daysCount]:report==="lowStock"?[t.lowStock,t.quantity,t.reorderLevel,t.deficit]:report==="movementLedger"?[t.value,t.metric2,t.qtyIn,t.qtyOut]:report==="treasuryBalances"?[t.balance,t.metric2,t.cashOnly,t.banksOnly]:report==="invoiceAllocations"?[t.metric1,t.metric2,t.paid,t.outstanding]:report==="payroll"?[t.metric1,t.metric2,t.metric3,t.employeesCount]:[t.metric1,t.metric2,t.metric3,t.partiesCount];
 const metricValues=report==="colorBalances"?[moneyNode(metrics.total),String(metrics.count),moneyNode(metrics.average),String(Math.round(metrics.secondary||0))]:report==="colorFlow"?[fmt(metrics.total),fmt(metrics.average),fmt(metrics.secondary),fmt(metrics.extra||0)]:report==="financialPosition"?[moneyNode(metrics.total),String(metrics.count),moneyNode(metrics.secondary),moneyNode(metrics.extra||0)]:report==="trialBalance"?[moneyNode(metrics.total),String(metrics.count),moneyNode(metrics.secondary),moneyNode(metrics.difference||0)]:report==="balanceSheet"?[moneyNode(metrics.total),String(metrics.count),moneyNode(metrics.secondary),moneyNode(metrics.average)]:report==="incomeStatement"?[moneyNode(metrics.total),String(metrics.count),moneyNode(metrics.secondary),moneyNode(metrics.average)]:report==="cashFlow"?[moneyNode(metrics.total),moneyNode(metrics.secondary),moneyNode(metrics.average),moneyNode(metrics.extra||0)]:report==="arAging"||report==="apAging"?[moneyNode(metrics.total),String(metrics.count),moneyNode(metrics.average),moneyNode(metrics.secondary)]:report==="inventory"?[moneyNode(metrics.total),String(metrics.count),moneyNode(metrics.average),String(Math.round(metrics.secondary||0))]:report==="production"?[fmt(metrics.total),String(metrics.count),fmt(metrics.secondary),fmt(metrics.extra||0)]:report==="subcontracting"?[moneyNode(metrics.total),String(metrics.count),fmt(metrics.extra||0),fmt(metrics.secondary)]:report==="topCustomers"||report==="topSuppliers"?[moneyNode(metrics.total),String(metrics.count),moneyNode(metrics.average),moneyNode(metrics.secondary)]:report==="topProducts"?[moneyNode(metrics.total),String(metrics.count),moneyNode(metrics.average),moneyNode(metrics.secondary)]:report==="profitability"?[moneyNode(metrics.total),String(metrics.count),moneyNode(metrics.secondary),moneyNode(metrics.extra||0)]:report==="partyAging"?[moneyNode(metrics.total),moneyNode(metrics.secondary),String(metrics.count),moneyNode(metrics.average)]:report==="dailyCashFlow"?[moneyNode(metrics.total),moneyNode(metrics.secondary),moneyNode(metrics.average),String(metrics.count)]:report==="lowStock"?[fmt(metrics.total),fmt(metrics.secondary),fmt(metrics.extra||0),fmt(metrics.average)]:report==="movementLedger"?[moneyNode(metrics.total),String(metrics.count),fmt(metrics.secondary),fmt(metrics.extra||0)]:report==="treasuryBalances"?[moneyNode(metrics.total),String(metrics.count),moneyNode(metrics.secondary),moneyNode(metrics.extra||0)]:report==="invoiceAllocations"?[allocationMultiCurrency?<span>—</span>:moneyNode(metrics.total),String(metrics.count),allocationMultiCurrency?<span>—</span>:moneyNode(metrics.average),allocationMultiCurrency?<span>—</span>:moneyNode(metrics.secondary)]:report==="payroll"?[moneyNode(metrics.total),String(metrics.count),moneyNode(metrics.average),String(Math.round(metrics.secondary||0))]:[moneyNode(metrics.total),String(metrics.count),moneyNode(metrics.average),String(Math.round(metrics.secondary||0))];
 const headers=report==="colorBalances"?[t.item,t.warehouse,t.color,t.quantity,t.value]:report==="colorFlow"?[t.item,t.color,t.purchased,t.productionIn,t.soldQty,t.consumed,t.returned,t.otherAdjust,t.netChange,t.balance]:report==="invoiceAllocations"?[t.document,t.date,t.party,t.amount,t.cashPaid,t.journalPaid,t.returned,t.paid,t.outstanding,t.status]:report==="sales"||report==="purchases"?[t.document,t.date,t.party,t.amount,t.status]:report==="returns"||report==="treasury"||report==="payroll"?[t.document,t.date,t.party,t.category,t.amount,t.status]:report==="arAging"||report==="apAging"?[t.document,t.dueDate,t.party,t.amount,t.bucket]:report==="inventory"?[t.item,t.warehouse,t.quantity,t.value]:report==="production"?[t.document,t.item,t.planned,t.received,t.accepted,t.rejected,t.status]:report==="subcontracting"?[t.document,t.party,t.item,t.planned,t.received,t.accepted,t.rejected,t.cost,t.status]:report==="balanceSheet"||report==="financialPosition"?[t.account,t.category,t.balance]:report==="incomeStatement"?[t.account,t.category,t.amount]:report==="cashFlow"?[t.account,t.opening,t.inflow,t.outflow,t.closing]:report==="topCustomers"||report==="topSuppliers"?[t.party,t.docCount,t.amount]:report==="topProducts"?[t.item,t.soldQty,t.amount]:report==="profitability"?[t.item,t.soldQty,t.amount,t.cost,(ar?"الربح التقديري":"Estimated Profit"),t.profitMargin]:report==="partyAging"?[t.party,t.docCount,t.receivables,t.payables,t.balance,t.oldestDue]:report==="dailyCashFlow"?[t.date,t.inflow,t.outflow,t.netFlow]:report==="lowStock"?[t.item,t.warehouse,t.quantity,t.reorderLevel,t.deficit]:report==="movementLedger"?[t.date,t.item,t.warehouse,t.category,t.qtyIn,t.qtyOut,t.value]:report==="treasuryBalances"?[t.account,t.category,t.balance]:report==="trialBalance"?[t.account,t.debit,t.credit]:[t.account,t.debit,t.credit,t.balance];
 function dateFmt(value:string){return formatDate(value);}
 function cells(row:Row):(string|number)[]{return report==="colorBalances"?[shortDocumentNumber(row.sku||"")+" · "+(row.item||""),row.warehouse||"",row.color||"",fmt(Number(row.quantity||0)),money(Number(row.value||0))]:report==="colorFlow"?[shortDocumentNumber(row.sku||"")+" · "+(row.item||""),row.color||"",fmt(Number(row.purchased||0)),fmt(Number(row.received||0)),fmt(Number(row.sold||0)),fmt(Number(row.consumed||0)),fmt(Number(row.returned||0)),fmt(Number(row.other||0)),fmt(Number(row.net||0)),fmt(Number(row.balance||0))]:report==="invoiceAllocations"?[row.document||"",dateFmt(row.date||""),row.party||"—",rowMoney(Number(row.amount||0),row.currency),rowMoney(Number(row.cashPaid||0),row.currency),rowMoney(Number(row.journalPaid||0),row.currency),rowMoney(Number(row.returned||0),row.currency),rowMoney(Number(row.paid||0),row.currency),rowMoney(Number(row.outstanding||0),row.currency),statusText(row.status||"")]:report==="payroll"?[row.document||"",dateFmt(row.date||""),row.party||"—",row.currency||"",fmt(Number(row.amount||0)),statusText(row.status||"")]:report==="returns"||report==="treasury"?[row.document||"",dateFmt(row.date||""),row.party||"—",row.category||"",money(Number(row.amount||0)),statusText(row.status||"")]:report==="sales"||report==="purchases"?[row.document||"",dateFmt(row.date||""),row.party||"",money(Number(row.amount||0)),statusText(row.status||"")]:report==="arAging"||report==="apAging"?[row.document||"",dateFmt(row.date||""),row.party||"",money(Number(row.amount||0)),row.bucket||""]:report==="inventory"?[shortDocumentNumber(row.sku)+" · "+(row.item||""),row.warehouse||"",fmt(Number(row.quantity||0)),money(Number(row.value||0))]:report==="production"?[row.document||"",row.item||"",fmt(Number(row.planned||0)),fmt(Number(row.received||0)),fmt(Number(row.accepted||0)),fmt(Number(row.rejected||0)),statusText(row.status||"")]:report==="subcontracting"?[row.document||"",row.party||"",row.item||"",fmt(Number(row.planned||0)),fmt(Number(row.received||0)),fmt(Number(row.accepted||0)),fmt(Number(row.rejected||0)),money(Number(row.cost||0)),statusText(row.status||"")]:report==="balanceSheet"||report==="financialPosition"?[(row.accountCode||"")+" · "+(row.account||""),row.category||"",money(Number(row.balance||0))]:report==="incomeStatement"?[(row.accountCode||"")+" · "+(row.account||""),row.category||"",money(Number(row.amount||0))]:report==="cashFlow"?[(row.accountCode||"")+" · "+(row.account||""),money(Number(row.opening||0)),money(Number(row.inflow||0)),money(Number(row.outflow||0)),money(Number(row.closing||0))]:report==="topCustomers"||report==="topSuppliers"?[row.party||"",fmt(Number(row.quantity||0)),money(Number(row.amount||0))]:report==="topProducts"?[shortDocumentNumber(row.sku||"")+" · "+(row.item||""),fmt(Number(row.quantity||0)),money(Number(row.amount||0))]:report==="profitability"?[shortDocumentNumber(row.sku||"")+" · "+(row.item||""),fmt(Number(row.quantity||0)),money(Number(row.amount||0)),money(Number(row.cost||0)),money(Number(row.value||0)),row.profitMargin===undefined?"—":fmt(row.profitMargin)+" %"]:report==="partyAging"?[row.party||"",fmt(Number(row.quantity||0)),money(Number(row.inflow||0)),money(Number(row.outflow||0)),money(Number(row.balance||0)),dateFmt(row.date||"")]:report==="dailyCashFlow"?[dateFmt(row.date||""),money(Number(row.inflow||0)),money(Number(row.outflow||0)),money(Number(row.balance||0))]:report==="lowStock"?[shortDocumentNumber(row.sku||"")+" · "+(row.item||""),row.warehouse||"",fmt(Number(row.quantity||0)),fmt(Number(row.balance||0)),fmt(Number(row.value||0))]:report==="movementLedger"?[dateFmt(row.date||""),shortDocumentNumber(row.sku||"")+" · "+(row.item||""),row.warehouse||"",row.category||"",fmt(Number(row.quantity||0)),fmt(Number(row.balance||0)),money(Number(row.value||0))]:report==="treasuryBalances"?[(row.accountCode||"")+" · "+(row.account||""),row.category||"",money(Number(row.balance||0))]:report==="trialBalance"?[(row.accountCode||"")+" · "+(row.account||""),money(Number(row.debit||0)),money(Number(row.credit||0))]:[(row.accountCode||"")+" · "+(row.account||""),money(Number(row.debit||0)),money(Number(row.credit||0)),money(Number(row.balance||0))];}
 const numericReportColumns:number[]=report==="colorBalances"?[3,4]:report==="colorFlow"?[2,3,4,5,6,7,8,9]:report==="invoiceAllocations"?[3,4,5,6,7,8]:report==="sales"||report==="purchases"||report==="arAging"||report==="apAging"?[3]:report==="returns"||report==="treasury"||report==="payroll"?[4]:report==="inventory"?[2,3]:report==="production"?[2,3,4,5]:report==="subcontracting"?[3,4,5,6,7]:report==="incomeStatement"?[2]:report==="cashFlow"?[1,2,3,4]:report==="topCustomers"||report==="topSuppliers"||report==="topProducts"?[1,2]:report==="profitability"?[1,2,3,4]:report==="partyAging"?[1,2,3,4]:report==="dailyCashFlow"?[1,2,3]:report==="lowStock"?[2,3,4]:report==="movementLedger"?[4,5,6]:report==="trialBalance"?[1,2]:report==="balanceSheet"||report==="financialPosition"?[2]:report==="treasuryBalances"?[2]:[];
 function parseReportNumber(v:string|number):number|null{if(typeof v==="number")return v;const s=String(v).split(currencyLabel(baseCurrency,ar)).join("").replace(/,/g,"").trim();return /^-?\d*\.?\d+$/.test(s)?Number(s):null;}
 function reportColumnTotal(i:number){
  const fields:Partial<Record<Report,Record<number,string>>>={"invoiceAllocations":{"3":"amount","4":"cashPaid","5":"journalPaid","6":"returned","7":"paid","8":"outstanding"},"colorBalances":{"3":"quantity","4":"value"},"colorFlow":{"2":"purchased","3":"received","4":"sold","5":"consumed","6":"returned","7":"other","8":"net","9":"balance"},"sales":{"3":"amount"},"purchases":{"3":"amount"},"returns":{"4":"amount"},"treasury":{"4":"amount"},"payroll":{"4":"amount"},"arAging":{"3":"amount"},"apAging":{"3":"amount"},"inventory":{"2":"quantity","3":"value"},"production":{"2":"planned","3":"received","4":"accepted","5":"rejected"},"subcontracting":{"3":"planned","4":"received","5":"accepted","6":"rejected","7":"cost"},"balanceSheet":{"2":"balance"},"financialPosition":{"2":"balance"},"incomeStatement":{"2":"amount"},"cashFlow":{"1":"opening","2":"inflow","3":"outflow","4":"closing"},"topCustomers":{"1":"quantity","2":"amount"},"topSuppliers":{"1":"quantity","2":"amount"},"topProducts":{"1":"quantity","2":"amount"},"profitability":{"1":"quantity","2":"amount","3":"cost","4":"value"},"partyAging":{"1":"quantity","2":"inflow","3":"outflow","4":"balance"},"dailyCashFlow":{"1":"inflow","2":"outflow","3":"balance"},"lowStock":{"2":"quantity","3":"balance","4":"value"},"movementLedger":{"4":"quantity","5":"balance","6":"value"},"treasuryBalances":{"2":"balance"},"trialBalance":{"1":"debit","2":"credit"}};
  const field=fields[report]?.[i],summary=activeTableSummary;
  if(!field||!summary||(["invoiceAllocations","payroll"].includes(report)&&summary.currencyCount>1))return <span>—</span>;
  const value=summary.totals[field]||0;
  const numericOnly=report==="payroll"||report==="production"||report==="colorFlow"||(report==="colorBalances"&&i===3)||(report==="subcontracting"&&i<7)||
   (report==="inventory"&&i===2)||(report==="lowStock")||(report==="movementLedger"&&i<6)||
   (["topCustomers","topSuppliers","topProducts","profitability","partyAging"].includes(report)&&i===1);
  if(report==="invoiceAllocations")return <span className={value<0?"negative-value":""}>{rowMoney(value,(hasTableFilters?filtered:rows)[0]?.currency)}</span>;
  return numericOnly?<span className={value<0?"negative-value":""}>{fmt(value)}</span>:moneyNode(value);
 }
 const sortedFiltered=useMemo(()=>{if(!reportSort)return filtered;const idx=reportSort.index,factor=reportSort.direction==="asc"?1:-1;if(report==="invoiceAllocations"){const keys=["document","date","party","amount","cashPaid","journalPaid","returned","paid","outstanding","status"] as const;const key=keys[idx];return [...filtered].sort((a,b)=>{const av=(a as any)[key],bv=(b as any)[key];const cmp=typeof av==="number"&&typeof bv==="number"?av-bv:String(av??"").localeCompare(String(bv??""),ar?"ar":"en",{numeric:true,sensitivity:"base"});return cmp*factor;});}return [...filtered].sort((a,b)=>{const av=cells(a)[idx],bv=cells(b)[idx];const an=parseReportNumber(av??""),bn=parseReportNumber(bv??"");const cmp=an!==null&&bn!==null?an-bn:String(av??"").localeCompare(String(bv??""),ar?"ar":"en",{numeric:true,sensitivity:"base"});return cmp*factor;});},[filtered,reportSort,baseCurrency,language,report]);
 const visibleRows=useMemo(()=>sortedFiltered.slice(0,shownRows),[sortedFiltered,shownRows]);
 // Open the source document as an overlay on top of the report so closing it
 // leaves the user exactly where they were (same report, filters and scroll).
 function openSourceTarget(target:ReportSourceTarget){setDetailRow(null);setSourceTarget(target);}
 const detailSourceTarget=detailRow?resolveReportSource(report,detailRow):null;
 const renderReportRow=(row:Row)=>{const rowSource=resolveReportSource(report,row);const canOpenSource=!!rowSource;const activateRow=()=>{if(canOpenSource)openSourceTarget(rowSource!);else setDetailRow(row);};return <tr key={row.id} className="clickable-document-row report-detail-row" tabIndex={0} onClick={activateRow} onKeyDown={e=>{if(e.target!==e.currentTarget)return;if(e.key==="Enter"||e.key===" "){e.preventDefault();activateRow();}}} aria-label={(canOpenSource?t.openSourceDocument:t.rowDetails)+": "+cells(row)[0]}>{cells(row).map((v,i)=>{const isAccountCell=i===0&&(report==="trialBalance"||report==="balanceSheet"||report==="financialPosition"||report==="incomeStatement"||report==="cashFlow"||report==="treasuryBalances")&&!!row.accountCode&&row.accountCode!=="—"&&!!(row.glAccountId||row.id);const isSourceCell=i===0&&canOpenSource;return <td key={i} className={typeof v==="string"&&v.trim().startsWith("-")?"negative-value":""}>{isAccountCell?<button type="button" className="table-sort-trigger report-account-link" onClick={e=>{e.stopPropagation();void openAccountDrill(row);}} onKeyDown={e=>e.stopPropagation()}>{v}</button>:isSourceCell?<button type="button" className="table-sort-trigger report-account-link report-source-link" title={t.openSourceDocument+": "+reportSourceKindLabel(rowSource!.kind,ar)} onClick={e=>{e.stopPropagation();openSourceTarget(rowSource!);}} onKeyDown={e=>e.stopPropagation()}>{v}</button>:v}</td>;})}</tr>;};
 const incomeSection=(label:string,total:number|undefined,rows:Row[],tone:string)=>[
  <tr key={"section-"+label} className="report-section-row" style={{background:"rgba(126,139,162,.12)"}}><td colSpan={headers.length}><strong>{label}</strong></td></tr>,
  ...rows.map(renderReportRow),
  <tr key={"subtotal-"+label} className="report-section-total" style={{fontWeight:700,background:tone}}><td colSpan={headers.length}>{label}: {total===undefined?"—":moneyNode(total)}</td></tr>
 ];
 const incomeRevenueRows=sortedFiltered.filter(row=>row.category===t.revenue);
 const incomeExpenseRows=sortedFiltered.filter(row=>row.category===t.cost||row.category===t.expenses);
 const incomeRevenueTotal=activeTableSummary?.sections.revenue;
 const incomeExpenseTotal=activeTableSummary?.sections.expenses;
 function exportExcel(){
  downloadExcelFile("ms-factory-"+report+"-"+from+"-"+to,headers,sortedFiltered.map(row=>cells(row) as (string|number)[]));
 }
 return <section className="reports-page">
  <div className="company-print-header">{companyLogoUrl&&<img src={companyLogoUrl} alt={ar?"شعار الشركة":"Company logo"}/>}<strong>{t[report]}</strong><span>{from||to?dateFmt(from)+" — "+dateFmt(to):ar?"كل الفترة":"All time"}</span></div>
  <div className="module-toolbar"><div><h2>{t.title}</h2><p>{t.subtitle}</p></div><div className="catalog-actions"><button type="button" className="catalog-button report-filter-toggle" aria-expanded={filtersOpen} aria-controls="report-filter-fields" onClick={()=>setFiltersOpen(value=>!value)}>{filtersOpen?t.hideFilters:t.filters}</button><button className="catalog-button report-sidebar-toggle" onClick={toggleSidebar}>{sidebarHidden?t.showList:t.hideList}</button><button className="catalog-button" disabled={loading} onClick={()=>void load(true)}><RefreshCw size={15}/>{t.refresh}</button><button className="catalog-button primary" disabled={exportLocked} title={exportLocked?exportLockedHint:undefined} onClick={printReport}><Printer size={15}/>{t.print}</button></div></div>
  {/* Phones: the 23-report desktop sidebar becomes one grouped native select
      (same reportGroups order); the sidebar and its collapse toggle are
      hidden at ≤760px in ux-polish.css so nothing sideways-scrolls. */}
  <label className="report-mobile-picker">
    <span>{ar?"التقرير":"Report"}</span>
    <select value={report} onChange={e=>setReport(e.target.value as Report)}>
      {reportGroups.map(g=><optgroup key={g.title} label={g.title}>{g.items.map(v=><option key={v} value={v}>{t[v]}</option>)}</optgroup>)}
    </select>
  </label>
  <div className={filtersOpen?"report-filters filters-open":"report-filters"}><div className="period-filter-actions" dir="ltr"><button className="catalog-button export-excel-button" disabled={exportLocked} title={exportLocked?exportLockedHint:undefined} onClick={exportExcel}><FileSpreadsheet size={15}/>{ar?"تصدير Excel":"Export Excel"}</button><button className="catalog-button clear-filters-button" onClick={clearPeriod}>{t.clear}</button><button className={periodType==="custom"?"selected":""} onClick={()=>setPeriodType("custom")}>{ar?"تحديد الفترة":t.custom}</button><button className={periodType==="year"?"selected":""} onClick={()=>applyPeriod("year")}>{t.year}</button><button className={periodType==="month"?"selected":""} onClick={()=>applyPeriod("month")}>{t.month}</button><button className={periodType==="week"?"selected":""} onClick={()=>applyPeriod("week")}>{t.week}</button><button className={periodType==="today"?"selected":""} onClick={()=>applyPeriod("today")}>{t.today}</button></div><div className="report-filter-fields" id="report-filter-fields">{!asOfReport&&<label>{t.from}<DateInput type="date" value={from} max={to} onChange={e=>changeFrom(e.target.value)}/></label>}<label>{t.to}<DateInput type="date" value={to} min={from} onChange={e=>changeTo(e.target.value)}/></label><label>{t.branch}<input value={branchName} readOnly/></label><label className="report-filter-search">{ar?"بحث في النتائج":"Search results"}<input value={rowSearch} onChange={e=>setRowSearch(e.target.value)} placeholder={ar?"المستند أو الطرف أو الصنف أو الحساب":"Document, party, item or account"}/></label>{partyOptions.length>0&&["sales","purchases","arAging","apAging","subcontracting","returns","treasury","payroll","topCustomers","topSuppliers","partyAging","invoiceAllocations"].includes(report)&&<label>{t.party}<SearchSelect value={partyFilter==="all"?"":partyFilter} placeholder={ar?"الطرف — اكتب للبحث (فارغ = الكل)":"Party — type to search (empty = all)"} onChange={id=>setPartyFilter(id||"all")} options={partyOptions.map(value=>({id:value,name:value}))}/></label>}{warehouseOptions.length>0&&report==="inventory"&&<label>{t.warehouse}<SearchSelect value={warehouseFilter==="all"?"":warehouseFilter} placeholder={ar?"المخزن — اكتب للبحث (فارغ = الكل)":"Warehouse — type to search (empty = all)"} onChange={id=>setWarehouseFilter(id||"all")} options={warehouseOptions.map(value=>({id:value,name:value}))}/></label>}{itemOptions.length>0&&["inventory","lowStock","movementLedger","topProducts","profitability","production","subcontracting"].includes(report)&&<label>{t.item}<SearchSelect value={itemFilter==="all"?"":itemFilter} placeholder={ar?"الصنف — اكتب للبحث (فارغ = الكل)":"Item — type to search (empty = all)"} onChange={id=>setItemFilter(id||"all")} options={itemOptions.map(value=>({id:value,name:value}))}/></label>}{statusOptions.length>0&&<label>{t.status}<select value={statusFilter} onChange={e=>setStatusFilter(e.target.value)}><option value="all">{ar?"كل الحالات":"All statuses"}</option>{statusOptions.map(value=><option key={value} value={value}>{statusText(value)}</option>)}</select></label>}{columnFilterDefs.map(def=>{
   if(def.kind==="select")return <label key={def.field}>{def.label}<select value={columnFilters[def.field]||""} onChange={e=>setColumnFilters(prev=>({...prev,[def.field]:e.target.value}))}><option value="">{t.allValues}</option>{distinctOptions(def.field).map(value=><option key={value} value={value}>{def.field==="status"?statusText(value):value}</option>)}</select></label>;
   if(def.kind==="text")return <label key={def.field}>{def.label}<input value={columnFilters[def.field]||""} onChange={e=>setColumnFilters(prev=>({...prev,[def.field]:e.target.value}))}/></label>;
   if(def.kind==="amountRange")return [<label key="amountMin">{t.amountFrom}<input type="number" value={columnFilters.amountMin||""} onChange={e=>setColumnFilters(prev=>({...prev,amountMin:e.target.value}))}/></label>,<label key="amountMax">{t.amountTo}<input type="number" value={columnFilters.amountMax||""} onChange={e=>setColumnFilters(prev=>({...prev,amountMax:e.target.value}))}/></label>];
   return [<label key="dueFrom">{t.dueFromF}<DateInput type="date" value={columnFilters.dueFrom||""} onChange={e=>setColumnFilters(prev=>({...prev,dueFrom:e.target.value}))}/></label>,<label key="dueTo">{t.dueToF}<DateInput type="date" value={columnFilters.dueTo||""} onChange={e=>setColumnFilters(prev=>({...prev,dueTo:e.target.value}))}/></label>];
  })}</div></div>
  <div className={sidebarHidden?"reports-workspace reports-sidebar-hidden":"reports-workspace"}>
   <aside className="report-sidebar" aria-label={t.reportsNav}>{reportGroups.map(g=><div className="report-sidebar-group" key={g.title}><h3>{g.title}</h3>{g.items.map(v=><button key={v} className={report===v?"selected":""} onClick={()=>setReport(v)}>{t[v]}</button>)}</div>)}</aside>
   <div className="reports-workspace-main">
  <div className="module-toolbar"><div><h2>{heading}</h2><p>{branchName} · {asOfReport?(ar?"حتى تاريخ ":"As of ")+dateFmt(to||todayText):from||to?dateFmt(from)+" — "+dateFmt(to):ar?"كل الفترة":"All time"}{reportUpdatedAt>0&&<span> · {ar?"آخر تحديث":"Last updated"} {new Date(reportUpdatedAt).toLocaleTimeString(ar?"ar-EG":"en-US",{hour:"2-digit",minute:"2-digit"})}</span>}</p></div><ChartNoAxesCombined size={21} style={{color:"var(--erp-muted)"}}/></div>
  <div className="catalog-summary">{metricLabels.map((label,i)=><article key={label}><span>{label}</span><strong>{metricValues[i]}</strong></article>)}</div>
  {(report==="trialBalance"||report==="balanceSheet"||report==="financialPosition")&&<div className="notice"><span className="notice-dot"/>{report==="trialBalance"?t.balanced:t.difference}: {money(report==="trialBalance"?metrics.difference||0:metrics.average)}</div>}
  {report==="invoiceAllocations"&&<div className="notice"><span className="notice-dot"/>{t.allocationsNote}</div>}
  {(report==="sales"||report==="purchases")&&<div className="notice"><span className="notice-dot"/>{ar?"إجمالي المستندات المرحلة قبل خصم المرتجعات. صافي المبيعات بعد المرتجعات يظهر في لوحة التحكم.":"Total posted documents before returns. Net sales after returns is shown on the dashboard."}</div>}
  {report==="incomeStatement"&&<div className="notice"><span className="notice-dot"/>{ar?"أرقام قائمة الدخل من حسابات الإيراد والتكلفة في دفتر الأستاذ، وهي تختلف عن إجمالي الفواتير إذا وُجدت قيود افتتاحية أو تسويات.":"Income statement figures come from revenue and cost ledger accounts and can differ from invoice totals when opening entries or adjustments exist."}</div>}
  {error&&<div className="auth-message error" role="alert">{error}</div>}
  {drillAccount&&<div className="modal-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget&&!drillLoading)setDrillAccount(null);}}><div className="catalog-modal wide" role="dialog" aria-modal="true"><div className="document-detail-heading"><div><span className="eyebrow">{t.accountDetails}</span><h2>{drillAccount.accountCode} · {drillAccount.account}</h2><p>{from||to?dateFmt(from||"—")+" — "+dateFmt(to||"—"):(ar?"كل الفترة":"All time")}</p></div><button className="catalog-button icon-only-action" onClick={()=>setDrillAccount(null)} disabled={drillLoading} title={ar?"إغلاق":"Close"} aria-label={ar?"إغلاق":"Close"}>×</button></div>{drillLoading?<div className="empty-state">{t.loading}</div>:drillError?<div className="auth-message error">{drillError}</div>:<div className="table-wrap"><table><thead><tr><th>{t.date}</th><th>{ar?"القيد":"Journal"}</th><th>{ar?"البيان":"Description"}</th><th>{t.debit}</th><th>{t.credit}</th><th>{t.runningBalance}</th></tr></thead><tbody>{drillLines.map((line,idx)=><tr key={idx}><td>{line.journal_date?dateFmt(line.journal_date):"—"}</td><td>{line.journal_number?shortDocumentNumber(line.journal_number):"—"}</td><td>{originalNote(line.line_description)||originalNote(line.journal_description)}</td><td>{Number(line.debit||0)?fmt(Number(line.debit||0)):"—"}</td><td>{Number(line.credit||0)?fmt(Number(line.credit||0)):"—"}</td><td>{fmt(Number(line.running_balance||0))}</td></tr>)}</tbody><tfoot><tr><th>{ar?"الإجمالي":"Total"}: {drillLines.length}</th><th/><th/><th>{fmt(drillMetrics.debit)}</th><th>{fmt(drillMetrics.credit)}</th><th>{fmt(drillMetrics.balance)}</th></tr></tfoot></table>{drillLines.length===0&&<div className="empty-state">{t.empty}</div>}</div>}</div></div>}
  {detailRow&&<div className="modal-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget)setDetailRow(null);}}><div className="catalog-modal wide document-detail-modal report-row-detail-modal" role="dialog" aria-modal="true" aria-label={t.rowDetails}><div className="document-detail-heading"><div><span className="eyebrow">{t[report]} · {t.rowDetails}</span><h2>{detailRow.document||detailRow.account||detailRow.party||detailRow.item||detailRow.date||t[report]}</h2><p>{detailRow.accountCode&&detailRow.account?detailRow.accountCode+" · "+detailRow.account:(from||to?dateFmt(from||"—")+" — "+dateFmt(to||"—"):(ar?"كل الفترة":"All time"))}</p></div><button type="button" className="catalog-button" onClick={()=>setDetailRow(null)}>{t.close}</button></div><div className="document-detail-meta">{headers.map((h,i)=>{const value=cells(detailRow)[i];return <div key={h+i}><small>{h}</small><strong>{value}</strong></div>;})}</div>{detailSourceTarget&&<div className="document-detail-actions"><button type="button" className="catalog-button primary report-source-open" onClick={()=>openSourceTarget(detailSourceTarget)}><ExternalLink size={15}/>{t.openSourceDocument}</button></div>}</div></div>}
  {sourceTarget&&<ReportSourceDetail language={language} target={sourceTarget} onClose={()=>setSourceTarget(null)} onOpenInPage={onOpenSource?(target)=>{setSourceTarget(null);onOpenSource(target);}:undefined}/>}
  <div className="field-hint report-row-hint">{t.rowDetailsHint}</div>
  {filteredSummaryError&&<div className="auth-message error" role="alert">{filteredSummaryError}</div>}<div className="panel catalog-table-panel"><div className="table-wrap"><table><thead><tr>{headers.map((h,i)=><th key={h+i}><button type="button" className={`table-sort-trigger${reportSort?.index===i?" active":""}`} onClick={()=>cycleReportSort(i)} aria-label={`${h}: ${reportSort?.index===i?(reportSort.direction==="asc"?(ar?"تصاعدي":"ascending"):(ar?"تنازلي":"descending")):(ar?"فرز":"sort")}`}>{h}</button></th>)}</tr></thead><tbody>{report==="incomeStatement"?<>{incomeSection(t.revenue,incomeRevenueTotal,incomeRevenueRows,"rgba(34,197,94,.10)")}{incomeSection(t.expenses,incomeExpenseTotal,incomeExpenseRows,"rgba(239,68,68,.08)")}<tr className="report-section-total" style={{fontWeight:700,background:"rgba(59,130,246,.12)"}}><td colSpan={headers.length}>{t.netProfit}: {activeTableSummary?moneyNode(activeTableSummary.sections.net||0):"—"}</td></tr></>:visibleRows.map(renderReportRow)}</tbody>{report!=="incomeStatement"&&<tfoot><tr>{headers.map((_h,i)=>i===0?<th key={i}>{ar?"الإجمالي":"Total"}: {filtered.length}</th>:numericReportColumns.includes(i)?<th key={i}>{reportColumnTotal(i)}</th>:<th key={i}/>)}</tr></tfoot>}</table>{report!=="incomeStatement"&&visibleRows.length<filtered.length&&<div className="load-more"><button type="button" className="catalog-button" onClick={()=>setShownRows(v=>v+100)}>{ar?"عرض المزيد":"Show more"} ({visibleRows.length} / {filtered.length})</button></div>}{loading&&<div className="empty-state">{t.loading}</div>}{!loading&&!filtered.length&&<div className="empty-state">{t.empty}</div>}</div></div></div></div>
 </section>;
}
