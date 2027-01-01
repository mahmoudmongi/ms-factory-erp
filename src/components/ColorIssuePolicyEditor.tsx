import { useCallback, useEffect, useMemo, useState } from "react";
import type { Language } from "../i18n";
import PlaceholderSelect from "./PlaceholderSelect";
import {
  COLOR_ISSUE_MODE_LABEL,
  COLOR_ISSUE_STRATEGY_LABEL,
  colorLabel,
  colorErrorMessage,
  loadColorIssuePolicies,
  setColorIssuePolicy,
  type ColorIssueContext,
  type ColorIssueMode,
  type ColorIssuePolicy,
  type ColorIssueStrategy,
  type ColorRow,
} from "../lib/colors";
import { getErpScope, getDatabaseError } from "../lib/erp";

/** Movement types whose colour policy an item may override. */
const CONTEXTS: ColorIssueContext[] = ["purchase", "sales", "production_issue", "transfer", "return"];
const MODES: ColorIssueMode[] = ["required", "optional", "automatic"];
const STRATEGIES: ColorIssueStrategy[] = ["fifo", "proportional", "default_color"];

const contextLabel: Record<ColorIssueContext, { ar: string; en: string }> = {
  purchase: { ar: "المشتريات (بدون لون مسموح افتراضياً)", en: "Purchases (colour optional by default)" },
  sales: { ar: "المبيعات", en: "Sales" },
  production_issue: { ar: "صرف خامات التصنيع", en: "Production issue" },
  transfer: { ar: "التحويلات", en: "Transfers" },
  return: { ar: "المرتجعات", en: "Returns" },
  other: { ar: "حركات أخرى", en: "Other movements" },
};

/**
 * Per-item colour policy: whether a movement needs a colour, and how the system picks one when
 * the operator leaves it empty. Deactivating a row falls back to the organization default, then
 * to "required" for colour-tracked items.
 */
export default function ColorIssuePolicyEditor({
  productId,
  colors,
  language,
  canManage,
}: {
  productId: string;
  colors: ColorRow[];
  language: Language;
  canManage: boolean;
}) {
  const ar = language === "ar";
  const [policies, setPolicies] = useState<ColorIssuePolicy[]>([]);
  const [organizationId, setOrganizationId] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState("");

  const load = useCallback(async () => {
    try {
      const scope = await getErpScope();
      setOrganizationId(scope.organizationId);
      setPolicies(await loadColorIssuePolicies(scope.organizationId));
    } catch (caught) {
      setError(getDatabaseError(caught, language));
    }
  }, [language]);

  useEffect(() => {
    void load();
  }, [load, productId]);

  const byContext = useMemo(() => {
    const map = new Map<ColorIssueContext, ColorIssuePolicy>();
    for (const policy of policies) if (policy.product_id === productId) map.set(policy.context, policy);
    return map;
  }, [policies, productId]);

  async function save(context: ColorIssueContext, mode: ColorIssueMode, strategy: ColorIssueStrategy, defaultColorId: string | null) {
    setBusy(context); setError(""); setNotice("");
    try {
      await setColorIssuePolicy({
        organizationId,
        context,
        mode,
        strategy,
        productId,
        defaultColorId: strategy === "default_color" ? defaultColorId : null,
      });
      await load();
      setNotice(ar ? "حُفظت سياسة اللون." : "Colour policy saved.");
    } catch (caught) {
      setError(colorErrorMessage(caught, ar ? "ar" : "en"));
    } finally {
      setBusy("");
    }
  }

  async function reset(context: ColorIssueContext) {
    setBusy(context); setError(""); setNotice("");
    try {
      await setColorIssuePolicy({ organizationId, context, mode: "required", strategy: "fifo", productId, isActive: false });
      await load();
      setNotice(ar ? "عاد الصنف إلى السياسة العامة." : "Item fell back to the organization default.");
    } catch (caught) {
      setError(colorErrorMessage(caught, ar ? "ar" : "en"));
    } finally {
      setBusy("");
    }
  }

  return (
    <div className="color-policy-editor">
      <h3>{ar ? "سياسة تحديد اللون" : "Colour policy"}</h3>
      <p className="caption">
        {ar
          ? "إجباري: لا حركة بدون لون. اختياري: اللون إن حُدد يُحترم، وإلا يوزّع النظام حسب الطريقة. تلقائي: النظام يوزّع دائمًا. التحويلات تحتفظ دائمًا بلون البضاعة المنقولة."
          : "Required: no movement without a colour. Optional: a chosen colour wins, otherwise the strategy allocates. Automatic: the strategy always allocates. Transfers always keep the moved colour."}
      </p>
      {error && <div className="auth-message error" role="alert">{error}</div>}
      {notice && <div className="auth-message success" role="status">{notice}</div>}
      {CONTEXTS.map(context => {
        const policy = byContext.get(context);
        const mode: ColorIssueMode = policy?.mode || "required";
        const strategy: ColorIssueStrategy = policy?.strategy || "fifo";
        const disabled = !canManage || busy === context;
        return (
          <div className="color-policy-row" key={context}>
            <span className="color-policy-context">{ar ? contextLabel[context].ar : contextLabel[context].en}</span>
            <PlaceholderSelect
              value={mode}
              disabled={disabled}
              hint={ar ? "السياسة" : "Policy"}
              label={ar ? "السياسة" : "Policy"}
              language={language}
              onChange={event => void save(context, event.target.value as ColorIssueMode, strategy, policy?.default_color_id || null)}
            >
              {MODES.map(item => <option key={item} value={item}>{ar ? COLOR_ISSUE_MODE_LABEL[item].ar : COLOR_ISSUE_MODE_LABEL[item].en}</option>)}
            </PlaceholderSelect>
            <PlaceholderSelect
              value={strategy}
              disabled={disabled || mode === "required"}
              hint={ar ? "طريقة التوزيع" : "Allocation"}
              label={ar ? "طريقة التوزيع" : "Allocation"}
              language={language}
              onChange={event => void save(context, mode, event.target.value as ColorIssueStrategy, policy?.default_color_id || null)}
            >
              {STRATEGIES.map(item => <option key={item} value={item}>{ar ? COLOR_ISSUE_STRATEGY_LABEL[item].ar : COLOR_ISSUE_STRATEGY_LABEL[item].en}</option>)}
            </PlaceholderSelect>
            {strategy === "default_color" && mode !== "required" && (
              <PlaceholderSelect
                value={policy?.default_color_id || ""}
                disabled={disabled}
                hint={ar ? "اللون الافتراضي" : "Default colour"}
                label={ar ? "اللون الافتراضي" : "Default colour"}
                language={language}
                onChange={event => void save(context, mode, strategy, event.target.value || null)}
              >
                {colors.filter(color => color.is_active).map(color => (
                  <option key={color.id} value={color.id}>{colorLabel(color, ar)}</option>
                ))}
              </PlaceholderSelect>
            )}
            <button type="button" className="catalog-button" disabled={disabled || !policy} onClick={() => void reset(context)}>
              {ar ? "استخدام الافتراضي" : "Use default"}
            </button>
          </div>
        );
      })}
    </div>
  );
}
