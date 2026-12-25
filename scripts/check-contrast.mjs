// WCAG contrast contract for the design tokens in the final CSS layer.
// Every text/background pair the UI actually uses must stay at or above 4.5:1
// (AA for normal text) in both themes. Values are read from src/ux-polish.css,
// so a token edit that lowers readability fails the build instead of shipping.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const MIN_RATIO = 4.5;

function channel(value) {
  const c = value / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function luminance(hex) {
  const clean = hex.replace("#", "");
  const full = clean.length === 3 ? [...clean].map((c) => c + c).join("") : clean;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) throw new Error(`Unsupported colour: ${hex}`);
  const [r, g, b] = [0, 2, 4].map((i) => channel(parseInt(full.slice(i, i + 2), 16)));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(foreground, background) {
  const a = luminance(foreground);
  const b = luminance(background);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

assert.equal(Math.round(contrast("#000000", "#ffffff") * 100) / 100, 21);
assert.equal(Math.round(contrast("#ffffff", "#ffffff") * 100) / 100, 1);
assert.equal(Math.round(contrast("#777777", "#ffffff") * 100) / 100, 4.48);

const css = readFileSync("src/ux-polish.css", "utf8");
const darkStart = css.search(/html\[data-theme=["']dark["']\]\s*\{/);
if (darkStart < 0) throw new Error("The dark theme token block is missing from src/ux-polish.css");

const light = {};
const dark = {};
for (const match of css.matchAll(/(--erp-[a-z-]+)\s*:\s*(#[0-9a-fA-F]{6})\b/g)) {
  const target = match.index < darkStart ? light : dark;
  target[match[1]] = match[2];
}

const pairs = [
  ["text", "surface", "body text on a panel"],
  ["text", "bg", "body text on the page"],
  ["text", "surface-soft", "body text on a soft panel"],
  ["muted", "surface", "secondary text on a panel"],
  ["muted", "bg", "secondary text on the page"],
  ["muted", "surface-soft", "secondary text on a soft panel"],
  ["success-text", "success-bg", "success label"],
  ["warning-text", "warning-bg", "warning label"],
  ["danger-text", "danger-bg", "danger label"],
  ["info-text", "info-bg", "info label"],
];

// The dark primary button paints its own literals, so guard them separately.
const darkPrimary = css.match(/html\[data-theme=["']dark["']\]\s*\.primary-button[^{]*\{([^}]*)\}/);
const darkButtonColor = darkPrimary?.[1].match(/color:\s*(#[0-9a-fA-F]{6})/)?.[1];
const darkButtonBg = darkPrimary?.[1].match(/background:\s*(#[0-9a-fA-F]{6})/)?.[1];

const checks = [];
for (const [theme, tokens] of [["light", light], ["dark", dark]]) {
  const resolved = { ...light, ...tokens };
  for (const [fg, bg, label] of pairs) {
    const foreground = resolved[`--erp-${fg}`];
    const background = resolved[`--erp-${bg}`];
    if (!foreground || !background) throw new Error(`Missing token pair for ${theme}: --erp-${fg} / --erp-${bg}`);
    checks.push({ theme, label, foreground, background, ratio: contrast(foreground, background) });
  }
  checks.push({
    theme,
    label: "primary button label",
    foreground: "#ffffff",
    background: theme === "dark" ? darkButtonBg : resolved["--erp-primary"],
    ratio: contrast("#ffffff", theme === "dark" ? darkButtonBg : resolved["--erp-primary"]),
  });
}

const failures = checks.filter((check) => check.ratio < MIN_RATIO);
const weakest = [...checks].sort((a, b) => a.ratio - b.ratio)[0];
if (failures.length) {
  for (const failure of failures) {
    console.error(
      `${failure.theme}: ${failure.label} ${failure.foreground} on ${failure.background} = ${failure.ratio.toFixed(2)}:1`,
    );
  }
  throw new Error(`Contrast contract failed: ${failures.length} pair(s) below ${MIN_RATIO}:1`);
}

console.log(
  `Contrast contract passed: ${checks.length} token pairs at or above ${MIN_RATIO}:1 ` +
    `(weakest ${weakest.theme} ${weakest.label} ${weakest.ratio.toFixed(2)}:1).`,
);
