import { shortDocumentNumber, shortJournalNumber, currencyLabel, formatDate, originalNote } from "../../lib/format";
import { fmtMoneyTrimmed } from "../../lib/money";
import { Fragment, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useErpRealtimeRefresh } from "../../lib/realtime";
import { getOrLoadCached, invalidateQueryCache } from "../../lib/queryCache";
import { Plus, Search, ArrowDownLeft, ArrowUpRight, Check, Ban, Landmark, X, Printer, FileSpreadsheet, Stamp, Link2, Save, Pencil, BadgePercent } from "lucide-react";
import type { Language } from "../../i18n";
import { supabase } from "../../lib/supabase";
import { financialReports } from "../../lib/financialReports";
import { getErpScope, getDatabaseError, localDateString, fetchAllRows, fetchAllRpc, fetchRowsInChunks } from "../../lib/erp";
import { nextDocumentNumber } from "../../lib/documentNumber";
import DateRangeFilter from "../../components/DateRangeFilter";
import SearchSelect from "../../components/SearchSelect";
import PlaceholderSelect from "../../components/PlaceholderSelect";
import MoneyInput from "../../components/MoneyInput";
import ShareDocumentMenu from "../../components/ShareDocumentMenu";
import { printElementAsA4, shareDocumentFile, type ShareDocumentFormat } from "../../lib/pdf";
import { shareInvoiceDocument, type InvoiceDocumentData } from "../../lib/invoiceDocument";
import { companyDisplayName, getCachedBranding } from "../../lib/branding";
import { downloadExcelFile } from "../../lib/export";
import { fetchJournalSourceDetails, journalKindFromRow, journalSourceLabel, type JournalSourceDetail } from "../../lib/journalSource";
import FormNotes from "../../components/FormNotes";
import DateInput from "../../components/DateInput";
import { docStatusLabel, paymentMethodLabel, treasuryTypeLabel } from "../../lib/labels";
import { usePartyBalances, partyBalanceLabel } from "../../lib/partyBalances";
import { useCreateIntent } from "../../lib/createIntent";
import { confirmDiscard } from "../../lib/discardGuard";
import { useActionPermissions } from "../../lib/actionPermissions";
import { confirmOnTouch } from "../../lib/touchConfirm";
import { useImportedVouchers } from "./useImportedVouchers";


async function cachedValue<T>(key:string,loader:()=>Promise<T>,force=false,ttlMs?:number):Promise<{data:T|null;error:any|null}>{
 try{const data=await getOrLoadCached<T>(key,loader,{force,ttlMs});return {data,error:null};}catch(error){return {data:null,error};}
}
async function cachedRows<T>(query:any,key:string,force=false):Promise<{data:T[]|null;error:any|null}>{
 const data=await getOrLoadCached<T[]>(key,async()=>{const result=await fetchAllRows<T>(query);if(result.error)throw result.error;return result.data||[];},{force});
 return {data,error:null};
}

