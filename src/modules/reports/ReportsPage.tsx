import { useState } from "react";
import { ChartNoAxesCombined, Printer, FileSpreadsheet } from "lucide-react";
import type { Language } from "../../i18n";

type Report="sales"|"purchases"|"inventory"|"production"|"subcontracting"|"trialBalance";
const words={
 ar:{title:"التقارير",subtitle:"تقارير تشغيلية ومالية لمتابعة الأداء والمخزون والتصنيع والحسابات",sales:"المبيعات",purchases:"المشتريات",inventory:"المخزون",production:"التصنيع الداخلي",subcontracting:"التصنيع لدى الغير",trialBalance:"ميزان المراجعة",period:"الفترة",from:"من تاريخ",to:"إلى تاريخ",branch:"الفرع",metric1:"إجمالي القيمة",metric2:"عدد المستندات",metric3:"متوسط المستند",metric4:"قيمة الفترة السابقة",document:"المستند",date:"التاريخ",party:"الطرف",amount:"القيمة",status:"الحالة",item:"الصنف",warehouse:"المخزن",quantity:"الكمية",planned:"المخطط",actual:"الفعلي",variance:"الفرق",account:"الحساب",debit:"مدين",credit:"دائن",print:"طباعة التقرير",export:"تصدير",demo:"هذه التقارير تعرض بيانات تجريبية فقط. التقارير المالية الفعلية ستعتمد على القيود المرحلة وحركات المخزون المعتمدة بعد ربط قاعدة البيانات."},
 en:{title:"Reports",subtitle:"Operational and financial reports for sales, stock, manufacturing and accounting",sales:"Sales",purchases:"Purchases",inventory:"Inventory",production:"In-house Production",subcontracting:"Subcontracting",trialBalance:"Trial Balance",period:"Period",from:"From Date",to:"To Date",branch:"Branch",metric1:"Total Value",metric2:"Documents",metric3:"Average Document",metric4:"Previous Period",document:"Document",date:"Date",party:"Party",amount:"Amount",status:"Status",item:"Item",warehouse:"Warehouse",quantity:"Quantity",planned:"Planned",actual:"Actual",variance:"Variance",account:"Account",debit:"Debit",credit:"Credit",print:"Print Report",export:"Export",demo:"These reports display sample data only. Actual financial reports will be calculated from posted journals and approved stock movements after database integration."}
};
const sales=[["SI-0142","2026-12-04","Al Amal Garments","15,600"],["SI-0138","2026-12-03","United Trading","16,300"]];
const purchases=[["PI-0107","2026-12-04","Al Nour Spinning","47,500"],["PO-0102","2026-12-02","United Trading","12,000"]];
const stock=[["FAB-001","Melton Fabric","Raw Materials","1,250"],["FAB-002","Lycra Fabric","Raw Materials","85"],["FG-102","Men's Black Tracksuit","Finished Goods","74"],["BUY-021","Ready-made White T-shirt","Purchased Goods","0"]];
const production=[["MO-0088","Men's Black Tracksuit","100","62","62%"],["MO-0087","Grey Sweatshirt","80","80","100%"]];
const outsourcing=[["OS-0021","Al Etqan Workshop","200","150","120","20","10","100"],["OS-0020","Al Etqan Workshop","120","190","180","8","2","120"]];
const trial=[{code:"1010",ar:"الخزينة",en:"Cash",debit:"500,000",credit:"0"},{code:"1020",ar:"البنوك",en:"Banks",debit:"670,000",credit:"0"},{code:"1100",ar:"العملاء",en:"Accounts Receivable",debit:"86,400",credit:"0"},{code:"2000",ar:"الموردون",en:"Accounts Payable",debit:"0",credit:"92,000"},{code:"3000",ar:"رأس المال",en:"Capital",debit:"0",credit:"500,000"},{code:"3900",ar:"أرصدة افتتاحية",en:"Opening Balances",debit:"0",credit:"431,100"},{code:"4000",ar:"إيرادات المبيعات",en:"Sales Revenue",debit:"0",credit:"245,800"},{code:"6000",ar:"مصروفات تشغيل",en:"Operating Expenses",debit:"12,500",credit:"0"}];
export default function ReportsPage({language}:{language:Language}){
 const ar=language==="ar",t=words[language];
 const [report,setReport]=useState<Report>("sales"),[from,setFrom]=useState("2026-12-01"),[to,setTo]=useState("2026-12-31");
 const tabs:Report[]=["sales","purchases","inventory","production","subcontracting","trialBalance"];
 const heading=t[report];
 const total=report==="sales"?"31,900":report==="purchases"?"59,500":report==="inventory"?"4,631":report==="production"?"180":report==="subcontracting"?"320":"1,268,900";
 const docs=report==="sales"||report==="purchases"?2:report==="inventory"?4:report==="production"?2:report==="subcontracting"?2:7;
 return <section>
  <div className="module-toolbar"><div><h2>{t.title}</h2><p>{t.subtitle}</p></div><div className="catalog-actions"><button className="catalog-button" onClick={()=>window.print()}><Printer size={15}/>{t.print}</button><button className="catalog-button" onClick={()=>window.alert(ar?"سيتم تفعيل التصدير بعد ربط التقارير بالبيانات الفعلية.":"Export will be enabled after reports are connected to live data.")}><FileSpreadsheet size={15}/>{t.export}</button></div></div>
  <div className="report-filters"><label>{t.from}<input type="date" value={from} onChange={e=>setFrom(e.target.value)}/></label><label>{t.to}<input type="date" value={to} onChange={e=>setTo(e.target.value)}/></label><label>{t.branch}<select><option>{ar?"الفرع الرئيسي":"Main Branch"}</option></select></label></div>
  <div className="inventory-tabs report-tabs">{tabs.map(v=><button key={v} className={report===v?"selected":""} onClick={()=>setReport(v)}>{t[v]}</button>)}</div>
  <div className="module-toolbar"><div><h2>{heading}</h2><p>{from} — {to}</p></div><ChartNoAxesCombined size={21} color="#7e8ba2"/></div>
  <div className="catalog-summary"><article><span>{t.metric1}</span><strong>{total} {ar?"ج.م":"EGP"}</strong></article><article><span>{t.metric2}</span><strong>{docs}</strong></article><article><span>{t.metric3}</span><strong>{report==="inventory"?"—":report==="trialBalance"?"—":"15,950"}</strong></article></div>
  <div className="panel catalog-table-panel"><div className="table-wrap">
   {(report==="sales"||report==="purchases")&&<table><thead><tr><th>{t.document}</th><th>{t.date}</th><th>{t.party}</th><th>{t.amount}</th></tr></thead><tbody>{(report==="sales"?sales:purchases).map(r=><tr key={r[0]}><td className="document-number">{r[0]}</td><td>{r[1]}</td><td>{r[2]}</td><td>{r[3]} EGP</td></tr>)}</tbody></table>}
   {report==="inventory"&&<table><thead><tr><th>{t.item}</th><th>{t.warehouse}</th><th>{t.quantity}</th></tr></thead><tbody>{stock.map(r=><tr key={r[0]}><td>{r[0]} · {r[1]}</td><td>{r[2]}</td><td>{r[3]}</td></tr>)}</tbody></table>}
   {report==="production"&&<table><thead><tr><th>{t.document}</th><th>{t.item}</th><th>{t.planned}</th><th>{t.actual}</th><th>{t.variance}</th></tr></thead><tbody>{production.map(r=><tr key={r[0]}><td className="document-number">{r[0]}</td><td>{r[1]}</td><td>{r[2]}</td><td>{r[3]}</td><td>{r[4]}</td></tr>)}</tbody></table>}
   {report==="subcontracting"&&<table><thead><tr><th>{t.document}</th><th>{t.party}</th><th>{t.planned}</th><th>{ar?"مسلم":"Sent"}</th><th>{ar?"مستهلك":"Consumed"}</th><th>{ar?"مرتجع":"Returned"}</th><th>{ar?"هالك":"Waste"}</th><th>{ar?"مستلم":"Received"}</th></tr></thead><tbody>{outsourcing.map(r=><tr key={r[0]}><td className="document-number">{r[0]}</td><td>{r[1]}</td><td>{r[2]}</td><td>{r[3]}</td><td>{r[4]}</td><td>{r[5]}</td><td>{r[6]}</td><td>{r[7]}</td></tr>)}</tbody></table>}
   {report==="trialBalance"&&<table><thead><tr><th>{t.account}</th><th>{t.item}</th><th>{t.debit}</th><th>{t.credit}</th></tr></thead><tbody>{trial.map(r=><tr key={r.code}><td className="document-number">{r.code}</td><td>{ar?r.ar:r.en}</td><td>{r.debit}</td><td>{r.credit}</td></tr>)}</tbody><tfoot><tr><th colSpan={2}>{ar?"الإجمالي":"Total"}</th><th>1,268,900</th><th>1,268,900</th></tr></tfoot></table>}
  </div></div>
  <div className="notice"><span className="notice-dot"/>{t.demo}</div>
 </section>;
}
