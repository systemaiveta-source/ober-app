import { useEffect, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { LiveMap, type MapLocation } from "../components/LiveMap";

const WHATSShop_MARKETPLACE_URL = "https://whatsshop.app/?source=ober&delivery=1";
const WHATSShop_SUPABASE_URL = "https://uozukxwezkqpfhjlzwjz.supabase.co";
const WHATSShop_PUBLISHABLE_KEY = "sb_publishable_HMSqQOlYtofYn2LRufUrbw_iYlnrVMO";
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
  { id: "accepted", label: "Conductor asignado", detail: "Un conductor de Ober aceptó la entrega." },
  { id: "at_pickup", label: "En camino al comercio", detail: "El conductor se dirige al punto de recogida." },
  { id: "picked_up", label: "Compra recogida", detail: "El conductor confirmó que recogió tu pedido." },
  { id: "in_transit", label: "En camino a ti", detail: "Tu pedido está en camino a la dirección de entrega." },
  { id: "delivered", label: "Entregado", detail: "La entrega se completó correctamente." },
] as const;

function statusLabel(status?: string) {
  const labels: Record<string, string> = {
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
  validateSearch: (search: Record<string, unknown>): { tracking_code?: string } => ({
    ...(typeof search["tracking_code"] === "string" && TRACKING_UUID.test(search["tracking_code"])
      ? { tracking_code: search["tracking_code"] }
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
  const { tracking_code: trackingCode } = Route.useSearch();

  useEffect(() => {
    if (!trackingCode) {
      // Preserve the existing WhatsShop marketplace handoff for ordinary visits.
      window.location.replace(WHATSShop_MARKETPLACE_URL);
    }
  }, [trackingCode]);

  if (trackingCode) return <OberExternalDeliveryTracking trackingCode={trackingCode} />;

  return (
    <main className="ober-delivery-handoff">
      <p>Abriendo WhatsShop Delivery…</p>
      <a href={WHATSShop_MARKETPLACE_URL}>Si no se abre automáticamente, toca aquí para continuar.</a>
      <Link to="/">Volver a Ober</Link>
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
            {completed ? "¡Listo! Tu pedido llegó a su destino." : cancelled ? "Esta entrega ya no está activa. Consulta el estado de tu pedido en WhatsShop." : "Puedes seguir el recorrido del conductor aquí, sin salir de Ober."}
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
                  {completed ? "La entrega fue completada." : "El mapa mostrará la ubicación cuando el conductor comience a compartir su GPS."}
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
