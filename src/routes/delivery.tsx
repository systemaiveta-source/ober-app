import { useEffect } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";

const WHATSShop_MARKETPLACE_URL = "https://whatsshop.app/?source=ober&delivery=1";

export const Route = createFileRoute("/delivery")({
  head: () => ({
    meta: [
      { title: "Ober Delivery · WhatsShop" },
      { name: "description", content: "Explora comercios y realiza tus compras desde Ober Delivery." },
    ],
  }),
  component: OberDeliveryMarketplace,
});

function OberDeliveryMarketplace() {
  useEffect(() => {
    // Use a first-party top-level navigation: WhatsShop may block iframe embedding
    // through its security headers, and third-party cookies are not required.
    window.location.replace(WHATSShop_MARKETPLACE_URL);
  }, []);

  return (
    <main className="ober-delivery-handoff">
      <p>Abriendo WhatsShop Delivery…</p>
      <a href={WHATSShop_MARKETPLACE_URL}>Si no se abre automáticamente, toca aquí para continuar.</a>
      <Link to="/">Volver a Ober</Link>
    </main>
  );
}

export default OberDeliveryMarketplace;
