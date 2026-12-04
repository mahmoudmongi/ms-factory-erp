import { useEffect, useMemo, useState } from "react";
import { Activity, Boxes, Package, Users, RefreshCw, ClipboardList, BarChart3, ArrowUpRight } from "lucide-react";
import type { Language, TranslationKey } from "../../i18n";
import { supabase } from "../../lib/supabase";
import { getErpScope, getDatabaseError } from "../../lib/erp";

type DocumentRow={id:string;document_number:string;document_type:string;document_date:string;status:string};
type Stats={products:number;warehouses:number;parties:number;documents:number};
type Monthly={label:string;count:number};
const copy={
 ar:{title:"لوحة التحكم",subtitle:"ملخص مباشر للبيانات المسجلة في قاعدة بيانات الشركة",products:"الأصناف",warehouses:"المخازن",parties:"العملاء والموردون",documents:"المستندات",recent:"أحدث المستندات",number:"رقم المستند",type:"النوع",date:"التاريخ",status:"الحالة",empty:"لا توجد مستندات مسجلة حتى الآن.",loading:"جارٍ تحميل ملخص النظام...",refresh:"تحديث",error:"تعذر تحميل ملخص النظام.",sales:"بيع",sales_order:"أمر بيع",sales_invoice:"فاتورة بيع",purchase:"شراء",purchase_order:"أمر شراء",purchase_invoice:"فاتورة شراء",draft:"مسودة",posted:"مرحل",cancelled:"ملغي",other:"مستند",active:"مسجل",notConfigured:"إعداد الاتصال بقاعدة البيانات غير مكتمل.",analytics:"مركز التحليلات",trend:"حركة المستندات خلال آخر 6 أشهر",volume:"عدد المستندات",open:"فتح التفاصيل",noChart:"لا توجد بيانات كافية لعرض الرسم البياني.",period:"آخر 6 أشهر"},
 en:{title:"Dashboard",subtitle:"Live summary of records stored in the company database",products:"Items",warehouses:"Warehouses",parties:"Customers & Suppliers",documents:"Documents",recent:"Recent Documents",number:"Document No.",type:"Type",date:"Date",status:"Status",empty:"No documents have been recorded yet.",loading:"Loading system summary...",refresh:"Refresh",error:"Unable to load the dashboard.",sales:"Sales",sales_order:"Sales Order",sales_invoice:"Sales Invoice",purchase:"Purchase",purchase_order:"Purchase Order",purchase_invoice:"Purchase Invoice",draft:"Draft",posted:"Posted",cancelled:"Cancelled",other:"Document",active:"Recorded",notConfigured:"Database connection is not configured.",analytics:"Analytics Center",trend:"Document activity over the last 6 months",volume:"Documents",open:"Open details",noChart:"Not enough data to display this chart.",period:"Last 6 months"}
};
export default function DashboardPage({language,onNavigate,widgetKeys}:{language:Language;onNavigate?:(key:TranslationKey)=>void;widgetKeys?:string[]}){
 const ar=language==="ar",t=copy[language];
 const [stats,setStats]=useState<Stats>({products:0,warehouses:0,parties:0,documents:0}),[recent,setRecent]=useState<DocumentRow[]>([]),[trendRows,setTrendRows]=useState<{document_date:string}[]>([]),[loading,setLoading]=useState(true),[error,setError]=useState(""),[view,setView]=useState<"overview"|"analytics">("overview");
 async function load(){
  if(!supabase){setError(t.notConfigured);setLoading(false);return;}
  setLoading(true);setError("");
  try{
   const scope=await getErpScope();
   const since=new Date();since.setMonth(since.getMonth()-5);since.setDate(1);
   const sinceDate=`${since.getFullYear()}-${String(since.getMonth()+1).padStart(2,"0")}-01`;
   const [p,w,pa,d,tr]=await Promise.all([
    supabase.from("products").select("id",{count:"exact",head:true}),
    supabase.from("warehouses").select("id",{count:"exact",head:true}).eq("branch_id",scope.branchId),
    supabase.from("parties").select("id",{count:"exact",head:true}),
    supabase.from("documents").select("id,document_number,document_type,document_date,status",{count:"exact"}).eq("branch_id",scope.branchId).order("document_date",{ascending:false}).limit(8),
    supabase.from("documents").select("document_date").eq("branch_id",scope.branchId).gte("document_date",sinceDate).order("document_date",{ascending:true}).limit(5000)
   ]);
   for(const x of [p,w,pa,d,tr])if(x.error)throw x.error;
   setStats({products:p.count||0,warehouses:w.count||0,parties:pa.count||0,documents:d.count||0});
   setRecent((d.data||[]) as DocumentRow[]);setTrendRows((tr.data||[]) as {document_date:string}[]);
  }catch(e){setError(getDatabaseError(e,language));}finally{setLoading(false);}
 }
 useEffect(()=>{void load();},[language]);
 const monthly=useMemo<Monthly[]>(()=>{
  const months:Monthly[]=[];const now=new Date();
  for(let i=5;i>=0;i--){const d=new Date(now.getFullYear(),now.getMonth()-i,1);const key=`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}`;const count=trendRows.filter(r=>r.document_date.slice(0,7)===key).length;months.push({label:d.toLocaleDateString(ar?"ar-EG":"en-GB",{month:"short"}),count});}
  return months;
 },[trendRows,ar]);
 const maxMonthly=Math.max(1,...monthly.map(m=>m.count));
 const cards=[{key:"products",value:stats.products,icon:Package,dest:"products" as TranslationKey},{key:"warehouses",value:stats.warehouses,icon:Boxes,dest:"warehouses" as TranslationKey},{key:"parties",value:stats.parties,icon:Users,dest:"parties" as TranslationKey},{key:"documents",value:stats.documents,icon:Activity,dest:"reports" as TranslationKey}];
 const visibleCards=cards.filter(card=>widgetKeys?widgetKeys.includes(card.key):true).sort((a,b)=>(widgetKeys||[]).indexOf(a.key)-(widgetKeys||[]).indexOf(b.key));
 const documentName=(v:string)=>t[v as keyof typeof t]||t.other,statusName=(v:string)=>t[v as keyof typeof t]||v;
 return <section>
  <div className="page-heading"><div><div className="eyebrow">MS Factory ERP</div><h1>{t.title}</h1><p>{t.subtitle}</p></div><div className="dashboard-actions"><div className="dashboard-tabs"><button className={view==="overview"?"selected":""} onClick={()=>setView("overview")}>{t.title}</button><button className={view==="analytics"?"selected":""} onClick={()=>setView("analytics")}><BarChart3 size={15}/>{t.analytics}</button></div><button className="catalog-button" onClick={()=>void load()} disabled={loading}><RefreshCw size={15}/>{t.refresh}</button></div></div>
  {error&&<div className="auth-message error" role="alert">{error}</div>}
  {view==="overview"?<>
   <section className="metrics">{visibleCards.map(({key,value,icon:Icon,dest})=><button type="button" className="metric-card metric-card-clickable" key={key} onClick={()=>onNavigate?.(dest)}><div className="metric-top"><span>{t[key as keyof typeof t]}</span><div className="metric-icon"><Icon size={19}/></div></div><strong>{value.toLocaleString(ar?"ar-EG":"en-US")}</strong><small>{t.open}<ArrowUpRight size={12}/></small></button>)}</section>
   <article className="panel activity-panel"><div className="panel-heading"><div><h2>{t.recent}</h2><p>{t.subtitle}</p></div><ClipboardList size={20}/></div>
    <div className="table-wrap"><table><thead><tr><th>{t.number}</th><th>{t.type}</th><th>{t.date}</th><th>{t.status}</th></tr></thead><tbody>{recent.map(row=><tr key={row.id}><td className="document-number">{row.document_number}</td><td>{documentName(row.document_type)}</td><td>{new Date(row.document_date+"T00:00:00").toLocaleDateString("en-GB")}</td><td><span className={`status status-${row.status}`}>{statusName(row.status)}</span></td></tr>)}</tbody></table>{loading&&<div className="empty-state">{t.loading}</div>}{!loading&&recent.length===0&&<div className="empty-state">{t.empty}</div>}</div>
   </article>
  </>:<div className="analytics-grid">
    <article className="panel analytics-panel"><div className="panel-heading"><div><h2>{t.trend}</h2><p>{t.period}</p></div><BarChart3 size={20}/></div>
      {trendRows.length===0?<div className="empty-state">{t.noChart}</div>:<div className="bar-chart" role="img" aria-label={t.trend}>{monthly.map((m,i)=><div className="bar-column" key={i}><strong>{m.count.toLocaleString(ar?"ar-EG":"en-US")}</strong><div className="bar-track"><span style={{height:`${Math.max(m.count?8:0,m.count/maxMonthly*100)}%`}}/></div><small>{m.label}</small></div>)}</div>}
      <div className="analytics-footnote">{t.volume}: <strong>{trendRows.length.toLocaleString(ar?"ar-EG":"en-US")}</strong></div>
    </article>
   </div>}
 </section>;
}
