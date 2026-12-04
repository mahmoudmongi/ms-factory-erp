import { useEffect, useMemo, useState } from "react";
import { Search, Ruler, RefreshCw } from "lucide-react";
import type { Language } from "../../i18n";
import { supabase } from "../../lib/supabase";
import { getDatabaseError } from "../../lib/erp";

type Unit={code:string;name_ar:string;name_en:string;decimal_places:number;is_active:boolean};
const labels={
 ar:{title:"وحدات القياس",subtitle:"دليل وحدات القياس المعتمد في قاعدة بيانات الشركة",search:"ابحث بالكود أو اسم الوحدة...",code:"كود الوحدة",nameAr:"الاسم بالعربية",nameEn:"الاسم بالإنجليزية",decimals:"الخانات العشرية",status:"الحالة",active:"نشطة",inactive:"موقوفة",total:"إجمالي الوحدات",used:"وحدات نشطة",empty:"لا توجد وحدات مطابقة.",loading:"جارٍ تحميل الوحدات...",note:"معامل التحويل بين وحدات الصنف يتم تعريفه على مستوى الصنف نفسه؛ لا نفترض أن كل رول أو عبوة لها نفس السعة.",notConfigured:"إعداد الاتصال بقاعدة البيانات غير مكتمل."},
 en:{title:"Units of Measure",subtitle:"Approved units of measure from the company database",search:"Search unit code or name...",code:"Unit Code",nameAr:"Arabic Name",nameEn:"English Name",decimals:"Decimal Places",status:"Status",active:"Active",inactive:"Inactive",total:"Total Units",used:"Active Units",empty:"No matching units.",loading:"Loading units...",note:"Item-specific conversion factors are defined per item; roll and package capacities are not assumed to be identical.",notConfigured:"Database connection is not configured."}
};
export default function UnitsPage({language}:{language:Language}){
 const ar=language==="ar",t=labels[language];
 const [rows,setRows]=useState<Unit[]>([]),[query,setQuery]=useState(""),[loading,setLoading]=useState(true),[error,setError]=useState("");
 async function load(){if(!supabase){setError(t.notConfigured);setLoading(false);return;}setLoading(true);setError("");try{const {data,error}=await supabase.from("units_of_measure").select("code,name_ar,name_en,decimal_places,is_active").order("code");if(error)throw error;setRows((data||[]) as Unit[]);}catch(e){setError(getDatabaseError(e,language));}finally{setLoading(false);}}
 useEffect(()=>{void load();},[language]);
 const filtered=useMemo(()=>rows.filter(u=>[u.code,u.name_ar,u.name_en].some(v=>v.toLowerCase().includes(query.trim().toLowerCase()))),[rows,query]);
 return <section>
  <div className="module-toolbar"><div><h2>{t.title}</h2><p>{t.subtitle}</p></div><div className="catalog-actions"><div style={{position:"relative",display:"flex",alignItems:"center"}}><Search size={16} style={{position:"absolute",insetInlineStart:11,color:"#8792a5"}}/><input className="catalog-search" style={{paddingInlineStart:34}} value={query} onChange={e=>setQuery(e.target.value)} placeholder={t.search}/></div><button className="catalog-button" onClick={()=>void load()}><RefreshCw size={15}/></button></div></div>
  <div className="catalog-summary"><article><span>{t.total}</span><strong>{rows.length}</strong></article><article><span>{t.used}</span><strong>{rows.filter(u=>u.is_active).length}</strong></article><article><span>{t.decimals}</span><strong>0–4</strong></article></div>
  {error&&<div className="auth-message error" role="alert">{error}</div>}
  <div className="panel catalog-table-panel"><div className="module-toolbar" style={{padding:"15px 18px 0",margin:"0"}}><div style={{display:"flex",alignItems:"center",gap:8,color:"#7e8ba2"}}><Ruler size={18}/><strong style={{color:"#26334a",fontSize:14}}>{ar?"دليل الوحدات":"Unit List"}</strong></div></div><div className="table-wrap"><table><thead><tr><th>{t.code}</th><th>{t.nameAr}</th><th>{t.nameEn}</th><th>{t.decimals}</th><th>{t.status}</th></tr></thead><tbody>{filtered.map(u=><tr key={u.code}><td className="document-number">{u.code}</td><td>{u.name_ar}</td><td>{u.name_en}</td><td>{u.decimal_places}</td><td><span className={`stock-pill ${u.is_active?"":"out"}`}>{u.is_active?t.active:t.inactive}</span></td></tr>)}</tbody></table>{loading&&<div className="empty-state">{t.loading}</div>}{!loading&&filtered.length===0&&<div className="empty-state">{t.empty}</div>}</div></div>
  <div className="notice"><span className="notice-dot"/>{t.note}</div>
 </section>;
}