type CashBox={id:string;account_code:string;name_ar:string;name_en:string;currency_code:string;gl_account_id:string;is_active:boolean};
type BankAccount={id:string;bank_code:string;bank_name_ar:string;bank_name_en:string;account_name:string;account_number:string|null;iban:string|null;currency_code:string;gl_account_id:string;is_active:boolean};
type WalletAccount={id:string;wallet_code:string;provider_code:string;name_ar:string;name_en:string;currency_code:string;gl_account_id:string;legacy_bank_account_id:string|null;is_active:boolean};
type Party={id:string;party_code:string;name_ar:string;name_en:string|null;party_kind:string;phone:string|null};
type Currency={code:string;name_ar:string;name_en:string;decimal_places:number};
type Account={id:string;account_code:string;name_ar:string;name_en:string;account_type:string;allow_posting:boolean;is_active:boolean};
type Invoice={id:string;document_number:string;document_date:string;document_type:string;party_id:string;currency_code:string;exchange_rate:number;due_date:string|null;notes:string|null;total:number;reserved:number};
type Voucher={id:string;document_number:string;document_date:string;document_type:"receipt"|"payment"|"customer_refund"|"supplier_refund";party_id:string;payment_method:string;cash_box_id:string|null;bank_account_id:string|null;wallet_account_id:string|null;currency_code:string;exchange_rate:number;amount:number;discount_amount:number;bank_fees:number;bank_fees_account_id:string|null;reference_number:string|null;notes:string|null;status:string;journal_id:string|null;posted_at:string|null;production_order_id:string|null;subcontract_job_id:string|null;production_order_number?:string|null;subcontract_job_number?:string|null};
type CostOrder={id:string;kind:"production"|"subcontract";number:string;status:string;planned_quantity:number;productName:string;createdAt:string};
type Allocation={cash_document_id:string;invoice_document_id:string;allocated_amount:number};
type VoucherRow=Voucher&{imported?:boolean};
type VoucherAccountAllocation={id:string;cash_document_id:string;account_id:string;allocated_amount:number;memo:string|null};
type VoucherInvoiceMatchDraft={invoice_document_id:string;allocated_amount:string};
type VoucherAccountMatchDraft={account_id:string;allocated_amount:string;memo:string};
type VoucherMatchDraft={party_id:string;invoice_allocations:VoucherInvoiceMatchDraft[];account_allocations:VoucherAccountMatchDraft[];production_order_id:string;subcontract_job_id:string};
type TenderDraft={id:string;payment_method:""|"cash"|"bank"|"check"|"wallet";account_id:string;amount:string;reference_number:string;bank_fees:string};
type TenderRow={id:string;payment_method:string;cash_box_id:string|null;bank_account_id:string|null;wallet_account_id:string|null;currency_code:string;exchange_rate:number;amount:number;reference_number:string|null};
type Reconciliation={id:string;bank_account_id:string;statement_date:string;statement_opening_balance:number;statement_closing_balance:number;status:string;notes:string|null;book_closing_balance:number|null;reconciliation_difference:number|null};
type ReconciliationLine={id:string;reconciliation_id:string;cash_document_id:string|null;cash_transfer_id:string|null;transaction_date:string;description:string|null;statement_debit:number;statement_credit:number;matched:boolean;statement_reference:string|null};
type Transfer={id:string;transfer_number:string;transfer_date:string;source_type:string;source_cash_box_id:string|null;source_bank_account_id:string|null;source_wallet_account_id:string|null;destination_type:string;destination_cash_box_id:string|null;destination_bank_account_id:string|null;destination_wallet_account_id:string|null;currency_code:string;exchange_rate:number;amount:number;reference_number:string|null;notes:string|null;status:string;journal_id:string|null};
type Modal="voucher"|"cashBox"|"bank"|"wallet"|"recon"|"line"|"transfer"|null;
const words={
 ar:{title:"الحسابات النقدية والبنوك",subtitle:"سندات قبض وصرف مرتبطة بفواتير العملاء والموردين، مع أرصدة فعلية وقيود محاسبية.",cash:"النقدية",banks:"الحسابات البنكية",wallets:"المحافظ الإلكترونية",vouchers:"سندات القبض والصرف",reconciliation:"مطابقة البنك",transfers:"التحويلات الداخلية",addTransfer:"تحويل بين الخزائن والبنوك",openingBalance:"الرصيد الافتتاحي",recordOpening:"تسجيل رصيد افتتاحي",openingRecorded:"تم تسجيل الرصيد الافتتاحي",equityAccount:"حساب حقوق الملكية المقابل",source:"من حساب",destination:"إلى حساب",transferNumber:"رقم التحويل",addReceipt:"سند قبض",addPayment:"سند صرف",addCash:"إضافة خزينة",addBank:"إضافة حساب بنكي",addAccount:"إضافة حساب",addWallet:"إضافة محفظة إلكترونية",walletProvider:"مزود الخدمة",legacyBank:"الحساب البنكي المرتبط",walletNumber:"رقم المحفظة (اختياري)",code:"الكود",account:"الحساب",currency:"العملة",balance:"الرصيد الفعلي",number:"رقم السند",print:"طباعة / PDF",date:"التاريخ",type:"النوع",party:"الطرف",method:"طريقة الدفع",amount:"المبلغ",discount:"خصم عند السداد",discountAmount:"قيمة الخصم",totalDue:"إجمالي المستحق",netPaid:"الصافي المدفوع/المقبوض",discountInvoice:"الفاتورة المرتبطة بالخصم",discountNoInvoice:"بدون فاتورة — خصم على حساب الطرف",discountReason:"سبب الخصم",discountHint:"يُسجّل مع السند: يقلل مستحق الطرف/الفاتورة دون تغيير مبلغ النقدية، ويُرحّل على خصومات المبيعات أو المشتريات حسب نوع السند.",discountCostOrderHint:"خصم مرتبط بأمر تصنيع: المبلغ المدفوع بعد الخصم هو ما يُحمَّل على تكلفة الأمر، فينخفض المنتج النهائي بالخصم ولا يدخل في خصومات المشتريات.",discountSaved:"تم تسجيل الخصم وترحيل قيده المحاسبي.",discountRequired:"أدخل مبلغ خصم صحيحاً وسبباً واضحاً.",reference:"رقم مرجعي",status:"الحالة",receipt:"قبض",payment:"صرف",customerRefund:"رد نقدي لعميل",supplierRefund:"تحصيل رد مورد",returnCredit:"إشعار مردود",cashMethod:"نقدي",tenderSources:"مصادر التحصيل / السداد",addTender:"إضافة مصدر",removeTender:"حذف المصدر",tenderTotal:"إجمالي المصادر",mixed:"متعدد المصادر",bankMethod:"تحويل بنكي",checkMethod:"شيك",walletMethod:"محفظة إلكترونية",draft:"مسودة",approved:"معتمد",posted:"مرحل",cancelled:"ملغي",cashTotal:"إجمالي الأرصدة النقدية",bankTotal:"إجمالي أرصدة البنوك",vouchersCount:"إجمالي عدد السندات",actions:"الإجراءات",chooseParty:"اختر الطرف",chooseAccount:"اختر الحساب",partyOnlyInvoice:"طرف فقط بدون فاتورة (تسوية / دفعة مقدمة)",costOrder:"أمر التكلفة",costOrderHint:"احتساب المبلغ كتكلفة على أمر إنتاج أو أمر تصنيع",chooseCostOrder:"اختر أمر إنتاج أو أمر تصنيع",noCostOrder:"بدون ربط بأمر",costOrderExclusive:"لا يمكن الجمع بين أمر التكلفة وتوزيع الفواتير أو الحسابات.",chooseInvoice:"اختر الفاتورة",chooseMethod:"اختر طريقة الدفع",create:"حفظ كمسودة",approve:"اعتماد",post:"ترحيل",cancel:"إلغاء",refresh:"تحديث",required:"أكمل البيانات وتأكد من المبلغ والرصيد المستحق.",saved:"تم حفظ السند كمسودة.",approvedMsg:"تم اعتماد السند.",postedMsg:"تم ترحيل السند وإنشاء القيد المحاسبي وربطه به.",cancelledMsg:"تم إلغاء السند.",restore:"استعادة",restoredMsg:"تمت استعادة السند كمسودة.",noInvoices:"لا توجد فواتير مستحقة لهذا الطرف.",noCash:"لا توجد خزائن مهيأة.",noBanks:"لا توجد حسابات بنكية مهيأة.",noAccounts:"ابدأ بتهيئة دليل الحسابات من شاشة الحسابات العامة، ثم أضف الخزائن والحسابات البنكية.",noCurrency:"لا توجد عملات فعالة.",noVouchers:"لا توجد سندات مسجلة.",addRecon:"مطابقة جديدة",addLine:"إضافة حركة كشف",opening:"رصيد أول المدة",closing:"رصيد آخر المدة",description:"البيان",debit:"مدين",credit:"دائن",referenceLine:"مرجع الحركة",match:"مطابقة",matched:"مطابق",unmatched:"غير مطابق",selectVoucher:"اختر سنداً مرحلاً",complete:"إنهاء المطابقة",completed:"مكتملة",reconLines:"حركات الكشف",selectedRecon:"المطابقة المحددة",empty:"لا توجد بيانات.",search:"ابحث برقم السند أو الطرف أو البيان...",cashName:"اسم الخزينة",bankName:"اسم البنك",accountName:"اسم الحساب البنكي",accountNumber:"رقم الحساب",iban:"IBAN",glAccount:"حساب الأستاذ العام",invoice:"الفاتورة",outstanding:"المتبقي على الفاتورة",allocation:"المبلغ المحصل/المسدد",exchangeRate:"سعر الصرف",notes:"ملاحظات",save:"حفظ",saving:"جارٍ الحفظ...",readOnly:"صلاحية قراءة فقط؛ لا يمكن إنشاء أو تعديل السندات.",setupRequired:"تهيئة دليل الحسابات أولاً قبل إضافة خزينة أو بنك.",invalidGlAccount:"حساب الأستاذ المرتبط غير نشط أو غير قابل للترحيل؛ راجع ربط الخزينة أو البنك بدليل الحسابات.",journal:"القيد المحاسبي",paymentRef:"مرجع البنك/الشيك",bankFees:"الرسوم المصرفية",bankFeesHint:"رسوم يخصمها البنك أو المحفظة على التحويل: تُسجَّل مصروفاً مستقلاً (رسوم مصرفية 6130) ولا تغيّر مبلغ السند — يُخصم من المقبوض فعلياً في البنك، ويُضاف على المدفوع.",bankFeesTooHigh:"الرسوم المصرفية لا تتجاوز مبلغ المصدر البنكي.",reconEmpty:"أضف سطور كشف البنك، ثم طابق كل سطر مع سند قبض أو صرف أو تحويل مرحّل، وبعد اكتمال المطابقة أنهِ التسوية.",confirmCancel:"هل تريد إلغاء هذا السند؟",amountBase:"القيمة بالعملة الأساسية",bankStatement:"كشف البنك"},
 en:{title:"Cash and Bank Accounts",subtitle:"Receipts and payments allocated to customer and supplier invoices, with live balances and linked journals.",cash:"Cash",banks:"Bank Accounts",wallets:"E-Wallets",vouchers:"Receipts & Payments",reconciliation:"Bank Reconciliation",transfers:"Internal Transfers",addTransfer:"Transfer Between Accounts",openingBalance:"Opening Balance",recordOpening:"Record Opening Balance",openingRecorded:"Opening balance recorded",equityAccount:"Equity Counter Account",source:"From Account",destination:"To Account",transferNumber:"Transfer No.",addReceipt:"Receipt Voucher",addPayment:"Payment Voucher",addCash:"Add Cash Box",addBank:"Add Bank Account",addAccount:"Add Account",addWallet:"Add E-Wallet",walletProvider:"Provider",legacyBank:"Linked Bank Account",walletNumber:"Wallet Number (optional)",code:"Code",account:"Account",currency:"Currency",balance:"Live Balance",number:"Voucher No.",print:"Print / PDF",date:"Date",type:"Type",party:"Party",method:"Payment Method",amount:"Amount",discount:"Settlement discount",discountAmount:"Discount amount",totalDue:"Total due",netPaid:"Net paid / received",discountInvoice:"Invoice settled by the discount",discountNoInvoice:"No invoice — discount on the party account",discountReason:"Discount reason",discountHint:"Recorded with the voucher: it reduces the party/invoice balance without changing cash, and posts to sales or purchase discounts by voucher type.",discountCostOrderHint:"Cost-order discount: the net paid amount is what capitalizes into the order cost, so the finished product cost drops by the discount; it is not a purchase discount.",discountSaved:"The discount and its accounting journal were posted.",discountRequired:"Enter a valid discount amount and a clear reason.",reference:"Reference",status:"Status",receipt:"Receipt",payment:"Payment",customerRefund:"Customer Refund",supplierRefund:"Supplier Refund Collection",returnCredit:"Return Credit Note",cashMethod:"Cash",tenderSources:"Payment Sources",addTender:"Add Source",removeTender:"Remove Source",tenderTotal:"Tender Total",mixed:"Mixed Sources",bankMethod:"Bank Transfer",checkMethod:"Cheque",walletMethod:"E-wallet",draft:"Draft",approved:"Approved",posted:"Posted",cancelled:"Cancelled",cashTotal:"Total Cash Balances",bankTotal:"Total Bank Balance",vouchersCount:"Total Vouchers",actions:"Actions",chooseParty:"Select party",chooseAccount:"Select account",partyOnlyInvoice:"Party only, no invoice (settlement / advance)",costOrder:"Cost order",costOrderHint:"Capitalize the amount as a cost on a production order or manufacturing order",chooseCostOrder:"Select a production order or manufacturing order",noCostOrder:"No order link",costOrderExclusive:"A cost order cannot be combined with invoice or ledger allocations.",chooseInvoice:"Select invoice",chooseMethod:"Select payment method",create:"Save Draft",approve:"Approve",post:"Post",cancel:"Cancel",refresh:"Refresh",required:"Complete the details and verify the amount and outstanding balance.",saved:"Voucher saved as draft.",approvedMsg:"Voucher approved.",postedMsg:"Voucher posted and its accounting journal linked.",cancelledMsg:"Voucher cancelled.",restore:"Restore",restoredMsg:"Voucher restored as draft.",noInvoices:"No outstanding invoices for this party.",noCash:"No cash boxes configured.",noBanks:"No bank accounts configured.",noAccounts:"Set up the chart of accounts in General Ledger first, then add cash boxes and bank accounts.",noCurrency:"No active currencies found.",noVouchers:"No vouchers recorded.",addRecon:"New Reconciliation",addLine:"Add Statement Line",opening:"Opening Balance",closing:"Closing Balance",description:"Description",debit:"Debit",credit:"Credit",referenceLine:"Statement Reference",match:"Match",matched:"Matched",unmatched:"Unmatched",selectVoucher:"Select posted voucher",complete:"Complete Reconciliation",completed:"Completed",reconLines:"Statement Lines",selectedRecon:"Selected Reconciliation",empty:"No records found.",search:"Search voucher number, party or description...",cashName:"Cash Box Name",bankName:"Bank Name",accountName:"Bank Account Name",accountNumber:"Account Number",iban:"IBAN",glAccount:"General Ledger Account",invoice:"Invoice",outstanding:"Invoice Outstanding",allocation:"Allocated Amount",exchangeRate:"Exchange Rate",notes:"Notes",save:"Save",saving:"Saving...",readOnly:"Read-only access; you cannot create or change vouchers.",setupRequired:"Set up the chart of accounts before adding cash boxes or banks.",invalidGlAccount:"The linked GL account is inactive or non-posting. Review the cash/bank account mapping.",journal:"Journal Entry",paymentRef:"Bank/Cheque Reference",bankFees:"Bank Fees",bankFeesHint:"Fees the bank or e-wallet charges on the transfer: recorded as a separate expense (bank charges 6130) without changing the voucher amount — deducted from what the bank actually received, added to what it actually paid.",bankFeesTooHigh:"Bank fees cannot exceed the bank source amount.",amountBase:"Base Currency Value",bankStatement:"Bank Statement",reconEmpty:"Add bank statement lines, match each line to a posted receipt, payment or transfer, then complete the reconciliation."}
};
export default function TreasuryPage({language,canWrite=false,canSetup=false,vouchersOnly=false,initialVoucherSide="receipt",initialVoucherId="",onVoucherOpened,onOpenVouchers,isActive=true}:{language:Language;canWrite?:boolean;canSetup?:boolean;vouchersOnly?:boolean;initialVoucherSide?:"receipt"|"payment";initialVoucherId?:string;onVoucherOpened?:()=>void;onOpenVouchers?:()=>void;isActive?:boolean}){
 const ar=language==="ar",t=words[language],db=supabase as any;
 const perms=useActionPermissions();
 const treasuryLocked=!canWrite||!perms.can("treasury.manage");
 const treasuryLockedHint=ar?"لا تملك صلاحية إدارة الخزينة — تواصل مع مدير النظام":"You do not have the treasury-manage permission";
 const [tab,setTab]=useState<"cash"|"banks"|"wallets"|"vouchers"|"transfers"|"reconciliation">(vouchersOnly?"vouchers":"wallets");
 const [sortState,setSortState]=useState<{key:string;direction:"asc"|"desc"}>({key:"",direction:"asc"});
 const [cashBoxes,setCashBoxes]=useState<CashBox[]>([]),[banks,setBanks]=useState<BankAccount[]>([]),[wallets,setWallets]=useState<WalletAccount[]>([]),[vouchers,setVouchers]=useState<Voucher[]>([]),[transfers,setTransfers]=useState<Transfer[]>([]),[selectedVoucher,setSelectedVoucher]=useState<Voucher|null>(null),[selectedTransfer,setSelectedTransfer]=useState<Transfer|null>(null),[selectedTenders,setSelectedTenders]=useState<TenderRow[]>([]);const [journalNumbers,setJournalNumbers]=useState<Map<string,string>>(new Map());
 const [journalLines,setJournalLines]=useState<any[]>([]),[journalLinesJournalId,setJournalLinesJournalId]=useState(""),[journalLinesLoading,setJournalLinesLoading]=useState(false);
 const [acctStmt,setAcctStmt]=useState<{kind:"cash"|"bank"|"wallet";id:string;glAccountId:string;code:string;name:string;currency:string}|null>(null),[acctStmtRows,setAcctStmtRows]=useState<any[]>([]),[acctStmtLoading,setAcctStmtLoading]=useState(false),[acctStmtError,setAcctStmtError]=useState("");
 const [acctStmtSources,setAcctStmtSources]=useState<Map<string,JournalSourceDetail>>(new Map()),[journalSourceDetail,setJournalSourceDetail]=useState<JournalSourceDetail|null>(null);
 const [acctOpeningBase,setAcctOpeningBase]=useState(0);
 const acctStmtRangeKeyRef=useRef("");
 const [acctRange,setAcctRange]=useState({from:"",to:""}),[acctDir,setAcctDir]=useState<"all"|"debit"|"credit">("all"),[acctSearch,setAcctSearch]=useState(""),[acctFilterKey,setAcctFilterKey]=useState(0);
 const [acctSort,setAcctSort]=useState<{key:"date"|"journal"|"description"|"type"|"party"|"debit"|"credit"|"balance";dir:"asc"|"desc"}>({key:"date",dir:"desc"});
 const acctStmtRequestRef=useRef(0);
 useEffect(()=>{const ids=[...new Set([...vouchers.map(v=>v.journal_id),...transfers.map(v=>v.journal_id)].filter(Boolean) as string[])].filter(id=>!journalNumbers.has(id));if(!ids.length||!supabase)return;let cancelled=false;(async()=>{const r=await fetchRowsInChunks<any>((chunk)=>(supabase as any).from("journals").select("id,journal_number").in("id",chunk),ids);if(cancelled||r.error)return;setJournalNumbers(prev=>{const next=new Map(prev);for(const x of (r.data||[]) as any[])next.set(x.id,x.journal_number);return next;});})();return ()=>{cancelled=true;};},[vouchers,transfers]);
 const [voucherCount,setVoucherCount]=useState(0),[voucherListCount,setVoucherListCount]=useState(0),[voucherPage,setVoucherPage]=useState(0),[transferListCount,setTransferListCount]=useState(0),[transferPage,setTransferPage]=useState(0);
 const voucherPageSize=50;
 const voucherRegisterFields="id,document_number,document_date,document_type,party_id,payment_method,cash_box_id,bank_account_id,wallet_account_id,currency_code,exchange_rate,amount,bank_fees,bank_fees_account_id,discount_amount,reference_number,notes,status,journal_id,posted_at,production_order_id,subcontract_job_id,production_order_number,subcontract_job_number";
 const voucherPdfRef=useRef<HTMLDivElement>(null);
 const [pdfBusy,setPdfBusy]=useState(false);
 const [companyLogoUrl,setCompanyLogoUrl]=useState("");
 const [parties,setParties]=useState<Party[]>([]),[currencies,setCurrencies]=useState<Currency[]>([]),[accounts,setAccounts]=useState<Account[]>([]);
 const partyBalances=usePartyBalances(isActive);
 const [invoices,setInvoices]=useState<Invoice[]>([]),[allocations,setAllocations]=useState<Allocation[]>([]),[voucherAccountAllocations,setVoucherAccountAllocations]=useState<VoucherAccountAllocation[]>([]);
 const [treasuryTotals,setTreasuryTotals]=useState({cash:0,bank:0,wallets:0});
 const [balances,setBalances]=useState<{account_id:string;balance_base:number;balance_currency:number}[]>([]),[baseCurrency,setBaseCurrency]=useState("EGP");
 const [reconciliations,setReconciliations]=useState<Reconciliation[]>([]),[reconciliationLines,setReconciliationLines]=useState<ReconciliationLine[]>([]),[openingBalances,setOpeningBalances]=useState<{cash_box_id:string|null;bank_account_id:string|null;journal_id:string}[]>([]);
 const [selectedReconId,setSelectedReconId]=useState(""),[matching,setMatching]=useState<Record<string,string>>({});
 const [reconRefreshKey,setReconRefreshKey]=useState(0);
 const [reconDraft,setReconDraft]=useState({bank_account_id:"",statement_date:localDateString(),opening:"",closing:"",notes:""});
 const [lineDraft,setLineDraft]=useState({date:localDateString(),description:"",debit:"",credit:"",reference:""});
 const [transferDraft,setTransferDraft]=useState({source_type:"",source_id:"",destination_type:"",destination_id:"",currency_code:"",exchange_rate:"",amount:"",date:localDateString(),reference:"",notes:""});
 const [query,setQuery]=useState(""),[dateRange,setDateRange]=useState({from:"",to:""}),[loading,setLoading]=useState(true),[saving,setSaving]=useState(false),[modal,setModal]=useState<Modal>(null);
 const [kind,setKind]=useState<"receipt"|"payment">("receipt"),[error,setError]=useState(""),[notice,setNotice]=useState("");
 const [voucherSide,setVoucherSide]=useState<"receipt"|"payment">(initialVoucherSide);
 const partyRefreshAtRef=useRef(0);
 const voucherMatchRequestRef=useRef(0);
 useEffect(()=>{setVoucherSide(initialVoucherSide);},[initialVoucherSide]);
 const [draft,setDraft]=useState({party_id:"",invoice_id:"",cost_order_id:"",payment_method:"",account_id:"",currency_code:"",exchange_rate:"",amount:"",discount:"",bank_fees:"",document_date:localDateString(),reference_number:"",notes:""});
 const [expenseMode,setExpenseMode]=useState(false);
 const [costOrderMode,setCostOrderMode]=useState(false);
 const [costOrders,setCostOrders]=useState<CostOrder[]>([]);
 const [expenseAllocations,setExpenseAllocations]=useState<{id:string;account_id:string;amount:string;memo:string}[]>([{id:"",account_id:"",amount:"",memo:""}]);
 const [cashDraft,setCashDraft]=useState({account_code:"",name_ar:"",name_en:"",currency_code:"",gl_account_id:""});
 const [bankDraft,setBankDraft]=useState({bank_code:"",bank_name_ar:"",bank_name_en:"",account_name:"",account_number:"",iban:"",currency_code:"",gl_account_id:""});
 const [walletDraft,setWalletDraft]=useState({wallet_code:"",provider_code:"",name_ar:"",name_en:"",wallet_number:"",currency_code:"",gl_account_id:"",legacy_bank_account_id:""});
 const [,setActiveVoucher]=useState("");
 const [voucherMatchDraft,setVoucherMatchDraft]=useState<VoucherMatchDraft>({party_id:"",invoice_allocations:[],account_allocations:[],production_order_id:"",subcontract_job_id:""});
 const [voucherMatchSaving,setVoucherMatchSaving]=useState(false),[voucherMatchDirty,setVoucherMatchDirty]=useState(false);
 const [tenders,setTenders]=useState<TenderDraft[]>([]);
 const [voucherEditSaving,setVoucherEditSaving]=useState(false),[voucherEditDraft,setVoucherEditDraft]=useState({document_date:"",amount:"",bank_fees:"",reference_number:"",notes:"",party_id:"",cash_box_id:"",bank_account_id:"",wallet_account_id:"",reason:""});const [transferEditSaving,setTransferEditSaving]=useState(false),[transferEditDraft,setTransferEditDraft]=useState({transfer_date:"",amount:"",reference_number:"",notes:"",source_id:"",destination_id:"",reason:""});
 const [voucherEditing,setVoucherEditing]=useState(false),[transferEditing,setTransferEditing]=useState(false);
 const [discountOpen,setDiscountOpen]=useState(false),[discountSaving,setDiscountSaving]=useState(false);
 const [discountDraft,setDiscountDraft]=useState({amount:"",invoice_id:"",reason:""});

 function voucherSortColumn(){
  const sortColumns:Record<string,string>={"voucher:number":"document_number","voucher:date":"document_date","voucher:type":"document_type","voucher:party":ar?"party_name_ar":"party_name_en","voucher:invoice":"document_number","voucher:method":"payment_method","voucher:amount":"amount","voucher:status":"status","voucher:journal":"journal_id","voucher:notes":"notes"};
  return sortColumns[sortState.key]||"document_date";
 }
 function voucherSortAscending(){return sortState.key.startsWith("voucher:")&&sortState.direction==="asc";}
 function buildVoucherRegisterQuery(branchId:string,selectFields:string,head=false){
  let q=db.from("cash_voucher_register").select(selectFields,{count:"exact",head}).eq("branch_id",branchId);
  if(vouchersOnly)q=q.in("document_type",voucherSide==="receipt"?["receipt","supplier_refund"]:["payment","customer_refund"]);
  if(query.trim())q=q.ilike("search_text","%"+query.trim()+"%");
  if(dateRange.from)q=q.gte("document_date",dateRange.from);
  if(dateRange.to)q=q.lte("document_date",dateRange.to);
  return q.order(voucherSortColumn(),{ascending:voucherSortAscending(),nullsFirst:false}).order("document_date",{ascending:false}).order("document_number",{ascending:false});
 }
 async function loadVoucherRegisterPage(scope:{branchId:string}){
  const types=vouchersOnly?(voucherSide==="receipt"?["receipt","supplier_refund"]:["payment","customer_refund"]):null;
  // The vouchers screen merges Manager-imported journals into the same list, so it
  // needs the whole filtered set (the import has no server-side paging) and then
  // paginates the merged list itself.
  if(vouchersOnly){
   const all=await fetchAllRows<any>(buildVoucherRegisterQuery(scope.branchId,voucherRegisterFields));
   return{data:(all.data||[]) as Voucher[],error:all.error,count:(all.data||[]).length};
  }
  try{
   const rpc=await db.rpc("cash_voucher_register_page",{
    p_branch_id:scope.branchId,
    p_document_types:types,
    p_search:query.trim()||null,
    p_from:dateRange.from||null,
    p_to:dateRange.to||null,
    p_sort_column:voucherSortColumn(),
    p_sort_direction:voucherSortAscending()?"asc":"desc",
    p_limit:voucherPageSize,
    p_offset:voucherPage*voucherPageSize
   });
   if(!rpc.error){const rows=(rpc.data||[]) as Voucher[];return{data:rows,error:null,count:rows.length?Number((rows[0] as any).total_count||0):0};}
  }catch{}
  const fallback=await buildVoucherRegisterQuery(scope.branchId,voucherRegisterFields).range(voucherPage*voucherPageSize,(voucherPage+1)*voucherPageSize-1);
  return{data:(fallback.data||[]) as Voucher[],error:fallback.error,count:fallback.count||0};
 }
 function buildTransferRegisterQuery(branchId:string,selectFields:string,head=false){
  let q=db.from("cash_transfer_register").select(selectFields,{count:"exact",head}).eq("branch_id",branchId);
  if(query.trim())q=q.ilike("search_text","%"+query.trim()+"%");
  if(dateRange.from)q=q.gte("transfer_date",dateRange.from);
  if(dateRange.to)q=q.lte("transfer_date",dateRange.to);
  const sortColumns:Record<string,string>={"transfer:number":"transfer_number","transfer:date":"transfer_date","transfer:source":ar?"source_name_ar":"source_name_en","transfer:destination":ar?"destination_name_ar":"destination_name_en","transfer:amount":"amount","transfer:status":"status","transfer:journal":"journal_id"};
  const hasTransferSort=Boolean(sortColumns[sortState.key]);
  const sortColumn=sortColumns[sortState.key]||"transfer_date";
  const ascending=hasTransferSort?sortState.direction==="asc":false;
  return q.order(sortColumn,{ascending,nullsFirst:false}).order("id",{ascending:true});
 }
 function sortableTh(label:string,key:string){return <th key={key}><button type="button" className={`table-sort-trigger${sortState.key===key?" active":""}`} onClick={()=>setSortState(v=>v.key!==key?{key,direction:"desc"}:v.direction==="desc"?{key,direction:"asc"}:{key:"",direction:"asc"})} aria-label={`${label}: ${sortState.key===key?(sortState.direction==="asc"?"ascending":"descending"):"sort"}`}>{label}</button></th>;}
 function sortTableRows<T>(rows:T[],getters:Record<string,(row:T)=>unknown>):T[]{
  const getter=getters[sortState.key];if(!getter)return rows;
  return [...rows].sort((a,b)=>{const x=getter(a),y=getter(b);const cmp=typeof x==="number"&&typeof y==="number"?x-y:String(x??"").localeCompare(String(y??""),ar?"ar":"en",{numeric:true,sensitivity:"base"});return sortState.direction==="asc"?cmp:-cmp;});
 }
 // Parties + posted invoices are needed by the voucher form and the match panel
 // regardless of the active treasury tab (the receipt/payment buttons live in
 // the shared toolbar). Load them once per scope, then reuse the query cache.
 async function loadVoucherReferences(scope:{organizationId:string;branchId:string},referenceKey:string,force=false){
  // Parties are needed immediately by the voucher picker. Load this compact
  // list independently from the much heavier invoice/return enrichment chain.
  const partyPromise=cachedRows<Party>(db.from("parties").select("id,party_code,name_ar,name_en,party_kind,phone").eq("organization_id",scope.organizationId).eq("is_active",true).order("party_code"),referenceKey+"parties",force);
  const matchingRequest=++voucherMatchRequestRef.current;
  const matchingWork=(async()=>{
   const [settlementResult,reservationResult]=await Promise.all([
    (async()=>{try{const rows=await getOrLoadCached<any[]>(referenceKey+"open-invoices",async()=>{const all:any[]=[];let offset=0;while(true){const r=await financialReports.treasuryPickerDisplay({p_branch_id:scope.branchId,p_open_only:true,p_limit:1000,p_offset:offset});if(r.error)throw r.error;const page=r.data||[];all.push(...page);if(page.length<1000)break;offset+=1000;}return all;},{force});return{data:rows,error:null};}catch(error){return{data:null,error};}})(),
    cachedRows<any>(db.from("cash_invoice_allocation_reservations").select("invoice_document_id,reserved_amount").eq("branch_id",scope.branchId),referenceKey+"reservations",force)
   ]);
   for(const r of [settlementResult,reservationResult])if(r.error)throw r.error;
  const settlementRows=(settlementResult.data||[]) as any[];
  // Display universe also includes invoices that already carry allocations
  // (reserved amounts), even when fully settled, so allocation rows and the
  // voucher match panel keep their invoice number/total instead of "—".
  const reservedInvoiceIds=[...new Set(((reservationResult.data||[]) as any[]).map((x:any)=>x.invoice_document_id).filter(Boolean))];
  const reservedSettlement=await (async()=>{const rows:any[]=[];for(let i=0;i<reservedInvoiceIds.length;i+=200){const r=await financialReports.treasuryPickerDisplay({p_branch_id:scope.branchId,p_invoice_ids:reservedInvoiceIds.slice(i,i+200)});if(r.error)return{data:null,error:r.error};rows.push(...(r.data||[]));}return{data:rows,error:null};})() as any;
  if(reservedSettlement.error)throw reservedSettlement.error;
  const settlementById=new Map<string,any>();
  for(const row of [...settlementRows,...((reservedSettlement.data||[]) as any[])])if(!settlementById.has(row.invoice_document_id))settlementById.set(row.invoice_document_id,row);
  const allSettlementRows=[...settlementById.values()],invoiceIds=allSettlementRows.map(x=>x.invoice_document_id);
  const docResult=invoiceIds.length?await fetchRowsInChunks<any>((chunk)=>db.from("documents").select("id,document_number,exchange_rate,notes").in("id",chunk),invoiceIds):{data:[],error:null} as any;
  if(docResult.error)throw docResult.error;
  const docById=new Map<string,any>(((docResult.data||[]) as any[]).map(x=>[x.id,x]));
  const reservedByInvoice=new Map<string,number>();
  for(const row of (reservationResult.data||[]) as any[])reservedByInvoice.set(row.invoice_document_id,Number(row.reserved_amount||0));
  if(matchingRequest!==voucherMatchRequestRef.current)return;
  setInvoices(allSettlementRows.map((x:any)=>{const doc=docById.get(x.invoice_document_id);return {...x,id:x.invoice_document_id,document_number:doc?.document_number||"",exchange_rate:Number(doc?.exchange_rate||1),notes:doc?.notes??null,total:Number(x.collectible_total||0),reserved:reservedByInvoice.get(x.invoice_document_id)||0};}).filter((x:any)=>x.document_number));
 
  })();
  // Attach a handler immediately: matching data is supplementary and loads in
  // the background; a failure must not block the screen or become unhandled.
  void matchingWork.catch(error=>{if(matchingRequest===voucherMatchRequestRef.current)setError(getDatabaseError(error,language));});
  const partyResult=await partyPromise;
  if(partyResult.error)throw partyResult.error;
  setParties((partyResult.data||[]) as Party[]);
  partyRefreshAtRef.current=Date.now();
 }
 async function load(force=false){
  if(!db){setError(ar?"اتصال قاعدة البيانات غير مهيأ. تحقق من إعدادات الاتصال ثم حاول مرة أخرى.":"Database connection is not configured. Check the connection settings and try again.");setLoading(false);return;}
  setLoading(true);setError("");
  try{
   const scope=await getErpScope();
   const referenceKey=`treasury-reference:${scope.userId}:${scope.organizationId}:${scope.branchId}:`;
   // Shared, compact reference data required by every treasury tab.
   const [cash,banksResult,walletResult,currencyResult,accountResult,balanceResult,organizationResult,voucherCountResult,displayResult]=await Promise.all([
    cachedRows<CashBox>(db.from("cash_boxes").select("id,account_code,name_ar,name_en,currency_code,gl_account_id,is_active").eq("branch_id",scope.branchId).order("account_code"),referenceKey+"cash-boxes",force),
    cachedRows<BankAccount>(db.from("bank_accounts").select("id,bank_code,bank_name_ar,bank_name_en,account_name,account_number,iban,currency_code,gl_account_id,is_active").eq("branch_id",scope.branchId).is("wallet_account_id",null).order("bank_code"),referenceKey+"bank-accounts",force),
    cachedRows<WalletAccount>(db.from("wallet_accounts").select("id,wallet_code,provider_code,name_ar,name_en,currency_code,gl_account_id,legacy_bank_account_id,is_active").eq("branch_id",scope.branchId).order("wallet_code"),referenceKey+"wallet-accounts",force),
    cachedRows<Currency>(db.from("currencies").select("code,name_ar,name_en,decimal_places").eq("is_active",true).order("code"),referenceKey+"currencies",force),
    cachedRows<Account>(db.from("chart_of_accounts").select("id,account_code,name_ar,name_en,account_type,allow_posting,is_active").eq("organization_id",scope.organizationId).eq("is_active",true).eq("allow_posting",true).order("account_code"),referenceKey+"chart-of-accounts",force),
    cachedValue<any[]>(referenceKey+"balances",async()=>{const r=await financialReports.treasuryBalances(scope.branchId);if(r.error)throw r.error;return r.data||[];},force,60_000),
    cachedValue<{base_currency?:string|null;logo_path?:string|null}>(referenceKey+"organization",async()=>{const r=await db.from("organizations").select("base_currency,logo_path").eq("id",scope.organizationId).maybeSingle();if(r.error)throw r.error;return r.data;},force),
    cachedValue<number>(referenceKey+"voucher-count",async()=>{const r=await db.from("cash_documents").select("id",{count:"exact",head:true}).eq("branch_id",scope.branchId);if(r.error)throw r.error;return r.count||0;},force,60_000),
    cachedValue<any>(referenceKey+"display",async()=>{const r=await financialReports.treasuryDisplay(scope.branchId);if(r.error)throw r.error;return r.data?.[0]||{};},force,60_000)
   ]);
   for(const r of [cash,banksResult,walletResult,currencyResult,accountResult,balanceResult,organizationResult,voucherCountResult,displayResult])if(r.error)throw r.error;
   const cashRows=(cash.data||[]) as CashBox[];
   const bankRows=(banksResult.data||[]) as BankAccount[];
   const walletRows=(walletResult.data||[]) as WalletAccount[];
   const currencyRows=(currencyResult.data||[]) as Currency[];
   const accountRows=(accountResult.data||[]) as Account[];
   setCashBoxes(cashRows);setBanks(bankRows);setWallets(walletRows);setCurrencies(currencyRows);setAccounts(accountRows);
   setTreasuryTotals({cash:Number(displayResult.data?.cash||0),bank:Number(displayResult.data?.bank||0),wallets:Number(displayResult.data?.wallets||0)});
   setBalances((balanceResult.data||[]) as any[]);setBaseCurrency(organizationResult.data?.base_currency||"EGP");
   setVoucherCount(Number(voucherCountResult.data||0));
   setCompanyLogoUrl(organizationResult.data?.logo_path?db.storage.from("ms-factory-branding").getPublicUrl(organizationResult.data.logo_path).data.publicUrl:"");

   // No preset selections: cash/bank/transfer forms stay empty until the user picks.
   
   
   

   // Reference data for the always-visible receipt/payment actions.
   await loadVoucherReferences(scope,referenceKey,force);
   // Cost-order picker: production/subcontract lists are permission-gated by
   // RLS, so an unauthorized list is simply unavailable instead of failing the
   // whole treasury page. Each order type is isolated on its own.
   void cachedValue<CostOrder[]>(referenceKey+"cost-orders",async()=>{
    const [prod,sub]=await Promise.all([
     (async():Promise<(CostOrder&{productId:string|null})[]>=>{try{const r=await fetchAllRows<any>(db.from("production_orders").select("id,order_number,planned_quantity,status,product_id,created_at").eq("organization_id",scope.organizationId).eq("branch_id",scope.branchId).in("status",["in_progress","ready_to_receive","completed"]).order("created_at",{ascending:false}));if(r.error)throw r.error;return ((r.data||[]) as any[]).map(x=>({id:x.id,kind:"production" as const,number:x.order_number,status:x.status,planned_quantity:Number(x.planned_quantity),productId:x.product_id as string|null,productName:"",createdAt:x.created_at||""}));}catch{return [];}})(),
     (async():Promise<(CostOrder&{productId:string|null})[]>=>{try{const r=await fetchAllRows<any>(db.from("subcontract_jobs").select("id,job_number,planned_quantity,status,product_id,created_at").eq("organization_id",scope.organizationId).eq("branch_id",scope.branchId).in("status",["in_progress","ready_to_receive","completed"]).order("created_at",{ascending:false}));if(r.error)throw r.error;return ((r.data||[]) as any[]).map(x=>({id:x.id,kind:"subcontract" as const,number:x.job_number,status:x.status,planned_quantity:Number(x.planned_quantity),productId:x.product_id as string|null,productName:"",createdAt:x.created_at||""}));}catch{return [];}})()
    ]);
    // The picker reads as "code — finished product", newest order first, so a
    // payment can be aimed at the right order without memorising codes.
    const productIds=[...new Set([...prod,...sub].map(order=>(order as {productId?:string|null}).productId).filter(Boolean))] as string[];
    const names=new Map<string,string>();
    if(productIds.length){try{const products=await fetchRowsInChunks<any>((chunk)=>db.from("products").select("id,name_ar,name_en").in("id",chunk),productIds);for(const product of ((products.data||[]) as any[]))names.set(product.id,language==="ar"?product.name_ar:(product.name_en||product.name_ar));}catch{/* names are cosmetic */}}
    const withNames=[...prod,...sub].map(({productId,...order})=>({...order,productName:names.get(productId||"")||""}));
    return withNames.sort((a,b)=>(b.createdAt||"").localeCompare(a.createdAt||"")||b.number.localeCompare(a.number));
   },force).then(result=>{if(!result.error)setCostOrders(result.data||[]);}).catch(()=>undefined);

   // Load only the active tab's working set; the rest remains cached in state.
   if(tab==="cash"||tab==="banks"){
    const openingResult=await fetchAllRows(db.from("treasury_opening_balances").select("cash_box_id,bank_account_id,journal_id").eq("branch_id",scope.branchId));
    if(openingResult.error)throw openingResult.error;
    setOpeningBalances((openingResult.data||[]) as {cash_box_id:string|null;bank_account_id:string|null;journal_id:string}[]);
   }

   if(tab==="vouchers"){
    const voucherResult=await loadVoucherRegisterPage(scope);
    if(voucherResult.error)throw voucherResult.error;
    const voucherRows=(voucherResult.data||[]) as Voucher[],voucherIds=voucherRows.map(v=>v.id);
    setVouchers(voucherRows);setVoucherListCount(voucherResult.count||0);
    const [allocationResult,accountAllocationResult]=await Promise.all([
     voucherIds.length?fetchRowsInChunks<any>((chunk)=>db.from("cash_document_allocations").select("cash_document_id,invoice_document_id,allocated_amount").in("cash_document_id",chunk),voucherIds):{data:[],error:null},
     voucherIds.length?fetchRowsInChunks<any>((chunk)=>db.from("cash_document_account_allocations").select("id,cash_document_id,account_id,allocated_amount,memo").in("cash_document_id",chunk),voucherIds):{data:[],error:null}
    ]);
    for(const r of [allocationResult,accountAllocationResult])if(r.error)throw r.error;
    setAllocations((allocationResult.data||[]) as Allocation[]);
    setVoucherAccountAllocations((accountAllocationResult.data||[]) as VoucherAccountAllocation[]);
   }

   if(tab==="transfers"){
    const transferResult=await buildTransferRegisterQuery(scope.branchId,"id,transfer_number,transfer_date,source_type,source_cash_box_id,source_bank_account_id,source_wallet_account_id,destination_type,destination_cash_box_id,destination_bank_account_id,destination_wallet_account_id,currency_code,exchange_rate,amount,reference_number,notes,status,journal_id,source_name_ar,source_name_en,destination_name_ar,destination_name_en").range(transferPage*voucherPageSize,(transferPage+1)*voucherPageSize-1);
    if(transferResult.error)throw transferResult.error;
    setTransfers((transferResult.data||[]) as Transfer[]);setTransferListCount(transferResult.count||0);
   }

   if(tab==="reconciliation"){
    const bankIds=bankRows.map(x=>x.id);
    const reconResult=bankIds.length?await fetchAllRows(db.from("bank_reconciliations").select("id,bank_account_id,statement_date,statement_opening_balance,statement_closing_balance,status,notes,book_closing_balance,reconciliation_difference").in("bank_account_id",bankIds).order("statement_date",{ascending:false})):{data:[],error:null};
    if(reconResult.error)throw reconResult.error;
    setReconciliations((reconResult.data||[]) as Reconciliation[]);
    setSelectedReconId(v=>(reconResult.data||[]).some((x:Reconciliation)=>x.id===v)?v:((reconResult.data||[])[0]?.id||""));
    setReconRefreshKey(v=>v+1);
    setReconciliationLines([]);
    setVouchers([]);
    setTransfers([]);
   }
  }catch(e){setError(getDatabaseError(e,language));}finally{setLoading(false);}
 }
 useErpRealtimeRefresh(() => { invalidateQueryCache("treasury-reference:"); if(isActive)void load(true); }, ["cash_documents","cash_transfers","journals","documents","bank_accounts","cash_boxes","wallet_accounts","parties","currencies","chart_of_accounts","production_orders","subcontract_jobs","production_cost_entries","subcontract_job_costs"], isActive);
 useEffect(()=>{setVoucherPage(0);setTransferPage(0);},[query,dateRange.from,dateRange.to,sortState.key,sortState.direction,voucherSide]);
 useEffect(()=>{const timer=window.setTimeout(()=>{if(isActive)void load();},250);return()=>window.clearTimeout(timer);},[language,tab,query,dateRange.from,dateRange.to,voucherPage,transferPage,sortState.key,sortState.direction,voucherSide,isActive]);
 const partyName=(id:string)=>{const p=parties.find(x=>x.id===id);return p?(ar?p.name_ar:(p.name_en||p.name_ar)):"—";};
 const costOrderLabel=(poId:string|null|undefined,sjId:string|null|undefined,poNumber?:string|null,sjNumber?:string|null)=>{
  const o=costOrders.find(x=>(poId&&x.kind==="production"&&x.id===poId)||(sjId&&x.kind==="subcontract"&&x.id===sjId));
  if(o)return (o.kind==="production"?(ar?"أمر إنتاج: ":"Production order: "):(ar?"أمر تصنيع: ":"Manufacturing order: "))+o.number;
  if(poId)return (ar?"أمر إنتاج: ":"Production order: ")+(poNumber||String(poId).slice(0,8));
  if(sjId)return (ar?"أمر تصنيع: ":"Manufacturing order: ")+(sjNumber||String(sjId).slice(0,8));
  return "—";
 };
 const costOrderOptionLabel=(o:CostOrder)=>`${o.kind==="production"?(ar?"أمر إنتاج":"Production order"):(ar?"أمر تصنيع":"Manufacturing order")} · ${o.number}${o.productName?` — ${o.productName}`:""}`;
 const transferAccountName=(walletId:string|null,cashId:string|null,bankId:string|null,type:string)=>walletId?(ar?wallets.find(x=>x.id===walletId)?.name_ar:wallets.find(x=>x.id===walletId)?.name_en):type==="cash"?(ar?cashBoxes.find(x=>x.id===cashId)?.name_ar:cashBoxes.find(x=>x.id===cashId)?.name_en):(ar?banks.find(x=>x.id===bankId)?.bank_name_ar:banks.find(x=>x.id===bankId)?.bank_name_en)||"—";
 const voucherPaymentAccountLabel=(v:{payment_method:string;cash_box_id:string|null;bank_account_id:string|null;wallet_account_id?:string|null})=>{
  if(v.wallet_account_id){const wallet=wallets.find(x=>x.id===v.wallet_account_id);if(wallet)return (ar?wallet.name_ar:wallet.name_en||wallet.name_ar)||wallet.wallet_code;}
  if(v.bank_account_id){const bank=banks.find(x=>x.id===v.bank_account_id);if(bank){const bankName=(ar?bank.bank_name_ar:bank.bank_name_en||bank.bank_name_ar)||bank.bank_code;const accountName=bank.account_name?.trim();const accountNumber=bank.account_number?.trim();if(accountName&&accountName!==bankName)return `${bankName} - ${accountName}`;if(accountNumber&&accountNumber!==bankName)return `${bankName} - ${accountNumber}`;return bankName;}}
  if(v.cash_box_id){const box=cashBoxes.find(x=>x.id===v.cash_box_id);if(box)return (ar?box.name_ar:box.name_en||box.name_ar)||box.account_code;}
  return paymentMethodLabel(v.payment_method,ar);
 };
 function compareVouchers(a:Voucher,b:Voucher){
  const dir=sortState.key?sortState.direction==="asc"?1:-1:-1;
  const value=(v:Voucher)=>{switch(sortState.key){
   case "voucher:number":return v.document_number||"";
   case "voucher:party":return v.party_id?partyName(v.party_id):"";
   case "voucher:amount":return Number(v.amount||0);
   case "voucher:status":return v.status||"";
   case "voucher:journal":return v.journal_id?journalNumbers.get(v.journal_id)||"":"";
   case "voucher:notes":return v.notes||"";
   case "voucher:type":return v.document_type||"";
   default:return v.document_date||"";
  }};
  const left=value(a),right=value(b);
  if(typeof left==="number"&&typeof right==="number")return (left-right)*dir;
  return String(left).localeCompare(String(right))*dir;
 }
 const voucherPartyLabel=(v:Voucher)=>v.party_id?partyName(v.party_id):((v.production_order_id||v.subcontract_job_id)?costOrderLabel(v.production_order_id,v.subcontract_job_id,v.production_order_number,v.subcontract_job_number):"—");
 const voucherShareParty=(v:Voucher)=>{if(!v.party_id)return "";const p=parties.find(x=>x.id===v.party_id);return p?(ar?p.name_ar:(p.name_en||p.name_ar)):"";};
 const balanceFor=(accountId:string)=>balances.find(x=>x.account_id===accountId)?.balance_currency||0;
 // Legacy wallet cash boxes stay in the table for history, but only active
 // cash boxes belong in the cash tab; e-wallets live in their own tab.
 const activeCashBoxes=useMemo(()=>cashBoxes.filter(x=>x.is_active),[cashBoxes]);
 const sortedCashBoxes=useMemo(()=>sortTableRows(activeCashBoxes,{"cash:code":x=>x.account_code,"cash:name":x=>ar?x.name_ar:x.name_en,"cash:currency":x=>x.currency_code,"cash:balance":x=>balanceFor(x.gl_account_id)}),[activeCashBoxes,sortState,balances,ar]);
 const sortedWallets=useMemo(()=>sortTableRows(wallets,{"wallet:code":x=>x.wallet_code,"wallet:name":x=>ar?x.name_ar:x.name_en,"wallet:currency":x=>x.currency_code,"wallet:balance":x=>balanceFor(x.gl_account_id)}),[wallets,sortState,balances,ar]);
 const sortedBanks=useMemo(()=>sortTableRows(banks,{"bank:code":x=>x.bank_code,"bank:name":x=>ar?x.bank_name_ar:x.bank_name_en,"bank:account":x=>x.account_name,"bank:currency":x=>x.currency_code,"bank:balance":x=>balanceFor(x.gl_account_id)}),[banks,sortState,balances,ar]);

 // Account statement (click any cash/bank/wallet row): GL journal lines of the
 // linked account — the same source as trial balance and treasury balances,
 // so the statement can never diverge from the دفتر. Running balance is the
 // true chronological cumulative; period/search filters only hide rows.
 const acctTypeLabelOf=(r:any)=>journalSourceLabel(acctStmtSources.get(r.journal_id)?.kind||r.journal_kind||"other",ar);
 const acctPartyOf=(r:any)=>{const s=acctStmtSources.get(r.journal_id);if(s?.partyId)return (ar?(s.partyNameAr||s.partyNameEn):(s.partyNameEn||s.partyNameAr))||partyName(s.partyId);if(r.party_id)return partyName(r.party_id);if(s?.kind==="cash_transfer")return transferAccountName(s.destinationWalletAccountId,s.destinationCashBoxId,s.destinationBankAccountId,s.destinationType);return "—";};
 // البيان كما هو على المستند المصدر (ملاحظات سند القبض/الصرف أو الفاتورة)
 // أولاً — وصف القيد الجاهز ("Cash payment ...") لا يحل محله أبداً.
 const acctDescOf=(r:any)=>{const s=acctStmtSources.get(r.journal_id);return (s?.notes||"").trim();};
 const acctStmtRunning=useMemo(()=>new Map<string,number>(acctStmtRows.map(r=>[r.id,Number(r.running_balance||0)])),[acctStmtRows]);
 const acctStmtFiltered=useMemo(()=>{
  const q=acctSearch.trim().toLocaleLowerCase();
  const rows=acctStmtRows.filter(r=>{
   if(acctRange.from&&r.journal_date<acctRange.from)return false;
   if(acctRange.to&&r.journal_date>acctRange.to)return false;
   if(acctDir==="debit"&&!(Number(r.debit)>0))return false;
   if(acctDir==="credit"&&!(Number(r.credit)>0))return false;
   if(q&&![r.journal_number,r.journal_desc,r.description].join(" ").toLocaleLowerCase().includes(q))return false;
   return true;
  });
  // Display order only: newest first by default (header click toggles).
  // Running balances stay chronological (acctStmtRunning), never reordered.
  const dirFactor=acctSort.dir==="asc"?1:-1;
  const valueOf=(r:any):string|number=>acctSort.key==="date"?r.journal_date:acctSort.key==="journal"?String(r.journal_number):acctSort.key==="description"?acctDescOf(r):acctSort.key==="type"?acctTypeLabelOf(r):acctSort.key==="party"?(acctPartyOf(r)??""):acctSort.key==="balance"?(acctStmtRunning.get(r.id)||0):Number(r[acctSort.key] ?? 0);
  rows.sort((a,b)=>{
   const av=valueOf(a),bv=valueOf(b);
   const primary=typeof av==="number"&&typeof bv==="number"?av-bv:String(av).localeCompare(String(bv),undefined,{numeric:true});
   if(primary!==0)return primary*dirFactor;
   const byDate=String(b.journal_date).localeCompare(String(a.journal_date));
   return byDate||String(a.id).localeCompare(String(b.id));
  });
  return rows;
 },[acctStmtRows,acctRange,acctDir,acctSearch,acctSort,acctStmtRunning,acctStmtSources,parties,ar]);
 function acctSortTh(label:string,key:"date"|"journal"|"description"|"type"|"party"|"debit"|"credit"|"balance"){const active=acctSort.key===key;return <th key={key}><button type="button" className={`table-sort-trigger${active?" active":""}`} onClick={()=>setAcctSort(v=>v.key===key?{key,dir:v.dir==="desc"?"asc":"desc"}:{key,dir:"desc"})} aria-label={`${label}: ${active?(acctSort.dir==="asc"?"ascending":"descending"):"sort"}`}>{label}</button></th>;}
 const acctStmtOpening=acctRange.from?acctOpeningBase:0;
 const cashTotal=treasuryTotals.cash,bankTotal=treasuryTotals.bank,walletTotal=treasuryTotals.wallets;
 const importedVoucherRows=useImportedVouchers({language,side:voucherSide,dateRange,search:query,isActive:vouchersOnly&&isActive});
 const vouchersWithImport:VoucherRow[]=vouchersOnly?[...vouchers,...(importedVoucherRows as unknown as VoucherRow[])]:[...vouchers];
 const voucherTotalCount=vouchersOnly?vouchersWithImport.length:voucherListCount;
 const filtered=(vouchersOnly?vouchersWithImport.sort((a,b)=>compareVouchers(a,b)).slice(voucherPage*voucherPageSize,(voucherPage+1)*voucherPageSize):vouchers) as VoucherRow[];
 const filteredTransfers=transfers;
 async function fetchJournalMap(ids:string[]){const map=new Map(journalNumbers);const missing=[...new Set(ids.filter(Boolean))].filter(id=>!map.has(id));if(missing.length&&supabase){const jr=await fetchRowsInChunks<any>((chunk)=>(supabase as any).from("journals").select("id,journal_number").in("id",chunk),missing);for(const x of (jr.data||[]) as any[])map.set(x.id,x.journal_number);}return map;}
 async function exportTreasury(){
  if(tab==="vouchers"){
   try{
    const scope=await getErpScope();
    const result=await fetchAllRows<any>(buildVoucherRegisterQuery(scope.branchId,"id,document_number,document_date,document_type,party_id,party_name_ar,party_name_en,payment_method,amount,currency_code,status,journal_id,reference_number,notes"));
    if(result.error)throw result.error;
    const rows=result.data||[]; const jmap=await fetchJournalMap(rows.map((v:any)=>v.journal_id||""));
    const importedRows=vouchersOnly?importedVoucherRows:[];
    downloadExcelFile("Treasury-Vouchers-"+localDateString(),[t.number,t.date,t.type,t.party,t.method,t.amount,t.currency,t.status,t.journal,t.reference,t.notes],[...rows.map(v=>[shortDocumentNumber(v.document_number),formatDate(v.document_date),treasuryTypeLabel(v.document_type,ar),ar?(v.party_name_ar||""):(v.party_name_en||v.party_name_ar||""),voucherPaymentAccountLabel(v),v.amount,v.currency_code,docStatusLabel(v.status,ar),shortJournalNumber(jmap.get(v.journal_id||"")),v.reference_number||"",v.notes||""]),...importedRows.map(v=>[shortJournalNumber(v.document_number),formatDate(v.document_date),treasuryTypeLabel(v.document_type,ar),v.party_id?partyName(v.party_id):"",voucherPaymentAccountLabel(v),v.amount,v.currency_code,docStatusLabel(v.status,ar),shortJournalNumber(v.document_number),"",v.notes])]);
   }catch(e){setError(getDatabaseError(e,language));}
  }else if(tab==="wallets")downloadExcelFile("E-Wallets",[t.code,t.account,t.currency,t.balance],wallets.map(v=>[v.wallet_code,ar?v.name_ar:v.name_en,v.currency_code,balanceFor(v.gl_account_id)]));
  else if(tab==="transfers"){try{const scope=await getErpScope();const result=await fetchAllRows<any>(buildTransferRegisterQuery(scope.branchId,"id,transfer_number,transfer_date,source_name_ar,source_name_en,destination_name_ar,destination_name_en,amount,currency_code,status,journal_id,reference_number,notes"));if(result.error)throw result.error;const __trows=result.data||[];const tmap=await fetchJournalMap(__trows.map((v:any)=>v.journal_id||""));downloadExcelFile("Treasury-Transfers-"+localDateString(),[t.transferNumber,t.date,t.source,t.destination,t.amount,t.currency,t.status,t.journal,t.reference,t.notes],__trows.map((v:any)=>[shortDocumentNumber(v.transfer_number),formatDate(v.transfer_date),ar?(v.source_name_ar||""):(v.source_name_en||v.source_name_ar||""),ar?(v.destination_name_ar||""):(v.destination_name_en||v.destination_name_ar||""),v.amount,v.currency_code,docStatusLabel(v.status,ar),shortJournalNumber(tmap.get(v.journal_id||"")),v.reference_number||"",v.notes||""]));}catch(e){setError(getDatabaseError(e,language));}}
  else if(tab==="cash")downloadExcelFile("Cash-Boxes",[t.code,t.account,t.currency,t.balance],activeCashBoxes.map(x=>[x.account_code,ar?x.name_ar:x.name_en,x.currency_code,balanceFor(x.gl_account_id)]));
  else if(tab==="banks")downloadExcelFile("Bank-Accounts",[t.code,t.bankName,t.accountName,t.currency,t.balance],banks.map(x=>[x.bank_code,ar?x.bank_name_ar:x.bank_name_en,x.account_name,x.currency_code,balanceFor(x.gl_account_id)]));
 }

 const eligibleParties=parties.filter(p=>kind==="receipt"?p.party_kind==="customer"||p.party_kind==="both":p.party_kind==="supplier"||p.party_kind==="both"||p.party_kind==="subcontractor");
 const eligibleInvoices=invoices.filter(i=>i.party_id===draft.party_id&&i.document_type===(kind==="receipt"?"sales_invoice":"purchase_invoice")&&i.total-i.reserved>0.005);
 const selectedInvoice=invoices.find(i=>i.id===draft.invoice_id);

 const selectedVoucherAllocations=selectedVoucher?allocations.filter(a=>a.cash_document_id===selectedVoucher.id):[];
 const selectedVoucherAccountAllocations=selectedVoucher?voucherAccountAllocations.filter(a=>a.cash_document_id===selectedVoucher.id):[];
 const voucherPartyOptions=selectedVoucher?parties.filter(p=>selectedVoucher.document_type==="receipt"||selectedVoucher.document_type==="customer_refund"?p.party_kind==="customer"||p.party_kind==="both":p.party_kind==="supplier"||p.party_kind==="both"||p.party_kind==="subcontractor"):[];
 const voucherInvoiceType=selectedVoucher?(selectedVoucher.document_type==="receipt"||selectedVoucher.document_type==="customer_refund"?"sales_invoice":"purchase_invoice"):"";
 const voucherMatchInvoices=selectedVoucher?invoices.filter(i=>i.party_id===voucherMatchDraft.party_id&&i.document_type===voucherInvoiceType&&i.currency_code===selectedVoucher.currency_code&&i.total-i.reserved+selectedVoucherAllocations.filter(a=>a.invoice_document_id===i.id).reduce((sum,a)=>sum+Number(a.allocated_amount),0)>0.005):[];
 const voucherInvoiceAvailable=(invoice:Invoice)=>Math.max(0,invoice.total-invoice.reserved+selectedVoucherAllocations.filter(a=>a.invoice_document_id===invoice.id).reduce((sum,a)=>sum+Number(a.allocated_amount),0));
 const exactVoucherInvoiceMatches=selectedVoucher?voucherMatchInvoices.filter(i=>Math.abs(voucherInvoiceAvailable(i)-Number(selectedVoucher.amount))<0.005):[];
 const voucherSuggestedInvoice=exactVoucherInvoiceMatches.length===1?exactVoucherInvoiceMatches[0]:null;
 const draftInvoiceAllocationTotal=voucherMatchDraft.invoice_allocations.reduce((sum,a)=>sum+Number(a.allocated_amount||0),0);
 const draftAccountAllocationTotal=voucherMatchDraft.account_allocations.reduce((sum,a)=>sum+Number(a.allocated_amount||0),0);
 const draftOrderSelected=!!(voucherMatchDraft.production_order_id||voucherMatchDraft.subcontract_job_id);
 const selectedVoucherOrderBlocked=selectedVoucherAllocations.length>0||selectedVoucherAccountAllocations.length>0;
 const voucherMatchReady=!!selectedVoucher&&((draftOrderSelected&&selectedVoucher.document_type==="payment"&&!voucherMatchDraft.party_id&&voucherMatchDraft.invoice_allocations.length===0&&voucherMatchDraft.account_allocations.length===0)||(!!voucherMatchDraft.party_id&&voucherMatchDraft.invoice_allocations.length>0&&voucherMatchDraft.account_allocations.length===0&&Math.abs(draftInvoiceAllocationTotal-Number(selectedVoucher.amount))<0.005)||(!voucherMatchDraft.party_id&&voucherMatchDraft.account_allocations.length>0&&voucherMatchDraft.invoice_allocations.length===0&&voucherMatchDraft.account_allocations.every(a=>!!a.account_id)&&Math.abs(draftAccountAllocationTotal-Number(selectedVoucher.amount))<0.005)||(!!voucherMatchDraft.party_id&&voucherMatchDraft.invoice_allocations.length===0&&voucherMatchDraft.account_allocations.length===0));
 function voucherHasValidMatch(v:Voucher){
  const invoiceTotal=allocations.filter(a=>a.cash_document_id===v.id).reduce((sum,a)=>sum+Number(a.allocated_amount),0);
  const accountTotal=voucherAccountAllocations.filter(a=>a.cash_document_id===v.id).reduce((sum,a)=>sum+Number(a.allocated_amount),0);
  const orderLinked=!!(v.production_order_id||v.subcontract_job_id);
  return (orderLinked&&!v.party_id&&v.document_type==="payment"&&invoiceTotal===0&&accountTotal===0)||(!!v.party_id&&invoiceTotal>0&&Math.abs(invoiceTotal-Number(v.amount))<0.005&&accountTotal===0)||(!v.party_id&&accountTotal>0&&Math.abs(accountTotal-Number(v.amount))<0.005&&invoiceTotal===0)||(!!v.party_id&&(v.document_type==="receipt"||v.document_type==="payment")&&invoiceTotal===0&&accountTotal===0);
 }

 const activeRecon=reconciliations.find(x=>x.id===selectedReconId);
 const activeReconLines=useMemo(()=>reconciliationLines.filter(x=>x.reconciliation_id===selectedReconId),[reconciliationLines,selectedReconId]);
 // A cheque/bank reference already shows on its own payment row, so the header
 // copy is only printed when no row carries it (single-source vouchers).
 const tenderReferenceValues=selectedTenders.map(row=>row.reference_number).filter(Boolean);
 const showVoucherHeaderReference=Boolean(selectedVoucher?.reference_number)&&!tenderReferenceValues.includes(selectedVoucher?.reference_number||"");
 const sortedReconLines=useMemo(()=>sortTableRows(activeReconLines,{"recon:date":line=>line.transaction_date,"recon:description":line=>line.description||"","recon:reference":line=>line.statement_reference||"","recon:debit":line=>Number(line.statement_debit),"recon:credit":line=>Number(line.statement_credit),"recon:status":line=>line.matched?1:0}),[activeReconLines,sortState,ar]);
 const reconBank=banks.find(x=>x.id===activeRecon?.bank_account_id);
 const reconRequestRef=useRef(0);
 useEffect(()=>{
  if(tab!=="reconciliation"||!activeRecon||!db){setReconciliationLines([]);setVouchers([]);setTransfers([]);return;}
  const request=++reconRequestRef.current;
  let alive=true;
  void(async()=>{
   try{
    const scope=await getErpScope();
    const [linesResult,voucherResult,transferResult]=await Promise.all([
     db.from("bank_reconciliation_lines").select("id,reconciliation_id,cash_document_id,cash_transfer_id,transaction_date,description,statement_debit,statement_credit,matched,statement_reference").eq("reconciliation_id",activeRecon.id).order("transaction_date",{ascending:false}).order("id",{ascending:false}),
     db.from("cash_documents").select("id,document_number,document_date,document_type,party_id,payment_method,cash_box_id,bank_account_id,currency_code,exchange_rate,amount,reference_number,notes,status,journal_id,posted_at,production_order_id,subcontract_job_id").eq("branch_id",scope.branchId).eq("status","posted").eq("bank_account_id",activeRecon.bank_account_id).eq("currency_code",reconBank?.currency_code||"").lte("document_date",activeRecon.statement_date).order("document_date",{ascending:false}),
     db.from("cash_transfers").select("id,transfer_number,transfer_date,source_type,source_cash_box_id,source_bank_account_id,source_wallet_account_id,destination_type,destination_cash_box_id,destination_bank_account_id,destination_wallet_account_id,currency_code,exchange_rate,amount,reference_number,notes,status,journal_id").eq("branch_id",scope.branchId).eq("status","posted").eq("currency_code",reconBank?.currency_code||"").lte("transfer_date",activeRecon.statement_date).or(`and(destination_type.eq.bank,destination_bank_account_id.eq.${activeRecon.bank_account_id}),and(source_type.eq.bank,source_bank_account_id.eq.${activeRecon.bank_account_id})`).order("transfer_date",{ascending:false}).order("id",{ascending:false})
    ]);
    for(const result of [linesResult,voucherResult,transferResult])if(result.error)throw result.error;
    if(!alive||request!==reconRequestRef.current)return;
    setReconciliationLines((linesResult.data||[]) as ReconciliationLine[]);
    setVouchers((voucherResult.data||[]) as Voucher[]);
    setTransfers((transferResult.data||[]) as Transfer[]);
   }catch(e){if(alive&&request===reconRequestRef.current)setError(getDatabaseError(e,language));}
  })();
  return()=>{alive=false;};
 },[tab,activeRecon?.id,activeRecon?.bank_account_id,activeRecon?.statement_date,reconBank?.currency_code,reconRefreshKey,db,language]);
 const reconVouchers=vouchers;
 const reconTransfers=transfers;
 const tenderTotal=tenders.reduce((sum,line)=>sum+(Number(line.amount)||0),0);
 const discountTotal=Number.isFinite(Number(draft.discount))?Math.max(0,Number(draft.discount)):0;
 const expenseAllocationTotal=expenseAllocations.reduce((sum,row)=>sum+(Number(row.amount)||0),0);
 const expenseAllocationsValid=expenseAllocations.length>0&&expenseAllocations.every(row=>!!row.account_id&&Number(row.amount)>0)&&new Set(expenseAllocations.map(row=>row.account_id)).size===expenseAllocations.length&&Math.abs(expenseAllocationTotal-tenderTotal)<=0.005;
 // Every bank, cheque and wallet source owns its own fee: the account type
 // decides whether a fee field appears, never a specific account. Cash sources
 // never carry one. The document value stays the sum, which is what the register
 // and the posting mirror show.
 const isFeeSource=(line:{payment_method:string})=>line.payment_method==="bank"||line.payment_method==="check"||line.payment_method==="wallet";
 const feeValueOf=(line:TenderDraft)=>Math.max(0,Number(line.bank_fees)||0);
 const feeRowInvalid=(line:TenderDraft)=>isFeeSource(line)&&line.bank_fees!==""&&(!Number.isFinite(Number(line.bank_fees))||Number(line.bank_fees)<0||Number(line.bank_fees)>(Number(line.amount)||0)+0.0001);
 const bankFeesValid=!tenders.some(feeRowInvalid);
 const effectiveBankFees=tenders.reduce((sum,line)=>isFeeSource(line)?sum+feeValueOf(line):sum,0);
 // What actually leaves/enters the bank: the voucher amount plus the fee on a
 // payment, minus it on a receipt. The voucher itself never changes.
 const feeNetAmount=kind==="payment"?tenderTotal+effectiveBankFees:tenderTotal-effectiveBankFees;
 const tendersValid=tenders.length>0&&tenders.every(line=>!!line.account_id&&Number(line.amount)>0&&Number.isFinite(Number(line.amount))&&(line.payment_method==="cash"?activeCashBoxes.some(a=>a.id===line.account_id&&a.currency_code===draft.currency_code):line.payment_method==="wallet"?wallets.some(a=>a.id===line.account_id&&a.currency_code===draft.currency_code):banks.some(a=>a.id===line.account_id&&a.currency_code===draft.currency_code)));
 const transferSourceAccounts=transferDraft.source_type==="cash"?activeCashBoxes:transferDraft.source_type==="wallet"?wallets:transferDraft.source_type==="bank"?banks:[];
 const transferDestinationAccounts=transferDraft.destination_type==="cash"?activeCashBoxes:transferDraft.destination_type==="wallet"?wallets:transferDraft.destination_type==="bank"?banks:[];
 const transferSource=transferSourceAccounts.find(a=>a.id===transferDraft.source_id);
 const transferDestination=transferDestinationAccounts.find(a=>a.id===transferDraft.destination_id);
 const availableGlAccounts=accounts.filter(a=>a.is_active&&a.allow_posting&&a.account_type==="asset"&&(a.account_code.startsWith("11")||a.account_code.startsWith("10")));
 const isValidTreasuryGlAccount=(id:string)=>{const a=accounts.find(x=>x.id===id);return !!a&&a.is_active&&a.allow_posting&&a.account_type==="asset"&&(a.account_code.startsWith("10")||a.account_code.startsWith("11"));};
 const hasOpening=(type:"cash"|"bank",id:string)=>openingBalances.some(x=>(type==="cash"?x.cash_box_id:x.bank_account_id)===id);
 const fmt=(n:number,currency:string)=><><span className={n<0?"negative-value":""}>{n.toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})}</span>{"\u00A0"}<span className="currency-suffix">{currencyLabel(currency,ar)}</span></>;
 const fmtCard=(n:number,currency:string)=><><span className={n<0?"negative-value":""}>{fmtMoneyTrimmed(n)}</span>{"\u00A0"}<span className="currency-suffix">{currencyLabel(currency,ar)}</span></>;
 async function refreshVoucherParties(){
  try{
   const scope=await getErpScope();
   const key=`treasury-reference:${scope.userId}:${scope.organizationId}:${scope.branchId}:parties`;
   const rows=await getOrLoadCached<Party[]>(key,async()=>{
    const result=await fetchAllRows<Party>(db.from("parties").select("id,party_code,name_ar,name_en,party_kind,phone").eq("organization_id",scope.organizationId).eq("is_active",true).order("party_code"));
    if(result.error)throw result.error;
    return result.data||[];
   },{force:true,ttlMs:60_000,staleMs:0});
   setParties(rows);
   partyRefreshAtRef.current=Date.now();
  }catch(error){setError(getDatabaseError(error,language));}
 }
 function openVoucher(v:"receipt"|"payment"){
  // Keep the already-loaded picker instant. Refresh in the background at most
  // once per minute so newly added/deactivated parties become visible without
  // making the user wait for another network round-trip on every open.
  if(Date.now()-partyRefreshAtRef.current>60_000)void refreshVoucherParties();
  setKind(v);
  setDraft({party_id:"",invoice_id:"",cost_order_id:"",payment_method:"",account_id:"",currency_code:baseCurrency,exchange_rate:"",amount:"",discount:"",bank_fees:"",document_date:localDateString(),reference_number:"",notes:""});
  setExpenseMode(false);setCostOrderMode(false);setExpenseAllocations([{id:crypto.randomUUID(),account_id:"",amount:"",memo:""}]);
  setTenders([{id:crypto.randomUUID(),payment_method:"",account_id:"",amount:"",reference_number:"",bank_fees:""}]);
  setError("");setNotice("");setModal("voucher");
 }
 async function closeTreasuryModal(){
  if(saving)return;
  let dirty=false;
  if(modal==="voucher")dirty=Boolean(draft.party_id||draft.invoice_id||draft.cost_order_id||draft.amount||draft.bank_fees||draft.reference_number||draft.notes||tenders.some(t=>t.account_id||t.amount||t.reference_number)||expenseAllocations.some(line=>line.account_id||line.amount||line.memo));
  else if(modal==="cashBox")dirty=Boolean(cashDraft.account_code||cashDraft.name_ar||cashDraft.name_en);
  else if(modal==="bank")dirty=Boolean(bankDraft.bank_code||bankDraft.bank_name_ar||bankDraft.bank_name_en||bankDraft.account_name);
  else if(modal==="wallet")dirty=Boolean(walletDraft.wallet_code||walletDraft.name_ar||walletDraft.name_en||walletDraft.wallet_number);
  if(!(await confirmDiscard(dirty,ar)))return;
  setModal(null);
 }
 function changeCostOrderMode(on:boolean){
  setCostOrderMode(on);
  if(on){setExpenseMode(false);setExpenseAllocations([{id:crypto.randomUUID(),account_id:"",amount:"",memo:""}]);setTenders(prev=>prev.slice(0,1));}
  setDraft(v=>({...v,cost_order_id:on?v.cost_order_id:"",party_id:on?"":v.party_id,invoice_id:on?"":v.invoice_id}));
 }
 // Dashboard shortcuts: the vouchers-only copy owns receipt/payment
 // creation; the main treasury copy owns transfers. Each copy only
 // answers its own actions so a warm hidden copy never opens a stray form.
 useCreateIntent("newReceiptVoucher", () => { if (!isActive) return false; if (!vouchersOnly) return false; if (!canWrite) return; setVoucherSide("receipt"); openVoucher("receipt"); });
 useCreateIntent("newPaymentVoucher", () => { if (!isActive) return false; if (!vouchersOnly) return false; if (!canWrite) return; setVoucherSide("payment"); openVoucher("payment"); });
 useCreateIntent("newTransfer", () => {
  if (!isActive) return false; if (vouchersOnly) return false; if (!canWrite) return;
  setTab("transfers");
  setTransferDraft({source_type:"",source_id:"",destination_type:"",destination_id:"",currency_code:"",exchange_rate:"",amount:"",date:localDateString(),reference:"",notes:""});
  setModal("transfer");
 });
 function changeParty(id:string){
  setDraft(v=>({...v,party_id:id,invoice_id:"",account_id:"",amount:""}));
  setTenders([{id:crypto.randomUUID(),payment_method:"",account_id:"",amount:"",reference_number:"",bank_fees:""}]);
 }
 function changeInvoice(id:string){
  if(!id){setDraft(v=>({...v,invoice_id:"",amount:""}));setTenders([{id:crypto.randomUUID(),payment_method:"",account_id:"",amount:"",reference_number:"",bank_fees:""}]);return;}
   const inv=invoices.find(x=>x.id===id);if(!inv)return;
  const amount=String(Math.max(0,inv.total-inv.reserved));
  setDraft(v=>({...v,invoice_id:id,currency_code:inv.currency_code,exchange_rate:String(inv.exchange_rate),amount,account_id:""}));
  setTenders([{id:crypto.randomUUID(),payment_method:"",account_id:"",amount,reference_number:"",bank_fees:""}]);
 }
 function tenderFeeSum(rows:TenderDraft[]){
  const total=rows.reduce((sum,line)=>sum+(isFeeSource(line)?Math.max(0,Number(line.bank_fees)||0):0),0);
  return total>0?String(Math.round(total*100)/100):"";
 }
 function updateTender(id:string,patch:Partial<TenderDraft>){
  const next=tenders.map(line=>line.id===id?{...line,...patch}:line);setTenders(next);
  setDraft(v=>({...v,amount:String(next.reduce((sum,line)=>sum+(Number(line.amount)||0),0)),bank_fees:tenderFeeSum(next)}));
 }
 function updateTenderFee(id:string,value:string){
  const next=tenders.map(line=>line.id===id?{...line,bank_fees:value}:line);setTenders(next);
  setDraft(v=>({...v,bank_fees:tenderFeeSum(next)}));
 }
 function addTender(){
  const row:TenderDraft={id:crypto.randomUUID(),payment_method:"",account_id:"",amount:"",reference_number:"",bank_fees:""};
  // A fee already typed on the only source stays there when a second source is
  // added, so nothing the user entered is silently dropped.
  const next=[...tenders,row];
  setTenders(next);
  setDraft(v=>({...v,bank_fees:tenderFeeSum(next)}));
 }
 function removeTender(id:string){
  const next=tenders.filter(line=>line.id!==id);setTenders(next);
  setDraft(v=>({...v,amount:String(next.reduce((sum,line)=>sum+(Number(line.amount)||0),0)),bank_fees:tenderFeeSum(next)}));
 }
 function syncExpenseAllocationTotal(rows:{account_id:string;amount:string}[]){
  const total=rows.reduce((sum,row)=>sum+(Number(row.amount)||0),0);
  const text=total>0?String(Math.round(total*100)/100):"";
  setTenders(prev=>prev.length===1?[{...prev[0],amount:text}]:prev);
 }
 function updateExpenseAllocation(id:string,patch:{account_id?:string;amount?:string;memo?:string}){
  const next=expenseAllocations.map(row=>row.id===id?{...row,...patch}:row);
  setExpenseAllocations(next);syncExpenseAllocationTotal(next);
 }
 function addExpenseAllocation(){
  setExpenseAllocations(rows=>[...rows,{id:crypto.randomUUID(),account_id:"",amount:"",memo:""}]);
 }
 function removeExpenseAllocation(id:string){
  const next=expenseAllocations.filter(row=>row.id!==id);
  setExpenseAllocations(next);syncExpenseAllocationTotal(next);
 }
 function changeTenderMethod(id:string,method:TenderDraft["payment_method"]){
  const next=tenders.map(line=>line.id===id?{...line,payment_method:method,account_id:"",reference_number:"",bank_fees:method==="cash"?"":line.bank_fees}:line);
  setTenders(next);
  setDraft(v=>({...v,amount:String(next.reduce((sum,line)=>sum+(Number(line.amount)||0),0)),bank_fees:tenderFeeSum(next)}));
 }
 const voucherSubmitIntent=useRef<"draft"|"post">("draft");
 async function submitVoucher(e:FormEvent<HTMLFormElement>){
  e.preventDefault();if(!db)return;
  const intent=voucherSubmitIntent.current;voucherSubmitIntent.current="draft";
  const amount=tenderTotal,discount=Number.isFinite(Number(draft.discount))?Math.max(0,Number(draft.discount)):0,rate=draft.currency_code===baseCurrency?1:Number(draft.exchange_rate),outstanding=selectedInvoice?selectedInvoice.total-selectedInvoice.reserved:Number.POSITIVE_INFINITY;
  const accountMode=expenseMode&&expenseAllocations.length>0;
  const orderTarget=costOrderMode&&kind==="payment"?costOrders.find(o=>o.id===draft.cost_order_id):undefined;
  const orderMode=costOrderMode&&kind==="payment";
  const expenseAllocationRows=expenseAllocations.map(row=>({account_id:row.account_id,allocated_amount:Number(row.amount),memo:row.memo.trim()||null}));
  if(orderMode&&!orderTarget){setError(t.required);return;}
  if(orderMode&&discount>amount+0.005){setError(ar?"خصم أمر التصنيع لا يتجاوز المبلغ المدفوع.":"The cost-order discount cannot exceed the paid amount.");return;}
  if(accountMode&&discount>0){setError(ar?"الخصم متاح لسندات الطرف/الفاتورة فقط.":"Discounts are available on party/invoice vouchers only.");return;}
  if(!bankFeesValid){setError(t.bankFeesTooHigh);return;}
  const bankFees=Math.round(effectiveBankFees*100)/100;
  if(accountMode||orderMode){
   if(!draft.document_date||tenders.length!==1||!tendersValid||!Number.isFinite(amount)||amount<=0||!Number.isFinite(rate)||rate<=0||(accountMode&&!expenseAllocationsValid)){setError(t.required);return;}
  }else if(!draft.party_id||!draft.document_date||!tendersValid||!Number.isFinite(amount)||amount<=0||amount+discount>outstanding+0.005||!Number.isFinite(rate)||rate<=0){setError(t.required);return;}
  setSaving(true);setError("");setNotice("");
  try{
   const scope=await getErpScope();
   const number=await nextDocumentNumber(kind==="receipt"?"CR":"CP");
   const p_tenders=tenders.map(line=>({payment_method:line.payment_method,cash_box_id:line.payment_method==="cash"?line.account_id:null,bank_account_id:line.payment_method==="cash"?null:line.payment_method==="wallet"?(wallets.find(w=>w.id===line.account_id)?.legacy_bank_account_id||null):line.account_id,currency_code:draft.currency_code,exchange_rate:rate,amount:Number(line.amount),reference_number:(line.payment_method==="bank"||line.payment_method==="check")?line.reference_number||null:null,bank_fees:isFeeSource(line)?feeValueOf(line):0}));
   // The cheque/reference number belongs to the payment row; the document header
   // copies it so registers, statements and reconciliation still see it.
   const rowReference=tenders.find(line=>line.payment_method==="bank"||line.payment_method==="check")?.reference_number?.trim()||"";
   const documentReference=rowReference||draft.reference_number||null;
   let result;
   if(accountMode||orderMode){
    const line=p_tenders[0];
    result=await db.rpc("create_expense_voucher_draft",{p_organization_id:scope.organizationId,p_branch_id:scope.branchId,p_document_type:kind,p_document_number:number,p_document_date:draft.document_date,p_payment_method:line.payment_method,p_cash_box_id:line.cash_box_id,p_bank_account_id:line.bank_account_id,p_currency_code:draft.currency_code,p_exchange_rate:rate,p_amount:amount,p_reference_number:documentReference,p_notes:draft.notes||null,p_account_allocations:orderMode?[]:expenseAllocationRows,p_production_order_id:orderTarget?.kind==="production"?orderTarget.id:null,p_subcontract_job_id:orderTarget?.kind==="subcontract"?orderTarget.id:null});
   }else if(p_tenders.length===1){
    const line=p_tenders[0];
    result=await db.rpc("create_cash_document_draft",{p_organization_id:scope.organizationId,p_branch_id:scope.branchId,p_document_type:kind,p_document_number:number,p_document_date:draft.document_date,p_party_id:draft.party_id,p_payment_method:line.payment_method,p_cash_box_id:line.cash_box_id,p_bank_account_id:line.bank_account_id,p_currency_code:draft.currency_code,p_exchange_rate:rate,p_amount:amount,p_reference_number:documentReference,p_notes:draft.notes||null,p_allocations:draft.invoice_id?[{invoice_document_id:draft.invoice_id,allocated_amount:amount}]:[]});
   }else{
    result=await db.rpc("create_cash_document_multi_tender_draft",{p_organization_id:scope.organizationId,p_branch_id:scope.branchId,p_document_type:kind,p_document_number:number,p_document_date:draft.document_date,p_party_id:draft.party_id,p_currency_code:draft.currency_code,p_exchange_rate:rate,p_amount:amount,p_reference_number:documentReference,p_notes:draft.notes||null,p_allocations:draft.invoice_id?[{invoice_document_id:draft.invoice_id,allocated_amount:amount}]:[],p_tenders});
   }
   if(result.error)throw result.error;
   const createdId=String(result.data??"");
   if(createdId&&bankFees>0){
    // The sources carry their own fees; the document keeps the sum so a
    // register row and an older posting path still see the total.
    const savedFees=await db.rpc("set_cash_document_bank_fees",{p_cash_document_id:createdId,p_bank_fees:bankFees});
    if(savedFees.error)throw savedFees.error;
   }
   if(createdId&&discount>0){
    const savedDiscount=await db.rpc("set_cash_document_discount",{p_cash_document_id:createdId,p_discount_amount:discount});
    if(savedDiscount.error)throw savedDiscount.error;
   }
   const outcome=intent==="post"&&createdId?await allocateAndPostVoucher(createdId,!accountMode&&!orderMode&&!draft.invoice_id):null;
   setModal(null);
   if(outcome&&!outcome.ok){setError(outcome.text);setNotice("");}
   else setNotice(outcome?.text||t.saved);
   invalidateQueryCache("treasury-reference:");await load(true);
  }catch(e){setError(getDatabaseError(e,language));}finally{setSaving(false);}
 }
 async function allocateAndPostVoucher(id:string,fifo:boolean):Promise<{ok:boolean;text:string}>{
  if(!db)return {ok:false,text:t.required};
  let note="";
  if(fifo){
   const {data,error}=await db.rpc("allocate_cash_document_fifo",{p_cash_document_id:id});
   if(error){note=ar?`تم الحفظ، لكن التوزيع التلقائي لم ينفَّذ: ${getDatabaseError(error,language)}`:`Saved, but the automatic allocation failed: ${getDatabaseError(error,language)}`;}
   else{
    const row=(data||{}) as {allocated?:number;invoices?:number;leftover?:number};
    const allocated=Number(row.allocated||0),invoices=Number(row.invoices||0),leftover=Number(row.leftover||0);
    note=invoices>0
     ? (ar?`تم توزيع ${allocated.toLocaleString("en-US")} على ${invoices} فاتورة (الأقدم أولًا)${leftover>0?`، والمتبقي ${leftover.toLocaleString("en-US")} كدفعة مقدمة`:""}`
        :`Allocated ${allocated.toLocaleString("en-US")} to ${invoices} invoice(s) oldest first${leftover>0?`, ${leftover.toLocaleString("en-US")} kept as an advance`:""}`)
     : (ar?"لا توجد فواتير مفتوحة لهذا الطرف؛ سيُرحَّل المبلغ كدفعة مقدمة على حسابه.":"No open invoices for this party; the amount posts as an advance on its account.");
   }
  }
  const approved=await db.rpc("approve_cash_document",{p_cash_document_id:id});
  if(approved.error)return {ok:false,text:`${ar?"تم حفظ السند كمسودة، لكن الاعتماد فشل فلم يُرحَّل ولم يصل أي مبلغ إلى الحسابات: ":"Saved as a draft, but approval failed so nothing was posted to the accounts: "}${getDatabaseError(approved.error,language)}${note?` — ${note}`:""}`};
  const posted=await db.rpc("post_cash_document",{p_cash_document_id:id});
  if(posted.error)return {ok:false,text:`${ar?"تم الاعتماد لكن الترحيل فشل، والسند ما زال بلا قيد محاسبي: ":"Approved, but posting failed and the voucher still has no journal: "}${getDatabaseError(posted.error,language)}`};
  return {ok:true,text:`${ar?"تم الحفظ والاعتماد والترحيل.":"Saved, approved and posted."} ${note}`.trim()};
 }
 async function loadStmtRows(glAccountId:string,from:string,to:string){
  const request=++acctStmtRequestRef.current;
  acctStmtRangeKeyRef.current=`${from}|${to}`;
  setAcctStmtLoading(true);setAcctStmtError("");
  try{
   const scope=await getErpScope();
   // Mirror get_treasury_balances exactly: branch-scoped, posted journals,
   // amounts converted (debit-credit)/exchange_rate into the account
   // currency — journal_lines debit/credit are BASE-currency amounts.
   // Period filtering happens server-side (joined journals); the opening
   // balance comes from account_balance_as_of (same conversion) so the
   // client never needs pre-period lines.
   const stmtRes=await fetchAllRpc<any>(()=>financialReports.treasuryStatementDisplay({p_branch_id:scope.branchId,p_account_id:glAccountId,p_from:from||null,p_to:to||null}));
   if(stmtRes.error)throw stmtRes.error;
   if(request!==acctStmtRequestRef.current)return;
   const displayRows=(stmtRes.data||[]) as any[];
   let opening=Number(displayRows[0]?.opening_balance||0);
   if(!displayRows.length&&from){
    const balance=await financialReports.accountBalanceBefore({p_branch_id:scope.branchId,p_account_id:glAccountId,p_before_date:from});
    if(balance.error)throw balance.error;opening=Number(balance.data||0);
   }
   setAcctOpeningBase(opening);
   const rows=displayRows.map((entry:any)=>{const l=entry.row_data||{};return {...l,running_balance:Number(entry.running_balance||0),debit:Number(l.debit||0),credit:Number(l.credit||0),journal_number:l.journal_number||"",journal_date:l.journal_date||"",journal_desc:l.journal_description||"",journal_kind:journalKindFromRow(l)};});
   setAcctStmtRows(rows);
   // Show the movements immediately; source-document labels (type/party and
   // the verbatim source note) enrich the same rows when they resolve.
   if(request===acctStmtRequestRef.current)setAcctStmtLoading(false);
   try{
    const sources=await fetchJournalSourceDetails(db,[...new Set(rows.map(r=>r.journal_id))]);
    if(request===acctStmtRequestRef.current)setAcctStmtSources(sources);
   }catch{/* حركة بلا مصدر معروف تبقى «قيد محاسبي» */}
  }catch(e){if(request===acctStmtRequestRef.current)setAcctStmtError(getDatabaseError(e,language));}
  finally{if(request===acctStmtRequestRef.current)setAcctStmtLoading(false);}
 }
 async function openAccountStatement(kind:"cash"|"bank"|"wallet",id:string,glAccountId:string,code:string,name:string,currency:string){
  if(!db||!glAccountId)return;
  setAcctStmt({kind,id,glAccountId,code,name,currency});setAcctRange({from:"",to:""});setAcctDir("all");setAcctSearch("");setAcctSort({key:"date",dir:"desc"});setAcctFilterKey(k=>k+1);setAcctStmtRows([]);setAcctStmtSources(new Map());setAcctOpeningBase(0);setJournalSourceDetail(null);setJournalLines([]);setJournalLinesJournalId("");
  await loadStmtRows(glAccountId,"","");
 }
 useEffect(()=>{
  if(!acctStmt)return;
  const key=`${acctRange.from}|${acctRange.to}`;
  if(acctStmtRangeKeyRef.current===key)return;
  void loadStmtRows(acctStmt.glAccountId,acctRange.from,acctRange.to);
 },[acctRange,acctStmt]);
 async function toggleJournalLines(journalId:string|null){
  if(!journalId||!db)return;
  if(journalLinesJournalId===journalId){setJournalLinesJournalId("");setJournalLines([]);setJournalSourceDetail(null);return;}
  setJournalLinesJournalId(journalId);setJournalLines([]);setJournalSourceDetail(null);setJournalLinesLoading(true);
  try{
   const {data,error}=await fetchAllRows(db.from("journal_lines").select("id,journal_id,account_id,account_code,debit,credit,description,currency_code,exchange_rate").eq("journal_id",journalId).order("account_code"));
   if(error)throw error;
   setJournalLines(data||[]);
   try{const det=await fetchJournalSourceDetails(db,[journalId]);setJournalSourceDetail(det.get(journalId)||null);}catch{setJournalSourceDetail(null);}
  }catch(e){setError(getDatabaseError(e,language));setJournalLinesJournalId("");}
  finally{setJournalLinesLoading(false);}
 }
 function renderJournalLinesPanel(currency:string){
  if(!journalLinesJournalId)return null;
  const src=journalSourceDetail;
  const srcParty=src?((ar?src.partyNameAr:src.partyNameEn)||src.partyNameAr||src.counterparty):"";
  const srcMeta=src?<div className="document-detail-meta"><div><small>{ar?"نوع الحركة":"Movement type"}</small><strong>{journalSourceLabel(src.kind,ar)}</strong></div>{src.documentNumber&&<div><small>{ar?"المستند المصدر":"Source document"}</small><strong>{shortDocumentNumber(src.documentNumber)}</strong></div>}{srcParty&&<div><small>{t.party}</small><strong>{srcParty}</strong></div>}{src.amount!==null&&<div><small>{t.amount}</small><strong>{fmt(src.amount,src.currency||currency)}</strong></div>}{src.reference&&<div><small>{t.reference}</small><strong>{src.reference}</strong></div>}{src.status&&<div><small>{t.status}</small><strong>{statusLabel(src.status)}</strong></div>}</div>:"";
  return <><h3>{ar?"أسطر القيد المحاسبي":"Journal lines"}</h3>{srcMeta}{src?.notes&&<p>{originalNote(src.notes)}</p>}{journalLinesLoading?<div className="empty-state">{ar?"جارٍ تحميل أسطر القيد...":"Loading journal lines..."}</div>:<div className="table-wrap document-detail-lines"><table><thead><tr><th>{ar?"الحساب":"Account"}</th><th>{t.notes}</th><th>{t.debit}</th><th>{t.credit}</th></tr></thead><tbody>{journalLines.map(line=>{const account=accounts.find(x=>x.id===line.account_id);return <tr key={line.id}><td data-label={ar?"الحساب":"Account"}>{line.account_code||account?.account_code||""} · {account?(ar?account.name_ar:account.name_en||account.name_ar):"—"}</td><td data-label={t.notes} style={{whiteSpace:"normal",minWidth:150}}>{originalNote(line.description)}</td><td data-label={t.debit} style={{whiteSpace:"nowrap"}}>{Number(line.debit)>0?fmt(Number(line.debit)/Number(line.exchange_rate||1),currency):"—"}</td><td data-label={t.credit} style={{whiteSpace:"nowrap"}}>{Number(line.credit)>0?fmt(Number(line.credit)/Number(line.exchange_rate||1),currency):"—"}</td></tr>;})}</tbody><tfoot><tr><th>{ar?"الإجمالي":"Total"}: {journalLines.length}</th><th/><th>{fmt(journalLines.reduce((s,line)=>s+(Number(line.exchange_rate)>0?Number(line.debit||0)/Number(line.exchange_rate):0),0),currency)}</th><th>{fmt(journalLines.reduce((s,line)=>s+(Number(line.exchange_rate)>0?Number(line.credit||0)/Number(line.exchange_rate):0),0),currency)}</th></tr></tfoot></table></div>}</>;
 }
 async function openVoucherDetails(v:Voucher,preloadedAllocations?:Allocation[],preloadedAccountAllocations?:VoucherAccountAllocation[]){
  setVoucherEditing(false);
  setSelectedVoucher(v);setSelectedTenders([]);setJournalLines([]);setJournalLinesJournalId("");setVoucherEditDraft({document_date:v.document_date,amount:String(v.amount),bank_fees:v.bank_fees?String(v.bank_fees):"",reference_number:v.reference_number||"",notes:v.notes||"",party_id:v.party_id||"",cash_box_id:v.cash_box_id||"",bank_account_id:v.bank_account_id||"",wallet_account_id:v.wallet_account_id||"",reason:""});const currentAllocations=(preloadedAllocations||allocations).filter(a=>a.cash_document_id===v.id);const currentAccountAllocations=(preloadedAccountAllocations||voucherAccountAllocations).filter(a=>a.cash_document_id===v.id);setVoucherMatchDraft({party_id:v.party_id||"",invoice_allocations:currentAllocations.map(a=>({invoice_document_id:a.invoice_document_id,allocated_amount:String(a.allocated_amount)})),account_allocations:currentAccountAllocations.map(a=>({account_id:a.account_id,allocated_amount:String(a.allocated_amount),memo:a.memo||""})),production_order_id:v.production_order_id||"",subcontract_job_id:v.subcontract_job_id||""});setVoucherMatchDirty(false);setError("");setNotice("");
  if(!db)return;
  const {data,error}=await db.from("cash_document_tenders").select("id,payment_method,cash_box_id,bank_account_id,wallet_account_id,currency_code,exchange_rate,amount,reference_number").eq("cash_document_id",v.id).order("created_at",{ascending:false});
  if(!error)setSelectedTenders((data||[]) as TenderRow[]);
 }
 useEffect(()=>{
  if(!initialVoucherId||!isActive||!db)return;
  let alive=true;
  void(async()=>{
   try{
    const [voucherRes,allocRes,accountRes]=await Promise.all([
     db.from("cash_documents").select("id,document_number,document_date,document_type,party_id,payment_method,cash_box_id,bank_account_id,wallet_account_id,currency_code,exchange_rate,amount,bank_fees,bank_fees_account_id,discount_amount,reference_number,notes,status,journal_id,posted_at,production_order_id,subcontract_job_id").eq("id",initialVoucherId).maybeSingle(),
     db.from("cash_document_allocations").select("cash_document_id,invoice_document_id,allocated_amount").eq("cash_document_id",initialVoucherId),
     db.from("cash_document_account_allocations").select("id,cash_document_id,account_id,allocated_amount,memo").eq("cash_document_id",initialVoucherId)
    ]);
    if(!alive)return;
    if(voucherRes.error)throw voucherRes.error;if(allocRes.error)throw allocRes.error;if(accountRes.error)throw accountRes.error;
    if(!voucherRes.data)return;
    const voucher=voucherRes.data as Voucher;
    const loadedAllocations=(allocRes.data||[]) as Allocation[];
    const loadedAccountAllocations=(accountRes.data||[]) as VoucherAccountAllocation[];
    setAllocations(prev=>[...prev.filter(a=>a.cash_document_id!==voucher.id),...loadedAllocations]);
    setVoucherAccountAllocations(prev=>[...prev.filter(a=>a.cash_document_id!==voucher.id),...loadedAccountAllocations]);
    if(vouchersOnly){
     const side=voucher.document_type==="receipt"||voucher.document_type==="supplier_refund"?"receipt":"payment";
     if(side!==voucherSide)setVoucherSide(side);
    }
    await openVoucherDetails(voucher,loadedAllocations,loadedAccountAllocations);
    onVoucherOpened?.();
   }catch(e){if(alive)setError(getDatabaseError(e,language));}
  })();
  return ()=>{alive=false;};
 },[initialVoucherId,isActive]);

 async function saveVoucherMatch():Promise<boolean>{
  if(!db||!selectedVoucher||selectedVoucher.status!=="draft"||!canWrite)return false;
  const invoiceRows=voucherMatchDraft.invoice_allocations.filter(a=>a.invoice_document_id&&Number(a.allocated_amount)>0).map(a=>({invoice_document_id:a.invoice_document_id,allocated_amount:Number(a.allocated_amount)}));
  const accountRows=voucherMatchDraft.account_allocations.filter(a=>a.account_id&&Number(a.allocated_amount)>0).map(a=>({account_id:a.account_id,allocated_amount:Number(a.allocated_amount),memo:a.memo||null}));
  const invoiceTotal=invoiceRows.reduce((sum,a)=>sum+a.allocated_amount,0),accountTotal=accountRows.reduce((sum,a)=>sum+a.allocated_amount,0);
  const accountMode=accountRows.length>0;
  const orderMode=selectedVoucher.document_type==="payment"&&draftOrderSelected;
  if(orderMode&&(voucherMatchDraft.party_id||invoiceRows.length>0||accountRows.length>0)){setError(t.costOrderExclusive);return false;}
  if(!orderMode&&(voucherMatchDraft.production_order_id||voucherMatchDraft.subcontract_job_id)){setError(t.costOrderExclusive);return false;}
  if(!orderMode&&(accountMode? (!!voucherMatchDraft.party_id||invoiceRows.length>0||Math.abs(accountTotal-Number(selectedVoucher.amount))>=0.005):(!voucherMatchDraft.party_id||(invoiceRows.length>0&&Math.abs(invoiceTotal-Number(selectedVoucher.amount))>=0.005)))){setError(ar?"وزّع كامل قيمة السند على فواتير أو حسابات مقابلة، ولا تخلط بين النوعين.":"Allocate the full voucher amount to invoices or ledger accounts, and do not mix the two.");return false;}
  setVoucherMatchSaving(true);setError("");setNotice("");
  try{
   if(orderMode){
    const {error}=await db.rpc("set_cash_document_cost_order",{p_cash_document_id:selectedVoucher.id,p_production_order_id:voucherMatchDraft.production_order_id||null,p_subcontract_job_id:voucherMatchDraft.subcontract_job_id||null});
    if(error)throw error;
    setSelectedVoucher(v=>v?{...v,party_id:"",production_order_id:voucherMatchDraft.production_order_id||null,subcontract_job_id:voucherMatchDraft.subcontract_job_id||null}:v);
   }else{
    const {error}=await db.rpc("update_cash_document_draft_match_multi",{p_cash_document_id:selectedVoucher.id,p_party_id:accountMode?null:voucherMatchDraft.party_id,p_invoice_allocations:accountMode?[]:invoiceRows,p_account_allocations:accountMode?accountRows:[]});
    if(error)throw error;
    setSelectedVoucher(v=>v?{...v,party_id:accountMode?"":voucherMatchDraft.party_id,production_order_id:null,subcontract_job_id:null}:v);
   }
   setVoucherMatchDraft(v=>({...v,production_order_id:orderMode?v.production_order_id:"",subcontract_job_id:orderMode?v.subcontract_job_id:"",party_id:orderMode?"":v.party_id}));
   setNotice(ar?"تم حفظ توزيع السند ومطابقته.":"Voucher allocations and matching saved.");
   setVoucherMatchDirty(false);
   setVoucherEditing(false);
   await load();
   return true;
  }catch(e){setError(getDatabaseError(e,language));return false;}
  finally{setVoucherMatchSaving(false);}
 }
 async function saveVoucherMatchAndPost(){
  if(!db||!selectedVoucher)return;
  const saved=await saveVoucherMatch();
  if(!saved||!db)return;
  const id=selectedVoucher.id;
  const approved=await db.rpc("approve_cash_document",{p_cash_document_id:id});
  if(approved.error){setError(getDatabaseError(approved.error,language));return;}
  const posted=await db.rpc("post_cash_document",{p_cash_document_id:id});
  if(posted.error){setError(getDatabaseError(posted.error,language));return;}
  setSelectedVoucher(v=>v?{...v,status:"posted"}:v);
  setNotice(ar?"تم حفظ المطابقة وترحيل السند مع القيد.":"Matching saved and the voucher posted with its journal.");
  await load();
 }
 async function saveVoucherEdit(){
  if(!db||!selectedVoucher||!canWrite)return;
  const amount=Number(voucherEditDraft.amount);
  const editFees=selectedVoucher.payment_method==="cash"?0:(voucherEditDraft.bank_fees===""?0:Number(voucherEditDraft.bank_fees));
  if(!voucherEditDraft.document_date||!Number.isFinite(amount)||amount<=0){setError(t.required);return;}
  if(!Number.isFinite(editFees)||editFees<0||editFees>amount){setError(t.bankFeesTooHigh);return;}
   if(selectedVoucher.status==="posted"&&!voucherEditDraft.reason.trim()){setError(ar?"اكتب سبب تعديل السند المرحل.":"Enter a reason for editing the posted voucher.");return;}
  setVoucherEditSaving(true);setError("");setNotice("");
  try{
   const {error}=await (selectedVoucher.status==="posted"?db.rpc("edit_posted_cash_document",{p_cash_document_id:selectedVoucher.id,p_party_id:voucherEditDraft.party_id||null,p_cash_box_id:voucherEditDraft.cash_box_id||null,p_bank_account_id:voucherEditDraft.bank_account_id||null,p_wallet_account_id:voucherEditDraft.wallet_account_id||null,p_document_date:voucherEditDraft.document_date,p_amount:amount,p_reference_number:voucherEditDraft.reference_number||null,p_notes:voucherEditDraft.notes||null,p_reason:voucherEditDraft.reason.trim(),p_bank_fees:editFees}):db.rpc("update_cash_document_draft_header",{p_cash_document_id:selectedVoucher.id,p_document_date:voucherEditDraft.document_date,p_amount:amount,p_reference_number:voucherEditDraft.reference_number||null,p_notes:voucherEditDraft.notes||null}));
   if(error)throw error;
   if(selectedVoucher.status!=="posted"&&editFees!==Number(selectedVoucher.bank_fees||0)){
    const {error:feeError}=await db.rpc("set_cash_document_bank_fees",{p_cash_document_id:selectedVoucher.id,p_bank_fees:editFees});
    if(feeError)throw feeError;
   }
   setSelectedVoucher(v=>v?{...v,document_date:voucherEditDraft.document_date,amount,bank_fees:editFees,reference_number:voucherEditDraft.reference_number||null,notes:voucherEditDraft.notes||null,party_id:voucherEditDraft.party_id||v.party_id,cash_box_id:voucherEditDraft.cash_box_id||v.cash_box_id,bank_account_id:voucherEditDraft.bank_account_id||v.bank_account_id,wallet_account_id:voucherEditDraft.wallet_account_id||v.wallet_account_id}:v);
   setVoucherEditing(false);
   setNotice(ar?"تم تحديث بيانات السند.":"Voucher details updated.");
   await load();
  }catch(e){setError(getDatabaseError(e,language));}
  finally{setVoucherEditSaving(false);}
 }
  function openTransferDetails(tr:Transfer){
   setTransferEditing(false);
   setSelectedTransfer(tr);setError("");setNotice("");
   setTransferEditDraft({transfer_date:tr.transfer_date,amount:String(tr.amount),reference_number:tr.reference_number||"",notes:tr.notes||"",source_id:tr.source_cash_box_id||tr.source_bank_account_id||"",destination_id:tr.destination_cash_box_id||tr.destination_bank_account_id||"",reason:""});
  }
  async function saveTransferEdit(){
   if(!db||!selectedTransfer||selectedTransfer.status!=="posted"||!canWrite)return;
   const amount=Number(transferEditDraft.amount);
   if(!transferEditDraft.transfer_date||!Number.isFinite(amount)||amount<=0||!transferEditDraft.source_id||!transferEditDraft.destination_id){setError(t.required);return;}
   if(!transferEditDraft.reason.trim()){setError(ar?"اكتب سبب تعديل التحويل المرحل.":"Enter a reason for editing the posted transfer.");return;}
   setTransferEditSaving(true);setError("");setNotice("");
   try{
    const {error}=await db.rpc("edit_posted_cash_transfer",{p_transfer_id:selectedTransfer.id,p_transfer_date:transferEditDraft.transfer_date,p_source_cash_box_id:selectedTransfer.source_type==="cash"?transferEditDraft.source_id:null,p_source_bank_account_id:selectedTransfer.source_type==="cash"?null:transferEditDraft.source_id,p_destination_cash_box_id:selectedTransfer.destination_type==="cash"?transferEditDraft.destination_id:null,p_destination_bank_account_id:selectedTransfer.destination_type==="cash"?null:transferEditDraft.destination_id,p_amount:amount,p_reference_number:transferEditDraft.reference_number||null,p_notes:transferEditDraft.notes||null,p_reason:transferEditDraft.reason.trim()});
    if(error)throw error;
    setSelectedTransfer(v=>v?{...v,transfer_date:transferEditDraft.transfer_date,amount,reference_number:transferEditDraft.reference_number||null,notes:transferEditDraft.notes||null,source_cash_box_id:v.source_type==="cash"?transferEditDraft.source_id:v.source_cash_box_id,source_bank_account_id:v.source_type==="cash"?v.source_bank_account_id:transferEditDraft.source_id,destination_cash_box_id:v.destination_type==="cash"?transferEditDraft.destination_id:v.destination_cash_box_id,destination_bank_account_id:v.destination_type==="cash"?v.destination_bank_account_id:transferEditDraft.destination_id}:v);
    setTransferEditing(false);
    setNotice(ar?"تم تحديث التحويل المرحل وإنشاء قيد عكسي وقيد معدَّل.":"Posted transfer updated with a reversal and adjusted journal.");
    await load();
   }catch(e){setError(getDatabaseError(e,language));}
   finally{setTransferEditSaving(false);}
  }


 function updateVoucherInvoiceAllocation(index:number,patch:Partial<VoucherInvoiceMatchDraft>){
  setVoucherMatchDraft(v=>({...v,invoice_allocations:v.invoice_allocations.map((row,i)=>i===index?{...row,...patch}:row)}));setVoucherMatchDirty(true);
 }
 function updateVoucherAccountAllocation(index:number,patch:Partial<VoucherAccountMatchDraft>){
  setVoucherMatchDraft(v=>({...v,account_allocations:v.account_allocations.map((row,i)=>i===index?{...row,...patch}:row)}));setVoucherMatchDirty(true);
 }
 function addVoucherInvoiceAllocation(){
  setVoucherMatchDraft(v=>({...v,production_order_id:"",subcontract_job_id:"",account_allocations:[],invoice_allocations:[...v.invoice_allocations,{invoice_document_id:"",allocated_amount:""}]}));setVoucherMatchDirty(true);
 }
 function addVoucherAccountAllocation(){
  if(!selectedVoucher)return;
  setVoucherMatchDraft(v=>({...v,party_id:"",production_order_id:"",subcontract_job_id:"",invoice_allocations:[],account_allocations:[...v.account_allocations,{account_id:"",allocated_amount:String(Math.max(0,Number(selectedVoucher.amount)-v.account_allocations.reduce((sum,a)=>sum+Number(a.allocated_amount||0),0))),memo:""}]}));setVoucherMatchDirty(true);
 }

 async function action(id:string,actionName:"approve"|"post"|"cancel"){
  if(actionName==="post"&&!await confirmOnTouch(ar?"تأكيد ترحيل السند؟ لا يمكن التراجع بعد الترحيل.":"Post this voucher? Posting cannot be undone."))return;
  if(!db)return;setSaving(true);setError("");setNotice("");setActiveVoucher(id);
  try{const {error}=await db.rpc(actionName==="approve"?"approve_cash_document":actionName==="post"?"post_cash_document":"cancel_cash_document",{p_cash_document_id:id});if(error)throw error;setNotice(actionName==="approve"?t.approvedMsg:actionName==="post"?t.postedMsg:t.cancelledMsg);const {data:updated,error:refreshError}=await db.from("cash_documents").select("status,journal_id,posted_at").eq("id",id).maybeSingle();if(!refreshError&&updated)setSelectedVoucher(v=>v&&v.id===id?{...v,status:updated.status,journal_id:updated.journal_id,posted_at:updated.posted_at}:v);await load();}
  catch(e){setError(getDatabaseError(e,language));}finally{setSaving(false);setActiveVoucher("");}
 }

 function openDiscount(v:Voucher){
  const invoiceId=v.production_order_id||v.subcontract_job_id?"":(allocations.find(a=>a.cash_document_id===v.id)?.invoice_document_id||"");
  setDiscountDraft({amount:"",invoice_id:invoiceId,reason:""});setDiscountOpen(true);setError("");setNotice("");
 }
 async function saveDiscount(e:FormEvent<HTMLFormElement>){
  e.preventDefault();if(!db||!selectedVoucher)return;
  const amount=Number(discountDraft.amount);
  if(!Number.isFinite(amount)||amount<=0||!discountDraft.reason.trim()){setError(t.discountRequired);return;}
  setDiscountSaving(true);setError("");setNotice("");
  try{
   const {error}=await db.rpc("record_cash_document_discount",{p_cash_document_id:selectedVoucher.id,p_discount_amount:amount,p_invoice_document_id:(selectedVoucher.production_order_id||selectedVoucher.subcontract_job_id)?null:(discountDraft.invoice_id||null),p_reason:discountDraft.reason.trim()});
   if(error)throw error;
   setSelectedVoucher(v=>v?{...v,discount_amount:Number(v.discount_amount||0)+amount}:v);
   setDiscountOpen(false);setNotice(t.discountSaved);await load(true);
  }catch(err){setError(getDatabaseError(err,language));}finally{setDiscountSaving(false);}
 }

 async function saveCashBox(e:FormEvent<HTMLFormElement>){
  e.preventDefault();if(!db)return;if(!canSetup||!cashDraft.name_ar.trim()||!cashDraft.name_en.trim()||!cashDraft.gl_account_id){setError(t.required);return;}if(!isValidTreasuryGlAccount(cashDraft.gl_account_id)){setError(t.invalidGlAccount);return;}
  setSaving(true);setError("");
  try{const scope=await getErpScope();const {error}=await db.from("cash_boxes").insert({branch_id:scope.branchId,account_code:cashDraft.account_code.trim().toUpperCase(),name_ar:cashDraft.name_ar.trim(),name_en:cashDraft.name_en.trim(),currency_code:cashDraft.currency_code,gl_account_id:cashDraft.gl_account_id,is_active:true});if(error)throw error;setModal(null);setNotice(t.saved);await load();}
  catch(e){setError(getDatabaseError(e,language));}finally{setSaving(false);}
 }
 function changeTransferSourceType(type:string){
  
  setTransferDraft(v=>({...v,source_type:type,source_id:"",currency_code:"",exchange_rate:"",
   destination_id:""}));
 }
 function changeTransferDestinationType(type:string){
  
  setTransferDraft(v=>({...v,destination_type:type,destination_id:""}));
 }
 async function createTransfer(e:FormEvent<HTMLFormElement>){
  e.preventDefault();if(!db||!transferSource||!transferDestination)return;
  const amount=Number(transferDraft.amount),rate=transferDraft.currency_code===baseCurrency?1:Number(transferDraft.exchange_rate);
  if(transferSource.id===transferDestination.id||transferSource.currency_code!==transferDestination.currency_code||transferSource.currency_code!==transferDraft.currency_code||amount<=0||rate<=0){setError(t.required);return;}
  setSaving(true);setError("");
  try{const scope=await getErpScope();const number=await nextDocumentNumber("TR");
   const {error}=await db.rpc("create_cash_transfer_draft",{p_organization_id:scope.organizationId,p_branch_id:scope.branchId,p_transfer_number:number,p_transfer_date:transferDraft.date,p_source_type:transferDraft.source_type==="wallet"?"bank":transferDraft.source_type,p_source_id:transferDraft.source_type==="wallet"?(wallets.find(w=>w.id===transferDraft.source_id)?.legacy_bank_account_id||""):transferDraft.source_id,p_destination_type:transferDraft.destination_type==="wallet"?"bank":transferDraft.destination_type,p_destination_id:transferDraft.destination_type==="wallet"?(wallets.find(w=>w.id===transferDraft.destination_id)?.legacy_bank_account_id||""):transferDraft.destination_id,p_currency_code:transferDraft.currency_code,p_exchange_rate:rate,p_amount:amount,p_reference_number:transferDraft.reference||null,p_notes:transferDraft.notes||null});
   if(error)throw error;setModal(null);setNotice(t.saved);await load();
  }catch(e){setError(getDatabaseError(e,language));}finally{setSaving(false);}
 }
 async function transferAction(id:string,actionName:"post"|"cancel"){
  if(!db)return;setSaving(true);setError("");
  try{const {error}=await db.rpc(actionName==="post"?"post_cash_transfer":"cancel_cash_transfer",{p_transfer_id:id});if(error)throw error;setNotice(actionName==="post"?t.postedMsg:t.cancelledMsg);await load();}
  catch(e){setError(getDatabaseError(e,language));}finally{setSaving(false);}
 }
 async function createRecon(e:FormEvent<HTMLFormElement>){
  e.preventDefault();if(!db||!reconDraft.bank_account_id)return;setSaving(true);setError("");
  try{const {data,error}=await db.rpc("create_bank_reconciliation",{p_bank_account_id:reconDraft.bank_account_id,p_statement_date:reconDraft.statement_date,p_opening_balance:Number(reconDraft.opening),p_closing_balance:Number(reconDraft.closing),p_notes:reconDraft.notes||null});if(error)throw error;setModal(null);setSelectedReconId(data);setTab("reconciliation");setNotice(t.saved);await load();}
  catch(e){setError(getDatabaseError(e,language));}finally{setSaving(false);}
 }
 async function addReconLine(e:FormEvent<HTMLFormElement>){
  e.preventDefault();if(!db||!selectedReconId)return;setSaving(true);setError("");
  try{const {error}=await db.rpc("add_bank_reconciliation_line",{p_reconciliation_id:selectedReconId,p_transaction_date:lineDraft.date,p_description:lineDraft.description||null,p_statement_debit:Number(lineDraft.debit),p_statement_credit:Number(lineDraft.credit),p_reference:lineDraft.reference||null});if(error)throw error;setModal(null);setNotice(t.saved);await load();}
  catch(e){setError(getDatabaseError(e,language));}finally{setSaving(false);}
 }
 async function matchReconLine(lineId:string){
  if(!db||!matching[lineId])return;setSaving(true);setError("");
  try{const selected=matching[lineId];const isTransfer=selected.startsWith("transfer:");const {error}=await db.rpc(isTransfer?"match_bank_reconciliation_transfer_line":"match_bank_reconciliation_line",{p_line_id:lineId,[isTransfer?"p_cash_transfer_id":"p_cash_document_id"]:selected.slice(selected.indexOf(":")+1)});if(error)throw error;setNotice(t.matched);await load();}
  catch(e){setError(getDatabaseError(e,language));}finally{setSaving(false);}
 }
 async function completeRecon(){
  if(!db||!selectedReconId)return;setSaving(true);setError("");
  try{const {error}=await db.rpc("complete_bank_reconciliation",{p_reconciliation_id:selectedReconId});if(error)throw error;setNotice(t.completed);await load();}
  catch(e){setError(getDatabaseError(e,language));}finally{setSaving(false);}
 }
 async function saveBank(e:FormEvent<HTMLFormElement>){
  e.preventDefault();if(!db)return;if(!canSetup||!bankDraft.bank_code.trim()||!bankDraft.bank_name_ar.trim()||!bankDraft.bank_name_en.trim()||!bankDraft.account_name.trim()||!bankDraft.gl_account_id){setError(t.required);return;}if(!isValidTreasuryGlAccount(bankDraft.gl_account_id)){setError(t.invalidGlAccount);return;}
  setSaving(true);setError("");
  try{const scope=await getErpScope();const {error}=await db.from("bank_accounts").insert({branch_id:scope.branchId,bank_code:bankDraft.bank_code.trim().toUpperCase(),bank_name_ar:bankDraft.bank_name_ar.trim(),bank_name_en:bankDraft.bank_name_en.trim(),account_name:bankDraft.account_name.trim(),account_number:bankDraft.account_number||null,iban:bankDraft.iban||null,currency_code:bankDraft.currency_code,gl_account_id:bankDraft.gl_account_id,is_active:true});if(error)throw error;setModal(null);setNotice(t.saved);await load();}
  catch(e){setError(getDatabaseError(e,language));}finally{setSaving(false);}}
  async function saveWallet(e:FormEvent<HTMLFormElement>){e.preventDefault();if(!db)return;if(!canSetup||!walletDraft.wallet_code.trim()||!walletDraft.name_ar.trim()||!walletDraft.name_en.trim()||!walletDraft.gl_account_id){setError(t.required);return;}if(!isValidTreasuryGlAccount(walletDraft.gl_account_id)){setError(t.invalidGlAccount);return;}setSaving(true);setError("");
  try{const scope=await getErpScope();const {error}=await db.from("wallet_accounts").insert({organization_id:scope.organizationId,branch_id:scope.branchId,wallet_code:walletDraft.wallet_code.trim().toUpperCase(),provider_code:walletDraft.provider_code.trim()||"other",name_ar:walletDraft.name_ar.trim(),name_en:walletDraft.name_en.trim(),wallet_number:walletDraft.wallet_number||null,currency_code:walletDraft.currency_code,gl_account_id:walletDraft.gl_account_id,legacy_bank_account_id:walletDraft.legacy_bank_account_id||null,is_active:true});if(error)throw error;setModal(null);setNotice(t.saved);await load();}
  catch(err){setError(getDatabaseError(err,language));}finally{setSaving(false);}}
 const voucherInvoiceLabel=(id:string)=>{const voucher=vouchers.find(v=>v.id===id);if(voucher?.document_type==="customer_refund"||voucher?.document_type==="supplier_refund")return t.returnCredit;return allocations.filter(a=>a.cash_document_id===id).map(a=>{const inv=invoices.find(x=>x.id===a.invoice_document_id);return (shortDocumentNumber(inv?.document_number||"—"))+" · "+Number(a.allocated_amount).toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})+(inv?.currency_code?"\u00A0"+currencyLabel(inv.currency_code,ar):"");}).join(" / ")||"—";};
 const statusLabel=(s:string)=>s==="posted"?t.posted:s==="approved"?t.approved:s==="cancelled"?t.cancelled:t.draft;
 function buildVoucherInvoiceData(): InvoiceDocumentData | null {
  if (!selectedVoucher) return null;
  const branding = getCachedBranding();
  const isReceipt = selectedVoucher.document_type === "receipt" || selectedVoucher.document_type === "customer_refund";
  const title = selectedVoucher.document_type === "receipt" ? (ar ? "سند قبض" : "Receipt Voucher")
    : selectedVoucher.document_type === "payment" ? (ar ? "سند صرف" : "Payment Voucher")
    : selectedVoucher.document_type === "customer_refund" ? (ar ? "رد نقدي لعميل" : "Customer Refund")
    : (ar ? "تحصيل من مورد" : "Supplier Refund");
  const method = selectedVoucher.payment_method === "cash" ? t.cashMethod
    : selectedVoucher.payment_method === "check" ? t.checkMethod
    : selectedVoucher.payment_method === "wallet" ? t.walletMethod
    : selectedVoucher.payment_method === "mixed" ? t.mixed : t.bankMethod;
  const account = selectedVoucher.cash_box_id
    ? (ar ? cashBoxes.find(x => x.id === selectedVoucher.cash_box_id)?.name_ar : cashBoxes.find(x => x.id === selectedVoucher.cash_box_id)?.name_en)
    : selectedVoucher.bank_account_id
      ? banks.find(x => x.id === selectedVoucher.bank_account_id)?.account_name
      : selectedVoucher.payment_method === "wallet" ? (ar ? "محفظة إلكترونية" : "E-wallet") : undefined;
  const meta: Array<[string, string]> = [];
  if (account) meta.push([ar ? "الحساب" : "Account", account]);
  meta.push([ar ? "طريقة الدفع" : "Payment Method", method]);
  if (selectedVoucher.reference_number) meta.push([ar ? "المرجع" : "Reference", selectedVoucher.reference_number]);
  if (Number(selectedVoucher.discount_amount || 0) > 0) {
    meta.push([ar ? "خصم عند السداد" : "Settlement discount", Number(selectedVoucher.discount_amount || 0).toLocaleString("en-US", { maximumFractionDigits: 2 })]);
    meta.push([ar ? "الصافي المدفوع/المقبوض" : "Net paid / received", Number(selectedVoucher.amount || 0).toLocaleString("en-US", { maximumFractionDigits: 2 })]);
  }
  if (selectedVoucher.production_order_id || selectedVoucher.subcontract_job_id) {
    meta.push([ar ? "أمر التكلفة" : "Cost Order", costOrderLabel(selectedVoucher.production_order_id, selectedVoucher.subcontract_job_id, selectedVoucher.production_order_number, selectedVoucher.subcontract_job_number)]);
  }
  return {
    kind: isReceipt ? "sales" : "purchase",
    language,
    companyName: companyDisplayName(branding, language),
    logoUrl: companyLogoUrl || branding.logoUrl || undefined,
    partyName: voucherShareParty(selectedVoucher) || voucherPartyLabel(selectedVoucher),
    documentNumber: shortDocumentNumber(selectedVoucher.document_number),
    documentNumberLabel: ar ? "رقم السند" : "Voucher No.",
    documentTitle: title,
    documentDateLabel: formatDate(selectedVoucher.document_date),
    statusLabel: statusLabel(selectedVoucher.status),
    currency: selectedVoucher.currency_code,
    lines: [{
      name: title,
      quantity: 1,
      unit: ar ? "سند" : "voucher",
      unitPrice: (Number(selectedVoucher.amount) || 0) + (Number(selectedVoucher.discount_amount) || 0),
      discount: Number(selectedVoucher.discount_amount) || 0,
      total: (Number(selectedVoucher.amount) || 0) + (Number(selectedVoucher.discount_amount) || 0),
    }],
    notes: originalNote(selectedVoucher.notes) || undefined,
    metaFields: meta,
  };
 }
 async function shareVoucherPdf(format: ShareDocumentFormat = "pdf"){
  if(!selectedVoucher)return;
  setPdfBusy(true);setError("");
  try{
   const data = buildVoucherInvoiceData();
   const result = data
     ? await shareInvoiceDocument(data, format)
     : await shareDocumentFile(voucherPdfRef.current!, { partyName: voucherShareParty(selectedVoucher), dateLabel: formatDate(selectedVoucher.document_date), fallbackTitle: ar ? "سند خزينة" : "Cash voucher" }, format);
   if(result==="shared")setNotice((ar?"تم فتح خيارات مشاركة المستند.":"Document sharing options opened."));
   else if(result==="downloaded")setNotice((ar?"تم تنزيل المستند على جهازك.":"Document downloaded to your device."));
   else if(result==="printed")setNotice(ar?"تم فتح مستند الطباعة — احفظه بصيغة PDF.":"Print document opened — save it as PDF.");
  }catch(error){setError(getDatabaseError(error,language));}
  finally{setPdfBusy(false);}
 }

 return <section>
  {treasuryLocked&&<div className="notice"><span className="notice-dot"/>{treasuryLockedHint}</div>}
  <div className="module-toolbar"><div><h2>{vouchersOnly?t.vouchers:t.title}</h2><p>{vouchersOnly?(ar?"سندات القبض في تاب «قبض» وسندات الصرف في تاب «صرف»، وكلها مرتبطة بالفواتير والقيود المحاسبية.":"Receipts are under the Receipts tab and payments under the Payments tab, all linked to invoices and journals."):t.subtitle}</p></div></div>
  {vouchersOnly&&<div className="vouchers-filter-row"><div className="inventory-tabs"><button type="button" className={voucherSide==="receipt"?"selected":""} onClick={()=>setVoucherSide("receipt")}>{t.receipt}</button><button type="button" className={voucherSide==="payment"?"selected":""} onClick={()=>setVoucherSide("payment")}>{t.payment}</button></div><div className="user-search"><Search size={16}/><input type="search" className="catalog-search" value={query} onChange={e=>setQuery(e.target.value)} placeholder={t.search}/></div>{<button className="catalog-button primary" disabled={treasuryLocked} title={treasuryLocked?treasuryLockedHint:undefined} onClick={()=>openVoucher(voucherSide)}><Plus size={15}/>{voucherSide==="receipt"?t.addReceipt:t.addPayment}</button>}<DateRangeFilter language={language} onChange={(from,to)=>setDateRange({from,to})} onExport={exportTreasury}/></div>}
  {notice&&<div className="auth-message success">{notice}</div>}{error&&<div className="auth-message error" role="alert">{error}</div>}
  {!vouchersOnly&&<div className="catalog-summary"><button type="button" className="treasury-summary-card" onClick={()=>setTab("cash")}><span>{t.cashTotal}</span><strong>{fmtCard(cashTotal,baseCurrency)}</strong></button><button type="button" className="treasury-summary-card" onClick={()=>setTab("banks")}><span>{t.bankTotal}</span><strong>{fmtCard(bankTotal,baseCurrency)}</strong></button><button type="button" className="treasury-summary-card" onClick={()=>setTab("wallets")}><span>{ar?"إجمالي أرصدة المحافظ":"Total Wallet Balance"}</span><strong>{fmtCard(walletTotal,baseCurrency)}</strong></button><button type="button" className="treasury-summary-card" onClick={()=>onOpenVouchers?onOpenVouchers():setTab("vouchers")}><span>{t.vouchersCount}</span><strong>{voucherCount}</strong></button></div>}
  {!vouchersOnly&&<div className="inventory-tabs treasury-tabs">{(["wallets","banks","cash","transfers","reconciliation"] as const).map(v=><button key={v} className={tab===v?"selected":""} onClick={()=>setTab(v)}>{t[v]}</button>)}<div className="treasury-tab-actions"><div className="user-search"><Search size={16}/><input type="search" className="catalog-search" value={query} onChange={e=>setQuery(e.target.value)} placeholder={t.search}/></div>{(tab==="cash"||tab==="banks"||tab==="wallets")&&<button className="catalog-button export-excel-button" onClick={exportTreasury}><FileSpreadsheet size={15}/>{ar?"تصدير Excel":"Export Excel"}</button>}{canSetup&&(tab==="cash"||tab==="banks"||tab==="wallets")&&<button className="catalog-button primary" onClick={()=>{setError("");setModal(tab==="cash"?"cashBox":tab==="banks"?"bank":"wallet");}} disabled={!availableGlAccounts.length||!currencies.length}><Plus size={14}/>{t.addAccount}</button>}</div></div>}
  
  {!vouchersOnly&&(tab==="vouchers"||tab==="transfers")&&<DateRangeFilter language={language} onChange={(from,to)=>setDateRange({from,to})}/>}
  <div className="panel catalog-table-panel">
   {tab==="cash"&&<div className="table-wrap"><table><thead><tr>{sortableTh(t.code,"cash:code")}{sortableTh(t.account,"cash:name")}{sortableTh(t.currency,"cash:currency")}{sortableTh(t.balance,"cash:balance")}<th>{t.actions}</th></tr></thead><tbody>{sortedCashBoxes.map(x=><tr key={x.id} className="clickable-document-row" tabIndex={0} onClick={()=>void openAccountStatement("cash",x.id,x.gl_account_id,x.account_code,ar?x.name_ar:(x.name_en||x.name_ar),x.currency_code)} onKeyDown={e=>{if((e.target as HTMLElement).closest('button,a,input,select,textarea'))return;if(e.key==="Enter"||e.key===" "){e.preventDefault();void openAccountStatement("cash",x.id,x.gl_account_id,x.account_code,ar?x.name_ar:(x.name_en||x.name_ar),x.currency_code);}}}><td className="document-number">{x.account_code}</td><td><button type="button" className="product-name-link" onClick={e=>{e.stopPropagation();void openAccountStatement("cash",x.id,x.gl_account_id,x.account_code,ar?x.name_ar:(x.name_en||x.name_ar),x.currency_code);}} title={ar?"عرض حركات الحساب":"Show account transactions"}><strong>{ar?x.name_ar:x.name_en}</strong></button></td><td>{currencyLabel(x.currency_code,ar)}</td><td>{fmt(balanceFor(x.gl_account_id),x.currency_code)}</td><td>{hasOpening("cash",x.id)&&<span className="stock-pill">{t.openingRecorded}</span>}</td></tr>)}</tbody><tfoot><tr><th>{ar?"الإجمالي":"Total"}: {activeCashBoxes.length}</th><th/><th/><th>{new Set(activeCashBoxes.map(x=>x.currency_code)).size<=1?fmt(activeCashBoxes.reduce((s,x)=>s+Number(balanceFor(x.gl_account_id)||0),0),activeCashBoxes[0]?.currency_code||""):"—"}</th><th/></tr></tfoot></table>{loading&&<div className="empty-state">{ar?"جارٍ التحميل...":"Loading..."}</div>}{!loading&&!activeCashBoxes.length&&<div className="empty-state">{accounts.length?t.noCash:t.noAccounts}</div>}</div>}
   {tab==="wallets"&&<div className="table-wrap"><table><thead><tr>{sortableTh(t.code,"wallet:code")}{sortableTh(t.account,"wallet:name")}{sortableTh(t.currency,"wallet:currency")}{sortableTh(t.balance,"wallet:balance")}<th>{t.actions}</th></tr></thead><tbody>{sortedWallets.map(x=><tr key={x.id} className="clickable-document-row" tabIndex={0} onClick={()=>void openAccountStatement("wallet",x.id,x.gl_account_id,x.wallet_code,ar?x.name_ar:(x.name_en||x.name_ar),x.currency_code)} onKeyDown={e=>{if((e.target as HTMLElement).closest('button,a,input,select,textarea'))return;if(e.key==="Enter"||e.key===" "){e.preventDefault();void openAccountStatement("wallet",x.id,x.gl_account_id,x.wallet_code,ar?x.name_ar:(x.name_en||x.name_ar),x.currency_code);}}}><td className="document-number">{x.wallet_code}</td><td><button type="button" className="product-name-link" onClick={e=>{e.stopPropagation();void openAccountStatement("wallet",x.id,x.gl_account_id,x.wallet_code,ar?x.name_ar:(x.name_en||x.name_ar),x.currency_code);}} title={ar?"عرض حركات الحساب":"Show account transactions"}><strong>{ar?x.name_ar:x.name_en}</strong></button></td><td>{currencyLabel(x.currency_code,ar)}</td><td>{fmt(balanceFor(x.gl_account_id),x.currency_code)}</td><td>{canSetup&&<button className="catalog-button" disabled={saving} onClick={async e=>{e.stopPropagation();setSaving(true);setError("");setNotice("");try{const {error}=await db.from("wallet_accounts").update({is_active:!x.is_active}).eq("id",x.id);if(error)throw error;setNotice(ar?"تم تحديث حالة المحفظة.":"Wallet status updated.");await load();}catch(e){setError(getDatabaseError(e,language));}finally{setSaving(false);}}}>{x.is_active?(ar?"إيقاف":"Deactivate"):(ar?"تفعيل":"Activate")}</button>}</td></tr>)}</tbody><tfoot><tr><th>{ar?"الإجمالي":"Total"}: {wallets.length}</th><th/><th/><th>{new Set(wallets.map(x=>x.currency_code)).size<=1?fmt(wallets.reduce((s,x)=>s+Number(balanceFor(x.gl_account_id)||0),0),wallets[0]?.currency_code||""):"—"}</th><th/></tr></tfoot></table>{loading&&<div className="empty-state">{ar?"جارٍ التحميل...":"Loading..."}</div>}{!loading&&!wallets.length&&<div className="empty-state">{ar?"لا توجد محافظ إلكترونية مهيأة.":"No e-wallets configured."}</div>}</div>}
   {tab==="banks"&&<div className="table-wrap"><table><thead><tr>{sortableTh(t.code,"bank:code")}{sortableTh(t.bankName,"bank:name")}{sortableTh(t.accountName,"bank:account")}{sortableTh(t.currency,"bank:currency")}{sortableTh(t.balance,"bank:balance")}<th>{t.actions}</th></tr></thead><tbody>{sortedBanks.map(x=><tr key={x.id} className="clickable-document-row" tabIndex={0} onClick={()=>void openAccountStatement("bank",x.id,x.gl_account_id,x.bank_code,x.account_name||(ar?x.bank_name_ar:(x.bank_name_en||x.bank_name_ar)),x.currency_code)} onKeyDown={e=>{if((e.target as HTMLElement).closest('button,a,input,select,textarea'))return;if(e.key==="Enter"||e.key===" "){e.preventDefault();void openAccountStatement("bank",x.id,x.gl_account_id,x.bank_code,x.account_name||(ar?x.bank_name_ar:(x.bank_name_en||x.bank_name_ar)),x.currency_code);}}}><td className="document-number">{x.bank_code}</td><td><button type="button" className="product-name-link" onClick={e=>{e.stopPropagation();void openAccountStatement("bank",x.id,x.gl_account_id,x.bank_code,x.account_name||(ar?x.bank_name_ar:(x.bank_name_en||x.bank_name_ar)),x.currency_code);}} title={ar?"عرض حركات الحساب":"Show account transactions"}><strong>{ar?x.bank_name_ar:x.bank_name_en}</strong></button></td><td>{x.account_name}</td><td>{currencyLabel(x.currency_code,ar)}</td><td>{fmt(balanceFor(x.gl_account_id),x.currency_code)}</td><td>{hasOpening("bank",x.id)&&<span className="stock-pill">{t.openingRecorded}</span>}</td></tr>)}</tbody><tfoot><tr><th>{ar?"الإجمالي":"Total"}: {banks.length}</th><th/><th/><th/><th>{new Set(banks.map(x=>x.currency_code)).size<=1?fmt(banks.reduce((s,x)=>s+Number(balanceFor(x.gl_account_id)||0),0),banks[0]?.currency_code||""):"—"}</th><th/></tr></tfoot></table>{loading&&<div className="empty-state">{ar?"جارٍ التحميل...":"Loading..."}</div>}{!loading&&!banks.length&&<div className="empty-state">{accounts.length?t.noBanks:t.noAccounts}</div>}</div>}
   {selectedVoucher&&<div className="modal-backdrop document-detail-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget)setSelectedVoucher(null);}}><div ref={voucherPdfRef} className="catalog-modal wide document-detail-modal invoice-print-modal" role="dialog" aria-modal="true"><div className="company-print-header">{companyLogoUrl&&<img src={companyLogoUrl} alt={ar?"شعار الشركة":"Company logo"}/>}</div><div className="document-detail-heading"><div><span className="eyebrow">{ar?"تفاصيل سند الخزينة":"Voucher details"}</span><h2>{shortDocumentNumber(selectedVoucher.document_number)}</h2><p>{formatDate(selectedVoucher.document_date)}</p></div><div className="catalog-actions">{canWrite&&((selectedVoucher.status==="draft"&&(selectedVoucher.document_type==="receipt"||selectedVoucher.document_type==="payment"))||(selectedVoucher.status==="posted"&&!selectedVoucher.production_order_id&&!selectedVoucher.subcontract_job_id))&&!voucherEditing&&<button type="button" className="catalog-button" onClick={()=>{setVoucherEditDraft({document_date:selectedVoucher.document_date,amount:String(selectedVoucher.amount),bank_fees:selectedVoucher.bank_fees?String(selectedVoucher.bank_fees):"",reference_number:selectedVoucher.reference_number||"",notes:selectedVoucher.notes||"",party_id:selectedVoucher.party_id||"",cash_box_id:selectedVoucher.cash_box_id||"",bank_account_id:selectedVoucher.bank_account_id||"",wallet_account_id:selectedVoucher.wallet_account_id||"",reason:""});setError("");setNotice("");setVoucherEditing(true);}}><Pencil size={15}/>{ar?"تعديل":"Edit"}</button>}<button className="catalog-button icon-only-action" onClick={()=>setSelectedVoucher(null)} title={ar?"إغلاق":"Close"} aria-label={ar?"إغلاق":"Close"}><X size={17}/></button></div></div><div className="document-detail-meta"><div><small>{t.type}</small><strong>{selectedVoucher.document_type==="receipt"?t.receipt:selectedVoucher.document_type==="payment"?t.payment:selectedVoucher.document_type==="customer_refund"?t.customerRefund:t.supplierRefund}</strong></div><div><small>{t.party}</small><strong>{selectedVoucher.party_id?partyName(selectedVoucher.party_id):"—"}</strong></div>{(selectedVoucher.production_order_id||selectedVoucher.subcontract_job_id)&&<div><small>{t.costOrder}</small><strong>{costOrderLabel(selectedVoucher.production_order_id,selectedVoucher.subcontract_job_id,selectedVoucher.production_order_number,selectedVoucher.subcontract_job_number)}</strong></div>}<div><small>{t.method}</small><strong>{selectedVoucher.payment_method==="cash"?t.cashMethod:selectedVoucher.payment_method==="check"?t.checkMethod:selectedVoucher.payment_method==="wallet"?t.walletMethod:selectedVoucher.payment_method==="mixed"?t.mixed:t.bankMethod}</strong></div><div><small>{t.status}</small><strong>{statusLabel(selectedVoucher.status)}</strong></div>{Number(selectedVoucher.bank_fees||0)>0&&<div><small>{t.bankFees}</small><strong>{fmt(Number(selectedVoucher.bank_fees),selectedVoucher.currency_code)}</strong></div>}</div><div className="document-detail-total"><span>{t.amount}</span><strong>{Number(selectedVoucher.amount).toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})+"\u00A0"+currencyLabel(selectedVoucher.currency_code,ar)}</strong></div>{Number(selectedVoucher.bank_fees||0)>0&&<div className="document-detail-total voucher-net-total"><span>{ar?"صافي الحركة في الحساب":"Net account movement"}</span><strong>{fmt(Number(selectedVoucher.amount)-Number(selectedVoucher.bank_fees||0),selectedVoucher.currency_code)}</strong></div>}{(((selectedVoucher.status==="draft"&&(selectedVoucher.document_type==="receipt"||selectedVoucher.document_type==="payment"))||(selectedVoucher.status==="posted"&&!selectedVoucher.production_order_id&&!selectedVoucher.subcontract_job_id))&&canWrite)&&voucherEditing&&<div className="voucher-match-panel"><div className="voucher-match-header"><div><strong>{ar?"تعديل بيانات السند":"Edit voucher details"}</strong><small>{ar?"عدّل التاريخ أو المبلغ أو المرجع. تعديل المبلغ يحدّث المصدر الواحد والتوزيع الواحد تلقائياً؛ السندات متعددة المصادر أو التوزيعات تحتاج إعادة مطابقة.":"Update the date, amount or reference. Changing the amount updates a single source and single allocation; mixed vouchers need re-matching."}</small></div></div><div className="catalog-form"><label>{t.date}<DateInput type="date" value={voucherEditDraft.document_date} onChange={e=>setVoucherEditDraft(v=>({...v,document_date:e.target.value}))}/></label><label>{t.amount}<input type="number" min="0.01" step="0.01" value={voucherEditDraft.amount} onChange={e=>setVoucherEditDraft(v=>({...v,amount:e.target.value}))}/></label>{selectedVoucher.payment_method!=="cash"&&<label>{t.bankFees}<input type="number" min="0" step="0.01" value={voucherEditDraft.bank_fees} onChange={e=>setVoucherEditDraft(v=>({...v,bank_fees:e.target.value}))}/></label>}{selectedVoucher.status==="posted"&&<><label>{t.party}<select value={voucherEditDraft.party_id} onChange={e=>setVoucherEditDraft(v=>({...v,party_id:e.target.value}))}>{voucherPartyOptions.map(p=><option key={p.id} value={p.id}>{ar?p.name_ar:(p.name_en||p.name_ar)}</option>)}</select></label>{selectedVoucher.payment_method==="cash"?<label>{t.cash}<select value={voucherEditDraft.cash_box_id} onChange={e=>setVoucherEditDraft(v=>({...v,cash_box_id:e.target.value}))}>{cashBoxes.filter(cb=>cb.currency_code===selectedVoucher.currency_code&&cb.is_active).map(cb=><option key={cb.id} value={cb.id}>{ar?cb.name_ar:(cb.name_en||cb.name_ar)}</option>)}</select></label>:selectedVoucher.payment_method==="wallet"?<label>{t.wallets}<select value={voucherEditDraft.wallet_account_id} onChange={e=>setVoucherEditDraft(v=>({...v,wallet_account_id:e.target.value}))}>{wallets.filter(w=>w.currency_code===selectedVoucher.currency_code&&w.is_active).map(w=><option key={w.id} value={w.id}>{ar?w.name_ar:(w.name_en||w.name_ar)}</option>)}</select></label>:selectedVoucher.payment_method!=="mixed"&&<label>{t.banks}<select value={voucherEditDraft.bank_account_id} onChange={e=>setVoucherEditDraft(v=>({...v,bank_account_id:e.target.value}))}>{banks.filter(b=>b.currency_code===selectedVoucher.currency_code&&b.is_active).map(b=><option key={b.id} value={b.id}>{ar?b.bank_name_ar:(b.bank_name_en||b.bank_name_ar)}</option>)}</select></label>}<label className="full">{ar?"سبب تعديل السند المرحل":"Reason for editing the posted voucher"}<textarea rows={2} value={voucherEditDraft.reason} onChange={e=>setVoucherEditDraft(v=>({...v,reason:e.target.value}))} required maxLength={500}/></label></>}<label>{t.reference}<input value={voucherEditDraft.reference_number} onChange={e=>setVoucherEditDraft(v=>({...v,reference_number:e.target.value}))}/></label><label className="full">{ar?"ملاحظات":"Notes"}<input value={voucherEditDraft.notes} onChange={e=>setVoucherEditDraft(v=>({...v,notes:e.target.value}))}/></label></div><div className="catalog-form-actions"><button type="button" className="catalog-button" onClick={()=>{setVoucherEditDraft({document_date:selectedVoucher.document_date,amount:String(selectedVoucher.amount),bank_fees:selectedVoucher.bank_fees?String(selectedVoucher.bank_fees):"",reference_number:selectedVoucher.reference_number||"",notes:selectedVoucher.notes||"",party_id:selectedVoucher.party_id||"",cash_box_id:selectedVoucher.cash_box_id||"",bank_account_id:selectedVoucher.bank_account_id||"",wallet_account_id:selectedVoucher.wallet_account_id||"",reason:""});setError("");setVoucherEditing(false);}}>{ar?"إلغاء":"Cancel"}</button><button type="button" className="catalog-button primary" onClick={()=>void saveVoucherEdit()} disabled={voucherEditSaving}><Save size={15}/>{voucherEditSaving?"…":(ar?"حفظ التعديلات":"Save changes")}</button></div></div>}{selectedVoucher.status==="draft"&&canWrite&&(selectedVoucher.document_type==="receipt"||selectedVoucher.document_type==="payment")&&voucherEditing&&<div className="voucher-match-panel">
 <div className="voucher-match-header"><div><strong>{ar?"المطابقة الأولية للسند":"Voucher matching"}</strong><small>{(selectedVoucher.production_order_id||selectedVoucher.subcontract_job_id)?(ar?"سيتم احتساب قيمة السند كتكلفة على أمر الإنتاج أو التصنيع المرتبط عند الترحيل.":"The voucher amount will be capitalized as a cost on the linked production order or manufacturing order when posted."):(ar?"وزّع كامل قيمة السند على فواتير الطرف أو على حسابات دفتر الأستاذ.":"Allocate the full voucher amount to invoices for a party or to general ledger accounts.")}</small></div></div>
 {selectedVoucher.document_type==="payment"&&<div className="voucher-match-section">
  <div className="voucher-match-section-title"><strong>{t.costOrder}</strong></div>
  <label>{t.costOrder}<PlaceholderSelect value={voucherMatchDraft.production_order_id||voucherMatchDraft.subcontract_job_id} disabled={selectedVoucherOrderBlocked} hint={t.noCostOrder} label={t.costOrder} onChange={e=>{const o=costOrders.find(x=>x.id===e.target.value);setVoucherMatchDraft(v=>({...v,party_id:"",invoice_allocations:[],account_allocations:[],production_order_id:o?.kind==="production"?o.id:"",subcontract_job_id:o?.kind==="subcontract"?o.id:""}));setVoucherMatchDirty(true);}}>{costOrders.map(o=><option key={o.id} value={o.id}>{costOrderOptionLabel(o)}</option>)}</PlaceholderSelect></label>
  <small className="operation-subtitle">{selectedVoucherOrderBlocked?t.costOrderExclusive:t.costOrderHint}</small>
 </div>}
 <div className="voucher-match-party"><small>{t.chooseParty}</small><SearchSelect value={voucherMatchDraft.party_id} disabled={voucherMatchDraft.account_allocations.length>0||draftOrderSelected} placeholder={t.chooseParty} onChange={id=>{setVoucherMatchDraft(v=>({...v,party_id:id,invoice_allocations:[],account_allocations:[],production_order_id:"",subcontract_job_id:""}));setVoucherMatchDirty(true);}} options={voucherPartyOptions.map(p=>({id:p.id,name:partyName(p.id),meta:partyBalanceLabel(partyBalances.get(p.id),baseCurrency,ar,p.party_kind)}))}/></div>
 {voucherMatchDraft.party_id&&<div className="voucher-match-section">
  <div className="voucher-match-section-title"><strong>{ar?"توزيع على الفواتير":"Invoice allocations"}</strong><div className="catalog-actions">{voucherSuggestedInvoice&&voucherMatchDraft.invoice_allocations.length===0&&<button type="button" className="catalog-button primary" onClick={()=>{setVoucherMatchDraft(v=>({...v,invoice_allocations:[{invoice_document_id:voucherSuggestedInvoice.id,allocated_amount:String(selectedVoucher!.amount)}],account_allocations:[]}));setVoucherMatchDirty(true);}}>{ar?"استخدم المطابقة المقترحة":"Use suggested match"}</button>}<button type="button" className="catalog-button" onClick={addVoucherInvoiceAllocation}>{ar?"+ إضافة فاتورة":"+ Add invoice"}</button></div></div>
  {voucherMatchDraft.invoice_allocations.map((row,index)=>{const otherAllocated=voucherMatchDraft.invoice_allocations.reduce((sum,a,j)=>j===index?sum:sum+Number(a.allocated_amount||0),0);const remaining=Math.max(0,Number(selectedVoucher.amount)-otherAllocated);const options=voucherMatchInvoices.filter(i=>i.id===row.invoice_document_id||!voucherMatchDraft.invoice_allocations.some((a,j)=>j!==index&&a.invoice_document_id===i.id));return <div className="voucher-match-row" key={index}>
   <PlaceholderSelect value={row.invoice_document_id} hint={t.chooseInvoice} label={t.chooseInvoice} onChange={e=>{const invoice=invoices.find(i=>i.id===e.target.value);const max=invoice?voucherInvoiceAvailable(invoice):0;updateVoucherInvoiceAllocation(index,{invoice_document_id:e.target.value,allocated_amount:e.target.value?String(Math.min(max,remaining)):""});}}>{options.map(i=><option key={i.id} value={i.id}>{shortDocumentNumber(i.document_number)} · {formatDate(i.document_date)} · {fmt(voucherInvoiceAvailable(i),i.currency_code)}</option>)}</PlaceholderSelect>
   <input type="number" min="0" step="0.01" value={row.allocated_amount} onChange={e=>updateVoucherInvoiceAllocation(index,{allocated_amount:e.target.value})} aria-label={ar?"المبلغ المخصص للفاتورة":"Invoice allocated amount"}/>
   <button type="button" className="catalog-button" onClick={()=>{setVoucherMatchDraft(v=>({...v,invoice_allocations:v.invoice_allocations.filter((_,i)=>i!==index)}));setVoucherMatchDirty(true);}}>{ar?"حذف":"Remove"}</button>
  </div>;})}
  {voucherMatchInvoices.length===0&&<small className="operation-subtitle">{ar?"لا توجد فواتير مفتوحة متبقية لهذا الطرف.":"No open invoices remain for this party."}</small>}
 </div>}
 {!draftOrderSelected&&<div className="voucher-match-section">
  <div className="voucher-match-section-title"><strong>{ar?"توزيع على حسابات دفتر الأستاذ":"General ledger allocations"}</strong><button type="button" className="catalog-button" onClick={addVoucherAccountAllocation}>{ar?"+ إضافة حساب":"+ Add account"}</button></div>
  {voucherMatchDraft.account_allocations.map((row,index)=>{const options=accounts.filter(a=>!["1100","1110","1200","2100"].includes(a.account_code)&&(a.id===row.account_id||!voucherMatchDraft.account_allocations.some((other,j)=>j!==index&&other.account_id===a.id)));return <div className="voucher-match-row voucher-match-account-row" key={index}>
   <SearchSelect value={row.account_id} placeholder={t.chooseAccount} ariaLabel={t.chooseAccount} language={language} clearLabel={ar?"إفراغ الاختيار":"Clear selection"} onChange={id=>updateVoucherAccountAllocation(index,{account_id:id})} options={options.map(a=>({id:a.id,name:ar?a.name_ar:a.name_en,searchText:`${a.account_code} ${a.name_ar} ${a.name_en||""}`,meta:a.account_code}))}/>
   <input type="number" min="0" step="0.01" value={row.allocated_amount} onChange={e=>updateVoucherAccountAllocation(index,{allocated_amount:e.target.value})} aria-label={ar?"المبلغ المخصص للحساب":"Account allocated amount"}/>
   <input value={row.memo} onChange={e=>updateVoucherAccountAllocation(index,{memo:e.target.value})} placeholder={ar?"بيان الحساب":"Account memo"}/>
   <button type="button" className="catalog-button" onClick={()=>{setVoucherMatchDraft(v=>({...v,account_allocations:v.account_allocations.filter((_,i)=>i!==index)}));setVoucherMatchDirty(true);}}>{ar?"حذف":"Remove"}</button>
  </div>;})}
 </div>}
 <div className="voucher-match-footer"><div><small>{ar?"إجمالي التوزيع":"Allocated total"}</small><strong>{fmt(draftOrderSelected?Number(selectedVoucher.amount):draftInvoiceAllocationTotal+draftAccountAllocationTotal,selectedVoucher.currency_code)} / {fmt(Number(selectedVoucher.amount),selectedVoucher.currency_code)}</strong></div><button className="catalog-button primary" onClick={()=>void saveVoucherMatch()} disabled={voucherMatchSaving||!voucherMatchReady}>{voucherMatchSaving?t.saving:(ar?"حفظ المطابقة":"Save matching")}</button><button type="button" className="catalog-button" onClick={()=>{setVoucherEditing(false);setVoucherMatchDirty(false);}}>{ar?"إلغاء":"Cancel"}</button></div>
</div>}{error&&<div className="auth-message error" role="alert">{error}</div>}{notice&&<div className="auth-message success" role="status">{notice}</div>}<div className="document-detail-meta"><div><small>{t.chooseAccount}</small><strong>{selectedVoucher.cash_box_id?(ar?cashBoxes.find(x=>x.id===selectedVoucher.cash_box_id)?.name_ar:cashBoxes.find(x=>x.id===selectedVoucher.cash_box_id)?.name_en)||"—":banks.find(x=>x.id===selectedVoucher.bank_account_id)?.account_name||"—"}</strong></div>{showVoucherHeaderReference&&<div><small>{t.reference}</small><strong>{selectedVoucher.reference_number||"—"}</strong></div>}{Number(selectedVoucher.discount_amount||0)>0&&<div><small>{t.discount}</small><strong>{fmt(Number(selectedVoucher.discount_amount||0),selectedVoucher.currency_code)}</strong></div>}<div><small>{t.totalDue}</small><strong>{fmt(Number(selectedVoucher.amount||0)+Number(selectedVoucher.discount_amount||0),selectedVoucher.currency_code)}</strong></div><div><small>{t.journal}</small>{selectedVoucher.journal_id?<button type="button" className="catalog-button" onClick={()=>void toggleJournalLines(selectedVoucher.journal_id)} title={ar?"عرض أسطر القيد":"Show journal lines"}>{shortJournalNumber(journalNumbers.get(selectedVoucher.journal_id||""))||"—"}</button>:<strong>—</strong>}</div><div><small>{t.date}</small><strong>{formatDate(selectedVoucher.document_date)}</strong></div></div>{originalNote(selectedVoucher.notes)&&<p>{originalNote(selectedVoucher.notes)}</p>}{journalLinesJournalId===selectedVoucher.journal_id&&renderJournalLinesPanel(selectedVoucher.currency_code)}{selectedVoucherAccountAllocations.length>0&&<><h3>{ar?"توزيع الحسابات المقابلة":"General ledger allocations"}</h3><div className="table-wrap document-detail-lines"><table><thead><tr><th>{ar?"الحساب":"Account"}</th><th>{t.allocation}</th><th>{t.notes}</th></tr></thead><tbody>{selectedVoucherAccountAllocations.map(a=><tr key={a.id}><td data-label={ar?"الحساب":"Account"}>{accounts.find(x=>x.id===a.account_id)?.account_code} · {accounts.find(x=>x.id===a.account_id)?.[ar?"name_ar":"name_en"]||"—"}</td><td data-label={t.allocation}>{fmt(Number(a.allocated_amount),selectedVoucher.currency_code)}</td><td data-label={t.notes}>{originalNote(a.memo)}</td></tr>)}</tbody><tfoot><tr><th>{ar?"الإجمالي":"Total"}: {selectedVoucherAccountAllocations.length}</th><th>{fmt(selectedVoucherAccountAllocations.reduce((s,a)=>s+Number(a.allocated_amount||0),0),selectedVoucher?.currency_code||"")}</th><th/></tr></tfoot></table></div></>}{selectedTenders.length>0&&<><h3>{t.tenderSources}</h3><div className="table-wrap document-detail-lines"><table><thead><tr><th>{t.method}</th><th>{t.chooseAccount}</th><th>{t.amount}</th><th>{t.paymentRef}</th></tr></thead><tbody>{selectedTenders.map(tender=><tr key={tender.id}><td data-label={t.method}>{tender.payment_method==="cash"?t.cashMethod:tender.payment_method==="bank"?t.bankMethod:tender.payment_method==="check"?t.checkMethod:t.walletMethod}</td><td data-label={t.chooseAccount}>{tender.cash_box_id?(ar?cashBoxes.find(x=>x.id===tender.cash_box_id)?.name_ar:cashBoxes.find(x=>x.id===tender.cash_box_id)?.name_en):tender.wallet_account_id?(ar?wallets.find(x=>x.id===tender.wallet_account_id)?.name_ar:wallets.find(x=>x.id===tender.wallet_account_id)?.name_en):banks.find(x=>x.id===tender.bank_account_id)?.account_name||"—"}</td><td data-label={t.amount}>{fmt(Number(tender.amount),tender.currency_code)}</td><td data-label={t.paymentRef}>{tender.reference_number||"—"}</td></tr>)}</tbody><tfoot><tr><th>{ar?"الإجمالي":"Total"}: {selectedTenders.length}</th><th/><th>{fmt(selectedTenders.reduce((s,tender)=>s+Number(tender.amount||0),0),selectedVoucher?.currency_code||"")}</th><th/></tr></tfoot></table></div></>}<h3>{ar?"توزيع السند على الفواتير":"Invoice allocations"}</h3><div className="table-wrap document-detail-lines"><table><thead><tr><th>{t.invoice}</th><th>{ar?"تاريخ الفاتورة":"Invoice Date"}</th><th>{ar?"تاريخ الاستحقاق":"Due Date"}</th><th>{ar?"إجمالي الفاتورة":"Invoice Total"}</th><th>{t.allocation}</th><th>{ar?"المتبقي بعد السند":"Remaining After Voucher"}</th><th>{t.notes}</th></tr></thead><tbody>{allocations.filter(a=>a.cash_document_id===selectedVoucher.id).map(a=>{const inv=invoices.find(invoice=>invoice.id===a.invoice_document_id);const remainingAfter=inv?Math.max(0,inv.total-inv.reserved):null;return <tr key={a.invoice_document_id}><td data-label={t.invoice}>{shortDocumentNumber(inv?.document_number||"—")}{inv?` · ${inv.document_type==="sales_invoice"?(ar?"فاتورة عملاء":"Customer invoice"):(ar?"فاتورة مورد":"Supplier invoice")}`:""}</td><td data-label={ar?"تاريخ الفاتورة":"Invoice Date"}>{inv?formatDate(inv.document_date):"—"}</td><td data-label={ar?"تاريخ الاستحقاق":"Due Date"}>{inv?.due_date?formatDate(inv.due_date):"—"}</td><td data-label={ar?"إجمالي الفاتورة":"Invoice Total"}>{inv?fmt(inv.total,inv.currency_code):"—"}</td><td data-label={t.allocation}>{fmt(Number(a.allocated_amount),selectedVoucher.currency_code)}</td><td data-label={ar?"المتبقي بعد السند":"Remaining After Voucher"}>{remainingAfter===null?"—":fmt(remainingAfter,inv!.currency_code)}</td><td data-label={t.notes}>{originalNote(inv?.notes)}</td></tr>;})}</tbody><tfoot><tr><th>{ar?"الإجمالي":"Total"}: {allocations.filter(a=>a.cash_document_id===selectedVoucher.id).length}</th><th/><th/><th>{fmt(allocations.filter(a=>a.cash_document_id===selectedVoucher.id).reduce((s,a)=>{const inv=invoices.find(invoice=>invoice.id===a.invoice_document_id);return s+(inv?Number(inv.total||0):0);},0),selectedVoucher.currency_code)}</th><th>{fmt(allocations.filter(a=>a.cash_document_id===selectedVoucher.id).reduce((s,a)=>s+Number(a.allocated_amount||0),0),selectedVoucher.currency_code)}</th><th/><th/></tr></tfoot></table></div><div className="catalog-form-actions invoice-print-actions">{canWrite&&selectedVoucher.status==="posted"&&selectedVoucher.party_id&&!selectedVoucher.production_order_id&&!selectedVoucher.subcontract_job_id&&(selectedVoucher.document_type==="receipt"||selectedVoucher.document_type==="payment")&&<button className="catalog-button" onClick={()=>openDiscount(selectedVoucher)} title={t.discount} aria-label={t.discount}><BadgePercent size={15}/>{t.discount}</button>}{canWrite&&selectedVoucher.status==="draft"&&<><button className="catalog-button" onClick={()=>void action(selectedVoucher.id,"approve")} disabled={saving||voucherMatchSaving||voucherMatchDirty||!voucherMatchReady} title={ar?"اعتماد السند قبل الترحيل":"Approve the voucher before posting"} aria-label={t.approve}><Check size={15}/>{t.approve}</button><button className="catalog-button primary" onClick={()=>void saveVoucherMatchAndPost()} disabled={saving||voucherMatchSaving||!voucherMatchReady} title={ar?"يحفظ المطابقة ثم يعتمد السند ويرحّله":"Save the matching, approve and post"} aria-label={ar?"حفظ وترحيل":"Save & Post"}><Stamp size={15}/>{ar?"حفظ وترحيل":"Save & Post"}</button></>}{canWrite&&selectedVoucher.status==="approved"&&<button className="catalog-button primary" onClick={()=>void action(selectedVoucher.id,"post")} disabled={saving} title={t.post} aria-label={t.post}><Stamp size={15}/>{t.post}</button>}{canWrite&&(selectedVoucher.status==="draft"||selectedVoucher.status==="approved")&&<button className="catalog-button" onClick={()=>void action(selectedVoucher.id,"cancel")} disabled={saving} title={t.cancel} aria-label={t.cancel}><Ban size={15}/>{ar?"إلغاء السند":"Cancel voucher"}</button>}<button className="catalog-button primary" onClick={()=>{const old=document.title;document.title=voucherPartyLabel(selectedVoucher)+" "+formatDate(selectedVoucher.document_date).replaceAll("/","-");void printElementAsA4(voucherPdfRef.current!,selectedVoucher.document_number).then(opened=>{if(!opened)window.print();});window.setTimeout(()=>{document.title=old;},1500);}} title={ar?"طباعة":"Print"} aria-label={ar?"طباعة":"Print"}><Printer size={15}/>{ar?"طباعة":"Print"}</button><ShareDocumentMenu language={language} onShare={shareVoucherPdf} busy={pdfBusy} /><button className="catalog-button icon-only-action" onClick={()=>setSelectedVoucher(null)} title={ar?"إغلاق":"Close"} aria-label={ar?"إغلاق":"Close"}><X size={17}/></button></div></div></div>}
  {discountOpen&&selectedVoucher&&<div className="modal-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget&&!discountSaving)setDiscountOpen(false);}}><div className="catalog-modal" role="dialog" aria-modal="true"><h2>{t.discount}</h2><form onSubmit={saveDiscount}><div className="catalog-form">
    <label>{t.discountAmount}<MoneyInput suffix={currencyLabel(selectedVoucher.currency_code,ar)} type="number" min="0.01" step="0.01" value={discountDraft.amount} onChange={e=>setDiscountDraft(v=>({...v,amount:e.target.value}))} required/></label>
    {!selectedVoucher.production_order_id&&!selectedVoucher.subcontract_job_id&&<label>{t.discountInvoice}<PlaceholderSelect value={discountDraft.invoice_id} hint={t.discountNoInvoice} onChange={e=>setDiscountDraft(v=>({...v,invoice_id:e.target.value}))}><option value="">{t.discountNoInvoice}</option>{invoices.filter(i=>i.party_id===selectedVoucher.party_id&&i.document_type===(selectedVoucher.document_type==="receipt"?"sales_invoice":"purchase_invoice")&&i.currency_code===selectedVoucher.currency_code).map(i=><option key={i.id} value={i.id}>{shortDocumentNumber(i.document_number)} · {fmt(i.total-i.reserved,i.currency_code)}</option>)}</PlaceholderSelect></label>}
    <label className="full">{t.discountReason}<input value={discountDraft.reason} onChange={e=>setDiscountDraft(v=>({...v,reason:e.target.value}))} required/></label>
   </div><div className="notice"><span className="notice-dot"/>{selectedVoucher.production_order_id||selectedVoucher.subcontract_job_id?t.discountCostOrderHint:t.discountHint}</div>{error&&<div className="auth-message error">{error}</div>}<div className="catalog-form-actions"><button type="button" className="catalog-button" onClick={()=>setDiscountOpen(false)} disabled={discountSaving}>{t.cancel}</button><button type="submit" className="catalog-button primary" disabled={discountSaving}>{discountSaving?t.saving:t.save}</button></div></form></div></div>}
  {selectedTransfer&&<div className="modal-backdrop document-detail-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget)setSelectedTransfer(null);}}><div className="catalog-modal wide document-detail-modal" role="dialog" aria-modal="true"><div className="document-detail-heading"><div><span className="eyebrow">{ar?"تفاصيل التحويل":"Transfer details"}</span><h2>{shortDocumentNumber(selectedTransfer.transfer_number)}</h2><p>{formatDate(selectedTransfer.transfer_date)}</p></div><div className="catalog-actions">{selectedTransfer.status==="posted"&&canWrite&&!transferEditing&&<button type="button" className="catalog-button" onClick={()=>{setTransferEditDraft({transfer_date:selectedTransfer.transfer_date,amount:String(selectedTransfer.amount),reference_number:selectedTransfer.reference_number||"",notes:selectedTransfer.notes||"",source_id:selectedTransfer.source_cash_box_id||selectedTransfer.source_bank_account_id||"",destination_id:selectedTransfer.destination_cash_box_id||selectedTransfer.destination_bank_account_id||"",reason:""});setError("");setNotice("");setTransferEditing(true);}}><Pencil size={15}/>{ar?"تعديل":"Edit"}</button>}<button className="catalog-button icon-only-action" onClick={()=>setSelectedTransfer(null)} title={ar?"إغلاق":"Close"} aria-label={ar?"إغلاق":"Close"}><X size={17}/></button></div></div><div className="document-detail-meta"><div><small>{t.source}</small><strong>{transferAccountName(selectedTransfer.source_wallet_account_id,selectedTransfer.source_cash_box_id,selectedTransfer.source_bank_account_id,selectedTransfer.source_type)}</strong></div><div><small>{t.destination}</small><strong>{transferAccountName(selectedTransfer.destination_wallet_account_id,selectedTransfer.destination_cash_box_id,selectedTransfer.destination_bank_account_id,selectedTransfer.destination_type)}</strong></div><div><small>{t.status}</small><strong>{statusLabel(selectedTransfer.status)}</strong></div><div><small>{t.reference}</small><strong>{selectedTransfer.reference_number||"—"}</strong></div><div><small>{t.journal}</small>{selectedTransfer.journal_id?<button type="button" className="catalog-button" onClick={()=>void toggleJournalLines(selectedTransfer.journal_id)} title={ar?"عرض أسطر القيد":"Show journal lines"}>{shortJournalNumber(journalNumbers.get(selectedTransfer.journal_id||""))||"—"}</button>:<strong>—</strong>}</div><div><small>{t.date}</small><strong>{formatDate(selectedTransfer.transfer_date)}</strong></div></div><div className="document-detail-total"><span>{t.amount}</span><strong>{Number(selectedTransfer.amount).toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})+"\u00A0"+currencyLabel(selectedTransfer.currency_code,ar)}</strong></div>{originalNote(selectedTransfer.notes)&&<p>{originalNote(selectedTransfer.notes)}</p>}{journalLinesJournalId===selectedTransfer.journal_id&&renderJournalLinesPanel(selectedTransfer.currency_code)}{selectedTransfer.status==="posted"&&canWrite&&transferEditing&&<div className="voucher-match-panel"><div className="voucher-match-header"><div><strong>{ar?"تعديل التحويل المرحل":"Edit posted transfer"}</strong><small>{ar?"سيُعكس القيد الأصلي ويُرحَّل قيد معدَّل بالتاريخ والمبلغ والحسابات الجديدة، مع إعادة فحص رصيد المصدر.":"The original journal will be reversed and an adjusted journal posted with the new date, amount and accounts, after re-checking the source balance."}</small></div></div><div className="catalog-form"><label>{t.date}<DateInput type="date" value={transferEditDraft.transfer_date} onChange={e=>setTransferEditDraft(v=>({...v,transfer_date:e.target.value}))}/></label><label>{t.amount}<input type="number" min="0.01" step="0.01" value={transferEditDraft.amount} onChange={e=>setTransferEditDraft(v=>({...v,amount:e.target.value}))}/></label><label>{t.source}<select value={transferEditDraft.source_id} onChange={e=>setTransferEditDraft(v=>({...v,source_id:e.target.value}))}>{selectedTransfer.source_type==="cash"?cashBoxes.filter(cb=>cb.currency_code===selectedTransfer.currency_code&&cb.is_active).map(cb=><option key={cb.id} value={cb.id}>{ar?cb.name_ar:(cb.name_en||cb.name_ar)}</option>):banks.filter(b=>b.currency_code===selectedTransfer.currency_code&&b.is_active).map(b=><option key={b.id} value={b.id}>{ar?b.bank_name_ar:(b.bank_name_en||b.bank_name_ar)}</option>)}</select></label><label>{t.destination}<select value={transferEditDraft.destination_id} onChange={e=>setTransferEditDraft(v=>({...v,destination_id:e.target.value}))}>{selectedTransfer.destination_type==="cash"?cashBoxes.filter(cb=>cb.currency_code===selectedTransfer.currency_code&&cb.is_active).map(cb=><option key={cb.id} value={cb.id}>{ar?cb.name_ar:(cb.name_en||cb.name_ar)}</option>):banks.filter(b=>b.currency_code===selectedTransfer.currency_code&&b.is_active).map(b=><option key={b.id} value={b.id}>{ar?b.bank_name_ar:(b.bank_name_en||b.bank_name_ar)}</option>)}</select></label><label>{t.reference}<input value={transferEditDraft.reference_number} onChange={e=>setTransferEditDraft(v=>({...v,reference_number:e.target.value}))}/></label><label className="full">{ar?"ملاحظات":"Notes"}<input value={transferEditDraft.notes} onChange={e=>setTransferEditDraft(v=>({...v,notes:e.target.value}))}/></label><label className="full">{ar?"سبب تعديل التحويل المرحل":"Reason for editing the posted transfer"}<textarea rows={2} value={transferEditDraft.reason} onChange={e=>setTransferEditDraft(v=>({...v,reason:e.target.value}))} required maxLength={500}/></label></div><div className="catalog-form-actions"><button type="button" className="catalog-button" onClick={()=>{setTransferEditDraft({transfer_date:selectedTransfer.transfer_date,amount:String(selectedTransfer.amount),reference_number:selectedTransfer.reference_number||"",notes:selectedTransfer.notes||"",source_id:selectedTransfer.source_cash_box_id||selectedTransfer.source_bank_account_id||"",destination_id:selectedTransfer.destination_cash_box_id||selectedTransfer.destination_bank_account_id||"",reason:""});setError("");setTransferEditing(false);}}>{ar?"إلغاء":"Cancel"}</button><button type="button" className="catalog-button primary" onClick={()=>void saveTransferEdit()} disabled={transferEditSaving}><Save size={15}/>{transferEditSaving?"…":(ar?"حفظ التعديلات":"Save changes")}</button></div></div>}<div className="catalog-form-actions"><button className="catalog-button icon-only-action" onClick={()=>setSelectedTransfer(null)} title={ar?"إغلاق":"Close"} aria-label={ar?"إغلاق":"Close"}><X size={17}/></button></div></div></div>}{tab==="vouchers"&&<div className="table-wrap"><table><thead><tr>{sortableTh(t.number,"voucher:number")}{sortableTh(t.date,"voucher:date")}{sortableTh(t.type,"voucher:type")}{sortableTh(t.party,"voucher:party")}{sortableTh(t.invoice,"voucher:invoice")}{sortableTh(t.method,"voucher:method")}{sortableTh(t.amount,"voucher:amount")}{sortableTh(t.status,"voucher:status")}{sortableTh(t.journal,"voucher:journal")}{sortableTh(t.notes,"voucher:notes")}<th>{t.actions}</th></tr></thead><tbody>{filtered.map(v=><tr key={v.id} className={`clickable-document-row${v.imported?" imported-voucher-row":""}`} onClick={()=>{if(!v.imported)void openVoucherDetails(v);}} tabIndex={0} onKeyDown={e=>{if((e.key==="Enter"||e.key===" ")&&!v.imported){e.preventDefault();void openVoucherDetails(v);}}}><td className="document-number">{shortDocumentNumber(v.document_number)}</td><td>{formatDate(v.document_date)}</td><td><span className={`movement-type ${v.document_type==="receipt"||v.document_type==="supplier_refund"?"in":"out"}`}>{v.document_type==="receipt"||v.document_type==="supplier_refund"?<ArrowDownLeft size={13}/>:<ArrowUpRight size={13}/>} {v.document_type==="receipt"?t.receipt:v.document_type==="payment"?t.payment:v.document_type==="customer_refund"?t.customerRefund:t.supplierRefund}</span>{v.imported&&<> <span className="type-chip">{ar?"مستورد":"Imported"}</span></>}</td><td>{voucherPartyLabel(v)}</td><td>{voucherInvoiceLabel(v.id)}</td><td>{voucherPaymentAccountLabel(v)}</td><td>{fmt(Number(v.amount),v.currency_code)}</td><td><span className={`status ${v.status==="posted"?"status-completed":v.status==="cancelled"?"status-open":"status-inProgress"}`}>{statusLabel(v.status)}</span></td><td>{v.journal_id?<span className="document-number">{shortJournalNumber(journalNumbers.get(v.journal_id))||"—"}</span>:"—"}</td><td className="register-notes" data-label={t.notes}>{originalNote(v.notes)}</td><td><div className="catalog-actions">{v.imported?<span className="caption">{ar?"قيد مستورد — للعرض فقط":"Imported entry — read-only"}</span>:<>{v.status==="draft"&&<button className="catalog-button" disabled={treasuryLocked||saving||!voucherHasValidMatch(v)} onClick={e=>{e.stopPropagation();void action(v.id,"approve");}} title={ar?"اعتماد السند قبل الترحيل":"Approve the voucher before posting"} aria-label={t.approve}><Check size={15}/>{t.approve}</button>}{v.status==="approved"&&<button className="catalog-button primary" disabled={treasuryLocked||saving} onClick={e=>{e.stopPropagation();void action(v.id,"post");}} title={t.post} aria-label={t.post}><Stamp size={15}/>{t.post}</button>}{(v.status==="draft"||v.status==="approved")&&<button className="catalog-button" disabled={treasuryLocked||saving} onClick={e=>{e.stopPropagation();void action(v.id,"cancel");}} title={t.cancel} aria-label={t.cancel}><Ban size={15}/>{ar?"إلغاء السند":"Cancel voucher"}</button>}</>}</div></td></tr>)}</tbody><tfoot><tr><th>{ar?"الإجمالي":"Total"}: {filtered.length}</th><th/><th/><th/><th/><th/><th>{new Set(filtered.map(v=>v.currency_code)).size<=1?fmt(filtered.reduce((s,v)=>s+Number(v.amount||0),0),filtered[0]?.currency_code||""):"—"}</th><th/><th/><th/><th/></tr></tfoot></table>{loading&&<div className="empty-state">{ar?"جارٍ التحميل...":"Loading..."}</div>}{!loading&&!filtered.length&&<div className="empty-state">{t.noVouchers}</div>}</div>}{tab==="vouchers"&&<div className="catalog-actions list-pagination"><span>{ar?"صفحة":"Page"} {voucherPage+1} / {Math.max(1,Math.ceil(voucherTotalCount/voucherPageSize))} · {voucherTotalCount}</span><div className="catalog-actions"><button type="button" className="catalog-button" disabled={voucherPage===0||loading} onClick={()=>setVoucherPage(p=>Math.max(0,p-1))}>{ar?"السابق":"Previous"}</button><button type="button" className="catalog-button" disabled={(voucherPage+1)*voucherPageSize>=voucherTotalCount||loading} onClick={()=>setVoucherPage(p=>p+1)}>{ar?"التالي":"Next"}</button></div></div>}
   {tab==="transfers"&&<div className="table-wrap"><div className="treasury-tab-actions">{canWrite&&<button className="catalog-button primary" onClick={()=>{setTransferDraft({source_type:"",source_id:"",destination_type:"",destination_id:"",currency_code:"",exchange_rate:"",amount:"",date:localDateString(),reference:"",notes:""});setModal("transfer");}} disabled={!activeCashBoxes.length&&!banks.length&&!wallets.length}><Plus size={14}/>{t.addTransfer}</button>}</div><table><thead><tr>{sortableTh(t.transferNumber,"transfer:number")}{sortableTh(t.date,"transfer:date")}{sortableTh(t.source,"transfer:source")}{sortableTh(t.destination,"transfer:destination")}{sortableTh(t.amount,"transfer:amount")}{sortableTh(t.status,"transfer:status")}{sortableTh(t.journal,"transfer:journal")}<th>{t.actions}</th></tr></thead><tbody>{filteredTransfers.map(v=><tr key={v.id} className="clickable-document-row" onClick={()=>openTransferDetails(v)} tabIndex={0} onKeyDown={e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();openTransferDetails(v);}}}><td className="document-number">{shortDocumentNumber(v.transfer_number)}</td><td>{formatDate(v.transfer_date)}</td><td>{v.source_wallet_account_id?(ar?wallets.find(x=>x.id===v.source_wallet_account_id)?.name_ar:wallets.find(x=>x.id===v.source_wallet_account_id)?.name_en):v.source_type==="cash"?(ar?cashBoxes.find(x=>x.id===v.source_cash_box_id)?.name_ar:cashBoxes.find(x=>x.id===v.source_cash_box_id)?.name_en):(ar?banks.find(x=>x.id===v.source_bank_account_id)?.bank_name_ar:banks.find(x=>x.id===v.source_bank_account_id)?.bank_name_en)}</td><td>{v.destination_wallet_account_id?(ar?wallets.find(x=>x.id===v.destination_wallet_account_id)?.name_ar:wallets.find(x=>x.id===v.destination_wallet_account_id)?.name_en):v.destination_type==="cash"?(ar?cashBoxes.find(x=>x.id===v.destination_cash_box_id)?.name_ar:cashBoxes.find(x=>x.id===v.destination_cash_box_id)?.name_en):(ar?banks.find(x=>x.id===v.destination_bank_account_id)?.bank_name_ar:banks.find(x=>x.id===v.destination_bank_account_id)?.bank_name_en)}</td><td>{fmt(Number(v.amount),v.currency_code)}</td><td><span className={`status ${v.status==="posted"?"status-completed":v.status==="cancelled"?"status-open":"status-inProgress"}`}>{statusLabel(v.status)}</span></td><td>{v.journal_id?shortJournalNumber(journalNumbers.get(v.journal_id))||"—":"—"}</td><td><div className="catalog-actions">{canWrite&&v.status==="draft"&&<><button className="catalog-button primary" disabled={saving} onClick={e=>{e.stopPropagation();void transferAction(v.id,"post");}} title={t.post} aria-label={t.post}><Stamp size={15}/>{t.post}</button><button className="catalog-button" disabled={saving} onClick={e=>{e.stopPropagation();void transferAction(v.id,"cancel");}} title={t.cancel} aria-label={t.cancel}><Ban size={15}/>{ar?"إلغاء التحويل":"Cancel transfer"}</button></>}</div></td></tr>)}</tbody><tfoot><tr><th>{ar?"الإجمالي":"Total"}: {filteredTransfers.length}</th><th/><th/><th/><th>{new Set(filteredTransfers.map(v=>v.currency_code)).size<=1?fmt(filteredTransfers.reduce((s,v)=>s+Number(v.amount||0),0),filteredTransfers[0]?.currency_code||""):"—"}</th><th/><th/><th/></tr></tfoot></table>{!loading&&!filteredTransfers.length&&<div className="empty-state">{t.empty}</div>}</div>}{tab==="transfers"&&<div className="catalog-actions list-pagination"><span>{ar?"صفحة":"Page"} {transferPage+1} / {Math.max(1,Math.ceil(transferListCount/voucherPageSize))} · {transferListCount}</span><div className="catalog-actions"><button type="button" className="catalog-button" disabled={transferPage===0||loading} onClick={()=>setTransferPage(p=>Math.max(0,p-1))}>{ar?"السابق":"Previous"}</button><button type="button" className="catalog-button" disabled={(transferPage+1)*voucherPageSize>=transferListCount||loading} onClick={()=>setTransferPage(p=>p+1)}>{ar?"التالي":"Next"}</button></div></div>}
   {acctStmt&&<div className="modal-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget)setAcctStmt(null);}}>
   <div className="catalog-modal wide document-detail-modal account-statement-modal" role="dialog" aria-modal="true"><div className="document-detail-heading"><div><span className="eyebrow">{ar?"كشف حركات الحساب":"Account statement"}</span><h2>{acctStmt.name}</h2><p>{acctStmt.code} · {currencyLabel(acctStmt.currency,ar)}</p></div><div className="catalog-actions"><button type="button" className="catalog-button export-excel-button" onClick={()=>downloadExcelFile("Account-Statement-"+acctStmt.code+"-"+localDateString(),[t.date,t.journal,t.description,ar?"النوع":"Type",t.party,t.debit,t.credit,ar?"الرصيد الجاري":"Running Balance"],acctStmtFiltered.map(r=>[r.journal_date,shortJournalNumber(r.journal_number),acctDescOf(r),acctTypeLabelOf(r),acctPartyOf(r),Number(r.debit||0),Number(r.credit||0),acctStmtRunning.get(r.id)??0]))}>{ar?"تصدير Excel":"Export Excel"}</button><button className="catalog-button icon-only-action" onClick={()=>setAcctStmt(null)} title={ar?"إغلاق":"Close"} aria-label={ar?"إغلاق":"Close"}><X size={17}/></button></div></div>
   <div className="document-detail-meta"><div><small>{ar?"رصيد أول الفترة":"Opening balance"}</small><strong>{fmt(acctStmtOpening,acctStmt.currency)}</strong></div><div><small>{t.debit}</small><strong>{fmt(acctStmtFiltered.reduce((s,r)=>s+Number(r.debit||0),0),acctStmt.currency)}</strong></div><div><small>{t.credit}</small><strong>{fmt(acctStmtFiltered.reduce((s,r)=>s+Number(r.credit||0),0),acctStmt.currency)}</strong></div><div><small>{ar?"الرصيد الحالي":"Current balance"}</small><strong>{fmt(balanceFor(acctStmt.glAccountId),acctStmt.currency)}</strong></div></div>
   <div className="catalog-filters register-filters acct-stmt-filters">
    <input value={acctSearch} onChange={e=>setAcctSearch(e.target.value)} placeholder={ar?"بحث برقم القيد أو البيان...":"Search journal no. or description..."} aria-label={ar?"بحث":"Search"}/>
    <select value={acctDir} onChange={e=>setAcctDir(e.target.value as "all"|"debit"|"credit")} aria-label={ar?"الاتجاه":"Direction"}><option value="all">{ar?"كل الحركات":"All movements"}</option><option value="debit">{t.debit}</option><option value="credit">{t.credit}</option></select>
    <button type="button" className="catalog-button clear-filters-button" onClick={()=>{setAcctRange({from:"",to:""});setAcctDir("all");setAcctSearch("");setAcctFilterKey(k=>k+1);}}>{ar?"مسح الفلاتر":"Clear filters"}</button>
   <div className="acct-stmt-period"><DateRangeFilter key={acctFilterKey} language={language} onChange={(from,to)=>setAcctRange({from,to})}/></div>
   </div>
   {acctStmtError&&<div className="auth-message error">{acctStmtError}</div>}
   {acctStmtLoading?<div className="empty-state">{ar?"جارٍ تحميل حركات الحساب...":"Loading account transactions..."}</div>:<div className="table-wrap document-detail-lines"><table data-allow-col-picker="true" className="acct-stmt-table"><thead><tr>{acctSortTh(t.date,"date")}{acctSortTh(t.journal,"journal")}{acctSortTh(t.description,"description")}{acctSortTh(ar?"النوع":"Type","type")}{acctSortTh(t.party,"party")}{acctSortTh(t.debit,"debit")}{acctSortTh(t.credit,"credit")}{acctSortTh(ar?"الرصيد الجاري":"Running Balance","balance")}</tr></thead><tbody>
   {acctStmtFiltered.map(r=><Fragment key={r.id}><tr className="clickable-document-row" tabIndex={0} onClick={()=>void toggleJournalLines(r.journal_id)} onKeyDown={e=>{if((e.target as HTMLElement).closest('button,a,input,select,textarea'))return;if(e.key==="Enter"||e.key===" "){e.preventDefault();void toggleJournalLines(r.journal_id);}}} title={ar?"عرض تفاصيل الحركة":"Show transaction details"}><td data-label={t.date} className="acct-stmt-nowrap">{formatDate(r.journal_date)}</td><td data-label={t.journal} className="document-number acct-stmt-nowrap">{shortJournalNumber(r.journal_number)}</td><td data-label={t.description} className="acct-stmt-description">{acctDescOf(r)||"—"}</td><td data-label={ar?"النوع":"Type"} className="acct-stmt-nowrap">{acctTypeLabelOf(r)}</td><td data-label={t.party}>{acctPartyOf(r)}</td><td data-label={t.debit} className="acct-stmt-amount">{Number(r.debit)>0?fmt(Number(r.debit),acctStmt.currency):"—"}</td><td data-label={t.credit} className="acct-stmt-amount">{Number(r.credit)>0?fmt(Number(r.credit),acctStmt.currency):"—"}</td><td data-label={ar?"الرصيد الجاري":"Running Balance"} className={`acct-stmt-amount${(acctStmtRunning.get(r.id)||0)<0?" negative-value":""}`}>{fmt(acctStmtRunning.get(r.id)||0,acctStmt.currency)}</td></tr>{journalLinesJournalId===r.journal_id&&<tr><td colSpan={8}>{renderJournalLinesPanel(acctStmt.currency)}</td></tr>}</Fragment>)}
   </tbody><tfoot><tr><th>{ar?"الإجمالي":"Total"}: {acctStmtFiltered.length}</th><th/><th/><th/><th/><th>{fmt(acctStmtFiltered.reduce((s,r)=>s+Number(r.debit||0),0),acctStmt.currency)}</th><th>{fmt(acctStmtFiltered.reduce((s,r)=>s+Number(r.credit||0),0),acctStmt.currency)}</th><th>{acctStmtRows.length?fmt(acctStmtRunning.get(acctStmtRows[acctStmtRows.length-1].id)||0,acctStmt.currency):fmt(acctStmtOpening,acctStmt.currency)}</th></tr></tfoot></table>{!acctStmtFiltered.length&&<div className="empty-state">{ar?"لا توجد حركات مطابقة للفلاتر.":"No transactions match the filters."}</div>}</div>}
   </div></div>}
  {tab==="reconciliation"&&<div className="reconciliation-workspace">
    <div className="reconciliation-toolbar">{canWrite&&<button className="catalog-button primary" onClick={()=>{setReconDraft(v=>({...v,bank_account_id:banks[0]?.id||""}));setModal("recon");}} disabled={!banks.length}><Plus size={14}/>{t.addRecon}</button>}
     <PlaceholderSelect value={selectedReconId} hint={t.selectedRecon} label={t.selectedRecon} onChange={e=>setSelectedReconId(e.target.value)}>{reconciliations.map(r=><option key={r.id} value={r.id}>{(ar?banks.find(b=>b.id===r.bank_account_id)?.bank_name_ar:banks.find(b=>b.id===r.bank_account_id)?.bank_name_en)||t.banks} · {formatDate(r.statement_date)} · {r.status==="completed"?t.completed:t.draft}</option>)}</PlaceholderSelect>
    </div>
    {activeRecon&&<><div className="reconciliation-summary"><span>{t.opening}: <strong>{fmt(Number(activeRecon.statement_opening_balance),reconBank?.currency_code||"")}</strong></span><span>{t.closing}: <strong>{fmt(Number(activeRecon.statement_closing_balance),reconBank?.currency_code||"")}</strong></span><span>{t.status}: <strong>{activeRecon.status==="completed"?t.completed:t.draft}</strong></span>{activeRecon.book_closing_balance!==null&&<span>{t.balance}: <strong>{fmt(Number(activeRecon.book_closing_balance),reconBank?.currency_code||"")}</strong></span>}</div>
     <div className="reconciliation-toolbar"><h3>{t.reconLines}</h3>{canWrite&&activeRecon.status==="draft"&&<><button className="catalog-button primary" onClick={()=>{setLineDraft({date:activeRecon.statement_date,description:"",debit:"",credit:"",reference:""});setModal("line");}}><Plus size={14}/>{t.addLine}</button><button className="catalog-button primary" onClick={()=>void completeRecon()} disabled={saving||!activeReconLines.length||activeReconLines.some(x=>!x.matched)}>{t.complete}</button></>}</div>
     <div className="table-wrap"><table><thead><tr>{sortableTh(t.date,"recon:date")}{sortableTh(t.description,"recon:description")}{sortableTh(t.referenceLine,"recon:reference")}{sortableTh(t.debit,"recon:debit")}{sortableTh(t.credit,"recon:credit")}{sortableTh(t.status,"recon:status")}<th>{t.actions}</th></tr></thead><tbody>{sortedReconLines.map(line=><tr key={line.id}><td>{formatDate(line.transaction_date)}</td><td>{originalNote(line.description)}</td><td>{shortDocumentNumber(line.statement_reference)||"—"}</td><td>{fmt(Number(line.statement_debit),reconBank?.currency_code||"")}</td><td>{fmt(Number(line.statement_credit),reconBank?.currency_code||"")}</td><td><span className={line.matched?"stock-pill":"stock-pill low"}>{line.matched?t.matched:t.unmatched}</span></td><td>{canWrite&&!line.matched&&<div className="catalog-actions"><PlaceholderSelect value={matching[line.id]||""} hint={t.selectVoucher} label={t.selectVoucher} onChange={e=>setMatching(v=>({...v,[line.id]:e.target.value}))}>{reconVouchers.filter(v=>!activeReconLines.some(l=>l.cash_document_id===v.id)).map(v=><option key={v.id} value={"voucher:"+v.id}>{shortDocumentNumber(v.document_number)} · {fmt(Number(v.amount),v.currency_code)}</option>)}{reconTransfers.filter(v=>!activeReconLines.some(l=>l.cash_transfer_id===v.id)).map(v=><option key={v.id} value={"transfer:"+v.id}>{shortDocumentNumber(v.transfer_number)} · {fmt(Number(v.amount),v.currency_code)}</option>)}</PlaceholderSelect><button className="catalog-button" disabled={!matching[line.id]||saving} onClick={()=>void matchReconLine(line.id)} title={t.match} aria-label={t.match}><Link2 size={15}/>{t.match}</button></div>}{line.matched?shortDocumentNumber(reconVouchers.find(v=>v.id===line.cash_document_id)?.document_number||reconTransfers.find(v=>v.id===line.cash_transfer_id)?.transfer_number||"✓"):""}</td></tr>)}</tbody><tfoot><tr><th>{ar?"الإجمالي":"Total"}: {activeReconLines.length}</th><th/><th/><th>{fmt(activeReconLines.reduce((s,line)=>s+Number(line.statement_debit||0),0),reconBank?.currency_code||"")}</th><th>{fmt(activeReconLines.reduce((s,line)=>s+Number(line.statement_credit||0),0),reconBank?.currency_code||"")}</th><th/><th/></tr></tfoot></table>{!activeReconLines.length&&<div className="empty-state">{t.empty}</div>}</div>
    </>}
    {!activeRecon&&<div className="empty-state"><Landmark size={24}/><p>{banks.length?t.empty:t.noBanks}</p></div>}
   </div>}
  </div>
  {!canWrite&&<div className="notice"><span className="notice-dot"/>{t.readOnly}</div>}
  {(modal==="voucher"||modal==="cashBox"||modal==="bank"||modal==="wallet")&&<div className="modal-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget)closeTreasuryModal();}}><div className="catalog-modal wide treasury-modal" role="dialog" aria-modal="true">
   <div className="treasury-modal-head"><div><h2>{modal==="voucher"?(kind==="receipt"?t.addReceipt:t.addPayment):modal==="cashBox"?t.addCash:modal==="wallet"?t.addWallet:t.addBank}</h2><p>{modal==="voucher"?(kind==="receipt"?t.receipt:t.payment):t.setupRequired}</p></div><button className="catalog-button icon-only-action" onClick={closeTreasuryModal} disabled={saving} title={ar?"إغلاق":"Close"} aria-label={ar?"إغلاق":"Close"}><X size={17}/></button></div>
   {modal==="voucher"?<form onSubmit={submitVoucher}><div className="catalog-form">
    <label className={kind==="payment"?"full voucher-mode-toggle":"full"}><input type="checkbox" checked={expenseMode} onChange={e=>{const on=e.target.checked;setExpenseMode(on);if(on){setCostOrderMode(false);setDraft(v=>({...v,party_id:"",invoice_id:"",cost_order_id:"",discount:""}));setTenders(prev=>prev.slice(0,1));const firstAmount=tenders[0]?.amount||"";setExpenseAllocations([{id:crypto.randomUUID(),account_id:"",amount:firstAmount,memo:""}]);}else{setExpenseAllocations([{id:crypto.randomUUID(),account_id:"",amount:"",memo:""}]);}}}/> {ar?"مصروف/إيراد على الحسابات (بدون طرف)":"Expense/income to accounts (no party)"}</label>
    {kind==="payment"&&!expenseMode&&<label className="full voucher-mode-toggle"><input type="checkbox" checked={costOrderMode} onChange={e=>changeCostOrderMode(e.target.checked)}/> {t.costOrderHint}</label>}
    {expenseMode?<div className="full voucher-match-section">
      <div className="voucher-match-section-title"><strong>{ar?"توزيع حساب المصروف/الإيراد":"Expense/income account allocations"}</strong><button type="button" className="catalog-button" onClick={addExpenseAllocation}><Plus size={14}/>{ar?"إضافة حساب":"Add account"}</button></div>
      {expenseAllocations.map((row,index)=>{const options=accounts.filter(a=>a.is_active&&a.allow_posting&&!["1100","1110","1200","2100"].includes(a.account_code)&&(a.id===row.account_id||!expenseAllocations.some((other,j)=>j!==index&&other.account_id===a.id)));return <div className="voucher-match-row voucher-match-account-row" key={row.id}>
        <SearchSelect value={row.account_id} required placeholder={t.chooseAccount} ariaLabel={t.chooseAccount} language={language} clearLabel={ar?"إفراغ الاختيار":"Clear selection"} onChange={id=>updateExpenseAllocation(row.id,{account_id:id})} options={options.map(a=>({id:a.id,name:ar?a.name_ar:a.name_en,searchText:`${a.account_code} ${a.name_ar} ${a.name_en||""}`,meta:a.account_code}))}/>
        <input type="number" min="0.01" step="0.01" placeholder="0.00" value={row.amount} onChange={e=>updateExpenseAllocation(row.id,{amount:e.target.value})} aria-label={ar?"المبلغ المخصص للحساب":"Account allocated amount"} required/>
        <input value={row.memo} onChange={e=>updateExpenseAllocation(row.id,{memo:e.target.value})} placeholder={ar?"بيان المصروف/الإيراد":"Expense/income memo"}/>
        <button type="button" className="catalog-button" disabled={expenseAllocations.length<=1} onClick={()=>removeExpenseAllocation(row.id)}>{ar?"حذف":"Remove"}</button>
      </div>;})}
      <div className="voucher-match-footer"><div><small>{ar?"إجمالي التوزيع":"Allocated total"}</small><strong>{fmt(expenseAllocationTotal,draft.currency_code)}</strong></div></div>
    </div>:costOrderMode?<div className="full voucher-match-section">
      <div className="voucher-match-section-title"><strong>{t.costOrder}</strong></div>
      <label>{t.costOrder}<PlaceholderSelect value={draft.cost_order_id} required hint={t.chooseCostOrder} label={t.costOrder} onChange={e=>setDraft(v=>({...v,cost_order_id:e.target.value}))}>{costOrders.map(o=><option key={o.id} value={o.id}>{costOrderOptionLabel(o)}</option>)}</PlaceholderSelect></label>
      {!costOrders.length&&<small className="operation-subtitle">{ar?"لا توجد أوامر إنتاج أو تصنيع جاهزة لاستقبال تكاليف في هذا الفرع.":"No production orders or manufacturing orders are eligible for cost capitalization in this branch."}</small>}
      <div className="voucher-match-footer"><div><small>{t.costOrder}</small><strong>{costOrderLabel(draft.cost_order_id?costOrders.find(o=>o.id===draft.cost_order_id)?.kind:undefined,draft.cost_order_id?costOrders.find(o=>o.id===draft.cost_order_id)?.kind==="subcontract"?draft.cost_order_id:undefined:undefined)}</strong></div></div>
    </div>:<><label>{t.party}<SearchSelect value={draft.party_id} required placeholder={t.chooseParty} onChange={changeParty} options={eligibleParties.map(p=>({id:p.id,name:ar?p.name_ar:(p.name_en||p.name_ar),searchText:`${p.name_ar} ${p.name_en||""}`,meta:partyBalanceLabel(partyBalances.get(p.id),baseCurrency,ar,p.party_kind)}))}/></label>
    <label>{t.invoice}<PlaceholderSelect value={draft.invoice_id} hint={t.chooseInvoice} onChange={e=>changeInvoice(e.target.value)}>{eligibleInvoices.map(i=><option key={i.id} value={i.id}>{shortDocumentNumber(i.document_number)} · {fmt(i.total-i.reserved,i.currency_code)}</option>)}</PlaceholderSelect></label><label><input type="checkbox" checked={!!draft.party_id&&!draft.invoice_id} disabled={!draft.party_id} onChange={e=>{if(e.target.checked)changeInvoice("");}}/> {t.partyOnlyInvoice}</label></>}
    <div className="full tender-lines"><div className="one-step-lines-head"><strong>{t.tenderSources}</strong></div>
    {tenders.map(line=>{const accountList=line.payment_method==="cash"?activeCashBoxes:line.payment_method==="wallet"?wallets:line.payment_method==="bank"||line.payment_method==="check"?banks:[];return <div className="tender-line" key={line.id}>
      <label>{t.method}<PlaceholderSelect value={line.payment_method} required hint={t.chooseMethod} onChange={e=>changeTenderMethod(line.id,e.target.value as TenderDraft["payment_method"])}><option value="cash">{t.cashMethod}</option><option value="bank">{t.bankMethod}</option><option value="check">{t.checkMethod}</option><option value="wallet">{t.walletMethod}</option></PlaceholderSelect></label>
      <label>{t.chooseAccount}<PlaceholderSelect value={line.account_id} required disabled={!line.payment_method} hint={t.chooseAccount} onChange={e=>updateTender(line.id,{account_id:e.target.value})}>{accountList.filter(a=>a.currency_code===draft.currency_code).map(a=><option key={a.id} value={a.id}>{("name_ar" in a?(ar?a.name_ar:a.name_en):(ar?a.bank_name_ar:a.bank_name_en))}</option>)}</PlaceholderSelect></label>
      <label>{t.amount}<MoneyInput suffix={currencyLabel(draft.currency_code,ar)} type="number" min="0.01" step="0.01" placeholder="0.00" value={line.amount} onChange={e=>updateTender(line.id,{amount:e.target.value})} required/></label>
      {isFeeSource(line)&&<label className={feeRowInvalid(line)?"has-error":""} data-tooltip={t.bankFeesHint}>{t.bankFees}<MoneyInput suffix={currencyLabel(draft.currency_code,ar)} type="number" min="0" step="0.01" max={line.amount||undefined} placeholder="0.00" value={line.bank_fees} onChange={e=>updateTenderFee(line.id,e.target.value)}/>{feeRowInvalid(line)&&<small className="field-error" role="alert">{t.bankFeesTooHigh}</small>}</label>}
      {(line.payment_method==="bank"||line.payment_method==="check")&&<label>{t.paymentRef}<input value={line.reference_number} onChange={e=>updateTender(line.id,{reference_number:e.target.value})}/></label>}
      <button type="button" className="catalog-button row-icon-button" data-tooltip={t.addTender} aria-label={t.addTender} onClick={addTender} disabled={expenseMode||costOrderMode}><Plus size={14}/></button><button type="button" className="catalog-button row-icon-button is-danger" data-tooltip={t.removeTender} aria-label={t.removeTender} disabled={tenders.length<=1} onClick={()=>removeTender(line.id)}><X size={14}/></button>
    </div>;})}
    <div className="tender-total"><span>{t.tenderTotal}</span><strong>{fmt(tenderTotal,draft.currency_code)}</strong>{effectiveBankFees>0&&<><span className="tender-fee-line">{t.bankFees}</span><strong className="tender-fee-value">{fmt(effectiveBankFees,draft.currency_code)}</strong><span className="tender-fee-line">{kind==="payment"?(ar?"إجمالي المسحوب من الحساب":"Total debited from the account"):(ar?"صافي المقبوض في الحساب":"Net received in the account")}</span><strong className="tender-fee-value">{fmt(feeNetAmount,draft.currency_code)}</strong></>}</div>
    {effectiveBankFees>0&&<div className="notice"><span className="notice-dot"/>{ar?"كل رسوم مصرفية تُخصم من مصدرها هي فقط، ويظهر أثرها على ذلك الحساب وحده. مبلغ السند لا يتغيّر، وتُرحَّل الرسوم مصروفاً مستقلاً على حساب 6130.":"Each bank fee is charged to its own source only and shows on that account alone. The voucher amount does not change and every fee posts as a separate 6130 expense."}</div>}</div>
    <div className="full voucher-amount-row">
     <label>{t.amount}<MoneyInput suffix={currencyLabel(draft.currency_code,ar)} value={tenderTotal.toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})} readOnly/></label>
     {!expenseMode&&<label>{t.discount}<MoneyInput suffix={currencyLabel(draft.currency_code,ar)} type="number" min="0" step="0.01" placeholder="0.00" value={draft.discount} onChange={e=>setDraft(v=>({...v,discount:e.target.value}))}/></label>}
     {!expenseMode&&<label>{t.totalDue}<MoneyInput suffix={currencyLabel(draft.currency_code,ar)} value={(tenderTotal+discountTotal).toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:2})} readOnly/></label>}
     <label>{t.date}<DateInput type="date" value={draft.document_date} onChange={e=>setDraft(v=>({...v,document_date:e.target.value}))} required/></label>
    </div>
    {!expenseMode&&<div className="notice full"><span className="notice-dot"/>{costOrderMode?t.discountCostOrderHint:t.discountHint}</div>}
    {draft.currency_code!==baseCurrency&&<label>{t.exchangeRate}<input type="number" min="0.000001" step="0.000001" value={draft.exchange_rate} readOnly required/></label>}
    <FormNotes value={draft.notes} onChange={notes=>setDraft(v=>({...v,notes}))} label={t.notes} maxLength={1000}/>
   </div>{selectedInvoice&&<div className="treasury-invoice-balance"><span>{t.outstanding}</span><strong>{fmt(selectedInvoice.total-selectedInvoice.reserved,selectedInvoice.currency_code)}</strong></div>}{draft.party_id&&!draft.invoice_id&&!eligibleInvoices.length&&<div className="notice"><span className="notice-dot"/>{t.partyOnlyInvoice}</div>}
    {error&&<div className="auth-message error">{error}</div>}<div className="catalog-form-actions"><button type="button" className="catalog-button" onClick={closeTreasuryModal} disabled={saving}>{t.cancel}</button><button type="submit" className="catalog-button primary" onClick={()=>{voucherSubmitIntent.current="draft";}} disabled={saving||!bankFeesValid}>{saving?t.saving:t.create}</button><button type="submit" className="catalog-button primary" onClick={()=>{voucherSubmitIntent.current="post";}} disabled={saving||!canWrite||!bankFeesValid}>{ar?"حفظ وترحيل":"Save & Post"}</button></div>
   </form>:modal==="cashBox"?<form onSubmit={saveCashBox}><div className="catalog-form"><label>{t.code}<input value={cashDraft.account_code} placeholder={ar?"مثال: CASH-01":"e.g. CASH-01"} onChange={e=>setCashDraft(v=>({...v,account_code:e.target.value}))} required/></label><label>{t.currency}<PlaceholderSelect value={cashDraft.currency_code} required hint={ar?"اختر العملة":"Select currency"} onChange={e=>setCashDraft(v=>({...v,currency_code:e.target.value}))}>{currencies.map(x=><option key={x.code} value={x.code}>{ar?x.name_ar:x.name_en}</option>)}</PlaceholderSelect></label><label>{t.cashName} (AR)<input value={cashDraft.name_ar} onChange={e=>setCashDraft(v=>({...v,name_ar:e.target.value}))} required/></label><label>{t.cashName} (EN)<input value={cashDraft.name_en} onChange={e=>setCashDraft(v=>({...v,name_en:e.target.value}))} required/></label><label className="full">{t.glAccount}<PlaceholderSelect value={cashDraft.gl_account_id} required hint={t.chooseAccount} onChange={e=>setCashDraft(v=>({...v,gl_account_id:e.target.value}))}>{availableGlAccounts.map(a=><option key={a.id} value={a.id}>{ar?a.name_ar:a.name_en}</option>)}</PlaceholderSelect></label></div>{error&&<div className="auth-message error">{error}</div>}<div className="catalog-form-actions"><button type="button" className="catalog-button" onClick={closeTreasuryModal}>{t.cancel}</button><button className="catalog-button primary" disabled={saving}>{t.save}</button></div></form>:modal==="wallet"?<form onSubmit={saveWallet}><div className="catalog-form"><label>{t.code}<input value={walletDraft.wallet_code} placeholder={ar?"مثال: WALLET-01":"e.g. WALLET-01"} onChange={e=>setWalletDraft(v=>({...v,wallet_code:e.target.value}))} required/></label><label>{t.walletProvider}<input dir="ltr" value={walletDraft.provider_code} placeholder="vodafone" onChange={e=>setWalletDraft(v=>({...v,provider_code:e.target.value}))}/></label><label>{t.currency}<PlaceholderSelect value={walletDraft.currency_code} required hint={ar?"اختر العملة":"Select currency"} onChange={e=>setWalletDraft(v=>({...v,currency_code:e.target.value}))}>{currencies.map(x=><option key={x.code} value={x.code}>{ar?x.name_ar:x.name_en}</option>)}</PlaceholderSelect></label><label>{t.walletNumber}<input dir="ltr" value={walletDraft.wallet_number} onChange={e=>setWalletDraft(v=>({...v,wallet_number:e.target.value}))}/></label><label>{t.cashName} (AR)<input value={walletDraft.name_ar} onChange={e=>setWalletDraft(v=>({...v,name_ar:e.target.value}))} required/></label><label>{t.cashName} (EN)<input value={walletDraft.name_en} onChange={e=>setWalletDraft(v=>({...v,name_en:e.target.value}))} required/></label><label className="full">{t.glAccount}<PlaceholderSelect value={walletDraft.gl_account_id} required hint={t.chooseAccount} onChange={e=>setWalletDraft(v=>({...v,gl_account_id:e.target.value}))}>{availableGlAccounts.map(a=><option key={a.id} value={a.id}>{ar?a.name_ar:a.name_en}</option>)}</PlaceholderSelect></label><label className="full">{t.legacyBank}<PlaceholderSelect value={walletDraft.legacy_bank_account_id} hint={ar?"اختياري — اتركه فارغًا للمحافظ المستقلة":"Optional — leave empty for a standalone wallet"} onChange={e=>setWalletDraft(v=>({...v,legacy_bank_account_id:e.target.value}))}>{banks.map(b=><option key={b.id} value={b.id}>{ar?b.bank_name_ar:b.bank_name_en}</option>)}</PlaceholderSelect></label></div>{error&&<div className="auth-message error">{error}</div>}<div className="catalog-form-actions"><button type="button" className="catalog-button" onClick={closeTreasuryModal}>{t.cancel}</button><button className="catalog-button primary" disabled={saving}>{t.save}</button></div></form>:<form onSubmit={saveBank}><div className="catalog-form"><label>{t.code}<input value={bankDraft.bank_code} placeholder={ar?"مثال: BANK-01":"e.g. BANK-01"} onChange={e=>setBankDraft(v=>({...v,bank_code:e.target.value}))} required/></label><label>{t.currency}<PlaceholderSelect value={bankDraft.currency_code} required hint={ar?"اختر العملة":"Select currency"} onChange={e=>setBankDraft(v=>({...v,currency_code:e.target.value}))}>{currencies.map(x=><option key={x.code} value={x.code}>{ar?x.name_ar:x.name_en}</option>)}</PlaceholderSelect></label><label>{t.bankName} (AR)<input value={bankDraft.bank_name_ar} onChange={e=>setBankDraft(v=>({...v,bank_name_ar:e.target.value}))} required/></label><label>{t.bankName} (EN)<input value={bankDraft.bank_name_en} onChange={e=>setBankDraft(v=>({...v,bank_name_en:e.target.value}))} required/></label><label>{t.accountName}<input value={bankDraft.account_name} onChange={e=>setBankDraft(v=>({...v,account_name:e.target.value}))} required/></label><label>{t.accountNumber}<input value={bankDraft.account_number} onChange={e=>setBankDraft(v=>({...v,account_number:e.target.value}))}/></label><label>{t.iban}<input value={bankDraft.iban} onChange={e=>setBankDraft(v=>({...v,iban:e.target.value}))}/></label><label className="full">{t.glAccount}<PlaceholderSelect value={bankDraft.gl_account_id} required hint={t.chooseAccount} onChange={e=>setBankDraft(v=>({...v,gl_account_id:e.target.value}))}>{availableGlAccounts.map(a=><option key={a.id} value={a.id}>{ar?a.name_ar:a.name_en}</option>)}</PlaceholderSelect></label></div>{error&&<div className="auth-message error">{error}</div>}<div className="catalog-form-actions"><button type="button" className="catalog-button" onClick={closeTreasuryModal}>{t.cancel}</button><button className="catalog-button primary" disabled={saving}>{t.save}</button></div></form>}
  </div></div>}
  {modal==="recon"&&<div className="modal-backdrop" role="presentation"><div className="catalog-modal wide treasury-modal" role="dialog" aria-modal="true"><h2>{t.addRecon}</h2><form onSubmit={createRecon}><div className="catalog-form"><label className="full">{t.account}<PlaceholderSelect value={reconDraft.bank_account_id} required hint={t.chooseAccount} onChange={e=>setReconDraft(v=>({...v,bank_account_id:e.target.value}))}>{banks.map(b=><option key={b.id} value={b.id}>{ar?b.bank_name_ar:b.bank_name_en}</option>)}</PlaceholderSelect></label><label>{t.date}<DateInput type="date" value={reconDraft.statement_date} onChange={e=>setReconDraft(v=>({...v,statement_date:e.target.value}))} required/></label><label>{t.opening}<input type="number" step="0.01" placeholder="0.00" value={reconDraft.opening} onChange={e=>setReconDraft(v=>({...v,opening:e.target.value}))} required/></label><label>{t.closing}<input type="number" step="0.01" placeholder="0.00" value={reconDraft.closing} onChange={e=>setReconDraft(v=>({...v,closing:e.target.value}))} required/></label><label className="full">{t.notes}<input value={reconDraft.notes} onChange={e=>setReconDraft(v=>({...v,notes:e.target.value}))}/></label></div>{error&&<div className="auth-message error">{error}</div>}<div className="catalog-form-actions"><button type="button" className="catalog-button" onClick={closeTreasuryModal}>{t.cancel}</button><button className="catalog-button primary" disabled={saving||!banks.length}>{t.save}</button></div></form></div></div>}
  
  {modal==="transfer"&&<div className="modal-backdrop" role="presentation"><div className="catalog-modal wide treasury-modal" role="dialog" aria-modal="true"><h2>{t.addTransfer}</h2><form onSubmit={createTransfer}><div className="catalog-form">
   <label>{t.source}<PlaceholderSelect value={transferDraft.source_type} required hint={ar?"اختر نوع الحساب":"Select account type"} onChange={e=>changeTransferSourceType(e.target.value)}><option value="cash">{t.cash}</option><option value="bank">{t.banks}</option><option value="wallet">{t.wallets}</option></PlaceholderSelect></label>
   <label>{t.chooseAccount}<PlaceholderSelect value={transferDraft.source_id} disabled={!transferDraft.source_type} required hint={t.chooseAccount} onChange={e=>{const a=(transferDraft.source_type==="cash"?cashBoxes:transferDraft.source_type==="wallet"?wallets:banks).find(x=>x.id===e.target.value);setTransferDraft(v=>({...v,source_id:e.target.value,currency_code:a?.currency_code||v.currency_code,destination_id:""}));}}>{transferSourceAccounts.map(a=><option key={a.id} value={a.id}>{("name_ar" in a?(ar?a.name_ar:a.name_en):(ar?a.bank_name_ar:a.bank_name_en))}</option>)}</PlaceholderSelect></label>
   <label>{t.destination}<PlaceholderSelect value={transferDraft.destination_type} required hint={ar?"اختر نوع الحساب":"Select account type"} onChange={e=>changeTransferDestinationType(e.target.value)}><option value="cash">{t.cash}</option><option value="bank">{t.banks}</option><option value="wallet">{t.wallets}</option></PlaceholderSelect></label>
   <label>{t.chooseAccount}<PlaceholderSelect value={transferDraft.destination_id} disabled={!transferDraft.destination_type||!transferDraft.currency_code} required hint={t.chooseAccount} onChange={e=>setTransferDraft(v=>({...v,destination_id:e.target.value}))}>{transferDestinationAccounts.filter(a=>a.currency_code===transferDraft.currency_code).map(a=><option key={a.id} value={a.id}>{("name_ar" in a?(ar?a.name_ar:a.name_en):(ar?a.bank_name_ar:a.bank_name_en))}</option>)}</PlaceholderSelect></label>
   <label>{t.amount}<MoneyInput suffix={currencyLabel(transferDraft.currency_code,ar)} type="number" min="0.01" step="0.01" placeholder="0.00" value={transferDraft.amount} onChange={e=>setTransferDraft(v=>({...v,amount:e.target.value}))} required/></label>
   
   {transferDraft.currency_code!==baseCurrency&&<label>{t.exchangeRate}<input type="number" min="0.000001" step="0.000001" placeholder={ar?"مثال: 1":"e.g. 1"} value={transferDraft.exchange_rate} onChange={e=>setTransferDraft(v=>({...v,exchange_rate:e.target.value}))} required/></label>}
   <label>{t.date}<DateInput type="date" value={transferDraft.date} onChange={e=>setTransferDraft(v=>({...v,date:e.target.value}))} required/></label>
   <label>{t.reference}<input value={transferDraft.reference} onChange={e=>setTransferDraft(v=>({...v,reference:e.target.value}))}/></label>
   <label className="full">{t.notes}<input value={transferDraft.notes} onChange={e=>setTransferDraft(v=>({...v,notes:e.target.value}))}/></label>
  </div>{error&&<div className="auth-message error">{error}</div>}<div className="catalog-form-actions"><button type="button" className="catalog-button" onClick={closeTreasuryModal}>{t.cancel}</button><button className="catalog-button primary" disabled={saving||!transferSource||!transferDestination||transferSource.currency_code!==transferDestination.currency_code}>{saving?t.saving:t.save}</button></div></form></div></div>}
  {modal==="line"&&<div className="modal-backdrop" role="presentation"><div className="catalog-modal wide treasury-modal" role="dialog" aria-modal="true"><h2>{t.addLine}</h2><form onSubmit={addReconLine}><div className="catalog-form"><label>{t.date}<DateInput type="date" max={activeRecon?.statement_date} value={lineDraft.date} onChange={e=>setLineDraft(v=>({...v,date:e.target.value}))} required/></label><label>{t.referenceLine}<input value={lineDraft.reference} onChange={e=>setLineDraft(v=>({...v,reference:e.target.value}))}/></label><label className="full">{t.description}<input value={lineDraft.description} onChange={e=>setLineDraft(v=>({...v,description:e.target.value}))}/></label><label>{t.debit}<input type="number" min="0" step="0.01" placeholder="0.00" value={lineDraft.debit} onChange={e=>setLineDraft(v=>({...v,debit:e.target.value,credit:Number(e.target.value)>0?"":v.credit}))}/></label><label>{t.credit}<input type="number" min="0" step="0.01" placeholder="0.00" value={lineDraft.credit} onChange={e=>setLineDraft(v=>({...v,credit:e.target.value,debit:Number(e.target.value)>0?"":v.debit}))}/></label></div>{error&&<div className="auth-message error">{error}</div>}<div className="catalog-form-actions"><button type="button" className="catalog-button" onClick={closeTreasuryModal}>{t.cancel}</button><button className="catalog-button primary" disabled={saving||Number(lineDraft.debit)+Number(lineDraft.credit)<=0}>{t.save}</button></div></form></div></div>}
 </section>;
}
