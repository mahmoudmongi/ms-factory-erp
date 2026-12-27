import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Workers Static Assets answers with `public, max-age=0, must-revalidate` unless _headers says
// otherwise, which makes every navigation revalidate each hashed chunk before it can paint.
// Measured 2026-12-27: the production worker was revalidating all 76 chunks on every load.

const headers = readFileSync("public/_headers", "utf8");

const block = (selector) => {
  const lines = headers.split("\n");
  const start = lines.findIndex(line => line.trim() === selector);
  assert.notEqual(start, -1, `_headers must declare a rule for ${selector}`);
  const collected = [];
  for (let i = start + 1; i < lines.length; i += 1) {
    const line = lines[i];
    if (!line.trim()) continue;
    if (!line.startsWith(" ")) break;
    collected.push(line.trim());
  }
  return collected;
};

const assets = block("/assets/*").find(line => /^Cache-Control:/i.test(line));
assert.ok(assets, "/assets/* must set Cache-Control");
assert.match(assets, /immutable/, "hashed assets must be immutable so repeat visits skip the network");
assert.match(assets, /max-age=(\d{7,})/, "hashed assets must live for at least ~4 months");

const everything = block("/*");
assert.ok(
  !everything.some(line => /^Cache-Control:/i.test(line)),
  "/* must not set Cache-Control: index.html has to stay revalidated or a deploy is invisible",
);

const worker = block("/sw.js").find(line => /^Cache-Control:/i.test(line));
assert.ok(worker, "/sw.js must set Cache-Control");
assert.match(worker, /no-cache/, "/sw.js must not be cached or the app never picks up a new build");

const security = everything.join("\n");
for (const header of ["Content-Security-Policy", "X-Frame-Options", "Strict-Transport-Security", "X-Content-Type-Options"]) {
  assert.ok(security.includes(header), `security headers must stay on /*: ${header} is missing`);
}

console.log("Asset caching contracts passed: immutable hashed chunks, revalidated shell and worker, security headers intact.");
