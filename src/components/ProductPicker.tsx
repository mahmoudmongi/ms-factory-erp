import { useState } from "react";

export type ProductPickerOption = { id: string; name: string; searchText?: string };

export default function ProductPicker({ products, value, onChange, onPick, placeholder, emptyText, required, disabled, ariaLabel }: {
  products: ProductPickerOption[];
  value: string;
  onChange: (text: string) => void;
  onPick?: (id: string) => void;
  placeholder?: string;
  emptyText?: string;
  required?: boolean;
  disabled?: boolean;
  ariaLabel?: string;
}) {
  const [open, setOpen] = useState(false);
  const [highlight, setHighlight] = useState(0);
  const query = value.trim().toLowerCase();
  const filtered = (query
    ? products.filter(p => `${p.name} ${p.searchText || ""}`.toLowerCase().includes(query))
    : products).slice(0, 12);

  function pick(p: ProductPickerOption) {
    onChange(p.name);
    onPick?.(p.id);
    setOpen(false);
  }

  return (
    <div className="product-picker">
      <input
        type="text"
        role="combobox"
        aria-expanded={open}
        aria-label={ariaLabel}
        value={value}
        placeholder={placeholder}
        required={required}
        disabled={disabled}
        autoComplete="off"
        onFocus={() => { setOpen(true); setHighlight(0); }}
        onChange={e => { onChange(e.target.value); setOpen(true); setHighlight(0); }}
        onBlur={() => window.setTimeout(() => setOpen(false), 140)}
        onKeyDown={e => {
          if (e.key === "ArrowDown") { e.preventDefault(); setOpen(true); setHighlight(h => Math.min(h + 1, Math.max(filtered.length - 1, 0))); }
          else if (e.key === "ArrowUp") { e.preventDefault(); setHighlight(h => Math.max(h - 1, 0)); }
          else if (e.key === "Enter" && open && filtered[highlight]) { e.preventDefault(); pick(filtered[highlight]); }
          else if (e.key === "Escape") setOpen(false);
        }}
      />
      {open && (
        <div className="product-picker-list" role="listbox">
          {filtered.length ? filtered.map((p, i) => (
            <button key={p.id} type="button" role="option" aria-selected={i === highlight}
              className={i === highlight ? "active" : ""}
              onMouseDown={e => { e.preventDefault(); pick(p); }}
              onMouseEnter={() => setHighlight(i)}>
              {p.name}
            </button>
          )) : <div className="product-picker-empty">{emptyText || "لا توجد نتائج مطابقة"}</div>}
        </div>
      )}
    </div>
  );
}
