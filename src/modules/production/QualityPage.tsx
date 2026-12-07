import { useEffect, useMemo, useState, type FormEvent } from "react";
import { ClipboardCheck, RefreshCw, Plus, CheckCircle2, Wrench, AlertTriangle } from "lucide-react";
import type { Language } from "../../i18n";
import { supabase } from "../../lib/supabase";
import { getErpScope, getDatabaseError, localDateString, fetchAllRows } from "../../lib/erp";
import { useErpRealtimeRefresh } from "../../lib/realtime";

type SourceType = "production_order" | "subcontract_job";
type Source = { id:string; code:string; product_id:string; planned_quantity:number; status:string; source_type:SourceType };
type DefectCode = { id:string; code:string; name_ar:string; name_en:string; default_severity:string; category:string; is_active:boolean };
type Inspection = { id:string; inspection_number:string; source_type:SourceType; source_id:string; presented_quantity:number; inspection_type:string; status:string; inspected_at:string; inspector_name:string };
type Disposition = { id:string; inspection_id:string; decision:string; quantity:number };
type InspectionDefect = { id:string; inspection_id:string; defect_code_id:string; affected_quantity:number; severity:string; operation_stage:string|null; defect_location:string|null };
type Rework = { id:string; rework_number:string; source_type:SourceType; source_id:string; source_inspection_id:string; rework_quantity:number; completed_quantity:number; status:string; due_date:string|null; reinspection_id:string|null };
type DefectDraft = { defect_code_id:string; affected_quantity:string; severity:string; operation_stage:string; defect_location:string };

