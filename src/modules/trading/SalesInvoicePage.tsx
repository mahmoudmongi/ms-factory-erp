import {formatDate, shortDocumentNumber, currencyLabel, shortJournalNumber, originalNote } from "../../lib/format";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Plus, ReceiptText, CheckCircle2, XCircle, X, Printer, Camera, Save, RotateCcw, Pencil, SlidersHorizontal } from "lucide-react";
import BarcodeCameraScanner from "../../components/BarcodeCameraScanner";
import DateRangeFilter from "../../components/DateRangeFilter";
import FormNotes from "../../components/FormNotes";
import DateInput from "../../components/DateInput";
import ProductPicker from "../../components/ProductPicker";
import SearchSelect from "../../components/SearchSelect";
import PlaceholderSelect from "../../components/PlaceholderSelect";
import ShareDocumentMenu from "../../components/ShareDocumentMenu";
import type { ShareDocumentFormat } from "../../lib/pdf";
import type { Language } from "../../i18n";
import type { Json, Tables } from "../../lib/database.types";
import { supabase } from "../../lib/supabase";
import { getErpScope, getDatabaseError, localDateString, fetchAllRows, fetchRowsInChunks, fetchCachedRowsInChunks, buildInvoiceRegisterSearchFilter } from "../../lib/erp";
import { expandLinesByColorPolicy } from "../../lib/colors";
import { nextDocumentNumber } from "../../lib/documentNumber";
import { printInvoiceDocument, shareInvoiceDocument, type InvoiceDocumentData } from "../../lib/invoiceDocument";
import { downloadExcelFile } from "../../lib/export";
import { useErpRealtimeRefresh } from "../../lib/realtime";
import VariantColorField from "../../components/VariantColorField";
import { loadColors, type ColorRow } from "../../lib/colors";
import { resolveProductImageUrls } from "../../lib/attachments";
import { AttachmentViewer, DocumentAttachmentsPanel, ProductImageButton, type AttachmentViewTarget } from "../../components/attachments";
import { getOrLoadCached, invalidateQueryCache } from "../../lib/queryCache";
import { INVOICE_REGISTER_CACHE_TTL_MS } from "../../lib/invoiceRegisterPrefetch";
import { docStatusLabel, paymentStatusLabel } from "../../lib/labels";
import { usePartyBalances, partyBalanceLabel } from "../../lib/partyBalances";
import { useCreateIntent } from "../../lib/createIntent";
import { readInvoicePostImmediately, rememberInvoicePostImmediately } from "../../lib/invoicePostingPreference";
import { confirmDiscard } from "../../lib/discardGuard";


async function cachedRows<T>(query:any,key:string,force=false):Promise<{data:T[]|null;error:any|null}>{
 const data=await getOrLoadCached<T[]>(key,async()=>{const result=await fetchAllRows<T>(query);if(result.error)throw result.error;return result.data||[];},{force});
 return {data,error:null};
}
async function cachedObject<T>(query:any,key:string,force=false,ttlMs?:number):Promise<{data:T|null;error:any|null}>{
 try{
  const data=await getOrLoadCached<T|null>(key,async()=>{const result=await query.maybeSingle();if(result.error)throw result.error;return (result.data??null) as T|null;},{force,ttlMs});
  return {data,error:null};
 }catch(error){return {data:null,error};}
}
async function cachedResult<T>(query:any,key:string,force=false,ttlMs=15_000):Promise<T>{
 return getOrLoadCached<T>(key,async()=>{const result=await query;if(result.error)throw result.error;return result;},{force,ttlMs});
}

// The register row already carries everything the list renders (totals,
// settlement, warehouse, journal), so the table never waits for per-invoice
// lines/settlements to be fetched.
type Invoice=Pick<Tables<"documents">,"id"|"document_number"|"document_date"|"status"|"party_id"|"currency_code"|"header_discount_amount"|"header_discount_rate"|"tax_amount"|"due_date"|"notes">&{party_name_ar?:string|null;party_name_en?:string|null;warehouse_id?:string|null;warehouse_name_ar?:string|null;warehouse_name_en?:string|null;journal_id?:string|null;invoice_total?:number|null;paid_amount?:number|null;returned_amount?:number|null;outstanding_amount?:number|null;payment_status?:string|null};
type InvoiceSettlement=Pick<Tables<"invoice_settlement_status">,"invoice_document_id"|"invoice_total"|"paid_amount"|"returned_amount"|"outstanding_amount"|"payment_status"> & { journal_settled_amount?: number | null };
type InvoiceMeta=Pick<Tables<"sales_invoices">,"document_id"|"sales_order_id"|"journal_id"|"warehouse_id">;
type Variant=Pick<Tables<"product_variants">,"id"|"product_id"|"size_code"|"color_code"|"color_id"|"barcode">;
type InvoiceLine=Pick<Tables<"document_lines">,"id"|"document_id"|"product_id"|"variant_id"|"quantity"|"unit_price"|"discount_amount"|"line_total"|"unit_code"|"conversion_to_base"|"legacy_source_item_name">;
type UnitMapping=Pick<Tables<"product_units">,"id"|"product_id"|"unit_code"|"conversion_to_base"|"is_purchase_unit"|"is_sales_unit">;
type Product=Pick<Tables<"products">,"id"|"name_ar"|"name_en"|"sku"|"barcode"|"base_unit"|"product_kind"|"has_colors">&{variants:Variant[];units:UnitMapping[]};
type Party=Pick<Tables<"parties">,"id"|"party_code"|"name_ar"|"name_en"|"party_kind"|"phone">;
type Warehouse=Pick<Tables<"warehouses">,"id"|"code"|"name_ar"|"name_en"|"warehouse_type">;
type Currency=Pick<Tables<"currencies">,"code"|"name_ar"|"name_en">;
type Unit=Pick<Tables<"units_of_measure">,"code"|"name_ar"|"name_en">;

const copy={
 ar:{title:"فواتير العملاء",subtitle:"أنشئ فاتورة البيع ورحّلها مباشرة دون إنشاء أمر بيع أو إذن تسليم..",new:"فاتورة جديدة",number:"رقم الفاتورة",print:"طباعة",closeWithoutSaving:"إغلاق دون حفظ",restore:"استعادة المسودة",restoring:"جارٍ الاستعادة…",date:"التاريخ",order:"أمر البيع",delivery:"إذن التسليم",item:"الصنف",qty:"الكمية المفوترة",remaining:"المتبقي للفوترة",total:"الإجمالي",status:"الحالة",draft:"مسودة",posted:"مرحلة",cancelled:"ملغاة",create:"حفظ الفاتورة",post:"ترحيل الفاتورة",cancel:"إلغاء المسودة",cancelledMsg:"تم إلغاء المسودة وتحرير الكمية للفوترة.",saved:"تم إنشاء الفاتورة كمسودة.",postedMsg:"تم ترحيل الفاتورة والقيد المحاسبي.",loading:"جارٍ التحميل…",empty:"لا توجد فواتير.",refresh:"تحديث",choose:"اختر بند تسليم",required:"اختر العميل والمخزن وأدخل صنفاً وكمية وسعراً وخصماً صحيحاً.",party:"العميل",warehouse:"مخزن الصرف",product:"الصنف",variant:"المقاس / اللون",barcodeScan:"مسح باركود الصنف ثم اضغط Enter",price:"سعر الوحدة",discount:"الخصم",oneStepPosted:"تم إنشاء فاتورة البيع وترحيل المخزون والقيد المحاسبي مباشرة دون إنشاء أمر بيع أو إذن تسليم.",oneStepDraftSaved:"تم حفظ فاتورة البيع كمسودة دون تأثير على المخزون أو القيد المحاسبي. يمكنك ترحيلها لاحقاً من سجل الفواتير.",noDeliveries:"لا توجد كميات مسلمة غير مفوترة.",actions:"الإجراءات",posting:"جارٍ الترحيل…",cancelling:"جارٍ الإلغاء…",journal:"رقم القيد",paid:"المدفوع",returned:"مرتجع",outstanding:"المتبقي",paymentStatus:"حالة السداد",settled:"مسددة",partial:"مسددة جزئياً",unpaid:"غير مسددة",setup:"يلزم تهيئة دليل الحسابات والفترة المالية قبل ترحيل الفواتير. راجع شاشة الحسابات العامة.",editPosted:"تعديل الفاتورة المرحلة",searchInvoices:"ابحث في كل أعمدة الفواتير...",allStatuses:"كل الحالات",invoiceCount:"عدد الفواتير",postedCount:"الفواتير المرحلة",draftCount:"الفواتير المسودة",editReason:"سبب التعديل",saveEdit:"حفظ التعديل",editing:"جارٍ حفظ التعديل…",editWarning:"سيتم تعديل الأسعار والخصومات مع الإبقاء على القيد الأصلي كما هو وإنشاء قيد عكسي وقيد معدَّل جديد بتاريخ اليوم. لا يمكن تعديل الأصناف أو الوحدات، وتُحفظ التحصيلات المرتبطة بالفاتورة. يمكن تعديل الكمية للفاتورة المباشرة فقط بحركة مخزون تعويضية بتاريخ اليوم، وتعديل خصم الترويسة والتواريخ والملاحظات. ويمكن تغيير العميل والمخزن للفاتورة المباشرة من نفس النافذة، ويُرفض التغيير عند وجود مرتجعات أو تحصيلات مرتبطة أو نقص الكمية في المخزن الجديد.",edited:"تم تعديل الفاتورة وإنشاء قيد عكسي وقيد معدَّل جديد مع تسجيل سجل المراجعة."},
 en:{title:"Customer Invoices",subtitle:"Create and post a sales invoice directly without a sales order or delivery note.",new:"New Invoice",number:"Invoice No.",print:"Print",closeWithoutSaving:"Close without saving",restore:"Restore Draft",restoring:"Restoring…",date:"Date",order:"Sales Order",delivery:"Delivery Note",item:"Item",qty:"Invoiced Qty",remaining:"Remaining to Invoice",total:"Total",status:"Status",draft:"Draft",posted:"Posted",cancelled:"Cancelled",create:"Save Invoice",post:"Post Invoice",cancel:"Cancel Draft",cancelledMsg:"Draft cancelled and delivery quantity released.",saved:"Invoice saved as a draft.",postedMsg:"Invoice and accounting journal posted.",loading:"Loading…",empty:"No invoices found.",refresh:"Refresh",choose:"Select delivery line",required:"Select a customer and warehouse, then enter valid items, quantities, prices and discounts.",party:"Customer",warehouse:"Issue Warehouse",product:"Item",variant:"Size / Color",barcodeScan:"Scan item barcode and press Enter",price:"Unit Price",discount:"Discount",oneStepPosted:"Sales invoice, inventory issue and accounting journal were posted directly without creating an order or delivery note.",oneStepDraftSaved:"Sales invoice was saved as a draft with no stock or accounting effect. You can post it later from the invoice register.",noDeliveries:"No uninvoiced delivered quantities are available.",actions:"Actions",posting:"Posting…",cancelling:"Cancelling…",journal:"Journal No.",paid:"Paid",returned:"Returned",outstanding:"Outstanding",paymentStatus:"Payment status",settled:"Settled",partial:"Partially settled",unpaid:"Unpaid",setup:"Set up the chart of accounts and an open financial period before posting invoices. See General Ledger.",editPosted:"Edit Posted Invoice",searchInvoices:"Search all invoice columns...",allStatuses:"All statuses",invoiceCount:"Invoice count",postedCount:"Posted invoices",draftCount:"Draft invoices",editReason:"Reason for edit",saveEdit:"Save Changes",editing:"Saving changes…",editWarning:"This revises line prices and discounts while keeping the original journal unchanged and posting a reversal plus a new adjusted journal dated today. Items and units cannot change; linked receipts are preserved. The quantity of a direct invoice only, the header discount, the dates and the notes can also be corrected (quantity via a compensating stock movement dated today). The customer and warehouse of a direct invoice can also be corrected here; the change is refused when returns or receipts are linked or when the new warehouse lacks the quantity.",edited:"Invoice updated with a new reversal and adjusted journal; an audit record was saved."}
};

