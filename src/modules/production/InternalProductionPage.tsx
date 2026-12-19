import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useErpRealtimeRefresh } from "../../lib/realtime";
import { shortDocumentNumber, currencyLabel, formatDate, cleanDisplayNote } from "../../lib/format";
import { movementTypeLabel } from "../../lib/labels";
import { getOrLoadCached, invalidateQueryCache } from "../../lib/queryCache";
import { Plus, Factory, Boxes, PackageCheck, Hammer, FileSpreadsheet, Play, X, Save, Pencil } from "lucide-react";
import type { Language } from "../../i18n";
import DateRangeFilter from "../../components/DateRangeFilter";
import SearchSelect from "../../components/SearchSelect";
import PlaceholderSelect from "../../components/PlaceholderSelect";
import MoneyInput from "../../components/MoneyInput";
import type { Json, Tables } from "../../lib/database.types";
import { supabase } from "../../lib/supabase";
import { getErpScope, getDatabaseError, localDateString, fetchAllRows, fetchRowsInChunks, fetchCachedRowsInChunks } from "../../lib/erp";
import { downloadExcelFile } from "../../lib/export";
import DateInput from "../../components/DateInput";
import { useCreateIntent } from "../../lib/createIntent";


async function cachedRows<T>(query:any,key:string,force=false):Promise<{data:T[]|null;error:any|null}>{
 const data=await getOrLoadCached<T[]>(key,async()=>{const result=await fetchAllRows<T>(query);if(result.error)throw result.error;return result.data||[];},{force});
 return {data,error:null};
}

type Product=Pick<Tables<"products">,"id"|"sku"|"name_ar"|"name_en"|"product_kind"|"base_unit">&{can_manufacture?:boolean|null};
type ProductVariant=Pick<Tables<"product_variants">,"id"|"product_id"|"size_code"|"color_code"|"barcode">;
type Warehouse=Pick<Tables<"warehouses">,"id"|"code"|"name_ar"|"name_en"|"warehouse_type">;
type Unit=Pick<Tables<"units_of_measure">,"code"|"name_ar"|"name_en">;
type ProductUnit=Pick<Tables<"product_units">,"id"|"product_id"|"unit_code"|"conversion_to_base"|"is_base">;
type Bom=Pick<Tables<"boms">,"id"|"product_id"|"variant_id"|"version"|"output_quantity"|"is_active">;
type BomLine=Pick<Tables<"bom_lines">,"id"|"bom_id"|"material_product_id"|"variant_id"|"quantity"|"expected_waste_percent"|"source_unit_code"|"conversion_to_base">;
type Order=Pick<Tables<"production_orders">,"id"|"order_number"|"product_id"|"variant_id"|"bom_id"|"planned_quantity"|"produced_quantity"|"rejected_quantity"|"status"|"planned_start"|"planned_end"|"notes"|"manufacturing_unit_cost"|"created_at">;
type Cost=Pick<Tables<"production_cost_entries">,"id"|"production_order_id"|"cost_type"|"description"|"amount"|"currency_code"|"exchange_rate"|"cost_date"|"journal_id">;
type Material=Pick<Tables<"production_order_materials">,"id"|"production_order_id"|"material_product_id"|"variant_id"|"unit_code"|"source_unit_code"|"conversion_to_base"|"planned_quantity"|"issued_quantity"|"consumed_quantity"|"returned_quantity"|"waste_quantity"|"unit_cost">;
type Receipt=Pick<Tables<"production_receipts">,"id"|"production_order_id"|"variant_id"|"received_quantity"|"accepted_quantity"|"rejected_quantity"|"unit_cost"|"receipt_date"|"notes"|"stock_movement_id"|"journal_id"|"manufacturing_cost_journal_id"|"scrap_journal_id"|"created_at">;
type StockMovement=Pick<Tables<"stock_movements">,"id"|"movement_date"|"movement_type"|"quantity_in"|"quantity_out"|"warehouse_id"|"unit_code"|"unit_cost"|"variant_id"|"production_receipt_id"|"subcontract_job_receipt_id">;
type ReworkMaterial={rework_order_id:string;source_id:string;quantity:number;unit_cost:number};
type Modal="bom"|"order"|"issue"|"cost"|"receive"|null;
type BomDraftLine={material_product_id:string;variant_id:string;unit_code:string;quantity:string;expected_waste_percent:string};

