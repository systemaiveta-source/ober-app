import { useEffect, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { LiveMap, type MapLocation } from "../components/LiveMap";

const WHATSShop_MARKETPLACE_URL = "https://whatsshop.app/?source=ober&delivery=1";
const WHATSShop_SUPABASE_URL = "https://uozukxwezkqpfhjlzwjz.supabase.co";
const WHATSShop_PUBLISHABLE_KEY = "sb_publishable_HMSqQOlYtofYn2LRufUrbw_iYlnrVMO";
const WHATSShop_MARKETPLACE_API = `${WHATSShop_SUPABASE_URL}/functions/v1/get-ober-public-marketplace`;

type PublicMarketplaceStore = {
  name: string; slug: string; category?: string | null;
  logo_url?: string | null; tagline?: string | null; city?: string | null; region?: string | null;
};
type PublicMarketplaceProduct = {
  id: string; name: string; category?: string | null; price: number;
  compare_at_price?: number | null; description?: string | null;
  image_url?: string | null; gallery_urls?: string[] | null; variants?: string[] | null;
  featured?: boolean; stock_quantity?: number | null;
};
type PublicMarketplaceResponse = {
  stores?: PublicMarketplaceStore[];
  store?: PublicMarketplaceStore;
  settings?: { currency?: string; show_prices?: boolean; announcement_text?: string; show_announcement?: boolean };
  categories?: Array<{ id: string; name: string; sort_order?: number }>;
  products?: PublicMarketplaceProduct[];
  error?: string;
};
const TRACKING_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

type ExternalTracking = {
  available?: boolean;
  reason?: string;
  delivery_id?: string;
  status?: string;
  timestamps?: { created_at?: string | null; accepted_at?: string | null; picked_up_at?: string | null; delivered_at?: string | null; updated_at?: string | null };
  location?: { latitude: number; longitude: number; heading_degrees?: number | null; recorded_at: string; is_fresh: boolean } | null;
  events?: Array<{ status: string; created_at: string }>;
  error?: string;
};

const STATUS_STEPS = [
  { id: "awaiting_merchant", label: "Validando comprobante", detail: "La tienda está revisando el comprobante de compra." },
  { id: "awaiting_dispatch", label: "Esperando conductor", detail: "La tienda aprobó el pago y debe solicitar un conductor de Ober." },
  { id: "searching", label: "Buscando conductor", detail: "Ober está buscando un conductor disponible." },
  { id: "accepted", label: "Conductor asignado", detail: "Un conductor de Ober aceptó la entrega." }
  { id: "at_pickup", label: "En camino al comercio", detail: "El conductor se dirige al punto de recogida." },
  { id: "picked_up", label: "Compra recogida", detail: "El conductor confirmó que recogió tu pedido." },
  { id: "in_transit", label: "En camino a ti", detail: "Tu pedido está en camino a la dirección de entrega." },
  { id: "delivered", label: "Entregado", detail: "La entrega se completó correctamente." },
] as const;

function statusLabel(status?: string) {
  const labels: Record<string, string> = {
    awaiting_merchant: "Validando comprobante en la tienda",
    awaiting_dispatch: "Comprobante aprobado · esperando solicitud de conductor",
    searching: "Buscando conductor",
    no_driver: "No hay conductor disponible en este momento",
    accepted: "Conductor asignado",
    at_pickup: "En camino al comercio",
    picked_up: "Compra recogida",
    in_transit: "En camino a ti",
    delivered: "Entregado",
    cancelled: "Entrega cancelada",
    expired: "Sin conductor disponible",
  };
  return status ? labels[status] ?? "Actualizando entrega" : "Esperando actualización";
}

function formatTime(value?: string | null) {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : new Intl.DateTimeFormat("es-NI", { hour: "2-digit", minute: "2-digit" }).format(date);
}

export const Route = createFileRoute("/delivery")({
  validateSearch: (search: Record<string, unknown>): { tracking_code?: string; store?: string } => ({
    ...(typeof search["tracking_code"] === "string" && TRACKING_UUID.test(search["tracking_code"])
      ? { tracking_code: search["tracking_code"] }
      : {}),
    ...(typeof search["store"] === "string" && /^[a-z0-9-]{3,60}$/i.test(search["store"])
      ? { store: search["store"].toLowerCase() }
      : {}),
  }),
  head: () => ({
    meta: [
      { title: "Ober Delivery · Seguimiento en vivo" },
      { name: "description", content: "Sigue la entrega de tu compra en el mapa de Ober." },
    ],
  }),
  component: OberDeliveryMarketplace,
});

function OberDeliveryMarketplace() {
  const { tracking_code: trackingCode, store: storeSlug } = Route.useSearch();
  if (trackingCode) return <OberExternalDeliveryTracking trackingCode={trackingCode} />;
  return <OberMarketplaceBrowser storeSlug={storeSlug} />;
}

function OberMarketplaceBrowser({ storeSlug }: { storeSlug?: string }) {
  const [data, setData] = useState<PublicMarketplaceResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    const load = async () => {
      setLoading(true);
      setError("");
      try {
        const url = new URL(WHATSShop_MARKETPLACE_API);
        if (storeSlug) url.searchParams.set("slug", storeSlug);
        const response = await fetch(url.toString(), {
          method: "GET",
          headers: {
            apikey: WHATSShop_PUBLISHABLE_KEY,
            Authorization: `Bearer ${WHATSShop_PUBLISHABLE_KEY}`,
          },
          cache: "no-store",
          signal: AbortSignal.timeout(10000),
        });
        const result = await response.json().catch(() => ({})) as PublicMarketplaceResponse;
        if (!response.ok) throw new Error(result.error || "No se pudo cargar el catálogo.");
        if (active) setData(result);
      } catch (cause) {
        if (active) setError(cause instanceof Error ? cause.message : "No se pudo conectar con WhatsShop.");
      } finally {
        if (active) setLoading(false);
      }
    };
    void load();
    return () => { active = false; };
  }, [storeSlug]);

  const currency = data?.settings?.currency || "NIO";
  const formatPrice = (value: number) => {
    try {
      return new Intl.NumberFormat("es-NI", { style: "currency", currency }).format(value);
    } catch {
      return `${currency} ${Number(value || 0).toFixed(2)}`;
    }
  };

  return (
    <main style={{ minHeight: "100vh", background: "var(--background, #f6f7f5)", color: "var(--foreground, #182018)", padding: "18px 14px 40px" }}>
      <div style={{ maxWidth: 1040, margin: "0 auto", display: "grid", gap: 18 }}>
        <header style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
          <Link to="/" style={{ color: "inherit", textDecoration: "none", fontWeight: 800 }}>← Ober</Link>
          <span style={{ fontSize: 11, letterSpacing: 1, opacity: 0.65 }}>DELIVERY · COMERCIOS</span>
        </header>

        <section style={{ borderRadius: 22, padding: "24px 20px", background: "linear-gradient(130deg,#172516,#304b25)", color: "white" }}>
          <div style={{ color: "#c8f28b", fontSize: 11, fontWeight: 800, letterSpacing: 1.5 }}>COMPRA Y RECIBE CON OBER</div>
          <h1 style={{ margin: "8px 0", fontSize: 28, lineHeight: 1.12 }}>¿Qué necesitas hoy?</h1>
          <p style={{ margin: 0, maxWidth: 620, color: "#e1eadb", fontSize: 14 }}>Explora comercios y sus catálogos de WhatsShop desde tu recorrido de Delivery en Ober.</p>
        </section>

        {loading && <section style={{ background: "white", borderRadius: 16, padding: 24, textAlign: "center", color: "#526052" }}>Cargando comercios y catálogo…</section>}
        {error && <section role="alert" style={{ background: "#fff2ed", color: "#873d26", borderRadius: 14, padding: 16 }}>{error}<p style={{ margin: "10px 0 0" }}><a href={WHATSShop_MARKETPLACE_URL} style={{ color: "inherit", fontWeight: 700 }}>Abrir el marketplace de respaldo</a></p></section>}

        {!loading && !error && !storeSlug && (
          <>
            <div>
              <h2 style={{ margin: "0 0 4px", fontSize: 19 }}>Comercios disponibles</h2>
              <p style={{ margin: 0, color: "#687268", fontSize: 13 }}>Selecciona una tienda para ver su catálogo.</p>
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(min(100%,260px),1fr))", gap: 13 }}>
              {(data?.stores || []).map((store) => (
                <Link key={store.slug} to="/delivery" search={{ store: store.slug }} style={{ display: "flex", alignItems: "center", gap: 13, minWidth: 0, padding: 14, borderRadius: 16, background: "white", color: "#182018", textDecoration: "none", boxShadow: "0 5px 20px #1420140d" }}>
                  {store.logo_url
                    ? <img src={store.logo_url} alt="" loading="lazy" style={{ width: 58, height: 58, borderRadius: 13, objectFit: "cover", background: "#f0f2ed" }} />
                    : <div style={{ width: 58, height: 58, borderRadius: 13, display: "grid", placeItems: "center", background: "#e9f2df", color: "#39702e", fontSize: 23, fontWeight: 800 }}>{store.name.slice(0,1).toUpperCase()}</div>}
                  <span style={{ minWidth: 0 }}>
                    <strong style={{ display: "block", fontSize: 15 }}>{store.name}</strong>
                    <span style={{ display: "block", marginTop: 3, color: "#687268", fontSize: 12 }}>{[store.category, store.city, store.region].filter(Boolean).join(" · ") || "Ver catálogo"}</span>
                    {store.tagline && <span style={{ display: "block", marginTop: 4, color: "#596452", fontSize: 12 }}>{store.tagline}</span>}
                  </span>
                </Link>
              ))}
              {(!data?.stores || data.stores.length === 0) && <p style={{ color: "#687268" }}>No hay comercios publicados disponibles en este momento.</p>}
            </div>
          </>
        )}

        {!loading && !error && storeSlug && data?.store && (
          <>
            <button type="button" onClick={() => window.location.assign("/delivery")} style={{ justifySelf: "start", border: 0, background: "transparent", color: "#39702e", fontWeight: 750, padding: 0 }}>← Todos los comercios</button>
            <section style={{ display: "flex", alignItems: "center", gap: 14, padding: 18, borderRadius: 18, background: "white" }}>
              {data.store.logo_url && <img src={data.store.logo_url} alt="" style={{ width: 68, height: 68, borderRadius: 14, objectFit: "cover" }} />}
              <div>
                <h2 style={{ margin: 0, fontSize: 22 }}>{data.store.name}</h2>
                <p style={{ margin: "4px 0 0", color: "#687268", fontSize: 13 }}>{[data.store.category, data.store.city, data.store.region].filter(Boolean).join(" · ")}</p>
                {data.store.tagline && <p style={{ margin: "6px 0 0", color: "#526052", fontSize: 13 }}>{data.store.tagline}</p>}
              </div>
            </section>
            {data.settings?.show_announcement && data.settings.announcement_text && <div style={{ padding: 13, borderRadius: 12, background: "#edf5e5", color: "#304b25", fontSize: 13 }}>{data.settings.announcement_text}</div>}
            <div>
              <h3 style={{ margin: "0 0 12px", fontSize: 18 }}>Catálogo</h3>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(min(100%,210px),1fr))", gap: 13 }}>
                {(data.products || []).map((product) => (
                  <article key={product.id} style={{ overflow: "hidden", borderRadius: 16, background: "white", color: "#182018", boxShadow: "0 5px 20px #1420140d" }}>
                    {product.image_url && <img src={product.image_url} alt={product.name} loading="lazy" style={{ width: "100%", aspectRatio: "4/3", objectFit: "cover", background: "#f0f2ed" }} />}
                    <div style={{ padding: 13 }}>
                      <strong style={{ display: "block", fontSize: 14 }}>{product.name}</strong>
                      {product.description && <p style={{ margin: "5px 0", color: "#687268", fontSize: 12 }}>{product.description}</p>}
                      {data.settings?.show_prices !== false && <strong style={{ display: "block", marginTop: 8, color: "#39702e", fontSize: 15 }}>{formatPrice(Number(product.price || 0))}</strong>}
                      {Array.isArray(product.variants) && product.variants.length > 0 && <p style={{ margin: "6px 0 0", color: "#687268", fontSize: 11 }}>Opciones: {product.variants.join(", ")}</p>}
                    </div>
                  </article>
                ))}
                {(!data.products || data.products.length === 0) && <p style={{ color: "#687268" }}>Este comercio todavía no tiene productos publicados.</p>}
              </div>
            </div>
            <section style={{ padding: 17, borderRadius: 16, background: "white", color: "#526052", fontSize: 13 }}>
              El catálogo se consulta directamente desde WhatsShop. La confirmación de compra y el pago al comercio siguen gestionándose en su sistema seguro.
              <a href={`https://whatsshop.app/tienda/${encodeURIComponent(data.store.slug)}?source=ober&delivery=1`} target="_blank" rel="noopener noreferrer" style={{ display: "block", marginTop: 12, padding: "13px 16px", borderRadius: 11, background: "#b7f52c", color: "#17210f", textAlign: "center", textDecoration: "none", fontWeight: 850 }}>Continuar compra</a>
            </section>
          </>
        )}

        {!loading && !error && storeSlug && !data?.store && <section style={{ background: "white", borderRadius: 16, padding: 22 }}>No encontramos este comercio o ya no está disponible. <Link to="/delivery" search={{}}>Ver comercios</Link></section>}
        <footer style={{ textAlign: "center", color: "#748074", fontSize: 11 }}>Catálogo de WhatsShop · Experiencia de Delivery en Ober</footer>
      </div>
    </main>
  );
}

