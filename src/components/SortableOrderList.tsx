import { useState, type PointerEvent } from "react";
import { ArrowDown, ArrowUp, GripVertical } from "lucide-react";
import type { Language } from "../i18n";

export type SortableOrderItem = { key: string; label: string };

export default function SortableOrderList({
  items,
  onReorder,
  language,
}: {
  items: SortableOrderItem[];
  onReorder: (keys: string[]) => void;
  language: Language;
}) {
  const ar = language === "ar";
  const [draggingKey, setDraggingKey] = useState<string | null>(null);
  const [overKey, setOverKey] = useState<string | null>(null);

  const move = (key: string, direction: -1 | 1) => {
    const keys = items.map(item => item.key);
    const index = keys.indexOf(key);
    const target = index + direction;
    if (index < 0 || target < 0 || target >= keys.length) return;
    [keys[index], keys[target]] = [keys[target], keys[index]];
    onReorder(keys);
  };

  const drop = (targetKey: string) => {
    if (!draggingKey || draggingKey === targetKey) {
      setDraggingKey(null);
      setOverKey(null);
      return;
    }
    const keys = items.map(item => item.key);
    const from = keys.indexOf(draggingKey);
    const to = keys.indexOf(targetKey);
    if (from < 0 || to < 0) return;
    keys.splice(from, 1);
    keys.splice(to, 0, draggingKey);
    onReorder(keys);
    setDraggingKey(null);
    setOverKey(null);
  };

  const startPointerDrag = (event: PointerEvent<HTMLElement>, key: string) => {
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    setDraggingKey(key);
    setOverKey(null);
  };

  const movePointerDrag = (event: PointerEvent<HTMLElement>) => {
    if (!draggingKey) return;
    const element = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>("[data-order-key]");
    const key = element?.dataset.orderKey;
    if (key && items.some(item => item.key === key)) setOverKey(key);
  };

  const endPointerDrag = (event: PointerEvent<HTMLElement>, key: string) => {
    if (!draggingKey) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    drop(overKey || key);
  };

  return (
    <div className="settings-order-list">
      {items.map((item, index) => (
        <div
          key={item.key}
          data-order-key={item.key}
          className={`${draggingKey === item.key ? "is-dragging" : ""}${overKey === item.key && draggingKey && draggingKey !== item.key ? " is-drag-over" : ""}`}
          onPointerMove={movePointerDrag}
          onPointerUp={event => endPointerDrag(event, item.key)}
          onPointerCancel={() => { setDraggingKey(null); setOverKey(null); }}
        >
          <button
            type="button"
            className="order-drag-handle"
            aria-label={ar ? "اسحب لإعادة الترتيب" : "Drag to reorder"}
            title={ar ? "اسحب لإعادة الترتيب" : "Drag to reorder"}
            onPointerDown={event => startPointerDrag(event, item.key)}
          ><GripVertical size={15} /></button>
          <span className="order-label" title={item.label}>{item.label}</span>
          <div className="order-actions">
            <button
              type="button"
              className="catalog-button"
              disabled={index === 0}
              onClick={() => move(item.key, -1)}
              aria-label={ar ? "لأعلى" : "Move up"}
              title={ar ? "لأعلى" : "Move up"}
            >
              <ArrowUp size={15} />
            </button>
            <button
              type="button"
              className="catalog-button"
              disabled={index === items.length - 1}
              onClick={() => move(item.key, 1)}
              aria-label={ar ? "لأسفل" : "Move down"}
              title={ar ? "لأسفل" : "Move down"}
            >
              <ArrowDown size={15} />
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}
