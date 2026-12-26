import { useEffect, useMemo, useState } from "react";
import { ShieldOff, X } from "lucide-react";
import type { Language } from "../../i18n";
import { supabase } from "../../lib/supabase";
import { fetchAllRows, getDatabaseError, getErpScope } from "../../lib/erp";
import { shortDocumentNumber } from "../../lib/format";

type PartyOption = { id: string; party_code: string; name_ar: string; name_en: string | null; is_active: boolean; anonymized_at: string | null };
type EmployeeOption = { id: string; employee_number: string; full_name_ar: string; full_name_en: string | null; anonymized_at: string | null };
type Entity = "party" | "employee";

const words = {
  ar: {
    title: "خصوصية البيانات", subtitle: "حذف البيانات الشخصية لعميل أو موظف بناءً على طلبه — مع الحفاظ على الفواتير والقيود والرواتب",
    entityParty: "عميل / مورد / مقاول", entityEmployee: "موظف",
    pick: "اختر السجل", pickHint: "اكتب الكود أو الاسم للتصفية ثم اختر من القائمة",
    search: "بحث بالكود أو الاسم...",
    already: "محذوفة", erasedCount: "سجلات تم حذف بياناتها",
    reason: "سبب الحذف (إجباري)", reasonPlaceholder: "مثال: طلب العميل حذف بياناته بتاريخ ...",
    reasonShort: "السبب قصير جدًا — 10 أحرف على الأقل.",
    wipe: "حذف البيانات الشخصية", noSelection: "اختر سجلًا أولًا.", empty: "لا توجد سجلات مطابقة.",
    loading: "جارٍ تحميل السجلات...", loadError: "تعذر تحميل السجلات. تحقق من صلاحيات الحساب.",
    confirmTitle: "تأكيد نهائي", confirmBody: "هذه العملية لا يمكن التراجع عنها. هل تريد حذف البيانات الشخصية نهائيًا لهذا السجل؟",
    confirm: "نعم، احذف نهائيًا", cancel: "إلغاء",
    done: "تم حذف البيانات الشخصية.", alreadyDone: "بيانات هذا السجل محذوفة بالفعل.",
    help: "يُمسح الاسم والرقم الضريبي والهاتف والبريد والعنوان (أو ملاحظات الموظف). الكود وحد الائتمان والراتب وكل فاتورة وقيد ورصيد تبقون كما هم. تُسجَّل العملية في سجل التدقيق باسم من نفّذها وسببها — بدون حفظ القيم المحذوفة.",
    noAccess: "هذه الشاشة تعمل بصلاحية إدارة الأطراف أو إدارة الموارد البشرية. تواصل مع مدير النظام عند الحاجة.",
  },
  en: {
    title: "Data Privacy", subtitle: "Erase a customer or employee personal data on request — invoices, journals and payroll stay intact",
    entityParty: "Customer / supplier / subcontractor", entityEmployee: "Employee",
    pick: "Pick a record", pickHint: "Type the code or name to filter, then choose from the list",
    search: "Search code or name...",
    already: "erased", erasedCount: "records already erased",
    reason: "Reason (required)", reasonPlaceholder: "Example: customer requested erasure on ...",
    reasonShort: "The reason is too short — at least 10 characters.",
    wipe: "Erase personal data", noSelection: "Pick a record first.", empty: "No matching records.",
    loading: "Loading records...", loadError: "Could not load the records. Check account permissions.",
    confirmTitle: "Final confirmation", confirmBody: "This cannot be undone. Erase the personal data of this record permanently?",
    confirm: "Yes, erase permanently", cancel: "Cancel",
    done: "The personal data was erased.", alreadyDone: "This record was already erased.",
    help: "The name, tax number, phone, email and address (or the employee notes) are cleared. The code, credit limit, salary, every invoice, journal and balance stay. The action is written to the audit trail with the actor and the reason — never with the erased values.",
    noAccess: "This screen requires the parties-manage or HR-manage permission. Ask the system administrator.",
  }
};

