import { useState, useEffect, useRef, useMemo } from "react";
import { createClient } from "@supabase/supabase-js";

const supabase = createClient(
  "https://pwkqwszczswmojhvvyum.supabase.co",
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InB3a3F3c3pjenN3bW9qaHZ2eXVtIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTg0MjA2NTcsImV4cCI6MjExMzk5NjY1N30.DRENYVTbO8pCudMyPV0s68WummUGfYfZcbSek0aa7xI"
);

/* ===================== Constantes y helpers ===================== */
const APP_VERSION = "v1.5 · 28 dic";
const LARGO_CODIGO = 4;
const SUFIJO = "::merch-marey";        // Auth exige 6+ caracteres; el usuario nunca lo ve
const aPassword = (c) => c + SUFIJO;
const DIAS_SESION = 30;

const K_USUARIO = "mc.usuario";
const K_DESDE = "mc.desde";
const K_BORRADOR = "mc.borrador";

const guardar = (k, v) => { try { localStorage.setItem(k, v); } catch {} };
const leer = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const borrar = (k) => { try { localStorage.removeItem(k); } catch {} };

const money = (n) => "$" + Number(n || 0).toLocaleString("en-US", { minimumFractionDigits: 2 });
const hoyPR = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Puerto_Rico" });
const fold = (s) => [...(s || "")].map((c) => c.normalize("NFD")[0].toLowerCase()).join("");

const CADENAS = {
  home_depot: "Home Depot", walmart: "Walmart", nationals: "Nationals", ferreteria: "Ferretería",
};
const TIPOS_GASTO = [
  { id: "gasolina", nombre: "Gasolina" }, { id: "peaje", nombre: "Peaje" },
  { id: "almuerzo", nombre: "Almuerzo" }, { id: "estacionamiento", nombre: "Estacionamiento" },
  { id: "materiales", nombre: "Materiales" }, { id: "otro", nombre: "Otro" },
];

async function salir() {
  borrar(K_USUARIO); borrar(K_DESDE);
  try { await supabase.auth.signOut({ scope: "local" }); } catch {}
  try { await supabase.auth.signOut(); } catch {}
}

function actualizarApp() {
  try { if ("caches" in window) caches.keys().then((ks) => ks.forEach((k) => caches.delete(k))); } catch {}
  location.reload(true);
}

// Ubicacion (foreground). Devuelve {lat,lng,precision_m} o null.
function pedirUbicacion() {
  return new Promise((resolve) => {
    if (!navigator.geolocation) return resolve(null);
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude, precision_m: Math.round(p.coords.accuracy) }),
      () => resolve(null),
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
    );
  });
}

/* -------- Compresion de fotos + sello de fecha/hora quemado -------- */
const MAX_LADO = 1280, CALIDAD = 0.7;
function comprimir(file) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(url);
      const escala = Math.min(1, MAX_LADO / Math.max(img.width, img.height));
      const c = document.createElement("canvas");
      c.width = Math.round(img.width * escala);
      c.height = Math.round(img.height * escala);
      const ctx = c.getContext("2d");
      ctx.drawImage(img, 0, 0, c.width, c.height);
      const sello = new Date().toLocaleString("es-PR", {
        timeZone: "America/Puerto_Rico", day: "2-digit", month: "2-digit",
        year: "numeric", hour: "2-digit", minute: "2-digit",
      });
      const fs = Math.max(16, Math.round(c.width * 0.035));
      const pad = Math.round(fs * 0.5);
      ctx.font = `600 ${fs}px -apple-system, BlinkMacSystemFont, Arial, sans-serif`;
      ctx.textBaseline = "alphabetic";
      const tw = ctx.measureText(sello).width;
      ctx.fillStyle = "rgba(0,0,0,0.55)";
      ctx.fillRect(0, c.height - fs - pad * 2, tw + pad * 2, fs + pad * 2);
      ctx.fillStyle = "#ffffff";
      ctx.fillText(sello, pad, c.height - pad - Math.round(fs * 0.15));
      c.toBlob((b) => (b ? resolve(b) : reject(new Error("no se pudo comprimir"))), "image/jpeg", CALIDAD);
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("imagen invalida")); };
    img.src = url;
  });
}

