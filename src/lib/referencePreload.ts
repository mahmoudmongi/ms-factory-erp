import type { TranslationKey } from "../i18n";
import { fetchAllRows, getErpScope } from "./erp";
import { getOrLoadCached } from "./queryCache";
import { prefetchInvoiceRegister } from "./invoiceRegisterPrefetch";
import { supabase } from "./supabase";

/**
 * Idle-time warming of shared REFERENCE cache entries only.
 *
 * This module never mounts a workspace and never downloads a page chunk: it
 * fills the same scoped query-cache entries the owning pages already load on
 * first open (identical keys and queries), so a first visit served from the
 * cache skips its reference round trips. Transactional data is limited to the
 * first unfiltered invoice-register page, warmed only on sales/purchases intent.
 *
 * Shared `erp-reference:` entries (products, parties, product-units, warehouses,
 * currencies) now use one union-column select and the same active-row filter in
 * every consuming page, so first-loader-wins can no longer shrink a picker's
 * shape. Receiving keeps a separate active+inactive "parties:all" key for
 * resolving names of since-deactivated suppliers. Products/parties are
 * intentionally still NOT preloaded here (conservative: page-owned warming).
 * The invoice group below only covers warehouses, units, currencies. Those
 * three lists are first requested through the light-bootstrap RPC
 * (`erp_light_bootstrap`, one small JSON: scope/branding/modules/references/
 * counts — never transaction history) with an 8s cap; when the RPC is absent
 * or errors (e.g. QA before the migration is applied) the loader falls back
 * to the same three cached queries the pages already use.
 *
 * Navigation-intent warming (`preloadForNavigation`) also prefetches the
 * target workspace's JS chunk only — downloading a chunk mounts nothing and
 * fires no data queries, unlike the login-time hidden mounting that was
 * removed after it caused ~100 requests at sign-in. Hidden-workspace
 * mounting stays banned; chunks warm on hover/focus intent only.
 */
export type PreloadScope = { userId: string; organizationId: string; branchId: string };
type Group = "invoice" | "treasury" | "catalog";

// Must stay identical to the selects in PartiesPage/WarehousesPage loaders.
const PARTY_COLS = "id,party_code,name_ar,name_en,party_kind,phone,phones,email,tax_number,address,credit_limit,payment_terms_days,is_active,created_at,anonymized_at";
const WAREHOUSE_COLS = "id,code,name_ar,name_en,warehouse_type,location,is_active";

const scheduled = new Set<string>();

function connectionAllowsPreload(): boolean {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return false;
  const conn = (navigator as { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  if (!conn) return true;
  if (conn.saveData) return false;
  return !conn.effectiveType || !["slow-2g", "2g", "3g"].includes(conn.effectiveType);
}

function scheduleIdle(task: () => void): void {
  const ric = (window as unknown as { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number }).requestIdleCallback;
  if (ric) ric(task, { timeout: 4000 });
  else window.setTimeout(task, 1200);
}

async function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => window.setTimeout(() => reject(new Error("erp_light_bootstrap timed out")), ms)),
  ]);
}

// JS-chunk prefetch on navigation intent (hover/focus) or idle for the most
// common workspace. Importing a chunk downloads/parses code only: it mounts
// no workspace and runs no loader, so it cannot reproduce the old login-time
// request storm. Deduped per key for the page session.
const warmedChunks = new Set<string>();
const CHUNK_LOADERS: Partial<Record<TranslationKey, () => Promise<unknown>>> = {
  dashboard: () => import("../modules/dashboard/DashboardPage"),
  sales: () => import("../modules/trading/TradingPage"),
  purchases: () => import("../modules/trading/TradingPage"),
  warehouses: () => import("../modules/warehouses/WarehousesPage"),
  manufacturing: () => import("../modules/production/ProductionPage"),
  parties: () => import("../modules/parties/PartiesPage"),
  accounting: () => import("../modules/accounting/AccountingPage"),
  treasury: () => import("../modules/treasury/TreasuryPage"),
  vouchers: () => import("../modules/treasury/TreasuryPage"),
  reports: () => import("../modules/reports/ReportsPage"),
  timeline: () => import("../modules/reports/MovementTimelinePage"),
  hr: () => import("../modules/hr/HRPage"),
  crm: () => import("../modules/crm/CrmPage"),
  users: () => import("../modules/users/UsersPage"),
  settings: () => import("../modules/settings/SettingsPage"),
};

