import {shortDocumentNumber, formatDate, currencyLabel, originalNote } from "../../lib/format";
import { Fragment, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useErpRealtimeRefresh } from "../../lib/realtime";
import { Plus, BookOpen, Calculator, CalendarDays, CheckCircle2, Eye, Pencil, RotateCcw, Lock, LockOpen, Search, Trash2, XCircle, Wallet } from "lucide-react";
import type { Language } from "../../i18n";
import type { Json, Tables } from "../../lib/database.types";
import { supabase } from "../../lib/supabase";
import { financialReports } from "../../lib/financialReports";
import { getErpScope, getDatabaseError, localDateString, fetchAllRows } from "../../lib/erp";
import { nextDocumentNumber } from "../../lib/documentNumber";
import { invalidateQueryCache } from "../../lib/queryCache";
import { downloadExcelFile } from "../../lib/export";
import DateRangeFilter from "../../components/DateRangeFilter";
import DateInput from "../../components/DateInput";
import PlaceholderSelect from "../../components/PlaceholderSelect";
import ConfirmDialog from "../../components/ConfirmDialog";
import FixedAssetsPage from "./FixedAssetsPage";
import BudgetsPage from "./BudgetsPage";
import { fmtMoney, fmtMovement, formatRunningBalance } from "../../lib/money";
import { fetchJournalSourceDetails, journalKindFromRow, journalSourceLabel, type JournalSourceDetail } from "../../lib/journalSource";
import { useActionPermissions } from "../../lib/actionPermissions";
import { confirmOnTouch } from "../../lib/touchConfirm";

type Account=Pick<Tables<"chart_of_accounts">,"id"|"account_code"|"name_ar"|"name_en"|"account_type"|"normal_balance"|"allow_posting"|"is_active"|"parent_account_id"|"cash_flow_category">;
type Period=Pick<Tables<"financial_periods">,"id"|"period_code"|"start_date"|"end_date"|"status">;
type Journal=Pick<Tables<"journals">,"id"|"journal_number"|"journal_date"|"description"|"status"|"reversal_of">&{is_manual_entry?:boolean|null;is_closing_entry?:boolean|null};
type JournalLine=Pick<Tables<"journal_lines">,"journal_id"|"account_id"|"account_code"|"debit"|"credit"|"description"|"cost_center_id">;
type CostCenter=Pick<Tables<"cost_centers">,"id"|"code"|"name_ar"|"name_en"|"parent_id"|"is_active">;
type TreasuryLink={kind:"cash"|"bank"|"wallet";id:string;gl_account_id:string;name_ar:string;name_en:string;code:string;currency_code:string;legacy_bank_account_id?:string|null};
type JournalDraftLine={accountId:string;costCenterId:string;debit:string;credit:string;description:string};
type AccountType="asset"|"liability"|"equity"|"revenue"|"expense"|"cost_of_sales";
type StatementType="trial_balance"|"income_statement"|"balance_sheet";
type CashFlowCategory="operating"|"investing"|"financing"|"unclassified"|"excluded";
type ReportType=StatementType|"cost_center"|"cash_flow";
type CashFlowRow={account_id:string;account_code:string;account_name_ar:string;account_name_en:string|null;cash_flow_category:CashFlowCategory;cash_inflow:number;cash_outflow:number;net_cash_flow:number;base_currency:string};
type CostCenterReportRow={cost_center_id:string|null;cost_center_code:string;cost_center_name_ar:string;cost_center_name_en:string;total_debit:number;total_credit:number;revenue_credit:number;operating_cost_debit:number;net_result:number;base_currency:string;is_unallocated:boolean};
type WorkspaceMetrics={openingDebit:number;openingCredit:number;periodDebit:number;periodCredit:number;closingDebit:number;closingCredit:number;net:number;visible_net:number;sections:Record<string,{all:number;visible:number}>};
const emptyWorkspaceMetrics:WorkspaceMetrics={openingDebit:0,openingCredit:0,periodDebit:0,periodCredit:0,closingDebit:0,closingCredit:0,net:0,visible_net:0,sections:{}};
type StatementRow={display_amount?:number;has_display_balance?:boolean;account_id:string|null;account_code:string;account_name_ar:string;account_name_en:string|null;account_type:string;normal_balance:string;opening_debit:number;opening_credit:number;period_debit:number;period_credit:number;closing_debit:number;closing_credit:number;base_currency:string;is_synthetic:boolean};
type AccountLedgerRow={journal_id:string;journal_number:string;journal_date:string;journal_description:string|null;line_description:string|null;debit:number;credit:number;account_code:string;cost_center_id:string|null;opening_balance:number};
const JOURNAL_PAGE_SIZE=200;

const words={
 ar:{title:"الحسابات العامة",subtitle:"دليل الحسابات والفترات المالية والقيود اليومية",accounts:"دليل الحسابات",costCenters:"مراكز التكلفة",costCenter:"مركز التكلفة",costCenterCode:"كود المركز",costCenterAnalysis:"تحليل مراكز التكلفة",operatingCosts:"تكاليف التشغيل",netResult:"صافي النتيجة",unallocated:"غير موزع",newCostCenter:"إضافة مركز تكلفة",parentCostCenter:"المركز الأب",active:"نشط",costCenterSaved:"تم حفظ مركز التكلفة.",reports:"القوائم المالية",trialBalance:"ميزان المراجعة",incomeStatement:"قائمة الدخل",balanceSheet:"الميزانية العمومية",cashFlow:"قائمة التدفقات النقدية",category:"تصنيف التدفق",operating:"تشغيلية",investing:"استثمارية",financing:"تمويلية",unclassified:"غير مصنف",excluded:"مستبعد",cashInflow:"تدفقات نقدية داخلة",cashOutflow:"تدفقات نقدية خارجة",netCashFlow:"صافي التدفق النقدي",categorySaved:"تم تحديث تصنيف التدفق النقدي.",reportFrom:"من تاريخ",reportTo:"حتى تاريخ",runReport:"عرض التقرير",openingDebit:"أول المدة مدين",openingCredit:"أول المدة دائن",periodDebit:"الحركة مدينة",periodCredit:"الحركة دائنة",closingDebit:"آخر المدة مدين",closingCredit:"آخر المدة دائن",journals:"القيود اليومية",periods:"الفترات المالية",addAccount:"إضافة حساب",addJournal:"إنشاء قيد",addPeriod:"إنشاء فترة",seed:"تهيئة دليل حسابات افتراضي",code:"كود الحساب",name:"اسم الحساب",nameAr:"الاسم بالعربية",nameEn:"الاسم بالإنجليزية",type:"نوع الحساب",normal:"طبيعة الحساب",debit:"مدين",credit:"دائن",asset:"أصول",liability:"التزامات",equity:"حقوق ملكية",revenue:"إيرادات",expense:"مصروفات",cost_of_sales:"تكلفة المبيعات",posting:"يقبل الترحيل",number:"رقم القيد",date:"التاريخ",description:"البيان",debitAccount:"الحساب المدين",creditAccount:"الحساب الدائن",amount:"المبلغ",lineAccount:"الحساب",lineDescription:"بيان السطر",addLine:"إضافة سطر",removeLine:"حذف",totalDebit:"إجمالي المدين",totalCredit:"إجمالي الدائن",difference:"الفرق",status:"الحالة",draft:"مسودة",posted:"مرحل",open:"مفتوحة",closed:"مغلقة",close:"إغلاق الفترة",closing:"جارٍ الإغلاق…",reopen:"إعادة فتح الفترة",reopening:"جارٍ إعادة الفتح…",reopenReason:"سبب إعادة الفتح",reopenHelp:"تُسجل العملية في سجل التدقيق. لا يمكن فتح فترة تتداخل مع فترة أخرى مفتوحة.",periodCode:"كود الفترة",from:"من تاريخ",to:"إلى تاريخ",search:"ابحث بالكود أو اسم الحساب...",journalSearch:"ابحث برقم القيد أو البيان أو الحالة...",create:"حفظ",cancel:"إلغاء",actions:"الإجراءات",post:"ترحيل القيد",postingNow:"جارٍ الترحيل…",reverse:"عكس القيد",reversalReason:"سبب عكس القيد",reversalDate:"تاريخ القيد العكسي",reverseConfirm:"سيتم إنشاء قيد عكسي مرحّل مع الاحتفاظ بالقيد الأصلي وسجل التدقيق.",reversed:"تم عكسه",reversalJournal:"قيد عكسي",reverseDone:"تم إنشاء وترحيل القيد العكسي.",cancelled:"ملغي",cancelDraft:"إلغاء المسودة",cancellingDraft:"جارٍ إلغاء المسودة…",cancelDraftDone:"تم إلغاء مسودة القيد.",refresh:"تحديث",countAccounts:"عدد الحسابات",countJournals:"عدد القيود",countPeriods:"الفترات المالية",balance:"إجمالي المدين / الدائن",required:"أكمل الحقول المطلوبة وتأكد من صحة المبلغ والتاريخ.",sameAccount:"يجب اختيار حسابين مختلفين.",saved:"تم حفظ المستند بنجاح.",postedMsg:"تم ترحيل القيد بعد التحقق من التوازن والفترة والصلاحيات.",seeded:"تم تهيئة دليل الحسابات وتفعيل حسابات التشغيل المطلوبة.",noAccounts:"أضف دليل الحسابات أولاً أو استخدم التهيئة الافتراضية.",empty:"لا توجد بيانات مسجلة.",demo:"لا يتم ترحيل أي قيد إلا إذا كان متوازناً، وحساباته نشطة وتقبل الترحيل، وتاريخه داخل فترة مالية مفتوحة.",header:"حساب تجميعي",account:"حساب تفصيلي"},
 en:{title:"General Ledger",subtitle:"Chart of accounts, financial periods and journal entries",accounts:"Chart of Accounts",costCenters:"Cost Centers",costCenter:"Cost Center",costCenterCode:"Center Code",costCenterAnalysis:"Cost Center Analysis",operatingCosts:"Operating Costs",netResult:"Net Result",unallocated:"Unallocated",newCostCenter:"Add Cost Center",parentCostCenter:"Parent Cost Center",active:"Active",costCenterSaved:"Cost center saved.",reports:"Financial Statements",trialBalance:"Trial Balance",incomeStatement:"Income Statement",balanceSheet:"Balance Sheet",cashFlow:"Cash Flow Statement",category:"Cash Flow Category",operating:"Operating",investing:"Investing",financing:"Financing",unclassified:"Unclassified",excluded:"Excluded",cashInflow:"Cash Inflow",cashOutflow:"Cash Outflow",netCashFlow:"Net Cash Flow",categorySaved:"Cash flow category updated.",reportFrom:"From Date",reportTo:"To Date",runReport:"Generate Report",openingDebit:"Opening Debit",openingCredit:"Opening Credit",periodDebit:"Period Debit",periodCredit:"Period Credit",closingDebit:"Closing Debit",closingCredit:"Closing Credit",journals:"Journal Entries",periods:"Financial Periods",addAccount:"Add Account",addJournal:"Create Journal",addPeriod:"Create Period",seed:"Set Up Default Chart",code:"Account Code",name:"Account Name",nameAr:"Arabic Name",nameEn:"English Name",type:"Account Type",normal:"Normal Balance",debit:"Debit",credit:"Credit",asset:"Assets",liability:"Liabilities",equity:"Equity",revenue:"Revenue",expense:"Expenses",cost_of_sales:"Cost of Sales",posting:"Allow Posting",number:"Journal No.",date:"Date",description:"Description",debitAccount:"Debit Account",creditAccount:"Credit Account",amount:"Amount",lineAccount:"Account",lineDescription:"Line Description",addLine:"Add Line",removeLine:"Remove",totalDebit:"Total Debit",totalCredit:"Total Credit",difference:"Difference",status:"Status",draft:"Draft",posted:"Posted",open:"Open",closed:"Closed",close:"Close Period",closing:"Closing…",reopen:"Reopen Period",reopening:"Reopening…",reopenReason:"Reason for reopening",reopenHelp:"This action is recorded in the audit log. A period overlapping another open period cannot be reopened.",periodCode:"Period Code",from:"Start Date",to:"End Date",search:"Search account code or name...",journalSearch:"Search journal number, description or status...",create:"Save",cancel:"Cancel",actions:"Actions",post:"Post Journal",postingNow:"Posting…",reverse:"Reverse Journal",reversalReason:"Reversal reason",reversalDate:"Reversal date",reverseConfirm:"A new posted reversal journal will be created. The original journal and audit history will remain unchanged.",reversed:"Reversed",reversalJournal:"Reversal journal",reverseDone:"Reversal journal created and posted.",cancelled:"Cancelled",cancelDraft:"Cancel Draft",cancellingDraft:"Cancelling draft…",cancelDraftDone:"Journal draft cancelled.",refresh:"Refresh",countAccounts:"Accounts",countJournals:"Journals",countPeriods:"Financial Periods",balance:"Total Debit / Credit",required:"Complete the required fields and enter a valid amount and date.",sameAccount:"Select two different accounts.",saved:"Record saved successfully.",postedMsg:"Journal posted after balance, period and permission checks.",seeded:"Default chart set up and required workflow accounts activated.",noAccounts:"Add accounts first or use the default chart setup.",empty:"No records found.",demo:"A journal can only be posted when balanced, all accounts are active and postable, and its date falls within exactly one open financial period.",header:"Control Account",account:"Posting Account"}
};

