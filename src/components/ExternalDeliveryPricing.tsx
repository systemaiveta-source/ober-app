import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import type { OberSession } from "../lib/auth";
import { supabaseConfig } from "../lib/auth";

type Country = { code: string; name: string };
type City = { id: string; country_code: string; name: string };
type Currency = { code: string; symbol: string; minor_unit: number };
type Rule = {
  id: string; country_code: string; city_id: string | null; currency_code: string; rule_name: string;
  base_fee_minor: number; included_distance_meters: number; per_kilometer_minor: number;
  minimum_fee_minor: number; maximum_fee_minor: number | null; driver_share_basis_points: number;
  enabled: boolean; effective_from: string; effective_until: string | null; updated_at: string;
};
type Audit = { id: string; rule_id: string; action: string; actor_user_id: string | null; occurred_at: string };

export function ExternalDeliveryPricing({ session }: { session: OberSession }) {
  const [countries, setCountries] = useState<Country[]>([]);
  const [cities, setCities] = useState<City[]>([]);
  const [currencies, setCurrencies] = useState<Currency[]>([]);
  const [rules, setRules] = useState<Rule[]>([]);
  const [audit, setAudit] = useState<Audit[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [country, setCountry] = useState("NI");
  const [city, setCity] = useState("");
  const [currency, setCurrency] = useState("NIO");
  const [name, setName] = useState("Tarifa de entregas");
  const [base, setBase] = useState("");
  const [included, setIncluded] = useState("2000");
  const [perKm, setPerKm] = useState("");
  const [minimum, setMinimum] = useState("0");
  const [maximum, setMaximum] = useState("");
  const [driverPercent, setDriverPercent] = useState("85");
  const [enabled, setEnabled] = useState(false);

  const { url, key } = supabaseConfig();
  const headers = useMemo(() => ({ apikey: key, Authorization: `Bearer ${session.access_token}`, "Content-Type": "application/json", Accept: "application/json" }), [key, session.access_token]);
  const request = useCallback(async (path: string, init?: { method?: string; body?: string; headers?: Record<string, string> }) => {
    const response = await fetch(`${url}/rest/v1/${path}`, { ...init, headers: { ...headers, ...(init?.headers || {}) }, cache: "no-store" });
    const body = await response.json().catch(() => []);
    if (!response.ok) throw new Error(body?.message || body?.details || body?.hint || `Error ${response.status}`);
    return body;
  }, [url, headers]);

  const load = useCallback(async () => {
    setError("");
    const [countryRows, cityRows, currencyRows, ruleRows, auditRows] = await Promise.all([
      request("countries?select=code,name&is_enabled=eq.true&order=name.asc"),
      request("cities?select=id,country_code,name&is_enabled=eq.true&order=name.asc"),
      request("currencies?select=code,symbol,minor_unit&is_enabled=eq.true&order=code.asc"),
      request("external_delivery_pricing_rules?select=*&order=country_code.asc,city_id.asc,currency_code.asc,effective_from.desc"),
      request("external_delivery_pricing_audit?select=id,rule_id,action,actor_user_id,occurred_at&order=occurred_at.desc&limit=30"),
    ]);
    setCountries(countryRows); setCities(cityRows); setCurrencies(currencyRows); setRules(ruleRows); setAudit(auditRows);
    if (countryRows.length && !countryRows.some((row: Country) => row.code === country)) setCountry(countryRows[0].code);
    if (currencyRows.length && !currencyRows.some((row: Currency) => row.code === currency)) setCurrency(currencyRows[0].code);
    setLoading(false);
  }, [request, country, currency]);

  useEffect(() => { void load().catch(e => { setError(e instanceof Error ? e.message : "No se pudieron cargar las tarifas."); setLoading(false); }); }, [load]);

  const exponent = currencies.find(item => item.code === currency)?.minor_unit ?? 2;
  const marketCities = cities.filter(item => item.country_code === country);
  const toMinor = (value: string) => Math.round(Number(value || 0) * (10 ** exponent));
  const fromMinor = (value: number) => (Number(value || 0) / (10 ** exponent)).toFixed(exponent);
  const reset = () => {
    setEditingId(null); setName("Tarifa de entregas"); setBase(""); setIncluded("2000"); setPerKm(""); setMinimum("0"); setMaximum(""); setDriverPercent("85"); setEnabled(false); setCity("");
  };
  const edit = (rule: Rule) => {
    setEditingId(rule.id); setCountry(rule.country_code); setCity(rule.city_id || ""); setCurrency(rule.currency_code); setName(rule.rule_name);
    const unit = currencies.find(item => item.code === rule.currency_code)?.minor_unit ?? 2;
    setBase((rule.base_fee_minor / 10 ** unit).toFixed(unit)); setIncluded(String(rule.included_distance_meters));
    setPerKm((rule.per_kilometer_minor / 10 ** unit).toFixed(unit)); setMinimum((rule.minimum_fee_minor / 10 ** unit).toFixed(unit));
    setMaximum(rule.maximum_fee_minor == null ? "" : (rule.maximum_fee_minor / 10 ** unit).toFixed(unit));
    setDriverPercent(String(rule.driver_share_basis_points / 100)); setEnabled(rule.enabled);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };
  const submit = async (event: FormEvent) => {
    event.preventDefault(); setSaving(true); setError(""); setNotice("");
    try {
      const baseMinor = toMinor(base), perKmMinor = toMinor(perKm), minMinor = toMinor(minimum);
      const maxMinor = maximum.trim() ? toMinor(maximum) : null;
      const share = Math.round(Number(driverPercent) * 100);
      if (!name.trim() || !Number.isFinite(baseMinor) || baseMinor < 0 || !Number.isFinite(perKmMinor) || perKmMinor < 0 ||
          !Number.isInteger(Number(included)) || Number(included) < 0 || minMinor < 0 ||
          (maxMinor !== null && maxMinor < minMinor) || !Number.isFinite(share) || share < 0 || share > 10000) {
        throw new Error("Revisa los importes, distancias y el porcentaje del conductor.");
      }
      const payload = {
        country_code: country, city_id: city || null, currency_code: currency, rule_name: name.trim(),
        base_fee_minor: baseMinor, included_distance_meters: Number(included), per_kilometer_minor: perKmMinor,
        minimum_fee_minor: minMinor, maximum_fee_minor: maxMinor, driver_share_basis_points: share,
        enabled, updated_by: session.user.id, ...(editingId ? {} : { created_by: session.user.id }),
      };
      await request(editingId ? `external_delivery_pricing_rules?id=eq.${editingId}` : "external_delivery_pricing_rules", {
        method: editingId ? "PATCH" : "POST", body: JSON.stringify(payload), headers: { Prefer: "return=minimal" },
      });
      setNotice(editingId ? "Tarifa actualizada y registrada en auditoría." : "Tarifa creada y registrada en auditoría.");
      reset(); await load();
    } catch (e) { setError(e instanceof Error ? e.message : "No se pudo guardar la tarifa."); }
    finally { setSaving(false); }
  };
  const toggle = async (rule: Rule) => {
    setError(""); setNotice("");
    try {
      await request(`external_delivery_pricing_rules?id=eq.${rule.id}`, { method: "PATCH", body: JSON.stringify({ enabled: !rule.enabled, updated_by: session.user.id }), headers: { Prefer: "return=minimal" } });
      setNotice(!rule.enabled ? "Tarifa activada." : "Tarifa desactivada."); await load();
    } catch (e) { setError(e instanceof Error ? e.message : "No se pudo cambiar el estado."); }
  };

  if (loading) return <div className="ober-admin-empty">Cargando reglas de tarifas de entrega…</div>;
  return <div style={{ display: "grid", gap: 18 }}>
    <div className="ober-admin-section-intro"><h2>Tarifas de OBER Delivery</h2><p>Configura precios por país, ciudad y moneda. El importe se calcula en el servidor según la distancia GPS y se conserva como copia en cada entrega aceptada. No hay una tarifa predeterminada automática.</p></div>
    {error && <div className="ober-admin-alert" role="alert">{error}</div>}
    {notice && <div className="ober-admin-alert" role="status">{notice}</div>}
    <form className="ober-admin-card" onSubmit={submit} style={{ display: "grid", gap: 12 }}>
      <div className="ober-admin-card-head"><div><span className="ober-admin-kicker">CONFIGURACIÓN ADMINISTRABLE</span><h3>{editingId ? "Editar tarifa" : "Crear tarifa"}</h3></div>{editingId && <button type="button" onClick={reset}>Cancelar edición</button>}</div>
      <label>Nombre de la regla<input value={name} onChange={e => setName(e.target.value)} required maxLength={120} /></label>
      <div className="ober-admin-status-grid">
        <label>País<select value={country} onChange={e => { setCountry(e.target.value); setCity(""); }} required>{countries.map(c => <option key={c.code} value={c.code}>{c.name}</option>)}</select></label>
        <label>Ciudad<select value={city} onChange={e => setCity(e.target.value)}><option value="">Todas las ciudades del país</option>{marketCities.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
        <label>Moneda<select value={currency} onChange={e => setCurrency(e.target.value)} required>{currencies.map(c => <option key={c.code} value={c.code}>{c.code} · {c.symbol}</option>)}</select></label>
      </div>
      <div className="ober-admin-status-grid">
        <label>Tarifa base ({currency})<input type="number" min="0" step={1 / 10 ** exponent} value={base} onChange={e => setBase(e.target.value)} required /></label>
        <label>Distancia incluida (metros)<input type="number" min="0" step="1" value={included} onChange={e => setIncluded(e.target.value)} required /></label>
        <label>Precio por km adicional ({currency})<input type="number" min="0" step={1 / 10 ** exponent} value={perKm} onChange={e => setPerKm(e.target.value)} required /></label>
        <label>Tarifa mínima ({currency})<input type="number" min="0" step={1 / 10 ** exponent} value={minimum} onChange={e => setMinimum(e.target.value)} required /></label>
        <label>Tarifa máxima ({currency}, opcional)<input type="number" min="0" step={1 / 10 ** exponent} value={maximum} onChange={e => setMaximum(e.target.value)} /></label>
        <label>Porcentaje para el conductor (%)<input type="number" min="0" max="100" step="0.01" value={driverPercent} onChange={e => setDriverPercent(e.target.value)} required /></label>
      </div>
      <label style={{ display: "flex", alignItems: "center", gap: 9 }}><input type="checkbox" checked={enabled} onChange={e => setEnabled(e.target.checked)} /> Activar esta regla al guardar</label>
      <p className="ober-admin-muted">Los importes se guardan en unidades menores de la moneda. El porcentaje restante se registra como ingreso de plataforma. Las reglas de ciudad tienen prioridad sobre las reglas generales del país.</p>
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}><button type="submit" disabled={saving}>{saving ? "Guardando…" : editingId ? "Guardar cambios" : "Crear tarifa"}</button><button type="button" onClick={reset}>Limpiar</button></div>
    </form>
    <article className="ober-admin-card"><div className="ober-admin-card-head"><div><span className="ober-admin-kicker">REGLAS REGISTRADAS</span><h3>Tarifas por mercado</h3></div><button onClick={() => void load()}>↻ Actualizar</button></div>
      <div className="ober-admin-table-wrap"><table><thead><tr><th>Mercado</th><th>Regla</th><th>Base / km</th><th>Distancia incluida</th><th>Conductor / OBER</th><th>Vigencia / estado</th><th>Acciones</th></tr></thead><tbody>
        {rules.map(rule => { const c = countries.find(item => item.code === rule.country_code); const cityLabel = cities.find(item => item.id === rule.city_id)?.name || "Todo el país"; return <tr key={rule.id}><td><b>{c?.name || rule.country_code}</b><small>{cityLabel} · {rule.currency_code}</small></td><td>{rule.rule_name}<small>{rule.id.slice(0, 8)}</small></td><td>{fromMinor(rule.base_fee_minor)} / {fromMinor(rule.per_kilometer_minor)}</td><td>{rule.included_distance_meters} m</td><td>{(rule.driver_share_basis_points / 100).toFixed(2)}% / {(100 - rule.driver_share_basis_points / 100).toFixed(2)}%</td><td>{rule.enabled ? "Activa" : "Inactiva"}<small>{new Date(rule.effective_from).toLocaleDateString("es-NI")}</small></td><td><div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}><button onClick={() => edit(rule)}>Editar</button><button onClick={() => void toggle(rule)}>{rule.enabled ? "Desactivar" : "Activar"}</button></div></td></tr>; })}
      </tbody></table>{!rules.length && <div className="ober-admin-empty">Todavía no hay tarifas. Crea una regla para habilitar cotizaciones de entrega.</div>}</div>
    </article>
    <article className="ober-admin-card"><div className="ober-admin-card-head"><div><span className="ober-admin-kicker">CONTROL Y TRAZABILIDAD</span><h3>Auditoría de cambios</h3></div></div>
      <div className="ober-admin-table-wrap"><table><thead><tr><th>Fecha</th><th>Acción</th><th>ID de tarifa</th><th>Administrador</th></tr></thead><tbody>{audit.map(item => <tr key={item.id}><td>{new Date(item.occurred_at).toLocaleString("es-NI")}</td><td>{item.action}</td><td>{item.rule_id}</td><td>{item.actor_user_id || "Sistema"}</td></tr>)}</tbody></table>{!audit.length && <div className="ober-admin-empty">No hay cambios registrados todavía.</div>}</div>
    </article>
  </div>;
}
