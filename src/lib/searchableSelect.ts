/**
 * Progressive enhancement for every native <select> in the app: clicking,
 * tapping or focusing the control opens one searchable listbox where typing
 * filters options by a case-insensitive "contains" match. The native select
 * stays in the DOM (form validation, labels, styling and React controlled
 * values keep working); picking an option writes the value through the native
 * setter and dispatches input/change so React's onChange runs normally.
 *
 * Duplicate option values (e.g. a placeholder/hint empty option rendered twice)
 * are shown once in the popup, so menus never repeat the same choice.
 */
type PopupItem = {
  value: string;
  label: string;
  group: string;
  disabled: boolean;
};

import { isTapAborted, tapStart, type TapStart } from "./tapIntent";

let installed = false;
let activeSelect: HTMLSelectElement | null = null;
let tapBegin: TapStart | null = null;
let tapSelect: HTMLSelectElement | null = null;
// A tap opens the list on pointerup, but iOS opens its native picker on the
// touchend that follows: keep cancelling it for a moment after the tap.
let pickerGuardUntil = 0;
let popup: HTMLDivElement | null = null;
let searchInput: HTMLInputElement | null = null;
let optionsBox: HTMLDivElement | null = null;
let emptyBox: HTMLDivElement | null = null;
let allItems: PopupItem[] = [];
let visibleItems: PopupItem[] = [];
let highlighted = 0;
let queryActive = false;
let observer: MutationObserver | null = null;

const isEnglish = () => document.documentElement.lang === "en";
const normalize = (value: string) => value.replace(/\s+/g, " ").trim().toLocaleLowerCase();

function optionLabel(option: HTMLOptionElement) {
  return (option.label || option.textContent || "").replace(/\s+/g, " ").trim();
}

/** Reads native <option> children (including <optgroup>) and removes repeated values. */
function readOptions(select: HTMLSelectElement): PopupItem[] {
  const result: PopupItem[] = [];
  const seen = new Set<string>();
  const options = Array.from(select.options);
  for (const option of options) {
    if (option.hidden) continue;
    const value = option.value;
    if (seen.has(value)) continue;
    seen.add(value);
    const label = optionLabel(option) || value;
    if (!label && !value) continue;
    const parent = option.parentElement;
    const group = parent instanceof HTMLOptGroupElement ? parent.label.trim() : "";
    result.push({ value, label, group, disabled: option.disabled });
  }
  return result;
}

function ensurePopup() {
  if (popup) return;
  popup = document.createElement("div");
  popup.className = "erp-select-popup";
  popup.setAttribute("role", "dialog");
  popup.hidden = true;

  const searchWrap = document.createElement("div");
  searchWrap.className = "erp-select-search-wrap";
  searchInput = document.createElement("input");
  searchInput.type = "text";
  searchInput.className = "erp-select-search";
  searchInput.autocomplete = "off";
  searchInput.spellcheck = false;
  searchInput.setAttribute("role", "combobox");
  searchInput.setAttribute("aria-autocomplete", "list");
  searchInput.setAttribute("aria-expanded", "true");
  searchWrap.appendChild(searchInput);

  optionsBox = document.createElement("div");
  optionsBox.className = "erp-select-options";
  optionsBox.setAttribute("role", "listbox");

  emptyBox = document.createElement("div");
  emptyBox.className = "erp-select-empty";
  emptyBox.hidden = true;

  popup.appendChild(searchWrap);
  popup.appendChild(optionsBox);
  popup.appendChild(emptyBox);
  document.body.appendChild(popup);

  // Keep focus in the search input while clicking list entries/scrollbar.
  popup.addEventListener("mousedown", (e) => {
    if (e.target !== searchInput) e.preventDefault();
  });

  searchInput.addEventListener("input", () => {
    queryActive = true;
    filterItems();
  });

  searchInput.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      moveHighlight(1);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      moveHighlight(-1);
    } else if (e.key === "Home") {
      e.preventDefault();
      setHighlightToEdge(1);
    } else if (e.key === "End") {
      e.preventDefault();
      setHighlightToEdge(-1);
    } else if (e.key === "Enter") {
      e.preventDefault();
      const item = visibleItems[highlighted];
      if (item && !item.disabled) choose(item);
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close(true);
    } else if (e.key === "Tab") {
      close(true);
    }
  });

  searchInput.addEventListener("blur", () => {
    window.setTimeout(() => {
      if (!activeSelect || !popup) return;
      if (popup.contains(document.activeElement) || document.activeElement === activeSelect) return;
      close(false);
    }, 120);
  });

  // Selecting an option with a real mouse click (also covers automated clicks).
  optionsBox.addEventListener("click", (e) => {
    const target = (e.target as Element | null)?.closest<HTMLButtonElement>(".erp-select-option");
    if (!target) return;
    const index = Number(target.dataset.index);
    const item = visibleItems[index];
    if (item && !item.disabled) choose(item);
  });
}

