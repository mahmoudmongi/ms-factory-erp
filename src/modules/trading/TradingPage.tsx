import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Plus, Search, X, FileText, RefreshCw, CheckCircle2 } from "lucide-react";
import PurchaseReceivingPage from "./PurchaseReceivingPage";
import SalesDeliveryPage from "./SalesDeliveryPage";
import SalesInvoicePage from "./SalesInvoicePage";
import PurchaseInvoicePage from "./PurchaseInvoicePage";
import type { Language } from "../../i18n";
import type { Json, Tables } from "../../lib/database.types";
import { supabase } from "../../lib/supabase";
import { getErpScope, getDatabaseError } from "../../lib/erp";

type Kind="sales"|"purchases";
type Party=Pick<Tables<"parties">,"id"|"party_code"|"name_ar"|"name_en"|"party_kind">;
type Product=Pick<Tables<"products">,"id"|"sku"|"name_ar"|"name_en"|"base_unit"|"is_active">;
type Document=Pick<Tables<"documents">,"id"|"document_number"|"document_date"|"document_type"|"party_id"|"status">;
type Line=Pick<Tables<"document_lines">,"document_id"|"product_id"|"quantity"|"unit_price"|"discount_amount"|"line_total">;
type DocumentView=Document&{party:Party|null;lines:(Line&{product:Product|null})[]};
type DraftLine={product:string;quantity:string;price:string;discount:string};
const text={
 ar:{sales:{title:"المبيعات",subtitle:"عروض الأسعار وأوامر البيع وفواتير العملاء — المسودات تحفظ في قاعدة البيانات",add:"إنشاء أمر بيع",number:"رقم المستند",date:"التاريخ",party:"العميل",item:"الصنف",qty:"الكمية",price:"سعر الوحدة",discount:"الخصم",total:"الإجمالي",status:"الحالة",draft:"مسودة",all:"كل المستندات",search:"ابحث برقم المستند أو العميل...",create:"حفظ كمسودة",cancel:"إلغاء",chooseParty:"اختر العميل",chooseItem:"اختر الصنف",required:"أدخل العميل والصنف وكمية وسعر صحيحين.",saved:"تم حفظ أمر البيع ومسطرته في قاعدة البيانات.",sum:"إجمالي قيمة المسودات والمستندات",count:"عدد المستندات",empty:"لا توجد مستندات مسجلة.",loading:"جارٍ تحميل المستندات...",config:"إعداد الاتصال بقاعدة البيانات غير مكتمل.",noOptions:"أضف عميلاً وصنفاً أولاً.",draftOnly:"الحفظ ينشئ مسودة فقط. لا يتم حجز أو صرف المخزون ولا ترحيل الحسابات قبل استكمال الاعتماد والترحيل.",approved:"معتمد",partiallyReceived:"استلام جزئي",received:"مستلم بالكامل",approve:"اعتماد أمر الشراء",approving:"جارٍ الاعتماد...",approvedNotice:"تم اعتماد أمر الشراء. يمكنك الآن إنشاء إذن استلام.",actions:"الإجراء",ordersTab:"أوامر الشراء",receiptsTab:"استلام وفحص",deliveriesTab:"أذون التسليم",invoicesTab:"فواتير العملاء",purchaseInvoicesTab:"فواتير الموردين",approveSales:"اعتماد أمر البيع",addLine:"إضافة صنف",removeLine:"حذف",salesApproved:"تم اعتماد أمر البيع ويمكن الآن إنشاء إذن تسليم."},purchases:{title:"المشتريات",subtitle:"طلبات الشراء وأوامر الشراء وفواتير الموردين — المسودات تحفظ في قاعدة البيانات",add:"إنشاء أمر شراء",number:"رقم المستند",date:"التاريخ",party:"المورد",item:"الصنف",qty:"الكمية",price:"سعر الوحدة",discount:"الخصم",total:"الإجمالي",status:"الحالة",draft:"مسودة",all:"كل المستندات",search:"ابحث برقم المستند أو المورد...",create:"حفظ كمسودة",cancel:"إلغاء",chooseParty:"اختر المورد",chooseItem:"اختر الصنف",required:"أدخل المورد والصنف وكمية وسعر صحيحين.",saved:"تم حفظ أمر الشراء ومسطرته في قاعدة البيانات.",sum:"إجمالي قيمة المسودات والمستندات",count:"عدد المستندات",empty:"لا توجد مستندات مسجلة.",loading:"جارٍ تحميل المستندات...",config:"إعداد الاتصال بقاعدة البيانات غير مكتمل.",noOptions:"أضف مورداً وصنفاً أولاً.",draftOnly:"الحفظ ينشئ مسودة فقط. لا يتم استلام المخزون ولا ترحيل الحسابات قبل استكمال الاعتماد والترحيل.",approved:"معتمد",partiallyReceived:"استلام جزئي",received:"مستلم بالكامل",approve:"اعتماد أمر الشراء",approving:"جارٍ الاعتماد...",approvedNotice:"تم اعتماد أمر الشراء. يمكنك الآن إنشاء إذن استلام.",actions:"الإجراء",ordersTab:"أوامر الشراء",receiptsTab:"استلام وفحص",deliveriesTab:"أذون التسليم",invoicesTab:"فواتير العملاء",purchaseInvoicesTab:"فواتير الموردين",approveSales:"اعتماد أمر البيع",addLine:"إضافة صنف",removeLine:"حذف",salesApproved:"تم اعتماد أمر البيع ويمكن الآن إنشاء إذن تسليم."}},
 en:{sales:{title:"Sales",subtitle:"Quotations, sales orders and customer invoices — drafts are saved in the database",add:"Create Sales Order",number:"Document No.",date:"Date",party:"Customer",item:"Item",qty:"Quantity",price:"Unit Price",discount:"Discount",total:"Total",status:"Status",draft:"Draft",all:"All Documents",search:"Search document or customer...",create:"Save Draft",cancel:"Cancel",chooseParty:"Select customer",chooseItem:"Select item",required:"Enter a customer, item, valid quantity and price.",saved:"Sales order and its line were saved to the database.",sum:"Total Document Value",count:"Documents",empty:"No documents recorded.",loading:"Loading documents...",config:"Database connection is not configured.",noOptions:"Add a customer and item first.",draftOnly:"Saving creates a draft only. No stock is reserved or issued and no accounting entries are posted until approval and posting workflows are completed.",approved:"Approved",partiallyReceived:"Partially Received",received:"Fully Received",approve:"Approve Purchase Order",approving:"Approving...",approvedNotice:"Purchase order approved. You can now create a goods receipt.",actions:"Action",ordersTab:"Purchase Orders",receiptsTab:"Goods Receiving",deliveriesTab:"Customer Deliveries",invoicesTab:"Customer Invoices",purchaseInvoicesTab:"Supplier Invoices",approveSales:"Approve Sales Order",addLine:"Add Item",removeLine:"Remove",salesApproved:"Sales order approved. You can now create a delivery note."},purchases:{title:"Purchases",subtitle:"Purchase requests, purchase orders and supplier invoices — drafts are saved in the database",add:"Create Purchase Order",number:"Document No.",date:"Date",party:"Supplier",item:"Item",qty:"Quantity",price:"Unit Price",discount:"Discount",total:"Total",status:"Status",draft:"Draft",all:"All Documents",search:"Search document or supplier...",create:"Save Draft",cancel:"Cancel",chooseParty:"Select supplier",chooseItem:"Select item",required:"Enter a supplier, item, valid quantity and price.",saved:"Purchase order and its line were saved to the database.",sum:"Total Document Value",count:"Documents",empty:"No documents recorded.",loading:"Loading documents...",config:"Database connection is not configured.",noOptions:"Add a supplier and item first.",draftOnly:"Saving creates a draft only. No stock is received and no accounting entries are posted until approval and posting workflows are completed.",approved:"Approved",partiallyReceived:"Partially Received",received:"Fully Received",approve:"Approve Purchase Order",approving:"Approving...",approvedNotice:"Purchase order approved. You can now create a goods receipt.",actions:"Action",ordersTab:"Purchase Orders",receiptsTab:"Goods Receiving",deliveriesTab:"Customer Deliveries",invoicesTab:"Customer Invoices",purchaseInvoicesTab:"Supplier Invoices",approveSales:"Approve Sales Order",addLine:"Add Item",removeLine:"Remove",salesApproved:"Sales order approved. You can now create a delivery note."}}
};
export default function TradingPage({language,kind,canWrite=true}:{language:Language;kind:Kind;canWrite?:boolean}){
 const ar=language==="ar",t=text[language][kind],isSales=kind==="sales";
 const [rows,setRows]=useState<DocumentView[]>([]),[parties,setParties]=useState<Party[]>([]),[products,setProducts]=useState<Product[]>([]),[baseCurrency,setBaseCurrency]=useState("EGP");
 const [query,setQuery]=useState(""),[show,setShow]=useState(false),[loading,setLoading]=useState(true),[saving,setSaving]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState("");
 const [draftParty,setDraftParty]=useState(""),[draftLines,setDraftLines]=useState<DraftLine[]>([{product:"",quantity:"1",price:"0",discount:"0"}]);
 const [purchaseView,setPurchaseView]=useState<"orders"|"receipts"|"invoices">("orders"),[salesView,setSalesView]=useState<"orders"|"deliveries"|"invoices">("orders"),[approvingId,setApprovingId]=useState(""),[approvingSalesId,setApprovingSalesId]=useState("");
 async function load(){
  if(!supabase){setError(t.config);setLoading(false);return;}
  setLoading(true);setError("");
  try{
   const scope=await getErpScope();
   const [partyResult,productResult,documentResult,orgResult]=await Promise.all([
    supabase.from("parties").select("id,party_code,name_ar,name_en,party_kind").eq("is_active",true).order("party_code"),
    supabase.from("products").select("id,sku,name_ar,name_en,base_unit,is_active").eq("is_active",true).order("sku"),
    supabase.from("documents").select("id,document_number,document_date,document_type,party_id,status").eq("branch_id",scope.branchId).eq("document_type",isSales?"sales_order":"purchase_order").order("document_date",{ascending:false}).limit(200),
    supabase.from("organizations").select("base_currency").eq("id",scope.organizationId).single()
   ]);
   if(partyResult.error)throw partyResult.error;if(productResult.error)throw productResult.error;if(documentResult.error)throw documentResult.error;if(orgResult.error)throw orgResult.error;
   setBaseCurrency(orgResult.data.base_currency||"EGP");
   const docs=documentResult.data||[],ids=docs.map(x=>x.id);
   let lines:Line[]=[];
   if(ids.length){const {data,error}=await supabase.from("document_lines").select("document_id,product_id,quantity,unit_price,discount_amount,line_total").in("document_id",ids);if(error)throw error;lines=(data||[]) as Line[];}
   const partyMap=new Map((partyResult.data||[]).map(x=>[x.id,x as Party]));
   const productMap=new Map((productResult.data||[]).map(x=>[x.id,x as Product]));
   setParties((partyResult.data||[]) as Party[]);setProducts((productResult.data||[]) as Product[]);
   setRows(docs.map(d=>({...d,party:partyMap.get(d.party_id||"")||null,lines:lines.filter(l=>l.document_id===d.id).map(l=>({...l,product:productMap.get(l.product_id)||null}))})) as DocumentView[]);
   setDraftParty(v=>v||(partyResult.data?.find(x=>isSales?x.party_kind==="customer"||x.party_kind==="both":x.party_kind==="supplier"||x.party_kind==="both")?.id||""));
   setDraftLines(v=>v.length?v.map(line=>({...line,product:line.product||(productResult.data?.[0]?.id||"")})):[{product:productResult.data?.[0]?.id||"",quantity:"1",price:"0",discount:"0"}]);
  }catch(e){setError(getDatabaseError(e,language));}finally{setLoading(false);}
 }
 useEffect(()=>{void load();},[language,kind]);
 const availableParties=parties.filter(p=>isSales?p.party_kind==="customer"||p.party_kind==="both":p.party_kind==="supplier"||p.party_kind==="both");
 const total=draftLines.reduce((sum,line)=>{const quantity=Number(line.quantity)||0,price=Number(line.price)||0,discount=Number(line.discount)||0;return sum+Math.max(0,quantity*price-discount);},0);
 function updateDraftLine(index:number,patch:Partial<DraftLine>){setDraftLines(lines=>lines.map((line,i)=>i===index?{...line,...patch}:line));}
 function addDraftLine(){setDraftLines(lines=>[...lines,{product:products[0]?.id||"",quantity:"1",price:"0",discount:"0"}]);}
 function removeDraftLine(index:number){setDraftLines(lines=>lines.length>1?lines.filter((_,i)=>i!==index):lines);}
 const filtered=useMemo(()=>rows.filter(r=>[r.document_number,r.party?.party_code||"",r.party?.name_ar||"",r.party?.name_en||""].some(v=>v.toLowerCase().includes(query.trim().toLowerCase()))),[rows,query]);
 const sum=rows.reduce((n,r)=>n+r.lines.reduce((m,l)=>m+Number(l.line_total),0),0);
 async function approveSalesOrder(id:string){
  if(!supabase||!canWrite)return;setApprovingSalesId(id);setError("");setNotice("");
  try{const {error}=await supabase.rpc("approve_sales_order",{p_document_id:id});if(error)throw error;setNotice(t.salesApproved);await load();}
  catch(e){setError(getDatabaseError(e,language));}finally{setApprovingSalesId("");}
 }
 async function approvePurchaseOrder(id:string){
  if(!supabase||!canWrite)return;setApprovingId(id);setError("");setNotice("");
  try{const {error}=await supabase.rpc("approve_purchase_order",{p_document_id:id});if(error)throw error;setNotice(t.approvedNotice);await load();}
  catch(e){setError(getDatabaseError(e,language));}finally{setApprovingId("");}
 }
 async function submit(e:FormEvent<HTMLFormElement>){
  e.preventDefault();if(!supabase||!canWrite)return;
  if(!draftParty||!draftLines.length||draftLines.some(line=>{const quantity=Number(line.quantity),price=Number(line.price),discount=Number(line.discount);return !line.product||!Number.isFinite(quantity)||quantity<=0||!Number.isFinite(price)||price<0||!Number.isFinite(discount)||discount<0||discount>quantity*price;})){setError(t.required);return;}
  const orderLines=draftLines.map(line=>({product_id:line.product,quantity:Number(line.quantity),unit_price:Number(line.price),discount_amount:Number(line.discount)}));
  if(orderLines.some(line=>!products.some(product=>product.id===line.product_id))){setError(t.noOptions);return;}
  setSaving(true);setError("");setNotice("");
  try{
   const scope=await getErpScope();
   const prefix=isSales?"SO":"PO",number=prefix+"-"+new Date().toISOString().slice(0,10).replaceAll("-","")+"-"+crypto.randomUUID().slice(0,6).toUpperCase();
   const {error}=await supabase.rpc("create_draft_trade_document",{
    p_organization_id:scope.organizationId,
    p_branch_id:scope.branchId,
    p_document_type:isSales?"sales_order":"purchase_order",
    p_document_number:number,
    p_document_date:new Date().toISOString().slice(0,10),
    p_party_id:draftParty,
    p_currency_code:baseCurrency,
    p_exchange_rate:1,
    p_notes:"",
    p_lines:orderLines as Json
   });if(error)throw error;
   setShow(false);setNotice(t.saved);setDraftLines([{product:products[0]?.id||"",quantity:"1",price:"0",discount:"0"}]);await load();
  }catch(e){setError(getDatabaseError(e,language));}finally{setSaving(false);}
 }
 if(kind==="sales"&&salesView!=="orders")return <section><div className="inventory-tabs"><button onClick={()=>setSalesView("orders")}>{ar?"أوامر البيع":"Sales Orders"}</button><button className={salesView==="deliveries"?"selected":""} onClick={()=>setSalesView("deliveries")}>{t.deliveriesTab}</button><button className={salesView==="invoices"?"selected":""} onClick={()=>setSalesView("invoices")}>{t.invoicesTab}</button></div>{salesView==="deliveries"?<SalesDeliveryPage language={language} canWrite={canWrite}/>:<SalesInvoicePage language={language} canWrite={canWrite}/>}</section>;
 if(kind==="purchases"&&purchaseView!=="orders")return <section><div className="inventory-tabs"><button onClick={()=>setPurchaseView("orders")}>{t.ordersTab}</button><button className={purchaseView==="receipts"?"selected":""} onClick={()=>setPurchaseView("receipts")}>{t.receiptsTab}</button><button className={purchaseView==="invoices"?"selected":""} onClick={()=>setPurchaseView("invoices")}>{t.purchaseInvoicesTab}</button></div>{purchaseView==="receipts"?<PurchaseReceivingPage language={language} canWrite={canWrite}/>:<PurchaseInvoicePage language={language} canWrite={canWrite}/>}</section>;
 const partyName=(p:Party|null)=>p?(ar?p.name_ar:(p.name_en||p.name_ar)):"—";
 const productName=(p:Product|null)=>p?(ar?p.name_ar:(p.name_en||p.name_ar)):"—";
 return <section>
  <div className="module-toolbar"><div><h2>{t.title}</h2><p>{t.subtitle}</p></div><div className="catalog-actions">{kind==="sales"&&<><button className={"catalog-button "+(salesView==="orders"?"primary":"")} onClick={()=>setSalesView("orders")}>{ar?"أوامر البيع":"Sales Orders"}</button><button className={"catalog-button "+(salesView==="deliveries"?"primary":"")} onClick={()=>setSalesView("deliveries")}>{t.deliveriesTab}</button><button className={"catalog-button "+(salesView==="invoices"?"primary":"")} onClick={()=>setSalesView("invoices")}>{t.invoicesTab}</button></>}{kind==="purchases"&&<><button className={"catalog-button "+(purchaseView==="orders"?"primary":"")} onClick={()=>setPurchaseView("orders")}>{t.ordersTab}</button><button className={"catalog-button "+(purchaseView==="receipts"?"primary":"")} onClick={()=>setPurchaseView("receipts")}>{t.receiptsTab}</button><button className={"catalog-button "+(purchaseView==="invoices"?"primary":"")} onClick={()=>setPurchaseView("invoices")}>{t.purchaseInvoicesTab}</button></>}<div style={{position:"relative",display:"flex",alignItems:"center"}}><Search size={16} style={{position:"absolute",insetInlineStart:11,color:"#8792a5"}}/><input className="catalog-search" style={{paddingInlineStart:34}} value={query} onChange={e=>setQuery(e.target.value)} placeholder={t.search}/></div><button className="catalog-button" onClick={()=>void load()}><RefreshCw size={15}/></button>{canWrite&&<button className="catalog-button primary" onClick={()=>{setDraftParty(availableParties[0]?.id||"");setDraftLines([{product:products[0]?.id||"",quantity:"1",price:"0",discount:"0"}]);setShow(true);setError("");setNotice("");}}><Plus size={16}/>{t.add}</button>}</div></div>
  <div className="catalog-summary"><article><span>{t.count}</span><strong>{rows.length}</strong></article><article><span>{t.sum}</span><strong>{sum.toLocaleString(ar?"ar-EG":"en-US")} {baseCurrency}</strong></article><article><span>{t.status}</span><strong>{rows.filter(r=>r.status==="draft").length} {t.draft}</strong></article></div>
  {notice&&<div className="auth-message success">{notice}</div>}{error&&<div className="auth-message error" role="alert">{error}</div>}
  <div className="panel catalog-table-panel"><div className="module-toolbar" style={{padding:"15px 18px 0",margin:"0"}}><div style={{display:"flex",alignItems:"center",gap:8,color:"#7e8ba2"}}><FileText size={18}/><strong style={{color:"#26334a",fontSize:14}}>{t.all}</strong></div></div><div className="table-wrap"><table><thead><tr><th>{t.number}</th><th>{t.date}</th><th>{t.party}</th><th>{t.item}</th><th>{t.qty}</th><th>{t.total}</th><th>{t.status}</th>{<th>{t.actions}</th>}</tr></thead><tbody>{filtered.map(r=><tr key={r.id}><td className="document-number">{r.document_number}</td><td>{r.document_date}</td><td>{partyName(r.party)}<small style={{display:"block",color:"#8792a5"}}>{r.party?.party_code||"—"}</small></td><td>{r.lines.map((item,index)=><div key={index}>{productName(item.product)}<small style={{display:"block",color:"#8792a5"}}>{item.product?.sku||"—"}</small></div>)}</td><td>{r.lines.reduce((n,item)=>n+Number(item.quantity),0).toLocaleString(ar?"ar-EG":"en-US")}</td><td>{Number(r.lines.reduce((n,l)=>n+Number(l.line_total),0)).toLocaleString(ar?"ar-EG":"en-US")} {baseCurrency}</td><td><span className="status status-open">{r.status==="approved"?t.approved:r.status==="partially_received"?t.partiallyReceived:r.status==="received"?t.received:r.status==="partially_delivered"?(ar?"تم التسليم جزئياً":"Partially Delivered"):r.status==="delivered"?(ar?"تم التسليم":"Delivered"):t.draft}</span></td><td>{isSales?(r.status==="draft"?<button className="catalog-button primary" disabled={!canWrite||approvingSalesId===r.id} onClick={()=>void approveSalesOrder(r.id)}><CheckCircle2 size={14}/>{approvingSalesId===r.id?(ar?"جارٍ الاعتماد…":"Approving…"):t.approveSales}</button>:"—"):(r.status==="draft"?<button className="catalog-button primary" disabled={!canWrite||approvingId===r.id} onClick={()=>void approvePurchaseOrder(r.id)}><CheckCircle2 size={14}/>{approvingId===r.id?t.approving:t.approve}</button>:"—")}</td></tr>)}</tbody></table>{loading&&<div className="empty-state">{t.loading}</div>}{!loading&&filtered.length===0&&<div className="empty-state">{t.empty}</div>}</div></div>
  <div className="notice"><span className="notice-dot"/>{t.draftOnly}</div>
  {show&&<div className="modal-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget)setShow(false);}}><div className="catalog-modal" role="dialog" aria-modal="true"><div style={{display:"flex",justifyContent:"space-between",alignItems:"center"}}><h2>{t.add}</h2><button className="catalog-button" onClick={()=>setShow(false)}><X size={17}/></button></div><form onSubmit={submit}><div className="catalog-form">
   <label>{t.party}<select value={draftParty} onChange={e=>setDraftParty(e.target.value)} required><option value="">{t.chooseParty}</option>{availableParties.map(p=><option key={p.id} value={p.id}>{p.party_code} · {partyName(p)}</option>)}</select></label>
   {draftLines.map((line,index)=><div className="catalog-form full" key={index}><label className="full">{t.item}<select value={line.product} onChange={e=>updateDraftLine(index,{product:e.target.value})} required><option value="">{t.chooseItem}</option>{products.map(p=><option key={p.id} value={p.id}>{p.sku} · {productName(p)}</option>)}</select></label><label>{t.qty}<input type="number" min="0.0001" step="0.0001" value={line.quantity} onChange={e=>updateDraftLine(index,{quantity:e.target.value})} required/></label><label>{t.price}<input type="number" min="0" step="0.01" value={line.price} onChange={e=>updateDraftLine(index,{price:e.target.value})} required/></label><label>{t.discount}<input type="number" min="0" step="0.01" value={line.discount} onChange={e=>updateDraftLine(index,{discount:e.target.value})}/></label><div className="full" style={{display:"flex",justifyContent:"flex-end"}}><button type="button" className="catalog-button" onClick={()=>removeDraftLine(index)} disabled={draftLines.length===1}>{t.removeLine}</button></div></div>)}<div className="full"><button type="button" className="catalog-button" onClick={addDraftLine}><Plus size={14}/>{t.addLine}</button></div><label className="full">{t.total}<input value={total.toLocaleString(ar?"ar-EG":"en-US")+" "+baseCurrency} readOnly/></label>
  </div>{error&&<div className="auth-message error">{error}</div>}{(!availableParties.length||!products.length)&&<div className="auth-message error">{t.noOptions}</div>}<div className="catalog-form-actions"><button type="button" className="catalog-button" onClick={()=>setShow(false)}>{t.cancel}</button><button type="submit" className="catalog-button primary" disabled={saving||!availableParties.length||!products.length||!canWrite}><Plus size={15}/>{saving?"…":t.create}</button></div></form></div></div>}
 </section>;
}
