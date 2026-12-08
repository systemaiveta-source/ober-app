import { useEffect, useState } from "react";
import { getPreferredLocale, OBER_LANGUAGES } from "../lib/locale";

declare global {
  interface Window {
    google?: { translate?: { TranslateElement: new (options: Record<string, unknown>, elementId: string) => unknown } };
    googleTranslateElementInit?: () => void;
  }
}

type Props = { value: string; onChange: (locale: string) => void };

export function LanguageSelector({ value, onChange }: Props) {
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const initialCookie = `/en/${value}`;
    document.cookie = `googtrans=${initialCookie};path=/;max-age=31536000;SameSite=Lax`;
    document.cookie = `googtrans=${initialCookie};path=/;domain=${window.location.hostname};max-age=31536000;SameSite=Lax`;
    if (document.getElementById("ober-google-translate-script")) {
      if (window.google?.translate?.TranslateElement) setReady(true);
      return;
    }
    window.googleTranslateElementInit = () => {
      if (window.google?.translate?.TranslateElement) {
        new window.google.translate.TranslateElement(
          { pageLanguage: "en", includedLanguages: OBER_LANGUAGES.map((language) => language.code).join(","), autoDisplay: false, multilanguagePage: true },
          "ober-google-translate",
        );
        setReady(true);
      }
    };
    const script = document.createElement("script");
    script.id = "ober-google-translate-script";
    script.src = "https://translate.google.com/translate_a/element.js?cb=googleTranslateElementInit";
    script.async = true;
    document.head.appendChild(script);
    return () => { window.googleTranslateElementInit = undefined; };
  }, []);

  function selectLanguage(next: string) {
    onChange(next);
    const cookieValue = `/en/${next}`;
    document.cookie = `googtrans=${cookieValue};path=/;max-age=31536000;SameSite=Lax`;
    document.cookie = `googtrans=${cookieValue};path=/;domain=${window.location.hostname};max-age=31536000;SameSite=Lax`;
    const combo = document.querySelector<HTMLSelectElement>(".goog-te-combo");
    if (combo) {
      combo.value = next;
      combo.dispatchEvent(new Event("change", { bubbles: true }));
    } else if (ready) {
      window.location.reload();
    }
  }

  return (
    <>
      <style>{".goog-te-banner-frame.skiptranslate{display:none!important}body{top:0!important}.goog-tooltip,.goog-te-balloon-frame{display:none!important}.goog-text-highlight{background:transparent!important;box-shadow:none!important}"}</style>
      <label aria-label="Idioma" title="Cambiar idioma" style={{ display: "flex", alignItems: "center", gap: 6, color: "#b9c4d0", fontSize: 12 }}>
        <span aria-hidden="true">🌐</span>
        <select value={value} onChange={(event) => selectLanguage(event.target.value)} style={{ padding: 7, borderRadius: 8, border: "1px solid #425264", background: "#0b1420", color: "white" }}>
          {OBER_LANGUAGES.map((language) => <option key={language.code} value={language.code}>{language.label}</option>)}
        </select>
      </label>
      <div id="ober-google-translate" aria-hidden="true" style={{ position: "absolute", width: 1, height: 1, overflow: "hidden", clip: "rect(0,0,0,0)" }} />
    </>
  );
}
