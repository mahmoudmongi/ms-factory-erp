import { useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronDown, X } from "lucide-react";
import type { Language } from "../i18n";
import { dedupeOptions, filterOptions, noResultsText, stepHighlight, tabCommitTarget } from "./comboboxCore";
import { useTapGesture } from "../lib/tapIntent";
import { placementStyle, usePanelPlacement } from "../lib/anchoredPanel";

export type ProductPickerOption = { id: string; name: string; searchText?: string };

/**
 * Product/material combobox. The input text is the search value; picking a row
 * also emits its id so the form keeps the real product, not just the label.
 *
 * Keyboard: arrows move the highlight, Enter picks it, Tab picks the
 * highlighted row (or the single remaining match) and then moves on to the
 * next field, Escape closes the list without changing the typed text.
 */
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
  const listboxId = useId();
  const [open, setOpen] = useState(false);
  const [highlight, setHighlight] = useState(0);
  const [highlightTouched, setHighlightTouched] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const placement = usePanelPlacement(rootRef, open, { maxHeight: 300, sheetOnMobile: false });
  // Opening on focus meant a touch that was really a scroll opened the list and
  // raised the keyboard (docs/DESIGN_FOUNDATION.md §17). The list now opens on
  // the completed tap, or on keyboard focus that no pointer produced.
  const tap = useTapGesture(() => { setOpen(true); setHighlight(0); setHighlightTouched(false); });
  const filtered = filterOptions(dedupeOptions(products), value);

  function pick(product: ProductPickerOption) {
    onChange(product.name);
    onPick?.(product.id);
    setOpen(false);
    setHighlightTouched(false);
  }

  function clearSelection() {
    onChange("");
    setOpen(true);
    setHighlight(0);
    setHighlightTouched(false);
    inputRef.current?.focus();
  }

  return (
    <div className="product-picker" ref={rootRef}>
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
        onFocus={() => { if (!tap.focusedByPointer()) { setOpen(true); setHighlight(0); setHighlightTouched(false); } }}
        onPointerDown={tap.onPointerDown}
        onPointerMove={tap.onPointerMove}
        onPointerUp={tap.onPointerUp}
        onPointerCancel={tap.onPointerCancel}
        onChange={e => { onChange(e.target.value); setOpen(true); setHighlight(0); setHighlightTouched(false); }}
        onBlur={() => {
          const input = inputRef.current;
          window.setTimeout(() => {
            // Some mobile browsers fire a transient blur while opening the
            // keyboard; keep the list if the field still owns focus.
            if (input && document.activeElement === input) return;
            // A touch inside the list must not dismiss it mid-gesture.
            if (listRef.current?.contains(document.activeElement)) return;
            setOpen(false);
            setHighlightTouched(false);
          }, 140);
        }}
        onKeyDown={e => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            if (!open) { setOpen(true); setHighlight(0); }
            else setHighlight(h => stepHighlight(h, filtered.length, 1));
            setHighlightTouched(true);
          }
          else if (e.key === "ArrowUp") {
            e.preventDefault();
            if (!open) { setOpen(true); setHighlight(Math.max(filtered.length - 1, 0)); }
            else setHighlight(h => stepHighlight(h, filtered.length, -1));
            setHighlightTouched(true);
          }
          else if (e.key === "Enter" && open && filtered[highlight]) { e.preventDefault(); pick(filtered[highlight]); }
          else if (e.key === "Tab" && open) {
            // No preventDefault: focus keeps moving to the next field.
            const target = tabCommitTarget(filtered, highlight, highlightTouched, value);
            if (target) pick(target);
            else { setOpen(false); setHighlightTouched(false); }
          }
          else if (e.key === "Escape" && open) {
            // Only the list is dismissed; the surrounding dialog stays open.
            e.stopPropagation();
            setOpen(false);
            setHighlightTouched(false);
          }
        }}
      />
      {!value && (
        <span className="search-select-chevron" aria-hidden="true"><ChevronDown size={16} /></span>
      )}
      {value && !disabled && (
        <button
          type="button"
          className="search-select-clear"
          tabIndex={-1}
          aria-label={defaultClearLabel}
          title={defaultClearLabel}
          onMouseDown={e => e.preventDefault()}
          onClick={clearSelection}
        >
          <X size={14} />
        </button>
      )}
      {open && createPortal(
        <div ref={listRef} id={listboxId} className="product-picker-list product-picker-list-floating" style={placementStyle(placement)} role="listbox" aria-label={ariaLabel}>
          {filtered.length ? filtered.map((p, i) => (
            <button id={`${listboxId}-option-${i}`} key={p.id} type="button" role="option" aria-selected={i === highlight}
              className={i === highlight ? "active" : ""}
              onMouseDown={e => { e.preventDefault(); pick(p); }}
              onMouseEnter={() => { setHighlight(i); setHighlightTouched(true); }}>
              {p.name}
            </button>
          )) : <div className="product-picker-empty" role="status" aria-live="polite">{noResultsText(language, emptyText)}</div>}
        </div>,
        document.body,
      )}
    </div>
  );
}
