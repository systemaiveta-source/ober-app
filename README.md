# OBER

Global mobility and delivery platform built from a clean, independently managed codebase.

## Product surfaces

- **OBER Usuario** — passenger, delivery and parcel booking.
- **OBER Chófer** — driver onboarding, availability, trip and delivery operations.
- **OBER Admin** — country, city, service, safety, pricing and operational control.
- **OBER Global** — country-aware currency, locale, time zone and service configuration.

## Technology

- GitHub is the source of truth for application code and migrations.
- Supabase provides PostgreSQL, Auth, Storage and Realtime.
- Lovable is used for visual preview and supported project workflows; application changes must remain reviewable in Git.
- Never expose Supabase secret/service-role keys in browser code.

## Architecture principles

1. Global-ready from the first schema: country, city, currency and locale are explicit.
2. Multi-role identities: one account may be a customer, driver, dispatcher or administrator with scoped permissions.
3. Database-enforced access: RLS is enabled on every exposed application table.
4. Server-authoritative operations: pricing, matching, payments, role assignment and trip state transitions are never trusted to the client.
5. Auditable changes: database changes are versioned in `supabase/migrations`.

## Development

The first migration establishes the global reference catalogs and secure identity/onboarding foundation. Feature domains (dispatch, trips, deliveries, pricing, payments, safety and analytics) are added as separately reviewed migrations.

See [docs/architecture.md](docs/architecture.md).