function warmChunkFor(key: TranslationKey): void {
  const loader = CHUNK_LOADERS[key];
  if (!loader || warmedChunks.has(key) || !connectionAllowsPreload()) return;
  warmedChunks.add(key);
  void loader().catch(() => { warmedChunks.delete(key); });
}

async function cachedArray<T>(key: string, query: any): Promise<T[]> {
  return getOrLoadCached<T[]>(key, async () => {
    const result = await fetchAllRows<T>(query);
    if (result.error) throw result.error;
    return result.data || [];
  });
}

async function loadInvoiceReferences(db: any, scope: PreloadScope): Promise<void> {
  const referenceKey = `erp-reference:${scope.userId}:${scope.organizationId}:${scope.branchId}:`;
  // Preferred path: one light-bootstrap RPC (scope/branding/modules/references/
  // counts, no history) instead of three round trips. Capped at 8s and fully
  // optional — any failure falls through to the individual cached queries.
  try {
    const result: any = await withTimeout(db.rpc("erp_light_bootstrap", { p_branch_id: scope.branchId }), 8000);
    if (result.error) throw result.error;
    const refs = result.data?.references;
    if (Array.isArray(refs?.warehouses) && Array.isArray(refs?.units) && Array.isArray(refs?.currencies)) {
      await Promise.all([
        getOrLoadCached(referenceKey + "warehouses", async () => refs.warehouses),
        getOrLoadCached(referenceKey + "units", async () => refs.units),
        getOrLoadCached(referenceKey + "currencies", async () => refs.currencies),
      ]);
      const org = result.data?.organization;
      if (org && typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("ms-company-branding-updated", { detail: { nameAr: org.name_ar || "", nameEn: org.name_en || "" } }));
        if ("logo_path" in org) {
          const logoUrl = org.logo_path && supabase ? supabase.storage.from("ms-factory-branding").getPublicUrl(org.logo_path).data.publicUrl : "";
          window.dispatchEvent(new CustomEvent("ms-company-logo-updated", { detail: logoUrl }));
        }
      }
      return;
    }
  } catch {
    // RPC missing (migration not applied yet), timed out, or unauthorized:
    // fall back to the same per-list cached queries the pages use.
  }
  await Promise.all([
    cachedArray(referenceKey + "warehouses", db.from("warehouses").select("id,code,name_ar,name_en,warehouse_type").eq("branch_id", scope.branchId).eq("is_active", true).order("code")),
    cachedArray(referenceKey + "units", db.from("units_of_measure").select("code,name_ar,name_en").eq("is_active", true).order("code")),
    cachedArray(referenceKey + "currencies", db.from("currencies").select("code,name_ar,name_en,decimal_places").eq("is_active", true).order("code")),
  ]);
}

async function loadTreasuryReferences(db: any, scope: PreloadScope): Promise<void> {
  const referenceKey = `treasury-reference:${scope.userId}:${scope.organizationId}:${scope.branchId}:`;
  await Promise.all([
    cachedArray(referenceKey + "cash-boxes", db.from("cash_boxes").select("id,account_code,name_ar,name_en,currency_code,gl_account_id,is_active").eq("branch_id", scope.branchId).order("account_code")),
    cachedArray(referenceKey + "bank-accounts", db.from("bank_accounts").select("id,bank_code,bank_name_ar,bank_name_en,account_name,account_number,iban,currency_code,gl_account_id,is_active").eq("branch_id", scope.branchId).is("wallet_account_id", null).order("bank_code")),
    cachedArray(referenceKey + "wallet-accounts", db.from("wallet_accounts").select("id,wallet_code,provider_code,name_ar,name_en,currency_code,gl_account_id,legacy_bank_account_id,is_active").eq("branch_id", scope.branchId).order("wallet_code")),
    cachedArray(referenceKey + "currencies", db.from("currencies").select("code,name_ar,name_en,decimal_places").eq("is_active", true).order("code")),
    cachedArray(referenceKey + "chart-of-accounts", db.from("chart_of_accounts").select("id,account_code,name_ar,name_en,account_type,allow_posting,is_active").eq("organization_id", scope.organizationId).eq("is_active", true).eq("allow_posting", true).order("account_code")),
  ]);
}

