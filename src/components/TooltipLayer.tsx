import { useEffect, useState } from "react";

type Placement = { top: number; left: number; maxWidth: number };

const GAP = 8;
const EDGE = 8;

/**
 * One tooltip surface for the whole app.
 *
 * Any element carrying `data-tooltip` gets its hint from here instead of a CSS
 * ::after box, which cannot know where the window ends: a hint on the last row
 * of a modal used to spill past the viewport edge. This layer measures the
 * anchor, flips the hint below when there is no room above, and clamps it
 * inside the window on both sides (RTL-safe because it works on rectangles,
 * not on start/end keywords).
 */
export default function TooltipLayer() {
  const [tip, setTip] = useState<{ text: string; placement: Placement } | null>(null);

  useEffect(() => {
    let timer: number | undefined;
    let anchor: HTMLElement | null = null;

    const hide = () => {
      window.clearTimeout(timer);
      anchor = null;
      setTip(null);
    };

    const show = (target: HTMLElement) => {
      const text = target.dataset.tooltip?.trim();
      if (!text) return;
      anchor = target;
      const rect = target.getBoundingClientRect();
      // Measure with a temporary node so the hint can flip before it paints.
      const probe = document.createElement("div");
      probe.className = "erp-tooltip";
      probe.textContent = text;
      probe.style.visibility = "hidden";
      document.body.appendChild(probe);
      const box = probe.getBoundingClientRect();
      probe.remove();

      const maxWidth = Math.min(260, window.innerWidth - EDGE * 2);
      const width = Math.min(box.width, maxWidth);
      const above = rect.top - box.height - GAP >= EDGE;
      const top = above ? rect.top - box.height - GAP : rect.bottom + GAP;
      const centered = rect.left + rect.width / 2 - width / 2;
      const left = Math.min(Math.max(centered, EDGE), window.innerWidth - width - EDGE);
      setTip({ text, placement: { top, left, maxWidth } });
    };

    const onEnter = (event: Event) => {
      const origin = (event.target as HTMLElement | null)?.closest?.("[data-tooltip], [title]") as HTMLElement | null;
      if (!origin) return;
      // Native `title` hints are drawn by the browser and cannot be clamped to
      // the viewport, so the first hover adopts the text and removes it.
      // Keyboard focus keeps the native title so assistive tech still reads it.
      if (event.type === "pointerover" && !origin.dataset.tooltip && origin.title.trim()) {
        origin.dataset.tooltip = origin.title;
        origin.removeAttribute("title");
      }
      const target = origin.dataset.tooltip ? origin : null;
      if (!target || target === anchor) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => show(target), event.type === "focusin" ? 0 : 260);
    };

    const onLeave = (event: Event) => {
      const target = (event.target as HTMLElement | null)?.closest?.("[data-tooltip], [title]");
      if (!target) return;
      if (event.type === "focusout" || target === anchor) hide();
    };

    document.addEventListener("pointerover", onEnter, true);
    document.addEventListener("focusin", onEnter, true);
    document.addEventListener("pointerout", onLeave, true);
    document.addEventListener("focusout", onLeave, true);
    document.addEventListener("keydown", event => { if (event.key === "Escape") hide(); }, true);
    window.addEventListener("scroll", hide, true);
    window.addEventListener("resize", hide);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("pointerover", onEnter, true);
      document.removeEventListener("focusin", onEnter, true);
      document.removeEventListener("pointerout", onLeave, true);
      document.removeEventListener("focusout", onLeave, true);
      window.removeEventListener("scroll", hide, true);
      window.removeEventListener("resize", hide);
    };
  }, []);

  if (!tip) return null;
  return (
    <div
      className="erp-tooltip"
      role="tooltip"
      style={{ top: tip.placement.top, left: tip.placement.left, maxWidth: tip.placement.maxWidth }}
    >
      {tip.text}
    </div>
  );
}
