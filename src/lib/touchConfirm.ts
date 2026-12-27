import { askConfirm } from "./confirmDialog";

const NARROW = "(max-width: 760px)";

export function isNarrowTouchScreen() {
  return typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia(NARROW).matches;
}

// On a phone a posting button sits under a thumb, not a pointer: ask once before
// an irreversible post. Desktop keeps the single-click flow.
export async function confirmOnTouch(message: string) {
  return isNarrowTouchScreen() ? askConfirm(message) : true;
}
