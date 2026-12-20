import { useCallback, useEffect, useState } from "react";
import type { OberSession } from "../lib/auth";
import { supabaseConfig } from "../lib/auth";

type Setting = {
  country_code: string; currency_code: string; is_program_enabled: boolean; is_earning_enabled: boolean;
  is_referrals_enabled: boolean; is_redemption_enabled: boolean; units_per_currency: number;
  miles_per_currency_value: number; referral_reward_percent: number; updated_at: string | null;
};

export function OberMillasAdmin({ session }: { session: OberSession }) {
  const [rows,setRows]=useState<Setting[]>([]);
  const [countries,setCountries]=useState<{code:string;name:string;default_currency_code:string}[]>([]);
  const [selected,setSelected]=useState("NI");
  const [draft,setDraft]=useState<Setting|null>(null);
  const [loading,setLoading]=useState(true);
  const [busy,setBusy]=useState(false);
  const [notice,setNotice]=useState("");

  const load=useCallback(async()=>{
    const {url,key}=supabaseConfig();
    const headers={apikey:key,Authorization:"Bearer "+session.access_token};
    const [a,b]=await Promise.all([
      fetch(url+"/rest/v1/ober_millas_country_settings?select=*&order=country_code.asc",{headers}),
      fetch(url+"/rest/v1/countries?select=code,name,default_currency_code&is_enabled=eq.true&order=name.asc",{headers})
    ]);
    const settings=await a.json().catch(()=>[]);
    const market=await b.json().catch(()=>[]);
    if(!a.ok||!b.ok) throw new Error("No se pudo cargar la configuración de Ober Millas.");
    setRows(settings as Setting[]);setCountries(market);
    const selectedCountry=market.find((x:{code:string;default_currency_code:string})=>x.code===selected);
    const selectedSetting=(settings as Setting[]).find(x=>x.country_code===selected)??null;
    const localCurrency=selectedCountry?.default_currency_code||selectedSetting?.currency_code||"USD";
    setDraft(selectedSetting
      ? {...selectedSetting,currency_code:localCurrency}
      : {country_code:selected,currency_code:localCurrency,is_program_enabled:false,is_earning_enabled:false,is_referrals_enabled:false,is_redemption_enabled:false,units_per_currency:0.001,miles_per_currency_value:10,referral_reward_percent:5,updated_at:null});
  },[session.access_token,selected]);

  useEffect(()=>{let active=true;setLoading(true);void load().catch(e=>{if(active)setNotice(e.message||"Error al cargar.");}).finally(()=>{if(active)setLoading(false);});return()=>{active=false;}},[load]);

  function choose(code:string){
    setSelected(code);
    const found=rows.find(x=>x.country_code===code);
    const localCurrency=countries.find(x=>x.code===code)?.default_currency_code||found?.currency_code||"USD";
    setDraft(found
      ? {...found,currency_code:localCurrency}
      : {country_code:code,currency_code:localCurrency,is_program_enabled:false,is_earning_enabled:false,is_referrals_enabled:false,is_redemption_enabled:false,units_per_currency:0.001,miles_per_currency_value:10,referral_reward_percent:5,updated_at:null});
  }

  async function save(){
    if(!draft||busy)return;setBusy(true);setNotice("");
    try{
      const {url,key}=supabaseConfig();
      const response=await fetch(url+"/rest/v1/rpc/ober_millas_admin_update_country",{
        method:"POST",headers:{apikey:key,Authorization:"Bearer "+session.access_token,"Content-Type":"application/json"},
        body:JSON.stringify({
          p_country_code:draft.country_code,p_currency_code:draft.currency_code,
          p_program_enabled:draft.is_program_enabled,p_earning_enabled:draft.is_earning_enabled,
          p_referrals_enabled:draft.is_referrals_enabled,p_redemption_enabled:draft.is_redemption_enabled,
          p_units_per_currency:draft.units_per_currency,p_miles_per_currency_value:draft.miles_per_currency_value,
          p_referral_reward_percent:draft.referral_reward_percent
        })
      });
      const body=await response.json().catch(()=>({}));
      if(!response.ok)throw new Error(body.message||"No se pudo guardar.");
      setNotice("Configuración guardada.");await load();
    }catch(e){setNotice(e instanceof Error?e.message:"No se pudo guardar.");}
    finally{setBusy(false);}
  }

  const toggle=(key:keyof Setting,label:string,description:string)=><label style={{display:"flex",alignItems:"center",justifyContent:"space-between",gap:14,padding:"13px 0",borderBottom:"1px solid #273746",color:"#f5f7fa"}}>
    <span><b style={{display:"block",fontSize:14}}>{label}</b><small style={{color:"#b9c4d0"}}>{description}</small></span>
    <input type="checkbox" checked={Boolean(draft?.[key])} onChange={e=>setDraft(d=>d?{...d,[key]:e.target.checked}:d)} />
  </label>;

  if(loading)return <div className="ober-admin-empty">Cargando configuración de Ober Millas…</div>;
  return <div style={{display:"grid",gap:16}}>
    <div className="ober-admin-section-intro"><h2>Ober Millas · Fidelización de pasajeros</h2><p>Configura acumulación y referidos por país. La redención se mantiene desactivada hasta desplegar la reserva y liquidación completa con aceptación del conductor.</p></div>
    <article className="ober-admin-card" style={{padding:18}}>
      <label style={{display:"grid",gap:7,maxWidth:420}}>País
        <select value={selected} onChange={e=>choose(e.target.value)} style={{padding:11,borderRadius:9,background:"#101b27",color:"white",border:"1px solid #425264"}}>
          {countries.map(c=><option key={c.code} value={c.code}>{c.name} ({c.code})</option>)}
        </select>
      </label>
      {draft&&<>
        <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(210px,1fr))",gap:12,marginTop:18}}>
          <label style={{display:"grid",gap:6}}>Moneda local del país <input value={draft.currency_code} readOnly aria-readonly="true" title="Se determina automáticamente según la moneda oficial del país seleccionado." /></label>
          <label style={{display:"grid",gap:6}}>Millas por unidad de moneda <input type="number" min="0.00000001" step="0.00000001" value={draft.units_per_currency} onChange={e=>setDraft(d=>d?{...d,units_per_currency:Number(e.target.value)}:d)} /></label>
          <label style={{display:"grid",gap:6}}>Valor de millas por unidad monetaria <input type="number" min="0.00000001" step="0.00000001" value={draft.miles_per_currency_value} onChange={e=>setDraft(d=>d?{...d,miles_per_currency_value:Number(e.target.value)}:d)} /></label>
          <label style={{display:"grid",gap:6}}>Recompensa de referidos (%) <input type="number" min="0" max="100" step="0.01" value={draft.referral_reward_percent} onChange={e=>setDraft(d=>d?{...d,referral_reward_percent:Number(e.target.value)}:d)} /></label>
        </div>
        <div style={{marginTop:14}}>
          {toggle("is_program_enabled","Programa activo","Interruptor general del programa.")}
          {toggle("is_earning_enabled","Acumulación de millas","Acreditar millas por viajes completados.")}
          {toggle("is_referrals_enabled","Referidos de pasajeros","Recompensar al referente con el porcentaje configurado.")}
          {toggle("is_redemption_enabled","Pago con millas","Bloqueado temporalmente: falta completar la reserva, devolución automática y liquidación verificable al conductor.")}
        </div>
        {draft.country_code==="NI"&&<p className="ober-admin-muted">Valor inicial Nicaragua: 0.001 millas por C$1 (1 milla por C$1,000), 10 C$ de valor por cada 100 millas y 5 % de recompensa al referente.</p>}
        <button className="ober-admin-primary" disabled={busy} onClick={()=>void save()}>{busy?"Guardando…":"Guardar configuración"}</button>
      </>}
      {notice&&<p role="status" className="ober-admin-muted">{notice}</p>}
    </article>
  </div>;
}