export default function PrivacyDataSection({ language, isActive = true }: { language: Language; isActive?: boolean }) {
  const ar = language === "ar";
  const t = words[language];
  const [entity, setEntity] = useState<Entity>("party");
  const [parties, setParties] = useState<PartyOption[]>([]);
  const [employees, setEmployees] = useState<EmployeeOption[]>([]);
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState("");
  const [reason, setReason] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function load() {
    if (!supabase) return;
    setLoading(true); setError("");
    try {
      const scope = await getErpScope();
      const [partyResult, employeeResult] = await Promise.all([
        fetchAllRows<PartyOption>(supabase.from("parties").select("id,party_code,name_ar,name_en,is_active,anonymized_at").eq("organization_id", scope.organizationId).order("party_code")),
        fetchAllRows<EmployeeOption>((supabase as any).from("hr_employees").select("id,employee_number,full_name_ar,full_name_en,anonymized_at").eq("branch_id", scope.branchId).order("employee_number"))
      ]);
      if (partyResult.error) throw partyResult.error;
      if (employeeResult.error) throw employeeResult.error;
      setParties(partyResult.data ?? []);
      setEmployees(employeeResult.data ?? []);
    } catch (e) { setError(getDatabaseError(e, language)); }
    finally { setLoading(false); }
  }
  useEffect(() => { if (isActive) void load(); }, [isActive]);

  const activeParties = useMemo(() => parties.filter(p => !p.anonymized_at), [parties]);
  const activeEmployees = useMemo(() => employees.filter(e => !e.anonymized_at), [employees]);
  const needle = query.trim().toLowerCase();
  const partyOptions = useMemo(() => activeParties.filter(p => !needle || [p.party_code, p.name_ar, p.name_en ?? ""].join(" ").toLowerCase().includes(needle)).slice(0, 200), [activeParties, needle]);
  const employeeOptions = useMemo(() => activeEmployees.filter(e => !needle || [e.employee_number, e.full_name_ar, e.full_name_en ?? ""].join(" ").toLowerCase().includes(needle)).slice(0, 200), [activeEmployees, needle]);
  const erasedCount = entity === "party" ? parties.filter(p => p.anonymized_at).length : employees.filter(e => e.anonymized_at).length;
  const selectionLabel = entity === "party"
    ? (() => { const p = parties.find(x => x.id === selectedId); return p ? `${shortDocumentNumber(p.party_code)} · ${ar ? p.name_ar : (p.name_en || p.name_ar)}` : ""; })()
    : (() => { const e = employees.find(x => x.id === selectedId); return e ? `${shortDocumentNumber(e.employee_number)} · ${ar ? e.full_name_ar : (e.full_name_en || e.full_name_ar)}` : ""; })();

  function switchEntity(next: Entity) { setEntity(next); setSelectedId(""); setQuery(""); setNotice(""); setError(""); setReason(""); }
  function askWipe() {
    if (!selectedId) { setError(t.noSelection); return; }
    if (reason.trim().length < 10) { setError(t.reasonShort); return; }
    setError(""); setConfirming(true);
  }
  async function wipe() {
    if (!supabase || !selectedId) return;
    setBusy(true); setError("");
    try {
      const args = entity === "party" ? { p_party_id: selectedId, p_reason: reason.trim() } : { p_employee_id: selectedId, p_reason: reason.trim() };
      const { data, error: rpcError } = await (supabase as any).rpc(entity === "party" ? "anonymize_party" : "anonymize_employee", args);
      if (rpcError) throw rpcError;
      setConfirming(false); setSelectedId(""); setReason("");
      setNotice(data?.already_anonymized ? t.alreadyDone : t.done);
      await load();
    } catch (e) { setError(getDatabaseError(e, language)); setConfirming(false); }
    finally { setBusy(false); }
  }

  return <div>
    <div className="module-toolbar"><div><h2>{t.title}</h2><p>{t.subtitle}</p></div></div>
    <p className="anonymize-warning">{t.help}</p>
    {notice && <div className="notice" role="status"><span className="notice-dot" />{notice}</div>}
    {error && <div className="auth-message error" role="alert">{error}</div>}
    <div className="catalog-form">
      <label className="full">{t.pick}<span className="period-filter-actions" role="group" aria-label={t.pick}>
        <button type="button" className={`catalog-button${entity === "party" ? " selected" : ""}`} onClick={() => switchEntity("party")}>{t.entityParty}</button>
        <button type="button" className={`catalog-button${entity === "employee" ? " selected" : ""}`} onClick={() => switchEntity("employee")}>{t.entityEmployee}</button>
      </span></label>
      <label className="full">{t.search}<input type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder={t.search} /></label>
      {loading ? <div className="empty-state">{t.loading}</div> : <label className="full">{t.pickHint}
        <select value={selectedId} onChange={e => { setSelectedId(e.target.value); setNotice(""); }}>
          <option value="">— {t.pick} —</option>
          {(entity === "party" ? partyOptions.map(p => ({ id: p.id, label: `${shortDocumentNumber(p.party_code)} · ${ar ? p.name_ar : (p.name_en || p.name_ar)}${p.is_active ? "" : (ar ? " (موقوف)" : " (inactive)")}` }))
            : employeeOptions.map(e => ({ id: e.id, label: `${shortDocumentNumber(e.employee_number)} · ${ar ? e.full_name_ar : (e.full_name_en || e.full_name_ar)}` })))
            .map(option => <option key={option.id} value={option.id}>{option.label}</option>)}
        </select>
        {!loading && !(entity === "party" ? partyOptions : employeeOptions).length && <small>{t.empty}</small>}
      </label>}
      <label className="full">{t.reason}<textarea rows={2} value={reason} onChange={e => { setReason(e.target.value); setError(""); }} placeholder={t.reasonPlaceholder} /></label>
    </div>
    <div className="catalog-form-actions">
      <span style={{ flex: 1, fontSize: 12, color: "var(--erp-muted)" }}>{erasedCount} {t.erasedCount}</span>
      <button type="button" className="catalog-button danger" disabled={busy || !selectedId || reason.trim().length < 10} onClick={askWipe}><ShieldOff size={15} />{t.wipe}</button>
    </div>
    {confirming && <div className="modal-backdrop" role="presentation" onMouseDown={e => { if (e.target === e.currentTarget && !busy) setConfirming(false); }}>
      <div className="catalog-modal" role="dialog" aria-modal="true" aria-labelledby="privacy-confirm-title">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div><h2 id="privacy-confirm-title">{t.confirmTitle}</h2><p>{selectionLabel}</p></div>
          <button className="catalog-button icon-only-action" onClick={() => setConfirming(false)} disabled={busy} title={t.cancel} aria-label={t.cancel}><X size={17} /></button>
        </div>
        <p className="anonymize-warning">{t.confirmBody}</p>
        <div className="catalog-form-actions">
          <button type="button" className="catalog-button" onClick={() => setConfirming(false)} disabled={busy}>{t.cancel}</button>
          <button type="button" className="catalog-button danger" onClick={() => void wipe()} disabled={busy}><ShieldOff size={15} />{busy ? "…" : t.confirm}</button>
        </div>
      </div>
    </div>}
  </div>;
}
