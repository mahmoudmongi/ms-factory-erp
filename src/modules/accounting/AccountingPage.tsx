import { formatDate } from "../../lib/format";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Plus, BookOpen, Calculator, CalendarDays, RefreshCw, CheckCircle2 } from "lucide-react";
import type { Language } from "../../i18n";
import type { Json, Tables } from "../../lib/database.types";
import { supabase } from "../../lib/supabase";
import { getErpScope, getDatabaseError, localDateString } from "../../lib/erp";

type Account=Pick<Tables<"chart_of_accounts">,"id"|"account_code"|"name_ar"|"name_en"|"account_type"|"normal_balance"|"allow_posting"|"is_active"|"parent_account_id">;
type Period=Pick<Tables<"financial_periods">,"id"|"period_code"|"start_date"|"end_date"|"status">;
type Journal=Pick<Tables<"journals">,"id"|"journal_number"|"journal_date"|"description"|"status"|"reversal_of">;
type JournalLine=Pick<Tables<"journal_lines">,"journal_id"|"account_id"|"account_code"|"debit"|"credit"|"description">;
type JournalDraftLine={accountId:string;debit:string;credit:string;description:string};
type AccountType="asset"|"liability"|"equity"|"revenue"|"expense"|"cost_of_sales";
type StatementType="trial_balance"|"income_statement"|"balance_sheet";
type StatementRow={account_id:string|null;account_code:string;account_name_ar:string;account_name_en:string|null;account_type:string;normal_balance:string;opening_debit:number;opening_credit:number;period_debit:number;period_credit:number;closing_debit:number;closing_credit:number;base_currency:string;is_synthetic:boolean};

const words={
 ar:{title:"الحسابات العامة",subtitle:"دليل الحسابات والفترات المالية والقيود اليومية",accounts:"دليل الحسابات",reports:"القوائم المالية",trialBalance:"ميزان المراجعة",incomeStatement:"قائمة الدخل",balanceSheet:"الميزانية العمومية",reportFrom:"من تاريخ",reportTo:"حتى تاريخ",runReport:"عرض التقرير",openingDebit:"أول المدة مدين",openingCredit:"أول المدة دائن",periodDebit:"الحركة مدينة",periodCredit:"الحركة دائنة",closingDebit:"آخر المدة مدين",closingCredit:"آخر المدة دائن",journals:"القيود اليومية",periods:"الفترات المالية",addAccount:"إضافة حساب",addJournal:"إنشاء قيد",addPeriod:"إنشاء فترة",seed:"تهيئة دليل حسابات افتراضي",code:"كود الحساب",name:"اسم الحساب",nameAr:"الاسم بالعربية",nameEn:"الاسم بالإنجليزية",type:"نوع الحساب",normal:"طبيعة الحساب",debit:"مدين",credit:"دائن",asset:"أصول",liability:"التزامات",equity:"حقوق ملكية",revenue:"إيرادات",expense:"مصروفات",cost_of_sales:"تكلفة المبيعات",posting:"يقبل الترحيل",number:"رقم القيد",date:"التاريخ",description:"البيان",debitAccount:"الحساب المدين",creditAccount:"الحساب الدائن",amount:"المبلغ",lineAccount:"الحساب",lineDescription:"بيان السطر",addLine:"إضافة سطر",removeLine:"حذف",totalDebit:"إجمالي المدين",totalCredit:"إجمالي الدائن",difference:"الفرق",status:"الحالة",draft:"مسودة",posted:"مرحل",open:"مفتوحة",closed:"مغلقة",close:"إغلاق الفترة",closing:"جارٍ الإغلاق…",periodCode:"كود الفترة",from:"من تاريخ",to:"إلى تاريخ",search:"ابحث بالكود أو اسم الحساب...",create:"حفظ",cancel:"إلغاء",actions:"الإجراءات",post:"ترحيل القيد",postingNow:"جارٍ الترحيل…",reverse:"عكس القيد",reversalReason:"سبب عكس القيد",reversalDate:"تاريخ القيد العكسي",reverseConfirm:"سيتم إنشاء قيد عكسي مرحّل مع الاحتفاظ بالقيد الأصلي وسجل التدقيق.",reversed:"تم عكسه",reversalJournal:"قيد عكسي",reverseDone:"تم إنشاء وترحيل القيد العكسي.",refresh:"تحديث",countAccounts:"عدد الحسابات",countJournals:"عدد القيود",countPeriods:"الفترات المالية",balance:"إجمالي المدين / الدائن",required:"أكمل الحقول المطلوبة وتأكد من صحة المبلغ والتاريخ.",sameAccount:"يجب اختيار حسابين مختلفين.",saved:"تم حفظ المستند بنجاح.",postedMsg:"تم ترحيل القيد بعد التحقق من التوازن والفترة والصلاحيات.",seeded:"تم تهيئة دليل الحسابات وتفعيل حسابات التشغيل المطلوبة.",noAccounts:"أضف دليل الحسابات أولاً أو استخدم التهيئة الافتراضية.",empty:"لا توجد بيانات مسجلة.",demo:"لا يتم ترحيل أي قيد إلا إذا كان متوازناً، وحساباته نشطة وتقبل الترحيل، وتاريخه داخل فترة مالية مفتوحة.",header:"حساب تجميعي",account:"حساب تفصيلي"},
 en:{title:"General Ledger",subtitle:"Chart of accounts, financial periods and journal entries",accounts:"Chart of Accounts",reports:"Financial Statements",trialBalance:"Trial Balance",incomeStatement:"Income Statement",balanceSheet:"Balance Sheet",reportFrom:"From Date",reportTo:"To Date",runReport:"Generate Report",openingDebit:"Opening Debit",openingCredit:"Opening Credit",periodDebit:"Period Debit",periodCredit:"Period Credit",closingDebit:"Closing Debit",closingCredit:"Closing Credit",journals:"Journal Entries",periods:"Financial Periods",addAccount:"Add Account",addJournal:"Create Journal",addPeriod:"Create Period",seed:"Set Up Default Chart",code:"Account Code",name:"Account Name",nameAr:"Arabic Name",nameEn:"English Name",type:"Account Type",normal:"Normal Balance",debit:"Debit",credit:"Credit",asset:"Assets",liability:"Liabilities",equity:"Equity",revenue:"Revenue",expense:"Expenses",cost_of_sales:"Cost of Sales",posting:"Allow Posting",number:"Journal No.",date:"Date",description:"Description",debitAccount:"Debit Account",creditAccount:"Credit Account",amount:"Amount",lineAccount:"Account",lineDescription:"Line Description",addLine:"Add Line",removeLine:"Remove",totalDebit:"Total Debit",totalCredit:"Total Credit",difference:"Difference",status:"Status",draft:"Draft",posted:"Posted",open:"Open",closed:"Closed",close:"Close Period",closing:"Closing…",periodCode:"Period Code",from:"Start Date",to:"End Date",search:"Search account code or name...",create:"Save",cancel:"Cancel",actions:"Actions",post:"Post Journal",postingNow:"Posting…",reverse:"Reverse Journal",reversalReason:"Reversal reason",reversalDate:"Reversal date",reverseConfirm:"A new posted reversal journal will be created. The original journal and audit history will remain unchanged.",reversed:"Reversed",reversalJournal:"Reversal journal",reverseDone:"Reversal journal created and posted.",refresh:"Refresh",countAccounts:"Accounts",countJournals:"Journals",countPeriods:"Financial Periods",balance:"Total Debit / Credit",required:"Complete the required fields and enter a valid amount and date.",sameAccount:"Select two different accounts.",saved:"Record saved successfully.",postedMsg:"Journal posted after balance, period and permission checks.",seeded:"Default chart set up and required workflow accounts activated.",noAccounts:"Add accounts first or use the default chart setup.",empty:"No records found.",demo:"A journal can only be posted when balanced, all accounts are active and postable, and its date falls within exactly one open financial period.",header:"Control Account",account:"Posting Account"}
};

