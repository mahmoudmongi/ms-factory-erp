import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useErpRealtimeRefresh } from "../../lib/realtime";
import { MapPin, Plus, Search, Warehouse, X } from "lucide-react";
import type { Language } from "../../i18n";
import type { Tables } from "../../lib/database.types";
import { getErpScope, getDatabaseError, fetchAllRows } from "../../lib/erp";
import { supabase } from "../../lib/supabase";
import { shortDocumentNumber, currencyLabel, formatDate  } from "../../lib/format";
import { getOrLoadCached, invalidateQueryCache } from "../../lib/queryCache";

type WarehouseRow = Tables<"warehouses">;
type WarehouseKind = "raw_materials"|"work_in_progress"|"finished_goods"|"purchased_goods"|"scrap"|"subcontractor";
const words = {
 ar:{title:"إدارة المخازن",subtitle:"مخازن الخامات وتحت التشغيل والمنتج التام والبضاعة المشتراة وعهدة الغير",add:"إضافة مخزن",search:"ابحث بكود أو اسم المخزن...",total:"إجمالي المخازن",active:"مخازن نشطة",code:"كود المخزن",name:"اسم المخزن",kind:"نوع المخزن",location:"الموقع",status:"الحالة",raw:"خامات",wip:"تحت التشغيل",finished:"منتج تام",purchased:"بضاعة مشتراة",scrap:"هالك",sub:"عهدة لدى الغير",create:"حفظ المخزن",cancel:"إلغاء",nameAr:"الاسم بالعربية",nameEn:"الاسم بالإنجليزية",required:"أدخل كود المخزن والاسم العربي.",duplicate:"كود المخزن مستخدم بالفعل.",saved:"تم حفظ المخزن في قاعدة البيانات.",empty:"لا توجد مخازن مطابقة.",loading:"جارٍ تحميل المخازن...",loadError:"تعذر تحميل المخازن. تحقق من صلاحيات الحساب.",config:"إعدادات الاتصال بقاعدة البيانات غير مكتملة.",on:"نشط",off:"موقوف",currentItems:"الأصناف الحالية بالمخزن",currentQty:"الكمية الحالية",avgCost:"متوسط التكلفة",itemValue:"القيمة",noItems:"لا توجد أصناف برصيد حالي في هذا المخزن.",viewItems:"عرض الأصناف الحالية بالمخزن"},
 en:{title:"Warehouse Management",subtitle:"Raw material, WIP, finished goods, purchased goods, scrap and subcontractor custody",add:"Add Warehouse",search:"Search warehouse code or name...",total:"Total Warehouses",active:"Active Warehouses",code:"Warehouse Code",name:"Warehouse Name",kind:"Warehouse Type",location:"Location",status:"Status",raw:"Raw Materials",wip:"Work In Progress",finished:"Finished Goods",purchased:"Purchased Goods",scrap:"Scrap",sub:"Subcontractor Custody",create:"Save Warehouse",cancel:"Cancel",nameAr:"Arabic Name",nameEn:"English Name",required:"Enter warehouse code and Arabic name.",duplicate:"Warehouse code already exists.",saved:"Warehouse saved to the database.",empty:"No warehouses match your search.",loading:"Loading warehouses...",loadError:"Could not load warehouses. Check account permissions.",config:"Database connection is not configured.",on:"Active",off:"Inactive",currentItems:"Current Items in Warehouse",currentQty:"Current Quantity",avgCost:"Average Cost",itemValue:"Value",noItems:"No items with a current balance in this warehouse.",viewItems:"View current items"}
};
export default function WarehousesPage({language}:{language:Language}){
 const ar=language==="ar",t=words[language];
 const [rows,setRows]=useState<WarehouseRow[]>([]),[query,setQuery]=useState(""),[show,setShow]=useState(false),[loading,setLoading]=useState(true),[busy,setBusy]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState("");
 const [branchId,setBranchId]=useState("");
 const [sortKey,setSortKey]=useState<"code"|"name"|"kind"|"location"|"status">("code"),[sortDirection,setSortDirection]=useState<"asc"|"desc">("asc");
 const [draft,setDraft]=useState({code:"",nameAr:"",nameEn:"",kind:"raw_materials" as WarehouseKind,location:""});
 const [selectedWarehouse,setSelectedWarehouse]=useState<WarehouseRow|null>(null),[warehouseItems,setWarehouseItems]=useState<any[]>([]),[warehouseItemsLoading,setWarehouseItemsLoading]=useState(false),[warehouseCurrency,setWarehouseCurrency]=useState("EGP");
 const [movementItem,setMovementItem]=useState<{id:string;sku:string;name_ar:string;name_en:string}|null>(null),[itemMovements,setItemMovements]=useState<any[]>([]),[movementLoading,setMovementLoading]=useState(false),[qtyDetailsOpen,setQtyDetailsOpen]=useState(false);
 const kinds:WarehouseKind[]=["raw_materials","work_in_progress","finished_goods","purchased_goods","subcontractor","scrap"];
 const kindName=(k:string)=>({raw_materials:t.raw,work_in_progress:t.wip,finished_goods:t.finished,purchased_goods:t.purchased,subcontractor:t.sub,scrap:t.scrap}[k]??k);
 async function load(force=false){
  if(!supabase){setError(t.config);setLoading(false);return;}
  const client=supabase;
  setLoading(true);setError("");
  try {
   const scope=await getErpScope();
   const cacheKey=`warehouses:${scope.userId}:${scope.organizationId}:${scope.branchId}`;
   const warehouseRows=await getOrLoadCached(cacheKey,async()=>{
    const {data,error}=await client.from("warehouses").select("*").eq("branch_id",scope.branchId).order("code").order("id");
    if(error)throw error;
    return (data??[]) as WarehouseRow[];
   },{force});
   setBranchId(scope.branchId);setRows(warehouseRows);
  } catch (loadError) {
   setError(getDatabaseError(loadError,language));
  }
  setLoading(false);
 }
 useErpRealtimeRefresh(() => { invalidateQueryCache("warehouses:"); void load(true); }, ["stock_movements","warehouses","documents"]);
 useEffect(()=>{void load();},[]);
 const filtered=useMemo(()=>{const normalizedQuery=query.trim().toLocaleLowerCase();return rows.filter(r=>!normalizedQuery||[r.code,r.name_ar,r.name_en,r.location].some(value=>String(value??"").toLocaleLowerCase().includes(normalizedQuery))).sort((a,b)=>{const value=(r:WarehouseRow):string|number=>sortKey==="name"?(ar?r.name_ar:(r.name_en||r.name_ar)):sortKey==="kind"?kindName(r.warehouse_type):sortKey==="status"?Number(r.is_active):String(r[sortKey]??"");const left=value(a),right=value(b);const result=typeof left==="number"&&typeof right==="number"?left-right:String(left).localeCompare(String(right),ar?"ar":"en",{numeric:true,sensitivity:"base"});return (sortDirection==="asc"?1:-1)*result||a.code.localeCompare(b.code);});},[rows,query,sortKey,sortDirection,ar]);
 async function submit(e:FormEvent<HTMLFormElement>){
  e.preventDefault();if(!supabase)return;
  if(!draft.code.trim()||!draft.nameAr.trim()||!branchId){setError(t.required);return;}
  setBusy(true);setError("");setNotice("");
  const {error:saveError}=await supabase.from("warehouses").insert({branch_id:branchId,code:draft.code.trim().toUpperCase(),name_ar:draft.nameAr.trim(),name_en:draft.nameEn.trim()||draft.nameAr.trim(),warehouse_type:draft.kind,location:draft.location.trim()});
  if(saveError)setError(saveError.code==="23505"?t.duplicate:getDatabaseError(saveError,language));
  else{invalidateQueryCache("warehouses:");setNotice(t.saved);setShow(false);setDraft({code:"",nameAr:"",nameEn:"",kind:"raw_materials",location:""});await load(true);}
  setBusy(false);
 }
 async function openWarehouse(warehouse:WarehouseRow){
  if(!supabase)return;
  setSelectedWarehouse(warehouse);setWarehouseItems([]);setWarehouseItemsLoading(true);setError("");
  try{
   const scope=await getErpScope();
   const [{data,error},org]=await Promise.all([
    supabase.from("inventory_valuation").select("product_id,sku,product_name_ar,product_name_en,variant_id,size_code,color_code,quantity_on_hand,average_unit_cost,inventory_value").eq("warehouse_id",warehouse.id).neq("quantity_on_hand",0).order("sku"),
    supabase.from("organizations").select("base_currency").eq("id",scope.organizationId).single(),
   ]);
   if(error)throw error;
   setWarehouseItems(data||[]);
   if(org.data?.base_currency)setWarehouseCurrency(org.data.base_currency);
  }catch(openError){setError(getDatabaseError(openError,language));}
  setWarehouseItemsLoading(false);
 }
 async function openItemMovement(item:{id:string;sku:string;name_ar:string;name_en:string}){
  if(!supabase)return;
  setMovementItem(item);setItemMovements([]);setMovementLoading(true);
  try{
   const scope=await getErpScope();
   const movementResult=await fetchAllRows<any>((supabase as any).from("stock_movements").select("id,movement_date,movement_type,quantity_in,quantity_out,product_id,warehouse_id,unit_code,source_document_id").eq("branch_id",scope.branchId).eq("product_id",item.id).order("movement_date",{ascending:true}).order("id"));
   if(movementResult.error)throw movementResult.error;
   const movements=(movementResult.data||[]) as any[];
   const docIds=[...new Set(movements.map(m=>m.source_document_id).filter(Boolean))];
   const docs=docIds.length?await fetchAllRows<any>((supabase as any).from("documents").select("id,document_number").in("id",docIds)):{data:[],error:null};
   const docMap=new Map((docs.data||[]).map((d:any)=>[d.id,shortDocumentNumber(d.document_number)]));
   setItemMovements(movements.map(m=>({...m,sourceLabel:m.source_document_id?(docMap.get(m.source_document_id)||m.source_document_id.slice(0,8)):"—"})));
  }catch{setItemMovements([]);}
  setMovementLoading(false);
 }
 const itemMovementRows=itemMovements.reduce((acc:any[],m:any)=>{const previous=acc.length?Number(acc[acc.length-1].running||0):0;return [...acc,{...m,running:previous+Number(m.quantity_in||0)-Number(m.quantity_out||0)}];},[]);
 return <section>
  <div className="module-toolbar"><div><h2>{t.title}</h2><p>{t.subtitle}</p></div><div className="catalog-actions"><div style={{position:"relative",display:"flex",alignItems:"center"}}><Search size={16} style={{position:"absolute",insetInlineStart:11,color:"#8792a5"}}/><input className="catalog-search" style={{paddingInlineStart:34}} value={query} onChange={e=>setQuery(e.target.value)} placeholder={t.search}/></div><label className="warehouse-sort-control"><span>{ar?"ترتيب حسب":"Sort by"}</span><select aria-label={ar?"ترتيب المخازن":"Sort warehouses"} value={sortKey} onChange={e=>setSortKey(e.target.value as typeof sortKey)}><option value="code">{t.code}</option><option value="name">{t.name}</option><option value="kind">{t.kind}</option><option value="location">{t.location}</option><option value="status">{t.status}</option></select><button type="button" className="catalog-button sort-direction-button" onClick={()=>setSortDirection(value=>value==="asc"?"desc":"asc")} aria-label={ar?"عكس اتجاه الترتيب":"Reverse sort direction"}>{sortDirection==="asc"?"↑":"↓"}</button></label><button className="catalog-button primary" onClick={()=>{setShow(true);setError("");setNotice("");}}><Plus size={16}/>{t.add}</button></div></div>
  <div className="catalog-summary"><article><span>{t.total}</span><strong>{rows.length}</strong></article><article><span>{t.active}</span><strong>{rows.filter(r=>r.is_active).length}</strong></article><article><span>{t.status}</span><strong>{rows.filter(r=>!r.is_active).length}</strong></article></div>
  <div className="warehouse-grid">{filtered.map(w=><article className="warehouse-card" key={w.id} style={{cursor:"pointer"}} title={t.viewItems} onClick={()=>void openWarehouse(w)}><div className="warehouse-card-head"><strong>{ar?w.name_ar:w.name_en||w.name_ar}</strong><Warehouse size={19} color="#5275c5"/></div><p>{w.code} · {kindName(w.warehouse_type)}</p><div className="warehouse-meta"><span><MapPin size={13} style={{verticalAlign:"middle",marginInlineEnd:4}}/>{w.location||"—"}</span><span className={`warehouse-status ${w.is_active?"":"inactive"}`}>{w.is_active?t.on:t.off}</span></div></article>)}</div>
  {loading&&<div className="empty-state">{t.loading}</div>}{!loading&&!filtered.length&&<div className="empty-state">{t.empty}</div>}
  {notice&&<div className="notice"><span className="notice-dot"/>{notice}</div>}{error&&<div className="auth-message error" role="alert">{error}</div>}
  {show&&<div className="modal-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget)setShow(false);}}><div className="catalog-modal" role="dialog" aria-modal="true"><div style={{display:"flex",justifyContent:"space-between",alignItems:"center"}}><div><h2>{t.add}</h2><p>{t.subtitle}</p></div><button className="catalog-button icon-only-action" onClick={()=>setShow(false)} aria-label={t.cancel}><X size={17}/></button></div>
   <form onSubmit={submit}><div className="catalog-form">
    <label>{t.code}<input autoFocus dir="ltr" value={draft.code} onChange={e=>setDraft({...draft,code:e.target.value})}/></label>
    <label>{t.kind}<select value={draft.kind} onChange={e=>setDraft({...draft,kind:e.target.value as WarehouseKind})}>{kinds.map(k=><option key={k} value={k}>{kindName(k)}</option>)}</select></label>
    <label>{t.nameAr}<input value={draft.nameAr} onChange={e=>setDraft({...draft,nameAr:e.target.value})}/></label>
    <label>{t.nameEn}<input dir="ltr" value={draft.nameEn} onChange={e=>setDraft({...draft,nameEn:e.target.value})}/></label>
    <label className="full">{t.location}<input value={draft.location} onChange={e=>setDraft({...draft,location:e.target.value})}/></label>
   </div>{error&&<div style={{marginTop:12,color:"#b23b46",fontSize:12}}>{error}</div>}
   <div className="catalog-form-actions"><button type="button" className="catalog-button" onClick={()=>setShow(false)}>{t.cancel}</button><button type="submit" disabled={busy||!branchId} className="catalog-button primary"><Plus size={15}/>{busy?"…":t.create}</button></div></form>
  </div></div>}
 {selectedWarehouse&&<div className="modal-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget)setSelectedWarehouse(null);}}><div className="catalog-modal wide" role="dialog" aria-modal="true"><div style={{display:"flex",justifyContent:"space-between",alignItems:"center",gap:12}}><div><h2>{ar?selectedWarehouse.name_ar:selectedWarehouse.name_en||selectedWarehouse.name_ar}</h2><p>{selectedWarehouse.code} · {kindName(selectedWarehouse.warehouse_type)} · {t.currentItems}</p></div><button type="button" className="catalog-button icon-only-action" onClick={()=>setSelectedWarehouse(null)} title={t.cancel} aria-label={t.cancel}><X size={17}/></button></div>
   <div className="catalog-summary"><article><span>{t.currentItems}</span><strong>{warehouseItems.length}</strong></article><article role="button" tabIndex={0} style={{cursor:"pointer"}} onClick={()=>setQtyDetailsOpen(true)} onKeyDown={e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();setQtyDetailsOpen(true);}}} title={ar?"عرض تفاصيل الكمية الحالية":"View current quantity details"}><span>{t.currentQty}</span><strong className={((warehouseItems.reduce((sum,x)=>sum+Number(x.quantity_on_hand||0),0))<0?"negative-value":"")}>{warehouseItems.reduce((sum,x)=>sum+Number(x.quantity_on_hand||0),0).toLocaleString("en-US")}</strong></article><article><span>{t.itemValue}</span><strong className={((warehouseItems.reduce((sum,x)=>sum+Number(x.inventory_value||0),0))<0?"negative-value":"")}>{warehouseItems.reduce((sum,x)=>sum+Number(x.inventory_value||0),0).toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:2})} <span className="currency-suffix">{currencyLabel(warehouseCurrency,ar)}</span></strong></article></div>
   <div className="table-wrap"><table><thead><tr><th>{t.code}</th><th>{ar?"الصنف":"Item"}</th><th>{ar?"المقاس / اللون":"Size / Color"}</th><th>{t.currentQty}</th><th>{t.avgCost}</th><th>{t.itemValue}</th></tr></thead><tbody>{warehouseItems.map(x=><tr key={x.product_id+(x.variant_id||"")} className="clickable-document-row" tabIndex={0} title={ar?"تقرير حركة الصنف":"Item movement report"} onClick={()=>void openItemMovement({id:x.product_id,sku:x.sku,name_ar:x.product_name_ar,name_en:x.product_name_en||x.product_name_ar})} onKeyDown={e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();void openItemMovement({id:x.product_id,sku:x.sku,name_ar:x.product_name_ar,name_en:x.product_name_en||x.product_name_ar});}}}><td className="document-number">{shortDocumentNumber(x.sku)}</td><td>{ar?x.product_name_ar:(x.product_name_en||x.product_name_ar)}</td><td>{[x.size_code,x.color_code].filter(Boolean).join(" / ")||"—"}</td><td className={((Number(x.quantity_on_hand))<0?"negative-value":"")}>{Number(x.quantity_on_hand).toLocaleString("en-US")}</td><td className={((Number(x.average_unit_cost))<0?"negative-value":"")}>{Number(x.average_unit_cost).toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:4})}</td><td className={((Number(x.inventory_value))<0?"negative-value":"")}>{Number(x.inventory_value).toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:2})}</td></tr>)}</tbody><tfoot><tr><th>{ar?"الإجمالي":"Total"}: {warehouseItems.length}</th><th/><th/><th className={warehouseItems.reduce((s,x)=>s+Number(x.quantity_on_hand||0),0)<0?"negative-value":""}>{warehouseItems.reduce((s,x)=>s+Number(x.quantity_on_hand||0),0).toLocaleString("en-US")}</th><th/><th className={warehouseItems.reduce((s,x)=>s+Number(x.inventory_value||0),0)<0?"negative-value":""}>{warehouseItems.reduce((s,x)=>s+Number(x.inventory_value||0),0).toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:2})} {currencyLabel(warehouseCurrency,ar)}</th></tr></tfoot></table>
   {warehouseItemsLoading&&<div className="empty-state">{t.loading}</div>}{!warehouseItemsLoading&&warehouseItems.length===0&&<div className="empty-state">{t.noItems}</div>}</div></div></div>}
  {movementItem&&<div className="modal-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget)setMovementItem(null);}}><div className="catalog-modal wide" role="dialog" aria-modal="true"><div style={{display:"flex",justifyContent:"space-between",alignItems:"center",gap:12}}><div><h2>{ar?"تقرير حركة الصنف":"Item Movement Report"}</h2><p>{ar?movementItem.name_ar:movementItem.name_en} · {shortDocumentNumber(movementItem.sku)}</p></div><button type="button" className="catalog-button icon-only-action" onClick={()=>setMovementItem(null)} title={t.cancel} aria-label={t.cancel}><X size={17}/></button></div>{movementLoading?<div className="empty-state">{t.loading}</div>:itemMovementRows.length===0?<div className="empty-state">{ar?"لا توجد حركات لهذا الصنف.":"No movements for this item."}</div>:<div className="table-wrap"><table><thead><tr><th>{ar?"التاريخ":"Date"}</th><th>{ar?"النوع":"Type"}</th><th>{t.name}</th><th>{ar?"وارد":"Inbound"}</th><th>{ar?"منصرف":"Outbound"}</th><th>{ar?"الوحدة":"Unit"}</th><th>{ar?"الرصيد التراكمي":"Running Balance"}</th><th>{ar?"المستند المصدر":"Source Document"}</th></tr></thead><tbody>{[...itemMovementRows].reverse().map((m:any)=><tr key={m.id}><td>{formatDate(m.movement_date)}</td><td>{m.movement_type}</td><td>{rows.find(w=>w.id===m.warehouse_id)?.[ar?"name_ar":"name_en"]||m.warehouse_id?.slice(0,8)||"—"}</td><td className={Number(m.quantity_in||0)<0?"negative-value":""}>{Number(m.quantity_in||0).toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:4})}</td><td className={Number(m.quantity_out||0)<0?"negative-value":""}>{Number(m.quantity_out||0).toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:4})}</td><td>{m.unit_code||"—"}</td><td className={Number(m.running||0)<0?"negative-value":""}>{Number(m.running||0).toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:4})}</td><td>{m.sourceLabel||"—"}</td></tr>)}</tbody><tfoot><tr><th>{ar?"الإجمالي":"Total"}: {itemMovementRows.length}</th><th/><th/><th>{itemMovements.reduce((s:number,m:any)=>s+Number(m.quantity_in||0),0).toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:4})}</th><th>{itemMovements.reduce((s:number,m:any)=>s+Number(m.quantity_out||0),0).toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:4})}</th><th/><th>{itemMovementRows.length?Number(itemMovementRows[itemMovementRows.length-1].running||0).toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:4}):"—"}</th><th/></tr></tfoot></table></div>}</div></div>}
  {qtyDetailsOpen&&<div className="modal-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget)setQtyDetailsOpen(false);}}><div className="catalog-modal wide" role="dialog" aria-modal="true"><div style={{display:"flex",justifyContent:"space-between",alignItems:"center",gap:12}}><div><h2>{t.currentQty}</h2><p>{selectedWarehouse?(ar?selectedWarehouse.name_ar:selectedWarehouse.name_en||selectedWarehouse.name_ar):""}</p></div><button type="button" className="catalog-button icon-only-action" onClick={()=>setQtyDetailsOpen(false)} title={t.cancel} aria-label={t.cancel}><X size={17}/></button></div><div className="table-wrap"><table><thead><tr><th>{t.code}</th><th>{ar?"الصنف":"Item"}</th><th>{ar?"المقاس / اللون":"Size / Color"}</th><th>{t.currentQty}</th><th>{t.itemValue}</th></tr></thead><tbody>{warehouseItems.map(x=><tr key={x.product_id+(x.variant_id||"")}><td className="document-number">{shortDocumentNumber(x.sku)}</td><td>{ar?x.product_name_ar:(x.product_name_en||x.product_name_ar)}</td><td>{[x.size_code,x.color_code].filter(Boolean).join(" / ")||"—"}</td><td className={Number(x.quantity_on_hand)<0?"negative-value":""}>{Number(x.quantity_on_hand).toLocaleString("en-US")}</td><td className={Number(x.inventory_value)<0?"negative-value":""}>{Number(x.inventory_value).toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:2})}</td></tr>)}</tbody><tfoot><tr><th>{ar?"الإجمالي":"Total"}: {warehouseItems.length}</th><th/><th/><th>{warehouseItems.reduce((s,x)=>s+Number(x.quantity_on_hand||0),0).toLocaleString("en-US")}</th><th>{warehouseItems.reduce((s,x)=>s+Number(x.inventory_value||0),0).toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:2})} {currencyLabel(warehouseCurrency,ar)}</th></tr></tfoot></table></div></div></div>}
  </section>;
}
