import { currencyLabel, shortDocumentNumber, formatDate, cleanDisplayNote } from "../../lib/format";
import { useEffect, useMemo, useRef, useState } from "react";
import { useErpRealtimeRefresh } from "../../lib/realtime";
import { ChartNoAxesCombined, Printer, FileSpreadsheet, RefreshCw } from "lucide-react";
import type { Language } from "../../i18n";
import { supabase } from "../../lib/supabase";
import { getErpScope, getDatabaseError, localDateString, localDateBoundaryIso } from "../../lib/erp";
import DateInput from "../../components/DateInput";
import { downloadExcelFile } from "../../lib/export";
import SearchSelect from "../../components/SearchSelect";
import { fetchPartyBalancesMap } from "../../lib/partyBalances";

type Report="sales"|"purchases"|"returns"|"treasury"|"inventory"|"production"|"subcontracting"|"trialBalance"|"financialPosition"|"balanceSheet"|"incomeStatement"|"cashFlow"|"arAging"|"apAging"|"payroll"|"topCustomers"|"topSuppliers"|"topProducts"|"profitability"|"partyAging"|"dailyCashFlow"|"lowStock"|"movementLedger"|"treasuryBalances";
type Row={id:string;document?:string;date?:string;party?:string;amount?:number;currency?:string;status?:string;sku?:string;item?:string;warehouse?:string;quantity?:number;value?:number;planned?:number;received?:number;accepted?:number;rejected?:number;cost?:number;accountCode?:string;account?:string;category?:string;bucket?:string;debit?:number;credit?:number;balance?:number;opening?:number;inflow?:number;outflow?:number;closing?:number;glAccountId?:string};
type Metrics={total:number;count:number;average:number;secondary:number;extra?:number};
const words={
 ar:{today:"اليوم",week:"الأسبوع",month:"الشهر",year:"السنة",custom:"فترة مخصصة",clear:"مسح الفترة",title:"التقارير",subtitle:"تقارير تشغيلية ومالية مستخرجة مباشرة من المستندات والقيود وحركات المخزون المرحلة.",sales:"المبيعات",purchases:"المشتريات",returns:"المرتجعات",treasury:"الخزائن والبنوك",inventory:"المخزون",production:"التصنيع الداخلي",subcontracting:"التصنيع لدى الغير",trialBalance:"ميزان المراجعة",financialPosition:"المركز المالي",balanceSheet:"الميزانية العمومية",incomeStatement:"قائمة الدخل",cashFlow:"حركة النقدية والبنوك",payroll:"مسير الرواتب",arAging:"أعمار ديون العملاء",apAging:"أعمار ديون الموردين",dueDate:"تاريخ الاستحقاق",from:"من تاريخ",to:"حتى تاريخ",branch:"الفرع",metric1:"إجمالي القيمة",metric2:"عدد السجلات",metric3:"متوسط القيمة",metric4:"قيمة/رصيد إضافي",itemsWithStock:"أصناف لها رصيد",assets:"إجمالي الأصول",equity:"حقوق الملكية",liabilitiesEquity:"الالتزامات وحقوق الملكية",difference:"الفرق",revenue:"الإيرادات",expenses:"التكاليف والمصروفات",netProfit:"صافي الربح",opening:"رصيد أول الفترة",inflow:"مقبوضات",outflow:"مدفوعات",closing:"رصيد آخر الفترة",bucket:"شريحة التأخير",current:"حتى 30 يوم",days31:"31–60 يوم",days61:"61–90 يوم",days90:"أكثر من 90 يوم",currentProfit:"صافي ربح الفترة",overdue:"الرصيد المتأخر",category:"التصنيف",document:"المستند",date:"التاريخ",party:"الطرف",amount:"القيمة",status:"الحالة",item:"الصنف",warehouse:"المخزن",quantity:"الرصيد",value:"قيمة المخزون",planned:"المخطط",received:"المستلم",accepted:"المقبول",rejected:"المرفوض",cost:"التكلفة",account:"الحساب",debit:"مدين",credit:"دائن",balance:"الرصيد حتى التاريخ",print:"طباعة",export:"تصدير Excel",refresh:"تحديث",empty:"لا توجد بيانات في الفترة المحددة.",loading:"جارٍ استخراج التقرير من قاعدة البيانات...",error:"تعذر تحميل التقرير.",posted:"مرحل",released:"تم إصداره",pending:"متأخر",cancelled:"ملغي",open:"مفتوح",inProgress:"تحت التشغيل",completed:"مكتمل",totalDebit:"إجمالي المدين",totalCredit:"إجمالي الدائن",balanced:"الفرق بين المدين والدائن",noCurrency:"لا توجد عملة أساسية محددة",topCustomers:"أفضل العملاء",topSuppliers:"أفضل الموردين",topProducts:"أفضل الأصناف مبيعًا",profitability:"ربحية الأصناف",dailyCashFlow:"التدفق النقدي اليومي",lowStock:"أصناف تحت حد الطلب",movementLedger:"سجل حركات المخزون",partyAging:"ملخص الديون حسب الطرف",treasuryBalances:"أرصدة الحسابات النقدية",partiesCount:"عدد الأطراف",productsCount:"عدد الأصناف",largestParty:"أكبر طرف",largestProduct:"أكبر صنف",netFlow:"صافي التدفق",daysCount:"عدد الأيام",qtyIn:"كمية واردة",qtyOut:"كمية منصرفة",reorderLevel:"حد إعادة الطلب",deficit:"العجز",soldQty:"كمية مباعة",profitMargin:"هامش الربح",oldestDue:"أقدم تاريخ استحقاق",cashOnly:"الخزائن",banksOnly:"البنوك",walletsOnly:"المحافظ",docCount:"عدد المستندات",receivables:"مستحق من العملاء",payables:"مستحق للموردين",employeesCount:"عدد الموظفين",gOperational:"التشغيل والمخزون",gFinancial:"القوائم المالية والنقدية",gParties:"الأطراف والديون",reportsNav:"قائمة التقارير",assetsCat:"الأصول",liabilitiesCat:"الالتزامات",equityCat:"حقوق الملكية",hideList:"إخفاء القائمة",showList:"إظهار القائمة",accountDetails:"تفاصيل الحساب",amountFrom:"القيمة من",amountTo:"القيمة إلى",dueFromF:"الاستحقاق من",dueToF:"الاستحقاق إلى",allValues:"الكل",runningBalance:"الرصيد التراكمي في الفترة"},
 en:{today:"Today",week:"Week",month:"Month",year:"Year",custom:"Custom period",clear:"Clear filter",title:"Reports",subtitle:"Live operational and financial reports sourced from posted documents, journals and stock movements.",sales:"Sales",purchases:"Purchases",returns:"Returns",treasury:"Treasury & Banks",inventory:"Inventory",production:"In-house Production",subcontracting:"Subcontracting",trialBalance:"Trial Balance",financialPosition:"Financial Position",balanceSheet:"Balance Sheet",incomeStatement:"Income Statement",cashFlow:"Cash & Bank Flow",payroll:"Payroll",arAging:"Customer Aging",apAging:"Supplier Aging",dueDate:"Due Date",from:"From Date",to:"Through Date",branch:"Branch",metric1:"Total Value",metric2:"Records",metric3:"Average Value",metric4:"Additional Value / Balance",itemsWithStock:"Items with Stock",assets:"Total Assets",equity:"Equity",liabilitiesEquity:"Liabilities & Equity",difference:"Difference",revenue:"Revenue",expenses:"Costs & Expenses",netProfit:"Net Profit",opening:"Opening Balance",inflow:"Cash In",outflow:"Cash Out",closing:"Closing Balance",bucket:"Aging Bucket",current:"Up to 30 days",days31:"31–60 days",days61:"61–90 days",days90:"Over 90 days",currentProfit:"Current Period Earnings",overdue:"Overdue Balance",category:"Category",document:"Document",date:"Date",party:"Party",amount:"Value",status:"Status",item:"Item",warehouse:"Warehouse",quantity:"On Hand",value:"Inventory Value",planned:"Planned",received:"Received",accepted:"Accepted",rejected:"Rejected",cost:"Cost",account:"Account",debit:"Debit",credit:"Credit",balance:"Balance to Date",print:"Print",export:"Export Excel",refresh:"Refresh",empty:"No data for the selected period.",loading:"Building report from live database records...",error:"Unable to load report.",posted:"Posted",released:"Released",pending:"Pending",cancelled:"Cancelled",open:"Open",inProgress:"In Progress",completed:"Completed",totalDebit:"Total Debit",totalCredit:"Total Credit",balanced:"Debit / Credit Difference",noCurrency:"No organization base currency is configured",topCustomers:"Top Customers",topSuppliers:"Top Suppliers",topProducts:"Top Selling Products",profitability:"Product Profitability",dailyCashFlow:"Daily Cash Flow",lowStock:"Below Reorder Level",movementLedger:"Stock Movement Ledger",partyAging:"Aging Summary by Party",treasuryBalances:"Treasury Account Balances",partiesCount:"Parties",productsCount:"Products",largestParty:"Largest Party",largestProduct:"Largest Product",netFlow:"Net Flow",daysCount:"Days",qtyIn:"Qty In",qtyOut:"Qty Out",reorderLevel:"Reorder Level",deficit:"Deficit",soldQty:"Qty Sold",profitMargin:"Profit Margin",oldestDue:"Oldest Due Date",cashOnly:"Cash",banksOnly:"Banks",walletsOnly:"Wallets",docCount:"Documents",receivables:"Receivables",payables:"Payables",employeesCount:"Employees",gOperational:"Operations & Inventory",gFinancial:"Financial Statements & Cash",gParties:"Parties & Aging",reportsNav:"Reports list",assetsCat:"Assets",liabilitiesCat:"Liabilities",equityCat:"Equity",hideList:"Hide list",showList:"Show list",accountDetails:"Account details",amountFrom:"Amount from",amountTo:"Amount to",dueFromF:"Due from",dueToF:"Due to",allValues:"All",runningBalance:"Running balance in period"}
};
async function fetchByIds(table:string,selection:string,field:string,ids:string[],orderBy:string){
 if(!supabase||!ids.length)return {data:[],error:null};
 const rows:any[]=[];
 for(let i=0;i<ids.length;i+=100){const q=(supabase as any).from(table).select(selection).in(field,ids.slice(i,i+100)).order(orderBy).order("id");const page=await fetchAll(q);rows.push(...page.data);}
 return {data:rows,error:null};
}
async function fetchAll(query:any){
 const rows:any[]=[];let offset=0;
 while(true){const {data,error}=await query.range(offset,offset+999);if(error)throw error;const page=data||[];rows.push(...page);if(page.length<1000)break;offset+=1000;}
 return {data:rows,error:null};
}
export default function ReportsPage({language,isActive=true}:{language:Language;isActive?:boolean}){
 const ar=language==="ar",t=words[language];
 const movementLabel=(type:string)=>{const map:Record<string,string>={opening_balance:ar?"رصيد افتتاحي":"Opening balance",purchase_in:ar?"وارد شراء":"Purchase in",purchase:ar?"وارد شراء":"Purchase in",purchase_return:ar?"منصرف مرتجع شراء":"Purchase return out",purchase_return_out:ar?"منصرف مرتجع شراء":"Purchase return out",sales_out:ar?"منصرف بيع":"Sales out",sales:ar?"منصرف بيع":"Sales out",sales_return:ar?"وارد مرتجع بيع":"Sales return in",sales_return_in:ar?"وارد مرتجع بيع":"Sales return in",production_in:ar?"وارد إنتاج":"Production in",production_out:ar?"صرف إنتاج":"Production out",transfer_in:ar?"تحويل وارد":"Transfer in",transfer_out:ar?"تحويل منصرف":"Transfer out",stock_transfer_in:ar?"تحويل وارد":"Transfer in",stock_transfer_out:ar?"تحويل منصرف":"Transfer out",adjustment_in:ar?"تسوية وارد":"Adjustment in",adjustment_out:ar?"تسوية منصرف":"Adjustment out",stock_count_in:ar?"تسوية جرد وارد":"Count in",stock_count_out:ar?"تسوية جرد منصرف":"Count out",subcontract_in:ar?"وارد تصنيع لدى الغير":"Subcontract in",subcontract_out:ar?"صرف تصنيع لدى الغير":"Subcontract out",manual_in:ar?"إضافة يدوية":"Manual in",manual_out:ar?"صرف يدوي":"Manual out"};return map[type]||(ar?"حركة مخزون":"Stock movement");};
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
 function withDateRange(query:any,column:string){if(from)query=query.gte(column,from);if(to)query=query.lte(column,to);return query;}
 function withTimestampRange(query:any,column:string){if(from)query=query.gte(column,localDateBoundaryIso(from));if(to)query=query.lte(column,localDateBoundaryIso(to,true));return query;}
 const [rows,setRows]=useState<Row[]>([]),[metrics,setMetrics]=useState<Metrics>({total:0,count:0,average:0,secondary:0});
 const [baseCurrency,setBaseCurrency]=useState("EGP"),[branchName,setBranchName]=useState(""),[companyLogoUrl,setCompanyLogoUrl]=useState(""),[loading,setLoading]=useState(true),[error,setError]=useState("");
 const [rowSearch,setRowSearch]=useState(""),[partyFilter,setPartyFilter]=useState("all"),[warehouseFilter,setWarehouseFilter]=useState("all"),[statusFilter,setStatusFilter]=useState("all");
 const [columnFilters,setColumnFilters]=useState<Record<string,string>>({});
 const [reportSort,setReportSort]=useState<{index:number;direction:"asc"|"desc"}|null>(null);
 const [sidebarHidden,setSidebarHidden]=useState(()=>{try{return localStorage.getItem("ms-factory-reports-sidebar-hidden")==="1";}catch{return false;}});
 const [drillAccount,setDrillAccount]=useState<Row|null>(null),[drillLines,setDrillLines]=useState<any[]>([]),[drillLoading,setDrillLoading]=useState(false),[drillError,setDrillError]=useState("");
 function toggleSidebar(){setSidebarHidden(v=>{const next=!v;try{localStorage.setItem("ms-factory-reports-sidebar-hidden",next?"1":"0");}catch{}return next;});}
 function cycleReportSort(index:number){setReportSort(cur=>{if(!cur||cur.index!==index)return {index,direction:"desc"};if(cur.direction==="desc")return {index,direction:"asc"};return null;});}
 async function openAccountDrill(row:Row){
  if(!supabase){setDrillAccount(row);setDrillError(ar?"اتصال قاعدة البيانات غير مهيأ.":"Database connection is not configured.");return;}
  setDrillAccount(row);setDrillLines([]);setDrillError("");setDrillLoading(true);
  try{
   const scope=await getErpScope();
   let query=(supabase as any).from("journal_lines").select("debit,credit,description,currency_code,journals!inner(journal_number,journal_date,description,status,branch_id)").eq("journals.branch_id",scope.branchId).eq("journals.status","posted");
   if(row.accountCode&&row.accountCode!=="—")query=query.eq("account_code",row.accountCode);else query=query.eq("account_id",row.glAccountId||row.id);
   if(from)query=query.gte("journals.journal_date",from);
   if(to)query=query.lte("journals.journal_date",to);
   query=query.order("journal_date",{foreignTable:"journals",ascending:true}).order("id",{ascending:true});
   const result=await fetchAll(query);
   setDrillLines(result.data||[]);
  }catch(e){setDrillError(getDatabaseError(e,language));}
  finally{setDrillLoading(false);}
 }
 // Last computed result per (scope, report, period, language), kept for 5 minutes:
 // revisiting the same report shows the stored result instantly instead of
 // downloading and re-aggregating every document/journal/stock movement again.
 // Writes from realtime changes bypass the cache (load(true)); the stored
 // result is only ever written after a successful load (see save effect below).
 const REPORT_CACHE_TTL_MS=5*60*1000;
 const reportCacheRef=useRef(new Map<string,{rows:Row[];metrics:Metrics;baseCurrency:string;branchName:string;companyLogoUrl:string;createdAt:number}>());
 const loadedReportKeyRef=useRef("");
 const [reportUpdatedAt,setReportUpdatedAt]=useState(0);
 const reportGroups:{title:string;items:Report[]}[]=[{title:t.gOperational,items:["sales","purchases","returns","treasury","inventory","production","subcontracting","payroll","lowStock","movementLedger","topProducts","profitability"]},{title:t.gFinancial,items:["trialBalance","financialPosition","balanceSheet","incomeStatement","cashFlow","dailyCashFlow","treasuryBalances"]},{title:t.gParties,items:["topCustomers","topSuppliers","partyAging","arAging","apAging"]}];
 async function load(force=false){
  if(!supabase){setError(ar?"اتصال قاعدة البيانات غير مهيأ. تحقق من إعدادات الاتصال ثم حاول مرة أخرى.":"Database connection is not configured. Check the connection settings and try again.");setLoading(false);return;}
  setLoading(true);setError("");
  let cacheKey="";
  try{
   const scope=await getErpScope();
   cacheKey=`erp-report:${scope.userId}:${scope.organizationId}:${scope.branchId}:${report}:${from}:${to}:${language}`;
   if(!force){
    const cachedReport=reportCacheRef.current.get(cacheKey);
    if(cachedReport&&Date.now()-cachedReport.createdAt<REPORT_CACHE_TTL_MS){
     loadedReportKeyRef.current="";
     setReportUpdatedAt(cachedReport.createdAt);
     setRows(cachedReport.rows);setMetrics(cachedReport.metrics);setBaseCurrency(cachedReport.baseCurrency);setBranchName(cachedReport.branchName);setCompanyLogoUrl(cachedReport.companyLogoUrl);
     return;
    }
    if(cachedReport)reportCacheRef.current.delete(cacheKey);
   }
   const [org,branch]=await Promise.all([
    (supabase as any).from("organizations").select("base_currency,logo_path").eq("id",scope.organizationId).single(),
    supabase.from("branches").select("code,name_ar,name_en").eq("id",scope.branchId).single()
   ]);
   if(org.error)throw org.error;if(branch.error)throw branch.error;
   const currency=org.data?.base_currency||"EGP";setBaseCurrency(currency);setCompanyLogoUrl(org.data?.logo_path?supabase.storage.from("ms-factory-branding").getPublicUrl(org.data.logo_path).data.publicUrl:"");setBranchName(ar?(branch.data?.name_ar||branch.data?.code):(branch.data?.name_en||branch.data?.code));
   if(report==="sales"||report==="purchases"){
    const type=report==="sales"?"sales_invoice":"purchase_invoice";
    const [docs,parties]=await Promise.all([
     fetchAll(withDateRange(supabase.from("documents").select("id,document_number,document_date,party_id,currency_code,exchange_rate,status,header_discount_amount").eq("branch_id",scope.branchId).eq("document_type",type).eq("status","posted"),"document_date").order("document_date",{ascending:false}).order("id")),
     fetchAll(supabase.from("parties").select("id,name_ar,name_en").eq("organization_id",scope.organizationId).order("id"))
    ]);
    if(docs.error)throw docs.error;if(parties.error)throw parties.error;
    const ids=(docs.data||[]).map(x=>x.id);
    const lines=ids.length?await fetchByIds("document_lines","document_id,line_total","document_id",ids,"document_id"):{data:[],error:null};
    if(lines.error)throw lines.error;
    const totals=new Map<string,number>();for(const l of lines.data||[])totals.set(l.document_id,(totals.get(l.document_id)||0)+Number(l.line_total));
    const partyMap=new Map((parties.data||[]).map(x=>[x.id,ar?x.name_ar:(x.name_en||x.name_ar)]));
    const result=(docs.data||[]).map(x=>({id:x.id,document:shortDocumentNumber(x.document_number),date:x.document_date,party:partyMap.get(x.party_id||"")||"—",amount:Math.max(0,(totals.get(x.id)||0)-Number((x as any).header_discount_amount||0))*Number((x as any).exchange_rate||1),status:t.posted}));
    const total=result.reduce((n,x)=>n+x.amount,0);setRows(result);setMetrics({total,count:result.length,average:result.length?total/result.length:0,secondary:new Set((docs.data||[]).map((x:any)=>x.party_id).filter(Boolean)).size});
   }else if(report==="returns"){
    const [salesReturns,purchaseReturns,parties]=await Promise.all([
     fetchAll(withDateRange(supabase.from("sales_returns").select("id,return_number,return_date,party_id,total_amount,exchange_rate,status").eq("branch_id",scope.branchId).eq("status","posted"),"return_date").order("return_date",{ascending:false})),
     fetchAll(withDateRange(supabase.from("purchase_returns").select("id,return_number,return_date,party_id,total_amount,exchange_rate,status").eq("branch_id",scope.branchId).eq("status","posted"),"return_date").order("return_date",{ascending:false})),
     fetchAll(supabase.from("parties").select("id,name_ar,name_en").eq("organization_id",scope.organizationId))
    ]);
    const partyMap=new Map((parties.data||[]).map((row:any)=>[row.id,ar?row.name_ar:(row.name_en||row.name_ar)]));
    const result:Row[]=[...(salesReturns.data||[]).map((row:any)=>({id:"sales-"+row.id,document:shortDocumentNumber(row.return_number),date:row.return_date,party:partyMap.get(row.party_id)||"—",category:ar?"مرتجع مبيعات":"Sales Return",amount:Number(row.total_amount)*Number(row.exchange_rate||1),status:row.status})),...(purchaseReturns.data||[]).map((row:any)=>({id:"purchase-"+row.id,document:shortDocumentNumber(row.return_number),date:row.return_date,party:partyMap.get(row.party_id)||"—",category:ar?"مرتجع مشتريات":"Purchase Return",amount:Number(row.total_amount)*Number(row.exchange_rate||1),status:row.status}))];
    result.sort((a,b)=>String(b.date||"").localeCompare(String(a.date||"")));
    const total=result.reduce((sum,row)=>sum+Number(row.amount||0),0);setRows(result);setMetrics({total,count:result.length,average:result.length?total/result.length:0,secondary:new Set(result.map(row=>row.party).filter(Boolean)).size});
   }else if(report==="treasury"){
    const [vouchers,parties]=await Promise.all([
     fetchAll(withDateRange(supabase.from("cash_documents").select("id,document_number,document_date,document_type,party_id,payment_method,amount,exchange_rate,status").eq("branch_id",scope.branchId).eq("status","posted"),"document_date").order("document_date",{ascending:false})),
     fetchAll(supabase.from("parties").select("id,name_ar,name_en").eq("organization_id",scope.organizationId))
    ]);
    const partyMap=new Map((parties.data||[]).map((row:any)=>[row.id,ar?row.name_ar:(row.name_en||row.name_ar)]));
    const result:Row[]=(vouchers.data||[]).map((row:any)=>({id:row.id,document:shortDocumentNumber(row.document_number),date:row.document_date,party:partyMap.get(row.party_id)||"—",category:((row.document_type==="receipt"?(ar?"سند قبض":"Receipt"):row.document_type==="payment"?(ar?"سند صرف":"Payment"):row.document_type==="customer_refund"?(ar?"رد على عميل":"Customer refund"):row.document_type==="supplier_refund"?(ar?"رد إلى مورد":"Supplier refund"):(ar?"سند خزينة":"Treasury voucher"))+" · "+(row.payment_method==="cash"?(ar?"نقدي":"Cash"):row.payment_method==="check"?(ar?"شيك":"Check"):row.payment_method==="wallet"?(ar?"محفظة إلكترونية":"E-wallet"):row.payment_method==="mixed"?(ar?"مختلط":"Mixed"):(ar?"تحويل بنكي":"Bank transfer"))),amount:Number(row.amount)*Number(row.exchange_rate||1),status:row.status}));
    const total=result.reduce((sum,row)=>sum+Number(row.amount||0),0);setRows(result);setMetrics({total,count:result.length,average:result.length?total/result.length:0,secondary:new Set(result.map(row=>row.party).filter(Boolean)).size});
   }else if(report==="payroll"){
    const periods=await fetchAll(withDateRange((supabase as any).from("hr_payroll_periods").select("id,period_code,period_end,status").eq("branch_id",scope.branchId).eq("status","posted"),"period_end").order("period_end",{ascending:false}));
    const periodIds=periods.data.map((row:any)=>row.id);
    const [items,employees]=await Promise.all([
     periodIds.length?fetchByIds("hr_payroll_items","payroll_period_id,employee_id,net_salary,currency_code","payroll_period_id",periodIds,"payroll_period_id"):Promise.resolve({data:[],error:null}),
     fetchAll((supabase as any).from("hr_employees").select("id,employee_number,full_name_ar,full_name_en").eq("branch_id",scope.branchId))
    ]);
    const employeeMap=new Map(employees.data.map((row:any)=>[row.id,ar?(row.full_name_ar||row.employee_number):(row.full_name_en||row.full_name_ar||row.employee_number)]));
    const periodMap=new Map(periods.data.map((row:any)=>[row.id,row]));
    const grouped=new Map<string,{period:any;currency:string;amount:number;employees:Set<string>;names:Set<string>}>();
    for(const item of items.data){const period=periodMap.get(item.payroll_period_id);if(!period)continue;const key=item.payroll_period_id+"|"+item.currency_code;const row=grouped.get(key)||{period,currency:item.currency_code,amount:0,employees:new Set<string>(),names:new Set<string>()};row.amount+=Number(item.net_salary);row.employees.add(item.employee_id);row.names.add(String(employeeMap.get(item.employee_id)||item.employee_id));grouped.set(key,row);}
    const result:Row[]=[...grouped.entries()].map(([id,row])=>({id,document:row.period.period_code,date:row.period.period_end,party:row.names.size<=3?[...row.names].join(", "):[...row.names].slice(0,3).join(", ")+(ar?" وآخرون":" + others"),category:row.currency,amount:row.amount,currency:row.currency,status:row.period.status}));
    const total=result.filter(row=>row.currency===currency).reduce((sum,row)=>sum+Number(row.amount||0),0);setRows(result);setMetrics({total,count:periods.data.length,average:periods.data.length?total/periods.data.length:0,secondary:new Set(items.data.map((x:any)=>x.employee_id)).size});
   }else if(report==="inventory"){
     const balances=await (supabase as any).rpc("inventory_branch_balances",{p_branch_id:scope.branchId,p_as_of:localDateBoundaryIso(to||todayText,true)});
     if(balances.error)throw balances.error;
     const result:Row[]=(balances.data||[]).filter((x:any)=>Math.abs(Number(x.quantity_on_hand||0))>=0.000001).map((x:any)=>({id:x.product_id+"|"+x.warehouse_id,sku:x.sku,item:ar?x.product_name_ar:(x.product_name_en||x.product_name_ar),warehouse:ar?x.warehouse_name_ar:(x.warehouse_name_en||x.warehouse_name_ar),quantity:Number(x.quantity_on_hand||0),value:Number(x.inventory_value||0)}));
     result.sort((a,b)=>(a.sku||"").localeCompare(b.sku||""));const totalValue=result.reduce((n,x)=>n+Number(x.value||0),0);
     setRows(result);setMetrics({total:totalValue,count:result.length,average:result.length?totalValue/result.length:0,secondary:new Set(result.map(x=>x.sku).filter(Boolean)).size});
}else if(report==="production"){
    const [orders,products]=await Promise.all([
     fetchAll(withTimestampRange(supabase.from("production_orders").select("id,order_number,product_id,planned_quantity,status,created_at").eq("branch_id",scope.branchId).neq("status","draft").neq("status","cancelled"),"created_at").order("created_at",{ascending:false}).order("id")),
     supabase.from("products").select("id,sku,name_ar,name_en").eq("organization_id",scope.organizationId)
    ]);
    if(orders.error)throw orders.error;if(products.error)throw products.error;
    const ids=(orders.data||[]).map(x=>x.id);
    const receipts=ids.length?await fetchByIds("production_receipts","production_order_id,received_quantity,accepted_quantity,rejected_quantity","production_order_id",ids,"production_order_id"):{data:[],error:null};
    if(receipts.error)throw receipts.error;
    const productMap=new Map((products.data||[]).map(x=>[x.id,x]));const receiptMap=new Map<string,{received:number;accepted:number;rejected:number}>();
    for(const r of receipts.data||[]){const a=receiptMap.get(r.production_order_id)||{received:0,accepted:0,rejected:0};a.received+=Number(r.received_quantity);a.accepted+=Number(r.accepted_quantity);a.rejected+=Number(r.rejected_quantity);receiptMap.set(r.production_order_id,a);}
    const result=(orders.data||[]).map(o=>{const p=productMap.get(o.product_id),r=receiptMap.get(o.id)||{received:0,accepted:0,rejected:0};return {id:o.id,document:shortDocumentNumber(o.order_number),item:p?(ar?p.name_ar:(p.name_en||p.name_ar)):"—",planned:Number(o.planned_quantity),received:r.received,accepted:r.accepted,rejected:r.rejected,status:o.status};});
    const planned=result.reduce((n,x)=>n+Number(x.planned||0),0),accepted=result.reduce((n,x)=>n+Number(x.accepted||0),0),rejected=result.reduce((n,x)=>n+Number(x.rejected||0),0);
    setRows(result);setMetrics({total:planned,count:result.length,average:0,secondary:accepted,extra:rejected});
   }else if(report==="subcontracting"){
    const [jobs,parties,products]=await Promise.all([
     fetchAll(withTimestampRange(supabase.from("subcontract_jobs").select("id,job_number,subcontractor_id,product_id,planned_quantity,received_quantity,labor_cost,status,created_at").eq("branch_id",scope.branchId).neq("status","draft").neq("status","cancelled"),"created_at").order("created_at",{ascending:false}).order("id")),
     supabase.from("parties").select("id,name_ar,name_en").eq("organization_id",scope.organizationId),
     fetchAll(supabase.from("products").select("id,name_ar,name_en").eq("organization_id",scope.organizationId).order("id"))
    ]);
    if(jobs.error)throw jobs.error;if(parties.error)throw parties.error;if(products.error)throw products.error;
    const ids=(jobs.data||[]).map(x=>x.id);
    const [receipts,costs]=await Promise.all([
     ids.length?fetchByIds("subcontract_job_receipts","subcontract_job_id,received_quantity,accepted_quantity,rejected_quantity","subcontract_job_id",ids,"subcontract_job_id"):{data:[],error:null},
     ids.length?fetchByIds("subcontract_job_costs","subcontract_job_id,amount,exchange_rate","subcontract_job_id",ids,"subcontract_job_id"):{data:[],error:null}
    ]);
    if(receipts.error)throw receipts.error;if(costs.error)throw costs.error;
    const partyMap=new Map((parties.data||[]).map(x=>[x.id,ar?x.name_ar:(x.name_en||x.name_ar)])),productMap=new Map((products.data||[]).map(x=>[x.id,ar?x.name_ar:(x.name_en||x.name_ar)]));
    const receiptMap=new Map<string,{received:number;accepted:number;rejected:number}>();for(const r of receipts.data||[]){const a=receiptMap.get(r.subcontract_job_id)||{received:0,accepted:0,rejected:0};a.received+=Number(r.received_quantity);a.accepted+=Number(r.accepted_quantity);a.rejected+=Number(r.rejected_quantity);receiptMap.set(r.subcontract_job_id,a);}
    const costMap=new Map<string,number>();for(const x of costs.data||[])costMap.set(x.subcontract_job_id,(costMap.get(x.subcontract_job_id)||0)+Number(x.amount)*Number(x.exchange_rate));
    const result=(jobs.data||[]).map(j=>{const r=receiptMap.get(j.id)||{received:0,accepted:0,rejected:0};return {id:j.id,document:shortDocumentNumber(j.job_number),party:partyMap.get(j.subcontractor_id)||"—",item:productMap.get(j.product_id)||"—",planned:Number(j.planned_quantity),received:r.received,accepted:r.accepted,rejected:r.rejected,cost:Number(j.labor_cost)+Number(costMap.get(j.id)||0),status:j.status};});
    setRows(result);setMetrics({total:result.reduce((n,x)=>n+Number(x.cost||0),0),count:result.length,average:0,secondary:result.reduce((n,x)=>n+Number(x.accepted||0),0),extra:result.reduce((n,x)=>n+Number(x.rejected||0),0)});
   }else if(report==="topCustomers"||report==="topSuppliers"){
     const partyType=report==="topCustomers"?"sales_invoice":"purchase_invoice";
     const [partyDocs,parties]=await Promise.all([
      fetchAll(withDateRange(supabase.from("documents").select("id,document_date,party_id,exchange_rate,header_discount_amount").eq("branch_id",scope.branchId).eq("document_type",partyType).eq("status","posted"),"document_date").order("document_date",{ascending:false}).order("id")),
      fetchAll(supabase.from("parties").select("id,name_ar,name_en").eq("organization_id",scope.organizationId).order("id"))
     ]);
     if(partyDocs.error)throw partyDocs.error;if(parties.error)throw parties.error;
     const partyDocIds=(partyDocs.data||[]).map(x=>x.id);
     const partyLines=partyDocIds.length?await fetchByIds("document_lines","document_id,line_total","document_id",partyDocIds,"document_id"):{data:[],error:null};
     if(partyLines.error)throw partyLines.error;
     const partyTotals=new Map<string,number>();for(const l of partyLines.data||[])partyTotals.set(l.document_id,(partyTotals.get(l.document_id)||0)+Number(l.line_total));
     const partyNameMap=new Map((parties.data||[]).map(x=>[x.id,ar?x.name_ar:(x.name_en||x.name_ar)]));
     const partyGrouped=new Map<string,{amount:number;docs:number}>();
     for(const d of partyDocs.data||[]){const g=partyGrouped.get(d.party_id||"")||{amount:0,docs:0};g.amount+=Math.max(0,(partyTotals.get(d.id)||0)-Number((d as any).header_discount_amount||0))*Number(d.exchange_rate||1);g.docs++;partyGrouped.set(d.party_id||"",g);}
     const partyResult:Row[]=[...partyGrouped.entries()].map(([id,g])=>({id,party:partyNameMap.get(id)||"—",amount:g.amount,quantity:g.docs}));
     partyResult.sort((a,b)=>Number(b.amount||0)-Number(a.amount||0));
     const partyTotal=partyResult.reduce((n,x)=>n+Number(x.amount||0),0);
     setRows(partyResult);setMetrics({total:partyTotal,count:partyResult.length,average:partyResult.length?partyTotal/partyResult.length:0,secondary:partyResult[0]?.amount||0,extra:(partyDocs.data||[]).length});
    }else if(report==="topProducts"||report==="profitability"){
     const [salesDocs,products,valuation]=await Promise.all([
      fetchAll(withDateRange(supabase.from("documents").select("id,exchange_rate,header_discount_amount").eq("branch_id",scope.branchId).eq("document_type","sales_invoice").eq("status","posted"),"document_date").order("document_date",{ascending:false}).order("id")),
      fetchAll(supabase.from("products").select("id,sku,name_ar,name_en").eq("organization_id",scope.organizationId).order("sku")),
      supabase.from("inventory_valuation").select("product_id,quantity_on_hand,inventory_value").eq("branch_id",scope.branchId)
     ]);
     if(salesDocs.error)throw salesDocs.error;if(products.error)throw products.error;if(valuation.error)throw valuation.error;
     const salesDocIds=(salesDocs.data||[]).map(x=>x.id);
     const salesLines=salesDocIds.length?await fetchByIds("document_lines","document_id,product_id,quantity,line_total","document_id",salesDocIds,"document_id"):{data:[],error:null};
     if(salesLines.error)throw salesLines.error;
     const exchangeMap=new Map((salesDocs.data||[]).map(x=>[x.id,Number(x.exchange_rate||1)]));
     const headerDiscountMap=new Map((salesDocs.data||[]).map(x=>[x.id,Number((x as any).header_discount_amount||0)]));
     const docSubtotalMap=new Map<string,number>();for(const l of salesLines.data||[])docSubtotalMap.set(l.document_id,(docSubtotalMap.get(l.document_id)||0)+Number(l.line_total||0));
     const productMap=new Map((products.data||[]).map(x=>[x.id,x]));
     const qtyPos=new Map<string,number>(),valuePos=new Map<string,number>();
     for(const v of valuation.data||[]){const q=Number(v.quantity_on_hand||0);if(q>0){qtyPos.set(v.product_id,(qtyPos.get(v.product_id)||0)+q);valuePos.set(v.product_id,(valuePos.get(v.product_id)||0)+Number(v.inventory_value||0));}}
     const avgCostMap=new Map<string,number>();for(const [pid,q] of qtyPos)if(q>0)avgCostMap.set(pid,(valuePos.get(pid)||0)/q);
     const productGrouped=new Map<string,{qty:number;revenue:number}>();
     for(const l of salesLines.data||[]){const g=productGrouped.get(l.product_id)||{qty:0,revenue:0};const gross=Number(l.line_total||0),subtotal=docSubtotalMap.get(l.document_id)||0;g.qty+=Number(l.quantity||0);g.revenue+=Math.max(0,gross-(subtotal>0?(headerDiscountMap.get(l.document_id)||0)*gross/subtotal:0))*(exchangeMap.get(l.document_id)||1);productGrouped.set(l.product_id,g);}
     const productResultAll:Row[]=[...productGrouped.entries()].map(([id,g])=>{const p=productMap.get(id);const cost=g.qty*(avgCostMap.get(id)||0);return {id,sku:p?.sku||"",item:p?(ar?p.name_ar:(p.name_en||p.name_ar)):"—",quantity:g.qty,amount:g.revenue,cost,value:g.revenue-cost};});
     productResultAll.sort((a,b)=>Number(b.amount||0)-Number(a.amount||0));
     const productResult=report==="topProducts"?productResultAll:productResultAll.filter(x=>Number(x.cost||0)>0);
     const productTotal=productResultAll.reduce((n,x)=>n+Number(x.amount||0),0);
     const productCostTotal=productResult.reduce((n,x)=>n+Number(x.cost||0),0);
     setRows(productResult);
     if(report==="topProducts")setMetrics({total:productTotal,count:productResult.length,average:productResult.length?productTotal/productResult.length:0,secondary:productResultAll[0]?.amount||0,extra:productResultAll.reduce((n,x)=>n+Number(x.quantity||0),0)});
     else setMetrics({total:productTotal,count:productResult.length,average:productTotal-productCostTotal,secondary:productCostTotal,extra:productTotal-productCostTotal});
    }else if(report==="partyAging"){
     const partyNameMap2=new Map<string,string>();
     const grouped=new Map<string,{receivable:number;payable:number;docs:number;oldest:string;overdue:number}>();
     const asOfDate=to||todayText;
     for(const isAr of [true,false]){
      const agingType=isAr?"sales_invoice":"purchase_invoice",agingReturnTable=isAr?"sales_returns":"purchase_returns",agingReturnInvoiceField=isAr?"sales_invoice_document_id":"purchase_invoice_document_id",agingReturnIdField=isAr?"sales_return_id":"purchase_return_id";
      const [docs,parties]=await Promise.all([
       (async()=>{try{return await fetchAll(supabase.from("documents").select("id,document_number,document_date,due_date,party_id,currency_code,exchange_rate,header_discount_amount").eq("branch_id",scope.branchId).eq("document_type",agingType).eq("status","posted").lte("document_date",asOfDate).order("document_date",{ascending:false}).order("id",{ascending:false}));}catch{return await fetchAll(supabase.from("documents").select("id,document_number,document_date,party_id,currency_code,exchange_rate,header_discount_amount").eq("branch_id",scope.branchId).eq("document_type",agingType).eq("status","posted").lte("document_date",asOfDate).order("document_date",{ascending:false}).order("id",{ascending:false}));}})(),
       fetchAll(supabase.from("parties").select("id,name_ar,name_en").eq("organization_id",scope.organizationId).order("id"))
      ]);
      if(docs.error)throw docs.error;if(parties.error)throw parties.error;
      for(const p of parties.data||[])partyNameMap2.set(p.id,ar?p.name_ar:(p.name_en||p.name_ar));
      const ids=(docs.data||[]).map(x=>x.id);
      const [lines,allocations,returnDocs]=await Promise.all([
       fetchByIds("document_lines","document_id,line_total","document_id",ids,"document_id"),
       fetchByIds("cash_document_allocations","cash_document_id,invoice_document_id,allocated_amount","invoice_document_id",ids,"invoice_document_id"),
       fetchByIds(agingReturnTable,"id,"+agingReturnInvoiceField+",total_amount,status",agingReturnInvoiceField,ids,"id")
      ]);
      const returnIds=(returnDocs.data||[]).map((x:any)=>x.id);
      const returnAllocations=returnIds.length?await fetchByIds("cash_document_return_allocations","cash_document_id,sales_return_id,purchase_return_id,allocated_amount",agingReturnIdField,returnIds,agingReturnIdField):{data:[],error:null};
      const cashIds=[...new Set([...(allocations.data||[]),...(returnAllocations.data||[])].map((x:any)=>x.cash_document_id))];
      const cashDocs=cashIds.length?await fetchByIds("cash_documents","id,status","id",cashIds,"id"):{data:[],error:null};
      const postedCash=new Set((cashDocs.data||[]).filter((x:any)=>x.status==="posted").map((x:any)=>x.id));
      const totals=new Map<string,number>();for(const x of lines.data||[])totals.set(x.document_id,(totals.get(x.document_id)||0)+Number(x.line_total));for(const d of docs.data||[])totals.set(d.id,Math.max(0,(totals.get(d.id)||0)-Number((d as any).header_discount_amount||0)));
      const paid=new Map<string,number>();for(const x of allocations.data||[])if(postedCash.has(x.cash_document_id))paid.set(x.invoice_document_id,(paid.get(x.invoice_document_id)||0)+Number(x.allocated_amount));
      const returnInvoiceMap=new Map<string,string>(),returned=new Map<string,number>(),refunded=new Map<string,number>();
      for(const x of returnDocs.data||[]){if(x.status!=="posted")continue;returnInvoiceMap.set(x.id,x[agingReturnInvoiceField]);returned.set(x[agingReturnInvoiceField],(returned.get(x[agingReturnInvoiceField])||0)+Number(x.total_amount));}
      for(const x of returnAllocations.data||[])if(postedCash.has(x.cash_document_id)){const returnId=x[agingReturnIdField],invoiceId=returnInvoiceMap.get(returnId);if(invoiceId)refunded.set(invoiceId,(refunded.get(invoiceId)||0)+Number(x.allocated_amount));}
      for(const d of docs.data||[]){const remaining=Math.max(0,(totals.get(d.id)||0)-(paid.get(d.id)||0)-(returned.get(d.id)||0)+(refunded.get(d.id)||0));if(remaining<=0.005)continue;
       const dueDate=d.due_date||d.document_date;const baseAmount=remaining*Number(d.exchange_rate||1);
       const g=grouped.get(d.party_id||"")||{receivable:0,payable:0,docs:0,oldest:dueDate,overdue:0};
       if(isAr)g.receivable+=baseAmount;else g.payable+=baseAmount;
       g.docs++;if(dueDate<g.oldest)g.oldest=dueDate;if(dueDate<asOfDate)g.overdue+=baseAmount;
       grouped.set(d.party_id||"",g);}
     }
     // Party totals follow the shared party ledger (posted invoices - posted
     // vouchers - posted returns through the as-of date, organization-wide),
     // so unallocated receipts/payments and return credits count too. The
     // per-invoice loop above only supplies doc count / oldest due / overdue.
     let ledgerBalances:Map<string,number>|null=null;
     try{ledgerBalances=await fetchPartyBalancesMap({organizationId:scope.organizationId,branchId:scope.branchId,userId:scope.userId},false,supabase as any,asOfDate);}catch{ledgerBalances=null;}
     if(ledgerBalances){for(const [pid,raw] of ledgerBalances){const g=grouped.get(pid)||{receivable:0,payable:0,docs:0,oldest:"",overdue:0};g.receivable=raw>0?raw:0;g.payable=raw<0?-raw:0;grouped.set(pid,g);}for(const pid of grouped.keys()){if(!ledgerBalances.has(pid)){const g=grouped.get(pid);if(g){g.receivable=0;g.payable=0;}}}}
     const agingResult:Row[]=[...grouped.entries()].map(([id,g])=>({id,party:partyNameMap2.get(id)||"—",inflow:g.receivable,outflow:g.payable,balance:g.receivable-g.payable,quantity:g.docs,date:g.oldest,value:g.overdue})).filter(x=>Math.abs(Number(x.balance||0))>0.005||Number(x.quantity||0)>0);
     agingResult.sort((a,b)=>Math.abs(Number(b.balance||0))-Math.abs(Number(a.balance||0)));
     const recvTotal=agingResult.reduce((n,x)=>n+Number(x.inflow||0),0),payTotal=agingResult.reduce((n,x)=>n+Number(x.outflow||0),0);
     setRows(agingResult);setMetrics({total:recvTotal,count:agingResult.length,average:recvTotal-payTotal,secondary:payTotal,extra:agingResult.reduce((n,x)=>n+Number(x.value||0),0)});
    }else if(report==="dailyCashFlow"){
     const vouchers=await fetchAll(withDateRange(supabase.from("cash_documents").select("document_date,document_type,amount,exchange_rate").eq("branch_id",scope.branchId).eq("status","posted"),"document_date").order("document_date",{ascending:false}).order("id",{ascending:false}));
     if(vouchers.error)throw vouchers.error;
     const dailyGrouped=new Map<string,{inflow:number;outflow:number}>();
     for(const v of vouchers.data||[]){const g=dailyGrouped.get(v.document_date)||{inflow:0,outflow:0};const amt=Number(v.amount||0)*Number(v.exchange_rate||1);if(v.document_type==="receipt"||v.document_type==="supplier_refund")g.inflow+=amt;else g.outflow+=amt;dailyGrouped.set(v.document_date,g);}
     const dailyResult:Row[]=[...dailyGrouped.entries()].sort((a,b)=>b[0].localeCompare(a[0])).map(([date,g])=>({id:date,date,inflow:g.inflow,outflow:g.outflow,balance:g.inflow-g.outflow}));
     const inflowTotal=dailyResult.reduce((n,x)=>n+Number(x.inflow||0),0),outflowTotal=dailyResult.reduce((n,x)=>n+Number(x.outflow||0),0);
     setRows(dailyResult);setMetrics({total:inflowTotal,count:dailyResult.length,average:inflowTotal-outflowTotal,secondary:outflowTotal});
    }else if(report==="lowStock"){
     const balances=await (supabase as any).rpc("inventory_branch_balances",{p_branch_id:scope.branchId,p_as_of:localDateBoundaryIso(to||todayText,true)});
     if(balances.error)throw balances.error;
     const lowResult:Row[]=(balances.data||[]).map((x:any)=>({id:x.product_id+"|"+x.warehouse_id,sku:x.sku,item:ar?x.product_name_ar:(x.product_name_en||x.product_name_ar),warehouse:ar?x.warehouse_name_ar:(x.warehouse_name_en||x.warehouse_name_ar),quantity:Number(x.quantity_on_hand||0),balance:Number(x.reorder_level||0),value:Number(x.reorder_level||0)-Number(x.quantity_on_hand||0)})).filter((x:Row)=>Number(x.balance||0)>0&&Number(x.quantity||0)<=Number(x.balance||0));
     lowResult.sort((a,b)=>(a.sku||"").localeCompare(b.sku||""));
     const qtySum=lowResult.reduce((n,x)=>n+Number(x.quantity||0),0),reorderSum=lowResult.reduce((n,x)=>n+Number(x.balance||0),0),deficitSum=lowResult.reduce((n,x)=>n+Number(x.value||0),0);
     setRows(lowResult);setMetrics({total:lowResult.length,count:lowResult.length,average:deficitSum,secondary:qtySum,extra:reorderSum});
}else if(report==="movementLedger"){
     const [ledgerMoves,ledgerProducts,ledgerWarehouses]=await Promise.all([
      fetchAll(withDateRange(supabase.from("stock_movements").select("id,movement_date,movement_type,quantity_in,quantity_out,product_id,warehouse_id,unit_cost").eq("branch_id",scope.branchId),"movement_date").order("movement_date",{ascending:false}).order("id",{ascending:false})),
      fetchAll(supabase.from("products").select("id,sku,name_ar,name_en").eq("organization_id",scope.organizationId).order("sku")),
      fetchAll(supabase.from("warehouses").select("id,name_ar,name_en").eq("branch_id",scope.branchId).order("code"))
     ]);
     if(ledgerMoves.error)throw ledgerMoves.error;if(ledgerProducts.error)throw ledgerProducts.error;if(ledgerWarehouses.error)throw ledgerWarehouses.error;
     const ledgerProductMap=new Map((ledgerProducts.data||[]).map(x=>[x.id,x])),ledgerWarehouseMap=new Map((ledgerWarehouses.data||[]).map(x=>[x.id,x]));
     const ledgerResult:Row[]=(ledgerMoves.data||[]).map((m:any)=>{const p=ledgerProductMap.get(m.product_id),w=ledgerWarehouseMap.get(m.warehouse_id);return {id:m.id,date:m.movement_date,sku:p?.sku||"",item:p?(ar?p.name_ar:(p.name_en||p.name_ar)):"—",warehouse:w?(ar?w.name_ar:w.name_en):"",category:movementLabel(m.movement_type),quantity:Number(m.quantity_in||0),balance:Number(m.quantity_out||0),value:(Number(m.quantity_in||0)-Number(m.quantity_out||0))*Number(m.unit_cost||0)};});
     const ledgerTotal=ledgerResult.reduce((n,x)=>n+Number(x.value||0),0);
     setRows(ledgerResult);setMetrics({total:ledgerTotal,count:ledgerResult.length,average:0,secondary:ledgerResult.reduce((n,x)=>n+Number(x.quantity||0),0),extra:ledgerResult.reduce((n,x)=>n+Number(x.balance||0),0)});
    }else if(report==="treasuryBalances"){
     const [cashBoxes,bankAccounts,walletAccounts,treasuryBalances]=await Promise.all([
      fetchAll(supabase.from("cash_boxes").select("id,account_code,name_ar,name_en,gl_account_id,currency_code").eq("branch_id",scope.branchId).order("account_code")),
      fetchAll((supabase as any).from("bank_accounts").select("id,bank_code,account_name,gl_account_id,currency_code,wallet_account_id").eq("branch_id",scope.branchId).order("bank_code")),
      fetchAll((supabase as any).from("wallet_accounts").select("id,wallet_code,name_ar,name_en,gl_account_id,currency_code").eq("branch_id",scope.branchId).order("wallet_code")),
      (supabase as any).rpc("get_treasury_balances",{p_branch_id:scope.branchId})
     ]);
     if(cashBoxes.error)throw cashBoxes.error;if(bankAccounts.error)throw bankAccounts.error;if(walletAccounts.error)throw walletAccounts.error;if(treasuryBalances.error)throw treasuryBalances.error;
     const treasuryBalanceMap=new Map((treasuryBalances.data||[]).map((x:any)=>[x.account_id,Number(x.balance_base||0)]));
     const treasuryResult:Row[]=[
      ...(cashBoxes.data||[]).map((x:any)=>({id:x.id,glAccountId:x.gl_account_id,accountCode:x.account_code,account:ar?x.name_ar:(x.name_en||x.name_ar),category:t.cashOnly,balance:Number(treasuryBalanceMap.get(x.gl_account_id)||0)})),
      ...(bankAccounts.data||[]).filter((x:any)=>!x.wallet_account_id).map((x:any)=>({id:x.id,glAccountId:x.gl_account_id,accountCode:x.bank_code,account:x.account_name||"",category:t.banksOnly,balance:Number(treasuryBalanceMap.get(x.gl_account_id)||0)})),
      ...(walletAccounts.data||[]).map((x:any)=>({id:x.id,glAccountId:x.gl_account_id,accountCode:x.wallet_code,account:ar?x.name_ar:(x.name_en||x.name_ar),category:t.walletsOnly,balance:Number(treasuryBalanceMap.get(x.gl_account_id)||0)}))
     ];
     treasuryResult.sort((a,b)=>(a.accountCode||"").localeCompare(b.accountCode||""));
     const treasuryTotal=treasuryResult.reduce((n,x)=>n+Number(x.balance||0),0);
     setRows(treasuryResult);setMetrics({total:treasuryTotal,count:treasuryResult.length,average:0,secondary:treasuryResult.filter(x=>x.category===t.cashOnly).reduce((n,x)=>n+Number(x.balance||0),0),extra:treasuryResult.filter(x=>x.category===t.banksOnly).reduce((n,x)=>n+Number(x.balance||0),0)});
    }else if(report==="arAging"||report==="apAging"){
    const isAr=report==="arAging",type=isAr?"sales_invoice":"purchase_invoice";
    const returnTable=isAr?"sales_returns":"purchase_returns";
    const returnInvoiceField=isAr?"sales_invoice_document_id":"purchase_invoice_document_id";
    const returnIdField=isAr?"sales_return_id":"purchase_return_id";
    const [docs,parties]=await Promise.all([
     (async()=>{try{return await fetchAll(supabase.from("documents").select("id,document_number,document_date,due_date,party_id,currency_code,exchange_rate,header_discount_amount").eq("branch_id",scope.branchId).eq("document_type",type).eq("status","posted").lte("document_date",to||todayText).order("document_date",{ascending:false}).order("id",{ascending:false}));}catch{return await fetchAll(supabase.from("documents").select("id,document_number,document_date,party_id,currency_code,exchange_rate,header_discount_amount").eq("branch_id",scope.branchId).eq("document_type",type).eq("status","posted").lte("document_date",to||todayText).order("document_date",{ascending:false}).order("id",{ascending:false}));}})(),
     fetchAll(supabase.from("parties").select("id,name_ar,name_en").eq("organization_id",scope.organizationId).order("id"))
    ]);
    if(docs.error)throw docs.error;if(parties.error)throw parties.error;
    const ids=(docs.data||[]).map(x=>x.id);
    const [lines,allocations,returnDocs]=await Promise.all([
     fetchByIds("document_lines","document_id,line_total","document_id",ids,"document_id"),
     fetchByIds("cash_document_allocations","cash_document_id,invoice_document_id,allocated_amount","invoice_document_id",ids,"invoice_document_id"),
     fetchByIds(returnTable,"id,"+returnInvoiceField+",total_amount,status",returnInvoiceField,ids,"id")
    ]);
    const returnIds=(returnDocs.data||[]).map((x:any)=>x.id);
    const returnAllocations=returnIds.length?await fetchByIds("cash_document_return_allocations","cash_document_id,sales_return_id,purchase_return_id,allocated_amount",returnIdField,returnIds,returnIdField):{data:[],error:null};
    const cashIds=[...new Set([...(allocations.data||[]),...(returnAllocations.data||[])].map((x:any)=>x.cash_document_id))];
    const cashDocs=cashIds.length?await fetchByIds("cash_documents","id,status","id",cashIds,"id"):{data:[],error:null};
    const postedCash=new Set((cashDocs.data||[]).filter((x:any)=>x.status==="posted").map((x:any)=>x.id));
    const totals=new Map<string,number>();for(const x of lines.data||[])totals.set(x.document_id,(totals.get(x.document_id)||0)+Number(x.line_total));for(const d of docs.data||[])totals.set(d.id,Math.max(0,(totals.get(d.id)||0)-Number((d as any).header_discount_amount||0)));
    const paid=new Map<string,number>();for(const x of allocations.data||[])if(postedCash.has(x.cash_document_id))paid.set(x.invoice_document_id,(paid.get(x.invoice_document_id)||0)+Number(x.allocated_amount));
    const returnInvoiceMap=new Map<string,string>(),returned=new Map<string,number>(),refunded=new Map<string,number>();
    for(const x of returnDocs.data||[]){if(x.status!=="posted")continue;returnInvoiceMap.set(x.id,x[returnInvoiceField]);returned.set(x[returnInvoiceField],(returned.get(x[returnInvoiceField])||0)+Number(x.total_amount));}
    for(const x of returnAllocations.data||[])if(postedCash.has(x.cash_document_id)){
     const returnId=x[returnIdField],invoiceId=returnInvoiceMap.get(returnId);
     if(invoiceId)refunded.set(invoiceId,(refunded.get(invoiceId)||0)+Number(x.allocated_amount));
    }
    const partyMap=new Map((parties.data||[]).map(x=>[x.id,isAr?x.name_ar:(x.name_en||x.name_ar)]));
    const result:Row[]=[];
    for(const d of docs.data||[]){const remaining=Math.max(0,(totals.get(d.id)||0)-(paid.get(d.id)||0)-(returned.get(d.id)||0)+(refunded.get(d.id)||0));if(remaining<=0.005)continue;
     const dueDate=d.due_date||d.document_date;const age=Math.max(0,Math.floor((Date.parse(to+"T00:00:00")-Date.parse(dueDate+"T00:00:00"))/86400000));
     const bucket=age<=30?t.current:age<=60?t.days31:age<=90?t.days61:t.days90;
     result.push({id:d.id,document:shortDocumentNumber(d.document_number),date:dueDate,party:partyMap.get(d.party_id||"")||"—",amount:remaining*Number(d.exchange_rate||1),bucket,status:age>0?t.pending:t.open});
    }
    const total=result.reduce((n,x)=>n+Number(x.amount||0),0);setRows(result);setMetrics({total,count:result.length,average:result.length?total/result.length:0,secondary:result.filter(x=>x.bucket!==t.current).reduce((n,x)=>n+Number(x.amount||0),0)});
   }else if(report==="cashFlow"){
     const flow=await (supabase as any).rpc("accounting_cash_account_flow",{p_branch_id:scope.branchId,p_start_date:from||"1900-01-01",p_end_date:to||todayText});
     if(flow.error)throw flow.error;
     const result:Row[]=(flow.data||[]).filter((x:any)=>Math.abs(Number(x.closing_balance||0))+Math.abs(Number(x.cash_inflow||0))+Math.abs(Number(x.cash_outflow||0))>=0.005).map((x:any)=>({id:x.account_id,accountCode:x.account_code,account:ar?x.account_name_ar:(x.account_name_en||x.account_name_ar),opening:Number(x.opening_balance||0),inflow:Number(x.cash_inflow||0),outflow:Number(x.cash_outflow||0),closing:Number(x.closing_balance||0)}));
     setRows(result);setMetrics({total:result.reduce((n,x)=>n+Number(x.opening||0),0),count:result.length,average:result.reduce((n,x)=>n+Number(x.outflow||0),0),secondary:result.reduce((n,x)=>n+Number(x.inflow||0),0),extra:result.reduce((n,x)=>n+Number(x.closing||0),0)});
    }else if(report==="financialPosition"){
     const stmt=await supabase.rpc("accounting_financial_statement",{p_branch_id:scope.branchId,p_start_date:from||"1900-01-01",p_end_date:to||todayText,p_statement_type:"balance_sheet"});
     if(stmt.error)throw stmt.error;
     const data=(stmt.data||[]) as any[];
     const finName=(x:any)=>ar?x.account_name_ar:(x.account_name_en||x.account_name_ar);
     const result:Row[]=[];let fpAssets=0,fpLiabilities=0,fpEquity=0;
     for(const x of data){const amount=x.is_synthetic?Number(x.closing_credit||0)-Number(x.closing_debit||0):x.account_type==="asset"?Number(x.period_debit||0)-Number(x.period_credit||0):Number(x.period_credit||0)-Number(x.period_debit||0);let category="";if(x.account_type==="asset"&&!x.is_synthetic){category=t.assetsCat;fpAssets+=amount;}else if(x.account_type==="liability"){category=t.liabilitiesCat;fpLiabilities+=amount;}else{category=t.equityCat;fpEquity+=amount;}if(Math.abs(amount)<=0.005)continue;result.push({id:x.account_id||x.account_code,glAccountId:x.account_id||undefined,accountCode:x.is_synthetic?"—":x.account_code,account:x.is_synthetic?t.currentProfit:finName(x),category,debit:Math.max(amount,0),credit:Math.max(-amount,0),balance:amount});}
     result.sort((a,b)=>(a.accountCode||"").localeCompare(b.accountCode||""));
     setRows(result);setMetrics({total:fpAssets,count:result.length,average:fpAssets-(fpLiabilities+fpEquity),secondary:fpLiabilities,extra:fpEquity});
    }else{
     const statementType=report==="trialBalance"?"trial_balance":report==="balanceSheet"?"balance_sheet":"income_statement";
     const stmt=await supabase.rpc("accounting_financial_statement",{p_branch_id:scope.branchId,p_start_date:from||"1900-01-01",p_end_date:to||todayText,p_statement_type:statementType});
     if(stmt.error)throw stmt.error;
     const data=(stmt.data||[]) as any[];
     const finName=(x:any)=>ar?x.account_name_ar:(x.account_name_en||x.account_name_ar);
     if(report==="trialBalance"){
      const result:Row[]=data.map(x=>({id:x.account_id||x.account_code,accountCode:x.account_code,account:finName(x),debit:Number(x.closing_debit||0),credit:Number(x.closing_credit||0),balance:Number(x.closing_debit||0)-Number(x.closing_credit||0)}));
      result.sort((a,b)=>(a.accountCode||"").localeCompare(b.accountCode||""));
      const debit=result.reduce((n,x)=>n+Number(x.debit||0),0),credit=result.reduce((n,x)=>n+Number(x.credit||0),0);
      setRows(result);setMetrics({total:debit,count:result.length,average:0,secondary:credit});
 }else if(report==="balanceSheet"){
      const result:Row[]=[];let assets=0,liabilitiesEquity=0;
      for(const x of data){const amount=x.is_synthetic?Number(x.closing_credit||0)-Number(x.closing_debit||0):x.account_type==="asset"?Number(x.period_debit||0)-Number(x.period_credit||0):Number(x.period_credit||0)-Number(x.period_debit||0);if(x.account_type==="asset"&&!x.is_synthetic)assets+=amount;else liabilitiesEquity+=amount;if(Math.abs(amount)<=0.005)continue;result.push({id:x.account_id||x.account_code,accountCode:x.is_synthetic?"—":x.account_code,account:x.is_synthetic?t.currentProfit:finName(x),category:x.account_type==="asset"?t.assets:x.account_type==="liability"?t.liabilitiesEquity:t.equity,debit:Math.max(amount,0),credit:Math.max(-amount,0),balance:amount});}
      result.sort((a,b)=>(a.accountCode||"").localeCompare(b.accountCode||""));
      setRows(result);setMetrics({total:assets,count:result.length,average:assets-liabilitiesEquity,secondary:liabilitiesEquity});
     }else{
      const result:Row[]=[];let revenue=0,costs=0,expenses=0;
      for(const x of data){const amount=x.account_type==="revenue"?Number(x.period_credit||0)-Number(x.period_debit||0):Number(x.period_debit||0)-Number(x.period_credit||0);if(x.account_type==="revenue")revenue+=amount;else if(x.account_type==="cost_of_sales")costs+=amount;else expenses+=amount;if(Math.abs(amount)<=0.005)continue;result.push({id:x.account_id||x.account_code,accountCode:x.account_code,account:finName(x),category:x.account_type==="revenue"?t.revenue:x.account_type==="cost_of_sales"?t.cost:t.expenses,amount});}
      result.sort((a,b)=>(a.accountCode||"").localeCompare(b.accountCode||""));
      setRows(result);setMetrics({total:revenue,count:result.length,average:revenue-costs-expenses,secondary:costs+expenses});
     }
    }
loadedReportKeyRef.current=cacheKey;
   }catch(e){loadedReportKeyRef.current="";setError(getDatabaseError(e,language));setRows([]);setMetrics({total:0,count:0,average:0,secondary:0});}
  finally{setLoading(false);}
 }
 useErpRealtimeRefresh(() => { void load(true); }, ["documents","stock_movements","journals","cash_documents","cash_transfers","sales_returns","purchase_returns","production_orders","subcontract_jobs"], isActive);
 useEffect(()=>{const timer=window.setTimeout(()=>void load(),250);return ()=>window.clearTimeout(timer);},[report,from,to,language]);
 // Persist only a successfully loaded result (loadedReportKeyRef is set at the
 // end of a successful load and cleared on error/cache-hit), so an error or a
 // stale previous report can never overwrite a good cached entry.
 useEffect(()=>{
  if(loading||!loadedReportKeyRef.current)return;
  const savedAt=Date.now();
  reportCacheRef.current.set(loadedReportKeyRef.current,{rows,metrics,baseCurrency,branchName,companyLogoUrl,createdAt:savedAt});
  setReportUpdatedAt(savedAt);
 },[loading,rows,metrics,baseCurrency,branchName,companyLogoUrl]);
 useEffect(()=>{setRowSearch("");setPartyFilter("all");setWarehouseFilter("all");setStatusFilter("all");setColumnFilters({});setReportSort(null);},[report]);
 function printReport(){document.title=`MS-Factory-${report}-${from}-${to}`;window.print();}
 const filtered=useMemo(()=>rows.filter(row=>{
  const needle=rowSearch.trim().toLocaleLowerCase();
  const haystack=[row.document,row.party,row.sku,shortDocumentNumber(row.sku),row.item,row.warehouse,row.account,row.accountCode,row.category,row.bucket].filter(Boolean).join(" ").toLocaleLowerCase();
  const cf=columnFilters;
  const rowAmount=row.amount??row.balance??row.value??row.closing??row.cost;
  const amountOk=(cf.amountMin===undefined||cf.amountMin===""||(rowAmount!==undefined&&rowAmount>=Number(cf.amountMin)))&&(cf.amountMax===undefined||cf.amountMax===""||(rowAmount!==undefined&&rowAmount<=Number(cf.amountMax)));
  return (!needle||haystack.includes(needle))
   &&(partyFilter==="all"||row.party===partyFilter)
   &&(warehouseFilter==="all"||row.warehouse===warehouseFilter)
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
 }),[rows,rowSearch,partyFilter,warehouseFilter,statusFilter,columnFilters]);
 const [shownRows,setShownRows]=useState(100);
 useEffect(()=>{setShownRows(100);},[report,rowSearch,partyFilter,warehouseFilter,statusFilter,columnFilters,reportSort,from,to]);
 const partyOptions=useMemo(()=>[...new Set(rows.map(row=>row.party).filter((value):value is string=>!!value))].sort((a,b)=>a.localeCompare(b)),[rows]);
 const warehouseOptions=useMemo(()=>[...new Set(rows.map(row=>row.warehouse).filter((value):value is string=>!!value))].sort((a,b)=>a.localeCompare(b)),[rows]);
 const statusOptions=useMemo(()=>[...new Set(rows.map(row=>row.status).filter((value):value is string=>!!value))].sort(),[rows]);
 const distinctOptions=(field:string)=>[...new Set(rows.map(row=>(row as any)[field]).filter((value):value is string=>!!value))].sort((a,b)=>a.localeCompare(b,ar?"ar":"en",{numeric:true}));
 // Dynamic per-report column filters: one box per filterable column of the
 // active report (existing party/warehouse/status selects stay as they are;
 // these complement them and feed the same filtered/exported/printable set).
 const columnFilterDefs:{field:string;label:string;kind:"select"|"text"|"amountRange"|"dateRange"}[]=
  report==="arAging"||report==="apAging"?[{field:"bucket",label:t.bucket,kind:"select"},{field:"dueRange",label:t.dueDate,kind:"dateRange"},{field:"amountRange",label:t.amount,kind:"amountRange"}]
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
 const fmt=(n:number)=>n.toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:2});
 const money=(n:number)=>fmt(n)+" "+currencyLabel(baseCurrency,ar);
  const moneyNode=(n:number)=><><span className={n<0?"negative-value":""}>{fmt(n)}</span> <span className="currency-suffix">{currencyLabel(baseCurrency,ar)}</span></>;
 const statusText=(s:string)=>s==="posted"?t.posted:s==="released"?t.released:s==="pending"?(ar?"متأخر":"Overdue"):s==="completed"?t.completed:s==="cancelled"?t.cancelled:s==="in_progress"?t.inProgress:s==="sent"?t.inProgress:s==="draft"?(ar?"مسودة":"Draft"):s==="approved"?(ar?"معتمد":"Approved"):s==="open"?(ar?"مفتوح":"Open"):"—";
 const heading=t[report];
 const asOfReport=report==="inventory"||report==="balanceSheet"||report==="financialPosition"||report==="arAging"||report==="apAging"||report==="partyAging"||report==="lowStock"||report==="treasuryBalances";
 const metricLabels=report==="financialPosition"?[t.assets,t.metric2,t.liabilitiesCat,t.equityCat]:report==="trialBalance"?[t.totalDebit,t.metric2,t.totalCredit,t.balanced]:report==="balanceSheet"?[t.assets,t.metric2,t.liabilitiesEquity,t.difference]:report==="incomeStatement"?[t.revenue,t.metric2,t.expenses,t.netProfit]:report==="cashFlow"?[t.opening,t.inflow,t.outflow,t.closing]:report==="arAging"||report==="apAging"?[t.metric1,t.metric2,t.metric3,t.overdue]:report==="inventory"?[t.value,t.metric2,t.metric3,t.itemsWithStock]:report==="production"?[t.planned,t.metric2,t.accepted,t.rejected]:report==="subcontracting"?[t.cost,t.metric2,t.rejected,t.accepted]:report==="topCustomers"||report==="topSuppliers"?[t.metric1,t.partiesCount,t.metric3,t.largestParty]:report==="topProducts"?[t.metric1,t.productsCount,t.metric3,t.largestProduct]:report==="profitability"?[t.revenue,t.metric2,t.cost,t.netProfit]:report==="partyAging"?[t.receivables,t.payables,t.partiesCount,t.balance]:report==="dailyCashFlow"?[t.inflow,t.outflow,t.netFlow,t.daysCount]:report==="lowStock"?[t.lowStock,t.quantity,t.reorderLevel,t.deficit]:report==="movementLedger"?[t.value,t.metric2,t.qtyIn,t.qtyOut]:report==="treasuryBalances"?[t.balance,t.metric2,t.cashOnly,t.banksOnly]:report==="payroll"?[t.metric1,t.metric2,t.metric3,t.employeesCount]:[t.metric1,t.metric2,t.metric3,t.partiesCount];
 const metricValues=report==="financialPosition"?[moneyNode(metrics.total),String(metrics.count),moneyNode(metrics.secondary),moneyNode(metrics.extra||0)]:report==="trialBalance"?[moneyNode(metrics.total),String(metrics.count),moneyNode(metrics.secondary),moneyNode(metrics.total-metrics.secondary)]:report==="balanceSheet"?[moneyNode(metrics.total),String(metrics.count),moneyNode(metrics.secondary),moneyNode(metrics.average)]:report==="incomeStatement"?[moneyNode(metrics.total),String(metrics.count),moneyNode(metrics.secondary),moneyNode(metrics.average)]:report==="cashFlow"?[moneyNode(metrics.total),moneyNode(metrics.secondary),moneyNode(metrics.average),moneyNode(metrics.extra||0)]:report==="arAging"||report==="apAging"?[moneyNode(metrics.total),String(metrics.count),moneyNode(metrics.average),moneyNode(metrics.secondary)]:report==="inventory"?[moneyNode(metrics.total),String(metrics.count),moneyNode(metrics.average),fmt(metrics.secondary)]:report==="production"?[fmt(metrics.total),String(metrics.count),fmt(metrics.secondary),fmt(metrics.extra||0)]:report==="subcontracting"?[moneyNode(metrics.total),String(metrics.count),fmt(metrics.extra||0),fmt(metrics.secondary)]:report==="topCustomers"||report==="topSuppliers"?[moneyNode(metrics.total),String(metrics.count),moneyNode(metrics.average),moneyNode(metrics.secondary)]:report==="topProducts"?[moneyNode(metrics.total),String(metrics.count),moneyNode(metrics.average),moneyNode(metrics.secondary)]:report==="profitability"?[moneyNode(metrics.total),String(metrics.count),moneyNode(metrics.secondary),moneyNode(metrics.extra||0)]:report==="partyAging"?[moneyNode(metrics.total),moneyNode(metrics.secondary),String(metrics.count),moneyNode(metrics.average)]:report==="dailyCashFlow"?[moneyNode(metrics.total),moneyNode(metrics.secondary),moneyNode(metrics.average),String(metrics.count)]:report==="lowStock"?[fmt(metrics.total),fmt(metrics.secondary),fmt(metrics.extra||0),fmt(metrics.average)]:report==="movementLedger"?[moneyNode(metrics.total),String(metrics.count),fmt(metrics.secondary),fmt(metrics.extra||0)]:report==="treasuryBalances"?[moneyNode(metrics.total),String(metrics.count),moneyNode(metrics.secondary),moneyNode(metrics.extra||0)]:report==="payroll"?[moneyNode(metrics.total),String(metrics.count),moneyNode(metrics.average),fmt(metrics.secondary)]:[moneyNode(metrics.total),String(metrics.count),moneyNode(metrics.average),fmt(metrics.secondary)];
 const headers=report==="sales"||report==="purchases"?[t.document,t.date,t.party,t.amount,t.status]:report==="returns"||report==="treasury"||report==="payroll"?[t.document,t.date,t.party,t.category,t.amount,t.status]:report==="arAging"||report==="apAging"?[t.document,t.dueDate,t.party,t.amount,t.bucket]:report==="inventory"?[t.item,t.warehouse,t.quantity,t.value]:report==="production"?[t.document,t.item,t.planned,t.received,t.accepted,t.rejected,t.status]:report==="subcontracting"?[t.document,t.party,t.item,t.planned,t.received,t.accepted,t.rejected,t.cost,t.status]:report==="balanceSheet"||report==="financialPosition"?[t.account,t.category,t.balance]:report==="incomeStatement"?[t.account,t.category,t.amount]:report==="cashFlow"?[t.account,t.opening,t.inflow,t.outflow,t.closing]:report==="topCustomers"||report==="topSuppliers"?[t.party,t.docCount,t.amount]:report==="topProducts"?[t.item,t.soldQty,t.amount]:report==="profitability"?[t.item,t.soldQty,t.amount,t.cost,(ar?"الربح التقديري":"Estimated Profit"),t.profitMargin]:report==="partyAging"?[t.party,t.docCount,t.receivables,t.payables,t.balance,t.oldestDue]:report==="dailyCashFlow"?[t.date,t.inflow,t.outflow,t.netFlow]:report==="lowStock"?[t.item,t.warehouse,t.quantity,t.reorderLevel,t.deficit]:report==="movementLedger"?[t.date,t.item,t.warehouse,t.category,t.qtyIn,t.qtyOut,t.value]:report==="treasuryBalances"?[t.account,t.category,t.balance]:report==="trialBalance"?[t.account,t.debit,t.credit]:[t.account,t.debit,t.credit,t.balance];
 function dateFmt(value:string){return formatDate(value);}
 function cells(row:Row):(string|number)[]{return report==="payroll"?[row.document||"",dateFmt(row.date||""),row.party||"—",row.currency||"",fmt(Number(row.amount||0)),statusText(row.status||"")]:report==="returns"||report==="treasury"?[row.document||"",dateFmt(row.date||""),row.party||"—",row.category||"",money(Number(row.amount||0)),statusText(row.status||"")]:report==="sales"||report==="purchases"?[row.document||"",dateFmt(row.date||""),row.party||"",money(Number(row.amount||0)),statusText(row.status||"")]:report==="arAging"||report==="apAging"?[row.document||"",dateFmt(row.date||""),row.party||"",money(Number(row.amount||0)),row.bucket||""]:report==="inventory"?[shortDocumentNumber(row.sku)+" · "+(row.item||""),row.warehouse||"",fmt(Number(row.quantity||0)),money(Number(row.value||0))]:report==="production"?[row.document||"",row.item||"",fmt(Number(row.planned||0)),fmt(Number(row.received||0)),fmt(Number(row.accepted||0)),fmt(Number(row.rejected||0)),statusText(row.status||"")]:report==="subcontracting"?[row.document||"",row.party||"",row.item||"",fmt(Number(row.planned||0)),fmt(Number(row.received||0)),fmt(Number(row.accepted||0)),fmt(Number(row.rejected||0)),money(Number(row.cost||0)),statusText(row.status||"")]:report==="balanceSheet"||report==="financialPosition"?[(row.accountCode||"")+" · "+(row.account||""),row.category||"",money(Number(row.balance||0))]:report==="incomeStatement"?[(row.accountCode||"")+" · "+(row.account||""),row.category||"",money(Number(row.amount||0))]:report==="cashFlow"?[(row.accountCode||"")+" · "+(row.account||""),money(Number(row.opening||0)),money(Number(row.inflow||0)),money(Number(row.outflow||0)),money(Number(row.closing||0))]:report==="topCustomers"||report==="topSuppliers"?[row.party||"",fmt(Number(row.quantity||0)),money(Number(row.amount||0))]:report==="topProducts"?[shortDocumentNumber(row.sku||"")+" · "+(row.item||""),fmt(Number(row.quantity||0)),money(Number(row.amount||0))]:report==="profitability"?[shortDocumentNumber(row.sku||"")+" · "+(row.item||""),fmt(Number(row.quantity||0)),money(Number(row.amount||0)),money(Number(row.cost||0)),money(Number(row.value||0)),Number(row.amount||0)?fmt(Number(row.value||0)/Number(row.amount||1)*100)+" %":"—"]:report==="partyAging"?[row.party||"",fmt(Number(row.quantity||0)),money(Number(row.inflow||0)),money(Number(row.outflow||0)),money(Number(row.balance||0)),dateFmt(row.date||"")]:report==="dailyCashFlow"?[dateFmt(row.date||""),money(Number(row.inflow||0)),money(Number(row.outflow||0)),money(Number(row.balance||0))]:report==="lowStock"?[shortDocumentNumber(row.sku||"")+" · "+(row.item||""),row.warehouse||"",fmt(Number(row.quantity||0)),fmt(Number(row.balance||0)),fmt(Number(row.value||0))]:report==="movementLedger"?[dateFmt(row.date||""),shortDocumentNumber(row.sku||"")+" · "+(row.item||""),row.warehouse||"",row.category||"",fmt(Number(row.quantity||0)),fmt(Number(row.balance||0)),money(Number(row.value||0))]:report==="treasuryBalances"?[(row.accountCode||"")+" · "+(row.account||""),row.category||"",money(Number(row.balance||0))]:report==="trialBalance"?[(row.accountCode||"")+" · "+(row.account||""),money(Number(row.debit||0)),money(Number(row.credit||0))]:[(row.accountCode||"")+" · "+(row.account||""),money(Number(row.debit||0)),money(Number(row.credit||0)),money(Number(row.balance||0))];}
 const numericReportColumns:number[]=report==="sales"||report==="purchases"||report==="arAging"||report==="apAging"?[3]:report==="returns"||report==="treasury"||report==="payroll"?[4]:report==="inventory"?[2,3]:report==="production"?[2,3,4,5]:report==="subcontracting"?[3,4,5,6,7]:report==="incomeStatement"?[2]:report==="cashFlow"?[1,2,3,4]:report==="topCustomers"||report==="topSuppliers"||report==="topProducts"?[1,2]:report==="profitability"?[1,2,3,4]:report==="partyAging"?[1,2,3,4]:report==="dailyCashFlow"?[1,2,3]:report==="lowStock"?[2,3,4]:report==="movementLedger"?[4,5,6]:report==="trialBalance"?[1,2]:report==="balanceSheet"||report==="financialPosition"?[2]:report==="treasuryBalances"?[2]:[];
 function parseReportNumber(v:string|number):number|null{if(typeof v==="number")return v;const s=String(v).split(currencyLabel(baseCurrency,ar)).join("").replace(/,/g,"").trim();return /^-?\d*\.?\d+$/.test(s)?Number(s):null;}
 function reportColumnTotal(i:number){let sum=0,isMoney=false;for(const row of filtered){const v=cells(row)[i];if(v===undefined)continue;if(typeof v==="string"&&v.includes(currencyLabel(baseCurrency,ar)))isMoney=true;const n=parseReportNumber(v);if(n!==null)sum+=n;}return isMoney?moneyNode(sum):<span className={sum<0?"negative-value":""}>{fmt(sum)}</span>;}
 const sortedFiltered=useMemo(()=>{if(!reportSort)return filtered;const idx=reportSort.index,factor=reportSort.direction==="asc"?1:-1;return [...filtered].sort((a,b)=>{const av=cells(a)[idx],bv=cells(b)[idx];const an=parseReportNumber(av??""),bn=parseReportNumber(bv??"");const cmp=an!==null&&bn!==null?an-bn:String(av??"").localeCompare(String(bv??""),ar?"ar":"en",{numeric:true,sensitivity:"base"});return cmp*factor;});},[filtered,reportSort,baseCurrency,language]);
 const visibleRows=useMemo(()=>sortedFiltered.slice(0,shownRows),[sortedFiltered,shownRows]);
 const renderReportRow=(row:Row)=><tr key={row.id}>{cells(row).map((v,i)=>{const isAccountCell=i===0&&(report==="trialBalance"||report==="balanceSheet"||report==="financialPosition"||report==="incomeStatement"||report==="cashFlow"||report==="treasuryBalances")&&!!row.accountCode&&row.accountCode!=="—"&&!!(row.glAccountId||row.id);return <td key={i} className={typeof v==="string"&&v.trim().startsWith("-")?"negative-value":""}>{isAccountCell?<button type="button" className="table-sort-trigger report-account-link" onClick={()=>void openAccountDrill(row)}>{v}</button>:v}</td>;})}</tr>;
 const incomeSection=(label:string,total:number,rows:Row[],tone:string)=>[
  <tr key={"section-"+label} className="report-section-row" style={{background:"rgba(126,139,162,.12)"}}><td colSpan={headers.length}><strong>{label}</strong></td></tr>,
  ...rows.map(renderReportRow),
  <tr key={"subtotal-"+label} className="report-section-total" style={{fontWeight:700,background:tone}}><td colSpan={headers.length}>{label}: {moneyNode(total)}</td></tr>
 ];
 const incomeRevenueRows=sortedFiltered.filter(row=>row.category===t.revenue);
 const incomeExpenseRows=sortedFiltered.filter(row=>row.category===t.cost||row.category===t.expenses);
 const incomeRevenueTotal=incomeRevenueRows.reduce((s,r)=>s+Number(r.amount||0),0);
 const incomeExpenseTotal=incomeExpenseRows.reduce((s,r)=>s+Number(r.amount||0),0);
 function exportExcel(){
  downloadExcelFile("ms-factory-"+report+"-"+from+"-"+to,headers,sortedFiltered.map(row=>cells(row) as (string|number)[]));
 }
 return <section className="reports-page">
  <div className="company-print-header">{companyLogoUrl&&<img src={companyLogoUrl} alt={ar?"شعار الشركة":"Company logo"}/>}<strong>{t[report]}</strong><span>{from||to?dateFmt(from)+" — "+dateFmt(to):ar?"كل الفترة":"All time"}</span></div>
  <div className="module-toolbar"><div><h2>{t.title}</h2><p>{t.subtitle}</p></div><div className="catalog-actions"><button className="catalog-button" onClick={toggleSidebar}>{sidebarHidden?t.showList:t.hideList}</button><button className="catalog-button" disabled={loading} onClick={()=>void load(true)}><RefreshCw size={15}/>{t.refresh}</button><button className="catalog-button primary" onClick={printReport}><Printer size={15}/>{t.print}</button></div></div>
  <div className="report-filters"><div className="period-filter-actions" dir="ltr"><button className="catalog-button export-excel-button" onClick={exportExcel}><FileSpreadsheet size={15}/>{ar?"تصدير Excel":"Export Excel"}</button><button className="catalog-button clear-filters-button" onClick={clearPeriod}>{t.clear}</button><button className={periodType==="custom"?"selected":""} onClick={()=>setPeriodType("custom")}>{ar?"تحديد الفترة":t.custom}</button><button className={periodType==="year"?"selected":""} onClick={()=>applyPeriod("year")}>{t.year}</button><button className={periodType==="month"?"selected":""} onClick={()=>applyPeriod("month")}>{t.month}</button><button className={periodType==="week"?"selected":""} onClick={()=>applyPeriod("week")}>{t.week}</button><button className={periodType==="today"?"selected":""} onClick={()=>applyPeriod("today")}>{t.today}</button></div><div className="report-filter-fields">{!asOfReport&&<label>{t.from}<DateInput type="date" value={from} max={to} onChange={e=>changeFrom(e.target.value)}/></label>}<label>{t.to}<DateInput type="date" value={to} min={from} onChange={e=>changeTo(e.target.value)}/></label><label>{t.branch}<input value={branchName} readOnly/></label><label>{ar?"بحث في النتائج":"Search results"}<input value={rowSearch} onChange={e=>setRowSearch(e.target.value)} placeholder={ar?"المستند أو الطرف أو الصنف أو الحساب":"Document, party, item or account"}/></label>{partyOptions.length>0&&["sales","purchases","arAging","apAging","subcontracting","returns","treasury","payroll","topCustomers","topSuppliers","partyAging"].includes(report)&&<label>{t.party}<SearchSelect value={partyFilter==="all"?"":partyFilter} placeholder={ar?"الطرف — اكتب للبحث (فارغ = الكل)":"Party — type to search (empty = all)"} onChange={id=>setPartyFilter(id||"all")} options={partyOptions.map(value=>({id:value,name:value}))}/></label>}{warehouseOptions.length>0&&report==="inventory"&&<label>{t.warehouse}<SearchSelect value={warehouseFilter==="all"?"":warehouseFilter} placeholder={ar?"المخزن — اكتب للبحث (فارغ = الكل)":"Warehouse — type to search (empty = all)"} onChange={id=>setWarehouseFilter(id||"all")} options={warehouseOptions.map(value=>({id:value,name:value}))}/></label>}{statusOptions.length>0&&<label>{t.status}<select value={statusFilter} onChange={e=>setStatusFilter(e.target.value)}><option value="all">{ar?"كل الحالات":"All statuses"}</option>{statusOptions.map(value=><option key={value} value={value}>{statusText(value)}</option>)}</select></label>}{columnFilterDefs.map(def=>{
   if(def.kind==="select")return <label key={def.field}>{def.label}<select value={columnFilters[def.field]||""} onChange={e=>setColumnFilters(prev=>({...prev,[def.field]:e.target.value}))}><option value="">{t.allValues}</option>{distinctOptions(def.field).map(value=><option key={value} value={value}>{def.field==="status"?statusText(value):value}</option>)}</select></label>;
   if(def.kind==="text")return <label key={def.field}>{def.label}<input value={columnFilters[def.field]||""} onChange={e=>setColumnFilters(prev=>({...prev,[def.field]:e.target.value}))}/></label>;
   if(def.kind==="amountRange")return [<label key="amountMin">{t.amountFrom}<input type="number" value={columnFilters.amountMin||""} onChange={e=>setColumnFilters(prev=>({...prev,amountMin:e.target.value}))}/></label>,<label key="amountMax">{t.amountTo}<input type="number" value={columnFilters.amountMax||""} onChange={e=>setColumnFilters(prev=>({...prev,amountMax:e.target.value}))}/></label>];
   return [<label key="dueFrom">{t.dueFromF}<DateInput type="date" value={columnFilters.dueFrom||""} onChange={e=>setColumnFilters(prev=>({...prev,dueFrom:e.target.value}))}/></label>,<label key="dueTo">{t.dueToF}<DateInput type="date" value={columnFilters.dueTo||""} onChange={e=>setColumnFilters(prev=>({...prev,dueTo:e.target.value}))}/></label>];
  })}</div></div>
  <div className={sidebarHidden?"reports-workspace reports-sidebar-hidden":"reports-workspace"}>
   <aside className="report-sidebar" aria-label={t.reportsNav}>{reportGroups.map(g=><div className="report-sidebar-group" key={g.title}><h3>{g.title}</h3>{g.items.map(v=><button key={v} className={report===v?"selected":""} onClick={()=>setReport(v)}>{t[v]}</button>)}</div>)}</aside>
   <div className="reports-workspace-main">
  <div className="module-toolbar"><div><h2>{heading}</h2><p>{branchName} · {asOfReport?(ar?"حتى تاريخ ":"As of ")+dateFmt(to||todayText):from||to?dateFmt(from)+" — "+dateFmt(to):ar?"كل الفترة":"All time"}{reportUpdatedAt>0&&<span> · {ar?"آخر تحديث":"Last updated"} {new Date(reportUpdatedAt).toLocaleTimeString(ar?"ar-EG":"en-US",{hour:"2-digit",minute:"2-digit"})}</span>}</p></div><ChartNoAxesCombined size={21} color="#7e8ba2"/></div>
  <div className="catalog-summary">{metricLabels.map((label,i)=><article key={label}><span>{label}</span><strong>{metricValues[i]}</strong></article>)}</div>
  {(report==="trialBalance"||report==="balanceSheet"||report==="financialPosition")&&<div className="notice"><span className="notice-dot"/>{report==="trialBalance"?t.balanced:t.difference}: {money(report==="trialBalance"?metrics.total-metrics.secondary:metrics.average)}</div>}
  {error&&<div className="auth-message error" role="alert">{error}</div>}
  {drillAccount&&<div className="modal-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget&&!drillLoading)setDrillAccount(null);}}><div className="catalog-modal wide" role="dialog" aria-modal="true"><div className="document-detail-heading"><div><span className="eyebrow">{t.accountDetails}</span><h2>{drillAccount.accountCode} · {drillAccount.account}</h2><p>{from||to?dateFmt(from||"—")+" — "+dateFmt(to||"—"):(ar?"كل الفترة":"All time")}</p></div><button className="catalog-button icon-only-action" onClick={()=>setDrillAccount(null)} disabled={drillLoading} title={ar?"إغلاق":"Close"} aria-label={ar?"إغلاق":"Close"}>×</button></div>{drillLoading?<div className="empty-state">{t.loading}</div>:drillError?<div className="auth-message error">{drillError}</div>:<div className="table-wrap"><table><thead><tr><th>{t.date}</th><th>{ar?"القيد":"Journal"}</th><th>{ar?"البيان":"Description"}</th><th>{t.debit}</th><th>{t.credit}</th><th>{t.runningBalance}</th></tr></thead><tbody>{(()=>{let running=0;return drillLines.map((line,idx)=>{running+=Number(line.debit||0)-Number(line.credit||0);const j=line.journals||{};return <tr key={idx}><td>{j.journal_date?dateFmt(j.journal_date):"—"}</td><td>{j.journal_number?shortDocumentNumber(j.journal_number):"—"}</td><td>{cleanDisplayNote(line.description||j.description)||"—"}</td><td>{Number(line.debit||0)?fmt(Number(line.debit||0)):"—"}</td><td>{Number(line.credit||0)?fmt(Number(line.credit||0)):"—"}</td><td>{fmt(running)}</td></tr>;});})()}</tbody><tfoot><tr><th>{ar?"الإجمالي":"Total"}: {drillLines.length}</th><th/><th/><th>{fmt(drillLines.reduce((s,l)=>s+Number(l.debit||0),0))}</th><th>{fmt(drillLines.reduce((s,l)=>s+Number(l.credit||0),0))}</th><th>{fmt(drillLines.reduce((s,l)=>s+Number(l.debit||0)-Number(l.credit||0),0))}</th></tr></tfoot></table>{drillLines.length===0&&<div className="empty-state">{t.empty}</div>}</div>}</div></div>}
  <div className="panel catalog-table-panel"><div className="table-wrap"><table><thead><tr>{headers.map((h,i)=><th key={h+i}><button type="button" className={`table-sort-trigger${reportSort?.index===i?" active":""}`} onClick={()=>cycleReportSort(i)} aria-label={`${h}: ${reportSort?.index===i?(reportSort.direction==="asc"?(ar?"تصاعدي":"ascending"):(ar?"تنازلي":"descending")):(ar?"فرز":"sort")}`}>{h}</button></th>)}</tr></thead><tbody>{report==="incomeStatement"?<>{incomeSection(t.revenue,incomeRevenueTotal,incomeRevenueRows,"rgba(34,197,94,.10)")}{incomeSection(t.expenses,incomeExpenseTotal,incomeExpenseRows,"rgba(239,68,68,.08)")}<tr className="report-section-total" style={{fontWeight:700,background:"rgba(59,130,246,.12)"}}><td colSpan={headers.length}>{t.netProfit}: {moneyNode(incomeRevenueTotal-incomeExpenseTotal)}</td></tr></>:visibleRows.map(renderReportRow)}</tbody>{(report==="trialBalance"||report==="balanceSheet")&&<tfoot><tr><th>{ar?"الإجمالي":"Total"}</th>{report==="balanceSheet"&&<th/>}<th>{moneyNode(metrics.total)}</th><th>{moneyNode(metrics.secondary)}</th><th>{money(report==="trialBalance"?metrics.total-metrics.secondary:metrics.average)}</th></tr></tfoot>}{(report!=="trialBalance"&&report!=="balanceSheet"&&report!=="incomeStatement")&&<tfoot><tr>{headers.map((_h,i)=>i===0?<th key={i}>{ar?"الإجمالي":"Total"}: {filtered.length}</th>:numericReportColumns.includes(i)?<th key={i}>{reportColumnTotal(i)}</th>:<th key={i}/>)}</tr></tfoot>}</table>{report!=="incomeStatement"&&visibleRows.length<filtered.length&&<div className="load-more"><button type="button" className="catalog-button" onClick={()=>setShownRows(v=>v+100)}>{ar?"عرض المزيد":"Show more"} ({visibleRows.length} / {filtered.length})</button></div>}{loading&&<div className="empty-state">{t.loading}</div>}{!loading&&!filtered.length&&<div className="empty-state">{t.empty}</div>}</div></div></div></div>
 </section>;
}
