import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const cors = { "Access-Control-Allow-Origin":"*", "Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods":"POST, OPTIONS" };
function json(body: unknown, status=200) { return new Response(JSON.stringify(body), { status, headers:{...cors,"Content-Type":"application/json"} }); }

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const url=Deno.env.get("SUPABASE_URL"), anon=Deno.env.get("SUPABASE_ANON_KEY")??Deno.env.get("SUPABASE_PUBLISHABLE_KEY"), secret=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !anon || !secret) return json({ error:"Server configuration is incomplete." },503);
  const authorization=req.headers.get("Authorization")??"";
  if (!authorization.startsWith("Bearer ")) return json({ error:"Authentication required." },401);
  const userClient=createClient(url,anon,{global:{headers:{Authorization:authorization}},auth:{persistSession:false,autoRefreshToken:false}});
  const {data:{user},error:authError}=await userClient.auth.getUser();
  if(authError||!user) return json({error:"Invalid or expired session."},401);
  try {
    const body=await req.json();
    const rideId=String(body.ride_id??"");
    const methodId=String(body.payment_method_id??"");
    if(!/^[0-9a-f-]{36}$/i.test(rideId)||!/^[0-9a-f-]{36}$/i.test(methodId)) return json({error:"Selecciona un método de pago válido."},400);
    const admin=createClient(url,secret,{auth:{persistSession:false,autoRefreshToken:false}});
    const {data:ride,error:rideError}=await admin.from("ride_requests")
      .select("id,customer_user_id,driver_user_id,status,payment_method,payment_status")
      .eq("id",rideId).eq("customer_user_id",user.id).maybeSingle();
    if(rideError||!ride) return json({error:"No encontramos tu viaje."},404);
    if(!ride.driver_user_id) return json({error:"El conductor todavía no está asignado."},409);
    if(!["accepted","driver_arriving","in_progress"].includes(ride.status)) return json({error:"Solo puedes cambiar el método de pago durante un viaje aceptado o en curso."},409);
    if(ride.payment_method!=="cash"||ride.payment_status!=="unpaid") return json({error:"El método de pago ya fue confirmado o tiene un comprobante en revisión."},409);
    const {data:method,error:methodError}=await admin.from("driver_payment_methods")
      .select("id").eq("id",methodId).eq("driver_user_id",ride.driver_user_id).eq("is_active",true).in("payment_type",["bank","mobile_wallet","crypto","other"]).maybeSingle();
    if(methodError||!method) return json({error:"Ese método no está disponible para este conductor."},400);
    const {data:updated,error:updateError}=await admin.from("ride_requests")
      .update({payment_method:"bank_transfer",payment_method_id:method.id,payment_status:"unpaid",payment_proof_path:null,payment_submitted_at:null,payment_reviewed_at:null,payment_reviewed_by:null,payment_review_note:null,updated_at:new Date().toISOString()})
      .eq("id",rideId).eq("customer_user_id",user.id).eq("driver_user_id",ride.driver_user_id)
      .eq("payment_method","cash").eq("payment_status","unpaid").in("status",["accepted","driver_arriving","in_progress"])
      .select("id,payment_method,payment_method_id,payment_status").maybeSingle();
    if(updateError||!updated) return json({error:"No se pudo cambiar el método. Actualiza el viaje e inténtalo nuevamente."},409);
    return json({ride:updated});
  } catch(error) {
    console.error("Ride payment method change failed",error);
    return json({error:"No se pudo cambiar el método de pago."},400);
  }
});
