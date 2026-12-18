import { shortDocumentNumber, formatDate } from "../../lib/format";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { CheckCircle2, Plus, Search, X, FileSpreadsheet, Share2, Camera } from "lucide-react";
import BarcodeCameraScanner from "../../components/BarcodeCameraScanner";
import { docStatusLabel } from "../../lib/labels";
import type { Json, Tables } from "../../lib/database.types";
import type { Language } from "../../i18n";
import DateRangeFilter from "../../components/DateRangeFilter";
import PlaceholderSelect from "../../components/PlaceholderSelect";
import { getDatabaseError, getErpScope, localDateString, fetchAllRows, fetchRowsInChunks, fetchCachedRowsInChunks } from "../../lib/erp";
import { supabase } from "../../lib/supabase";
import { downloadExcelFile } from "../../lib/export";
import { shareSummaryAsPdf } from "../../lib/pdf";
import { getOrLoadCached, invalidateQueryCache } from "../../lib/queryCache";
import { useErpRealtimeRefresh } from "../../lib/realtime";
import { useCreateIntent } from "../../lib/createIntent";


async function cachedRows<T>(query:any,key:string,force=false):Promise<{data:T[]|null;error:any|null}>{
 const data=await getOrLoadCached<T[]>(key,async()=>{const result=await fetchAllRows<T>(query);if(result.error)throw result.error;return result.data||[];},{force});
 return {data,error:null};
}

type Order = Pick<Tables<"documents">, "id" | "document_number" | "document_date" | "party_id" | "status">;
type OrderLine = Pick<Tables<"document_lines">, "id" | "document_id" | "product_id" | "variant_id" | "quantity" | "unit_price" | "discount_amount">;
type UnitMapping=Pick<Tables<"product_units">,"id"|"product_id"|"unit_code"|"conversion_to_base"|"is_purchase_unit"|"is_sales_unit">;
type Product = Pick<Tables<"products">, "id" | "sku" | "name_ar" | "name_en" | "base_unit" | "barcode">&{units:UnitMapping[]};
type Party = Pick<Tables<"parties">, "id" | "name_ar" | "name_en" | "party_code" | "phone">;
type Warehouse = Pick<Tables<"warehouses">, "id" | "code" | "name_ar" | "name_en" | "warehouse_type">;
type Receipt = Pick<Tables<"purchase_receipts">, "id" | "receipt_number" | "receipt_date" | "purchase_order_id" | "warehouse_id" | "status">;
type Entry = { received: string; accepted: string; rejected: string; unitCode:string; conversion:string };
const purchaseUnitConversionEnabled=true;

