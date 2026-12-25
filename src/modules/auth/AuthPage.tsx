import { useEffect, useState, type FormEvent } from "react";
import { Eye, EyeOff } from "lucide-react";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../../lib/database.types";
import { translations, type Language } from "../../i18n";
import { companyBrandTitle, companyDisplayName, companyLogoSrc, getCachedBranding } from "../../lib/branding";
import { getDatabaseError } from "../../lib/erp";

type Props = {
  client: SupabaseClient<Database>;
  language: Language;
  onLanguageChange: () => void;
  logoUrl?: string;
  companyName?: string;
};

const copy = {
  ar: {
    brand: "MS Factory ERP",
    subtitle: "نظام إدارة تجارة وتصنيع الملابس",
    login: "تسجيل الدخول",
    forgot: "استعادة كلمة المرور",
    introLogin: "سجّل الدخول للمتابعة إلى نظام الشركة",
    introForgot: "أدخل بريدك الإلكتروني وسنرسل لك رابطاً آمناً لاختيار كلمة مرور جديدة. إذا لم يكن لحسابك بريد مسجل، اطلب من مدير النظام إعادة تعيين كلمة المرور.",
    email: "البريد الإلكتروني",
    username: "اسم المستخدم",
    password: "كلمة المرور",
    submitLogin: "دخول",
    submitForgot: "إرسال رابط الاستعادة",
    remember: "تذكرني",
    showPassword: "إظهار كلمة المرور",
    hidePassword: "إخفاء كلمة المرور",
    forgotLink: "نسيت كلمة المرور؟",
    backLogin: "العودة لتسجيل الدخول",
    language: "English",
    recoverySent: "إذا كان البريد مسجلاً، فسيصلك رابط استعادة كلمة المرور. افتح الرابط لاختيار كلمة مرور جديدة. وإن لم يكن لديك بريد مسجل، فاطلب من مدير النظام إعادة التعيين.",
    error: "تعذر إكمال العملية. راجع البيانات وحاول مرة أخرى.",
    invalidCredentials: "اسم المستخدم أو كلمة المرور غير صحيحة. تأكد من اسم المستخدم المسجل حرفيًا، واكتب كلمة المرور يدويًا بدل تعبئة المتصفح التلقائية.",
    security: "يتم تأمين الدخول والتحقق من صلاحيات المستخدم والفرع قبل إتاحة بيانات النظام.",
  },
  en: {
    brand: "MS Factory ERP",
    subtitle: "Garment Trading & Manufacturing Management",
    login: "Sign in",
    forgot: "Reset password",
    introLogin: "Sign in to continue to the factory system",
    introForgot: "Enter your email and we will send a secure link to choose a new password. If your account has no registered email, ask the system administrator to reset your password.",
    email: "Email",
    username: "Username",
    password: "Password",
    submitLogin: "Sign in",
    submitForgot: "Send recovery link",
    remember: "Remember me",
    showPassword: "Show password",
    hidePassword: "Hide password",
    forgotLink: "Forgot password?",
    backLogin: "Back to sign in",
    language: "العربية",
    recoverySent: "If the email is registered, a password recovery link will arrive. Open the link to choose a new password. If you have no registered email, ask the system administrator to reset it.",
    error: "The request could not be completed. Check your details and try again.",
    invalidCredentials: "Invalid username or password. Check the registered username exactly, and type the password manually instead of browser autofill.",
    security: "Sign-in is secured, and user and branch permissions are checked before system data is available.",
  },
};

