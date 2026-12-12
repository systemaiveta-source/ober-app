import { useState, type CSSProperties } from "react";

type Row = Record<string, any>;
type Props = { wallets: Row[]; ledger: Row[]; rides: Row[]; profiles: Row[]; accounts: Row[]; drivers: Row[]; commissionRates: Row[]; countries: Row[] };

const walletMoney = (value: number, currency = "NIO") => {
  const exponent = currency === "USDT" ? 6 : 2;
  const divisor = 10 ** exponent;
  try { return new Intl.NumberFormat("es-NI", { style: "currency", currency, minimumFractionDigits: exponent, maximumFractionDigits: exponent }).format((Number(value) || 0) / divisor); }
  catch { return `${((Number(value) || 0) / divisor).toFixed(exponent)} ${currency}`; }
};
const fareMoney = (value: number, currency = "NIO", exponent = 0) => {
  const places = Math.max(0, Math.min(4, Number(exponent) || 0));
  const amount = (Number(value) || 0) / Math.pow(10, places);
  try { return new Intl.NumberFormat("es-NI", { style: "currency", currency, minimumFractionDigits: places, maximumFractionDigits: places }).format(amount); }
  catch { return `${amount.toFixed(places)} ${currency}`; }
};
const date = (value?: string) => value ? new Date(value).toLocaleString("es-NI", { dateStyle: "medium", timeStyle: "short" }) : "—";
const serviceName: Record<string, string> = { taxi: "Taxi", moto_taxi: "Mototaxi", delivery: "Entrega", package: "Envío" };
const card: CSSProperties = { background: "var(--ober-card, #102235)", border: "1px solid var(--ober-border, #29445c)", borderRadius: 14, padding: 16, minWidth: 0 };
const muted: CSSProperties = { color: "var(--ober-muted, #91a5b8)", fontSize: 12 };

