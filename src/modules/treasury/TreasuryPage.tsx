import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Plus, Search, ArrowDownLeft, ArrowUpRight, RefreshCw, Check, Ban, Landmark, X } from "lucide-react";
import type { Language } from "../../i18n";
import { supabase } from "../../lib/supabase";
import { getErpScope, getDatabaseError } from "../../lib/erp";

type CashBox={id:string;account_code:string;name_ar:string;name_en:string;currency_code:string;gl_account_id:string;is_active:boolean};
type BankAccount={id:string;bank_code:string;bank_name_ar:string;bank_name_en:string;account_name:string;account_number:string|null;iban:string|null;currency_code:string;gl_account_id:string;is_active:boolean};
type Party={id:string;party_code:string;name_ar:string;name_en:string|null;party_kind:string};
type Currency={code:string;name_ar:string;name_en:string;decimal_places:number};
type Account={id:string;account_code:string;name_ar:string;name_en:string;allow_posting:boolean;is_active:boolean};
type Invoice={id:string;document_number:string;document_date:string;document_type:string;party_id:string;currency_code:string;exchange_rate:number;total:number;reserved:number};
type Voucher={id:string;document_number:string;document_date:string;document_type:"receipt"|"payment";party_id:string;payment_method:string;cash_box_id:string|null;bank_account_id:string|null;currency_code:string;exchange_rate:number;amount:number;reference_number:string|null;notes:string|null;status:string;journal_id:string|null;posted_at:string|null};
type Allocation={cash_document_id:string;invoice_document_id:string;allocated_amount:number};
type Modal="voucher"|"cashBox"|"bank"|null;
const words={
 ar:{title:"الخزينة والبنوك",subtitle:"سندات قبض وصرف مرتبطة بفواتير العملاء والموردين، مع أرصدة فعلية وقيود محاسبية.",cash:"الخزائن",banks:"الحسابات البنكية",vouchers:"سندات القبض والصرف",reconciliation:"مطابقة البنك",addReceipt:"سند قبض",addPayment:"سند صرف",addCash:"إضافة خزينة",addBank:"إضافة حساب بنكي",code:"الكود",account:"الحساب",currency:"العملة",balance:"الرصيد الفعلي",number:"رقم السند",date:"التاريخ",type:"النوع",party:"الطرف",method:"طريقة الدفع",amount:"المبلغ",reference:"رقم مرجعي",status:"الحالة",receipt:"قبض",payment:"صرف",cashMethod:"نقدي",bankMethod:"تحويل بنكي",checkMethod:"شيك",walletMethod:"محفظة إلكترونية",draft:"مسودة",approved:"معتمد",posted:"مرحل",cancelled:"ملغي",cashTotal:"إجمالي أرصدة الخزائن",bankTotal:"إجمالي أرصدة البنوك",vouchersCount:"عدد السندات",actions:"الإجراءات",chooseParty:"اختر الطرف",chooseAccount:"اختر الحساب",chooseInvoice:"اختر الفاتورة",create:"حفظ كمسودة",approve:"اعتماد",post:"ترحيل",cancel:"إلغاء",refresh:"تحديث",required:"أكمل البيانات وتأكد من المبلغ والرصيد المستحق.",saved:"تم حفظ السند كمسودة.",approvedMsg:"تم اعتماد السند.",postedMsg:"تم ترحيل السند وإنشاء القيد المحاسبي وربطه به.",cancelledMsg:"تم إلغاء السند.",noInvoices:"لا توجد فواتير مستحقة لهذا الطرف.",noCash:"لا توجد خزائن مهيأة.",noBanks:"لا توجد حسابات بنكية مهيأة.",noAccounts:"ابدأ بتهيئة دليل الحسابات من شاشة الحسابات العامة، ثم أضف الخزائن والحسابات البنكية.",noCurrency:"لا توجد عملات فعالة.",noVouchers:"لا توجد سندات مسجلة.",empty:"لا توجد بيانات.",search:"ابحث برقم السند أو الطرف أو البيان...",cashName:"اسم الخزينة",bankName:"اسم البنك",accountName:"اسم الحساب البنكي",accountNumber:"رقم الحساب",iban:"IBAN",glAccount:"حساب الأستاذ العام",invoice:"الفاتورة",outstanding:"المتبقي على الفاتورة",allocation:"المبلغ المحصل/المسدد",exchangeRate:"سعر الصرف",notes:"ملاحظات",save:"حفظ",saving:"جارٍ الحفظ...",readOnly:"صلاحية قراءة فقط؛ لا يمكن إنشاء أو تعديل السندات.",setupRequired:"تهيئة دليل الحسابات أولاً قبل إضافة خزينة أو بنك.",journal:"القيد المحاسبي",paymentRef:"مرجع البنك/الشيك",reconEmpty:"سيتم استكمال مطابقة كشوف البنك وربط سطور الكشف بالسندات في المرحلة التالية.",confirmCancel:"هل تريد إلغاء هذا السند؟",amountBase:"القيمة بالعملة الأساسية",bankStatement:"كشف البنك"},
 en:{title:"Treasury & Banks",subtitle:"Receipts and payments allocated to customer and supplier invoices, with live balances and linked journals.",cash:"Cash Boxes",banks:"Bank Accounts",vouchers:"Receipts & Payments",reconciliation:"Bank Reconciliation",addReceipt:"Receipt Voucher",addPayment:"Payment Voucher",addCash:"Add Cash Box",addBank:"Add Bank Account",code:"Code",account:"Account",currency:"Currency",balance:"Live Balance",number:"Voucher No.",date:"Date",type:"Type",party:"Party",method:"Payment Method",amount:"Amount",reference:"Reference",status:"Status",receipt:"Receipt",payment:"Payment",cashMethod:"Cash",bankMethod:"Bank Transfer",checkMethod:"Cheque",walletMethod:"E-wallet",draft:"Draft",approved:"Approved",posted:"Posted",cancelled:"Cancelled",cashTotal:"Total Cash Balance",bankTotal:"Total Bank Balance",vouchersCount:"Vouchers",actions:"Actions",chooseParty:"Select party",chooseAccount:"Select account",chooseInvoice:"Select invoice",create:"Save Draft",approve:"Approve",post:"Post",cancel:"Cancel",refresh:"Refresh",required:"Complete the details and verify the amount and outstanding balance.",saved:"Voucher saved as draft.",approvedMsg:"Voucher approved.",postedMsg:"Voucher posted and its accounting journal linked.",cancelledMsg:"Voucher cancelled.",noInvoices:"No outstanding invoices for this party.",noCash:"No cash boxes configured.",noBanks:"No bank accounts configured.",noAccounts:"Set up the chart of accounts in General Ledger first, then add cash boxes and bank accounts.",noCurrency:"No active currencies found.",noVouchers:"No vouchers recorded.",empty:"No records found.",search:"Search voucher number, party or description...",cashName:"Cash Box Name",bankName:"Bank Name",accountName:"Bank Account Name",accountNumber:"Account Number",iban:"IBAN",glAccount:"General Ledger Account",invoice:"Invoice",outstanding:"Invoice Outstanding",allocation:"Allocated Amount",exchangeRate:"Exchange Rate",notes:"Notes",save:"Save",saving:"Saving...",readOnly:"Read-only access; you cannot create or change vouchers.",setupRequired:"Set up the chart of accounts before adding cash boxes or banks.",journal:"Journal Entry",paymentRef:"Bank/Cheque Reference",amountBase:"Base Currency Value",bankStatement:"Bank Statement",reconEmpty:"Bank statement matching and voucher matching will be completed in the next phase."}
};
export default function TreasuryPage({language,canWrite=true,canSetup=false}:{language:Language;canWrite?:boolean;canSetup?:boolean}){
 const ar=language==="ar",t=words[language],db=supabase as any;
 const [tab,setTab]=useState<"cash"|"banks"|"vouchers"|"reconciliation">("cash");
 const [cashBoxes,setCashBoxes]=useState<CashBox[]>([]),[banks,setBanks]=useState<BankAccount[]>([]),[vouchers,setVouchers]=useState<Voucher[]>([]);
 const [parties,setParties]=useState<Party[]>([]),[currencies,setCurrencies]=useState<Currency[]>([]),[accounts,setAccounts]=useState<Account[]>([]);
 const [invoices,setInvoices]=useState<Invoice[]>([]);
 const [balances,setBalances]=useState<{account_id:string;balance_base:number;balance_currency:number}[]>([]),[baseCurrency,setBaseCurrency]=useState("EGP");
 const [query,setQuery]=useState(""),[loading,setLoading]=useState(true),[saving,setSaving]=useState(false),[modal,setModal]=useState<Modal>(null);
 const [kind,setKind]=useState<"receipt"|"payment">("receipt"),[error,setError]=useState(""),[notice,setNotice]=useState("");
 const [draft,setDraft]=useState({party_id:"",invoice_id:"",payment_method:"cash",account_id:"",currency_code:"EGP",exchange_rate:"1",amount:"0",document_date:new Date().toISOString().slice(0,10),reference_number:"",notes:""});
 const [cashDraft,setCashDraft]=useState({account_code:"CASH-01",name_ar:"",name_en:"",currency_code:"EGP",gl_account_id:""});
 const [bankDraft,setBankDraft]=useState({bank_code:"BANK-01",bank_name_ar:"",bank_name_en:"",account_name:"",account_number:"",iban:"",currency_code:"EGP",gl_account_id:""});
 const [activeVoucher,setActiveVoucher]=useState("");

 async function load(){
  if(!db){setError("Supabase is not configured.");setLoading(false);return;}
  setLoading(true);setError("");
  try{
   const scope=await getErpScope();
   const [cash,banksResult,voucherResult,partyResult,currencyResult,accountResult,invoiceResult,allocationResult,balanceResult,organizationResult]=await Promise.all([
    db.from("cash_boxes").select("id,account_code,name_ar,name_en,currency_code,gl_account_id,is_active").eq("branch_id",scope.branchId).order("account_code"),
    db.from("bank_accounts").select("id,bank_code,bank_name_ar,bank_name_en,account_name,account_number,iban,currency_code,gl_account_id,is_active").eq("branch_id",scope.branchId).order("bank_code"),
    db.from("cash_documents").select("id,document_number,document_date,document_type,party_id,payment_method,cash_box_id,bank_account_id,currency_code,exchange_rate,amount,reference_number,notes,status,journal_id,posted_at").eq("branch_id",scope.branchId).order("document_date",{ascending:false}).limit(500),
    db.from("parties").select("id,party_code,name_ar,name_en,party_kind").eq("organization_id",scope.organizationId).eq("is_active",true).order("party_code"),
    db.from("currencies").select("code,name_ar,name_en,decimal_places").eq("is_active",true).order("code"),
    db.from("chart_of_accounts").select("id,account_code,name_ar,name_en,allow_posting,is_active").eq("organization_id",scope.organizationId).eq("is_active",true).eq("allow_posting",true).order("account_code"),
    db.from("documents").select("id,document_number,document_date,document_type,party_id,currency_code,exchange_rate").eq("branch_id",scope.branchId).eq("status","posted").in("document_type",["sales_invoice","purchase_invoice"]).order("document_date",{ascending:false}).limit(1000),
    db.from("cash_document_allocations").select("cash_document_id,invoice_document_id,allocated_amount"),
    db.rpc("get_treasury_balances",{p_branch_id:scope.branchId}),
    db.from("organizations").select("base_currency").eq("id",scope.organizationId).single()
   ]);
   for(const r of [cash,banksResult,voucherResult,partyResult,currencyResult,accountResult,invoiceResult,allocationResult,balanceResult,organizationResult])if(r.error)throw r.error;
   const invoiceIds=(invoiceResult.data||[]).map((x:any)=>x.id);
   const lineResult=invoiceIds.length?await db.from("document_lines").select("document_id,line_total").in("document_id",invoiceIds):{data:[],error:null};
   if(lineResult.error)throw lineResult.error;
   const totalByInvoice=new Map<string,number>();
   for(const line of lineResult.data||[])totalByInvoice.set(line.document_id,(totalByInvoice.get(line.document_id)||0)+Number(line.line_total));
   const voucherRows=(voucherResult.data||[]) as Voucher[];
   const voucherStatus=new Map(voucherRows.map(v=>[v.id,v.status]));
   const allocationRows=(allocationResult.data||[]) as Allocation[];
   const reservedByInvoice=new Map<string,number>();
   for(const a of allocationRows){if(["draft","approved","posted"].includes(voucherStatus.get(a.cash_document_id)||""))reservedByInvoice.set(a.invoice_document_id,(reservedByInvoice.get(a.invoice_document_id)||0)+Number(a.allocated_amount));}
   setCashBoxes((cash.data||[]) as CashBox[]);setBanks((banksResult.data||[]) as BankAccount[]);setVouchers(voucherRows);
   setParties((partyResult.data||[]) as Party[]);setCurrencies((currencyResult.data||[]) as Currency[]);setAccounts((accountResult.data||[]) as Account[]);
   setInvoices((invoiceResult.data||[]).map((x:any)=>({...x,total:totalByInvoice.get(x.id)||0,reserved:reservedByInvoice.get(x.id)||0})));
   setBalances(balanceResult.data||[]);setBaseCurrency(organizationResult.data?.base_currency||"EGP");
   const defaultCurrency=(currencyResult.data||[]).find((x:Currency)=>x.code==="EGP")?.code||(currencyResult.data||[])[0]?.code||"EGP";
   setDraft(v=>({...v,currency_code:v.currency_code||defaultCurrency,party_id:v.party_id||(partyResult.data?.[0]?.id||""),account_id:v.account_id||(cash.data?.[0]?.id||""),exchange_rate:v.exchange_rate||"1"}));
   setCashDraft(v=>({...v,currency_code:v.currency_code||defaultCurrency,gl_account_id:v.gl_account_id||(accountResult.data||[]).find((a:Account)=>a.account_code==="1100")?.id||""}));
   setBankDraft(v=>({...v,currency_code:v.currency_code||defaultCurrency,gl_account_id:v.gl_account_id||(accountResult.data||[]).find((a:Account)=>a.account_code==="1110")?.id||""}));
  }catch(e){setError(getDatabaseError(e,language));}finally{setLoading(false);}
 }
 useEffect(()=>{void load();},[language]);
 const partyName=(id:string)=>{const p=parties.find(x=>x.id===id);return p?(ar?p.name_ar:(p.name_en||p.name_ar)):"—";};
 const balanceFor=(accountId:string)=>balances.find(x=>x.account_id===accountId)?.balance_currency||0;
 const baseBalanceFor=(accountId:string)=>Number(balances.find(x=>x.account_id===accountId)?.balance_base||0);
 const cashTotal=cashBoxes.reduce((n,x)=>n+baseBalanceFor(x.gl_account_id),0),bankTotal=banks.reduce((n,x)=>n+baseBalanceFor(x.gl_account_id),0);
 const filtered=useMemo(()=>vouchers.filter(v=>[v.document_number,v.reference_number||"",v.notes||"",v.currency_code,partyName(v.party_id)].some(x=>x.toLowerCase().includes(query.trim().toLowerCase()))),[vouchers,query,parties,language]);
 const eligibleParties=parties.filter(p=>kind==="receipt"?p.party_kind==="customer"||p.party_kind==="both":p.party_kind==="supplier"||p.party_kind==="both");
 const eligibleInvoices=invoices.filter(i=>i.party_id===draft.party_id&&i.document_type===(kind==="receipt"?"sales_invoice":"purchase_invoice")&&i.total-i.reserved>0.005);
 const selectedInvoice=invoices.find(i=>i.id===draft.invoice_id);
 const eligibleAccounts=draft.payment_method==="cash"?cashBoxes:banks;
 const selectedAccount=eligibleAccounts.find(a=>a.id===draft.account_id);
 const availableGlAccounts=accounts.filter(a=>a.account_code.startsWith("11")||a.account_code.startsWith("10"));
 const fmt=(n:number,currency:string)=>n.toLocaleString(ar?"ar-EG":"en-US",{minimumFractionDigits:2,maximumFractionDigits:2})+" "+currency;
 function openVoucher(v:"receipt"|"payment"){
  setKind(v);const p=parties.find(x=>v==="receipt"?(x.party_kind==="customer"||x.party_kind==="both"):(x.party_kind==="supplier"||x.party_kind==="both"));
  const inv=invoices.find(x=>x.party_id===p?.id&&x.document_type===(v==="receipt"?"sales_invoice":"purchase_invoice")&&x.total-x.reserved>0.005);
  const method="cash",account=cashBoxes.find(x=>x.currency_code===inv?.currency_code)||cashBoxes[0];
  setDraft({party_id:p?.id||"",invoice_id:inv?.id||"",payment_method:method,account_id:account?.id||"",currency_code:inv?.currency_code||account?.currency_code||currencies[0]?.code||"EGP",exchange_rate:String(inv?.exchange_rate||1),amount:String(inv?Math.max(0,inv.total-inv.reserved):0),document_date:new Date().toISOString().slice(0,10),reference_number:"",notes:""});
  setError("");setNotice("");setModal("voucher");
 }
 function changeParty(id:string){
  const inv=invoices.find(x=>x.party_id===id&&x.document_type===(kind==="receipt"?"sales_invoice":"purchase_invoice")&&x.total-x.reserved>0.005);
  setDraft(v=>({...v,party_id:id,invoice_id:inv?.id||"",currency_code:inv?.currency_code||v.currency_code,exchange_rate:String(inv?.exchange_rate||v.exchange_rate),amount:inv?String(Math.max(0,inv.total-inv.reserved)):"0",account_id:(v.payment_method==="cash"?cashBoxes:banks).find(a=>a.currency_code===inv?.currency_code)?.id||""}));
 }
 function changeInvoice(id:string){
  const inv=invoices.find(x=>x.id===id);if(!inv)return;
  const accountList=draft.payment_method==="cash"?cashBoxes:banks;
  setDraft(v=>({...v,invoice_id:id,currency_code:inv.currency_code,exchange_rate:String(inv.exchange_rate),amount:String(Math.max(0,inv.total-inv.reserved)),account_id:accountList.find(a=>a.currency_code===inv.currency_code)?.id||""}));
 }
 function changeMethod(method:string){
  const list=method==="cash"?cashBoxes:banks;
  setDraft(v=>({...v,payment_method:method,account_id:list.find(a=>a.currency_code===v.currency_code)?.id||""}));
 }
 async function submitVoucher(e:FormEvent<HTMLFormElement>){
  e.preventDefault();if(!db||!selectedInvoice||!selectedAccount)return;
  const amount=Number(draft.amount),rate=Number(draft.exchange_rate),outstanding=selectedInvoice.total-selectedInvoice.reserved;
  if(!draft.party_id||!draft.invoice_id||!draft.account_id||!draft.document_date||!Number.isFinite(amount)||amount<=0||amount>outstanding+0.005||!Number.isFinite(rate)||rate<=0){setError(t.required);return;}
  setSaving(true);setError("");setNotice("");
  try{
   const scope=await getErpScope(),prefix=kind==="receipt"?"CR":"CP";
   const number=prefix+"-"+draft.document_date.replaceAll("-","")+"-"+crypto.randomUUID().slice(0,6).toUpperCase();
   const {error}=await db.rpc("create_cash_document_draft",{p_organization_id:scope.organizationId,p_branch_id:scope.branchId,p_document_type:kind,p_document_number:number,p_document_date:draft.document_date,p_party_id:draft.party_id,p_payment_method:draft.payment_method,p_cash_box_id:draft.payment_method==="cash"?draft.account_id:null,p_bank_account_id:draft.payment_method==="cash"?null:draft.account_id,p_currency_code:draft.currency_code,p_exchange_rate:rate,p_amount:amount,p_reference_number:draft.reference_number||null,p_notes:draft.notes||null,p_allocations:[{invoice_document_id:draft.invoice_id,allocated_amount:amount}]});
   if(error)throw error;setModal(null);setNotice(t.saved);await load();
  }catch(e){setError(getDatabaseError(e,language));}finally{setSaving(false);}
 }
 async function action(id:string,actionName:"approve"|"post"|"cancel"){
  if(!db)return;setSaving(true);setError("");setNotice("");setActiveVoucher(id);
  try{const {error}=await db.rpc(actionName==="approve"?"approve_cash_document":actionName==="post"?"post_cash_document":"cancel_cash_document",{p_cash_document_id:id});if(error)throw error;setNotice(actionName==="approve"?t.approvedMsg:actionName==="post"?t.postedMsg:t.cancelledMsg);await load();}
  catch(e){setError(getDatabaseError(e,language));}finally{setSaving(false);setActiveVoucher("");}
 }
 async function saveCashBox(e:FormEvent<HTMLFormElement>){
  e.preventDefault();if(!db)return;if(!canSetup||!cashDraft.name_ar.trim()||!cashDraft.name_en.trim()||!cashDraft.gl_account_id){setError(t.required);return;}
  setSaving(true);setError("");
  try{const scope=await getErpScope();const {error}=await db.from("cash_boxes").insert({branch_id:scope.branchId,account_code:cashDraft.account_code.trim().toUpperCase(),name_ar:cashDraft.name_ar.trim(),name_en:cashDraft.name_en.trim(),currency_code:cashDraft.currency_code,gl_account_id:cashDraft.gl_account_id,is_active:true});if(error)throw error;setModal(null);setNotice(t.saved);await load();}
  catch(e){setError(getDatabaseError(e,language));}finally{setSaving(false);}
 }
 async function saveBank(e:FormEvent<HTMLFormElement>){
  e.preventDefault();if(!db)return;if(!canSetup||!bankDraft.bank_code.trim()||!bankDraft.bank_name_ar.trim()||!bankDraft.bank_name_en.trim()||!bankDraft.account_name.trim()||!bankDraft.gl_account_id){setError(t.required);return;}
  setSaving(true);setError("");
  try{const scope=await getErpScope();const {error}=await db.from("bank_accounts").insert({branch_id:scope.branchId,bank_code:bankDraft.bank_code.trim().toUpperCase(),bank_name_ar:bankDraft.bank_name_ar.trim(),bank_name_en:bankDraft.bank_name_en.trim(),account_name:bankDraft.account_name.trim(),account_number:bankDraft.account_number||null,iban:bankDraft.iban||null,currency_code:bankDraft.currency_code,gl_account_id:bankDraft.gl_account_id,is_active:true});if(error)throw error;setModal(null);setNotice(t.saved);await load();}
  catch(e){setError(getDatabaseError(e,language));}finally{setSaving(false);}
 }
 const statusLabel=(s:string)=>s==="posted"?t.posted:s==="approved"?t.approved:s==="cancelled"?t.cancelled:t.draft;
 return <section>
  <div className="module-toolbar"><div><h2>{t.title}</h2><p>{t.subtitle}</p></div><div className="catalog-actions"><div className="user-search"><Search size={16}/><input className="catalog-search" value={query} onChange={e=>setQuery(e.target.value)} placeholder={t.search}/></div><button className="catalog-button" onClick={()=>void load()}><RefreshCw size={15}/>{t.refresh}</button>{canWrite&&<><button className="catalog-button primary" onClick={()=>openVoucher("receipt")}><Plus size={15}/>{t.addReceipt}</button><button className="catalog-button" onClick={()=>openVoucher("payment")}><Plus size={15}/>{t.addPayment}</button></>}</div></div>
  {notice&&<div className="auth-message success">{notice}</div>}{error&&<div className="auth-message error" role="alert">{error}</div>}
  <div className="catalog-summary"><article><span>{t.cashTotal}</span><strong>{fmt(cashTotal,baseCurrency)}</strong></article><article><span>{t.bankTotal}</span><strong>{fmt(bankTotal,baseCurrency)}</strong></article><article><span>{t.vouchersCount}</span><strong>{vouchers.length}</strong></article></div>
  <div className="inventory-tabs">{(["cash","banks","vouchers","reconciliation"] as const).map(v=><button key={v} className={tab===v?"selected":""} onClick={()=>setTab(v)}>{t[v]}</button>)}</div>
  <div className="panel catalog-table-panel">
   {tab==="cash"&&<div className="table-wrap"><div className="treasury-tab-actions">{canSetup&&<button className="catalog-button primary" onClick={()=>{setError("");setModal("cashBox");}} disabled={!availableGlAccounts.length||!currencies.length}><Plus size={14}/>{t.addCash}</button>}</div><table><thead><tr><th>{t.code}</th><th>{t.account}</th><th>{t.currency}</th><th>{t.balance}</th><th>{t.glAccount}</th></tr></thead><tbody>{cashBoxes.map(x=><tr key={x.id}><td className="document-number">{x.account_code}</td><td>{ar?x.name_ar:x.name_en}</td><td>{x.currency_code}</td><td>{fmt(balanceFor(x.gl_account_id),x.currency_code)}</td><td>{accounts.find(a=>a.id===x.gl_account_id)?.account_code||"—"}</td></tr>)}</tbody></table>{loading&&<div className="empty-state">{ar?"جارٍ التحميل...":"Loading..."}</div>}{!loading&&!cashBoxes.length&&<div className="empty-state">{accounts.length?t.noCash:t.noAccounts}</div>}</div>}
   {tab==="banks"&&<div className="table-wrap"><div className="treasury-tab-actions">{canSetup&&<button className="catalog-button primary" onClick={()=>{setError("");setModal("bank");}} disabled={!availableGlAccounts.length||!currencies.length}><Plus size={14}/>{t.addBank}</button>}</div><table><thead><tr><th>{t.code}</th><th>{t.bankName}</th><th>{t.accountName}</th><th>{t.currency}</th><th>{t.balance}</th><th>{t.glAccount}</th></tr></thead><tbody>{banks.map(x=><tr key={x.id}><td className="document-number">{x.bank_code}</td><td>{ar?x.bank_name_ar:x.bank_name_en}</td><td>{x.account_name}</td><td>{x.currency_code}</td><td>{fmt(balanceFor(x.gl_account_id),x.currency_code)}</td><td>{accounts.find(a=>a.id===x.gl_account_id)?.account_code||"—"}</td></tr>)}</tbody></table>{loading&&<div className="empty-state">{ar?"جارٍ التحميل...":"Loading..."}</div>}{!loading&&!banks.length&&<div className="empty-state">{accounts.length?t.noBanks:t.noAccounts}</div>}</div>}
   {tab==="vouchers"&&<div className="table-wrap"><table><thead><tr><th>{t.number}</th><th>{t.date}</th><th>{t.type}</th><th>{t.party}</th><th>{t.method}</th><th>{t.amount}</th><th>{t.status}</th><th>{t.journal}</th><th>{t.actions}</th></tr></thead><tbody>{filtered.map(v=><tr key={v.id}><td className="document-number">{v.document_number}</td><td>{v.document_date}</td><td><span className={`movement-type ${v.document_type==="receipt"?"in":"out"}`}>{v.document_type==="receipt"?<ArrowDownLeft size={13}/>:<ArrowUpRight size={13}/>} {v.document_type==="receipt"?t.receipt:t.payment}</span></td><td>{partyName(v.party_id)}</td><td>{v.payment_method==="cash"?t.cashMethod:v.payment_method==="check"?t.checkMethod:v.payment_method==="wallet"?t.walletMethod:t.bankMethod}</td><td>{fmt(Number(v.amount),v.currency_code)}</td><td><span className={`status ${v.status==="posted"?"status-completed":v.status==="cancelled"?"status-open":"status-inProgress"}`}>{statusLabel(v.status)}</span></td><td>{v.journal_id?<span className="document-number">{v.journal_id.slice(0,8)}</span>:"—"}</td><td><div className="catalog-actions">{canWrite&&v.status==="draft"&&<button className="catalog-button" disabled={saving} onClick={()=>void action(v.id,"approve")}>{activeVoucher===v.id?"…":<><Check size={13}/>{t.approve}</>}</button>}{canWrite&&v.status==="approved"&&<button className="catalog-button primary" disabled={saving} onClick={()=>void action(v.id,"post")}>{activeVoucher===v.id?"…":t.post}</button>}{canWrite&&(v.status==="draft"||v.status==="approved")&&<button className="catalog-button" disabled={saving} onClick={()=>void action(v.id,"cancel")}><Ban size={13}/>{t.cancel}</button>}</div></td></tr>)}</tbody></table>{loading&&<div className="empty-state">{ar?"جارٍ التحميل...":"Loading..."}</div>}{!loading&&!filtered.length&&<div className="empty-state">{t.noVouchers}</div>}</div>}
   {tab==="reconciliation"&&<div className="empty-state"><Landmark size={24}/><p>{t.reconEmpty}</p></div>}
  </div>
  {!canWrite&&<div className="notice"><span className="notice-dot"/>{t.readOnly}</div>}
  {modal&&<div className="modal-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget&&!saving)setModal(null);}}><div className="catalog-modal wide treasury-modal" role="dialog" aria-modal="true">
   <div className="treasury-modal-head"><div><h2>{modal==="voucher"?(kind==="receipt"?t.addReceipt:t.addPayment):modal==="cashBox"?t.addCash:t.addBank}</h2><p>{modal==="voucher"?(kind==="receipt"?t.receipt:t.payment):t.setupRequired}</p></div><button className="catalog-button" onClick={()=>setModal(null)} disabled={saving}><X size={17}/></button></div>
   {modal==="voucher"?<form onSubmit={submitVoucher}><div className="catalog-form">
    <label>{t.party}<select value={draft.party_id} onChange={e=>changeParty(e.target.value)} required><option value="">{t.chooseParty}</option>{eligibleParties.map(p=><option key={p.id} value={p.id}>{p.party_code} · {ar?p.name_ar:(p.name_en||p.name_ar)}</option>)}</select></label>
    <label>{t.invoice}<select value={draft.invoice_id} onChange={e=>changeInvoice(e.target.value)} required><option value="">{t.chooseInvoice}</option>{eligibleInvoices.map(i=><option key={i.id} value={i.id}>{i.document_number} · {fmt(i.total-i.reserved,i.currency_code)}</option>)}</select></label>
    <label>{t.method}<select value={draft.payment_method} onChange={e=>changeMethod(e.target.value)}><option value="cash">{t.cashMethod}</option><option value="bank">{t.bankMethod}</option><option value="check">{t.checkMethod}</option><option value="wallet">{t.walletMethod}</option></select></label>
    <label>{t.chooseAccount}<select value={draft.account_id} onChange={e=>setDraft(v=>({...v,account_id:e.target.value}))} required><option value="">{t.chooseAccount}</option>{eligibleAccounts.filter(a=>a.currency_code===draft.currency_code).map(a=><option key={a.id} value={a.id}>{("account_code" in a?a.account_code:a.bank_code)+" · "+("name_ar" in a?(ar?a.name_ar:a.name_en):(ar?a.bank_name_ar:a.bank_name_en))}</option>)}</select></label>
    <label>{t.amount}<input type="number" min="0.01" max={selectedInvoice?selectedInvoice.total-selectedInvoice.reserved:undefined} step="0.01" value={draft.amount} onChange={e=>setDraft(v=>({...v,amount:e.target.value}))} required/></label>
    <label>{t.currency}<input value={draft.currency_code} readOnly/></label>
    <label>{t.exchangeRate}<input type="number" min="0.000001" step="0.000001" value={draft.exchange_rate} readOnly required/></label>
    <label>{t.date}<input type="date" value={draft.document_date} onChange={e=>setDraft(v=>({...v,document_date:e.target.value}))} required/></label>
    <label>{t.paymentRef}<input value={draft.reference_number} onChange={e=>setDraft(v=>({...v,reference_number:e.target.value}))}/></label>
    <label className="full">{t.notes}<input value={draft.notes} onChange={e=>setDraft(v=>({...v,notes:e.target.value}))}/></label>
   </div>{selectedInvoice&&<div className="treasury-invoice-balance"><span>{t.outstanding}</span><strong>{fmt(selectedInvoice.total-selectedInvoice.reserved,selectedInvoice.currency_code)}</strong></div>}{!eligibleInvoices.length&&<div className="auth-message error">{t.noInvoices}</div>}
    {error&&<div className="auth-message error">{error}</div>}<div className="catalog-form-actions"><button type="button" className="catalog-button" onClick={()=>setModal(null)} disabled={saving}>{t.cancel}</button><button type="submit" className="catalog-button primary" disabled={saving||!selectedInvoice||!selectedAccount}>{saving?t.saving:t.create}</button></div>
   </form>:modal==="cashBox"?<form onSubmit={saveCashBox}><div className="catalog-form"><label>{t.code}<input value={cashDraft.account_code} onChange={e=>setCashDraft(v=>({...v,account_code:e.target.value}))} required/></label><label>{t.currency}<select value={cashDraft.currency_code} onChange={e=>setCashDraft(v=>({...v,currency_code:e.target.value}))}>{currencies.map(x=><option key={x.code} value={x.code}>{x.code} · {ar?x.name_ar:x.name_en}</option>)}</select></label><label>{t.cashName} (AR)<input value={cashDraft.name_ar} onChange={e=>setCashDraft(v=>({...v,name_ar:e.target.value}))} required/></label><label>{t.cashName} (EN)<input value={cashDraft.name_en} onChange={e=>setCashDraft(v=>({...v,name_en:e.target.value}))} required/></label><label className="full">{t.glAccount}<select value={cashDraft.gl_account_id} onChange={e=>setCashDraft(v=>({...v,gl_account_id:e.target.value}))} required><option value="">{t.chooseAccount}</option>{availableGlAccounts.map(a=><option key={a.id} value={a.id}>{a.account_code} · {ar?a.name_ar:a.name_en}</option>)}</select></label></div>{error&&<div className="auth-message error">{error}</div>}<div className="catalog-form-actions"><button type="button" className="catalog-button" onClick={()=>setModal(null)}>{t.cancel}</button><button className="catalog-button primary" disabled={saving}>{t.save}</button></div></form>:<form onSubmit={saveBank}><div className="catalog-form"><label>{t.code}<input value={bankDraft.bank_code} onChange={e=>setBankDraft(v=>({...v,bank_code:e.target.value}))} required/></label><label>{t.currency}<select value={bankDraft.currency_code} onChange={e=>setBankDraft(v=>({...v,currency_code:e.target.value}))}>{currencies.map(x=><option key={x.code} value={x.code}>{x.code} · {ar?x.name_ar:x.name_en}</option>)}</select></label><label>{t.bankName} (AR)<input value={bankDraft.bank_name_ar} onChange={e=>setBankDraft(v=>({...v,bank_name_ar:e.target.value}))} required/></label><label>{t.bankName} (EN)<input value={bankDraft.bank_name_en} onChange={e=>setBankDraft(v=>({...v,bank_name_en:e.target.value}))} required/></label><label>{t.accountName}<input value={bankDraft.account_name} onChange={e=>setBankDraft(v=>({...v,account_name:e.target.value}))} required/></label><label>{t.accountNumber}<input value={bankDraft.account_number} onChange={e=>setBankDraft(v=>({...v,account_number:e.target.value}))}/></label><label>{t.iban}<input value={bankDraft.iban} onChange={e=>setBankDraft(v=>({...v,iban:e.target.value}))}/></label><label className="full">{t.glAccount}<select value={bankDraft.gl_account_id} onChange={e=>setBankDraft(v=>({...v,gl_account_id:e.target.value}))} required><option value="">{t.chooseAccount}</option>{availableGlAccounts.map(a=><option key={a.id} value={a.id}>{a.account_code} · {ar?a.name_ar:a.name_en}</option>)}</select></label></div>{error&&<div className="auth-message error">{error}</div>}<div className="catalog-form-actions"><button type="button" className="catalog-button" onClick={()=>setModal(null)}>{t.cancel}</button><button className="catalog-button primary" disabled={saving}>{t.save}</button></div></form>}
  </div></div>}
 </section>;
}
