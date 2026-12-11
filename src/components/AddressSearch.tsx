import { useEffect, useRef, useState } from "react";
import "./AddressSearch.css";
import { LocationPinPicker, type MapPoint } from "./LocationPinPicker";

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

function uniqueFeatures(features: PhotonFeature[]): PhotonFeature[] {
  const seen = new Set<string>();
  return features.filter((feature) => {
    const c = feature.geometry?.coordinates;
    const label = featureLabel(feature);
    if (!c || !label || !Number.isFinite(c[0]) || !Number.isFinite(c[1])) return false;
    // Suppress repeated display labels even when geocoders return slightly
    // different coordinates for the same named place.
    const key = label.trim().replace(/\s+/g, " ").toLocaleLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function prioritizeCountry(features: PhotonFeature[], countryCode?: string | null, countryName?: string | null): PhotonFeature[] {
  const code = countryCode?.trim().toUpperCase();
  const name = countryName?.trim().toLocaleLowerCase();
  return uniqueFeatures(features).sort((a, b) => {
    const matches = (feature: PhotonFeature) => {
      const p = feature.properties ?? {};
      return Boolean((code && p.countrycode?.toUpperCase() === code) || (name && p.country?.toLocaleLowerCase() === name));
    };
    return Number(matches(b)) - Number(matches(a));
  });
}


function isDetailedAddressQuery(query: string): boolean {
  return /\d|\b(calle|callejón|avenida|av\.?|carretera|km\.?|manzana|reparto|residencial|barrio|casa|número|numero)\b/i.test(query);
}

function keepPreciseAddressMatches(features: PhotonFeature[], query: string): PhotonFeature[] {
  if (!isDetailedAddressQuery(query)) return features;
  const needsHouseNumber = /\d/.test(query);
  const tokens = query.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLocaleLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((token) => token.length >= 3 && !["calle", "callejon", "avenida", "carretera", "barrio", "manzana", "reparto", "residencial", "casa", "numero", "managua", "nicaragua"].includes(token));
  return features.filter((feature) => {
    const properties = feature.properties ?? {};
    const name = properties.name ?? "";
    const detail = [properties.housenumber, properties.street, name, properties.district].filter(Boolean).join(" ")
      .normalize("NFD").replace(/\p{Diacritic}/gu, "").toLocaleLowerCase();
    const addressCore = [properties.housenumber, properties.street, name].filter(Boolean).join(" ");
    if (needsHouseNumber && !/\d/.test(addressCore)) return false;
    return !tokens.length || tokens.some((token) => detail.includes(token));
  });
}

async function searchLocations(
  query: string,
  bias: Props["locationBias"],
  countryName: string | null | undefined,
  countryCode: string | null | undefined,
  signal: AbortSignal,
): Promise<PhotonFeature[]> {
  const detailedAddress = isDetailedAddressQuery(query);
  // Keep the user's exact free-form query. The detected country is a ranking hint,
  // never a hard filter: users may enter another country, city, street or landmark.
  const photonUrl = new URL("https://photon.komoot.io/api/");
  photonUrl.searchParams.set("q", query);
  photonUrl.searchParams.set("limit", "30");
  photonUrl.searchParams.set("lang", "es");
  if (bias) {
    photonUrl.searchParams.set("lat", String(bias.latitude));
    photonUrl.searchParams.set("lon", String(bias.longitude));
  }

  const photonController = new AbortController();
  const abortPhoton = () => photonController.abort();
  signal.addEventListener("abort", abortPhoton, { once: true });
  const photonTimeout = window.setTimeout(() => photonController.abort(), 5000);
  try {
    const response = await fetch(photonUrl, { signal: photonController.signal, headers: { Accept: "application/json" } });
    if (response.ok) {
      const data = await response.json();
      const features = keepPreciseAddressMatches(prioritizeCountry(Array.isArray(data.features) ? data.features as PhotonFeature[] : [], countryCode, countryName), query);
      if (features.length) return features.slice(0, 20);
    }
  } catch (error) {
    if (signal.aborted) throw error;
    // A slow or unavailable Photon service must not block the backup geocoder.
  } finally {
    window.clearTimeout(photonTimeout);
    signal.removeEventListener("abort", abortPhoton);
  }

  // Independent place-name fallback (businesses, landmarks, streets and addresses).
  // Photon can be temporarily rate-limited or return an empty feature set.
  const placeController = new AbortController();
  const abortPlace = () => placeController.abort();
  signal.addEventListener("abort", abortPlace, { once: true });
  const placeTimeout = window.setTimeout(() => placeController.abort(), 8000);
  try {
    const placeUrl = new URL("https://nominatim.openstreetmap.org/search");
    placeUrl.searchParams.set("q", query);
    placeUrl.searchParams.set("format", "jsonv2");
    placeUrl.searchParams.set("addressdetails", "1");
    placeUrl.searchParams.set("limit", "20");
    placeUrl.searchParams.set("accept-language", "es");
    const placeResponse = await fetch(placeUrl, { signal: placeController.signal, headers: { Accept: "application/json" } });
    if (placeResponse.ok) {
      const placeData = await placeResponse.json();
      const placeFeatures = (Array.isArray(placeData) ? placeData : []).map((item: Record<string, any>) => {
        const address = item["address"] ?? {};
        return {
          geometry: { coordinates: [Number(item["lon"]), Number(item["lat"])] as [number, number] },
          properties: {
            name: item["name"] || address.amenity || address.shop || address.tourism || address.leisure || "",
            housenumber: address.house_number,
            street: address.road || address.pedestrian || address.residential,
            district: address.suburb || address.neighbourhood || address.quarter,
            city: address.city || address.town || address.village || address.municipality,
            county: address.county,
            state: address.state || address.region,
            country: address.country,
            countrycode: String(address.country_code || "").toUpperCase(),
          },
        } as PhotonFeature;
      });
      const normalizedPlaces = keepPreciseAddressMatches(prioritizeCountry(placeFeatures, countryCode, countryName), query);
      if (normalizedPlaces.length) return normalizedPlaces.slice(0, 20);
    }
  } catch (error) {
    if (signal.aborted) throw error;
    // Keep trying the city geocoder if the place service is unavailable.
  } finally {
    window.clearTimeout(placeTimeout);
    signal.removeEventListener("abort", abortPlace);
  }

  // Open-Meteo is a settlement-only fallback. Never downgrade a detailed
  // street/house-number query to a city center and present it as an exact address.
  if (detailedAddress) return [];

  // Final fallback for settlements and municipalities.
  const cityUrl = new URL("https://geocoding-api.open-meteo.com/v1/search");
  cityUrl.searchParams.set("name", query);
  cityUrl.searchParams.set("count", "15");
  cityUrl.searchParams.set("language", "es");
  cityUrl.searchParams.set("format", "json");
  const fallbackResponse = await fetch(cityUrl, { signal, headers: { Accept: "application/json" } });
  if (!fallbackResponse.ok) throw new Error("No se pudo completar la búsqueda de ubicaciones.");
  const fallbackData = await fallbackResponse.json();
  const fallbackFeatures = (Array.isArray(fallbackData.results) ? fallbackData.results : []).map((item: Record<string, any>) => ({
    geometry: { coordinates: [Number(item["longitude"]), Number(item["latitude"])] as [number, number] },
    properties: {
      name: item["name"], city: item["name"], state: item["admin1"], country: item["country"],
      countrycode: String(item["country_code"] || "").toUpperCase(),
    },
  } as PhotonFeature));
  return prioritizeCountry(fallbackFeatures, countryCode, countryName).slice(0, 20);
}

export function AddressSearch({
  label, placeholder, value, onChange, onSelect, marker, locationBias, countryName, countryCode,
  onUseCurrentLocation, locating = false,
}: Props) {
  const [results, setResults] = useState<PhotonFeature[]>([]);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");
  const [mapOpen, setMapOpen] = useState(false);
  const requestId = useRef(0);
  const selectedValue = useRef<string | null>(null);

  async function confirmMapPoint(point: MapPoint) {
    let addressLabel = "";
    try {
      const url = new URL("https://photon.komoot.io/reverse");
      url.searchParams.set("lat", String(point.latitude));
      url.searchParams.set("lon", String(point.longitude));
      url.searchParams.set("lang", "es");
      const response = await fetch(url, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(6000) });
      if (response.ok) {
        const data = await response.json();
        const feature = data.features?.[0] as PhotonFeature | undefined;
        addressLabel = feature ? featureLabel(feature) : "";
      }
    } catch {
      // The selected map coordinates remain authoritative if reverse lookup is unavailable.
    }
    const label = addressLabel
      ? addressLabel + " · punto ajustado en el mapa"
      : "Punto exacto en el mapa (" + point.latitude.toFixed(6) + ", " + point.longitude.toFixed(6) + ")";
    selectedValue.current = label.trim().replace(/\s+/g, " ");
    onChange(label);
    onSelect({ label, latitude: point.latitude, longitude: point.longitude });
    setMapOpen(false);
    setOpen(false);
    setResults([]);
    setError("");
  }

  useEffect(() => {
    const query = value.trim().replace(/\s+/g, " ");
    // A chosen suggestion is a committed location, not a new search query.
    // Country/bias updates after selection must not reopen the suggestions.
    if (selectedValue.current === query) {
      requestId.current += 1;
      setResults([]);
      setLoading(false);
      setError("");
      setOpen(false);
      return;
    }
    if (query.length < 2) {
      requestId.current += 1;
      setResults([]);
      setLoading(false);
      setError("");
      return;
    }

    const currentRequest = ++requestId.current;
    const controller = new AbortController();
    const debounce = window.setTimeout(() => {
      setLoading(true);
      setError("");
      setOpen(true);
      const timeout = window.setTimeout(() => controller.abort(), 20000);
      void searchLocations(query, locationBias, countryName, countryCode, controller.signal)
        .then((features) => {
          if (currentRequest !== requestId.current) return;
          setResults(features);
          setOpen(true);
          if (!features.length) setError("No encontramos un punto preciso. Agrega calle, número, barrio y ciudad, o ajusta el pin en el mapa.");
        })
        .catch((cause) => {
          if (currentRequest !== requestId.current) return;
          setResults([]);
          setError(controller.signal.aborted
            ? "La búsqueda tardó demasiado. Comprueba tu conexión e inténtalo de nuevo."
            : cause instanceof Error ? cause.message : "No se pudo completar la búsqueda. Intenta nuevamente.");
        })
        .finally(() => {
          window.clearTimeout(timeout);
          if (currentRequest === requestId.current) setLoading(false);
        });
    }, 1000);

    return () => {
      window.clearTimeout(debounce);
      controller.abort();
    };
  }, [value, countryName, countryCode, locationBias?.latitude, locationBias?.longitude]);

  return (
    <div className="address-search">
      <label className="address-search-field">
        <span className={marker === "start" ? "location-marker start-marker" : "location-marker end-marker"}></span>
        <input
          aria-label={label}
          aria-autocomplete="list"
          aria-expanded={open && results.length > 0}
          name={marker === "start" ? "ober-pickup-location" : "ober-destination-location"}
          autoComplete="off"
          placeholder={placeholder}
          value={value}
          onChange={(event) => { selectedValue.current = null; onChange(event.target.value); setOpen(true); }}
          onFocus={() => {
            const committedValue = value.trim().replace(/\s+/g, " ");
            if (selectedValue.current !== committedValue) setOpen(true);
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              setOpen(false);
              return;
            }
            if (event.key === "Enter" && results.length > 0) {
              event.preventDefault();
              const feature = results[0];
              if (!feature) return;
              const coordinates = feature.geometry?.coordinates;
              const text = featureLabel(feature);
              if (coordinates && text) {
                selectedValue.current = text;
                onSelect({ label: text, longitude: coordinates[0], latitude: coordinates[1] });
                setOpen(false);
                setResults([]);
                setError("");
              }
            }
          }}
          onBlur={() => window.setTimeout(() => setOpen(false), 180)}
        />
        {loading && <span className="address-search-loading" aria-label="Buscando"></span>}
      </label>
      <button
        type="button"
        className="address-map-toggle"
        aria-expanded={mapOpen}
        onClick={() => setMapOpen((current) => !current)}
      >
        <span aria-hidden="true">⌖</span>{mapOpen ? "Cerrar mapa" : "Ajustar punto exacto en el mapa"}
      </button>
      {mapOpen && (
        <LocationPinPicker
          initialCenter={locationBias}
          onCancel={() => setMapOpen(false)}
          onConfirm={(point) => { void confirmMapPoint(point); }}
        />
      )}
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
            return (
              <li key={coordinates[0] + "-" + coordinates[1] + "-" + index}>
                <button type="button" role="option" onMouseDown={(event) => event.preventDefault()} onClick={() => {
                  selectedValue.current = text;
                    onSelect({ label: text, longitude: coordinates[0], latitude: coordinates[1] });
                  setOpen(false);
                  setResults([]);
                  setError("");
                }}>
                  <span className="address-result-pin">⌖</span><span>{text}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {open && error && <span className="address-search-error" role="status">{error}</span>}
    </div>
  );
}
