import { useCallback, useEffect, useState } from "react";
import type { OberSession } from "../lib/auth";
import { getCurrentSession } from "../lib/auth";
import { loadOberCorporateInvitations, respondToOberCorporateInvitation, type OberCorporateInvitation } from "../lib/ober-corporate-invitations";

export function OberCorporateDriverInvitations({ session }: { session: OberSession }) {
  const [invitations, setInvitations] = useState<OberCorporateInvitation[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const [failed, setFailed] = useState(false);

  const refresh = useCallback(async () => {
    setLoading(true);
    setFailed(false);
    try {
      const current = await getCurrentSession();
      const activeSession = current?.user.id === session.user.id ? current : session;
      setInvitations(await loadOberCorporateInvitations(activeSession));
    } catch (error) {
      setFailed(true);
      setNotice(error instanceof Error ? error.message : "No se pudieron cargar las invitaciones.");
    } finally {
      setLoading(false);
    }
  }, [session]);

  useEffect(() => { void refresh(); }, [refresh]);

  async function respond(invitation: OberCorporateInvitation, decision: "accept" | "reject") {
    if (busyId) return;
    setBusyId(invitation.membership_id);
    setNotice("");
    try {
      const current = await getCurrentSession();
      const activeSession = current?.user.id === session.user.id ? current : session;
      await respondToOberCorporateInvitation(activeSession, invitation.membership_id, decision);
      setNotice(decision === "accept" ? `Ya perteneces a la flota de ${invitation.company_name}.` : `Rechazaste la invitación de ${invitation.company_name}.`);
      await refresh();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "No se pudo responder la invitación.");
    } finally {
      setBusyId(null);
    }
  }

  if (!loading && invitations.length === 0 && !failed && !notice) return null;
  if (!loading && invitations.length === 0 && !failed && notice) return <section className="ober-admin-card" role="status" style={{ margin: "16px auto", width: "min(100% - 32px, 960px)" }}><p>{notice}</p></section>;

  return <section className="ober-admin-card" aria-labelledby="ober-corporate-invitations-title" style={{ margin: "16px auto", width: "min(100% - 32px, 960px)" }}>
    <div className="ober-admin-card-head"><div><span className="ober-admin-kicker">OBER CORPORATIVO</span><h2 id="ober-corporate-invitations-title">Invitaciones de empresa</h2></div><button type="button" className="sign-in" onClick={() => void refresh()} disabled={loading}>{loading ? "Actualizando…" : "Actualizar"}</button></div>
    {loading && invitations.length === 0 ? <p role="status">Buscando invitaciones pendientes…</p> : failed ? <p role="alert">{notice}</p> : invitations.length === 0 ? <p role="status">No tienes invitaciones pendientes.</p> : <div style={{ display: "grid", gap: 12 }}>
      {invitations.map((invitation) => <article key={invitation.membership_id} style={{ border: "1px solid var(--border, #475569)", borderRadius: 12, padding: 14 }}>
        <h3 style={{ margin: "0 0 6px" }}>{invitation.company_name}</h3>
        <p style={{ margin: "0 0 12px" }}>País: {invitation.country_code} · Invitación recibida: {new Date(invitation.invited_at).toLocaleDateString("es-NI")}</p>
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
          <button type="button" className="main-cta" disabled={busyId !== null} onClick={() => void respond(invitation, "accept")}>{busyId === invitation.membership_id ? "Procesando…" : "Aceptar invitación"}</button>
          <button type="button" className="sign-in" disabled={busyId !== null} onClick={() => void respond(invitation, "reject")}>Rechazar</button>
        </div>
      </article>)}
    </div>}
    {notice && !failed && <p role="status" aria-live="polite">{notice}</p>}
  </section>;
}
