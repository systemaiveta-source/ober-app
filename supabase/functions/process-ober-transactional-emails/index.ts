import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import nodemailer from "npm:nodemailer@7.0.3";

type Job = { id: string; event_key: string; source_table: string; row_id: string; event_type: string; attempts: number };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const esc = (v: unknown) => String(v ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[c]!));
const money = (minor: unknown, exponent: unknown) => {
  const n = Number(minor), d = Number(exponent ?? 2);
  return Number.isFinite(n) && Number.isInteger(d) && d >= 0 && d <= 4 ? (n / 10 ** d).toFixed(d) : "";
};
const service = (v: unknown) => ({ taxi:"Ober Taxi", moto_taxi:"Moto Taxi", delivery:"Ober Delivery", package:"Ober Envíos" }[String(v)] ?? String(v ?? ""));
const first = (name: unknown, email: string) => String(name || email.split("@")[0]).trim().split(/\s+/)[0].slice(0,80);
function html(title: string, paragraphs: string[], details: [string,string][], action?: string) {
  return `<!doctype html><html lang="es"><body style="margin:0;padding:28px 12px;background:#f3f6f0;font-family:Arial,Helvetica,sans-serif;color:#17212b"><table role="presentation" style="max-width:560px;width:100%;margin:auto;background:#fff;border:1px solid #e1e8dc;border-radius:16px;overflow:hidden"><tr><td style="background:#111810;padding:24px 30px"><div style="color:#8ee000;font-size:27px;font-weight:800">Ober</div><div style="color:#d4dfce;font-size:12px">Tu mundo en movimiento</div></td></tr><tr><td style="padding:30px"><h2 style="font-size:22px;color:#111810"> ${esc(title)}</h2>${paragraphs.map(p=>`<p style="font-size:15px;line-height:24px;color:#354130">${esc(p)}</p>`).join("")}${details.filter(x=>x[1]).map(([k,v])=>`<p style="font-size:14px;line-height:22px;color:#354130"><b>${esc(k)}:</b> ${esc(v)}</p>`).join("")}${action?`<p style="margin-top:24px"><a href="${esc(action)}" style="background:#8ee000;color:#111810;padding:13px 20px;border-radius:8px;text-decoration:none;font-weight:700">Abrir Ober</a></p>`:""}</td></tr><tr><td style="padding:18px 30px 24px;color:#64705f;font-size:12px">Este mensaje fue enviado por Ober. <a href="https://oberr.app">oberr.app</a></td></tr></table></body></html>`;
}
function content(type: string, row: Record<string, any>, person: string) {
  const pickup = String(row.pickup_label ?? ""), destination = String(row.destination_label ?? "");
  const fare = money(row.final_fare_minor ?? row.estimated_fare_minor, row.currency_exponent);
  const currency = String(row.currency_code ?? "");
  const details: [string,string][] = [];
  let subject = "Notificación de Ober", title = "Actualización de Ober", paragraphs: string[] = [], action = "https://oberr.app";
  switch(type) {
    case "ride_requested":
      subject="Recibimos tu solicitud de viaje"; title="Recibimos tu solicitud de viaje"; paragraphs=["Hola "+person+", estamos buscando un conductor para ti."]; details.push(["Servicio",service(row.service_code)],["Recogida",pickup],["Destino",destination],["Tarifa estimada",fare ? currency+" "+fare : ""]); break;
    case "ride_accepted":
      subject="Un conductor aceptó tu viaje"; title="Tu viaje fue aceptado"; paragraphs=["Hola "+person+", un conductor aceptó tu viaje y se dirige al punto de recogida."]; break;
    case "driver_arriving":
      subject="Tu conductor está llegando"; title="Tu conductor está llegando"; paragraphs=["Hola "+person+", tu conductor está llegando al punto de recogida."]; break;
    case "ride_started":
      subject="Tu viaje con Ober ha comenzado"; title="Tu viaje ha comenzado"; paragraphs=["Hola "+person+", tu viaje ha comenzado. Puedes seguir el recorrido desde Ober."]; details.push(["Destino",destination]); break;
    case "ride_completed":
      subject="Tu viaje con Ober ha finalizado"; title="Viaje completado"; paragraphs=["Hola "+person+", tu viaje ha finalizado. Gracias por elegir Ober."]; details.push(["Destino",destination],["Importe",fare ? currency+" "+fare : ""]); break;
    case "ride_cancelled":
      subject="Actualización sobre tu viaje de Ober"; title="Tu viaje fue cancelado"; paragraphs=["Hola "+person+", te informamos que tu viaje fue cancelado."]; break;
    case "driver_new_ride":
      subject="Nueva solicitud de viaje disponible"; title="Tienes una nueva solicitud"; paragraphs=["Hola "+person+", tienes una nueva solicitud de viaje disponible. Abre Ober para revisar los detalles y responder."]; details.push(["Servicio",service(row.service_code)],["Recogida",pickup],["Destino",destination],["Tarifa estimada",fare ? currency+" "+fare : ""]); action="https://oberr.app/chofer"; break;
    case "driver_approved":
      subject="Tu cuenta de conductor fue aprobada"; title="¡Tu solicitud fue aprobada!"; paragraphs=["Hola "+person+", tu solicitud para conducir con Ober fue aprobada. Ya puedes ingresar a tu panel."]; action="https://oberr.app/chofer"; break;
    case "driver_rejected":
      subject="Hay una actualización sobre tu solicitud de conductor"; title="Tu solicitud necesita atención"; paragraphs=["Hola "+person+", hemos revisado tu solicitud y, por el momento, no fue aprobada.",String(row.admin_review_note ?? row.rejection_reason ?? "").trim()].filter(Boolean); action="https://oberr.app/chofer"; break;
    case "admin_notice":
      subject=String(row._email_subject ?? "Notificación de Ober"); title=String(row._email_title ?? "Notificación de Ober"); paragraphs=["Hola "+person+",",String(row._email_message ?? "Tienes una actualización importante en Ober.")]; action="https://oberr.app/chofer"; break;
    default: throw new Error("unsupported_event_type:"+type);
  }
  if (type === "ride_accepted" || type === "driver_arriving" || type === "ride_started") {
    if (row._driver_name) details.push(["Conductor",String(row._driver_name)]);
    if (row._vehicle) details.push(["Vehículo",String(row._vehicle)]);
  }
  return { subject, html: html(title, paragraphs, details, action) };
}
function isPermanentRecipientBounce(error: unknown) {
  const raw = error instanceof Error ? error.message : String(error ?? "");
  const response = String((error as { response?: string; responseCode?: number })?.response ?? "") + " " + String((error as { responseCode?: number })?.responseCode ?? "");
  return /(?:550[\s-]*5\.1\.[12]|550[\s-]*5\.4\.3|5\.1\.[12]|5\.4\.3)/i.test(raw + " " + response);
}
async function main() {
  const url=Deno.env.get("SUPABASE_URL"), key=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) throw new Error("Supabase server secrets missing");
  const admin=createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}});
  const {data:secret,error:secretError}=await admin.rpc("get_ober_integration_secret",{p_name:"OBER_WEBHOOK_WORKER_SECRET"});
  if (secretError || !secret) throw new Error("Worker secret unavailable");
  const {count:pendingCount,error:pendingError}=await admin.from("ober_transactional_email_outbox").select("id",{count:"exact",head:true}).is("sent_at",null).is("dead_lettered_at",null).lte("available_at",new Date().toISOString());
  if(pendingError) throw pendingError;
  if(!pendingCount) return {claimed:0,sent:0,failed:0};
  const password=Deno.env.get("GMAIL_APP_PASSWORD")?.replace(/\s/g,"");
  if(!password) return {claimed:0,sent:0,failed:0,blockedByMissingGmailSecret:true,pending:pendingCount};
  const transport=nodemailer.createTransport({host:"smtp.gmail.com",port:465,secure:true,auth:{user:"jzysolutions@gmail.com",pass:password},pool:true,maxConnections:1,maxMessages:100,rateLimit:2,rateDelta:1000,connectionTimeout:15000,greetingTimeout:15000,socketTimeout:30000,tls:{minVersion:"TLSv1.2"}});
  const {data:jobs,error}=await admin.rpc("ober_claim_transactional_email_batch",{p_limit:10});
  if(error) throw error;
  let sent=0,failed=0;
  for(const job of (jobs ?? []) as Job[]) {
    let recipientEmail = "";
    try {
      const {data:row,error:rowError}=await admin.from(job.source_table).select("*").eq("id",job.row_id).maybeSingle();
      if(rowError || !row) throw new Error("source_row_missing");
      let recipientId: string|null=null, templateData={...row};
      if(job.source_table==="ride_requests") {
        recipientId=row.customer_user_id;
        if(["ride_accepted","driver_arriving","ride_started"].includes(job.event_type) && row.driver_user_id) {
          const [{data:profile},{data:vehicle}]=await Promise.all([
            admin.from("profiles").select("display_name").eq("id",row.driver_user_id).maybeSingle(),
            row.vehicle_id ? admin.from("driver_vehicles").select("make,model,color,registration_number").eq("id",row.vehicle_id).maybeSingle() : Promise.resolve({data:null})
          ]);
          templateData._driver_name=profile?.display_name ?? "";
          templateData._vehicle=vehicle ? [vehicle.make,vehicle.model,vehicle.color,vehicle.registration_number].filter(Boolean).join(" • ") : "";
        }
      } else if(job.source_table==="ride_dispatch_offers") {
        recipientId=row.driver_user_id;
        const {data:ride,error:rideError}=await admin.from("ride_requests").select("*").eq("id",row.ride_id).maybeSingle();
        if(rideError || !ride) throw new Error("offered_ride_missing");
        templateData={...ride};
      } else if(job.source_table==="driver_applications") recipientId=row.user_id;
      else recipientId=row.driver_user_id;
      if(!recipientId) throw new Error("recipient_missing");
      const {data:userResult,error:userError}=await admin.auth.admin.getUserById(recipientId);
      const email=userResult?.user?.email;
      if(userError || !email) throw new Error("recipient_email_missing");
      recipientEmail = email.trim().toLowerCase();
      const {data:profile}=await admin.from("profiles").select("display_name").eq("id",recipientId).maybeSingle();
      const name=first(profile?.display_name ?? userResult.user.user_metadata?.full_name ?? userResult.user.user_metadata?.name,email);
      if(job.event_type==="admin_notice") {
        const r=templateData;
        if(job.source_table==="driver_documents") { templateData._email_title="Necesitamos que reemplaces un documento"; templateData._email_message="Revisamos tu documento "+String(r.document_type ?? "documento").replaceAll("_"," ")+ " y no pudimos aprobarlo. "+String(r.rejection_reason ?? "")+" Entra a tu panel para enviarlo de nuevo."; }
        else if(job.source_table==="driver_vehicles") { templateData._email_title=r.verification_status==="approved"?"Tu vehículo fue aprobado":r.verification_status==="suspended"?"Tu vehículo fue desactivado":"Tu vehículo no fue aprobado"; templateData._email_message="Revisamos tu vehículo "+[r.make,r.model,r.registration_number].filter(Boolean).join(" ")+". Estado: "+String(r.verification_status)+"."; }
        else { templateData._email_title=r.status==="approved"?"Tu recarga fue aprobada":"Tu recarga no fue aprobada"; templateData._email_message=r.status==="approved"?"Verificamos tu pago y el saldo ya está disponible en tu billetera Ober.":"No pudimos verificar el comprobante de tu recarga. "+String(r.admin_note ?? ""); }
      }
      const normalizedEmail = email.trim().toLowerCase();
      const { data: suppression, error: suppressionError } = await admin.from("ober_email_suppressions").select("email").eq("email", normalizedEmail).maybeSingle();
      if (suppressionError) throw new Error("email_suppression_lookup_failed");
      if (suppression) {
        await admin.from("ober_transactional_email_outbox").update({ dead_lettered_at: new Date().toISOString(), last_error: "recipient_suppressed_permanent_bounce" }).eq("id", job.id);
        continue;
      }
      const mail=content(job.event_type,templateData,name);
      await transport.sendMail({from:{name:"Ober",address:"jzysolutions@gmail.com"},to:email,subject:mail.subject,html:mail.html,text:mail.html.replace(/<[^>]*>/g," ").replace(/\s+/g," ").trim()});
      await admin.rpc("ober_finish_transactional_email",{p_id:job.id,p_success:true,p_error:null});
      sent++;
    } catch(e) {
      if (isPermanentRecipientBounce(e) && recipientEmail) {
        const { error: suppressionWriteError } = await admin.from("ober_email_suppressions").upsert({ email: recipientEmail, reason: "permanent_bounce", source: "transactional_email", diagnostic: (e instanceof Error ? e.message : String(e)).slice(0,500) }, { onConflict: "email" });
        if (suppressionWriteError) console.error("Ober transactional suppression write failed", suppressionWriteError.message);
        await admin.from("ober_transactional_email_outbox").update({ dead_lettered_at: new Date().toISOString(), last_error: "recipient_permanent_bounce" }).eq("id", job.id);
        failed++;
        continue;
      }
      await admin.rpc("ober_finish_transactional_email",{p_id:job.id,p_success:false,p_error:e instanceof Error?e.message:"send_failed"});
      console.error("Ober transactional email failed",job.event_type,e instanceof Error?e.message:"unknown");
      failed++;
    }
  }
  transport.close();
  return {claimed:(jobs??[]).length,sent,failed};
}
Deno.serve(async(req:Request)=>{
  if(req.method==="OPTIONS") return new Response("ok");
  if(req.method!=="POST") return json({error:"Method not allowed"},405);
  try {
    const url=Deno.env.get("SUPABASE_URL"),key=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if(!url||!key) return json({error:"Server configuration missing"},503);
    const admin=createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}});
    const {data:secret,error}=await admin.rpc("get_ober_integration_secret",{p_name:"OBER_WEBHOOK_WORKER_SECRET"});
    if(error||!secret||req.headers.get("x-ober-worker-secret")!==secret) return json({error:"Unauthorized"},401);
    const result=await main();
    return json({ok:true,...result});
  } catch(e) { console.error("Ober email worker error",e instanceof Error?e.message:"unknown"); return json({error:"Email worker failed"},500); }
});
