# OBER Universal Delivery Integration (v1)

## Commercial and payment rules
- The partner platform collects and verifies the merchandise payment voucher.
- The partner MUST call OBER only after the merchant has approved the order and verified that voucher.
- OBER's delivery fee is separate from the merchandise total and is paid directly to the assigned driver using `cash` or `bank_transfer`.
- OBER does not collect or verify the merchandise payment and does not receive the merchandise funds.

## Order lifecycle
1. Partner creates a delivery request after merchant approval.
2. OBER dispatches it to an eligible, online delivery driver.
3. Driver accepts; OBER atomically assigns one driver only.
4. Driver reports `at_pickup`, `picked_up`, `in_transit`, then `delivered`.
5. OBER emits status events for partner synchronization.

## API authentication and deployment requirements
- Each partner receives a unique random API key. Store only its SHA-256 hash in `delivery_partners.api_key_hash`.
- Send it as `Authorization: Bearer <partner-key>`; never expose it in browser code.
- Provision partner keys out-of-band through a trusted administrator process. Do not commit keys or service-role credentials.
- Requests must use HTTPS, JSON, a unique `Idempotency-Key`, and a signed server-to-server connection at the gateway.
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

The integration must validate coordinates, currency, nonnegative fee, method, approval timestamp, payload size and idempotency. Do not use this v1 schema as a public endpoint until the Edge Function authentication, partner provisioning, driver offer inbox, webhook retries and end-to-end tests are deployed.
