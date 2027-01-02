import {formatDate, shortDocumentNumber, currencyLabel } from "../../lib/format";
import { lazy, Suspense, useEffect, useRef, useState, type FormEvent } from "react";
import { Plus, Search, X, FileText, CheckCircle2, Save, Camera, Pencil, Eye } from "lucide-react";
import BarcodeCameraScanner from "../../components/BarcodeCameraScanner";
import { docStatusLabel } from "../../lib/labels";
const PurchaseReceivingPage = lazy(() => import("./PurchaseReceivingPage"));
const SalesDeliveryPage = lazy(() => import("./SalesDeliveryPage"));
const SalesInvoicePage = lazy(() => import("./SalesInvoicePage"));
const QuotationsPage = lazy(() => import("./QuotationsPage"));
const PurchaseInvoicePage = lazy(() => import("./PurchaseInvoicePage"));
const ReturnsPage = lazy(() => import("./ReturnsPage"));
import type { Language } from "../../i18n";
import DateRangeFilter from "../../components/DateRangeFilter";
import ProductPicker from "../../components/ProductPicker";
import SearchSelect from "../../components/SearchSelect";
import PlaceholderSelect from "../../components/PlaceholderSelect";
import type { Json, Tables } from "../../lib/database.types";
import { supabase } from "../../lib/supabase";
import { getErpScope, getDatabaseError, localDateString, fetchRowsInChunks, fetchAllRows } from "../../lib/erp";
import { nextDocumentNumber } from "../../lib/documentNumber";
import { useErpRealtimeRefresh } from "../../lib/realtime";
import { invalidateQueryCache } from "../../lib/queryCache";
import { takeDocumentIntent } from "../../lib/documentIntent";
import { usePartyBalances, partyBalanceLabel } from "../../lib/partyBalances";
import { useCreateIntent } from "../../lib/createIntent";
import { confirmDiscard } from "../../lib/discardGuard";
import { useActionPermissions } from "../../lib/actionPermissions";

