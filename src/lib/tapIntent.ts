import { useRef } from "react";

/**
 * Tap vs scroll for selection controls (docs/DESIGN_FOUNDATION.md §17).
 *
 * A touch screen fires `pointerdown` at the very start of a gesture, before the
 * browser knows the finger will scroll. Opening a list there is what made
 * dropdowns pop open while the user was only scrolling the page, so every
 * selection control opens on the *completed* tap instead: same finger, moved
 * less than TAP_MOVE_LIMIT, released before TAP_TIME_LIMIT.
 */
export type TapStart = { x: number; y: number; at: number };

/** Finger drift during a real tap stays under this; a scroll exceeds it at once. */
export const TAP_MOVE_LIMIT = 10;
/** Longer presses are a long-press (context menu / selection), not a tap. */
export const TAP_TIME_LIMIT = 700;

export function tapStart(e: { clientX: number; clientY: number }, now = Date.now()): TapStart {
  return { x: e.clientX, y: e.clientY, at: now };
}

/** True once the gesture is no longer a tap: it moved, or it lasted too long. */
export function isTapAborted(start: TapStart | null, e: { clientX: number; clientY: number }, now = Date.now()): boolean {
  if (!start) return true;
  const dx = e.clientX - start.x;
  const dy = e.clientY - start.y;
  if (dx * dx + dy * dy > TAP_MOVE_LIMIT * TAP_MOVE_LIMIT) return true;
  return now - start.at > TAP_TIME_LIMIT;
}

/**
 * Turns one press into at most one `onTap`, and only when the press was a
 * deliberate tap. `pointercancel` (the browser claiming the gesture for
 * scrolling) and pointer drift both drop it, so scrolling over a field can
 * never open its list.
 */
export function useTapGesture(onTap: () => void) {
  const start = useRef<TapStart | null>(null);
  const pointerAt = useRef(0);
  return {
    onPointerDown: (e: React.PointerEvent) => {
      start.current = tapStart(e);
      pointerAt.current = Date.now();
    },
    onPointerMove: (e: React.PointerEvent) => {
      if (isTapAborted(start.current, e)) start.current = null;
    },
    onPointerUp: (e: React.PointerEvent) => {
      const tapped = !isTapAborted(start.current, e);
      start.current = null;
      if (tapped) onTap();
    },
    onPointerCancel: () => {
      start.current = null;
    },
    /** Focus produced by a pointer is not a tap — the tap itself opens the list. */
    focusedByPointer: () => Date.now() - pointerAt.current < 1000,
    /** Keyboard focus (Tab) still opens the list immediately. */
    onFocus: (e: React.FocusEvent, openOnKeyboardFocus: () => void) => {
      if (Date.now() - pointerAt.current < 1000) return;
      void e;
      openOnKeyboardFocus();
    },
  };
}
