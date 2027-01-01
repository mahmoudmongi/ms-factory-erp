import { useCallback, useEffect, useState } from "react";

/**
 * Geometry for a dropdown panel that floats above every clipping container.
 *
 * Panels used to be `position: absolute` children of their field, so any ancestor with
 * `overflow: auto/hidden` (every modal body, every scrollable table cell) cut them off — a colour
 * list opened near the bottom of the variants dialog lost its last rows behind the dialog edge.
 * The panel is now portalled to <body> and positioned from the trigger's viewport rectangle:
 * it opens downwards when there is room, flips upwards otherwise, and never grows past the
 * visible area, so it can always be scrolled to its last option.
 */
export type PanelPlacement = {
  top: number;
  left: number;
  width: number;
  maxHeight: number;
  side: "bottom" | "top";
};

const VIEWPORT_GAP = 8;
const ANCHOR_GAP = 4;
const MIN_USEFUL_SPACE = 140;

/** Mobile keeps the existing bottom sheet, which CSS already owns. */
export function isSheetViewport(): boolean {
  return typeof window !== "undefined" && window.matchMedia("(max-width: 760px)").matches;
}

export type PanelOptions = { maxHeight?: number; minWidth?: number; sheetOnMobile?: boolean };

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), Math.max(min, max));

export function computePanelPlacement(
  anchor: DOMRect,
  options: { maxHeight?: number; minWidth?: number } = {},
): PanelPlacement {
  const viewportWidth = window.innerWidth;
  const viewportHeight = window.innerHeight;
  // A trigger can sit inside a container that scrolled it out of sight (a dialog body, a table
  // cell). Clamp it to the visible area first, otherwise the panel would be placed off-screen.
  const anchorTop = clamp(anchor.top, VIEWPORT_GAP, viewportHeight - VIEWPORT_GAP);
  const anchorBottom = clamp(anchor.bottom, VIEWPORT_GAP, viewportHeight - VIEWPORT_GAP);
  const roomBelow = viewportHeight - anchorBottom - ANCHOR_GAP - VIEWPORT_GAP;
  const roomAbove = anchorTop - ANCHOR_GAP - VIEWPORT_GAP;
  const preferred = options.maxHeight ?? 320;
  const side: "bottom" | "top" = roomBelow >= Math.min(preferred, MIN_USEFUL_SPACE) || roomBelow >= roomAbove ? "bottom" : "top";
  const available = Math.max(side === "bottom" ? roomBelow : roomAbove, 0);
  const maxHeight = Math.max(Math.min(preferred, available), 120);
  const width = Math.min(Math.max(anchor.width, options.minWidth ?? 0), viewportWidth - VIEWPORT_GAP * 2);
  const left = clamp(anchor.left, VIEWPORT_GAP, viewportWidth - width - VIEWPORT_GAP);
  const top = side === "bottom"
    ? clamp(anchorBottom + ANCHOR_GAP, VIEWPORT_GAP, viewportHeight - VIEWPORT_GAP - maxHeight)
    : clamp(anchorTop - ANCHOR_GAP - maxHeight, VIEWPORT_GAP, viewportHeight - VIEWPORT_GAP - maxHeight);
  return { top, left, width, maxHeight, side };
}

/**
 * Follows a trigger element while its panel is open: recomputes on window resize, on any ancestor
 * scroll (capture phase, so scrolling a modal body counts) and on visual-viewport changes caused by
 * the mobile keyboard. Returns `null` while the panel should be laid out by CSS (bottom sheet).
 */
export function usePanelPlacement(
  anchorRef: { current: HTMLElement | null },
  open: boolean,
  options: PanelOptions = {},
): PanelPlacement | null {
  const { maxHeight, minWidth, sheetOnMobile = true } = options;
  const [placement, setPlacement] = useState<PanelPlacement | null>(null);

  const measure = useCallback(() => {
    const anchor = anchorRef.current;
    if (!anchor || (sheetOnMobile && isSheetViewport())) {
      setPlacement(null);
      return;
    }
    setPlacement(computePanelPlacement(anchor.getBoundingClientRect(), { maxHeight, minWidth }));
  }, [anchorRef, maxHeight, minWidth, sheetOnMobile]);

  useEffect(() => {
    if (!open) {
      setPlacement(null);
      return;
    }
    measure();
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", measure, true);
    const viewport = window.visualViewport;
    viewport?.addEventListener("resize", measure);
    viewport?.addEventListener("scroll", measure);
    return () => {
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", measure, true);
      viewport?.removeEventListener("resize", measure);
      viewport?.removeEventListener("scroll", measure);
    };
  }, [measure, open]);

  return placement;
}

/** Inline geometry for a portalled panel, or nothing when CSS owns the layout. */
export function placementStyle(placement: PanelPlacement | null): React.CSSProperties | undefined {
  if (!placement) return undefined;
  // Physical insets only: a logical `inset-inline` emitted after the shorthand resets `left`
  // in RTL, which dropped the panel to the end of the document instead of under its trigger.
  return {
    position: "fixed",
    top: placement.top,
    left: placement.left,
    right: "auto",
    bottom: "auto",
    width: placement.width,
    maxWidth: `calc(100vw - ${VIEWPORT_GAP * 2}px)`,
    maxHeight: placement.maxHeight,
  } as React.CSSProperties;
}