function updateLabels() {
  if (!searchInput || !emptyBox || !searchInput) return;
  const english = isEnglish();
  searchInput.placeholder = english ? "Type to search…" : "اكتب للبحث…";
  searchInput.setAttribute("aria-label", english ? "Search options" : "بحث في الخيارات");
  emptyBox.textContent = english ? "No matching results" : "لا توجد نتائج مطابقة";
}

function positionPopup(select: HTMLSelectElement) {
  if (!popup) return;
  const rect = select.getBoundingClientRect();
  // On phones the virtual keyboard shrinks the visual viewport without
  // changing the layout viewport. Use the visible height so the list opens
  // above the field when the keyboard would cover it.
  const visual = window.visualViewport;
  const viewportWidth = visual?.width ?? window.innerWidth;
  const viewportHeight = visual?.height ?? window.innerHeight;
  const width = Math.max(120, Math.min(rect.width, viewportWidth - 16));
  const left = Math.max(8, Math.min(rect.left, viewportWidth - width - 8));
  const top = Math.max(4, rect.top);
  // The editable combobox takes over the native select's exact box; its
  // dropdown panel opens below (or above when space is tight).
  popup.style.width = `${width}px`;
  popup.style.left = `${left}px`;
  popup.style.top = `${top}px`;
  popup.style.bottom = "auto";
  const spaceBelow = viewportHeight - rect.bottom - 8;
  const spaceAbove = rect.top - 8;
  const openAbove = spaceBelow < 200 && spaceAbove > spaceBelow;
  popup.classList.toggle("is-above", openAbove);
  const listHeight = Math.max(140, Math.min(330, openAbove ? spaceAbove : spaceBelow));
  popup.style.setProperty("--erp-select-list-max", `${listHeight}px`);
  const computed = window.getComputedStyle(select);
  if (searchInput) {
    searchInput.style.height = `${rect.height}px`;
    searchInput.style.fontSize = computed.fontSize;
    searchInput.style.fontFamily = computed.fontFamily;
    searchInput.style.fontWeight = computed.fontWeight;
    searchInput.style.color = computed.color;
    searchInput.style.borderRadius = computed.borderRadius;
    searchInput.style.padding = computed.padding;
    searchInput.style.direction = computed.direction;
    searchInput.style.textAlign = computed.textAlign;
  }
}

function renderOptions() {
  if (!optionsBox || !emptyBox) return;
  optionsBox.replaceChildren();
  emptyBox.hidden = visibleItems.length > 0;
  optionsBox.hidden = visibleItems.length === 0;
  visibleItems.forEach((item, index) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `erp-select-option${index === highlighted ? " is-highlighted" : ""}${item.value === (activeSelect?.value ?? "") ? " is-selected" : ""}${item.disabled ? " is-disabled" : ""}`;
    button.setAttribute("role", "option");
    button.setAttribute("aria-selected", String(index === highlighted));
    button.dataset.index = String(index);
    button.disabled = item.disabled;
    button.tabIndex = -1;
    const label = document.createElement("span");
    label.className = "erp-select-option-label";
    label.textContent = item.label;
    button.appendChild(label);
    if (item.group) {
      const meta = document.createElement("small");
      meta.textContent = item.group;
      button.appendChild(meta);
    }
    button.addEventListener("mouseenter", () => {
      if (item.disabled || highlighted === index) return;
      highlighted = index;
      updateHighlightedOption();
    });
    optionsBox!.appendChild(button);
  });
}

function updateHighlightedOption() {
  if (!optionsBox) return;
  const buttons = optionsBox.querySelectorAll<HTMLButtonElement>(".erp-select-option");
  buttons.forEach((button, index) => {
    const active = index === highlighted;
    button.classList.toggle("is-highlighted", active);
    button.setAttribute("aria-selected", String(active));
    if (active) button.scrollIntoView({ block: "nearest" });
  });
}

function filterItems() {
  const query = queryActive ? normalize(searchInput?.value || "") : "";
  const terms = query.split(" ").filter(Boolean);
  visibleItems = terms.length
    ? allItems.filter((item) => {
        const haystack = normalize(`${item.label} ${item.group} ${item.value}`);
        return terms.every((term) => haystack.includes(term));
      })
    : allItems;
  const selected = activeSelect?.value ?? "";
  const selectedIndex = visibleItems.findIndex((item) => item.value === selected && !item.disabled);
  highlighted = selectedIndex >= 0 ? selectedIndex : visibleItems.findIndex((item) => !item.disabled);
  if (highlighted < 0) highlighted = 0;
  renderOptions();
}