export default function AuthPage({ client, language, onLanguageChange, logoUrl, companyName }: Props) {
  const branding = getCachedBranding();
  const brandLogoSrc = logoUrl && logoUrl !== "/icons/ms-factory.svg" ? logoUrl : companyLogoSrc(branding);
  const brandName = companyName && companyName !== "MS Factory" ? companyName : companyDisplayName(branding, language);
  const brandTitle = companyName && companyName !== "MS Factory" ? brandName : companyBrandTitle(branding, language);
  const [mode, setMode] = useState<"login" | "forgot">("login");
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [rememberMe, setRememberMe] = useState(true);
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const t = copy[language];
  useEffect(() => {
    // Warm the paths the sign-in button needs without mounting a workspace or
    // querying business data: preconnect to Supabase, prefetch the landing
    // chunk, and boot the login function once per session so its cold start
    // overlaps the time the user spends typing. Respect Save-Data.
    const connection = (navigator as any).connection;
    if (connection?.saveData) return;
    try {
      const origin = new URL((client as any).supabaseUrl).origin;
      for (const rel of ["preconnect", "dns-prefetch"]) {
        if (document.head.querySelector(`link[rel="${rel}"][href="${origin}"]`)) continue;
        const link = document.createElement("link");
        link.rel = rel;
        link.href = origin;
        if (rel === "preconnect") link.crossOrigin = "anonymous";
        document.head.appendChild(link);
      }
    } catch { /* the login screen must stay usable if the URL is unavailable */ }
    void import("../dashboard/DashboardPage").catch(() => undefined);
    let timer = 0;
    try {
      if (!sessionStorage.getItem("ms-login-warm")) {
        sessionStorage.setItem("ms-login-warm", "1");
        timer = window.setTimeout(() => {
          void client.functions.invoke("username-login", { body: { username: "zzzzzz", password: "x" } }).catch(() => undefined);
        }, 400);
      }
    } catch { /* private mode may block sessionStorage */ }
    return () => window.clearTimeout(timer);
  }, [client]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      if (mode === "login") {
        localStorage.setItem("ms-factory-remember-me", rememberMe ? "true" : "false");
        const { data, error: invokeError } = await client.functions.invoke("username-login", { body: { username: identifier.trim(), password } });
        if (invokeError) {
          // FunctionsHttpError carries the real server response on `context`;
          // its message is only the generic "non-2xx" text, so read the body.
          let serverMessage = "";
          try {
            const context = (invokeError as { context?: Response }).context;
            if (context?.json) serverMessage = String((await context.json())?.error ?? "");
          } catch { /* fall through to the localized generic message */ }
          // No Response on the error means no HTTP status was ever received
          // (offline, DNS, CORS); telling the user to re-check the credentials
          // would mislead them. FunctionsFetchError puts the fetch error itself
          // on `context`, so the value must be tested, not just its presence.
          const invokeContext = (invokeError as { context?: unknown }).context;
          const networkFailure = !serverMessage && !(typeof Response !== "undefined" && invokeContext instanceof Response);
          const localizedError =
            serverMessage === "Invalid username or password" ? t.invalidCredentials :
            serverMessage === "Too many login attempts. Try again later." ? translations[language].tooManyAttempts :
            serverMessage === "Authentication service is temporarily unavailable" ? translations[language].loginUnavailable :
            networkFailure ? translations[language].loginNetwork :
            serverMessage || t.error;
          throw new Error(localizedError);
        }
        if (!data?.access_token || !data?.refresh_token) throw new Error(data?.error || t.error);
        const { error: sessionError } = await client.auth.setSession({ access_token: data.access_token, refresh_token: data.refresh_token });
        if (sessionError) throw sessionError;
      } else {
        const { error: authError } = await client.auth.resetPasswordForEmail(identifier.trim(), {
          redirectTo: window.location.origin,
        });
        if (authError) throw authError;
        setNotice(t.recoverySent);
      }
    } catch (cause) {
      setError(getDatabaseError(cause,language));
    } finally {
      setBusy(false);
    }
  }

  function changeMode(next: "login" | "forgot") {
    setMode(next);
    setError("");
    setNotice("");
    setPassword("");
    setShowPassword(false);
  }

  return (
    <main className="auth-screen" dir={language === "ar" ? "rtl" : "ltr"} lang={language}>
      <section className="auth-card">
        <div className="auth-brand-mark"><img src={brandLogoSrc} alt={brandName} /></div>
        <h1>{brandTitle}</h1>
        <p className="auth-subtitle">{t.subtitle}</p>
        <div className="auth-heading">
          <div>
            <h2>{mode === "login" ? t.login : t.forgot}</h2>
            <p>{mode === "login" ? t.introLogin : t.introForgot}</p>
          </div>
          <button type="button" className="auth-language" onClick={onLanguageChange}>{t.language}</button>
        </div>
        <form className="auth-form" onSubmit={submit}>
          <label>{mode === "login" ? t.username : t.email}<input type={mode === "login" ? "text" : "email"} autoComplete={mode === "login" ? "username" : "email"} value={identifier} onChange={(event) => setIdentifier(event.target.value)} required /></label>
          {mode === "forgot" && <p className="auth-help">{language === "ar"?"لا تملك بريداً مسجلاً؟ اطلب من مدير النظام إعادة تعيين كلمة المرور من شاشة المستخدمين.":"No registered email? Ask the system administrator to reset your password from the Users screen."}</p>}
          {mode === "login" && (
            <>
              <label>{t.password}
                <span className="auth-password-field">
                  <input type={showPassword ? "text" : "password"} autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} required />
                  <button type="button" className="auth-password-toggle" onClick={() => setShowPassword((current) => !current)} aria-label={showPassword ? t.hidePassword : t.showPassword} title={showPassword ? t.hidePassword : t.showPassword}>
                    {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                  </button>
                </span>
              </label>
              <div className="auth-options">
                <label className="auth-remember">
                  <input type="checkbox" checked={rememberMe} onChange={(event) => setRememberMe(event.target.checked)} />
                  <span>{t.remember}</span>
                </label>
                <button type="button" className="auth-forgot-link" onClick={() => changeMode("forgot")}>{t.forgotLink}</button>
              </div>
            </>
          )}
          {error && <div className="auth-message error" role="alert">{error}</div>}
          {notice && <div className="auth-message success" role="status">{notice}</div>}
          <button className="auth-submit" type="submit" disabled={busy}>{busy ? "…" : mode === "login" ? t.submitLogin : t.submitForgot}</button>
        </form>
        {mode === "forgot" && <button type="button" className="auth-switch" onClick={() => changeMode("login")}>{t.backLogin}</button>}
        <p className="auth-security">{t.security}</p>
      </section>
    </main>
  );
}
