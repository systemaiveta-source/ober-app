import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed." }, 405);

  const url = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? Deno.env.get("SUPABASE_PUBLISHABLE_KEY");
  if (!url || !anonKey) return json({ error: "Supabase server configuration is incomplete." }, 503);

  const authorization = req.headers.get("Authorization") ?? "";
  if (!authorization.startsWith("Bearer ")) return json({ error: "Authentication required." }, 401);
  const client = createClient(url, anonKey, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: { user }, error: authError } = await client.auth.getUser();
  if (authError || !user) return json({ error: "Invalid or expired session." }, 401);

  try {
    const body = await req.json();
    const countryCode = String(body.country_code ?? "").trim().toUpperCase();
    const cityId = body.city_id ? String(body.city_id) : null;
    const serviceCode = String(body.service_code ?? "").trim();
    const legalName = String(body.legal_name ?? "").trim();
    const phoneNumber = String(body.phone_number ?? "").trim();
    if (!/^[A-Z]{2}$/.test(countryCode) || !["taxi", "moto_taxi", "delivery", "package"].includes(serviceCode)) {
      return json({ error: "Select a valid country and service." }, 400);
    }
    if (legalName.length < 2 || legalName.length > 120) return json({ error: "Enter your legal name (2–120 characters)." }, 400);
    if (!/^\+?[0-9\s().-]{7,20}$/.test(phoneNumber) || phoneNumber.replace(/\D/g, "").length < 7 || phoneNumber.replace(/\D/g, "").length > 15) return json({ error: "Enter a valid phone number including country code." }, 400);

    const { data: country } = await client.from("countries").select("code").eq("code", countryCode).eq("is_enabled", true).maybeSingle();
    if (!country) return json({ error: "This country is not yet an active OBER market." }, 409);
    if (cityId) {
      const { data: city } = await client.from("cities").select("id").eq("id", cityId).eq("country_code", countryCode).eq("is_enabled", true).maybeSingle();
      if (!city) return json({ error: "Select a city belonging to the chosen active country." }, 400);
    }
    const { data: service } = await client.from("service_types").select("code").eq("code", serviceCode).eq("is_enabled", true).maybeSingle();
    if (!service) return json({ error: "This driver service is not available." }, 409);

    const { data: existingProfile, error: profileLookupError } = await client
      .from("driver_profiles").select("user_id").eq("user_id", user.id).maybeSingle();
    if (profileLookupError) {
      console.error("Driver profile lookup failed", profileLookupError.message);
      return json({ error: "Could not verify your driver profile. Please retry." }, 500);
    }
    if (existingProfile) {
      const { error: profileUpdateError } = await client.from("driver_profiles")
        .update({ country_code: countryCode, city_id: cityId, phone_number: phoneNumber })
        .eq("user_id", user.id);
      if (profileUpdateError) {
        console.error("Driver profile update failed", profileUpdateError.message);
        return json({ error: "Could not update your driver profile. Please retry." }, 500);
      }
    } else {
      const { error: profileInsertError } = await client.from("driver_profiles").insert({
        user_id: user.id,
        country_code: countryCode,
        city_id: cityId,
        phone_number: phoneNumber,
        onboarding_status: "pending",
        availability_status: "offline",
      });
      if (profileInsertError) {
        console.error("Driver profile initialization failed", profileInsertError.message);
        return json({ error: "Could not initialize your driver profile." }, 500);
      }
    }

    const { data: referralRegistration, error: referralRegistrationError } = await client.rpc("ober_register_driver_referral");
    if (referralRegistrationError) {
      console.warn("Driver referral registration could not be completed", referralRegistrationError.message);
    }

    // Make retries idempotent: a lost response or a returning applicant should
    // resume the same open application instead of hitting the unique index.
    const { data: openApplication, error: openApplicationError } = await client
      .from("driver_applications")
      .select("id,status,submitted_at,legal_name")
      .eq("user_id", user.id)
      .in("status", ["pending", "under_review"])
      .order("submitted_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (openApplicationError) {
      console.error("Open driver application lookup failed", openApplicationError.message);
      return json({ error: "Could not verify your existing application. Please retry." }, 500);
    }
    if (openApplication) {
      // A previous partial/legacy application may have an empty legal_name.
      // Repair only that missing field while preserving the same application,
      // status, documents, and submission timestamp.
      if (!String(openApplication.legal_name ?? "").trim()) {
        // This table intentionally has no user UPDATE policy. Use the
        // server-only service role after verifying the caller above, and
        // constrain the write to this user's still-open application.
        const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
        if (!serviceRoleKey) return json({ error: "Server configuration is incomplete." }, 503);
        const admin = createClient(url, serviceRoleKey, {
          auth: { persistSession: false, autoRefreshToken: false },
        });
        const { error: nameRepairError } = await admin
          .from("driver_applications")
          .update({ legal_name: legalName })
          .eq("id", openApplication.id)
          .eq("user_id", user.id)
          .in("status", ["pending", "under_review"])
          .or("legal_name.is.null,legal_name.eq.");
        if (nameRepairError) {
          console.error("Existing driver application name repair failed", nameRepairError.message);
          return json({ error: "Could not update the name on your existing application. Please retry." }, 500);
        }
      }
      return json({
        application: {
          id: openApplication.id,
          status: openApplication.status,
          submitted_at: openApplication.submitted_at,
        },
        resumed: true,
        referral: referralRegistration ?? null,
      }, 200);
    }

    const { data, error } = await client.from("driver_applications").insert({
      user_id: user.id,
      country_code: countryCode,
      city_id: cityId,
      requested_service: serviceCode,
      legal_name: legalName,
      status: "pending",
    }).select("id,status,submitted_at").single();
    if (error) {
      console.error("Driver application insert failed", error.message);
      return json({ error: "Could not submit your driver application. Please retry." }, 500);
    }
    return json({ application: data, referral: referralRegistration ?? null }, 201);
  } catch {
    return json({ error: "Invalid application request." }, 400);
  }
});
