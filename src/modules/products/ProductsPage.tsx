import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Plus, Search, Package, X, RefreshCw, Power } from "lucide-react";
import type { Language } from "../../i18n";
import { supabase } from "../../lib/supabase";
import { getErpScope, getDatabaseError } from "../../lib/erp";

type ProductKind = "raw_material" | "accessory" | "finished_good" | "purchased_good";
type UnitRow = { code:string; name_ar:string; name_en:string; decimal_places:number };
type ProductRow = { id:string; sku:string; name_ar:string; name_en:string|null; product_kind:ProductKind; base_unit:string; barcode:string|null; is_active:boolean; created_at:string };
const copy = {
 ar:{title:"دليل الأصناف",subtitle:"بيانات الأصناف المحفوظة في قاعدة بيانات الشركة",add:"إضافة صنف",search:"ابحث بالكود أو الاسم أو الباركود...",all:"كل الأنواع",raw:"خامة",accessory:"إكسسوار",finished:"منتج مصنع",purchased:"بضاعة مشتراة",sku:"كود الصنف",name:"اسم الصنف",kind:"النوع",unit:"الوحدة الأساسية",barcode:"الباركود",status:"الحالة",total:"إجمالي الأصناف",active:"أصناف نشطة",create:"حفظ الصنف",cancel:"إلغاء",nameAr:"الاسم بالعربية",nameEn:"الاسم بالإنجليزية",minStock:"حد إعادة الطلب (يُضبط لاحقاً)",required:"أدخل كود الصنف والاسم العربي والوحدة.",on:"نشط",off:"موقوف",loading:"جارٍ تحميل الأصناف...",empty:"لا توجد أصناف مسجلة.",saved:"تم حفظ الصنف في قاعدة البيانات.",demo:"الأرصدة لا تُخزن في بطاقة الصنف؛ سيتم احتسابها من دفتر حركات المخزون بعد استكمال الترحيل.",notConfigured:"إعداد الاتصال بقاعدة البيانات غير مكتمل.",variants:"إدارة المقاسات والألوان ستُربط ضمن خطوة متغيرات الأصناف."},
 en:{title:"Item Catalog",subtitle:"Items saved in the company database",add:"Add Item",search:"Search code, name or barcode...",all:"All types",raw:"Raw material",accessory:"Accessory",finished:"Manufactured",purchased:"Purchased good",sku:"Item Code",name:"Item Name",kind:"Type",unit:"Base Unit",barcode:"Barcode",status:"Status",total:"Total Items",active:"Active Items",create:"Save Item",cancel:"Cancel",nameAr:"Arabic Name",nameEn:"English Name",minStock:"Reorder level (configured later)",required:"Enter item code, Arabic name and base unit.",on:"Active",off:"Inactive",loading:"Loading items...",empty:"No items registered.",saved:"Item saved to the database.",demo:"Balances are not stored on the item card; they will be calculated from the stock ledger after posting is implemented.",notConfigured:"Database connection is not configured.",variants:"Size and color variants will be connected in the next item-variants step."}
};
export default function ProductsPage({language}:{language:Language}){
 const ar=language==="ar",t=copy[language];
 const [rows,setRows]=useState<ProductRow[]>([]),[units,setUnits]=useState<UnitRow[]>([]),[query,setQuery]=useState(""),[filter,setFilter]=useState("all");
 const [show,setShow]=useState(false),[loading,setLoading]=useState(true),[saving,setSaving]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState("");
 const [draft,setDraft]=useState({sku:"",nameAr:"",nameEn:"",kind:"raw_material" as ProductKind,unit:"PCS",barcode:""});
 async function load(){
  if(!supabase){setError(t.notConfigured);setLoading(false);return;}
  setLoading(true);setError("");
  try{const [productResult,unitResult]=await Promise.all([supabase.from("products").select("id,sku,name_ar,name_en,product_kind,base_unit,barcode,is_active,created_at").order("created_at",{ascending:false}),supabase.from("units_of_measure").select("code,name_ar,name_en,decimal_places").eq("is_active",true).order("code")]);if(productResult.error)throw productResult.error;if(unitResult.error)throw unitResult.error;setRows((productResult.data||[]) as ProductRow[]);setUnits((unitResult.data||[]) as UnitRow[]);}
  catch(e){setError(getDatabaseError(e,language));}finally{setLoading(false);}
 }
 useEffect(()=>{void load();},[language]);
 const filtered=useMemo(()=>rows.filter(p=>(filter==="all"||p.product_kind===filter)&&[p.sku,p.name_ar,p.name_en||"",p.barcode||""].some(v=>v.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()))),[rows,filter,query]);
 async function submit(e:FormEvent<HTMLFormElement>){
  e.preventDefault();if(!draft.sku.trim()||!draft.nameAr.trim()||!draft.unit.trim()){setError(t.required);return;}
  if(!supabase)return;setSaving(true);setError("");setNotice("");
  try{const scope=await getErpScope();const {data,error}=await supabase.from("products").insert({organization_id:scope.organizationId,sku:draft.sku.trim(),name_ar:draft.nameAr.trim(),name_en:draft.nameEn.trim()||null,product_kind:draft.kind,base_unit:draft.unit.trim(),barcode:draft.barcode.trim()||null}).select("id,sku,name_ar,name_en,product_kind,base_unit,barcode,is_active,created_at").single();if(error)throw error;setRows(v=>[data as ProductRow,...v]);setDraft({sku:"",nameAr:"",nameEn:"",kind:"raw_material",unit:"PCS",barcode:""});setShow(false);setNotice(t.saved);}
  catch(e){setError(getDatabaseError(e,language));}finally{setSaving(false);}
 }
 async function toggle(row:ProductRow){if(!supabase)return;const {data,error}=await supabase.from("products").update({is_active:!row.is_active}).eq("id",row.id).select("id,sku,name_ar,name_en,product_kind,base_unit,barcode,is_active,created_at").single();if(error){setError(getDatabaseError(error,language));return;}setRows(v=>v.map(p=>p.id===row.id?data as ProductRow:p));}
 const kindName=(k:ProductKind)=>({raw_material:t.raw,accessory:t.accessory,finished_good:t.finished,purchased_good:t.purchased})[k];
 return <section>
  <div className="module-toolbar"><div><h2>{t.title}</h2><p>{t.subtitle}</p></div><div className="catalog-actions"><div style={{position:"relative",display:"flex",alignItems:"center"}}><Search size={16} style={{position:"absolute",insetInlineStart:11,color:"#8792a5"}}/><input className="catalog-search" style={{paddingInlineStart:34}} value={query} onChange={e=>setQuery(e.target.value)} placeholder={t.search}/></div><button className="catalog-button" onClick={()=>void load()} title={ar?"تحديث":"Refresh"}><RefreshCw size={15}/></button><button className="catalog-button primary" onClick={()=>{setShow(true);setError("");}}><Plus size={16}/>{t.add}</button></div></div>
  <div className="catalog-summary"><article><span>{t.total}</span><strong>{rows.length}</strong></article><article><span>{t.active}</span><strong>{rows.filter(p=>p.is_active).length}</strong></article></div>
  <div className="inventory-tabs">{["all","raw_material","accessory","finished_good","purchased_good"].map(k=><button key={k} className={filter===k?"selected":""} onClick={()=>setFilter(k)}>{k==="all"?t.all:kindName(k as ProductKind)}</button>)}</div>
  {notice&&<div className="auth-message success" role="status">{notice}</div>}{error&&<div className="auth-message error" role="alert">{error}</div>}
  <div className="panel catalog-table-panel"><div className="table-wrap"><table><thead><tr><th>{t.sku}</th><th>{t.name}</th><th>{t.kind}</th><th>{t.unit}</th><th>{t.barcode}</th><th>{t.status}</th><th></th></tr></thead><tbody>{filtered.map(p=><tr key={p.id}><td className="document-number">{p.sku}</td><td className="product-name-cell"><strong>{ar?p.name_ar:(p.name_en||p.name_ar)}</strong><small>{ar?(p.name_en||"—"):p.name_ar}</small></td><td>{kindName(p.product_kind)}</td><td>{p.base_unit}</td><td>{p.barcode||"—"}</td><td><span className={`stock-pill ${p.is_active?"":"out"}`}>{p.is_active?t.on:t.off}</span></td><td><button className="catalog-button" onClick={()=>void toggle(p)} title={p.is_active?(ar?"إيقاف":"Deactivate"):(ar?"تفعيل":"Activate")}><Power size={14}/></button></td></tr>)}</tbody></table>{loading&&<div className="empty-state">{t.loading}</div>}{!loading&&filtered.length===0&&<div className="empty-state">{t.empty}</div>}</div></div>
  <p className="auth-security">{t.demo} {t.variants}</p>
  {show&&<div className="modal-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget)setShow(false);}}><div className="catalog-modal" role="dialog" aria-modal="true"><div style={{display:"flex",justifyContent:"space-between",alignItems:"center"}}><h2>{t.add}</h2><button className="catalog-button" onClick={()=>setShow(false)}><X size={17}/></button></div><form onSubmit={submit}><div className="catalog-form">
   <label>{t.sku}<input autoFocus value={draft.sku} onChange={e=>setDraft({...draft,sku:e.target.value})} required/></label>
   <label>{t.kind}<select value={draft.kind} onChange={e=>setDraft({...draft,kind:e.target.value as ProductKind})}><option value="raw_material">{t.raw}</option><option value="accessory">{t.accessory}</option><option value="finished_good">{t.finished}</option><option value="purchased_good">{t.purchased}</option></select></label>
   <label>{t.nameAr}<input value={draft.nameAr} onChange={e=>setDraft({...draft,nameAr:e.target.value})} required/></label>
   <label>{t.nameEn}<input value={draft.nameEn} onChange={e=>setDraft({...draft,nameEn:e.target.value})}/></label>
   <label>{t.unit}<select value={draft.unit} onChange={e=>setDraft({...draft,unit:e.target.value})} required>{units.map(u=><option key={u.code} value={u.code}>{ar?u.name_ar:u.name_en} ({u.code})</option>)}</select></label>
   <label>{t.barcode}<input dir="ltr" value={draft.barcode} onChange={e=>setDraft({...draft,barcode:e.target.value})}/></label>
  </div>{error&&<div className="auth-message error">{error}</div>}<div className="catalog-form-actions"><button type="button" className="catalog-button" onClick={()=>setShow(false)}>{t.cancel}</button><button type="submit" className="catalog-button primary" disabled={saving}><Package size={15}/>{saving?"…":t.create}</button></div></form></div></div>}
 </section>;
}
