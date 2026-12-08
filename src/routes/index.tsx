import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import {
  ArrowRight, CarFront, Clock3, MapPin, PackageCheck, ShieldCheck,
  ShoppingBag, Sparkles, Sun, Moon, Menu, ChevronRight, Navigation,
  WalletCards, Star, Truck, Zap,
} from "lucide-react";
import logo from "@/assets/ober-logo.jpg.asset.json";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "OBER — Muévete. Recibe. Envía." },
      { name: "description", content: "Tu ciudad se mueve con OBER. Taxi, delivery y envíos en una sola experiencia." },
    ],
  }),
  component: Home,
});

const services = [
  { id: "taxi", label: "OBER TAXI", subtitle: "Muévete a tu manera", description: "Pide un viaje seguro, conoce tu tarifa y sigue a tu conductor en tiempo real.", icon: CarFront, color: "mint", tag: "Viajes bajo demanda", action: "Solicitar un viaje" },
  { id: "delivery", label: "OBER DELIVERY", subtitle: "Lo que te gusta, en tu puerta", description: "Compra en tus comercios favoritos de WhatsShop y recibe sin complicaciones.", icon: ShoppingBag, color: "violet", tag: "Tiendas de WhatsShop", action: "Explorar delivery" },
  { id: "envios", label: "OBER ENVÍOS", subtitle: "Envía con confianza", description: "Documentos, paquetes y mercancías con seguimiento desde la recogida.", icon: PackageCheck, color: "amber", tag: "Paquetería local", action: "Enviar un paquete" },
];

