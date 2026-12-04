import { useEffect, useState } from "react";
import { Activity, Boxes, Package, Users, RefreshCw, ClipboardList } from "lucide-react";
import type { Language } from "../../i18n";
import { supabase } from "../../lib/supabase";
import { getErpScope, getDatabaseError } from "../../lib/erp";

type DocumentRow={id:string;document_number:string;document_type:string;document_date:string;status:string};
type Stats={products:number;warehouses:number;parties:number;documents:number};
const copy={
 ar:{title:"لوحة التحكم",subtitle:"ملخص مباشر للبيانات المسجلة في قاعدة بيانات الشركة",products:"الأصناف",warehouses:"المخازن",parties:"العملاء والموردون",documents:"المستندات",recent:"أحدث المستندات",number:"رقم المستند",type:"النوع",date:"التاريخ",status:"الحالة",empty:"لا توجد مستندات مسجلة حتى الآن.",loading:"جارٍ تحميل ملخص النظام...",refresh:"تحديث",error:"تعذر تحميل ملخص النظام.",sales:"بيع",sales_order:"أمر بيع",sales_invoice:"فاتورة بيع",purchase:"شراء",purchase_order:"أمر شراء",purchase_invoice:"فاتورة شراء",draft:"مسودة",posted:"مرحل",cancelled:"ملغي",other:"مستند",active:"نشط",notConfigured:"إعداد الاتصال بقاعدة البيانات غير مكتمل."},
 en:{title:"Dashboard",subtitle:"Live summary of records stored in the company database",products:"Items",warehouses:"Warehouses",parties:"Customers & Suppliers",documents:"Documents",recent:"Recent Documents",number:"Document No.",type:"Type",date:"Date",status:"Status",empty:"No documents have been recorded yet.",loading:"Loading system summary...",refresh:"Refresh",error:"Unable to load the dashboard.",sales:"Sales",sales_order:"Sales Order",sales_invoice:"Sales Invoice",purchase:"Purchase",purchase_order:"Purchase Order",purchase_invoice:"Purchase Invoice",draft:"Draft",posted:"Posted",cancelled:"Cancelled",other:"Document",active:"Active",notConfigured:"Database connection is not configured."}
};
export default function DashboardPage({language}:{language:Language}){
 const ar=language==="ar",t=copy[language];
 const [stats,setStats]=useState<Stats>({products:0,warehouses:0,parties:0,documents:0}),[recent,setRecent]=useState<DocumentRow[]>([]),[loading,setLoading]=useState(true),[error,setError]=useState("");
 async function load(){
  if(!supabase){setError(t.notConfigured);setLoading(false);return;}
  setLoading(true);setError("");
  try{
   const scope=await getErpScope();
   const [p,w,pa,d]=await Promise.all([
    supabase.from("products").select("id",{count:"exact",head:true}),
    supabase.from("warehouses").select("id",{count:"exact",head:true}).eq("branch_id",scope.branchId),
    supabase.from("parties").select("id",{count:"exact",head:true}),
    supabase.from("documents").select("id,document_number,document_type,document_date,status",{count:"exact"}).eq("branch_id",scope.branchId).order("document_date",{ascending:false}).limit(8)
   ]);
   if(p.error)throw p.error;if(w.error)throw w.error;if(pa.error)throw pa.error;if(d.error)throw d.error;
   setStats({products:p.count||0,warehouses:w.count||0,parties:pa.count||0,documents:d.count||0});setRecent((d.data||[]) as DocumentRow[]);
  }catch(e){setError(getDatabaseError(e,language));}finally{setLoading(false);}
 }
 useEffect(()=>{void load();},[language]);
 const cards=[{key:"products",value:stats.products,icon:Package},{key:"warehouses",value:stats.warehouses,icon:Boxes},{key:"parties",value:stats.parties,icon:Users},{key:"documents",value:stats.documents,icon:Activity}];
 const documentName=(v:string)=>t[v as keyof typeof t]||t.other;
 const statusName=(v:string)=>t[v as keyof typeof t]||v;
 return <section>
  <div className="page-heading"><div><div className="eyebrow">MS Factory ERP</div><h1>{t.title}</h1><p>{t.subtitle}</p></div><button className="catalog-button" onClick={()=>void load()}><RefreshCw size={15}/>{t.refresh}</button></div>
  {error&&<div className="auth-message error" role="alert">{error}</div>}
  <section className="metrics">{cards.map(({key,value,icon:Icon})=><article className="metric-card" key={key}><div className="metric-top"><span>{t[key as keyof typeof t]}</span><div className="metric-icon"><Icon size={19}/></div></div><strong>{value.toLocaleString(ar?"ar-EG":"en-US")}</strong><small>{t.active}</small></article>)}</section>
  <article className="panel activity-panel"><div className="panel-heading"><div><h2>{t.recent}</h2><p>{t.subtitle}</p></div><ClipboardList size={20}/></div>
   <div className="table-wrap"><table><thead><tr><th>{t.number}</th><th>{t.type}</th><th>{t.date}</th><th>{t.status}</th></tr></thead><tbody>{recent.map(row=><tr key={row.id}><td className="document-number">{row.document_number}</td><td>{documentName(row.document_type)}</td><td>{new Date(row.document_date+"T00:00:00").toLocaleDateString(ar?"ar-EG":"en-GB")}</td><td><span className={`status status-${row.status}`}>{statusName(row.status)}</span></td></tr>)}</tbody></table>{loading&&<div className="empty-state">{t.loading}</div>}{!loading&&recent.length===0&&<div className="empty-state">{t.empty}</div>}</div>
  </article>
 </section>;
}
