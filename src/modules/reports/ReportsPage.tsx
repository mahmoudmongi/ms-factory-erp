import { formatDate } from "../../lib/format";
import { useEffect, useMemo, useState } from "react";
import { useErpRealtimeRefresh } from "../../lib/realtime";
import { ChartNoAxesCombined, Printer, FileSpreadsheet, RefreshCw } from "lucide-react";
import type { Language } from "../../i18n";
import { supabase } from "../../lib/supabase";
import { getErpScope, getDatabaseError, localDateString, localDateBoundaryIso } from "../../lib/erp";
import DateInput from "../../components/DateInput";

type Report="sales"|"purchases"|"returns"|"treasury"|"inventory"|"production"|"subcontracting"|"trialBalance"|"balanceSheet"|"incomeStatement"|"cashFlow"|"arAging"|"apAging"|"payroll";
type Row={id:string;document?:string;date?:string;party?:string;amount?:number;currency?:string;status?:string;sku?:string;item?:string;warehouse?:string;quantity?:number;value?:number;planned?:number;received?:number;accepted?:number;rejected?:number;cost?:number;accountCode?:string;account?:string;category?:string;bucket?:string;debit?:number;credit?:number;balance?:number;opening?:number;inflow?:number;outflow?:number;closing?:number};
type Metrics={total:number;count:number;average:number;secondary:number;extra?:number};
const words={
 ar:{today:"اليوم",week:"الأسبوع",month:"الشهر",year:"السنة",custom:"فترة مخصصة",clear:"مسح الفلتر",title:"التقارير",subtitle:"تقارير تشغيلية ومالية مستخرجة مباشرة من المستندات والقيود وحركات المخزون المرحلة.",sales:"المبيعات",purchases:"المشتريات",returns:"المرتجعات",treasury:"الخزائن والبنوك",inventory:"المخزون",production:"التصنيع الداخلي",subcontracting:"التصنيع لدى الغير",trialBalance:"ميزان المراجعة",balanceSheet:"الميزانية العمومية",incomeStatement:"قائمة الدخل",cashFlow:"حركة النقدية والبنوك",payroll:"مسير الرواتب",arAging:"أعمار ديون العملاء",apAging:"أعمار ديون الموردين",dueDate:"تاريخ الاستحقاق",from:"من تاريخ",to:"حتى تاريخ",branch:"الفرع",metric1:"إجمالي القيمة",metric2:"عدد السجلات",metric3:"متوسط القيمة",metric4:"قيمة/رصيد إضافي",itemsWithStock:"أصناف لها رصيد",assets:"إجمالي الأصول",equity:"حقوق الملكية",liabilitiesEquity:"الالتزامات وحقوق الملكية",difference:"الفرق",revenue:"الإيرادات",expenses:"التكاليف والمصروفات",netProfit:"صافي الربح",opening:"رصيد أول الفترة",inflow:"مقبوضات",outflow:"مدفوعات",closing:"رصيد آخر الفترة",bucket:"شريحة التأخير",current:"حتى 30 يوم",days31:"31–60 يوم",days61:"61–90 يوم",days90:"أكثر من 90 يوم",currentProfit:"صافي ربح الفترة",overdue:"الرصيد المتأخر",category:"التصنيف",document:"المستند",date:"التاريخ",party:"الطرف",amount:"القيمة",status:"الحالة",item:"الصنف",warehouse:"المخزن",quantity:"الرصيد",value:"قيمة المخزون",planned:"المخطط",received:"المستلم",accepted:"المقبول",rejected:"المرفوض",cost:"التكلفة",account:"الحساب",debit:"مدين خلال الفترة",credit:"دائن خلال الفترة",balance:"الرصيد حتى التاريخ",print:"طباعة",export:"تصدير Excel/CSV",refresh:"تحديث",empty:"لا توجد بيانات في الفترة المحددة.",loading:"جارٍ استخراج التقرير من قاعدة البيانات...",error:"تعذر تحميل التقرير.",posted:"مرحل",released:"تم إصداره",pending:"معلق",cancelled:"ملغي",open:"مفتوح",inProgress:"تحت التشغيل",completed:"مكتمل",totalDebit:"إجمالي المدين",totalCredit:"إجمالي الدائن",balanced:"الفرق بين المدين والدائن",noCurrency:"لا توجد عملة أساسية محددة"},
 en:{today:"Today",week:"Week",month:"Month",year:"Year",custom:"Custom period",clear:"Clear filter",title:"Reports",subtitle:"Live operational and financial reports sourced from posted documents, journals and stock movements.",sales:"Sales",purchases:"Purchases",returns:"Returns",treasury:"Treasury & Banks",inventory:"Inventory",production:"In-house Production",subcontracting:"Subcontracting",trialBalance:"Trial Balance",balanceSheet:"Balance Sheet",incomeStatement:"Income Statement",cashFlow:"Cash & Bank Flow",payroll:"Payroll",arAging:"Customer Aging",apAging:"Supplier Aging",dueDate:"Due Date",from:"From Date",to:"Through Date",branch:"Branch",metric1:"Total Value",metric2:"Records",metric3:"Average Value",metric4:"Additional Value / Balance",itemsWithStock:"Items with Stock",assets:"Total Assets",equity:"Equity",liabilitiesEquity:"Liabilities & Equity",difference:"Difference",revenue:"Revenue",expenses:"Costs & Expenses",netProfit:"Net Profit",opening:"Opening Balance",inflow:"Cash In",outflow:"Cash Out",closing:"Closing Balance",bucket:"Aging Bucket",current:"Up to 30 days",days31:"31–60 days",days61:"61–90 days",days90:"Over 90 days",currentProfit:"Current Period Earnings",overdue:"Overdue Balance",category:"Category",document:"Document",date:"Date",party:"Party",amount:"Value",status:"Status",item:"Item",warehouse:"Warehouse",quantity:"On Hand",value:"Inventory Value",planned:"Planned",received:"Received",accepted:"Accepted",rejected:"Rejected",cost:"Cost",account:"Account",debit:"Period Debit",credit:"Period Credit",balance:"Balance to Date",print:"Print",export:"Export CSV",refresh:"Refresh",empty:"No data for the selected period.",loading:"Building report from live database records...",error:"Unable to load report.",posted:"Posted",released:"Released",pending:"Pending",cancelled:"Cancelled",open:"Open",inProgress:"In Progress",completed:"Completed",totalDebit:"Total Debit",totalCredit:"Total Credit",balanced:"Debit / Credit Difference",noCurrency:"No organization base currency is configured"}
};
async function fetchByIds(table:string,selection:string,field:string,ids:string[],orderBy:string){
 if(!supabase||!ids.length)return {data:[],error:null};
 const rows:any[]=[];
 for(let i=0;i<ids.length;i+=300){const q=(supabase as any).from(table).select(selection).in(field,ids.slice(i,i+300)).order(orderBy).order("id");const page=await fetchAll(q);rows.push(...page.data);}
 return {data:rows,error:null};
}
async function fetchAll(query:any){
 const rows:any[]=[];let offset=0;
 while(true){const {data,error}=await query.range(offset,offset+999);if(error)throw error;const page=data||[];rows.push(...page);if(page.length<1000)break;offset+=1000;}
 return {data:rows,error:null};
}
export default function ReportsPage({language}:{language:Language}){
 const ar=language==="ar",t=words[language];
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
 const tabs:Report[]=["sales","purchases","returns","treasury","inventory","production","subcontracting","trialBalance","balanceSheet","incomeStatement","cashFlow","arAging","apAging","payroll"];
 async function load(){
  if(!supabase){setError("Supabase is not configured");setLoading(false);return;}
  setLoading(true);setError("");
  try{
   const scope=await getErpScope();
   const [org,branch]=await Promise.all([
    (supabase as any).from("organizations").select("base_currency,logo_path").eq("id",scope.organizationId).single(),
    supabase.from("branches").select("code,name_ar,name_en").eq("id",scope.branchId).single()
   ]);
   if(org.error)throw org.error;if(branch.error)throw branch.error;
   const currency=org.data?.base_currency||"EGP";setBaseCurrency(currency);setCompanyLogoUrl(org.data?.logo_path?supabase.storage.from("ms-factory-branding").getPublicUrl(org.data.logo_path).data.publicUrl:"");setBranchName(ar?(branch.data?.name_ar||branch.data?.code):(branch.data?.name_en||branch.data?.code));
   if(report==="sales"||report==="purchases"){
    const type=report==="sales"?"sales_invoice":"purchase_invoice";
    const [docs,parties]=await Promise.all([
     fetchAll(withDateRange(supabase.from("documents").select("id,document_number,document_date,party_id,currency_code,status").eq("branch_id",scope.branchId).eq("document_type",type).eq("status","posted"),"document_date").order("document_date",{ascending:false}).order("id")),
     fetchAll(supabase.from("parties").select("id,name_ar,name_en").eq("organization_id",scope.organizationId).order("id"))
    ]);
    if(docs.error)throw docs.error;if(parties.error)throw parties.error;
    const ids=(docs.data||[]).map(x=>x.id);
    const lines=ids.length?await fetchByIds("document_lines","document_id,line_total","document_id",ids,"document_id"):{data:[],error:null};
    if(lines.error)throw lines.error;
    const totals=new Map<string,number>();for(const l of lines.data||[])totals.set(l.document_id,(totals.get(l.document_id)||0)+Number(l.line_total));
    const partyMap=new Map((parties.data||[]).map(x=>[x.id,ar?x.name_ar:(x.name_en||x.name_ar)]));
    const result=(docs.data||[]).map(x=>({id:x.id,document:x.document_number,date:x.document_date,party:partyMap.get(x.party_id||"")||"—",amount:totals.get(x.id)||0,status:t.posted}));
    const total=result.reduce((n,x)=>n+x.amount,0);setRows(result);setMetrics({total,count:result.length,average:result.length?total/result.length:0,secondary:0});
   }else if(report==="returns"){
    const [salesReturns,purchaseReturns,parties]=await Promise.all([
     fetchAll(withDateRange(supabase.from("sales_returns").select("id,return_number,return_date,party_id,total_amount,exchange_rate,status").eq("branch_id",scope.branchId),"return_date").order("return_date",{ascending:false})),
     fetchAll(withDateRange(supabase.from("purchase_returns").select("id,return_number,return_date,party_id,total_amount,exchange_rate,status").eq("branch_id",scope.branchId),"return_date").order("return_date",{ascending:false})),
     fetchAll(supabase.from("parties").select("id,name_ar,name_en").eq("organization_id",scope.organizationId))
    ]);
    const partyMap=new Map((parties.data||[]).map((row:any)=>[row.id,ar?row.name_ar:(row.name_en||row.name_ar)]));
    const result:Row[]=[...(salesReturns.data||[]).map((row:any)=>({id:"sales-"+row.id,document:row.return_number,date:row.return_date,party:partyMap.get(row.party_id)||"—",category:ar?"مرتجع مبيعات":"Sales Return",amount:Number(row.total_amount)*Number(row.exchange_rate||1),status:row.status})),...(purchaseReturns.data||[]).map((row:any)=>({id:"purchase-"+row.id,document:row.return_number,date:row.return_date,party:partyMap.get(row.party_id)||"—",category:ar?"مرتجع مشتريات":"Purchase Return",amount:Number(row.total_amount)*Number(row.exchange_rate||1),status:row.status}))];
    result.sort((a,b)=>String(b.date||"").localeCompare(String(a.date||"")));
    const total=result.reduce((sum,row)=>sum+Number(row.amount||0),0);setRows(result);setMetrics({total,count:result.length,average:result.length?total/result.length:0,secondary:0});
   }else if(report==="treasury"){
    const [vouchers,parties]=await Promise.all([
     fetchAll(withDateRange(supabase.from("cash_documents").select("id,document_number,document_date,document_type,party_id,payment_method,amount,exchange_rate,status").eq("branch_id",scope.branchId).eq("status","posted"),"document_date").order("document_date",{ascending:false})),
     fetchAll(supabase.from("parties").select("id,name_ar,name_en").eq("organization_id",scope.organizationId))
    ]);
    const partyMap=new Map((parties.data||[]).map((row:any)=>[row.id,ar?row.name_ar:(row.name_en||row.name_ar)]));
    const result:Row[]=(vouchers.data||[]).map((row:any)=>({id:row.id,document:row.document_number,date:row.document_date,party:partyMap.get(row.party_id)||"—",category:(row.document_type||"")+" · "+(row.payment_method||""),amount:Number(row.amount)*Number(row.exchange_rate||1),status:row.status}));
    const total=result.reduce((sum,row)=>sum+Number(row.amount||0),0);setRows(result);setMetrics({total,count:result.length,average:result.length?total/result.length:0,secondary:0});
   }else if(report==="payroll"){
    const periods=await fetchAll(withDateRange((supabase as any).from("hr_payroll_periods").select("id,period_code,period_end,status").eq("branch_id",scope.branchId),"period_end").order("period_end",{ascending:false}));
    const periodIds=periods.data.map((row:any)=>row.id);
    const [items,employees]=await Promise.all([
     periodIds.length?fetchAll((supabase as any).from("hr_payroll_items").select("payroll_period_id,employee_id,net_salary,currency_code").in("payroll_period_id",periodIds)):Promise.resolve({data:[],error:null}),
     fetchAll((supabase as any).from("hr_employees").select("id,employee_number,full_name_ar,full_name_en").eq("branch_id",scope.branchId))
    ]);
    const employeeMap=new Map(employees.data.map((row:any)=>[row.id,ar?(row.full_name_ar||row.employee_number):(row.full_name_en||row.full_name_ar||row.employee_number)]));
    const periodMap=new Map(periods.data.map((row:any)=>[row.id,row]));
    const grouped=new Map<string,{period:any;currency:string;amount:number;employees:Set<string>;names:Set<string>}>();
    for(const item of items.data){const period=periodMap.get(item.payroll_period_id);if(!period)continue;const key=item.payroll_period_id+"|"+item.currency_code;const row=grouped.get(key)||{period,currency:item.currency_code,amount:0,employees:new Set<string>(),names:new Set<string>()};row.amount+=Number(item.net_salary);row.employees.add(item.employee_id);row.names.add(String(employeeMap.get(item.employee_id)||item.employee_id));grouped.set(key,row);}
    const result:Row[]=[...grouped.entries()].map(([id,row])=>({id,document:row.period.period_code,date:row.period.period_end,party:row.names.size<=3?[...row.names].join(", "):[...row.names].slice(0,3).join(", ")+(ar?" وآخرون":" + others"),category:row.currency,amount:row.amount,currency:row.currency,status:row.period.status}));
    const total=result.filter(row=>row.currency===currency).reduce((sum,row)=>sum+Number(row.amount||0),0);setRows(result);setMetrics({total,count:periods.data.length,average:periods.data.length?total/periods.data.length:0,secondary:result.length});
   }else if(report==="inventory"){
    const [moves,products,warehouses]=await Promise.all([
     fetchAll(supabase.from("stock_movements").select("product_id,warehouse_id,movement_date,quantity_in,quantity_out,unit_cost").eq("branch_id",scope.branchId).lte("movement_date",localDateBoundaryIso(to||todayText,true)).order("movement_date",{ascending:false}).order("id",{ascending:false})),
     fetchAll(supabase.from("products").select("id,sku,name_ar,name_en").eq("organization_id",scope.organizationId).order("sku")),
     fetchAll(supabase.from("warehouses").select("id,code,name_ar,name_en").eq("branch_id",scope.branchId).order("code"))
    ]);
    if(moves.error)throw moves.error;if(products.error)throw products.error;if(warehouses.error)throw warehouses.error;
    const productMap=new Map((products.data||[]).map(x=>[x.id,x])),warehouseMap=new Map((warehouses.data||[]).map(x=>[x.id,x]));
    const aggregate=new Map<string,{quantity:number;value:number}>();
    for(const m of moves.data||[]){const key=m.product_id+"|"+m.warehouse_id;const row=aggregate.get(key)||{quantity:0,value:0};const net=Number(m.quantity_in)-Number(m.quantity_out);row.quantity+=net;row.value+=net*Number(m.unit_cost);aggregate.set(key,row);}
    const result:Row[]=[];for(const [key,v] of aggregate){if(Math.abs(v.quantity)<0.000001)continue;const [pid,wid]=key.split("|");const p=productMap.get(pid),w=warehouseMap.get(wid);if(!p||!w)continue;result.push({id:key,sku:p.sku,item:ar?p.name_ar:(p.name_en||p.name_ar),warehouse:ar?w.name_ar:w.name_en,quantity:v.quantity,value:v.value});}
    result.sort((a,b)=>(a.sku||"").localeCompare(b.sku||""));const totalValue=result.reduce((n,x)=>n+Number(x.value||0),0);
    setRows(result);setMetrics({total:totalValue,count:result.length,average:0,secondary:result.length});
   }else if(report==="production"){
    const [orders,products]=await Promise.all([
     fetchAll(withTimestampRange(supabase.from("production_orders").select("id,order_number,product_id,planned_quantity,status,created_at").eq("branch_id",scope.branchId),"created_at").order("created_at",{ascending:false}).order("id")),
     supabase.from("products").select("id,sku,name_ar,name_en").eq("organization_id",scope.organizationId)
    ]);
    if(orders.error)throw orders.error;if(products.error)throw products.error;
    const ids=(orders.data||[]).map(x=>x.id);
    const receipts=ids.length?await fetchByIds("production_receipts","production_order_id,received_quantity,accepted_quantity,rejected_quantity","production_order_id",ids,"production_order_id"):{data:[],error:null};
    if(receipts.error)throw receipts.error;
    const productMap=new Map((products.data||[]).map(x=>[x.id,x]));const receiptMap=new Map<string,{received:number;accepted:number;rejected:number}>();
    for(const r of receipts.data||[]){const a=receiptMap.get(r.production_order_id)||{received:0,accepted:0,rejected:0};a.received+=Number(r.received_quantity);a.accepted+=Number(r.accepted_quantity);a.rejected+=Number(r.rejected_quantity);receiptMap.set(r.production_order_id,a);}
    const result=(orders.data||[]).map(o=>{const p=productMap.get(o.product_id),r=receiptMap.get(o.id)||{received:0,accepted:0,rejected:0};return {id:o.id,document:o.order_number,item:p?(ar?p.name_ar:(p.name_en||p.name_ar)):"—",planned:Number(o.planned_quantity),received:r.received,accepted:r.accepted,rejected:r.rejected,status:o.status};});
    const planned=result.reduce((n,x)=>n+Number(x.planned||0),0),accepted=result.reduce((n,x)=>n+Number(x.accepted||0),0);
    setRows(result);setMetrics({total:planned,count:result.length,average:0,secondary:accepted});
   }else if(report==="subcontracting"){
    const [jobs,parties,products]=await Promise.all([
     fetchAll(withTimestampRange(supabase.from("subcontract_jobs").select("id,job_number,subcontractor_id,product_id,planned_quantity,received_quantity,labor_cost,status,created_at").eq("branch_id",scope.branchId),"created_at").order("created_at",{ascending:false}).order("id")),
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
    const result=(jobs.data||[]).map(j=>{const r=receiptMap.get(j.id)||{received:0,accepted:0,rejected:0};return {id:j.id,document:j.job_number,party:partyMap.get(j.subcontractor_id)||"—",item:productMap.get(j.product_id)||"—",planned:Number(j.planned_quantity),received:r.received,accepted:r.accepted,rejected:r.rejected,cost:Number(j.labor_cost)+Number(costMap.get(j.id)||0),status:j.status};});
    setRows(result);setMetrics({total:result.reduce((n,x)=>n+Number(x.cost||0),0),count:result.length,average:0,secondary:result.reduce((n,x)=>n+Number(x.accepted||0),0)});
   }else if(report==="arAging"||report==="apAging"){
    const isAr=report==="arAging",type=isAr?"sales_invoice":"purchase_invoice";
    const returnTable=isAr?"sales_returns":"purchase_returns";
    const returnInvoiceField=isAr?"sales_invoice_document_id":"purchase_invoice_document_id";
    const returnIdField=isAr?"sales_return_id":"purchase_return_id";
    const [docs,parties]=await Promise.all([
     (async()=>{try{return await fetchAll(supabase.from("documents").select("id,document_number,document_date,due_date,party_id,currency_code,exchange_rate").eq("branch_id",scope.branchId).eq("document_type",type).eq("status","posted").lte("document_date",to||todayText).order("document_date",{ascending:false}).order("id",{ascending:false}));}catch{return await fetchAll(supabase.from("documents").select("id,document_number,document_date,party_id,currency_code,exchange_rate").eq("branch_id",scope.branchId).eq("document_type",type).eq("status","posted").lte("document_date",to||todayText).order("document_date",{ascending:false}).order("id",{ascending:false}));}})(),
     fetchAll(supabase.from("parties").select("id,name_ar,name_en").eq("organization_id",scope.organizationId).order("id"))
    ]);
    if(docs.error)throw docs.error;if(parties.error)throw parties.error;
    const ids=(docs.data||[]).map(x=>x.id);
    const [lines,allocations,returnDocs]=await Promise.all([
     fetchByIds("document_lines","document_id,line_total","document_id",ids,"document_id"),
     fetchByIds("cash_document_allocations","cash_document_id,invoice_document_id,allocated_amount","invoice_document_id",ids,"invoice_document_id"),
     fetchByIds(returnTable,"id,"+returnInvoiceField+",total_amount",returnInvoiceField,ids,"id")
    ]);
    const returnIds=(returnDocs.data||[]).map((x:any)=>x.id);
    const returnAllocations=returnIds.length?await fetchByIds("cash_document_return_allocations","cash_document_id,sales_return_id,purchase_return_id,allocated_amount",returnIdField,returnIds,returnIdField):{data:[],error:null};
    const cashIds=[...new Set([...(allocations.data||[]),...(returnAllocations.data||[])].map((x:any)=>x.cash_document_id))];
    const cashDocs=cashIds.length?await fetchByIds("cash_documents","id,status","id",cashIds,"id"):{data:[],error:null};
    const postedCash=new Set((cashDocs.data||[]).filter((x:any)=>x.status==="posted").map((x:any)=>x.id));
    const totals=new Map<string,number>();for(const x of lines.data||[])totals.set(x.document_id,(totals.get(x.document_id)||0)+Number(x.line_total));
    const paid=new Map<string,number>();for(const x of allocations.data||[])if(postedCash.has(x.cash_document_id))paid.set(x.invoice_document_id,(paid.get(x.invoice_document_id)||0)+Number(x.allocated_amount));
    const returnInvoiceMap=new Map<string,string>(),returned=new Map<string,number>(),refunded=new Map<string,number>();
    for(const x of returnDocs.data||[]){returnInvoiceMap.set(x.id,x[returnInvoiceField]);returned.set(x[returnInvoiceField],(returned.get(x[returnInvoiceField])||0)+Number(x.total_amount));}
    for(const x of returnAllocations.data||[])if(postedCash.has(x.cash_document_id)){
     const returnId=x[returnIdField],invoiceId=returnInvoiceMap.get(returnId);
     if(invoiceId)refunded.set(invoiceId,(refunded.get(invoiceId)||0)+Number(x.allocated_amount));
    }
    const partyMap=new Map((parties.data||[]).map(x=>[x.id,isAr?x.name_ar:(x.name_en||x.name_ar)]));
    const result:Row[]=[];
    for(const d of docs.data||[]){const remaining=Math.max(0,(totals.get(d.id)||0)-(paid.get(d.id)||0)-(returned.get(d.id)||0)+(refunded.get(d.id)||0));if(remaining<=0.005)continue;
     const dueDate=d.due_date||d.document_date;const age=Math.max(0,Math.floor((Date.parse(to+"T00:00:00")-Date.parse(dueDate+"T00:00:00"))/86400000));
     const bucket=age<=30?t.current:age<=60?t.days31:age<=90?t.days61:t.days90;
     result.push({id:d.id,document:d.document_number,date:dueDate,party:partyMap.get(d.party_id||"")||"—",amount:remaining*Number(d.exchange_rate||1),bucket,status:age>0?t.pending:t.open});
    }
    const total=result.reduce((n,x)=>n+Number(x.amount||0),0);setRows(result);setMetrics({total,count:result.length,average:result.length?total/result.length:0,secondary:result.filter(x=>x.bucket!==t.current).reduce((n,x)=>n+Number(x.amount||0),0)});
   }else{
    const [journals,accounts]=await Promise.all([
     fetchAll(supabase.from("journals").select("id,journal_date").eq("branch_id",scope.branchId).eq("status","posted").lte("journal_date",to||todayText).order("journal_date",{ascending:false}).order("id")),
     fetchAll(supabase.from("chart_of_accounts").select("id,account_code,name_ar,name_en,account_type").eq("organization_id",scope.organizationId).order("account_code"))
    ]);
    if(journals.error)throw journals.error;if(accounts.error)throw accounts.error;
    const ids=(journals.data||[]).map(x=>x.id);
    const lines=ids.length?await fetchByIds("journal_lines","journal_id,account_id,debit,credit","journal_id",ids,"journal_id"):{data:[],error:null};
    if(lines.error)throw lines.error;
    const dateMap=new Map((journals.data||[]).map(x=>[x.id,x.journal_date]));
    const accountMap=new Map((accounts.data||[]).map(x=>[x.id,x]));
    const agg=new Map<string,{debit:number;credit:number;periodDebit:number;periodCredit:number;opening:number;inflow:number;outflow:number}>();
    for(const l of lines.data||[]){if(!l.account_id)continue;const a=agg.get(l.account_id)||{debit:0,credit:0,periodDebit:0,periodCredit:0,opening:0,inflow:0,outflow:0};const d=Number(l.debit),cr=Number(l.credit),date=dateMap.get(l.journal_id)||"";
     a.debit+=d;a.credit+=cr;
     if(date>=from){a.periodDebit+=d;a.periodCredit+=cr;a.inflow+=d;a.outflow+=cr;}else a.opening+=d-cr;
     agg.set(l.account_id,a);
    }
    const accountRows=[...agg.entries()].map(([id,a])=>({account:accountMap.get(id),...a})).filter(x=>x.account);
    if(report==="trialBalance"){
     const result:Row[]=accountRows.map(x=>({id:x.account!.id,accountCode:x.account!.account_code,account:ar?x.account!.name_ar:x.account!.name_en,debit:x.periodDebit,credit:x.periodCredit,balance:x.debit-x.credit}));
     result.sort((a,b)=>(a.accountCode||"").localeCompare(b.accountCode||""));
     const debit=result.reduce((n,x)=>n+Number(x.debit||0),0),credit=result.reduce((n,x)=>n+Number(x.credit||0),0);
     setRows(result);setMetrics({total:debit,count:result.length,average:0,secondary:credit});
    }else if(report==="balanceSheet"){
     const result:Row[]=[];let assets=0,liabilitiesEquity=0,netIncome=0;
     for(const x of accountRows){const a=x.account!;const type=a.account_type;const balance=type==="asset"?x.debit-x.credit:type==="liability"||type==="equity"?x.credit-x.debit:0;
      if(type==="asset"||type==="liability"||type==="equity"){if(Math.abs(balance)>0.005)result.push({id:a.id,accountCode:a.account_code,account:ar?a.name_ar:a.name_en,category:type==="asset"?t.assets:type==="liability"?t.liabilitiesEquity:t.equity,debit:x.debit,credit:x.credit,balance});if(type==="asset")assets+=balance;else liabilitiesEquity+=balance;}
      if(type==="revenue")netIncome+=x.credit-x.debit;else if(type==="expense"||type==="cost_of_sales")netIncome-=x.debit-x.credit;
     }
     if(Math.abs(netIncome)>0.005){result.push({id:"current-profit",accountCode:"—",account:t.currentProfit,category:t.equity,debit:netIncome<0?Math.abs(netIncome):0,credit:netIncome>0?netIncome:0,balance:netIncome});liabilitiesEquity+=netIncome;}
     result.sort((a,b)=>(a.accountCode||"").localeCompare(b.accountCode||""));
     setRows(result);setMetrics({total:assets,count:result.length,average:assets-liabilitiesEquity,secondary:liabilitiesEquity});
    }else if(report==="incomeStatement"){
     const result:Row[]=[];let revenue=0,costs=0,expenses=0;
     for(const x of accountRows){const a=x.account!;const type=a.account_type;let amount=0;
      if(type==="revenue")amount=x.periodCredit-x.periodDebit;
      else if(type==="cost_of_sales")amount=x.periodDebit-x.periodCredit;
      else if(type==="expense")amount=x.periodDebit-x.periodCredit;
      else continue;
      if(Math.abs(amount)>0.005)result.push({id:a.id,accountCode:a.account_code,account:ar?a.name_ar:a.name_en,category:type==="revenue"?t.revenue:type==="cost_of_sales"?t.cost:t.expenses,amount});
      if(type==="revenue")revenue+=amount;else if(type==="cost_of_sales")costs+=amount;else expenses+=amount;
     }
     result.sort((a,b)=>(a.accountCode||"").localeCompare(b.accountCode||""));
     setRows(result);setMetrics({total:revenue,count:result.length,average:revenue-costs-expenses,secondary:costs+expenses});
    }else if(report==="cashFlow"){
     const result:Row[]=[];
     for(const x of accountRows){const a=x.account!;if(!(a.account_code.startsWith("10")||a.account_code.startsWith("11")))continue;
      const closing=x.opening+x.periodDebit-x.periodCredit;
      if(Math.abs(closing)+Math.abs(x.periodDebit)+Math.abs(x.periodCredit)<0.005)continue;
      result.push({id:a.id,accountCode:a.account_code,account:ar?a.name_ar:a.name_en,opening:x.opening,inflow:x.periodDebit,outflow:x.periodCredit,closing});
     }
     result.sort((a,b)=>(a.accountCode||"").localeCompare(b.accountCode||""));
     setRows(result);setMetrics({total:result.reduce((n,x)=>n+Number(x.opening||0),0),count:result.length,average:result.reduce((n,x)=>n+Number(x.outflow||0),0),secondary:result.reduce((n,x)=>n+Number(x.closing||0),0)});
    }
   }
  }catch(e){setError(getDatabaseError(e,language));setRows([]);setMetrics({total:0,count:0,average:0,secondary:0});}
  finally{setLoading(false);}
 }
 useErpRealtimeRefresh(() => { void load(); }, ["documents","stock_movements","journals","cash_documents","cash_transfers","sales_returns","purchase_returns","production_orders","subcontract_jobs"]);
 useEffect(()=>{void load();},[report,from,to,language]);
 useEffect(()=>{setRowSearch("");setPartyFilter("all");setWarehouseFilter("all");setStatusFilter("all");},[report]);
 function printReport(){document.title=`MS-Factory-${report}-${from}-${to}`;window.print();}
 const filtered=useMemo(()=>rows.filter(row=>{
  const needle=rowSearch.trim().toLocaleLowerCase();
  const haystack=[row.document,row.party,row.sku,row.item,row.warehouse,row.account,row.accountCode].filter(Boolean).join(" ").toLocaleLowerCase();
  return (!needle||haystack.includes(needle))
   &&(partyFilter==="all"||row.party===partyFilter)
   &&(warehouseFilter==="all"||row.warehouse===warehouseFilter)
   &&(statusFilter==="all"||row.status===statusFilter);
 }),[rows,rowSearch,partyFilter,warehouseFilter,statusFilter]);
 const partyOptions=useMemo(()=>[...new Set(rows.map(row=>row.party).filter((value):value is string=>!!value))].sort((a,b)=>a.localeCompare(b)),[rows]);
 const warehouseOptions=useMemo(()=>[...new Set(rows.map(row=>row.warehouse).filter((value):value is string=>!!value))].sort((a,b)=>a.localeCompare(b)),[rows]);
 const statusOptions=useMemo(()=>[...new Set(rows.map(row=>row.status).filter((value):value is string=>!!value))].sort(),[rows]);
 const fmt=(n:number)=>n.toLocaleString(ar?"ar-EG":"en-US",{minimumFractionDigits:2,maximumFractionDigits:2});
 const money=(n:number)=>fmt(n)+" "+baseCurrency;
 const statusText=(s:string)=>s==="posted"?t.posted:s==="released"?t.released:s==="pending"?t.pending:s==="completed"?t.completed:s==="cancelled"?t.cancelled:s==="in_progress"?t.inProgress:s==="sent"?t.inProgress:s==="draft"?t.open:s;
 const heading=t[report];
 const asOfReport=report==="inventory"||report==="balanceSheet"||report==="arAging"||report==="apAging";
 const metricLabels=report==="trialBalance"?[t.totalDebit,t.metric2,t.totalCredit,t.balanced]:report==="balanceSheet"?[t.assets,t.metric2,t.liabilitiesEquity,t.difference]:report==="incomeStatement"?[t.revenue,t.metric2,t.expenses,t.netProfit]:report==="cashFlow"?[t.opening,t.inflow,t.outflow,t.closing]:report==="arAging"||report==="apAging"?[t.metric1,t.metric2,t.metric3,t.overdue]:report==="inventory"?[t.value,t.metric2,t.metric3,t.itemsWithStock]:report==="production"?[t.planned,t.metric2,t.accepted,t.metric4]:report==="subcontracting"?[t.cost,t.metric2,t.accepted,t.metric4]:[t.metric1,t.metric2,t.metric3,t.metric4];
 const metricValues=report==="trialBalance"?[money(metrics.total),String(metrics.count),money(metrics.secondary),money(metrics.total-metrics.secondary)]:report==="balanceSheet"?[money(metrics.total),String(metrics.count),money(metrics.secondary),money(metrics.average)]:report==="incomeStatement"?[money(metrics.total),String(metrics.count),money(metrics.secondary),money(metrics.average)]:report==="cashFlow"?[money(metrics.total),money(metrics.secondary),money(metrics.average),money(metrics.extra||0)]:report==="arAging"||report==="apAging"?[money(metrics.total),String(metrics.count),money(metrics.average),money(metrics.secondary)]:report==="inventory"?[money(metrics.total),String(metrics.count),"—",fmt(metrics.secondary)]:report==="production"?[fmt(metrics.total),String(metrics.count),fmt(metrics.secondary),"—"]:report==="subcontracting"?[money(metrics.total),String(metrics.count),"—",fmt(metrics.secondary)]:[money(metrics.total),String(metrics.count),money(metrics.average),"—"];
 const headers=report==="sales"||report==="purchases"?[t.document,t.date,t.party,t.amount,t.status]:report==="returns"||report==="treasury"||report==="payroll"?[t.document,t.date,t.party,t.category,t.amount,t.status]:report==="arAging"||report==="apAging"?[t.document,t.dueDate,t.party,t.amount,t.bucket]:report==="inventory"?[t.item,t.warehouse,t.quantity,t.value]:report==="production"?[t.document,t.item,t.planned,t.received,t.accepted,t.rejected,t.status]:report==="subcontracting"?[t.document,t.party,t.item,t.planned,t.received,t.accepted,t.rejected,t.cost,t.status]:report==="balanceSheet"?[t.account,t.category,t.debit,t.credit,t.balance]:report==="incomeStatement"?[t.account,t.category,t.amount]:report==="cashFlow"?[t.account,t.opening,t.inflow,t.outflow,t.closing]:[t.account,t.debit,t.credit,t.balance];
 function dateFmt(value:string){return formatDate(value);}
 function cells(row:Row):(string|number)[]{return report==="payroll"?[row.document||"",dateFmt(row.date||""),row.party||"—",row.currency||"",fmt(Number(row.amount||0)),statusText(row.status||"")]:report==="returns"||report==="treasury"?[row.document||"",dateFmt(row.date||""),row.party||"—",row.category||"",money(Number(row.amount||0)),statusText(row.status||"")]:report==="sales"||report==="purchases"?[row.document||"",dateFmt(row.date||""),row.party||"",money(Number(row.amount||0)),statusText(row.status||"")]:report==="arAging"||report==="apAging"?[row.document||"",dateFmt(row.date||""),row.party||"",money(Number(row.amount||0)),row.bucket||""]:report==="inventory"?[row.sku+" · "+(row.item||""),row.warehouse||"",fmt(Number(row.quantity||0)),money(Number(row.value||0))]:report==="production"?[row.document||"",row.item||"",fmt(Number(row.planned||0)),fmt(Number(row.received||0)),fmt(Number(row.accepted||0)),fmt(Number(row.rejected||0)),statusText(row.status||"")]:report==="subcontracting"?[row.document||"",row.party||"",row.item||"",fmt(Number(row.planned||0)),fmt(Number(row.received||0)),fmt(Number(row.accepted||0)),fmt(Number(row.rejected||0)),money(Number(row.cost||0)),statusText(row.status||"")]:report==="balanceSheet"?[(row.accountCode||"")+" · "+(row.account||""),row.category||"",money(Number(row.debit||0)),money(Number(row.credit||0)),money(Number(row.balance||0))]:report==="incomeStatement"?[(row.accountCode||"")+" · "+(row.account||""),row.category||"",money(Number(row.amount||0))]:report==="cashFlow"?[(row.accountCode||"")+" · "+(row.account||""),money(Number(row.opening||0)),money(Number(row.inflow||0)),money(Number(row.outflow||0)),money(Number(row.closing||0))]:[(row.accountCode||"")+" · "+(row.account||""),money(Number(row.debit||0)),money(Number(row.credit||0)),money(Number(row.balance||0))];}
 function exportCsv(){
  const csv=[headers,...filtered.map(cells)].map(r=>r.map(v=>'"'+String(v).replaceAll('"','""')+'"').join(",")).join("\r\n");
  const blob=new Blob(["\ufeff",csv],{type:"text/csv;charset=utf-8"});const url=URL.createObjectURL(blob);const a=document.createElement("a");a.href=url;a.download="ms-factory-"+report+"-"+from+"-"+to+".csv";a.click();URL.revokeObjectURL(url);
 }
 return <section className="reports-page">
  <div className="company-print-header">{companyLogoUrl&&<img src={companyLogoUrl} alt={ar?"شعار الشركة":"Company logo"}/>}<strong>{t[report]}</strong><span>{from||to?dateFmt(from)+" — "+dateFmt(to):ar?"كل الفترة":"All time"}</span></div>
  <div className="module-toolbar"><div><h2>{t.title}</h2><p>{t.subtitle}</p></div><div className="catalog-actions"><button className="catalog-button" onClick={printReport}><Printer size={15}/>{t.print}</button><button className="catalog-button" onClick={()=>void load()}><RefreshCw size={15}/>{t.refresh}</button></div></div>
  <div className="report-filters"><div className="period-filter-actions" dir="ltr"><button className="period-export-button" onClick={exportCsv}><FileSpreadsheet size={15}/>{ar?"تصدير Excel":t.export}</button><button onClick={clearPeriod}>{t.clear}</button><button className={periodType==="custom"?"selected":""} onClick={()=>setPeriodType("custom")}>{ar?"تحديد الفترة":t.custom}</button><button className={periodType==="year"?"selected":""} onClick={()=>applyPeriod("year")}>{t.year}</button><button className={periodType==="month"?"selected":""} onClick={()=>applyPeriod("month")}>{t.month}</button><button className={periodType==="week"?"selected":""} onClick={()=>applyPeriod("week")}>{t.week}</button><button className={periodType==="today"?"selected":""} onClick={()=>applyPeriod("today")}>{t.today}</button></div><div className="report-filter-fields">{!asOfReport&&<label>{t.from}<DateInput type="date" value={from} max={to} onChange={e=>changeFrom(e.target.value)}/></label>}<label>{t.to}<DateInput type="date" value={to} min={from} onChange={e=>changeTo(e.target.value)}/></label><label>{t.branch}<input value={branchName} readOnly/></label><label>{ar?"بحث في النتائج":"Search results"}<input value={rowSearch} onChange={e=>setRowSearch(e.target.value)} placeholder={ar?"المستند أو الطرف أو الصنف أو الحساب":"Document, party, item or account"}/></label>{partyOptions.length>0&&["sales","purchases","arAging","apAging","subcontracting","returns","treasury","payroll"].includes(report)&&<label>{t.party}<select value={partyFilter} onChange={e=>setPartyFilter(e.target.value)}><option value="all">{ar?"كل الأطراف":"All parties"}</option>{partyOptions.map(value=><option key={value} value={value}>{value}</option>)}</select></label>}{warehouseOptions.length>0&&report==="inventory"&&<label>{t.warehouse}<select value={warehouseFilter} onChange={e=>setWarehouseFilter(e.target.value)}><option value="all">{ar?"كل المخازن":"All warehouses"}</option>{warehouseOptions.map(value=><option key={value} value={value}>{value}</option>)}</select></label>}{statusOptions.length>0&&<label>{t.status}<select value={statusFilter} onChange={e=>setStatusFilter(e.target.value)}><option value="all">{ar?"كل الحالات":"All statuses"}</option>{statusOptions.map(value=><option key={value} value={value}>{statusText(value)}</option>)}</select></label>}</div></div>
  <div className="inventory-tabs report-tabs">{tabs.map(v=><button key={v} className={report===v?"selected":""} onClick={()=>setReport(v)}>{t[v]}</button>)}</div>
  <div className="module-toolbar"><div><h2>{heading}</h2><p>{branchName} · {asOfReport?(ar?"حتى تاريخ ":"As of ")+dateFmt(to||todayText):from||to?dateFmt(from)+" — "+dateFmt(to):ar?"كل الفترة":"All time"}</p></div><ChartNoAxesCombined size={21} color="#7e8ba2"/></div>
  <div className="catalog-summary">{metricLabels.map((label,i)=><article key={label}><span>{label}</span><strong>{metricValues[i]}</strong></article>)}</div>
  {(report==="trialBalance"||report==="balanceSheet")&&<div className="notice"><span className="notice-dot"/>{report==="trialBalance"?t.balanced:t.difference}: {money(report==="trialBalance"?metrics.total-metrics.secondary:metrics.average)}</div>}
  {error&&<div className="auth-message error" role="alert">{error}</div>}
  <div className="panel catalog-table-panel"><div className="table-wrap"><table><thead><tr>{headers.map(h=><th key={h}>{h}</th>)}</tr></thead><tbody>{filtered.map(row=><tr key={row.id}>{cells(row).map((v,i)=><td key={i}>{v}</td>)}</tr>)}</tbody>{(report==="trialBalance"||report==="balanceSheet")&&<tfoot><tr><th>{ar?"الإجمالي":"Total"}</th>{report==="balanceSheet"&&<th/>}<th>{money(metrics.total)}</th><th>{money(metrics.secondary)}</th><th>{money(report==="trialBalance"?metrics.total-metrics.secondary:metrics.average)}</th></tr></tfoot>}</table>{loading&&<div className="empty-state">{t.loading}</div>}{!loading&&!filtered.length&&<div className="empty-state">{t.empty}</div>}</div></div>
 </section>;
}
