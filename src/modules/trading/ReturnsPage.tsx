import { shortDocumentNumber, formatDate, currencyLabel, shortJournalNumber, originalNote } from "../../lib/format";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { CheckCircle2, Plus, X, XCircle, HandCoins, Printer, Camera, Pencil, Save } from "lucide-react";
import BarcodeCameraScanner from "../../components/BarcodeCameraScanner";
import { docStatusLabel, paymentMethodLabel } from "../../lib/labels";
import type { Language } from "../../i18n";
import DateRangeFilter from "../../components/DateRangeFilter";
import SearchSelect from "../../components/SearchSelect";
import PlaceholderSelect from "../../components/PlaceholderSelect";
import MoneyInput from "../../components/MoneyInput";
import { getDatabaseError, getErpScope, localDateString, fetchAllRows, fetchRowsInChunks } from "../../lib/erp";
import { nextDocumentNumber } from "../../lib/documentNumber";
import { useErpRealtimeRefresh } from "../../lib/realtime";
import { supabase } from "../../lib/supabase";
import { downloadExcelFile } from "../../lib/export";
import { printElementAsA4, shareDocumentFile, type ShareDocumentFormat } from "../../lib/pdf";
import { shareInvoiceDocument, type InvoiceDocumentData } from "../../lib/invoiceDocument";
import { companyDisplayName, getCachedBranding } from "../../lib/branding";
import ShareDocumentMenu from "../../components/ShareDocumentMenu";
import DateInput from "../../components/DateInput";
import { useCreateIntent } from "../../lib/createIntent";
import { confirmDiscard } from "../../lib/discardGuard";

type Kind = "sales" | "purchases";
type Document = { id:string; document_number:string; document_date:string; party_id:string|null; status:string; notes?:string|null };
type Party = { id:string; party_code:string; name_ar:string; name_en:string|null; phone:string|null };
type Warehouse = { id:string; code:string; name_ar:string; name_en:string|null };
type ReturnableLine = {
 allocation_id:string; invoice_document_id:string; invoice_number:string; invoice_date:string;
 party_id:string|null; party_code:string|null; party_name_ar:string|null; party_name_en:string|null;
 product_id:string; variant_id:string|null; sku:string; product_name_ar:string; product_name_en:string|null;
 size_code:string|null; color_code:string|null; delivery_line_id?:string; original_warehouse_id?:string;
 receipt_line_id?:string; warehouse_id?:string; unit_code?:string|null; conversion_to_base?:number|null;
 allocated_quantity:number; returned_quantity:number; available_quantity:number; unit_price:number; unit_cost:number|null;
};
type ReturnHeader = {
 id:string; return_number:string; sales_invoice_document_id?:string; purchase_invoice_document_id?:string;
 party_id:string; warehouse_id:string; return_date:string; currency_code:string; exchange_rate:number; total_amount:number;
 status:"draft"|"posted"|"cancelled"; journal_id:string|null; reason:string|null; notes:string|null; imported?:boolean|null;
 invoice_number?:string|null; invoice_refund_settled_total?:number;
};
type DraftLine = { quantity:string; accepted:string };
type CashBox = {id:string;account_code:string;name_ar:string;name_en:string;currency_code:string;gl_account_id:string;is_active:boolean};
type BankAccount = {id:string;bank_code:string;bank_name_ar:string;bank_name_en:string;account_name:string;currency_code:string;gl_account_id:string;is_active:boolean};
type Settlement = {id:string;cash_document_id:string;return_id:string;document_number:string;document_date:string;document_type:"customer_refund"|"supplier_refund";payment_method:string;cash_box_id:string|null;bank_account_id:string|null;currency_code:string;amount:number;status:string;journal_id:string|null};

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
  total:"الإجمالي",count:"عدد المردودات",searchReturns:"ابحث برقم المردود أو الفاتورة أو العميل / المورد",allStatuses:"كل الحالات",empty:"لا توجد مردودات مسجلة.",loading:"جارٍ تحميل المردودات...",
  noInvoices:"لا توجد فواتير مرحّلة بها كميات متاحة للرد.",noLines:"لا توجد كميات متاحة في هذا المخزن.",
  required:"اختر الفاتورة والمخزن وأدخل كمية صحيحة لا تتجاوز المتاح. في مردود المبيعات يجب ألا تتجاوز الكمية الصالحة إجمالي المرتجع.",
  saved:"تم حفظ مسودة المردود. لم يتم ترحيل المخزون أو الحسابات بعد.",
  postedNotice:"تم ترحيل المردود وحركات المخزون والقيد المحاسبي بنجاح.",
  cancelledNotice:"تم إلغاء المسودة وإتاحة الكمية للرد مرة أخرى.",
  selectInvoice:"اختر الفاتورة",selectWarehouse:"اختر المخزن",actions:"الإجراءات",
  salesCredit:"إشعار دائن للعميل",purchaseCredit:"إشعار دائن من المورد",
  noteSales:"الكمية الصالحة فقط تعود للمخزون؛ الكمية المرفوضة لا تُضاف للمخزون ولا يُعكس تكلفتها من تكلفة المبيعات.",
  notePurchase:"لا يمكن رد كمية للمورد تتجاوز الرصيد المتاح فعلياً في المخزن. المردود ينشئ إشعاراً دائناً للمورد ولا ينفذ رد نقدي.",
  config:"اتصال قاعدة البيانات غير مهيأ. تحقق من إعدادات الاتصال ثم حاول مرة أخرى.",closeWithoutSaving:"إغلاق دون حفظ",noWarehouse:"لا يوجد مخزن نشط في الفرع.",
settlement:"تسويات الإشعارات الدائنة",settle:"تسوية / رد نقدي",settled:"المُسوّى",remaining:"المتبقي",settlementNo:"رقم السند",settlementDate:"تاريخ السند",settlementType:"نوع التسوية",settlementMethod:"طريقة التسوية",settlementAccount:"الخزينة / البنك",cashMethod:"نقدي",bankMethod:"تحويل بنكي",checkMethod:"شيك",walletMethod:"محفظة إلكترونية",customerRefund:"رد نقدي للعميل",supplierCollection:"تحصيل رد المورد",settlementSaved:"تم إنشاء سند التسوية كمسودة في الخزينة.",settlementApproved:"تم اعتماد سند التسوية.",settlementPosted:"تم ترحيل سند التسوية والقيد المحاسبي.",settlementCancelled:"تم إلغاء سند التسوية.",noTreasuryAccounts:"لا توجد خزينة أو حساب بنكي نشط بنفس عملة المردود.",treasuryPermission:"تحتاج التسوية إلى صلاحية إدارة الخزينة.",
approve:"اعتماد",approved:"معتمد",reference:"المرجع",postSettlement:"ترحيل السند",cancelSettlement:"إلغاء السند",journal:"القيد",method:"الطريقة",amount:"المبلغ",noSettlements:"لا توجد تسويات مرتبطة بالمردود."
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
  total:"Total",count:"Returns",searchReturns:"Search return, invoice or customer / supplier",allStatuses:"All statuses",empty:"No returns recorded.",loading:"Loading returns...",
  noInvoices:"No posted invoices have quantities available to return.",noLines:"No quantities available in this warehouse.",
  required:"Select an invoice and warehouse and enter valid quantities within the available amount. For sales returns, restockable quantity cannot exceed returned quantity.",
  saved:"Return draft saved. Inventory and accounting have not been posted yet.",
  postedNotice:"Return, inventory movements and journal were posted successfully.",
  cancelledNotice:"Draft cancelled and its reserved return quantity released.",
  selectInvoice:"Select invoice",selectWarehouse:"Select warehouse",actions:"Actions",
  salesCredit:"Customer Credit Note",purchaseCredit:"Supplier Credit Note",
  noteSales:"Only accepted goods return to inventory. Rejected goods are not restocked and their original cost is not reversed.",
  notePurchase:"Supplier returns cannot exceed actual on-hand stock. Posting creates a supplier credit note; it does not issue a cash refund.",
  config:"Database connection is not configured. Check the connection settings and try again.",closeWithoutSaving:"Close without saving",noWarehouse:"No active warehouse in this branch.",
settlement:"Credit Note Settlements",settle:"Settle / Refund",settled:"Settled",remaining:"Remaining",settlementNo:"Voucher No.",settlementDate:"Voucher Date",settlementType:"Settlement Type",settlementMethod:"Method",settlementAccount:"Cash Box / Bank",cashMethod:"Cash",bankMethod:"Bank Transfer",checkMethod:"Cheque",walletMethod:"E-wallet",customerRefund:"Customer Cash Refund",supplierCollection:"Supplier Refund Collection",settlementSaved:"Settlement voucher saved as a treasury draft.",settlementApproved:"Settlement voucher approved.",settlementPosted:"Settlement voucher and accounting journal posted.",settlementCancelled:"Settlement voucher cancelled.",noTreasuryAccounts:"No active cash box or bank account with the return currency.",treasuryPermission:"Treasury management permission is required to settle return credits.",
approve:"Approve",approved:"Approved",reference:"Reference",postSettlement:"Post Voucher",cancelSettlement:"Cancel Voucher",journal:"Journal",method:"Method",amount:"Amount",noSettlements:"No settlements linked to this return."
 }
};

