import { supabase } from "./supabase";
import { getErpScope } from "./erp";

// Central application-error recorder feeding the "سجل الأخطاء" (Error Log)
// section in Settings. Uncaught programming errors (window.onerror,
// unhandled promise rejections, React boundary crashes) are written to
// public.error_logs so they can be reviewed daily, fixed, then cleared.
// Recording must never break the app: every path is guarded, duplicates
// within a minute are skipped, and failures fall back to a small
// localStorage queue that flushes after sign-in.

export type ErrorLogEntry = {
  occurred_at: string;
  level: string;
  source: string;
  message: string;
  stack: string | null;
  page_url: string | null;
  page_key: string | null;
  user_id: string | null;
  organization_id: string | null;
  branch_id: string | null;
  user_agent: string | null;
  context: Record<string, unknown>;
};

const QUEUE_KEY = "ms-factory-error-queue";
const MAX_QUEUE = 20;
const DEDUPE_WINDOW_MS = 60_000;

let installed = false;
let reporting = false;
const recentReports = new Map<string, number>();

function truncate(value: string, max: number): string {
  return value.length > max ? `${value.slice(0, max)}…` : value;
}

export type ErrorCategory = "network" | "chunk-load" | "validation" | "database" | "permission" | "runtime" | "unknown";

export function classifyError(message: string): { category: ErrorCategory; level: string } {
  if (/ResizeObserver loop|AbortError|aborted/i.test(message)) return { category: "runtime", level: "warning" };
  if (/ChunkLoadError|dynamically imported module|Importing a module script failed|Failed to fetch dynamically|Page module is empty or has no default export/i.test(message)) return { category: "chunk-load", level: "warning" };
  if (/Failed to fetch|NetworkError|Load failed|Network request failed|fetch.*network/i.test(message)) return { category: "network", level: "warning" };
  if (/42501|permission denied|not authorized|forbidden/i.test(message)) return { category: "permission", level: "error" };
  if (/PGRST|PostgREST|23503|23505|23514|foreign key|violates/i.test(message)) return { category: "database", level: "error" };
  if (/validation|invalid input|must be|is required/i.test(message)) return { category: "validation", level: "warning" };
  if (/Cannot read propert|is not a function|not an object|TypeError|ReferenceError|RangeError/i.test(message)) return { category: "runtime", level: "error" };
  return { category: "unknown", level: "error" };
}

export function errorFingerprint(source: string, pageKey: string | null, message: string): string {
  const normalized = message.toLowerCase()
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, "<id>")
    .replace(/\d+(\.\d+)?/g, "<n>")
    .replace(/\s+/g, " ").trim().slice(0, 240);
  let hash = 0;
  const basis = `${source}|${pageKey || ""}|${normalized}`;
  for (let i = 0; i < basis.length; i++) hash = ((hash << 5) - hash + basis.charCodeAt(i)) | 0;
  return `${basis.split("|")[0]}:${(hash >>> 0).toString(16)}`;
}

function describe(error: unknown): { message: string; stack: string | null } {
  if (error instanceof Error) {
    return { message: truncate(error.message || error.name || "Error", 2000), stack: error.stack ? truncate(error.stack, 8000) : null };
  }
  if (typeof error === "string") return { message: truncate(error, 2000), stack: null };
  try {
    const text = JSON.stringify(error);
    return { message: truncate(text && text !== "{}" ? text : String(error), 2000), stack: null };
  } catch {
    return { message: truncate(String(error), 2000), stack: null };
  }
}

