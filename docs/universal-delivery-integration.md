# OBER Universal Delivery Integration (v1)

## Customer experience: WhatsShop inside OBER Delivery
- OBER is the customer-facing entry point for the delivery journey.
- When the customer taps **Delivery** in OBER, show the WhatsShop marketplace experience as an integrated section of OBER (not a generic external-link handoff).
- The customer browses WhatsShop stores and products, selects a store, builds a cart, enters delivery details, and confirms the order from the OBER delivery journey.
- Preserve the WhatsShop merchant catalog, store identity, product variants, prices, availability, and merchant order inbox as the source of truth. Do not duplicate catalog data into OBER.
- Keep OBER navigation and the customer's delivery context available when moving between store discovery, cart, order confirmation, and live delivery tracking.
- Use a documented, authenticated server-to-server API between the platforms. Do not embed partner secrets in the OBER browser bundle, and do not depend on third-party cookies or an iframe that may be blocked by browser framing policy.

## Commercial and payment rules
- The partner platform / merchant collects and verifies the merchandise payment voucher.
- OBER MUST NOT dispatch until the merchant has approved the order and verified the merchandise payment.
- OBER's delivery fee is separate from the merchandise total and is paid directly to the assigned driver using cash or bank_transfer.
- OBER does not collect or verify the merchandise payment and does not receive the merchandise funds.

## Order lifecycle
1. Customer starts in OBER → Delivery → integrated WhatsShop marketplace.
2. WhatsShop creates the merchant order and preserves the existing WhatsApp notification to the store.
3. Customer pays the merchandise amount to the merchant and submits the voucher using the store's existing payment method.
4. Merchant verifies the voucher and approves the order in WhatsShop.
5. Only then does the trusted server request OBER delivery, with a unique idempotency key.
6. OBER dispatches to an eligible, online delivery driver; driver accepts and OBER assigns exactly one driver.
7. Driver reports at_pickup, picked_up, in_transit, then delivered.
8. OBER status events update WhatsShop and the OBER customer tracking screen.

## API authentication and deployment requirements
- Each partner receives a unique random API key. Store only its SHA-256 hash in delivery_partners.api_key_hash.
- Send it as Authorization: Bearer <partner-key>; never expose it in browser code.
- Provision partner keys out-of-band through a trusted administrator process. Do not commit keys or service-role credentials.
- Requests must use HTTPS, JSON, a unique Idempotency-Key, and signed server-to-server callbacks.
- Configure webhook delivery with retry, signature verification, and event IDs before enabling production synchronization.

## Create request payload
```json
{
  "external_order_id": "ORDER-123",
  "external_store_id": "store-uuid-or-stable-id",
  "store_name": "Comercio",
  "customer_name": "Cliente",
  "customer_phone": "+505...",
  "pickup_address": "Dirección del comercio",
  "pickup_latitude": 12.13,
  "pickup_longitude": -86.25,
  "delivery_address": "Dirección del cliente",
  "delivery_latitude": 12.14,
  "delivery_longitude": -86.24,
  "items": [{"name":"Producto","quantity":2,"notes":""}],
  "merchant_approved_at": "2026-12-09T18:00:00Z",
  "currency_code": "NIO",
  "delivery_fee_minor": 5000,
  "currency_exponent": 2,
  "driver_payment_method": "cash"
}
```

The API must validate coordinates, currency, nonnegative fee, method, approval timestamp, payload size and idempotency. Do not expose this schema as a public endpoint until Edge Function authentication, partner provisioning, driver offer inbox, webhook retries and end-to-end tests are deployed.

## Production gate
This branch is an implementation proposal, not a live integration. The integrated marketplace screen, API endpoints, driver offers, webhook synchronization, partner secrets, migrations and end-to-end tests must all be implemented and verified before production enablement.
