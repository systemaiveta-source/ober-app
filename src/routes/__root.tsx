import { createRootRoute, HeadContent, Link, Outlet, Scripts, useRouter, type ErrorComponentProps } from "@tanstack/react-router";
import { useEffect, useState, type ReactNode } from "react";
import appCss from "../styles.css?url";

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
      { property: "og:image", content: "https://oberr.app/ober-social-preview.svg" },
      { property: "og:image:alt", content: "Ober tu mundo en movimiento" },
      { name: "twitter:card", content: "summary" },
      { name: "twitter:title", content: "Ober tu mundo en movimiento" },
      { name: "twitter:description", content: "Viajes, entregas y envíos en una sola plataforma." },
      { name: "twitter:image", content: "https://oberr.app/ober-social-preview.svg" },

    ],
    links: [{ rel: "icon", href: "/favicon.svg", type: "image/svg+xml" }, { rel: "apple-touch-icon", href: "/ober-icon-512.svg" }, { rel: "manifest", href: "/manifest.webmanifest" }, { rel: "stylesheet", href: appCss }],
  }),
  shellComponent: RootShell,
  component: RootRouteContent,
  notFoundComponent: () => <main><h1>Página no encontrada</h1><Link to="/">Volver al inicio</Link></main>,
  errorComponent: ErrorPage,
});

function RootShell({ children }: { children: ReactNode }) {
  return <html lang="es"><head><HeadContent></HeadContent><script dangerouslySetInnerHTML={{ __html: `try { var savedTheme = localStorage.getItem("OBER.theme"); document.documentElement.dataset.theme = savedTheme === "light" || savedTheme === "dark" ? savedTheme : (matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark"); } catch { document.documentElement.dataset.theme = "dark"; }` }}></script></head><body>
    {children}
    <style>{`.wordmark .OBER-brand-logo{display:block;width:136px;max-width:34vw;height:auto}.driver-brand .OBER-brand-logo{display:block;width:112px;height:auto}
html[data-theme="light"] .OBER-brand-logo{content:url("/over-logo-light.svg")}
.OBER-theme-toggle{position:fixed;right:16px;bottom:16px;z-index:100001;display:flex;align-items:center;gap:8px;min-height:42px;padding:0 14px;border:1px solid #8ee90066;border-radius:999px;background:#171e19;color:#f8fff1;box-shadow:0 8px 28px #0005;font:700 12px/1 "DM Sans",Arial,sans-serif}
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
@media(max-width:480px){.OBER-theme-toggle{right:12px;bottom:12px;min-height:40px;padding:0 12px}}
.ober-install-backdrop{position:fixed;inset:0;z-index:100002;display:grid;place-items:center;padding:18px;background:#050805c9;backdrop-filter:blur(9px)}
.ober-install-card{position:relative;width:min(100%,420px);padding:28px 24px 22px;border:1px solid #9be72e55;border-radius:24px;background:linear-gradient(155deg,#202a1c,#101510 72%);color:#f5f9ef;text-align:center;box-shadow:0 28px 90px #0009}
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
  const [installPrompt, setInstallPrompt] = useState<any>(null);
  const [installHelpOpen, setInstallHelpOpen] = useState(false);
  const [installVisible, setInstallVisible] = useState(false);
  const [isInstalled, setIsInstalled] = useState(false);
  const [isAppleMobile, setIsAppleMobile] = useState(false);
  useEffect(() => {
    const standalone = window.matchMedia("(display-mode: standalone)").matches || window.matchMedia("(display-mode: minimal-ui)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
    const dismissed = window.localStorage.getItem("ober.install.dismissed") === "1";
    setIsInstalled(standalone);
    setIsAppleMobile(/iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1));
    if (!standalone && !dismissed) setInstallVisible(true);
    const onBeforeInstall = (event: Event) => {
      event.preventDefault();
      setInstallPrompt(event as Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> });
      if (!dismissed && !standalone) setInstallVisible(true);
    };
    const onInstalled = () => { setIsInstalled(true); setInstallVisible(false); setInstallHelpOpen(false); setInstallPrompt(null); };
    window.addEventListener("beforeinstallprompt", onBeforeInstall);
    window.addEventListener("appinstalled", onInstalled);
    if ("serviceWorker" in navigator) void navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" }).then((registration) => registration.update()).catch(() => undefined);
    return () => {
      window.removeEventListener("beforeinstallprompt", onBeforeInstall);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);
  async function startInstall() {
    if (installPrompt) {
      await installPrompt.prompt();
      const choice = await installPrompt.userChoice;
      setInstallPrompt(null);
      if (choice.outcome === "accepted") { setIsInstalled(true); setInstallVisible(false); }
      else setInstallHelpOpen(true);
      return;
    }
    setInstallHelpOpen(true);
  }
  function dismissInstall() {
    setInstallVisible(false);
    window.localStorage.setItem("ober.install.dismissed", "1");
  }
  useEffect(() => {
    const saved = window.localStorage.getItem("OBER.theme");
    const preferred = saved === "dark" || saved === "light"
      ? saved
      : window.matchMedia?.("(prefers-color-scheme: light)").matches ? "light" : "dark";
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
    {installVisible && !isInstalled && <div className="ober-install-backdrop" role="dialog" aria-modal="true" aria-labelledby="ober-install-title">
      <section className="ober-install-card">
        <button className="ober-install-close" type="button" aria-label="Cerrar" onClick={dismissInstall}>×</button>
        <img src="/favicon.svg" alt="Ober" />
        <p className="ober-install-eyebrow">APLICACIÓN OFICIAL</p>
        <h2 id="ober-install-title">Lleva Ober a tu pantalla de inicio</h2>
        <p>Accede más rápido, como una aplicación, sin tener que buscar Ober cada vez.</p>
        <button className="ober-install-primary" type="button" onClick={() => void startInstall()}>Descargar Ober</button>
        <button className="ober-install-later" type="button" onClick={dismissInstall}>Ahora no</button>
        {installHelpOpen && <div className="ober-install-help">
          <strong>{isAppleMobile ? "Instalar en iPhone o iPad" : "Añadir Ober a tu dispositivo"}</strong>
          {isAppleMobile
            ? <p>En Safari, toca <b>Compartir</b> y luego <b>Añadir a pantalla de inicio</b>. Confirma con <b>Añadir</b>. No necesitas buscar Ober en una tienda.</p>
            : <p>En Android, abre esta página directamente en Chrome y toca ⋮ → <b>Instalar aplicación</b>. Si solo aparece “Añadir a pantalla de inicio”, no lo selecciones: esa opción puede crear un acceso directo del navegador. Primero actualiza Chrome y vuelve a cargar Ober. Si abriste Ober desde otra aplicación, usa “Abrir en Chrome”.</p>}
          <button type="button" onClick={() => setInstallHelpOpen(false)}>Entendido</button>
        </div>}
      </section>
    </div>}
    <button className="OBER-theme-toggle" type="button" aria-label={theme === "dark" ? "Cambiar a modo claro" : "Cambiar a modo oscuro"} aria-pressed={theme === "light"} onClick={() => setTheme((current) => current === "dark" ? "light" : "dark")}>
      <span aria-hidden="true">{theme === "dark" ? "☀" : "☾"}</span>
      <span>{theme === "dark" ? "Modo claro" : "Modo oscuro"}</span>
    </button>
  </>;
}
function ErrorPage({ reset }: ErrorComponentProps) {
  const router = useRouter();
  return <main><h1>No se pudo cargar Ober</h1><button onClick={async () => { await router.invalidate(); reset(); }}>Reintentar</button></main>;
}
