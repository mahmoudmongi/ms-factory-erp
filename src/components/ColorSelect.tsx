import { useState } from "react";
import { Plus, X } from "lucide-react";
import type { Language } from "../i18n";
import PlaceholderSelect from "./PlaceholderSelect";
import { colorErrorMessage, colorLabel, createColor, type ColorRow } from "../lib/colors";

// Colour picker backed by the central catalogue. The "+" opens a small dialog in place, so
// adding a colour never leaves the screen and never loses the form the user is filling.
// A newly created colour is handed back through onCreated for immediate selection.
export default function ColorSelect({
  colors,
  value,
  onChange,
  onCreated,
  canManage,
  language,
  hint,
  label,
  disabled,
  className = "",
}: {
  colors: ColorRow[];
  value: string;
  onChange: (colorId: string) => void;
  onCreated?: (color: ColorRow) => void;
  canManage: boolean;
  language: Language;
  hint?: string;
  label?: string;
  disabled?: boolean;
  className?: string;
}) {
  const ar = language === "ar";
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState({ nameAr: "", nameEn: "", hex: "", notes: "" });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const visible = colors.filter(color => color.is_active || color.id === value);
  const hintText = hint || (ar ? "اختر اللون" : "Select colour");

  function close() {
    setOpen(false);
    setDraft({ nameAr: "", nameEn: "", hex: "", notes: "" });
    setError("");
  }

  async function save() {
    if (!draft.nameAr.trim()) {
      setError(ar ? "اسم اللون بالعربية مطلوب." : "Arabic colour name is required.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      const id = await createColor({ nameAr: draft.nameAr, nameEn: draft.nameEn, hexCode: draft.hex, notes: draft.notes });
      const created: ColorRow = {
        id,
        organization_id: "",
        name_ar: draft.nameAr.trim(),
        name_en: draft.nameEn.trim() || null,
        hex_code: draft.hex.trim().toUpperCase() || null,
        notes: draft.notes.trim() || null,
        is_active: true,
      };
      close();
      onCreated?.(created);
      onChange(id);
    } catch (caught) {
      setError(colorErrorMessage(caught, language));
    } finally {
      setSaving(false);
    }
  }

  return (
    <span className={`color-select${className ? ` ${className}` : ""}`}>
      <span className="color-select-row">
        <PlaceholderSelect
          value={value}
          disabled={disabled}
          hint={hintText}
          label={label || hintText}
          language={language}
          onChange={event => onChange(event.target.value)}
        >
          {visible.map(color => (
            <option key={color.id} value={color.id}>
              {colorLabel(color, ar)}
              {color.is_active ? "" : ar ? " (موقوف)" : " (inactive)"}
            </option>
          ))}
        </PlaceholderSelect>
        {canManage && !disabled && (
          <button
            type="button"
            className="catalog-button icon-only-action"
            title={ar ? "إضافة لون جديد" : "Add a new colour"}
            aria-label={ar ? "إضافة لون جديد" : "Add a new colour"}
            onClick={() => setOpen(true)}
          >
            <Plus size={14} />
          </button>
        )}
      </span>
      {open && (
        <div className="modal-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget && !saving) close(); }}>
          <div className="catalog-modal color-create-modal" role="dialog" aria-modal="true" aria-label={ar ? "إضافة لون جديد" : "Add a new colour"}>
            <div className="document-detail-heading">
              <div>
                <span className="eyebrow">{ar ? "دليل الألوان" : "Colour catalogue"}</span>
                <h2>{ar ? "إضافة لون جديد" : "Add a new colour"}</h2>
              </div>
              <button type="button" className="catalog-button icon-only-action" onClick={close} title={ar ? "إغلاق" : "Close"} aria-label={ar ? "إغلاق" : "Close"} disabled={saving}>
                <X size={16} />
              </button>
            </div>
            <div className="catalog-form">
              <label>
                {ar ? "الاسم بالعربية (إلزامي)" : "Arabic name (required)"}
                <input value={draft.nameAr} maxLength={80} onChange={event => setDraft(current => ({ ...current, nameAr: event.target.value }))} required />
              </label>
              <label>
                {ar ? "الاسم بالإنجليزية (اختياري)" : "English name (optional)"}
                <input dir="ltr" value={draft.nameEn} maxLength={80} onChange={event => setDraft(current => ({ ...current, nameEn: event.target.value }))} />
              </label>
              <label>
                {ar ? "كود اللون HEX (اختياري)" : "HEX code (optional)"}
                <input dir="ltr" value={draft.hex} maxLength={7} placeholder="#1A2B3C" onChange={event => setDraft(current => ({ ...current, hex: event.target.value }))} />
              </label>
              <label>
                {ar ? "ملاحظات (اختياري)" : "Notes (optional)"}
                <input value={draft.notes} maxLength={500} onChange={event => setDraft(current => ({ ...current, notes: event.target.value }))} />
              </label>
            </div>
            {error && <div className="auth-message error" role="alert">{error}</div>}
            <div className="catalog-form-actions">
              <button type="button" className="catalog-button" onClick={close} disabled={saving}>{ar ? "إلغاء" : "Cancel"}</button>
              <button type="button" className="catalog-button primary" onClick={() => void save()} disabled={saving || !draft.nameAr.trim()}>
                {saving ? (ar ? "جارٍ الحفظ…" : "Saving…") : ar ? "حفظ اللون" : "Save colour"}
              </button>
            </div>
          </div>
        </div>
      )}
    </span>
  );
}
