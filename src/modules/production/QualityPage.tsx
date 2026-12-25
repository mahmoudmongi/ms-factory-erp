import { useEffect, useMemo, useState, type FormEvent } from "react";
import { ClipboardCheck, RefreshCw, Plus, CheckCircle2, Wrench, AlertTriangle } from "lucide-react";
import type { Language } from "../../i18n";
import { supabase } from "../../lib/supabase";
import { getErpScope, getDatabaseError, fetchAllRows, fetchRowsInChunks, localDateString } from "../../lib/erp";
import { nextDocumentNumber } from "../../lib/documentNumber";
import { useErpRealtimeRefresh } from "../../lib/realtime";
import SearchSelect from "../../components/SearchSelect";
import PlaceholderSelect from "../../components/PlaceholderSelect";
import DateInput from "../../components/DateInput";
import {shortDocumentNumber, shortJournalNumber, currencyLabel, formatDate, originalNote } from "../../lib/format";
import { movementTypeLabel } from "../../lib/labels";

type SourceType = "production_order" | "subcontract_job";
type Source = { id:string; code:string; product_id:string; planned_quantity:number; status:string; source_type:SourceType };
type DefectCode = { id:string; code:string; name_ar:string; name_en:string; default_severity:string; category:string; is_active:boolean };
type Inspection = { id:string; inspection_number:string; source_type:SourceType; source_id:string; presented_quantity:number; inspection_type:string; status:string; inspected_at:string; inspector_name:string };
type Disposition = { id:string; inspection_id:string; decision:string; quantity:number };
type InspectionDefect = { id:string; inspection_id:string; defect_code_id:string; affected_quantity:number; severity:string; operation_stage:string|null; defect_location:string|null };
type Rework = { id:string; rework_number:string; source_type:SourceType; source_id:string; source_inspection_id:string; rework_quantity:number; completed_quantity:number; status:string; due_date:string|null; reinspection_id:string|null; additional_cost_base:number; cost_center_id:string|null };
type ReworkMaterialTransaction = { id:string; rework_order_id:string; reference_code:string; movement_type:string; product_id:string; variant_id:string|null; quantity:number; unit_code:string; unit_cost:number; warehouse_id:string|null; created_at:string };
type ReworkCostEntry = { id:string; production_rework_order_id:string; description:string; amount:number; currency_code:string; exchange_rate:number; cost_date:string; journal_id:string|null };
type QualityAccess = {can_view:boolean;can_inspect:boolean;can_approve:boolean;can_rework:boolean;can_manage_catalog:boolean};
type ReworkProduct = { id:string; sku:string; name_ar:string; name_en:string; product_kind:string; base_unit:string };
type ReworkVariant = { id:string; product_id:string; size_code:string|null; color_code:string|null; barcode:string|null };
type ReworkWarehouse = { id:string; code:string; name_ar:string; name_en:string; warehouse_type:string };
type ReworkCostCenter = { id:string; code:string; name_ar:string; name_en:string|null };
type DefectDraft = { defect_code_id:string; affected_quantity:string; severity:string; operation_stage:string; defect_location:string };

