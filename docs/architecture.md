# Ober global architecture

## Product boundaries

Ober is a multi-country mobility and logistics platform. The initial service catalog is taxi, moto-taxi, delivery and parcel/document shipping. User, driver and administration experiences share one identity and policy model, but have separate application routes and permission scopes.

## Global configuration

- ISO country code is the stable country key.
- ISO 4217 currency code is the stable currency key; monetary values will be stored as integer minor units plus currency code, never floating-point amounts.
- City configuration owns its IANA timezone and may override the country's default currency.
- Country and city availability are explicit; new territories are disabled until operational, legal, support, payment and safety settings are reviewed.
- Locale is user-selectable and must not be inferred solely from IP address.

## Identity and authorization

Supabase Auth owns credentials and sessions. `profiles` stores public application profile attributes. `user_roles` stores server-assigned roles with optional country/city scope. Client users can read their own profile and role assignments but cannot grant roles or elevate privileges. Role assignment and privileged moderation must run in trusted server-side code.

Never authorize using user-editable user metadata. Do not expose a service-role or secret key to the client.

## Data access

Every table in the exposed `public` schema must have RLS enabled and explicit grants/policies. Catalogs expose enabled reference data only. User-owned rows are scoped with `auth.uid()`. Admin and cross-user operations are implemented through authenticated server-side functions with explicit authorization checks and audit trails.

## Core domains to add in later migrations

1. Driver profiles, vehicle registration and document verification.
2. Service areas, geospatial pickup/dropoff and driver location telemetry.
3. Quote engine, configurable fare rules and currency-aware pricing.
4. Dispatch/matching, trip lifecycle and cancellation policies.
5. Delivery jobs, proof of pickup/dropoff and chain of custody.
6. Payment intents, provider adapters, cash and country-specific settlement.
7. Ratings, support, safety incidents and emergency workflows.
8. Promotions, commissions, driver wallet and payout reconciliation.
9. Country/city admin console, audit log and global operations analytics.

## Operational safeguards

- Use integer minor units for all prices and explicit currency codes.
- Store event timestamps in UTC; render using the configured IANA timezone.
- Keep trip status transitions server-authoritative and append an immutable event history.
- Location sharing is purpose-limited, consent-aware and retained only as long as operationally necessary.
- Do not launch a country until local legal, tax, insurance, payment, privacy and safety requirements are validated.
