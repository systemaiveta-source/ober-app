import { useCallback, useEffect, useMemo, useState } from "react";
import type { OberSession } from "../lib/auth";
import { supabaseConfig } from "../lib/auth";
import { GlobalFleetMonitor } from "./GlobalFleetMonitor";

type Country = { code: string; name: string; is_enabled: boolean };
type Market = { country_code: string; is_enabled: boolean; default_currency_code: string | null; enabled_service_codes: string[] | null };
const panel: React.CSSProperties = { background: "#101d2c", border: "1px solid #26384b", borderRadius: 16, padding: 16, minWidth: 0 };
const muted: React.CSSProperties = { color: "#94a3b8", fontSize: 12 };

export function InternationalControlCenter({ session, onOpenCountry }: { session: OberSession; onOpenCountry: (code: string) => void }) {
  const [countries, setCountries] = useState<Country[]>([]);
  const [markets, setMarkets] = useState<Market[]>([]);
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const refresh = useCallback(async () => {
    setLoading(true); setError("");
    try {
      const { url, key } = supabaseConfig();
      const headers = { apikey: key, Authorization: "Bearer " + session.access_token, Accept: "application/json" };
      const [countryResponse, marketResponse] = await Promise.all([
        fetch(url + "/rest/v1/countries?select=code,name,is_enabled&order=name.asc", { headers, cache: "no-store" }),
        fetch(url + "/rest/v1/market_settings?select=country_code,is_enabled,default_currency_code,enabled_service_codes", { headers, cache: "no-store" }),
      ]);
      const [countryRows, marketRows] = await Promise.all([countryResponse.json().catch(() => []), marketResponse.json().catch(() => [])]);
      if (!countryResponse.ok || !marketResponse.ok) throw new Error("No se pudo cargar el registro de mercados internacionales. Verifica los permisos del superadministrador.");
      setCountries(Array.isArray(countryRows) ? countryRows : []);
      setMarkets(Array.isArray(marketRows) ? marketRows : []);
      setUpdatedAt(new Date());
    } catch (cause) { setError(cause instanceof Error ? cause.message : "No se pudo actualizar el centro internacional."); }
    finally { setLoading(false); }
  }, [session.access_token]);
  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => { if (document.visibilityState === "visible" && navigator.onLine) void refresh(); }, 30000);
    return () => window.clearInterval(timer);
  }, [refresh]);
  const marketByCode = useMemo(() => new Map(markets.map((market) => [market.country_code.trim().toUpperCase(), market])), [markets]);
  const enabled = countries.filter((country) => country.is_enabled && marketByCode.get(country.code.trim().toUpperCase())?.is_enabled);
  const incomplete = countries.filter((country) => country.is_enabled && !marketByCode.get(country.code.trim().toUpperCase())?.is_enabled);
  const filtered = countries.filter((country) => !query || (country.name + " " + country.code).toLowerCase().includes(query.toLowerCase()));
  return <section style={{ display: "grid", gap: 14, color: "#e5edf6", minWidth: 0 }}>
    <header style={panel}><span style={{ color: "#38bdf8", fontSize: 10, fontWeight: 900, letterSpacing: 1.5 }}>SUPERADMINISTRADOR · CONTROL GLOBAL</span><h2 style={{ margin: "6px 0" }}>Centro de control internacional</h2><p style={{ ...muted, margin: 0 }}>Vista central de los mercados de Ober. Selecciona un país para abrir sus operaciones, indicadores, conductores, vehículos, viajes y GPS reciente.</p></header>
    {error && <div role="alert" style={{ ...panel, borderColor: "#7f1d1d", color: "#fda4af" }}>{error}</div>}
    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(150px,1fr))", gap: 9 }}>
      <article style={panel}><small style={muted}>Países registrados</small><div style={{ fontSize: 28, fontWeight: 900 }}>{countries.length}</div></article>
      <article style={panel}><small style={muted}>Mercados activos</small><div style={{ fontSize: 28, fontWeight: 900, color: "#86efac" }}>{enabled.length}</div></article>
      <article style={panel}><small style={muted}>Configuración pendiente</small><div style={{ fontSize: 28, fontWeight: 900, color: incomplete.length ? "#fbbf24" : "#86efac" }}>{incomplete.length}</div></article>
    </div>
    <article style={{ ...panel, display: "grid", gap: 10 }}>
      <div><h3 style={{ margin: "0 0 4px" }}>Mapa mundial de la flota</h3><small style={muted}>Ubicaciones GPS y actividad de conductores autorizadas para el superadministrador.</small></div>
      <div style={{ minHeight: 470, overflow: "hidden", borderRadius: 12 }}><GlobalFleetMonitor session={session} /></div>
    </article>
    <article style={{ ...panel, display: "grid", gap: 10 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}><div><h3 style={{ margin: "0 0 4px" }}>Operaciones por país</h3><small style={muted}>{enabled.length} mercados activos · {incomplete.length} con configuración pendiente</small></div><input aria-label="Buscar país" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Buscar país o código…" style={{ minWidth: 190, maxWidth: "100%", padding: 10, borderRadius: 9, border: "1px solid #34495e", background: "#0a1421", color: "#edf4fb" }} /></div>
      {loading && !countries.length && <p style={muted}>Cargando países y mercados…</p>}
      {filtered.map((country) => {
        const code = country.code.trim().toUpperCase(); const market = marketByCode.get(code);
        const active = country.is_enabled && !!market?.is_enabled;
        return <div key={code} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap", borderTop: "1px solid #26384b", paddingTop: 11 }}>
          <div><b>{country.name}</b><small style={{ display: "block", ...muted }}>{code} · {market?.default_currency_code || "Moneda pendiente"} · {(market?.enabled_service_codes || []).length} servicios configurados</small></div>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}><span style={{ color: active ? "#86efac" : "#fbbf24", fontSize: 11, fontWeight: 800 }}>{active ? "Mercado activo" : country.is_enabled ? "Configuración pendiente" : "Deshabilitado"}</span><button disabled={!active} onClick={() => onOpenCountry(code)} style={{ border: "1px solid #34536c", borderRadius: 9, padding: "9px 12px", background: active ? "#17384a" : "#17212d", color: active ? "#c9f3ff" : "#718096", fontWeight: 800, cursor: active ? "pointer" : "not-allowed" }}>Abrir dashboard ↗</button></div>
        </div>;
      })}
      {!filtered.length && <p style={muted}>No hay países que coincidan con la búsqueda.</p>}
      <small style={muted}>Última actualización: {updatedAt?.toLocaleTimeString("es-NI") || "—"} · Actualización automática cada 30 segundos.</small>
      <button onClick={() => void refresh()} disabled={loading} style={{ justifySelf: "start", border: "1px solid #34495e", borderRadius: 9, padding: "9px 12px", background: "#17283a", color: "#e5edf6", fontWeight: 750 }}>↻ Actualizar mercados</button>
    </article>
  </section>;
}
