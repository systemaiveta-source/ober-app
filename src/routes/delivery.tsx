import { createFileRoute, Link } from "@tanstack/react-router";

const WHATSShop_MARKETPLACE_URL = "https://whatsshop.app/?source=ober&delivery=1";

export const Route = createFileRoute("/delivery")({
  head: () => ({
    meta: [
      { title: "Ober Delivery · Comprar en WhatsShop" },
      {
        name: "description",
        content: "Compra en tus comercios favoritos con WhatsShop y accede a la experiencia desde Ober Delivery.",
      },
    ],
  }),
  component: OberDeliveryMarketplace,
});

function OberDeliveryMarketplace() {
  return (
    <main className="ober-delivery-entry">
      <style>{`
        .ober-delivery-entry {
          min-height: 100dvh;
          box-sizing: border-box;
          display: grid;
          place-items: center;
          padding: max(24px, env(safe-area-inset-top)) 20px max(24px, env(safe-area-inset-bottom));
          background: radial-gradient(ellipse at 50% 20%, #26351e 0%, #141a13 48%, #0d110d 100%);
          color: #f5f8ef;
          font-family: "DM Sans", Arial, sans-serif;
        }
        .ober-delivery-entry * { box-sizing: border-box; }
        .ober-delivery-card {
          width: min(100%, 520px);
          padding: clamp(24px, 6vw, 42px);
          border: 1px solid #b7f52c38;
          border-radius: 26px;
          background: linear-gradient(150deg, #20291d, #141a13 76%);
          box-shadow: 0 24px 80px #0007;
          text-align: center;
        }
        .ober-delivery-brand {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          gap: 9px;
          margin-bottom: 32px;
          color: #f5f8ef;
          font-size: 24px;
          font-weight: 850;
          letter-spacing: -1px;
        }
        .ober-delivery-brand-mark {
          display: grid;
          width: 34px;
          height: 34px;
          place-items: center;
          border: 5px solid #a8e92c;
          border-radius: 50%;
          color: transparent;
        }
        .ober-delivery-eyebrow {
          margin: 0 0 12px;
          color: #b7f52c;
          font-size: 11px;
          font-weight: 850;
          letter-spacing: 2px;
          text-transform: uppercase;
        }
        .ober-delivery-card h1 {
          margin: 0;
          color: #f7faF3;
          font-size: clamp(30px, 7vw, 43px);
          font-weight: 850;
          letter-spacing: -1.8px;
          line-height: 1.08;
        }
        .ober-delivery-description {
          max-width: 390px;
          margin: 16px auto 26px;
          color: #c3cdbb;
          font-size: 14px;
          line-height: 1.7;
        }
        .ober-delivery-market {
          display: flex;
          align-items: center;
          gap: 14px;
          margin: 0 0 22px;
          padding: 16px;
          border: 1px solid #ffffff1c;
          border-radius: 16px;
          background: #ffffff08;
          text-align: left;
        }
        .ober-delivery-market-icon {
          display: grid;
          width: 48px;
          height: 48px;
          flex: 0 0 48px;
          place-items: center;
          border-radius: 13px;
          background: #b7f52c1c;
          color: #caff6a;
          font-size: 25px;
        }
        .ober-delivery-market strong { display: block; color: #f5f8ef; font-size: 15px; }
        .ober-delivery-market small { display: block; margin-top: 4px; color: #aebba4; font-size: 12px; line-height: 1.5; }
        .ober-delivery-continue {
          display: flex;
          min-height: 54px;
          align-items: center;
          justify-content: center;
          gap: 10px;
          width: 100%;
          border: 0;
          border-radius: 13px;
          background: #b7f52c;
          color: #17210f;
          font-size: 15px;
          font-weight: 900;
          text-decoration: none;
          transition: filter .15s ease, transform .15s ease;
        }
        .ober-delivery-continue:hover { filter: brightness(1.06); transform: translateY(-1px); }
        .ober-delivery-continue:focus-visible, .ober-delivery-back:focus-visible {
          outline: 3px solid #d9ff8c;
          outline-offset: 4px;
        }
        .ober-delivery-back {
          display: inline-block;
          margin-top: 22px;
          color: #c4d0b9;
          font-size: 13px;
          font-weight: 700;
          text-decoration: none;
        }
        .ober-delivery-back:hover { color: #d9ff8c; }
        .ober-delivery-note {
          margin: 18px 0 0;
          color: #84927b;
          font-size: 11px;
          line-height: 1.5;
        }
        html[data-theme="light"] .ober-delivery-entry {
          background: radial-gradient(ellipse at 50% 15%, #edf6df 0%, #f7f9f5 62%);
          color: #182016;
        }
        html[data-theme="light"] .ober-delivery-card {
          border-color: #a7c879;
          background: linear-gradient(150deg, #fff, #f0f6e9);
          box-shadow: 0 24px 70px #26391b18;
        }
        html[data-theme="light"] .ober-delivery-brand, html[data-theme="light"] .ober-delivery-card h1,
        html[data-theme="light"] .ober-delivery-market strong { color: #182016; }
        html[data-theme="light"] .ober-delivery-description { color: #53614b; }
        html[data-theme="light"] .ober-delivery-market { border-color: #d8e4ce; background: #f6f9f2; }
        html[data-theme="light"] .ober-delivery-market small, html[data-theme="light"] .ober-delivery-back { color: #58684d; }
        html[data-theme="light"] .ober-delivery-note { color: #718067; }
      `}</style>
      <section className="ober-delivery-card" aria-labelledby="ober-delivery-title">
        <div className="ober-delivery-brand" aria-label="Ober">
          <span className="ober-delivery-brand-mark" aria-hidden="true" />
          <span>Ober</span>
        </div>
        <p className="ober-delivery-eyebrow">Ober Delivery</p>
        <h1 id="ober-delivery-title">Tus compras, a un paso</h1>
        <p className="ober-delivery-description">
          Encuentra tiendas y productos en WhatsShop. Cuando el comercio confirme tu pedido,
          podrás solicitar la entrega con Ober.
        </p>
        <div className="ober-delivery-market">
          <span className="ober-delivery-market-icon" aria-hidden="true">▦</span>
          <span>
            <strong>Comprar en WhatsShop</strong>
            <small>Explora comercios, descubre productos y prepara tu pedido.</small>
          </span>
        </div>
        <a
          className="ober-delivery-continue"
          href={WHATSShop_MARKETPLACE_URL}
          target="_blank"
          rel="noopener noreferrer"
        >
          Explorar WhatsShop <span aria-hidden="true">→</span>
        </a>
        <p className="ober-delivery-note">
          WhatsShop se abrirá en otra pestaña. Ober permanecerá disponible para que puedas volver.
        </p>
        <Link className="ober-delivery-back" to="/">← Volver al inicio de Ober</Link>
      </section>
    </main>
  );
}

export default OberDeliveryMarketplace;
