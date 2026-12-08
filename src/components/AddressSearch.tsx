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
  countryName?: string | null;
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
    const a = item["address"] ?? {};
    const latitude = Number(item["lat"]), longitude = Number(item["lon"]);
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return [];
    return [{
      geometry: { coordinates: [longitude, latitude] as [number, number] },
      properties: {
        name: item["name"] || a.city || a.town || a.village || a.municipality || a.road || item["display_name"]?.split(",")[0],
        street: a.road, housenumber: a.house_number, district: a.suburb || a.neighbourhood,
        city: a.city || a.town || a.village || a.municipality, county: a.county, state: a.state, country: a.country,
      },
    }];
  });
}
function uniqueFeatures(features: PhotonFeature[]): PhotonFeature[] {
  const seen = new Set<string>();
  return features.filter((feature) => {
    const c = feature.geometry?.coordinates;
    const label = featureLabel(feature);
    if (!c || !label) return false;
    const key = label.toLocaleLowerCase() + "|" + c[0].toFixed(5) + "|" + c[1].toFixed(5);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
async function fetchJson(url: URL, signal: AbortSignal): Promise<any> {
  const response = await fetch(url, { signal, headers: { Accept: "application/json" } });
  if (!response.ok) throw new Error("Geocoder HTTP " + response.status);
  return response.json();
}
async function searchLocations(query: string, bias: Props["locationBias"], countryName: string | null | undefined, signal: AbortSignal): Promise<PhotonFeature[]> {
  const queries = [query, countryName && !query.toLocaleLowerCase().includes(countryName.toLocaleLowerCase()) ? query + ", " + countryName : query];
  const collected: PhotonFeature[] = [];
  for (const term of queries) {
    const photon = new URL("https://photon.komoot.io/api/");
    photon.searchParams.set("q", term);
    photon.searchParams.set("limit", "15");
    photon.searchParams.set("lang", "es");
    if (bias) {
      photon.searchParams.set("lat", String(bias.latitude));
      photon.searchParams.set("lon", String(bias.longitude));
    }
    try {
      const data = await fetchJson(photon, signal);
      if (Array.isArray(data.features)) collected.push(...data.features);
    } catch (error) {
      if (signal.aborted) throw error;
    }
    if (uniqueFeatures(collected).length >= 8) break;
  }
  if (uniqueFeatures(collected).length) return uniqueFeatures(collected).slice(0, 12);

  const nominatim = new URL("https://nominatim.openstreetmap.org/search");
  nominatim.searchParams.set("q", queries[1] ?? queries[0] ?? "");
  nominatim.searchParams.set("format", "jsonv2");
  nominatim.searchParams.set("addressdetails", "1");
  nominatim.searchParams.set("limit", "15");
  nominatim.searchParams.set("accept-language", "es");
  const data = await fetchJson(nominatim, signal);
  return uniqueFeatures(normalizeNominatim(Array.isArray(data) ? data : [])).slice(0, 12);
}

export function AddressSearch({ label, placeholder, value, onChange, onSelect, marker, locationBias, countryName, onUseCurrentLocation, locating = false }: Props) {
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
    const timeout = window.setTimeout(() => controller.abort(), 10000);
    const timer = window.setTimeout(async () => {
      setLoading(true); setError("");
      try {
        const features = await searchLocations(query, locationBias, countryName, controller.signal);
        if (currentRequest === requestId.current) {
          setResults(features); setOpen(true);
          if (!features.length) setError("No encontramos lugares para esa búsqueda. Prueba agregando departamento o país.");
        }
      } catch (cause) {
        if (!controller.signal.aborted && currentRequest === requestId.current) {
          setResults([]);
          setError(cause instanceof Error ? cause.message : "No se pudo completar la búsqueda. Intenta nuevamente.");
        } else if (controller.signal.aborted && currentRequest === requestId.current) {
          setResults([]);
          setError("La búsqueda tardó demasiado. Comprueba tu conexión e inténtalo otra vez.");
        }
      } finally {
        if (currentRequest === requestId.current) setLoading(false);
      }
    }, 250);
    return () => { window.clearTimeout(timer); window.clearTimeout(timeout); controller.abort(); };
  }, [value, countryName, locationBias?.latitude, locationBias?.longitude]);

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
