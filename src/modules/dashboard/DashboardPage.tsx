import { formatDate } from "../../lib/format";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Activity, Boxes, Package, Users, RefreshCw, ClipboardList, BarChart3, ArrowUpRight, X, ShoppingCart, ShoppingBag } from "lucide-react";
import type { Language, TranslationKey } from "../../i18n";
import { supabase } from "../../lib/supabase";
import { getErpScope, getDatabaseError } from "../../lib/erp";
import DateRangeFilter from "../../components/DateRangeFilter";

type DocumentRow={id:string;document_number:string;document_type:string;document_date:string;status:string;party_id:string|null;currency_code:string};
type Stats={products:number;warehouses:number;parties:number;documents:number;salesInvoices:number;purchaseInvoices:number};
type Monthly={label:string;count:number;sales:number;purchases:number};
type FinanceTotal={currency:string;sales:number;purchases:number};
type TreasurySnapshot={currency:string;cash:number;bank:number};
type ArApSnapshot={currency:string;receivables:number;payables:number};
type DueSnapshot={currency:string;overdue:number;dueSoon:number;overdueCount:number;dueSoonCount:number};
type ProfitCashSnapshot={currency:string;revenue:number;costs:number;expenses:number;net:number;cashIn:number;cashOut:number};
type InventorySnapshot={currency:string;value:number;items:number};
type RankRow={label:string;value:number};
type OutputSnapshot={planned:number;accepted:number};
async function fetchAll(query:any){const rows:any[]=[];let offset=0;while(true){const {data,error}=await query.range(offset,offset+999);if(error)throw error;const page=data||[];rows.push(...page);if(page.length<1000)break;offset+=1000;}return rows;}
const copy={
 ar:{title:"لوحة التحكم",subtitle:"ملخص مباشر للبيانات المسجلة في قاعدة بيانات الشركة",products:"الأصناف",warehouses:"المخازن",parties:"العملاء والموردون",cashBalance:"رصيد الخزائن",bankBalance:"رصيد البنوك",inventoryValue:"قيمة المخزون",receivables:"مستحقات العملاء",payables:"مستحقات الموردين",expenses:"المصروفات",netProfit:"صافي الربح",cashIn:"التدفقات الداخلة",cashOut:"التدفقات الخارجة",documents:"المستندات",salesInvoices:"قيمة المبيعات المرحلة",purchaseInvoices:"قيمة المشتريات",recent:"أحدث المستندات",number:"رقم المستند",type:"النوع",date:"التاريخ",status:"الحالة",empty:"لا توجد مستندات مسجلة حتى الآن.",loading:"جارٍ تحميل ملخص النظام...",refresh:"تحديث",error:"تعذر تحميل ملخص النظام.",sales:"بيع",sales_order:"أمر بيع",sales_invoice:"فاتورة بيع",purchase:"شراء",purchase_order:"أمر شراء",purchase_invoice:"فاتورة شراء",draft:"مسودة",posted:"مرحل",cancelled:"ملغي",other:"مستند",active:"مسجل",notConfigured:"إعداد الاتصال بقاعدة البيانات غير مكتمل.",analytics:"مركز التحليلات",trend:"حركة المستندات خلال آخر 6 أشهر",volume:"عدد المستندات",open:"فتح التفاصيل",noChart:"لا توجد بيانات كافية لعرض الرسم البياني.",period:"آخر 6 أشهر",comparison:"مقارنة البيع والشراء",typeDistribution:"توزيع المستندات حسب النوع",salesLabel:"مبيعات",purchasesLabel:"مشتريات",financialSnapshot:"ملخص القيم المالية",lastSixMonths:"آخر 6 أشهر",salesValue:"قيمة المبيعات المرحلة",purchaseValue:"قيمة المشتريات المرحلة",dueAlerts:"تنبيهات الاستحقاق",overdue:"متأخر السداد",dueSoon:"مستحق خلال 7 أيام",topCustomersChart:"أفضل العملاء حسب المبيعات",topProductsChart:"أفضل الأصناف حسب المبيعات",productionChart:"إنتاج التصنيع الداخلي",subcontractingChart:"إنتاج التصنيع لدى الغير",warehouseChart:"قيمة المخزون حسب المخزن",purchaseSalesRatio:"نسبة المشتريات إلى المبيعات",cashMovement:"حركة النقدية",expenseAllocation:"توزيع المصروفات",planned:"المخطط",accepted:"المقبول"},
 en:{title:"Dashboard",subtitle:"Live summary of records stored in the company database",products:"Items",warehouses:"Warehouses",parties:"Customers & Suppliers",cashBalance:"Cash balance",bankBalance:"Bank balance",inventoryValue:"Inventory value",receivables:"Customer receivables",payables:"Supplier payables",expenses:"Expenses",netProfit:"Net profit",cashIn:"Cash inflow",cashOut:"Cash outflow",documents:"Documents",salesInvoices:"Posted sales value",purchaseInvoices:"Purchase value",recent:"Recent Documents",number:"Document No.",type:"Type",date:"Date",status:"Status",empty:"No documents have been recorded yet.",loading:"Loading system summary...",refresh:"Refresh",error:"Unable to load the dashboard.",sales:"Sales",sales_order:"Sales Order",sales_invoice:"Sales Invoice",purchase:"Purchase",purchase_order:"Purchase Order",purchase_invoice:"Purchase Invoice",draft:"Draft",posted:"Posted",cancelled:"Cancelled",other:"Document",active:"Recorded",notConfigured:"Database connection is not configured.",analytics:"Analytics Center",trend:"Document activity over the last 6 months",volume:"Documents",open:"Open details",noChart:"Not enough data to display this chart.",period:"Last 6 months",comparison:"Sales vs Purchases",typeDistribution:"Documents by type",salesLabel:"Sales",purchasesLabel:"Purchases",financialSnapshot:"Financial Snapshot",lastSixMonths:"Last 6 months",salesValue:"Posted Sales Value",purchaseValue:"Posted Purchase Value",dueAlerts:"Payment Due Alerts",overdue:"Overdue",dueSoon:"Due within 7 days",topCustomersChart:"Top Customers by Sales",topProductsChart:"Top Products by Sales",productionChart:"In-house Production Output",subcontractingChart:"Subcontracting Output",warehouseChart:"Stock Value by Warehouse",purchaseSalesRatio:"Purchases to Sales Ratio",cashMovement:"Cash Movement",expenseAllocation:"Where Expenses Go",planned:"Planned",accepted:"Accepted"}
};
export default function DashboardPage({language,onNavigate,widgetKeys,chartKeys}:{language:Language;onNavigate?:(key:TranslationKey)=>void;widgetKeys?:string[];chartKeys?:string[]}){
 const ar=language==="ar",t=copy[language];
 const [stats,setStats]=useState<Stats>({products:0,warehouses:0,parties:0,documents:0,salesInvoices:0,purchaseInvoices:0}),[recent,setRecent]=useState<DocumentRow[]>([]),[trendRows,setTrendRows]=useState<{document_date:string;document_type:string;status:string}[]>([]),[financeTotals,setFinanceTotals]=useState<FinanceTotal[]>([]),[baseCurrency,setBaseCurrency]=useState("EGP"),[treasurySnapshot,setTreasurySnapshot]=useState<TreasurySnapshot|null>(null),[arApSnapshot,setArApSnapshot]=useState<ArApSnapshot|null>(null),[dueSnapshot,setDueSnapshot]=useState<DueSnapshot|null>(null),[profitCashSnapshot,setProfitCashSnapshot]=useState<ProfitCashSnapshot|null>(null),[inventorySnapshot,setInventorySnapshot]=useState<InventorySnapshot|null>(null),[topCustomers,setTopCustomers]=useState<RankRow[]>([]),[topProducts,setTopProducts]=useState<RankRow[]>([]),[topWarehouses,setTopWarehouses]=useState<RankRow[]>([]),[expenseBreakdown,setExpenseBreakdown]=useState<RankRow[]>([]),[productionSnapshot,setProductionSnapshot]=useState<OutputSnapshot|null>(null),[subcontractSnapshot,setSubcontractSnapshot]=useState<OutputSnapshot|null>(null),[loading,setLoading]=useState(true),[dateRange,setDateRange]=useState({from:"",to:""}),[error,setError]=useState(""),[view,setView]=useState<"overview"|"analytics">("overview"),[selectedDocument,setSelectedDocument]=useState<DocumentRow|null>(null),[documentDetail,setDocumentDetail]=useState<any>(null),[detailLoading,setDetailLoading]=useState(false),[detailError,setDetailError]=useState("");
 async function load(){
  if(!supabase){setError(t.notConfigured);setLoading(false);return;}
  setLoading(true);setError("");
  try{
   const scope=await getErpScope();
   const sinceDate=dateRange.from||"2000-01-01";const toDate=dateRange.to||new Date().toISOString().slice(0,10);
   const [p,w,pa,d,tr,si,pi]=await Promise.all([
    supabase.from("products").select("id",{count:"exact",head:true}),
    supabase.from("warehouses").select("id",{count:"exact",head:true}).eq("branch_id",scope.branchId),
    supabase.from("parties").select("id",{count:"exact",head:true}),
    supabase.from("documents").select("id,document_number,document_type,document_date,status,party_id,currency_code",{count:"exact"}).eq("branch_id",scope.branchId).order("document_date",{ascending:false}).limit(8),
    supabase.from("documents").select("document_date,document_type,status").eq("branch_id",scope.branchId).gte("document_date",sinceDate).lte("document_date",toDate).order("document_date",{ascending:true}).limit(5000),
    supabase.from("documents").select("id",{count:"exact",head:true}).eq("branch_id",scope.branchId).eq("document_type","sales_invoice").eq("status","posted"),
    supabase.from("documents").select("id",{count:"exact",head:true}).eq("branch_id",scope.branchId).eq("document_type","purchase_invoice").eq("status","posted")
   ]);
   for(const x of [p,w,pa,d,tr,si,pi])if(x.error)throw x.error;
   setStats({products:p.count||0,warehouses:w.count||0,parties:pa.count||0,documents:d.count||0,salesInvoices:si.count||0,purchaseInvoices:pi.count||0});
   setRecent((d.data||[]) as DocumentRow[]);setTrendRows((tr.data||[]) as {document_date:string;document_type:string;status:string}[]);
   const financeDocs=await fetchAll(supabase.from("documents").select("id,document_type,currency_code,party_id,exchange_rate").eq("branch_id",scope.branchId).eq("status","posted").in("document_type",["sales_invoice","purchase_invoice"]).gte("document_date",sinceDate).lte("document_date",toDate));
   const financeIds=financeDocs.map((row:any)=>row.id);
   const financeLines=financeIds.length?await fetchAll(supabase.from("document_lines").select("document_id,product_id,line_total").in("document_id",financeIds)):[];
   const totalsByDoc=new Map<string,number>();
   for(const line of financeLines)totalsByDoc.set(line.document_id,(totalsByDoc.get(line.document_id)||0)+Number(line.line_total));
   const totalsByCurrency=new Map<string,FinanceTotal>();
   for(const doc of financeDocs){const row=totalsByCurrency.get(doc.currency_code)||{currency:doc.currency_code,sales:0,purchases:0};if(doc.document_type==="sales_invoice")row.sales+=totalsByDoc.get(doc.id)||0;else row.purchases+=totalsByDoc.get(doc.id)||0;totalsByCurrency.set(doc.currency_code,row);}
   setFinanceTotals([...totalsByCurrency.values()].sort((a,b)=>a.currency.localeCompare(b.currency)));
   try{
    const salesDocs=financeDocs.filter((row:any)=>row.document_type==="sales_invoice");
    const [partyRows,productRows]=await Promise.all([
     fetchAll(supabase.from("parties").select("id,name_ar,name_en").eq("organization_id",scope.organizationId)),
     fetchAll(supabase.from("products").select("id,name_ar,name_en").eq("organization_id",scope.organizationId))
    ]);
    const partyNames=new Map(partyRows.map((row:any)=>[row.id,ar?(row.name_ar):(row.name_en||row.name_ar)]));
    const productNames=new Map(productRows.map((row:any)=>[row.id,ar?(row.name_ar):(row.name_en||row.name_ar)]));
    const salesDocMap=new Map(salesDocs.map((row:any)=>[row.id,{partyId:row.party_id,exchangeRate:Number(row.exchange_rate||1)}]));
    const partyTotals=new Map<string,number>(),productTotals=new Map<string,number>();
    for(const line of financeLines){const salesInfo=salesDocMap.get(line.document_id);if(salesInfo){const baseValue=Number(line.line_total)*salesInfo.exchangeRate;if(salesInfo.partyId)partyTotals.set(salesInfo.partyId,(partyTotals.get(salesInfo.partyId)||0)+baseValue);if(line.product_id)productTotals.set(line.product_id,(productTotals.get(line.product_id)||0)+baseValue);}}
    setTopCustomers([...partyTotals.entries()].map(([id,value])=>({label:String(partyNames.get(id)||id),value})).sort((a,b)=>b.value-a.value).slice(0,5));
    setTopProducts([...productTotals.entries()].map(([id,value])=>({label:String(productNames.get(id)||id),value})).sort((a,b)=>b.value-a.value).slice(0,5));
   }catch{setTopCustomers([]);setTopProducts([]);}
   try{
    const orders=await fetchAll(supabase.from("production_orders").select("id,planned_quantity").eq("branch_id",scope.branchId).gte("created_at",sinceDate).lte("created_at",toDate+"T23:59:59"));
    const orderIds=orders.map((row:any)=>row.id);
    const receipts=orderIds.length?await fetchAll(supabase.from("production_receipts").select("production_order_id,accepted_quantity").in("production_order_id",orderIds)):[];
    setProductionSnapshot({planned:orders.reduce((sum:number,row:any)=>sum+Number(row.planned_quantity),0),accepted:receipts.reduce((sum:number,row:any)=>sum+Number(row.accepted_quantity),0)});
   }catch{setProductionSnapshot(null);}
   try{
    const jobs=await fetchAll(supabase.from("subcontract_jobs").select("id,planned_quantity").eq("branch_id",scope.branchId).gte("created_at",sinceDate).lte("created_at",toDate+"T23:59:59"));
    const jobIds=jobs.map((row:any)=>row.id);
    const receipts=jobIds.length?await fetchAll(supabase.from("subcontract_job_receipts").select("subcontract_job_id,accepted_quantity").in("subcontract_job_id",jobIds)):[];
    setSubcontractSnapshot({planned:jobs.reduce((sum:number,row:any)=>sum+Number(row.planned_quantity),0),accepted:receipts.reduce((sum:number,row:any)=>sum+Number(row.accepted_quantity),0)});
   }catch{setSubcontractSnapshot(null);}
   const [treasuryBalances,cashAccounts,bankAccounts,organization]=await Promise.all([
    supabase.rpc("get_treasury_balances",{p_branch_id:scope.branchId}),
    supabase.from("cash_boxes").select("gl_account_id").eq("branch_id",scope.branchId).eq("is_active",true),
    supabase.from("bank_accounts").select("gl_account_id").eq("branch_id",scope.branchId).eq("is_active",true),
    supabase.from("organizations").select("base_currency").eq("id",scope.organizationId).single()
   ]);
   if(!organization.error) setBaseCurrency(organization.data?.base_currency||"EGP");
   if(!treasuryBalances.error&&!cashAccounts.error&&!bankAccounts.error&&!organization.error){
    const balanceMap=new Map((treasuryBalances.data||[]).map((row:any)=>[row.account_id,Number(row.balance_base)]));
    const cash= (cashAccounts.data||[]).reduce((sum:any,row:any)=>sum+(balanceMap.get(row.gl_account_id)||0),0);
    const bank= (bankAccounts.data||[]).reduce((sum:any,row:any)=>sum+(balanceMap.get(row.gl_account_id)||0),0);
    setTreasurySnapshot({currency:organization.data?.base_currency||"EGP",cash,bank});
   }else setTreasurySnapshot(null);
   try{
    const asOf=new Date().toISOString().slice(0,10);
    let invoiceDocs:any[];
    try{invoiceDocs=await fetchAll(supabase.from("documents").select("id,document_type,exchange_rate,document_date,due_date").eq("branch_id",scope.branchId).eq("status","posted").in("document_type",["sales_invoice","purchase_invoice"]).lte("document_date",asOf));}
    catch{invoiceDocs=await fetchAll(supabase.from("documents").select("id,document_type,exchange_rate,document_date").eq("branch_id",scope.branchId).eq("status","posted").in("document_type",["sales_invoice","purchase_invoice"]).lte("document_date",asOf));}
    const invoiceIds=invoiceDocs.map((row:any)=>row.id);
    if(invoiceIds.length){
     const [invoiceLines,invoiceAllocations,salesReturns,purchaseReturns]=await Promise.all([
      fetchAll(supabase.from("document_lines").select("document_id,line_total").in("document_id",invoiceIds)),
      fetchAll(supabase.from("cash_document_allocations").select("cash_document_id,invoice_document_id,allocated_amount").in("invoice_document_id",invoiceIds)),
      fetchAll(supabase.from("sales_returns").select("id,sales_invoice_document_id,total_amount").in("sales_invoice_document_id",invoiceIds)),
      fetchAll(supabase.from("purchase_returns").select("id,purchase_invoice_document_id,total_amount").in("purchase_invoice_document_id",invoiceIds))
     ]);
     const returnRows=[...salesReturns.map((row:any)=>({...row,invoice_id:row.sales_invoice_document_id})),...purchaseReturns.map((row:any)=>({...row,invoice_id:row.purchase_invoice_document_id}))];
     const returnIds=returnRows.map((row:any)=>row.id);
     const returnAllocations=returnIds.length?await fetchAll(supabase.from("cash_document_return_allocations").select("cash_document_id,sales_return_id,purchase_return_id,allocated_amount").in("sales_return_id",salesReturns.map((row:any)=>row.id).concat(["00000000-0000-0000-0000-000000000000"]))):[];
     const purchaseReturnAllocations=returnIds.length?await fetchAll(supabase.from("cash_document_return_allocations").select("cash_document_id,sales_return_id,purchase_return_id,allocated_amount").in("purchase_return_id",purchaseReturns.map((row:any)=>row.id).concat(["00000000-0000-0000-0000-000000000000"]))):[];
     const allReturnAllocations=[...returnAllocations,...purchaseReturnAllocations];
     const cashIds=[...new Set([...invoiceAllocations,...allReturnAllocations].map((row:any)=>row.cash_document_id))];
     const cashDocs=cashIds.length?await fetchAll(supabase.from("cash_documents").select("id,status").in("id",cashIds)):[];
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
    const asOf=new Date().toISOString().slice(0,10);
    const journals=await fetchAll(supabase.from("journals").select("id,journal_date").eq("branch_id",scope.branchId).eq("status","posted").gte("journal_date",sinceDate).lte("journal_date",asOf));
    const journalIds=journals.map((row:any)=>row.id);
    if(journalIds.length){
     const [journalLines,accounts,cashBoxes,bankAccounts]=await Promise.all([
      fetchAll(supabase.from("journal_lines").select("journal_id,account_id,debit,credit").in("journal_id",journalIds)),
      fetchAll(supabase.from("chart_of_accounts").select("id,account_code,account_type,name_ar,name_en").eq("organization_id",scope.organizationId)),
      fetchAll(supabase.from("cash_boxes").select("gl_account_id").eq("branch_id",scope.branchId).eq("is_active",true)),
      fetchAll(supabase.from("bank_accounts").select("gl_account_id").eq("branch_id",scope.branchId).eq("is_active",true))
     ]);
     const accountMap=new Map(accounts.map((row:any)=>[row.id,row]));
     const cashAccountIds=new Set([...cashBoxes,...bankAccounts].map((row:any)=>row.gl_account_id));
     const expenseMap=new Map<string,number>();
     let revenue=0,costs=0,expenses=0,cashIn=0,cashOut=0;
     for(const line of journalLines){const account:any=accountMap.get(line.account_id);if(!account)continue;const debit=Number(line.debit),credit=Number(line.credit);
      if(account.account_type==="revenue")revenue+=credit-debit;
      else if(account.account_type==="cost_of_sales")costs+=debit-credit;
      else if(account.account_type==="expense"){const amount=debit-credit;expenses+=amount;const label=ar?(account.name_ar||account.account_code):(account.name_en||account.name_ar||account.account_code);expenseMap.set(label,(expenseMap.get(label)||0)+amount);}
      if(cashAccountIds.has(line.account_id)){cashIn+=debit;cashOut+=credit;}
     }
     setExpenseBreakdown([...expenseMap.entries()].filter(([,value])=>value>0).map(([label,value])=>({label,value})).sort((a,b)=>b.value-a.value).slice(0,8));
     setProfitCashSnapshot({currency:organization?.data?.base_currency||"EGP",revenue,costs,expenses,net:revenue-costs-expenses,cashIn,cashOut});
    }else setExpenseBreakdown([]);setProfitCashSnapshot({currency:organization?.data?.base_currency||"EGP",revenue:0,costs:0,expenses:0,net:0,cashIn:0,cashOut:0});
   }catch{setProfitCashSnapshot(null);}
   try{
    const [movements,warehouseRows,organizationForStock]=await Promise.all([
     fetchAll(supabase.from("stock_movements").select("product_id,warehouse_id,quantity_in,quantity_out,unit_cost").eq("branch_id",scope.branchId)),
     fetchAll(supabase.from("warehouses").select("id,name_ar,name_en").eq("branch_id",scope.branchId)),
     supabase.from("organizations").select("base_currency").eq("id",scope.organizationId).single()
    ]);
    const stockByItem=new Map<string,{quantity:number;value:number}>(),stockByWarehouse=new Map<string,number>();
    for(const movement of movements){const key=movement.product_id+"|"+movement.warehouse_id;const row=stockByItem.get(key)||{quantity:0,value:0};const net=Number(movement.quantity_in)-Number(movement.quantity_out);row.quantity+=net;row.value+=net*Number(movement.unit_cost);stockByItem.set(key,row);}
    const activeStock=[...stockByItem.entries()].filter(([,row])=>row.quantity>0.000001);
    for(const [key,row] of activeStock){const warehouseId=key.split("|")[1];stockByWarehouse.set(warehouseId,(stockByWarehouse.get(warehouseId)||0)+row.value);}
    const warehouseNames=new Map(warehouseRows.map((row:any)=>[row.id,ar?(row.name_ar):(row.name_en||row.name_ar)]));
    setTopWarehouses([...stockByWarehouse.entries()].filter(([,value])=>value>0).map(([id,value])=>({label:String(warehouseNames.get(id)||id),value})).sort((a,b)=>b.value-a.value).slice(0,5));
    setInventorySnapshot({currency:organizationForStock.data?.base_currency||"EGP",value:activeStock.reduce((sum,[,row])=>sum+row.value,0),items:new Set(activeStock.map(([key])=>key.split("|")[0])).size});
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
 useEffect(()=>{void load();},[language,dateRange.from,dateRange.to]);
 const monthly=useMemo<Monthly[]>(()=>{
  const months:Monthly[]=[];const now=new Date();
  const endDate=dateRange.to?new Date(dateRange.to+"T00:00:00"):now;
  let startDate=dateRange.from?new Date(dateRange.from+"T00:00:00"):new Date(now.getFullYear(),now.getMonth()-5,1);
  const monthSpan=(endDate.getFullYear()-startDate.getFullYear())*12+endDate.getMonth()-startDate.getMonth();
  if(monthSpan>11)startDate=new Date(endDate.getFullYear(),endDate.getMonth()-11,1);
  for(let d=new Date(startDate.getFullYear(),startDate.getMonth(),1);d<=endDate;d.setMonth(d.getMonth()+1)){
   const key=d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0");
   const rows=trendRows.filter(r=>r.document_date.slice(0,7)===key);
   const count=rows.length,sales=rows.filter(r=>r.document_type.startsWith("sales")).length,purchases=rows.filter(r=>r.document_type.startsWith("purchase")).length;
   months.push({label:d.toLocaleDateString(ar?"ar-EG":"en-GB",{month:"short",year:"2-digit"}),count,sales,purchases});
  }
  return months;
 },[trendRows,ar,dateRange]);
 const typeCounts=useMemo(()=>{const map=new Map<string,number>();for(const row of trendRows)map.set(row.document_type,(map.get(row.document_type)||0)+1);return [...map.entries()].sort((a,b)=>b[1]-a[1]).slice(0,8);},[trendRows]);

 const baseFinance=financeTotals.find(row=>row.currency===baseCurrency);const cards=[{key:"products",value:stats.products,icon:Package,dest:"products" as TranslationKey},{key:"warehouses",value:stats.warehouses,icon:Boxes,dest:"warehouses" as TranslationKey},{key:"parties",value:stats.parties,icon:Users,dest:"parties" as TranslationKey},{key:"documents",value:stats.documents,icon:Activity,dest:"reports" as TranslationKey},{key:"salesInvoices",value:baseFinance?.sales??0,icon:ShoppingCart,dest:"sales" as TranslationKey},{key:"purchaseInvoices",value:baseFinance?.purchases??0,icon:ShoppingBag,dest:"purchases" as TranslationKey},{key:"cashBalance",value:treasurySnapshot?.cash??0,icon:Activity,dest:"treasury" as TranslationKey},{key:"bankBalance",value:treasurySnapshot?.bank??0,icon:Activity,dest:"treasury" as TranslationKey},{key:"inventoryValue",value:inventorySnapshot?.value??0,icon:Boxes,dest:"warehouses" as TranslationKey},{key:"receivables",value:arApSnapshot?.receivables??0,icon:Users,dest:"sales" as TranslationKey},{key:"payables",value:arApSnapshot?.payables??0,icon:Users,dest:"purchases" as TranslationKey},{key:"expenses",value:profitCashSnapshot?.expenses??0,icon:Activity,dest:"accounting" as TranslationKey},{key:"netProfit",value:profitCashSnapshot?.net??0,icon:Activity,dest:"reports" as TranslationKey},{key:"cashIn",value:profitCashSnapshot?.cashIn??0,icon:Activity,dest:"treasury" as TranslationKey},{key:"cashOut",value:profitCashSnapshot?.cashOut??0,icon:Activity,dest:"treasury" as TranslationKey}];
 const visibleCards=cards.filter(card=>widgetKeys?widgetKeys.includes(card.key):true).sort((a,b)=>(widgetKeys||[]).indexOf(a.key)-(widgetKeys||[]).indexOf(b.key));
 const visibleCharts=chartKeys||["trend","comparison","typeDistribution"];
 const documentName=(v:string)=>t[v as keyof typeof t]||t.other,statusName=(v:string)=>t[v as keyof typeof t]||v;
 const chartColors=["#3b82f6","#10b981","#f59e0b","#a78bfa","#f472b6","#06b6d4","#f97316","#94a3b8"];
 const chartNumber=(value:number)=>value.toLocaleString(ar?"ar-EG":"en-US",{maximumFractionDigits:2});
 const renderChart=(key:string)=>{
  const ranking=(title:string,rows:RankRow[])=>{
   const max=Math.max(1,...rows.map(row=>row.value));
   return <article className="panel analytics-panel"><div className="panel-heading"><div><h2>{title}</h2><p>{t.period} · {baseCurrency}</p></div><BarChart3 size={20}/></div>{rows.length===0?<div className="empty-state">{t.noChart}</div>:<div className="ranking-chart">{rows.map((row,i)=><div className="ranking-row" key={row.label}><div className="ranking-label"><span>{row.label}</span><strong>{chartNumber(row.value)}</strong></div><div className="ranking-track"><span style={{width:`${Math.max(0,row.value/max*100)}%`,background:chartColors[i%chartColors.length]}}/></div></div>)}</div>}</article>;
  };
  const outputChart=(title:string,data:OutputSnapshot|null,icon:ReactNode)=>{
   const max=Math.max(1,data?.planned||0,data?.accepted||0);
   return <article className="panel analytics-panel"><div className="panel-heading"><div><h2>{title}</h2><p>{t.period}</p></div>{icon}</div>{!data?<div className="empty-state">{t.noChart}</div>:<div className="output-chart">{[{label:t.planned,value:data.planned,color:"#64748b"},{label:t.accepted,value:data.accepted,color:"#10b981"}].map(row=><div className="output-chart-row" key={row.label}><div><span>{row.label}</span><strong>{chartNumber(row.value)}</strong></div><div className="output-chart-track"><span style={{width:`${row.value/max*100}%`,background:row.color}}/></div></div>)}</div>}</article>;
  };
  if(key==="purchaseSalesRatio"){const sales=baseFinance?.sales??0,purchases=baseFinance?.purchases??0,ratio=sales>0?purchases/sales*100:0;return <article className="panel analytics-panel"><div className="panel-heading"><div><h2>{t.purchaseSalesRatio}</h2><p>{t.period} · {baseCurrency}</p></div><ShoppingCart size={20}/></div><div className="ratio-summary"><strong>{sales>0?ratio.toLocaleString(ar?"ar-EG":"en-US",{maximumFractionDigits:1})+"%":"—"}</strong><span>{ar?"قيمة المشتريات ÷ قيمة المبيعات":"Purchase value ÷ sales value"}</span><div className="ranking-track"><span style={{width:Math.min(100,Math.max(0,ratio))+"%"}}/></div><small>{ar?"المبيعات":"Sales"}: {chartNumber(sales)} · {ar?"المشتريات":"Purchases"}: {chartNumber(purchases)}</small></div></article>;}
  if(key==="cashMovement")return <article className="panel analytics-panel"><div className="panel-heading"><div><h2>{t.cashMovement}</h2><p>{t.period} · {baseCurrency}</p></div><Activity size={20}/></div>{!profitCashSnapshot?<div className="empty-state">{t.noChart}</div>:<div className="output-chart">{[{label:ar?"داخل":"Inflow",value:profitCashSnapshot.cashIn},{label:ar?"خارج":"Outflow",value:profitCashSnapshot.cashOut}].map(row=><div className="output-chart-row" key={row.label}><div><span>{row.label}</span><strong>{chartNumber(row.value)}</strong></div><div className="output-chart-track"><span style={{width:(row.value/Math.max(1,profitCashSnapshot.cashIn,profitCashSnapshot.cashOut)*100)+"%"}}/></div></div>)}<div className="analytics-footnote">{ar?"صافي الحركة النقدية":"Net cash movement"}: <strong>{chartNumber(profitCashSnapshot.cashIn-profitCashSnapshot.cashOut)} {baseCurrency}</strong></div></div>}</article>;
  if(key==="expenseAllocation")return ranking(t.expenseAllocation,expenseBreakdown);
  if(key==="topCustomers")return ranking(t.topCustomersChart,topCustomers);
  if(key==="topProducts")return ranking(t.topProductsChart,topProducts);
  if(key==="topWarehouses")return ranking(t.warehouseChart,topWarehouses);
  if(key==="production")return outputChart(t.productionChart,productionSnapshot,<Boxes size={20}/>);
  if(key==="subcontracting")return outputChart(t.subcontractingChart,subcontractSnapshot,<ShoppingBag size={20}/>);
  if(key==="trend"){
   const max=Math.max(1,...monthly.map(m=>m.count));
   const points=monthly.map((m,i)=>({x:28+i*60,y:126-(m.count/max)*98,...m}));
   return <article className="panel analytics-panel"><div className="panel-heading"><div><h2>{t.trend}</h2><p>{t.period}</p></div><Activity size={20}/></div>{trendRows.length===0?<div className="empty-state">{t.noChart}</div>:<div className="svg-chart-wrap"><svg className="svg-chart line-chart" viewBox="0 0 360 166" role="img" aria-label={t.trend}><line x1="20" y1="28" x2="342" y2="28" className="chart-gridline"/><line x1="20" y1="77" x2="342" y2="77" className="chart-gridline"/><line x1="20" y1="126" x2="342" y2="126" className="chart-gridline"/><polyline points={points.map(p=>`${p.x},${p.y}`).join(" ")} className="chart-line"/>{points.map((p,i)=><g key={i}><circle cx={p.x} cy={p.y} r="4" className="chart-point"><title>{p.label}: {p.count}</title></circle><text x={p.x} y="151" textAnchor="middle" className="chart-axis-label">{p.label}</text><text x={p.x} y={Math.max(15,p.y-10)} textAnchor="middle" className="chart-value-label">{p.count}</text></g>)}</svg></div>}<div className="analytics-footnote">{t.volume}: <strong>{trendRows.length.toLocaleString(ar?"ar-EG":"en-US")}</strong></div></article>;
  }
  if(key==="comparison"){
   const max=Math.max(1,...monthly.flatMap(m=>[m.sales,m.purchases]));
   return <article className="panel analytics-panel"><div className="panel-heading"><div><h2>{t.comparison}</h2><p>{ar?"عدد المستندات شهرياً":"Monthly document count"}</p></div><ShoppingCart size={20}/></div><div className="svg-chart-wrap"><svg className="svg-chart grouped-chart" viewBox="0 0 360 166" role="img" aria-label={t.comparison}><line x1="18" y1="126" x2="344" y2="126" className="chart-gridline"/><line x1="18" y1="76" x2="344" y2="76" className="chart-gridline"/>{monthly.map((m,i)=>{const x=27+i*54;const sh=m.sales/max*92,ph=m.purchases/max*92;return <g key={i}><rect x={x} y={126-sh} width="17" height={sh} rx="4" fill="#3b82f6"><title>{t.salesLabel}: {m.sales}</title></rect><rect x={x+20} y={126-ph} width="17" height={ph} rx="4" fill="#10b981"><title>{t.purchasesLabel}: {m.purchases}</title></rect><text x={x+18} y="148" textAnchor="middle" className="chart-axis-label">{m.label}</text></g>;})}</svg></div><div className="chart-legend"><span><i className="legend-sales"/>{t.salesLabel}</span><span><i className="legend-purchases"/>{t.purchasesLabel}</span></div></article>;
  }
  if(key==="typeDistribution"){
   const total=typeCounts.reduce((sum,[,count])=>sum+count,0),circumference=2*Math.PI*48;
   let offset=0;
   return <article className="panel analytics-panel"><div className="panel-heading"><div><h2>{t.typeDistribution}</h2><p>{t.period}</p></div><ClipboardList size={20}/></div>{!total?<div className="empty-state">{t.noChart}</div>:<div className="donut-chart-layout"><div className="donut-chart-wrap"><svg viewBox="0 0 140 140" className="donut-chart" role="img" aria-label={t.typeDistribution}><circle cx="70" cy="70" r="48" fill="none" stroke="var(--chart-track)" strokeWidth="18"/>{typeCounts.map(([type,count],i)=>{const length=count/total*circumference;const current=offset;offset+=length;return <circle key={type} cx="70" cy="70" r="48" fill="none" stroke={chartColors[i%chartColors.length]} strokeWidth="18" strokeDasharray={`${length} ${circumference-length}`} strokeDashoffset={-current} transform="rotate(-90 70 70)"><title>{documentName(type)}: {count}</title></circle>;})}<text x="70" y="66" textAnchor="middle" className="donut-total">{total.toLocaleString(ar?"ar-EG":"en-US")}</text><text x="70" y="83" textAnchor="middle" className="donut-caption">{ar?"مستند":"Documents"}</text></svg></div><div className="donut-legend">{typeCounts.map(([type,count],i)=><div key={type}><span><i style={{background:chartColors[i%chartColors.length]}}/>{documentName(type)}</span><strong>{(count/total*100).toLocaleString(ar?"ar-EG":"en-US",{maximumFractionDigits:1})}%</strong></div>)}</div></div>}</article>;
  }
  return null;
 };
 return <section>
  <div className="page-heading"><div><div className="eyebrow">MS Factory ERP</div><h1>{t.title}</h1><p>{t.subtitle}</p></div><div className="dashboard-actions"><div className="dashboard-tabs"><button className={view==="overview"?"selected":""} onClick={()=>setView("overview")}>{t.title}</button><button className={view==="analytics"?"selected":""} onClick={()=>setView("analytics")}><BarChart3 size={15}/>{t.analytics}</button></div><button className="catalog-button" onClick={()=>void load()} disabled={loading}><RefreshCw size={15}/>{t.refresh}</button></div></div>
  <DateRangeFilter language={language} onChange={(from,to)=>setDateRange({from,to})}/>
  {error&&<div className="auth-message error" role="alert">{error}</div>}
  {selectedDocument&&<div className="modal-backdrop document-detail-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget&&!detailLoading)setSelectedDocument(null);}}><div className="catalog-modal wide document-detail-modal" role="dialog" aria-modal="true"><div className="document-detail-heading"><div><span className="eyebrow">{ar?"تفاصيل المستند":"Document details"}</span><h2>{selectedDocument.document_number}</h2><p>{selectedDocument.document_date}</p></div><button className="catalog-button" onClick={()=>setSelectedDocument(null)} disabled={detailLoading}><X size={17}/></button></div>{detailLoading?<div className="empty-state">{t.loading}</div>:detailError?<div className="auth-message error">{detailError}</div>:documentDetail&&<><div className="document-detail-meta"><div><small>{t.type}</small><strong>{documentName(documentDetail.document_type)}</strong></div><div><small>{t.date}</small><strong>{formatDate(documentDetail.document_date)}</strong></div><div><small>{ar?"الطرف":"Party"}</small><strong>{documentDetail.party?(ar?documentDetail.party.name_ar:(documentDetail.party.name_en||documentDetail.party.name_ar)):"—"}</strong></div><div><small>{t.status}</small><strong>{statusName(documentDetail.status)}</strong></div></div>{documentDetail.notes&&<p>{documentDetail.notes}</p>}<div className="table-wrap document-detail-lines"><table><thead><tr><th>{ar?"الصنف":"Item"}</th><th>{ar?"المقاس/اللون":"Variant"}</th><th>{ar?"الكمية":"Qty"}</th><th>{ar?"سعر الوحدة":"Unit price"}</th><th>{ar?"الخصم":"Discount"}</th><th>{t.volume}</th></tr></thead><tbody>{documentDetail.lines.map((line:any)=><tr key={line.id}><td>{ar?line.product?.name_ar:(line.product?.name_en||line.product?.name_ar)||line.product?.sku||"—"}</td><td>{[line.variant?.size_code,line.variant?.color_code].filter(Boolean).join(" / ")||"—"}</td><td>{Number(line.quantity).toLocaleString(ar?"ar-EG":"en-US")}</td><td>{Number(line.unit_price).toLocaleString(ar?"ar-EG":"en-US")}</td><td>{Number(line.discount_amount).toLocaleString(ar?"ar-EG":"en-US")}</td><td>{Number(line.line_total).toLocaleString(ar?"ar-EG":"en-US")}</td></tr>)}</tbody></table></div><div className="document-detail-total"><span>{ar?"إجمالي المستند":"Document total"}</span><strong>{documentDetail.lines.reduce((sum:number,line:any)=>sum+Number(line.line_total),0).toLocaleString(ar?"ar-EG":"en-US")} {documentDetail.currency_code}</strong></div></>}</div></div>}
  {view==="overview"?<>
   <section className="metrics">{visibleCards.map(({key,value,icon:Icon,dest})=><button type="button" className="metric-card metric-card-clickable" key={key} onClick={()=>onNavigate?.(dest)}><div className="metric-top"><span>{t[key as keyof typeof t]}</span><div className="metric-icon"><Icon size={19}/></div></div><strong>{value.toLocaleString(ar?"ar-EG":"en-US")}</strong><small>{t.open}<ArrowUpRight size={12}/></small></button>)}</section>{treasurySnapshot&&<section className="dashboard-financial-summary"><div className="panel-heading"><div><h2>{ar?"أرصدة الخزائن والبنوك":"Cash & Bank Balances"}</h2><p>{ar?"بالعملة الأساسية":"In base currency"}</p></div><Activity size={19}/></div><div className="dashboard-financial-grid"><article className="panel dashboard-financial-card"><strong>{ar?"الخزائن":"Cash"}</strong><div><span>{ar?"الرصيد":"Balance"}</span><b>{treasurySnapshot.cash.toLocaleString(ar?"ar-EG":"en-US",{minimumFractionDigits:2,maximumFractionDigits:2})} {treasurySnapshot.currency}</b></div></article><article className="panel dashboard-financial-card"><strong>{ar?"البنوك":"Banks"}</strong><div><span>{ar?"الرصيد":"Balance"}</span><b>{treasurySnapshot.bank.toLocaleString(ar?"ar-EG":"en-US",{minimumFractionDigits:2,maximumFractionDigits:2})} {treasurySnapshot.currency}</b></div></article></div></section>}{inventorySnapshot&&<section className="dashboard-financial-summary"><div className="panel-heading"><div><h2>{ar?"تقييم المخزون":"Inventory Valuation"}</h2><p>{ar?"حسب حركات المخزون المسجلة":"Based on recorded stock movements"}</p></div><Boxes size={19}/></div><div className="dashboard-financial-grid"><article className="panel dashboard-financial-card"><strong>{ar?"قيمة المخزون":"Inventory Value"}</strong><div><span>{ar?"القيمة":"Value"}</span><b>{inventorySnapshot.value.toLocaleString(ar?"ar-EG":"en-US",{minimumFractionDigits:2,maximumFractionDigits:2})} {inventorySnapshot.currency}</b></div></article><article className="panel dashboard-financial-card"><strong>{ar?"أصناف لها رصيد":"Items with Stock"}</strong><div><span>{ar?"عدد الأصناف":"Items"}</span><b>{inventorySnapshot.items.toLocaleString(ar?"ar-EG":"en-US")}</b></div></article></div></section>}{profitCashSnapshot&&<section className="dashboard-financial-summary"><div className="panel-heading"><div><h2>{ar?"الربحية والتدفقات النقدية":"Profitability & Cash Flow"}</h2><p>{t.lastSixMonths}</p></div><Activity size={19}/></div><div className="dashboard-financial-grid">{[{key:"revenue",label:ar?"الإيرادات":"Revenue",value:profitCashSnapshot.revenue},{key:"net",label:ar?"صافي الربح":"Net Profit",value:profitCashSnapshot.net},{key:"cashIn",label:ar?"التدفقات الداخلة":"Cash Inflow",value:profitCashSnapshot.cashIn},{key:"cashOut",label:ar?"التدفقات الخارجة":"Cash Outflow",value:profitCashSnapshot.cashOut}].map(item=><article className="panel dashboard-financial-card" key={item.key}><strong>{item.label}</strong><div><span>{item.key==="net"?(ar?"صافي":"Net"):(ar?"القيمة":"Value")}</span><b>{item.value.toLocaleString(ar?"ar-EG":"en-US",{minimumFractionDigits:2,maximumFractionDigits:2})} {profitCashSnapshot.currency}</b></div></article>)}</div></section>}{dueSnapshot&&(dueSnapshot.overdueCount>0||dueSnapshot.dueSoonCount>0)&&<section className="dashboard-financial-summary"><div className="panel-heading"><div><h2>{t.dueAlerts}</h2><p>{ar?"الفواتير المرحلة المستحقة":"Posted invoices with outstanding balances"}</p></div><Activity size={19}/></div><div className="dashboard-financial-grid"><article className="panel dashboard-financial-card"><strong>{t.overdue}</strong><div><span>{dueSnapshot.overdueCount.toLocaleString(ar?"ar-EG":"en-US")} {ar?"مستند":"documents"}</span><b>{dueSnapshot.overdue.toLocaleString(ar?"ar-EG":"en-US",{minimumFractionDigits:2,maximumFractionDigits:2})} {dueSnapshot.currency}</b></div></article><article className="panel dashboard-financial-card"><strong>{t.dueSoon}</strong><div><span>{dueSnapshot.dueSoonCount.toLocaleString(ar?"ar-EG":"en-US")} {ar?"مستند":"documents"}</span><b>{dueSnapshot.dueSoon.toLocaleString(ar?"ar-EG":"en-US",{minimumFractionDigits:2,maximumFractionDigits:2})} {dueSnapshot.currency}</b></div></article></div></section>}{arApSnapshot&&<section className="dashboard-financial-summary"><div className="panel-heading"><div><h2>{ar?"المديونيات القائمة":"Outstanding Receivables & Payables"}</h2><p>{ar?"بعد التسويات والمرتجعات المرحلة":"After posted allocations and returns"}</p></div><Activity size={19}/></div><div className="dashboard-financial-grid"><article className="panel dashboard-financial-card"><strong>{ar?"مستحق من العملاء":"Customer Receivables"}</strong><div><span>{ar?"الرصيد":"Balance"}</span><b>{arApSnapshot.receivables.toLocaleString(ar?"ar-EG":"en-US",{minimumFractionDigits:2,maximumFractionDigits:2})} {arApSnapshot.currency}</b></div></article><article className="panel dashboard-financial-card"><strong>{ar?"مستحق للموردين":"Supplier Payables"}</strong><div><span>{ar?"الرصيد":"Balance"}</span><b>{arApSnapshot.payables.toLocaleString(ar?"ar-EG":"en-US",{minimumFractionDigits:2,maximumFractionDigits:2})} {arApSnapshot.currency}</b></div></article></div></section>}{financeTotals.length>0&&<section className="dashboard-financial-summary"><div className="panel-heading"><div><h2>{t.financialSnapshot}</h2><p>{t.lastSixMonths}</p></div><Activity size={19}/></div><div className="dashboard-financial-grid">{financeTotals.map(row=><article className="panel dashboard-financial-card" key={row.currency}><strong>{row.currency}</strong><div><span>{t.salesValue}</span><b>{row.sales.toLocaleString(ar?"ar-EG":"en-US",{minimumFractionDigits:2,maximumFractionDigits:2})}</b></div><div><span>{t.purchaseValue}</span><b>{row.purchases.toLocaleString(ar?"ar-EG":"en-US",{minimumFractionDigits:2,maximumFractionDigits:2})}</b></div></article>)}</div></section>}
   <article className="panel activity-panel"><div className="panel-heading"><div><h2>{t.recent}</h2><p>{t.subtitle}</p></div><ClipboardList size={20}/></div>
    <div className="table-wrap"><table><thead><tr><th>{t.number}</th><th>{t.type}</th><th>{t.date}</th><th>{t.status}</th></tr></thead><tbody>{recent.map(row=><tr key={row.id} className="clickable-document-row" onClick={()=>void openDocument(row)} tabIndex={0} onKeyDown={e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();void openDocument(row);}}}><td className="document-number">{row.document_number}</td><td>{documentName(row.document_type)}</td><td>{formatDate(row.document_date)}</td><td><span className={`status status-${row.status}`}>{statusName(row.status)}</span></td></tr>)}</tbody></table>{loading&&<div className="empty-state">{t.loading}</div>}{!loading&&recent.length===0&&<div className="empty-state">{t.empty}</div>}</div>
   </article>
  </>:<div className="analytics-workspace"><div className="dashboard-chart-grid">{visibleCharts.map(key=><div className="dashboard-chart-slot" key={key}>{renderChart(key)}</div>)}</div>{visibleCharts.length===0&&<div className="empty-state">{ar?"لم تختر أي رسم بياني. يمكنك تفعيل الرسوم من الإعدادات.":"No charts selected. Enable charts in Settings."}</div>}</div>}
 </section>;
}
