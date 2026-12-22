import { useCallback, useEffect, useState, type FormEvent } from "react";
import type { OberSession } from "../lib/auth";
import { getCurrentSession, supabaseConfig } from "../lib/auth";
import { LiveMap, type MapLocation } from "./LiveMap";

type Member = { id: string; driver_user_id: string; status: string; invited_at: string };
type Driver = { id: string; display_name: string; phone_e164: string | null };
type Vehicle = { id: string; driver_user_id: string; service_code: string; make: string | null; model: string | null; registration_number: string | null; is_active: boolean; verification_status: string };
type Location = { driver_user_id: string; latitude: number; longitude: number; recorded_at: string; ride_id?: string | null; external_delivery_order_id?: string | null };
type DriverProfile = { user_id: string; onboarding_status: string; availability_status: string; archived_at: string | null };
type ActiveRide = { id: string; driver_user_id: string; status: string; pickup_label: string; pickup_latitude: number | null; pickup_longitude: number | null; destination_label: string; destination_latitude: number | null; destination_longitude: number | null; passenger_count: number; service_code: string; requested_at: string };
type ActiveDelivery = { id: string; assigned_driver_user_id: string; status: string; store_name: string | null; pickup_address: string | null; pickup_latitude: number | null; pickup_longitude: number | null; delivery_address: string | null; delivery_latitude: number | null; delivery_longitude: number | null; created_at: string };
type Assignment = { id: string; driver_user_id: string; vehicle_id: string; status: string };
type Fleet = { memberships: Member[]; drivers: Driver[]; vehicles: Vehicle[]; locations: Location[]; assignments: Assignment[]; driverProfiles: DriverProfile[]; rides: ActiveRide[]; deliveries: ActiveDelivery[] };

