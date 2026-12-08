import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/")({
  head: () => ({ meta: [
    { title: "Ober — Nuevo comienzo" },
    { name: "description", content: "Proyecto Ober reiniciado y preparado para su desarrollo." },
    { property: "og:title", content: "Ober — Nuevo comienzo" },
    { property: "og:description", content: "Proyecto Ober reiniciado y preparado para su desarrollo." },
    { property: "og:type", content: "website" },
    { name: "twitter:card", content: "summary" },
  ] }),
  component: Welcome,
});

function Welcome() {
  return <main><h1>Ober</h1><p>Proyecto reiniciado y preparado para su desarrollo.</p></main>;
}