type DefaultHeader={code:string;ar:string;en:string;type:AccountType;normal:"debit"|"credit";posting:boolean};
const defaultHeaders:DefaultHeader[]=[
 {code:"1000",ar:"الأصول",en:"Assets",type:"asset" as AccountType,normal:"debit",posting:false},
 {code:"2000",ar:"الالتزامات",en:"Liabilities",type:"liability" as AccountType,normal:"credit",posting:false},
 {code:"3000",ar:"حقوق الملكية",en:"Equity",type:"equity" as AccountType,normal:"credit",posting:false},
 {code:"4000",ar:"الإيرادات",en:"Revenue",type:"revenue" as AccountType,normal:"credit",posting:false},
 {code:"5000",ar:"تكلفة المبيعات",en:"Cost of Sales",type:"cost_of_sales" as AccountType,normal:"debit",posting:false},
 {code:"6000",ar:"المصروفات",en:"Expenses",type:"expense" as AccountType,normal:"debit",posting:false},
 {code:"7000",ar:"تكاليف التصنيع",en:"Manufacturing Costs",type:"cost_of_sales" as AccountType,normal:"debit",posting:false}
];
type DefaultLeaf=[string,string,string,AccountType,"debit"|"credit",string];
const defaultLeaves:DefaultLeaf[]=[
 ["1100","الخزينة","Cash","asset","debit","1000"],["1110","البنوك","Banks","asset","debit","1000"],
 ["1200","العملاء","Accounts Receivable","asset","debit","1000"],["1250","سلف العاملين","Employee Advances Receivable","asset","debit","1000"],["1300","مخزون خامات","Raw Materials Inventory","asset","debit","1000"],
 ["1310","مخزون تحت التشغيل","Work in Progress","asset","debit","1000"],["1320","مخزون إنتاج تام","Finished Goods Inventory","asset","debit","1000"],
 ["1330","مخزون بضاعة مشتراة","Purchased Goods Inventory","asset","debit","1000"],["2100","الموردون","Accounts Payable","liability","credit","2000"],
 ["2200","ضريبة قيمة مضافة مستحقة","VAT Payable","liability","credit","2000"],["2210","تكاليف تصنيع مستحقة","Accrued Manufacturing Costs","liability","credit","2000"],["2220","رواتب وأجور مستحقة","Payroll Payable","liability","credit","2000"],["2230","استقطاعات رواتب مستحقة","Payroll Deductions Payable","liability","credit","2000"],["3100","رأس المال","Capital","equity","credit","3000"],
 ["3200","الأرباح المحتجزة","Retained Earnings","equity","credit","3000"],["4100","إيرادات المبيعات","Sales Revenue","revenue","credit","4000"],
 ["4200","مردودات المبيعات","Sales Returns","revenue","debit","4000"],["5100","تكلفة البضاعة المباعة","Cost of Goods Sold","cost_of_sales","debit","5000"],
 ["6100","مصروفات تشغيل","Operating Expenses","expense","debit","6000"],["6110","مصروفات الرواتب والأجور","Salaries and Wages Expense","expense","debit","6000"],["7100","تكاليف تصنيع مباشرة","Direct Manufacturing Costs","cost_of_sales","debit","7000"],
 ["7200","تكاليف تشغيل لدى الغير","Subcontracting Costs","cost_of_sales","debit","7000"],
 ["7300","هالك إنتاج","Manufacturing Waste","cost_of_sales","debit","7000"],
 ["4900","أرباح فروق الجرد","Inventory Count Gains","revenue","credit","4000"],["6400","خسائر فروق الجرد","Inventory Count Losses","expense","debit","6000"]
];

/** "Contains" search folded to the shapes users actually type: alef/ya/ta
 *  marbuta variants and diacritics must not break a match on part of a name. */
function foldSearchText(value:string| null | undefined):string{
 return (value||"").normalize("NFKC").toLowerCase()
  .replace(/[\u064B-\u0652\u0670\u0640]/g,"")
  .replace(/[\u0623\u0625\u0622]/g,"\u0627")
  .replace(/\u0649/g,"\u064A")
  .replace(/\u0629/g,"\u0647")
  .trim();
}

