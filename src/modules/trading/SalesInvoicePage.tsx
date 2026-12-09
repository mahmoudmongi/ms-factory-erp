import { formatDate, shortDocumentNumber } from "../../lib/format";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Plus, ReceiptText, CheckCircle2, XCircle, X, Printer, Camera, Share2, FileSpreadsheet, Save, Pencil } from "lucide-react";
import BarcodeCameraScanner from "../../components/BarcodeCameraScanner";
import DateRangeFilter from "../../components/DateRangeFilter";
import ProductPicker from "../../components/ProductPicker";
import SearchSelect from "../../components/SearchSelect";
import type { Language } from "../../i18n";
import type { Json, Tables } from "../../lib/database.types";
import { supabase } from "../../lib/supabase";
import { getErpScope, getDatabaseError, localDateString, fetchAllRows } from "../../lib/erp";
import { printInvoiceDocument, shareInvoiceDocument, type InvoiceDocumentData } from "../../lib/invoiceDocument";
import { downloadExcelFile } from "../../lib/export";
import { useErpRealtimeRefresh } from "../../lib/realtime";
import { getOrLoadCached, invalidateQueryCache } from "../../lib/queryCache";


async function cachedRows<T>(query:any,key:string,force=false):Promise<{data:T[]|null;error:any|null}>{
 const data=await getOrLoadCached<T[]>(key,async()=>{const result=await fetchAllRows<T>(query);if(result.error)throw result.error;return result.data||[];},{force});
 return {data,error:null};
}

type Invoice=Pick<Tables<"documents">,"id"|"document_number"|"document_date"|"status"|"party_id"|"currency_code">;
type InvoiceSettlement=Pick<Tables<"invoice_settlement_status">,"invoice_document_id"|"invoice_total"|"paid_amount"|"returned_amount"|"outstanding_amount"|"payment_status">;
type InvoiceMeta=Pick<Tables<"sales_invoices">,"document_id"|"sales_order_id"|"journal_id"|"warehouse_id">;
type Delivery=Pick<Tables<"sales_deliveries">,"id"|"delivery_number"|"sales_order_id"|"status">;
type DeliveryLine=Pick<Tables<"sales_delivery_lines">,"id"|"delivery_id"|"sales_order_line_id"|"quantity">;
type Variant=Pick<Tables<"product_variants">,"id"|"product_id"|"size_code"|"color_code"|"barcode">;
type OrderLine=Pick<Tables<"document_lines">,"id"|"document_id"|"product_id"|"variant_id"|"quantity"|"unit_price"|"discount_amount">;
type InvoiceLine=Pick<Tables<"document_lines">,"id"|"document_id"|"product_id"|"variant_id"|"quantity"|"unit_price"|"discount_amount"|"line_total"|"unit_code"|"conversion_to_base"|"legacy_source_item_name">;
type UnitMapping=Pick<Tables<"product_units">,"id"|"product_id"|"unit_code"|"conversion_to_base"|"is_purchase_unit"|"is_sales_unit">;
type Product=Pick<Tables<"products">,"id"|"name_ar"|"name_en"|"sku"|"barcode"|"base_unit"|"product_kind">&{variants:Variant[];units:UnitMapping[]};
type Party=Pick<Tables<"parties">,"id"|"party_code"|"name_ar"|"name_en"|"party_kind"|"phone">;
type Warehouse=Pick<Tables<"warehouses">,"id"|"code"|"name_ar"|"name_en"|"warehouse_type">;
type Currency=Pick<Tables<"currencies">,"code"|"name_ar"|"name_en">;
type Unit=Pick<Tables<"units_of_measure">,"code"|"name_ar"|"name_en">;

const copy={
 ar:{title:"فواتير العملاء",subtitle:"أنشئ فاتورة البيع ورحّلها مباشرة دون إنشاء أمر بيع أو إذن تسليم. ويمكنك استخدام إذن تسليم قائم من التبويب الآخر عند الحاجة.",new:"فاتورة جديدة",number:"رقم الفاتورة",print:"طباعة / PDF",date:"التاريخ",order:"أمر البيع",delivery:"إذن التسليم",item:"الصنف",qty:"الكمية المفوترة",remaining:"المتبقي للفوترة",total:"الإجمالي",status:"الحالة",draft:"مسودة",posted:"مرحلة",cancelled:"ملغاة",create:"حفظ الفاتورة",post:"ترحيل الفاتورة",cancel:"إلغاء المسودة",cancelledMsg:"تم إلغاء المسودة وتحرير الكمية للفوترة.",saved:"تم إنشاء الفاتورة كمسودة.",postedMsg:"تم ترحيل الفاتورة والقيد المحاسبي.",loading:"جارٍ التحميل…",empty:"لا توجد فواتير.",refresh:"تحديث",choose:"اختر بند تسليم",required:"اختر العميل والمخزن وأدخل صنفاً وكمية وسعراً وخصماً صحيحاً.",oneStepMode:"فاتورة مباشرة",existingMode:"من إذن تسليم موجود",party:"العميل",warehouse:"مخزن الصرف",product:"الصنف",variant:"المقاس / اللون",barcodeScan:"مسح باركود الصنف ثم اضغط Enter",price:"سعر الوحدة",discount:"الخصم",oneStepPosted:"تم إنشاء فاتورة البيع وترحيل المخزون والقيد المحاسبي مباشرة دون إنشاء أمر بيع أو إذن تسليم.",oneStepDraftSaved:"تم حفظ فاتورة البيع كمسودة دون تأثير على المخزون أو القيد المحاسبي. يمكنك ترحيلها لاحقاً من سجل الفواتير.",noDeliveries:"لا توجد كميات مسلمة غير مفوترة.",actions:"الإجراءات",posting:"جارٍ الترحيل…",cancelling:"جارٍ الإلغاء…",journal:"رقم القيد",paid:"المدفوع",returned:"مرتجع",outstanding:"المتبقي",paymentStatus:"حالة السداد",settled:"مسددة",partial:"مسددة جزئياً",unpaid:"غير مسددة",setup:"يلزم تهيئة دليل الحسابات والفترة المالية قبل ترحيل الفواتير. راجع شاشة الحسابات العامة.",editPosted:"تعديل الفاتورة المرحلة",searchInvoices:"ابحث برقم الفاتورة أو اسم العميل",allStatuses:"كل الحالات",invoiceCount:"عدد الفواتير",postedCount:"الفواتير المرحلة",draftCount:"الفواتير المسودة",editReason:"سبب التعديل",saveEdit:"حفظ التعديل",editing:"جارٍ حفظ التعديل…",editWarning:"سيتم تعديل الأسعار والخصومات مع الإبقاء على القيد الأصلي كما هو وإنشاء قيد عكسي وقيد معدَّل جديد بتاريخ اليوم. لا يمكن تعديل الكميات أو الأصناف، وتُحفظ التحصيلات المرتبطة بالفاتورة.",edited:"تم تعديل الفاتورة وإنشاء قيد عكسي وقيد معدَّل جديد مع تسجيل سجل المراجعة."},
 en:{title:"Customer Invoices",subtitle:"Create and post a sales invoice directly without a sales order or delivery note. Use the other tab when invoicing an existing delivery.",new:"New Invoice",number:"Invoice No.",print:"Print / PDF",date:"Date",order:"Sales Order",delivery:"Delivery Note",item:"Item",qty:"Invoiced Qty",remaining:"Remaining to Invoice",total:"Total",status:"Status",draft:"Draft",posted:"Posted",cancelled:"Cancelled",create:"Save Invoice",post:"Post Invoice",cancel:"Cancel Draft",cancelledMsg:"Draft cancelled and delivery quantity released.",saved:"Invoice saved as a draft.",postedMsg:"Invoice and accounting journal posted.",loading:"Loading…",empty:"No invoices found.",refresh:"Refresh",choose:"Select delivery line",required:"Select a customer and warehouse, then enter valid items, quantities, prices and discounts.",oneStepMode:"Direct Invoice",existingMode:"From existing delivery",party:"Customer",warehouse:"Issue Warehouse",product:"Item",variant:"Size / Color",barcodeScan:"Scan item barcode and press Enter",price:"Unit Price",discount:"Discount",oneStepPosted:"Sales invoice, inventory issue and accounting journal were posted directly without creating an order or delivery note.",oneStepDraftSaved:"Sales invoice was saved as a draft with no stock or accounting effect. You can post it later from the invoice register.",noDeliveries:"No uninvoiced delivered quantities are available.",actions:"Actions",posting:"Posting…",cancelling:"Cancelling…",journal:"Journal No.",paid:"Paid",returned:"Returned",outstanding:"Outstanding",paymentStatus:"Payment status",settled:"Settled",partial:"Partially settled",unpaid:"Unpaid",setup:"Set up the chart of accounts and an open financial period before posting invoices. See General Ledger.",editPosted:"Edit Posted Invoice",searchInvoices:"Search invoice number or customer",allStatuses:"All statuses",invoiceCount:"Invoice count",postedCount:"Posted invoices",draftCount:"Draft invoices",editReason:"Reason for edit",saveEdit:"Save Changes",editing:"Saving changes…",editWarning:"This revises line prices and discounts while keeping the original journal unchanged and posting a reversal plus a new adjusted journal dated today. Quantities and items cannot change; linked receipts are preserved.",edited:"Invoice updated with a new reversal and adjusted journal; an audit record was saved."}
};

