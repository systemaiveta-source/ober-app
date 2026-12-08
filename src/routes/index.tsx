import { useState, type ReactNode } from "react";
import { createFileRoute } from "@tanstack/react-router";

type Service = "taxi" | "moto" | "delivery" | "parcel";
type View = "rider" | "driver" | "admin";

const serviceItems: { id: Service; name: string; subtitle: string; icon: string; badge: string }[] = [
  { id: "taxi", name: "OBER Taxi", subtitle: "Car rides", icon: "car", badge: "Everyday" },
  { id: "moto", name: "OBER Moto", subtitle: "Motorcycle rides", icon: "bike", badge: "Quick trips" },
  { id: "delivery", name: "OBER Delivery", subtitle: "Food & shopping", icon: "bag", badge: "At your door" },
  { id: "parcel", name: "OBER Envíos", subtitle: "Packages & documents", icon: "box", badge: "Send anything" },
];

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "OBER — Move your world" },
      { name: "description", content: "Rides, delivery and sending in one global mobility experience." },
      { property: "og:title", content: "OBER — Move your world" },
      { property: "og:description", content: "One platform for rides, deliveries and sending." },
      { property: "og:type", content: "website" },
    ],
  }),
  component: OberHome,
});

function Icon({ name, size = 20 }: { name: string; size?: number }) {
  const common = { width: size, height: size, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.7, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };
  const paths: Record<string, ReactNode> = {
    car: <><path d="m5 11 1.5-4.5A2 2 0 0 1 8.4 5h7.2a2 2 0 0 1 1.9 1.5L19 11"/><path d="M3 11h18l1 3v5h-2v-2H4v2H2v-5l1-3Z"/><path d="M6 14h.01M18 14h.01"/></>,
    bike: <><circle cx="5.5" cy="17.5" r="3.5"/><circle cx="18.5" cy="17.5" r="3.5"/><path d="m8.5 17.5 4-8h3l3 8M10 9h4M7 14l5 0"/></>,
    bag: <><path d="M5 8h14l1 13H4L5 8Z"/><path d="M9 9V6a3 3 0 0 1 6 0v3"/></>,
    box: <><path d="m12 3 9 5-9 5-9-5 9-5Z"/><path d="M3 8v9l9 5 9-5V8M12 13v9"/></>,
    pin: <><path d="M20 10c0 5-8 11-8 11S4 15 4 10a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="2.5"/></>,
    shield: <><path d="M12 22s8-4 8-11V5l-8-3-8 3v6c0 7 8 11 8 11Z"/><path d="m9 12 2 2 4-4"/></>,
    globe: <><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a15 15 0 0 1 0 18M12 3a15 15 0 0 0 0 18"/></>,
    arrow: <><path d="M5 12h14M13 6l6 6-6 6"/></>,
    user: <><circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/></>,
    check: <path d="m5 12 4 4L19 6"/>,
    clock: <><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></>,
  };
  return <svg {...common} aria-hidden="true">{paths[name] ?? <circle cx="12" cy="12" r="8" />}</svg>;
}

