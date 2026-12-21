import { useEffect, useId, useRef } from "react";

type Props = {
  open: boolean;
  title: string;
  message?: string;
  confirmLabel: string;
  cancelLabel: string;
  tone?: "danger" | "primary";
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
};

/** In-app replacement for window.confirm: themed, keyboard reachable and
 *  consistent on mobile. Focus starts on Cancel so Enter never fires a
 *  destructive action by accident. */
export default function ConfirmDialog({ open, title, message, confirmLabel, cancelLabel, tone = "danger", busy = false, onConfirm, onCancel }: Props) {
  const titleId = useId();
  const cancelRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (open) requestAnimationFrame(() => cancelRef.current?.focus());
  }, [open]);
  if (!open) return null;
  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onCancel(); }}>
      <div className="catalog-modal" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <h2 id={titleId}>{title}</h2>
        {message && <p>{message}</p>}
        <div className="catalog-form-actions">
          <button ref={cancelRef} type="button" className="catalog-button" data-modal-close onClick={onCancel} disabled={busy}>{cancelLabel}</button>
          <button type="button" className={`catalog-button ${tone === "danger" ? "signout-button" : "primary"}`} onClick={onConfirm} disabled={busy}>{busy ? "…" : confirmLabel}</button>
        </div>
      </div>
    </div>
  );
}
