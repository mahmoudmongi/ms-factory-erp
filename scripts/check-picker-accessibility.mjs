import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

for (const [path, component, optionName] of [
  ["src/components/SearchSelect.tsx", "SearchSelect", "o"],
  ["src/components/ProductPicker.tsx", "ProductPicker", "p"],
]) {
  const source = readFileSync(path, "utf8");
  assert.match(source, /useId/, `${component} must create a unique listbox id per instance.`);
  assert.match(source, /role="combobox"/, `${component} input must expose the combobox role.`);
  assert.match(source, /aria-expanded=\{open\}/, `${component} must expose expanded state.`);
  assert.match(source, /aria-haspopup="listbox"/, `${component} must declare its popup type.`);
  assert.match(source, /aria-autocomplete="list"/, `${component} must expose list autocomplete behavior.`);
  assert.match(source, /aria-controls=\{open \? listboxId : undefined\}/, `${component} must connect the combobox to its open listbox.`);
  assert.match(source, /aria-activedescendant=\{open && filtered\[highlight\] \? `\$\{listboxId\}-option-\$\{highlight\}` : undefined\}/, `${component} must expose the active option.`);
  assert.match(source, /id=\{listboxId\}[^>]*role="listbox"/, `${component} listbox must have the controlled id.`);
  assert.ok(source.includes("id={`${listboxId}-option-${i}`}"), `${component} options must have unique ids derived from the listbox id.`);
  assert.ok(source.includes(`key={${optionName}.id} type="button" role="option"`), `${component} options must preserve their stable React keys.`);
  assert.match(source, /if \(!open\) \{ setOpen\(true\); setHighlight\(0\); \}/, `${component} ArrowDown must open the list when closed.`);
  assert.match(source, /if \(!open\) \{ setOpen\(true\); setHighlight\(Math\.max\(filtered\.length - 1, 0\)\); \}/, `${component} ArrowUp must open the list at the last option when closed.`);
  assert.match(source, /e\.key === "Enter" && open && filtered\[highlight\]/, `${component} Enter must select the active option.`);
  assert.match(source, /e\.key === "Escape"/, `${component} Escape must close the popup.`);
  assert.match(source, /onBlur=/, `${component} must close after focus leaves.`);
  assert.match(source, /onMouseDown=\{e => \{ e\.preventDefault\(\); pick\(/, `${component} pointer selection must preserve input focus during option click.`);
  assert.match(source, /e\.key === "Tab" && open/, `${component} Tab must commit the highlighted option before focus moves on.`);
  assert.ok(source.includes("tabCommitTarget(filtered, highlight, highlightTouched, "), `${component} Tab must use the shared rule so an unhighlighted multi-result list is never auto-picked.`);
  assert.match(source, /e\.stopPropagation\(\);/, `${component} Escape must not bubble to the surrounding dialog.`);
  assert.match(source, /className="search-select-clear"[\s\S]{0,80}tabIndex=\{-1\}/, `${component} clear button must stay out of the tab order so Tab reaches the next field.`);
  assert.match(source, /placeholder=\{t\.searchPlaceholder\}|placeholder=\{placeholder\}/, `${component} must keep its placeholder contract.`);
  assert.match(source, /autoComplete="off"/, `${component} must disable native autocomplete so the listbox owns suggestions.`);
}

console.log("Picker accessibility contracts passed: combobox/listbox relationships, active descendant ids, keyboard opening/selection/dismissal, focus-safe pointer selection, and Tab-order hygiene.");
