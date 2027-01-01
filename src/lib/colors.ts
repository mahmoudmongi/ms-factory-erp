import type { Tables } from "./database.types";
import { fetchAllRows, getDatabaseError, getErpScope } from "./erp";
import { getOrLoadCached, invalidateQueryCache } from "./queryCache";
import { supabase } from "./supabase";

export type ColorRow = Pick<
  Tables<"colors">,
  "id" | "organization_id" | "name_ar" | "name_en" | "hex_code" | "notes" | "is_active"
>;

// Keep identical to every select that reads the catalogue so the shared cache entry
// cannot be shrunk by whichever page loads first.
export const COLOR_COLS = "id,organization_id,name_ar,name_en,hex_code,notes,is_active";

export function colorLabel(color: Pick<ColorRow, "name_ar" | "name_en">, ar: boolean): string {
  return ar ? color.name_ar : color.name_en || color.name_ar;
}

/** Active colours first, then inactive ones (so a historical line keeps showing its colour). */
export function sortColors(colors: ColorRow[]): ColorRow[] {
  return [...colors].sort((a, b) => {
    if (a.is_active !== b.is_active) return a.is_active ? -1 : 1;
    return a.name_ar.localeCompare(b.name_ar, "ar");
  });
}

export async function loadColors(force = false): Promise<ColorRow[]> {
  if (!supabase) return [];
  const scope = await getErpScope();
  const key = `colors:${scope.organizationId}`;
  const rows = await getOrLoadCached(
    key,
    async () => {
      const result = await fetchAllRows<ColorRow>(
        (supabase as any).from("colors").select(COLOR_COLS).eq("organization_id", scope.organizationId).order("name_ar"),
      );
      if (result.error) throw result.error;
      return result.data || [];
    },
    { force },
  );
  return sortColors(rows);
}

export function invalidateColorsCache(): void {
  invalidateQueryCache("colors:");
}

export type ColorInput = { nameAr: string; nameEn?: string; hexCode?: string; notes?: string };

export async function createColor(input: ColorInput): Promise<string> {
  if (!supabase) throw new Error("Supabase is not configured.");
  const scope = await getErpScope();
  const { data, error } = await (supabase as any).rpc("create_color", {
    p_organization_id: scope.organizationId,
    p_name_ar: input.nameAr,
    p_name_en: input.nameEn?.trim() || null,
    p_hex_code: input.hexCode?.trim() || null,
    p_notes: input.notes?.trim() || null,
  });
  if (error) throw error;
  invalidateColorsCache();
  return String(data);
}

export async function updateColor(colorId: string, input: ColorInput): Promise<void> {
  if (!supabase) throw new Error("Supabase is not configured.");
  const { error } = await (supabase as any).rpc("update_color", {
    p_color_id: colorId,
    p_name_ar: input.nameAr,
    p_name_en: input.nameEn?.trim() || null,
    p_hex_code: input.hexCode?.trim() || null,
    p_notes: input.notes?.trim() || null,
  });
  if (error) throw error;
  invalidateColorsCache();
  invalidateQueryCache("products:");
  invalidateQueryCache("erp-reference:");
}

export async function setColorActive(colorId: string, isActive: boolean): Promise<void> {
  if (!supabase) throw new Error("Supabase is not configured.");
  const { error } = await (supabase as any).rpc("set_color_active", { p_color_id: colorId, p_is_active: isActive });
  if (error) throw error;
  invalidateColorsCache();
}

/**
 * Attach a catalogue colour to an item and return the variant to post against.
 * The database resolves (item, colour, size) to exactly one variant, so calling this on
 * every colour pick is safe and never duplicates a variant.
 */
export async function ensureProductColorVariant(productId: string, colorId: string, sizeCode?: string | null): Promise<string> {
  if (!supabase) throw new Error("Supabase is not configured.");
  const { data, error } = await (supabase as any).rpc("ensure_product_color_variant", {
    p_product_id: productId,
    p_color_id: colorId,
    p_size_code: sizeCode?.trim() || null,
  });
  if (error) throw error;
  invalidateQueryCache("products:");
  invalidateQueryCache("erp-reference:");
  return String(data);
}

export function colorErrorMessage(error: unknown, language: "ar" | "en"): string {
  const code = String((error as { code?: string } | null)?.code || "");
  if (code === "23505") {
    return language === "ar" ? "هذا اللون موجود بالفعل في الدليل." : "This colour already exists in the catalogue.";
  }
  if (code === "42501") {
    return language === "ar" ? "لا تملك صلاحية إدارة الألوان." : "You do not have permission to manage colours.";
  }
  return getDatabaseError(error, language);
}

export function colorSwatchStyle(hex: string | null | undefined): { background: string } | undefined {
  return hex ? { background: hex } : undefined;
}

/**
 * Turn colour tracking on (with the chosen colours) or off for any stocked item.
 * The database creates one variant per colour, so the item stays a single item while its
 * balance is split per colour.
 */
