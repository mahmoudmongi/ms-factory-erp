// Company branding from Settings (organizations.name_ar/name_en/logo_path).
// The last known branding is cached in localStorage so the startup splash,
// the sign-in screen and the tab icon can show the REAL company logo and
// name from the very first paint — before any session exists and before the
// database is reachable. App.tsx refreshes the cache from the database on
// every signed-in load (and SettingsPage pushes updates immediately).

export type CompanyBranding = { logoUrl: string; nameAr: string; nameEn: string };

const BRANDING_CACHE_KEY = "ms-factory-branding";

export const DEFAULT_COMPANY_LOGO = "/icons/ms-factory.svg";
export const DEFAULT_COMPANY_NAME = "MS Factory";

export function getCachedBranding(): CompanyBranding {
  try {
    const parsed = JSON.parse(localStorage.getItem(BRANDING_CACHE_KEY) || "null") as Partial<CompanyBranding> | null;
    return {
      logoUrl: typeof parsed?.logoUrl === "string" ? parsed.logoUrl : "",
      nameAr: typeof parsed?.nameAr === "string" ? parsed.nameAr : "",
      nameEn: typeof parsed?.nameEn === "string" ? parsed.nameEn : "",
    };
  } catch {
    return { logoUrl: "", nameAr: "", nameEn: "" };
  }
}

export function cacheBranding(patch: Partial<CompanyBranding>): CompanyBranding {
  const current = getCachedBranding();
  const next: CompanyBranding = {
    logoUrl: patch.logoUrl !== undefined ? patch.logoUrl : current.logoUrl,
    nameAr: patch.nameAr !== undefined ? patch.nameAr : current.nameAr,
    nameEn: patch.nameEn !== undefined ? patch.nameEn : current.nameEn,
  };
  try { localStorage.setItem(BRANDING_CACHE_KEY, JSON.stringify(next)); } catch { /* storage unavailable: branding stays in-memory only */ }
  return next;
}

export function companyDisplayName(branding: CompanyBranding, language: "ar" | "en"): string {
  return (language === "ar" ? branding.nameAr || branding.nameEn : branding.nameEn || branding.nameAr) || DEFAULT_COMPANY_NAME;
}

export function companyLogoSrc(branding: CompanyBranding): string {
  return branding.logoUrl || DEFAULT_COMPANY_LOGO;
}

/** "MS Factory" -> "MS Factory ERP"; names already containing ERP stay as-is. */
export function companyBrandTitle(branding: CompanyBranding, language: "ar" | "en"): string {
  const name = companyDisplayName(branding, language);
  return /erp/i.test(name) ? name : `${name} ERP`;
}
