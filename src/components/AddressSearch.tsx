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
    name?: string;
    street?: string;
    housenumber?: string;
    district?: string;
    city?: string;
    county?: string;
    state?: string;
    country?: string;
  };
};

type Props = {
  label: string;
  placeholder: string;
  value: string;
  onChange: (value: string) => void;
  onSelect: (location: SelectedLocation) => void;
  marker: "start" | "end";
};

function featureLabel(feature: PhotonFeature): string {
  const p = feature.properties ?? {};
  const street = [p.housenumber, p.street].filter(Boolean).join(" ");
  return [p.name, street, p.district, p.city, p.county, p.state, p.country]
    .filter((part, index, all) => Boolean(part) && all.indexOf(part) === index)
    .join(", ");
}

export function AddressSearch({ label, placeholder, value, onChange, onSelect, marker }: Props) {
  const [results, setResults] = useState<PhotonFeature[]>([]);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");
  const requestId = useRef(0);

  useEffect(() => {
    const query = value.trim();
    if (query.length < 3) {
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
        url.searchParams.set("limit", "6");
        url.searchParams.set("lang", "es");
        const response = await fetch(url, {
          signal: controller.signal,
          headers: { Accept: "application/json" },
        });
        if (!response.ok) throw new Error("Address search is temporarily unavailable.");
        const data = await response.json();
        if (currentRequest === requestId.current) {
          setResults(Array.isArray(data.features) ? data.features : []);
          setOpen(true);
        }
      } catch (cause) {
        if (!controller.signal.aborted && currentRequest === requestId.current) {
          setResults([]);
          setError(cause instanceof Error ? cause.message : "Could not search this address.");
        }
      } finally {
        if (currentRequest === requestId.current) setLoading(false);
      }
    }, 1000);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [value]);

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
          onBlur={() => window.setTimeout(() => setOpen(false), 150)}
        />
        {loading && <span className="address-search-loading" aria-label="Searching" />}
      </label>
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
      {error && <span className="address-search-error">{error}</span>}
    </div>
  );
}
