import { useEffect } from "react";
import { OBER_LANGUAGES } from "../lib/locale";

type Props = { value: string; onChange: (locale: string) => void };

export function LanguageSelector({ value, onChange }: Props) {
  useEffect(() => {
    // Remove the legacy Google Translate integration and its persisted preference.
    const expire = "expires=Thu, 01 Jan 1970 00:00:00 GMT";
    document.cookie = `googtrans=;path=/;${expire};SameSite=Lax`;
    document.cookie = `googtrans=;path=/;domain=${window.location.hostname};${expire};SameSite=Lax`;
    const hostParts = window.location.hostname.split(".");
    if (hostParts.length > 1) {
      document.cookie = `googtrans=;path=/;domain=.${hostParts.slice(-2).join(".")};${expire};SameSite=Lax`;
    }

    document.getElementById("ober-google-translate-script")?.remove();
    document.querySelectorAll('script[src*="translate.google.com/translate_a/element.js"]').forEach((node) => node.remove());
    document.querySelectorAll('iframe[src*="translate.google"], .goog-te-banner-frame, .goog-te-balloon-frame, .goog-tooltip, .goog-te-gadget').forEach((node) => node.remove());
    document.body.style.top = "0";
    document.documentElement.style.removeProperty("top");
  }, []);

  return (
    <label
      aria-label="Idioma"
      title="Cambiar idioma"
      style={{ display: "flex", alignItems: "center", gap: 6, color: "#b9c4d0", fontSize: 12 }}
    >
      <span aria-hidden="true">🌐</span>
      <select
        value={value}
        onChange={(event) => onChange(event.target.value)}
        style={{ padding: 7, borderRadius: 8, border: "1px solid #425264", background: "#0b1420", color: "white" }}
      >
        {OBER_LANGUAGES.map((language) => (
          <option key={language.code} value={language.code}>{language.label}</option>
        ))}
      </select>
    </label>
  );
}