export async function setProductColors(productId: string, colorIds: string[], track = true): Promise<number> {
  if (!supabase) throw new Error("Supabase is not configured.");
  const { data, error } = await (supabase as any).rpc("set_product_colors", {
    p_product_id: productId,
    p_color_ids: colorIds.length ? colorIds : null,
    p_track: track,
  });
  if (error) throw error;
  invalidateColorsCache();
  invalidateQueryCache("products:");
  invalidateQueryCache("erp-reference:");
  return Number(data || 0);
}

export type ColorLinkResult = {
  color_id: string;
  removed_variants: number;
  deactivated_variants: number;
  remaining_active_colours: number;
  usage: { balances: Array<{ warehouse_id: string; warehouse: string; quantity: number }>; movements: number; cost_layers: number; open_orders: number };
};

/** Remove a colour from an item. The database refuses while stock, cost layers or orders still use it. */
export async function unlinkProductColor(productId: string, colorId: string): Promise<ColorLinkResult> {
  if (!supabase) throw new Error("Supabase is not configured.");
  const { data, error } = await (supabase as any).rpc("unlink_product_color", { p_product_id: productId, p_color_id: colorId });
  if (error) throw error;
  invalidateQueryCache("products:");
  invalidateQueryCache("erp-reference:");
  return data as ColorLinkResult;
}

/** Link a catalogue colour to an item again (reuses the historical variant when there is one). */
export async function linkProductColor(productId: string, colorId: string): Promise<string> {
  if (!supabase) throw new Error("Supabase is not configured.");
  const { data, error } = await (supabase as any).rpc("link_product_color", { p_product_id: productId, p_color_id: colorId });
  if (error) throw error;
  invalidateQueryCache("products:");
  invalidateQueryCache("erp-reference:");
  return String(data);
}

/** Explain why a colour cannot leave an item, in the operator's words. */
export function colorUnlinkBlockedMessage(error: unknown, language: "ar" | "en"): string {
  const code = String((error as { code?: string } | null)?.code || "");
  const ar = language === "ar";
  if (code === "42501") return ar ? "لا تملك صلاحية إدارة ألوان الأصناف." : "You cannot manage item colours.";
  const raw = String((error as { message?: string } | null)?.message || "");
  const detail = String((error as { detail?: string } | null)?.detail || "");
  if (/still holds stock/i.test(raw)) {
    try {
      const usage = JSON.parse(detail) as { balances?: Array<{ warehouse: string; quantity: number }> };
      const first = usage.balances?.[0];
      if (first) return ar
        ? `لا يمكن إزالة اللون: ما زال في المخزن «${first.warehouse}» رصيد ${first.quantity}. حوّل الكمية أو وزّعها على لون آخر أولاً.`
        : `The colour cannot be removed: warehouse “${first.warehouse}” still holds ${first.quantity}.`;
    } catch { /* fall through to the database text */ }
    return ar ? "لا يمكن إزالة اللون: ما زال له رصيد في المخزن." : "The colour cannot be removed: it still holds stock.";
  }
  if (/cost layers/i.test(raw)) {
    return ar ? "لا يمكن إزالة اللون: له طبقات تكلفة FIFO قائمة. اعكس التوزيع الذي أنشأها أولاً." : "The colour still has FIFO cost layers; reverse the allocation that created them first.";
  }
  if (/open production order/i.test(raw)) {
    return ar ? "لا يمكن إزالة اللون: يوجد أمر تصنيع مفتوح يستخدمه." : "An open production order still uses this colour.";
  }
  if (/inactive/i.test(raw)) return ar ? "هذا اللون معطّل في الدليل؛ فعّله أولاً." : "This colour is inactive in the catalogue; activate it first.";
  return getDatabaseError(error, language);
}

export type ColorIssueContext = "purchase" | "sales" | "production_issue" | "transfer" | "return" | "other";
export type ColorIssueMode = "required" | "optional" | "automatic";
export type ColorIssueStrategy = "fifo" | "proportional" | "default_color";

export const COLOR_ISSUE_CONTEXTS: ColorIssueContext[] = ["purchase", "sales", "production_issue", "transfer", "return", "other"];

export type ColorIssuePolicy = {
  id: string;
  product_id: string | null;
  context: ColorIssueContext;
  mode: ColorIssueMode;
  strategy: ColorIssueStrategy;
  default_color_id: string | null;
};

export type ColorAllocationLine = {
  variant_id: string | null;
  color_id: string | null;
  color_name_ar: string | null;
  color_name_en: string | null;
  hex_code: string | null;
  quantity: number;
};

export type ColorAllocationPreview = {
  mode: ColorIssueMode;
  strategy: ColorIssueStrategy;
  lines: ColorAllocationLine[];
  error?: string;
};

const POLICY_COLS = "id,product_id,context,mode,strategy,default_color_id";