export default function SalesInvoicePage({language,canWrite=false,initialDocumentId="",onDocumentOpened,isActive=true}:{language:Language;canWrite?:boolean;initialDocumentId?:string;onDocumentOpened?:()=>void;isActive?:boolean}){
 const ar=language==="ar",t=copy[language];
 const [invoices,setInvoices]=useState<Invoice[]>([]),[invoiceMeta,setInvoiceMeta]=useState<InvoiceMeta[]>([]),[settlements,setSettlements]=useState<InvoiceSettlement[]>([]),[journalNumbers,setJournalNumbers]=useState<Map<string,string>>(new Map());
  const [invoiceLines,setInvoiceLines]=useState<InvoiceLine[]>([]);
 const [products,setProducts]=useState<Product[]>([]),[parties,setParties]=useState<Party[]>([]),[warehouses,setWarehouses]=useState<Warehouse[]>([]),[currencies,setCurrencies]=useState<Currency[]>([]),[units,setUnits]=useState<Unit[]>([]);
 const [loading,setLoading]=useState(true),[show,setShow]=useState(false),[saving,setSaving]=useState(false),[posting,setPosting]=useState(""),[cancelling,setCancelling]=useState(""),[restoring,setRestoring]=useState("");
 const [error,setError]=useState(""),[notice,setNotice]=useState(""),[setupMissing,setSetupMissing]=useState(false),[selectedInvoice,setSelectedInvoice]=useState<Invoice|null>(null),[draftWarehouse,setDraftWarehouse]=useState(""),[draftHeaderDiscountAmount,setDraftHeaderDiscountAmount]=useState(""),[draftHeaderDiscountRate,setDraftHeaderDiscountRate]=useState("");
 const [detailEditing,setDetailEditing]=useState(false);
 const [draftReason,setDraftReason]=useState("");
 const [editOpen,setEditOpen]=useState(false),[editSaving,setEditSaving]=useState(false),[editReason,setEditReason]=useState(""),[editHeaderDiscount,setEditHeaderDiscount]=useState("0"),[editPartyId,setEditPartyId]=useState(""),[editWarehouseId,setEditWarehouseId]=useState(""),[editDocumentDate,setEditDocumentDate]=useState(""),[editDueDate,setEditDueDate]=useState(""),[editNotes,setEditNotes]=useState("");
 const [editHistory,setEditHistory]=useState<{action:string;created_at:string;reason:string|null}[]>([]);
 const [cogs,setCogs]=useState<{total:number;zeroCostUnits:number;units:number}|null>(null);
 const [editLines,setEditLines]=useState<{id:string;quantity:string;unit_price:string;discount_amount:string}[]>([]);
 const [draftLineEdits,setDraftLineEdits]=useState<Record<string,{product_search:string;product_id:string;variant_id:string;quantity:string;unit_price:string;discount_amount:string;unit_code:string;conversion_to_base:string}>>({});
 const [lineSaving,setLineSaving]=useState("");
 const [lineErrors,setLineErrors]=useState<Record<string,string>>({});
 const [dirtyLineIds,setDirtyLineIds]=useState<string[]>([]);
 const [invoiceVouchers,setInvoiceVouchers]=useState<{id:string;docNumber:string;docDate:string;amount:number;status:string}[]>([]);
 useEffect(()=>{
   if(!selectedInvoice?.id||selectedInvoice.status!=="posted"||!supabase){setInvoiceVouchers([]);return;}
   let alive=true;
   void (async()=>{
     try{
       const allocations=await fetchAllRows((supabase as any).from("cash_document_allocations").select("cash_document_id,allocated_amount").eq("invoice_document_id",selectedInvoice.id));
       const cashIds=(allocations.data||[]).map((r:any)=>r.cash_document_id);
       if(!cashIds.length){if(alive)setInvoiceVouchers([]);return;}
       const vouchers=await fetchRowsInChunks<any>((chunk)=>(supabase as any).from("cash_documents").select("id,document_number,document_date,status").in("id",chunk),cashIds);
       if(!alive)return;
       const byId=new Map((vouchers.data||[]).map((r:any)=>[r.id,r]));
       setInvoiceVouchers((allocations.data||[]).map((r:any)=>({id:r.cash_document_id,docNumber:(byId.get(r.cash_document_id) as any)?.document_number||"—",docDate:(byId.get(r.cash_document_id) as any)?.document_date||"",amount:Number(r.allocated_amount||0),status:(byId.get(r.cash_document_id) as any)?.status||""})).filter((v:any)=>v.status==="posted"));
     }catch{if(alive)setInvoiceVouchers([]);}
   })();
   return ()=>{alive=false;};
 },[selectedInvoice?.id,selectedInvoice?.status]);
 const [invoiceRelatedDocs,setInvoiceRelatedDocs]=useState<{kind:string;number:string;date:string;status:string;amount:number|null;currency:string}[]>([]);
 useEffect(()=>{
   if(!selectedInvoice?.id||selectedInvoice.status!=="posted"||!supabase){setInvoiceRelatedDocs([]);return;}
   let alive=true;const invoiceId=selectedInvoice.id;
   void (async()=>{
     try{
       const docs:{kind:string;number:string;date:string;status:string;amount:number|null;currency:string}[]=[];
       const [retRes,metaRes]=await Promise.all([
         (supabase as any).from("sales_returns").select("return_number,return_date,total_amount,currency_code,status").eq("sales_invoice_document_id",invoiceId),
         (supabase as any).from("sales_invoices").select("sales_order_id").eq("document_id",invoiceId).maybeSingle(),
       ]);
       for(const r of ((retRes as any).data||[]) as any[])docs.push({kind:"return",number:r.return_number||"—",date:r.return_date||"",status:r.status||"",amount:Number(r.total_amount||0),currency:r.currency_code||""});
       const orderId=(metaRes as any)?.data?.sales_order_id;
       if(orderId){const ord=await (supabase as any).from("documents").select("document_number,document_date,status").eq("id",orderId).maybeSingle();if(ord.data)docs.push({kind:"order",number:ord.data.document_number||"—",date:ord.data.document_date||"",status:ord.data.status||"",amount:null,currency:""});}
       const lineIds=invoiceLines.filter(l=>l.document_id===invoiceId).map(l=>l.id);
       if(lineIds.length){
         const allocs=await fetchAllRows((supabase as any).from("sales_invoice_allocations").select("delivery_line_id").in("invoice_line_id",lineIds));
         const deliveryLineIds=[...new Set(((allocs as any).data||[]).map((r:any)=>r.delivery_line_id).filter(Boolean))] as string[];
         if(deliveryLineIds.length){
           const dlines=await fetchRowsInChunks<any>((chunk)=>(supabase as any).from("sales_delivery_lines").select("id,delivery_id").in("id",chunk),deliveryLineIds);
           const deliveryIds=[...new Set(((dlines as any).data||[]).map((r:any)=>r.delivery_id).filter(Boolean))] as string[];
           if(deliveryIds.length){
             const deliveries=await fetchRowsInChunks<any>((chunk)=>(supabase as any).from("sales_deliveries").select("id,delivery_number,delivery_date,status").in("id",chunk),deliveryIds);
             for(const r of ((deliveries as any).data||[]) as any[])docs.push({kind:"delivery",number:r.delivery_number||"—",date:r.delivery_date||"",status:r.status||"",amount:null,currency:""});
           }
         }
       }
       if(alive)setInvoiceRelatedDocs(docs);
     }catch{if(alive)setInvoiceRelatedDocs([]);}
   })();
   return ()=>{alive=false;};
 },[selectedInvoice?.id,selectedInvoice?.status,invoiceLines]);
 const [companyLogoUrl,setCompanyLogoUrl]=useState("");
 const [companyInfo,setCompanyInfo]=useState<{nameAr:string;nameEn:string;address:string;tax:string}>({nameAr:"",nameEn:"",address:"",tax:""});
 useEffect(()=>{const handler=(event:Event)=>setCompanyLogoUrl((event as CustomEvent<string>).detail||"");window.addEventListener("ms-company-logo-updated",handler);return ()=>window.removeEventListener("ms-company-logo-updated",handler);},[]);
 const invoicePdfRef=useRef<HTMLDivElement>(null);
 const [pdfBusy,setPdfBusy]=useState(false);
 const [barcodeInput,setBarcodeInput]=useState("");
 const [cameraOpen,setCameraOpen]=useState(false);
 const [dateRange,setDateRange]=useState({from:"",to:""});
 const [dateFilterResetKey,setDateFilterResetKey]=useState(0);
 const [invoiceSearch,setInvoiceSearch]=useState(""),[invoiceStatus,setInvoiceStatus]=useState<"all"|"draft"|"posted"|"cancelled">("all"),[invoiceParty,setInvoiceParty]=useState(""),[invoiceCurrency,setInvoiceCurrency]=useState(""),[invoiceWarehouse,setInvoiceWarehouse]=useState(""),[invoiceMin,setInvoiceMin]=useState(""),[invoiceMax,setInvoiceMax]=useState(""),[showAdvancedFilters,setShowAdvancedFilters]=useState(false);
 const [invoiceSortKey,setInvoiceSortKey]=useState("date"),[invoiceSortDirection,setInvoiceSortDirection]=useState<"asc"|"desc">("desc");
 const [invoicePage,setInvoicePage]=useState(0),[invoiceTotalCount,setInvoiceTotalCount]=useState(0),[postedInvoiceCount,setPostedInvoiceCount]=useState(0),[draftInvoiceCount,setDraftInvoiceCount]=useState(0);
 const invoicePageSize=50;
 const [baseCurrency,setBaseCurrency]=useState("EGP");
 const currencyDefaultRef=useRef(baseCurrency);
 const partyBalances=usePartyBalances(isActive);
 const [oneStepDraft,setOneStepDraft]=useState({party_id:"",warehouse_id:"",currency_code:"",exchange_rate:"",auto_stock_effect:readInvoicePostImmediately(true),header_discount_rate:"",header_discount_amount:""});
 const [oneStepNotes,setOneStepNotes]=useState("");
 useEffect(()=>{
  if(!show){currencyDefaultRef.current=baseCurrency;return;}
  const available=currencies.map(currency=>currency.code);
  if(!available.length)return;
  const fallback=available.includes(baseCurrency)?baseCurrency:available[0];
  setOneStepDraft(v=>!v.currency_code||!available.includes(v.currency_code)||v.currency_code===currencyDefaultRef.current?{...v,currency_code:fallback,exchange_rate:"1"}:{...v});
  currencyDefaultRef.current=baseCurrency;
 },[show,baseCurrency,currencies]);
 const [oneStepDate,setOneStepDate]=useState(localDateString());
 const [oneStepLines,setOneStepLines]=useState<{id:string;product_id:string;product_search:string;variant_id:string;quantity:string;price:string;discount:string;unit_code:string;conversion_to_base:string}[]>([{id:"line-1",product_id:"",product_search:"",variant_id:"",quantity:"",price:"",discount:"",unit_code:"",conversion_to_base:"1"}]);

 function buildRegisterQuery(selectFields:string,head=false,statusOverride?:string,countMode:"exact"|"none"="exact"){
  if(!supabase)throw new Error(ar?"اتصال قاعدة البيانات غير مهيأ. تحقق من إعدادات الاتصال ثم حاول مرة أخرى.":"Database connection is not configured. Check the connection settings and try again.");
  let query=countMode==="none"
   ?(supabase as any).from("invoice_register").select(selectFields,head?{head}:undefined)
   :(supabase as any).from("invoice_register").select(selectFields,{count:"exact",head});
  const effectiveStatus=statusOverride??invoiceStatus;
  if(effectiveStatus!=="all")query=query.eq("status",effectiveStatus);
  if(statusOverride&&invoiceStatus!=="all"&&invoiceStatus!==statusOverride)query=query.eq("status","__no_matching_status__");
  const search=invoiceSearch.trim();
  if(search){const searchFilter=buildInvoiceRegisterSearchFilter(search);if(searchFilter)query=query.or(searchFilter);}
  if(dateRange.from)query=query.gte("document_date",dateRange.from);
  if(dateRange.to)query=query.lte("document_date",dateRange.to);
  if(invoiceParty)query=query.eq("party_id",invoiceParty);
  if(invoiceCurrency)query=query.eq("currency_code",invoiceCurrency);
  if(invoiceWarehouse)query=query.eq("warehouse_id",invoiceWarehouse);
  if(invoiceMin!=="")query=query.gte("invoice_total",Number(invoiceMin));
  if(invoiceMax!=="")query=query.lte("invoice_total",Number(invoiceMax));
  const sortColumn:Record<string,string>={number:"document_number",date:"document_date",customer:ar?"party_name_ar":"party_name_en",warehouse:ar?"warehouse_name_ar":"warehouse_name_en",total:"invoice_total",paid:"paid_amount",returned:"returned_amount",outstanding:"outstanding_amount",payment:"payment_status",status:"status",journal:"journal_id",notes:"notes"};
  return query.order(sortColumn[invoiceSortKey]||"document_date",{ascending:invoiceSortDirection==="asc",nullsFirst:false}).order("document_id",{ascending:true});
 }
 function buildInvoiceRegisterQuery(selectFields:string,head=false,statusOverride?:string){
  return buildRegisterQuery(selectFields,head,statusOverride,"exact");
 }
 function buildInvoiceRegisterDataQuery(selectFields:string){
  return buildRegisterQuery(selectFields,false,undefined,"none");
 }
 const loadTokenRef=useRef(0);
 const openTokenRef=useRef(0);
 const detailLoadedIds=useRef<Set<string>>(new Set());
 /**
  * One invoice's detail (header meta, lines, settlement). The register table
  * renders from invoice_register alone, so per-invoice detail is fetched when
  * a row is opened/posted/edited instead of for every row of the page — the
  * old bulk fetch of lines + settlements for 50 invoices blocked the list.
  */
 async function fetchInvoiceDetail(id:string):Promise<{meta:InvoiceMeta|null;lines:InvoiceLine[];settlements:InvoiceSettlement[]}>{
  if(!supabase)return {meta:null,lines:[],settlements:[]};
  const scope=await getErpScope();
  const [metaResult,linesResult,settlementResult]=await Promise.all([
   (supabase as any).from("sales_invoices").select("document_id,sales_order_id,journal_id,warehouse_id").eq("document_id",id).maybeSingle(),
   fetchAllRows<InvoiceLine>((supabase as any).from("document_lines").select("id,document_id,product_id,variant_id,quantity,unit_price,discount_amount,line_total,unit_code,conversion_to_base,legacy_source_item_name").eq("document_id",id)),
   (supabase as any).rpc("invoice_settlement_for_branch",{p_branch_id:scope.branchId,p_invoice_ids:[id]}),
  ]);
  if(metaResult.error)throw metaResult.error;
  if(linesResult.error)throw linesResult.error;
  if(settlementResult.error)throw settlementResult.error;
  return {meta:(metaResult.data||null) as InvoiceMeta|null,lines:(linesResult.data||[]) as InvoiceLine[],settlements:((settlementResult.data||[]) as InvoiceSettlement[])};
 }
 async function loadInvoiceDetail(id:string){
  let detail:{meta:InvoiceMeta|null;lines:InvoiceLine[];settlements:InvoiceSettlement[]}={meta:null,lines:[],settlements:[]};
  try{detail=await fetchInvoiceDetail(id);}
  catch(e){setError(getDatabaseError(e,language));}
  setInvoiceMeta(prev=>[...prev.filter(meta=>meta.document_id!==id),...(detail.meta?[detail.meta]:[])]);
  setInvoiceLines(prev=>[...prev.filter(line=>line.document_id!==id),...detail.lines]);
  setSettlements(prev=>[...prev.filter(row=>row.invoice_document_id!==id),...detail.settlements]);
  detailLoadedIds.current.add(id);
  return detail;
 }
 async function load(force=false){
  if(!supabase){setLoading(false);setError(ar?"اتصال قاعدة البيانات غير مهيأ. تحقق من إعدادات الاتصال ثم حاول مرة أخرى.":"Database connection is not configured. Check the connection settings and try again.");return;}
  // Token guards: a slower earlier request must never overwrite a newer one
  // (paging/filtering, or a realtime refresh while a load is still running).
  const token=++loadTokenRef.current;
  setLoading(true);setError("");
  try{
   const scope=await getErpScope();
   const referenceKey=`erp-reference:${scope.userId}:${scope.organizationId}:${scope.branchId}:`;
   const operationalKey=`erp-sales-operational:${scope.userId}:${scope.organizationId}:${scope.branchId}:`;
   const filterKey=JSON.stringify({page:invoicePage,search:invoiceSearch.trim(),status:invoiceStatus,party:invoiceParty,currency:invoiceCurrency,warehouse:invoiceWarehouse,min:invoiceMin,max:invoiceMax,from:dateRange.from,to:dateRange.to,sort:invoiceSortKey,direction:invoiceSortDirection,language});
   // Stage 1 — the register page and its counters only. invoice_register
   // already returns invoice_total/paid/returned/outstanding/payment_status/
   // warehouse/journal, so the table renders without any per-invoice detail.
   const useRegisterRpc=invoicePage>=0&&!invoiceSearch.trim()&&invoiceStatus==="all"&&!invoiceParty&&!invoiceCurrency&&!invoiceWarehouse&&!invoiceMin&&!invoiceMax&&!dateRange.from&&!dateRange.to&&invoiceSortKey==="date"&&invoiceSortDirection==="desc";
const registerKey=operationalKey+"register:"+filterKey;
   const registerView=()=>cachedResult<any>(buildInvoiceRegisterDataQuery("document_id,document_number,document_date,status,party_id,party_code,party_name_ar,party_name_en,currency_code,due_date,notes,warehouse_id,warehouse_name_ar,warehouse_name_en,journal_id,header_discount_amount,invoice_total,paid_amount,returned_amount,outstanding_amount,payment_status").eq("branch_id",scope.branchId).eq("document_type","sales_invoice").range(invoicePage*invoicePageSize,(invoicePage+1)*invoicePageSize-1),registerKey,force,INVOICE_REGISTER_CACHE_TTL_MS);
   const registerPromise=useRegisterRpc
    ?cachedResult<any>((supabase as any).rpc("invoice_register_page",{p_branch_id:scope.branchId,p_document_type:"sales_invoice",p_limit:invoicePageSize,p_offset:invoicePage*invoicePageSize}),registerKey,force,INVOICE_REGISTER_CACHE_TTL_MS).then((result:any)=>result?.error?registerView():result).catch(registerView)
    :registerView();
   // Let the register query run alone so concurrent count/reference queries
   // cannot delay the rows the user is waiting for.
   const i=await registerPromise;
   if(token!==loadTokenRef.current)return;
   if(i.error)throw i.error;
   const invoiceRows=(i.data||[]).map((row:any)=>({...row,id:row.document_id})) as Invoice[];
   const searchNeedle=invoiceSearch.trim().normalize("NFKC").toLocaleLowerCase();
   const localMatches=searchNeedle?invoices.filter(invoice=>invoiceMatchesSearch(invoice,searchNeedle)):[];
   const mergedRows=searchNeedle?[...invoiceRows,...localMatches.filter(invoice=>!invoiceRows.some(row=>row.id===invoice.id))]:invoiceRows;
   const localFallback=!!searchNeedle&&invoiceRows.length===0&&localMatches.length>0;
   // Show rows before the exact total arrives; pagination corrects itself.
   setInvoiceTotalCount(mergedRows.length);
   setInvoices(mergedRows);
   setLoading(false);
   // Counting the register view costs 4-6s per evaluation and intermittently hits the
   // PostgREST statement timeout, so the counters read documents directly whenever the
   // active filters are expressible there; the view is only needed for search text,
   // warehouse and amount filters.
   const countSourceNeedsView=!!invoiceSearch.trim()||!!invoiceWarehouse||invoiceMin!==""||invoiceMax!=="";
   const countQuery=(statusOverride?:string)=>{
    if(countSourceNeedsView)return buildInvoiceRegisterQuery("document_id",true,statusOverride).eq("branch_id",scope.branchId).eq("document_type","sales_invoice");
    let query=(supabase as any).from("documents").select("id",{count:"exact",head:true}).eq("branch_id",scope.branchId).eq("document_type","sales_invoice");
    const effectiveStatus=statusOverride??invoiceStatus;
    if(effectiveStatus!=="all")query=query.eq("status",effectiveStatus);
    if(statusOverride&&invoiceStatus!=="all"&&invoiceStatus!==statusOverride)query=query.eq("status","__no_matching_status__");
    if(dateRange.from)query=query.gte("document_date",dateRange.from);
    if(dateRange.to)query=query.lte("document_date",dateRange.to);
    if(invoiceParty)query=query.eq("party_id",invoiceParty);
    if(invoiceCurrency)query=query.eq("currency_code",invoiceCurrency);
    return query;
   };
   const [postedCountResult,draftCountResult,totalCountResult]=await Promise.all([
    cachedResult<any>(countQuery("posted"),operationalKey+"posted-count:"+filterKey,force),
    cachedResult<any>(countQuery("draft"),operationalKey+"draft-count:"+filterKey,force),
    cachedResult<any>(countQuery(),operationalKey+"total-count:"+filterKey,force),
   ]);
   if(token!==loadTokenRef.current)return;
   if(localFallback){setPostedInvoiceCount(mergedRows.filter(invoice=>invoice.status==="posted").length);setDraftInvoiceCount(mergedRows.filter(invoice=>invoice.status==="draft").length);}
   else{if(!postedCountResult.error)setPostedInvoiceCount(postedCountResult.count||0);if(!draftCountResult.error)setDraftInvoiceCount(draftCountResult.count||0);if(!totalCountResult.error)setInvoiceTotalCount(totalCountResult.count||0);}
   // Stage 2 — reference lists plus variant/unit maps for the pickers. This
   // never blocks the register, which is already on screen.
   const [p,pa,w,cur,unitResult,org,setup]=await Promise.all([
    cachedRows<Pick<Tables<"products">,"id"|"name_ar"|"name_en"|"sku"|"barcode"|"base_unit"|"product_kind"|"has_colors">>(supabase.from("products").select("id,sku,name_ar,name_en,barcode,base_unit,product_kind,default_warehouse_id,can_manufacture,can_purchase_ready,has_colors").eq("organization_id",scope.organizationId).eq("is_active",true).order("sku"),referenceKey+"products",force),
    cachedRows<Party>(supabase.from("parties").select("id,party_code,name_ar,name_en,party_kind,phone").eq("organization_id",scope.organizationId).eq("is_active",true).order("party_code"),referenceKey+"parties",force),
    cachedRows<Warehouse>(supabase.from("warehouses").select("id,code,name_ar,name_en,warehouse_type").eq("branch_id",scope.branchId).eq("is_active",true).order("code"),referenceKey+"warehouses",force),
    cachedRows<Currency>(supabase.from("currencies").select("code,name_ar,name_en,decimal_places").eq("is_active",true).order("code"),referenceKey+"currencies",force),
    cachedRows<Unit>(supabase.from("units_of_measure").select("code,name_ar,name_en").eq("is_active",true).order("code"),referenceKey+"units",force),
    cachedObject<{base_currency?:string|null;logo_path?:string|null;name_ar?:string|null;name_en?:string|null;address?:string|null;tax_number?:string|null}>((supabase as any).from("organizations").select("base_currency,logo_path,name_ar,name_en,address,tax_number").eq("id",scope.organizationId),referenceKey+"organization",force),
    getOrLoadCached<{coaCount:number;periodCount:number}>(referenceKey+"setup",async()=>{
     const [coa,period]=await Promise.all([
      (supabase as any).from("chart_of_accounts").select("account_code",{count:"exact",head:true}).eq("organization_id",scope.organizationId).in("account_code",["1200","4100","5100","1300","1320","1330"]),
      (supabase as any).from("financial_periods").select("id",{count:"exact",head:true}).eq("organization_id",scope.organizationId).eq("status","open"),
     ]);
     if(coa.error)throw coa.error;if(period.error)throw period.error;
     return {coaCount:coa.count||0,periodCount:period.count||0};
    },{force,ttlMs:60_000})
   ]);
   if(token!==loadTokenRef.current)return;
   if(p.error)throw p.error;if(pa.error)throw pa.error;if(w.error)throw w.error;if(cur.error)throw cur.error;if(unitResult.error)throw unitResult.error;if(org.error)throw org.error;
   setCompanyLogoUrl(org.data?.logo_path?supabase.storage.from("ms-factory-branding").getPublicUrl(org.data.logo_path).data.publicUrl:"");
   setCompanyInfo({nameAr:org.data?.name_ar||"",nameEn:org.data?.name_en||"",address:org.data?.address||"",tax:org.data?.tax_number||""});
   setUnits((unitResult.data||[]) as Unit[]);
   const productRows=p.data||[],productIds=productRows.map(x=>x.id);
   const [variantResult,productUnitResult]=await Promise.all([
    productIds.length?fetchCachedRowsInChunks<Variant>((chunk)=>(supabase as any).from("product_variants").select("id,product_id,size_code,color_code,color_id,barcode").in("product_id",chunk),productIds,referenceKey+"product-variants",{force}):{data:[],error:null},
    productIds.length?fetchCachedRowsInChunks<UnitMapping>((chunk)=>(supabase as any).from("product_units").select("id,product_id,unit_code,conversion_to_base,is_base,is_purchase_unit,is_sales_unit").in("product_id",chunk),productIds,referenceKey+"product-units",{force}):{data:[],error:null},
   ]);
   if(token!==loadTokenRef.current)return;
   if(variantResult.error)throw variantResult.error;
   if(productUnitResult.error)throw productUnitResult.error;
   const variantMap=new Map<string,Variant[]>();
   for(const variant of (variantResult.data||[]) as Variant[]){const list=variantMap.get(variant.product_id)||[];list.push(variant);variantMap.set(variant.product_id,list);}
   const unitMap=new Map<string,UnitMapping[]>();
   for(const unit of (productUnitResult.data||[]) as UnitMapping[]){const list=unitMap.get(unit.product_id)||[];list.push(unit);unitMap.set(unit.product_id,list);}
   const productRowsWithVariants=productRows.map(product=>({...product,variants:variantMap.get(product.id)||[],units:unitMap.get(product.id)||[]})) as Product[];
   setSetupMissing(setup.coaCount<6||setup.periodCount===0);
   setProducts(productRowsWithVariants);setParties((pa.data||[]) as Party[]);setWarehouses((w.data||[]) as Warehouse[]);setCurrencies((cur.data||[]) as Currency[]);
   setBaseCurrency(org.data?.base_currency||"EGP");
   // Keep an open invoice's detail fresh after post/edit/warehouse changes.
   if(selectedInvoice?.id)void loadInvoiceDetail(selectedInvoice.id);
  }catch(e){if(token===loadTokenRef.current){setError(getDatabaseError(e,language));setLoading(false);}}
 }
 useErpRealtimeRefresh(() => { detailLoadedIds.current.clear(); invalidateQueryCache("erp-reference:"); invalidateQueryCache("erp-sales-operational:"); if(isActive)void load(true); }, ["documents","stock_movements","journals","sales_deliveries","sales_returns","cash_documents","products","product_variants","product_units","parties","warehouses","currencies","units_of_measure"], isActive);
  const [colors,setColors]=useState<ColorRow[]>([]);
  const reloadColors=useCallback(async(force=false)=>{try{setColors(await loadColors(force));}catch{setColors([]);}},[]);
  useEffect(()=>{void reloadColors();},[reloadColors]);
 const wasActiveRef=useRef(isActive);
 useEffect(()=>{if(isActive&&!wasActiveRef.current)void load(true);wasActiveRef.current=isActive;},[isActive]);
 useEffect(()=>{setInvoicePage(0);},[invoiceSearch,invoiceStatus,invoiceParty,invoiceCurrency,invoiceWarehouse,invoiceMin,invoiceMax,dateRange.from,dateRange.to,invoiceSortKey,invoiceSortDirection]);
 // The first load runs immediately; only later filter/page changes are
 // debounced so typing in the search box cannot fire a request per keystroke.
 const initialLoadRef=useRef("");
 useEffect(()=>{
  if(!isActive)return;
  const key=JSON.stringify([language,invoicePage,invoiceSearch,invoiceStatus,invoiceParty,invoiceCurrency,invoiceWarehouse,invoiceMin,invoiceMax,dateRange.from,dateRange.to,invoiceSortKey,invoiceSortDirection]);
  if(initialLoadRef.current===key)return;
  const run=()=>{initialLoadRef.current=key;void load();};
  if(!initialLoadRef.current){run();return;}
  const timer=window.setTimeout(run,250);return()=>window.clearTimeout(timer);
 },[isActive,language,invoicePage,invoiceSearch,invoiceStatus,invoiceParty,invoiceCurrency,invoiceWarehouse,invoiceMin,invoiceMax,dateRange.from,dateRange.to,invoiceSortKey,invoiceSortDirection]);
 function scanBarcode(raw?:string){
  const code=(raw??barcodeInput).trim();if(!code)return;
  const needle=code.toUpperCase();
  const product=products.find(p=>p.barcode?.toUpperCase()===needle||p.sku.toUpperCase()===needle||p.variants.some(v=>v.barcode?.toUpperCase()===needle));
  if(!product){setError(ar?"الباركود أو كود الصنف غير مسجل في دليل الأصناف.":"Barcode or item code was not found in the item catalog.");return;}
  const variant=product.variants.find(v=>v.barcode?.toUpperCase()===needle);
  setOneStepLines(lines=>{
   const variantId=variant?.id||"";
   const existing=lines.find(line=>line.product_id===product.id&&line.variant_id===variantId);
   if(existing)return lines.map(line=>line.id===existing.id?{...line,quantity:String(Number(line.quantity||0)+1)}:line);
   const next={id:crypto.randomUUID(),product_id:product.id,product_search:productSearchLabel(product),variant_id:variantId,quantity:"",price:"",discount:"",unit_code:product.base_unit,conversion_to_base:"1"};
   return lines.length===1&&!lines[0].product_id?[next]:[...lines,next];
  });
  setBarcodeInput("");setError("");
 }

 const metaByInvoice=new Map(invoiceMeta.map(x=>[x.document_id,x]));
 useEffect(()=>{const ids=[...new Set([...invoices.map(x=>x.journal_id),...invoiceMeta.map(m=>m.journal_id)].filter(Boolean))] as string[];const missing=ids.filter(id=>!journalNumbers.has(id));if(!missing.length||!supabase)return;let alive=true;fetchRowsInChunks<any>((chunk)=>(supabase as any).from("journals").select("id,journal_number").in("id",chunk),missing).then(({data})=>{if(!alive||!data)return;setJournalNumbers(prev=>{const next=new Map(prev);data.forEach(j=>next.set(j.id,j.journal_number||""));return next;});});return ()=>{alive=false;};},[invoices,invoiceMeta]);
 const settlementByInvoice=new Map(settlements.map(x=>[x.invoice_document_id||"",x]));
 // Register rows already carry settlement totals (invoice_register reads the
 // settlement view), so the list never waits for the per-invoice detail RPC.
 const invoiceById=new Map(invoices.map(x=>[x.id,x]));
 const settlementLabel=(id:string)=>{const status=invoiceById.get(id)?.payment_status||settlementByInvoice.get(id)?.payment_status;return status==="settled"?t.settled:status==="partial"?t.partial:status==="unpaid"?t.unpaid:"—";};
 const settlementAmount=(id:string,key:"paid_amount"|"returned_amount"|"outstanding_amount"|"journal_settled_amount")=>{
  if(key!=="journal_settled_amount"){const value=invoiceById.get(id)?.[key];if(value!==null&&value!==undefined)return Number(value||0);}
  return Number(settlementByInvoice.get(id)?.[key]||0);
 };
 const invoiceTotal=(id:string)=>{
  const total=invoiceById.get(id)?.invoice_total;
  if(total!==null&&total!==undefined)return Math.max(0,Number(total||0));
  return Math.max(0,invoiceLines.filter(x=>x.document_id===id).reduce((n,x)=>n+Number(x.line_total),0)-Number(invoiceById.get(id)?.header_discount_amount||0));
 };
 const invoiceWarehouseId=(invoice:Invoice|null|undefined)=>invoice?(metaByInvoice.get(invoice.id)?.warehouse_id||invoice.warehouse_id||""):"";
 const invoiceWarehouseName=(invoice:Invoice)=>{
  if(invoice.warehouse_name_ar||invoice.warehouse_name_en)return (ar?invoice.warehouse_name_ar:invoice.warehouse_name_en)||invoice.warehouse_name_ar||invoice.warehouse_name_en||"—";
  const warehouse=warehouses.find(w=>w.id===invoiceWarehouseId(invoice));
  return warehouse?((ar?warehouse.name_ar:warehouse.name_en)||warehouse.name_ar):"—";
 };
 const lineTotalValue=(line:{quantity:string;price:string;discount:string})=>Math.max(0,Math.max(0,Number(line.quantity)||0)*Math.max(0,Number(line.price)||0)-Math.max(0,Number(line.discount)||0));
 const oneStepSubtotal=oneStepLines.reduce((sum,line)=>sum+Math.max(0,Math.max(0,Number(line.quantity)||0)*Math.max(0,Number(line.price)||0)-Math.max(0,Number(line.discount)||0)),0);
 const oneStepHeaderDiscount=Math.max(0,Number(oneStepDraft.header_discount_amount)||0);
 const invoiceNetTotal=Math.max(0,oneStepSubtotal-oneStepHeaderDiscount);
 function toggleInvoiceSort(key:string){if(invoiceSortKey!==key){setInvoiceSortKey(key);setInvoiceSortDirection("desc");}else if(invoiceSortDirection==="desc")setInvoiceSortDirection("asc");else{setInvoiceSortKey("date");setInvoiceSortDirection("desc");}}
 function invoiceSortHeader(label:string,key:string){return <th><button type="button" className={`table-sort-trigger${invoiceSortKey===key?" active":""}`} onClick={()=>toggleInvoiceSort(key)} aria-label={`${label}: ${invoiceSortKey===key?(invoiceSortDirection==="asc"?"ascending":"descending"):"sort"}`}>{label}</button></th>;}
 const invoiceSearchNeedle=invoiceSearch.trim().normalize("NFKC").toLocaleLowerCase();
 const filteredInvoices=invoiceSearchNeedle?invoices.filter(invoice=>invoiceMatchesSearch(invoice,invoiceSearchNeedle)):invoices;
 function invoiceMatchesSearch(invoice:Invoice,needle:string){
  const total=invoiceTotal(invoice.id),paid=settlementAmount(invoice.id,"paid_amount"),returned=settlementAmount(invoice.id,"returned_amount"),outstanding=settlementAmount(invoice.id,"outstanding_amount");
  return [invoice.document_number,shortDocumentNumber(invoice.document_number),formatDate(invoice.document_date),invoice.party_name_ar,invoice.party_name_en,invoiceWarehouseName(invoice),total,total.toLocaleString("en-US",{maximumFractionDigits:2}),paid,paid.toLocaleString("en-US",{maximumFractionDigits:2}),returned,returned.toLocaleString("en-US",{maximumFractionDigits:2}),outstanding,outstanding.toLocaleString("en-US",{maximumFractionDigits:2}),settlementLabel(invoice.id),invoice.status,invoice.payment_status,invoice.status==="posted"?t.posted:invoice.status==="cancelled"?t.cancelled:t.draft,shortJournalNumber(journalNumbers.get(invoice.journal_id||metaByInvoice.get(invoice.id)?.journal_id||"")),originalNote(invoice.notes),invoice.currency_code,currencyLabel(invoice.currency_code,ar)].some(value=>String(value??"").normalize("NFKC").toLocaleLowerCase().includes(needle));
 }
 const filteredPostedCount=postedInvoiceCount;
 async function exportInvoices(){
  if(!supabase)return;
  setLoading(true);
  try{
   const result=await fetchAllRows<any>(buildInvoiceRegisterQuery("document_id,document_number,document_date,status,party_id,currency_code,warehouse_id,journal_id,invoice_total,paid_amount,returned_amount,outstanding_amount,payment_status,party_name_ar,party_name_en"));
   if(result.error)throw result.error;
   const rows=result.data||[];const __jids=[...new Set(rows.map((r:any)=>r.journal_id).filter(Boolean))];const __jrows=__jids.length?await fetchRowsInChunks<any>((chunk)=>(supabase as any).from("journals").select("id,journal_number").in("id",chunk),__jids):{data:[]};const __jmap=new Map((__jrows.data||[]).map((j:any)=>[j.id,j.journal_number]));
   downloadExcelFile("Sales-Invoices-"+localDateString(),["رقم المستند","التاريخ","الطرف","الإجمالي","المدفوع","المرتجع","المتبقي","حالة السداد","العملة","الحالة","رقم القيد"],rows.map((row:any)=>[shortDocumentNumber(row.document_number),formatDate(row.document_date),ar?row.party_name_ar:(row.party_name_en||row.party_name_ar),row.invoice_total,row.paid_amount,row.returned_amount,row.outstanding_amount,row.payment_status==="settled"?t.settled:row.payment_status==="partial"?t.partial:paymentStatusLabel(row.payment_status,ar),row.currency_code,docStatusLabel(row.status,ar,true),shortJournalNumber(__jmap.get(row.journal_id||""))]));
  }catch(e){setError(getDatabaseError(e,language));}finally{setLoading(false);}
 }
  const [lineProductImages,setLineProductImages]=useState<Record<string,string>>({});
 const [lineImageViewer,setLineImageViewer]=useState<AttachmentViewTarget|null>(null);
 useEffect(()=>{ let alive=true; const ids=selectedInvoice?[...new Set(invoiceLines.filter(l=>l.document_id===selectedInvoice.id).map(l=>l.product_id).filter(Boolean))]:[]; if(!ids.length){setLineProductImages({});return;} resolveProductImageUrls(ids).then(m=>{if(alive)setLineProductImages(Object.fromEntries(m));}).catch(()=>{if(alive)setLineProductImages({});}); return ()=>{alive=false;}; },[selectedInvoice,invoiceLines]);
 const selectedInvoicePartyName=selectedInvoice?(()=>{const party=parties.find(p=>p.id===selectedInvoice.party_id);return party?(ar?party.name_ar:(party.name_en||party.name_ar)):"—";})():"";
 const selectedInvoiceDetailLines=selectedInvoice?invoiceLines.filter(line=>line.document_id===selectedInvoice.id).map(line=>{const product=products.find(p=>p.id===line.product_id),variant=product?.variants.find(v=>v.id===line.variant_id);return {...line,productName:product?(ar?product.name_ar:(product.name_en||product.name_ar)):"—",sku:product?.sku||"",variantName:[variant?.size_code,variant?.color_code].filter(Boolean).join(" / "),unitCode:line.unit_code||product?.base_unit||""};}):[];
 useEffect(()=>{setEditOpen(false);},[selectedInvoice?.id,selectedInvoice?.status]);
 const selectedInvoiceIsDirect=selectedInvoice?!metaByInvoice.get(selectedInvoice.id)?.sales_order_id:false;
 const buildSelectedInvoiceDocument=():InvoiceDocumentData|null=>{
  if(!selectedInvoice)return null;
  const party=parties.find(p=>p.id===selectedInvoice.party_id);
  const companyName=(ar?companyInfo.nameAr||companyInfo.nameEn:companyInfo.nameEn||companyInfo.nameAr)||"—";
  const warehouse=warehouses.find(w=>w.id===invoiceWarehouseId(selectedInvoice));
  return {
   kind:"sales",language:ar?"ar":"en",
   companyName,companyAddress:companyInfo.address||undefined,companyTaxNumber:companyInfo.tax||undefined,logoUrl:companyLogoUrl||undefined,
   partyName:selectedInvoicePartyName,partyPhone:party?.phone||undefined,
   documentNumber:selectedInvoice.document_number,documentDateLabel:formatDate(selectedInvoice.document_date),dueDateLabel:selectedInvoice.due_date?formatDate(selectedInvoice.due_date):undefined,notes:originalNote(selectedInvoice.notes)||undefined,
   statusLabel:selectedInvoice.status==="posted"?t.posted:selectedInvoice.status==="cancelled"?t.cancelled:t.draft,
   warehouseName:warehouse?(ar?warehouse.name_ar:(warehouse.name_en||warehouse.name_ar)):undefined,
   currency:selectedInvoice.currency_code,
   lines:selectedInvoiceDetailLines.map(line=>{const quantity=Number(line.quantity)||0,unitPrice=Number(line.unit_price)||0,discount=Number(line.discount_amount)||0;return {name:line.productName,variant:line.variantName||undefined,imageUrl:lineProductImages[line.product_id]||undefined,quantity,unit:line.unitCode||undefined,unitPrice,discount,total:Math.max(0,quantity*unitPrice-discount)};}),
   headerDiscount:Math.max(0,Number(selectedInvoice.header_discount_amount||0)),taxAmount:Math.max(0,Number(selectedInvoice.tax_amount||0)),totalOverride:selectedInvoice.invoice_total!=null?Number(selectedInvoice.invoice_total):undefined,
   ...(selectedInvoice.status==="posted"?{paid:settlementAmount(selectedInvoice.id,"paid_amount"),outstanding:settlementAmount(selectedInvoice.id,"outstanding_amount"),journalSettled:settlementAmount(selectedInvoice.id,"journal_settled_amount"),payments:invoiceVouchers.map(v=>({number:v.docNumber,dateLabel:v.docDate?formatDate(v.docDate):"—",amount:v.amount,statusLabel:docStatusLabel(v.status,ar)}))}:{}),
  };
 };

 // Suggestion only: the warehouse a kind usually lives in (raw→RAW,
 // purchased→PUR, finished→FG or PUR when bought ready-made). Every
 // warehouse stays selectable on sales and purchase invoices alike; this
 // mapping only drives the pre-fill suggestion and the register-post
 // auto-assign when exactly one warehouse matches the lines.
 const allowedWarehouseTypes=(kind:string):string[]=>kind==="raw_material"?["raw_materials"]:kind==="purchased_good"?["purchased_goods"]:kind==="finished_good"?["finished_goods","purchased_goods"]:[];
 function productSearchLabel(product:Product){return ar?product.name_ar:(product.name_en||product.name_ar);}
 function unitName(code:string){const unit=units.find(x=>x.code===code);return unit?(ar?unit.name_ar:unit.name_en):code;}
 function normalizeMatchKey(value:string|null|undefined){return String(value||"").normalize("NFKC").toLocaleLowerCase().replace(/[\u064B-\u065F\u0670]/g,"").replace(/[\s\-_.\/]+/g,"");}
 function exactSourceProductMatch(line:InvoiceLine){const source=normalizeMatchKey(line.legacy_source_item_name);if(!source)return undefined;return products.find(p=>[p.sku,shortDocumentNumber(p.sku),p.barcode,shortDocumentNumber(p.barcode),p.name_ar,p.name_en].some(value=>normalizeMatchKey(value)===source));}
 function draftLineEdit(line:InvoiceLine){
  return draftLineEdits[line.id]||{product_search:(()=>{const p=products.find(x=>x.id===line.product_id);return p?productSearchLabel(p):"";})(),product_id:line.product_id,variant_id:line.variant_id||"",quantity:String(line.quantity),unit_price:String(line.unit_price),discount_amount:String(line.discount_amount),unit_code:line.unit_code||products.find(p=>p.id===line.product_id)?.base_unit||"",conversion_to_base:String(line.conversion_to_base||1)};
 }
 function updateDraftProductSearch(lineId:string,value:string,candidates:Product[]){const match=candidates.find(p=>normalizeMatchKey(productSearchLabel(p))===normalizeMatchKey(value)||normalizeMatchKey(p.sku)===normalizeMatchKey(value));if(match)updateDraftLine(lineId,{product_search:value,product_id:match.id,variant_id:match.variants[0]?.id||"",unit_code:match.base_unit,conversion_to_base:"1"});else updateDraftLine(lineId,{product_search:value,product_id:"",variant_id:"",unit_code:"",conversion_to_base:"1"});}
 function updateDraftLine(id:string,patch:Partial<ReturnType<typeof draftLineEdit>>){
  const line=invoiceLines.find(x=>x.id===id);if(!line)return;
  const current=draftLineEdit(line);setDraftLineEdits(v=>({...v,[id]:{...current,...patch}}));setDirtyLineIds(v=>v.includes(id)?v:[...v,id]);setLineErrors(v=>{const next={...v};delete next[id];return next;});setError("");
 }
 async function saveAllDraftInvoiceLines(){
  if(!supabase||!selectedInvoice||selectedInvoice.status!=="draft"||!canWrite)return;
  const targets=selectedInvoiceDetailLines.filter(line=>dirtyLineIds.includes(line.id));
  const currentWarehouse=invoiceWarehouseId(selectedInvoice);
  const nextWarehouse=draftWarehouse||currentWarehouse;
  const warehouseChanged=!!nextWarehouse&&nextWarehouse!==currentWarehouse;
  const originalDiscount=Math.max(0,Number(selectedInvoice.header_discount_amount||0));
  const nextDiscount=Math.max(0,Number(draftHeaderDiscountAmount)||0);
  const discountChanged=Math.abs(nextDiscount-originalDiscount)>0.000001;
  if(!targets.length&&!warehouseChanged&&!discountChanged){setError("");setNotice(ar?"لا توجد تعديلات لحفظها.":"No changes to save.");return;}
  const reason=draftReason.trim();
  if(!reason){setError(ar?"اكتب سبب التعديل لحفظ التغييرات.":"Enter a reason for the edit to save changes.");return;}
  const invalid=ar?"اختر صنفاً ومقاساً ووحدة صحيحة، وتأكد من الكمية والسعر والخصم.":"Choose a valid item, variant and unit, and check quantity, price and discount.";
  const prepared:{line:InvoiceLine;draft:ReturnType<typeof draftLineEdit>;product:(typeof products)[number];conversion:number}[]=[];
  for(const line of targets){
   const draft=draftLineEdit(line),product=products.find(p=>p.id===draft.product_id);
   if(!product){const message=ar?"اختر صنفاً صحيحاً من دليل الأصناف.":"Select a valid catalog item.";setError(message);setLineErrors(v=>({...v,[line.id]:message}));return;}
   const unit=product.base_unit===draft.unit_code?{conversion_to_base:1}:product.units.find(u=>u.unit_code===draft.unit_code&&u.is_sales_unit);
   if(!unit){const message=ar?"وحدة البيع غير معرفة للصنف المختار.":"The selected sales unit is not configured for this item.";setError(message);setLineErrors(v=>({...v,[line.id]:message}));return;}
   const quantity=Number(draft.quantity),price=Number(draft.unit_price),discount=Number(draft.discount_amount);
   if(!Number.isFinite(quantity)||quantity<=0||!Number.isFinite(price)||price<0||!Number.isFinite(discount)||discount<0||discount>quantity*price){setError(invalid);setLineErrors(v=>({...v,[line.id]:invalid}));return;}
   prepared.push({line,draft,product,conversion:Number(unit.conversion_to_base)||1});
  }
  if(warehouseChanged&&!warehouses.some(w=>w.id===nextWarehouse)){setError(ar?"اختر مخزناً نشطاً من نفس الفرع.":"Choose an active warehouse from this branch.");return;}
  if(discountChanged&&nextDiscount>selectedInvoiceSubtotal){setError(ar?"خصم الفاتورة أكبر من إجمالي البنود بعد خصم البنود.":"Invoice discount exceeds the subtotal after line discounts.");return;}
  setLineSaving("all");setError("");setNotice("");
  const savedIds:string[]=[];
  try{
   for(const item of prepared){
    const {line,draft,product,conversion}=item;
    const {error}=await (supabase as any).rpc("update_draft_invoice_line_with_reason",{p_invoice_id:selectedInvoice.id,p_line_id:line.id,p_product_id:product.id,p_variant_id:draft.variant_id||null,p_quantity:Number(draft.quantity),p_unit_price:Number(draft.unit_price),p_discount_amount:Number(draft.discount_amount),p_unit_code:draft.unit_code,p_conversion_to_base:conversion,p_received_quantity:null,p_accepted_quantity:null,p_rejected_quantity:null,p_reason:reason});
    if(error)throw error;
    savedIds.push(line.id);
    setLineErrors(v=>{const next={...v};delete next[line.id];return next;});
    setDirtyLineIds(v=>v.filter(id=>id!==line.id));
   }
   if(warehouseChanged){
    const {error}=await supabase.rpc("set_sales_invoice_draft_warehouse",{p_invoice_id:selectedInvoice.id,p_warehouse_id:nextWarehouse});
    if(error)throw error;
   }
   if(discountChanged){
    const subtotal=targets.length?selectedInvoiceDetailLines.reduce((sum,line)=>{const d=draftLineEdit(line);return sum+Math.max(0,Math.max(0,Number(d.quantity)||0)*Math.max(0,Number(d.unit_price)||0)-Math.max(0,Number(d.discount_amount)||0));},0):selectedInvoiceSubtotal;
    if(nextDiscount>subtotal){setError(ar?"خصم الفاتورة أكبر من إجمالي البنود بعد خصم البنود.":"Invoice discount exceeds the subtotal after line discounts.");return;}
    const rate=subtotal>0?Math.round(nextDiscount/subtotal*10000)/100:0;
    const {error}=await (supabase as any).rpc("set_invoice_header_discount",{p_invoice_id:selectedInvoice.id,p_amount:nextDiscount,p_rate:rate});
    if(error)throw error;
    setDraftHeaderDiscountAmount(nextDiscount>0?String(nextDiscount):"");
    setDraftHeaderDiscountRate(rate>0?String(rate):"");
   }
   setDetailEditing(false);setDraftReason("");
   setNotice(ar?"تم حفظ جميع التعديلات.":"All changes saved.");
   await load(true);
  }catch(e){const message=getDatabaseError(e,language);setError(message);const last=prepared[savedIds.length];if(last)setLineErrors(v=>({...v,[last.line.id]:message}));}
  finally{setLineSaving("");}
 }
 const selectedInvoiceSubtotal=selectedInvoice?selectedInvoiceDetailLines.reduce((sum,line)=>{const draft=draftLineEdit(line);return sum+Math.max(0,(Math.max(0,Number(draft.quantity)||0)*Math.max(0,Number(draft.unit_price)||0))-Math.max(0,Number(draft.discount_amount)||0));},0):0;
 const selectedInvoiceHeaderDiscount=selectedInvoice?Math.max(0,Number((selectedInvoice.status==="draft"?draftHeaderDiscountAmount||"0":selectedInvoice.header_discount_amount)||0)):0;
 const selectedInvoiceDraftTotal=Math.max(0,selectedInvoiceSubtotal-selectedInvoiceHeaderDiscount);
 const selectedInvoiceLineDiscount=selectedInvoiceDetailLines.reduce((sum,line)=>sum+Math.max(0,Number(line.discount_amount)||0),0);
 const selectedInvoiceGrossLines=selectedInvoiceSubtotal+selectedInvoiceLineDiscount;
 // Exactly one eligible warehouse across these lines (e.g. Manager-imported
 // drafts with one warehouse per type): pre-select it — the only valid
 // choice; the select stays editable. Finished-goods lines keep both FG and
 // PUR options so the user picks where the stock actually is.
 const selectedInvoiceOnlyEligibleWarehouse=(()=>{const lineTypes=selectedInvoiceDetailLines.map(line=>{const draft=draftLineEdit(line),product=products.find(p=>p.id===draft.product_id);return allowedWarehouseTypes(product?.product_kind||"");});if(!lineTypes.length||lineTypes.some(types=>!types.length))return null;const eligibleTypes=lineTypes.reduce((a,types)=>a.filter(x=>types.includes(x)));if(!eligibleTypes.length)return null;const options=warehouses.filter(w=>eligibleTypes.includes(w.warehouse_type));return options.length===1?options[0]:null;})();
 useEffect(()=>{
  if(!selectedInvoice||selectedInvoice.status!=="draft"||draftWarehouse||invoiceWarehouseId(selectedInvoice))return;
  if(selectedInvoiceOnlyEligibleWarehouse)setDraftWarehouse(selectedInvoiceOnlyEligibleWarehouse.id);
 },[selectedInvoice?.id,selectedInvoiceOnlyEligibleWarehouse,draftWarehouse]);
 function resetDraftSaleEdits(invoice:Invoice,lines:InvoiceLine[]){
  setDraftWarehouse(invoiceWarehouseId(invoice));
  setDraftHeaderDiscountAmount(Number(invoice.header_discount_amount||0)>0?String(invoice.header_discount_amount):"");setDraftHeaderDiscountRate("");
  setDirtyLineIds([]);
  setDraftLineEdits(Object.fromEntries(lines.map(line=>[line.id,{product_search:(()=>{const p=products.find(x=>x.id===line.product_id);return p?productSearchLabel(p):"";})(),product_id:line.product_id,variant_id:line.variant_id||"",quantity:String(line.quantity),unit_price:String(line.unit_price),discount_amount:String(line.discount_amount),unit_code:line.unit_code||products.find(p=>p.id===line.product_id)?.base_unit||"",conversion_to_base:String(line.conversion_to_base||1)}])));
  setLineErrors({});
  setDraftReason("");
  setDetailEditing(false);
 }
 function openInvoiceDetailsNow(invoice:Invoice,lines:InvoiceLine[]){
  resetDraftSaleEdits(invoice,lines);
  setError("");setNotice("");setSelectedInvoice(invoice);
 }
 // Opening a row fetches only that invoice's lines/meta/settlement (once per
 // open); the modal appears as soon as its detail is ready so print/share/edit
 // can never run against a half-loaded invoice.
 async function openInvoiceDetails(invoice:Invoice){
  const token=++openTokenRef.current;
  let lines=invoiceLines.filter(line=>line.document_id===invoice.id);
  const [detail,taxAmount]=await Promise.all([
   !lines.length&&!detailLoadedIds.current.has(invoice.id)?loadInvoiceDetail(invoice.id):Promise.resolve(null),
   invoice.tax_amount==null&&supabase?(supabase as any).from("documents").select("tax_amount").eq("id",invoice.id).maybeSingle().then((result:any)=>result.data?.tax_amount??null):Promise.resolve(null),
  ]);
  if(detail)lines=detail.lines;
  if(token!==openTokenRef.current)return;
  openInvoiceDetailsNow(taxAmount!=null?{...invoice,tax_amount:Number(taxAmount)}:invoice,lines);
 }
 useEffect(()=>{
  if(!initialDocumentId)return;
  const invoice=invoices.find(item=>item.id===initialDocumentId);
  if(!invoice)return;
  void openInvoiceDetails(invoice).then(()=>onDocumentOpened?.());
 },[initialDocumentId,invoices.length]);

 async function create(e:FormEvent<HTMLFormElement>){
  e.preventDefault();if(!supabase||!canWrite)return;
  
  
   const rawLines=oneStepLines.map(line=>{const product=products.find(p=>p.id===line.product_id);return {product_id:line.product_id,variant_id:line.variant_id||null,quantity:Number(line.quantity),unit_price:Number(line.price),discount_amount:Number(line.discount),unit_code:line.unit_code||product?.base_unit||"",conversion_to_base:Number(line.conversion_to_base||1)};} );
   let linePayload=rawLines;
   if(oneStepDraft.warehouse_id){
    try{
     const expanded=await expandLinesByColorPolicy({lines:rawLines,warehouseId:oneStepDraft.warehouse_id,context:"sales",
      productIdOf:line=>line.product_id,variantIdOf:line=>line.variant_id,quantityOf:line=>line.quantity,
      withColor:(line,variantId,quantity)=>({...line,variant_id:variantId,quantity}),
      hasColors:productId=>!!products.find(p=>p.id===productId)?.has_colors});
     linePayload=expanded.lines;
     if(expanded.expanded.length)setNotice(ar?`تم توزيع الكمية على الألوان: ${expanded.expanded.map(item=>`${item.colorName} ${item.quantity}`).join(" · ")}`:`Quantity allocated across colours: ${expanded.expanded.map(item=>`${item.colorName} ${item.quantity}`).join(" · ")}`);
    }catch(caught){setError(getDatabaseError(caught,ar?"ar":"en"));return;}
   }
   if(!oneStepDraft.party_id||!oneStepDraft.warehouse_id||!linePayload.length||linePayload.some(line=>!line.product_id||(!!products.find(p=>p.id===line.product_id)?.variants.length&&!line.variant_id)||!Number.isFinite(line.quantity)||line.quantity<=0||!Number.isFinite(line.unit_price)||line.unit_price<0||!Number.isFinite(line.discount_amount)||line.discount_amount<0||line.discount_amount>line.quantity*line.unit_price||!line.unit_code||!Number.isFinite(line.conversion_to_base)||line.conversion_to_base<=0)||!oneStepDraft.currency_code||(oneStepDraft.currency_code&&oneStepDraft.currency_code!==baseCurrency&&(!Number.isFinite(Number(oneStepDraft.exchange_rate))||Number(oneStepDraft.exchange_rate)<=0))||!oneStepDate){setError(t.required);return;}
   if(!Number.isFinite(oneStepHeaderDiscount)||oneStepHeaderDiscount<0||oneStepHeaderDiscount>=oneStepSubtotal){setError(ar?"خصم الفاتورة يجب أن يكون أقل من إجمالي البنود بعد خصم البنود.":"Invoice discount must be less than the subtotal after line discounts.");return;}
   setSaving(true);setError("");setNotice("");
   try{
    const scope=await getErpScope();
    const number=await nextDocumentNumber("SA");
    const args={p_organization_id:scope.organizationId,p_branch_id:scope.branchId,p_party_id:oneStepDraft.party_id,p_warehouse_id:oneStepDraft.warehouse_id,p_invoice_number:number,p_invoice_date:oneStepDate||localDateString(),p_currency_code:oneStepDraft.currency_code,p_exchange_rate:oneStepDraft.currency_code===baseCurrency?1:Number(oneStepDraft.exchange_rate),p_lines:linePayload as Json,p_auto_stock_effect:oneStepDraft.auto_stock_effect,p_header_discount_amount:oneStepHeaderDiscount};
    let {error}=await (supabase as any).rpc("create_sales_invoice_one_step_with_notes",{...args,p_notes:oneStepNotes.trim()||null});
    if(error&&/function|schema cache|does not exist|could not find/i.test(String(error.message||""))){({error}=await (supabase as any).rpc("create_sales_invoice_one_step",args));}
    if(error)throw error;setShow(false);setNotice(oneStepDraft.auto_stock_effect?t.oneStepPosted:t.oneStepDraftSaved);await load(true);
   }catch(e){setError(invoiceActionError(e));}finally{setSaving(false);}
   return;
  }
  function invoiceActionError(e:unknown){const message=e&&typeof e==="object"&&"message" in e?String((e as {message?:unknown}).message??""):String(e??"");if(message.includes("Credit limit exceeded"))return ar?"لا يمكن ترحيل الفاتورة لأن مديونية العميل الحالية مضافاً إليها هذه الفاتورة ستتجاوز حد الائتمان المسجل. راجع حد الائتمان أو حصّل جزءاً من المستحقات أولاً.":message;return getDatabaseError(e,language);}
 async function assignOnlyEligibleWarehouse(id:string,existingWarehouse:string|null,lines:InvoiceLine[]):Promise<string|null>{
   if(!supabase||existingWarehouse)return existingWarehouse;
   if(lines.some(l=>l.product_id&&!products.find(p=>p.id===l.product_id)))return null;
   const lineTypes=lines.map(l=>allowedWarehouseTypes(products.find(p=>p.id===l.product_id)?.product_kind||""));
   if(!lineTypes.length||lineTypes.some(types=>!types.length))return null;
   const eligibleTypes=lineTypes.reduce((a,types)=>a.filter(x=>types.includes(x)));
   if(!eligibleTypes.length)return null;
   const options=warehouses.filter(w=>eligibleTypes.includes(w.warehouse_type));
   if(options.length!==1)return null;
   const {error}=await supabase.rpc("set_sales_invoice_draft_warehouse",{p_invoice_id:id,p_warehouse_id:options[0].id});
   if(error)throw error;
   return options[0].id;
  }
 async function post(id:string){if(!canWrite)return;
  if(!supabase)return;setPosting(id);setError("");setNotice("");
  try{
   // Same contract as purchases: persist a warehouse picked in the open
   // detail before posting, and stop with a clear instruction when the
   // draft has no warehouse at all instead of failing inside the RPC.
   // The register row already carries warehouse_id; lines are fetched only
   // when a draft without a warehouse must have one inferred from its lines.
   const pickedWarehouse=selectedInvoice?.id===id?draftWarehouse:"";
   let existingWarehouse=metaByInvoice.get(id)?.warehouse_id||invoiceById.get(id)?.warehouse_id||null;
   let lines=invoiceLines.filter(l=>l.document_id===id);
   if(!pickedWarehouse&&!existingWarehouse&&!lines.length){
    const detail=await fetchInvoiceDetail(id);
    lines=detail.lines;
    if(detail.meta?.warehouse_id)existingWarehouse=detail.meta.warehouse_id;
   }
   if(pickedWarehouse&&pickedWarehouse!==existingWarehouse){
    const {error:warehouseError}=await supabase.rpc("set_sales_invoice_draft_warehouse",{p_invoice_id:id,p_warehouse_id:pickedWarehouse});
    if(warehouseError)throw warehouseError;
   }
   const effectiveWarehouse=pickedWarehouse||await assignOnlyEligibleWarehouse(id,existingWarehouse,lines);
   if(!effectiveWarehouse){setError(ar?"اختر مخزن الصرف من قائمة «المخزن» في تفاصيل الفاتورة أولاً، ثم رحّل الفاتورة.":"Choose the issue warehouse in the invoice details first, then post the invoice.");return;}
   const {error}=await supabase.rpc("post_sales_invoice",{p_invoice_id:id});if(error)throw error;if(selectedInvoice?.id===id)setSelectedInvoice(v=>v?{...v,status:"posted"}:v);setNotice(t.postedMsg);await load(true);}
  catch(e){setError(invoiceActionError(e));}finally{setPosting("");}
 }
 async function cancel(id:string){if(!canWrite)return;
  if(!supabase)return;setCancelling(id);setError("");setNotice("");
  try{const {error}=await supabase.rpc("cancel_sales_invoice",{p_invoice_id:id});if(error)throw error;setNotice(t.cancelledMsg);await load(true);}
  catch(e){setError(getDatabaseError(e,language));}finally{setCancelling("");}
 }

 async function restoreCancelledDraft(id:string){
   if(!canWrite||!supabase)return;
   setRestoring(id);setError("");setNotice("");
   try{
    const {error}=await (supabase as any).rpc("restore_cancelled_sales_invoice_draft",{p_invoice_id:id});
    if(error)throw error;
    setNotice(ar?"تمت استعادة المسودة بأمان.":"Draft safely restored.");
    await load(true);
   }catch(e){setError(getDatabaseError(e,language));}
   finally{setRestoring("");}
  }
  useEffect(()=>{
  if(!selectedInvoice||!supabase||selectedInvoice.status!=="posted"){setCogs(null);return;}
  let cancelled=false;
  void (async()=>{
   const {data}=await fetchAllRows<any>((supabase as any).from("stock_movements").select("quantity_out,quantity_in,unit_cost,movement_type").eq("source_document_id",selectedInvoice.id));
   if(cancelled)return;
   const issued=((data||[]) as any[]).filter(row=>Number(row.quantity_out)>0);
   setCogs({total:issued.reduce((sum,row)=>sum+Number(row.quantity_out)*Number(row.unit_cost||0),0),
            zeroCostUnits:issued.filter(row=>Number(row.unit_cost||0)<=0).reduce((sum,row)=>sum+Number(row.quantity_out),0),
            units:issued.reduce((sum,row)=>sum+Number(row.quantity_out),0)});
  })();
  return ()=>{cancelled=true;};
 },[selectedInvoice?.id,selectedInvoice?.status]);
 useEffect(()=>{
  if(!editOpen||!selectedInvoice||!supabase){setEditHistory([]);return;}
  let cancelled=false;
  void (async()=>{
   const {data}=await (supabase as any).from("audit_log").select("action,created_at,after_data").eq("entity_id",selectedInvoice.id).order("created_at",{ascending:false}).limit(8);
   if(cancelled)return;
   setEditHistory(((data||[]) as any[]).map(row=>({action:String(row.action||""),created_at:String(row.created_at||""),reason:row.after_data?.reason?String(row.after_data.reason):null})));
  })();
  return ()=>{cancelled=true;};
 },[editOpen,selectedInvoice?.id]);
 function openPostedInvoiceEditor(){
  if(!selectedInvoice||selectedInvoice.status!=="posted"||!canWrite)return;
  setEditLines(selectedInvoiceDetailLines.map(line=>({id:line.id,quantity:String(line.quantity),unit_price:String(line.unit_price),discount_amount:String(line.discount_amount)})));
  setEditHeaderDiscount(String(selectedInvoice.header_discount_amount||0));setEditDocumentDate(selectedInvoice.document_date||"");setEditDueDate(selectedInvoice.due_date||"");setEditNotes(selectedInvoice.notes||"");
  setEditPartyId(selectedInvoice.party_id||"");setEditWarehouseId(invoiceWarehouseId(selectedInvoice));
  setEditReason("");setError("");setEditOpen(true);
 }
 async function savePostedInvoiceEdit(e:FormEvent<HTMLFormElement>){
  e.preventDefault();if(!supabase||!selectedInvoice||!canWrite)return;
  if(!editReason.trim()||!editLines.length||!Number.isFinite(Number(editHeaderDiscount))||Number(editHeaderDiscount)<0||(editDueDate&&editDocumentDate&&editDueDate<editDocumentDate)||editLines.some(line=>!Number.isFinite(Number(line.quantity))||Number(line.quantity)<=0||!Number.isFinite(Number(line.unit_price))||Number(line.unit_price)<0||!Number.isFinite(Number(line.discount_amount))||Number(line.discount_amount)<0||Number(line.discount_amount)>Number(line.quantity)*Number(line.unit_price))){setError(t.required);return;}
  setEditSaving(true);setError("");setNotice("");
  try{
   // A note or due-date change moves no money: it must not post a reversal.
   const normValue=(value:unknown)=>Number(value||0).toFixed(4);
   const originalLines=selectedInvoiceDetailLines.map(line=>({id:line.id,q:normValue(line.quantity),p:normValue(line.unit_price),d:normValue(line.discount_amount)}));
   const currentLines=editLines.map(line=>({id:line.id,q:normValue(line.quantity),p:normValue(line.unit_price),d:normValue(line.discount_amount)}));
   const linesChanged=originalLines.length!==currentLines.length||originalLines.some((line,index)=>line.id!==currentLines[index]?.id||line.q!==currentLines[index]?.q||line.p!==currentLines[index]?.p||line.d!==currentLines[index]?.d);
   const headerChanged=normValue(editHeaderDiscount)!==normValue(selectedInvoice.header_discount_amount);
   const dateChanged=(editDocumentDate||"")!==(selectedInvoice.document_date||"");
   if(!linesChanged&&!headerChanged&&!dateChanged){
    const {error:detailsError}=await (supabase as any).rpc("edit_posted_sales_invoice_details",{p_invoice_id:selectedInvoice.id,p_due_date:editDueDate||null,p_notes:editNotes,p_reason:editReason.trim()});
    if(detailsError)throw detailsError;
   }else{
    const {error}=await (supabase as any).rpc("edit_posted_sales_invoice",{p_invoice_id:selectedInvoice.id,p_lines:editLines.map(line=>({id:line.id,quantity:Number(line.quantity),unit_price:Number(line.unit_price),discount_amount:Number(line.discount_amount)})),p_reason:editReason.trim(),p_header_discount:Number(editHeaderDiscount||0),p_document_date:editDocumentDate||null,p_due_date:editDueDate||null,p_notes:editNotes});
    if(error)throw error;
   }
   const curParty=selectedInvoice.party_id||"",curWarehouse=invoiceWarehouseId(selectedInvoice);
   if((editPartyId&&editPartyId!==curParty)||(editWarehouseId&&editWarehouseId!==curWarehouse)){
    const {error:dimError}=await (supabase as any).rpc("edit_posted_sales_invoice_party_warehouse",{p_invoice_id:selectedInvoice.id,p_party_id:editPartyId&&editPartyId!==curParty?editPartyId:null,p_warehouse_id:editWarehouseId&&editWarehouseId!==curWarehouse?editWarehouseId:null,p_reason:editReason.trim()});
    if(dimError)throw dimError;
   }
   setEditOpen(false);
    setNotice(t.edited);await load(true);
  }catch(e){setError(invoiceActionError(e));}
  finally{setEditSaving(false);}
 }

 async function shareInvoicePdf(format: ShareDocumentFormat = "pdf"){
  const documentData=buildSelectedInvoiceDocument();
  if(!documentData||!selectedInvoice)return;
  setPdfBusy(true);setError("");
  try{
   const result=await shareInvoiceDocument(documentData, format);
   if(result==="shared")setNotice((ar?"تم فتح خيارات مشاركة المستند.":"Document sharing options opened."));
   else if(result==="downloaded")setNotice((ar?"تم تنزيل المستند على جهازك.":"Document downloaded to your device."));
   else if(result==="printed")setNotice(ar?"تم فتح مستند الطباعة — احفظه بصيغة PDF.":"Print document opened — save it as PDF.");
  }catch(error){setError(getDatabaseError(error,language));}
  finally{setPdfBusy(false);}
 }

 // Dashboard shortcut: same action as this page's own "New Invoice" button.
 function openNewInvoice(){
  setError("");setNotice("");setOneStepDate(localDateString());setBarcodeInput("");
  setOneStepDraft({party_id:"",warehouse_id:"",currency_code:baseCurrency,exchange_rate:"1",auto_stock_effect:readInvoicePostImmediately(true),header_discount_rate:"",header_discount_amount:""});
  setOneStepNotes("");
  setOneStepLines([{id:crypto.randomUUID(),product_id:"",product_search:"",variant_id:"",quantity:"",price:"",discount:"",unit_code:"",conversion_to_base:"1"}]);
  currencyDefaultRef.current=baseCurrency;
  setShow(true);
 }
 async function closeNewInvoice(){
  if(saving)return;
  const dirty=Boolean(oneStepDraft.party_id||oneStepDraft.warehouse_id||oneStepDraft.header_discount_rate||oneStepDraft.header_discount_amount||oneStepNotes||barcodeInput||oneStepLines.some(line=>line.product_id||line.quantity||line.price||line.discount));
  if(!(await confirmDiscard(dirty,ar)))return;
  setShow(false);
 }
 useCreateIntent("newSalesInvoice", () => { if (!isActive) return false; if (!canWrite) return; openNewInvoice(); });
 return <section>
  <div className="module-toolbar"><div><h2>{t.title}</h2><p>{t.subtitle}</p></div></div>
  {notice&&<div className="auth-message success">{notice}</div>}{error&&<div className="auth-message error" role="alert">{error}</div>}
  <div className="catalog-filters register-filters"><input value={invoiceSearch} onChange={e=>setInvoiceSearch(e.target.value)} placeholder={t.searchInvoices} aria-label={t.searchInvoices}/><select value={invoiceStatus} onChange={e=>setInvoiceStatus(e.target.value as typeof invoiceStatus)} aria-label={t.status}><option value="all">{t.allStatuses}</option><option value="draft">{t.draft}</option><option value="posted">{t.posted}</option><option value="cancelled">{t.cancelled}</option></select><button type="button" className={`catalog-button advanced-filters-toggle${showAdvancedFilters?" selected":""}`} aria-expanded={showAdvancedFilters} onClick={()=>setShowAdvancedFilters(v=>!v)}><SlidersHorizontal size={15}/>{ar?"فلاتر متقدمة":"Advanced filters"}{[invoiceParty,invoiceCurrency,invoiceWarehouse,invoiceMin,invoiceMax].filter(Boolean).length>0&&<span className="advanced-filter-count">{[invoiceParty,invoiceCurrency,invoiceWarehouse,invoiceMin,invoiceMax].filter(Boolean).length}</span>}</button><div className="register-filter-actions">{canWrite&&<button className="catalog-button primary" onClick={openNewInvoice} disabled={!currencies.length} title={!currencies.length?(ar?"جارٍ تحميل العملات…":"Loading currencies…"):undefined}><Plus size={15}/>{t.new}</button>}</div></div>{showAdvancedFilters&&<div className="advanced-filters-panel"><SearchSelect value={invoiceParty} onChange={setInvoiceParty} ariaLabel={ar?"الطرف":"Party"} placeholder={ar?"الطرف — اكتب للبحث (فارغ = الكل)":"Party — type to search (empty = all)"} options={parties.map(p=>({id:p.id,name:ar?p.name_ar:(p.name_en||p.name_ar),searchText:`${p.name_ar} ${p.name_en||""}`,meta:partyBalanceLabel(partyBalances.get(p.id),baseCurrency,ar,p.party_kind)}))}/><PlaceholderSelect value={invoiceCurrency} hint={ar?"كل العملات":"All currencies"} label={ar?"العملة":"Currency"} onChange={e=>setInvoiceCurrency(e.target.value)}>{currencies.map(c=><option key={c.code} value={c.code}>{ar?c.name_ar:c.name_en}</option>)}</PlaceholderSelect><SearchSelect value={invoiceWarehouse} onChange={setInvoiceWarehouse} ariaLabel={ar?"المخزن":"Warehouse"} placeholder={ar?"المخزن — اكتب للبحث (فارغ = الكل)":"Warehouse — type to search (empty = all)"} options={warehouses.map(w=>({id:w.id,name:ar?w.name_ar:w.name_en,searchText:`${w.name_ar} ${w.name_en||""}`}))}/><label className="advanced-filter-field"><span>{ar?"أقل مبلغ":"Min amount"}</span><input type="number" min="0" value={invoiceMin} onChange={e=>setInvoiceMin(e.target.value)} aria-label={ar?"أقل مبلغ":"Minimum amount"}/></label><label className="advanced-filter-field"><span>{ar?"أقصى مبلغ":"Max amount"}</span><input type="number" min="0" value={invoiceMax} onChange={e=>setInvoiceMax(e.target.value)} aria-label={ar?"أقصى مبلغ":"Maximum amount"}/></label></div>}<DateRangeFilter language={language} onChange={(from,to)=>setDateRange({from,to})} key={dateFilterResetKey} hideClear onExport={exportInvoices} clearAllLabel={ar?"مسح الفلاتر":"Clear filters"} onClearAll={()=>{setInvoiceSearch("");setInvoiceStatus("all");setInvoiceParty("");setInvoiceCurrency("");setInvoiceWarehouse("");setInvoiceMin("");setInvoiceMax("");setDateRange({from:"",to:""});setDateFilterResetKey((key)=>key+1);}}/><div className="catalog-summary register-summary"><article><span>{t.invoiceCount}</span><strong>{loading?"—":invoiceTotalCount}</strong></article><article><span>{t.postedCount}</span><strong>{loading?"—":filteredPostedCount}</strong></article><article><span>{t.draftCount}</span><strong>{loading?"—":draftInvoiceCount}</strong></article></div><div className="panel catalog-table-panel"><div className="table-wrap"><table className="invoice-register-table"><thead><tr>{invoiceSortHeader(t.number,"number")}{invoiceSortHeader(t.date,"date")}{invoiceSortHeader(ar?"العميل":"Customer","customer")}{invoiceSortHeader(ar?"المخزن":"Warehouse","warehouse")}{invoiceSortHeader(t.total,"total")}{invoiceSortHeader(t.paid,"paid")}{invoiceSortHeader(t.returned,"returned")}{invoiceSortHeader(t.outstanding,"outstanding")}{invoiceSortHeader(t.paymentStatus,"payment")}{invoiceSortHeader(t.status,"status")}{invoiceSortHeader(t.journal,"journal")}{invoiceSortHeader(ar?"ملاحظات":"Notes","notes")}<th>{t.actions}</th></tr></thead><tbody>{filteredInvoices.map(i=><tr key={i.id} className="clickable-document-row" onClick={()=>void openInvoiceDetails(i)} tabIndex={0} onKeyDown={e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();void openInvoiceDetails(i);}}}><td className="document-number">{shortDocumentNumber(i.document_number)}</td><td>{formatDate(i.document_date)}</td><td className="register-party">{((ar?i.party_name_ar:i.party_name_en||i.party_name_ar)||"—")}</td><td>{invoiceWarehouseName(i)}</td><td className={((invoiceTotal(i.id))<0?"negative-value":"")}>{invoiceTotal(i.id).toLocaleString("en-US",{maximumFractionDigits:2})}{"\u00A0"}{currencyLabel(i.currency_code,ar)}</td><td>{i.status==="posted"?<>{settlementAmount(i.id,"paid_amount").toLocaleString("en-US",{maximumFractionDigits:2})}{"\u00A0"}{currencyLabel(i.currency_code,ar)}</>:"—"}</td><td>{i.status==="posted"?<>{settlementAmount(i.id,"returned_amount").toLocaleString("en-US",{maximumFractionDigits:2})}{"\u00A0"}{currencyLabel(i.currency_code,ar)}</>:"—"}</td><td>{i.status==="posted"?<>{settlementAmount(i.id,"outstanding_amount").toLocaleString("en-US",{maximumFractionDigits:2})}{"\u00A0"}{currencyLabel(i.currency_code,ar)}</>:"—"}</td><td>{settlementLabel(i.id)}</td><td><span className={"status "+(i.status==="posted"?"status-completed":"status-open")}>{i.status==="posted"?t.posted:i.status==="cancelled"?t.cancelled:t.draft}</span></td><td>{shortJournalNumber(journalNumbers.get(i.journal_id||metaByInvoice.get(i.id)?.journal_id||""))||"—"}</td><td className="register-notes" data-label={ar?"ملاحظات":"Notes"}>{originalNote(i.notes)}</td><td>{i.status==="draft"&&canWrite?<div className="catalog-actions"><button className="catalog-button primary" disabled={posting===i.id||cancelling===i.id} onClick={e=>{e.stopPropagation();void post(i.id);}} title={posting===i.id?t.posting:t.post} aria-label={posting===i.id?t.posting:t.post}><CheckCircle2 size={15}/>{posting===i.id?t.posting:t.post}</button><button className="catalog-button" disabled={posting===i.id||cancelling===i.id} onClick={e=>{e.stopPropagation();void cancel(i.id);}} title={cancelling===i.id?t.cancelling:t.cancel} aria-label={cancelling===i.id?t.cancelling:t.cancel}><XCircle size={15}/>{cancelling===i.id?t.cancelling:t.cancel}</button></div>:i.status==="cancelled"&&canWrite?<button className="catalog-button" disabled={restoring===i.id} onClick={e=>{e.stopPropagation();void restoreCancelledDraft(i.id);}} title={restoring===i.id?t.restoring:t.restore} aria-label={restoring===i.id?t.restoring:t.restore}><RotateCcw size={15}/>{restoring===i.id?t.restoring:t.restore}</button>:"—"}</td></tr>)}</tbody><tfoot><tr><th>{ar?"الإجمالي":"Total"}: {filteredInvoices.length}</th><th/><th/><th/><th className={filteredInvoices.reduce((s,i)=>s+invoiceTotal(i.id),0)<0?"negative-value":""}>{new Set(filteredInvoices.map(i=>i.currency_code)).size<=1?filteredInvoices.reduce((s,i)=>s+invoiceTotal(i.id),0).toLocaleString("en-US",{maximumFractionDigits:2})+ "\u00A0" + currencyLabel(filteredInvoices[0]?.currency_code||"",ar):"—"}</th><th className={filteredInvoices.filter(i=>i.status==="posted").reduce((s,i)=>s+settlementAmount(i.id,"paid_amount"),0)<0?"negative-value":""}>{new Set(filteredInvoices.map(i=>i.currency_code)).size<=1?filteredInvoices.filter(i=>i.status==="posted").reduce((s,i)=>s+settlementAmount(i.id,"paid_amount"),0).toLocaleString("en-US",{maximumFractionDigits:2})+ "\u00A0" + currencyLabel(filteredInvoices[0]?.currency_code||"",ar):"—"}</th><th className={filteredInvoices.filter(i=>i.status==="posted").reduce((s,i)=>s+settlementAmount(i.id,"returned_amount"),0)<0?"negative-value":""}>{new Set(filteredInvoices.map(i=>i.currency_code)).size<=1?filteredInvoices.filter(i=>i.status==="posted").reduce((s,i)=>s+settlementAmount(i.id,"returned_amount"),0).toLocaleString("en-US",{maximumFractionDigits:2})+ "\u00A0" + currencyLabel(filteredInvoices[0]?.currency_code||"",ar):"—"}</th><th className={filteredInvoices.filter(i=>i.status==="posted").reduce((s,i)=>s+settlementAmount(i.id,"outstanding_amount"),0)<0?"negative-value":""}>{new Set(filteredInvoices.map(i=>i.currency_code)).size<=1?filteredInvoices.filter(i=>i.status==="posted").reduce((s,i)=>s+settlementAmount(i.id,"outstanding_amount"),0).toLocaleString("en-US",{maximumFractionDigits:2})+ "\u00A0" + currencyLabel(filteredInvoices[0]?.currency_code||"",ar):"—"}</th><th/><th/><th/><th/><th/></tr></tfoot></table>{loading&&<div className="empty-state">{t.loading}</div>}{!loading&&!filteredInvoices.length&&<div className="empty-state">{t.empty}</div>}</div></div><div className="catalog-actions list-pagination"><span>{ar?"صفحة":"Page"} {invoicePage+1} / {Math.max(1,Math.ceil(invoiceTotalCount/invoicePageSize))} · {invoiceTotalCount}</span><div className="catalog-actions"><button type="button" className="catalog-button" disabled={invoicePage===0||loading} onClick={()=>setInvoicePage(p=>Math.max(0,p-1))}>{ar?"السابق":"Previous"}</button><button type="button" className="catalog-button" disabled={(invoicePage+1)*invoicePageSize>=invoiceTotalCount||loading} onClick={()=>setInvoicePage(p=>p+1)}>{ar?"التالي":"Next"}</button></div></div>
  {setupMissing&&<div className="notice"><span className="notice-dot"/>{t.setup}</div>}
  {selectedInvoice&&<div className="modal-backdrop document-detail-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget)setSelectedInvoice(null);}}><div ref={invoicePdfRef} className="catalog-modal wide document-detail-modal invoice-print-modal" role="dialog" aria-modal="true"><div className="company-print-header">{companyLogoUrl&&<img src={companyLogoUrl} alt={ar?"شعار الشركة":"Company logo"}/>}</div><div className="document-detail-heading"><div><span className="eyebrow">{ar?"تفاصيل الفاتورة":"Invoice details"}</span><h2>{shortDocumentNumber(selectedInvoice.document_number)}</h2><p>{formatDate(selectedInvoice.document_date)}</p></div><div className="catalog-actions">{canWrite&&!editOpen&&!detailEditing&&(selectedInvoice.status==="draft"||selectedInvoice.status==="posted")&&<button type="button" className="catalog-button" onClick={()=>{if(selectedInvoice.status==="posted"){openPostedInvoiceEditor();}else{resetDraftSaleEdits(selectedInvoice,selectedInvoiceDetailLines);setDraftReason("");setDetailEditing(true);}}}><Pencil size={15}/>{ar?"تعديل":"Edit"}</button>}<button className="catalog-button invoice-print-actions icon-only-action" onClick={()=>{setSelectedInvoice(null);setEditOpen(false);setDetailEditing(false);}} title={ar?"إغلاق":"Close"} aria-label={ar?"إغلاق":"Close"}><X size={17}/></button></div></div><div className="document-detail-meta"><div><small>{t.date}</small><strong>{formatDate(selectedInvoice.document_date)}</strong></div><div><small>{ar?"تاريخ الاستحقاق":"Due date"}</small><strong>{selectedInvoice.due_date?formatDate(selectedInvoice.due_date):"—"}</strong></div><div><small>{t.party}</small><strong>{selectedInvoicePartyName}</strong></div><div><small>{t.status}</small><strong>{selectedInvoice.status==="posted"?t.posted:selectedInvoice.status==="cancelled"?t.cancelled:t.draft}</strong></div>{selectedInvoiceHeaderDiscount>0&&<div><small>{ar?"خصم الفاتورة":"Invoice Discount"}</small><strong>{selectedInvoiceHeaderDiscount.toLocaleString("en-US")}{"\u00A0"}{currencyLabel(selectedInvoice.currency_code,ar)}</strong></div>}<div><small>{t.number}</small><strong>{shortDocumentNumber(selectedInvoice.document_number)}</strong></div></div>{selectedInvoice.status==="posted"&&<div className="document-detail-meta"><div><small>{ar?"إجمالي البنود":"Lines total"}</small><strong>{selectedInvoiceGrossLines.toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:2})}</strong></div><div><small>{ar?"خصم البنود":"Line discounts"}</small><strong>{selectedInvoiceLineDiscount.toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:2})}</strong></div><div><small>{ar?"خصم الفاتورة":"Invoice discount"}</small><strong>{selectedInvoiceHeaderDiscount.toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:2})}</strong></div><div><small>{ar?"الصافي قبل الضريبة":"Net before tax"}</small><strong>{Math.max(0,selectedInvoiceSubtotal-selectedInvoiceHeaderDiscount).toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:2})}</strong></div><div><small>{ar?"تكلفة المبيعات المسجلة":"Recorded cost of sales"}</small><strong className={cogs&&cogs.zeroCostUnits>0?"negative-value":""}>{cogs?cogs.total.toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:2}):"—"}</strong></div>{cogs&&cogs.zeroCostUnits>0&&<div className="full"><small>{ar?"تنبيه":"Warning"}</small><strong>{ar?`${cogs.zeroCostUnits.toLocaleString("en-US")} وحدة صُرفت بتكلفة صفر لأنها بلا سعر شراء — أدخل سعرها من فاتورة شراء أو تسوية تكلفة لتظهر تكلفة المبيعات صحيحة.`:`${cogs.zeroCostUnits} issued units carry zero cost because they have no purchase price — record a purchase invoice or cost adjustment so cost of sales is correct.`}</strong></div>}</div>}{originalNote(selectedInvoice.notes)&&<div className="document-detail-meta"><div className="full"><small>{ar?"ملاحظات":"Notes"}</small><strong>{originalNote(selectedInvoice.notes)}</strong></div></div>}{selectedInvoice.status==="draft"&&canWrite&&detailEditing&&<div className="document-detail-meta"><div className="full"><small>{t.warehouse}</small><div className="catalog-actions"><PlaceholderSelect value={draftWarehouse||invoiceWarehouseId(selectedInvoice)} hint={ar?"اختر المخزن":"Select warehouse"} label={t.warehouse} onChange={e=>setDraftWarehouse(e.target.value)}>{warehouses.map(w=><option key={w.id} value={w.id}>{ar?w.name_ar:(w.name_en||w.name_ar)}</option>)}</PlaceholderSelect></div></div></div>}{selectedInvoice.status==="draft"&&canWrite&&detailEditing&&<div className="document-detail-meta"><div className="full"><small>{ar?"خصم الفاتورة":"Invoice Discount"}</small><div className="catalog-actions"><input type="number" min="0" max="100" step="0.01" dir="ltr" placeholder={ar?"النسبة %":"Rate %"} value={draftHeaderDiscountRate} onChange={e=>{const ratev=e.target.value;setDraftHeaderDiscountRate(ratev);setDraftHeaderDiscountAmount(String(Math.round(selectedInvoiceSubtotal*Math.max(0,Number(ratev)||0))/100));}}/><input type="number" min="0" step="0.01" dir="ltr" placeholder={ar?"المبلغ":"Amount"} value={draftHeaderDiscountAmount} onChange={e=>{const amountv=e.target.value;setDraftHeaderDiscountAmount(amountv);setDraftHeaderDiscountRate(selectedInvoiceSubtotal>0?String(Math.round(Number(amountv||0)/selectedInvoiceSubtotal*10000)/100):"");}}/></div></div></div>}{selectedInvoice.status==="posted"&&canWrite&&editOpen&&<div className="voucher-match-panel"><div className="voucher-match-header"><div><strong>{t.editPosted}</strong><small>{t.editWarning}</small></div></div><form onSubmit={savePostedInvoiceEdit}><div className="table-wrap document-detail-lines"><table><thead><tr><th>{t.product}</th><th>{t.qty}</th><th>{t.price}</th><th>{t.discount}</th></tr></thead><tbody>{selectedInvoiceDetailLines.map(line=>{const draft=editLines.find(x=>x.id===line.id);return <tr key={line.id}><td>{line.productName} · {line.variantName||"—"}</td><td><input type="number" min="0" step="0.01" value={draft?.quantity??""} disabled={!selectedInvoiceIsDirect} onChange={e=>setEditLines(v=>v.map(x=>x.id===line.id?{...x,quantity:e.target.value}:x))} required/></td><td><input type="number" min="0" step="0.01" value={draft?.unit_price??""} onChange={e=>setEditLines(v=>v.map(x=>x.id===line.id?{...x,unit_price:e.target.value}:x))} required/></td><td><input type="number" min="0" step="0.01" value={draft?.discount_amount??""} onChange={e=>setEditLines(v=>v.map(x=>x.id===line.id?{...x,discount_amount:e.target.value}:x))} required/></td></tr>;})}</tbody><tfoot><tr><th>{ar?"الإجمالي":"Total"}: {selectedInvoiceDetailLines.length}</th><th className={editLines.reduce((s,line)=>s+Number(line.quantity||0),0)<0?"negative-value":""}>{editLines.reduce((s,line)=>s+Number(line.quantity||0),0).toLocaleString("en-US")}</th><th/><th className={editLines.reduce((s,line)=>s+Number(line.discount_amount||0),0)<0?"negative-value":""}>{editLines.reduce((s,line)=>s+Number(line.discount_amount||0),0).toLocaleString("en-US")}</th></tr></tfoot></table></div><div className="catalog-form"><label>{ar?"خصم الفاتورة (مبلغ)":"Invoice Discount (Amount)"}<input type="number" min="0" step="0.01" dir="ltr" value={editHeaderDiscount} onChange={e=>setEditHeaderDiscount(e.target.value)} required/></label><label>{t.date}<DateInput type="date" value={editDocumentDate} onChange={e=>setEditDocumentDate(e.target.value)}/></label><label>{ar?"تاريخ الاستحقاق":"Due Date"}<DateInput type="date" value={editDueDate} onChange={e=>setEditDueDate(e.target.value)}/></label><label>{t.party}<select value={editPartyId} onChange={e=>setEditPartyId(e.target.value)}>{parties.filter(p=>["customer","both"].includes(p.party_kind)).map(p=><option key={p.id} value={p.id}>{ar?p.name_ar:(p.name_en||p.name_ar)}</option>)}</select></label><label>{t.warehouse}<select value={editWarehouseId} onChange={e=>setEditWarehouseId(e.target.value)}>{warehouses.map(w=><option key={w.id} value={w.id}>{ar?w.name_ar:(w.name_en||w.name_ar)}</option>)}</select></label><FormNotes value={editNotes} onChange={setEditNotes} label={ar?"ملاحظات":"Notes"} maxLength={1000}/></div>{editHistory.length>0&&<div className="notice" style={{display:"block"}}><strong>{ar?"سجل التعديلات":"Edit history"}</strong><ul style={{margin:"4px 0 0",paddingInlineStart:16}}>{editHistory.map((row,index)=><li key={index} className="operation-subtitle">{[new Date(row.created_at).toLocaleString(ar?"ar-EG":"en-GB"),row.action,row.reason].filter(Boolean).join(" — ")}</li>)}</ul></div>}<label className="full">{t.editReason}<textarea rows={3} value={editReason} onChange={e=>setEditReason(e.target.value)} required maxLength={500}/></label>{error&&<div className="auth-message error" role="alert">{error}</div>}<div className="catalog-form-actions"><button type="button" className="catalog-button" onClick={()=>{setEditOpen(false);setError("");}}>{ar?"إلغاء":"Cancel"}</button><button type="submit" className="catalog-button primary" disabled={editSaving||!editReason.trim()}>{editSaving?t.editing:t.saveEdit}</button></div></form></div>}<div className="table-wrap document-detail-lines"><table><thead><tr><th>{t.product}</th><th>{t.variant}</th><th>{ar?"الوحدة":"Unit"}</th><th>{t.qty}</th><th>{t.price}</th><th>{t.discount}</th><th>{t.total}</th></tr></thead><tbody>{selectedInvoiceDetailLines.map(line=>{const draft=draftLineEdit(line),product=products.find(p=>p.id===draft.product_id);const candidates=products;const suggested=exactSourceProductMatch(line);return <tr key={line.id}><td data-label={t.product}>{selectedInvoice.status==="draft"&&canWrite&&detailEditing?<><><ProductPicker products={candidates.map(p=>({id:p.id,name:productSearchLabel(p),searchText:`${p.sku||""} ${shortDocumentNumber(p.sku||"")} ${p.barcode||""} ${p.name_ar||""} ${p.name_en||""}`}))} value={draft.product_search} placeholder={ar?"ابحث بكود أو اسم الصنف":"Search item code or name"} emptyText={ar?"لا توجد أصناف مطابقة":"No matching items"} onChange={v=>updateDraftProductSearch(line.id,v,candidates)} onPick={id=>{const p=candidates.find(x=>x.id===id);if(p)updateDraftLine(line.id,{product_search:productSearchLabel(p),product_id:p.id,variant_id:p.variants[0]?.id||"",unit_code:p.base_unit,conversion_to_base:"1"});}}/></>{line.legacy_source_item_name&&<small className="operation-subtitle">{ar?"اسم المصدر: ":"Source: "}{line.legacy_source_item_name}</small>}{suggested&&suggested.id!==draft.product_id&&selectedInvoice.status==="draft"&&canWrite&&detailEditing&&<div className="invoice-line-suggestion"><small>{ar?"مطابقة مقترحة: ":"Suggested match: "}{ar?suggested.name_ar:(suggested.name_en||suggested.name_ar)}</small><button type="button" className="catalog-button" onClick={()=>updateDraftLine(line.id,{product_search:productSearchLabel(suggested),product_id:suggested.id,variant_id:suggested.variants[0]?.id||"",unit_code:suggested.base_unit,conversion_to_base:"1"})}>{ar?"استخدم المطابقة":"Use match"}</button></div>}{lineErrors[line.id]&&<small className="invoice-line-error" role="alert">{lineErrors[line.id]}</small>}</>:<><span style={{display:"inline-flex",alignItems:"center",gap:6}}>{lineProductImages[line.product_id]&&<ProductImageButton label={`${ar?"عرض صورة":"View image of"} ${line.productName}`} onOpen={()=>setLineImageViewer({url:lineProductImages[line.product_id],title:line.productName,mime:"image/jpeg"})}/>}{line.productName}</span></>}</td><td data-label={t.variant}>{selectedInvoice.status==="draft"&&canWrite&&detailEditing&&product?.variants.length?<VariantColorField productId={product.id} variants={product.variants} colors={colors} value={draft.variant_id} onChange={variantId=>updateDraftLine(line.id,{variant_id:variantId})} onCatalogueChanged={()=>void reloadColors(true)} canManageColors={canWrite} language={language}/>:line.variantName||"—"}</td><td data-label={ar?"الوحدة":"Unit"}>{selectedInvoice.status==="draft"&&canWrite&&detailEditing&&product?<PlaceholderSelect value={draft.unit_code} hint={ar?"اختر الوحدة":"Select unit"} label={ar?"الوحدة":"Unit"} onChange={e=>{const u=product.units.find(x=>x.unit_code===e.target.value&&x.is_sales_unit);updateDraftLine(line.id,{unit_code:e.target.value,conversion_to_base:String(e.target.value===product.base_unit?1:u?.conversion_to_base||1)});}}><option value={product.base_unit}>{unitName(product.base_unit)}</option>{product.units.filter(u=>u.is_sales_unit&&u.unit_code!==product.base_unit).map(u=><option key={u.id} value={u.unit_code}>{unitName(u.unit_code)}</option>)}</PlaceholderSelect>:line.unitCode||"—"}</td><td data-label={t.qty}>{selectedInvoice.status==="draft"&&canWrite&&detailEditing?<input type="number" min="0.0001" step="0.0001" value={draft.quantity} onChange={e=>updateDraftLine(line.id,{quantity:e.target.value})}/>:Number(line.quantity).toLocaleString("en-US")}</td><td data-label={t.price}>{selectedInvoice.status==="draft"&&canWrite&&detailEditing?<input type="number" min="0" step="0.01" value={draft.unit_price} onChange={e=>updateDraftLine(line.id,{unit_price:e.target.value})}/>:Number(line.unit_price).toLocaleString("en-US")}</td><td data-label={t.discount}>{selectedInvoice.status==="draft"&&canWrite&&detailEditing?<><input type="number" min="0" step="0.01" value={draft.discount_amount} onChange={e=>updateDraftLine(line.id,{discount_amount:e.target.value})}/><input type="number" min="0" max="100" step="0.01" dir="ltr" placeholder="%" title={ar?"خصم البند (%)":"Line discount (%)"} value={Number(draft.quantity)>0&&Number(draft.unit_price)>0&&Number(draft.discount_amount)>0?String(Math.round(Number(draft.discount_amount)/(Number(draft.quantity)*Number(draft.unit_price))*10000)/100):""} onChange={e=>{const ratev=Math.max(0,Math.min(100,Number(e.target.value)||0));updateDraftLine(line.id,{discount_amount:String(Math.round(Math.max(0,Number(draft.quantity)||0)*Math.max(0,Number(draft.unit_price)||0)*ratev)/100)});}}/></>:Number(line.discount_amount).toLocaleString("en-US")}</td><td data-label={t.total}>{(Math.max(0,Number(draft.quantity)||0)*Math.max(0,Number(draft.unit_price)||0)-Math.max(0,Number(draft.discount_amount)||0)).toLocaleString("en-US")}</td></tr>;})}</tbody><tfoot><tr><th>{ar?"الإجمالي":"Total"}: {selectedInvoiceDetailLines.length}</th><th/><th/><th className={selectedInvoiceDetailLines.reduce((s,line)=>s+Number(draftLineEdit(line).quantity||0),0)<0?"negative-value":""}>{selectedInvoiceDetailLines.reduce((s,line)=>s+Number(draftLineEdit(line).quantity||0),0).toLocaleString("en-US")}</th><th/><th className={selectedInvoiceDetailLines.reduce((s,line)=>s+Number(draftLineEdit(line).discount_amount||0),0)<0?"negative-value":""}>{selectedInvoiceDetailLines.reduce((s,line)=>s+Number(draftLineEdit(line).discount_amount||0),0).toLocaleString("en-US")}</th><th className={selectedInvoiceDetailLines.reduce((s,line)=>{const d=draftLineEdit(line);return s+Math.max(0,(Math.max(0,Number(d.quantity)||0)*Math.max(0,Number(d.unit_price)||0))-Math.max(0,Number(d.discount_amount)||0));},0)<0?"negative-value":""}>{selectedInvoiceDetailLines.reduce((s,line)=>{const d=draftLineEdit(line);return s+Math.max(0,(Math.max(0,Number(d.quantity)||0)*Math.max(0,Number(d.unit_price)||0))-Math.max(0,Number(d.discount_amount)||0));},0).toLocaleString("en-US")}{"\u00A0"}{currencyLabel(selectedInvoice.currency_code,ar)}</th></tr></tfoot></table></div>{dirtyLineIds.length>0&&selectedInvoice.status==="draft"&&detailEditing&&<div className="notice">{ar?"لديك بنود معدّلة لم تحفظ بعد. احفظ كل بند قبل الترحيل.":"You have unsaved line changes. Save each line before posting."}</div>}{selectedInvoice.status==="draft"&&canWrite&&detailEditing&&<div className="voucher-match-panel"><p className="caption">{ar?"عدّل البنود ثم اضغط حفظ التعديلات لتسجيل كل التغييرات مع سبب واحد.":"Edit the lines, then press Save changes to record all edits with one reason."}</p><div className="catalog-form"><label className="full">{ar?"سبب التعديل":"Reason for edit"}<textarea rows={2} maxLength={500} value={draftReason} onChange={e=>setDraftReason(e.target.value)} placeholder={ar?"اكتب سبب التعديل (مطلوب عند الحفظ)":"Enter the reason for the edit (required to save)"}/></label></div></div>}{selectedInvoice.status==="draft"&&canWrite&&detailEditing&&<div className="catalog-form-actions"><button type="button" className="catalog-button" onClick={()=>resetDraftSaleEdits(selectedInvoice,selectedInvoiceDetailLines)}>{ar?"إلغاء":"Cancel"}</button><button type="button" className="catalog-button primary" disabled={lineSaving!==""||(dirtyLineIds.length===0&&!((draftWarehouse||invoiceWarehouseId(selectedInvoice))!==invoiceWarehouseId(selectedInvoice))&&Math.abs(Math.max(0,Number(draftHeaderDiscountAmount)||0)-Math.max(0,Number(selectedInvoice.header_discount_amount||0)))<0.000001)} onClick={()=>void saveAllDraftInvoiceLines()}><Save size={15}/>{lineSaving!==""?"…":(ar?"حفظ التعديلات":"Save changes")}</button></div>}{error&&<div className="auth-message error" role="alert">{error}</div>}{notice&&<div className="auth-message success" role="status">{notice}</div>}{selectedInvoiceHeaderDiscount>0&&<div className="document-detail-total"><span>{ar?"خصم الفاتورة":"Invoice Discount"}</span><strong>-{selectedInvoiceHeaderDiscount.toLocaleString("en-US")}{"\u00A0"}{currencyLabel(selectedInvoice.currency_code,ar)}</strong></div>}<div className="document-detail-total"><span>{t.total}</span><strong className={((selectedInvoiceDraftTotal)<0?"negative-value":"")}>{selectedInvoiceDraftTotal.toLocaleString("en-US")}{"\u00A0"}{currencyLabel(selectedInvoice.currency_code,ar)}</strong></div>{selectedInvoice.status==="posted"&&<div className="document-detail-related"><h3>{ar?"سندات التحصيل المرتبطة":"Linked Collection Vouchers"}</h3><div className="table-wrap"><table><thead><tr><th>{ar?"رقم السند":"Voucher No."}</th><th>{ar?"التاريخ":"Date"}</th><th>{ar?"المبلغ المخصص":"Allocated Amount"}</th><th>{ar?"الحالة":"Status"}</th></tr></thead><tbody>{invoiceVouchers.map(v=><tr key={v.id}><td>{shortDocumentNumber(v.docNumber)}</td><td>{v.docDate?formatDate(v.docDate):"—"}</td><td className={((v.amount)<0?"negative-value":"")}>{v.amount.toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})}{"\u00A0"}{currencyLabel(selectedInvoice.currency_code,ar)}</td><td>{docStatusLabel(v.status,ar)}</td></tr>)}</tbody><tfoot><tr><th>{ar?"الإجمالي":"Total"}: {invoiceVouchers.length}</th><th/><th className={invoiceVouchers.reduce((s,v)=>s+Number(v.amount||0),0)<0?"negative-value":""}>{invoiceVouchers.reduce((s,v)=>s+Number(v.amount||0),0).toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})}{"\u00A0"}{currencyLabel(selectedInvoice.currency_code,ar)}</th><th/></tr></tfoot></table>{invoiceVouchers.length===0&&<div className="empty-state">{ar?"لا توجد سندات تحصيل مرتبطة بهذه الفاتورة.":"No linked collection vouchers for this invoice."}</div>}</div></div>}{selectedInvoice.status==="posted"&&settlementAmount(selectedInvoice.id,"journal_settled_amount")>0&&<div className="document-detail-total"><span>{ar?"منها تسويات قيود يدوية":"Of which manual journal settlements"}</span><strong>{settlementAmount(selectedInvoice.id,"journal_settled_amount").toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})}{"\u00A0"}{currencyLabel(selectedInvoice.currency_code,ar)}</strong></div>}{selectedInvoice.status==="posted"&&<div className="document-detail-related"><h3>{ar?"المستندات المرتبطة":"Related Documents"}</h3><div className="table-wrap"><table><thead><tr><th>{ar?"النوع":"Type"}</th><th>{ar?"الرقم":"Number"}</th><th>{ar?"التاريخ":"Date"}</th><th>{ar?"الحالة":"Status"}</th><th>{ar?"المبلغ":"Amount"}</th></tr></thead><tbody>{invoiceRelatedDocs.map((d,i)=><tr key={d.kind+d.number+i}><td>{d.kind==="return"?(ar?"فاتورة مرتجع":"Return invoice"):d.kind==="delivery"?(ar?"سند تسليم":"Delivery note"):(ar?"أمر مرتبط":"Linked order")}</td><td>{shortDocumentNumber(d.number)}</td><td>{d.date?formatDate(d.date):"—"}</td><td>{docStatusLabel(d.status,ar)}</td><td>{d.amount===null?"—":`${Number(d.amount).toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})}\u00A0${currencyLabel(d.currency||selectedInvoice.currency_code,ar)}`}</td></tr>)}</tbody></table>{invoiceRelatedDocs.length===0&&<div className="empty-state">{ar?"لا توجد مستندات مرتبطة أخرى بهذه الفاتورة.":"No other related documents for this invoice."}</div>}</div></div>}<DocumentAttachmentsPanel entityType="trade_document" entityId={selectedInvoice.id} canManage={canWrite} language={language}/>{lineImageViewer&&<AttachmentViewer target={lineImageViewer} language={language} onClose={()=>setLineImageViewer(null)}/>}<div className="catalog-form-actions invoice-print-actions">{selectedInvoice.status==="draft"&&canWrite&&detailEditing&&<button className="catalog-button primary" onClick={()=>void post(selectedInvoice.id)} disabled={posting===selectedInvoice.id||lineSaving!==""||dirtyLineIds.length>0} title={posting===selectedInvoice.id?t.posting:t.post} aria-label={posting===selectedInvoice.id?t.posting:t.post}><CheckCircle2 size={15}/>{posting===selectedInvoice.id?t.posting:t.post}</button>}<button className="catalog-button primary" onClick={()=>{const data=buildSelectedInvoiceDocument();if(!data)return;void printInvoiceDocument(data).then(opened=>{if(!opened)window.print();});}} title={t.print} aria-label={t.print}><Printer size={15}/>{t.print}</button><ShareDocumentMenu language={language} onShare={shareInvoicePdf} busy={pdfBusy} /><button className="catalog-button" onClick={()=>setSelectedInvoice(null)} title={ar?"إغلاق":"Close"} aria-label={ar?"إغلاق":"Close"}>{ar?"إغلاق":"Close"}</button></div></div></div>}
    {show&&<div className="modal-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget)closeNewInvoice();}}><div className="catalog-modal invoice-entry-modal" role="dialog" aria-modal="true"><div style={{display:"flex",justifyContent:"space-between",alignItems:"center"}}><h2><ReceiptText size={18} style={{verticalAlign:"middle",marginInlineEnd:8}}/>{t.new}</h2><button type="button" className="catalog-button icon-only-action" onClick={closeNewInvoice} aria-label={ar?"إغلاق":"Close"} title={ar?"إغلاق":"Close"}><X size={17}/></button></div><form onSubmit={create}>
  <div className="auth-message success" style={{marginTop:8}}>{ar?"الفاتورة المباشرة تخصم المخزون وتُرحّل القيد مباشرة عند تفعيل علامة إذن التسليم، دون مستندات وسيطة.":"Direct invoice deducts stock and posts the journal immediately when the delivery-note flag is on, with no intermediate documents."}</div>
  <div className="catalog-form">
   <div className="full invoice-head-grid"><label>{t.party}<SearchSelect value={oneStepDraft.party_id} required placeholder={ar?"اختر العميل — اكتب للبحث":"Select customer — type to search"} onChange={id=>setOneStepDraft(v=>({...v,party_id:id}))} options={parties.filter(p=>p.party_kind==="customer"||p.party_kind==="both").map(p=>({id:p.id,name:ar?p.name_ar:(p.name_en||p.name_ar),searchText:`${p.name_ar} ${p.name_en||""}`,meta:partyBalanceLabel(partyBalances.get(p.id),baseCurrency,ar,p.party_kind)}))}/></label><label>{t.date}<DateInput type="date" value={oneStepDate} onChange={e=>setOneStepDate(e.target.value)} required/></label>
   <label>{t.warehouse}<SearchSelect value={oneStepDraft.warehouse_id} required placeholder={ar?"المخزن — اكتب للبحث":"Warehouse — type to search"} onChange={id=>setOneStepDraft(v=>({...v,warehouse_id:id}))} options={warehouses.map(w=>({id:w.id,name:ar?w.name_ar:(w.name_en||w.name_ar),searchText:`${w.name_ar} ${w.name_en||""}`}))}/></label><label>{ar?"العملة":"Currency"}<select value={oneStepDraft.currency_code} required title={ar?"العملة الافتراضية للفرع — يمكن تغييرها":"Branch default currency — you can change it"} onChange={e=>setOneStepDraft(v=>({...v,currency_code:e.target.value}))}><option value="">{ar?"اختر العملة":"Select currency"}</option>{currencies.map(x=><option key={x.code} value={x.code}>{ar?x.name_ar:x.name_en}</option>)}</select></label>{oneStepDraft.currency_code&&oneStepDraft.currency_code!==baseCurrency&&<label>{ar?"سعر الصرف":"Exchange Rate"}<input type="number" min="0.000001" step="0.000001" value={oneStepDraft.exchange_rate} onChange={e=>setOneStepDraft(v=>({...v,exchange_rate:e.target.value}))} required/></label>}</div><div className="full invoice-tools-row"><label className="one-step-auto-stock"><input type="checkbox" checked={oneStepDraft.auto_stock_effect} onChange={e=>{const checked=e.target.checked;rememberInvoicePostImmediately(checked);setOneStepDraft(v=>({...v,auto_stock_effect:checked}));}}/><span>{ar?"حفظ وترحيل الفاتورة فوراً (خصم من المخزون وترحيل القيد)":"Save and post the invoice immediately (stock out + post the journal)"}</span></label>
   <label>{t.barcodeScan}<div className="barcode-scan-controls"><input dir="ltr" autoFocus value={barcodeInput} onChange={e=>setBarcodeInput(e.target.value)} onKeyDown={e=>{if(e.key==="Enter"){e.preventDefault();scanBarcode();}}} placeholder="EAN / UPC / SKU"/><button type="button" className="catalog-button" onClick={()=>setCameraOpen(true)}><Camera size={15}/>{ar?"فتح الكاميرا":"Open camera"}</button></div></label></div><div className="full one-step-lines"><div className="one-step-lines-head"><strong>{ar?"بنود الفاتورة":"Invoice Lines"}</strong><button type="button" className="catalog-button" onClick={()=>setOneStepLines(v=>[...v,{id:crypto.randomUUID(),product_id:"",product_search:"",variant_id:"",quantity:"",price:"",discount:"",unit_code:"",conversion_to_base:"1"}])}><Plus size={14}/>{ar?"إضافة بند":"Add Line"}</button></div>
    {oneStepLines.map(line=><div className="one-step-line" key={line.id}>
     <label>{t.product}<ProductPicker products={products.map(p=>({id:p.id,name:productSearchLabel(p),searchText:`${p.sku||""} ${shortDocumentNumber(p.sku||"")} ${p.barcode||""} ${p.name_ar||""} ${p.name_en||""}`}))} value={line.product_search} placeholder={ar?"ابحث بالكود أو اسم الصنف…":"Search by code or item name…"} emptyText={ar?"لا توجد أصناف مطابقة":"No matching items"} required onChange={v=>setOneStepLines(prev=>prev.map(x=>{if(x.id!==line.id)return x;const m=products.find(p=>productSearchLabel(p)===v);return {...x,product_search:v,product_id:m?.id||"",variant_id:m?.variants[0]?.id||"",unit_code:m?.base_unit||"",conversion_to_base:"1"};}))} onPick={id=>setOneStepLines(prev=>prev.map(x=>{if(x.id!==line.id)return x;const product=products.find(p=>p.id===id);return product?{...x,product_id:id,product_search:productSearchLabel(product),variant_id:product.variants[0]?.id||"",unit_code:product.base_unit,conversion_to_base:"1"}:x;}))}/></label><label>{ar?"الوحدة":"Unit"}<PlaceholderSelect value={line.unit_code||products.find(p=>p.id===line.product_id)?.base_unit||""} required hint={ar?"اختر الوحدة":"Select unit"} onChange={e=>{const product=products.find(p=>p.id===line.product_id);const mapping=product?.units.find(u=>u.unit_code===e.target.value&&u.is_sales_unit);setOneStepLines(v=>v.map(x=>x.id===line.id?{...x,unit_code:e.target.value,conversion_to_base:String(mapping?.conversion_to_base||1)}:x));}}>{(()=>{const product=products.find(p=>p.id===line.product_id);return product?[<option key={product.base_unit} value={product.base_unit}>{unitName(product.base_unit)}</option>,...product.units.filter(u=>u.is_sales_unit&&u.unit_code!==product.base_unit).map(u=><option key={u.id} value={u.unit_code}>{unitName(u.unit_code)}</option>)]:[];})()}</PlaceholderSelect></label>{(()=>{const lineProduct=products.find(p=>p.id===line.product_id);return !!lineProduct&&(!!lineProduct.variants.length||!!lineProduct.has_colors);})()&&<label>{t.variant}<VariantColorField productId={line.product_id} variants={products.find(p=>p.id===line.product_id)?.variants||[]} hasColors={!!products.find(p=>p.id===line.product_id)?.has_colors} colors={colors} value={line.variant_id} onChange={variantId=>setOneStepLines(v=>v.map(x=>x.id===line.id?{...x,variant_id:variantId}:x))} onCatalogueChanged={()=>void reloadColors(true)} canManageColors={canWrite} language={language}/></label>}
     <label>{t.qty}<input type="number" min="0.0001" step="0.0001" value={line.quantity} onChange={e=>setOneStepLines(v=>v.map(x=>x.id===line.id?{...x,quantity:e.target.value}:x))} required/></label>
     <label>{t.price}<input type="number" min="0" step="0.01" value={line.price} onChange={e=>setOneStepLines(v=>v.map(x=>x.id===line.id?{...x,price:e.target.value}:x))} required/></label>
     <label>{t.discount}<span className="one-step-discount"><input type="number" min="0" step="0.01" value={line.discount} onChange={e=>setOneStepLines(v=>v.map(x=>x.id===line.id?{...x,discount:e.target.value}:x))}/><input type="number" min="0" max="100" step="0.01" dir="ltr" placeholder="%" title={ar?"خصم البند (%)":"Line discount (%)"} value={Number(line.quantity)>0&&Number(line.price)>0&&Number(line.discount)>0?String(Math.round(Number(line.discount)/(Number(line.quantity)*Number(line.price))*10000)/100):""} onChange={e=>{const ratev=Math.max(0,Math.min(100,Number(e.target.value)||0));setOneStepLines(v=>v.map(x=>x.id===line.id?{...x,discount:String(Math.round(Math.max(0,Number(x.quantity)||0)*Math.max(0,Number(x.price)||0)*ratev)/100)}:x));}}/></span></label>
     <label className="line-total-cell">{t.total}<strong>{lineTotalValue(line).toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:2})}{"\u00A0"}<span className="currency-suffix">{currencyLabel(oneStepDraft.currency_code,ar)}</span></strong></label><button type="button" className="catalog-button row-icon-button" data-tooltip={ar?"إضافة بند":"Add line"} aria-label={ar?"إضافة بند":"Add line"} onClick={()=>setOneStepLines(v=>[...v,{id:crypto.randomUUID(),product_id:"",product_search:"",variant_id:"",quantity:"",price:"",discount:"",unit_code:"",conversion_to_base:"1"}])}><Plus size={14}/></button><button type="button" className="catalog-button row-icon-button is-danger" data-tooltip={ar?"حذف البند":"Remove line"} aria-label={ar?"حذف البند":"Remove line"} disabled={oneStepLines.length===1} onClick={()=>setOneStepLines(v=>v.filter(x=>x.id!==line.id))}><X size={14}/></button>
    </div>)}
   </div>
   <div className="full voucher-amount-row"><label>{ar?"خصم الفاتورة (%)":"Invoice Discount (%)"}<input type="number" min="0" max="100" step="0.01" dir="ltr" value={oneStepDraft.header_discount_rate} onChange={e=>{const ratev=e.target.value;setOneStepDraft(v=>({...v,header_discount_rate:ratev,header_discount_amount:String(Math.round(oneStepSubtotal*Math.max(0,Number(ratev)||0))/100)}));}}/></label>
   <label>{ar?"خصم الفاتورة (مبلغ)":"Invoice Discount (Amount)"}<input type="number" min="0" step="0.01" dir="ltr" value={oneStepDraft.header_discount_amount} onChange={e=>{const amountv=e.target.value;setOneStepDraft(v=>({...v,header_discount_amount:amountv,header_discount_rate:oneStepSubtotal>0?String(Math.round(Number(amountv||0)/oneStepSubtotal*10000)/100):""}));}}/></label>
   </div><div className="full invoice-total-row"><div className="invoice-net-total"><span>{ar?"الإجمالي بعد خصم البنود":"Subtotal after line discounts"}</span><strong>{oneStepSubtotal.toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})}{"\u00A0"}{currencyLabel(oneStepDraft.currency_code,ar)}</strong></div>
   <div className="invoice-net-total"><span>{ar?"صافي الفاتورة بعد الخصم":"Invoice total after discount"}</span><strong className={((invoiceNetTotal)<0?"negative-value":"")}>{invoiceNetTotal.toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})}{"\u00A0"}{currencyLabel(oneStepDraft.currency_code,ar)}</strong></div></div>
   <FormNotes value={oneStepNotes} onChange={setOneStepNotes} maxLength={1000} label={ar?"ملاحظات":"Notes"} placeholder={ar?"ملاحظات الفاتورة (اختياري)":"Invoice notes (optional)"}/>
  </div><div className="catalog-form-actions"><button type="button" className="catalog-button" onClick={closeNewInvoice}>{t.closeWithoutSaving}</button><button type="submit" className="catalog-button primary" disabled={!canWrite||saving||(!oneStepDraft.party_id||!oneStepDraft.warehouse_id||!oneStepLines.length||oneStepLines.some(line=>!line.product_id))}>{saving?"…":oneStepDraft.auto_stock_effect?(ar?"حفظ وترحيل الفاتورة":"Save & Post Invoice"):(ar?"حفظ كمسودة":"Save as Draft")}</button></div></form></div></div>}
 {cameraOpen&&<BarcodeCameraScanner language={language} onDetected={code=>{setCameraOpen(false);scanBarcode(code);}} onClose={()=>setCameraOpen(false)}/>}
  </section>;
}

