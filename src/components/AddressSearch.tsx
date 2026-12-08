import { useEffect, useRef, useState } from "react";
import "./AddressSearch.css";

export type SelectedLocation = {
  label: string;
  latitude: number;
  longitude: number;
};

type PhotonFeature = {
  geometry?: { coordinates?: [number, number] };
  properties?: {
    name?: string; street?: string; housenumber?: string; district?: string;
    city?: string; county?: string; state?: string; country?: string;
  };
};

type Props = {
  label: string;
  placeholder: string;
  value: string;
  onChange: (value: string) => void;
  onSelect: (location: SelectedLocation) => void;
  marker: "start" | "end";
  locationBias?: { latitude: number; longitude: number } | null;
  onUseCurrentLocation?: () => void;
  locating?: boolean;
};

function featureLabel(feature: PhotonFeature): string {
  const p = feature.properties ?? {};
  const street = [p.housenumber, p.street].filter(Boolean).join(" ");
  return [p.name, street, p.district, p.city, p.county, p.state, p.country]
    .filter((part, index, all) => Boolean(part) && all.indexOf(part) === index)
    .join(", ");
}

export function AddressSearch({
  label, placeholder, value, onChange, onSelect, marker,
  locationBias, onUseCurrentLocation, locating = false,
}: Props) {
  const [results, setResults] = useState<PhotonFeature[]>([]);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");
  const requestId = useRef(0);

  useEffect(() => {
    const query = value.trim();
    if (query.length < 2) {
      setResults([]);
      setLoading(false);
      setError("");
      return;
    }

    const currentRequest = ++requestId.current;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setLoading(true);
      setError("");
      try {
        const url = new URL("https://photon.komoot.io/api/");
        url.searchParams.set("q", query);
        url.searchParams.set("limit", "8");
        url.searchParams.set("lang", "es");
        if (locationBias) {
          url.searchParams.set("lat", String(locationBias.latitude));
          url.searchParams.set("lon", String(locationBias.longitude));
        }
        const response = await fetch(url, {
          signal: controller.signal,
          headers: { Accept: "application/json" },
        });
        if (!response.ok) throw new Error("La búsqueda de direcciones no está disponible temporalmente.");
        const data = await response.json();
        if (currentRequest === requestId.current) {
          setResults(Array.isArray(data.features) ? data.features : []);
          setOpen(true);
        }
      } catch (cause) {
        if (!controller.signal.aborted && currentRequest === requestId.current) {
          setResults([]);
          setError(cause instanceof Error ? cause.message : "No se pudo buscar esta dirección.");
        }
      } finally {
        if (currentRequest === requestId.current) setLoading(false);
      }
    }, 350);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [value, locationBias?.latitude, locationBias?.longitude]);

  return (
    <div className="address-search">
      <label className="address-search-field">
        <span className={marker === "start" ? "location-marker start-marker" : "location-marker end-marker"} />
        <input
          aria-label={label}
          aria-autocomplete="list"
          aria-expanded={open && results.length > 0}
          placeholder={placeholder}
          value={value}
          onChange={(event) => {
            onChange(event.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => window.setTimeout(() => setOpen(false), 180)}
        />
        {loading && <span className="address-search-loading" aria-label="Buscando" />}
      </label>
      {marker === "start" && onUseCurrentLocation && (
        <button
          type="button"
          className="address-use-location"
          onClick={onUseCurrentLocation}
          disabled={locating}
        >
          <span aria-hidden="true">◎</span>
          {locating ? "Obteniendo ubicación…" : "Usar mi ubicación actual"}
        </button>
      )}
      {open && results.length > 0 && (
        <ul className="address-search-results" role="listbox">
          {results.map((feature, index) => {
            const coordinates = feature.geometry?.coordinates;
            const text = featureLabel(feature);
            if (!coordinates || !text) return null;
            return (
              <li key={`${coordinates[0]}-${coordinates[1]}-${index}`}>
                <button
                  type="button"
                  role="option"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => {
                    onChange(text);
                    onSelect({ label: text, longitude: coordinates[0], latitude: coordinates[1] });
                    setOpen(false);
                    setResults([]);
                  }}
                >
                  <span className="address-result-pin">⌖</span>
                  <span>{text}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {open && value.trim().length >= 2 && !loading && results.length === 0 && !error && (
        <span className="address-search-error">No encontramos direcciones. Prueba con otra referencia o barrio.</span>
      )}
      {error && <span className="address-search-error">{error}</span>}
    </div>
  );
}
