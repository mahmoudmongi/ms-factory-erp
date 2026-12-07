import { formatDate } from "../../lib/format";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useErpRealtimeRefresh } from "../../lib/realtime";
import { Plus, RefreshCw, Send, PackageCheck, ClipboardList } from "lucide-react";
import type { Language } from "../../i18n";
import { supabase } from "../../lib/supabase";
import { getErpScope, getDatabaseError, localDateString } from "../../lib/erp";

type Order={id:string;order_number:string;product_id:string;variant_id:string|null;planned_quantity:number;status:string};
type SubcontractJob={id:string;job_number:string;product_id:string;variant_id:string|null;planned_quantity:number;status:string};
type ProductVariant={id:string;product_id:string;size_code:string|null;color_code:string|null;barcode:string|null};
type Party={id:string;party_code:string;name_ar:string;name_en:string|null;party_kind:string};
type Warehouse={id:string;code:string;name_ar:string;name_en:string};
type Operation={id:string;production_order_id:string|null;subcontract_job_id:string|null;operation_code:string;name_ar:string;name_en:string|null;sequence_no:number;planned_quantity:number;completed_quantity:number;status:string;operation_type:string;contractor_party_id:string|null;sent_quantity:number;rejected_quantity:number;service_notes:string|null};
type Tx={id:string;production_operation_id:string;transaction_type:string;quantity:number;rejected_quantity:number;warehouse_id:string|null;cost_amount:number;currency_code:string;exchange_rate:number;transaction_date:string;notes:string|null};
type CustodyTx={id:string;production_operation_id:string;movement_type:"dispatch"|"receipt";product_id:string;variant_id:string|null;source_party_id:string|null;source_warehouse_id:string|null;destination_party_id:string|null;destination_warehouse_id:string|null;quantity:number;accepted_quantity:number;rejected_quantity:number;transaction_date:string;notes:string|null};
type Modal="create"|"send"|"receive"|null;
const words={
 ar:{title:"مراحل التشغيل الخارجية",subtitle:"تابع مراحل مثل التطريز والطباعة والغسيل لدى الغير داخل أمر التصنيع نفسه، مع الكميات والتكلفة ومكان التشغيل.",order:"أمر التصنيع",variant:"المقاس/اللون",stage:"مرحلة التشغيل",contractor:"جهة التنفيذ",code:"كود المرحلة",name:"اسم المرحلة",sequence:"ترتيب المرحلة",planned:"الكمية المخططة",sent:"الكمية الخارجة",received:"المقبول الراجع",rejected:"المرفوض",status:"الحالة",actions:"الإجراءات",create:"إضافة مرحلة خارجية",send:"إرسال للتشغيل",receive:"تسجيل الاستلام",warehouse:"مخزن الصرف/الاستلام",quantity:"الكمية",cost:"تكلفة الخدمة",currency:"العملة",rate:"سعر الصرف",date:"التاريخ",notes:"ملاحظات",save:"حفظ",cancel:"إلغاء",refresh:"تحديث",pending:"لم تبدأ",progress:"قيد التشغيل",completed:"مكتملة",loading:"جارٍ تحميل مراحل التشغيل...",empty:"لا توجد مراحل تشغيل خارجية مسجلة.",required:"أكمل البيانات المطلوبة.",created:"تمت إضافة مرحلة التشغيل.",sentMsg:"تم تسجيل الكمية الخارجة لدى جهة التنفيذ.",receivedMsg:"تم تسجيل الاستلام والتكلفة وربطها بتكلفة أمر التصنيع أو التعهيد.",history:"سجل الحركة",custody:"دفتر العهدة ومواقع التشغيل",from:"من",to:"إلى",dispatch:"تحويل لجهة التنفيذ",returnToWarehouse:"عودة إلى المخزن",custodyUnavailable:"دفتر العهدة غير متاح قبل تطبيق ترحيل العهدة المعتمد.",remaining:"المتبقي لدى جهة التنفيذ",noOrders:"لا توجد أوامر تصنيع متاحة.",noContractors:"أضف جهة تنفيذ خارجية من العملاء والموردين أولاً.",noWarehouse:"أضف مخزناً فعالاً أولاً.",hint:"يمكن تقسيم الإرسال والاستلام على دفعات. التكلفة تضاف إلى تكلفة تحت التشغيل وتدخل في قيد WIP تلقائياً."},
 en:{title:"External Operation Stages",subtitle:"Track embroidery, printing, washing and other outsourced steps inside the same production order.",order:"Production Order",variant:"Variant",stage:"Operation Stage",contractor:"Service Provider",code:"Stage Code",name:"Stage Name",sequence:"Sequence",planned:"Planned Qty",sent:"Sent Qty",received:"Accepted Return",rejected:"Rejected",status:"Status",actions:"Actions",create:"Add External Stage",send:"Send for Processing",receive:"Record Return",warehouse:"Dispatch/Receipt Warehouse",quantity:"Quantity",cost:"Service Cost",currency:"Currency",rate:"Exchange Rate",date:"Date",notes:"Notes",save:"Save",cancel:"Cancel",refresh:"Refresh",pending:"Not Started",progress:"In Progress",completed:"Completed",loading:"Loading operation stages...",empty:"No external operation stages yet.",required:"Complete the required fields.",created:"External operation stage created.",sentMsg:"Dispatch to the service provider recorded.",receivedMsg:"Return and service cost recorded and linked to the parent manufacturing job cost.",history:"Movement History",custody:"Custody and Operation Locations",from:"From",to:"To",dispatch:"Dispatch to provider",returnToWarehouse:"Return to warehouse",custodyUnavailable:"The custody ledger is unavailable until its approved migration is applied.",remaining:"Outstanding at provider",noOrders:"No production orders available.",noContractors:"Add an external service provider in Customers & Suppliers first.",noWarehouse:"Add an active warehouse first.",hint:"Dispatch and returns can be split into batches. Service cost is added to production WIP and its journal automatically."}
};
export default function ProductionStagesPage({language,canWrite=true}:{language:Language;canWrite?:boolean}){
 const ar=language==="ar",t=words[language],db=supabase as any;
 const [orders,setOrders]=useState<Order[]>([]),[subcontractJobs,setSubcontractJobs]=useState<SubcontractJob[]>([]),[variants,setVariants]=useState<ProductVariant[]>([]),[parties,setParties]=useState<Party[]>([]),[warehouses,setWarehouses]=useState<Warehouse[]>([]);
 const [operations,setOperations]=useState<Operation[]>([]),[transactions,setTransactions]=useState<Tx[]>([]),[custodyTransactions,setCustodyTransactions]=useState<CustodyTx[]>([]);
 const [loading,setLoading]=useState(true),[saving,setSaving]=useState(false),[externalStagesSchemaReady,setExternalStagesSchemaReady]=useState(false),[custodySchemaReady,setCustodySchemaReady]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState(""),[baseCurrency,setBaseCurrency]=useState("EGP");
 const [modal,setModal]=useState<Modal>(null),[active,setActive]=useState<Operation|null>(null),[expanded,setExpanded]=useState("");
 const [draft,setDraft]=useState({parent_type:"production",order_id:"",contractor_id:"",code:"",name:"",sequence:"1",quantity:"1",notes:""});
 const [sendDraft,setSendDraft]=useState({quantity:"",warehouse_id:"",date:localDateString(),notes:""});
 const [receiveDraft,setReceiveDraft]=useState({quantity:"",rejected:"0",warehouse_id:"",cost:"0",currency:"",rate:"1",date:localDateString(),notes:""});
 async function load(){
  if(!db){setError("Supabase is not configured");setLoading(false);return;}
  setLoading(true);setError("");
  try{
   const scope=await getErpScope();
   const [o,sj,p,w,org]=await Promise.all([
    db.from("production_orders").select("id,order_number,product_id,variant_id,planned_quantity,status").eq("branch_id",scope.branchId).order("created_at",{ascending:false}).limit(300),
    db.from("subcontract_jobs").select("id,job_number,product_id,variant_id,planned_quantity,status").eq("branch_id",scope.branchId).order("created_at",{ascending:false}).limit(300),
    db.from("parties").select("id,party_code,name_ar,name_en,party_kind").eq("organization_id",scope.organizationId).eq("is_active",true),
    db.from("warehouses").select("id,code,name_ar,name_en").eq("branch_id",scope.branchId).eq("is_active",true).order("code"),
    db.from("organizations").select("base_currency").eq("id",scope.organizationId).single()
   ]);
   for(const x of [o,sj,p,w,org])if(x.error)throw x.error;
   setBaseCurrency(org.data.base_currency||"EGP");setReceiveDraft(v=>({...v,currency:v.currency||org.data.base_currency||"EGP"}));
   const orderIds=(o.data||[]).map((x:Order)=>x.id),jobIds=(sj.data||[]).map((x:SubcontractJob)=>x.id),productIds=[...(o.data||[]).map((x:Order)=>x.product_id),...(sj.data||[]).map((x:SubcontractJob)=>x.product_id)];
   const variantResult=productIds.length?await db.from("product_variants").select("id,product_id,size_code,color_code,barcode").in("product_id",productIds):{data:[],error:null};
   if(variantResult.error)throw variantResult.error;
   let op:any={data:[],error:null};
   let subcontractStagesReady=true;
   if(orderIds.length||jobIds.length){
    const filters=[orderIds.length?`production_order_id.in.(${orderIds.join(",")})`:null,jobIds.length?`subcontract_job_id.in.(${jobIds.join(",")})`:null].filter(Boolean).join(",");
    op=await db.from("production_operations").select("*").eq("operation_type","external").or(filters).order("sequence_no");
    if(op.error&&jobIds.length){
     subcontractStagesReady=false;
     op=orderIds.length?await db.from("production_operations").select("*").eq("operation_type","external").in("production_order_id",orderIds).order("sequence_no"):{data:[],error:null};
    }
   }
   if(op.error)throw op.error;
   setExternalStagesSchemaReady(subcontractStagesReady);
   const opIds=(op.data||[]).map((x:Operation)=>x.id);
   const tx=opIds.length?await db.from("production_operation_transactions").select("*").in("production_operation_id",opIds).order("transaction_date",{ascending:false}):{data:[],error:null};
   if(tx.error)throw tx.error;
   let custodyRows:CustodyTx[]=[];
   let custodyReady=false;
   if(jobIds.length&&subcontractStagesReady){
    const custody=await db.from("subcontract_operation_custody_transactions").select("*").in("subcontract_job_id",jobIds).order("transaction_date",{ascending:false});
    if(!custody.error){custodyRows=(custody.data||[]) as CustodyTx[];custodyReady=true;}
    else if(!["42P01","PGRST205","PGRST204"].includes(custody.error.code||""))throw custody.error;
   }
   setCustodySchemaReady(custodyReady);
   setCustodyTransactions(custodyRows);
   setOrders(o.data||[]);setSubcontractJobs(sj.data||[]);setVariants(variantResult.data||[]);setParties(p.data||[]);setWarehouses(w.data||[]);setOperations(op.data||[]);setTransactions(tx.data||[]);
   setDraft(v=>({...v,order_id:v.order_id||(o.data?.[0]?.id||sj.data?.[0]?.id||""),contractor_id:v.contractor_id||(p.data?.find((x:Party)=>["subcontractor","supplier","both"].includes(x.party_kind))?.id||"")}));
  }catch(e){setError(getDatabaseError(e,language));}finally{setLoading(false);}
 }
 useErpRealtimeRefresh(() => { void load(); }, ["production_orders","subcontract_jobs","stock_movements"]);
 useEffect(()=>{void load();},[language]);
 const contractors=parties.filter(p=>["subcontractor","supplier","both"].includes(p.party_kind));
 const orderMap=useMemo(()=>new Map(orders.map(o=>[o.id,o])),[orders]);const jobMap=useMemo(()=>new Map(subcontractJobs.map(j=>[j.id,j])),[subcontractJobs]);
 const partyName=(id:string|null)=>{const p=parties.find(x=>x.id===id);return p?(ar?p.name_ar:(p.name_en||p.name_ar)):"—";};
 const variantName=(id:string|null)=>{if(!id)return "—";const v=variants.find(x=>x.id===id);return v?[v.size_code,v.color_code].filter(Boolean).join(" · ")||v.barcode||id.slice(0,8):id.slice(0,8);};
 const warehouseName=(id:string|null)=>{const w=warehouses.find(x=>x.id===id);return w?(ar?w.name_ar:(w.name_en||w.name_ar)):"—";};
 const history=(id:string)=>transactions.filter(x=>x.production_operation_id===id);
 const custodyHistory=(id:string)=>custodyTransactions.filter(x=>x.production_operation_id===id);
 const custodyLocation=(partyId:string|null,warehouseId:string|null)=>partyId?partyName(partyId):warehouseName(warehouseId);
 const activeNeedsDispatchWarehouse=!!active&&(!active.subcontract_job_id||!custodySchemaReady||operations.some(x=>x.subcontract_job_id===active.subcontract_job_id&&x.sequence_no<active.sequence_no));
 function openCreate(){const parent_type=orders.length?"production":"subcontract";const first=parent_type==="production"?orders[0]:subcontractJobs[0];const preferredContractor=contractors.find(p=>(p.name_ar||"").replace(/\\s+/g," ").trim().includes("شكري اسعد"));setDraft({parent_type,order_id:first?.id||"",contractor_id:preferredContractor?.id||contractors[0]?.id||"",code:"",name:"",sequence:String(operations.filter(x=>parent_type==="production"?x.production_order_id===first?.id:x.subcontract_job_id===first?.id).length+1),quantity:String(first?.planned_quantity||1),notes:""});setError("");setModal("create");}
 async function create(e:FormEvent<HTMLFormElement>){e.preventDefault();if(!db)return;if(!draft.order_id||!draft.contractor_id||!draft.code.trim()||!draft.name.trim()||Number(draft.sequence)<=0||Number(draft.quantity)<=0){setError(t.required);return;}setSaving(true);setError("");try{const rpc=draft.parent_type==="subcontract"?"create_external_subcontract_operation":"create_external_production_operation";const args=draft.parent_type==="subcontract"?{p_job_id:draft.order_id,p_operation_code:draft.code.trim(),p_name_ar:draft.name.trim(),p_name_en:ar?null:draft.name.trim(),p_sequence_no:Number(draft.sequence),p_planned_quantity:Number(draft.quantity),p_contractor_party_id:draft.contractor_id,p_service_notes:draft.notes||null}:{p_order_id:draft.order_id,p_operation_code:draft.code.trim(),p_name_ar:draft.name.trim(),p_name_en:ar?null:draft.name.trim(),p_sequence_no:Number(draft.sequence),p_planned_quantity:Number(draft.quantity),p_contractor_party_id:draft.contractor_id,p_service_notes:draft.notes||null};const {error}=await db.rpc(rpc,args);if(error)throw error;setModal(null);setNotice(t.created);await load();}catch(e){setError(getDatabaseError(e,language));}finally{setSaving(false);}}
 function openSend(op:Operation){const needsWarehouse=!op.subcontract_job_id||!custodySchemaReady||operations.some(x=>x.subcontract_job_id===op.subcontract_job_id&&x.sequence_no<op.sequence_no);setActive(op);setSendDraft({quantity:String(Math.max(0,Number(op.planned_quantity)-Number(op.sent_quantity))),warehouse_id:needsWarehouse?(warehouses[0]?.id||""):"",date:localDateString(),notes:""});setError("");setModal("send");}
 async function send(e:FormEvent<HTMLFormElement>){e.preventDefault();if(!db||!active)return;setSaving(true);setError("");try{const rpc=active.subcontract_job_id?"dispatch_subcontract_external_operation":"dispatch_external_production_operation";const {error}=await db.rpc(rpc,{p_operation_id:active.id,p_quantity:Number(sendDraft.quantity),p_warehouse_id:sendDraft.warehouse_id||null,p_transaction_date:sendDraft.date,p_notes:sendDraft.notes||null});if(error)throw error;setModal(null);setNotice(t.sentMsg);await load();}catch(e){setError(getDatabaseError(e,language));}finally{setSaving(false);}}
 function openReceive(op:Operation){const sent=Number(op.sent_quantity),received=history(op.id).filter(x=>x.transaction_type==="received").reduce((n,x)=>n+Number(x.quantity),0);setActive(op);setReceiveDraft({quantity:String(Math.max(0,sent-received)),rejected:"0",warehouse_id:warehouses[0]?.id||"",cost:"0",currency:baseCurrency,rate:"1",date:localDateString(),notes:""});setError("");setModal("receive");}
 async function receive(e:FormEvent<HTMLFormElement>){e.preventDefault();if(!db||!active)return;setSaving(true);setError("");try{const rpc=active.subcontract_job_id?"receive_subcontract_external_operation":"receive_external_production_operation";const {error}=await db.rpc(rpc,{p_operation_id:active.id,p_received_quantity:Number(receiveDraft.quantity),p_rejected_quantity:Number(receiveDraft.rejected),p_warehouse_id:receiveDraft.warehouse_id,p_cost_amount:Number(receiveDraft.cost),p_currency_code:receiveDraft.currency,p_exchange_rate:Number(receiveDraft.rate),p_transaction_date:receiveDraft.date,p_notes:receiveDraft.notes||null});if(error)throw error;setModal(null);setNotice(t.receivedMsg);await load();}catch(e){setError(getDatabaseError(e,language));}finally{setSaving(false);}}
 const status=(s:string)=>s==="completed"?t.completed:s==="in_progress"?t.progress:t.pending;
 return <section>
  <div className="module-toolbar"><div><h2>{t.title}</h2><p>{t.subtitle}</p></div><div className="catalog-actions"><button className="catalog-button" onClick={()=>void load()}><RefreshCw size={15}/>{t.refresh}</button>{canWrite&&<button className="catalog-button primary" onClick={openCreate} disabled={(!orders.length&&!subcontractJobs.length)||!contractors.length}><Plus size={15}/>{t.create}</button>}</div></div>
  {notice&&<div className="auth-message success">{notice}</div>}{error&&<div className="auth-message error" role="alert">{error}</div>}{operations.some(op=>op.subcontract_job_id)&&!custodySchemaReady&&<div className="notice"><span className="notice-dot"/>{t.custodyUnavailable}</div>}
  {(!orders.length||!contractors.length||!warehouses.length)&&<div className="notice"><span className="notice-dot"/>{(!orders.length&&!subcontractJobs.length)?t.noOrders:!contractors.length?t.noContractors:t.noWarehouse}</div>}
  <div className="panel catalog-table-panel"><div className="table-wrap"><table><thead><tr><th>{t.order}</th><th>{t.stage}</th><th>{t.contractor}</th><th>{t.planned}</th><th>{t.sent}</th><th>{t.received}</th><th>{t.rejected}</th><th>{t.remaining}</th><th>{t.status}</th><th>{t.actions}</th></tr></thead><tbody>
   {operations.map(op=>{const order=op.production_order_id?orderMap.get(op.production_order_id):undefined,job=op.subcontract_job_id?jobMap.get(op.subcontract_job_id):undefined,parentLabel=order?.order_number||job?.job_number||"—",parentVariant=job?.variant_id?variantName(job.variant_id):(order?.variant_id?variantName(order.variant_id):""),tx=history(op.id),totalRejected=tx.filter(x=>x.transaction_type==="received").reduce((n,x)=>n+Number(x.rejected_quantity),0),outstanding=Number(op.sent_quantity)-Number(op.completed_quantity)-totalRejected;return <tr key={op.id}>
    <td className="document-number">{parentLabel}{job&&<small className="operation-subtitle"> · {ar?"تعهيد":"Subcontract"}</small>}{parentVariant&&<small className="operation-subtitle"> · {parentVariant}</small>}</td><td><strong>{ar?op.name_ar:(op.name_en||op.name_ar)}</strong><small className="operation-subtitle">{op.operation_code} · #{op.sequence_no}</small></td><td>{partyName(op.contractor_party_id)}</td><td>{Number(op.planned_quantity).toLocaleString("en-US")}</td><td>{Number(op.sent_quantity).toLocaleString("en-US")}</td><td>{Number(op.completed_quantity).toLocaleString("en-US")}</td><td>{totalRejected.toLocaleString("en-US")}</td><td>{Math.max(0,outstanding).toLocaleString("en-US")}</td><td><span className={`status ${op.status==="completed"?"status-completed":op.status==="in_progress"?"status-inProgress":"status-open"}`}>{status(op.status)}</span></td>
    <td><div className="catalog-actions">{canWrite&&(!op.subcontract_job_id||custodySchemaReady)&&op.status!=="completed"&&Number(op.sent_quantity)<Number(op.planned_quantity)&&<button className="catalog-button" onClick={()=>openSend(op)}><Send size={14}/>{t.send}</button>}{canWrite&&(!op.subcontract_job_id||custodySchemaReady)&&outstanding>0&&<button className="catalog-button primary" onClick={()=>openReceive(op)}><PackageCheck size={14}/>{t.receive}</button>}<button className="catalog-button" onClick={()=>setExpanded(v=>v===op.id?"":op.id)}><ClipboardList size={14}/>{t.history}</button></div></td>
   </tr>;})}
  </tbody></table>{loading&&<div className="empty-state">{t.loading}</div>}{!loading&&!operations.length&&<div className="empty-state">{t.empty}</div>}</div></div>
  {operations.filter(op=>expanded===op.id).map(op=><div className="panel operation-history" key={op.id}><h3>{t.history} · {op.name_ar}</h3><div className="table-wrap"><table><thead><tr><th>{t.date}</th><th>{t.status}</th><th>{t.quantity}</th><th>{t.rejected}</th><th>{t.warehouse}</th><th>{t.cost}</th><th>{t.notes}</th></tr></thead><tbody>{history(op.id).map(tx=><tr key={tx.id}><td>{formatDate(tx.transaction_date)}</td><td>{tx.transaction_type==="sent"?t.send:t.receive}</td><td>{Number(tx.quantity).toLocaleString("en-US")}</td><td>{Number(tx.rejected_quantity).toLocaleString("en-US")}</td><td>{warehouseName(tx.warehouse_id)}</td><td>{Number(tx.cost_amount).toLocaleString("en-US")} {tx.currency_code}</td><td>{tx.notes||"—"}</td></tr>)}</tbody></table></div>{custodySchemaReady&&op.subcontract_job_id&&<><h3>{t.custody}</h3><div className="table-wrap"><table><thead><tr><th>{t.date}</th><th>{t.status}</th><th>{t.variant}</th><th>{t.from}</th><th>{t.to}</th><th>{t.quantity}</th><th>{t.received}</th><th>{t.rejected}</th><th>{t.notes}</th></tr></thead><tbody>{custodyHistory(op.id).map(row=><tr key={row.id}><td>{formatDate(row.transaction_date)}</td><td>{row.movement_type==="dispatch"?t.dispatch:t.returnToWarehouse}</td><td>{variantName(row.variant_id)}</td><td>{custodyLocation(row.source_party_id,row.source_warehouse_id)}</td><td>{custodyLocation(row.destination_party_id,row.destination_warehouse_id)}</td><td>{Number(row.quantity).toLocaleString("en-US")}</td><td>{Number(row.accepted_quantity).toLocaleString("en-US")}</td><td>{Number(row.rejected_quantity).toLocaleString("en-US")}</td><td>{row.notes||"—"}</td></tr>)}</tbody></table></div></>}</div>)}
  <div className="notice"><span className="notice-dot"/>{t.hint}</div>
  {modal&&<div className="modal-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget&&!saving)setModal(null);}}><div className="catalog-modal wide" role="dialog" aria-modal="true">
   <h2>{modal==="create"?t.create:modal==="send"?t.send:t.receive}</h2>
   <form onSubmit={modal==="create"?create:modal==="send"?send:receive}>
    {modal==="create"?<div className="catalog-form">
     <label>{ar?"نوع أمر التصنيع":"Manufacturing Type"}<select value={draft.parent_type} onChange={e=>{const kind=e.target.value as "production"|"subcontract";const rows=kind==="production"?orders:subcontractJobs;const first=rows[0];setDraft(v=>({...v,parent_type:kind,order_id:first?.id||"",quantity:String(first?.planned_quantity||1),sequence:String(operations.filter(o=>kind==="production"?o.production_order_id===first?.id:o.subcontract_job_id===first?.id).length+1)}));}}><option value="production">{ar?"تصنيع داخلي":"In-house Production"}</option><option value="subcontract" disabled={!externalStagesSchemaReady||!custodySchemaReady}>{ar?"تصنيع لدى الغير":"Subcontract Manufacturing"}{!externalStagesSchemaReady||!custodySchemaReady?(ar?" (يتطلب تحديث قاعدة البيانات)":" (database update required)"):""}</option></select></label><label className="full">{t.order}<select value={draft.order_id} onChange={e=>{const rows=draft.parent_type==="production"?orders:subcontractJobs;const row=rows.find(o=>o.id===e.target.value);setDraft(v=>({...v,order_id:e.target.value,quantity:String(row?.planned_quantity||1),sequence:String(operations.filter(o=>draft.parent_type==="production"?o.production_order_id===e.target.value:o.subcontract_job_id===e.target.value).length+1)}));}}>{(draft.parent_type==="production"?orders.filter(o=>["draft","released","in_progress"].includes(o.status)):subcontractJobs.filter(o=>["draft","in_progress"].includes(o.status))).map(o=><option key={o.id} value={o.id}>{("order_number" in o?o.order_number:o.job_number)} · {o.planned_quantity}</option>)}</select></label>
     <label>{t.contractor}<select value={draft.contractor_id} onChange={e=>setDraft(v=>({...v,contractor_id:e.target.value}))}>{contractors.map(p=><option key={p.id} value={p.id}>{p.party_code} · {ar?p.name_ar:(p.name_en||p.name_ar)}</option>)}</select></label>
     <label>{t.code}<input value={draft.code} onChange={e=>setDraft(v=>({...v,code:e.target.value.toUpperCase()}))} required/></label>
     <label>{t.name}<input value={draft.name} onChange={e=>setDraft(v=>({...v,name:e.target.value}))} required/></label>
     <label>{t.sequence}<input type="number" min="1" value={draft.sequence} onChange={e=>setDraft(v=>({...v,sequence:e.target.value}))} required/></label>
     <label>{t.planned}<input type="number" min="0.0001" step="0.0001" value={draft.quantity} onChange={e=>setDraft(v=>({...v,quantity:e.target.value}))} required/></label>
     <label className="full">{t.notes}<input value={draft.notes} onChange={e=>setDraft(v=>({...v,notes:e.target.value}))}/></label>
    </div>:modal==="send"?<div className="catalog-form">
     <label>{t.quantity}<input type="number" min="0.0001" max={Math.max(0,Number(active?.planned_quantity)-Number(active?.sent_quantity))} step="0.0001" value={sendDraft.quantity} onChange={e=>setSendDraft(v=>({...v,quantity:e.target.value}))} required/></label>
     {activeNeedsDispatchWarehouse&&<label>{t.warehouse}<select value={sendDraft.warehouse_id} onChange={e=>setSendDraft(v=>({...v,warehouse_id:e.target.value}))}>{warehouses.map(w=><option key={w.id} value={w.id}>{w.code} · {ar?w.name_ar:(w.name_en||w.name_ar)}</option>)}</select></label>}
     {!activeNeedsDispatchWarehouse&&<div className="notice full"><span className="notice-dot"/>{ar?"يتم تحويل الكمية مباشرة من عهدة مصنع التعهيد الأساسي إلى جهة تنفيذ المرحلة الأولى.":"Quantity transfers directly from the primary subcontractor to the first-stage provider."}</div>}
     <label>{t.date}<input type="date" value={sendDraft.date} onChange={e=>setSendDraft(v=>({...v,date:e.target.value}))}/></label>
     <label>{t.notes}<input value={sendDraft.notes} onChange={e=>setSendDraft(v=>({...v,notes:e.target.value}))}/></label>
    </div>:<div className="catalog-form">
     <label>{t.quantity}<input type="number" min="0" step="0.0001" value={receiveDraft.quantity} onChange={e=>setReceiveDraft(v=>({...v,quantity:e.target.value}))} required/></label>
     <label>{t.rejected}<input type="number" min="0" step="0.0001" value={receiveDraft.rejected} onChange={e=>setReceiveDraft(v=>({...v,rejected:e.target.value}))}/></label>
     <label>{t.warehouse}<select value={receiveDraft.warehouse_id} onChange={e=>setReceiveDraft(v=>({...v,warehouse_id:e.target.value}))}>{warehouses.map(w=><option key={w.id} value={w.id}>{w.code} · {ar?w.name_ar:(w.name_en||w.name_ar)}</option>)}</select></label>
     <label>{t.cost}<input type="number" min="0" step="0.01" value={receiveDraft.cost} onChange={e=>setReceiveDraft(v=>({...v,cost:e.target.value}))}/></label>
     <label>{t.currency}<input maxLength={3} value={receiveDraft.currency} onChange={e=>setReceiveDraft(v=>({...v,currency:e.target.value.toUpperCase()}))}/></label>
     <label>{t.rate}<input type="number" min="0.000001" step="0.000001" value={receiveDraft.rate} onChange={e=>setReceiveDraft(v=>({...v,rate:e.target.value}))}/></label>
     <label>{t.date}<input type="date" value={receiveDraft.date} onChange={e=>setReceiveDraft(v=>({...v,date:e.target.value}))}/></label>
     <label>{t.notes}<input value={receiveDraft.notes} onChange={e=>setReceiveDraft(v=>({...v,notes:e.target.value}))}/></label>
    </div>}
    {error&&<div className="auth-message error">{error}</div>}
    <div className="catalog-form-actions"><button type="button" className="catalog-button" onClick={()=>setModal(null)} disabled={saving}>{t.cancel}</button><button className="catalog-button primary" disabled={saving||(modal==="receive"&&!warehouses.length)||(modal==="send"&&activeNeedsDispatchWarehouse&&!warehouses.length)}>{saving?"…":t.save}</button></div>
   </form>
  </div></div>}
 </section>;
}