/* -------- Borrador de fotos en IndexedDB (sobrevive si cierra el app) -------- */
function abrirDBFotos() {
  return new Promise((res, rej) => {
    const r = indexedDB.open("merch_fotos", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("fotos");
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
async function opFotos(modo, fn) {
  const db = await abrirDBFotos();
  return new Promise((res, rej) => {
    const tx = db.transaction("fotos", modo);
    const rq = fn(tx.objectStore("fotos"));
    tx.oncomplete = () => res(rq && rq.result);
    tx.onerror = () => rej(tx.error);
  });
}
async function guardarFotosBorrador(uid, fotos) {
  try {
    const limpias = {};
    for (const k of Object.keys(fotos)) if (fotos[k]) limpias[k] = { blob: fotos[k].blob, tomada_at: fotos[k].tomada_at };
    await opFotos("readwrite", (s) => s.put(limpias, uid));
  } catch {}
}
async function leerFotosBorrador(uid) {
  try { const v = await opFotos("readonly", (s) => s.get(uid)); return v || {}; } catch { return {}; }
}
async function borrarFotosBorrador(uid) { try { await opFotos("readwrite", (s) => s.delete(uid)); } catch {} }

/* ===================== Iconos ===================== */
const IconX = ({ className }) => (<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" className={className}><path d="M6 6l12 12M18 6L6 18" /></svg>);
const IconCheck = ({ className }) => (<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" className={className}><path d="M20 6L9 17l-5-5" /></svg>);
const IconCamara = ({ className }) => (<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={className}><path d="M3 8.5A1.5 1.5 0 014.5 7h2.2l1.2-2h8.2l1.2 2h2.2A1.5 1.5 0 0121 8.5v9A1.5 1.5 0 0119.5 19h-15A1.5 1.5 0 013 17.5v-9z" /><circle cx="12" cy="13" r="3.4" /></svg>);

/* ===================== Login ===================== */
function Login({ motivo }) {
  const [gente, setGente] = useState([]);
  const [quien, setQuien] = useState(leer(K_USUARIO) || "");
  const [cambiando, setCambiando] = useState(false);
  const [codigo, setCodigo] = useState("");
  const [err, setErr] = useState("");
  const [aviso, setAviso] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => { supabase.rpc("usuarios_activos").then(({ data }) => setGente(data || [])); }, []);

  async function entrar() {
    if (!quien) return setErr("Escoge tu nombre.");
    if (codigo.length !== LARGO_CODIGO) return setErr(`El código tiene ${LARGO_CODIGO} dígitos.`);
    setBusy(true); setErr(""); setAviso("");
    const { data: email } = await supabase.rpc("email_de", { p_nombre: quien });
    if (!email) { setBusy(false); return setErr("Usuario no encontrado."); }
    const { error } = await supabase.auth.signInWithPassword({ email, password: aPassword(codigo) });
    setBusy(false);
    if (error) { setCodigo(""); return setErr("Código incorrecto."); }
    guardar(K_USUARIO, quien); guardar(K_DESDE, String(Date.now()));
  }

  async function restablecer() {
    if (!quien) return setErr("Escoge tu nombre primero.");
    setBusy(true); setErr("");
    const { data: email } = await supabase.rpc("email_de", { p_nombre: quien });
    if (!email) { setBusy(false); return setErr("Usuario no encontrado."); }
    const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: window.location.origin });
    setBusy(false);
    if (error) return setErr("No se pudo enviar el correo (¿tienes email registrado?).");
    const [u, dom] = email.split("@");
    setAviso(`Te mandamos un enlace a ${u.slice(0, 2)}***@${dom}. Ábrelo y pon tu código nuevo.`);
  }

  return (
    <div className="min-h-screen bg-slate-100 flex items-center justify-center p-6" style={{ paddingTop: "calc(1.5rem + env(safe-area-inset-top))" }}>
      <div className="w-full max-w-sm bg-white rounded-2xl shadow-sm p-7 border border-slate-200">
        {(!quien || cambiando) && (
          <>
            <h1 className="text-xl font-bold text-slate-900">Merchandisers Marey</h1>
            <p className="text-slate-500 mt-1 mb-5 text-sm">¿Quién eres?</p>
            {motivo && <div className="bg-amber-50 border border-amber-300 rounded-lg px-3 py-2 text-sm text-amber-900 mb-4">{motivo}</div>}
            <div className="space-y-2">
              {gente.map((g) => (
                <button key={g.nombre} onClick={() => { setQuien(g.nombre); setCambiando(false); setCodigo(""); setErr(""); setAviso(""); }}
                  className="w-full text-left rounded-lg border border-slate-300 bg-white text-slate-800 px-4 py-3.5 font-semibold active:bg-slate-100">
                  {g.nombre}
                </button>
              ))}
              {gente.length === 0 && <p className="text-sm text-slate-400">Cargando usuarios...</p>}
            </div>
            <button type="button" onClick={actualizarApp} className="block mx-auto mt-5 text-[11px] text-slate-400 underline underline-offset-2 px-3 py-2">
              Actualizar app · {APP_VERSION}
            </button>
          </>
        )}
        {quien && !cambiando && (
          <>
            <button onClick={() => { setCambiando(true); setQuien(""); setCodigo(""); setErr(""); setAviso(""); }} className="text-sm text-slate-500 mb-5 flex items-center gap-1">
              <span className="text-lg leading-none">&#8249;</span> Volver
            </button>
            <h1 className="text-2xl font-bold text-slate-900">Hola, {quien}</h1>
            <p className="text-slate-500 mt-1 mb-6 text-sm">Pon tu código para entrar.</p>
            {motivo && <div className="bg-amber-50 border border-amber-300 rounded-lg px-3 py-2 text-sm text-amber-900 mb-4">{motivo}</div>}
            <input type="password" inputMode="numeric" autoComplete="current-password" autoFocus maxLength={LARGO_CODIGO} placeholder="Código"
              className="w-full border border-slate-300 rounded-lg px-4 py-4 text-2xl tracking-[0.5em] text-center mb-4"
              value={codigo} onChange={(e) => setCodigo(e.target.value.replace(/\D/g, ""))} onKeyDown={(e) => e.key === "Enter" && entrar()} />
            <button onClick={entrar} disabled={busy} className="w-full bg-accent text-white rounded-lg py-3.5 font-semibold disabled:opacity-50">
              {busy ? "Entrando..." : "Entrar"}
            </button>
            <button onClick={restablecer} disabled={busy} className="w-full text-sm text-slate-500 underline mt-4">Olvidé mi código</button>
          </>
        )}
        {err && <p className="text-red-600 text-sm mt-3">{err}</p>}
        {aviso && <p className="text-emerald-700 text-sm mt-3">{aviso}</p>}
      </div>
    </div>
  );
}

function CodigoNuevo({ onListo }) {
  const [a, setA] = useState(""); const [b, setB] = useState("");
  const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);
  async function guardarC() {
    if (a.length !== LARGO_CODIGO) return setErr(`El código debe tener ${LARGO_CODIGO} dígitos.`);
    if (a !== b) return setErr("Los dos códigos no son iguales.");
    setBusy(true); setErr("");
    const { error } = await supabase.auth.updateUser({ password: aPassword(a) });
    setBusy(false);
    if (error) return setErr("No se pudo guardar: " + error.message);
    onListo();
  }
  const campo = "w-full border border-slate-300 rounded-lg px-4 py-3 text-lg tracking-widest text-center mb-3";
  return (
    <div className="min-h-screen bg-slate-100 flex items-center justify-center p-6" style={{ paddingTop: "calc(1.5rem + env(safe-area-inset-top))" }}>
      <div className="w-full max-w-sm bg-white rounded-2xl shadow-sm p-7 border border-slate-200">
        <h1 className="text-xl font-bold text-slate-900">Pon tu código nuevo</h1>
        <p className="text-slate-500 mt-1 mb-5 text-sm">Cuatro dígitos. Es el que vas a usar para entrar.</p>
        <input type="password" inputMode="numeric" maxLength={LARGO_CODIGO} placeholder="Código nuevo" className={campo} value={a} onChange={(e) => setA(e.target.value.replace(/\D/g, ""))} />
        <input type="password" inputMode="numeric" maxLength={LARGO_CODIGO} placeholder="Repítelo" className={campo} value={b} onChange={(e) => setB(e.target.value.replace(/\D/g, ""))} onKeyDown={(e) => e.key === "Enter" && guardarC()} />
        {err && <p className="text-red-600 text-sm mb-3">{err}</p>}
        <button onClick={guardarC} disabled={busy} className="w-full bg-accent text-white rounded-lg py-3 font-semibold disabled:opacity-50">{busy ? "Guardando..." : "Guardar código"}</button>
      </div>
    </div>
  );
}

/* ===================== Foto unica (un slot) ===================== */
function FotoUnica({ foto, onFoto, titulo, obligatoria, falta }) {
  const [msg, setMsg] = useState("");
  async function anadir(e) {
    const f = e.target.files[0]; e.target.value = "";
    if (!f) return;
    setMsg("Procesando...");
    try {
      const blob = await comprimir(f);
      onFoto({ blob, url: URL.createObjectURL(blob), tomada_at: new Date().toISOString() });
      setMsg("");
    } catch { setMsg("No se pudo procesar la foto."); }
  }
  return (
    <div>
      {foto ? (
        <div className="relative">
          <img src={foto.url} alt={titulo} className="w-full h-40 object-cover rounded-lg border border-emerald-400" />
          <button onClick={() => onFoto(null)} aria-label="Quitar" className="absolute -top-2 -right-2 bg-slate-900 text-white rounded-full w-7 h-7 grid place-items-center"><IconX className="w-3.5 h-3.5" /></button>
        </div>
      ) : (
        <label className={`flex flex-col items-center justify-center gap-1 border border-dashed rounded-lg py-6 font-medium cursor-pointer hover:bg-slate-50 ${falta ? "border-accent text-accent" : "border-slate-300 text-slate-600"}`}>
          <IconCamara className="w-6 h-6" />
          <span>Tomar foto</span>
          <span className="text-[11px] text-slate-400">{obligatoria ? "Obligatoria · con fecha y hora" : "Opcional · con fecha y hora"}</span>
          <input type="file" accept="image/*" capture="environment" onChange={anadir} className="hidden" />
        </label>
      )}
      {msg && <p className="text-xs text-slate-500 mt-1">{msg}</p>}
    </div>
  );
}

/* ===================== Tienda (buscador) ===================== */
function TiendaSelect({ tiendas, valor, onChange }) {
  const [q, setQ] = useState("");
  const sel = tiendas.find((t) => t.id === valor);
  const res = useMemo(() => {
    const toks = fold(q).split(/\s+/).filter(Boolean);
    if (!toks.length) return [];
    return tiendas.filter((t) => { const f = fold(t.nombre + " " + (CADENAS[t.cadena] || "")); return toks.every((x) => f.includes(x)); });
  }, [q, tiendas]);
  if (sel) return (
    <div className="rounded-xl border border-accent bg-accent-soft p-4 flex items-center justify-between gap-3">
      <div><div className="font-bold text-lg text-slate-900">{sel.nombre}</div><div className="text-xs text-slate-500">{CADENAS[sel.cadena] || sel.cadena}</div></div>
      <button onClick={() => onChange("")} className="text-sm font-semibold text-accent underline">Cambiar</button>
    </div>
  );
  return (
    <div>
      <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Busca la tienda..." className="w-full border border-slate-300 rounded-lg px-4 py-3 text-lg mb-2" />
      <div className="max-h-72 overflow-y-auto space-y-2">
        {res.map((t) => (
          <button key={t.id} onClick={() => onChange(t.id)} className="w-full text-left rounded-lg border border-slate-300 bg-white px-4 py-3 active:bg-slate-100">
            <div className="font-semibold text-slate-800">{t.nombre}</div><div className="text-xs text-slate-400">{CADENAS[t.cadena] || t.cadena}</div>
          </button>
        ))}
        {q && res.length === 0 && <p className="text-sm text-slate-400 px-1 py-2">No encontramos esa tienda.</p>}
      </div>
    </div>
  );
}

function CampoMonto({ inicial, onCambio, ph }) {
  const [v, setV] = useState(inicial ?? "");
  return (<input type="text" inputMode="decimal" autoComplete="off" className="w-full mt-3 border border-slate-300 rounded-lg px-3 py-3 text-lg bg-white" placeholder={ph} value={v}
    onChange={(e) => { const limpio = e.target.value.replace(/[^0-9.]/g, ""); setV(limpio); onCambio(limpio); }} />);
}

function SiNoCard({ titulo, sub, valor, onSi, onNo, color, children }) {
  const v = valor;
  return (
    <div className={`rounded-xl border p-4 ${v === true ? color : v === false ? "border-slate-300 bg-slate-50" : "border-slate-200 bg-white"}`}>
      <div className="flex items-center justify-between gap-3">
        <div><div className="font-semibold text-lg text-slate-800">{titulo}</div>{sub && <div className="text-sm text-slate-500">{sub}</div>}</div>
        <div className="flex gap-2 shrink-0">
          <button onClick={onSi} className={`px-5 py-2 rounded-lg font-bold ${v === true ? "bg-accent text-white" : "bg-slate-100 text-slate-500"}`}>Sí</button>
          <button onClick={onNo} className={`px-5 py-2 rounded-lg font-bold ${v === false ? "bg-slate-700 text-white" : "bg-slate-100 text-slate-500"}`}>No</button>
        </div>
      </div>
      {v === true && children}
    </div>
  );
}

/* ===================== Nueva visita ===================== */
const VACIO = { tienda_id: "", hubo_credito: null, credito_monto: "", hubo_pop: null, pop_detalle: "", hubo_cobro: null, cobro_monto: "", notas: "" };

function NuevaVisita({ user, tiendas, onGuardado, onCancelar }) {
  const [f, setF] = useState(VACIO);
  const [fotos, setFotosRaw] = useState({});   // {gondola_antes, gondola_despues, credito, pop}
  const [inicio] = useState(() => Date.now());
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [falta, setFalta] = useState({});
  const [restaurado, setRestaurado] = useState(false);

  // restaurar borrador
  useEffect(() => {
    const raw = leer(K_BORRADOR);
    (async () => {
      if (raw) { try { setF({ ...VACIO, ...JSON.parse(raw) }); } catch {} }
      const fb = await leerFotosBorrador(user.id);
      const rec = {};
      for (const k of Object.keys(fb)) if (fb[k]?.blob) rec[k] = { ...fb[k], url: URL.createObjectURL(fb[k].blob) };
      if (Object.keys(rec).length) setFotosRaw(rec);
      if (raw || Object.keys(rec).length) setRestaurado(true);
    })();
  }, [user.id]);

  const setFotos = (obj) => { setFotosRaw(obj); guardarFotosBorrador(user.id, obj); };
  const ponFoto = (tipo) => (foto) => { const n = { ...fotos }; if (foto) n[tipo] = foto; else delete n[tipo]; setFotos(n); };
  const setCampo = (patch) => { const n = { ...f, ...patch }; setF(n); guardar(K_BORRADOR, JSON.stringify(n)); };

  const limpiar = () => { borrar(K_BORRADOR); borrarFotosBorrador(user.id); };

  async function guardarVisita() {
    setErr("");
    if (!f.tienda_id) return setErr("Escoge la tienda.");
    const reqFotos = ["gondola_antes", "gondola_despues"];
    if (f.hubo_credito === true) reqFotos.push("credito");
    const falt = {}; reqFotos.forEach((t) => { if (!fotos[t]) falt[t] = true; });
    if (f.hubo_credito === null) return setErr("Contesta si recogiste crédito.");
    if (f.hubo_pop === null) return setErr("Contesta si pusiste material POP.");
    if (f.hubo_cobro === null) return setErr("Contesta si hubo cobro.");
    if (Object.keys(falt).length) { setFalta(falt); return setErr("Faltan fotos obligatorias."); }
    if (f.hubo_cobro === true && !Number(f.cobro_monto)) return setErr("Pon el monto cobrado.");

    setBusy(true);
    const ubi = await pedirUbicacion();
    const tienda = tiendas.find((t) => t.id === f.tienda_id);
    const segundos = Math.round((Date.now() - inicio) / 1000);

    const { data: visita, error: eV } = await supabase.from("visitas").insert({
      merchandiser_id: user.id, tienda_id: f.tienda_id, pueblo_id: tienda?.pueblo_id || null,
      fecha: hoyPR(), segundos,
      hubo_credito: f.hubo_credito, credito_monto: f.hubo_credito ? Number(f.credito_monto) || 0 : null,
      hubo_pop: f.hubo_pop, pop_detalle: f.hubo_pop ? (f.pop_detalle || null) : null,
      hubo_cobro: f.hubo_cobro, cobro_monto: f.hubo_cobro ? Number(f.cobro_monto) || 0 : null,
      lat: ubi?.lat ?? null, lng: ubi?.lng ?? null, precision_m: ubi?.precision_m ?? null,
      notas: f.notas || null,
    }).select("id").single();

    if (eV) {
      setBusy(false);
      if (eV.code === "23505") return setErr("Ya registraste una visita a esta tienda hoy.");
      return setErr("No se pudo guardar: " + eV.message);
    }

    // subir fotos
    for (const tipo of ["gondola_antes", "gondola_despues", "credito", "pop"]) {
      const ft = fotos[tipo]; if (!ft) continue;
      const path = `${visita.id}/${tipo}.jpg`;
      const { error: eUp } = await supabase.storage.from("fotos").upload(path, ft.blob, { contentType: "image/jpeg", upsert: true });
      if (!eUp) await supabase.from("visita_fotos").insert({ visita_id: visita.id, tipo, path, lat: ubi?.lat ?? null, lng: ubi?.lng ?? null, precision_m: ubi?.precision_m ?? null, tomada_at: ft.tomada_at });
    }

    supabase.functions.invoke("visita-email", { body: { visita_id: visita.id } }).catch(() => {});
    limpiar(); setBusy(false); onGuardado();
  }

  return (
    <div className="pb-28">
      <div className="flex items-center justify-between mb-4">
        <div><h2 className="text-2xl font-bold text-slate-900">Nueva visita</h2><Reloj desde={inicio} /></div>
        <button onClick={() => { limpiar(); onCancelar(); }} className="text-sm text-slate-400 underline">cancelar</button>
      </div>
      {restaurado && <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 text-sm rounded-lg px-3 py-2 mb-4">Recuperamos tu visita sin terminar.</div>}

      <Paso n="1" titulo="¿En qué tienda estás?" />
      <TiendaSelect tiendas={tiendas} valor={f.tienda_id} onChange={(id) => setCampo({ tienda_id: id })} />
      <p className="text-xs text-slate-400 mt-1">Al guardar se guardan las coordenadas de la tienda.</p>

      <Paso n="2" titulo="Góndola — antes" />
      <FotoUnica foto={fotos.gondola_antes} onFoto={ponFoto("gondola_antes")} titulo="Góndola antes" obligatoria falta={falta.gondola_antes} />

      <Paso n="3" titulo="Qué pasó en la visita" />
      <div className="space-y-3">
        <SiNoCard titulo="Recogió crédito" sub="Si recogiste un crédito del cliente" valor={f.hubo_credito} color="border-emerald-300 bg-emerald-50"
          onSi={() => setCampo({ hubo_credito: true })} onNo={() => setCampo({ hubo_credito: false, credito_monto: "" })}>
          <div className="mt-3 space-y-3">
            <CampoMonto inicial={f.credito_monto} onCambio={(x) => setCampo({ credito_monto: x })} ph="Monto del crédito" />
            <div><div className="text-sm font-semibold text-slate-700 mb-1">Foto del crédito</div><FotoUnica foto={fotos.credito} onFoto={ponFoto("credito")} titulo="Crédito" obligatoria falta={falta.credito} /></div>
          </div>
        </SiNoCard>

        <SiNoCard titulo="Material POP" sub="Si pusiste material promocional" valor={f.hubo_pop} color="border-violet-300 bg-violet-50"
          onSi={() => setCampo({ hubo_pop: true })} onNo={() => setCampo({ hubo_pop: false, pop_detalle: "" })}>
          <div className="mt-3 space-y-3">
            <input className="w-full border border-slate-300 rounded-lg px-3 py-3 text-lg bg-white" placeholder="¿Qué material pusiste? (ej. exhibidor, afiche)" value={f.pop_detalle} onChange={(e) => setCampo({ pop_detalle: e.target.value })} />
            <div><div className="text-sm font-semibold text-slate-700 mb-1">Foto del material (opcional)</div><FotoUnica foto={fotos.pop} onFoto={ponFoto("pop")} titulo="POP" /></div>
          </div>
        </SiNoCard>

        <SiNoCard titulo="Hizo cobro" sub="Si recogiste un pago o cheque" valor={f.hubo_cobro} color="border-blue-300 bg-blue-50"
          onSi={() => setCampo({ hubo_cobro: true })} onNo={() => setCampo({ hubo_cobro: false, cobro_monto: "" })}>
          <CampoMonto inicial={f.cobro_monto} onCambio={(x) => setCampo({ cobro_monto: x })} ph="Monto cobrado" />
        </SiNoCard>
      </div>

      <Paso n="4" titulo="Góndola — después" />
      <FotoUnica foto={fotos.gondola_despues} onFoto={ponFoto("gondola_despues")} titulo="Góndola después" obligatoria falta={falta.gondola_despues} />

      <div className="mt-5">
        <textarea className="w-full border border-slate-300 rounded-lg px-3 py-3 bg-white" rows="2" placeholder="Notas (opcional)" value={f.notas} onChange={(e) => setCampo({ notas: e.target.value })} />
      </div>

      {err && <p className="text-red-600 text-sm mt-3">{err}</p>}
      <div className="fixed bottom-0 left-0 right-0 p-4 bg-white border-t border-slate-200">
        <div className="max-w-md mx-auto">
          <button onClick={guardarVisita} disabled={busy} className="w-full bg-accent text-white rounded-xl py-4 font-bold text-lg disabled:opacity-50">{busy ? "Guardando..." : "Guardar visita"}</button>
        </div>
      </div>
    </div>
  );
}

function Reloj({ desde }) {
  const [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick((x) => x + 1), 1000); return () => clearInterval(t); }, [desde]);
  const s = desde ? Math.floor((Date.now() - desde) / 1000) : 0;
  return <span className="text-sm text-slate-500 tabular-nums">Comenzó hace {String(Math.floor(s / 60)).padStart(2, "0")}:{String(s % 60).padStart(2, "0")}</span>;
}

function Paso({ n, titulo }) {
  return (<div className="flex items-center gap-2 mt-5 mb-2"><span className="w-7 h-7 shrink-0 rounded-full bg-slate-900 text-white text-sm font-bold grid place-items-center">{n}</span><span className="text-sm font-bold uppercase tracking-wide text-slate-500">{titulo}</span></div>);
}

/* ===================== Otra actividad ===================== */
const ACTIVIDADES = ["Restock en Marey", "Oficina Marey", "Otro"];
function OtraActividad({ user, onGuardado, onCancelar }) {
  const [tipo, setTipo] = useState(""); const [notas, setNotas] = useState(""); const [busy, setBusy] = useState(false);
  async function guardarAct() {
    if (!tipo) return; setBusy(true);
    await supabase.from("actividades").insert({ merchandiser_id: user.id, fecha: hoyPR(), tipo, notas: notas || null });
    setBusy(false); onGuardado();
  }
  return (
    <div>
      <div className="flex items-center justify-between mb-4"><h2 className="text-2xl font-bold text-slate-900">Otra actividad</h2><button onClick={onCancelar} className="text-sm text-slate-400 underline">cancelar</button></div>
      <div className="space-y-2 mb-4">{ACTIVIDADES.map((a) => (<button key={a} onClick={() => setTipo(a)} className={`w-full text-left rounded-lg border px-4 py-3 font-semibold ${tipo === a ? "bg-accent border-accent text-white" : "bg-white border-slate-300 text-slate-700"}`}>{a}</button>))}</div>
      <textarea className="w-full border border-slate-300 rounded-lg px-3 py-3 bg-white mb-4" rows="2" placeholder="Notas (opcional)" value={notas} onChange={(e) => setNotas(e.target.value)} />
      <button onClick={guardarAct} disabled={!tipo || busy} className="w-full bg-accent text-white rounded-xl py-3.5 font-bold disabled:bg-slate-300">{busy ? "Guardando..." : tipo ? "Guardar actividad" : "Escoge qué fue"}</button>
    </div>
  );
}

/* ===================== Gastos ===================== */
function NuevoGasto({ user, onGuardado, onCancelar }) {
  const [tipo, setTipo] = useState(""); const [desc, setDesc] = useState(""); const [monto, setMonto] = useState("");
  const [foto, setFoto] = useState(null); const [busy, setBusy] = useState(false); const [err, setErr] = useState("");
  async function guardarGasto() {
    setErr(""); if (!tipo) return setErr("Escoge el tipo.");
    if (!Number(monto)) return setErr("Pon el monto."); if (!foto) return setErr("Toma foto del recibo.");
    setBusy(true);
    let path = null;
    const nombre = `${user.id}/${Date.now()}.jpg`;
    const { error: eUp } = await supabase.storage.from("recibos").upload(nombre, foto.blob, { contentType: "image/jpeg" });
    if (!eUp) path = nombre;
    const { data: gasto, error } = await supabase.from("gastos").insert({ usuario_id: user.id, tipo, descripcion: desc || null, monto: Number(monto), fecha: hoyPR(), recibo_path: path }).select("id").single();
    setBusy(false);
    if (error) return setErr("No se pudo guardar: " + error.message);
    if (gasto?.id) supabase.functions.invoke("gasto-email", { body: { gasto_id: gasto.id } }).catch(() => {});
    onGuardado();
  }
  return (
    <div>
      <div className="flex items-center justify-between mb-4"><h2 className="text-2xl font-bold text-slate-900">Nuevo gasto</h2><button onClick={onCancelar} className="text-sm text-slate-400 underline">cancelar</button></div>
      <div className="grid grid-cols-2 gap-2 mb-4">{TIPOS_GASTO.map((t) => (<button key={t.id} onClick={() => setTipo(t.id)} className={`rounded-lg border px-3 py-3 font-semibold ${tipo === t.id ? "bg-accent border-accent text-white" : "bg-white border-slate-300 text-slate-700"}`}>{t.nombre}</button>))}</div>
      <input type="text" inputMode="decimal" className="w-full border border-slate-300 rounded-lg px-3 py-3 text-lg bg-white mb-3" placeholder="Monto" value={monto} onChange={(e) => setMonto(e.target.value.replace(/[^0-9.]/g, ""))} />
      <input className="w-full border border-slate-300 rounded-lg px-3 py-3 bg-white mb-3" placeholder="Descripción (opcional)" value={desc} onChange={(e) => setDesc(e.target.value)} />
      <div className="mb-4"><div className="text-sm font-semibold text-slate-700 mb-1">Foto del recibo</div><FotoUnica foto={foto} onFoto={setFoto} titulo="Recibo" obligatoria /></div>
      {err && <p className="text-red-600 text-sm mb-3">{err}</p>}
      <button onClick={guardarGasto} disabled={busy} className="w-full bg-accent text-white rounded-xl py-3.5 font-bold disabled:opacity-50">{busy ? "Guardando..." : "Guardar gasto"}</button>
    </div>
  );
}

function Gastos({ user, esAdmin }) {
  const [gastos, setGastos] = useState([]); const [nuevo, setNuevo] = useState(false); const [recibo, setRecibo] = useState(null);
  async function cargar() {
    let q = supabase.from("gastos").select("*, usuarios(nombre)").order("created_at", { ascending: false }).limit(200);
    if (!esAdmin) q = q.eq("usuario_id", user.id);
    const { data } = await q; setGastos(data || []);
  }
  useEffect(() => { cargar(); }, []);
  async function verRecibo(path) { if (!path) return; const { data } = await supabase.storage.from("recibos").createSignedUrl(path, 3600); if (data?.signedUrl) setRecibo(data.signedUrl); }
  const total = gastos.reduce((s, g) => s + Number(g.monto || 0), 0);
  const tipoN = (t) => TIPOS_GASTO.find((x) => x.id === t)?.nombre || t;
  if (nuevo) return <NuevoGasto user={user} onGuardado={() => { setNuevo(false); cargar(); }} onCancelar={() => setNuevo(false)} />;
  return (
    <div>
      <div className="flex items-center justify-between mb-4"><h2 className="text-2xl font-bold text-slate-900">Gastos</h2><button onClick={() => setNuevo(true)} className="bg-accent text-white rounded-lg px-4 py-2 font-semibold">+ Nuevo</button></div>
      <div className="grid grid-cols-2 gap-3 mb-4">
        <div className="bg-white rounded-xl border border-slate-200 p-3 text-center"><div className="text-2xl font-bold text-slate-900">{money(total)}</div><div className="text-xs text-slate-400 uppercase mt-1">Total</div></div>
        <div className="bg-white rounded-xl border border-slate-200 p-3 text-center"><div className="text-2xl font-bold text-slate-900">{gastos.length}</div><div className="text-xs text-slate-400 uppercase mt-1">Gastos</div></div>
      </div>
      <div className="space-y-2">
        {gastos.map((g) => (
          <div key={g.id} className="bg-white rounded-xl border border-slate-200 p-3 flex items-center justify-between gap-3">
            <div className="min-w-0"><div className="font-semibold text-slate-800">{tipoN(g.tipo)} · {money(g.monto)}</div><div className="text-xs text-slate-400">{g.fecha}{esAdmin && g.usuarios ? " · " + g.usuarios.nombre : ""}{g.descripcion ? " · " + g.descripcion : ""}</div></div>
            {g.recibo_path && <button onClick={() => verRecibo(g.recibo_path)} className="text-sm text-accent underline shrink-0">Recibo</button>}
          </div>
        ))}
        {gastos.length === 0 && <p className="text-sm text-slate-400 text-center py-8">Sin gastos todavía.</p>}
      </div>
      {recibo && <div onClick={() => setRecibo(null)} className="fixed inset-0 bg-black/80 z-50 flex items-center justify-center p-4"><img src={recibo} className="max-w-full max-h-full rounded-lg" /></div>}
    </div>
  );
}

/* ===================== Visitas (lista) ===================== */
function Visitas({ user, esAdmin }) {
  const [vis, setVis] = useState([]); const [foto, setFoto] = useState(null);
  async function cargar() {
    let q = supabase.from("visitas").select("*, tiendas(nombre, cadena), usuarios:merchandiser_id(nombre)").order("created_at", { ascending: false }).limit(100);
    if (!esAdmin) q = q.eq("merchandiser_id", user.id);
    const { data } = await q; setVis(data || []);
  }
  useEffect(() => { cargar(); }, []);
  return (
    <div>
      <h2 className="text-2xl font-bold text-slate-900 mb-4">{esAdmin ? "Visitas de todos" : "Mis visitas"}</h2>
      <div className="space-y-2">
        {vis.map((v) => (
          <div key={v.id} className="bg-white rounded-xl border border-slate-200 p-3">
            <div className="flex items-center justify-between gap-2">
              <div className="font-semibold text-slate-800">{v.tiendas?.nombre || "Tienda"}</div>
              <div className="text-xs text-slate-400">{v.fecha}</div>
            </div>
            <div className="flex gap-1.5 flex-wrap mt-1.5">
              {v.hubo_credito && <span className="text-[11px] font-bold bg-emerald-100 text-emerald-800 rounded-full px-2 py-0.5">Crédito {money(v.credito_monto)}</span>}
              {v.hubo_pop && <span className="text-[11px] font-bold bg-violet-100 text-violet-800 rounded-full px-2 py-0.5">POP</span>}
              {v.hubo_cobro && <span className="text-[11px] font-bold bg-blue-100 text-blue-800 rounded-full px-2 py-0.5">Cobro {money(v.cobro_monto)}</span>}
              {esAdmin && v.usuarios?.nombre && <span className="text-[11px] font-bold bg-slate-100 text-slate-600 rounded-full px-2 py-0.5">{v.usuarios.nombre}</span>}
            </div>
          </div>
        ))}
        {vis.length === 0 && <p className="text-sm text-slate-400 text-center py-8">Sin visitas todavía.</p>}
      </div>
    </div>
  );
}

/* ===================== Admin: Usuarios ===================== */
function AdminUsuarios() {
  const [users, setUsers] = useState([]); const [form, setForm] = useState(false);
  const [nombre, setNombre] = useState(""); const [email, setEmail] = useState(""); const [rol, setRol] = useState("merchandiser"); const [codigo, setCodigo] = useState("");
  const [codeOpen, setCodeOpen] = useState(null); const [codeVal, setCodeVal] = useState(""); const [msg, setMsg] = useState(""); const [busy, setBusy] = useState(false);

  async function cargar() { const { data } = await supabase.from("usuarios").select("*").order("rol").order("nombre"); setUsers(data || []); }
  useEffect(() => { cargar(); }, []);

  async function llamar(body) {
    setBusy(true); setMsg("");
    const { data, error } = await supabase.functions.invoke("admin-usuarios", { body });
    setBusy(false);
    if (error || data?.error) { setMsg("Error: " + (data?.error || error.message)); return false; }
    return true;
  }
  async function crear() {
    if (!nombre.trim()) return setMsg("Pon el nombre.");
    if (!/^\d{4}$/.test(codigo)) return setMsg("El código son 4 dígitos.");
    const ok = await llamar({ accion: "crear", nombre: nombre.trim(), email: email.trim() || null, rol, codigo });
    if (ok) { setForm(false); setNombre(""); setEmail(""); setCodigo(""); setRol("merchandiser"); setMsg("Usuario creado."); cargar(); }
  }
  async function cambiarCodigo(u) {
    if (!/^\d{4}$/.test(codeVal)) return setMsg("El código son 4 dígitos.");
    const ok = await llamar({ accion: "codigo", id: u.id, codigo: codeVal });
    if (ok) { setCodeOpen(null); setCodeVal(""); setMsg("Código actualizado."); }
  }
  async function toggle(u) { const ok = await llamar({ accion: "activo", id: u.id, activo: !u.activo }); if (ok) cargar(); }

  return (
    <div>
      <div className="flex items-center justify-between mb-2"><h2 className="text-2xl font-bold text-slate-900">Usuarios</h2><button onClick={() => setForm(!form)} className="bg-accent text-white rounded-lg px-4 py-2 font-semibold">+ Nuevo</button></div>
      <p className="text-sm text-slate-500 mb-4">Con email reciben notificaciones. Sin email entran igual, pero no reciben correos.</p>
      {msg && <div className="bg-slate-100 border border-slate-200 text-slate-700 text-sm rounded-lg px-3 py-2 mb-3">{msg}</div>}
      {form && (
        <div className="bg-white border-2 border-accent rounded-xl p-4 mb-4 space-y-3">
          <input className="w-full border border-slate-300 rounded-lg px-3 py-3" placeholder="Nombre y apellido" value={nombre} onChange={(e) => setNombre(e.target.value)} />
          <input className="w-full border border-slate-300 rounded-lg px-3 py-3" placeholder="Email (opcional)" value={email} onChange={(e) => setEmail(e.target.value)} />
          <div className="flex gap-2">
            <button onClick={() => setRol("merchandiser")} className={`flex-1 rounded-lg py-3 font-bold ${rol === "merchandiser" ? "bg-accent text-white" : "bg-slate-100 text-slate-600"}`}>Merchandiser</button>
            <button onClick={() => setRol("admin")} className={`flex-1 rounded-lg py-3 font-bold ${rol === "admin" ? "bg-accent text-white" : "bg-slate-100 text-slate-600"}`}>Admin</button>
          </div>
          <input inputMode="numeric" maxLength={4} className="w-full border border-slate-300 rounded-lg px-3 py-3 text-center tracking-[0.3em] text-xl" placeholder="Código (4 dígitos)" value={codigo} onChange={(e) => setCodigo(e.target.value.replace(/\D/g, ""))} />
          <button onClick={crear} disabled={busy} className="w-full bg-accent text-white rounded-lg py-3 font-bold disabled:opacity-50">{busy ? "..." : "Crear usuario"}</button>
        </div>
      )}
      <div className="space-y-2">
        {users.map((u) => (
          <div key={u.id} className="bg-white rounded-xl border border-slate-200 p-3">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="font-bold text-slate-900">{u.nombre}</span>
              <span className={`text-[11px] font-bold rounded-full px-2 py-0.5 ${u.rol === "admin" ? "bg-indigo-100 text-indigo-800" : "bg-accent-soft text-accent"}`}>{u.rol === "admin" ? "Admin" : "Merchandiser"}</span>
              <span className={`text-[11px] font-bold rounded-full px-2 py-0.5 ${u.activo ? "bg-emerald-100 text-emerald-800" : "bg-red-100 text-red-800"}`}>{u.activo ? "Activo" : "Inactivo"}</span>
            </div>
            <div className="text-xs text-slate-400 mt-1">{u.email_notif || "Sin email · no recibe correos"}</div>
            {codeOpen === u.id && (
              <div className="flex gap-2 mt-2">
                <input inputMode="numeric" maxLength={4} className="flex-1 border border-slate-300 rounded-lg px-3 py-2 text-center tracking-[0.3em]" placeholder="0000" value={codeVal} onChange={(e) => setCodeVal(e.target.value.replace(/\D/g, ""))} />
                <button onClick={() => cambiarCodigo(u)} disabled={busy} className="bg-accent text-white rounded-lg px-4 font-bold">Guardar</button>
              </div>
            )}
            <div className="flex gap-2 mt-2">
              <button onClick={() => { setCodeOpen(codeOpen === u.id ? null : u.id); setCodeVal(""); }} className="text-sm font-semibold border border-slate-300 rounded-lg px-3 py-1.5">Cambiar código</button>
              <button onClick={() => toggle(u)} className={`text-sm font-semibold border rounded-lg px-3 py-1.5 ${u.activo ? "text-red-600 border-red-200" : "text-emerald-700 border-emerald-200"}`}>{u.activo ? "Desactivar" : "Activar"}</button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/* ===================== App root ===================== */
function Home({ user, onNueva, onActividad, onRefrescar, ultima, refrescando }) {
  const [hoy, setHoy] = useState([]);
  useEffect(() => {
    (async () => {
      const f = hoyPR();
      const [v, a, g] = await Promise.all([
        supabase.from("visitas").select("id, created_at, segundos, hubo_credito, hubo_pop, hubo_cobro, cobro_monto, tiendas(nombre)").eq("merchandiser_id", user.id).eq("fecha", f),
        supabase.from("actividades").select("id, created_at, tipo").eq("merchandiser_id", user.id).eq("fecha", f),
        supabase.from("gastos").select("id, created_at, tipo, monto").eq("usuario_id", user.id).eq("fecha", f),
      ]);
      const items = [
        ...(v.data || []).map((x) => ({ k: "v", t: x.created_at, titulo: x.tiendas?.nombre || "Visita", sub: [x.hubo_credito && "Crédito", x.hubo_pop && "POP", x.hubo_cobro && money(x.cobro_monto)].filter(Boolean).join(" · ") || "Solo góndola", extra: x.segundos != null ? `${Math.max(1, Math.round(x.segundos / 60))} min` : "" })),
        ...(a.data || []).map((x) => ({ k: "a", t: x.created_at, titulo: x.tipo, sub: "Actividad", extra: "" })),
        ...(g.data || []).map((x) => ({ k: "g", t: x.created_at, titulo: (TIPOS_GASTO.find((t) => t.id === x.tipo)?.nombre || x.tipo), sub: "Gasto", extra: money(x.monto) })),
      ].sort((p, q) => new Date(q.t) - new Date(p.t));
      setHoy(items);
    })();
  }, [user.id, ultima]);
  const nVis = hoy.filter((x) => x.k === "v").length;
  const hora = ultima ? ultima.toLocaleTimeString("es-PR", { hour: "numeric", minute: "2-digit" }) : "—";
  const fechaRaw = new Date().toLocaleDateString("es-PR", { timeZone: "America/Puerto_Rico", weekday: "long", day: "numeric", month: "long", year: "numeric" });
  const fecha = fechaRaw.charAt(0).toUpperCase() + fechaRaw.slice(1);
  return (
    <div>
      <div className="flex items-center justify-between gap-3 mb-4">
        <div><div className="font-bold text-slate-900 text-lg leading-tight">{fecha}</div><div className="text-xs text-slate-500">Actualizado {hora}</div></div>
        <button onClick={onRefrescar} disabled={refrescando} className="shrink-0 rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-accent disabled:opacity-50">
          {refrescando ? "Actualizando..." : "Actualizar"}
        </button>
      </div>
      <button onClick={onNueva} className="w-full text-left rounded-2xl border-2 border-accent bg-accent text-white px-5 py-4 mb-3">
        <span className="block text-xl font-bold leading-tight">Comenzar visita</span>
        <span className="block text-sm mt-0.5 opacity-85">Lee tu ubicación y confirma la tienda</span>
      </button>
      <button onClick={onActividad} className="w-full text-left rounded-2xl border-2 border-slate-200 bg-white text-accent px-5 py-4">
        <span className="block text-xl font-bold leading-tight">Otra actividad</span>
        <span className="block text-sm mt-0.5 text-slate-500">Restock en Marey, oficina, otro</span>
      </button>

      <div className="flex items-baseline justify-between mt-6 mb-2">
        <div className="text-sm font-bold uppercase tracking-wide text-slate-500">Hoy</div>
        <div className="text-xs text-slate-500">{nVis} {nVis === 1 ? "visita" : "visitas"}</div>
      </div>
      {hoy.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white px-4 py-5 text-sm text-slate-400 text-center">Todavía no has registrado nada hoy.</div>
      ) : (
        <div className="rounded-xl border border-slate-200 bg-white divide-y divide-slate-100">
          {hoy.map((x) => (
            <div key={x.k + x.t} className="flex items-center gap-3 px-4 py-3">
              <div className={`w-2 h-2 rounded-full shrink-0 ${x.k === "v" ? "bg-accent" : x.k === "g" ? "bg-blue-500" : "bg-slate-400"}`} />
              <div className="min-w-0 flex-1">
                <div className="font-semibold text-slate-800 truncate">{x.titulo}</div>
                <div className="text-xs text-slate-500 truncate">{x.sub}</div>
              </div>
              <div className="text-right shrink-0">
                <div className="text-xs font-semibold text-slate-700">{x.extra}</div>
                <div className="text-[11px] text-slate-400">{new Date(x.t).toLocaleTimeString("es-PR", { timeZone: "America/Puerto_Rico", hour: "numeric", minute: "2-digit" })}</div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export default function App() {
  const [sesion, setSesion] = useState(null);
  const [userData, setUserData] = useState(null);
  const [cargando, setCargando] = useState(true);
  const [recuperando, setRecuperando] = useState(false);
  const [motivo, setMotivo] = useState("");
  const [tab, setTab] = useState("inicio");
  const [modo, setModo] = useState(null); // visita | actividad
  const [tiendas, setTiendas] = useState([]);
  const [ultima, setUltima] = useState(null);

  // Siempre abrir/centrar al tope (iOS a veces conserva scroll o zoom viejo)
  useEffect(() => {
    const arriba = () => { try { window.scrollTo(0, 0); document.documentElement.scrollLeft = 0; document.body.scrollLeft = 0; } catch {} };
    arriba();
    const onVis = () => { if (document.visibilityState === "visible") arriba(); };
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("pageshow", arriba);
    return () => { document.removeEventListener("visibilitychange", onVis); window.removeEventListener("pageshow", arriba); };
  }, []);
  useEffect(() => { try { window.scrollTo(0, 0); } catch {} }, [tab, modo, sesion]);
  const [refrescando, setRefrescando] = useState(false);
  const cargarTiendas = async () => {
    setRefrescando(true);
    const { data } = await supabase.from("tiendas").select("id, nombre, cadena, pueblo_id").eq("activo", true).order("nombre");
    setTiendas(data || []); setUltima(new Date()); setRefrescando(false);
  };

  useEffect(() => {
    supabase.auth.getSession().then(async ({ data }) => {
      const s = data.session;
      if (s) {
        const desde = Number(leer(K_DESDE) || 0);
        if (desde && Date.now() - desde > DIAS_SESION * 86400000) { setMotivo("Entra otra vez, por seguridad."); await salir(); }
      }
      setSesion(data.session); setCargando(false);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((evento, s) => {
      if (evento === "PASSWORD_RECOVERY") setRecuperando(true);
      setSesion(s);
    });
    return () => sub.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (!sesion) { setUserData(null); return; }
    supabase.from("usuarios").select("*").eq("id", sesion.user.id).single().then(({ data }) => setUserData(data));
  }, [sesion]);

  useEffect(() => {
    if (!userData) return;
    cargarTiendas();
  }, [userData]);

  if (recuperando) return <CodigoNuevo onListo={() => { setRecuperando(false); location.href = location.origin; }} />;
  if (cargando) return <div className="min-h-screen grid place-items-center text-slate-400">Cargando...</div>;
  if (!sesion || !userData) return <Login motivo={motivo} />;

  const esAdmin = userData.rol === "admin";
  const cerrar = async () => { await salir(); location.reload(); };

  // modos de pantalla completa
  if (modo === "visita") return (<Pantalla userData={userData} onAtras={() => setModo(null)}><NuevaVisita user={userData} tiendas={tiendas} onGuardado={() => { setModo(null); setTab("visitas"); }} onCancelar={() => setModo(null)} /></Pantalla>);
  if (modo === "actividad") return (<Pantalla userData={userData} onAtras={() => setModo(null)}><OtraActividad user={userData} onGuardado={() => setModo(null)} onCancelar={() => setModo(null)} /></Pantalla>);

  const tabs = esAdmin
    ? [["inicio", "Inicio"], ["visitas", "Visitas"], ["gastos", "Gastos"], ["usuarios", "Usuarios"]]
    : [["inicio", "Inicio"], ["visitas", "Visitas"], ["gastos", "Gastos"]];

  return (
    <Pantalla userData={userData} cerrar={tab === "inicio" ? cerrar : null}>
      {tab === "inicio" && <Home user={userData} onNueva={() => setModo("visita")} onActividad={() => setModo("actividad")} onRefrescar={cargarTiendas} ultima={ultima} refrescando={refrescando} />}
      {tab === "visitas" && <Visitas user={userData} esAdmin={esAdmin} />}
      {tab === "gastos" && <Gastos user={userData} esAdmin={esAdmin} />}
      {tab === "usuarios" && esAdmin && <AdminUsuarios />}
      <nav className="fixed bottom-0 left-0 right-0 bg-white border-t border-slate-200 flex gap-1 px-2 pt-1.5" style={{ paddingBottom: "calc(0.625rem + env(safe-area-inset-bottom))" }}>
        {tabs.map(([k, l]) => (
          <button key={k} onClick={() => setTab(k)} className={`flex-1 flex flex-col items-center gap-0.5 py-2 rounded-xl text-[11px] font-semibold ${tab === k ? "bg-accent-soft text-accent" : "text-slate-400"}`}>
            <IconTab k={k} />{l}
          </button>
        ))}
      </nav>
    </Pantalla>
  );
}

function IconTab({ k }) {
  const p = { className: "w-[22px] h-[22px]", viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.9, strokeLinecap: "round", strokeLinejoin: "round" };
  if (k === "inicio") return <svg {...p}><path d="M3 11l9-8 9 8v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z" /></svg>;
  if (k === "visitas") return <svg {...p}><path d="M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11z" /><circle cx="12" cy="10" r="2.5" /></svg>;
  if (k === "gastos") return <svg {...p}><rect x="3" y="6" width="18" height="12" rx="2" /><circle cx="12" cy="12" r="2.5" /></svg>;
  return <svg {...p}><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20a6.5 6.5 0 0 1 13 0" /><circle cx="17" cy="9" r="2.5" /><path d="M15.5 14.5a5 5 0 0 1 6 4.5" /></svg>;
}

function Pantalla({ userData, cerrar, onAtras, children }) {
  return (
    <div className="min-h-screen bg-slate-50">
      <header className="bg-slate-900 sticky top-0 z-10 px-4 py-3 flex items-center justify-between gap-3" style={{ paddingTop: "calc(0.75rem + env(safe-area-inset-top))" }}>
        <div className="flex items-center gap-3 min-w-0">
          {onAtras && (
            <button onClick={onAtras} aria-label="Atrás" className="shrink-0 w-9 h-9 rounded-lg bg-slate-800 text-white flex items-center justify-center text-lg leading-none">&#8592;</button>
          )}
          <div className="min-w-0"><div className="font-bold truncate">{userData.nombre}</div><div className="text-slate-400 text-xs">Merchandisers Marey{userData.rol === "admin" ? " · Admin" : ""}</div></div>
        </div>
        {cerrar && <button onClick={cerrar} className="text-sm text-slate-500 underline shrink-0">Salir</button>}
      </header>
      <main className="max-w-md mx-auto px-4 py-5 pb-28">{children}</main>
    </div>
  );
}
