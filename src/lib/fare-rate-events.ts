import { supabaseConfig } from "./auth";

/** Public Realtime broadcast topic that announces fare rate card changes (scope only, never prices). */
export const FARE_RATE_TOPIC = "ober-fare-rates";
export const FARE_RATE_EVENT = "fare_rate_changed";

/** Phoenix channel join frame. Both ref and join_ref are mandatory for phx_join. */
export function fareRateJoinMessage(joinRef: string) {
  return {
    topic: "realtime:" + FARE_RATE_TOPIC,
    event: "phx_join",
    payload: { config: { broadcast: { ack: false, self: false }, private: false } },
    ref: joinRef,
    join_ref: joinRef,
  };
}

export type FareRateChange = {
  country_code: string;
  city_id: string | null;
  service_code: string;
  currency_code: string;
};

export type OpenQuoteScope = {
  countryCode: string;
  cityId: string | null;
  serviceCode: string;
  currencyCode: string;
};

/**
 * A change matters to an open quote when country, service and currency match and the
 * changed row is the country card (applies to every city) or the passenger's own city card.
 */
export function fareChangeAffectsQuote(change: FareRateChange, scope: OpenQuoteScope): boolean {
  const up = (v: string | null | undefined) => String(v ?? "").trim().toUpperCase();
  if (up(change.country_code) !== up(scope.countryCode)) return false;
  if (String(change.service_code) !== String(scope.serviceCode)) return false;
  if (up(change.currency_code) !== up(scope.currencyCode)) return false;
  return change.city_id == null || (scope.cityId != null && change.city_id === scope.cityId);
}

export function parseFareRateChange(payload: unknown): FareRateChange | null {
  if (!payload || typeof payload !== "object") return null;
  const p = payload as Record<string, unknown>;
  const country = p["country_code"], service = p["service_code"], currency = p["currency_code"], city = p["city_id"];
  if (typeof country !== "string" || typeof service !== "string" || typeof currency !== "string") return null;
  return { country_code: country, service_code: service, currency_code: currency, city_id: typeof city === "string" && city ? city : null };
}

/** Announce a saved rate card so other admins and open passenger quotes refresh. */
export async function announceFareRateChange(accessToken: string, change: FareRateChange): Promise<void> {
  const { url, key } = supabaseConfig();
  await fetch(url + "/realtime/v1/api/broadcast", {
    method: "POST",
    headers: { apikey: key, Authorization: "Bearer " + accessToken, "Content-Type": "application/json" },
    body: JSON.stringify({ messages: [{ topic: FARE_RATE_TOPIC, event: FARE_RATE_EVENT, payload: change, private: false }] }),
  }).catch(() => undefined);
}

/**
 * Subscribe to fare rate changes over the Supabase Realtime websocket. Reconnects with backoff
 * and returns a cleanup that closes the channel and all timers.
 */
export function subscribeFareRateChanges(onChange: (change: FareRateChange) => void): () => void {
  if (typeof window === "undefined" || typeof WebSocket === "undefined") return () => undefined;
  let socket: WebSocket | null = null;
  let stopped = false;
  let heartbeat: number | undefined;
  let reconnect: number | undefined;
  let delay = 1000;
  let ref = 1;
  let joinRef = "";
  const connect = () => {
    if (stopped) return;
    try {
      const { url, key } = supabaseConfig();
      socket = new WebSocket(url.replace(/^http/, "ws") + "/realtime/v1/websocket?apikey=" + encodeURIComponent(key) + "&vsn=1.0.0");
    } catch { return; }
    socket.onopen = () => {
      joinRef = String(ref++);
      // Phoenix Channels requires join_ref on phx_join; without it the server rejects the subscription.
      socket?.send(JSON.stringify(fareRateJoinMessage(joinRef)));
      heartbeat = window.setInterval(() => {
        if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ topic: "phoenix", event: "heartbeat", payload: {}, ref: String(ref++) }));
      }, 25000);
      delay = 1000;
    };
    socket.onmessage = (message) => {
      try {
        const event = JSON.parse(String(message.data));
        if (event.event === "phx_reply" && event.payload?.status === "error") {
          // A rejected join is not a live subscription. Close so the existing backoff reconnects.
          socket?.close(4001, "Realtime channel join rejected");
          return;
        }
        if (event.event === "phx_error" || event.event === "phx_close") {
          socket?.close(4002, "Realtime channel closed");
          return;
        }
        if (event.event === "broadcast" && event.payload?.event === FARE_RATE_EVENT) {
          const change = parseFareRateChange(event.payload?.payload);
          if (change) onChange(change);
        }
      } catch { /* ignore malformed frames */ }
    };
    socket.onclose = () => {
      if (heartbeat !== undefined) window.clearInterval(heartbeat);
      heartbeat = undefined;
      if (stopped) return;
      reconnect = window.setTimeout(connect, delay);
      delay = Math.min(delay * 2, 30000);
    };
  };
  connect();
  return () => {
    stopped = true;
    if (heartbeat !== undefined) window.clearInterval(heartbeat);
    if (reconnect !== undefined) window.clearTimeout(reconnect);
    socket?.close(1000, "unmount");
    socket = null;
  };
}
