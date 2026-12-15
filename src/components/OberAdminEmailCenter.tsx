import { useCallback, useEffect, useMemo, useState } from "react";
import type { OberSession } from "../lib/auth";
import "./OberAdminEmailCenter.css";
import { supabaseConfig } from "../lib/auth";

type DirectoryUser = { id: string; email: string | null; display_name: string | null; roles: string[]; driver?: { onboarding_status?: string } | null };
type Campaign = { id: string; subject: string; audience: string; total_recipients: number; sent_count: number; failed_count: number; created_at: string; status: string };
type Props = { session: OberSession };

const templates = {
  general: { subject: "Una actualización de Ober", body: "Hola {{nombre}},\n\nTenemos información importante para compartir contigo.\n\nGracias por confiar en Ober." },
  welcome: { subject: "¡Te damos la bienvenida a Ober!", body: "Hola {{nombre}},\n\nGracias por registrarte en Ober. Ya puedes ingresar a tu cuenta y comenzar a utilizar nuestros servicios.\n\nhttps://oberr.app" },
  driver_reminder: { subject: "Completa tu registro de conductor en Ober", body: "Hola {{nombre}},\n\nTu registro de conductor todavía está incompleto. Ingresa a Ober, abre la sección de conductor y completa los datos y documentos pendientes para que administración pueda revisar tu solicitud.\n\nContinuar registro: https://oberr.app/chofer" },
  promotion: { subject: "Novedades y promociones de Ober", body: "Hola {{nombre}},\n\nTenemos novedades para ti. Ingresa a Ober para conocer más.\n\nhttps://oberr.app" },
};