type Kind="sales"|"purchases";
type Party=Pick<Tables<"parties">,"id"|"party_code"|"name_ar"|"name_en"|"party_kind">;
type Variant=Pick<Tables<"product_variants">,"id"|"product_id"|"size_code"|"color_code"|"barcode">;
type Product=Pick<Tables<"products">,"id"|"sku"|"name_ar"|"name_en"|"base_unit"|"is_active"|"barcode">&{variants:Variant[]};
type UnitMapping=Pick<Tables<"product_units">,"id"|"product_id"|"unit_code"|"conversion_to_base"|"is_purchase_unit"|"is_sales_unit">;
type Document=Pick<Tables<"documents">,"id"|"document_number"|"document_date"|"document_type"|"party_id"|"status">;
type Line=Pick<Tables<"document_lines">,"id"|"document_id"|"product_id"|"variant_id"|"quantity"|"unit_price"|"discount_amount"|"line_total">;
type DocumentView=Document&{party:Party|null;lines:(Line&{product:Product|null})[]};
type DraftLine={product:string;productSearch:string;variant:string;unit:string;quantity:string;price:string;discount:string};
type DocumentLineDraft=DraftLine;
const text={
 ar:{sales:{title:"المبيعات",subtitle:"عروض الأسعار وأوامر البيع وفواتير العملاء — المسودات تحفظ في قاعدة البيانات",add:"إنشاء أمر بيع",number:"رقم المستند",date:"التاريخ",party:"العميل",item:"الصنف",variant:"المقاس / اللون",qty:"الكمية",price:"سعر الوحدة",discount:"الخصم",total:"الإجمالي",status:"الحالة",draft:"مسودة",all:"كل المستندات",search:"ابحث برقم المستند أو العميل...",create:"حفظ كمسودة",cancel:"إلغاء",chooseParty:"اختر العميل",chooseItem:"اختر الصنف",required:"أدخل العميل والصنف وكمية وسعر صحيحين.",saved:"تم حفظ أمر البيع ومسطرته في قاعدة البيانات.",sum:"إجمالي قيمة المسودات والمستندات",count:"عدد المستندات",empty:"لا توجد مستندات مسجلة.",loading:"جارٍ تحميل المستندات...",config:"اتصال قاعدة البيانات غير مهيأ. تحقق من إعدادات الاتصال ثم حاول مرة أخرى.",closeWithoutSaving:"إغلاق دون حفظ",noOptions:"أضف عميلاً وصنفاً أولاً.",draftOnly:"الحفظ ينشئ مسودة فقط. لا يتم حجز أو صرف المخزون ولا ترحيل الحسابات قبل استكمال الاعتماد والترحيل.",approved:"معتمد",partiallyReceived:"استلام جزئي",received:"مستلم بالكامل",approve:"اعتماد أمر الشراء",approving:"جارٍ الاعتماد...",approvedNotice:"تم اعتماد أمر الشراء. يمكنك الآن إنشاء إذن استلام.",actions:"الإجراء",ordersTab:"أوامر الشراء",receiptsTab:"استلام وفحص",deliveriesTab:"أذون التسليم",invoicesTab:"فواتير العملاء",quotationsTab:"عروض الأسعار",purchaseInvoicesTab:"فواتير الموردين",returnsTab:"مردودات",approveSales:"اعتماد أمر البيع",addLine:"إضافة صنف",removeLine:"حذف",salesApproved:"تم اعتماد أمر البيع ويمكن الآن إنشاء إذن تسليم."},purchases:{title:"المشتريات",subtitle:"طلبات الشراء وأوامر الشراء وفواتير الموردين — المسودات تحفظ في قاعدة البيانات",add:"إنشاء أمر شراء",number:"رقم المستند",date:"التاريخ",party:"المورد",item:"الصنف",variant:"المقاس / اللون",qty:"الكمية",price:"سعر الوحدة",discount:"الخصم",total:"الإجمالي",status:"الحالة",draft:"مسودة",all:"كل المستندات",search:"ابحث برقم المستند أو المورد...",create:"حفظ كمسودة",cancel:"إلغاء",chooseParty:"اختر المورد",chooseItem:"اختر الصنف",required:"أدخل المورد والصنف وكمية وسعر صحيحين.",saved:"تم حفظ أمر الشراء ومسطرته في قاعدة البيانات.",sum:"إجمالي قيمة المسودات والمستندات",count:"عدد المستندات",empty:"لا توجد مستندات مسجلة.",loading:"جارٍ تحميل المستندات...",config:"اتصال قاعدة البيانات غير مهيأ. تحقق من إعدادات الاتصال ثم حاول مرة أخرى.",closeWithoutSaving:"إغلاق دون حفظ",noOptions:"أضف مورداً وصنفاً أولاً.",draftOnly:"الحفظ ينشئ مسودة فقط. لا يتم استلام المخزون ولا ترحيل الحسابات قبل استكمال الاعتماد والترحيل.",approved:"معتمد",partiallyReceived:"استلام جزئي",received:"مستلم بالكامل",approve:"اعتماد أمر الشراء",approving:"جارٍ الاعتماد...",approvedNotice:"تم اعتماد أمر الشراء. يمكنك الآن إنشاء إذن استلام.",actions:"الإجراء",ordersTab:"أوامر الشراء",receiptsTab:"استلام وفحص",deliveriesTab:"أذون التسليم",invoicesTab:"فواتير العملاء",quotationsTab:"عروض الأسعار",purchaseInvoicesTab:"فواتير الموردين",returnsTab:"مردودات",approveSales:"اعتماد أمر البيع",addLine:"إضافة صنف",removeLine:"حذف",salesApproved:"تم اعتماد أمر البيع ويمكن الآن إنشاء إذن تسليم."}},
 en:{sales:{title:"Sales",subtitle:"Quotations, sales orders and customer invoices — drafts are saved in the database",add:"Create Sales Order",number:"Document No.",date:"Date",party:"Customer",item:"Item",variant:"Size / Color",qty:"Quantity",price:"Unit Price",discount:"Discount",total:"Total",status:"Status",draft:"Draft",all:"All Documents",search:"Search document or customer...",create:"Save Draft",cancel:"Cancel",chooseParty:"Select customer",chooseItem:"Select item",required:"Enter a customer, item, valid quantity and price.",saved:"Sales order and its line were saved to the database.",sum:"Total Document Value",count:"Documents",empty:"No documents recorded.",loading:"Loading documents...",config:"Database connection is not configured. Check the connection settings and try again.",closeWithoutSaving:"Close without saving",noOptions:"Add a customer and item first.",draftOnly:"Saving creates a draft only. No stock is reserved or issued and no accounting entries are posted until approval and posting workflows are completed.",approved:"Approved",partiallyReceived:"Partially Received",received:"Fully Received",approve:"Approve Purchase Order",approving:"Approving...",approvedNotice:"Purchase order approved. You can now create a goods receipt.",actions:"Action",ordersTab:"Purchase Orders",receiptsTab:"Goods Receiving",deliveriesTab:"Customer Deliveries",invoicesTab:"Customer Invoices",quotationsTab:"Quotations",purchaseInvoicesTab:"Supplier Invoices",returnsTab:"Returns",approveSales:"Approve Sales Order",addLine:"Add Item",removeLine:"Remove",salesApproved:"Sales order approved. You can now create a delivery note."},purchases:{title:"Purchases",subtitle:"Purchase requests, purchase orders and supplier invoices — drafts are saved in the database",add:"Create Purchase Order",number:"Document No.",date:"Date",party:"Supplier",item:"Item",variant:"Size / Color",qty:"Quantity",price:"Unit Price",discount:"Discount",total:"Total",status:"Status",draft:"Draft",all:"All Documents",search:"Search document or supplier...",create:"Save Draft",cancel:"Cancel",chooseParty:"Select supplier",chooseItem:"Select item",required:"Enter a supplier, item, valid quantity and price.",saved:"Purchase order and its line were saved to the database.",sum:"Total Document Value",count:"Documents",empty:"No documents recorded.",loading:"Loading documents...",config:"Database connection is not configured. Check the connection settings and try again.",closeWithoutSaving:"Close without saving",noOptions:"Add a supplier and item first.",draftOnly:"Saving creates a draft only. No stock is received and no accounting entries are posted until approval and posting workflows are completed.",approved:"Approved",partiallyReceived:"Partially Received",received:"Fully Received",approve:"Approve Purchase Order",approving:"Approving...",approvedNotice:"Purchase order approved. You can now create a goods receipt.",actions:"Action",ordersTab:"Purchase Orders",receiptsTab:"Goods Receiving",deliveriesTab:"Customer Deliveries",invoicesTab:"Customer Invoices",quotationsTab:"Quotations",purchaseInvoicesTab:"Supplier Invoices",returnsTab:"Returns",approveSales:"Approve Sales Order",addLine:"Add Item",removeLine:"Remove",salesApproved:"Sales order approved. You can now create a delivery note."}}
};
export default function TradingPage({language,kind,canWrite=false,canTreasuryView=false,canSettle=false,workflowVisibleKeys=[],isActive=true}:{language:Language;kind:Kind;canWrite?:boolean;canTreasuryView?:boolean;canSettle?:boolean;workflowVisibleKeys?:string[];isActive?:boolean}){
 const ar=language==="ar",t=text[language][kind],isSales=kind==="sales";
 const perms=useActionPermissions();
 const canCreate=canWrite&&perms.can(kind==="sales"?"sales.create":"purchases.create");
 const canEdit=canWrite&&perms.can(kind==="sales"?"sales.create":"purchases.create");
 const canApprove=canWrite&&perms.can(kind==="sales"?"sales.approve":"purchases.approve");
 const lockedCreate=ar?"لا تملك صلاحية الإنشاء في هذا القسم":"You do not have the create permission in this section";
 const lockedEdit=ar?"لا تملك صلاحية التعديل في هذا القسم":"You do not have the edit permission in this section";
 const lockedApprove=ar?"لا تملك صلاحية الاعتماد في هذا القسم":"You do not have the approve permission in this section";
 const [rows,setRows]=useState<DocumentView[]>([]),[parties,setParties]=useState<Party[]>([]),[products,setProducts]=useState<Product[]>([]),[productUnits,setProductUnits]=useState<UnitMapping[]>([]),[baseCurrency,setBaseCurrency]=useState("EGP");
 const [orderTotalCount,setOrderTotalCount]=useState(0),[orderDraftCount,setOrderDraftCount]=useState(0),[orderQuantityTotal,setOrderQuantityTotal]=useState(0),[orderAmountTotal,setOrderAmountTotal]=useState(0),[hasMoreOrders,setHasMoreOrders]=useState(false);
 const orderLoadTokenRef=useRef(0),orderAbortRef=useRef<AbortController|null>(null);
 const partyBalances=usePartyBalances(isActive);
 const [query,setQuery]=useState(""),[searchCameraOpen,setSearchCameraOpen]=useState(false),[dateRange,setDateRange]=useState({from:"",to:""}),[show,setShow]=useState(false),[selectedDocument,setSelectedDocument]=useState<DocumentView|null>(null),[loading,setLoading]=useState(true),[saving,setSaving]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState("");
 const [draftParty,setDraftParty]=useState(""),[draftLines,setDraftLines]=useState<DraftLine[]>([{product:"",productSearch:"",variant:"",unit:"",quantity:"1",price:"0",discount:"0"}]);
 const [documentLineEdits,setDocumentLineEdits]=useState<Record<string,DocumentLineDraft>>({}),[documentLineSaving,setDocumentLineSaving]=useState(""),[documentLineErrors,setDocumentLineErrors]=useState<Record<string,string>>({}),[documentDirtyLineIds,setDocumentDirtyLineIds]=useState<string[]>([]),[documentDetailEditing,setDocumentDetailEditing]=useState(false),[documentReason,setDocumentReason]=useState("");
 const [purchaseView,setPurchaseView]=useState<"orders"|"receipts"|"invoices"|"returns">("invoices"),[salesView,setSalesView]=useState<"orders"|"deliveries"|"invoices"|"returns"|"quotations">("invoices"),[approvingId,setApprovingId]=useState(""),[approvingSalesId,setApprovingSalesId]=useState(""),[intentDocumentId,setIntentDocumentId]=useState(""),[intentReturnId,setIntentReturnId]=useState("");
 function productSearchLabel(product:Product){return ar?product.name_ar:(product.name_en||product.name_ar);}
 async function closeOrderForm(){
  if(saving)return;
  const firstParty=availableParties[0]?.id||"";
  const firstProduct=products[0]?.id||"";
  const dirty=Boolean((draftParty&&draftParty!==firstParty)||draftLines.length>1||draftLines.some(line=>line.product!==firstProduct||line.quantity!=="1"||Number(line.price)!==0||Number(line.discount)!==0));
  if(!(await confirmDiscard(dirty,ar)))return;
  setShow(false);
 }
 function updateDraftProductSearch(index:number,value:string){const match=products.find(p=>productSearchLabel(p).normalize("NFKC").toLocaleLowerCase()===value.normalize("NFKC").toLocaleLowerCase()||p.sku.normalize("NFKC").toLocaleLowerCase()===value.normalize("NFKC").toLocaleLowerCase());updateDraftLine(index,{productSearch:value,product:match?.id||"",variant:match?.variants[0]?.id||"",unit:match?.base_unit||""});}
 function documentLineDraft(line:Line&{product:Product|null}):DocumentLineDraft{return documentLineEdits[line.id]||{product:line.product_id,productSearch:line.product?productSearchLabel(line.product):"",variant:line.variant_id||"",unit:line.product?.base_unit||"",quantity:String(line.quantity),price:String(line.unit_price),discount:String(line.discount_amount)};}
 function openDocumentDetails(document:DocumentView){setDocumentDetailEditing(false);setDocumentReason("");setDocumentLineEdits(Object.fromEntries(document.lines.map(line=>[line.id,{product:line.product_id,productSearch:line.product?productSearchLabel(line.product):"",variant:line.variant_id||"",unit:line.product?.base_unit||"",quantity:String(line.quantity),price:String(line.unit_price),discount:String(line.discount_amount)}])));setDocumentDirtyLineIds([]);setDocumentLineErrors({});setError("");setNotice("");setSelectedDocument(document);}
 function updateDocumentLine(id:string,patch:Partial<DocumentLineDraft>){const line=selectedDocument?.lines.find(x=>x.id===id);if(!line)return;const current=documentLineDraft(line);setDocumentLineEdits(v=>({...v,[id]:{...current,...patch}}));setDocumentDirtyLineIds(v=>v.includes(id)?v:[...v,id]);setDocumentLineErrors(v=>{const next={...v};delete next[id];return next;});setError("");}
 function updateDocumentProductSearch(id:string,value:string){const match=products.find(p=>productSearchLabel(p).normalize("NFKC").toLocaleLowerCase()===value.normalize("NFKC").toLocaleLowerCase()||p.sku.normalize("NFKC").toLocaleLowerCase()===value.normalize("NFKC").toLocaleLowerCase());updateDocumentLine(id,{productSearch:value,product:match?.id||"",variant:match?.variants[0]?.id||"",unit:match?.base_unit||""});}
 async function saveAllDocumentLines(){
  if(!supabase||!selectedDocument||selectedDocument.status!=="draft"||!canEdit)return;
  const targets=selectedDocument.lines.filter(line=>documentDirtyLineIds.includes(line.id));
  if(!targets.length){setError("");setNotice(ar?"لا توجد تعديلات لحفظها.":"No changes to save.");return;}
  const reason=documentReason.trim();
  if(!reason){setError(ar?"اكتب سبب التعديل لحفظ التغييرات.":"Enter a reason for the edit to save changes.");return;}
  const invalid=ar?"اختر صنفاً ومقاساً صحيحين، وتأكد من الكمية والسعر والخصم.":"Choose a valid item/variant and check quantity, price and discount.";
  const prepared:{line:Line&{product:Product|null};draft:DocumentLineDraft;product:Product;quantity:number;price:number;discount:number;factor:number}[]=[];
  for(const line of targets){
   const draft=documentLineDraft(line),product=products.find(p=>p.id===draft.product);
   const quantity=Number(draft.quantity),price=Number(draft.price),discount=Number(draft.discount),factor=lineUnitFactor(draft.product,draft.unit||product?.base_unit||"");
   if(!product||!Number.isFinite(quantity)||quantity<=0||!Number.isFinite(price)||price<0||!Number.isFinite(discount)||discount<0||discount>quantity*price||!Number.isFinite(factor)||factor<=0||(product.variants.length>0&&!draft.variant)){
    setError(invalid);setDocumentLineErrors(v=>({...v,[line.id]:invalid}));return;
   }
   prepared.push({line,draft,product,quantity,price,discount,factor});
  }
  setDocumentLineSaving("all");setError("");setNotice("");
  const savedIds:string[]=[];
  try{
   for(const item of prepared){
    const {line,draft,product,quantity,price,discount,factor}=item;
    const {error}=await supabase.rpc("update_draft_trade_document_line_with_reason",{p_document_id:selectedDocument.id,p_line_id:line.id,p_product_id:product.id,p_variant_id:draft.variant||null,p_quantity:quantity*factor,p_unit_price:price/factor,p_discount_amount:discount,p_reason:reason});
    if(error)throw error;
    const nextLine={...line,product_id:product.id,variant_id:draft.variant||null,quantity:quantity*factor,unit_price:price/factor,discount_amount:discount,line_total:Math.round((quantity*price-discount)*100)/100,product};
    savedIds.push(line.id);
    setSelectedDocument(v=>v?{...v,lines:v.lines.map(x=>x.id===line.id?nextLine:x)}:v);
    setDocumentDirtyLineIds(v=>v.filter(id=>id!==line.id));
    setDocumentLineErrors(v=>{const next={...v};delete next[line.id];return next;});
   }
   setDocumentDetailEditing(false);setDocumentReason("");
   setNotice(ar?"تم حفظ جميع تعديلات البنود.":"All line changes saved.");
   await load();
  }catch(e){
   const message=getDatabaseError(e,language);
   setError(message);
   const last=prepared[savedIds.length];
   if(last)setDocumentLineErrors(v=>({...v,[last.line.id]:message}));
  }finally{setDocumentLineSaving("");}
 }

 async function load(append=false){
  if(!supabase){setError(t.config);setLoading(false);return;}
  const requestToken=++orderLoadTokenRef.current;
  orderAbortRef.current?.abort();
  const controller=new AbortController();
  orderAbortRef.current=controller;
  const offset=append?rows.length:0;
  setLoading(true);setError("");
  if(!append){setRows([]);setOrderTotalCount(0);setOrderDraftCount(0);setOrderQuantityTotal(0);setOrderAmountTotal(0);setHasMoreOrders(false);}
  try{
   const scope=await getErpScope();
   const [partyResult,productResult,registerResult,orgResult]=await Promise.all([
    fetchAllRows(supabase.from("parties").select("id,party_code,name_ar,name_en,party_kind").eq("is_active",true).order("party_code").order("id").abortSignal(controller.signal)),
    fetchAllRows(supabase.from("products").select("id,sku,name_ar,name_en,base_unit,is_active,barcode").eq("is_active",true).order("sku").order("id").abortSignal(controller.signal)),
    (supabase as any).rpc("trade_order_register_page",{
      p_branch_id:scope.branchId,
      p_document_type:isSales?"sales_order":"purchase_order",
      p_limit:100,
      p_offset:offset,
      p_search:query.trim()||null,
      p_from_date:dateRange.from||null,
      p_to_date:dateRange.to||null
    }).abortSignal(controller.signal),
    supabase.from("organizations").select("base_currency").eq("id",scope.organizationId).abortSignal(controller.signal).single()
   ]);
   if(requestToken!==orderLoadTokenRef.current)return;
   if(partyResult.error)throw partyResult.error;
   if(productResult.error)throw productResult.error;
   if(registerResult.error)throw registerResult.error;
   if(orgResult.error)throw orgResult.error;
   const payload=(registerResult.data||{}) as {rows?:DocumentView[];total_count?:number;draft_count?:number;quantity_total?:number;amount_total?:number};
   const docs=payload.rows||[];
   const productRows=(productResult.data||[]) as Array<{id:string;sku:string;name_ar:string;name_en:string|null;base_unit:string;is_active:boolean;barcode:string|null}>,productIds=productRows.map((x:{id:string})=>x.id);
   const [variantResult,unitResult]=await Promise.all([
    productIds.length?fetchRowsInChunks<Variant>((chunk)=>(supabase as any).from("product_variants").select("id,product_id,size_code,color_code,barcode").in("product_id",chunk).abortSignal(controller.signal),productIds):{data:[],error:null},
    productIds.length?fetchRowsInChunks<UnitMapping>((chunk)=>(supabase as any).from("product_units").select("id,product_id,unit_code,conversion_to_base,is_purchase_unit,is_sales_unit").in("product_id",chunk).abortSignal(controller.signal),productIds):{data:[],error:null}
   ]);
   if(requestToken!==orderLoadTokenRef.current)return;
   if(variantResult.error)throw variantResult.error;
   if(unitResult.error)throw unitResult.error;
   const variantRows=(variantResult.data||[]) as Variant[];
   const variantMap=new Map<string,Variant[]>();
   for(const variant of variantRows){const list=variantMap.get(variant.product_id)||[];list.push(variant);variantMap.set(variant.product_id,list);}
   const productRowsWithVariants=productRows.map((product:typeof productRows[number])=>({...product,variants:variantMap.get(product.id)||[]})) as Product[];
   setBaseCurrency(orgResult.data.base_currency||"EGP");
   const partyRows=(partyResult.data||[]) as Party[];
    setParties(partyRows);
   setProducts(productRowsWithVariants);
   setProductUnits((unitResult.data||[]) as UnitMapping[]);
   setRows(current=>append?[...current,...docs]:docs);
   setOrderTotalCount(Number(payload.total_count||0));
   setOrderDraftCount(Number(payload.draft_count||0));
   setOrderQuantityTotal(Number(payload.quantity_total||0));
   setOrderAmountTotal(Number(payload.amount_total||0));
   setHasMoreOrders(offset+docs.length<Number(payload.total_count||0));
   setDraftParty(v=>v||(partyRows.find((x:Party)=>isSales?x.party_kind==="customer"||x.party_kind==="both":x.party_kind==="supplier"||x.party_kind==="both")?.id||""));
   setDraftLines(v=>v.length?v.map(line=>{const product=productRowsWithVariants.find(x=>x.id===line.product)||productRowsWithVariants[0];return {...line,product:line.product||(product?.id||""),productSearch:line.productSearch||(product?productSearchLabel(product):""),variant:line.variant||(product?.variants[0]?.id||""),unit:line.unit||product?.base_unit||""};}):[{product:productRowsWithVariants[0]?.id||"",productSearch:productRowsWithVariants[0]?productSearchLabel(productRowsWithVariants[0]):"",variant:productRowsWithVariants[0]?.variants[0]?.id||"",unit:productRowsWithVariants[0]?.base_unit||"",quantity:"1",price:"0",discount:"0"}]);
  }catch(e){if(requestToken===orderLoadTokenRef.current&&!controller.signal.aborted)setError(getDatabaseError(e,language));}
  finally{if(requestToken===orderLoadTokenRef.current){setLoading(false);if(orderAbortRef.current===controller)orderAbortRef.current=null;}}
 }
 // Orders data (parties/products/orders/variants) is only needed by the
  // orders tab. The default view is invoices, whose page loads its own data —
  // loading orders here as well wasted ~6 requests on every entry to
  // sales/purchases and competed with the invoices load for bandwidth.
  const ordersLoadedKeyRef=useRef("");
  useEffect(()=>{
   const view=isSales?salesView:purchaseView;
   if(!isActive||view!=="orders")return;
   const key=`${kind}:${language}:${query.trim()}:${dateRange.from}:${dateRange.to}`;
   const timer=window.setTimeout(()=>{
    if(ordersLoadedKeyRef.current===key)return;
    ordersLoadedKeyRef.current=key;
    void load();
   },query.trim()?250:0);
   return ()=>{window.clearTimeout(timer);orderAbortRef.current?.abort();};
  },[isActive,language,kind,salesView,purchaseView,query,dateRange.from,dateRange.to]);
  useEffect(()=>{
   const apply=()=>{
    const intent=takeDocumentIntent(kind);
    if(!intent)return;
    if(intent.type==="sales_return"||intent.type==="purchase_return"){
     setIntentReturnId(intent.id);
     if(kind==="sales")setSalesView("returns");else setPurchaseView("returns");
    }else{
     setIntentDocumentId(intent.id);
     if(kind==="sales")setSalesView("invoices");else setPurchaseView("invoices");
    }
   };
   apply();
   window.addEventListener("ms-document-intent",apply);
   return ()=>window.removeEventListener("ms-document-intent",apply);
  },[kind]);
 // Dashboard shortcuts: this page is the terminal for the order form, and
 // a router (consume=false) for the invoice/return/receipt shortcuts —
 // those only switch the tab, and the child page mounted in that tab
 // performs the creation action and consumes the intent.
 const retryOrderIntent = useCreateIntent(isSales ? "salesOrder" : "purchaseOrder", () => {
  if (isSales) setSalesView("orders"); else setPurchaseView("orders");
  if (loading || !products.length) return false;
  const firstParty = parties.find(p => isSales ? p.party_kind === "customer" || p.party_kind === "both" : p.party_kind === "supplier" || p.party_kind === "both");
  setDraftParty(firstParty?.id || "");
  setDraftLines([{ product: products[0]?.id || "", productSearch: products[0] ? productSearchLabel(products[0]) : "", variant: products[0]?.variants[0]?.id || "", unit: products[0]?.base_unit || "", quantity: "1", price: "0", discount: "0" }]);
  setError(""); setNotice(""); setShow(true);
 });
 useCreateIntent(isSales ? "newSalesInvoice" : "newPurchaseInvoice", () => { if (isSales) setSalesView("invoices"); else setPurchaseView("invoices"); }, false);
 useCreateIntent(isSales ? "salesReturn" : "purchaseReturn", () => { if (isSales) setSalesView("returns"); else setPurchaseView("returns"); }, false);
 useCreateIntent("goodsReceipt", () => { if (!isSales) setPurchaseView("receipts"); }, false);
 useEffect(() => { if (!loading && products.length) retryOrderIntent(); }, [loading, products.length]);
 useEffect(()=>{if(kind==="sales"&&salesView==="quotations"&&workflowVisibleKeys.includes("hideSalesQuotations"))setSalesView("invoices");},[kind,salesView,workflowVisibleKeys]);
 useErpRealtimeRefresh(()=>{if(kind==="purchases"&&purchaseView!=="invoices"){invalidateQueryCache("erp-reference:");invalidateQueryCache("erp-purchase-operational:");}},["documents","purchase_receipts","purchase_returns","cash_documents","stock_movements","journals","products","product_variants","product_units","parties","warehouses","currencies","units_of_measure"],isActive);
 const availableParties=parties.filter(p=>isSales?p.party_kind==="customer"||p.party_kind==="both":p.party_kind==="supplier"||p.party_kind==="both");
 const total=draftLines.reduce((sum,line)=>{const quantity=Number(line.quantity)||0,price=Number(line.price)||0,discount=Number(line.discount)||0;return sum+Math.max(0,quantity*price-discount);},0);
 function updateDraftLine(index:number,patch:Partial<DraftLine>){setDraftLines(lines=>lines.map((line,i)=>i===index?{...line,...patch}:line));}
  function lineUnitOptions(productId:string){const product=products.find(p=>p.id===productId);return product?[product.base_unit,...productUnits.filter(u=>u.product_id===productId&&(isSales?u.is_sales_unit:u.is_purchase_unit)&&u.unit_code!==product.base_unit).map(u=>u.unit_code)]:[];}
  function lineUnitFactor(productId:string,unit:string){if(!unit)return 1;const product=products.find(p=>p.id===productId);if(product&&unit===product.base_unit)return 1;return productUnits.find(u=>u.product_id===productId&&u.unit_code===unit)?.conversion_to_base||1;}
 function addDraftLine(){const product=products[0];setDraftLines(lines=>[...lines,{product:product?.id||"",productSearch:product?productSearchLabel(product):"",variant:product?.variants[0]?.id||"",unit:product?.base_unit||"",quantity:"1",price:"0",discount:"0"}]);}
 function removeDraftLine(index:number){setDraftLines(lines=>lines.length>1?lines.filter((_,i)=>i!==index):lines);}
 const filtered=rows;
 const visibleOrders=filtered;
 const sum=orderAmountTotal;
 const selectedDocumentDraftTotal=selectedDocument?selectedDocument.lines.reduce((sum,line)=>{const draft=documentLineDraft(line);return sum+Math.max(0,Number(draft.quantity)*Number(draft.price)-Number(draft.discount));},0):0;
 async function approveSalesOrder(id:string){
  if(!supabase||!canApprove)return;setApprovingSalesId(id);setError("");setNotice("");
  try{const {error}=await supabase.rpc("approve_sales_order",{p_document_id:id});if(error)throw error;if(selectedDocument?.id===id)setSelectedDocument(v=>v?{...v,status:"approved"}:v);setNotice(t.salesApproved);await load();}
  catch(e){setError(getDatabaseError(e,language));}finally{setApprovingSalesId("");}
 }
 async function approvePurchaseOrder(id:string){
  if(!supabase||!canApprove)return;setApprovingId(id);setError("");setNotice("");
  try{const {error}=await supabase.rpc("approve_purchase_order",{p_document_id:id});if(error)throw error;if(selectedDocument?.id===id)setSelectedDocument(v=>v?{...v,status:"approved"}:v);setNotice(t.approvedNotice);await load();}
  catch(e){setError(getDatabaseError(e,language));}finally{setApprovingId("");}
 }
 async function submit(e:FormEvent<HTMLFormElement>){
  e.preventDefault();if(!supabase||!canCreate)return;
  if(!draftParty||!draftLines.length||draftLines.some(line=>{const quantity=Number(line.quantity),price=Number(line.price),discount=Number(line.discount);const product=products.find(x=>x.id===line.product);return !line.product||!line.unit||!(lineUnitFactor(line.product,line.unit)>0)||(!!product?.variants.length&&!line.variant)||!Number.isFinite(quantity)||quantity<=0||!Number.isFinite(price)||price<0||!Number.isFinite(discount)||discount<0||discount>quantity*price;})){setError(t.required);return;}
  const orderLines=draftLines.map(line=>{const factor=lineUnitFactor(line.product,line.unit||"");return {product_id:line.product,variant_id:line.variant||null,quantity:Number(line.quantity)*factor,unit_price:Number(line.price)/factor,discount_amount:Number(line.discount)};});
  if(orderLines.some(line=>!products.some(product=>product.id===line.product_id))){setError(t.noOptions);return;}
  setSaving(true);setError("");setNotice("");
  try{
   const scope=await getErpScope();
   const number=await nextDocumentNumber(isSales?"SO":"PO");
   const {error}=await supabase.rpc("create_draft_trade_document",{
    p_organization_id:scope.organizationId,
    p_branch_id:scope.branchId,
    p_document_type:isSales?"sales_order":"purchase_order",
    p_document_number:number,
    p_document_date:localDateString(),
    p_party_id:draftParty,
    p_currency_code:baseCurrency,
    p_exchange_rate:1,
    p_notes:"",
    p_lines:orderLines as Json
   });if(error)throw error;
   setShow(false);setNotice(t.saved);setDraftLines([{product:products[0]?.id||"",productSearch:products[0]?productSearchLabel(products[0]):"",variant:products[0]?.variants[0]?.id||"",unit:products[0]?.base_unit||"",quantity:"1",price:"0",discount:"0"}]);await load();
  }catch(e){setError(getDatabaseError(e,language));}finally{setSaving(false);}
 }
 const subFallback=<div className="page-loading"><span>{ar?"جارٍ تجهيز الصفحة…":"Preparing page…"}</span><span className="page-loading-bar"><i/></span></div>;
 if(kind==="sales"&&salesView!=="orders")return <section><div className="inventory-tabs">{workflowVisibleKeys.includes("salesOrders")&&<button className="" onClick={()=>setSalesView("orders")}>{ar?"أوامر البيع":"Sales Orders"}</button>}{workflowVisibleKeys.includes("salesDeliveries")&&<button className={salesView==="deliveries"?"selected":""} onClick={()=>setSalesView("deliveries")}>{t.deliveriesTab}</button>}{!workflowVisibleKeys.includes("hideSalesQuotations")&&<button className={salesView==="quotations"?"selected":""} onClick={()=>setSalesView("quotations")}>{t.quotationsTab}</button>}<button className={salesView==="invoices"?"selected":""} onClick={()=>setSalesView("invoices")}>{t.invoicesTab}</button>{<button className={salesView==="returns"?"selected":""} onClick={()=>setSalesView("returns")}>{t.returnsTab}</button>}</div>{salesView==="deliveries"?<Suspense fallback={subFallback}><SalesDeliveryPage language={language} canWrite={canWrite} isActive={isActive}/></Suspense>:salesView==="quotations"?<Suspense fallback={subFallback}><QuotationsPage language={language} canWrite={canWrite} isActive={isActive}/></Suspense>:salesView==="invoices"?<Suspense fallback={subFallback}><SalesInvoicePage language={language} canWrite={canWrite} isActive={isActive} initialDocumentId={intentDocumentId} onDocumentOpened={()=>setIntentDocumentId("")}/></Suspense>:<Suspense fallback={subFallback}><ReturnsPage kind="sales" language={language} canWrite={canWrite} canTreasuryView={canTreasuryView} canSettle={canSettle} isActive={isActive} initialReturnId={intentReturnId} onReturnOpened={()=>setIntentReturnId("")}/></Suspense>}</section>;
 if(kind==="purchases"&&purchaseView!=="orders")return <section><div className="inventory-tabs">{workflowVisibleKeys.includes("purchaseOrders")&&<button className="" onClick={()=>setPurchaseView("orders")}>{t.ordersTab}</button>}{workflowVisibleKeys.includes("purchaseReceipts")&&<button className={purchaseView==="receipts"?"selected":""} onClick={()=>setPurchaseView("receipts")}>{t.receiptsTab}</button>}<button className={purchaseView==="invoices"?"selected":""} onClick={()=>setPurchaseView("invoices")}>{t.purchaseInvoicesTab}</button>{<button className={purchaseView==="returns"?"selected":""} onClick={()=>setPurchaseView("returns")}>{t.returnsTab}</button>}</div>{purchaseView==="receipts"?<Suspense fallback={subFallback}><PurchaseReceivingPage language={language} canWrite={canWrite} isActive={isActive}/></Suspense>:purchaseView==="invoices"?<Suspense fallback={subFallback}><PurchaseInvoicePage language={language} canWrite={canWrite} isActive={isActive} initialDocumentId={intentDocumentId} onDocumentOpened={()=>setIntentDocumentId("")}/></Suspense>:<Suspense fallback={subFallback}><ReturnsPage kind="purchases" language={language} canWrite={canWrite} canTreasuryView={canTreasuryView} canSettle={canSettle} isActive={isActive} initialReturnId={intentReturnId} onReturnOpened={()=>setIntentReturnId("")}/></Suspense>}</section>;
 const partyName=(p:Party|null)=>p?(ar?p.name_ar:(p.name_en||p.name_ar)):"—";
 const productName=(p:Product|null)=>p?(ar?p.name_ar:(p.name_en||p.name_ar)):"—";
 const variantName=(line:Line&{product:Product|null})=>{const v=line.product?.variants.find(x=>x.id===line.variant_id);return v?[v.size_code,v.color_code].filter(Boolean).join(" / "):"";};
 return <section>
  <div className="module-toolbar"><div><h2>{t.title}</h2><p>{t.subtitle}</p></div><div className="catalog-actions">{kind==="sales"&&<>{workflowVisibleKeys.includes("salesOrders")&&<button className={"catalog-button "+(salesView==="orders"?"primary":"")} onClick={()=>setSalesView("orders")}>{ar?"أوامر البيع":"Sales Orders"}</button>}{workflowVisibleKeys.includes("salesDeliveries")&&<button className={"catalog-button "+(salesView==="deliveries"?"primary":"")} onClick={()=>setSalesView("deliveries")}>{t.deliveriesTab}</button>}{!workflowVisibleKeys.includes("hideSalesQuotations")&&<button className={"catalog-button "+(salesView==="quotations"?"primary":"")} onClick={()=>setSalesView("quotations")}>{t.quotationsTab}</button>}<button className={"catalog-button "+(salesView==="invoices"?"primary":"")} onClick={()=>setSalesView("invoices")}>{t.invoicesTab}</button>{<button className={"catalog-button "+(salesView==="returns"?"primary":"")} onClick={()=>setSalesView("returns")}>{t.returnsTab}</button>}</>}{kind==="purchases"&&<>{workflowVisibleKeys.includes("purchaseOrders")&&<button className={"catalog-button "+(purchaseView==="orders"?"primary":"")} onClick={()=>setPurchaseView("orders")}>{t.ordersTab}</button>}{workflowVisibleKeys.includes("purchaseReceipts")&&<button className={"catalog-button "+(purchaseView==="receipts"?"primary":"")} onClick={()=>setPurchaseView("receipts")}>{t.receiptsTab}</button>}<button className={"catalog-button "+(purchaseView==="invoices"?"primary":"")} onClick={()=>setPurchaseView("invoices")}>{t.purchaseInvoicesTab}</button>{<button className={"catalog-button "+(purchaseView==="returns"?"primary":"")} onClick={()=>setPurchaseView("returns")}>{t.returnsTab}</button>}</>}<div className="user-search"><Search size={16}/><input type="search" className="catalog-search" value={query} onChange={e=>setQuery(e.target.value)} placeholder={t.search}/><button type="button" className="catalog-button icon-only-action" style={{marginInlineStart:6}} onClick={()=>setSearchCameraOpen(true)} title={ar?"مسح باركود بكاميرا الموبايل للبحث":"Scan barcode with phone camera to search"} aria-label={ar?"مسح باركود بكاميرا الموبايل للبحث":"Scan barcode with phone camera to search"}><Camera size={16}/></button></div>{<button className="catalog-button primary" disabled={!canCreate} title={canCreate?t.add:lockedCreate} onClick={()=>{setDraftParty(availableParties[0]?.id||"");setDraftLines([{product:products[0]?.id||"",productSearch:products[0]?productSearchLabel(products[0]):"",variant:products[0]?.variants[0]?.id||"",unit:products[0]?.base_unit||"",quantity:"1",price:"0",discount:"0"}]);setShow(true);setError("");setNotice("");}}><Plus size={16}/>{t.add}</button>}</div></div>
  <DateRangeFilter language={language} onChange={(from,to)=>setDateRange({from,to})}/><div className="catalog-summary"><article><span>{t.count}</span><strong>{orderTotalCount}</strong></article><article><span>{t.sum}</span><strong className={((sum)<0?"negative-value":"")}>{sum.toLocaleString("en-US")}{"\u00A0"}{currencyLabel(baseCurrency,ar)}</strong></article><article><span>{t.status}</span><strong>{orderDraftCount} {t.draft}</strong></article></div>
  {notice&&<div className="auth-message success">{notice}</div>}{error&&<div className="auth-message error" role="alert">{error}</div>}
  <div className="panel catalog-table-panel"><div className="panel-heading-row panel-subheading"><FileText size={18}/><strong>{t.all}</strong></div><div className="table-wrap"><table><thead><tr><th>{t.number}</th><th>{t.date}</th><th>{t.party}</th><th>{t.item}</th><th>{t.qty}</th><th>{t.total}</th><th>{t.status}</th>{<th>{t.actions}</th>}</tr></thead><tbody>{visibleOrders.map(r=><tr key={r.id} className="clickable-document-row" onClick={()=>openDocumentDetails(r)} tabIndex={0} onKeyDown={e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();openDocumentDetails(r);}}}><td className="document-number">{shortDocumentNumber(r.document_number)}</td><td>{formatDate(r.document_date)}</td><td>{partyName(r.party)}<small style={{display:"block",color:"var(--erp-muted)"}}>{r.party?shortDocumentNumber(r.party.party_code):"—"}</small></td><td>{r.lines.map((item,index)=><div key={index}>{productName(item.product)}{variantName(item)&&<small style={{display:"block",color:"var(--erp-muted)"}}>{variantName(item)}</small>}</div>)}</td><td className={((r.lines.reduce((n,item)=>n+Number(item.quantity),0))<0?"negative-value":"")}>{r.lines.reduce((n,item)=>n+Number(item.quantity),0).toLocaleString("en-US")}</td><td className={((Number(r.lines.reduce((n,l)=>n+Number(l.line_total),0)))<0?"negative-value":"")}>{Number(r.lines.reduce((n,l)=>n+Number(l.line_total),0)).toLocaleString("en-US")}{"\u00A0"}{currencyLabel(baseCurrency,ar)}</td><td><span className="status status-open">{r.status==="approved"?t.approved:r.status==="partially_received"?t.partiallyReceived:r.status==="received"?t.received:r.status==="partially_delivered"?(ar?"تم التسليم جزئياً":"Partially Delivered"):r.status==="delivered"?(ar?"تم التسليم":"Delivered"):t.draft}</span></td><td><div className="catalog-actions">{isSales?(r.status==="draft"?<button className="catalog-button primary" disabled={!canWrite||approvingSalesId===r.id} onClick={e=>{e.stopPropagation();void approveSalesOrder(r.id);}} title={approvingSalesId===r.id?(ar?"جارٍ الاعتماد…":"Approving…"):t.approveSales} aria-label={approvingSalesId===r.id?(ar?"جارٍ الاعتماد…":"Approving…"):t.approveSales}><CheckCircle2 size={15}/>{approvingSalesId===r.id?(ar?"جارٍ الاعتماد…":"Approving…"):t.approveSales}</button>:null):(r.status==="draft"?<button className="catalog-button primary" disabled={!canWrite||approvingId===r.id} onClick={e=>{e.stopPropagation();void approvePurchaseOrder(r.id);}} title={approvingId===r.id?t.approving:t.approve} aria-label={approvingId===r.id?t.approving:t.approve}><CheckCircle2 size={15}/>{approvingId===r.id?t.approving:t.approve}</button>:null)}<button type="button" className="catalog-button" onClick={e=>{e.stopPropagation();openDocumentDetails(r);}} title={ar?"فتح التفاصيل":"Open details"} aria-label={ar?"فتح التفاصيل":"Open details"}><Eye size={15}/>{ar?"فتح":"Open"}</button></div></td></tr>)}</tbody><tfoot><tr><th>{ar?"الإجمالي":"Total"}: {orderTotalCount}</th><th/><th/><th/><th className={orderQuantityTotal<0?"negative-value":""}>{orderQuantityTotal.toLocaleString("en-US")}</th><th className={sum<0?"negative-value":""}>{sum.toLocaleString("en-US")}{"\u00A0"}{currencyLabel(baseCurrency,ar)}</th><th/><th/></tr></tfoot></table>{hasMoreOrders&&<div className="load-more"><button type="button" className="catalog-button" disabled={loading} onClick={()=>void load(true)}>{loading?(ar?"جارٍ التحميل…":"Loading…"):(ar?"تحميل المزيد":"Load more")} ({rows.length} / {orderTotalCount})</button></div>}{loading&&<div className="empty-state">{t.loading}</div>}{!loading&&filtered.length===0&&<div className="empty-state">{t.empty}</div>}</div></div>
  <div className="notice"><span className="notice-dot"/>{t.draftOnly}</div>
  {selectedDocument&&<div className="modal-backdrop document-detail-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget)setSelectedDocument(null);}}><div className="catalog-modal wide document-detail-modal" role="dialog" aria-modal="true" aria-labelledby="document-detail-title"><div className="document-detail-heading"><div><span className="eyebrow">{ar?"تفاصيل المستند":"Document details"}</span><h2 id="document-detail-title">{shortDocumentNumber(selectedDocument.document_number)}</h2><p>{partyName(selectedDocument.party)} · {formatDate(selectedDocument.document_date)}</p></div><div className="catalog-actions">{selectedDocument.status==="draft"&&!documentDetailEditing&&<button type="button" className="catalog-button" disabled={!canEdit} title={canEdit?(ar?"تعديل":"Edit"):lockedEdit} onClick={()=>{setDocumentLineEdits(Object.fromEntries(selectedDocument.lines.map(line=>[line.id,{product:line.product_id,productSearch:line.product?productSearchLabel(line.product):"",variant:line.variant_id||"",unit:line.product?.base_unit||"",quantity:String(line.quantity),price:String(line.unit_price),discount:String(line.discount_amount)}])));setDocumentDirtyLineIds([]);setDocumentLineErrors({});setError("");setNotice("");setDocumentReason("");setDocumentDetailEditing(true);}}><Pencil size={15}/>{ar?"تعديل":"Edit"}</button>}<button className="catalog-button icon-only-action" onClick={()=>setSelectedDocument(null)} aria-label={ar?"إغلاق":"Close"}><X size={17}/></button></div></div><div className="document-detail-meta"><div><small>{t.date}</small><strong>{formatDate(selectedDocument.document_date)}</strong></div><div><small>{t.party}</small><strong>{partyName(selectedDocument.party)}</strong></div><div><small>{t.status}</small><strong>{selectedDocument.status==="approved"?t.approved:selectedDocument.status==="partially_received"?t.partiallyReceived:selectedDocument.status==="received"?t.received:selectedDocument.status==="partially_delivered"?(ar?"تم التسليم جزئياً":"Partially Delivered"):selectedDocument.status==="delivered"?(ar?"تم التسليم":"Delivered"):selectedDocument.status==="draft"?t.draft:docStatusLabel(selectedDocument.status,ar)}</strong></div><div><small>{t.count}</small><strong>{selectedDocument.lines.length}</strong></div></div><div className="table-wrap document-detail-lines"><table><thead><tr><th>{t.item}</th><th>{t.variant}</th><th>{ar?"الوحدة":"Unit"}</th><th>{t.qty}</th><th>{t.price}</th><th>{t.discount}</th><th>{t.total}</th></tr></thead><tbody>{selectedDocument.lines.map(line=>{const draft=documentLineDraft(line),product=products.find(p=>p.id===draft.product);return <tr key={line.id}><td data-label={t.item}>{selectedDocument.status==="draft"&&canWrite&&documentDetailEditing?<><ProductPicker products={products.map(p=>({id:p.id,name:productSearchLabel(p),searchText:`${p.sku||""} ${shortDocumentNumber(p.sku||"")} ${p.barcode||""} ${p.name_ar||""} ${p.name_en||""}`}))} value={draft.productSearch} placeholder={ar?"ابحث بكود أو اسم الصنف":"Search item code or name"} emptyText={ar?"لا توجد أصناف مطابقة":"No matching items"} onChange={v=>updateDocumentProductSearch(line.id,v)} onPick={id=>{const p=products.find(x=>x.id===id);if(p)updateDocumentLine(line.id,{productSearch:productSearchLabel(p),product:p.id,variant:p.variants[0]?.id||"",unit:p.base_unit});}}/>{documentLineErrors[line.id]&&<small className="invoice-line-error" role="alert">{documentLineErrors[line.id]}</small>}</>:<><strong>{productName(line.product)}</strong></>}</td><td data-label={t.variant}>{selectedDocument.status==="draft"&&canWrite&&documentDetailEditing&&product?.variants.length?<PlaceholderSelect value={draft.variant} hint={ar?"اختر المقاس / اللون":"Select variant"} label={t.variant} onChange={e=>updateDocumentLine(line.id,{variant:e.target.value})}>{product.variants.map(v=><option key={v.id} value={v.id}>{v.size_code||"—"} · {v.color_code||"—"}</option>)}</PlaceholderSelect>:variantName(line)||"—"}</td><td data-label={ar?"الوحدة":"Unit"}>{selectedDocument.status==="draft"&&canWrite&&documentDetailEditing?<PlaceholderSelect value={draft.unit||product?.base_unit||""} required hint={ar?"اختر الوحدة":"Select unit"} label={ar?"الوحدة":"Unit"} onChange={e=>updateDocumentLine(line.id,{unit:e.target.value})}>{lineUnitOptions(draft.product).map(u=><option key={u} value={u}>{u}</option>)}</PlaceholderSelect>:product?.base_unit||"—"}</td><td data-label={t.qty}>{selectedDocument.status==="draft"&&canWrite&&documentDetailEditing?<input type="number" min="0.0001" step="0.0001" value={draft.quantity} onChange={e=>updateDocumentLine(line.id,{quantity:e.target.value})}/>:Number(line.quantity).toLocaleString("en-US")}</td><td data-label={t.price}>{selectedDocument.status==="draft"&&canWrite&&documentDetailEditing?<input type="number" min="0" step="0.01" value={draft.price} onChange={e=>updateDocumentLine(line.id,{price:e.target.value})}/>:Number(line.unit_price).toLocaleString("en-US")}</td><td data-label={t.discount}>{selectedDocument.status==="draft"&&canWrite&&documentDetailEditing?<input type="number" min="0" step="0.01" value={draft.discount} onChange={e=>updateDocumentLine(line.id,{discount:e.target.value})}/>:Number(line.discount_amount).toLocaleString("en-US")}</td><td data-label={t.total}>{Math.max(0,Number(draft.quantity)*Number(draft.price)-Number(draft.discount)).toLocaleString("en-US")}</td></tr>;})}</tbody><tfoot><tr><th>{ar?"الإجمالي":"Total"}: {selectedDocument.lines.length}</th><th/><th/><th className={selectedDocument.lines.reduce((s,line)=>s+Number(line.quantity||0),0)<0?"negative-value":""}>{selectedDocument.lines.reduce((s,line)=>s+Number(line.quantity||0),0).toLocaleString("en-US")}</th><th/><th className={selectedDocument.lines.reduce((s,line)=>s+Number(line.discount_amount||0),0)<0?"negative-value":""}>{selectedDocument.lines.reduce((s,line)=>s+Number(line.discount_amount||0),0).toLocaleString("en-US")}</th><th className={selectedDocument.lines.reduce((s,line)=>{const d=documentLineDraft(line);return s+Math.max(0,Number(d.quantity)*Number(d.price)-Number(d.discount));},0)<0?"negative-value":""}>{selectedDocument.lines.reduce((s,line)=>{const d=documentLineDraft(line);return s+Math.max(0,Number(d.quantity)*Number(d.price)-Number(d.discount));},0).toLocaleString("en-US")}</th></tr></tfoot></table></div>{error&&<div className="auth-message error" role="alert">{error}</div>}{notice&&<div className="auth-message success" role="status">{notice}</div>}{documentDirtyLineIds.length>0&&<div className="notice">{ar?"هناك بنود معدّلة لم تحفظ بعد. احفظها قبل اعتماد الأمر.":"You have unsaved line changes. Save them before approving the order."}</div>}{selectedDocument.status==="draft"&&canWrite&&documentDetailEditing&&<div className="voucher-match-panel"><p className="caption">{ar?"عدّل البنود ثم اضغط حفظ التعديلات لتسجيل كل التغييرات مع سبب واحد.":"Edit the lines, then press Save changes to record all edits with one reason."}</p><div className="catalog-form"><label className="full">{ar?"سبب التعديل":"Reason for edit"}<textarea rows={2} maxLength={500} value={documentReason} onChange={e=>setDocumentReason(e.target.value)} placeholder={ar?"اكتب سبب التعديل (مطلوب عند الحفظ)":"Enter the reason for the edit (required to save)"}/></label></div></div>}{selectedDocument.status==="draft"&&canWrite&&documentDetailEditing&&<div className="catalog-form-actions"><button type="button" className="catalog-button" onClick={()=>{setDocumentLineEdits(Object.fromEntries(selectedDocument.lines.map(line=>[line.id,{product:line.product_id,productSearch:line.product?productSearchLabel(line.product):"",variant:line.variant_id||"",unit:line.product?.base_unit||"",quantity:String(line.quantity),price:String(line.unit_price),discount:String(line.discount_amount)}])));setDocumentDirtyLineIds([]);setDocumentLineErrors({});setError("");setDocumentReason("");setDocumentDetailEditing(false);}}>{ar?"إلغاء":"Cancel"}</button><button type="button" className="catalog-button primary" disabled={documentLineSaving!==""||documentDirtyLineIds.length===0} onClick={()=>void saveAllDocumentLines()}><Save size={15}/>{documentLineSaving!==""?"…":(ar?"حفظ التعديلات":"Save changes")}</button></div>}<div className="document-detail-total"><span>{t.sum}</span><strong className={((selectedDocumentDraftTotal)<0?"negative-value":"")}>{selectedDocumentDraftTotal.toLocaleString("en-US")}{"\u00A0"}{currencyLabel(baseCurrency,ar)}</strong></div><div className="catalog-form-actions">{selectedDocument.status==="draft"&&<button className="catalog-button primary" disabled={!canApprove||documentDirtyLineIds.length>0||documentLineSaving!==""||Object.keys(documentLineErrors).length>0} onClick={()=>void (isSales?approveSalesOrder(selectedDocument.id):approvePurchaseOrder(selectedDocument.id))} title={canApprove?(isSales?t.approveSales:t.approve):lockedApprove} aria-label={isSales?t.approveSales:t.approve}><CheckCircle2 size={15}/>{isSales?t.approveSales:t.approve}</button>}<button className="catalog-button icon-only-action" onClick={()=>setSelectedDocument(null)} title={ar?"إغلاق":"Close"} aria-label={ar?"إغلاق":"Close"}><X size={17}/></button></div></div></div>}
  {show&&<div className="modal-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget)closeOrderForm();}}><div className="catalog-modal invoice-entry-modal trade-order-modal" role="dialog" aria-modal="true"><div style={{display:"flex",justifyContent:"space-between",alignItems:"center"}}><h2>{t.add}</h2><button type="button" className="catalog-button icon-only-action" onClick={closeOrderForm} title={ar?"إغلاق":"Close"} aria-label={ar?"إغلاق":"Close"}><X size={17}/></button></div><form onSubmit={submit}><div className="catalog-form">
   <label>{t.party}<SearchSelect value={draftParty} required placeholder={t.chooseParty} onChange={setDraftParty} options={availableParties.map(p=>({id:p.id,name:partyName(p),searchText:`${shortDocumentNumber(p.party_code)} ${p.name_ar||""} ${p.name_en||""}`,meta:partyBalanceLabel(partyBalances.get(p.id),baseCurrency,ar,p.party_kind)}))}/></label>
   {draftLines.map((line,index)=><div className="full one-step-line" key={index}><label className="full">{t.item}<><ProductPicker products={products.map(p=>({id:p.id,name:productSearchLabel(p),searchText:`${p.sku||""} ${shortDocumentNumber(p.sku||"")} ${p.barcode||""} ${p.name_ar||""} ${p.name_en||""}`}))} value={line.productSearch} placeholder={ar?"ابحث بكود أو اسم الصنف":"Search item code or name"} emptyText={ar?"لا توجد أصناف مطابقة":"No matching items"} required onChange={v=>updateDraftProductSearch(index,v)} onPick={id=>{const p=products.find(x=>x.id===id);if(p)updateDraftLine(index,{productSearch:productSearchLabel(p),product:p.id,variant:p.variants[0]?.id||"",unit:p.base_unit});}}/></></label>{!!products.find(p=>p.id===line.product)?.variants.length&&<label>{t.variant}<PlaceholderSelect value={line.variant} required hint={ar?"اختر المقاس / اللون":"Select variant"} label={t.variant} onChange={e=>updateDraftLine(index,{variant:e.target.value})}>{products.find(p=>p.id===line.product)?.variants.map(v=><option key={v.id} value={v.id}>{v.size_code} · {v.color_code}</option>)}</PlaceholderSelect></label>}<label>{ar?"الوحدة":"Unit"}<PlaceholderSelect value={line.unit||products.find(p=>p.id===line.product)?.base_unit||""} required hint={ar?"اختر الوحدة":"Select unit"} label={ar?"الوحدة":"Unit"} onChange={e=>updateDraftLine(index,{unit:e.target.value})}>{lineUnitOptions(line.product).map(u=><option key={u} value={u}>{u}</option>)}</PlaceholderSelect></label><label>{t.qty}<input type="number" min="0.0001" step="0.0001" value={line.quantity} onChange={e=>updateDraftLine(index,{quantity:e.target.value})} required/></label><label>{t.price}<input type="number" min="0" step="0.01" value={line.price} onChange={e=>updateDraftLine(index,{price:e.target.value})} required/></label><label>{t.discount}<input type="number" min="0" step="0.01" value={line.discount} onChange={e=>updateDraftLine(index,{discount:e.target.value})}/></label><button type="button" className="catalog-button" onClick={()=>removeDraftLine(index)} disabled={draftLines.length===1}>{t.removeLine}</button></div>)}<div className="full"><button type="button" className="catalog-button" onClick={addDraftLine}><Plus size={14}/>{t.addLine}</button></div><label className="full">{t.total}<input value={total.toLocaleString("en-US")+" "+baseCurrency} readOnly/></label>
  </div>{error&&<div className="auth-message error">{error}</div>}{(!availableParties.length||!products.length)&&<div className="auth-message error">{t.noOptions}</div>}<div className="catalog-form-actions"><button type="button" className="catalog-button" onClick={closeOrderForm}>{t.closeWithoutSaving}</button><button type="submit" className="catalog-button primary" disabled={saving||!availableParties.length||!products.length||!canWrite}><Plus size={15}/>{saving?"…":t.create}</button></div></form></div></div>}{searchCameraOpen&&<BarcodeCameraScanner language={language} onDetected={code=>{setSearchCameraOpen(false);setQuery(code);}} onClose={()=>setSearchCameraOpen(false)}/>}
 </section>;
}
