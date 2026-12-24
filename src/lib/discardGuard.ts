import { askConfirm } from "./confirmDialog";

export async function confirmDiscard(hasChanges: boolean, ar: boolean): Promise<boolean> {
  if (!hasChanges) return true;
  return askConfirm(ar
    ? "توجد بيانات غير محفوظة. هل تريد إغلاق النموذج وفقدانها؟"
    : "There are unsaved changes. Close the form and discard them?");
}
