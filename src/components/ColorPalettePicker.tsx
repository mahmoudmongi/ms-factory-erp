import { Check, Palette } from "lucide-react";
import type { Language } from "../i18n";
import { COLOR_PALETTE, normalizeHex, type PaletteShade } from "../lib/colorPalette";

/**
 * Shared palette + custom colour + HEX field. Used by the add-colour dialog and by the catalogue
 * form so adding and editing a colour both offer the palette instead of a bare HEX box.
 */
export default function ColorPalettePicker({
  value,
  onChange,
  language,
}: {
  value: string;
  onChange: (hex: string, shade?: PaletteShade) => void;
  language: Language;
}) {
  const ar = language === "ar";
  const current = normalizeHex(value);

  return (
    <div className="color-palette-picker">
      <div className="color-palette-block">
        <span className="color-palette-title"><Palette size={14} />{ar ? "لوحة الألوان" : "Colour palette"}</span>
        <div className="color-palette-families">
          {COLOR_PALETTE.map(family => (
            <div className="color-palette-family" key={family.key}>
              <small>{ar ? family.nameAr : family.nameEn}</small>
              <div className="color-palette-swatches">
                {family.shades.map(shade => {
                  const active = normalizeHex(shade.hex) === current;
                  return (
                    <button
                      key={`${family.key}-${shade.tone}`}
                      type="button"
                      className={`color-palette-swatch${active ? " selected" : ""}`}
                      style={{ background: shade.hex }}
                      onClick={() => onChange(shade.hex.toUpperCase(), shade)}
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

      <div className="color-custom-block">
        <span className="color-custom-row">
          <input
            className="color-chip-input"
            type="color"
            value={current || "#FFFFFF"}
            onChange={event => onChange(event.target.value.toUpperCase())}
            aria-label={ar ? "اختيار لون مخصص" : "Choose a custom colour"}
          />
          <span className="color-custom-preview" style={{ background: current || "#FFFFFF" }} aria-hidden="true" />
          <input
            className="color-hex-input"
            dir="ltr"
            value={value}
            maxLength={7}
            placeholder="#1A2B3C"
            onChange={event => onChange(event.target.value.toUpperCase())}
            aria-label={ar ? "كود اللون HEX" : "HEX code"}
          />
          <code className="color-custom-hex" dir="ltr">{current || (ar ? "بلا كود" : "no code")}</code>
        </span>
      </div>
    </div>
  );
}
