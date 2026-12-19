import { useCallback, useEffect, useState } from "react";
import type { OberSession } from "../lib/auth";
import { supabaseConfig } from "../lib/auth";

type Category = "economico" | "estandar" | "comfort" | "xl" | "premium";
const categories: { id: Category; label: string }[] = [
  { id: "economico", label: "Económico" },
  { id: "estandar", label: "Estándar" },
  { id: "comfort", label: "Comfort" },
  { id: "xl", label: "XL" },
  { id: "premium", label: "Premium" },
];
const styles = {
  panel: { border: "1px solid #26384b", borderRadius: 13, padding: 14, display: "grid", gap: 10, background: "#101d2c", color: "#e5edf6" } as const,
  input: { width: "100%", boxSizing: "border-box" as const, padding: "10px 11px", borderRadius: 9, border: "1px solid #34495e", background: "#0a1421", color: "#edf4fb" },
  button: { border: 0, borderRadius: 9, padding: "9px 12px", background: "#38bdf8", color: "#07131f", fontWeight: 800, cursor: "pointer" } as const,
};
export function TaxiCategoryCommissionSettings({ session, countryCode }: { session: OberSession | null; countryCode: string }) {
  const [values, setValues] = useState<Record<Category, string>>({ economico: "10", estandar: "10", comfort: "10", xl: "10", premium: "10" });
  const [busy, setBusy] = useState<Category | "">("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const request = useCallback(async (path: string, method: string, body?: unknown) => {
    if (!session) throw new Error("Inicia sesión como administrador.");
    const { url, key } = supabaseConfig();
    const response = await fetch(url + path, {
      method,
      headers: { apikey: key, Authorization: "Bearer " + session.access_token, ...(body ? { "Content-Type": "application/json" } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
      cache: "no-store",
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.message || data.error || "No se pudo guardar la comisión.");
    return data;
  }, [session?.access_token, session?.user.id]);
  useEffect(() => {
    let active = true;
    void request("/rest/v1/taxi_category_commissions?select=vehicle_category,commission_bps&country_code=eq." + encodeURIComponent(countryCode) + "&is_active=eq.true", "GET")
      .then((rows: { vehicle_category: Category; commission_bps: number }[]) => {
        if (!active) return;
        setValues(current => ({ ...current, ...Object.fromEntries((rows || []).map(row => [row.vehicle_category, String(row.commission_bps / 100)])) }));
      }).catch(e => { if (active) setError(String(e.message || e)); });
    return () => { active = false; };
  }, [request, countryCode]);
  async function save(category: Category) {
    const percentage = Number(values[category]);
    if (!Number.isFinite(percentage) || percentage < 0 || percentage > 50) {
      setError("La comisión debe estar entre 0% y 50%.");
      return;
    }
    setBusy(category); setError(""); setNotice("");
    try {
      await request("/rest/v1/rpc/ober_admin_set_taxi_category_commission", "POST", {
        p_country_code: countryCode,
        p_vehicle_category: category,
        p_commission_bps: Math.round(percentage * 100),
        p_minimum_commission_minor: 0,
      });
      setNotice("Comisión de " + (categories.find(item => item.id === category)?.label || category) + " guardada para " + countryCode + ".");
    } catch (e) { setError(String((e as Error).message || e)); }
    finally { setBusy(""); }
  }
  return <section style={styles.panel} aria-label="Comisiones por categoría de automóvil">
    <div><b>Comisión de Ober por categoría</b><p style={{ margin: "4px 0 0", color: "#94a3b8", fontSize: 12 }}>Porcentaje descontado al conductor. Cada categoría se administra por separado; el cambio aplica a nuevas cotizaciones.</p></div>
    {error && <div role="alert" style={{ color: "#fda4af", fontSize: 12 }}>{error}</div>}
    {notice && <div role="status" style={{ color: "#86efac", fontSize: 12 }}>{notice}</div>}
    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(150px,1fr))", gap: 9 }}>
      {categories.map(category => <div key={category.id} style={{ display: "grid", gap: 6, border: "1px solid #26384b", borderRadius: 10, padding: 10 }}>
        <label style={{ fontSize: 12, fontWeight: 800 }}>{category.label} · %<input aria-label={"Comisión " + category.label} style={styles.input} type="number" min="0" max="50" step="0.1" value={values[category.id]} onChange={e => setValues(current => ({ ...current, [category.id]: e.target.value }))} /></label>
        <button type="button" style={styles.button} disabled={busy !== ""} onClick={() => void save(category.id)}>{busy === category.id ? "Guardando…" : "Guardar comisión"}</button>
      </div>)}
    </div>
  </section>;
}
