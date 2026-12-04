import { useState, type FormEvent } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../../lib/database.types";
import type { Language } from "../../i18n";

type Props = {
  client: SupabaseClient<Database>;
  language: Language;
  onLanguageChange: () => void;
};

const copy = {
  ar: {
    brand: "MS Factory ERP",
    subtitle: "نظام إدارة تجارة وتصنيع الملابس",
    login: "تسجيل الدخول",
    signup: "إنشاء حساب المدير الأول",
    introLogin: "سجّل الدخول للمتابعة إلى نظام المصنع",
    introSignup: "أنشئ حسابك الأول. أول حساب يتم تسجيله سيحصل على صلاحية مدير النظام بعد تأكيد البريد الإلكتروني.",
    name: "الاسم",
    email: "البريد الإلكتروني",
    password: "كلمة المرور",
    submitLogin: "دخول",
    submitSignup: "إنشاء الحساب",
    switchLogin: "لديك حساب بالفعل؟ تسجيل الدخول",
    switchSignup: "أول مرة؟ إنشاء حساب المدير",
    language: "English",
    checkEmail: "تم إنشاء الحساب. راجع بريدك الإلكتروني لتأكيده، ثم ارجع لتسجيل الدخول.",
    error: "تعذر إكمال العملية. راجع البيانات وحاول مرة أخرى.",
    security: "تتم حماية البيانات بصلاحيات المستخدم والفرع. لا يُمنح أي حساب جديد صلاحيات تشغيلية تلقائياً بعد إنشاء المدير الأول.",
  },
  en: {
    brand: "MS Factory ERP",
    subtitle: "Garment Trading & Manufacturing Management",
    login: "Sign in",
    signup: "Create first administrator",
    introLogin: "Sign in to continue to the factory system",
    introSignup: "Create the first account. The first registered account receives system administrator access after email confirmation.",
    name: "Name",
    email: "Email",
    password: "Password",
    submitLogin: "Sign in",
    submitSignup: "Create account",
    switchLogin: "Already have an account? Sign in",
    switchSignup: "First time? Create administrator account",
    language: "العربية",
    checkEmail: "Account created. Check your email to confirm it, then return to sign in.",
    error: "The request could not be completed. Check your details and try again.",
    security: "Data is protected by user and branch permissions. New accounts receive no operational access after the first administrator is created.",
  },
};

export default function AuthPage({ client, language, onLanguageChange }: Props) {
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const t = copy[language];

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      if (mode === "login") {
        const { error: authError } = await client.auth.signInWithPassword({ email: email.trim(), password });
        if (authError) throw authError;
      } else {
        const { data, error: authError } = await client.auth.signUp({
          email: email.trim(),
          password,
          options: { data: { display_name: displayName.trim(), preferred_language: language }, emailRedirectTo: window.location.origin },
        });
        if (authError) throw authError;
        if (!data.session) setNotice(t.checkEmail);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t.error);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="auth-screen" dir={language === "ar" ? "rtl" : "ltr"} lang={language}>
      <section className="auth-card">
        <div className="auth-brand-mark">MS</div>
        <h1>{t.brand}</h1>
        <p className="auth-subtitle">{t.subtitle}</p>
        <div className="auth-heading">
          <div>
            <h2>{mode === "login" ? t.login : t.signup}</h2>
            <p>{mode === "login" ? t.introLogin : t.introSignup}</p>
          </div>
          <button type="button" className="auth-language" onClick={onLanguageChange}>{t.language}</button>
        </div>
        <form className="auth-form" onSubmit={submit}>
          {mode === "signup" && (
            <label>{t.name}<input autoComplete="name" value={displayName} onChange={(event) => setDisplayName(event.target.value)} required /></label>
          )}
          <label>{t.email}<input type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} required /></label>
          <label>{t.password}<input type="password" autoComplete={mode === "login" ? "current-password" : "new-password"} minLength={8} value={password} onChange={(event) => setPassword(event.target.value)} required /></label>
          {error && <div className="auth-message error" role="alert">{error}</div>}
          {notice && <div className="auth-message success" role="status">{notice}</div>}
          <button className="auth-submit" type="submit" disabled={busy}>{busy ? "…" : mode === "login" ? t.submitLogin : t.submitSignup}</button>
        </form>
        <button type="button" className="auth-switch" onClick={() => { setMode(mode === "login" ? "signup" : "login"); setError(""); setNotice(""); }}>
          {mode === "login" ? t.switchSignup : t.switchLogin}
        </button>
        <p className="auth-security">{t.security}</p>
      </section>
    </main>
  );
}
