import { useEffect, useState } from "react";
import { Check, Pencil, Plus, Power, X } from "lucide-react";
import type { Language } from "../i18n";
import ColorPalettePicker from "./ColorPalettePicker";
import { colorErrorMessage, createColor, setColorActive, updateColor, type ColorRow } from "../lib/colors";

const emptyDraft = { nameAr: "", nameEn: "", hex: "", notes: "" };

// The one place where the colour catalogue is managed: add, rename, recolour, deactivate.
// Colours are never deleted — historical variants and posted documents keep their colour.
export default function ColorCatalogDialog({
  open,
  colors,
  onClose,
  onReload,
  canManage,
  language,
}: {
  open: boolean;
  colors: ColorRow[];
  onClose: () => void;
  onReload: () => Promise<void> | void;
  canManage: boolean;
  language: Language;
}) {
  const ar = language === "ar";
  const [editingId, setEditingId] = useState("");
  const [draft, setDraft] = useState(emptyDraft);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    if (!open) {
      setEditingId("");
      setDraft(emptyDraft);
      setError("");
      setNotice("");
    }
  }, [open]);

  if (!open) return null;

  const activeCount = colors.filter(color => color.is_active).length;

  function startEdit(color: ColorRow) {
    setEditingId(color.id);
    setDraft({
      nameAr: color.name_ar,
      nameEn: color.name_en || "",
      hex: color.hex_code || "",
      notes: color.notes || "",
    });
    setError("");
    setNotice("");
  }

  async function save() {
    if (!draft.nameAr.trim()) {
      setError(ar ? "اسم اللون بالعربية مطلوب." : "Arabic colour name is required.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      if (editingId) await updateColor(editingId, { nameAr: draft.nameAr, nameEn: draft.nameEn, hexCode: draft.hex, notes: draft.notes });
      else await createColor({ nameAr: draft.nameAr, nameEn: draft.nameEn, hexCode: draft.hex, notes: draft.notes });
      setNotice(editingId ? (ar ? "تم تحديث اللون." : "Colour updated.") : (ar ? "تمت إضافة اللون إلى الدليل." : "Colour added to the catalogue."));
      setEditingId("");
      setDraft(emptyDraft);
      await onReload();
    } catch (caught) {
      setError(colorErrorMessage(caught, language));
    } finally {
      setSaving(false);
    }
  }

  async function toggle(color: ColorRow) {
    setBusyId(color.id);
    setError("");
    try {
      await setColorActive(color.id, !color.is_active);
      await onReload();
    } catch (caught) {
      setError(colorErrorMessage(caught, language));
    } finally {
      setBusyId("");
    }
  }

  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget && !saving) onClose(); }}>
      <div className="catalog-modal wide color-catalog-modal" role="dialog" aria-modal="true" aria-label={ar ? "دليل الألوان" : "Colour catalogue"}>
        <div className="document-detail-heading">
          <div>
            <span className="eyebrow">{ar ? "بيانات مرجعية" : "Master data"}</span>
            <h2>{ar ? "دليل الألوان المركزي" : "Central colour catalogue"}</h2>
            <p>
              {ar
                ? "لون واحد لكل اسم، يُستخدم في الأصناف والمشتريات والمخزون والتصنيع والمبيعات. الألوان المستخدمة تاريخيًا لا تُحذف، تُوقف فقط."
                : "One entry per colour, shared by items, purchasing, inventory, manufacturing and sales. Colours used in history are never deleted, only deactivated."}
            </p>
          </div>
          <button type="button" className="catalog-button icon-only-action" onClick={onClose} title={ar ? "إغلاق" : "Close"} aria-label={ar ? "إغلاق" : "Close"}>
            <X size={17} />
          </button>
        </div>
        <div className="variants-overview">
          <article><span>{ar ? "ألوان الدليل" : "Catalogue colours"}</span><strong>{colors.length}</strong></article>
          <article><span>{ar ? "نشطة" : "Active"}</span><strong>{activeCount}</strong></article>
          <article><span>{ar ? "موقوفة" : "Inactive"}</span><strong>{colors.length - activeCount}</strong></article>
        </div>
        {canManage && (
          <div className="catalog-form">
            <label>
              {ar ? "الاسم بالعربية (إلزامي)" : "Arabic name (required)"}
              <input value={draft.nameAr} maxLength={80} onChange={event => setDraft(current => ({ ...current, nameAr: event.target.value }))} />
            </label>
            <label>
              {ar ? "الاسم بالإنجليزية" : "English name"}
              <input dir="ltr" value={draft.nameEn} maxLength={80} onChange={event => setDraft(current => ({ ...current, nameEn: event.target.value }))} />
            </label>
            <div className="full">
              <ColorPalettePicker
                value={draft.hex}
                language={language}
                onChange={(hex, shade) => setDraft(current => ({
                  ...current,
                  hex,
                  // A palette shade names the colour for you; a typed name is never overwritten.
                  nameAr: shade && !current.nameAr.trim() ? shade.labelAr : current.nameAr,
                  nameEn: shade && !current.nameEn.trim() ? shade.labelEn : current.nameEn,
                }))}
              />
            </div>
            <label>
              {ar ? "ملاحظات" : "Notes"}
              <input value={draft.notes} maxLength={500} onChange={event => setDraft(current => ({ ...current, notes: event.target.value }))} />
            </label>
            <div className="full catalog-actions">
              {editingId && <button type="button" className="catalog-button" onClick={() => { setEditingId(""); setDraft(emptyDraft); }}>{ar ? "إلغاء التعديل" : "Cancel edit"}</button>}
              <button type="button" className="catalog-button primary" onClick={() => void save()} disabled={saving || !draft.nameAr.trim()}>
                {editingId ? <Check size={14} /> : <Plus size={14} />}
                {saving ? (ar ? "جارٍ الحفظ…" : "Saving…") : editingId ? (ar ? "حفظ التعديل" : "Save changes") : (ar ? "إضافة لون" : "Add colour")}
              </button>
            </div>
          </div>
        )}
        {error && <div className="auth-message error" role="alert">{error}</div>}
        {notice && <div className="auth-message success" role="status">{notice}</div>}
        <div className="table-wrap color-catalog-table">
          <table>
            <thead>
              <tr>
                <th aria-label={ar ? "اللون" : "Swatch"}>{ar ? "اللون" : "Colour"}</th>
                <th>{ar ? "الاسم بالعربية" : "Arabic name"}</th>
                <th>{ar ? "الاسم بالإنجليزية" : "English name"}</th>
                <th>{ar ? "HEX" : "HEX"}</th>
                <th>{ar ? "ملاحظات" : "Notes"}</th>
                <th>{ar ? "الحالة" : "Status"}</th>
                {canManage && <th>{ar ? "الإجراءات" : "Actions"}</th>}
              </tr>
            </thead>
            <tbody>
              {colors.map(color => (
                <tr key={color.id}>
                  <td className="color-catalog-swatch" data-label={ar ? "اللون" : "Colour"}>
                    <span className={`color-dot${color.hex_code ? "" : " empty"}`} style={color.hex_code ? { background: color.hex_code } : undefined} aria-hidden="true" />
                  </td>
                  <td data-label={ar ? "الاسم بالعربية" : "Arabic name"}>
                    <span className={`color-dot color-dot-inline${color.hex_code ? "" : " empty"}`} style={color.hex_code ? { background: color.hex_code } : undefined} aria-hidden="true" />
                    {color.name_ar}
                  </td>
                  <td data-label={ar ? "الاسم بالإنجليزية" : "English name"} dir="ltr">{color.name_en || "—"}</td>
                  <td data-label="HEX" dir="ltr">{color.hex_code || "—"}</td>
                  <td data-label={ar ? "ملاحظات" : "Notes"} className="register-notes">{color.notes || "—"}</td>
                  <td data-label={ar ? "الحالة" : "Status"}>
                    <span className={`status ${color.is_active ? "status-completed" : "status-open"}`}>
                      {color.is_active ? (ar ? "نشط" : "Active") : (ar ? "موقوف" : "Inactive")}
                    </span>
                  </td>
                  {canManage && (
                    <td data-label={ar ? "الإجراءات" : "Actions"}>
                      <div className="catalog-actions">
                        <button type="button" className="catalog-button icon-only-action" title={ar ? "تعديل اللون" : "Edit colour"} aria-label={ar ? "تعديل اللون" : "Edit colour"} onClick={() => startEdit(color)}>
                          <Pencil size={14} />
                        </button>
                        <button type="button" className="catalog-button icon-only-action" disabled={busyId === color.id} title={color.is_active ? (ar ? "إيقاف اللون" : "Deactivate colour") : (ar ? "تفعيل اللون" : "Activate colour")} aria-label={color.is_active ? (ar ? "إيقاف اللون" : "Deactivate colour") : (ar ? "تفعيل اللون" : "Activate colour")} onClick={() => void toggle(color)}>
                          <Power size={14} />
                        </button>
                      </div>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
          {colors.length === 0 && <div className="empty-state">{ar ? "لا توجد ألوان بعد. أضف أول لون من النموذج أعلاه." : "No colours yet. Add the first one above."}</div>}
        </div>
      </div>
    </div>
  );
}
