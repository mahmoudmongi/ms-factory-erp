type CacheEntry<T> = { value: T; expiresAt: number };

const entries = new Map<string, CacheEntry<unknown>>();
const inFlight = new Map<string, Promise<unknown>>();
const keyVersions = new Map<string, number>();
let cacheEpoch = 0;

/**
 * Small in-memory query cache for reference data (SWR-lite).
 * Keys MUST include the authenticated data scope (organization/branch/user).
 * Failed requests are never cached; concurrent identical requests are deduplicated.
 */
export async function getOrLoadCached<T>(
  key: string,
  loader: () => Promise<T>,
  options: { ttlMs?: number; force?: boolean; staleMs?: number } = {},
): Promise<T> {
  const ttlMs = options.ttlMs ?? 5 * 60 * 1000;
  const staleMs = options.staleMs ?? 24 * 60 * 60 * 1000; // allow serving stale up to 24h
  if (!options.force) {
    const cached = entries.get(key) as CacheEntry<T> | undefined;
    const now = Date.now();
    if (cached && cached.expiresAt > now) return cached.value;
    if (cached && cached.expiresAt + staleMs > now) {
      // Serve stale immediately, revalidate in background (no await) — but
      // only one background revalidation per key: concurrent stale hits must
      // not each spawn a duplicate loader herd.
      if (!inFlight.has(key)) void revalidate(key, loader, ttlMs);
      return cached.value;
    }
    if (cached) entries.delete(key); // too old to serve, load fresh below
    const pending = inFlight.get(key) as Promise<T> | undefined;
    if (pending) return pending;
  } else {
    keyVersions.set(key, (keyVersions.get(key) ?? 0) + 1);
  }
  return revalidate(key, loader, ttlMs);
}

const MAX_CACHE_ENTRIES = 300;

/** Keep the session cache bounded: expired entries are swept first, then the
 *  least-recently-stored entries are evicted (Map preserves insertion order;
 *  re-storing a key first deletes it so it becomes most-recent). Versions of
 *  evicted keys are dropped only when nothing is in flight for them, so an
 *  old response can never repopulate an evicted-or-invalidated entry. */
function storeEntry<T>(key: string, value: T, ttlMs: number): void {
  const now = Date.now();
  entries.delete(key);
  if (entries.size >= MAX_CACHE_ENTRIES) {
    for (const [candidate, entry] of entries) {
      if (entries.size < MAX_CACHE_ENTRIES) break;
      if (entry.expiresAt <= now) entries.delete(candidate);
    }
  }
  while (entries.size >= MAX_CACHE_ENTRIES) {
    const oldest = entries.keys().next().value;
    if (oldest === undefined) break;
    entries.delete(oldest);
    if (!inFlight.has(oldest)) keyVersions.delete(oldest);
  }
  entries.set(key, { value, expiresAt: now + ttlMs });
}

function revalidate<T>(key: string, loader: () => Promise<T>, ttlMs: number): Promise<T> {
  const requestEpoch = cacheEpoch;
  const requestVersion = keyVersions.get(key) ?? 0;
  const request = loader()
    .then((value) => {
      if (requestEpoch === cacheEpoch && requestVersion === (keyVersions.get(key) ?? 0)) {
        storeEntry(key, value, ttlMs);
      }
      return value;
    })
    .finally(() => {
      if (inFlight.get(key) === request) inFlight.delete(key);
    });
  inFlight.set(key, request);
  return request;
}

/** Invalidate one key or every key under a stable namespace prefix. */
export function invalidateQueryCache(prefix: string): void {
  const keys = new Set([...entries.keys(), ...inFlight.keys()]);
  for (const key of keys) {
    if (key === prefix || key.startsWith(prefix)) {
      entries.delete(key);
      inFlight.delete(key);
      keyVersions.set(key, (keyVersions.get(key) ?? 0) + 1);
    }
  }
}

/** Clear all cached reference data on logout or an authentication boundary. */
export function clearQueryCache(): void {
  cacheEpoch += 1;
  entries.clear();
  inFlight.clear();
  keyVersions.clear();
}
