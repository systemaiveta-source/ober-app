import { createRootRoute, HeadContent, Link, Outlet, Scripts, useRouter, type ErrorComponentProps } from "@tanstack/react-router";
import type { ReactNode } from "react";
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
  return <html lang="es"><head><HeadContent></HeadContent></head><body>{children}<Scripts></Scripts></body></html>;
}

function ErrorPage({ reset }: ErrorComponentProps) {
  const router = useRouter();
  return <main><h1>No se pudo cargar Ober</h1><button onClick={async () => { await router.invalidate(); reset(); }}>Reintentar</button></main>;
}
