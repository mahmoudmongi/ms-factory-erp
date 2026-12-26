import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";

// A static host cannot mint a per-request nonce, so the CSP pins the exact
// inline bootstrap script by hash. If the script changes, this check fails
// before the build can ship a page that the browser would refuse to run.
const html = readFileSync("index.html", "utf8");
const headers = readFileSync("public/_headers", "utf8");
const csp = /Content-Security-Policy:\s*(.+)/.exec(headers)?.[1] ?? "";
const scriptSrc = /script-src([^;]+)/.exec(csp)?.[1] ?? "";

assert.doesNotMatch(scriptSrc, /'unsafe-inline'/, "script-src must not allow inline scripts");

const inlineScripts = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map(m => m[1]);
assert.ok(inlineScripts.length > 0, "expected the inline bootstrap script in index.html");
for (const body of inlineScripts) {
  const hash = createHash("sha256").update(body, "utf8").digest("base64");
  assert.ok(scriptSrc.includes(`'sha256-${hash}'`), `script-src is missing 'sha256-${hash}' for an inline script`);
}
assert.match(csp, /Strict-Transport-Security|default-src 'self'/, "the CSP must stay locked to self");

console.log(`CSP: ${inlineScripts.length} inline script hash(es) pinned, no unsafe-inline.`);
