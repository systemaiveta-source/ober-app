import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type","Access-Control-Allow-Methods":"POST, OPTIONS"};
const json=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{...cors,"Content-Type":"application/json","Cache-Control":"no-store, private"}});
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
Deno.serve(async(req:Request)=>{
 if(req.method==="OPTIONS")return new Response("ok",{headers:cors}); if(req.method!=="POST")return json({error:"Method not allowed."},405);
 const url=Deno.env.get("SUPABASE_URL"),anon=Deno.env.get("SUPABASE_ANON_KEY")??Deno.env.get("SUPABASE_PUBLISHABLE_KEY"),service=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"); if(!url||!anon||!service)return json({error:"Server configuration is incomplete."},503);
 const authorization=req.headers.get("Authorization")??"";if(!authorization.startsWith("Bearer "))return json({error:"Authentication required."},401);
 const userClient=createClient(url,anon,{global:{headers:{Authorization:authorization}},auth:{persistSession:false,autoRefreshToken:false}});const {data:{user},error:authError}=await userClient.auth.getUser();if(authError||!user)return json({error:"Invalid or expired session."},401);
 let body:{membership_id?:unknown;decision?:unknown};try{body=await req.json();}catch{return json({error:"Invalid JSON body."},400);}
 const id=String(body.membership_id??""),decision=body.decision;if(!uuid.test(id)||(decision!=="accept"&&decision!=="reject"))return json({error:"Selecciona una invitación y una respuesta válidas."},400);
 const admin=createClient(url,service,{auth:{persistSession:false,autoRefreshToken:false}});
 const {data:invitation,error:lookupError}=await admin.from("ober_corporate_driver_memberships").select("id,driver_user_id,status,company:ober_corporate_companies!inner(status,country_code)").eq("id",id).eq("driver_user_id",user.id).eq("status","pending").maybeSingle();
 if(lookupError){console.error("Corporate invitation lookup failed",lookupError.message);return json({error:"No se pudo verificar la invitación."},500);}if(!invitation)return json({error:"La invitación ya no está pendiente o no pertenece a tu cuenta."},409);
 const company=Array.isArray(invitation.company)?invitation.company[0]:invitation.company;if(!company||company.status!=="active")return json({error:"La empresa ya no está habilitada para recibir conductores."},409);
 if(decision==="accept"){
  const {data:driverProfile,error:profileError}=await admin.from("driver_profiles").select("user_id,country_code,onboarding_status,archived_at").eq("user_id",user.id).maybeSingle();
  if(profileError){console.error("Corporate invitation driver validation failed",profileError.message);return json({error:"No se pudo verificar el estado de tu cuenta de conductor."},500);}
  if(!driverProfile||driverProfile.onboarding_status!=="approved"||driverProfile.archived_at)return json({error:"Tu cuenta de conductor debe estar aprobada y activa para aceptar esta invitación."},409);
  if(String(driverProfile.country_code).toUpperCase()!==String(company.country_code).toUpperCase())return json({error:"Tu país de registro no coincide con el país de la empresa."},409);
 }
 const now=new Date().toISOString();const {data:updated,error:updateError}=await admin.from("ober_corporate_driver_memberships").update({status:decision==="accept"?"active":"rejected",responded_at:now,updated_at:now}).eq("id",id).eq("driver_user_id",user.id).eq("status","pending").select("id,status,responded_at").maybeSingle();
 if(updateError){console.error("Corporate invitation response failed",updateError.message);return json({error:"No se pudo guardar tu respuesta."},500);}if(!updated)return json({error:"La invitación ya fue respondida. Actualiza la pantalla."},409);
 return json({membership:updated,message:decision==="accept"?"Invitación aceptada.":"Invitación rechazada."});
});