function moveHighlight(direction: 1 | -1) {
  if (!visibleItems.length) return;
  let index = highlighted;
  for (let step = 0; step < visibleItems.length; step += 1) {
    index = (index + direction + visibleItems.length) % visibleItems.length;
    if (!visibleItems[index].disabled) {
      highlighted = index;
      updateHighlightedOption();
      return;
    }
  }
}

function setHighlightToEdge(edge: 1 | -1) {
  if (!visibleItems.length) return;
  if (edge === 1) {
    highlighted = visibleItems.findIndex((item) => !item.disabled);
  } else {
    for (let index = visibleItems.length - 1; index >= 0; index -= 1) {
      if (!visibleItems[index].disabled) {
        highlighted = index;
        break;
      }
    }
  }
  if (highlighted < 0) highlighted = 0;
  updateHighlightedOption();
}

function stopObserver() {
  observer?.disconnect();
  observer = null;
}

function close(restoreFocus: boolean) {
  const select = activeSelect;
  activeSelect = null;
  forgetTap();
  queryActive = false;
  stopObserver();
  if (popup) {
    popup.hidden = true;
    popup.classList.remove("is-above");
  }
  if (searchInput) {
    searchInput.value = "";
    searchInput.removeAttribute("style");
  }
  if (select) {
    select.classList.remove("erp-select-hidden");
    select.setAttribute("aria-expanded", "false");
    if (restoreFocus && select.isConnected) select.focus({ preventScroll: true });
  }
}

function open(select: HTMLSelectElement, initialQuery = "") {
  if (!select.isConnected || select.disabled) return;
  if (select.multiple || select.size > 1) return;
  ensurePopup();
  if (!popup || !searchInput) return;
  if (activeSelect && activeSelect !== select) {
    activeSelect.classList.remove("erp-select-hidden");
    activeSelect.setAttribute("aria-expanded", "false");
  }
  activeSelect = select;
  allItems = readOptions(select);
  updateLabels();
  select.setAttribute("aria-expanded", "true");
  select.classList.add("erp-select-hidden");
  popup.hidden = false;
  const selectedOption = Array.from(select.options).find((option) => option.value === select.value);
  const selectedLabel = selectedOption ? optionLabel(selectedOption) : "";
  const hasInitialQuery = initialQuery.length > 0;
  queryActive = hasInitialQuery;
  searchInput.value = hasInitialQuery ? initialQuery : selectedLabel;
  positionPopup(select);
  filterItems();
  searchInput.focus({ preventScroll: true });
  if (hasInitialQuery) searchInput.setSelectionRange(initialQuery.length, initialQuery.length);
  else searchInput.select();
  observer?.disconnect();
  observer = new MutationObserver(() => {
    if (activeSelect && !activeSelect.isConnected) close(false);
  });
  observer.observe(document.body, { childList: true, subtree: true });
}

function choose(item: PopupItem) {
  const select = activeSelect;
  if (!select) return;
  close(false);
  if (!select.isConnected) return;
  const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")?.set;
  if (setter) setter.call(select, item.value);
  else select.value = item.value;
  select.dispatchEvent(new Event("input", { bubbles: true }));
  select.dispatchEvent(new Event("change", { bubbles: true }));
  if (select.isConnected) select.focus({ preventScroll: true });
}

function selectFromEvent(target: EventTarget | null) {
  if (!(target instanceof HTMLSelectElement)) return null;
  if (target.multiple || target.size > 1) return null;
  return target;
}

function forgetTap() {
  tapBegin = null;
  tapSelect = null;
}

/** One deliberate tap on a select: open its list, or close it if already open. */
function openFromTap(select: HTMLSelectElement, e: Event) {
  // The browser's native picker must never open over the searchable list.
  e.preventDefault();
  e.stopPropagation();
  if (activeSelect === select) close(true);
  else open(select);
}

function onPointerDown(e: Event) {
  const target = e.target instanceof Element ? e.target : null;
  if (activeSelect && popup && target && popup.contains(target)) return;
  const select = selectFromEvent(e.target);
  if (!select) {
    forgetTap();
    if (activeSelect) close(false);
    return;
  }
  if (select.disabled) return;
  // Record only. Opening here (the old behaviour) fired while the finger was
  // still down, so a scroll gesture over the field popped the list open and
  // `preventDefault` blocked the scroll. Nothing is prevented now: the page
  // keeps scrolling, and the list opens on the completed tap below.
  tapBegin = tapStart(e as PointerEvent);
  tapSelect = select;
}

function onPointerMove(e: Event) {
  if (tapBegin && isTapAborted(tapBegin, e as PointerEvent)) forgetTap();
}

function onPointerUp(e: Event) {
  const select = selectFromEvent(e.target);
  const tapped = select !== null && select === tapSelect && !select.disabled
    && tapBegin !== null && !isTapAborted(tapBegin, e as PointerEvent);
  forgetTap();
  if (!select || !tapped) return;
  pickerGuardUntil = Date.now() + 500;
  openFromTap(select, e);
}