export function AdminFinanceDashboard({ wallets, ledger, rides, profiles, accounts, drivers, commissionRates, countries }: Props) {
  const [selectedCountry, setSelectedCountry] = useState("NI");
  const name = (id?: string) => profiles.find(p => p["id"] === id)?.["display_name"] || accounts.find(p => p["id"] === id)?.["display_name"] || accounts.find(p => p["id"] === id)?.["email"] || (id ? id.slice(0, 8) + "…" : "Sin asignar");
  const profileCountry = (id?: string) => drivers.find(p => p["user_id"] === id)?.["country_code"] || profiles.find(p => p["id"] === id)?.["country_code"] || accounts.find(p => p["id"] === id)?.["country_code"] || "";
  const rideCountry = new Map(rides.map(r => [r["id"], r["country_code"]]));
  const countryRides = rides.filter(r => r["country_code"] === selectedCountry);
  const countryWallets = wallets.filter(w => profileCountry(w["driver_user_id"]) === selectedCountry);
  const countryLedger = ledger.filter(x => (x["ride_id"] && rideCountry.get(x["ride_id"])) ? rideCountry.get(x["ride_id"]) === selectedCountry : profileCountry(x["driver_user_id"]) === selectedCountry);
  const isCommissionMovement = (x: Row) => x["type"] === "commission" || (x["type"] === "adjustment" && String(x["description"] || "").toLowerCase().includes("comisión"));
  const commissionRows = countryLedger.filter(x => isCommissionMovement(x) && x["status"] === "posted");
  const commissionForRide = new Map<string, number>();
  for (const item of commissionRows) if (item["ride_id"]) commissionForRide.set(item["ride_id"], (commissionForRide.get(item["ride_id"]) || 0) + Number(item["amount_minor"] || 0));
  const completed = countryRides.filter(r => r["status"] === "completed");
  const countryCurrency = countries.find(x => x["code"] === selectedCountry)?.["default_currency_code"];
  const currencies = [...new Set([countryCurrency, ...countryWallets.map(w => w["currency_code"]), ...(countryWallets.some(w => Number(w["balance_usdt_micro"] ?? 0) !== 0) ? ["USDT"] : []), ...completed.map(r => r["currency_code"]), ...countryLedger.map(x => x["currency_code"])].filter(Boolean))];
  const currencySummary = (code: string) => ({ balance: code==="USDT" ? countryWallets.reduce((s,w)=>s+Number(w["balance_usdt_micro"]??0),0) : countryWallets.filter(w => w["currency_code"] === code).reduce((s,w)=>s+Number(w["balance_minor"]??0),0), commission: commissionRows.filter(x=>x["currency_code"]===code).reduce((s,x)=>s+Number(x["amount_minor"]||0),0), fare: completed.filter(r=>r["currency_code"]===code).reduce((s,r)=>s+Number(r["final_fare_minor"]??r["estimated_fare_minor"]??0),0), exponent: Number(completed.find(r=>r["currency_code"]===code)?.["currency_exponent"] ?? 0) });
  const commissionTotalLabel = currencies.map(code => code + " " + walletMoney(currencySummary(code).commission, code)).join(" · ") || "—";
  const walletTotalLabel = currencies.map(code => code + " " + walletMoney(currencySummary(code).balance, code)).join(" · ") || "—";
  const tripGrossLabel = currencies.map(code => code + " " + fareMoney(currencySummary(code).fare, code, currencySummary(code).exponent)).join(" · ") || "—";
  const topups = countryLedger.filter(x => x["type"] === "topup" && x["status"] === "posted");
  const commissionFor = (ride: Row) => commissionForRide.get(ride["id"]) || 0;
  const expectedCommission = (ride: Row) => { const rate=commissionRates.find(x=>x["country_code"]===ride["country_code"] && x["service_code"]===ride["service_code"] && x["is_active"]); if(!rate) return 0; const exponent=Number(ride["currency_exponent"]??0); const fareMajor=Number(ride["final_fare_minor"]??ride["estimated_fare_minor"]??0)/Math.pow(10,exponent); return Math.max(Number(rate["minimum_commission_minor"]||0)*100,Math.ceil(fareMajor*Number(rate["commission_bps"]||0)/10000*100)); };
  const expectedTotals = currencies.map(code=>code+" "+walletMoney(completed.filter(r=>r["currency_code"]===code).reduce((s,r)=>s+expectedCommission(r),0),code)).join(" · ") || "—";
  const uncollectedTotals = currencies.map(code=>{const expected=completed.filter(r=>r["currency_code"]===code).reduce((s,r)=>s+expectedCommission(r),0);const charged=commissionRows.filter(x=>x["currency_code"]===code).reduce((s,x)=>s+Number(x["amount_minor"]||0),0);return code+" "+walletMoney(Math.max(0,expected-charged),code);}).join(" · ") || "—";
  const countryName = countries.find(x => x["code"] === selectedCountry)?.["name"] || selectedCountry;
  const driverNet = (ride: Row) => Number(ride["final_fare_minor"] ?? ride["estimated_fare_minor"] ?? 0) - (commissionFor(ride) / 100) * Math.pow(10, Number(ride["currency_exponent"] ?? 0));
  const table: CSSProperties = { width: "100%", borderCollapse: "collapse", minWidth: 760, fontSize: 13 };
  const cell: CSSProperties = { padding: "11px 10px", borderBottom: "1px solid var(--ober-border, #29445c)", textAlign: "left", verticalAlign: "top" };
  return <section style={{ display: "grid", gap: 16, color: "var(--ober-text, #e5edf6)" }}>
    <div><h2 style={{ marginBottom: 5 }}>Control financiero · {countryName}</h2><p style={muted}>Libro contable independiente del país seleccionado. Viajes, comisiones, billeteras y recargas no se mezclan con otros mercados.</p><label style={{display:"grid",gap:6,maxWidth:360,marginTop:12}}>País del reporte<select value={selectedCountry} onChange={e=>setSelectedCountry(e.target.value)} style={{padding:11,borderRadius:9,background:"var(--ober-card, #102235)",color:"var(--ober-text, #e5edf6)",border:"1px solid var(--ober-border, #29445c)"}}>{countries.map(x=><option key={x["code"]} value={x["code"]}>{x["name"]} ({x["code"]})</option>)}</select></label></div>
    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(165px,1fr))", gap: 10 }}>
      <article style={card}><small style={muted}>Viajes completados</small><h2>{completed.length}</h2><small style={muted}>De {rides.length} viajes cargados</small></article>
      <article style={card}><small style={muted}>Monto bruto de viajes</small><h2>{tripGrossLabel}</h2><small style={muted}>Suma de tarifas finales</small></article>
      <article style={card}><small style={muted}>Comisión generada según tarifa</small><h2>{expectedTotals}</h2><small style={muted}>Cálculo de la comisión configurada</small></article>
      <article style={card}><small style={muted}>Comisiones debitadas</small><h2>{commissionTotalLabel}</h2><small style={muted}>Ingreso efectivamente descontado de billeteras</small></article>
      <article style={card}><small style={muted}>Diferencia por revisar</small><h2>{uncollectedTotals}</h2><small style={muted}>Comisión calculada menos lo debitado</small></article>
      <article style={card}><small style={muted}>Saldo disponible en billeteras</small><h2>{walletTotalLabel}</h2><small style={muted}>{countryWallets.length} billeteras activas o registradas</small></article>
      <article style={card}><small style={muted}>Recargas acreditadas</small><h2>{currencies.map(code=>code+" "+walletMoney(topups.filter(x=>x["currency_code"]===code).reduce((s,x)=>s+Number(x["amount_minor"]||0),0),code)).join(" · ") || "—"}</h2><small style={muted}>{topups.length} movimientos de recarga</small></article>
    </div>
    <p style={{...muted, padding:12, borderRadius:10, border:"1px solid #8b6a2c"}}>Los ajustes históricos de comisión se registran por viaje en el libro contable y ya están reflejados en el saldo de cada billetera. Un saldo negativo representa comisión pendiente de cubrir.</p>
    <article style={card}>
      <h3 style={{ marginTop: 0 }}>Saldo disponible por billetera</h3>
      <div style={{ overflowX: "auto" }}><table style={table}><thead><tr>{["Chofer","Moneda","Saldo disponible","Última actualización"].map(x=><th style={cell} key={x}>{x}</th>)}</tr></thead><tbody>
        {countryWallets.flatMap(w=>[{driver_user_id:w["driver_user_id"],currency_code:w["currency_code"],balance:Number(w["balance_minor"]||0),updated_at:w["updated_at"]},{driver_user_id:w["driver_user_id"],currency_code:"USDT",balance:Number(w["balance_usdt_micro"]||0),updated_at:w["updated_at"]}]).map(w=><tr key={w.driver_user_id + w.currency_code}><td style={cell}><b>{name(w.driver_user_id)}</b><small style={{display:"block",...muted}}>{w.driver_user_id}</small></td><td style={cell}>{w.currency_code}</td><td style={cell}><b>{walletMoney(w.balance, w.currency_code)}</b></td><td style={cell}>{date(w.updated_at)}</td></tr>)}
        {!wallets.length && <tr><td style={cell} colSpan={4}>No hay billeteras registradas.</td></tr>}
      </tbody></table></div>
    </article>
    <article style={card}>
      <h3 style={{ marginTop: 0 }}>Rentabilidad por viaje</h3>
      <p style={muted}>La ganancia de ober corresponde a la comisión efectivamente debitada. El neto del conductor es la tarifa del viaje menos esa comisión.</p>
      <div style={{ overflowX: "auto" }}><table style={table}><thead><tr>{["Fecha","Servicio / viaje","Chofer","Monto del viaje","Comisión calculada","Comisión debitada","Neto real del chofer","Estado"].map(x=><th style={cell} key={x}>{x}</th>)}</tr></thead><tbody>
        {countryRides.map(r=>{const exponent=Number(r["currency_exponent"] ?? 0), fare=Number(r["final_fare_minor"] ?? r["estimated_fare_minor"] ?? 0), fee=commissionFor(r);return <tr key={r["id"]}><td style={cell}>{date(r["completed_at"] || r["requested_at"])}</td><td style={cell}><b>{serviceName[r["service_code"]] || r["service_code"] || "Servicio"}</b><small style={{display:"block",...muted}}>{String(r["id"]).slice(0,8)} · {r["pickup_label"] || "—"} → {r["destination_label"] || "—"}</small></td><td style={cell}>{name(r["driver_user_id"])}</td><td style={cell}>{fareMoney(fare,r["currency_code"],exponent)}</td><td style={cell}>{r["status"]==="completed" ? walletMoney(expectedCommission(r),r["currency_code"]) : "—"}</td><td style={{...cell,color:"#4ade80",fontWeight:700}}>{r["status"]==="completed" ? walletMoney(fee,r["currency_code"]) : "—"}</td><td style={cell}>{r["status"]==="completed" ? fareMoney(driverNet(r),r["currency_code"],exponent) : "—"}</td><td style={cell}>{r["status"]}</td></tr>})}
        {!rides.length && <tr><td style={cell} colSpan={8}>No hay viajes disponibles.</td></tr>}
      </tbody></table></div>
    </article>
    <article style={card}>
      <h3 style={{ marginTop: 0 }}>Libro de comisiones y movimientos</h3>
      <div style={{ overflowX: "auto" }}><table style={table}><thead><tr>{["Fecha","Chofer","Tipo","Viaje asociado","Importe contable","Estado","Detalle"].map(x=><th style={cell} key={x}>{x}</th>)}</tr></thead><tbody>
        {countryLedger.map(x=><tr key={x["id"]}><td style={cell}>{date(x["created_at"])}</td><td style={cell}>{name(x["driver_user_id"])}</td><td style={cell}>{x["type"]}</td><td style={cell}>{x["ride_id"] ? String(x["ride_id"]).slice(0,8) : "—"}</td><td style={cell}><b>{walletMoney(Number(x["amount_minor"] || 0),x["currency_code"])}</b></td><td style={cell}>{x["status"]}</td><td style={cell}>{x["description"] || x["reference"] || "—"}</td></tr>)}
        {!countryLedger.length && <tr><td style={cell} colSpan={7}>No hay movimientos registrados para este país.</td></tr>}
      </tbody></table></div>
    </article>
    <p style={muted}>Resumen de {countryName} por moneda: {currencies.map(code=>{const bal=code==="USDT" ? countryWallets.reduce((s,w)=>s+Number(w["balance_usdt_micro"]||0),0) : countryWallets.filter(w=>w["currency_code"]===code).reduce((s,w)=>s+Number(w["balance_minor"]||0),0);const fee=commissionRows.filter(x=>x["currency_code"]===code).reduce((s,x)=>s+Number(x["amount_minor"]||0),0);return code+": "+walletMoney(bal,code)+" disponibles · "+walletMoney(fee,code)+" comisiones";}).join(" | ")}</p>
  </section>;
}