const copy={
 ar:{title:"التصنيع الداخلي",subtitle:"قوائم الخامات، أوامر الإنتاج، صرف الخامات من المخزن مباشرة على الأمر واستلام الإنتاج.",boms:"قوائم الخامات",orders:"أوامر الإنتاج",newBom:"قائمة خامات جديدة",newOrder:"أمر إنتاج جديد",product:"المنتج التام",variant:"المقاس/اللون",outputQty:"كمية الإنتاج المرجعية",material:"الخامة",qty:"الكمية",waste:"هالك متوقع %",addMaterial:"إضافة خامة",bomVersion:"الإصدار",active:"نشطة",inactive:"غير نشطة",number:"رقم الأمر",planned:"المخطط",produced:"المقبول المنتج",due:"تاريخ الانتهاء",status:"الحالة",draft:"مسودة",released:"معتمد للصرف",inProgress:"جارٍ التشغيل",ready:"جاهز للاستلام",completed:"مكتمل",release:"اعتماد للصرف",issue:"صرف الخامات",cost:"إضافة تكلفة",receive:"استلام الإنتاج",warehouse:"المخزن",consumed:"مستهلك",returned:"مرتجع",wasteQty:"هالك فعلي",costType:"نوع التكلفة",description:"البيان",amount:"القيمة",currency:"العملة",rate:"سعر الصرف",totalCost:"إجمالي التكلفة",pieceCost:"تكلفة التصنيع للقطعة",pieceCostTotal:"إجمالي تكلفة التصنيع للقطعة",editPieceCost:"تعديل تكلفة التصنيع",unitCostReason:"سبب تعديل تكلفة التصنيع",unitCostSaved:"تم تعديل تكلفة التصنيع للقطعة.",unitCostNegative:"تكلفة التصنيع للقطعة لا يمكن أن تكون سالبة.",unitCostNote:"يمكن تعديل تكلفة التصنيع للقطعة قبل بدء استلام الإنتاج فقط، ويُسجَّل سبب التعديل في سجل التدقيق.",materialsValue:"صافي قيمة الخامات المصروفة",additionalCosts:"التكاليف الإضافية",reworkValue:"قيمة خامات إعادة التشغيل",additionalCostsTotal:"إجمالي التكاليف الإضافية",date:"التاريخ",received:"المستلم",accepted:"المقبول",rejected:"المرفوض",remaining:"المتبقي",receipts:"دفعات الاستلام",batchNotes:"ملاحظات الدفعة",notes:"ملاحظات",save:"حفظ",cancel:"إلغاء",refresh:"تحديث",loading:"جارٍ التحميل…",empty:"لا توجد بيانات.",required:"أكمل البيانات المطلوبة.",orderNotReady:"أمر التصنيع لم يعد في حالة تسمح بصرف الخامات. حدّث البيانات وحاول مرة أخرى.",warehouseNotAvailable:"المخزن المحدد غير نشط أو لا يتبع فرع أمر التصنيع. حدّث قائمة المخازن.",saved:"تم الحفظ بنجاح.",releasedMsg:"تم اعتماد أمر الإنتاج وتوليد احتياجات الخامات من قائمة الخامات.",issuedMsg:"تم صرف الخامات وتسجيل حركات المخزون.",costMsg:"تم تسجيل تكلفة الإنتاج.",receivedMsg:"تم تسجيل دفعة الاستلام وتحديث رصيد الإنتاج والمخزون والتكلفة.",noBom:"لا توجد قائمة خامات نشطة لهذا المنتج.",costNote:"الخامات المصروفة من المخزن على أمر الإنتاج تُحمَّل بالكامل على تكلفة الأمر عند الاستلام. يمكن استلام الإنتاج على دفعات؛ المقبول يدخل المخزون والمرفوض يُحمّل على حساب هالك الإنتاج.",actions:"الإجراءات",search:"ابحث برقم الأمر أو كود المنتج...",allStatuses:"كل الحالات",clearFilters:"مسح الفلاتر",materials:"الخامات",issued:"مصروف",progress:"الإنجاز",saveChanges:"حفظ التعديلات",editReasonShared:"سبب التعديل",noChanges:"لم تُجرَ أي تعديلات لحفظها.",reasonRequired:"اكتب سبب التعديل لحفظ التغييرات.",detailSaved:"تم حفظ تعديلات أمر الإنتاج.",detailSaveNote:"عدّل الخلايا مباشرة ثم اضغط حفظ التعديلات لتسجيل كل التغييرات مع سبب واحد.",newMaterials:"خامات جديدة",removedOnSave:"محذوفة عند الحفظ"},
 en:{title:"In-house Manufacturing",subtitle:"Bills of materials, production orders, direct material issue from the warehouse, and finished output.",boms:"Bills of Materials",orders:"Production Orders",newBom:"New BOM",newOrder:"New Production Order",product:"Finished Product",variant:"Variant (Size/Color)",outputQty:"BOM Output Quantity",material:"Material",qty:"Quantity",waste:"Expected Waste %",addMaterial:"Add Material",bomVersion:"Version",active:"Active",inactive:"Inactive",number:"Order No.",planned:"Planned",produced:"Accepted Output",due:"Due Date",status:"Status",draft:"Draft",released:"Released",inProgress:"In Progress",ready:"Ready to Receive",completed:"Completed",release:"Release",issue:"Issue Materials",cost:"Add Cost",receive:"Receive Output",warehouse:"Warehouse",consumed:"Consumed",returned:"Returned",wasteQty:"Actual Waste",costType:"Cost Type",description:"Description",amount:"Amount",currency:"Currency",rate:"Exchange Rate",totalCost:"Total Cost",pieceCost:"Manufacturing Cost per Piece",pieceCostTotal:"Total Piece Manufacturing Cost",editPieceCost:"Edit Piece Cost",unitCostReason:"Reason for Editing Piece Cost",unitCostSaved:"Manufacturing cost per piece updated.",unitCostNegative:"Manufacturing cost per piece cannot be negative.",unitCostNote:"The manufacturing cost per piece can be edited only before output receipt starts, and the reason is recorded in the audit log.",materialsValue:"Net Issued Materials Value",additionalCosts:"Additional Costs",reworkValue:"Rework Materials Value",additionalCostsTotal:"Additional Costs Total",date:"Date",received:"Received",accepted:"Accepted",rejected:"Rejected",remaining:"Remaining",receipts:"Receipt Batches",batchNotes:"Batch Notes",notes:"Notes",save:"Save",cancel:"Cancel",refresh:"Refresh",loading:"Loading…",empty:"No records found.",required:"Complete the required fields.",orderNotReady:"The production order is no longer released or in progress. Refresh the order and try again.",warehouseNotAvailable:"The selected warehouse is inactive or unavailable for this branch. Refresh the warehouse list.",saved:"Saved successfully.",releasedMsg:"Production order released and material requirements generated from its BOM.",issuedMsg:"Materials issued and stock movements recorded.",costMsg:"Production cost recorded.",receivedMsg:"Receipt batch recorded and cumulative production, inventory and cost updated.",noBom:"No active BOM exists for this product.",costNote:"Materials issued from the warehouse are charged in full to the production order cost on receipt. Output can be received in batches; accepted units enter inventory and rejected units are expensed as manufacturing waste.",actions:"Actions",search:"Search order number or product code...",allStatuses:"All statuses",clearFilters:"Clear filters",materials:"Materials",issued:"Issued",progress:"Progress",saveChanges:"Save changes",editReasonShared:"Reason for edit",noChanges:"No changes to save.",reasonRequired:"Enter a reason for the edit to save changes.",detailSaved:"Production order changes saved.",detailSaveNote:"Edit the fields directly, then press Save changes to record all edits with one reason.",newMaterials:"New Materials",removedOnSave:"Removed on save"}
};

