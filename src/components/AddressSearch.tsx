import { useEffect, useRef, useState } from "react";
import "./AddressSearch.css";

export type SelectedLocation = { label: string; latitude: number; longitude: number };
type PhotonFeature = {
  geometry?: { coordinates?: [number, number] };
  properties?: { name?: string; street?: string; housenumber?: string; district?: string; city?: string; county?: string; state?: string; country?: string; countrycode?: string };
};
type Props = {
  label: string; placeholder: string; value: string; onChange: (value: string) => void;
  onSelect: (location: SelectedLocation) => void; marker: "start" | "end";
  locationBias?: { latitude: number; longitude: number } | null;
  countryName?: string | null;
  countryCode?: string | null;
  municipalityOptions?: string[];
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
        city: a.city || a.town || a.village || a.municipality, county: a.county, state: a.state, country: a.country, countrycode: String(item["address"]?.country_code || "").toUpperCase(),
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
async function searchLocations(query: string, bias: Props["locationBias"], countryName: string | null | undefined, countryCode: string | null | undefined, signal: AbortSignal): Promise<PhotonFeature[]> {
  const term = countryName && !query.toLocaleLowerCase().includes(countryName.toLocaleLowerCase()) ? query + ", " + countryName : query;
  const photonUrl = new URL("https://photon.komoot.io/api/");
  photonUrl.searchParams.set("q", term); photonUrl.searchParams.set("limit", "30"); photonUrl.searchParams.set("lang", "es");
  if (bias) { photonUrl.searchParams.set("lat", String(bias.latitude)); photonUrl.searchParams.set("lon", String(bias.longitude)); }
  const normalizedCountry = countryName?.trim().toLocaleLowerCase();
  const normalizedCode = countryCode?.trim().toUpperCase();
  const keepCurrentCountry = (features: PhotonFeature[]) => uniqueFeatures(features.filter((feature) => {
    const properties = feature.properties ?? {};
    const resultCode = properties.countrycode?.trim().toUpperCase();
    const resultCountry = properties.country?.trim().toLocaleLowerCase();
    if (normalizedCode && resultCode) return resultCode === normalizedCode;
    if (normalizedCountry && resultCountry) return resultCountry === normalizedCountry;
    return !normalizedCode && !normalizedCountry;
  }));

  // Use the fast primary geocoder first; do not wait for a slower second provider
  // when Photon already returned suitable national results.
  const photonController = new AbortController();
  const abortPhoton = () => photonController.abort();
  signal.addEventListener("abort", abortPhoton, { once: true });
  const photonTimeout = window.setTimeout(() => photonController.abort(), 2800);
  try {
    const response = await fetch(photonUrl, { signal: photonController.signal, headers: { Accept: "application/json" } });
    if (response.ok) {
      const data = await response.json();
      const primary = keepCurrentCountry(Array.isArray(data.features) ? data.features as PhotonFeature[] : []);
      if (primary.length) return primary.slice(0, 20);
    }
  } catch (error) {
    if (signal.aborted) throw error;
    // A slow or unavailable primary provider must not block the national fallback.
  } finally {
    window.clearTimeout(photonTimeout);
    signal.removeEventListener("abort", abortPhoton);
  }

  // Open-Meteo is a fallback for municipalities and settlements not found by Photon.
  const cityUrl = new URL("https://geocoding-api.open-meteo.com/v1/search");
  cityUrl.searchParams.set("name", query);
  cityUrl.searchParams.set("count", "15");
  cityUrl.searchParams.set("language", "es");
  cityUrl.searchParams.set("format", "json");
  if (countryCode) cityUrl.searchParams.set("countryCode", countryCode.toUpperCase());
  const fallbackResponse = await fetch(cityUrl, { signal, headers: { Accept: "application/json" } });
  if (!fallbackResponse.ok) throw new Error("No se pudo completar la búsqueda de destinos.");
  const fallbackData = await fallbackResponse.json();
  const fallbackFeatures = (Array.isArray(fallbackData.results) ? fallbackData.results : []).map((item: Record<string, any>) => ({
    geometry: { coordinates: [Number(item["longitude"]), Number(item["latitude"])] as [number, number] },
    properties: { name: item["name"], city: item["name"], state: item["admin1"], country: item["country"], countrycode: String(item["country_code"] || "").toUpperCase() },
  } as PhotonFeature));
  return keepCurrentCountry(fallbackFeatures).slice(0, 20);
}

export function AddressSearch({ label, placeholder, value, onChange, onSelect, marker, locationBias, countryName, countryCode, municipalityOptions = [], onUseCurrentLocation, locating = false }: Props) {
  const [results, setResults] = useState<PhotonFeature[]>([]);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");
  const [municipalityLoading, setMunicipalityLoading] = useState(false);
  const requestId = useRef(0);
  const normalize = (input: string) => input.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase();
  const municipalityMatches = municipalityOptions.filter((name) => !value.trim() || normalize(name).includes(normalize(value.trim()))).slice(0, 153);

  useEffect(() => {
    const query = value.trim();
    if (query.length < 2) {
      requestId.current += 1;
      setResults([]); setLoading(false); setError("");
      return;
    }
    const currentRequest = ++requestId.current;
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 8000);
    const timer = window.setTimeout(async () => {
      setLoading(true); setError(""); setOpen(true);
      try {
        const features = await searchLocations(query, locationBias, countryName, countryCode, controller.signal);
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
          setError("No encontramos resultados ahora. Comprueba la conexión e inténtalo de nuevo.");
        }
      } finally {
        if (currentRequest === requestId.current) setLoading(false);
      }
    }, 250);
    return () => { window.clearTimeout(timer); window.clearTimeout(timeout); controller.abort(); };
  }, [value, countryName, countryCode, locationBias?.latitude, locationBias?.longitude]);

  return (
    <div className="address-search">
      <label className="address-search-field">
        <span className={marker === "start" ? "location-marker start-marker" : "location-marker end-marker"}></span>
        <input aria-label={label} aria-autocomplete="list" aria-expanded={open && (results.length > 0 || municipalityMatches.length > 0)}
          autoComplete="off" placeholder={placeholder} value={value}
          onChange={(event) => { onChange(event.target.value); setOpen(true); }}
          onFocus={() => setOpen(true)} onBlur={() => window.setTimeout(() => setOpen(false), 180)}></input>
        {(loading || municipalityLoading) && <span className="address-search-loading" aria-label="Buscando"></span>}
      </label>
      {marker === "start" && onUseCurrentLocation && (
        <button type="button" className="address-use-location" onClick={onUseCurrentLocation} disabled={locating}>
          <span aria-hidden="true">◎</span>{locating ? "Obteniendo ubicación…" : "Usar mi ubicación actual"}
        </button>
      )}
      {open && (municipalityMatches.length > 0 || results.length > 0) && (
        <ul className="address-search-results" role="listbox">
          {municipalityMatches.map((name) => <li key={"municipality-" + name}>
            <button type="button" role="option" disabled={municipalityLoading} onMouseDown={(event) => event.preventDefault()} onClick={async () => {
              const controller = new AbortController();
              setMunicipalityLoading(true); setError("");
              try {
                const features = await searchLocations(name, locationBias, countryName, countryCode, controller.signal);
                const normalized = normalize(name);
                const match = features.find((feature) => normalize(feature.properties?.name || "") === normalized || normalize(feature.properties?.city || "") === normalized) || features[0];
                const coordinates = match?.geometry?.coordinates;
                if (!coordinates) throw new Error("No pudimos ubicar ese municipio en el mapa. Prueba con el nombre del departamento.");
                const selectedLabel = [name, countryName].filter(Boolean).join(", ");
                onChange(selectedLabel);
                onSelect({ label: selectedLabel, longitude: coordinates[0], latitude: coordinates[1] });
                setOpen(false); setResults([]); setError("");
              } catch (cause) {
                setError(cause instanceof Error ? cause.message : "No se pudo ubicar el municipio.");
              } finally { setMunicipalityLoading(false); }
            }}><span className="address-result-pin">⌖</span><span>{name}{countryName ? ", " + countryName : ""}</span></button>
          </li>)}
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
