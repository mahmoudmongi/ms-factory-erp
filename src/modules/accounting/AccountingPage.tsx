import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Plus, BookOpen, Calculator, CalendarDays, RefreshCw, CheckCircle2 } from "lucide-react";
import type { Language } from "../../i18n";
import type { Json, Tables } from "../../lib/database.types";
import { supabase } from "../../lib/supabase";
import { getErpScope, getDatabaseError } from "../../lib/erp";

type Account=Pick<Tables<"chart_of_accounts">,"id"|"account_code"|"name_ar"|"name_en"|"account_type"|"normal_balance"|"allow_posting"|"is_active"|"parent_account_id">;
type Period=Pick<Tables<"financial_periods">,"id"|"period_code"|"start_date"|"end_date"|"status">;
type Journal=Pick<Tables<"journals">,"id"|"journal_number"|"journal_date"|"description"|"status">;
type JournalLine=Pick<Tables<"journal_lines">,"journal_id"|"account_id"|"account_code"|"debit"|"credit"|"description">;
type AccountType="asset"|"liability"|"equity"|"revenue"|"expense"|"cost_of_sales";

const words={
 ar:{title:"الحسابات العامة",subtitle:"دليل الحسابات والفترات المالية والقيود اليومية",accounts:"دليل الحسابات",journals:"القيود اليومية",periods:"الفترات المالية",addAccount:"إضافة حساب",addJournal:"إنشاء قيد",addPeriod:"إنشاء فترة",seed:"تهيئة دليل حسابات افتراضي",code:"كود الحساب",name:"اسم الحساب",nameAr:"الاسم بالعربية",nameEn:"الاسم بالإنجليزية",type:"نوع الحساب",normal:"طبيعة الحساب",debit:"مدين",credit:"دائن",asset:"أصول",liability:"التزامات",equity:"حقوق ملكية",revenue:"إيرادات",expense:"مصروفات",cost_of_sales:"تكلفة المبيعات",posting:"يقبل الترحيل",number:"رقم القيد",date:"التاريخ",description:"البيان",debitAccount:"الحساب المدين",creditAccount:"الحساب الدائن",amount:"المبلغ",status:"الحالة",draft:"مسودة",posted:"مرحل",open:"مفتوحة",closed:"مغلقة",close:"إغلاق الفترة",closing:"جارٍ الإغلاق…",periodCode:"كود الفترة",from:"من تاريخ",to:"إلى تاريخ",search:"ابحث بالكود أو اسم الحساب...",create:"حفظ",cancel:"إلغاء",actions:"الإجراءات",post:"ترحيل القيد",postingNow:"جارٍ الترحيل…",refresh:"تحديث",countAccounts:"عدد الحسابات",countJournals:"عدد القيود",countPeriods:"الفترات المالية",balance:"إجمالي المدين / الدائن",required:"أكمل الحقول المطلوبة وتأكد من صحة المبلغ والتاريخ.",sameAccount:"يجب اختيار حسابين مختلفين.",saved:"تم حفظ المستند بنجاح.",postedMsg:"تم ترحيل القيد بعد التحقق من التوازن والفترة والصلاحيات.",seeded:"تم تهيئة دليل الحسابات الافتراضي.",noAccounts:"أضف دليل الحسابات أولاً أو استخدم التهيئة الافتراضية.",empty:"لا توجد بيانات مسجلة.",demo:"لا يتم ترحيل أي قيد إلا إذا كان متوازناً، وحساباته نشطة وتقبل الترحيل، وتاريخه داخل فترة مالية مفتوحة.",header:"حساب تجميعي",account:"حساب تفصيلي"},
 en:{title:"General Ledger",subtitle:"Chart of accounts, financial periods and journal entries",accounts:"Chart of Accounts",journals:"Journal Entries",periods:"Financial Periods",addAccount:"Add Account",addJournal:"Create Journal",addPeriod:"Create Period",seed:"Set Up Default Chart",code:"Account Code",name:"Account Name",nameAr:"Arabic Name",nameEn:"English Name",type:"Account Type",normal:"Normal Balance",debit:"Debit",credit:"Credit",asset:"Assets",liability:"Liabilities",equity:"Equity",revenue:"Revenue",expense:"Expenses",cost_of_sales:"Cost of Sales",posting:"Allow Posting",number:"Journal No.",date:"Date",description:"Description",debitAccount:"Debit Account",creditAccount:"Credit Account",amount:"Amount",status:"Status",draft:"Draft",posted:"Posted",open:"Open",closed:"Closed",close:"Close Period",closing:"Closing…",periodCode:"Period Code",from:"Start Date",to:"End Date",search:"Search account code or name...",create:"Save",cancel:"Cancel",actions:"Actions",post:"Post Journal",postingNow:"Posting…",refresh:"Refresh",countAccounts:"Accounts",countJournals:"Journals",countPeriods:"Financial Periods",balance:"Total Debit / Credit",required:"Complete the required fields and enter a valid amount and date.",sameAccount:"Select two different accounts.",saved:"Record saved successfully.",postedMsg:"Journal posted after balance, period and permission checks.",seeded:"Default chart of accounts created.",noAccounts:"Add accounts first or use the default chart setup.",empty:"No records found.",demo:"A journal can only be posted when balanced, all accounts are active and postable, and its date falls within exactly one open financial period.",header:"Control Account",account:"Posting Account"}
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
 ["1200","العملاء","Accounts Receivable","asset","debit","1000"],["1300","مخزون خامات","Raw Materials Inventory","asset","debit","1000"],
 ["1310","مخزون تحت التشغيل","Work in Progress","asset","debit","1000"],["1320","مخزون إنتاج تام","Finished Goods Inventory","asset","debit","1000"],
 ["1330","مخزون بضاعة مشتراة","Purchased Goods Inventory","asset","debit","1000"],["2100","الموردون","Accounts Payable","liability","credit","2000"],
 ["2200","ضريبة قيمة مضافة مستحقة","VAT Payable","liability","credit","2000"],["2210","تكاليف تصنيع مستحقة","Accrued Manufacturing Costs","liability","credit","2000"],["3100","رأس المال","Capital","equity","credit","3000"],
 ["3200","الأرباح المحتجزة","Retained Earnings","equity","credit","3000"],["4100","إيرادات المبيعات","Sales Revenue","revenue","credit","4000"],
 ["4200","مردودات المبيعات","Sales Returns","revenue","debit","4000"],["5100","تكلفة البضاعة المباعة","Cost of Goods Sold","cost_of_sales","debit","5000"],
 ["6100","مصروفات تشغيل","Operating Expenses","expense","debit","6000"],["7100","تكاليف تصنيع مباشرة","Direct Manufacturing Costs","cost_of_sales","debit","7000"],
 ["7200","تكاليف تشغيل لدى الغير","Subcontracting Costs","cost_of_sales","debit","7000"],
 ["4900","أرباح فروق الجرد","Inventory Count Gains","revenue","credit","4000"],["6400","خسائر فروق الجرد","Inventory Count Losses","expense","debit","6000"]
];

