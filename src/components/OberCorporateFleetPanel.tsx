import { useCallback, useEffect, useState, type FormEvent } from "react";
import type { OberSession } from "../lib/auth";
import { getCurrentSession, supabaseConfig } from "../lib/auth";
import { LiveMap, type MapLocation } from "./LiveMap";

type Member = { id: string; driver_user_id: string; status: string; invited_at: string };
type Driver = { id: string; display_name: string; phone_e164: string | null };
type Vehicle = { id: string; driver_user_id: string; service_code: string; make: string | null; model: string | null; registration_number: string | null; is_active: boolean; verification_status: string };
type Location = { driver_user_id: string; latitude: number; longitude: number; recorded_at: string };
type Assignment = { id: string; driver_user_id: string; vehicle_id: string; status: string };
type Fleet = { memberships: Member[]; drivers: Driver[]; vehicles: Vehicle[]; locations: Location[]; assignments: Assignment[] };

export function OberCorporateFleetPanel({ session, enabled }: { session: OberSession; enabled: boolean }) {
  const [fleet, setFleet] = useState<Fleet>({ memberships: [], drivers: [], vehicles: [], locations: [], assignments: [] });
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
      setFleet({ memberships: data.memberships ?? [], drivers: data.drivers ?? [], vehicles: data.vehicles ?? [], locations: data.locations ?? [], assignments: data.assignments ?? [] });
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
  const onlineDrivers: MapLocation[] = fleet.locations.filter((location) => Date.now() - new Date(location.recorded_at).getTime() <= 90000).map((location) => ({
    id: location.driver_user_id,
    label: names.get(location.driver_user_id)?.display_name || "Chofer de la empresa",
    latitude: Number(location.latitude),
    longitude: Number(location.longitude),
    vehicleType: fleet.vehicles.find((vehicle) => vehicle.driver_user_id === location.driver_user_id)?.service_code || "taxi",
  })).filter((location) => Number.isFinite(location.latitude) && Number.isFinite(location.longitude));
  return <section className="ober-admin-card" style={{ marginTop: 18 }}>
    <div className="ober-admin-card-head"><div><span className="ober-admin-kicker">FLOTA CORPORATIVA</span><h2>Choferes y vehículos</h2></div><button type="button" className="ober-corporate-action" onClick={() => void refresh()} disabled={loading}>{loading ? "Actualizando…" : "Actualizar"}</button></div>
    <p>Vincula una cuenta de chofer existente. La invitación requiere aceptación desde la aplicación de ese chofer; sus billeteras, vehículos y actividad de Ober se conservan.</p>
    <form onSubmit={invite} style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
      <input type="email" required value={email} onChange={(event) => setEmail(event.target.value)} placeholder="Correo de la cuenta del chofer" aria-label="Correo del chofer" style={{ flex: "1 1 250px", minWidth: 0, padding: 12, borderRadius: 10, border: "1px solid #475569", background: "var(--card-bg, #111827)", color: "inherit" }} />
      <button type="submit" className="ober-corporate-action is-primary" disabled={busy || !enabled}>{busy ? "Procesando…" : "Enviar invitación"}</button>
    </form>
    {notice && <p role="status" aria-live="polite">{notice}</p>}
    <h3 style={{ marginTop: 18 }}>Ubicación en vivo de la flota</h3>
    <div style={{ width: "100%", height: 600, minHeight: 440, overflow: "hidden", borderRadius: 14 }}><LiveMap onlineDrivers={onlineDrivers} /></div>
    {onlineDrivers.length === 0 && <p>No hay ubicaciones recientes de choferes vinculados. El mapa de calles permanece visible y mostrará sus vehículos cuando las aplicaciones envíen GPS.</p>}
    {loading && fleet.memberships.length === 0 ? <p>Cargando flota…</p> : fleet.memberships.length === 0 ? <p>No hay choferes vinculados todavía.</p> : <div style={{ display: "grid", gap: 10, marginTop: 14 }}>
      {fleet.memberships.map((member) => {
        const driver = names.get(member.driver_user_id);
        const vehicles = fleet.vehicles.filter((vehicle) => vehicle.driver_user_id === member.driver_user_id);
        const location = fleet.locations.find((row) => row.driver_user_id === member.driver_user_id);
        const gpsFresh = Boolean(location && Date.now() - new Date(location.recorded_at).getTime() < 90000);
        const status = member.status === "active" ? "Vinculado" : member.status === "pending" ? "Pendiente de aceptación" : member.status === "rejected" ? "Rechazada" : "Finalizada";
        return <article key={member.id} style={{ padding: 13, border: "1px solid var(--border, #475569)", borderRadius: 12 }}>
          <div style={{ display: "flex", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}><b>{driver?.display_name || "Chofer Ober"}</b><span>{status}</span></div>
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
