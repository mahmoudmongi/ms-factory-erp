import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Plus, RefreshCw, Factory, PackageCheck, ClipboardCheck, Hammer } from "lucide-react";
import type { Language } from "../../i18n";
import type { Json, Tables } from "../../lib/database.types";
import { supabase } from "../../lib/supabase";
import { getErpScope, getDatabaseError } from "../../lib/erp";

type Product=Pick<Tables<"products">,"id"|"sku"|"name_ar"|"name_en"|"product_kind"|"base_unit">;
type Warehouse=Pick<Tables<"warehouses">,"id"|"code"|"name_ar"|"name_en">;
type Party=Pick<Tables<"parties">,"id"|"party_code"|"name_ar"|"name_en"|"party_kind">;
type Job=Pick<Tables<"subcontract_jobs">,"id"|"job_number"|"subcontractor_id"|"product_id"|"planned_quantity"|"received_quantity"|"status"|"expected_return_date">;
type Material=Pick<Tables<"subcontract_job_materials">,"id"|"subcontract_job_id"|"material_product_id"|"unit_code"|"planned_quantity"|"sent_quantity"|"consumed_quantity"|"returned_quantity"|"waste_quantity"|"unit_cost">;
type Receipt=Pick<Tables<"subcontract_job_receipts">,"id"|"subcontract_job_id"|"received_quantity"|"accepted_quantity"|"rejected_quantity"|"unit_cost"|"receipt_date">;
type Cost=Pick<Tables<"subcontract_job_costs">,"id"|"subcontract_job_id"|"cost_type"|"description"|"amount"|"currency_code"|"exchange_rate">;
type DraftLine={material_product_id:string;quantity:string};
type UsageLine={material_id:string;name:string;unit:string;remaining:number;consumed_quantity:string;returned_quantity:string;waste_quantity:string;warehouse_id:string};
type Modal="create"|"dispatch"|"usage"|"cost"|"receive"|null;

const copy={
 ar:{title:"التصنيع لدى الغير",subtitle:"إرسال الخامات للمصنع المتعاقد، متابعة الاستهلاك والمرتجع والهالك، ثم استلام الإنتاج بالتكلفة.",new:"أمر تعهيد جديد",number:"رقم الأمر",factory:"المصنع المتعاقد",product:"المنتج التام",planned:"الكمية المخططة",received:"المستلم",status:"الحالة",draft:"مسودة",progress:"جارٍ التصنيع",ready:"جاهز للاستلام",completed:"مكتمل",materials:"الخامات",material:"الخامة",qty:"الكمية",addMaterial:"إضافة خامة",warehouse:"المخزن",dispatch:"إرسال الخامات",usage:"تسجيل الاستهلاك",consumed:"مستهلك",returned:"مرتجع",waste:"هالك",cost:"إضافة تكلفة",costType:"نوع التكلفة",description:"البيان",amount:"القيمة",currency:"العملة",rate:"سعر الصرف",date:"التاريخ",receive:"استلام الإنتاج",accepted:"المقبول",rejected:"المرفوض",due:"تاريخ العودة المتوقع",save:"حفظ",cancel:"إلغاء",refresh:"تحديث",loading:"جارٍ التحميل…",empty:"لا توجد أوامر تعهيد.",required:"أكمل البيانات المطلوبة.",saved:"تم إنشاء أمر التعهيد.",dispatched:"تم إرسال الخامات وتسجيل خروج المخزون.",usageSaved:"تم تسجيل الاستهلاك والمرتجع والهالك.",costSaved:"تم تسجيل تكلفة التصنيع لدى الغير.",receivedMsg:"تم استلام الإنتاج المقبول وإضافته للمخزون بالتكلفة المحسوبة.",actions:"الإجراءات",search:"ابحث برقم الأمر أو المصنع...",costNote:"لا يتم استلام المنتج إلا بعد تسوية كامل الخامات المرسلة. الاستلام الحالي نهائي لكل الكمية المخططة.",progressLabel:"الإنجاز"},
 en:{title:"Subcontract Manufacturing",subtitle:"Dispatch materials to the contractor, record consumption, returns and waste, then receive output at calculated cost.",new:"New Subcontract Job",number:"Job No.",factory:"Contract Manufacturer",product:"Finished Product",planned:"Planned Qty",received:"Received",status:"Status",draft:"Draft",progress:"In Production",ready:"Ready to Receive",completed:"Completed",materials:"Materials",material:"Material",qty:"Quantity",addMaterial:"Add Material",warehouse:"Warehouse",dispatch:"Dispatch Materials",usage:"Record Usage",consumed:"Consumed",returned:"Returned",waste:"Waste",cost:"Add Cost",costType:"Cost Type",description:"Description",amount:"Amount",currency:"Currency",rate:"Exchange Rate",date:"Date",receive:"Receive Output",accepted:"Accepted",rejected:"Rejected",due:"Expected Return",save:"Save",cancel:"Cancel",refresh:"Refresh",loading:"Loading…",empty:"No subcontract jobs found.",required:"Complete the required fields.",saved:"Subcontract job created.",dispatched:"Materials dispatched and stock issue recorded.",usageSaved:"Consumption, returns and waste recorded.",costSaved:"Subcontract cost recorded.",receivedMsg:"Accepted subcontract output received into inventory at calculated cost.",actions:"Actions",search:"Search job number or contractor...",costNote:"Output can be received only after all dispatched materials are reconciled. This receipt closes the full planned quantity.",progressLabel:"Progress"}
};

