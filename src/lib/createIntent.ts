import { useEffect, useRef } from "react";

/**
 * One-shot "open this creation form" intent, set by the dashboard quick
 * actions (on the pattern of documentIntent). A shortcut does not merely
 * navigate: the target page must perform the exact same action as its own
 * "New …" button.
 *
 * Flow: Dashboard/App calls setCreateIntent(action) BEFORE navigating.
 * - Terminal pages (the page that owns the form) subscribe with
 *   useCreateIntent(action, handler, true): they run the handler once and
 *   consume the intent.
 * - Router pages (TradingPage) subscribe with consume=false: they only
 *   switch their internal tab and leave the intent for the terminal page
 *   that mounts afterwards.
 */

export type CreateIntent = { id: number; action: string };

let pending: CreateIntent | null = null;
let sequence = 0;

export function setCreateIntent(action: string): void {
  pending = { id: ++sequence, action };
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent<CreateIntent>("ms-create-intent", { detail: pending }));
  }
}

/** Current pending intent for `action` (or any), without consuming it. */
export function peekCreateIntent(action?: string): CreateIntent | null {
  if (!pending) return null;
  if (action && pending.action !== action) return null;
  return pending;
}

/** Consume the pending intent for `action` if present. */
export function takeCreateIntent(action: string): CreateIntent | null {
  if (!pending || pending.action !== action) return null;
  const intent = pending;
  pending = null;
  return intent;
}

/**
 * Run `handler` once when an intent for `action` is pending.
 * Checks on mount (navigation may have mounted us after the event) and on
 * every ms-create-intent event. With consume=true (default) the intent is
 * cleared when the handler reports it handled the action (return value
 * other than `false`), so a remount/re-render never repeats it.
 * With consume=false the handler only routes (e.g. switches a tab).
 *
 * Return `false` from the handler when required data is not loaded yet:
 * the intent stays pending. Call the returned `retry` once loading
 * finishes to re-check.
 *
 * The handler is kept in a ref so callers can pass fresh closures (latest
 * loaded data) without resubscribing.
 */
export function useCreateIntent(
  action: string,
  handler: () => void | false | Promise<void | false>,
  consume = true,
): () => void {
  const handlerRef = useRef(handler);
  handlerRef.current = handler;
  const handledIdRef = useRef(0);

  useEffect(() => {
    const run = () => {
      const intent = peekCreateIntent(action);
      if (!intent || intent.id === handledIdRef.current) return;
      const result = handlerRef.current();
      const finish = (handled: void | false) => {
        if (handled === false) return; // not ready yet: keep the intent pending
        handledIdRef.current = intent.id;
        if (consume) takeCreateIntent(action);
      };
      if (result instanceof Promise) void result.then(finish);
      else finish(result);
    };
    run();
    window.addEventListener("ms-create-intent", run);
    return () => window.removeEventListener("ms-create-intent", run);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [action, consume]);

  return () => {
    const intent = peekCreateIntent(action);
    if (!intent || intent.id === handledIdRef.current) return;
    const result = handlerRef.current();
    const finish = (handled: void | false) => {
      if (handled === false) return;
      handledIdRef.current = intent.id;
      if (consume) takeCreateIntent(action);
    };
    if (result instanceof Promise) void result.then(finish);
    else finish(result);
  };
}
