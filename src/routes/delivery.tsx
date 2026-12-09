import { createFileRoute, Link } from "@tanstack/react-router";

const WHATSShop_MARKETPLACE_URL = "https://whatsshop.app/?source=ober&delivery=1";

export const Route = createFileRoute("/delivery")({
  head: () => ({
    meta: [
      { title: "OBER Delivery · WhatsShop" },
      { name: "description", content: "Explora comercios y realiza tus compras desde OBER Delivery." },
    ],
  }),
  component: OberDeliveryMarketplace,
});

function OberDeliveryMarketplace() {
  return (
    <main className="ober-delivery-marketplace">
      <header className="ober-delivery-marketplace__header">
        <Link to="/" className="ober-delivery-marketplace__back" aria-label="Volver a OBER">←</Link>
        <div>
          <strong>OBER <span>DELIVERY</span></strong>
          <small>Comercios y compras con WhatsShop</small>
        </div>
        <a href={WHATSShop_MARKETPLACE_URL} target="_blank" rel="noreferrer" className="ober-delivery-marketplace__open">Abrir aparte ↗</a>
      </header>
      <section className="ober-delivery-marketplace__content" aria-label="Marketplace WhatsShop integrado en OBER">
        <iframe title="Marketplace WhatsShop dentro de OBER Delivery" src={WHATSShop_MARKETPLACE_URL} allow="geolocation; clipboard-read; clipboard-write" referrerPolicy="strict-origin-when-cross-origin" />
        <noscript><p>Activa JavaScript para comprar desde OBER Delivery.</p></noscript>
      </section>
    </main>
  );
}

export default OberDeliveryMarketplace;

/* Scoped styles are included here so the embedded marketplace fills mobile and desktop screens. */
const deliveryStyles = `
.ober-delivery-marketplace{min-height:100dvh;height:100dvh;display:flex;flex-direction:column;background:#10120f;color:#f8fff1}
.ober-delivery-marketplace__header{height:64px;flex:none;display:flex;align-items:center;gap:14px;padding:0 16px;border-bottom:1px solid #ffffff18;background:#141914}
.ober-delivery-marketplace__header>div{display:flex;flex-direction:column;gap:3px;min-width:0}
.ober-delivery-marketplace__header strong{font-size:14px;letter-spacing:.08em}
.ober-delivery-marketplace__header strong span{color:#a6df38}
.ober-delivery-marketplace__header small{font-size:11px;color:#aab4a4}
.ober-delivery-marketplace__back{font-size:25px;color:#b8ed56;text-decoration:none;padding:4px 8px}
.ober-delivery-marketplace__open{margin-left:auto;color:#b8ed56;font-size:12px;font-weight:700;text-decoration:none}
.ober-delivery-marketplace__content{flex:1;min-height:0}
.ober-delivery-marketplace__content iframe{display:block;width:100%;height:100%;border:0;background:#fff}
@media(max-width:520px){.ober-delivery-marketplace__header{height:58px;padding:0 10px;gap:8px}.ober-delivery-marketplace__open{font-size:11px}}
`;
if (typeof document !== "undefined" && !document.getElementById("ober-delivery-marketplace-styles")) { const style = document.createElement("style"); style.id = "ober-delivery-marketplace-styles"; style.textContent = deliveryStyles; document.head.appendChild(style); }