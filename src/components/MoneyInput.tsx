import type { InputHTMLAttributes } from "react";

// Money entry/display box: the amount itself is the only editable text and
// the currency sign sits inactive in the background at the end of the box
// (like a placeholder), updating automatically when the currency changes —
// typing never requires deleting the currency sign first.
export default function MoneyInput({ suffix, className = "", inputMode = "decimal", ...props }: InputHTMLAttributes<HTMLInputElement> & { suffix?: string }) {
  return (
    <span className={`money-input${className ? ` ${className}` : ""}`} data-suffix={suffix || undefined}>
      <input {...props} inputMode={inputMode} />
    </span>
  );
}
