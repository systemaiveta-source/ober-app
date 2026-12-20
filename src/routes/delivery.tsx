import { useEffect, useMemo, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";

const API_BASE = "https://uozukxwezkqpfhjlzwjz.supabase.co/functions/v1";
const DIRECTORY_URL = `${API_BASE}/ober-marketplace-directory`;
const CATALOG_URL = `${API_BASE}/ober-public-storefront-catalog`;

type MarketplaceStore = { id: string; name: string; slug: string; category: string; tagline: string; logoUrl: string; city: string; countryCode: string };
type DirectoryResponse = { stores?: MarketplaceStore[]; error?: string };
type StoreProduct = { id: string; name: string; category: string; price: number; compareAtPrice: number; description: string; imageUrl: string; galleryUrls: string[]; variants: string[]; stockStatus: string; stockQuantity: number | null; featured: boolean };
type Storefront = {
  store: MarketplaceStore;
  settings: { storyTitle: string; storyBody: string; locationLine: string; hoursLine: string; currency: string; showPrices: boolean; showOutOfStock: boolean; deliveryNote: string; orderGreeting: string; heroImageUrl: string; checkoutPaymentEnabled: boolean; checkoutPaymentMethods: Array<{id:string;name:string;type?:string;instructions?:string;requiresProof?:boolean}>; checkoutShippingEnabled: boolean; checkoutShippingMethods: Array<{id:string;name:string;description:string;price:number;enabled:boolean}> };
  categories: Array<{id:string;name:string;sortOrder:number}>;
  products: StoreProduct[];
};
type CatalogResponse = Storefront & { error?: string };
type CartLine = { product: StoreProduct; quantity: number; variant: string };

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
  const [catalog, setCatalog] = useState<Storefront | null>(null);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [catalogError, setCatalogError] = useState("");
  const [cart, setCart] = useState<CartLine[]>([]);
  const [cartOpen, setCartOpen] = useState(false);
  const [productCategory, setProductCategory] = useState("todos");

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

  useEffect(() => {
    if (!selectedSlug) { setCatalog(null); setCart([]); return; }
    const controller = new AbortController();
    setCatalogLoading(true);
    setCatalogError("");
    fetch(`${CATALOG_URL}?slug=${encodeURIComponent(selectedSlug)}`, { headers: { Accept: "application/json" }, signal: controller.signal })
      .then(async (response) => {
        const payload = (await response.json()) as CatalogResponse;
        if (!response.ok) throw new Error(payload.error || "No se pudo abrir el catálogo.");
        setCatalog(payload);
        setProductCategory("todos");
      })
      .catch((cause: unknown) => {
        if (cause instanceof DOMException && cause.name === "AbortError") return;
        setCatalogError(cause instanceof Error ? cause.message : "No se pudo cargar el catálogo.");
      })
      .finally(() => { if (!controller.signal.aborted) setCatalogLoading(false); });
    return () => controller.abort();
  }, [selectedSlug]);

  const visibleStores = useMemo(() => category === "todos" ? stores : stores.filter((store) => store.category === category), [stores, category]);
  const categories = useMemo(() => ["todos", ...Array.from(new Set(stores.map((store) => store.category).filter(Boolean)))], [stores]);
  const visibleProducts = useMemo(() => !catalog ? [] : productCategory === "todos" ? catalog.products : catalog.products.filter((product) => product.category === productCategory), [catalog, productCategory]);
  const cartCount = cart.reduce((sum, line) => sum + line.quantity, 0);
  const cartTotal = cart.reduce((sum, line) => sum + line.product.price * line.quantity, 0);
  const money = (value: number, currency = catalog?.settings.currency || "NIO") => new Intl.NumberFormat("es-NI", { style: "currency", currency, maximumFractionDigits: 2 }).format(value);

  const openStore = (slug: string) => {
    const url = new URL(window.location.href);
    url.searchParams.set("store", slug);
    window.history.pushState({}, "", url);
    setSelectedSlug(slug);
    setCart([]);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };
  const backToStores = () => {
    const url = new URL(window.location.href);
    url.searchParams.delete("store");
    window.history.pushState({}, "", url);
    setSelectedSlug("");
    setCatalog(null);
    setCart([]);
  };
  const addProduct = (product: StoreProduct) => {
    setCart((current) => {
      const existing = current.find((line) => line.product.id === product.id);
      return existing
        ? current.map((line) => line.product.id === product.id ? { ...line, quantity: line.quantity + 1 } : line)
        : [...current, { product, quantity: 1, variant: product.variants?.[0] || "Estándar" }];
    });
    setCartOpen(true);
  };
  const changeQuantity = (productId: string, delta: number) => {
    setCart((current) => current.map((line) => line.product.id === productId ? { ...line, quantity: line.quantity + delta } : line).filter((line) => line.quantity > 0));
  };

  return (
    <main className="ober-delivery-page">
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
        <section className="ober-delivery-catalog">
          {catalogLoading && <div className="ober-delivery-empty"><strong>Cargando catálogo…</strong><p>Estamos preparando los productos de esta tienda.</p></div>}
          {catalogError && <div className="ober-delivery-message" role="alert"><strong>No se pudo abrir la tienda.</strong><span>{catalogError}</span><button type="button" onClick={backToStores}>Volver a comercios</button></div>}
          {catalog && (
            <>
              <div className="ober-delivery-store-hero">
                <div className="ober-delivery-store-logo">{catalog.store.logoUrl ? <img src={catalog.store.logoUrl} alt={`Logo de ${catalog.store.name}`} /> : <span>{catalog.store.name.slice(0,1).toUpperCase()}</span>}</div>
                <div><span className="ober-delivery-store-category">{catalog.store.category}</span><h1>{catalog.store.name}</h1><p>{catalog.settings.storyTitle || catalog.store.tagline || catalog.settings.storyBody}</p>{catalog.settings.hoursLine && <small>{catalog.settings.hoursLine}</small>}</div>
              </div>
              {catalog.settings.heroImageUrl && <img className="ober-delivery-hero-image" src={catalog.settings.heroImageUrl} alt="" />}
              <div className="ober-delivery-section-head"><div><p>CATÁLOGO</p><h2>Productos de la tienda</h2></div><span>{catalog.products.length} productos</span></div>
              {catalog.categories.length > 0 && <nav className="ober-delivery-categories" aria-label="Categorías de productos"><button type="button" className={productCategory === "todos" ? "active" : ""} onClick={() => setProductCategory("todos")}>Todos</button>{catalog.categories.map((item) => <button key={item.id} type="button" className={productCategory === item.name ? "active" : ""} onClick={() => setProductCategory(item.name)}>{item.name}</button>)}</nav>}
              <div className="ober-delivery-product-grid">{visibleProducts.map((product) => (
                <article className="ober-delivery-product" key={product.id}>
                  <div className="ober-delivery-product-image">{product.imageUrl ? <img src={product.imageUrl} alt={product.name} loading="lazy" /> : <span>▧</span>}{product.featured && <b>Destacado</b>}</div>
                  <div className="ober-delivery-product-info"><h3>{product.name}</h3>{product.description && <p>{product.description}</p>}{catalog.settings.showPrices && <strong>{money(product.price)}</strong>}{product.variants?.length > 0 && <small>{product.variants.join(" · ")}</small>}<button type="button" onClick={() => addProduct(product)}>Agregar al carrito</button></div>
                </article>
              ))}</div>
              {cartCount > 0 && <button type="button" className="ober-delivery-cart-fab" onClick={() => setCartOpen(true)}>Ver carrito · {cartCount} · {money(cartTotal)}</button>}
              {cartOpen && <div className="ober-delivery-cart-backdrop" role="presentation" onClick={() => setCartOpen(false)}><section className="ober-delivery-cart" role="dialog" aria-modal="true" aria-label="Tu carrito" onClick={(event) => event.stopPropagation()}><div className="ober-delivery-cart-head"><div><span>Ober Delivery</span><h2>Tu carrito</h2></div><button type="button" onClick={() => setCartOpen(false)} aria-label="Cerrar carrito">×</button></div>{cart.map((line) => <div className="ober-delivery-cart-line" key={line.product.id}><div><strong>{line.product.name}</strong><small>{money(line.product.price)} c/u</small></div><div className="ober-delivery-quantity"><button type="button" onClick={() => changeQuantity(line.product.id,-1)}>−</button><b>{line.quantity}</b><button type="button" onClick={() => changeQuantity(line.product.id,1)}>+</button></div></div>)}<div className="ober-delivery-cart-total"><span>Subtotal</span><strong>{money(cartTotal)}</strong></div><p className="ober-delivery-cart-note">El siguiente paso será completar tus datos, método de pago y entrega.</p><button type="button" className="ober-delivery-cart-continue" onClick={() => setCartOpen(false)}>Seguir explorando</button></section></div>}
            </>
          )}
        </section>
      )}
    </main>
  );
}

export default OberDeliveryMarketplace;