function OberHome() {
  const [view, setView] = useState<View>("rider");
  const [service, setService] = useState<Service>("taxi");
  const [pickup, setPickup] = useState("");
  const [destination, setDestination] = useState("");
  const [notice, setNotice] = useState("");

  const selected = serviceItems.find((item) => item.id === service)!;

  return (
    <main className="ober-app">
      <header className="site-header">
        <a className="wordmark" href="/" aria-label="OBER home"><span className="wordmark-symbol">O</span><span>OBER<span className="wordmark-dot">.</span></span></a>
        <nav className="desktop-nav"><a href="#services">Services</a><a href="#promise">Why OBER</a><a href="#partner" onClick={() => setView("driver")}>Become a partner</a></nav>
        <div className="header-actions"><button className="market-button"><Icon name="globe" size={16}/> Global <span className="chevron">⌄</span></button><button className="sign-in" onClick={() => setNotice("Account access will be enabled after the authentication module is connected.")}><Icon name="user" size={16}/> Sign in</button></div>
      </header>

      <section className="hero-section">
        <div className="hero-content">
          <div className="overline"><span className="overline-line"/> MOBILITY, WITHOUT LIMITS</div>
          <h1>Your world.<br/><em>In motion.</em></h1>
          <p className="hero-lede">Get there, send it, or bring it closer. One thoughtful experience for every journey and every delivery.</p>
          <div className="view-tabs" role="tablist" aria-label="OBER experiences">
            <button className={view === "rider" ? "view-tab active" : "view-tab"} onClick={() => { setView("rider"); setNotice(""); }}><Icon name="user" size={16}/> Ride & send</button>
            <button className={view === "driver" ? "view-tab active" : "view-tab"} onClick={() => { setView("driver"); setNotice(""); }}><Icon name="bike" size={16}/> Drive</button>
            <button className={view === "admin" ? "view-tab active" : "view-tab"} onClick={() => { setView("admin"); setNotice(""); }}><Icon name="shield" size={16}/> Operations</button>
          </div>

          {view === "rider" && <div className="action-panel" id="services">
            <div className="panel-top"><div><span className="panel-eyebrow">START WITH OBER</span><h2>Where to today?</h2></div><span className="availability"><i/> Ready for your city</span></div>
            <div className="service-options">
              {serviceItems.map((item) => <button key={item.id} onClick={() => setService(item.id)} className={service === item.id ? "service-card chosen" : "service-card"}>
                <span className="service-symbol"><Icon name={item.icon} size={21}/></span><span className="service-copy"><strong>{item.name}</strong><small>{item.subtitle}</small></span>{service === item.id && <span className="selected-check"><Icon name="check" size={13}/></span>}
              </button>)}
            </div>
            <div className="location-fields">
              <label><span className="location-marker start-marker"/><input aria-label="Pickup location" placeholder="Pickup location" value={pickup} onChange={(event) => setPickup(event.target.value)}/></label>
              <span className="location-connector"/>
              <label><span className="location-marker end-marker"/><input aria-label="Destination" placeholder="Where are you going?" value={destination} onChange={(event) => setDestination(event.target.value)}/></label>
            </div>
            <button className="main-cta" onClick={() => setNotice("The booking flow will activate when maps, authentication and dispatch are connected. This preview does not create a real trip.")}>Continue with {selected.name}<Icon name="arrow" size={18}/></button>
            <div className="panel-foot"><Icon name="shield" size={14}/> Upfront clarity. Verified partners. Support that stays with you.</div>
            {notice && <p className="inline-notice" role="status">{notice}</p>}
          </div>}

          {view === "driver" && <div className="action-panel partner-panel" id="partner">
            <span className="panel-eyebrow">YOUR ROAD. YOUR RULES.</span><h2>Make every mile count.</h2>
            <p>Join a platform built to help independent drivers work flexibly, see their earnings clearly and grow across more than one service.</p>
            <div className="benefit-rows"><span><Icon name="check" size={16}/> Choose the services you offer</span><span><Icon name="check" size={16}/> Track trips and earnings transparently</span><span><Icon name="check" size={16}/> One profile, multiple vehicle types</span></div>
            <button className="main-cta" onClick={() => setNotice("Driver registration will open when secure sign-up and document verification are ready.")}>Explore driving with OBER<Icon name="arrow" size={18}/></button>
            {notice && <p className="inline-notice" role="status">{notice}</p>}
          </div>}

          {view === "admin" && <div className="action-panel partner-panel">
            <span className="panel-eyebrow">OBER CONTROL CENTER</span><h2>One view. Every market.</h2>
            <p>Give each country and city team the tools and permissions to operate safely, consistently and locally.</p>
            <div className="admin-pills"><span><Icon name="globe" size={15}/> Countries</span><span><Icon name="pin" size={15}/> Cities</span><span>↗ Pricing</span><span><Icon name="shield" size={15}/> Safety</span></div>
            <button className="main-cta" onClick={() => setNotice("The protected administrator portal will be enabled after roles and authentication are configured.")}>Administrator access<Icon name="arrow" size={18}/></button>
            {notice && <p className="inline-notice" role="status">{notice}</p>}
          </div>}
        </div>

        <div className="city-art" aria-label="Stylized city map representing OBER services">
          <div className="art-grid"/>
          <svg className="street-map" viewBox="0 0 600 650" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
            <path d="M-30 125C90 90 120 235 250 205S420 120 650 175M-40 330C95 290 140 380 260 350S450 265 650 315M90-30C160 120 100 210 185 315S250 500 210 680M420-30C355 100 455 215 390 335S430 510 510 680M-30 525C100 480 205 560 325 510S480 445 650 495"/>
            <path className="street-secondary" d="M-10 220 620 420M40 590 570 40M280-10 320 660M-10 430 620 100"/>
          </svg>
          <div className="city-route"><span className="route-origin"/><span className="route-destination"><Icon name="pin" size={17}/></span></div>
          <div className="map-chip chip-taxi"><Icon name="car" size={16}/> OBER Taxi</div>
          <div className="map-chip chip-moto"><Icon name="bike" size={16}/> OBER Moto</div>
          <div className="map-chip chip-delivery"><Icon name="box" size={16}/> OBER Delivery</div>
          <div className="map-emblem"><span className="emblem-ring"/><span className="emblem-letter">O</span><small>MOVE YOUR WORLD</small></div>
          <div className="floating-note note-top"><span className="note-icon"><Icon name="clock" size={17}/></span><span><b>Time well spent</b><small>More ways to get there</small></span></div>
          <div className="floating-note note-bottom"><span className="note-icon soft"><Icon name="globe" size={17}/></span><span><b>Local by nature</b><small>Global by design</small></span></div>
          <div className="map-caption"><i/><span><b>Every journey, connected</b><small>One tap closer to what matters</small></span><Icon name="arrow" size={17}/></div>
        </div>
      </section>

      <section className="promise-strip" id="promise">
        <div><Icon name="shield" size={21}/><span><b>Safety comes first</b><small>Trust built into every step</small></span></div>
        <div><Icon name="globe" size={21}/><span><b>Designed for the world</b><small>Local currency, language and time</small></span></div>
        <div><Icon name="clock" size={21}/><span><b>Your time matters</b><small>Clear journeys, fewer barriers</small></span></div>
      </section>
      <footer className="site-footer"><span>© {new Date().getFullYear()} OBER Mobility</span><span>Move beyond mobility.</span><span className="preview-label"><i/> Product preview</span></footer>
    </main>
  );
}
