import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "GET") return json({ error: "Method not allowed" }, 405);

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

  const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: ownRoles, error: roleError } = await admin.from("user_roles")
    .select("role").eq("user_id", user.id);
  if (roleError) return json({ error: "Could not verify administrator permissions." }, 500);
  if (!(ownRoles ?? []).some((item) => item.role === "super_admin")) {
    return json({ error: "Only a super administrator can view the complete email directory." }, 403);
  }

  try {
    const authUsers: Record<string, any>[] = [];
    for (let page = 1; page <= 100; page++) {
      const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 1000 });
      if (error) throw error;
      const batch = data.users ?? [];
      authUsers.push(...batch);
      if (batch.length < 1000) break;
    }

    const ids = authUsers.map((item) => String(item.id)).filter(Boolean);
    if (!ids.length) return json({ users: [] });

    const [profilesResult, rolesResult, driversResult] = await Promise.all([
      admin.from("profiles").select("id,display_name,phone_e164,country_code,preferred_currency_code,created_at").in("id", ids),
      admin.from("user_roles").select("user_id,role,country_code,city_id").in("user_id", ids),
      admin.from("driver_profiles").select("user_id,phone_number,onboarding_status,availability_status,created_at").in("user_id", ids),
    ]);
    if (profilesResult.error || rolesResult.error || driversResult.error) {
      throw profilesResult.error || rolesResult.error || driversResult.error;
    }

    const profileById = new Map((profilesResult.data ?? []).map((item) => [item.id, item]));
    const rolesById = new Map<string, Record<string, unknown>[]>();
    for (const item of rolesResult.data ?? []) {
      const key = String(item.user_id);
      rolesById.set(key, [...(rolesById.get(key) ?? []), item]);
    }
    const driverById = new Map((driversResult.data ?? []).map((item) => [item.user_id, item]));
    const users = authUsers.map((authUser) => {
      const id = String(authUser.id);
      const profile = profileById.get(id) ?? null;
      const assignedRoles = rolesById.get(id) ?? [];
      return {
        id,
        email: typeof authUser.email === "string" ? authUser.email : null,
        email_confirmed_at: authUser.email_confirmed_at ?? null,
        created_at: authUser.created_at ?? profile?.created_at ?? null,
        last_sign_in_at: authUser.last_sign_in_at ?? null,
        display_name: profile?.display_name ?? authUser.user_metadata?.full_name ?? authUser.user_metadata?.name ?? null,
        phone_e164: profile?.phone_e164 ?? driverById.get(id)?.phone_number ?? authUser.phone ?? null,
        country_code: profile?.country_code ?? null,
        preferred_currency_code: profile?.preferred_currency_code ?? null,
        roles: assignedRoles.map((item) => item.role),
        driver: driverById.get(id) ?? null,
      };
    }).sort((a, b) => String(b.created_at ?? "").localeCompare(String(a.created_at ?? "")));

    return json({ users, total: users.length });
  } catch (error) {
    console.error("Admin user directory failed", error instanceof Error ? error.message : error);
    return json({ error: "No se pudo cargar el directorio de correos de OBER." }, 500);
  }
});
