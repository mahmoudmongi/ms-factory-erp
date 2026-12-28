# SECURITY AUDIT — MS Factory ERP

**Stage:** 2 · **Date:** 2026-12-27 · **Mode:** read-only probes (no credential guessing, no writes)

## 1. Controls verified

| Control | Result | Evidence |
|---|---|---|
| RLS on every business table | 107/107, 192 policies | catalogue query |
| `anon` table grants | 0 tables | `role_table_grants` |
| `anon` EXECUTE on routines | Production **0**; Test **1** | `has_function_privilege('anon', …)` |
| SECURITY DEFINER with explicit `search_path` | **0 exceptions** in `public` + `private` | `proconfig` query |
| `float`/`double` money columns | 0 | `information_schema.columns` |
| `service_role` in client bundle | absent | grep over `src`, `public`, served assets |
| Edge Function CORS | allow-list; a foreign `Origin` receives the allowed origin, so the browser blocks the read | live probe: `Origin: https://evil.example` → `access-control-allow-origin: https://ms-factory-erp-dev.msfsys.workers.dev` |
| Login throttling | 5 attempts / 15-minute window, 15-minute block, HMAC-hashed key (username+IP unrecoverable) | `supabase/functions/username-login/index.ts:13-36` |
| Login failure response | uniform `401` for unknown user and bad password (no enumeration) | live probe |
| `private` schema over PostgREST | **not exposed** — `rpc/close_financial_period_impl` resolves to `public.*`, returns `PGRST202` 404 | live probe on Test |
| SQL injection surface | no dynamic SQL built from user input found in the audited RPCs | source review |

## 2. Findings

| ID | Finding | Severity |
|---|---|---|
| ISSUE-003 | `private` schema `USAGE` for `authenticated`; 226/229 functions executable; 25/26 write-capable ones have no permission check inside | P2 |
| ISSUE-002 | Test: `public.purchase_invoice_additional_cost_for_document` executable by `anon` (Production: not) | P2 |
| ISSUE-001 | Test: 4 views without `security_invoker` → view runs with owner rights, caller RLS not applied | P2 |
| ISSUE-008/009 | Runtime client errors reaching production (`…reading 'default'` ×16/30 days) and Test (`ClipboardCheck is not defined` ×10) | P2 |

**Why ISSUE-003 is P2 and not P0:** the private schema is not reachable through the PostgREST API (proven
above), so the grants are a defence-in-depth gap rather than an open door. They become exploitable the
moment (a) the schema is added to exposed schemas, or (b) a `SECURITY INVOKER` public wrapper forwards
untrusted arguments into an unguarded private writer. Recommended: revoke `USAGE`/`EXECUTE` from
`authenticated` on `private`, or gate each writer explicitly, then re-run `npm run test:db`.

## 3. Blocked / not verified

| Item | Reason |
|---|---|
| Narrow-role denial (e.g. `storekeeper` attempting a sales post) | Only one user exists in each environment (`super_admin`). Proving denial requires a second, narrowly privileged user — creating one is a write on Test and needs owner approval. |
| Supabase Auth "leaked password protection" | Dashboard-only setting; no API path from here. |
| Session/token lifetime and refresh behaviour | Requires interactive login through the UI. |
| GitHub Actions secret inventory | Values are masked; presence is inferred only from successful runs (see DEPLOYMENT-AUDIT). |

## 4. Assessment

No exploitable hole was proven. The structural weaknesses are all in the **Test** environment or in
defence-in-depth (private schema). The strongest parts of the security model are the all-tables RLS,
zero-`anon` surface on Production, and the login throttle implementation.
