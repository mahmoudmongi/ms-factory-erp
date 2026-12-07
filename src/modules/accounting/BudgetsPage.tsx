import { useEffect,useMemo,useState,type FormEvent } from "react";
import { Plus,RefreshCw,FileSpreadsheet,CheckCircle2 } from "lucide-react";
import type { Language } from "../../i18n";
import { supabase } from "../../lib/supabase";
import { getErpScope,getDatabaseError,localDateString } from "../../lib/erp";
import { downloadExcelFile } from "../../lib/export";
import DocumentAttachments from "../../components/DocumentAttachments";
import CustomFieldsPanel from "../../components/CustomFieldsPanel";

type Account={id:string;account_code:string;name_ar:string;name_en:string;account_type:string};
type Center={id:string;code:string;name_ar:string;name_en:string|null};
type Budget={id:string;budget_code:string;name_ar:string;name_en:string;start_date:string;end_date:string;status:string;version_number:number;revision_of:string|null;superseded_by:string|null;closed_at:string|null};
type BudgetAccess={can_view:boolean;can_manage:boolean;can_approve:boolean;can_close:boolean};
type Actual={budget_line_id:string;month_start:string;account_id:string;account_code:string;account_name_ar:string;account_name_en:string;cost_center_id:string|null;cost_center_code:string|null;cost_center_name_ar:string|null;cost_center_name_en:string|null;budget_amount:number;actual_amount:number;variance:number;variance_percent:number|null};
const words={
 ar:{title:"الموازنات ومقارنة الفعلي",subtitle:"موازنة شهرية حسب الحساب والفرع ومركز التكلفة ومقارنة التنفيذ الفعلي",add:"إنشاء موازنة",code:"كود الموازنة",nameAr:"اسم الموازنة بالعربية",nameEn:"اسم الموازنة بالإنجليزية",from:"من تاريخ",to:"إلى تاريخ",create:"حفظ الموازنة",cancel:"إلغاء",budget:"الموازنة",status:"الحالة",draft:"مسودة",approved:"معتمدة",closed:"مغلقة",superseded:"مستبدلة بإصدار أحدث",version:"الإصدار",revision:"إنشاء مراجعة",revisionCreated:"تم إنشاء مراجعة جديدة مع نسخ البنود الحالية.",close:"إقفال الموازنة",closedMsg:"تم إقفال الموازنة.",closeConfirm:"سيتم إقفال الموازنة نهائياً بعد انتهاء فترتها. هل تريد المتابعة؟",supersededNote:"هذا الإصدار محفوظ كسجل تاريخي وتم اعتماد إصدار أحدث.",closedDate:"تاريخ الإقفال",cancelRevision:"إلغاء المراجعة",cancelRevisionConfirm:"سيتم إلغاء مسودة المراجعة مع الاحتفاظ بها في سجل الإصدارات. هل تريد المتابعة؟",cancelled:"مراجعة ملغاة",cancelledNote:"تم إلغاء هذه المراجعة، ويمكن إنشاء مراجعة جديدة من الإصدار المعتمد.",line:"بند الموازنة",account:"الحساب",center:"مركز التكلفة",month:"الشهر",amount:"القيمة المخططة",saveLine:"حفظ البند",approve:"اعتماد الموازنة",refresh:"تحديث",export:"تصدير Excel",budgetAmount:"المخطط",actual:"الفعلي",variance:"الانحراف",variancePercent:"الانحراف %",empty:"لا توجد موازنات أو بنود.",created:"تم إنشاء الموازنة.",lineSaved:"تم حفظ بند الموازنة.",approvedMsg:"تم اعتماد الموازنة وأصبحت غير قابلة للتعديل.",required:"أكمل البيانات المطلوبة وتأكد من صحة الفترة والمبلغ.",noPermission:"لا تملك صلاحية إدارة الموازنات.",config:"اتصال قاعدة البيانات غير متاح.",chooseBudget:"اختر موازنة لعرض تفاصيلها.",readOnly:"الموازنة المعتمدة للعرض فقط ولا يمكن تعديل بنودها.",actualNote:"الفعلي محسوب من القيود المرحلة فقط وبنفس الحساب ومركز التكلفة والفرع والشهر.",search:"اختر موازنة"},
 en:{title:"Budgets vs Actual",subtitle:"Monthly budgets by account, branch and cost center with actual performance comparison",add:"Create Budget",code:"Budget Code",nameAr:"Arabic Budget Name",nameEn:"English Budget Name",from:"Start Date",to:"End Date",create:"Save Budget",cancel:"Cancel",budget:"Budget",status:"Status",draft:"Draft",approved:"Approved",closed:"Closed",superseded:"Superseded",version:"Version",revision:"Create Revision",revisionCreated:"A new revision was created with a copy of the current lines.",close:"Close Budget",closedMsg:"Budget closed.",closeConfirm:"This budget will be permanently closed after its period ends. Continue?",supersededNote:"This version is retained as history; a newer version has been approved.",closedDate:"Closed At",cancelRevision:"Cancel Revision",cancelRevisionConfirm:"This draft revision will be cancelled and retained in version history. Continue?",cancelled:"Cancelled",cancelledNote:"This revision was cancelled. A new revision can be created from the approved version.",line:"Budget Line",account:"Account",center:"Cost Center",month:"Month",amount:"Planned Amount",saveLine:"Save Line",approve:"Approve Budget",refresh:"Refresh",export:"Export Excel",budgetAmount:"Budget",actual:"Actual",variance:"Variance",variancePercent:"Variance %",empty:"No budgets or lines found.",created:"Budget created.",lineSaved:"Budget line saved.",approvedMsg:"Budget approved and locked for editing.",required:"Complete the required fields and verify dates and amount.",noPermission:"You do not have permission to manage budgets.",config:"Database connection is unavailable.",chooseBudget:"Select a budget to view its details.",readOnly:"Approved budgets are read-only and their lines cannot be changed.",actualNote:"Actuals include posted journals only, matching account, cost center, branch and month.",search:"Select budget"}
};
export default function BudgetsPage({language}:{language:Language}){
 const ar=language==="ar",t=words[language],db=supabase as any;
 const [budgets,setBudgets]=useState<Budget[]>([]),[accounts,setAccounts]=useState<Account[]>([]),[centers,setCenters]=useState<Center[]>([]),[rows,setRows]=useState<Actual[]>([]);
 const [budgetAccess,setBudgetAccess]=useState<BudgetAccess>({can_view:false,can_manage:false,can_approve:false,can_close:false});
 const [organizationId,setOrganizationId]=useState(""),[branchId,setBranchId]=useState(""),[currency,setCurrency]=useState("EGP");
 const [selected,setSelected]=useState(""),[loading,setLoading]=useState(true),[saving,setSaving]=useState(false),[approving,setApproving]=useState(false),[show,setShow]=useState(false);
 const [error,setError]=useState(""),[notice,setNotice]=useState("");
 const year=new Date().getFullYear();
 const [draft,setDraft]=useState({code:String(year),nameAr:"",nameEn:"",from:year+"-01-01",to:year+"-12-31"});
 const [line,setLine]=useState({account:"",center:"",month:year+"-01",amount:""});
 async function load(){
  if(!db){setError(t.config);setLoading(false);return;}
  setLoading(true);setError("");
  try{
   const scope=await getErpScope();setOrganizationId(scope.organizationId);setBranchId(scope.branchId);
   const accessResult=await db.rpc("get_my_budget_access",{p_branch_id:scope.branchId});
   if(accessResult.error)throw accessResult.error;
   const accessRow=Array.isArray(accessResult.data)?accessResult.data[0]:accessResult.data;
   const access:BudgetAccess={can_view:!!accessRow?.can_view,can_manage:!!accessRow?.can_manage,can_approve:!!accessRow?.can_approve,can_close:!!accessRow?.can_close};
   setBudgetAccess(access);
   if(!access.can_view){setError(t.noPermission);return;}
   const [org,b,a,c]=await Promise.all([
    db.from("organizations").select("base_currency").eq("id",scope.organizationId).single(),
    db.from("financial_budgets").select("id,budget_code,name_ar,name_en,start_date,end_date,status,version_number,revision_of,superseded_by,closed_at").eq("branch_id",scope.branchId).order("created_at",{ascending:false}),
    db.from("chart_of_accounts").select("id,account_code,name_ar,name_en,account_type").eq("organization_id",scope.organizationId).eq("is_active",true).eq("allow_posting",true).in("account_type",["expense","cost_of_sales","revenue"]).order("account_code"),
    db.from("cost_centers").select("id,code,name_ar,name_en").eq("branch_id",scope.branchId).eq("is_active",true).order("code")
   ]);
   for(const x of [org,b,a,c])if(x.error)throw x.error;
   setCurrency(org.data.base_currency||"EGP");setBudgets(b.data||[]);setAccounts(a.data||[]);setCenters(c.data||[]);
   const next=(b.data||[]).some((x:Budget)=>x.id===selected)?selected:(b.data||[])[0]?.id||"";
   setSelected(next);
  }catch(e){setError(getDatabaseError(e,language));}finally{setLoading(false);}
 }
 async function loadRows(id:string){
  if(!db||!id){setRows([]);return;}
  const {data,error}=await db.rpc("financial_budget_vs_actual",{p_budget_id:id});
  if(error){setError(getDatabaseError(error,language));setRows([]);return;}
  setRows((data||[]) as Actual[]);
 }
 useEffect(()=>{void load();},[language]);
 useEffect(()=>{void loadRows(selected);},[selected]);
 const current=budgets.find(b=>b.id===selected)||null;
 const hasDraftRevision=!!current&&budgets.some(b=>b.revision_of===current.id&&b.status==="draft");
 const today=localDateString(new Date());
 const totals=useMemo(()=>rows.reduce((a,r)=>({budget:a.budget+Number(r.budget_amount),actual:a.actual+Number(r.actual_amount)}),{budget:0,actual:0}),[rows]);
 const monthlyLabel=(s:string)=>new Date(s+"T00:00:00").toLocaleDateString(ar?"ar-EG":"en-US",{month:"long",year:"numeric"});
 async function createBudget(e:FormEvent<HTMLFormElement>){
  e.preventDefault();if(!db||!budgetAccess.can_manage)return;
  const endDate=new Date(draft.to+"T00:00:00");
  const alignedStart=draft.from.slice(8,10)==="01";
  const alignedEnd=draft.to===localDateString(new Date(endDate.getFullYear(),endDate.getMonth()+1,0));
  if(!draft.code.trim()||!draft.nameAr.trim()||!draft.nameEn.trim()||!draft.from||!draft.to||draft.to<draft.from||!alignedStart||!alignedEnd){setError(t.required);return;}
  setSaving(true);setError("");setNotice("");
  try{
   const {data,error}=await db.rpc("create_financial_budget",{p_organization_id:organizationId,p_branch_id:branchId,p_budget_code:draft.code,p_name_ar:draft.nameAr,p_name_en:draft.nameEn,p_start_date:draft.from,p_end_date:draft.to});
   if(error)throw error;
   setShow(false);setNotice(t.created);await load();if(data)setSelected(data);
  }catch(e){setError(getDatabaseError(e,language));}finally{setSaving(false);}
 }
 async function saveLine(e:FormEvent<HTMLFormElement>){
  e.preventDefault();if(!db||!current||!budgetAccess.can_manage||current.status!=="draft")return;
  const amount=Number(line.amount),monthStart=line.month+"-01",monthDate=new Date(monthStart+"T00:00:00");
  const monthEnd=localDateString(new Date(monthDate.getFullYear(),monthDate.getMonth()+1,0));
  if(!line.account||!line.month||!Number.isFinite(amount)||amount<=0||monthStart<current.start_date||monthEnd>current.end_date){setError(t.required);return;}
  setSaving(true);setError("");setNotice("");
  try{
   const {error}=await db.rpc("save_financial_budget_line",{p_budget_id:current.id,p_account_id:line.account,p_cost_center_id:line.center||null,p_month_start:monthStart,p_budget_amount:amount});
   if(error)throw error;
   setNotice(t.lineSaved);setLine(v=>({...v,amount:""}));await loadRows(current.id);
  }catch(e){setError(getDatabaseError(e,language));}finally{setSaving(false);}
 }
 async function approve(){
  if(!db||!current||!budgetAccess.can_approve||current.status!=="draft")return;
  if(!window.confirm(ar?"سيتم اعتماد الموازنة وقفل تعديلها. هل تريد المتابعة؟":"Approving locks this budget from further edits. Continue?"))return;
  setApproving(true);setError("");setNotice("");
  try{const {error}=await db.rpc("approve_financial_budget",{p_budget_id:current.id});if(error)throw error;setNotice(t.approvedMsg);await load();}
  catch(e){setError(getDatabaseError(e,language));}finally{setApproving(false);}
 }
 async function createRevision(){
  if(!db||!current||!budgetAccess.can_manage||current.status!=="approved"||hasDraftRevision)return;
  setSaving(true);setError("");setNotice("");
  try{
   const {data,error}=await db.rpc("create_financial_budget_revision",{p_budget_id:current.id});
   if(error)throw error;
   setNotice(t.revisionCreated);await load();if(data)setSelected(data);
  }catch(e){setError(getDatabaseError(e,language));}finally{setSaving(false);}
 }
 async function cancelRevision(){
  if(!db||!current||!budgetAccess.can_manage||current.status!=="draft"||!current.revision_of)return;
  if(!window.confirm(t.cancelRevisionConfirm))return;
  setSaving(true);setError("");setNotice("");
  const parentId=current.revision_of;
  try{const {error}=await db.rpc("cancel_financial_budget_revision",{p_budget_id:current.id});if(error)throw error;setNotice(t.cancelledNote);await load();setSelected(parentId);}
  catch(e){setError(getDatabaseError(e,language));}finally{setSaving(false);}
 }
 async function closeBudget(){
  if(!db||!current||!budgetAccess.can_close||current.status!=="approved"||current.end_date>today)return;
  if(!window.confirm(t.closeConfirm))return;
  setSaving(true);setError("");setNotice("");
  try{const {error}=await db.rpc("close_financial_budget",{p_budget_id:current.id});if(error)throw error;setNotice(t.closedMsg);await load();}
  catch(e){setError(getDatabaseError(e,language));}finally{setSaving(false);}
 }
 function exportRows(){downloadExcelFile("budget-vs-actual.xls",[t.month,t.account,t.center,t.budgetAmount,t.actual,t.variance,t.variancePercent],rows.map(r=>[monthlyLabel(r.month_start),r.account_code+" · "+(ar?r.account_name_ar:r.account_name_en),r.cost_center_code||"—",Number(r.budget_amount),Number(r.actual_amount),Number(r.variance),r.variance_percent===null?"—":Number(r.variance_percent)]));}
 return <section>
  <div className="module-toolbar"><div><h3>{t.title}</h3><p>{t.subtitle}</p></div><div className="catalog-actions"><button className="catalog-button" onClick={exportRows} disabled={!rows.length}><FileSpreadsheet size={15}/>{t.export}</button><button className="catalog-button" onClick={()=>void load()}><RefreshCw size={15}/>{t.refresh}</button>{budgetAccess.can_manage&&<button className="catalog-button primary" onClick={()=>{setError("");setShow(true);}}><Plus size={15}/>{t.add}</button>}{current?.status==="approved"&&budgetAccess.can_manage&&!hasDraftRevision&&<button className="catalog-button" disabled={saving} onClick={()=>void createRevision()}>{t.revision}</button>}{current?.status==="approved"&&budgetAccess.can_close&&current.end_date<=today&&<button className="catalog-button" disabled={saving} onClick={()=>void closeBudget()}>{t.close}</button>}{current?.status==="draft"&&current.revision_of&&budgetAccess.can_manage&&<button className="catalog-button" disabled={saving} onClick={()=>void cancelRevision()}>{t.cancelRevision}</button>}</div></div>
  {error&&<div className="auth-message error" role="alert">{error}</div>}{notice&&<div className="auth-message success">{notice}</div>}
  <div className="panel catalog-table-panel"><div className="module-toolbar"><label>{t.budget}<select value={selected} onChange={e=>setSelected(e.target.value)}><option value="">— {t.search} —</option>{budgets.map(b=><option key={b.id} value={b.id}>{b.budget_code} · v{b.version_number} · {ar?b.name_ar:b.name_en}</option>)}</select></label>{current&&<span className={"status "+(current.status==="approved"?"status-completed":"status-open")}>{t.version} {current.version_number} · {t[current.status as keyof typeof t]||current.status}</span>}</div>{current&&<div className="invoice-print-actions"><DocumentAttachments entityType="financial_budget" entityId={current.id} language={language}/><CustomFieldsPanel entityType="financial_budget" entityId={current.id} language={language}/><CustomFieldsPanel entityType="financial_budget" entityId={current.id} language={language}/></div>}
   {!current?<div className="empty-state">{loading?"…":t.chooseBudget}</div>:<>
    <div className="catalog-summary"><article><span>{t.budgetAmount}</span><strong>{totals.budget.toLocaleString(ar?"ar-EG":"en-US",{style:"currency",currency})}</strong></article><article><span>{t.actual}</span><strong>{totals.actual.toLocaleString(ar?"ar-EG":"en-US",{style:"currency",currency})}</strong></article><article><span>{t.variance}</span><strong>{(totals.actual-totals.budget).toLocaleString(ar?"ar-EG":"en-US",{style:"currency",currency})}</strong></article></div>
    {current.status==="draft"&&budgetAccess.can_manage?<form className="panel" onSubmit={saveLine}><h4>{t.line}</h4><div className="catalog-form"><label>{t.account}<select value={line.account} onChange={e=>setLine(v=>({...v,account:e.target.value}))} required><option value="">—</option>{accounts.map(a=><option key={a.id} value={a.id}>{a.account_code} · {ar?a.name_ar:a.name_en}</option>)}</select></label><label>{t.center}<select value={line.center} onChange={e=>setLine(v=>({...v,center:e.target.value}))}><option value="">—</option>{centers.map(c=><option key={c.id} value={c.id}>{c.code} · {ar?c.name_ar:c.name_en||c.name_ar}</option>)}</select></label><label>{t.month}<input type="month" value={line.month} min={current.start_date.slice(0,7)} max={current.end_date.slice(0,7)} onChange={e=>setLine(v=>({...v,month:e.target.value}))} required/></label><label>{t.amount}<input type="number" min="0.01" step="0.01" value={line.amount} onChange={e=>setLine(v=>({...v,amount:e.target.value}))} required/></label></div><div className="catalog-form-actions"><button className="catalog-button primary" disabled={saving||!accounts.length}>{saving?"…":t.saveLine}</button></div></form>:<p className="notice">{current.status==="superseded"?t.supersededNote:current.status==="closed"?t.readOnly+" · "+t.closedDate+": "+(current.closed_at?new Date(current.closed_at).toLocaleDateString(ar?"ar-EG":"en-US"):"—"):current.status==="cancelled"?t.cancelledNote:t.readOnly}</p>}
    <p className="notice">{t.actualNote}</p>
    <div className="table-wrap"><table><thead><tr><th>{t.month}</th><th>{t.account}</th><th>{t.center}</th><th>{t.budgetAmount}</th><th>{t.actual}</th><th>{t.variance}</th><th>{t.variancePercent}</th></tr></thead><tbody>{rows.map(r=><tr key={r.budget_line_id}><td>{monthlyLabel(r.month_start)}</td><td>{r.account_code} · {ar?r.account_name_ar:r.account_name_en}</td><td>{r.cost_center_code||"—"}</td><td>{Number(r.budget_amount).toLocaleString(ar?"ar-EG":"en-US",{minimumFractionDigits:2})}</td><td>{Number(r.actual_amount).toLocaleString(ar?"ar-EG":"en-US",{minimumFractionDigits:2})}</td><td>{Number(r.variance).toLocaleString(ar?"ar-EG":"en-US",{minimumFractionDigits:2})}</td><td>{r.variance_percent===null?"—":Number(r.variance_percent).toFixed(2)+"%"}</td></tr>)}</tbody></table>{!rows.length&&<div className="empty-state">{t.empty}</div>}</div>
    {current.status==="draft"&&budgetAccess.can_approve&&<div className="catalog-form-actions"><button className="catalog-button primary" disabled={approving||!rows.length} onClick={()=>void approve()}><CheckCircle2 size={15}/>{approving?"…":t.approve}</button></div>}
   </>}
  </div>
  {show&&<div className="modal-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget)setShow(false);}}><div className="catalog-modal" role="dialog" aria-modal="true"><h3>{t.add}</h3><form onSubmit={createBudget}><div className="catalog-form"><label>{t.code}<input value={draft.code} onChange={e=>setDraft(v=>({...v,code:e.target.value}))} required/></label><label>{t.from}<input type="date" value={draft.from} onChange={e=>setDraft(v=>({...v,from:e.target.value}))} required/></label><label className="full">{t.nameAr}<input value={draft.nameAr} onChange={e=>setDraft(v=>({...v,nameAr:e.target.value}))} required/></label><label className="full">{t.nameEn}<input value={draft.nameEn} onChange={e=>setDraft(v=>({...v,nameEn:e.target.value}))} required/></label><label className="full">{t.to}<input type="date" value={draft.to} min={draft.from} onChange={e=>setDraft(v=>({...v,to:e.target.value}))} required/></label></div><div className="catalog-form-actions"><button type="button" className="catalog-button" onClick={()=>setShow(false)}>{t.cancel}</button><button className="catalog-button primary" disabled={saving}>{saving?"…":t.create}</button></div></form></div></div>}
 </section>;
}
