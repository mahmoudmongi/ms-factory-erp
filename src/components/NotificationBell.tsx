import { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, Bell, CheckCheck, Factory, FileText, Info, Megaphone, Package, Send, Trash2, Users, Wallet, X } from "lucide-react";
import type { Language, TranslationKey } from "../i18n";
import { translations } from "../i18n";
import { supabase } from "../lib/supabase";

type NotificationRow = {
  id: string;
  kind: string;
  severity: "info" | "success" | "warning" | "critical";
  title_ar: string;
  title_en: string;
  body_ar: string | null;
  body_en: string | null;
  link_page: string | null;
  created_at: string;
  read_at: string | null;
};

type ProfileOption = { id: string; display_name: string };

type Props = {
  language: Language;
  userId: string;
  organizationId: string;
  branchId: string;
  canSend: boolean;
  onNavigate: (page: TranslationKey) => void;
};

const kindIcons: Record<string, typeof Info> = {
  inventory: Package,
  production: Factory,
  approval: CheckCheck,
  sales: FileText,
  purchases: FileText,
  accounting: Wallet,
  hr: Users,
  message: Megaphone,
  system: Info,
};

export default function NotificationBell({ language, userId, organizationId, branchId, canSend, onNavigate }: Props) {
  const ar = language === "ar";
  const t = translations[language];
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<NotificationRow[]>([]);
  const [unread, setUnread] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [filter, setFilter] = useState<"all" | "unread">("all");
  const [composeOpen, setComposeOpen] = useState(false);
  const [sending, setSending] = useState(false);
  const [target, setTarget] = useState<"all" | "one">("all");
  const [targetUserId, setTargetUserId] = useState("");
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [users, setUsers] = useState<ProfileOption[]>([]);
  const wrapRef = useRef<HTMLDivElement>(null);

  const visible = useMemo(() => filter === "unread" ? items.filter(item => !item.read_at) : items, [filter, items]);

  async function load() {
    if (!supabase) return;
    setLoading(true);
    const [listResult, countResult] = await Promise.all([
      (supabase as any).from("notifications")
        .select("id,kind,severity,title_ar,title_en,body_ar,body_en,link_page,created_at,read_at")
        .eq("user_id", userId).eq("branch_id", branchId)
        .order("created_at", { ascending: false }).limit(60),
      (supabase as any).from("notifications").select("id", { count: "exact", head: true })
        .eq("user_id", userId).eq("branch_id", branchId).is("read_at", null),
    ]);
    if (listResult.error) setError(t.notificationError);
    else setItems((listResult.data || []) as unknown as NotificationRow[]);
    setUnread(countResult.count || 0);
    setLoading(false);
  }

  useEffect(() => { void load(); }, [userId, branchId]);

  useEffect(() => {
    const client = supabase;
    if (!client) return;
    const channel = client.channel(`notifications:${userId}:${branchId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "notifications", filter: `user_id=eq.${userId}` }, () => { void load(); })
      .subscribe();
    const timer = window.setInterval(() => { void load(); }, 60_000);
    return () => { void client.removeChannel(channel); window.clearInterval(timer); };
  }, [userId, branchId]);

  useEffect(() => {
    function close(event: MouseEvent) {
      if (wrapRef.current && event.target instanceof Node && !wrapRef.current.contains(event.target)) setOpen(false);
    }
    function escape(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", escape);
    return () => { document.removeEventListener("mousedown", close); document.removeEventListener("keydown", escape); };
  }, []);

  async function markRead(id: string) {
    if (!supabase) return;
    const { error: rpcError } = await (supabase as any).rpc("notifications_mark_read", { p_notification_id: id });
    if (rpcError) { setError(t.notificationError); return; }
    setItems(rows => rows.map(row => row.id === id ? { ...row, read_at: row.read_at || new Date().toISOString() } : row));
    setUnread(value => Math.max(0, value - 1));
  }

  async function markAllRead() {
    if (!supabase) return;
    const { data, error: rpcError } = await (supabase as any).rpc("notifications_mark_all_read", { p_branch_id: branchId });
    if (rpcError) { setError(t.notificationError); return; }
    setItems(rows => rows.map(row => ({ ...row, read_at: row.read_at || new Date().toISOString() })));
    setUnread(0);
    setNotice(`${t.notificationsReadAll}${typeof data === "number" ? ` (${data})` : ""}`);
  }

  async function remove(id: string) {
    if (!supabase) return;
    const { error: rpcError } = await (supabase as any).rpc("notifications_delete", { p_notification_id: id });
    if (rpcError) { setError(t.notificationError); return; }
    const removed = items.find(row => row.id === id);
    setItems(rows => rows.filter(row => row.id !== id));
    if (removed && !removed.read_at) setUnread(value => Math.max(0, value - 1));
    setNotice(t.notificationDeleted);
  }

  function openItem(item: NotificationRow) {
    if (!item.read_at) void markRead(item.id);
    if (item.link_page) onNavigate(item.link_page as TranslationKey);
    setOpen(false);
  }

  async function openCompose() {
    setComposeOpen(true); setError(""); setNotice("");
    if (!canSend || !supabase || users.length) return;
    const { data } = await supabase.from("profiles").select("id,display_name").eq("is_active", true).order("display_name");
    setUsers((data || []) as ProfileOption[]);
  }

  async function sendNotification() {
    if (!supabase) return;
    if (!title.trim()) { setError(t.notificationRequired); return; }
    if (target === "one" && !targetUserId) { setError(t.notificationRequired); return; }
    setSending(true); setError(""); setNotice("");
    const { error: rpcError } = await (supabase as any).rpc("notifications_send", {
      p_organization_id: organizationId,
      p_branch_id: branchId,
      p_title_ar: title.trim(),
      p_title_en: title.trim(),
      p_body_ar: body.trim() || null,
      p_body_en: body.trim() || null,
      p_link_page: null,
      p_user_id: target === "one" ? targetUserId : null,
    });
    setSending(false);
    if (rpcError) { setError(t.notificationError); return; }
    setNotice(t.notificationSent);
    setTitle(""); setBody(""); setTarget("all"); setTargetUserId(""); setComposeOpen(false);
    await load();
  }

  const dateLabel = (value: string) => new Date(value).toLocaleString(ar ? "ar-EG" : "en-GB", { dateStyle: "short", timeStyle: "short" });

  return (
    <div className="notification-wrap" ref={wrapRef}>
      <button type="button" className="theme-toggle notification-bell" aria-label={t.notifications} title={t.notifications} aria-expanded={open} onClick={() => { setOpen(value => !value); setError(""); setNotice(""); }}>
        <Bell size={18} />
        {unread > 0 && <span className="notification-badge">{unread > 99 ? "99+" : unread}</span>}
      </button>
      {open && <section className="notification-panel" role="dialog" aria-label={t.notifications}>
        <header className="notification-head">
          <div><strong>{t.notifications}</strong>{unread > 0 && <span className="notification-count">{unread} {t.notificationsUnread}</span>}</div>
          <div className="catalog-actions">
            {canSend && <button type="button" className="catalog-button" onClick={() => void openCompose()} title={t.sendNotification} aria-label={t.sendNotification}><Megaphone size={15}/></button>}
            <button type="button" className="catalog-button" onClick={() => void markAllRead()} title={t.markAllRead} aria-label={t.markAllRead} disabled={!unread}><CheckCheck size={15}/></button>
            <button type="button" className="catalog-button" onClick={() => setOpen(false)} aria-label={ar ? "إغلاق" : "Close"}><X size={15}/></button>
          </div>
        </header>
        <div className="notification-filters">
          <button type="button" className={filter === "all" ? "selected" : ""} onClick={() => setFilter("all")}>{t.allNotifications}</button>
          <button type="button" className={filter === "unread" ? "selected" : ""} onClick={() => setFilter("unread")}>{t.unreadOnly}</button>
        </div>
        {error && <div className="auth-message error" role="alert">{error}</div>}
        {notice && <div className="auth-message success">{notice}</div>}
        {composeOpen && <div className="notification-compose">
          <label>{t.notificationTarget}
            <select value={target} onChange={e => setTarget(e.target.value as "all" | "one")}>
              <option value="all">{t.allBranchUsers}</option>
              <option value="one">{t.specificUser}</option>
            </select>
          </label>
          {target === "one" && <label>{t.specificUser}
            <select value={targetUserId} onChange={e => setTargetUserId(e.target.value)}>
              <option value="">—</option>
              {users.map(user => <option key={user.id} value={user.id}>{user.display_name}</option>)}
            </select>
          </label>}
          <label>{t.notificationTitle}<input value={title} maxLength={200} onChange={e => setTitle(e.target.value)} required /></label>
          <label>{t.notificationBody}<textarea rows={2} maxLength={2000} value={body} onChange={e => setBody(e.target.value)} /></label>
          <div className="catalog-form-actions">
            <button type="button" className="catalog-button" onClick={() => setComposeOpen(false)}>{ar ? "إلغاء" : "Cancel"}</button>
            <button type="button" className="catalog-button primary" disabled={sending} onClick={() => void sendNotification()}><Send size={14}/>{sending ? "…" : t.sendNotification}</button>
          </div>
        </div>}
        <div className="notification-list">
          {loading && !items.length && <div className="empty-state">{ar ? "جارٍ التحميل…" : "Loading…"}</div>}
          {!loading && !visible.length && <div className="empty-state">{t.notificationsEmpty}</div>}
          {visible.map(item => {
            const Icon = kindIcons[item.kind] || AlertTriangle;
            return <article key={item.id} className={`notification-item severity-${item.severity} ${item.read_at ? "" : "unread"}`}>
              <button type="button" className="notification-main" onClick={() => openItem(item)}>
                <span className="notification-icon"><Icon size={16}/></span>
                <span className="notification-copy">
                  <strong>{ar ? item.title_ar : item.title_en}</strong>
                  {(ar ? item.body_ar : item.body_en) && <span>{ar ? item.body_ar : item.body_en}</span>}
                  <small>{dateLabel(item.created_at)}</small>
                </span>
              </button>
              <button type="button" className="notification-delete" title={t.deleteNotification} aria-label={t.deleteNotification} onClick={() => void remove(item.id)}><Trash2 size={14}/></button>
            </article>;
          })}
        </div>
      </section>}
    </div>
  );
}
