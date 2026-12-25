import { isCancellationConfirmed } from "./ride-cancel";
import { getCurrentSession, supabaseConfig, type OberSession } from "./auth";
import type { SelectedLocation } from "../components/AddressSearch";
import { toSpanishMessage } from "./locale";

export type OberServiceCode = "taxi" | "moto_taxi" | "delivery" | "package";
export type TaxiVehicleCategory = "economico" | "estandar" | "comfort" | "xl" | "premium";

export type OnlineDriverLocation = {
  id: string;
  label: string;
  latitude: number;
  longitude: number;
  vehicleType?: OberServiceCode;
};

export async function loadOnlineDrivers(): Promise<OnlineDriverLocation[]> {
  const { url, key } = supabaseConfig();
  const response = await fetch(`${url}/functions/v1/online-drivers`, {
    method: "GET",
    headers: { apikey: key },
  });
  const data = await response.json().catch(() => ({})) as {
    drivers?: OnlineDriverLocation[];
    error?: string;
  };
  if (!response.ok) throw new Error(data.error || "No se pudo actualizar el mapa de conductores.");
  return Array.isArray(data.drivers) ? data.drivers : [];
}

export type FareQuote = {
  id: string;
  amount_minor: number;
  currency_code: string;
  currency_exponent: number;
  distance_meters: number;
  duration_seconds: number;
  expires_at: string;
  surge_multiplier?: number;
  surge_reason?: string;
  surge_zone_key?: string | null;
  traffic_aware?: boolean;
  routing_provider?: "osrm" | "google_routes";
  vehicle_category?: TaxiVehicleCategory;
};

export type RideBookingResult = {
  ride_id: string;
  status: "requested";
};

