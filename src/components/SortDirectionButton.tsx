import { ArrowDown, ArrowUp } from "lucide-react";
import type { Language } from "../i18n";

/** One sort-direction control for every listing screen: the arrow shows the
 *  active direction (up = ascending A→Z / oldest→newest, down = descending)
 *  instead of the old A-Z / Z-A text, which looked like a filter value.
 *  The accessible label names the action the click performs. */
export default function SortDirectionButton({
  direction,
  onToggle,
  language,
}: {
  direction: "asc" | "desc";
  onToggle: () => void;
  language: Language;
}) {
  const ar = language === "ar";
  const label = ar
    ? direction === "asc"
      ? "الترتيب تصاعدي (A إلى Z) — اضغط للترتيب التنازلي"
      : "الترتيب تنازلي (Z إلى A) — اضغط للترتيب التصاعدي"
    : direction === "asc"
      ? "Sorted ascending (A to Z) — click for descending"
      : "Sorted descending (Z to A) — click for ascending";
  return (
    <button
      type="button"
      className="catalog-button sort-direction-button"
      onClick={onToggle}
      aria-label={label}
      title={label}
    >
      {direction === "asc" ? <ArrowUp size={15} /> : <ArrowDown size={15} />}
    </button>
  );
}