function OberExternalDeliveryTracking({ trackingCode }: { trackingCode: string }) {
  const [tracking, setTracking] = useState<ExternalTracking | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    let requestInFlight = false;
    const refresh = async () => {
      // The request timeout is longer than the refresh interval. Skip a tick
      // while the previous request is pending so slow connections never stack
      // duplicate tracking calls or let older responses overwrite newer ones.
      if (!active || requestInFlight) return;
      requestInFlight = true;
      try {
        const response = await fetch(`${WHATSShop_SUPABASE_URL}/functions/v1/get-ober-delivery-tracking`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            apikey: WHATSShop_PUBLISHABLE_KEY,
            Authorization: `Bearer ${WHATSShop_PUBLISHABLE_KEY}`,
          },
          body: JSON.stringify({ tracking_code: trackingCode }),
          signal: AbortSignal.timeout(9000),
          cache: "no-store",
        });
        const result = await response.json().catch(() => ({})) as ExternalTracking;
        if (!response.ok) throw new Error(result.error || "No se pudo consultar el seguimiento.");
        if (active) {
          setTracking(result);
          setError("");
          setLoading(false);
        }
      } catch {
        if (active) {
          setError("No pudimos actualizar el seguimiento. Comprueba tu conexión; volveremos a intentarlo automáticamente.");
          setLoading(false);
        }
      } finally {
        requestInFlight = false;
      }
    };
    void refresh();
    const interval = window.setInterval(() => { void refresh(); }, 7000);
    return () => {
      active = false;
      window.clearInterval(interval);
    };
  }, [trackingCode]);

  const location = tracking?.location;
  const driver: MapLocation | null = location && Number.isFinite(location.latitude) && Number.isFinite(location.longitude)
    ? { label: "Conductor de Ober", latitude: location.latitude, longitude: location.longitude, vehicleType: "delivery" }
    : null;
  const status = tracking?.status ?? "";
  const currentIndex = STATUS_STEPS.findIndex((step) => step.id === status);
  const completed = status === "delivered";
  const cancelled = status === "cancelled" || status === "expired" || status === "no_driver";

  return (
    <main style={{ minHeight: "100vh", background: "var(--background, #f6f7f5)", color: "var(--foreground, #182018)", padding: "20px 14px 40px" }}>
      <div style={{ maxWidth: 760, margin: "0 auto", display: "grid", gap: 16 }}>
        <header style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
          <Link to="/" style={{ color: "inherit", textDecoration: "none", fontWeight: 700 }}>← Ober</Link>
          <span style={{ fontSize: 12, opacity: 0.65 }}>SEGUIMIENTO DE DELIVERY</span>
        </header>

        <section style={{ background: "white", color: "#182018", borderRadius: 18, padding: 20, boxShadow: "0 8px 28px #14201412" }}>
          <div style={{ fontSize: 12, color: "#647064", marginBottom: 8 }}>Tu compra está en manos de Ober</div>
          <h1 style={{ fontSize: 24, lineHeight: 1.2, margin: "0 0 8px", fontWeight: 750 }}>{statusLabel(status)}</h1>
          <p style={{ margin: 0, fontSize: 14, color: "#667066" }}>
            {completed ? "¡Listo! Tu pedido llegó a su destino." : cancelled ? "Esta entrega ya no está activa. Consulta el estado de tu pedido en WhatsShop." : status === "awaiting_merchant" ? "Tu comprobante fue recibido. La tienda está validando la compra." : status === "awaiting_dispatch" ? "La tienda aprobó tu comprobante. Estamos esperando que solicite un conductor." : status === "searching" ? "La tienda solicitó un conductor. Ober está buscando quién acepte la entrega." : "Puedes seguir el recorrido del conductor aquí, sin salir de Ober."}
          </p>
          {location && <p style={{ margin: "10px 0 0", fontSize: 12, color: location.is_fresh ? "#287a43" : "#9a6b20" }}>
            {location.is_fresh ? "● Ubicación en vivo" : "● Última ubicación registrada"}{formatTime(location.recorded_at) ? ` · ${formatTime(location.recorded_at)}` : ""}
          </p>}
        </section>

        {error && <div role="status" style={{ background: "#fff7e8", color: "#77551a", borderRadius: 12, padding: 12, fontSize: 13 }}>{error}</div>}

        {loading && !tracking && <section style={{ background: "white", borderRadius: 16, padding: 24, textAlign: "center" }}>Conectando con el seguimiento de tu entrega…</section>}

        {tracking?.available === false && <section style={{ background: "white", borderRadius: 16, padding: 20 }}>
          Este pedido todavía no tiene una entrega asignada a través de Ober. Puedes consultar el estado comercial de tu compra en WhatsShop.
          <p><a href="https://whatsshop.app" style={{ color: "#287a43", fontWeight: 650 }}>Volver a WhatsShop</a></p>
        </section>}

        {tracking?.available !== false && tracking && <>
          <section style={{ background: "white", borderRadius: 18, overflow: "hidden", boxShadow: "0 8px 28px #14201412" }}>
            {driver
              ? <LiveMap driver={driver} trackingMode />
              : <div style={{ minHeight: 170, display: "grid", placeItems: "center", padding: 24, textAlign: "center", color: "#667066", fontSize: 14 }}>
                  {completed ? "La entrega fue completada." : status === "awaiting_merchant" ? "Esperando la validación del comprobante por parte de la tienda." : status === "awaiting_dispatch" ? "Comprobante aprobado. La tienda todavía debe solicitar el conductor." : status === "searching" ? "Ober está buscando un conductor. El mapa se activará cuando acepte la entrega y comparta su GPS." : "El mapa mostrará la ubicación cuando el conductor comience a compartir su GPS."}
                </div>}
          </section>

          {!cancelled && <section style={{ background: "white", color: "#182018", borderRadius: 18, padding: 20 }}>
            <h2 style={{ fontSize: 16, margin: "0 0 16px", fontWeight: 700 }}>Progreso de tu entrega</h2>
            <ol style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 14 }}>
              {STATUS_STEPS.map((step, index) => {
                const reached = status === "delivered" || currentIndex >= index;
                const active = status === step.id;
                return <li key={step.id} style={{ display: "flex", alignItems: "flex-start", gap: 12, opacity: reached ? 1 : 0.45 }}>
                  <span style={{ width: 25, height: 25, flex: "0 0 25px", borderRadius: 99, display: "grid", placeItems: "center", background: reached ? "#e7f3df" : "#edf0eb", color: "#34713c", fontSize: 12, fontWeight: 700 }}>{reached ? "✓" : index + 1}</span>
                  <span><strong style={{ display: "block", fontSize: 14 }}>{step.label}{active ? " · Actual" : ""}</strong><span style={{ display: "block", fontSize: 12, color: "#687268", marginTop: 2 }}>{step.detail}</span></span>
                </li>;
              })}
            </ol>
          </section>}

          {tracking.events && tracking.events.length > 0 && <section style={{ background: "white", color: "#182018", borderRadius: 18, padding: 20 }}>
            <h2 style={{ fontSize: 16, margin: "0 0 12px", fontWeight: 700 }}>Últimas actualizaciones</h2>
            <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 9 }}>
              {tracking.events.slice(-5).reverse().map((event, index) => <li key={`${event.status}-${event.created_at}-${index}`} style={{ display: "flex", justifyContent: "space-between", gap: 12, fontSize: 13 }}>
                <span>{statusLabel(event.status)}</span><time style={{ color: "#687268", whiteSpace: "nowrap" }}>{formatTime(event.created_at)}</time>
              </li>)}
            </ul>
          </section>}
        </>}
        <footer style={{ textAlign: "center", fontSize: 12, color: "#748074" }}>Seguimiento protegido · Ober + WhatsShop</footer>
      </div>
    </main>
  );
}

export default OberDeliveryMarketplace;
