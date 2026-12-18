import { createRootRoute, HeadContent, Link, Outlet, Scripts, useRouter, type ErrorComponentProps } from "@tanstack/react-router";
import { useEffect, useState, type ReactNode } from "react";
import appCss from "../styles.css?url";
import { OberSupportCenter } from "../components/OberSupportCenter";
import { answerOberLocally, getOberScreenGuidance, type OberTopic } from "../lib/ober-intelligence";
import { INSTALL_CAPTURE_SCRIPT, mayOfferInstall, requestNativeInstall, recordPwaInstallEvent, type InstallWindow } from "../lib/pwa-install";

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "theme-color", content: "#10120f" },
      { name: "viewport", content: "width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover" },
      { title: "Ober tu mundo en movimiento" },
      { name: "description", content: "Ober: viajes, entregas y envíos en una sola plataforma." },
      { property: "og:type", content: "website" },
      { property: "og:site_name", content: "Ober" },
      { property: "og:title", content: "Ober tu mundo en movimiento" },
      { property: "og:description", content: "Viajes, entregas y envíos en una sola plataforma." },
      { property: "og:url", content: "https://oberr.app/" },
      { property: "og:image", content: "https://oberr.app/ober-icon-512.png?v=20261218-share" },
      { property: "og:image:secure_url", content: "https://oberr.app/ober-icon-512.png?v=20261218-share" },
      { property: "og:image:type", content: "image/png" },
      { property: "og:image:width", content: "512" },
      { property: "og:image:height", content: "512" },
      { property: "og:image:alt", content: "Ober tu mundo en movimiento — logo oficial con la O verde" },
      { property: "og:locale", content: "es_NI" },
      { name: "application-name", content: "Ober" },
      { name: "apple-mobile-web-app-title", content: "Ober" },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "twitter:title", content: "Ober tu mundo en movimiento" },
      { name: "twitter:description", content: "Viajes, entregas y envíos en una sola plataforma." },
      { name: "twitter:image", content: "https://oberr.app/ober-icon-512.png?v=20261218-share" },
      { name: "twitter:image:alt", content: "Ober tu mundo en movimiento — logo oficial con la O verde" },

    ],
    links: [{ rel: "canonical", href: "https://oberr.app/" }, { rel: "icon", href: "/favicon.svg", type: "image/svg+xml", sizes: "any" }, { rel: "manifest", href: "/manifest.webmanifest?v=ober-original-icon-20261212-2" }, { rel: "stylesheet", href: appCss }],
  }),
  shellComponent: RootShell,
  component: RootRouteContent,
  notFoundComponent: () => <main><h1>Página no encontrada</h1><Link to="/">Volver al inicio</Link></main>,
  errorComponent: ErrorPage,
});

