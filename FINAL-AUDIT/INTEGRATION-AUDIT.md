# INTEGRATION AUDIT — MS Factory ERP

**Stage:** 2 · **Date:** 2026-12-27 · **Mode:** read-only probes + source review

| Integration | Configuration | Verified in this stage |
|---|---|---|
| Supabase Auth — username login | `username-login` Edge Function, rate-limited, HMAC key, uniform 401 | Live probe: foreign origin cannot read the response; unknown user → 401 |
| Supabase Auth — user provisioning | `admin-create-user` (service role stays inside the function) | Source review; no service key in the served bundle |
| Realtime | `useErpRealtimeRefresh` feeds silent refresh; hidden pages must respect `isActive` | Source review; behaviour fix landed 2026-12-27, live re-test pending |
| Cloudflare Worker (2 environments) | static assets + SPA fallback | Live: production HTML 200; served chunk contains the new RPC |
| Excel export/import (`xlsx`) | client-side | Source review only — behaviour test pending (FUN-14) |
| PDF / share (`jspdf`) | client-side document rendering | Source review only — fidelity test pending (UX-06) |
| Manager.io CSV intake | staged batches + `needs_review` on mismatch | Source review + prior audit docs; live behaviour pending |
| PWA service worker | production only, versioned assets, never caches Supabase/auth | `public/sw.js`, headers check |
| Backup → B2 → isolated restore | verified by run `52153002863` | Yes (DEPLOYMENT-AUDIT §3) |

## Findings

| ID | Finding | Severity |
|---|---|---|
| INT-R1 | Realtime bursts, Excel, PDF and Manager import have no executed test yet | pending stage 3 |
| INT-R2 | `APP_ORIGIN` default allow-list contains only the two Worker origins — correct today, but a future custom domain must be added or logins will be blocked by CORS | P4 |

## Assessment

No integration is demonstrably broken. Half of them are verified by configuration/source only and are
therefore listed as **pending**, never as passing.