function readQueue(): ErrorLogEntry[] {
  try {
    const raw = localStorage.getItem(QUEUE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? (parsed as ErrorLogEntry[]) : [];
  } catch {
    return [];
  }
}

function writeQueue(entries: ErrorLogEntry[]) {
  try {
    localStorage.setItem(QUEUE_KEY, JSON.stringify(entries.slice(0, MAX_QUEUE)));
  } catch {
    /* Storage full/blocked: drop the queue rather than loop on it. */
  }
}

function queueEntry(entry: ErrorLogEntry) {
  const queue = readQueue();
  queue.push(entry);
  writeQueue(queue);
}

async function insertEntry(entry: ErrorLogEntry): Promise<boolean> {
  if (!supabase) return false;
  try {
    const { error } = await (supabase as any).from("error_logs").insert(entry);
    return !error;
  } catch {
    return false;
  }
}

/** Send anything queued while signed out / offline, keeping failures queued. */
export async function flushQueuedErrors(): Promise<void> {
  if (!supabase || reporting) return;
  const queued = readQueue();
  if (!queued.length) return;
  reporting = true;
  try {
    const remaining: ErrorLogEntry[] = [];
    for (const entry of queued) {
      const sent = await insertEntry(entry);
      if (!sent) remaining.push(entry);
    }
    writeQueue(remaining);
  } catch {
    /* Best effort only. */
  } finally {
    reporting = false;
  }
}

/**
 * Record a programming error. Fire-and-forget safe: it never throws and
 * never recurses into itself.
 */
export async function logAppError(error: unknown, source: string, context: Record<string, unknown> = {}): Promise<void> {
  if (reporting) {
    // Another report is in flight: retry shortly instead of dropping this
    // one. The per-minute dedupe below prevents any retry loop.
    setTimeout(() => { void logAppError(error, source, context); }, 250);
    return;
  }
  const { message, stack } = describe(error);
  const pageKey = (() => {
    try {
      return new URLSearchParams(window.location.search).get("page");
    } catch {
      return null;
    }
  })();
  const classification = classifyError(message);
  const fingerprint = errorFingerprint(source, pageKey, message);
  const dedupeKey = fingerprint;
  const now = Date.now();
  const last = recentReports.get(dedupeKey);
  if (last && now - last < DEDUPE_WINDOW_MS) return;
  recentReports.set(dedupeKey, now);
  if (recentReports.size > 100) recentReports.clear();

  reporting = true;
  try {
    let userId: string | null = null;
    let organizationId: string | null = null;
    let branchId: string | null = null;
    if (supabase) {
      try {
        const scope = await getErpScope();
        userId = scope.userId;
        organizationId = scope.organizationId;
        branchId = scope.branchId;
      } catch {
        try {
          const { data } = await supabase.auth.getSession();
          userId = data.session?.user?.id || null;
        } catch {
          userId = null;
        }
      }
    }
    const entry: ErrorLogEntry = {
      occurred_at: new Date().toISOString(),
      level: classification.level,
      source,
      message,
      stack,
      page_url: truncate(window.location.href, 1000),
      page_key: pageKey,
      user_id: userId,
      organization_id: organizationId,
      branch_id: branchId,
      user_agent: truncate(navigator.userAgent || "", 500) || null,
      context: { ...context, category: classification.category, fingerprint },
    };
    const sent = await insertEntry(entry);
    if (!sent) queueEntry(entry);
  } catch {
    /* Recording must never break the application. */
  } finally {
    reporting = false;
  }
}

/** Install the global window handlers once, as early as possible. */
export function installGlobalErrorLogging(): void {
  if (installed || typeof window === "undefined") return;
  installed = true;
  window.addEventListener("error", (event: ErrorEvent) => {
    void logAppError(event.error ?? event.message, "window.onerror", {
      filename: event.filename || null,
      line: event.lineno || null,
      column: event.colno || null,
    });
  });
  window.addEventListener("unhandledrejection", (event: PromiseRejectionEvent) => {
    void logAppError(event.reason, "unhandledrejection");
  });
  if (supabase) {
    // Errors captured before sign-in are queued locally; send them as soon
    // as an authenticated session exists.
    supabase.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_IN" || event === "TOKEN_REFRESHED") void flushQueuedErrors();
    });
    void flushQueuedErrors();
  }
}