export default function InternalProductionPage({language,canWrite=false,isActive=true,initialOrderId="",onOrderOpened}:{language:Language;canWrite?:boolean;isActive?:boolean;initialOrderId?:string;onOrderOpened?:()=>void}){
 const ar=language==="ar",t=copy[language];
 const [tab,setTab]=useState<"boms"|"orders">("orders");
 const [products,setProducts]=useState<Product[]>([]),[variants,setVariants]=useState<ProductVariant[]>([]),[warehouses,setWarehouses]=useState<Warehouse[]>([]),[units,setUnits]=useState<Unit[]>([]),[productUnits,setProductUnits]=useState<ProductUnit[]>([]);
 const [boms,setBoms]=useState<Bom[]>([]),[bomLines,setBomLines]=useState<BomLine[]>([]);
 const [orders,setOrders]=useState<Order[]>([]),[,setMaterials]=useState<Material[]>([]);
 const [,setReceipts]=useState<Receipt[]>([]),[,setCosts]=useState<Cost[]>([]),[baseCurrency,setBaseCurrency]=useState("EGP");
 const [,setReworkMaterials]=useState<ReworkMaterial[]>([]);
 const [query,setQuery]=useState(""),[statusFilter,setStatusFilter]=useState("all"),[bomQuery,setBomQuery]=useState(""),[dateFilterResetKey,setDateFilterResetKey]=useState(0),[dateRange,setDateRange]=useState({from:"",to:""}),[sortKey,setSortKey]=useState<"created"|"number"|"product"|"planned_start"|"planned_quantity"|"produced"|"rejected"|"progress"|"status"|"notes">("number"),[sortDirection,setSortDirection]=useState<"asc"|"desc">("desc"),[loading,setLoading]=useState(true),[saving,setSaving]=useState(false),[actionId,setActionId]=useState("");
 const [error,setError]=useState(""),[notice,setNotice]=useState(""),[modal,setModal]=useState<Modal>(null),[activeOrder,setActiveOrder]=useState(""),[expandedId,setExpandedId]=useState(""),[stockLedger,setStockLedger]=useState<{productId:string;receiptId:string;rows:StockMovement[];loading:boolean;error:string}|null>(null);
 const [newFinishedProductOpen,setNewFinishedProductOpen]=useState(false),[newFinishedProductSaving,setNewFinishedProductSaving]=useState(false),[returnToOrderAfterBom,setReturnToOrderAfterBom]=useState(false);
 const [newFinishedProductDraft,setNewFinishedProductDraft]=useState({name_ar:"",name_en:"",warehouse_id:"",base_unit:""});
 const [bomDraft,setBomDraft]=useState({product_id:"",variant_id:"",output_quantity:"1"});
 const [bomDraftLines,setBomDraftLines]=useState<BomDraftLine[]>([{material_product_id:"",variant_id:"",unit_code:"",quantity:"1",expected_waste_percent:"0"}]);
 const [orderDraft,setOrderDraft]=useState({product_id:"",variant_id:"",bom_id:"",order_number:"",planned_quantity:"1",planned_start:localDateString(),planned_end:"",notes:"",manufacturing_unit_cost:"0"});
 const [warehouseId,setWarehouseId]=useState("");
 const [issueDraft,setIssueDraft]=useState<Array<{material_id:string;name:string;unit:string;remaining:number;quantity:string}>>([]);
 const [costDraft,setCostDraft]=useState({cost_type:"labor",description:"",amount:"",currency_code:"",exchange_rate:"1",cost_date:localDateString()});
 const [receiveDraft,setReceiveDraft]=useState({received_quantity:"",accepted_quantity:"",rejected_quantity:"0",receipt_date:localDateString(),notes:""});
 const [detailEditing,setDetailEditing]=useState(false);
 const [detailPlanQty,setDetailPlanQty]=useState(""),[detailUnitCost,setDetailUnitCost]=useState(""),[detailReason,setDetailReason]=useState(""),[detailSaving,setDetailSaving]=useState(false);
 const [materialDrafts,setMaterialDrafts]=useState<Record<string,string>>({}),[materialRemovals,setMaterialRemovals]=useState<string[]>([]);
 const [newMaterialLines,setNewMaterialLines]=useState<Array<{product_id:string;variant_id:string;unit_code:string;conversion_to_base:string;planned_quantity:string}>>([]);
 const [newMaterialDraft,setNewMaterialDraft]=useState({product_id:"",variant_id:"",unit_code:"",conversion_to_base:"1",planned_quantity:""});
 const [receiptEditDrafts,setReceiptEditDrafts]=useState<Record<string,{received_quantity:string;accepted_quantity:string;rejected_quantity:string;notes:string}>>({});

 async function load(force=false){
  if(!supabase){setError(ar?"اتصال قاعدة البيانات غير مهيأ. تحقق من إعدادات الاتصال ثم حاول مرة أخرى.":"Supabase is not configured.");setLoading(false);return;}
  setLoading(true);setError("");
  try{
   const scope=await getErpScope();
   const referenceKey=`erp-reference:${scope.userId}:${scope.organizationId}:${scope.branchId}:`;
   const [p,w,b,o,org,u]=await Promise.all([
    cachedRows<Product>(supabase.from("products").select("id,sku,name_ar,name_en,barcode,base_unit,product_kind,default_warehouse_id,can_manufacture,can_purchase_ready").eq("organization_id",scope.organizationId).eq("is_active",true).order("sku"),referenceKey+"products",force),
    cachedRows<Warehouse>(supabase.from("warehouses").select("id,code,name_ar,name_en,warehouse_type").eq("branch_id",scope.branchId).eq("is_active",true).order("code"),referenceKey+"warehouses",force),
    fetchAllRows(supabase.from("boms").select("id,product_id,variant_id,version,output_quantity,is_active")),
    fetchAllRows(supabase.from("production_orders").select("id,order_number,product_id,variant_id,bom_id,planned_quantity,produced_quantity,rejected_quantity,status,planned_start,planned_end,notes,manufacturing_unit_cost,created_at").eq("branch_id",scope.branchId).order("created_at",{ascending:false})),
    supabase.from("organizations").select("base_currency").eq("id",scope.organizationId).single(),
    cachedRows<Unit>(supabase.from("units_of_measure").select("code,name_ar,name_en").eq("is_active",true).order("code"),referenceKey+"units",force)
   ]);
   if(p.error)throw p.error;if(w.error)throw w.error;if(b.error)throw b.error;if(o.error)throw o.error;if(org.error)throw org.error;if(u.error)throw u.error;
   setBaseCurrency(org.data.base_currency||"EGP");setCostDraft(v=>({...v,currency_code:v.currency_code||org.data.base_currency||"EGP"}));
   const bomIds=(b.data||[]).map(x=>x.id),productIds=(p.data||[]).map(x=>x.id);
   const [vr,pu]=await Promise.all([
    productIds.length?fetchCachedRowsInChunks<ProductVariant>((chunk)=>(supabase as any).from("product_variants").select("id,product_id,size_code,color_code,barcode").in("product_id",chunk),productIds,referenceKey+"product-variants",{force}):{data:[],error:null},
    productIds.length?fetchCachedRowsInChunks<ProductUnit>((chunk)=>(supabase as any).from("product_units").select("id,product_id,unit_code,conversion_to_base,is_base,is_purchase_unit,is_sales_unit").in("product_id",chunk),productIds,referenceKey+"product-units",{force}):{data:[],error:null}
   ]);
   if(vr.error)throw vr.error;if(pu.error)throw pu.error;
   const [bl]=await Promise.all([
    bomIds.length?fetchRowsInChunks<any>((chunk)=>(supabase as any).from("bom_lines").select("id,bom_id,material_product_id,variant_id,quantity,expected_waste_percent,source_unit_code,conversion_to_base").in("bom_id",chunk),bomIds):{data:[],error:null},
   ]);
   if(bl.error)throw bl.error;
   orderChildrenLoadedRef.current.clear();orderChildrenPendingRef.current.clear();orderChildrenDataRef.current={materials:[],receipts:[],costs:[],reworkMaterials:[]};
   setProducts((p.data||[]) as Product[]);setVariants((vr.data||[]) as ProductVariant[]);setProductUnits((pu.data||[]) as ProductUnit[]);setWarehouses((w.data||[]) as Warehouse[]);setUnits((u.data||[]) as Unit[]);setBoms((b.data||[]) as Bom[]);
   setBomLines((bl.data||[]) as BomLine[]);setOrders((o.data||[]) as Order[]);setMaterials([]);
   setReceipts([]);setCosts([]);setReworkMaterials([]);
  }catch(e){setError(getDatabaseError(e,language));}finally{setLoading(false);}
 }
 const orderChildrenLoadedRef=useRef<Set<string>>(new Set());
 const orderChildrenPendingRef=useRef<Map<string,Promise<void>>>(new Map());
 const orderChildrenDataRef=useRef<{materials:Material[];receipts:Receipt[];costs:Cost[];reworkMaterials:ReworkMaterial[]}>({materials:[],receipts:[],costs:[],reworkMaterials:[]});
 async function ensureOrderChildren(ids:string[]){
  const unique=[...new Set(ids)];
  const waits:Promise<void>[]=[];const toFetch:string[]=[];
  for(const id of unique){
   const pending=orderChildrenPendingRef.current.get(id);
   if(pending){waits.push(pending);continue;}
   if(!orderChildrenLoadedRef.current.has(id))toFetch.push(id);
  }
  if(toFetch.length&&supabase){
   const batch=(async()=>{
    const [mRes,rRes,cRes]=await Promise.all([
     fetchRowsInChunks<any>((chunk)=>(supabase as any).from("production_order_materials").select("id,production_order_id,material_product_id,variant_id,unit_code,source_unit_code,conversion_to_base,planned_quantity,issued_quantity,consumed_quantity,returned_quantity,waste_quantity,unit_cost").in("production_order_id",chunk),toFetch),
     fetchRowsInChunks<any>((chunk)=>(supabase as any).from("production_receipts").select("id,production_order_id,variant_id,received_quantity,accepted_quantity,rejected_quantity,unit_cost,receipt_date,notes,stock_movement_id,journal_id,manufacturing_cost_journal_id,scrap_journal_id,created_at").in("production_order_id",chunk),toFetch),
     fetchRowsInChunks<any>((chunk)=>(supabase as any).from("production_cost_entries").select("id,production_order_id,cost_type,description,amount,currency_code,exchange_rate,cost_date,journal_id").in("production_order_id",chunk).order("cost_date",{ascending:false}),toFetch)
    ]);
    if(mRes.error)throw mRes.error;if(rRes.error)throw rRes.error;if(cRes.error)throw cRes.error;
    const reworkRes=await fetchRowsInChunks<any>((chunk)=>(supabase as any).from("production_rework_orders").select("id,source_type,source_id").eq("source_type","production_order").in("source_id",chunk),toFetch);
    if(reworkRes.error)throw reworkRes.error;
    const reworkOrderRows=(reworkRes.data||[]) as Array<{id:string;source_id:string}>;
    const reworkOrderSource=new Map(reworkOrderRows.map(x=>[x.id,x.source_id]));
    const reworkIds=reworkOrderRows.map(x=>x.id);
    const reworkTxnRes=reworkIds.length?await fetchRowsInChunks<any>((chunk)=>(supabase as any).from("quality_rework_material_transactions").select("rework_order_id,quantity,unit_cost").eq("movement_type","consumed").in("rework_order_id",chunk),reworkIds):{data:[],error:null};
    if(reworkTxnRes.error)throw reworkTxnRes.error;
    const reworkRows=((reworkTxnRes.data||[]) as Array<{rework_order_id:string;quantity:number;unit_cost:number}>).map(x=>({rework_order_id:x.rework_order_id,source_id:reworkOrderSource.get(x.rework_order_id)||"",quantity:Number(x.quantity),unit_cost:Number(x.unit_cost)})).filter(x=>x.source_id);
    const mergeById=<T extends {id:string}>(prev:T[],rows:T[])=>{const byId=new Map(prev.map(x=>[x.id,x]));for(const row of rows)byId.set(row.id,row);return [...byId.values()];};
    const mergedMaterials=mergeById(orderChildrenDataRef.current.materials,(mRes.data||[]) as Material[]);
    const mergedReceipts=mergeById(orderChildrenDataRef.current.receipts,(rRes.data||[]) as Receipt[]);
    const mergedCosts=mergeById(orderChildrenDataRef.current.costs,(cRes.data||[]) as Cost[]);
    const fetchedOrderIds=new Set(toFetch);
    const mergedRework=[...orderChildrenDataRef.current.reworkMaterials.filter(x=>!fetchedOrderIds.has(x.source_id)),...reworkRows];
    orderChildrenDataRef.current={materials:mergedMaterials,receipts:mergedReceipts,costs:mergedCosts,reworkMaterials:mergedRework};
    setMaterials(mergedMaterials);setReceipts(mergedReceipts);setCosts(mergedCosts);setReworkMaterials(mergedRework);
    for(const id of toFetch)orderChildrenLoadedRef.current.add(id);
   })();
   const tracked=batch.then(()=>undefined);
   const cleanup=()=>{for(const id of toFetch)if(orderChildrenPendingRef.current.get(id)===tracked)orderChildrenPendingRef.current.delete(id);};
   void tracked.then(cleanup,cleanup);
   for(const id of toFetch)orderChildrenPendingRef.current.set(id,tracked);
   waits.push(tracked);
  }
  const settled=await Promise.allSettled(waits);
  const failed=settled.find(x=>x.status==="rejected");
  if(failed)throw (failed as PromiseRejectedResult).reason;
  return orderChildrenDataRef.current;
 }
 useErpRealtimeRefresh(() => { invalidateQueryCache("erp-reference:"); void load(true); }, ["production_orders","production_receipts","production_cost_entries","stock_movements","products","product_variants","product_units","warehouses","units_of_measure","boms","bom_lines","production_rework_orders","quality_rework_material_transactions"], isActive);
 useEffect(()=>{ if(isActive) void load(); },[language,isActive]);
 useEffect(()=>{
  if(!isActive||!initialOrderId)return;
  const order=orders.find(x=>x.id===initialOrderId);
  if(!order)return;
  setTab("orders");setExpandedId(order.id);initOrderDrafts(order);
  void ensureOrderChildren([order.id]).then(()=>{initOrderDrafts(order);}).catch(()=>undefined);
  onOrderOpened?.();
 },[initialOrderId,isActive,orders.length]);
 const productName=(id:string)=>{const p=products.find(x=>x.id===id);return p?(ar?p.name_ar:(p.name_en||p.name_ar)):"—";};
 const productCode=(id:string)=>shortDocumentNumber(products.find(x=>x.id===id)?.sku||"")||"—";
 const unitName=(code:string)=>{const u=units.find(x=>x.code===code);return u?(ar?u.name_ar:u.name_en):code;};
 const productUnitOptions=(id:string)=>{const p=products.find(x=>x.id===id);if(!p)return [];const extras=productUnits.filter(x=>x.product_id===id&&!x.is_base&&x.unit_code!==p.base_unit);return [{unit_code:p.base_unit,conversion_to_base:1},...extras.map(x=>({unit_code:x.unit_code,conversion_to_base:Number(x.conversion_to_base)}))];};
 const variantName=(id:string)=>{const v=variants.find(x=>x.id===id);return v?[v.size_code,v.color_code].filter(Boolean).join(" · ")||"—":"—";};
 const productVariants=(id:string)=>variants.filter(v=>v.product_id===id);
 const warehouseName=(id:string)=>{const w=warehouses.find(x=>x.id===id);return w?(ar?w.name_ar:(w.name_en||w.name_ar)):"—";};
 const activeBoms=boms.filter(x=>x.is_active);
 const filteredOrders=useMemo(()=>{const q=query.trim().toLowerCase();return orders.filter(o=>(statusFilter==="all"||o.status===statusFilter)&&(!dateRange.from||(!!o.planned_start&&o.planned_start>=dateRange.from))&&(!dateRange.to||(!!o.planned_start&&o.planned_start<=dateRange.to))&&[o.order_number,shortDocumentNumber(o.order_number),productCode(o.product_id),products.find(p=>p.id===o.product_id)?.sku||"",productName(o.product_id)].some(x=>x.toLowerCase().includes(q)));},[orders,query,statusFilter,products,dateRange]);
 const filteredBoms=useMemo(()=>{const q=bomQuery.trim().toLowerCase();return boms.filter(b=>{const text=[productCode(b.product_id),productName(b.product_id),b.variant_id?variantName(b.variant_id):"",b.version,bomLines.filter(x=>x.bom_id===b.id).map(x=>`${productCode(x.material_product_id)} ${productName(x.material_product_id)}`).join(" ")].join(" ").toLowerCase();return text.includes(q);});},[boms,bomLines,bomQuery,products,variants]);
 const sortedOrders=useMemo(()=>[...filteredOrders].sort((a,b)=>{const value=(o:Order):string|number=>sortKey==="created"?(o.created_at||""):sortKey==="product"?productCode(o.product_id):sortKey==="planned_start"?(o.planned_start||""):sortKey==="planned_quantity"?Number(o.planned_quantity):sortKey==="produced"?Number(o.produced_quantity):sortKey==="rejected"?Number(o.rejected_quantity):sortKey==="progress"?(Number(o.planned_quantity)>0?Number(o.produced_quantity)/Number(o.planned_quantity):0):sortKey==="status"?o.status:sortKey==="notes"?cleanDisplayNote(o.notes||""):o.order_number;const left=value(a),right=value(b);const result=typeof left==="number"&&typeof right==="number"?left-right:String(left).localeCompare(String(right),ar?"ar":"en",{numeric:true,sensitivity:"base"});return result*(sortDirection==="asc"?1:-1)||a.id.localeCompare(b.id);}),[filteredOrders,sortKey,sortDirection,products,language]);
 const [shownRows,setShownRows]=useState(100);
 const visibleOrders=useMemo(()=>sortedOrders.slice(0,shownRows),[sortedOrders,shownRows]);
  function toggleSort(key:typeof sortKey){if(sortKey!==key){setSortKey(key);setSortDirection("desc");}else setSortDirection(v=>v==="asc"?"desc":"asc");}
  function sortHeader(label:string,key:typeof sortKey){return <th><button type="button" className={`table-sort-trigger${sortKey===key?" active":""}`} onClick={()=>toggleSort(key)} aria-label={`${label}: ${sortKey===key?(sortDirection==="asc"?"ascending":"descending"):"sort"}`}>{label}</button></th>;}
 useEffect(()=>{
  if(!isActive||!supabase)return;
  const ids=visibleOrders.map(o=>o.id).filter(id=>!orderChildrenLoadedRef.current.has(id)&&!orderChildrenPendingRef.current.has(id));
  if(!ids.length)return;
  let alive=true;
  void(async()=>{try{await ensureOrderChildren(ids);}catch(e){if(alive)setError(getDatabaseError(e,language));}})();
  return ()=>{alive=false;};
 },[visibleOrders,isActive,language]);
 useEffect(()=>{setShownRows(100);},[query,statusFilter,dateRange,sortKey,sortDirection]);
 const orderMaterials=(id:string)=>orderChildrenDataRef.current.materials.filter(x=>x.production_order_id===id);
 const orderReceipts=(id:string)=>orderChildrenDataRef.current.receipts.filter(x=>x.production_order_id===id).sort((a,b)=>a.receipt_date.localeCompare(b.receipt_date)||a.created_at.localeCompare(b.created_at));
 const orderCosts=(id:string)=>orderChildrenDataRef.current.costs.filter(x=>x.production_order_id===id);
 const orderReworkMaterials=(id:string)=>orderChildrenDataRef.current.reworkMaterials.filter(x=>x.source_id===id);
 const orderMaterialsValue=(id:string)=>orderMaterials(id).reduce((n,m)=>n+(Number(m.issued_quantity)-Number(m.returned_quantity))*Number(m.unit_cost),0);
 const orderAdditionalCostsTotal=(id:string)=>orderCosts(id).reduce((n,c)=>n+Number(c.amount)*Number(c.exchange_rate),0);
 const orderReworkValue=(id:string)=>orderReworkMaterials(id).reduce((n,x)=>n+Number(x.quantity)*Number(x.unit_cost),0);
 const orderPieceCost=(id:string)=>{const o=orders.find(x=>x.id===id);return Number(o?.planned_quantity||0)*Number(o?.manufacturing_unit_cost||0);};
 const orderCostTotal=(id:string)=>orderMaterialsValue(id)+orderAdditionalCostsTotal(id)+orderReworkValue(id)+orderPieceCost(id);
 async function openStockLedger(productId:string,receiptId:string,variantId:string|null){
  setStockLedger({productId,receiptId,rows:[],loading:true,error:""});
  if(!supabase){setStockLedger(s=>s?{...s,loading:false,error:ar?"اتصال قاعدة البيانات غير مهيأ.":"Database connection is not configured."}:s);return;}
  try{
   const scope=await getErpScope();
   let query=supabase.from("stock_movements").select("id,movement_date,movement_type,quantity_in,quantity_out,warehouse_id,unit_code,unit_cost,variant_id,production_receipt_id,subcontract_job_receipt_id").eq("branch_id",scope.branchId).eq("product_id",productId);
   if(variantId)query=query.eq("variant_id",variantId);
   const result=await fetchAllRows<StockMovement>(query.order("movement_date",{ascending:true}).order("id",{ascending:true}));
   if(result.error)throw result.error;
   setStockLedger(s=>s?{...s,rows:(result.data||[]) as StockMovement[],loading:false}:s);
  }catch(e){setStockLedger(s=>s?{...s,loading:false,error:getDatabaseError(e,language)}:s);}
 }
 const costTypeLabel=(code:string)=>({labor:ar?"أجور":"Labor",overhead:ar?"مصروفات صناعية":"Overhead",other:ar?"أخرى":"Other",outsourced_operation:ar?"تشغيل خارجي":"Outsourced Operation",freight:ar?"شحن ونقل":"Freight & Shipping",transport:ar?"نقل":"Transport",tips:ar?"إكراميات":"Tips",fees:ar?"رسوم":"Fees",packaging:ar?"تعبئة وتغليف":"Packaging"} as Record<string,string>)[code]||code;
 const defaultFinishedWarehouse=()=>{const fg=warehouses.filter(w=>w.warehouse_type==="finished_goods");return fg.length===1?fg[0].id:""};
 async function exportProductionOrders(){
  try{
   const all=await ensureOrderChildren(sortedOrders.map(o=>o.id));
   const matsByOrder=new Map<string,Material[]>(),recsByOrder=new Map<string,Receipt[]>();
   for(const m of all.materials){const a=matsByOrder.get(m.production_order_id)||[];a.push(m);matsByOrder.set(m.production_order_id,a);}
   for(const r of all.receipts){const a=recsByOrder.get(r.production_order_id)||[];a.push(r);recsByOrder.set(r.production_order_id,a);}
   downloadExcelFile("Internal-Production-Orders",[t.number,t.product,t.planned,t.produced,t.rejected,t.due,t.status,t.materials,t.receipts,t.notes],sortedOrders.map(o=>{const batches=recsByOrder.get(o.id)||[];return [shortDocumentNumber(o.order_number),productCode(o.product_id)+" · "+productName(o.product_id),Number(o.planned_quantity),Number(o.produced_quantity),Number(o.rejected_quantity),o.planned_end||"",statusText(o.status),(matsByOrder.get(o.id)||[]).length,batches.reduce((sum,row)=>sum+Number(row.received_quantity),0),cleanDisplayNote(o.notes)||""];}));
  }catch(e){setError(getDatabaseError(e,language));}
 }

 const formatDateTimeLabel=(iso:string)=>new Date(iso).toLocaleString(ar?"ar-EG":"en-US");
 const statusText=(s:string)=>s==="draft"?t.draft:s==="released"?t.released:s==="in_progress"?t.inProgress:s==="ready_to_receive"?t.ready:s==="completed"?t.completed:s;

 function openBom(){setBomDraft({product_id:"",variant_id:"",output_quantity:"1"});setBomDraftLines([{material_product_id:"",variant_id:"",unit_code:"",quantity:"1",expected_waste_percent:"0"}]);setError("");setModal("bom");}
 function openOrder(){setOrderDraft({product_id:"",variant_id:"",bom_id:"",order_number:"MO-"+new Date().getFullYear()+"-"+String(orders.length+1).padStart(4,"0"),planned_quantity:"1",planned_start:localDateString(),planned_end:"",notes:"",manufacturing_unit_cost:"0"});setError("");setModal("order");}
 // Dashboard shortcut: same action as this page's own "New production order" button.
 useCreateIntent("productionOrder", () => { if (!isActive) return false; setTab("orders"); openOrder(); });
 async function saveBom(e:FormEvent<HTMLFormElement>){
  e.preventDefault();if(!supabase)return;
  const lines=bomDraftLines.filter(x=>x.material_product_id&&Number(x.quantity)>0);
  const missingOutputVariant=productVariants(bomDraft.product_id).length>0&&!bomDraft.variant_id;
  const missingMaterialVariant=lines.some(x=>productVariants(x.material_product_id).length>0&&!x.variant_id);
  if(!bomDraft.product_id||Number(bomDraft.output_quantity)<=0||!lines.length||missingOutputVariant||missingMaterialVariant){setError(t.required);return;}
  setSaving(true);setError("");setNotice("");
  try{const {data:bomId,error}=await supabase.rpc("create_bom_with_variant",{p_product_id:bomDraft.product_id,p_variant_id:bomDraft.variant_id||null,p_output_quantity:Number(bomDraft.output_quantity),p_lines:lines.map(x=>({material_product_id:x.material_product_id,variant_id:x.variant_id||null,quantity:Number(x.quantity),unit_code:x.unit_code||products.find(p=>p.id===x.material_product_id)?.base_unit,expected_waste_percent:Number(x.expected_waste_percent)||0})) as Json});if(error)throw error;setNotice(t.saved);await load();if(returnToOrderAfterBom){setOrderDraft(v=>({...v,product_id:bomDraft.product_id,variant_id:bomDraft.variant_id,bom_id:String(bomId)}));setReturnToOrderAfterBom(false);setModal("order");}else setModal(null);}
  catch(e){setError(getDatabaseError(e,language));}finally{setSaving(false);}
 }
 async function createFinishedProduct(e:FormEvent<HTMLFormElement>){
  e.preventDefault();if(!supabase)return;
  if(!newFinishedProductDraft.name_ar.trim()||!newFinishedProductDraft.warehouse_id||!newFinishedProductDraft.base_unit){setError(t.required);return;}
  setNewFinishedProductSaving(true);setError("");
  try{
   const scope=await getErpScope();
   const {data,error}=await (supabase as any).rpc("create_product_for_warehouse",{p_organization_id:scope.organizationId,p_warehouse_id:newFinishedProductDraft.warehouse_id,p_name_ar:newFinishedProductDraft.name_ar.trim(),p_name_en:newFinishedProductDraft.name_en.trim(),p_product_kind:"finished_good",p_base_unit:newFinishedProductDraft.base_unit,p_barcode:null,p_reorder_level:0,p_variants:[]});
   if(error)throw error;
   const row=data?.[0];if(!row?.product_id)throw new Error("Product creation returned no product id.");
   const product:Product={id:row.product_id,sku:row.sku,name_ar:newFinishedProductDraft.name_ar.trim(),name_en:newFinishedProductDraft.name_en.trim()||null,product_kind:"finished_good",base_unit:newFinishedProductDraft.base_unit};
   setProducts(items=>[...items,product]);setOrderDraft(v=>({...v,product_id:product.id,variant_id:"",bom_id:""}));setBomDraft({product_id:product.id,variant_id:"",output_quantity:"1"});
   setNewFinishedProductOpen(false);setNotice(ar?"تم إنشاء المنتج النهائي في دليل الأصناف. أنشئ قائمة خاماته ثم أكمل أمر الإنتاج.":"Finished product created in the item catalog. Create its BOM, then complete the production order.");
  }catch(e){setError(getDatabaseError(e,language));}finally{setNewFinishedProductSaving(false);}
 }
 async function saveOrder(e:FormEvent<HTMLFormElement>){
  e.preventDefault();if(!supabase)return;
  const bom=activeBoms.find(x=>x.id===orderDraft.bom_id&&x.product_id===orderDraft.product_id&&x.variant_id===(orderDraft.variant_id||null));
  const missingVariant=productVariants(orderDraft.product_id).length>0&&!orderDraft.variant_id;
  if(!orderDraft.product_id||!bom||missingVariant||Number(orderDraft.planned_quantity)<=0||!orderDraft.order_number||Number(orderDraft.manufacturing_unit_cost||0)<0){setError(Number(orderDraft.manufacturing_unit_cost||0)<0?t.unitCostNegative:t.required);return;}
  setSaving(true);setError("");setNotice("");
  try{const scope=await getErpScope();const {error}=await supabase.rpc("create_production_order_with_variant",{p_organization_id:scope.organizationId,p_branch_id:scope.branchId,p_order_number:orderDraft.order_number,p_product_id:orderDraft.product_id,p_variant_id:orderDraft.variant_id||null,p_bom_id:orderDraft.bom_id,p_planned_quantity:Number(orderDraft.planned_quantity),p_planned_start:orderDraft.planned_start||undefined,p_planned_end:orderDraft.planned_end||undefined,p_notes:orderDraft.notes.trim()||null,p_manufacturing_unit_cost:Number(orderDraft.manufacturing_unit_cost)||0});if(error)throw error;setModal(null);setNotice(t.saved);await load();}
  catch(e){setError(getDatabaseError(e,language));}finally{setSaving(false);}
 }
 async function runAction(id:string,action:"release"|"issue"|"cost"|"receive"){
  setActiveOrder(id);setError("");setNotice("");if(action!=="release"){try{await ensureOrderChildren([id]);}catch(e){setError(getDatabaseError(e,language));return;}}
  if(action==="release"){setActionId(id);try{const {error}=await supabase!.rpc("release_production_order",{p_order_id:id});if(error)throw error;setNotice(t.releasedMsg);await load();}catch(e){setError(getDatabaseError(e,language));}finally{setActionId("");}return;}
  if(action==="issue"){setWarehouseId("");setIssueDraft(orderMaterials(id).filter(m=>Math.max(0,Number(m.planned_quantity)-Number(m.issued_quantity))>0.000001).map(m=>{const remaining=Math.max(0,Number(m.planned_quantity)-Number(m.issued_quantity));return {material_id:m.id,name:productCode(m.material_product_id)+" · "+productName(m.material_product_id)+(m.variant_id?" · "+variantName(m.variant_id):""),unit:m.unit_code,remaining,quantity:String(remaining)};}));setModal("issue");return;}
  if(action==="cost"){setCostDraft({cost_type:"labor",description:"",amount:"",currency_code:baseCurrency,exchange_rate:"1",cost_date:localDateString()});setModal("cost");return;}
  const order=orders.find(x=>x.id===id);const received=orderReceipts(id).reduce((n,r)=>n+Number(r.received_quantity),0);const remaining=Math.max(0,Number(order?.planned_quantity||0)-received);setReceiveDraft({received_quantity:String(remaining),accepted_quantity:String(remaining),rejected_quantity:"0",receipt_date:localDateString(),notes:""});setWarehouseId(defaultFinishedWarehouse());setModal("receive");
 }
 async function issueMaterials(e:FormEvent<HTMLFormElement>){
   e.preventDefault();if(!supabase||!warehouseId){setError(t.required);return;}
   const lines=issueDraft.map(x=>({material_id:x.material_id,quantity:Number(String(x.quantity).replace(",","." )||0)})).filter(x=>x.quantity>0);
   if(!lines.length){setError(ar?"حدّد كمية لكل خامة تريد صرفها.":"Enter a quantity for at least one material.");return;}
   if(issueDraft.some(x=>Number(String(x.quantity).replace(",","." )||0)>x.remaining+0.000001)){setError(ar?"الكمية المصروفة أكبر من المتبقي المخطط لكل خامة.":"The issue quantity exceeds the planned remaining for a material.");return;}
   setSaving(true);setError("");
   try{
    // Re-read the order and warehouse in the currently selected organization/branch.
    // The RPC remains authoritative and repeats status, branch and stock checks atomically.
    const scope=await getErpScope();
    const [orderResult,warehouseResult]=await Promise.all([
     supabase.from("production_orders").select("id,status").eq("id",activeOrder).eq("organization_id",scope.organizationId).eq("branch_id",scope.branchId).maybeSingle(),
     supabase.from("warehouses").select("id").eq("id",warehouseId).eq("branch_id",scope.branchId).eq("is_active",true).maybeSingle()
    ]);
    if(orderResult.error)throw orderResult.error;if(warehouseResult.error)throw warehouseResult.error;
    if(!orderResult.data||!["released","in_progress"].includes(orderResult.data.status)){await load();setError(t.orderNotReady);return;}
    if(!warehouseResult.data){await load();setError(t.warehouseNotAvailable);return;}
    const {error}=await supabase.rpc("issue_production_materials_selected",{p_order_id:activeOrder,p_warehouse_id:warehouseId,p_lines:lines as Json});if(error)throw error;setModal(null);setNotice(t.issuedMsg);await load();
   }catch(e){setError(getDatabaseError(e,language));}finally{setSaving(false);}
  }
  async function saveCost(e:FormEvent<HTMLFormElement>){
  e.preventDefault();if(!supabase||Number(costDraft.amount)<=0){setError(t.required);return;}setSaving(true);setError("");
  try{const hasReceipts=orderReceipts(activeOrder).length>0;const {error}=await supabase.rpc(hasReceipts?"add_production_cost_after_receipt":"add_production_cost",{p_order_id:activeOrder,p_cost_type:costDraft.cost_type,p_description:costDraft.description,p_amount:Number(costDraft.amount),p_currency_code:costDraft.currency_code,p_exchange_rate:Number(costDraft.exchange_rate),p_cost_date:costDraft.cost_date});if(error)throw error;setModal(null);setNotice(ar?"تم تسجيل تكلفة الإنتاج.":"Production cost recorded.");await load();}
  catch(e){setError(getDatabaseError(e,language));}finally{setSaving(false);}
 }
 async function receiveOutput(e:FormEvent<HTMLFormElement>){
  e.preventDefault();const order=orders.find(x=>x.id===activeOrder);const receivedBefore=orderReceipts(activeOrder).reduce((n,r)=>n+Number(r.received_quantity),0);const remaining=Math.max(0,Number(order?.planned_quantity||0)-receivedBefore);const received=Number(receiveDraft.received_quantity),accepted=Number(receiveDraft.accepted_quantity),rejected=Number(receiveDraft.rejected_quantity);if(!supabase||!warehouseId||!order||received<=0||received>remaining||accepted<0||rejected<0||Math.abs(accepted+rejected-received)>0.0001){setError(t.required);return;}setSaving(true);setError("");
  try{const {error}=await supabase.rpc("receive_production_output",{p_order_id:activeOrder,p_warehouse_id:warehouseId,p_received_quantity:Number(receiveDraft.received_quantity),p_accepted_quantity:Number(receiveDraft.accepted_quantity),p_rejected_quantity:Number(receiveDraft.rejected_quantity),p_receipt_date:receiveDraft.receipt_date,p_notes:receiveDraft.notes||undefined});if(error)throw error;setModal(null);setNotice(t.receivedMsg);await load();}
  catch(e){setError(getDatabaseError(e,language));}finally{setSaving(false);}
 }
 function initOrderDrafts(o:Order){
  setDetailPlanQty(String(o.planned_quantity));
  setDetailUnitCost(String(o.manufacturing_unit_cost??0));
  setDetailReason("");
  setMaterialRemovals([]);setNewMaterialLines([]);setNewMaterialDraft({product_id:"",variant_id:"",unit_code:"",conversion_to_base:"1",planned_quantity:""});
  setMaterialDrafts(Object.fromEntries(orderMaterials(o.id).map(m=>[m.id,String(m.planned_quantity)])));
  setReceiptEditDrafts(Object.fromEntries(orderReceipts(o.id).map(r=>[r.id,{received_quantity:String(r.received_quantity),accepted_quantity:String(r.accepted_quantity),rejected_quantity:String(r.rejected_quantity),notes:r.notes||""}])));
 }
 function openOrderDetail(o:Order){
  setExpandedId(o.id);setDetailEditing(false);setError("");setNotice("");initOrderDrafts(o);
  void ensureOrderChildren([o.id]).then(()=>{initOrderDrafts(o);}).catch(()=>undefined);
 }
 function closeOrderDetail(){setExpandedId("");setDetailEditing(false);setDetailReason("");setMaterialRemovals([]);setNewMaterialLines([]);}
  function beginOrderDetailEdit(o:Order){initOrderDrafts(o);setError("");setNotice("");setDetailEditing(true);}
  function cancelOrderDetailEdit(o:Order){initOrderDrafts(o);setError("");setNotice("");setDetailEditing(false);}
 
