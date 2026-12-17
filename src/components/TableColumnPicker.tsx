import { useEffect } from "react";
import { supabase } from "../lib/supabase";
import { getErpScope } from "../lib/erp";
import { getOrLoadCached, invalidateQueryCache } from "../lib/queryCache";

// Generalizes the products table column chooser to every main listing table:
// a visible "اختيار الأعمدة" button above each table (outside modals/detail
// editors, which stay untouched) toggles its columns by header label.
// Hidden columns are saved by header label per signed-in user in
// profiles.ui_preferences.tableColumns under a key derived from the page and
// the table's header labels, mirroring the products contract. The products
// table keeps its own built-in chooser and is detected/skipped here.
export default function TableColumnPicker({ ar }: { ar: boolean }) {
  useEffect(() => {
    if (typeof document === "undefined") return;
    const buttonText = ar ? "اختيار الأعمدة" : "Choose columns";
    const fallbackLabel = (index: number) => (ar ? `عمود ${index + 1}` : `Column ${index + 1}`);
    let hiddenByKey: Record<string, Array<number | string>> = {};
    let userId = "";
    let saveTimer: ReturnType<typeof setTimeout> | undefined;
    let disposed = false;
    let panelSequence = 0;

    const pageKey = () => {
      try {
        return new URLSearchParams(window.location.search).get("page") || "app";
      } catch {
        return "app";
      }
    };

    const headerLabels = (table: HTMLTableElement): string[] => {
      const headerRow = table.querySelector("thead tr");
      if (!headerRow) return [];
      return [...headerRow.querySelectorAll("th")].map((th) =>
        (th.textContent || "").replace(/[↕↑↓]/g, "").replace(/\s+/g, " ").trim()
      );
    };

    const storageKey = (labels: string[]) => `${pageKey()}:${labels.join("|")}`;

    // Stable column identity: the header label (with an occurrence suffix for
    // duplicate labels, and a positional fallback only for unlabeled headers).
    // Legacy saved choices were column indexes; those migrate to label keys
    // the first time a table's choices are rewritten.
    const columnKeysFor = (labels: string[]): string[] => {
      const seen = new Map<string, number>();
      return labels.map((label, index) => {
        if (!label) return `__column_${index + 1}`;
        const occurrence = (seen.get(label) || 0) + 1;
        seen.set(label, occurrence);
        return occurrence > 1 ? `${label}~${occurrence}` : label;
      });
    };

    const hiddenKeysFor = (labels: string[], stored: Array<number | string> | undefined): Set<string> => {
      const keys = columnKeysFor(labels);
      const result = new Set<string>();
      for (const entry of stored || []) {
        if (typeof entry === "number") {
          const migrated = keys[entry];
          if (migrated) result.add(migrated);
        } else {
          result.add(entry);
        }
      }
      return result;
    };

    const applyHidden = (table: HTMLTableElement, labels: string[]) => {
      const stored = hiddenByKey[storageKey(labels)] || [];
      const hiddenLabels = new Set(stored.filter((entry): entry is string => typeof entry === "string"));
      const hiddenIndexes = new Set(stored.filter((entry): entry is number => typeof entry === "number"));
      const keys = columnKeysFor(labels);
      table.querySelectorAll("tr").forEach((row) => {
        let index = 0;
        row.querySelectorAll("th, td").forEach((cell) => {
          const element = cell as HTMLElement & { colSpan?: number };
          const span = element.colSpan || 1;
          // Full-width spanning rows (empty states/colspan notes) stay visible.
          element.style.display = span > 1 ? "" : hiddenLabels.has(keys[index]) || hiddenIndexes.has(index) ? "none" : "";
          index += span;
        });
      });
    };

    const scheduleSave = () => {
      if (!supabase || !userId) return;
      if (saveTimer) clearTimeout(saveTimer);
      saveTimer = setTimeout(() => {
        void (async () => {
          try {
            const client = supabase as any;
            const { data } = await client.from("profiles").select("ui_preferences").eq("id", userId).maybeSingle();
            const current = data?.ui_preferences && typeof data.ui_preferences === "object" ? data.ui_preferences : {};
            const next = { ...current, tableColumns: { ...(current.tableColumns || {}), ...hiddenByKey } };
            const { error } = await client.from("profiles").update({ ui_preferences: next }).eq("id", userId);
            if (!error) invalidateQueryCache(`erp-preferences:${userId}`);
          } catch {
            /* Preferences are best-effort; the screen keeps working without them. */
          }
        })();
      }, 700);
    };

    const enhance = (table: HTMLTableElement) => {
      // Modal tables stay untouched unless they opt in explicitly
      // (data-allow-col-picker) — used by account statements/ledgers where
      // users asked for the same column choice as the main registers.
      if (table.closest(".catalog-modal, .modal-backdrop, .document-detail-modal") && !table.hasAttribute("data-allow-col-picker")) return;
      // Settings page mini-tables (branches/currencies/types) don't need a
      // column chooser — it only serves main listing pages with real tables.
      if (table.closest(".settings-panel")) return;
      if (table.hasAttribute("data-skip-col-picker")) return;
      const labels = headerLabels(table);
      if (labels.length < 2 || labels.every((label) => !label)) return;
      const key = storageKey(labels);

      // The products table already ships its own chooser inside its wrap.
      const wrap = table.closest(".table-wrap");
      const chooserScope = wrap || table.parentElement;
      const hasOwnChooser = chooserScope
        ? [...chooserScope.querySelectorAll("button")].some((b) => ["اختيار الأعمدة", "Choose columns"].includes((b.textContent || "").trim()))
        : false;
      if (!table.dataset.colPickerReady && hasOwnChooser) return;

      if (table.dataset.colPickerReady === key) {
        applyHidden(table, labels);
        return;
      }

      // Headers changed (different report/tab): rebuild this table's chooser.
      table.previousElementSibling?.classList?.contains("table-col-picker-bar") && table.previousElementSibling.remove();
      wrap?.previousElementSibling?.classList?.contains("table-col-picker-bar") && wrap.previousElementSibling.remove();
      delete table.dataset.colPickerReady;

      const bar = document.createElement("div");
      bar.className = "table-col-picker-bar";
      const button = document.createElement("button");
      button.type = "button";
      button.className = "catalog-button table-col-picker-button";
      button.textContent = buttonText;
      const panel = document.createElement("div");
      panel.className = "table-col-picker-panel";
      panel.hidden = true;
      panel.id = `table-col-picker-panel-${++panelSequence}`;
      button.setAttribute("aria-haspopup", "true");
      button.setAttribute("aria-expanded", "false");
      button.setAttribute("aria-controls", panel.id);
      button.setAttribute("aria-label", buttonText);

      const columnKeys = columnKeysFor(labels);
      const hidden = hiddenKeysFor(labels, hiddenByKey[key]);
      labels.forEach((label, index) => {
        const option = document.createElement("label");
        option.className = "table-col-picker-option";
        const checkbox = document.createElement("input");
        checkbox.type = "checkbox";
        checkbox.checked = !hidden.has(columnKeys[index]);
        checkbox.setAttribute("aria-label", label || fallbackLabel(index));
        checkbox.addEventListener("change", () => {
          const current = hiddenKeysFor(labels, hiddenByKey[key]);
          if (checkbox.checked) current.delete(columnKeys[index]);
          else {
            // Keep at least one column visible so the table never blanks out.
            if (current.size >= labels.length - 1) {
              checkbox.checked = true;
              return;
            }
            current.add(columnKeys[index]);
          }
          hiddenByKey[key] = [...current];
          applyHidden(table, headerLabels(table));
          scheduleSave();
        });
        option.appendChild(checkbox);
        option.appendChild(document.createTextNode(label || fallbackLabel(index)));
        panel.appendChild(option);
      });

      button.addEventListener("click", () => {
        panel.hidden = !panel.hidden;
        button.setAttribute("aria-expanded", String(!panel.hidden));
      });
      bar.appendChild(button);
      bar.appendChild(panel);

      const anchor = wrap || table;
      if (anchor.parentNode) anchor.parentNode.insertBefore(bar, anchor);
      table.dataset.colPickerReady = key;
      applyHidden(table, labels);
    };

    const scan = () => {
      if (disposed) return;
      // Keep-alive workspaces stay mounted hidden; enhancing (and restyling
      // every row of) their tables on every scan wastes the main thread.
      // Tables inside a [hidden] subtree are enhanced on first visibility
      // (the observer below also watches the hidden attribute).
      document.querySelectorAll("table").forEach((table) => {
        if ((table as HTMLTableElement).closest("[hidden]")) return;
        enhance(table as HTMLTableElement);
      });
    };

    // Load this user's saved choices, then apply them to every table.
    void (async () => {
      if (!supabase) return;
      try {
        const scope = await getErpScope();
        userId = scope.userId;
        const prefs = await getOrLoadCached<Record<string, any>>(`erp-preferences:${scope.userId}`, async () => {
          const { data, error } = await (supabase as any).from("profiles").select("ui_preferences").eq("id", scope.userId).maybeSingle();
          if (error) throw error;
          const value = data?.ui_preferences;
          return value && typeof value === "object" ? value : {};
        }, { ttlMs: 5 * 60 * 1000 });
        const saved = prefs?.tableColumns;
        if (saved && typeof saved === "object" && !Array.isArray(saved)) hiddenByKey = saved;
      } catch {
        /* Keep showing all columns when preferences cannot be read. */
      }
      scan();
    })();

    scan();

    let queued = false;
    const observer = new MutationObserver(() => {
      if (queued) return;
      queued = true;
      requestAnimationFrame(() => {
        queued = false;
        scan();
      });
    });
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden"] });

    return () => {
      disposed = true;
      observer.disconnect();
      if (saveTimer) clearTimeout(saveTimer);
      document.querySelectorAll(".table-col-picker-bar").forEach((bar) => bar.remove());
      document.querySelectorAll("table[data-col-picker-ready]").forEach((table) => {
        delete (table as HTMLElement).dataset.colPickerReady;
        table.querySelectorAll("th, td").forEach((cell) => {
          (cell as HTMLElement).style.display = "";
        });
      });
    };
  }, [ar]);

  return null;
}