export default function QualityPage({language,isActive=true}:{language:Language;isActive?:boolean}){
 const ar=language==="ar";
 const [qualityAccess,setQualityAccess]=useState<QualityAccess>({can_view:false,can_inspect:false,can_approve:false,can_rework:false,can_manage_catalog:false});
 const canInspect=qualityAccess.can_inspect,canApprove=qualityAccess.can_approve,canRework=qualityAccess.can_rework,canCatalog=qualityAccess.can_manage_catalog;
 const [sourceType,setSourceType]=useState<SourceType>("production_order");
 const [organizationId,setOrganizationId]=useState("");
 const [newCode,setNewCode]=useState({code:"",name_ar:"",name_en:"",category:"other",severity:"medium"});
 const [sources,setSources]=useState<Source[]>([]);
 const [codes,setCodes]=useState<DefectCode[]>([]);
 const [inspections,setInspections]=useState<Inspection[]>([]),[dispositions,setDispositions]=useState<Disposition[]>([]),[inspectionDefects,setInspectionDefects]=useState<InspectionDefect[]>([]);
 const [reworks,setReworks]=useState<Rework[]>([]);
 const [reworkMaterials,setReworkMaterials]=useState<ReworkMaterialTransaction[]>([]);
 const [reworkCosts,setReworkCosts]=useState<ReworkCostEntry[]>([]);
 const [reworkJournalNumbers,setReworkJournalNumbers]=useState<Map<string,string>>(new Map());
 const [reworkProducts,setReworkProducts]=useState<ReworkProduct[]>([]);
 const [reworkVariants,setReworkVariants]=useState<ReworkVariant[]>([]);
 const [reworkWarehouses,setReworkWarehouses]=useState<ReworkWarehouse[]>([]);
 const [reworkCostCenters,setReworkCostCenters]=useState<ReworkCostCenter[]>([]);
 const [costCenterDraft,setCostCenterDraft]=useState("");
 const [baseCurrency,setBaseCurrency]=useState("EGP"),[reworkCurrencies,setReworkCurrencies]=useState<string[]>(["EGP"]);
 const [selectedReworkId,setSelectedReworkId]=useState("");
 const [materialDraft,setMaterialDraft]=useState({product_id:"",variant_id:"",warehouse_id:"",movement_type:"issued",quantity:""});
 const [costDraft,setCostDraft]=useState({description:"",amount:"",currency_code:"",exchange_rate:"1",cost_date:localDateString()});
 const [loading,setLoading]=useState(true),[saving,setSaving]=useState(false);
 const [error,setError]=useState(""),[notice,setNotice]=useState("");
 const [sourceId,setSourceId]=useState(""),[inspectionType,setInspectionType]=useState<"full"|"sample"|"reinspection">("full");
 const [previousInspectionId,setPreviousInspectionId]=useState(""),[reworkOrderId,setReworkOrderId]=useState("");
 const [inspectionNumber,setInspectionNumber]=useState(""),[presentedQuantity,setPresentedQuantity]=useState(""),[inspector,setInspector]=useState("");
 const [defectDrafts,setDefectDrafts]=useState<DefectDraft[]>([{defect_code_id:"",affected_quantity:"",severity:"medium",operation_stage:"",defect_location:""}]);
 const [activeInspection,setActiveInspection]=useState(""),[accepted,setAccepted]=useState(""),[reworkQty,setReworkQty]=useState(""),[scrapped,setScrapped]=useState(""),[decisionReason,setDecisionReason]=useState("");

 async function load(){
  if(!supabase){setLoading(false);setError(ar?"اتصال قاعدة البيانات غير مهيأ. تحقق من إعدادات الاتصال ثم حاول مرة أخرى.":"Supabase is not configured.");return;}
  setLoading(true);setError("");
  try{
   const scope=await getErpScope();
   const accessResult=await (supabase as any).rpc("get_my_quality_access",{p_branch_id:scope.branchId});
   if(accessResult.error)throw accessResult.error;
   const accessRow=Array.isArray(accessResult.data)?accessResult.data[0]:accessResult.data;
   const access:QualityAccess={can_view:!!accessRow?.can_view,can_inspect:!!accessRow?.can_inspect,can_approve:!!accessRow?.can_approve,can_rework:!!accessRow?.can_rework,can_manage_catalog:!!accessRow?.can_manage_catalog};
   setQualityAccess(access);
   if(!access.can_view){setError(ar?"ليس لديك صلاحية عرض الجودة في هذا الفرع.":"You do not have quality view access for this branch.");return;}
   const [orders,jobs,dc,qi,rw,products,warehouses,org,currencies,costCenters]=await Promise.all([
    fetchAllRows((supabase as any).from("production_orders").select("id,order_number,product_id,planned_quantity,status").eq("branch_id",scope.branchId).order("created_at",{ascending:false})),
    fetchAllRows((supabase as any).from("subcontract_jobs").select("id,job_number,product_id,planned_quantity,status").eq("branch_id",scope.branchId).order("created_at",{ascending:false})),
    fetchAllRows((supabase as any).from("quality_defect_codes").select("id,code,name_ar,name_en,default_severity,category,is_active").eq("organization_id",scope.organizationId).order("code")),
    fetchAllRows((supabase as any).from("quality_inspections").select("id,inspection_number,source_type,source_id,presented_quantity,inspection_type,status,inspected_at,inspector_name").eq("branch_id",scope.branchId).order("inspected_at",{ascending:false})),
    fetchAllRows((supabase as any).from("production_rework_orders").select("id,rework_number,source_type,source_id,source_inspection_id,rework_quantity,completed_quantity,status,due_date,reinspection_id,additional_cost_base,cost_center_id").eq("branch_id",scope.branchId).order("created_at",{ascending:false})),
    fetchAllRows((supabase as any).from("products").select("id,sku,name_ar,name_en,product_kind,base_unit").eq("organization_id",scope.organizationId).eq("is_active",true).neq("product_kind","service").order("sku")),
    fetchAllRows((supabase as any).from("warehouses").select("id,code,name_ar,name_en,warehouse_type").eq("branch_id",scope.branchId).eq("is_active",true).order("code")),
    (supabase as any).from("organizations").select("base_currency").eq("id",scope.organizationId).maybeSingle(),
    fetchAllRows((supabase as any).from("currencies").select("code").order("code")),
    fetchAllRows((supabase as any).from("cost_centers").select("id,code,name_ar,name_en").eq("branch_id",scope.branchId).eq("is_active",true).order("code")),
   ]);
   for(const x of [orders,jobs,dc,qi,rw,products,warehouses,currencies,costCenters])if(x.error)throw x.error;
   // Variants only for the rework-catalog products actually loaded above.
   const reworkProductIds=((products.data||[]) as any[]).map((x:any)=>x.id);
   const variants=reworkProductIds.length?await fetchRowsInChunks<any>((chunk)=>(supabase as any).from("product_variants").select("id,product_id,size_code,color_code,barcode").in("product_id",chunk).order("id"),reworkProductIds):{data:[],error:null};
   if(variants.error)throw variants.error;
   if(org.error)throw org.error;
   const inspectionIds=(qi.data||[]).map((x:any)=>x.id);
   const reworkIds=(rw.data||[]).map((x:any)=>x.id);
   const [rm,pc,sc]=await Promise.all([
    reworkIds.length?fetchRowsInChunks<any>((chunk)=>(supabase as any).from("quality_rework_material_transactions").select("id,rework_order_id,reference_code,movement_type,product_id,variant_id,quantity,unit_code,unit_cost,warehouse_id,created_at").in("rework_order_id",chunk).order("created_at",{ascending:false}),reworkIds):{data:[],error:null},
    reworkIds.length?fetchRowsInChunks<any>((chunk)=>(supabase as any).from("production_cost_entries").select("id,production_rework_order_id,description,amount,currency_code,exchange_rate,cost_date,journal_id").in("production_rework_order_id",chunk),reworkIds):{data:[],error:null},
    reworkIds.length?fetchRowsInChunks<any>((chunk)=>(supabase as any).from("subcontract_job_costs").select("id,production_rework_order_id,description,amount,currency_code,exchange_rate,cost_date,journal_id").in("production_rework_order_id",chunk),reworkIds):{data:[],error:null}
   ]);
   for(const x of [rm,pc,sc])if(x.error)throw x.error;
   const reworkCostJournalIds=[...new Set([...(pc.data||[]),...(sc.data||[])].map((x:any)=>x.journal_id).filter(Boolean))];
   const [dp,df,reworkJournals]=await Promise.all([
    inspectionIds.length?fetchRowsInChunks<any>((chunk)=>(supabase as any).from("quality_dispositions").select("id,inspection_id,decision,quantity").in("inspection_id",chunk),inspectionIds):{data:[],error:null},
    inspectionIds.length?fetchRowsInChunks<any>((chunk)=>(supabase as any).from("quality_inspection_defects").select("id,inspection_id,defect_code_id,affected_quantity,severity,operation_stage,defect_location").in("inspection_id",chunk),inspectionIds):{data:[],error:null},
    reworkCostJournalIds.length?fetchRowsInChunks<any>((chunk)=>(supabase as any).from("journals").select("id,journal_number").in("id",chunk),reworkCostJournalIds):{data:[],error:null}
   ]);
   if(dp.error)throw dp.error;
   if(df.error)throw df.error;
   const all:Source[]=[
    ...(orders.data||[]).map((x:any)=>({id:x.id,code:x.order_number,product_id:x.product_id,planned_quantity:Number(x.planned_quantity),status:x.status,source_type:"production_order" as const})),
    ...(jobs.data||[]).map((x:any)=>({id:x.id,code:x.job_number,product_id:x.product_id,planned_quantity:Number(x.planned_quantity),status:x.status,source_type:"subcontract_job" as const}))
   ];
   const reworkJournalMap=new Map(((reworkJournals.data||[]) as any[]).map((x:any)=>[x.id,x.journal_number]));
   setOrganizationId(scope.organizationId);setSources(all);setCodes((dc.data||[]) as DefectCode[]);setInspections((qi.data||[]) as Inspection[]);setDispositions((dp.data||[]) as Disposition[]);setInspectionDefects((df.data||[]) as InspectionDefect[]);setReworks((rw.data||[]) as Rework[]);setReworkMaterials((rm.data||[]) as ReworkMaterialTransaction[]);setReworkCosts([...(pc.data||[]),...(sc.data||[])] as ReworkCostEntry[]);setReworkJournalNumbers(reworkJournalMap);setReworkProducts((products.data||[]) as ReworkProduct[]);setReworkVariants((variants.data||[]) as ReworkVariant[]);setReworkWarehouses((warehouses.data||[]) as ReworkWarehouse[]);setReworkCostCenters((costCenters.data||[]) as ReworkCostCenter[]);
   const base=(org.data as any)?.base_currency||"EGP";setBaseCurrency(base);const currencyCodes=(currencies.data||[]).map((x:any)=>x.code as string);setReworkCurrencies(currencyCodes.length?currencyCodes:[base]);setCostDraft(v=>{const chosen=currencyCodes.includes(v.currency_code)?v.currency_code:base;return {...v,currency_code:chosen,exchange_rate:chosen===base?"1":v.exchange_rate};});
   if(!sourceId||!all.some(x=>x.id===sourceId&&x.source_type===sourceType))setSourceId(all.find(x=>x.source_type===sourceType)?.id||"");
   if(dc.data?.length){const activeCodes=dc.data.filter((c:any)=>c.is_active);if(activeCodes.length)setDefectDrafts(rows=>rows.map(row=>row.defect_code_id?row:{...row,defect_code_id:activeCodes[0].id,severity:activeCodes[0].default_severity}));}
  }catch(e){setError(getDatabaseError(e,language));}finally{setLoading(false);}
 }
 useEffect(()=>{ if(isActive) void load(); },[language,isActive]);
 useErpRealtimeRefresh(()=>{void load();},["production_orders","subcontract_jobs","production_receipts","subcontract_job_receipts","quality_inspections","quality_dispositions","production_rework_orders","quality_rework_material_transactions","production_cost_entries","subcontract_job_costs"],isActive);
 const filteredSources=useMemo(()=>sources.filter(x=>x.source_type===sourceType),[sources,sourceType]);
 const productLabelFor=(productId:string)=>{const p=reworkProducts.find(x=>x.id===productId);return p?(shortDocumentNumber(p.sku)+" · "+(ar?p.name_ar:(p.name_en||p.name_ar))):"—";};
 const sourceName=(_type:SourceType,id:string)=>{const src=sources.find(x=>x.id===id);return src?(shortDocumentNumber(src.code)+" · "+productLabelFor(src.product_id)):"—";};
 const label=(code:DefectCode)=>ar?code.name_ar:code.name_en;
 async function resetDraft(){try{setInspectionNumber(await nextDocumentNumber("QI"));}catch(e){setError(getDatabaseError(e,language));}setPresentedQuantity("");setInspector("");setDefectDrafts([{defect_code_id:codes.find(c=>c.is_active)?.id||"",affected_quantity:"",severity:codes.find(c=>c.is_active)?.default_severity||"medium",operation_stage:"",defect_location:""}]);setPreviousInspectionId("");setReworkOrderId("");setInspectionType("full");}
 useEffect(()=>{void resetDraft();},[]);
 async function createInspection(e:FormEvent<HTMLFormElement>){
  e.preventDefault();if(!supabase||!sourceId||Number(presentedQuantity)<=0||!inspectionNumber){setError(ar?"أكمل بيانات الفحص والكمية":"Complete inspection details and quantity");return;}
  if(inspectionType==="reinspection"&&(!previousInspectionId||!reworkOrderId)){setError(ar?"إعادة الفحص تتطلب ربط أمر إعادة تشغيل مكتمل والفحص الأصلي":"Reinspection requires a completed rework order and its original inspection");return;}
  setSaving(true);setError("");setNotice("");
  try{
   const defects=defectDrafts.filter(d=>d.defect_code_id&&Number(d.affected_quantity)>0).map(d=>({defect_code_id:d.defect_code_id,affected_quantity:Number(d.affected_quantity),severity:d.severity,operation_stage:d.operation_stage||null,defect_location:d.defect_location||null}));
   const {error}=await (supabase as any).rpc("create_quality_inspection",{p_source_type:sourceType,p_source_id:sourceId,p_inspection_number:inspectionNumber,p_presented_quantity:Number(presentedQuantity),p_inspection_type:inspectionType,p_inspector_name:inspector||null,p_inspected_at:new Date().toISOString(),p_previous_inspection_id:previousInspectionId||null,p_rework_order_id:reworkOrderId||null,p_notes:null,p_defects:defects});
   if(error)throw error;setNotice(ar?"تم تسجيل الفحص. راجع الكميات ثم اعتمد القرار.":"Inspection saved. Review quantities and finalize the disposition.");await resetDraft();await load();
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
 async function recordReworkMaterial(e:FormEvent<HTMLFormElement>){
  e.preventDefault();if(!supabase||!selectedReworkId)return;
  const qty=Number(materialDraft.quantity);
  const variantsForProduct=reworkVariants.filter(v=>v.product_id===materialDraft.product_id);
  if(!materialDraft.product_id||!Number.isFinite(qty)||qty<=0||(variantsForProduct.length>0&&!materialDraft.variant_id)||(["issued","returned"].includes(materialDraft.movement_type)&&!materialDraft.warehouse_id)){
   setError(ar?"أكمل بيانات الخامة والكمية والمخزن المطلوب.":"Select a material, valid quantity and required warehouse.");return;
  }
  setSaving(true);setError("");setNotice("");
  try{
   const {error}=await (supabase as any).rpc("record_quality_rework_materials",{p_rework_order_id:selectedReworkId,p_lines:[{
    reference_code:crypto.randomUUID(),movement_type:materialDraft.movement_type,product_id:materialDraft.product_id,
    quantity:qty,variant_id:materialDraft.variant_id||null,warehouse_id:["issued","returned"].includes(materialDraft.movement_type)?materialDraft.warehouse_id:null
   }]});
   if(error)throw error;
   setMaterialDraft(v=>({...v,quantity:""}));setNotice(ar?"تم تسجيل حركة خامة الإصلاح وربطها بالمخزون.":"Rework material transaction recorded and linked to inventory.");await load();
  }catch(e){setError(getDatabaseError(e,language));}finally{setSaving(false);}
 }
 async function addReworkCost(e:FormEvent<HTMLFormElement>){
  e.preventDefault();if(!supabase||!selectedReworkId)return;
  const amount=Number(costDraft.amount),rate=Number(costDraft.exchange_rate);
  if(!costDraft.description.trim()||!Number.isFinite(amount)||amount<=0||!Number.isFinite(rate)||rate<=0||!costDraft.currency_code||!costDraft.cost_date){
   setError(ar?"أكمل وصف التكلفة والمبلغ والعملة وسعر الصرف والتاريخ.":"Enter description, amount, currency, exchange rate and date.");return;
  }
  setSaving(true);setError("");setNotice("");
  try{
   const {error}=await (supabase as any).rpc("add_quality_rework_cost",{p_rework_order_id:selectedReworkId,p_reference:crypto.randomUUID(),
    p_description:costDraft.description.trim(),p_amount:amount,p_currency_code:costDraft.currency_code,p_exchange_rate:rate,p_cost_date:costDraft.cost_date});
   if(error)throw error;
   setCostDraft(v=>({...v,description:"",amount:""}));setNotice(ar?"تم تسجيل التكلفة وربطها بتكلفة أمر التشغيل والقيد المحاسبي.":"Cost recorded and linked to the job cost and accounting journal.");await load();
  }catch(e){setError(getDatabaseError(e,language));}finally{setSaving(false);}
 }
 async function saveReworkCostCenter(e:FormEvent<HTMLFormElement>){
  e.preventDefault();if(!supabase||!selectedReworkId)return;
  setSaving(true);setError("");setNotice("");
  try{
   const {error}=await (supabase as any).rpc("set_quality_rework_cost_center",{p_rework_order_id:selectedReworkId,p_cost_center_id:costCenterDraft||null});
   if(error)throw error;
   setNotice(ar?"تم ربط مركز التكلفة بأمر إعادة التشغيل وسيُستخدم في قيود الخامات والتكاليف.":"Cost center linked to the rework order and will be applied to material and cost journals.");await load();
  }catch(e){setError(getDatabaseError(e,language));}finally{setSaving(false);}
 }
 async function completeRework(id:string){
  if(!supabase)return;setSaving(true);setError("");
  try{const {error}=await (supabase as any).rpc("complete_quality_rework",{p_rework_order_id:id,p_notes:ar?"تم الإصلاح وجاهز لإعادة الفحص":"Repair completed; ready for reinspection"});if(error)throw error;setNotice(ar?"تم إغلاق أمر إعادة التشغيل وأصبح جاهزاً لإعادة الفحص.":"Rework completed; batch is ready for reinspection.");await load();}
  catch(e){setError(getDatabaseError(e,language));}finally{setSaving(false);}
 }
 const text=(arValue:string,enValue:string)=>ar?arValue:enValue;
 const inspectionStatusLabel=(s:string)=>s==="draft"?text("مسودة","Draft"):s==="finalized"?text("معتمد","Finalized"):s==="cancelled"?text("ملغى","Cancelled"):"—";
 const inspectionTypeLabel=(s:string)=>s==="full"?text("كامل","Full"):s==="sample"?text("عينة","Sample"):s==="reinspection"?text("إعادة فحص","Reinspection"):"—";
 const severityLabel=(s:string)=>s==="low"?text("منخفض","Low"):s==="medium"?text("متوسط","Medium"):s==="high"?text("مرتفع","High"):s==="critical"?text("حرج","Critical"):"—";
 const reworkStatusLabel=(s:string)=>s==="open"?text("مفتوح","Open"):s==="in_progress"?text("قيد التنفيذ","In progress"):s==="completed"?text("مكتمل","Completed"):s==="cancelled"?text("ملغي","Cancelled"):"—";
 const sourceStatusLabel=(s:string)=>s==="draft"?text("مسودة","Draft"):s==="released"?text("معتمد للصرف","Released"):s==="in_progress"?text("قيد التنفيذ","In progress"):s==="ready_to_receive"?text("جاهز للاستلام","Ready to receive"):s==="completed"?text("مكتمل","Completed"):s==="cancelled"?text("ملغي","Cancelled"):"—";
 const categoryLabel=(s:string)=>({fabric:text("قماش","Fabric"),cutting:text("تقطيع","Cutting"),sewing:text("خياطة","Sewing"),measurement:text("مقاسات","Measurement"),color:text("لون","Color"),printing:text("طباعة","Printing"),finishing:text("تشطيب","Finishing"),other:text("أخرى","Other")}[s]||"—");
 const reworkMovementLabel=(s:string)=>s==="issued"?text("صرف من المخزن","Issue from warehouse"):s==="returned"?text("إرجاع للمخزن","Return to warehouse"):s==="consumed"?text("مستهلك في الإصلاح","Consumed in repair"):s==="waste"?text("هالك إصلاح","Repair waste"):movementTypeLabel(s,ar);
 return <section className="module-page" dir={ar?"rtl":"ltr"}>
  <div className="module-toolbar"><div><h2><ClipboardCheck size={20} style={{verticalAlign:"middle",marginInlineEnd:8}}/>{text("فحص الجودة وإعادة التشغيل","Quality Inspection & Rework")}</h2><p>{text("بوابة إلزامية قبل دخول الإنتاج التام للمخزون، مع سجل للعيوب وقرارات الفحص وإعادة التشغيل.","Mandatory quality gate before finished output enters inventory, with defect history and rework tracking.")}</p></div><button className="catalog-button" onClick={()=>void load()} disabled={loading}><RefreshCw size={15}/>{text("تحديث","Refresh")}</button></div>
  {error&&<div className="auth-message error" role="alert">{error}</div>}{notice&&<div className="auth-message success">{notice}</div>}
  <div className="inventory-tabs"><button className={sourceType==="production_order"?"selected":""} onClick={()=>{setSourceType("production_order");setSourceId("");setSelectedReworkId("");}}>{text("التصنيع الداخلي","In-house")}</button><button className={sourceType==="subcontract_job"?"selected":""} onClick={()=>{setSourceType("subcontract_job");setSourceId("");setSelectedReworkId("");}}>{text("التصنيع لدى الغير","Subcontracting")}</button></div>
  <form className="catalog-form" onSubmit={createInspection}>
   <h3><Plus size={17}/>{text("تسجيل فحص جديد","New Inspection")}</h3>{!canInspect&&!canApprove&&!canRework&&!canCatalog&&<p>{text("صلاحية قراءة فقط؛ لا يمكن تسجيل قرارات أو تغييرات.","Read-only access; changes are disabled.")}</p>}
   <div className="form-grid">
    <label>{text("أمر الإنتاج / التصنيع","Production / manufacturing order")}<PlaceholderSelect required value={sourceId} hint={text("اختر الأمر","Select job")} onChange={e=>setSourceId(e.target.value)}>{filteredSources.map(x=><option key={x.id} value={x.id}>{productLabelFor(x.product_id)} · {shortDocumentNumber(x.code)} · {sourceStatusLabel(x.status)}</option>)}</PlaceholderSelect></label>
    <label>{text("نوع الفحص","Inspection type")}<select value={inspectionType} onChange={e=>setInspectionType(e.target.value as any)}><option value="full">{text("كامل","Full")}</option><option value="sample">{text("عينة","Sample")}</option><option value="reinspection">{text("إعادة فحص بعد الإصلاح","Reinspection")}</option></select></label>
    <label>{text("رقم الفحص","Inspection no.")}<input required value={inspectionNumber} onChange={e=>setInspectionNumber(e.target.value)} placeholder="QI-0001"/></label>
    <label>{text("الكمية المعروضة للفحص","Presented quantity")}<input required type="number" min="0.000001" step="0.000001" value={presentedQuantity} onChange={e=>setPresentedQuantity(e.target.value)}/></label>
    <label>{text("اسم المفتش","Inspector")}<input value={inspector} onChange={e=>setInspector(e.target.value)}/></label>
    {inspectionType==="reinspection"&&<><label>{text("الفحص الأصلي","Original inspection")}<PlaceholderSelect required value={previousInspectionId} hint={text("اختر الفحص الأصلي","Select original inspection")} onChange={e=>{setPreviousInspectionId(e.target.value);setReworkOrderId("");}}>{inspections.filter(x=>x.source_type===sourceType&&x.source_id===sourceId&&x.status==="finalized"&&reworks.some(rw=>rw.source_inspection_id===x.id&&rw.status==="completed"&&!rw.reinspection_id)).map(x=><option key={x.id} value={x.id}>{shortDocumentNumber(x.inspection_number)}</option>)}</PlaceholderSelect></label><label>{text("أمر إعادة التشغيل المكتمل","Completed rework order")}<PlaceholderSelect required value={reworkOrderId} hint={text("اختر أمر إعادة التشغيل","Select rework order")} onChange={e=>{setReworkOrderId(e.target.value);const rw=reworks.find(x=>x.id===e.target.value);if(rw)setPresentedQuantity(String(rw.rework_quantity));}}>{reworks.filter(x=>x.source_type===sourceType&&x.source_id===sourceId&&x.source_inspection_id===previousInspectionId&&x.status==="completed"&&!x.reinspection_id).map(x=><option key={x.id} value={x.id}>{shortDocumentNumber(x.rework_number)} · {x.rework_quantity}</option>)}</PlaceholderSelect></label></>}
   </div>
   <h4>{text("تسجيل عيب (اختياري)","Record a defect (optional)")}</h4>
   {defectDrafts.map((d,index)=><div className="form-grid" key={index}>
    <label>{text("نوع العيب","Defect type")}<PlaceholderSelect value={d.defect_code_id} hint={text("اختر نوع العيب","Select defect type")} onChange={e=>setDefectDrafts(rows=>rows.map((row,i)=>i===index?{...row,defect_code_id:e.target.value,severity:codes.find(c=>c.id===e.target.value)?.default_severity||row.severity}:row))}>{codes.filter(c=>c.is_active).map(c=><option key={c.id} value={c.id}>{shortDocumentNumber(c.code)} · {label(c)}</option>)}</PlaceholderSelect></label>
    <label>{text("الكمية المتأثرة","Affected quantity")}<input type="number" min="0" step="0.000001" value={d.affected_quantity} onChange={e=>setDefectDrafts(rows=>rows.map((row,i)=>i===index?{...row,affected_quantity:e.target.value}:row))}/></label>
    <label>{text("الخطورة","Severity")}<select value={d.severity} onChange={e=>setDefectDrafts(rows=>rows.map((row,i)=>i===index?{...row,severity:e.target.value}:row))}><option value="low">{text("منخفض","Low")}</option><option value="medium">{text("متوسط","Medium")}</option><option value="high">{text("مرتفع","High")}</option><option value="critical">{text("حرج","Critical")}</option></select></label>
    <label>{text("مرحلة التشغيل","Operation stage")}<input value={d.operation_stage} onChange={e=>setDefectDrafts(rows=>rows.map((row,i)=>i===index?{...row,operation_stage:e.target.value}:row))}/></label>
    <label>{text("موضع العيب","Defect location")}<input value={d.defect_location} onChange={e=>setDefectDrafts(rows=>rows.map((row,i)=>i===index?{...row,defect_location:e.target.value}:row))}/></label>
    <button type="button" className="catalog-button" onClick={()=>setDefectDrafts(rows=>rows.length>1?rows.filter((_,i)=>i!==index):[{defect_code_id:"",affected_quantity:"",severity:"medium",operation_stage:"",defect_location:""}])}>{text("حذف العيب","Remove defect")}</button>
   </div>)}
   <button type="button" className="catalog-button" onClick={()=>setDefectDrafts(rows=>[...rows,{defect_code_id:codes[0]?.id||"",affected_quantity:"",severity:codes[0]?.default_severity||"medium",operation_stage:"",defect_location:""}])}><Plus size={14}/>{text("إضافة عيب آخر","Add another defect")}</button>
   <div className="catalog-form-actions"><button className="catalog-button primary" disabled={!canInspect||saving||loading||!filteredSources.length}><Plus size={15}/>{text("حفظ الفحص","Save Inspection")}</button></div>
  </form>
  <div className="panel catalog-table-panel"><h3>{text("الفحوص المسجلة","Recorded Inspections")}</h3><div className="table-wrap"><table><thead><tr><th>{text("رقم الفحص","Inspection")}</th><th>{text("الأمر","Job")}</th><th>{text("الكمية","Quantity")}</th><th>{text("النوع","Type")}</th><th>{text("الحالة","Status")}</th><th>{text("مقبول / إصلاح / هالك","Accepted / Rework / Scrap")}</th><th>{text("القرار","Disposition")}</th></tr></thead><tbody>
   {inspections.filter(x=>x.source_type===sourceType).map(x=><tr key={x.id}><td>{shortDocumentNumber(x.inspection_number)}</td><td>{sourceName(x.source_type,x.source_id)}</td><td>{x.presented_quantity}</td><td>{inspectionTypeLabel(x.inspection_type)}</td><td>{inspectionStatusLabel(x.status)}</td><td>{(()=>{const rows=dispositions.filter(d=>d.inspection_id===x.id);const amount=(decision:string)=>rows.filter(d=>d.decision===decision).reduce((sum,d)=>sum+Number(d.quantity),0);return rows.length?`${amount("accepted")} / ${amount("rework")} / ${amount("scrapped")}`:"—";})()}</td><td>{x.status==="draft"?<><button className="catalog-button" disabled={!canApprove} onClick={()=>{setActiveInspection(x.id);setAccepted(String(x.presented_quantity));setReworkQty("0");setScrapped("0");setDecisionReason("");}}>{text("تسجيل قرار الجودة","Record quality decision")}</button> <button type="button" className="catalog-button" disabled={!canInspect||saving} onClick={()=>void cancelInspection(x.id)}>{text("إلغاء المسودة","Cancel draft")}</button></>:x.status==="cancelled"?text("ملغى","Cancelled"):text("معتمد","Finalized")} </td></tr>)}
   {!inspections.some(x=>x.source_type===sourceType)&&<tr><td colSpan={7}><div className="empty-state">{text("لا توجد فحوص بعد.","No inspections yet.")}</div></td></tr>}
  </tbody><tfoot><tr><th>{text("الإجمالي","Total")}: {inspections.filter(x=>x.source_type===sourceType).length}</th><th/><th>{inspections.filter(x=>x.source_type===sourceType).reduce((s,x)=>s+Number(x.presented_quantity||0),0).toLocaleString("en-US")}</th><th/><th/><th/><th/></tr></tfoot></table></div><p>{text("عند الاستلام، استخدم كمية المقبول + الهالك فقط؛ كمية إعادة التشغيل لا تدخل المخزون حتى اجتياز إعادة الفحص.","At receipt, enter accepted + scrapped quantities only; rework stays out of inventory until it passes reinspection.")}</p></div>
  <div className="panel catalog-table-panel"><h3>{text("تفاصيل العيوب المسجلة","Recorded Defect Details")}</h3><div className="table-wrap"><table><thead><tr><th>{text("الفحص","Inspection")}</th><th>{text("سبب العيب","Defect")}</th><th>{text("الكمية المتأثرة","Affected qty")}</th><th>{text("الخطورة","Severity")}</th><th>{text("المرحلة","Stage")}</th><th>{text("الموضع","Location")}</th></tr></thead><tbody>
   {inspectionDefects.filter(d=>inspections.some(i=>i.id===d.inspection_id&&i.source_type===sourceType)).map(d=><tr key={d.id}><td>{shortDocumentNumber(inspections.find(i=>i.id===d.inspection_id)?.inspection_number||"")||"—"}</td><td>{(()=>{const code=codes.find(c=>c.id===d.defect_code_id);return code?shortDocumentNumber(code.code)+" · "+label(code):"—";})()}</td><td>{d.affected_quantity}</td><td>{severityLabel(d.severity)}</td><td>{d.operation_stage||"—"}</td><td>{d.defect_location||"—"}</td></tr>)}
   {!inspectionDefects.some(d=>inspections.some(i=>i.id===d.inspection_id&&i.source_type===sourceType))&&<tr><td colSpan={6}><div className="empty-state">{text("لا توجد عيوب مسجلة.","No defects recorded.")}</div></td></tr>}</tbody><tfoot><tr><th>{text("الإجمالي","Total")}: {inspectionDefects.filter(d=>inspections.some(i=>i.id===d.inspection_id&&i.source_type===sourceType)).length}</th><th/><th>{inspectionDefects.filter(d=>inspections.some(i=>i.id===d.inspection_id&&i.source_type===sourceType)).reduce((s,d)=>s+Number(d.affected_quantity||0),0).toLocaleString("en-US")}</th><th/><th/><th/></tr></tfoot></table></div></div>
  
  {activeInspection&&<form className="catalog-form" onSubmit={finalizeInspection}><h3><CheckCircle2 size={17}/>{text("اعتماد قرار الفحص","Finalize Disposition")}</h3><div className="form-grid"><label>{text("مقبول","Accepted")}<input type="number" min="0" step="0.000001" value={accepted} onChange={e=>setAccepted(e.target.value)}/></label><label>{text("إعادة تشغيل","Rework")}<input type="number" min="0" step="0.000001" value={reworkQty} onChange={e=>setReworkQty(e.target.value)}/></label><label>{text("هالك نهائي","Scrapped")}<input type="number" min="0" step="0.000001" value={scrapped} onChange={e=>setScrapped(e.target.value)}/></label><label>{text("سبب القرار","Reason")}<input value={decisionReason} onChange={e=>setDecisionReason(e.target.value)}/></label></div><div className="catalog-form-actions"><button className="catalog-button" type="button" onClick={()=>setActiveInspection("")}>{text("إلغاء","Cancel")}</button><button className="catalog-button primary" disabled={!canApprove||saving}>{text("اعتماد قرار الجودة","Finalize quality decision")}</button></div></form>}
  <div className="panel catalog-table-panel"><h3><Wrench size={17}/>{text("أوامر إعادة التشغيل","Rework Orders")}</h3><p>{text("سجّل خامات الإصلاح وصرفها أو إرجاعها، وسجّل التكلفة الإضافية قبل تأكيد الإصلاح وإعادة الفحص.","Record repair materials, stock issues/returns and additional costs before completing repair and reinspection.")}</p><div className="table-wrap"><table><thead><tr><th>{text("رقم الأمر","Rework no.")}</th><th>{text("الأمر الأصلي","Source job")}</th><th>{text("الكمية","Quantity")}</th><th>{text("تكلفة الإصلاح","Additional cost")}</th><th>{text("الحالة","Status")}</th><th>{text("الإجراءات","Actions")}</th></tr></thead><tbody>
   {reworks.filter(x=>x.source_type===sourceType).map(x=><tr key={x.id}><td>{shortDocumentNumber(x.rework_number)}</td><td>{sourceName(x.source_type,x.source_id)}</td><td>{x.rework_quantity}</td><td>{Number(x.additional_cost_base||0).toLocaleString(undefined,{maximumFractionDigits:2})}{"\u00A0"}{currencyLabel(baseCurrency,ar)}</td><td>{reworkStatusLabel(x.status)}</td><td><button type="button" className="catalog-button" onClick={()=>{setSelectedReworkId(selectedReworkId===x.id?"":x.id);setCostCenterDraft(x.cost_center_id||"");}}>{text("المواد والتكاليف","Materials & costs")}</button> {x.status!=="completed"&&<button className="catalog-button" disabled={!canRework||saving} onClick={()=>void completeRework(x.id)}><CheckCircle2 size={14}/>{text("تأكيد اكتمال الإصلاح","Complete repair")}</button>}{x.status==="completed"&&!x.reinspection_id&&<span><AlertTriangle size={14}/>{text("بانتظار إعادة الفحص","Awaiting reinspection")}</span>}</td></tr>)}
   {!reworks.some(x=>x.source_type===sourceType)&&<tr><td colSpan={6}><div className="empty-state">{text("لا توجد أوامر إعادة تشغيل.","No rework orders.")}</div></td></tr>}</tbody><tfoot><tr><th>{text("الإجمالي","Total")}: {reworks.filter(x=>x.source_type===sourceType).length}</th><th/><th>{reworks.filter(x=>x.source_type===sourceType).reduce((s,x)=>s+Number(x.rework_quantity||0),0).toLocaleString("en-US")}</th><th>{reworks.filter(x=>x.source_type===sourceType).reduce((s,x)=>s+Number(x.additional_cost_base||0),0).toLocaleString("en-US",{maximumFractionDigits:2})}{"\u00A0"}{currencyLabel(baseCurrency,ar)}</th><th/><th/></tr></tfoot></table></div></div>
  
  {selectedReworkId&&reworks.some(x=>x.id===selectedReworkId)&&<div className="catalog-form">
   {(()=>{const rw=reworks.find(x=>x.id===selectedReworkId)!;const rows=reworkMaterials.filter(x=>x.rework_order_id===rw.id);const productLabel=(id:string)=>{const p=reworkProducts.find(x=>x.id===id);return p?shortDocumentNumber(p.sku)+" · "+(ar?p.name_ar:p.name_en):"—";};return <>
    <h3>{text("مواد وتكاليف أمر إعادة التشغيل","Rework materials & costs")} · {shortDocumentNumber(rw.rework_number)}</h3>
    <p>{text("كل صرف هنا مستقل عن قائمة خامات أمر الإنتاج الأصلية؛ لا يتم تكرار استهلاك الـ BOM.","These transactions are separate from the original production BOM and never consume the original production BOM twice.")}</p>
    <form onSubmit={saveReworkCostCenter}>
     <h4>{text("مركز تكلفة الإصلاح","Rework cost center")}</h4><div className="form-grid">
      <label>{text("مركز التكلفة","Cost center")}<PlaceholderSelect value={costCenterDraft} hint={text("بدون مركز تكلفة","No cost center")} onChange={e=>setCostCenterDraft(e.target.value)}>{reworkCostCenters.map(c=><option key={c.id} value={c.id}>{shortDocumentNumber(c.code)} · {ar?c.name_ar:(c.name_en||c.name_ar)}</option>)}</PlaceholderSelect></label>
     </div><div className="catalog-form-actions"><button className="catalog-button primary" disabled={!canRework||saving||rw.status==="completed"||rows.length>0||reworkCosts.some(c=>c.production_rework_order_id===rw.id)}>{text("حفظ مركز التكلفة","Save cost center")}</button></div>
     {(rows.length>0||reworkCosts.some(c=>c.production_rework_order_id===rw.id))&&<p>{text("تم قفل مركز التكلفة بعد تسجيل أول حركة أو تكلفة.","Cost center is locked after the first material or cost entry.")}</p>}
    </form>
    <form onSubmit={recordReworkMaterial}>
     <h4>{text("حركة خامات الإصلاح","Repair material transaction")}</h4><div className="form-grid">
      <label>{text("الخامة","Material")}<SearchSelect required value={materialDraft.product_id} onChange={id=>setMaterialDraft(v=>({...v,product_id:id,variant_id:""}))} placeholder={text("ابحث بالكود أو اسم الخامة…","Search by code or material name…")} emptyText={text("لا توجد خامات مطابقة","No matching materials")} options={reworkProducts.map(p=>({id:p.id,name:`${shortDocumentNumber(p.sku||"")} · ${ar?p.name_ar:p.name_en} (${p.base_unit})`,searchText:`${p.sku||""} ${shortDocumentNumber(p.sku||"")} ${p.name_ar||""} ${p.name_en||""}`}))}/></label>
      {reworkVariants.some(v=>v.product_id===materialDraft.product_id)&&<label>{text("المقاس / اللون","Size / color")}<PlaceholderSelect required value={materialDraft.variant_id} hint={text("اختر المتغير","Select variant")} onChange={e=>setMaterialDraft(v=>({...v,variant_id:e.target.value}))}>{reworkVariants.filter(v=>v.product_id===materialDraft.product_id).map(v=><option key={v.id} value={v.id}>{[v.size_code,v.color_code].filter(Boolean).join(" / ")||"—"}</option>)}</PlaceholderSelect></label>}
      <label>{text("نوع الحركة","Movement")}<select value={materialDraft.movement_type} onChange={e=>setMaterialDraft(v=>({...v,movement_type:e.target.value}))}><option value="issued">{text("صرف من المخزن","Issue from warehouse")}</option><option value="returned">{text("إرجاع للمخزن","Return to warehouse")}</option><option value="consumed">{text("مستهلك في الإصلاح","Consumed in repair")}</option><option value="waste">{text("هالك إصلاح","Repair waste")}</option></select></label>
      {["issued","returned"].includes(materialDraft.movement_type)&&<label>{text("المخزن","Warehouse")}<PlaceholderSelect required value={materialDraft.warehouse_id} hint={text("اختر المخزن","Select warehouse")} onChange={e=>setMaterialDraft(v=>({...v,warehouse_id:e.target.value}))}>{reworkWarehouses.map(w=><option key={w.id} value={w.id}>{ar?w.name_ar:(w.name_en||w.name_ar)}</option>)}</PlaceholderSelect></label>}
      <label>{text("الكمية بوحدة الصنف الأساسية","Quantity in base unit")}<input required type="number" min="0.000001" step="0.000001" value={materialDraft.quantity} onChange={e=>setMaterialDraft(v=>({...v,quantity:e.target.value}))}/></label>
     </div><div className="catalog-form-actions"><button className="catalog-button primary" disabled={!canRework||saving||rw.status==="completed"}>{text("تسجيل حركة الخامة","Record material transaction")}</button></div>
    </form>
    <h4>{text("حركات الخامات المسجلة","Recorded material transactions")}</h4><div className="panel catalog-table-panel"><div className="table-wrap"><table><thead><tr><th>{text("الحركة","Movement")}</th><th>{text("الخامة","Material")}</th><th>{text("الكمية","Quantity")}</th><th>{text("تكلفة الوحدة","Unit cost")}</th><th>{text("التاريخ","Date")}</th></tr></thead><tbody>
     {rows.map(x=><tr key={x.id}><td>{reworkMovementLabel(x.movement_type)}</td><td>{productLabel(x.product_id)}{x.variant_id&&<small> · {[reworkVariants.find(v=>v.id===x.variant_id)?.size_code,reworkVariants.find(v=>v.id===x.variant_id)?.color_code].filter(Boolean).join(" / ")}</small>}</td><td>{x.quantity} {x.unit_code}</td><td>{x.unit_cost}</td><td>{formatDate(x.created_at)}</td></tr>)}
     {!rows.length&&<tr><td colSpan={5}><div className="empty-state">{text("لا توجد حركات خامات بعد.","No material transactions yet.")}</div></td></tr>}</tbody><tfoot><tr><th>{text("الإجمالي","Total")}: {rows.length}</th><th/><th>{rows.reduce((s,x)=>s+Number(x.quantity||0),0).toLocaleString("en-US")}</th><th/><th/></tr></tfoot></table></div></div>
    
    <h4>{text("تكاليف الإصلاح المسجلة","Recorded repair costs")}</h4><div className="panel catalog-table-panel"><div className="table-wrap"><table><thead><tr><th>{text("الوصف","Description")}</th><th>{text("المبلغ","Amount")}</th><th>{text("سعر الصرف","Exchange rate")}</th><th>{text("بالعملة الأساسية","Base amount")}</th><th>{text("التاريخ","Date")}</th><th>{text("القيد","Journal")}</th></tr></thead><tbody>
     {reworkCosts.filter(x=>x.production_rework_order_id===rw.id).map(x=><tr key={x.id}><td>{originalNote(x.description)}</td><td>{x.amount}{"\u00A0"}{currencyLabel(x.currency_code,ar)}</td><td>{x.exchange_rate}</td><td>{(Number(x.amount)*Number(x.exchange_rate)).toLocaleString(undefined,{maximumFractionDigits:2})}{"\u00A0"}{currencyLabel(baseCurrency,ar)}</td><td>{formatDate(x.cost_date)}</td><td>{x.journal_id?shortJournalNumber(reworkJournalNumbers.get(x.journal_id))||"—":"—"}</td></tr>)}
     {!reworkCosts.some(x=>x.production_rework_order_id===rw.id)&&<tr><td colSpan={6}><div className="empty-state">{text("لا توجد تكاليف مسجلة بعد.","No repair costs recorded yet.")}</div></td></tr>}</tbody><tfoot><tr><th>{text("الإجمالي","Total")}: {reworkCosts.filter(x=>x.production_rework_order_id===rw.id).length}</th><th>{new Set(reworkCosts.filter(x=>x.production_rework_order_id===rw.id).map(x=>x.currency_code)).size<=1?reworkCosts.filter(x=>x.production_rework_order_id===rw.id).reduce((s,x)=>s+Number(x.amount||0),0).toLocaleString("en-US",{maximumFractionDigits:2})+"\u00A0"+currencyLabel(reworkCosts.filter(x=>x.production_rework_order_id===rw.id)[0]?.currency_code||"",ar):"—"}</th><th/><th>{reworkCosts.filter(x=>x.production_rework_order_id===rw.id).reduce((s,x)=>s+Number(x.amount||0)*Number(x.exchange_rate||0),0).toLocaleString("en-US",{maximumFractionDigits:2})}{"\u00A0"}{currencyLabel(baseCurrency,ar)}</th><th/><th/></tr></tfoot></table></div></div>
    
    <form onSubmit={addReworkCost}>
     <h4>{text("إضافة تكلفة إصلاح","Add repair cost")}</h4><div className="form-grid">
      <label>{text("وصف التكلفة","Cost description")}<input required value={costDraft.description} onChange={e=>setCostDraft(v=>({...v,description:e.target.value}))}/></label>
      <label>{text("المبلغ","Amount")}<input required type="number" min="0.01" step="0.01" value={costDraft.amount} onChange={e=>setCostDraft(v=>({...v,amount:e.target.value}))}/></label>
      <label>{text("العملة","Currency")}<select value={costDraft.currency_code} onChange={e=>setCostDraft(v=>({...v,currency_code:e.target.value,exchange_rate:e.target.value===baseCurrency?"1":v.exchange_rate}))}>{reworkCurrencies.map(c=><option key={c} value={c}>{currencyLabel(c,ar)}</option>)}</select></label>
      <label>{text("سعر الصرف إلى العملة الأساسية","Exchange rate to base")}<input required type="number" min="0.000001" step="0.000001" value={costDraft.exchange_rate} onChange={e=>setCostDraft(v=>({...v,exchange_rate:e.target.value}))}/></label>
      <label>{text("تاريخ التكلفة","Cost date")}<DateInput required value={costDraft.cost_date} onChange={e=>setCostDraft(v=>({...v,cost_date:e.target.value}))}/></label>
     </div><div className="catalog-form-actions"><button className="catalog-button primary" disabled={!canRework||saving||rw.status==="completed"}>{text("حفظ تكلفة الإصلاح","Save repair cost")}</button></div>
    </form>
   </>;})()}
  </div>}
  <div className="catalog-form"><h3>{text("دليل أسباب العيوب","Defect Code Catalog")}</h3>
   {codes.map(c=><div key={c.id} className="form-grid"><strong>{shortDocumentNumber(c.code)} · {label(c)}</strong><span>{categoryLabel(c.category)} · {severityLabel(c.default_severity)}</span><span>{c.is_active?text("نشط","Active"):text("موقوف","Inactive")}</span>{canCatalog&&(c.is_active?<button type="button" className="catalog-button" disabled={saving} onClick={()=>void deactivateDefectCode(c.id)}>{text("إيقاف","Deactivate")}</button>:<button type="button" className="catalog-button" disabled={saving} onClick={()=>void reactivateDefectCode(c)}>{text("إعادة تفعيل","Reactivate")}</button>)}</div>)}
   {canCatalog&&<form onSubmit={saveDefectCode}><h4>{text("إضافة سبب عيب جديد","Add defect code")}</h4><div className="form-grid">
    <label>{text("الكود","Code")}<input required value={newCode.code} onChange={e=>setNewCode(v=>({...v,code:e.target.value}))}/></label>
    <label>{text("الاسم العربي","Arabic name")}<input required value={newCode.name_ar} onChange={e=>setNewCode(v=>({...v,name_ar:e.target.value}))}/></label>
    <label>{text("الاسم الإنجليزي","English name")}<input required value={newCode.name_en} onChange={e=>setNewCode(v=>({...v,name_en:e.target.value}))}/></label>
    <label>{text("الفئة","Category")}<select value={newCode.category} onChange={e=>setNewCode(v=>({...v,category:e.target.value}))}>{["fabric","cutting","sewing","measurement","color","printing","finishing","other"].map(x=><option key={x}>{categoryLabel(x)}</option>)}</select></label>
    <label>{text("الخطورة الافتراضية","Default severity")}<select value={newCode.severity} onChange={e=>setNewCode(v=>({...v,severity:e.target.value}))}><option value="low">{severityLabel("low")}</option><option value="medium">{severityLabel("medium")}</option><option value="high">{severityLabel("high")}</option><option value="critical">{severityLabel("critical")}</option></select></label>
   </div><div className="catalog-form-actions"><button className="catalog-button primary" disabled={saving}>{text("إضافة للدليل","Add to catalog")}</button></div></form>}
  </div>
  {loading&&<div className="empty-state">{text("جارٍ التحميل…","Loading…")}</div>}
 </section>;
}
