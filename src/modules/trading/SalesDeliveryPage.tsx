import { shortDocumentNumber, formatDate } from "../../lib/format";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Plus, Truck, CheckCircle2, FileSpreadsheet, Share2, XCircle, Camera, Search } from "lucide-react";
import BarcodeCameraScanner from "../../components/BarcodeCameraScanner";
import { docStatusLabel } from "../../lib/labels";
import type { Language } from "../../i18n";
import DateRangeFilter from "../../components/DateRangeFilter";
import PlaceholderSelect from "../../components/PlaceholderSelect";
import type { Json, Tables } from "../../lib/database.types";
import { supabase } from "../../lib/supabase";
import { getErpScope, getDatabaseError, localDateString, fetchAllRows, fetchRowsInChunks } from "../../lib/erp";
import { downloadExcelFile } from "../../lib/export";
import { shareSummaryAsPdf } from "../../lib/pdf";
import { getOrLoadCached, invalidateQueryCache } from "../../lib/queryCache";
import { useErpRealtimeRefresh } from "../../lib/realtime";


async function cachedRows<T>(query:any,key:string,force=false):Promise<{data:T[]|null;error:any|null}>{
 const data=await getOrLoadCached<T[]>(key,async()=>{const result=await fetchAllRows<T>(query);if(result.error)throw result.error;return result.data||[];},{force});
 return {data,error:null};
}

type Order = Pick<Tables<"documents">,"id"|"document_number"|"document_date"|"party_id"|"status">;
type OrderLine = Pick<Tables<"document_lines">,"id"|"document_id"|"product_id"|"variant_id"|"quantity"|"unit_price">;
type Product = Pick<Tables<"products">,"id"|"sku"|"name_ar"|"name_en"|"base_unit"|"barcode">;
type Party = Pick<Tables<"parties">,"id"|"party_code"|"name_ar"|"name_en"|"phone">;
type Warehouse = Pick<Tables<"warehouses">,"id"|"code"|"name_ar"|"name_en">;
type Delivery = Pick<Tables<"sales_deliveries">,"id"|"delivery_number"|"delivery_date"|"status"|"sales_order_id"|"warehouse_id">;

const copy = {
 ar:{title:"تسليمات العملاء",subtitle:"إنشاء أذون تسليم مستقلة من أوامر البيع المعتمدة. لا يخصم المخزون إلا عند الترحيل.",new:"إذن تسليم جديد",order:"أمر البيع",warehouse:"المخزن",line:"الصنف",qty:"الكمية المسلمة",number:"رقم الإذن",date:"التاريخ",status:"الحالة",draft:"مسودة",posted:"مرحل",create:"حفظ الإذن",post:"ترحيل وصرف المخزون",cancel:"إلغاء",empty:"لا توجد أذون تسليم.",loading:"جارٍ التحميل…",required:"أكمل بيانات الإذن والكمية.",saved:"تم حفظ إذن التسليم كمسودة.",postedMsg:"تم ترحيل إذن التسليم وخصم الكمية المقبولة من المخزون.",noOrders:"لا توجد أوامر بيع معتمدة للتسليم.",noWarehouses:"لا توجد مخازن نشطة.",error:"تعذر إكمال العملية.",config:"اتصال قاعدة البيانات غير مهيأ. تحقق من إعدادات الاتصال ثم حاول مرة أخرى.",closeWithoutSaving:"إغلاق دون حفظ",refresh:"تحديث",selectOrder:"اختر أمر البيع",selectWarehouse:"اختر المخزن",selectLine:"اختر صنفاً من الأمر",remaining:"المتبقي من الأمر",choose:"اختر",created:"تم إنشاء الإذن",posting:"جارٍ الترحيل…",cancelDraft:"إلغاء المسودة",cancelling:"جارٍ الإلغاء…",cancelled:"ملغي",actions:"الإجراءات"},
 en:{title:"Customer Deliveries",subtitle:"Create separate delivery notes from approved sales orders. Stock is deducted only when posted.",new:"New Delivery Note",order:"Sales Order",warehouse:"Warehouse",line:"Item",qty:"Delivered Quantity",number:"Delivery No.",date:"Date",status:"Status",draft:"Draft",posted:"Posted",create:"Save Draft",post:"Post & Issue Stock",cancel:"Cancel",empty:"No delivery notes found.",loading:"Loading…",required:"Complete the delivery details and quantity.",saved:"Delivery note saved as draft.",postedMsg:"Delivery note posted and stock issued.",noOrders:"No approved sales orders are available.",noWarehouses:"No active warehouses found.",error:"The operation could not be completed.",config:"Database connection is not configured. Check the connection settings and try again.",closeWithoutSaving:"Close without saving",refresh:"Refresh",selectOrder:"Select sales order",selectWarehouse:"Select warehouse",selectLine:"Select an order item",remaining:"Order remaining",choose:"Select",created:"Delivery note created",posting:"Posting…",cancelDraft:"Cancel Draft",cancelling:"Cancelling…",cancelled:"Cancelled",actions:"Actions"}
};

