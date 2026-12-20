import { useEffect, useMemo, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";

const API_BASE = "https://uozukxwezkqpfhjlzwjz.supabase.co/functions/v1";
const DIRECTORY_URL = `${API_BASE}/ober-marketplace-directory`;

type MarketplaceStore = { id: string; name: string; slug: string; category: string; tagline: string; logoUrl: string; city: string; countryCode: string };
type DirectoryResponse = { stores?: MarketplaceStore[]; error?: string };

export const Route = createFileRoute("/delivery")({
  head: () => ({ meta: [
    { title: "Ober Delivery · Comercios" },
    { name: "description", content: "Explora comercios y productos disponibles en Ober Delivery." },
  ] }),
  component: OberDeliveryMarketplace,
});

function OberDeliveryMarketplace() {
  const [stores, setStores] = useState<MarketplaceStore[]>([]);
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("todos");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [selectedSlug, setSelectedSlug] = useState(() => typeof window === "undefined" ? "" : new URLSearchParams(window.location.search).get("store") || "");

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError("");
    const params = new URLSearchParams({ limit: "100" });
    if (search.trim()) params.set("q", search.trim());
    fetch(`${DIRECTORY_URL}?${params.toString()}`, { headers: { Accept: "application/json" }, signal: controller.signal })
      .then(async (response) => {
        const payload = (await response.json()) as DirectoryResponse;
        if (!response.ok) throw new Error(payload.error || "No se pudieron cargar los comercios.");
        setStores(Array.isArray(payload.stores) ? payload.stores : []);
      })
      .catch((cause: unknown) => {
        if (cause instanceof DOMException && cause.name === "AbortError") return;
        setError(cause instanceof Error ? cause.message : "No se pudo conectar con WhatsShop.");
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [search, retry]);

  useEffect(() => {
    const onPopState = () => setSelectedSlug(new URLSearchParams(window.location.search).get("store") || "");
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  const visibleStores = useMemo(() => category === "todos" ? stores : stores.filter((store) => store.category === category), [stores, category]);
  const categories = useMemo(() => ["todos", ...Array.from(new Set(stores.map((store) => store.category).filter(Boolean)))], [stores, category]);
  const selectedStore = stores.find((store) => store.slug === selectedSlug);

  const openStore = (slug: string) => {
    const url = new URL(window.location.href);
    url.searchParams.set("store", slug);
    window.history.pushState({}, "", url);
    setSelectedSlug(slug);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };
  const backToStores = () => {
    const url = new URL(window.location.href);
    url.searchParams.delete("store");
    window.history.pushState({}, "", url);
    setSelectedSlug("");
  };

  return (
    <main className={`ober-delivery-page${selectedSlug ? " ober-delivery-page--embedded" : ""}`}>
      <header className="ober-delivery-header">
        <button type="button" className="ober-delivery-back" onClick={selectedSlug ? backToStores : () => window.location.assign("/")} aria-label={selectedSlug ? "Volver a tiendas" : "Volver a Ober"}>←</button>
        <div className="ober-delivery-brand"><span className="ober-delivery-mark">O</span><span>Ober <b>Delivery</b></span></div>
        <span className="ober-delivery-live"><i /> {selectedSlug ? "Catálogo" : "Comercios"}</span>
      </header>

      {!selectedSlug ? (
        <>
          <section className="ober-delivery-intro">
            <p className="ober-delivery-kicker">COMPRA LOCAL · RECIBE EN TU PUERTA</p>
            <h1>Todo lo que buscas,<br /><em>en un solo lugar.</em></h1>
            <p>Explora tiendas disponibles y descubre productos de comercios cercanos.</p>
            <label className="ober-delivery-search"><span aria-hidden="true">⌕</span><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Buscar una tienda..." aria-label="Buscar una tienda" />{search && <button type="button" onClick={() => setSearch("")} aria-label="Limpiar búsqueda">×</button>}</label>
          </section>
          <section className="ober-delivery-results" aria-live="polite">
            <div className="ober-delivery-section-head"><div><p>DIRECTORIO</p><h2>Tiendas disponibles</h2></div><span>{loading ? "Cargando…" : visibleStores.length + (visibleStores.length === 1 ? " tienda" : " tiendas")}</span></div>
            {categories.length > 1 && <nav className="ober-delivery-categories" aria-label="Categorías de tiendas">{categories.map((item) => <button key={item} type="button" className={category === item ? "active" : ""} onClick={() => setCategory(item)}>{item === "todos" ? "Todas" : item}</button>)}</nav>}
            {error && <div className="ober-delivery-message" role="alert"><strong>No pudimos cargar las tiendas.</strong><span>{error}</span><button type="button" onClick={() => setRetry((value) => value + 1)}>Reintentar</button></div>}
            {!loading && !error && visibleStores.length === 0 && <div className="ober-delivery-empty"><span>⌂</span><strong>No encontramos tiendas</strong><p>Prueba con otro nombre o revisa más tarde.</p></div>}
            <div className="ober-delivery-store-grid">{visibleStores.map((store) => (
              <button type="button" className="ober-delivery-store ober-delivery-store-button" key={store.id} onClick={() => openStore(store.slug)}>
                <div className="ober-delivery-store-logo">{store.logoUrl ? <img src={store.logoUrl} alt={`Logo de ${store.name}`} loading="lazy" /> : <span>{store.name.slice(0, 1).toUpperCase()}</span>}</div>
                <div className="ober-delivery-store-copy"><span className="ober-delivery-store-category">{store.category || "Tienda"}</span><h3>{store.name}</h3>{store.tagline && <p>{store.tagline}</p>}{store.city && <small>⌖ {store.city}</small>}</div>
                <span className="ober-delivery-store-status">Disponible</span>
              </button>
            ))}</div>
            <p className="ober-delivery-powered">Comercios de <strong>WhatsShop</strong>, integrados en Ober.</p>
          </section>
        </>
      ) : (
        <section className="ober-delivery-catalog-frame">
          <iframe
            key={selectedSlug}
            title={`Catálogo de ${selectedStore?.name || "la tienda"} en WhatsShop`}
            src={`https://whatsshop.app/tienda/${encodeURIComponent(selectedSlug)}?delivery=ober&embed=ober`}
            allow="geolocation; clipboard-read; clipboard-write"
            loading="eager"
            referrerPolicy="strict-origin-when-cross-origin"
            className="ober-delivery-catalog-iframe"
          />
        </section>
      )}
    </main>
  );
}

export default OberDeliveryMarketplace;
