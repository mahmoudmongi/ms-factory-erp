import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Plus, CalendarClock, FileSpreadsheet } from "lucide-react";
import type { Language } from "../../i18n";
import { supabase } from "../../lib/supabase";
import { getErpScope, getDatabaseError, localDateString } from "../../lib/erp";
import { downloadExcelFile } from "../../lib/export";
import { shortDocumentNumber, formatDate, currencyLabel  } from "../../lib/format";
import { docStatusLabel } from "../../lib/labels";
import PlaceholderSelect from "../../components/PlaceholderSelect";
import DateInput from "../../components/DateInput";

type Account={id:string;account_code:string;name_ar:string;name_en:string;account_type:string;is_active:boolean;allow_posting:boolean};
type CostCenter={id:string;code:string;name_ar:string;name_en:string|null;is_active:boolean};
type Asset={id:string;asset_code:string;name_ar:string;name_en:string;acquisition_date:string;in_service_date:string;acquisition_cost:number;residual_value:number;useful_life_months:number;asset_account_id:string;accumulated_depreciation_account_id:string;depreciation_expense_account_id:string;cost_center_id:string|null;status:string};
type Depreciation={id:string;asset_id:string;period_start:string;depreciation_amount:number;journal_id:string};
const words={
 ar:{title:"الأصول الثابتة",subtitle:"سجل الأصول وجدول الإهلاك الخطي والترحيل المحاسبي",add:"إضافة أصل",refresh:"تحديث",export:"تصدير Excel",code:"كود الأصل",nameAr:"اسم الأصل بالعربية",nameEn:"اسم الأصل بالإنجليزية",acquired:"تاريخ الشراء",service:"تاريخ بدء الاستخدام",cost:"تكلفة الاقتناء",residual:"القيمة التخريدية",life:"العمر الإنتاجي (شهر)",assetAccount:"حساب الأصل",accumAccount:"مجمع الإهلاك",expenseAccount:"مصروف الإهلاك",costCenter:"مركز التكلفة",create:"حفظ الأصل",cancel:"إلغاء",month:"شهر الإهلاك",run:"ترحيل إهلاك الشهر",asset:"الأصل",monthly:"الإهلاك الشهري",accumulated:"مجمع الإهلاك",book:"صافي القيمة الدفترية",status:"الحالة",active:"نشط",suspended:"موقوف",fully_depreciated:"مستهلك بالكامل",disposed:"مستبعد",empty:"لا توجد أصول مسجلة.",required:"أكمل بيانات الأصل واختر الحسابات الثلاثة الصحيحة.",created:"تم تسجيل الأصل.",posted:"تم إنشاء وترحيل قيد الإهلاك.",noPermission:"لا تملك صلاحية إدارة الأصول الثابتة.",accountsMissing:"تأكد من وجود حساب أصل ومجمع إهلاك ومصروف إهلاك نشطة وتقبل الترحيل.",config:"اتصال قاعدة البيانات غير متاح.",accounting:"الحسابات",journal:"القيد",confirm:"سيتم ترحيل الإهلاك لكل أصل نشط لم يسبق ترحيله في الشهر المحدد. هل تريد المتابعة؟",noAssets:"لا توجد أصول نشطة مستحقة للإهلاك في هذا الشهر.",duplicate:"تم ترحيل إهلاك بعض الأصول بالفعل؛ سيتم تخطيها تلقائياً.",depreciation:"الإهلاك",acquisitionNote:"تسجيل الأصل هنا لا ينشئ قيد شراء؛ يجب تسجيل الاقتناء أولاً من فاتورة الشراء أو قيد اليومية.",search:"ابحث بكود الأصل أو اسمه…"},
 en:{title:"Fixed Assets",subtitle:"Asset register, straight-line depreciation schedule and journal posting",add:"Add Asset",refresh:"Refresh",export:"Export Excel",code:"Asset Code",nameAr:"Arabic Asset Name",nameEn:"English Asset Name",acquired:"Acquisition Date",service:"In-service Date",cost:"Acquisition Cost",residual:"Residual Value",life:"Useful Life (months)",assetAccount:"Asset Account",accumAccount:"Accumulated Depreciation",expenseAccount:"Depreciation Expense",costCenter:"Cost Center",create:"Save Asset",cancel:"Cancel",month:"Depreciation Month",run:"Post Monthly Depreciation",asset:"Asset",monthly:"Monthly Depreciation",accumulated:"Accumulated Depreciation",book:"Net Book Value",status:"Status",active:"Active",suspended:"Suspended",fully_depreciated:"Fully Depreciated",disposed:"Disposed",empty:"No fixed assets registered.",required:"Complete asset details and select the three valid posting accounts.",created:"Asset registered.",posted:"Depreciation journal created and posted.",noPermission:"You do not have permission to manage fixed assets.",accountsMissing:"Ensure active posting asset, accumulated depreciation and depreciation expense accounts exist.",config:"Database connection is unavailable.",accounting:"Accounting",journal:"Journal",confirm:"This will post depreciation for every active asset not yet depreciated in the selected month. Continue?",noAssets:"No active assets are due for depreciation in this month.",duplicate:"Previously posted assets will be skipped automatically.",depreciation:"Depreciation",acquisitionNote:"Registering an asset here does not post its purchase. Record the acquisition first through a purchase invoice or journal entry.",search:"Search asset code or name…"}
};
export default function FixedAssetsPage({language,canWrite=true}:{language:Language;canWrite?:boolean}){
 const ar=language==="ar",t=words[language],db=supabase as any;
 const [assets,setAssets]=useState<Asset[]>([]),[accounts,setAccounts]=useState<Account[]>([]),[centers,setCenters]=useState<CostCenter[]>([]),[depreciations,setDepreciations]=useState<Depreciation[]>([]);
 const [branchId,setBranchId]=useState(""),[organizationId,setOrganizationId]=useState(""),[currency,setCurrency]=useState("EGP");
 const [loading,setLoading]=useState(true),[saving,setSaving]=useState(false),[posting,setPosting]=useState(false),[show,setShow]=useState(false);
 const [error,setError]=useState(""),[notice,setNotice]=useState(""),[query,setQuery]=useState("");
 const [month,setMonth]=useState(localDateString(new Date(new Date().getFullYear(),new Date().getMonth()-1,1)).slice(0,7));
 const [draft,setDraft]=useState({code:"",nameAr:"",nameEn:"",acquired:localDateString(),service:localDateString(),cost:"",residual:"0",life:"60",assetAccount:"",accumAccount:"",expenseAccount:"",costCenter:""});
 async function load(){
  if(!db){setError(t.config);setLoading(false);return;}
  setLoading(true);setError("");
  try{
   const scope=await getErpScope();setOrganizationId(scope.organizationId);setBranchId(scope.branchId);
   const [org,a,c,fa,d]=await Promise.all([
    db.from("organizations").select("base_currency").eq("id",scope.organizationId).single(),
    db.from("chart_of_accounts").select("id,account_code,name_ar,name_en,account_type,is_active,allow_posting").eq("organization_id",scope.organizationId).eq("is_active",true).eq("allow_posting",true).order("account_code"),
    db.from("cost_centers").select("id,code,name_ar,name_en,is_active").eq("branch_id",scope.branchId).eq("is_active",true).order("code"),
    db.from("fixed_assets").select("id,asset_code,name_ar,name_en,acquisition_date,in_service_date,acquisition_cost,residual_value,useful_life_months,asset_account_id,accumulated_depreciation_account_id,depreciation_expense_account_id,cost_center_id,status").eq("branch_id",scope.branchId).order("acquisition_date",{ascending:false}),
    db.from("fixed_asset_depreciations").select("id,asset_id,period_start,depreciation_amount,journal_id").eq("branch_id",scope.branchId).order("period_start",{ascending:false})
   ]);
   for(const x of [org,a,c,fa,d])if(x.error)throw x.error;
   setCurrency(org.data.base_currency||"EGP");setAccounts(a.data||[]);setCenters(c.data||[]);setAssets(fa.data||[]);setDepreciations(d.data||[]);
   setDraft(v=>({...v,assetAccount:v.assetAccount||(a.data||[]).find((x:Account)=>x.account_type==="asset")?.id||"",expenseAccount:v.expenseAccount||(a.data||[]).find((x:Account)=>x.account_type==="expense")?.id||""}));
  }catch(e){setError(getDatabaseError(e,language));}finally{setLoading(false);}
 }
 useEffect(()=>{void load();},[language]);
 const totals=useMemo(()=>{const m=new Map<string,number>();for(const d of depreciations)m.set(d.asset_id,(m.get(d.asset_id)||0)+Number(d.depreciation_amount));return m;},[depreciations]);
 const filtered=assets.filter(a=>[a.asset_code,shortDocumentNumber(a.asset_code),a.name_ar,a.name_en].some(v=>v.toLowerCase().includes(query.toLowerCase())));
 async function save(e:FormEvent<HTMLFormElement>){
  e.preventDefault();if(!db||!canWrite)return;
  const cost=Number(draft.cost),residual=Number(draft.residual),life=Number(draft.life);
  if(!draft.code.trim()||!draft.nameAr.trim()||!draft.nameEn.trim()||!draft.acquired||!draft.service||draft.service<draft.acquired||!Number.isFinite(cost)||cost<=0||!Number.isFinite(residual)||residual<0||residual>=cost||!Number.isInteger(life)||life<=0||!draft.assetAccount||!draft.accumAccount||!draft.expenseAccount||draft.assetAccount===draft.accumAccount||draft.assetAccount===draft.expenseAccount||draft.accumAccount===draft.expenseAccount){setError(t.required);return;}
  setSaving(true);setError("");setNotice("");
  try{
   const {error}=await db.rpc("create_fixed_asset",{p_organization_id:organizationId,p_branch_id:branchId,p_asset_code:draft.code.trim(),p_name_ar:draft.nameAr.trim(),p_name_en:draft.nameEn.trim(),p_acquisition_date:draft.acquired,p_in_service_date:draft.service,p_acquisition_cost:cost,p_residual_value:residual,p_useful_life_months:life,p_asset_account_id:draft.assetAccount,p_accumulated_depreciation_account_id:draft.accumAccount,p_depreciation_expense_account_id:draft.expenseAccount,p_cost_center_id:draft.costCenter||null});
   if(error)throw error;
   setShow(false);setNotice(t.created);setDraft(v=>({...v,code:"",nameAr:"",nameEn:"",cost:"",residual:"0"}));await load();
  }catch(e){setError(getDatabaseError(e,language));}finally{setSaving(false);}
 }
 async function runDepreciation(){
  if(!db||!canWrite||!month||!branchId)return;
  if(!window.confirm(t.confirm))return;
  setPosting(true);setError("");setNotice("");
  try{
   const {data,error}=await db.rpc("post_fixed_asset_depreciation_batch",{p_branch_id:branchId,p_period_start:month+"-01"});
   if(error)throw error;
   setNotice(Number(data)>0?t.posted+(Number(data)<assets.filter(a=>a.status==="active"&&a.in_service_date.slice(0,7)<=month).length?" "+t.duplicate:""):t.noAssets);
   await load();
  }catch(e){setError(getDatabaseError(e,language));}finally{setPosting(false);}
 }
 function exportRows(){downloadExcelFile("fixed-assets.xls",[t.code,t.asset,t.acquired,t.service,t.cost,t.residual,t.life,t.accumulated,t.book,t.status],filtered.map(a=>[shortDocumentNumber(a.asset_code),ar?a.name_ar:a.name_en,formatDate(a.acquisition_date),formatDate(a.in_service_date),Number(a.acquisition_cost),Number(a.residual_value),a.useful_life_months,Number(totals.get(a.id)||0),Math.max(Number(a.residual_value),Number(a.acquisition_cost)-Number(totals.get(a.id)||0)),(t[a.status as keyof typeof t]||docStatusLabel(a.status,ar))]));}
 return <section>
  <div className="module-toolbar"><div><h3>{t.title}</h3><p>{t.subtitle}</p></div><div className="catalog-actions"><button className="catalog-button export-excel-button" onClick={exportRows}><FileSpreadsheet size={15}/>{t.export}</button>{canWrite&&<button className="catalog-button primary" onClick={()=>{setError("");setShow(true);}}><Plus size={15}/>{t.add}</button>}</div></div>
  <p className="notice">{t.acquisitionNote}</p>{error&&<div className="auth-message error" role="alert">{error}</div>}{notice&&<div className="auth-message success">{notice}</div>}
  <div className="catalog-summary"><article><span>{t.title}</span><strong>{assets.length}</strong></article><article><span>{t.cost}</span><strong>{assets.reduce((s,a)=>s+Number(a.acquisition_cost),0).toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:2})+" "+currencyLabel(currency,ar)}</strong></article><article><span>{t.accumulated}</span><strong>{depreciations.reduce((s,d)=>s+Number(d.depreciation_amount),0).toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:2})+" "+currencyLabel(currency,ar)}</strong></article></div>
  <div className="panel catalog-table-panel"><div className="module-toolbar"><input className="catalog-search" value={query} onChange={e=>setQuery(e.target.value)} placeholder={t.search}/><div className="catalog-actions"><label>{t.month}<input type="month" value={month} onChange={e=>setMonth(e.target.value)}/></label><button className="catalog-button primary" disabled={!canWrite||posting||!assets.some(a=>a.status==="active")} onClick={()=>void runDepreciation()}><CalendarClock size={15}/>{posting?"…":t.run}</button></div></div>
   <div className="table-wrap"><table><thead><tr><th>{t.code}</th><th>{t.asset}</th><th>{t.acquired}</th><th>{t.cost}</th><th>{t.monthly}</th><th>{t.accumulated}</th><th>{t.book}</th><th>{t.status}</th></tr></thead><tbody>{filtered.map(a=>{const accum=Number(totals.get(a.id)||0),monthly=Math.min(Math.round(((Number(a.acquisition_cost)-Number(a.residual_value))/a.useful_life_months)*100)/100,Math.max(0,Number(a.acquisition_cost)-Number(a.residual_value)-accum));return <tr key={a.id}><td className="document-number">{shortDocumentNumber(a.asset_code)}</td><td>{ar?a.name_ar:a.name_en}</td><td>{formatDate(a.acquisition_date)}</td><td>{Number(a.acquisition_cost).toLocaleString("en-US",{minimumFractionDigits:2})}</td><td>{monthly.toLocaleString("en-US",{minimumFractionDigits:2})}</td><td>{accum.toLocaleString("en-US",{minimumFractionDigits:2})}</td><td>{Math.max(Number(a.residual_value),Number(a.acquisition_cost)-accum).toLocaleString("en-US",{minimumFractionDigits:2})}</td><td><span className={"status "+(a.status==="active"?"status-completed":"status-open")}>{(t[a.status as keyof typeof t]||docStatusLabel(a.status,ar))}</span></td></tr>})}</tbody><tfoot><tr><th>{ar?"الإجمالي":"Total"}: {filtered.length}</th><th/><th/><th>{filtered.reduce((s,a)=>s+Number(a.acquisition_cost||0),0).toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:2})}</th><th>{filtered.reduce((s,a)=>{const accum=Number(totals.get(a.id)||0);return s+Math.min(Math.round(((Number(a.acquisition_cost)-Number(a.residual_value))/a.useful_life_months)*100)/100,Math.max(0,Number(a.acquisition_cost)-Number(a.residual_value)-accum));},0).toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:2})}</th><th>{filtered.reduce((s,a)=>s+Number(totals.get(a.id)||0),0).toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:2})}</th><th>{filtered.reduce((s,a)=>s+Math.max(Number(a.residual_value||0),Number(a.acquisition_cost||0)-Number(totals.get(a.id)||0)),0).toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:2})}</th><th/></tr></tfoot></table>{!filtered.length&&<div className="empty-state">{loading?"…":t.empty}</div>}</div>
  </div>
  {show&&<div className="modal-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget)setShow(false);}}><div className="catalog-modal" role="dialog" aria-modal="true"><h3>{t.add}</h3><form onSubmit={save}><div className="catalog-form">
   <label>{t.code}<input value={draft.code} onChange={e=>setDraft(v=>({...v,code:e.target.value}))} required/></label><label>{t.acquired}<DateInput type="date" value={draft.acquired} onChange={e=>setDraft(v=>({...v,acquired:e.target.value}))} required/></label>
   <label className="full">{t.nameAr}<input value={draft.nameAr} onChange={e=>setDraft(v=>({...v,nameAr:e.target.value}))} required/></label><label className="full">{t.nameEn}<input value={draft.nameEn} onChange={e=>setDraft(v=>({...v,nameEn:e.target.value}))} required/></label>
   <label>{t.service}<DateInput type="date" value={draft.service} onChange={e=>setDraft(v=>({...v,service:e.target.value}))} required/></label><label>{t.cost}<input type="number" min="0.01" step="0.01" value={draft.cost} onChange={e=>setDraft(v=>({...v,cost:e.target.value}))} required/></label>
   <label>{t.residual}<input type="number" min="0" step="0.01" value={draft.residual} onChange={e=>setDraft(v=>({...v,residual:e.target.value}))} required/></label><label>{t.life}<input type="number" min="1" step="1" value={draft.life} onChange={e=>setDraft(v=>({...v,life:e.target.value}))} required/></label>
   <label>{t.assetAccount}<PlaceholderSelect value={draft.assetAccount} required hint={ar?"اختر الحساب":"Select account"} onChange={e=>setDraft(v=>({...v,assetAccount:e.target.value}))}>{accounts.filter(a=>a.account_type==="asset").map(a=><option key={a.id} value={a.id}>{a.account_code} · {ar?a.name_ar:a.name_en}</option>)}</PlaceholderSelect></label>
   <label>{t.accumAccount}<PlaceholderSelect value={draft.accumAccount} required hint={ar?"اختر الحساب":"Select account"} onChange={e=>setDraft(v=>({...v,accumAccount:e.target.value}))}>{accounts.filter(a=>a.account_type==="asset").map(a=><option key={a.id} value={a.id}>{a.account_code} · {ar?a.name_ar:a.name_en}</option>)}</PlaceholderSelect></label>
   <label>{t.expenseAccount}<PlaceholderSelect value={draft.expenseAccount} required hint={ar?"اختر الحساب":"Select account"} onChange={e=>setDraft(v=>({...v,expenseAccount:e.target.value}))}>{accounts.filter(a=>a.account_type==="expense").map(a=><option key={a.id} value={a.id}>{a.account_code} · {ar?a.name_ar:a.name_en}</option>)}</PlaceholderSelect></label>
   <label>{t.costCenter}<PlaceholderSelect value={draft.costCenter} hint={ar?"بدون مركز تكلفة":"No cost center"} onChange={e=>setDraft(v=>({...v,costCenter:e.target.value}))}>{centers.map(c=><option key={c.id} value={c.id}>{c.code} · {ar?c.name_ar:c.name_en||c.name_ar}</option>)}</PlaceholderSelect></label>
  </div><div className="catalog-form-actions"><button type="button" className="catalog-button" onClick={()=>setShow(false)}>{t.cancel}</button><button className="catalog-button primary" disabled={saving||!canWrite||!accounts.some(a=>a.account_type==="asset")||!accounts.some(a=>a.account_type==="expense")}>{saving?"…":t.create}</button></div></form></div></div>}
 </section>;
}
