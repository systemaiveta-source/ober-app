<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.

## What Lovable manages

Rules outside this block are the project's own. Change the pieces below in
Lovable, not by hand. With the [Lovable MCP](https://mcp.lovable.dev)
connected, `send_message` asks Lovable to do it; otherwise ask the user to
use the editor.

- **Database.** Do not add or edit `supabase/migrations/` or `drizzle/`.
  Ask Lovable to change the schema.
- **Generated files.** Do not edit a file whose header says it is automatically
  generated.
- **AI gateway.** Keep model calls on Lovable's gateway, and keep
  `LOVABLE_API_KEY` out of browser code.
- **Connectors.** Lovable provides native connectors. `list_connectors` shows
  which are enabled; `add_connector` only returns the dashboard link. When a
  connector is enabled, calls go through the connector gateway and need
  `LOVABLE_API_KEY`. When Lovable does not provide one, users can bring their
  own key and store it in Secrets.
- **Secrets.** Lovable manages them. Do not put secret values in the repo.
<!-- LOVABLE:END -->

## Ober
- Backend will be an external Supabase project added later via GitHub; do not enable Lovable Cloud or Lovable auth (user requirement).
- Logo is a CDN asset (src/assets/ober-logo.jpg.asset.json): white-on-black; light mode uses invert + mix-blend-multiply, dark uses screen.
- Dark mode follows the OS via prefers-color-scheme overrides in styles.css.
- Render ServiceTrackingMap in the shared service list so customer and driver views use the same per-service tracking subscription and persisted coordinates.
- Publish driver GPS only for their assigned active services, independently of availability for new requests; completed and cancelled services stop sharing.
- Live marker updates preserve the map viewport so zoom and pan are not overridden during a journey.

- Check external Supabase public auth settings before Google OAuth redirects; disabled providers must leave users on Ober with a recoverable message and email access.
