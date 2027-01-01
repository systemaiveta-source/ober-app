import { useEffect, useMemo, useRef, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { LiveMap, type MapLocation } from "../components/LiveMap";
import { OberEatsLogo } from "../components/OberEatsLogo";
import { loadMarketContext } from "../lib/ride";

const API_BASE = "https://uozukxwezkqpfhjlzwjz.supabase.co/functions/v1";
const DIRECTORY_URL = `${API_BASE}/ober-marketplace-directory`;
const WHATSShop_SUPABASE_URL = "https://uozukxwezkqpfhjlzwjz.supabase.co";
const WHATSShop_PUBLISHABLE_KEY = "sb_publishable_HMSqQOlYtofYn2LRufUrbw_iYlnrVMO";
const WHATSShop_TRACKING_URL = `${WHATSShop_SUPABASE_URL}/functions/v1/get-ober-order-tracking`;
const TRACKING_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const TRACKING_STORE_ID = /^[a-zA-Z0-9_-]{1,120}$/;

type MarketplaceStore = { id: string; name: string; slug: string; category: string; tagline: string; description?: string; logoUrl: string; city: string; region?: string; countryCode: string; address?: string; latitude?: number | null; longitude?: number | null; distanceKm?: number | null; phone?: string; whatsappNumber?: string; googleMapsUrl?: string; hasStore?: boolean; source?: string };
type DirectoryResponse = { stores?: MarketplaceStore[]; error?: string };

export const Route = createFileRoute("/delivery")({
  head: () => ({ meta: [
    { title: "Ober Eats · Comercios y entregas" },
    { name: "description", content: "Explora comercios y productos disponibles en Ober Eats." },
    { property: "og:title", content: "Ober Eats · Comercios y entregas" },
    { property: "og:description", content: "Explora comercios y productos disponibles en Ober Eats." },
    { property: "og:type", content: "website" },
    { name: "twitter:card", content: "summary" },
  ], links: [{ rel: "icon", href: "/ober-eats-icon.svg", type: "image/svg+xml" }] }),
  component: OberDeliveryMarketplace,
});

function OberDeliveryMarketplace() {
  const [stores, setStores] = useState<MarketplaceStore[]>([]);
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("todos");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [marketCountry, setMarketCountry] = useState("");
  const [marketCallingCode, setMarketCallingCode] = useState("");
  const [coordinates, setCoordinates] = useState<{ latitude: number; longitude: number } | null>(null);
  const [locationError, setLocationError] = useState("");
  const requestNearbyLocation = () => {
    if (!navigator.geolocation) {
      setLocationError("No pudimos acceder al GPS. Mostraremos las tiendas activas del país; activa la ubicación para priorizar las más cercanas.");
      return;
    }
    setLocationError("");
    setLoading(true);
    navigator.geolocation.getCurrentPosition(
      (position) => {
        setCoordinates({ latitude: position.coords.latitude, longitude: position.coords.longitude });
        setLocationError("");
      },
      (cause) => {
        setCoordinates(null);
        setLoading(false);
        setLocationError(cause.code === cause.PERMISSION_DENIED
          ? "Mostramos las tiendas activas de tu país. Activa la ubicación si quieres priorizar las más cercanas."
          : "No pudimos obtener tu GPS. Mostramos las tiendas activas de tu país mientras tanto.");
      },
      { enableHighAccuracy: false, timeout: 12000, maximumAge: 60000 },
    );
  };
  const [trackingCode, setTrackingCode] = useState(() => typeof window === "undefined" ? "" : new URLSearchParams(window.location.search).get("tracking_code") || "");
  const [trackingStoreId, setTrackingStoreId] = useState(() => typeof window === "undefined" ? "" : new URLSearchParams(window.location.search).get("store_id") || "");
  const [selectedSlug, setSelectedSlug] = useState(() => typeof window === "undefined" ? "" : new URLSearchParams(window.location.search).get("store") || "");
  const [selectedDirectoryId, setSelectedDirectoryId] = useState(() => typeof window === "undefined" ? "" : new URLSearchParams(window.location.search).get("business") || "");

  useEffect(() => {
    let active = true;
    loadMarketContext().then((context) => {
      if (!active) return;
      if (!context.detected || !context.country_code || !context.market_enabled) {
        setMarketCountry("");
        setLoading(false);
        setLocationError("Ober Eats todavía no está habilitado en el país detectado.");
        return;
      }
      const callingCode = String(context.country?.phone_calling_code || "").trim();
      if (!/^\+[0-9]{1,4}$/.test(callingCode)) {
        setLoading(false);
        setLocationError("No pudimos verificar el código telefónico del país para filtrar las tiendas.");
        return;
      }
      setMarketCountry(context.country_code);
      setMarketCallingCode(callingCode);
    }).catch(() => {
      if (!active) return;
      setLoading(false);
      setLocationError("No pudimos detectar el país de operación. Inténtalo de nuevo más tarde.");
    });
    return () => { active = false; };
  }, []);

  useEffect(() => { requestNearbyLocation(); }, []);

  useEffect(() => {
    if (!marketCountry) return;
    const controller = new AbortController();
    setLoading(true);
    setError("");
    const params = new URLSearchParams({
      limit: "100",
      scope: "stores_only",
      country: marketCountry,
      country_calling_code: marketCallingCode,
    });
    // GPS is an optional proximity enhancement, never a prerequisite for
    // discovering active WhatsShop storefronts in the selected country.
    if (coordinates) {
      params.set("lat", String(coordinates.latitude));
      params.set("lon", String(coordinates.longitude));
      params.set("radius_km", "25");
    }
    if (search.trim()) params.set("q", search.trim());
    fetch(`${DIRECTORY_URL}?${params.toString()}`, { headers: { Accept: "application/json" }, signal: controller.signal })
      .then(async (response) => {
        const payload = (await response.json()) as DirectoryResponse;
        if (!response.ok) throw new Error(payload.error || "No se pudieron cargar las tiendas cercanas.");
        // Ober Eats must list actual WhatsShop storefronts only. Directory-only
        // WhatsShop Go profiles must never appear as orderable stores.
        setStores(Array.isArray(payload.stores)
          ? payload.stores.filter((store) => store.hasStore === true && store.source === "whatsshop")
          : []);
      })
      .catch((cause: unknown) => {
        if (cause instanceof DOMException && cause.name === "AbortError") return;
        setError(cause instanceof Error ? cause.message : "No se pudo conectar con WhatsShop.");
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [marketCountry, marketCallingCode, coordinates, search, retry]);

  useEffect(() => {
    const onPopState = () => { const params = new URLSearchParams(window.location.search); setSelectedSlug(params.get("store") || ""); setSelectedDirectoryId(params.get("business") || ""); };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  useEffect(() => {
    const receiveWhatsShopTracking = (event: MessageEvent) => {
      if (event.origin !== "https://whatsshop.app" && event.origin !== "https://www.whatsshop.app") return;
      const message = event.data as { type?: string; tracking_code?: string; store_id?: string } | null;
      if (message?.type !== "WHATSShop_OBER_DELIVERY_TRACKING") return;
      const code = String(message.tracking_code || "");
      const storeId = String(message.store_id || "");
      if (!TRACKING_UUID.test(code) || !TRACKING_STORE_ID.test(storeId)) return;
      const url = new URL(window.location.href);
      url.searchParams.delete("store");
      url.searchParams.set("tracking_code", code);
      url.searchParams.set("store_id", storeId);
      window.history.pushState({}, "", url);
      setSelectedSlug("");
      setTrackingCode(code);
      setTrackingStoreId(storeId);
    };
    const syncTrackingFromUrl = () => {
      const params = new URLSearchParams(window.location.search);
      setTrackingCode(params.get("tracking_code") || "");
      setTrackingStoreId(params.get("store_id") || "");
    };
    window.addEventListener("message", receiveWhatsShopTracking);
    window.addEventListener("popstate", syncTrackingFromUrl);
    return () => {
      window.removeEventListener("message", receiveWhatsShopTracking);
      window.removeEventListener("popstate", syncTrackingFromUrl);
    };
  }, []);

  const visibleStores = useMemo(() => category === "todos" ? stores : stores.filter((store) => store.category === category), [stores, category]);
  const categories = useMemo(() => ["todos", ...Array.from(new Set(stores.map((store) => store.category).filter(Boolean)))], [stores]);
  const selectedStore = stores.find((store) => store.slug === selectedSlug);
  const selectedDirectoryEntry = stores.find((store) => store.id === selectedDirectoryId && store.hasStore === false);
  const requestPickupWithOber = (business: MarketplaceStore) => {
    const address = [business.address, business.city, business.region].filter(Boolean).join(", ");
    const params = new URLSearchParams({ service: "parcel", pickup: address || business.name });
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

  if (trackingCode && trackingStoreId) {
    return <OberExternalDeliveryTracking
      trackingCode={trackingCode}
      storeId={trackingStoreId}
      onBack={() => {
        const url = new URL(window.location.href);
        url.searchParams.delete("tracking_code");
        url.searchParams.delete("store_id");
        window.history.pushState({}, "", url);
        setTrackingCode("");
        setTrackingStoreId("");
      }}
    />;
  }

  return (
    <main className={`ober-delivery-page${selectedSlug || selectedDirectoryId ? " ober-delivery-page--embedded" : ""}`}>
      <header className="ober-delivery-header">
        <button type="button" className="ober-delivery-back" onClick={selectedSlug || selectedDirectoryId ? backToStores : () => window.location.assign("/")} aria-label={selectedSlug || selectedDirectoryId ? "Volver al directorio" : "Volver a Ober"}>←</button>
        <div className="ober-delivery-brand"><OberEatsLogo /></div>
        <span className="ober-delivery-live"><i /> {selectedSlug ? "Catálogo" : selectedDirectoryId ? "Comercio" : "Directorio"}</span>
      </header>

      {!selectedSlug && !selectedDirectoryId ? (
        <>
          <section className="ober-delivery-intro">
            <p className="ober-delivery-kicker">COMPRA LOCAL · RECIBE EN TU PUERTA</p>
            <h1>Todo lo que buscas,<br /><em>en un solo lugar.</em></h1>
            <p>Encuentra tiendas activas de WhatsShop en tu país. Si compartes tu ubicación, priorizamos las más cercanas dentro de 25 km.</p>
            <label className="ober-delivery-search"><span aria-hidden="true">⌕</span><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Buscar tiendas o productos..." aria-label="Buscar tiendas cercanas" />{search && <button type="button" onClick={() => setSearch("")} aria-label="Limpiar búsqueda">×</button>}</label>
            {locationError && <div className="ober-delivery-message" role="status"><strong>Tiendas disponibles por país</strong><span>{locationError}</span><button type="button" onClick={requestNearbyLocation}>Activar ubicación</button></div>}
          </section>
          <section className="ober-delivery-results" aria-live="polite">
            <div className="ober-delivery-section-head"><div><p>DIRECTORIO</p><h2>Comercios afiliados</h2></div><span>{loading ? "Cargando…" : visibleStores.length + (visibleStores.length === 1 ? " tienda" : " tiendas")}</span></div>
            {categories.length > 1 && <nav className="ober-delivery-categories" aria-label="Categorías de tiendas">{categories.map((item) => <button key={item} type="button" className={category === item ? "active" : ""} onClick={() => setCategory(item)}>{item === "todos" ? "Todas" : item}</button>)}</nav>}
            {error && <div className="ober-delivery-message" role="alert"><strong>No pudimos cargar las tiendas.</strong><span>{error}</span><button type="button" onClick={() => setRetry((value) => value + 1)}>Reintentar</button></div>}
            {!loading && !error && visibleStores.length === 0 && <div className="ober-delivery-empty"><span>⌂</span><strong>No encontramos tiendas</strong><p>Prueba con otro nombre o revisa más tarde.</p></div>}
            <div className="ober-delivery-store-grid">{visibleStores.map((store) => (
              <button type="button" className="ober-delivery-store ober-delivery-store-button" key={store.id} onClick={() => store.hasStore === false ? openDirectoryEntry(store.id) : openStore(store.slug)}>
                <div className="ober-delivery-store-logo">{store.logoUrl ? <img src={store.logoUrl} alt={`Logo de ${store.name}`} loading="lazy" /> : <span>{store.name.slice(0, 1).toUpperCase()}</span>}</div>
                <div className="ober-delivery-store-copy"><span className="ober-delivery-store-category">{store.category || "Comercio"}</span><h3>{store.name}</h3>{(store.tagline || store.description) && <p>{store.tagline || store.description}</p>}{store.city && <small>⌖ {store.city}{store.region ? `, ${store.region}` : ""}{store.distanceKm != null ? ` · ${store.distanceKm.toFixed(1)} km` : ""}</small>}</div>
                <span className="ober-delivery-store-status">{store.hasStore === false ? "Ver comercio" : "Ver tienda"}</span>
              </button>
            ))}</div>
            <p className="ober-delivery-powered">Tiendas activas de <strong>WhatsShop</strong> · {coordinates ? "Ordenadas por cercanía dentro de 25 km." : "Listado nacional; activa el GPS para priorizar las más cercanas."}</p>
          </section>
        </>
      ) : selectedDirectoryId ? (
        selectedDirectoryEntry ? <section className="ober-delivery-results"><button type="button" className="ober-delivery-back" onClick={backToStores}>← Volver al directorio</button><article className="ober-delivery-store" style={{ cursor: "default" }}><div className="ober-delivery-store-logo">{selectedDirectoryEntry.logoUrl ? <img src={selectedDirectoryEntry.logoUrl} alt={`Logo de ${selectedDirectoryEntry.name}`} /> : <span>{selectedDirectoryEntry.name.slice(0,1).toUpperCase()}</span>}</div><div className="ober-delivery-store-copy"><span className="ober-delivery-store-category">Comercio afiliado al directorio</span><h2>{selectedDirectoryEntry.name}</h2><p>{selectedDirectoryEntry.description || selectedDirectoryEntry.category}</p><small>{selectedDirectoryEntry.address}{selectedDirectoryEntry.city ? `, ${selectedDirectoryEntry.city}` : ""}{selectedDirectoryEntry.region ? `, ${selectedDirectoryEntry.region}` : ""}</small></div></article><div className="ober-delivery-categories">{(selectedDirectoryEntry.googleMapsUrl || (selectedDirectoryEntry.latitude != null && selectedDirectoryEntry.longitude != null) || selectedDirectoryEntry.address) && <a className="ober-delivery-store-status" href={selectedDirectoryEntry.googleMapsUrl || (selectedDirectoryEntry.latitude != null && selectedDirectoryEntry.longitude != null ? `https://www.google.com/maps/search/?api=1&query=${selectedDirectoryEntry.latitude},${selectedDirectoryEntry.longitude}` : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(selectedDirectoryEntry.address + ", " + selectedDirectoryEntry.city)}`)} target="_blank" rel="noreferrer">Ver ubicación en Google Maps</a>}{selectedDirectoryEntry.whatsappNumber && <a className="ober-delivery-store-status" href={`https://wa.me/${selectedDirectoryEntry.whatsappNumber.replace(/\D/g, "")}`} target="_blank" rel="noreferrer">Contactar por WhatsApp</a>}{selectedDirectoryEntry.phone && <a className="ober-delivery-store-status" href={`tel:${selectedDirectoryEntry.phone}`}>Llamar al comercio</a>}<button type="button" className="ober-delivery-store-status" onClick={() => requestPickupWithOber(selectedDirectoryEntry)}>Solicitar recogida con Ober</button></div></section> : <section className="ober-delivery-empty"><strong>Este comercio ya no está disponible.</strong><button type="button" onClick={backToStores}>Volver al directorio</button></section>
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


type OberDeliveryTracking = {
  status: string;
  store_name?: string;
  pickup_address?: string;
  pickup_latitude?: number;
  pickup_longitude?: number;
  delivery_address?: string;
  delivery_latitude?: number;
  delivery_longitude?: number;
  delivery_fee_minor?: number;
  currency_code?: string;
  currency_exponent?: number;
  driver_payment_method?: "cash" | "bank_transfer";
  driver_payment_status?: "due" | "reported_paid" | "confirmed" | "disputed";
  payment_details?: { name?: string | null; account_name?: string | null; account_number?: string | null; instructions?: string | null } | null;
  rating_submitted?: boolean;
  driver?: {
    name: string;
    phone: string | null;
    rating: number | null;
    completed_trips: number;
    profile_photo_url?: string | null;
    vehicle_photo_url?: string | null;
    vehicle_side_photo_url?: string | null;
    vehicle: { type?: string; make?: string; model?: string; year?: number; color?: string; plate?: string } | null;
  } | null;
  location?: { latitude: number; longitude: number; heading_degrees?: number | null; recorded_at: string } | null;
};
type OberTrackingResponse = { delivery?: OberDeliveryTracking | null; error?: string };

function OberExternalDeliveryTracking({ trackingCode, storeId, onBack }: { trackingCode: string; storeId: string; onBack: () => void }) {
  const [delivery, setDelivery] = useState<OberDeliveryTracking | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [actionBusy, setActionBusy] = useState(false);
  const [actionError, setActionError] = useState("");
  const [rating, setRating] = useState(5);
  const [comment, setComment] = useState("");
  const [etaMinutes, setEtaMinutes] = useState<number | null>(null);
  const [etaDistanceKm, setEtaDistanceKm] = useState<number | null>(null);
  const lastEtaQueryAtRef = useRef(0);

  useEffect(() => {
    let active = true;
    let inFlight = false;
    const refresh = async () => {
      if (inFlight) return;
      inFlight = true;
      try {
        const response = await fetch(WHATSShop_TRACKING_URL, {
          method: "POST",
          headers: { "Content-Type": "application/json", apikey: WHATSShop_PUBLISHABLE_KEY, Authorization: "Bearer " + WHATSShop_PUBLISHABLE_KEY },
          body: JSON.stringify({ tracking_code: trackingCode, store_id: storeId }),
          cache: "no-store",
        });
        const result = await response.json().catch(() => ({})) as OberTrackingResponse;
        if (!response.ok) throw new Error(result.error || "No se pudo consultar el seguimiento de Ober.");
        if (!active) return;
        setDelivery(result.delivery ?? null);
        setError("");
        setLoading(false);
      } catch (cause) {
        if (!active) return;
        setError(cause instanceof Error ? cause.message : "No se pudo actualizar el seguimiento.");
        setLoading(false);
      } finally { inFlight = false; }
    };
    void refresh();
    const timer = window.setInterval(() => void refresh(), 5000);
    return () => { active = false; window.clearInterval(timer); };
  }, [trackingCode, storeId]);

  useEffect(() => {
    const location = delivery?.location;
    const lat = Number(delivery?.delivery_latitude);
    const lon = Number(delivery?.delivery_longitude);
    const usePickupLeg = delivery?.status === "accepted" || delivery?.status === "at_pickup";
    const targetLat = usePickupLeg ? Number(delivery?.pickup_latitude) : lat;
    const targetLon = usePickupLeg ? Number(delivery?.pickup_longitude) : lon;
    if (!location || !Number.isFinite(targetLat) || !Number.isFinite(targetLon)) { setEtaMinutes(null); setEtaDistanceKm(null); return; }
    let active = true;
    const loadEta = async () => {
      if (Date.now() - lastEtaQueryAtRef.current < 20000) return;
      lastEtaQueryAtRef.current = Date.now();
      try {
        const url = "https://router.project-osrm.org/route/v1/driving/" + location.longitude + "," + location.latitude + ";" + targetLon + "," + targetLat + "?overview=false";
        const response = await fetch(url, { cache: "no-store" });
        const data = await response.json() as { routes?: Array<{ duration: number; distance: number }> };
        const route = data.routes?.[0];
        if (active && route && Number.isFinite(route.duration) && Number.isFinite(route.distance)) {
          setEtaMinutes(Math.max(1, Math.ceil(route.duration / 60)));
          setEtaDistanceKm(Math.round(route.distance / 100) / 10);
        }
      } catch { if (active) { setEtaMinutes(null); setEtaDistanceKm(null); } }
    };
    void loadEta();
    const timer = window.setInterval(() => void loadEta(), 20000);
    return () => { active = false; window.clearInterval(timer); };
  }, [delivery?.location?.latitude, delivery?.location?.longitude, delivery?.delivery_latitude, delivery?.delivery_longitude, delivery?.pickup_latitude, delivery?.pickup_longitude, delivery?.status]);

  const callCustomerAction = async (action: "report_payment" | "rate") => {
    setActionBusy(true);
    setActionError("");
    try {
      const response = await fetch(WHATSShop_TRACKING_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json", apikey: WHATSShop_PUBLISHABLE_KEY, Authorization: "Bearer " + WHATSShop_PUBLISHABLE_KEY },
        body: JSON.stringify({ tracking_code: trackingCode, store_id: storeId, action, ...(action === "rate" ? { rating, comment: comment.trim() } : {}) }),
      });
      const result = await response.json().catch(() => ({})) as { success?: boolean; error?: string; driver_payment_status?: "due" | "reported_paid" | "confirmed" | "disputed" };
      if (!response.ok || !result.success) throw new Error(result.error || "No se pudo registrar la acción.");
      if (action === "report_payment") setDelivery((current) => current ? { ...current, driver_payment_status: result.driver_payment_status || "reported_paid" } : current);
      else setDelivery((current) => current ? { ...current, rating_submitted: true } : current);
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : "No se pudo completar la acción.");
    } finally { setActionBusy(false); }
  };

  const location = delivery?.location;
  const driverLocation: MapLocation | null = location && Number.isFinite(Number(location.latitude)) && Number.isFinite(Number(location.longitude))
    ? { label: "Tu conductor Ober", latitude: Number(location.latitude), longitude: Number(location.longitude), vehicleType: "delivery" }
    : null;
  const homeDestination: MapLocation | null = delivery && Number.isFinite(Number(delivery.delivery_latitude)) && Number.isFinite(Number(delivery.delivery_longitude))
    ? { label: delivery.delivery_address || "Tu domicilio", latitude: Number(delivery.delivery_latitude), longitude: Number(delivery.delivery_longitude) }
    : null;
  const pickupDestination: MapLocation | null = delivery && Number.isFinite(Number(delivery.pickup_latitude)) && Number.isFinite(Number(delivery.pickup_longitude))
    ? { label: delivery.pickup_address || delivery.store_name || "Comercio", latitude: Number(delivery.pickup_latitude), longitude: Number(delivery.pickup_longitude) }
    : null;
  const destination = delivery?.status === "accepted" || delivery?.status === "at_pickup" ? pickupDestination : homeDestination;
  const statusLabels: Record<string, string> = {
    awaiting_merchant: "Esperando validación de la tienda",
    awaiting_dispatch: "Comprobante aprobado · esperando solicitud de conductor",
    searching: "Buscando conductor de Ober",
    accepted: "Chofer confirmado y asignado", at_pickup: "Chofer llegó a recoger el pedido",
    picked_up: "Pedido recogido", in_transit: "Chofer en camino a tu domicilio", delivered: "Pedido entregado",
    no_driver: "Buscando otro chofer", cancelled: "Entrega cancelada",
  };
  const steps = [["awaiting_merchant", "Comprobante recibido · validación de tienda"], ["awaiting_dispatch", "Comprobante aprobado · esperando conductor"], ["searching", "Buscando conductor"], ["accepted", "Chofer confirmó y aceptó"], ["at_pickup", "Chofer llegó al comercio"], ["picked_up", "Pedido recogido"], ["in_transit", "En camino a tu domicilio"], ["delivered", "Pedido entregado"]];
  const statusIndex = steps.findIndex(([id]) => id === delivery?.status);
  const currency = delivery?.currency_code || "NIO";
  const exponent = Number(delivery?.currency_exponent ?? 2);
  const fee = Number(delivery?.delivery_fee_minor ?? 0) / Math.pow(10, exponent);
  const paymentStatus = delivery?.driver_payment_status || "due";

  return (
    <main style={{ minHeight: "100vh", background: "#f5f7f4", color: "#182018", padding: "18px 14px 40px" }}>
      <div style={{ maxWidth: 820, margin: "0 auto", display: "grid", gap: 14 }}>
        <header style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
          <button type="button" onClick={onBack} aria-label="Volver a Ober Eats" style={{ border: 0, background: "transparent", fontWeight: 700, color: "inherit" }}>←</button>
          <div className="ober-delivery-brand"><OberEatsLogo /></div>
          <span style={{ fontSize: 11, letterSpacing: ".08em", color: "#657165" }}>SEGUIMIENTO DE TU PEDIDO</span>
        </header>
        <section style={{ background: "white", borderRadius: 18, padding: 20, boxShadow: "0 8px 28px #14201412" }}>
          <p style={{ margin: "0 0 6px", color: "#627062", fontSize: 12 }}>Tu compra está en manos de Ober{delivery?.store_name ? " · " + delivery.store_name : ""}</p>
          <h1 style={{ margin: 0, fontSize: 25 }}>{statusLabels[delivery?.status || ""] || (loading ? "Conectando con Ober…" : "Actualizando entrega")}</h1>
          <p style={{ margin: "8px 0 0", color: "#657165", fontSize: 13 }}>{delivery?.status === "awaiting_merchant" ? "Recibimos tu pedido. La tienda está revisando el comprobante." : delivery?.status === "awaiting_dispatch" ? "La tienda aprobó tu comprobante. Estamos esperando que solicite un conductor de Ober." : delivery?.status === "searching" ? "La tienda solicitó un conductor. Ober está buscando quién acepte la entrega." : delivery?.status === "delivered" ? "Tu pedido llegó a tu domicilio." : "Sigue el recorrido del conductor desde la tienda hasta la puerta de tu casa."}</p>
          {location && <p style={{ margin: "10px 0 0", fontSize: 12, color: "#287a43" }}>● GPS del conductor actualizado {new Date(location.recorded_at).toLocaleTimeString("es-NI", { hour: "2-digit", minute: "2-digit" })}</p>}
        </section>
        {error && <p role="alert" style={{ background: "#fff5e5", padding: 12, borderRadius: 12, color: "#76521a", fontSize: 13 }}>{error}</p>}
        {loading && !delivery && <section style={{ background: "white", padding: 24, borderRadius: 16, textAlign: "center" }}>Buscando tu entrega…</section>}
        {!loading && !delivery && !error && <section style={{ background: "white", padding: 24, borderRadius: 16 }}>No encontramos una entrega de Ober asociada a este pedido.</section>}
        {delivery && <>
          <section style={{ background: "white", borderRadius: 18, padding: 16, display: "grid", gap: 12 }}>
            <div><p style={{ margin: "0 0 4px", fontSize: 10, color: "#788278", letterSpacing: ".08em" }}>RECOGIDA EN EL COMERCIO</p><p style={{ margin: 0, fontSize: 13, fontWeight: 600 }}>{delivery.pickup_address || delivery.store_name || "Comercio"}</p></div>
            <div style={{ borderTop: "1px solid #edf0eb", paddingTop: 12 }}><p style={{ margin: "0 0 4px", fontSize: 10, color: "#788278", letterSpacing: ".08em" }}>ENTREGA EN TU DOMICILIO</p><p style={{ margin: 0, fontSize: 13, fontWeight: 600 }}>{delivery.delivery_address || "Dirección de entrega"}</p></div>
          </section>
          <section style={{ background: "white", borderRadius: 18, overflow: "hidden" }}>
            {driverLocation && destination
              ? <div style={{ height: 330 }}><LiveMap origin={driverLocation} destination={destination} driver={driverLocation} /></div>
              : <div style={{ minHeight: 190, display: "grid", placeItems: "center", textAlign: "center", padding: 24, color: "#687268" }}>{delivery.status === "awaiting_merchant" ? "Esperando que la tienda valide tu comprobante." : delivery.status === "awaiting_dispatch" ? "Comprobante aprobado. La tienda debe solicitar el conductor para iniciar la búsqueda." : delivery.status === "searching" ? "Ober está buscando un conductor. El mapa se activará cuando acepte y comparta su GPS." : delivery.status === "delivered" ? "Entrega completada." : "El mapa mostrará la ubicación cuando el chofer comparta su GPS."}</div>}
            {etaMinutes != null && delivery.status !== "delivered" && <div style={{ padding: "12px 16px", borderTop: "1px solid #edf0eb", display: "flex", justifyContent: "space-between", gap: 12, fontSize: 13 }}><strong>Tiempo estimado: {etaMinutes} min</strong><span style={{ color: "#687268" }}>{etaDistanceKm != null ? etaDistanceKm + " km restantes" : ""}</span></div>}
          </section>
          {delivery.driver && <section style={{ background: "white", borderRadius: 18, padding: 18, display: "grid", gap: 8 }}>
            <p style={{ margin: 0, fontSize: 11, color: "#687268", letterSpacing: ".08em" }}>TU CONDUCTOR</p>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 12, alignItems: "center" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 12, minWidth: 0 }}>
                {delivery.driver.profile_photo_url
                  ? <img src={delivery.driver.profile_photo_url} alt={"Foto de " + delivery.driver.name} referrerPolicy="no-referrer" style={{ width: 68, height: 68, borderRadius: "50%", objectFit: "cover", flexShrink: 0, border: "2px solid #e6eee2" }} />
                  : <div aria-label="Foto del conductor no disponible" style={{ width: 68, height: 68, borderRadius: "50%", flexShrink: 0, background: "#eaf3e4", display: "grid", placeItems: "center", color: "#245e2e", fontSize: 25, fontWeight: 800 }}>{delivery.driver.name.slice(0, 1).toUpperCase()}</div>}
                <div style={{ minWidth: 0 }}><h2 style={{ margin: 0, fontSize: 20 }}>{delivery.driver.name}</h2>
                  <p style={{ margin: "4px 0 0", color: "#687268", fontSize: 13 }}>{[delivery.driver.vehicle?.color, delivery.driver.vehicle?.make, delivery.driver.vehicle?.model].filter(Boolean).join(" · ")}</p>
                  {delivery.driver.vehicle?.plate && <p style={{ margin: "3px 0 0", fontSize: 13, fontWeight: 700 }}>Placa: {delivery.driver.vehicle.plate}</p>}
                  {delivery.driver.rating != null && <p style={{ margin: "4px 0 0", color: "#687268", fontSize: 12 }}>★ {Number(delivery.driver.rating).toFixed(1)} · {delivery.driver.completed_trips} viajes/entregas</p>}
                </div>
              </div>
              {delivery.driver.phone && <a href={"tel:" + delivery.driver.phone} style={{ padding: "10px 14px", borderRadius: 10, background: "#eaf3e4", color: "#245e2e", fontWeight: 700, textDecoration: "none", fontSize: 13, flexShrink: 0 }}>Llamar</a>}
            </div>
            {delivery.driver.vehicle_photo_url && <img src={delivery.driver.vehicle_side_photo_url || delivery.driver.vehicle_photo_url} alt="Vehículo asignado a tu entrega" referrerPolicy="no-referrer" style={{ width: "100%", maxHeight: 190, objectFit: "cover", borderRadius: 12, background: "#f5f7f4" }} />}
          </section>}
          <section style={{ background: "white", borderRadius: 18, padding: 18 }}>
            <h2 style={{ margin: "0 0 14px", fontSize: 16 }}>Progreso de la entrega</h2>
            <ol style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 12 }}>
              {steps.map(([id, label], index) => {
                const reached = delivery.status === "delivered" || statusIndex >= index;
                return <li key={id} style={{ display: "flex", gap: 10, alignItems: "center", opacity: reached ? 1 : .42 }}>
                  <span style={{ width: 23, height: 23, borderRadius: 99, background: reached ? "#e6f2df" : "#edf0eb", display: "grid", placeItems: "center", color: "#34713c", fontSize: 12 }}>{reached ? "✓" : index + 1}</span>
                  <span style={{ fontSize: 14, fontWeight: delivery.status === id ? 700 : 500 }}>{label}{delivery.status === id ? " · Actual" : ""}</span>
                </li>;
              })}
            </ol>
          </section>
          {delivery.status === "delivered" && <section style={{ background: "white", borderRadius: 18, padding: 18, display: "grid", gap: 12 }}>
            <h2 style={{ margin: 0, fontSize: 16 }}>Pago del servicio de entrega</h2>
            <p style={{ margin: 0, fontSize: 14 }}>Tarifa: <strong>{new Intl.NumberFormat("es-NI", { style: "currency", currency }).format(fee)}</strong> · {delivery.driver_payment_method === "bank_transfer" ? "Transferencia bancaria" : "Efectivo"}</p>
            {delivery.driver_payment_method === "bank_transfer" && delivery.payment_details && <div style={{ background: "#f5f7f4", borderRadius: 12, padding: 12, display: "grid", gap: 5, fontSize: 13 }}>
              <strong>{delivery.payment_details.name || "Cuenta de transferencia"}</strong>
              {delivery.payment_details.account_name && <span>Titular: {delivery.payment_details.account_name}</span>}
              {delivery.payment_details.account_number && <span>Cuenta: {delivery.payment_details.account_number}</span>}
              {delivery.payment_details.instructions && <span>{delivery.payment_details.instructions}</span>}
            </div>}
            {delivery.driver_payment_method === "bank_transfer" && !delivery.payment_details && <p style={{ margin: 0, color: "#8a651e", fontSize: 12 }}>Solicita al conductor los datos de transferencia antes de enviar el pago.</p>}
            {paymentStatus === "due" && <><p style={{ margin: 0, color: "#687268", fontSize: 13 }}>Cuando hayas pagado al conductor, confirma aquí para que él pueda cerrar la entrega.</p><button disabled={actionBusy} onClick={() => void callCustomerAction("report_payment")} style={{ minHeight: 46, border: 0, borderRadius: 12, background: "#246c35", color: "white", fontWeight: 700 }}>{actionBusy ? "Registrando…" : "YA PAGUÉ AL CONDUCTOR"}</button></>}
            {paymentStatus === "reported_paid" && <p style={{ margin: 0, color: "#8a651e", fontSize: 13 }}>Pago reportado. Esperando que el conductor confirme la recepción.</p>}
            {paymentStatus === "confirmed" && <p style={{ margin: 0, color: "#287a43", fontSize: 14, fontWeight: 700 }}>✓ Pago confirmado. Gracias por usar Ober.</p>}
            {paymentStatus === "disputed" && <p style={{ margin: 0, color: "#a33b32", fontSize: 13 }}>El conductor indicó que el pago está pendiente de revisión. Contacta con soporte de Ober.</p>}
            {actionError && <p role="alert" style={{ color: "#a33b32", fontSize: 12 }}>{actionError}</p>}
          </section>}
          {delivery.status === "delivered" && !delivery.rating_submitted && <section style={{ background: "white", borderRadius: 18, padding: 18, display: "grid", gap: 12 }}>
            <h2 style={{ margin: 0, fontSize: 16 }}>Califica a tu conductor</h2>
            <div style={{ display: "flex", gap: 8 }}>{[1,2,3,4,5].map((value) => <button key={value} type="button" aria-label={value + " estrellas"} onClick={() => setRating(value)} style={{ border: 0, background: "transparent", color: value <= rating ? "#e4a629" : "#c8cec7", fontSize: 30, padding: 0 }}>★</button>)}</div>
            <textarea value={comment} onChange={(event) => setComment(event.target.value.slice(0,500))} rows={3} placeholder="Cuéntanos cómo fue la entrega (opcional)" style={{ width: "100%", border: "1px solid #dfe5dc", borderRadius: 10, padding: 10, resize: "vertical" }} />
            <button type="button" disabled={actionBusy} onClick={() => void callCustomerAction("rate")} style={{ minHeight: 46, border: 0, borderRadius: 12, background: "#246c35", color: "white", fontWeight: 700 }}>{actionBusy ? "Enviando…" : "ENVIAR CALIFICACIÓN"}</button>
            {actionError && <p role="alert" style={{ color: "#a33b32", fontSize: 12 }}>{actionError}</p>}
          </section>}
          {delivery.rating_submitted && <p style={{ background: "#eaf3e4", borderRadius: 12, padding: 14, color: "#245e2e", fontWeight: 700, fontSize: 13 }}>Gracias por calificar al conductor de Ober.</p>}
        </>}
        <footer style={{ textAlign: "center", color: "#788278", fontSize: 11 }}>Seguimiento en vivo · Ober + WhatsShop</footer>
      </div>
    </main>
  );
}

export default OberDeliveryMarketplace;
