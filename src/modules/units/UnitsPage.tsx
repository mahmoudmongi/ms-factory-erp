import { useMemo, useState, type FormEvent } from "react";
import { Plus, Search, Ruler, X } from "lucide-react";
import type { Language } from "../../i18n";

type Unit={code:string;nameAr:string;nameEn:string;decimals:number;active:boolean};
const initial:Unit[]=[
 {code:"PCS",nameAr:"قطعة",nameEn:"Piece",decimals:0,active:true},
 {code:"M",nameAr:"متر",nameEn:"Meter",decimals:2,active:true},
 {code:"KG",nameAr:"كيلوجرام",nameEn:"Kilogram",decimals:3,active:true},
 {code:"G",nameAr:"جرام",nameEn:"Gram",decimals:0,active:true},
 {code:"DOZ",nameAr:"دستة",nameEn:"Dozen",decimals:0,active:true},
 {code:"SET",nameAr:"طقم",nameEn:"Set",decimals:0,active:true},
 {code:"ROLL",nameAr:"رول",nameEn:"Roll",decimals:2,active:true},
 {code:"BOX",nameAr:"كرتونة",nameEn:"Carton",decimals:0,active:true},
];
const labels={
 ar:{title:"وحدات القياس",subtitle:"تعريف الوحدات الأساسية المستخدمة في شراء وبيع وصرف واستلام الأصناف",add:"إضافة وحدة",search:"ابحث بالكود أو اسم الوحدة...",code:"كود الوحدة",nameAr:"الاسم بالعربية",nameEn:"الاسم بالإنجليزية",decimals:"الخانات العشرية",status:"الحالة",active:"نشطة",total:"إجمالي الوحدات",used:"وحدات معرفة",create:"حفظ الوحدة",cancel:"إلغاء",required:"أدخل كود الوحدة والاسمين العربي والإنجليزي.",duplicate:"كود الوحدة موجود بالفعل.",saved:"تمت إضافة الوحدة إلى القائمة التجريبية.",empty:"لا توجد وحدات مطابقة.",note:"معامل التحويل بين وحدات الصنف يتم تعريفه على مستوى الصنف نفسه، لأن الرول أو العبوة قد تختلف سعتها من صنف لآخر."},
 en:{title:"Units of Measure",subtitle:"Define units used when purchasing, selling, issuing and receiving items",add:"Add Unit",search:"Search unit code or name...",code:"Unit Code",nameAr:"Arabic Name",nameEn:"English Name",decimals:"Decimal Places",status:"Status",active:"Active",total:"Total Units",used:"Defined Units",create:"Save Unit",cancel:"Cancel",required:"Enter unit code and both Arabic and English names.",duplicate:"Unit code already exists.",saved:"Unit added to the sample list.",empty:"No matching units.",note:"Item-specific conversion factors are defined per item because roll or package capacity can differ by product."}
};
export default function UnitsPage({language}:{language:Language}){
 const ar=language==="ar",t=labels[language];
 const [rows,setRows]=useState(initial),[query,setQuery]=useState(""),[show,setShow]=useState(false),[error,setError]=useState("");
 const [draft,setDraft]=useState({code:"",nameAr:"",nameEn:"",decimals:"2"});
 const filtered=useMemo(()=>rows.filter(u=>[u.code,u.nameAr,u.nameEn].some(v=>v.toLowerCase().includes(query.trim().toLowerCase()))),[rows,query]);
 function submit(e:FormEvent<HTMLFormElement>){e.preventDefault();if(!draft.code.trim()||!draft.nameAr.trim()||!draft.nameEn.trim()){setError(t.required);return;}if(rows.some(u=>u.code.toLowerCase()===draft.code.trim().toLowerCase())){setError(t.duplicate);return;}setRows(v=>[{code:draft.code.trim().toUpperCase(),nameAr:draft.nameAr.trim(),nameEn:draft.nameEn.trim(),decimals:Math.max(0,Math.min(4,Number(draft.decimals)||0)),active:true},...v]);setDraft({code:"",nameAr:"",nameEn:"",decimals:"2"});setError("");setShow(false);window.alert(t.saved);}
 return <section>
  <div className="module-toolbar"><div><h2>{t.title}</h2><p>{t.subtitle}</p></div><div className="catalog-actions"><div style={{position:"relative",display:"flex",alignItems:"center"}}><Search size={16} style={{position:"absolute",insetInlineStart:11,color:"#8792a5"}}/><input className="catalog-search" style={{paddingInlineStart:34}} value={query} onChange={e=>setQuery(e.target.value)} placeholder={t.search}/></div><button className="catalog-button primary" onClick={()=>{setShow(true);setError("");}}><Plus size={16}/>{t.add}</button></div></div>
  <div className="catalog-summary"><article><span>{t.total}</span><strong>{rows.length}</strong></article><article><span>{t.used}</span><strong>{rows.filter(u=>u.active).length}</strong></article><article><span>{t.decimals}</span><strong>0–4</strong></article></div>
  <div className="panel catalog-table-panel"><div className="module-toolbar" style={{padding:"15px 18px 0",margin:"0"}}><div style={{display:"flex",alignItems:"center",gap:8,color:"#7e8ba2"}}><Ruler size={18}/><strong style={{color:"#26334a",fontSize:14}}>{ar?"دليل الوحدات":"Unit List"}</strong></div></div><div className="table-wrap"><table><thead><tr><th>{t.code}</th><th>{t.nameAr}</th><th>{t.nameEn}</th><th>{t.decimals}</th><th>{t.status}</th></tr></thead><tbody>{filtered.map(u=><tr key={u.code}><td className="document-number">{u.code}</td><td>{u.nameAr}</td><td>{u.nameEn}</td><td>{u.decimals}</td><td><span className="stock-pill">{t.active}</span></td></tr>)}</tbody></table>{filtered.length===0&&<div className="empty-state">{t.empty}</div>}</div></div>
  <div className="notice"><span className="notice-dot"/>{t.note}</div>
  {show&&<div className="modal-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget)setShow(false);}}><div className="catalog-modal" role="dialog" aria-modal="true"><div style={{display:"flex",justifyContent:"space-between",alignItems:"center"}}><div><h2>{t.add}</h2><p>{t.subtitle}</p></div><button className="catalog-button" onClick={()=>setShow(false)} aria-label={t.cancel}><X size={17}/></button></div><form onSubmit={submit}><div className="catalog-form"><label>{t.code}<input autoFocus dir="ltr" value={draft.code} onChange={e=>setDraft({...draft,code:e.target.value})}/></label><label>{t.decimals}<input type="number" min="0" max="4" value={draft.decimals} onChange={e=>setDraft({...draft,decimals:e.target.value})}/></label><label>{t.nameAr}<input value={draft.nameAr} onChange={e=>setDraft({...draft,nameAr:e.target.value})}/></label><label>{t.nameEn}<input dir="ltr" value={draft.nameEn} onChange={e=>setDraft({...draft,nameEn:e.target.value})}/></label></div>{error&&<div style={{marginTop:12,color:"#b23b46",fontSize:12}}>{error}</div>}<div className="catalog-form-actions"><button type="button" className="catalog-button" onClick={()=>setShow(false)}>{t.cancel}</button><button type="submit" className="catalog-button primary"><Plus size={15}/>{t.create}</button></div></form></div></div>}
 </section>;
}