async function invoke<T>(name: string, session: OberSession, body: Record<string, unknown>): Promise<T> {
  const { url, key } = supabaseConfig();
  const response = await fetch(`${url}/functions/v1/${name}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      apikey: key,
      Authorization: `Bearer ${session.access_token}`,
    },
    body: JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({})) as { error?: string; quote?: FareQuote; ride_id?: string; status?: string };
  if (!response.ok) throw new Error(toSpanishMessage(data.error, `No se pudo completar ${name}.`));
  return data as T;
}

export async function requestFareQuote(input: {
  session: OberSession;
  countryCode: string;
  cityId?: string | null;
  serviceCode: OberServiceCode;
  currencyCode: string;
  pickup: SelectedLocation;
  destination: SelectedLocation;
  vehicleCategory?: TaxiVehicleCategory;
}): Promise<FareQuote> {
  const result = await invoke<{ quote?: FareQuote }>("create-fare-quote", input.session, {
    country_code: input.countryCode,
    city_id: input.cityId ?? null,
    service_code: input.serviceCode,
    ...(input.serviceCode === "taxi" ? { vehicle_category: input.vehicleCategory ?? "economico" } : {}),
    currency_code: input.currencyCode,
    origin: { latitude: input.pickup.latitude, longitude: input.pickup.longitude },
    destination: { latitude: input.destination.latitude, longitude: input.destination.longitude },
  });
  if (!result.quote?.id) throw new Error("El servicio de tarifas no devolvió una cotización válida.");
  return result.quote;
}

export async function createRideFromQuote(input: {
  session: OberSession;
  quoteId: string;
  pickup: SelectedLocation;
  destination: SelectedLocation;
  passengerCount?: number;
  paymentMethod?: "cash" | "bank_transfer" | "millas";
  packageDetails?: { description: string; pickup_instructions?: string; delivery_instructions?: string; recipient_name: string; recipient_phone: string };
}): Promise<RideBookingResult> {
  const result = await invoke<RideBookingResult>("create-ride", input.session, {
    fare_quote_id: input.quoteId,
    pickup_label: input.pickup.label,
    pickup: { latitude: input.pickup.latitude, longitude: input.pickup.longitude },
    destination_label: input.destination.label,
    destination: { latitude: input.destination.latitude, longitude: input.destination.longitude },
    passenger_count: input.passengerCount ?? 1,
    payment_method: input.paymentMethod ?? "cash",
    ...(input.packageDetails ? { package_details: input.packageDetails } : {}),
    ...(input.destination.logoUrl ? { destination_merchant: { name: input.destination.merchantName || input.destination.label, logo_url: input.destination.logoUrl } } : {}),
  });
  if (!result.ride_id || result.status !== "requested") {
    throw new Error("La reserva no devolvió un viaje válido.");
  }
  return result;
}


export type MarketCountry = { code: string; name: string; default_currency_code: string | null; phone_calling_code?: string | null };
export type MarketCity = { id: string; country_code: string; name: string; currency_code: string | null };
export type MarketCurrency = { code: string; name: string; symbol: string; minor_unit: number };
export type MarketCatalog = { countries: MarketCountry[]; cities: MarketCity[]; currencies: MarketCurrency[] };
export type MarketContext = {
  detected: boolean;
  country_code: string | null;
  country?: MarketCountry | null;
  market_enabled?: boolean;
  enabled_service_codes?: OberServiceCode[];
  currency_code?: string | null;
  locale: string;
  settlement_currency_code?: string | null;
  accepted_driver_currency_codes?: string[];
};
export type AdminMarketSettings = {
  platform: { settlement_currency_code: string; default_locale: string } | null;
  countries: (MarketCountry & { default_locale: string; is_enabled: boolean })[];
  currencies: MarketCurrency[];
  markets: { country_code: string; is_enabled: boolean; default_currency_code: string; settlement_currency_code: string; accepted_driver_currency_codes: string[]; default_locale: string; driver_dispatch_radius_km?: number }[];
};

export async function loadMarketContext(session?: OberSession | null): Promise<MarketContext> {
  const { url, key } = supabaseConfig();
  const response = await fetch(`${url}/functions/v1/market-context`, {
    headers: { apikey: key, ...(session ? { Authorization: `Bearer ${session.access_token}` } : {}) },
  });
  const data = await response.json().catch(() => ({})) as MarketContext & { error?: string };
  if (!response.ok) throw new Error(toSpanishMessage(data.error, "No se pudo detectar el mercado."));
  return data;
}

export async function saveProfileLocale(session: OberSession, locale: string): Promise<void> {
  const { url, key } = supabaseConfig();
  const response = await fetch(`${url}/rest/v1/profiles?id=eq.${encodeURIComponent(session.user.id)}`, {
    method: "PATCH",
    headers: { apikey: key, Authorization: `Bearer ${session.access_token}`, "Content-Type": "application/json", Prefer: "return=minimal" },
    body: JSON.stringify({ locale, updated_at: new Date().toISOString() }),
  });
  if (!response.ok) throw new Error("No se pudo guardar tu idioma.");
}

export async function loadAdminMarketSettings(session: OberSession): Promise<AdminMarketSettings> {
  const { url, key } = supabaseConfig();
  const response = await fetch(`${url}/functions/v1/manage-market-settings`, { headers: { apikey: key, Authorization: `Bearer ${session.access_token}` } });
  const data = await response.json().catch(() => ({})) as AdminMarketSettings & { error?: string };
  if (!response.ok) throw new Error(toSpanishMessage(data.error, "No se pudo cargar la configuración de mercados."));
  return data;
}

export async function saveAdminMarketSettings(session: OberSession, payload: Record<string, unknown>): Promise<void> {
  const result = await invoke<{ error?: string }>("manage-market-settings", session, payload);
  if (result.error) throw new Error(result.error);
}

export async function setDriverCurrency(session: OberSession, currencyCode: string): Promise<void> {
  await invoke("set-driver-currency", session, { currency_code: currencyCode });
}

export async function loadMarketCatalog(): Promise<MarketCatalog> {
  const { url, key } = supabaseConfig();
  async function read<T>(table: string, select: string): Promise<T[]> {
    const response = await fetch(`${url}/rest/v1/${table}?select=${encodeURIComponent(select)}&order=name.asc`, {
      headers: { apikey: key, Authorization: `Bearer ${key}` },
    });
    if (!response.ok) throw new Error("No se pudo cargar el catálogo de países y monedas.");
    return await response.json() as T[];
  }
  const [countries, cities, currencies] = await Promise.all([
    read<MarketCountry>("countries", "code,name,default_currency_code"),
    read<MarketCity>("cities", "id,country_code,name,currency_code"),
    read<MarketCurrency>("currencies", "code,name,symbol,minor_unit"),
  ]);
  return { countries, cities, currencies };
}


export async function changeRidePaymentMethod(input: { session: OberSession; rideId: string; paymentMethodId: string }): Promise<void> {
  await invoke<{ ride: { id: string } }>("change-ride-payment-method", input.session, {
    ride_id: input.rideId,
    payment_method_id: input.paymentMethodId,
  });
}

export async function retryRideWithCash(input: { session: OberSession; rideId: string }): Promise<void> {
  await invoke<{ ride: { ride_id: string; payment_method: "cash"; status: string } }>(
    "change-ride-payment-method",
    input.session,
    { ride_id: input.rideId, retry_cash: true },
  );
}

export async function loadCustomerActiveRide(session: OberSession): Promise<DriverRide | null> {
  const { url, key } = supabaseConfig();
  const query = new URLSearchParams({
    select: "id,status,service_code,payment_method,payment_method_id,payment_status,payment_proof_path,driver_user_id,vehicle_id,pickup_label,pickup_latitude,pickup_longitude,destination_label,destination_latitude,destination_longitude,currency_code,estimated_fare_minor,currency_exponent,passenger_count,requested_at",
    customer_user_id: "eq." + session.user.id,
    status: "in.(requested,searching,no_driver,accepted,driver_arriving,in_progress)",
    order: "requested_at.desc",
    limit: "1",
  });
  const response = await fetch(`${url}/rest/v1/ride_requests?${query.toString()}`, {
    headers: { apikey: key, Authorization: `Bearer ${session.access_token}` },
  });
  if (!response.ok) throw new Error("No se pudo consultar el estado de tu viaje.");
  const rides = await response.json() as DriverRide[];
  const ride = rides[0];
  if (!ride) return null;
  if (ride.driver_user_id) {
    try {
      const details = await invoke<{ driver?: DriverRide["driver_details"]; eta_minutes?: number | null }>("customer-ride-details", session, { ride_id: ride.id });
      return { ...ride, driver_details: details.driver ?? null, eta_minutes: details.eta_minutes ?? null };
    } catch { return ride; }
  }
  return ride;
}

export type DriverRide = {
  id: string;
  status: string;
  service_code: string;
  payment_method?: "cash" | "bank_transfer" | "millas";
  payment_method_id?: string | null;
  payment_method_details?: { id: string; name: string; payment_type: string; account_name: string | null; account_number: string | null; instructions: string | null } | null;
  payment_status?: "unpaid" | "pending_review" | "rejected" | "paid";
  payment_proof_path?: string | null;
  payment_proof_url?: string | null;
  payment_proof_error?: string | null;
  pickup_label: string;
  package_details?: { description?: string; pickup_instructions?: string; delivery_instructions?: string; recipient_name?: string; recipient_phone?: string; caller_name?: string; caller_phone?: string; destination_merchant?: { name?: string; logo_url?: string }; corporate_dispatch?: { company_id?: string; created_by?: string; dispatch_mode?: "fleet" | "driver"; selected_driver_user_id?: string | null } } | null;
  pickup_latitude: number;
  pickup_longitude: number;
  destination_label: string;
  destination_latitude: number;
  destination_longitude: number;
  currency_code: string | null;
  estimated_fare_minor: number | null;
  currency_exponent: number | null;
  passenger_count: number | null;
  customer_details?: { display_name: string; profile_photo_url: string | null; gender: string | null } | null;
  requested_at: string;
  offer_expires_at?: string | null;
  offer_distance_km?: number | null;
  city_id?: string | null;
  driver_user_id?: string | null;
  vehicle_id?: string | null;
  eta_minutes?: number | null;
  driver_details?: { display_name: string; rating: number | null; completed_trips: number; profile_photo_url: string | null; cover_photo_url: string | null; vehicle_side_photo_url: string | null; vehicle_photo_url: string | null; vehicle: { vehicle_type: string; make: string; model: string; model_year: number; color: string; registration_number: string } | null; payment_methods?: { id: string; name: string; payment_type: string; account_name: string | null; account_number: string | null; instructions: string | null }[] } | null;
};

/**
 * Google Maps universal directions URL. Google Maps opens the installed app
 * when available and otherwise falls back to its web navigation experience.
 * Before pickup, navigate to the pickup point; once the trip starts, navigate
 * to the passenger's final destination.
 */
export function getGoogleMapsNavigationUrl(ride: Pick<DriverRide,
  "status" | "pickup_latitude" | "pickup_longitude" | "destination_latitude" | "destination_longitude" | "pickup_label" | "destination_label"
>): string {
  const useFinalDestination = ride.status === "in_progress";
  const latitude = Number(useFinalDestination ? ride.destination_latitude : ride.pickup_latitude);
  const longitude = Number(useFinalDestination ? ride.destination_longitude : ride.pickup_longitude);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude) ||
      latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) {
    throw new Error("Las coordenadas de navegación no son válidas.");
  }
  // Keep a universal Google Maps URL with a "destination" parameter.
  // The Android intent launcher consumes this parameter to open turn-by-turn
  // navigation in the Maps app, while Chrome/Safari can use the same URL as
  // a browser fallback. Returning google.navigation: here would break callers
  // that read the "destination" query parameter and silently cancel navigation.
  const params = new URLSearchParams({
    api: "1",
    destination: latitude + "," + longitude,
    travelmode: "driving",
    dir_action: "navigate",
  });
  return "https://www.google.com/maps/dir/?" + params.toString();
}


/** URI nativa de Google Maps para abrir navegación giro a giro en Android. */
export function getGoogleMapsNavigationUri(ride: Pick<DriverRide,
  "status" | "pickup_latitude" | "pickup_longitude" | "destination_latitude" | "destination_longitude"
>): string {
  const useFinalDestination = ride.status === "in_progress";
  const latitude = Number(useFinalDestination ? ride.destination_latitude : ride.pickup_latitude);
  const longitude = Number(useFinalDestination ? ride.destination_longitude : ride.pickup_longitude);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude) ||
      latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) {
    throw new Error("Las coordenadas de navegación no son válidas.");
  }
  return "google.navigation:q=" + encodeURIComponent(latitude + "," + longitude) + "&mode=d";
}


export type PendingDriverRating = {
  ride_id: string;
  driver_user_id: string;
  service_code: OberServiceCode;
  completed_at: string;
  driver_name: string;
  driver_rating: number | null;
  completed_trips: number;
};

export async function loadPendingDriverRating(session: OberSession): Promise<PendingDriverRating | null> {
  const { url, key } = supabaseConfig();
  const response = await fetch(`${url}/rest/v1/rpc/ober_get_pending_driver_rating`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      apikey: key,
      Authorization: `Bearer ${session.access_token}`,
    },
    body: "{}",
  });
  const data = await response.json().catch(() => null) as PendingDriverRating | null | { message?: string };
  if (!response.ok) throw new Error(toSpanishMessage((data as { message?: string } | null)?.message, "No se pudo consultar la calificación pendiente."));
  return data && "ride_id" in data ? data as PendingDriverRating : null;
}

export async function submitDriverRating(input: {
  session: OberSession;
  rideId: string;
  rating: number;
  comment?: string;
}): Promise<{ success: boolean; driver_rating: number; rating_count: number }> {
  const { url, key } = supabaseConfig();
  const response = await fetch(`${url}/rest/v1/rpc/ober_submit_driver_rating`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      apikey: key,
      Authorization: `Bearer ${input.session.access_token}`,
    },
    body: JSON.stringify({
      p_ride_id: input.rideId,
      p_rating: input.rating,
      p_comment: input.comment?.trim() || null,
    }),
  });
  const data = await response.json().catch(() => ({})) as { success?: boolean; driver_rating?: number; rating_count?: number; message?: string };
  if (!response.ok || !data.success) throw new Error(toSpanishMessage(data.message, "No se pudo guardar tu calificación."));
  return {
    success: true,
    driver_rating: Number(data.driver_rating),
    rating_count: Number(data.rating_count),
  };
}


export type DriverVehicle = {
  id: string;
  service_code: string;
  vehicle_type: string | null;
  make: string | null;
  model: string | null;
  model_year: number | null;
  color: string | null;
  registration_number: string | null;
  verification_status: string;
  is_active: boolean;
};

export type DriverProfile = {
  user_id: string;
  country_code: string;
  city_id: string | null;
  onboarding_status: string;
  availability_status: string;
  completed_trips: number | null;
  rating: number | null;
  payout_currency_code?: string | null;
  accepted_currency_codes?: string[];
  initial_approved_at?: string | null;
  completion_deadline_at?: string | null;
  completion_completed_at?: string | null;
};

export type ExternalDelivery = {
  id: string;
  external_order_id: string;
  store_name: string;
  customer_name: string;
  customer_phone?: string;
  pickup_address: string;
  pickup_latitude: number;
  pickup_longitude: number;
  delivery_address: string;
  delivery_latitude: number;
  delivery_longitude: number;
  items: { name?: string; quantity?: number }[];
  currency_code: string;
  delivery_fee_minor: number;
  driver_payout_minor?: number;
  platform_fee_minor?: number;
  quoted_distance_meters?: number;
  currency_exponent: number;
  driver_payment_method: "cash" | "bank_transfer";
  driver_payment_status?: string;
  status?: "accepted" | "at_pickup" | "picked_up" | "in_transit" | "delivered";
  pickup_distance_km?: number;
  assigned_vehicle_id?: string | null;
  created_at: string;
};

export type DriverDashboard = {
  approved: boolean;
  driver_name?: string;
  profile: DriverProfile | null;
  vehicles: DriverVehicle[];
  active_ride: DriverRide | null;
  available_rides: DriverRide[];
  active_delivery: ExternalDelivery | null;
  available_deliveries: ExternalDelivery[];
  wallet_balance_minor?: number;
  wallet_currency_code?: string;
  wallet_currency_exponent?: number;
  can_receive_rides?: boolean;
  wallet_message?: string;
  driver_dispatch_radius_km?: number;
  driver_location_recorded_at?: string | null;
};

export type RideAction = "accept" | "decline" | "arrive" | "start" | "complete" | "cancel";

export async function loadDriverDashboard(session: OberSession): Promise<DriverDashboard> {
  const { url, key } = supabaseConfig();

  const requestDashboard = async (accessToken: string): Promise<Response> => {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 12000);
    try {
      return await fetch(`${url}/functions/v1/driver-dashboard`, {
        method: "GET",
        headers: { apikey: key, Authorization: `Bearer ${accessToken}` },
        signal: controller.signal,
        cache: "no-store",
      });
    } catch (error) {
      if (controller.signal.aborted) throw new Error("La conexión está tardando demasiado. Comprueba tu internet e inténtalo de nuevo.");
      throw error;
    } finally {
      window.clearTimeout(timeout);
    }
  };

  let response = await requestDashboard(session.access_token);
  // A driver's stored access token can be rejected after session rotation on
  // another tab/device. Refresh once and retry instead of leaving the app on
  // the permanent "Reintentar" screen.
  if (response.status === 401) {
    const refreshed = await getCurrentSession(true, session.access_token, true);
    if (!refreshed || refreshed.access_token === session.access_token) {
      throw new Error("No se pudo renovar la conexión del conductor. Ober conservará tu sesión y volverá a intentarlo automáticamente.");
    }
    session.access_token = refreshed.access_token;
    session.refresh_token = refreshed.refresh_token;
    if (refreshed.expires_at === undefined) delete session.expires_at;
    else session.expires_at = refreshed.expires_at;
    session.user = refreshed.user;
    response = await requestDashboard(refreshed.access_token);
    if (response.status === 401) {
      // Do not erase the driver's session because of a background dashboard 401.
      throw new Error("No se pudo renovar la conexión del conductor. Ober conservará tu sesión y volverá a intentarlo automáticamente.");
    }
  }

  const data = await response.json().catch(() => ({})) as Partial<DriverDashboard> & { error?: string };
  if (!response.ok) throw new Error(toSpanishMessage(data.error, "No se pudo cargar tu panel de conductor."));
  const dashboard: DriverDashboard = {
    approved: Boolean(data.approved),
    ...(typeof data.driver_name === "string" ? { driver_name: data.driver_name.trim() } : {}),
    profile: data.profile ?? null,
    vehicles: Array.isArray(data.vehicles) ? data.vehicles : [],
    active_ride: data.active_ride ?? null,
    available_rides: Array.isArray(data.available_rides) ? data.available_rides : [],
    active_delivery: data.active_delivery ?? null,
    available_deliveries: Array.isArray(data.available_deliveries) ? data.available_deliveries : [],
    wallet_balance_minor: Number(data.wallet_balance_minor ?? 0),
    can_receive_rides: Boolean(data.can_receive_rides),
    driver_dispatch_radius_km: Number(data.driver_dispatch_radius_km ?? 25),
    driver_location_recorded_at: data.driver_location_recorded_at ?? null,
  };
  if (data.wallet_currency_code !== undefined) dashboard.wallet_currency_code = data.wallet_currency_code;
  if (data.wallet_currency_exponent !== undefined) dashboard.wallet_currency_exponent = Number(data.wallet_currency_exponent);
  if (data.wallet_message !== undefined) dashboard.wallet_message = data.wallet_message;
  return dashboard;
}


export type ExternalDeliveryAction = "accept" | "decline" | "arrive" | "picked_up" | "start_delivery" | "delivered" | "payment_received";
export async function actOnExternalDelivery(input: {
  session: OberSession;
  orderId: string;
  action: ExternalDeliveryAction;
}): Promise<void> {
  await invoke("driver-external-delivery-action", input.session, {
    order_id: input.orderId,
    action: input.action,
  });
}

export async function setDriverAvailability(
  session: OberSession,
  available: boolean,
  location?: { latitude: number; longitude: number; headingDegrees?: number | null; speedMps?: number | null },
): Promise<void> {
  await invoke("set-driver-availability", session, {
    available,
    ...(location ? {
      latitude: location.latitude,
      longitude: location.longitude,
      heading_degrees: location.headingDegrees ?? null,
      speed_mps: location.speedMps ?? null,
    } : {}),
  });
}

export async function updateDriverLocation(
  session: OberSession,
  location: { latitude: number; longitude: number; headingDegrees?: number | null; speedMps?: number | null },
  rideId?: string | null,
  deliveryOrderId?: string | null,
): Promise<void> {
  await invoke("update-driver-location", session, {
    ride_id: rideId ?? null,
    delivery_order_id: deliveryOrderId ?? null,
    latitude: location.latitude,
    longitude: location.longitude,
    heading_degrees: location.headingDegrees ?? null,
    speed_mps: location.speedMps ?? null,
  });
}

export async function transitionRide(input: {
  session: OberSession;
  rideId: string;
  action: RideAction;
  vehicleId?: string | null;
}): Promise<{ result?: unknown }> {
  const response = await invoke<{ result?: unknown }>("transition-ride", input.session, {
    ride_id: input.rideId,
    action: input.action,
    vehicle_id: input.vehicleId ?? null,
  });
  // A cancellation counts only when the server says this ride is cancelled.
  if (input.action === "cancel" && !isCancellationConfirmed(response, input.rideId)) {
    throw new Error("No pudimos confirmar la cancelación del viaje. Inténtalo nuevamente.");
  }
  return response;
}

export async function uploadRidePaymentProof(input: { session: OberSession; rideId: string; file: File }): Promise<string> {
  const { url, key } = supabaseConfig();
  const safeName = input.file.name.replace(/[^a-zA-Z0-9._-]/g, "_").slice(-100) || "comprobante";
  const path = input.session.user.id + "/" + input.rideId + "/" + Date.now() + "-" + safeName;
  const upload = await fetch(url + "/storage/v1/object/ober-ride-payment-proofs/" +
    input.session.user.id + "/" + input.rideId + "/" + encodeURIComponent(path.split("/").pop()!), {
    method: "POST",
    headers: {
      apikey: key,
      Authorization: "Bearer " + input.session.access_token,
      "Content-Type": input.file.type || "application/octet-stream",
      "x-upsert": "false",
    },
    body: input.file,
  });
  if (!upload.ok) {
    const detail = await upload.json().catch(() => ({})) as { message?: string };
    throw new Error(detail.message || "No se pudo cargar el comprobante.");
  }
  return path;
}

export async function submitRidePaymentProof(input: { session: OberSession; rideId: string; proofPath: string }): Promise<void> {
  await invoke("submit-ride-payment-proof", input.session, {
    ride_id: input.rideId,
    proof_path: input.proofPath,
  });
}

export async function reviewRidePayment(input: {
  session: OberSession;
  rideId: string;
  approve: boolean;
  note?: string;
}): Promise<void> {
  await invoke("review-ride-payment", input.session, {
    ride_id: input.rideId,
    approve: input.approve,
    note: input.note ?? null,
  });
}


export type AdminFareRate = {
  id: string;
  country_code: string;
  city_id: string | null;
  service_code: OberServiceCode;
  currency_code: string;
  currency_exponent: number;
  base_fare_minor: number;
  booking_fee_minor: number;
  per_kilometer_minor: number;
  per_minute_minor: number;
  minimum_fare_minor: number;
  rounding_increment_minor: number;
  surge_multiplier: number;
  is_active: boolean;
};

export async function loadAdminFareRates(session: OberSession): Promise<AdminFareRate[]> {
  const { url, key } = supabaseConfig();
  const response = await fetch(`${url}/functions/v1/manage-fare-rates`, {
    method: "GET",
    headers: { apikey: key, Authorization: `Bearer ${session.access_token}` },
  });
  const data = await response.json().catch(() => ({})) as { rates?: AdminFareRate[]; error?: string };
  if (!response.ok) throw new Error(toSpanishMessage(data.error, "No se pudieron cargar las tarifas."));
  return (data.rates ?? []).map((rate) => ({
    ...rate,
    base_fare_minor: Number(rate.base_fare_minor),
    booking_fee_minor: Number(rate.booking_fee_minor),
    per_kilometer_minor: Number(rate.per_kilometer_minor),
    per_minute_minor: Number(rate.per_minute_minor),
    minimum_fare_minor: Number(rate.minimum_fare_minor),
    rounding_increment_minor: Number(rate.rounding_increment_minor),
    surge_multiplier: Number(rate.surge_multiplier),
  }));
}

export async function createAdminFareRate(session: OberSession, rate: Omit<AdminFareRate, "id">): Promise<AdminFareRate> {
  const result = await invoke<{ rate?: AdminFareRate }>("manage-fare-rates", session, rate as unknown as Record<string, unknown>);
  if (!result.rate) throw new Error("El servidor no devolvió la nueva tarifa.");
  return result.rate;
}

export async function saveAdminFareRate(session: OberSession, rate: AdminFareRate): Promise<AdminFareRate> {
  const result = await invoke<{ rate?: AdminFareRate }>("manage-fare-rates", session, rate as unknown as Record<string, unknown>);
  if (!result.rate) throw new Error("El servidor no devolvió la tarifa actualizada.");
  return result.rate;
}


export type PublicFareCard = {
  id: string;
  country_code: string;
  city_id: string | null;
  service_code: OberServiceCode;
  currency_code: string;
  currency_exponent: number;
  base_fare_minor: number;
  booking_fee_minor: number;
  per_kilometer_minor: number;
  per_minute_minor: number;
  minimum_fare_minor: number;
  rounding_increment_minor: number;
  surge_multiplier: number;
  is_active: boolean;
  effective_from: string;
  effective_until: string | null;
};

export async function loadPublicFareCards(countryCode: string): Promise<PublicFareCard[]> {
  const { url, key } = supabaseConfig();
  const query = new URLSearchParams({
    select: "id,country_code,city_id,service_code,currency_code,currency_exponent,base_fare_minor,booking_fee_minor,per_kilometer_minor,per_minute_minor,minimum_fare_minor,rounding_increment_minor,surge_multiplier,is_active,effective_from,effective_until",
    country_code: "eq." + countryCode,
    is_active: "eq.true",
    effective_from: "lte." + new Date().toISOString(),
    order: "effective_from.desc",
  });
  const response = await fetch(`${url}/rest/v1/fare_rate_cards?${query.toString()}`, {
    headers: { apikey: key, Authorization: `Bearer ${key}` },
  });
  if (!response.ok) throw new Error("No se pudieron cargar las tarifas vigentes.");
  const rows = await response.json() as PublicFareCard[];
  const now = Date.now();
  return rows.filter((rate) => !rate.effective_until || new Date(rate.effective_until).getTime() > now);
}