const words = {
 ar: { title:"استلام وفحص المشتريات", subtitle:"استلام جزئي أو كامل من أمر شراء مع فصل المقبول عن المرفوض. لا يدخل المخزون إلا المقبول بعد الترحيل.", order:"أمر الشراء", warehouse:"مخزن الاستلام", date:"تاريخ الاستلام", number:"رقم إذن الاستلام", item:"الصنف", ordered:"المطلوب", receivedBefore:"تم استلامه", remaining:"المتبقي", receivedNow:"الوارد الآن", accepted:"المقبول", rejected:"المرفوض", unit:"الوحدة", create:"حفظ إذن الاستلام كمسودة", add:"إذن استلام جديد", post:"ترحيل وإضافة المقبول للمخزون", posted:"مرحل", draft:"مسودة", cancel:"إلغاء", empty:"لا توجد أوامر شراء معتمدة أو أذون استلام.", loading:"جارٍ تحميل بيانات الاستلام...", saved:"تم حفظ إذن الاستلام كمسودة دون تغيير المخزون.", postedOk:"تم الترحيل وإضافة الكميات المقبولة إلى المخزون.", required:"اختر أمر شراء ومخزن استلام وأدخل كميات صحيحة.", noOptions:"يجب اعتماد أمر الشراء أولاً وإضافة مخزن وأصناف.", chooseOrder:"اختر أمر شراء معتمداً", chooseWarehouse:"اختر مخزن الاستلام", search:"ابحث برقم الإذن أو أمر الشراء...", status:"الحالة", actions:"الإجراء", error:"تعذر إتمام العملية.",config:"اتصال قاعدة البيانات غير مهيأ. تحقق من إعدادات الاتصال ثم حاول مرة أخرى.",closeWithoutSaving:"إغلاق دون حفظ",unitConversionPending:"وحدات الشراء البديلة متاحة؛ يتم تحويل الكمية إلى الوحدة الأساسية قبل التحقق والترحيل." },
 en: { title:"Purchase Receiving & Inspection", subtitle:"Receive partially or fully against a purchase order. Accepted goods enter inventory only after posting.", order:"Purchase Order", warehouse:"Receiving Warehouse", date:"Receipt Date", number:"Receipt No.", item:"Item", ordered:"Ordered", receivedBefore:"Received", remaining:"Remaining", receivedNow:"Received Now", accepted:"Accepted", rejected:"Rejected", unit:"Unit", create:"Save Receipt Draft", add:"New Goods Receipt", post:"Post & Add Accepted Stock", posted:"Posted", draft:"Draft", cancel:"Cancel", empty:"No approved purchase orders or receipts found.", loading:"Loading receiving data...", saved:"Receipt saved as draft. Inventory was not changed.", postedOk:"Receipt posted and accepted quantities added to stock.", required:"Choose an order and warehouse, then enter valid quantities.", noOptions:"Approve a purchase order and add a warehouse and products first.", chooseOrder:"Choose an approved purchase order", chooseWarehouse:"Choose receiving warehouse", search:"Search receipt or purchase order...", status:"Status", actions:"Action", error:"The operation could not be completed.",config:"Database connection is not configured. Check the connection settings and try again.",closeWithoutSaving:"Close without saving",unitConversionPending:"Alternate purchase units are enabled and converted to the base unit before posting." }
};

