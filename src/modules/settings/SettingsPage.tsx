import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Plus, Settings, Building2, Coins, FileText, X, KeyRound, ShieldCheck, RefreshCw } from "lucide-react";
import type { Language } from "../../i18n";
import { supabase } from "../../lib/supabase";
import { getErpScope, getDatabaseError } from "../../lib/erp";

type Currency={code:string;name_ar:string;name_en:string;decimal_places:number;is_active:boolean};
type Branch={id:string;code:string;name_ar:string;name_en:string;is_active:boolean};
type Rate={id:string;currency_code:string;rate_date:string;rate_to_base:number};
type Company={name_ar:string;name_en:string;tax_number:string;address:string;base_currency:string};
const words={
 ar:{title:"الإعدادات العامة",security:"الأمان والحساب",changePassword:"تعيين كلمة المرور",passwordHelp:"قم بتعيين أو تحديث كلمة مرور حسابك من هنا.",subtitle:"بيانات الشركة والفروع والعملات وأسعار الصرف وترقيم المستندات",company:"بيانات الشركة",branches:"الفروع",currencies:"العملات وأسعار الصرف",numbering:"ترقيم المستندات",companyNameAr:"اسم الشركة بالعربية",companyNameEn:"اسم الشركة بالإنجليزية",tax:"الرقم الضريبي",base:"العملة الأساسية",address:"العنوان",save:"حفظ التعديلات",code:"الكود",name:"الاسم",status:"الحالة",active:"نشط",addBranch:"إضافة فرع",addCurrency:"إضافة عملة",decimals:"الخانات العشرية",rate:"سعر العملة مقابل العملة الأساسية",effective:"تاريخ السريان",document:"نوع المستند",prefix:"بادئة الترقيم",next:"الرقم التالي",cancel:"إلغاء",create:"حفظ",required:"أكمل البيانات المطلوبة.",saved:"تم حفظ الإعدادات في قاعدة البيانات.",created:"تمت الإضافة بنجاح.",loading:"جارٍ تحميل الإعدادات...",refresh:"تحديث",currency:"العملة",rateDate:"تاريخ السعر",saveRate:"حفظ سعر الصرف",latestRate:"آخر سعر مسجل",numberingInfo:"إعدادات تسلسل أرقام المستندات لم تُفعّل بعد. أرقام المستندات الحالية تُنشأ بمعرّفات فريدة ولا توجد هنا أرقام افتراضية مضللة.",noRates:"لا توجد أسعار صرف مسجلة بعد.",noBranches:"لا توجد فروع متاحة.",noCurrencies:"لا توجد عملات متاحة.",demo:"يتم حفظ بيانات الشركة والفروع والعملات وأسعار الصرف مباشرة في قاعدة بيانات MS Factory وفق صلاحيات الإدارة.",baseCurrencyWarning:"تغيير العملة الأساسية بعد وجود حركات أو قيود تشغيلية مرفوض لحماية القيم التاريخية."},
 en:{title:"General Settings",security:"Account Security",changePassword:"Set Password",passwordHelp:"Set or update your account password here.",subtitle:"Company profile, branches, currencies, exchange rates and document numbering",company:"Company Profile",branches:"Branches",currencies:"Currencies & Exchange Rates",numbering:"Document Numbering",companyNameAr:"Company Name (Arabic)",companyNameEn:"Company Name (English)",tax:"Tax Number",base:"Base Currency",address:"Address",save:"Save Changes",code:"Code",name:"Name",status:"Status",active:"Active",addBranch:"Add Branch",addCurrency:"Add Currency",decimals:"Decimal Places",rate:"Currency rate against base currency",effective:"Effective Date",document:"Document Type",prefix:"Number Prefix",next:"Next Number",cancel:"Cancel",create:"Save",required:"Complete the required fields.",saved:"Settings saved to the database.",created:"Saved successfully.",loading:"Loading settings...",refresh:"Refresh",currency:"Currency",rateDate:"Rate Date",saveRate:"Save Exchange Rate",latestRate:"Latest Rate",numberingInfo:"Editable document sequences are not enabled yet. Current document identifiers are generated uniquely; no fictitious sequence values are shown here.",noRates:"No exchange rates have been recorded yet.",noBranches:"No branches are available.",noCurrencies:"No currencies are available.",demo:"Company, branch, currency and exchange-rate settings are persisted in the MS Factory database and protected by administrator permissions.",baseCurrencyWarning:"Changing the base currency after operational movements or journals exist is blocked to protect historical values."}
};
export default function SettingsPage({language,onChangePassword}:{language:Language;onChangePassword?:()=>void}){
 const ar=language==="ar",t=words[language],db=supabase as any;
 const [tab,setTab]=useState<"company"|"branches"|"currencies"|"numbering"|"security">("company");
 const [organizationId,setOrganizationId]=useState("");
 const [company,setCompany]=useState<Company>({name_ar:"",name_en:"",tax_number:"",address:"",base_currency:"EGP"});
 const [branches,setBranches]=useState<Branch[]>([]),[currencies,setCurrencies]=useState<Currency[]>([]),[rates,setRates]=useState<Rate[]>([]);
 const [loading,setLoading]=useState(true),[saving,setSaving]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState("");
 const [modal,setModal]=useState<"branch"|"currency"|null>(null);
 const [branchDraft,setBranchDraft]=useState({code:"",name_ar:"",name_en:""});
 const [currencyDraft,setCurrencyDraft]=useState({code:"",name_ar:"",name_en:"",decimal_places:"2"});
 const [rateDraft,setRateDraft]=useState({currency_code:"",rate_date:new Date().toISOString().slice(0,10),rate_to_base:"1"});
 async function load(){
  if(!db){setError(ar?"اتصال قاعدة البيانات غير متاح.":"Database connection is unavailable.");setLoading(false);return;}
  setLoading(true);setError("");
  try{
   const scope=await getErpScope();setOrganizationId(scope.organizationId);
   const [org,b,c,r]=await Promise.all([
    db.from("organizations").select("id,name_ar,name_en,tax_number,address,base_currency").eq("id",scope.organizationId).single(),
    db.from("branches").select("id,code,name_ar,name_en,is_active").eq("organization_id",scope.organizationId).order("code"),
    db.from("currencies").select("code,name_ar,name_en,decimal_places,is_active").order("code"),
    db.from("exchange_rates").select("id,currency_code,rate_date,rate_to_base").order("rate_date",{ascending:false}).limit(500)
   ]);
   for(const x of [org,b,c,r])if(x.error)throw x.error;
   setCompany({name_ar:org.data.name_ar||"",name_en:org.data.name_en||"",tax_number:org.data.tax_number||"",address:org.data.address||"",base_currency:org.data.base_currency||"EGP"});
   setBranches((b.data||[]) as Branch[]);setCurrencies((c.data||[]) as Currency[]);setRates((r.data||[]) as Rate[]);
   setRateDraft(v=>({...v,currency_code:v.currency_code||(c.data||[]).find((x:Currency)=>x.code!==org.data.base_currency)?.code||(c.data||[])[0]?.code||""}));
  }catch(e){setError(getDatabaseError(e,language));}finally{setLoading(false);}
 }
 useEffect(()=>{void load();},[language]);
 const latestRates=useMemo(()=>{const m=new Map<string,Rate>();for(const r of rates)if(!m.has(r.currency_code))m.set(r.currency_code,r);return m;},[rates]);
 async function saveCompany(e:FormEvent<HTMLFormElement>){
  e.preventDefault();if(!db||!organizationId)return;
  if(!company.name_ar.trim()||!company.name_en.trim()){setError(t.required);return;}
  setSaving(true);setError("");setNotice("");
  try{
   const {error}=await db.from("organizations").update({name_ar:company.name_ar.trim(),name_en:company.name_en.trim(),tax_number:company.tax_number.trim()||null,address:company.address.trim()||null,base_currency:company.base_currency}).eq("id",organizationId);
   if(error)throw error;setNotice(t.saved);await load();
  }catch(e){setError(getDatabaseError(e,language));}finally{setSaving(false);}
 }
 async function submitModal(e:FormEvent<HTMLFormElement>){
  e.preventDefault();if(!db||!organizationId)return;setSaving(true);setError("");setNotice("");
  try{
   if(modal==="branch"){
    if(!branchDraft.code.trim()||!branchDraft.name_ar.trim()||!branchDraft.name_en.trim())throw new Error(t.required);
    const {error}=await db.rpc("create_branch",{p_organization_id:organizationId,p_code:branchDraft.code.trim().toUpperCase(),p_name_ar:branchDraft.name_ar.trim(),p_name_en:branchDraft.name_en.trim()});
    if(error)throw error;setBranchDraft({code:"",name_ar:"",name_en:""});
   }else if(modal==="currency"){
    const code=currencyDraft.code.trim().toUpperCase();
    if(!/^[A-Z]{3}$/.test(code)||!currencyDraft.name_ar.trim()||!currencyDraft.name_en.trim())throw new Error(t.required);
    const {error}=await db.from("currencies").insert({code,name_ar:currencyDraft.name_ar.trim(),name_en:currencyDraft.name_en.trim(),decimal_places:Math.max(0,Math.min(4,Number(currencyDraft.decimal_places)||0)),is_active:true});
    if(error)throw error;setCurrencyDraft({code:"",name_ar:"",name_en:"",decimal_places:"2"});
   }
   setModal(null);setNotice(t.created);await load();
  }catch(e){setError(getDatabaseError(e,language));}finally{setSaving(false);}
 }
 async function saveRate(e:FormEvent<HTMLFormElement>){
  e.preventDefault();if(!db)return;const rate=Number(rateDraft.rate_to_base);
  if(!rateDraft.currency_code||!rateDraft.rate_date||!Number.isFinite(rate)||rate<=0){setError(t.required);return;}
  setSaving(true);setError("");setNotice("");
  try{
   const {error}=await db.from("exchange_rates").upsert({currency_code:rateDraft.currency_code,rate_date:rateDraft.rate_date,rate_to_base:rate},{onConflict:"currency_code,rate_date"});
   if(error)throw error;setNotice(t.created);await load();
  }catch(e){setError(getDatabaseError(e,language));}finally{setSaving(false);}
 }
 const tabs=[{id:"company",label:t.company,icon:Building2},{id:"branches",label:t.branches,icon:Building2},{id:"currencies",label:t.currencies,icon:Coins},{id:"numbering",label:t.numbering,icon:FileText},{id:"security",label:t.security,icon:ShieldCheck}] as const;
 return <section>
  <div className="module-toolbar"><div><h2>{t.title}</h2><p>{t.subtitle}</p></div><button className="catalog-button" onClick={()=>void load()} disabled={loading}><RefreshCw size={15}/>{t.refresh}</button></div>
  <div className="settings-layout"><nav className="settings-nav">{tabs.map(({id,label,icon:Icon})=><button key={id} className={tab===id?"selected":""} onClick={()=>setTab(id)}><Icon size={16}/>{label}</button>)}</nav>
   <div className="panel settings-panel">
    {loading&&<div className="empty-state">{t.loading}</div>}
    {!loading&&tab==="security"&&<div><div className="panel-heading"><div><h2>{t.security}</h2><p>{t.passwordHelp}</p></div><ShieldCheck size={19}/></div><div className="catalog-form"><div className="full" style={{display:"flex",alignItems:"center",gap:12,padding:16,border:"1px solid var(--border, #e5e7eb)",borderRadius:12}}><KeyRound size={22}/><div style={{flex:1}}><strong>{t.changePassword}</strong><p style={{margin:"5px 0 0",fontSize:12,color:"var(--muted, #64748b)"}}>{t.passwordHelp}</p></div><button type="button" className="catalog-button primary" onClick={onChangePassword}>{t.changePassword}</button></div></div></div>}
    {!loading&&tab==="company"&&<form onSubmit={saveCompany}><div className="panel-heading"><div><h2>{t.company}</h2><p>{ar?"بيانات الكيان القانوني الأساسي":"Primary legal entity details"}</p></div><Settings size={19}/></div><div className="catalog-form"><label>{t.companyNameAr}<input value={company.name_ar} onChange={e=>setCompany({...company,name_ar:e.target.value})} required/></label><label>{t.companyNameEn}<input dir="ltr" value={company.name_en} onChange={e=>setCompany({...company,name_en:e.target.value})} required/></label><label>{t.tax}<input dir="ltr" value={company.tax_number} onChange={e=>setCompany({...company,tax_number:e.target.value})}/></label><label>{t.base}<select value={company.base_currency} onChange={e=>setCompany({...company,base_currency:e.target.value})}>{currencies.filter(c=>c.is_active).map(c=><option key={c.code} value={c.code}>{c.code} · {ar?c.name_ar:c.name_en}</option>)}</select></label><label className="full">{t.address}<input value={company.address} onChange={e=>setCompany({...company,address:e.target.value})}/></label></div><div className="notice"><span className="notice-dot"/>{t.baseCurrencyWarning}</div>{error&&<div className="auth-message error">{error}</div>}<div className="catalog-form-actions"><button className="catalog-button primary" type="submit" disabled={saving}>{saving?"…":t.save}</button></div></form>}
    {!loading&&tab==="branches"&&<><div className="module-toolbar"><div><h2>{t.branches}</h2></div><button className="catalog-button primary" onClick={()=>{setModal("branch");setError("");}}><Plus size={15}/>{t.addBranch}</button></div><div className="table-wrap"><table><thead><tr><th>{t.code}</th><th>{t.name}</th><th>{t.status}</th></tr></thead><tbody>{branches.map(b=><tr key={b.id}><td className="document-number">{b.code}</td><td>{ar?b.name_ar:b.name_en}</td><td><span className={b.is_active?"stock-pill":"stock-pill low"}>{b.is_active?t.active:(ar?"موقوف":"Inactive")}</span></td></tr>)}</tbody></table>{!branches.length&&<div className="empty-state">{t.noBranches}</div>}</div></>}
    {!loading&&tab==="currencies"&&<><div className="module-toolbar"><div><h2>{t.currencies}</h2></div><button className="catalog-button primary" onClick={()=>{setModal("currency");setError("");}}><Plus size={15}/>{t.addCurrency}</button></div><div className="table-wrap"><table><thead><tr><th>{t.code}</th><th>{t.name}</th><th>{t.decimals}</th><th>{t.latestRate}</th></tr></thead><tbody>{currencies.map(c=>{const r=latestRates.get(c.code);return <tr key={c.code}><td className="document-number">{c.code}</td><td>{ar?c.name_ar:c.name_en}</td><td>{c.decimal_places}</td><td>{c.code===company.base_currency?"1":r?Number(r.rate_to_base).toLocaleString("en-US"):"—"} <small>{c.code===company.base_currency?company.base_currency: r?.rate_date||""}</small></td></tr>})}</tbody></table>{!currencies.length&&<div className="empty-state">{t.noCurrencies}</div>}</div><form onSubmit={saveRate} className="settings-rate-form"><div className="catalog-form"><label>{t.currency}<select value={rateDraft.currency_code} onChange={e=>setRateDraft({...rateDraft,currency_code:e.target.value})}>{currencies.filter(c=>c.code!==company.base_currency&&c.is_active).map(c=><option key={c.code} value={c.code}>{c.code} · {ar?c.name_ar:c.name_en}</option>)}</select></label><label>{t.rateDate}<input type="date" value={rateDraft.rate_date} onChange={e=>setRateDraft({...rateDraft,rate_date:e.target.value})}/></label><label>{t.rate}<input type="number" min="0.00000001" step="0.00000001" dir="ltr" value={rateDraft.rate_to_base} onChange={e=>setRateDraft({...rateDraft,rate_to_base:e.target.value})}/></label></div><div className="catalog-form-actions"><button className="catalog-button primary" type="submit" disabled={saving||!currencies.some(c=>c.code!==company.base_currency&&c.is_active)}>{t.saveRate}</button></div></form></>}
    {!loading&&tab==="numbering"&&<><div className="panel-heading"><div><h2>{t.numbering}</h2><p>{ar?"حالة إعداد ترقيم المستندات":"Document numbering configuration status"}</p></div><FileText size={19}/></div><div className="notice"><span className="notice-dot"/>{t.numberingInfo}</div></>}
   </div>
  </div>
  {notice&&<div className="auth-message success">{notice}</div>}{error&&<div className="auth-message error" role="alert">{error}</div>}
  <div className="notice"><span className="notice-dot"/>{t.demo}</div>
  {modal&&<div className="modal-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget&&!saving)setModal(null);}}><div className="catalog-modal" role="dialog" aria-modal="true"><div style={{display:"flex",justifyContent:"space-between",alignItems:"center"}}><div><h2>{modal==="branch"?t.addBranch:t.addCurrency}</h2></div><button className="catalog-button" onClick={()=>setModal(null)} disabled={saving} aria-label={t.cancel}><X size={17}/></button></div><form onSubmit={submitModal}><div className="catalog-form">{modal==="branch"?<><label>{t.code}<input autoFocus dir="ltr" maxLength={24} value={branchDraft.code} onChange={e=>setBranchDraft({...branchDraft,code:e.target.value})} required/></label><label>{ar?"الاسم بالعربية":"Arabic Name"}<input value={branchDraft.name_ar} onChange={e=>setBranchDraft({...branchDraft,name_ar:e.target.value})} required/></label><label className="full">{ar?"الاسم بالإنجليزية":"English Name"}<input dir="ltr" value={branchDraft.name_en} onChange={e=>setBranchDraft({...branchDraft,name_en:e.target.value})} required/></label></>:<><label>{t.code}<input autoFocus dir="ltr" minLength={3} maxLength={3} pattern="[A-Za-z]{3}" value={currencyDraft.code} onChange={e=>setCurrencyDraft({...currencyDraft,code:e.target.value.toUpperCase()})} required/></label><label>{t.decimals}<input type="number" min="0" max="4" value={currencyDraft.decimal_places} onChange={e=>setCurrencyDraft({...currencyDraft,decimal_places:e.target.value})}/></label><label>{ar?"الاسم بالعربية":"Arabic Name"}<input value={currencyDraft.name_ar} onChange={e=>setCurrencyDraft({...currencyDraft,name_ar:e.target.value})} required/></label><label>{ar?"الاسم بالإنجليزية":"English Name"}<input dir="ltr" value={currencyDraft.name_en} onChange={e=>setCurrencyDraft({...currencyDraft,name_en:e.target.value})} required/></label></>}</div>{error&&<div className="auth-message error">{error}</div>}<div className="catalog-form-actions"><button type="button" className="catalog-button" onClick={()=>setModal(null)} disabled={saving}>{t.cancel}</button><button type="submit" className="catalog-button primary" disabled={saving}>{saving?"…":t.create}</button></div></form></div></div>}
 </section>;
}