export function OberAdminEmailCenter({ session }: Props) {
  const [status, setStatus] = useState<{ configured: boolean; connected: boolean; sender: string; connectedEmail?: string; error?: string } | null>(null);
  const [users, setUsers] = useState<DirectoryUser[]>([]);
  const [history, setHistory] = useState<Campaign[]>([]);
  const [audience, setAudience] = useState("all");
  const [recipientId, setRecipientId] = useState("");
  const [template, setTemplate] = useState<keyof typeof templates>("general");
  const [subject, setSubject] = useState(templates.general.subject);
  const [body, setBody] = useState(templates.general.body);
  const [imageUrl, setImageUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [result, setResult] = useState<{ sent: number; failed: number } | null>(null);
  const [consentConfirmed, setConsentConfirmed] = useState(false);

  const call = useCallback(async (payload: Record<string, unknown>) => {
    const { url, key } = supabaseConfig();
    const response = await fetch(`${url}/functions/v1/ober-admin-email`, {
      method: "POST",
      headers: { "Content-Type": "application/json", apikey: key, Authorization: `Bearer ${session.access_token}` },
      body: JSON.stringify(payload),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || "No se pudo completar la operación.");
    return data;
  }, [session.access_token]);

  const refresh = useCallback(async () => {
    setError("");
    try {
      const [state, historyResult] = await Promise.all([call({ action: "status" }), call({ action: "history" })]);
      setStatus(state);
      setHistory(historyResult.campaigns || []);
      const { url, key } = supabaseConfig();
      const directoryResponse = await fetch(`${url}/functions/v1/admin-user-directory`, { headers: { apikey: key, Authorization: `Bearer ${session.access_token}` }, cache: "no-store" });
      const directoryData = await directoryResponse.json().catch(() => ({}));
      if (!directoryResponse.ok) throw new Error(directoryData.error || "No se pudo cargar el directorio.");
      setUsers(directoryData.users || []);
    } catch (e) { setError(e instanceof Error ? e.message : "No se pudo cargar el centro de correos."); }
  }, [call, session.access_token]);

  useEffect(() => { void refresh(); }, [refresh]);

  const filteredUsers = useMemo(() => users.filter(user => !!user.email && (audience !== "drivers" || user.roles?.includes("driver") || user.driver) && (audience !== "customers" || !(user.roles || []).includes("driver")) && (audience !== "incomplete_drivers" || ((user.roles || []).includes("driver") || user.driver) && user.driver?.onboarding_status !== "approved")), [users, audience]);
  const changeTemplate = (value: keyof typeof templates) => { setTemplate(value); setSubject(templates[value].subject); setBody(templates[value].body); };

  async function connectGmail() {
    setBusy(true); setError(""); setNotice("");
    try {
      const data = await call({ action: "auth-url" });
      if (!data.url) throw new Error("Google no devolvió la dirección de autorización.");
      window.location.assign(data.url);
    } catch (e) { setError(e instanceof Error ? e.message : "No se pudo iniciar la conexión con Google."); setBusy(false); }
  }

  async function sendCampaign() {
    if (!consentConfirmed) { setError("Confirma que los destinatarios aceptaron recibir comunicaciones por correo."); return; }
    if (!subject.trim() || !body.trim()) { setError("Escribe el asunto y el mensaje antes de enviar."); return; }
    if (audience === "single" && !recipientId) { setError("Selecciona el destinatario."); return; }
    const recipientIds = audience === "single" ? [recipientId] : filteredUsers.map(user => user.id);
    if (!recipientIds.length) { setError("No hay destinatarios con correo para este grupo."); return; }
    if (recipientIds.length > 500) { setError("El límite de esta campaña es de 500 destinatarios por día, según las restricciones de Gmail."); return; }
    if (!window.confirm(`Vas a enviar “${subject.trim()}” a ${recipientIds.length} destinatario(s). Se procesarán en lotes de hasta 50. ¿Deseas continuar?`)) return;
    setBusy(true); setError(""); setNotice(""); setResult(null);
    try {
      let sent = 0, failed = 0;
      for (let offset = 0; offset < recipientIds.length; offset += 50) {
        const batch = recipientIds.slice(offset, offset + 50);
        const data = await call({ action: "send", audience, recipientIds: batch, subject: subject.trim(), body: body.trim(), imageUrl: imageUrl.trim() || undefined, template, consentConfirmed: true });
        sent += Number(data.sent || 0);
        failed += Number(data.failed || 0);
      }
      setResult({ sent, failed });
      setNotice("Proceso de envío finalizado. Consulta el historial para ver los resultados de cada lote.");
      await refresh();
    } catch (e) { setError(e instanceof Error ? e.message : "No se pudo enviar la campaña. Revisa el historial para verificar los lotes anteriores."); await refresh(); }
    finally { setBusy(false); }
  }

  return <div className="ober-email-center">
    <div className="ober-admin-section-intro"><h2>Centro de correos de Ober</h2><p>Envía mensajes de bienvenida, avisos y recordatorios a usuarios y conductores desde el panel administrativo.</p></div>
    <div className="ober-email-connection">
      <div><b>Cuenta remitente</b><strong>jysolution@gmail.com</strong><small>{status?.connected ? `Conectada: ${status.connectedEmail || status.sender}` : status?.configured ? "Pendiente de autorización de Google" : "Falta configurar las credenciales OAuth de Google en Supabase."}</small></div>
      <button onClick={() => void connectGmail()} disabled={busy || !status?.configured}>{status?.connected ? "Volver a conectar Gmail" : "Conectar Gmail"}</button>
    </div>
    {status && !status.configured && <div className="ober-email-help">Para activar Gmail se deben registrar en Supabase Secrets las variables GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET y OBER_GOOGLE_OAUTH_STATE_SECRET. El remitente no enviará nada hasta completar la autorización de Google.</div>}
    {error && <div className="ober-admin-alert" role="alert">{error}</div>}
    {notice && <div className="ober-email-success" role="status">{notice}{result && <b> Enviados: {result.sent} · Errores: {result.failed}</b>}</div>}
    <div className="ober-email-compose">
      <div className="ober-admin-section-intro"><h3>Preparar correo</h3><p>El diseño incluye la identidad de Ober. Puedes agregar una imagen pública mediante su URL HTTPS.</p></div>
      <div className="ober-email-fields">
        <label>Tipo de plantilla<select value={template} onChange={e => changeTemplate(e.target.value as keyof typeof templates)}><option value="general">Aviso general</option><option value="welcome">Bienvenida</option><option value="driver_reminder">Recordatorio de registro de chofer</option><option value="promotion">Promoción</option></select></label>
        <label>Destinatarios<select value={audience} onChange={e => { setAudience(e.target.value); setRecipientId(""); }}><option value="all">Todos los usuarios y choferes</option><option value="customers">Clientes / usuarios</option><option value="drivers">Todos los choferes</option><option value="incomplete_drivers">Choferes con registro incompleto</option><option value="single">Un destinatario específico</option></select></label>
        {audience === "single" && <label>Seleccionar usuario<select value={recipientId} onChange={e => setRecipientId(e.target.value)}><option value="">Selecciona un correo</option>{users.filter(u => u.email).map(u => <option key={u.id} value={u.id}>{u.display_name || u.email} · {u.email}</option>)}</select></label>}
        <label>Asunto<input value={subject} onChange={e => setSubject(e.target.value)} maxLength={180} /></label>
        <label>Imagen o banner (URL HTTPS, opcional)<input value={imageUrl} onChange={e => setImageUrl(e.target.value)} placeholder="https://..." /></label>
        <label className="ober-email-message">Mensaje<textarea value={body} onChange={e => setBody(e.target.value)} rows={8} maxLength={10000} /><small>Puedes usar {"{{nombre}}"} para insertar el nombre del destinatario.</small></label>
      </div>
      <label className="ober-email-consent"><input type="checkbox" checked={consentConfirmed} onChange={e => setConsentConfirmed(e.target.checked)} /> Confirmo que los destinatarios aceptaron recibir comunicaciones por correo electrónico.</label>
      <div className="ober-email-actions"><span>{audience === "single" ? "1 destinatario" : `${filteredUsers.length} destinatarios con correo`}</span><button onClick={() => void sendCampaign()} disabled={busy || !status?.connected || !consentConfirmed}>{busy ? "Procesando…" : "Enviar correo"}</button></div>
    </div>
    <div className="ober-admin-section-intro"><h3>Historial de campañas</h3><p>Registro de destinatarios procesados, entregas confirmadas y errores reportados por Gmail.</p></div>
    <div className="ober-admin-table-wrap"><table><thead><tr><th>Fecha</th><th>Asunto</th><th>Grupo</th><th>Destinatarios</th><th>Enviados</th><th>Errores</th><th>Estado</th></tr></thead><tbody>{history.map(item => <tr key={item.id}><td>{new Date(item.created_at).toLocaleString("es-NI")}</td><td>{item.subject}</td><td>{item.audience}</td><td>{item.total_recipients}</td><td>{item.sent_count}</td><td>{item.failed_count}</td><td>{item.status}</td></tr>)}</tbody></table>{!history.length && <div className="ober-admin-empty">Todavía no hay campañas registradas.</div>}</div>
    <p className="ober-email-footnote">Los mensajes se envían individualmente. Gmail aplica límites diarios y políticas antispam; no se debe utilizar este módulo para listas sin consentimiento.</p>
  </div>;
}
