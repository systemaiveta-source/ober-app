export const OBER_LANGUAGES = [
  { code: "es", label: "Español" },
  { code: "en", label: "English" },
  { code: "pt", label: "Português" },
  { code: "fr", label: "Français" },
  { code: "de", label: "Deutsch" },
  { code: "it", label: "Italiano" },
  { code: "ar", label: "العربية" },
  { code: "zh-CN", label: "中文" },
  { code: "ru", label: "Русский" },
  { code: "ja", label: "日本語" },
] as const;

const COUNTRY_LANGUAGE: Record<string, string> = {
  NI: "es", HN: "es", SV: "es", GT: "es", CR: "es", PA: "es", MX: "es",
  CO: "es", VE: "es", EC: "es", PE: "es", BO: "es", PY: "es", CL: "es",
  AR: "es", UY: "es", DO: "es", CU: "es", PR: "es", ES: "es",
  BR: "pt", PT: "pt", FR: "fr", BE: "fr", DE: "de", AT: "de", IT: "it",
  US: "en", GB: "en", IE: "en", CA: "en", AU: "en", NZ: "en",
  JP: "ja", CN: "zh-CN", TW: "zh-CN", RU: "ru", SA: "ar", AE: "ar", EG: "ar",
};

export function getPreferredLocale(countryCode?: string | null): string {
  const mapped = countryCode ? COUNTRY_LANGUAGE[countryCode.toUpperCase()] : undefined;
  if (mapped) return mapped;
  if (typeof navigator === "undefined") return "es";
  const preferred = navigator.languages?.[0] || navigator.language || "es";
  const base = (preferred.split("-")[0] ?? preferred).toLowerCase();
  return OBER_LANGUAGES.some((language) => language.code === base) ? base : "es";
}
