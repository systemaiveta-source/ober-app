export type OberAssistantRole = "pasajero" | "conductor";
export type OberTopic = "registro" | "conductor" | "viajes" | "entregas" | "pagos" | "saldo" | "ubicacion" | "cuenta" | "seguridad" | "soporte" | "privacidad" | "general";

type KnowledgeEntry = {
  topic: OberTopic;
  keywords: string[];
  answer: (role: OberAssistantRole) => string;
};

const knowledge: KnowledgeEntry[] = [
  { topic: "registro", keywords: ["registrarme", "registro", "crear cuenta", "inscribirme", "quiero entrar", "como empiezo", "abrir cuenta", "solicitud"], answer: role => role === "conductor"
    ? "Te acompaño con tu registro de conductor. 1) Abre la sección Conduce en Ober o entra en oberr.app/chofer. 2) Crea tu cuenta o inicia sesión. 3) Completa los datos que solicita el formulario, paso a paso. 4) Adjunta la información y los documentos que aparezcan como requeridos. 5) Envía la solicitud y espera la revisión del equipo. La activación depende de la aprobación administrativa. ¿En qué paso estás ahora?"
    : "Para comenzar, crea tu cuenta o inicia sesión en Ober desde la aplicación. Después podrás indicar el servicio que necesitas y completar los datos que te solicite la pantalla. Si me dices qué quieres hacer —viajar, pedir una entrega o enviar un paquete— te guío paso a paso." },
  { topic: "conductor", keywords: ["chofer", "conductor", "trabajar", "manejar", "moto taxi", "mototaxi", "taxi", "motocicleta", "vehiculo", "vehículo", "documento", "documentos", "aprobacion", "aprobación", "estado de mi solicitud", "bono", "300"], answer: () => "Ober incorpora conductores de taxi, mototaxi y motocicleta, además de servicios de entrega y envíos según disponibilidad de la plataforma. Para comenzar, entra en la sección Conduce y completa la solicitud. El equipo administrativo revisa la información y los documentos del vehículo antes de activar la cuenta. En Nicaragua existe una promoción de C$300 para conductores elegibles después de la aprobación administrativa; está sujeta a las condiciones de la campaña y no aplica automáticamente a otros países. ¿Quieres que te guíe para registrarte o revisar en qué paso te quedaste?" },
  { topic: "viajes", keywords: ["viaje", "viajar", "pedir taxi", "solicitar", "recoger", "recogida", "origen", "destino", "pasajero", "conseguir conductor", "chofer cerca"], answer: role => role === "pasajero"
    ? "Para pedir un viaje: 1) Abre la opción de viaje. 2) Confirma el punto donde quieres que te recojan en el mapa. 3) Escribe o selecciona tu destino. 4) Elige la categoría disponible y revisa el precio y las condiciones que muestra la app. 5) Confirma la solicitud y sigue el estado del servicio. La solicitud depende de que haya conductores disponibles en tu zona."
    : "Para recibir solicitudes, completa tu registro y espera la aprobación de Ober. Cuando tu cuenta esté habilitada, activa tu disponibilidad desde el panel, permite el acceso a la ubicación y mantén conexión a internet. Revisa cada solicitud antes de aceptarla y sigue las indicaciones de la aplicación." },
  { topic: "entregas", keywords: ["entrega", "delivery", "envio", "envío", "paquete", "mandar", "encomienda", "reparto", "comida", "pedido"], answer: role => role === "pasajero"
    ? "Ober también contempla entregas y envíos. Selecciona la opción correspondiente, confirma los puntos de recogida y entrega, describe lo que necesitas enviar y revisa el precio y las condiciones que muestre la aplicación antes de confirmar."
    : "Si trabajas como conductor de entregas, mantén actualizada tu ubicación y disponibilidad. Cuando recibas una solicitud, revisa los puntos de recogida y entrega, las instrucciones y el método de pago indicado. Sigue los estados del pedido dentro de Ober." },
  { topic: "pagos", keywords: ["pago", "pagar", "efectivo", "transferencia", "tarifa", "precio", "cuanto cuesta", "cuánto cuesta", "cobro", "me cobraron", "comision", "comisión"], answer: role => role === "conductor"
    ? "Los métodos de pago que puedes ofrecer dependen de los que tengas habilitados en tu cuenta. El efectivo está disponible; la transferencia se muestra cuando has configurado ese método. Revisa siempre el importe y el método indicados en la solicitud. Si un cobro o cálculo no coincide, no lo ajustes por tu cuenta: conserva los datos del servicio y pide revisión a soporte."
    : "Antes de confirmar un servicio, revisa el precio o estimación que muestra la aplicación y los métodos de pago disponibles. Las tarifas pueden variar por país, categoría y configuración vigente. Si un importe no coincide con lo esperado, conserva el detalle del servicio y contacta a soporte para que lo revisen." },
  { topic: "saldo", keywords: ["billetera", "saldo", "recargar", "recarga", "usdt", "comision", "comisión", "credito", "crédito", "dinero conductor"], answer: () => "El panel del conductor muestra los saldos y movimientos disponibles en las billeteras habilitadas para su cuenta. La comisión de plataforma y las condiciones aplicables se consultan en el panel y pueden depender del país y la categoría. No compartas claves, códigos ni datos bancarios por el chat. Para revisar un débito concreto, contacta al equipo de soporte con el identificador del servicio." },
  { topic: "ubicacion", keywords: ["ubicacion", "ubicación", "gps", "mapa", "no me encuentra", "no aparece", "localizacion", "localización", "permiso"], answer: role => role === "conductor"
    ? "Para que Ober pueda ubicarte durante tu disponibilidad, activa la ubicación del teléfono, concede a Ober el permiso de ubicación que solicite el sistema y mantén internet activo. En Android revisa también que el ahorro de batería no esté restringiendo Ober. Si sigue fallando, cierra y vuelve a abrir la app y contacta a soporte indicando tu dispositivo."
    : "Activa la ubicación del teléfono y concede permiso a Ober cuando la app lo solicite. Comprueba que el punto de recogida esté bien colocado en el mapa; puedes ajustarlo manualmente si el GPS no es exacto. Si el mapa no carga, revisa tu conexión y vuelve a intentarlo." },
  { topic: "cuenta", keywords: ["contraseña", "contrasena", "no puedo entrar", "iniciar sesion", "iniciar sesión", "login", "correo", "email", "cuenta bloqueada", "cerrar sesion", "cerrar sesión"], answer: () => "Para entrar, utiliza el correo y la contraseña asociados a tu cuenta. No compartas tu contraseña ni códigos de acceso. Si olvidaste la contraseña, utiliza la opción de recuperación que aparezca en la pantalla de acceso. Si el problema continúa, abre un caso con soporte para que revisen tu cuenta de forma segura." },
  { topic: "seguridad", keywords: ["emergencia", "accidente", "peligro", "seguridad", "acoso", "amenaza", "choque", "incidente"], answer: () => "Si existe peligro inmediato o una emergencia, contacta primero a los servicios de emergencia y autoridades locales. El asistente de Ober no es un canal de emergencia y no puede enviar ayuda urgente. Cuando estés a salvo, informa lo ocurrido al equipo de soporte desde la aplicación." },
  { topic: "soporte", keywords: ["soporte", "ayuda humana", "hablar con alguien", "reclamo", "queja", "problema", "reportar", "contactar", "asesor", "persona real"], answer: () => "Claro. Puedes contactar directamente al equipo humano desde el botón «Contactar al equipo de soporte» de este asistente o desde el Centro de soporte. Describe lo ocurrido e incluye el identificador del viaje o solicitud si lo tienes. No envíes contraseñas ni códigos de seguridad." },
  { topic: "privacidad", keywords: ["privacidad", "datos personales", "mis datos", "informacion personal", "información personal", "ubicacion personal"], answer: () => "Ober utiliza datos necesarios para administrar cuentas y coordinar servicios, incluida la ubicación cuando una función la necesita y el usuario concede permiso. Puedes consultar la Política de Privacidad desde el pie de página. El asistente no debe pedirte contraseñas, códigos ni documentos sensibles por esta conversación." }
];

