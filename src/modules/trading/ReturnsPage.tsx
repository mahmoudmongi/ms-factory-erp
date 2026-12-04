import { useEffect, useMemo, useState, type FormEvent } from "react";
import { CheckCircle2, Plus, RefreshCw, X } from "lucide-react";
import type { Language } from "../../i18n";
import { getDatabaseError, getErpScope, localDateString } from "../../lib/erp";
import { supabase } from "../../lib/supabase";

type Kind = "sales" | "purchases";
type Document = { id:string; document_number:string; document_date:string; party_id:string|null; status:string };
type Party = { id:string; party_code:string; name_ar:string; name_en:string|null };
type Warehouse = { id:string; code:string; name_ar:string; name_en:string|null };
type ReturnableLine = {
 allocation_id:string; invoice_document_id:string; invoice_number:string; invoice_date:string;
 party_id:string|null; party_code:string|null; party_name_ar:string|null; party_name_en:string|null;
 product_id:string; variant_id:string|null; sku:string; product_name_ar:string; product_name_en:string|null;
 size_code:string|null; color_code:string|null; delivery_line_id?:string; original_warehouse_id?:string;
 receipt_line_id?:string; warehouse_id?:string; unit_code?:string; conversion_to_base?:number;
 allocated_quantity:number; returned_quantity:number; available_quantity:number; unit_price:number; unit_cost:number|null;
};
type ReturnHeader = {
 id:string; return_number:string; sales_invoice_document_id?:string; purchase_invoice_document_id?:string;
 party_id:string; warehouse_id:string; return_date:string; currency_code:string; exchange_rate:number; total_amount:number;
 status:"draft"|"posted"|"cancelled"; journal_id:string|null;
};
type DraftLine = { quantity:string; accepted:string };

const copy = {
 ar:{
  titleSales:"مردودات المبيعات",titlePurchases:"مردودات المشتريات",
  subtitleSales:"إرجاع أصناف العملاء إلى المخزون وإصدار إشعار دائن مرتبط بالفاتورة الأصلية",
  subtitlePurchases:"إرجاع الأصناف المقبولة للمورد مع خصم المخزون ورصيد المورد",
  create:"إنشاء مردود",number:"رقم المردود",invoice:"الفاتورة الأصلية",party:"العميل / المورد",date:"التاريخ",
  warehouse:"المخزن",product:"الصنف",variant:"المقاس / اللون",available:"المتاح للرد",quantity:"الكمية المرتجعة",
  accepted:"صالح للمخزون",rejected:"تالف / مرفوض",unitPrice:"سعر الوحدة",unitCost:"تكلفة الوحدة",
  reason:"سبب الإرجاع",notes:"ملاحظات",save:"حفظ مسودة",cancel:"إلغاء",post:"ترحيل المردود",
  cancelDraft:"إلغاء المسودة",status:"الحالة",draft:"مسودة",posted:"مُرحّل",cancelled:"ملغي",
  total:"الإجمالي",count:"عدد المردودات",empty:"لا توجد مردودات مسجلة.",loading:"جارٍ تحميل المردودات...",
  noInvoices:"لا توجد فواتير مرحّلة بها كميات متاحة للرد.",noLines:"لا توجد كميات متاحة في هذا المخزن.",
  required:"اختر الفاتورة والمخزن وأدخل كمية صحيحة لا تتجاوز المتاح. في مردود المبيعات يجب ألا تتجاوز الكمية الصالحة إجمالي المرتجع.",
  saved:"تم حفظ مسودة المردود. لم يتم ترحيل المخزون أو الحسابات بعد.",
  postedNotice:"تم ترحيل المردود وحركات المخزون والقيد المحاسبي بنجاح.",
  cancelledNotice:"تم إلغاء المسودة وإتاحة الكمية للرد مرة أخرى.",
  selectInvoice:"اختر الفاتورة",selectWarehouse:"اختر المخزن",actions:"الإجراءات",
  salesCredit:"إشعار دائن للعميل",purchaseCredit:"إشعار دائن من المورد",
  noteSales:"الكمية الصالحة فقط تعود للمخزون؛ الكمية المرفوضة لا تُضاف للمخزون ولا يُعكس تكلفتها من تكلفة المبيعات.",
  notePurchase:"لا يمكن رد كمية للمورد تتجاوز الرصيد المتاح فعلياً في المخزن. المردود ينشئ إشعاراً دائناً للمورد ولا ينفذ رد نقدي.",
  config:"إعداد الاتصال بقاعدة البيانات غير مكتمل.",noWarehouse:"لا يوجد مخزن نشط في الفرع."
 },
 en:{
  titleSales:"Sales Returns",titlePurchases:"Purchase Returns",
  subtitleSales:"Receive customer returns into inventory and issue a credit note against the original invoice",
  subtitlePurchases:"Return accepted goods to suppliers, reduce inventory and supplier payable",
  create:"Create Return",number:"Return No.",invoice:"Original Invoice",party:"Customer / Supplier",date:"Date",
  warehouse:"Warehouse",product:"Product",variant:"Size / Color",available:"Available to Return",quantity:"Returned Qty",
  accepted:"Restockable",rejected:"Damaged / Rejected",unitPrice:"Unit Price",unitCost:"Unit Cost",
  reason:"Reason",notes:"Notes",save:"Save Draft",cancel:"Cancel",post:"Post Return",
  cancelDraft:"Cancel Draft",status:"Status",draft:"Draft",posted:"Posted",cancelled:"Cancelled",
  total:"Total",count:"Returns",empty:"No returns recorded.",loading:"Loading returns...",
  noInvoices:"No posted invoices have quantities available to return.",noLines:"No quantities available in this warehouse.",
  required:"Select an invoice and warehouse and enter valid quantities within the available amount. For sales returns, restockable quantity cannot exceed returned quantity.",
  saved:"Return draft saved. Inventory and accounting have not been posted yet.",
  postedNotice:"Return, inventory movements and journal were posted successfully.",
  cancelledNotice:"Draft cancelled and its reserved return quantity released.",
  selectInvoice:"Select invoice",selectWarehouse:"Select warehouse",actions:"Actions",
  salesCredit:"Customer Credit Note",purchaseCredit:"Supplier Credit Note",
  noteSales:"Only accepted goods return to inventory. Rejected goods are not restocked and their original cost is not reversed.",
  notePurchase:"Supplier returns cannot exceed actual on-hand stock. Posting creates a supplier credit note; it does not issue a cash refund.",
  config:"Database connection is not configured.",noWarehouse:"No active warehouse in this branch."
 }
};