export default function PurchaseReceivingPage({ language,canWrite=false,isActive=true }: { language: Language; canWrite?:boolean; isActive?:boolean }) {
 const ar = language === "ar", t = words[language];
 const [orders,setOrders] = useState<Order[]>([]);
 const [lines,setLines] = useState<OrderLine[]>([]);
 const [products,setProducts] = useState<Product[]>([]);
 const [parties,setParties] = useState<Party[]>([]);
 const [warehouses,setWarehouses] = useState<Warehouse[]>([]);
 const [receipts,setReceipts] = useState<Receipt[]>([]);
 const [receivedMap,setReceivedMap] = useState<Record<string,number>>({});
 const [query,setQuery] = useState(""),[searchCameraOpen,setSearchCameraOpen]=useState(false);
 const [dateRange,setDateRange]=useState({from:"",to:""});
 const [show,setShow] = useState(false);
 const [selectedOrder,setSelectedOrder] = useState("");
 const [selectedWarehouse,setSelectedWarehouse] = useState("");
 const [entries,setEntries] = useState<Record<string,Entry>>({});
 const [loading,setLoading] = useState(true),[saving,setSaving] = useState(false),[posting,setPosting] = useState("");
 const [error,setError] = useState(""),[notice,setNotice] = useState("");

 async function load(force=false) {
  if (!supabase) { setLoading(false); setError(t.config); return; }
  setLoading(true); setError("");
  try {
   const scope = await getErpScope();
   const referenceKey=`erp-reference:${scope.userId}:${scope.organizationId}:${scope.branchId}:`;
   const [o,p,pa,w,r] = await Promise.all([
    fetchAllRows(supabase.from("documents").select("id,document_number,document_date,party_id,status").eq("branch_id",scope.branchId).eq("document_type","purchase_order").in("status",["approved","partially_received","received"]).order("document_date",{ascending:false})),
    cachedRows<Pick<Tables<"products">,"id"|"sku"|"name_ar"|"name_en"|"base_unit"|"barcode">>(supabase.from("products").select("id,sku,name_ar,name_en,barcode,base_unit,product_kind,default_warehouse_id,can_manufacture,can_purchase_ready").eq("organization_id",scope.organizationId).eq("is_active",true).order("sku"),referenceKey+"products",force),
    // Receiving resolves party names for existing orders, including since-deactivated
    // suppliers — a deliberately separate row set from the active-only eponymous
    // "parties" key others share. Still invalidated by the erp-reference: prefix.
    cachedRows<Party>(supabase.from("parties").select("id,party_code,name_ar,name_en,party_kind,phone").eq("organization_id",scope.organizationId).order("party_code"),referenceKey+"parties:all",force),
    cachedRows<Warehouse>(supabase.from("warehouses").select("id,code,name_ar,name_en,warehouse_type").eq("branch_id",scope.branchId).eq("is_active",true).order("code"),referenceKey+"warehouses",force),
    fetchAllRows(supabase.from("purchase_receipts").select("id,receipt_number,receipt_date,purchase_order_id,warehouse_id,status").eq("branch_id",scope.branchId).order("created_at",{ascending:false}))
   ]);
   if(o.error) throw o.error; if(p.error) throw p.error; if(pa.error) throw pa.error; if(w.error) throw w.error; if(r.error) throw r.error;
   // Lines only for the purchase orders this page can receive against;
   // the whole document_lines table must never be downloaded here.
   const orderIds=(o.data||[]).map((x:any)=>x.id);
   const l=orderIds.length?await fetchRowsInChunks<OrderLine>((chunk)=>(supabase as any).from("document_lines").select("id,document_id,product_id,variant_id,quantity,unit_price,discount_amount").in("document_id",chunk),orderIds):{data:[],error:null} as any;
   if(l.error) throw l.error;
   const productRows=p.data||[],productIds=productRows.map(x=>x.id);
   const unitResult=productIds.length?await fetchCachedRowsInChunks<UnitMapping>((chunk)=>(supabase as any).from("product_units").select("id,product_id,unit_code,conversion_to_base,is_base,is_purchase_unit,is_sales_unit").in("product_id",chunk),productIds,referenceKey+"product-units",{force}):{data:[],error:null};
   if(unitResult.error)throw unitResult.error;
   const unitMap=new Map<string,UnitMapping[]>();
   for(const unit of (unitResult.data||[]) as UnitMapping[]){const list=unitMap.get(unit.product_id)||[];list.push(unit);unitMap.set(unit.product_id,list);}
   const productRowsWithUnits=productRows.map(product=>({...product,units:unitMap.get(product.id)||[]})) as Product[];
   const receiptRows = (r.data || []) as Receipt[];
   const postedIds = receiptRows.filter(x=>x.status==="posted").map(x=>x.id);
   let sums:Record<string,number> = {};
   if(postedIds.length) {
    const {data,error:lineError} = await fetchRowsInChunks<any>((chunk)=>(supabase as any).from("purchase_receipt_lines").select("receipt_id,purchase_order_line_id,received_quantity,conversion_to_base").in("receipt_id",chunk),postedIds);
    if(lineError) throw lineError;
    for(const row of (data || [])) sums[row.purchase_order_line_id] = (sums[row.purchase_order_line_id] || 0) + Number(row.received_quantity)*Number(row.conversion_to_base||1);
   }
   setOrders((o.data||[]) as Order[]); setLines((l.data||[]) as OrderLine[]);
   setProducts(productRowsWithUnits); setParties((pa.data||[]) as Party[]);
   setWarehouses((w.data||[]) as Warehouse[]); setReceipts(receiptRows); setReceivedMap(sums);
   setSelectedOrder(v=>v || o.data?.[0]?.id || ""); setSelectedWarehouse(v=>v || w.data?.[0]?.id || "");
  } catch(e) { setError(getDatabaseError(e,language)); }
  finally { setLoading(false); }
 }
 useErpRealtimeRefresh(()=>{invalidateQueryCache("erp-reference:");void load(true);},["documents","purchase_receipts","products","product_units","parties","warehouses"],isActive);
 useEffect(()=>{ if(isActive) void load(); },[language,isActive]);

 const productMap = useMemo(()=>new Map(products.map(x=>[x.id,x])),[products]);
 const partyMap = useMemo(()=>new Map(parties.map(x=>[x.id,x])),[parties]);
 const orderMap = useMemo(()=>new Map(orders.map(x=>[x.id,x])),[orders]);
 const receivableOrders = orders.filter(x=>x.status==="approved"||x.status==="partially_received");
 // Dashboard shortcut: same action as this page's own create button (openNew).
 const retryReceiptIntent = useCreateIntent("goodsReceipt", () => {
  if (!isActive) return false;
  if (loading || !receivableOrders.length || !warehouses.length) return false;
  openNew();
 });
 useEffect(() => { if (!loading && receivableOrders.length && warehouses.length) retryReceiptIntent(); }, [loading, receivableOrders.length, warehouses.length]);
 const selectedLines = lines.filter(x=>x.document_id===selectedOrder && Number(x.quantity)>(receivedMap[x.id]||0));
 const visibleReceipts = receipts.filter(r=>(!dateRange.from||r.receipt_date>=dateRange.from)&&(!dateRange.to||r.receipt_date<=dateRange.to)&&[r.receipt_number,shortDocumentNumber(r.receipt_number),orderMap.get(r.purchase_order_id)?.document_number||"",shortDocumentNumber(orderMap.get(r.purchase_order_id)?.document_number||""),...lines.filter(l=>l.document_id===r.purchase_order_id).flatMap(l=>{const p=productMap.get(l.product_id);return p?[p.sku,shortDocumentNumber(p.sku),p.barcode||"",p.name_ar,p.name_en||""]:[];})].some(x=>x.toLowerCase().includes(query.trim().toLowerCase())));

 function openNew() {
  setEntries({}); setError(""); setNotice("");
  setSelectedOrder(""); setSelectedWarehouse("");
  setShow(true);
 }
 function updateEntry(id:string,key:keyof Entry,value:string) {
  setEntries(v=>{
   const line=lines.find(x=>x.id===id),product=products.find(x=>x.id===line?.product_id);
   const current=v[id]||{received:"",accepted:"",rejected:"",unitCode:product?.base_unit||"",conversion:"1"};
   if(key==="unitCode"){const mapping=product?.units.find(unit=>unit.unit_code===value);return {...v,[id]:{...current,unitCode:value,conversion:String(mapping?.conversion_to_base||1)}};}
   const updated=key==="received"?{...current,received:value,accepted:value,rejected:"0"}:{...current,[key]:value};
   return {...v,[id]:updated};
  });
 }
 async function submit(e:FormEvent<HTMLFormElement>) {
  e.preventDefault(); if(!supabase) return;
  const payload = selectedLines.filter(x=>Number(entries[x.id]?.received||0)>0).map(x=>({
   purchase_order_line_id:x.id,
   received_quantity:Number(entries[x.id].received),
   accepted_quantity:Number(entries[x.id].accepted||0),
   rejected_quantity:Number(entries[x.id].rejected||0),
   unit_code:entries[x.id].unitCode||products.find(p=>p.id===x.product_id)?.base_unit,
   conversion_to_base:Number(entries[x.id].conversion||1)
  }));
  if(!selectedOrder||!selectedWarehouse||!payload.length||payload.some(x=>!Number.isFinite(x.received_quantity)||x.received_quantity<=0||x.accepted_quantity<0||x.rejected_quantity<0||x.accepted_quantity+x.rejected_quantity!==x.received_quantity||x.received_quantity*x.conversion_to_base>Number(selectedLines.find(line=>line.id===x.purchase_order_line_id)?.quantity||0)-(receivedMap[x.purchase_order_line_id]||0)+0.000001)) {setError(t.required);return;}
  setSaving(true);setError("");setNotice("");
  try {
   const scope=await getErpScope();
   const number="GR-"+localDateString().replaceAll("-","")+"-"+crypto.randomUUID().slice(0,6).toUpperCase();
   const {error}=await supabase.rpc("create_purchase_receipt_draft",{
    p_organization_id:scope.organizationId,p_branch_id:scope.branchId,p_receipt_number:number,
    p_receipt_date:localDateString(),p_purchase_order_id:selectedOrder,
    p_warehouse_id:selectedWarehouse,p_notes:"",p_lines:payload as Json
   });
   if(error) throw error;
   setShow(false);setNotice(t.saved);await load();
  } catch(e) {setError(getDatabaseError(e,language));}
  finally {setSaving(false);}
 }
 async function post(id:string) {
  if(!canWrite)return;
  if(!supabase)return; setPosting(id);setError("");setNotice("");
  try {const {error}=await supabase.rpc("post_purchase_receipt",{p_receipt_id:id});if(error)throw error;setNotice(t.postedOk);await load();}
  catch(e){setError(getDatabaseError(e,language));}
  finally{setPosting("");}
 }
 const name=(p:Product|undefined)=>p?(ar?p.name_ar:(p.name_en||p.name_ar)):"—";
 const partyName=(id:string|null)=>{const p=partyMap.get(id||"");return p?(ar?p.name_ar:(p.name_en||p.name_ar)):"—";};
 function exportReceipts(){downloadExcelFile("Purchase-Receiving-Notes",[t.number,t.date,t.order,t.warehouse,t.status],visibleReceipts.map(r=>[shortDocumentNumber(r.receipt_number),formatDate(r.receipt_date),shortDocumentNumber(orderMap.get(r.purchase_order_id)?.document_number||""),warehouses.find(w=>w.id===r.warehouse_id)?.[ar?"name_ar":"name_en"]||"",docStatusLabel(r.status,ar)]));}
 async function shareReceivingPdf(r:Receipt){try{const client=supabase;if(!client)throw new Error(t.config);const {data,error}=await client.from("purchase_receipt_lines").select("product_id,received_quantity,accepted_quantity,rejected_quantity,unit_code").eq("receipt_id",r.id);if(error)throw error;const fields:Array<[string,string]>=[[t.number,shortDocumentNumber(r.receipt_number)],[t.date,formatDate(r.receipt_date)],[t.order,shortDocumentNumber(orderMap.get(r.purchase_order_id)?.document_number||"—")],[t.warehouse,warehouses.find(w=>w.id===r.warehouse_id)?.[ar?"name_ar":"name_en"]||"—"],[t.status,r.status==="posted"?t.posted:t.draft]];for(const row of data||[]){const product=products.find(p=>p.id===row.product_id);fields.push([product?(ar?product.name_ar:(product.name_en||product.name_ar)):t.item,(ar?"وارد ":"Received ")+row.received_quantity+" · "+(ar?"مقبول ":"Accepted ")+row.accepted_quantity+" · "+(ar?"مرفوض ":"Rejected ")+row.rejected_quantity+" "+row.unit_code]);}const order=orderMap.get(r.purchase_order_id);const party=partyMap.get(order?.party_id||"");const who=party?(ar?party.name_ar:(party.name_en||party.name_ar)):"";const date=formatDate(r.receipt_date);const message=ar?`${who?`مرحباً ${who}`:"مرحباً"}، مرفق إذن استلام بتاريخ ${date}.`:`${who?`Hello ${who}`:"Hello"}, please find the goods receipt dated ${date}.`;const result=await shareSummaryAsPdf(r.receipt_number,ar?"إذن استلام "+r.receipt_number:"Goods receipt "+r.receipt_number,fields,message,{ar,partyName:who,dateLabel:date,phone:party?.phone||"",message,fallbackTitle:ar?"إذن استلام":"Goods receipt"});if(result==="downloaded")setNotice(ar?"تم تنزيل PDF لإذن الاستلام.":"Receiving PDF downloaded.");else if(result==="shared")setNotice(ar?"تم فتح مشاركة PDF لإذن الاستلام.":"Receiving PDF share options opened.");else if(result==="printed")setNotice(ar?"تم فتح مستند الطباعة — احفظه بصيغة PDF.":"Print document opened — save it as PDF.");}catch(e){setError(getDatabaseError(e,language));}}


 return <section>
  <div className="module-toolbar"><div><h2>{t.title}</h2><p>{t.subtitle}</p></div><div className="catalog-actions">
   <button className="catalog-button export-excel-button" onClick={exportReceipts}><FileSpreadsheet size={15}/>{ar?"تصدير Excel":"Export Excel"}</button><div className="user-search"><Search size={16}/><input className="catalog-search" value={query} onChange={e=>setQuery(e.target.value)} placeholder={t.search}/></div><button type="button" className="catalog-button icon-only-action" onClick={()=>setSearchCameraOpen(true)} title={ar?"مسح باركود بكاميرا الموبايل للبحث":"Scan barcode with phone camera to search"} aria-label={ar?"مسح باركود بكاميرا الموبايل للبحث":"Scan barcode with phone camera to search"}><Camera size={16}/></button>
   {canWrite&&<button className="catalog-button primary" onClick={openNew} disabled={!receivableOrders.length||!warehouses.length}><Plus size={16}/>{t.add}</button>}
  </div></div>
  {notice&&<div className="auth-message success">{notice}</div>}{error&&<div className="auth-message error" role="alert">{error}</div>}
  <DateRangeFilter language={language} onChange={(from,to)=>setDateRange({from,to})}/><div className="panel catalog-table-panel"><div className="table-wrap"><table><thead><tr><th>{t.number}</th><th>{t.date}</th><th>{t.order}</th><th>{t.warehouse}</th><th>{t.status}</th><th>{t.actions}</th></tr></thead><tbody>
   {visibleReceipts.map(r=><tr key={r.id}><td className="document-number">{shortDocumentNumber(r.receipt_number)}</td><td>{formatDate(r.receipt_date)}</td><td>{shortDocumentNumber(orderMap.get(r.purchase_order_id)?.document_number||"—")}</td><td>{warehouses.find(w=>w.id===r.warehouse_id)?.[ar?"name_ar":"name_en"]||"—"}</td><td><span className="status status-open">{r.status==="posted"?t.posted:t.draft}</span></td><td><div className="catalog-actions"><button className="catalog-button" onClick={()=>void shareReceivingPdf(r)} title={ar?"مشاركة PDF":"Share PDF"} aria-label={ar?"مشاركة PDF":"Share PDF"}><Share2 size={15}/>{ar?"مشاركة PDF":"Share PDF"}</button>{r.status==="draft"&&canWrite&&<button className="catalog-button primary" disabled={posting===r.id} onClick={()=>void post(r.id)} title={posting===r.id?"…":t.post} aria-label={posting===r.id?"…":t.post}><CheckCircle2 size={15}/>{posting===r.id?"…":t.post}</button>}</div></td></tr>)}
  </tbody><tfoot><tr><th>{ar?"الإجمالي":"Total"}: {visibleReceipts.length}</th><th/><th/><th/><th/><th/></tr></tfoot></table>{loading&&<div className="empty-state">{t.loading}</div>}{!loading&&!visibleReceipts.length&&<div className="empty-state">{t.empty}</div>}</div></div>
  {show&&<div className="modal-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget)setShow(false);}}><div className="catalog-modal wide invoice-entry-modal" role="dialog" aria-modal="true"><div style={{display:"flex",justifyContent:"space-between",alignItems:"center"}}><h2>{t.add}</h2><button className="catalog-button icon-only-action" onClick={()=>setShow(false)} title={ar?"إغلاق":"Close"} aria-label={ar?"إغلاق":"Close"}><X size={17}/></button></div>
   <form onSubmit={submit}><div className="catalog-form">
    <label>{t.order}<PlaceholderSelect value={selectedOrder} required hint={t.chooseOrder} label={t.order} onChange={e=>{setSelectedOrder(e.target.value);setEntries({});}}>{receivableOrders.map(o=><option key={o.id} value={o.id}>{shortDocumentNumber(o.document_number)} · {partyName(o.party_id)}</option>)}</PlaceholderSelect></label>
    <label>{t.warehouse}<PlaceholderSelect value={selectedWarehouse} required hint={t.chooseWarehouse} label={t.warehouse} onChange={e=>setSelectedWarehouse(e.target.value)}>{warehouses.map(w=><option key={w.id} value={w.id}>{ar?w.name_ar:(w.name_en||w.name_ar)}</option>)}</PlaceholderSelect></label>
   </div>
   <p className="caption">{t.unitConversionPending}</p><div className="table-wrap" style={{marginTop:16}}><table><thead><tr><th>{t.item}</th><th>{t.ordered}</th><th>{t.receivedBefore}</th><th>{t.remaining}</th><th>{t.unit}</th><th>{t.receivedNow}</th><th>{t.accepted}</th><th>{t.rejected}</th></tr></thead><tbody>
    {selectedLines.map(line=>{const p=productMap.get(line.product_id),remaining=Number(line.quantity)-(receivedMap[line.id]||0),entry=entries[line.id]||{received:"",accepted:"",rejected:"",unitCode:p?.base_unit||"",conversion:"1"},conversion=Number(entry.conversion)||1;return <tr key={line.id}><td>{name(p)}<small style={{display:"block",color:"#8792a5"}}>{p?.base_unit}</small></td><td className={((Number(line.quantity))<0?"negative-value":"")}>{Number(line.quantity).toLocaleString("en-US")}</td><td className={(((receivedMap[line.id]||0))<0?"negative-value":"")}>{(receivedMap[line.id]||0).toLocaleString("en-US")}</td><td className={((remaining)<0?"negative-value":"")}>{remaining.toLocaleString("en-US")}</td><td><select value={entry.unitCode} onChange={e=>updateEntry(line.id,"unitCode",e.target.value)}><option value={p?.base_unit||""}>{p?.base_unit}</option>{p?.units.filter(unit=>purchaseUnitConversionEnabled&&unit.is_purchase_unit).map(unit=><option key={unit.id} value={unit.unit_code}>{unit.unit_code} × {unit.conversion_to_base}</option>)}</select></td><td><input aria-label={t.receivedNow} type="number" min="0" max={remaining/conversion} step="0.0001" value={entry.received} onChange={e=>updateEntry(line.id,"received",e.target.value)} /></td><td><input aria-label={t.accepted} type="number" min="0" max={Number(entry.received)||0} step="0.0001" value={entry.accepted} onChange={e=>updateEntry(line.id,"accepted",e.target.value)} /></td><td><input aria-label={t.rejected} type="number" min="0" max={Number(entry.received)||0} step="0.0001" value={entry.rejected} onChange={e=>updateEntry(line.id,"rejected",e.target.value)} /></td></tr>;})}
   </tbody><tfoot><tr><th>{ar?"الإجمالي":"Total"}: {selectedLines.length}</th><th className={selectedLines.reduce((s,line)=>s+Number(line.quantity||0),0)<0?"negative-value":""}>{selectedLines.reduce((s,line)=>s+Number(line.quantity||0),0).toLocaleString("en-US")}</th><th className={selectedLines.reduce((s,line)=>s+Number(receivedMap[line.id]||0),0)<0?"negative-value":""}>{selectedLines.reduce((s,line)=>s+Number(receivedMap[line.id]||0),0).toLocaleString("en-US")}</th><th className={selectedLines.reduce((s,line)=>s+(Number(line.quantity||0)-Number(receivedMap[line.id]||0)),0)<0?"negative-value":""}>{selectedLines.reduce((s,line)=>s+(Number(line.quantity||0)-Number(receivedMap[line.id]||0)),0).toLocaleString("en-US")}</th><th/><th className={selectedLines.reduce((s,line)=>s+Number(entries[line.id]?.received||0),0)<0?"negative-value":""}>{selectedLines.reduce((s,line)=>s+Number(entries[line.id]?.received||0),0).toLocaleString("en-US")}</th><th className={selectedLines.reduce((s,line)=>s+Number(entries[line.id]?.accepted||0),0)<0?"negative-value":""}>{selectedLines.reduce((s,line)=>s+Number(entries[line.id]?.accepted||0),0).toLocaleString("en-US")}</th><th className={selectedLines.reduce((s,line)=>s+Number(entries[line.id]?.rejected||0),0)<0?"negative-value":""}>{selectedLines.reduce((s,line)=>s+Number(entries[line.id]?.rejected||0),0).toLocaleString("en-US")}</th></tr></tfoot></table>{!selectedLines.length&&<div className="empty-state">{t.empty}</div>}</div>
   <div className="catalog-form-actions"><button type="button" className="catalog-button" onClick={()=>setShow(false)}>{t.closeWithoutSaving}</button><button type="submit" className="catalog-button primary" disabled={saving||!selectedLines.length||!canWrite}><Plus size={15}/>{saving?"…":t.create}</button></div>
   </form></div></div>}
 {searchCameraOpen&&<BarcodeCameraScanner language={language} onDetected={code=>{setSearchCameraOpen(false);setQuery(code);}} onClose={()=>setSearchCameraOpen(false)}/>}
  </section>;
}
