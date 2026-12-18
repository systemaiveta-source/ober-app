import { useCallback, useEffect, useState, type FormEvent } from "react";
import { getCurrentSession, supabaseConfig, type OberSession } from "../lib/auth";
import { DriverAssistancePanel } from "./DriverAssistancePanel";

type Conversation = { id: string; user_id: string; user_role: "passenger" | "driver"; subject: string; status: "open" | "pending" | "resolved"; priority: string; created_at: string; updated_at: string; last_message_at: string };
type Message = { id: string; conversation_id: string; sender_id: string; sender_role: "passenger" | "driver" | "admin"; body: string; created_at: string };

const adminEmail = "systemaiveta@gmail.com";
const statusName: Record<string,string> = { open: "Abierto", pending: "Esperando respuesta", resolved: "Resuelto" };

export function OberSupportCenter() {
  const [session, setSession] = useState<OberSession | null>(null);
  const [admin, setAdmin] = useState(false);
  const [supportAgent, setSupportAgent] = useState(false);
  const [role, setRole] = useState<"passenger" | "driver">("passenger");
  const [open, setOpen] = useState(false);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [selected, setSelected] = useState("");
  const [messages, setMessages] = useState<Message[]>([]);
  const [subject, setSubject] = useState("");
  const [draft, setDraft] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  const openSupport = useCallback(async () => {
    const s = await getCurrentSession();
    setSession(s);
    setOpen(true);
    if (!s) { setAdmin(false); setSupportAgent(false); return; }
    try {
      const { url, key } = supabaseConfig();
      const response = await fetch(url + "/rest/v1/user_roles?select=role&user_id=eq." + s.user.id, { headers: { apikey: key, Authorization: "Bearer " + s.access_token }, cache: "no-store" });
      const rows = response.ok ? await response.json().catch(() => []) : [];
      setAdmin(s.user.email?.toLowerCase() === adminEmail || rows.some((r: {role:string}) => r.role === "super_admin"));
      setSupportAgent(rows.some((r: {role:string}) => ["support_agent","country_admin","city_admin"].includes(r.role)));
      setRole(rows.some((r: {role:string}) => r.role === "driver") ? "driver" : "passenger");
    } catch { setAdmin(s.user.email?.toLowerCase() === adminEmail); setSupportAgent(false); }
  }, []);

  const request = useCallback(async (path: string, init: RequestInit = {}) => {
    if (!session) throw new Error("Inicia sesión para contactar a soporte.");
    const { url, key } = supabaseConfig();
    const headers = new Headers(init.headers);
    headers.set("apikey", key);
    headers.set("Authorization", "Bearer " + session.access_token);
    headers.set("Accept", "application/json");
    if (init.body) headers.set("Content-Type", "application/json");
    const response = await fetch(url + "/rest/v1/" + path, { ...init, headers, cache: "no-store" });
    const data = await response.json().catch(() => null);
    if (!response.ok) throw new Error(data?.message || data?.details || "No se pudo conectar con soporte.");
    return data;
  }, [session]);

  const loadConversations = useCallback(async () => {
    if (!session) return;
    const query = admin
      ? "ober_support_conversations?select=*&order=updated_at.desc&limit=100"
      : "ober_support_conversations?select=*&user_id=eq." + session.user.id + "&order=updated_at.desc&limit=50";
    const rows = await request(query) as Conversation[];
    setConversations(rows);
    if (!selected && rows.length) setSelected(rows[0]!.id);
    if (selected && !rows.some(x => x.id === selected)) setSelected(rows[0]?.id || "");
  }, [session, admin, request, selected]);

  const loadMessages = useCallback(async () => {
    if (!selected || !session) { setMessages([]); return; }
    const rows = await request("ober_support_messages?select=*&conversation_id=eq." + selected + "&order=created_at.asc&limit=300") as Message[];
    setMessages(rows);
  }, [selected, session, request]);

  useEffect(() => {
    const openListener = () => { void openSupport(); };
    window.addEventListener("ober-open-support", openListener);
    let active = true;
    void getCurrentSession().then(async s => {
      if (!active) return;
      setSession(s);
      if (!s) { setAdmin(false); setSupportAgent(false); return; }
      const { url, key } = supabaseConfig();
      const response = await fetch(url + "/rest/v1/user_roles?select=role&user_id=eq." + s.user.id, { headers: { apikey: key, Authorization: "Bearer " + s.access_token }, cache: "no-store" });
      const rows = response.ok ? await response.json().catch(() => []) : [];
      if (!active) return;
      const isAdmin = s.user.email?.toLowerCase() === adminEmail || rows.some((r: {role:string}) => r.role === "super_admin");
      setAdmin(isAdmin);
      setSupportAgent(rows.some((r: {role:string}) => ["support_agent","country_admin","city_admin"].includes(r.role)));
      setRole(rows.some((r: {role:string}) => r.role === "driver") ? "driver" : "passenger");
    }).catch(() => {});
    return () => { active = false; window.removeEventListener("ober-open-support", openListener); };
  }, [openSupport]);

  useEffect(() => {
    if (!open || !session) return;
    let active = true;
    const refresh = async () => {
      try {
        await loadConversations();
        if (active) await loadMessages();
      } catch (e) { if (active) setNotice(e instanceof Error ? e.message : "Error de soporte."); }
    };
    void refresh();
    const timer = window.setInterval(() => { if (active) void refresh(); }, 3500);
    return () => { active = false; window.clearInterval(timer); };
  }, [open, session, loadConversations, loadMessages]);

  async function createConversation() {
    if (!session || busy) return;
    setBusy(true); setNotice("");
    try {
      const rows = await request("ober_support_conversations", { method: "POST", headers: { Prefer: "return=representation" }, body: JSON.stringify({ user_id: session.user.id, user_role: role, subject: subject.trim() || "Consulta de soporte" }) }) as Conversation[];
      const id = rows?.[0]?.id;
      if (!id) throw new Error("No se pudo crear el caso.");
      setSubject(""); setSelected(id); await loadConversations(); setNotice("Caso creado. Ya puedes escribir al equipo de soporte.");
    } catch (e) { setNotice(e instanceof Error ? e.message : "No se pudo crear el caso."); }
    finally { setBusy(false); }
  }

  async function sendMessage(e: FormEvent) {
    e.preventDefault();
    if (!session || !selected || !draft.trim() || busy) return;
    const body = draft.trim();
    setBusy(true); setNotice("");
    try {
      await request("ober_support_messages", { method: "POST", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ conversation_id: selected, sender_id: session.user.id, sender_role: admin ? "admin" : role, body }) });
      setDraft(""); await loadMessages(); await loadConversations();
    } catch (err) { setNotice(err instanceof Error ? err.message : "No se pudo enviar el mensaje."); }
    finally { setBusy(false); }
  }

  async function changeStatus(status: Conversation["status"]) {
    if (!selected || !admin) return;
    setBusy(true);
    try {
      await request("ober_support_conversations?id=eq." + selected, { method: "PATCH", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ status, updated_at: new Date().toISOString() }) });
      await loadConversations();
    } catch (e) { setNotice(e instanceof Error ? e.message : "No se pudo actualizar el caso."); }
    finally { setBusy(false); }
  }

  const current = conversations.find(x => x.id === selected);
  return <>
    {open && <section className="ober-support-panel" role="dialog" aria-label="Centro de soporte Ober">
      <header className="ober-support-head"><div><strong>{admin ? "Soporte Ober · Administración" : "Soporte Ober"}</strong><small>{admin ? "Bandeja de atención" : "Atención a pasajeros y conductores"}</small></div><button type="button" onClick={() => setOpen(false)} aria-label="Cerrar">×</button></header>
      {!session ? <div className="ober-support-empty">Inicia sesión en Ober para enviar una consulta privada al equipo de soporte.</div> :
      <>
      {(admin || supportAgent) && <DriverAssistancePanel session={session} />}
      <div className="ober-support-layout">
        <aside className="ober-support-list">
          <button className="ober-support-new" type="button" onClick={() => { setSelected(""); setNotice(""); }}>+ {admin ? "Actualizar bandeja" : "Nuevo caso"}</button>
          {!admin && <div className="ober-support-newcase"><input value={subject} onChange={e => setSubject(e.target.value)} placeholder="Asunto de la consulta"/><button type="button" disabled={busy} onClick={() => void createConversation()}>Crear caso</button></div>}
          {conversations.map(c => <button type="button" key={c.id} className={"ober-support-case " + (selected === c.id ? "active" : "")} onClick={() => setSelected(c.id)}><b>{c.subject}</b><small>{admin ? c.user_role === "driver" ? "Conductor" : "Pasajero" : "Caso"} · {statusName[c.status] || c.status}</small><small>{new Date(c.updated_at).toLocaleString("es-NI",{dateStyle:"short",timeStyle:"short"})}</small></button>)}
          {!conversations.length && <small className="ober-support-muted">{admin ? "No hay casos abiertos." : "Aún no tienes casos de soporte."}</small>}
        </aside>
        <div className="ober-support-thread">
          {current ? <>
            <div className="ober-support-thread-title"><b>{current.subject}</b><small>#{current.id.slice(0,8)} · {statusName[current.status]}</small></div>
            {admin && <div className="ober-support-status"><button type="button" onClick={() => void changeStatus("open")}>Abrir</button><button type="button" onClick={() => void changeStatus("pending")}>Pendiente</button><button type="button" onClick={() => void changeStatus("resolved")}>Resolver</button></div>}
            <div className="ober-support-messages">{messages.map(m => <div key={m.id} className={"ober-support-message " + (m.sender_id === session.user.id ? "mine" : "")}><small>{m.sender_role === "admin" ? "Soporte Ober" : m.sender_role === "driver" ? "Conductor" : "Pasajero"}</small><p>{m.body}</p><time>{new Date(m.created_at).toLocaleString("es-NI",{dateStyle:"short",timeStyle:"short"})}</time></div>)}</div>
            {current.status !== "resolved" && <form className="ober-support-compose" onSubmit={sendMessage}><input value={draft} onChange={e => setDraft(e.target.value)} placeholder="Escribe tu mensaje…" maxLength={5000}/><button disabled={busy || !draft.trim()}>Enviar</button></form>}
          </> : <div className="ober-support-empty">{admin ? "Selecciona un caso para responder." : "Crea un caso nuevo para conversar con soporte."}</div>}
          {notice && <div className="ober-support-notice">{notice}</div>}
        </div>
      </div>
      </>}
    </section>}
    <style>{`
      .ober-support-panel{position:fixed;right:16px;bottom:16px;z-index:100005;width:min(680px,calc(100vw - 32px));height:min(560px,calc(100dvh - 32px));display:flex;flex-direction:column;overflow:hidden;border:1px solid #8ee90066;border-radius:18px;background:#111811;color:#f4f8ef;box-shadow:0 20px 70px #0009;font-family:"DM Sans",Arial,sans-serif}
      .ober-support-head{display:flex;justify-content:space-between;align-items:center;padding:14px 16px;background:#1c2918;border-bottom:1px solid #ffffff18}.ober-support-head strong,.ober-support-head small{display:block}.ober-support-head small{font-size:11px;color:#b7f52c;margin-top:3px}.ober-support-head button{width:34px;height:34px;border:0;border-radius:50%;background:#ffffff12;color:white;font-size:23px;line-height:1}
      .ober-support-layout{display:grid;grid-template-columns:220px 1fr;min-height:0;flex:1}.ober-support-list{overflow:auto;border-right:1px solid #ffffff18;padding:9px;display:flex;flex-direction:column;gap:7px}.ober-support-new,.ober-support-newcase button{border:0;border-radius:8px;background:#b7f52c;color:#17210f;padding:9px;font-weight:800}.ober-support-newcase{display:grid;gap:6px}.ober-support-newcase input,.ober-support-compose input{min-width:0;width:100%;box-sizing:border-box;border:1px solid #ffffff2b;border-radius:8px;background:#0c110c;color:#fff;padding:10px}.ober-support-case{text-align:left;border:1px solid #ffffff1c;border-radius:9px;background:#1a2519;color:#e9f0e4;padding:9px;display:grid;gap:4px}.ober-support-case.active{border-color:#b7f52c}.ober-support-case small,.ober-support-muted{font-size:10px;color:#aebaa6}.ober-support-thread{display:flex;flex-direction:column;min-width:0;min-height:0}.ober-support-thread-title{padding:10px 13px;border-bottom:1px solid #ffffff18}.ober-support-thread-title small{display:block;color:#b7f52c;font-size:10px;margin-top:4px}.ober-support-status{display:flex;gap:5px;padding:7px 10px}.ober-support-status button{flex:1;border:1px solid #ffffff2b;border-radius:7px;background:#202c1f;color:#e9f0e4;padding:6px;font-size:10px}.ober-support-messages{flex:1;overflow:auto;padding:10px;display:flex;flex-direction:column;gap:8px}.ober-support-message{max-width:88%;align-self:flex-start;border-radius:11px;background:#263225;padding:8px 10px}.ober-support-message.mine{align-self:flex-end;background:#b7f52c;color:#17210f}.ober-support-message small,.ober-support-message time{display:block;font-size:9px;opacity:.75}.ober-support-message p{margin:4px 0;font-size:12px;white-space:pre-wrap;overflow-wrap:anywhere}.ober-support-compose{display:flex;gap:7px;padding:9px;border-top:1px solid #ffffff18}.ober-support-compose button{min-height:40px;border:0;border-radius:10px;background:#b7f52c;color:#17210f;padding:0 14px;font-weight:800}.ober-support-empty{padding:22px;color:#cbd5c3;font-size:12px}.ober-support-notice{padding:8px 10px;color:#b7f52c;font-size:11px}
      html[data-theme="light"] .ober-support-panel{background:#fbfdf8;color:#1b2618;border-color:#d4e4c3;box-shadow:0 20px 60px #1b261833}
      html[data-theme="light"] .ober-support-head{background:#eff6e8;border-color:#dce7d4}
      html[data-theme="light"] .ober-support-head strong{color:#1b2618}
      html[data-theme="light"] .ober-support-head small,html[data-theme="light"] .ober-support-thread-title small{color:#5c821d}
      html[data-theme="light"] .ober-support-head button{color:#1b2618;background:#dfead5}
      html[data-theme="light"] .ober-support-list{border-color:#dce7d4}
      html[data-theme="light"] .ober-support-case{background:#f2f7ed;color:#253020;border-color:#dce7d4}
      html[data-theme="light"] .ober-support-case.active{border-color:#86b934;background:#eaf4dc}
      html[data-theme="light"] .ober-support-case small,html[data-theme="light"] .ober-support-muted{color:#68765e}
      html[data-theme="light"] .ober-support-thread-title,html[data-theme="light"] .ober-support-compose{border-color:#dce7d4}
      html[data-theme="light"] .ober-support-message{background:#edf3e8;color:#253020}
      html[data-theme="light"] .ober-support-message.mine{background:#b7e66a;color:#1b2618}
      html[data-theme="light"] .ober-support-compose input,html[data-theme="light"] .ober-support-newcase input{background:#fff;color:#1b2618;border-color:#d1dec8}
      html[data-theme="light"] .ober-support-empty{color:#586650}
      @media(prefers-reduced-motion:no-preference){.ober-chat-launch,.OBER-theme-toggle,.ober-support-panel{transition:box-shadow .2s ease,border-color .2s ease}}
      @media(max-width:560px){.ober-support-panel{right:8px;bottom:calc(12px + env(safe-area-inset-bottom));width:calc(100vw - 16px);height:min(650px,calc(100dvh - 24px - env(safe-area-inset-bottom)));border-radius:16px}.ober-support-layout{grid-template-columns:minmax(104px,30%) minmax(0,1fr)}.ober-support-list{padding:6px}.ober-support-case{padding:7px}.ober-support-case b{font-size:10px}.ober-support-case small{font-size:9px}.ober-support-compose{padding:7px}.ober-support-compose input{padding:9px}.ober-support-head{padding:12px 14px}}
    `}</style>
  </>;
}