function normalize(value: string): string {
  return value.toLocaleLowerCase("es").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
}

function scoreEntry(question: string, entry: KnowledgeEntry): number {
  const q = normalize(question);
  const words = new Set(q.split(" ").filter(word => word.length > 2));
  let score = 0;
  for (const phrase of entry.keywords) {
    const key = normalize(phrase);
    if (q.includes(key)) score += key.includes(" ") ? 5 : 2;
    else {
      const keyWords = key.split(" ").filter(word => word.length > 2);
      const overlap = keyWords.filter(word => words.has(word)).length;
      if (overlap) score += overlap / keyWords.length * 2.2;
    }
  }
  return score;
}

export function getOberScreenGuidance(pathname: string, role: OberAssistantRole): string {
  const path = pathname.toLowerCase();
  if (/chofer|conductor/.test(path) || role === "conductor") return "Veo que estás en una sección relacionada con conductores. Si estás completando el registro, dime el nombre del campo o qué aparece en pantalla y te explico cómo continuar. No puedo ver el contenido privado de los campos ni el estado interno de tu solicitud a menos que la aplicación lo comparta explícitamente.";
  if (/login|auth|acceso|registro/.test(path)) return "Estás en una pantalla de acceso o registro. Puedes crear una cuenta o iniciar sesión con tus credenciales. Si me dices qué mensaje aparece, te ayudo a resolverlo.";
  if (/ride|viaje|mapa/.test(path)) return "Parece que estás en una sección de viajes o mapa. Antes de confirmar, verifica el punto de recogida, el destino, la categoría y el precio que muestra la app.";
  return "Puedo orientarte sobre viajes, entregas, envíos, registro de conductores, pagos, cuenta y seguridad. Dime qué necesitas hacer y te guiaré paso a paso.";
}

