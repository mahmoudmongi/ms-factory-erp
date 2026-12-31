import type { ReactNode } from "react";

// Design System rule (docs/DESIGN_FOUNDATION.md §13): a form's notes field is the
// LAST data field — after header, lines and totals, immediately before the
// form actions. Every form that collects notes must render this component so
// the position, size and spacing can never drift between screens.
export default function FormNotes({
  value,
  onChange,
  label,
  placeholder,
  maxLength,
  rows = 2,
  className = "",
}: {
  value: string;
  onChange: (value: string) => void;
  label: ReactNode;
  placeholder?: string;
  maxLength?: number;
  rows?: number;
  className?: string;
}) {
  return (
    <label className={`full form-notes${className ? ` ${className}` : ""}`}>
      {label}
      <textarea
        className="form-notes-input"
        rows={rows}
        maxLength={maxLength}
        value={value}
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
      />
    </label>
  );
}
