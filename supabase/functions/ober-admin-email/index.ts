import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import nodemailer from "npm:nodemailer@7.0.3";

const cors = { "Access-Control-Allow-Origin": "https://oberr.app", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
const sender = "jzysolutions@gmail.com";

function smtpTransport() {
  const password = Deno.env.get("GMAIL_APP_PASSWORD")?.replace(/\s/g, "");
  if (!password) throw new Error("Falta configurar GMAIL_APP_PASSWORD en los secretos de Supabase.");
  return nodemailer.createTransport({
    host: "smtp.gmail.com",
    port: 465,
    secure: true,
    auth: { user: sender, pass: password },
    connectionTimeout: 15000,
    greetingTimeout: 15000,
    socketTimeout: 30000,
    tls: { minVersion: "TLSv1.2" },
  });
}

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, c => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[c]!));
function makeHtml(body: string, name: string, imageUrl?: string) {
  const safeBody = escapeHtml(body.replace(/\r/g, "")).replace(/\n/g, "<br>");
  const safeName = escapeHtml(name || "usuario");
  const banner = imageUrl ? `<img src="${escapeHtml(imageUrl)}" alt="Ober" style="display:block;max-width:100%;height:auto;margin:18px auto;border-radius:12px">` : "";
  return `<!doctype html><html><body style="margin:0;padding:24px;background:#f3f6f8;font-family:Arial,sans-serif;color:#17212b"><table role="presentation" style="max-width:600px;width:100%;margin:auto;background:#fff;border-radius:16px;overflow:hidden"><tr><td style="padding:26px 30px;text-align:center;background:#10251d"><img src="https://oberr.app/over-logo-dark.svg" alt="Ober" style="max-width:150px;height:auto"></td></tr><tr><td style="padding:28px 30px"><p style="font-size:15px;line-height:1.8">Hola ${safeName},</p>${banner}<div style="font-size:14px;line-height:1.8;white-space:normal">${safeBody}</div><table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%" style="margin:28px 0 8px"><tr><td align="center"><a href="https://oberr.app" target="_blank" style="display:inline-block;background-color:#8ee000;border:1px solid #78c500;border-radius:9px;color:#111810;font-family:Arial,sans-serif;font-size:15px;font-weight:700;line-height:20px;padding:15px 30px;text-align:center;text-decoration:none;mso-padding-alt:0">INGRESAR A Ober</a></td></tr></table><p style="margin:10px 0 28px;text-align:center;color:#63736b;font-size:12px;line-height:18px">Accede directamente a tu aplicación Ober.</p><p style="margin-top:28px;color:#63736b;font-size:12px">Ober · Tu mundo en movimiento</p></td></tr></table></body></html>`;
}
async function sendMail(transport: ReturnType<typeof nodemailer.createTransport>, to: string, subject: string, html: string) {
  await transport.sendMail({ from: { name: "Ober", address: sender }, to, subject, html, text: html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim() });
}

