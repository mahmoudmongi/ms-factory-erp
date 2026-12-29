import { useEffect, useRef, useState, type ChangeEvent, type InputHTMLAttributes, type MouseEvent } from "react";

/** A dd/mm/yyyy field with a native calendar behind it.
 *
 *  Chromium renders `<input type="date">` in the browser locale, so focusing a
 *  native field flipped the visible order to mm/dd/yyyy — reported by the owner
 *  on every screen. The visible control is now a masked text input that always
 *  reads dd/mm/yyyy; the calendar opens from a real `<input type="date">` kept
 *  inside the same shell, so min/max and the picker keep working. */
type Props = Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "onChange" | "size"> & {
  value?: string | number | readonly string[];
  onChange?: (event: ChangeEvent<HTMLInputElement>) => void;
};

function isoFromValue(value: Props["value"]) {
  const raw = typeof value === "string" ? value.slice(0, 10) : "";
  return /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : "";
}

function elementValue(iso: string) {
  if (!iso) return "";
  const [year, month, day] = iso.split("-");
  return `${day}/${month}/${year}`;
}

function maskOf(input: string) {
  const digits = input.replace(/\D/g, "").slice(0, 8);
  return [digits.slice(0, 2), digits.slice(2, 4), digits.slice(4, 8)].filter(Boolean).join("/");
}

/** dd/mm/yyyy as typed → yyyy-mm-dd, or null when it is not a real date. */
function isoFromMask(input: string) {
  const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(input);
  if (!match) return null;
  const [, day, month, year] = match;
  const probe = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  if (
    probe.getUTCFullYear() !== Number(year) ||
    probe.getUTCMonth() !== Number(month) - 1 ||
    probe.getUTCDate() !== Number(day)
  ) {
    return null;
  }
  return `${year}-${month}-${day}`;
}

export default function DateInput({ value, onChange, onFocus, onBlur, onKeyDown, min, max, disabled, ...rest }: Props) {
  const iso = isoFromValue(value);
  const [text, setText] = useState(() => elementValue(iso));
  const [open, setOpen] = useState(false);
  const nativeRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) setText(elementValue(iso));
  }, [iso, open]);

  const emit = (next: string) => {
    if (next === iso) return;
    const target = { value: next, name: rest.name ?? "", id: rest.id ?? "", type: "date" };
    onChange?.({ target, currentTarget: target } as unknown as ChangeEvent<HTMLInputElement>);
  };

  const pickDate = (next: string) => {
    setText(elementValue(next));
    emit(next);
  };

  const openPicker = (event: MouseEvent<HTMLButtonElement>) => {
    event.preventDefault();
    event.stopPropagation();
    const node = nativeRef.current;
    if (!node) return;
    setOpen(true);
    const picker = (node as HTMLInputElement & { showPicker?: () => void }).showPicker;
    if (typeof picker === "function") {
      try {
        picker.call(node);
        return;
      } catch {
        /* Chromium refuses showPicker without user activation; fall back to focus. */
      }
    }
    node.focus();
  };

  const typeText = (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.target;
    const raw = input.value.replace(/[^\d/]/g, "").slice(0, 10);
    const atEnd = (input.selectionStart ?? raw.length) >= input.value.length;
    // Appending to a well-formed value (or typing digits only) keeps the mask;
    // any edit inside the value keeps the characters and separators exactly as
    // typed. Re-deriving the mask from all digits on every keystroke used to
    // shift the segments left, so editing "12" silently rewrote the year.
    const appending = atEnd && raw.length > text.length && raw.startsWith(text);
    const next = appending || !raw.includes("/") ? maskOf(raw) : raw;
    setText(next);
    const nextIso = isoFromMask(next);
    if (nextIso) pickDate(nextIso);
    else if (!next) pickDate("");
  };

  const finish = () => {
    setOpen(false);
    if (!text) {
      pickDate("");
      return;
    }
    const parsed = isoFromMask(text);
    if (!parsed) setText(elementValue(iso));
    else if (parsed !== iso) pickDate(parsed);
  };

  return (
    <span className={`erp-date-shell ${open ? "is-open" : ""}`} data-empty={iso ? "false" : "true"}>
      <input
        {...rest}
        type="text"
        className="erp-date-text"
        value={text}
        placeholder="dd/mm/yyyy"
        inputMode="numeric"
        autoComplete="off"
        spellCheck={false}
        disabled={disabled}
        onChange={typeText}
        onFocus={(event) => {
          setOpen(true);
          onFocus?.(event);
        }}
        onBlur={(event) => {
          finish();
          onBlur?.(event);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === "Escape") finish();
          onKeyDown?.(event);
        }}
      />
      <button
        type="button"
        className="erp-date-pick"
        tabIndex={-1}
        aria-label={rest["aria-label"] ? `${rest["aria-label"]} — dd/mm/yyyy` : "dd/mm/yyyy"}
        disabled={disabled}
        onClick={openPicker}
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
          <rect x="3" y="5" width="18" height="16" rx="2" />
          <path d="M3 10h18M8 3v4M16 3v4" />
        </svg>
      </button>
      <input
        ref={nativeRef}
        type="date"
        className="erp-date-native"
        tabIndex={-1}
        aria-hidden="true"
        min={min}
        max={max}
        disabled={disabled}
        value={iso}
        onChange={(event) => {
          const next = event.target.value;
          setText(elementValue(next));
          emit(next);
        }}
        onBlur={() => setOpen(false)}
      />
    </span>
  );
}
