import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Search, Ruler, Pencil, X, Plus } from "lucide-react";
import type { Language } from "../../i18n";
import { supabase } from "../../lib/supabase";
import { getDatabaseError, getErpScope } from "../../lib/erp";
import { getOrLoadCached, invalidateQueryCache } from "../../lib/queryCache";
import { useErpRealtimeRefresh } from "../../lib/realtime";

type Unit={code:string;name_ar:string;name_en:string;decimal_places:number;is_active:boolean};
const labels={
 ar:{title:"وحدات القياس",subtitle:"دليل وحدات القياس المعتمد في قاعدة بيانات الشركة",search:"ابحث بالكود أو اسم الوحدة...",code:"كود الوحدة",nameAr:"الاسم بالعربية",nameEn:"الاسم بالإنجليزية",decimals:"الخانات العشرية",status:"الحالة",active:"نشطة",inactive:"موقوفة",total:"إجمالي الوحدات",used:"وحدات نشطة",empty:"لا توجد وحدات مطابقة.",loading:"جارٍ تحميل الوحدات...",note:"معامل التحويل بين وحدات الصنف يتم تعريفه على مستوى الصنف نفسه؛ لا نفترض أن كل رول أو عبوة لها نفس السعة.",edit:"تعديل الوحدة",add:"إضافة وحدة",newUnit:"وحدة جديدة",codeHint:"حروف إنجليزية صغيرة وأرقام وشرطة سفلية (2–20).",save:"حفظ التعديلات",create:"إضافة الوحدة",cancel:"إلغاء",required:"أدخل كود الوحدة واسميها وحدد الخانات العشرية من 0 إلى 6.",codeInvalid:"كود الوحدة غير صالح: حروف إنجليزية صغيرة وأرقام وشرطة سفلية فقط (2–20).",duplicate:"توجد وحدة أخرى بنفس الاسم العربي. اختر اسماً مختلفاً أو عدّل الوحدة القائمة.",saved:"تم تحديث بيانات الوحدة.",created:"تمت إضافة الوحدة.",notConfigured:"إعداد الاتصال بقاعدة البيانات غير مكتمل."},
 en:{title:"Units of Measure",subtitle:"Approved units of measure from the company database",search:"Search unit code or name...",code:"Unit Code",nameAr:"Arabic Name",nameEn:"English Name",decimals:"Decimal Places",status:"Status",active:"Active",inactive:"Inactive",total:"Total Units",used:"Active Units",empty:"No matching units.",loading:"Loading units...",note:"Item-specific conversion factors are defined per item; roll and package capacities are not assumed to be identical.",edit:"Edit unit",add:"Add unit",newUnit:"New unit",codeHint:"Lowercase English letters, numbers and underscores (2–20).",save:"Save changes",create:"Add unit",cancel:"Cancel",required:"Enter the unit code, both names and choose 0 to 6 decimal places.",codeInvalid:"Invalid unit code: lowercase letters, numbers and underscores only (2–20).",duplicate:"Another unit already uses this Arabic name. Use a different name or edit the existing unit.",saved:"Unit details updated.",created:"Unit added.",notConfigured:"Database connection is not configured."}
};
export default function UnitsPage({language,canWrite=false,isActive=true}:{language:Language;canWrite?:boolean;isActive?:boolean}){
 const ar=language==="ar",t=labels[language];
 const [rows,setRows]=useState<Unit[]>([]),[query,setQuery]=useState(""),[loading,setLoading]=useState(true),[error,setError]=useState("");
 const [sortKey,setSortKey]=useState<"code"|"name_ar"|"name_en"|"decimal_places"|"is_active">("code"),[sortDirection,setSortDirection]=useState<"asc"|"desc">("asc");
 const [editing,setEditing]=useState<Unit|null>(null),[creating,setCreating]=useState(false),[saving,setSaving]=useState(false),[notice,setNotice]=useState("");
 const [draft,setDraft]=useState({code:"",name_ar:"",name_en:"",decimal_places:"2"});
 async function load(force=false){if(!supabase){setError(t.notConfigured);setLoading(false);return;}const client=supabase;setLoading(true);setError("");try{
  const scope=await getErpScope();
  const cacheKey=`units:${scope.userId}:${scope.organizationId}:${scope.branchId}`;
  const unitRows=await getOrLoadCached(cacheKey,async()=>{
   const {data,error}=await client.from("units_of_measure").select("code,name_ar,name_en,decimal_places,is_active").order("code");
   if(error)throw error;
   return (data||[]) as Unit[];
  },{force});
  setRows(unitRows);
 }catch(e){setError(getDatabaseError(e,language));}finally{setLoading(false);}}
 useErpRealtimeRefresh(()=>{invalidateQueryCache("units:");void load(true);},["units_of_measure"],isActive);
 useEffect(()=>{ if(isActive) void load(); },[language,isActive]);
 function openEdit(unit:Unit){setCreating(false);setEditing(unit);setDraft({code:unit.code,name_ar:unit.name_ar,name_en:unit.name_en,decimal_places:String(unit.decimal_places)});setError("");setNotice("");}
 function openCreate(){setEditing(null);setCreating(true);setDraft({code:"",name_ar:"",name_en:"",decimal_places:"2"});setError("");setNotice("");}
 async function saveUnit(event:FormEvent<HTMLFormElement>){
  event.preventDefault();if(!supabase||(!editing&&!creating))return;
  const decimals=Number(draft.decimal_places);
  const code=draft.code.trim().toLowerCase();
  if(!code||!draft.name_ar.trim()||!draft.name_en.trim()||!Number.isInteger(decimals)||decimals<0||decimals>6){setError(t.required);return;}
  if(creating&&!/^[a-z][a-z0-9_]{1,19}$/.test(code)){setError(t.codeInvalid);return;}
  const nameKey=(value:string)=>value.trim().replace(/\s+/g," ").toLocaleLowerCase();
  if(rows.some(u=>u.code!==(editing?.code??code)&&nameKey(u.name_ar)===nameKey(draft.name_ar))){setError(t.duplicate);return;}
  setSaving(true);setError("");setNotice("");
  const payload={name_ar:draft.name_ar.trim(),name_en:draft.name_en.trim(),decimal_places:decimals};
  const {error:saveError}=editing?await supabase.from("units_of_measure").update(payload).eq("code",editing.code):await supabase.from("units_of_measure").insert({code,...payload});
  if(saveError)setError(getDatabaseError(saveError,language));
  else{invalidateQueryCache("units:");setNotice(editing?t.saved:t.created);setEditing(null);setCreating(false);await load(true);}
  setSaving(false);
 }
 const filtered=useMemo(()=>rows.filter(u=>[u.code,u.name_ar,u.name_en].some(v=>v.toLowerCase().includes(query.trim().toLowerCase()))).sort((a,b)=>{const left=a[sortKey],right=b[sortKey];const result=typeof left==="number"&&typeof right==="number"?left-right:String(left).localeCompare(String(right),ar?"ar":"en",{numeric:true,sensitivity:"base"});return (sortDirection==="asc"?1:-1)*result||a.code.localeCompare(b.code);}),[rows,query,sortKey,sortDirection,ar]);
 function toggleSort(key:typeof sortKey){if(sortKey!==key){setSortKey(key);setSortDirection("desc");}else if(sortDirection==="desc")setSortDirection("asc");else if(key==="code")setSortDirection("desc");else{setSortKey("code");setSortDirection("asc");}}
 function sortHeader(label:string,key:typeof sortKey){return <button type="button" className={`table-sort-trigger${sortKey===key?" active":""}`} onClick={()=>toggleSort(key)} aria-label={`${label}: ${sortKey===key?(sortDirection==="asc"?"ascending":"descending"):"sort"}`}>{label}</button>;}
 return <section>
  <div className="module-toolbar"><div><h2>{t.title}</h2><p>{t.subtitle}</p></div><div className="catalog-actions"><div className="user-search"><Search size={16}/><input type="search" className="catalog-search" value={query} onChange={e=>setQuery(e.target.value)} placeholder={t.search}/></div>{canWrite&&<button className="catalog-button primary" onClick={openCreate}><Plus size={16}/>{t.add}</button>}</div></div>
  <div className="catalog-summary"><article><span>{t.total}</span><strong>{rows.length}</strong></article><article><span>{t.used}</span><strong>{rows.filter(u=>u.is_active).length}</strong></article><article><span>{t.decimals}</span><strong>0–6</strong></article></div>
  {error&&<div className="auth-message error" role="alert">{error}</div>}
  <div className="panel catalog-table-panel"><div className="panel-heading-row panel-subheading"><Ruler size={18}/><strong>{ar?"دليل الوحدات":"Unit List"}</strong></div><div className="table-wrap"><table><thead><tr><th>{sortHeader(t.code,"code")}</th><th>{sortHeader(t.nameAr,"name_ar")}</th><th>{sortHeader(t.nameEn,"name_en")}</th><th>{sortHeader(t.decimals,"decimal_places")}</th><th>{sortHeader(t.status,"is_active")}</th>{canWrite&&<th>{ar?"الإجراءات":"Actions"}</th>}</tr></thead><tbody>{filtered.map(u=><tr key={u.code}><td className="document-number">{u.code}</td><td>{u.name_ar}</td><td>{u.name_en}</td><td>{u.decimal_places}</td><td><span className={`stock-pill ${u.is_active?"":"out"}`}>{u.is_active?t.active:t.inactive}</span></td>{canWrite&&<td><button className="catalog-button" onClick={()=>openEdit(u)} title={t.edit} aria-label={t.edit}><Pencil size={15}/>{t.edit}</button></td>}</tr>)}</tbody><tfoot><tr><th>{t.total}: {filtered.length}</th><th/><th/><th/><th/>{canWrite&&<th/>}</tr></tfoot></table>{loading&&<div className="empty-state">{t.loading}</div>}{!loading&&filtered.length===0&&<div className="empty-state">{t.empty}</div>}</div></div>
  {notice&&<div className="notice"><span className="notice-dot"/>{notice}</div>}
  <div className="notice"><span className="notice-dot"/>{t.note}</div>
  {(editing||creating)&&<div className="modal-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget){setEditing(null);setCreating(false);}}}>
   <div className="catalog-modal" role="dialog" aria-modal="true" aria-labelledby="unit-edit-title">
    <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",gap:12}}><div><h2 id="unit-edit-title">{creating?t.newUnit:t.edit}</h2><p>{creating?t.codeHint:editing?.code}</p></div><button type="button" className="catalog-button icon-only-action" onClick={()=>{setEditing(null);setCreating(false);}} aria-label={t.cancel}><X size={17}/></button></div>
    <form onSubmit={saveUnit}><div className="catalog-form">
     <label>{t.code}<input value={draft.code} onChange={e=>setDraft(v=>({...v,code:e.target.value}))} readOnly={!!editing} dir="ltr" required maxLength={20}/></label>
     <label>{t.decimals}<input type="number" min="0" max="6" step="1" value={draft.decimal_places} onChange={e=>setDraft(v=>({...v,decimal_places:e.target.value}))}/></label>
     <label>{t.nameAr}<input value={draft.name_ar} onChange={e=>setDraft(v=>({...v,name_ar:e.target.value}))} required/></label>
     <label>{t.nameEn}<input dir="ltr" value={draft.name_en} onChange={e=>setDraft(v=>({...v,name_en:e.target.value}))} required/></label>
    </div>
    {error&&<div className="auth-message error" role="alert">{error}</div>}
    <div className="catalog-form-actions"><button type="button" className="catalog-button" onClick={()=>{setEditing(null);setCreating(false);}}>{t.cancel}</button><button type="submit" className="catalog-button primary" disabled={saving}>{saving?"…":(creating?t.create:t.save)}</button></div>
    </form>
   </div>
  </div>}
 </section>;
}
