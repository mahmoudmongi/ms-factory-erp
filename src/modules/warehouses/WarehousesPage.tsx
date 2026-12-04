import { useMemo, useState, type FormEvent } from "react";
import { Plus, Search, Warehouse, MapPin, Boxes, X } from "lucide-react";
import type { Language } from "../../i18n";

type WarehouseKind="raw_materials"|"work_in_progress"|"finished_goods"|"purchased_goods"|"scrap"|"subcontractor";
type WarehouseRecord={code:string;nameAr:string;nameEn:string;kind:WarehouseKind;location:string;active:boolean;items:number};
const initial:WarehouseRecord[]=[
 {code:"WH-RAW",nameAr:"مخزن الخامات",nameEn:"Raw Materials Store",kind:"raw_materials",location:"المبنى الرئيسي",active:true,items:42},
 {code:"WH-WIP",nameAr:"مخزن تحت التشغيل",nameEn:"Work In Progress",kind:"work_in_progress",location:"منطقة الإنتاج",active:true,items:18},
 {code:"WH-FG",nameAr:"مخزن المنتج التام",nameEn:"Finished Goods Store",kind:"finished_goods",location:"المبنى الرئيسي",active:true,items:67},
 {code:"WH-BUY",nameAr:"مخزن البضاعة الجاهزة",nameEn:"Purchased Goods Store",kind:"purchased_goods",location:"المعرض",active:true,items:23},
 {code:"WH-OUT",nameAr:"عهدة مصانع خارجية",nameEn:"Subcontractor Custody",kind:"subcontractor",location:"خارج الشركة",active:true,items:8},
 {code:"WH-SCR",nameAr:"مخزن الهالك",nameEn:"Scrap Store",kind:"scrap",location:"منطقة الفرز",active:false,items:5},
];
const text={
 ar:{title:"إدارة المخازن",subtitle:"تعريف مخازن الخامات وتحت التشغيل والمنتج التام والبضاعة المشتراة وعهدة الغير",add:"إضافة مخزن",search:"ابحث بكود أو اسم المخزن...",total:"إجمالي المخازن",active:"مخازن نشطة",items:"أصناف مسجلة",code:"كود المخزن",name:"اسم المخزن",kind:"نوع المخزن",location:"الموقع",status:"الحالة",count:"عدد الأصناف",raw:"خامات",wip:"تحت التشغيل",finished:"منتج تام",purchased:"بضاعة مشتراة",scrap:"هالك",sub:"عهدة لدى الغير",main:"المبنى الرئيسي",production:"منطقة الإنتاج",showroom:"المعرض",external:"خارج الشركة",sorting:"منطقة الفرز",nameAr:"الاسم بالعربية",nameEn:"الاسم بالإنجليزية",create:"حفظ المخزن",cancel:"إلغاء",on:"نشط",off:"موقوف",empty:"لا توجد مخازن مطابقة.",required:"أدخل كود المخزن والاسم العربي.",saved:"تمت إضافة المخزن إلى القائمة التجريبية."},
 en:{title:"Warehouse Management",subtitle:"Define raw material, WIP, finished goods, purchased goods and subcontractor custody stores",add:"Add Warehouse",search:"Search warehouse code or name...",total:"Total Warehouses",active:"Active Warehouses",items:"Registered Items",code:"Warehouse Code",name:"Warehouse Name",kind:"Warehouse Type",location:"Location",status:"Status",count:"Items",raw:"Raw Materials",wip:"Work In Progress",finished:"Finished Goods",purchased:"Purchased Goods",scrap:"Scrap",sub:"Subcontractor Custody",main:"Main Building",production:"Production Area",showroom:"Showroom",external:"Off-site",sorting:"Sorting Area",nameAr:"Arabic Name",nameEn:"English Name",create:"Save Warehouse",cancel:"Cancel",on:"Active",off:"Inactive",empty:"No warehouses match your search.",required:"Enter warehouse code and Arabic name.",saved:"Warehouse added to the sample list."}
};
export default function WarehousesPage({language}:{language:Language}){
 const ar=language==="ar",t=text[language];
 const [rows,setRows]=useState(initial),[query,setQuery]=useState(""),[show,setShow]=useState(false),[error,setError]=useState("");
 const [draft,setDraft]=useState({code:"",nameAr:"",nameEn:"",kind:"raw_materials" as WarehouseKind,location:ar?t.main:"Main Building"});
 const kinds:WarehouseKind[]=["raw_materials","work_in_progress","finished_goods","purchased_goods","subcontractor","scrap"];
 const kindName=(k:WarehouseKind)=>({raw_materials:t.raw,work_in_progress:t.wip,finished_goods:t.finished,purchased_goods:t.purchased,subcontractor:t.sub,scrap:t.scrap})[k];
 const filtered=useMemo(()=>rows.filter(r=>[r.code,r.nameAr,r.nameEn].some(v=>v.toLowerCase().includes(query.trim().toLowerCase()))),[rows,query]);
 const totalItems=rows.reduce((n,r)=>n+r.items,0);
 const locationName=(value:string)=>ar?value:({ "المبنى الرئيسي":"Main Building","منطقة الإنتاج":"Production Area","المعرض":"Showroom","خارج الشركة":"Off-site","منطقة الفرز":"Sorting Area" }[value]||value);
 function submit(e:FormEvent<HTMLFormElement>){e.preventDefault();if(!draft.code.trim()||!draft.nameAr.trim()){setError(t.required);return;}if(rows.some(r=>r.code.toLowerCase()===draft.code.trim().toLowerCase())){setError(ar?"كود المخزن مستخدم بالفعل.":"Warehouse code already exists.");return;}setRows(v=>[{...draft,code:draft.code.trim(),nameAr:draft.nameAr.trim(),nameEn:draft.nameEn.trim(),active:true,items:0},...v]);setDraft({code:"",nameAr:"",nameEn:"",kind:"raw_materials",location:ar?t.main:"Main Building"});setShow(false);setError("");window.alert(t.saved);}
 return <section>
  <div className="module-toolbar"><div><h2>{t.title}</h2><p>{t.subtitle}</p></div><div className="catalog-actions"><div style={{position:"relative",display:"flex",alignItems:"center"}}><Search size={16} style={{position:"absolute",insetInlineStart:11,color:"#8792a5"}}/><input className="catalog-search" style={{paddingInlineStart:34}} value={query} onChange={e=>setQuery(e.target.value)} placeholder={t.search}/></div><button className="catalog-button primary" onClick={()=>{setShow(true);setError("");}}><Plus size={16}/>{t.add}</button></div></div>
  <div className="catalog-summary"><article><span>{t.total}</span><strong>{rows.length}</strong></article><article><span>{t.active}</span><strong>{rows.filter(r=>r.active).length}</strong></article><article><span>{t.items}</span><strong>{totalItems.toLocaleString(ar?"ar-EG":"en-US")}</strong></article></div>
  <div className="warehouse-grid">{filtered.map(w=><article className="warehouse-card" key={w.code}><div className="warehouse-card-head"><strong>{ar?w.nameAr:(w.nameEn||w.nameAr)}</strong><Warehouse size={19} color="#5275c5"/></div><p>{w.code} · {kindName(w.kind)}</p><div className="warehouse-meta"><span><MapPin size={13} style={{verticalAlign:"middle",marginInlineEnd:4}}/>{locationName(w.location)}</span><span className={`warehouse-status ${w.active?"":"inactive"}`}>{w.active?t.on:t.off}</span></div><div className="warehouse-meta"><span><Boxes size={13} style={{verticalAlign:"middle",marginInlineEnd:4}}/>{t.count}</span><strong style={{color:"#26334a"}}>{w.items.toLocaleString(ar?"ar-EG":"en-US")}</strong></div></article>)}</div>
  {filtered.length===0&&<div className="empty-state">{t.empty}</div>}
  {show&&<div className="modal-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget)setShow(false);}}><div className="catalog-modal" role="dialog" aria-modal="true"><div style={{display:"flex",justifyContent:"space-between",alignItems:"center"}}><div><h2>{t.add}</h2><p>{t.subtitle}</p></div><button className="catalog-button" onClick={()=>setShow(false)} aria-label={t.cancel}><X size={17}/></button></div><form onSubmit={submit}><div className="catalog-form">
   <label>{t.code}<input autoFocus value={draft.code} onChange={e=>setDraft({...draft,code:e.target.value})}/></label>
   <label>{t.kind}<select value={draft.kind} onChange={e=>setDraft({...draft,kind:e.target.value as WarehouseKind})}>{kinds.map(k=><option key={k} value={k}>{kindName(k)}</option>)}</select></label>
   <label>{t.nameAr}<input value={draft.nameAr} onChange={e=>setDraft({...draft,nameAr:e.target.value})}/></label>
   <label>{t.nameEn}<input dir="ltr" value={draft.nameEn} onChange={e=>setDraft({...draft,nameEn:e.target.value})}/></label>
   <label className="full">{t.location}<input value={draft.location} onChange={e=>setDraft({...draft,location:e.target.value})}/></label>
  </div>{error&&<div style={{marginTop:12,color:"#b23b46",fontSize:12}}>{error}</div>}<div className="catalog-form-actions"><button type="button" className="catalog-button" onClick={()=>setShow(false)}>{t.cancel}</button><button type="submit" className="catalog-button primary"><Plus size={15}/>{t.create}</button></div></form></div></div>}
 </section>;
}
