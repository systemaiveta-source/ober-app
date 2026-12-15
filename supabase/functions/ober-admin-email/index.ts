import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const cors = { "Access-Control-Allow-Origin": "https://oberr.app", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
const sender = "jysolution@gmail.com";
const redirectUri = () => `${Deno.env.get("SUPABASE_URL")}/functions/v1/ober-admin-email`;
const bytesToB64url = (bytes: Uint8Array) => { let binary = ""; for (const byte of bytes) binary += String.fromCharCode(byte); return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, ""); };
const b64url = (value: string) => bytesToB64url(new TextEncoder().encode(value));
const encodeUtf8 = (value: string) => b64url(value);
const escapeHtml = (value: string) => value.replace(/[&<>"']/g, c => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[c]!));
const decodeBase64 = (value: string) => { const normalized = value.replace(/-/g, "+").replace(/_/g, "/"); return Uint8Array.from(atob(normalized + "=".repeat((4 - normalized.length % 4) % 4)), c => c.charCodeAt(0)); };

async function signState(value: string, secret: string) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return bytesToB64url(new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(value))));
}
async function validState(state: string, signature: string, secret: string) {
  const expected = await signState(state, secret);
  return expected.length === signature.length && [...expected].reduce((a,c,i) => a | (c.charCodeAt(0) ^ signature.charCodeAt(i)), 0) === 0;
}
function makeHtml(subject: string, body: string, name: string, imageUrl?: string) {
  const safeBody = escapeHtml(body.replace(/\r/g, "")).replace(/\n/g, "<br>");
  const safeName = escapeHtml(name || "usuario");
  const banner = imageUrl ? `<img src="${escapeHtml(imageUrl)}" alt="Ober" style="display:block;max-width:100%;height:auto;margin:18px auto;border-radius:12px">` : "";
  return `<!doctype html><html><body style="margin:0;padding:24px;background:#f3f6f8;font-family:Arial,sans-serif;color:#17212b"><table role="presentation" style="max-width:600px;width:100%;margin:auto;background:#fff;border-radius:16px;overflow:hidden"><tr><td style="padding:26px 30px;text-align:center;background:#10251d"><img src="https://oberr.app/over-logo-dark.svg" alt="Ober" style="max-width:150px;height:auto"></td></tr><tr><td style="padding:28px 30px"><p style="font-size:15px;line-height:1.8">Hola ${safeName},</p>${banner}<div style="font-size:14px;line-height:1.8;white-space:normal">${safeBody}</div><p style="margin-top:28px;color:#63736b;font-size:12px">Ober · Tu mundo en movimiento</p></td></tr></table></body></html>`;
}
async function gmailSend(accessToken: string, to: string, subject: string, html: string) {
  const raw = [`From: Ober <${sender}>`, `To: ${to}`, `Subject: =?UTF-8?B?${encodeUtf8(subject)}?=`, "MIME-Version: 1.0", 'Content-Type: text/html; charset="UTF-8"', "Content-Transfer-Encoding: 8bit", "", html].join("\r\n");
  const response = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", { method: "POST", headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" }, body: JSON.stringify({ raw: b64url(raw) }) });
  if (!response.ok) throw new Error(`Gmail API respondió ${response.status}`);
}
Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method === "GET") {
    const url = new URL(req.url);
    const code = url.searchParams.get("code");
    const state = url.searchParams.get("state") || "";
    const error = url.searchParams.get("error");
    if (error) return Response.redirect("https://oberr.app/?admin-email=google-denied", 302);
    const [payload, signature] = state.split(".");
    const secret = Deno.env.get("OBER_GOOGLE_OAUTH_STATE_SECRET");
    const clientId = Deno.env.get("GOOGLE_CLIENT_ID");
    const clientSecret = Deno.env.get("GOOGLE_CLIENT_SECRET");
    if (!code || !payload || !signature || !secret || !clientId || !clientSecret || !(await validState(payload, signature, secret))) return Response.redirect("https://oberr.app/?admin-email=invalid-state", 302);
    try {
      const stateData = JSON.parse(new TextDecoder().decode(decodeBase64(payload))) as { uid: string; exp: number };
      if (stateData.exp < Date.now() || !stateData.uid) throw new Error("Expired OAuth state");
      const tokenResponse = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ code, client_id: clientId, client_secret: clientSecret, redirect_uri: redirectUri(), grant_type: "authorization_code" }) });
      const tokenData = await tokenResponse.json();
      if (!tokenResponse.ok || !tokenData.refresh_token) throw new Error("Google no devolvió refresh token. Repite la conexión con consentimiento.");
      const profileResponse = await fetch("https://www.googleapis.com/oauth2/v2/userinfo", { headers: { Authorization: `Bearer ${tokenData.access_token}` } });
      const profile = await profileResponse.json();
      if (!profile.email || profile.email.toLowerCase() !== sender) throw new Error("La cuenta autorizada no coincide con el remitente requerido.");
      const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
      const { data: roles } = await admin.from("user_roles").select("role").eq("user_id", stateData.uid);
      if (!(roles || []).some((r: { role: string }) => r.role === "super_admin")) throw new Error("OAuth callback user is no longer an administrator");
      const { error: saveError } = await admin.from("ober_gmail_connections").upsert({ id: 1, sender_email: sender, connected_email: profile.email, refresh_token: tokenData.refresh_token, updated_at: new Date().toISOString() });
      if (saveError) throw saveError;
      return Response.redirect("https://oberr.app/?admin-email=connected", 302);
    } catch (e) {
      console.error("Ober Gmail OAuth callback failed", e instanceof Error ? e.message : "unknown");
      return Response.redirect("https://oberr.app/?admin-email=connection-error", 302);
    }
  }
  if (req.method !== "POST") return json({ error: "Method not allowed." }, 405);
  const url = Deno.env.get("SUPABASE_URL"), anon = Deno.env.get("SUPABASE_ANON_KEY") ?? Deno.env.get("SUPABASE_PUBLISHABLE_KEY"), service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !anon || !service) return json({ error: "Configuración de Supabase incompleta." }, 503);
  const authorization = req.headers.get("Authorization") || "";
  if (!authorization.startsWith("Bearer ")) return json({ error: "Debes iniciar sesión." }, 401);
  const userClient = createClient(url, anon, { global: { headers: { Authorization: authorization } }, auth: { persistSession: false, autoRefreshToken: false } });
  const { data: { user }, error: authError } = await userClient.auth.getUser();
  if (authError || !user) return json({ error: "Sesión inválida." }, 401);
  const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });
  let input: Record<string, unknown>;
  try { input = await req.json(); } catch { return json({ error: "Solicitud inválida." }, 400); }
  const action = String(input.action || "");
  const clientId = Deno.env.get("GOOGLE_CLIENT_ID"), clientSecret = Deno.env.get("GOOGLE_CLIENT_SECRET"), stateSecret = Deno.env.get("OBER_GOOGLE_OAUTH_STATE_SECRET");
  if (action === "welcome") {
    const { data: authUser, error: authUserError } = await admin.auth.admin.getUserById(user.id);
    if (authUserError || !authUser?.user?.email) return json({ error: "No se pudo validar el correo de la cuenta." }, 400);
    const { data: connection } = await admin.from("ober_gmail_connections").select("refresh_token,connected_email").eq("id", 1).maybeSingle();
    if (!connection || connection.connected_email?.toLowerCase() !== sender || !clientId || !clientSecret) return json({ error: "El servicio de correo todavía no está conectado." }, 503);
    const tokenResponse = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, refresh_token: connection.refresh_token, grant_type: "refresh_token" }) });
    const tokenData = await tokenResponse.json();
    if (!tokenResponse.ok || !tokenData.access_token) return json({ error: "No se pudo renovar el acceso de Gmail." }, 502);
    const firstName = typeof input.firstName === "string" ? input.firstName.trim().slice(0, 80) : "";
    const name = firstName || String(authUser.user.user_metadata?.full_name || authUser.user.user_metadata?.name || authUser.user.email.split("@")[0]);
    const welcomeBody = `Gracias por registrarte en Ober. Ya puedes ingresar a tu cuenta y comenzar a utilizar nuestros servicios.\\n\\nhttps://oberr.app`;
    const { error: reservationError } = await admin.from("ober_email_delivery_log").insert({ user_id: user.id, template: "welcome", recipient_email: authUser.user.email });
    if (reservationError?.code === "23505") return json({ sent: false, duplicate: true });
    if (reservationError) return json({ error: "No se pudo reservar el envío de bienvenida." }, 500);
    try {
      await gmailSend(tokenData.access_token, authUser.user.email, "¡Te damos la bienvenida a Ober!", makeHtml("¡Te damos la bienvenida a Ober!", welcomeBody, name));
      return json({ sent: true });
    } catch (e) {
      await admin.from("ober_email_delivery_log").delete().eq("user_id", user.id).eq("template", "welcome");
      console.error("Ober welcome email failed", e instanceof Error ? e.message : "unknown");
      return json({ error: "No se pudo enviar el correo de bienvenida." }, 502);
    }
  }
  const { data: roles, error: roleError } = await admin.from("user_roles").select("role").eq("user_id", user.id);
  if (roleError || !(roles || []).some((r: { role: string }) => r.role === "super_admin")) return json({ error: "Solo el superadministrador puede gestionar los correos." }, 403);
  if (action === "status") {
    const { data } = await admin.from("ober_gmail_connections").select("connected_email,sender_email,updated_at").eq("id", 1).maybeSingle();
    return json({ configured: !!(clientId && clientSecret && stateSecret), connected: !!data, sender, connectedEmail: data?.connected_email || null });
  }
  if (action === "auth-url") {
    if (!clientId || !clientSecret || !stateSecret) return json({ error: "Faltan GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET y OBER_GOOGLE_OAUTH_STATE_SECRET en Supabase Secrets." }, 503);
    const payload = encodeUtf8(JSON.stringify({ uid: user.id, exp: Date.now() + 10 * 60 * 1000 }));
    const state = `${payload}.${await signState(payload, stateSecret)}`;
    const google = new URL("https://accounts.google.com/o/oauth2/v2/auth");
    google.search = new URLSearchParams({ client_id: clientId, redirect_uri: redirectUri(), response_type: "code", scope: "https://www.googleapis.com/auth/gmail.send email", access_type: "offline", prompt: "consent", include_granted_scopes: "true", state }).toString();
    return json({ url: google.toString() });
  }
  if (action === "history") {
    const { data, error } = await admin.from("ober_email_campaigns").select("id,subject,audience,total_recipients,sent_count,failed_count,status,created_at").order("created_at", { ascending: false }).limit(30);
    if (error) return json({ error: "No se pudo consultar el historial." }, 500);
    return json({ campaigns: data || [] });
  }
  if (action !== "send") return json({ error: "Acción no válida." }, 400);
  const subject = String(input.subject || "").trim().slice(0, 180), body = String(input.body || "").trim().slice(0, 10000);
  const audience = String(input.audience || "all"), template = String(input.template || "general");
  const imageUrl = typeof input.imageUrl === "string" ? input.imageUrl.trim() : "";
  if (input.consentConfirmed !== true) return json({ error: "Debes confirmar que los destinatarios aceptaron recibir comunicaciones." }, 400);
  if (!subject || !body || !["all","customers","drivers","incomplete_drivers","single"].includes(audience)) return json({ error: "Asunto, mensaje o grupo inválido." }, 400);
  if (imageUrl && (!imageUrl.startsWith("https://") || imageUrl.length > 2048)) return json({ error: "La imagen debe tener una URL HTTPS válida." }, 400);
  const { data: connection } = await admin.from("ober_gmail_connections").select("refresh_token,connected_email").eq("id", 1).maybeSingle();
  if (!connection || connection.connected_email?.toLowerCase() !== sender) return json({ error: "Primero conecta jysolution@gmail.com desde el panel." }, 409);
  const refreshResponse = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ client_id: clientId!, client_secret: clientSecret!, refresh_token: connection.refresh_token, grant_type: "refresh_token" }) });
  const refreshData = await refreshResponse.json();
  if (!refreshResponse.ok || !refreshData.access_token) return json({ error: "No se pudo renovar el acceso de Gmail. Vuelve a conectar la cuenta." }, 502);
  const authUsers: { id: string; email?: string; user_metadata?: Record<string, unknown> }[] = [];
  for (let page = 1; page <= 10; page++) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) return json({ error: "No se pudo obtener el directorio." }, 500);
    authUsers.push(...(data.users || []));
    if ((data.users || []).length < 1000) break;
  }
  const roleRowsResult = await admin.from("user_roles").select("user_id,role");
  const driverRowsResult = await admin.from("driver_profiles").select("user_id,onboarding_status");
  if (roleRowsResult.error || driverRowsResult.error) return json({ error: "No se pudieron consultar los grupos de destinatarios." }, 500);
  const rolesById = new Map<string, string[]>();
  for (const row of roleRowsResult.data || []) rolesById.set(row.user_id, [...(rolesById.get(row.user_id) || []), row.role]);
  const driversById = new Map((driverRowsResult.data || []).map((row: { user_id: string; onboarding_status: string }) => [row.user_id, row]));
  const recipientIds = Array.isArray(input.recipientIds) ? input.recipientIds.filter((id): id is string => typeof id === "string").slice(0, 50) : [];
  if (!recipientIds.length || recipientIds.length > 50) return json({ error: "Cada lote debe incluir entre 1 y 50 destinatarios." }, 400);
  let recipients = authUsers.filter(u => !!u.email && recipientIds.includes(u.id));
  if (audience === "single" && recipients.length !== 1) return json({ error: "No se encontró el destinatario seleccionado." }, 404);
  if (audience === "drivers") recipients = recipients.filter(u => rolesById.get(u.id)?.includes("driver") || driversById.has(u.id));
  if (audience === "customers") recipients = recipients.filter(u => !rolesById.get(u.id)?.includes("driver") && !driversById.has(u.id));
  if (audience === "incomplete_drivers") recipients = recipients.filter(u => (rolesById.get(u.id)?.includes("driver") || driversById.has(u.id)) && driversById.get(u.id)?.onboarding_status !== "approved");
  if (!recipients.length) return json({ error: "No hay destinatarios válidos para este grupo." }, 400);
  const { data: campaign, error: campaignError } = await admin.from("ober_email_campaigns").insert({ created_by: user.id, subject, audience, template, total_recipients: recipients.length, status: "processing" }).select("id").single();
  if (campaignError || !campaign) return json({ error: "No se pudo registrar la campaña." }, 500);
  const profileIds = recipients.map(u => u.id);
  const { data: profiles } = await admin.from("profiles").select("id,display_name").in("id", profileIds);
  const nameById = new Map((profiles || []).map((p: { id: string; display_name: string }) => [p.id, p.display_name]));
  const outcomes: { email: string; status: string; error?: string }[] = [];
  for (const recipient of recipients) {
    const name = nameById.get(recipient.id) || recipient.user_metadata?.full_name || recipient.user_metadata?.name || recipient.email!.split("@")[0];
    const personalized = body.replace(/\{\{nombre\}\}/gi, String(name));
    try {
      await gmailSend(refreshData.access_token, recipient.email!, subject, makeHtml(subject, personalized, String(name), imageUrl || undefined));
      outcomes.push({ email: recipient.email!, status: "sent" });
    } catch (e) {
      outcomes.push({ email: recipient.email!, status: "failed", error: e instanceof Error ? e.message.slice(0, 160) : "Error de Gmail" });
    }
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  const sent = outcomes.filter(o => o.status === "sent").length, failed = outcomes.length - sent;
  await admin.from("ober_email_campaigns").update({ sent_count: sent, failed_count: failed, status: failed === 0 ? "completed" : sent === 0 ? "failed" : "partial", results: outcomes }).eq("id", campaign.id);
  return json({ campaignId: campaign.id, sent, failed, total: recipients.length });
});
