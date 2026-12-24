import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { OberSession } from "../lib/auth";
import "./OberAdminEmailCenter.css";
import { getCurrentSession, supabaseConfig } from "../lib/auth";

type DirectoryUser = { id: string; email: string | null; display_name: string | null; roles: string[]; driver?: { onboarding_status?: string } | null };
type Campaign = { id: string; subject: string; audience: string; total_recipients: number; sent_count: number; failed_count: number; created_at: string; status: string };
type Props = { session: OberSession };

const templates = {
  general: { subject: "Una actualización de Ober", body: "Tenemos información importante para compartir contigo.\n\nGracias por confiar en Ober." },
  welcome: { subject: "¡Te damos la bienvenida a Ober!", body: "Gracias por registrarte en Ober. Ya puedes ingresar a tu cuenta y comenzar a utilizar nuestros servicios.\n\nhttps://oberr.app" },
  driver_reminder: { subject: "Completa tu registro de conductor en Ober", body: "Tu registro de conductor todavía está incompleto. Ingresa a Ober, abre la sección de conductor y completa los datos y documentos pendientes para que administración pueda revisar tu solicitud.\n\nContinuar registro: https://oberr.app/chofer" },
  promotion: { subject: "Novedades y promociones de Ober", body: "Tenemos novedades para ti. Ingresa a Ober para conocer más.\n\nhttps://oberr.app" },
};

