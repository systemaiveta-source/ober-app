import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

function hex(bytes: ArrayBuffer): string {
  return [...new Uint8Array(bytes)].map((v) => v.toString(16).padStart(2, "0")).join("");
}
async function hmac(secret: string, value: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(value)));
}

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });
  const url = Deno.env.get("SUPABASE_URL");
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !service) return new Response("Server configuration incomplete", { status: 503 });
  const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });
  const [{ data: workerSecretFromVault, error: workerSecretError }, { data: signingSecretFromVault, error: signingSecretError }] = await Promise.all([
    admin.rpc("get_ober_integration_secret", { p_name: "OBER_WEBHOOK_WORKER_SECRET" }),
    admin.rpc("get_ober_integration_secret", { p_name: "OBER_WEBHOOK_SECRET" }),
  ]);
  const workerSecret = Deno.env.get("OBER_WEBHOOK_WORKER_SECRET") || String(workerSecretFromVault || "");
  const signingSecret = Deno.env.get("OBER_WEBHOOK_SECRET") || String(signingSecretFromVault || "");
  const supplied = req.headers.get("x-ober-worker-secret");
  if (workerSecretError || signingSecretError || !workerSecret || !signingSecret) return new Response("Server configuration incomplete", { status: 503 });
  if (!supplied || supplied !== workerSecret) return new Response("Unauthorized", { status: 401 });
  const { data: batch, error } = await admin.rpc("ober_claim_delivery_webhook_batch", { p_limit: 25 });
  if (error) {
    console.error("Unable to claim webhook outbox batch", error.message);
    return new Response("Unable to claim webhook batch", { status: 500 });
  }

  let sent = 0;
  let failed = 0;
  for (const item of batch ?? []) {
    try {
      const target = new URL(String(item.partner_webhook_url ?? ""));
      if (target.protocol !== "https:" || target.hostname !== "uozukxwezkqpfhjlzwjz.supabase.co" ||
          target.pathname !== "/functions/v1/ober-delivery-webhook") {
        throw new Error("Partner webhook URL is not an approved WhatsShop endpoint");
      }
      const timestamp = String(Math.floor(Date.now() / 1000));
      const payload = JSON.stringify({ ...item.payload, event_id: item.event_id });
      const signature = await hmac(signingSecret, timestamp + "." + payload);
      const response = await fetch(target.toString(), {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-ober-timestamp": timestamp, "x-ober-signature": signature },
        body: payload,
        signal: AbortSignal.timeout(10000),
      });
      if (!response.ok) throw new Error("Partner webhook returned HTTP " + response.status);
      const { error: finishError } = await admin.rpc("ober_finish_delivery_webhook", { p_id: item.id, p_success: true, p_error: null });
      if (finishError) throw new Error("Unable to mark webhook sent: " + finishError.message);
      sent++;
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unknown webhook delivery error";
      const { error: finishError } = await admin.rpc("ober_finish_delivery_webhook", { p_id: item.id, p_success: false, p_error: message });
      if (finishError) console.error("Unable to schedule webhook retry", finishError.message);
      console.error("Partner webhook delivery failed", item.event_id, message);
      failed++;
    }
  }
  return new Response(JSON.stringify({ claimed: batch?.length ?? 0, sent, failed }), {
    headers: { "Content-Type": "application/json" },
  });
});
