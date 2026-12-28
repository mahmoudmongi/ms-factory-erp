import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Search, X } from "lucide-react";
import type { Language } from "../i18n";

const normalize = (value: string) => value.normalize("NFKC").toLocaleLowerCase();

/**
 * A compact, screen-wide "contains" filter. It hides table rows that do not
 * match the typed text while leaving each screen's own filters and data intact.
 */
export default function GlobalContainsFilter({ language, activePage }: { language: Language; activePage: string }) {
  const ar = language === "ar";
  const [query, setQuery] = useState("");
  const [portalTarget, setPortalTarget] = useState<HTMLElement | null>(null);
  // "hidden" until the first scan finishes, so a page with its own search field
  // never flashes a second bar; "inline" keeps the bar on its own full-width row
  // when the page has no period chip row to host it.
  const [mode, setMode] = useState<"hidden" | "inline" | "portal">("hidden");
  const inputRef = useRef<HTMLInputElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setQuery("");
  }, [activePage]);

  useEffect(() => {
    const main = document.querySelector<HTMLElement>("main.content");
    if (!main) return;
    let cancelled = false;
    const sync = () => {
      if (cancelled) return;
      // Pages that already have their own search field must not get a second
      // row filter. Otherwise the row filter goes beside Today/Month/Year so it
      // never consumes a full row above the page.
      const hasNativeSearch = Array.from(main.querySelectorAll<HTMLElement>('input[type="search"], input.catalog-search, input[placeholder*="ابحث"], input[placeholder*="بحث"], input[placeholder*="search"]'))
        .some(element => !element.closest(".global-filter-bar") && element.getClientRects().length > 0);
      const next = hasNativeSearch ? null : Array.from(main.querySelectorAll<HTMLElement>(".erp-period-bar"))
        .find(element => element.getClientRects().length > 0) || null;
      setPortalTarget(current => current === next ? current : next);
      setMode(hasNativeSearch ? "hidden" : next ? "portal" : "inline");
    };
    const observer = new MutationObserver(() => window.requestAnimationFrame(sync));
    observer.observe(main, { childList: true, subtree: true });
    sync();
    const timers = [0, 80, 250, 700].map(delay => window.setTimeout(sync, delay));
    return () => {
      cancelled = true;
      observer.disconnect();
      timers.forEach(timer => window.clearTimeout(timer));
    };
  }, [activePage]);

  useEffect(() => {
    const main = document.querySelector<HTMLElement>("main.content");
    if (!main) return;
    const needle = normalize(query.trim());
    let frame = 0;

    const apply = () => {
      main.querySelectorAll<HTMLElement>(".table-wrap table tbody tr, .metric-card, .dashboard-chart-slot").forEach(item => {
        if (item.closest(".catalog-modal,[role='dialog'],.barcode-camera-modal")) return;
        const matches = !needle || normalize(item.textContent || "").includes(needle);
        if (matches) {
          if (item.dataset.globalFilterHidden === "true") {
            item.hidden = false;
            delete item.dataset.globalFilterHidden;
          }
        } else {
          item.hidden = true;
          item.dataset.globalFilterHidden = "true";
        }
      });

      main.querySelectorAll<HTMLElement>(".dashboard-financial-summary, .dashboard-financial-group, .dashboard-chart-grid").forEach(group => {
        const cards = group.querySelectorAll<HTMLElement>(".metric-card, .dashboard-chart-slot");
        if (!cards.length) return;
        const hasVisible = Array.from(cards).some(card => !card.hidden);
        if (needle && !hasVisible) {
          group.hidden = true;
          group.dataset.globalFilterGroupHidden = "true";
        } else if (group.dataset.globalFilterGroupHidden === "true") {
          group.hidden = false;
          delete group.dataset.globalFilterGroupHidden;
        }
      });
    };

    const schedule = () => {
      if (frame) return;
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        apply();
      });
    };

    apply();
    const observer = new MutationObserver(schedule);
    observer.observe(main, { childList: true, subtree: true });

    return () => {
      observer.disconnect();
      if (frame) window.cancelAnimationFrame(frame);
      main.querySelectorAll<HTMLElement>('[data-global-filter-hidden="true"]').forEach(item => {
        item.hidden = false;
        delete item.dataset.globalFilterHidden;
      });
      main.querySelectorAll<HTMLElement>('[data-global-filter-group-hidden="true"]').forEach(item => {
        item.hidden = false;
        delete item.dataset.globalFilterGroupHidden;
      });
    };
  }, [query, activePage]);

  const clear = () => {
    setQuery("");
    inputRef.current?.focus();
  };

  const bar = (
    <div ref={rootRef} className={`global-filter-bar${mode === "portal" ? " global-filter-inline" : " global-filter-own-row"}`} role="search" dir={ar ? "rtl" : "ltr"}>
      <span className="global-filter-icon" aria-hidden="true"><Search size={16} /></span>
      <input
        ref={inputRef}
        type="text"
        inputMode="search"
        value={query}
        onChange={event => setQuery(event.target.value)}
        placeholder={ar ? "ابحث في الصفوف المعروضة — يحتوي على…" : "Filter visible rows — contains…"}
        aria-label={ar ? "فلترة الصفوف المعروضة بالاحتواء" : "Filter visible rows by contains"}
      />
      {query && <button type="button" className="global-filter-clear" onClick={clear} aria-label={ar ? "مسح البحث" : "Clear search"} title={ar ? "مسح البحث" : "Clear search"}><X size={15} /></button>}
    </div>
  );
  if (mode === "hidden") return null;
  return mode === "portal" && portalTarget ? createPortal(bar, portalTarget) : bar;
}
