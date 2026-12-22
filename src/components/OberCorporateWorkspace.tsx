import { useEffect, useState } from "react";
import type { OberSession } from "../lib/auth";
import { getCurrentSession, signOut, supabaseConfig } from "../lib/auth";
import { OberCorporateFleetPanel } from "./OberCorporateFleetPanel";
import "./OberCorporateDashboard.css";

type CorporateCompany = {
  id: string;
  company_name: string;
  legal_name: string | null;
  tax_id: string | null;
  country_code: string;
  admin_email: string;
  admin_name: string | null;
  status: "active" | "suspended";
  created_at: string;
};

export function OberCorporateWorkspace({ session }: { session: OberSession }) {
  const [company, setCompany] = useState<CorporateCompany | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    const load = async () => {
      setLoading(true);
      setError("");
      try {
        const current = await getCurrentSession();
        const token = current?.access_token ?? session.access_token;
        const { url, key } = supabaseConfig();
        const query = new URLSearchParams({
          select: "id,company_name,legal_name,tax_id,country_code,admin_email,admin_name,status,created_at",
          admin_user_id: "eq." + session.user.id,
          limit: "1",
        });
        const response = await fetch(`${url}/rest/v1/ober_corporate_companies?${query.toString()}`, {
          headers: { apikey: key, Authorization: `Bearer ${token}` },
          cache: "no-store",
        });
        if (!response.ok) throw new Error("No se pudo cargar la información de tu empresa.");
        const rows = await response.json() as CorporateCompany[];
        if (!rows[0]) throw new Error("No se encontró una empresa asignada a esta cuenta.");
        if (active) setCompany(rows[0]);
      } catch (cause) {
        if (active) setError(cause instanceof Error ? cause.message : "No se pudo cargar el espacio corporativo.");
      } finally {
        if (active) setLoading(false);
      }
    };
    void load();
    return () => { active = false; };
  }, [session.user.id, session.access_token]);

  const logout = async () => {
    try {
      await signOut();
    } finally {
      window.location.assign("/");
    }
  };

  return <main className="ober-app ober-corporate-workspace" style={{ minHeight: "100vh", padding: "24px 16px 48px" }}>
    <div style={{ width: "min(100%, 960px)", margin: "0 auto" }}>
      <header style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 16, flexWrap: "wrap", marginBottom: 28 }}>
        <a href="/" aria-label="Ober" style={{ display: "inline-flex", alignItems: "center" }}>
          <img src="/over-logo-dark.svg" alt="Ober" style={{ width: 132, maxHeight: 44, objectFit: "contain" }} />
        </a>
        <button type="button" className="ober-corporate-action" onClick={() => void logout()}>Cerrar sesión</button>
      </header>
      <section className="ober-admin-welcome">
        <div>
          <span>ESPACIO EMPRESARIAL</span>
          <h1 style={{ margin: "8px 0" }}>Ober Corporativo</h1>
          <p>Consulta de la información básica de tu empresa.</p>
        </div>
        <div className="ober-admin-welcome-icon">▣</div>
      </section>
      {loading ? <article className="ober-admin-card" role="status">Cargando información de tu empresa…</article>
        : error ? <article className="ober-admin-card" role="alert"><h2>No se pudo abrir el espacio corporativo</h2><p>{error}</p><p>El acceso a las demás áreas de Ober permanece bloqueado para esta cuenta.</p></article>
        : company && <article className="ober-admin-card" style={{ marginTop: 18 }}>
          <div className="ober-admin-card-head">
            <div><span className="ober-admin-kicker">EMPRESA ASIGNADA</span><h2>{company.company_name}</h2></div>
            <span className={company.status === "active" ? "ober-status is-good" : "ober-status is-bad"}>{company.status === "active" ? "Activa" : "Suspendida"}</span>
          </div>
          {company.status === "suspended" && <p role="alert" className="ober-admin-alert">Esta empresa está suspendida. El espacio corporativo permanece en modo de consulta y no se habilita el acceso a las funciones de usuario o chofer.</p>}
          <div className="ober-admin-status-grid">
            <div><b>{company.legal_name || "No registrada"}</b><small>Razón social</small></div>
            <div><b>{company.tax_id || "No registrada"}</b><small>Identificación fiscal</small></div>
            <div><b>{company.country_code}</b><small>País</small></div>
            <div><b>{company.admin_name || session.user.email || "Administrador corporativo"}</b><small>Administrador</small></div>
            <div><b>{company.admin_email}</b><small>Correo corporativo</small></div>
            <div><b>{new Date(company.created_at).toLocaleDateString("es-NI")}</b><small>Fecha de incorporación</small></div>
          </div>
        </article>}
      {company && <OberCorporateFleetPanel session={session} enabled={company.status === "active"} />}
      <footer className="ober-admin-footer" style={{ marginTop: 24 }}>
        <span>Ober · Espacio Corporativo</span><span>Acceso limitado a la empresa asignada</span>
      </footer>
    </div>
  </main>;
}
