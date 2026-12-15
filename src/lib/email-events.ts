import { useEffect, useRef } from "react";
import type { OberSession } from "./auth";
import { sendAdminDecisionEmail, sendDriverOfferEmail, sendRideStatusEmail } from "./email-templates/email.functions";
import { adminDecisionFromRpc } from "./email-templates/event-rules";

// Browser side of Ober's automatic emails. It only reports "this ride / offer /
// review changed"; the server re-reads the saved state and decides the email.
// Failures never interrupt the trip or the admin action.

type RideLike = { id: string; status: string } | null | undefined;

/** Passenger: one email per ride status (requested, accepted, arriving, started, completed, cancelled). */
export function useRideStatusEmails(session: OberSession | null, ride: RideLike, enabled = true): void {
  const tokenRef = useRef("");
  tokenRef.current = session?.access_token ?? "";
  const lastRideId = useRef<string | null>(null);
  const reported = useRef(new Set<string>());
  const userId = session?.user.id ?? "";
  const rideId = ride?.id ?? "";
  const status = ride?.status ?? "";

  useEffect(() => {
    if (!userId || !enabled) { lastRideId.current = null; return; }
    const report = (id: string, state: string) => {
      const key = id + ":" + state;
      if (reported.current.has(key) || !tokenRef.current) return;
      reported.current.add(key);
      void sendRideStatusEmail({ data: { accessToken: tokenRef.current, id } }).catch(() => { reported.current.delete(key); });
    };
    if (rideId) {
      lastRideId.current = rideId;
      report(rideId, status);
    } else if (lastRideId.current) {
      // The ride left the active list: the server reads whether it was completed or cancelled.
      report(lastRideId.current, "ended");
      lastRideId.current = null;
    }
  }, [userId, enabled, rideId, status]);
}

/** Driver: one email per ride newly offered to them. */
export function useDriverOfferEmails(session: OberSession | null, rideIds: string[]): void {
  const tokenRef = useRef("");
  tokenRef.current = session?.access_token ?? "";
  const reported = useRef(new Set<string>());
  const userId = session?.user.id ?? "";
  const idsKey = rideIds.join(",");

  useEffect(() => {
    if (!userId || !idsKey) return;
    for (const id of idsKey.split(",")) {
      const key = userId + ":" + id;
      if (reported.current.has(key) || !tokenRef.current) continue;
      reported.current.add(key);
      void sendDriverOfferEmail({ data: { accessToken: tokenRef.current, id } }).catch(() => { reported.current.delete(key); });
    }
  }, [userId, idsKey]);
}

/** Administrator: call after a review RPC succeeded; other RPCs are ignored. */
export function notifyAdminDecision(session: OberSession | null, rpcName: string, body: Record<string, unknown>): void {
  const decision = session ? adminDecisionFromRpc(rpcName, body) : null;
  if (!session || !decision) return;
  void sendAdminDecisionEmail({ data: { accessToken: session.access_token, kind: decision.kind, id: decision.id } }).catch(() => { /* the review itself already succeeded */ });
}