function RootShell({ children }: { children: ReactNode }) {
  return <html lang="es"><head><HeadContent></HeadContent><script dangerouslySetInnerHTML={{ __html: `try { var savedTheme = localStorage.getItem("OBER.theme"); document.documentElement.dataset.theme = savedTheme === "light" ? "light" : "dark"; } catch { document.documentElement.dataset.theme = "dark"; }\n${INSTALL_CAPTURE_SCRIPT}\nif ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" }).catch(function() {});` }}></script></head><body>
    {children}
    <style>{`.wordmark .OBER-brand-logo{display:block;width:136px;max-width:34vw;height:auto}.driver-brand .OBER-brand-logo{display:block;width:112px;height:auto}
html[data-theme="light"] .OBER-brand-logo{content:url("/over-logo-light.svg")}
.OBER-theme-toggle{position:static;display:inline-flex;align-items:center;gap:7px;min-height:34px;padding:0 11px;border:1px solid #8ee90055;border-radius:999px;background:#171e19;color:#f8fff1;box-shadow:0 3px 12px #0002;font:700 11px/1 "DM Sans",Arial,sans-serif;white-space:nowrap}
.OBER-theme-toggle span:first-child{font-size:17px;color:#b7f52c}
html[data-theme="light"] body{background:#f7f9f5;color:#182016}
html[data-theme="light"] .ober-app{color:#182016}
html[data-theme="light"] .site-header{border-color:#18201620}
html[data-theme="light"] .desktop-nav a{color:#596255}
html[data-theme="light"] .desktop-nav a:hover{color:#172015}
html[data-theme="light"] .market-button{border-color:#18201630;color:#263124}
html[data-theme="light"] .sign-in{background:#83c900;border-color:#83c900;color:#11180a}
html[data-theme="light"] .main-cta,
html[data-theme="light"] .sign-in,
html[data-theme="light"] .driver-primary,
html[data-theme="light"] .ober-install-primary,
html[data-theme="light"] .ober-admin-shell button.active,
html[data-theme="light"] .ober-admin-shell button.ober-admin-nav.active{color:#14200a !important;text-shadow:none}
html[data-theme="light"] .action-panel button.main-cta,
html[data-theme="light"] .action-panel button.sign-in{background:#a7df36;border-color:#8bc52a;color:#14200a !important}
html[data-theme="light"] .driver-primary{background:#a7df36;color:#14200a !important}
html[data-theme="light"] .ober-install-primary{background:#a7df36;color:#14200a !important}
html[data-theme="light"] .hero-content h1{color:#172015}
html[data-theme="light"] .hero-lede{color:#566052}
html[data-theme="light"] .view-tabs{background:#e8eee2;border-color:#cbd5c4}
html[data-theme="light"] .view-tab{color:#596451}
html[data-theme="light"] .view-tab.active{background:#d9edb9;color:#20300e}
html[data-theme="light"] .action-panel,html[data-theme="light"] .partner-panel{background:linear-gradient(145deg,#fff,#edf2e9);border-color:#d8e0d2;color:#1b2618;box-shadow:0 16px 45px #1c2a1715}
html[data-theme="light"] .panel-top h2,html[data-theme="light"] .partner-panel h2{color:#172015}
html[data-theme="light"] .panel-eyebrow{color:#557b18}
html[data-theme="light"] .availability{color:#45631d;border-color:#8bab5b}
html[data-theme="light"] .service-card{background:#f4f7f0;border-color:#d5decf;color:#202a1c}
html[data-theme="light"] .service-card.chosen{background:#eaf4d9;border-color:#8abf31}
html[data-theme="light"] .service-copy small,html[data-theme="light"] .partner-panel>p{color:#596452}
html[data-theme="light"] .location-fields{border-color:#d2dccb}
html[data-theme="light"] .location-fields input{color:#1b2618}
html[data-theme="light"] .location-fields input::placeholder{color:#7b8575}
html[data-theme="light"] .panel-foot,html[data-theme="light"] .site-footer{color:#65705f}
html[data-theme="light"] .city-art{background:radial-gradient(ellipse at 52% 48%,#e5efd8 0%,#dce8d3 42%,#d0ddc8 100%);border-color:#cbd8c3}
html[data-theme="light"] .art-grid{background-image:linear-gradient(#26391b0c 1px,transparent 1px),linear-gradient(90deg,#26391b0c 1px,transparent 1px)}
html[data-theme="light"] .street-map{stroke:#26391b20}
html[data-theme="light"] .map-chip,html[data-theme="light"] .floating-note,html[data-theme="light"] .map-caption{background:#ffffffed;border-color:#cbd8c3;color:#1d281a;box-shadow:0 10px 25px #26391b18}
html[data-theme="light"] .map-chip svg,html[data-theme="light"] .floating-note svg,html[data-theme="light"] .map-caption>svg{color:#639b16}
html[data-theme="light"] .floating-note small,html[data-theme="light"] .map-caption small{color:#596452}
html[data-theme="light"] .map-emblem small{color:#4e633c}
html[data-theme="light"] .promise-strip{border-color:#d3ddcd}
html[data-theme="light"] .promise-strip b{color:#202a1c}
html[data-theme="light"] .promise-strip small{color:#64705e}
html[data-theme="light"] .ober-driver-app{background:#f7f9f5;color:#182016}
html[data-theme="light"] .driver-header{border-color:#d8e0d2}
html[data-theme="light"] .driver-brand{color:#182016}
html[data-theme="light"] .driver-menu-trigger,html[data-theme="light"] .driver-signout{background:#fff;border-color:#cbd8c3;color:#24301f}
html[data-theme="light"] .driver-sync,html[data-theme="light"] .driver-presence-copy p,html[data-theme="light"] .driver-approval p,html[data-theme="light"] .driver-auth-heading p,html[data-theme="light"] .driver-switch{color:#596452}
html[data-theme="light"] .driver-presence.is-online{background:linear-gradient(145deg,#e4f5e9,#f4fbf5);border-color:#6fc58e}
html[data-theme="light"] .driver-presence.is-offline{background:linear-gradient(145deg,#fff0ef,#fff8f7);border-color:#e3a2a0}
html[data-theme="light"] .driver-ride-card,html[data-theme="light"] .driver-approval,html[data-theme="light"] .driver-auth,html[data-theme="light"] .driver-menu-panel{background:#fff;border-color:#d8e0d2;color:#1b2618}
html[data-theme="light"] .driver-ride-card p,html[data-theme="light"] .driver-form label{color:#3d4938}
html[data-theme="light"] .driver-form input,html[data-theme="light"] .driver-form select{background:#f8faf6;border-color:#cbd8c3;color:#172015}
html[data-theme="light"] .driver-notice{background:#f1f8e7;color:#34451e}
html[data-theme="light"] .driver-footer{border-color:#d8e0d2;color:#687362}
html[data-theme="light"] .OBER-theme-toggle{background:#fff;color:#263124;border-color:#9cc45e;box-shadow:0 8px 25px #18201618}
html[data-theme="light"] .OBER-theme-toggle span:first-child{color:#658d16}
@media(max-width:480px){.ober-global-footer{gap:9px 14px;padding-left:12px;padding-right:12px}.OBER-theme-toggle{min-height:34px;padding:0 10px}}
.ober-global-footer{display:flex;flex-wrap:wrap;align-items:center;justify-content:center;gap:10px 18px;padding:20px 16px calc(20px + env(safe-area-inset-bottom));border-top:1px solid #ffffff18;color:#9aa493;font:12px/1.5 "DM Sans",Arial,sans-serif}
.ober-global-footer button{border:0;background:none;color:inherit;text-decoration:underline;text-underline-offset:3px;cursor:pointer;font:inherit}
.ober-global-footer button:hover,.ober-global-footer a:hover{color:#b7f52c}
.ober-global-footer a{color:inherit;text-decoration:underline;text-underline-offset:3px;cursor:pointer;font:inherit}
.ober-chat-launch{position:fixed;left:max(16px,env(safe-area-inset-left));bottom:calc(16px + env(safe-area-inset-bottom));z-index:100000;min-width:104px;height:48px;padding:0 15px;border:1px solid #b7f52c88;border-radius:999px;background:rgba(24,34,22,.94);color:#d9ff8c;box-shadow:0 8px 26px #0005;backdrop-filter:blur(14px);display:flex;align-items:center;justify-content:center;gap:8px;font:750 13px/1 "DM Sans",Arial,sans-serif}
.ober-chat-launch img{width:25px;height:25px;object-fit:contain;flex:none}
.ober-chat-launch:focus-visible,.OBER-theme-toggle:focus-visible{outline:3px solid #b7f52c;outline-offset:3px}
.ober-chat-panel{position:fixed;left:16px;bottom:80px;z-index:100003;width:min(360px,calc(100vw - 32px));height:min(520px,calc(100dvh - 112px));display:flex;flex-direction:column;overflow:hidden;border:1px solid #8ee90066;border-radius:20px;background:#111811;color:#f4f8ef;box-shadow:0 20px 70px #0009;font-family:"DM Sans",Arial,sans-serif}
.ober-chat-head{display:flex;align-items:center;gap:10px;padding:13px 15px;background:#1c2918;border-bottom:1px solid #ffffff18}
.ober-chat-head img{width:34px;height:34px;object-fit:contain}
.ober-chat-head strong{display:block;font-size:14px}.ober-chat-head small{color:#b7f52c;font-size:11px}
.ober-chat-close{margin-left:auto;border:0;background:transparent;color:#fff;font-size:23px}
.ober-chat-role{display:flex;gap:6px;padding:9px 12px;border-bottom:1px solid #ffffff14}
.ober-chat-role button{flex:1;padding:7px;border:1px solid #ffffff24;border-radius:9px;background:transparent;color:#cbd5c3;font-size:11px}
.ober-chat-role button.active{background:#b7f52c;color:#17210f;border-color:#b7f52c;font-weight:800} .ober-chat-support-link{margin:8px 12px 0;padding:8px;border:1px solid #b7f52c66;border-radius:9px;background:#1a2817;color:#b7f52c;font-size:11px;font-weight:800;text-align:center}
.ober-chat-log{flex:1;overflow:auto;padding:12px;display:flex;flex-direction:column;gap:9px}
.ober-chat-bubble{max-width:90%;padding:10px 12px;border-radius:13px;background:#263225;color:#edf4e8;font-size:12px;line-height:1.5;white-space:pre-wrap}
.ober-chat-bubble.user{align-self:flex-end;background:#b7f52c;color:#17210f}
.ober-chat-compose{display:flex;gap:7px;padding:10px;border-top:1px solid #ffffff18}
.ober-chat-compose input{min-width:0;flex:1;border:1px solid #ffffff28;border-radius:10px;padding:10px;background:#0c110c;color:#fff;font-size:13px}
.ober-chat-compose button{border:0;border-radius:10px;padding:0 13px;background:#b7f52c;color:#17210f;font-weight:850}
.ober-chat-context{margin:8px 12px 0;padding:9px 10px;border:1px solid #ffffff18;border-radius:9px;background:#ffffff08;color:#c9d5c3;font-size:10px;line-height:1.45}.ober-chat-voice-actions{display:flex;gap:7px;padding:8px 10px 0}.ober-chat-voice-actions button{flex:1;min-height:38px;border:1px solid #b7f52c66;border-radius:9px;background:#1b2818;color:#e7f4d6;font-size:11px;font-weight:750}.ober-chat-voice-status{margin:5px 12px 0;color:#cfe9a9;font-size:10px;line-height:1.4}.ober-chat-compose button:disabled{opacity:.45;cursor:not-allowed}html[data-theme="light"] .ober-chat-context{background:#f1f6eb;color:#44533b;border-color:#d8e4cf}html[data-theme="light"] .ober-chat-voice-actions button{background:#edf5e4;color:#26351d;border-color:#a9ca7a}html[data-theme="light"] .ober-chat-voice-status{color:#526d2d}
.ober-legal-backdrop{position:fixed;inset:0;z-index:100004;display:grid;place-items:center;padding:14px;background:#050805d9;backdrop-filter:blur(7px)}
.ober-legal-card{position:relative;width:min(760px,100%);max-height:min(86dvh,900px);overflow:auto;padding:25px;border:1px solid #8ee90055;border-radius:18px;background:#121912;color:#eaf0e5}
.ober-legal-card h2{color:#b7f52c}.ober-legal-card h3{margin:20px 0 7px;color:#f5f8f1;font-size:15px}.ober-legal-card p,.ober-legal-card li{font-size:13px;line-height:1.65;color:#c5cec0}
.ober-legal-card>button{position:sticky;top:0;float:right;border:0;border-radius:8px;padding:8px 12px;background:#b7f52c;color:#17210f;font-weight:800}
@media(max-width:480px){.ober-chat-launch{left:max(12px,env(safe-area-inset-left));bottom:calc(12px + env(safe-area-inset-bottom));height:46px;min-width:98px}.ober-chat-panel{left:10px;bottom:calc(68px + env(safe-area-inset-bottom));width:calc(100vw - 20px);height:min(540px,calc(100dvh - 92px - env(safe-area-inset-bottom)))}.ober-legal-card{padding:18px}}
.ober-install-backdrop{position:fixed;bottom:16px;right:16px;z-index:100002;width:min(420px,calc(100% - 32px));max-height:65dvh;overflow:auto;pointer-events:none}
.ober-install-card{position:relative;pointer-events:auto;width:100%;padding:28px 24px 22px;border:1px solid #9be72e55;border-radius:24px;background:linear-gradient(155deg,#202a1c,#101510 72%);color:#f5f9ef;text-align:center;box-shadow:0 28px 90px #0009}
.ober-install-card>img{width:66px;height:66px;object-fit:contain;margin:2px auto 10px;display:block}
.ober-install-eyebrow{margin:0;color:#b7f52c;font-size:10px;font-weight:900;letter-spacing:2px}
.ober-install-card h2{margin:9px 0;font-size:24px;line-height:1.15;color:#fff}
.ober-install-card>p:not(.ober-install-eyebrow){margin:0 auto 20px;max-width:320px;color:#c5d0bd;font-size:13px;line-height:1.55}
.ober-install-close{position:absolute;right:12px;top:10px;width:34px;height:34px;border:0;border-radius:50%;background:#ffffff14;color:#fff;font-size:25px}
.ober-install-primary,.ober-install-later,.ober-install-help button{width:100%;min-height:48px;border:0;border-radius:12px;font-weight:850}
.ober-install-primary{background:#b7f52c;color:#15200a;font-size:14px}
.ober-install-later{margin-top:8px;background:transparent;color:#c8d1c2;font-size:12px}
.ober-install-help{margin-top:16px;padding:14px;border:1px solid #b7f52c55;border-radius:13px;background:#ffffff0b;text-align:left}
.ober-install-help strong{color:#d5ff8c;font-size:13px}
.ober-install-help p{color:#e4ebdd;font-size:12px;line-height:1.6}
.ober-install-help button{min-height:38px;background:#ffffff18;color:#fff}
@media(max-width:480px){.ober-install-card{padding:24px 18px 18px}.ober-install-card h2{font-size:21px}}`}
</style>
    <Scripts></Scripts>
  </body></html>;
}

