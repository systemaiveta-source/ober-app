import { useEffect, useMemo, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";

const DIRECTORY_URL = "https://uozukxwezkqpfhjlzwjz.supabase.co/functions/v1/ober-marketplace-directory";

type MarketplaceStore = {
  id: string;
  name: string;
  slug: string;
  category: string;
  tagline: string;
  logoUrl: string;
  city: string;
  countryCode: string;
};

type DirectoryResponse = { stores?: MarketplaceStore[]; error?: string };

export const Route = createFileRoute("/delivery")({
  head: () => ({
    meta: [
      { title: "Ober Delivery · Comercios" },
      { name: "description", content: "Explora comercios disponibles en Ober Delivery." },
    ],
  }),
  component: OberDeliveryMarketplace,
});

function OberDeliveryMarketplace() {
  const [stores, setStores] = useState<MarketplaceStore[]>([]);
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("todos");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError("");
    const params = new URLSearchParams({ limit: "100" });
    if (search.trim()) params.set("q", search.trim());
    fetch(`${DIRECTORY_URL}?${params.toString()}`, {
      method: "GET",
      headers: { Accept: "application/json" },
      signal: controller.signal,
    })
      .then(async (response) => {
        const payload = (await response.json()) as DirectoryResponse;
        if (!response.ok) throw new Error(payload.error || "No se pudieron cargar los comercios.");
        setStores(Array.isArray(payload.stores) ? payload.stores : []);
      })
      .catch((cause: unknown) => {
        if (cause instanceof DOMException && cause.name === "AbortError") return;
        setError(cause instanceof Error ? cause.message : "No se pudo conectar con WhatsShop.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [search, retry]);

  const visibleStores = useMemo(() => category === "todos" ? stores : stores.filter((store) => store.category === category), [stores, category]);

  const categories = useMemo(
    () => ["todos", ...Array.from(new Set(stores.map((store) => store.category).filter(Boolean)))],
    [stores],
  );

  return (
    <main className="ober-delivery-page">
      <header className="ober-delivery-header">
        <Link to="/" className="ober-delivery-back" aria-label="Volver a Ober">←</Link>
        <div className="ober-delivery-brand"><span className="ober-delivery-mark">O</span><span>Ober <b>Delivery</b></span></div>
        <span className="ober-delivery-live"><i /> Comercios</span>
      </header>

      <section className="ober-delivery-intro">
        <p className="ober-delivery-kicker">COMPRA LOCAL · RECIBE EN TU PUERTA</p>
        <h1>Todo lo que buscas,<br /><em>en un solo lugar.</em></h1>
        <p>Explora tiendas disponibles y descubre productos de comercios cercanos.</p>
        <label className="ober-delivery-search">
          <span aria-hidden="true">⌕</span>
          <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Buscar una tienda..." aria-label="Buscar una tienda" />
          {search && <button type="button" onClick={() => setSearch("")} aria-label="Limpiar búsqueda">×</button>}
        </label>
      </section>

      <section className="ober-delivery-results" aria-live="polite">
        <div className="ober-delivery-section-head">
          <div><p>DIRECTORIO</p><h2>Tiendas disponibles</h2></div>
          <span>{loading ? "Cargando…" : visibleStores.length + (visibleStores.length === 1 ? " tienda" : " tiendas")}</span>
        </div>
        {categories.length > 1 && (
          <nav className="ober-delivery-categories" aria-label="Categorías de tiendas">
            {categories.map((item) => (
              <button key={item} type="button" className={category === item ? "active" : ""} onClick={() => setCategory(item)}>
                {item === "todos" ? "Todas" : item}
              </button>
            ))}
          </nav>
        )}
        {error && <div className="ober-delivery-message" role="alert"><strong>No pudimos cargar las tiendas.</strong><span>{error}</span><button type="button" onClick={() => { setRetry((value) => value + 1); }}>Reintentar</button></div>}
        {!loading && !error && visibleStores.length === 0 && (
          <div className="ober-delivery-empty"><span>⌂</span><strong>No encontramos tiendas</strong><p>Prueba con otro nombre o revisa más tarde.</p></div>
        )}
        <div className="ober-delivery-store-grid">
          {visibleStores.map((store) => (
            <article className="ober-delivery-store" key={store.id}>
              <div className="ober-delivery-store-logo">
                {store.logoUrl ? <img src={store.logoUrl} alt={`Logo de ${store.name}`} loading="lazy" /> : <span>{store.name.slice(0, 1).toUpperCase()}</span>}
              </div>
              <div className="ober-delivery-store-copy">
                <span className="ober-delivery-store-category">{store.category || "Tienda"}</span>
                <h3>{store.name}</h3>
                {store.tagline && <p>{store.tagline}</p>}
                {store.city && <small>⌖ {store.city}</small>}
              </div>
              <span className="ober-delivery-store-status">Disponible</span>
            </article>
          ))}
        </div>
        <p className="ober-delivery-powered">Comercios de <strong>WhatsShop</strong>, integrados en Ober.</p>
      </section>
    </main>
  );
}

export default OberDeliveryMarketplace;
