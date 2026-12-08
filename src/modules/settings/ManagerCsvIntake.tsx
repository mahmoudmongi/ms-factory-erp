import { useEffect, useMemo, useState } from "react";
import { FileUp, ShieldCheck } from "lucide-react";
import { supabase } from "../../lib/supabase";
import { getErpScope, getDatabaseError } from "../../lib/erp";
import type { Language } from "../../i18n";

type Branch = { id: string; code: string; name_ar: string; name_en: string };
type ParsedRow = {
  source_row_number: number;
  document_type: string;
  document_number_hint: string | null;
  raw_cells: Record<string, string>;
};
const headers = ["التاريخ","العملية","المرجع","حساب بنكي أو نقدي","العميل","المورد","موظف","البيان","البند","الحساب","حساب قائمة مركز مالي","حساب قائمة دخل","بيان السطر","الكمية","سعر الوحدة","مدين","دائن","المبلغ","الطابع الزمني"];
const typeMap: Record<string,string> = {
  "فاتورة مبيعات":"sales_invoice", "سند قبض":"receipt", "سند صرف":"payment",
  "فاتورة مشتريات":"purchase_invoice", "قيد محاسبي":"journal_entry",
  "أمر إنتاج":"production_order", "تحويل بين الحسابات":"cash_transfer",
  "إشعار دائن":"sales_credit_note", "إشعار مدين":"purchase_debit_note",
  "شطب مخزون":"inventory_write_off", "CapitalAccountStartingBalance":"opening_balance"
};
function parseCsv(input: string): string[][] {
  const text = input.replace(/^\uFEFF/, "");
  const rows: string[][] = [];
  let row: string[] = [], cell = "", quoted = false;
  for (let i=0;i<text.length;i++) {
    const ch=text[i];
    if (quoted) {
      if (ch === '"' && text[i+1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted=false;
      else cell += ch;
    } else if (ch === '"' && cell.length===0) quoted=true;
    else if (ch === ",") { row.push(cell); cell=""; }
    else if (ch === "\n") { row.push(cell.replace(/\r$/, "")); rows.push(row); row=[]; cell=""; }
    else cell += ch;
  }
  if (cell.length || row.length) { row.push(cell.replace(/\r$/, "")); rows.push(row); }
  return rows.filter(r=>r.some(v=>v.trim()!==""));
}
function parseDate(value: string): string | null {
  const m=value.trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (!m) return null;
  return `${m[3]}-${m[2].padStart(2,"0")}-${m[1].padStart(2,"0")}`;
}
function parseMoney(value: string): number {
  const clean=value.replace(/[\u200e\u200f\u202a-\u202e\s]/g,"").replace(/ج\.م|EGP|,/gi,"").replace(/[^0-9.\-]/g,"");
  const n=Number(clean);
  return Number.isFinite(n)?n:0;
}
async function sha256(file: File): Promise<string> {
  const digest=await crypto.subtle.digest("SHA-256",await file.arrayBuffer());
  return Array.from(new Uint8Array(digest)).map(v=>v.toString(16).padStart(2,"0")).join("");
}
export default function ManagerCsvIntake({language,canWrite,canPreparePurchases=false}:{language:Language;canWrite:boolean;canPreparePurchases?:boolean}) {
  const ar=language==="ar", db=supabase as any;
  const [branches,setBranches]=useState<Branch[]>([]);
  const [branchId,setBranchId]=useState("");
  const [file,setFile]=useState<File|null>(null);
  const [busy,setBusy]=useState(false);
  const [batchBusy,setBatchBusy]=useState(false);
  const [batchResult,setBatchResult]=useState<{prepared:number;skipped_cost_conflict:number;skipped_warehouse_conflict:number;skipped_other:number;posted:number;stock_movements_created:number}|null>(null);
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  const [progress,setProgress]=useState(0);
  const [summary,setSummary]=useState<{rows:number;groups:number;unreferencedRows:number;debit:number;credit:number;balanceDifference:number;duplicates:number}|null>(null);
  useEffect(()=>{let alive=true;(async()=>{try{const scope=await getErpScope();const {data,error}=await db.from("branches").select("id,code,name_ar,name_en").eq("organization_id",scope.organizationId).eq("is_active",true).order("code");if(error)throw error;if(alive){setBranches(data||[]);setBranchId((data||[]).find((b:Branch)=>b.id===scope.branchId)?.id||(data||[])[0]?.id||"");}}catch(e){if(alive)setError(getDatabaseError(e,language));}})();return()=>{alive=false;};},[language]);
  const selectedName=useMemo(()=>{const branch=branches.find(b=>b.id===branchId);return branch?(ar?branch.name_ar:branch.name_en):"";},[branches,branchId,ar]);
  async function preparePurchaseBatch(){
    if(!branchId||!db||!canPreparePurchases||batchBusy)return;
    setBatchBusy(true);setError("");setNotice("");setBatchResult(null);
    try{
      const {data,error}=await db.rpc("prepare_manager_purchase_invoice_batch",{p_branch_id:branchId});
      if(error)throw error;
      if(!data||typeof (data as any).prepared!=="number")throw new Error(ar?"استجابة تجهيز الفواتير غير مكتملة.":"The invoice preparation response is incomplete.");
      const result=data as {prepared:number;skipped_cost_conflict:number;skipped_warehouse_conflict:number;skipped_other:number;posted:number;stock_movements_created:number};
      setBatchResult(result);
      setNotice(ar
        ? "تم تجهيز "+result.prepared+" فاتورة كمسودات مع توزيع الكميات المقبولة. لم يتم ترحيل أي فاتورة أو إنشاء حركات مخزون."
        : "Prepared "+result.prepared+" invoices as drafts with accepted-quantity allocations. No invoices were posted and no stock movements were created.");
    }catch(e){setError(getDatabaseError(e,language));}
    finally{setBatchBusy(false);}
  }
  async function upload(){
    if(!file||!branchId||!db||!canWrite)return;
    setBusy(true);setError("");setNotice("");setProgress(0);setSummary(null);
    try {
      if(file.size>10*1024*1024)throw new Error(ar?"حجم الملف أكبر من 10 ميجابايت.":"File exceeds 10 MB.");
      const matrix=parseCsv(await file.text());
      if(matrix.length<2)throw new Error(ar?"الملف لا يحتوي على صفوف بيانات.":"The CSV has no data rows.");
      const actualHeaders=matrix[0].map(v=>v.trim());
      if(actualHeaders.length!==headers.length||headers.some((h,i)=>actualHeaders[i]!==h))throw new Error(ar?"أعمدة الملف لا تطابق تصدير معاملات Manager المتوقع. استخدم نسخة CSV UTF-8 التي جهزناها.":"CSV headers do not match the expected Manager export.");
      const data=matrix.slice(1);
      if(data.some(r=>r.length!==headers.length))throw new Error(ar?"يوجد صف بعدد أعمدة غير صحيح.":"At least one row has an invalid column count.");
      const rows:ParsedRow[]=data.map((cells,i)=>{
        const raw_cells=Object.fromEntries(headers.map((h,j)=>[h,cells[j]??""]));
        const op=raw_cells["العملية"];
        return {source_row_number:i+2,document_type:typeMap[op]||"unclassified",document_number_hint:raw_cells["المرجع"].trim()||null,raw_cells};
      });
      const refs=new Set(rows.filter(r=>r.document_number_hint).map(r=>r.document_type+"|"+r.document_number_hint));
      const unreferencedRows=rows.filter(r=>!r.document_number_hint).length;
      const dates=rows.map(r=>parseDate(r.raw_cells["التاريخ"])).filter((v):v is string=>!!v).sort();
      const debit=rows.reduce((s,r)=>s+parseMoney(r.raw_cells["مدين"]),0);
      const credit=rows.reduce((s,r)=>s+parseMoney(r.raw_cells["دائن"]),0);
      const balanceDifference=Math.round(Math.abs(debit-credit)*100)/100;
      const fingerprints=new Map<string,number>();let duplicates=0;
      for(const row of rows){const k=JSON.stringify(row.raw_cells);const n=fingerprints.get(k)||0;if(n)duplicates++;fingerprints.set(k,n+1);}
      const digest=await sha256(file);
      const {data:batchId,error:createError}=await db.rpc("stage_manager_csv_batch",{
        p_branch_id:branchId,p_source_filename:file.name,p_source_sha256:digest,
        p_source_row_count:rows.length,p_source_column_count:headers.length,
        p_transaction_group_count:refs.size,p_date_from:dates[0]||null,p_date_to:dates.at(-1)||null
      });
      if(createError)throw createError;
      for(let start=0;start<rows.length;start+=200){
        const chunk=rows.slice(start,start+200);
        const {error:stageError}=await db.rpc("stage_manager_csv_rows",{p_branch_id:branchId,p_batch_id:batchId,p_rows:chunk});
        if(stageError)throw stageError;
        setProgress(Math.min(100,Math.round(((start+chunk.length)/rows.length)*100)));
      }
      setSummary({rows:rows.length,groups:refs.size,unreferencedRows,debit,credit,balanceDifference,duplicates});
      setNotice(ar?`تم حفظ ${rows.length.toLocaleString("ar-EG")} صفًا في سجل المراجعة للفرع ${selectedName}. لم يتم إنشاء أو ترحيل مستندات بعد.`:`Staged ${rows.length.toLocaleString()} source rows for ${selectedName}. No ERP documents have been created or posted yet.`);
    } catch(e) { setError(getDatabaseError(e,language)); }
    finally { setBusy(false); }
  }
  return <div>
    <div className="panel-heading"><div><h2>{ar?"استقبال ملف معاملات Manager":"Manager transaction file intake"}</h2><p>{ar?"ارفع نسخة CSV UTF-8 لحفظ المصدر كاملًا ومراجعته قبل إنشاء مستندات النظام.":"Upload the UTF-8 CSV to preserve and validate source rows before creating native ERP documents."}</p></div><FileUp size={20}/></div>
    {!canWrite&&<div className="notice"><ShieldCheck size={15}/>{ar?"تحتاج صلاحية إدارة الإعدادات على الفرع المختار.":"Settings management permission is required for the selected branch."}</div>}
    {!canPreparePurchases&&<div className="notice"><ShieldCheck size={15}/>{ar?"تحتاج صلاحية إنشاء أو إدارة المشتريات لتجهيز فواتير الشراء.":"Purchase create/manage permission is required to prepare purchase invoices."}</div>}
    <div className="catalog-form">
      <label>{ar?"الفرع المستهدف":"Target branch"}<select value={branchId} onChange={e=>{setBranchId(e.target.value);setBatchResult(null);setNotice("");setError("");}} disabled={busy||batchBusy}><option value="">{ar?"اختر الفرع":"Select branch"}</option>{branches.map(b=><option key={b.id} value={b.id}>{b.code} · {ar?b.name_ar:b.name_en}</option>)}</select></label>
      <label className="full">{ar?"ملف CSV UTF-8":"UTF-8 CSV file"}<input type="file" accept=".csv,text/csv" onChange={e=>{setFile(e.target.files?.[0]||null);setSummary(null);setNotice("");setError("");}} disabled={busy||batchBusy}/></label>
    </div>
    <div className="notice"><span className="notice-dot"/>{ar?"هذه الخطوة تحفظ نسخة المصدر ومفاتيح منع التكرار فقط. لن تُنشأ فواتير أو سندات أو قيود أو حركات مخزون في هذه الخطوة.":"This step stores source rows and an idempotency key only. It does not create invoices, vouchers, journals or stock movements."}</div>
    <div className="notice"><span className="notice-dot"/>{ar?"بعد تأكيد أن كمية السطر هي الكمية المستلمة والمقبولة بالكامل، يمكن تجهيز فواتير الشراء المطابقة دفعة واحدة. الفواتير ذات اختلاف التكلفة أو أكثر من مخزن ستظل دون تغيير.":"After confirming each line quantity is fully received and accepted, matching purchase invoices can be prepared in one batch. Invoices with cost or multi-warehouse conflicts remain unchanged."}</div>
    <div className="catalog-form-actions"><button className="catalog-button primary" type="button" onClick={()=>void preparePurchaseBatch()} disabled={!branchId||batchBusy||busy||!canPreparePurchases}><ShieldCheck size={15}/>{batchBusy?(ar?"جارٍ تجهيز الدفعة…":"Preparing batch…"):(ar?"تجهيز فواتير الشراء المطابقة دفعة واحدة":"Prepare matching purchase invoices in one batch")}</button></div>
    {batchResult&&<div className="table-wrap"><table><tbody>
      <tr><th>{ar?"فواتير تم تجهيزها":"Prepared invoices"}</th><td>{batchResult.prepared}</td></tr>
      <tr><th>{ar?"اختلاف في تكلفة البنود":"Cost conflicts"}</th><td>{batchResult.skipped_cost_conflict}</td></tr>
      <tr><th>{ar?"تعارض المخازن":"Warehouse conflicts"}</th><td>{batchResult.skipped_warehouse_conflict}</td></tr>
      <tr><th>{ar?"تعارضات أخرى":"Other conflicts"}</th><td>{batchResult.skipped_other}</td></tr>
      <tr><th>{ar?"فواتير تم ترحيلها":"Invoices posted"}</th><td>{batchResult.posted}</td></tr>
      <tr><th>{ar?"حركات مخزون منشأة":"Stock movements created"}</th><td>{batchResult.stock_movements_created}</td></tr>
    </tbody></table></div>}

    {busy&&<div className="notice">{ar?"جارٍ حفظ الصفوف":"Staging rows"} · {progress}% <progress value={progress} max="100" style={{width:"100%"}}/></div>}
    {error&&<div className="auth-message error" role="alert">{error}</div>}
    {notice&&<div className="auth-message success" role="status">{notice}</div>}
    {summary&&<div className="table-wrap"><table><tbody>
      <tr><th>{ar?"الصفوف":"Rows"}</th><td>{summary.rows.toLocaleString()}</td></tr>
      <tr><th>{ar?"مجموعات المستندات ذات المراجع":"Referenced groups"}</th><td>{summary.groups.toLocaleString()}</td></tr>
      <tr><th>{ar?"صفوف بلا مرجع مستندي":"Rows without a document reference"}</th><td>{summary.unreferencedRows.toLocaleString()}</td></tr>
      <tr><th>{ar?"إجمالي المدين":"Total debit"}</th><td>{summary.debit.toLocaleString(undefined,{minimumFractionDigits:2,maximumFractionDigits:2})} EGP</td></tr>
      <tr><th>{ar?"إجمالي الدائن":"Total credit"}</th><td>{summary.credit.toLocaleString(undefined,{minimumFractionDigits:2,maximumFractionDigits:2})} EGP</td></tr>
      <tr><th>{ar?"فرق المدين والدائن":"Debit-credit difference"}</th><td>{summary.balanceDifference.toLocaleString(undefined,{minimumFractionDigits:2,maximumFractionDigits:2})} EGP</td></tr>
      <tr><th>{ar?"الصفوف المتطابقة المكررة":"Exact duplicate rows"}</th><td>{summary.duplicates}</td></tr>
    </tbody></table></div>}
    {summary&&summary.unreferencedRows>0&&<div className="notice"><span className="notice-dot"/>{ar?`${summary.unreferencedRows.toLocaleString("ar-EG")} صفًا بلا مرجع مستندي؛ لا تدخل في عدّ المجموعات ذات المراجع وتحتاج مطابقة قبل إنشاء المستندات.`:`${summary.unreferencedRows.toLocaleString()} rows have no document reference. They are excluded from the referenced-group count and must be reconciled before document creation.`}</div>}
    {summary&&summary.balanceDifference>0.01&&<div className="notice"><span className="notice-dot"/>{ar?"إجمالي المدين لا يساوي إجمالي الدائن؛ أوقف إنشاء المستندات حتى تتم المطابقة.":"Debit and credit totals differ; stop document creation until reconciled."}</div>}
    <div className="catalog-form-actions"><button className="catalog-button primary" type="button" onClick={()=>void upload()} disabled={!file||!branchId||busy||batchBusy||!canWrite}><FileUp size={15}/>{busy?(ar?"جارٍ الرفع…":"Uploading…"):(ar?"رفع وحفظ المصدر":"Upload and stage source")}</button></div>
  </div>;
}
