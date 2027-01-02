import { useCallback, useEffect, useState, type FormEvent } from "react";
import type { OberSession } from "../lib/auth";
import { getCurrentSession, supabaseConfig } from "../lib/auth";
import { LiveMap, type MapLocation } from "./LiveMap";
import { AddressSearch, type SelectedLocation } from "./AddressSearch";
import { loadMarketCatalog, requestFareQuote, type FareQuote } from "../lib/ride";

type Member = { id: string; driver_user_id: string; status: string; invited_at: string };
type Driver = { id: string; display_name: string; phone_e164: string | null };
type Vehicle = { id: string; driver_user_id: string; service_code: string; vehicle_category?: string | null; make: string | null; model: string | null; registration_number: string | null; is_active: boolean; verification_status: string };
type Location = { driver_user_id: string; latitude: number; longitude: number; recorded_at: string; ride_id?: string | null; external_delivery_order_id?: string | null };
type DriverProfile = { user_id: string; onboarding_status: string; availability_status: string; archived_at: string | null };
type ActiveRide = { id: string; driver_user_id: string; status: string; pickup_label: string; pickup_latitude: number | null; pickup_longitude: number | null; destination_label: string; destination_latitude: number | null; destination_longitude: number | null; passenger_count: number; service_code: string; requested_at: string };
type ActiveDelivery = { id: string; assigned_driver_user_id: string; status: string; store_name: string | null; pickup_address: string | null; pickup_latitude: number | null; pickup_longitude: number | null; delivery_address: string | null; delivery_latitude: number | null; delivery_longitude: number | null; created_at: string };
type Assignment = { id: string; driver_user_id: string; vehicle_id: string; status: string };
type Company = { id: string; company_name: string; country_code: string; status: string };
type CorporateRide = { id: string; status: string; service_code: string; vehicle_category: string | null; pickup_label: string; destination_label: string; requested_at: string; estimated_fare_minor: number | null; currency_code: string | null; currency_exponent: number | null; package_details: Record<string, unknown>; driver_user_id: string | null };
type Fleet = { company: Company | null; memberships: Member[]; drivers: Driver[]; vehicles: Vehicle[]; locations: Location[]; assignments: Assignment[]; driverProfiles: DriverProfile[]; rides: ActiveRide[]; deliveries: ActiveDelivery[]; corporateRides: CorporateRide[] };