async function isEmailSuppressed(admin: any, email: string) {
  const normalized = email.trim().toLowerCase();
  const { data, error } = await admin.from("ober_email_suppressions").select("email").eq("email", normalized).maybeSingle();
  if (error) throw new Error("No se pudo consultar la lista de exclusión de correos.");
  return !!data;
}
async function getSuppressedEmails(admin: any, emails: string[]) {
  const normalized = [...new Set(emails.map(email => email.trim().toLowerCase()).filter(Boolean))];
  if (!normalized.length) return new Set<string>();
  const { data, error } = await admin.from("ober_email_suppressions").select("email").in("email", normalized);
  if (error) throw new Error("No se pudo consultar la lista de exclusión de correos.");
  return new Set((data || []).map((row: { email: string }) => row.email));
}
function isPermanentRecipientBounce(error: unknown) {
  const raw = error instanceof Error ? error.message : String(error ?? "");
  const response = String((error as { response?: string; responseCode?: number })?.response ?? "") + " " + String((error as { responseCode?: number })?.responseCode ?? "");
  return /(?:550[\\s-]*5\\.1\\.[12]|550[\\s-]*5\\.4\\.3|5\\.1\\.[12]|5\\.4\\.3)/i.test(raw + " " + response);
}
async function recordPermanentBounce(admin: any, email: string, error: unknown, source: string) {
  if (!isPermanentRecipientBounce(error)) return false;
  const normalized = email.trim().toLowerCase();
  const diagnostic = (error instanceof Error ? error.message : String(error ?? "Permanent recipient rejection")).slice(0, 500);
  const { error: insertError } = await admin.from("ober_email_suppressions").upsert({
    email: normalized, reason: "permanent_bounce", source, diagnostic,
  }, { onConflict: "email" });
  if (insertError) throw insertError;
  return true;
}


Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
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
  const smtpConfigured = !!Deno.env.get("GMAIL_APP_PASSWORD");
  if (action === "welcome") {
    const { data: authUser, error: authUserError } = await admin.auth.admin.getUserById(user.id);
    if (authUserError || !authUser?.user?.email) return json({ error: "No se pudo validar el correo de la cuenta." }, 400);
    if (await isEmailSuppressed(admin, authUser.user.email)) return json({ sent: false, suppressed: true, reason: "recipient_suppressed" });
    if (!smtpConfigured) return json({ error: "El servicio de correo todavía no está configurado." }, 503);
    const firstName = typeof input.firstName === "string" ? input.firstName.trim().slice(0, 80) : "";
    const name = firstName || String(authUser.user.user_metadata?.full_name || authUser.user.user_metadata?.name || authUser.user.email.split("@")[0]);
    const welcomeBody = "Gracias por registrarte en Ober. Ya puedes ingresar a tu cuenta y comenzar a utilizar nuestros servicios.\n\nhttps://oberr.app";
    const { error: reservationError } = await admin.from("ober_email_delivery_log").insert({ user_id: user.id, template: "welcome", recipient_email: authUser.user.email });
    if (reservationError?.code === "23505") return json({ sent: false, duplicate: true });
    if (reservationError) return json({ error: "No se pudo reservar el envío de bienvenida." }, 500);
    try {
      const transport = smtpTransport();
      await sendMail(transport, authUser.user.email, "¡Te damos la bienvenida a Ober!", makeHtml(welcomeBody, name));
      transport.close();
      return json({ sent: true });
    } catch (e) {
      try { await recordPermanentBounce(admin, authUser.user.email, e, "welcome"); } catch (suppressionError) { console.error("Ober suppression write failed", suppressionError instanceof Error ? suppressionError.message : "unknown"); }
      await admin.from("ober_email_delivery_log").delete().eq("user_id", user.id).eq("template", "welcome");
      console.error("Ober welcome SMTP failed", e instanceof Error ? e.message : "unknown");
      return json({ error: "No se pudo enviar el correo de bienvenida. Verifica la contraseña de aplicación de Gmail." }, 502);
    }
  }
  const { data: roles, error: roleError } = await admin.from("user_roles").select("role").eq("user_id", user.id);
  if (roleError || !(roles || []).some((r: { role: string }) => r.role === "super_admin")) return json({ error: "Solo el superadministrador puede gestionar los correos." }, 403);
  if (action === "welcome_backfill") {
    if (!smtpConfigured) return json({ error: "Falta configurar GMAIL_APP_PASSWORD en los secretos de Supabase." }, 503);

    const registeredUsers: { id: string; email?: string; email_confirmed_at?: string | null; user_metadata?: Record<string, unknown> }[] = [];
    for (let page = 1; page <= 100; page++) {
      const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 1000 });
      if (error) return json({ error: "No se pudo consultar la lista de usuarios registrados." }, 500);
      registeredUsers.push(...(data.users || []));
      if ((data.users || []).length < 1000) break;
    }

    const eligibleUsers = registeredUsers.filter((item) => !!item.email && !!item.email_confirmed_at);
    const { data: deliveredRows, error: deliveredError } = await admin
      .from("ober_email_delivery_log")
      .select("user_id")
      .eq("template", "welcome");
    if (deliveredError) return json({ error: "No se pudo comprobar el historial de bienvenidas." }, 500);

    const deliveredIds = new Set((deliveredRows || []).map((row: { user_id: string }) => row.user_id));
    const suppressedEmails = await getSuppressedEmails(admin, eligibleUsers.map(item => item.email!));
    const suppressedCount = eligibleUsers.filter(item => suppressedEmails.has(item.email!.trim().toLowerCase())).length;
    const pendingUsers = eligibleUsers.filter((item) => !deliveredIds.has(item.id) && !suppressedEmails.has(item.email!.trim().toLowerCase()));
    if (!pendingUsers.length) {
      return json({ total: eligibleUsers.length, sent: 0, failed: 0, skipped: eligibleUsers.length - suppressedCount, suppressed: suppressedCount, message: "No hay correos pendientes; las direcciones suprimidas se omitieron." });
    }

    const { data: campaign, error: campaignError } = await admin.from("ober_email_campaigns").insert({
      created_by: user.id,
      subject: "Te damos la bienvenida a Ober",
      audience: "welcome_backfill",
      template: "welcome",
      total_recipients: pendingUsers.length,
      status: "processing",
    }).select("id").single();
    if (campaignError || !campaign) return json({ error: "No se pudo registrar el envío retroactivo." }, 500);

    const profileIds = pendingUsers.map((item) => item.id);
    const { data: profiles } = await admin.from("profiles").select("id,display_name").in("id", profileIds);
    const nameById = new Map((profiles || []).map((profile: { id: string; display_name: string | null }) => [profile.id, profile.display_name]));
    const outcomes: { email: string; status: string; error?: string }[] = [];
    const transport = smtpTransport();
    try {
      await transport.verify();
    } catch (verificationError) {
      transport.close();
      await admin.from("ober_email_campaigns").update({ status: "failed", failed_count: pendingUsers.length }).eq("id", campaign.id);
      console.error("Ober welcome backfill SMTP verification failed", verificationError instanceof Error ? verificationError.message : "unknown");
      return json({ error: "Gmail SMTP no pudo autenticarse. Revisa GMAIL_APP_PASSWORD antes de enviar las bienvenidas." }, 502);
    }

    try {
      for (const recipient of pendingUsers) {
        const email = recipient.email!;
        const { error: reservationError } = await admin.from("ober_email_delivery_log").insert({
          user_id: recipient.id,
          template: "welcome",
          recipient_email: email,
        });

        if (reservationError?.code === "23505") {
          outcomes.push({ email, status: "skipped" });
          continue;
        }
        if (reservationError) {
          outcomes.push({ email, status: "failed", error: "No se pudo reservar el envío." });
          continue;
        }

        const name = nameById.get(recipient.id) ||
          recipient.user_metadata?.display_name ||
          recipient.user_metadata?.full_name ||
          recipient.user_metadata?.name ||
          email.split("@")[0];
        const welcomeBody = "Gracias por registrarte en Ober. Ya puedes ingresar a tu cuenta y comenzar a utilizar nuestros servicios.\\n\\nhttps://oberr.app";

        try {
          await sendMail(transport, email, "Te damos la bienvenida a Ober", makeHtml(welcomeBody, String(name)));
          outcomes.push({ email, status: "sent" });
        } catch (sendError) {
          try { await recordPermanentBounce(admin, email, sendError, "welcome_backfill"); } catch (suppressionError) { console.error("Ober suppression write failed", suppressionError instanceof Error ? suppressionError.message : "unknown"); }
          await admin.from("ober_email_delivery_log").delete().eq("user_id", recipient.id).eq("template", "welcome");
          outcomes.push({ email, status: "failed", error: sendError instanceof Error ? sendError.message.slice(0, 160) : "Error SMTP" });
        }
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
    } finally {
      transport.close();
    }

    const sent = outcomes.filter((item) => item.status === "sent").length;
    const failed = outcomes.filter((item) => item.status === "failed").length;
    const skipped = outcomes.filter((item) => item.status === "skipped").length;
    await admin.from("ober_email_campaigns").update({
      sent_count: sent,
      failed_count: failed,
      status: failed === 0 ? "completed" : sent === 0 ? "failed" : "partial",
      results: outcomes,
    }).eq("id", campaign.id);

    return json({ campaignId: campaign.id, total: pendingUsers.length, sent, failed, skipped, suppressed: suppressedCount });
  }
  if (action === "status") {
    if (!smtpConfigured) return json({ configured: false, connected: false, sender, connectedEmail: null, transport: "Gmail SMTP", error: "Falta configurar GMAIL_APP_PASSWORD en los secretos de Supabase." });
    const transport = smtpTransport();
    try {
      await transport.verify();
      transport.close();
      return json({ configured: true, connected: true, sender, connectedEmail: sender, transport: "Gmail SMTP" });
    } catch (verificationError) {
      transport.close();
      const raw = verificationError instanceof Error ? verificationError.message : "Error SMTP desconocido";
      const invalidCredentials = /535|BadCredentials|Username and Password not accepted|Invalid login/i.test(raw);
      console.error("Ober SMTP status verification failed", raw);
      return json({
        configured: true,
        connected: false,
        sender,
        connectedEmail: null,
        transport: "Gmail SMTP",
        error: invalidCredentials
          ? "Gmail rechazó la contraseña de aplicación (535-5.7.8 BadCredentials). Actualiza GMAIL_APP_PASSWORD en los secretos de Supabase."
          : "No se pudo verificar la conexión con Gmail SMTP. " + raw.slice(0, 180),
      });
    }
  }
  if (action === "history") {
    const { data, error } = await admin.from("ober_email_campaigns").select("id,subject,audience,total_recipients,sent_count,failed_count,status,created_at").order("created_at", { ascending: false }).limit(30);
    if (error) return json({ error: "No se pudo consultar el historial." }, 500);
    return json({ campaigns: data || [] });
  }
  if (action !== "send") return json({ error: "Acción no válida." }, 400);
  if (!smtpConfigured) return json({ error: "Falta configurar GMAIL_APP_PASSWORD en los secretos de Supabase." }, 503);
  const subject = String(input.subject || "").trim().slice(0, 180), body = String(input.body || "").trim().slice(0, 10000);
  const audience = String(input.audience || "all"), template = String(input.template || "general");
  const imageUrl = typeof input.imageUrl === "string" ? input.imageUrl.trim() : "";
  if (input.consentConfirmed !== true) return json({ error: "Debes confirmar que los destinatarios aceptaron recibir comunicaciones." }, 400);
  if (!subject || !body || !["all","customers","drivers","incomplete_drivers","single","single_customer","single_driver"].includes(audience)) return json({ error: "Asunto, mensaje o grupo inválido." }, 400);
  if (imageUrl && (!imageUrl.startsWith("https://") || imageUrl.length > 2048)) return json({ error: "La imagen debe tener una URL HTTPS válida." }, 400);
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
  if (["single","single_customer","single_driver"].includes(audience) && recipients.length !== 1) return json({ error: "No se encontró el destinatario seleccionado." }, 404);
  if (audience === "drivers" || audience === "single_driver") recipients = recipients.filter(u => rolesById.get(u.id)?.includes("driver") || driversById.has(u.id));
  if (audience === "customers" || audience === "single_customer") recipients = recipients.filter(u => !rolesById.get(u.id)?.includes("driver") && !driversById.has(u.id));
  if (["single_customer","single_driver"].includes(audience) && recipients.length !== 1) return json({ error: "La cuenta seleccionada no pertenece al grupo indicado o no tiene correo." }, 400);
  if (audience === "incomplete_drivers") recipients = recipients.filter(u => (rolesById.get(u.id)?.includes("driver") || driversById.has(u.id)) && driversById.get(u.id)?.onboarding_status !== "approved");
  if (!recipients.length) return json({ error: "No hay destinatarios válidos para este grupo." }, 400);
  const suppressedEmails = await getSuppressedEmails(admin, recipients.map(u => u.email!));
  const suppressedCount = recipients.filter(u => suppressedEmails.has(u.email!.trim().toLowerCase())).length;
  recipients = recipients.filter(u => !suppressedEmails.has(u.email!.trim().toLowerCase()));
  if (!recipients.length) return json({ sent: 0, failed: 0, total: 0, suppressed: suppressedCount, message: "Todos los destinatarios seleccionados están excluidos por rebotes permanentes." });
  const { data: campaign, error: campaignError } = await admin.from("ober_email_campaigns").insert({ created_by: user.id, subject, audience, template, total_recipients: recipients.length, status: "processing" }).select("id").single();
  if (campaignError || !campaign) return json({ error: "No se pudo registrar la campaña." }, 500);
  const profileIds = recipients.map(u => u.id);
  const { data: profiles } = await admin.from("profiles").select("id,display_name").in("id", profileIds);
  const nameById = new Map((profiles || []).map((p: { id: string; display_name: string }) => [p.id, p.display_name]));
  const outcomes: { email: string; status: string; error?: string }[] = [];
  const transport = smtpTransport();
  try {
    for (const recipient of recipients) {
      const name = nameById.get(recipient.id) || recipient.user_metadata?.full_name || recipient.user_metadata?.name || recipient.email!.split("@")[0];
      const personalized = body.replace(/\{\{nombre\}\}/gi, String(name));
      try {
        await sendMail(transport, recipient.email!, subject, makeHtml(personalized, String(name), imageUrl || undefined));
        outcomes.push({ email: recipient.email!, status: "sent" });
      } catch (e) {
        try { await recordPermanentBounce(admin, recipient.email!, e, "admin_campaign"); } catch (suppressionError) { console.error("Ober suppression write failed", suppressionError instanceof Error ? suppressionError.message : "unknown"); }
        outcomes.push({ email: recipient.email!, status: "failed", error: e instanceof Error ? e.message.slice(0, 160) : "Error de SMTP" });
      }
      await new Promise(resolve => setTimeout(resolve, 250));
    }
  } finally { transport.close(); }
  const sent = outcomes.filter(o => o.status === "sent").length, failed = outcomes.length - sent;
  await admin.from("ober_email_campaigns").update({ sent_count: sent, failed_count: failed, status: failed === 0 ? "completed" : sent === 0 ? "failed" : "partial", results: outcomes }).eq("id", campaign.id);
  return json({ campaignId: campaign.id, sent, failed, total: recipients.length, suppressed: suppressedCount });
});
