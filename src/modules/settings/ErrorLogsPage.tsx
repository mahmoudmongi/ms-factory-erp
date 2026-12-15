import { useEffect, useMemo, useRef, useState } from "react";
import { Bug, Eye, X } from "lucide-react";
import { translations, type Language } from "../../i18n";
import { supabase } from "../../lib/supabase";
import { getDatabaseError, fetchRowsInChunks, localDateString } from "../../lib/erp";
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
    subtitle: "كل خطأ برمجي يحدث في البرنامج يُسجَّل هنا تلقائياً مع عدّاد تكرار. تُراجَع الأخطاء وتُصحَّح أسبابها وتُمسح تلقائياً كل يوم 5 صباحاً بتوقيت القاهرة ضمن مهمة يومية، وهذه الشاشة للاطّلاع فقط.",
    total: "إجمالي الأخطاء",
    totalOccurrences: "إجمالي التكرارات",
    today: "أخطاء اليوم",
    latest: "آخر خطأ",
    search: "ابحث في الخطأ أو الصفحة...",
    allSources: "كل المصادر",
    time: "الوقت",
    source: "المصدر",
    category: "التصنيف",
    page: "الصفحة",
    user: "المستخدم",
    message: "الخطأ",
    occurrences: "مرات التكرار",
    actions: "الإجراءات",
    details: "التفاصيل",
    cancel: "إلغاء",
    retry: "إعادة المحاولة",
    close: "إغلاق",
    empty: "لا توجد أخطاء مسجلة.",
    loading: "جارٍ تحميل سجل الأخطاء...",
    noUser: "—",
    explainTitle: "شرح الخطأ بلغة بسيطة",
    screenName: "الشاشة",
    whatHappened: "ماذا حدث",
    suggestedAction: "الإجراء المقترح",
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
    subtitle: "Every programming error in the application is recorded here automatically with an occurrence counter. Errors are reviewed, their causes fixed, and the log cleared automatically every day at 5:00 AM Cairo time as a daily task; this screen is view-only.",
    total: "Total errors",
    totalOccurrences: "Total occurrences",
    today: "Today's errors",
    latest: "Latest error",
    search: "Search the error or page...",
    allSources: "All sources",
    time: "Time",
    source: "Source",
    category: "Category",
    page: "Page",
    user: "User",
    message: "Error",
    occurrences: "Occurrences",
    actions: "Actions",
    details: "Details",
    cancel: "Cancel",
    retry: "Retry",
    close: "Close",
    empty: "No errors recorded.",
    loading: "Loading error log...",
    noUser: "—",
    explainTitle: "Plain-language explanation",
    screenName: "Screen",
    whatHappened: "What happened",
    suggestedAction: "Suggested action",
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
  const hours24 = date.getHours();
  const meridiem = hours24 >= 12 ? "PM" : "AM";
  const hours12 = hours24 % 12 || 12;
  return `${pad(date.getDate())}/${pad(date.getMonth() + 1)}/${date.getFullYear()} ${pad(hours12)}:${pad(date.getMinutes())} ${meridiem}`;
}

/** Screen name shown in the app's own language for a stored ?page= key. */
function screenNameFor(pageKey: string | null, language: Language): string {
  if (!pageKey) return "—";
  const labels = translations[language] as Record<string, string>;
  return labels[pageKey] || pageKey;
}

