import { useEffect, useState, type FormEvent } from "react";
import type { OberSession } from "../lib/auth";
import { supabaseConfig } from "../lib/auth";
import { OberMillasPanel } from "./OberMillasPanel";

type PassengerProfile = {
  display_name: string | null;
  avatar_path: string | null;
  gender: "male" | "female" | "unspecified" | null;
};

const MAX_PHOTO_BYTES = 5 * 1024 * 1024;
const ALLOWED_PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"];

async function createPhotoUrl(path: string | null, accessToken: string) {
  if (!path || path.startsWith("http") || path.includes("..")) return "";
  const { url, key } = supabaseConfig();
  const response = await fetch(
    url + "/storage/v1/object/sign/ober-passenger-avatars/" + path.split("/").map(encodeURIComponent).join("/"),
    {
      method: "POST",
      headers: { apikey: key, Authorization: "Bearer " + accessToken, "Content-Type": "application/json" },
      body: JSON.stringify({ expiresIn: 3600 }),
    },
  );
  if (!response.ok) return "";
  const data = await response.json() as { signedURL?: string; signedUrl?: string };
  const signed = data.signedURL || data.signedUrl || "";
  return signed.startsWith("http") ? signed : signed ? url + "/storage/v1" + signed : "";
}

export function PassengerProfileEditor({ session }: { session: OberSession }) {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [profileExists, setProfileExists] = useState(true);
  const [displayName, setDisplayName] = useState("");
  const [gender, setGender] = useState<PassengerProfile["gender"]>("unspecified");
  const [avatarPath, setAvatarPath] = useState<string | null>(null);
  const [photoUrl, setPhotoUrl] = useState("");
  const [photo, setPhoto] = useState<File | null>(null);
  const [notice, setNotice] = useState("");
  const [previewUrl, setPreviewUrl] = useState("");

  useEffect(() => {
    if (!photo) { setPreviewUrl(""); return; }
    const objectUrl = URL.createObjectURL(photo);
    setPreviewUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [photo]);

  async function loadProfile() {
    setLoading(true);
    setNotice("");
    try {
      const { url, key } = supabaseConfig();
      const response = await fetch(
        url + "/rest/v1/profiles?id=eq." + encodeURIComponent(session.user.id) + "&select=display_name,avatar_path,gender",
        { headers: { apikey: key, Authorization: "Bearer " + session.access_token } },
      );
      if (!response.ok) throw new Error("No se pudo cargar tu perfil.");
      const rows = await response.json() as PassengerProfile[];
      const profile = rows[0];
      setProfileExists(Boolean(profile));
      setDisplayName(profile?.display_name || String(session.user.user_metadata?.full_name || session.user.user_metadata?.display_name || ""));
      setAvatarPath(profile?.avatar_path ?? null);
      setPhotoUrl(await createPhotoUrl(profile?.avatar_path ?? null, session.access_token));
      setGender(profile?.gender ?? "unspecified");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "No se pudo cargar tu perfil.");
    } finally {
      setLoading(false);
    }
  }

  async function saveProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const name = displayName.trim();
    if (name.length < 2 || name.length > 100) {
      setNotice("Escribe tu nombre (entre 2 y 100 caracteres).");
      return;
    }
    if (photo && (!ALLOWED_PHOTO_TYPES.includes(photo.type) || photo.size > MAX_PHOTO_BYTES)) {
      setNotice("Selecciona una foto JPG, PNG o WEBP de máximo 5 MB.");
      return;
    }

    setSaving(true);
    setNotice("");
    try {
      const { url, key } = supabaseConfig();
      let nextAvatarPath = avatarPath;
      if (photo) {
        const extension = photo.type === "image/png" ? "png" : photo.type === "image/webp" ? "webp" : "jpg";
        const objectPath = session.user.id + "/" + crypto.randomUUID() + "." + extension;
        const upload = await fetch(
          url + "/storage/v1/object/ober-passenger-avatars/" + objectPath.split("/").map(encodeURIComponent).join("/"),
          {
            method: "POST",
            headers: {
              apikey: key,
              Authorization: "Bearer " + session.access_token,
              "Content-Type": photo.type,
              "x-upsert": "false",
            },
            body: photo,
          },
        );
        if (!upload.ok) throw new Error("No se pudo subir la foto. Inténtalo nuevamente.");
        nextAvatarPath = objectPath;
      }

      const payload = { display_name: name, gender: gender || "unspecified", avatar_path: nextAvatarPath };
      const endpoint = url + "/rest/v1/profiles" + (profileExists ? "?id=eq." + encodeURIComponent(session.user.id) : "");
      const response = await fetch(endpoint, {
        method: profileExists ? "PATCH" : "POST",
        headers: {
          apikey: key,
          Authorization: "Bearer " + session.access_token,
          "Content-Type": "application/json",
          Prefer: "return=minimal",
        },
        body: JSON.stringify(profileExists ? payload : { id: session.user.id, ...payload }),
      });
      if (!response.ok) throw new Error("La foto se subió, pero no se pudieron guardar los datos del perfil. Vuelve a guardar.");
      setAvatarPath(nextAvatarPath);
      setPhotoUrl(await createPhotoUrl(nextAvatarPath, session.access_token));
      setPhoto(null);
      setProfileExists(true);
      setNotice("Tu perfil se actualizó correctamente.");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "No se pudo guardar tu perfil.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <button type="button" className="auth-action" onClick={() => { setOpen(true); void loadProfile(); }}>
        <span>Mi perfil</span>
      </button>
      {open && <div role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !saving) setOpen(false); }}
        style={{ position: "fixed", inset: 0, zIndex: 1100, background: "rgba(5,12,20,.76)", display: "grid", placeItems: "center", padding: 16 }}>
        <section role="dialog" aria-modal="true" aria-labelledby="passenger-profile-title"
          style={{ width: "min(100%, 440px)", maxHeight: "90dvh", overflowY: "auto", background: "#101b27", color: "#f5f7fa", border: "1px solid rgba(255,255,255,.14)", borderRadius: 20, padding: 22, boxShadow: "0 24px 80px rgba(0,0,0,.4)" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12 }}>
            <div><span className="panel-eyebrow">CUENTA Ober</span><h2 id="passenger-profile-title" style={{ margin: "7px 0 0" }}>Mi perfil de pasajero</h2></div>
            <button type="button" aria-label="Cerrar" disabled={saving} onClick={() => setOpen(false)} style={{ background: "transparent", color: "inherit", border: 0, fontSize: 26, cursor: "pointer" }}>×</button>
          </div>
          {loading ? <p role="status">Cargando perfil…</p> : <form onSubmit={saveProfile} style={{ display: "grid", gap: 13, marginTop: 18 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
              {previewUrl || photoUrl
                ? <img src={previewUrl || photoUrl} alt="Foto de perfil" style={{ width: 76, height: 76, borderRadius: "50%", objectFit: "cover", border: "2px solid rgba(255,255,255,.2)" }} />
                : <div aria-hidden="true" style={{ width: 76, height: 76, borderRadius: "50%", display: "grid", placeItems: "center", background: "rgba(255,255,255,.12)", fontSize: 34 }}>{gender === "male" ? "👨" : gender === "female" ? "👩" : "👤"}</div>}
              <label style={{ display: "grid", gap: 5, fontSize: 13, fontWeight: 650 }}>
                Fotografía (opcional)
                <input type="file" accept="image/jpeg,image/png,image/webp" disabled={saving} onChange={(event) => { const file = event.currentTarget.files?.[0] ?? null; setPhoto(file); setNotice(""); }} />
                <small style={{ color: "#b9c4d0", fontWeight: 400 }}>Elige una foto de tu teléfono. JPG, PNG o WEBP · Máximo 5 MB.</small>
              </label>
            </div>
            <label style={{ display: "grid", gap: 6, fontSize: 14, fontWeight: 650 }}>Nombre que verá el conductor
              <input value={displayName} onChange={(event) => setDisplayName(event.target.value)} maxLength={100} minLength={2} required disabled={saving}
                style={{ padding: 12, borderRadius: 10, border: "1px solid #425264", background: "#0b1420", color: "white", fontSize: 16 }} />
            </label>
            <label style={{ display: "grid", gap: 6, fontSize: 14, fontWeight: 650 }}>Avatar predeterminado
              <select value={gender || "unspecified"} onChange={(event) => setGender(event.target.value as PassengerProfile["gender"])} disabled={saving}
                style={{ padding: 12, borderRadius: 10, border: "1px solid #425264", background: "#0b1420", color: "white", fontSize: 16 }}>
                <option value="unspecified">Prefiero no indicarlo</option>
                <option value="female">Mujer</option>
                <option value="male">Hombre</option>
              </select>
            </label>
            <button className="main-cta" type="submit" disabled={saving}>{saving ? "Guardando…" : "Guardar perfil"}</button>
          </form>}
          {notice && <p role="status" style={{ color: "#b9e6a6", fontSize: 13, lineHeight: 1.5 }}>{notice}</p>}
          <OberMillasPanel session={session} />
          <p style={{ color: "#b9c4d0", fontSize: 12, lineHeight: 1.5, marginBottom: 0 }}>Tu fotografía es opcional. El conductor verá tu nombre y tu foto o avatar cuando reciba tu solicitud de viaje.</p>
        </section>
      </div>}
    </>
  );
}
