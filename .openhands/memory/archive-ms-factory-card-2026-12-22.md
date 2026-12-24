# MS Factory card — project memory

## What this repo is
Single-file Cloudflare Worker (`worker.js`) serving the MS Factory digital
business card (`/`, the QR target) and the admin dashboard (`/admin`), backed by
D1. Deployed at https://ms-factory-card.msfsys.workers.dev (no source in git
before this commit; the old deployed code was reconstructed from the live HTML).

## Diagnosis of the live bug (2026-12-22)
`POST /api/setup` on the deployed site returns 500 `{"error":"خطأ داخلي في الخادم"}`
for valid input, so no admin can ever be created.
Evidence gathered by probing the live API:
- `/api/admin/status` -> `{"setupNeeded":true}` (always true)
- setup with a 5-char password -> 400 with a proper validation message
  (so validation runs and the failure is later)
- setup with valid input takes ~300 ms vs ~140 ms for the rejected one, i.e.
  ~150-200 ms of PBKDF2 hashing happens, then the write fails
- `/api/login` with an unknown user -> 401 (so `SELECT ... FROM admins` does not
  throw, or its error is swallowed)
=> the failure is in the D1 write step of the setup handler, most likely a
missing `admins`/sessions table or a column-name mismatch.

## Environment notes
- No Cloudflare credentials in this sandbox: the site can only be fixed by
  handing the owner code to deploy (`npx wrangler deploy`).
- `wrangler dev --local` + local D1 works for end-to-end tests; delete
  `node_modules`, `package.json`, `.wrangler` before committing.
- Long heredocs through the terminal tool get truncated (~200 lines max) —
  write big files in chunks.
- The terminal tool rejects multi-command input that spans newlines outside a
  single heredoc; run one command per call.

## Free-plan constraints (owner will not pay)
- Workers Free: 100k requests/day, 10 ms CPU per request. PBKDF2 100k rounds
  costs ~14 ms CPU natively (25k ~5 ms), so the hash count is capped at 25k by
  default and overridable through the `PBKDF2_ITERATIONS` var.
- Stay away from R2, Cloudflare Images and Analytics Engine (paid or need a
  card). Images live as data URLs in D1 rows; D1 Free is 5 GB, 100k writes/day,
  2 MB max row.
- Stats are aggregated counters in `stats_daily` (one row per day, no IP, no
  cookies) so a page view costs a single tiny write.

## Feature set added within the Free plan (2026-12-22)
Public card (`/`): category chips + live search filter (client-side over
`data-cat` / `data-name`), featured badge and `featured`-first ordering,
per-product "استفسار" WhatsApp deep link prefilled with the product name,
multi-image gallery + lightbox (arrows flip glyph with `dir`, counter forced
`direction:ltr`), copy-link button with `navigator.clipboard` + textarea
fallback, WhatsApp/Facebook share links, vCard download, visit tracking.
SEO: canonical, og/twitter tags, JSON-LD `LocalBusiness`, `/robots.txt`,
`/sitemap.xml`.
`/qr`: printable A4 poster with a client-side QR (qrcodejs CDN) and `@media
print` rules, linked from the dashboard.
Dashboard: category_ar/category_en inputs, featured checkbox, one-click star
toggle per row (PUT `/api/products/:id` with only `featured` — partial update is
supported), per-product view counters, QR/preview links.

## Gotchas worth remembering
- `PUT /api/products/order` expects `{ids: [...]}`, not `{order: [...]}`.
- Password change is `POST /api/admin/password` with `{current, next}`.
- vCard is built client-side, there is no `/api/vcard` route.
- The session cookie only carries `Secure` when the request is https
  (`sessionCookie(token, maxAge, request)`), otherwise local http dev breaks.
- `grep -c` on the rendered HTML always returns 1 (single line) — use
  `grep -o ... | wc -l` to count occurrences.
- `node --check` fails on the `application/ld+json` and `application/json`
  blocks on the page; only the last inline script is real JS.

## Preview for the owner
Run `npx wrangler@3 dev --ip 0.0.0.0 --port 12000 --local` so the owner can open
https://work-1-accopowdqwiwayme.prod-runtime.all-hands.dev/ (the sandbox only
exposes ports 12000/12001). Local D1 state lives in `.wrangler/state` and holds
the seeded demo profile plus 5 products.

## NEXT STEP: deploy (blocked only on credentials)
DONE 2026-12-22: deployed and verified live. The setup 500 was a legacy
`admin_sessions` table (NOT NULL `username`); `ensureSessionTable()` recreates it.
The real business data was in the old `factory_profile` table and is now copied
into `profile` by `migrateLegacyProfile()`. D1 database name is
`ms-factory-card-db`. Remaining owner action: open /admin, create the admin
account, add products.

`./deploy.sh` resolves the account id and the D1 database id (`ms-factory`)
from the Cloudflare API, writes the id into `wrangler.toml`, runs
`wrangler deploy`, then prints the live `/api/admin/status`. It needs
`CLOUDFLARE_API_TOKEN` (Workers Scripts:Edit + D1:Edit); pass
`CLOUDFLARE_ACCOUNT_ID` too, or let the script discover it.
After deploying, open `/admin` on the live site: no admin row exists there yet,
so the page shows the first-run setup form. Verify `POST /api/setup` returns
200 (the original bug was a 500 from PBKDF2 exhausting the free-plan CPU
budget; iterations are now 25000 via `PBKDF2_ITERATIONS`).