export default function ReturnsPage({language,kind,canWrite=true}:{language:Language;kind:Kind;canWrite?:boolean}){
 const ar=language==="ar",isSales=kind==="sales",t=copy[language];
 const [headers,setHeaders]=useState<ReturnHeader[]>([]),[invoices,setInvoices]=useState<Document[]>([]);
 const [allocations,setAllocations]=useState<ReturnableLine[]>([]),[parties,setParties]=useState<Party[]>([]),[warehouses,setWarehouses]=useState<Warehouse[]>([]);
 const [baseCurrency,setBaseCurrency]=useState("EGP"),[loading,setLoading]=useState(true),[saving,setSaving]=useState(false);
 const [error,setError]=useState(""),[notice,setNotice]=useState(""),[show,setShow]=useState(false);
 const [invoiceId,setInvoiceId]=useState(""),[warehouseId,setWarehouseId]=useState(""),[returnDate,setReturnDate]=useState(localDateString());
 const [reason,setReason]=useState(""),[notes,setNotes]=useState(""),[lineDrafts,setLineDrafts]=useState<Record<string,DraftLine>>({});
 const db=supabase as any;

 async function load(){
  if(!supabase){setError(t.config);setLoading(false);return;}
  setLoading(true);setError("");
  try{
   const scope=await getErpScope();
   const [docResult,headerResult,partyResult,warehouseResult,orgResult]=await Promise.all([
    db.from("documents").select("id,document_number,document_date,party_id,status")
      .eq("branch_id",scope.branchId).eq("document_type",isSales?"sales_invoice":"purchase_invoice").eq("status","posted")
      .order("document_date",{ascending:false}).limit(300),
    db.from(isSales?"sales_returns":"purchase_returns").select("*").eq("branch_id",scope.branchId)
      .order("return_date",{ascending:false}).limit(300),
    db.from("parties").select("id,party_code,name_ar,name_en").eq("is_active",true).order("party_code"),
    db.from("warehouses").select("id,code,name_ar,name_en").eq("branch_id",scope.branchId).eq("is_active",true).order("code"),
    db.from("organizations").select("base_currency").eq("id",scope.organizationId).single()
   ]);
   if(docResult.error)throw docResult.error;if(headerResult.error)throw headerResult.error;
   if(partyResult.error)throw partyResult.error;if(warehouseResult.error)throw warehouseResult.error;if(orgResult.error)throw orgResult.error;
   const docs=(docResult.data||[]) as Document[],ids=docs.map(x=>x.id);
   const allocationResult=ids.length?await db.from(isSales?"sales_returnable_allocations":"purchase_returnable_allocations")
      .select("*").in("invoice_document_id",ids):{data:[],error:null};
   if(allocationResult.error)throw allocationResult.error;
   setInvoices(docs);setHeaders((headerResult.data||[]) as ReturnHeader[]);
   setAllocations((allocationResult.data||[]) as ReturnableLine[]);
   setParties((partyResult.data||[]) as Party[]);setWarehouses((warehouseResult.data||[]) as Warehouse[]);
   setBaseCurrency(orgResult.data.base_currency||"EGP");
  }catch(e){setError(getDatabaseError(e,language));}
  finally{setLoading(false);}
 }
 useEffect(()=>{void load();},[language,kind]);

 const invoiceMap=useMemo(()=>new Map(invoices.map(x=>[x.id,x])),[invoices]);
 const partyMap=useMemo(()=>new Map(parties.map(x=>[x.id,x])),[parties]);
 const warehouseMap=useMemo(()=>new Map(warehouses.map(x=>[x.id,x])),[warehouses]);
 const invoiceOptions=invoices.filter(inv=>allocations.some(x=>x.invoice_document_id===inv.id&&Number(x.available_quantity)>0));
 const warehouseOptions=useMemo(()=>{
  if(isSales)return warehouses;
  const ids=new Set(allocations.filter(x=>x.invoice_document_id===invoiceId&&Number(x.available_quantity)>0&&x.warehouse_id).map(x=>x.warehouse_id as string));
  return warehouses.filter(w=>ids.has(w.id));
 },[isSales,warehouses,allocations,invoiceId]);
 const linesForInvoice=allocations.filter(x=>x.invoice_document_id===invoiceId&&Number(x.available_quantity)>0&&(isSales||x.warehouse_id===warehouseId));
 const partyName=(id:string)=>{const p=partyMap.get(id);return p?(ar?p.name_ar:(p.name_en||p.name_ar)): "—";};
 const warehouseName=(id:string)=>{const w=warehouseMap.get(id);return w?(w.code+" · "+(ar?w.name_ar:(w.name_en||w.name_ar))):"—";};
 const productName=(line:ReturnableLine)=>ar?line.product_name_ar:(line.product_name_en||line.product_name_ar);
 const variantName=(line:ReturnableLine)=>[line.size_code,line.color_code].filter(Boolean).join(" · ");
 const total=useMemo(()=>headers.reduce((n,h)=>n+Number(h.total_amount||0)*Number(h.exchange_rate||1),0),[headers]);

 function openCreate(){
  const firstInvoice=invoiceOptions[0]?.id||"";
  setInvoiceId(firstInvoice);
  const firstWarehouse=isSales?warehouses[0]?.id:(allocations.find(x=>x.invoice_document_id===firstInvoice&&Number(x.available_quantity)>0)?.warehouse_id||"");
  setWarehouseId(firstWarehouse||"");
  setReturnDate(localDateString());setReason("");setNotes("");setLineDrafts({});
  setError("");setNotice("");setShow(true);
 }
 function updateLine(id:string,patch:Partial<DraftLine>){
  setLineDrafts(prev=>({ ...prev,[id]:{quantity:prev[id]?.quantity||"",accepted:prev[id]?.accepted??"",...patch} }));
 }
 async function submit(e:FormEvent<HTMLFormElement>){
  e.preventDefault();if(!canWrite||!invoiceId||!warehouseId){setError(t.required);return;}
  const chosen=linesForInvoice.map(line=>({line,draft:lineDrafts[line.allocation_id]})).filter(x=>x.draft&&Number(x.draft.quantity)>0);
  if(!chosen.length||chosen.some(({line,draft})=>{
    const qty=Number(draft.quantity),accepted=Number(draft.accepted||0);
    return !Number.isFinite(qty)||qty<=0||qty>Number(line.available_quantity)||(!isSales?false:!Number.isFinite(accepted)||accepted<0||accepted>qty);
  })){setError(t.required);return;}
  const lines=chosen.map(({line,draft})=>{
    const quantity=Number(draft.quantity),accepted=isSales?Number(draft.accepted||0):0;
    return isSales
      ?{allocation_id:line.allocation_id,returned_quantity:quantity,accepted_quantity:accepted,rejected_quantity:Number((quantity-accepted).toFixed(4))}
      :{allocation_id:line.allocation_id,returned_quantity:quantity};
  });
  setSaving(true);setError("");setNotice("");
  try{
   const number=(isSales?"SR":"PR")+"-"+returnDate.replaceAll("-","")+"-"+crypto.randomUUID().slice(0,6).toUpperCase();
   const {error}=await db.rpc(isSales?"create_sales_return_draft":"create_purchase_return_draft",{
    p_invoice_document_id:invoiceId,p_return_number:number,p_return_date:returnDate,p_warehouse_id:warehouseId,
    p_lines:lines,p_reason:reason||null,p_notes:notes||null
   });
   if(error)throw error;
   setShow(false);setNotice(t.saved);await load();
  }catch(e){setError(getDatabaseError(e,language));}
  finally{setSaving(false);}
 }
 async function runAction(id:string,action:"post"|"cancel"){
  if(!canWrite)return;setSaving(true);setError("");setNotice("");
  try{
   const fn=action==="post"?(isSales?"post_sales_return":"post_purchase_return"):(isSales?"cancel_sales_return_draft":"cancel_purchase_return_draft");
   const {error}=await db.rpc(fn,{p_return_id:id});if(error)throw error;
   setNotice(action==="post"?t.postedNotice:t.cancelledNotice);await load();
  }catch(e){setError(getDatabaseError(e,language));}
  finally{setSaving(false);}
 }
 return <section>
  <div className="module-toolbar"><div><h2>{isSales?t.titleSales:t.titlePurchases}</h2><p>{isSales?t.subtitleSales:t.subtitlePurchases}</p></div>
   <div className="catalog-actions"><button className="catalog-button" onClick={()=>void load()}><RefreshCw size={15}/></button>{canWrite&&<button className="catalog-button primary" onClick={openCreate}><Plus size={16}/>{t.create}</button>}</div>
  </div>
  <div className="catalog-summary"><article><span>{t.count}</span><strong>{headers.length}</strong></article><article><span>{t.total}</span><strong>{total.toLocaleString("en-US")} {baseCurrency}</strong></article><article><span>{t.status}</span><strong>{headers.filter(x=>x.status==="draft").length} {t.draft}</strong></article></div>
  {notice&&<div className="auth-message success">{notice}</div>}{error&&<div className="auth-message error" role="alert">{error}</div>}
  <div className="panel catalog-table-panel"><div className="table-wrap"><table><thead><tr><th>{t.number}</th><th>{t.date}</th><th>{t.invoice}</th><th>{t.party}</th><th>{t.warehouse}</th><th>{t.total}</th><th>{t.status}</th><th>{t.actions}</th></tr></thead>
   <tbody>{headers.map(h=>{const invoiceId=isSales?h.sales_invoice_document_id:h.purchase_invoice_document_id;const invoice=invoiceId?invoiceMap.get(invoiceId):undefined;return <tr key={h.id}>
    <td className="document-number">{h.return_number}</td><td>{h.return_date}</td><td>{invoice?.document_number||"—"}</td><td>{partyName(h.party_id)}</td><td>{warehouseName(h.warehouse_id)}</td>
    <td>{Number(h.total_amount).toLocaleString("en-US")} {h.currency_code}</td>
    <td><span className={"status "+(h.status==="posted"?"status-approved":h.status==="cancelled"?"status-closed":"status-open")}>{h.status==="posted"?t.posted:h.status==="cancelled"?t.cancelled:t.draft}</span></td>
    <td>{h.status==="draft"&&canWrite?<div style={{display:"flex",gap:6,flexWrap:"wrap"}}><button className="catalog-button primary" disabled={saving} onClick={()=>void runAction(h.id,"post")}><CheckCircle2 size={14}/>{t.post}</button><button className="catalog-button" disabled={saving} onClick={()=>void runAction(h.id,"cancel")}>{t.cancelDraft}</button></div>:"—"}</td>
   </tr>;})}</tbody></table>{loading&&<div className="empty-state">{t.loading}</div>}{!loading&&headers.length===0&&<div className="empty-state">{t.empty}</div>}</div></div>
  <div className="notice"><span className="notice-dot"/>{isSales?t.noteSales:t.notePurchase}</div>
  {show&&<div className="modal-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget)setShow(false);}}>
   <div className="catalog-modal" role="dialog" aria-modal="true"><div style={{display:"flex",justifyContent:"space-between",alignItems:"center"}}><h2>{t.create}</h2><button className="catalog-button" onClick={()=>setShow(false)}><X size={17}/></button></div>
    <form onSubmit={submit}><div className="catalog-form">
     <label className="full">{t.invoice}<select value={invoiceId} onChange={e=>{setInvoiceId(e.target.value);setLineDrafts({});const first=allocations.find(x=>x.invoice_document_id===e.target.value&&Number(x.available_quantity)>0);if(!isSales)setWarehouseId(first?.warehouse_id||"");}} required><option value="">{t.selectInvoice}</option>{invoiceOptions.map(inv=><option key={inv.id} value={inv.id}>{inv.document_number} · {inv.document_date} · {partyName(inv.party_id||"")}</option>)}</select></label>
     <label className="full">{t.warehouse}<select value={warehouseId} onChange={e=>{setWarehouseId(e.target.value);setLineDrafts({});}} required><option value="">{t.selectWarehouse}</option>{warehouseOptions.map(w=><option key={w.id} value={w.id}>{warehouseName(w.id)}</option>)}</select></label>
     <label>{t.date}<input type="date" value={returnDate} onChange={e=>setReturnDate(e.target.value)} required/></label>
     <label>{t.reason}<input value={reason} onChange={e=>setReason(e.target.value)} placeholder={t.reason}/></label>
     {linesForInvoice.length===0&&<div className="notice full"><span className="notice-dot"/>{t.noLines}</div>}
     {linesForInvoice.map(line=>{const draft=lineDrafts[line.allocation_id]||{quantity:"",accepted:""};const qty=Number(draft.quantity)||0,accepted=Number(draft.accepted)||0;return <div className="catalog-form full" key={line.allocation_id}>
      <div className="full"><strong>{productName(line)}{variantName(line)?" · "+variantName(line):""}</strong><small style={{display:"block",color:"#8792a5"}}>{line.sku} · {t.available}: {Number(line.available_quantity).toLocaleString("en-US")} {line.unit_code||""} · {t.unitPrice}: {Number(line.unit_price).toLocaleString("en-US")}</small></div>
      <label>{t.quantity}<input type="number" min="0" max={line.available_quantity} step="0.0001" value={draft.quantity} onChange={e=>updateLine(line.allocation_id,{quantity:e.target.value,accepted:isSales?(draft.accepted===""?e.target.value:draft.accepted):""})}/></label>
      {isSales&&<><label>{t.accepted}<input type="number" min="0" max={draft.quantity||line.available_quantity} step="0.0001" value={draft.accepted} onChange={e=>updateLine(line.allocation_id,{accepted:e.target.value})}/></label><label>{t.rejected}<input value={Math.max(0,qty-accepted).toLocaleString("en-US")} readOnly/></label></>}
      {!isSales&&<label>{t.unitCost}<input value={Number(line.unit_cost||0).toLocaleString("en-US")} readOnly/></label>}
     </div>;})}
     <label className="full">{t.notes}<textarea value={notes} onChange={e=>setNotes(e.target.value)} rows={2}/></label>
    </div>
    {error&&<div className="auth-message error">{error}</div>}
    {!invoiceOptions.length&&<div className="auth-message error">{t.noInvoices}</div>}
    <div className="catalog-form-actions"><button type="button" className="catalog-button" onClick={()=>setShow(false)}>{t.cancel}</button><button type="submit" className="catalog-button primary" disabled={saving||!canWrite||!invoiceOptions.length||!warehouseId||!linesForInvoice.length}><Plus size={15}/>{saving?"…":t.save}</button></div>
    </form></div></div>}
 </section>;
}