type DefaultHeader={code:string;ar:string;en:string;type:AccountType;normal:"debit"|"credit";posting:boolean};
const defaultHeaders:DefaultHeader[]=[
 {code:"1000",ar:"الأصول",en:"Assets",type:"asset" as AccountType,normal:"debit",posting:false},
 {code:"2000",ar:"الالتزامات",en:"Liabilities",type:"liability" as AccountType,normal:"credit",posting:false},
 {code:"3000",ar:"حقوق الملكية",en:"Equity",type:"equity" as AccountType,normal:"credit",posting:false},
 {code:"4000",ar:"الإيرادات",en:"Revenue",type:"revenue" as AccountType,normal:"credit",posting:false},
 {code:"5000",ar:"تكلفة المبيعات",en:"Cost of Sales",type:"cost_of_sales" as AccountType,normal:"debit",posting:false},
 {code:"6000",ar:"المصروفات",en:"Expenses",type:"expense" as AccountType,normal:"debit",posting:false},
 {code:"7000",ar:"تكاليف التصنيع",en:"Manufacturing Costs",type:"cost_of_sales" as AccountType,normal:"debit",posting:false}
];
type DefaultLeaf=[string,string,string,AccountType,"debit"|"credit",string];
const defaultLeaves:DefaultLeaf[]=[
 ["1100","الخزينة","Cash","asset","debit","1000"],["1110","البنوك","Banks","asset","debit","1000"],
 ["1200","العملاء","Accounts Receivable","asset","debit","1000"],["1250","سلف العاملين","Employee Advances Receivable","asset","debit","1000"],["1300","مخزون خامات","Raw Materials Inventory","asset","debit","1000"],
 ["1310","مخزون تحت التشغيل","Work in Progress","asset","debit","1000"],["1320","مخزون إنتاج تام","Finished Goods Inventory","asset","debit","1000"],
 ["1330","مخزون بضاعة مشتراة","Purchased Goods Inventory","asset","debit","1000"],["2100","الموردون","Accounts Payable","liability","credit","2000"],
 ["2200","ضريبة قيمة مضافة مستحقة","VAT Payable","liability","credit","2000"],["2210","تكاليف تصنيع مستحقة","Accrued Manufacturing Costs","liability","credit","2000"],["2220","رواتب وأجور مستحقة","Payroll Payable","liability","credit","2000"],["2230","استقطاعات رواتب مستحقة","Payroll Deductions Payable","liability","credit","2000"],["3100","رأس المال","Capital","equity","credit","3000"],
 ["3200","الأرباح المحتجزة","Retained Earnings","equity","credit","3000"],["4100","إيرادات المبيعات","Sales Revenue","revenue","credit","4000"],
 ["4200","مردودات المبيعات","Sales Returns","revenue","debit","4000"],["5100","تكلفة البضاعة المباعة","Cost of Goods Sold","cost_of_sales","debit","5000"],
 ["6100","مصروفات تشغيل","Operating Expenses","expense","debit","6000"],["6110","مصروفات الرواتب والأجور","Salaries and Wages Expense","expense","debit","6000"],["7100","تكاليف تصنيع مباشرة","Direct Manufacturing Costs","cost_of_sales","debit","7000"],
 ["7200","تكاليف تشغيل لدى الغير","Subcontracting Costs","cost_of_sales","debit","7000"],
 ["7300","هالك إنتاج","Manufacturing Waste","cost_of_sales","debit","7000"],
 ["4900","أرباح فروق الجرد","Inventory Count Gains","revenue","credit","4000"],["6400","خسائر فروق الجرد","Inventory Count Losses","expense","debit","6000"]
];

