import { useCallback, useEffect, useState, type FormEvent } from "react";
import { supabaseConfig, type OberSession } from "../lib/auth";
import "./CorporateFleetDashboard.css";

type Company = {
  id: string;
  company_name: string;
  country_code: string;
  city_name: string;
  contact_phone: string | null;
  is_active: boolean;
};
type ApiResult = { company?: Company | null; error?: string };

export function CorporateFleetDashboard({ session, onSignOut }: { session: OberSession; onSignOut: () => void }) {
  const [company, setCompany] = useState<Company | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [companyName, setCompanyName] = useState("");
  const [countryCode, setCountryCode] = useState("NI");
  const [cityName, setCityName] = useState("");
  const [contactPhone, setContactPhone] = useState("");

  const call = useCallback(async (action: string, payload: Record<string, string> = {}): Promise<ApiResult> => {
    const { url, key } = supabaseConfig();
    const response = await fetch(url + "/functions/v1/corporate-fleet", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        apikey: key,
        Authorization: "Bearer " + session.access_token,
      },
      body: JSON.stringify({ action, ...payload }),
      cache: "no-store",
    });
    const body = await response.json().catch(() => ({})) as ApiResult;
    if (!response.ok) throw new Error(body.error || "No se pudo completar la operación.");
    return body;
  }, [session.access_token]);

  const refresh = useCallback(async () => {
    const result = await call("get");
    setCompany(result.company || null);
    setError("");
  }, [call]);

  useEffect(() => {
    let active = true;
    void call("get").then((result) => {
      if (active) setCompany(result.company || null);
    }).catch((e: unknown) => {
      if (active) setError(e instanceof Error ? e.message : "No se pudo cargar el panel.");
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [call]);

  async function registerCompany(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError("");
    setNotice("");
    try {
      await call("register_company", {
        company_name: companyName.trim(),
        country_code: countryCode.trim().toUpperCase(),
        city_name: cityName.trim(),
        contact_phone: contactPhone.trim(),
      });
      await refresh();
      setNotice("Empresa registrada correctamente.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo registrar la empresa.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <main className="ocf-page">
      <header className="ocf-header">
        <a className="ocf-brand" href="/">Ober <span>Corporativo</span></a>
        <div className="ocf-account">
          <span>{session.user.email || "Cuenta empresarial"}</span>
          <button type="button" onClick={onSignOut}>Cerrar sesión</button>
        </div>
      </header>

      {loading ? (
        <section className="ocf-register"><p>Cargando panel corporativo…</p></section>
      ) : !company ? (
        <section className="ocf-register">
          <span className="ocf-kicker">REGISTRO EMPRESARIAL</span>
          <h1>Registra tu empresa en Ober</h1>
          <p>Crea el perfil de tu empresa para habilitar su espacio administrativo privado. La incorporación de conductores se realizará en una etapa posterior.</p>
          <form onSubmit={registerCompany} className="ocf-form">
            <label>Nombre de la empresa<input value={companyName} onChange={(e) => setCompanyName(e.target.value)} required minLength={2} maxLength={120} placeholder="Ej. Transporte del Norte" /></label>
            <div className="ocf-form-row">
              <label>País (ISO)<input value={countryCode} onChange={(e) => setCountryCode(e.target.value.toUpperCase())} required minLength={2} maxLength={2} pattern="[A-Z]{2}" /></label>
              <label>Ciudad<input value={cityName} onChange={(e) => setCityName(e.target.value)} required minLength={2} maxLength={120} placeholder="Ej. Managua" /></label>
            </div>
            <label>Teléfono de contacto<input value={contactPhone} onChange={(e) => setContactPhone(e.target.value)} type="tel" maxLength={32} placeholder="+505…" /></label>
            <button type="submit" disabled={saving}>{saving ? "Registrando…" : "Registrar empresa"}</button>
          </form>
        </section>
      ) : (
        <div className="ocf-content">
          <section className="ocf-welcome">
            <div>
              <span className="ocf-kicker">PANEL ADMINISTRATIVO</span>
              <h1>{company.company_name}</h1>
              <p>{company.city_name}, {company.country_code} · Cuenta corporativa {company.is_active ? "activa" : "inactiva"}</p>
            </div>
            <button className="ocf-refresh-button" type="button" onClick={() => void refresh()}>Actualizar</button>
          </section>

          <section className="ocf-metrics">
            <article><span>Conductores vinculados</span><b>—</b></article>
            <article><span>Conectados</span><b>—</b></article>
            <article><span>En servicio</span><b>—</b></article>
            <article><span>Disponibles</span><b>—</b></article>
          </section>

          <section className="ocf-panel">
            <span className="ocf-kicker">ETAPA 1 · CONFIGURACIÓN INICIAL</span>
            <h2>Tu espacio corporativo está creado</h2>
            <p>En esta primera etapa ya tienes tu cuenta empresarial y un panel privado. La conexión de conductores, los estados en tiempo real y el mapa de ubicación se incorporarán por separado, después de definir y probar el proceso de autorización de cada chofer.</p>
            <div className="ocf-next-step">
              <strong>Próxima etapa</strong>
              <span>Diseñar el proceso seguro para que un conductor Ober autorice su incorporación a una flota.</span>
            </div>
          </section>

          <section className="ocf-panel ocf-company-details">
            <h2>Datos de la empresa</h2>
            <dl>
              <div><dt>Empresa</dt><dd>{company.company_name}</dd></div>
              <div><dt>País</dt><dd>{company.country_code}</dd></div>
              <div><dt>Ciudad</dt><dd>{company.city_name}</dd></div>
              <div><dt>Teléfono</dt><dd>{company.contact_phone || "No registrado"}</dd></div>
              <div><dt>Estado</dt><dd>{company.is_active ? "Activa" : "Inactiva"}</dd></div>
            </dl>
          </section>
        </div>
      )}
      {error && <p className="ocf-error" role="alert">{error}</p>}
      {notice && <p className="ocf-notice" role="status">{notice}</p>}
    </main>
  );
}
