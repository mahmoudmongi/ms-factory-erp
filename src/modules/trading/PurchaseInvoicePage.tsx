import {formatDate, shortDocumentNumber, currencyLabel, shortJournalNumber, originalNote } from "../../lib/format";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Plus, ReceiptText, CheckCircle2, XCircle, X, Printer, Camera, RotateCcw, Save, Pencil, SlidersHorizontal } from "lucide-react";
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


async function cachedRows<T>(query:any,key:string,force=false,ttlMs=5*60*1000):Promise<{data:T[]|null;error:any|null}>{
 const data=await getOrLoadCached<T[]>(key,async()=>{const result=await fetchAllRows<T>(query);if(result.error)throw result.error;return result.data||[];},{force,ttlMs});
 return {data,error:null};
}
async function cachedResult<T>(query:any,key:string,force=false,ttlMs=15_000):Promise<T>{
 return getOrLoadCached<T>(key,async()=>{const result=await query;if(result.error)throw result.error;return result;},{force,ttlMs});
}

type Invoice=Pick<Tables<"documents">,"id"|"document_number"|"document_date"|"status"|"party_id"|"currency_code"|"due_date"|"notes"|"header_discount_amount"|"header_discount_rate"|"tax_amount">&{invoice_total?:number|null;party_name_ar?:string|null;party_name_en?:string|null;warehouse_id?:string|null;warehouse_name_ar?:string|null;warehouse_name_en?:string|null;paid_amount?:number|null;returned_amount?:number|null;outstanding_amount?:number|null;payment_status?:string|null;journal_id?:string|null};
type InvoiceMeta=Pick<Tables<"purchase_invoices">,"document_id"|"purchase_order_id"|"journal_id"|"warehouse_id">;
type Variant=Pick<Tables<"product_variants">,"id"|"product_id"|"size_code"|"color_code"|"color_id"|"barcode">;
type InvoiceLine=Pick<Tables<"document_lines">,"id"|"document_id"|"product_id"|"variant_id"|"quantity"|"unit_price"|"discount_amount"|"line_total"|"received_quantity"|"accepted_quantity"|"rejected_quantity"|"unit_code"|"conversion_to_base"|"legacy_source_item_name"> & {purchase_invoice_allocations?:{receipt_line_id:string|null}[]};
type UnitMapping=Pick<Tables<"product_units">,"id"|"product_id"|"unit_code"|"conversion_to_base"|"is_purchase_unit"|"is_sales_unit">;
type Product=Pick<Tables<"products">,"id"|"name_ar"|"name_en"|"sku"|"barcode"|"default_warehouse_id"|"base_unit"|"product_kind"|"has_colors">&{variants:Variant[];units:UnitMapping[];can_purchase_ready?:boolean|null};
type Unit=Pick<Tables<"units_of_measure">,"code"|"name_ar"|"name_en">;
type Party=Pick<Tables<"parties">,"id"|"party_code"|"name_ar"|"name_en"|"party_kind"|"phone">;
type Warehouse=Pick<Tables<"warehouses">,"id"|"code"|"name_ar"|"name_en"|"warehouse_type">;
type Currency=Pick<Tables<"currencies">,"code"|"name_ar"|"name_en">;

const copy={
 ar:{title:"فواتير الموردين",subtitle:"أنشئ فاتورة المورد مباشرة، وأدخل الكمية وسعر الوحدة، وأضف البضاعة للمخزون دون أمر شراء أو إذن استلام.",new:"فاتورة مورد جديدة",number:"رقم الفاتورة",print:"طباعة",closeWithoutSaving:"إغلاق دون حفظ",date:"التاريخ",order:"أمر الشراء",supplier:"المورد",receipt:"إذن الاستلام",item:"الصنف",qty:"الكمية المفوترة",remaining:"المتبقي للفوترة",total:"الإجمالي",status:"الحالة",draft:"مسودة",posted:"مرحلة",cancelled:"ملغاة",create:"حفظ الفاتورة",post:"ترحيل الفاتورة",cancel:"إلغاء المسودة",restore:"استعادة المسودة",cancelledMsg:"تم إلغاء المسودة وتحرير كمية الاستلام للفوترة.",saved:"تم إنشاء الفاتورة كمسودة.",postedMsg:"تم ترحيل فاتورة المورد والقيد المحاسبي.",loading:"جارٍ التحميل…",empty:"لا توجد فواتير موردين.",refresh:"تحديث",choose:"اختر بند استلام مقبول",required:"اختر المورد والمخزن، وأدخل كمية وسعراً وخصماً صحيحين.",product:"الصنف",variant:"المقاس / اللون",barcodeScan:"مسح باركود الصنف ثم اضغط Enter",warehouse:"مخزن الاستلام",price:"سعر الوحدة",discount:"الخصم",received:"الكمية",accepted:"المقبول",rejected:"المرفوض",oneStepPosted:"تم إنشاء فاتورة المورد مباشرة، وإضافة الكمية للمخزون وترحيل القيد دون أمر شراء أو إذن استلام.",oneStepDraftSaved:"تم حفظ فاتورة المورد كمسودة دون تأثير على المخزون أو القيد المحاسبي. يمكنك ترحيلها لاحقاً من سجل الفواتير.",noReceipts:"لا توجد كميات مقبولة غير مفوترة.",actions:"الإجراءات",posting:"جارٍ الترحيل…",cancelling:"جارٍ الإلغاء…",journal:"رقم القيد",paid:"المدفوع",returned:"مرتجع للمورد",outstanding:"المتبقي",paymentStatus:"حالة السداد",settled:"مسددة",partial:"مسددة جزئياً",unpaid:"غير مسددة",setup:"يلزم تهيئة دليل الحسابات والفترة المالية قبل الترحيل. راجع شاشة الحسابات العامة.",variance:"قيمة الفاتورة يجب أن تطابق تكلفة الأصناف المقبولة بعد الخصم وسعر الصرف؛ فروق الأسعار تحتاج مسار اعتماد مستقل.",dueDate:"تاريخ الاستحقاق",notes:"ملاحظات",editPosted:"تعديل بيانات الفاتورة المرحلة",editReason:"سبب التعديل",saveEdit:"حفظ التعديل",editing:"جارٍ حفظ التعديل…",editWarning:"يمكن تعديل كل شيء في الفاتورة المرحلة: التاريخ وتاريخ الاستحقاق والكميات (الوارد والمقبول والمرفوض) وسعر الوحدة وخصم البند وخصم الفاتورة والملاحظات. وفي البنود الحرة يمكن أيضاً تغيير الصنف والمتغير والوحدة وإضافة بنود أو حذفها. عند تغيير الكميات أو المبالغ يُعكس القيد الأصلي ويُرحَّل قيد بديل وتُعاد بناء حركات المخزون، مع حفظ القيد الأصلي في السجل، ويُرفض التعديل إذا كانت أي طبقة وارد من هذه الفاتورة قد استُهلكت لاحقاً من المخزون (FIFO). البنود المرتبطة بإذن استلام أو أمر شراء تبقى كما هي ولا تُعدَّل إلا من مستندها المصدر. يمكن أيضاً تغيير المورد ومخزن الاستلام من نفس النافذة، ويُرفض تغيير المخزن بعد استهلاك أي كمية منه أو عند وجود مرتجعات وسندات دفع مرتبطة.",edited:"تم تحديث الفاتورة المرحلة بالكامل وتسجيل التعديل في سجل التدقيق.",linesLocked:"البنود المرتبطة بإذن استلام أو أمر شراء مقفلة ولا تُعدَّل هنا — عدّل المستند المصدر. باقي البنود قابلة للتعديل، ويمكن دائماً تعديل التاريخ والملاحظات.",linesHint:"عدّل الوارد والمقبول والمرفوض وسعر الوحدة والخصم لكل بند. يجب أن يساوي المقبول + المرفوض الوارد، وأن تبقى قيمة كل بند موجبة.",searchInvoices:"ابحث في كل أعمدة الفواتير...",allStatuses:"كل الحالات",invoiceCount:"عدد الفواتير",postedCount:"الفواتير المرحلة",draftCount:"الفواتير المسودة"},
 en:{title:"Supplier Invoices",subtitle:"Create a supplier invoice directly, enter the quantity and unit price, then add the goods to stock without a purchase order or receipt.",new:"New Supplier Invoice",number:"Invoice No.",print:"Print",closeWithoutSaving:"Close without saving",date:"Date",order:"Purchase Order",supplier:"Supplier",receipt:"Goods Receipt",item:"Item",qty:"Invoiced Qty",remaining:"Remaining to Invoice",total:"Total",status:"Status",draft:"Draft",posted:"Posted",cancelled:"Cancelled",create:"Save Invoice",post:"Post Invoice",cancel:"Cancel Draft",restore:"Restore Draft",cancelledMsg:"Draft cancelled and accepted receipt quantity released.",saved:"Supplier invoice saved as a draft.",postedMsg:"Supplier invoice and accounting journal posted.",loading:"Loading…",empty:"No supplier invoices found.",refresh:"Refresh",choose:"Select accepted receipt line",required:"Select a supplier and warehouse and enter a valid quantity, price and discount.",product:"Item",variant:"Size / Color",barcodeScan:"Scan item barcode and press Enter",warehouse:"Receiving Warehouse",price:"Unit Price",discount:"Discount",received:"Quantity",accepted:"Accepted",rejected:"Rejected",oneStepPosted:"Supplier invoice was posted directly; the quantity was added to stock without an order or receipt.",oneStepDraftSaved:"Supplier invoice was saved as a draft with no stock or accounting effect. You can post it later from the invoice register.",noReceipts:"No uninvoiced accepted quantities are available.",actions:"Actions",posting:"Posting…",cancelling:"Cancelling…",journal:"Journal No.",paid:"Paid",returned:"Returned",outstanding:"Outstanding",paymentStatus:"Payment status",settled:"Settled",partial:"Partially settled",unpaid:"Unpaid",setup:"Set up the chart of accounts and an open financial period before posting. See General Ledger.",variance:"The invoice value must match accepted inventory cost after discounts and exchange rate; purchase price variance requires a separate approval workflow.",dueDate:"Due Date",notes:"Notes",editPosted:"Edit Posted Invoice Details",editReason:"Reason for edit",saveEdit:"Save Changes",editing:"Saving changes…",editWarning:"Everything in the posted invoice can be edited: date, due date, quantities (received/accepted/rejected), unit price, line discount, invoice discount and notes. On free lines the product, variant and unit can also change and lines can be added or removed. When quantities or amounts change, the original journal is reversed, a replacement journal is posted and stock movements are rebuilt; the original journal remains in the audit history, and the edit is refused when any inbound FIFO layer of this invoice was already consumed from stock. Lines linked to a goods receipt or purchase order stay unchanged — edit their source document instead. The supplier and receiving warehouse can also be corrected here; a warehouse change is refused after any quantity was consumed, or when returns or payment vouchers are linked.",edited:"The posted invoice was fully updated and the edit was recorded in the audit log.",linesLocked:"Lines linked to a goods receipt or purchase order are locked here — edit the source document. Other lines remain editable, and the date and notes can always be changed.",linesHint:"Edit received, accepted, rejected, unit price and discount for each line. Accepted plus rejected must equal received, and every line value must stay positive.",searchInvoices:"Search all invoice columns...",allStatuses:"All statuses",invoiceCount:"Invoice count",postedCount:"Posted invoices",draftCount:"Draft invoices"}
};

