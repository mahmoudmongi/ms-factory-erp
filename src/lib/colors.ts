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
