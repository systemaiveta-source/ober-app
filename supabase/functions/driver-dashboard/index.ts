import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
};
function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
}
function distanceKm(aLat: number, aLon: number, bLat: number, bLon: number): number {
  const radians = (value: number) => value * Math.PI / 180;
  const dLat = radians(bLat - aLat);
  const dLon = radians(bLon - aLon);
  const h = Math.sin(dLat / 2) ** 2 +
    Math.cos(radians(aLat)) * Math.cos(radians(bLat)) * Math.sin(dLon / 2) ** 2;
  return 6371.0088 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(Math.max(0, 1 - h)));
}
function requiredCommission(fareMinor: number, basisPoints: number, minimumMinor: number): number {
  const calculated = (BigInt(Math.max(0, Math.trunc(fareMinor))) * BigInt(Math.max(0, Math.trunc(basisPoints))) + 9999n) / 10000n;
  const result = calculated > BigInt(Math.max(0, Math.trunc(minimumMinor))) ? calculated : BigInt(Math.max(0, Math.trunc(minimumMinor)));
  return result > BigInt(Number.MAX_SAFE_INTEGER) ? Number.MAX_SAFE_INTEGER : Number(result);
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "GET") return json({ error: "Method not allowed" }, 405);
  const url = Deno.env.get("SUPABASE_URL");
  const anon = Deno.env.get("SUPABASE_ANON_KEY") ?? Deno.env.get("SUPABASE_PUBLISHABLE_KEY");
  const secret = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !anon || !secret) return json({ error: "Server configuration is incomplete." }, 503);
  const authorization = req.headers.get("Authorization") ?? "";
  if (!authorization.startsWith("Bearer ")) return json({ error: "Authentication required." }, 401);

  const userClient = createClient(url, anon, { global: { headers: { Authorization: authorization } }, auth: { persistSession: false, autoRefreshToken: false } });
  // Verify the signed access token locally through the project's cached JWKS.
  // The dashboard is polled frequently; avoid a network Auth lookup each time.
  const { data: claimsData, error: authError } = await userClient.auth.getClaims(authorization.slice(7));
  const claims = claimsData?.claims;
  const userId = typeof claims?.sub === "string" ? claims.sub : null;
  const sessionId = typeof claims?.session_id === "string" ? claims.session_id : null;
  const userMetadata = (claims?.user_metadata && typeof claims.user_metadata === "object"
    ? claims.user_metadata : {}) as Record<string, unknown>;
  if (authError || !userId || !sessionId) return json({ error: "Invalid or expired session." }, 401);

  const admin = createClient(url, secret, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: validSession, error: sessionError } = await admin.rpc("ober_validate_driver_session", {
    p_user_id: userId,
    p_session_id: sessionId,
  });
  if (sessionError || validSession !== true) return json({ error: "Invalid or expired session." }, 401);

  // Expired-offer dispatch is global work and must not delay every driver's
  // dashboard poll (the app refreshes this endpoint every few seconds).
  // Keep dispatch running reliably in the Edge Function background instead.
  EdgeRuntime.waitUntil((async () => {
    try {
      const { error } = await admin.rpc("ober_dispatch_expired_ride_offers");
      if (error) console.error("Background expired-ride dispatch failed", error.message);
    } catch (error) {
      console.error("Background expired-ride dispatch crashed", error);
    }
  })());

  // Load the two independent driver identity records concurrently.
  const [
    { data: profile, error: profileError },
    { data: driverApplication, error: applicationError },
  ] = await Promise.all([
    admin.from("driver_profiles")
      .select("user_id,country_code,city_id,onboarding_status,availability_status,completed_trips,rating,payout_currency_code,accepted_currency_codes,archived_at")
      .eq("user_id", userId).maybeSingle(),
    admin.from("driver_applications")
      .select("legal_name").eq("user_id", userId).order("submitted_at", { ascending: false }).limit(1).maybeSingle(),
  ]);
  if (profileError) return json({ error: "Unable to load driver profile." }, 500);
  if (applicationError) return json({ error: "Unable to load driver name." }, 500);
  const driverName = String(driverApplication?.legal_name ?? userMetadata?.full_name ?? userMetadata?.name ?? "").trim();
  if (!profile || profile.onboarding_status !== "approved" || profile.archived_at) {
    return json({ approved: false, profile: profile ?? null, driver_name: driverName, vehicles: [], active_ride: null, available_rides: [], can_receive_rides: false });
  }

  // A driver workspace is available only after the latest version of every
  // required document is approved and at least one vehicle is approved/active.
  const requiredDocumentTypes = [
    "identity_front", "identity_back", "driver_license",
    "vehicle_registration", "vehicle_insurance", "vehicle_inspection",
    "vehicle_front", "vehicle_back", "vehicle_side", "vehicle_interior",
    "driver_profile_photo", "driver_cover_photo",
  ];
  const [{ data: complianceDocs, error: complianceDocsError }, { data: complianceVehicles, error: complianceVehiclesError }] = await Promise.all([
    admin.from("driver_documents").select("document_type,status,expires_at,created_at,id")
      .eq("driver_user_id", userId).in("document_type", requiredDocumentTypes)
      .order("created_at", { ascending: false }).order("id", { ascending: false }),
    admin.from("driver_vehicles").select("id,service_code,vehicle_category,vehicle_type,make,model,model_year,color,registration_number,verification_status,is_active")
      .eq("driver_user_id", userId).order("created_at", { ascending: false }),
  ]);
  if (complianceDocsError || complianceVehiclesError) return json({ error: "Unable to verify driver approval requirements." }, 500);
  const latestByType = new Map<string, Record<string, unknown>>();
  for (const document of complianceDocs ?? []) {
    if (!latestByType.has(String(document.document_type))) latestByType.set(String(document.document_type), document as Record<string, unknown>);
  }
  const documentsApproved = requiredDocumentTypes.every((type) => {
    const latest = latestByType.get(type);
    return latest?.status === "approved" && (!latest.expires_at || String(latest.expires_at) >= new Date().toISOString().slice(0, 10));
  });
  const approvedVehicleRows = (complianceVehicles ?? []).filter((vehicle) => vehicle.verification_status === "approved" && vehicle.is_active === true);
  if (!documentsApproved || !approvedVehicleRows.length) {
    return json({
      approved: false, profile, vehicles: complianceVehicles ?? [],
      active_ride: null, available_rides: [], can_receive_rides: false,
      approval_requirements: { documents_approved: documentsApproved, vehicle_approved: approvedVehicleRows.length > 0 },
    });
  }

  const [{ data: wallet, error: walletError }, { data: vehicles, error: vehicleError }, { data: activeRide, error: activeError }, { data: liveLocation, error: locationError }, { data: marketSettings }] = await Promise.all([
    admin.from("driver_wallets").select("balance_minor,balance_usdt_micro,currency_code").eq("driver_user_id", userId).maybeSingle(),
    admin.from("driver_vehicles").select("id,service_code,vehicle_type,make,model,model_year,color,registration_number,verification_status,is_active").eq("driver_user_id", userId).order("created_at", { ascending: false }),
    admin.from("ride_requests").select("id,status,service_code,payment_method,payment_method_id,payment_status,payment_proof_path,pickup_label,pickup_latitude,pickup_longitude,destination_label,destination_latitude,destination_longitude,currency_code,estimated_fare_minor,currency_exponent,passenger_count,requested_at").eq("driver_user_id", userId).in("status", ["accepted", "driver_arriving", "in_progress"]).order("requested_at", { ascending: false }).limit(1).maybeSingle(),
    admin.from("driver_live_locations").select("latitude,longitude,recorded_at").eq("driver_user_id", userId).maybeSingle(),
    admin.from("market_settings").select("is_enabled,enabled_service_codes,driver_dispatch_radius_km").eq("country_code", profile.country_code).maybeSingle(),
  ]);
  if (walletError || vehicleError || activeError || locationError) return json({ error: "Unable to load the driver workspace." }, 500);

  const approvedVehicles = (vehicles ?? []).filter((v) => v.verification_status === "approved" && v.is_active);
  const balance = wallet?.currency_code === "USDT" ? Number(wallet?.balance_usdt_micro ?? 0) : Number(wallet?.balance_minor ?? 0);
  const hasWalletFunds = Number(wallet?.balance_minor ?? 0) > 0 || Number(wallet?.balance_usdt_micro ?? 0) > 0;
  const locationAgeMs = liveLocation?.recorded_at ? Date.now() - new Date(liveLocation.recorded_at).getTime() : Number.POSITIVE_INFINITY;
  const hasFreshLocation = Number.isFinite(locationAgeMs) && locationAgeMs >= -30000 && locationAgeMs <= 90000;
  const radius = Math.min(100, Math.max(1, Number(marketSettings?.driver_dispatch_radius_km ?? 25)));
  const enabledServices = new Set<string>(Array.isArray(marketSettings?.enabled_service_codes) ? marketSettings.enabled_service_codes : ["taxi"]);
  const walletCurrency = wallet?.currency_code ?? profile.payout_currency_code ?? "NIO";
  const { data: walletCurrencyRow, error: currencyError } = await admin.from("currencies")
    .select("minor_unit").eq("code", walletCurrency).maybeSingle();
  if (currencyError) return json({ error: "Unable to load wallet currency settings." }, 500);
  const walletCurrencyExponent = Number(walletCurrencyRow?.minor_unit ?? 2);
  const walletBelowMinimum = walletCurrency === "NIO" && balance <= 5000;

  let availableRides: Record<string, unknown>[] = [];
  let canReceiveRides = false;
  let walletMessage = "";
  if (walletBelowMinimum) {
    walletMessage = "Sin fondos suficientes: con C$50 o menos no recibirás nuevos viajes. Recarga tu billetera para volver a recibir solicitudes.";
  } else if (!wallet || !hasWalletFunds) {
    walletMessage = "Tu saldo OBER está agotado. Recarga para poder recibir solicitudes.";
  } else if (!approvedVehicles.length) {
    walletMessage = "Necesitas al menos un vehículo aprobado y activo para recibir solicitudes.";
  } else if (activeRide) {
    walletMessage = "Tienes un servicio activo. Completa la entrega o el viaje antes de recibir otro.";
  } else if (profile.availability_status !== "available") {
    walletMessage = "Activa tu disponibilidad para recibir solicitudes.";
  } else if (!marketSettings?.is_enabled || enabledServices.size === 0) {
    walletMessage = "El mercado de tu país o sus servicios están deshabilitados temporalmente.";
  } else if (!hasFreshLocation) {
    walletMessage = "Activa el GPS y permite que OBER actualice tu ubicación para recibir solicitudes cercanas.";
  } else {
    canReceiveRides = true;
    const { data: offers, error: offerError } = await admin.from("ride_dispatch_offers")
      .select("ride_id,expires_at,offered_at,distance_km")
      .eq("driver_user_id", userId)
      .eq("status", "pending")
      .gt("expires_at", new Date().toISOString())
      .order("offered_at", { ascending: true })
      .limit(10);
    if (offerError) return json({ error: "Unable to load your assigned ride offers." }, 500);

    const offerRows = offers ?? [];
    const rideIds = offerRows.map((offer) => offer.ride_id);
    if (rideIds.length) {
      const { data: offeredRides, error: rideError } = await admin.from("ride_requests")
        .select("id,status,service_code,vehicle_category,customer_user_id,pickup_label,pickup_latitude,pickup_longitude,destination_label,destination_latitude,destination_longitude,currency_code,estimated_fare_minor,currency_exponent,passenger_count,requested_at,city_id")
        .in("id", rideIds)
        .eq("status", "searching")
        .is("driver_user_id", null);
      if (rideError) return json({ error: "Unable to load your assigned ride details." }, 500);
      const passengerIds = [...new Set((offeredRides ?? []).map((ride) => String(ride.customer_user_id ?? "")).filter(Boolean))];
      const { data: passengerProfiles } = passengerIds.length
        ? await admin.from("profiles").select("id,display_name,avatar_path,gender").in("id", passengerIds)
        : { data: [] };
      const passengerById = new Map((passengerProfiles ?? []).map((passenger) => [passenger.id, passenger]));
      const offerByRide = new Map(offerRows.map((offer) => [offer.ride_id, offer]));
      availableRides = await Promise.all((offeredRides ?? [])
        .filter((ride) => enabledServices.has(String(ride.service_code)))
        .filter((ride) => String(ride.service_code) !== "taxi" || approvedVehicles.some((vehicle) =>
          vehicle.service_code === "taxi" && ["economico","estandar","comfort","xl","premium"].indexOf(String(vehicle.vehicle_category ?? "economico")) >= ["economico","estandar","comfort","xl","premium"].indexOf(String(ride.vehicle_category ?? "economico"))
        ))
        .map(async (ride) => {
          const passenger = passengerById.get(ride.customer_user_id);
          const avatarPath = String(passenger?.avatar_path ?? "").trim();
          const isOwnPassengerPath = Boolean(
            avatarPath &&
            passenger?.id &&
            avatarPath.startsWith(String(passenger.id) + "/") &&
            !avatarPath.includes("..") &&
            !avatarPath.startsWith("/")
          );
          const { data: signedPhoto } = isOwnPassengerPath
            ? await admin.storage.from("ober-passenger-avatars").createSignedUrl(avatarPath, 3600)
            : { data: null };
          const passengerGender = ["male", "female", "unspecified"].includes(String(passenger?.gender))
            ? String(passenger?.gender)
            : "unspecified";
          const offer = offerByRide.get(ride.id);
          return {
            ...ride,
            customer_details: {
              display_name: String(passenger?.display_name ?? "").trim() || "Usuario de Ober",
              profile_photo_url: signedPhoto?.signedUrl ?? null,
              gender: passengerGender,
            },
            offer_expires_at: offer?.expires_at ?? null,
            offer_distance_km: offer?.distance_km ?? null,
          };
        }));
    }
  }

  const hasDeliveryVehicle = approvedVehicles.some((vehicle) => vehicle.service_code === "delivery");
  const hasFallbackVehicle = approvedVehicles.some((vehicle) =>
    (vehicle.service_code === "taxi" && enabledServices.has("taxi")) ||
    (vehicle.service_code === "moto_taxi" && enabledServices.has("moto_taxi"))
  );
  let activeDelivery: Record<string, unknown> | null = null;
  let availableDeliveries: Record<string, unknown>[] = [];

  // Always show a delivery already accepted by this driver, even if their
  // vehicle category or market configuration changed after acceptance.
  const { data: assignedDelivery, error: assignedDeliveryError } = await admin.from("external_delivery_orders")
    .select("id,external_order_id,store_name,customer_name,customer_phone,pickup_address,pickup_latitude,pickup_longitude,delivery_address,delivery_latitude,delivery_longitude,items,currency_code,delivery_fee_minor,driver_payout_minor,platform_fee_minor,quoted_distance_meters,currency_exponent,driver_payment_method,driver_payment_status,status,created_at,assigned_vehicle_id")
    .eq("assigned_driver_user_id", userId)
    .in("status", ["accepted", "at_pickup", "picked_up", "in_transit"])
    .order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (assignedDeliveryError) return json({ error: "Unable to load your active delivery." }, 500);
  activeDelivery = assignedDelivery ?? null;

  // Only show the sequential offer assigned to this driver. The closest
  // eligible driver receives the first offer; the next driver is contacted
  // after rejection or expiry, rather than broadcasting every order.
  if (!activeDelivery && canReceiveRides && !activeRide && hasFreshLocation && (hasDeliveryVehicle || hasFallbackVehicle)) {
    const { data: offers, error: offersError } = await admin.from("external_delivery_dispatch_offers")
      .select("delivery_order_id,expires_at,offered_at,distance_km,service_code,offer_number")
      .eq("driver_user_id", userId)
      .eq("status", "pending")
      .gt("expires_at", new Date().toISOString())
      .order("offered_at", { ascending: true })
      .limit(10);
    if (offersError) return json({ error: "Unable to load your assigned delivery offers." }, 500);
    const offerRows = offers ?? [];
    const deliveryIds = offerRows.map((offer) => offer.delivery_order_id);
    if (deliveryIds.length) {
      const { data: deliveries, error: deliveryError } = await admin.from("external_delivery_orders")
        .select("id,external_order_id,store_name,customer_name,pickup_address,pickup_latitude,pickup_longitude,delivery_address,delivery_latitude,delivery_longitude,items,currency_code,delivery_fee_minor,driver_payout_minor,platform_fee_minor,quoted_distance_meters,currency_exponent,driver_payment_method,created_at,status")
        .in("id", deliveryIds)
        .eq("status", "searching")
        .is("assigned_driver_user_id", null);
      if (deliveryError) return json({ error: "Unable to load your assigned delivery details." }, 500);
      const offerByDelivery = new Map(offerRows.map((offer) => [offer.delivery_order_id, offer]));
      availableDeliveries = (deliveries ?? []).map((order) => {
        const offer = offerByDelivery.get(order.id);
        return {
          ...order,
          offer_expires_at: offer?.expires_at ?? null,
          offer_distance_km: offer?.distance_km ?? null,
          pickup_distance_km: offer?.distance_km ?? null,
          offer_number: offer?.offer_number ?? null,
          offered_service_code: offer?.service_code ?? null,
        };
      });
    }
  }

  let activeRidePayload = activeRide ?? null;
  if (activeRidePayload?.payment_method_id) {
    const { data: selectedPaymentMethod } = await admin.from("driver_payment_methods")
      .select("id,name,payment_type,account_name,account_number,instructions")
      .eq("id", activeRidePayload.payment_method_id).eq("driver_user_id", userId).maybeSingle();
    activeRidePayload = { ...activeRidePayload, payment_method_details: selectedPaymentMethod ?? null };
  }
  if (activeRidePayload?.payment_proof_path) {
    const { data: signedProof, error: signedProofError } = await admin.storage
      .from("ober-ride-payment-proofs")
      .createSignedUrl(activeRidePayload.payment_proof_path, 3600);
    activeRidePayload = {
      ...activeRidePayload,
      payment_proof_url: signedProof?.signedUrl ?? null,
      payment_proof_error: signedProofError?.message ?? null,
    };
  }

  return json({
    approved: true,
    driver_name: driverName,
    profile,
    vehicles: vehicles ?? [],
    active_ride: activeRidePayload,
    available_rides: availableRides,
    active_delivery: activeDelivery,
    available_deliveries: availableDeliveries,
    wallet_balance_minor: balance,
    wallet_balance_usdt_micro: Number(wallet?.balance_usdt_micro ?? 0),
    wallet_currency_code: walletCurrency,
    wallet_currency_exponent: walletCurrencyExponent,
    can_receive_rides: canReceiveRides,
    wallet_message: walletMessage || undefined,
    driver_dispatch_radius_km: radius,
    driver_location_recorded_at: liveLocation?.recorded_at ?? null,
  });
});
