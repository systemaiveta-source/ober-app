export type OberAssistantRole = "pasajero" | "conductor";
export type OberTopic = "registro" | "conductor" | "viajes" | "entregas" | "pagos" | "saldo" | "ubicacion" | "cuenta" | "seguridad" | "soporte" | "privacidad" | "general";

type Intent = {
  topic: OberTopic;
  patterns: RegExp[];
  answer: (role: OberAssistantRole, question: string) => string;
};

function normalize(value: string): string {
  return value.toLocaleLowerCase("es").normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[¿?¡!,.;:()[\]{}"'`]/g, " ")
    .replace(/\s+/g, " ").trim();
}

const intents: Intent[] = [
  {
    topic: "viajes",
    patterns: [
      /\b(como|cómo) (pido|pedir|solicito|solicitar|ordeno) (un )?(taxi|viaje|carro)\b/,
      /\b(pedir|solicitar) (un )?(taxi|viaje)\b/,
      /\b(quiero|necesito) (un )?(taxi|viaje|que me lleven)\b/,
      /\b(recogida|punto de recogida|destino|origen)\b/,
      /\b(conseguir|buscar|encontrar) (un )?(conductor|chofer|taxi)\b/,
      /\b(cuando|cuándo) llega (mi )?(taxi|conductor|chofer)\b/,
      /\b(estado|seguimiento) (de )?(mi )?(viaje|solicitud)\b/
    ],
    answer: role => role === "pasajero"
      ? "Para solicitar un viaje en Ober: 1) En la pantalla principal selecciona Ober Taxi o la categoría que necesitas. 2) Indica y confirma el punto de recogida en el mapa. 3) Escribe o selecciona el destino y confirma el lugar sugerido. 4) Revisa la cotización que aparece y el método de pago disponible. 5) Pulsa «Solicitar viaje». La app registra tu solicitud y busca un conductor disponible; debes esperar a que un conductor la acepte. Después podrás seguir el estado del servicio en la aplicación. Si no hay conductores disponibles, la solicitud puede no ser atendida."
      : "Como conductor, para recibir viajes necesitas tener tu solicitud aprobada, el vehículo habilitado y la cuenta activa. Entra al panel de conductor, activa tu disponibilidad y permite la ubicación del teléfono. Las solicitudes disponibles aparecerán en el panel; revisa los datos y acepta únicamente si puedes realizar el servicio."
  },
  {
    topic: "pagos",
    patterns: [
      /\b(como|cómo) (pago|puedo pagar|se paga|pagar)\b/,
      /\b(metodos|formas|medio) de pago\b/,
      /\b(efectivo|transferencia bancaria|transferencia)\b/,
      /\b(cambiar|cambio) (el )?metodo de pago\b/,
      /\b(me cobraron|cobro|comprobante|voucher|pago pendiente)\b/
    ],
    answer: role => role === "conductor"
      ? "En Ober el efectivo está disponible como método de cobro. La transferencia solo se ofrece cuando has configurado y tienes habilitado un método de transferencia en tu cuenta. Revisa el método indicado en cada servicio. Si un usuario cambia el método durante el viaje, utiliza únicamente las opciones que la aplicación habilite para ese servicio."
      : "Antes de solicitar el servicio, revisa los métodos de pago que la aplicación te presenta. El efectivo está disponible y la transferencia puede mostrarse cuando el conductor tiene configurado ese método. En los servicios que lo permitan, la app puede habilitar el cambio de método durante el viaje. Sigue siempre las instrucciones que aparezcan en la pantalla."
  },
  {
    topic: "saldo",
    patterns: [
      /\b(comision|comisiones|porcentaje|porciento|cuanto descuenta|cuanto me descuentan|descuento de plataforma)\b/,
      /\b(billetera|wallet|saldo|recargar|recarga|usdt|credito|cr[eé]dito|fondos)\b/,
      /\b(no recibo viajes|no me llegan viajes|saldo insuficiente|saldo bajo)\b/
    ],
    answer: (role, question) => {
      const q = normalize(question);
      if (/\b(comision|comisiones|porcentaje|porciento|cuanto descuenta|cuanto me descuentan|descuento de plataforma)\b/.test(q)) {
        return role === "conductor"
          ? "La comisión es el cargo de plataforma aplicado al servicio del conductor. En Ober se configura por país y categoría, y se descuenta de la billetera del conductor según las reglas vigentes. No es un método de pago del pasajero ni equivale a una transferencia. El porcentaje exacto puede cambiar por configuración administrativa; consulta el porcentaje que muestra tu panel o solicita a soporte que confirme la configuración vigente para tu país y categoría."
          : "La comisión es un cargo de plataforma relacionado con la operación del servicio y la cuenta del conductor. No es un método de pago del pasajero. Su porcentaje puede variar según el país y la categoría del servicio; el valor vigente lo administra Ober."
      }
      if (/\b(no recibo viajes|no me llegan viajes|saldo insuficiente|saldo bajo)\b/.test(q)) {
        return "El panel puede impedir que un conductor reciba nuevos servicios cuando la billetera no tiene fondos suficientes para cubrir la comisión aplicable. Revisa por separado el saldo en moneda nacional y el saldo USDT, además de los avisos del panel. Si el saldo parece correcto y aun así no recibes solicitudes, contacta a soporte para revisar tu cuenta."
      }
      return role === "conductor"
        ? "Tu panel de conductor muestra los saldos y movimientos de las billeteras habilitadas. Ober maneja por separado la billetera en moneda nacional y la de USDT cuando están disponibles. Revisa allí las recargas, débitos de comisión e historial. No compartas contraseñas, códigos ni claves privadas por el chat."
        : "La billetera y sus movimientos corresponden al panel del conductor. Si necesitas entender una recarga, un débito o un saldo, dime si se trata de moneda nacional, USDT o una comisión."
    }
  },
  {
    topic: "entregas",
    patterns: [
      /\b(entrega|entregas|delivery|reparto|comida|compras)\b/,
      /\b(envio|envios|paquete|paquetes|encomienda|documento para enviar)\b/
    ],
    answer: role => role === "pasajero"
      ? "Ober ofrece categorías para solicitar viajes, entregas y envíos. Para una entrega o paquete, selecciona Ober Entregas u Ober Envíos según lo que necesitas, indica los puntos que solicite la pantalla, completa la descripción y revisa la cotización y las condiciones antes de confirmar. La disponibilidad depende de la cobertura y de los conductores activos."
      : "Si trabajas en entregas o envíos, mantén activa tu disponibilidad y ubicación. Cuando aparezca una solicitud, revisa los puntos de recogida y entrega, la descripción y el método de pago. Acepta el servicio solo si puedes completarlo y actualiza sus estados desde el panel."
  },
  {
    topic: "conductor",
    patterns: [
      /\b(quiero|deseo|puedo) (ser|trabajar como|registrarme como) (chofer|conductor|mototaxista|taxista)\b/,
      /\b(chofer|conductor|mototaxi|mototaxista|taxista|trabajar en ober|conduce)\b/,
      /\b(bono|300 cordobas|300 c[oó]rdobas)\b/
    ],
    answer: () => "Ober incorpora conductores de taxi y motocicleta, además de proveedores para entregas y envíos según las categorías disponibles. Para iniciar, abre la sección «Conduce» o visita oberr.app/chofer, crea tu cuenta o inicia sesión y completa la solicitud paso a paso. Después el equipo administrativo revisa la información y los documentos del conductor y del vehículo antes de activar la cuenta. En Nicaragua existe una promoción de C$300 para conductores elegibles después de la aprobación administrativa; no se aplica automáticamente a otros países."
  },
  {
    topic: "registro",
    patterns: [
      /\b(como|cómo) (me registro|registrarme|crear una cuenta|creo mi cuenta|me inscribo)\b/,
      /\b(registro|registrarme|crear cuenta|abrir cuenta|inscribirme|no tengo cuenta)\b/
    ],
    answer: role => role === "conductor"
      ? "Para registrarte como conductor, entra en oberr.app/chofer, crea tu cuenta o inicia sesión y completa los pasos del formulario. Envía la solicitud para revisión. La cuenta solo podrá activarse cuando el equipo administrativo apruebe los requisitos y el vehículo correspondiente. Si me dices qué paso o campo estás viendo, te explico cómo completarlo."
      : "Para usar Ober como pasajero, abre la aplicación, selecciona la opción de crear cuenta e introduce los datos que solicita el formulario. Después inicia sesión y podrás configurar el punto de recogida, el destino y el servicio que necesitas. Si ya tienes cuenta, utiliza «Iniciar sesión»."
  },
  {
    topic: "ubicacion",
    patterns: [
      /\b(ubicacion|gps|mapa|no encuentra mi ubicacion|no aparece mi ubicacion|permiso de ubicacion|localizacion)\b/
    ],
    answer: role => role === "conductor"
      ? "Para que Ober pueda mostrarte solicitudes cercanas, activa la ubicación del teléfono, concede el permiso de ubicación a Ober y mantén internet activo. En Android revisa que el ahorro de batería no limite la actividad de la aplicación. Activa tu disponibilidad desde el panel cuando estés listo para trabajar."
      : "Activa la ubicación del teléfono y concede permiso a Ober. En el mapa revisa que el punto de recogida esté colocado correctamente; puedes ajustarlo si el GPS no coincide con tu dirección. También debes confirmar el destino seleccionado antes de solicitar el viaje."
  },
  {
    topic: "cuenta",
    patterns: [
      /\b(contrasena|password|iniciar sesion|no puedo entrar|olvide mi clave|recuperar cuenta|cerrar sesion|correo electronico)\b/
    ],
    answer: () => "Para acceder a Ober utiliza el correo y la contraseña de tu cuenta. Si olvidaste la contraseña, utiliza la opción de recuperación que aparece en la pantalla de acceso. No compartas tu contraseña ni códigos de seguridad con nadie. Si el acceso sigue fallando, contacta a soporte."
  },
  {
    topic: "seguridad",
    patterns: [
      /\b(emergencia|accidente|peligro|acoso|amenaza|choque|incidente|seguridad)\b/
    ],
    answer: () => "Si existe peligro inmediato o una emergencia, contacta primero a los servicios de emergencia y autoridades locales. El asistente de Ober no es un canal de emergencia ni puede enviar ayuda urgente. Cuando estés a salvo, informa lo ocurrido al equipo de soporte."
  },
  {
    topic: "privacidad",
    patterns: [
      /\b(privacidad|datos personales|mis datos|informacion personal|ubicacion personal)\b/
    ],
    answer: () => "Ober utiliza los datos necesarios para administrar cuentas y coordinar los servicios solicitados. La ubicación se utiliza cuando una función la necesita y el usuario concede el permiso correspondiente. Puedes consultar la Política de Privacidad desde el pie de página de la aplicación."
  },
  {
    topic: "soporte",
    patterns: [
      /\b(soporte|ayuda humana|hablar con alguien|reclamo|queja|reportar|contactar|asesor|persona real)\b/
    ],
    answer: () => "Puedes hablar directamente con el equipo de soporte de Ober mediante el botón «Soporte por WhatsApp» de este asistente. Describe el problema e incluye el identificador del viaje o solicitud si lo tienes. Nunca envíes contraseñas, códigos de acceso ni claves privadas."
  }
];

function getGeneralAnswer(question: string, role: OberAssistantRole): string {
  const q = normalize(question);
  if (/\b(hola|buenas|buenos dias|buenas tardes|buenas noches|hey|saludos)\b/.test(q)) {
    return "¡Hola! Soy el asistente local de Ober. Puedo explicarte cómo solicitar un viaje, registrarte como conductor, usar entregas y envíos, entender comisiones, billeteras, pagos, ubicación y seguridad. ¿Qué necesitas resolver?";
  }
  if (/\b(gracias|muchas gracias|te agradezco)\b/.test(q)) return "¡Con mucho gusto! Estoy aquí para ayudarte con el siguiente paso en Ober.";
  if (/\b(que hora es|hora actual|hora tenemos)\b/.test(q)) {
    return "La hora de tu dispositivo es " + new Intl.DateTimeFormat("es-NI", { hour: "numeric", minute: "2-digit", timeZoneName: "short" }).format(new Date()) + ".";
  }
  if (/\b(que es ober|para que sirve ober|que hace ober|explicame ober|de que trata ober)\b/.test(q)) {
    return "Ober es una plataforma de movilidad y servicios que conecta a personas con proveedores disponibles. Desde la aplicación puedes solicitar viajes en taxi o motocicleta, pedir entregas y enviar paquetes. Los conductores pueden registrarse, gestionar su disponibilidad, recibir solicitudes y consultar sus servicios y billeteras desde su panel.";
  }
  if (/\b(en que me puedes ayudar|que puedes hacer|como me ayudas|para que me puedes ayudar|ayudame)\b/.test(q)) {
    return "Puedo guiarte en tareas concretas de Ober: pedir un taxi o moto, elegir recogida y destino, revisar una solicitud, registrarte como pasajero o conductor, entender comisiones y billeteras, configurar ubicación, solicitar entregas o envíos, revisar métodos de pago y contactar soporte. También puedo explicarte la pantalla en la que estás. ¿Qué quieres hacer ahora?";
  }
  return role === "conductor"
    ? "Puedo ayudarte con tu registro de conductor, aprobación, vehículo, disponibilidad, ubicación, solicitudes, viajes, entregas, comisiones, billeteras y métodos de cobro. Dime qué necesitas hacer y te explicaré el proceso correspondiente."
    : "Puedo ayudarte a solicitar un viaje, elegir recogida y destino, pedir entregas o envíos, crear tu cuenta, revisar métodos de pago, seguir una solicitud y resolver problemas de ubicación. Dime qué necesitas hacer y te guiaré paso a paso.";
}

export function getOberScreenGuidance(pathname: string, role: OberAssistantRole): string {
  const path = pathname.toLowerCase();
  if (/chofer|conductor/.test(path) || role === "conductor") {
    return "Estás en una sección de conductores. Aquí puedo orientarte sobre registro, documentos, vehículo, aprobación, disponibilidad, solicitudes, viajes y billetera. Si estás completando un formulario, dime el nombre del campo o el paso que aparece; no necesito que compartas contraseñas ni datos bancarios.";
  }
  if (/login|auth|acceso|registro/.test(path)) return "Estás en una pantalla de acceso o registro. Puedes crear una cuenta o iniciar sesión con tus credenciales. Si me dices qué mensaje aparece, te ayudo a resolverlo.";
  if (/ride|viaje|mapa/.test(path)) return "Estás en una sección de viajes o mapa. Confirma el punto de recogida y el destino, revisa la categoría y el precio, y luego solicita el viaje.";
  return "Estás usando Ober. Puedo orientarte sobre viajes, entregas, envíos, registro, pagos, comisiones, billeteras, ubicación, cuenta y seguridad.";
}

export function answerOberLocally(
  question: string,
  role: OberAssistantRole,
  pathname: string,
  previousTopic?: OberTopic,
  screenContext?: string
): { text: string; topic?: OberTopic; confidence: number } {
  const q = normalize(question);
  if (!q) return { text: "Escríbeme qué necesitas hacer en Ober y te guiaré paso a paso.", confidence: 0 };

  if (/^(si|claro|ok|dale|continuar|siguiente|de acuerdo)$/.test(q) && previousTopic) {
    const followups: Partial<Record<OberTopic, string>> = {
      registro: "Perfecto. ¿Estás creando una cuenta de pasajero o completando la solicitud para conducir?",
      conductor: "Muy bien. ¿Ya abriste el formulario de conductor o necesitas llegar a la sección «Conduce»?",
      viajes: "Vamos paso a paso. ¿Ya confirmaste el punto de recogida y el destino en el mapa?",
      entregas: "De acuerdo. ¿Vas a solicitar una entrega o enviar un paquete?",
      pagos: "¿Tu duda es sobre cómo pagar un servicio o sobre un cobro que ya se realizó?",
      saldo: "¿Quieres revisar el porcentaje de comisión, el saldo de la billetera o una recarga?",
      ubicacion: "¿El problema está en encontrar tu ubicación o en colocar correctamente el punto de recogida?",
      soporte: "¿Quieres que te ayude a explicar el problema al equipo de soporte?"
    };
    if (followups[previousTopic]) return { text: followups[previousTopic]!, topic: previousTopic, confidence: 0.96 };
  }

  // Choose the most specific matching intent. Commission is intentionally
  // classified separately from payment methods to avoid the previous collision.
  for (const intent of intents) {
    if (intent.patterns.some(pattern => pattern.test(q))) {
      return { text: intent.answer(role, q), topic: intent.topic, confidence: 0.94 };
    }
  }

  const screen = screenContext || getOberScreenGuidance(pathname, role);
  const general = getGeneralAnswer(q, role);
  const isKnownGeneral = /\b(hola|buenas|gracias|que hora es|hora actual|que es ober|para que sirve ober|que hace ober|en que me puedes ayudar|que puedes hacer|como me ayudas|ayudame)\b/.test(q);
  if (isKnownGeneral) return { text: general, topic: "general", confidence: 0.98 };

  return {
    text: "No quiero darte una instrucción inventada. " + screen + " Cuéntame qué botón, mensaje o paso estás intentando usar y te explicaré lo que corresponde. Si necesitas atención de una persona, abre «Soporte por WhatsApp».",
    topic: "general",
    confidence: 0.35
  };
}