export function OberAdminEmailCenter({ session }: Props) {
  const [status, setStatus] = useState<{ configured: boolean; connected: boolean; sender: string; connectedEmail?: string; transport?: string; authAvailable?: boolean; error?: string } | null>(null);
  const [users, setUsers] = useState<DirectoryUser[]>([]);
  const [history, setHistory] = useState<Campaign[]>([]);
  const [audience, setAudience] = useState("all");
  const [recipientId, setRecipientId] = useState("");
  const [template, setTemplate] = useState<keyof typeof templates>("general");
  const [subject, setSubject] = useState(templates.general.subject);
  const [body, setBody] = useState(templates.general.body);
  const [imageUrl, setImageUrl] = useState("");
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const [imageBusy, setImageBusy] = useState(false);
  const [directoryQuery, setDirectoryQuery] = useState("");
  const [directoryTotal, setDirectoryTotal] = useState(0);
  const [busy, setBusy] = useState(false);
  const [backfillBusy, setBackfillBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [result, setResult] = useState<{ sent: number; failed: number } | null>(null);
  const [consentConfirmed, setConsentConfirmed] = useState(false);

  const call = useCallback(async (payload: Record<string, unknown>) => {
    const { url, key } = supabaseConfig();
    const activeSession = await getCurrentSession();
    const accessToken = activeSession?.access_token || session.access_token;
    const response = await fetch(`${url}/functions/v1/ober-admin-email`, {
      method: "POST",
      headers: { "Content-Type": "application/json", apikey: key, Authorization: `Bearer ${accessToken}` },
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
      const activeSession = await getCurrentSession();
      const accessToken = activeSession?.access_token || session.access_token;
      const directoryResponse = await fetch(`${url}/functions/v1/admin-user-directory`, { headers: { apikey: key, Authorization: `Bearer ${accessToken}` }, cache: "no-store" });
      const directoryData = await directoryResponse.json().catch(() => ({}));
      if (!directoryResponse.ok) throw new Error(directoryData.error || "No se pudo cargar el directorio.");
      setUsers(directoryData.users || []);
      setDirectoryTotal(Number(directoryData.total ?? directoryData.users?.length ?? 0));
    } catch (e) { setError(e instanceof Error ? e.message : "No se pudo cargar el centro de correos."); }
  }, [call, session.access_token]);

  useEffect(() => { void refresh(); }, [refresh]);

  const isDriver = (user: DirectoryUser) => user.roles?.includes("driver") || !!user.driver;
  const filteredUsers = useMemo(() => users.filter(user => {
    if (!user.email) return false;
    if ((audience === "drivers" || audience === "single_driver" || audience === "incomplete_drivers") && !isDriver(user)) return false;
    if ((audience === "customers" || audience === "single_customer") && isDriver(user)) return false;
    if (audience === "incomplete_drivers" && user.driver?.onboarding_status === "approved") return false;
    const q = directoryQuery.trim().toLocaleLowerCase();
    return !q || [user.display_name, user.email].some(value => String(value || "").toLocaleLowerCase().includes(q));
  }), [users, audience, directoryQuery]);
  const changeTemplate = (value: keyof typeof templates) => { setTemplate(value); setSubject(templates[value].subject); setBody(templates[value].body); };
  const selectedRecipient = useMemo(() => users.find(user => user.id === recipientId) || null, [users, recipientId]);
  const selectedRecipientName = selectedRecipient?.display_name?.trim() || selectedRecipient?.email?.split("@")[0] || "usuario";
  const greetingPreview = recipientId
    ? `Hola ${selectedRecipientName},`
    : (audience === "single" || audience === "single_customer" || audience === "single_driver")
      ? "Hola [nombre del destinatario],"
      : "Hola {{nombre}}, (se personalizará automáticamente para cada destinatario)";


  async function uploadImage(file: File) {
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) { setError("Selecciona una imagen JPG, PNG o WebP."); return; }
    if (file.size > 5 * 1024 * 1024) { setError("La imagen supera el límite de 5 MB."); return; }
    setImageBusy(true); setError(""); setNotice("");
    try {
      const { url, key } = supabaseConfig();
      const activeSession = await getCurrentSession();
      const accessToken = activeSession?.access_token || session.access_token;
      const extension = file.type === "image/jpeg" ? "jpg" : file.type === "image/png" ? "png" : "webp";
      const objectPath = `${crypto.randomUUID()}.${extension}`;
      const response = await fetch(`${url}/storage/v1/object/ober-email-assets/${objectPath}`, {
        method: "POST",
        headers: { apikey: key, Authorization: `Bearer ${accessToken}`, "Content-Type": file.type, "x-upsert": "false" },
        body: file,
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.message || data.error || "No se pudo subir la imagen a Supabase Storage.");
      setImageUrl(`${url}/storage/v1/object/public/ober-email-assets/${objectPath}`);
      setNotice("Imagen subida correctamente. Se incluirá en el correo.");
    } catch (e) { setError(e instanceof Error ? e.message : "No se pudo subir la imagen."); }
    finally { setImageBusy(false); }
  }

  async function connectGmail() {
    setBusy(true); setError(""); setNotice("");
    try {
      const data = await call({ action: "auth-url" });
      if (!data.url) throw new Error("Google no devolvió la dirección de autorización.");
      window.location.assign(data.url);
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo iniciar la conexión con Google.");
      setBusy(false);
    }
  }

  async function sendCampaign() {
    if (!consentConfirmed) { setError("Confirma que los destinatarios aceptaron recibir comunicaciones por correo."); return; }
    if (!subject.trim() || !body.trim()) { setError("Escribe el asunto y el mensaje antes de enviar."); return; }
    const isSingle = audience === "single" || audience === "single_customer" || audience === "single_driver";
    if (isSingle && !recipientId) { setError("Selecciona el destinatario."); return; }
    const recipientIds = isSingle ? [recipientId] : filteredUsers.map(user => user.id);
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

  async function sendMissingWelcomeEmails() {
    if (!status?.connected) { setError(status?.error || "Gmail SMTP no está autenticado. Actualiza GMAIL_APP_PASSWORD en Supabase."); return; }
    if (!window.confirm("Ober buscará todas las cuentas con correo confirmado que todavía no tengan una bienvenida registrada y enviará el mensaje una sola vez a cada una. ¿Deseas continuar?")) return;
    setBackfillBusy(true); setError(""); setNotice(""); setResult(null);
    try {
      const data = await call({ action: "welcome_backfill" });
      const sent = Number(data.sent || 0);
      const failed = Number(data.failed || 0);
      const skipped = Number(data.skipped || 0);
      setResult({ sent, failed });
      setNotice(`Envío retroactivo terminado. Enviados: ${sent} · Omitidos por duplicado: ${skipped} · Pendientes con error: ${failed}.`);
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo completar el envío retroactivo.");
      await refresh();
    } finally {
      setBackfillBusy(false);
    }
  }

  return <div className="ober-email-center">
    <div className="ober-admin-section-intro"><h2>Centro de correos de Ober</h2><p>Envía mensajes de bienvenida, avisos y recordatorios a usuarios y conductores desde el panel administrativo.</p></div>
    <div className="ober-email-connection">
      <div><b>Cuenta remitente</b><strong>jzysolutions@gmail.com</strong><small>{status?.connected ? `Conectada: ${status.connectedEmail || status.sender} · ${status.transport || "Gmail"}` : status?.error || "Comprobando conexión de Gmail…"}</small></div>
      <div className="ober-email-connection-actions">
        {status?.authAvailable && <button type="button" onClick={() => void connectGmail()} disabled={busy}>{status.connected ? "Volver a conectar Gmail" : "Conectar Gmail"}</button>}
        <button type="button" onClick={() => void sendMissingWelcomeEmails()} disabled={busy || backfillBusy || !status?.connected}>{backfillBusy ? "Enviando bienvenidas…" : "Enviar bienvenidas pendientes"}</button>
      </div>
    </div>
    {status && !status.connected && <div className="ober-email-help" role="alert"><b>Envío pendiente de autenticación.</b><br />{status.error || "Comprueba las credenciales de Gmail en Supabase."}{status.authAvailable ? " Autoriza la cuenta remitente con «Conectar Gmail»." : " El servicio SMTP no está autenticado; configura una contraseña de aplicación válida o las credenciales de Gmail API."}</div>}
    {error && <div className="ober-admin-alert" role="alert">{error}</div>}
    {notice && <div className="ober-email-success" role="status">{notice}{result && <b> Enviados: {result.sent} · Errores: {result.failed}</b>}</div>}
    <div className="ober-email-compose">
      <div className="ober-admin-section-intro"><h3>Preparar correo</h3><p>Elige destinatarios por grupo o por cuenta individual y carga un banner desde tu dispositivo.</p></div>
      <div className="ober-email-fields">
        <label>Tipo de plantilla<select value={template} onChange={e => changeTemplate(e.target.value as keyof typeof templates)}><option value="general">Aviso general</option><option value="welcome">Bienvenida</option><option value="driver_reminder">Recordatorio de registro de chofer</option><option value="promotion">Promoción</option></select></label>
        <label>Destinatarios<select value={audience} onChange={e => { setAudience(e.target.value); setRecipientId(""); setDirectoryQuery(""); }}><option value="all">Todos: clientes y choferes</option><option value="customers">Todos los clientes / usuarios</option><option value="drivers">Todos los choferes</option><option value="incomplete_drivers">Choferes con registro incompleto</option><option value="single_customer">Un cliente específico</option><option value="single_driver">Un chofer específico</option><option value="single">Un usuario específico (cualquier tipo)</option></select></label>
        {(audience === "single" || audience === "single_customer" || audience === "single_driver") && <>
          <label>Buscar por nombre o correo<input value={directoryQuery} onChange={e => setDirectoryQuery(e.target.value)} placeholder="Escribe nombre o correo electrónico" /></label>
          <label>Seleccionar {audience === "single_driver" ? "chofer" : audience === "single_customer" ? "cliente" : "usuario"} · {filteredUsers.length} disponibles
            <select value={recipientId} onChange={e => setRecipientId(e.target.value)}>
              <option value="">Selecciona una cuenta y su correo</option>
              {filteredUsers.map(u => <option key={u.id} value={u.id}>{u.display_name || "Sin nombre"} · {u.email}</option>)}
            </select>
          </label>
        </>}
        <div className="ober-email-directory-status">Directorio cargado: {directoryTotal} cuentas · Con correo en este grupo: {filteredUsers.length} {users.length === 0 && <button type="button" onClick={() => void refresh()}>Volver a cargar usuarios</button>}</div>
        <label>Asunto<input value={subject} onChange={e => setSubject(e.target.value)} maxLength={180} /></label>
        <div className="ober-email-upload-label">
          <strong className="ober-email-upload-title">Imagen o banner del correo</strong>
          <span className="ober-email-upload-help">Carga una imagen desde la galería, fotos o archivos de tu teléfono o computadora. No necesitas escribir ni pegar una URL.</span>
          <input ref={imageInputRef} className="ober-email-file-input-hidden" type="file" accept="image/jpeg,image/png,image/webp" disabled={imageBusy || busy} onChange={e => { const selected = e.target.files?.[0]; if (selected) void uploadImage(selected); e.currentTarget.value = ""; }} />
          <button className="ober-email-choose-file" type="button" onClick={() => imageInputRef.current?.click()} disabled={imageBusy || busy}>
            {imageBusy ? "Subiendo imagen…" : "＋ Seleccionar imagen o banner"}
          </button>
          <small>{imageBusy ? "Subiendo imagen a Supabase Storage…" : "JPG, PNG o WebP · máximo 5 MB."}</small>
        </div>
        {imageUrl && <div className="ober-email-image-preview"><img src={imageUrl} alt="Vista previa del banner del correo" /><button type="button" onClick={() => setImageUrl("")}>Quitar imagen</button></div>}
        <label className="ober-email-message">Mensaje<div className="ober-email-greeting-preview"><b>Saludo personalizado:</b> {greetingPreview}</div><textarea value={body} onChange={e => setBody(e.target.value)} rows={8} maxLength={10000} /><small>Al enviar, Ober insertará automáticamente el nombre registrado de cada destinatario. Si eliges una cuenta individual, aquí verás su saludo personalizado.</small></label>
      </div>
      <label className="ober-email-consent"><input type="checkbox" checked={consentConfirmed} onChange={e => setConsentConfirmed(e.target.checked)} /> Confirmo que los destinatarios aceptaron recibir comunicaciones por correo electrónico.</label>
      <div className="ober-email-actions"><span>{(audience === "single" || audience === "single_customer" || audience === "single_driver") ? (recipientId ? "1 destinatario seleccionado" : "Selecciona un destinatario") : `${filteredUsers.length} destinatarios con correo`}</span><button onClick={() => void sendCampaign()} disabled={busy || imageBusy || !status?.connected || !consentConfirmed}>{busy ? "Procesando…" : imageBusy ? "Subiendo imagen…" : "Enviar correo"}</button></div>
    </div>
    <div className="ober-admin-section-intro"><h3>Historial de campañas</h3><p>Registro de destinatarios procesados, entregas confirmadas y errores reportados por Gmail.</p></div>
    <div className="ober-admin-table-wrap"><table><thead><tr><th>Fecha</th><th>Asunto</th><th>Grupo</th><th>Destinatarios</th><th>Enviados</th><th>Errores</th><th>Estado</th></tr></thead><tbody>{history.map(item => <tr key={item.id}><td>{new Date(item.created_at).toLocaleString("es-NI")}</td><td>{item.subject}</td><td>{item.audience}</td><td>{item.total_recipients}</td><td>{item.sent_count}</td><td>{item.failed_count}</td><td>{item.status}</td></tr>)}</tbody></table>{!history.length && <div className="ober-admin-empty">Todavía no hay campañas registradas.</div>}</div>
    <p className="ober-email-footnote">Los mensajes se envían individualmente. Gmail aplica límites diarios y políticas antispam; no se debe utilizar este módulo para listas sin consentimiento.</p>
  </div>;
}
