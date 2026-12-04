import { useEffect, useState, type FormEvent } from "react";
import { Plus, RefreshCw, ReceiptText, CheckCircle2, XCircle } from "lucide-react";
import type { Language } from "../../i18n";
import type { Json, Tables } from "../../lib/database.types";
import { supabase } from "../../lib/supabase";
import { getErpScope, getDatabaseError } from "../../lib/erp";

type Invoice=Pick<Tables<"documents">,"id"|"document_number"|"document_date"|"status"|"party_id">;
type InvoiceMeta=Pick<Tables<"sales_invoices">,"document_id"|"sales_order_id"|"journal_id">;
type Delivery=Pick<Tables<"sales_deliveries">,"id"|"delivery_number"|"sales_order_id"|"status">;
type DeliveryLine=Pick<Tables<"sales_delivery_lines">,"id"|"delivery_id"|"sales_order_line_id"|"quantity">;
type OrderLine=Pick<Tables<"document_lines">,"id"|"document_id"|"product_id"|"quantity"|"unit_price"|"discount_amount">;
type InvoiceLine=Pick<Tables<"document_lines">,"id"|"document_id"|"quantity"|"line_total">;
type Allocation=Pick<Tables<"sales_invoice_allocations">,"invoice_line_id"|"delivery_line_id"|"quantity">;
type Product=Pick<Tables<"products">,"id"|"name_ar"|"name_en"|"sku">;

const copy={
 ar:{title:"فواتير العملاء",subtitle:"إنشاء فواتير من أذون التسليم المرحلة، وترحيل الذمم والإيراد وتكلفة المبيعات محاسبياً.",new:"فاتورة جديدة",number:"رقم الفاتورة",date:"التاريخ",order:"أمر البيع",delivery:"إذن التسليم",item:"الصنف",qty:"الكمية المفوترة",remaining:"المتبقي للفوترة",total:"الإجمالي",status:"الحالة",draft:"مسودة",posted:"مرحلة",cancelled:"ملغاة",create:"حفظ الفاتورة",post:"ترحيل الفاتورة",cancel:"إلغاء المسودة",cancelledMsg:"تم إلغاء المسودة وتحرير الكمية للفوترة.",saved:"تم إنشاء الفاتورة كمسودة.",postedMsg:"تم ترحيل الفاتورة والقيد المحاسبي.",loading:"جارٍ التحميل…",empty:"لا توجد فواتير.",refresh:"تحديث",choose:"اختر بند تسليم",required:"اختر بند تسليم وأدخل كمية صحيحة.",noDeliveries:"لا توجد كميات مسلمة غير مفوترة.",actions:"الإجراءات",posting:"جارٍ الترحيل…",cancelling:"جارٍ الإلغاء…",journal:"رقم القيد",setup:"يلزم تهيئة دليل الحسابات والفترة المالية قبل ترحيل الفواتير. راجع شاشة الحسابات العامة."},
 en:{title:"Customer Invoices",subtitle:"Create invoices from posted delivery notes and post receivables, revenue and cost of sales.",new:"New Invoice",number:"Invoice No.",date:"Date",order:"Sales Order",delivery:"Delivery Note",item:"Item",qty:"Invoiced Qty",remaining:"Remaining to Invoice",total:"Total",status:"Status",draft:"Draft",posted:"Posted",cancelled:"Cancelled",create:"Save Invoice",post:"Post Invoice",cancel:"Cancel Draft",cancelledMsg:"Draft cancelled and delivery quantity released.",saved:"Invoice saved as a draft.",postedMsg:"Invoice and accounting journal posted.",loading:"Loading…",empty:"No invoices found.",refresh:"Refresh",choose:"Select delivery line",required:"Select a delivery line and enter a valid quantity.",noDeliveries:"No uninvoiced delivered quantities are available.",actions:"Actions",posting:"Posting…",cancelling:"Cancelling…",journal:"Journal No.",setup:"Set up the chart of accounts and an open financial period before posting invoices. See General Ledger."}
};

