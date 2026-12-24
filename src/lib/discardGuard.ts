export function confirmDiscard(hasChanges: boolean, ar: boolean): boolean {
  if (!hasChanges) return true;
  return window.confirm(ar
    ? "توجد بيانات غير محفوظة. هل تريد الإغلاق وفقدانها؟"
    : "There are unsaved changes. Close and discard them?");
}
