import { useCallback, useEffect, useMemo, useState, type CSSProperties } from "react";
import { toSpanishMessage } from "../lib/locale";
import type { OberSession } from "../lib/auth";
import { supabaseConfig } from "../lib/auth";
import { rateForScope } from "../lib/fare-scope";
import { announceFareRateChange, subscribeFareRateChanges } from "../lib/fare-rate-events";
import { loadMarketCatalog, type MarketCity } from "../lib/ride";
import { TaxiCategoryCommissionSettings } from "./TaxiCategoryCommissionSettings";

type Row = Record<string, any>;
type ServiceCode = "taxi" | "moto_taxi" | "delivery" | "package";
type Country = { code: string; name: string; default_currency_code: string | null; default_locale?: string; is_enabled?: boolean };
type Currency = { code: string; name: string; symbol: string; minor_unit: number };
type Market = { country_code: string; is_enabled: boolean; default_currency_code: string; settlement_currency_code: string; accepted_driver_currency_codes: string[]; default_locale: string; driver_dispatch_radius_km: number; enabled_service_codes?: ServiceCode[] };
type SurgeSetting = { id?: string; country_code: string; city_id: string | null; service_code: ServiceCode; is_enabled: boolean; max_multiplier: number; demand_window_minutes: number; driver_location_fresh_seconds: number; zone_cell_degrees: number };
type Rate = { id: string; country_code: string; city_id: string | null; effective_from?: string | null; effective_until?: string | null; service_code: ServiceCode; vehicle_category?: string | null; currency_code: string; currency_exponent: number; base_fare_minor: number; booking_fee_minor: number; per_kilometer_minor: number; per_minute_minor: number; minimum_fare_minor: number; rounding_increment_minor: number; surge_multiplier: number; is_active: boolean };
type Snapshot = { profiles: Row[]; drivers: Row[]; vehicles: Row[]; rides: Row[]; applications: Row[]; locations: Row[]; topups: Row[] };
const serviceItems: { code: ServiceCode; title: string; subtitle: string; icon: string }[] = [
  { code: "taxi", title: "Taxi", subtitle: "Viajes en automóvil", icon: "🚕" },
  { code: "moto_taxi", title: "Moto Taxi", subtitle: "Viajes en motocicleta", icon: "🏍️" },
  { code: "delivery", title: "Entregas", subtitle: "Comida y compras", icon: "🛍️" },
  { code: "package", title: "Envíos", subtitle: "Paquetes y documentos", icon: "📦" },
];
const emptySnapshot: Snapshot = { profiles: [], drivers: [], vehicles: [], rides: [], applications: [], locations: [], topups: [] };
const defaultFare = { base_fare_minor: 7000, booking_fee_minor: 0, per_kilometer_minor: 1500, per_minute_minor: 100, minimum_fare_minor: 10000, rounding_increment_minor: 100, surge_multiplier: 1 };

