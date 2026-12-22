import { useEffect, useRef, useState } from "react";
import { FileText, Image as ImageIcon, Share2 } from "lucide-react";
import { translations, type Language } from "../i18n";
import type { ShareDocumentFormat } from "../lib/pdf";

export default function ShareDocumentMenu({ language, onShare, disabled, busy, label, className }: {
  language: Language;
  onShare: (format: ShareDocumentFormat) => void | Promise<void>;
  disabled?: boolean;
  busy?: boolean;
  label?: string;
  className?: string;
}) {
  const t = translations[language];
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<{ top: number; right: number } | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent | KeyboardEvent) => {
      if (event instanceof KeyboardEvent && event.key !== "Escape") return;
      if (event instanceof MouseEvent && rootRef.current?.contains(event.target as Node)) return;
      setOpen(false);
    };
    const closeOnMove = () => setOpen(false);
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    window.addEventListener("resize", closeOnMove);
    window.addEventListener("scroll", closeOnMove, true);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", close);
      window.removeEventListener("resize", closeOnMove);
      window.removeEventListener("scroll", closeOnMove, true);
    };
  }, [open]);

  function toggle() {
    if (open) { setOpen(false); return; }
    const rect = buttonRef.current?.getBoundingClientRect();
    if (rect) setPosition({ top: rect.bottom + 4, right: Math.max(8, window.innerWidth - rect.right) });
    setOpen(true);
  }

  function pick(format: ShareDocumentFormat) {
    setOpen(false);
    void onShare(format);
  }

  return (
    <div className={"share-document-menu" + (className ? " " + className : "")} ref={rootRef}>
      <button
        ref={buttonRef}
        type="button"
        className="catalog-button"
        disabled={disabled || busy}
        aria-haspopup="menu"
        aria-expanded={open}
        title={t.shareDocument}
        onClick={toggle}
      >
        <Share2 size={15} />{busy ? "…" : (label || t.shareDocument)}
      </button>
      {open && (
        <div className="share-document-options" role="menu" aria-label={t.shareOptions} style={position ? { position: "fixed", top: position.top, right: position.right } : undefined}>
          <button type="button" role="menuitem" onClick={() => pick("pdf")}>
            <FileText size={16} /><span>{t.shareAsPdf}</span>
          </button>
          <button type="button" role="menuitem" onClick={() => pick("image")}>
            <ImageIcon size={16} /><span>{t.shareAsImage}</span>
          </button>
        </div>
      )}
    </div>
  );
}
