import { createRootRoute, HeadContent, Link, Outlet, Scripts, useRouter, useRouterState, type ErrorComponentProps } from "@tanstack/react-router";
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
  notFoundComponent: () => <main><h1>Página no encontrada</h1><Link to="/">Volver al inicio</Link></main>,
  errorComponent: ErrorPage,
});

function RootShell({ children }: { children: ReactNode }) {
  return <html lang="es"><head><HeadContent></HeadContent></head><body>
    {children}
    <style>{`.ober-global-loader{position:fixed;inset:0;z-index:99999;display:grid;place-items:center;background:#090b08;opacity:1;animation:over-loader-in .12s ease-out both}.ober-global-loader picture{display:block;width:min(68vw,340px)}.ober-global-loader img{display:block;width:100%;height:auto;object-fit:contain}@media(prefers-color-scheme:light){.ober-global-loader{background:#fff}}@keyframes over-loader-in{from{opacity:.75}to{opacity:1}}`}</style>
    <Scripts></Scripts>
  </body></html>;
}

function RootRouteContent() {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const [showBrandLoader, setShowBrandLoader] = useState(true);
  useEffect(() => {
    setShowBrandLoader(true);
    const timer = window.setTimeout(() => setShowBrandLoader(false), pathname === "/chofer" ? 450 : 300);
    return () => window.clearTimeout(timer);
  }, [pathname]);
  return <>
    <Outlet />
    {showBrandLoader && <div className="ober-global-loader" role="status" aria-label="Cargando Over">
      <picture><source media="(prefers-color-scheme: light)" srcSet="/over-logo-light.svg" />
        <img src="/over-logo-dark.svg" alt="Over" /></picture>
    </div>}
  </>;
}
function ErrorPage({ reset }: ErrorComponentProps) {
  const router = useRouter();
  return <main><h1>No se pudo cargar Ober</h1><button onClick={async () => { await router.invalidate(); reset(); }}>Reintentar</button></main>;
}
