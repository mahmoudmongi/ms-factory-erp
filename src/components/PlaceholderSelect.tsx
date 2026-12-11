import type { ChangeEvent, ReactNode } from "react";
import { X } from "lucide-react";
import type { Language } from "../i18n";

// A select that starts truly empty: the hint text is rendered as inactive
// background text (like an input placeholder), never as a selected option.
// The empty option carries the hint text so the field can always be cleared
// back to empty from the dropdown list; in the closed box its native text is
// transparent (via -webkit-text-fill-color, a property no other rule owns)
// and only the muted ::after background hint is visible — exactly one hint.
// While empty the box shows the dropdown arrow; once filled, the arrow is
// replaced by a small × that clears the selection in one tap.
export default function PlaceholderSelect({ value, disabled, required, onChange, hint, label, clearLabel, language, className = "", children }: {
  value: string;
  disabled?: boolean;
  required?: boolean;
  onChange: (e: ChangeEvent<HTMLSelectElement>) => void;
  hint: string;
  label?: string;
  clearLabel?: string;
  language?: Language;
  className?: string;
  children: ReactNode;
}) {
  const defaultClearLabel = clearLabel || (language === "en" ? "Clear selection" : "إفراغ الاختيار");
  function clearSelection() {
    onChange({ target: { value: "" }, currentTarget: { value: "" } } as unknown as ChangeEvent<HTMLSelectElement>);
  }
  return (
    <span className={`hint-select${value ? " has-value" : " is-empty"}${className ? ` ${className}` : ""}`} data-hint={hint}>
      <select value={value} data-filled={value ? true : undefined} disabled={disabled} required={required} onChange={onChange} aria-label={label}>
        <option value="">{hint}</option>
        {children}
      </select>
      {value && !disabled && (
        <button
          type="button"
          className="search-select-clear"
          aria-label={defaultClearLabel}
          title={defaultClearLabel}
          onMouseDown={e => e.preventDefault()}
          onClick={clearSelection}
        >
          <X size={14} />
        </button>
      )}
    </span>
  );
}
