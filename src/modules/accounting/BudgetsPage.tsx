import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Plus, CheckCircle2, FileSpreadsheet, Lock, XCircle, Eye, GitBranch } from "lucide-react";
import type { Language } from "../../i18n";
import { supabase } from "../../lib/supabase";
import { financialReports } from "../../lib/financialReports";
import { getErpScope, getDatabaseError, localDateString } from "../../lib/erp";
import { downloadExcelFile } from "../../lib/export";
import { formatDate, currencyLabel } from "../../lib/format";
import PlaceholderSelect from "../../components/PlaceholderSelect";
import ConfirmDialog from "../../components/ConfirmDialog";

type Account={id:string;account_code:string;name_ar:string;name_en:string;account_type:string};
type CostCenter={id:string;code:string;name_ar:string;name_en:string|null};
type Budget={id:string;budget_code:string;name_ar:string;name_en:string;start_date:string;end_date:string;status:string;version_number:number;revision_of:string|null};
type ActualRow={budget_line_id:string;month_start:string;account_code:string;account_name_ar:string;account_name_en:string;cost_center_code:string|null;cost_center_name_ar:string|null;cost_center_name_en:string|null;budget_amount:number;actual_amount:number;variance:number;variance_percent:number|null};

const words={
 ar:{title:"الموازنات التقديرية",subtitle:"موازنات شهرية بحسب الحساب ومركز التكلفة ومقارنة المخطط بالفعلي",add:"موازنة جديدة",export:"تصدير Excel",code:"كود الموازنة",name:"الموازنة",nameAr:"الاسم بالعربية",nameEn:"الاسم بالإنجليزية",period:"الفترة",fromMonth:"من شهر",toMonth:"إلى شهر",version:"الإصدار",status:"الحالة",actions:"الإجراءات",view:"عرض",month:"الشهر",account:"الحساب",costCenter:"مركز التكلفة",budgetAmt:"المخطط",actualAmt:"الفعلي",variance:"الانحراف",variancePct:"نسبة الانحراف %",create:"حفظ الموازنة",cancel:"إلغاء",empty:"لا توجد موازنات مسجلة.",noSelection:"اختر موازنة لعرض مقارنة المخطط بالفعلي.",draft:"مسودة",approved:"معتمدة",closed:"مغلقة",superseded:"مستبدَلة",cancelled:"ملغاة",approve:"اعتماد",makeRevision:"إصدار تعديل",cancelRevision:"إلغاء التعديل",closeBudget:"إغلاق الموازنة",addLine:"إضافة/تعديل سطر مخطط",amount:"المبلغ المخطط",saveLine:"حفظ السطر",lineHint:"حفظ سطر بنفس الحساب والشهر ومركز التكلفة يستبدل مبلغه المخطط.",withoutCenter:"بدون مركز تكلفة",created:"تم إنشاء الموازنة.",lineSaved:"تم حفظ سطر الموازنة.",approvedMsg:"تم اعتماد الموازنة.",revisionMsg:"تم إنشاء مسودة تعديل للموازنة.",cancelledMsg:"تم إلغاء مسودة التعديل.",closedMsg:"تم إغلاق الموازنة.",required:"أكمل الحقول المطلوبة (شهور كاملة ومبالغ موجبة).",confirmApprove:"اعتماد هذه الموازنة سيمنع تعديل سطورها. متابعة؟",confirmClose:"إغلاق موازنة معتمدة بعد انتهاء فترتها؟",confirmCancelRevision:"إلغاء مسودة التعديل الحالية؟",revOf:"تعديل على",totalBudget:"إجمالي المخطط",totalActual:"إجمالي الفعلي",totalVariance:"إجمالي الانحراف"},
 en:{title:"Financial Budgets",subtitle:"Monthly budgets by account and cost center with budget-vs-actual comparison",add:"New Budget",export:"Export Excel",code:"Budget Code",name:"Budget",nameAr:"Arabic Name",nameEn:"English Name",period:"Period",fromMonth:"From Month",toMonth:"To Month",version:"Version",status:"Status",actions:"Actions",view:"View",month:"Month",account:"Account",costCenter:"Cost Center",budgetAmt:"Budget",actualAmt:"Actual",variance:"Variance",variancePct:"Variance %",create:"Save Budget",cancel:"Cancel",empty:"No budgets recorded.",noSelection:"Select a budget to view budget vs actual.",draft:"Draft",approved:"Approved",closed:"Closed",superseded:"Superseded",cancelled:"Cancelled",approve:"Approve",makeRevision:"New Revision",cancelRevision:"Cancel Revision",closeBudget:"Close Budget",addLine:"Add/Edit Budget Line",amount:"Budget Amount",saveLine:"Save Line",lineHint:"Saving a line with the same account, month and cost center overwrites its budget amount.",withoutCenter:"No cost center",created:"Budget created.",lineSaved:"Budget line saved.",approvedMsg:"Budget approved.",revisionMsg:"Draft revision created.",cancelledMsg:"Draft revision cancelled.",closedMsg:"Budget closed.",required:"Complete the required fields (whole months, positive amounts).",confirmApprove:"Approving locks this budget lines from editing. Continue?",confirmClose:"Close this approved budget after its period has ended?",confirmCancelRevision:"Cancel the current draft revision?",revOf:"Revision of",totalBudget:"Total Budget",totalActual:"Total Actual",totalVariance:"Total Variance"}
};