export default function AccountingPage({language,canWrite=false,canManageSettings=false,accountsOnly=false,hideAccounts=false,isActive=true}:{language:Language;canWrite?:boolean;canManageSettings?:boolean;accountsOnly?:boolean;hideAccounts?:boolean;isActive?:boolean}){
 const ar=language==="ar",t=words[language];
 const perms=useActionPermissions();
 const journalCreateLocked=!canWrite||!perms.can("accounting.journal.create");
 const journalPostLocked=!canWrite||!perms.can("accounting.journal.post");
 const journalCreateHint=ar?"لا تملك صلاحية إنشاء قيد":"You do not have the journal-create permission";
 const journalPostHint=ar?"لا تملك صلاحية ترحيل/عكس قيد":"You do not have the journal-post permission";
 const [tab,setTab]=useState<"accounts"|"journals"|"periods"|"reports"|"cost_centers"|"fixed_assets"|"budgets">(hideAccounts&&!accountsOnly?"reports":"accounts");
 const [workspaceMetrics,setWorkspaceMetrics]=useState<WorkspaceMetrics>(emptyWorkspaceMetrics);
 const [previousMetrics,setPreviousMetrics]=useState<WorkspaceMetrics>(emptyWorkspaceMetrics);
 const [cashMetrics,setCashMetrics]=useState({inflow:0,outflow:0,net:0});
 const [centerMetrics,setCenterMetrics]=useState({revenue:0,costs:0,net:0,debit:0,credit:0});
 const [reportType,setReportType]=useState<ReportType>("trial_balance"),[reportStart,setReportStart]=useState(""),[reportEnd,setReportEnd]=useState(""),[statementRows,setStatementRows]=useState<StatementRow[]>([]),[costCenterReportRows,setCostCenterReportRows]=useState<CostCenterReportRow[]>([]),[cashFlowRows,setCashFlowRows]=useState<CashFlowRow[]>([]),[reportLoading,setReportLoading]=useState(false),[hideZero,setHideZero]=useState(true),[comparePrev,setComparePrev]=useState(false),[prevRows,setPrevRows]=useState<StatementRow[]|null>(null),[ledgerRow,setLedgerRow]=useState<StatementRow|null>(null),[expandedLedgerJournal,setExpandedLedgerJournal]=useState<string|null>(null);
 const [accounts,setAccounts]=useState<Account[]>([]),[periods,setPeriods]=useState<Period[]>([]),[journals,setJournals]=useState<Journal[]>([]),[lines,setLines]=useState<JournalLine[]>([]),[baseCurrency,setBaseCurrency]=useState("EGP"),[costCenters,setCostCenters]=useState<CostCenter[]>([]);
  const [journalsHasMore,setJournalsHasMore]=useState(false),[journalsLoadingMore,setJournalsLoadingMore]=useState(false),[journalTotals,setJournalTotals]=useState({totalCount:0,postedCount:0,debit:0,credit:0});
  const [ledgerRowsData,setLedgerRowsData]=useState<AccountLedgerRow[]>([]),[ledgerLoading,setLedgerLoading]=useState(false);
 const [treasuryLinks,setTreasuryLinks]=useState<TreasuryLink[]>([]),[treasuryNameModal,setTreasuryNameModal]=useState<TreasuryLink|null>(null),[treasuryNameDraft,setTreasuryNameDraft]=useState({nameAr:"",nameEn:""});
 const [openingLinks,setOpeningLinks]=useState<{cash_box_id:string|null;bank_account_id:string|null}[]>([]),[openingModal,setOpeningModal]=useState<TreasuryLink|null>(null),[openingDraft,setOpeningDraft]=useState({opening_date:localDateString(),amount:"",exchange_rate:"1",equity_account_id:""});
 const [query,setQuery]=useState(""),[journalSearch,setJournalSearch]=useState(""),[dateRange,setDateRange]=useState({from:"",to:""}),[accountSortKey,setAccountSortKey]=useState<"code"|"name"|"type"|"posting">("code"),[accountSortDirection,setAccountSortDirection]=useState<"asc"|"desc">("asc"),[journalSortKey,setJournalSortKey]=useState<"number"|"date"|"description"|"status">("date"),[journalSortDirection,setJournalSortDirection]=useState<"asc"|"desc">("desc"),[costCenterSortKey,setCostCenterSortKey]=useState<"code"|"name"|"parent"|"status">("code"),[costCenterSortDirection,setCostCenterSortDirection]=useState<"asc"|"desc">("asc"),[periodSortKey,setPeriodSortKey]=useState<"code"|"from"|"to"|"status">("from"),[periodSortDirection,setPeriodSortDirection]=useState<"asc"|"desc">("desc"),[loading,setLoading]=useState(true),[saving,setSaving]=useState(false),[posting,setPosting]=useState(""),[closing,setClosing]=useState("");
 const [error,setError]=useState(""),[notice,setNotice]=useState("");
 const [accountModal,setAccountModal]=useState(false),[editingAccountId,setEditingAccountId]=useState<string|null>(null),[journalModal,setJournalModal]=useState(false),[journalEditId,setJournalEditId]=useState<string|null>(null),[expandedJournalId,setExpandedJournalId]=useState<string|null>(null),[journalSources,setJournalSources]=useState<Map<string,JournalSourceDetail>>(new Map()),[periodModal,setPeriodModal]=useState(false),[reverseModal,setReverseModal]=useState(false),[costCenterModal,setCostCenterModal]=useState(false),[reopenModal,setReopenModal]=useState(false);
 const [reopenDraft,setReopenDraft]=useState({id:"",reason:""});
 const [confirmCancelJournal,setConfirmCancelJournal]=useState<string|null>(null),[confirmAccountToggle,setConfirmAccountToggle]=useState<Account|null>(null);
 const [accountDraft,setAccountDraft]=useState({code:"",nameAr:"",nameEn:"",type:"asset" as AccountType,normal:"debit" as "debit"|"credit",posting:true});
 const [journalDraft,setJournalDraft]=useState({date:localDateString(),description:""});
 const [journalLines,setJournalLines]=useState<JournalDraftLine[]>([{accountId:"",costCenterId:"",debit:"0",credit:"0",description:""},{accountId:"",costCenterId:"",debit:"0",credit:"0",description:""}]);
 const [periodDraft,setPeriodDraft]=useState({code:String(new Date().getFullYear()),from:localDateString(new Date(new Date().getFullYear(),0,1)),to:localDateString(new Date(new Date().getFullYear(),11,31))});
 const [reverseDraft,setReverseDraft]=useState({id:"",date:localDateString(),reason:""});
 const [costCenterDraft,setCostCenterDraft]=useState({code:"",nameAr:"",nameEn:"",parentId:""});

 async function fetchJournalPage(offset:number){
   if(!supabase)return{rows:[] as Journal[],error:null as unknown};
   const scope=await getErpScope();
   let q:any=supabase.from("journals").select("id,journal_number,journal_date,description,status,reversal_of,is_manual_entry,is_closing_entry").eq("branch_id",scope.branchId);
   if(dateRange.from)q=q.gte("journal_date",dateRange.from);
   if(dateRange.to)q=q.lte("journal_date",dateRange.to);
   const {data,error}=await q.order("journal_date",{ascending:false}).order("id",{ascending:false}).range(offset,offset+JOURNAL_PAGE_SIZE-1);
   return{rows:(data||[]) as Journal[],error};
  }
  async function fetchJournalTotals(scopeBranchId?:string){
   if(!supabase)return;
   const branchId=scopeBranchId||(await getErpScope()).branchId;
   const {data,error}=await financialReports.journalTotals({p_branch_id:branchId,p_from_date:dateRange.from||null,p_to_date:dateRange.to||null});
   if(error)throw error;
   const r=(data||[])[0];if(r)setJournalTotals({totalCount:Number(r.total_count||0),postedCount:Number(r.posted_count||0),debit:Number(r.total_debit||0),credit:Number(r.total_credit||0)});
  }
  async function reloadJournals(){
   const totals=fetchJournalTotals();totals.catch(()=>{});
   const page=await fetchJournalPage(0);if(page.error)throw page.error;
   setJournals(page.rows);setJournalsHasMore(page.rows.length===JOURNAL_PAGE_SIZE);setLines([]);setExpandedJournalId(null);
   await totals;
  }
  async function loadMoreJournals(){
   setJournalsLoadingMore(true);setError("");
   try{const page=await fetchJournalPage(journals.length);if(page.error)throw page.error;setJournals(prev=>[...prev,...page.rows.filter(r=>!prev.some(p=>p.id===r.id))]);setJournalsHasMore(page.rows.length===JOURNAL_PAGE_SIZE);}
   catch(e){setError(getDatabaseError(e,language));}finally{setJournalsLoadingMore(false);}
  }
  async function ensureJournalLines(journalId:string):Promise<JournalLine[]>{
   const cached=lines.filter(l=>l.journal_id===journalId);
   if(cached.length||!supabase)return cached;
   const {data,error}=await fetchAllRows(supabase.from("journal_lines").select("journal_id,account_id,account_code,cost_center_id,debit,credit,description").eq("journal_id",journalId));
   if(error)throw error;
   const rows=(data||[]) as JournalLine[];
   setLines(prev=>[...prev.filter(l=>l.journal_id!==journalId),...rows]);
   return rows;
  }
  async function load(){
  if(!supabase){setError(ar?"اتصال قاعدة البيانات غير مهيأ. تحقق من إعدادات الاتصال ثم حاول مرة أخرى.":"Database connection is not configured. Check the connection settings and try again.");setLoading(false);return;}
  setLoading(true);setError("");
  try{
   const scope=await getErpScope();
   let journalsQuery:any=supabase.from("journals").select("id,journal_number,journal_date,description,status,reversal_of,is_manual_entry,is_closing_entry").eq("branch_id",scope.branchId);
   if(dateRange.from)journalsQuery=journalsQuery.gte("journal_date",dateRange.from);
   if(dateRange.to)journalsQuery=journalsQuery.lte("journal_date",dateRange.to);
   const journalsPagePromise=journalsQuery.order("journal_date",{ascending:false}).order("id",{ascending:false}).range(0,JOURNAL_PAGE_SIZE-1);
   const [a,p,j,org,cc,cb,wa,ba,ob,jt]=await Promise.all([
    fetchAllRows(supabase.from("chart_of_accounts").select("id,account_code,name_ar,name_en,account_type,normal_balance,allow_posting,is_active,parent_account_id,cash_flow_category").eq("organization_id",scope.organizationId).order("account_code")),
    fetchAllRows(supabase.from("financial_periods").select("id,period_code,start_date,end_date,status").eq("organization_id",scope.organizationId).order("start_date",{ascending:false})),
    journalsPagePromise,
    supabase.from("organizations").select("base_currency").eq("id",scope.organizationId).single(),
    fetchAllRows(supabase.from("cost_centers").select("id,code,name_ar,name_en,parent_id,is_active").eq("branch_id",scope.branchId).order("code")),
     fetchAllRows(supabase.from("cash_boxes").select("id,account_code,name_ar,name_en,currency_code,gl_account_id,is_active").eq("branch_id",scope.branchId).order("account_code")),
     fetchAllRows((supabase as any).from("wallet_accounts").select("id,wallet_code,name_ar,name_en,currency_code,gl_account_id,legacy_bank_account_id,is_active").eq("branch_id",scope.branchId).order("wallet_code")),
     fetchAllRows(supabase.from("bank_accounts").select("id,bank_code,bank_name_ar,bank_name_en,account_name,currency_code,gl_account_id,is_active").eq("branch_id",scope.branchId).is("wallet_account_id",null).order("bank_code")),
     fetchAllRows((supabase as any).from("treasury_opening_balances").select("cash_box_id,bank_account_id").eq("branch_id",scope.branchId)),
     financialReports.journalTotals({p_branch_id:scope.branchId,p_from_date:dateRange.from||null,p_to_date:dateRange.to||null})
   ]);
   if(a.error)throw a.error;if(p.error)throw p.error;if(j.error)throw j.error;if(org.error)throw org.error;if(cc.error)throw cc.error;if(cb.error)throw cb.error;if(wa.error)throw wa.error;if(ba.error)throw ba.error;if(ob.error)throw ob.error;if(jt.error)throw jt.error;
   setBaseCurrency(org.data.base_currency||"EGP");
   const jtRow=(jt.data||[])[0];if(jtRow)setJournalTotals({totalCount:Number(jtRow.total_count||0),postedCount:Number(jtRow.posted_count||0),debit:Number(jtRow.total_debit||0),credit:Number(jtRow.total_credit||0)});
   setAccounts((a.data||[]) as Account[]);setPeriods((p.data||[]) as Period[]);setJournals((j.data||[]) as Journal[]);setJournalsHasMore((j.data||[]).length===JOURNAL_PAGE_SIZE);setLines([]);setCostCenters((cc.data||[]) as CostCenter[]);
    setTreasuryLinks([...((cb.data||[]) as any[]).filter(x=>x.gl_account_id).map(x=>({kind:"cash" as const,id:x.id,gl_account_id:x.gl_account_id,name_ar:x.name_ar||"",name_en:x.name_en||"",code:x.account_code||"",currency_code:x.currency_code||org.data.base_currency||"EGP"})),...((ba.data||[]) as any[]).filter(x=>x.gl_account_id).map(x=>({kind:"bank" as const,id:x.id,gl_account_id:x.gl_account_id,name_ar:x.bank_name_ar||x.account_name||"",name_en:x.bank_name_en||x.account_name||"",code:x.bank_code||"",currency_code:x.currency_code||org.data.base_currency||"EGP"})),...((wa.data||[]) as any[]).filter(x=>x.gl_account_id).map(x=>({kind:"wallet" as const,id:x.id,gl_account_id:x.gl_account_id,name_ar:x.name_ar||"",name_en:x.name_en||"",code:x.wallet_code||"",currency_code:x.currency_code||org.data.base_currency||"EGP",legacy_bank_account_id:x.legacy_bank_account_id||null}))]);
    setOpeningLinks((ob.data||[]) as {cash_box_id:string|null;bank_account_id:string|null}[]);
   const postingAccounts=(a.data||[]).filter(x=>x.is_active&&x.allow_posting);
   setJournalLines(current=>current.map((line,index)=>({...line,accountId:line.accountId||postingAccounts[index]?.id||postingAccounts[0]?.id||""})));
  }catch(e){setError(getDatabaseError(e,language));}finally{setLoading(false);}
 }
 async function updateCashFlowCategory(accountId:string,category:CashFlowCategory){
  if(!supabase)return;
  setSaving(true);setError("");setNotice("");
  try{
   const scope=await getErpScope();
   const {error}=await supabase.rpc("accounting_set_cash_flow_category",{p_branch_id:scope.branchId,p_account_id:accountId,p_category:category});
   if(error)throw error;
   setAccounts(current=>current.map(account=>account.id===accountId?{...account,cash_flow_category:category}:account));
   setNotice(t.categorySaved);
   if(reportType==="cash_flow")await loadReport();
  }catch(e){setError(getDatabaseError(e,language));}finally{setSaving(false);}
 }

 async function saveTreasuryAccountName(e:FormEvent<HTMLFormElement>){
   e.preventDefault();if(!supabase||!treasuryNameModal||!canWrite)return;
   const link=treasuryNameModal,nameAr=treasuryNameDraft.nameAr.trim(),nameEn=treasuryNameDraft.nameEn.trim();
   if(!nameAr){setError(t.required);return;}
   setSaving(true);setError("");setNotice("");
   try{
    const {error:treasuryError}=await (supabase as any).from(link.kind==="cash"?"cash_boxes":"wallet_accounts").update({name_ar:nameAr,name_en:nameEn}).eq("id",link.id);
    if(treasuryError)throw treasuryError;
    const {error:accountError}=await supabase.from("chart_of_accounts").update({name_ar:nameAr,name_en:nameEn}).eq("id",link.gl_account_id);
    if(accountError)throw accountError;
    setTreasuryLinks(rows=>rows.map(r=>r.id===link.id?{...r,name_ar:nameAr,name_en:nameEn}:r));
    setAccounts(rows=>rows.map(a=>a.id===link.gl_account_id?{...a,name_ar:nameAr,name_en:nameEn}:a));
    invalidateQueryCache("treasury-reference:");
    setTreasuryNameModal(null);
    setNotice(ar?"تم حفظ اسم حساب الخزنة بنجاح.":"Treasury account name saved successfully.");
   }catch(err){setError(getDatabaseError(err,language));}finally{setSaving(false);}
  }
 const equityAccounts=accounts.filter(a=>a.account_type==="equity"&&a.is_active&&a.allow_posting);
 function hasOpening(link:TreasuryLink){return link.kind==="cash"?openingLinks.some(o=>o.cash_box_id===link.id):openingLinks.some(o=>o.bank_account_id===(link.kind==="wallet"?link.legacy_bank_account_id:link.id));}
 function openOpening(link:TreasuryLink){setError("");setOpeningDraft({opening_date:localDateString(),amount:"",exchange_rate:link.currency_code===baseCurrency?"1":"",equity_account_id:""});setOpeningModal(link);}
 const openingPeriodCovered=!!openingDraft.opening_date&&periods.filter(p=>p.status==="open"&&openingDraft.opening_date>=p.start_date&&openingDraft.opening_date<=p.end_date).length===1;
 async function saveOpening(e:FormEvent<HTMLFormElement>){
  e.preventDefault();if(!supabase||!openingModal)return;
  const link=openingModal,amount=Number(openingDraft.amount),rate=link.currency_code===baseCurrency?1:Number(openingDraft.exchange_rate);
  if(!openingDraft.opening_date||!Number.isFinite(amount)||amount===0||!Number.isFinite(rate)||rate<=0||!openingDraft.equity_account_id){setError(t.required);return;}
  if(!openingPeriodCovered){setError(ar?"لا توجد فترة مالية مفتوحة واحدة تغطي تاريخ الرصيد الافتتاحي.":"Exactly one open financial period must cover the opening-balance date.");return;}
  const accountId=link.kind==="cash"?link.id:link.kind==="wallet"?link.legacy_bank_account_id:link.id;
  if(!accountId){setError(ar?"هذا الحساب غير مرتبط بحساب خزينة/بنك صالح لتسجيل رصيد افتتاحي.":"This account is not linked to a treasury/bank account eligible for an opening balance.");return;}
  setSaving(true);setError("");setNotice("");
  try{
   const scope=await getErpScope();
   const {error}=await (supabase as any).rpc("post_treasury_opening_balance",{p_branch_id:scope.branchId,p_account_type:link.kind==="cash"?"cash":"bank",p_account_id:accountId,p_opening_date:openingDraft.opening_date,p_currency_code:link.currency_code,p_exchange_rate:rate,p_amount:amount,p_equity_account_id:openingDraft.equity_account_id});
   if(error)throw error;
   invalidateQueryCache("treasury-reference:");
   setOpeningModal(null);setNotice(ar?"تم تسجيل الرصيد الافتتاحي وترحيل قيده.":"Opening balance recorded and its journal posted.");await load();
  }catch(err){setError(getDatabaseError(err,language));}finally{setSaving(false);}
 }
  async function loadReport(){
  if(!supabase)return;
  if(reportStart&&reportEnd&&reportEnd<reportStart){setError(t.required);return;}
  const effectiveReportStart=reportStart||"1900-01-01",effectiveReportEnd=reportEnd||localDateString();
  setReportLoading(true);setError("");
  try{
   const scope=await getErpScope();
   if(reportType==="cash_flow"){
    const {data,error}=await financialReports.accountingCashDisplay({p_branch_id:scope.branchId,p_start_date:effectiveReportStart,p_end_date:effectiveReportEnd});
    if(error)throw error;const display:any=data?.[0]||{};setCashFlowRows((display.rows||[]) as CashFlowRow[]);setCashMetrics(display.metrics||{inflow:0,outflow:0,net:0});setStatementRows([]);setCostCenterReportRows([]);setPrevRows(null);
   }else if(reportType==="cost_center"){
    const {data,error}=await financialReports.costCenterDisplay({p_branch_id:scope.branchId,p_start_date:effectiveReportStart,p_end_date:effectiveReportEnd});
    if(error)throw error;const display:any=data?.[0]||{};setCostCenterReportRows((display.rows||[]) as CostCenterReportRow[]);setCenterMetrics(display.metrics||{revenue:0,costs:0,net:0,debit:0,credit:0});setStatementRows([]);setCashFlowRows([]);setPrevRows(null);
   }else{
    const {data,error}=await financialReports.workspaceDisplay({p_branch_id:scope.branchId,p_start_date:effectiveReportStart,p_end_date:effectiveReportEnd,p_statement_type:reportType});
    if(error)throw error;const display:any=data?.[0]||{};setStatementRows((display.rows||[]) as StatementRow[]);setWorkspaceMetrics(display.metrics||emptyWorkspaceMetrics);setCostCenterReportRows([]);setCashFlowRows([]);
     if(comparePrev&&(reportType==="income_statement"||reportType==="balance_sheet")){
      const startMs=Date.parse(effectiveReportStart+"T00:00:00"),span=Date.parse(effectiveReportEnd+"T00:00:00")-startMs;
      const prevEnd=localDateString(new Date(startMs-86400000)),prevStart=localDateString(new Date(startMs-86400000-span));
      const prev=await financialReports.workspaceDisplay({p_branch_id:scope.branchId,p_start_date:prevStart,p_end_date:prevEnd,p_statement_type:reportType});
      const display:any=prev.data?.[0]||{};setPrevRows(prev.error?[]:(display.rows||[]) as StatementRow[]);setPreviousMetrics(display.metrics||emptyWorkspaceMetrics);
     }else setPrevRows(null);
   }
  }
  catch(e){setError(getDatabaseError(e,language));}finally{setReportLoading(false);}
 }
 useEffect(()=>{
  if(!isActive||tab!=="reports")return;
  const timer=window.setTimeout(()=>{void loadReport();},250);
  return ()=>window.clearTimeout(timer);
 },[isActive,tab,reportType,reportStart,reportEnd,hideZero,comparePrev]);
 useErpRealtimeRefresh(() => { void load(); }, ["journals","documents","cash_documents","sales_returns","purchase_returns","stock_movements"], isActive);
 useEffect(()=>{ if(isActive) void load(); },[language,isActive]);
  const firstJournalRangeRef=useRef(true);
  useEffect(()=>{
   if(firstJournalRangeRef.current){firstJournalRangeRef.current=false;return;}
   const timer=window.setTimeout(()=>{void reloadJournals().catch(e=>setError(getDatabaseError(e,language)));},250);
   return ()=>window.clearTimeout(timer);
  },[dateRange]);
 
  function toggleAccountSort(key:typeof accountSortKey){if(accountSortKey!==key){setAccountSortKey(key);setAccountSortDirection("desc");}else setAccountSortDirection(v=>v==="asc"?"desc":"asc");}
  function accountSortHeader(label:string,key:typeof accountSortKey){return <th><button type="button" className={`table-sort-trigger${accountSortKey===key?" active":""}`} onClick={()=>toggleAccountSort(key)} aria-label={`${label}: ${accountSortKey===key?(accountSortDirection==="asc"?"ascending":"descending"):"sort"}`}>{label}</button></th>;}
  function toggleJournalSort(key:typeof journalSortKey){if(journalSortKey!==key){setJournalSortKey(key);setJournalSortDirection("desc");}else setJournalSortDirection(v=>v==="asc"?"desc":"asc");}
  function journalSortHeader(label:string,key:typeof journalSortKey){return <th><button type="button" className={`table-sort-trigger${journalSortKey===key?" active":""}`} onClick={()=>toggleJournalSort(key)} aria-label={`${label}: ${journalSortKey===key?(journalSortDirection==="asc"?"ascending":"descending"):"sort"}`}>{label}</button></th>;}
  function toggleCostCenterSort(key:typeof costCenterSortKey){if(costCenterSortKey!==key){setCostCenterSortKey(key);setCostCenterSortDirection("desc");}else setCostCenterSortDirection(v=>v==="asc"?"desc":"asc");}
  function costCenterSortHeader(label:string,key:typeof costCenterSortKey){return <th><button type="button" className={`table-sort-trigger${costCenterSortKey===key?" active":""}`} onClick={()=>toggleCostCenterSort(key)} aria-label={`${label}: ${costCenterSortKey===key?(costCenterSortDirection==="asc"?"ascending":"descending"):"sort"}`}>{label}</button></th>;}
  function togglePeriodSort(key:typeof periodSortKey){if(periodSortKey!==key){setPeriodSortKey(key);setPeriodSortDirection("desc");}else setPeriodSortDirection(v=>v==="asc"?"desc":"asc");}
  function periodSortHeader(label:string,key:typeof periodSortKey){return <th><button type="button" className={`table-sort-trigger${periodSortKey===key?" active":""}`} onClick={()=>togglePeriodSort(key)} aria-label={`${label}: ${periodSortKey===key?(periodSortDirection==="asc"?"ascending":"descending"):"sort"}`}>{label}</button></th>;}
 const filtered=useMemo(()=>{const needle=foldSearchText(query);return accounts.filter(a=>[a.account_code,a.name_ar,a.name_en].some(x=>foldSearchText(x).includes(needle)));},[accounts,query]);
 const sortedAccounts=useMemo(()=>[...filtered].sort((x,y)=>{const value=(row:Account):string=>accountSortKey==="name"?(ar?row.name_ar:(row.name_en||row.name_ar)):accountSortKey==="type"?row.account_type:accountSortKey==="posting"?(row.allow_posting?"1":"0"):row.account_code;const result=value(x).localeCompare(value(y),ar?"ar":"en",{numeric:true,sensitivity:"base"});return result*(accountSortDirection==="asc"?1:-1)||x.id.localeCompare(y.id);}),[filtered,accountSortKey,accountSortDirection,language]);
 const treasuryByAccount=new Map(treasuryLinks.map(l=>[l.gl_account_id,l]));
 const sortedCostCenters=useMemo(()=>[...costCenters.filter(c=>{const needle=foldSearchText(query);return [c.code,c.name_ar,c.name_en||""].some(v=>foldSearchText(v).includes(needle));})].sort((x,y)=>{const value=(row:CostCenter):string=>costCenterSortKey==="name"?(ar?row.name_ar:(row.name_en||row.name_ar)):costCenterSortKey==="parent"?(costCenters.find(p=>p.id===row.parent_id)?.code||""):costCenterSortKey==="status"?(row.is_active?"1":"0"):row.code;const result=value(x).localeCompare(value(y),ar?"ar":"en",{numeric:true,sensitivity:"base"});return result*(costCenterSortDirection==="asc"?1:-1)||x.id.localeCompare(y.id);}),[costCenters,query,costCenterSortKey,costCenterSortDirection,language]);
 const sortedPeriods=useMemo(()=>[...periods].sort((x,y)=>{const value=(row:Period):string=>periodSortKey==="code"?row.period_code:periodSortKey==="to"?row.end_date:periodSortKey==="status"?row.status:row.start_date;const result=value(x).localeCompare(value(y),ar?"ar":"en",{numeric:true,sensitivity:"base"});return result*(periodSortDirection==="asc"?1:-1)||x.id.localeCompare(y.id);}),[periods,periodSortKey,periodSortDirection,language]);
 const reversedJournalIds=new Set(journals.map(j=>j.reversal_of).filter((id):id is string=>!!id));
 const filteredJournals=useMemo(()=>{const term=journalSearch.trim().toLowerCase();return journals.filter(j=>(!dateRange.from||j.journal_date>=dateRange.from)&&(!dateRange.to||j.journal_date<=dateRange.to)&&(!term||[j.journal_number,shortDocumentNumber(j.journal_number),j.description||"",j.status].some(v=>String(v).toLowerCase().includes(term))));},[journals,dateRange,journalSearch]);
 const sortedJournals=useMemo(()=>[...filteredJournals].sort((x,y)=>{const value=(row:Journal):string=>journalSortKey==="number"?row.journal_number:journalSortKey==="description"?(row.description||""):journalSortKey==="status"?row.status:row.journal_date;const result=value(x).localeCompare(value(y),ar?"ar":"en",{numeric:true,sensitivity:"base"});return result*(journalSortDirection==="asc"?1:-1)||x.id.localeCompare(y.id);}),[filteredJournals,journalSortKey,journalSortDirection,language]);
 const [shownRows,setShownRows]=useState(100);
 useEffect(()=>{setShownRows(100);},[query,accountSortKey,accountSortDirection]);
 useEffect(()=>{setShownRows(100);},[dateRange,journalSortKey,journalSortDirection,journalSearch]);
 const visibleAccounts=useMemo(()=>sortedAccounts.slice(0,shownRows),[sortedAccounts,shownRows]);
 const visibleJournals=useMemo(()=>sortedJournals.slice(0,shownRows),[sortedJournals,shownRows]);
 const canReverseToday=periods.some(p=>p.status==="open"&&localDateString()>=p.start_date&&localDateString()<=p.end_date);
 const totalDebit=journalTotals.debit;
 const totalCredit=journalTotals.credit;
 async function exportJournals(){
   try{
    const scope=await getErpScope();
    const totalsByJournal=new Map<string,{debit:number;credit:number}>();
    const ids=sortedJournals.map(j=>j.id);
    for(let i=0;i<ids.length;i+=200){
      const result=await financialReports.journalDisplay(scope.branchId,ids.slice(i,i+200));
      if(result.error)throw result.error;
      for(const row of (result.data||[]) as any[])totalsByJournal.set(row.journal_id,{debit:Number(row.debit||0),credit:Number(row.credit||0)});
    }
    downloadExcelFile("General-Ledger-Journals",[t.number,t.date,t.description,t.status,t.debit,t.credit,ar?"رقم القيد العكسي":"Reversal of"],sortedJournals.map(j=>{const total=totalsByJournal.get(j.id);return [shortDocumentNumber(j.journal_number),formatDate(j.journal_date),originalNote(j.description),j.status,total?.debit||0,total?.credit||0,j.reversal_of||""]; }));
   }catch(e){setError(getDatabaseError(e,language));}
  }

 const reportTotals=workspaceMetrics;
 const costCenterTotals=centerMetrics;
 const journalDebitTotal=journalLines.reduce((sum,line)=>sum+(Number(line.debit)||0),0);
 const journalCreditTotal=journalLines.reduce((sum,line)=>sum+(Number(line.credit)||0),0);
 const journalBalanced=journalLines.length>=2&&journalDebitTotal>0&&Math.abs(journalDebitTotal-journalCreditTotal)<=0.000001;
 function updateJournalLine(index:number,patch:Partial<JournalDraftLine>){setJournalLines(lines=>lines.map((line,i)=>i===index?{...line,...patch}:line));}
 function addJournalLine(){setJournalLines(lines=>[...lines,{accountId:accounts.find(a=>a.is_active&&a.allow_posting)?.id||"",costCenterId:"",debit:"0",credit:"0",description:""}]);}
 function removeJournalLine(index:number){setJournalLines(lines=>lines.length>2?lines.filter((_,i)=>i!==index):lines);}
 const typeLabel=(type:string)=>t[type as keyof typeof t]||type;
 const effReportStart=reportStart||"1900-01-01",effReportEnd=reportEnd||localDateString();
 const amountOf=(r:StatementRow)=>Number(r.display_amount||0);
 const prevByKey=new Map((prevRows||[]).map(r=>[r.account_id||r.account_code,r] as const));
 const prevAmountOf=(r:StatementRow)=>{const p=prevByKey.get(r.account_id||r.account_code);return p?amountOf(p):null;};
 const visibleStatementRows=statementRows.filter(r=>!hideZero||r.has_display_balance);
 const groupedSections:{key:string;label:string;types:string[]}[]=reportType==="income_statement"?[{key:"revenue",label:typeLabel("revenue"),types:["revenue"]},{key:"cost_of_sales",label:typeLabel("cost_of_sales"),types:["cost_of_sales"]},{key:"expense",label:typeLabel("expense"),types:["expense"]}]:reportType==="balance_sheet"?[{key:"asset",label:typeLabel("asset"),types:["asset"]},{key:"liability",label:typeLabel("liability"),types:["liability"]},{key:"equity",label:typeLabel("equity"),types:["equity"]}]:[];
 const sectionNet=reportType==="income_statement"?(hideZero?workspaceMetrics.visible_net:workspaceMetrics.net):0;
 async function ensureJournalSource(journalId:string){
   if(journalSources.has(journalId)||!supabase)return;
   try{const det=await fetchJournalSourceDetails(supabase,[journalId]);setJournalSources(prev=>{const next=new Map(prev);for(const [k,v] of det)next.set(k,v);return next;});}catch{/* enrichment is optional */}
  }
  function journalSourceMeta(journalId:string,fallbackKind?:ReturnType<typeof journalKindFromRow>){
   const src=journalSources.get(journalId);
   const kindLabel=journalSourceLabel(src?.kind||fallbackKind||journalKindFromRow(journals.find(j=>j.id===journalId)||{}),ar);
   const partyName=src?((ar?src.partyNameAr:src.partyNameEn)||src.partyNameAr||src.counterparty):"";
   return <div className="document-detail-meta"><div><small>{ar?"نوع الحركة":"Movement type"}</small><strong>{kindLabel}</strong></div>{src?.documentNumber&&<div><small>{ar?"المستند المصدر":"Source document"}</small><strong>{shortDocumentNumber(src.documentNumber)}</strong></div>}{partyName&&<div><small>{ar?"الطرف":"Party"}</small><strong>{partyName}</strong></div>}{src&&src.amount!==null&&<div><small>{ar?"المبلغ":"Amount"}</small><strong>{src.amount.toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})}{"\u00A0"}{currencyLabel(src.currency||baseCurrency,ar)}</strong></div>}{src?.reference&&<div><small>{ar?"المرجع":"Reference"}</small><strong>{src.reference}</strong></div>}{src?.notes&&<div><small>{ar?"البيان / الملاحظات":"Description / notes"}</small><strong>{originalNote(src.notes)}</strong></div>}</div>;
  }
  async function toggleJournalDetails(journal:Journal){
   if(expandedJournalId===journal.id){setExpandedJournalId(null);return;}
   try{await ensureJournalLines(journal.id);}catch(e){setError(getDatabaseError(e,language));return;}
   void ensureJournalSource(journal.id);
   setExpandedJournalId(journal.id);
  }
  async function toggleLedgerJournal(journalId:string){
   if(expandedLedgerJournal===journalId){setExpandedLedgerJournal(null);return;}
   try{await ensureJournalLines(journalId);}catch(e){setError(getDatabaseError(e,language));return;}
   void ensureJournalSource(journalId);
   setExpandedLedgerJournal(journalId);
  }
  async function openLedgerRow(row:StatementRow){
   setLedgerRow(row);setExpandedLedgerJournal(null);setLedgerRowsData([]);
   if(!supabase||!row.account_id)return;
   setLedgerLoading(true);setError("");
   try{
    const scope=await getErpScope();
    const start=reportType==="income_statement"?effReportStart:"1900-01-01";
    const {data,error}=await financialReports.accountLedger<AccountLedgerRow[]>({p_branch_id:scope.branchId,p_account_id:row.account_id,p_start_date:start,p_end_date:effReportEnd});
    if(error)throw error;setLedgerRowsData((data||[]) as AccountLedgerRow[]);
   }catch(e){setError(getDatabaseError(e,language));}finally{setLedgerLoading(false);}
  }
  const ledgerOpening=reportType==="income_statement"?0:Number(ledgerRowsData[0]?.opening_balance||0);
 const ledgerMovements=ledgerRowsData.map(x=>({line:{journal_id:x.journal_id,account_id:ledgerRow?.account_id||"",account_code:x.account_code,cost_center_id:x.cost_center_id,debit:Number(x.debit||0),credit:Number(x.credit||0),description:x.line_description||""},journal:{id:x.journal_id,journal_number:x.journal_number,journal_date:String(x.journal_date),description:x.journal_description||"",status:"posted",reversal_of:null as string|null}}));
 let ledgerChange=0;
 const ledgerEntries=ledgerMovements.map(x=>{ledgerChange=ledgerChange+Number(x.line.debit)-Number(x.line.credit);return {...x,running:ledgerOpening+ledgerChange};});

 async function seedChart(){
  if(!supabase)return;setSaving(true);setError("");setNotice("");
  try{
   const scope=await getErpScope();
   const headers=defaultHeaders.map(a=>({organization_id:scope.organizationId,account_code:a.code,name_ar:a.ar,name_en:a.en,account_type:a.type,normal_balance:a.normal,allow_posting:a.posting,is_active:true}));
   const {error:he}=await supabase.from("chart_of_accounts").upsert(headers,{onConflict:"organization_id,account_code",ignoreDuplicates:true});if(he)throw he;
   const normalizedHeaders=await Promise.all(defaultHeaders.map(a=>supabase!.from("chart_of_accounts").update({name_ar:a.ar,name_en:a.en,account_type:a.type,normal_balance:a.normal,allow_posting:a.posting,is_active:true,parent_account_id:null}).eq("organization_id",scope.organizationId).eq("account_code",a.code)));
   const headerFailure=normalizedHeaders.find(result=>result.error);if(headerFailure?.error)throw headerFailure.error;
   const {data:headerRows,error:hr}=await supabase.from("chart_of_accounts").select("id,account_code").eq("organization_id",scope.organizationId).in("account_code",defaultHeaders.map(x=>x.code));if(hr)throw hr;
   const parent=new Map((headerRows||[]).map(x=>[x.account_code,x.id]));
   const leaves=defaultLeaves.map(([code,nameAr,nameEn,account_type,normal_balance,parentCode])=>({organization_id:scope.organizationId,account_code:code,name_ar:nameAr,name_en:nameEn,account_type,normal_balance,allow_posting:true,is_active:true,parent_account_id:parent.get(parentCode)||null}));
   const {error:le}=await supabase.from("chart_of_accounts").upsert(leaves,{onConflict:"organization_id,account_code",ignoreDuplicates:true});if(le)throw le;
   const normalized=await Promise.all(defaultLeaves.map(([code,name_ar,name_en,account_type,normal_balance,parentCode])=>supabase!.from("chart_of_accounts").update({name_ar,name_en,account_type,normal_balance,allow_posting:true,is_active:true,parent_account_id:parent.get(parentCode)||null}).eq("organization_id",scope.organizationId).eq("account_code",code)));
   const failed=normalized.find(result=>result.error);if(failed?.error)throw failed.error;
   setNotice(t.seeded);await load();
  }catch(e){setError(getDatabaseError(e,language));}finally{setSaving(false);}
 }
 function openAccountEditor(a:Account){
   setError("");setEditingAccountId(a.id);
   setAccountDraft({code:a.account_code,nameAr:a.name_ar,nameEn:a.name_en||"",type:a.account_type as AccountType,normal:a.normal_balance as "debit"|"credit",posting:a.allow_posting});
   setAccountModal(true);
  }
  async function applyAccountActive(a:Account){
   if(!supabase||!canWrite)return;setSaving(true);setError("");setNotice("");
   try{const {error}=await supabase.from("chart_of_accounts").update({is_active:!a.is_active}).eq("id",a.id);if(error)throw error;setNotice(a.is_active?(ar?"تم إيقاف الحساب.":"Account deactivated."):(ar?"تم تفعيل الحساب.":"Account activated."));await load();}
   catch(e){setError(getDatabaseError(e,language));}finally{setSaving(false);}
  }
  function toggleAccountActive(a:Account){
   if(!supabase||!canWrite)return;
   if(a.is_active){setConfirmAccountToggle(a);return;}
   void applyAccountActive(a);
  }
  async function saveAccount(e:FormEvent<HTMLFormElement>){
  e.preventDefault();if(!supabase)return;
  if(!accountDraft.code.trim()||!accountDraft.nameAr.trim()||!accountDraft.nameEn.trim()){setError(t.required);return;}
  setSaving(true);setError("");setNotice("");
  try{
   const scope=await getErpScope();
   const {error}=editingAccountId?await supabase.from("chart_of_accounts").update({account_code:accountDraft.code.trim(),name_ar:accountDraft.nameAr.trim(),name_en:accountDraft.nameEn.trim(),account_type:accountDraft.type,normal_balance:accountDraft.normal,allow_posting:accountDraft.posting}).eq("id",editingAccountId):await supabase.from("chart_of_accounts").insert({organization_id:scope.organizationId,account_code:accountDraft.code.trim(),name_ar:accountDraft.nameAr.trim(),name_en:accountDraft.nameEn.trim(),account_type:accountDraft.type,normal_balance:accountDraft.normal,allow_posting:accountDraft.posting,is_active:true});
   if(error)throw error;setAccountModal(false);setEditingAccountId(null);setAccountDraft({code:"",nameAr:"",nameEn:"",type:"asset",normal:"debit",posting:true});setNotice(t.saved);await load();
  }catch(e){setError(getDatabaseError(e,language));}finally{setSaving(false);}
 }
 async function savePeriod(e:FormEvent<HTMLFormElement>){
  e.preventDefault();if(!supabase)return;
  if(!periodDraft.code.trim()||!periodDraft.from||!periodDraft.to||periodDraft.from>periodDraft.to){setError(t.required);return;}
  setSaving(true);setError("");setNotice("");
  try{
   const scope=await getErpScope();
   const {error}=await supabase.rpc("create_financial_period",{p_organization_id:scope.organizationId,p_period_code:periodDraft.code.trim(),p_start_date:periodDraft.from,p_end_date:periodDraft.to});
   if(error)throw error;setPeriodModal(false);setNotice(t.saved);await load();
  }catch(e){setError(getDatabaseError(e,language));}finally{setSaving(false);}
 }
 async function saveCostCenter(e:FormEvent<HTMLFormElement>){
  e.preventDefault();if(!supabase)return;
  if(!costCenterDraft.code.trim()||!costCenterDraft.nameAr.trim()){setError(t.required);return;}
  setSaving(true);setError("");setNotice("");
  try{
   const scope=await getErpScope();
   const {error}=await supabase.from("cost_centers").insert({
    organization_id:scope.organizationId,branch_id:scope.branchId,
    code:costCenterDraft.code.trim().toUpperCase(),name_ar:costCenterDraft.nameAr.trim(),
    name_en:costCenterDraft.nameEn.trim()||null,parent_id:costCenterDraft.parentId||null
   });
   if(error)throw error;
   setCostCenterModal(false);setCostCenterDraft({code:"",nameAr:"",nameEn:"",parentId:""});
   setNotice(t.costCenterSaved);await load();
  }catch(e){setError(getDatabaseError(e,language));}finally{setSaving(false);}
 }
 async function openJournalEditor(journal:Journal){
  let currentLines=lines.filter(line=>line.journal_id===journal.id);
   if(!currentLines.length){try{currentLines=await ensureJournalLines(journal.id);}catch(e){setError(getDatabaseError(e,language));return;}}
  if(journal.status!=="draft"||!currentLines.length)return;
  setError("");setJournalEditId(journal.id);
  setJournalDraft({date:journal.journal_date,description:journal.description||""});
  setJournalLines(currentLines.map(line=>({accountId:line.account_id||"",costCenterId:line.cost_center_id||"",debit:String(line.debit),credit:String(line.credit),description:line.description||""})));
  setJournalModal(true);
 }
 async function saveJournal(e:FormEvent<HTMLFormElement>){
  e.preventDefault();if(!supabase)return;
  const normalizedLines=journalLines.map(line=>({account_id:line.accountId,cost_center_id:line.costCenterId||null,debit:Number(line.debit)||0,credit:Number(line.credit)||0,currency_code:baseCurrency,exchange_rate:1,description:line.description.trim()||journalDraft.description}));
  const debitTotal=normalizedLines.reduce((sum,line)=>sum+line.debit,0),creditTotal=normalizedLines.reduce((sum,line)=>sum+line.credit,0);
  if(!journalDraft.date||normalizedLines.length<2||normalizedLines.some(line=>!line.account_id||line.debit<0||line.credit<0||(line.debit===0&&line.credit===0)||(line.debit>0&&line.credit>0))||debitTotal<=0){setError(t.required);return;}
  if(Math.abs(debitTotal-creditTotal)>0.000001){setError(ar?"القيد غير متوازن؛ يجب أن يتساوى إجمالي المدين والدائن.":"Journal is unbalanced; total debit must equal total credit.");return;}
  setSaving(true);setError("");setNotice("");
  try{
   const scope=await getErpScope();
   let error: any;
   if(journalEditId){
    const result=await supabase.rpc("update_journal_draft",{p_journal_id:journalEditId,p_journal_date:journalDraft.date,p_description:journalDraft.description,p_lines:normalizedLines as Json});
    error=result.error;
   }else{
    const number=await nextDocumentNumber("JV");
    const result=await supabase.rpc("create_journal_draft",{p_organization_id:scope.organizationId,p_branch_id:scope.branchId,p_journal_number:number,p_journal_date:journalDraft.date,p_description:journalDraft.description,p_lines:normalizedLines as Json});
    error=result.error;
   }
   if(error)throw error;setJournalModal(false);setJournalEditId(null);setNotice(t.saved);setTab("journals");setJournalDraft({date:localDateString(),description:""});setJournalLines([{accountId:"",costCenterId:"",debit:"0",credit:"0",description:""},{accountId:"",costCenterId:"",debit:"0",credit:"0",description:""}]);await load();
  }catch(e){setError(getDatabaseError(e,language));}finally{setSaving(false);}
 }
 async function closePeriod(id:string){
  if(!supabase)return;setClosing(id);setError("");setNotice("");
  try{const {error}=await supabase.rpc("close_financial_period",{p_period_id:id});if(error)throw error;setNotice(ar?"تم إغلاق الفترة المالية.":"Financial period closed.");await load();}
  catch(e){setError(getDatabaseError(e,language));}finally{setClosing("");}
 }
 async function reopenPeriod(e:FormEvent<HTMLFormElement>){
  e.preventDefault();if(!supabase||!reopenDraft.id||reopenDraft.reason.trim().length<10){setError(ar?"اكتب سبباً واضحاً لا يقل عن 10 أحرف.":"Enter a clear reason of at least 10 characters.");return;}
  setClosing("reopen:"+reopenDraft.id);setError("");setNotice("");
  try{const {error}=await supabase.rpc("reopen_financial_period",{p_period_id:reopenDraft.id,p_reason:reopenDraft.reason.trim()});if(error)throw error;setReopenModal(false);setReopenDraft({id:"",reason:""});setNotice(ar?"تمت إعادة فتح الفترة وتسجيل السبب في سجل التدقيق.":"Period reopened and reason recorded in the audit log.");await load();}
  catch(e){setError(getDatabaseError(e,language));}finally{setClosing("");}
 }
 async function postJournal(id:string){
  if(!await confirmOnTouch(ar?"تأكيد ترحيل القيد؟ لا يمكن التراجع بعد الترحيل.":"Post this journal? Posting cannot be undone."))return;
  if(!supabase)return;setPosting(id);setError("");setNotice("");
  try{const {error}=await supabase.rpc("post_journal",{p_journal_id:id});if(error)throw error;setNotice(t.postedMsg);await load();}
  catch(e){setError(getDatabaseError(e,language));}finally{setPosting("");}
 }
 async function cancelJournal(id:string){
   if(!supabase)return;
   setPosting("cancel:"+id);setError("");setNotice("");
   try{const {error}=await (supabase as any).rpc("cancel_journal_draft",{p_journal_id:id});if(error)throw error;setNotice(t.cancelDraftDone);await load();}
   catch(e){setError(getDatabaseError(e,language));}finally{setPosting("");}
  }
  function openReverseJournal(id:string){
  setError("");setReverseDraft({id,date:localDateString(),reason:""});setReverseModal(true);
 }
 async function reverseJournal(e:FormEvent<HTMLFormElement>){
  e.preventDefault();if(!supabase||!reverseDraft.id)return;
  if(!reverseDraft.date||!reverseDraft.reason.trim()){setError(t.required);return;}
  setPosting("reverse:"+reverseDraft.id);setError("");setNotice("");
  try{
   const {error}=await supabase.rpc("reverse_journal",{p_journal_id:reverseDraft.id,p_reversal_date:reverseDraft.date,p_reason:reverseDraft.reason.trim()});
   if(error)throw error;
   setReverseModal(false);setNotice(t.reverseDone);await load();
  }catch(e){setError(getDatabaseError(e,language));}finally{setPosting("");}
 }


 return <section>
  <div className="module-toolbar"><div><h2>{t.title}</h2><p>{t.subtitle}</p></div></div>
  <div className="catalog-summary"><article><span>{t.countAccounts}</span><strong>{accounts.length}</strong></article><article><span>{t.countJournals}</span><strong>{journalTotals.totalCount||journals.length}</strong></article><article><span>{t.countPeriods}</span><strong>{periods.length}</strong></article></div>
  {notice&&<div className="auth-message success">{notice}</div>}{error&&<div className="auth-message error" role="alert">{error}</div>}
  {!accountsOnly&&<div className="inventory-tabs">{!accountsOnly&&<button className={tab==="reports"?"selected":""} onClick={()=>setTab("reports")}><BookOpen size={15} style={{verticalAlign:"middle",marginInlineEnd:6}}/>{t.reports}</button>}{!accountsOnly&&<button className={tab==="journals"?"selected":""} onClick={()=>setTab("journals")}><Calculator size={15} style={{verticalAlign:"middle",marginInlineEnd:6}}/>{t.journals}</button>}{!accountsOnly&&<button className={tab==="cost_centers"?"selected":""} onClick={()=>setTab("cost_centers")}><Calculator size={15} style={{verticalAlign:"middle",marginInlineEnd:6}}/>{t.costCenters}</button>}{!accountsOnly&&<button className={tab==="fixed_assets"?"selected":""} onClick={()=>setTab("fixed_assets")}><Calculator size={15} style={{verticalAlign:"middle",marginInlineEnd:6}}/>{ar?"الأصول الثابتة":"Fixed Assets"}</button>}{!accountsOnly&&<button className={tab==="periods"?"selected":""} onClick={()=>setTab("periods")}><CalendarDays size={15} style={{verticalAlign:"middle",marginInlineEnd:6}}/>{t.periods}</button>}{!accountsOnly&&<button className={tab==="budgets"?"selected":""} onClick={()=>setTab("budgets")}><Calculator size={15} style={{verticalAlign:"middle",marginInlineEnd:6}}/>{ar?"الموازنات التقديرية":"Budgets"}</button>}{(!hideAccounts)&&<button className={tab==="accounts"?"selected":""} onClick={()=>setTab("accounts")}><BookOpen size={15} style={{verticalAlign:"middle",marginInlineEnd:6}}/>{t.accounts}</button>}</div>}
  {tab==="fixed_assets"&&<FixedAssetsPage language={language} canWrite={canWrite}/>}
   {tab==="budgets"&&<BudgetsPage language={language} canWrite={canWrite}/>}
  {tab==="cost_centers"&&<><div className="module-toolbar"><div><h2>{t.costCenters}</h2></div><div className="catalog-actions"><input type="search" className="catalog-search" value={query} onChange={e=>setQuery(e.target.value)} placeholder={t.search}/>{<button className="catalog-button primary" disabled={journalCreateLocked} title={journalCreateLocked?journalCreateHint:undefined} onClick={()=>{setError("");setCostCenterModal(true);}}><Plus size={15}/>{t.newCostCenter}</button>}</div></div><div className="panel catalog-table-panel"><div className="table-wrap"><table><thead><tr>{costCenterSortHeader(t.costCenterCode,"code")}{costCenterSortHeader(t.nameAr,"name")}<th>{t.nameEn}</th>{costCenterSortHeader(t.parentCostCenter,"parent")}{costCenterSortHeader(t.status,"status")}</tr></thead><tbody>{sortedCostCenters.map(c=><tr key={c.id}><td className="document-number">{c.code}</td><td>{c.name_ar}</td><td>{c.name_en||"—"}</td><td>{costCenters.find(p=>p.id===c.parent_id)?.code||"—"}</td><td><span className={"status "+(c.is_active?"status-completed":"status-open")}>{c.is_active?t.active:t.closed}</span></td></tr>)}</tbody><tfoot><tr><th>{ar?"الإجمالي":"Total"}: {sortedCostCenters.length}</th><th/><th/><th/><th/></tr></tfoot></table>{!costCenters.length&&<div className="empty-state">{t.empty}</div>}</div></div></>}
  {tab==="reports"&&<><div className="module-toolbar"><div><h2>{t.reports}</h2></div><div className="catalog-actions"><select value={reportType} aria-label={t.reports} onChange={e=>setReportType(e.target.value as ReportType)}><option value="trial_balance">{t.trialBalance}</option><option value="income_statement">{t.incomeStatement}</option><option value="balance_sheet">{t.balanceSheet}</option><option value="cost_center">{t.costCenterAnalysis}</option><option value="cash_flow">{t.cashFlow}</option></select><label>{t.reportFrom}<DateInput type="date" value={reportStart} onChange={e=>setReportStart(e.target.value)}/></label><label>{t.reportTo}<DateInput type="date" value={reportEnd} onChange={e=>setReportEnd(e.target.value)}/></label>{reportLoading&&<span className="caption" role="status">{ar?"جارٍ تحديث القوائم…":"Updating statements…"}</span>}<label className="catalog-button"><input type="checkbox" checked={hideZero} onChange={e=>setHideZero(e.target.checked)}/>{ar?"إخفاء الأصفار":"Hide zero balances"}</label>{(reportType==="income_statement"||reportType==="balance_sheet")&&<label className="catalog-button"><input type="checkbox" checked={comparePrev} onChange={e=>setComparePrev(e.target.checked)}/>{ar?"مقارنة بالفترة السابقة":"Compare previous period"}</label>}<button type="button" className="catalog-button clear-filters-button" onClick={()=>{setReportType("trial_balance");setReportStart("");setReportEnd("");setHideZero(true);setComparePrev(false);}}>{ar?"مسح الفلاتر":"Clear filters"}</button></div></div>{reportType==="cash_flow"?<div className="catalog-summary"><article><span>{t.cashInflow}</span><strong className={((cashMetrics.inflow)<0?"negative-value":"")}>{cashMetrics.inflow.toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})}{"\u00A0"}{currencyLabel(baseCurrency,ar)}</strong></article><article><span>{t.cashOutflow}</span><strong className={((cashMetrics.outflow)<0?"negative-value":"")}>{cashMetrics.outflow.toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})}{"\u00A0"}{currencyLabel(baseCurrency,ar)}</strong></article><article><span>{t.netCashFlow}</span><strong className={((cashMetrics.net)<0?"negative-value":"")}>{cashMetrics.net.toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})}{"\u00A0"}{currencyLabel(baseCurrency,ar)}</strong></article></div>:reportType==="cost_center"?<div className="catalog-summary"><article><span>{t.revenue}</span><strong className={((costCenterTotals.revenue)<0?"negative-value":"")}>{costCenterTotals.revenue.toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})}{"\u00A0"}{currencyLabel(baseCurrency,ar)}</strong></article><article><span>{t.operatingCosts}</span><strong className={((costCenterTotals.costs)<0?"negative-value":"")}>{costCenterTotals.costs.toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})}{"\u00A0"}{currencyLabel(baseCurrency,ar)}</strong></article><article><span>{t.netResult}</span><strong className={((costCenterTotals.net)<0?"negative-value":"")}>{costCenterTotals.net.toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})}{"\u00A0"}{currencyLabel(baseCurrency,ar)}</strong></article></div>:<div className="catalog-summary"><article><span>{t.totalDebit}</span><strong className={((reportTotals.closingDebit)<0?"negative-value":"")}>{reportTotals.closingDebit.toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})}{"\u00A0"}{currencyLabel(baseCurrency,ar)}</strong></article><article><span>{t.totalCredit}</span><strong className={((reportTotals.closingCredit)<0?"negative-value":"")}>{reportTotals.closingCredit.toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})}{"\u00A0"}{currencyLabel(baseCurrency,ar)}</strong></article><article><span>{t.difference}</span><strong>{Math.abs(reportTotals.closingDebit-reportTotals.closingCredit).toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})}{"\u00A0"}{currencyLabel(baseCurrency,ar)}</strong></article></div>}<div className="panel catalog-table-panel"><div className="table-wrap">{reportType==="cash_flow"?<table><thead><tr><th>{t.code}</th><th>{t.name}</th><th>{t.category}</th><th>{t.cashInflow}</th><th>{t.cashOutflow}</th><th>{t.netCashFlow}</th></tr></thead><tbody>{cashFlowRows.map(row=><tr key={row.account_id}><td className="document-number">{row.account_code}</td><td>{ar?row.account_name_ar:(row.account_name_en||row.account_name_ar)}</td><td><select value={row.cash_flow_category} disabled={!canWrite||saving} onChange={e=>void updateCashFlowCategory(row.account_id,e.target.value as CashFlowCategory)}><option value="operating">{t.operating}</option><option value="investing">{t.investing}</option><option value="financing">{t.financing}</option><option value="unclassified">{t.unclassified}</option><option value="excluded">{t.excluded}</option></select></td><td className={((Number(row.cash_inflow))<0?"negative-value":"")}>{Number(row.cash_inflow).toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})}</td><td className={((Number(row.cash_outflow))<0?"negative-value":"")}>{Number(row.cash_outflow).toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})}</td><td className={((Number(row.net_cash_flow))<0?"negative-value":"")}>{Number(row.net_cash_flow).toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})} {row.base_currency}</td></tr>)}</tbody><tfoot><tr><th>{ar?"الإجمالي":"Total"}: {cashFlowRows.length}</th><th/><th/><th>{fmtMoney(cashMetrics.inflow)}</th><th>{fmtMoney(cashMetrics.outflow)}</th><th>{fmtMoney(cashMetrics.net)} {cashFlowRows[0]?.base_currency||""}</th></tr></tfoot></table>:reportType==="cost_center"?<table><thead><tr><th>{t.costCenterCode}</th><th>{t.costCenter}</th><th>{t.totalDebit}</th><th>{t.totalCredit}</th><th>{t.revenue}</th><th>{t.operatingCosts}</th><th>{t.netResult}</th></tr></thead><tbody>{costCenterReportRows.map(r=><tr key={r.cost_center_id||"unallocated"}><td className="document-number">{r.cost_center_code}</td><td>{ar?r.cost_center_name_ar:r.cost_center_name_en}</td><td className={((Number(r.total_debit))<0?"negative-value":"")}>{Number(r.total_debit).toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})}</td><td className={((Number(r.total_credit))<0?"negative-value":"")}>{Number(r.total_credit).toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})}</td><td className={((Number(r.revenue_credit))<0?"negative-value":"")}>{Number(r.revenue_credit).toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})}</td><td className={((Number(r.operating_cost_debit))<0?"negative-value":"")}>{Number(r.operating_cost_debit).toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})}</td><td className={((Number(r.net_result))<0?"negative-value":"")}>{Number(r.net_result).toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})} {r.base_currency}</td></tr>)}</tbody><tfoot><tr><th>{ar?"الإجمالي":"Total"}: {costCenterReportRows.length}</th><th/><th>{costCenterReportRows.reduce((s,r)=>s+Number(r.total_debit||0),0).toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})}</th><th>{costCenterReportRows.reduce((s,r)=>s+Number(r.total_credit||0),0).toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})}</th><th>{costCenterReportRows.reduce((s,r)=>s+Number(r.revenue_credit||0),0).toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})}</th><th>{costCenterReportRows.reduce((s,r)=>s+Number(r.operating_cost_debit||0),0).toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})}</th><th>{costCenterReportRows.reduce((s,r)=>s+Number(r.net_result||0),0).toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})} {costCenterReportRows[0]?.base_currency||""}</th></tr></tfoot></table>:reportType==="trial_balance"?<table><thead><tr><th>{t.code}</th><th>{t.name}</th><th>{t.openingDebit}</th><th>{t.openingCredit}</th><th>{t.periodDebit}</th><th>{t.periodCredit}</th><th>{t.closingDebit}</th><th>{t.closingCredit} ({currencyLabel(baseCurrency,ar)})</th></tr></thead><tbody>{visibleStatementRows.map((r,i)=><tr key={r.account_id||"synthetic-"+i}><td className="document-number">{r.account_code}</td><td>{r.account_id?<button type="button" className="product-name-link" onClick={()=>void openLedgerRow(r)} title={ar?"عرض حركات الحساب":"Show account transactions"}><strong>{ar?r.account_name_ar:(r.account_name_en||r.account_name_ar)}</strong></button>:<strong>{ar?r.account_name_ar:(r.account_name_en||r.account_name_ar)}</strong>}</td><td className={((Number(r.opening_debit))<0?"negative-value":"")}>{Number(r.opening_debit).toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})}</td><td className={((Number(r.opening_credit))<0?"negative-value":"")}>{Number(r.opening_credit).toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})}</td><td className={((Number(r.period_debit))<0?"negative-value":"")}>{Number(r.period_debit).toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})}</td><td className={((Number(r.period_credit))<0?"negative-value":"")}>{Number(r.period_credit).toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})}</td><td className={((Number(r.closing_debit))<0?"negative-value":"")}>{Number(r.closing_debit).toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})}</td><td className={((Number(r.closing_credit))<0?"negative-value":"")}>{Number(r.closing_credit).toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})}</td></tr>)}</tbody><tfoot><tr><th colSpan={2}>{t.balance}</th><th>{reportTotals.openingDebit.toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})}</th><th>{reportTotals.openingCredit.toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})}</th><th>{reportTotals.periodDebit.toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})}</th><th>{reportTotals.periodCredit.toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})}</th><th>{reportTotals.closingDebit.toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})}</th><th>{reportTotals.closingCredit.toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})}</th></tr></tfoot></table>:<table><thead><tr><th>{t.code}</th><th>{t.name}</th><th>{t.balance}</th>{prevRows&&<><th>{ar?"الفترة السابقة":"Previous period"}</th><th>{ar?"التغير":"Change"}</th></>}</tr></thead><tbody>{groupedSections.map(section=>{const rows=visibleStatementRows.filter(r=>section.types.includes(r.account_type));const subtotal=workspaceMetrics.sections[section.key]?.[hideZero?"visible":"all"]||0;const prevSubtotal=prevRows?(previousMetrics.sections[section.key]?.[hideZero?"visible":"all"]||0):null;return <Fragment key={section.key}><tr><td colSpan={2}><strong>{section.label}</strong></td><td><strong>{fmtMoney(subtotal)}</strong></td>{prevRows&&<><td>{fmtMoney(prevSubtotal||0)}</td><td>{prevSubtotal?fmtMoney(subtotal-prevSubtotal):"—"}</td></>}</tr>{rows.map(r=>{const pa=prevAmountOf(r);return <tr key={r.account_id||r.account_code}><td className="document-number">{r.account_code}</td><td>{r.account_id?<button type="button" className="product-name-link" onClick={()=>void openLedgerRow(r)} title={ar?"عرض حركات الحساب":"Show account transactions"}><strong>{ar?r.account_name_ar:(r.account_name_en||r.account_name_ar)}</strong></button>:<strong>{ar?r.account_name_ar:(r.account_name_en||r.account_name_ar)}</strong>}</td><td className={amountOf(r)<0?"negative-value":""}>{fmtMoney(amountOf(r))} {r.base_currency}</td>{prevRows&&<><td>{pa===null?"—":fmtMoney(pa)}</td><td className={pa!==null&&amountOf(r)-pa<0?"negative-value":""}>{pa===null?"—":fmtMoney(amountOf(r)-pa)}</td></>}</tr>;})}</Fragment>;})}{reportType==="income_statement"&&<tr><td colSpan={2}><strong>{ar?"صافي ربح (خسارة) الفترة":"Net profit (loss) for the period"}</strong></td><td className={sectionNet<0?"negative-value":""}><strong>{fmtMoney(sectionNet)} {baseCurrency}</strong></td>{prevRows&&<><td>—</td><td>—</td></>}</tr>}</tbody><tfoot><tr><th colSpan={2}>{ar?"الإجمالي":"Total"}: {visibleStatementRows.length}</th><th>{fmtMoney(reportType==="income_statement"?sectionNet:workspaceMetrics.sections.asset?.[hideZero?"visible":"all"]||0)} {baseCurrency}</th>{prevRows&&<><th/><th/></>}</tr></tfoot></table>}{!reportLoading&&!(reportType==="cash_flow"?cashFlowRows.length:reportType==="cost_center"?costCenterReportRows.length:statementRows.length)&&<div className="empty-state">{t.empty}</div>}</div></div></>}
  {tab==="accounts"&&<><div className="module-toolbar"><div><h2>{t.accounts}</h2></div><div className="catalog-actions"><input type="search" className="catalog-search" value={query} onChange={e=>setQuery(e.target.value)} placeholder={t.search}/>{canManageSettings&&<button className="catalog-button" disabled={saving} onClick={()=>void seedChart()}><BookOpen size={15}/>{t.seed}</button>}{canManageSettings&&<button className="catalog-button primary" onClick={()=>{setError("");setEditingAccountId(null);setAccountDraft({code:"",nameAr:"",nameEn:"",type:"asset",normal:"debit",posting:true});setAccountModal(true);}}><Plus size={15}/>{t.addAccount}</button>}</div></div><div className="panel catalog-table-panel"><div className="table-wrap">{visibleAccounts.length<sortedAccounts.length&&<div style={{padding:"10px 14px"}}><button type="button" className="catalog-button" onClick={()=>setShownRows(v=>v+100)}>{ar?"عرض المزيد":"Show more"} ({visibleAccounts.length} / {sortedAccounts.length})</button></div>}<table><thead><tr>{accountSortHeader(t.code,"code")}{accountSortHeader(t.name,"name")}{accountSortHeader(t.type,"type")}<th>{t.normal}</th>{accountSortHeader(t.posting,"posting")}<th>{t.category}</th><th>{t.actions}</th></tr></thead><tbody>{visibleAccounts.map(a=><tr key={a.id}><td className="document-number">{a.account_code}</td><td className="product-name-cell">{canWrite?<button type="button" className="product-name-link" title={ar?"تعديل الحساب":"Edit account"} aria-label={`${ar?"تعديل الحساب":"Edit account"}: ${ar?a.name_ar:(a.name_en||a.name_ar)}`} onClick={()=>openAccountEditor(a)}><strong>{ar?a.name_ar:(a.name_en||a.name_ar)}</strong></button>:<strong>{ar?a.name_ar:(a.name_en||a.name_ar)}</strong>}</td><td>{typeLabel(a.account_type)}</td><td>{a.normal_balance==="debit"?t.debit:t.credit}</td><td><span className={"status "+(a.allow_posting?"status-completed":"status-open")}>{a.allow_posting?t.account:t.header}</span></td><td><select value={a.cash_flow_category} disabled={!canWrite||saving} onChange={e=>void updateCashFlowCategory(a.id,e.target.value as CashFlowCategory)}><option value="operating">{t.operating}</option><option value="investing">{t.investing}</option><option value="financing">{t.financing}</option><option value="unclassified">{t.unclassified}</option><option value="excluded">{t.excluded}</option></select></td><td><div className="catalog-actions">{canWrite&&<button type="button" className="catalog-button" disabled={saving} onClick={()=>void toggleAccountActive(a)} title={a.is_active?(ar?"إيقاف الحساب":"Deactivate account"):(ar?"تفعيل الحساب":"Activate account")} aria-label={a.is_active?(ar?"إيقاف الحساب":"Deactivate account"):(ar?"تفعيل الحساب":"Activate account")}>{a.is_active?(ar?"إيقاف":"Deactivate"):(ar?"تفعيل":"Activate")}</button>}{(()=>{const link=treasuryByAccount.get(a.id);return link&&canWrite?<button type="button" className="catalog-button" disabled={saving} onClick={()=>{setTreasuryNameDraft({nameAr:link.name_ar,nameEn:link.name_en||""});setTreasuryNameModal(link);}} title={ar?"تعديل اسم النقدية/المحفظة":"Edit cash/wallet name"} aria-label={ar?"تعديل اسم النقدية/المحفظة":"Edit cash/wallet name"}><Pencil size={15}/>{ar?"تعديل اسم النقدية/المحفظة":"Edit cash/wallet name"}</button>:link?<span className="caption">{ar?"نقدية/محفظة":"Cash/Wallet"}</span>:"—";})()}{(()=>{const link=treasuryByAccount.get(a.id);if(!link)return null;if(hasOpening(link))return <span className="stock-pill">{ar?"تم تسجيل الرصيد الافتتاحي":"Opening balance recorded"}</span>;if(!canWrite)return null;return <button type="button" className="catalog-button" disabled={saving||!equityAccounts.length} onClick={()=>openOpening(link)} title={ar?"تسجيل رصيد افتتاحي":"Record opening balance"} aria-label={ar?"تسجيل رصيد افتتاحي":"Record opening balance"}><Wallet size={15}/>{ar?"تسجيل رصيد افتتاحي":"Record opening balance"}</button>;})()}</div></td></tr>)}</tbody><tfoot><tr><th>{ar?"الإجمالي":"Total"}: {sortedAccounts.length}</th><th/><th/><th/><th/><th/><th/></tr></tfoot></table>{loading&&<div className="empty-state">{ar?"جارٍ التحميل…":"Loading…"}</div>}{!loading&&!filtered.length&&<div className="empty-state">{t.empty}</div>}</div></div></>}
  {tab==="journals"&&<><div className="module-toolbar"><div><h2>{t.journals}</h2></div></div><div className="journals-filter-row"><div className="user-search"><Search size={16}/><input type="search" className="catalog-search" value={journalSearch} onChange={e=>setJournalSearch(e.target.value)} placeholder={t.journalSearch} aria-label={t.journalSearch}/></div>{<button className="catalog-button primary" disabled={journalCreateLocked||!accounts.some(a=>a.allow_posting)} title={journalCreateLocked?journalCreateHint:undefined} onClick={()=>{setError("");setJournalModal(true);}}><Plus size={15}/>{t.addJournal}</button>}<DateRangeFilter language={language} onChange={(from,to)=>setDateRange({from,to})} onExport={()=>void exportJournals()}/></div><div className="catalog-summary"><article><span>{t.status} · {t.posted}</span><strong>{journalTotals.postedCount}</strong></article><article><span>{t.balance} · {t.debit}</span><strong className={((totalDebit)<0?"negative-value":"")}>{totalDebit.toLocaleString("en-US")}{"\u00A0"}{currencyLabel(baseCurrency,ar)}</strong></article><article><span>{t.balance} · {t.credit}</span><strong className={((totalCredit)<0?"negative-value":"")}>{totalCredit.toLocaleString("en-US")}{"\u00A0"}{currencyLabel(baseCurrency,ar)}</strong></article></div><div className="panel catalog-table-panel"><div className="table-wrap">{visibleJournals.length<sortedJournals.length&&<div style={{padding:"10px 14px"}}><button type="button" className="catalog-button" onClick={()=>setShownRows(v=>v+100)}>{ar?"عرض المزيد":"Show more"} ({visibleJournals.length} / {sortedJournals.length})</button></div>}<table><thead><tr>{journalSortHeader(t.number,"number")}{journalSortHeader(t.date,"date")}{journalSortHeader(t.description,"description")}{journalSortHeader(t.status,"status")}<th>{t.actions}</th></tr></thead><tbody>{visibleJournals.map(j=><Fragment key={j.id}><tr><td className="document-number">{shortDocumentNumber(j.journal_number)}</td><td>{formatDate(j.journal_date)}</td><td>{originalNote(j.description)}</td><td><span className={"status "+(j.status==="posted"?"status-completed":"status-open")}>{j.status==="posted"?t.posted:j.status==="cancelled"?t.cancelled:t.draft}</span></td><td><div className="catalog-actions"><button className="catalog-button" onClick={()=>void toggleJournalDetails(j)} title={expandedJournalId===j.id?(ar?"إخفاء التفاصيل":"Hide details"):(ar?"عرض التفاصيل":"Details")} aria-label={expandedJournalId===j.id?(ar?"إخفاء التفاصيل":"Hide details"):(ar?"عرض التفاصيل":"Details")}><Eye size={15}/>{expandedJournalId===j.id?(ar?"إخفاء التفاصيل":"Hide details"):(ar?"عرض التفاصيل":"Details")}</button>{j.status==="draft"&&<button className="catalog-button" disabled={journalCreateLocked} onClick={()=>void openJournalEditor(j)} title={journalCreateLocked?journalCreateHint:(ar?"تعديل":"Edit")} aria-label={journalCreateLocked?journalCreateHint:(ar?"تعديل":"Edit")}><Pencil size={15}/>{ar?"تعديل":"Edit"}</button>}{j.status==="draft"&&<button className="catalog-button" disabled={journalPostLocked||posting==="cancel:"+j.id} onClick={()=>setConfirmCancelJournal(j.id)} title={journalPostLocked?journalPostHint:(posting==="cancel:"+j.id?t.cancellingDraft:t.cancelDraft)} aria-label={posting==="cancel:"+j.id?t.cancellingDraft:t.cancelDraft}><XCircle size={15}/>{posting==="cancel:"+j.id?t.cancellingDraft:t.cancelDraft}</button>}{j.status==="draft"?<button className="catalog-button primary" disabled={journalPostLocked||posting===j.id} onClick={()=>void postJournal(j.id)} title={journalPostLocked?journalPostHint:(posting===j.id?t.postingNow:t.post)} aria-label={posting===j.id?t.postingNow:t.post}><CheckCircle2 size={15}/>{posting===j.id?t.postingNow:t.post}</button>:j.reversal_of?<span className="caption">{t.reversalJournal}</span>:j.status==="posted"&&canWrite&&reversedJournalIds.has(j.id)?<span className="caption">{t.reversed}</span>:j.status==="posted"&&canReverseToday?<button className="catalog-button" disabled={posting==="reverse:"+j.id} onClick={()=>openReverseJournal(j.id)} title={t.reverse} aria-label={t.reverse}><RotateCcw size={15}/>{t.reverse}</button>:null}</div></td></tr>{expandedJournalId===j.id&&<tr key={j.id+"-lines"}><td colSpan={5}>{journalSourceMeta(j.id,journalKindFromRow(j))}<div className="table-wrap"><table><thead><tr><th>{t.lineAccount}</th><th>{t.lineDescription}</th><th>{t.debit}</th><th>{t.credit}</th><th>{t.costCenter}</th></tr></thead><tbody>{lines.filter(line=>line.journal_id===j.id).map((line,index)=>{const account=accounts.find(item=>item.id===line.account_id);const center=costCenters.find(item=>item.id===line.cost_center_id);return <tr key={j.id+"-line-"+index}><td>{line.account_code} · {account?(ar?account.name_ar:(account.name_en||account.name_ar)):"—"}</td><td>{originalNote(line.description)}</td><td className={((Number(line.debit))<0?"negative-value":"")}>{Number(line.debit).toLocaleString("en-US")}{"\u00A0"}{currencyLabel(baseCurrency,ar)}</td><td className={((Number(line.credit))<0?"negative-value":"")}>{Number(line.credit).toLocaleString("en-US")}{"\u00A0"}{currencyLabel(baseCurrency,ar)}</td><td>{center?(ar?center.name_ar:(center.name_en||center.name_ar)):"—"}</td></tr>;})}</tbody><tfoot><tr><th>{ar?"الإجمالي":"Total"}: {lines.filter(line=>line.journal_id===j.id).length}</th><th/><th>{lines.filter(line=>line.journal_id===j.id).reduce((s,line)=>s+Number(line.debit||0),0).toLocaleString("en-US")}{"\u00A0"}{currencyLabel(baseCurrency,ar)}</th><th>{lines.filter(line=>line.journal_id===j.id).reduce((s,line)=>s+Number(line.credit||0),0).toLocaleString("en-US")}{"\u00A0"}{currencyLabel(baseCurrency,ar)}</th><th/></tr></tfoot></table></div></td></tr>}</Fragment> )}</tbody><tfoot><tr><th>{ar?"الإجمالي":"Total"}: {sortedJournals.length}</th><th/><th/><th/><th/></tr></tfoot></table>{loading&&<div className="empty-state">{ar?"جارٍ التحميل…":"Loading…"}</div>}{journalsHasMore&&<div style={{padding:12,textAlign:"center"}}><button type="button" className="catalog-button" disabled={journalsLoadingMore} onClick={()=>void loadMoreJournals()}>{journalsLoadingMore?(ar?"جارٍ التحميل…":"Loading…"):(ar?"تحميل المزيد من القيود":"Load more journals")}</button></div>}{!loading&&!filteredJournals.length&&<div className="empty-state">{t.empty}</div>}</div></div></>}
  {tab==="periods"&&<><div className="module-toolbar"><div><h2>{t.periods}</h2></div><div className="catalog-actions">{canManageSettings&&<button className="catalog-button primary" onClick={()=>{setError("");setPeriodModal(true);}}><Plus size={15}/>{t.addPeriod}</button>}</div></div><div className="panel catalog-table-panel"><div className="table-wrap"><table><thead><tr>{periodSortHeader(t.periodCode,"code")}{periodSortHeader(t.from,"from")}{periodSortHeader(t.to,"to")}{periodSortHeader(t.status,"status")}<th>{t.actions}</th></tr></thead><tbody>{sortedPeriods.map(p=><tr key={p.id}><td className="document-number">{shortDocumentNumber(p.period_code)}</td><td>{formatDate(p.start_date)}</td><td>{formatDate(p.end_date)}</td><td><span className={"status "+(p.status==="open"?"status-completed":"status-open")}>{p.status==="open"?t.open:t.closed}</span></td><td>{p.status==="open"&&canManageSettings?<button className="catalog-button" disabled={closing===p.id} onClick={()=>void closePeriod(p.id)} title={closing===p.id?t.closing:t.close} aria-label={closing===p.id?t.closing:t.close}><Lock size={15}/>{closing===p.id?t.closing:t.close}</button>:p.status==="closed"&&canManageSettings?<button className="catalog-button" disabled={closing==="reopen:"+p.id} onClick={()=>{setReopenDraft({id:p.id,reason:""});setReopenModal(true);}} title={closing==="reopen:"+p.id?t.reopening:t.reopen} aria-label={closing==="reopen:"+p.id?t.reopening:t.reopen}><LockOpen size={15}/>{closing==="reopen:"+p.id?t.reopening:t.reopen}</button>:"—"}</td></tr>)}</tbody><tfoot><tr><th>{ar?"الإجمالي":"Total"}: {sortedPeriods.length}</th><th/><th/><th/><th/></tr></tfoot></table>{loading&&<div className="empty-state">{ar?"جارٍ التحميل…":"Loading…"}</div>}{!loading&&!periods.length&&<div className="empty-state">{t.empty}</div>}</div></div></>}
  <div className="notice"><span className="notice-dot"/>{t.demo}</div>

  {openingModal&&<div className="modal-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget&&!saving)setOpeningModal(null);}}><div className="catalog-modal wide treasury-modal" role="dialog" aria-modal="true"><h2>{ar?"تسجيل رصيد افتتاحي":"Record Opening Balance"}</h2><p>{openingModal.code} · {ar?openingModal.name_ar:openingModal.name_en} · {currencyLabel(openingModal.currency_code,ar)}</p><form onSubmit={saveOpening}><div className="catalog-form"><label>{t.date}<DateInput type="date" value={openingDraft.opening_date} onChange={e=>setOpeningDraft(v=>({...v,opening_date:e.target.value}))} required/></label><label>{t.amount}<input type="number" step="0.01" placeholder="0.00" value={openingDraft.amount} onChange={e=>setOpeningDraft(v=>({...v,amount:e.target.value}))} required/></label>{openingModal.currency_code!==baseCurrency&&<label>{ar?"سعر الصرف":"Exchange Rate"}<input type="number" min="0.000001" step="0.000001" placeholder={ar?"مثال: 1":"e.g. 1"} value={openingDraft.exchange_rate} onChange={e=>setOpeningDraft(v=>({...v,exchange_rate:e.target.value}))} required/></label>}{!openingPeriodCovered&&<div className="full auth-message error" role="alert">{ar?"لا توجد فترة مالية مفتوحة واحدة تغطي تاريخ "+formatDate(openingDraft.opening_date)+". افتح الفترة المناسبة من الفترات المالية، وتأكد من عدم وجود فترة مفتوحة متداخلة. لن يتم ترحيل الرصيد قبل تصحيح الفترة.":"Exactly one open financial period must cover "+formatDate(openingDraft.opening_date)+". Open the appropriate period under Financial Periods and ensure there is no overlapping open period. The opening balance cannot be posted until this is fixed."}</div>}<label className="full">{ar?"حساب حقوق الملكية المقابل":"Equity Counter Account"}<PlaceholderSelect value={openingDraft.equity_account_id} required hint={ar?"اختر الحساب":"Select account"} onChange={e=>setOpeningDraft(v=>({...v,equity_account_id:e.target.value}))}>{equityAccounts.map(a=><option key={a.id} value={a.id}>{ar?a.name_ar:a.name_en}</option>)}</PlaceholderSelect></label></div>{error&&<div className="auth-message error">{error}</div>}<div className="catalog-form-actions"><button type="button" className="catalog-button" onClick={()=>setOpeningModal(null)}>{t.cancel}</button><button className="catalog-button primary" disabled={saving||!openingPeriodCovered||!equityAccounts.length||Number(openingDraft.amount)===0}>{saving?"…":t.create}</button></div></form></div></div>}
  {treasuryNameModal&&<div className="modal-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget)setTreasuryNameModal(null);}}><div className="catalog-modal" role="dialog" aria-modal="true"><h2>{ar?"تعديل اسم النقدية / المحفظة":"Edit Cash / Wallet Name"}</h2><p>{treasuryNameModal.code} · {ar?treasuryNameModal.name_ar:treasuryNameModal.name_en}</p><form onSubmit={saveTreasuryAccountName}><div className="catalog-form"><label>{t.nameAr}<input value={treasuryNameDraft.nameAr} onChange={e=>setTreasuryNameDraft({...treasuryNameDraft,nameAr:e.target.value})} required/></label><label>{t.nameEn}<input dir="ltr" value={treasuryNameDraft.nameEn} onChange={e=>setTreasuryNameDraft({...treasuryNameDraft,nameEn:e.target.value})}/></label></div><div className="notice"><span className="notice-dot"/>{ar?"يُحدَّث اسم صندوق النقدية أو المحفظة واسم الحساب المرتبط به في دليل الحسابات معًا.":"The cash box or wallet name and its linked chart account name are updated together."}</div><div className="catalog-form-actions"><button type="button" className="catalog-button" onClick={()=>setTreasuryNameModal(null)}>{t.cancel}</button><button className="catalog-button primary" disabled={saving||!treasuryNameDraft.nameAr.trim()}>{saving?"…":t.create}</button></div></form></div></div>}{costCenterModal&&<div className="modal-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget)setCostCenterModal(false);}}><div className="catalog-modal" role="dialog" aria-modal="true"><h2>{t.newCostCenter}</h2><form onSubmit={saveCostCenter}><div className="catalog-form"><label>{t.costCenterCode}<input value={costCenterDraft.code} onChange={e=>setCostCenterDraft({...costCenterDraft,code:e.target.value})} required/></label><label>{t.nameAr}<input value={costCenterDraft.nameAr} onChange={e=>setCostCenterDraft({...costCenterDraft,nameAr:e.target.value})} required/></label><label>{t.nameEn}<input value={costCenterDraft.nameEn} onChange={e=>setCostCenterDraft({...costCenterDraft,nameEn:e.target.value})}/></label><label>{t.parentCostCenter}<PlaceholderSelect value={costCenterDraft.parentId} hint={ar?"بدون مركز رئيسي":"No parent cost center"} onChange={e=>setCostCenterDraft({...costCenterDraft,parentId:e.target.value})}>{costCenters.filter(c=>c.is_active).map(c=><option key={c.id} value={c.id}>{c.code} · {ar?c.name_ar:(c.name_en||c.name_ar)}</option>)}</PlaceholderSelect></label></div><div className="catalog-form-actions"><button type="button" className="catalog-button" onClick={()=>setCostCenterModal(false)}>{t.cancel}</button><button className="catalog-button primary" disabled={saving}>{saving?"…":t.create}</button></div></form></div></div>}
  {accountModal&&<div className="modal-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget)setAccountModal(false);}}><div className="catalog-modal" role="dialog" aria-modal="true"><h2>{editingAccountId?(ar?"تعديل الحساب":"Edit account"):t.addAccount}</h2><form onSubmit={saveAccount}><div className="catalog-form"><label>{t.code}<input value={accountDraft.code} onChange={e=>setAccountDraft({...accountDraft,code:e.target.value})} required/></label><label>{t.type}<select value={accountDraft.type} onChange={e=>setAccountDraft({...accountDraft,type:e.target.value as AccountType})}>{(["asset","liability","equity","revenue","expense","cost_of_sales"] as AccountType[]).map(v=><option key={v} value={v}>{typeLabel(v)}</option>)}</select></label><label>{t.nameAr}<input value={accountDraft.nameAr} onChange={e=>setAccountDraft({...accountDraft,nameAr:e.target.value})} required/></label><label>{t.nameEn}<input value={accountDraft.nameEn} onChange={e=>setAccountDraft({...accountDraft,nameEn:e.target.value})} required/></label><label>{t.normal}<select value={accountDraft.normal} onChange={e=>setAccountDraft({...accountDraft,normal:e.target.value as "debit"|"credit"})}><option value="debit">{t.debit}</option><option value="credit">{t.credit}</option></select></label><label>{t.posting}<select value={accountDraft.posting?"yes":"no"} onChange={e=>setAccountDraft({...accountDraft,posting:e.target.value==="yes"})}><option value="yes">{t.account}</option><option value="no">{t.header}</option></select></label></div><div className="catalog-form-actions"><button type="button" className="catalog-button" onClick={()=>setAccountModal(false)}>{t.cancel}</button><button className="catalog-button primary" disabled={saving}>{t.create}</button></div></form></div></div>}
  {journalModal&&<div className="modal-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget)setJournalModal(false);}}><div className="catalog-modal wide" role="dialog" aria-modal="true"><h2>{journalEditId?(ar?"تعديل مسودة القيد":"Edit Journal Draft"):t.addJournal}</h2><form onSubmit={saveJournal}><div className="catalog-form"><label>{t.date}<DateInput type="date" value={journalDraft.date} onChange={e=>setJournalDraft({...journalDraft,date:e.target.value})} required/></label><label className="full">{t.description}<input value={journalDraft.description} onChange={e=>setJournalDraft({...journalDraft,description:e.target.value})}/></label><div className="full table-wrap"><table><thead><tr><th>{t.lineAccount}</th><th>{t.costCenter}</th><th>{t.lineDescription}</th><th>{t.debit} ({currencyLabel(baseCurrency,ar)})</th><th>{t.credit} ({currencyLabel(baseCurrency,ar)})</th><th>{t.actions}</th></tr></thead><tbody>{journalLines.map((line,index)=><tr key={index}><td><PlaceholderSelect value={line.accountId} required hint={ar?"اختر الحساب":"Select account"} onChange={e=>updateJournalLine(index,{accountId:e.target.value})}>{accounts.filter(a=>a.is_active&&a.allow_posting).map(a=><option key={a.id} value={a.id}>{a.account_code} · {ar?a.name_ar:a.name_en}</option>)}</PlaceholderSelect></td><td><PlaceholderSelect value={line.costCenterId} hint={ar?"بدون مركز تكلفة":"No cost center"} onChange={e=>updateJournalLine(index,{costCenterId:e.target.value})}>{costCenters.filter(c=>c.is_active).map(c=><option key={c.id} value={c.id}>{c.code} · {ar?c.name_ar:(c.name_en||c.name_ar)}</option>)}</PlaceholderSelect></td><td><input value={line.description} onChange={e=>updateJournalLine(index,{description:e.target.value})}/></td><td><input type="number" min="0" step="0.01" value={line.debit} onChange={e=>updateJournalLine(index,{debit:e.target.value,credit:e.target.value==="0"?"0":line.credit==="0"?line.credit:"0"})}/></td><td><input type="number" min="0" step="0.01" value={line.credit} onChange={e=>updateJournalLine(index,{credit:e.target.value,debit:e.target.value==="0"?"0":line.debit==="0"?line.debit:"0"})}/></td><td><button type="button" className="catalog-button" disabled={journalLines.length<=2} onClick={()=>removeJournalLine(index)} title={t.removeLine} aria-label={t.removeLine}><Trash2 size={15}/>{t.removeLine}</button></td></tr>)}</tbody><tfoot><tr><th colSpan={3}>{t.totalDebit}</th><th>{journalDebitTotal.toLocaleString("en-US")}</th><th>{journalCreditTotal.toLocaleString("en-US")}</th><th>{t.difference}: {Math.abs(journalDebitTotal-journalCreditTotal).toLocaleString("en-US")}</th></tr></tfoot></table></div><div className="full"><button type="button" className="catalog-button" onClick={addJournalLine}>{t.addLine}</button></div><div className="full" style={{fontSize:12,color:journalBalanced?"#16804a":"#b23b46"}}>{journalBalanced?(ar?"القيد متوازن":"Journal is balanced"):(ar?"يجب توازن إجمالي المدين والدائن قبل الحفظ":"Total debit and credit must balance before saving")} · {currencyLabel(baseCurrency,ar)}</div></div><div className="catalog-form-actions"><button type="button" className="catalog-button" onClick={()=>{setJournalModal(false);setJournalEditId(null);}}>{t.cancel}</button><button className="catalog-button primary" disabled={saving||!canWrite||!accounts.some(a=>a.allow_posting)||!journalBalanced||journalLines.some(line=>!accounts.some(a=>a.id===line.accountId&&a.is_active&&a.allow_posting))||!periods.some(p=>p.status==="open"&&journalDraft.date>=p.start_date&&journalDraft.date<=p.end_date)}>{saving?"…":t.create}</button></div></form></div></div>}
  {periodModal&&<div className="modal-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget)setPeriodModal(false);}}><div className="catalog-modal" role="dialog" aria-modal="true"><h2>{t.addPeriod}</h2><form onSubmit={savePeriod}><div className="catalog-form"><label>{t.periodCode}<input value={periodDraft.code} onChange={e=>setPeriodDraft({...periodDraft,code:e.target.value})} required/></label><label>{t.from}<DateInput type="date" value={periodDraft.from} onChange={e=>setPeriodDraft({...periodDraft,from:e.target.value})} required/></label><label className="full">{t.to}<DateInput type="date" value={periodDraft.to} onChange={e=>setPeriodDraft({...periodDraft,to:e.target.value})} required/></label></div><div className="catalog-form-actions"><button type="button" className="catalog-button" onClick={()=>setPeriodModal(false)}>{t.cancel}</button><button className="catalog-button primary" disabled={saving}>{t.create}</button></div></form></div></div>}
  {reopenModal&&<div className="modal-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget)setReopenModal(false);}}><div className="catalog-modal" role="dialog" aria-modal="true"><h2>{t.reopen}</h2><p className="notice">{t.reopenHelp}</p><form onSubmit={reopenPeriod}><div className="catalog-form"><label className="full">{t.reopenReason}<textarea value={reopenDraft.reason} onChange={e=>setReopenDraft(v=>({...v,reason:e.target.value}))} rows={4} maxLength={500} required/></label></div><div className="catalog-form-actions"><button type="button" className="catalog-button" onClick={()=>setReopenModal(false)}>{t.cancel}</button><button className="catalog-button primary" disabled={closing==="reopen:"+reopenDraft.id||reopenDraft.reason.trim().length<10}>{closing==="reopen:"+reopenDraft.id?"…":t.reopen}</button></div></form></div></div>}
  {reverseModal&&<div className="modal-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget)setReverseModal(false);}}><div className="catalog-modal" role="dialog" aria-modal="true" aria-labelledby="reverse-journal-title"><h2 id="reverse-journal-title">{t.reverse}</h2><p className="notice">{t.reverseConfirm}</p><form onSubmit={reverseJournal}><div className="catalog-form"><label>{t.reversalDate}<DateInput type="date" value={reverseDraft.date} onChange={e=>setReverseDraft({...reverseDraft,date:e.target.value})} required/></label><label className="full">{t.reversalReason}<textarea value={reverseDraft.reason} onChange={e=>setReverseDraft({...reverseDraft,reason:e.target.value})} rows={3} required maxLength={500}/></label></div><div className="catalog-form-actions"><button type="button" className="catalog-button" onClick={()=>setReverseModal(false)}>{t.cancel}</button><button className="catalog-button primary" disabled={posting==="reverse:"+reverseDraft.id||!reverseDraft.reason.trim()||!reverseDraft.date}>{posting==="reverse:"+reverseDraft.id?"…":t.reverse}</button></div></form></div></div>}
 {ledgerRow&&<div className="modal-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget)setLedgerRow(null);}}><div className="catalog-modal wide" role="dialog" aria-modal="true"><div style={{display:"flex",justifyContent:"space-between",alignItems:"center"}}><div><h2>{ledgerRow.account_code} · {ar?ledgerRow.account_name_ar:(ledgerRow.account_name_en||ledgerRow.account_name_ar)}</h2><p>{ar?"كشف حركات الحساب":"Account transactions"} · {formatDate(effReportStart)} — {formatDate(effReportEnd)} · {typeLabel(ledgerRow.account_type)} · {baseCurrency}</p></div><button className="catalog-button icon-only-action" onClick={()=>setLedgerRow(null)} aria-label={ar?"إغلاق":"Close"}><XCircle size={17}/></button></div><div className="table-wrap document-detail-lines"><table data-allow-col-picker="true"><thead><tr><th>{t.date}</th><th>{t.number}</th><th>{t.description}</th><th>{t.debit}</th><th>{t.credit}</th><th>{t.balance}</th></tr></thead><tbody>{ledgerEntries.map(({line,journal,running},idx)=><Fragment key={idx}><tr className="clickable-document-row" onClick={()=>void toggleLedgerJournal(journal.id)}><td>{formatDate(journal.journal_date)}</td><td className="document-number">{shortDocumentNumber(journal.journal_number)}</td><td>{originalNote(line.description)||originalNote(journal.description)}</td><td>{fmtMovement(line.debit)}</td><td>{fmtMovement(line.credit)}</td><td className={running<0?"negative-value":""}>{formatRunningBalance(running,ar,false)}</td></tr>{expandedLedgerJournal===journal.id&&<tr><td colSpan={6}>{journalSourceMeta(journal.id)}<div className="table-wrap"><table><thead><tr><th>{t.lineAccount}</th><th>{t.lineDescription}</th><th>{t.debit}</th><th>{t.credit}</th><th>{t.costCenter}</th></tr></thead><tbody>{lines.filter(l=>l.journal_id===journal.id).map((l,li)=>{const acc=accounts.find(a=>a.id===l.account_id);const center=costCenters.find(c=>c.id===l.cost_center_id);return <tr key={li}><td>{l.account_code} · {acc?(ar?acc.name_ar:(acc.name_en||acc.name_ar)):"—"}</td><td>{originalNote(l.description)}</td><td>{fmtMovement(l.debit)}</td><td>{fmtMovement(l.credit)}</td><td>{center?(ar?center.name_ar:(center.name_en||center.name_ar)):"—"}</td></tr>;})}</tbody></table></div></td></tr>}</Fragment>)}</tbody><tfoot><tr><th colSpan={3}>{ar?"الإجمالي":"Total"}: {ledgerEntries.length}</th><th>{fmtMoney(ledgerEntries.reduce((s,x)=>s+Number(x.line.debit||0),0))}</th><th>{fmtMoney(ledgerEntries.reduce((s,x)=>s+Number(x.line.credit||0),0))}</th><th>{ledgerEntries.length?formatRunningBalance(ledgerEntries[ledgerEntries.length-1].running,ar,false):"—"}</th></tr></tfoot></table>{ledgerLoading&&<div className="empty-state">{ar?"جارٍ التحميل…":"Loading…"}</div>}{!ledgerLoading&&!ledgerEntries.length&&<div className="empty-state">{t.empty}</div>}</div><div className="catalog-form-actions"><button className="catalog-button" onClick={()=>setLedgerRow(null)}>{t.cancel}</button></div></div></div>}
  <ConfirmDialog open={!!confirmCancelJournal} title={t.cancelDraft} message={ar?"سيتم إلغاء مسودة القيد وحفظها في السجل بحالة «ملغي». لا يمكن ترحيلها بعد ذلك. متابعة؟":"The journal draft will be cancelled and kept in history as cancelled. It cannot be posted afterwards. Continue?"} confirmLabel={t.cancelDraft} cancelLabel={t.cancel} busy={posting==="cancel:"+confirmCancelJournal} onCancel={()=>setConfirmCancelJournal(null)} onConfirm={()=>{const id=confirmCancelJournal;setConfirmCancelJournal(null);if(id)void cancelJournal(id);}}/>
  <ConfirmDialog open={!!confirmAccountToggle} title={ar?"إيقاف الحساب":"Deactivate account"} message={ar?"لن يُحذف الحساب؛ سيُخفى من اختيار القيود الجديدة وتبقى قيوده السابقة كما هي. متابعة؟":"The account is not deleted; it will be hidden from new journal entries and its history stays intact. Continue?"} confirmLabel={ar?"إيقاف":"Deactivate"} cancelLabel={t.cancel} busy={saving} onCancel={()=>setConfirmAccountToggle(null)} onConfirm={()=>{const account=confirmAccountToggle;setConfirmAccountToggle(null);if(account)void applyAccountActive(account);}}/>
  </section>;
}
