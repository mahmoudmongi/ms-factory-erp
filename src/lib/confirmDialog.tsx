import { useEffect, useState } from "react";
import type { Language } from "../i18n";

type ConfirmRequest = { message: string; resolve: (value: boolean) => void };

let showRequest: ((request: ConfirmRequest | null) => void) | null = null;

export function askConfirm(message: string): Promise<boolean> {
  if (!showRequest) return Promise.resolve(window.confirm(message));
  return new Promise(resolve => showRequest?.({ message, resolve }));
}

export function ConfirmDialogHost({ language }: { language: Language }) {
  const ar = language === "ar";
  const [request, setRequest] = useState<ConfirmRequest | null>(null);

  useEffect(() => {
    showRequest = setRequest;
    return () => { showRequest = null; };
  }, []);

  const resolve = (value: boolean) => {
    if (!request) return;
    setRequest(null);
    request.resolve(value);
  };

  useEffect(() => {
    if (!request) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") resolve(false);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [request]);

  if (!request) return null;

  return (
    <div className="modal-backdrop confirm-dialog-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) resolve(false); }}>
      <div className="catalog-modal confirm-dialog" role="alertdialog" aria-modal="true" aria-labelledby="confirm-dialog-title" aria-describedby="confirm-dialog-message">
        <h2 id="confirm-dialog-title">{ar ? "بيانات غير محفوظة" : "Unsaved changes"}</h2>
        <p id="confirm-dialog-message">{request.message}</p>
        <div className="catalog-form-actions">
          <button type="button" className="catalog-button primary" autoFocus onClick={() => resolve(false)}>{ar ? "متابعة التعديل" : "Keep editing"}</button>
          <button type="button" className="catalog-button signout-button" onClick={() => resolve(true)}>{ar ? "إغلاق بدون حفظ" : "Discard and close"}</button>
        </div>
      </div>
    </div>
  );
}