export function answerOberLocally(question: string, role: OberAssistantRole, pathname: string, previousTopic?: OberTopic, screenContext?: string): { text: string; topic?: OberTopic; confidence: number } {
  const q = normalize(question);
  if (!q) return { text: "Cuéntame qué necesitas y lo vemos paso a paso.", confidence: 0 };
  if (/^(hola|buenas|buenos dias|buenas tardes|buenas noches|hey|saludos)$/.test(q)) {
    return { text: "¡Hola! Qué gusto saludarte. Soy el asistente de Ober. Puedo ayudarte a registrarte como conductor, pedir un viaje, solicitar una entrega, entender pagos o resolver dudas de tu cuenta. ¿Qué te gustaría hacer hoy?", confidence: 1 };
  }
  if (/^(gracias|muchas gracias|te agradezco)$/.test(q)) return { text: "¡Con mucho gusto! Estoy aquí para acompañarte. Si quieres, seguimos con el siguiente paso.", confidence: 1 };
  if (/^(si|sí|claro|ok|dale|continuar|siguiente)$/.test(q) && previousTopic) {
    const followups: Partial<Record<OberTopic, string>> = {
      registro: "Perfecto. Primero dime si estás creando una cuenta o si ya entraste y tienes abierto el formulario de conductor.",
      conductor: "Muy bien. ¿Ya abriste la sección Conduce o todavía necesitas llegar al formulario?",
      viajes: "Perfecto. ¿Ya tienes seleccionado el punto de recogida o necesitas ayuda para ubicarlo?",
      entregas: "Vamos paso a paso. ¿Ya seleccionaste el punto de recogida o todavía estás describiendo el envío?",
      pagos: "De acuerdo. ¿Tu duda es sobre el método de pago antes del viaje o sobre un cobro que ya ocurrió?",
      soporte: "Claro. ¿Quieres que te ayude a redactar el reporte para el equipo de soporte?"
    };
    if (followups[previousTopic]) return { text: followups[previousTopic]!, topic: previousTopic, confidence: 0.95 };
  }
  const ranked = knowledge.map(entry => ({ entry, score: scoreEntry(q, entry) })).sort((a, b) => b.score - a.score);
  const best = ranked[0];
  if (best && best.score >= 2.2) return { text: best.entry.answer(role), topic: best.entry.topic, confidence: Math.min(0.98, best.score / 8) };
  const screen = screenContext || getOberScreenGuidance(pathname, role);
  return {
    text: "Quiero asegurarme de entenderte bien para no darte una instrucción equivocada. " + screen + " ¿Puedes contarme con otras palabras qué intentas hacer o qué mensaje aparece? También puedes tocar «Contactar al equipo de soporte» para hablar con una persona.",
    confidence: 0.18
  };
}
