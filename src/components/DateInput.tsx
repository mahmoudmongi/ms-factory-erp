import { useState, type InputHTMLAttributes } from "react";
import { formatDate } from "../lib/format";

/** Native date pickers keep working (calendar, min/max, keyboard) while the
 *  resting display is forced to the application-wide dd/mm/yyyy format.
 *  Chromium ignores the lang attribute on date inputs, so a transparent
 *  datetime edit plus an overlaid face is the only reliable day-first view. */
export default function DateInput({ value, onFocus, onBlur, ...rest }: InputHTMLAttributes<HTMLInputElement>) {
  const [focused, setFocused] = useState(false);
  const iso = typeof value === "string" ? value.slice(0, 10) : "";
  return (
    <span className={`erp-date-shell ${focused ? "is-focused" : ""}`} data-empty={iso ? "false" : "true"}>
      <input
        {...rest}
        type="date"
        value={value}
        onFocus={(event) => {
          setFocused(true);
          onFocus?.(event);
        }}
        onBlur={(event) => {
          setFocused(false);
          onBlur?.(event);
        }}
      />
      {!focused && <span className="erp-date-face" aria-hidden="true">{iso ? formatDate(iso) : "dd/mm/yyyy"}</span>}
    </span>
  );
}
