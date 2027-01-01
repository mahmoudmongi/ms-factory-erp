import { createPortal } from "react-dom";
import { useEffect, useId, useRef, useState } from "react";
import { ChevronDown, X } from "lucide-react";
import type { Language } from "../i18n";
import { dedupeOptions, filterOptions, noResultsText, stepHighlight, tabCommitTarget } from "./comboboxCore";
import { useTapGesture } from "../lib/tapIntent";
import { placementStyle, usePanelPlacement } from "../lib/anchoredPanel";

export type SearchSelectOption = { id: string; name: string; searchText?: string; meta?: string };

/**
 * Type-to-search dropdown for form fields that used to be long native
 * <select> lists. The field starts empty with a hint placeholder; typing
 * filters the list to options containing the text. Picking emits the id;
 * free text that does not exactly match an option emits "" so a stale
 * selection can never be submitted silently.
 *
 * Keyboard: arrows move the highlight, Enter picks it, Tab picks the
 * highlighted row (or the single remaining match) and then moves on to the
 * next field, Escape closes the list and restores the committed value.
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
  const listboxId = useId();
  const [open, setOpen] = useState(false);
  const [highlight, setHighlight] = useState(0);
  const [highlightTouched, setHighlightTouched] = useState(false);
  const [text, setText] = useState(() => options.find(o => o.id === value)?.name || "");
  const focusedRef = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const placement = usePanelPlacement(rootRef, open, { maxHeight: 300, sheetOnMobile: false });
  // Blur restores the field after a short delay; read the committed id from a
  // ref so a pick made in the same keystroke (Tab) is not overwritten by the
  // stale value captured when the timeout was scheduled.
  const committedRef = useRef(value);
  committedRef.current = value;
  // Opening on focus meant a touch that was really a scroll opened the list and
  // raised the keyboard (docs/DESIGN_FOUNDATION.md §17). The list now opens on
  // the completed tap, or on keyboard focus that no pointer produced.
  const tap = useTapGesture(() => { setOpen(true); setHighlight(0); setHighlightTouched(false); });

  useEffect(() => {
    if (!focusedRef.current) setText(options.find(o => o.id === value)?.name || "");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  const filtered = filterOptions(dedupeOptions(options), text);

  function pick(option: SearchSelectOption) {
    setText(option.name);
    onChange(option.id);
    setOpen(false);
    setHighlightTouched(false);
  }

  function handleText(next: string) {
    setText(next);
    const exact = options.find(o => o.name === next.trim());
    onChange(exact?.id || "");
    setOpen(true);
    setHighlight(0);
    setHighlightTouched(false);
  }

  function restoreCommitted() {
    setText(options.find(o => o.id === committedRef.current)?.name || "");
  }

  function closeList() {
    setOpen(false);
    setHighlightTouched(false);
  }

  function clearSelection() {
    setText("");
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
        value={text}
        placeholder={placeholder}
        required={required}
        disabled={disabled}
        autoComplete="off"
        onFocus={() => { focusedRef.current = true; if (!tap.focusedByPointer()) { setOpen(true); setHighlight(0); setHighlightTouched(false); } }}
        onPointerDown={tap.onPointerDown}
        onPointerMove={tap.onPointerMove}
        onPointerUp={tap.onPointerUp}
        onPointerCancel={tap.onPointerCancel}
        onChange={e => handleText(e.target.value)}
        onBlur={() => {
          focusedRef.current = false;
          const input = inputRef.current;
          window.setTimeout(() => {
            // Some mobile browsers fire a transient blur while opening the
            // keyboard; keep the list if the field still owns focus.
            if (input && document.activeElement === input) return;
            // A touch inside the list must not dismiss it mid-gesture.
            if (listRef.current?.contains(document.activeElement)) return;
            closeList();
            restoreCommitted();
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
            const target = tabCommitTarget(filtered, highlight, highlightTouched, text);
            if (target) pick(target);
            else closeList();
          }
          else if (e.key === "Escape" && open) {
            // Only the list is dismissed; the surrounding dialog stays open.
            e.stopPropagation();
            closeList();
            restoreCommitted();
          }
        }}
      />
      {!text && (
        <span className="search-select-chevron" aria-hidden="true"><ChevronDown size={16} /></span>
      )}
      {text && !disabled && (
        <button
          type="button"
          className="search-select-clear"
          tabIndex={-1}
          aria-label={clearLabel || defaultClearLabel}
          title={clearLabel || defaultClearLabel}
          onMouseDown={e => e.preventDefault()}
          onClick={clearSelection}
        >
          <X size={14} />
        </button>
      )}
      {open && createPortal(
        <div ref={listRef} id={listboxId} className="product-picker-list product-picker-list-floating" style={placementStyle(placement)} role="listbox" aria-label={ariaLabel}>
          {filtered.length ? filtered.map((o, i) => (
            <button id={`${listboxId}-option-${i}`} key={o.id} type="button" role="option" aria-selected={i === highlight}
              className={i === highlight ? "active" : ""}
              onMouseDown={e => { e.preventDefault(); pick(o); }}
              onMouseEnter={() => { setHighlight(i); setHighlightTouched(true); }}>
              <span>{o.name}</span>
              {o.meta && <small className="search-select-meta">{o.meta}</small>}
            </button>
          )) : <div className="product-picker-empty" role="status" aria-live="polite">{noResultsText(language, emptyText)}</div>}
        </div>,
        document.body,
      )}
    </div>
  );
}
