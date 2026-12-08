import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
};

function json(status: number, body: Record<string, unknown>) {
  return new Response(JSON.stringify(body), { status, headers: corsHeaders });
}

async function hashIp(ip: string, secret: string) {
  const bytes = new TextEncoder().encode(`${ip}:${secret}`);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json(405, { error: "Método no permitido." });

  try {
    const { email, password } = await req.json();
    const normalizedEmail = typeof email === "string" ? email.trim().toLowerCase() : "";
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
      return json(400, { error: "Ingresa un correo electrónico válido." });
    }
    if (typeof password !== "string" || password.length < 8 || password.length > 128) {
      return json(400, { error: "La contraseña debe tener entre 8 y 128 caracteres." });
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!supabaseUrl || !serviceRoleKey) {
      console.error("Registration service is missing server configuration.");
      return json(503, { error: "El registro no está disponible temporalmente." });
    }

    const admin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const forwardedFor = req.headers.get("x-forwarded-for") ?? "";
    const clientIp = forwardedFor.split(",")[0].trim() || req.headers.get("x-real-ip") || "unknown";
    const ipHash = await hashIp(clientIp, serviceRoleKey);
    const { data: allowed, error: rateError } = await admin.rpc("consume_registration_attempt", {
      p_ip_hash: ipHash,
    });
    if (rateError) {
      console.error("Registration rate-limit check failed:", rateError.message);
      return json(503, { error: "No se pudo validar el registro. Inténtalo nuevamente." });
    }
    if (allowed !== true) {
      return json(429, { error: "Demasiados intentos de registro. Espera una hora e inténtalo de nuevo." });
    }

    const { data, error } = await admin.auth.admin.createUser({
      email: normalizedEmail,
      password,
      email_confirm: true,
    });

    if (error) {
      const message = error.message.toLowerCase();
      if (message.includes("already") || message.includes("registered") || message.includes("exists")) {
        return json(409, { error: "Este correo ya tiene una cuenta. Inicia sesión." });
      }
      console.error("Registration failed:", error.message);
      return json(400, { error: "No se pudo crear la cuenta. Verifica los datos e inténtalo de nuevo." });
    }

    return json(201, { user: { id: data.user.id, email: data.user.email } });
  } catch (error) {
    console.error("Unexpected registration error:", error instanceof Error ? error.message : "unknown");
    return json(400, { error: "No se pudo completar el registro. Revisa los datos e inténtalo de nuevo." });
  }
});
