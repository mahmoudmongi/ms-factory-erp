import { useEffect, useRef, useState } from "react";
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
  const inputRef = useRef<HTMLInputElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setQuery("");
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

  return (
    <div ref={rootRef} className="global-filter-bar" role="search">
      <span className="global-filter-icon" aria-hidden="true"><Search size={16} /></span>
      <input
        ref={inputRef}
        type="search"
        value={query}
        onChange={event => setQuery(event.target.value)}
        placeholder={ar ? "ابحث في الصفوف المعروضة — يحتوي على…" : "Filter visible rows — contains…"}
        aria-label={ar ? "فلترة الصفوف المعروضة بالاحتواء" : "Filter visible rows by contains"}
      />
      {query && <button type="button" className="global-filter-clear" onClick={clear} aria-label={ar ? "مسح البحث" : "Clear search"} title={ar ? "مسح البحث" : "Clear search"}><X size={15} /></button>}
    </div>
  );
}
