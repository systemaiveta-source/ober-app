import { createRootRoute, HeadContent, Link, Outlet, Scripts, useRouter, type ErrorComponentProps } from "@tanstack/react-router";
import { useEffect, useState, type ReactNode } from "react";
import { useRouterState } from "@tanstack/react-router";
import appCss from "../styles.css?url";

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "theme-color", content: "#10120f" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title: "OBER — Tu mundo en movimiento" },
      { name: "description", content: "OBER: viajes, entregas y envíos en una sola plataforma." },
    ],
    links: [{ rel: "icon", href: "/favicon.png", type: "image/png" }, { rel: "stylesheet", href: appCss }],
  }),
  shellComponent: RootShell,
  component: Outlet,
  notFoundComponent: () => <main><h1>Página no encontrada</h1><Link to="/">Volver al inicio</Link></main>,
  errorComponent: ErrorPage,
});

function RootShell({ children }: { children: ReactNode }) {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const [showBrandLoader, setShowBrandLoader] = useState(true);

  useEffect(() => {
    setShowBrandLoader(true);
    const timer = window.setTimeout(() => setShowBrandLoader(false), pathname === "/chofer" ? 450 : 300);
    return () => window.clearTimeout(timer);
  }, [pathname]);

  return <html lang="es"><head><HeadContent></HeadContent></head><body>
    {children}
    {showBrandLoader && <div className="ober-global-loader" role="status" aria-label="Cargando Over">
      <picture><source media="(prefers-color-scheme: light)" srcSet="/over-logo-light.png" />
        <img src="/over-logo-dark.png" alt="Over" /></picture>
    </div>}
    <style>{`.ober-global-loader{position:fixed;inset:0;z-index:99999;display:grid;place-items:center;background:#090b08;opacity:1;animation:over-loader-in .12s ease-out both}.ober-global-loader picture{display:block;width:min(68vw,340px)}.ober-global-loader img{display:block;width:100%;height:auto;object-fit:contain}.ober-global-loader:has(source[media*="light"]){color-scheme:light}@media(prefers-color-scheme:light){.ober-global-loader{background:#fff}}@keyframes over-loader-in{from{opacity:.75}to{opacity:1}}`}</style>
    <Scripts></Scripts>
  </body></html>;
}

function ErrorPage({ reset }: ErrorComponentProps) {
  const router = useRouter();
  return <main><h1>No se pudo cargar Ober</h1><button onClick={async () => { await router.invalidate(); reset(); }}>Reintentar</button></main>;
}
