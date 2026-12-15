# Ober project rules

- Keep the intentionally reset application minimal until the owner requests feature restoration; this avoids reviving removed functionality.
- Use TanStack Start with the shared Lovable Vite configuration and package scripts for dev, build, and build:dev; the platform needs these entry points to preview and publish.
- Keep the root document in src/routes/__root.tsx, the home page in src/routes/index.tsx, and generate routeTree.gen.ts through TanStack tooling; this preserves file-based routing.
- Do not enable Lovable Cloud or Lovable authentication; the owner requires independent external Supabase.
- Keep environment credentials out of new commits; runtime configuration is not part of source recovery.

- Admin access is granted only by a fresh query of public.user_roles (role super_admin) for the signed-in user ID, via src/lib/roles.ts; never by email, metadata or local storage. Edge Functions stay the authority for privileged writes.

- Admin application inspection uses the existing `/` passenger view and `/chofer` screen in read-only mode; suppress driver dispatch/GPS/availability and passenger mutations, and bind role verification to the current identity and token to prevent impersonation or stale authorization.

- Fare card choice uses one rule everywhere (src/lib/fare-scope.ts, mirrored in create-fare-quote): active, effective city card first, else country card (city_id null), newest effective_from then id; never row order. The admin editor edits the row for an explicit country/city scope.
- Do not send a Photon `lang` param other than default/de/en/fr; "es" returns HTTP 400 and city detection silently fails.
- Fare rate changes propagate via the public Realtime broadcast topic `ober-fare-rates` (scope only, no prices; src/lib/fare-rate-events.ts): the admin panel announces after save and a DB trigger migration does it for any write; listeners refetch debounced, and passengers refresh only an open unconsumed quote in their scope (throttled 5 s). fare_rate_cards is not readable by clients, so postgres_changes cannot be used.
- Keep native install events in the singleton bootstrap in src/lib/pwa-install.ts and invoke prompt synchronously on click; appinstalled alone confirms installation, avoiding stale events and false success.
- Preserve manifest id/start_url/scope and the existing messaging worker; validate PNG CRCs and pixels because valid dimensions alone do not make an icon decodable by Chrome.
- Use MapLibre's named or namespace exports, not a default import; the installed ESM package has no default export.

- App email uses Lovable-managed sending through the server-only template helper in src/lib/email-templates; keep delivery, retries, suppression and unsubscribe handling there, with no email queue, email tables or browser-accessible send endpoint.
