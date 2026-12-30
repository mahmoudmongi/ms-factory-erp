import {shortDocumentNumber, formatDate, currencyLabel, originalNote } from "../../lib/format";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useErpRealtimeRefresh } from "../../lib/realtime";
import { Mail, Phone, Plus, Search, X, Pencil, Power, FileText } from "lucide-react";
import type { Language } from "../../i18n";
import type { Tables } from "../../lib/database.types";
import { supabase } from "../../lib/supabase";
import DateRangeFilter from "../../components/DateRangeFilter";
import DateInput from "../../components/DateInput";
import { printStatementDocument, shareStatementDocument, type StatementDocumentData } from "../../lib/invoiceDocument";
import { fetchAllRows, fetchRowsInChunks, getErpScope, getDatabaseError, localDateString } from "../../lib/erp";
import { getOrLoadCached, invalidateQueryCache } from "../../lib/queryCache";
import { FileSpreadsheet, Printer } from "lucide-react";
import ShareDocumentMenu from "../../components/ShareDocumentMenu";
import type { ShareDocumentFormat } from "../../lib/pdf";
import { downloadExcelFile } from "../../lib/export";
import { fetchPartyBalancesMap } from "../../lib/partyBalances";
import { fmtMoney, fmtMovement, formatPartyBalance, formatRunningBalance, partyDisplayBalance } from "../../lib/money";

type PartyRow=Tables<"parties">;
type PartyKind="customer"|"supplier"|"both"|"subcontractor";
type PartyMovement={id:string;date:string;number:string;type:string;description:string;status:string;currency:string;debit:number;credit:number;balance:number;account?:string;remaining?:number};
const words={
 ar:{title:"العملاء والموردون ومصانع التشغيل",subtitle:"ملف موحد للأطراف مع تصنيف الدور وبيانات التواصل والحد الائتماني",add:"إضافة طرف",edit:"تعديل الطرف",actions:"الإجراءات",deactivate:"إيقاف",activate:"تفعيل",search:"ابحث بالكود أو الاسم أو الهاتف...",all:"كل الأطراف",customer:"عميل",supplier:"مورد",both:"عميل ومورد",subcontractor:"مصنع / ورشة تشغيل",code:"كود الطرف",name:"اسم الطرف",kind:"التصنيف",phone:"الهاتف",email:"البريد الإلكتروني",tax:"الرقم الضريبي",address:"العنوان",autoCodeHint:"يُنشأ تلقائياً عند الحفظ",credit:"الحد الائتماني",paymentTerms:"مدة السداد (أيام)",paymentTermsHelp:"تُستخدم كتاريخ استحقاق افتراضي في فواتير البيع والشراء. 30 يوم هي القيمة الافتراضية.",status:"الحالة",active:"نشط",inactive:"موقوف",total:"إجمالي الأطراف",customers:"العملاء",suppliers:"الموردون",subcontractors:"مصانع التشغيل",nameAr:"الاسم بالعربية",nameEn:"الاسم بالإنجليزية",create:"حفظ الطرف",update:"حفظ التعديلات",cancel:"إلغاء",required:"أدخل الاسم العربي.",duplicate:"كود الطرف مستخدم بالفعل.",saved:"تم حفظ الطرف في قاعدة البيانات.",empty:"لا توجد أطراف مطابقة.",loading:"جارٍ تحميل الأطراف...",loadError:"تعذر تحميل الأطراف. تحقق من صلاحيات الحساب.",config:"إعدادات الاتصال بقاعدة البيانات غير مكتملة.",balance:"الرصيد",balanceNote:"الأرصدة لا تُدخل يدوياً؛ ستُحسب من الفواتير والقيود المرحلة.",anonymized:"بيانات محذوفة"},
 en:{title:"Customers, Suppliers & Subcontractors",subtitle:"Unified party records with role, contact details and credit limits",add:"Add Party",edit:"Edit Party",actions:"Actions",deactivate:"Deactivate",activate:"Activate",search:"Search code, name or phone...",all:"All Parties",customer:"Customer",supplier:"Supplier",both:"Customer & Supplier",subcontractor:"Subcontractor",code:"Party Code",name:"Party Name",kind:"Role",phone:"Phone",email:"Email",tax:"Tax Number",address:"Address",autoCodeHint:"Generated automatically when saved",credit:"Credit Limit",paymentTerms:"Payment terms (days)",paymentTermsHelp:"Used as the default invoice due date. 30 days is the default.",status:"Status",active:"Active",inactive:"Inactive",total:"Total Parties",customers:"Customers",suppliers:"Suppliers",subcontractors:"Subcontractors",nameAr:"Arabic Name",nameEn:"English Name",create:"Save Party",update:"Save Changes",cancel:"Cancel",required:"Enter the Arabic name.",duplicate:"Party code already exists.",saved:"Party saved to the database.",empty:"No matching parties.",loading:"Loading parties...",loadError:"Could not load parties. Check account permissions.",config:"Database connection is not configured.",balance:"Balance",balanceNote:"Balances are not entered manually; they will be calculated from posted invoices and journals.",anonymized:"Data erased"}
};
/**
 * The statement is the party's own subledger: one row per posted journal that
 * carries this party on a settlement control account (1200 customers / 2100
 * suppliers), debit positive, with the source document attached for context.
 *
 * Amounts come from the journal lines, never from document headers, because
 * only the control line moves the party balance: a receipt whose header says
 * 18,800 can settle 28,000 through 1200 (discount or split settlement), and a
 * payment of 10,100 may post 10,000 against the supplier plus 100 of bank fee.
 * Reading headers instead shifted the closing balance away from the ledger —
 * this is why the parties list and the statement disagreed.
 *
 * Documents posted without a journal never touched the ledger, so they are
 * listed separately (exceptions) instead of being silently added to a balance
 * the trial balance does not contain.
 */
const STATEMENT_REFERENCE_TTL={ttlMs:5*60_000,staleMs:60*60_000};
const STATEMENT_DOCUMENT_SELECT="id,document_number,document_date,document_type,status,currency_code,header_discount_amount,notes,"
 +"document_lines(line_total),"
 +"sales_invoices!sales_invoices_document_id_fkey(journal_id),"
 +"purchase_invoices!purchase_invoices_document_id_fkey(journal_id)";
const STATEMENT_JOURNAL_LINE_SELECT="id,journal_id,debit,credit,currency_code,"
 +"journal:journals!journal_lines_journal_id_fkey(id,journal_number,journal_date,description,status)";
/** PostgREST returns a one-to-one embed as an object (null when absent) and a
 * one-to-many embed as an array; the statement has to survive both shapes. */
const asRows=(value:any):any[]=>Array.isArray(value)?value:value?[value]:[];

/** Account names for the statement labels; cached because they change rarely. */
async function loadStatementReferences(db:any,scope:{userId:string;organizationId:string;branchId:string}):Promise<any[][]>{
 const key=`party-statement:refs:${scope.userId}:${scope.organizationId}:${scope.branchId}:`;
 const cached=(suffix:string,query:any)=>getOrLoadCached<any[]>(key+suffix,async()=>{const result=await fetchAllRows<any>(query);if(result.error)throw result.error;return result.data||[];},STATEMENT_REFERENCE_TTL);
 return Promise.all([
  cached("cash-boxes",db.from("cash_boxes").select("id,name_ar,name_en,gl_account_id")),
  cached("wallet-accounts",db.from("wallet_accounts").select("id,name_ar,name_en,wallet_number,gl_account_id")),
  cached("bank-accounts",db.from("bank_accounts").select("id,bank_name_ar,bank_name_en,account_number,gl_account_id")),
  cached("chart-of-accounts",db.from("chart_of_accounts").select("id,account_code").eq("organization_id",scope.organizationId))
 ]);
}

type StatementException={id:string;date:string;number:string;type:string;amount:number};
type StatementData={movements:PartyMovement[];exceptions:StatementException[]};

