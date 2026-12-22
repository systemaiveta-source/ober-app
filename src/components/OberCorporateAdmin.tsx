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

  const request = useCallback(async (method: "GET" | "POST" | "PATCH", payload?: Record<string, string>) => {
    const { url, key } = supabaseConfig();
    const current = await getCurrentSession();
    const token = current?.access_token ?? session.access_token;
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
      setCompanies(body.companies ?? []);
      setCountries(body.countries ?? []);
      setCountryCode(current => body.countries?.some((country: Country) => country.code === current)
        ? current
        : (body.countries?.[0]?.code ?? ""));
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo cargar el directorio corporativo.");
    } finally {
      setLoading(false);
    }
  }, [request]);

  useEffect(() => { void load(); }, [load]);

  const toggleCompanyStatus = async (company: Company) => {
    if (saving) return;
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const status = company.status === "active" ? "suspended" : "active";
      await request("PATCH", { id: company.id, status });
      setNotice(status === "active" ? "Empresa reactivada correctamente." : "Empresa suspendida correctamente.");
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo actualizar el estado de la empresa.");
    } finally {
      setSaving(false);
    }
  };

  const createCompany = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (saving || loading) return;
    const cleanCompanyName = companyName.trim();
    const cleanLegalName = legalName.trim();
    const cleanTaxId = taxId.trim();
    const cleanAdminName = adminName.trim();
    const cleanAdminEmail = adminEmail.trim().toLowerCase();
    if (cleanCompanyName.length < 2 || cleanCompanyName.length > 160) {
      setError("El nombre comercial debe tener entre 2 y 160 caracteres.");
      return;
    }
    if (cleanLegalName && (cleanLegalName.length < 2 || cleanLegalName.length > 200)) {
      setError("La razón social debe tener entre 2 y 200 caracteres.");
      return;
    }
    if (cleanTaxId && (cleanTaxId.length < 3 || cleanTaxId.length > 80)) {
      setError("La identificación fiscal debe tener entre 3 y 80 caracteres.");
      return;
    }
    if (cleanAdminName && (cleanAdminName.length < 2 || cleanAdminName.length > 160)) {
      setError("El nombre del administrador debe tener entre 2 y 160 caracteres.");
      return;
    }
    if (!countryCode || !/^[A-Z]{2}$/.test(countryCode)) {
      setError("Selecciona un país habilitado.");
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanAdminEmail) || cleanAdminEmail.length > 254) {
      setError("Introduce un correo válido para el administrador corporativo.");
      return;
    }
    setSaving(true);
    setError("");
    setNotice("");
    try {
      await request("POST", {
        company_name: cleanCompanyName,
        legal_name: cleanLegalName,
        tax_id: cleanTaxId,
        country_code: countryCode,
        admin_name: cleanAdminName,
        admin_email: cleanAdminEmail,
      });
      setNotice("Empresa registrada y vinculada a la cuenta Ober existente.");
      setCompanyName("");
      setLegalName("");
      setTaxId("");
      setAdminName("");
      setAdminEmail("");
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo registrar la empresa.");
    } finally {
      setSaving(false);
    }
  };

  return <section aria-label="Administración de Ober Corporativo" style={{ display: "grid", gap: 16, minWidth: 0 }}>
    <header className="ober-admin-welcome">
      <div>
        <span>GESTIÓN EMPRESARIAL</span>
        <h2>Ober Corporativo</h2>
        <p>Crea una empresa y asigna su administrador. Cada cuenta corporativa queda vinculada a una sola empresa.</p>
      </div>
      <div className="ober-admin-welcome-icon">▣</div>
    </header>

    <div className="ober-admin-metrics">
      <Metric label="Empresas registradas" value={companies.length} detail="Empresas creadas desde Ober" />
      <Metric label="Activas" value={companies.filter(c => c.status === "active").length} detail="Con acceso corporativo habilitado" />
      <Metric label="Suspendidas" value={companies.filter(c => c.status === "suspended").length} detail="Sin acceso corporativo" />
    </div>

    {notice && <div className="ober-admin-alert" role="status">{notice}</div>}
    {error && <div className="ober-admin-alert" role="alert">{error}</div>}

    <article className="ober-admin-card">
      <div className="ober-admin-card-head">
        <div><span className="ober-admin-kicker">NUEVA EMPRESA</span><h3>Crear empresa y asignar administrador</h3></div>
      </div>
      <form onSubmit={createCompany} style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(min(100%,230px),1fr))", gap: 12 }}>
        <label style={fieldStyle}>Nombre comercial<input required minLength={2} maxLength={160} value={companyName} onChange={e => setCompanyName(e.target.value)} placeholder="Nombre de la empresa" /></label>
        <label style={fieldStyle}>Razón social (opcional)<input maxLength={200} minLength={2} value={legalName} onChange={e => setLegalName(e.target.value)} placeholder="Razón social" /></label>
        <label style={fieldStyle}>RUC / identificación fiscal (opcional)<input maxLength={80} minLength={3} value={taxId} onChange={e => setTaxId(e.target.value)} placeholder="Identificación fiscal" /></label>
        <label style={fieldStyle}>País<select required disabled={loading || countries.length === 0} value={countryCode} onChange={e => setCountryCode(e.target.value)}>{countries.map(c => <option key={c.code} value={c.code}>{c.name} ({c.code})</option>)}</select></label>
        <label style={fieldStyle}>Nombre del administrador<input maxLength={160} minLength={2} value={adminName} onChange={e => setAdminName(e.target.value)} placeholder="Nombre completo" /></label>
        <label style={fieldStyle}>Correo del administrador corporativo<input required type="email" maxLength={254} value={adminEmail} onChange={e => setAdminEmail(e.target.value)} placeholder="admin@empresa.com" /></label>
        <div style={{ gridColumn: "1 / -1", display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
          <button type="submit" disabled={saving || loading || countries.length === 0 || !countryCode}>{saving ? "Creando empresa…" : "Crear empresa y asignar administrador"}</button>
          <small className="ober-admin-muted">Solo se puede asignar una cuenta que ya esté registrada en Ober. La cuenta conservará sus credenciales actuales.</small>
        </div>
      </form>
    </article>

    <article className="ober-admin-card">
      <div className="ober-admin-card-head">
        <div><span className="ober-admin-kicker">DIRECTORIO</span><h3>Empresas corporativas</h3></div>
        <button type="button" className="ober-corporate-action" onClick={() => void load()} disabled={loading}>↻ Actualizar lista</button>
      </div>
      {loading ? <div className="ober-admin-empty">Cargando empresas…</div> : companies.length === 0
        ? <div className="ober-admin-empty">Todavía no se han creado empresas corporativas.</div>
        : <div className="ober-admin-table-wrap"><table><thead><tr><th>Empresa</th><th>País</th><th>Administrador</th><th>Estado</th><th>Creación</th><th>Acciones</th></tr></thead><tbody>
          {companies.map(company => <tr key={company.id}>
            <td><b>{company.company_name}</b><small>{company.legal_name || company.tax_id || company.id}</small></td>
            <td>{company.country_code}</td>
            <td><b>{company.admin_name || "Administrador corporativo"}</b><small>{company.admin_email}</small></td>
            <td><span className={company.status === "active" ? "ober-status is-good" : "ober-status is-bad"}>{company.status === "active" ? "Activa" : "Suspendida"}</span></td>
            <td>{new Date(company.created_at).toLocaleDateString("es-NI")}</td>
            <td><button type="button" className={`ober-corporate-action ${company.status === "active" ? "is-danger" : "is-primary"}`} disabled={saving} onClick={() => void toggleCompanyStatus(company)}>{company.status === "active" ? "Suspender" : "Reactivar"}</button></td>
          </tr>)}
        </tbody></table></div>}
    </article>
  </section>;
}

const fieldStyle: CSSProperties = {
  display: "grid", gap: 6, color: "var(--ober-text, #dbe6f2)", fontSize: 12, fontWeight: 650,
};
function Metric({ label, value, detail }: { label: string; value: number; detail: string }) {
  return <article className="ober-admin-metric"><small>{label}</small><b>{value}</b><em>{detail}</em></article>;
}
