import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (!["GET", "POST"].includes(req.method)) return json({ error: "Method not allowed." }, 405);

  const url = Deno.env.get("SUPABASE_URL");
  const anon = Deno.env.get("SUPABASE_ANON_KEY") ?? Deno.env.get("SUPABASE_PUBLISHABLE_KEY");
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !anon || !service) return json({ error: "Server configuration is incomplete." }, 503);

  const authorization = req.headers.get("Authorization") ?? "";
  if (!authorization.startsWith("Bearer ")) return json({ error: "Authentication required." }, 401);

  const userClient = createClient(url, anon, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: { user }, error: authError } = await userClient.auth.getUser();
  if (authError || !user) return json({ error: "Invalid or expired session." }, 401);

  const { data: isGlobalAdmin, error: permissionError } = await userClient.rpc("ober_is_admin");
  if (permissionError || isGlobalAdmin !== true) {
    return json({ error: "Only the global Ober administrator can manage corporate companies." }, 403);
  }

  const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });

  if (req.method === "GET") {
    const { data, error } = await admin.from("ober_corporate_companies")
      .select("id,company_name,legal_name,tax_id,country_code,admin_user_id,admin_email,admin_name,status,created_at")
      .order("created_at", { ascending: false });
    const { data: countries, error: countriesError } = await admin.from("countries")
      .select("code,name").eq("is_enabled", true).order("name");
    if (error || countriesError) return json({ error: "Could not load corporate administration data." }, 500);
    return json({ companies: data ?? [], countries: countries ?? [] });
  }

  try {
    const body = await req.json();
    const companyName = String(body.company_name ?? "").trim();
    const legalName = String(body.legal_name ?? "").trim() || null;
    const taxId = String(body.tax_id ?? "").trim() || null;
    const countryCode = String(body.country_code ?? "").trim().toUpperCase();
    const adminEmail = String(body.admin_email ?? "").trim().toLowerCase();
    const adminName = String(body.admin_name ?? "").trim() || null;

    if (companyName.length < 2 || companyName.length > 160) {
      return json({ error: "El nombre de la empresa debe tener entre 2 y 160 caracteres." }, 400);
    }
    if (!/^[A-Z]{2}$/.test(countryCode)) return json({ error: "Selecciona un país válido." }, 400);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(adminEmail) || adminEmail.length > 254) {
      return json({ error: "Introduce un correo válido para el administrador corporativo." }, 400);
    }
    if (adminName && adminName.length > 160) return json({ error: "El nombre del administrador es demasiado largo." }, 400);

    const { data: country, error: countryError } = await admin.from("countries")
      .select("code").eq("code", countryCode).eq("is_enabled", true).maybeSingle();
    if (countryError || !country) return json({ error: "El país seleccionado no está habilitado en Ober." }, 400);

    let corporateUser: { id: string; email: string } | null = null;
    for (let page = 1; page <= 100; page++) {
      const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 1000 });
      if (error) throw error;
      const found = (data.users ?? []).find((candidate) => candidate.email?.toLowerCase() === adminEmail);
      if (found) {
        corporateUser = { id: found.id, email: (found.email ?? adminEmail).toLowerCase() };
        break;
      }
      if ((data.users ?? []).length < 1000) break;
    }
    if (!corporateUser) {
      return json({ error: "La cuenta indicada todavía no existe en Ober. Primero debe registrarse e iniciar sesión; después podrás asignarla como administrador corporativo." }, 404);
    }

    const { data: company, error: insertError } = await admin.from("ober_corporate_companies")
      .insert({
        company_name: companyName,
        legal_name: legalName,
        tax_id: taxId,
        country_code: countryCode,
        admin_user_id: corporateUser.id,
        admin_email: corporateUser.email,
        admin_name: adminName,
        created_by: user.id,
      })
      .select("id,company_name,legal_name,tax_id,country_code,admin_user_id,admin_email,admin_name,status,created_at")
      .single();

    if (insertError || !company) {
      if (insertError?.code === "23505") {
        return json({ error: "Ese administrador ya está asignado a otra empresa o el correo ya está registrado en el directorio corporativo." }, 409);
      }
      throw insertError ?? new Error("No se pudo crear la empresa.");
    }

    return json({ company }, 201);
  } catch (error) {
    console.error("Ober corporate company creation failed", error instanceof Error ? error.message : error);
    return json({ error: error instanceof Error ? error.message : "No se pudo crear la empresa." }, 400);
  }
});
