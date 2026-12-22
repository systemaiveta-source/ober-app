import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" },
});

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Método no permitido." }, 405);

  const url = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const token = (req.headers.get("Authorization") || "").replace(/^Bearer\\s+/i, "").trim();
  if (!url || !anonKey || !serviceKey) return json({ error: "La configuración del servidor está incompleta." }, 503);
  if (!token) return json({ error: "Inicia sesión para acceder al panel." }, 401);

  try {
    const auth = createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data, error: authError } = await auth.auth.getUser(token);
    if (authError || !data.user) return json({ error: "La sesión no es válida. Inicia sesión nuevamente." }, 401);

    const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const userId = data.user.id;
    const body = await req.json().catch(() => ({})) as Record<string, unknown>;
    const action = String(body.action || "get");

    if (action === "register_company") {
      const companyName = String(body.company_name || "").trim().slice(0, 120);
      const countryCode = String(body.country_code || "").trim().toUpperCase();
      const cityName = String(body.city_name || "").trim().slice(0, 120);
      const contactPhone = String(body.contact_phone || "").trim().slice(0, 32);
      if (companyName.length < 2 || cityName.length < 2 || !/^[A-Z]{2}$/.test(countryCode)) {
        return json({ error: "Completa el nombre de la empresa, país y ciudad." }, 400);
      }
      const { data: existing, error: existingError } = await admin
        .from("corporate_companies").select("id").eq("owner_user_id", userId).maybeSingle();
      if (existingError) throw existingError;
      if (existing) return json({ error: "Esta cuenta ya tiene una empresa corporativa registrada." }, 409);
      const { data: company, error } = await admin.from("corporate_companies").insert({
        owner_user_id: userId,
        company_name: companyName,
        country_code: countryCode,
        city_name: cityName,
        contact_phone: contactPhone || null,
      }).select("id,company_name,country_code,city_name,contact_phone,is_active,created_at").single();
      if (error) throw error;
      return json({ company }, 201);
    }

    if (action !== "get") return json({ error: "Acción no reconocida." }, 400);
    const { data: company, error } = await admin.from("corporate_companies")
      .select("id,company_name,country_code,city_name,contact_phone,is_active")
      .eq("owner_user_id", userId).maybeSingle();
    if (error) throw error;
    return json({ company: company || null });
  } catch (error) {
    console.error("corporate-fleet error:", error);
    return json({ error: "No se pudo completar la operación corporativa. Inténtalo nuevamente." }, 500);
  }
});