/** Plain-language explanation of a logged error: which screen, what it means, what to do. */
function explainError(row: ErrorLogRow, language: Language): { screen: string; what: string; action: string } {
  const ar = language === "ar";
  const screen = screenNameFor(row.page_key, language);
  const pick = (arabic: string, english: string) => (ar ? arabic : english);
  const text = `${row.message} ${row.stack || ""}`;
  if (/ChunkLoadError|dynamically imported module|Importing a module script failed|Failed to fetch dynamically/i.test(text)) {
    return {
      screen,
      what: pick("حدث هذا غالباً لأن المتصفح كان يحمّل ملفات نسخة قديمة من البرنامج بعد نشر تحديث جديد، فلم يجد أحد الملفات التي تغيّر اسمها.", "This usually happens when the browser was loading files from an older app version right after a new deployment, so a renamed file was not found."),
      action: pick("أعد تحميل الصفحة وغالباً لن يتكرر. الأخطاء المتكررة تعالجها المراجعة اليومية التلقائية وتصحّح أسبابها ثم تمسح سجلها.", "Reload the page; it usually will not recur. Recurring errors are handled by the automatic daily review, which fixes their causes and clears them."),
    };
  }
  if (/ResizeObserver loop/i.test(text)) {
    return {
      screen,
      what: pick("تنبيه شكلي من المتصفح عن حلقة تغيير حجم مؤقتة، ولا يؤثر عادة على استخدام الشاشة.", "A harmless browser layout notice about a temporary resize loop; it normally does not affect using the screen."),
      action: pick("غالباً لا يحتاج أي إجراء. إن تكرر كثيراً ستعالجه المراجعة اليومية التلقائية.", "Usually needs no action. If it repeats often, the automatic daily review will handle it."),
    };
  }
  if (/Failed to fetch|NetworkError|Load failed|Network request failed/i.test(text)) {
    return {
      screen,
      what: pick("تعذّر الوصول إلى خادم قاعدة البيانات أو الشبكة أثناء تنفيذ الشاشة، فتوقف الطلب قبل اكتماله.", "The app could not reach the database server or network while the screen was running, so the request stopped before completing."),
      action: pick("تحقق من اتصال الإنترنت ومن حالة خدمة قاعدة البيانات، ثم أعد تحميل الشاشة.", "Check the internet connection and database service status, then reload the screen."),
    };
  }
  if (/Cannot read propert|is not a function|not an object|undefined is not/i.test(text)) {
    return {
      screen,
      what: pick("حاولت الشاشة قراءة بيانات أو استدعاء دالة غير موجودة (غالباً لأن البيانات لم تُحمّل بعد أو تغيّرت بنيتها)، فتوقفت عن العمل.", "The screen tried to read missing data or call a missing function (usually because data had not loaded yet or its shape changed), so it stopped."),
      action: pick("سيُفحص هذا الخطأ في المراجعة اليومية التلقائية ويُحدَّد موضعه الدقيق من بياناته التقنية المحفوظة، ثم يُصحَّح السبب ويُمسح سجلّه.", "This error will be examined in the automatic daily review, pinpointed from its stored technical data, then fixed and cleared."),
    };
  }
  if (/PGRST|permission denied|violates|foreign key|42P01|42501|23503|PostgREST/i.test(text)) {
    return {
      screen,
      what: pick("رفضت قاعدة البيانات العملية (صلاحيات غير كافية، أو سجل مرتبط ببيانات أخرى، أو جدول/دالة غير موجودة في هذه البيئة).", "The database refused the operation (insufficient permission, a record linked to other data, or a missing table/function in this environment)."),
      action: pick("سيُفحص كود الخطأ في المراجعة اليومية التلقائية، وتُتحقق الصلاحيات والجداول والدوال المطلوبة، ويُصحَّح السبب ثم يُمسح السجل.", "The daily automatic review will examine the error code, verify the required permissions, tables and functions, then fix the cause and clear the log."),
    };
  }
  return {
    screen,
    what: pick("خطأ برمجي أثناء تنفيذ هذه الشاشة في المتصفح. ستتم مراجعته وتصحيحه تلقائياً ضمن مهمة المراجعة اليومية (5 صباحاً بتوقيت القاهرة).", "A programming error while this screen was running in the browser. It will be reviewed and fixed automatically by the daily review task (5:00 AM Cairo time)."),
    action: pick("لا حاجة لأي إجراء منك. ستُراجَع بيانات الخطأ التقنية المحفوظة، ويُصحَّح السبب، ثم يُمسح السجل بعد الإصلاح.", "No action needed from you. The stored technical data will be reviewed, the cause fixed, and the log cleared afterwards."),
  };
}