export default function AccountingPage({language,canWrite=true,canManageSettings=false}:{language:Language;canWrite?:boolean;canManageSettings?:boolean}){
 const ar=language==="ar",t=words[language];
 const [tab,setTab]=useState<"accounts"|"journals"|"periods">("accounts");
 const [accounts,setAccounts]=useState<Account[]>([]),[periods,setPeriods]=useState<Period[]>([]),[journals,setJournals]=useState<Journal[]>([]),[lines,setLines]=useState<JournalLine[]>([]),[baseCurrency,setBaseCurrency]=useState("EGP");
 const [query,setQuery]=useState(""),[loading,setLoading]=useState(true),[saving,setSaving]=useState(false),[posting,setPosting]=useState(""),[closing,setClosing]=useState("");
 const [error,setError]=useState(""),[notice,setNotice]=useState("");
 const [accountModal,setAccountModal]=useState(false),[journalModal,setJournalModal]=useState(false),[periodModal,setPeriodModal]=useState(false);
 const [accountDraft,setAccountDraft]=useState({code:"",nameAr:"",nameEn:"",type:"asset" as AccountType,normal:"debit" as "debit"|"credit",posting:true});
 const [journalDraft,setJournalDraft]=useState({date:new Date().toISOString().slice(0,10),description:"",debitAccount:"",creditAccount:"",amount:""});
 const [periodDraft,setPeriodDraft]=useState({code:String(new Date().getFullYear()),from:new Date(new Date().getFullYear(),0,1).toISOString().slice(0,10),to:new Date(new Date().getFullYear(),11,31).toISOString().slice(0,10)});

 async function load(){
  if(!supabase){setError("Supabase is not configured.");setLoading(false);return;}
  setLoading(true);setError("");
  try{
   const scope=await getErpScope();
   const [a,p,j,org]=await Promise.all([
    supabase.from("chart_of_accounts").select("id,account_code,name_ar,name_en,account_type,normal_balance,allow_posting,is_active,parent_account_id").eq("organization_id",scope.organizationId).order("account_code"),
    supabase.from("financial_periods").select("id,period_code,start_date,end_date,status").eq("organization_id",scope.organizationId).order("start_date",{ascending:false}),
    supabase.from("journals").select("id,journal_number,journal_date,description,status").eq("branch_id",scope.branchId).order("journal_date",{ascending:false}).limit(300),
    supabase.from("organizations").select("base_currency").eq("id",scope.organizationId).single()
   ]);
   if(a.error)throw a.error;if(p.error)throw p.error;if(j.error)throw j.error;if(org.error)throw org.error;
   setBaseCurrency(org.data.base_currency||"EGP");
   const ids=(j.data||[]).map(x=>x.id);
   const lr=ids.length?await supabase.from("journal_lines").select("journal_id,account_id,account_code,debit,credit,description").in("journal_id",ids):{data:[],error:null};
   if(lr.error)throw lr.error;
   setAccounts((a.data||[]) as Account[]);setPeriods((p.data||[]) as Period[]);setJournals((j.data||[]) as Journal[]);setLines((lr.data||[]) as JournalLine[]);
   setJournalDraft(v=>({...v,debitAccount:v.debitAccount||(a.data||[]).find(x=>x.allow_posting)?.id||"",creditAccount:v.creditAccount||(a.data||[]).find(x=>x.allow_posting&&x.normal_balance==="credit")?.id||""}));
  }catch(e){setError(getDatabaseError(e,language));}finally{setLoading(false);}
 }
 useEffect(()=>{void load();},[language]);
 const filtered=useMemo(()=>accounts.filter(a=>[a.account_code,a.name_ar,a.name_en].some(x=>x.toLowerCase().includes(query.trim().toLowerCase()))),[accounts,query]);
 const posted=journals.filter(j=>j.status==="posted");
 const totalDebit=lines.filter(l=>posted.some(j=>j.id===l.journal_id)).reduce((n,l)=>n+Number(l.debit),0);
 const totalCredit=lines.filter(l=>posted.some(j=>j.id===l.journal_id)).reduce((n,l)=>n+Number(l.credit),0);
 const typeLabel=(type:string)=>t[type as keyof typeof t]||type;

 async function seedChart(){
  if(!supabase)return;setSaving(true);setError("");setNotice("");
  try{
   const scope=await getErpScope();
   const headers=defaultHeaders.map(a=>({organization_id:scope.organizationId,account_code:a.code,name_ar:a.ar,name_en:a.en,account_type:a.type,normal_balance:a.normal,allow_posting:a.posting,is_active:true}));
   const {error:he}=await supabase.from("chart_of_accounts").upsert(headers,{onConflict:"organization_id,account_code",ignoreDuplicates:true});if(he)throw he;
   const {data:headerRows,error:hr}=await supabase.from("chart_of_accounts").select("id,account_code").eq("organization_id",scope.organizationId).in("account_code",defaultHeaders.map(x=>x.code));if(hr)throw hr;
   const parent=new Map((headerRows||[]).map(x=>[x.account_code,x.id]));
   const leaves=defaultLeaves.map(([code,nameAr,nameEn,account_type,normal_balance,parentCode])=>({organization_id:scope.organizationId,account_code:code,name_ar:nameAr,name_en:nameEn,account_type,normal_balance,allow_posting:true,is_active:true,parent_account_id:parent.get(parentCode)||null}));
   const {error:le}=await supabase.from("chart_of_accounts").upsert(leaves,{onConflict:"organization_id,account_code",ignoreDuplicates:true});if(le)throw le;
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
  const amount=Number(journalDraft.amount);
  if(!journalDraft.date||!journalDraft.debitAccount||!journalDraft.creditAccount||!Number.isFinite(amount)||amount<=0){setError(t.required);return;}
  if(journalDraft.debitAccount===journalDraft.creditAccount){setError(t.sameAccount);return;}
  setSaving(true);setError("");setNotice("");
  try{
   const scope=await getErpScope(),number="JV-"+journalDraft.date.slice(0,4)+"-"+crypto.randomUUID().slice(0,6).toUpperCase();
   const {error}=await supabase.rpc("create_journal_draft",{p_organization_id:scope.organizationId,p_branch_id:scope.branchId,p_journal_number:number,p_journal_date:journalDraft.date,p_description:journalDraft.description,p_lines:[
    {account_id:journalDraft.debitAccount,debit:amount,credit:0,currency_code:baseCurrency,exchange_rate:1,description:journalDraft.description},
    {account_id:journalDraft.creditAccount,debit:0,credit:amount,currency_code:baseCurrency,exchange_rate:1,description:journalDraft.description}
   ] as Json});
   if(error)throw error;setJournalModal(false);setNotice(t.saved);setTab("journals");setJournalDraft(v=>({...v,amount:"",description:""}));await load();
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

 return <section>
  <div className="module-toolbar"><div><h2>{t.title}</h2><p>{t.subtitle}</p></div><div className="catalog-actions"><button className="catalog-button" onClick={()=>void load()}><RefreshCw size={15}/>{t.refresh}</button>{tab==="accounts"&&canManageSettings&&<><button className="catalog-button" disabled={saving} onClick={()=>void seedChart()}><BookOpen size={15}/>{t.seed}</button><button className="catalog-button primary" onClick={()=>{setError("");setAccountModal(true);}}><Plus size={15}/>{t.addAccount}</button></>}{tab==="journals"&&canWrite&&<button className="catalog-button primary" disabled={!accounts.some(a=>a.allow_posting)} onClick={()=>{setError("");setJournalModal(true);}}><Plus size={15}/>{t.addJournal}</button>}{tab==="periods"&&canManageSettings&&<button className="catalog-button primary" onClick={()=>{setError("");setPeriodModal(true);}}><Plus size={15}/>{t.addPeriod}</button>}</div></div>
  <div className="catalog-summary"><article><span>{t.countAccounts}</span><strong>{accounts.length}</strong></article><article><span>{t.countJournals}</span><strong>{journals.length}</strong></article><article><span>{t.countPeriods}</span><strong>{periods.length}</strong></article></div>
  {notice&&<div className="auth-message success">{notice}</div>}{error&&<div className="auth-message error" role="alert">{error}</div>}
  <div className="inventory-tabs"><button className={tab==="accounts"?"selected":""} onClick={()=>setTab("accounts")}><BookOpen size={15} style={{verticalAlign:"middle",marginInlineEnd:6}}/>{t.accounts}</button><button className={tab==="journals"?"selected":""} onClick={()=>setTab("journals")}><Calculator size={15} style={{verticalAlign:"middle",marginInlineEnd:6}}/>{t.journals}</button><button className={tab==="periods"?"selected":""} onClick={()=>setTab("periods")}><CalendarDays size={15} style={{verticalAlign:"middle",marginInlineEnd:6}}/>{t.periods}</button></div>
  {tab==="accounts"&&<><div className="module-toolbar"><div><h2>{t.accounts}</h2></div><input className="catalog-search" value={query} onChange={e=>setQuery(e.target.value)} placeholder={t.search}/></div><div className="panel catalog-table-panel"><div className="table-wrap"><table><thead><tr><th>{t.code}</th><th>{t.name}</th><th>{t.type}</th><th>{t.normal}</th><th>{t.posting}</th></tr></thead><tbody>{filtered.map(a=><tr key={a.id}><td className="document-number">{a.account_code}</td><td>{ar?a.name_ar:(a.name_en||a.name_ar)}</td><td>{typeLabel(a.account_type)}</td><td>{a.normal_balance==="debit"?t.debit:t.credit}</td><td><span className={"status "+(a.allow_posting?"status-completed":"status-open")}>{a.allow_posting?t.account:t.header}</span></td></tr>)}</tbody></table>{loading&&<div className="empty-state">{ar?"جارٍ التحميل…":"Loading…"}</div>}{!loading&&!filtered.length&&<div className="empty-state">{t.empty}</div>}</div></div></>}
  {tab==="journals"&&<><div className="catalog-summary"><article><span>{t.status} · {t.posted}</span><strong>{posted.length}</strong></article><article><span>{t.balance} · {t.debit}</span><strong>{totalDebit.toLocaleString(ar?"ar-EG":"en-US")} {baseCurrency}</strong></article><article><span>{t.balance} · {t.credit}</span><strong>{totalCredit.toLocaleString(ar?"ar-EG":"en-US")} {baseCurrency}</strong></article></div><div className="panel catalog-table-panel"><div className="table-wrap"><table><thead><tr><th>{t.number}</th><th>{t.date}</th><th>{t.description}</th><th>{t.status}</th><th>{t.post}</th></tr></thead><tbody>{journals.map(j=><tr key={j.id}><td className="document-number">{j.journal_number}</td><td>{j.journal_date}</td><td>{j.description||"—"}</td><td><span className={"status "+(j.status==="posted"?"status-completed":"status-open")}>{j.status==="posted"?t.posted:t.draft}</span></td><td>{j.status==="draft"&&canWrite?<button className="catalog-button primary" disabled={posting===j.id} onClick={()=>void postJournal(j.id)}><CheckCircle2 size={14}/>{posting===j.id?t.postingNow:t.post}</button>:"—"}</td></tr>)}</tbody></table>{loading&&<div className="empty-state">{ar?"جارٍ التحميل…":"Loading…"}</div>}{!loading&&!journals.length&&<div className="empty-state">{t.empty}</div>}</div></div></>}
  {tab==="periods"&&<div className="panel catalog-table-panel"><div className="table-wrap"><table><thead><tr><th>{t.periodCode}</th><th>{t.from}</th><th>{t.to}</th><th>{t.status}</th><th>{t.actions}</th></tr></thead><tbody>{periods.map(p=><tr key={p.id}><td className="document-number">{p.period_code}</td><td>{p.start_date}</td><td>{p.end_date}</td><td><span className={"status "+(p.status==="open"?"status-completed":"status-open")}>{p.status==="open"?t.open:t.closed}</span></td><td>{p.status==="open"&&canManageSettings?<button className="catalog-button" disabled={closing===p.id} onClick={()=>void closePeriod(p.id)}>{closing===p.id?t.closing:t.close}</button>:"—"}</td></tr>)}</tbody></table>{loading&&<div className="empty-state">{ar?"جارٍ التحميل…":"Loading…"}</div>}{!loading&&!periods.length&&<div className="empty-state">{t.empty}</div>}</div></div>}
  <div className="notice"><span className="notice-dot"/>{t.demo}</div>

  {accountModal&&<div className="modal-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget)setAccountModal(false);}}><div className="catalog-modal" role="dialog" aria-modal="true"><h2>{t.addAccount}</h2><form onSubmit={saveAccount}><div className="catalog-form"><label>{t.code}<input value={accountDraft.code} onChange={e=>setAccountDraft({...accountDraft,code:e.target.value})} required/></label><label>{t.type}<select value={accountDraft.type} onChange={e=>setAccountDraft({...accountDraft,type:e.target.value as AccountType})}>{(["asset","liability","equity","revenue","expense","cost_of_sales"] as AccountType[]).map(v=><option key={v} value={v}>{typeLabel(v)}</option>)}</select></label><label>{t.nameAr}<input value={accountDraft.nameAr} onChange={e=>setAccountDraft({...accountDraft,nameAr:e.target.value})} required/></label><label>{t.nameEn}<input value={accountDraft.nameEn} onChange={e=>setAccountDraft({...accountDraft,nameEn:e.target.value})} required/></label><label>{t.normal}<select value={accountDraft.normal} onChange={e=>setAccountDraft({...accountDraft,normal:e.target.value as "debit"|"credit"})}><option value="debit">{t.debit}</option><option value="credit">{t.credit}</option></select></label><label>{t.posting}<select value={accountDraft.posting?"yes":"no"} onChange={e=>setAccountDraft({...accountDraft,posting:e.target.value==="yes"})}><option value="yes">{t.account}</option><option value="no">{t.header}</option></select></label></div><div className="catalog-form-actions"><button type="button" className="catalog-button" onClick={()=>setAccountModal(false)}>{t.cancel}</button><button className="catalog-button primary" disabled={saving}>{t.create}</button></div></form></div></div>}
  {journalModal&&<div className="modal-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget)setJournalModal(false);}}><div className="catalog-modal" role="dialog" aria-modal="true"><h2>{t.addJournal}</h2><form onSubmit={saveJournal}><div className="catalog-form"><label>{t.date}<input type="date" value={journalDraft.date} onChange={e=>setJournalDraft({...journalDraft,date:e.target.value})} required/></label><label>{t.amount}<input type="number" min="0.01" step="0.01" value={journalDraft.amount} onChange={e=>setJournalDraft({...journalDraft,amount:e.target.value})} required/></label><label className="full">{t.description}<input value={journalDraft.description} onChange={e=>setJournalDraft({...journalDraft,description:e.target.value})}/></label><label>{t.debitAccount}<select value={journalDraft.debitAccount} onChange={e=>setJournalDraft({...journalDraft,debitAccount:e.target.value})} required><option value="">—</option>{accounts.filter(a=>a.is_active&&a.allow_posting).map(a=><option key={a.id} value={a.id}>{a.account_code} · {ar?a.name_ar:a.name_en}</option>)}</select></label><label>{t.creditAccount}<select value={journalDraft.creditAccount} onChange={e=>setJournalDraft({...journalDraft,creditAccount:e.target.value})} required><option value="">—</option>{accounts.filter(a=>a.is_active&&a.allow_posting).map(a=><option key={a.id} value={a.id}>{a.account_code} · {ar?a.name_ar:a.name_en}</option>)}</select></label></div><div className="catalog-form-actions"><button type="button" className="catalog-button" onClick={()=>setJournalModal(false)}>{t.cancel}</button><button className="catalog-button primary" disabled={saving||!accounts.some(a=>a.allow_posting)||!periods.some(p=>p.status==="open"&&journalDraft.date>=p.start_date&&journalDraft.date<=p.end_date)}>{saving?"…":t.create}</button></div></form></div></div>}
  {periodModal&&<div className="modal-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget)setPeriodModal(false);}}><div className="catalog-modal" role="dialog" aria-modal="true"><h2>{t.addPeriod}</h2><form onSubmit={savePeriod}><div className="catalog-form"><label>{t.periodCode}<input value={periodDraft.code} onChange={e=>setPeriodDraft({...periodDraft,code:e.target.value})} required/></label><label>{t.from}<input type="date" value={periodDraft.from} onChange={e=>setPeriodDraft({...periodDraft,from:e.target.value})} required/></label><label className="full">{t.to}<input type="date" value={periodDraft.to} onChange={e=>setPeriodDraft({...periodDraft,to:e.target.value})} required/></label></div><div className="catalog-form-actions"><button type="button" className="catalog-button" onClick={()=>setPeriodModal(false)}>{t.cancel}</button><button className="catalog-button primary" disabled={saving}>{t.create}</button></div></form></div></div>}
 </section>;
}
