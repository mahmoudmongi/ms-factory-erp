import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Mail, Phone, Plus, Search, X } from "lucide-react";
import type { Language } from "../../i18n";
import type { Tables } from "../../lib/database.types";
import { supabase } from "../../lib/supabase";

type PartyRow=Tables<"parties">;
type PartyKind="customer"|"supplier"|"both"|"subcontractor";
const words={
 ar:{title:"العملاء والموردون ومصانع التشغيل",subtitle:"ملف موحد للأطراف مع تصنيف الدور وبيانات التواصل والحد الائتماني",add:"إضافة طرف",search:"ابحث بالكود أو الاسم أو الهاتف...",all:"كل الأطراف",customer:"عميل",supplier:"مورد",both:"عميل ومورد",subcontractor:"مصنع / ورشة تشغيل",code:"كود الطرف",name:"اسم الطرف",kind:"التصنيف",phone:"الهاتف",email:"البريد الإلكتروني",tax:"الرقم الضريبي",credit:"الحد الائتماني",status:"الحالة",active:"نشط",inactive:"موقوف",total:"إجمالي الأطراف",customers:"العملاء",suppliers:"الموردون",subcontractors:"مصانع التشغيل",nameAr:"الاسم بالعربية",nameEn:"الاسم بالإنجليزية",create:"حفظ الطرف",cancel:"إلغاء",required:"أدخل كود الطرف والاسم العربي.",duplicate:"كود الطرف مستخدم بالفعل.",saved:"تم حفظ الطرف في قاعدة البيانات.",empty:"لا توجد أطراف مطابقة.",loading:"جارٍ تحميل الأطراف...",loadError:"تعذر تحميل الأطراف. تحقق من صلاحيات الحساب.",config:"إعدادات الاتصال بقاعدة البيانات غير مكتملة.",balanceNote:"الأرصدة لا تُدخل يدوياً؛ ستُحسب من الفواتير والقيود المرحلة."},
 en:{title:"Customers, Suppliers & Subcontractors",subtitle:"Unified party records with role, contact details and credit limits",add:"Add Party",search:"Search code, name or phone...",all:"All Parties",customer:"Customer",supplier:"Supplier",both:"Customer & Supplier",subcontractor:"Subcontractor",code:"Party Code",name:"Party Name",kind:"Role",phone:"Phone",email:"Email",tax:"Tax Number",credit:"Credit Limit",status:"Status",active:"Active",inactive:"Inactive",total:"Total Parties",customers:"Customers",suppliers:"Suppliers",subcontractors:"Subcontractors",nameAr:"Arabic Name",nameEn:"English Name",create:"Save Party",cancel:"Cancel",required:"Enter party code and Arabic name.",duplicate:"Party code already exists.",saved:"Party saved to the database.",empty:"No matching parties.",loading:"Loading parties...",loadError:"Could not load parties. Check account permissions.",config:"Database connection is not configured.",balanceNote:"Balances are not entered manually; they will be calculated from posted invoices and journals."}
};
export default function PartiesPage({language}:{language:Language}){
 const ar=language==="ar",t=words[language];
 const [rows,setRows]=useState<PartyRow[]>([]),[query,setQuery]=useState(""),[filter,setFilter]=useState("all"),[show,setShow]=useState(false),[loading,setLoading]=useState(true),[busy,setBusy]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState("");
 const [organizationId,setOrganizationId]=useState("");
 const [draft,setDraft]=useState({code:"",nameAr:"",nameEn:"",kind:"customer" as PartyKind,phone:"",email:"",tax:"",creditLimit:"0"});
 async function load(){
  if(!supabase){setError(t.config);setLoading(false);return;}
  setLoading(true);setError("");
  const [org,parties]=await Promise.all([
   supabase.from("organizations").select("id").limit(1).single(),
   supabase.from("parties").select("*").order("party_code")
  ]);
  if(org.error||parties.error)setError(org.error?.message||parties.error?.message||t.loadError);
  else{setOrganizationId(org.data.id);setRows(parties.data??[]);}
  setLoading(false);
 }
 useEffect(()=>{void load();},[]);
 const filtered=useMemo(()=>rows.filter(p=>(filter==="all"||p.party_kind===filter)&&[p.party_code,p.name_ar,p.name_en??"",p.phone??"",p.email??""].some(v=>v.toLowerCase().includes(query.trim().toLowerCase()))),[rows,filter,query]);
 const count=(kind:PartyKind)=>rows.filter(p=>p.party_kind===kind||p.party_kind==="both").length;
 const kindLabel=(k:string)=>({customer:t.customer,supplier:t.supplier,both:t.both,subcontractor:t.subcontractor}[k]??k);
 async function submit(e:FormEvent<HTMLFormElement>){
  e.preventDefault();if(!supabase)return;
  if(!draft.code.trim()||!draft.nameAr.trim()||!organizationId){setError(t.required);return;}
  setBusy(true);setError("");setNotice("");
  const {error:saveError}=await supabase.from("parties").insert({
   organization_id:organizationId,party_code:draft.code.trim().toUpperCase(),name_ar:draft.nameAr.trim(),
   name_en:draft.nameEn.trim()||null,party_kind:draft.kind,phone:draft.phone.trim()||null,
   email:draft.email.trim()||null,tax_number:draft.tax.trim()||null,credit_limit:Math.max(0,Number(draft.creditLimit)||0)
  });
  if(saveError)setError(saveError.code==="23505"?t.duplicate:saveError.message);
  else{setNotice(t.saved);setShow(false);setDraft({code:"",nameAr:"",nameEn:"",kind:"customer",phone:"",email:"",tax:"",creditLimit:"0"});await load();}
  setBusy(false);
 }
 return <section>
  <div className="module-toolbar"><div><h2>{t.title}</h2><p>{t.subtitle}</p></div><div className="catalog-actions"><div style={{position:"relative",display:"flex",alignItems:"center"}}><Search size={16} style={{position:"absolute",insetInlineStart:11,color:"#8792a5"}}/><input className="catalog-search" style={{paddingInlineStart:34}} value={query} onChange={e=>setQuery(e.target.value)} placeholder={t.search}/></div><button className="catalog-button primary" onClick={()=>{setShow(true);setError("");setNotice("");}}><Plus size={16}/>{t.add}</button></div></div>
  <div className="catalog-summary"><article><span>{t.total}</span><strong>{rows.length}</strong></article><article><span>{t.customers}</span><strong>{count("customer")}</strong></article><article><span>{t.suppliers} / {t.subcontractors}</span><strong>{count("supplier")} / {count("subcontractor")}</strong></article></div>
  <div className="inventory-tabs">{(["all","customer","supplier","both","subcontractor"]).map(v=><button key={v} className={filter===v?"selected":""} onClick={()=>setFilter(v)}>{v==="all"?t.all:kindLabel(v)}</button>)}</div>
  <div className="panel catalog-table-panel"><div className="table-wrap"><table><thead><tr><th>{t.code}</th><th>{t.name}</th><th>{t.kind}</th><th>{t.phone}</th><th>{t.email}</th><th>{t.credit}</th><th>{t.status}</th></tr></thead><tbody>{filtered.map(p=><tr key={p.id}>
   <td className="document-number">{p.party_code}</td><td className="product-name-cell"><strong>{ar?p.name_ar:(p.name_en||p.name_ar)}</strong><small>{ar?(p.name_en||""):p.name_ar}</small></td>
   <td><span className="type-chip">{kindLabel(p.party_kind)}</span></td><td><span style={{whiteSpace:"nowrap"}}><Phone size={12} style={{verticalAlign:"middle",marginInlineEnd:4}}/>{p.phone||"—"}</span></td>
   <td>{p.email?<span style={{whiteSpace:"nowrap"}}><Mail size={12} style={{verticalAlign:"middle",marginInlineEnd:4}}/>{p.email}</span>:"—"}</td>
   <td>{Number(p.credit_limit).toLocaleString(ar?"ar-EG":"en-US")} {ar?"ج.م":"EGP"}</td><td><span className={`stock-pill ${p.is_active?"":"low"}`}>{p.is_active?t.active:t.inactive}</span></td>
  </tr>)}</tbody></table>{loading&&<div className="empty-state">{t.loading}</div>}{!loading&&!filtered.length&&<div className="empty-state">{t.empty}</div>}</div></div>
  <div className="notice"><span className="notice-dot"/>{t.balanceNote}</div>
  {notice&&<div className="notice"><span className="notice-dot"/>{notice}</div>}{error&&<div className="auth-message error" role="alert">{error}</div>}
  {show&&<div className="modal-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget)setShow(false);}}><div className="catalog-modal" role="dialog" aria-modal="true"><div style={{display:"flex",justifyContent:"space-between",alignItems:"center"}}><div><h2>{t.add}</h2><p>{t.subtitle}</p></div><button className="catalog-button" onClick={()=>setShow(false)} aria-label={t.cancel}><X size={17}/></button></div>
   <form onSubmit={submit}><div className="catalog-form">
    <label>{t.code}<input autoFocus dir="ltr" value={draft.code} onChange={e=>setDraft({...draft,code:e.target.value})}/></label>
    <label>{t.kind}<select value={draft.kind} onChange={e=>setDraft({...draft,kind:e.target.value as PartyKind})}><option value="customer">{t.customer}</option><option value="supplier">{t.supplier}</option><option value="both">{t.both}</option><option value="subcontractor">{t.subcontractor}</option></select></label>
    <label>{t.nameAr}<input value={draft.nameAr} onChange={e=>setDraft({...draft,nameAr:e.target.value})}/></label>
    <label>{t.nameEn}<input dir="ltr" value={draft.nameEn} onChange={e=>setDraft({...draft,nameEn:e.target.value})}/></label>
    <label>{t.phone}<input dir="ltr" value={draft.phone} onChange={e=>setDraft({...draft,phone:e.target.value})}/></label>
    <label>{t.email}<input dir="ltr" type="email" value={draft.email} onChange={e=>setDraft({...draft,email:e.target.value})}/></label>
    <label>{t.tax}<input dir="ltr" value={draft.tax} onChange={e=>setDraft({...draft,tax:e.target.value})}/></label>
    <label>{t.credit}<input type="number" min="0" step="0.01" value={draft.creditLimit} onChange={e=>setDraft({...draft,creditLimit:e.target.value})}/></label>
   </div>{error&&<div style={{marginTop:12,color:"#b23b46",fontSize:12}}>{error}</div>}
   <div className="catalog-form-actions"><button type="button" className="catalog-button" onClick={()=>setShow(false)}>{t.cancel}</button><button type="submit" disabled={busy||!organizationId} className="catalog-button primary"><Plus size={15}/>{busy?"…":t.create}</button></div></form>
  </div></div>}
 </section>;
}