export default function ErrorLogsPage({ language, isActive = true }: { language: Language; isActive?: boolean }) {
  const ar = language === "ar";
  const t = copy[language];
  const db = supabase as any;
  const [rows, setRows] = useState<ErrorLogRow[]>([]);
  const [userNames, setUserNames] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [sourceFilter, setSourceFilter] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [selected, setSelected] = useState<ErrorLogRow | null>(null);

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
        const profiles = await fetchRowsInChunks<any>((chunk) => db.from("profiles").select("id,username,display_name").in("id", chunk), userIds);
        if (!profiles.error) {
          const names: Record<string, string> = {};
          for (const profile of profiles.data || []) { const displayName = profile.username || profile.display_name; if (displayName) names[profile.id] = displayName; }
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
  const isActiveRef = useRef(isActive);
  isActiveRef.current = isActive;
  useEffect(() => { if (isActive) void load(); }, [language, isActive]); // eslint-disable-line react-hooks/exhaustive-deps

  // Live updates while the panel is open (new errors arrive / cleared elsewhere).
  // While the host workspace is hidden, reloads are deferred to activation
  // (the load effect above re-runs when isActive flips back).
  useEffect(() => {
    if (!db) return;
    const channel = db.channel("ms-error-logs-panel")
      .on("postgres_changes", { event: "*", schema: "public", table: "error_logs" }, () => { if (isActiveRef.current) void loadRef.current(); })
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
      if (needle && ![row.message, row.page_key || "", row.source].join(" ").toLowerCase().includes(needle)) return false;
      return true;
    });
  }, [rows, search, sourceFilter, dateFrom, dateTo]);

  // Identical errors are aggregated into one row with an occurrence counter.
  const groupKey = (row: ErrorLogRow) => String(row.context?.fingerprint || `${row.source}|${row.page_key || ""}|${row.message}`);
  const categoryLabel = (row: ErrorLogRow) => {
    const category = String(row.context?.category || "");
    const labels: Record<string, [string, string]> = {
      network: ["شبكة", "Network"], "chunk-load": ["تحميل ملفات", "Chunk load"], validation: ["تحقق", "Validation"],
      database: ["قاعدة بيانات", "Database"], permission: ["صلاحيات", "Permission"], runtime: ["تشغيل", "Runtime"], unknown: ["غير مصنّف", "Unknown"],
    };
    const pair = labels[category];
    return pair ? (ar ? pair[0] : pair[1]) : "—";
  };
  const groups = useMemo(() => {
    const map = new Map<string, { key: string; count: number; latest: ErrorLogRow }>();
    for (const row of filtered) {
      const key = groupKey(row);
      const existing = map.get(key);
      if (existing) existing.count += 1;
      else map.set(key, { key, count: 1, latest: row });
    }
    return [...map.values()];
  }, [filtered]);

  const totalDistinct = useMemo(() => new Set(rows.map((row) => groupKey(row))).size, [rows]);
  const todayCount = useMemo(() => {
    const today = localDateString();
    return new Set(rows.filter((row) => localDateString(new Date(row.occurred_at)) === today).map((row) => groupKey(row))).size;
  }, [rows]);

  const sourceLabel = (source: string) => t.sourceLabels[source] || source;
  const explanation = selected ? explainError(selected, language) : null;

  return (
    <div className="error-logs-page">
      <div className="module-toolbar" style={{ padding: 0, margin: "0 0 14px" }}>
        <div>
          <h2>{t.title}</h2>
          <p>{t.subtitle}</p>
        </div>
      </div>
      <div className="catalog-summary">
        <article><span>{t.total}</span><strong>{totalDistinct.toLocaleString("en-US")}</strong></article>
        <article><span>{t.today}</span><strong>{todayCount.toLocaleString("en-US")}</strong></article>
        <article><span>{t.latest}</span><strong>{rows[0] ? formatDateTime(rows[0].occurred_at) : "—"}</strong></article>
        <article><span>{t.totalOccurrences}</span><strong>{rows.length.toLocaleString("en-US")}</strong></article>
      </div>
      <div className="report-filters">
        <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t.search} aria-label={t.search} />
        <PlaceholderSelect value={sourceFilter} hint={t.allSources} label={t.source} language={language} onChange={(e) => setSourceFilter(e.target.value)}>
          {sources.map((source) => <option key={source} value={source}>{sourceLabel(source)}</option>)}
        </PlaceholderSelect>
        <DateRangeFilter language={language} value={{ from: dateFrom, to: dateTo }} onChange={(from, to) => { setDateFrom(from); setDateTo(to); }} />
      </div>
      {error && <div className="auth-message error" role="alert">{error} <button type="button" className="catalog-button" onClick={() => void load()}>{t.retry}</button></div>}
      <div className="table-wrap">
        <table>
          <thead>
            <tr><th>{t.time}</th><th>{t.source}</th><th>{t.category}</th><th>{t.page}</th><th>{t.user}</th><th>{t.message}</th><th>{t.occurrences}</th><th>{t.actions}</th></tr>
          </thead>
          <tbody>
            {groups.map((group) => (
              <tr key={group.key}>
                <td style={{ whiteSpace: "nowrap" }}>{formatDateTime(group.latest.occurred_at)}</td>
                <td><span className="type-chip">{sourceLabel(group.latest.source)}</span></td>
                <td><span className="type-chip">{categoryLabel(group.latest)}</span></td>
                <td>{screenNameFor(group.latest.page_key, language)}</td>
                <td>{group.latest.user_id ? (userNames[group.latest.user_id] || t.noUser) : t.noUser}</td>
                <td dir="auto" style={{ maxWidth: 420 }}>{explainError(group.latest, language).what}</td>
                <td><span className="type-chip">×{group.count.toLocaleString("en-US")}</span></td>
                <td>
                  <button type="button" className="catalog-button" onClick={() => setSelected(group.latest)}>
                    <Eye size={15} />{t.details}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr><th>{ar ? `الإجمالي: ${groups.length.toLocaleString("en-US")} خطأ · ${filtered.length.toLocaleString("en-US")} تكرار` : `Total: ${groups.length.toLocaleString("en-US")} errors · ${filtered.length.toLocaleString("en-US")} occurrences`}</th><th /><th /><th /><th /><th /><th /><th /></tr>
          </tfoot>
        </table>
        {loading && <div className="empty-state">{t.loading}</div>}
        {!loading && !groups.length && <div className="empty-state">{t.empty}</div>}
      </div>

      {selected && (
        <div className="modal-backdrop" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) setSelected(null); }}>
          <div className="catalog-modal wide" role="dialog" aria-modal="true" aria-label={t.title}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}><Bug size={19} /><h2>{t.details}</h2></div>
              <button type="button" className="catalog-button icon-only-action" onClick={() => setSelected(null)} title={t.close} aria-label={t.close}><X size={17} /></button>
            </div>
            <div className="document-detail-meta">
              <div><small>{t.time}</small><strong>{formatDateTime(selected.occurred_at)}</strong></div>
              <div><small>{t.source}</small><strong>{sourceLabel(selected.source)}</strong></div>
              <div><small>{t.page}</small><strong>{screenNameFor(selected.page_key, language)}</strong></div>
              <div><small>{t.user}</small><strong>{selected.user_id ? (userNames[selected.user_id] || t.noUser) : t.noUser}</strong></div>
            </div>
            {explanation && (
              <>
                <h3>{t.explainTitle}</h3>
                <p><strong>{t.screenName}:</strong> {explanation.screen}</p>
                <p><strong>{t.whatHappened}:</strong> {explanation.what}</p>
                <p><strong>{t.suggestedAction}:</strong> {explanation.action}</p>
              </>
            )}
            <div className="catalog-form-actions">
              <button type="button" className="catalog-button" onClick={() => setSelected(null)}>{t.close}</button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}
