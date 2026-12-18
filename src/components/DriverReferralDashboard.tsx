import { useEffect, useState } from "react";
import { supabaseConfig, type OberSession } from "../lib/auth";

type ReferralRow = {
  id: string;
  referred_user_id: string;
  completed_trips: number;
  reward_status: "pending" | "paid";
  reward_amount_minor: number;
  currency_code: string;
  rewarded_at: string | null;
  created_at: string;
};

export function DriverReferralDashboard({ session }: { session: OberSession | null }) {
  const [referralCode, setReferralCode] = useState("");
  const [countryCode, setCountryCode] = useState("");
  const [referrals, setReferrals] = useState<ReferralRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");

  useEffect(() => {
    if (!session) { setLoading(false); return; }
    let active = true;
    const load = async () => {
      const { url, key } = supabaseConfig();
      const headers = { apikey: key, Authorization: `Bearer ${session.access_token}` };
      const [profileResponse, referralsResponse] = await Promise.all([
        fetch(`${url}/rest/v1/driver_profiles?select=referral_code,country_code&user_id=eq.${session.user.id}`, { headers, cache: "no-store" }),
        fetch(`${url}/rest/v1/driver_referrals?select=id,referred_user_id,completed_trips,reward_status,reward_amount_minor,currency_code,rewarded_at,created_at&sponsor_user_id=eq.${session.user.id}&order=created_at.desc`, { headers, cache: "no-store" }),
      ]);
      if (!profileResponse.ok || !referralsResponse.ok) throw new Error("No se pudo cargar el programa de referidos.");
      const [profiles, rows] = await Promise.all([profileResponse.json(), referralsResponse.json()]);
      if (!active) return;
      setReferralCode(String(profiles?.[0]?.referral_code || ""));
      setCountryCode(String(profiles?.[0]?.country_code || ""));
      setReferrals(Array.isArray(rows) ? rows : []);
    };
    void load().catch(error => {
      if (active) setNotice(error instanceof Error ? error.message : "No se pudo cargar el programa de referidos.");
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [session?.access_token, session?.user.id]);

  const referralLink = referralCode ? `https://oberr.app/chofer?ref=${encodeURIComponent(referralCode)}` : "";
  const paid = referrals.filter(row => row.reward_status === "paid");
  const pending = referrals.filter(row => row.reward_status === "pending");
  const totalEarned = paid.reduce((sum, row) => sum + Number(row.reward_amount_minor || 10000), 0) / 100;

  async function shareReferralLink() {
    if (!referralLink || busy) return;
    setBusy(true);
    setNotice("");
    try {
      if (typeof navigator.share === "function") {
        await navigator.share({
          title: "Invitación para conducir con Ober",
          text: "Regístrate como conductor de Ober usando mi enlace. Cuando completes tu aprobación y tus primeros cinco viajes, recibiré un bono de referido.",
          url: referralLink,
        });
        setNotice("Enlace de referido compartido.");
      } else {
        await navigator.clipboard.writeText(referralLink);
        setNotice("Enlace copiado. Compártelo con otros conductores.");
      }
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") return;
      setNotice("No se pudo compartir automáticamente. Copia el enlace que aparece arriba.");
    } finally {
      setBusy(false);
    }
  }

  return <section style={{display:"grid",gap:13,color:"#e5edf6"}}>
    <header>
      <span style={{fontSize:12,fontWeight:800,letterSpacing:1,color:"#86efac"}}>PROGRAMA DE REFERIDOS OBER</span>
      <h2 style={{margin:"6px 0"}}>Invita conductores y gana C$100</h2>
      <p style={{color:"#aab9c8",lineHeight:1.5,marginTop:0}}>Comparte tu enlace personal. Recibirás C$100 cuando el conductor referido esté completamente aprobado y complete sus primeros cinco viajes.</p>
    </header>
    {countryCode !== "NI" ? <article style={{padding:14,border:"1px solid #334155",borderRadius:12}}>El bono de C$100 por referido está habilitado actualmente para conductores registrados en Nicaragua.</article> : <>
      <article style={{padding:14,border:"1px solid #16a34a",background:"#14532d22",borderRadius:12}}>
        <small style={{color:"#aab9c8"}}>Tu enlace personal</small>
        <p style={{wordBreak:"break-all",fontWeight:800,margin:"8px 0 12px"}}>{referralLink || "Generando tu enlace…"}</p>
        <button type="button" className="main-cta" disabled={!referralLink || busy} onClick={()=>void shareReferralLink()}>{busy?"Preparando…":"Compartir mi enlace"}</button>
        <small style={{display:"block",marginTop:9,color:"#aab9c8"}}>Tu código: {referralCode || "—"} · El registro debe realizarse desde este enlace.</small>
      </article>
      <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(130px,1fr))",gap:9}}>
        <article style={{padding:13,border:"1px solid #334155",borderRadius:10}}><small>Conductores referidos</small><h2>{referrals.length}</h2></article>
        <article style={{padding:13,border:"1px solid #334155",borderRadius:10}}><small>Bonos pendientes</small><h2>{pending.length}</h2></article>
        <article style={{padding:13,border:"1px solid #334155",borderRadius:10}}><small>Bonos pagados</small><h2>{paid.length}</h2></article>
        <article style={{padding:13,border:"1px solid #334155",borderRadius:10}}><small>Total ganado</small><h2>C${totalEarned.toLocaleString("es-NI")}</h2></article>
      </div>
      <h3>Mis conductores referidos</h3>
      {loading ? <p>Cargando referidos…</p> : referrals.length === 0 ? <p style={{color:"#aab9c8"}}>Todavía no tienes conductores referidos. Comparte tu enlace para comenzar.</p> : referrals.map(row=><article key={row.id} style={{padding:13,border:"1px solid #334155",borderRadius:10}}>
        <b>Conductor referido · {row.referred_user_id.slice(0,8)}</b>
        <div style={{height:7,background:"#26384b",borderRadius:99,overflow:"hidden",margin:"10px 0 7px"}}><div style={{height:"100%",width:`${Math.min(100,Number(row.completed_trips)*20)}%`,background:"#22c55e"}} /></div>
        <p style={{margin:"4px 0"}}>{row.completed_trips} de 5 viajes completados</p>
        <b style={{color:row.reward_status==="paid"?"#86efac":"#fbbf24"}}>{row.reward_status==="paid"?"C$100 acreditados":"Bono de C$100 en progreso"}</b>
        {row.rewarded_at && <small style={{display:"block",marginTop:5,color:"#aab9c8"}}>Acreditado: {new Date(row.rewarded_at).toLocaleString("es-NI")}</small>}
      </article>)}
    </>}
    {notice && <p className="inline-notice" role="status">{notice}</p>}
  </section>;
}
