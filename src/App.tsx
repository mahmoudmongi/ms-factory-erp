import { useEffect, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import {
  Banknote, Boxes, Building2, Calculator, ChartNoAxesCombined, Factory, Languages,
  LayoutDashboard, Package, Settings, ShieldCheck, ShoppingBag, ShoppingCart,
  Truck, Users, Ruler, ArrowLeftRight, LogOut,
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
import DashboardPage from "./modules/dashboard/DashboardPage";
import AuthPage from "./modules/auth/AuthPage";
import PasswordUpdateModal from "./modules/auth/PasswordUpdateModal";
import { isSupabaseConfigured, supabase } from "./lib/supabase";
import { installWesternDigits } from "./lib/westernDigits";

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

export default function App() {
  const [language, setLanguage] = useState<Language>(getInitialLanguage);
  const [active, setActive] = useState<TranslationKey>("dashboard");
  const [session, setSession] = useState<Session | null>(null);
  const [authReady, setAuthReady] = useState(!isSupabaseConfigured);
  const [accessState, setAccessState] = useState<"checking" | "allowed" | "pending">("checking");
  const [showPasswordUpdate, setShowPasswordUpdate] = useState(false);
  const t = translations[language];
  const isArabic = language === "ar";

  useEffect(() => installWesternDigits(document.body), []);

  useEffect(() => {
    if (!supabase) return;
    let alive = true;
    void supabase.auth.getSession().then(({ data }) => {
      if (alive) { setSession(data.session); setAuthReady(true); }
    });
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, nextSession) => {
      setSession(nextSession);
      setAuthReady(true);
      if (event === "PASSWORD_RECOVERY") setShowPasswordUpdate(true);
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

  function toggleLanguage() {
    const next = isArabic ? "en" : "ar";
    localStorage.setItem("ms-factory-language", next);
    setLanguage(next);
  }

  if (isSupabaseConfigured && !authReady) return <main className="auth-screen"><section className="auth-card"><h1>MS Factory ERP</h1><p>{isArabic ? "جارٍ التحقق من جلسة الدخول…" : "Checking your session…"}</p></section></main>;
  if (isSupabaseConfigured && !session && supabase) return <AuthPage client={supabase} language={language} onLanguageChange={toggleLanguage} />;
  if (isSupabaseConfigured && session && accessState === "checking") return <main className="auth-screen"><section className="auth-card"><h1>MS Factory ERP</h1><p>{isArabic ? "جارٍ التحقق من صلاحيات الحساب…" : "Checking account permissions…"}</p></section></main>;
  if (isSupabaseConfigured && session && accessState === "pending") return <main className="auth-screen" dir={isArabic ? "rtl" : "ltr"}><section className="auth-card"><h1>MS Factory ERP</h1><h2>{isArabic ? "الحساب في انتظار اعتماد المدير" : "Account awaiting administrator approval"}</h2><p>{isArabic ? "تم تسجيل الدخول، لكن هذا الحساب لا يملك دوراً أو فرعاً مخصصاً بعد. تواصل مع مدير النظام لإسناد الصلاحيات." : "You are signed in, but this account has not been assigned a role or branch yet. Contact the system administrator to assign a role and branch."}</p><button className="auth-submit" onClick={() => void supabase?.auth.signOut()}>{isArabic ? "تسجيل الخروج" : "Sign out"}</button></section></main>;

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
          {session && <div style={{ marginTop: "auto", padding: "12px 10px", borderTop: "1px solid var(--border, #e5e7eb)" }}>
            <button className="nav-item" style={{ width: "100%", color: "#b42318", justifyContent: "flex-start" }} onClick={() => void supabase?.auth.signOut()}>
              <LogOut size={18} strokeWidth={1.8} /><span>{isArabic ? "تسجيل الخروج" : "Sign out"}</span>
            </button>
          </div>}
        </aside>

        <main className="content">
          {active === "products" ? <ProductsPage language={language} /> : active === "warehouses" ? <WarehousesPage language={language} /> : active === "units" ? <UnitsPage language={language} /> : active === "inventory" ? <InventoryPage language={language} /> : active === "parties" ? <PartiesPage language={language} /> : active === "sales" || active === "purchases" ? <TradingPage language={language} kind={active} /> : active === "inHouse" || active === "subcontracting" ? <ProductionPage language={language} kind={active} /> : active === "accounting" ? <AccountingPage language={language} /> : active === "treasury" ? <TreasuryPage language={language} /> : active === "users" ? <UsersPage language={language} /> : active === "settings" ? <SettingsPage language={language} onChangePassword={() => setShowPasswordUpdate(true)} /> : active === "reports" ? <ReportsPage language={language} /> : <DashboardPage language={language} />}
        </main>
      </div>
      {showPasswordUpdate && supabase && session && <PasswordUpdateModal client={supabase} language={language} onClose={() => setShowPasswordUpdate(false)} />}
    </div>
  );
}
