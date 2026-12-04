import { useEffect, useMemo, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import {
  Activity, ArrowDownToLine, ArrowUpFromLine, Banknote, Boxes, Building2,
  Calculator, ChartNoAxesCombined, ClipboardList, Factory, FilePlus2,
  Languages, LayoutDashboard, Package, Settings, ShieldCheck, ShoppingBag,
  ShoppingCart, Truck, Users, Ruler, ArrowLeftRight,
} from "lucide-react";
import { getInitialLanguage, translations, type Language, type TranslationKey } from "./i18n";
import ProductsPage from "./modules/products/ProductsPage";
import WarehousesPage from "./modules/warehouses/WarehousesPage";
import UnitsPage from "./modules/units/UnitsPage";
import InventoryPage from "./modules/inventory/InventoryPage";
import PartiesPage from "./modules/parties/PartiesPage";
import TradingPage from "./modules/trading/TradingPage";
import ProductionPage from "./modules/production/ProductionPage";
import AccountingPage from "./modules/accounting/AccountingPage";
import TreasuryPage from "./modules/treasury/TreasuryPage";
import UsersPage from "./modules/users/UsersPage";
import SettingsPage from "./modules/settings/SettingsPage";
import ReportsPage from "./modules/reports/ReportsPage";
import AuthPage from "./modules/auth/AuthPage";
import { isSupabaseConfigured, supabase } from "./lib/supabase";

const navigation: { key: TranslationKey; icon: typeof LayoutDashboard }[] = [
  { key: "dashboard", icon: LayoutDashboard },
  { key: "sales", icon: ShoppingCart },
  { key: "purchases", icon: ShoppingBag },
  { key: "products", icon: Package },
  { key: "warehouses", icon: Boxes },
  { key: "units", icon: Ruler },
  { key: "inventory", icon: ArrowLeftRight },
  { key: "inHouse", icon: Factory },
  { key: "subcontracting", icon: Truck },
  { key: "accounting", icon: Calculator },
  { key: "treasury", icon: Banknote },
  { key: "parties", icon: Users },
  { key: "reports", icon: ChartNoAxesCombined },
  { key: "users", icon: ShieldCheck },
  { key: "settings", icon: Settings },
];

const sampleRows = [
  { no: "SO-2026-0142", typeAr: "أمر بيع", typeEn: "Sales Order", dateAr: "04 ديسمبر 2026", dateEn: "04 Dec 2026", status: "completed" },
  { no: "MO-2026-0088", typeAr: "أمر تصنيع داخلي", typeEn: "In-house Production", dateAr: "03 ديسمبر 2026", dateEn: "03 Dec 2026", status: "inProgress" },
  { no: "OS-2026-0021", typeAr: "تشغيل لدى الغير", typeEn: "Subcontract Job", dateAr: "02 ديسمبر 2026", dateEn: "02 Dec 2026", status: "open" },
  { no: "PO-2026-0107", typeAr: "أمر شراء", typeEn: "Purchase Order", dateAr: "01 ديسمبر 2026", dateEn: "01 Dec 2026", status: "completed" },
] as const;

export default function App() {
  const [language, setLanguage] = useState<Language>(getInitialLanguage);
  const [active, setActive] = useState<TranslationKey>("dashboard");
  const [session, setSession] = useState<Session | null>(null);
  const [authReady, setAuthReady] = useState(!isSupabaseConfigured);
  const [accessState, setAccessState] = useState<"checking" | "allowed" | "pending">("checking");
  const t = translations[language];
  const isArabic = language === "ar";

  useEffect(() => {
    if (!supabase) return;
    let alive = true;
    void supabase.auth.getSession().then(({ data }) => {
      if (alive) { setSession(data.session); setAuthReady(true); }
    });
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession);
      setAuthReady(true);
    });
    return () => { alive = false; subscription.unsubscribe(); };
  }, []);

  useEffect(() => {
    if (!supabase || !session) { setAccessState("checking"); return; }
    let alive = true;
    void Promise.all([
      supabase.from("profiles").select("is_active").eq("id", session.user.id).maybeSingle(),
      supabase.from("user_roles").select("role_id").eq("user_id", session.user.id),
      supabase.from("user_branch_access").select("branch_id").eq("user_id", session.user.id),
     ]).then(([profileResult, roleResult, branchResult]) => {
      if (!alive) return;
      setAccessState(profileResult.data?.is_active && (roleResult.data?.length ?? 0) > 0 && (branchResult.data?.length ?? 0) > 0 ? "allowed" : "pending");
    });
    return () => { alive = false; };
  }, [session]);
  const formatter = useMemo(() => new Intl.NumberFormat(isArabic ? "ar-EG" : "en-US"), [isArabic]);

  function toggleLanguage() {
    const next = isArabic ? "en" : "ar";
    localStorage.setItem("ms-factory-language", next);
    setLanguage(next);
  }

  if (isSupabaseConfigured && !authReady) return <main className="auth-screen"><section className="auth-card"><h1>MS Factory ERP</h1><p>{isArabic ? "جارٍ التحقق من جلسة الدخول…" : "Checking your session…"}</p></section></main>;
  if (isSupabaseConfigured && !session && supabase) return <AuthPage client={supabase} language={language} onLanguageChange={toggleLanguage} />;
  if (isSupabaseConfigured && session && accessState === "checking") return <main className="auth-screen"><section className="auth-card"><h1>MS Factory ERP</h1><p>{isArabic ? "جارٍ التحقق من صلاحيات الحساب…" : "Checking account permissions…"}</p></section></main>;
  if (isSupabaseConfigured && session && accessState === "pending") return <main className="auth-screen" dir={isArabic ? "rtl" : "ltr"}><section className="auth-card"><h1>MS Factory ERP</h1><h2>{isArabic ? "الحساب في انتظار اعتماد المدير" : "Account awaiting administrator approval"}</h2><p>{isArabic ? "تم تسجيل الدخول، لكن هذا الحساب لا يملك دوراً أو فرعاً مخصصاً بعد. تواصل مع مدير النظام لإسناد الصلاحيات." : "You are signed in, but this account has not been assigned a role or branch yet. Contact the system administrator."}</p><button className="auth-submit" onClick={() => void supabase?.auth.signOut()}>{isArabic ? "تسجيل الخروج" : "Sign out"}</button></section></main>;

  const cards = [
    { title: t.totalSales, value: formatter.format(245800), note: isArabic ? "هذا الشهر" : "This month", icon: Banknote },
    { title: t.productionOrders, value: formatter.format(38), note: isArabic ? "12 قيد التشغيل" : "12 in progress", icon: Factory },
    { title: t.inventoryValue, value: formatter.format(1280000), note: isArabic ? "جنيه مصري" : "EGP", icon: Boxes },
    { title: t.receivables, value: formatter.format(86400), note: isArabic ? "12 فاتورة مفتوحة" : "12 open invoices", icon: Activity },
  ];

  return (
    <div className="app" dir={isArabic ? "rtl" : "ltr"} lang={language}>
      <header className="topbar">
        <div className="brand-mark">MS</div>
        <div className="brand-copy"><strong>{t.appName}</strong><span>{t.subtitle}</span></div>
        <div className="topbar-spacer" />
        <span className="environment-label">{isArabic ? "نسخة تأسيسية" : "Foundation build"}</span>
        <button className="language-button" onClick={toggleLanguage}><Languages size={17} />{t.language}</button>
      </header>

      <div className="layout">
        <aside className="sidebar">
          <div className="sidebar-caption">{isArabic ? "القائمة الرئيسية" : "MAIN MENU"}</div>
          <nav>
            {navigation.map(({ key, icon: Icon }) => (
              <button key={key} className={`nav-item ${active === key ? "active" : ""}`} onClick={() => setActive(key)}>
                <Icon size={18} strokeWidth={1.8} /><span>{t[key]}</span>
              </button>
            ))}
          </nav>
          <div className="sidebar-footer"><Building2 size={16} /><span>{isArabic ? "الفرع الرئيسي" : "Main Branch"}</span></div>
        </aside>

        <main className="content">
          {active === "products" ? <ProductsPage language={language} /> : active === "warehouses" ? <WarehousesPage language={language} /> : active === "units" ? <UnitsPage language={language} /> : active === "inventory" ? <InventoryPage language={language} /> : active === "parties" ? <PartiesPage language={language} /> : active === "sales" || active === "purchases" ? <TradingPage language={language} kind={active} /> : active === "inHouse" || active === "subcontracting" ? <ProductionPage language={language} kind={active} /> : active === "accounting" ? <AccountingPage language={language} /> : active === "treasury" ? <TreasuryPage language={language} /> : active === "users" ? <UsersPage language={language} /> : active === "settings" ? <SettingsPage language={language} /> : active === "reports" ? <ReportsPage language={language} /> : <>
          <div className="page-heading">
            <div><div className="eyebrow">{t.appName}</div><h1>{t[active]}</h1><p>{t.welcome}</p></div>
            <button className="primary-button" onClick={() => window.alert(t.demoNotice)}><FilePlus2 size={17} />{t.createDocument}</button>
          </div>

          <div className="notice"><span className="notice-dot" />{t.demoNotice}</div>

          <section className="metrics">
            {cards.map(({ title, value, note, icon: Icon }) => (
              <article className="metric-card" key={title}>
                <div className="metric-top"><span>{title}</span><div className="metric-icon"><Icon size={19} /></div></div>
                <strong>{value}</strong><small>{note}</small>
              </article>
            ))}
          </section>

          <section className="lower-grid">
            <article className="panel activity-panel">
              <div className="panel-heading"><div><h2>{t.recentActivity}</h2><p>{isArabic ? "ملخص المستندات المسجلة في النظام التجريبي" : "A snapshot of sample ERP documents"}</p></div><ClipboardList size={20} /></div>
              <div className="table-wrap"><table><thead><tr><th>{t.documentNo}</th><th>{t.type}</th><th>{t.date}</th><th>{t.status}</th></tr></thead>
                <tbody>{sampleRows.map((row) => <tr key={row.no}><td className="document-number">{row.no}</td><td>{isArabic ? row.typeAr : row.typeEn}</td><td>{isArabic ? row.dateAr : row.dateEn}</td><td><span className={`status status-${row.status}`}>{t[row.status]}</span></td></tr>)}</tbody>
              </table></div>
            </article>
            <article className="panel shortcuts-panel">
              <div className="panel-heading"><div><h2>{t.quickActions}</h2><p>{isArabic ? "روابط سريعة للعمليات الأساسية" : "Shortcuts to common workflows"}</p></div><ArrowUpFromLine size={20} /></div>
              <button className="shortcut" onClick={() => setActive("sales")}><ShoppingCart /><span>{t.sales}</span><ArrowDownToLine className="shortcut-arrow" /></button>
              <button className="shortcut" onClick={() => setActive("purchases")}><ShoppingBag /><span>{t.purchases}</span><ArrowDownToLine className="shortcut-arrow" /></button>
              <button className="shortcut" onClick={() => setActive("inHouse")}><Factory /><span>{t.inHouse}</span><ArrowDownToLine className="shortcut-arrow" /></button>
              <button className="shortcut" onClick={() => setActive("subcontracting")}><Truck /><span>{t.subcontracting}</span><ArrowDownToLine className="shortcut-arrow" /></button>
            </article>
          </section>
          </>}
        </main>
      </div>
    </div>
  );
}