async function edge(session: OberSession, action: "GET" | "POST", body?: Row) {
  const { url, key } = supabaseConfig();
  const response = await fetch(url + "/functions/v1/manage-market-settings", {
    method: action,
    headers: { apikey: key, Authorization: "Bearer " + session.access_token, ...(body ? { "Content-Type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
    cache: "no-store",
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(toSpanishMessage(data.error, "No se pudo guardar la configuración del país."));
  return data;
}
async function ratesRequest(session: OberSession, method: "GET" | "POST", body?: Row) {
  const { url, key } = supabaseConfig();
  const response = await fetch(url + "/functions/v1/manage-fare-rates", {
    method, headers: { apikey: key, Authorization: "Bearer " + session.access_token, ...(body ? { "Content-Type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}), cache: "no-store",
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(toSpanishMessage(data.error, "No se pudieron guardar las tarifas."));
  return data;
}
function major(minor: number, exponent: number) { return (Number(minor || 0) / 10 ** exponent).toFixed(exponent); }
function minor(value: string, exponent: number) { const n = Number(value); if (!Number.isFinite(n) || n < 0) throw new Error("Ingresa importes válidos y no negativos."); return Math.round(n * 10 ** exponent); }
function money(minorValue: number, code: string, exponent: number) {
  try { return new Intl.NumberFormat("es-NI", { style: "currency", currency: code, minimumFractionDigits: exponent, maximumFractionDigits: exponent }).format(minorValue / 10 ** exponent); }
  catch { return major(minorValue, exponent) + " " + code; }
}
const card: CSSProperties = { background: "#101d2c", border: "1px solid #26384b", borderRadius: 16, padding: 16, minWidth: 0 };
const field: CSSProperties = { width: "100%", boxSizing: "border-box", padding: "11px 12px", borderRadius: 10, border: "1px solid #34495e", background: "#0a1421", color: "#edf4fb", minWidth: 0 };
const primary: CSSProperties = { border: 0, borderRadius: 10, padding: "11px 15px", background: "#38bdf8", color: "#07131f", fontWeight: 850, cursor: "pointer" };
const secondary: CSSProperties = { border: "1px solid #34495e", borderRadius: 10, padding: "10px 13px", background: "#17283a", color: "#e5edf6", fontWeight: 750, cursor: "pointer" };

export function CountryManagement({ session, initialTab = "configuration" }: { session: OberSession | null; initialTab?: "configuration" | "pricing" | "dynamic" | "monitoring" }) {
  const [countries, setCountries] = useState<Country[]>([]);
  const [currencies, setCurrencies] = useState<Currency[]>([]);
  const [markets, setMarkets] = useState<Market[]>([]);
  const [rates, setRates] = useState<Rate[]>([]);
  const [selectedCode, setSelectedCode] = useState("");
  const [search, setSearch] = useState("");
  const [enabledServices, setEnabledServices] = useState<ServiceCode[]>([]);
  const [marketEnabled, setMarketEnabled] = useState(false);
  const [currency, setCurrency] = useState("NIO");
  const [settlement, setSettlement] = useState("NIO");
  const [acceptedCurrencies, setAcceptedCurrencies] = useState<string[]>(["NIO"]);
  const [radius, setRadius] = useState("25");
  const [locale, setLocale] = useState("es");
  const [selectedService, setSelectedService] = useState<ServiceCode>("taxi");
  const [selectedTaxiCategory, setSelectedTaxiCategory] = useState("economico");
  // "" = country-wide card (city_id null); otherwise the city card, which takes priority in quotes.
  const [scopeCityId, setScopeCityId] = useState("");
  const [cities, setCities] = useState<MarketCity[]>([]);
  useEffect(() => { loadMarketCatalog().then((c) => setCities(c.cities)).catch(() => setCities([])); }, []);
  useEffect(() => { setScopeCityId(""); }, [selectedCode]);
  const [countryTab, setCountryTab] = useState<"configuration" | "pricing" | "dynamic" | "monitoring">(initialTab);
  const [surgeSettings, setSurgeSettings] = useState<SurgeSetting[]>([]);
  const [surgeForm, setSurgeForm] = useState({ enabled: true, cap: "2", window: "10", gps: "90", cell: "0.01" });
  const [fare, setFare] = useState<Record<string, string>>({ base: "70", booking: "0", km: "15", minute: "1", minimum: "100", rounding: "1", surge: "1" });
  const [snapshot, setSnapshot] = useState<Snapshot>(emptySnapshot);
  const [loading, setLoading] = useState(true);
  const [monitorLoading, setMonitorLoading] = useState(false);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);

  const refresh = useCallback(async () => {
    if (!session) return;
    setLoading(true); setError("");
    try {
      const [marketData, rateData] = await Promise.all([edge(session, "GET"), ratesRequest(session, "GET")]);
      setCountries(marketData.countries || []);
      setCurrencies(marketData.currencies || []);
      setMarkets(marketData.markets || []);
      setRates(rateData.rates || []);
      setUpdatedAt(new Date());
      setSelectedCode((current: string) => current || marketData.markets?.[0]?.country_code || marketData.countries?.[0]?.code || "");
    } catch (e) { setError(toSpanishMessage(e, "No se pudo cargar el catálogo de países.")); }
    finally { setLoading(false); }
  }, [session?.access_token, session?.user.id]);

  useEffect(() => { void refresh(); }, [refresh]);
  // Other admins or devices announce saved rate cards; refetch (debounced) so rates/currentRate stay current.
  useEffect(() => {
    if (!session) return;
    let pending: number | undefined;
    const stop = subscribeFareRateChanges(() => {
      if (pending !== undefined) window.clearTimeout(pending);
      pending = window.setTimeout(() => { pending = undefined; void refresh(); }, 800);
    });
    return () => { if (pending !== undefined) window.clearTimeout(pending); stop(); };
  }, [refresh]);

  const selectedCountry = countries.find(c => c.code === selectedCode) || null;
  const selectedMarket = markets.find(m => m.country_code === selectedCode) || null;
  const selectedRates = rates.filter(r => r.country_code === selectedCode);
  const exponent = currencies.find(c => c.code === currency)?.minor_unit ?? 2;
  const filteredCountries = useMemo(() => countries.filter(c => (c.name + " " + c.code).toLowerCase().includes(search.toLowerCase())), [countries, search]);
  const scopeCityIdOrNull = scopeCityId || null;
  const countryCities = cities.filter(c => c.country_code === selectedCode).sort((a, b) => a.name.localeCompare(b.name, "es"));
  const citiesWithRates = new Set(selectedRates.filter(r => r.city_id).map(r => r.city_id));
  const scopeName = scopeCityId ? (countryCities.find(c => c.id === scopeCityId)?.name || "Ciudad") : "Todo el país";
  const rateInScope = (service: ServiceCode) => rateForScope(selectedRates.filter(r => r.service_code !== service || (service === "taxi" ? (r.vehicle_category ?? "economico") === selectedTaxiCategory : r.vehicle_category == null)), { countryCode: selectedCode, cityId: scopeCityIdOrNull, serviceCode: service, currencyCode: currency });
  const currentRate = rateInScope(selectedService);
  const serviceActive = (code: ServiceCode) => enabledServices.includes(code);

  useEffect(() => {
    if (!selectedCountry) return;
    const market = markets.find(m => m.country_code === selectedCode);
    const defaultCurrency = market?.default_currency_code || selectedCountry.default_currency_code || currencies[0]?.code || "USD";
    setMarketEnabled(Boolean(market?.is_enabled));
    setEnabledServices((market?.enabled_service_codes || (market?.is_enabled ? ["taxi"] : [])) as ServiceCode[]);
    setCurrency(defaultCurrency);
    setSettlement(market?.settlement_currency_code || defaultCurrency);
    setAcceptedCurrencies(market?.accepted_driver_currency_codes?.length ? market.accepted_driver_currency_codes : [defaultCurrency]);
    setRadius(String(market?.driver_dispatch_radius_km ?? 25));
    setLocale(market?.default_locale || selectedCountry.default_locale || "es");
  }, [selectedCode, markets, countries, currencies]);

  useEffect(() => {
    const rate = currentRate;
    if (!rate) { setFare({ base: "70", booking: "0", km: "15", minute: "1", minimum: "100", rounding: "1", surge: "1" }); return; }
    setFare({ base: major(rate.base_fare_minor, rate.currency_exponent), booking: major(rate.booking_fee_minor, rate.currency_exponent), km: major(rate.per_kilometer_minor, rate.currency_exponent), minute: major(rate.per_minute_minor, rate.currency_exponent), minimum: major(rate.minimum_fare_minor, rate.currency_exponent), rounding: major(rate.rounding_increment_minor, rate.currency_exponent), surge: String(rate.surge_multiplier) });
  }, [selectedCode, selectedService, selectedTaxiCategory, currency, rates, scopeCityId]);

  const loadMonitor = useCallback(async (code: string) => {
    if (!session || !code) return;
    setMonitorLoading(true);
    try {
      const { url, key } = supabaseConfig();
      const paths: [keyof Snapshot, string][] = [
        ["profiles", "profiles?select=id,country_code,created_at&country_code=eq." + code + "&limit=1000"],
        ["drivers", "driver_profiles?select=user_id,country_code,onboarding_status,availability_status,archived_at&country_code=eq." + code + "&limit=1000"],
        ["vehicles", "driver_vehicles?select=id,driver_user_id,is_active,verification_status&limit=2000"],
        ["rides", "ride_requests?select=id,country_code,service_code,status,requested_at,final_fare_minor,estimated_fare_minor,currency_code&country_code=eq." + code + "&order=requested_at.desc&limit=1000"],
        ["applications", "driver_applications?select=id,country_code,status,requested_service,submitted_at&country_code=eq." + code + "&limit=1000"],
        ["locations", "driver_live_locations?select=driver_user_id,recorded_at&order=recorded_at.desc&limit=1000"],
        ["topups", "wallet_topup_requests?select=id,driver_user_id,status,created_at&limit=2000"],
      ];
      const entries = await Promise.all(paths.map(async ([name, path]) => {
        const response = await fetch(url + "/rest/v1/" + path, { headers: { apikey: key, Authorization: "Bearer " + session.access_token }, cache: "no-store" });
        if (!response.ok) throw new Error("No se pudo cargar el monitoreo de " + name + " (" + response.status + ").");
        return [name, await response.json()] as const;
      }));
      setSnapshot(Object.fromEntries(entries) as Snapshot);
      setUpdatedAt(new Date());
    } catch (e) { setError(toSpanishMessage(e, "No se pudo cargar el monitoreo del país.")); }
    finally { setMonitorLoading(false); }
  }, [session?.access_token, session?.user.id]);

  useEffect(() => { if (selectedCode) void loadMonitor(selectedCode); }, [selectedCode, loadMonitor]);

  async function saveMarket(nextEnabled = marketEnabled) {
    if (!session || !selectedCountry) return;
    if (nextEnabled && enabledServices.length === 0) { setError("Activa al menos un servicio antes de habilitar este país."); return; }
    setBusy("market"); setError(""); setNotice("");
    try {
      await edge(session, "POST", { action: "market", country_code: selectedCode, is_enabled: nextEnabled, enabled_service_codes: enabledServices, default_currency_code: currency, settlement_currency_code: settlement, accepted_driver_currency_codes: acceptedCurrencies.includes(currency) ? acceptedCurrencies : [...acceptedCurrencies, currency], driver_dispatch_radius_km: Number(radius), default_locale: locale });
      setMarketEnabled(nextEnabled);
      setNotice(nextEnabled ? "País habilitado con los servicios seleccionados." : "País deshabilitado; su configuración y tarifas se conservaron.");
      await refresh();
    } catch (e) { setError(toSpanishMessage(e, "No se pudo guardar el país.")); }
    finally { setBusy(""); }
  }

  const surgeSetting = surgeSettings.find(s => s.country_code === selectedCode && s.service_code === selectedService && s.city_id === scopeCityIdOrNull) || surgeSettings.find(s => s.country_code === selectedCode && s.service_code === selectedService && s.city_id === null);
  const loadSurgeSettings = useCallback(async () => {
    if (!session) return;
    const { url, key } = supabaseConfig();
    const response = await fetch(url + "/functions/v1/manage-market-surge", { headers: { apikey: key, Authorization: "Bearer " + session.access_token }, cache: "no-store" });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(toSpanishMessage(data.error, "No se pudo cargar la tarifa dinámica."));
    setSurgeSettings(Array.isArray(data.settings) ? data.settings : []);
  }, [session?.access_token, session?.user.id]);

  useEffect(() => {
    void loadSurgeSettings().catch(e => setError(toSpanishMessage(e, "No se pudo cargar la tarifa dinámica.")));
  }, [loadSurgeSettings]);

  useEffect(() => {
    if (!surgeSetting) {
      setSurgeForm({ enabled: true, cap: "2", window: "10", gps: "90", cell: "0.01" });
      return;
    }
    setSurgeForm({ enabled: surgeSetting.is_enabled, cap: String(surgeSetting.max_multiplier), window: String(surgeSetting.demand_window_minutes), gps: String(surgeSetting.driver_location_fresh_seconds), cell: String(surgeSetting.zone_cell_degrees) });
  }, [selectedCode, selectedService, scopeCityId, surgeSettings]);

  async function saveSurge() {
    if (!session || !selectedCountry) return;
    setBusy("surge"); setError(""); setNotice("");
    try {
      const { url, key } = supabaseConfig();
      const response = await fetch(url + "/functions/v1/manage-market-surge", {
        method: "POST",
        headers: { apikey: key, Authorization: "Bearer " + session.access_token, "Content-Type": "application/json" },
        body: JSON.stringify({ country_code: selectedCode, city_id: scopeCityIdOrNull, service_code: selectedService, is_enabled: surgeForm.enabled, max_multiplier: Number(surgeForm.cap), demand_window_minutes: Number(surgeForm.window), driver_location_fresh_seconds: Number(surgeForm.gps), zone_cell_degrees: Number(surgeForm.cell) }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(toSpanishMessage(data.error, "No se pudo guardar la tarifa dinámica."));
      await loadSurgeSettings();
      setNotice("Tarifa dinámica guardada para " + selectedCountry.name + " · " + serviceItems.find(s => s.code === selectedService)?.title + " · " + scopeName + ".");
    } catch (e) { setError(toSpanishMessage(e, "No se pudo guardar la tarifa dinámica.")); }
    finally { setBusy(""); }
  }

  async function saveFare() {
    if (!session || !selectedCountry) return;
    setBusy("fare"); setError(""); setNotice("");
    try {
      const body = { ...(currentRate?.id ? { id: currentRate.id } : { country_code: selectedCode, city_id: scopeCityIdOrNull, service_code: selectedService, ...(selectedService === "taxi" ? { vehicle_category: selectedTaxiCategory } : {}), currency_code: currency }), base_fare_minor: minor(fare["base"] ?? "0", exponent), booking_fee_minor: minor(fare["booking"] ?? "0", exponent), per_kilometer_minor: minor(fare["km"] ?? "0", exponent), per_minute_minor: minor(fare["minute"] ?? "0", exponent), minimum_fare_minor: minor(fare["minimum"] ?? "0", exponent), rounding_increment_minor: Math.max(1, minor(fare["rounding"] ?? "0", exponent)), surge_multiplier: Math.max(1, Math.min(10, Number(fare["surge"]) || 1)), is_active: true };
      const result = await ratesRequest(session, "POST", body);
      setRates((all: Rate[]) => currentRate ? all.map(r => r.id === currentRate.id ? result.rate : r) : [...all, result.rate]);
      setNotice(serviceItems.find(s => s.code === selectedService)?.title + " guardado para " + scopeName + " (" + selectedCountry.name + "). Las cotizaciones nuevas ya usan este valor.");
      const saved = result.rate as Rate | undefined;
      void announceFareRateChange(session.access_token, { country_code: saved?.country_code ?? selectedCode, city_id: saved ? saved.city_id : scopeCityIdOrNull, service_code: saved?.service_code ?? selectedService, currency_code: saved?.currency_code ?? currency });
      await refresh();
    } catch (e) { setError(toSpanishMessage(e, "No se pudo guardar la tarifa.")); }
    finally { setBusy(""); }
  }

  async function toggleService(code: ServiceCode) {
    const next = serviceActive(code) ? enabledServices.filter(s => s !== code) : [...enabledServices, code];
    setEnabledServices(next);
    if (marketEnabled && next.length === 0) setMarketEnabled(false);
  }

  const countryDriverIds = new Set(snapshot.drivers.map(d => d["user_id"]));
  const countryVehicles = snapshot.vehicles.filter(v => countryDriverIds.has(v["driver_user_id"]));
  const countryTopups = snapshot.topups.filter(t => countryDriverIds.has(t["driver_user_id"]));
  const activeRides = snapshot.rides.filter(r => ["requested", "searching", "accepted", "driver_arriving", "in_progress"].includes(r["status"]));
  const onlineDrivers = snapshot.drivers.filter(d => d["onboarding_status"] === "approved" && d["availability_status"] === "available" && !d["archived_at"]);
  const activeLocations = snapshot.locations.filter(l => countryDriverIds.has(l["driver_user_id"]) && Date.now() - new Date(l["recorded_at"]).getTime() < 120000).length;
  const serviceStats = serviceItems.map(s => ({ ...s, count: snapshot.rides.filter(r => r["service_code"] === s.code).length, active: snapshot.rides.filter(r => r["service_code"] === s.code && ["requested", "searching", "accepted", "driver_arriving", "in_progress"].includes(r["status"])).length }));

  if (!session) return <div style={card}>Inicia sesión con una cuenta administradora.</div>;

  return <section style={{ display: "grid", gap: 16, color: "#e5edf6", minWidth: 0 }}>
    <header style={{ ...card, display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 12 }}>
      <div><span style={{ color: "#38bdf8", fontSize: 10, fontWeight: 900, letterSpacing: 2 }}>Ober Global · Mercados</span><h2 style={{ margin: "6px 0", fontSize: 25 }}>Países y servicios</h2><p style={{ margin: 0, color: "#94a3b8", fontSize: 13 }}>Cada país tiene su propia activación, tarifas y centro de monitoreo.</p></div>
      <button style={secondary} onClick={() => void refresh()} disabled={loading}>↻ Actualizar países</button>
    </header>
    {error && <div role="alert" style={{ ...card, color: "#fda4af", borderColor: "#7f1d1d" }}>{error}</div>}
    {notice && <div role="status" style={{ ...card, color: "#86efac", borderColor: "#166534" }}>{notice}</div>}
    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 280px), 1fr))", gap: 14, alignItems: "start" }}>
      <aside style={{ ...card, display: "grid", gap: 10 }}>
        <b>Buscar país</b>
        <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Ej. Nicaragua, Costa Rica…" style={field} />
        <div style={{ display: "grid", gap: 6, maxHeight: 460, overflowY: "auto" }}>
          {filteredCountries.map(c => {
            const market = markets.find(m => m.country_code === c.code);
            return <button key={c.code} onClick={() => setSelectedCode(c.code)} style={{ ...secondary, textAlign: "left", borderColor: selectedCode === c.code ? "#38bdf8" : "#34495e", background: selectedCode === c.code ? "#12314a" : "#17283a", display: "flex", justifyContent: "space-between", gap: 8, alignItems: "center" }}>
              <span><b>{c.name}</b><small style={{ display: "block", color: "#94a3b8" }}>{c.code} · {market?.is_enabled ? "Habilitado" : "Deshabilitado"}</small></span><span>{market?.is_enabled ? "●" : "○"}</span>
            </button>;
          })}
          {!filteredCountries.length && <small style={{ color: "#94a3b8" }}>No hay países que coincidan.</small>}
        </div>
      </aside>
      <div style={{ display: "grid", gap: 14, minWidth: 0 }}>
        {selectedCountry ? <>
          <nav aria-label="Secciones del país" style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            {([{ id: "configuration", label: "Configuración" }, { id: "pricing", label: "Tarifas por servicio" }, { id: "dynamic", label: "Tarifa dinámica" }, { id: "monitoring", label: "Monitoreo del país" }] as const).map(tab => <button key={tab.id} onClick={() => setCountryTab(tab.id)} style={{ ...secondary, borderColor: countryTab === tab.id ? "#38bdf8" : "#34495e", background: countryTab === tab.id ? "#12314a" : "#17283a" }}>{tab.label}</button>)}
          </nav>
          {countryTab === "configuration" && <article style={{ ...card, display: "grid", gap: 13 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
              <div><span style={{ color: "#38bdf8", fontSize: 10, fontWeight: 900, letterSpacing: 1.5 }}>CONFIGURACIÓN DEL MERCADO</span><h2 style={{ margin: "5px 0" }}>{selectedCountry.name}</h2><small style={{ color: "#94a3b8" }}>Código {selectedCode} · Configuración aislada por país</small></div>
              <label style={{ display: "flex", alignItems: "center", gap: 9, fontWeight: 800 }}><input type="checkbox" checked={marketEnabled} onChange={e => setMarketEnabled(e.target.checked)} style={{ width: 20, height: 20, accentColor: "#22c55e" }} /> País habilitado</label>
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(170px,1fr))", gap: 10 }}>
              <label style={{ display: "grid", gap: 6, fontSize: 12, color: "#a9bbce" }}>Moneda del país<select style={field} value={currency} onChange={e => { setCurrency(e.target.value); setSettlement(e.target.value); setAcceptedCurrencies([e.target.value]); }}>{currencies.map(c => <option key={c.code} value={c.code}>{c.code} · {c.name}</option>)}</select></label>
              <label style={{ display: "grid", gap: 6, fontSize: 12, color: "#a9bbce" }}>Moneda de liquidación<select style={field} value={settlement} onChange={e => setSettlement(e.target.value)}>{currencies.map(c => <option key={c.code} value={c.code}>{c.code} · {c.name}</option>)}</select></label>
              <label style={{ display: "grid", gap: 6, fontSize: 12, color: "#a9bbce" }}>Radio de despacho (km)<input style={field} type="number" min="1" max="100" value={radius} onChange={e => setRadius(e.target.value)} /></label>
              <label style={{ display: "grid", gap: 6, fontSize: 12, color: "#a9bbce" }}>Idioma predeterminado<input style={field} value={locale} onChange={e => setLocale(e.target.value)} /></label>
            </div>
            <div><b style={{ display: "block", marginBottom: 9 }}>Servicios disponibles en {selectedCountry.name}</b><div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(175px,1fr))", gap: 9 }}>
              {serviceItems.map(s => <button key={s.code} onClick={() => void toggleService(s.code)} style={{ ...secondary, display: "flex", gap: 10, alignItems: "center", textAlign: "left", borderColor: serviceActive(s.code) ? "#22c55e" : "#34495e", background: serviceActive(s.code) ? "#123126" : "#17283a" }}><span style={{ fontSize: 23 }}>{s.icon}</span><span><b>{s.title}</b><small style={{ display: "block", color: "#94a3b8" }}>{serviceActive(s.code) ? "Activado" : "Desactivado"} · {s.subtitle}</small></span></button>)}
            </div></div>
            <div style={{ display: "flex", justifyContent: "flex-end" }}><button style={primary} onClick={() => void saveMarket()} disabled={busy === "market" || loading}>{busy === "market" ? "Guardando…" : "Guardar configuración del país"}</button></div>
          </article>}

          {countryTab === "pricing" && <article style={{ ...card, display: "grid", gap: 12 }}>
            <div><span style={{ color: "#38bdf8", fontSize: 10, fontWeight: 900, letterSpacing: 1.5 }}>TARIFAS POR SERVICIO</span><h3 style={{ margin: "5px 0" }}>Configurar precios por categoría de {selectedCountry.name}</h3><p style={{ margin: 0, color: "#94a3b8", fontSize: 12 }}>Selecciona la categoría del transporte. Cada servicio conserva su propia tarifa independiente; Taxi, Moto Taxi, Entregas y Envíos no comparten precios.</p></div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(130px,1fr))", gap: 8 }}>
              {serviceItems.map(s => <button key={s.code} onClick={() => setSelectedService(s.code)} style={{ ...secondary, borderColor: selectedService === s.code ? "#38bdf8" : "#34495e", background: selectedService === s.code ? "#12314a" : "#17283a", display: "grid", gap: 5, justifyItems: "start" }}><span style={{ fontSize: 22 }}>{s.icon}</span><b>{s.title}</b><small style={{ color: serviceActive(s.code) ? "#86efac" : "#94a3b8" }}>{serviceActive(s.code) ? "Servicio habilitado" : "Servicio deshabilitado"}</small></button>)}
            </div>
            <label style={{ display: "grid", gap: 7, color: "#a9bbce", fontSize: 12, fontWeight: 800 }}>
              CATEGORÍA DEL SERVICIO AL QUE PERTENECE LA TARIFA
              <select aria-label="Categoría del servicio para la tarifa" style={field} value={selectedService} onChange={e => setSelectedService(e.target.value as ServiceCode)}>
                {serviceItems.map(s => <option key={s.code} value={s.code}>{s.icon} {s.title} — {s.subtitle}</option>)}
              </select>
              <small style={{ color: "#94a3b8", fontWeight: 500 }}>La tarifa que guardes quedará asociada únicamente a esta categoría, alcance y moneda.</small>
            </label>
            {selectedService === "taxi" && <label style={{ display: "grid", gap: 7, color: "#a9bbce", fontSize: 12, fontWeight: 800 }}>
              CATEGORÍA DEL AUTOMÓVIL
              <select aria-label="Categoría del automóvil para la tarifa" style={field} value={selectedTaxiCategory} onChange={e => setSelectedTaxiCategory(e.target.value)}>
                <option value="economico">Económico</option><option value="estandar">Estándar</option><option value="comfort">Comfort</option><option value="xl">XL</option><option value="premium">Premium</option>
              </select>
              <small style={{ color: "#94a3b8", fontWeight: 500 }}>Cada categoría Taxi tiene su propia tarifa independiente por país y ciudad. Económico conserva la tarifa existente.</small>
            </label>}
            <label style={{ display: "grid", gap: 7, color: "#a9bbce", fontSize: 12, fontWeight: 800 }}>
              ALCANCE DE LA TARIFA
              <select aria-label="Alcance de la tarifa" style={field} value={scopeCityId} onChange={e => setScopeCityId(e.target.value)}>
                <option value="">Todo el país (se usa si la ciudad no tiene tarifa propia)</option>
                {countryCities.map(c => <option key={c.id} value={c.id}>{c.name}{citiesWithRates.has(c.id) ? " · tiene tarifa propia" : ""}</option>)}
              </select>
              <small style={{ color: "#94a3b8", fontWeight: 500 }}>{scopeCityId ? "Los pasajeros de " + scopeName + " pagan esta tarifa; tiene prioridad sobre la del país." : "Los pasajeros de ciudades sin tarifa propia pagan esta tarifa."}</small>
            </label>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(150px,1fr))", gap: 8 }}>
              {serviceItems.map(s => {
                const rate = rateInScope(s.code);
                return <button type="button" key={s.code} onClick={() => setSelectedService(s.code)} style={{ ...secondary, textAlign: "left", borderColor: selectedService === s.code ? "#38bdf8" : "#34495e", background: selectedService === s.code ? "#12314a" : "#17283a" }}>
                  <b>{s.icon} {s.title}</b>
                  <small style={{ display: "block", color: rate?.is_active ? "#86efac" : "#94a3b8", marginTop: 5 }}>{rate ? money(rate.base_fare_minor, currency, exponent) + " · tarifa base" : "Sin tarifa configurada"}</small>
                </button>;
              })}
            </div>
            <div style={{ border: "1px solid #26384b", borderRadius: 13, padding: 14, display: "grid", gap: 11 }}>
              <div style={{ display: "flex", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}><b>{serviceItems.find(s => s.code === selectedService)?.icon} {serviceItems.find(s => s.code === selectedService)?.title}{selectedService === "taxi" ? " · " + selectedTaxiCategory : ""} · {currency}</b><small style={{ color: "#94a3b8" }}>{currentRate ? "Tarifa existente" : "Nueva tarifa"}</small></div>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(145px,1fr))", gap: 9 }}>
                {([["base","Tarifa base"],["booking","Cargo por reserva"],["km","Precio por km"],["minute","Precio por minuto"],["minimum","Tarifa mínima"],["rounding","Redondeo"]] as [string,string][]).map(([key,label]) => <label key={key} style={{ display: "grid", gap: 5, color: "#a9bbce", fontSize: 12 }}>{label} ({currency})<input style={field} type="number" min="0" step="any" value={fare[key]} onChange={e => setFare(v => ({ ...v, [key]: e.target.value }))} /></label>)}
                <label style={{ display: "grid", gap: 5, color: "#a9bbce", fontSize: 12 }}>Multiplicador dinámico<input style={field} type="number" min="1" max="10" step=".1" value={fare["surge"]} onChange={e => setFare(v => ({ ...v, surge: e.target.value }))} /></label>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}><small style={{ color: "#94a3b8" }}>{currentRate ? "Actual: " + money(currentRate.base_fare_minor, currency, exponent) + " base" : "Todavía no hay tarifa para esta categoría."}</small><button style={primary} onClick={() => void saveFare()} disabled={busy === "fare"}>{busy === "fare" ? "Guardando tarifa…" : currentRate ? "Actualizar tarifa" : "Crear tarifa"}</button></div>
            </div>
          </article>}

          {countryTab === "pricing" && selectedService === "taxi" && <TaxiCategoryCommissionSettings session={session} countryCode={selectedCode} />}

          {countryTab === "dynamic" && <article style={{ ...card, display: "grid", gap: 13 }}>
            <div><span style={{ color: "#38bdf8", fontSize: 10, fontWeight: 900, letterSpacing: 1.5 }}>PRECIO AUTOMÁTICO POR DEMANDA</span><h3 style={{ margin: "5px 0" }}>Tarifa dinámica · {selectedCountry.name}</h3><p style={{ margin: 0, color: "#94a3b8", fontSize: 12 }}>ober calcula cada cotización usando solicitudes recientes y conductores disponibles con GPS actualizado en la zona de recogida. No aplica un recargo solo por la hora del reloj.</p></div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(180px,1fr))", gap: 10 }}>
              <label style={{ display: "grid", gap: 6, fontSize: 12, color: "#a9bbce" }}>Servicio<select style={field} value={selectedService} onChange={e => setSelectedService(e.target.value as ServiceCode)}>{serviceItems.map(item => <option key={item.code} value={item.code}>{item.title}</option>)}</select></label>
              <label style={{ display: "grid", gap: 6, fontSize: 12, color: "#a9bbce" }}>Ámbito<select style={field} value={scopeCityId} onChange={e => setScopeCityId(e.target.value)}><option value="">Todo el país</option>{countryCities.map(city => <option key={city.id} value={city.id}>{city.name}</option>)}</select></label>
              <label style={{ display: "flex", alignItems: "center", gap: 9, fontWeight: 800 }}><input type="checkbox" checked={surgeForm.enabled} onChange={e => setSurgeForm(v => ({ ...v, enabled: e.target.checked }))} style={{ width: 20, height: 20, accentColor: "#22c55e" }} /> Activar cálculo automático</label>
              <label style={{ display: "grid", gap: 6, fontSize: 12, color: "#a9bbce" }}>Multiplicador máximo (x)<input style={field} type="number" min="1" max="5" step="0.05" value={surgeForm.cap} onChange={e => setSurgeForm(v => ({ ...v, cap: e.target.value }))} /></label>
              <label style={{ display: "grid", gap: 6, fontSize: 12, color: "#a9bbce" }}>Ventana de demanda (minutos)<input style={field} type="number" min="3" max="30" step="1" value={surgeForm.window} onChange={e => setSurgeForm(v => ({ ...v, window: e.target.value }))} /></label>
              <label style={{ display: "grid", gap: 6, fontSize: 12, color: "#a9bbce" }}>Antigüedad máxima del GPS (segundos)<input style={field} type="number" min="30" max="300" step="5" value={surgeForm.gps} onChange={e => setSurgeForm(v => ({ ...v, gps: e.target.value }))} /></label>
              <label style={{ display: "grid", gap: 6, fontSize: 12, color: "#a9bbce" }}>Tamaño de zona (grados)<input style={field} type="number" min="0.0025" max="0.05" step="0.0025" value={surgeForm.cell} onChange={e => setSurgeForm(v => ({ ...v, cell: e.target.value }))} /></label>
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
              <small style={{ color: "#94a3b8" }}>Ámbito: {scopeName} · {serviceItems.find(s => s.code === selectedService)?.title}. Se puede configurar de forma independiente por ciudad y servicio. El tráfico en vivo requiere configurar GOOGLE_ROUTES_API_KEY como secreto en Supabase; sin esa clave se utiliza OSRM sin datos de tráfico.</small>
              <button style={primary} onClick={() => void saveSurge()} disabled={busy === "surge"}>{busy === "surge" ? "Guardando…" : "Guardar tarifa dinámica"}</button>
            </div>
          </article>}
          {countryTab === "monitoring" && <article style={{ ...card, display: "grid", gap: 12 }}>
            <div style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: 8, alignItems: "center" }}><div><span style={{ color: "#38bdf8", fontSize: 10, fontWeight: 900, letterSpacing: 1.5 }}>MONITOREO DEL PAÍS</span><h3 style={{ margin: "5px 0" }}>Operaciones en {selectedCountry.name}</h3></div><button style={secondary} onClick={() => void loadMonitor(selectedCode)} disabled={monitorLoading}>↻ Actualizar monitoreo</button></div>
            {monitorLoading && <small style={{ color: "#94a3b8" }}>Actualizando indicadores…</small>}
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(135px,1fr))", gap: 9 }}>
              <Metric label="Usuarios" value={snapshot.profiles.length} detail="Registrados en el país"></Metric>
              <Metric label="Choferes" value={snapshot.drivers.length} detail={onlineDrivers.length + " disponibles"}></Metric>
              <Metric label="Vehículos" value={countryVehicles.length} detail="Registrados en el país"></Metric>
              <Metric label="Viajes y servicios" value={snapshot.rides.length} detail={activeRides.length + " activos"}></Metric>
              <Metric label="Solicitudes chofer" value={snapshot.applications.length} detail="Altas y revisiones"></Metric>
              <Metric label="GPS recientes" value={activeLocations} detail="Reportes últimos 2 min"></Metric>
              <Metric label="Recargas" value={countryTopups.length} detail={countryTopups.filter(t => t["status"] === "pending").length + " pendientes"} />
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(145px,1fr))", gap: 8 }}>
              {serviceStats.map(s => <div key={s.code} style={{ ...card, padding: 12 }}><b>{s.icon} {s.title}</b><div style={{ fontSize: 22, fontWeight: 900, marginTop: 6 }}>{s.count}</div><small style={{ color: "#94a3b8" }}>{s.active} activos</small></div>)}
            </div>
            <div style={{ borderTop: "1px solid #26384b", paddingTop: 10, display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}><small style={{ color: "#94a3b8" }}>Monitoreo separado por país · Última consulta: {updatedAt ? updatedAt.toLocaleTimeString("es-NI") : "—"}</small><span style={{ color: marketEnabled ? "#86efac" : "#fbbf24", fontWeight: 800 }}>{marketEnabled ? "Mercado habilitado" : "Mercado deshabilitado"}</span></div>
          </article>}
        </> : <div style={card}>{loading ? "Cargando países…" : "Selecciona un país para abrir su tablero independiente."}</div>}
      </div>
    </div>
  </section>;
}

function Metric({ label, value, detail }: { label: string; value: number; detail: string }) {
  return <article style={{ ...card, padding: 13 }}><small style={{ color: "#94a3b8", fontWeight: 750 }}>{label}</small><div style={{ fontSize: 27, fontWeight: 900, margin: "7px 0 3px" }}>{value}</div><small style={{ color: "#71869c" }}>{detail}</small></article>;
}
