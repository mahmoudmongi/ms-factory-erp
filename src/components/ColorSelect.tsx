import { useState } from "react";
import type { Language } from "../i18n";
import type { ColorRow } from "../lib/colors";
import ColorPickerDialog from "./ColorPickerDialog";
import ColorSwatchSelect from "./ColorSwatchSelect";

/**
 * Colour picker backed by the central catalogue: the trigger shows the colour itself, the panel
 * searches Arabic and English names, and the "+" opens the palette dialog in place so adding a
 * colour never leaves the screen or loses the form being filled.
 */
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
  invalid,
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
  invalid?: boolean;
  className?: string;
}) {
  const [open, setOpen] = useState(false);

  return (
    <span className={`color-select${className ? ` ${className}` : ""}`}>
      <ColorSwatchSelect
        colors={colors}
        value={value}
        onChange={onChange}
        onAdd={() => setOpen(true)}
        canManage={canManage}
        language={language}
        label={label}
        hint={hint}
        disabled={disabled}
        invalid={invalid}
      />
      <ColorPickerDialog
        open={open}
        colors={colors}
        canManage={canManage}
        language={language}
        onClose={() => setOpen(false)}
        onCreated={color => {
          onCreated?.(color);
          onChange(color.id);
        }}
      />
    </span>
  );
}
