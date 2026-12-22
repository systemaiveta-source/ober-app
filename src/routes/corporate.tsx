import { useEffect, useState, type FormEvent, type CSSProperties } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { CorporateFleetDashboard } from "../components/CorporateFleetDashboard";
import { getCurrentSession, signInWithPassword, signOut, signUpWithPassword, type OberSession } from "../lib/auth";

export const Route = createFileRoute("/corporate")({
  component: CorporateRoute,
});

function CorporateRoute() {
  const [session, setSession] = useState<OberSession | null>(null);
  const [loading, setLoading] = useState(true);
  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    void getCurrentSession().then((value) => {
      if (active) setSession(value);
    }).catch(() => {
      if (active) setError("No se pudo recuperar la sesión. Inicia sesión nuevamente.");
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true); setError(""); setNotice("");
    try {
      if (mode === "signin") {
        const next = await signInWithPassword(email, password);
        setSession(next);
      } else {
        const result = await signUpWithPassword(email, password, {
          display_name: name.trim(),
          username: name.trim().replace(/\s+/g, "_").slice(0, 32),
          country_code: "NI",
          preferred_currency_code: "NIO",
          locale: "es",
        });
        if (result.session) {
          setSession(result.session);
        } else {
          setMode("signin");
          setNotice("La cuenta fue creada. Si la confirmación de correo está habilitada, confirma tu dirección y luego inicia sesión.");
        }
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo completar el acceso.");
    } finally {
      setBusy(false);
    }
  }

  async function logout() {
    await signOut();
    setSession(null);
    setPassword("");
  }

  if (loading) return <main style={{ minHeight: "100vh", display: "grid", placeItems: "center", background: "#08131f", color: "#eaf2fb" }}>Cargando Ober Corporativo…</main>;
  if (session) return <CorporateFleetDashboard session={session} onSignOut={() => void logout()} />;

  return (
    <main style={{ minHeight: "100vh", display: "grid", placeItems: "center", padding: 20, background: "radial-gradient(ellipse at top,#173b3b 0%,#08131f 55%)", color: "#eef5ff", fontFamily: 'Inter,"DM Sans",system-ui,sans-serif' }}>
      <section style={{ width: "min(100%,430px)", padding: 28, border: "1px solid #2b4358", borderRadius: 18, background: "#112238", boxShadow: "0 24px 70px #0005" }}>
        <a href="/" style={{ color: "#f6fbff", textDecoration: "none", fontSize: 22, fontWeight: 900 }}>Ober <span style={{ color: "#a7d66f", fontSize: 11, letterSpacing: 1 }}>CORPORATIVO</span></a>
        <h1 style={{ margin: "22px 0 7px", fontSize: 25 }}>{mode === "signin" ? "Acceso empresarial" : "Crear cuenta empresarial"}</h1>
        <p style={{ margin: "0 0 20px", color: "#aebfd0", fontSize: 13, lineHeight: 1.6 }}>Administra y monitorea únicamente los conductores vinculados a tu empresa.</p>
        <form onSubmit={submit} style={{ display: "grid", gap: 13 }}>
          {mode === "signup" && <label style={{ display: "grid", gap: 6, color: "#c6d5e3", fontSize: 12 }}>Nombre del administrador<input required minLength={2} maxLength={80} value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" style={fieldStyle} /></label>}
          <label style={{ display: "grid", gap: 6, color: "#c6d5e3", fontSize: 12 }}>Correo electrónico<input required type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} style={fieldStyle} /></label>
          <label style={{ display: "grid", gap: 6, color: "#c6d5e3", fontSize: 12 }}>Contraseña<input required type="password" minLength={6} autoComplete={mode === "signin" ? "current-password" : "new-password"} value={password} onChange={(e) => setPassword(e.target.value)} style={fieldStyle} /></label>
          <button type="submit" disabled={busy} style={{ minHeight: 44, border: 0, borderRadius: 9, background: "#a7d66f", color: "#14220e", fontWeight: 900, cursor: "pointer" }}>{busy ? "Procesando…" : mode === "signin" ? "Iniciar sesión" : "Crear cuenta"}</button>
        </form>
        {error && <p role="alert" style={{ color: "#ffc4bd", fontSize: 12, lineHeight: 1.5 }}>{error}</p>}
        {notice && <p role="status" style={{ color: "#b8f0c5", fontSize: 12, lineHeight: 1.5 }}>{notice}</p>}
        <p style={{ marginTop: 18, color: "#aebfd0", fontSize: 12 }}>{mode === "signin" ? "¿Tu empresa aún no tiene cuenta?" : "¿Ya tienes una cuenta?"}{" "}
          <button type="button" onClick={() => { setMode(mode === "signin" ? "signup" : "signin"); setError(""); setNotice(""); }} style={{ border: 0, padding: 0, background: "transparent", color: "#a7d66f", fontWeight: 800, cursor: "pointer" }}>{mode === "signin" ? "Regístrate aquí" : "Iniciar sesión"}</button>
        </p>
      </section>
    </main>
  );
}

const fieldStyle: CSSProperties = {
  boxSizing: "border-box",
  width: "100%",
  padding: "12px 13px",
  border: "1px solid #3a526a",
  borderRadius: 9,
  background: "#0a1726",
  color: "#f3f8ff",
  fontSize: 14,
};
