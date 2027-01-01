import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronDown, Plus, Search } from "lucide-react";
import type { Language } from "../i18n";
import { colorLabel, type ColorRow } from "../lib/colors";
import { placementStyle, usePanelPlacement } from "../lib/anchoredPanel";

/**
 * Colour picker that shows the colour itself, not its hex value.
 *
 * The trigger shows a swatch plus the name. The panel lists every active colour with a swatch,
 * searches Arabic and English names, keeps an inactive colour visible while it is the current
 * value (historical documents), and carries the "add colour" action in place.
 */
export default function ColorSwatchSelect({
  colors,
  value,
  onChange,
  onAdd,
  canManage,
  language,
  label,
  hint,
  disabled,
  invalid,
  className = "",
}: {
  colors: ColorRow[];
  value: string;
  onChange: (colorId: string) => void;
  onAdd?: () => void;
  canManage?: boolean;
  language: Language;
  label?: string;
  hint?: string;
  disabled?: boolean;
  invalid?: boolean;
  className?: string;
}) {
  const ar = language === "ar";
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const rootRef = useRef<HTMLSpanElement | null>(null);
  const panelRef = useRef<HTMLSpanElement | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const placement = usePanelPlacement(rootRef, open, { maxHeight: 320, minWidth: 240 });
  // A panel opened from inside a dialog must sit above that dialog, not below it.
  const inDialog = open && !!rootRef.current?.closest(".modal-backdrop");

  const selected = colors.find(color => color.id === value) || null;

  useEffect(() => {
    if (!open) return;
    setQuery("");
    const timer = window.setTimeout(() => searchRef.current?.focus(), 30);
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (rootRef.current?.contains(target) || panelRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKey);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return colors
      .filter(color => color.is_active || color.id === value)
      .filter(color => !needle
        || color.name_ar.toLowerCase().includes(needle)
        || (color.name_en || "").toLowerCase().includes(needle))
      .sort((a, b) => {
        if (a.is_active !== b.is_active) return a.is_active ? -1 : 1;
        return a.name_ar.localeCompare(b.name_ar, "ar");
      });
  }, [colors, query, value]);

  return (
    <span className={`color-swatch-select${className ? ` ${className}` : ""}`} ref={rootRef}>
      <button
        type="button"
        className={`color-swatch-trigger${invalid ? " invalid" : ""}`}
        onClick={() => setOpen(current => !current)}
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={label ? `${label}: ${selected ? colorLabel(selected, ar) : (hint || "")}` : undefined}
        title={selected ? colorLabel(selected, ar) : (hint || (ar ? "اختر اللون" : "Select colour"))}
      >
        <span
          className={`color-swatch-dot${selected?.hex_code ? "" : " empty"}`}
          style={selected?.hex_code ? { background: selected.hex_code } : undefined}
          aria-hidden="true"
        />
        <span className="color-swatch-name">
          {selected ? colorLabel(selected, ar) : (hint || (ar ? "اختر اللون" : "Select colour"))}
        </span>
        <ChevronDown size={14} aria-hidden="true" />
      </button>

      {open && createPortal(
        <span
          ref={panelRef}
          className={`color-swatch-panel${inDialog ? " color-swatch-panel-in-dialog" : ""}`}
          style={placementStyle(placement)}
          role="listbox"
          aria-label={label || (ar ? "الألوان" : "Colours")}
        >
          <span className="color-swatch-search">
            <Search size={13} aria-hidden="true" />
            <input
              ref={searchRef}
              value={query}
              onChange={event => setQuery(event.target.value)}
              placeholder={ar ? "ابحث بالاسم العربي أو الإنجليزي" : "Search Arabic or English name"}
              aria-label={ar ? "بحث الألوان" : "Search colours"}
            />
          </span>
          <span className="color-swatch-options">
            {visible.map(color => {
              const active = color.id === value;
              return (
                <button
                  key={color.id}
                  type="button"
                  role="option"
                  aria-selected={active}
                  aria-disabled={!color.is_active && !active}
                  disabled={!color.is_active && !active}
                  className={`color-swatch-option${active ? " selected" : ""}${color.is_active ? "" : " inactive"}`}
                  onClick={() => { onChange(color.id); setOpen(false); }}
                >
                  <span className="color-swatch-dot" style={color.hex_code ? { background: color.hex_code } : undefined} aria-hidden="true" />
                  <span className="color-swatch-option-name">{colorLabel(color, ar)}</span>
                  {!color.is_active && <small>{ar ? "موقوف" : "Inactive"}</small>}
                </button>
              );
            })}
            {visible.length === 0 && <span className="color-swatch-empty">{ar ? "لا توجد ألوان مطابقة." : "No matching colours."}</span>}
          </span>
          {onAdd && canManage && (
            <button type="button" className="catalog-button color-swatch-add" onClick={() => { setOpen(false); onAdd(); }}>
              <Plus size={14} />{ar ? "لون جديد" : "New colour"}
            </button>
          )}
        </span>,
        document.body,
      )}
    </span>
  );
}