async function loadPartyMovements(party:PartyRow,scope:{userId:string;organizationId:string;branchId:string}):Promise<StatementData>{
 const db=supabase as any;
 if(!db)return {movements:[],exceptions:[]};
 const references:Promise<any[][]>=loadStatementReferences(db,scope);
 const [docs,cash,salesReturns,purchaseReturns,controlLines]=await Promise.all([
  fetchAllRows(db.from("documents").select(STATEMENT_DOCUMENT_SELECT).eq("organization_id",scope.organizationId).eq("party_id",party.id).order("document_date",{ascending:false})),
  fetchAllRows(db.from("cash_documents").select("id,document_number,document_date,document_type,amount,currency_code,status,notes,reference_number,cash_box_id,wallet_account_id,bank_account_id,journal_id").eq("organization_id",scope.organizationId).eq("party_id",party.id).order("document_date",{ascending:false})),
  fetchAllRows(db.from("sales_returns").select("id,return_number,return_date,total_amount,currency_code,status,reason,notes,journal_id").eq("organization_id",scope.organizationId).eq("party_id",party.id).order("return_date",{ascending:false})),
  fetchAllRows(db.from("purchase_returns").select("id,return_number,return_date,total_amount,currency_code,status,reason,notes,journal_id").eq("organization_id",scope.organizationId).eq("party_id",party.id).order("return_date",{ascending:false})),
  fetchAllRows(db.from("journal_lines").select(STATEMENT_JOURNAL_LINE_SELECT).eq("party_id",party.id).in("account_code",["1200","2100"]))
 ]);
 for(const result of [docs,cash,salesReturns,purchaseReturns,controlLines])if(result.error)throw result.error;
 const docRows=((docs.data||[]) as any[]);
 const cashRows=((cash.data||[]) as any[]),salesReturnRows=((salesReturns.data||[]) as any[]),purchaseReturnRows=((purchaseReturns.data||[]) as any[]);
 const controlRows=((controlLines.data||[]) as any[]);
 const [boxes,wallets,banks,coa]=await references as any[][];
 const codeById=new Map<string,string>(coa.map((x:any)=>[x.id,x.account_code]));
 const labelByCode=new Map<string,string>();
 for(const x of boxes){const c=codeById.get(x.gl_account_id);if(c)labelByCode.set(c,x.name_ar||x.name_en||"خزينة");}
 for(const x of wallets){const c=codeById.get(x.gl_account_id);if(c)labelByCode.set(c,x.name_ar||x.name_en||x.wallet_number||"");}
 for(const x of banks){const c=codeById.get(x.gl_account_id);if(c)labelByCode.set(c,x.bank_name_ar||x.bank_name_en||"");}
 const boxName=new Map<string,string>(boxes.map((x:any)=>[x.id,x.name_ar||x.name_en||"خزينة"]));
 const walletName=new Map<string,string>(wallets.map((x:any)=>[x.id,x.name_ar||x.name_en||x.wallet_number||""]));
 const bankName=new Map<string,string>(banks.map((x:any)=>[x.id,x.bank_name_ar||x.bank_name_en||""]));
 const exceptions:StatementException[]=[];
 const sourceByJournal=new Map<string,{id:string;date:string;number:string;type:string;description:string;currency:string;account?:string}>();
 const docNet=(d:any)=>Math.max(0,asRows(d.document_lines).reduce((sum:number,line:any)=>sum+Number(line.line_total||0),0)-Number(d.header_discount_amount||0));
 // Return documents imported alongside their journal keep no link in the
 // returns tables, so they are held here until a journal claims one by amount
 // and date. The owner wants the return document named on the row, not the
 // journal that carried it.
 const pendingReturns:{id:string;date:string;number:string;type:string;amount:number;currency:string;description:string}[]=[];
 // A return document whose return record already owns a posted journal is not
 // waiting for anything; keeping it here would report it as unposted.
 const linkedReturnNumbers=new Set([...salesReturnRows,...purchaseReturnRows].filter(r=>r.status==="posted"&&r.journal_id).map(r=>String(r.return_number)));
 for(const d of docRows){
  if(d.status!=="posted")continue;
  const journalId=[...asRows(d.sales_invoices),...asRows(d.purchase_invoices)].map((invoice:any)=>invoice.journal_id).find(Boolean);
  const isReturn=d.document_type==="sales_return"||d.document_type==="purchase_return";
  if(!journalId){
   if(isReturn){if(!linkedReturnNumbers.has(String(d.document_number)))pendingReturns.push({id:d.id,date:d.document_date,number:d.document_number,type:d.document_type,amount:docNet(d),currency:d.currency_code,description:originalNote(d.notes)});}
   else exceptions.push({id:d.id,date:d.document_date,number:d.document_number,type:d.document_type,amount:docNet(d)});
   continue;
  }
  if(!sourceByJournal.has(journalId))sourceByJournal.set(journalId,{id:d.id,date:d.document_date,number:d.document_number,type:d.document_type,description:originalNote(d.notes),currency:d.currency_code});
 }
 for(const x of cashRows){
  if(x.status!=="posted")continue;
  if(!x.journal_id)continue;
  const account=x.wallet_account_id?walletName.get(x.wallet_account_id):x.bank_account_id?bankName.get(x.bank_account_id):x.cash_box_id?boxName.get(x.cash_box_id):undefined;
  if(!sourceByJournal.has(x.journal_id))sourceByJournal.set(x.journal_id,{id:x.id,date:x.document_date,number:x.document_number,type:x.document_type,description:originalNote(x.notes)||x.reference_number||"",currency:x.currency_code,account});
 }
 for(const [rows,type,numberField,dateField] of [[salesReturnRows,"sales_return","return_number","return_date"],[purchaseReturnRows,"purchase_return","return_number","return_date"]] as any[][]){
  for(const r of rows as any[]){
   if(r.status!=="posted")continue;
   if(!r.journal_id){pendingReturns.push({id:r.id,date:r[dateField],number:r[numberField],type,amount:Number(r.total_amount||0),currency:r.currency_code,description:originalNote(r.notes)||originalNote(r.reason)});continue;}
   if(!sourceByJournal.has(r.journal_id))sourceByJournal.set(r.journal_id,{id:r.id,date:r[dateField],number:r[numberField],type,description:originalNote(r.notes)||originalNote(r.reason),currency:r.currency_code});
  }
 }
 // One movement per journal: sum the party's own control lines (debit positive).
 const groups=new Map<string,{debit:number;credit:number;journal:any;currency:string}>();
 for(const line of controlRows){
  const journal=asRows(line.journal)[0];
  if(!journal||journal.status!=="posted")continue;
  const group=groups.get(line.journal_id)||{debit:0,credit:0,journal,currency:""};
  group.debit+=Number(line.debit||0);
  group.credit+=Number(line.credit||0);
  if(!group.currency&&line.currency_code)group.currency=line.currency_code;
  groups.set(line.journal_id,group);
 }
 // Name a manual journal after the return document it settles, but only when
 // exactly one posted return of this party matches its amount and sits within
 // three days of it; anything ambiguous keeps the journal number.
 const dayGap=(left:string,right:string)=>Math.abs(new Date(String(left).slice(0,10)).getTime()-new Date(String(right).slice(0,10)).getTime())/86_400_000;
 const claimedReturns=new Set<string>();
 for(const [journalId,group] of groups){
  if(sourceByJournal.has(journalId))continue;
  const net=group.debit-group.credit;
  const matches=pendingReturns.filter(r=>!claimedReturns.has(r.id)&&Math.abs(r.amount)>0.005
   &&(r.type==="sales_return"?Math.abs(net+Number(r.amount))<0.005:Math.abs(net-Number(r.amount))<0.005)
   &&dayGap(group.journal.journal_date,r.date)<=3);
  if(matches.length!==1)continue;
  const match=matches[0];
  claimedReturns.add(match.id);
  sourceByJournal.set(journalId,{id:match.id,date:match.date,number:match.number,type:match.type,description:match.description,currency:match.currency});
 }
 for(const r of pendingReturns)if(!claimedReturns.has(r.id))exceptions.push({id:r.id,date:r.date,number:r.number,type:r.type,amount:r.amount});
 // Manual journals have no document to name their money side; read it off 11xx.
 const manualJournalIds=[...groups.keys()].filter(id=>!sourceByJournal.has(id));
 const codeByJournal=new Map<string,string>();
 if(manualJournalIds.length){
  const labelRows=await fetchRowsInChunks<any>((chunk:string[])=>db.from("journal_lines").select("journal_id,account_code").in("journal_id",chunk).like("account_code","11%"),manualJournalIds,100);
  if(labelRows.error)throw labelRows.error;
  for(const row of (labelRows.data||[]) as any[])if(!codeByJournal.has(row.journal_id))codeByJournal.set(row.journal_id,row.account_code);
 }
  // Same-day order follows the source document number, not the journal
 // number: Manager assigned journal numbers in a different order than its
 // voucher numbers (invoice 34 has journal 00775, invoice 33 has 00776), so
 // sorting by journal number put 34 before 33 and broke the running balance.
 const dated:{movement:PartyMovement;sortDate:string;sortNumber:string}[]=[];
 for(const [journalId,group] of groups){
  const source=sourceByJournal.get(journalId);
  const net=group.debit-group.credit;
  dated.push({sortDate:String(group.journal.journal_date||source?.date||""),sortNumber:String(source?.number||group.journal.journal_number||""),movement:{
   id:source?.id||journalId,
   date:source?.date||group.journal.journal_date,
   number:source?.number||group.journal.journal_number,
   type:source?.type||"journal",
   description:source?.description||originalNote(group.journal.description),
   status:"posted",
   currency:source?.currency||group.currency,
   debit:net>0.005?net:0,
   credit:net<-0.005?-net:0,
   balance:0,
   account:source?.account||labelByCode.get(codeByJournal.get(journalId)||"")||undefined
  }});
 }
 dated.sort((a,b)=>a.sortDate.localeCompare(b.sortDate)||a.sortNumber.localeCompare(b.sortNumber,undefined,{numeric:true}));
 const movements=dated.map(entry=>entry.movement);
 let running=0;
 for(const movement of movements){running+=movement.debit-movement.credit;movement.balance=running;}
 exceptions.sort((a,b)=>String(a.date).localeCompare(String(b.date)));
 return {movements,exceptions};
}