export default function SalesDeliveryPage({language,canWrite=false,isActive=true}:{language:Language;canWrite?:boolean;isActive?:boolean}){
 const ar=language==="ar",t=copy[language];
 const [orders,setOrders]=useState<Order[]>([]),[lines,setLines]=useState<OrderLine[]>([]),[products,setProducts]=useState<Product[]>([]),[parties,setParties]=useState<Party[]>([]),[warehouses,setWarehouses]=useState<Warehouse[]>([]),[deliveries,setDeliveries]=useState<Delivery[]>([]),[reserved,setReserved]=useState<Record<string,number>>({});
 const [show,setShow]=useState(false),[dateRange,setDateRange]=useState({from:"",to:""}),[loading,setLoading]=useState(true),[saving,setSaving]=useState(false),[posting,setPosting]=useState(""),[cancelling,setCancelling]=useState(""),[error,setError]=useState(""),[notice,setNotice]=useState("");
 const [orderId,setOrderId]=useState(""),[warehouseId,setWarehouseId]=useState(""),[lineId,setLineId]=useState(""),[quantity,setQuantity]=useState(""),[deliverySearch,setDeliverySearch]=useState(""),[searchCameraOpen,setSearchCameraOpen]=useState(false);
 const filteredDeliveries=useMemo(()=>deliveries.filter(d=>{const q=deliverySearch.trim().toLowerCase();const orderNumber=orders.find(o=>o.id===d.sales_order_id)?.document_number||"";const warehouse=warehouses.find(w=>w.id===d.warehouse_id);return (!dateRange.from||d.delivery_date>=dateRange.from)&&(!dateRange.to||d.delivery_date<=dateRange.to)&&(!q||[d.delivery_number,shortDocumentNumber(d.delivery_number),orderNumber,shortDocumentNumber(orderNumber),warehouse?.code||"",warehouse?.name_ar||"",warehouse?.name_en||"",...lines.filter(l=>l.document_id===d.sales_order_id).flatMap(l=>{const p=products.find(x=>x.id===l.product_id);return p?[p.sku,shortDocumentNumber(p.sku),p.barcode||"",p.name_ar,p.name_en||""]:[];})].some(v=>v.toLowerCase().includes(q)));}),[deliveries,dateRange,deliverySearch,orders,warehouses,lines,products]);
 function exportDeliveries(){downloadExcelFile("Sales-Delivery-Notes",[t.number,t.date,t.order,t.warehouse,t.status],filteredDeliveries.map(d=>[shortDocumentNumber(d.delivery_number),formatDate(d.delivery_date),orderName(d.sales_order_id),warehouseName(d.warehouse_id),docStatusLabel(d.status,ar)]));}
 async function shareDeliveryPdf(d:Delivery){try{const client=supabase;if(!client)throw new Error(t.config);const {data,error}=await fetchAllRows(client.from("sales_delivery_lines").select("sales_order_line_id,quantity").eq("delivery_id",d.id));if(error)throw error;const fields:Array<[string,string]>=[[t.number,shortDocumentNumber(d.delivery_number)],[t.date,formatDate(d.delivery_date)],[t.order,orderName(d.sales_order_id)],[t.warehouse,warehouseName(d.warehouse_id)],[t.status,d.status==="posted"?t.posted:d.status==="cancelled"?t.cancelled:t.draft]];for(const row of data||[]){const line=lines.find(x=>x.id===row.sales_order_line_id);const product=line?products.find(x=>x.id===line.product_id):undefined;fields.push([product?(ar?product.name_ar:(product.name_en||product.name_ar)):t.line,String(row.quantity)+" "+(product?.base_unit||"")]);}const order=orders.find(x=>x.id===d.sales_order_id);const party=parties.find(x=>x.id===order?.party_id);const who=party?(ar?party.name_ar:(party.name_en||party.name_ar)):"";const date=formatDate(d.delivery_date);const message=ar?`${who?`مرحباً ${who}`:"مرحباً"}، مرفق إذن تسليم بتاريخ ${date}.`:`${who?`Hello ${who}`:"Hello"}, please find the delivery note dated ${date}.`;const result=await shareSummaryAsPdf(d.delivery_number,ar?"إذن تسليم "+d.delivery_number:"Delivery note "+d.delivery_number,fields,message,{ar,partyName:who,dateLabel:date,phone:party?.phone||"",message,fallbackTitle:ar?"إذن تسليم":"Delivery note"});if(result==="downloaded")setNotice(ar?"تم تنزيل PDF لإذن التسليم.":"Delivery PDF downloaded.");else if(result==="shared")setNotice(ar?"تم فتح مشاركة PDF لإذن التسليم.":"Delivery PDF share options opened.");else if(result==="printed")setNotice(ar?"تم فتح مستند الطباعة — احفظه بصيغة PDF.":"Print document opened — save it as PDF.");}catch(e){setError(getDatabaseError(e,language));}}


 async function load(force=false){
  if(!supabase){setLoading(false);setError(t.config);return;}
  setLoading(true);setError("");
  try{
   const scope=await getErpScope();
   const referenceKey=`erp-reference:${scope.userId}:${scope.organizationId}:${scope.branchId}:`;
   const [o,w,pa,p,d]=await Promise.all([
    fetchAllRows(supabase.from("documents").select("id,document_number,document_date,party_id,status").eq("branch_id",scope.branchId).eq("document_type","sales_order").in("status",["approved","partially_delivered","delivered"]).order("document_date",{ascending:false})),
    cachedRows<Warehouse>(supabase.from("warehouses").select("id,code,name_ar,name_en,warehouse_type").eq("is_active",true).eq("branch_id",scope.branchId).order("code"),referenceKey+"warehouses",force),
    cachedRows<Party>(supabase.from("parties").select("id,party_code,name_ar,name_en,phone").eq("organization_id",scope.organizationId).order("party_code"),referenceKey+"parties:all",force),
    cachedRows<Product>(supabase.from("products").select("id,sku,name_ar,name_en,barcode,base_unit,product_kind,default_warehouse_id,can_manufacture,can_purchase_ready").eq("organization_id",scope.organizationId).eq("is_active",true).order("sku"),referenceKey+"products",force),
    fetchAllRows(supabase.from("sales_deliveries").select("id,delivery_number,delivery_date,status,sales_order_id,warehouse_id").eq("branch_id",scope.branchId).order("created_at",{ascending:false}))
   ]);
   if(o.error)throw o.error;if(w.error)throw w.error;if(pa.error)throw pa.error;if(p.error)throw p.error;if(d.error)throw d.error;
   const ids=(o.data||[]).map(x=>x.id);
   const lineResult=ids.length?await fetchRowsInChunks<any>((chunk)=>(supabase as any).from("document_lines").select("id,document_id,product_id,variant_id,quantity,unit_price").in("document_id",chunk),ids):{data:[],error:null};
   if(lineResult.error)throw lineResult.error;
   const deliveryRows=(d.data||[]) as Delivery[];
   const deliveryIds=deliveryRows.filter(x=>x.status!=="cancelled").map(x=>x.id);
   const deliveryLineResult=deliveryIds.length?await fetchRowsInChunks<any>((chunk)=>(supabase as any).from("sales_delivery_lines").select("sales_order_line_id,quantity").in("delivery_id",chunk),deliveryIds):{data:[],error:null};
   if(deliveryLineResult.error)throw deliveryLineResult.error;
   const reservedMap:Record<string,number>={};
   for(const row of deliveryLineResult.data||[])reservedMap[row.sales_order_line_id]=(reservedMap[row.sales_order_line_id]||0)+Number(row.quantity);
   setReserved(reservedMap);
   setOrders((o.data||[]) as Order[]);setWarehouses((w.data||[]) as Warehouse[]);setParties((pa.data||[]) as Party[]);setProducts((p.data||[]) as Product[]);setLines((lineResult.data||[]) as OrderLine[]);setDeliveries(deliveryRows);
   
  }catch(e){setError(getDatabaseError(e,language));}finally{setLoading(false);}
 }
 useErpRealtimeRefresh(()=>{invalidateQueryCache("erp-reference:");void load(true);},["documents","sales_deliveries","products","warehouses","parties"],isActive);
 useEffect(()=>{ if(isActive) void load(); },[language,isActive]);
 const selectedOrder=orders.find(x=>x.id===orderId);
 const orderLines=lines.filter(x=>x.document_id===orderId);
 const selectedLine=orderLines.find(x=>x.id===lineId);
 const productName=(id:string)=>{const p=products.find(x=>x.id===id);return p?(ar?p.name_ar:(p.name_en||p.name_ar)):"—";};
 const orderName=(id:string)=>{const number=orders.find(x=>x.id===id)?.document_number;return number?shortDocumentNumber(number):"—";};
 const warehouseName=(id:string)=>{const w=warehouses.find(x=>x.id===id);return w?(ar?w.name_ar:w.name_en):"—";};
 const remaining=(line:OrderLine)=>Math.max(0,Number(line.quantity)-(reserved[line.id]||0));
 async function create(e:FormEvent<HTMLFormElement>){
  e.preventDefault();if(!supabase||!canWrite)return;
  const qty=Number(quantity);
  if(!selectedOrder||!warehouseId||!selectedLine||!Number.isFinite(qty)||qty<=0){setError(t.required);return;}
  setSaving(true);setError("");setNotice("");
  try{
   const number="DN-"+localDateString().replaceAll("-","")+"-"+crypto.randomUUID().slice(0,6).toUpperCase();
   const {error}=await supabase.rpc("create_sales_delivery_draft",{p_sales_order_id:orderId,p_warehouse_id:warehouseId,p_delivery_number:number,p_delivery_date:localDateString(),p_notes:"",p_lines:[{sales_order_line_id:lineId,quantity:qty}] as Json});
   if(error)throw error;
   setShow(false);setNotice(t.saved);setQuantity("");setLineId("");await load();
  }catch(e){setError(getDatabaseError(e,language));}finally{setSaving(false);}
 }
 async function cancelDraft(id:string){if(!canWrite)return;
  if(!supabase)return;setCancelling(id);setError("");setNotice("");
  try{const {error}=await supabase.rpc("cancel_sales_delivery",{p_delivery_id:id});if(error)throw error;setNotice(ar?"تم إلغاء المسودة دون التأثير على المخزون.":"Draft cancelled without affecting stock.");await load();}
  catch(e){setError(getDatabaseError(e,language));}finally{setCancelling("");}
 }
 async function post(id:string){if(!canWrite)return;
  if(!supabase)return;setPosting(id);setError("");setNotice("");
  try{const {error}=await supabase.rpc("post_sales_delivery",{p_delivery_id:id});if(error)throw error;setNotice(t.postedMsg);await load();}
  catch(e){setError(getDatabaseError(e,language));}finally{setPosting("");}
 }
 return <section>
  <div className="module-toolbar"><div><h2>{t.title}</h2><p>{t.subtitle}</p></div><div className="catalog-actions"><button className="catalog-button export-excel-button" onClick={exportDeliveries}><FileSpreadsheet size={15}/>{ar?"تصدير Excel":"Export Excel"}</button>{canWrite&&<button className="catalog-button primary" onClick={()=>{setShow(true);setError("");setNotice("");}}><Plus size={16}/>{t.new}</button>}</div></div>
  {notice&&<div className="auth-message success">{notice}</div>}{error&&<div className="auth-message error" role="alert">{error}</div>}
  <div className="catalog-filters" style={{display:"flex",gap:10,marginBottom:12}}><span className="user-search"><Search size={16}/><input className="catalog-search" value={deliverySearch} onChange={e=>setDeliverySearch(e.target.value)} placeholder={ar?"ابحث برقم الإذن أو أمر البيع أو الصنف...":"Search delivery, order or item..."} aria-label={ar?"بحث":"Search"}/></span><button type="button" className="catalog-button icon-only-action" onClick={()=>setSearchCameraOpen(true)} title={ar?"مسح باركود بكاميرا الموبايل للبحث":"Scan barcode with phone camera to search"} aria-label={ar?"مسح باركود بكاميرا الموبايل للبحث":"Scan barcode with phone camera to search"}><Camera size={16}/></button></div><DateRangeFilter language={language} onChange={(from,to)=>setDateRange({from,to})}/><div className="panel catalog-table-panel"><div className="table-wrap"><table><thead><tr><th>{t.number}</th><th>{t.date}</th><th>{t.order}</th><th>{t.warehouse}</th><th>{t.status}</th><th>{t.actions}</th></tr></thead><tbody>{filteredDeliveries.map(d=><tr key={d.id}><td className="document-number">{shortDocumentNumber(d.delivery_number)}</td><td>{formatDate(d.delivery_date)}</td><td>{orderName(d.sales_order_id)}</td><td>{warehouseName(d.warehouse_id)}</td><td><span className={"status "+(d.status==="posted"?"status-completed":"status-open")}>{d.status==="posted"?t.posted:d.status==="cancelled"?t.cancelled:t.draft}</span></td><td><div className="catalog-actions"><button className="catalog-button" onClick={()=>void shareDeliveryPdf(d)} title={ar?"مشاركة PDF":"Share PDF"} aria-label={ar?"مشاركة PDF":"Share PDF"}><Share2 size={15}/>{ar?"مشاركة PDF":"Share PDF"}</button>{d.status==="draft"&&canWrite&&<><button className="catalog-button primary" disabled={posting===d.id||cancelling===d.id} onClick={()=>void post(d.id)} title={posting===d.id?t.posting:t.post} aria-label={posting===d.id?t.posting:t.post}><CheckCircle2 size={15}/>{posting===d.id?t.posting:t.post}</button><button className="catalog-button" disabled={posting===d.id||cancelling===d.id} onClick={()=>void cancelDraft(d.id)} title={cancelling===d.id?t.cancelling:t.cancelDraft} aria-label={cancelling===d.id?t.cancelling:t.cancelDraft}><XCircle size={15}/>{cancelling===d.id?t.cancelling:t.cancelDraft}</button></>}</div></td></tr>)}</tbody><tfoot><tr><th>{ar?"الإجمالي":"Total"}: {filteredDeliveries.length}</th><th/><th/><th/><th/><th/></tr></tfoot></table>{loading&&<div className="empty-state">{t.loading}</div>}{!loading&&!filteredDeliveries.length&&<div className="empty-state">{t.empty}</div>}</div></div>
  {show&&<div className="modal-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget)setShow(false);}}><div className="catalog-modal wide invoice-entry-modal" role="dialog" aria-modal="true"><div style={{display:"flex",alignItems:"center",justifyContent:"space-between"}}><h2><Truck size={18} style={{verticalAlign:"middle",marginInlineEnd:8}}/>{t.new}</h2><button className="catalog-button icon-only-action" type="button" onClick={()=>setShow(false)} title={ar?"إغلاق":"Close"} aria-label={ar?"إغلاق":"Close"}>×</button></div><form onSubmit={create}><div className="catalog-form">
   <label className="full">{t.order}<PlaceholderSelect value={orderId} required hint={t.selectOrder} label={t.order} onChange={e=>{setOrderId(e.target.value);setLineId("");}}>{orders.filter(o=>o.status!=="delivered").map(o=><option key={o.id} value={o.id}>{shortDocumentNumber(o.document_number)} · {formatDate(o.document_date)}</option>)}</PlaceholderSelect></label>
   <label>{t.warehouse}<PlaceholderSelect value={warehouseId} required hint={t.selectWarehouse} label={t.warehouse} onChange={e=>setWarehouseId(e.target.value)}>{warehouses.map(w=><option key={w.id} value={w.id}>{ar?w.name_ar:(w.name_en||w.name_ar)}</option>)}</PlaceholderSelect></label>
   <label className="full">{t.line}<PlaceholderSelect value={lineId} required hint={t.selectLine} label={t.line} onChange={e=>setLineId(e.target.value)}>{orderLines.map(l=><option key={l.id} value={l.id}>{productName(l.product_id)} · {l.quantity} {products.find(p=>p.id===l.product_id)?.base_unit}</option>)}</PlaceholderSelect></label>
   <label>{t.qty}<input type="number" min="0.0001" step="0.0001" max={selectedLine?remaining(selectedLine):undefined} value={quantity} onChange={e=>setQuantity(e.target.value)} required/></label>
   <label>{t.remaining}<input readOnly value={selectedLine?remaining(selectedLine):"—"}/></label>
  </div>{!orders.filter(o=>o.status!=="delivered").length&&<div className="auth-message error">{t.noOrders}</div>}{!warehouses.length&&<div className="auth-message error">{t.noWarehouses}</div>}<div className="catalog-form-actions"><button type="button" className="catalog-button" onClick={()=>setShow(false)}>{t.closeWithoutSaving}</button><button type="submit" className="catalog-button primary" disabled={saving||!orders.length||!warehouses.length||!canWrite}>{saving?"…":t.create}</button></div></form></div></div>}
 {searchCameraOpen&&<BarcodeCameraScanner language={language} onDetected={code=>{setSearchCameraOpen(false);setDeliverySearch(code);}} onClose={()=>setSearchCameraOpen(false)}/>}
  </section>;
}