async function loadCatalogReferences(db: any, scope: PreloadScope): Promise<void> {
  const scopeKey = `${scope.userId}:${scope.organizationId}:${scope.branchId}`;
  await Promise.all([
    getOrLoadCached(`warehouses:${scopeKey}`, async () => {
      const { data, error } = await fetchAllRows(db.from("warehouses").select(WAREHOUSE_COLS).eq("branch_id", scope.branchId).order("code").order("id"));
      if (error) throw error;
      return data ?? [];
    }),
    getOrLoadCached(`units:${scopeKey}`, async () => {
      const { data, error } = await fetchAllRows(db.from("units_of_measure").select("code,name_ar,name_en,decimal_places,is_active").order("code"));
      if (error) throw error;
      return data || [];
    }),
    getOrLoadCached(`parties:${scopeKey}`, async () => {
      const [org, parties] = await Promise.all([
        (db as any).from("organizations").select("id,base_currency,name_ar,name_en,address,tax_number,logo_path").eq("id", scope.organizationId).single(),
        fetchAllRows(db.from("parties").select(PARTY_COLS).order("party_code")),
      ]);
      if (org.error) throw org.error;
      if (parties.error) throw parties.error;
      return { organizationId: org.data.id, baseCurrency: org.data.base_currency || "", rows: parties.data ?? [], companyNameAr: org.data.name_ar || "", companyNameEn: org.data.name_en || "", companyAddress: org.data.address || "", companyTax: org.data.tax_number || "", companyLogoPath: org.data.logo_path || "" };
    }, { ttlMs: 5 * 60 * 1000 }),
  ]);
}

const LOADERS: Record<Group, (db: any, scope: PreloadScope) => Promise<void>> = {
  invoice: loadInvoiceReferences,
  treasury: loadTreasuryReferences,
  catalog: loadCatalogReferences,
};

function runGroup(group: Group, scope: PreloadScope): Promise<void> {
  if (!supabase || !connectionAllowsPreload()) return Promise.resolve();
  const dedupeKey = `${group}:${scope.userId}:${scope.organizationId}:${scope.branchId}`;
  if (scheduled.has(dedupeKey)) return Promise.resolve();
  scheduled.add(dedupeKey);
  const startedAt = performance.now();
  return LOADERS[group](supabase as any, scope)
    .then(() => console.info(`[reference-preload] ${group} references ready in ${Math.round(performance.now() - startedAt)}ms`))
    .catch((error) => {
      scheduled.delete(dedupeKey); // allow a later retry (e.g. on navigation intent)
      console.warn(`[reference-preload] ${group} references skipped after ${Math.round(performance.now() - startedAt)}ms`, error);
    });
}

/** Forget scheduled preloads (call on sign-out, next to clearQueryCache). */
export function clearReferencePreloadSchedule(): void {
  scheduled.clear();
}

/** Post-login idle preload: reference cache entries only, after first paint. */
export function scheduleReferencePreload(scope: PreloadScope): void {
  // One group per idle slot, chained: firing invoice + treasury + catalog at
  // once produced a ~12-query burst overlapping the landing screen's own
  // first load. Sequential warming still fills the cache before navigation
  // without competing with first paint/dashboard queries.
  const groups: Group[] = ["invoice", "treasury", "catalog"];
  const runNext = (index: number) => {
    if (index >= groups.length) return;
    scheduleIdle(() => { void runGroup(groups[index], scope).finally(() => runNext(index + 1)); });
  };
  runNext(0);
  // Idle chunk warming for the most common workspace (trading = sales +
  // purchases share one chunk). Code download only — no mount, no queries.
  scheduleIdle(() => warmChunkFor("sales"));
}

/** Navigation-intent preload (hover/focus): chunk + same cache entries, run now, deduped. */
export function preloadForNavigation(key: TranslationKey): void {
  warmChunkFor(key);
  const groups: Group[] = key === "treasury" || key === "vouchers" ? ["treasury"]
    : key === "parties" || key === "warehouses" ? ["catalog"]
    : key === "sales" || key === "purchases" || key === "manufacturing" ? ["invoice"]
    : [];
  const wantsRegister = key === "sales" || key === "purchases";
  if ((!groups.length && !wantsRegister) || !supabase || !connectionAllowsPreload()) return;
  void getErpScope().then((scope) => {
    for (const g of groups) runGroup(g, scope);
    if (key === "sales") void prefetchInvoiceRegister(scope, "sales_invoice");
    if (key === "purchases") void prefetchInvoiceRegister(scope, "purchase_invoice");
  }).catch(() => undefined);
}
