import { useCallback, useEffect, useState } from "react";
import type { CSSProperties, FormEvent } from "react";
import type { OberSession } from "../lib/auth";
import { getCurrentSession, supabaseConfig } from "../lib/auth";

type Company = {
  id: string;
  company_name: string;
  legal_name: string | null;
  tax_id: string | null;
  country_code: string;
  admin_user_id: string;
  admin_email: string;
  admin_name: string | null;
  status: "active" | "suspended";
  created_at: string;
};
type Country = { code: string; name: string };

export function OberCorporateAdmin({ session }: { session: OberSession }) {
  const [companies, setCompanies] = useState<Company[]>([]);
  const [countries, setCountries] = useState<Country[]>([]);
  const [companyName, setCompanyName] = useState("");
  const [legalName, setLegalName] = useState("");
  const [taxId, setTaxId] = useState("");
  const [countryCode, setCountryCode] = useState("NI");
  const [adminName, setAdminName] = useState("");
  const [adminEmail, setAdminEmail] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  const request = useCallback(async (method: "GET" | "POST", payload?: Record<string, string>) => {
    const { url, key } = supabaseConfig();
    const current = await getCurrentSession();
    const token = current?.access_token ?? session.access_token;
    if (!token) throw new Error("La sesión administrativa expiró. Vuelve a iniciar sesión.");
    const response = await fetch(`${url}/functions/v1/manage-ober-corporate-companies`, {
      method,
      headers: {
        apikey: key,
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      ...(payload ? { body: JSON.stringify(payload) } : {}),
      cache: "no-store",
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.error || "No se pudo completar la operación.");
    return body;
  }, [session.access_token]);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const body = await request("GET");
      setCompanies(Array.isArray(body.companies) ? body.companies : []);
      setCountries(Array.isArray(body.countries) ? body.countries : []);
      setCountryCode(current => body.countries?.some((country: Country) => country.code === current)
        ? current
        : (body.countries?.[0]?.code ?? ""));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo cargar el directorio corporativo.");
    } finally {
      setLoading(false);
    }
  }, [request]);

  useEffect(() => { void load(); }, [load]);

  const createCompany = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setError("");
    setNotice("");
    try {
      await request("POST", {
        company_name: companyName,
        legal_name: legalName,
        tax_id: taxId,
        country_code: countryCode,
        admin_name: adminName,
        admin_email: adminEmail,
      });
      setNotice("Empresa creada y vinculada a la cuenta Ober existente.");
      setCompanyName("");
      setLegalName("");
      setTaxId("");
      setAdminName("");
      setAdminEmail("");
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo crear la empresa.");
    } finally {
      setSaving(false);
    }
  };

  return <section aria-label="Administración de Ober Corporativo" style={{ display: "grid", gap: 16, minWidth: 0 }}>
    <header className="ober-admin-welcome">
      <div>
        <span>GESTIÓN EMPRESARIAL</span>
        <h2>Ober Corporativo</h2>
        <p>Registra empresas y vincula a cada una una cuenta administradora que ya exista en Ober.</p>
      </div>
      <div className="ober-admin-welcome-icon">▣</div>
    </header>
    <div className="ober-admin-metrics">
      <Metric label="Empresas registradas" value={companies.length} detail="Directorio corporativo" />
      <Metric label="Activas" value={companies.filter(company => company.status === "active").length} detail="Acceso corporativo habilitado" />
      <Metric label="Suspendidas" value={companies.filter(company => company.status === "suspended").length} detail="Acceso corporativo restringido" />
    </div>
    {notice && <div className="ober-admin-alert" role="status">{notice}</div>}
    {error && <div className="ober-admin-alert" role="alert">{error}</div>}
    <article className="ober-admin-card">
      <div className="ober-admin-card-head">
        <div><span className="ober-admin-kicker">NUEVA EMPRESA</span><h3>Registrar empresa y asignar administrador</h3></div>
      </div>
      <form onSubmit={createCompany} style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(min(100%,230px),1fr))", gap: 12 }}>
        <label style={fieldStyle}>Nombre comercial<input required minLength={2} maxLength={160} value={companyName} onChange={event => setCompanyName(event.target.value)} placeholder="Nombre de la empresa" /></label>
        <label style={fieldStyle}>Razón social (opcional)<input maxLength={200} value={legalName} onChange={event => setLegalName(event.target.value)} placeholder="Razón social" /></label>
        <label style={fieldStyle}>RUC / identificación fiscal (opcional)<input maxLength={80} value={taxId} onChange={event => setTaxId(event.target.value)} placeholder="Identificación fiscal" /></label>
        <label style={fieldStyle}>País<select required value={countryCode} onChange={event => setCountryCode(event.target.value)}>{countries.map(country => <option key={country.code} value={country.code}>{country.name} ({country.code})</option>)}</select></label>
        <label style={fieldStyle}>Nombre del administrador<input maxLength={160} value={adminName} onChange={event => setAdminName(event.target.value)} placeholder="Nombre completo" /></label>
        <label style={fieldStyle}>Correo del administrador corporativo<input required type="email" maxLength={254} value={adminEmail} onChange={event => setAdminEmail(event.target.value)} placeholder="admin@empresa.com" /></label>
        <div style={{ gridColumn: "1 / -1", display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
          <button type="submit" disabled={saving || loading || countries.length === 0}>{saving ? "Registrando…" : "Registrar empresa"}</button>
          <small className="ober-admin-muted">Solo se asignan cuentas que ya están registradas en Ober. No se crean contraseñas ni cuentas nuevas.</small>
        </div>
      </form>
    </article>
    <article className="ober-admin-card">
      <div className="ober-admin-card-head">
        <div><span className="ober-admin-kicker">DIRECTORIO</span><h3>Empresas corporativas</h3></div>
        <button type="button" onClick={() => void load()} disabled={loading}>↻ Actualizar</button>
      </div>
      {loading ? <div className="ober-admin-empty">Cargando empresas…</div>
        : companies.length === 0 ? <div className="ober-admin-empty">Todavía no hay empresas corporativas registradas.</div>
        : <div className="ober-admin-table-wrap"><table><thead><tr><th>Empresa</th><th>País</th><th>Administrador</th><th>Estado</th><th>Registro</th></tr></thead><tbody>
          {companies.map(company => <tr key={company.id}>
            <td><b>{company.company_name}</b><small>{company.legal_name || company.tax_id || company.id}</small></td>
            <td>{company.country_code}</td>
            <td><b>{company.admin_name || "Administrador corporativo"}</b><small>{company.admin_email}</small></td>
            <td><span className={company.status === "active" ? "ober-admin-status is-good" : "ober-admin-status is-bad"}>{company.status === "active" ? "Activa" : "Suspendida"}</span></td>
            <td>{new Date(company.created_at).toLocaleDateString("es-NI")}</td>
          </tr>)}
        </tbody></table></div>}
    </article>
  </section>;
}

const fieldStyle: CSSProperties = { display: "grid", gap: 6, color: "var(--ober-text, #dbe6f2)", fontSize: 12, fontWeight: 650 };
function Metric({ label, value, detail }: { label: string; value: number; detail: string }) {
  return <article className="ober-admin-metric"><small>{label}</small><b>{value}</b><em>{detail}</em></article>;
}
