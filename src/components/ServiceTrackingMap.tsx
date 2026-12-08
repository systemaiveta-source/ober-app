import { useEffect, useState } from "react";
import { OberMap } from "@/components/OberMap";
import { supabase } from "@/lib/supabase";
import { isTrackedService, validDriverLocation, type DriverLocation } from "@/lib/tracking";

type Service = {
  id: string; driver_id: string | null; status: string;
  pickup_lat: number; pickup_lng: number; pickup_label: string;
  destination_lat: number; destination_lng: number; destination_label: string;
};
export function ServiceTrackingMap({ service }: { service: Service }) {
  const [location, setLocation] = useState<DriverLocation | null>(null);
  const [message, setMessage] = useState("Esperando ubicación del chofer.");
  const active = isTrackedService(service);
  useEffect(() => {
    setLocation(null);
    if (!active || !service.driver_id || !supabase) return;
    const client = supabase;
    let alive = true;
    let revision = 0;
    async function refresh() {
      const current = ++revision;
      const { data, error } = await client.from("ober_driver_locations")
        .select("latitude,longitude,recorded_at").eq("driver_id", service.driver_id!).maybeSingle();
      if (!alive || revision !== current) return;
      if (error) { setMessage("No se pudo consultar la ubicación del chofer."); return; }
      if (data && validDriverLocation(data)) { setLocation(data); setMessage("Ubicación recibida."); }
      else { setLocation(null); setMessage("Esperando ubicación del chofer."); }
    }
    void refresh();
    const channel = client.channel("ober-track-" + service.id)
      .on("postgres_changes", {
        event: "*", schema: "public", table: "ober_driver_locations",
        filter: "driver_id=eq." + service.driver_id,
      }, () => void refresh())
      .subscribe((status) => {
        if (!alive) return;
        if (status === "SUBSCRIBED") void refresh();
        if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
          setMessage("Seguimiento interrumpido. Se muestra la última ubicación recibida.");
        }
      });
    const onFocus = () => void refresh();
    window.addEventListener("focus", onFocus);
    return () => { alive = false; window.removeEventListener("focus", onFocus); void client.removeChannel(channel); };
  }, [active, service.id, service.driver_id]);
  return <section className="ober-service-tracking" aria-label="Seguimiento del servicio">
    <OberMap
      pickup={{ lat: service.pickup_lat, lng: service.pickup_lng, label: service.pickup_label }}
      destination={{ lat: service.destination_lat, lng: service.destination_lng, label: service.destination_label }}
      driver={active && location ? { lat: location.latitude, lng: location.longitude, label: "Chofer" } : null}
    />
    <p role="status">{!active ? (service.status === "requested" ? "El seguimiento comenzará cuando se asigne un chofer." : "Recorrido finalizado. Ubicación del chofer no compartida.") : message}
      {active && location && <span> Última actualización: {new Date(location.recorded_at).toLocaleTimeString("es-NI")}</span>}
    </p>
    <small>A: recogida · B: destino · C: chofer. Mantén Ober abierto y permite el acceso a la ubicación durante el recorrido.</small>
  </section>;
}