export default function SalesInvoicePage({language}:{language:Language}){
 const ar=language==="ar",t=copy[language];
 const [invoices,setInvoices]=useState<Invoice[]>([]),[invoiceMeta,setInvoiceMeta]=useState<InvoiceMeta[]>([]);
 const [deliveries,setDeliveries]=useState<Delivery[]>([]),[deliveryLines,setDeliveryLines]=useState<DeliveryLine[]>([]);
 const [orderLines,setOrderLines]=useState<OrderLine[]>([]),[invoiceLines,setInvoiceLines]=useState<InvoiceLine[]>([]);
 const [products,setProducts]=useState<Product[]>([]);
 const [reserved,setReserved]=useState<Record<string,number>>({});
 const [loading,setLoading]=useState(true),[show,setShow]=useState(false),[saving,setSaving]=useState(false),[posting,setPosting]=useState(""),[cancelling,setCancelling]=useState("");
 const [error,setError]=useState(""),[notice,setNotice]=useState(""),[setupMissing,setSetupMissing]=useState(false);
 const [selected,setSelected]=useState(""),[quantity,setQuantity]=useState("1");

 async function load(){
  if(!supabase){setLoading(false);setError("Supabase is not configured.");return;}
  setLoading(true);setError("");
  try{
   const scope=await getErpScope();
   const [i,d,p,coa,period]=await Promise.all([
    supabase.from("documents").select("id,document_number,document_date,status,party_id").eq("branch_id",scope.branchId).eq("document_type","sales_invoice").order("document_date",{ascending:false}).limit(250),
    supabase.from("sales_deliveries").select("id,delivery_number,sales_order_id,status").eq("branch_id",scope.branchId).eq("status","posted").order("created_at",{ascending:false}).limit(250),
    supabase.from("products").select("id,name_ar,name_en,sku").eq("is_active",true),
    supabase.from("chart_of_accounts").select("account_code",{count:"exact",head:true}).eq("organization_id",scope.organizationId).in("account_code",["1200","4100","5100","1300","1320","1330"]),
    supabase.from("financial_periods").select("id",{count:"exact",head:true}).eq("organization_id",scope.organizationId).eq("status","open")
   ]);
   if(i.error)throw i.error;if(d.error)throw d.error;if(p.error)throw p.error;if(coa.error)throw coa.error;if(period.error)throw period.error;
   setSetupMissing((coa.count||0)<6||(period.count||0)===0);
   const invoiceRows=(i.data||[]) as Invoice[],deliveryRows=(d.data||[]) as Delivery[];
   const invoiceIds=invoiceRows.map(x=>x.id),deliveryIds=deliveryRows.map(x=>x.id);
   const orderIds=[...new Set(deliveryRows.map(x=>x.sales_order_id))];
   const [meta,dl,il,invLines]=await Promise.all([
    invoiceIds.length?supabase.from("sales_invoices").select("document_id,sales_order_id,journal_id").in("document_id",invoiceIds):{data:[],error:null},
    deliveryIds.length?supabase.from("sales_delivery_lines").select("id,delivery_id,sales_order_line_id,quantity").in("delivery_id",deliveryIds):{data:[],error:null},
    orderIds.length?supabase.from("document_lines").select("id,document_id,product_id,quantity,unit_price,discount_amount").in("document_id",orderIds):{data:[],error:null},
    invoiceIds.length?supabase.from("document_lines").select("id,document_id,quantity,line_total").in("document_id",invoiceIds):{data:[],error:null},
   ]);
   if(meta.error)throw meta.error;if(dl.error)throw dl.error;if(il.error)throw il.error;if(invLines.error)throw invLines.error;
   const invoiceLineRows=(invLines.data||[]) as InvoiceLine[],invoiceLineIds=invoiceLineRows.map(x=>x.id);
   const al=invoiceLineIds.length?await supabase.from("sales_invoice_allocations").select("invoice_line_id,delivery_line_id,quantity").in("invoice_line_id",invoiceLineIds):{data:[],error:null};
   if(al.error)throw al.error;
   const allocationRows=(al.data||[]) as Allocation[];
   const statusByInvoice=new Map(invoiceRows.map(x=>[x.id,x.status]));
   const invoiceLineToDoc=new Map(invoiceLineRows.map(x=>[x.id,x.document_id]));
   const reservedMap:Record<string,number>={};
   for(const a of allocationRows){
    const status=statusByInvoice.get(invoiceLineToDoc.get(a.invoice_line_id)||"");
    if(status==="draft"||status==="posted")reservedMap[a.delivery_line_id]=(reservedMap[a.delivery_line_id]||0)+Number(a.quantity);
   }
   setInvoices(invoiceRows);setInvoiceMeta((meta.data||[]) as InvoiceMeta[]);setDeliveries(deliveryRows);
   setDeliveryLines((dl.data||[]) as DeliveryLine[]);setOrderLines((il.data||[]) as OrderLine[]);
   setInvoiceLines(invoiceLineRows);setReserved(reservedMap);setProducts((p.data||[]) as Product[]);
   if(!selected&&deliveryLines[0])setSelected(deliveryLines[0].id);
  }catch(e){setError(getDatabaseError(e,language));}finally{setLoading(false);}
 }
 useEffect(()=>{void load();},[language]);
 const lineById=(id:string)=>orderLines.find(x=>x.id===id);
 const deliveryById=(id:string)=>deliveries.find(x=>x.id===id);
 const deliveryLineOptions=deliveryLines.map(dl=>{
  const orderLine=lineById(dl.sales_order_line_id),delivery=deliveryById(dl.delivery_id),product=products.find(p=>p.id===orderLine?.product_id);
  return {id:dl.id,delivery:delivery?.delivery_number||"—",order:delivery?.sales_order_id||"",item:product?(ar?product.name_ar:(product.name_en||product.name_ar)):orderLine?.product_id||"—",
   quantity:Number(dl.quantity),remaining:Math.max(0,Number(dl.quantity)-(reserved[dl.id]||0)),price:Number(orderLine?.unit_price||0)};
 }).filter(x=>x.remaining>0);
 const selectedLine=deliveryLineOptions.find(x=>x.id===selected);
 const metaByInvoice=new Map(invoiceMeta.map(x=>[x.document_id,x]));
 const invoiceTotal=(id:string)=>invoiceLines.filter(x=>x.document_id===id).reduce((n,x)=>n+Number(x.line_total),0);

 async function create(e:FormEvent<HTMLFormElement>){
  e.preventDefault();if(!supabase)return;
  const qty=Number(quantity);
  if(!selectedLine||!Number.isFinite(qty)||qty<=0||qty>selectedLine.remaining){setError(t.required);return;}
  setSaving(true);setError("");setNotice("");
  try{
   const number="SI-"+new Date().toISOString().slice(0,10).replaceAll("-","")+"-"+crypto.randomUUID().slice(0,6).toUpperCase();
   const {error}=await supabase.rpc("create_sales_invoice_draft",{p_sales_order_id:selectedLine.order,p_invoice_number:number,p_invoice_date:new Date().toISOString().slice(0,10),p_allocations:[{delivery_line_id:selected,quantity:qty}] as Json});
   if(error)throw error;setShow(false);setNotice(t.saved);setSelected("");setQuantity("1");await load();
  }catch(e){setError(getDatabaseError(e,language));}finally{setSaving(false);}
 }
 async function post(id:string){
  if(!supabase)return;setPosting(id);setError("");setNotice("");
  try{const {error}=await supabase.rpc("post_sales_invoice",{p_invoice_id:id});if(error)throw error;setNotice(t.postedMsg);await load();}
  catch(e){setError(getDatabaseError(e,language));}finally{setPosting("");}
 }
 async function cancel(id:string){
  if(!supabase)return;setCancelling(id);setError("");setNotice("");
  try{const {error}=await supabase.rpc("cancel_sales_invoice",{p_invoice_id:id});if(error)throw error;setNotice(t.cancelledMsg);await load();}
  catch(e){setError(getDatabaseError(e,language));}finally{setCancelling("");}
 }

 return <section>
  <div className="module-toolbar"><div><h2>{t.title}</h2><p>{t.subtitle}</p></div><div className="catalog-actions"><button className="catalog-button" onClick={()=>void load()}><RefreshCw size={15}/>{t.refresh}</button><button className="catalog-button primary" onClick={()=>{setError("");setNotice("");setShow(true);}} disabled={!deliveryLineOptions.length}><Plus size={15}/>{t.new}</button></div></div>
  {notice&&<div className="auth-message success">{notice}</div>}{error&&<div className="auth-message error" role="alert">{error}</div>}
  <div className="panel catalog-table-panel"><div className="table-wrap"><table><thead><tr><th>{t.number}</th><th>{t.date}</th><th>{t.order}</th><th>{t.total}</th><th>{t.status}</th><th>{t.journal}</th><th>{t.actions}</th></tr></thead><tbody>{invoices.map(i=><tr key={i.id}><td className="document-number">{i.document_number}</td><td>{i.document_date}</td><td>{metaByInvoice.get(i.id)?.sales_order_id.slice(0,8)||"—"}</td><td>{invoiceTotal(i.id).toLocaleString(ar?"ar-EG":"en-US",{maximumFractionDigits:2})}</td><td><span className={"status "+(i.status==="posted"?"status-completed":"status-open")}>{i.status==="posted"?t.posted:i.status==="cancelled"?t.cancelled:t.draft}</span></td><td>{metaByInvoice.get(i.id)?.journal_id?.slice(0,8)||"—"}</td><td>{i.status==="draft"?<div className="catalog-actions"><button className="catalog-button primary" disabled={posting===i.id||cancelling===i.id} onClick={()=>void post(i.id)}><CheckCircle2 size={14}/>{posting===i.id?t.posting:t.post}</button><button className="catalog-button" disabled={posting===i.id||cancelling===i.id} onClick={()=>void cancel(i.id)}><XCircle size={14}/>{cancelling===i.id?t.cancelling:t.cancel}</button></div>:"—"}</td></tr>)}</tbody></table>{loading&&<div className="empty-state">{t.loading}</div>}{!loading&&!invoices.length&&<div className="empty-state">{t.empty}</div>}</div></div>
  {setupMissing&&<div className="notice"><span className="notice-dot"/>{t.setup}</div>}
  {show&&<div className="modal-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget)setShow(false);}}><div className="catalog-modal" role="dialog" aria-modal="true"><div style={{display:"flex",justifyContent:"space-between",alignItems:"center"}}><h2><ReceiptText size={18} style={{verticalAlign:"middle",marginInlineEnd:8}}/>{t.new}</h2><button type="button" className="catalog-button" onClick={()=>setShow(false)}>×</button></div><form onSubmit={create}><div className="catalog-form"><label className="full">{t.delivery}<select value={selected} onChange={e=>setSelected(e.target.value)} required><option value="">{t.choose}</option>{deliveryLineOptions.map(x=><option key={x.id} value={x.id}>{x.delivery} · {x.item} · {x.remaining}</option>)}</select></label><label>{t.qty}<input type="number" min="0.0001" max={selectedLine?.remaining} step="0.0001" value={quantity} onChange={e=>setQuantity(e.target.value)} required/></label><label>{t.remaining}<input readOnly value={selectedLine?.remaining??"—"}/></label></div>{!deliveryLineOptions.length&&<div className="auth-message error">{t.noDeliveries}</div>}<div className="catalog-form-actions"><button type="button" className="catalog-button" onClick={()=>setShow(false)}>{t.cancel}</button><button type="submit" className="catalog-button primary" disabled={saving||!selectedLine}>{saving?"…":t.create}</button></div></form></div></div>}
 </section>;
}