export default function QualityPage({language,canWrite=true}:{language:Language;canWrite?:boolean}){
 const ar=language==="ar";
 const [sourceType,setSourceType]=useState<SourceType>("production_order");
 const [organizationId,setOrganizationId]=useState("");
 const [newCode,setNewCode]=useState({code:"",name_ar:"",name_en:"",category:"other",severity:"medium"});
 const [sources,setSources]=useState<Source[]>([]);
 const [codes,setCodes]=useState<DefectCode[]>([]);
 const [inspections,setInspections]=useState<Inspection[]>([]),[dispositions,setDispositions]=useState<Disposition[]>([]),[inspectionDefects,setInspectionDefects]=useState<InspectionDefect[]>([]);
 const [reworks,setReworks]=useState<Rework[]>([]);
 const [loading,setLoading]=useState(true),[saving,setSaving]=useState(false);
 const [error,setError]=useState(""),[notice,setNotice]=useState("");
 const [sourceId,setSourceId]=useState(""),[inspectionType,setInspectionType]=useState<"full"|"sample"|"reinspection">("full");
 const [previousInspectionId,setPreviousInspectionId]=useState(""),[reworkOrderId,setReworkOrderId]=useState("");
 const [inspectionNumber,setInspectionNumber]=useState("QI-"+new Date().getFullYear()+"-"+Date.now().toString().slice(-6)),[presentedQuantity,setPresentedQuantity]=useState(""),[inspector,setInspector]=useState("");
 const [defectDrafts,setDefectDrafts]=useState<DefectDraft[]>([{defect_code_id:"",affected_quantity:"",severity:"medium",operation_stage:"",defect_location:""}]);
 const [activeInspection,setActiveInspection]=useState(""),[accepted,setAccepted]=useState(""),[reworkQty,setReworkQty]=useState(""),[scrapped,setScrapped]=useState(""),[decisionReason,setDecisionReason]=useState("");

 async function load(){
  if(!supabase){setLoading(false);setError("Supabase is not configured.");return;}
  setLoading(true);setError("");
  try{
   const scope=await getErpScope();
   const [orders,jobs,dc,qi,rw]=await Promise.all([
    fetchAllRows((supabase as any).from("production_orders").select("id,order_number,product_id,planned_quantity,status").eq("branch_id",scope.branchId).order("created_at",{ascending:false})),
    fetchAllRows((supabase as any).from("subcontract_jobs").select("id,job_number,product_id,planned_quantity,status").eq("branch_id",scope.branchId).order("created_at",{ascending:false})),
    fetchAllRows((supabase as any).from("quality_defect_codes").select("id,code,name_ar,name_en,default_severity,category,is_active").eq("organization_id",scope.organizationId).order("code")),
    fetchAllRows((supabase as any).from("quality_inspections").select("id,inspection_number,source_type,source_id,presented_quantity,inspection_type,status,inspected_at,inspector_name").eq("branch_id",scope.branchId).order("inspected_at",{ascending:false})),
    fetchAllRows((supabase as any).from("production_rework_orders").select("id,rework_number,source_type,source_id,source_inspection_id,rework_quantity,completed_quantity,status,due_date,reinspection_id").eq("branch_id",scope.branchId).order("created_at",{ascending:false}))
   ]);
   for(const x of [orders,jobs,dc,qi,rw])if(x.error)throw x.error;
   const inspectionIds=(qi.data||[]).map((x:any)=>x.id);
   const dp=inspectionIds.length?await fetchAllRows((supabase as any).from("quality_dispositions").select("id,inspection_id,decision,quantity").in("inspection_id",inspectionIds)):{data:[],error:null};
   if(dp.error)throw dp.error;
   const df=inspectionIds.length?await fetchAllRows((supabase as any).from("quality_inspection_defects").select("id,inspection_id,defect_code_id,affected_quantity,severity,operation_stage,defect_location").in("inspection_id",inspectionIds)):{data:[],error:null};
   if(df.error)throw df.error;
   const all:Source[]=[
    ...(orders.data||[]).map((x:any)=>({id:x.id,code:x.order_number,product_id:x.product_id,planned_quantity:Number(x.planned_quantity),status:x.status,source_type:"production_order" as const})),
    ...(jobs.data||[]).map((x:any)=>({id:x.id,code:x.job_number,product_id:x.product_id,planned_quantity:Number(x.planned_quantity),status:x.status,source_type:"subcontract_job" as const}))
   ];
   setOrganizationId(scope.organizationId);setSources(all);setCodes((dc.data||[]) as DefectCode[]);setInspections((qi.data||[]) as Inspection[]);setDispositions((dp.data||[]) as Disposition[]);setInspectionDefects((df.data||[]) as InspectionDefect[]);setReworks((rw.data||[]) as Rework[]);
   if(!sourceId||!all.some(x=>x.id===sourceId&&x.source_type===sourceType))setSourceId(all.find(x=>x.source_type===sourceType)?.id||"");
   if(dc.data?.length){const activeCodes=dc.data.filter((c:any)=>c.is_active);if(activeCodes.length)setDefectDrafts(rows=>rows.map(row=>row.defect_code_id?row:{...row,defect_code_id:activeCodes[0].id,severity:activeCodes[0].default_severity}));}
  }catch(e){setError(getDatabaseError(e,language));}finally{setLoading(false);}
 }
 useEffect(()=>{void load();},[language]);
 useErpRealtimeRefresh(()=>{void load();},["production_orders","subcontract_jobs","production_receipts","subcontract_job_receipts","quality_inspections","quality_dispositions","production_rework_orders"]);
 const filteredSources=useMemo(()=>sources.filter(x=>x.source_type===sourceType),[sources,sourceType]);
 const sourceName=(type:SourceType,id:string)=>sources.find(x=>x.id===id)?.code||id.slice(0,8);
 const label=(code:DefectCode)=>ar?code.name_ar:code.name_en;
 function resetDraft(){setInspectionNumber("QI-"+new Date().getFullYear()+"-"+Date.now().toString().slice(-6));setPresentedQuantity("");setInspector("");setDefectDrafts([{defect_code_id:codes.find(c=>c.is_active)?.id||"",affected_quantity:"",severity:codes.find(c=>c.is_active)?.default_severity||"medium",operation_stage:"",defect_location:""}]);setPreviousInspectionId("");setReworkOrderId("");setInspectionType("full");}
 async function createInspection(e:FormEvent<HTMLFormElement>){
  e.preventDefault();if(!supabase||!sourceId||Number(presentedQuantity)<=0||!inspectionNumber){setError(ar?"أكمل بيانات الفحص والكمية":"Complete inspection details and quantity");return;}
  if(inspectionType==="reinspection"&&(!previousInspectionId||!reworkOrderId)){setError(ar?"إعادة الفحص تتطلب ربط أمر إعادة تشغيل مكتمل والفحص الأصلي":"Reinspection requires a completed rework order and its original inspection");return;}
  setSaving(true);setError("");setNotice("");
  try{
   const defects=defectDrafts.filter(d=>d.defect_code_id&&Number(d.affected_quantity)>0).map(d=>({defect_code_id:d.defect_code_id,affected_quantity:Number(d.affected_quantity),severity:d.severity,operation_stage:d.operation_stage||null,defect_location:d.defect_location||null}));
   const {error}=await (supabase as any).rpc("create_quality_inspection",{p_source_type:sourceType,p_source_id:sourceId,p_inspection_number:inspectionNumber,p_presented_quantity:Number(presentedQuantity),p_inspection_type:inspectionType,p_inspector_name:inspector||null,p_inspected_at:new Date().toISOString(),p_previous_inspection_id:previousInspectionId||null,p_rework_order_id:reworkOrderId||null,p_notes:null,p_defects:defects});
   if(error)throw error;setNotice(ar?"تم تسجيل الفحص. راجع الكميات ثم اعتمد القرار.":"Inspection saved. Review quantities and finalize the disposition.");resetDraft();await load();
  }catch(e){setError(getDatabaseError(e,language));}finally{setSaving(false);}
 }
 async function finalizeInspection(e:FormEvent<HTMLFormElement>){
  e.preventDefault();if(!supabase||!activeInspection)return;
  const row=inspections.find(x=>x.id===activeInspection);const a=Number(accepted||0),r=Number(reworkQty||0),s=Number(scrapped||0);
  if(!row||a<0||r<0||s<0||a+r+s!==Number(row.presented_quantity)){setError(ar?"يجب أن يساوي مجموع المقبول وإعادة التشغيل والهالك كمية الفحص بالضبط":"Accepted + rework + scrapped must exactly equal inspected quantity");return;}
  setSaving(true);setError("");
  try{const {error}=await (supabase as any).rpc("finalize_quality_inspection",{p_inspection_id:activeInspection,p_accepted:a,p_rework:r,p_scrapped:s,p_reason:decisionReason||null});if(error)throw error;setNotice(ar?"تم اعتماد قرار الجودة.":"Quality disposition finalized.");setActiveInspection("");await load();}
  catch(e){setError(getDatabaseError(e,language));}finally{setSaving(false);}
 }
 async function cancelInspection(id:string){
  if(!supabase)return;setSaving(true);setError("");
  try{const {error}=await (supabase as any).rpc("cancel_quality_inspection",{p_inspection_id:id,p_reason:"Cancelled from quality workspace"});if(error)throw error;setNotice(ar?"تم إلغاء مسودة الفحص وتحرير حجز الكمية.":"Draft inspection cancelled and quantity reservation released.");await load();}
  catch(e){setError(getDatabaseError(e,language));}finally{setSaving(false);}
 }
 async function saveDefectCode(e:FormEvent<HTMLFormElement>){
  e.preventDefault();if(!supabase||!organizationId)return;setSaving(true);setError("");
  try{const {error}=await (supabase as any).rpc("create_quality_defect_code",{p_organization_id:organizationId,p_code:newCode.code,p_name_ar:newCode.name_ar,p_name_en:newCode.name_en,p_category:newCode.category,p_severity:newCode.severity});if(error)throw error;setNewCode({code:"",name_ar:"",name_en:"",category:"other",severity:"medium"});setNotice(ar?"تمت إضافة سبب العيب.":"Defect code added.");await load();}
  catch(e){setError(getDatabaseError(e,language));}finally{setSaving(false);}
 }
 async function reactivateDefectCode(code:DefectCode){
  if(!supabase||!organizationId)return;setSaving(true);setError("");
  try{const {error}=await (supabase as any).rpc("create_quality_defect_code",{p_organization_id:organizationId,p_code:code.code,p_name_ar:code.name_ar,p_name_en:code.name_en,p_category:code.category,p_severity:code.default_severity});if(error)throw error;setNotice(ar?"تمت إعادة تفعيل سبب العيب مع الحفاظ على بياناته التاريخية.":"Defect code reactivated without changing its historical definition.");await load();}
  catch(e){setError(getDatabaseError(e,language));}finally{setSaving(false);}
 }
 async function deactivateDefectCode(id:string){
  if(!supabase)return;setSaving(true);setError("");
  try{const {error}=await (supabase as any).rpc("deactivate_quality_defect_code",{p_defect_code_id:id});if(error)throw error;setNotice(ar?"تم إيقاف سبب العيب مع الاحتفاظ بالسجل التاريخي.":"Defect code deactivated; historical records are preserved.");await load();}
  catch(e){setError(getDatabaseError(e,language));}finally{setSaving(false);}
 }
 async function completeRework(id:string){
  if(!supabase)return;setSaving(true);setError("");
  try{const {error}=await (supabase as any).rpc("complete_quality_rework",{p_rework_order_id:id,p_notes:ar?"تم الإصلاح وجاهز لإعادة الفحص":"Repair completed; ready for reinspection"});if(error)throw error;setNotice(ar?"تم إغلاق أمر إعادة التشغيل وأصبح جاهزاً لإعادة الفحص.":"Rework completed; batch is ready for reinspection.");await load();}
  catch(e){setError(getDatabaseError(e,language));}finally{setSaving(false);}
 }
 const text=(arValue:string,enValue:string)=>ar?arValue:enValue;
 return <section className="module-page" dir={ar?"rtl":"ltr"}>
  <div className="module-toolbar"><div><h2><ClipboardCheck size={20} style={{verticalAlign:"middle",marginInlineEnd:8}}/>{text("فحص الجودة وإعادة التشغيل","Quality Inspection & Rework")}</h2><p>{text("بوابة إلزامية قبل دخول الإنتاج التام للمخزون، مع سجل للعيوب وقرارات الفحص وإعادة التشغيل.","Mandatory quality gate before finished output enters inventory, with defect history and rework tracking.")}</p></div><button className="catalog-button" onClick={()=>void load()} disabled={loading}><RefreshCw size={15}/>{text("تحديث","Refresh")}</button></div>
  {error&&<div className="auth-message error">{error}</div>}{notice&&<div className="auth-message success">{notice}</div>}
  <div className="inventory-tabs"><button className={sourceType==="production_order"?"selected":""} onClick={()=>{setSourceType("production_order");setSourceId("");}}>{text("التصنيع الداخلي","In-house")}</button><button className={sourceType==="subcontract_job"?"selected":""} onClick={()=>{setSourceType("subcontract_job");setSourceId("");}}>{text("التصنيع لدى الغير","Subcontracting")}</button></div>
  <form className="catalog-form" onSubmit={createInspection}>
   <h3><Plus size={17}/>{text("تسجيل فحص جديد","New Inspection")}</h3>{!canWrite&&<p>{text("صلاحية قراءة فقط؛ لا يمكن تسجيل قرارات أو تغييرات.","Read-only access; changes are disabled.")}</p>}
   <div className="form-grid">
    <label>{text("أمر الإنتاج / التعهيد","Production / subcontract job")}<select required value={sourceId} onChange={e=>setSourceId(e.target.value)}><option value="">{text("اختر الأمر","Select job")}</option>{filteredSources.map(x=><option key={x.id} value={x.id}>{x.code} · {x.status}</option>)}</select></label>
    <label>{text("نوع الفحص","Inspection type")}<select value={inspectionType} onChange={e=>setInspectionType(e.target.value as any)}><option value="full">{text("كامل","Full")}</option><option value="sample">{text("عينة","Sample")}</option><option value="reinspection">{text("إعادة فحص بعد الإصلاح","Reinspection")}</option></select></label>
    <label>{text("رقم الفحص","Inspection no.")}<input required value={inspectionNumber} onChange={e=>setInspectionNumber(e.target.value)} placeholder="QI-2026-0001"/></label>
    <label>{text("الكمية المعروضة للفحص","Presented quantity")}<input required type="number" min="0.000001" step="0.000001" value={presentedQuantity} onChange={e=>setPresentedQuantity(e.target.value)}/></label>
    <label>{text("اسم المفتش","Inspector")}<input value={inspector} onChange={e=>setInspector(e.target.value)}/></label>
    {inspectionType==="reinspection"&&<><label>{text("الفحص الأصلي","Original inspection")}<select required value={previousInspectionId} onChange={e=>{setPreviousInspectionId(e.target.value);setReworkOrderId("");}}><option value=""/>{inspections.filter(x=>x.source_type===sourceType&&x.source_id===sourceId&&x.status==="finalized"&&reworks.some(rw=>rw.source_inspection_id===x.id&&rw.status==="completed"&&!rw.reinspection_id)).map(x=><option key={x.id} value={x.id}>{x.inspection_number}</option>)}</select></label><label>{text("أمر إعادة التشغيل المكتمل","Completed rework order")}<select required value={reworkOrderId} onChange={e=>{setReworkOrderId(e.target.value);const rw=reworks.find(x=>x.id===e.target.value);if(rw)setPresentedQuantity(String(rw.rework_quantity));}}><option value=""/>{reworks.filter(x=>x.source_type===sourceType&&x.source_id===sourceId&&x.source_inspection_id===previousInspectionId&&x.status==="completed"&&!x.reinspection_id).map(x=><option key={x.id} value={x.id}>{x.rework_number} · {x.rework_quantity}</option>)}</select></label></>}
   </div>
   <h4>{text("تسجيل عيب (اختياري)","Record a defect (optional)")}</h4>
   {defectDrafts.map((d,index)=><div className="form-grid" key={index}>
    <label>{text("نوع العيب","Defect type")}<select value={d.defect_code_id} onChange={e=>setDefectDrafts(rows=>rows.map((row,i)=>i===index?{...row,defect_code_id:e.target.value,severity:codes.find(c=>c.id===e.target.value)?.default_severity||row.severity}:row))}><option value=""/>{codes.filter(c=>c.is_active).map(c=><option key={c.id} value={c.id}>{c.code} · {label(c)}</option>)}</select></label>
    <label>{text("الكمية المتأثرة","Affected quantity")}<input type="number" min="0" step="0.000001" value={d.affected_quantity} onChange={e=>setDefectDrafts(rows=>rows.map((row,i)=>i===index?{...row,affected_quantity:e.target.value}:row))}/></label>
    <label>{text("الخطورة","Severity")}<select value={d.severity} onChange={e=>setDefectDrafts(rows=>rows.map((row,i)=>i===index?{...row,severity:e.target.value}:row))}><option value="low">{text("منخفض","Low")}</option><option value="medium">{text("متوسط","Medium")}</option><option value="high">{text("مرتفع","High")}</option><option value="critical">{text("حرج","Critical")}</option></select></label>
    <label>{text("مرحلة التشغيل","Operation stage")}<input value={d.operation_stage} onChange={e=>setDefectDrafts(rows=>rows.map((row,i)=>i===index?{...row,operation_stage:e.target.value}:row))}/></label>
    <label>{text("موضع العيب","Defect location")}<input value={d.defect_location} onChange={e=>setDefectDrafts(rows=>rows.map((row,i)=>i===index?{...row,defect_location:e.target.value}:row))}/></label>
    <button type="button" className="catalog-button" onClick={()=>setDefectDrafts(rows=>rows.length>1?rows.filter((_,i)=>i!==index):[{defect_code_id:"",affected_quantity:"",severity:"medium",operation_stage:"",defect_location:""}])}>{text("حذف العيب","Remove defect")}</button>
   </div>)}
   <button type="button" className="catalog-button" onClick={()=>setDefectDrafts(rows=>[...rows,{defect_code_id:codes[0]?.id||"",affected_quantity:"",severity:codes[0]?.default_severity||"medium",operation_stage:"",defect_location:""}])}><Plus size={14}/>{text("إضافة عيب آخر","Add another defect")}</button>
   <div className="catalog-form-actions"><button className="catalog-button primary" disabled={!canWrite||saving||loading||!filteredSources.length}><Plus size={15}/>{text("حفظ الفحص","Save Inspection")}</button></div>
  </form>
  <div className="table-container"><h3>{text("الفحوص المسجلة","Recorded Inspections")}</h3><table><thead><tr><th>{text("رقم الفحص","Inspection")}</th><th>{text("الأمر","Job")}</th><th>{text("الكمية","Quantity")}</th><th>{text("النوع","Type")}</th><th>{text("الحالة","Status")}</th><th>{text("مقبول / إصلاح / هالك","Accepted / Rework / Scrap")}</th><th>{text("القرار","Disposition")}</th></tr></thead><tbody>
   {inspections.filter(x=>x.source_type===sourceType).map(x=><tr key={x.id}><td>{x.inspection_number}</td><td>{sourceName(x.source_type,x.source_id)}</td><td>{x.presented_quantity}</td><td>{x.inspection_type}</td><td>{x.status}</td><td>{(()=>{const rows=dispositions.filter(d=>d.inspection_id===x.id);const amount=(decision:string)=>rows.filter(d=>d.decision===decision).reduce((sum,d)=>sum+Number(d.quantity),0);return rows.length?`${amount("accepted")} / ${amount("rework")} / ${amount("scrapped")}`:"—";})()}</td><td>{x.status==="draft"?<><button className="catalog-button" disabled={!canWrite} onClick={()=>{setActiveInspection(x.id);setAccepted(String(x.presented_quantity));setReworkQty("0");setScrapped("0");setDecisionReason("");}}>{text("اعتماد القرار","Finalize")}</button> <button type="button" className="catalog-button" disabled={!canWrite||saving} onClick={()=>void cancelInspection(x.id)}>{text("إلغاء المسودة","Cancel draft")}</button></>:x.status==="cancelled"?text("ملغى","Cancelled"):text("معتمد","Finalized")}</td></tr>)}
   {!inspections.some(x=>x.source_type===sourceType)&&<tr><td colSpan={7}>{text("لا توجد فحوص بعد.","No inspections yet.")}</td></tr>}
  </tbody></table><p>{text("عند الاستلام، استخدم كمية المقبول + الهالك فقط؛ كمية إعادة التشغيل لا تدخل المخزون حتى اجتياز إعادة الفحص.","At receipt, enter accepted + scrapped quantities only; rework stays out of inventory until it passes reinspection.")}</p></div>
  <div className="table-container"><h3>{text("تفاصيل العيوب المسجلة","Recorded Defect Details")}</h3><table><thead><tr><th>{text("الفحص","Inspection")}</th><th>{text("سبب العيب","Defect")}</th><th>{text("الكمية المتأثرة","Affected qty")}</th><th>{text("الخطورة","Severity")}</th><th>{text("المرحلة","Stage")}</th><th>{text("الموضع","Location")}</th></tr></thead><tbody>
   {inspectionDefects.filter(d=>inspections.some(i=>i.id===d.inspection_id&&i.source_type===sourceType)).map(d=><tr key={d.id}><td>{inspections.find(i=>i.id===d.inspection_id)?.inspection_number||"—"}</td><td>{(()=>{const code=codes.find(c=>c.id===d.defect_code_id);return code?code.code+" · "+label(code):d.defect_code_id.slice(0,8);})()}</td><td>{d.affected_quantity}</td><td>{d.severity}</td><td>{d.operation_stage||"—"}</td><td>{d.defect_location||"—"}</td></tr>)}
   {!inspectionDefects.some(d=>inspections.some(i=>i.id===d.inspection_id&&i.source_type===sourceType))&&<tr><td colSpan={6}>{text("لا توجد عيوب مسجلة.","No defects recorded.")}</td></tr>}
  </tbody></table></div>
  {activeInspection&&<form className="catalog-form" onSubmit={finalizeInspection}><h3><CheckCircle2 size={17}/>{text("اعتماد قرار الفحص","Finalize Disposition")}</h3><div className="form-grid"><label>{text("مقبول","Accepted")}<input type="number" min="0" step="0.000001" value={accepted} onChange={e=>setAccepted(e.target.value)}/></label><label>{text("إعادة تشغيل","Rework")}<input type="number" min="0" step="0.000001" value={reworkQty} onChange={e=>setReworkQty(e.target.value)}/></label><label>{text("هالك نهائي","Scrapped")}<input type="number" min="0" step="0.000001" value={scrapped} onChange={e=>setScrapped(e.target.value)}/></label><label>{text("سبب القرار","Reason")}<input value={decisionReason} onChange={e=>setDecisionReason(e.target.value)}/></label></div><div className="catalog-form-actions"><button className="catalog-button" type="button" onClick={()=>setActiveInspection("")}>{text("إلغاء","Cancel")}</button><button className="catalog-button primary" disabled={!canWrite||saving}>{text("اعتماد نهائي","Finalize")}</button></div></form>}
  <div className="table-container"><h3><Wrench size={17}/>{text("أوامر إعادة التشغيل","Rework Orders")}</h3><p>{text("تأكيد الإصلاح هنا يحدّث حالة أمر إعادة التشغيل فقط؛ صرف خامات الإصلاح وتكلفته الإضافية لم يُربطا بعد بالمخزون والتكلفة.","This action currently updates rework status only; repair material issues and additional cost are not yet posted to inventory or job costing.")}</p><table><thead><tr><th>{text("رقم الأمر","Rework no.")}</th><th>{text("الأمر الأصلي","Source job")}</th><th>{text("الكمية","Quantity")}</th><th>{text("الحالة","Status")}</th><th>{text("الإجراء","Action")}</th></tr></thead><tbody>
   {reworks.filter(x=>x.source_type===sourceType).map(x=><tr key={x.id}><td>{x.rework_number}</td><td>{sourceName(x.source_type,x.source_id)}</td><td>{x.rework_quantity}</td><td>{x.status}</td><td>{x.status!=="completed"&&<button className="catalog-button" disabled={!canWrite||saving} onClick={()=>void completeRework(x.id)}><CheckCircle2 size={14}/>{text("تأكيد الإصلاح (التكلفة معلقة)","Mark repaired (cost pending)")}</button>}{x.status==="completed"&&!x.reinspection_id&&<span><AlertTriangle size={14}/>{text("بانتظار إعادة الفحص","Awaiting reinspection")}</span>}</td></tr>)}
   {!reworks.some(x=>x.source_type===sourceType)&&<tr><td colSpan={5}>{text("لا توجد أوامر إعادة تشغيل.","No rework orders.")}</td></tr>}
  </tbody></table></div>
  <div className="catalog-form"><h3>{text("دليل أسباب العيوب","Defect Code Catalog")}</h3>
   {codes.map(c=><div key={c.id} className="form-grid"><strong>{c.code} · {label(c)}</strong><span>{c.category} · {c.default_severity}</span><span>{c.is_active?text("نشط","Active"):text("موقوف","Inactive")}</span>{canWrite&&(c.is_active?<button type="button" className="catalog-button" disabled={saving} onClick={()=>void deactivateDefectCode(c.id)}>{text("إيقاف","Deactivate")}</button>:<button type="button" className="catalog-button" disabled={saving} onClick={()=>void reactivateDefectCode(c)}>{text("إعادة تفعيل","Reactivate")}</button>)}</div>)}
   {canWrite&&<form onSubmit={saveDefectCode}><h4>{text("إضافة سبب عيب جديد","Add defect code")}</h4><div className="form-grid">
    <label>{text("الكود","Code")}<input required value={newCode.code} onChange={e=>setNewCode(v=>({...v,code:e.target.value}))}/></label>
    <label>{text("الاسم العربي","Arabic name")}<input required value={newCode.name_ar} onChange={e=>setNewCode(v=>({...v,name_ar:e.target.value}))}/></label>
    <label>{text("الاسم الإنجليزي","English name")}<input required value={newCode.name_en} onChange={e=>setNewCode(v=>({...v,name_en:e.target.value}))}/></label>
    <label>{text("الفئة","Category")}<select value={newCode.category} onChange={e=>setNewCode(v=>({...v,category:e.target.value}))}>{["fabric","cutting","sewing","measurement","color","printing","finishing","other"].map(x=><option key={x}>{x}</option>)}</select></label>
    <label>{text("الخطورة الافتراضية","Default severity")}<select value={newCode.severity} onChange={e=>setNewCode(v=>({...v,severity:e.target.value}))}><option value="low">low</option><option value="medium">medium</option><option value="high">high</option><option value="critical">critical</option></select></label>
   </div><div className="catalog-form-actions"><button className="catalog-button primary" disabled={saving}>{text("إضافة للدليل","Add to catalog")}</button></div></form>}
  </div>
  {loading&&<p>{text("جارٍ التحميل…","Loading…")}</p>}
 </section>;
}
