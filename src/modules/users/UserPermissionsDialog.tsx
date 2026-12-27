import { useEffect, useMemo, useState } from "react";
import { ShieldCheck, X } from "lucide-react";
import type { Language } from "../../i18n";
import { supabase } from "../../lib/supabase";
import { getDatabaseError } from "../../lib/erp";

type BranchRef = { id: string; name_ar: string; name_en: string | null };
type MatrixRow = {
  module_code: string;
  permission_code: string;
  description_ar: string;
  description_en: string;
  level: "none" | "read" | "write";
  override_level: "none" | "read" | "write" | null;
};
type Level = "inherit" | "none" | "read" | "write";

const SECTIONS: Record<string, { ar: string; en: string }> = {
  dashboard: { ar: "لوحة التحكم", en: "Dashboard" },
  sales: { ar: "المبيعات", en: "Sales" },
  purchases: { ar: "المشتريات", en: "Purchases" },
  parties: { ar: "العملاء والموردون", en: "Customers & Suppliers" },
  products: { ar: "الأصناف", en: "Products" },
  warehouses: { ar: "المخازن", en: "Warehouses" },
  inventory: { ar: "حركات وأرصدة المخزون", en: "Inventory" },
  production: { ar: "التصنيع الداخلي", en: "In-house Manufacturing" },
  subcontracting: { ar: "التصنيع لدى الغير", en: "Subcontracting" },
  quality: { ar: "الجودة", en: "Quality" },
  accounting: { ar: "الحسابات", en: "Accounting" },
  treasury: { ar: "الخزينة والبنوك", en: "Treasury & Banks" },
  hr: { ar: "الموارد البشرية", en: "Human Resources" },
  reports: { ar: "التقارير", en: "Reports" },
  users: { ar: "المستخدمون والصلاحيات", en: "Users & Permissions" },
  settings: { ar: "الإعدادات", en: "Settings" }
};

const words = {
  ar: {
    title: "صلاحيات الإجراءات", subtitle: "حدد لكل إجراء: مخفي / يقرأ فقط / يقرأ ويكتب. «يرث» يعني اتباع مستوى القسم أو صلاحية الدور.",
    section: "القسم", action: "الإجراء", effective: "الفعلي", inherit: "يرث", none: "مخفي / ممنوع", read: "يقرأ فقط", write: "يقرأ ويكتب",
    allRead: "القسم كله قراءة", allWrite: "القسم كله كتابة", hideSection: "إخفاء القسم", resetSection: "إرجاع للوراثة",
    save: "حفظ الصلاحيات", cancel: "إغلاق", saved: "تم حفظ الصلاحيات.", loading: "جارٍ تحميل الصلاحيات...",
    branch: "الفرع", noBranch: "لا يوجد فرع مسند لهذا المستخدم.", fail: "تعذر تحميل الصلاحيات — تحقق من صلاحية إدارة المستخدمين.",
    hiddenHint: "القسم المخفي لا يظهر في القائمة الجانبية، وأي إجراء «مخفي» يظهر باهتًا وغير قابل للضغط.", count: "إجراءات ممنوحة",
    noChanges: "لا توجد تغييرات للحفظ.", self: "لا يمكنك تعديل صلاحياتك أنت."
  },
  en: {
    title: "Action permissions", subtitle: "Set each action to hidden / read-only / read & write. Inherit follows the section level or the role grant.",
    section: "Section", action: "Action", effective: "Effective", inherit: "Inherit", none: "Hidden / denied", read: "Read only", write: "Read & write",
    allRead: "Whole section read", allWrite: "Whole section write", hideSection: "Hide section", resetSection: "Back to inherit",
    save: "Save permissions", cancel: "Close", saved: "Permissions saved.", loading: "Loading permissions...",
    branch: "Branch", noBranch: "This user has no assigned branch.", fail: "Could not load permissions — check the users-manage permission.",
    hiddenHint: "A hidden section disappears from the sidebar, and a hidden action is shown greyed out and cannot be pressed.", count: "granted actions",
    noChanges: "Nothing to save.", self: "You cannot change your own permissions."
  }
};

