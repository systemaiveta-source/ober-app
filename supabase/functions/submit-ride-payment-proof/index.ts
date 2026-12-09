import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
const cors = { "Access-Control-Allow-Origin":"*", "Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods":"POST, OPTIONS" };
function json(body: unknown, status=200) { return new Response(JSON.stringify(body), { status, headers:{...cors,"Content-Type":"application/json"} }); }
Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok",{headers:cors});
  if (req.method !== "POST") return json({error:"Method not allowed"},405);
  const url=Deno.env.get("SUPABASE_URL"), anon=Deno.env.get("SUPABASE_ANON_KEY")??Deno.env.get("SUPABASE_PUBLISHABLE_KEY"), secret=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if(!url||!anon||!secret) return json({error:"Server configuration is incomplete."},503);
  const authorization=req.headers.get("Authorization")??"";
  if(!authorization.startsWith("Bearer ")) return json({error:"Authentication required."},401);
  const userClient=createClient(url,anon,{global:{headers:{Authorization:authorization}},auth:{persistSession:false,autoRefreshToken:false}});
  const {data:{user},error:authError}=await userClient.auth.getUser();
  if(authError||!user) return json({error:"Invalid or expired session."},401);
  try {
    const body=await req.json(), rideId=String(body.ride_id??""), proofPath=String(body.proof_path??"");
    if(!/^[0-9a-f-]{36}$/i.test(rideId)) return json({error:"Invalid ride id."},400);
    if(!proofPath.startsWith(user.id+"/"+rideId+"/")) return json({error:"Invalid proof path."},403);
    const admin=createClient(url,secret,{auth:{persistSession:false,autoRefreshToken:false}});
    const {data,error}=await admin.rpc("ober_submit_ride_payment_proof",{p_actor_user_id:user.id,p_ride_id:rideId,p_proof_path:proofPath});
    if(error){console.error("Payment proof submission rejected",error.code,error.message);return json({error:error.message||"Could not submit payment proof."},error.code==="42501"?403:400);}
    return json({result:data});
  } catch { return json({error:"Invalid request body."},400); }
});