export default function PurchaseInvoicePage({language,canWrite=false,isActive=true,initialDocumentId="",onDocumentOpened}:{language:Language;canWrite?:boolean;isActive?:boolean;initialDocumentId?:string;onDocumentOpened?:()=>void}){
 const ar=language==="ar",t=copy[language];
 const [invoices,setInvoices]=useState<Invoice[]>([]),[invoiceMeta,setInvoiceMeta]=useState<InvoiceMeta[]>([]),[journalNumbers,setJournalNumbers]=useState<Map<string,string>>(new Map());
 const [invoiceLines,setInvoiceLines]=useState<InvoiceLine[]>([]),[invoiceLinesLoading,setInvoiceLinesLoading]=useState(false);
 const invoiceLinesCache=useRef<Map<string,InvoiceLine[]>>(new Map());
 const invoiceLinesRequests=useRef<Map<string,Promise<InvoiceLine[]>>>(new Map());
 const [products,setProducts]=useState<Product[]>([]),[parties,setParties]=useState<Party[]>([]),[warehouses,setWarehouses]=useState<Warehouse[]>([]),[currencies,setCurrencies]=useState<Currency[]>([]),[units,setUnits]=useState<Unit[]>([]);
 const [loading,setLoading]=useState(true),[show,setShow]=useState(false),[saving,setSaving]=useState(false),[posting,setPosting]=useState(""),[cancelling,setCancelling]=useState(""),[restoring,setRestoring]=useState("");
 const [error,setError]=useState(""),[notice,setNotice]=useState(""),[setupMissing,setSetupMissing]=useState(false),[selectedInvoice,setSelectedInvoice]=useState<Invoice|null>(null),[draftWarehouse,setDraftWarehouse]=useState(""),[draftHeaderDiscountAmount,setDraftHeaderDiscountAmount]=useState(""),[draftHeaderDiscountRate,setDraftHeaderDiscountRate]=useState("");
 const [detailEditing,setDetailEditing]=useState(false);
 const [draftReason,setDraftReason]=useState("");
 const [editOpen,setEditOpen]=useState(false),[editSaving,setEditSaving]=useState(false),[editDate,setEditDate]=useState(""),[editDueDate,setEditDueDate]=useState(""),[editNotes,setEditNotes]=useState(""),[editReason,setEditReason]=useState(""),[editHeaderDiscount,setEditHeaderDiscount]=useState("0"),[editPartyId,setEditPartyId]=useState(""),[editWarehouseId,setEditWarehouseId]=useState("");
 const [editHistory,setEditHistory]=useState<{action:string;created_at:string;reason:string|null}[]>([]);
 const [editLines,setEditLines]=useState<{id:string;isNew?:boolean;remove?:boolean;product_id:string;product_search:string;variant_id:string;unit_code:string;conversion_to_base:string;received_quantity:string;accepted_quantity:string;rejected_quantity:string;unit_price:string;discount_amount:string}[]>([]);
 const [draftLineEdits,setDraftLineEdits]=useState<Record<string,{product_search:string;product_id:string;variant_id:string;quantity:string;unit_price:string;discount_amount:string;unit_code:string;conversion_to_base:string;received_quantity:string;accepted_quantity:string;rejected_quantity:string}>>({});
 const [lineSaving,setLineSaving]=useState("");
 const [lineErrors,setLineErrors]=useState<Record<string,string>>({});
 const [dirtyLineIds,setDirtyLineIds]=useState<string[]>([]);
 const [purchaseInvoiceVouchers,setPurchaseInvoiceVouchers]=useState<{id:string;docNumber:string;docDate:string;amount:number;status:string}[]>([]);
 const [invoiceAdditionalCosts,setInvoiceAdditionalCosts]=useState<{account_code:string;label_ar:string;label_en:string;currency_code:string;amount:number}[]>([]);
  const [freightDetailLines,setFreightDetailLines]=useState<Array<{description:string;amount:number}>>([]);
 const [invoiceDisplayById,setInvoiceDisplayById]=useState<Map<string,any>>(new Map());
 const [invoicePageSummary,setInvoicePageSummary]=useState({currency_count:0,currency:"",total:0,paid:0,returned:0,outstanding:0});
 useEffect(()=>{
   if(!selectedInvoice?.id||selectedInvoice.status!=="posted"||!supabase){setPurchaseInvoiceVouchers([]);return;}
   let alive=true;
   void (async()=>{
     try{
       const allocations=await fetchAllRows((supabase as any).from("cash_document_allocations").select("cash_document_id,allocated_amount").eq("invoice_document_id",selectedInvoice.id));
       const cashIds=(allocations.data||[]).map((r:any)=>r.cash_document_id);
       if(!cashIds.length){if(alive)setPurchaseInvoiceVouchers([]);return;}
       const vouchers=await fetchRowsInChunks<any>((chunk)=>(supabase as any).from("cash_documents").select("id,document_number,document_date,status").in("id",chunk),cashIds);
       if(!alive)return;
       const byId=new Map((vouchers.data||[]).map((r:any)=>[r.id,r]));
       setPurchaseInvoiceVouchers((allocations.data||[]).map((r:any)=>({id:r.cash_document_id,docNumber:(byId.get(r.cash_document_id) as any)?.document_number||"—",docDate:(byId.get(r.cash_document_id) as any)?.document_date||"",amount:Number(r.allocated_amount||0),status:(byId.get(r.cash_document_id) as any)?.status||""})).filter((v:any)=>v.status==="posted"));
     }catch{if(alive)setPurchaseInvoiceVouchers([]);}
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
         (supabase as any).from("purchase_returns").select("return_number,return_date,total_amount,currency_code,status").eq("purchase_invoice_document_id",invoiceId),
         (supabase as any).from("purchase_invoices").select("purchase_order_id").eq("document_id",invoiceId).maybeSingle(),
       ]);
       for(const r of ((retRes as any).data||[]) as any[])docs.push({kind:"return",number:r.return_number||"—",date:r.return_date||"",status:r.status||"",amount:Number(r.total_amount||0),currency:r.currency_code||""});
       const orderId=(metaRes as any)?.data?.purchase_order_id;
       if(orderId){const ord=await (supabase as any).from("documents").select("document_number,document_date,status").eq("id",orderId).maybeSingle();if(ord.data)docs.push({kind:"order",number:ord.data.document_number||"—",date:ord.data.document_date||"",status:ord.data.status||"",amount:null,currency:""});}
       const lineIds=invoiceLines.filter(l=>l.document_id===invoiceId).map(l=>l.id);
       if(lineIds.length){
         const allocs=await fetchAllRows((supabase as any).from("purchase_invoice_allocations").select("receipt_line_id").in("invoice_line_id",lineIds));
         const receiptLineIds=[...new Set(((allocs as any).data||[]).map((r:any)=>r.receipt_line_id).filter(Boolean))] as string[];
         if(receiptLineIds.length){
           const rlines=await fetchRowsInChunks<any>((chunk)=>(supabase as any).from("purchase_receipt_lines").select("id,receipt_id").in("id",chunk),receiptLineIds);
           const receiptIds=[...new Set(((rlines as any).data||[]).map((r:any)=>r.receipt_id).filter(Boolean))] as string[];
           if(receiptIds.length){
             const receipts=await fetchRowsInChunks<any>((chunk)=>(supabase as any).from("purchase_receipts").select("id,receipt_number,receipt_date,status").in("id",chunk),receiptIds);
             for(const r of ((receipts as any).data||[]) as any[])docs.push({kind:"receipt",number:r.receipt_number||"—",date:r.receipt_date||"",status:r.status||"",amount:null,currency:""});
           }
         }
       }
       if(alive)setInvoiceRelatedDocs(docs);
     }catch{if(alive)setInvoiceRelatedDocs([]);}
   })();
   return ()=>{alive=false;};
 },[selectedInvoice?.id,selectedInvoice?.status,invoiceLines]);
 // Imported Manager invoices carry their non-item amounts (shipping, bank
 // charges, subcontracting, sundries, purchase discounts…) in a companion
 // journal (MGRJV-P<n>: Dr expense / Cr discount, counterpart 2100). Group
 // those lines by account for the given plain-numeric invoice numbers;
 // reversal journals of a companion cancel it line by line, so reversed
 // companions (74/78/90) net to zero and disappear. Amounts stay in the
 // companion line currency and callers only add matching-currency entries. Shipping (6120) lines stay visible in the detail but never enter the amount due to the supplier: on the imported invoices the shipping was expensed separately and posted payments equal the item-lines total, so suppliers' balances must not carry it.
 useEffect(()=>{
  if(!selectedInvoice?.id||!supabase){setFreightDetailLines([]);return;}
  let alive=true;
  (supabase as any).from("purchase_invoice_freight_lines").select("description,amount").eq("document_id",selectedInvoice.id).order("sort_order").order("id").then(({data}:{data:any[]|null})=>{if(alive)setFreightDetailLines((data||[]).map((r:any)=>({description:String(r.description||""),amount:Number(r.amount||0)})));}).catch(()=>{if(alive)setFreightDetailLines([]);});
  return ()=>{alive=false;};
 },[selectedInvoice?.id]);
 async function fetchPurchaseAdditionalCosts(targets:{documentId:string}[]):Promise<Map<string,{account_code:string;label_ar:string;label_en:string;currency_code:string;amount:number}[]>>{
  const result=new Map<string,{account_code:string;label_ar:string;label_en:string;currency_code:string;amount:number}[]>();
  if(!supabase||!targets.length)return result;
  const scope=await getErpScope();
  const ids=[...new Set(targets.map(target=>target.documentId).filter(Boolean))];
  const display=await fetchRowsInChunks<any>(
    (chunk)=>(supabase as any).rpc("purchase_invoice_display",{p_branch_id:scope.branchId,p_ids:chunk,p_include_costs:true}),
    ids
  );
  if(display.error)throw display.error;
  for(const row of display.data||[]){
    const costs=Array.isArray(row.costs)?row.costs:[];
    result.set(String(row.document_id),costs.map((cost:any)=>({
      account_code:String(cost.account_code||""),
      label_ar:String(cost.label_ar||cost.account_code||""),
      label_en:String(cost.label_en||cost.label_ar||cost.account_code||""),
      currency_code:String(cost.currency_code||""),
      amount:Number(cost.amount||0)
    })));
  }
  return result;
 }
 useEffect(()=>{
  if(!selectedInvoice?.id||selectedInvoice.status!=="posted"||!supabase){setInvoiceAdditionalCosts([]);return;}
  let alive=true;
  void (async()=>{
   try{
    const fetched=await fetchPurchaseAdditionalCosts([{documentId:selectedInvoice.id}]);
    if(!alive)return;
    setInvoiceAdditionalCosts((fetched.get(selectedInvoice.id)||[]).filter(cost=>!cost.currency_code||cost.currency_code===selectedInvoice.currency_code));
   }catch{if(alive)setInvoiceAdditionalCosts([]);}
  })();
  return ()=>{alive=false;};
 },[selectedInvoice?.id,selectedInvoice?.status,selectedInvoice?.document_number,selectedInvoice?.currency_code]);
 const [companyLogoUrl,setCompanyLogoUrl]=useState("");
 const [companyInfo,setCompanyInfo]=useState<{nameAr:string;nameEn:string;address:string;tax:string}>({nameAr:"",nameEn:"",address:"",tax:""});
 useEffect(()=>{const handler=(event:Event)=>setCompanyLogoUrl((event as CustomEvent<string>).detail||"");window.addEventListener("ms-company-logo-updated",handler);return ()=>window.removeEventListener("ms-company-logo-updated",handler);},[]);
 const invoicePdfRef=useRef<HTMLDivElement>(null);
 const [pdfBusy,setPdfBusy]=useState(false);
 const [barcodeInput,setBarcodeInput]=useState("");
 const [cameraOpen,setCameraOpen]=useState(false);
 const [newProductCameraOpen,setNewProductCameraOpen]=useState(false);
 const [newProductOpen,setNewProductOpen]=useState(false),[newProductSaving,setNewProductSaving]=useState(false);
 const [newProductDraft,setNewProductDraft]=useState({name_ar:"",name_en:"",base_unit:"",barcode:""});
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
 const [freightLines,setFreightLines]=useState<Array<{description:string;amount:string}>>([]);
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
  const sortColumn:Record<string,string>={number:"document_number",date:"document_date",supplier:ar?"party_name_ar":"party_name_en",warehouse:ar?"warehouse_name_ar":"warehouse_name_en",total:"invoice_total",paid:"paid_amount",returned:"returned_amount",outstanding:"outstanding_amount",payment:"payment_status",status:"status",journal:"journal_id",notes:"notes"};
  return query.order(sortColumn[invoiceSortKey]||"document_date",{ascending:invoiceSortDirection==="asc",nullsFirst:false}).order("document_id",{ascending:true});
 }
 async function ensureInvoiceLines(id:string):Promise<InvoiceLine[]>{
  if(!supabase)return [];
  const cached=invoiceLinesCache.current.get(id);
  if(cached){if(selectedInvoice?.id===id)setInvoiceLines(cached);return cached;}
  const pending=invoiceLinesRequests.current.get(id);
  if(pending)return pending;
  const request=(async()=>{
   const result=await fetchAllRows<InvoiceLine>((supabase as any).from("document_lines").select("id,document_id,product_id,variant_id,quantity,unit_price,discount_amount,line_total,received_quantity,accepted_quantity,rejected_quantity,unit_code,conversion_to_base,legacy_source_item_name,purchase_invoice_allocations(receipt_line_id)").eq("document_id",id));
   if(result.error)throw result.error;
   const rows=(result.data||[]) as InvoiceLine[];
   invoiceLinesCache.current.set(id,rows);
   if(selectedInvoice?.id===id)setInvoiceLines(rows);
   return rows;
  })();
  invoiceLinesRequests.current.set(id,request);
  try{return await request;}finally{invoiceLinesRequests.current.delete(id);}
 }
 async function load(force=false){
  if(!supabase){setLoading(false);setError(ar?"اتصال قاعدة البيانات غير مهيأ. تحقق من إعدادات الاتصال ثم حاول مرة أخرى.":"Database connection is not configured. Check the connection settings and try again.");return;}
  setLoading(true);setError("");
  const registerSeq=++registerSeqRef.current;
  try{
   const scope=await getErpScope();
   const referenceKey=`erp-reference:${scope.userId}:${scope.organizationId}:${scope.branchId}:`;
   const operationalKey=`erp-purchase-operational:${scope.userId}:${scope.organizationId}:${scope.branchId}:`;
   const filterKey=JSON.stringify({page:invoicePage,search:invoiceSearch.trim(),status:invoiceStatus,party:invoiceParty,currency:invoiceCurrency,warehouse:invoiceWarehouse,min:invoiceMin,max:invoiceMax,from:dateRange.from,to:dateRange.to,sort:invoiceSortKey,direction:invoiceSortDirection,language});
   const useRegisterRpc=invoicePage>=0&&!invoiceSearch.trim()&&invoiceStatus==="all"&&!invoiceParty&&!invoiceCurrency&&!invoiceWarehouse&&!invoiceMin&&!invoiceMax&&!dateRange.from&&!dateRange.to&&invoiceSortKey==="date"&&invoiceSortDirection==="desc";
const registerKey=operationalKey+"register:"+filterKey;
   const registerView=()=>cachedResult<any>(buildInvoiceRegisterDataQuery("document_id,document_number,document_date,status,party_id,party_code,party_name_ar,party_name_en,currency_code,due_date,notes,warehouse_id,warehouse_name_ar,warehouse_name_en,journal_id,header_discount_amount,invoice_total,paid_amount,returned_amount,outstanding_amount,payment_status").eq("branch_id",scope.branchId).eq("document_type","purchase_invoice").range(invoicePage*invoicePageSize,(invoicePage+1)*invoicePageSize-1),registerKey,force,INVOICE_REGISTER_CACHE_TTL_MS);
   const registerPromise=useRegisterRpc
    ?cachedResult<any>((supabase as any).rpc("invoice_register_page",{p_branch_id:scope.branchId,p_document_type:"purchase_invoice",p_limit:invoicePageSize,p_offset:invoicePage*invoicePageSize}),registerKey,force,INVOICE_REGISTER_CACHE_TTL_MS).then((result:any)=>result?.error?registerView():result).catch(registerView)
    :registerView();
   // Row first, everything else after: the register query must not compete
   // with reference/count queries for the same connection pool.
   const i=await registerPromise;
   if(registerSeq!==registerSeqRef.current)return;
   if(i.error)throw i.error;
   const registerRows=(i.data||[]).map((row:any)=>({...row,id:row.document_id})) as Invoice[];
   // Show rows before the exact total arrives; pagination corrects itself.
   setInvoiceTotalCount(registerRows.length);
   setInvoices(registerRows);
   setLoading(false);
   // Counting the register view costs 4-6s per evaluation and intermittently hits the
   // PostgREST statement timeout, so the counters read documents directly whenever the
   // active filters are expressible there; the view is only needed for search text,
   // warehouse and amount filters.
   const countSourceNeedsView=!!invoiceSearch.trim()||!!invoiceWarehouse||invoiceMin!==""||invoiceMax!=="";
   const countQuery=(statusOverride?:string)=>{
    if(countSourceNeedsView)return buildInvoiceRegisterQuery("document_id",true,statusOverride).eq("branch_id",scope.branchId).eq("document_type","purchase_invoice");
    let query=(supabase as any).from("documents").select("id",{count:"exact",head:true}).eq("branch_id",scope.branchId).eq("document_type","purchase_invoice");
    const effectiveStatus=statusOverride??invoiceStatus;
    if(effectiveStatus!=="all")query=query.eq("status",effectiveStatus);
    if(statusOverride&&invoiceStatus!=="all"&&invoiceStatus!==statusOverride)query=query.eq("status","__no_matching_status__");
    if(dateRange.from)query=query.gte("document_date",dateRange.from);
    if(dateRange.to)query=query.lte("document_date",dateRange.to);
    if(invoiceParty)query=query.eq("party_id",invoiceParty);
    if(invoiceCurrency)query=query.eq("currency_code",invoiceCurrency);
    return query;
   };
   const [totalCountResult,postedCountResult,draftCountResult,p,party,w,cur,unitResult,org,coa,period,inventoryStock]=await Promise.all([
    cachedResult<any>(countQuery(),operationalKey+"total-count:"+filterKey,force),
    cachedResult<any>(countQuery("posted"),operationalKey+"posted-count:"+filterKey,force),
    cachedResult<any>(countQuery("draft"),operationalKey+"draft-count:"+filterKey,force),
       cachedRows<Pick<Tables<"products">,"id"|"name_ar"|"name_en"|"sku"|"barcode"|"default_warehouse_id"|"base_unit"|"product_kind"|"has_colors">>(supabase.from("products").select("id,sku,name_ar,name_en,barcode,base_unit,product_kind,default_warehouse_id,can_manufacture,can_purchase_ready,has_colors").eq("organization_id",scope.organizationId).eq("is_active",true).order("sku"),referenceKey+"products",force),
    cachedRows<Party>(supabase.from("parties").select("id,party_code,name_ar,name_en,party_kind,phone").eq("organization_id",scope.organizationId).eq("is_active",true).order("party_code"),referenceKey+"parties",force),
    cachedRows<Warehouse>(supabase.from("warehouses").select("id,code,name_ar,name_en,warehouse_type").eq("branch_id",scope.branchId).eq("is_active",true).order("code"),referenceKey+"warehouses",force),
    cachedRows<Currency>(supabase.from("currencies").select("code,name_ar,name_en,decimal_places").eq("is_active",true).order("code"),referenceKey+"currencies",force),
    cachedRows<Unit>(supabase.from("units_of_measure").select("code,name_ar,name_en").eq("is_active",true).order("code"),referenceKey+"units",force),
    cachedResult<any>((supabase as any).from("organizations").select("base_currency,logo_path,name_ar,name_en,address,tax_number").eq("id",scope.organizationId).single(),operationalKey+"organization",force),
    cachedResult<any>(supabase.from("chart_of_accounts").select("account_code",{count:"exact",head:true}).eq("organization_id",scope.organizationId).in("account_code",["2100","1300","1320","1330"]),operationalKey+"chart-accounts",force),
    cachedResult<any>(supabase.from("financial_periods").select("id",{count:"exact",head:true}).eq("organization_id",scope.organizationId).eq("status","open"),operationalKey+"open-periods",force),
    cachedRows<any>(supabase.from("inventory_valuation").select("product_id,warehouse_id,quantity_on_hand").eq("branch_id",scope.branchId),operationalKey+"inventory-stock",force,15_000)
   ]);
   if(postedCountResult.error)throw postedCountResult.error;if(draftCountResult.error)throw draftCountResult.error;if(!totalCountResult.error)setInvoiceTotalCount(totalCountResult.count||0);if(p.error)throw p.error;if(party.error)throw party.error;if(w.error)throw w.error;if(cur.error)throw cur.error;if(unitResult.error)throw unitResult.error;if(org.error)throw org.error;if(coa.error)throw coa.error;if(period.error)throw period.error;if(inventoryStock.error)throw inventoryStock.error;
   setCompanyLogoUrl(org.data?.logo_path?supabase.storage.from("ms-factory-branding").getPublicUrl(org.data.logo_path).data.publicUrl:"");
   setCompanyInfo({nameAr:org.data?.name_ar||"",nameEn:org.data?.name_en||"",address:org.data?.address||"",tax:org.data?.tax_number||""});
   const productRows=p.data||[],productIds=productRows.map(x=>x.id);
   const invoiceRows=(i.data||[]).map((row:any)=>({...row,id:row.document_id})) as Invoice[];
   const searchNeedle=invoiceSearch.trim().normalize("NFKC").toLocaleLowerCase();
   const localMatches=searchNeedle?invoices.filter(invoice=>invoiceMatchesSearch(invoice,searchNeedle)):[];
   const mergedRows=searchNeedle?[...invoiceRows,...localMatches.filter(invoice=>!invoiceRows.some(row=>row.id===invoice.id))]:invoiceRows;
   const localFallback=!!searchNeedle&&invoiceRows.length===0&&localMatches.length>0;
   if(localFallback){setInvoiceTotalCount(mergedRows.length);setPostedInvoiceCount(mergedRows.filter(invoice=>invoice.status==="posted").length);setDraftInvoiceCount(mergedRows.filter(invoice=>invoice.status==="draft").length);}
   else{setInvoiceTotalCount(totalCountResult.count??invoiceRows.length);setPostedInvoiceCount(postedCountResult.count||0);setDraftInvoiceCount(draftCountResult.count||0);}
   const invoiceIds=invoiceRows.map(x=>x.id);
   const invoiceIdsKey=invoiceIds.join(",");
   // Variants, product units and register metadata depend only on phase-1
   // results. Invoice lines are fetched only when a detail is opened or posted.
   const [variantResult,productUnitResult,meta,registerDisplayResult]=await Promise.all([
    productIds.length?fetchCachedRowsInChunks<Variant>((chunk)=>(supabase as any).from("product_variants").select("id,product_id,size_code,color_code,color_id,barcode").in("product_id",chunk),productIds,referenceKey+"product-variants",{force}):{data:[],error:null},
    productIds.length?fetchCachedRowsInChunks<UnitMapping>((chunk)=>(supabase as any).from("product_units").select("id,product_id,unit_code,conversion_to_base,is_base,is_purchase_unit,is_sales_unit").in("product_id",chunk),productIds,referenceKey+"product-units",{force}):{data:[],error:null},
    invoiceIds.length?fetchCachedRowsInChunks<InvoiceMeta>((chunk)=>(supabase as any).from("purchase_invoices").select("document_id,purchase_order_id,journal_id,warehouse_id").in("document_id",chunk),invoiceIds,operationalKey+"invoice-meta:"+invoiceIdsKey,{force,ttlMs:15_000}):{data:[],error:null},
    invoiceIds.length?cachedResult<any>((supabase as any).rpc("purchase_invoice_register_display",{p_branch_id:scope.branchId,p_ids:invoiceIds}),operationalKey+"purchase-display:"+invoiceIdsKey,force,15_000):{data:[],error:null},
   ]);
   if(variantResult.error)throw variantResult.error;
   if(productUnitResult.error)throw productUnitResult.error;
   if(meta.error)throw meta.error;if(registerDisplayResult.error)throw registerDisplayResult.error;
   const variantRows=(variantResult.data||[]) as Variant[],variantMap=new Map<string,Variant[]>();
   for(const variant of variantRows){const list=variantMap.get(variant.product_id)||[];list.push(variant);variantMap.set(variant.product_id,list);}
   const unitMap=new Map<string,UnitMapping[]>();
   for(const unit of (productUnitResult.data||[]) as UnitMapping[]){const list=unitMap.get(unit.product_id)||[];list.push(unit);unitMap.set(unit.product_id,list);}
   const productRowsWithVariants=productRows.map(product=>({...product,variants:variantMap.get(product.id)||[],units:unitMap.get(product.id)||[]})) as Product[];
   setSetupMissing((coa.count||0)<4||(period.count||0)===0);
   const serverDisplayRows=(registerDisplayResult.data||[]) as any[];
   setInvoiceDisplayById(new Map(serverDisplayRows.map(row=>[String(row.document_id),row])));
   const summary=serverDisplayRows[0]?.page_summary;
   setInvoicePageSummary(summary?{currency_count:Number(summary.currency_count||0),currency:String(summary.currency||""),total:Number(summary.total||0),paid:Number(summary.paid||0),returned:Number(summary.returned||0),outstanding:Number(summary.outstanding||0)}:{currency_count:0,currency:"",total:0,paid:0,returned:0,outstanding:0});
   setInvoices(mergedRows);setInvoiceMeta((meta.data||[]) as InvoiceMeta[]);
   
   setProducts(productRowsWithVariants);setUnits((unitResult.data||[]) as Unit[]);setParties((party.data||[]) as Party[]);setWarehouses((w.data||[]) as Warehouse[]);setCurrencies((cur.data||[]) as Currency[]);
   const baseCurrency=org.data?.base_currency||"EGP";
   setBaseCurrency(baseCurrency);
   
   
  }catch(e){setError(getDatabaseError(e,language));}finally{setLoading(false);}
 }
 useErpRealtimeRefresh(() => { invoiceLinesCache.current.clear();invoiceLinesRequests.current.clear();invalidateQueryCache("erp-reference:"); invalidateQueryCache("erp-purchase-operational:"); if(isActive)void load(true);if(selectedInvoice?.id)void ensureInvoiceLines(selectedInvoice.id).catch(e=>setError(getDatabaseError(e,language))); }, ["documents","stock_movements","journals","purchase_receipts","purchase_returns","cash_documents","products","product_variants","product_units","parties","warehouses","currencies","units_of_measure"], isActive);
  const [colors,setColors]=useState<ColorRow[]>([]);
  const reloadColors=useCallback(async(force=false)=>{try{setColors(await loadColors(force));}catch{setColors([]);}},[]);
  useEffect(()=>{void reloadColors();},[reloadColors]);
 useEffect(()=>{setInvoicePage(0);},[invoiceSearch,invoiceStatus,invoiceParty,invoiceCurrency,invoiceWarehouse,invoiceMin,invoiceMax,dateRange.from,dateRange.to,invoiceSortKey,invoiceSortDirection]);
 const lastInvoiceLoadKey=useRef("");
 function buildInvoiceRegisterQuery(selectFields:string,head=false,statusOverride?:string){
  return buildRegisterQuery(selectFields,head,statusOverride,"exact");
 }
 function buildInvoiceRegisterDataQuery(selectFields:string){
  return buildRegisterQuery(selectFields,false,undefined,"none");
 }
 const registerSeqRef=useRef(0);
 useEffect(()=>{
  if(!isActive)return;
  const key=JSON.stringify([language,invoicePage,invoiceSearch,invoiceStatus,invoiceParty,invoiceCurrency,invoiceWarehouse,invoiceMin,invoiceMax,dateRange.from,dateRange.to,invoiceSortKey,invoiceSortDirection]);
  if(lastInvoiceLoadKey.current===key)return;
  const timer=window.setTimeout(()=>{lastInvoiceLoadKey.current=key;void load();},250);
  return()=>window.clearTimeout(timer);
 },[isActive,language,invoicePage,invoiceSearch,invoiceStatus,invoiceParty,invoiceCurrency,invoiceWarehouse,invoiceMin,invoiceMax,dateRange.from,dateRange.to,invoiceSortKey,invoiceSortDirection]);
 
 const partyName=(id:string|null,nameAr?:string|null,nameEn?:string|null)=>{const p=parties.find(x=>x.id===id);return (ar?(nameAr||p?.name_ar):(nameEn||p?.name_en||nameAr||p?.name_ar))||"—";};
 function scanBarcode(raw?:string){
  const code=(raw??barcodeInput).trim();if(!code)return;
  const needle=code.toUpperCase();
  const product=warehouseProducts.find(p=>p.barcode?.toUpperCase()===needle||p.sku.toUpperCase()===needle||p.variants.some(v=>v.barcode?.toUpperCase()===needle));
  if(!product){setError(ar?"الباركود أو كود الصنف غير مسجل في دليل الأصناف.":"Barcode or item code was not found in the item catalog.");return;}
  const variant=product.variants.find(v=>v.barcode?.toUpperCase()===needle);
  setOneStepLines(lines=>{
   const variantId=variant?.id||"";
   const existing=lines.find(line=>line.product_id===product.id&&line.variant_id===variantId);
   if(existing)return lines.map(line=>line.id===existing.id?{...line,quantity:String(Number(line.quantity||0)+1)}:line);
   const next={id:crypto.randomUUID(),product_id:product.id,product_search:productSearchLabel(product),variant_id:variantId,quantity:"",accepted:"",price:"",discount:"",unit_code:product.base_unit,conversion_to_base:"1"};
   return lines.length===1&&!lines[0].product_id?[next]:[...lines,next];
  });
  setBarcodeInput("");setError("");
 }

