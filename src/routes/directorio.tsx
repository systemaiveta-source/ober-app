import { useEffect, useMemo, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";

const API_BASE = "https://uozukxwezkqpfhjlzwjz.supabase.co/functions/v1";
const DIRECTORY_URL = `${API_BASE}/ober-marketplace-directory`;

type MarketplaceStore = { id: string; name: string; slug: string; category: string; tagline: string; description?: string; logoUrl: string; city: string; region?: string; countryCode: string; address?: string; latitude?: number | null; longitude?: number | null; phone?: string; whatsappNumber?: string; googleMapsUrl?: string; hasStore?: boolean; source?: string };
type DirectoryResponse = { stores?: MarketplaceStore[]; error?: string };

export const Route = createFileRoute("/directorio")({
  head: () => ({ meta: [
    { title: "Ober · Directorio de comercios" },
    { name: "description", content: "Encuentra comercios afiliados, consulta sus direcciones y contáctalos o solicita recogida con Ober." },
  ] }),
  component: OberBusinessDirectory,
});

function OberBusinessDirectory() {
  const [stores, setStores] = useState<MarketplaceStore[]>([]);
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("todos");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [selectedSlug, setSelectedSlug] = useState(() => typeof window === "undefined" ? "" : new URLSearchParams(window.location.search).get("store") || "");
  const [selectedDirectoryId, setSelectedDirectoryId] = useState(() => typeof window === "undefined" ? "" : new URLSearchParams(window.location.search).get("business") || "");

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
    const onPopState = () => { const params = new URLSearchParams(window.location.search); setSelectedSlug(params.get("store") || ""); setSelectedDirectoryId(params.get("business") || ""); };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  const visibleStores = useMemo(() => category === "todos" ? stores : stores.filter((store) => store.category === category), [stores, category]);
  const categories = useMemo(() => ["todos", ...Array.from(new Set(stores.map((store) => store.category).filter(Boolean)))], [stores]);
  const selectedStore = stores.find((store) => store.slug === selectedSlug);
  const selectedDirectoryEntry = stores.find((store) => store.id === selectedDirectoryId);
  const requestPickupWithOber = (business: MarketplaceStore) => {
    const address = [business.address, business.city, business.region].filter(Boolean).join(", ");
    const pickupLabel = address ? `${business.name} · ${address}` : business.name;
    const pickupInstructions = [business.phone ? `Contacto del comercio: ${business.phone}` : "", business.whatsappNumber ? `WhatsApp del comercio: ${business.whatsappNumber}` : ""].filter(Boolean).join(". ");
    const params = new URLSearchParams({ service: "parcel", pickup: pickupLabel });
    if (pickupInstructions) params.set("pickup_instructions", pickupInstructions);
    if (business.latitude != null && business.longitude != null) {
      params.set("pickup_lat", String(business.latitude));
      params.set("pickup_lon", String(business.longitude));
    }
    window.location.assign("/?" + params.toString());
  };

  const openStore = (slug: string) => {
    const url = new URL(window.location.href);
    url.searchParams.delete("business");
    url.searchParams.set("store", slug);
    window.history.pushState({}, "", url);
    setSelectedSlug(slug);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };
  const openDirectoryEntry = (id: string) => {
    const url = new URL(window.location.href);
    url.searchParams.delete("store");
    url.searchParams.set("business", id);
    window.history.pushState({}, "", url);
    setSelectedSlug("");
    setSelectedDirectoryId(id);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };
  const backToStores = () => {
    const url = new URL(window.location.href);
    url.searchParams.delete("store");
    url.searchParams.delete("business");
    window.history.pushState({}, "", url);
    setSelectedSlug("");
    setSelectedDirectoryId("");
  };

  return (
    <main className={`ober-delivery-page${selectedSlug || selectedDirectoryId ? " ober-delivery-page--embedded" : ""}`}>
      <header className="ober-delivery-header">
        <button type="button" className="ober-delivery-back" onClick={selectedSlug || selectedDirectoryId ? backToStores : () => window.location.assign("/")} aria-label={selectedSlug || selectedDirectoryId ? "Volver al directorio" : "Volver a Ober"}>←</button>
        <div className="ober-delivery-brand"><span className="ober-delivery-mark">O</span><span>Ober <b>Directorio</b></span></div>
        <span className="ober-delivery-live"><i /> {selectedSlug ? "Catálogo" : selectedDirectoryId ? "Comercio" : "Directorio"}</span>
      </header>

      {!selectedSlug && !selectedDirectoryId ? (
        <>
          <section className="ober-delivery-intro">
            <p className="ober-delivery-kicker">DIRECTORIO NACIONAL DE COMERCIOS</p>
            <h1>Encuentra comercios,<br /><em>contacta directamente.</em></h1>
            <p>Consulta direcciones, ubicación y datos de contacto de los comercios afiliados. Para solicitar un envío o recogida, utiliza Ober Envíos.</p>
            <label className="ober-delivery-search"><span aria-hidden="true">⌕</span><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Buscar comercios por nombre o categoría..." aria-label="Buscar en el directorio" />{search && <button type="button" onClick={() => setSearch("")} aria-label="Limpiar búsqueda">×</button>}</label>
          </section>
          <section className="ober-delivery-results" aria-live="polite">
            <div className="ober-delivery-section-head"><div><p>DIRECTORIO</p><h2>Comercios registrados</h2></div><span>{loading ? "Cargando…" : visibleStores.length + (visibleStores.length === 1 ? " tienda" : " comercios")}</span></div>
            {categories.length > 1 && <nav className="ober-delivery-categories" aria-label="Categorías de tiendas">{categories.map((item) => <button key={item} type="button" className={category === item ? "active" : ""} onClick={() => setCategory(item)}>{item === "todos" ? "Todas" : item}</button>)}</nav>}
            {error && <div className="ober-delivery-message" role="alert"><strong>No pudimos cargar las tiendas.</strong><span>{error}</span><button type="button" onClick={() => setRetry((value) => value + 1)}>Reintentar</button></div>}
            {!loading && !error && visibleStores.length === 0 && <div className="ober-delivery-empty"><span>⌂</span><strong>No encontramos tiendas</strong><p>Prueba con otro nombre o revisa más tarde.</p></div>}
            <div className="ober-delivery-store-grid">{visibleStores.map((store) => (
              <button type="button" className="ober-delivery-store ober-delivery-store-button" key={store.id} onClick={() => openDirectoryEntry(store.id)}>
                <div className="ober-delivery-store-logo">{store.logoUrl ? <img src={store.logoUrl} alt={`Logo de ${store.name}`} loading="lazy" /> : <span>{store.name.slice(0, 1).toUpperCase()}</span>}</div>
                <div className="ober-delivery-store-copy"><span className="ober-delivery-store-category">{store.category || "Comercio"}</span><h3>{store.name}</h3>{(store.tagline || store.description) && <p>{store.tagline || store.description}</p>}{store.city && <small>⌖ {store.city}{store.region ? `, ${store.region}` : ""}</small>}</div>
                <span className="ober-delivery-store-status">Ver comercio</span>
              </button>
            ))}</div>
            <p className="ober-delivery-powered">Directorio de comercios · Ober</p>
          </section>
        </>
      ) : selectedDirectoryId ? (
        selectedDirectoryEntry ? <section className="ober-delivery-results"><button type="button" className="ober-delivery-back" onClick={backToStores}>← Volver al directorio</button><article className="ober-delivery-store" style={{ cursor: "default" }}><div className="ober-delivery-store-logo">{selectedDirectoryEntry.logoUrl ? <img src={selectedDirectoryEntry.logoUrl} alt={`Logo de ${selectedDirectoryEntry.name}`} /> : <span>{selectedDirectoryEntry.name.slice(0,1).toUpperCase()}</span>}</div><div className="ober-delivery-store-copy"><span className="ober-delivery-store-category">Comercio afiliado al directorio</span><h2>{selectedDirectoryEntry.name}</h2><p>{selectedDirectoryEntry.description || selectedDirectoryEntry.category}</p><small>{selectedDirectoryEntry.address}{selectedDirectoryEntry.city ? `, ${selectedDirectoryEntry.city}` : ""}{selectedDirectoryEntry.region ? `, ${selectedDirectoryEntry.region}` : ""}</small></div></article><div className="ober-delivery-categories">{(selectedDirectoryEntry.googleMapsUrl || (selectedDirectoryEntry.latitude != null && selectedDirectoryEntry.longitude != null) || selectedDirectoryEntry.address) && <a className="ober-delivery-store-status" href={selectedDirectoryEntry.googleMapsUrl || (selectedDirectoryEntry.latitude != null && selectedDirectoryEntry.longitude != null ? `https://www.google.com/maps/search/?api=1&query=${selectedDirectoryEntry.latitude},${selectedDirectoryEntry.longitude}` : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(selectedDirectoryEntry.address + ", " + selectedDirectoryEntry.city)}`)} target="_blank" rel="noreferrer">Ver ubicación en Google Maps</a>}{selectedDirectoryEntry.whatsappNumber && <a className="ober-delivery-store-status" href={`https://wa.me/${selectedDirectoryEntry.whatsappNumber.replace(/\D/g, "")}`} target="_blank" rel="noreferrer">Contactar por WhatsApp</a>}{selectedDirectoryEntry.phone && <a className="ober-delivery-store-status" href={`tel:${selectedDirectoryEntry.phone}`}>Llamar al comercio</a>}<button type="button" className="ober-delivery-store-status" onClick={() => requestPickupWithOber(selectedDirectoryEntry)}>Solicitar recogida con Ober</button></div></section> : <section className="ober-delivery-empty"><strong>Este comercio ya no está disponible.</strong><button type="button" onClick={backToStores}>Volver al directorio</button></section>
      )}
    </main>
  );
}