export default function SubcontractingPage({language}:{language:Language}){
 const ar=language==="ar",t=copy[language];
 const [jobs,setJobs]=useState<Job[]>([]),[products,setProducts]=useState<Product[]>([]),[parties,setParties]=useState<Party[]>([]),[warehouses,setWarehouses]=useState<Warehouse[]>([]);
 const [materials,setMaterials]=useState<Material[]>([]),[receipts,setReceipts]=useState<Receipt[]>([]),[costs,setCosts]=useState<Cost[]>([]);
 const [query,setQuery]=useState(""),[loading,setLoading]=useState(true),[saving,setSaving]=useState(false),[actionId,setActionId]=useState("");
 const [error,setError]=useState(""),[notice,setNotice]=useState(""),[modal,setModal]=useState<Modal>(null),[activeJob,setActiveJob]=useState("");
 const [draft,setDraft]=useState({job_number:"",subcontractor_id:"",product_id:"",planned_quantity:"1",expected_return_date:""});
 const [draftLines,setDraftLines]=useState<DraftLine[]>([{material_product_id:"",quantity:"1"}]);
 const [warehouseId,setWarehouseId]=useState("");
 const [usageDraft,setUsageDraft]=useState<UsageLine[]>([]);
 const [costDraft,setCostDraft]=useState({cost_type:"labor",description:"",amount:"",currency_code:"EGP",exchange_rate:"1",cost_date:new Date().toISOString().slice(0,10)});
 const [receiveDraft,setReceiveDraft]=useState({received_quantity:"",accepted_quantity:"",rejected_quantity:"0",receipt_date:new Date().toISOString().slice(0,10)});

 async function load(){
  if(!supabase){setLoading(false);setError("Supabase is not configured.");return;}
  setLoading(true);setError("");
  try{
   const scope=await getErpScope();
   const [j,p,pa,w]=await Promise.all([
    supabase.from("subcontract_jobs").select("id,job_number,subcontractor_id,product_id,planned_quantity,received_quantity,status,expected_return_date").eq("branch_id",scope.branchId).order("created_at",{ascending:false}).limit(300),
    supabase.from("products").select("id,sku,name_ar,name_en,product_kind,base_unit").eq("organization_id",scope.organizationId).eq("is_active",true).order("sku"),
    supabase.from("parties").select("id,party_code,name_ar,name_en,party_kind").eq("organization_id",scope.organizationId).eq("is_active",true),
    supabase.from("warehouses").select("id,code,name_ar,name_en").eq("branch_id",scope.branchId).eq("is_active",true).order("code")
   ]);
   if(j.error)throw j.error;if(p.error)throw p.error;if(pa.error)throw pa.error;if(w.error)throw w.error;
   const jobRows=(j.data||[]) as Job[],ids=jobRows.map(x=>x.id);
   const [m,r,c]=await Promise.all([
    ids.length?supabase.from("subcontract_job_materials").select("id,subcontract_job_id,material_product_id,unit_code,planned_quantity,sent_quantity,consumed_quantity,returned_quantity,waste_quantity,unit_cost").in("subcontract_job_id",ids):{data:[],error:null},
    ids.length?supabase.from("subcontract_job_receipts").select("id,subcontract_job_id,received_quantity,accepted_quantity,rejected_quantity,unit_cost,receipt_date").in("subcontract_job_id",ids):{data:[],error:null},
    ids.length?supabase.from("subcontract_job_costs").select("id,subcontract_job_id,cost_type,description,amount,currency_code,exchange_rate").in("subcontract_job_id",ids):{data:[],error:null}
   ]);
   if(m.error)throw m.error;if(r.error)throw r.error;if(c.error)throw c.error;
   setJobs(jobRows);setProducts((p.data||[]) as Product[]);setParties((pa.data||[]) as Party[]);setWarehouses((w.data||[]) as Warehouse[]);
   setMaterials((m.data||[]) as Material[]);setReceipts((r.data||[]) as Receipt[]);setCosts((c.data||[]) as Cost[]);
  }catch(e){setError(getDatabaseError(e,language));}finally{setLoading(false);}
 }
 useEffect(()=>{void load();},[language]);
 const productName=(id:string)=>{const p=products.find(x=>x.id===id);return p?(ar?p.name_ar:(p.name_en||p.name_ar)):id.slice(0,8);};
 const partyName=(id:string)=>{const p=parties.find(x=>x.id===id);return p?(ar?p.name_ar:(p.name_en||p.name_ar)):id.slice(0,8);};
 const warehouseName=(id:string)=>{const w=warehouses.find(x=>x.id===id);return w?(ar?w.name_ar:(w.name_en||w.name_ar)):id;};
 const filtered=useMemo(()=>jobs.filter(j=>[j.job_number,partyName(j.subcontractor_id)].some(x=>x.toLowerCase().includes(query.toLowerCase()))),[jobs,query,parties]);
 const jobMaterials=(id:string)=>materials.filter(x=>x.subcontract_job_id===id);
 const jobReceipts=(id:string)=>receipts.filter(x=>x.subcontract_job_id===id);
 const statusText=(s:string)=>s==="draft"?t.draft:s==="in_progress"?t.progress:s==="ready_to_receive"?t.ready:s==="completed"?t.completed:s;

 function openCreate(){setDraft({job_number:"SC-"+new Date().getFullYear()+"-"+String(jobs.length+1).padStart(4,"0"),subcontractor_id:"",product_id:"",planned_quantity:"1",expected_return_date:""});setDraftLines([{material_product_id:"",quantity:"1"}]);setError("");setModal("create");}
 async function createJob(e:FormEvent<HTMLFormElement>){
  e.preventDefault();if(!supabase)return;
  const lines=draftLines.filter(x=>x.material_product_id&&Number(x.quantity)>0);
  if(!draft.job_number||!draft.subcontractor_id||!draft.product_id||Number(draft.planned_quantity)<=0||!lines.length){setError(t.required);return;}
  setSaving(true);setError("");
  try{const scope=await getErpScope();const {error}=await supabase.rpc("create_subcontract_job",{p_organization_id:scope.organizationId,p_branch_id:scope.branchId,p_job_number:draft.job_number,p_subcontractor_id:draft.subcontractor_id,p_product_id:draft.product_id,p_planned_quantity:Number(draft.planned_quantity),p_expected_return_date:draft.expected_return_date||null,p_materials:lines.map(x=>({material_product_id:x.material_product_id,quantity:Number(x.quantity)})) as Json});if(error)throw error;setModal(null);setNotice(t.saved);await load();}
  catch(e){setError(getDatabaseError(e,language));}finally{setSaving(false);}
 }
 async function action(id:string,kind:"dispatch"|"usage"|"cost"|"receive"){
  setActiveJob(id);setError("");setNotice("");
  if(kind==="dispatch"){setWarehouseId(warehouses[0]?.id||"");setModal("dispatch");return;}
  if(kind==="usage"){setUsageDraft(jobMaterials(id).map(m=>({material_id:m.id,name:productName(m.material_product_id),unit:m.unit_code,remaining:Math.max(0,Number(m.sent_quantity)-Number(m.consumed_quantity)-Number(m.returned_quantity)-Number(m.waste_quantity)),consumed_quantity:"",returned_quantity:"",waste_quantity:"",warehouse_id:warehouses[0]?.id||""})));setModal("usage");return;}
  if(kind==="cost"){setCostDraft({cost_type:"labor",description:"",amount:"",currency_code:"EGP",exchange_rate:"1",cost_date:new Date().toISOString().slice(0,10)});setModal("cost");return;}
  const job=jobs.find(x=>x.id===id);setReceiveDraft({received_quantity:String(job?.planned_quantity||""),accepted_quantity:String(job?.planned_quantity||""),rejected_quantity:"0",receipt_date:new Date().toISOString().slice(0,10)});setWarehouseId(warehouses[0]?.id||"");setModal("receive");
 }
 async function dispatch(e:FormEvent<HTMLFormElement>){
  e.preventDefault();if(!supabase||!warehouseId){setError(t.required);return;}setSaving(true);setError("");
  try{const {error}=await supabase.rpc("dispatch_subcontract_materials",{p_job_id:activeJob,p_warehouse_id:warehouseId});if(error)throw error;setModal(null);setNotice(t.dispatched);await load();}
  catch(e){setError(getDatabaseError(e,language));}finally{setSaving(false);}
 }
 async function saveUsage(e:FormEvent<HTMLFormElement>){
  e.preventDefault();if(!supabase)return;
  const lines=usageDraft.filter(x=>Number(x.consumed_quantity||0)+Number(x.returned_quantity||0)+Number(x.waste_quantity||0)>0)
   .map(x=>({material_id:x.material_id,consumed_quantity:Number(x.consumed_quantity||0),returned_quantity:Number(x.returned_quantity||0),waste_quantity:Number(x.waste_quantity||0),warehouse_id:x.warehouse_id}));
  if(!lines.length){setError(t.required);return;}setSaving(true);setError("");
  try{const {error}=await supabase.rpc("record_subcontract_material_usage",{p_job_id:activeJob,p_lines:lines as Json});if(error)throw error;setModal(null);setNotice(t.usageSaved);await load();}
  catch(e){setError(getDatabaseError(e,language));}finally{setSaving(false);}
 }
 async function saveCost(e:FormEvent<HTMLFormElement>){
  e.preventDefault();if(!supabase||Number(costDraft.amount)<=0){setError(t.required);return;}setSaving(true);setError("");
  try{const {error}=await supabase.rpc("add_subcontract_job_cost",{p_job_id:activeJob,p_cost_type:costDraft.cost_type,p_description:costDraft.description,p_amount:Number(costDraft.amount),p_currency_code:costDraft.currency_code,p_exchange_rate:Number(costDraft.exchange_rate),p_cost_date:costDraft.cost_date});if(error)throw error;setModal(null);setNotice(t.costSaved);await load();}
  catch(e){setError(getDatabaseError(e,language));}finally{setSaving(false);}
 }
 async function receive(e:FormEvent<HTMLFormElement>){
  e.preventDefault();if(!supabase||!warehouseId){setError(t.required);return;}setSaving(true);setError("");
  try{const {error}=await supabase.rpc("receive_subcontract_output",{p_job_id:activeJob,p_warehouse_id:warehouseId,p_received_quantity:Number(receiveDraft.received_quantity),p_accepted_quantity:Number(receiveDraft.accepted_quantity),p_rejected_quantity:Number(receiveDraft.rejected_quantity),p_receipt_date:receiveDraft.receipt_date,p_notes:null});if(error)throw error;setModal(null);setNotice(t.receivedMsg);await load();}
  catch(e){setError(getDatabaseError(e,language));}finally{setSaving(false);}
 }

 return <section>
  <div className="module-toolbar"><div><h2>{t.title}</h2><p>{t.subtitle}</p></div><div className="catalog-actions"><button className="catalog-button" onClick={()=>void load()}><RefreshCw size={15}/>{t.refresh}</button><button className="catalog-button primary" onClick={openCreate}><Plus size={15}/>{t.new}</button></div></div>
  <div className="catalog-summary"><article><span>{t.title}</span><strong>{jobs.length}</strong></article><article><span>{t.progress}</span><strong>{jobs.filter(x=>x.status==="in_progress").length}</strong></article><article><span>{t.completed}</span><strong>{jobs.filter(x=>x.status==="completed").length}</strong></article></div>
  {notice&&<div className="auth-message success">{notice}</div>}{error&&<div className="auth-message error" role="alert">{error}</div>}
  <div className="module-toolbar"><div><h2>{t.title}</h2></div><input className="catalog-search" value={query} onChange={e=>setQuery(e.target.value)} placeholder={t.search}/></div>
  <div className="panel catalog-table-panel"><div className="table-wrap"><table><thead><tr><th>{t.number}</th><th>{t.factory}</th><th>{t.product}</th><th>{t.planned}</th><th>{t.received}</th><th>{t.due}</th><th>{t.status}</th><th>{t.actions}</th></tr></thead><tbody>{filtered.map(j=>{const mats=jobMaterials(j.id),receipt=jobReceipts(j.id)[0];const remaining=mats.some(m=>Number(m.sent_quantity)<Number(m.planned_quantity));return <tr key={j.id}><td className="document-number">{j.job_number}</td><td>{partyName(j.subcontractor_id)}</td><td>{productName(j.product_id)}</td><td>{Number(j.planned_quantity).toLocaleString(ar?"ar-EG":"en-US")}</td><td>{Number(j.received_quantity).toLocaleString(ar?"ar-EG":"en-US")}</td><td>{j.expected_return_date||"—"}</td><td><span className={"status "+(j.status==="completed"?"status-completed":"status-open")}>{statusText(j.status)}</span></td><td><div className="catalog-actions">{["draft","in_progress"].includes(j.status)&&remaining&&<button className="catalog-button primary" onClick={()=>void action(j.id,"dispatch")}><PackageCheck size={14}/>{t.dispatch}</button>}{j.status==="in_progress"&&<button className="catalog-button" onClick={()=>void action(j.id,"usage")}><ClipboardCheck size={14}/>{t.usage}</button>}{["in_progress","ready_to_receive"].includes(j.status)&&<button className="catalog-button" onClick={()=>void action(j.id,"cost")}><Plus size={14}/>{t.cost}</button>}{j.status==="ready_to_receive"&&<button className="catalog-button primary" onClick={()=>void action(j.id,"receive")}><Hammer size={14}/>{t.receive}</button>}</div><div className="caption">{t.materials}: {mats.length} · {t.received}: {receipt?.accepted_quantity??"—"}</div></td></tr>;})}</tbody></table>{loading&&<div className="empty-state">{t.loading}</div>}{!loading&&!filtered.length&&<div className="empty-state">{t.empty}</div>}</div></div>
  <div className="notice"><span className="notice-dot"/>{t.costNote}</div>

  {modal==="create"&&<div className="modal-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget)setModal(null);}}><div className="catalog-modal wide" role="dialog" aria-modal="true"><h2>{t.new}</h2><form onSubmit={createJob}><div className="catalog-form"><label>{t.number}<input value={draft.job_number} onChange={e=>setDraft({...draft,job_number:e.target.value})} required/></label><label>{t.planned}<input type="number" min="0.0001" step="0.0001" value={draft.planned_quantity} onChange={e=>setDraft({...draft,planned_quantity:e.target.value})} required/></label><label className="full">{t.factory}<select value={draft.subcontractor_id} onChange={e=>setDraft({...draft,subcontractor_id:e.target.value})} required><option value="">—</option>{parties.filter(p=>["subcontractor","supplier","both"].includes(p.party_kind)).map(p=><option key={p.id} value={p.id}>{p.party_code} · {ar?p.name_ar:(p.name_en||p.name_ar)}</option>)}</select></label><label className="full">{t.product}<select value={draft.product_id} onChange={e=>setDraft({...draft,product_id:e.target.value})} required><option value="">—</option>{products.filter(p=>p.product_kind==="finished_good").map(p=><option key={p.id} value={p.id}>{p.sku} · {productName(p.id)}</option>)}</select></label><label>{t.due}<input type="date" value={draft.expected_return_date} onChange={e=>setDraft({...draft,expected_return_date:e.target.value})}/></label></div>{draftLines.map((line,i)=><div className="catalog-form" key={i}><label>{t.material}<select value={line.material_product_id} onChange={e=>setDraftLines(v=>v.map((x,j)=>i===j?{...x,material_product_id:e.target.value}:x))} required><option value="">—</option>{products.filter(p=>p.product_kind!=="finished_good").map(p=><option key={p.id} value={p.id}>{p.sku} · {productName(p.id)}</option>)}</select></label><label>{t.qty}<input type="number" min="0.0001" step="0.0001" value={line.quantity} onChange={e=>setDraftLines(v=>v.map((x,j)=>i===j?{...x,quantity:e.target.value}:x))} required/></label></div>)}<button type="button" className="catalog-button" onClick={()=>setDraftLines(v=>[...v,{material_product_id:"",quantity:"1"}])}><Plus size={14}/>{t.addMaterial}</button><div className="catalog-form-actions"><button type="button" className="catalog-button" onClick={()=>setModal(null)}>{t.cancel}</button><button className="catalog-button primary" disabled={saving}>{saving?"…":t.save}</button></div></form></div></div>}
  {modal==="dispatch"&&<div className="modal-backdrop"><div className="catalog-modal" role="dialog" aria-modal="true"><h2>{t.dispatch}</h2><form onSubmit={dispatch}><label>{t.warehouse}<select value={warehouseId} onChange={e=>setWarehouseId(e.target.value)} required>{warehouses.map(w=><option key={w.id} value={w.id}>{w.code} · {warehouseName(w.id)}</option>)}</select></label><div className="catalog-form-actions"><button type="button" className="catalog-button" onClick={()=>setModal(null)}>{t.cancel}</button><button className="catalog-button primary" disabled={saving||!warehouses.length}>{saving?"…":t.dispatch}</button></div></form></div></div>}
  {modal==="usage"&&<div className="modal-backdrop"><div className="catalog-modal wide" role="dialog" aria-modal="true"><h2>{t.usage}</h2><form onSubmit={saveUsage}>{usageDraft.map((m,i)=><div className="catalog-form" key={m.material_id}><label className="full">{m.name} · {m.remaining} {m.unit}</label><label>{t.consumed}<input type="number" min="0" max={m.remaining} step="0.0001" value={m.consumed_quantity} onChange={e=>setUsageDraft(v=>v.map((x,j)=>i===j?{...x,consumed_quantity:e.target.value}:x))}/></label><label>{t.returned}<input type="number" min="0" max={m.remaining} step="0.0001" value={m.returned_quantity} onChange={e=>setUsageDraft(v=>v.map((x,j)=>i===j?{...x,returned_quantity:e.target.value}:x))}/></label><label>{t.waste}<input type="number" min="0" max={m.remaining} step="0.0001" value={m.waste_quantity} onChange={e=>setUsageDraft(v=>v.map((x,j)=>i===j?{...x,waste_quantity:e.target.value}:x))}/></label><label>{t.warehouse}<select value={m.warehouse_id} onChange={e=>setUsageDraft(v=>v.map((x,j)=>i===j?{...x,warehouse_id:e.target.value}:x))}><option value="">—</option>{warehouses.map(w=><option key={w.id} value={w.id}>{w.code}</option>)}</select></label></div>)}<div className="catalog-form-actions"><button type="button" className="catalog-button" onClick={()=>setModal(null)}>{t.cancel}</button><button className="catalog-button primary" disabled={saving}>{saving?"…":t.save}</button></div></form></div></div>}
  {modal==="cost"&&<div className="modal-backdrop"><div className="catalog-modal" role="dialog" aria-modal="true"><h2>{t.cost}</h2><form onSubmit={saveCost}><div className="catalog-form"><label>{t.costType}<select value={costDraft.cost_type} onChange={e=>setCostDraft({...costDraft,cost_type:e.target.value})}><option value="labor">{ar?"أجور":"Labor"}</option><option value="processing">{ar?"أجر تصنيع":"Processing"}</option><option value="other">{ar?"أخرى":"Other"}</option></select></label><label>{t.amount}<input type="number" min="0.01" step="0.01" value={costDraft.amount} onChange={e=>setCostDraft({...costDraft,amount:e.target.value})} required/></label><label className="full">{t.description}<input value={costDraft.description} onChange={e=>setCostDraft({...costDraft,description:e.target.value})} required/></label><label>{t.currency}<input value={costDraft.currency_code} onChange={e=>setCostDraft({...costDraft,currency_code:e.target.value.toUpperCase()})} maxLength={3}/></label><label>{t.rate}<input type="number" min="0.000001" step="0.000001" value={costDraft.exchange_rate} onChange={e=>setCostDraft({...costDraft,exchange_rate:e.target.value})}/></label><label>{t.date}<input type="date" value={costDraft.cost_date} onChange={e=>setCostDraft({...costDraft,cost_date:e.target.value})}/></label></div><div className="catalog-form-actions"><button type="button" className="catalog-button" onClick={()=>setModal(null)}>{t.cancel}</button><button className="catalog-button primary" disabled={saving}>{saving?"…":t.save}</button></div></form></div></div>}
  {modal==="receive"&&<div className="modal-backdrop"><div className="catalog-modal" role="dialog" aria-modal="true"><h2>{t.receive}</h2><form onSubmit={receive}><div className="catalog-form"><label>{t.warehouse}<select value={warehouseId} onChange={e=>setWarehouseId(e.target.value)} required>{warehouses.map(w=><option key={w.id} value={w.id}>{w.code} · {warehouseName(w.id)}</option>)}</select></label><label>{t.received}<input type="number" value={receiveDraft.received_quantity} readOnly/></label><label>{t.accepted}<input type="number" min="0" step="0.0001" value={receiveDraft.accepted_quantity} onChange={e=>setReceiveDraft({...receiveDraft,accepted_quantity:e.target.value,rejected_quantity:String(Number(receiveDraft.received_quantity)-Number(e.target.value))})} required/></label><label>{t.rejected}<input type="number" min="0" step="0.0001" value={receiveDraft.rejected_quantity} readOnly/></label><label>{t.date}<input type="date" value={receiveDraft.receipt_date} onChange={e=>setReceiveDraft({...receiveDraft,receipt_date:e.target.value})}/></label></div><div className="catalog-form-actions"><button type="button" className="catalog-button" onClick={()=>setModal(null)}>{t.cancel}</button><button className="catalog-button primary" disabled={saving||!warehouses.length}>{saving?"…":t.receive}</button></div></form></div></div>}
 </section>;
}