function RootRouteContent() {
  const [theme, setTheme] = useState<"dark" | "light">("dark");
  const [installBusy, setInstallBusy] = useState(false);
  const [installHelpOpen, setInstallHelpOpen] = useState(false);
  const [installVisible, setInstallVisible] = useState(false);
  const [isInstalled, setIsInstalled] = useState(false);
  const [isAppleMobile, setIsAppleMobile] = useState(false);
  const [isMacDesktop, setIsMacDesktop] = useState(false);
  const [isAndroid, setIsAndroid] = useState(false);
  const [legalView, setLegalView] = useState<"terms" | "privacy" | null>(null);
  const [shareFeedback, setShareFeedback] = useState("");
  const [chatOpen, setChatOpen] = useState(false);
  const [chatRole, setChatRole] = useState<"pasajero" | "conductor">("pasajero");
  const [chatInput, setChatInput] = useState("");
  const [chatPath, setChatPath] = useState("/");
  const [previousTopic, setPreviousTopic] = useState<OberTopic | undefined>(undefined);
  const [voiceStatus, setVoiceStatus] = useState("");
  const [assistantScreenContext, setAssistantScreenContext] = useState("");
  const [chatMessages, setChatMessages] = useState<{role:"user"|"ober";text:string}[]>([
    { role: "ober", text: "¡Hola! Soy OBER, el asistente de Ober. Puedo orientarte sobre viajes, entregas, solicitudes, pagos, cuenta y uso de la plataforma. ¿Qué necesitas saber?" }
  ]);
  async function shareOber() {
    const shareData = {
      title: "Ober tu mundo en movimiento",
      text: "¡Únete a Ober! Viaja, pide entregas y envía paquetes desde una sola app. Regístrate hoy y descubre una forma más fácil de moverte: https://oberr.app",
      url: "https://oberr.app",
    };
    setShareFeedback("");
    try {
      if (typeof navigator.share === "function") {
        await navigator.share(shareData);
        setShareFeedback("¡Gracias por compartir Ober!");
        return;
      }
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(`${shareData.text} ${shareData.url}`);
        setShareFeedback("Enlace de Ober copiado. ¡Compártelo!");
        return;
      }
      setShareFeedback("Comparte este enlace: https://oberr.app");
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") return;
      setShareFeedback("No se pudo abrir compartir. Visita https://oberr.app");
    }
  }
  function askOber() {
    const q = chatInput.trim();
    if (!q) return;
    const result = answerOberLocally(q, chatRole, chatPath, previousTopic, assistantScreenContext);
    setPreviousTopic(result.topic);
    setChatMessages(prev => [...prev, { role: "user", text: q }, { role: "ober", text: result.text }]);
    setChatInput("");
    setVoiceStatus("");
  }
  function startOberVoice() {
    type RecognitionResult = { results: ArrayLike<ArrayLike<{ transcript: string }>> };
    type Recognition = { lang: string; interimResults: boolean; maxAlternatives: number; onresult: ((event: RecognitionResult) => void) | null; onerror: (() => void) | null; onend: (() => void) | null; start: () => void };
    const speechWindow = window as Window & { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition };
    const RecognitionApi = speechWindow.SpeechRecognition || speechWindow.webkitSpeechRecognition;
    if (!RecognitionApi) { setVoiceStatus("Este navegador no ofrece dictado por voz. Puedes escribir tu pregunta o usar el lector de pantalla del teléfono."); return; }
    const recognition = new RecognitionApi();
    recognition.lang = "es-NI"; recognition.interimResults = false; recognition.maxAlternatives = 1;
    recognition.onresult = event => { const transcript = event.results[0]?.[0]?.transcript || ""; if (transcript) setChatInput(transcript); };
    recognition.onerror = () => setVoiceStatus("No pude reconocer la voz. Revisa el permiso del micrófono e inténtalo de nuevo.");
    recognition.onend = () => setVoiceStatus("Dictado finalizado. Revisa el texto y pulsa Enviar.");
    setVoiceStatus("Escuchando…");
    try { recognition.start(); } catch { setVoiceStatus("No se pudo iniciar el micrófono. Inténtalo de nuevo."); }
  }
  function readOberLastAnswer() {
    if (!("speechSynthesis" in window)) { setVoiceStatus("La lectura por voz no está disponible en este navegador."); return; }
    const last = [...chatMessages].reverse().find(message => message.role === "ober");
    if (!last) return;
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(last.text);
    utterance.lang = "es-NI"; utterance.rate = 0.94;
    window.speechSynthesis.speak(utterance);
    setVoiceStatus("Leyendo la respuesta en voz alta.");
  }
  useEffect(() => {
    const onAssistantContext = (event: Event) => {
      const detail = (event as CustomEvent<{ screen?: string; field?: string; step?: string }>).detail;
      if (!detail) return;
      const parts = [detail.screen, detail.step, detail.field].filter(Boolean);
      setAssistantScreenContext(parts.length ? "Contexto actual: " + parts.join(" · ") + ". No se comparten los valores escritos en los campos." : "");
      setChatPath(window.location.pathname);
      setChatRole("conductor");
    };
    window.addEventListener("ober-assistant-context", onAssistantContext);
    return () => window.removeEventListener("ober-assistant-context", onAssistantContext);
  }, []);

  useEffect(() => {
    const state = (window as InstallWindow).__oberInstall;
    const standalone = window.matchMedia("(display-mode: standalone)").matches
      || window.matchMedia("(display-mode: minimal-ui)").matches
      || (navigator as Navigator & { standalone?: boolean }).standalone === true
      || state?.installed === true;
    if (standalone) void recordPwaInstallEvent("standalone_open");
    const onInstalled = () => { void recordPwaInstallEvent("appinstalled"); };
    window.addEventListener("appinstalled", onInstalled);
    return () => window.removeEventListener("appinstalled", onInstalled);
  }, []);

  useEffect(() => {
    const standalone = window.matchMedia("(display-mode: standalone)").matches || window.matchMedia("(display-mode: minimal-ui)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
    const appleMobile = /iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    setIsAppleMobile(appleMobile);
    setIsMacDesktop(/Macintosh|Mac OS X/i.test(navigator.userAgent) && !appleMobile);
    setIsAndroid(/Android/i.test(navigator.userAgent));
    const sync = () => {
      const state = (window as InstallWindow).__oberInstall;
      setIsInstalled(standalone || state?.installed === true);
      if (standalone || state?.installed) {
        setInstallVisible(false);
        setInstallHelpOpen(false);
        return;
      }
      let dismissedAt = 0;
      try { dismissedAt = Number(localStorage.getItem("ober.install.dismissedAt")); } catch { /* Storage can be unavailable. */ }
      if (state?.pending && mayOfferInstall(dismissedAt, Date.now())) setInstallVisible(true);
    };
    window.addEventListener("oberinstallchange", sync);
    sync();
    return () => window.removeEventListener("oberinstallchange", sync);
  }, []);
  function startInstall() {
    const state = (window as InstallWindow).__oberInstall;
    if (!state || !state.pending || state.busy || state.installed) {
      setInstallHelpOpen(true);
      return;
    }
    // No await, timer, or deferred callback before the native prompt.
    const result = requestNativeInstall(state);
    setInstallBusy(true);
    setInstallHelpOpen(false);
    void result.then(outcome => {
      setInstallBusy(false);
      if (state.installed) return;
      if (outcome === "accepted") setInstallVisible(false);
      else setInstallHelpOpen(true);
      // Only appinstalled / standalone confirms actual installation.
    });
  }
  function dismissInstall() {
    setInstallVisible(false);
    setInstallHelpOpen(false);
    try { localStorage.setItem("ober.install.dismissedAt", String(Date.now())); } catch { /* Closing always works. */ }
  }
  useEffect(() => {
    const saved = window.localStorage.getItem("OBER.theme");
    const preferred = saved === "light" ? "light" : "dark";
    setTheme(preferred);
  }, []);
  useEffect(() => {
    document.documentElement.dataset["theme"] = theme;
    document.documentElement.style.colorScheme = theme;
    window.localStorage.setItem("OBER.theme", theme);
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", theme === "dark" ? "#10120f" : "#f7f9f5");
  }, [theme]);
  return <>
    <Outlet></Outlet>
    <OberSupportCenter />
    <footer className="ober-global-footer" aria-label="Información legal de Ober">
      {!isInstalled && <button type="button" onClick={() => { setInstallVisible(true); setInstallHelpOpen(false); }}>Descargar Ober</button>}
      <button type="button" onClick={shareOber} aria-label="Compartir Ober con tus contactos">Compartir Ober</button>
      <span>© {new Date().getFullYear()} Ober</span>
      {shareFeedback && <span role="status" aria-live="polite">{shareFeedback}</span>}
      <button type="button" onClick={() => setLegalView("terms")}>Términos y Condiciones</button>
      <button type="button" onClick={() => setLegalView("privacy")}>Política de Privacidad</button>
      <a href="#soporte" onClick={e => { e.preventDefault(); window.dispatchEvent(new Event("ober-open-support")); }}>Soporte</a>
    <button className="OBER-theme-toggle" type="button" aria-label={theme === "dark" ? "Cambiar a modo claro" : "Cambiar a modo oscuro"} aria-pressed={theme === "light"} onClick={() => setTheme((current) => current === "dark" ? "light" : "dark")}>
      <span aria-hidden="true">{theme === "dark" ? "☀" : "☾"}</span>
      <span>{theme === "dark" ? "Modo claro" : "Modo oscuro"}</span>
    </button>
    </footer>
    <button className="ober-chat-launch" type="button" aria-label="Abrir asistente Ober" title="Pregúntale a Ober" onClick={() => { setChatPath(window.location.pathname); setChatOpen(v => !v); }}>
      <img src="/favicon.svg" alt="" />
      <span>Ayuda</span>
    </button>
    {chatOpen && <section className="ober-chat-panel" role="dialog" aria-label="Asistente OBER">
      <header className="ober-chat-head"><img src="/favicon.svg" alt="Logo Ober"/><div><strong>Ober · Asistente inteligente</strong><small>Conocimiento local · sin API externa</small></div><button className="ober-chat-close" type="button" aria-label="Cerrar chat" onClick={() => setChatOpen(false)}>×</button></header>
      <div className="ober-chat-role"><button type="button" className={chatRole === "pasajero" ? "active" : ""} onClick={() => setChatRole("pasajero")}>Pasajero</button><button type="button" className={chatRole === "conductor" ? "active" : ""} onClick={() => setChatRole("conductor")}>Conductor</button></div>
      <p className="ober-chat-context" aria-live="polite">{assistantScreenContext || getOberScreenGuidance(chatPath, chatRole)}</p>
      <a className="ober-chat-support-link" href="https://wa.me/50577042368?text=Hola%2C%20necesito%20ayuda%20con%20Ober." target="_blank" rel="noopener noreferrer">Soporte por WhatsApp</a>
      <div className="ober-chat-log" aria-live="polite">{chatMessages.map((m,i) => <div key={i} className={"ober-chat-bubble " + (m.role === "user" ? "user" : "")}>{m.text}</div>)}</div>
      <div className="ober-chat-voice-actions"><button type="button" onClick={startOberVoice} aria-label="Dictar pregunta por voz">🎙 Hablar</button><button type="button" onClick={readOberLastAnswer} aria-label="Escuchar la última respuesta">🔊 Escuchar</button></div>{voiceStatus && <p className="ober-chat-voice-status" role="status" aria-live="polite">{voiceStatus}</p>}
      <form className="ober-chat-compose" onSubmit={e => {e.preventDefault(); askOber();}}><input value={chatInput} onChange={e => setChatInput(e.target.value)} placeholder="Escribe o dicta tu pregunta…" aria-label="Escribe o dicta tu pregunta" autoComplete="off"/><button type="submit" disabled={!chatInput.trim()}>Enviar</button></form>
    </section>}
    {legalView && <div className="ober-legal-backdrop" role="presentation" onClick={() => setLegalView(null)}>
      <article className="ober-legal-card" role="dialog" aria-modal="true" aria-label={legalView === "terms" ? "Términos y Condiciones" : "Política de Privacidad"} onClick={e => e.stopPropagation()}>
        <button type="button" onClick={() => setLegalView(null)}>Cerrar</button>
        {legalView === "terms" ? <>
          <h2>Términos y Condiciones de Ober</h2><p><b>Última actualización: 11 de diciembre de 2026.</b></p>
          <p>Estos Términos regulan el acceso y uso de Ober, una plataforma tecnológica que facilita la conexión entre personas que solicitan servicios de movilidad, entregas y envíos y los proveedores independientes que puedan ofrecerlos. Al crear una cuenta, acceder o utilizar la plataforma, aceptas estos Términos. Si no estás de acuerdo, no utilices el servicio.</p>
          <h3>1. Naturaleza de la plataforma</h3><p>Ober proporciona herramientas digitales para solicitar, gestionar y dar seguimiento a servicios. Salvo que se indique expresamente lo contrario, Ober no es el proveedor material del transporte o entrega, ni empleador, socio o representante de los conductores o proveedores independientes. Cada proveedor es responsable de prestar el servicio que acepta conforme a la ley y a las condiciones mostradas.</p>
          <h3>2. Elegibilidad y cuenta</h3><p>Debes tener capacidad legal para contratar y proporcionar información veraz, actualizada y completa. Eres responsable de proteger tus credenciales, dispositivos y actividad de tu cuenta. Notifica a Ober cualquier uso no autorizado. No puedes crear cuentas mediante suplantación, fraude o información falsa.</p>
          <h3>3. Solicitudes y servicios</h3><p>Las solicitudes dependen de la disponibilidad de proveedores, cobertura, conectividad y ubicación. Antes de confirmar, revisa origen, destino, descripción, precio o estimación, condiciones y cualquier instrucción aplicable. Una solicitud no garantiza aceptación ni disponibilidad. Los tiempos y estimaciones pueden variar por tráfico, clima, seguridad, demanda y otros factores externos.</p>
          <h3>4. Conductores y proveedores</h3><p>Quienes ofrecen servicios deben cumplir los requisitos de registro, identidad, licencias, permisos, seguros y documentación aplicables. Deben mantener información veraz, respetar las normas de tránsito y seguridad, tratar a los usuarios con respeto y prestar únicamente servicios para los que estén habilitados. La activación de una cuenta está sujeta a las verificaciones que correspondan.</p>
          <h3>5. Precios, pagos y cancelaciones</h3><p>Las tarifas, métodos de pago, cargos, promociones y reglas de cancelación aplicables se mostrarán en la plataforma o serán comunicados antes de confirmar cuando corresponda. El usuario debe pagar los importes legítimamente debidos. Cualquier disputa de cobro debe reportarse con la información y comprobantes disponibles. Las promociones están sujetas a sus condiciones particulares y pueden modificarse o finalizar conforme a la ley.</p>
          <h3>6. Conducta y usos prohibidos</h3><p>No debes utilizar Ober para actividades ilegales, peligrosas, discriminatorias, fraudulentas o que pongan en riesgo a otras personas; interferir con la plataforma; acceder sin autorización a cuentas o sistemas; manipular ubicación, identidad, tarifas o reseñas; acosar, amenazar o causar daños; ni enviar artículos prohibidos por la ley o por las reglas del servicio.</p>
          <h3>7. Seguridad y emergencias</h3><p>Utiliza la plataforma de forma prudente y sigue las instrucciones de seguridad. Ober no es un servicio de emergencias. Ante peligro inmediato, contacta a las autoridades o servicios de emergencia locales. Reporta incidentes por los canales de soporte disponibles tan pronto como sea posible.</p>
          <h3>8. Calificaciones y contenido</h3><p>Las reseñas y comunicaciones deben ser veraces, pertinentes y respetuosas. Conservas los derechos sobre el contenido que aportas, pero autorizas a Ober a alojarlo, reproducirlo y mostrarlo en la medida necesaria para operar, proteger y mejorar la plataforma. Ober podrá retirar contenido ilegal, abusivo o contrario a estos Términos.</p>
          <h3>9. Disponibilidad, suspensión y terminación</h3><p>Podemos actualizar, limitar o suspender funciones por mantenimiento, seguridad, incumplimientos, requerimientos legales o razones operativas. Cuando sea razonable, comunicaremos las medidas y ofreceremos un canal para solicitar revisión. Puedes dejar de utilizar Ober y solicitar el cierre de tu cuenta, sujeto a obligaciones legales o transacciones pendientes.</p>
          <h3>10. Responsabilidad</h3><p>En la medida permitida por la legislación aplicable, Ober no garantiza disponibilidad ininterrumpida, ausencia de errores ni la conducta de terceros independientes. Nada en estos Términos excluye responsabilidad que legalmente no pueda excluirse, ni limita derechos irrenunciables de los consumidores. Los proveedores responden por sus obligaciones y por la ejecución del servicio que aceptan, conforme a la ley.</p>
          <h3>11. Cambios y ley aplicable</h3><p>Podremos modificar estos Términos y publicaremos la versión vigente en la plataforma, indicando la fecha de actualización. El uso posterior a su entrada en vigor implica aceptación cuando la ley lo permita. Se aplicarán las leyes de la República de Nicaragua, sin perjuicio de normas imperativas y derechos del consumidor que correspondan. Las controversias se atenderán ante las autoridades o tribunales competentes.</p>
          <h3>12. Contacto</h3><p>Para consultas, reclamaciones o solicitudes relacionadas con estos Términos, utiliza los canales de contacto y soporte publicados dentro de Ober. Estos Términos son un documento inicial y deben ser revisados por asesoría jurídica local antes de su entrada en vigor comercial.</p>
        </> : <>
          <h2>Política de Privacidad de Ober</h2><p><b>Última actualización: 11 de diciembre de 2026.</b></p>
          <p>Esta Política explica cómo Ober recopila, utiliza, comparte, conserva y protege información personal cuando utilizas la plataforma de viajes, entregas y envíos. Se aplica a pasajeros, conductores, proveedores y visitantes. El tratamiento se realizará conforme a la legislación aplicable de Nicaragua y demás normas que resulten exigibles.</p>
          <h3>1. Información que podemos recopilar</h3><p>Podemos tratar datos de identificación y contacto; datos de cuenta y autenticación; información de perfil y documentación necesaria para verificar proveedores; ubicación precisa o aproximada cuando habilitas los permisos del dispositivo y utilizas funciones basadas en ubicación; puntos de recogida y destino; detalles de solicitudes, viajes y entregas; comunicaciones con soporte; calificaciones; información técnica del dispositivo, registros, diagnósticos y preferencias. Los datos de pago que se procesen por proveedores externos estarán sujetos también a sus propias políticas.</p>
          <h3>2. Cómo utilizamos la información</h3><p>Usamos los datos para crear y administrar cuentas; conectar solicitudes con proveedores; calcular o mostrar estimaciones; localizar y seguir servicios en curso cuando la función lo requiere; procesar pagos y prevenir fraude; verificar requisitos de proveedores; ofrecer soporte; gestionar seguridad, incidentes y reclamaciones; mantener, proteger y mejorar la plataforma; cumplir obligaciones legales y hacer valer nuestros Términos.</p>
          <h3>3. Ubicación</h3><p>La ubicación se utiliza para mostrar puntos de recogida y entrega, facilitar la asignación y permitir el seguimiento de servicios. El acceso puede depender de los permisos del sistema operativo y de la configuración del dispositivo. Puedes modificar permisos desde los ajustes del dispositivo, pero algunas funciones podrían dejar de estar disponibles. La ubicación en segundo plano solo se tratará cuando una función operativa lo requiera y el sistema y los permisos lo permitan.</p>
          <h3>4. Cuándo compartimos información</h3><p>Compartimos la información necesaria entre pasajero y proveedor para coordinar y ejecutar un servicio, por ejemplo nombre de perfil, ubicación relevante, detalles de solicitud y medios de contacto habilitados. También podemos compartir datos con proveedores tecnológicos que alojan, mantienen o protegen la plataforma; procesadores de pagos; asesores profesionales; autoridades competentes cuando exista obligación o base legal; y terceros en operaciones corporativas legítimas, con las salvaguardas correspondientes. No vendemos datos personales a anunciantes.</p>
          <h3>5. Conservación</h3><p>Conservamos la información durante el tiempo necesario para prestar los servicios, mantener registros de operaciones, atender disputas, proteger la plataforma y cumplir obligaciones legales. Los plazos pueden variar según el tipo de dato, la finalidad y los requisitos aplicables. Después, eliminaremos o anonimizaremos la información cuando sea razonablemente posible y legalmente permitido.</p>
          <h3>6. Seguridad</h3><p>Aplicamos medidas técnicas y organizativas razonables para proteger la información contra acceso, pérdida, alteración o divulgación no autorizados. Ningún sistema es completamente infalible. Protege tus credenciales, utiliza dispositivos seguros y comunícanos cualquier actividad sospechosa.</p>
          <h3>7. Tus opciones y derechos</h3><p>Puedes gestionar ciertos datos desde tu cuenta y los permisos de ubicación desde tu dispositivo. Según la legislación aplicable, puedes solicitar acceso, corrección, actualización, eliminación u oponerte a determinados tratamientos, así como retirar un consentimiento cuando esa sea la base legal. Algunas solicitudes pueden estar limitadas por obligaciones legales, seguridad o registros de transacciones. Utiliza los canales de soporte de Ober para ejercer tus derechos.</p>
          <h3>8. Menores de edad</h3><p>Ober no está dirigido a menores que no tengan capacidad legal para utilizar los servicios. No recopilamos deliberadamente información de menores en contravención de la ley. Si consideras que un menor nos proporcionó datos indebidamente, contacta a soporte para solicitar su revisión.</p>
          <h3>9. Transferencias y servicios externos</h3><p>Algunos proveedores tecnológicos pueden procesar información desde otros países. Cuando esto ocurra, Ober procurará utilizar mecanismos y salvaguardas apropiados conforme a la legislación aplicable. Los enlaces o servicios de terceros se rigen también por sus propias políticas.</p>
          <h3>10. Cambios a esta Política</h3><p>Podremos actualizar esta Política para reflejar cambios en la plataforma, la tecnología o la legislación. Publicaremos la versión vigente en Ober e indicaremos la fecha de actualización. Cuando la ley lo exija, solicitaremos el consentimiento correspondiente o notificaremos los cambios de forma específica.</p>
          <h3>11. Contacto y revisión legal</h3><p>Para consultas o solicitudes de privacidad, utiliza los canales de soporte publicados dentro de Ober. Antes de su entrada en vigor comercial, esta Política debe ser revisada por asesoría jurídica local para confirmar la entidad responsable, domicilios, contactos, bases legales, plazos y requisitos específicos aplicables.</p>
        </>}
      </article>
    </div>}
    {installVisible && !isInstalled && <div className="ober-install-backdrop" role="region" aria-labelledby="ober-install-title">
      <section className="ober-install-card">
        <button className="ober-install-close" type="button" aria-label="Cerrar" onClick={dismissInstall}>×</button>
        <img src="/favicon.svg" alt="Ober" />
        <p className="ober-install-eyebrow">APLICACIÓN OFICIAL</p>
        <h2 id="ober-install-title">Lleva Ober a tu pantalla de inicio</h2>
        <p>Accede más rápido, como una aplicación, sin tener que buscar Ober cada vez.</p>
        <button className="ober-install-primary" type="button" disabled={installBusy} onClick={startInstall}>Instalar ober</button>
        <button className="ober-install-later" type="button" onClick={dismissInstall}>Ahora no</button>
        {installHelpOpen && <div className="ober-install-help">
          <strong>{isAppleMobile ? "Instalar en iPhone o iPad" : isMacDesktop ? "Instalar en Mac" : isAndroid ? "Instalar en Android" : "Instalar en tu computadora"}</strong>
          <p role="status">{isAppleMobile
            ? "iOS no ofrece instalación nativa desde este botón. Puedes seguir usando Ober aquí sin instalarla."
            : "La instalación nativa aún no está disponible. Puedes seguir usando Ober y reintentar más tarde."}</p>
          <button type="button" onClick={() => setInstallHelpOpen(false)}>Entendido</button>
        </div>}
      </section>
    </div>}

  </>;
}
function ErrorPage({ reset }: ErrorComponentProps) {
  const router = useRouter();
  return <main><h1>No se pudo cargar Ober</h1><button onClick={async () => { await router.invalidate(); reset(); }}>Reintentar</button></main>;
}
