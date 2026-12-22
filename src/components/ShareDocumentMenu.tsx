import { useEffect, useLayoutEffect, useRef, useState } from "react";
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
  const [position, setPosition] = useState<{ top: number; right?: number; left?: number } | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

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

  useLayoutEffect(() => {
    if (!open || !position || !menuRef.current) return;
    const menu = menuRef.current.getBoundingClientRect();
    const margin = 8;
    const maxRight = window.innerWidth - margin;
    const maxBottom = window.innerHeight - margin;
    let { top, right, left } = position;
    if (menu.right > maxRight || menu.left < margin) {
      left = Math.max(margin, Math.min(menu.left, maxRight - menu.width));
      right = undefined;
    }
    if (menu.bottom > maxBottom) top = Math.max(margin, maxBottom - menu.height);
    if (top !== position.top || left !== position.left || right !== position.right) setPosition({ top, right, left });
  }, [open, position]);

  function toggle() {
    if (open) { setOpen(false); return; }
    const rect = buttonRef.current?.getBoundingClientRect();
    if (rect) {
      const menuHeight = 88;
      const below = window.innerHeight - rect.bottom;
      const top = below >= menuHeight + 8 ? rect.bottom + 4 : Math.max(8, rect.top - menuHeight - 4);
      setPosition({ top, right: Math.max(8, window.innerWidth - rect.right) });
    }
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
        <div ref={menuRef} className="share-document-options" role="menu" aria-label={t.shareOptions} style={position ? { position: "fixed", top: position.top, ...(position.left !== undefined ? { left: position.left } : { right: position.right }) } : undefined}>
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
