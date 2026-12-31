import { useEffect, useState } from "react";
import type { Language } from "../i18n";
import PlaceholderSelect from "./PlaceholderSelect";
import ColorSelect from "./ColorSelect";
import { ensureProductColorVariant, type ColorRow } from "../lib/colors";

export type VariantLite = {
  id: string;
  size_code: string | null;
  color_code: string | null;
  color_id?: string | null;
  barcode?: string | null;
};

/**
 * One control pair for "which colour / which size of this item".
 *
 * Colour-managed items pick from the central catalogue; choosing a colour (or size) resolves
 * to the item's variant in the database, so the line still posts against a real variant.
 * Items whose variants only carry the old free-text colour keep the previous combined list,
 * so nothing that already works changes shape.
 */
export default function VariantColorField({
  productId,
  variants,
  colors,
  value,
  onChange,
  onVariantResolved,
  onCatalogueChanged,
  canManageColors,
  language,
  disabled,
  hasColors,
}: {
  productId: string;
  variants: VariantLite[];
  colors: ColorRow[];
  value: string;
  onChange: (variantId: string) => void;
  onVariantResolved?: (variantId: string) => void;
  onCatalogueChanged?: () => void;
  canManageColors: boolean;
  language: Language;
  disabled?: boolean;
  hasColors?: boolean;
}) {
  const ar = language === "ar";
  const selected = variants.find(variant => variant.id === value) || null;
  const sizes = [...new Set(variants.map(variant => variant.size_code).filter((size): size is string => !!size))].sort();
  const colourManaged = !!hasColors || variants.some(variant => !!variant.color_id);
  const [pendingSize, setPendingSize] = useState<string>(selected?.size_code || "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    setPendingSize(selected?.size_code || "");
  }, [selected?.id, selected?.size_code]);

  if (!colourManaged) {
    return (
      <PlaceholderSelect
        value={value}
        disabled={disabled}
        hint={ar ? "بدون متغير" : "No variant"}
        label={ar ? "المقاس / اللون" : "Size / colour"}
        language={language}
        onChange={event => onChange(event.target.value)}
      >
        {variants.map(variant => (
          <option key={variant.id} value={variant.id}>
            {[variant.size_code, variant.color_code].filter(Boolean).join(" · ") || "—"}
          </option>
        ))}
      </PlaceholderSelect>
    );
  }

  async function resolve(colorId: string, size: string) {
    if (!colorId) {
      onChange("");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const variantId = await ensureProductColorVariant(productId, colorId, size || null);
      onCatalogueChanged?.();
      onVariantResolved?.(variantId);
      onChange(variantId);
    } catch (caught) {
      const code = String((caught as { code?: string } | null)?.code || "");
      setError(code === "42501"
        ? (ar ? "لا تملك صلاحية ربط الألوان بالأصناف." : "You cannot link colours to items.")
        : (ar ? "تعذر تجهيز متغير هذا اللون." : "Could not prepare this colour variant."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <span className="variant-color-field">
      <span className="catalog-actions">
        {sizes.length > 0 && (
          <PlaceholderSelect
            value={pendingSize}
            disabled={disabled || busy}
            hint={ar ? "المقاس" : "Size"}
            label={ar ? "المقاس" : "Size"}
            language={language}
            onChange={event => {
              const size = event.target.value;
              setPendingSize(size);
              if (selected?.color_id) void resolve(selected.color_id, size);
            }}
          >
            {sizes.map(size => <option key={size} value={size}>{size}</option>)}
          </PlaceholderSelect>
        )}
        <ColorSelect
          colors={colors}
          value={selected?.color_id || ""}
          canManage={canManageColors}
          language={language}
          disabled={disabled || busy}
          label={ar ? "اللون" : "Colour"}
          hint={ar ? "اختر اللون" : "Select colour"}
          onCreated={() => onCatalogueChanged?.()}
          onChange={colorId => void resolve(colorId, pendingSize)}
        />
      </span>
      {busy && <small className="caption">{ar ? "جارٍ تجهيز المتغير…" : "Preparing variant…"}</small>}
      {!busy && selected && !selected.color_id && selected.color_code && (
        <small className="caption">
          {ar ? `اللون المسجل «${selected.color_code}» غير مرتبط بالدليل — اختر اللون لربطه.` : `Recorded colour “${selected.color_code}” is not linked to the catalogue — pick it to link it.`}
        </small>
      )}
      {error && <small className="invoice-line-error" role="alert">{error}</small>}
    </span>
  );
}
