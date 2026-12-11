import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-ober-fx-secret",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return new Response(JSON.stringify({ error: "Method not allowed" }), { status: 405, headers: { ...cors, "Content-Type": "application/json" } });

  const url = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !serviceKey) return new Response(JSON.stringify({ error: "Server configuration missing" }), { status: 500, headers: { ...cors, "Content-Type": "application/json" } });

  const supabase = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const suppliedSecret = req.headers.get("x-ober-fx-secret") || "";
  const { data: authorized, error: authError } = await supabase.rpc("ober_verify_fx_sync_secret", { p_secret: suppliedSecret });
  if (authError || authorized !== true) return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401, headers: { ...cors, "Content-Type": "application/json" } });

  try {
    const { data: countries, error: countryError } = await supabase
      .from("countries").select("default_currency_code").eq("is_enabled", true);
    if (countryError) throw countryError;
    const currencies = [...new Set((countries || []).map((c: { default_currency_code: string | null }) => (c.default_currency_code || "").toUpperCase()).filter(Boolean))];
    const supported = currencies.filter((c) => c !== "USD");
    const rateMap = new Map<string, number>([["USD", 1]]);
    const batches: string[][] = [];
    for (let i = 0; i < supported.length; i += 20) batches.push(supported.slice(i, i + 20));

    let sourceTimestamp = new Date().toISOString();
    for (const batch of batches) {
      const endpoint = new URL("https://api.frankfurter.dev/v2/rates");
      endpoint.searchParams.set("base", "USD");
      endpoint.searchParams.set("quotes", batch.join(","));
      const response = await fetch(endpoint.toString(), { headers: { "Accept": "application/json" } });
      if (!response.ok) throw new Error(`FX provider returned HTTP ${response.status}`);
      const payload = await response.json();
      if (!Array.isArray(payload)) throw new Error("Unexpected FX provider response");
      for (const item of payload) {
        const code = String(item.quote || "").toUpperCase();
        const value = Number(item.rate);
        if (code && Number.isFinite(value) && value > 0) rateMap.set(code, value);
        if (item.date && item.date < sourceTimestamp.slice(0, 10)) sourceTimestamp = new Date(item.date + "T00:00:00.000Z").toISOString();
      }
    }

    const now = new Date().toISOString();
    const rows = [...rateMap.entries()].map(([currency_code, usd_to_local_rate]) => ({
      currency_code, usd_to_local_rate, source: "Frankfurter (USD reference)",
      source_timestamp: sourceTimestamp, fetched_at: now,
    }));
    if (rows.length) {
      const { error } = await supabase.from("ober_fx_rates").upsert(rows, { onConflict: "currency_code" });
      if (error) throw error;
    }

    // Refresh only countries the administrator has explicitly enabled for the USDT wallet.
    const { data: settings, error: settingsError } = await supabase
      .from("country_wallet_settings").select("country_code,local_currency_code,is_enabled,rate_source")
      .eq("is_enabled", true).eq("rate_source", "external");
    if (settingsError) throw settingsError;
    const updates = (settings || []).map((s: { country_code: string; local_currency_code: string }) => {
      const usdToLocal = rateMap.get(String(s.local_currency_code).toUpperCase());
      if (!usdToLocal) return null;
      return {
        country_code: s.country_code,
        local_currency_code: s.local_currency_code,
        usdt_to_local_rate: usdToLocal, // USDT/USD is treated as 1.0000 USD reference, not a live crypto-market quote.
        fx_usdt_usd_rate: 1,
        fx_updated_at: now,
        fx_source_timestamp: sourceTimestamp,
        fx_last_error: null,
        updated_at: now,
      };
    }).filter(Boolean);

    for (const row of updates) {
      const { error } = await supabase.from("country_wallet_settings").update(row).eq("country_code", row!.country_code);
      if (error) throw error;
    }

    const missing = (settings || []).filter((s: { local_currency_code: string }) => !rateMap.has(String(s.local_currency_code).toUpperCase()));
    return new Response(JSON.stringify({
      success: true, fetched_currencies: rows.length, refreshed_usdt_wallets: updates.length,
      unsupported_wallet_currencies: missing.map((s: { country_code: string; local_currency_code: string }) => ({ country_code: s.country_code, currency: s.local_currency_code })),
      source: "Frankfurter (USD reference)", source_timestamp: sourceTimestamp,
      note: "USDT is modeled at 1.0000 USD; this is a USD reference rate, not a live USDT/USD market quote.",
    }), { headers: { ...cors, "Content-Type": "application/json" } });
  } catch (error) {
    const message = error instanceof Error ? error.message : "FX synchronization failed";
    await supabase.from("country_wallet_settings").update({ fx_last_error: message }).eq("rate_source", "external").eq("is_enabled", true);
    return new Response(JSON.stringify({ success: false, error: message }), { status: 502, headers: { ...cors, "Content-Type": "application/json" } });
  }
});
