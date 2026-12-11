import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return new Response(JSON.stringify({ error: "Method not allowed" }), { status: 405, headers: cors });
  const url = Deno.env.get("SUPABASE_URL");
  const anon = Deno.env.get("SUPABASE_ANON_KEY") ?? Deno.env.get("SUPABASE_PUBLISHABLE_KEY");
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !anon || !service) return new Response(JSON.stringify({ error: "Push server configuration is incomplete." }), { status: 503, headers: { ...cors, "Content-Type": "application/json" } });

  const authorization = req.headers.get("Authorization") ?? "";
  if (!authorization.startsWith("Bearer ")) return new Response(JSON.stringify({ error: "Authentication required." }), { status: 401, headers: { ...cors, "Content-Type": "application/json" } });
  const client = createClient(url, anon, { global: { headers: { Authorization: authorization } }, auth: { persistSession: false, autoRefreshToken: false } });
  const { data: { user }, error } = await client.auth.getUser();
  if (error || !user) return new Response(JSON.stringify({ error: "Invalid session." }), { status: 401, headers: { ...cors, "Content-Type": "application/json" } });

  const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: vaultPublicKey, error: keyError } = await admin.rpc("get_ober_integration_secret", { p_name: "VAPID_PUBLIC_KEY" });
  const publicKey = Deno.env.get("VAPID_PUBLIC_KEY") || String(vaultPublicKey || "");
  if (keyError || !publicKey) return new Response(JSON.stringify({ error: "Las claves VAPID de OBER no están configuradas en Supabase Vault." }), { status: 503, headers: { ...cors, "Content-Type": "application/json" } });
  return new Response(JSON.stringify({ public_key: publicKey }), { headers: { ...cors, "Content-Type": "application/json" } });
});