export function OberCorporateFleetPanel({ session, enabled }: { session: OberSession; enabled: boolean }) {
  const [fleet, setFleet] = useState<Fleet>({ memberships: [], drivers: [], vehicles: [], locations: [], assignments: [], driverProfiles: [], rides: [], deliveries: [] });
  const [selectedDriverId, setSelectedDriverId] = useState<string>("");
  const [email, setEmail] = useState("");
  const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);

  const request = useCallback(async (method = "GET", body?: Record<string, unknown>) => {
    const current = await getCurrentSession();
    const { url, key } = supabaseConfig();
    const response = await fetch(url + "/functions/v1/manage-ober-corporate-fleet", {
      method,
      headers: { apikey: key, Authorization: "Bearer " + (current?.access_token ?? session.access_token), "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
      cache: "no-store",
    });
    const data = await response.json().catch(() => null);
    if (!response.ok) throw new Error(data?.error || "No se pudo completar la operación.");
    return data;
  }, [session.access_token]);

  const refresh = useCallback(async () => {
    if (!enabled) return;
    setLoading(true);
    try {
      const data = await request();
      setFleet({ memberships: data.memberships ?? [], drivers: data.drivers ?? [], vehicles: data.vehicles ?? [], locations: data.locations ?? [], assignments: data.assignments ?? [], driverProfiles: data.driverProfiles ?? [], rides: data.rides ?? [], deliveries: data.deliveries ?? [] });
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "No se pudo cargar la flota.");
    } finally {
      setLoading(false);
    }
  }, [enabled, request]);

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") void refresh(); }, 10000);
    return () => window.clearInterval(timer);
  }, [refresh]);

  async function invite(event: FormEvent) {
    event.preventDefault();
    if (!email.trim() || busy) return;
    setBusy(true);
    setNotice("");
    try {
      const result = await request("POST", { email: email.trim() });
      setEmail("");
      setNotice(result.message || "Invitación enviada.");
      await refresh();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "No se pudo enviar la invitación.");
    } finally {
      setBusy(false);
    }
  }

  async function revoke(id: string) {
    if (busy) return;
    setBusy(true);
    setNotice("");
    try {
      const result = await request("PATCH", { id });
      setNotice(result.message || "Vinculación finalizada.");
      await refresh();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "No se pudo finalizar la vinculación.");
    } finally {
      setBusy(false);
    }
  }

  const names = new Map(fleet.drivers.map((driver) => [driver.id, driver]));
  const profiles = new Map(fleet.driverProfiles.map((profile) => [profile.user_id, profile]));
  const assignedVehicleFor = (driverUserId: string) => {
    const assignment = fleet.assignments.find((item) => item.driver_user_id === driverUserId && item.status === "active");
    return assignment ? fleet.vehicles.find((vehicle) => vehicle.id === assignment.vehicle_id && vehicle.driver_user_id === driverUserId) : undefined;
  };
  const onlineDrivers: MapLocation[] = fleet.locations.filter((location) => Date.now() - new Date(location.recorded_at).getTime() <= 90000 && (() => { const vehicle = assignedVehicleFor(location.driver_user_id); return Boolean(vehicle?.is_active && vehicle.verification_status === "approved"); })()).map((location) => ({
    id: location.driver_user_id,
    label: names.get(location.driver_user_id)?.display_name || "Chofer de la empresa",
    latitude: Number(location.latitude),
    longitude: Number(location.longitude),
    vehicleType: assignedVehicleFor(location.driver_user_id)?.service_code || "taxi",
  })).filter((location) => Number.isFinite(location.latitude) && Number.isFinite(location.longitude));
  useEffect(() => {
    const currentIsVisible = onlineDrivers.some((driver) => driver.id === selectedDriverId);
    if (!currentIsVisible) setSelectedDriverId(onlineDrivers[0]?.id ?? "");
  }, [onlineDrivers, selectedDriverId]);
  const selectedVehicle = assignedVehicleFor(selectedDriverId);
  const selectedLocation = fleet.locations.find((location) => location.driver_user_id === selectedDriverId);
  const selectedRide = fleet.rides.find((ride) => ride.driver_user_id === selectedDriverId);
  const selectedDelivery = fleet.deliveries.find((delivery) => delivery.assigned_driver_user_id === selectedDriverId);
  const selectedService = selectedRide
    ? { kind: "ride" as const, phase: selectedRide.status === "in_progress" ? "En camino al destino" : "En camino a recoger al pasajero", label: selectedRide.status === "in_progress" ? selectedRide.destination_label : selectedRide.pickup_label, latitude: selectedRide.status === "in_progress" ? selectedRide.destination_latitude : selectedRide.pickup_latitude, longitude: selectedRide.status === "in_progress" ? selectedRide.destination_longitude : selectedRide.pickup_longitude }
    : selectedDelivery
      ? { kind: "delivery" as const, phase: ["picked_up", "in_transit"].includes(selectedDelivery.status) ? "En camino al cliente" : "En camino al comercio", label: ["picked_up", "in_transit"].includes(selectedDelivery.status) ? selectedDelivery.delivery_address : selectedDelivery.pickup_address, latitude: ["picked_up", "in_transit"].includes(selectedDelivery.status) ? selectedDelivery.delivery_latitude : selectedDelivery.pickup_latitude, longitude: ["picked_up", "in_transit"].includes(selectedDelivery.status) ? selectedDelivery.delivery_longitude : selectedDelivery.pickup_longitude }
      : null;
  const selectedMapDriver: MapLocation | null = selectedLocation && Date.now() - new Date(selectedLocation.recorded_at).getTime() <= 90000 && Number.isFinite(Number(selectedLocation.latitude)) && Number.isFinite(Number(selectedLocation.longitude))
    ? { id: selectedDriverId, label: names.get(selectedDriverId)?.display_name || "Chofer", latitude: Number(selectedLocation.latitude), longitude: Number(selectedLocation.longitude), vehicleType: assignedVehicleFor(selectedDriverId)?.service_code || "taxi" }
    : null;
  const selectedMapTarget: MapLocation | null = selectedService && selectedService.latitude != null && selectedService.longitude != null
    ? { label: selectedService.label || "Destino del servicio", latitude: Number(selectedService.latitude), longitude: Number(selectedService.longitude) }
    : null;
  const fleetStatus = (member: Member) => {
    const profile = profiles.get(member.driver_user_id);
    const assignedVehicle = assignedVehicleFor(member.driver_user_id);
    const vehicle = assignedVehicle?.is_active && assignedVehicle.verification_status === "approved" ? assignedVehicle : undefined;
    const location = fleet.locations.find((item) => item.driver_user_id === member.driver_user_id);
    const fresh = Boolean(location && Date.now() - new Date(location.recorded_at).getTime() <= 90000);
    const ride = fleet.rides.find((item) => item.driver_user_id === member.driver_user_id);
    const delivery = fleet.deliveries.find((item) => item.assigned_driver_user_id === member.driver_user_id);
    if (member.status !== "active") return member.status === "pending" ? "Invitación pendiente" : "Vinculación inactiva";
    if (!profile || profile.archived_at || profile.onboarding_status !== "approved" || !vehicle) return "Desactivado";
    if (ride?.status === "in_progress") return "Con pasajero";
    if (ride) return "Recogiendo pasajero";
    if (delivery) return "En servicio de entrega";
    if (profile.availability_status === "paused") return "Pausado";
    if (profile.availability_status !== "available" || !fresh) return "Desconectado";
    return "Libre";
  };
  const activeMemberships = fleet.memberships.filter((member) => member.status === "active").length;
  const activeVehicles = fleet.vehicles.filter((vehicle) => vehicle.is_active && vehicle.verification_status === "approved" && fleet.assignments.some((assignment) => assignment.vehicle_id === vehicle.id && assignment.status === "active")).length;
  const activeServices = fleet.rides.length + fleet.deliveries.length;
  const driverCount = fleet.memberships.length;

  return <section className="ober-admin-card ober-corporate-fleet" style={{ marginTop: 18 }}>
    <div className="ober-admin-card-head"><div><span className="ober-admin-kicker">FLOTA CORPORATIVA</span><h2>Choferes y vehículos</h2></div><button type="button" className="ober-corporate-action" onClick={() => void refresh()} disabled={loading}>{loading ? "Actualizando…" : "Actualizar"}</button></div>
    <p>Vincula una cuenta de chofer existente. La invitación requiere aceptación desde la aplicación de ese chofer; sus billeteras, vehículos y actividad de Ober se conservan.</p>
    <div className="ober-corporate-kpi-grid" aria-label="Resumen de la flota">
      <article className="ober-corporate-kpi"><span>Choferes vinculados</span><strong>{driverCount}</strong><small>{activeMemberships} con vinculación activa</small></article>
      <article className="ober-corporate-kpi"><span>Vehículos habilitados</span><strong>{activeVehicles}</strong><small>Aprobados y asignados a la flota</small></article>
      <article className="ober-corporate-kpi"><span>Choferes conectados</span><strong>{onlineDrivers.length}</strong><small>Con señal GPS reciente</small></article>
      <article className="ober-corporate-kpi"><span>Servicios activos</span><strong>{activeServices}</strong><small>Viajes y entregas en curso</small></article>
    </div>
    <form onSubmit={invite} style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
      <input type="email" required value={email} onChange={(event) => setEmail(event.target.value)} placeholder="Correo de la cuenta del chofer" aria-label="Correo del chofer" style={{ flex: "1 1 250px", minWidth: 0, padding: 12, borderRadius: 10, border: "1px solid #475569", background: "var(--card-bg, #111827)", color: "inherit" }} />
      <button type="submit" className="ober-corporate-action is-primary" disabled={busy || !enabled}>{busy ? "Procesando…" : "Enviar invitación"}</button>
    </form>
    {notice && <p role="status" aria-live="polite">{notice}</p>}
    <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 18 }}>
      {["Libre", "Con pasajero", "Recogiendo pasajero", "En servicio de entrega", "Desconectado", "Desactivado"].map((label) => <span key={label} style={{ padding: "6px 9px", borderRadius: 20, border: "1px solid var(--border, #475569)", fontSize: 11 }}>{label}: {fleet.memberships.filter((member) => fleetStatus(member) === label).length}</span>)}
    </div>
    <h3 style={{ marginTop: 18 }}>Mapa y seguimiento de rutas</h3>
    <p>El mapa sigue automáticamente al primer vehículo corporativo conectado. Selecciona otro chofer para consultar su posición y ruta; solo aparecen vehículos asignados a esta empresa.</p>
    <div style={{ position: "relative", width: "100%", height: 600, minHeight: 440, overflow: "hidden", borderRadius: 14 }}>
      <LiveMap origin={selectedMapDriver} driver={selectedMapDriver} destination={selectedMapTarget} onlineDrivers={onlineDrivers} />
      {selectedDriverId && <div style={{ position: "absolute", zIndex: 5, top: 12, left: 12, right: 64, maxWidth: 340, padding: 12, borderRadius: 12, border: "1px solid #d9ff5470", background: "#111a12ed", color: "#f4f7ed", boxShadow: "0 5px 18px #0008", pointerEvents: "none" }}>
        <b style={{ display: "block", fontSize: 14 }}>{names.get(selectedDriverId)?.display_name || "Chofer Ober"}</b>
        <span style={{ display: "block", marginTop: 3, fontSize: 11, color: "#d9ff75" }}>{fleetStatus(fleet.memberships.find((member) => member.driver_user_id === selectedDriverId) || { id: "", driver_user_id: selectedDriverId, status: "", invited_at: "" })}</span>
        <span style={{ display: "block", marginTop: 4, fontSize: 11 }}>{[selectedVehicle?.make, selectedVehicle?.model].filter(Boolean).join(" ") || "Vehículo"} · {selectedVehicle?.registration_number || "Matrícula no disponible"}</span>
        <span style={{ display: "block", marginTop: 3, fontSize: 10, color: "#c7cfbd" }}>{selectedMapDriver ? `${selectedMapDriver.latitude.toFixed(5)}, ${selectedMapDriver.longitude.toFixed(5)}` : "Esperando señal GPS reciente"}</span>
        {selectedService && <span style={{ display: "block", marginTop: 3, fontSize: 10, color: "#c7cfbd" }}>{selectedService.phase}: {selectedService.label || "Destino del servicio"}</span>}
        {selectedLocation && <span style={{ display: "block", marginTop: 3, fontSize: 9, color: "#aab39f" }}>GPS: {new Date(selectedLocation.recorded_at).toLocaleString("es-NI")}</span>}
      </div>}
    </div>
    {selectedDriverId && <div style={{ padding: 12, borderRadius: 10, border: "1px solid var(--border, #475569)" }}>
      <b>{names.get(selectedDriverId)?.display_name || "Chofer"} · {fleetStatus(fleet.memberships.find((member) => member.driver_user_id === selectedDriverId) || { id: "", driver_user_id: selectedDriverId, status: "", invited_at: "" })}</b>
      {selectedService ? <p style={{ marginBottom: 0 }}>{selectedService.phase}: {selectedService.label || "Ubicación no disponible"}</p> : <p style={{ marginBottom: 0 }}>No tiene un viaje o entrega activa registrada.</p>}
      {selectedLocation && <small>Última ubicación GPS: {new Date(selectedLocation.recorded_at).toLocaleString("es-NI")}</small>}
    </div>}
    {onlineDrivers.length === 0 && <p>No hay ubicaciones GPS recientes. El mapa permanece disponible y mostrará los vehículos al recibir nuevas posiciones.</p>}
    {loading && fleet.memberships.length === 0 ? <p>Cargando flota…</p> : fleet.memberships.length === 0 ? <p>No hay choferes vinculados todavía.</p> : <div style={{ display: "grid", gap: 10, marginTop: 14 }}>
      {fleet.memberships.map((member) => {
        const driver = names.get(member.driver_user_id);
        const vehicles = fleet.vehicles.filter((vehicle) => vehicle.driver_user_id === member.driver_user_id);
        const location = fleet.locations.find((row) => row.driver_user_id === member.driver_user_id);
        const gpsFresh = Boolean(location && Date.now() - new Date(location.recorded_at).getTime() < 90000);
        const status = member.status === "active" ? "Vinculado" : member.status === "pending" ? "Pendiente de aceptación" : member.status === "rejected" ? "Rechazada" : "Finalizada";
        return <article key={member.id} style={{ padding: 13, border: "1px solid var(--border, #475569)", borderRadius: 12, outline: selectedDriverId === member.driver_user_id ? "2px solid var(--ober-green, #22c55e)" : "none" }}>
          <button type="button" className="ober-corporate-action" onClick={() => setSelectedDriverId(member.driver_user_id)} style={{ marginBottom: 8 }}>Ver ubicación y ruta</button>
          <div style={{ display: "flex", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}><b>{driver?.display_name || "Chofer Ober"}</b><span>{fleetStatus(member)}</span></div>
          <small>Vinculación: {status}</small>
          <small>{driver?.phone_e164 || "Teléfono no disponible"}</small>
          {vehicles.map((vehicle) => {
            const assignment = fleet.assignments.find((row) => row.vehicle_id === vehicle.id);
            const eligible = vehicle.verification_status === "approved" && vehicle.is_active;
            return <div key={vehicle.id} style={{ marginTop: 8 }}>
              <div><b>{[vehicle.make, vehicle.model].filter(Boolean).join(" ") || "Vehículo"}</b><small> · {vehicle.registration_number || "Sin matrícula"} · {eligible ? "Aprobado y activo" : "En revisión o inactivo"}</small></div>
              {assignment
                ? <button type="button" className="ober-corporate-action" disabled={busy} onClick={async () => { setBusy(true); try { const result = await request("PATCH", { action: "unassign_vehicle", id: assignment.id }); setNotice(result.message || "Vehículo retirado."); await refresh(); } catch (error) { setNotice(error instanceof Error ? error.message : "No se pudo retirar el vehículo."); } finally { setBusy(false); } }}>Retirar de la flota</button>
                : member.status === "active" && eligible
                  ? <button type="button" className="ober-corporate-action" disabled={busy} onClick={async () => { setBusy(true); try { const result = await request("POST", { action: "assign_vehicle", driver_user_id: member.driver_user_id, vehicle_id: vehicle.id }); setNotice(result.message || "Vehículo asignado."); await refresh(); } catch (error) { setNotice(error instanceof Error ? error.message : "No se pudo asignar el vehículo."); } finally { setBusy(false); } }}>Asignar a la flota</button>
                  : <small> · La asignación requiere una vinculación aceptada y un vehículo aprobado y activo.</small>}
            </div>;
          })}
          {member.status === "active" && <small style={{ display: "block", marginTop: 6 }}>GPS: {gpsFresh ? "Ubicación reciente" : "Sin ubicación reciente"}</small>}
          {(member.status === "active" || member.status === "pending") && <button type="button" className="ober-corporate-action is-danger" disabled={busy} onClick={() => void revoke(member.id)} style={{ marginTop: 9 }}>{member.status === "pending" ? "Cancelar invitación" : "Finalizar vinculación"}</button>}
        </article>;
      })}
    </div>}
  </section>;
}
