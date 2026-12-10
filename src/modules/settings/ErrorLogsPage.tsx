import { useEffect, useMemo, useRef, useState } from "react";
import { Bug, Eye, Trash2, X } from "lucide-react";
import type { Language } from "../../i18n";
import { supabase } from "../../lib/supabase";
import { getDatabaseError } from "../../lib/erp";
import DateRangeFilter from "../../components/DateRangeFilter";
import PlaceholderSelect from "../../components/PlaceholderSelect";

type ErrorLogRow = {
  id: string;
  occurred_at: string;
  level: string;
  source: string;
  message: string;
  stack: string | null;
  page_url: string | null;
  page_key: string | null;
  user_id: string | null;
  user_agent: string | null;
  context: Record<string, unknown> | null;
};

const copy = {
  ar: {
    title: "سجل الأخطاء",
    subtitle: "كل خطأ برمجي يحدث في البرنامج يُسجَّل هنا تلقائياً. راجِع الأخطاء يومياً، صحِّح السبب، ثم امسح السجل.",
    total: "إجمالي الأخطاء",
    today: "أخطاء اليوم",
    latest: "آخر خطأ",
    search: "ابحث في رسالة الخطأ أو التفاصيل أو الصفحة...",
    allSources: "كل المصادر",
    time: "الوقت",
    source: "المصدر",
    page: "الصفحة",
    user: "المستخدم",
    message: "الخطأ",
    actions: "الإجراءات",
    details: "التفاصيل",
    clear: "مسح الأخطاء",
    clearTitle: "مسح سجل الأخطاء",
    clearBody: "سيتم حذف كل الأخطاء المسجلة حالياً نهائياً. لا تستخدم المسح إلا بعد مراجعة الأخطاء وتصحيح أسبابها.",
    cancel: "إلغاء",
    confirmClear: "مسح الكل",
    empty: "لا توجد أخطاء مسجلة.",
    loading: "جارٍ تحميل سجل الأخطاء...",
    cleared: "تم مسح سجل الأخطاء.",
    noUser: "—",
    stack: "Stack trace",
    context: "بيانات إضافية",
    userAgent: "المتصفح",
    url: "الرابط",
    config: "اتصال قاعدة البيانات غير متاح.",
    loadFailed: "تعذر تحميل سجل الأخطاء.",
    sourceLabels: {
      "window.onerror": "خطأ غير مُعالج",
      unhandledrejection: "وعد مرفوض غير مُعالج",
      "react-boundary": "انهيار شاشة",
      "service-worker": "تسجيل Service Worker",
    } as Record<string, string>,
  },
  en: {
    title: "Error Log",
    subtitle: "Every programming error in the application is recorded here automatically. Review daily, fix the cause, then clear the log.",
    total: "Total errors",
    today: "Today's errors",
    latest: "Latest error",
    search: "Search the message, details or page...",
    allSources: "All sources",
    time: "Time",
    source: "Source",
    page: "Page",
    user: "User",
    message: "Error",
    actions: "Actions",
    details: "Details",
    clear: "Clear errors",
    clearTitle: "Clear error log",
    clearBody: "All currently recorded errors will be permanently deleted. Clear only after reviewing the errors and fixing their causes.",
    cancel: "Cancel",
    confirmClear: "Clear all",
    empty: "No errors recorded.",
    loading: "Loading error log...",
    cleared: "Error log cleared.",
    noUser: "—",
    stack: "Stack trace",
    context: "Context",
    userAgent: "Browser",
    url: "URL",
    config: "Database connection is unavailable.",
    loadFailed: "Could not load the error log.",
    sourceLabels: {
      "window.onerror": "Uncaught error",
      unhandledrejection: "Unhandled rejection",
      "react-boundary": "Screen crash",
      "service-worker": "Service Worker registration",
    } as Record<string, string>,
  },
};

function formatDateTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(date.getDate())}/${pad(date.getMonth() + 1)}/${date.getFullYear()} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

