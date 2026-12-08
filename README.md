# Ober

Crear un proyecto nuevo e independiente llamado Ober .



Ober  será una plataforma integral tipo Uber con tres servicios principales:



1. Ober  TAXI: transporte de pasajeros y viajes bajo demanda.

2. Ober DELIVERY: entrega de productos comprados en comercios de WhatsShop.

3. Ober  ENVÍOS: recogida y entrega de paquetes, documentos y mercancías.



Utilizar el logotipo oficial de Ober proporcionado, conservando su diseño y tipografía, con adaptación para modo claro y oscuro.



Crear únicamente la estructura inicial del proyecto:



- Pantalla de bienvenida.

- Identidad visual oficial.

- Diseño adaptable a móviles y computadoras.

- Configuración inicial del proyecto.

- Preparación para desarrollo posterior.



INSTRUCCIÓN MUY IMPORTANTE SOBRE LOS CRÉDITOS:



Utilizar exclusivamente los créditos diarios gratuitos de compilación disponibles para crear este proyecto.



NO utilizar créditos adicionales de Lovable.

NO comprar créditos.

NO activar planes ni servicios de pago.

NO realizar generaciones adicionales.

NO construir todavía las funcionalidades completas.



No crear bases de datos ni autenticación de Lovable. La base de datos será Supabase externo e independiente.



El código completo y las funcionalidades se incorporarán posteriormente mediante GitHub, utilizando como base el proyecto Let's Go, sin modificar Let's Go ni WhatsShop.



El proyecto debe quedar independiente y preparado para utilizar GitHub, Supabase externo, dominio propio, servicios de Google y notificaciones push.



Crear solamente el proyecto inicial de Ober utilizando los créditos diarios gratuitos disponibles.

This project was built with [Lovable](https://lovable.dev).

**Live app**: https://ober-app.lovable.app

## Build with Lovable

Continue developing this project in the [Lovable editor](https://lovable.dev/projects/778487a9-aa7e-4d10-8727-0194e2f5eb47).

- **Ship faster**: describe what you want to build and Lovable handles the code.
- **Stay in sync**: every change made in Lovable is committed straight to this repository.
- **Full ownership**: this code is yours. Push to `main` on GitHub and your changes sync back into Lovable, ready for your next prompt.

## Development

Prefer working locally? You need Node.js and npm — [install with nvm](https://github.com/nvm-sh/nvm#installing-and-updating).

```sh
git clone <this-repository-url>
cd <repository-name>
npm i
npm run dev
```


## Integraciones de Google y notificaciones

El flujo de acceso incluye **Continuar con Google** mediante Supabase Auth OAuth. En el proyecto Supabase independiente de Ober, activa el proveedor Google en Authentication → Sign In / Providers y registra en Google Cloud OAuth 2.0 el URI de callback:

`https://xttnnyykvhbajfkqjuxx.supabase.co/auth/v1/callback`

En Supabase → Authentication → URL Configuration, agrega como Redirect URL el origen de producción de Ober y los orígenes de desarrollo que realmente utilices. No publiques el Client Secret de Google en el frontend.

Para Google Maps, configura `VITE_GOOGLE_MAPS_API_KEY` en el entorno de compilación del frontend. La clave debe tener habilitadas Maps JavaScript API, Places API y Geocoding API, y estar restringida por los dominios web reales de Ober.

Web Push utiliza `VITE_VAPID_PUBLIC_KEY` en el frontend y los secretos `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` y `VAPID_SUBJECT` en Supabase Edge Functions. La clave privada nunca debe tener prefijo `VITE_` ni enviarse al navegador. La función `send-push` requiere una sesión autenticada y está desplegada con verificación JWT.

Estas credenciales deben configurarse en los paneles correspondientes antes de considerar las tres integraciones operativas en producción. No se deben guardar secretos en Git.