async function createPurchaseItem(e:FormEvent<HTMLFormElement>){
  e.preventDefault();if(!supabase)return;
  if(!oneStepDraft.warehouse_id||warehouses.find(w=>w.id===oneStepDraft.warehouse_id)?.warehouse_type!=="raw_materials"||!newProductDraft.name_ar.trim()||!newProductDraft.base_unit){setError(ar?"إضافة خامة جديدة تتطلب اختيار مخزن RAW مع استكمال الاسم والوحدة.":"Adding a raw material requires the RAW warehouse, item name and base unit.");return;}
  setNewProductSaving(true);setError("");
  try{
   const scope=await getErpScope();
   const {data,error}=await (supabase as any).rpc("create_product_for_warehouse",{p_organization_id:scope.organizationId,p_warehouse_id:oneStepDraft.warehouse_id,p_name_ar:newProductDraft.name_ar.trim(),p_name_en:newProductDraft.name_en.trim(),p_product_kind:"raw_material",p_base_unit:newProductDraft.base_unit,p_barcode:newProductDraft.barcode.trim()||null,p_reorder_level:0,p_variants:[]});
   if(error)throw error;
   const created=data?.[0];if(!created?.product_id)throw new Error("Product creation returned no product id.");
   invalidateQueryCache("erp-reference:");invalidateQueryCache("erp-purchase-operational:");
   const item:Product={id:created.product_id,sku:created.sku,name_ar:newProductDraft.name_ar.trim(),name_en:newProductDraft.name_en.trim()||null,barcode:newProductDraft.barcode.trim()||null,default_warehouse_id:oneStepDraft.warehouse_id,base_unit:newProductDraft.base_unit,product_kind:"raw_material",has_colors:false,variants:[],units:[]};
   setProducts(rows=>[...rows,item]);
   setOneStepLines(lines=>{const next={id:crypto.randomUUID(),product_id:item.id,product_search:item.name_ar,variant_id:"",quantity:"",accepted:"",price:"",discount:"",unit_code:item.base_unit,conversion_to_base:"1"};return lines.length===1&&!lines[0].product_id?[next]:[...lines,next];});
   setNewProductDraft({name_ar:"",name_en:"",base_unit:"",barcode:""});setNewProductOpen(false);setNotice(ar?"تمت إضافة الخامة لدليل الأصناف واختيارها للفاتورة.":"Raw material added to the item catalog and selected for this invoice.");
  }catch(err){setError(getDatabaseError(err,language));}finally{setNewProductSaving(false);}
 }
  // Any active warehouse may receive a purchase invoice — raw materials,
 // purchased goods and bought-ready finished goods (same catalog item as the
 // manufactured one) can all land in whichever warehouse the user picks, so
 // neither the item list nor the warehouse list is restricted by kind. The
 // kind→warehouse-type mapping below survives ONLY as a suggestion: when the
 // chosen lines leave exactly one usually-matching warehouse, it is filled
 // automatically (visibly, still changeable) to save a pointless step.
 const allowedWarehouseTypes=(kind:string):string[]=>kind==="raw_material"?["raw_materials"]:kind==="purchased_good"?["purchased_goods"]:kind==="finished_good"?["finished_goods","purchased_goods"]:[];
 const oneStepLineWarehouseTypes=oneStepLines.filter(line=>line.product_id).map(line=>allowedWarehouseTypes(products.find(p=>p.id===line.product_id)?.product_kind||""));
 const oneStepEligibleWarehouseTypes=oneStepLineWarehouseTypes.length&&oneStepLineWarehouseTypes.every(types=>types.length)?oneStepLineWarehouseTypes.reduce((a,types)=>a.filter(x=>types.includes(x))):[];
 const warehouseProducts=products.filter(p=>p.can_purchase_ready!==false);
 useEffect(()=>{
  if(!oneStepEligibleWarehouseTypes.length)return;
  const options=warehouses.filter(w=>oneStepEligibleWarehouseTypes.includes(w.warehouse_type));
  if(options.length===1&&oneStepDraft.warehouse_id!==options[0].id)setOneStepDraft(v=>v.warehouse_id===options[0].id?v:{...v,warehouse_id:options[0].id});
 },[oneStepEligibleWarehouseTypes,warehouses,oneStepDraft.warehouse_id]);
 const lineTotalValue=(line:{quantity:string;price:string;discount:string})=>{const quantity=Math.max(0,Number(line.quantity)||0),price=Math.max(0,Number(line.price)||0),discount=Math.max(0,Number(line.discount)||0);return Math.max(0,quantity*price-discount);};
 const invoiceSubtotalAfterLineDiscounts=oneStepLines.reduce((sum,line)=>sum+lineTotalValue(line),0);
 const oneStepHeaderDiscount=Math.max(0,Number(oneStepDraft.header_discount_amount)||0);const oneStepFreight=freightLines.reduce((s,l)=>s+(Number(l.amount)||0),0);
 const invoiceNetTotal=Math.max(0,invoiceSubtotalAfterLineDiscounts-oneStepHeaderDiscount);
 const metaByInvoice=new Map(invoiceMeta.map(x=>[x.document_id,x]));
 useEffect(()=>{const ids=[...new Set(invoiceMeta.map(m=>m.journal_id).filter(Boolean))] as string[];const missing=ids.filter(id=>!journalNumbers.has(id));if(!missing.length||!supabase)return;let alive=true;fetchRowsInChunks<any>((chunk)=>(supabase as any).from("journals").select("id,journal_number").in("id",chunk),missing).then(({data})=>{if(!alive||!data)return;setJournalNumbers(prev=>{const next=new Map(prev);data.forEach(j=>next.set(j.id,j.journal_number||""));return next;});});return ()=>{alive=false;};},[invoiceMeta]);
 const settlementLabel=(id:string)=>{const status=invoiceDisplayById.get(id)?.payment_status||invoices.find(invoice=>invoice.id===id)?.payment_status;if(!status)return "—";return status==="settled"?t.settled:status==="partial"?t.partial:t.unpaid;};
 const settlementAmount=(id:string,key:"paid_amount"|"returned_amount"|"outstanding_amount")=>Number((invoices.find(invoice=>invoice.id===id) as any)?.[key]||0);
 const invoiceTotal=(id:string)=>Number(invoiceDisplayById.get(id)?.invoice_total??invoices.find(invoice=>invoice.id===id)?.invoice_total??0);
 const invoiceOutstanding=(id:string)=>Number(invoiceDisplayById.get(id)?.outstanding??invoices.find(invoice=>invoice.id===id)?.outstanding_amount??0);
 function toggleInvoiceSort(key:string){if(invoiceSortKey!==key){setInvoiceSortKey(key);setInvoiceSortDirection("desc");}else if(invoiceSortDirection==="desc")setInvoiceSortDirection("asc");else{setInvoiceSortKey("date");setInvoiceSortDirection("desc");}}
 function invoiceSortHeader(label:string,key:string){return <th><button type="button" className={`table-sort-trigger${invoiceSortKey===key?" active":""}`} onClick={()=>toggleInvoiceSort(key)} aria-label={`${label}: ${invoiceSortKey===key?(invoiceSortDirection==="asc"?"ascending":"descending"):"sort"}`}>{label}</button></th>;}
 const invoiceSearchNeedle=invoiceSearch.trim().normalize("NFKC").toLocaleLowerCase();
 const filteredInvoices=invoiceSearchNeedle?invoices.filter(invoice=>invoiceMatchesSearch(invoice,invoiceSearchNeedle)):invoices;
 function invoiceMatchesSearch(invoice:Invoice,needle:string){
  const total=invoiceTotal(invoice.id),paid=settlementAmount(invoice.id,"paid_amount"),returned=settlementAmount(invoice.id,"returned_amount"),outstanding=invoiceOutstanding(invoice.id),warehouse=warehouses.find(w=>w.id===metaByInvoice.get(invoice.id)?.warehouse_id);
  return [invoice.document_number,shortDocumentNumber(invoice.document_number),formatDate(invoice.document_date),partyName(invoice.party_id,invoice.party_name_ar,invoice.party_name_en),invoice.warehouse_name_ar,invoice.warehouse_name_en,warehouse?.name_ar,warehouse?.name_en,total,total.toLocaleString("en-US",{maximumFractionDigits:2}),paid,paid.toLocaleString("en-US",{maximumFractionDigits:2}),returned,returned.toLocaleString("en-US",{maximumFractionDigits:2}),outstanding,outstanding.toLocaleString("en-US",{maximumFractionDigits:2}),settlementLabel(invoice.id),invoice.status,invoice.status==="posted"?t.posted:invoice.status==="cancelled"?t.cancelled:t.draft,shortJournalNumber(journalNumbers.get(invoice.journal_id||metaByInvoice.get(invoice.id)?.journal_id||"")),originalNote(invoice.notes),invoice.currency_code,currencyLabel(invoice.currency_code,ar)].some(value=>String(value??"").normalize("NFKC").toLocaleLowerCase().includes(needle));
 }
 const filteredPostedCount=postedInvoiceCount;
 async function exportInvoices(){
  if(!supabase)return;
  setLoading(true);
  try{
   const result=await fetchAllRows<any>(buildInvoiceRegisterQuery("document_id,document_number,document_date,status,party_id,currency_code,warehouse_id,journal_id,invoice_total,paid_amount,returned_amount,outstanding_amount,payment_status,party_name_ar,party_name_en"));
   if(result.error)throw result.error;
   const rows=result.data||[];const __jids=[...new Set(rows.map((r:any)=>r.journal_id).filter(Boolean))];const __jrows=__jids.length?await fetchRowsInChunks<any>((chunk)=>(supabase as any).from("journals").select("id,journal_number").in("id",chunk),__jids):{data:[]};const __jmap=new Map((__jrows.data||[]).map((j:any)=>[j.id,j.journal_number]));
   downloadExcelFile("Purchase-Invoices-"+localDateString(),["رقم المستند","التاريخ","الطرف","الإجمالي","المدفوع","المرتجع","المتبقي","حالة السداد","العملة","الحالة","رقم القيد"],rows.map((row:any)=>[shortDocumentNumber(row.document_number),formatDate(row.document_date),ar?row.party_name_ar:(row.party_name_en||row.party_name_ar),row.invoice_total,row.paid_amount,row.returned_amount,row.outstanding_amount,row.payment_status==="settled"?t.settled:row.payment_status==="partial"?t.partial:paymentStatusLabel(row.payment_status,ar),row.currency_code,docStatusLabel(row.status,ar,true),shortJournalNumber(__jmap.get(row.journal_id||""))]));
  }catch(e){setError(getDatabaseError(e,language));}finally{setLoading(false);}
 }
 
  const [lineProductImages,setLineProductImages]=useState<Record<string,string>>({});
 const [lineImageViewer,setLineImageViewer]=useState<AttachmentViewTarget|null>(null);
 useEffect(()=>{ let alive=true; const ids=selectedInvoice?[...new Set(invoiceLines.filter(l=>l.document_id===selectedInvoice.id).map(l=>l.product_id).filter(Boolean))]:[]; if(!ids.length){setLineProductImages({});return;} resolveProductImageUrls(ids).then(m=>{if(alive)setLineProductImages(Object.fromEntries(m));}).catch(()=>{if(alive)setLineProductImages({});}); return ()=>{alive=false;}; },[selectedInvoice,invoiceLines]);
 const selectedInvoicePartyName=selectedInvoice?partyName(selectedInvoice.party_id):"";
  const selectedInvoiceAdditionalCostsTotal=invoiceAdditionalCosts.reduce((s,c)=>s+(c.account_code==="6120"?0:c.amount),0);
 const selectedInvoiceDetailLines=selectedInvoice?invoiceLines.filter(line=>line.document_id===selectedInvoice.id).map(line=>{const product=products.find(p=>p.id===line.product_id),variant=product?.variants.find(v=>v.id===line.variant_id);return {...line,productName:product?(ar?product.name_ar:(product.name_en||product.name_ar)):"—",sku:product?.sku||"",productKind:product?.product_kind||"",variantName:[variant?.size_code,variant?.color_code].filter(Boolean).join(" / "),unitCode:line.unit_code||product?.base_unit||"",receiptLinked:!!line.purchase_invoice_allocations?.some(a=>a.receipt_line_id)};}):[];
 const purchaseLinesTotal=selectedInvoiceDetailLines.reduce((sum,line)=>sum+Math.max(0,(Math.max(0,Number(line.quantity)||0)*Math.max(0,Number(line.unit_price)||0))),0);
 const purchaseLineDiscount=selectedInvoiceDetailLines.reduce((sum,line)=>sum+Math.max(0,Number(line.discount_amount)||0),0);
 const purchaseNetLines=Math.max(0,purchaseLinesTotal-purchaseLineDiscount);
 const purchaseHeaderDiscount=Math.max(0,Number(selectedInvoice?.header_discount_amount)||0);
 const purchaseTax=Math.max(0,Number(selectedInvoice?.tax_amount)||0);
 const purchaseNetBeforeTax=Math.max(0,purchaseNetLines-purchaseHeaderDiscount);
 const purchaseReceivedUnits=selectedInvoiceDetailLines.reduce((sum,line)=>sum+(Number(line.received_quantity)||0),0);
 const purchaseRejectedUnits=selectedInvoiceDetailLines.reduce((sum,line)=>sum+(Number(line.rejected_quantity)||0),0);
 useEffect(()=>{setEditOpen(false);},[selectedInvoice?.id,selectedInvoice?.status]);
 const buildSelectedInvoiceDocument=():InvoiceDocumentData|null=>{
  if(!selectedInvoice)return null;
  const party=parties.find(p=>p.id===selectedInvoice.party_id);
  const companyName=(ar?companyInfo.nameAr||companyInfo.nameEn:companyInfo.nameEn||companyInfo.nameAr)||"—";
  const warehouse=warehouses.find(w=>w.id===metaByInvoice.get(selectedInvoice.id)?.warehouse_id);
  return {
   kind:"purchase",language:ar?"ar":"en",
   companyName,companyAddress:companyInfo.address||undefined,companyTaxNumber:companyInfo.tax||undefined,logoUrl:companyLogoUrl||undefined,
   partyName:selectedInvoicePartyName,partyPhone:party?.phone||undefined,
   documentNumber:selectedInvoice.document_number,documentDateLabel:formatDate(selectedInvoice.document_date),
   dueDateLabel:selectedInvoice.due_date?formatDate(selectedInvoice.due_date):undefined,
   statusLabel:selectedInvoice.status==="posted"?t.posted:selectedInvoice.status==="cancelled"?t.cancelled:t.draft,
   warehouseName:warehouse?(ar?warehouse.name_ar:(warehouse.name_en||warehouse.name_ar)):undefined,
   currency:selectedInvoice.currency_code,
   notes:originalNote(selectedInvoice.notes)||undefined,
   lines:selectedInvoiceDetailLines.map(line=>{const quantity=Number(line.quantity)||0,unitPrice=Number(line.unit_price)||0,discount=Number(line.discount_amount)||0;return {name:line.productName,variant:line.variantName||undefined,imageUrl:lineProductImages[line.product_id]||undefined,quantity,unit:line.unitCode||undefined,unitPrice,discount,total:Math.max(0,quantity*unitPrice-discount)};}),
   headerDiscount:Math.max(0,Number(selectedInvoice.header_discount_amount||0)),taxAmount:Math.max(0,Number(selectedInvoice.tax_amount||0)),totalOverride:selectedInvoice.invoice_total!=null?Number(selectedInvoice.invoice_total):undefined,
    additionalCosts:invoiceAdditionalCosts.filter(cost=>cost.account_code!=="6120").map(cost=>({label:ar?cost.label_ar:cost.label_en,amount:cost.amount})),
   ...(selectedInvoice.status==="posted"?{paid:settlementAmount(selectedInvoice.id,"paid_amount"),outstanding:invoiceOutstanding(selectedInvoice.id),payments:purchaseInvoiceVouchers.map(v=>({number:v.docNumber,dateLabel:v.docDate?formatDate(v.docDate):"—",amount:v.amount,statusLabel:docStatusLabel(v.status,ar)}))}:{}),
  };
 };

 function productSearchLabel(product:Product){return ar?product.name_ar:(product.name_en||product.name_ar);}
 function unitName(code:string){const unit=units.find(x=>x.code===code);return unit?(ar?unit.name_ar:unit.name_en):code;}
 function normalizeMatchKey(value:string|null|undefined){return String(value||"").normalize("NFKC").toLocaleLowerCase().replace(/[\u064B-\u065F\u0670]/g,"").replace(/[\s\-_.\/]+/g,"");}
 function exactSourceProductMatch(line:InvoiceLine){const source=normalizeMatchKey(line.legacy_source_item_name);if(!source)return undefined;return products.find(p=>[p.sku,shortDocumentNumber(p.sku),p.barcode,shortDocumentNumber(p.barcode),p.name_ar,p.name_en].some(value=>normalizeMatchKey(value)===source));}
 function draftLineEdit(line:InvoiceLine){
  return draftLineEdits[line.id]||{product_search:(()=>{const p=products.find(x=>x.id===line.product_id);return p?productSearchLabel(p):"";})(),product_id:line.product_id,variant_id:line.variant_id||"",quantity:String(line.quantity),unit_price:String(line.unit_price),discount_amount:String(line.discount_amount),unit_code:line.unit_code||products.find(p=>p.id===line.product_id)?.base_unit||"",conversion_to_base:String(line.conversion_to_base||1),received_quantity:String(line.received_quantity??line.quantity),accepted_quantity:String(line.accepted_quantity??line.quantity),rejected_quantity:String(line.rejected_quantity??0)};
 }
 function updateDraftProductSearch(lineId:string,value:string,candidates:Product[]){const match=candidates.find(p=>normalizeMatchKey(productSearchLabel(p))===normalizeMatchKey(value)||normalizeMatchKey(p.sku)===normalizeMatchKey(value));if(match)updateDraftLine(lineId,{product_search:value,product_id:match.id,variant_id:match.variants[0]?.id||"",unit_code:match.base_unit,conversion_to_base:"1"});else updateDraftLine(lineId,{product_search:value,product_id:"",variant_id:"",unit_code:"",conversion_to_base:"1"});}
 function updateDraftLine(id:string,patch:Partial<ReturnType<typeof draftLineEdit>>){
  const line=invoiceLines.find(x=>x.id===id);if(!line)return;
  const current=draftLineEdit(line);setDraftLineEdits(v=>({...v,[id]:{...current,...patch}}));setDirtyLineIds(v=>v.includes(id)?v:[...v,id]);setLineErrors(v=>{const next={...v};delete next[id];return next;});setError("");
 }
 async function saveAllDraftInvoiceLines(){
  if(!supabase||!selectedInvoice||selectedInvoice.status!=="draft"||!canWrite)return;
  const targets=selectedInvoiceDetailLines.filter(line=>dirtyLineIds.includes(line.id));
  const currentWarehouse=metaByInvoice.get(selectedInvoice.id)?.warehouse_id||"";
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
   const unit=product.base_unit===draft.unit_code?{conversion_to_base:1}:product.units.find(u=>u.unit_code===draft.unit_code&&u.is_purchase_unit);
   if(!unit){const message=ar?"وحدة الشراء غير معرفة للصنف المختار.":"The selected purchase unit is not configured for this item.";setError(message);setLineErrors(v=>({...v,[line.id]:message}));return;}
   const received=Number(draft.received_quantity),accepted=Number(draft.accepted_quantity),rejected=Number(draft.rejected_quantity),price=Number(draft.unit_price),discount=Number(draft.discount_amount);
   if(!Number.isFinite(received)||received<=0||!Number.isFinite(accepted)||accepted<0||!Number.isFinite(rejected)||rejected<0||!Number.isFinite(price)||price<0||!Number.isFinite(discount)||discount<0||discount>accepted*price||Math.abs(accepted+rejected-received)>0.000001){setError(invalid);setLineErrors(v=>({...v,[line.id]:invalid}));return;}
   prepared.push({line,draft,product,conversion:Number(unit.conversion_to_base)||1});
  }
  if(warehouseChanged&&!warehouses.some(w=>w.id===nextWarehouse)){setError(ar?"اختر مخزناً نشطاً من نفس الفرع.":"Choose an active warehouse from this branch.");return;}
  if(discountChanged&&nextDiscount>selectedInvoiceSubtotal){setError(ar?"خصم الفاتورة أكبر من إجمالي البنود بعد خصم البنود.":"Invoice discount exceeds the subtotal after line discounts.");return;}
  setLineSaving("all");setError("");setNotice("");
  const savedIds:string[]=[];
  try{
   for(const item of prepared){
    const {line,draft,product,conversion}=item;
    const {error}=await (supabase as any).rpc("update_draft_invoice_line_with_reason",{p_invoice_id:selectedInvoice.id,p_line_id:line.id,p_product_id:product.id,p_variant_id:draft.variant_id||null,p_quantity:Number(draft.quantity),p_unit_price:Number(draft.unit_price),p_discount_amount:Number(draft.discount_amount),p_unit_code:draft.unit_code,p_conversion_to_base:conversion,p_received_quantity:Number(draft.received_quantity),p_accepted_quantity:Number(draft.accepted_quantity),p_rejected_quantity:Number(draft.rejected_quantity),p_reason:reason});
    if(error)throw error;
    savedIds.push(line.id);
    setLineErrors(v=>{const next={...v};delete next[line.id];return next;});
    setDirtyLineIds(v=>v.filter(id=>id!==line.id));
   }
   if(warehouseChanged){
    const {error}=await (supabase as any).rpc("set_purchase_invoice_draft_warehouse",{p_invoice_id:selectedInvoice.id,p_warehouse_id:nextWarehouse});
    if(error)throw error;
   }
   if(discountChanged){
    const subtotal=targets.length?selectedInvoiceDetailLines.reduce((sum,line)=>{const d=draftLineEdit(line);return sum+Math.max(0,Math.max(0,Number(d.accepted_quantity)||0)*Math.max(0,Number(d.unit_price)||0)-Math.max(0,Number(d.discount_amount)||0));},0):selectedInvoiceSubtotal;
    if(nextDiscount>subtotal){setError(ar?"خصم الفاتورة أكبر من إجمالي البنود بعد خصم البنود.":"Invoice discount exceeds the subtotal after line discounts.");return;}
    const rate=subtotal>0?Math.round(nextDiscount/subtotal*10000)/100:0;
    const {error}=await (supabase as any).rpc("set_invoice_header_discount",{p_invoice_id:selectedInvoice.id,p_amount:nextDiscount,p_rate:rate});
    if(error)throw error;
    setDraftHeaderDiscountAmount(nextDiscount>0?String(nextDiscount):"");
    setDraftHeaderDiscountRate(rate>0?String(rate):"");
   }
   setDetailEditing(false);setDraftReason("");
   if(targets.length){invoiceLinesCache.current.delete(selectedInvoice.id);await ensureInvoiceLines(selectedInvoice.id);}
   setNotice(ar?"تم حفظ جميع التعديلات.":"All changes saved.");
   await load(true);
  }catch(e){const message=getDatabaseError(e,language);setError(message);const last=prepared[savedIds.length];if(last)setLineErrors(v=>({...v,[last.line.id]:message}));}
  finally{setLineSaving("");}
 }
 const selectedInvoiceSubtotal=selectedInvoice?selectedInvoiceDetailLines.reduce((sum,line)=>{const draft=draftLineEdit(line);return sum+Math.max(0,(Math.max(0,Number(draft.accepted_quantity)||0)*Math.max(0,Number(draft.unit_price)||0))-Math.max(0,Number(draft.discount_amount)||0));},0):0;
 const selectedInvoiceHeaderDiscount=selectedInvoice?Math.max(0,Number((selectedInvoice.status==="draft"?draftHeaderDiscountAmount||"0":selectedInvoice.header_discount_amount)||0)):0;
 const selectedInvoiceDraftTotal=Math.max(0,selectedInvoiceSubtotal-selectedInvoiceHeaderDiscount+selectedInvoiceAdditionalCostsTotal);
 const selectedInvoiceLineWarehouseTypes=selectedInvoiceDetailLines.map(line=>{const draft=draftLineEdit(line),product=products.find(p=>p.id===draft.product_id);return allowedWarehouseTypes(product?.product_kind||line.productKind);});
 const selectedInvoiceEligibleWarehouseTypes=selectedInvoiceLineWarehouseTypes.length&&selectedInvoiceLineWarehouseTypes.every(types=>types.length)?selectedInvoiceLineWarehouseTypes.reduce((a,types)=>a.filter(x=>types.includes(x))):[];
 const selectedInvoiceWarehouseOptions=warehouses;
 // Suggestion only: when the lines leave exactly one usually-matching
 // warehouse (e.g. Manager imports with one warehouse per type), pre-select
 // it to save a step. Every warehouse stays selectable and the suggestion
 // never overrides a warehouse the user already picked.
 const selectedInvoiceOnlyEligibleWarehouse=(()=>{const options=warehouses.filter(w=>selectedInvoiceEligibleWarehouseTypes.includes(w.warehouse_type));return options.length===1?options[0]:null;})();
 useEffect(()=>{
  if(!selectedInvoice||selectedInvoice.status!=="draft"||draftWarehouse||metaByInvoice.get(selectedInvoice.id)?.warehouse_id)return;
  if(selectedInvoiceOnlyEligibleWarehouse)setDraftWarehouse(selectedInvoiceOnlyEligibleWarehouse.id);
 },[selectedInvoice?.id,selectedInvoiceOnlyEligibleWarehouse,draftWarehouse]);


 function resetDraftPurchaseEdits(invoice:Invoice){
  setDraftWarehouse(metaByInvoice.get(invoice.id)?.warehouse_id||"");
  setDraftHeaderDiscountAmount(Number(invoice.header_discount_amount||0)>0?String(invoice.header_discount_amount):"");setDraftHeaderDiscountRate("");
  setDirtyLineIds([]);
  setDraftLineEdits({});
  setLineErrors({});
  setDraftReason("");
  setDetailEditing(false);
 }
 useEffect(()=>{
  const id=selectedInvoice?.id;
  if(!id||!supabase){setInvoiceLines([]);setInvoiceLinesLoading(false);return;}
  let alive=true;
  setInvoiceLines([]);setInvoiceLinesLoading(true);
  ensureInvoiceLines(id).then(rows=>{
   if(!alive)return;
   if(selectedInvoice?.status==="draft")setDraftLineEdits(Object.fromEntries(rows.map(line=>[line.id,{product_search:(()=>{const p=products.find(x=>x.id===line.product_id);return p?productSearchLabel(p):"";})(),product_id:line.product_id,variant_id:line.variant_id||"",quantity:String(line.quantity),unit_price:String(line.unit_price),discount_amount:String(line.discount_amount),unit_code:line.unit_code||products.find(p=>p.id===line.product_id)?.base_unit||"",conversion_to_base:String(line.conversion_to_base||1),received_quantity:String(line.received_quantity??line.quantity),accepted_quantity:String(line.accepted_quantity??line.quantity),rejected_quantity:String(line.rejected_quantity??0)}])));
  }).catch(e=>{if(alive)setError(getDatabaseError(e,language));}).finally(()=>{if(alive)setInvoiceLinesLoading(false);});
  return()=>{alive=false;};
 },[selectedInvoice?.id]);
 async function openInvoiceDetails(invoice:Invoice){
  let next=invoice;
  if(invoice.tax_amount==null&&supabase){
   const result=await (supabase as any).from("documents").select("tax_amount").eq("id",invoice.id).maybeSingle();
   if(result.data?.tax_amount!=null)next={...invoice,tax_amount:Number(result.data.tax_amount)};
  }
  resetDraftPurchaseEdits(next);
  setError("");setNotice("");setSelectedInvoice(next);
 }
 useEffect(()=>{
  if(!initialDocumentId)return;
  const invoice=invoices.find(item=>item.id===initialDocumentId);
  if(!invoice)return;
  void openInvoiceDetails(invoice).then(()=>onDocumentOpened?.());
 },[initialDocumentId,invoices.length]);

 async function create(e:FormEvent<HTMLFormElement>){
  e.preventDefault();if(!supabase||!canWrite)return;
  
  
   const linePayload=oneStepLines.map(line=>{const product=products.find(p=>p.id===line.product_id);return {product_id:line.product_id,variant_id:line.variant_id||null,quantity:Number(line.quantity),unit_price:Number(line.price),discount_amount:Number(line.discount),received_quantity:Number(line.quantity),accepted_quantity:Number(line.quantity),rejected_quantity:0,unit_code:line.unit_code||product?.base_unit||"",conversion_to_base:Number(line.conversion_to_base||1)};});
   const lineKeys=linePayload.map(line=>line.product_id+"|"+(line.variant_id||""));
   if(!oneStepDraft.party_id||!oneStepDraft.warehouse_id||!linePayload.length||new Set(lineKeys).size!==lineKeys.length||linePayload.some(line=>!line.product_id||(!!products.find(p=>p.id===line.product_id)?.variants.length&&!line.variant_id)||!Number.isFinite(line.quantity)||line.quantity<=0||!Number.isFinite(line.accepted_quantity)||line.accepted_quantity<0||line.accepted_quantity>line.quantity||!Number.isFinite(line.unit_price)||line.unit_price<0||!Number.isFinite(line.discount_amount)||line.discount_amount<0||line.discount_amount>line.quantity*line.unit_price||!line.unit_code||!Number.isFinite(line.conversion_to_base)||line.conversion_to_base<=0)||!oneStepDraft.currency_code||(oneStepDraft.currency_code&&oneStepDraft.currency_code!==baseCurrency&&(!Number.isFinite(Number(oneStepDraft.exchange_rate))||Number(oneStepDraft.exchange_rate)<=0))||!oneStepDate||freightLines.some(line=>!line.description.trim()||!(Number(line.amount)>0))){setError(t.required);return;}
   if(!Number.isFinite(invoiceNetTotal)||invoiceNetTotal<=0){setError(ar?"إجمالي الفاتورة بعد الخصم يجب أن يكون أكبر من صفر. أدخل سعر شراء صحيحاً أو راجع الخصم لكل بند.":"Invoice total after discounts must be greater than zero. Enter a valid purchase price or review each line discount.");return;}
   
   setSaving(true);setError("");setNotice("");
   try{
    const scope=await getErpScope();
    const number=await nextDocumentNumber("PU");
    const args={p_organization_id:scope.organizationId,p_branch_id:scope.branchId,p_party_id:oneStepDraft.party_id,p_warehouse_id:oneStepDraft.warehouse_id,p_invoice_number:number,p_invoice_date:oneStepDate||localDateString(),p_currency_code:oneStepDraft.currency_code,p_exchange_rate:oneStepDraft.currency_code===baseCurrency?1:Number(oneStepDraft.exchange_rate),p_lines:linePayload as Json,p_auto_stock_effect:oneStepDraft.auto_stock_effect,p_header_discount_amount:oneStepHeaderDiscount,p_freight_amount:oneStepFreight,p_freight_lines:freightLines.map(l=>({description:l.description.trim(),amount:Number(l.amount)||0}))};
    let {error}=await (supabase as any).rpc("create_purchase_invoice_one_step_with_notes",{...args,p_notes:oneStepNotes.trim()||null});
    if(error&&/function|schema cache|does not exist|could not find/i.test(String(error.message||""))){({error}=await (supabase as any).rpc("create_purchase_invoice_one_step",args));}
    if(error)throw error;setShow(false);setFreightLines([]);setNotice(oneStepDraft.auto_stock_effect?t.oneStepPosted:t.oneStepDraftSaved);await load(true);
   }catch(e){setError(getDatabaseError(e,language));}finally{setSaving(false);}
   return;
  }
  async function assignOnlyEligibleWarehouse(id:string,sourceLines:InvoiceLine[]):Promise<string|null>{
   const existingWarehouse=metaByInvoice.get(id)?.warehouse_id||null;
   if(!supabase||existingWarehouse)return existingWarehouse;
   const lineTypes=sourceLines.map(l=>allowedWarehouseTypes(products.find(p=>p.id===l.product_id)?.product_kind||""));
   if(!lineTypes.length||lineTypes.some(types=>!types.length))return null;
   const eligibleTypes=lineTypes.reduce((a,types)=>a.filter(x=>types.includes(x)));
   if(!eligibleTypes.length)return null;
   const options=warehouses.filter(w=>eligibleTypes.includes(w.warehouse_type));
   if(options.length!==1)return null;
   const {error}=await supabase.rpc("set_purchase_invoice_draft_warehouse",{p_invoice_id:id,p_warehouse_id:options[0].id});
   if(error)throw error;
   return options[0].id;
  }
  // Imported purchase drafts may carry NULL received/accepted/rejected
  // quantities. The detail editor only *shows* the defaults
  // (received=quantity, accepted=quantity, rejected=0) until "Save line" is
  // pressed, so posting straight from the detail (or the register) used to
  // fail inside post_purchase_invoice with "allocation is incomplete".
  // Persist the visible/defaulted quantities first — the same values the
  // editor presents — then let posting proceed.
  async function persistDraftLineQuantitiesBeforePost(id:string,sourceLines:InvoiceLine[]){
   if(!supabase)return;
   const isOpen=selectedInvoice?.id===id;
   for(const line of sourceLines){
    const draft=isOpen?draftLineEdit(line):null;
    const needsPersist=line.received_quantity==null||line.accepted_quantity==null||line.rejected_quantity==null||(draft!==null&&dirtyLineIds.includes(line.id));
    if(!needsPersist)continue;
    const product=products.find(p=>p.id===(draft?draft.product_id:line.product_id));
    if(!product)throw new Error(ar?"اختر صنفاً صحيحاً من دليل الأصناف.":"Select a valid catalog item.");
    const unitCode=draft?draft.unit_code:(line.unit_code||product.base_unit);
    const unit=product.base_unit===unitCode?{conversion_to_base:1}:product.units.find(u=>u.unit_code===unitCode&&u.is_purchase_unit);
    if(!unit)throw new Error(ar?"وحدة الشراء غير معرفة للصنف المختار.":"The selected purchase unit is not configured for this item.");
    const {error}=await (supabase as any).rpc("update_draft_invoice_line_with_reason",{p_invoice_id:id,p_line_id:line.id,p_product_id:product.id,p_variant_id:(draft?draft.variant_id:(line.variant_id||""))||null,p_quantity:Number(draft?draft.quantity:String(line.quantity)),p_unit_price:Number(draft?draft.unit_price:String(line.unit_price)),p_discount_amount:Number(draft?draft.discount_amount:String(line.discount_amount)),p_unit_code:unitCode,p_conversion_to_base:Number(unit.conversion_to_base),p_received_quantity:Number(draft?draft.received_quantity:(line.received_quantity==null?String(line.quantity):String(line.received_quantity))),p_accepted_quantity:Number(draft?draft.accepted_quantity:(line.accepted_quantity==null?String(line.quantity):String(line.accepted_quantity))),p_rejected_quantity:Number(draft?draft.rejected_quantity:(line.rejected_quantity==null?"0":String(line.rejected_quantity))),p_reason:ar?"استكمال كميات الاستلام الافتراضية قبل الترحيل":"Persist default receipt quantities before posting"});
    if(error)throw error;
   }
  }
  async function post(id:string){if(!canWrite)return;
  if(!supabase)return;setPosting(id);setError("");setNotice("");
  try{
   // A warehouse picked in the open detail (the select only stages it until
   // "Save warehouse") is persisted here before posting, and a draft with no
   // warehouse at all stops with a clear instruction instead of failing
   // inside the posting RPC ("requires an active receiving warehouse").
   const pickedWarehouse=selectedInvoice?.id===id?draftWarehouse:"";
   if(pickedWarehouse&&pickedWarehouse!==metaByInvoice.get(id)?.warehouse_id){
    const {error:warehouseError}=await supabase.rpc("set_purchase_invoice_draft_warehouse",{p_invoice_id:id,p_warehouse_id:pickedWarehouse});
    if(warehouseError)throw warehouseError;
   }
   const sourceLines=await ensureInvoiceLines(id);
   const effectiveWarehouse=pickedWarehouse||await assignOnlyEligibleWarehouse(id,sourceLines);
   if(!effectiveWarehouse){setError(ar?"اختر مخزن الاستلام من قائمة «المخزن» في تفاصيل الفاتورة أولاً، ثم رحّل الفاتورة.":"Choose the receiving warehouse in the invoice details first, then post the invoice.");return;}
   await persistDraftLineQuantitiesBeforePost(id,sourceLines);
    const {error}=await supabase.rpc("post_purchase_invoice",{p_invoice_id:id});if(error)throw error;invoiceLinesCache.current.delete(id);await ensureInvoiceLines(id);if(selectedInvoice?.id===id)setSelectedInvoice(v=>v?{...v,status:"posted"}:v);setNotice(t.postedMsg);await load(true);}
  catch(e){setError(getDatabaseError(e,language));}finally{setPosting("");}
 }
 async function cancel(id:string){if(!canWrite)return;
  if(!supabase)return;setCancelling(id);setError("");setNotice("");
  try{const {error}=await supabase.rpc("cancel_purchase_invoice",{p_invoice_id:id});if(error)throw error;setNotice(t.cancelledMsg);await load(true);}
  catch(e){setError(getDatabaseError(e,language));}finally{setCancelling("");}
 }
 async function restoreCancelledDraft(id:string){
  if(!canWrite||!supabase)return;
  setRestoring(id);setError("");setNotice("");
  try{
   const {error}=await supabase.rpc("restore_cancelled_purchase_invoice_draft",{p_invoice_id:id});
   if(error)throw error;
   setNotice(ar?"تمت استعادة المسودة بأمان.":"Draft safely restored.");
   await load(true);
  }catch(e){setError(getDatabaseError(e,language));}
  finally{setRestoring("");}
 }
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
  setEditDate(selectedInvoice.document_date);
  setEditDueDate(selectedInvoice.due_date||"");setEditNotes(selectedInvoice.notes||"");setEditReason("");setEditHeaderDiscount(String(selectedInvoice.header_discount_amount||0));
  setEditPartyId(selectedInvoice.party_id||"");setEditWarehouseId(metaByInvoice.get(selectedInvoice.id)?.warehouse_id||"");
  setEditLines(selectedInvoiceDetailLines.map(line=>{const received=line.received_quantity??line.quantity,accepted=line.accepted_quantity??line.quantity,product=products.find(p=>p.id===line.product_id);return {id:line.id,product_id:line.product_id,product_search:product?productSearchLabel(product):line.productName,variant_id:line.variant_id||"",unit_code:line.unitCode||"",conversion_to_base:String(line.conversion_to_base??1),received_quantity:String(received),accepted_quantity:String(accepted),rejected_quantity:String(line.rejected_quantity??0),unit_price:String(line.unit_price),discount_amount:String(line.discount_amount)};}));
  setError("");setEditOpen(true);
 }
 async function savePostedInvoiceEdit(e:FormEvent<HTMLFormElement>){
  e.preventDefault();if(!supabase||!selectedInvoice||!canWrite)return;
  if(!editReason.trim()||!editDate){setError(t.required);return;}
  if(editDueDate&&editDueDate<editDate){setError(ar?"تاريخ الاستحقاق لا يسبق تاريخ الفاتورة.":"Due date cannot be earlier than the invoice date.");return;}
  if(!Number.isFinite(Number(editHeaderDiscount))||Number(editHeaderDiscount)<0||editLines.filter(line=>!line.remove).length===0||editLines.every(line=>line.remove)){setError(t.required);return;}
  for(const line of editLines){
   if(line.remove)continue;
   const received=Number(line.received_quantity),accepted=Number(line.accepted_quantity),rejected=Number(line.rejected_quantity),price=Number(line.unit_price),discount=Number(line.discount_amount);
   if(!line.product_id||!line.unit_code||!(Number(line.conversion_to_base)>0)){setError(ar?"اختر الصنف والوحدة لكل بند قبل الحفظ.":"Choose a product and unit for every line before saving.");return;}
   if(![received,accepted,rejected,price,discount].every(Number.isFinite)||received<=0||accepted<0||rejected<0||Math.abs(accepted+rejected-received)>0.000001||price<0||discount<0||discount>accepted*price||(accepted===0&&discount!==0)||(accepted>0&&accepted*price-discount<=0)){setError(ar?"راجع الكميات والأسعار والخصومات قبل الحفظ: يجب أن يساوي المقبول + المرفوض الوارد، وأن تكون قيمة البند موجبة.":"Review quantities, prices and discounts: accepted plus rejected must equal received and each line value must stay positive.");return;}
  }
  setEditSaving(true);setError("");setNotice("");
  try{
   // A note, due-date or date-free change moves no inventory/payable: update in place.
   const normValue=(value:unknown)=>Number(value||0).toFixed(4);
   const originalLines=selectedInvoiceDetailLines.map(line=>({id:line.id,pid:line.product_id||"",unit:line.unitCode||"",conv:normValue(line.conversion_to_base??1),rec:normValue(line.received_quantity??line.quantity),acc:normValue(line.accepted_quantity??line.quantity),rej:normValue(line.rejected_quantity??0),p:normValue(line.unit_price),d:normValue(line.discount_amount)}));
   const currentLines=editLines.filter(line=>!line.remove).map(line=>({id:line.id,pid:line.product_id||"",unit:line.unit_code||"",conv:normValue(line.conversion_to_base),rec:normValue(line.received_quantity),acc:normValue(line.accepted_quantity),rej:normValue(line.rejected_quantity),p:normValue(line.unit_price),d:normValue(line.discount_amount)}));
   const linesChanged=editLines.some(line=>line.remove||line.isNew)||originalLines.length!==currentLines.length||originalLines.some((line,index)=>JSON.stringify(line)!==JSON.stringify(currentLines[index]));
   const headerChanged=normValue(editHeaderDiscount)!==normValue(selectedInvoice.header_discount_amount);
   const dateChanged=(editDate||"")!==(selectedInvoice.document_date||"");
   if(!linesChanged&&!headerChanged&&!dateChanged){
    const {error:detailsError}=await (supabase as any).rpc("edit_posted_purchase_invoice_details",{p_invoice_id:selectedInvoice.id,p_due_date:editDueDate||null,p_notes:editNotes,p_reason:editReason.trim()});
    if(detailsError)throw detailsError;
   }else{
    const {error}=await (supabase as any).rpc("edit_posted_purchase_invoice",{p_invoice_id:selectedInvoice.id,p_document_date:editDate,p_due_date:editDueDate||null,p_notes:editNotes,p_lines:editLines.map(line=>line.remove?{id:line.id,remove:true}:line.isNew?{product_id:line.product_id,variant_id:line.variant_id||null,unit_code:line.unit_code,conversion_to_base:Number(line.conversion_to_base),received_quantity:Number(line.received_quantity),accepted_quantity:Number(line.accepted_quantity),rejected_quantity:Number(line.rejected_quantity),unit_price:Number(line.unit_price),discount_amount:Number(line.discount_amount)}:{id:line.id,product_id:line.product_id,variant_id:line.variant_id||null,unit_code:line.unit_code,conversion_to_base:Number(line.conversion_to_base),received_quantity:Number(line.received_quantity),accepted_quantity:Number(line.accepted_quantity),rejected_quantity:Number(line.rejected_quantity),unit_price:Number(line.unit_price),discount_amount:Number(line.discount_amount)}),p_reason:editReason.trim(),p_header_discount:Number(editHeaderDiscount||0)});
    if(error)throw error;
   }
   const curParty=selectedInvoice.party_id||"",curWarehouse=metaByInvoice.get(selectedInvoice.id)?.warehouse_id||"";
   if((editPartyId&&editPartyId!==curParty)||(editWarehouseId&&editWarehouseId!==curWarehouse)){
    const {error:dimError}=await (supabase as any).rpc("edit_posted_purchase_invoice_party_warehouse",{p_invoice_id:selectedInvoice.id,p_party_id:editPartyId&&editPartyId!==curParty?editPartyId:null,p_warehouse_id:editWarehouseId&&editWarehouseId!==curWarehouse?editWarehouseId:null,p_reason:editReason.trim()});
    if(dimError)throw dimError;
   }
   invoiceLinesCache.current.delete(selectedInvoice.id);await ensureInvoiceLines(selectedInvoice.id);
   setSelectedInvoice(v=>v?{...v,document_date:editDate,due_date:editDueDate||null,notes:editNotes,header_discount_amount:Number(editHeaderDiscount||0),party_id:editPartyId||v.party_id}:v);
   setEditOpen(false);setNotice(t.edited);await load(true);
  }catch(e){setError(getDatabaseError(e,language));}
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

 const editLinesLocked=!!selectedInvoice&&(!!metaByInvoice.get(selectedInvoice.id)?.purchase_order_id||selectedInvoiceDetailLines.some(line=>line.receiptLinked));
 const editActiveLines=editLines.filter(line=>!line.remove);
 const editQtyMismatch=editLines.filter(line=>!line.remove).filter(line=>{const detail=selectedInvoiceDetailLines.find(x=>x.id===line.id);return (line.isNew||(detail&&!metaByInvoice.get(selectedInvoice?.id||"")?.purchase_order_id&&!detail.receiptLinked));}).some(line=>Math.abs((Number(line.accepted_quantity)||0)+(Number(line.rejected_quantity)||0)-(Number(line.received_quantity)||0))>0.000001);
 function openNewInvoice(){
  setError("");setNotice("");setOneStepDate(localDateString());setBarcodeInput("");
  setOneStepDraft({party_id:"",warehouse_id:"",currency_code:baseCurrency,exchange_rate:"1",auto_stock_effect:readInvoicePostImmediately(true),header_discount_rate:"",header_discount_amount:""});
  setOneStepNotes("");
  setOneStepLines([{id:crypto.randomUUID(),product_id:"",product_search:"",variant_id:"",quantity:"",price:"",discount:"",unit_code:"",conversion_to_base:"1"}]);
  setFreightLines([]);
  currencyDefaultRef.current=baseCurrency;
  setShow(true);
 }
 async function closeNewInvoice(){
  if(saving)return;
  const dirty=Boolean(oneStepDraft.party_id||oneStepDraft.warehouse_id||oneStepDraft.header_discount_rate||oneStepDraft.header_discount_amount||oneStepNotes||barcodeInput||freightLines.some(line=>line.description||line.amount)||oneStepLines.some(line=>line.product_id||line.quantity||line.price||line.discount));
  if(!(await confirmDiscard(dirty,ar)))return;
  setShow(false);
 }
 // Dashboard shortcut: same action as this page's own "New Invoice" button.
 useCreateIntent("newPurchaseInvoice", () => { if (!isActive) return false; if (!canWrite) return; openNewInvoice(); });
 return <section>
  <div className="module-toolbar"><div><h2>{t.title}</h2><p>{t.subtitle}</p></div></div>
  {notice&&<div className="auth-message success">{notice}</div>}{error&&<div className="auth-message error" role="alert">{error}</div>}
  <div className="catalog-filters register-filters"><input value={invoiceSearch} onChange={e=>setInvoiceSearch(e.target.value)} placeholder={t.searchInvoices} aria-label={t.searchInvoices}/><select value={invoiceStatus} onChange={e=>setInvoiceStatus(e.target.value as typeof invoiceStatus)} aria-label={t.status}><option value="all">{t.allStatuses}</option><option value="draft">{t.draft}</option><option value="posted">{t.posted}</option><option value="cancelled">{t.cancelled}</option></select><button type="button" className={`catalog-button advanced-filters-toggle${showAdvancedFilters?" selected":""}`} aria-expanded={showAdvancedFilters} onClick={()=>setShowAdvancedFilters(v=>!v)}><SlidersHorizontal size={15}/>{ar?"فلاتر متقدمة":"Advanced filters"}{[invoiceParty,invoiceCurrency,invoiceWarehouse,invoiceMin,invoiceMax].filter(Boolean).length>0&&<span className="advanced-filter-count">{[invoiceParty,invoiceCurrency,invoiceWarehouse,invoiceMin,invoiceMax].filter(Boolean).length}</span>}</button><div className="register-filter-actions">{canWrite&&<button className="catalog-button primary" onClick={openNewInvoice} disabled={!currencies.length} title={!currencies.length?(ar?"جارٍ تحميل العملات…":"Loading currencies…"):undefined}><Plus size={15}/>{t.new}</button>}</div></div>{showAdvancedFilters&&<div className="advanced-filters-panel"><SearchSelect value={invoiceParty} onChange={setInvoiceParty} ariaLabel={ar?"الطرف":"Party"} placeholder={ar?"الطرف — اكتب للبحث (فارغ = الكل)":"Party — type to search (empty = all)"} options={parties.map(p=>({id:p.id,name:ar?p.name_ar:(p.name_en||p.name_ar),searchText:`${p.name_ar} ${p.name_en||""}`,meta:partyBalanceLabel(partyBalances.get(p.id),baseCurrency,ar,p.party_kind)}))}/><PlaceholderSelect value={invoiceCurrency} hint={ar?"كل العملات":"All currencies"} label={ar?"العملة":"Currency"} onChange={e=>setInvoiceCurrency(e.target.value)}>{currencies.map(c=><option key={c.code} value={c.code}>{ar?c.name_ar:c.name_en}</option>)}</PlaceholderSelect><SearchSelect value={invoiceWarehouse} onChange={setInvoiceWarehouse} ariaLabel={ar?"المخزن":"Warehouse"} placeholder={ar?"المخزن — اكتب للبحث (فارغ = الكل)":"Warehouse — type to search (empty = all)"} options={warehouses.map(w=>({id:w.id,name:ar?w.name_ar:w.name_en,searchText:`${w.name_ar} ${w.name_en||""}`}))}/><label className="advanced-filter-field"><span>{ar?"أقل مبلغ":"Min amount"}</span><input type="number" min="0" value={invoiceMin} onChange={e=>setInvoiceMin(e.target.value)} aria-label={ar?"أقل مبلغ":"Minimum amount"}/></label><label className="advanced-filter-field"><span>{ar?"أقصى مبلغ":"Max amount"}</span><input type="number" min="0" value={invoiceMax} onChange={e=>setInvoiceMax(e.target.value)} aria-label={ar?"أقصى مبلغ":"Maximum amount"}/></label></div>}<DateRangeFilter language={language} onChange={(from,to)=>setDateRange({from,to})} key={dateFilterResetKey} hideClear onExport={exportInvoices} clearAllLabel={ar?"مسح الفلاتر":"Clear filters"} onClearAll={()=>{setInvoiceSearch("");setInvoiceStatus("all");setInvoiceParty("");setInvoiceCurrency("");setInvoiceWarehouse("");setInvoiceMin("");setInvoiceMax("");setDateRange({from:"",to:""});setDateFilterResetKey((key)=>key+1);}}/><div className="catalog-summary register-summary"><article><span>{t.invoiceCount}</span><strong>{loading?"—":invoiceTotalCount}</strong></article><article><span>{t.postedCount}</span><strong>{loading?"—":filteredPostedCount}</strong></article><article><span>{t.draftCount}</span><strong>{loading?"—":draftInvoiceCount}</strong></article></div><div className="panel catalog-table-panel"><div className="table-wrap"><table><thead><tr>{invoiceSortHeader(t.number,"number")}{invoiceSortHeader(t.date,"date")}{invoiceSortHeader(t.supplier,"supplier")}{invoiceSortHeader(ar?"المخزن":"Warehouse","warehouse")}{invoiceSortHeader(t.total,"total")}{invoiceSortHeader(t.paid,"paid")}{invoiceSortHeader(t.returned,"returned")}{invoiceSortHeader(t.outstanding,"outstanding")}{invoiceSortHeader(t.paymentStatus,"payment")}{invoiceSortHeader(t.status,"status")}{invoiceSortHeader(t.journal,"journal")}{invoiceSortHeader(t.notes,"notes")}<th>{t.actions}</th></tr></thead><tbody>{filteredInvoices.map(i=><tr key={i.id} className="clickable-document-row" onClick={()=>openInvoiceDetails(i)} tabIndex={0} onKeyDown={e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();openInvoiceDetails(i);}}}><td className="document-number">{shortDocumentNumber(i.document_number)}</td><td>{formatDate(i.document_date)}</td><td>{partyName(i.party_id,i.party_name_ar,i.party_name_en)}</td><td>{(ar?(i.warehouse_name_ar||i.warehouse_name_en):(i.warehouse_name_en||i.warehouse_name_ar))||warehouses.find(w=>w.id===(i.warehouse_id||metaByInvoice.get(i.id)?.warehouse_id))?.[ar?"name_ar":"name_en"]||"—"}</td><td className={((invoiceTotal(i.id))<0?"negative-value":"")}>{invoiceTotal(i.id).toLocaleString("en-US",{maximumFractionDigits:2})}{"\u00A0"}{currencyLabel(i.currency_code,ar)}</td><td>{i.status==="posted"?<>{settlementAmount(i.id,"paid_amount").toLocaleString("en-US",{maximumFractionDigits:2})}{"\u00A0"}{currencyLabel(i.currency_code,ar)}</>:"—"}</td><td>{i.status==="posted"?<>{settlementAmount(i.id,"returned_amount").toLocaleString("en-US",{maximumFractionDigits:2})}{"\u00A0"}{currencyLabel(i.currency_code,ar)}</>:"—"}</td><td>{i.status==="posted"?<>{invoiceOutstanding(i.id).toLocaleString("en-US",{maximumFractionDigits:2})}{"\u00A0"}{currencyLabel(i.currency_code,ar)}</>:"—"}</td><td>{settlementLabel(i.id)}</td><td><span className={"status "+(i.status==="posted"?"status-completed":"status-open")}>{i.status==="posted"?t.posted:i.status==="cancelled"?t.cancelled:t.draft}</span></td><td>{shortJournalNumber(journalNumbers.get(i.journal_id||metaByInvoice.get(i.id)?.journal_id||""))||"—"}</td><td className="register-notes" data-label={t.notes}>{originalNote(i.notes)}</td><td>{i.status==="draft"&&canWrite?<div className="catalog-actions"><button className="catalog-button primary" disabled={posting===i.id||cancelling===i.id} onClick={e=>{e.stopPropagation();void post(i.id);}} title={posting===i.id?t.posting:t.post} aria-label={posting===i.id?t.posting:t.post}><CheckCircle2 size={15}/>{posting===i.id?t.posting:t.post}</button><button className="catalog-button" disabled={posting===i.id||cancelling===i.id} onClick={e=>{e.stopPropagation();void cancel(i.id);}} title={cancelling===i.id?t.cancelling:t.cancel} aria-label={cancelling===i.id?t.cancelling:t.cancel}><XCircle size={15}/>{cancelling===i.id?t.cancelling:t.cancel}</button></div>:i.status==="cancelled"&&canWrite?<button className="catalog-button" disabled={restoring===i.id} onClick={e=>{e.stopPropagation();void restoreCancelledDraft(i.id);}} title={t.restore} aria-label={t.restore}><RotateCcw size={15}/>{t.restore}</button>:"—"}</td></tr>)}</tbody><tfoot><tr><th>{ar?"الإجمالي":"Total"}: {filteredInvoices.length}</th><th/><th/><th/><th className={invoicePageSummary.total<0?"negative-value":""}>{invoicePageSummary.currency_count<=1?invoicePageSummary.total.toLocaleString("en-US",{maximumFractionDigits:2})+"\u00A0"+currencyLabel(invoicePageSummary.currency||filteredInvoices[0]?.currency_code||"",ar):"—"}</th><th>{invoicePageSummary.currency_count<=1?invoicePageSummary.paid.toLocaleString("en-US",{maximumFractionDigits:2})+"\u00A0"+currencyLabel(invoicePageSummary.currency||filteredInvoices[0]?.currency_code||"",ar):"—"}</th><th>{invoicePageSummary.currency_count<=1?invoicePageSummary.returned.toLocaleString("en-US",{maximumFractionDigits:2})+"\u00A0"+currencyLabel(invoicePageSummary.currency||filteredInvoices[0]?.currency_code||"",ar):"—"}</th><th>{invoicePageSummary.currency_count<=1?invoicePageSummary.outstanding.toLocaleString("en-US",{maximumFractionDigits:2})+"\u00A0"+currencyLabel(invoicePageSummary.currency||filteredInvoices[0]?.currency_code||"",ar):"—"}</th><th/><th/><th/><th/><th/></tr></tfoot></table>{loading&&<div className="empty-state">{t.loading}</div>}{!loading&&!filteredInvoices.length&&<div className="empty-state">{t.empty}</div>}</div></div><div className="catalog-actions list-pagination"><span>{ar?"صفحة":"Page"} {invoicePage+1} / {Math.max(1,Math.ceil(invoiceTotalCount/invoicePageSize))} · {invoiceTotalCount}</span><div className="catalog-actions"><button type="button" className="catalog-button" disabled={invoicePage===0||loading} onClick={()=>setInvoicePage(p=>Math.max(0,p-1))}>{ar?"السابق":"Previous"}</button><button type="button" className="catalog-button" disabled={(invoicePage+1)*invoicePageSize>=invoiceTotalCount||loading} onClick={()=>setInvoicePage(p=>p+1)}>{ar?"التالي":"Next"}</button></div></div>
  {setupMissing&&<div className="notice"><span className="notice-dot"/>{t.setup}</div>}
  <div className="notice"><span className="notice-dot"/>{t.variance}</div>
  {selectedInvoice&&<div className="modal-backdrop document-detail-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget)setSelectedInvoice(null);}}><div ref={invoicePdfRef} className="catalog-modal wide document-detail-modal invoice-print-modal" role="dialog" aria-modal="true"><div className="company-print-header">{companyLogoUrl&&<img src={companyLogoUrl} alt={ar?"شعار الشركة":"Company logo"}/>}</div><div className="document-detail-heading"><div><span className="eyebrow">{ar?"تفاصيل الفاتورة":"Invoice details"}</span><h2>{shortDocumentNumber(selectedInvoice.document_number)}</h2><p>{formatDate(selectedInvoice.document_date)}</p></div><div className="catalog-actions">{canWrite&&!editOpen&&!detailEditing&&(selectedInvoice.status==="draft"||selectedInvoice.status==="posted")&&<button type="button" className="catalog-button" disabled={invoiceLinesLoading} onClick={()=>{if(selectedInvoice.status==="posted"){openPostedInvoiceEditor();}else{resetDraftPurchaseEdits(selectedInvoice);setDraftReason("");setDetailEditing(true);}}}><Pencil size={15}/>{ar?"تعديل":"Edit"}</button>}<button className="catalog-button invoice-print-actions icon-only-action" onClick={()=>{setSelectedInvoice(null);setEditOpen(false);setDetailEditing(false);}} title={ar?"إغلاق":"Close"} aria-label={ar?"إغلاق":"Close"}><X size={17}/></button></div></div><div className="document-detail-meta"><div><small>{t.date}</small><strong>{formatDate(selectedInvoice.document_date)}</strong></div><div><small>{t.dueDate}</small><strong>{selectedInvoice.due_date?formatDate(selectedInvoice.due_date):"—"}</strong></div><div><small>{t.supplier}</small><strong>{selectedInvoicePartyName}</strong></div><div><small>{t.status}</small><strong>{selectedInvoice.status==="posted"?t.posted:selectedInvoice.status==="cancelled"?t.cancelled:t.draft}</strong></div>{selectedInvoiceHeaderDiscount>0&&<div><small>{ar?"خصم الفاتورة":"Invoice Discount"}</small><strong>{selectedInvoiceHeaderDiscount.toLocaleString("en-US")}{"\u00A0"}{currencyLabel(selectedInvoice.currency_code,ar)}</strong></div>}<div><small>{t.number}</small><strong>{shortDocumentNumber(selectedInvoice.document_number)}</strong></div></div>{selectedInvoice.status==="posted"&&<div className="document-detail-meta"><div><small>{ar?"إجمالي البنود":"Lines total"}</small><strong>{purchaseLinesTotal.toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:2})}</strong></div><div><small>{ar?"خصم البنود":"Line discounts"}</small><strong>{purchaseLineDiscount.toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:2})}</strong></div><div><small>{ar?"خصم الفاتورة":"Invoice discount"}</small><strong>{purchaseHeaderDiscount.toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:2})}</strong></div><div><small>{ar?"الصافي قبل الضريبة":"Net before tax"}</small><strong>{purchaseNetBeforeTax.toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:2})}</strong></div>{purchaseTax>0&&<div><small>{ar?"الضريبة":"Tax"}</small><strong>{purchaseTax.toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:2})}</strong></div>}<div><small>{ar?"الوارد / المرفوض":"Received / rejected"}</small><strong>{purchaseReceivedUnits.toLocaleString("en-US")} / {purchaseRejectedUnits.toLocaleString("en-US")}</strong></div></div>}{originalNote(selectedInvoice.notes)&&<div className="document-detail-meta"><div className="full"><small>{t.notes}</small><strong>{originalNote(selectedInvoice.notes)}</strong></div></div>}{selectedInvoice.status==="draft"&&canWrite&&detailEditing&&<div className="document-detail-meta"><div className="full"><small>{t.warehouse}</small><div className="catalog-actions"><PlaceholderSelect value={draftWarehouse||metaByInvoice.get(selectedInvoice.id)?.warehouse_id||""} hint={ar?"اختر المخزن":"Select warehouse"} label={t.warehouse} onChange={e=>setDraftWarehouse(e.target.value)}>{selectedInvoiceWarehouseOptions.map(w=><option key={w.id} value={w.id}>{ar?w.name_ar:(w.name_en||w.name_ar)}</option>)}</PlaceholderSelect></div></div></div>}{selectedInvoice.status==="draft"&&canWrite&&detailEditing&&<div className="document-detail-meta"><div className="full"><small>{ar?"خصم الفاتورة":"Invoice Discount"}</small><div className="catalog-actions"><input type="number" min="0" max="100" step="0.01" dir="ltr" placeholder={ar?"النسبة %":"Rate %"} value={draftHeaderDiscountRate} onChange={e=>{const ratev=e.target.value;setDraftHeaderDiscountRate(ratev);setDraftHeaderDiscountAmount(String(Math.round(selectedInvoiceSubtotal*Math.max(0,Number(ratev)||0))/100));}}/><input type="number" min="0" step="0.01" dir="ltr" placeholder={ar?"المبلغ":"Amount"} value={draftHeaderDiscountAmount} onChange={e=>{const amountv=e.target.value;setDraftHeaderDiscountAmount(amountv);setDraftHeaderDiscountRate(selectedInvoiceSubtotal>0?String(Math.round(Number(amountv||0)/selectedInvoiceSubtotal*10000)/100):"");}}/></div></div></div>}<div className="table-wrap document-detail-lines">{invoiceLinesLoading&&<div className="empty-state">{ar?"جارٍ تحميل بنود الفاتورة…":"Loading invoice lines…"}</div>}<table><thead><tr><th>{t.product}</th><th>{t.variant}</th><th>{ar?"الوحدة":"Unit"}</th><th>{t.received}</th><th>{t.accepted}</th><th>{t.rejected}</th><th>{t.price}</th><th>{t.discount}</th><th>{t.total}</th></tr></thead><tbody>{selectedInvoiceDetailLines.map(line=>{const draft=draftLineEdit(line),product=products.find(p=>p.id===draft.product_id);const candidates=products;const suggested=exactSourceProductMatch(line);return <tr key={line.id}><td data-label={t.product}>{selectedInvoice.status==="draft"&&canWrite&&detailEditing?<><><ProductPicker products={candidates.map(p=>({id:p.id,name:productSearchLabel(p),searchText:`${p.sku||""} ${shortDocumentNumber(p.sku||"")} ${p.barcode||""} ${p.name_ar||""} ${p.name_en||""}`}))} value={draft.product_search} placeholder={ar?"ابحث بكود أو اسم الصنف":"Search item code or name"} emptyText={ar?"لا توجد أصناف مطابقة":"No matching items"} onChange={v=>updateDraftProductSearch(line.id,v,candidates)} onPick={id=>{const p=candidates.find(x=>x.id===id);if(p)updateDraftLine(line.id,{product_search:productSearchLabel(p),product_id:p.id,variant_id:p.variants[0]?.id||"",unit_code:p.base_unit,conversion_to_base:"1"});}}/></>{line.legacy_source_item_name&&<small className="operation-subtitle">{ar?"اسم المصدر: ":"Source: "}{line.legacy_source_item_name}</small>}{suggested&&suggested.id!==draft.product_id&&selectedInvoice.status==="draft"&&canWrite&&detailEditing&&<div className="invoice-line-suggestion"><small>{ar?"مطابقة مقترحة: ":"Suggested match: "}{ar?suggested.name_ar:(suggested.name_en||suggested.name_ar)}</small><button type="button" className="catalog-button" onClick={()=>updateDraftLine(line.id,{product_search:productSearchLabel(suggested),product_id:suggested.id,variant_id:suggested.variants[0]?.id||"",unit_code:suggested.base_unit,conversion_to_base:"1"})}>{ar?"استخدم المطابقة":"Use match"}</button></div>}{lineErrors[line.id]&&<small className="invoice-line-error" role="alert">{lineErrors[line.id]}</small>}</>:<><span style={{display:"inline-flex",alignItems:"center",gap:6}}>{lineProductImages[line.product_id]&&<ProductImageButton label={`${ar?"عرض صورة":"View image of"} ${line.productName}`} onOpen={()=>setLineImageViewer({url:lineProductImages[line.product_id],title:line.productName,mime:"image/jpeg"})}/>}{line.productName}</span></>}</td><td data-label={t.variant}>{selectedInvoice.status==="draft"&&canWrite&&detailEditing&&product?.variants.length?<VariantColorField productId={product.id} variants={product.variants} colors={colors} value={draft.variant_id} onChange={variantId=>updateDraftLine(line.id,{variant_id:variantId})} onCatalogueChanged={()=>void reloadColors(true)} canManageColors={canWrite} language={language}/>:line.variantName||"—"}</td><td data-label={ar?"الوحدة":"Unit"}>{selectedInvoice.status==="draft"&&canWrite&&detailEditing&&product?<select value={draft.unit_code} onChange={e=>{const u=product.units.find(x=>x.unit_code===e.target.value&&x.is_purchase_unit);updateDraftLine(line.id,{unit_code:e.target.value,conversion_to_base:String(e.target.value===product.base_unit?1:u?.conversion_to_base||1)});}}><option value={product.base_unit}>{unitName(product.base_unit)}</option>{product.units.filter(u=>u.is_purchase_unit&&u.unit_code!==product.base_unit).map(u=><option key={u.id} value={u.unit_code}>{unitName(u.unit_code)}</option>)}</select>:line.unitCode||"—"}</td><td data-label={t.received}>{selectedInvoice.status==="draft"&&canWrite&&detailEditing?<input type="number" min="0.0001" step="0.0001" value={draft.received_quantity} onChange={e=>updateDraftLine(line.id,{received_quantity:e.target.value,quantity:e.target.value,accepted_quantity:String(Math.max(0,(Number(e.target.value)||0)-(Number(draft.rejected_quantity)||0)))})}/>:Number(line.received_quantity??line.quantity).toLocaleString("en-US")}</td><td data-label={t.accepted}>{selectedInvoice.status==="draft"&&canWrite&&detailEditing?<strong className="accepted-derived">{Math.max(0,(Number(draft.received_quantity)||0)-(Number(draft.rejected_quantity)||0)).toLocaleString("en-US")}</strong>:Number(line.accepted_quantity??line.quantity).toLocaleString("en-US")}</td><td data-label={t.rejected}>{selectedInvoice.status==="draft"&&canWrite&&detailEditing?<input type="number" min="0" step="0.0001" value={draft.rejected_quantity} onChange={e=>updateDraftLine(line.id,{rejected_quantity:e.target.value,accepted_quantity:String(Math.max(0,(Number(draft.received_quantity)||0)-(Number(e.target.value)||0)))})}/>:Number(line.rejected_quantity??0).toLocaleString("en-US")}</td><td data-label={t.price}>{selectedInvoice.status==="draft"&&canWrite&&detailEditing?<input type="number" min="0" step="0.01" value={draft.unit_price} onChange={e=>updateDraftLine(line.id,{unit_price:e.target.value})}/>:Number(line.unit_price).toLocaleString("en-US")}</td><td data-label={t.discount}>{selectedInvoice.status==="draft"&&canWrite&&detailEditing?<><input type="number" min="0" step="0.01" value={draft.discount_amount} onChange={e=>updateDraftLine(line.id,{discount_amount:e.target.value})}/><input type="number" min="0" max="100" step="0.01" dir="ltr" placeholder="%" title={ar?"خصم البند (%)":"Line discount (%)"} value={Number(draft.accepted_quantity)>0&&Number(draft.unit_price)>0&&Number(draft.discount_amount)>0?String(Math.round(Number(draft.discount_amount)/(Number(draft.accepted_quantity)*Number(draft.unit_price))*10000)/100):""} onChange={e=>{const ratev=Math.max(0,Math.min(100,Number(e.target.value)||0));updateDraftLine(line.id,{discount_amount:String(Math.round(Math.max(0,Number(draft.accepted_quantity)||0)*Math.max(0,Number(draft.unit_price)||0)*ratev)/100)});}}/></>:Number(line.discount_amount).toLocaleString("en-US")}</td><td data-label={t.total}>{(Math.max(0,Number(draft.accepted_quantity)||0)*Math.max(0,Number(draft.unit_price)||0)-Math.max(0,Number(draft.discount_amount)||0)).toLocaleString("en-US")}</td></tr>;})}</tbody><tfoot><tr><th>{ar?"الإجمالي":"Total"}: {selectedInvoiceDetailLines.length}</th><th/><th/><th className={selectedInvoiceDetailLines.reduce((s,line)=>s+Number(line.received_quantity??line.quantity??0),0)<0?"negative-value":""}>{selectedInvoiceDetailLines.reduce((s,line)=>s+Number(line.received_quantity??line.quantity??0),0).toLocaleString("en-US")}</th><th className={selectedInvoiceDetailLines.reduce((s,line)=>s+Number(line.accepted_quantity??line.quantity??0),0)<0?"negative-value":""}>{selectedInvoiceDetailLines.reduce((s,line)=>s+Number(line.accepted_quantity??line.quantity??0),0).toLocaleString("en-US")}</th><th className={selectedInvoiceDetailLines.reduce((s,line)=>s+Number(line.rejected_quantity??0),0)<0?"negative-value":""}>{selectedInvoiceDetailLines.reduce((s,line)=>s+Number(line.rejected_quantity??0),0).toLocaleString("en-US")}</th><th/><th className={selectedInvoiceDetailLines.reduce((s,line)=>s+Number(line.discount_amount||0),0)<0?"negative-value":""}>{selectedInvoiceDetailLines.reduce((s,line)=>s+Number(line.discount_amount||0),0).toLocaleString("en-US")}</th><th className={selectedInvoiceDetailLines.reduce((s,line)=>s+Number(line.line_total||0),0)<0?"negative-value":""}>{selectedInvoiceDetailLines.reduce((s,line)=>s+Number(line.line_total||0),0).toLocaleString("en-US")}{"\u00A0"}{currencyLabel(selectedInvoice.currency_code,ar)}</th></tr></tfoot></table></div>{dirtyLineIds.length>0&&selectedInvoice.status==="draft"&&detailEditing&&<div className="notice">{ar?"لديك بنود معدّلة لم تحفظ بعد. احفظ كل بند قبل الترحيل.":"You have unsaved line changes. Save each line before posting."}</div>}{selectedInvoice.status==="draft"&&canWrite&&detailEditing&&<div className="voucher-match-panel"><p className="caption">{ar?"عدّل البنود ثم اضغط حفظ التعديلات لتسجيل كل التغييرات مع سبب واحد.":"Edit the lines, then press Save changes to record all edits with one reason."}</p><div className="catalog-form"><label className="full">{ar?"سبب التعديل":"Reason for edit"}<textarea rows={2} maxLength={500} value={draftReason} onChange={e=>setDraftReason(e.target.value)} placeholder={ar?"اكتب سبب التعديل (مطلوب عند الحفظ)":"Enter the reason for the edit (required to save)"}/></label></div></div>}{selectedInvoice.status==="draft"&&canWrite&&detailEditing&&<div className="catalog-form-actions"><button type="button" className="catalog-button" onClick={()=>resetDraftPurchaseEdits(selectedInvoice)}>{ar?"إلغاء":"Cancel"}</button><button type="button" className="catalog-button primary" disabled={lineSaving!==""||(dirtyLineIds.length===0&&!((draftWarehouse||metaByInvoice.get(selectedInvoice.id)?.warehouse_id||"")!==(metaByInvoice.get(selectedInvoice.id)?.warehouse_id||""))&&Math.abs(Math.max(0,Number(draftHeaderDiscountAmount)||0)-Math.max(0,Number(selectedInvoice.header_discount_amount||0)))<0.000001)} onClick={()=>void saveAllDraftInvoiceLines()}><Save size={15}/>{lineSaving!==""?"…":(ar?"حفظ التعديلات":"Save changes")}</button></div>}{error&&<div className="auth-message error" role="alert">{error}</div>}{notice&&<div className="auth-message success" role="status">{notice}</div>}{selectedInvoiceHeaderDiscount>0&&<div className="document-detail-total"><span>{ar?"خصم الفاتورة":"Invoice Discount"}</span><strong>-{selectedInvoiceHeaderDiscount.toLocaleString("en-US")}{"\u00A0"}{currencyLabel(selectedInvoice.currency_code,ar)}</strong></div>}{freightDetailLines.map((line,i)=><div className="document-detail-total" key={`freight-${i}`}><span>{line.description}</span><strong>{line.amount.toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})}{"\u00A0"}{currencyLabel(selectedInvoice.currency_code,ar)}</strong></div>)}{invoiceAdditionalCosts.map(cost=><div className="document-detail-total" key={`${cost.account_code}|${cost.currency_code}`}><span>{ar?cost.label_ar:cost.label_en}</span><strong className={(cost.amount<0?"negative-value":"")}>{cost.amount<0?"-":""}{Math.abs(cost.amount).toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})}{"\u00A0"}{currencyLabel(selectedInvoice.currency_code,ar)}</strong></div>)}<div className="document-detail-total"><span>{t.total}</span><strong className={((selectedInvoiceDraftTotal)<0?"negative-value":"")}>{selectedInvoiceDraftTotal.toLocaleString("en-US")}{"\u00A0"}{currencyLabel(selectedInvoice.currency_code,ar)}</strong></div>{selectedInvoice.status==="posted"&&<div className="document-detail-related"><h3>{ar?"سندات الدفع المرتبطة":"Linked Payment Vouchers"}</h3><div className="table-wrap"><table><thead><tr><th>{ar?"رقم السند":"Voucher No."}</th><th>{ar?"التاريخ":"Date"}</th><th>{ar?"المبلغ المخصص":"Allocated Amount"}</th><th>{ar?"الحالة":"Status"}</th></tr></thead><tbody>{purchaseInvoiceVouchers.map(v=><tr key={v.id}><td>{shortDocumentNumber(v.docNumber)}</td><td>{v.docDate?formatDate(v.docDate):"—"}</td><td className={((v.amount)<0?"negative-value":"")}>{v.amount.toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})}{"\u00A0"}{currencyLabel(selectedInvoice.currency_code,ar)}</td><td>{docStatusLabel(v.status,ar)}</td></tr>)}</tbody><tfoot><tr><th>{ar?"الإجمالي":"Total"}: {purchaseInvoiceVouchers.length}</th><th/><th className={purchaseInvoiceVouchers.reduce((s,v)=>s+Number(v.amount||0),0)<0?"negative-value":""}>{purchaseInvoiceVouchers.reduce((s,v)=>s+Number(v.amount||0),0).toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})}{"\u00A0"}{currencyLabel(selectedInvoice.currency_code,ar)}</th><th/></tr></tfoot></table>{purchaseInvoiceVouchers.length===0&&<div className="empty-state">{ar?"لا توجد سندات دفع مرتبطة بهذه الفاتورة.":"No linked payment vouchers for this invoice."}</div>}</div></div>}{selectedInvoice.status==="posted"&&<div className="document-detail-related"><h3>{ar?"المستندات المرتبطة":"Related Documents"}</h3><div className="table-wrap"><table><thead><tr><th>{ar?"النوع":"Type"}</th><th>{ar?"الرقم":"Number"}</th><th>{ar?"التاريخ":"Date"}</th><th>{ar?"الحالة":"Status"}</th><th>{ar?"المبلغ":"Amount"}</th></tr></thead><tbody>{invoiceRelatedDocs.map((d,i)=><tr key={d.kind+d.number+i}><td>{d.kind==="return"?(ar?"فاتورة مرتجع":"Return invoice"):d.kind==="receipt"?(ar?"سند استلام":"Goods receipt"):(ar?"أمر مرتبط":"Linked order")}</td><td>{shortDocumentNumber(d.number)}</td><td>{d.date?formatDate(d.date):"—"}</td><td>{docStatusLabel(d.status,ar)}</td><td>{d.amount===null?"—":`${Number(d.amount).toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})}\u00A0${currencyLabel(d.currency||selectedInvoice.currency_code,ar)}`}</td></tr>)}</tbody></table>{invoiceRelatedDocs.length===0&&<div className="empty-state">{ar?"لا توجد مستندات مرتبطة أخرى بهذه الفاتورة.":"No other related documents for this invoice."}</div>}</div></div>}<DocumentAttachmentsPanel entityType="trade_document" entityId={selectedInvoice.id} canManage={canWrite} language={language}/>{lineImageViewer&&<AttachmentViewer target={lineImageViewer} language={language} onClose={()=>setLineImageViewer(null)}/>}<div className="catalog-form-actions invoice-print-actions">{selectedInvoice.status==="draft"&&canWrite&&detailEditing&&<button className="catalog-button primary" onClick={()=>void post(selectedInvoice.id)} disabled={posting===selectedInvoice.id||lineSaving!==""||dirtyLineIds.length>0} title={posting===selectedInvoice.id?t.posting:t.post} aria-label={posting===selectedInvoice.id?t.posting:t.post}><CheckCircle2 size={15}/>{posting===selectedInvoice.id?t.posting:t.post}</button>}<button className="catalog-button primary" onClick={()=>{const data=buildSelectedInvoiceDocument();if(!data)return;void printInvoiceDocument(data).then(opened=>{if(!opened)window.print();});}} title={t.print} aria-label={t.print}><Printer size={15}/>{t.print}</button><ShareDocumentMenu language={language} onShare={shareInvoicePdf} busy={pdfBusy} /><button className="catalog-button" onClick={()=>setSelectedInvoice(null)} title={ar?"إغلاق":"Close"} aria-label={ar?"إغلاق":"Close"}>{ar?"إغلاق":"Close"}</button></div></div></div>}
  {editOpen&&selectedInvoice&&<div className="modal-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget&&!editSaving)setEditOpen(false);}}><div className="catalog-modal wide" role="dialog" aria-modal="true"><div style={{display:"flex",justifyContent:"space-between",alignItems:"center"}}><h2>{t.editPosted} · {shortDocumentNumber(selectedInvoice.document_number)}</h2><button type="button" className="catalog-button icon-only-action" onClick={()=>setEditOpen(false)} disabled={editSaving}><X size={17}/></button></div><div className="notice"><span className="notice-dot"/>{t.editWarning}</div><form onSubmit={savePostedInvoiceEdit}><div className="catalog-form"><label>{t.date}<DateInput type="date" value={editDate} onChange={e=>setEditDate(e.target.value)} required/></label><label>{t.dueDate}<DateInput type="date" min={editDate} value={editDueDate} onChange={e=>setEditDueDate(e.target.value)}/></label><label>{t.supplier}<select value={editPartyId} onChange={e=>setEditPartyId(e.target.value)}>{parties.filter(p=>["supplier","both","subcontractor"].includes(p.party_kind)).map(p=><option key={p.id} value={p.id}>{ar?p.name_ar:(p.name_en||p.name_ar)}</option>)}</select></label><label>{t.warehouse}<select value={editWarehouseId} onChange={e=>setEditWarehouseId(e.target.value)}>{warehouses.map(w=><option key={w.id} value={w.id}>{ar?w.name_ar:(w.name_en||w.name_ar)}</option>)}</select></label><label>{ar?"خصم الفاتورة (مبلغ)":"Invoice Discount (Amount)"}<input type="number" min="0" step="0.01" dir="ltr" value={editHeaderDiscount} onChange={e=>setEditHeaderDiscount(e.target.value)} required/></label><FormNotes value={editNotes} onChange={setEditNotes} label={t.notes} maxLength={1000}/>{editHistory.length>0&&<div className="notice" style={{display:"block"}}><strong>{ar?"سجل التعديلات":"Edit history"}</strong><ul style={{margin:"4px 0 0",paddingInlineStart:16}}>{editHistory.map((row,index)=><li key={index} className="operation-subtitle">{[new Date(row.created_at).toLocaleString(ar?"ar-EG":"en-GB"),row.action,row.reason].filter(Boolean).join(" — ")}</li>)}</ul></div>}<label className="full">{t.editReason}<textarea rows={2} value={editReason} onChange={e=>setEditReason(e.target.value)} required maxLength={500}/></label></div>{editLinesLocked&&<div className="notice"><span className="notice-dot"/>{t.linesLocked}</div>}{(!editLinesLocked||selectedInvoiceDetailLines.some(line=>!metaByInvoice.get(selectedInvoice.id)?.purchase_order_id&&!line.receiptLinked))&&<div className="notice"><span className="notice-dot"/>{t.linesHint}</div>}{!metaByInvoice.get(selectedInvoice.id)?.purchase_order_id&&<div className="catalog-actions" style={{marginBottom:10}}><button type="button" className="catalog-button primary" disabled={editSaving} onClick={()=>setEditLines(rows=>[...rows,{id:crypto.randomUUID(),isNew:true,product_id:"",product_search:"",variant_id:"",unit_code:"",conversion_to_base:"1",received_quantity:"",accepted_quantity:"",rejected_quantity:"0",unit_price:"",discount_amount:"0"}])}><Plus size={15}/>{ar?"إضافة بند":"Add Line"}</button></div>}<div className="table-wrap"><table><thead><tr><th>{t.product}</th><th>{t.received}</th><th>{t.accepted}</th><th>{t.rejected}</th><th>{t.price}</th><th>{t.discount}</th><th>{t.total}</th><th>{ar?"إجراء":"Action"}</th></tr></thead><tbody>{editLines.map(editLine=>{const detail=selectedInvoiceDetailLines.find(line=>line.id===editLine.id);const lineLocked=!!detail&&(!!metaByInvoice.get(selectedInvoice.id)?.purchase_order_id||detail.receiptLinked);const chosenProduct=products.find(p=>p.id===editLine.product_id);const lineTotal=(Number(editLine.accepted_quantity)||0)*(Number(editLine.unit_price)||0)-(Number(editLine.discount_amount)||0);return <tr key={editLine.id}><td data-label={t.product}>{lineLocked||editLine.remove?<><strong>{detail?.productName||editLine.product_search||"—"}</strong>{detail&&<small className="operation-subtitle">{[detail.sku,detail.variantName,detail.unitCode].filter(Boolean).join(" · ")}</small>}</>:(editSaving?<strong>{editLine.product_search||"—"}</strong>:<><ProductPicker products={products.map(p=>({id:p.id,name:productSearchLabel(p),searchText:`${p.sku||""} ${shortDocumentNumber(p.sku||"")} ${p.barcode||""} ${p.name_ar||""} ${p.name_en||""}`}))} value={editLine.product_search} placeholder={ar?"ابحث بكود أو اسم الصنف":"Search item code or name"} emptyText={ar?"لا توجد أصناف مطابقة":"No matching items"} onChange={v=>setEditLines(rows=>rows.map(row=>row.id===editLine.id?{...row,product_search:v}:row))} onPick={id=>{const p=products.find(x=>x.id===id);if(p)setEditLines(rows=>rows.map(row=>row.id===editLine.id?{...row,product_id:p.id,product_search:productSearchLabel(p),variant_id:p.variants[0]?.id||"",unit_code:p.base_unit,conversion_to_base:"1"}:row));}}/>
{chosenProduct&&<><VariantColorField productId={chosenProduct.id} variants={chosenProduct.variants} colors={colors} value={editLine.variant_id} onChange={variantId=>setEditLines(rows=>rows.map(row=>row.id===editLine.id?{...row,variant_id:variantId}:row))} onCatalogueChanged={()=>void reloadColors(true)} canManageColors={canWrite} language={language}/><select value={editLine.unit_code} onChange={e=>{const u=chosenProduct.units.find(x=>x.unit_code===e.target.value&&x.is_purchase_unit);setEditLines(rows=>rows.map(row=>row.id===editLine.id?{...row,unit_code:e.target.value,conversion_to_base:String(e.target.value===chosenProduct.base_unit?1:u?.conversion_to_base||1)}:row));}}><option value="">{ar?"الوحدة":"Unit"}</option><option value={chosenProduct.base_unit}>{unitName(chosenProduct.base_unit)}</option>{chosenProduct.units.filter(u=>u.is_purchase_unit&&u.unit_code!==chosenProduct.base_unit).map(u=><option key={u.id} value={u.unit_code}>{unitName(u.unit_code)}</option>)}</select></>}</>)}</td><td data-label={t.received}><input type="number" min="0.0001" step="0.0001" value={editLine.received_quantity} disabled={lineLocked||editSaving||!!editLine.remove} onChange={e=>setEditLines(rows=>rows.map(row=>row.id===editLine.id?{...row,received_quantity:e.target.value,accepted_quantity:String(Math.max(0,(Number(e.target.value)||0)-(Number(row.rejected_quantity)||0)))}:row))} aria-label={`${t.received} — ${detail?.productName||""}`}/></td><td data-label={t.accepted}><strong className="accepted-derived">{Math.max(0,(Number(editLine.received_quantity)||0)-(Number(editLine.rejected_quantity)||0)).toLocaleString("en-US")}</strong></td><td data-label={t.rejected}><input type="number" min="0" step="0.0001" value={editLine.rejected_quantity} disabled={lineLocked||editSaving||!!editLine.remove} onChange={e=>setEditLines(rows=>rows.map(row=>row.id===editLine.id?{...row,rejected_quantity:e.target.value,accepted_quantity:String(Math.max(0,(Number(row.received_quantity)||0)-(Number(e.target.value)||0)))}:row))} aria-label={`${t.rejected} — ${detail?.productName||""}`}/></td><td data-label={t.price}><input type="number" min="0" step="0.01" value={editLine.unit_price} disabled={lineLocked||editSaving||!!editLine.remove} onChange={e=>setEditLines(rows=>rows.map(row=>row.id===editLine.id?{...row,unit_price:e.target.value}:row))} aria-label={`${t.price} — ${detail?.productName||""}`}/></td><td data-label={t.discount}><input type="number" min="0" step="0.01" value={editLine.discount_amount} disabled={lineLocked||editSaving||!!editLine.remove} onChange={e=>setEditLines(rows=>rows.map(row=>row.id===editLine.id?{...row,discount_amount:e.target.value}:row))} aria-label={`${t.discount} — ${detail?.productName||""}`}/></td><td data-label={t.total} className={lineTotal<0?"negative-value":""}>{lineTotal.toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})}{"\u00A0"}{currencyLabel(selectedInvoice.currency_code,ar)}</td><td>{!lineLocked&&<button type="button" className="catalog-button" disabled={editSaving} onClick={()=>setEditLines(rows=>rows.map(row=>row.id===editLine.id?{...row,remove:!row.remove}:row))}>{editLine.remove?(ar?"استعادة البند":"Restore line"):(ar?"حذف البند":"Remove line")}</button>}</td></tr>;})}</tbody><tfoot><tr><th>{ar?"الإجمالي":"Total"}: {editActiveLines.length}</th><th className={editActiveLines.reduce((s,line)=>s+(Number(line.received_quantity)||0),0)<0?"negative-value":""}>{editActiveLines.reduce((s,line)=>s+(Number(line.received_quantity)||0),0).toLocaleString("en-US")}</th><th className={editActiveLines.reduce((s,line)=>s+(Number(line.accepted_quantity)||0),0)<0?"negative-value":""}>{editActiveLines.reduce((s,line)=>s+(Number(line.accepted_quantity)||0),0).toLocaleString("en-US")}</th><th className={editActiveLines.reduce((s,line)=>s+(Number(line.rejected_quantity)||0),0)<0?"negative-value":""}>{editActiveLines.reduce((s,line)=>s+(Number(line.rejected_quantity)||0),0).toLocaleString("en-US")}</th><th/><th className={editActiveLines.reduce((s,line)=>s+(Number(line.discount_amount)||0),0)<0?"negative-value":""}>{editActiveLines.reduce((s,line)=>s+(Number(line.discount_amount)||0),0).toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})}</th><th className={editActiveLines.reduce((s,line)=>s+(Number(line.accepted_quantity)||0)*(Number(line.unit_price)||0)-(Number(line.discount_amount)||0),0)<0?"negative-value":""}>{editActiveLines.reduce((s,line)=>s+(Number(line.accepted_quantity)||0)*(Number(line.unit_price)||0)-(Number(line.discount_amount)||0),0).toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})}{"\u00A0"}{currencyLabel(selectedInvoice.currency_code,ar)}</th><th/></tr></tfoot></table></div>{editQtyMismatch&&<div className="auth-message error" role="alert">{ar?"المقبول + المرفوض يجب أن يساوي الوارد في كل بند.":"Accepted plus rejected must equal received on every line."}</div>}{error&&<div className="auth-message error" role="alert">{error}</div>}<div className="catalog-form-actions"><button type="button" className="catalog-button" onClick={()=>setEditOpen(false)} disabled={editSaving}>{t.closeWithoutSaving}</button><button type="submit" className="catalog-button primary" disabled={editSaving||!editReason.trim()}>{editSaving?t.editing:t.saveEdit}</button></div></form></div></div>}
  {show&&<div className="modal-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget)closeNewInvoice();}}><div className="catalog-modal invoice-entry-modal purchase-entry-modal" role="dialog" aria-modal="true"><div style={{display:"flex",justifyContent:"space-between",alignItems:"center"}}><h2><ReceiptText size={18} style={{verticalAlign:"middle",marginInlineEnd:8}}/>{t.new}</h2><button type="button" className="catalog-button icon-only-action" onClick={closeNewInvoice} title={ar?"إغلاق":"Close"} aria-label={ar?"إغلاق":"Close"}><X size={17}/></button></div><form onSubmit={create}>
  <div className="auth-message success" style={{marginTop:8}}>{ar?"قيمة الفاتورة ومستحق المورد = الكمية × سعر الوحدة − خصم البند، وكل الكمية تدخل المخزون عند الترحيل. أي كمية مرفوضة تُسجَّل من نافذة تعديل الفاتورة بعد الترحيل دون أن تغيّر قيمتها.":"Invoice value and supplier payable = quantity × unit price − line discount, and the full quantity enters stock when posted. Any rejected quantity is recorded later from the posted invoice editor without changing its value."}</div>
  <div className="catalog-form">
   <div className="full invoice-head-grid"><label>{t.supplier}<SearchSelect value={oneStepDraft.party_id} required placeholder={ar?"اختر المورد — اكتب للبحث":"Select supplier — type to search"} onChange={id=>setOneStepDraft(v=>({...v,party_id:id}))} options={parties.filter(p=>p.party_kind==="supplier"||p.party_kind==="both").map(p=>({id:p.id,name:ar?p.name_ar:(p.name_en||p.name_ar),searchText:`${p.name_ar} ${p.name_en||""}`,meta:partyBalanceLabel(partyBalances.get(p.id),baseCurrency,ar,p.party_kind)}))}/></label><label>{t.date}<DateInput type="date" value={oneStepDate} onChange={e=>setOneStepDate(e.target.value)} required/></label><label>{t.warehouse}<SearchSelect value={oneStepDraft.warehouse_id} required placeholder={ar?"المخزن — اكتب للبحث":"Warehouse — type to search"} onChange={id=>setOneStepDraft(v=>({...v,warehouse_id:id}))} options={warehouses.map(w=>({id:w.id,name:ar?w.name_ar:(w.name_en||w.name_ar),searchText:`${w.name_ar} ${w.name_en||""}`}))}/></label><label>{ar?"العملة":"Currency"}<select value={oneStepDraft.currency_code} required title={ar?"العملة الافتراضية للفرع — يمكن تغييرها":"Branch default currency — you can change it"} onChange={e=>setOneStepDraft(v=>({...v,currency_code:e.target.value}))}><option value="">{ar?"اختر العملة":"Select currency"}</option>{currencies.map(x=><option key={x.code} value={x.code}>{ar?x.name_ar:x.name_en}</option>)}</select></label>{oneStepDraft.currency_code&&oneStepDraft.currency_code!==baseCurrency&&<label>{ar?"سعر الصرف":"Exchange Rate"}<input type="number" min="0.000001" step="0.000001" value={oneStepDraft.exchange_rate} onChange={e=>setOneStepDraft(v=>({...v,exchange_rate:e.target.value}))} required/></label>}</div>
   <div className="full invoice-tools-row"><label className="one-step-auto-stock"><input type="checkbox" checked={oneStepDraft.auto_stock_effect} onChange={e=>{const checked=e.target.checked;rememberInvoicePostImmediately(checked);setOneStepDraft(v=>({...v,auto_stock_effect:checked}));}}/><span>{ar?"حفظ وترحيل الفاتورة فوراً (إضافة المقبول للمخزون وترحيل القيد)":"Save and post the invoice immediately (add accepted stock and post the journal)"}</span></label>   <label>{t.barcodeScan}<div className="barcode-scan-controls"><input dir="ltr" autoFocus value={barcodeInput} onChange={e=>setBarcodeInput(e.target.value)} onKeyDown={e=>{if(e.key==="Enter"){e.preventDefault();scanBarcode();}}} placeholder="EAN / UPC / SKU"/><button type="button" className="catalog-button" onClick={()=>setCameraOpen(true)}><Camera size={15}/>{ar?"فتح الكاميرا":"Open camera"}</button></div></label></div>{!oneStepDraft.auto_stock_effect&&<div className="full notice"><span className="notice-dot"/>{ar?"الفاتورة ستُحفظ كمسودة: لا يدخل شيء إلى المخزون ولا يُرحَّل قيد الآن. تُحفظ الكمية كما أدخلتها وتدخل المخزون عند الترحيل اللاحق من سجل الفواتير.":"The invoice will be saved as a draft: nothing enters stock and no journal is posted now. The quantity is stored as entered and enters stock when you post it later from the invoice register."}</div>}<div className="full one-step-lines"><div className="one-step-lines-head"><strong>{ar?"بنود الفاتورة":"Invoice Lines"}</strong><button type="button" className="catalog-button" onClick={()=>{setError("");setNewProductDraft({name_ar:"",name_en:"",base_unit:"",barcode:""});setNewProductOpen(true);}}><Plus size={14}/>{ar?"خامة جديدة":"New material"}</button></div>
    {oneStepLines.map(line=><div className="one-step-line purchase-line" key={line.id}>
     <label>{t.product}<div className="purchase-item-select"><ProductPicker products={warehouseProducts.map(p=>({id:p.id,name:productSearchLabel(p),searchText:`${p.sku||""} ${shortDocumentNumber(p.sku||"")} ${p.barcode||""} ${p.name_ar||""} ${p.name_en||""}`}))} value={line.product_search} placeholder={ar?"ابحث بالكود أو اسم الصنف…":"Search by code or item name…"} emptyText={ar?"لا توجد أصناف مطابقة":"No matching items"} required onChange={v=>setOneStepLines(prev=>prev.map(x=>{if(x.id!==line.id)return x;const m=warehouseProducts.find(p=>productSearchLabel(p)===v);return {...x,product_search:v,product_id:m?.id||"",variant_id:m?.variants[0]?.id||"",unit_code:m?.base_unit||"",conversion_to_base:"1"};}))} onPick={id=>setOneStepLines(prev=>prev.map(x=>{if(x.id!==line.id)return x;const product=warehouseProducts.find(p=>p.id===id);return product?{...x,product_id:id,product_search:productSearchLabel(product),variant_id:product.variants[0]?.id||"",unit_code:product.base_unit,conversion_to_base:"1"}:x;}))}/></div></label><label>{ar?"الوحدة":"Unit"}<PlaceholderSelect value={line.unit_code||products.find(p=>p.id===line.product_id)?.base_unit||""} required hint={ar?"اختر الوحدة":"Select unit"} onChange={e=>{const product=products.find(p=>p.id===line.product_id);const mapping=product?.units.find(u=>u.unit_code===e.target.value&&u.is_purchase_unit);setOneStepLines(v=>v.map(x=>x.id===line.id?{...x,unit_code:e.target.value,conversion_to_base:String(mapping?.conversion_to_base||1)}:x));}}>{(()=>{const product=products.find(p=>p.id===line.product_id);return product?[<option key={product.base_unit} value={product.base_unit}>{unitName(product.base_unit)}</option>,...product.units.filter(u=>u.is_purchase_unit&&u.unit_code!==product.base_unit).map(u=><option key={u.id} value={u.unit_code}>{unitName(u.unit_code)}</option>)]:[];})()}</PlaceholderSelect></label>{(()=>{const lineProduct=products.find(p=>p.id===line.product_id);return !!lineProduct&&(!!lineProduct.variants.length||!!lineProduct.has_colors);})()&&<label>{t.variant}<VariantColorField productId={line.product_id} variants={products.find(p=>p.id===line.product_id)?.variants||[]} hasColors={!!products.find(p=>p.id===line.product_id)?.has_colors} colors={colors} value={line.variant_id} onChange={variantId=>setOneStepLines(v=>v.map(x=>x.id===line.id?{...x,variant_id:variantId}:x))} onCatalogueChanged={()=>void reloadColors(true)} canManageColors={canWrite} language={language}/></label>}
     <label>{t.received}<input type="number" min="0.0001" step="0.0001" value={line.quantity} onChange={e=>setOneStepLines(v=>v.map(x=>x.id===line.id?{...x,quantity:e.target.value,accepted:e.target.value}:x))} required/></label>
     
     <label>{t.price}<input type="number" min="0.01" step="0.01" value={line.price} onChange={e=>setOneStepLines(v=>v.map(x=>x.id===line.id?{...x,price:e.target.value}:x))} required/></label>
     <label>{t.discount}<span className="one-step-discount"><input type="number" min="0" max={Math.max(0,Number(line.quantity)*Number(line.price))} step="0.01" value={line.discount} onChange={e=>setOneStepLines(v=>v.map(x=>x.id===line.id?{...x,discount:e.target.value}:x))}/><input type="number" min="0" max="100" step="0.01" dir="ltr" placeholder="%" title={ar?"خصم البند (%)":"Line discount (%)"} value={Number(line.quantity)>0&&Number(line.price)>0&&Number(line.discount)>0?String(Math.round(Number(line.discount)/(Number(line.quantity)*Number(line.price))*10000)/100):""} onChange={e=>{const ratev=Math.max(0,Math.min(100,Number(e.target.value)||0));setOneStepLines(v=>v.map(x=>x.id===line.id?{...x,discount:String(Math.round(Math.max(0,Number(x.quantity)||0)*Math.max(0,Number(x.price)||0)*ratev)/100)}:x));}}/></span></label>
     <label className="line-total-cell">{t.total}<strong>{lineTotalValue(line).toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:2})}</strong></label><button type="button" className="catalog-button row-icon-button" data-tooltip={ar?"إضافة بند":"Add line"} aria-label={ar?"إضافة بند":"Add line"} onClick={()=>setOneStepLines(v=>[...v,{id:crypto.randomUUID(),product_id:"",product_search:"",variant_id:"",quantity:"",price:"",discount:"",unit_code:"",conversion_to_base:"1"}])}><Plus size={14}/></button><button type="button" className="catalog-button row-icon-button is-danger" data-tooltip={ar?"حذف البند":"Remove line"} aria-label={ar?"حذف البند":"Remove line"} disabled={oneStepLines.length===1} onClick={()=>setOneStepLines(v=>v.filter(x=>x.id!==line.id))}><X size={14}/></button>
    </div>)}
    
   </div>
   <div className="full voucher-amount-row"><label>{ar?"خصم الفاتورة (%)":"Invoice Discount (%)"}<input type="number" min="0" max="100" step="0.01" dir="ltr" value={oneStepDraft.header_discount_rate} onChange={e=>{const ratev=e.target.value;setOneStepDraft(v=>({...v,header_discount_rate:ratev,header_discount_amount:String(Math.round(invoiceSubtotalAfterLineDiscounts*Math.max(0,Number(ratev)||0))/100)}));}}/></label>
   <label>{ar?"خصم الفاتورة (مبلغ)":"Invoice Discount (Amount)"}<input type="number" min="0" step="0.01" dir="ltr" value={oneStepDraft.header_discount_amount} onChange={e=>{const amountv=e.target.value;setOneStepDraft(v=>({...v,header_discount_amount:amountv,header_discount_rate:invoiceSubtotalAfterLineDiscounts>0?String(Math.round(Number(amountv||0)/invoiceSubtotalAfterLineDiscounts*10000)/100):""}));}}/></label>
   </div><div className="full"><div className="one-step-lines-head"><strong>{ar?"مصروفات شحن وإكراميات":"Freight & Handling"}</strong><button type="button" className="catalog-button" onClick={()=>setFreightLines(v=>[...v,{description:"",amount:""}])}><Plus size={14}/>{ar?"إضافة بند":"Add Line"}</button></div>{freightLines.map((line,i)=><div key={i} className="catalog-actions" style={{marginTop:6}}><input value={line.description} onChange={e=>setFreightLines(v=>v.map((x,j)=>j===i?{...x,description:e.target.value}:x))} placeholder={ar?"البيان (شحن / إكراميات…)":"Description (shipping / gratuities…)"} maxLength={200} style={{flex:2}}/><input type="number" min="0" step="0.01" dir="ltr" value={line.amount} onChange={e=>setFreightLines(v=>v.map((x,j)=>j===i?{...x,amount:e.target.value}:x))} placeholder="0.00" style={{flex:1}}/><button type="button" className="catalog-button icon-only-action" onClick={()=>setFreightLines(v=>v.filter((_,j)=>j!==i))} title={ar?"حذف البند":"Remove line"} aria-label={ar?"حذف البند":"Remove line"}><X size={15}/></button></div>)}{freightLines.length>0&&<div className="caption">{ar?"إجمالي الشحن والإكراميات":"Freight & handling total"}: {oneStepFreight.toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})}{"\u00A0"}{currencyLabel(oneStepDraft.currency_code,ar)} — {ar?"يُرسمل في تكلفة البضاعة ولا يُضاف لمستحق المورد":"capitalized into inventory cost, not added to the supplier payable"}</div>}</div><div className="full invoice-total-row"><div className="invoice-net-total"><span>{ar?"الإجمالي بعد خصم البنود":"Subtotal after line discounts"}</span><strong>{invoiceSubtotalAfterLineDiscounts.toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})}{"\u00A0"}{currencyLabel(oneStepDraft.currency_code,ar)}</strong></div><div className="invoice-net-total"><span>{ar?"صافي الفاتورة بعد الخصم":"Invoice total after discount"}</span><strong className={((invoiceNetTotal)<0?"negative-value":"")}>{invoiceNetTotal.toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})}{"\u00A0"}{currencyLabel(oneStepDraft.currency_code,ar)}</strong></div></div>
   
  <FormNotes value={oneStepNotes} onChange={setOneStepNotes} maxLength={1000} label={ar?"ملاحظات":"Notes"} placeholder={ar?"ملاحظات الفاتورة (اختياري)":"Invoice notes (optional)"}/>
  </div><div className="catalog-form-actions"><button type="button" className="catalog-button" onClick={closeNewInvoice}>{t.closeWithoutSaving}</button><button type="submit" className="catalog-button primary" disabled={!canWrite||saving||(!oneStepDraft.party_id||!oneStepDraft.warehouse_id||!oneStepLines.length||oneStepLines.some(line=>!line.product_id))}>{saving?"…":oneStepDraft.auto_stock_effect?(ar?"حفظ وترحيل الفاتورة":"Save & Post Invoice"):(ar?"حفظ كمسودة":"Save as Draft")}</button></div></form></div></div>}
 {newProductOpen&&<div className="modal-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget)setNewProductOpen(false);}}><div className="catalog-modal" role="dialog" aria-modal="true"><h2>{ar?"إضافة خامة جديدة":"Add new raw material"}</h2><form onSubmit={createPurchaseItem}><div className="catalog-form"><label>{ar?"الاسم بالعربية":"Arabic name"}<input value={newProductDraft.name_ar} onChange={e=>setNewProductDraft(v=>({...v,name_ar:e.target.value}))} required/></label><label>{ar?"الاسم بالإنجليزية":"English name"}<input value={newProductDraft.name_en} onChange={e=>setNewProductDraft(v=>({...v,name_en:e.target.value}))}/></label><label>{ar?"الوحدة الأساسية":"Base unit"}<PlaceholderSelect value={newProductDraft.base_unit} required hint={ar?"اختر الوحدة الأساسية":"Select base unit"} onChange={e=>setNewProductDraft(v=>({...v,base_unit:e.target.value}))}>{units.map(unit=><option key={unit.code} value={unit.code}>{ar?unit.name_ar:unit.name_en}</option>)}</PlaceholderSelect></label><label>{ar?"الباركود":"Barcode"}<div className="barcode-scan-controls"><input dir="ltr" value={newProductDraft.barcode} onChange={e=>setNewProductDraft(v=>({...v,barcode:e.target.value}))}/><button type="button" className="catalog-button" onClick={()=>setNewProductCameraOpen(true)} title={ar?"مسح الباركود بكاميرا الموبايل":"Scan barcode with phone camera"} aria-label={ar?"مسح الباركود بكاميرا الموبايل":"Scan barcode with phone camera"}><Camera size={15}/>{ar?"مسح":"Scan"}</button></div></label><div className="full notice">{ar?"سيتم إنشاء الصنف كخامة وربطه بالمخزن المحدد، ثم ستضيف الفاتورة الكمية المقبولة إلى رصيد المخزون عند الترحيل.":"The item will be created as a raw material in the selected warehouse. Accepted quantity will enter stock when the invoice is posted."}</div></div><div className="catalog-form-actions"><button type="button" className="catalog-button" onClick={()=>setNewProductOpen(false)}>{t.closeWithoutSaving}</button><button className="catalog-button primary" disabled={newProductSaving||!units.length}>{newProductSaving?"…":ar?"إضافة الخامة":"Add material"}</button></div></form></div></div>}
 {newProductCameraOpen&&<BarcodeCameraScanner language={language} onDetected={code=>{setNewProductCameraOpen(false);setNewProductDraft(v=>({...v,barcode:code}));}} onClose={()=>setNewProductCameraOpen(false)}/>}
{cameraOpen&&<BarcodeCameraScanner language={language} onDetected={code=>{setCameraOpen(false);scanBarcode(code);}} onClose={()=>setCameraOpen(false)}/>}
  </section>;
}