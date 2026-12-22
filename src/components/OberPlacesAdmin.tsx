import { useCallback, useEffect, useState, type FormEvent } from "react";
import type { OberSession } from "../lib/auth";
import { getCurrentSession, supabaseConfig } from "../lib/auth";
import { LocationPinPicker, type MapPoint } from "./LocationPinPicker";

type Place = {
  id: string; name: string; category: string; address: string; country_code: string;
  city_id: string | null; latitude: number; longitude: number; is_active: boolean;
  created_at: string;
};
type Country = { code: string; name: string };
type City = { id: string; country_code: string; name: string };

const categoryOptions = [
  ["restaurant", "Restaurante"], ["store", "Comercio / tienda"], ["hotel", "Hotel"],
  ["hospital", "Hospital / clínica"], ["shopping_center", "Centro comercial"],
  ["school", "Escuela"], ["university", "Universidad"], ["gas_station", "Gasolinera"],
  ["landmark", "Punto de referencia"], ["other", "Otro lugar"],
] as const;
const defaultPoint: MapPoint = { latitude: 12.1364, longitude: -86.2514 };

export function OberPlacesAdmin({ session }: { session: OberSession }) {
  const [places, setPlaces] = useState<Place[]>([]);
  const [countries, setCountries] = useState<Country[]>([]);
  const [cities, setCities] = useState<City[]>([]);
  const [name, setName] = useState("");
  const [category, setCategory] = useState("restaurant");
  const [address, setAddress] = useState("");
  const [countryCode, setCountryCode] = useState("NI");
  const [cityId, setCityId] = useState("");
  const [point, setPoint] = useState<MapPoint | null>(null);
  const [mapOpen, setMapOpen] = useState(false);
  const [mapCenter, setMapCenter] = useState<MapPoint>(defaultPoint);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [gpsLoading, setGpsLoading] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  const request = useCallback(async (method: "GET" | "POST" | "PATCH", payload?: Record<string, unknown>) => {
    const { url, key } = supabaseConfig();
    const current = await getCurrentSession();
    const token = current?.access_token ?? session.access_token;
    const response = await fetch(`${url}/functions/v1/manage-ober-places`, {
      method,
      headers: { apikey: key, Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      ...(payload ? { body: JSON.stringify(payload) } : {}),
      cache: "no-store",
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.error || "No se pudo completar la operación.");
    return body;
  }, [session.access_token]);

  const load = useCallback(async () => {
    setLoading(true); setError("");
    try {
      const body = await request("GET");
      setPlaces(body.places ?? []);
      setCountries(body.countries ?? []);
      setCities(body.cities ?? []);
      setCountryCode(current => body.countries?.some((c: Country) => c.code === current) ? current : (body.countries?.[0]?.code ?? ""));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudieron cargar los lugares registrados.");
    } finally { setLoading(false); }
  }, [request]);

  useEffect(() => { void load(); }, [load]);

  const reset = () => {
    setName(""); setCategory("restaurant"); setAddress(""); setCityId("");
    setPoint(null); setEditingId(null); setMapOpen(false);
  };

  const beginEdit = (place: Place) => {
    setEditingId(place.id); setName(place.name); setCategory(place.category);
    setAddress(place.address); setCountryCode(place.country_code);
    setCityId(place.city_id ?? "");
    const nextPoint = { latitude: Number(place.latitude), longitude: Number(place.longitude) };
    setPoint(nextPoint); setMapCenter(nextPoint); setMapOpen(false);
    setError(""); setNotice("");
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const captureGps = () => {
    if (!navigator.geolocation) { setError("Este dispositivo no permite obtener la ubicación GPS."); return; }
    setGpsLoading(true); setError("");
    navigator.geolocation.getCurrentPosition(
      position => {
        const next = { latitude: position.coords.latitude, longitude: position.coords.longitude };
        setMapCenter(next); setPoint(next); setMapOpen(true); setGpsLoading(false);
      },
      cause => {
        setGpsLoading(false);
        setError(cause.code === cause.PERMISSION_DENIED
          ? "Debes permitir el acceso a la ubicación para usar el GPS."
          : "No se pudo obtener la ubicación GPS. Puedes marcar el punto manualmente en el mapa.");
      },
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 },
    );
  };

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (saving || !point) { if (!point) setError("Marca y confirma primero la ubicación exacta en el mapa."); return; }
    setSaving(true); setError(""); setNotice("");
    const payload = {
      name: name.trim(), category, address: address.trim(), country_code: countryCode,
      city_id: cityId || null, latitude: point.latitude, longitude: point.longitude,
    };
    try {
      await request(editingId ? "PATCH" : "POST", editingId ? { ...payload, id: editingId } : payload);
      setNotice(editingId ? "Lugar actualizado correctamente." : "Lugar registrado correctamente en Ober.");
      reset();
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo guardar el lugar.");
    } finally { setSaving(false); }
  };

  const toggleActive = async (place: Place) => {
    setError(""); setNotice("");
    try {
      await request("PATCH", { id: place.id, is_active: !place.is_active });
      setNotice(place.is_active ? "Lugar desactivado. Ya no estará disponible para el buscador." : "Lugar activado.");
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo cambiar el estado.");
    }
  };

  const visiblePlaces = places.filter(place => !search || [place.name, place.address, place.category, place.country_code].join(" ").toLowerCase().includes(search.toLowerCase()));
  const availableCities = cities.filter(city => city.country_code === countryCode);
  const categoryLabel = (value: string) => categoryOptions.find(([key]) => key === value)?.[1] ?? value;

  return <section aria-label="Lugares registrados en Ober" style={{ display: "grid", gap: 16, minWidth: 0 }}>
    <header className="ober-admin-welcome">
      <div><span>DIRECTORIO DE UBICACIONES</span><h2>Lugares registrados en Ober</h2><p>Registra comercios y puntos de referencia con su ubicación exacta para que puedan encontrarse por nombre.</p></div>
      <div className="ober-admin-welcome-icon">⌖</div>
    </header>

    {notice && <div className="ober-admin-alert" role="status">{notice}</div>}
    {error && <div className="ober-admin-alert" role="alert">{error}</div>}

    <article className="ober-admin-card">
      <div className="ober-admin-card-head"><div><span className="ober-admin-kicker">{editingId ? "EDITAR REGISTRO" : "NUEVO REGISTRO"}</span><h3>{editingId ? "Actualizar lugar" : "Agregar comercio o punto de referencia"}</h3></div>{editingId && <button type="button" onClick={reset}>Cancelar edición</button>}</div>
      <form onSubmit={save} style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(min(100%,230px),1fr))", gap: 12 }}>
        <label style={fieldStyle}>Nombre del establecimiento
          <input required minLength={2} maxLength={160} value={name} onChange={e => setName(e.target.value)} placeholder="Ej. Buffet Delight" />
        </label>
        <label style={fieldStyle}>Categoría
          <select required value={category} onChange={e => setCategory(e.target.value)}>{categoryOptions.map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select>
        </label>
        <label style={{ ...fieldStyle, gridColumn: "1 / -1" }}>Dirección
          <input required minLength={3} maxLength={300} value={address} onChange={e => setAddress(e.target.value)} placeholder="Dirección completa del establecimiento" />
        </label>
        <label style={fieldStyle}>País
          <select required value={countryCode} onChange={e => { setCountryCode(e.target.value); setCityId(""); }}>{countries.map(country => <option key={country.code} value={country.code}>{country.name}</option>)}</select>
        </label>
        <label style={fieldStyle}>Ciudad / municipio
          <select value={cityId} onChange={e => setCityId(e.target.value)}><option value="">Sin especificar</option>{availableCities.map(city => <option key={city.id} value={city.id}>{city.name}</option>)}</select>
        </label>
        <div style={{ gridColumn: "1 / -1", display: "flex", flexWrap: "wrap", gap: 9, alignItems: "center" }}>
          <button type="button" onClick={() => { setMapCenter(point ?? defaultPoint); setMapOpen(value => !value); }}>{mapOpen ? "Cerrar mapa" : "Marcar ubicación en el mapa"}</button>
          <button type="button" onClick={captureGps} disabled={gpsLoading}>{gpsLoading ? "Obteniendo GPS…" : "Usar GPS de este dispositivo"}</button>
          <span className="ober-admin-muted">{point ? `Ubicación: ${point.latitude.toFixed(6)}, ${point.longitude.toFixed(6)}` : "Todavía no se ha confirmado una ubicación."}</span>
        </div>
        {mapOpen && <div style={{ gridColumn: "1 / -1" }}><LocationPinPicker key={mapCenter.latitude + ":" + mapCenter.longitude} initialCenter={mapCenter} onCancel={() => setMapOpen(false)} onConfirm={selected => { setPoint(selected); setMapCenter(selected); setMapOpen(false); }} /></div>}
        <div style={{ gridColumn: "1 / -1", display: "flex", gap: 10, flexWrap: "wrap" }}>
          <button type="submit" disabled={saving || loading || !point || !countryCode}>{saving ? "Guardando…" : editingId ? "Guardar cambios" : "Registrar lugar"}</button>
          <small className="ober-admin-muted">El pin confirmado es la ubicación que Ober guardará; la dirección escrita se conserva como referencia legible.</small>
        </div>
      </form>
    </article>

    <article className="ober-admin-card">
      <div className="ober-admin-card-head"><div><span className="ober-admin-kicker">DIRECTORIO</span><h3>Establecimientos registrados ({places.length})</h3></div><button type="button" onClick={() => void load()} disabled={loading}>↻ Actualizar</button></div>
      <input aria-label="Buscar lugar registrado" value={search} onChange={e => setSearch(e.target.value)} placeholder="Buscar por nombre, dirección o categoría…" />
      {loading ? <div className="ober-admin-empty">Cargando lugares…</div> : visiblePlaces.length === 0
        ? <div className="ober-admin-empty">No hay establecimientos que coincidan con la búsqueda.</div>
        : <div className="ober-admin-table-wrap"><table><thead><tr><th>Establecimiento</th><th>Ubicación</th><th>Coordenadas</th><th>Estado</th><th>Acciones</th></tr></thead><tbody>
          {visiblePlaces.map(place => <tr key={place.id}>
            <td><b>{place.name}</b><small>{categoryLabel(place.category)}</small></td>
            <td>{place.address}<small>{place.country_code}{place.city_id ? " · " + (cities.find(city => city.id === place.city_id)?.name ?? "") : ""}</small></td>
            <td><small>{Number(place.latitude).toFixed(6)}, {Number(place.longitude).toFixed(6)}</small></td>
            <td><span className={place.is_active ? "ober-status is-good" : "ober-status is-bad"}>{place.is_active ? "Activo" : "Inactivo"}</span></td>
            <td><div style={{ display: "flex", gap: 7, flexWrap: "wrap" }}><button type="button" onClick={() => beginEdit(place)}>Editar</button><button type="button" onClick={() => void toggleActive(place)}>{place.is_active ? "Desactivar" : "Activar"}</button></div></td>
          </tr>)}
        </tbody></table></div>}
    </article>
  </section>;
}

const fieldStyle = { display: "grid", gap: 6, color: "var(--ober-text, #dbe6f2)", fontSize: 12, fontWeight: 650 } as const;