export default function SalesInvoicePage({language,canWrite=true}:{language:Language;canWrite?:boolean}){
 const ar=language==="ar",t=copy[language];
 const [invoices,setInvoices]=useState<Invoice[]>([]),[invoiceMeta,setInvoiceMeta]=useState<InvoiceMeta[]>([]),[settlements,setSettlements]=useState<InvoiceSettlement[]>([]);
 const [deliveries,setDeliveries]=useState<Delivery[]>([]),[deliveryLines,setDeliveryLines]=useState<DeliveryLine[]>([]);
 const [orderLines,setOrderLines]=useState<OrderLine[]>([]),[invoiceLines,setInvoiceLines]=useState<InvoiceLine[]>([]);
 const [products,setProducts]=useState<Product[]>([]),[parties,setParties]=useState<Party[]>([]),[warehouses,setWarehouses]=useState<Warehouse[]>([]),[currencies,setCurrencies]=useState<Currency[]>([]),[units,setUnits]=useState<Unit[]>([]);
 const [reserved,setReserved]=useState<Record<string,number>>({});
 const [loading,setLoading]=useState(true),[show,setShow]=useState(false),[saving,setSaving]=useState(false),[posting,setPosting]=useState(""),[cancelling,setCancelling]=useState("");
 const [error,setError]=useState(""),[notice,setNotice]=useState(""),[setupMissing,setSetupMissing]=useState(false),[selectedInvoice,setSelectedInvoice]=useState<Invoice|null>(null),[draftWarehouse,setDraftWarehouse]=useState(""),[warehouseSaving,setWarehouseSaving]=useState(false);
 const [editOpen,setEditOpen]=useState(false),[editSaving,setEditSaving]=useState(false),[editReason,setEditReason]=useState("");
 const [editLines,setEditLines]=useState<{id:string;unit_price:string;discount_amount:string}[]>([]);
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
       const vouchers=await fetchAllRows((supabase as any).from("cash_documents").select("id,document_number,document_date,status").in("id",cashIds));
       if(!alive)return;
       const byId=new Map((vouchers.data||[]).map((r:any)=>[r.id,r]));
       setInvoiceVouchers((allocations.data||[]).map((r:any)=>({id:r.cash_document_id,docNumber:(byId.get(r.cash_document_id) as any)?.document_number||"—",docDate:(byId.get(r.cash_document_id) as any)?.document_date||"",amount:Number(r.allocated_amount||0),status:(byId.get(r.cash_document_id) as any)?.status||""})).filter((v:any)=>v.status==="posted"));
     }catch{if(alive)setInvoiceVouchers([]);}
   })();
   return ()=>{alive=false;};
 },[selectedInvoice?.id,selectedInvoice?.status]);
 const [companyLogoUrl,setCompanyLogoUrl]=useState("");
 const [companyInfo,setCompanyInfo]=useState<{nameAr:string;nameEn:string;address:string;tax:string}>({nameAr:"",nameEn:"",address:"",tax:""});
 useEffect(()=>{const handler=(event:Event)=>setCompanyLogoUrl((event as CustomEvent<string>).detail||"");window.addEventListener("ms-company-logo-updated",handler);return ()=>window.removeEventListener("ms-company-logo-updated",handler);},[]);
 const invoicePdfRef=useRef<HTMLDivElement>(null);
 const [pdfBusy,setPdfBusy]=useState(false);
 const [selected,setSelected]=useState(""),[quantity,setQuantity]=useState("1");
 const [mode,setMode]=useState<"delivery"|"oneStep">("oneStep");
 const [barcodeInput,setBarcodeInput]=useState("");
 const [cameraOpen,setCameraOpen]=useState(false);
 const [dateRange,setDateRange]=useState({from:"",to:""});
 const [invoiceSearch,setInvoiceSearch]=useState(""),[invoiceStatus,setInvoiceStatus]=useState<"all"|"draft"|"posted"|"cancelled">("all"),[invoiceParty,setInvoiceParty]=useState(""),[invoiceCurrency,setInvoiceCurrency]=useState(""),[invoiceWarehouse,setInvoiceWarehouse]=useState(""),[invoiceMin,setInvoiceMin]=useState(""),[invoiceMax,setInvoiceMax]=useState("");
 const [invoiceSortKey,setInvoiceSortKey]=useState("date"),[invoiceSortDirection,setInvoiceSortDirection]=useState<"asc"|"desc">("desc");
 const [invoicePage,setInvoicePage]=useState(0),[invoiceTotalCount,setInvoiceTotalCount]=useState(0),[postedInvoiceCount,setPostedInvoiceCount]=useState(0),[draftInvoiceCount,setDraftInvoiceCount]=useState(0);
 const invoicePageSize=50;
 const [baseCurrency,setBaseCurrency]=useState("EGP");
 const [oneStepDraft,setOneStepDraft]=useState({party_id:"",warehouse_id:"",currency_code:"",exchange_rate:"1",auto_stock_effect:true});
 const [oneStepLines,setOneStepLines]=useState<{id:string;product_id:string;product_search:string;variant_id:string;quantity:string;price:string;discount:string;unit_code:string;conversion_to_base:string}[]>([{id:"line-1",product_id:"",product_search:"",variant_id:"",quantity:"1",price:"0",discount:"0",unit_code:"",conversion_to_base:"1"}]);

 function buildInvoiceRegisterQuery(selectFields:string,head=false,statusOverride?:string){
  if(!supabase)throw new Error("Supabase is not configured.");
  let query=(supabase as any).from("invoice_register").select(selectFields,{count:"exact",head});
  const effectiveStatus=statusOverride??invoiceStatus;
  if(effectiveStatus!=="all")query=query.eq("status",effectiveStatus);
  if(statusOverride&&invoiceStatus!=="all"&&invoiceStatus!==statusOverride)query=query.eq("status","__no_matching_status__");
  const search=invoiceSearch.trim();
  if(search)query=query.ilike("search_text","%"+search+"%");
  if(dateRange.from)query=query.gte("document_date",dateRange.from);
  if(dateRange.to)query=query.lte("document_date",dateRange.to);
  if(invoiceParty)query=query.eq("party_id",invoiceParty);
  if(invoiceCurrency)query=query.eq("currency_code",invoiceCurrency);
  if(invoiceWarehouse)query=query.eq("warehouse_id",invoiceWarehouse);
  if(invoiceMin!=="")query=query.gte("invoice_total",Number(invoiceMin));
  if(invoiceMax!=="")query=query.lte("invoice_total",Number(invoiceMax));
  const sortColumn:Record<string,string>={number:"document_number",date:"document_date",customer:ar?"party_name_ar":"party_name_en",warehouse:ar?"warehouse_name_ar":"warehouse_name_en",total:"invoice_total",paid:"paid_amount",returned:"returned_amount",outstanding:"outstanding_amount",payment:"payment_status",status:"status",journal:"journal_id"};
  return query.order(sortColumn[invoiceSortKey]||"document_date",{ascending:invoiceSortDirection==="asc",nullsFirst:false}).order("document_id",{ascending:true});
 }
 async function load(force=false){
  if(!supabase){setLoading(false);setError("Supabase is not configured.");return;}
  setLoading(true);setError("");
  try{
   const scope=await getErpScope();
   const referenceKey=`erp-reference:${scope.userId}:${scope.organizationId}:${scope.branchId}:`;
   const [i,postedCountResult,draftCountResult,d,p,pa,w,cur,unitResult,org,coa,period]=await Promise.all([
    buildInvoiceRegisterQuery("document_id,document_number,document_date,status,party_id,party_code,party_name_ar,party_name_en,currency_code,due_date,notes,warehouse_id,warehouse_name_ar,warehouse_name_en,journal_id,invoice_total,paid_amount,returned_amount,outstanding_amount,payment_status,search_text").eq("branch_id",scope.branchId).eq("document_type","sales_invoice").range(invoicePage*invoicePageSize,(invoicePage+1)*invoicePageSize-1),
    buildInvoiceRegisterQuery("document_id",true,"posted").eq("branch_id",scope.branchId).eq("document_type","sales_invoice"),
    buildInvoiceRegisterQuery("document_id",true,"draft").eq("branch_id",scope.branchId).eq("document_type","sales_invoice"),
    fetchAllRows(supabase.from("sales_deliveries").select("id,delivery_number,sales_order_id,status").eq("branch_id",scope.branchId).eq("status","posted").order("created_at",{ascending:false})),
    cachedRows<Pick<Tables<"products">,"id"|"name_ar"|"name_en"|"sku"|"barcode"|"base_unit"|"product_kind">>(supabase.from("products").select("id,name_ar,name_en,sku,barcode,base_unit,product_kind").eq("is_active",true),referenceKey+"products",force),
    cachedRows<Party>(supabase.from("parties").select("id,party_code,name_ar,name_en,party_kind,phone").eq("is_active",true).order("party_code"),referenceKey+"parties",force),
    cachedRows<Warehouse>(supabase.from("warehouses").select("id,code,name_ar,name_en,warehouse_type").eq("branch_id",scope.branchId).eq("is_active",true).order("code"),referenceKey+"warehouses",force),
    cachedRows<Currency>(supabase.from("currencies").select("code,name_ar,name_en").eq("is_active",true).order("code"),referenceKey+"currencies",force),
    cachedRows<Unit>(supabase.from("units_of_measure").select("code,name_ar,name_en").eq("is_active",true).order("code"),referenceKey+"units",force),
    (supabase as any).from("organizations").select("base_currency,logo_path,name_ar,name_en,address,tax_number").eq("id",scope.organizationId).single(),
    supabase.from("chart_of_accounts").select("account_code",{count:"exact",head:true}).eq("organization_id",scope.organizationId).in("account_code",["1200","4100","5100","1300","1320","1330"]),
    supabase.from("financial_periods").select("id",{count:"exact",head:true}).eq("organization_id",scope.organizationId).eq("status","open")
   ]);
   if(i.error)throw i.error;if(postedCountResult.error)throw postedCountResult.error;if(draftCountResult.error)throw draftCountResult.error;if(d.error)throw d.error;if(p.error)throw p.error;if(pa.error)throw pa.error;if(w.error)throw w.error;if(cur.error)throw cur.error;if(unitResult.error)throw unitResult.error;if(org.error)throw org.error;if(coa.error)throw coa.error;if(period.error)throw period.error;
   setCompanyLogoUrl(org.data?.logo_path?supabase.storage.from("ms-factory-branding").getPublicUrl(org.data.logo_path).data.publicUrl:"");
   setCompanyInfo({nameAr:org.data?.name_ar||"",nameEn:org.data?.name_en||"",address:org.data?.address||"",tax:org.data?.tax_number||""});
   setUnits((unitResult.data||[]) as Unit[]);
   const productRows=p.data||[],productIds=productRows.map(x=>x.id);
   const variantResult=productIds.length?await cachedRows<Variant>(supabase.from("product_variants").select("id,product_id,size_code,color_code,barcode").in("product_id",productIds),referenceKey+"product-variants",force):{data:[],error:null};
   if(variantResult.error)throw variantResult.error;
   const variantRows=(variantResult.data||[]) as Variant[],variantMap=new Map<string,Variant[]>();
   for(const variant of variantRows){const list=variantMap.get(variant.product_id)||[];list.push(variant);variantMap.set(variant.product_id,list);}
   const productUnitResult=productIds.length?await cachedRows<UnitMapping>(supabase.from("product_units").select("id,product_id,unit_code,conversion_to_base,is_purchase_unit,is_sales_unit").in("product_id",productIds),referenceKey+"product-units",force):{data:[],error:null};
   if(productUnitResult.error)throw productUnitResult.error;
   const unitMap=new Map<string,UnitMapping[]>();
   for(const unit of (productUnitResult.data||[]) as UnitMapping[]){const list=unitMap.get(unit.product_id)||[];list.push(unit);unitMap.set(unit.product_id,list);}
   const productRowsWithVariants=productRows.map(product=>({...product,variants:variantMap.get(product.id)||[],units:unitMap.get(product.id)||[]})) as Product[];
   setSetupMissing((coa.count||0)<6||(period.count||0)===0);
   const invoiceRows=(i.data||[]).map((row:any)=>({...row,id:row.document_id})) as Invoice[],deliveryRows=(d.data||[]) as Delivery[];
   setInvoiceTotalCount(i.count||0);setPostedInvoiceCount(postedCountResult.count||0);setDraftInvoiceCount(draftCountResult.count||0);
   const invoiceIds=invoiceRows.map(x=>x.id),deliveryIds=deliveryRows.map(x=>x.id);
   const orderIds=[...new Set(deliveryRows.map(x=>x.sales_order_id))];
   const [meta,dl,il,invLines,settlementResult,reservationResult]=await Promise.all([
    invoiceIds.length?fetchAllRows(supabase.from("sales_invoices").select("document_id,sales_order_id,journal_id,warehouse_id").in("document_id",invoiceIds)):{data:[],error:null},
    deliveryIds.length?fetchAllRows(supabase.from("sales_delivery_lines").select("id,delivery_id,sales_order_line_id,quantity").in("delivery_id",deliveryIds)):{data:[],error:null},
    orderIds.length?fetchAllRows(supabase.from("document_lines").select("id,document_id,product_id,variant_id,quantity,unit_price,discount_amount").in("document_id",orderIds)):{data:[],error:null},
    invoiceIds.length?fetchAllRows(supabase.from("document_lines").select("id,document_id,product_id,variant_id,quantity,unit_price,discount_amount,line_total,unit_code,conversion_to_base,legacy_source_item_name").in("document_id",invoiceIds)):{data:[],error:null},
    invoiceIds.length?fetchAllRows(supabase.from("invoice_settlement_status").select("invoice_document_id,invoice_total,paid_amount,returned_amount,outstanding_amount,payment_status").in("invoice_document_id",invoiceIds)):{data:[],error:null},
    fetchAllRows((supabase as any).from("sales_invoice_source_reservations").select("source_line_id,reserved_quantity").eq("branch_id",scope.branchId))
   ]);
   if(meta.error)throw meta.error;if(dl.error)throw dl.error;if(il.error)throw il.error;if(invLines.error)throw invLines.error;if(settlementResult.error)throw settlementResult.error;if(reservationResult.error)throw reservationResult.error;
   const invoiceLineRows=(invLines.data||[]) as InvoiceLine[];
   const reservedMap:Record<string,number>={};
   for(const row of reservationResult.data||[])reservedMap[row.source_line_id]=Number(row.reserved_quantity||0);
   setInvoices(invoiceRows);setInvoiceMeta((meta.data||[]) as InvoiceMeta[]);setSettlements((settlementResult.data||[]) as InvoiceSettlement[]);setDeliveries(deliveryRows);
   setDeliveryLines((dl.data||[]) as DeliveryLine[]);setOrderLines((il.data||[]) as OrderLine[]);
   setInvoiceLines(invoiceLineRows);setReserved(reservedMap);setProducts(productRowsWithVariants);setParties((pa.data||[]) as Party[]);setWarehouses((w.data||[]) as Warehouse[]);setCurrencies((cur.data||[]) as Currency[]);
   const baseCurrency=org.data?.base_currency||"EGP";
   setBaseCurrency(baseCurrency);
   setOneStepDraft(v=>({...v,party_id:v.party_id||(pa.data?.find(x=>x.party_kind==="customer"||x.party_kind==="both")?.id||""),warehouse_id:v.warehouse_id||(w.data?.[0]?.id||""),currency_code:v.currency_code||baseCurrency,exchange_rate:v.exchange_rate||"1"}));
   setOneStepLines(v=>v.map((line,index)=>{const product=productRowsWithVariants.find(x=>x.id===line.product_id)||productRowsWithVariants[0];return index===0&&!line.product_id?{...line,product_id:product?.id||"",variant_id:product?.variants[0]?.id||"",unit_code:product?.base_unit||"",conversion_to_base:"1"}:line;}));
   if(!selected&&deliveryLines[0])setSelected(deliveryLines[0].id);
  }catch(e){setError(getDatabaseError(e,language));}finally{setLoading(false);}
 }
 useErpRealtimeRefresh(() => { invalidateQueryCache("erp-reference:"); void load(true); }, ["documents","stock_movements","journals","sales_deliveries","sales_returns","cash_documents","products","product_variants","product_units","parties","warehouses","currencies","units_of_measure"]);
 useEffect(()=>{setInvoicePage(0);},[invoiceSearch,invoiceStatus,invoiceParty,invoiceCurrency,invoiceWarehouse,invoiceMin,invoiceMax,dateRange.from,dateRange.to,invoiceSortKey,invoiceSortDirection]);
 useEffect(()=>{const timer=window.setTimeout(()=>void load(),250);return()=>window.clearTimeout(timer);},[language,invoicePage,invoiceSearch,invoiceStatus,invoiceParty,invoiceCurrency,invoiceWarehouse,invoiceMin,invoiceMax,dateRange.from,dateRange.to,invoiceSortKey,invoiceSortDirection]);
 const lineById=(id:string)=>orderLines.find(x=>x.id===id);
 const deliveryById=(id:string)=>deliveries.find(x=>x.id===id);
 const deliveryLineOptions=deliveryLines.map(dl=>{
  const orderLine=lineById(dl.sales_order_line_id),delivery=deliveryById(dl.delivery_id),product=products.find(p=>p.id===orderLine?.product_id);
  return {id:dl.id,delivery:delivery?.delivery_number||"—",order:delivery?.sales_order_id||"",item:product?(ar?product.name_ar:(product.name_en||product.name_ar))+(product.variants.find(v=>v.id===orderLine?.variant_id)?` · ${product.variants.find(v=>v.id===orderLine?.variant_id)?.size_code||""} ${product.variants.find(v=>v.id===orderLine?.variant_id)?.color_code||""}`:""):orderLine?.product_id||"—",
   quantity:Number(dl.quantity),remaining:Math.max(0,Number(dl.quantity)-(reserved[dl.id]||0)),price:Number(orderLine?.unit_price||0)};
 }).filter(x=>x.remaining>0);
 const selectedLine=deliveryLineOptions.find(x=>x.id===selected);
 function scanBarcode(raw?:string){
  const code=(raw??barcodeInput).trim();if(!code)return;
  const product=products.find(p=>p.barcode===code||p.variants.some(v=>v.barcode===code));
  if(!product){setError(ar?"الباركود غير مسجل في دليل الأصناف.":"Barcode was not found in the item catalog.");return;}
  const variant=product.variants.find(v=>v.barcode===code);
  setOneStepLines(lines=>{
   const variantId=variant?.id||"";
   const existing=lines.find(line=>line.product_id===product.id&&line.variant_id===variantId);
   if(existing)return lines.map(line=>line.id===existing.id?{...line,quantity:String(Number(line.quantity||0)+1)}:line);
   const next={id:crypto.randomUUID(),product_id:product.id,product_search:productSearchLabel(product),variant_id:variantId,quantity:"1",price:"0",discount:"0",unit_code:product.base_unit,conversion_to_base:"1"};
   return lines.length===1&&!lines[0].product_id?[next]:[...lines,next];
  });
  setBarcodeInput("");setError("");
 }

 const metaByInvoice=new Map(invoiceMeta.map(x=>[x.document_id,x]));
 const settlementByInvoice=new Map(settlements.map(x=>[x.invoice_document_id||"",x]));
 const settlementLabel=(id:string)=>{const status=settlementByInvoice.get(id)?.payment_status;return status==="settled"?t.settled:status==="partial"?t.partial:status==="unpaid"?t.unpaid:"—";};
 const settlementAmount=(id:string,key:"paid_amount"|"returned_amount"|"outstanding_amount")=>Number(settlementByInvoice.get(id)?.[key]||0);
 const invoiceTotal=(id:string)=>invoiceLines.filter(x=>x.document_id===id).reduce((n,x)=>n+Number(x.line_total),0);
 function toggleInvoiceSort(key:string){setInvoiceSortDirection(current=>invoiceSortKey===key?(current==="asc"?"desc":"asc"):"asc");setInvoiceSortKey(key);}
 function invoiceSortHeader(label:string,key:string){return <th><button type="button" className="table-sort-trigger" onClick={()=>toggleInvoiceSort(key)}>{label} {invoiceSortKey===key?(invoiceSortDirection==="asc"?"↑":"↓"):"↕"}</button></th>;}
 const filteredInvoices=invoices;
 const filteredPostedCount=postedInvoiceCount;
 async function exportInvoices(){
  if(!supabase)return;
  setLoading(true);
  try{
   const result=await fetchAllRows<any>(buildInvoiceRegisterQuery("document_id,document_number,document_date,status,party_id,currency_code,warehouse_id,journal_id,invoice_total,paid_amount,returned_amount,outstanding_amount,payment_status,party_name_ar,party_name_en"));
   if(result.error)throw result.error;
   const rows=result.data||[];
   downloadExcelFile("Sales-Invoices-"+new Date().toISOString().slice(0,10),["رقم المستند","التاريخ","الطرف","الإجمالي","المدفوع","المرتجع","المتبقي","حالة السداد","العملة","الحالة","رقم القيد"],rows.map((row:any)=>[shortDocumentNumber(row.document_number),formatDate(row.document_date),ar?row.party_name_ar:(row.party_name_en||row.party_name_ar),row.invoice_total,row.paid_amount,row.returned_amount,row.outstanding_amount,row.payment_status,row.currency_code,row.status,row.journal_id||""]));
  }catch(e){setError(getDatabaseError(e,language));}finally{setLoading(false);}
 }
 const selectedInvoicePartyName=selectedInvoice?(()=>{const party=parties.find(p=>p.id===selectedInvoice.party_id);return party?(ar?party.name_ar:(party.name_en||party.name_ar)):"—";})():"";
  const selectedInvoiceShareMessage=selectedInvoice?(ar?`مرحباً ${selectedInvoicePartyName}، مرفق فاتورة المبيعات رقم ${shortDocumentNumber(selectedInvoice.document_number)} بتاريخ ${formatDate(selectedInvoice.document_date)} بإجمالي ${invoiceTotal(selectedInvoice.id).toLocaleString("en-US")} ${selectedInvoice.currency_code}.`:`Hello ${selectedInvoicePartyName}, please find sales invoice ${shortDocumentNumber(selectedInvoice.document_number)} dated ${formatDate(selectedInvoice.document_date)} for ${invoiceTotal(selectedInvoice.id).toLocaleString("en-US")} ${selectedInvoice.currency_code}.`):"";
 const selectedInvoiceDetailLines=selectedInvoice?invoiceLines.filter(line=>line.document_id===selectedInvoice.id).map(line=>{const product=products.find(p=>p.id===line.product_id),variant=product?.variants.find(v=>v.id===line.variant_id);return {...line,productName:product?(ar?product.name_ar:(product.name_en||product.name_ar)):"—",sku:product?.sku||"",variantName:[variant?.size_code,variant?.color_code].filter(Boolean).join(" / "),unitCode:line.unit_code||product?.base_unit||""};}):[];
 const buildSelectedInvoiceDocument=():InvoiceDocumentData|null=>{
  if(!selectedInvoice)return null;
  const party=parties.find(p=>p.id===selectedInvoice.party_id);
  const companyName=(ar?companyInfo.nameAr||companyInfo.nameEn:companyInfo.nameEn||companyInfo.nameAr)||"—";
  const warehouse=warehouses.find(w=>w.id===metaByInvoice.get(selectedInvoice.id)?.warehouse_id);
  return {
   kind:"sales",language:ar?"ar":"en",
   companyName,companyAddress:companyInfo.address||undefined,companyTaxNumber:companyInfo.tax||undefined,logoUrl:companyLogoUrl||undefined,
   partyName:selectedInvoicePartyName,partyPhone:party?.phone||undefined,
   documentNumber:selectedInvoice.document_number,documentDateLabel:formatDate(selectedInvoice.document_date),
   statusLabel:selectedInvoice.status==="posted"?t.posted:selectedInvoice.status==="cancelled"?t.cancelled:t.draft,
   warehouseName:warehouse?(ar?warehouse.name_ar:(warehouse.name_en||warehouse.name_ar)):undefined,
   currency:selectedInvoice.currency_code,
   lines:selectedInvoiceDetailLines.map(line=>{const quantity=Number(line.quantity)||0,unitPrice=Number(line.unit_price)||0,discount=Number(line.discount_amount)||0;return {name:line.productName,variant:line.variantName||undefined,quantity,unit:line.unitCode||undefined,unitPrice,discount,total:Math.max(0,quantity*unitPrice-discount)};}),
   ...(selectedInvoice.status==="posted"?{paid:settlementAmount(selectedInvoice.id,"paid_amount"),outstanding:settlementAmount(selectedInvoice.id,"outstanding_amount"),payments:invoiceVouchers.map(v=>({number:v.docNumber,dateLabel:v.docDate?formatDate(v.docDate):"—",amount:v.amount,statusLabel:v.status}))}:{}),
  };
 };

 const expectedWarehouseType=(kind:string)=>kind==="raw_material"?"raw_materials":kind==="purchased_good"?"purchased_goods":kind==="finished_good"?"finished_goods":null;
 function productSearchLabel(product:Product){return ar?product.name_ar:(product.name_en||product.name_ar);}
 function unitName(code:string){const unit=units.find(x=>x.code===code);return unit?(ar?unit.name_ar:unit.name_en):code;}
 function normalizeMatchKey(value:string|null|undefined){return String(value||"").normalize("NFKC").toLocaleLowerCase().replace(/[\u064B-\u065F\u0670]/g,"").replace(/[\s\-_.\/]+/g,"");}
 function exactSourceProductMatch(line:InvoiceLine){const source=normalizeMatchKey(line.legacy_source_item_name);if(!source)return undefined;return products.find(p=>[p.sku,p.barcode,p.name_ar,p.name_en].some(value=>normalizeMatchKey(value)===source));}
 function draftLineEdit(line:InvoiceLine){
  return draftLineEdits[line.id]||{product_search:(()=>{const p=products.find(x=>x.id===line.product_id);return p?productSearchLabel(p):"";})(),product_id:line.product_id,variant_id:line.variant_id||"",quantity:String(line.quantity),unit_price:String(line.unit_price),discount_amount:String(line.discount_amount),unit_code:line.unit_code||products.find(p=>p.id===line.product_id)?.base_unit||"",conversion_to_base:String(line.conversion_to_base||1)};
 }
 function updateDraftProductSearch(lineId:string,value:string,candidates:Product[]){const match=candidates.find(p=>normalizeMatchKey(productSearchLabel(p))===normalizeMatchKey(value)||normalizeMatchKey(p.sku)===normalizeMatchKey(value));if(match)updateDraftLine(lineId,{product_search:value,product_id:match.id,variant_id:match.variants[0]?.id||"",unit_code:match.base_unit,conversion_to_base:"1"});else updateDraftLine(lineId,{product_search:value,product_id:"",variant_id:"",unit_code:"",conversion_to_base:"1"});}
 function updateDraftLine(id:string,patch:Partial<ReturnType<typeof draftLineEdit>>){
  const line=invoiceLines.find(x=>x.id===id);if(!line)return;
  const current=draftLineEdit(line);setDraftLineEdits(v=>({...v,[id]:{...current,...patch}}));setDirtyLineIds(v=>v.includes(id)?v:[...v,id]);setLineErrors(v=>{const next={...v};delete next[id];return next;});setError("");
 }
 async function saveDraftInvoiceLine(line:InvoiceLine){
  if(!supabase||!selectedInvoice||selectedInvoice.status!=="draft"||!canWrite)return;
  const draft=draftLineEdit(line),product=products.find(p=>p.id===draft.product_id);
  if(!product){const message=ar?"اختر صنفاً صحيحاً من دليل الأصناف.":"Select a valid catalog item.";setError(message);setLineErrors(v=>({...v,[line.id]:message}));return;}
  const unit=product.base_unit===draft.unit_code?{conversion_to_base:1}:product.units.find(u=>u.unit_code===draft.unit_code&&u.is_sales_unit);
  if(!unit){const message=ar?"وحدة البيع غير معرفة للصنف المختار.":"The selected sales unit is not configured for this item.";setError(message);setLineErrors(v=>({...v,[line.id]:message}));return;}
  setLineSaving(line.id);setError("");setNotice("");
  try{
   const {error}=await (supabase as any).rpc("update_draft_invoice_line",{p_invoice_id:selectedInvoice.id,p_line_id:line.id,p_product_id:product.id,p_variant_id:draft.variant_id||null,p_quantity:Number(draft.quantity),p_unit_price:Number(draft.unit_price),p_discount_amount:Number(draft.discount_amount),p_unit_code:draft.unit_code,p_conversion_to_base:Number(unit.conversion_to_base),p_received_quantity:null,p_accepted_quantity:null,p_rejected_quantity:null});
   if(error)throw error;
   setNotice(ar?"تم حفظ مطابقة البند وتفاصيله.":"Item mapping and details saved.");
   setLineErrors(v=>{const next={...v};delete next[line.id];return next;});
   setDirtyLineIds(v=>v.filter(id=>id!==line.id));
   await load();
  }catch(e){const message=invoiceActionError(e);setError(message);setLineErrors(v=>({...v,[line.id]:message}));}
  finally{setLineSaving("");}
 }



 const selectedInvoiceDraftTotal=selectedInvoice?selectedInvoiceDetailLines.reduce((sum,line)=>{const draft=draftLineEdit(line);return sum+Math.max(0,(Math.max(0,Number(draft.quantity)||0)*Math.max(0,Number(draft.unit_price)||0))-Math.max(0,Number(draft.discount_amount)||0));},0):0;
 function openInvoiceDetails(invoice:Invoice){
  setDraftWarehouse(metaByInvoice.get(invoice.id)?.warehouse_id||"");
  setDirtyLineIds([]);
  setDraftLineEdits(Object.fromEntries(invoiceLines.filter(line=>line.document_id===invoice.id).map(line=>[line.id,{product_search:(()=>{const p=products.find(x=>x.id===line.product_id);return p?productSearchLabel(p):"";})(),product_id:line.product_id,variant_id:line.variant_id||"",quantity:String(line.quantity),unit_price:String(line.unit_price),discount_amount:String(line.discount_amount),unit_code:line.unit_code||products.find(p=>p.id===line.product_id)?.base_unit||"",conversion_to_base:String(line.conversion_to_base||1)}])));
  setError("");setNotice("");setLineErrors({});setSelectedInvoice(invoice);
 }

 async function create(e:FormEvent<HTMLFormElement>){
  e.preventDefault();if(!supabase||!canWrite)return;
  const qty=Number(quantity);
  if(mode==="oneStep"){
   const linePayload=oneStepLines.map(line=>{const product=products.find(p=>p.id===line.product_id);return {product_id:line.product_id,variant_id:line.variant_id||null,quantity:Number(line.quantity),unit_price:Number(line.price),discount_amount:Number(line.discount),unit_code:line.unit_code||product?.base_unit||"",conversion_to_base:Number(line.conversion_to_base||1)};} );
   if(!oneStepDraft.party_id||!oneStepDraft.warehouse_id||!linePayload.length||linePayload.some(line=>!line.product_id||(!!products.find(p=>p.id===line.product_id)?.variants.length&&!line.variant_id)||!Number.isFinite(line.quantity)||line.quantity<=0||!Number.isFinite(line.unit_price)||line.unit_price<0||!Number.isFinite(line.discount_amount)||line.discount_amount<0||line.discount_amount>line.quantity*line.unit_price||!line.unit_code||!Number.isFinite(line.conversion_to_base)||line.conversion_to_base<=0)||(oneStepDraft.currency_code!==baseCurrency&&(!Number.isFinite(Number(oneStepDraft.exchange_rate))||Number(oneStepDraft.exchange_rate)<=0))){setError(t.required);return;}
   setSaving(true);setError("");setNotice("");
   try{
    const scope=await getErpScope();
    const number="SI-"+localDateString().replaceAll("-","")+"-"+crypto.randomUUID().slice(0,6).toUpperCase();
    const {error}=await supabase.rpc("create_sales_invoice_one_step",{p_organization_id:scope.organizationId,p_branch_id:scope.branchId,p_party_id:oneStepDraft.party_id,p_warehouse_id:oneStepDraft.warehouse_id,p_invoice_number:number,p_invoice_date:localDateString(),p_currency_code:oneStepDraft.currency_code,p_exchange_rate:oneStepDraft.currency_code===baseCurrency?1:Number(oneStepDraft.exchange_rate),p_lines:linePayload as Json,p_auto_stock_effect:oneStepDraft.auto_stock_effect});
    if(error)throw error;setShow(false);setNotice(oneStepDraft.auto_stock_effect?t.oneStepPosted:t.oneStepDraftSaved);setMode("delivery");await load();
   }catch(e){setError(invoiceActionError(e));}finally{setSaving(false);}
   return;
  }
  if(!selectedLine||!Number.isFinite(qty)||qty<=0||qty>selectedLine.remaining){setError(t.required);return;}
  setSaving(true);setError("");setNotice("");
  try{
   const number="SI-"+localDateString().replaceAll("-","")+"-"+crypto.randomUUID().slice(0,6).toUpperCase();
   const {data:invoiceId,error:createError}=await supabase.rpc("create_sales_invoice_draft",{p_sales_order_id:selectedLine.order,p_invoice_number:number,p_invoice_date:localDateString(),p_allocations:[{delivery_line_id:selected,quantity:qty}] as Json});
   if(createError)throw createError;
   if(!invoiceId)throw new Error(ar?"تم إنشاء الفاتورة دون إرجاع رقمها؛ راجع سجل الفواتير.":"Invoice creation returned no document ID; review the invoice register.");
   // QA may already auto-post inside the create RPC. Keep compatibility with
   // older schemas by posting only when the returned document is still a draft.
   const {data:createdInvoice,error:statusError}=await supabase.from("documents").select("status").eq("id",invoiceId).maybeSingle();
   if(statusError)throw statusError;
   if(!createdInvoice)throw new Error(ar?"تعذر قراءة حالة الفاتورة بعد الحفظ.":"Could not verify invoice status after creation.");
   if(createdInvoice.status==="draft"){
    const {error:postError}=await supabase.rpc("post_sales_invoice",{p_invoice_id:invoiceId});
    if(postError)throw postError;
   }else if(createdInvoice.status!=="posted"){
    throw new Error(ar?"حالة الفاتورة غير متوقعة بعد الحفظ.":"Invoice has an unexpected status after creation.");
   }
   setShow(false);setSelected("");setQuantity("1");
   setNotice(t.postedMsg);await load();
  }catch(e){setError(getDatabaseError(e,language));}finally{setSaving(false);}
 }
 function invoiceActionError(e:unknown){const message=e&&typeof e==="object"&&"message" in e?String((e as {message?:unknown}).message??""):String(e??"");if(message.includes("Credit limit exceeded"))return ar?"لا يمكن ترحيل الفاتورة لأن مديونية العميل الحالية مضافاً إليها هذه الفاتورة ستتجاوز حد الائتمان المسجل. راجع حد الائتمان أو حصّل جزءاً من المستحقات أولاً.":message;return getDatabaseError(e,language);}
 async function post(id:string){if(!canWrite)return;
  if(!supabase)return;setPosting(id);setError("");setNotice("");
  try{const {error}=await supabase.rpc("post_sales_invoice",{p_invoice_id:id});if(error)throw error;if(selectedInvoice?.id===id)setSelectedInvoice(v=>v?{...v,status:"posted"}:v);setNotice(t.postedMsg);await load();}
  catch(e){setError(invoiceActionError(e));}finally{setPosting("");}
 }
 async function cancel(id:string){if(!canWrite)return;
  if(!supabase)return;setCancelling(id);setError("");setNotice("");
  try{const {error}=await supabase.rpc("cancel_sales_invoice",{p_invoice_id:id});if(error)throw error;setNotice(t.cancelledMsg);await load();}
  catch(e){setError(getDatabaseError(e,language));}finally{setCancelling("");}
 }

 function openPostedInvoiceEditor(){
  if(!selectedInvoice||selectedInvoice.status!=="posted"||!canWrite)return;
  setEditLines(selectedInvoiceDetailLines.map(line=>({id:line.id,unit_price:String(line.unit_price),discount_amount:String(line.discount_amount)})));
  setEditReason("");setError("");setEditOpen(true);
 }
 async function savePostedInvoiceEdit(e:FormEvent<HTMLFormElement>){
  e.preventDefault();if(!supabase||!selectedInvoice||!canWrite)return;
  if(!editReason.trim()||!editLines.length||editLines.some(line=>!Number.isFinite(Number(line.unit_price))||Number(line.unit_price)<0||!Number.isFinite(Number(line.discount_amount))||Number(line.discount_amount)<0)){setError(t.required);return;}
  setEditSaving(true);setError("");setNotice("");
  try{
   const {error}=await (supabase as any).rpc("edit_posted_sales_invoice",{p_invoice_id:selectedInvoice.id,p_lines:editLines.map(line=>({id:line.id,unit_price:Number(line.unit_price),discount_amount:Number(line.discount_amount)})),p_reason:editReason.trim()});
   if(error)throw error;
   setEditOpen(false);setNotice(t.edited);await load();
  }catch(e){setError(invoiceActionError(e));}
  finally{setEditSaving(false);}
 }

 async function saveDraftWarehouse(){
  if(!supabase||!selectedInvoice||selectedInvoice.status!=="draft"||!canWrite)return;
  const chosen=warehouses.find(w=>w.id===draftWarehouse);
  if(!chosen){setError(ar?"اختر مخزناً نشطاً من نفس الفرع.":"Choose an active warehouse from this branch.");return;}
  setWarehouseSaving(true);setError("");setNotice("");
  try{
   const {error}=await supabase.rpc("set_sales_invoice_draft_warehouse",{p_invoice_id:selectedInvoice.id,p_warehouse_id:chosen.id});
   if(error)throw error;
   setNotice(ar?"تم تحديث مخزن الفاتورة.":"Invoice warehouse updated.");
   await load();
  }catch(e){setError(getDatabaseError(e,language));}
  finally{setWarehouseSaving(false);}
 }
 async function shareInvoicePdf(){
  const documentData=buildSelectedInvoiceDocument();
  if(!documentData||!selectedInvoice)return;
  setPdfBusy(true);setError("");
  try{
   const result=await shareInvoiceDocument(documentData,selectedInvoiceShareMessage);
   if(result==="shared")setNotice(ar?"تم فتح خيارات مشاركة ملف PDF.":"PDF sharing options opened.");
   else if(result==="downloaded")setNotice(ar?"تم تنزيل ملف PDF على جهازك.":"PDF downloaded to your device.");
   else if(result==="printed")setNotice(ar?"تم فتح مستند الطباعة — احفظه بصيغة PDF.":"Print document opened — save it as PDF.");
  }catch(error){setError(error instanceof Error?error.message:(ar?"تعذر إنشاء ملف PDF.":"Could not create the PDF file."));}
  finally{setPdfBusy(false);}
 }

 return <section>
  <div className="module-toolbar"><div><h2>{t.title}</h2><p>{t.subtitle}</p></div><div className="catalog-actions"><button className="catalog-button export-excel-button" onClick={exportInvoices}><FileSpreadsheet size={15}/>{ar?"تصدير Excel":"Export Excel"}</button>{canWrite&&<button className="catalog-button primary" onClick={()=>{setError("");setNotice("");setMode("oneStep");setShow(true);}} ><Plus size={15}/>{t.new}</button>}</div></div>
  {notice&&<div className="auth-message success">{notice}</div>}{error&&<div className="auth-message error" role="alert">{error}</div>}
  <div className="catalog-filters" style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(160px,1fr))",gap:10,marginBottom:12}}><input value={invoiceSearch} onChange={e=>setInvoiceSearch(e.target.value)} placeholder={t.searchInvoices} aria-label={t.searchInvoices}/><select value={invoiceStatus} onChange={e=>setInvoiceStatus(e.target.value as typeof invoiceStatus)} aria-label={t.status}><option value="all">{t.allStatuses}</option><option value="draft">{t.draft}</option><option value="posted">{t.posted}</option><option value="cancelled">{t.cancelled}</option></select><SearchSelect value={invoiceParty} onChange={setInvoiceParty} ariaLabel={ar?"الطرف":"Party"} placeholder={ar?"الطرف — اكتب للبحث (فارغ = الكل)":"Party — type to search (empty = all)"} options={parties.map(p=>({id:p.id,name:ar?p.name_ar:(p.name_en||p.name_ar),searchText:`${p.name_ar} ${p.name_en||""}`}))}/><select value={invoiceCurrency} onChange={e=>setInvoiceCurrency(e.target.value)} aria-label={ar?"العملة":"Currency"}><option value="">{ar?"كل العملات":"All currencies"}</option>{currencies.map(c=><option key={c.code} value={c.code}>{ar?c.name_ar:c.name_en}</option>)}</select><SearchSelect value={invoiceWarehouse} onChange={setInvoiceWarehouse} ariaLabel={ar?"المخزن":"Warehouse"} placeholder={ar?"المخزن — اكتب للبحث (فارغ = الكل)":"Warehouse — type to search (empty = all)"} options={warehouses.map(w=>({id:w.id,name:ar?w.name_ar:w.name_en,searchText:`${w.name_ar} ${w.name_en||""}`}))}/><input type="number" min="0" value={invoiceMin} onChange={e=>setInvoiceMin(e.target.value)} placeholder={ar?"أقل مبلغ":"Minimum amount"} aria-label={ar?"أقل مبلغ":"Minimum amount"}/><input type="number" min="0" value={invoiceMax} onChange={e=>setInvoiceMax(e.target.value)} placeholder={ar?"أقصى مبلغ":"Maximum amount"} aria-label={ar?"أقصى مبلغ":"Maximum amount"}/><button type="button" className="catalog-button clear-filters-button" onClick={()=>{setInvoiceSearch("");setInvoiceStatus("all");setInvoiceParty("");setInvoiceCurrency("");setInvoiceWarehouse("");setInvoiceMin("");setInvoiceMax("");}}>{ar?"مسح فلاتر القائمة":"Clear list filters"}</button></div><DateRangeFilter language={language} onChange={(from,to)=>setDateRange({from,to})}/><div className="catalog-summary"><article><span>{t.invoiceCount}</span><strong>{invoiceTotalCount}</strong></article><article><span>{t.postedCount}</span><strong>{filteredPostedCount}</strong></article><article><span>{t.draftCount}</span><strong>{draftInvoiceCount}</strong></article></div><div className="panel catalog-table-panel"><div className="table-wrap"><table><thead><tr>{invoiceSortHeader(t.number,"number")}{invoiceSortHeader(t.date,"date")}{invoiceSortHeader(ar?"المخزن":"Warehouse","warehouse")}{invoiceSortHeader(t.total,"total")}{invoiceSortHeader(t.paid,"paid")}{invoiceSortHeader(t.returned,"returned")}{invoiceSortHeader(t.outstanding,"outstanding")}{invoiceSortHeader(t.paymentStatus,"payment")}{invoiceSortHeader(t.status,"status")}{invoiceSortHeader(t.journal,"journal")}<th>{t.actions}</th></tr></thead><tbody>{filteredInvoices.map(i=><tr key={i.id} className="clickable-document-row" onClick={()=>openInvoiceDetails(i)} tabIndex={0} onKeyDown={e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();openInvoiceDetails(i);}}}><td className="document-number">{shortDocumentNumber(i.document_number)}</td><td>{formatDate(i.document_date)}</td><td>{warehouses.find(w=>w.id===metaByInvoice.get(i.id)?.warehouse_id)?.[ar?"name_ar":"name_en"]||"—"}</td><td className={((invoiceTotal(i.id))<0?"negative-value":"")}>{invoiceTotal(i.id).toLocaleString("en-US",{maximumFractionDigits:2})} {i.currency_code}</td><td>{i.status==="posted"?<>{settlementAmount(i.id,"paid_amount").toLocaleString("en-US",{maximumFractionDigits:2})} {i.currency_code}</>:"—"}</td><td>{i.status==="posted"?<>{settlementAmount(i.id,"returned_amount").toLocaleString("en-US",{maximumFractionDigits:2})} {i.currency_code}</>:"—"}</td><td>{i.status==="posted"?<>{settlementAmount(i.id,"outstanding_amount").toLocaleString("en-US",{maximumFractionDigits:2})} {i.currency_code}</>:"—"}</td><td>{settlementLabel(i.id)}</td><td><span className={"status "+(i.status==="posted"?"status-completed":"status-open")}>{i.status==="posted"?t.posted:i.status==="cancelled"?t.cancelled:t.draft}</span></td><td>{metaByInvoice.get(i.id)?.journal_id?.slice(0,8)||"—"}</td><td>{i.status==="draft"&&canWrite?<div className="catalog-actions"><button className="catalog-button primary" disabled={posting===i.id||cancelling===i.id} onClick={e=>{e.stopPropagation();void post(i.id);}} title={posting===i.id?t.posting:t.post} aria-label={posting===i.id?t.posting:t.post}><CheckCircle2 size={15}/>{posting===i.id?t.posting:t.post}</button><button className="catalog-button" disabled={posting===i.id||cancelling===i.id} onClick={e=>{e.stopPropagation();void cancel(i.id);}} title={cancelling===i.id?t.cancelling:t.cancel} aria-label={cancelling===i.id?t.cancelling:t.cancel}><XCircle size={15}/>{cancelling===i.id?t.cancelling:t.cancel}</button></div>:"—"}</td></tr>)}</tbody><tfoot><tr><th>{ar?"الإجمالي":"Total"}: {filteredInvoices.length}</th><th/><th/><th className={filteredInvoices.reduce((s,i)=>s+invoiceTotal(i.id),0)<0?"negative-value":""}>{new Set(filteredInvoices.map(i=>i.currency_code)).size<=1?filteredInvoices.reduce((s,i)=>s+invoiceTotal(i.id),0).toLocaleString("en-US",{maximumFractionDigits:2})+" "+(filteredInvoices[0]?.currency_code||""):"—"}</th><th className={filteredInvoices.filter(i=>i.status==="posted").reduce((s,i)=>s+settlementAmount(i.id,"paid_amount"),0)<0?"negative-value":""}>{new Set(filteredInvoices.map(i=>i.currency_code)).size<=1?filteredInvoices.filter(i=>i.status==="posted").reduce((s,i)=>s+settlementAmount(i.id,"paid_amount"),0).toLocaleString("en-US",{maximumFractionDigits:2})+" "+(filteredInvoices[0]?.currency_code||""):"—"}</th><th className={filteredInvoices.filter(i=>i.status==="posted").reduce((s,i)=>s+settlementAmount(i.id,"returned_amount"),0)<0?"negative-value":""}>{new Set(filteredInvoices.map(i=>i.currency_code)).size<=1?filteredInvoices.filter(i=>i.status==="posted").reduce((s,i)=>s+settlementAmount(i.id,"returned_amount"),0).toLocaleString("en-US",{maximumFractionDigits:2})+" "+(filteredInvoices[0]?.currency_code||""):"—"}</th><th className={filteredInvoices.filter(i=>i.status==="posted").reduce((s,i)=>s+settlementAmount(i.id,"outstanding_amount"),0)<0?"negative-value":""}>{new Set(filteredInvoices.map(i=>i.currency_code)).size<=1?filteredInvoices.filter(i=>i.status==="posted").reduce((s,i)=>s+settlementAmount(i.id,"outstanding_amount"),0).toLocaleString("en-US",{maximumFractionDigits:2})+" "+(filteredInvoices[0]?.currency_code||""):"—"}</th><th/><th/><th/><th/></tr></tfoot></table>{loading&&<div className="empty-state">{t.loading}</div>}{!loading&&!filteredInvoices.length&&<div className="empty-state">{t.empty}</div>}</div></div><div className="catalog-actions" style={{justifyContent:"space-between",padding:12}}><span>{ar?"صفحة":"Page"} {invoicePage+1} / {Math.max(1,Math.ceil(invoiceTotalCount/invoicePageSize))} · {invoiceTotalCount}</span><div className="catalog-actions"><button type="button" className="catalog-button" disabled={invoicePage===0||loading} onClick={()=>setInvoicePage(p=>Math.max(0,p-1))}>{ar?"السابق":"Previous"}</button><button type="button" className="catalog-button" disabled={(invoicePage+1)*invoicePageSize>=invoiceTotalCount||loading} onClick={()=>setInvoicePage(p=>p+1)}>{ar?"التالي":"Next"}</button></div></div>
  {setupMissing&&<div className="notice"><span className="notice-dot"/>{t.setup}</div>}
  {selectedInvoice&&<div className="modal-backdrop document-detail-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget)setSelectedInvoice(null);}}><div ref={invoicePdfRef} className="catalog-modal wide document-detail-modal invoice-print-modal" role="dialog" aria-modal="true"><div className="company-print-header">{companyLogoUrl&&<img src={companyLogoUrl} alt={ar?"شعار الشركة":"Company logo"}/>}</div><div className="document-detail-heading"><div><span className="eyebrow">{ar?"تفاصيل الفاتورة":"Invoice details"}</span><h2>{shortDocumentNumber(selectedInvoice.document_number)}</h2><p>{formatDate(selectedInvoice.document_date)}</p></div><button className="catalog-button invoice-print-actions icon-only-action" onClick={()=>setSelectedInvoice(null)} title={ar?"إغلاق":"Close"} aria-label={ar?"إغلاق":"Close"}><X size={17}/></button></div><div className="document-detail-meta"><div><small>{t.date}</small><strong>{formatDate(selectedInvoice.document_date)}</strong></div><div><small>{t.party}</small><strong>{selectedInvoicePartyName}</strong></div><div><small>{t.status}</small><strong>{selectedInvoice.status==="posted"?t.posted:selectedInvoice.status==="cancelled"?t.cancelled:t.draft}</strong></div><div><small>{t.number}</small><strong>{shortDocumentNumber(selectedInvoice.document_number)}</strong></div></div>{selectedInvoice.status==="draft"&&canWrite&&<div className="document-detail-meta"><div className="full"><small>{t.warehouse}</small><div className="catalog-actions"><select value={draftWarehouse||metaByInvoice.get(selectedInvoice.id)?.warehouse_id||""} onChange={e=>setDraftWarehouse(e.target.value)}><option value="">—</option>{warehouses.map(w=><option key={w.id} value={w.id}>{ar?w.name_ar:(w.name_en||w.name_ar)}</option>)}</select><button className="catalog-button primary" disabled={warehouseSaving||!(draftWarehouse||metaByInvoice.get(selectedInvoice.id)?.warehouse_id)} onClick={()=>void saveDraftWarehouse()}>{warehouseSaving?"…":(ar?"حفظ المخزن":"Save warehouse")}</button></div></div></div>}<div className="table-wrap document-detail-lines"><table><thead><tr><th>{t.product}</th><th>{t.variant}</th><th>{ar?"الوحدة":"Unit"}</th><th>{t.qty}</th><th>{t.price}</th><th>{t.discount}</th><th>{t.total}</th>{selectedInvoice.status==="draft"&&canWrite&&<th>{ar?"حفظ":"Save"}</th>}</tr></thead><tbody>{selectedInvoiceDetailLines.map(line=>{const draft=draftLineEdit(line),product=products.find(p=>p.id===draft.product_id),warehouse=warehouses.find(w=>w.id===(draftWarehouse||metaByInvoice.get(selectedInvoice.id)?.warehouse_id));const candidates=products;const suggested=exactSourceProductMatch(line);const productWarehouseType=product?expectedWarehouseType(product.product_kind):undefined;const warehouseMismatch=!!warehouse&&!!productWarehouseType&&warehouse.warehouse_type!==productWarehouseType;return <tr key={line.id}><td data-label={t.product}>{selectedInvoice.status==="draft"&&canWrite?<><><ProductPicker products={candidates.map(p=>({id:p.id,name:productSearchLabel(p),searchText:`${p.sku||""} ${p.barcode||""} ${p.name_ar||""} ${p.name_en||""}`}))} value={draft.product_search} placeholder={ar?"ابحث بكود أو اسم الصنف":"Search item code or name"} emptyText={ar?"لا توجد أصناف مطابقة":"No matching items"} onChange={v=>updateDraftProductSearch(line.id,v,candidates)} onPick={id=>{const p=candidates.find(x=>x.id===id);if(p)updateDraftLine(line.id,{product_search:productSearchLabel(p),product_id:p.id,variant_id:p.variants[0]?.id||"",unit_code:p.base_unit,conversion_to_base:"1"});}}/></>{line.legacy_source_item_name&&<small className="operation-subtitle">{ar?"اسم المصدر: ":"Source: "}{line.legacy_source_item_name}</small>}{warehouseMismatch&&<small className="invoice-line-warning" role="status">{ar?`نوع الصنف (${productWarehouseType}) لا يتوافق مع المخزن الحالي (${warehouse?.warehouse_type}). اختر مخزناً مناسباً أولاً.`:`Item kind (${productWarehouseType}) does not match the selected warehouse (${warehouse?.warehouse_type}). Choose a compatible warehouse first.`}</small>}{suggested&&suggested.id!==draft.product_id&&selectedInvoice.status==="draft"&&canWrite&&<div className="invoice-line-suggestion"><small>{ar?"مطابقة مقترحة: ":"Suggested match: "}{ar?suggested.name_ar:(suggested.name_en||suggested.name_ar)}</small><button type="button" className="catalog-button" onClick={()=>updateDraftLine(line.id,{product_search:productSearchLabel(suggested),product_id:suggested.id,variant_id:suggested.variants[0]?.id||"",unit_code:suggested.base_unit,conversion_to_base:"1"})}>{ar?"استخدم المطابقة":"Use match"}</button></div>}{lineErrors[line.id]&&<small className="invoice-line-error" role="alert">{lineErrors[line.id]}</small>}</>:<>{line.productName}</>}</td><td data-label={t.variant}>{selectedInvoice.status==="draft"&&canWrite&&product?.variants.length?<select value={draft.variant_id} onChange={e=>updateDraftLine(line.id,{variant_id:e.target.value})}><option value="">—</option>{product.variants.map(v=><option key={v.id} value={v.id}>{v.size_code||"—"} · {v.color_code||"—"}</option>)}</select>:line.variantName||"—"}</td><td data-label={ar?"الوحدة":"Unit"}>{selectedInvoice.status==="draft"&&canWrite&&product?<select value={draft.unit_code} onChange={e=>{const u=product.units.find(x=>x.unit_code===e.target.value&&x.is_sales_unit);updateDraftLine(line.id,{unit_code:e.target.value,conversion_to_base:String(e.target.value===product.base_unit?1:u?.conversion_to_base||1)});}}><option value={product.base_unit}>{unitName(product.base_unit)}</option>{product.units.filter(u=>u.is_sales_unit&&u.unit_code!==product.base_unit).map(u=><option key={u.id} value={u.unit_code}>{unitName(u.unit_code)}</option>)}</select>:line.unitCode||"—"}</td><td data-label={t.qty}>{selectedInvoice.status==="draft"&&canWrite?<input type="number" min="0.0001" step="0.0001" value={draft.quantity} onChange={e=>updateDraftLine(line.id,{quantity:e.target.value})}/>:Number(line.quantity).toLocaleString("en-US")}</td><td data-label={t.price}>{selectedInvoice.status==="draft"&&canWrite?<input type="number" min="0" step="0.01" value={draft.unit_price} onChange={e=>updateDraftLine(line.id,{unit_price:e.target.value})}/>:Number(line.unit_price).toLocaleString("en-US")}</td><td data-label={t.discount}>{selectedInvoice.status==="draft"&&canWrite?<input type="number" min="0" step="0.01" value={draft.discount_amount} onChange={e=>updateDraftLine(line.id,{discount_amount:e.target.value})}/>:Number(line.discount_amount).toLocaleString("en-US")}</td><td data-label={t.total}>{(Math.max(0,Number(draft.quantity)||0)*Math.max(0,Number(draft.unit_price)||0)-Math.max(0,Number(draft.discount_amount)||0)).toLocaleString("en-US")}</td><td className="invoice-print-actions" data-label={ar?"حفظ":"Save"}>{selectedInvoice.status==="draft"&&canWrite&&<button type="button" className="catalog-button primary" disabled={lineSaving===line.id||warehouseMismatch} onClick={()=>void saveDraftInvoiceLine(line)} title={ar?"حفظ البند":"Save line"} aria-label={ar?"حفظ البند":"Save line"}><Save size={15}/>{ar?"حفظ البند":"Save line"}</button>}</td></tr>;})}</tbody><tfoot><tr><th>{ar?"الإجمالي":"Total"}: {selectedInvoiceDetailLines.length}</th><th/><th/><th className={selectedInvoiceDetailLines.reduce((s,line)=>s+Number(draftLineEdit(line).quantity||0),0)<0?"negative-value":""}>{selectedInvoiceDetailLines.reduce((s,line)=>s+Number(draftLineEdit(line).quantity||0),0).toLocaleString("en-US")}</th><th/><th className={selectedInvoiceDetailLines.reduce((s,line)=>s+Number(draftLineEdit(line).discount_amount||0),0)<0?"negative-value":""}>{selectedInvoiceDetailLines.reduce((s,line)=>s+Number(draftLineEdit(line).discount_amount||0),0).toLocaleString("en-US")}</th><th className={selectedInvoiceDetailLines.reduce((s,line)=>{const d=draftLineEdit(line);return s+Math.max(0,(Math.max(0,Number(d.quantity)||0)*Math.max(0,Number(d.unit_price)||0))-Math.max(0,Number(d.discount_amount)||0));},0)<0?"negative-value":""}>{selectedInvoiceDetailLines.reduce((s,line)=>{const d=draftLineEdit(line);return s+Math.max(0,(Math.max(0,Number(d.quantity)||0)*Math.max(0,Number(d.unit_price)||0))-Math.max(0,Number(d.discount_amount)||0));},0).toLocaleString("en-US")} {selectedInvoice.currency_code}</th>{selectedInvoice.status==="draft"&&canWrite&&<th/>}</tr></tfoot></table></div>{dirtyLineIds.length>0&&selectedInvoice.status==="draft"&&<div className="notice">{ar?"لديك بنود معدّلة لم تحفظ بعد. احفظ كل بند قبل الترحيل.":"You have unsaved line changes. Save each line before posting."}</div>}{error&&<div className="auth-message error" role="alert">{error}</div>}{notice&&<div className="auth-message success" role="status">{notice}</div>}<div className="document-detail-total"><span>{t.total}</span><strong className={((selectedInvoiceDraftTotal)<0?"negative-value":"")}>{selectedInvoiceDraftTotal.toLocaleString("en-US")} {selectedInvoice.currency_code}</strong></div>{selectedInvoice.status==="posted"&&<div className="document-detail-related"><h3>{ar?"سندات التحصيل المرتبطة":"Linked Collection Vouchers"}</h3><div className="table-wrap"><table><thead><tr><th>{ar?"رقم السند":"Voucher No."}</th><th>{ar?"التاريخ":"Date"}</th><th>{ar?"المبلغ المخصص":"Allocated Amount"}</th><th>{ar?"الحالة":"Status"}</th></tr></thead><tbody>{invoiceVouchers.map(v=><tr key={v.id}><td>{shortDocumentNumber(v.docNumber)}</td><td>{v.docDate?formatDate(v.docDate):"—"}</td><td className={((v.amount)<0?"negative-value":"")}>{v.amount.toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:2})} {selectedInvoice.currency_code}</td><td>{v.status}</td></tr>)}</tbody><tfoot><tr><th>{ar?"الإجمالي":"Total"}: {invoiceVouchers.length}</th><th/><th className={invoiceVouchers.reduce((s,v)=>s+Number(v.amount||0),0)<0?"negative-value":""}>{invoiceVouchers.reduce((s,v)=>s+Number(v.amount||0),0).toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:2})} {selectedInvoice.currency_code}</th><th/></tr></tfoot></table>{invoiceVouchers.length===0&&<div className="empty-state">{ar?"لا توجد سندات تحصيل مرتبطة بهذه الفاتورة.":"No linked collection vouchers for this invoice."}</div>}</div></div>}<div className="catalog-form-actions invoice-print-actions">{selectedInvoice.status==="draft"&&canWrite&&<button className="catalog-button primary" onClick={()=>void post(selectedInvoice.id)} disabled={posting===selectedInvoice.id||lineSaving!==""||dirtyLineIds.length>0} title={posting===selectedInvoice.id?t.posting:t.post} aria-label={posting===selectedInvoice.id?t.posting:t.post}><CheckCircle2 size={15}/>{posting===selectedInvoice.id?t.posting:t.post}</button>}{selectedInvoice.status==="posted"&&canWrite&&<button className="catalog-button" onClick={openPostedInvoiceEditor} title={t.editPosted} aria-label={t.editPosted}><Pencil size={15}/>{t.editPosted}</button>}<button className="catalog-button primary" onClick={()=>{const data=buildSelectedInvoiceDocument();if(!data)return;void printInvoiceDocument(data).then(opened=>{if(!opened)window.print();});}} title={t.print} aria-label={t.print}><Printer size={15}/>{t.print}</button><button className="catalog-button" onClick={()=>void shareInvoicePdf()} disabled={pdfBusy} title={ar?"مشاركة PDF":"Share PDF"} aria-label={ar?"مشاركة PDF":"Share PDF"}><Share2 size={15}/>{ar?"مشاركة PDF":"Share PDF"}</button><button className="catalog-button icon-only-action" onClick={()=>setSelectedInvoice(null)} title={ar?"إغلاق":"Close"} aria-label={ar?"إغلاق":"Close"}><X size={17}/></button></div></div></div>}
  {editOpen&&selectedInvoice&&<div className="modal-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget&&!editSaving)setEditOpen(false);}}><div className="catalog-modal wide" role="dialog" aria-modal="true"><div style={{display:"flex",justifyContent:"space-between",alignItems:"center"}}><h2>{t.editPosted} · {shortDocumentNumber(selectedInvoice.document_number)}</h2><button type="button" className="catalog-button icon-only-action" onClick={()=>setEditOpen(false)} disabled={editSaving}><X size={17}/></button></div><div className="notice"><span className="notice-dot"/>{t.editWarning}</div><form onSubmit={savePostedInvoiceEdit}><div className="table-wrap document-detail-lines"><table><thead><tr><th>{t.product}</th><th>{t.qty}</th><th>{t.price}</th><th>{t.discount}</th></tr></thead><tbody>{selectedInvoiceDetailLines.map(line=>{const draft=editLines.find(x=>x.id===line.id);return <tr key={line.id}><td>{line.productName} · {line.variantName||"—"}</td><td className={((Number(line.quantity))<0?"negative-value":"")}>{Number(line.quantity).toLocaleString("en-US")}</td><td><input type="number" min="0" step="0.01" value={draft?.unit_price??""} onChange={e=>setEditLines(v=>v.map(x=>x.id===line.id?{...x,unit_price:e.target.value}:x))} required/></td><td><input type="number" min="0" step="0.01" value={draft?.discount_amount??""} onChange={e=>setEditLines(v=>v.map(x=>x.id===line.id?{...x,discount_amount:e.target.value}:x))} required/></td></tr>;})}</tbody><tfoot><tr><th>{ar?"الإجمالي":"Total"}: {selectedInvoiceDetailLines.length}</th><th className={selectedInvoiceDetailLines.reduce((s,line)=>s+Number(line.quantity||0),0)<0?"negative-value":""}>{selectedInvoiceDetailLines.reduce((s,line)=>s+Number(line.quantity||0),0).toLocaleString("en-US")}</th><th/><th className={selectedInvoiceDetailLines.reduce((s,line)=>s+Number(line.discount_amount||0),0)<0?"negative-value":""}>{selectedInvoiceDetailLines.reduce((s,line)=>s+Number(line.discount_amount||0),0).toLocaleString("en-US")}</th></tr></tfoot></table></div><label className="full">{t.editReason}<textarea rows={3} value={editReason} onChange={e=>setEditReason(e.target.value)} required maxLength={500}/></label>{error&&<div className="auth-message error" role="alert">{error}</div>}<div className="catalog-form-actions"><button type="button" className="catalog-button" onClick={()=>setEditOpen(false)} disabled={editSaving}>{t.cancel}</button><button type="submit" className="catalog-button primary" disabled={editSaving||!editReason.trim()}>{editSaving?t.editing:t.saveEdit}</button></div></form></div></div>}
  {show&&<div className="modal-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget)setShow(false);}}><div className="catalog-modal" role="dialog" aria-modal="true"><div style={{display:"flex",justifyContent:"space-between",alignItems:"center"}}><h2><ReceiptText size={18} style={{verticalAlign:"middle",marginInlineEnd:8}}/>{t.new}</h2><button type="button" className="catalog-button" onClick={()=>setShow(false)}>×</button></div><form onSubmit={create}>
  <div className="inventory-tabs"><button type="button" className={mode==="delivery"?"selected":""} onClick={()=>setMode("delivery")}>{t.existingMode}</button><button type="button" className={mode==="oneStep"?"selected":""} onClick={()=>setMode("oneStep")}>{t.oneStepMode}</button></div>{mode==="oneStep"&&<div className="auth-message success" style={{marginTop:8}}>{ar?"وضع الفاتورة المباشرة يخصم المخزون ويُرحّل القيد مباشرة دون مستندات وسيطة.":"Direct invoice mode posts the invoice, stock issue and journal directly without intermediate documents."}</div>}
  {mode==="oneStep"?<div className="catalog-form">
   <label>{t.party}<SearchSelect value={oneStepDraft.party_id} required placeholder={ar?"اختر العميل — اكتب للبحث":"Select customer — type to search"} onChange={id=>setOneStepDraft(v=>({...v,party_id:id}))} options={parties.filter(p=>p.party_kind==="customer"||p.party_kind==="both").map(p=>({id:p.id,name:ar?p.name_ar:(p.name_en||p.name_ar),searchText:`${p.name_ar} ${p.name_en||""}`}))}/></label>
   <label className="full one-step-auto-stock"><input type="checkbox" checked={oneStepDraft.auto_stock_effect} onChange={e=>setOneStepDraft(v=>({...v,auto_stock_effect:e.target.checked}))}/><span>{ar?"يُسجَّل كإذن تسليم فوراً (خصم من المخزون وترحيل القيد)":"Act as delivery note immediately (stock out + post journal)"}</span></label>
   <label>{t.warehouse}<select value={oneStepDraft.warehouse_id} onChange={e=>setOneStepDraft(v=>({...v,warehouse_id:e.target.value}))} required><option value="">—</option>{warehouses.map(w=><option key={w.id} value={w.id}>{ar?w.name_ar:(w.name_en||w.name_ar)}</option>)}</select></label>
   <label className="full">{t.barcodeScan}<div className="barcode-scan-controls"><input dir="ltr" autoFocus value={barcodeInput} onChange={e=>setBarcodeInput(e.target.value)} onKeyDown={e=>{if(e.key==="Enter"){e.preventDefault();scanBarcode();}}} placeholder="EAN / UPC / SKU"/><button type="button" className="catalog-button" onClick={()=>setCameraOpen(true)}><Camera size={15}/>{ar?"فتح الكاميرا":"Open camera"}</button></div></label><div className="full one-step-lines"><div className="one-step-lines-head"><strong>{ar?"بنود الفاتورة":"Invoice Lines"}</strong><button type="button" className="catalog-button" onClick={()=>setOneStepLines(v=>[...v,{id:crypto.randomUUID(),product_id:"",product_search:"",variant_id:"",quantity:"1",price:"0",discount:"0",unit_code:"",conversion_to_base:"1"}])}><Plus size={14}/>{ar?"إضافة بند":"Add Line"}</button></div>
    {oneStepLines.map(line=><div className="one-step-line" key={line.id}>
     <label>{t.product}<ProductPicker products={products.map(p=>({id:p.id,name:productSearchLabel(p),searchText:`${p.sku||""} ${p.barcode||""} ${p.name_ar||""} ${p.name_en||""}`}))} value={line.product_search} placeholder={ar?"ابحث بالكود أو اسم الصنف…":"Search by code or item name…"} emptyText={ar?"لا توجد أصناف مطابقة":"No matching items"} required onChange={v=>setOneStepLines(prev=>prev.map(x=>{if(x.id!==line.id)return x;const m=products.find(p=>productSearchLabel(p)===v);return {...x,product_search:v,product_id:m?.id||"",variant_id:m?.variants[0]?.id||"",unit_code:m?.base_unit||"",conversion_to_base:"1"};}))} onPick={id=>setOneStepLines(prev=>prev.map(x=>{if(x.id!==line.id)return x;const product=products.find(p=>p.id===id);return product?{...x,product_id:id,product_search:productSearchLabel(product),variant_id:product.variants[0]?.id||"",unit_code:product.base_unit,conversion_to_base:"1"}:x;}))}/></label><label>{ar?"الوحدة":"Unit"}<select value={line.unit_code||products.find(p=>p.id===line.product_id)?.base_unit||""} onChange={e=>{const product=products.find(p=>p.id===line.product_id);const mapping=product?.units.find(u=>u.unit_code===e.target.value&&u.is_sales_unit);setOneStepLines(v=>v.map(x=>x.id===line.id?{...x,unit_code:e.target.value,conversion_to_base:String(mapping?.conversion_to_base||1)}:x));}} required><option value="">{ar?"اختر الوحدة":"Select unit"}</option>{(()=>{const product=products.find(p=>p.id===line.product_id);return product?[<option key={product.base_unit} value={product.base_unit}>{unitName(product.base_unit)}</option>,...product.units.filter(u=>u.is_sales_unit&&u.unit_code!==product.base_unit).map(u=><option key={u.id} value={u.unit_code}>{unitName(u.unit_code)}</option>)]:[];})()}</select></label>{!!products.find(p=>p.id===line.product_id)?.variants.length&&<label>{t.variant}<select value={line.variant_id} onChange={e=>setOneStepLines(v=>v.map(x=>x.id===line.id?{...x,variant_id:e.target.value}:x))} required><option value="">{ar?"اختر المقاس / اللون":"Select variant"}</option>{products.find(p=>p.id===line.product_id)?.variants.map(v=><option key={v.id} value={v.id}>{v.size_code} · {v.color_code}</option>)}</select></label>}
     <label>{t.qty}<input type="number" min="0.0001" step="0.0001" value={line.quantity} onChange={e=>setOneStepLines(v=>v.map(x=>x.id===line.id?{...x,quantity:e.target.value}:x))} required/></label>
     <label>{t.price}<input type="number" min="0" step="0.01" value={line.price} onChange={e=>setOneStepLines(v=>v.map(x=>x.id===line.id?{...x,price:e.target.value}:x))} required/></label>
     <label>{t.discount}<input type="number" min="0" step="0.01" value={line.discount} onChange={e=>setOneStepLines(v=>v.map(x=>x.id===line.id?{...x,discount:e.target.value}:x))}/></label>
     <button type="button" className="catalog-button" disabled={oneStepLines.length===1} onClick={()=>setOneStepLines(v=>v.filter(x=>x.id!==line.id))}><XCircle size={14}/>{ar?"حذف البند":"Remove line"}</button>
    </div>)}
   </div>
   <label>{ar?"العملة":"Currency"}<select value={oneStepDraft.currency_code} onChange={e=>setOneStepDraft(v=>({...v,currency_code:e.target.value}))}>{currencies.map(x=><option key={x.code} value={x.code}>{ar?x.name_ar:x.name_en}</option>)}</select></label>
   {oneStepDraft.currency_code!==baseCurrency&&<label>{ar?"سعر الصرف":"Exchange Rate"}<input type="number" min="0.000001" step="0.000001" value={oneStepDraft.exchange_rate} onChange={e=>setOneStepDraft(v=>({...v,exchange_rate:e.target.value}))} required/></label>}
  </div>:<><div className="catalog-form"><label className="full">{t.delivery}<select value={selected} onChange={e=>setSelected(e.target.value)} required><option value="">{t.choose}</option>{deliveryLineOptions.map(x=><option key={x.id} value={x.id}>{x.delivery} · {x.item} · {x.remaining}</option>)}</select></label><label>{t.qty}<input type="number" min="0.0001" max={selectedLine?.remaining} step="0.0001" value={quantity} onChange={e=>setQuantity(e.target.value)} required/></label><label>{t.remaining}<input readOnly value={selectedLine?.remaining??"—"}/></label></div>{!deliveryLineOptions.length&&<div className="auth-message error">{t.noDeliveries}</div>}</>}<div className="catalog-form-actions"><button type="button" className="catalog-button" onClick={()=>setShow(false)}>{t.cancel}</button><button type="submit" className="catalog-button primary" disabled={!canWrite||saving||(mode==="delivery"?!selectedLine:(!oneStepDraft.party_id||!oneStepDraft.warehouse_id||!oneStepLines.length||oneStepLines.some(line=>!line.product_id)))}>{saving?"…":t.create}</button></div></form></div></div>}
 {cameraOpen&&<BarcodeCameraScanner language={language} onDetected={code=>{setCameraOpen(false);scanBarcode(code);}} onClose={()=>setCameraOpen(false)}/>}
  </section>;
}