export default function PartiesPage({language,canWrite=false,isActive=true}:{language:Language;canWrite?:boolean;isActive?:boolean}){
 const ar=language==="ar",t=words[language];
 const [dateRange,setDateRange]=useState({from:"",to:""});
 const statementPdfRef=useRef<HTMLDivElement>(null);
 const [pdfBusy,setPdfBusy]=useState(false);
 const [sourceOpen,setSourceOpen]=useState(false),[sourceLoading,setSourceLoading]=useState(false),[sourceError,setSourceError]=useState(""),[sourceDoc,setSourceDoc]=useState<any>(null);
 const [rows,setRows]=useState<PartyRow[]>([]),[query,setQuery]=useState(""),[filter,setFilter]=useState("all"),[show,setShow]=useState(false),[selectedParty,setSelectedParty]=useState<PartyRow|null>(null),[movements,setMovements]=useState<PartyMovement[]>([]),[statementLoading,setStatementLoading]=useState(false),[statementError,setStatementError]=useState(""),[loading,setLoading]=useState(true),[busy,setBusy]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState("");
 const [statementFrom,setStatementFrom]=useState(""),[statementTo,setStatementTo]=useState(""),[statementType,setStatementType]=useState("all"),[statementSearch,setStatementSearch]=useState(""),[statementExceptions,setStatementExceptions]=useState<StatementException[]>([]);
 const filteredMovements=useMemo(()=>movements.filter(m=>(!statementFrom||m.date>=statementFrom)&&(!statementTo||m.date<=statementTo)&&(statementType==="all"||m.type===statementType)&&(!statementSearch.trim()||`${m.number} ${m.description} ${statementTypeLabel(m.type)}`.toLowerCase().includes(statementSearch.trim().toLowerCase()))),[movements,statementFrom,statementTo,statementType,statementSearch,ar]);
 // Newest date first, but same-day rows keep the document order (33, 34, 65),
 // not the reverse of the ledger order; the running balance stays attached to
 // each row and is read from the oldest row upward.
 const displayedMovements=useMemo(()=>[...filteredMovements].sort((a,b)=>String(b.date).localeCompare(String(a.date))||String(a.number).localeCompare(String(b.number),undefined,{numeric:true})),[filteredMovements]);
 // Why the balance differs from the invoice outstanding: the owner needs to see
 // which part of the statement is invoices, which is vouchers, and which is a
 // manual/imported journal that no document explains.
 const statementComposition=useMemo(()=>{const voucherTypes=new Set(["receipt","payment","customer_refund","supplier_refund"]);const buckets={invoices:0,vouchers:0,manual:0};for(const m of filteredMovements){const net=Number(m.debit||0)-Number(m.credit||0);if(m.type==="journal")buckets.manual+=net;else if(voucherTypes.has(m.type))buckets.vouchers+=net;else buckets.invoices+=net;}return buckets;},[filteredMovements]);
 const [organizationId,setOrganizationId]=useState(""),[baseCurrency,setBaseCurrency]=useState(""),[editingId,setEditingId]=useState(""),[partyBalances,setPartyBalances]=useState<Map<string,number>>(new Map());
 const statementExceptionNotice=useMemo(()=>{
  if(!statementExceptions.length)return "";
  const total=statementExceptions.reduce((sum,x)=>sum+x.amount,0);
  const numbers=statementExceptions.slice(0,5).map(x=>shortDocumentNumber(x.number)).join(" · ")+(statementExceptions.length>5?" …":"");
  return ar
   ?`${statementExceptions.length.toLocaleString("en-US")} مستندًا مرحّلًا غير مرتبط بقيد محاسبي (${fmtMoney(total)} ${currencyLabel(baseCurrency,ar)}): ${numbers} — الرصيد أعلاه محسوب من الأستاذ فقط؛ راجع ترحيل هذه المستندات.`
   :`${statementExceptions.length.toLocaleString("en-US")} posted documents are not linked to a journal entry (${fmtMoney(total)} ${currencyLabel(baseCurrency,ar)}): ${numbers}. The balance above is the ledger only; review their posting.`;
 },[statementExceptions,ar,baseCurrency]);
 const [companyInfo,setCompanyInfo]=useState<{nameAr:string;nameEn:string;address:string;tax:string;logoUrl:string}>({nameAr:"",nameEn:"",address:"",tax:"",logoUrl:""});
 useEffect(()=>{const handler=(event:Event)=>setCompanyInfo(v=>({...v,logoUrl:(event as CustomEvent<string>).detail||""}));window.addEventListener("ms-company-logo-updated",handler);return ()=>window.removeEventListener("ms-company-logo-updated",handler);},[]);
 const [draft,setDraft]=useState({code:"",nameAr:"",nameEn:"",kind:"customer" as PartyKind,phone:"",extraPhones:"",email:"",tax:"",address:"",creditLimit:"0",paymentTerms:"30"});
 const [sortKey,setSortKey]=useState<"party_code"|"name"|"party_kind"|"phone"|"email"|"credit_limit"|"is_active"|"balance">("balance"),[sortDirection,setSortDirection]=useState<"asc"|"desc">("desc");
 async function load(force=false){
  if(!supabase){setError(t.config);setLoading(false);return;}
  const client=supabase;
  setLoading(true);setError("");
  try{
   const scope=await getErpScope();
   const cacheKey=`parties:${scope.userId}:${scope.organizationId}:${scope.branchId}`;
   const snapshot=await getOrLoadCached(cacheKey,async()=>{
    const [org,parties]=await Promise.all([
     (client as any).from("organizations").select("id,base_currency,name_ar,name_en,address,tax_number,logo_path").eq("id",scope.organizationId).single(),
     fetchAllRows(client.from("parties").select("id,party_code,name_ar,name_en,party_kind,phone,phones,email,tax_number,address,credit_limit,payment_terms_days,is_active,created_at,anonymized_at").order("party_code"))
    ]);
    if(org.error)throw org.error;
    if(parties.error)throw parties.error;
    return {organizationId:org.data.id,baseCurrency:org.data.base_currency||"",rows:parties.data??[],companyNameAr:org.data.name_ar||"",companyNameEn:org.data.name_en||"",companyAddress:org.data.address||"",companyTax:org.data.tax_number||"",companyLogoPath:org.data.logo_path||""};
   },{force,ttlMs:5*60*1000});
   setOrganizationId(snapshot.organizationId);setBaseCurrency(snapshot.baseCurrency);setRows(snapshot.rows);
   try{setPartyBalances(await fetchPartyBalancesMap({organizationId:scope.organizationId,branchId:scope.branchId,userId:scope.userId},force));}catch{setPartyBalances(new Map());}
   setCompanyInfo({nameAr:snapshot.companyNameAr||"",nameEn:snapshot.companyNameEn||"",address:snapshot.companyAddress||"",tax:snapshot.companyTax||"",logoUrl:snapshot.companyLogoPath?client.storage.from("ms-factory-branding").getPublicUrl(snapshot.companyLogoPath).data.publicUrl:""});
  }catch(e){setError(getDatabaseError(e,language));}
  finally{setLoading(false);}
 }
 useErpRealtimeRefresh(() => { invalidateQueryCache("parties:"); invalidateQueryCache("party-balances:"); invalidateQueryCache("party-statement:"); void load(true); }, ["documents","cash_documents","sales_returns","purchase_returns"], isActive);
 useEffect(()=>{ if(isActive) void load(); },[isActive]);
 const filtered=useMemo(()=>rows.filter(p=>(filter==="all"||p.party_kind===filter)&&(!dateRange.from||p.created_at.slice(0,10)>=dateRange.from)&&(!dateRange.to||p.created_at.slice(0,10)<=dateRange.to)&&[p.party_code,shortDocumentNumber(p.party_code),p.name_ar,p.name_en??"",p.phone??"",(p.phones||[]).join(" "),p.email??"",p.address??""].some(v=>v.toLowerCase().includes(query.trim().toLowerCase()))).sort((a,b)=>{if(sortKey==="balance"){const bal=(p:PartyRow)=>partyDisplayBalance(partyBalances.get(p.id)||0,p.party_kind);const lb=bal(a),rb=bal(b);const group=(v:number)=>v>0?0:v<0?1:2;if(group(lb)!==group(rb))return group(lb)-group(rb);const dir=sortDirection==="asc"?1:-1;return dir*(lb-rb)||a.party_code.localeCompare(b.party_code);}const value=(p:PartyRow):string|number|boolean=>sortKey==="name"?(ar?p.name_ar:(p.name_en||p.name_ar)):p[sortKey as keyof PartyRow] as string|number|boolean;const left=value(a),right=value(b);const result=typeof left==="number"&&typeof right==="number"?left-right:typeof left==="boolean"&&typeof right==="boolean"?Number(left)-Number(right):String(left??"").localeCompare(String(right??""),ar?"ar":"en",{numeric:true,sensitivity:"base"});return (sortDirection==="asc"?1:-1)*result||a.party_code.localeCompare(b.party_code);}),[rows,filter,query,dateRange,sortKey,sortDirection,ar,partyBalances]);
 function toggleSort(key:typeof sortKey){if(sortKey!==key){setSortKey(key);setSortDirection("desc");}else if(sortDirection==="desc")setSortDirection("asc");else{setSortKey("balance");setSortDirection("desc");}}
 const [shownRows,setShownRows]=useState(100);
 useEffect(()=>{setShownRows(100);},[query,filter,dateRange,sortKey,sortDirection]);
 const visibleParties=useMemo(()=>filtered.slice(0,shownRows),[filtered,shownRows]);
 function sortHeader(label:string,key:typeof sortKey){return <button type="button" className={`table-sort-trigger${sortKey===key?" active":""}`} onClick={()=>toggleSort(key)} aria-label={`${label}: ${sortKey===key?(sortDirection==="asc"?"ascending":"descending"):"sort"}`}>{label}</button>;}
 const count=(kind:PartyKind)=>rows.filter(p=>p.party_kind===kind||p.party_kind==="both").length;
 // Single-nature totals show the amount due to/from that nature (supplier
 // and subcontractor signs flipped). A mixed view must instead net the raw
 // debit-positive ledger; otherwise customer receivables and supplier
 // payables are both added as positive and the card overstates the total.
 const mixedBalanceView=filter==="all"||filter==="both";
 const filteredBalance=filtered.reduce((sum,party)=>{const balance=Number(partyBalances.get(party.id)||0);return sum+(mixedBalanceView?balance:partyDisplayBalance(balance,party.party_kind));},0);
 const balanceCardLabel=filter==="customer"?(ar?"إجمالي أرصدة العملاء":"Customer total balance"):filter==="supplier"?(ar?"إجمالي أرصدة الموردين":"Supplier total balance"):filter==="subcontractor"?(ar?"إجمالي أرصدة مصانع التشغيل":"Subcontractor total balance"):filter==="both"?(ar?"إجمالي أرصدة العملاء والموردين":"Customers & suppliers total balance"):(ar?"إجمالي الأرصدة":"Total balance");
 const kindLabel=(k:string)=>({customer:t.customer,supplier:t.supplier,both:t.both,subcontractor:t.subcontractor}[k]??k);
 function exportParties(){downloadExcelFile("MS-Factory-Parties-"+localDateString(),[t.code,t.name,t.kind,t.phone,t.email,t.tax,t.address,t.credit+" ("+baseCurrency+")",t.balance+" ("+baseCurrency+")",t.status],filtered.map(p=>[shortDocumentNumber(p.party_code),p.name_ar,kindLabel(p.party_kind),(p.phones||[]).filter(Boolean).join(" / ")||p.phone||"",p.email||"",p.tax_number||"",p.address||"",Number(p.credit_limit)>0?p.credit_limit:(ar?"بلا حد":"Unlimited"),partyDisplayBalance(partyBalances.get(p.id)||0,p.party_kind),p.is_active?t.active:t.inactive]));}
 function exportStatement(){if(!selectedParty)return;const multiCurrency=new Set(filteredMovements.map(m=>m.currency)).size>1;downloadExcelFile("Statement-"+selectedParty.party_code,[ar?"التاريخ":"Date",ar?"رقم المستند":"Document",ar?"النوع":"Type",ar?"البيان":"Description",ar?"الحساب":"Account",ar?"مدين":"Debit",ar?"دائن":"Credit",ar?"الرصيد":"Balance",...(multiCurrency?[ar?"العملة":"Currency"]:[])], displayedMovements.map(m=>multiCurrency?[formatDate(m.date),shortDocumentNumber(m.number),statementTypeLabel(m.type),originalNote(m.description),m.account||"",m.debit,m.credit,m.balance,currencyLabel(m.currency,ar)]:[formatDate(m.date),shortDocumentNumber(m.number),statementTypeLabel(m.type),originalNote(m.description),m.account||"",m.debit,m.credit,m.balance]));}
 function statementTypeLabel(type:string){
  const map:Record<string,[string,string]>={sales_invoice:["فاتورة مبيعات","Sales Invoice"],purchase_invoice:["فاتورة مشتريات","Purchase Invoice"],sales_return:["مردود مبيعات","Sales Return"],purchase_return:["مردود مشتريات","Purchase Return"],sales:["فاتورة مبيعات","Sales Invoice"],purchase:["فاتورة مشتريات","Purchase Invoice"],receipt:["سند قبض","Receipt"],payment:["سند صرف","Payment"],customer_refund:["رد نقدي للعميل","Customer Refund"],supplier_refund:["تحصيل رد مورد","Supplier Refund"],journal:["قيد يومية يدوي/مستورد","Manual/imported journal"]};
  const hit=map[type];return hit?(ar?hit[0]:hit[1]):(ar?"مستند":"Document");
 }
 function buildStatementDocumentData():StatementDocumentData|null{
  if(!selectedParty)return null;
  const totalsMap=new Map<string,{currency:string;debit:number;credit:number;balance:number}>();
  for(const m of filteredMovements){const total=totalsMap.get(m.currency)||{currency:m.currency,debit:0,credit:0,balance:0};total.debit+=m.debit;total.credit+=m.credit;total.balance=m.balance;totalsMap.set(m.currency,total);}
  return {
   language:ar?"ar":"en",
   companyName:ar?companyInfo.nameAr||companyInfo.nameEn:companyInfo.nameEn||companyInfo.nameAr,
   companyAddress:companyInfo.address||undefined,companyTaxNumber:companyInfo.tax||undefined,logoUrl:companyInfo.logoUrl||undefined,
   partyName:ar?selectedParty.name_ar:(selectedParty.name_en||selectedParty.name_ar),
   partyCode:shortDocumentNumber(selectedParty.party_code),partyKindLabel:kindLabel(selectedParty.party_kind),
   partyPhone:selectedParty.phone||undefined,partyEmail:selectedParty.email||undefined,partyTaxNumber:selectedParty.tax_number||undefined,partyAddress:selectedParty.address||undefined,partyKind:selectedParty.party_kind,
   creditLimitLabel:Number(selectedParty.credit_limit)>0?`${Number(selectedParty.credit_limit).toLocaleString("en-US")}\u00A0${currencyLabel(baseCurrency,ar)}`:(ar?"بلا حد":"Unlimited"),
   generatedAtLabel:formatDate(localDateString()),
   rows:filteredMovements.map(m=>({dateLabel:formatDate(m.date),number:shortDocumentNumber(m.number),typeLabel:statementTypeLabel(m.type),description:originalNote(m.description),account:m.account||"",debit:m.debit,credit:m.credit,balance:m.balance,currency:m.currency})),
   totalsByCurrency:Array.from(totalsMap.values()),
  };
 }
 async function printStatementA4(){const data=buildStatementDocumentData();if(!data||!selectedParty)return;const opened=await printStatementDocument(data,(ar?"كشف-حساب-":"statement-")+selectedParty.party_code);if(!opened)window.print();}
 async function shareStatementPdf(format: ShareDocumentFormat = "pdf"){const data=buildStatementDocumentData();if(!data||!selectedParty)return;setPdfBusy(true);setStatementError("");try{const result=await shareStatementDocument(data,format);if(result==="downloaded")setNotice((ar?"تم تنزيل المستند على جهازك.":"Document downloaded to your device."));else if(result==="shared")setNotice((ar?"تم فتح خيارات مشاركة المستند.":"Document sharing options opened."));else if(result==="printed")setNotice(ar?"تم فتح مستند الطباعة — احفظه بصيغة PDF.":"Print document opened — save it as PDF.");}catch(e){setStatementError(getDatabaseError(e,language));}finally{setPdfBusy(false);}}

 function openCreate(){setEditingId("");setDraft({code:"",nameAr:"",nameEn:"",kind:"customer",phone:"",extraPhones:"",email:"",tax:"",address:"",creditLimit:"0",paymentTerms:"30"});setError("");setNotice("");setShow(true);}
 function openEdit(p:PartyRow){setEditingId(p.id);setDraft({code:p.party_code,nameAr:p.name_ar,nameEn:p.name_en||"",kind:p.party_kind as PartyKind,phone:p.phone||"",extraPhones:(p.phones||[]).filter(x=>x&&x!==p.phone).join("\n"),email:p.email||"",tax:p.tax_number||"",address:p.address||"",creditLimit:String(p.credit_limit),paymentTerms:String(p.payment_terms_days??30)});setError("");setNotice("");setShow(true);}
  async function openStatement(party:PartyRow){
  if(!supabase)return;setSelectedParty(party);setMovements([]);setStatementExceptions([]);setStatementError("");setStatementLoading(true);setStatementFrom("");setStatementTo("");setStatementType("all");setStatementSearch("");
  try{
   const scope=await getErpScope();
   const cacheKey=`party-statement:${scope.userId}:${scope.organizationId}:${scope.branchId}:${party.id}`;
   // Re-opening the same party re-runs nothing for five minutes; the realtime
   // hook drops this prefix on any document or voucher change.
   const data=await getOrLoadCached(cacheKey,()=>loadPartyMovements(party,scope),{ttlMs:5*60_000,staleMs:15*60_000});
   setMovements(data.movements);setStatementExceptions(data.exceptions);
  }catch(e){setStatementError(getDatabaseError(e,language));}
  finally{setStatementLoading(false);}
 }
 async function openSource(m:PartyMovement){
  if(!supabase)return;setSourceError("");setSourceDoc(null);setSourceLoading(true);setSourceOpen(true);
  try{
   const cashTypes=["receipt","payment","customer_refund","supplier_refund"];
   if(m.type==="journal"){
     const {data,error}=await supabase.from("journals").select("*").eq("id",m.id).single();if(error)throw error;
     const {data:lineData,error:lineError}=await supabase.from("journal_lines").select("*").eq("journal_id",m.id);if(lineError)throw lineError;
     const accountCodes=[...new Set(((lineData||[]) as any[]).map((l:any)=>l.account_code))];
     const accountNames=new Map<string,string>();
     if(accountCodes.length){const ac=await fetchRowsInChunks<any>((chunk)=>(supabase as any).from("chart_of_accounts").select("account_code,name_ar,name_en").in("account_code",chunk),accountCodes as string[]);if(!ac.error)for(const a of (ac.data||[]) as any[])accountNames.set(a.account_code,a.account_code+" — "+(ar?a.name_ar:(a.name_en||a.name_ar)));}
     setSourceDoc({kind:"document",header:{...data,document_number:(data as any).journal_number,document_date:(data as any).journal_date,document_type:m.type},lines:((lineData||[]) as any[]).map((l:any)=>({id:l.id,productName:accountNames.get(l.account_code)||l.account_code,quantity:1,unit_price:Number(l.debit||0)-Number(l.credit||0),discount_amount:0,line_total:Number(l.debit||0)-Number(l.credit||0)}))});
    }else if(m.type==="sales_return"||m.type==="purchase_return"){
    const table=m.type==="sales_return"?"sales_returns":"purchase_returns",lineTable=m.type==="sales_return"?"sales_return_lines":"purchase_return_lines",fk=m.type==="sales_return"?"sales_return_id":"purchase_return_id";
    const {data,error}=await (supabase as any).from(table).select("*").eq("id",m.id).single();if(error)throw error;
    const {data:lineData,error:lineError}=await (supabase as any).from(lineTable).select("*").eq(fk,m.id);if(lineError)throw lineError;
    const productIds=[...new Set(((lineData||[]) as any[]).map(l=>l.product_id).filter(Boolean))];
    const names=new Map<string,string>();
    if(productIds.length){const pr=await fetchRowsInChunks<any>((chunk)=>(supabase as any).from("products").select("id,name_ar,name_en").in("id",chunk),productIds as string[]);if(!pr.error)for(const p of (pr.data||[]) as any[])names.set(p.id,ar?p.name_ar:(p.name_en||p.name_ar));}
    setSourceDoc({kind:"document",header:{...data,document_number:data.return_number,document_date:data.return_date,document_type:m.type},lines:((lineData||[]) as any[]).map(l=>({id:l.id,productName:names.get(l.product_id)||"—",quantity:l.returned_quantity,unit_price:l.unit_price,discount_amount:0,line_total:l.line_total}))});
   }else if(cashTypes.includes(m.type)){
    const {data,error}=await supabase.from("cash_documents").select("*").eq("id",m.id).single();if(error)throw error;
    // The voucher dialog used to show the amount alone, so a receipt or payment
    // line in the statement could not be explained. Load the party, the paying
    // account and the journal number with it.
    const voucher=data as any;
    const [partyResult,boxResult,bankResult,walletResult,journalResult]=await Promise.all([
     voucher.party_id?supabase.from("parties").select("party_code,name_ar,name_en").eq("id",voucher.party_id).maybeSingle():Promise.resolve({data:null}),
     voucher.cash_box_id?supabase.from("cash_boxes").select("name_ar,name_en").eq("id",voucher.cash_box_id).maybeSingle():Promise.resolve({data:null}),
     voucher.bank_account_id?supabase.from("bank_accounts").select("bank_name_ar,bank_name_en").eq("id",voucher.bank_account_id).maybeSingle():Promise.resolve({data:null}),
     voucher.wallet_account_id?(supabase as any).from("wallet_accounts").select("name_ar,name_en").eq("id",voucher.wallet_account_id).maybeSingle():Promise.resolve({data:null}),
     voucher.journal_id?supabase.from("journals").select("journal_number,journal_date").eq("id",voucher.journal_id).maybeSingle():Promise.resolve({data:null})
    ]);
    const partyRow=partyResult.data as any,box=boxResult.data as any,bank=bankResult.data as any,wallet=walletResult.data as any,journal=journalResult.data as any;
    setSourceDoc({kind:"cash",header:{...voucher,
     party_label:partyRow?(ar?partyRow.name_ar:(partyRow.name_en||partyRow.name_ar)):"",
     account_label:box?(ar?box.name_ar:(box.name_en||box.name_ar)):bank?(ar?bank.bank_name_ar:(bank.bank_name_en||bank.bank_name_ar)):wallet?(ar?wallet.name_ar:(wallet.name_en||wallet.name_ar)):"",
     journal_number:journal?.journal_number||"",journal_date:journal?.journal_date||""},lines:[]});
   }else{
    const {data,error}=await supabase.from("documents").select("*").eq("id",m.id).single();if(error)throw error;
    const {data:lineData,error:lineError}=await supabase.from("document_lines").select("id,product_id,quantity,unit_price,discount_amount,line_total,legacy_source_item_name").eq("document_id",m.id);if(lineError)throw lineError;
    const productIds=[...new Set(((lineData||[]) as any[]).map(l=>l.product_id).filter(Boolean))];
    const names=new Map<string,string>();
    if(productIds.length){const pr=await fetchRowsInChunks<any>((chunk)=>(supabase as any).from("products").select("id,name_ar,name_en").in("id",chunk),productIds as string[]);if(!pr.error)for(const p of (pr.data||[]) as any[])names.set(p.id,ar?p.name_ar:(p.name_en||p.name_ar));}
    setSourceDoc({kind:"document",header:data,lines:((lineData||[]) as any[]).map(l=>({...l,productName:names.get(l.product_id)||l.legacy_source_item_name||"—"}))});
   }
  }catch(e){setSourceError(getDatabaseError(e,language));}
  finally{setSourceLoading(false);}
 }
 async function toggleActive(p:PartyRow){if(!supabase||!canWrite)return;setBusy(true);setError("");setNotice("");const {error}=await supabase.from("parties").update({is_active:!p.is_active}).eq("id",p.id);if(error)setError(getDatabaseError(error,language));else{invalidateQueryCache("parties:");setNotice(ar?(p.is_active?"تم إيقاف الطرف.":"تم تفعيل الطرف."):(p.is_active?"Party deactivated.":"Party activated."));await load(true);}setBusy(false);}
 async function submit(e:FormEvent<HTMLFormElement>){
  e.preventDefault();if(!supabase)return;
  if(!draft.nameAr.trim()||!organizationId){setError(t.required);return;}
  setBusy(true);setError("");setNotice("");
  const extraPhones=draft.extraPhones.split(/[\n,;]+/).map(value=>value.trim()).filter(Boolean);
 const allPhones=Array.from(new Set([draft.phone.trim(),...extraPhones].filter(Boolean)));
 const values={name_ar:draft.nameAr.trim(),name_en:draft.nameEn.trim()||null,party_kind:draft.kind,phone:allPhones[0]||null,phones:allPhones,email:draft.email.trim()||null,tax_number:draft.tax.trim()||null,address:draft.address.trim()||null,credit_limit:Math.max(0,Number(draft.creditLimit)||0),payment_terms_days:Math.max(0,Math.min(365,Number(draft.paymentTerms)||0))};
  const result=editingId
   ? await supabase.from("parties").update(values).eq("id",editingId)
   : await supabase.from("parties").insert({...values,organization_id:organizationId} as any);
  if(result.error)setError(result.error.code==="23505"?t.duplicate:getDatabaseError(result.error,language));
  else{setNotice(editingId?(ar?"تم تحديث بيانات الطرف.":"Party updated."):t.saved);setShow(false);setEditingId("");setDraft({code:"",nameAr:"",nameEn:"",kind:"customer",phone:"",extraPhones:"",email:"",tax:"",address:"",creditLimit:"0",paymentTerms:"30"});invalidateQueryCache("parties:");await load(true);}
  setBusy(false);
 }
 return <section>
  <div className="module-toolbar"><div><h2>{t.title}</h2><p>{t.subtitle}</p></div></div>
  <DateRangeFilter language={language} onChange={(from,to)=>setDateRange({from,to})} onExport={exportParties}/>
  <div className="catalog-summary"><article><span>{t.total}</span><strong>{rows.length}</strong></article><article><span>{balanceCardLabel}</span><strong className={filteredBalance<0?"negative-value":""}>{fmtMoney(filteredBalance)}{"\u00A0"}{currencyLabel(baseCurrency,ar)}</strong></article>{filter==="all"&&<><article><span>{t.customers}</span><strong>{count("customer")}</strong></article><article><span>{t.suppliers}</span><strong>{count("supplier")}</strong></article><article><span>{t.subcontractors}</span><strong>{count("subcontractor")}</strong></article></>}{filter==="customer"&&<article><span>{t.customers}</span><strong>{count("customer")}</strong></article>}{filter==="supplier"&&<article><span>{t.suppliers}</span><strong>{count("supplier")}</strong></article>}{filter==="subcontractor"&&<article><span>{t.subcontractors}</span><strong>{count("subcontractor")}</strong></article>}{filter==="both"&&<><article><span>{t.customers}</span><strong>{count("customer")}</strong></article><article><span>{t.suppliers}</span><strong>{count("supplier")}</strong></article></>}</div>
  <div className="inventory-tabs parties-tabs">{(["all","customer","supplier","both","subcontractor"]).map(v=><button key={v} className={filter===v?"selected":""} onClick={()=>setFilter(v)}>{v==="all"?t.all:kindLabel(v)}</button>)}<div className="user-search parties-filter-search"><Search size={16}/><input type="search" className="catalog-search" value={query} onChange={e=>setQuery(e.target.value)} placeholder={t.search}/></div>{canWrite&&<button className="catalog-button primary" onClick={openCreate}><Plus size={16}/>{t.add}</button>}</div>
  <div className="panel catalog-table-panel"><div className="table-wrap"><table><thead><tr><th>{sortHeader(t.code,"party_code")}</th><th>{sortHeader(t.name,"name")}</th><th>{sortHeader(t.kind,"party_kind")}</th><th>{sortHeader(t.phone,"phone")}</th><th>{sortHeader(t.email,"email")}</th><th>{sortHeader(t.credit,"credit_limit")}</th><th>{sortHeader(t.balance,"balance")}</th><th>{sortHeader(t.status,"is_active")}</th>{canWrite&&<th>{t.actions}</th>}</tr></thead><tbody>{visibleParties.map(p=><tr key={p.id} className="clickable-document-row" onClick={()=>void openStatement(p)} tabIndex={0} onKeyDown={e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();void openStatement(p);}}}>
   <td data-label={t.code} className="document-number">{shortDocumentNumber(p.party_code)}</td><td data-label={t.name} className="product-name-cell">{canWrite?<button type="button" className="product-name-link" title={t.edit} aria-label={`${t.edit}: ${ar?p.name_ar:(p.name_en||p.name_ar)}`} onClick={e=>{e.stopPropagation();openEdit(p);}}><strong>{ar?p.name_ar:(p.name_en||p.name_ar)}</strong></button>:<strong>{ar?p.name_ar:(p.name_en||p.name_ar)}</strong>}</td>
   <td data-label={t.kind}><span className="type-chip">{kindLabel(p.party_kind)}</span></td><td data-label={t.phone}><span style={{whiteSpace:"nowrap"}}><Phone size={12} style={{verticalAlign:"middle",marginInlineEnd:4}}/>{p.phone||"—"}{(p.phones||[]).filter(x=>x&&x!==p.phone).length>0&&<small className="operation-subtitle">{` +${(p.phones||[]).filter(x=>x&&x!==p.phone).length}`}</small>}</span></td>
   <td data-label={t.email}>{p.email?<span style={{whiteSpace:"nowrap"}}><Mail size={12} style={{verticalAlign:"middle",marginInlineEnd:4}}/>{p.email}</span>:"—"}</td>
   <td data-label={t.credit} className={((Number(p.credit_limit))<0?"negative-value":"")}>{fmtMoney(p.credit_limit)}{"\u00A0"}{currencyLabel(baseCurrency,ar)}</td><td data-label={t.balance} className={(partyDisplayBalance(partyBalances.get(p.id)||0,p.party_kind)<0?"negative-value":"")}>{formatPartyBalance(partyBalances.get(p.id),baseCurrency,ar,p.party_kind)}</td><td data-label={t.status}><span className={`stock-pill ${p.is_active?"":"low"}`}>{p.is_active?t.active:t.inactive}</span>{p.anonymized_at&&<> <span className="stock-pill low">{t.anonymized}</span></>}</td>{canWrite&&<td data-label={t.actions}><div className="catalog-actions"><button className="catalog-button icon-only-action" disabled={busy} onClick={e=>{e.stopPropagation();void openStatement(p);}} title={ar?"كشف حساب":"Statement"} aria-label={ar?"كشف حساب":"Statement"}><FileText size={15}/></button><button className="catalog-button icon-only-action" disabled={busy} onClick={e=>{e.stopPropagation();openEdit(p);}} title={t.edit} aria-label={t.edit}><Pencil size={15}/></button><button className="catalog-button icon-only-action" disabled={busy} onClick={e=>{e.stopPropagation();void toggleActive(p);}} title={p.is_active?t.deactivate:t.activate} aria-label={p.is_active?t.deactivate:t.activate}><Power size={15}/></button></div></td>}
  </tr>)}</tbody><tfoot><tr><th>{t.total}: {filtered.length}</th><th/><th/><th/><th/><th>{fmtMoney(filtered.reduce((s,p)=>s+Number(p.credit_limit||0),0))}{"\u00A0"}{currencyLabel(baseCurrency,ar)}</th><th className={filteredBalance<0?"negative-value":""}>{fmtMoney(filteredBalance)}{"\u00A0"}{currencyLabel(baseCurrency,ar)}</th><th/>{canWrite&&<th/>}</tr></tfoot></table>{visibleParties.length<filtered.length&&<div className="load-more"><button type="button" className="catalog-button" onClick={()=>setShownRows(v=>v+100)}>{ar?"عرض المزيد":"Show more"} ({visibleParties.length} / {filtered.length})</button></div>}{loading&&<div className="empty-state">{t.loading}</div>}{!loading&&!filtered.length&&<div className="empty-state">{t.empty}</div>}</div></div>
  <div className="notice"><span className="notice-dot"/>{t.balanceNote}</div>
  {notice&&<div className="notice"><span className="notice-dot"/>{notice}</div>}{error&&<div className="auth-message error" role="alert">{error}</div>}
  {selectedParty&&<div className="modal-backdrop document-detail-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget&&!statementLoading)setSelectedParty(null);}}><div ref={statementPdfRef} className="catalog-modal wide party-statement-modal" role="dialog" aria-modal="true"><div className="document-detail-heading statement-heading"><div className="statement-identity"><span className="statement-avatar" aria-hidden="true">{(ar?selectedParty.name_ar:(selectedParty.name_en||selectedParty.name_ar)).trim().charAt(0)}</span><div><span className="eyebrow">{ar?"كشف حساب الطرف":"Party account statement"}</span><h2>{ar?selectedParty.name_ar:(selectedParty.name_en||selectedParty.name_ar)}</h2><p className="statement-subtitle"><span className="statement-code">{shortDocumentNumber(selectedParty.party_code)}</span><span className="type-chip">{kindLabel(selectedParty.party_kind)}</span></p></div></div><button className="catalog-button icon-only-action" onClick={()=>setSelectedParty(null)} disabled={statementLoading} title={ar?"إغلاق":"Close"} aria-label={ar?"إغلاق":"Close"}><X size={17}/></button></div><div className="document-detail-meta statement-meta"><div><small>{t.phone}</small><strong>{(selectedParty.phones||[]).filter(Boolean).join(" · ")||selectedParty.phone||"—"}</strong></div><div><small>{t.email}</small><strong>{selectedParty.email||"—"}</strong></div><div><small>{t.tax}</small><strong>{selectedParty.tax_number||"—"}</strong></div><div><small>{t.credit}</small><strong>{Number(selectedParty.credit_limit)>0?`${Number(selectedParty.credit_limit).toLocaleString("en-US")}\u00A0${currencyLabel(baseCurrency,ar)}`:(ar?"بلا حد":"Unlimited")}</strong></div><div className="full"><small>{t.address}</small><strong>{selectedParty.address||"—"}</strong></div></div>{statementError&&<div className="auth-message error">{statementError}</div>}{!statementLoading&&statementExceptionNotice&&<div className="notice statement-exceptions" role="status"><span className="statement-exceptions-text">{statementExceptionNotice}</span></div>}{!statementLoading&&<div className="statement-toolbar"><div className="statement-toolbar-head"><strong>{ar?"فلاتر كشف الحساب":"Statement filters"}</strong><span className="statement-visibility" aria-live="polite">{ar?`عرض ${filteredMovements.length.toLocaleString("en-US")} من ${movements.length.toLocaleString("en-US")} حركة`:`Showing ${filteredMovements.length.toLocaleString("en-US")} of ${movements.length.toLocaleString("en-US")} movements`}</span><span className="statement-visibility">{ar?"فواتير":"Invoices"} <strong>{fmtMoney(statementComposition.invoices)}</strong></span><span className="statement-visibility">{ar?"سندات":"Vouchers"} <strong>{fmtMoney(statementComposition.vouchers)}</strong></span><span className="statement-visibility">{ar?"قيود يدوية":"Manual entries"} <strong>{fmtMoney(statementComposition.manual)}</strong></span><button type="button" className="catalog-button clear-filters-button" onClick={()=>{setStatementFrom("");setStatementTo("");setStatementType("all");setStatementSearch("");}}>{ar?"مسح الفلاتر":"Clear filters"}</button></div><div className="statement-filter-grid"><label>{ar?"من تاريخ":"From"}<DateInput value={statementFrom} onChange={e=>setStatementFrom(e.target.value)}/></label><label>{ar?"إلى تاريخ":"To"}<DateInput value={statementTo} onChange={e=>setStatementTo(e.target.value)}/></label><label>{ar?"النوع":"Type"}<select value={statementType} onChange={e=>setStatementType(e.target.value)}><option value="all">{ar?"كل الأنواع":"All types"}</option>{Array.from(new Set(movements.map(m=>m.type))).map(type=><option key={type} value={type}>{statementTypeLabel(type)}</option>)}</select></label><label className="statement-search-field">{ar?"بحث":"Search"}<input value={statementSearch} onChange={e=>setStatementSearch(e.target.value)} placeholder={ar?"رقم المستند أو البيان...":"Document number or description..."}/></label></div></div>}{statementLoading?<div className="empty-state">{ar?"جارٍ تحميل كشف الحساب...":"Loading account statement..."}</div>:<div className="table-wrap document-detail-lines"><table><thead><tr><th>{ar?"التاريخ":"Date"}</th><th>{ar?"المستند":"Document"}</th><th>{ar?"النوع":"Type"}</th><th>{ar?"البيان":"Description"}</th><th>{ar?"الحساب":"Account"}</th><th>{ar?"مدين":"Debit"}</th><th>{ar?"دائن":"Credit"}</th><th>{ar?"الرصيد":"Balance"}</th>{new Set(filteredMovements.map(m=>m.currency)).size>1&&<th>{ar?"العملة":"Currency"}</th>}</tr></thead><tbody>{displayedMovements.map(m=><tr key={m.id} className="clickable-document-row" title={ar?"عرض المستند الأصلي":"Open source document"} onClick={()=>void openSource(m)} tabIndex={0} onKeyDown={e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();void openSource(m);}}}><td data-label={ar?"التاريخ":"Date"} className="statement-date-cell">{formatDate(m.date)}</td><td data-label={ar?"المستند":"Document"} className="document-number">{shortDocumentNumber(m.number)}</td><td data-label={ar?"النوع":"Type"} className="statement-type-cell">{statementTypeLabel(m.type)}</td><td data-label={ar?"البيان":"Description"} className="statement-description-cell">{originalNote(m.description)||"—"}</td><td data-label={ar?"الحساب":"Account"} className="statement-account-cell" title={m.account||undefined}>{m.account||"—"}</td><td data-label={ar?"مدين":"Debit"}>{fmtMovement(m.debit)}</td><td data-label={ar?"دائن":"Credit"}>{fmtMovement(m.credit)}</td><td data-label={ar?"الرصيد":"Balance"} className={(partyDisplayBalance(m.balance,selectedParty.party_kind)<0?"negative-value":"")}>{formatRunningBalance(m.balance,ar,true,selectedParty.party_kind)}</td>{new Set(filteredMovements.map(x=>x.currency)).size>1&&<td data-label={ar?"العملة":"Currency"}>{currencyLabel(m.currency,ar)}</td>}</tr>)}</tbody><tfoot><tr><th>{ar?"الإجمالي":"Total"}: {filteredMovements.length}</th><th/><th/><th/><th/><th className={filteredMovements.reduce((s,m)=>s+Number(m.debit||0),0)<0?"negative-value":""}>{new Set(filteredMovements.map(m=>m.currency)).size<=1?fmtMoney(filteredMovements.reduce((s,m)=>s+Number(m.debit||0),0)):"—"}</th><th className={filteredMovements.reduce((s,m)=>s+Number(m.credit||0),0)<0?"negative-value":""}>{new Set(filteredMovements.map(m=>m.currency)).size<=1?fmtMoney(filteredMovements.reduce((s,m)=>s+Number(m.credit||0),0)):"—"}</th><th className={(filteredMovements.length?partyDisplayBalance(filteredMovements[filteredMovements.length-1].balance,selectedParty.party_kind):0)<0?"negative-value":""}>{new Set(filteredMovements.map(m=>m.currency)).size<=1&&filteredMovements.length?formatRunningBalance(filteredMovements[filteredMovements.length-1].balance,ar,true,selectedParty.party_kind):"—"}</th>{new Set(filteredMovements.map(m=>m.currency)).size>1&&<th/>}</tr></tfoot></table>{!filteredMovements.length&&<div className="empty-state">{movements.length?(ar?"لا توجد حركات مطابقة للفلاتر.":"No movements match the filters."):(ar?"لا توجد حركات مالية مرحلة لهذا الطرف.":"No posted financial activity for this party.")}</div>}</div>}<div className="catalog-form-actions invoice-print-actions"><button className="catalog-button primary" onClick={()=>void printStatementA4()} disabled={statementLoading||!filteredMovements.length}><Printer size={15}/>{ar?"طباعة":"Print"}</button><ShareDocumentMenu language={language} onShare={shareStatementPdf} busy={pdfBusy} disabled={statementLoading||!filteredMovements.length} /><button className="catalog-button export-excel-button" onClick={exportStatement} disabled={statementLoading||!filteredMovements.length}><FileSpreadsheet size={15}/>{ar?"تصدير Excel":"Export Excel"}</button><button className="catalog-button" onClick={()=>setSelectedParty(null)} disabled={statementLoading}>{ar?"إغلاق":"Close"}</button></div></div></div>}
  {sourceOpen&&<div className="modal-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget)setSourceOpen(false);}}><div className="catalog-modal wide" role="dialog" aria-modal="true"><div className="document-detail-heading"><div><span className="eyebrow">{ar?"المستند الأصلي":"Source document"}</span><h2>{sourceDoc?shortDocumentNumber(sourceDoc.header.document_number||""):"—"} · {sourceDoc?statementTypeLabel(sourceDoc.header.document_type):""}</h2></div><button className="catalog-button icon-only-action" onClick={()=>setSourceOpen(false)} title={ar?"إغلاق":"Close"} aria-label={ar?"إغلاق":"Close"}><X size={17}/></button></div>{sourceError&&<div className="auth-message error" role="alert">{sourceError}</div>}{sourceLoading?<div className="empty-state">{ar?"جارٍ تحميل المستند...":"Loading document..."}</div>:sourceDoc&&<div><div className="document-detail-meta"><div><small>{ar?"التاريخ":"Date"}</small><strong>{formatDate(sourceDoc.header.document_date)}</strong></div><div><small>{t.status}</small><strong>{sourceDoc.header.status}</strong></div><div><small>{ar?"العملة":"Currency"}</small><strong>{currencyLabel(sourceDoc.header.currency_code,ar)}</strong></div>{sourceDoc.kind==="cash"&&<div><small>{ar?"المبلغ":"Amount"}</small><strong>{fmtMoney(sourceDoc.header.amount)}{"\u00A0"}{currencyLabel(sourceDoc.header.currency_code,ar)}</strong></div>}{sourceDoc.kind==="cash"&&<div><small>{ar?"نوع السند":"Voucher type"}</small><strong>{statementTypeLabel(sourceDoc.header.document_type)}</strong></div>}{sourceDoc.kind==="cash"&&<div><small>{ar?"الطرف":"Party"}</small><strong>{sourceDoc.header.party_label||"—"}</strong></div>}{sourceDoc.kind==="cash"&&<div><small>{ar?"طريقة الدفع":"Payment method"}</small><strong>{sourceDoc.header.payment_method==="cash"?(ar?"نقدية":"Cash"):sourceDoc.header.payment_method==="check"?(ar?"شيك":"Cheque"):sourceDoc.header.payment_method==="wallet"?(ar?"محفظة إلكترونية":"E-wallet"):sourceDoc.header.payment_method==="mixed"?(ar?"مختلط":"Mixed"):(ar?"تحويل بنكي":"Bank transfer")}</strong></div>}{sourceDoc.kind==="cash"&&<div><small>{ar?"الخزنة / البنك":"Cash box / bank"}</small><strong>{sourceDoc.header.account_label||"—"}</strong></div>}{sourceDoc.kind==="cash"&&<div><small>{ar?"المرجع":"Reference"}</small><strong>{sourceDoc.header.reference_number||"—"}</strong></div>}{sourceDoc.kind==="cash"&&<div><small>{ar?"قيد اليومية":"Journal entry"}</small><strong>{sourceDoc.header.journal_number?shortDocumentNumber(sourceDoc.header.journal_number):"—"}</strong></div>}</div><div className="statement-note-block"><small>{ar?"البيان / الملاحظات":"Description / notes"}</small><p>{originalNote(sourceDoc.header.notes)||"—"}</p></div>{sourceDoc.kind==="document"&&<div className="table-wrap document-detail-lines"><table><thead><tr><th>{ar?"الصنف":"Item"}</th><th>{ar?"الكمية":"Qty"}</th><th>{ar?"سعر الوحدة":"Unit Price"}</th><th>{ar?"الخصم":"Discount"}</th><th>{ar?"الإجمالي":"Total"}</th></tr></thead><tbody>{sourceDoc.lines.map((l:any)=><tr key={l.id}><td>{l.productName}</td><td>{fmtMoney(l.quantity)}</td><td>{fmtMoney(l.unit_price)}</td><td>{fmtMovement(l.discount_amount)}</td><td>{fmtMoney(l.line_total)}</td></tr>)}</tbody><tfoot><tr><th>{ar?"الإجمالي":"Total"}: {sourceDoc.lines.length}</th><th>{fmtMoney(sourceDoc.lines.reduce((s:number,l:any)=>s+Number(l.quantity||0),0))}</th><th/><th>{fmtMoney(sourceDoc.lines.reduce((s:number,l:any)=>s+Number(l.discount_amount||0),0)+Number(sourceDoc.header.header_discount_amount||0))}</th><th>{fmtMoney(Math.max(0,sourceDoc.lines.reduce((s:number,l:any)=>s+Number(l.line_total||0),0)-Number(sourceDoc.header.header_discount_amount||0)))}{"\u00A0"}{currencyLabel(sourceDoc.header.currency_code,ar)}</th></tr></tfoot></table></div>}</div>}<div className="catalog-form-actions"><button className="catalog-button" onClick={()=>setSourceOpen(false)}>{ar?"إغلاق":"Close"}</button></div></div></div>}
   {show&&<div className="modal-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget)setShow(false);}}><div className="catalog-modal party-editor-modal" role="dialog" aria-modal="true"><div style={{display:"flex",justifyContent:"space-between",alignItems:"center"}}><div><h2>{editingId?t.edit:t.add}</h2><p>{t.subtitle}</p></div><button className="catalog-button icon-only-action" onClick={()=>setShow(false)} title={ar?"إغلاق":"Close"} aria-label={ar?"إغلاق":"Close"}><X size={17}/></button></div>
   <form onSubmit={submit}><div className="catalog-form">
    <label>{t.code}<input dir="ltr" value={draft.code} placeholder={editingId?undefined:t.autoCodeHint} readOnly aria-readonly="true"/><small>{t.autoCodeHint}</small></label>
    <label>{t.kind}<select value={draft.kind} onChange={e=>setDraft({...draft,kind:e.target.value as PartyKind})}><option value="customer">{t.customer}</option><option value="supplier">{t.supplier}</option><option value="both">{t.both}</option><option value="subcontractor">{t.subcontractor}</option></select></label>
    <label>{t.nameAr}<input autoFocus value={draft.nameAr} onChange={e=>setDraft({...draft,nameAr:e.target.value})}/></label>
    <label>{t.nameEn}<input dir="ltr" value={draft.nameEn} onChange={e=>setDraft({...draft,nameEn:e.target.value})}/></label>
    <label className="full">{t.address}<input value={draft.address} onChange={e=>setDraft({...draft,address:e.target.value})}/></label>
    <label>{t.phone}<input dir="ltr" value={draft.phone} onChange={e=>setDraft({...draft,phone:e.target.value})}/></label>
    <label>{ar?"أرقام إضافية":"Extra numbers"}<textarea dir="ltr" rows={2} value={draft.extraPhones} onChange={e=>setDraft({...draft,extraPhones:e.target.value})} placeholder={ar?"رقم في كل سطر":"One number per line"}/></label>
    <label>{t.email}<input dir="ltr" type="email" value={draft.email} onChange={e=>setDraft({...draft,email:e.target.value})}/></label>
    <label>{t.tax}<input dir="ltr" value={draft.tax} onChange={e=>setDraft({...draft,tax:e.target.value})}/></label>
    <label>{t.credit}<input type="number" min="0" step="0.01" value={draft.creditLimit} disabled={draft.kind==="supplier"||draft.kind==="subcontractor"} onChange={e=>setDraft({...draft,creditLimit:e.target.value})}/><small>{ar?`بعملة المنشأة الأساسية (${baseCurrency||"—"})، صفر = بلا حد ائتمان`:`In organization base currency (${baseCurrency||"—"}); 0 = unlimited`}</small></label><label>{t.paymentTerms}<input type="number" min="0" max="365" step="1" value={draft.paymentTerms} onChange={e=>setDraft({...draft,paymentTerms:e.target.value})}/><small>{t.paymentTermsHelp}</small></label>
   </div>{error&&<div className="field-error">{error}</div>}
   <div className="catalog-form-actions"><button type="button" className="catalog-button" onClick={()=>setShow(false)}>{t.cancel}</button><button type="submit" disabled={busy||!organizationId} className="catalog-button primary"><Plus size={15}/>{busy?"…":editingId?(ar?"حفظ التعديلات":"Save Changes"):t.create}</button></div></form>
  </div></div>}
 </section>;
}
