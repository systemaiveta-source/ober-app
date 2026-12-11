export const OBER_LANGUAGES = [{ code: "es", label: "Español" }] as const;

export function getPreferredLocale(_countryCode?: string | null): string {
  return "es";
}

const STATUS_LABELS: Record<string, string> = {
  requested: "Solicitado", searching: "Buscando conductor", accepted: "Aceptado",
  driver_arriving: "Conductor llegó · esperando afuera", in_progress: "En curso", completed: "Completado",
  cancelled: "Cancelado", canceled: "Cancelado", no_driver: "Sin conductor disponible",
  pending: "Pendiente", under_review: "En revisión", approved: "Aprobado",
  rejected: "Rechazado", suspended: "Suspendido", available: "Disponible",
  offline: "Desconectado", unavailable: "No disponible", active: "Activo",
  inactive: "Inactivo", verified: "Verificado", paid: "Pagado", failed: "Fallido",
  expired: "Vencido", online: "En línea", on_trip: "En viaje", live_monitoring: "Monitoreo en vivo", moto_taxi: "Mototaxi", delivery: "Entregas", package: "Envíos", taxi: "Taxi",
};

const ENGLISH_MESSAGES: Array<[RegExp, string]> = [
  [/^Unable to refresh driver dashboard\.?$/i, "No se pudo actualizar el panel del conductor."],
  [/^Could not update this ride\.?$/i, "No se pudo actualizar el viaje."],
  [/^Could not cancel the ride\.?$/i, "No se pudo cancelar el viaje."],
  [/^Your ride request was cancelled\.?$/i, "Tu solicitud de viaje fue cancelada."],
  [/^Sign in is required to request a quote and book\.?$/i, "Inicia sesión para cotizar y reservar un viaje."],
  [/^Sign in is required to apply\.?$/i, "Inicia sesión para enviar tu solicitud."],
  [/^Sign in to submit a driver application\.?$/i, "Inicia sesión para enviar tu solicitud de conductor."],
  [/^Sign in to access your driver workspace\.?$/i, "Inicia sesión para acceder a tu panel de conductor."],
  [/^No operating markets are configured yet.*$/i, "Todavía no hay mercados habilitados. Ober no calculará ni cobrará tarifas hasta que se configure un país, una ciudad y sus tarifas."],
  [/^No trips available in your approved market and services right now\.?$/i, "No hay viajes disponibles en tus mercados y servicios aprobados en este momento."],
  [/^Application submitted.*$/i, "Solicitud enviada. Tu perfil permanecerá inactivo hasta que Ober revise y apruebe tus datos."],
  [/^Could not submit driver application\.?$/i, "No se pudo enviar la solicitud de conductor."],
  [/^This country is not enabled on OBER\.?$/i, "Este país no está habilitado en Ober."],
  [/^This country is not yet an active OBER market\.?$/i, "Este país todavía no es un mercado activo de Ober."],
  [/^This service is not enabled on OBER\.?$/i, "Este servicio no está habilitado en Ober."],
  [/^This service is not enabled in the selected country\.?$/i, "Este servicio no está habilitado en el país seleccionado."],
  [/^This driver service is not available\.?$/i, "Este servicio para conductores no está disponible."],
  [/^Authentication required\.?$/i, "Debes iniciar sesión para continuar."],
  [/^Invalid or expired session\.?$/i, "Tu sesión no es válida o ha vencido. Inicia sesión nuevamente."],
  [/^Invalid request body\.?$/i, "La solicitud contiene datos no válidos."],
  [/^Invalid booking request\.?$/i, "No se pudo procesar la solicitud del viaje."],
  [/^Could not create the ride request\.?$/i, "No se pudo crear la solicitud del viaje."],
  [/^A fare quote is required\.?$/i, "Primero debes obtener una cotización."],
  [/^Pickup and destination labels are required.*$/i, "Debes indicar el lugar de recogida y el destino."],
  [/^Passenger count must be between.*$/i, "La cantidad de pasajeros debe estar entre 1 y 8."],
  [/^Select a valid country and service\.?$/i, "Selecciona un país y un servicio válidos."],
  [/^Enter your legal name.*$/i, "Escribe tu nombre legal completo."],
  [/^Select a city belonging to the chosen active country\.?$/i, "Selecciona una ciudad que pertenezca al país activo elegido."],
  [/^Method not allowed\.?$/i, "Esta operación no está permitida."],
  [/^Supabase server configuration is incomplete\.?$/i, "La configuración del servidor está incompleta. Contacta con soporte."],
  [/^Server configuration incomplete\.?$/i, "La configuración del servidor está incompleta. Contacta con soporte."],
  [/^Could not update your driver profile.*$/i, "No se pudo actualizar tu perfil de conductor."],
  [/^Could not verify your driver profile.*$/i, "No se pudo verificar tu perfil de conductor."],
  [/^Could not verify your existing application.*$/i, "No se pudo verificar tu solicitud existente."],
  [/^Could not initialize your driver profile\.?$/i, "No se pudo crear tu perfil de conductor."],
  [/^Could not submit your driver application.*$/i, "No se pudo enviar tu solicitud de conductor."],
  [/^Unable to validate the selected market\.?$/i, "No se pudo validar el mercado seleccionado."],
  [/^Unable to validate the selected city\.?$/i, "No se pudo validar la ciudad seleccionada."],
  [/^Unable to validate the selected currency\.?$/i, "No se pudo validar la moneda seleccionada."],
  [/^Unable to validate the selected service\.?$/i, "No se pudo validar el servicio seleccionado."],
  [/^Network request failed\.?$/i, "No se pudo conectar con el servidor. Comprueba tu conexión e inténtalo de nuevo."],
];

export function statusLabel(value: string | null | undefined): string {
  if (!value) return "Sin estado";
  return STATUS_LABELS[value.toLowerCase()] ?? value.replaceAll("_", " ").replace(/^\w/, (letter) => letter.toUpperCase());
}

export function toSpanishMessage(error: unknown, fallback = "Ocurrió un problema. Inténtalo de nuevo."): string {
  const raw = error instanceof Error ? error.message : typeof error === "string" ? error : "";
  const message = raw.trim();
  if (!message) return fallback;
  const translated = ENGLISH_MESSAGES.find(([pattern]) => pattern.test(message));
  if (translated) return translated[1];
  if (/^[\x00-\x7F]*$/.test(message) && /\b(?:unable|could not|cannot|invalid|failed|error|request|driver|ride|payment|wallet|country|service|session|authentication|server|network|loading|not found|not allowed|expired|approved|pending|rejected|completed)\b/i.test(message)) {
    return fallback;
  }
  return message;
}