export default function ReturnsPage({language,kind,canWrite=false,canTreasuryView=false,canSettle=false,isActive=true,initialReturnId="",onReturnOpened}:{language:Language;kind:Kind;canWrite?:boolean;canTreasuryView?:boolean;canSettle?:boolean;isActive?:boolean;initialReturnId?:string;onReturnOpened?:()=>void}){
 const ar=language==="ar",isSales=kind==="sales",t=copy[language];
 const [headers,setHeaders]=useState<ReturnHeader[]>([]),[invoices,setInvoices]=useState<Document[]>([]);
 const [registerSummary,setRegisterSummary]=useState({totalCount:0,draftCount:0,totalBase:0,currencyTotals:{} as Record<string,number>});
 const [allocations,setAllocations]=useState<ReturnableLine[]>([]),[invoiceOptions,setInvoiceOptions]=useState<Document[]>([]),[parties,setParties]=useState<Party[]>([]),[warehouses,setWarehouses]=useState<Warehouse[]>([]),[cashBoxes,setCashBoxes]=useState<CashBox[]>([]),[banks,setBanks]=useState<BankAccount[]>([]),[settlements,setSettlements]=useState<Settlement[]>([]),[journalNumbers,setJournalNumbers]=useState<Map<string,string>>(new Map());
 const [baseCurrency,setBaseCurrency]=useState("EGP"),[loading,setLoading]=useState(true),[saving,setSaving]=useState(false);
 const [error,setError]=useState(""),[notice,setNotice]=useState(""),[show,setShow]=useState(false);
 const [dateRange,setDateRange]=useState({from:"",to:""});
 const [dateFilterResetKey,setDateFilterResetKey]=useState(0);
 const returnPdfRef=useRef<HTMLDivElement>(null);
 const [pdfBusy,setPdfBusy]=useState(false);
 const [returnSearch,setReturnSearch]=useState(""),[searchCameraOpen,setSearchCameraOpen]=useState(false),[returnStatus,setReturnStatus]=useState<"all"|"draft"|"posted"|"cancelled">("all"),[returnParty,setReturnParty]=useState(""),[returnCurrency,setReturnCurrency]=useState(""),[returnWarehouse,setReturnWarehouse]=useState(""),[returnMin,setReturnMin]=useState(""),[returnMax,setReturnMax]=useState("");
 const [invoiceId,setInvoiceId]=useState(""),[warehouseId,setWarehouseId]=useState(""),[returnDate,setReturnDate]=useState(localDateString());
 const [reason,setReason]=useState(""),[notes,setNotes]=useState(""),[lineDrafts,setLineDrafts]=useState<Record<string,DraftLine>>({});
 const [invoicePaidTotals,setInvoicePaidTotals]=useState<Map<string,{paid:number;total:number;returned:number}>>(new Map());
 const [settlementReturn,setSettlementReturn]=useState<ReturnHeader|null>(null),[settlementDraft,setSettlementDraft]=useState({payment_method:"cash",account_id:"",amount:"",date:localDateString(),reference:"",notes:""}),[settlementModal,setSettlementModal]=useState(false);
 const [selectedReturn,setSelectedReturn]=useState<ReturnHeader|null>(null),[returnDetailLines,setReturnDetailLines]=useState<any[]>([]),[returnDetailLoading,setReturnDetailLoading]=useState(false),[companyLogoUrl,setCompanyLogoUrl]=useState("");
 const [returnEditing,setReturnEditing]=useState(false),[returnEditReason,setReturnEditReason]=useState(""),[returnEditDate,setReturnEditDate]=useState(""),[returnEditNotes,setReturnEditNotes]=useState(""),[returnEditSaving,setReturnEditSaving]=useState(false);
 const [returnEditLines,setReturnEditLines]=useState<Record<string,{returned_quantity:string;accepted_quantity:string}>>({});
 const db=supabase as any;
 const registerLoadTokenRef=useRef(0);

 async function load(){
  const requestToken=++registerLoadTokenRef.current;
  if(!supabase){setError(t.config);setLoading(false);return;}
  setLoading(true);setError("");
  try{
   const scope=await getErpScope();
   const [headerResult,partyResult,warehouseResult,orgResult,cashResult,bankResult,optionsResult]=await Promise.all([
    db.rpc("return_register_page",{
      p_branch_id:scope.branchId,p_kind:isSales?"sales":"purchase",p_limit:100,p_offset:0,
      p_search:returnSearch.trim()||null,p_from_date:dateRange.from||null,p_to_date:dateRange.to||null,
      p_status:returnStatus==="all"?null:returnStatus,p_party_id:returnParty||null,
      p_currency_code:returnCurrency||null,p_warehouse_id:returnWarehouse||null,
      p_min_amount:returnMin===""?null:Number(returnMin),p_max_amount:returnMax===""?null:Number(returnMax)
    }),
    fetchAllRows(db.from("parties").select("id,party_code,name_ar,name_en,phone").eq("is_active",true).order("party_code")),
    fetchAllRows(db.from("warehouses").select("id,code,name_ar,name_en").eq("branch_id",scope.branchId).eq("is_active",true).order("code")),
    db.from("organizations").select("base_currency,logo_path").eq("id",scope.organizationId).single(),
    canTreasuryView?fetchAllRows(db.from("cash_boxes").select("id,account_code,name_ar,name_en,currency_code,gl_account_id,is_active").eq("branch_id",scope.branchId).eq("is_active",true).order("account_code")):{data:[],error:null},
    canTreasuryView?fetchAllRows(db.from("bank_accounts").select("id,bank_code,bank_name_ar,bank_name_en,account_name,currency_code,gl_account_id,is_active").eq("branch_id",scope.branchId).eq("is_active",true).order("bank_code")):{data:[],error:null},
    db.rpc("report_returnable_invoices",{p_branch_id:scope.branchId,p_kind:isSales?"sales":"purchase"})
   ]);
   if(headerResult.error)throw headerResult.error;
   if(partyResult.error)throw partyResult.error;if(warehouseResult.error)throw warehouseResult.error;if(orgResult.error)throw orgResult.error;
   if(cashResult.error)throw cashResult.error;if(bankResult.error)throw bankResult.error;if(optionsResult.error)throw optionsResult.error;
   const payload=(headerResult.data||{}) as {rows?:ReturnHeader[];total_count?:number;draft_count?:number;total_base?:number;currency_totals?:Record<string,number>};
   const rows=(payload.rows||[]) as ReturnHeader[];
   const invoiceIds=[...new Set(rows.map(h=>isSales?h.sales_invoice_document_id:h.purchase_invoice_document_id).filter(Boolean))] as string[];
   const docResult=invoiceIds.length?await db.from("documents").select("id,document_number,document_date,party_id,status,notes").in("id",invoiceIds):{data:[],error:null};
   if(docResult.error)throw docResult.error;
   if(requestToken!==registerLoadTokenRef.current)return;
   setInvoiceOptions(((optionsResult.data||[]) as any[]) as Document[]);
   setInvoices((docResult.data||[]) as Document[]);setHeaders(rows);
   setRegisterSummary({totalCount:Number(payload.total_count||0),draftCount:Number(payload.draft_count||0),totalBase:Number(payload.total_base||0),currencyTotals:payload.currency_totals||{}});
   setAllocations([]);
   setParties((partyResult.data||[]) as Party[]);setWarehouses((warehouseResult.data||[]) as Warehouse[]);
   setCashBoxes((cashResult.data||[]) as CashBox[]);setBanks((bankResult.data||[]) as BankAccount[]);
   setSettlements([]);
   setBaseCurrency(orgResult.data.base_currency||"EGP");setCompanyLogoUrl(orgResult.data.logo_path?db.storage.from("ms-factory-branding").getPublicUrl(orgResult.data.logo_path).data.publicUrl:"");
  }catch(e){setError(getDatabaseError(e,language));}
  finally{if(requestToken===registerLoadTokenRef.current)setLoading(false);}
 }
 async function openReturnDetail(header:ReturnHeader){
  if(!supabase)return;setSelectedReturn(header);setReturnEditing(false);setReturnDetailLoading(true);setReturnDetailLines([]);
  try{
   // Imported returns have no return record; their lines live on the document.
   const result=header.imported
    ?await fetchAllRows(db.from("document_lines").select("id,product_id,variant_id,quantity,unit_price,line_total,unit_code").eq("document_id",header.id).order("id"))
    :await fetchAllRows(db.from(isSales?"sales_return_lines":"purchase_return_lines").select(isSales?"id,sales_return_id,product_id,variant_id,returned_quantity,accepted_quantity,rejected_quantity,unit_price,unit_cost,line_total,unit_code,notes":"id,purchase_return_id,product_id,variant_id,returned_quantity,unit_price,unit_cost,line_total,unit_code,notes").eq(isSales?"sales_return_id":"purchase_return_id",header.id).order("created_at"));
   if(result.error)throw result.error;
   const lines=header.imported?((result.data||[]) as any[]).map((line:any)=>({...line,returned_quantity:line.quantity,accepted_quantity:line.quantity,rejected_quantity:0})):(result.data||[]),productIds=[...new Set(lines.map((line:any)=>line.product_id))],variantIds=[...new Set(lines.map((line:any)=>line.variant_id).filter(Boolean))];
   const [products,variants]=await Promise.all([
    productIds.length?fetchRowsInChunks<any>((chunk)=>db.from("products").select("id,sku,name_ar,name_en").in("id",chunk),productIds):Promise.resolve({data:[],error:null}),
    variantIds.length?fetchRowsInChunks<any>((chunk)=>db.from("product_variants").select("id,size_code,color_code").in("id",chunk),variantIds):Promise.resolve({data:[],error:null})
   ]);
   if(products.error)throw products.error;if(variants.error)throw variants.error;
   const productMap=new Map((products.data||[]).map((row:any)=>[row.id,row])),variantMap=new Map((variants.data||[]).map((row:any)=>[row.id,row]));
   setReturnDetailLines(lines.map((line:any)=>({...line,product:productMap.get(line.product_id),variant:variantMap.get(line.variant_id)})));
  }catch(e){setError(getDatabaseError(e,language));}
  finally{setReturnDetailLoading(false);}
 } function initReturnEditDrafts(){
  if(!selectedReturn)return;
  setReturnEditDate(selectedReturn.return_date);setReturnEditNotes(selectedReturn.notes||"");setReturnEditReason("");
  setReturnEditLines(Object.fromEntries(returnDetailLines.map(line=>[line.id,{returned_quantity:String(line.returned_quantity),accepted_quantity:String(line.accepted_quantity??0)}])));
 }
 function beginReturnEdit(){if(!selectedReturn)return;initReturnEditDrafts();setError("");setNotice("");setReturnEditing(true);}
 function cancelReturnEdit(){initReturnEditDrafts();setError("");setReturnEditing(false);}
 async function saveReturnEdits(){
  if(!selectedReturn||!supabase)return;
  const reason=returnEditReason.trim();
  if(!reason){setError(ar?"اكتب سبب التعديل لحفظ التغييرات.":"Enter a reason for the edit to save changes.");return;}
  const lines=returnDetailLines.map(line=>{
   const draft=returnEditLines[line.id]||{returned_quantity:String(line.returned_quantity),accepted_quantity:String(line.accepted_quantity??0)};
   const returned=Number(draft.returned_quantity),accepted=Number(draft.accepted_quantity||0);
   return {id:line.id,returned_quantity:returned,accepted_quantity:accepted,rejected_quantity:Math.max(0,Number((returned-accepted).toFixed(4))),notes:line.notes||null};
  });
  if(lines.some(line=>!(line.returned_quantity>0)||line.accepted_quantity<0||Math.abs(line.accepted_quantity+line.rejected_quantity-line.returned_quantity)>0.000001)){setError(t.required);return;}
  setReturnEditSaving(true);setError("");setNotice("");
  try{
   const {error}=await db.rpc(isSales?"edit_draft_sales_return":"edit_draft_purchase_return",
     {p_return_id:selectedReturn.id,p_return_date:returnEditDate,p_reason:reason,p_notes:returnEditNotes||null,p_lines:lines});
   if(error)throw error;
   setReturnEditing(false);setNotice(ar?"تم حفظ تعديلات المردود.":"Return changes saved.");
   await load();
   const {data:fresh,error:freshError}=await db.from(isSales?"sales_returns":"purchase_returns")
     .select("id,return_number,"+(isSales?"sales_invoice_document_id":"purchase_invoice_document_id")+",party_id,warehouse_id,return_date,currency_code,exchange_rate,total_amount,status,reason,notes,journal_id")
     .eq("id",selectedReturn.id).single();
   if(freshError)throw freshError;
   await openReturnDetail(fresh as ReturnHeader);
  }catch(e){setError(getDatabaseError(e,language));}
  finally{setReturnEditSaving(false);}
 }
 async function printReturn(){if(!selectedReturn||!returnPdfRef.current)return;const opened=await printElementAsA4(returnPdfRef.current,selectedReturn.return_number);if(!opened)window.print();}
 function buildReturnInvoiceData(): InvoiceDocumentData | null {
  if (!selectedReturn) return null;
  const party = partyMap.get(selectedReturn.party_id);
  const who = party ? (ar ? party.name_ar : (party.name_en || party.name_ar)) : "";
  const branding = getCachedBranding();
  const originalInvoice = invoiceMap.get(isSales ? selectedReturn.sales_invoice_document_id || "" : selectedReturn.purchase_invoice_document_id || "");
  return {
    kind: isSales ? "sales" : "purchase",
    language,
    companyName: companyDisplayName(branding, language),
    logoUrl: companyLogoUrl || branding.logoUrl || undefined,
    partyName: who,
    partyPhone: party?.phone || undefined,
    documentNumber: shortDocumentNumber(selectedReturn.return_number),
    documentNumberLabel: ar ? "رقم المرتجع" : "Return No.",
    documentTitle: isSales ? (ar ? "مرتجع مبيعات" : "Sales Return") : (ar ? "مرتجع مشتريات" : "Purchase Return"),
    documentDateLabel: formatDate(selectedReturn.return_date),
    statusLabel: selectedReturn.status === "posted" ? t.posted : selectedReturn.status === "cancelled" ? t.cancelled : t.draft,
    warehouseName: warehouseName(selectedReturn.warehouse_id),
    currency: selectedReturn.currency_code,
    lines: returnDetailLines.map(line => ({
      name: (ar ? line.product?.name_ar : (line.product?.name_en || line.product?.name_ar)) || line.product?.sku || "—",
      variant: [line.variant?.size_code, line.variant?.color_code].filter(Boolean).join(" / ") || undefined,
      quantity: Number(line.returned_quantity) || 0,
      unit: line.unit_code || undefined,
      unitPrice: Number(line.unit_price || line.unit_cost) || 0,
      discount: 0,
      total: Number(line.line_total) || 0,
    })),
    notes: [selectedReturn.notes || originalInvoice?.notes, selectedReturn.reason].map(originalNote).filter(Boolean).join(" | ") || undefined,
    metaFields: originalInvoice ? [[ar ? "الفاتورة الأصلية" : "Original Invoice", shortDocumentNumber(originalInvoice.document_number)]] : undefined,
  };
 }
 async function shareReturnPdf(format: ShareDocumentFormat = "pdf"){
  if(!selectedReturn)return;
  setPdfBusy(true);setError("");
  try{
   const data = buildReturnInvoiceData();
   const result = data
     ? await shareInvoiceDocument(data, format)
     : await shareDocumentFile(returnPdfRef.current!, { partyName: "", dateLabel: formatDate(selectedReturn.return_date), fallbackTitle: ar ? "مستند مردود" : "Return document" }, format);
   if(result==="downloaded")setNotice((ar?"تم تنزيل المستند على جهازك.":"Document downloaded to your device."));
   else if(result==="shared")setNotice((ar?"تم فتح خيارات مشاركة المستند.":"Document sharing options opened."));
   else if(result==="printed")setNotice(ar?"تم فتح مستند الطباعة — احفظه بصيغة PDF.":"Print document opened — save it as PDF.");
  }catch(e){setError(getDatabaseError(e,language));}
  finally{setPdfBusy(false);}
 }

 useErpRealtimeRefresh(() => { void load(); }, ["documents","stock_movements","journals","sales_returns","purchase_returns","cash_documents"], isActive);
 useEffect(()=>{if(!isActive)return;const timer=window.setTimeout(()=>void load(),250);return()=>window.clearTimeout(timer);},[language,kind,canTreasuryView,isActive,returnSearch,returnStatus,returnParty,returnCurrency,returnWarehouse,returnMin,returnMax,dateRange]);
 const initialReturnHandledRef=useRef("");
 useEffect(()=>{
  if(!initialReturnId){initialReturnHandledRef.current="";return;}
  if(initialReturnHandledRef.current===initialReturnId)return;
  const header=headers.find(h=>h.id===initialReturnId);
  if(header){
   initialReturnHandledRef.current=initialReturnId;
   void openReturnDetail(header);
   onReturnOpened?.();
   return;
  }
  if(!supabase)return;
  let alive=true;
  void(async()=>{
   const table=isSales?"sales_returns":"purchase_returns";
   const invoiceField=isSales?"sales_invoice_document_id":"purchase_invoice_document_id";
   const result=await db.from(table).select("id,return_number,"+invoiceField+",party_id,warehouse_id,return_date,currency_code,exchange_rate,total_amount,status,reason,notes,journal_id").eq("id",initialReturnId).single();
   if(!alive||result.error||!result.data)return;
   const fresh=result.data as ReturnHeader;
   const invoiceId=isSales?fresh.sales_invoice_document_id:fresh.purchase_invoice_document_id;
   if(invoiceId){
    const invoice=await db.from("documents").select("id,document_number,document_date,party_id,status,notes").eq("id",invoiceId).maybeSingle();
    if(alive&&invoice.data)setInvoices(prev=>prev.some(x=>x.id===invoice.data.id)?prev:[...prev,invoice.data as Document]);
   }
   if(!alive)return;
   initialReturnHandledRef.current=initialReturnId;
   void openReturnDetail(fresh);
   onReturnOpened?.();
  })();
  return()=>{alive=false;};
 },[initialReturnId,headers.length]);
 useEffect(()=>{const ids=[...new Set([...headers.map(h=>h.journal_id),...settlements.map(s=>s.journal_id)].filter(Boolean))] as string[];const missing=ids.filter(id=>!journalNumbers.has(id));if(!missing.length||!supabase)return;let alive=true;fetchRowsInChunks<any>((chunk)=>(supabase as any).from("journals").select("id,journal_number").in("id",chunk),missing).then(({data})=>{if(!alive||!data)return;setJournalNumbers(prev=>{const next=new Map(prev);data.forEach(j=>next.set(j.id,j.journal_number||""));return next;});});return ()=>{alive=false;};},[headers,settlements]);

 const invoiceMap=useMemo(()=>new Map(invoices.map(x=>[x.id,x])),[invoices]);
 const partyMap=useMemo(()=>new Map(parties.map(x=>[x.id,x])),[parties]);
 const warehouseMap=useMemo(()=>new Map(warehouses.map(x=>[x.id,x])),[warehouses]);
 
 // Dashboard shortcut: same action as this page's own create button (openCreate).
 const retryReturnIntent = useCreateIntent(isSales ? "salesReturn" : "purchaseReturn", () => {
  if (!isActive) return false;
  if (loading || !invoiceOptions.length) return false;
  openCreate();
 });
 useEffect(() => { if (!loading && invoiceOptions.length) retryReturnIntent(); }, [loading, invoiceOptions.length]);
 const warehouseOptions=useMemo(()=>{
  if(isSales)return warehouses;
  const ids=new Set(allocations.filter(x=>x.invoice_document_id===invoiceId&&Number(x.available_quantity)>0&&x.warehouse_id).map(x=>x.warehouse_id as string));
  return warehouses.filter(w=>ids.has(w.id));
 },[isSales,warehouses,allocations,invoiceId]);
 const linesForInvoice=allocations.filter(x=>x.invoice_document_id===invoiceId&&Number(x.available_quantity)>0&&(isSales||x.warehouse_id===warehouseId));
 const partyName=(id:string)=>{const p=partyMap.get(id);return p?(ar?p.name_ar:(p.name_en||p.name_ar)): "—";};
 const warehouseName=(id:string)=>{const w=warehouseMap.get(id);return w?(ar?w.name_ar:(w.name_en||w.name_ar)):"—";};
 const productName=(line:ReturnableLine)=>ar?line.product_name_ar:(line.product_name_en||line.product_name_ar);
 const variantName=(line:ReturnableLine)=>[line.size_code,line.color_code].filter(Boolean).join(" · ");
 const filteredHeaders=headers;
 useEffect(()=>{
   if(!canTreasuryView||!supabase)return;
   const settlementHeaders=selectedReturn&&!headers.some(h=>h.id===selectedReturn.id)?[...headers,selectedReturn]:headers;
   const ids=settlementHeaders.map(h=>h.id);
   let alive=true;
   const timer=window.setTimeout(()=>{void(async()=>{
    try{
     const scope=await getErpScope();
      const invIds=[...new Set(settlementHeaders.filter(h=>h.status==="posted").map(h=>isSales?h.sales_invoice_document_id:h.purchase_invoice_document_id).filter(Boolean))] as string[];
      const paidRes=invIds.length?await (supabase as any).rpc("invoice_settlement_for_branch",{p_branch_id:scope.branchId,p_invoice_ids:invIds}):{data:[],error:null};
      if(alive&&!paidRes.error)setInvoicePaidTotals(new Map(((paidRes.data||[]) as any[]).map((x:any)=>[x.invoice_document_id,{paid:Number(x.paid_amount||0),total:Number(x.invoice_total||0),returned:Number(x.returned_amount||0)}])));
      const allocRes=ids.length?await fetchRowsInChunks<any>((chunk)=>db.from("cash_document_return_allocations").select("cash_document_id,sales_return_id,purchase_return_id,allocated_amount").in(isSales?"sales_return_id":"purchase_return_id",chunk),ids):{data:[],error:null};
     if(!alive||allocRes.error)return;
     const docIds=[...new Set(((allocRes.data||[]) as any[]).map((x:any)=>x.cash_document_id))];
     const docRes=docIds.length?await fetchRowsInChunks<any>((chunk)=>db.from("cash_documents").select("id,document_number,document_date,document_type,payment_method,cash_box_id,bank_account_id,currency_code,amount,status,journal_id").in("id",chunk),docIds):{data:[],error:null};
     if(!alive||docRes.error)return;
     const allocMap=new Map<string,any>(((allocRes.data||[]) as any[]).map((x:any)=>[x.cash_document_id,x]));
     setSettlements(((docRes.data||[]) as any[]).map((x:any)=>({...x,return_id:isSales?allocMap.get(x.id)?.sales_return_id:allocMap.get(x.id)?.purchase_return_id})).filter((x:any)=>!!x.return_id) as Settlement[]);
    }catch{ if(alive)setSettlements([]); }
   })();},250);
   return ()=>{alive=false;window.clearTimeout(timer);};
  },[headers,selectedReturn,canTreasuryView,isSales]);
  const total=registerSummary.totalBase;
 const visibleHeaders=filteredHeaders;
 async function fetchReturnRegisterPage(branchId:string,offset:number,limit:number){
  return db.rpc("return_register_page",{
   p_branch_id:branchId,p_kind:isSales?"sales":"purchase",p_limit:limit,p_offset:offset,
   p_search:returnSearch.trim()||null,p_from_date:dateRange.from||null,p_to_date:dateRange.to||null,
   p_status:returnStatus==="all"?null:returnStatus,p_party_id:returnParty||null,
   p_currency_code:returnCurrency||null,p_warehouse_id:returnWarehouse||null,
   p_min_amount:returnMin===""?null:Number(returnMin),p_max_amount:returnMax===""?null:Number(returnMax)
  });
 }
 async function loadMoreReturns(){
  if(!supabase||loading||headers.length>=registerSummary.totalCount)return;
  setLoading(true);
  const requestToken=registerLoadTokenRef.current;
  try{
   const scope=await getErpScope(),result=await fetchReturnRegisterPage(scope.branchId,headers.length,100);
   if(result.error)throw result.error;
   const rows=((result.data||{}).rows||[]) as ReturnHeader[];
   const invoiceIds=[...new Set(rows.map(h=>isSales?h.sales_invoice_document_id:h.purchase_invoice_document_id).filter(Boolean))] as string[];
   const docs=invoiceIds.length?await db.from("documents").select("id,document_number,document_date,party_id,status,notes").in("id",invoiceIds):{data:[],error:null};
   if(docs.error)throw docs.error;
   if(requestToken!==registerLoadTokenRef.current)return;
   setHeaders(prev=>[...prev,...rows]);
   setInvoices(prev=>[...prev,...((docs.data||[]) as Document[]).filter((d:Document)=>!prev.some(x=>x.id===d.id))]);
  }catch(e){setError(getDatabaseError(e,language));}
  finally{if(requestToken===registerLoadTokenRef.current)setLoading(false);}
 }
 async function exportReturns(){
  if(!supabase)return;
  try{
   const scope=await getErpScope(),all:ReturnHeader[]=[];
   for(let offset=0;offset<registerSummary.totalCount;offset+=200){
    const result=await fetchReturnRegisterPage(scope.branchId,offset,200);
    if(result.error)throw result.error;
    const rows=((result.data||{}).rows||[]) as ReturnHeader[];
    all.push(...rows);if(rows.length<200)break;
   }
   const __jids=[...new Set(all.map(h=>h.journal_id).filter(Boolean))] as string[];
   const __jrows=__jids.length?await fetchRowsInChunks<any>((chunk)=>(supabase as any).from("journals").select("id,journal_number").in("id",chunk),__jids):{data:[]};
   const __jmap=new Map((__jrows.data||[]).map((j:any)=>[j.id,j.journal_number]));
   downloadExcelFile((isSales?"Sales-Returns-":"Purchase-Returns-")+localDateString(),[t.number,t.date,t.invoice,t.party,t.warehouse,t.total,ar?"العملة":"Currency",t.notes,t.status,t.journal],all.map(h=>[shortDocumentNumber(h.return_number),formatDate(h.return_date),shortDocumentNumber(h.invoice_number||"—"),partyName(h.party_id),warehouseName(h.warehouse_id),Number(h.total_amount),h.currency_code,originalNote(h.notes)||"—",docStatusLabel(h.status,ar),shortJournalNumber(__jmap.get(h.journal_id||""))]));
  }catch(e){setError(getDatabaseError(e,language));}
 }


 async function fetchAllocationsForInvoice(targetInvoiceId:string){
   if(!supabase||!targetInvoiceId){setAllocations([]);return [] as ReturnableLine[];}
   const r=await fetchAllRows(db.from(isSales?"sales_returnable_allocations":"purchase_returnable_allocations").select(isSales?"allocation_id,invoice_document_id,invoice_number,invoice_date,party_id,party_code,party_name_ar,party_name_en,product_id,variant_id,sku,product_name_ar,product_name_en,size_code,color_code,delivery_line_id,original_warehouse_id,unit_code,conversion_to_base,allocated_quantity,returned_quantity,available_quantity,unit_price,unit_cost":"allocation_id,invoice_document_id,invoice_number,invoice_date,party_id,party_code,party_name_ar,party_name_en,receipt_line_id,warehouse_id,product_id,variant_id,sku,product_name_ar,product_name_en,size_code,color_code,unit_code,conversion_to_base,unit_cost,allocated_quantity,returned_quantity,available_quantity,unit_price").eq("invoice_document_id",targetInvoiceId));
   if(r.error)throw r.error;
   const rows=(r.data||[]) as ReturnableLine[];setAllocations(rows);return rows;
  }
  async function openCreate(){
  const firstInvoice=invoiceOptions[0]?.id||"";
  setInvoiceId(firstInvoice);
  const firstAllocations=firstInvoice?await fetchAllocationsForInvoice(firstInvoice).catch(()=>[] as ReturnableLine[]):[];
   const firstWarehouse=isSales?"":(firstAllocations.find(x=>Number(x.available_quantity)>0)?.warehouse_id||"");
  setWarehouseId(firstWarehouse||"");
  setReturnDate(localDateString());setReason("");setNotes("");setLineDrafts({});void prefillNotesFromInvoice(firstInvoice);
  setError("");setNotice("");setShow(true);
 }
 async function prefillNotesFromInvoice(targetInvoiceId:string){
  if(!supabase||!targetInvoiceId)return;
  const result=await db.from("documents").select("notes").eq("id",targetInvoiceId).maybeSingle();
  const text=originalNote(result.data?.notes);
  if(text)setNotes(prev=>prev.trim()?prev:text);
 }
 async function closeCreateReturn(){
  if(saving)return;
  const dirty=Boolean(reason.trim()||notes.trim()||Object.values(lineDrafts).some(line=>Number(line.quantity)>0||Number(line.accepted)>0));
  if(!(await confirmDiscard(dirty,ar)))return;
  setShow(false);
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
   const number=await nextDocumentNumber(isSales?"SR":"PR");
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
 const settlementReserved=(h:ReturnHeader)=>settlements.filter(s=>s.return_id===h.id&&["draft","approved","posted"].includes(s.status)).reduce((n,s)=>n+Number(s.amount),0);
 const settlementPosted=(h:ReturnHeader)=>settlements.filter(s=>s.return_id===h.id&&s.status==="posted").reduce((n,s)=>n+Number(s.amount),0);
 const settlementRemaining=(h:ReturnHeader)=>Math.max(0,Number(h.total_amount)-settlementReserved(h));
  const returnInvoiceId=(h:ReturnHeader)=>isSales?h.sales_invoice_document_id:h.purchase_invoice_document_id;
  // Server rule (validate_cash_document_allocations): a cash refund can never
  // exceed what was actually paid toward the original invoice, net of all
  // its returns and prior settlements. Mirror it here so the button/modal
  // never promise an impossible refund.
  const refundableAvailable=(h:ReturnHeader)=>{
    const invId=returnInvoiceId(h); const st=invId?invoicePaidTotals.get(invId):undefined;
    if(!st) return settlementRemaining(h);
    const returnedTotal=Number(st.returned||0);
    const settledTotal=Number(h.invoice_refund_settled_total||0);
    return Math.max(0,Math.min(settlementRemaining(h), st.paid+returnedTotal-st.total-settledTotal));
  };
 const settlementAccountOptions=settlementReturn?(settlementDraft.payment_method==="cash"
  ?cashBoxes.filter(x=>x.currency_code===settlementReturn.currency_code)
  :banks.filter(x=>x.currency_code===settlementReturn.currency_code)):[];
 function openSettlement(h:ReturnHeader){
  const cash=cashBoxes.filter(x=>x.currency_code===h.currency_code),bank=banks.filter(x=>x.currency_code===h.currency_code);
  const method=cash.length?"cash":"bank";
  const account_id=method==="cash"?(cash[0]?.id||""):(bank[0]?.id||"");
  setSettlementReturn(h);
  setSettlementDraft({payment_method:method,account_id,amount:String(refundableAvailable(h)),date:localDateString(),reference:"",notes:""});
  setError("");setNotice("");setSettlementModal(true);
 }
 async function submitSettlement(e:FormEvent<HTMLFormElement>){
  e.preventDefault();
  if(!canSettle||!settlementReturn){setError(t.treasuryPermission);return;}
  const amount=Number(settlementDraft.amount),remaining=settlementRemaining(settlementReturn);
  if(!amount||amount<=0||amount>remaining||!settlementDraft.account_id||!settlementAccountOptions.some(x=>x.id===settlementDraft.account_id)){setError(t.required);return;}
  setSaving(true);setError("");setNotice("");
  try{
   const scope=await getErpScope();
   const number=await nextDocumentNumber(isSales?"RF":"SF");
   const {error}=await db.rpc("create_return_cash_document_draft",{
    p_organization_id:scope.organizationId,p_branch_id:scope.branchId,
    p_document_type:isSales?"customer_refund":"supplier_refund",
    p_document_number:number,p_document_date:settlementDraft.date,p_return_id:settlementReturn.id,
    p_payment_method:settlementDraft.payment_method,
    p_cash_box_id:settlementDraft.payment_method==="cash"?settlementDraft.account_id:null,
    p_bank_account_id:settlementDraft.payment_method==="cash"?null:settlementDraft.account_id,
    p_currency_code:settlementReturn.currency_code,p_exchange_rate:Number(settlementReturn.exchange_rate),
    p_amount:amount,p_reference_number:settlementDraft.reference||undefined,p_notes:settlementDraft.notes||undefined
   });
   if(error)throw error;
   setSettlementModal(false);setSettlementReturn(null);setNotice(t.settlementSaved);await load();
  }catch(e){const msg=(e as any)?.message||"";setError(msg.includes("paid credit balance")?(ar?"المبلغ يتجاوز ما دُفع فعلاً على الفاتورة الأصلية — الرد النقدي محدود بالمبلغ المدفوع، والباقي إشعار دائن.":"Amount exceeds what was actually paid on the original invoice — cash refunds are capped at the paid amount; the rest stays as credit."):getDatabaseError(e,language));}
 }
 async function runSettlementAction(id:string,action:"approve"|"post"|"cancel"){
  if(!canSettle)return;setSaving(true);setError("");setNotice("");
  try{
   const fn=action==="approve"?"approve_cash_document":action==="post"?"post_cash_document":"cancel_cash_document";
   const {error}=await db.rpc(fn,{p_cash_document_id:id});if(error)throw error;
   setNotice(action==="approve"?t.settlementApproved:action==="post"?t.settlementPosted:t.settlementCancelled);await load();
  }catch(e){setError(getDatabaseError(e,language));}
  finally{setSaving(false);}
 }
 return <section>
  <div className="module-toolbar"><div><h2>{isSales?t.titleSales:t.titlePurchases}</h2><p>{isSales?t.subtitleSales:t.subtitlePurchases}</p></div>
   <div className="catalog-actions">{canWrite&&<button className="catalog-button primary" onClick={openCreate}><Plus size={16}/>{t.create}</button>}</div>
  </div>
  <div className="catalog-filters register-filters"><span style={{display:"flex",alignItems:"center",gap:6}}><input value={returnSearch} onChange={e=>setReturnSearch(e.target.value)} placeholder={t.searchReturns} aria-label={t.searchReturns}/><button type="button" className="catalog-button icon-only-action" onClick={()=>setSearchCameraOpen(true)} title={ar?"مسح باركود بكاميرا الموبايل للبحث":"Scan barcode with phone camera to search"} aria-label={ar?"مسح باركود بكاميرا الموبايل للبحث":"Scan barcode with phone camera to search"}><Camera size={16}/></button></span><select value={returnStatus} onChange={e=>setReturnStatus(e.target.value as typeof returnStatus)} aria-label={t.status}><option value="all">{t.allStatuses}</option><option value="draft">{t.draft}</option><option value="posted">{t.posted}</option><option value="cancelled">{t.cancelled}</option></select><SearchSelect value={returnParty} onChange={setReturnParty} ariaLabel={ar?"الطرف":"Party"} placeholder={ar?"الطرف — اكتب للبحث (فارغ = الكل)":"Party — type to search (empty = all)"} options={parties.map(p=>({id:p.id,name:ar?p.name_ar:(p.name_en||p.name_ar),searchText:`${p.name_ar} ${p.name_en||""}`}))}/><PlaceholderSelect value={returnCurrency} hint={ar?"كل العملات":"All currencies"} label={ar?"العملة":"Currency"} onChange={e=>setReturnCurrency(e.target.value)}>{Object.keys(registerSummary.currencyTotals).sort().map(code=><option key={code} value={code}>{code}</option>)}</PlaceholderSelect><SearchSelect value={returnWarehouse} onChange={setReturnWarehouse} ariaLabel={ar?"المخزن":"Warehouse"} placeholder={ar?"المخزن — اكتب للبحث (فارغ = الكل)":"Warehouse — type to search (empty = all)"} options={warehouses.map(w=>({id:w.id,name:(ar?w.name_ar:w.name_en)||w.name_ar,searchText:`${w.name_ar} ${w.name_en||""}`}))}/><input type="number" min="0" value={returnMin} onChange={e=>setReturnMin(e.target.value)} placeholder={ar?"أقل مبلغ":"Minimum amount"} aria-label={ar?"أقل مبلغ":"Minimum amount"}/><input type="number" min="0" value={returnMax} onChange={e=>setReturnMax(e.target.value)} placeholder={ar?"أقصى مبلغ":"Maximum amount"} aria-label={ar?"أقصى مبلغ":"Maximum amount"}/></div><DateRangeFilter language={language} onChange={(from,to)=>setDateRange({from,to})} key={dateFilterResetKey} hideClear onExport={exportReturns} clearAllLabel={ar?"مسح الفلاتر":"Clear filters"} onClearAll={()=>{setReturnSearch("");setReturnStatus("all");setReturnParty("");setReturnCurrency("");setReturnWarehouse("");setReturnMin("");setReturnMax("");setDateRange({from:"",to:""});setDateFilterResetKey((key)=>key+1);}}/><div className="catalog-summary register-summary"><article><span>{t.count}</span><strong>{registerSummary.totalCount}</strong></article><article><span>{t.total}</span><strong className={((total)<0?"negative-value":"")}>{total.toLocaleString("en-US")}{"\u00A0"}{currencyLabel(baseCurrency,ar)}</strong></article><article><span>{t.status}</span><strong>{registerSummary.draftCount} {t.draft}</strong></article></div>
  {notice&&<div className="auth-message success">{notice}</div>}{error&&<div className="auth-message error" role="alert">{error}</div>}
  <div className="panel catalog-table-panel"><div className="table-wrap"><table><thead><tr><th>{t.number}</th><th>{t.date}</th><th>{t.invoice}</th><th>{t.party}</th><th>{t.warehouse}</th><th>{t.total}</th>{canTreasuryView&&<><th>{t.settled}</th><th>{t.remaining}</th></>}<th>{t.notes}</th><th>{t.status}</th><th>{t.actions}</th></tr></thead>
   <tbody>{visibleHeaders.map(h=>{const invoiceId=isSales?h.sales_invoice_document_id:h.purchase_invoice_document_id;const invoice=invoiceId?invoiceMap.get(invoiceId):undefined;return <tr key={h.id}>
    <td className="document-number" style={{cursor:"pointer"}} onClick={()=>void openReturnDetail(h)}>{shortDocumentNumber(h.return_number)}</td><td>{formatDate(h.return_date)}</td><td>{shortDocumentNumber(invoice?.document_number||"—")}</td><td>{partyName(h.party_id)}</td><td>{warehouseName(h.warehouse_id)}</td>
    <td className={((Number(h.total_amount))<0?"negative-value":"")}>{Number(h.total_amount).toLocaleString("en-US")}{"\u00A0"}{currencyLabel(h.currency_code,ar)}</td>
    {canTreasuryView&&<><td className={((settlementPosted(h))<0?"negative-value":"")}>{settlementPosted(h).toLocaleString("en-US")}{"\u00A0"}{currencyLabel(h.currency_code,ar)}</td><td className={((settlementRemaining(h))<0?"negative-value":"")}>{settlementRemaining(h).toLocaleString("en-US")}{"\u00A0"}{currencyLabel(h.currency_code,ar)}</td></>}
    <td className="note-cell" title={originalNote(h.notes)||originalNote(invoice?.notes)}>{originalNote(h.notes)||originalNote(invoice?.notes)||"—"}</td><td><span className={"status "+(h.status==="posted"?"status-approved":h.status==="cancelled"?"status-closed":"status-open")}>{h.status==="posted"?t.posted:h.status==="cancelled"?t.cancelled:t.draft}</span></td>
    <td><div style={{display:"flex",gap:6,flexWrap:"wrap"}}>{h.imported?<span className="caption">{ar?"مستورد من Manager — للعرض فقط":"Imported from Manager — read only"}</span>:h.status==="draft"&&canWrite?<><button className="catalog-button primary" disabled={saving} onClick={()=>void runAction(h.id,"post")} title={t.post} aria-label={t.post}><CheckCircle2 size={15}/>{t.post}</button><button className="catalog-button" disabled={saving} onClick={()=>void runAction(h.id,"cancel")} title={t.cancelDraft} aria-label={t.cancelDraft}><XCircle size={15}/>{t.cancelDraft}</button></>:h.status==="posted"&&canSettle?(settlementRemaining(h)<=0.005?<span className="status status-approved">{t.settled}</span>:refundableAvailable(h)>0.005?<button className="catalog-button primary" disabled={saving} onClick={()=>openSettlement(h)} title={t.settle} aria-label={t.settle}><HandCoins size={15}/>{t.settle}</button>:<span className="caption">{ar?"إشعار دائن — لا يوجد مبلغ مدفوع للرد":"Open credit — nothing paid to refund"}</span>):"—"}</div></td>
   </tr>;})}</tbody><tfoot><tr><th>{ar?"الإجمالي":"Total"}: {filteredHeaders.length}</th><th/><th/><th/><th/><th>{Object.keys(registerSummary.currencyTotals).length===1?Number(Object.values(registerSummary.currencyTotals)[0]).toLocaleString("en-US")+ "\u00A0" + currencyLabel(Object.keys(registerSummary.currencyTotals)[0],ar):"—"}</th>{canTreasuryView&&<><th>{"—"}</th><th>{"—"}</th></>}<th/><th/><th/></tr></tfoot></table>{visibleHeaders.length<registerSummary.totalCount&&<div className="load-more"><button type="button" className="catalog-button" onClick={()=>void loadMoreReturns()}>{ar?"عرض المزيد":"Show more"} ({visibleHeaders.length} / {registerSummary.totalCount})</button></div>}{loading&&<div className="empty-state">{t.loading}</div>}{!loading&&registerSummary.totalCount===0&&<div className="empty-state">{t.empty}</div>}</div></div>
  {canTreasuryView&&<div className="panel catalog-table-panel"><h3>{t.settlement}</h3><div className="table-wrap"><table><thead><tr><th>{t.number}</th><th>{t.settlementNo}</th><th>{t.settlementDate}</th><th>{t.settlementType}</th><th>{t.settlementMethod}</th><th>{t.amount}</th><th>{t.status}</th><th>{t.journal}</th><th>{t.actions}</th></tr></thead><tbody>
   {settlements.map(s=>{const ret=headers.find(h=>h.id===s.return_id);const account=s.cash_box_id?cashBoxes.find(x=>x.id===s.cash_box_id):banks.find(x=>x.id===s.bank_account_id);const accountLabel=account?(s.cash_box_id?(ar?(account as CashBox).name_ar:(account as CashBox).name_en):(ar?(account as BankAccount).bank_name_ar:(account as BankAccount).bank_name_en)):"—";return <tr key={s.id}>
    <td>{shortDocumentNumber(ret?.return_number||"—")}</td><td className="document-number">{shortDocumentNumber(s.document_number)}</td><td>{formatDate(s.document_date)}</td>
    <td>{s.document_type==="customer_refund"?t.customerRefund:t.supplierCollection}</td>
    <td>{s.payment_method==="cash"?t.cashMethod:s.payment_method==="bank"?t.bankMethod:s.payment_method==="check"?t.checkMethod:t.walletMethod} · {accountLabel}</td>
    <td className={((Number(s.amount))<0?"negative-value":"")}>{Number(s.amount).toLocaleString("en-US")}{"\u00A0"}{currencyLabel(s.currency_code,ar)}</td>
    <td><span className={"status "+(s.status==="posted"?"status-approved":s.status==="cancelled"?"status-closed":"status-open")}>{s.status==="posted"?t.posted:s.status==="approved"?t.approved:s.status==="cancelled"?t.cancelled:t.draft}</span></td>
    <td>{shortJournalNumber(journalNumbers.get(s.journal_id||""))||"—"}</td>
    <td><div style={{display:"flex",gap:6,flexWrap:"wrap"}}>{canSettle&&s.status==="draft"&&<><button className="catalog-button primary" disabled={saving} onClick={()=>void runSettlementAction(s.cash_document_id,"approve")}>{t.approve}</button><button className="catalog-button" disabled={saving} onClick={()=>void runSettlementAction(s.cash_document_id,"cancel")}>{t.cancelSettlement}</button></>}{canSettle&&s.status==="approved"&&<><button className="catalog-button primary" disabled={saving} onClick={()=>void runSettlementAction(s.cash_document_id,"post")}>{t.postSettlement}</button><button className="catalog-button" disabled={saving} onClick={()=>void runSettlementAction(s.cash_document_id,"cancel")}>{t.cancelSettlement}</button></>}</div></td>
   </tr>;})}
  </tbody><tfoot><tr><th>{ar?"الإجمالي":"Total"}: {settlements.length}</th><th/><th/><th/><th/><th>{new Set(settlements.map(s=>s.currency_code)).size<=1?settlements.reduce((s,x)=>s+Number(x.amount||0),0).toLocaleString("en-US")+ "\u00A0" + currencyLabel(settlements[0]?.currency_code||"",ar):"—"}</th><th/><th/><th/></tr></tfoot></table>{settlements.length===0&&<div className="empty-state">{t.noSettlements}</div>}</div></div>}
  <div className="notice"><span className="notice-dot"/>{isSales?t.noteSales:t.notePurchase}</div>
  {selectedReturn&&<div className="modal-backdrop document-detail-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget&&!returnDetailLoading)setSelectedReturn(null);}}><div ref={returnPdfRef} className="catalog-modal wide document-detail-modal invoice-print-modal" role="dialog" aria-modal="true"><div className="company-print-header">{companyLogoUrl&&<img src={companyLogoUrl} alt={ar?"شعار الشركة":"Company logo"}/>}</div><div className="document-detail-heading"><div><span className="eyebrow">{ar?"تفاصيل المردود":"Return details"}</span><h2>{shortDocumentNumber(selectedReturn.return_number)}</h2></div><div className="catalog-actions invoice-print-actions">{selectedReturn.status==="draft"&&canWrite&&!returnEditing&&!returnDetailLoading&&<button type="button" className="catalog-button" onClick={beginReturnEdit}><Pencil size={15}/>{ar?"تعديل":"Edit"}</button>}<button className="catalog-button primary" onClick={printReturn} title={ar?"طباعة":"Print"} aria-label={ar?"طباعة":"Print"}><Printer size={15}/>{ar?"طباعة":"Print"}</button><ShareDocumentMenu language={language} onShare={shareReturnPdf} busy={pdfBusy} /><button className="catalog-button icon-only-action" onClick={()=>setSelectedReturn(null)} title={ar?"إغلاق":"Close"} aria-label={ar?"إغلاق":"Close"}><X size={17}/></button></div></div><div className="document-detail-meta"><div><small>{t.date}</small>{returnEditing?<input type="date" dir="ltr" aria-label={t.date} value={returnEditDate} onChange={e=>setReturnEditDate(e.target.value)}/>:<strong>{formatDate(selectedReturn.return_date)}</strong>}</div><div><small>{t.invoice}</small><strong>{shortDocumentNumber(invoiceMap.get(isSales?selectedReturn.sales_invoice_document_id||"":selectedReturn.purchase_invoice_document_id||"")?.document_number||"—")}</strong></div><div><small>{t.party}</small><strong>{partyName(selectedReturn.party_id)}</strong></div><div><small>{t.warehouse}</small><strong>{warehouseName(selectedReturn.warehouse_id)}</strong></div><div><small>{t.status}</small><strong>{selectedReturn.status==="posted"?t.posted:selectedReturn.status==="cancelled"?t.cancelled:t.draft}</strong></div><div><small>{t.total}</small><strong className={((Number(selectedReturn.total_amount))<0?"negative-value":"")}>{Number(selectedReturn.total_amount).toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})}{"\u00A0"}{currencyLabel(selectedReturn.currency_code,ar)}</strong></div></div>{(()=>{const source=invoiceMap.get(isSales?selectedReturn.sales_invoice_document_id||"":selectedReturn.purchase_invoice_document_id||"");const statement=originalNote(selectedReturn.notes)||originalNote(source?.notes)||"";const reasonText=originalNote(selectedReturn.reason)||"";return statement||reasonText?<div className="document-detail-note"><small>{ar?"البيان / الملاحظات":"Statement / Notes"}</small>{statement&&<p>{statement}</p>}{reasonText&&<p className="caption">{t.reason}: {reasonText}</p>}</div>:null;})()}{returnEditing&&<div className="voucher-match-panel"><p className="caption">{ar?"عدّل الكميات ثم اضغط حفظ التعديلات لتسجيل كل التغييرات مع سبب واحد.":"Edit the quantities, then press Save changes to record all edits with one reason."}</p><div className="catalog-form"><label className="full">{ar?"سبب التعديل":"Reason for edit"}<textarea rows={2} maxLength={500} value={returnEditReason} onChange={e=>setReturnEditReason(e.target.value)} placeholder={ar?"اكتب سبب التعديل (مطلوب عند الحفظ)":"Enter the reason for the edit (required to save)"}/></label><label className="full">{t.notes}<textarea rows={2} value={returnEditNotes} onChange={e=>setReturnEditNotes(e.target.value)}/></label></div><div className="catalog-form-actions"><button type="button" className="catalog-button" onClick={cancelReturnEdit}>{ar?"إلغاء":"Cancel"}</button><button type="button" className="catalog-button primary" disabled={returnEditSaving} onClick={()=>void saveReturnEdits()}><Save size={15}/>{returnEditSaving?"…":(ar?"حفظ التعديلات":"Save changes")}</button></div></div>}{returnDetailLoading?<div className="empty-state">{t.loading}</div>:<div className="table-wrap"><table><thead><tr><th>{t.product}</th><th>{t.variant}</th><th>{ar?"الوحدة":"Unit"}</th><th>{t.quantity}</th>{isSales&&<><th>{t.accepted}</th><th>{t.rejected}</th></>}<th>{t.unitPrice}</th><th>{t.total}</th></tr></thead><tbody>{returnDetailLines.map(line=><tr key={line.id}><td>{ar?line.product?.name_ar:line.product?.name_en||line.product?.name_ar}</td><td>{[line.variant?.size_code,line.variant?.color_code].filter(Boolean).join(" / ")||"—"}</td><td>{line.unit_code||"—"}</td><td className={((Number(line.returned_quantity))<0?"negative-value":"")}>{returnEditing?<input type="number" min="0.0001" step="0.0001" dir="ltr" aria-label={t.quantity} value={returnEditLines[line.id]?.returned_quantity??String(line.returned_quantity)} onChange={e=>setReturnEditLines(v=>({...v,[line.id]:{returned_quantity:e.target.value,accepted_quantity:v[line.id]?.accepted_quantity??String(line.accepted_quantity??0)}}))}/>:Number(line.returned_quantity).toLocaleString("en-US")}</td>{isSales&&<><td className={((Number(line.accepted_quantity||0))<0?"negative-value":"")}>{returnEditing?<input type="number" min="0" step="0.0001" dir="ltr" aria-label={t.accepted} value={returnEditLines[line.id]?.accepted_quantity??String(line.accepted_quantity??0)} onChange={e=>setReturnEditLines(v=>({...v,[line.id]:{returned_quantity:v[line.id]?.returned_quantity??String(line.returned_quantity),accepted_quantity:e.target.value}}))}/>:Number(line.accepted_quantity||0).toLocaleString("en-US")}</td><td className={((Number(line.rejected_quantity||0))<0?"negative-value":"")}>{returnEditing?Math.max(0,Number(((Number(returnEditLines[line.id]?.returned_quantity??line.returned_quantity)-(Number(returnEditLines[line.id]?.accepted_quantity??line.accepted_quantity??0))).toFixed(4)))).toLocaleString("en-US"):Number(line.rejected_quantity||0).toLocaleString("en-US")}</td></>}<td className={((Number(line.unit_price||line.unit_cost||0))<0?"negative-value":"")}>{Number(line.unit_price||line.unit_cost||0).toLocaleString("en-US")}</td><td className={((Number(line.line_total||0))<0?"negative-value":"")}>{Number(line.line_total||0).toLocaleString("en-US")}</td></tr>)}</tbody><tfoot><tr><th>{ar?"الإجمالي":"Total"}: {returnDetailLines.length}</th><th/><th/><th>{returnDetailLines.reduce((s,line)=>s+Number(line.returned_quantity||0),0).toLocaleString("en-US")}</th>{isSales&&<><th>{returnDetailLines.reduce((s,line)=>s+Number(line.accepted_quantity||0),0).toLocaleString("en-US")}</th><th>{returnDetailLines.reduce((s,line)=>s+Number(line.rejected_quantity||0),0).toLocaleString("en-US")}</th></>}<th/><th>{returnDetailLines.reduce((s,line)=>s+Number(line.line_total||0),0).toLocaleString("en-US")}</th></tr></tfoot></table>{returnDetailLines.length===0&&<div className="empty-state">{t.empty}</div>}</div>}{canTreasuryView&&<div className="document-detail-related"><h3>{t.settlement}</h3><div className="table-wrap"><table><thead><tr><th>{t.settlementNo}</th><th>{t.settlementDate}</th><th>{t.settlementType}</th><th>{t.method}</th><th>{t.amount}</th><th>{t.status}</th><th>{t.journal}</th></tr></thead><tbody>{settlements.filter(s=>s.return_id===selectedReturn.id).map(s=><tr key={s.id}><td>{shortDocumentNumber(s.document_number)}</td><td>{formatDate(s.document_date)}</td><td>{s.document_type==="customer_refund"?t.customerRefund:t.supplierCollection}</td><td>{paymentMethodLabel(s.payment_method,ar)}</td><td className={((Number(s.amount))<0?"negative-value":"")}>{Number(s.amount).toLocaleString("en-US")}{"\u00A0"}{currencyLabel(s.currency_code,ar)}</td><td>{docStatusLabel(s.status,ar)}</td><td>{shortJournalNumber(journalNumbers.get(s.journal_id||""))||"—"}</td></tr>)}</tbody><tfoot><tr><th>{ar?"الإجمالي":"Total"}: {settlements.filter(s=>s.return_id===selectedReturn.id).length}</th><th/><th/><th/><th>{settlements.filter(s=>s.return_id===selectedReturn.id).reduce((s,x)=>s+Number(x.amount||0),0).toLocaleString("en-US")}</th><th/><th/></tr></tfoot></table></div></div>}</div></div>}
  {show&&<div className="modal-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget)closeCreateReturn();}}>
   <div className="catalog-modal invoice-entry-modal return-entry-modal" role="dialog" aria-modal="true"><div style={{display:"flex",justifyContent:"space-between",alignItems:"center"}}><h2>{t.create}</h2><button className="catalog-button icon-only-action" onClick={closeCreateReturn} title={ar?"إغلاق":"Close"} aria-label={ar?"إغلاق":"Close"}><X size={17}/></button></div>
    <form onSubmit={submit}><div className="catalog-form">
     <label className="full">{t.invoice}<PlaceholderSelect value={invoiceId} required hint={t.selectInvoice} label={t.invoice} onChange={async e=>{const vid=e.target.value;setInvoiceId(vid);setLineDrafts({});void prefillNotesFromInvoice(vid);const rows=await fetchAllocationsForInvoice(vid).catch(()=>[] as ReturnableLine[]);if(!isSales)setWarehouseId(rows.find(x=>Number(x.available_quantity)>0)?.warehouse_id||"");}}>{invoiceOptions.map(inv=><option key={inv.id} value={inv.id}>{shortDocumentNumber(inv.document_number)} · {formatDate(inv.document_date)} · {partyName(inv.party_id||"")}</option>)}</PlaceholderSelect></label>
     <label className="full">{t.warehouse}<PlaceholderSelect value={warehouseId} required hint={t.selectWarehouse} label={t.warehouse} onChange={e=>{setWarehouseId(e.target.value);setLineDrafts({});}}>{warehouseOptions.map(w=><option key={w.id} value={w.id}>{warehouseName(w.id)}</option>)}</PlaceholderSelect></label>
     <label>{t.date}<DateInput type="date" value={returnDate} onChange={e=>setReturnDate(e.target.value)} required/></label>
     <label>{t.reason}<input value={reason} onChange={e=>setReason(e.target.value)} placeholder={t.reason}/></label>
     {linesForInvoice.length===0&&<div className="notice full"><span className="notice-dot"/>{t.noLines}</div>}
     {linesForInvoice.map(line=>{const draft=lineDrafts[line.allocation_id]||{quantity:"",accepted:""};const qty=Number(draft.quantity)||0,accepted=Number(draft.accepted)||0;return <div className="full one-step-line" key={line.allocation_id}>
      <div className="full"><strong>{productName(line)}{variantName(line)?" · "+variantName(line):""}</strong><small style={{display:"block",color:"var(--erp-muted)"}}>{t.available}: {Number(line.available_quantity).toLocaleString("en-US")} {line.unit_code||""} · {t.unitPrice}: {Number(line.unit_price).toLocaleString("en-US")}</small></div>
      <label>{t.quantity}<input type="number" min="0" max={line.available_quantity} step="0.0001" value={draft.quantity} onChange={e=>updateLine(line.allocation_id,{quantity:e.target.value,accepted:isSales?(draft.accepted===""?e.target.value:draft.accepted):""})}/></label>
      {isSales&&<><label>{t.accepted}<input type="number" min="0" max={draft.quantity||line.available_quantity} step="0.0001" value={draft.accepted} onChange={e=>updateLine(line.allocation_id,{accepted:e.target.value})}/></label><label>{t.rejected}<input value={Math.max(0,qty-accepted).toLocaleString("en-US")} readOnly/></label></>}
      {!isSales&&<label>{t.unitCost}<input value={Number(line.unit_cost||0).toLocaleString("en-US")} readOnly/></label>}
     </div>;})}
     <label className="full">{t.notes}<textarea value={notes} onChange={e=>setNotes(e.target.value)} rows={2}/></label>
    </div>
    {error&&<div className="auth-message error">{error}</div>}
    {!invoiceOptions.length&&<div className="auth-message error">{t.noInvoices}</div>}
    <div className="catalog-form-actions"><button type="button" className="catalog-button" onClick={closeCreateReturn}>{t.closeWithoutSaving}</button><button type="submit" className="catalog-button primary" disabled={saving||!canWrite||!invoiceOptions.length||!warehouseId||!linesForInvoice.length}><Plus size={15}/>{saving?"…":t.save}</button></div>
    </form></div></div>}
  {settlementModal&&settlementReturn&&<div className="modal-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget)setSettlementModal(false);}}>
   <div className="catalog-modal" role="dialog" aria-modal="true"><div style={{display:"flex",justifyContent:"space-between",alignItems:"center"}}><h2>{isSales?t.customerRefund:t.supplierCollection}</h2><button className="catalog-button icon-only-action" onClick={()=>setSettlementModal(false)}><X size={17}/></button></div>
    <form onSubmit={submitSettlement}><div className="catalog-form">
     <label>{t.number}<input value={settlementReturn.return_number} readOnly/></label>
     <label>{t.party}<input value={partyName(settlementReturn.party_id)} readOnly/></label>
     <label>{t.settled}<MoneyInput suffix={currencyLabel(settlementReturn.currency_code,ar)} value={settlementPosted(settlementReturn).toLocaleString("en-US")} readOnly/></label>
     <label>{t.remaining}<MoneyInput suffix={currencyLabel(settlementReturn.currency_code,ar)} value={settlementRemaining(settlementReturn).toLocaleString("en-US")} readOnly/></label>
     <label>{t.amount}<input type="number" min="0.01" max={refundableAvailable(settlementReturn)} step="0.01" value={settlementDraft.amount} onChange={e=>setSettlementDraft({...settlementDraft,amount:e.target.value})} required/></label>
     <label>{t.settlementMethod}<select value={settlementDraft.payment_method} onChange={e=>{const method=e.target.value;const options=method==="cash"?cashBoxes.filter(x=>x.currency_code===settlementReturn.currency_code):banks.filter(x=>x.currency_code===settlementReturn.currency_code);setSettlementDraft(v=>({...v,payment_method:method,account_id:options[0]?.id||""}));}}><option value="cash">{t.cashMethod}</option><option value="bank">{t.bankMethod}</option><option value="check">{t.checkMethod}</option><option value="wallet">{t.walletMethod}</option></select></label>
     <label className="full">{t.settlementAccount}<PlaceholderSelect value={settlementDraft.account_id} required hint={t.settlementAccount} label={t.settlementAccount} onChange={e=>setSettlementDraft({...settlementDraft,account_id:e.target.value})}>{settlementAccountOptions.map(a=><option key={a.id} value={a.id}>{settlementDraft.payment_method==="cash"?(a as CashBox).account_code+" · "+(ar?(a as CashBox).name_ar:(a as CashBox).name_en):(a as BankAccount).bank_code+" · "+(ar?(a as BankAccount).bank_name_ar:(a as BankAccount).bank_name_en)+" · "+(a as BankAccount).account_name}</option>)}</PlaceholderSelect></label>
     <label>{t.settlementDate}<DateInput type="date" value={settlementDraft.date} onChange={e=>setSettlementDraft({...settlementDraft,date:e.target.value})} required/></label>
     <label>{t.reference}<input value={settlementDraft.reference} onChange={e=>setSettlementDraft({...settlementDraft,reference:e.target.value})}/></label>
     <label className="full">{t.notes}<textarea rows={2} value={settlementDraft.notes} onChange={e=>setSettlementDraft({...settlementDraft,notes:e.target.value})}/></label>
    </div>
    {error&&<div className="auth-message error">{error}</div>}{refundableAvailable(settlementReturn)<settlementRemaining(settlementReturn)-0.005&&<div className="notice"><span className="notice-dot"/>{ar?("المتاح للرد النقدي "+refundableAvailable(settlementReturn).toLocaleString("en-US",{maximumFractionDigits:2})+"\u00A0"+currencyLabel(settlementReturn.currency_code,ar)+" فقط (بقدر ما دُفع على الفاتورة الأصلية) — الباقي إشعار دائن يُقاصّ من مستحقات الطرف."):("Cash-refundable available is only "+refundableAvailable(settlementReturn).toLocaleString("en-US",{maximumFractionDigits:2})+"\u00A0"+currencyLabel(settlementReturn.currency_code,ar)+" (capped at what was paid on the original invoice) — the rest stays as an open credit against the party.")}</div>}{settlementAccountOptions.length===0&&<div className="notice"><span className="notice-dot"/>{t.noTreasuryAccounts}</div>}
    <div className="catalog-form-actions"><button type="button" className="catalog-button" onClick={()=>setSettlementModal(false)}>{t.closeWithoutSaving}</button><button type="submit" className="catalog-button primary" disabled={saving||!canSettle||!settlementAccountOptions.length||!settlementDraft.account_id||Number(settlementDraft.amount)<=0||Number(settlementDraft.amount)>settlementRemaining(settlementReturn)||Number(settlementDraft.amount)>refundableAvailable(settlementReturn)+0.005}>{saving?"…":t.settle}</button></div>
    </form></div></div>}
 {searchCameraOpen&&<BarcodeCameraScanner language={language} onDetected={code=>{setSearchCameraOpen(false);setReturnSearch(code);}} onClose={()=>setSearchCameraOpen(false)}/>}
  </section>;
}