export function OberCorporateFleetPanel({ session, enabled }: { session: OberSession; enabled: boolean }) {
  const [fleet, setFleet] = useState<Fleet>({ company: null, memberships: [], drivers: [], vehicles: [], locations: [], assignments: [], driverProfiles: [], rides: [], deliveries: [], corporateRides: [] });
  const [selectedDriverId, setSelectedDriverId] = useState<string>("");
  const [email, setEmail] = useState("");
  const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [dispatchMode, setDispatchMode] = useState<"fleet" | "driver">("fleet");
  const [dispatchServiceCode, setDispatchServiceCode] = useState<"taxi" | "moto_taxi" | "delivery" | "package">("taxi");
  const [dispatchVehicleCategory, setDispatchVehicleCategory] = useState("economico");
  const [dispatchDriverId, setDispatchDriverId] = useState("");
  const [pickupText, setPickupText] = useState("");
  const [destinationText, setDestinationText] = useState("");
  const [pickupPoint, setPickupPoint] = useState<SelectedLocation | null>(null);
  const [destinationPoint, setDestinationPoint] = useState<SelectedLocation | null>(null);
  const [callerName, setCallerName] = useState("");
  const [callerPhone, setCallerPhone] = useState("");
  const [recipientName, setRecipientName] = useState("");
  const [recipientPhone, setRecipientPhone] = useState("");
  const [packageDescription, setPackageDescription] = useState("");
  const [pickupInstructions, setPickupInstructions] = useState("");
  const [deliveryInstructions, setDeliveryInstructions] = useState("");
  const [farePreview, setFarePreview] = useState("");
  const [fareQuote, setFareQuote] = useState<FareQuote | null>(null);
  const [fareLoading, setFareLoading] = useState(false);
  const [historyLoaded, setHistoryLoaded] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(false);

  const request = useCallback(async (method = "GET", body?: Record<string, unknown>, includeHistory = false) => {
    const current = await getCurrentSession();
    const { url, key } = supabaseConfig();
    const response = await fetch(url + "/functions/v1/manage-ober-corporate-fleet" + (includeHistory ? "?include_history=1" : ""), {
      method,
      headers: { apikey: key, Authorization: "Bearer " + (current?.access_token ?? session.access_token), "Content-Type": "application/json" },
      ...(body ? { body: JSON.stringify(body) } : {}),
      cache: "no-store",
    });
    const data = await response.json().catch(() => null);
    if (!response.ok) throw new Error(data?.error || "No se pudo completar la operación.");
    return data;
  }, [session.access_token]);

  const refresh = useCallback(async () => {
    if (!enabled) return;
    setLoading(true);
    try {
      const data = await request();
      setFleet(current => ({ company: data.company ?? null, memberships: data.memberships ?? [], drivers: data.drivers ?? [], vehicles: data.vehicles ?? [], locations: data.locations ?? [], assignments: data.assignments ?? [], driverProfiles: data.driverProfiles ?? [], rides: data.rides ?? [], deliveries: data.deliveries ?? [], corporateRides: current.corporateRides }));
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "No se pudo cargar la flota.");
    } finally {
      setLoading(false);
    }
  }, [enabled, request]);

  const loadCorporateHistory = useCallback(async () => {
    if (!enabled || historyLoaded || historyLoading) return;
    setHistoryLoading(true);
    try {
      const data = await request("GET", undefined, true);
      setFleet(current => ({ ...current, corporateRides: data.corporateRides ?? [] }));
      setHistoryLoaded(true);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "No se pudo cargar el historial corporativo.");
    } finally {
      setHistoryLoading(false);
    }
  }, [enabled, historyLoaded, historyLoading, request]);

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") void refresh(); }, 10000);
    return () => window.clearInterval(timer);
  }, [refresh]);

  const registeredFleetDrivers = fleet.memberships.filter((member) => member.status === "active");
  const eligibleAssignedVehicles = fleet.assignments.filter((assignment) => assignment.status === "active").flatMap((assignment) => {
    const vehicle = fleet.vehicles.find((item) => item.id === assignment.vehicle_id && item.driver_user_id === assignment.driver_user_id);
    return vehicle?.is_active && vehicle.verification_status === "approved" ? [vehicle] : [];
  });
  const corporateServiceOptions = [...new Set(eligibleAssignedVehicles.map((vehicle) => vehicle.service_code))]
    .filter((code): code is "taxi" | "moto_taxi" | "delivery" | "package" => ["taxi", "moto_taxi", "delivery", "package"].includes(code));
  const corporateTaxiCategories = [...new Set(eligibleAssignedVehicles.filter((vehicle) => vehicle.service_code === "taxi").map((vehicle) => vehicle.vehicle_category).filter((value): value is string => Boolean(value)))];
  useEffect(() => { if (corporateServiceOptions.length && !corporateServiceOptions.includes(dispatchServiceCode)) setDispatchServiceCode(corporateServiceOptions[0]!); }, [corporateServiceOptions.join(","), dispatchServiceCode]);
  useEffect(() => { if (corporateTaxiCategories.length && !corporateTaxiCategories.includes(dispatchVehicleCategory)) setDispatchVehicleCategory(corporateTaxiCategories[0]!); }, [corporateTaxiCategories.join(","), dispatchVehicleCategory]);
  const dispatchEligibleDrivers = registeredFleetDrivers.filter((member) => {
    const profile = fleet.driverProfiles.find((item) => item.user_id === member.driver_user_id);
    const fresh = fleet.locations.some((item) => item.driver_user_id === member.driver_user_id && Date.now() - new Date(item.recorded_at).getTime() <= 90000);
    const matchingVehicle = fleet.assignments.some((assignment) => assignment.driver_user_id === member.driver_user_id && assignment.status === "active" &&
      fleet.vehicles.some((vehicle) => vehicle.id === assignment.vehicle_id && vehicle.driver_user_id === member.driver_user_id &&
        vehicle.service_code === dispatchServiceCode && (dispatchServiceCode !== "taxi" || vehicle.vehicle_category === dispatchVehicleCategory) &&
        vehicle.is_active && vehicle.verification_status === "approved"));
    return profile?.onboarding_status === "approved" && !profile.archived_at && profile.availability_status === "available" && fresh && matchingVehicle;
  });
  useEffect(() => {
    let cancelled = false;
    if (!pickupPoint || !destinationPoint || !fleet.company || !corporateServiceOptions.includes(dispatchServiceCode) || (dispatchServiceCode === "taxi" && !corporateTaxiCategories.includes(dispatchVehicleCategory))) {
      setFareQuote(null);
      setFarePreview("");
      setFareLoading(false);
      return;
    }
    setFareLoading(true);
    setFareQuote(null);
    setFarePreview("Calculando tarifa de Ober…");
    void (async () => {
      try {
        const catalog = await loadMarketCatalog();
        const country = catalog.countries.find((item) => item.code === fleet.company?.country_code);
        const currencyCode = country?.default_currency_code;
        if (!currencyCode) throw new Error("La empresa no tiene una moneda predeterminada configurada.");
        const quote = await requestFareQuote({
          session, countryCode: fleet.company!.country_code, cityId: null,
          serviceCode: dispatchServiceCode, ...(dispatchServiceCode === "taxi" ? { vehicleCategory: dispatchVehicleCategory as any } : {}), currencyCode, pickup: pickupPoint, destination: destinationPoint,
        });
        if (cancelled) return;
        setFareQuote(quote);
        setFarePreview("Tarifa estimada por Ober: " + new Intl.NumberFormat("es-NI", {
          style: "currency", currency: quote.currency_code || "NIO",
        }).format(quote.amount_minor / Math.pow(10, quote.currency_exponent ?? 2)));
      } catch (error) {
        if (cancelled) return;
        setFareQuote(null);
        setFarePreview(error instanceof Error ? error.message : "No se pudo calcular la tarifa.");
      } finally {
        if (!cancelled) setFareLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [pickupPoint, destinationPoint, fleet.company?.country_code, session, dispatchServiceCode, dispatchVehicleCategory, corporateServiceOptions.join(","), corporateTaxiCategories.join(",")]);
  async function dispatchManualPackage(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (!fleet.company || !pickupPoint || !destinationPoint) {
      setNotice("Selecciona el punto de recogida y el destino en el buscador de ubicaciones.");
      return;
    }
    if (dispatchMode === "driver" && !dispatchEligibleDrivers.some((member) => member.driver_user_id === dispatchDriverId)) {
      setNotice("El chofer seleccionado no está habilitado para este servicio y categoría.");
      return;
    }
    setBusy(true);
    setNotice("");
    try {
      const quote = (fareQuote && new Date(fareQuote.expires_at).getTime() > Date.now() + 15000) ? fareQuote : await (async () => {
        const catalog = await loadMarketCatalog();
        const country = catalog.countries.find((item) => item.code === fleet.company?.country_code);
        const currencyCode = country?.default_currency_code;
        if (!currencyCode) throw new Error("La empresa no tiene una moneda predeterminada configurada.");
        return requestFareQuote({ session, countryCode: fleet.company!.country_code, cityId: null, serviceCode: dispatchServiceCode, ...(dispatchServiceCode === "taxi" ? { vehicleCategory: dispatchVehicleCategory as any } : {}), currencyCode, pickup: pickupPoint, destination: destinationPoint });
      })();
      const { url, key } = supabaseConfig();
      const current = await getCurrentSession();
      const response = await fetch(url + "/functions/v1/create-corporate-manual-package", {
        method: "POST",
        headers: { apikey: key, Authorization: "Bearer " + (current?.access_token ?? session.access_token), "Content-Type": "application/json" },
        body: JSON.stringify({
          fare_quote_id: quote.id,
          pickup_label: pickupPoint.label,
          pickup: { latitude: pickupPoint.latitude, longitude: pickupPoint.longitude },
          destination_label: destinationPoint.label,
          destination: { latitude: destinationPoint.latitude, longitude: destinationPoint.longitude },
          service_code: dispatchServiceCode,
          vehicle_category: dispatchServiceCode === "taxi" ? dispatchVehicleCategory : null,
          dispatch_mode: dispatchMode,
          selected_driver_user_id: dispatchMode === "driver" ? dispatchDriverId : null,
          package_details: dispatchServiceCode === "package" ? {
            description: packageDescription.trim(), pickup_instructions: pickupInstructions.trim(), delivery_instructions: deliveryInstructions.trim(),
            caller_name: callerName.trim(), caller_phone: callerPhone.trim(), recipient_name: recipientName.trim(), recipient_phone: recipientPhone.trim(),
          } : {},
        }),
        cache: "no-store",
      });
      const result = await response.json().catch(() => null);
      if (!response.ok) throw new Error(result?.error || "No se pudo crear la solicitud de entrega.");
      const amount = new Intl.NumberFormat("es-NI", { style: "currency", currency: quote.currency_code || "NIO" }).format(quote.amount_minor / Math.pow(10, quote.currency_exponent ?? 2));
      setFarePreview("Tarifa calculada por Ober: " + amount);
      setNotice(result.message || "Solicitud de entrega creada.");
      setFareQuote(null);
      setPickupText(""); setDestinationText(""); setPickupPoint(null); setDestinationPoint(null);
      setCallerName(""); setCallerPhone(""); setRecipientName(""); setRecipientPhone("");
      setPackageDescription(""); setPickupInstructions(""); setDeliveryInstructions(""); setDispatchDriverId("");
      await refresh();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "No se pudo crear la solicitud corporativa.");
    } finally {
      setBusy(false);
    }
  }

  async function invite(event: FormEvent) {
    event.preventDefault();
    if (!email.trim() || busy) return;
    setBusy(true);
    setNotice("");
    try {
      const result = await request("POST", { email: email.trim() });
      setEmail("");
      setNotice(result.message || "Invitación enviada.");
      await refresh();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "No se pudo enviar la invitación.");
    } finally {
      setBusy(false);
    }
  }

  async function revoke(id: string) {
    if (busy) return;
    setBusy(true);
    setNotice("");
    try {
      const result = await request("PATCH", { id });
      setNotice(result.message || "Vinculación finalizada.");
      await refresh();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "No se pudo finalizar la vinculación.");
    } finally {
      setBusy(false);
    }
  }

  const names = new Map(fleet.drivers.map((driver) => [driver.id, driver]));
  const profiles = new Map(fleet.driverProfiles.map((profile) => [profile.user_id, profile]));
  const assignedVehicleFor = (driverUserId: string) => {
    const assignment = fleet.assignments.find((item) => item.driver_user_id === driverUserId && item.status === "active");
    return assignment ? fleet.vehicles.find((vehicle) => vehicle.id === assignment.vehicle_id && vehicle.driver_user_id === driverUserId) : undefined;
  };
  const onlineDrivers: MapLocation[] = fleet.locations.filter((location) => Date.now() - new Date(location.recorded_at).getTime() <= 90000 && (() => { const vehicle = assignedVehicleFor(location.driver_user_id); return Boolean(vehicle?.is_active && vehicle.verification_status === "approved"); })()).map((location) => ({
    id: location.driver_user_id,
    label: names.get(location.driver_user_id)?.display_name || "Chofer de la empresa",
    latitude: Number(location.latitude),
    longitude: Number(location.longitude),
    vehicleType: assignedVehicleFor(location.driver_user_id)?.service_code || "taxi",
  })).filter((location) => Number.isFinite(location.latitude) && Number.isFinite(location.longitude));
  useEffect(() => {
    const currentIsVisible = onlineDrivers.some((driver) => driver.id === selectedDriverId);
    if (!currentIsVisible) setSelectedDriverId(onlineDrivers[0]?.id ?? "");
  }, [onlineDrivers, selectedDriverId]);
  const selectedVehicle = assignedVehicleFor(selectedDriverId);
  const selectedLocation = fleet.locations.find((location) => location.driver_user_id === selectedDriverId);
  const selectedRide = fleet.rides.find((ride) => ride.driver_user_id === selectedDriverId);
  const selectedDelivery = fleet.deliveries.find((delivery) => delivery.assigned_driver_user_id === selectedDriverId);
  const selectedService = selectedRide
    ? { kind: "ride" as const, phase: selectedRide.status === "in_progress" ? (selectedRide.service_code === "package" ? "En camino a entregar el paquete" : "En camino al destino") : (selectedRide.service_code === "package" ? "En camino a recoger el paquete" : "En camino a recoger al pasajero"), label: selectedRide.status === "in_progress" ? selectedRide.destination_label : selectedRide.pickup_label, latitude: selectedRide.status === "in_progress" ? selectedRide.destination_latitude : selectedRide.pickup_latitude, longitude: selectedRide.status === "in_progress" ? selectedRide.destination_longitude : selectedRide.pickup_longitude }
    : selectedDelivery
      ? { kind: "delivery" as const, phase: ["picked_up", "in_transit"].includes(selectedDelivery.status) ? "En camino al cliente" : "En camino al comercio", label: ["picked_up", "in_transit"].includes(selectedDelivery.status) ? selectedDelivery.delivery_address : selectedDelivery.pickup_address, latitude: ["picked_up", "in_transit"].includes(selectedDelivery.status) ? selectedDelivery.delivery_latitude : selectedDelivery.pickup_latitude, longitude: ["picked_up", "in_transit"].includes(selectedDelivery.status) ? selectedDelivery.delivery_longitude : selectedDelivery.pickup_longitude }
      : null;
  const selectedMapDriver: MapLocation | null = selectedLocation && Date.now() - new Date(selectedLocation.recorded_at).getTime() <= 90000 && Number.isFinite(Number(selectedLocation.latitude)) && Number.isFinite(Number(selectedLocation.longitude))
    ? { id: selectedDriverId, label: names.get(selectedDriverId)?.display_name || "Chofer", latitude: Number(selectedLocation.latitude), longitude: Number(selectedLocation.longitude), vehicleType: assignedVehicleFor(selectedDriverId)?.service_code || "taxi" }
    : null;
  const selectedMapTarget: MapLocation | null = selectedService && selectedService.latitude != null && selectedService.longitude != null
    ? { label: selectedService.label || "Destino del servicio", latitude: Number(selectedService.latitude), longitude: Number(selectedService.longitude) }
    : null;
  const fleetStatus = (member: Member) => {
    const profile = profiles.get(member.driver_user_id);
    const assignedVehicle = assignedVehicleFor(member.driver_user_id);
    const vehicle = assignedVehicle?.is_active && assignedVehicle.verification_status === "approved" ? assignedVehicle : undefined;
    const location = fleet.locations.find((item) => item.driver_user_id === member.driver_user_id);
    const fresh = Boolean(location && Date.now() - new Date(location.recorded_at).getTime() <= 90000);
    const ride = fleet.rides.find((item) => item.driver_user_id === member.driver_user_id);
    const delivery = fleet.deliveries.find((item) => item.assigned_driver_user_id === member.driver_user_id);
    if (member.status !== "active") return member.status === "pending" ? "Invitación pendiente" : "Vinculación inactiva";
    if (!profile || profile.archived_at || profile.onboarding_status !== "approved" || !vehicle) return "Desactivado";
    if (ride?.status === "in_progress") return ride.service_code === "package" ? "Envío en camino" : "Con pasajero";
    if (ride) return ride.service_code === "package" ? "Recogiendo paquete" : "Recogiendo pasajero";
    if (delivery) return "En servicio de entrega";
    if (profile.availability_status === "paused") return "Pausado";
    if (profile.availability_status !== "available" || !fresh) return "Desconectado";
    return "Libre";
  };
  const activeMemberships = fleet.memberships.filter((member) => member.status === "active").length;
  const activeVehicles = fleet.vehicles.filter((vehicle) => vehicle.is_active && vehicle.verification_status === "approved" && fleet.assignments.some((assignment) => assignment.vehicle_id === vehicle.id && assignment.status === "active")).length;
  const activeServices = fleet.rides.length + fleet.deliveries.length;
  const driverCount = fleet.memberships.length;

  return <section className="ober-admin-card ober-corporate-fleet" style={{ marginTop: 18 }}>
    <div className="ober-admin-card-head"><div><span className="ober-admin-kicker">FLOTA CORPORATIVA</span><h2>Choferes y vehículos</h2></div><button type="button" className="ober-corporate-action" onClick={() => void refresh()} disabled={loading}>{loading ? "Actualizando…" : "Actualizar"}</button></div>
    <p>Vincula una cuenta de chofer existente. La invitación requiere aceptación desde la aplicación de ese chofer; sus billeteras, vehículos y actividad de Ober se conservan.</p>
    <div className="ober-corporate-kpi-grid" aria-label="Resumen de la flota">
      <article className="ober-corporate-kpi"><span>Choferes vinculados</span><strong>{driverCount}</strong><small>{activeMemberships} con vinculación activa</small></article>
      <article className="ober-corporate-kpi"><span>Vehículos habilitados</span><strong>{activeVehicles}</strong><small>Aprobados y asignados a la flota</small></article>
      <article className="ober-corporate-kpi"><span>Choferes conectados</span><strong>{onlineDrivers.length}</strong><small>Con señal GPS reciente</small></article>
      <article className="ober-corporate-kpi"><span>Servicios activos</span><strong>{activeServices}</strong><small>Viajes y entregas en curso</small></article>
    </div>
    <form onSubmit={invite} style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
      <input type="email" required value={email} onChange={(event) => setEmail(event.target.value)} placeholder="Correo de la cuenta del chofer" aria-label="Correo del chofer" style={{ flex: "1 1 250px", minWidth: 0, padding: 12, borderRadius: 10, border: "1px solid #475569", background: "var(--card-bg, #111827)", color: "inherit" }} />
      <button type="submit" className="ober-corporate-action is-primary" disabled={busy || !enabled}>{busy ? "Procesando…" : "Enviar invitación"}</button>
    </form>
    {notice && <p role="status" aria-live="polite">{notice}</p>}
    <article style={{ marginTop: 18, padding: 16, border: "1px solid var(--border, #475569)", borderRadius: 14, display: "grid", gap: 12 }}>
      <div><span className="ober-admin-kicker">DESPACHO DE FLOTA</span><h3 style={{ margin: "4px 0" }}>Crear viaje corporativo</h3>
        <p style={{ margin: 0 }}>Selecciona un servicio disponible en tus vehículos asignados. Ober calcula el precio con la tarifa activa de ese servicio.</p></div>
      <form onSubmit={dispatchManualPackage} style={{ display: "grid", gap: 12 }}>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(min(100%,220px),1fr))", gap: 10 }}>
          <label>Servicio<select value={dispatchServiceCode} onChange={event => { setDispatchServiceCode(event.target.value as typeof dispatchServiceCode); setDispatchDriverId(""); }} disabled={!corporateServiceOptions.length}>
            {corporateServiceOptions.includes("taxi") && <option value="taxi">Taxi</option>}
            {corporateServiceOptions.includes("moto_taxi") && <option value="moto_taxi">Moto Taxi</option>}
            {corporateServiceOptions.includes("delivery") && <option value="delivery">Delivery</option>}
            {corporateServiceOptions.includes("package") && <option value="package">Envíos</option>}
          </select></label>
          {dispatchServiceCode === "taxi" && <label>Categoría Taxi<select value={dispatchVehicleCategory} onChange={event => { setDispatchVehicleCategory(event.target.value); setDispatchDriverId(""); }}>
            {corporateTaxiCategories.map(category => <option key={category} value={category}>{category.charAt(0).toUpperCase()+category.slice(1)}</option>)}
          </select></label>}
          <label>Modo de despacho<select value={dispatchMode} onChange={event => { setDispatchMode(event.target.value as "fleet" | "driver"); setDispatchDriverId(""); }}>
            <option value="fleet">Automático — cualquier chofer elegible</option><option value="driver">Manual — elegir chofer</option>
          </select></label>
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(min(100%,260px),1fr))", gap: 12 }}>
          <div><b>Punto de recogida</b><AddressSearch label="Punto de recogida" placeholder="Busca la ubicación de recogida" value={pickupText} onChange={(value) => { setPickupText(value); if (value !== pickupPoint?.label) setPickupPoint(null); }} onSelect={(point) => { setPickupPoint(point); setPickupText(point.label); }} marker="start" countryCode={fleet.company?.country_code ?? null} /></div>
          <div><b>Destino</b><AddressSearch label="Destino" placeholder="Busca el destino" value={destinationText} onChange={(value) => { setDestinationText(value); if (value !== destinationPoint?.label) setDestinationPoint(null); }} onSelect={(point) => { setDestinationPoint(point); setDestinationText(point.label); }} marker="end" countryCode={fleet.company?.country_code ?? null} /></div>
        </div>
        {dispatchServiceCode === "package" && <>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(min(100%,220px),1fr))", gap: 10 }}>
            <label>Nombre de quien solicita<input maxLength={120} value={callerName} onChange={event => setCallerName(event.target.value)} /></label>
            <label>Teléfono de quien solicita<input maxLength={40} value={callerPhone} onChange={event => setCallerPhone(event.target.value)} /></label>
            <label>Nombre de quien recibe<input required maxLength={120} value={recipientName} onChange={event => setRecipientName(event.target.value)} /></label>
            <label>Teléfono de quien recibe<input required maxLength={40} value={recipientPhone} onChange={event => setRecipientPhone(event.target.value)} /></label>
          </div>
          <label>Descripción del paquete<textarea required maxLength={1000} rows={2} value={packageDescription} onChange={event => setPackageDescription(event.target.value)} /></label>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(min(100%,220px),1fr))", gap: 10 }}>
            <label>Indicaciones de recogida (opcional)<input maxLength={500} value={pickupInstructions} onChange={event => setPickupInstructions(event.target.value)} /></label>
            <label>Indicaciones de entrega (opcional)<input maxLength={500} value={deliveryInstructions} onChange={event => setDeliveryInstructions(event.target.value)} /></label>
          </div>
        </>}
        {dispatchMode === "driver" && <label>Chofer<select required value={dispatchDriverId} onChange={event => setDispatchDriverId(event.target.value)}><option value="">Selecciona un chofer elegible</option>{dispatchEligibleDrivers.map(member => <option key={member.driver_user_id} value={member.driver_user_id}>{names.get(member.driver_user_id)?.display_name || "Chofer Ober"} · {names.get(member.driver_user_id)?.phone_e164 || "Sin teléfono"}</option>)}</select><small>{dispatchEligibleDrivers.length} chofer(es) disponibles para este servicio, categoría y flota.</small></label>}
        {farePreview && <p role="status" aria-live="polite" style={{ margin: 0, fontWeight: 600 }}>{farePreview}</p>}
        {!corporateServiceOptions.length && <p role="status">No hay vehículos activos, aprobados y asignados a esta flota.</p>}
        <button type="submit" className="ober-corporate-action is-primary" disabled={busy || fareLoading || !enabled || !pickupPoint || !destinationPoint || !corporateServiceOptions.includes(dispatchServiceCode) || (dispatchMode === "driver" && !dispatchDriverId) || (dispatchServiceCode === "package" && (!packageDescription.trim() || !recipientName.trim() || !recipientPhone.trim()))}>{busy ? "Enviando solicitud…" : fareLoading ? "Calculando tarifa…" : "Crear viaje corporativo"}</button>
        <small>En automático, Ober seleccionará un chofer elegible de tu flota. En manual, la solicitud se enviará al chofer seleccionado.</small>
      </form>
    </article>
    <details style={{ marginTop: 16, padding: 16, border: "1px solid var(--border, #475569)", borderRadius: 14 }} onToggle={(event) => { if (event.currentTarget.open) void loadCorporateHistory(); }}>
      <summary style={{ cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap", fontWeight: 750, listStylePosition: "inside" }}>
        <span><small className="ober-admin-kicker" style={{ display: "block" }}>REGISTRO OPERATIVO</small>Historial de viajes corporativos</span>
        <span style={{ fontSize: 12, fontWeight: 650 }}>{historyLoading ? "Cargando…" : historyLoaded ? `${fleet.corporateRides.length} solicitudes` : "Ver historial"}</span>
      </summary>
      <div style={{ marginTop: 14 }}>
      {!historyLoaded && !historyLoading ? <p>Abre esta sección para consultar los viajes registrados.</p>
        : historyLoading ? <p role="status">Cargando historial corporativo…</p>
        : fleet.corporateRides.length === 0 ? <p>No hay viajes corporativos registrados todavía.</p> : <div style={{ display: "grid", gap: 9 }}>
        {fleet.corporateRides.map((ride) => {
          const statusLabels: Record<string, string> = {
            requested: "Solicitud creada", searching: "Buscando chofer", no_driver: "No se encontró chofer en tu flota. Vuelve a intentarlo.",
            accepted: "Chofer asignado", driver_arriving: "En camino a recoger", in_progress: "Servicio en curso",
            completed: "Entregado", cancelled: "Cancelado",
          };
          const details = ride.package_details ?? {};
          const dispatch = (details["corporate_dispatch"] ?? {}) as Record<string, unknown>;
          const driver = ride.driver_user_id ? names.get(ride.driver_user_id)?.display_name : null;
          return <div key={ride.id} style={{ padding: 12, borderRadius: 10, border: "1px solid var(--border, #475569)" }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
              <b>{ride.service_code === "taxi" ? `Taxi · ${ride.vehicle_category || "sin categoría"}` : ride.service_code === "moto_taxi" ? "Moto Taxi" : ride.service_code === "delivery" ? "Delivery" : "Envíos"} · {statusLabels[ride.status] || ride.status}</b>
              <small>{new Date(ride.requested_at).toLocaleString("es-NI")}</small>
            </div>
            <p style={{ margin: "7px 0 3px" }}><b>Recogida:</b> {ride.pickup_label}</p>
            <p style={{ margin: "3px 0" }}><b>Destino:</b> {ride.destination_label}</p>
            {ride.service_code === "package" && <><p style={{ margin: "3px 0" }}><b>Solicitó:</b> {String(details["caller_name"] || "—")} · {String(details["caller_phone"] || "—")}</p><p style={{ margin: "3px 0" }}><b>Recibe:</b> {String(details["recipient_name"] || "—")} · {String(details["recipient_phone"] || "—")}</p></>}
            <p style={{ margin: "3px 0" }}><b>Chofer:</b> {driver || (dispatch["dispatch_mode"] === "driver" ? "Esperando al chofer seleccionado" : "Pendiente de aceptación")}</p>
            {ride.estimated_fare_minor != null && <small>Tarifa Ober: {new Intl.NumberFormat("es-NI", { style: "currency", currency: ride.currency_code || "NIO" }).format(ride.estimated_fare_minor / Math.pow(10, ride.currency_exponent ?? 2))}</small>}
          </div>;
        })}
      </div>}
      </div>
    </details>
    <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 18 }}>
      {["Libre", "Con pasajero", "Recogiendo pasajero", "Envío en camino", "Recogiendo paquete", "En servicio de entrega", "Desconectado", "Desactivado"].map((label) => <span key={label} style={{ padding: "6px 9px", borderRadius: 20, border: "1px solid var(--border, #475569)", fontSize: 11 }}>{label}: {fleet.memberships.filter((member) => fleetStatus(member) === label).length}</span>)}
    </div>
    <h3 style={{ marginTop: 18 }}>Mapa y seguimiento de rutas</h3>
    <p>El mapa sigue automáticamente al primer vehículo corporativo conectado. Selecciona otro chofer para consultar su posición y ruta; solo aparecen vehículos asignados a esta empresa.</p>
    <div style={{ position: "relative", width: "100%", height: 600, minHeight: 440, overflow: "hidden", borderRadius: 14 }}>
      <LiveMap origin={selectedMapDriver} driver={selectedMapDriver} destination={selectedMapTarget} onlineDrivers={onlineDrivers} />
      {selectedDriverId && <div style={{ position: "absolute", zIndex: 5, top: 12, left: 12, right: 64, maxWidth: 340, padding: 12, borderRadius: 12, border: "1px solid #d9ff5470", background: "#111a12ed", color: "#f4f7ed", boxShadow: "0 5px 18px #0008", pointerEvents: "none" }}>
        <b style={{ display: "block", fontSize: 14 }}>{names.get(selectedDriverId)?.display_name || "Chofer Ober"}</b>
        <span style={{ display: "block", marginTop: 3, fontSize: 11, color: "#d9ff75" }}>{fleetStatus(fleet.memberships.find((member) => member.driver_user_id === selectedDriverId) || { id: "", driver_user_id: selectedDriverId, status: "", invited_at: "" })}</span>
        <span style={{ display: "block", marginTop: 4, fontSize: 11 }}>{[selectedVehicle?.make, selectedVehicle?.model].filter(Boolean).join(" ") || "Vehículo"} · {selectedVehicle?.registration_number || "Matrícula no disponible"}</span>
        <span style={{ display: "block", marginTop: 3, fontSize: 10, color: "#c7cfbd" }}>{selectedMapDriver ? `${selectedMapDriver.latitude.toFixed(5)}, ${selectedMapDriver.longitude.toFixed(5)}` : "Esperando señal GPS reciente"}</span>
        {selectedService && <span style={{ display: "block", marginTop: 3, fontSize: 10, color: "#c7cfbd" }}>{selectedService.phase}: {selectedService.label || "Destino del servicio"}</span>}
        {selectedLocation && <span style={{ display: "block", marginTop: 3, fontSize: 9, color: "#aab39f" }}>GPS: {new Date(selectedLocation.recorded_at).toLocaleString("es-NI")}</span>}
      </div>}
    </div>
    {selectedDriverId && <div style={{ padding: 12, borderRadius: 10, border: "1px solid var(--border, #475569)" }}>
      <b>{names.get(selectedDriverId)?.display_name || "Chofer"} · {fleetStatus(fleet.memberships.find((member) => member.driver_user_id === selectedDriverId) || { id: "", driver_user_id: selectedDriverId, status: "", invited_at: "" })}</b>
      {selectedService ? <p style={{ marginBottom: 0 }}>{selectedService.phase}: {selectedService.label || "Ubicación no disponible"}</p> : <p style={{ marginBottom: 0 }}>No tiene un viaje o entrega activa registrada.</p>}
      {selectedLocation && <small>Última ubicación GPS: {new Date(selectedLocation.recorded_at).toLocaleString("es-NI")}</small>}
    </div>}
    {onlineDrivers.length === 0 && <p>No hay ubicaciones GPS recientes. El mapa permanece disponible y mostrará los vehículos al recibir nuevas posiciones.</p>}
    {loading && fleet.memberships.length === 0 ? <p>Cargando flota…</p> : fleet.memberships.length === 0 ? <p>No hay choferes vinculados todavía.</p> : <div style={{ display: "grid", gap: 10, marginTop: 14 }}>
      {fleet.memberships.map((member) => {
        const driver = names.get(member.driver_user_id);
        const vehicles = fleet.vehicles.filter((vehicle) => vehicle.driver_user_id === member.driver_user_id);
        const location = fleet.locations.find((row) => row.driver_user_id === member.driver_user_id);
        const gpsFresh = Boolean(location && Date.now() - new Date(location.recorded_at).getTime() < 90000);
        const status = member.status === "active" ? "Vinculado" : member.status === "pending" ? "Pendiente de aceptación" : member.status === "rejected" ? "Rechazada" : "Finalizada";
        return <article key={member.id} style={{ padding: 13, border: "1px solid var(--border, #475569)", borderRadius: 12, outline: selectedDriverId === member.driver_user_id ? "2px solid var(--ober-green, #22c55e)" : "none" }}>
          <button type="button" className="ober-corporate-action" onClick={() => setSelectedDriverId(member.driver_user_id)} style={{ marginBottom: 8 }}>Ver ubicación y ruta</button>
          <div style={{ display: "flex", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}><b>{driver?.display_name || "Chofer Ober"}</b><span>{fleetStatus(member)}</span></div>
          <small>Vinculación: {status}</small>
          <small>{driver?.phone_e164 || "Teléfono no disponible"}</small>
          {vehicles.map((vehicle) => {
            const assignment = fleet.assignments.find((row) => row.vehicle_id === vehicle.id);
            const eligible = vehicle.verification_status === "approved" && vehicle.is_active;
            return <div key={vehicle.id} style={{ marginTop: 8 }}>
              <div><b>{[vehicle.make, vehicle.model].filter(Boolean).join(" ") || "Vehículo"}</b><small> · {vehicle.registration_number || "Sin matrícula"} · {eligible ? "Aprobado y activo" : "En revisión o inactivo"}</small></div>
              {assignment
                ? <button type="button" className="ober-corporate-action" disabled={busy} onClick={async () => { setBusy(true); try { const result = await request("PATCH", { action: "unassign_vehicle", id: assignment.id }); setNotice(result.message || "Vehículo retirado."); await refresh(); } catch (error) { setNotice(error instanceof Error ? error.message : "No se pudo retirar el vehículo."); } finally { setBusy(false); } }}>Retirar de la flota</button>
                : member.status === "active" && eligible
                  ? <button type="button" className="ober-corporate-action" disabled={busy} onClick={async () => { setBusy(true); try { const result = await request("POST", { action: "assign_vehicle", driver_user_id: member.driver_user_id, vehicle_id: vehicle.id }); setNotice(result.message || "Vehículo asignado."); await refresh(); } catch (error) { setNotice(error instanceof Error ? error.message : "No se pudo asignar el vehículo."); } finally { setBusy(false); } }}>Asignar a la flota</button>
                  : <small> · La asignación requiere una vinculación aceptada y un vehículo aprobado y activo.</small>}
            </div>;
          })}
          {member.status === "active" && <small style={{ display: "block", marginTop: 6 }}>GPS: {gpsFresh ? "Ubicación reciente" : "Sin ubicación reciente"}</small>}
          {(member.status === "active" || member.status === "pending") && <button type="button" className="ober-corporate-action is-danger" disabled={busy} onClick={() => void revoke(member.id)} style={{ marginTop: 9 }}>{member.status === "pending" ? "Cancelar invitación" : "Finalizar vinculación"}</button>}
        </article>;
      })}
    </div>}
  </section>;
}