export default function AccountingPage({language,canWrite=true,canManageSettings=false,accountsOnly=false,hideAccounts=false}:{language:Language;canWrite?:boolean;canManageSettings?:boolean;accountsOnly?:boolean;hideAccounts?:boolean}){
 const ar=language==="ar",t=words[language];
 const [tab,setTab]=useState<"accounts"|"journals"|"periods"|"reports">(hideAccounts&&!accountsOnly?"journals":"accounts");
 const [reportType,setReportType]=useState<StatementType>("trial_balance"),[reportStart,setReportStart]=useState(String(new Date().getFullYear())+"-01-01"),[reportEnd,setReportEnd]=useState(localDateString()),[statementRows,setStatementRows]=useState<StatementRow[]>([]),[reportLoading,setReportLoading]=useState(false);
 const [accounts,setAccounts]=useState<Account[]>([]),[periods,setPeriods]=useState<Period[]>([]),[journals,setJournals]=useState<Journal[]>([]),[lines,setLines]=useState<JournalLine[]>([]),[baseCurrency,setBaseCurrency]=useState("EGP");
 const [query,setQuery]=useState(""),[loading,setLoading]=useState(true),[saving,setSaving]=useState(false),[posting,setPosting]=useState(""),[closing,setClosing]=useState("");
 const [error,setError]=useState(""),[notice,setNotice]=useState("");
 const [accountModal,setAccountModal]=useState(false),[journalModal,setJournalModal]=useState(false),[periodModal,setPeriodModal]=useState(false),[reverseModal,setReverseModal]=useState(false);
 const [accountDraft,setAccountDraft]=useState({code:"",nameAr:"",nameEn:"",type:"asset" as AccountType,normal:"debit" as "debit"|"credit",posting:true});
 const [journalDraft,setJournalDraft]=useState({date:localDateString(),description:""});
 const [journalLines,setJournalLines]=useState<JournalDraftLine[]>([{accountId:"",debit:"0",credit:"0",description:""},{accountId:"",debit:"0",credit:"0",description:""}]);
 const [periodDraft,setPeriodDraft]=useState({code:String(new Date().getFullYear()),from:localDateString(new Date(new Date().getFullYear(),0,1)),to:localDateString(new Date(new Date().getFullYear(),11,31))});
 const [reverseDraft,setReverseDraft]=useState({id:"",date:localDateString(),reason:""});

 async function load(){
  if(!supabase){setError("Supabase is not configured.");setLoading(false);return;}
  setLoading(true);setError("");
  try{
   const scope=await getErpScope();
   const [a,p,j,org]=await Promise.all([
    supabase.from("chart_of_accounts").select("id,account_code,name_ar,name_en,account_type,normal_balance,allow_posting,is_active,parent_account_id").eq("organization_id",scope.organizationId).order("account_code"),
    supabase.from("financial_periods").select("id,period_code,start_date,end_date,status").eq("organization_id",scope.organizationId).order("start_date",{ascending:false}),
    supabase.from("journals").select("id,journal_number,journal_date,description,status,reversal_of").eq("branch_id",scope.branchId).order("journal_date",{ascending:false}).limit(300),
    supabase.from("organizations").select("base_currency").eq("id",scope.organizationId).single()
   ]);
   if(a.error)throw a.error;if(p.error)throw p.error;if(j.error)throw j.error;if(org.error)throw org.error;
   setBaseCurrency(org.data.base_currency||"EGP");
   const ids=(j.data||[]).map(x=>x.id);
   const lr=ids.length?await supabase.from("journal_lines").select("journal_id,account_id,account_code,debit,credit,description").in("journal_id",ids):{data:[],error:null};
   if(lr.error)throw lr.error;
   setAccounts((a.data||[]) as Account[]);setPeriods((p.data||[]) as Period[]);setJournals((j.data||[]) as Journal[]);setLines((lr.data||[]) as JournalLine[]);
   const postingAccounts=(a.data||[]).filter(x=>x.is_active&&x.allow_posting);
   setJournalLines(current=>current.map((line,index)=>({...line,accountId:line.accountId||postingAccounts[index]?.id||postingAccounts[0]?.id||""})));
  }catch(e){setError(getDatabaseError(e,language));}finally{setLoading(false);}
 }
 async function loadReport(){
  if(!supabase)return;
  if(!reportStart||!reportEnd||reportEnd<reportStart){setError(t.required);return;}
  setReportLoading(true);setError("");
  try{const scope=await getErpScope();const {data,error}=await supabase.rpc("accounting_financial_statement",{p_branch_id:scope.branchId,p_start_date:reportStart,p_end_date:reportEnd,p_statement_type:reportType});if(error)throw error;setStatementRows((data||[]) as StatementRow[]);}
  catch(e){setError(getDatabaseError(e,language));}finally{setReportLoading(false);}
 }
 useEffect(()=>{void load();},[language]);
 const filtered=useMemo(()=>accounts.filter(a=>[a.account_code,a.name_ar,a.name_en].some(x=>x.toLowerCase().includes(query.trim().toLowerCase()))),[accounts,query]);
 const posted=journals.filter(j=>j.status==="posted");
 const reversedJournalIds=new Set(journals.map(j=>j.reversal_of).filter((id):id is string=>!!id));
 const canReverseToday=periods.some(p=>p.status==="open"&&localDateString()>=p.start_date&&localDateString()<=p.end_date);
 const totalDebit=lines.filter(l=>posted.some(j=>j.id===l.journal_id)).reduce((n,l)=>n+Number(l.debit),0);
 const totalCredit=lines.filter(l=>posted.some(j=>j.id===l.journal_id)).reduce((n,l)=>n+Number(l.credit),0);
 const reportTotals=statementRows.reduce((a,r)=>({openingDebit:a.openingDebit+Number(r.opening_debit),openingCredit:a.openingCredit+Number(r.opening_credit),periodDebit:a.periodDebit+Number(r.period_debit),periodCredit:a.periodCredit+Number(r.period_credit),closingDebit:a.closingDebit+Number(r.closing_debit),closingCredit:a.closingCredit+Number(r.closing_credit)}),{openingDebit:0,openingCredit:0,periodDebit:0,periodCredit:0,closingDebit:0,closingCredit:0});
 const journalDebitTotal=journalLines.reduce((sum,line)=>sum+(Number(line.debit)||0),0);
 const journalCreditTotal=journalLines.reduce((sum,line)=>sum+(Number(line.credit)||0),0);
 const journalBalanced=journalLines.length>=2&&journalDebitTotal>0&&Math.abs(journalDebitTotal-journalCreditTotal)<=0.000001;
 function updateJournalLine(index:number,patch:Partial<JournalDraftLine>){setJournalLines(lines=>lines.map((line,i)=>i===index?{...line,...patch}:line));}
 function addJournalLine(){setJournalLines(lines=>[...lines,{accountId:accounts.find(a=>a.is_active&&a.allow_posting)?.id||"",debit:"0",credit:"0",description:""}]);}
 function removeJournalLine(index:number){setJournalLines(lines=>lines.length>2?lines.filter((_,i)=>i!==index):lines);}
 const typeLabel=(type:string)=>t[type as keyof typeof t]||type;

 async function seedChart(){
  if(!supabase)return;setSaving(true);setError("");setNotice("");
  try{
   const scope=await getErpScope();
   const headers=defaultHeaders.map(a=>({organization_id:scope.organizationId,account_code:a.code,name_ar:a.ar,name_en:a.en,account_type:a.type,normal_balance:a.normal,allow_posting:a.posting,is_active:true}));
   const {error:he}=await supabase.from("chart_of_accounts").upsert(headers,{onConflict:"organization_id,account_code",ignoreDuplicates:true});if(he)throw he;
   const normalizedHeaders=await Promise.all(defaultHeaders.map(a=>supabase!.from("chart_of_accounts").update({name_ar:a.ar,name_en:a.en,account_type:a.type,normal_balance:a.normal,allow_posting:a.posting,is_active:true,parent_account_id:null}).eq("organization_id",scope.organizationId).eq("account_code",a.code)));
   const headerFailure=normalizedHeaders.find(result=>result.error);if(headerFailure?.error)throw headerFailure.error;
   const {data:headerRows,error:hr}=await supabase.from("chart_of_accounts").select("id,account_code").eq("organization_id",scope.organizationId).in("account_code",defaultHeaders.map(x=>x.code));if(hr)throw hr;
   const parent=new Map((headerRows||[]).map(x=>[x.account_code,x.id]));
   const leaves=defaultLeaves.map(([code,nameAr,nameEn,account_type,normal_balance,parentCode])=>({organization_id:scope.organizationId,account_code:code,name_ar:nameAr,name_en:nameEn,account_type,normal_balance,allow_posting:true,is_active:true,parent_account_id:parent.get(parentCode)||null}));
   const {error:le}=await supabase.from("chart_of_accounts").upsert(leaves,{onConflict:"organization_id,account_code",ignoreDuplicates:true});if(le)throw le;
   const normalized=await Promise.all(defaultLeaves.map(([code,name_ar,name_en,account_type,normal_balance,parentCode])=>supabase!.from("chart_of_accounts").update({name_ar,name_en,account_type,normal_balance,allow_posting:true,is_active:true,parent_account_id:parent.get(parentCode)||null}).eq("organization_id",scope.organizationId).eq("account_code",code)));
   const failed=normalized.find(result=>result.error);if(failed?.error)throw failed.error;
   setNotice(t.seeded);await load();
  }catch(e){setError(getDatabaseError(e,language));}finally{setSaving(false);}
 }
 async function saveAccount(e:FormEvent<HTMLFormElement>){
  e.preventDefault();if(!supabase)return;
  if(!accountDraft.code.trim()||!accountDraft.nameAr.trim()||!accountDraft.nameEn.trim()){setError(t.required);return;}
  setSaving(true);setError("");setNotice("");
  try{
   const scope=await getErpScope();
   const {error}=await supabase.from("chart_of_accounts").insert({organization_id:scope.organizationId,account_code:accountDraft.code.trim(),name_ar:accountDraft.nameAr.trim(),name_en:accountDraft.nameEn.trim(),account_type:accountDraft.type,normal_balance:accountDraft.normal,allow_posting:accountDraft.posting,is_active:true});
   if(error)throw error;setAccountModal(false);setAccountDraft({code:"",nameAr:"",nameEn:"",type:"asset",normal:"debit",posting:true});setNotice(t.saved);await load();
  }catch(e){setError(getDatabaseError(e,language));}finally{setSaving(false);}
 }
 async function savePeriod(e:FormEvent<HTMLFormElement>){
  e.preventDefault();if(!supabase)return;
  if(!periodDraft.code.trim()||!periodDraft.from||!periodDraft.to||periodDraft.from>periodDraft.to){setError(t.required);return;}
  setSaving(true);setError("");setNotice("");
  try{
   const scope=await getErpScope();
   const {error}=await supabase.rpc("create_financial_period",{p_organization_id:scope.organizationId,p_period_code:periodDraft.code.trim(),p_start_date:periodDraft.from,p_end_date:periodDraft.to});
   if(error)throw error;setPeriodModal(false);setNotice(t.saved);await load();
  }catch(e){setError(getDatabaseError(e,language));}finally{setSaving(false);}
 }
 async function saveJournal(e:FormEvent<HTMLFormElement>){
  e.preventDefault();if(!supabase)return;
  const normalizedLines=journalLines.map(line=>({account_id:line.accountId,debit:Number(line.debit)||0,credit:Number(line.credit)||0,currency_code:baseCurrency,exchange_rate:1,description:line.description.trim()||journalDraft.description}));
  const debitTotal=normalizedLines.reduce((sum,line)=>sum+line.debit,0),creditTotal=normalizedLines.reduce((sum,line)=>sum+line.credit,0);
  if(!journalDraft.date||normalizedLines.length<2||normalizedLines.some(line=>!line.account_id||line.debit<0||line.credit<0||(line.debit===0&&line.credit===0)||(line.debit>0&&line.credit>0))||debitTotal<=0){setError(t.required);return;}
  if(Math.abs(debitTotal-creditTotal)>0.000001){setError(ar?"القيد غير متوازن؛ يجب أن يتساوى إجمالي المدين والدائن.":"Journal is unbalanced; total debit must equal total credit.");return;}
  setSaving(true);setError("");setNotice("");
  try{
   const scope=await getErpScope(),number="JV-"+journalDraft.date.slice(0,4)+"-"+crypto.randomUUID().slice(0,6).toUpperCase();
   const {error}=await supabase.rpc("create_journal_draft",{p_organization_id:scope.organizationId,p_branch_id:scope.branchId,p_journal_number:number,p_journal_date:journalDraft.date,p_description:journalDraft.description,p_lines:normalizedLines as Json});
   if(error)throw error;setJournalModal(false);setNotice(t.saved);setTab("journals");setJournalDraft({date:localDateString(),description:""});setJournalLines([{accountId:"",debit:"0",credit:"0",description:""},{accountId:"",debit:"0",credit:"0",description:""}]);await load();
  }catch(e){setError(getDatabaseError(e,language));}finally{setSaving(false);}
 }
 async function closePeriod(id:string){
  if(!supabase)return;setClosing(id);setError("");setNotice("");
  try{const {error}=await supabase.rpc("close_financial_period",{p_period_id:id});if(error)throw error;setNotice(ar?"تم إغلاق الفترة المالية.":"Financial period closed.");await load();}
  catch(e){setError(getDatabaseError(e,language));}finally{setClosing("");}
 }
 async function postJournal(id:string){
  if(!supabase)return;setPosting(id);setError("");setNotice("");
  try{const {error}=await supabase.rpc("post_journal",{p_journal_id:id});if(error)throw error;setNotice(t.postedMsg);await load();}
  catch(e){setError(getDatabaseError(e,language));}finally{setPosting("");}
 }
 function openReverseJournal(id:string){
  setError("");setReverseDraft({id,date:localDateString(),reason:""});setReverseModal(true);
 }
 async function reverseJournal(e:FormEvent<HTMLFormElement>){
  e.preventDefault();if(!supabase||!reverseDraft.id)return;
  if(!reverseDraft.date||!reverseDraft.reason.trim()){setError(t.required);return;}
  setPosting("reverse:"+reverseDraft.id);setError("");setNotice("");
  try{
   const {error}=await supabase.rpc("reverse_journal",{p_journal_id:reverseDraft.id,p_reversal_date:reverseDraft.date,p_reason:reverseDraft.reason.trim()});
   if(error)throw error;
   setReverseModal(false);setNotice(t.reverseDone);await load();
  }catch(e){setError(getDatabaseError(e,language));}finally{setPosting("");}
 }


 return <section>
  <div className="module-toolbar"><div><h2>{t.title}</h2><p>{t.subtitle}</p></div><div className="catalog-actions"><button className="catalog-button" onClick={()=>void load()}><RefreshCw size={15}/>{t.refresh}</button>{tab==="accounts"&&canManageSettings&&<><button className="catalog-button" disabled={saving} onClick={()=>void seedChart()}><BookOpen size={15}/>{t.seed}</button><button className="catalog-button primary" onClick={()=>{setError("");setAccountModal(true);}}><Plus size={15}/>{t.addAccount}</button></>}{tab==="journals"&&canWrite&&<button className="catalog-button primary" disabled={!accounts.some(a=>a.allow_posting)} onClick={()=>{setError("");setJournalModal(true);}}><Plus size={15}/>{t.addJournal}</button>}{tab==="periods"&&canManageSettings&&<button className="catalog-button primary" onClick={()=>{setError("");setPeriodModal(true);}}><Plus size={15}/>{t.addPeriod}</button>}</div></div>
  <div className="catalog-summary"><article><span>{t.countAccounts}</span><strong>{accounts.length}</strong></article><article><span>{t.countJournals}</span><strong>{journals.length}</strong></article><article><span>{t.countPeriods}</span><strong>{periods.length}</strong></article></div>
  {notice&&<div className="auth-message success">{notice}</div>}{error&&<div className="auth-message error" role="alert">{error}</div>}
  {!accountsOnly&&<div className="inventory-tabs">{(!hideAccounts)&&<button className={tab==="accounts"?"selected":""} onClick={()=>setTab("accounts")}><BookOpen size={15} style={{verticalAlign:"middle",marginInlineEnd:6}}/>{t.accounts}</button>}<button className={tab==="journals"?"selected":""} onClick={()=>setTab("journals")}><Calculator size={15} style={{verticalAlign:"middle",marginInlineEnd:6}}/>{t.journals}</button><button className={tab==="periods"?"selected":""} onClick={()=>setTab("periods")}><CalendarDays size={15} style={{verticalAlign:"middle",marginInlineEnd:6}}/>{t.periods}</button>{!accountsOnly&&!hideAccounts&&<button className={tab==="reports"?"selected":""} onClick={()=>setTab("reports")}><BookOpen size={15} style={{verticalAlign:"middle",marginInlineEnd:6}}/>{t.reports}</button>}</div>}
  {tab==="reports"&&<><div className="module-toolbar"><div><h2>{t.reports}</h2></div><div className="catalog-actions"><select value={reportType} onChange={e=>setReportType(e.target.value as StatementType)}><option value="trial_balance">{t.trialBalance}</option><option value="income_statement">{t.incomeStatement}</option><option value="balance_sheet">{t.balanceSheet}</option></select><label>{t.reportFrom}<input type="date" value={reportStart} onChange={e=>setReportStart(e.target.value)}/></label><label>{t.reportTo}<input type="date" value={reportEnd} onChange={e=>setReportEnd(e.target.value)}/></label><button className="catalog-button primary" disabled={reportLoading} onClick={()=>void loadReport()}>{reportLoading?"…":t.runReport}</button></div></div><div className="catalog-summary"><article><span>{t.totalDebit}</span><strong>{reportTotals.closingDebit.toLocaleString(ar?"ar-EG":"en-US",{minimumFractionDigits:2,maximumFractionDigits:2})} {baseCurrency}</strong></article><article><span>{t.totalCredit}</span><strong>{reportTotals.closingCredit.toLocaleString(ar?"ar-EG":"en-US",{minimumFractionDigits:2,maximumFractionDigits:2})} {baseCurrency}</strong></article><article><span>{t.difference}</span><strong>{Math.abs(reportTotals.closingDebit-reportTotals.closingCredit).toLocaleString(ar?"ar-EG":"en-US",{minimumFractionDigits:2,maximumFractionDigits:2})} {baseCurrency}</strong></article></div><div className="panel catalog-table-panel"><div className="table-wrap"><table><thead><tr><th>{t.code}</th><th>{t.name}</th><th>{t.openingDebit}</th><th>{t.openingCredit}</th><th>{t.periodDebit}</th><th>{t.periodCredit}</th><th>{t.closingDebit}</th><th>{t.closingCredit}</th></tr></thead><tbody>{statementRows.map((r,i)=><tr key={r.account_id||"synthetic-"+i}><td className="document-number">{r.account_code}</td><td>{ar?r.account_name_ar:(r.account_name_en||r.account_name_ar)}</td><td>{Number(r.opening_debit).toLocaleString(ar?"ar-EG":"en-US",{minimumFractionDigits:2,maximumFractionDigits:2})}</td><td>{Number(r.opening_credit).toLocaleString(ar?"ar-EG":"en-US",{minimumFractionDigits:2,maximumFractionDigits:2})}</td><td>{Number(r.period_debit).toLocaleString(ar?"ar-EG":"en-US",{minimumFractionDigits:2,maximumFractionDigits:2})}</td><td>{Number(r.period_credit).toLocaleString(ar?"ar-EG":"en-US",{minimumFractionDigits:2,maximumFractionDigits:2})}</td><td>{Number(r.closing_debit).toLocaleString(ar?"ar-EG":"en-US",{minimumFractionDigits:2,maximumFractionDigits:2})}</td><td>{Number(r.closing_credit).toLocaleString(ar?"ar-EG":"en-US",{minimumFractionDigits:2,maximumFractionDigits:2})} {r.base_currency}</td></tr>)}</tbody><tfoot><tr><th colSpan={2}>{t.balance}</th><th>{reportTotals.openingDebit.toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:2})}</th><th>{reportTotals.openingCredit.toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:2})}</th><th>{reportTotals.periodDebit.toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:2})}</th><th>{reportTotals.periodCredit.toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:2})}</th><th>{reportTotals.closingDebit.toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:2})}</th><th>{reportTotals.closingCredit.toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:2})}</th></tr></tfoot></table>{!reportLoading&&!statementRows.length&&<div className="empty-state">{t.empty}</div>}</div></div></>}
  {tab==="accounts"&&<><div className="module-toolbar"><div><h2>{t.accounts}</h2></div><input className="catalog-search" value={query} onChange={e=>setQuery(e.target.value)} placeholder={t.search}/></div><div className="panel catalog-table-panel"><div className="table-wrap"><table><thead><tr><th>{t.code}</th><th>{t.name}</th><th>{t.type}</th><th>{t.normal}</th><th>{t.posting}</th></tr></thead><tbody>{filtered.map(a=><tr key={a.id}><td className="document-number">{a.account_code}</td><td>{ar?a.name_ar:(a.name_en||a.name_ar)}</td><td>{typeLabel(a.account_type)}</td><td>{a.normal_balance==="debit"?t.debit:t.credit}</td><td><span className={"status "+(a.allow_posting?"status-completed":"status-open")}>{a.allow_posting?t.account:t.header}</span></td></tr>)}</tbody></table>{loading&&<div className="empty-state">{ar?"جارٍ التحميل…":"Loading…"}</div>}{!loading&&!filtered.length&&<div className="empty-state">{t.empty}</div>}</div></div></>}
  {tab==="journals"&&<><div className="catalog-summary"><article><span>{t.status} · {t.posted}</span><strong>{posted.length}</strong></article><article><span>{t.balance} · {t.debit}</span><strong>{totalDebit.toLocaleString(ar?"ar-EG":"en-US")} {baseCurrency}</strong></article><article><span>{t.balance} · {t.credit}</span><strong>{totalCredit.toLocaleString(ar?"ar-EG":"en-US")} {baseCurrency}</strong></article></div><div className="panel catalog-table-panel"><div className="table-wrap"><table><thead><tr><th>{t.number}</th><th>{t.date}</th><th>{t.description}</th><th>{t.status}</th><th>{t.actions}</th></tr></thead><tbody>{journals.map(j=><tr key={j.id}><td className="document-number">{j.journal_number}</td><td>{formatDate(j.journal_date)}</td><td>{j.description||"—"}</td><td><span className={"status "+(j.status==="posted"?"status-completed":"status-open")}>{j.status==="posted"?t.posted:t.draft}</span></td><td>{j.status==="draft"&&canWrite?<button className="catalog-button primary" disabled={posting===j.id} onClick={()=>void postJournal(j.id)}><CheckCircle2 size={14}/>{posting===j.id?t.postingNow:t.post}</button>:j.reversal_of?<span className="caption">{t.reversalJournal}</span>:j.status==="posted"&&canWrite&&reversedJournalIds.has(j.id)?<span className="caption">{t.reversed}</span>:j.status==="posted"&&canWrite&&canReverseToday?<button className="catalog-button" disabled={posting==="reverse:"+j.id} onClick={()=>openReverseJournal(j.id)}>{posting==="reverse:"+j.id?"…":t.reverse}</button>:"—"}</td></tr>)}</tbody></table>{loading&&<div className="empty-state">{ar?"جارٍ التحميل…":"Loading…"}</div>}{!loading&&!journals.length&&<div className="empty-state">{t.empty}</div>}</div></div></>}
  {tab==="periods"&&<div className="panel catalog-table-panel"><div className="table-wrap"><table><thead><tr><th>{t.periodCode}</th><th>{t.from}</th><th>{t.to}</th><th>{t.status}</th><th>{t.actions}</th></tr></thead><tbody>{periods.map(p=><tr key={p.id}><td className="document-number">{p.period_code}</td><td>{formatDate(p.start_date)}</td><td>{formatDate(p.end_date)}</td><td><span className={"status "+(p.status==="open"?"status-completed":"status-open")}>{p.status==="open"?t.open:t.closed}</span></td><td>{p.status==="open"&&canManageSettings?<button className="catalog-button" disabled={closing===p.id} onClick={()=>void closePeriod(p.id)}>{closing===p.id?t.closing:t.close}</button>:"—"}</td></tr>)}</tbody></table>{loading&&<div className="empty-state">{ar?"جارٍ التحميل…":"Loading…"}</div>}{!loading&&!periods.length&&<div className="empty-state">{t.empty}</div>}</div></div>}
  <div className="notice"><span className="notice-dot"/>{t.demo}</div>

  {accountModal&&<div className="modal-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget)setAccountModal(false);}}><div className="catalog-modal" role="dialog" aria-modal="true"><h2>{t.addAccount}</h2><form onSubmit={saveAccount}><div className="catalog-form"><label>{t.code}<input value={accountDraft.code} onChange={e=>setAccountDraft({...accountDraft,code:e.target.value})} required/></label><label>{t.type}<select value={accountDraft.type} onChange={e=>setAccountDraft({...accountDraft,type:e.target.value as AccountType})}>{(["asset","liability","equity","revenue","expense","cost_of_sales"] as AccountType[]).map(v=><option key={v} value={v}>{typeLabel(v)}</option>)}</select></label><label>{t.nameAr}<input value={accountDraft.nameAr} onChange={e=>setAccountDraft({...accountDraft,nameAr:e.target.value})} required/></label><label>{t.nameEn}<input value={accountDraft.nameEn} onChange={e=>setAccountDraft({...accountDraft,nameEn:e.target.value})} required/></label><label>{t.normal}<select value={accountDraft.normal} onChange={e=>setAccountDraft({...accountDraft,normal:e.target.value as "debit"|"credit"})}><option value="debit">{t.debit}</option><option value="credit">{t.credit}</option></select></label><label>{t.posting}<select value={accountDraft.posting?"yes":"no"} onChange={e=>setAccountDraft({...accountDraft,posting:e.target.value==="yes"})}><option value="yes">{t.account}</option><option value="no">{t.header}</option></select></label></div><div className="catalog-form-actions"><button type="button" className="catalog-button" onClick={()=>setAccountModal(false)}>{t.cancel}</button><button className="catalog-button primary" disabled={saving}>{t.create}</button></div></form></div></div>}
  {journalModal&&<div className="modal-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget)setJournalModal(false);}}><div className="catalog-modal" role="dialog" aria-modal="true"><h2>{t.addJournal}</h2><form onSubmit={saveJournal}><div className="catalog-form"><label>{t.date}<input type="date" value={journalDraft.date} onChange={e=>setJournalDraft({...journalDraft,date:e.target.value})} required/></label><label className="full">{t.description}<input value={journalDraft.description} onChange={e=>setJournalDraft({...journalDraft,description:e.target.value})}/></label><div className="full table-wrap"><table><thead><tr><th>{t.lineAccount}</th><th>{t.lineDescription}</th><th>{t.debit} ({baseCurrency})</th><th>{t.credit} ({baseCurrency})</th><th>{t.actions}</th></tr></thead><tbody>{journalLines.map((line,index)=><tr key={index}><td><select value={line.accountId} onChange={e=>updateJournalLine(index,{accountId:e.target.value})} required><option value="">—</option>{accounts.filter(a=>a.is_active&&a.allow_posting).map(a=><option key={a.id} value={a.id}>{a.account_code} · {ar?a.name_ar:a.name_en}</option>)}</select></td><td><input value={line.description} onChange={e=>updateJournalLine(index,{description:e.target.value})}/></td><td><input type="number" min="0" step="0.01" value={line.debit} onChange={e=>updateJournalLine(index,{debit:e.target.value,credit:e.target.value==="0"?"0":line.credit==="0"?line.credit:"0"})}/></td><td><input type="number" min="0" step="0.01" value={line.credit} onChange={e=>updateJournalLine(index,{credit:e.target.value,debit:e.target.value==="0"?"0":line.debit==="0"?line.debit:"0"})}/></td><td><button type="button" className="catalog-button" disabled={journalLines.length<=2} onClick={()=>removeJournalLine(index)}>{t.removeLine}</button></td></tr>)}</tbody><tfoot><tr><th colSpan={2}>{t.totalDebit}</th><th>{journalDebitTotal.toLocaleString(ar?"ar-EG":"en-US")}</th><th>{journalCreditTotal.toLocaleString(ar?"ar-EG":"en-US")}</th><th>{t.difference}: {Math.abs(journalDebitTotal-journalCreditTotal).toLocaleString(ar?"ar-EG":"en-US")}</th></tr></tfoot></table></div><div className="full"><button type="button" className="catalog-button" onClick={addJournalLine}>{t.addLine}</button></div><div className="full" style={{fontSize:12,color:journalBalanced?"#16804a":"#b23b46"}}>{journalBalanced?(ar?"القيد متوازن":"Journal is balanced"):(ar?"يجب توازن إجمالي المدين والدائن قبل الحفظ":"Total debit and credit must balance before saving")} · {baseCurrency}</div></div><div className="catalog-form-actions"><button type="button" className="catalog-button" onClick={()=>setJournalModal(false)}>{t.cancel}</button><button className="catalog-button primary" disabled={saving||!canWrite||!accounts.some(a=>a.allow_posting)||!journalBalanced||journalLines.some(line=>!accounts.some(a=>a.id===line.accountId&&a.is_active&&a.allow_posting))||!periods.some(p=>p.status==="open"&&journalDraft.date>=p.start_date&&journalDraft.date<=p.end_date)}>{saving?"…":t.create}</button></div></form></div></div>}
  {periodModal&&<div className="modal-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget)setPeriodModal(false);}}><div className="catalog-modal" role="dialog" aria-modal="true"><h2>{t.addPeriod}</h2><form onSubmit={savePeriod}><div className="catalog-form"><label>{t.periodCode}<input value={periodDraft.code} onChange={e=>setPeriodDraft({...periodDraft,code:e.target.value})} required/></label><label>{t.from}<input type="date" value={periodDraft.from} onChange={e=>setPeriodDraft({...periodDraft,from:e.target.value})} required/></label><label className="full">{t.to}<input type="date" value={periodDraft.to} onChange={e=>setPeriodDraft({...periodDraft,to:e.target.value})} required/></label></div><div className="catalog-form-actions"><button type="button" className="catalog-button" onClick={()=>setPeriodModal(false)}>{t.cancel}</button><button className="catalog-button primary" disabled={saving}>{t.create}</button></div></form></div></div>}
  {reverseModal&&<div className="modal-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget)setReverseModal(false);}}><div className="catalog-modal" role="dialog" aria-modal="true" aria-labelledby="reverse-journal-title"><h2 id="reverse-journal-title">{t.reverse}</h2><p className="notice">{t.reverseConfirm}</p><form onSubmit={reverseJournal}><div className="catalog-form"><label>{t.reversalDate}<input type="date" value={reverseDraft.date} onChange={e=>setReverseDraft({...reverseDraft,date:e.target.value})} required/></label><label className="full">{t.reversalReason}<textarea value={reverseDraft.reason} onChange={e=>setReverseDraft({...reverseDraft,reason:e.target.value})} rows={3} required maxLength={500}/></label></div><div className="catalog-form-actions"><button type="button" className="catalog-button" onClick={()=>setReverseModal(false)}>{t.cancel}</button><button className="catalog-button primary" disabled={posting==="reverse:"+reverseDraft.id||!reverseDraft.reason.trim()||!reverseDraft.date}>{posting==="reverse:"+reverseDraft.id?"…":t.reverse}</button></div></form></div></div>}
 </section>;
}
