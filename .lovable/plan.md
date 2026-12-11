# Auditoría Moto Taxi: cálculo de cotización (sin cambios aplicados)

## Resultado
La fórmula es correcta. Con base 40, reserva 0, km 8, minuto 0, mínima 60, redondeo 5 y multiplicador 1 da el precio esperado. El riesgo real es otro: la cotización puede usar una tarifa distinta de la que guardó el admin. Hay una tarifa de Managua sembrada a nivel ciudad (base 50, km 10, mínima 80) y, cuando se detecta la ciudad, tiene prioridad sobre la tarifa de país. No pude leer las filas reales de la base externa, así que esta causa es probable pero no está confirmada.

## Recorrido de extremo a extremo
1. Pasajero: `src/routes/index.tsx` L469 asigna `moto` → `moto_taxi`, que es la categoría correcta. En L503-505 llama a `requestFareQuote` con `cityId` (la ciudad detectada en L181).
2. `src/lib/ride.ts` L60-79 envía `country_code`, `city_id`, `service_code`, `currency_code` y las coordenadas a la función `create-fare-quote`.
3. `supabase/functions/create-fare-quote/index.ts`:
   - Distancia (L138-160): se usa la ruta por carretera de OSRM, no la línea recta. `distance_meters = Math.round(route.distance)` en metros y `duration_seconds = ceil(route.duration)`. MapLibre no participa en el precio.
   - Selección de tarifa (L163-188): `findRate(cityId)` busca primero `city_id = ciudad`; solo si no encuentra nada usa `city_id IS NULL` (tarifa de país). Toma la fila activa más reciente.
   - Fórmula, `calculateFare` (L38-61), en este orden:
     `raw = base + reserva + ceil(metros×km/1000) + ceil(seg×minuto/60)`
     → `× multiplicador` (en milésimas, redondeo hacia arriba)
     → `max(…, mínima)` → redondeo hacia arriba al múltiplo de `redondeo`.
     La base y el km se suman una sola vez y el multiplicador se aplica una sola vez.
   - Exponente (L190-194): debe coincidir con el de `currencies.minor_unit`. NIO = 0 (seed `20261208170000_seed_nicaragua_fares.sql`), así que 40 se guarda como 40.
4. Viaje: el RPC `create_ride_from_fare_quote` (`20261209043000_ober_ride_payment_verification.sql`, L267-303) copia `v_quote.amount_minor` a `estimated_fare_minor` sin recalcular. Al completarse, `final_fare_minor = estimated_fare_minor`. El precio cotizado, el guardado y el final son el mismo.
5. Admin: `src/components/CountryManagement.tsx` L45 hace `minor()` = valor × 10^exponente (NIO → ×1). L169 crea la tarifa con `city_id: null` (país) o actualiza `currentRate.id`. `manage-fare-rates` L82-131 valida y guarda sin alterar los valores.

## Hallazgos
- H1 (probable causa): tarifa de ciudad frente a tarifa de país. `seed_nicaragua_fares.sql` L24-40 crea una tarifa Moto Taxi de Managua (`city_id` = Managua) con 50/0/10/0/80/5/1. El admin crea las tarifas a nivel país (`city_id null`). Si el pasajero tiene Managua detectada, la función usa la tarifa de Managua y no la del admin.
- H2: el panel no distingue entre ciudad y país. En `CountryManagement.tsx` L99-103, `selectedRates` filtra solo por país y `currentRate` toma la primera fila activa de la categoría. Puede mostrar o editar la fila de Managua o la de país según el orden, y no indica cuál es.
- H3: valores por defecto. `CountryManagement.tsx` L20/L71/L121 usa 70/0/15/1/100/1/1 cuando no encuentra tarifa. Son los valores del formulario, no de la cotización: si el admin guarda sin revisar, se quedan.
- H4: tarifas globales antiguas. `20261208220000_ober_global_country_fares_all_services.sql` sembró una tarifa de país para NI moto_taxi en USD convertidos. El admin la sustituye o la edita; no se suma a nada.
- H5: la pantalla muestra `(distance_meters/1000).toFixed(1)` km (index.tsx L982). Es la distancia por carretera, que suele ser mayor que la línea recta. Que el pasajero vea más km de los que imagina no es un error de cálculo.
- No encontré duplicación de base ni de km, ni un multiplicador extra, ni una categoría equivocada, ni errores de exponente NIO. `src/lib/fare.ts` (cliente) no aplica el multiplicador, pero no se usa para el precio real.

## Pruebas matemáticas (distancia exacta por carretera, minuto 0)
Configuración del admin (40/0/8/0/60/5/1): precio = max(40 + 8×km, 60), redondeado hacia arriba a 5.

| km | cálculo | admin | si usa la tarifa de Managua sembrada (50/10/80) |
|----|---------|-------|------------------------------------|
| 5  | 40+40   | C$80  | C$100 |
| 10 | 40+80   | C$120 | C$150 |
| 15 | 40+120  | C$160 | C$200 |
| 20 | 40+160  | C$200 | C$250 |
| 25 | 40+200  | C$240 | C$300 |
| 30 | 40+240  | C$280 | C$350 |

Con distancias fraccionarias, por ejemplo 5,3 km: 40 + ceil(42,4) = 83 → C$85. Las distancias menores de 2,5 km aplican la mínima de C$60.

## Primer paso de verificación (necesita acceso de lectura a la base externa)
Consultar `fare_rate_cards` donde `country_code='NI'` y `service_code='moto_taxi'` y comparar `city_id`, los valores e `is_active`. Después revisar en `fare_quotes` las últimas cotizaciones de moto_taxi para ver qué `rate_card_id` usaron. Si el `rate_card_id` es la fila de Managua, H1 queda confirmada.

## Corrección mínima propuesta (no aplicada)
- Opción A, solo datos: desactivar (`is_active=false`) la tarifa Moto Taxi de Managua a nivel ciudad para que la búsqueda use la del país, o ponerle los mismos valores que el admin.
- Opción B, código: en `CountryManagement.tsx` filtrar `currentRate` a `city_id == null` y mostrar aparte las tarifas de ciudad con un aviso de que tienen prioridad.
- Opcional: en la cotización devolver qué tarifa se usó (`rate_card_id`, ciudad o país) para que el pasajero o el admin lo vean.