/** Policies for one organization, keyed by context then by item id ("" = organization default). */
export async function loadColorIssuePolicies(organizationId: string): Promise<ColorIssuePolicy[]> {
  if (!supabase) return [];
  return getOrLoadCached("colors:policies:" + organizationId, async () => {
    const { data, error } = await (supabase as any)
      .from("color_issue_policies")
      .select(POLICY_COLS)
      .eq("organization_id", organizationId)
      .eq("is_active", true);
    if (error) throw error;
    return (data || []) as ColorIssuePolicy[];
  });
}

export async function setColorIssuePolicy(input: {
  organizationId: string;
  context: ColorIssueContext;
  mode: ColorIssueMode;
  strategy?: ColorIssueStrategy;
  productId?: string | null;
  defaultColorId?: string | null;
  isActive?: boolean;
}): Promise<string> {
  if (!supabase) throw new Error("Supabase is not configured.");
  const { data, error } = await (supabase as any).rpc("set_color_issue_policy", {
    p_organization_id: input.organizationId,
    p_context: input.context,
    p_mode: input.mode,
    p_strategy: input.strategy || "fifo",
    p_product_id: input.productId || null,
    p_default_color_id: input.defaultColorId || null,
    p_is_active: input.isActive ?? true,
  });
  if (error) throw error;
  invalidateQueryCache("colors:policies:");
  return String(data);
}

/**
 * Ask the database how a quantity of this item would be taken from its colour balances.
 * Read-only: it never writes stock, so it is safe to call while the operator is still typing.
 */
export async function previewColorAllocation(input: {
  warehouseId: string;
  productId: string;
  quantity: number;
  context?: ColorIssueContext;
  variantId?: string | null;
}): Promise<ColorAllocationPreview> {
  if (!supabase) throw new Error("Supabase is not configured.");
  const { data, error } = await (supabase as any).rpc("preview_color_allocation", {
    p_warehouse_id: input.warehouseId,
    p_product_id: input.productId,
    p_quantity: input.quantity,
    p_context: input.context || "sales",
    p_variant_id: input.variantId || null,
  });
  if (error) throw error;
  const payload = (data || {}) as ColorAllocationPreview;
  return {
    mode: payload.mode || "required",
    strategy: payload.strategy || "fifo",
    lines: Array.isArray(payload.lines) ? payload.lines.map(line => ({ ...line, quantity: Number(line.quantity) })) : [],
    error: payload.error,
  };
}

export const COLOR_ISSUE_MODE_LABEL: Record<ColorIssueMode, { ar: string; en: string }> = {
  required: { ar: "إجباري", en: "Required" },
  optional: { ar: "اختياري", en: "Optional" },
  automatic: { ar: "تلقائي", en: "Automatic" },
};

export const COLOR_ISSUE_STRATEGY_LABEL: Record<ColorIssueStrategy, { ar: string; en: string }> = {
  fifo: { ar: "الأقدم أولاً", en: "Oldest first" },
  proportional: { ar: "توزيع نسبي", en: "Proportional" },
  default_color: { ar: "لون افتراضي", en: "Default colour" },
};

/**
 * Fill in the colour of lines the operator left blank, using the item's colour policy.
 * Nothing is invented: every returned line carries the colour and quantity the database
 * allocation returned. Lines that already have a colour, or items that do not track colours,
 * come back untouched.
 */
export async function expandLinesByColorPolicy<L>(input: {
  lines: L[];
  warehouseId: string;
  context?: ColorIssueContext;
  productIdOf: (line: L) => string;
  variantIdOf: (line: L) => string | null;
  quantityOf: (line: L) => number;
  withColor: (line: L, variantId: string, quantity: number) => L;
  hasColors: (productId: string) => boolean;
}): Promise<{ lines: L[]; expanded: { productId: string; colorName: string; quantity: number }[] }> {
  const out: L[] = [];
  const expanded: { productId: string; colorName: string; quantity: number }[] = [];
  for (const line of input.lines) {
    const productId = input.productIdOf(line);
    const quantity = input.quantityOf(line);
    if (input.variantIdOf(line) || !input.hasColors(productId) || !(quantity > 0)) {
      out.push(line);
      continue;
    }
    const preview = await previewColorAllocation({
      warehouseId: input.warehouseId,
      productId,
      quantity,
      context: input.context || "sales",
    });
    if (preview.error) throw Object.assign(new Error(preview.error), { code: "22023" });
    const usable = preview.lines.filter(item => item.variant_id && item.quantity > 0);
    if (!usable.length) {
      out.push(line);
      continue;
    }
    for (const item of usable) {
      out.push(input.withColor(line, item.variant_id as string, item.quantity));
      expanded.push({
        productId,
        colorName: (item.color_name_ar || item.color_name_en || "") as string,
        quantity: item.quantity,
      });
    }
  }
  return { lines: out, expanded };
}
