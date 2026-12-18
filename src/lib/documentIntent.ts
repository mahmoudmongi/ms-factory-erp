export type DocumentIntent = { id: string; type: string };

let pending: DocumentIntent | null = null;

export function setDocumentIntent(intent: DocumentIntent) {
  pending = intent;
  window.dispatchEvent(new CustomEvent<DocumentIntent>("ms-document-intent", { detail: intent }));
}

export function takeDocumentIntent(kind: "sales" | "purchases"): DocumentIntent | null {
  if (!pending) return null;
  const matches = kind === "sales" ? pending.type.startsWith("sales_") : pending.type.startsWith("purchase_");
  if (!matches) return null;
  const intent = pending;
  pending = null;
  return intent;
}

/** Clear any unread intent (used when navigation is replaced before a page consumes it). */
export function clearDocumentIntent() {
  pending = null;
}