function onPointerCancel() {
  forgetTap();
}

// iOS opens the native picker on touchend, where a pointerup preventDefault is
// too early to cancel it. A tap is cancelable; a scroll gesture is not.
function onTouchEnd(e: Event) {
  if (!e.cancelable) return;
  const select = selectFromEvent(e.target);
  if (!select || select.disabled) return;
  const touch = (e as TouchEvent).changedTouches[0];
  const tapped = tapBegin !== null && select === tapSelect
    && !!touch && !isTapAborted(tapBegin, touch);
  forgetTap();
  if (tapped || Date.now() < pickerGuardUntil) e.preventDefault();
}

function onTouchStart(e: Event) {
  const select = selectFromEvent(e.target);
  const touch = (e as TouchEvent).changedTouches[0];
  if (!select || select.disabled || !touch) return;
  tapBegin = tapStart(touch);
  tapSelect = select;
}

/** Engines without PointerEvent: a mouse press is already a completed gesture. */
function onLegacyMouseDown(e: Event) {
  const target = e.target instanceof Element ? e.target : null;
  if (activeSelect && popup && target && popup.contains(target)) return;
  const select = selectFromEvent(e.target);
  if (!select) {
    forgetTap();
    if (activeSelect) close(false);
    return;
  }
  if (select.disabled) return;
  openFromTap(select, e);
}

function onLegacyTouchEnd(e: Event) {
  if (!tapBegin) return;
  const select = selectFromEvent(e.target);
  const touch = (e as TouchEvent).changedTouches[0];
  const tapped = select !== null && select === tapSelect && !select.disabled
    && !!touch && !isTapAborted(tapBegin, touch);
  forgetTap();
  if (select && tapped && e.cancelable) openFromTap(select, e);
}

function onClick(e: Event) {
  const select = selectFromEvent(e.target);
  if (!select) return;
  if (select.disabled) return;
  e.preventDefault();
  e.stopPropagation();
  // Fallback for engines without pointer events, and the only path for a
  // keyboard-generated click. Already-open is a no-op, never a close.
  if (activeSelect !== select) open(select);
}

function onKeyDown(e: Event) {
  const keyboard = e as KeyboardEvent;
  const target = keyboard.target;
  if (!(target instanceof HTMLSelectElement)) return;
  const select = selectFromEvent(target);
  if (!select || select.disabled) return;
  if (keyboard.key === "Tab" || keyboard.key === "Escape") return;
  if (keyboard.isComposing) return;
  const openKeys = ["ArrowDown", "ArrowUp", "Enter", " ", "Backspace"];
  const printable = keyboard.key.length === 1 && !keyboard.ctrlKey && !keyboard.metaKey && !keyboard.altKey;
  if (openKeys.includes(keyboard.key) || printable) {
    keyboard.preventDefault();
    keyboard.stopPropagation();
    const initial = printable && keyboard.key !== " " ? keyboard.key : "";
    open(select, initial);
  }
}

function install() {
  if (installed || typeof document === "undefined") return;
  installed = true;
  if ("PointerEvent" in window) {
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("pointermove", onPointerMove, true);
    document.addEventListener("pointerup", onPointerUp, true);
    document.addEventListener("pointercancel", onPointerCancel, true);
    document.addEventListener("touchend", onTouchEnd, true);
  } else {
    document.addEventListener("mousedown", onLegacyMouseDown, true);
    document.addEventListener("touchstart", onTouchStart, true);
    document.addEventListener("touchmove", onPointerMove, true);
    document.addEventListener("touchend", onLegacyTouchEnd, true);
  }
  document.addEventListener("click", onClick, true);
  document.addEventListener("keydown", onKeyDown, true);
  let lastWidth = window.innerWidth;
  const reposition = () => { if (activeSelect) positionPopup(activeSelect); };
  window.addEventListener("resize", () => {
    const widthChanged = Math.abs(window.innerWidth - lastWidth) > 1;
    lastWidth = window.innerWidth;
    if (!activeSelect) return;
    // A phone keyboard fires resize while the width stays the same; keep the
    // list open and re-anchor it. Orientation changes still close it.
    if (widthChanged) close(false);
    else reposition();
  });
  window.visualViewport?.addEventListener("resize", reposition);
  window.visualViewport?.addEventListener("scroll", reposition);
  window.addEventListener("scroll", (e) => {
    if (!activeSelect) return;
    const target = e.target;
    if (popup && target instanceof Node && popup.contains(target)) return;
    // Scrolling to reveal the focused field (often caused by the keyboard)
    // must not dismiss the list.
    reposition();
  }, true);
  window.addEventListener("blur", () => {
    if (activeSelect && document.activeElement !== searchInput) close(false);
  });
}

export function installSearchableSelects() {
  install();
}
