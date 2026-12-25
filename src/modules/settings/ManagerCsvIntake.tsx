import { useEffect, useMemo, useState } from "react";
import { FileUp, ShieldCheck } from "lucide-react";
import { supabase } from "../../lib/supabase";
import { getErpScope, getDatabaseError } from "../../lib/erp";
import { formatDate, currencyLabel } from "../../lib/format";
import type { Language } from "../../i18n";
import PlaceholderSelect from "../../components/PlaceholderSelect";

type Branch = { id: string; code: string; name_ar: string; name_en: string };
type ImportBatch = { id:string; source_filename:string; source_format:string; source_row_count:number; transaction_group_count:number; date_from:string|null; date_to:string|null; parse_status:string; imported_at:string };
type BatchReviewRow = { document_type:string; source_rows:number; staged_rows:number; linked_rows:number; pending_rows:number; transaction_count:number; referenced_groups:number; unreferenced_rows:number; debit_total:number|null; credit_total:number|null; unmarked_detail_rows:number; has_control_totals:boolean; balanced:boolean|null; subtypes:string[] };
type BatchReview = { batch:ImportBatch & {source_column_count:number}; document_types:BatchReviewRow[] };
type ManufacturingCostReviewRow = {
  id:string; source_row_number:number; source_invoice_reference:string|null; source_invoice_date:string|null;
  source_supplier_name:string|null; source_account:string; component_type:string; source_description:string|null;
  source_quantity:number|null; source_unit_price:number|null; source_amount:number; currency_code:string;
  source_invoice_key:string|null; source_line_index:number|null; source_line_key:string|null;
  review_status:string; review_note:string|null; is_duplicate:boolean;
  source_journal_linked:boolean; expense_account_linked:boolean; operation_linked:boolean; clearing_journal_linked:boolean;
};
type ManufacturingCostReview = { batch_id:string; total_rows:number; pending_rows:number; duplicate_rows:number; rows:ManufacturingCostReviewRow[] };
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
const documentTypeLabels:Record<string,{ar:string;en:string}>={
  sales_invoice:{ar:"فواتير المبيعات",en:"Sales invoices"},
  purchase_invoice:{ar:"فواتير المشتريات",en:"Purchase invoices"},
  receipt:{ar:"سندات القبض",en:"Receipts"},
  payment:{ar:"سندات الصرف",en:"Payments"},
  journal_entry:{ar:"القيود المحاسبية",en:"Journal entries"},
  cash_transfer:{ar:"تحويلات الخزينة",en:"Cash transfers"},
  sales_credit_note:{ar:"مرتجعات المبيعات",en:"Sales returns"},
  purchase_debit_note:{ar:"مرتجعات المشتريات",en:"Purchase returns"},
  inventory_write_off:{ar:"شطب المخزون",en:"Inventory write-offs"},
  production_order:{ar:"أوامر الإنتاج والتشغيل",en:"Production orders"},
  opening_balance:{ar:"الأرصدة الافتتاحية",en:"Opening balances"},
  inventory_item:{ar:"أصناف المخزون",en:"Inventory items"},
  account:{ar:"دليل الحسابات",en:"Chart of accounts"},
  customer:{ar:"العملاء",en:"Customers"},
  supplier:{ar:"الموردون",en:"Suppliers"},
  bank_cash_account:{ar:"الحسابات البنكية والنقدية",en:"Bank and cash accounts"}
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
  const input=value.trim();
  const iso=input.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s].*)?$/);
  const localized=input.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:[T\s].*)?$/);
  const year=iso?Number(iso[1]):localized?Number(localized[3]):0;
  const month=iso?Number(iso[2]):localized?Number(localized[2]):0;
  const day=iso?Number(iso[3]):localized?Number(localized[1]):0;
  if(!year||!month||!day)return null;
  const date=new Date(Date.UTC(year,month-1,day));
  if(date.getUTCFullYear()!==year||date.getUTCMonth()!==month-1||date.getUTCDate()!==day)return null;
  return `${year}-${String(month).padStart(2,"0")}-${String(day).padStart(2,"0")}`;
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
  const [confirmPrepare,setConfirmPrepare]=useState(false);
  const [batchResult,setBatchResult]=useState<{prepared:number;skipped_cost_conflict:number;skipped_warehouse_conflict:number;skipped_other:number;posted:number;stock_movements_created:number}|null>(null);
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  const [progress,setProgress]=useState(0);
  const [summary,setSummary]=useState<{rows:number;groups:number;unreferencedRows:number;debit:number;credit:number;balanceDifference:number;duplicates:number}|null>(null);
  const [batches,setBatches]=useState<ImportBatch[]>([]);
  const [selectedBatchId,setSelectedBatchId]=useState("");
  const [batchReview,setBatchReview]=useState<BatchReview|null>(null);
  const [reviewBusy,setReviewBusy]=useState(false);
  const [manufacturingCostReview,setManufacturingCostReview]=useState<ManufacturingCostReview|null>(null);
  const [costReviewBusy,setCostReviewBusy]=useState(false);
  useEffect(()=>{let alive=true;(async()=>{try{const scope=await getErpScope();const {data,error}=await db.from("branches").select("id,code,name_ar,name_en").eq("organization_id",scope.organizationId).eq("is_active",true).order("code");if(error)throw error;if(alive){setBranches(data||[]);setBranchId((data||[]).find((b:Branch)=>b.id===scope.branchId)?.id||(data||[])[0]?.id||"");}}catch(e){if(alive)setError(getDatabaseError(e,language));}})();return()=>{alive=false;};},[language]);
  const selectedName=useMemo(()=>{const branch=branches.find(b=>b.id===branchId);return branch?(ar?branch.name_ar:branch.name_en):"";},[branches,branchId,ar]);
  useEffect(()=>{let alive=true;(async()=>{if(!branchId||!canWrite){setBatches([]);setSelectedBatchId("");setBatchReview(null);return;}try{const {data,error}=await db.rpc("list_manager_import_batches",{p_branch_id:branchId});if(error)throw error;const rows=(Array.isArray(data)?data:[]) as ImportBatch[];if(alive){setBatches(rows);setSelectedBatchId(current=>rows.some(row=>row.id===current)?current:(rows[0]?.id||""));}}catch(e){if(alive)setError(getDatabaseError(e,language));}})();return()=>{alive=false;};},[branchId,canWrite,language]);
  useEffect(()=>{let alive=true;(async()=>{if(!branchId||!selectedBatchId||!canWrite){setBatchReview(null);return;}setReviewBusy(true);try{const {data,error}=await db.rpc("get_manager_import_batch_review_summary",{p_batch_id:selectedBatchId,p_branch_id:branchId});if(error)throw error;if(alive)setBatchReview(data as BatchReview);}catch(e){if(alive){setBatchReview(null);setError(getDatabaseError(e,language));}}finally{if(alive)setReviewBusy(false);}})();return()=>{alive=false;};},[branchId,selectedBatchId,canWrite,language]);
  useEffect(()=>{let alive=true;(async()=>{if(!branchId||!selectedBatchId||!canWrite){setManufacturingCostReview(null);setCostReviewBusy(false);return;}setManufacturingCostReview(null);setCostReviewBusy(true);try{const {data,error}=await db.rpc("get_manager_import_manufacturing_cost_review",{p_batch_id:selectedBatchId,p_branch_id:branchId});if(error)throw error;if(alive)setManufacturingCostReview(data as ManufacturingCostReview);}catch(e){if(alive){setManufacturingCostReview(null);setError(getDatabaseError(e,language));}}finally{if(alive)setCostReviewBusy(false);}})();return()=>{alive=false;};},[branchId,selectedBatchId,canWrite,language]);

  async function preparePurchaseBatch(){
    if(!branchId||!db||!canPreparePurchases||batchBusy)return;
    setBatchBusy(true);setConfirmPrepare(false);setError("");setNotice("");setBatchResult(null);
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
      const refs=new Set(rows.map(r=>{const reference=r.document_number_hint?.trim();const timestamp=r.raw_cells["الطابع الزمني"]?.trim();const hint=reference||timestamp;return hint?r.document_type+"|"+hint:null;}).filter((value):value is string=>!!value));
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
      const {data:batchRows,error:batchListError}=await db.rpc("list_manager_import_batches",{p_branch_id:branchId});
      if(batchListError)throw batchListError;
      setBatches((Array.isArray(batchRows)?batchRows:[]) as ImportBatch[]);
      setSelectedBatchId(String(batchId));
      setSummary({rows:rows.length,groups:refs.size,unreferencedRows,debit,credit,balanceDifference,duplicates});
      setNotice(ar?`تم حفظ ${rows.length.toLocaleString("en-US")} صفًا في سجل المراجعة للفرع ${selectedName}. لم يتم إنشاء أو ترحيل مستندات بعد.`:`Staged ${rows.length.toLocaleString("en-US")} source rows for ${selectedName}. No ERP documents have been created or posted yet.`);
    } catch(e) { setError(getDatabaseError(e,language)); }
    finally { setBusy(false); }
  }
  return <div>
    <div className="panel-heading"><div><h2>{ar?"استقبال ملف معاملات Manager":"Manager transaction file intake"}</h2><p>{ar?"ارفع نسخة CSV UTF-8 لحفظ المصدر كاملًا ومراجعته قبل إنشاء مستندات النظام.":"Upload the UTF-8 CSV to preserve and validate source rows before creating native ERP documents."}</p></div><FileUp size={20}/></div>
    {!canWrite&&<div className="notice"><ShieldCheck size={15}/>{ar?"تحتاج صلاحية إدارة الإعدادات على الفرع المختار.":"Settings management permission is required for the selected branch."}</div>}
    {!canPreparePurchases&&<div className="notice"><ShieldCheck size={15}/>{ar?"تحتاج صلاحية إنشاء أو إدارة المشتريات لتجهيز فواتير الشراء.":"Purchase create/manage permission is required to prepare purchase invoices."}</div>}
    <div className="catalog-form">
      <label>{ar?"الفرع المستهدف":"Target branch"}<PlaceholderSelect value={branchId} disabled={busy||batchBusy} hint={ar?"اختر الفرع":"Select branch"} label={ar?"الفرع المستهدف":"Target branch"} language={language} onChange={e=>{setBranchId(e.target.value);setSelectedBatchId("");setBatchReview(null);setBatchResult(null);setConfirmPrepare(false);setNotice("");setError("");}}>{branches.map(b=><option key={b.id} value={b.id}>{b.code} · {ar?b.name_ar:b.name_en}</option>)}</PlaceholderSelect></label>
      <label className="full">{ar?"ملف CSV UTF-8":"UTF-8 CSV file"}<input type="file" accept=".csv,text/csv" onChange={e=>{setFile(e.target.files?.[0]||null);setSummary(null);setNotice("");setError("");}} disabled={busy||batchBusy}/></label>
    </div>
    {canWrite&&batches.length>0&&<div className="panel" style={{marginTop:16}}>
      <div className="panel-heading"><div><h3>{ar?"مراجعة جميع دفعات Manager":"Review all Manager batches"}</h3><p>{ar?"ملخص قراءة فقط لكل أنواع المستندات والصفوف المرتبطة؛ لا يتم الترحيل من هذه الشاشة.":"Read-only summary of every source document type and linked row; this screen does not post transactions."}</p></div><ShieldCheck size={18}/></div>
      <div className="catalog-form">
        <label className="full">{ar?"دفعة المصدر":"Source batch"}<PlaceholderSelect value={selectedBatchId} disabled={reviewBusy} hint={ar?"اختر دفعة":"Select a batch"} label={ar?"دفعة المصدر":"Source batch"} language={language} onChange={e=>{setSelectedBatchId(e.target.value);setBatchReview(null);}}>
          {batches.map(b=><option key={b.id} value={b.id}>{b.source_filename} · {Number(b.source_row_count||0).toLocaleString("en-US")} · {b.source_format}</option>)}
        </PlaceholderSelect></label>
      </div>
      {reviewBusy&&<div className="notice">{ar?"جارٍ تحميل ملخص الدفعة…":"Loading batch review…"}</div>}
      {batchReview&&<><div className="notice"><span className="notice-dot"/>{batchReview.batch.source_filename} · {batchReview.batch.parse_status} · {batchReview.batch.date_from?formatDate(batchReview.batch.date_from):"—"} → {batchReview.batch.date_to?formatDate(batchReview.batch.date_to):"—"} · {Number(batchReview.batch.source_row_count||0).toLocaleString("en-US")} {ar?"صف مصدر":"source rows"} · {Number(batchReview.batch.transaction_group_count||0).toLocaleString("en-US")} {ar?"مجموعة":"groups"}</div>
        <div className="table-wrap"><table><thead><tr>
          <th>{ar?"نوع المستند":"Document type"}</th><th>{ar?"صفوف المصدر":"Source rows"}</th><th>{ar?"مجموعات":"Groups"}</th><th>{ar?"بمرجع":"With reference"}</th><th>{ar?"محفوظة":"Staged"}</th><th>{ar?"مرتبطة":"Linked"}</th><th>{ar?"غير مرتبطة":"Pending"}</th><th>{ar?"مدين":"Debit"}</th><th>{ar?"دائن":"Credit"}</th><th>{ar?"غير معلّمة":"Unmarked"}</th><th>{ar?"التوازن":"Balance"}</th>
        </tr></thead><tbody>{batchReview.document_types.map(row=><tr key={row.document_type}>
          <td>{documentTypeLabels[row.document_type]?.[ar?"ar":"en"]||row.document_type}</td>
          <td className={((Number(row.source_rows||0))<0?"negative-value":"")}>{Number(row.source_rows||0).toLocaleString("en-US")}</td><td className={((Number(row.transaction_count||0))<0?"negative-value":"")}>{Number(row.transaction_count||0).toLocaleString("en-US")}</td><td className={((Number(row.referenced_groups||0))<0?"negative-value":"")}>{Number(row.referenced_groups||0).toLocaleString("en-US")}</td>
          <td className={((Number(row.staged_rows||0))<0?"negative-value":"")}>{Number(row.staged_rows||0).toLocaleString("en-US")}</td><td className={((Number(row.linked_rows||0))<0?"negative-value":"")}>{Number(row.linked_rows||0).toLocaleString("en-US")}</td><td className={((Number(row.pending_rows||0))<0?"negative-value":"")}>{Number(row.pending_rows||0).toLocaleString("en-US")}</td>
          <td>{row.debit_total==null?"—":Number(row.debit_total).toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})}</td>
          <td>{row.credit_total==null?"—":Number(row.credit_total).toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})}</td>
          <td className={((Number(row.unmarked_detail_rows||0))<0?"negative-value":"")}>{Number(row.unmarked_detail_rows||0).toLocaleString("en-US")}</td>
          <td>{row.balanced==null?"—":row.balanced?(ar?"متوازن":"Balanced"):(ar?"مراجعة":"Review")}</td>
        </tr>)}</tbody><tfoot><tr><th>{ar?"الإجمالي":"Total"}: {batchReview.document_types.length}</th><th>{batchReview.document_types.reduce((s,row)=>s+Number(row.source_rows||0),0).toLocaleString("en-US")}</th><th>{batchReview.document_types.reduce((s,row)=>s+Number(row.transaction_count||0),0).toLocaleString("en-US")}</th><th>{batchReview.document_types.reduce((s,row)=>s+Number(row.referenced_groups||0),0).toLocaleString("en-US")}</th><th>{batchReview.document_types.reduce((s,row)=>s+Number(row.staged_rows||0),0).toLocaleString("en-US")}</th><th>{batchReview.document_types.reduce((s,row)=>s+Number(row.linked_rows||0),0).toLocaleString("en-US")}</th><th>{batchReview.document_types.reduce((s,row)=>s+Number(row.pending_rows||0),0).toLocaleString("en-US")}</th><th>{batchReview.document_types.every(row=>row.debit_total!=null)?batchReview.document_types.reduce((s,row)=>s+Number(row.debit_total||0),0).toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1}):"—"}</th><th>{batchReview.document_types.every(row=>row.credit_total!=null)?batchReview.document_types.reduce((s,row)=>s+Number(row.credit_total||0),0).toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1}):"—"}</th><th>{batchReview.document_types.reduce((s,row)=>s+Number(row.unmarked_detail_rows||0),0).toLocaleString("en-US")}</th><th/></tr></tfoot></table></div>
      </>}
      {costReviewBusy&&<div className="notice">{ar?"جارٍ تحميل مكونات تكاليف التصنيع…":"Loading manufacturing cost components…"}</div>}
      {manufacturingCostReview&&manufacturingCostReview.total_rows>0&&<div className="panel" style={{marginTop:16}}>
        <div className="panel-heading"><div><h3>{ar?"مكونات تكاليف التصنيع المصاحبة":"Manufacturing cost invoice components"}</h3><p>{ar?"مراجعة قراءة فقط لأسطر التصنيع والشحن والخصومات؛ لا يوجد تحميل أو ترحيل من هذه الشاشة.":"Read-only review of manufacturing, freight and discount lines. This screen does not load or post costs."}</p></div><ShieldCheck size={18}/></div>
        <div className="notice"><span className="notice-dot"/>{ar?"إجمالي الأسطر: ":"Rows: "}{manufacturingCostReview.total_rows} · {ar?"قيد المراجعة: ":"Pending review: "}{manufacturingCostReview.pending_rows} · {ar?"مكرر/متغير: ":"Duplicate/changed: "}{manufacturingCostReview.duplicate_rows}</div>
        <div className="table-wrap"><table><thead><tr>
          <th>{ar?"المرجع / التاريخ":"Invoice / date"}</th><th>{ar?"المورد":"Supplier"}</th><th>{ar?"نوع المكون":"Component"}</th><th>{ar?"الحساب":"Source account"}</th><th>{ar?"البيان":"Description"}</th><th>{ar?"الكمية":"Quantity"}</th><th>{ar?"المبلغ":"Amount"}</th><th>{ar?"الحالة":"Status"}</th><th>{ar?"الربط المحاسبي والتشغيلي":"Accounting / operation links"}</th>
        </tr></thead><tbody>
          {manufacturingCostReview.rows.map(row=><tr key={row.id}>
            <td>{row.source_invoice_reference||"—"}<small style={{display:"block"}}>{row.source_invoice_date||"—"} · #{row.source_row_number}</small></td>
            <td>{row.source_supplier_name||"—"}</td>
            <td>{({outsourced_operation:ar?"تشغيل لدى الغير":"Outsourced operation",production_misc:ar?"نثريات إنتاج":"Production misc",freight:ar?"شحن":"Freight",purchase_discount:ar?"خصم مشتريات":"Purchase discount",unclassified:ar?"غير مصنف":"Unclassified"} as Record<string,string>)[row.component_type]||row.component_type}</td>
            <td>{row.source_account}</td><td>{row.source_description||"—"}</td>
            <td>{row.source_quantity==null?"—":Number(row.source_quantity).toLocaleString("en-US")}</td>
            <td>{Number(row.source_amount).toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})} {row.currency_code}</td>
            <td>{row.is_duplicate?(ar?"مكرر/متغير — موقوف":"Duplicate/changed — held"):row.review_status==="pending_review"?(ar?"معلق للمراجعة":"Pending review"):row.review_status}</td>
            <td>{[
              [row.source_journal_linked,ar?"قيد المصدر":"Source journal"],
              [row.expense_account_linked,ar?"حساب المصروف":"Expense account"],
              [row.operation_linked,ar?"مرحلة التشغيل":"Operation"],
              [row.clearing_journal_linked,ar?"قيد التسوية":"Clearing journal"]
            ].map(([ok,label])=><span key={String(label)} style={{display:"block"}}>{ok?"✓ ":"○ "}{label}</span>)}
              <small style={{display:"block"}}>{row.is_duplicate?(row.review_note||"—"):(row.source_line_key||row.review_note||"—")}</small>
            </td>
          </tr>)}
        </tbody></table></div>
      </div>}
    </div>}
    <div className="notice"><span className="notice-dot"/>{ar?"هذه الخطوة تحفظ نسخة المصدر ومفاتيح منع التكرار فقط. لن تُنشأ فواتير أو سندات أو قيود أو حركات مخزون في هذه الخطوة.":"This step stores source rows and an idempotency key only. It does not create invoices, vouchers, journals or stock movements."}</div>
    <div className="notice"><span className="notice-dot"/>{ar?"بعد تأكيد أن كمية السطر هي الكمية المستلمة والمقبولة بالكامل، يمكن تجهيز فواتير الشراء المطابقة دفعة واحدة. الفواتير ذات اختلاف التكلفة أو أكثر من مخزن ستظل دون تغيير.":"After confirming each line quantity is fully received and accepted, matching purchase invoices can be prepared in one batch. Invoices with cost or multi-warehouse conflicts remain unchanged."}</div>
    <div className="catalog-form-actions"><button className="catalog-button primary" type="button" onClick={()=>setConfirmPrepare(true)} disabled={!branchId||batchBusy||busy||!canPreparePurchases}><ShieldCheck size={15}/>{batchBusy?(ar?"جارٍ تجهيز الدفعة…":"Preparing batch…"):(ar?"تجهيز فواتير الشراء المطابقة دفعة واحدة":"Prepare matching purchase invoices in one batch")}</button></div>
    {confirmPrepare&&<div className="notice" role="alertdialog" aria-label={ar?"تأكيد تجهيز فواتير الشراء":"Confirm preparing purchase invoices"}><span className="notice-dot"/>{ar?`سيتم تجهيز فواتير الشراء المطابقة دفعة واحدة في الفرع ${selectedName||"المختار"} كمسودات فقط، بناءً على الكميات المستلمة والمقبولة بالكامل. الفواتير ذات اختلاف التكلفة أو أكثر من مخزن ستُتخطى دون تغيير، ولن يتم ترحيل أي فاتورة أو إنشاء حركات مخزون.`:`Matching purchase invoices will be prepared in one batch for branch ${selectedName||"the selected branch"} as drafts only, based on fully received and accepted quantities. Invoices with cost conflicts or more than one warehouse will be skipped unchanged, and no invoice will be posted or stock movements created.`}<div className="catalog-form-actions"><button className="catalog-button primary" type="button" onClick={()=>void preparePurchaseBatch()} disabled={!branchId||batchBusy||busy||!canPreparePurchases}>{ar?"تأكيد التجهيز":"Confirm preparation"}</button><button className="catalog-button" type="button" onClick={()=>setConfirmPrepare(false)}>{ar?"إلغاء":"Cancel"}</button></div></div>}
    {batchResult&&<div className="table-wrap"><table><thead><tr><th>{ar?"البند":"Item"}</th><th>{ar?"القيمة":"Value"}</th></tr></thead><tbody>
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
    {summary&&<div className="table-wrap"><table><thead><tr><th>{ar?"البند":"Item"}</th><th>{ar?"القيمة":"Value"}</th></tr></thead><tbody>
      <tr><th>{ar?"الصفوف":"Rows"}</th><td className={((summary.rows)<0?"negative-value":"")}>{summary.rows.toLocaleString("en-US")}</td></tr>
      <tr><th>{ar?"مجموعات المعاملات":"Transaction groups"}</th><td className={((summary.groups)<0?"negative-value":"")}>{summary.groups.toLocaleString("en-US")}</td></tr>
      <tr><th>{ar?"صفوف بلا مرجع مستندي":"Rows without a document reference"}</th><td className={((summary.unreferencedRows)<0?"negative-value":"")}>{summary.unreferencedRows.toLocaleString("en-US")}</td></tr>
      <tr><th>{ar?"إجمالي المدين":"Total debit"}</th><td>{summary.debit.toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})}{"\u00A0"}{currencyLabel("EGP", ar)}</td></tr>
      <tr><th>{ar?"إجمالي الدائن":"Total credit"}</th><td>{summary.credit.toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})}{"\u00A0"}{currencyLabel("EGP", ar)}</td></tr>
      <tr><th>{ar?"فرق المدين والدائن":"Debit-credit difference"}</th><td>{summary.balanceDifference.toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:1})}{"\u00A0"}{currencyLabel("EGP", ar)}</td></tr>
      <tr><th>{ar?"الصفوف المتطابقة المكررة":"Exact duplicate rows"}</th><td>{summary.duplicates}</td></tr>
    </tbody></table></div>}
    {summary&&summary.unreferencedRows>0&&<div className="notice"><span className="notice-dot"/>{ar?`${summary.unreferencedRows.toLocaleString("en-US")} صفًا بلا مرجع رقمي؛ جرى تجميعها بالطابع الزمني للمصدر، ويجب مراجعة هذه المطابقة قبل إنشاء المستندات.`:`${summary.unreferencedRows.toLocaleString("en-US")} rows have no numeric reference. They are grouped by source timestamp and must be reviewed before document creation.`}</div>}
    {summary&&summary.balanceDifference>0.01&&<div className="notice"><span className="notice-dot"/>{ar?"إجمالي المدين لا يساوي إجمالي الدائن؛ أوقف إنشاء المستندات حتى تتم المطابقة.":"Debit and credit totals differ; stop document creation until reconciled."}</div>}
    <div className="catalog-form-actions"><button className="catalog-button primary" type="button" onClick={()=>void upload()} disabled={!file||!branchId||busy||batchBusy||!canWrite}><FileUp size={15}/>{busy?(ar?"جارٍ الرفع…":"Uploading…"):(ar?"رفع وحفظ المصدر":"Upload and stage source")}</button></div>
  </div>;
}
