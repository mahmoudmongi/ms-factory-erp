import { useId, useRef, useState } from "react";
import { ChevronDown, X } from "lucide-react";
import type { Language } from "../i18n";

export type ProductPickerOption = { id: string; name: string; searchText?: string };

export default function ProductPicker({ products, value, onChange, onPick, placeholder, emptyText, required, disabled, ariaLabel, clearLabel, language }: {
  products: ProductPickerOption[];
  value: string;
  onChange: (text: string) => void;
  onPick?: (id: string) => void;
  placeholder?: string;
  emptyText?: string;
  required?: boolean;
  disabled?: boolean;
  ariaLabel?: string;
  clearLabel?: string;
  language?: Language;
}) {
  const defaultClearLabel = clearLabel || (language === "en" ? "Clear selection" : "إفراغ الاختيار");
  const defaultEmptyText = emptyText || (language === "en" ? "No matching results" : "لا توجد نتائج مطابقة");
  const listboxId = useId();
  const [open, setOpen] = useState(false);
  const [highlight, setHighlight] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const query = value.trim().toLowerCase();
  const uniqueProducts: ProductPickerOption[] = [];
  const seenProductIds = new Set<string>();
  for (const product of products) {
    if (seenProductIds.has(product.id)) continue;
    seenProductIds.add(product.id);
    uniqueProducts.push(product);
  }
  const filtered = (query
    ? uniqueProducts.filter(p => `${p.name} ${p.searchText || ""}`.toLowerCase().includes(query))
    : uniqueProducts).slice(0, 12);

  function pick(p: ProductPickerOption) {
    onChange(p.name);
    onPick?.(p.id);
    setOpen(false);
  }

  function clearSelection() {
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
        value={value}
        placeholder={placeholder}
        required={required}
        disabled={disabled}
        autoComplete="off"
        onFocus={() => { setOpen(true); setHighlight(0); }}
        onChange={e => { onChange(e.target.value); setOpen(true); setHighlight(0); }}
        onBlur={() => {
          const input = inputRef.current;
          window.setTimeout(() => {
            // Some mobile browsers fire a transient blur while opening the
            // keyboard; keep the list if the field still owns focus.
            if (input && document.activeElement === input) return;
            setOpen(false);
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
      {!value && (
        <span className="search-select-chevron" aria-hidden="true"><ChevronDown size={16} /></span>
      )}
      {value && !disabled && (
        <button
          type="button"
          className="search-select-clear"
          aria-label={defaultClearLabel}
          title={defaultClearLabel}
          onMouseDown={e => e.preventDefault()}
          onClick={clearSelection}
        >
          <X size={14} />
        </button>
      )}
      {open && (
        <div id={listboxId} className="product-picker-list" role="listbox" aria-label={ariaLabel}>
          {filtered.length ? filtered.map((p, i) => (
            <button id={`${listboxId}-option-${i}`} key={p.id} type="button" role="option" aria-selected={i === highlight}
              className={i === highlight ? "active" : ""}
              onMouseDown={e => { e.preventDefault(); pick(p); }}
              onMouseEnter={() => setHighlight(i)}>
              {p.name}
            </button>
          )) : <div className="product-picker-empty">{defaultEmptyText}</div>}
        </div>
      )}
    </div>
  );
}
