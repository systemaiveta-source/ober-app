import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
});

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return json({ error: "Method not allowed." }, 405);
  const url = Deno.env.get("SUPABASE_URL");
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !service) return json({ error: "Server configuration incomplete." }, 503);
  const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });
  const suppliedKey = req.headers.get("x-ober-partner-key") || "";
  if (suppliedKey.length < 32 || suppliedKey.length > 256) return json({ error: "Unauthorized partner." }, 401);
  const keyHash = [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(suppliedKey)))]
    .map((part) => part.toString(16).padStart(2, "0")).join("");
  const { data: partners, error: partnerError } = await admin.from("delivery_partners")
    .select("id").eq("is_active", true).eq("api_key_hash", keyHash).limit(1).maybeSingle();
  if (partnerError) return json({ error: "Unable to authenticate partner." }, 500);
  const partner = partners;
  if (!partner) return json({ error: "Unauthorized partner." }, 401);
  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return json({ error: "Invalid JSON." }, 400); }
  const externalOrderId = String(body.external_order_id || "").trim();
  const externalStoreId = String(body.external_store_id || "").trim();
  const trackingCode = String(body.tracking_code || "").trim();
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  if (!externalOrderId || externalOrderId.length > 120 || !/^[a-zA-Z0-9_-]{1,120}$/.test(externalStoreId) || !uuid.test(trackingCode)) {
    return json({ error: "Invalid tracking reference." }, 400);
  }

  const { data: delivery, error } = await admin.from("external_delivery_orders")
    .select("id,status,store_name,customer_name,external_order_id,external_store_id,assigned_driver_user_id,assigned_vehicle_id,pickup_address,pickup_latitude,pickup_longitude,delivery_address,delivery_latitude,delivery_longitude,delivery_fee_minor,currency_code,currency_exponent,driver_payment_method,driver_payment_status")
    .eq("partner_id", partner.id)
    .eq("external_order_id", externalOrderId)
    .eq("external_store_id", externalStoreId)
    .maybeSingle();
  if (error) return json({ error: "Unable to load delivery tracking." }, 500);
  if (!delivery) return json({ delivery: null });
  const activeStatuses = ["accepted", "at_pickup", "picked_up", "in_transit"];
  if (!delivery.assigned_driver_user_id || (!activeStatuses.includes(delivery.status) && delivery.status !== "delivered")) {
    return json({ delivery: {
      status: delivery.status,
      store_name: delivery.store_name,
      pickup_address: delivery.pickup_address,
      pickup_latitude: Number(delivery.pickup_latitude),
      pickup_longitude: Number(delivery.pickup_longitude),
      delivery_address: delivery.delivery_address,
      delivery_latitude: Number(delivery.delivery_latitude),
      delivery_longitude: Number(delivery.delivery_longitude),
      delivery_fee_minor: Number(delivery.delivery_fee_minor),
      currency_code: delivery.currency_code,
      currency_exponent: Number(delivery.currency_exponent),
      driver_payment_method: delivery.driver_payment_method,
      driver_payment_status: delivery.driver_payment_status,
      driver: null,
      location: null,
    } });
  }

  const [{ data: driver }, { data: application }, { data: vehicle }, { data: location }, { data: rating }, { data: paymentMethod }, { count: completedDeliveries }, { data: driverDocuments }] = await Promise.all([
    admin.from("driver_profiles").select("rating,completed_trips,phone_number").eq("user_id", delivery.assigned_driver_user_id).maybeSingle(),
    admin.from("driver_applications").select("legal_name").eq("user_id", delivery.assigned_driver_user_id).order("submitted_at", { ascending: false }).limit(1).maybeSingle(),
    delivery.assigned_vehicle_id
      ? admin.from("driver_vehicles").select("vehicle_type,make,model,model_year,color,registration_number").eq("id", delivery.assigned_vehicle_id).eq("driver_user_id", delivery.assigned_driver_user_id).maybeSingle()
      : Promise.resolve({ data: null }),
    admin.from("driver_live_locations").select("latitude,longitude,heading_degrees,speed_mps,recorded_at")
      .eq("driver_user_id", delivery.assigned_driver_user_id)
      .eq("external_delivery_order_id", delivery.id).maybeSingle(),
    admin.from("external_delivery_ratings").select("id,rating").eq("delivery_order_id", delivery.id).maybeSingle(),
    delivery.driver_payment_method === "bank_transfer"
      ? admin.from("driver_payment_methods").select("name,account_name,account_number,instructions").eq("driver_user_id", delivery.assigned_driver_user_id).eq("payment_type", "bank_transfer").eq("is_active", true).order("created_at", { ascending: false }).limit(1).maybeSingle()
      : Promise.resolve({ data: null }),
    admin.from("external_delivery_orders").select("id", { count: "exact", head: true })
      .eq("assigned_driver_user_id", delivery.assigned_driver_user_id).eq("status", "delivered"),
    admin.from("driver_documents").select("document_type,storage_path,status")
      .eq("driver_user_id", delivery.assigned_driver_user_id)
      .in("document_type", ["driver_profile_photo", "vehicle_front", "vehicle_side"])
      .eq("status", "approved").order("created_at", { ascending: false }),
  ]);
  // Match the taxi-request screen: signed URLs from approved private driver documents.
  const signedDriverImage = async (type: string) => {
    const document = (driverDocuments ?? []).find((item) => item.document_type === type);
    if (!document) return null;
    const { data } = await admin.storage.from("ober-driver-private").createSignedUrl(document.storage_path, 900);
    return data?.signedUrl ?? null;
  };
  const [driverPhotoUrl, vehiclePhotoUrl, vehicleSidePhotoUrl] = await Promise.all([
    signedDriverImage("driver_profile_photo"),
    signedDriverImage("vehicle_front"),
    signedDriverImage("vehicle_side"),
  ]);
  let trackingLocation = location;
  // Older driver clients may omit external_delivery_order_id in GPS updates.
  // Fall back only when there is exactly one active delivery and no active ride.
  if (!trackingLocation && activeStatuses.includes(delivery.status)) {
    const [{ count: activeDeliveryCount }, { count: activeRideCount }] = await Promise.all([
      admin.from("external_delivery_orders").select("id", { count: "exact", head: true })
        .eq("assigned_driver_user_id", delivery.assigned_driver_user_id).in("status", activeStatuses),
      admin.from("ride_requests").select("id", { count: "exact", head: true })
        .eq("driver_user_id", delivery.assigned_driver_user_id).in("status", ["accepted", "driver_arriving", "in_progress"]),
    ]);
    if (activeDeliveryCount === 1 && activeRideCount === 0) {
      const { data: fallbackLocation } = await admin.from("driver_live_locations")
        .select("latitude,longitude,heading_degrees,speed_mps,recorded_at")
        .eq("driver_user_id", delivery.assigned_driver_user_id).maybeSingle();
      trackingLocation = fallbackLocation;
    }
  }
  const locationAgeMs = trackingLocation?.recorded_at ? Date.now() - new Date(trackingLocation.recorded_at).getTime() : Number.POSITIVE_INFINITY;
  const locationIsFresh = Boolean((activeStatuses.includes(delivery.status) && locationAgeMs >= -30000 && locationAgeMs <= 90000) || (delivery.status === "delivered" && locationAgeMs >= -30000 && locationAgeMs <= 24 * 60 * 60 * 1000));
  return json({
    delivery: {
      status: delivery.status,
      store_name: delivery.store_name,
      pickup_address: delivery.pickup_address,
      pickup_latitude: Number(delivery.pickup_latitude),
      pickup_longitude: Number(delivery.pickup_longitude),
      delivery_address: delivery.delivery_address,
      delivery_latitude: Number(delivery.delivery_latitude),
      delivery_longitude: Number(delivery.delivery_longitude),
      delivery_fee_minor: Number(delivery.delivery_fee_minor),
      currency_code: delivery.currency_code,
      currency_exponent: Number(delivery.currency_exponent),
      driver_payment_method: delivery.driver_payment_method,
      driver_payment_status: delivery.driver_payment_status,
      payment_details: paymentMethod ? { name: paymentMethod.name, account_name: paymentMethod.account_name, account_number: paymentMethod.account_number, instructions: paymentMethod.instructions } : null,
      rating_submitted: Boolean(rating),
      driver: {
        name: String(application?.legal_name || "Conductor Ober"),
        phone: driver?.phone_number || null,
        rating: driver?.rating ?? null,
        completed_trips: Number(driver?.completed_trips ?? 0) + Number(completedDeliveries ?? 0),
        profile_photo_url: driverPhotoUrl,
        vehicle_photo_url: vehiclePhotoUrl,
        vehicle_side_photo_url: vehicleSidePhotoUrl,
        vehicle: vehicle ? {
          type: vehicle.vehicle_type, make: vehicle.make, model: vehicle.model,
          year: vehicle.model_year, color: vehicle.color, plate: vehicle.registration_number,
        } : null,
      },
      location: locationIsFresh ? {
        latitude: Number(trackingLocation.latitude), longitude: Number(trackingLocation.longitude),
        heading_degrees: trackingLocation.heading_degrees == null ? null : Number(trackingLocation.heading_degrees),
        recorded_at: trackingLocation.recorded_at,
      } : null,
    },
  });
});
