import { useState } from "react";
import type { CSSProperties } from "react";

type CorporateView = "overview" | "applications" | "companies";

const tabs: { id: CorporateView; label: string; icon: string }[] = [
  { id: "overview", label: "Resumen", icon: "▦" },
  { id: "applications", label: "Solicitudes", icon: "▤" },
  { id: "companies", label: "Empresas", icon: "▣" },
];

const cardStyle: CSSProperties = {
  display: "grid", gap: 8, minWidth: 0, padding: 18,
  border: "1px solid #26384e", borderRadius: 14,
  background: "linear-gradient(145deg,#142238,#101b2c)",
};

export function OberCorporateAdmin() {
  const [view, setView] = useState<CorporateView>("overview");

  return <section aria-label="Administración de Ober Corporativo" style={{ display: "grid", gap: 16, minWidth: 0 }}>
    <header style={{ padding: "22px 24px", border: "1px solid rgba(69,197,232,.2)", borderRadius: 16, background: "linear-gradient(112deg,#14364a,#14283c 60%,#17263a)" }}>
      <span style={{ color: "#8be1f4", fontSize: 10, letterSpacing: 1.5, fontWeight: 850 }}>GESTIÓN EMPRESARIAL</span>
      <h2 style={{ margin: "8px 0", color: "#f4f9ff", fontSize: 23 }}>Ober Corporativo</h2>
      <p style={{ margin: 0, maxWidth: 760, color: "#b5c8da", fontSize: 12, lineHeight: 1.7 }}>
        Administración central de empresas, solicitudes de afiliación y estados de aprobación. Esta primera etapa incorpora el espacio administrativo dentro del panel global de Ober.
      </p>
    </header>

    <nav aria-label="Secciones corporativas" style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
      {tabs.map(tab => <button key={tab.id} type="button" onClick={() => setView(tab.id)} aria-current={view === tab.id ? "page" : undefined}
        style={{ minHeight: 38, padding: "9px 13px", border: view === tab.id ? "1px solid #45c5e8" : "1px solid #344b64", borderRadius: 10, background: view === tab.id ? "#17384a" : "#16263a", color: view === tab.id ? "#f3fbff" : "#c5d5e6", fontWeight: 700, fontSize: 12, cursor: "pointer" }}>
        <span aria-hidden="true">{tab.icon}</span> {tab.label}
      </button>)}
    </nav>

    {view === "overview" && <>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(min(100%,190px),1fr))", gap: 12 }}>
        {[
          ["Empresas registradas", "Por conectar"],
          ["Solicitudes pendientes", "Por conectar"],
          ["Empresas aprobadas", "Por conectar"],
          ["Empresas suspendidas", "Por conectar"],
        ].map(([label, value]) => <article key={label} style={cardStyle}>
          <small style={{ color: "#a8b9cc", fontSize: 11 }}>{label}</small>
          <b style={{ color: "#f5f8ff", fontSize: 20 }}>{value}</b>
          <span style={{ color: "#8196ad", fontSize: 10 }}>La fuente de datos se integra en la siguiente etapa.</span>
        </article>)}
      </div>
      <article style={{ padding: 18, border: "1px solid #26384e", borderRadius: 14, background: "#111e30" }}>
        <h3 style={{ margin: "0 0 8px", color: "#edf5ff", fontSize: 15 }}>Flujo de aprobación</h3>
        <ol style={{ margin: 0, paddingLeft: 20, color: "#b8c8d9", fontSize: 12, lineHeight: 2 }}>
          <li>La empresa presenta su solicitud de afiliación.</li>
          <li>La solicitud queda pendiente y no obtiene acceso corporativo.</li>
          <li>Un administrador autorizado revisa la información.</li>
          <li>La empresa solo queda habilitada después de una aprobación explícita.</li>
        </ol>
      </article>
      <div role="status" style={{ padding: 14, border: "1px solid #77633b", borderRadius: 11, background: "#342d1e", color: "#f1d38e", fontSize: 12, lineHeight: 1.6 }}>
        Panel visual inicial: todavía no consulta ni modifica empresas. La tabla corporativa y sus permisos seguros deben incorporarse antes de mostrar registros o habilitar acciones.
      </div>
    </>}

    {view === "applications" && <article style={{ padding: 18, border: "1px solid #26384e", borderRadius: 14, background: "#111e30" }}>
      <h3 style={{ margin: "0 0 8px", color: "#edf5ff", fontSize: 15 }}>Solicitudes de afiliación</h3>
      <p style={{ margin: 0, color: "#9aadc2", fontSize: 12, lineHeight: 1.7 }}>La bandeja se conectará cuando exista el registro corporativo con estado pendiente y políticas de acceso. No se muestran datos ficticios.</p>
    </article>}

    {view === "companies" && <article style={{ padding: 18, border: "1px solid #26384e", borderRadius: 14, background: "#111e30" }}>
      <h3 style={{ margin: "0 0 8px", color: "#edf5ff", fontSize: 15 }}>Directorio de empresas</h3>
      <p style={{ margin: 0, color: "#9aadc2", fontSize: 12, lineHeight: 1.7 }}>El directorio y los controles de activación/suspensión se habilitarán después de crear y validar el modelo de datos. No se puede aprobar ni activar una empresa desde esta pantalla todavía.</p>
    </article>}
  </section>;
}