function Home() {
  const [active, setActive] = useState("taxi");
  const [dark, setDark] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const current = services.find((s) => s.id === active) ?? services[0];
  const ActiveIcon = current.icon;

  return (
    <main className={dark ? "ober-app dark-mode" : "ober-app"}>
      <div className="ober-glow ober-glow-one" />
      <div className="ober-glow ober-glow-two" />
      <header className="ober-header">
        <a className="ober-brand" href="/" aria-label="OBER inicio">
          <img src={logo.url} alt="OBER" />
        </a>
        <nav className={menuOpen ? "ober-nav open" : "ober-nav"}>
          <a href="#servicios" onClick={() => setMenuOpen(false)}>Servicios</a>
          <a href="#como-funciona" onClick={() => setMenuOpen(false)}>Cómo funciona</a>
          <a href="#seguridad" onClick={() => setMenuOpen(false)}>Seguridad</a>
        </nav>
        <div className="ober-header-actions">
          <button className="theme-toggle" onClick={() => setDark(!dark)} aria-label="Cambiar tema">{dark ? <Sun size={18}/> : <Moon size={18}/>}</button>
          <a className="login-link" href="#acceso">Iniciar sesión</a>
          <a className="header-cta" href="#servicios">Comenzar <ArrowRight size={16}/></a>
          <button className="mobile-menu" onClick={() => setMenuOpen(!menuOpen)} aria-label="Abrir menú"><Menu/></button>
        </div>
      </header>

      <section className="ober-hero">
        <div className="hero-copy">
          <div className="eyebrow"><span className="live-dot"/> TU CIUDAD, EN MOVIMIENTO</div>
          <h1>Todo lo que necesitas.<br/><span>En un solo viaje.</span></h1>
          <p className="hero-description">Muévete, recibe tus compras o envía lo que importa. Una experiencia sencilla, confiable y hecha para tu día a día.</p>
          <div className="hero-actions">
            <a href="#servicios" className="primary-button">Descubrir OBER <ArrowRight size={18}/></a>
            <a href="#como-funciona" className="secondary-button">Así funciona <span>↗</span></a>
          </div>
          <div className="hero-trust">
            <div className="trust-avatars"><span>O</span><span>B</span><span>E</span></div>
            <div><strong>Una sola plataforma</strong><small>Tres formas de hacer más fácil tu día</small></div>
          </div>
        </div>
        <div className="hero-visual">
          <div className="visual-orbit orbit-one"/><div className="visual-orbit orbit-two"/>
          <div className="map-grid"/>
          <div className="map-pin pin-a"><MapPin size={17}/></div>
          <div className="map-pin pin-b"><Navigation size={16}/></div>
          <div className="route-line"/>
          <div className="floating-card ride-card"><div className="ride-icon"><CarFront/></div><div><strong>Tu próximo destino</strong><small>Tu ciudad está más cerca</small></div><span className="online-pill">En línea</span></div>
          <div className="floating-card delivery-card"><div className="delivery-icon"><PackageCheck/></div><div><strong>Todo va en camino</strong><small>Seguimiento en tiempo real</small></div><ChevronRight size={17}/></div>
          <div className="hero-center-mark"><img src={logo.url} alt="OBER"/></div>
          <div className="visual-caption"><Sparkles size={14}/> MUÉVETE CON LIBERTAD</div>
        </div>
      </section>

      <section className="service-section" id="servicios">
        <div className="section-heading">
          <div><div className="eyebrow">UNA APP. TRES SOLUCIONES.</div><h2>¿Qué necesitas hoy?</h2><p>Elige tu servicio y nosotros nos encargamos del resto.</p></div>
          <span className="section-index">01 <i/> 03</span>
        </div>
        <div className="service-layout">
          <div className="service-list">
            {services.map((service, i) => {
              const Icon = service.icon;
              return <button key={service.id} className={active === service.id ? "service-option selected " + service.color : "service-option"} onClick={() => setActive(service.id)}>
                <span className="service-number">0{i+1}</span><span className="service-option-icon"><Icon size={22}/></span><span className="service-option-copy"><strong>{service.label}</strong><small>{service.subtitle}</small></span><ArrowRight className="service-arrow" size={19}/>
              </button>;
            })}
          </div>
          <article className={"service-feature " + current.color}>
            <div className="feature-topline"><span>{current.tag}</span><span className="feature-spark"><Sparkles size={16}/></span></div>
            <div className="feature-icon"><ActiveIcon size={35}/></div>
            <h3>{current.subtitle}</h3><p>{current.description}</p>
            <a href="#acceso" className="feature-button">{current.action}<ArrowRight size={17}/></a>
            <div className="feature-watermark"><ActiveIcon size={170}/></div>
          </article>
        </div>
      </section>

      <section className="benefits-section" id="como-funciona">
        <div className="benefits-intro"><div className="eyebrow">DISEÑADO PARA TI</div><h2>Más simple.<br/><span>Más conectado.</span></h2><p>La tecnología trabaja detrás de escena para que tú solo disfrutes el camino.</p></div>
        <div className="benefit-grid">
          <div className="benefit-card"><span className="benefit-icon"><MapPin/></span><strong>Seguimiento en vivo</strong><p>Ubica tu viaje o pedido en el mapa y mantente al tanto de cada paso.</p></div>
          <div className="benefit-card"><span className="benefit-icon"><ShieldCheck/></span><strong>Confianza primero</strong><p>Perfiles, información del servicio y herramientas para viajar con tranquilidad.</p></div>
          <div className="benefit-card"><span className="benefit-icon"><WalletCards/></span><strong>Todo más claro</strong><p>Consulta tarifas, movimientos y el historial de tus servicios.</p></div>
          <div className="benefit-card"><span className="benefit-icon"><Zap/></span><strong>Una experiencia fluida</strong><p>Una plataforma pensada para funcionar bien desde tu teléfono o computadora.</p></div>
        </div>
      </section>

      <section className="safety-strip" id="seguridad"><div className="safety-symbol"><ShieldCheck size={25}/></div><div><strong>Tu tranquilidad también es parte del viaje.</strong><p>Estamos construyendo una experiencia con seguimiento, información clara y soporte para cada servicio.</p></div><a href="#acceso">Conoce OBER <ArrowRight size={16}/></a></section>
      <footer className="ober-footer"><a className="footer-brand" href="/"><img src={logo.url} alt="OBER"/></a><span>Muévete. Recibe. Envía.</span><small>© {new Date().getFullYear()} OBER. Todos los derechos reservados.</small></footer>
    </main>
  );
}
