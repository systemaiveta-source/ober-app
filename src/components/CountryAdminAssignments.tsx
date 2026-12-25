import { useCallback, useEffect, useState } from "react";
import type { OberSession } from "../lib/auth";
import { supabaseConfig } from "../lib/auth";

type Country = { code: string; name: string };
type AdminUser = { id: string; email?: string; display_name?: string };
type Assignment = { id: string; user_id: string; country_code: string; created_at?: string };

const panel: React.CSSProperties = { background: "#101d2c", border: "1px solid #26384b", borderRadius: 16, padding: 16, minWidth: 0 };
const field: React.CSSProperties = { width: "100%", boxSizing: "border-box", padding: "11px 12px", borderRadius: 10, border: "1px solid #34495e", background: "#0a1421", color: "#edf4fb", minWidth: 0 };
const primary: React.CSSProperties = { border: 0, borderRadius: 10, padding: "11px 15px", background: "#38bdf8", color: "#07131f", fontWeight: 850, cursor: "pointer" };
const secondary: React.CSSProperties = { border: "1px solid #34495e", borderRadius: 10, padding: "9px 12px", background: "#17283a", color: "#e5edf6", fontWeight: 750, cursor: "pointer" };

export function CountryAdminAssignments({ session }: { session: OberSession }) {
  const [countries, setCountries] = useState<Country[]>([]);
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [userId, setUserId] = useState("");
  const [countryCode, setCountryCode] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const refresh = useCallback(async () => {
    setError("");
    const { url, key } = supabaseConfig();
    const headers = { apikey: key, Authorization: "Bearer " + session.access_token, Accept: "application/json" };
    const [countryResponse, roleResponse, directoryResponse] = await Promise.all([
      fetch(url + "/rest/v1/countries?select=code,name&is_enabled=eq.true&order=name.asc", { headers, cache: "no-store" }),
      fetch(url + "/rest/v1/user_roles?select=id,user_id,country_code,created_at&role=eq.country_admin&city_id=is.null&order=created_at.desc", { headers, cache: "no-store" }),
      fetch(url + "/functions/v1/admin-user-directory", { headers, cache: "no-store" }),
    ]);
    const [countryBody, roleBody, directoryBody] = await Promise.all([
      countryResponse.json().catch(() => []), roleResponse.json().catch(() => []), directoryResponse.json().catch(() => ({})),
    ]);
    if (!countryResponse.ok || !roleResponse.ok || !directoryResponse.ok) {
      throw new Error(directoryBody.error || "No se pudo cargar el directorio de administradores nacionales.");
    }
    setCountries(Array.isArray(countryBody) ? countryBody : []);
    setAssignments(Array.isArray(roleBody) ? roleBody : []);
    setUsers(Array.isArray(directoryBody.users) ? directoryBody.users : []);
    setCountryCode((current) => current || countryBody[0]?.code || "");
  }, [session.access_token]);

  useEffect(() => { void refresh().catch((cause) => setError(cause instanceof Error ? cause.message : "No se pudo cargar la información.")); }, [refresh]);

  async function callRpc(name: string, args: Record<string, string>) {
    const { url, key } = supabaseConfig();
    const response = await fetch(url + "/rest/v1/rpc/" + name, {
      method: "POST",
      headers: { apikey: key, Authorization: "Bearer " + session.access_token, "Content-Type": "application/json" },
      body: JSON.stringify(args), cache: "no-store",
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.message || body.error || "No se pudo completar la asignación.");
    return body;
  }

  async function assign() {
    if (!userId || !countryCode) { setError("Selecciona un usuario y un país."); return; }
    setBusy("assign"); setError(""); setNotice("");
    try {
      await callRpc("ober_admin_assign_country_admin", { p_user_id: userId, p_country_code: countryCode });
      setNotice("Administrador nacional asignado correctamente.");
      await refresh();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "No se pudo asignar el administrador."); }
    finally { setBusy(""); }
  }

  async function revoke(assignment: Assignment) {
    setBusy(assignment.id); setError(""); setNotice("");
    try {
      await callRpc("ober_admin_revoke_country_admin", { p_user_id: assignment.user_id, p_country_code: assignment.country_code });
      setNotice("Acceso nacional revocado.");
      await refresh();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "No se pudo revocar el acceso."); }
    finally { setBusy(""); }
  }

  const userLabel = (id: string) => {
    const user = users.find((item) => item.id === id);
    return user?.display_name || user?.email || id;
  };

  return <section style={{ display: "grid", gap: 14, color: "#e5edf6", minWidth: 0 }}>
    <header style={panel}>
      <span style={{ color: "#38bdf8", fontSize: 10, fontWeight: 900, letterSpacing: 1.5 }}>CONTROL DE ACCESO POR PAÍS</span>
      <h2 style={{ margin: "6px 0" }}>Administradores nacionales</h2>
      <p style={{ color: "#94a3b8", margin: 0, fontSize: 13 }}>Asigna cuentas con permiso de solo lectura para monitorear un país. No reciben acceso global ni pueden aprobar pagos, modificar tarifas o administrar otros países.</p>
    </header>
    {error && <div role="alert" style={{ ...panel, borderColor: "#7f1d1d", color: "#fda4af" }}>{error}</div>}
    {notice && <div role="status" style={{ ...panel, borderColor: "#166534", color: "#86efac" }}>{notice}</div>}
    <article style={{ ...panel, display: "grid", gap: 12 }}>
      <h3 style={{ margin: 0 }}>Asignar nuevo administrador</h3>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(220px,1fr))", gap: 10 }}>
        <label style={{ display: "grid", gap: 6, fontSize: 12, color: "#a9bbce" }}>Cuenta de usuario
          <select style={field} value={userId} onChange={(event) => setUserId(event.target.value)}>
            <option value="">Selecciona una cuenta</option>
            {users.map((user) => <option key={user.id} value={user.id}>{user.display_name || user.email || user.id}</option>)}
          </select>
        </label>
        <label style={{ display: "grid", gap: 6, fontSize: 12, color: "#a9bbce" }}>País asignado
          <select style={field} value={countryCode} onChange={(event) => setCountryCode(event.target.value)}>
            <option value="">Selecciona un país</option>
            {countries.map((country) => <option key={country.code} value={country.code}>{country.name} ({country.code})</option>)}
          </select>
        </label>
      </div>
      <div><button style={primary} onClick={() => void assign()} disabled={busy === "assign" || !userId || !countryCode}>{busy === "assign" ? "Asignando…" : "Asignar acceso nacional"}</button></div>
    </article>
    <article style={{ ...panel, display: "grid", gap: 10 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <h3 style={{ margin: 0 }}>Asignaciones activas</h3>
        <button style={secondary} onClick={() => void refresh().catch((cause) => setError(cause instanceof Error ? cause.message : "Error"))}>↻ Actualizar</button>
      </div>
      {assignments.map((assignment) => <div key={assignment.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap", borderTop: "1px solid #26384b", paddingTop: 10 }}>
        <div><b>{userLabel(assignment.user_id)}</b><small style={{ display: "block", color: "#94a3b8" }}>{countries.find((country) => country.code === assignment.country_code)?.name || assignment.country_code} · {assignment.country_code}</small></div>
        <button style={secondary} onClick={() => void revoke(assignment)} disabled={busy === assignment.id}>{busy === assignment.id ? "Revocando…" : "Revocar acceso"}</button>
      </div>)}
      {!assignments.length && <small style={{ color: "#94a3b8" }}>Todavía no hay administradores nacionales asignados.</small>}
    </article>
  </section>;
}
