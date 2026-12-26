import { useState, type FormEvent } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../../lib/database.types";
import type { Language } from "../../i18n";
import { getDatabaseError } from "../../lib/erp";

type Props = {
  client: SupabaseClient<Database>;
  language: Language;
  onClose: () => void;
};

export default function PasswordUpdateModal({ client, language, onClose }: Props) {
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState(false);
  const ar = language === "ar";

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    if (password.length < 10 || !/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) {
      setError(ar ? "كلمة المرور يجب ألا تقل عن 10 أحرف وتشمل حرفاً ورقماً." : "Password must be at least 10 characters and include a letter and a digit.");
      return;
    }
    if (password !== confirmPassword) {
      setError(ar ? "كلمتا المرور غير متطابقتين." : "Passwords do not match.");
      return;
    }
    setBusy(true);
    const { error: updateError } = await client.auth.updateUser({ password });
    setBusy(false);
    if (updateError) {
      setError(getDatabaseError(updateError,language));
      return;
    }
    setSuccess(true);
    setPassword("");
    setConfirmPassword("");
  }

  return (
    <div className="modal-backdrop" role="presentation">
      <section className="catalog-modal password-modal" role="dialog" aria-modal="true" aria-labelledby="password-modal-title" dir={ar ? "rtl" : "ltr"}>
        <h2 id="password-modal-title">{ar ? "تعيين كلمة مرور جديدة" : "Set a new password"}</h2>
        <p>{ar ? "أدخل كلمة المرور الجديدة ثم أكدها. لن يتم حفظها إلا بعد الضغط على حفظ." : "Enter your new password and confirm it. It will only be saved when you submit."}</p>
        {success ? (
          <>
            <div className="auth-message success">{ar ? "تم تحديث كلمة المرور بنجاح." : "Your password has been updated successfully."}</div>
            <div className="catalog-form-actions"><button type="button" className="catalog-button primary" onClick={onClose}>{ar ? "متابعة إلى النظام" : "Continue to system"}</button></div>
          </>
        ) : (
          <form className="catalog-form password-update-form" onSubmit={submit}>
            <label className="full">{ar ? "كلمة المرور الجديدة" : "New password"}<input type="password" autoComplete="new-password" minLength={10} value={password} onChange={event => setPassword(event.target.value)} required /></label>
            <label className="full">{ar ? "تأكيد كلمة المرور" : "Confirm password"}<input type="password" autoComplete="new-password" minLength={10} value={confirmPassword} onChange={event => setConfirmPassword(event.target.value)} required /></label>
            {error && <div className="auth-message error full" role="alert">{error}</div>}
            <div className="catalog-form-actions full">
              <button type="button" className="catalog-button" onClick={onClose} disabled={busy}>{ar ? "إلغاء" : "Cancel"}</button>
              <button type="submit" className="catalog-button primary" disabled={busy}>{busy ? "…" : ar ? "حفظ كلمة المرور" : "Save password"}</button>
            </div>
          </form>
        )}
      </section>
    </div>
  );
}