export default function ErrorLogsPage({ language, canClear }: { language: Language; canClear: boolean }) {
  const ar = language === "ar";
  const t = copy[language];
  const db = supabase as any;
  const [rows, setRows] = useState<ErrorLogRow[]>([]);
  const [userNames, setUserNames] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [search, setSearch] = useState("");
  const [sourceFilter, setSourceFilter] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [selected, setSelected] = useState<ErrorLogRow | null>(null);
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);
  const [clearing, setClearing] = useState(false);

  async function load() {
    if (!db) { setError(t.config); setLoading(false); return; }
    setLoading(true);
    setError("");
    try {
      const result = await db.from("error_logs").select("id,occurred_at,level,source,message,stack,page_url,page_key,user_id,user_agent,context").order("occurred_at", { ascending: false }).limit(500);
      if (result.error) throw result.error;
      const data = (result.data || []) as ErrorLogRow[];
      setRows(data);
      const userIds = [...new Set(data.map((row) => row.user_id).filter(Boolean))] as string[];
      if (userIds.length) {
        const profiles = await db.from("profiles").select("id,username,display_name").in("id", userIds);
        if (!profiles.error) {
          const names: Record<string, string> = {};
          for (const profile of profiles.data || []) names[profile.id] = profile.username || profile.display_name || profile.id.slice(0, 8);
          setUserNames(names);
        }
      }
    } catch (e) {
      setError(getDatabaseError(e, language));
    } finally {
      setLoading(false);
    }
  }

  const loadRef = useRef(load);
  loadRef.current = load;
  useEffect(() => { void load(); }, [language]); // eslint-disable-line react-hooks/exhaustive-deps

  // Live updates while the panel is open (new errors arrive / cleared elsewhere).
  useEffect(() => {
    if (!db) return;
    const channel = db.channel("ms-error-logs-panel")
      .on("postgres_changes", { event: "*", schema: "public", table: "error_logs" }, () => { void loadRef.current(); })
      .subscribe();
    return () => { void db.removeChannel(channel); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const sources = useMemo(() => [...new Set(rows.map((row) => row.source))].sort(), [rows]);
  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return rows.filter((row) => {
      if (sourceFilter && row.source !== sourceFilter) return false;
      const day = row.occurred_at.slice(0, 10);
      if (dateFrom && day < dateFrom) return false;
      if (dateTo && day > dateTo) return false;
      if (needle && ![row.message, row.stack || "", row.page_key || "", row.page_url || "", row.source].join(" ").toLowerCase().includes(needle)) return false;
      return true;
    });
  }, [rows, search, sourceFilter, dateFrom, dateTo]);

  const todayCount = useMemo(() => {
    const today = new Date().toISOString().slice(0, 10);
    return rows.filter((row) => row.occurred_at.slice(0, 10) === today).length;
  }, [rows]);

  async function clearAll() {
    if (!db || !canClear) return;
    setClearing(true);
    setError("");
    setNotice("");
    try {
      const result = await db.from("error_logs").delete().not("id", "is", null);
      if (result.error) throw result.error;
      setConfirmClearOpen(false);
      setRows([]);
      setSelected(null);
      setNotice(t.cleared);
    } catch (e) {
      setError(getDatabaseError(e, language));
    } finally {
      setClearing(false);
    }
  }

  const sourceLabel = (source: string) => t.sourceLabels[source] || source;

  return (
    <div>
      <div className="module-toolbar" style={{ padding: 0, margin: "0 0 14px" }}>
        <div>
          <h2>{t.title}</h2>
          <p>{t.subtitle}</p>
        </div>
        <div className="catalog-actions">
          <button type="button" className="catalog-button" disabled={!canClear || clearing || !rows.length} onClick={() => setConfirmClearOpen(true)}>
            <Trash2 size={15} />{t.clear}
          </button>
        </div>
      </div>
      <div className="catalog-summary">
        <article><span>{t.total}</span><strong>{rows.length.toLocaleString("en-US")}</strong></article>
        <article><span>{t.today}</span><strong>{todayCount.toLocaleString("en-US")}</strong></article>
        <article><span>{t.latest}</span><strong>{rows[0] ? formatDateTime(rows[0].occurred_at) : "—"}</strong></article>
      </div>
      <div className="report-filters">
        <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t.search} aria-label={t.search} />
        <PlaceholderSelect value={sourceFilter} hint={t.allSources} label={t.source} onChange={(e) => setSourceFilter(e.target.value)}>
          {sources.map((source) => <option key={source} value={source}>{sourceLabel(source)}</option>)}
        </PlaceholderSelect>
        <DateRangeFilter language={language} onChange={(from, to) => { setDateFrom(from); setDateTo(to); }} />
      </div>
      {error && <div className="auth-message error" role="alert">{error}</div>}
      {notice && <div className="auth-message success">{notice}</div>}
      <div className="table-wrap">
        <table>
          <thead>
            <tr><th>{t.time}</th><th>{t.source}</th><th>{t.page}</th><th>{t.user}</th><th>{t.message}</th><th>{t.actions}</th></tr>
          </thead>
          <tbody>
            {filtered.map((row) => (
              <tr key={row.id}>
                <td>{formatDateTime(row.occurred_at)}</td>
                <td><span className="type-chip">{sourceLabel(row.source)}</span></td>
                <td>{row.page_key || "—"}</td>
                <td>{row.user_id ? (userNames[row.user_id] || row.user_id.slice(0, 8)) : t.noUser}</td>
                <td dir="auto" style={{ maxWidth: 420 }}>{row.message}</td>
                <td>
                  <button type="button" className="catalog-button" onClick={() => setSelected(row)}>
                    <Eye size={15} />{t.details}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr><th>{ar ? "الإجمالي" : "Total"}: {filtered.length.toLocaleString("en-US")}</th><th /><th /><th /><th /><th /></tr>
          </tfoot>
        </table>
        {loading && <div className="empty-state">{t.loading}</div>}
        {!loading && !filtered.length && <div className="empty-state">{t.empty}</div>}
      </div>

      {selected && (
        <div className="modal-backdrop" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) setSelected(null); }}>
          <div className="catalog-modal wide" role="dialog" aria-modal="true" aria-label={t.title}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}><Bug size={19} /><h2>{t.details}</h2></div>
              <button type="button" className="catalog-button icon-only-action" onClick={() => setSelected(null)} aria-label={t.cancel}><X size={17} /></button>
            </div>
            <div className="document-detail-meta">
              <div><small>{t.time}</small><strong>{formatDateTime(selected.occurred_at)}</strong></div>
              <div><small>{t.source}</small><strong>{sourceLabel(selected.source)}</strong></div>
              <div><small>{t.page}</small><strong>{selected.page_key || "—"}</strong></div>
              <div><small>{t.user}</small><strong>{selected.user_id ? (userNames[selected.user_id] || selected.user_id) : t.noUser}</strong></div>
            </div>
            <p dir="auto" style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{selected.message}</p>
            {selected.stack && (
              <>
                <h3>{t.stack}</h3>
                <pre dir="ltr" style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere", fontSize: 12, maxHeight: 280, overflow: "auto" }}>{selected.stack}</pre>
              </>
            )}
            {selected.context && Object.keys(selected.context).length > 0 && (
              <>
                <h3>{t.context}</h3>
                <pre dir="ltr" style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere", fontSize: 12, maxHeight: 200, overflow: "auto" }}>{JSON.stringify(selected.context, null, 2)}</pre>
              </>
            )}
            {selected.page_url && <p><strong>{t.url}:</strong> <span dir="ltr">{selected.page_url}</span></p>}
            {selected.user_agent && <p><strong>{t.userAgent}:</strong> <span dir="ltr">{selected.user_agent}</span></p>}
            <div className="catalog-form-actions">
              <button type="button" className="catalog-button" onClick={() => setSelected(null)}>{t.cancel}</button>
            </div>
          </div>
        </div>
      )}

      {confirmClearOpen && (
        <div className="modal-backdrop" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget && !clearing) setConfirmClearOpen(false); }}>
          <div className="catalog-modal" role="dialog" aria-modal="true" aria-label={t.clearTitle}>
            <h2>{t.clearTitle}</h2>
            <p>{t.clearBody}</p>
            <p><strong>{rows.length.toLocaleString("en-US")}</strong></p>
            <div className="catalog-form-actions">
              <button type="button" className="catalog-button" disabled={clearing} onClick={() => setConfirmClearOpen(false)}>{t.cancel}</button>
              <button type="button" className="catalog-button signout-button" disabled={clearing} onClick={() => void clearAll()}>{clearing ? "…" : t.confirmClear}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
