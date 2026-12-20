import { createFileRoute, Link } from "@tanstack/react-router";

const WHATS_SHOP_MARKETPLACE_URL = "https://whatsshop.app/?source=ober&delivery=1";

export const Route = createFileRoute("/delivery")({
  head: () => ({
    meta: [
      { title: "Ober Delivery · WhatsShop" },
      { name: "description", content: "Explora comercios, realiza tus compras y continúa con Ober." },
    ],
  }),
  component: OberDeliveryMarketplace,
});

function OberDeliveryMarketplace() {
  return (
    <main style={{ minHeight: "100dvh", height: "100dvh", display: "flex", flexDirection: "column", overflow: "hidden", background: "#0b1420", color: "#f5f7fa" }}>
      <header style={{ minHeight: 68, flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, padding: "10px 16px", borderBottom: "1px solid rgba(255,255,255,.12)", background: "#101b27" }}>
        <Link to="/" style={{ display: "inline-flex", alignItems: "center", gap: 8, color: "#f5f7fa", textDecoration: "none", fontSize: 13, fontWeight: 700, whiteSpace: "nowrap" }}>
          <span aria-hidden="true" style={{ fontSize: 20, lineHeight: 1 }}>‹</span>
          Volver a Ober
        </Link>
        <div style={{ minWidth: 0, textAlign: "center" }}>
          <strong style={{ display: "block", fontSize: 14, letterSpacing: ".02em" }}>Ober Delivery</strong>
          <span style={{ display: "block", color: "#b9c4d0", fontSize: 11 }}>Compra en WhatsShop · Entrega con Ober</span>
        </div>
        <a href={WHATS_SHOP_MARKETPLACE_URL} target="_blank" rel="noopener noreferrer" style={{ color: "#b7f52c", fontSize: 11, fontWeight: 700, textDecoration: "none", whiteSpace: "nowrap" }}>
          Abrir aparte
        </a>
      </header>
      <iframe
        title="Marketplace WhatsShop dentro de Ober"
        src={WHATS_SHOP_MARKETPLACE_URL}
        allow="geolocation; clipboard-write"
        referrerPolicy="strict-origin-when-cross-origin"
        loading="eager"
        style={{ display: "block", width: "100%", flex: "1 1 auto", minHeight: 0, border: 0, background: "#fff" }}
      />
      <footer style={{ minHeight: 30, flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center", padding: "5px 12px", borderTop: "1px solid rgba(255,255,255,.1)", color: "#b9c4d0", background: "#101b27", fontSize: 10, textAlign: "center" }}>
        Tu compra se gestiona en WhatsShop y el servicio de entrega se coordina con Ober.
      </footer>
    </main>
  );
}

export default OberDeliveryMarketplace;
