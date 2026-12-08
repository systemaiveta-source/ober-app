import { createFileRoute } from "@tanstack/react-router";
import { Car, ShoppingBag, Package } from "lucide-react";
import logo from "@/assets/ober-logo.jpg.asset.json";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Ober — Taxi, Delivery y Envíos" },
      { name: "description", content: "Ober: transporte, delivery y envíos en una sola plataforma." },
    ],
  }),
  component: Index,
});

const services = [
  { icon: Car, name: "Ober TAXI", desc: "Transporte de pasajeros y viajes bajo demanda." },
  { icon: ShoppingBag, name: "Ober DELIVERY", desc: "Entrega de productos de comercios WhatsShop." },
  { icon: Package, name: "Ober ENVÍOS", desc: "Recogida y entrega de paquetes y documentos." },
];

function Index() {
  return (
    <main className="min-h-screen bg-background text-foreground flex flex-col">
      <section className="flex flex-1 flex-col items-center justify-center px-6 py-16 text-center">
        <img
          src={logo.url}
          alt="Ober"
          className="w-64 sm:w-96 invert mix-blend-multiply dark:invert-0 dark:mix-blend-screen"
        />
        <p className="mt-2 max-w-md text-lg text-muted-foreground">
          Viaja, recibe y envía. Todo en una sola app.
        </p>
        <div className="mt-12 grid w-full max-w-4xl gap-4 sm:grid-cols-3">
          {services.map(({ icon: Icon, name, desc }) => (
            <div key={name} className="rounded-2xl border bg-card p-6 text-left">
              <Icon className="h-8 w-8" />
              <h2 className="mt-4 text-lg font-bold tracking-tight">{name}</h2>
              <p className="mt-1 text-sm text-muted-foreground">{desc}</p>
            </div>
          ))}
        </div>
        <p className="mt-12 text-xs uppercase tracking-widest text-muted-foreground">Próximamente</p>
      </section>
    </main>
  );
}