export default function UserPermissionsDialog({ language, userId, userName, branches, onClose }: {
  language: Language; userId: string; userName: string; branches: BranchRef[]; onClose: () => void;
}) {
  const ar = language === "ar";
  const t = words[language];
  const [branchId, setBranchId] = useState(branches[0]?.id ?? "");
  const [rows, setRows] = useState<MatrixRow[]>([]);
  const [actionDraft, setActionDraft] = useState<Record<string, Level>>({});
  const [sectionDraft, setSectionDraft] = useState<Record<string, Level>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function load(branch: string) {
    if (!supabase || !branch) { setLoading(false); return; }
    setLoading(true); setError("");
    try {
      const { data, error: rpcError } = await (supabase as any).rpc("get_user_permission_matrix", { p_user_id: userId, p_branch_id: branch });
      if (rpcError) throw rpcError;
      const matrix = (data ?? []) as MatrixRow[];
      setRows(matrix);
      setSectionDraft({});
      setActionDraft(Object.fromEntries(matrix.map(row => [row.permission_code, "inherit" as Level])));
    } catch (e) { setError(getDatabaseError(e, language) || t.fail); }
    finally { setLoading(false); }
  }
  useEffect(() => { void load(branchId); }, [branchId, userId]);

  const grouped = useMemo(() => {
    const map = new Map<string, MatrixRow[]>();
    for (const row of rows) map.set(row.module_code, [...(map.get(row.module_code) ?? []), row]);
    return [...map.entries()].sort((a, b) => (SECTIONS[a[0]]?.[ar ? "ar" : "en"] ?? a[0]).localeCompare(SECTIONS[b[0]]?.[ar ? "ar" : "en"] ?? b[0]));
  }, [rows, ar]);

  const levelOf = (row: MatrixRow): Level => actionDraft[row.permission_code] ?? "inherit";
  const effectiveOf = (row: MatrixRow, level: Level) => {
    if (level !== "inherit") return level === "read" && !row.permission_code.endsWith(".view") ? "none" : level;
    return row.level;
  };
  const sectionOverrideOf = (moduleCode: string): Level => sectionDraft[moduleCode] ?? "inherit";
  const setSection = (moduleCode: string, level: Level) => {
    setSectionDraft(current => ({ ...current, [moduleCode]: level }));
    const codes = (grouped.find(([code]) => code === moduleCode)?.[1] ?? []).map(row => row.permission_code);
    setActionDraft(current => {
      const next = { ...current };
      for (const code of codes) next[code] = level === "inherit" ? "inherit" : level === "none" ? "inherit" : level;
      return next;
    });
  };
  const granted = rows.filter(row => effectiveOf(row, levelOf(row)) !== "none").length;

  async function save() {
    if (!supabase) return;
    const actions = Object.entries(actionDraft).filter(([, level]) => level !== "inherit").map(([code, level]) => ({ code, level }));
    const sections = Object.entries(sectionDraft).filter(([, level]) => level !== "inherit").map(([module_code, level]) => ({ module_code, level }));
    if (!actions.length && !sections.length) { setNotice(t.noChanges); return; }
    setSaving(true); setError(""); setNotice("");
    try {
      const { error: rpcError } = await (supabase as any).rpc("save_user_action_permissions", {
        p_user_id: userId, p_branch_id: branchId, p_entries: actions, p_module_levels: sections
      });
      if (rpcError) throw rpcError;
      setNotice(t.saved);
      await load(branchId);
    } catch (e) { setError(getDatabaseError(e, language)); }
    finally { setSaving(false); }
  }

  const levelOptions: { value: Level; label: string }[] = [
    { value: "inherit", label: t.inherit }, { value: "none", label: t.none },
    { value: "read", label: t.read }, { value: "write", label: t.write }
  ];
  const effectiveLabel = (level: string) => level === "none" ? t.none : level === "read" ? t.read : t.write;

  return <div className="modal-backdrop" role="presentation" onMouseDown={e => { if (e.target === e.currentTarget && !saving) onClose(); }}>
    <div className="catalog-modal wide user-modal" role="dialog" aria-modal="true" aria-labelledby="permissions-title">
      <div className="user-modal-head">
        <div><h2 id="permissions-title">{t.title}</h2><p>{userName} — {t.subtitle}</p></div>
        <button className="catalog-button icon-only-action" onClick={onClose} disabled={saving} title={t.cancel} aria-label={t.cancel}><X size={17} /></button>
      </div>

      {branches.length > 1 && <div className="catalog-form"><label className="full">{t.branch}
        <select value={branchId} onChange={e => setBranchId(e.target.value)}>
          {branches.map(branch => <option key={branch.id} value={branch.id}>{ar ? branch.name_ar : (branch.name_en || branch.name_ar)}</option>)}
        </select>
      </label></div>}
      {!branches.length && <div className="empty-state">{t.noBranch}</div>}

      <p className="anonymize-warning">{t.hiddenHint}</p>
      {notice && <div className="auth-message success">{notice}</div>}
      {error && <div className="auth-message error" role="alert">{error}</div>}
      {loading && <div className="empty-state">{t.loading}</div>}

      {!loading && !!branches.length && <div className="permission-sections">
        {grouped.map(([moduleCode, moduleRows]) => <section key={moduleCode} className="permission-section">
          <header>
            <div><h3>{SECTIONS[moduleCode]?.[ar ? "ar" : "en"] ?? moduleCode}</h3>
              <small>{moduleRows.length} · {moduleRows.filter(row => effectiveOf(row, levelOf(row)) !== "none").length} {t.count}</small></div>
            <div className="catalog-actions">
              <select aria-label={t.section} value={sectionOverrideOf(moduleCode)} onChange={e => setSection(moduleCode, e.target.value as Level)}>
                {levelOptions.map(option => <option key={option.value} value={option.value}>{option.value === "inherit" ? `${t.section}: ${t.inherit}` : option.label}</option>)}
              </select>
              <button type="button" className="catalog-button" onClick={() => setSection(moduleCode, "read")}>{t.allRead}</button>
              <button type="button" className="catalog-button" onClick={() => setSection(moduleCode, "write")}>{t.allWrite}</button>
              <button type="button" className="catalog-button" onClick={() => setSection(moduleCode, "none")}>{t.hideSection}</button>
            </div>
          </header>
          <div className="permission-actions">
            {moduleRows.map(row => {
              const current = levelOf(row);
              return <label key={row.permission_code}>
                <span>{ar ? row.description_ar : row.description_en}</span>
                <select value={current} onChange={e => setActionDraft(draft => ({ ...draft, [row.permission_code]: e.target.value as Level }))}>
                  {levelOptions.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
                </select>
                <em data-level={effectiveOf(row, current)}>{t.effective}: {effectiveLabel(effectiveOf(row, current))}</em>
              </label>;
            })}
          </div>
        </section>)}
      </div>}

      <div className="catalog-form-actions">
        <span style={{ flex: 1, fontSize: 12, color: "var(--erp-muted)" }}><ShieldCheck size={14} /> {granted} {t.count}</span>
        <button type="button" className="catalog-button" onClick={onClose} disabled={saving}>{t.cancel}</button>
        <button type="button" className="catalog-button primary" onClick={() => void save()} disabled={saving || loading || !branches.length}><ShieldCheck size={15} />{saving ? "…" : t.save}</button>
      </div>
    </div>
  </div>;
}