function monthStart(month:string){return month+"-01";}
function monthEnd(month:string){const parts=month.split("-").map(Number);return localDateString(new Date(parts[0],parts[1],0));}
function fmt(value:number){return Number(value||0).toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1});}

export default function BudgetsPage({language,canWrite=false}:{language:Language;canWrite?:boolean}){
 const ar=language==="ar",t=words[language],db=supabase as any;
 const [budgets,setBudgets]=useState<Budget[]>([]),[accounts,setAccounts]=useState<Account[]>([]),[centers,setCenters]=useState<CostCenter[]>([]);
 const [branchId,setBranchId]=useState(""),[organizationId,setOrganizationId]=useState(""),[currency,setCurrency]=useState("EGP");
 const [selectedId,setSelectedId]=useState(""),[actuals,setActuals]=useState<ActualRow[]>([]);
 const [totals,setTotals]=useState({budget:0,actual:0,variance:0});
 const [loading,setLoading]=useState(true),[saving,setSaving]=useState(false),[busy,setBusy]=useState("");
 const [error,setError]=useState(""),[notice,setNotice]=useState("");
 const [createOpen,setCreateOpen]=useState(false),[lineOpen,setLineOpen]=useState(false);
 const [pendingConfirm,setPendingConfirm]=useState<{key:string;message:string;action:()=>Promise<any>;success:string}|null>(null);
 const thisMonth=localDateString().slice(0,7);
 const [createDraft,setCreateDraft]=useState({code:"",nameAr:"",nameEn:"",fromMonth:thisMonth,toMonth:localDateString(new Date(new Date().getFullYear(),11,31)).slice(0,7)});
 const [lineDraft,setLineDraft]=useState({accountId:"",costCenterId:"",month:thisMonth,amount:""});

 const loadActuals=useCallback(async(id:string)=>{
   if(!db||!id){setActuals([]);setTotals({budget:0,actual:0,variance:0});return;}
   const {data,error:rpcError}=await financialReports.budgetDisplay(id);
   if(rpcError)throw rpcError;
   const display:any=data?.[0]||{};setActuals((display.rows||[]) as ActualRow[]);setTotals({budget:Number(display.metrics?.budget||0),actual:Number(display.metrics?.actual||0),variance:Number(display.metrics?.variance||0)});
 },[db]);

 const load=useCallback(async(keepSelection=true)=>{
   if(!db){setLoading(false);return;}
   setLoading(true);setError("");
   try{
    const scope=await getErpScope();setOrganizationId(scope.organizationId);setBranchId(scope.branchId);
    const [org,b,a,c]=await Promise.all([
     db.from("organizations").select("base_currency").eq("id",scope.organizationId).single(),
     db.from("financial_budgets").select("id,budget_code,name_ar,name_en,start_date,end_date,status,version_number,revision_of").eq("branch_id",scope.branchId).order("start_date",{ascending:false}).order("version_number",{ascending:false}),
     db.from("chart_of_accounts").select("id,account_code,name_ar,name_en,account_type").eq("organization_id",scope.organizationId).eq("is_active",true).eq("allow_posting",true).in("account_type",["revenue","expense","cost_of_sales"]).order("account_code"),
     db.from("cost_centers").select("id,code,name_ar,name_en").eq("branch_id",scope.branchId).eq("is_active",true).order("code")
    ]);
    for(const x of [org,b,a,c])if(x.error)throw x.error;
    setCurrency(org.data.base_currency||"EGP");setAccounts(a.data||[]);setCenters(c.data||[]);
    const rows=(b.data||[]) as Budget[];setBudgets(rows);
    const nextSelected=keepSelection&&selectedId&&rows.some(x=>x.id===selectedId)?selectedId:(rows.find(x=>x.status==="approved")?.id||rows[0]?.id||"");
    setSelectedId(nextSelected);
    await loadActuals(nextSelected);
   }catch(e){setError(getDatabaseError(e,language));}finally{setLoading(false);}
 },[db,language,loadActuals,selectedId]);

 useEffect(()=>{void load(false);},[language]); // eslint-disable-line react-hooks/exhaustive-deps

 const selected=budgets.find(b=>b.id===selectedId)||null;
 const totalVariance=totals.variance;

 async function selectBudget(id:string){
   setSelectedId(id);setError("");
   try{await loadActuals(id);}catch(e){setError(getDatabaseError(e,language));}
 }

 async function createBudget(e:FormEvent<HTMLFormElement>){
   e.preventDefault();if(!db||!canWrite)return;
   if(!createDraft.code.trim()||!createDraft.nameAr.trim()||!createDraft.nameEn.trim()||!createDraft.fromMonth||!createDraft.toMonth||createDraft.toMonth<createDraft.fromMonth){setError(t.required);return;}
   setSaving(true);setError("");setNotice("");
   try{
    const {data,error:rpcError}=await db.rpc("create_financial_budget",{p_organization_id:organizationId,p_branch_id:branchId,p_budget_code:createDraft.code.trim(),p_name_ar:createDraft.nameAr.trim(),p_name_en:createDraft.nameEn.trim(),p_start_date:monthStart(createDraft.fromMonth),p_end_date:monthEnd(createDraft.toMonth)});
    if(rpcError)throw rpcError;
    setCreateOpen(false);setCreateDraft(v=>({...v,code:"",nameAr:"",nameEn:""}));setNotice(t.created);
    await load(false);if(data)setSelectedId(String(data));
   }catch(e){setError(getDatabaseError(e,language));}finally{setSaving(false);}
 }

 async function saveLine(e:FormEvent<HTMLFormElement>){
   e.preventDefault();if(!db||!canWrite||!selected)return;
   const amount=Number(lineDraft.amount);
   if(!lineDraft.accountId||!lineDraft.month||!Number.isFinite(amount)||amount<=0){setError(t.required);return;}
   setSaving(true);setError("");setNotice("");
   try{
    const {error:rpcError}=await db.rpc("save_financial_budget_line",{p_budget_id:selected.id,p_account_id:lineDraft.accountId,p_cost_center_id:lineDraft.costCenterId||null,p_month_start:monthStart(lineDraft.month),p_budget_amount:amount});
    if(rpcError)throw rpcError;
    setLineOpen(false);setNotice(t.lineSaved);await loadActuals(selected.id);
   }catch(e){setError(getDatabaseError(e,language));}finally{setSaving(false);}
 }

 async function executeAction(key:string,action:()=>Promise<any>,success:string){
   setBusy(key);setError("");setNotice("");
   try{const result=await action();setNotice(success);await load();return result;}
   catch(e){setError(getDatabaseError(e,language));}finally{setBusy("");}
 }
 async function runAction(key:string,confirm:string,action:()=>Promise<any>,success:string){
   if(!db||!canWrite)return;
   if(confirm){setPendingConfirm({key,message:confirm,action,success});return;}
   await executeAction(key,action,success);
 }

 function statusLabel(status:string){return (t as Record<string,string>)[status]||status;}
 function exportActuals(){downloadExcelFile("budget-vs-actual.xls",[t.month,t.account,t.costCenter,t.budgetAmt,t.actualAmt,t.variance,t.variancePct],actuals.map(r=>[formatDate(r.month_start),`${r.account_code} · ${ar?r.account_name_ar:r.account_name_en||r.account_name_ar}`,r.cost_center_code||"—",Number(r.budget_amount),Number(r.actual_amount),Number(r.variance),r.variance_percent==null?"":Number(r.variance_percent)]));}

 return <section>
  <div className="module-toolbar"><div><h3>{t.title}</h3><p>{t.subtitle}</p></div><div className="catalog-actions"><button type="button" className="catalog-button export-excel-button" disabled={!actuals.length} onClick={exportActuals}><FileSpreadsheet size={15}/>{t.export}</button>{canWrite&&<button type="button" className="catalog-button primary" onClick={()=>{setError("");setCreateOpen(true);}}><Plus size={15}/>{t.add}</button>}</div></div>
  {error&&<div className="auth-message error" role="alert">{error}</div>}{notice&&<div className="auth-message success">{notice}</div>}
  <div className="panel catalog-table-panel"><div className="table-wrap"><table>
   <thead><tr><th>{t.code}</th><th>{t.name}</th><th>{t.period}</th><th>{t.version}</th><th>{t.status}</th><th>{t.actions}</th></tr></thead>
   <tbody>{budgets.map(b=><tr key={b.id} className={b.id===selectedId?"selected-row":""}>
    <td className="document-number">{b.budget_code}</td>
    <td>{ar?b.name_ar:b.name_en}{b.revision_of&&<div className="caption">{t.revOf} v{(budgets.find(x=>x.id===b.revision_of)?.version_number??"—")}</div>}</td>
    <td>{formatDate(b.start_date)} — {formatDate(b.end_date)}</td>
    <td>v{b.version_number}</td>
    <td><span className={"status "+(b.status==="approved"?"status-completed":"status-open")}>{statusLabel(b.status)}</span></td>
    <td><div className="catalog-actions">
     <button type="button" className="catalog-button" disabled={busy!==""} onClick={()=>void selectBudget(b.id)}><Eye size={15}/>{t.view}</button>
     {canWrite&&b.status==="draft"&&<button type="button" className="catalog-button primary" disabled={busy!==""} onClick={()=>void runAction("approve:"+b.id,t.confirmApprove,async()=>{const {error:rpcError}=await db.rpc("approve_financial_budget",{p_budget_id:b.id});if(rpcError)throw rpcError;},t.approvedMsg)}><CheckCircle2 size={15}/>{busy==="approve:"+b.id?"…":t.approve}</button>}
     {canWrite&&b.status==="approved"&&<button type="button" className="catalog-button" disabled={busy!==""} onClick={()=>void runAction("revision:"+b.id,"",async()=>{const {data,error:rpcError}=await db.rpc("create_financial_budget_revision",{p_budget_id:b.id});if(rpcError)throw rpcError;setSelectedId(String(data));return data;},t.revisionMsg)}><GitBranch size={15}/>{busy==="revision:"+b.id?"…":t.makeRevision}</button>}
     {canWrite&&b.status==="draft"&&b.revision_of&&<button type="button" className="catalog-button" disabled={busy!==""} onClick={()=>void runAction("cancelrev:"+b.id,t.confirmCancelRevision,async()=>{const {error:rpcError}=await db.rpc("cancel_financial_budget_revision",{p_budget_id:b.id});if(rpcError)throw rpcError;},t.cancelledMsg)}><XCircle size={15}/>{busy==="cancelrev:"+b.id?"…":t.cancelRevision}</button>}
     {canWrite&&b.status==="approved"&&b.end_date<=localDateString()&&<button type="button" className="catalog-button" disabled={busy!==""} onClick={()=>void runAction("close:"+b.id,t.confirmClose,async()=>{const {error:rpcError}=await db.rpc("close_financial_budget",{p_budget_id:b.id});if(rpcError)throw rpcError;},t.closedMsg)}><Lock size={15}/>{busy==="close:"+b.id?"…":t.closeBudget}</button>}
    </div></td></tr>)}</tbody>
  </table>{loading?<div className="empty-state">…</div>:!budgets.length&&<div className="empty-state">{t.empty}</div>}</div></div>

  {selected?<>
   <div className="module-toolbar"><div><h3>{selected.budget_code} · {ar?selected.name_ar:selected.name_en}</h3><p>{formatDate(selected.start_date)} — {formatDate(selected.end_date)} · {statusLabel(selected.status)}</p></div>
   <div className="catalog-actions">{canWrite&&selected.status==="draft"&&<button type="button" className="catalog-button primary" onClick={()=>{setError("");setLineDraft({accountId:accounts.find(a=>a.account_type!=="revenue")?.id||accounts[0]?.id||"",costCenterId:"",month:selected.start_date.slice(0,7),amount:""});setLineOpen(true);}}><Plus size={15}/>{t.addLine}</button>}</div></div>
   <div className="catalog-summary">
    <article><span>{t.totalBudget}</span><strong className={(totals.budget<0?"negative-value":"")}>{fmt(totals.budget)}{"\u00A0"}{currencyLabel(currency,ar)}</strong></article>
    <article><span>{t.totalActual}</span><strong className={(totals.actual<0?"negative-value":"")}>{fmt(totals.actual)}{"\u00A0"}{currencyLabel(currency,ar)}</strong></article>
    <article><span>{t.totalVariance}</span><strong className={(totalVariance<0?"negative-value":"")}>{fmt(totalVariance)}{"\u00A0"}{currencyLabel(currency,ar)}</strong></article>
   </div>
   <div className="panel catalog-table-panel"><div className="table-wrap"><table>
    <thead><tr><th>{t.month}</th><th>{t.account}</th><th>{t.costCenter}</th><th>{t.budgetAmt}</th><th>{t.actualAmt}</th><th>{t.variance}</th><th>{t.variancePct}</th></tr></thead>
    <tbody>{actuals.map(r=><tr key={r.budget_line_id}>
     <td>{formatDate(r.month_start)}</td>
     <td><span className="document-number">{r.account_code}</span> · {ar?r.account_name_ar:r.account_name_en||r.account_name_ar}</td>
     <td>{r.cost_center_code?`${r.cost_center_code} · ${ar?r.cost_center_name_ar:r.cost_center_name_en||r.cost_center_name_ar}`:"—"}</td>
     <td className={(Number(r.budget_amount)<0?"negative-value":"")}>{fmt(Number(r.budget_amount))}</td>
     <td className={(Number(r.actual_amount)<0?"negative-value":"")}>{fmt(Number(r.actual_amount))}</td>
     <td className={(Number(r.variance)<0?"negative-value":"")}>{fmt(Number(r.variance))}</td>
     <td className={(Number(r.variance_percent||0)<0?"negative-value":"")}>{r.variance_percent==null?"—":fmt(Number(r.variance_percent))+"%"}</td>
    </tr>)}</tbody>
    <tfoot><tr><th colSpan={3}>{ar?"الإجمالي":"Total"}: {actuals.length}</th><th>{fmt(totals.budget)}</th><th>{fmt(totals.actual)}</th><th>{fmt(totalVariance)}</th><th/></tr></tfoot>
   </table>{!actuals.length&&<div className="empty-state">{t.empty}</div>}</div></div>
  </>:<p className="notice">{t.noSelection}</p>}

  {createOpen&&<div className="modal-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget)setCreateOpen(false);}}><div className="catalog-modal" role="dialog" aria-modal="true"><h3>{t.add}</h3><form onSubmit={createBudget}><div className="catalog-form">
   <label>{t.code}<input value={createDraft.code} onChange={e=>setCreateDraft(v=>({...v,code:e.target.value}))} required/></label>
   <label>{t.fromMonth}<input type="month" value={createDraft.fromMonth} onChange={e=>setCreateDraft(v=>({...v,fromMonth:e.target.value}))} required/></label>
   <label className="full">{t.nameAr}<input value={createDraft.nameAr} onChange={e=>setCreateDraft(v=>({...v,nameAr:e.target.value}))} required/></label>
   <label className="full">{t.nameEn}<input value={createDraft.nameEn} onChange={e=>setCreateDraft(v=>({...v,nameEn:e.target.value}))} required/></label>
   <label>{t.toMonth}<input type="month" value={createDraft.toMonth} onChange={e=>setCreateDraft(v=>({...v,toMonth:e.target.value}))} required/></label>
  </div><div className="catalog-form-actions"><button type="button" className="catalog-button" onClick={()=>setCreateOpen(false)}>{t.cancel}</button><button className="catalog-button primary" disabled={saving||!canWrite}>{saving?"…":t.create}</button></div></form></div></div>}

  {lineOpen&&selected&&<div className="modal-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget)setLineOpen(false);}}><div className="catalog-modal" role="dialog" aria-modal="true"><h3>{t.addLine}</h3><form onSubmit={saveLine}><div className="catalog-form">
   <label>{t.month}<input type="month" min={selected.start_date.slice(0,7)} max={selected.end_date.slice(0,7)} value={lineDraft.month} onChange={e=>setLineDraft(v=>({...v,month:e.target.value}))} required/></label>
   <label>{t.amount}<input type="number" min="0.01" step="0.01" value={lineDraft.amount} onChange={e=>setLineDraft(v=>({...v,amount:e.target.value}))} required/></label>
   <label className="full">{t.account}<PlaceholderSelect value={lineDraft.accountId} required hint={ar?"اختر الحساب":"Select account"} onChange={e=>setLineDraft(v=>({...v,accountId:e.target.value}))}>{accounts.map(a=><option key={a.id} value={a.id}>{a.account_code} · {ar?a.name_ar:a.name_en}</option>)}</PlaceholderSelect></label>
   <label className="full">{t.costCenter}<PlaceholderSelect value={lineDraft.costCenterId} hint={t.withoutCenter} onChange={e=>setLineDraft(v=>({...v,costCenterId:e.target.value}))}>{centers.map(c=><option key={c.id} value={c.id}>{c.code} · {ar?c.name_ar:c.name_en||c.name_ar}</option>)}</PlaceholderSelect></label>
   <p className="notice full">{t.lineHint}</p>
  </div><div className="catalog-form-actions"><button type="button" className="catalog-button" onClick={()=>setLineOpen(false)}>{t.cancel}</button><button className="catalog-button primary" disabled={saving||!canWrite||!accounts.length}>{saving?"…":t.saveLine}</button></div></form></div></div>}
  <ConfirmDialog open={!!pendingConfirm} title={ar?"تأكيد الإجراء":"Confirm action"} message={pendingConfirm?.message} confirmLabel={ar?"متابعة":"Continue"} cancelLabel={t.cancel} onCancel={()=>setPendingConfirm(null)} onConfirm={()=>{const pending=pendingConfirm;setPendingConfirm(null);if(pending)void executeAction(pending.key,pending.action,pending.success);}}/>
 </section>;
}
