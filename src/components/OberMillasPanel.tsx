import { useCallback, useEffect, useState } from "react";
import type { OberSession } from "../lib/auth";
import { supabaseConfig } from "../lib/auth";

type MillasAccount = {
  enabled: boolean;
  earning_enabled?: boolean;
  referrals_enabled?: boolean;
  redemption_enabled?: boolean;
  country_code: string;
  currency_code: string | null;
  balance: number;
  earned: number;
  referral_code: string | null;
  referred_count: number;
  units_per_currency?: number;
  miles_per_currency_value?: number;
  recent_activity?: { id:string; entry_type:string; miles:number; currency_code:string|null; description:string; created_at:string }[];
};

export function OberMillasPanel({ session }: { session: OberSession }) {
  const [account, setAccount] = useState<MillasAccount | null>(null);
  const [loading, setLoading] = useState(true);
  const [referralCode, setReferralCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    const { url, key } = supabaseConfig();
    const response = await fetch(url + "/rest/v1/rpc/ober_millas_get_account", {
      method: "POST",
      headers: { apikey: key, Authorization: "Bearer " + session.access_token, "Content-Type": "application/json" },
      body: "{}",
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.message || "No se pudo cargar Ober Millas.");
    setAccount(body as MillasAccount);
  }, [session.access_token]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    void load().catch((error) => { if (active) setNotice(error instanceof Error ? error.message : "No se pudo cargar Ober Millas."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [load]);

  async function applyReferral() {
    if (!referralCode.trim() || busy) return;
    setBusy(true); setNotice("");
    try {
      const { url, key } = supabaseConfig();
      const response = await fetch(url + "/rest/v1/rpc/ober_millas_apply_referral", {
        method: "POST",
        headers: { apikey: key, Authorization: "Bearer " + session.access_token, "Content-Type": "application/json" },
        body: JSON.stringify({ p_referral_code: referralCode.trim() }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.message || "No se pudo aplicar el código.");
      setReferralCode("");
      setNotice("Código de referido vinculado correctamente.");
      await load();
    } catch (error) { setNotice(error instanceof Error ? error.message : "No se pudo aplicar el código."); }
    finally { setBusy(false); }
  }

  async function copyCode() {
    if (!account?.referral_code) return;
    try { await navigator.clipboard.writeText(account.referral_code); setNotice("Código copiado."); }
    catch { setNotice("Tu código es " + account.referral_code); }
  }

  const fmt = (n: number) => new Intl.NumberFormat("es-NI", { maximumFractionDigits: 4 }).format(Number(n) || 0);
  if (loading) return <section style={{ marginTop: 18, padding: 16, borderRadius: 14, background: "#142334" }}>Cargando Ober Millas…</section>;
  if (!account?.enabled) return <section style={{ marginTop: 18, padding: 16, borderRadius: 14, background: "#142334" }}><strong>Ober Millas</strong><p style={{ marginBottom: 0, color: "#b9c4d0" }}>El programa todavía no está activo en tu país.</p></section>;

  return <section style={{ marginTop: 18, padding: 16, borderRadius: 14, background: "linear-gradient(135deg,#173d2b,#142334)", border: "1px solid rgba(111,210,145,.3)" }}>
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12 }}>
      <div><span style={{ color: "#a8ddb8", fontSize: 11, fontWeight: 800, letterSpacing: 1 }}>PROGRAMA DE FIDELIDAD</span><h3 style={{ margin: "5px 0 0", color: "white" }}>Ober Millas</h3></div>
      <span aria-hidden="true" style={{ fontSize: 28 }}>✦</span>
    </div>
    <div style={{ marginTop: 14, padding: 14, background: "rgba(0,0,0,.2)", borderRadius: 12 }}>
      <div style={{ color: "#c5d8cd", fontSize: 12 }}>Tu saldo disponible</div>
      <div style={{ color: "white", fontSize: 30, fontWeight: 800 }}>{fmt(account.balance)} <small style={{ fontSize: 13, fontWeight: 600 }}>millas</small></div>
      <div style={{ color: "#c5d8cd", fontSize: 12, marginTop: 4 }}>Acumuladas: {fmt(account.earned)} · Invitados: {account.referred_count}</div>
    </div>
    {account.referrals_enabled && <div style={{ marginTop: 14 }}>
      <strong style={{ color: "white", fontSize: 14 }}>Invita amigos y gana millas</strong>
      <p style={{ color: "#c5d8cd", fontSize: 12, margin: "5px 0 9px" }}>Comparte tu código. Recibirás el porcentaje configurado de las millas que tus invitados generen en sus viajes.</p>
      <div style={{ display: "flex", gap: 8 }}>
        <code style={{ flex: 1, padding: 10, borderRadius: 8, background: "#0b1722", color: "#b8efc6", fontSize: 15 }}>{account.referral_code}</code>
        <button type="button" onClick={() => void copyCode()} style={{ border: 0, borderRadius: 8, padding: "0 13px", background: "#8bd69d", color: "#102117", fontWeight: 800 }}>Copiar</button>
      </div>
      <div style={{ display: "grid", gap: 7, marginTop: 12 }}>
        <label htmlFor="ober-millas-referral" style={{ color: "#dce9e0", fontSize: 12 }}>¿Tienes un código de invitación?</label>
        <div style={{ display: "flex", gap: 8 }}>
          <input id="ober-millas-referral" value={referralCode} onChange={(e) => setReferralCode(e.target.value)} placeholder="OM-XXXXXXXXXX" maxLength={20} style={{ minWidth: 0, flex: 1, padding: 10, borderRadius: 8, border: "1px solid #526575", background: "#0b1722", color: "white" }} />
          <button type="button" disabled={busy || !referralCode.trim()} onClick={() => void applyReferral()} style={{ border: 0, borderRadius: 8, padding: "0 12px", background: "#8bd69d", color: "#102117", fontWeight: 800 }}>{busy ? "…" : "Aplicar"}</button>
        </div>
      </div>
    </div>}
    {account.redemption_enabled && <p style={{ color: "#c5d8cd", fontSize: 12, marginBottom: 0 }}>El pago con millas está habilitado.</p>}
    {!account.redemption_enabled && <p style={{ color: "#c5d8cd", fontSize: 12, marginBottom: 0 }}>El pago de viajes con millas aún no está habilitado en este país.</p>}
    <div style={{ marginTop: 15 }}>
      <strong style={{ color: "white", fontSize: 14 }}>Actividad reciente</strong>
      {(account.recent_activity ?? []).length === 0
        ? <p style={{ color: "#c5d8cd", fontSize: 12 }}>Todavía no tienes movimientos de millas.</p>
        : <ul style={{ listStyle: "none", padding: 0, margin: "8px 0 0", display: "grid", gap: 8 }}>
            {(account.recent_activity ?? []).map(item => <li key={item.id} style={{ display: "flex", justifyContent: "space-between", gap: 10, borderTop: "1px solid rgba(255,255,255,.12)", paddingTop: 8 }}>
              <span style={{ color: "#dce9e0", fontSize: 12 }}>{item.description}<small style={{ display: "block", color: "#a9bdb0" }}>{new Date(item.created_at).toLocaleDateString("es-NI")}</small></span>
              <b style={{ color: item.miles < 0 ? "#ffd1a8" : "#b8efc6", whiteSpace: "nowrap", fontSize: 13 }}>{item.miles > 0 ? "+" : ""}{fmt(item.miles)} mi</b>
            </li>)}
          </ul>}
    </div>
    {notice && <p role="status" style={{ color: "#b8efc6", fontSize: 12, marginBottom: 0 }}>{notice}</p>}
  </section>;
}
