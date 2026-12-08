type CacheEntry<T> = { value: T; expiresAt: number };

const entries = new Map<string, CacheEntry<unknown>>();
const inFlight = new Map<string, Promise<unknown>>();

/**
 * Small in-memory query cache for reference data.
 * Keys MUST include the authenticated data scope (organization/branch/user).
 * Failed requests are never cached; concurrent identical requests are deduplicated.
 */
export async function getOrLoadCached<T>(
  key: string,
  loader: () => Promise<T>,
  options: { ttlMs?: number; force?: boolean } = {},
): Promise<T> {
  const ttlMs = options.ttlMs ?? 5 * 60 * 1000;
  if (!options.force) {
    const cached = entries.get(key) as CacheEntry<T> | undefined;
    if (cached && cached.expiresAt > Date.now()) return cached.value;
    if (cached) entries.delete(key);
    const pending = inFlight.get(key) as Promise<T> | undefined;
    if (pending) return pending;
  }

  const request = loader()
    .then((value) => {
      entries.set(key, { value, expiresAt: Date.now() + ttlMs });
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
  for (const key of entries.keys()) {
    if (key === prefix || key.startsWith(prefix)) entries.delete(key);
  }
}

/** Clear all cached reference data on logout or an authentication boundary. */
export function clearQueryCache(): void {
  entries.clear();
  inFlight.clear();
}
