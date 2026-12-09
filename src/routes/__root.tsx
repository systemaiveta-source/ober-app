import { createRootRoute, HeadContent, Link, Outlet, Scripts, useRouter, type ErrorComponentProps } from "@tanstack/react-router";
import { useEffect, useState, type ReactNode } from "react";
import appCss from "../styles.css?url";

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "theme-color", content: "#10120f" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title: "Over — Tu mundo en movimiento" },
      { name: "description", content: "Over: viajes, entregas y envíos en una sola plataforma." },
    ],
    links: [{ rel: "icon", href: "/favicon.svg", type: "image/svg+xml" }, { rel: "manifest", href: "/manifest.webmanifest" }, { rel: "stylesheet", href: appCss }],
  }),
  shellComponent: RootShell,
  component: RootRouteContent,
  pendingComponent: GlobalCenteredLoader,
  notFoundComponent: () => <main><h1>Página no encontrada</h1><Link to="/">Volver al inicio</Link></main>,
  errorComponent: ErrorPage,
});

function GlobalCenteredLoader() {
  return <div className="over-global-loader" role="status" aria-label="Cargando Over">
    <img className="over-global-loader-logo" src="/over-logo-dark.svg" alt="Over" />
  </div>;
}

function RootShell({ children }: { children: ReactNode }) {
  return <html lang="es"><head><HeadContent></HeadContent><script dangerouslySetInnerHTML={{ __html: `try { var savedTheme = localStorage.getItem("over.theme"); document.documentElement.dataset.theme = savedTheme === "light" || savedTheme === "dark" ? savedTheme : (matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark"); } catch { document.documentElement.dataset.theme = "dark"; }` }}></script></head><body>
    {children}
    <style>{`.over-global-loader{position:fixed;inset:0;z-index:200000;display:flex;align-items:center;justify-content:center;width:100vw;height:100dvh;min-height:100vh;padding:24px;background:#10120f;overflow:hidden}.over-global-loader-logo{display:block;width:min(62vw,280px);max-width:280px;height:auto;max-height:30vh;object-fit:contain;margin:0 auto;transform:none}
html[data-theme="light"] .over-global-loader{background:#f7f9f5}
.wordmark .over-brand-logo{display:block;width:136px;max-width:34vw;height:auto}.driver-brand .over-brand-logo{display:block;width:112px;height:auto}
html[data-theme="light"] .over-brand-logo{content:url("/over-logo-light.svg")}
.over-theme-toggle{position:fixed;right:16px;bottom:16px;z-index:100001;display:flex;align-items:center;gap:8px;min-height:42px;padding:0 14px;border:1px solid #8ee90066;border-radius:999px;background:#171e19;color:#f8fff1;box-shadow:0 8px 28px #0005;font:700 12px/1 "DM Sans",Arial,sans-serif}
.over-theme-toggle span:first-child{font-size:17px;color:#b7f52c}
html[data-theme="light"] body{background:#f7f9f5;color:#182016}
html[data-theme="light"] .ober-app{color:#182016}
html[data-theme="light"] .site-header{border-color:#18201620}
html[data-theme="light"] .desktop-nav a{color:#596255}
html[data-theme="light"] .desktop-nav a:hover{color:#172015}
html[data-theme="light"] .market-button{border-color:#18201630;color:#263124}
html[data-theme="light"] .sign-in{background:#83c900;border-color:#83c900;color:#11180a}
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
html[data-theme="light"] .over-theme-toggle{background:#fff;color:#263124;border-color:#9cc45e;box-shadow:0 8px 25px #18201618}
html[data-theme="light"] .over-theme-toggle span:first-child{color:#658d16}
@media(max-width:480px){.over-theme-toggle{right:12px;bottom:12px;min-height:40px;padding:0 12px}}`}
</style>
    <Scripts></Scripts>
  </body></html>;
}

function RootRouteContent() {
  const [theme, setTheme] = useState<"dark" | "light">("dark");
  useEffect(() => {
    const saved = window.localStorage.getItem("over.theme");
    const preferred = saved === "dark" || saved === "light"
      ? saved
      : window.matchMedia?.("(prefers-color-scheme: light)").matches ? "light" : "dark";
    setTheme(preferred);
  }, []);
  useEffect(() => {
    document.documentElement.dataset["theme"] = theme;
    document.documentElement.style.colorScheme = theme;
    window.localStorage.setItem("over.theme", theme);
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", theme === "dark" ? "#10120f" : "#f7f9f5");
  }, [theme]);
  return <>
    <Outlet></Outlet>
    <button className="over-theme-toggle" type="button" aria-label={theme === "dark" ? "Cambiar a modo claro" : "Cambiar a modo oscuro"} aria-pressed={theme === "light"} onClick={() => setTheme((current) => current === "dark" ? "light" : "dark")}>
      <span aria-hidden="true">{theme === "dark" ? "☀" : "☾"}</span>
      <span>{theme === "dark" ? "Modo claro" : "Modo oscuro"}</span>
    </button>
  </>;
}
function ErrorPage({ reset }: ErrorComponentProps) {
  const router = useRouter();
  return <main><h1>No se pudo cargar Ober</h1><button onClick={async () => { await router.invalidate(); reset(); }}>Reintentar</button></main>;
}
