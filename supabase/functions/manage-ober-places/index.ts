import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, PATCH, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const categories = new Set([
  "restaurant", "store", "hotel", "hospital", "shopping_center",
  "school", "university", "gas_station", "landmark", "other",
]);

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (!["GET", "POST", "PATCH"].includes(req.method)) return json({ error: "Método no permitido." }, 405);

  const url = Deno.env.get("SUPABASE_URL");
  const anon = Deno.env.get("SUPABASE_ANON_KEY") ?? Deno.env.get("SUPABASE_PUBLISHABLE_KEY");
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !anon || !service) return json({ error: "Configuración del servidor incompleta." }, 503);

  const authorization = req.headers.get("Authorization") ?? "";
  if (!authorization.startsWith("Bearer ")) return json({ error: "Inicia sesión para continuar." }, 401);

  const userClient = createClient(url, anon, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: { user }, error: authError } = await userClient.auth.getUser();
  if (authError || !user) return json({ error: "La sesión no es válida o ha caducado." }, 401);

  const { data: isAdmin, error: permissionError } = await userClient.rpc("ober_is_admin");
  if (permissionError || isAdmin !== true) return json({ error: "Solo el administrador global puede gestionar los lugares de Ober." }, 403);

  const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });
  const selected = "id,name,category,address,country_code,city_id,latitude,longitude,is_active,created_at,updated_at";

  if (req.method === "GET") {
    const [{ data: places, error }, { data: countries, error: countryError }, { data: cities, error: cityError }] = await Promise.all([
      admin.from("ober_places").select(selected).order("name"),
      admin.from("countries").select("code,name").eq("is_enabled", true).order("name"),
      admin.from("cities").select("id,country_code,name").eq("is_enabled", true).order("name"),
    ]);
    if (error || countryError || cityError) return json({ error: "No se pudieron cargar los lugares y mercados habilitados." }, 500);
    return json({ places: places ?? [], countries: countries ?? [], cities: cities ?? [] });
  }

  try {
    const body = await req.json();
    const isCreate = req.method === "POST";
    const name = String(body.name ?? "").trim();
    const category = String(body.category ?? "").trim();
    const address = String(body.address ?? "").trim();
    const countryCode = String(body.country_code ?? "").trim().toUpperCase();
    const cityId = String(body.city_id ?? "").trim() || null;
    const latitude = Number(body.latitude);
    const longitude = Number(body.longitude);

    if (isCreate || Object.hasOwn(body, "name")) {
      if (name.length < 2 || name.length > 160) return json({ error: "El nombre debe tener entre 2 y 160 caracteres." }, 400);
    }
    if (isCreate || Object.hasOwn(body, "category")) {
      if (!categories.has(category)) return json({ error: "Selecciona una categoría válida." }, 400);
    }
    if (isCreate || Object.hasOwn(body, "address")) {
      if (address.length < 3 || address.length > 300) return json({ error: "La dirección debe tener entre 3 y 300 caracteres." }, 400);
    }
    if (isCreate || Object.hasOwn(body, "country_code")) {
      if (!/^[A-Z]{2}$/.test(countryCode)) return json({ error: "Selecciona un país válido." }, 400);
      const { data: country } = await admin.from("countries").select("code").eq("code", countryCode).eq("is_enabled", true).maybeSingle();
      if (!country) return json({ error: "El país seleccionado no está habilitado." }, 400);
    }
    if (!isCreate && Object.hasOwn(body, "is_active") && typeof body.is_active !== "boolean") {
      return json({ error: "El estado del lugar debe ser activo o inactivo." }, 400);
    }
    if (cityId && (isCreate || Object.hasOwn(body, "city_id") || Object.hasOwn(body, "country_code"))) {
      const { data: city } = await admin.from("cities").select("id").eq("id", cityId).eq("country_code", countryCode).eq("is_enabled", true).maybeSingle();
      if (!city) return json({ error: "La ciudad no pertenece al país seleccionado o no está habilitada." }, 400);
    }
    if (isCreate || Object.hasOwn(body, "latitude") || Object.hasOwn(body, "longitude")) {
      if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90 || !Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
        return json({ error: "Selecciona una ubicación válida en el mapa." }, 400);
      }
    }

    if (isCreate) {
      const { data: place, error } = await admin.from("ober_places").insert({
        name, category, address, country_code: countryCode, city_id: cityId,
        latitude, longitude, created_by: user.id,
      }).select(selected).single();
      if (error?.code === "23505") return json({ error: "Ya existe un lugar con ese nombre en ese mercado." }, 409);
      if (error || !place) throw error ?? new Error("No se pudo registrar el lugar.");
      return json({ place }, 201);
    }

    const id = String(body.id ?? "").trim();
    if (!/^[0-9a-f-]{36}$/i.test(id)) return json({ error: "Identificador de lugar inválido." }, 400);
    const updates: Record<string, unknown> = { updated_at: new Date().toISOString() };
    for (const key of ["name", "category", "address", "country_code", "city_id", "latitude", "longitude", "is_active"]) {
      if (Object.hasOwn(body, key)) updates[key] = key === "city_id" ? cityId : body[key];
    }
    // Changing the country without selecting a new city must not retain a city from the old country.
    if (Object.hasOwn(body, "country_code") && !Object.hasOwn(body, "city_id")) updates.city_id = null;
    const { data: place, error } = await admin.from("ober_places").update(updates).eq("id", id).select(selected).maybeSingle();
    if (error?.code === "23505") return json({ error: "Ya existe un lugar con ese nombre en ese mercado." }, 409);
    if (error) throw error;
    if (!place) return json({ error: "No se encontró el lugar indicado." }, 404);
    return json({ place });
  } catch (cause) {
    console.error("manage-ober-places failed", cause instanceof Error ? cause.message : cause);
    return json({ error: cause instanceof Error ? cause.message : "No se pudo completar la operación." }, 400);
  }
});
