import { useEffect, useId, useRef, useState } from "react";
import { ChevronDown, X } from "lucide-react";
import type { Language } from "../i18n";

export type SearchSelectOption = { id: string; name: string; searchText?: string; meta?: string };

/**
 * Type-to-search dropdown for form fields that used to be long native
 * <select> lists. The field starts empty with a hint placeholder; typing
 * filters the list to options containing the text. Picking emits the id;
 * free text that does not exactly match an option emits "" so a stale
 * selection can never be submitted silently.
 */
export default function SearchSelect({ value, onChange, options, placeholder, emptyText, required, disabled, ariaLabel, clearLabel, language }: {
  value: string;
  onChange: (id: string) => void;
  options: SearchSelectOption[];
  placeholder?: string;
  emptyText?: string;
  required?: boolean;
  disabled?: boolean;
  ariaLabel?: string;
  clearLabel?: string;
  language?: Language;
}) {
  const defaultClearLabel = language === "en" ? "Clear selection" : "إفراغ الاختيار";
  const defaultEmptyText = language === "en" ? "No matching results" : "لا توجد نتائج مطابقة";
  const listboxId = useId();
  const [open, setOpen] = useState(false);
  const [highlight, setHighlight] = useState(0);
  const [text, setText] = useState(() => options.find(o => o.id === value)?.name || "");
  const focusedRef = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!focusedRef.current) setText(options.find(o => o.id === value)?.name || "");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  const query = text.trim().toLowerCase();
  const uniqueOptions: SearchSelectOption[] = [];
  const seenOptionIds = new Set<string>();
  for (const option of options) {
    if (seenOptionIds.has(option.id)) continue;
    seenOptionIds.add(option.id);
    uniqueOptions.push(option);
  }
  const filtered = (query
    ? uniqueOptions.filter(o => `${o.name} ${o.searchText || ""}`.toLowerCase().includes(query))
    : uniqueOptions).slice(0, 12);

  function pick(option: SearchSelectOption) {
    setText(option.name);
    onChange(option.id);
    setOpen(false);
  }

  function handleText(next: string) {
    setText(next);
    const exact = options.find(o => o.name === next.trim());
    onChange(exact?.id || "");
    setOpen(true);
    setHighlight(0);
  }

  function clearSelection() {
    setText("");
    onChange("");
    setOpen(true);
    setHighlight(0);
    inputRef.current?.focus();
  }

  return (
    <div className="product-picker">
      <input
        ref={inputRef}
        type="text"
        role="combobox"
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-autocomplete="list"
        aria-controls={open ? listboxId : undefined}
        aria-activedescendant={open && filtered[highlight] ? `${listboxId}-option-${highlight}` : undefined}
        aria-label={ariaLabel}
        value={text}
        placeholder={placeholder}
        required={required}
        disabled={disabled}
        autoComplete="off"
        onFocus={() => { focusedRef.current = true; setOpen(true); setHighlight(0); }}
        onChange={e => handleText(e.target.value)}
        onBlur={() => {
          focusedRef.current = false;
          const input = inputRef.current;
          window.setTimeout(() => {
            // Some mobile browsers fire a transient blur while opening the
            // keyboard; keep the list if the field still owns focus.
            if (input && document.activeElement === input) return;
            setOpen(false);
            setText(options.find(o => o.id === value)?.name || "");
          }, 140);
        }}
        onKeyDown={e => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            if (!open) { setOpen(true); setHighlight(0); }
            else setHighlight(h => Math.min(h + 1, Math.max(filtered.length - 1, 0)));
          }
          else if (e.key === "ArrowUp") {
            e.preventDefault();
            if (!open) { setOpen(true); setHighlight(Math.max(filtered.length - 1, 0)); }
            else setHighlight(h => Math.max(h - 1, 0));
          }
          else if (e.key === "Enter" && open && filtered[highlight]) { e.preventDefault(); pick(filtered[highlight]); }
          else if (e.key === "Escape") setOpen(false);
        }}
      />
      {!text && (
        <span className="search-select-chevron" aria-hidden="true"><ChevronDown size={16} /></span>
      )}
      {text && !disabled && (
        <button
          type="button"
          className="search-select-clear"
          aria-label={clearLabel || defaultClearLabel}
          title={clearLabel || defaultClearLabel}
          onMouseDown={e => e.preventDefault()}
          onClick={clearSelection}
        >
          <X size={14} />
        </button>
      )}
      {open && (
        <div id={listboxId} className="product-picker-list" role="listbox" aria-label={ariaLabel}>
          {filtered.length ? filtered.map((o, i) => (
            <button id={`${listboxId}-option-${i}`} key={o.id} type="button" role="option" aria-selected={i === highlight}
              className={i === highlight ? "active" : ""}
              onMouseDown={e => { e.preventDefault(); pick(o); }}
              onMouseEnter={() => setHighlight(i)}>
              <span>{o.name}</span>
              {o.meta && <small className="search-select-meta">{o.meta}</small>}
            </button>
          )) : <div className="product-picker-empty">{emptyText || defaultEmptyText}</div>}
        </div>
      )}
    </div>
  );
}
