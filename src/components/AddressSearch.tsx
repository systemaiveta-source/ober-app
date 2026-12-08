import { useEffect, useRef, useState } from "react";
import "./AddressSearch.css";

export type SelectedLocation = { label: string; latitude: number; longitude: number };
type PhotonFeature = {
  geometry?: { coordinates?: [number, number] };
  properties?: { name?: string; street?: string; housenumber?: string; district?: string; city?: string; county?: string; state?: string; country?: string };
};
type Props = {
  label: string; placeholder: string; value: string; onChange: (value: string) => void;
  onSelect: (location: SelectedLocation) => void; marker: "start" | "end";
  locationBias?: { latitude: number; longitude: number } | null;
  onUseCurrentLocation?: () => void; locating?: boolean;
};

function featureLabel(feature: PhotonFeature): string {
  const p = feature.properties ?? {};
  const street = [p.housenumber, p.street].filter(Boolean).join(" ");
  return [p.name, street, p.district, p.city, p.county, p.state, p.country]
    .filter((part, index, all) => Boolean(part) && all.indexOf(part) === index).join(", ");
}

function normalizeNominatim(items: Array<Record<string, any>>): PhotonFeature[] {
  return items.flatMap((item) => {
    const a = item.address ?? {};
    const latitude = Number(item.lat), longitude = Number(item.lon);
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return [];
    return [{
      geometry: { coordinates: [longitude, latitude] as [number, number] },
      properties: {
        name: item.name || a.city || a.town || a.village || a.road || item.display_name?.split(",")[0],
        street: a.road, housenumber: a.house_number,
        district: a.suburb || a.neighbourhood,
        city: a.city || a.town || a.village || a.municipality,
        county: a.county, state: a.state, country: a.country,
      },
    }];
  });
}

async function searchLocations(query: string, bias: Props["locationBias"], signal: AbortSignal): Promise<PhotonFeature[]> {
  const photon = new URL("https://photon.komoot.io/api/");
  photon.searchParams.set("q", query);
  photon.searchParams.set("limit", "8");
  photon.searchParams.set("lang", "es");
  if (bias) {
    photon.searchParams.set("lat", String(bias.latitude));
    photon.searchParams.set("lon", String(bias.longitude));
  }
  try {
    const response = await fetch(photon, { signal, headers: { Accept: "application/json" } });
    if (response.ok) {
      const data = await response.json();
      const features = Array.isArray(data.features) ? data.features : [];
      if (features.length) return features;
    }
  } catch (error) {
    if (signal.aborted) throw error;
  }
  const fallback = new URL("https://nominatim.openstreetmap.org/search");
  fallback.searchParams.set("q", query);
  fallback.searchParams.set("format", "jsonv2");
  fallback.searchParams.set("addressdetails", "1");
  fallback.searchParams.set("limit", "8");
  fallback.searchParams.set("accept-language", "es");
  const response = await fetch(fallback, { signal, headers: { Accept: "application/json" } });
  if (!response.ok) throw new Error("El servicio de búsqueda no respondió. Intenta nuevamente.");
  return normalizeNominatim(await response.json());
}

export function AddressSearch({ label, placeholder, value, onChange, onSelect, marker, locationBias, onUseCurrentLocation, locating = false }: Props) {
  const [results, setResults] = useState<PhotonFeature[]>([]);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");
  const requestId = useRef(0);

  useEffect(() => {
    const query = value.trim();
    if (query.length < 2) {
      setResults([]); setLoading(false); setError("");
      return;
    }
    const currentRequest = ++requestId.current;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setLoading(true); setError("");
      try {
        const features = await searchLocations(query, locationBias, controller.signal);
        if (currentRequest === requestId.current) {
          setResults(features); setOpen(true);
          if (!features.length) setError("No encontramos ese lugar. Prueba con ciudad, departamento o país.");
        }
      } catch (cause) {
        if (!controller.signal.aborted && currentRequest === requestId.current) {
          setResults([]);
          setError(cause instanceof Error ? cause.message : "No se pudo buscar esta dirección.");
        }
      } finally {
        if (currentRequest === requestId.current) setLoading(false);
      }
    }, 300);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [value, locationBias?.latitude, locationBias?.longitude]);

  return (
    <div className="address-search">
      <label className="address-search-field">
        <span className={marker === "start" ? "location-marker start-marker" : "location-marker end-marker"} />
        <input aria-label={label} aria-autocomplete="list" aria-expanded={open && results.length > 0}
          autoComplete="off" placeholder={placeholder} value={value}
          onChange={(event) => { onChange(event.target.value); setOpen(true); }}
          onFocus={() => setOpen(true)} onBlur={() => window.setTimeout(() => setOpen(false), 180)} />
        {loading && <span className="address-search-loading" aria-label="Buscando" />}
      </label>
      {marker === "start" && onUseCurrentLocation && (
        <button type="button" className="address-use-location" onClick={onUseCurrentLocation} disabled={locating}>
          <span aria-hidden="true">◎</span>{locating ? "Obteniendo ubicación…" : "Usar mi ubicación actual"}
        </button>
      )}
      {open && results.length > 0 && (
        <ul className="address-search-results" role="listbox">
          {results.map((feature, index) => {
            const coordinates = feature.geometry?.coordinates;
            const text = featureLabel(feature);
            if (!coordinates || !text) return null;
            return <li key={coordinates[0] + "-" + coordinates[1] + "-" + index}>
              <button type="button" role="option" onMouseDown={(event) => event.preventDefault()} onClick={() => {
                onChange(text);
                onSelect({ label: text, longitude: coordinates[0], latitude: coordinates[1] });
                setOpen(false); setResults([]); setError("");
              }}><span className="address-result-pin">⌖</span><span>{text}</span></button>
            </li>;
          })}
        </ul>
      )}
      {open && error && <span className="address-search-error" role="status">{error}</span>}
    </div>
  );
}
