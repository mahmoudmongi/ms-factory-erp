# ARCHITECTURE AUDIT — MS Factory ERP

**Stage:** 2 · **Date:** 2026-12-27 · **Commit:** `201f27d` · **Mode:** read-only

## 1. Verified architecture

| Aspect | Finding | Evidence |
|---|---|---|
| Frontend shape | React 19 SPA, manual routing via `?page=` + `history.pushState`, lazy pages, hidden-tab containers | `src/App.tsx` (1035 lines), 15 `lazy(` calls |
| State | No external state library; page-local state + scoped cache | `package.json` deps: react, react-dom, supabase-js, lucide-react, xlsx, jspdf |
| Backend shape | All business writes go through RPCs; 262 public functions, 281/284 private | catalogue query |
| Layering | `public wrapper → private *_impl → private helper`, applied consistently | e.g. `invoice_settlement_for_branch` → `…_fast` → private helpers |
| Isolation | `organization_id` + `branch_id` on business tables; RLS 107/107 tables, 192 policies | catalogue query |
| Scope resolution | single owner `getErpScope()`; no hard-coded branch | `src/lib/erp.ts:64` |
| Cache | scoped keys `erp-*:<userId>:<orgId>:<branchId>:` with SWR; dashboard `ttlMs 120_000` | `src/lib/queryCache.ts` |
| Paging | `fetchAllRows` / `fetchRowsInChunks` for unbounded lists | `src/lib/erp.ts` |
| Money display | single owner `src/lib/money.ts` (signed party balances, absolute GL + Dr/Cr) | `src/lib/money.ts` |
| Hosting | Cloudflare Worker static assets in two environments | `wrangler.jsonc`, `wrangler.dev.jsonc` |

**Assessment:** the architecture is coherent and appropriate for an ERP of this size. The database is
the only authority for money, stock and permissions; the client orchestrates only. That is the correct
model for auditability, and it is what makes an independent audit possible at all.

## 2. Code quality findings

| Metric | Value | Comment |
|---|---|---|
| Largest hand-written file | `src/App.tsx` 1035 lines | routing + shell + tab lifecycle in one file — maintainability risk, not a defect |
| Generated types | `src/lib/database.types.ts` 6199 lines | acceptable (generated) |
| Page files > 700 lines | `TreasuryPage` 996, `PurchaseInvoicePage` 780, `SalesInvoicePage` 694 | long but cohesive |
| `as any` casts | 378 | weakens the strict-typing guarantee; concentrated in RPC payload plumbing |
| Swallowed errors | 33 sites (`catch{}` / `.catch(()=>undefined)`) | 3 on attachment/reload paths; none on a posting call chain |
| TODO/FIXME/HACK | 2 | negligible |

**Assessment:** type safety is strong at the compiler level (`strict`, `noUnusedLocals/Parameters`), but
378 `as any` casts mean RPC payload-shape mistakes are not caught at compile time. Maintainability
finding (ISSUE-013), not an observed correctness defect.

## 3. Architecture risks kept under review

1. **Duplicated computation between client and database** (totals, VAT preview, discounts). The database
   stays authoritative; the client copy is a preview. Divergence must surface as `needs_review`
   (tests ACC-07/ACC-08).
2. **`App.tsx` size + hidden-tab lifecycle**: every effect must respect `isActive`, otherwise hidden
   pages leak requests (this happened and was fixed on 2026-12-27).
3. **The 80 `check:*` scripts assert source text, not behaviour.** They protect conventions; they are
   not acceptance evidence and must never be cited as functional proof.
