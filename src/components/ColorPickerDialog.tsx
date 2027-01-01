import { useEffect, useMemo, useRef, useState } from "react";
import { Check, Palette, X } from "lucide-react";
import type { Language } from "../i18n";
import FormNotes from "./FormNotes";
import { createColor, colorErrorMessage, type ColorRow } from "../lib/colors";
import { COLOR_PALETTE, normalizeHex, type PaletteShade } from "../lib/colorPalette";

/**
 * One dialog for every "add a colour" entry point.
 *
 * The user picks a ready-made swatch or opens the custom picker; the name is filled in
 * automatically and stays editable. No one has to type a hex value, and picking a colour that
 * already exists offers that colour instead of failing.
 */
export default function ColorPickerDialog({
  open,
  colors,
  canManage,
  language,
  onClose,
  onCreated,
}: {
  open: boolean;
  colors: ColorRow[];
  canManage: boolean;
  language: Language;
  onClose: () => void;
  onCreated: (color: ColorRow) => void;
}) {
  const ar = language === "ar";
  const [nameAr, setNameAr] = useState("");
  const [nameEn, setNameEn] = useState("");
  const [hex, setHex] = useState("#FFFFFF");
  const [notes, setNotes] = useState("");
  const [autoName, setAutoName] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [duplicate, setDuplicate] = useState<ColorRow | null>(null);
  const firstFieldRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setNameAr("");
    setNameEn("");
    setHex("#FFFFFF");
    setNotes("");
    setAutoName(true);
    setError("");
    setDuplicate(null);
    const timer = window.setTimeout(() => firstFieldRef.current?.focus(), 40);
    return () => window.clearTimeout(timer);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const knownByHex = useMemo(() => {
    const map = new Map<string, ColorRow>();
    for (const color of colors) {
      const key = normalizeHex(color.hex_code);
      if (key && !map.has(key)) map.set(key, color);
    }
    return map;
  }, [colors]);

  const hexTaken = knownByHex.get(normalizeHex(hex)) || null;

  function pickShade(shade: PaletteShade) {
    setHex(shade.hex);
    setError("");
    setDuplicate(null);
    if (autoName) {
      setNameAr(shade.labelAr);
      setNameEn(shade.labelEn);
    }
  }

  function useExisting(color: ColorRow) {
    onCreated(color);
    onClose();
  }

  async function submit() {
    if (saving) return;
    const trimmedAr = nameAr.trim();
    if (!trimmedAr) {
      setError(ar ? "اسم اللون بالعربية مطلوب." : "The Arabic colour name is required.");
      return;
    }
    const match = colors.find(color =>
      color.name_ar.trim().toLowerCase() === trimmedAr.toLowerCase()
      || (nameEn.trim() && (color.name_en || "").trim().toLowerCase() === nameEn.trim().toLowerCase()));
    if (match) {
      setDuplicate(match);
      setError("");
      return;
    }
    setSaving(true);
    setError("");
    try {
      const id = await createColor({ nameAr: trimmedAr, nameEn: nameEn.trim() || undefined, hexCode: hex, notes: notes.trim() || undefined });
      onCreated({
        id,
        organization_id: colors[0]?.organization_id || "",
        name_ar: trimmedAr,
        name_en: nameEn.trim() || null,
        hex_code: normalizeHex(hex) || null,
        notes: notes.trim() || null,
        is_active: true,
      });
      onClose();
    } catch (caught) {
      const code = String((caught as { code?: string } | null)?.code || "");
      if (code === "23505") {
        setError(ar ? "هذا اللون موجود بالفعل في الدليل." : "This colour already exists in the catalogue.");
      } else {
        setError(colorErrorMessage(caught, language));
      }
    } finally {
      setSaving(false);
    }
  }

  if (!open) return null;

  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="catalog-modal color-picker-modal" role="dialog" aria-modal="true" aria-label={ar ? "إضافة لون" : "Add colour"}>
        <div className="document-detail-heading">
          <div>
            <span className="eyebrow">{ar ? "دليل الألوان" : "Colour catalogue"}</span>
            <h2>{ar ? "إضافة لون" : "Add colour"}</h2>
            <p>{ar ? "اختر درجة من اللوحة أو اختر لوناً مخصصاً، ثم اكتب اسمه بالعربية." : "Pick a swatch or a custom colour, then give it an Arabic name."}</p>
          </div>
          <button type="button" className="catalog-button icon-only-action" onClick={onClose} title={ar ? "إغلاق" : "Close"} aria-label={ar ? "إغلاق" : "Close"}>
            <X size={17} />
          </button>
        </div>

        {!canManage && <div className="auth-message error" role="alert">{ar ? "لا تملك صلاحية إدارة الألوان." : "You do not have permission to manage colours."}</div>}

        <div className="catalog-form color-picker-form">
          <label>
            {ar ? "الاسم بالعربية (إلزامي)" : "Arabic name (required)"}
            <input
              ref={firstFieldRef}
              value={nameAr}
              maxLength={80}
              onChange={event => { setNameAr(event.target.value); setAutoName(false); setDuplicate(null); }}
              placeholder={ar ? "مثال: أحمر غامق" : "e.g. Dark red"}
            />
          </label>
          <label>
            {ar ? "الاسم بالإنجليزية" : "English name"}
            <input
              value={nameEn}
              maxLength={80}
              dir="ltr"
              onChange={event => { setNameEn(event.target.value); setDuplicate(null); }}
              placeholder={ar ? "اختياري" : "Optional"}
            />
          </label>

          <div className="full color-palette-block">
            <span className="color-palette-title"><Palette size={14} />{ar ? "لوحة الألوان" : "Colour palette"}</span>
            <div className="color-palette-families">
              {COLOR_PALETTE.map(family => (
                <div className="color-palette-family" key={family.key}>
                  <small>{ar ? family.nameAr : family.nameEn}</small>
                  <div className="color-palette-swatches">
                    {family.shades.map(shade => {
                      const active = normalizeHex(shade.hex) === normalizeHex(hex);
                      return (
                        <button
                          key={`${family.key}-${shade.tone}`}
                          type="button"
                          className={`color-palette-swatch${active ? " selected" : ""}`}
                          style={{ background: shade.hex }}
                          onClick={() => pickShade(shade)}
                          title={ar ? shade.labelAr : shade.labelEn}
                          aria-label={ar ? shade.labelAr : shade.labelEn}
                          aria-pressed={active}
                        >
                          {active && <Check size={13} />}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="full color-custom-block">
            <label className="color-custom-field">
              {ar ? "لون مخصص" : "Custom colour"}
              <span className="color-custom-row">
                <input
                  type="color"
                  value={normalizeHex(hex) || "#FFFFFF"}
                  onChange={event => { setHex(event.target.value.toUpperCase()); setError(""); setDuplicate(null); }}
                  aria-label={ar ? "اختيار لون مخصص" : "Choose a custom colour"}
                />
                <span className="color-custom-preview" style={{ background: normalizeHex(hex) || "#FFFFFF" }} aria-hidden="true" />
                <span className="color-custom-name">{nameAr.trim() || (ar ? "بدون اسم بعد" : "No name yet")}</span>
                <code className="color-custom-hex" dir="ltr">{normalizeHex(hex) || "—"}</code>
              </span>
            </label>
            {hexTaken && !duplicate && (
              <small className="caption">
                {ar ? "هذه الدرجة موجودة باسم «" : "This shade already exists as “"}{ar ? hexTaken.name_ar : (hexTaken.name_en || hexTaken.name_ar)}
                {ar ? "» — يمكنك استخدامه بدل التكرار." : "” — you can use it instead of duplicating."}
                {" "}
                <button type="button" className="catalog-button" onClick={() => useExisting(hexTaken)}>{ar ? "استخدم الموجود" : "Use existing"}</button>
              </small>
            )}
          </div>

          <FormNotes value={notes} onChange={setNotes} label={ar ? "ملاحظات" : "Notes"} maxLength={500} placeholder={ar ? "اختياري" : "Optional"} />

          {duplicate && (
            <div className="auth-message error full" role="alert">
              {ar ? "يوجد لون بهذا الاسم: «" : "A colour with this name already exists: “"}{ar ? duplicate.name_ar : (duplicate.name_en || duplicate.name_ar)}
              {ar ? "»." : "”."}
              {" "}
              <button type="button" className="catalog-button" onClick={() => useExisting(duplicate)}>{ar ? "استخدم اللون الموجود" : "Use the existing colour"}</button>
            </div>
          )}
          {error && <div className="auth-message error full" role="alert">{error}</div>}
        </div>

        <div className="catalog-form-actions">
          <button type="button" className="catalog-button" onClick={onClose}>{ar ? "إلغاء" : "Cancel"}</button>
          <button type="button" className="catalog-button primary" onClick={() => void submit()} disabled={saving || !canManage || !nameAr.trim()}>
            {saving ? "…" : (ar ? "حفظ اللون" : "Save colour")}
          </button>
        </div>
      </div>
    </div>
  );
}
