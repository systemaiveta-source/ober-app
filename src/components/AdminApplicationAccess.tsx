import { Link } from "@tanstack/react-router";

export function AdminApplicationAccess() {
  return <section className="ober-app-access" aria-labelledby="ober-app-access-title">
    <span className="ober-admin-kicker">VISTAS CON TU CUENTA ADMINISTRATIVA</span>
    <h2 id="ober-app-access-title">Acceso a aplicaciones</h2>
    <p>Revisa las interfaces reales en modo de solo lectura, sin cambiar de cuenta ni modificar el estado de conductores.</p>
    <div className="ober-app-access-grid">
      <Link to="/" search={{ view: "rider" }} className="ober-app-access-card">
        <span aria-hidden="true">◎</span><strong>Abrir aplicación de usuario</strong>
        <small>Pasajero · Taxi, Moto, Entregas y Envíos</small>
      </Link>
      <Link to="/chofer" className="ober-app-access-card">
        <span aria-hidden="true">▱</span><strong>Abrir aplicación de chofer</strong>
        <small>Conductor · Perfil, documentos y operaciones</small>
      </Link>
    </div>
  </section>;
}

export function AdminInspectionBanner({ application }: { application: "usuario" | "chofer" }) {
  return <section className="ober-admin-inspection" aria-label="Vista administrativa de aplicaciones">
    <div><strong>Vista de administrador · Aplicación de {application}</strong>
      <p>Solo lectura. Conservas tu cuenta de administrador: no se crean viajes, solicitudes de conductor ni cambios de disponibilidad o GPS.</p></div>
    <Link to="/" search={{ view: "admin" }} className="ober-admin-return">Volver al panel admin</Link>
  </section>;
}
