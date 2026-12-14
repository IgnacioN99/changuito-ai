#!/usr/bin/env node
/**
 * Bootstrap progresivo del perfil del usuario (onboarding) en Node.js.
 *
 * El estado vive dentro de context/medios_pago.json (ignorado por Git) en el bloque `onboarding`:
 *   { "schema_version": 1, "sections": { "<id>": { "status": "pending|confirmed|skipped", ... } } }
 *
 * - Un clon nuevo copia medios_pago.example.json con todas las secciones en `pending`: los valores
 *   de la plantilla (CABA, MODO, promos "Ejemplo ...") son DE EJEMPLO, no del usuario.
 * - Instalaciones previas sin el bloque se migran una sola vez: cada sección que difiere de la
 *   plantilla se marca `confirmed` (source: "migrated"); las iguales quedan `pending` para confirmar.
 * - Los agentes preguntan de a poco (2 preguntas por vez, primero las que bloquean la cotización) y
 *   guardan cada respuesta con `node scripts/super_cli.mjs onboarding set <seccion> ...`.
 *
 * Módulo puro: recibe y devuelve el objeto `mp`; la lectura/escritura la hace super_cli.mjs.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BASE_DIR = path.resolve(__dirname, "../..");
const TEMPLATE_PATH = path.join(BASE_DIR, "context", "medios_pago.example.json");

export const ONBOARDING_SCHEMA_VERSION = 1;
const CLI = "node scripts/super_cli.mjs onboarding";

export const STORE_ALIASES = {
  coto: ["coto", "coto digital"],
  carrefour: ["carrefour", "carrefur"],
  dia: ["dia", "día", "dia online", "supermercados dia"],
  masonline: ["masonline", "mas online", "más online", "changomas", "chango mas", "changomás", "chango"],
  disco: ["disco"],
};
export const WHOLESALE_ALIASES = {
  vital: ["vital", "supermayorista vital"],
  nini: ["nini", "mayorista nini"],
  maxiconsumo: ["maxiconsumo", "maxi consumo", "maxi"],
};

/** Secciones en orden de prioridad. `blocking`: cambia el resultado de `compare` o del Neto con Reintegro. */
export const SECTIONS = [
  {
    id: "ubicacion",
    title: "Ubicación y código postal",
    blocking: true,
    question:
      "¿En qué ciudad/barrio hacés las compras y cuál es tu código postal? (define stock, sucursales y precios regionales)",
    command: `${CLI} set ubicacion --ciudad "<ciudad>" --provincia "<provincia>" --cp <codigo_postal>`,
  },
  {
    id: "supermercados",
    title: "Supermercados donde comprás",
    blocking: true,
    question:
      "¿En qué supermercados comprás o tenés cerca (Coto, Carrefour, Día, MásOnline/ChangoMás, Disco)? ¿Vas al local, pedís envío o las dos cosas? ¿Usás algún mayorista (Vital, Nini, Maxiconsumo)?",
    command: `${CLI} set supermercados --usa "coto,dia" --presencial "coto,dia" --envio "dia" [--sin-envio "<súpers que no envían a tu zona>"] [--mayoristas "vital"]`,
  },
  {
    id: "medios_pago",
    title: "Bancos, tarjetas y billeteras",
    blocking: true,
    question:
      "¿Con qué bancos, tarjetas y billeteras pagás (ej. MODO, Mercado Pago, Galicia Visa, Santander, Cuenta DNI, Ualá)? Así solo te muestro promos que podés usar.",
    command: `${CLI} set medios_pago "Galicia Visa Crédito, Mercado Pago, MODO"   (o --agregar "<medio>" / --quitar "<id>")`,
  },
  {
    id: "membresias",
    title: "Programas de fidelidad",
    blocking: false,
    question: "¿Tenés programas de fidelidad (Comunidad Coto, Mi Carrefour, Club Día, MásClub u otro)?",
    command: `${CLI} set membresias "comunidad coto, club dia"   (o "ninguna")`,
  },
  {
    id: "promos",
    title: "Promos y reintegros vigentes",
    blocking: false,
    question:
      "Los reintegros cargados son de EJEMPLO. ¿Los actualizo con las promos vigentes de tus bancos (comando `promos` / Gmail) o los limpio hasta que los cargues?",
    command: `${CLI} set promos --limpiar-ejemplos   (o cargá promos reales con promo-card/promo-day y luego: ${CLI} confirm promos)`,
  },
  {
    id: "hogar",
    title: "Hogar y frecuencia de compra",
    blocking: false,
    question:
      "¿Para cuántas personas comprás y cada cuánto hacés la compra grande (semanal, quincenal, mensual)? ¿Qué días te queda cómodo comprar?",
    command: `${CLI} set hogar --personas 3 --frecuencia semanal --dias "sabado"`,
  },
  {
    id: "dieta",
    title: "Restricciones alimentarias",
    blocking: false,
    question: "¿Hay restricciones alimentarias en casa (sin TACC, sin lactosa, vegetariano, etc.)?",
    command: `${CLI} set dieta "sin tacc, sin lactosa"   (o "ninguna")`,
  },
  {
    id: "umbrales",
    title: "Umbral de ahorro y costo de envío",
    blocking: false,
    question:
      "¿A partir de cuánta plata de ahorro te conviene dividir la compra en 2 súpers o días? ¿Cuánto te sale el envío normalmente?",
    command: `${CLI} set umbrales --marginal 5000 --significativo 10000 --envio 3500`,
  },
  {
    id: "gmail",
    title: "Radar de promos en Gmail (opcional)",
    blocking: false,
    question:
      "¿Querés que revise tu Gmail para detectar promos de súpers y bancos? (requiere tener conectado Gmail en tu agente)",
    command: `${CLI} set gmail --cuenta "<tu_cuenta@gmail.com>"   (o: ${CLI} skip gmail)`,
  },
];

export const SECTION_IDS = SECTIONS.map((s) => s.id);

/** Medios de pago argentinos conocidos: aliases para reconocer el texto libre y keywords para filtrar promos. */
const KNOWN_PAYMENT_METHODS = [
  { id: "modo", type: "bank_wallet", aliases: ["modo"], keywords: ["modo"] },
  { id: "mercado_pago", type: "fintech_wallet", aliases: ["mercado pago", "mercadopago", "mp"], keywords: ["mercado pago", "mercadopago", "dinero en cuenta"] },
  { id: "bna", type: "bank_card", aliases: ["bna", "banco nacion", "nacion"], keywords: ["bna", "banco nacion", "banco nación"] },
  { id: "cuenta_dni", type: "bank_wallet", aliases: ["cuenta dni", "banco provincia", "bapro", "provincia"], keywords: ["cuenta dni", "banco provincia", "bapro"] },
  { id: "personal_pay", type: "fintech_debit", aliases: ["personal pay", "personalpay"], keywords: ["personal pay", "personalpay"] },
  { id: "santander", type: "bank_card", aliases: ["santander"], keywords: ["santander"] },
  { id: "galicia_mas", type: "bank_card", aliases: ["galicia mas", "hsbc"], keywords: ["galicia más", "galicia mas", "hsbc"] },
  { id: "galicia", type: "bank_card", aliases: ["galicia"], keywords: ["galicia"] },
  { id: "bbva", type: "bank_card", aliases: ["bbva", "frances"], keywords: ["bbva", "francés", "frances"] },
  { id: "macro", type: "bank_card", aliases: ["macro"], keywords: ["macro"] },
  { id: "icbc", type: "bank_card", aliases: ["icbc"], keywords: ["icbc"] },
  { id: "supervielle", type: "bank_card", aliases: ["supervielle"], keywords: ["supervielle"] },
  { id: "credicoop", type: "bank_card", aliases: ["credicoop"], keywords: ["credicoop", "cabal"] },
  { id: "banco_ciudad", type: "bank_card", aliases: ["banco ciudad", "ciudad"], keywords: ["banco ciudad"] },
  { id: "patagonia", type: "bank_card", aliases: ["patagonia"], keywords: ["patagonia"] },
  { id: "comafi", type: "bank_card", aliases: ["comafi"], keywords: ["comafi"] },
  { id: "hipotecario", type: "bank_card", aliases: ["hipotecario"], keywords: ["hipotecario"] },
  { id: "naranja_x", type: "fintech_card", aliases: ["naranja"], keywords: ["naranja x", "naranja"] },
  { id: "uala", type: "fintech_card", aliases: ["uala"], keywords: ["ualá", "uala"] },
  { id: "brubank", type: "fintech_card", aliases: ["brubank"], keywords: ["brubank"] },
  { id: "lemon", type: "fintech_card", aliases: ["lemon"], keywords: ["lemon"] },
  { id: "prex", type: "fintech_card", aliases: ["prex"], keywords: ["prex"] },
  { id: "tarjeta_carrefour", type: "store_card", aliases: ["tarjeta carrefour", "credito carrefour"], keywords: ["tarjeta carrefour", "credito carrefour", "crédito carrefour", "prepaga carrefour"] },
  { id: "cencosud", type: "store_card", aliases: ["cencosud"], keywords: ["cencosud"] },
  { id: "tarjeta_coto", type: "store_card", aliases: ["tarjeta coto", "tci"], keywords: ["tarjeta coto", "tci"] },
];

const KNOWN_MEMBERSHIPS = [
  { id: "comunidad_coto", store: "coto", name: "Comunidad Coto", aliases: ["comunidad coto", "comunidad"], keywords: ["comunidad", "comunidad coto"] },
  { id: "mi_carrefour", store: "carrefour", name: "Mi Carrefour", aliases: ["mi carrefour"], keywords: ["mi carrefour"] },
  { id: "club_dia", store: "dia", name: "Club Día", aliases: ["club dia"], keywords: ["club dia", "club día"] },
  { id: "mas_club", store: "masonline", name: "MásClub (ChangoMás / MásOnline)", aliases: ["masclub", "mas club"], keywords: ["masclub", "másclub", "changomas"] },
];

const NONE_WORDS = new Set(["ninguna", "ninguno", "nada", "no", "none", "-"]);

export function norm(text) {
  return String(text || "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

function slug(text) {
  return norm(text).replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 40) || "item";
}

function nowUtc() {
  return new Date().toISOString();
}

export function splitList(text) {
  return String(text || "")
    .split(/[,;\n]| y (?=[a-zá-ú])/i)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function isNone(text) {
  const parts = splitList(text);
  return parts.length === 0 || (parts.length === 1 && NONE_WORDS.has(norm(parts[0])));
}

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** ¿El texto normalizado contiene el alias como palabra(s) completa(s)? */
function hasWord(normText, alias) {
  return new RegExp(`(^|[^a-z0-9])${escapeRe(norm(alias))}([^a-z0-9]|$)`).test(normText);
}

function matchAlias(text, aliasesMap) {
  const n = norm(text);
  for (const [key, aliases] of Object.entries(aliasesMap)) {
    if (aliases.some((a) => hasWord(n, a))) return key;
  }
  return null;
}

export function parseStoreList(text, aliasesMap = STORE_ALIASES) {
  const known = [];
  const unknown = [];
  for (const part of splitList(text)) {
    const key = matchAlias(part, aliasesMap);
    if (key) {
      if (!known.includes(key)) known.push(key);
    } else {
      unknown.push(part);
    }
  }
  return { known, unknown };
}

function readTemplate() {
  try {
    const tpl = JSON.parse(fs.readFileSync(TEMPLATE_PATH, "utf8"));
    delete tpl.onboarding;
    return tpl;
  } catch {
    return {};
  }
}

const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** Heurística de migración (una sola vez por sección): ¿el usuario ya personalizó esta sección? */
function looksCustomized(id, mp, tpl) {
  switch (id) {
    case "ubicacion":
      return !same(mp.location, tpl.location);
    case "supermercados":
      return !same(mp.store_channel_preferences, tpl.store_channel_preferences);
    case "medios_pago":
      return !same(mp.owned_payment_methods, tpl.owned_payment_methods);
    case "membresias":
      return !same(mp.owned_memberships, tpl.owned_memberships);
    case "promos":
      return !same(mp.theoretical_card_promos, tpl.theoretical_card_promos) || !same(mp.weekly_calendar, tpl.weekly_calendar);
    case "hogar":
      return Boolean(mp.user_profile?.household && Object.values(mp.user_profile.household).some((v) => v !== null && v !== ""));
    case "dieta":
      return Array.isArray(mp.user_profile?.dietary_restrictions);
    case "umbrales":
      return !same(mp.saving_thresholds, tpl.saving_thresholds) || !same(mp.shipping_defaults, tpl.shipping_defaults);
    case "gmail": {
      const acc = mp.gmail_promo_sources?.account || "";
      return Boolean(acc) && acc !== tpl.gmail_promo_sources?.account && !/tu_usuario/i.test(acc);
    }
    default:
      return false;
  }
}

/**
 * Garantiza que exista el bloque `onboarding` con todas las secciones.
 * Devuelve { mp, changed } — `changed` indica que hay que persistir (migración o sección nueva).
 */
export function ensureOnboardingState(mp) {
  const out = mp || {};
  let changed = false;
  if (!out.onboarding || typeof out.onboarding !== "object") {
    out.onboarding = { schema_version: ONBOARDING_SCHEMA_VERSION, started_at_utc: nowUtc(), sections: {} };
    changed = true;
  }
  out.onboarding.sections = out.onboarding.sections || {};
  let tpl = null;
  for (const id of SECTION_IDS) {
    if (out.onboarding.sections[id]?.status) continue;
    tpl = tpl || readTemplate();
    out.onboarding.sections[id] = looksCustomized(id, out, tpl)
      ? { status: "confirmed", source: "migrated", confirmed_at_utc: nowUtc() }
      : { status: "pending" };
    changed = true;
  }
  return { mp: out, changed };
}

export function markSection(mp, id, status, extra = {}) {
  ensureOnboardingState(mp);
  const entry = { status, source: extra.source || "user" };
  if (status === "confirmed") entry.confirmed_at_utc = nowUtc();
  if (status === "skipped") entry.skipped_at_utc = nowUtc();
  if (extra.note) entry.note = extra.note;
  mp.onboarding.sections[id] = entry;
  mp.onboarding.updated_at_utc = nowUtc();
  return mp;
}

function exampleCount(mp) {
  let n = 0;
  for (const day of Object.values(mp.weekly_calendar || {})) {
    for (const h of day.highlights || []) if (/^ejemplo/i.test(String(h.title || ""))) n += 1;
  }
  return n;
}

export function summarizeSection(id, mp) {
  const up = mp.user_profile || {};
  switch (id) {
    case "ubicacion": {
      const l = mp.location || {};
      return [l.city, l.province].filter(Boolean).join(", ") + (l.postal_code ? ` (CP ${l.postal_code})` : "") || "sin datos";
    }
    case "supermercados": {
      const prefs = mp.store_channel_preferences || {};
      const parts = Object.keys(STORE_ALIASES)
        .filter((st) => prefs[st]?.enabled !== false)
        .map((st) => {
          const p = prefs[st] || {};
          const goes = p.presencial_ok !== false && !p.remote_only;
          const ships = p.delivery_supported !== false;
          let mode = goes && ships ? (p.hybrid_default === "delivery" ? "envío o local" : "local o envío") : goes ? "local" : ships ? "envío" : "?";
          if (goes && !ships) mode += ", sin envío a tu zona";
          return `${st} (${mode})`;
        });
      const wh = up.wholesale_stores?.length ? ` | mayoristas: ${up.wholesale_stores.join(", ")}` : "";
      return (parts.join(", ") || "ninguno") + wh;
    }
    case "medios_pago":
      return (mp.owned_payment_methods || []).map((m) => m.name).join(", ") || "ninguno";
    case "membresias":
      return (mp.owned_memberships || []).map((m) => m.name).join(", ") || "ninguna";
    case "promos": {
      const cards = Object.keys(mp.theoretical_card_promos || {}).length;
      const days = Object.values(mp.weekly_calendar || {}).reduce((a, d) => a + (d.highlights || []).length, 0);
      const ex = exampleCount(mp);
      return `${cards} reintegros por súper, ${days} promos en calendario${ex ? ` (${ex} de ejemplo)` : ""}`;
    }
    case "hogar": {
      const h = up.household || {};
      if (!h.people && !h.frequency) return "sin datos";
      return [h.people ? `${h.people} personas` : null, h.frequency, h.preferred_days?.length ? `días: ${h.preferred_days.join(", ")}` : null]
        .filter(Boolean)
        .join(" · ");
    }
    case "dieta":
      return Array.isArray(up.dietary_restrictions) ? up.dietary_restrictions.join(", ") || "ninguna" : "sin datos";
    case "umbrales": {
      const t = mp.saving_thresholds || {};
      return `dividir desde $${t.significant_min_ars ?? "?"} (marginal < $${t.marginal_max_ars ?? "?"}) · envío $${mp.shipping_defaults?.standard_delivery_fee_ars ?? "?"}`;
    }
    case "gmail": {
      const acc = mp.gmail_promo_sources?.account || "";
      return acc && !/tu_usuario/i.test(acc) ? acc : "no configurado";
    }
    default:
      return "";
  }
}

/** Estado completo del onboarding, ordenado por prioridad (bloqueantes primero). */
export function onboardingStatus(mp) {
  ensureOnboardingState(mp);
  const sections = SECTIONS.map((s) => {
    const st = mp.onboarding.sections[s.id] || { status: "pending" };
    return {
      id: s.id,
      title: s.title,
      blocking: s.blocking,
      status: st.status,
      source: st.source || null,
      current_value: summarizeSection(s.id, mp),
      question: s.question,
      command: s.command,
    };
  });
  const pending = sections.filter((s) => s.status === "pending");
  const done = sections.length - pending.length;
  return {
    complete: pending.length === 0,
    progress: `${done}/${sections.length}`,
    blocking_pending: pending.filter((s) => s.blocking).map((s) => s.id),
    pending: pending.map((s) => s.id),
    next: [...pending.filter((s) => s.blocking), ...pending.filter((s) => !s.blocking)],
    sections,
  };
}

/** Aviso breve para stderr en compare/prime/dias. Devuelve "" si no hay nada bloqueante pendiente. */
export function onboardingNotice(mp) {
  const st = onboardingStatus(mp);
  const lines = [];
  if (st.blocking_pending.length > 0) {
    lines.push(
      `⚠️ Perfil sin confirmar (${st.progress}): ${st.blocking_pending.join(", ")} con valores DE EJEMPLO de la plantilla, no del usuario. Corré: ${CLI} --next`
    );
  }
  if (st.pending.includes("promos")) {
    lines.push("⚠️ El Neto con Reintegro usa promos DE EJEMPLO hasta confirmar la sección 'promos'.");
  }
  return lines.join("\n");
}

/** Texto compacto para el hook SessionStart: lo lee el agente al arrancar. */
export function onboardingHookText(mp) {
  const st = onboardingStatus(mp);
  if (st.complete) return "";
  const top = st.next.slice(0, 2);
  const out = [
    `[changuito-ai] Perfil del usuario incompleto (${st.progress} secciones confirmadas). Pendientes: ${st.pending.join(", ")}.`,
    st.blocking_pending.length
      ? `Los valores actuales de ${st.blocking_pending.join(", ")} son de EJEMPLO (plantilla), no del usuario: no los presentes como suyos.`
      : null,
    "Bootstrap progresivo: en tu próxima respuesta relevante preguntá a lo sumo esto (de a una o dos preguntas):",
    ...top.map((s) => `- [${s.id}] ${s.question}`),
    `Guardá cada respuesta con '${CLI} set <seccion> ...' (ver '${CLI} --next' para la sintaxis exacta).`,
  ];
  return out.filter(Boolean).join("\n");
}

// ───────────────────────────── Setters ─────────────────────────────

function detectNetworks(text) {
  const n = norm(text);
  const nets = [];
  if (/\bvisa\b/.test(n)) nets.push("Visa");
  if (/\bmaster(card)?\b/.test(n)) nets.push("Mastercard");
  if (/\bamex|american express\b/.test(n)) nets.push("American Express");
  if (/\bcabal\b/.test(n)) nets.push("Cabal");
  if (/\bdebito\b/.test(n)) nets.push("Débito");
  if (/\bcredito\b/.test(n)) nets.push("Crédito");
  if (/\bqr\b/.test(n)) nets.push("QR");
  return nets;
}

export function buildPaymentMethod(text) {
  const n = norm(text);
  const known = KNOWN_PAYMENT_METHODS.find((k) => k.aliases.some((a) => hasWord(n, a)));
  if (known) {
    return { id: known.id, name: text.trim(), type: known.type, networks: detectNetworks(text), keywords: [...known.keywords] };
  }
  return { id: slug(text), name: text.trim(), type: "other", networks: detectNetworks(text), keywords: [n] };
}

function uniqueId(list, id) {
  let candidate = id;
  let i = 2;
  while (list.some((x) => x.id === candidate)) candidate = `${id}_${i++}`;
  return candidate;
}

/** Si el usuario tiene un medio que estaba en la lista de excluidos (ej. Tarjeta Carrefour), dejamos de excluir sus promos. */
function unexcludeKeywords(mp, keywords) {
  const before = mp.excluded_promo_keywords || [];
  const kws = keywords.map(norm);
  mp.excluded_promo_keywords = before.filter((exc) => {
    const e = norm(exc);
    return !kws.some((k) => k.includes(e) || e.includes(k));
  });
  return before.filter((x) => !mp.excluded_promo_keywords.includes(x));
}

export function setPaymentMethods(mp, { replace = null, add = null, remove = null } = {}) {
  const report = { added: [], removed: [], unexcluded: [] };
  if (replace !== null) {
    mp.owned_payment_methods = [];
  }
  mp.owned_payment_methods = mp.owned_payment_methods || [];
  const toAdd = [...(replace && !isNone(replace) ? splitList(replace) : []), ...(add ? splitList(add) : [])];
  for (const item of toAdd) {
    const pm = buildPaymentMethod(item);
    if (mp.owned_payment_methods.some((x) => norm(x.name) === norm(pm.name))) continue;
    pm.id = uniqueId(mp.owned_payment_methods, pm.id);
    mp.owned_payment_methods.push(pm);
    report.added.push(pm.name);
    report.unexcluded.push(...unexcludeKeywords(mp, pm.keywords));
  }
  if (remove) {
    for (const item of splitList(remove)) {
      const n = norm(item);
      const before = mp.owned_payment_methods.length;
      mp.owned_payment_methods = mp.owned_payment_methods.filter((x) => x.id !== item && norm(x.name) !== n && !norm(x.name).includes(n));
      if (mp.owned_payment_methods.length < before) report.removed.push(item);
    }
  }
  return report;
}

export function setMemberships(mp, text) {
  mp.owned_memberships = [];
  if (isNone(text)) return [];
  for (const item of splitList(text)) {
    const n = norm(item);
    const known = KNOWN_MEMBERSHIPS.find((k) => k.aliases.some((a) => hasWord(n, a)));
    const m = known
      ? { id: known.id, store: known.store, name: known.name, keywords: [...known.keywords] }
      : { id: slug(item), store: matchAlias(item, STORE_ALIASES), name: item.trim(), keywords: [n] };
    if (!mp.owned_memberships.some((x) => x.id === m.id)) mp.owned_memberships.push(m);
  }
  return mp.owned_memberships.map((m) => m.name);
}

export function setLocation(mp, { city, province, postalCode }) {
  mp.location = mp.location || {};
  const oldCp = String(mp.location.postal_code || "");
  if (city) mp.location.city = city;
  if (province) mp.location.province = province;
  if (postalCode) {
    mp.location.postal_code = String(postalCode);
    // Los CP por súper que copiaban el CP general de la plantilla se actualizan juntos.
    for (const pref of Object.values(mp.store_channel_preferences || {})) {
      if (pref && String(pref.postal_code || "") === oldCp) pref.postal_code = String(postalCode);
    }
  }
  return mp.location;
}

export function setStores(mp, { use, presencial, envio, sinEnvio, mayoristas }) {
  mp.store_channel_preferences = mp.store_channel_preferences || {};
  const prefs = mp.store_channel_preferences;
  const unknown = [];
  const used = use ? parseStoreList(use) : null;
  if (used) unknown.push(...used.unknown);
  const pres = presencial ? parseStoreList(presencial) : null;
  const env = envio ? parseStoreList(envio) : null;
  const noEnv = sinEnvio ? parseStoreList(sinEnvio) : null;
  for (const l of [pres, env, noEnv]) if (l) unknown.push(...l.unknown);

  for (const st of Object.keys(STORE_ALIASES)) {
    const p = (prefs[st] = prefs[st] || {});
    if (used) p.enabled = used.known.includes(st);
    if (pres) {
      p.presencial_ok = pres.known.includes(st);
      p.remote_only = !p.presencial_ok;
    }
    if (env && env.known.includes(st)) p.delivery_supported = true;
    if (noEnv && noEnv.known.includes(st)) p.delivery_supported = false;
    if (pres || env) {
      const goes = p.presencial_ok !== false && !p.remote_only;
      const ships = env ? env.known.includes(st) : p.delivery_supported !== false;
      p.hybrid_default = goes && !ships ? "pickup" : ships && !goes ? "delivery" : p.hybrid_default || (goes ? "pickup" : "delivery");
    }
  }
  if (mayoristas !== undefined && mayoristas !== null) {
    mp.user_profile = mp.user_profile || {};
    mp.user_profile.wholesale_stores = isNone(mayoristas) ? [] : parseStoreList(mayoristas, WHOLESALE_ALIASES).known;
  }
  return { unknown };
}

export function setHousehold(mp, { people, frequency, days }) {
  mp.user_profile = mp.user_profile || {};
  const h = (mp.user_profile.household = mp.user_profile.household || {});
  if (people) h.people = parseInt(people, 10) || people;
  if (frequency) h.frequency = norm(frequency);
  if (days) h.preferred_days = isNone(days) ? [] : splitList(days).map(norm);
  return h;
}

export function setDietary(mp, text) {
  mp.user_profile = mp.user_profile || {};
  mp.user_profile.dietary_restrictions = isNone(text) ? [] : splitList(text).map(norm);
  return mp.user_profile.dietary_restrictions;
}

export function setThresholds(mp, { marginal, significant, shipping }) {
  mp.saving_thresholds = mp.saving_thresholds || {};
  mp.shipping_defaults = mp.shipping_defaults || {};
  // "0" es un valor válido (ej. envío gratis): solo ignoramos null/undefined/"".
  const given = (v) => v !== null && v !== undefined && v !== "";
  if (given(marginal)) mp.saving_thresholds.marginal_max_ars = Number(marginal);
  if (given(significant)) mp.saving_thresholds.significant_min_ars = Number(significant);
  if (given(shipping)) mp.shipping_defaults.standard_delivery_fee_ars = Number(shipping);
  return { ...mp.saving_thresholds, shipping_fee: mp.shipping_defaults.standard_delivery_fee_ars };
}

/** Quita promos "Ejemplo ..." del calendario y pone en 0% los reintegros teóricos (Neto = Góndola) hasta cargar los reales. */
export function clearExamplePromos(mp) {
  let removed = 0;
  for (const day of Object.values(mp.weekly_calendar || {})) {
    const before = (day.highlights || []).length;
    day.highlights = (day.highlights || []).filter((h) => !/^ejemplo/i.test(String(h.title || "")));
    const dropped = before - day.highlights.length;
    removed += dropped;
    if (dropped && day.is_golden_day && day.highlights.length === 0) delete day.is_golden_day;
  }
  const tpl = readTemplate();
  let zeroed = 0;
  for (const [st, promo] of Object.entries(mp.theoretical_card_promos || {})) {
    if (same(promo, tpl.theoretical_card_promos?.[st])) {
      mp.theoretical_card_promos[st] = { label: "Sin promo cargada", best_pct: 0, cap_ars: 0, min_purchase_ars: 0, condition: "Cargá la promo vigente con promo-card." };
      zeroed += 1;
    }
  }
  return { removed, zeroed };
}

export function setGmail(mp, account) {
  mp.gmail_promo_sources = mp.gmail_promo_sources || {};
  mp.gmail_promo_sources.account = account;
  return mp.gmail_promo_sources;
}

const USAGE = {
  ubicacion: 'onboarding set ubicacion --ciudad "<ciudad>" --provincia "<provincia>" --cp <codigo_postal>',
  supermercados: 'onboarding set supermercados --usa "coto,dia" [--presencial "coto"] [--envio "dia"] [--sin-envio "dia"] [--mayoristas "vital"]',
  medios_pago: 'onboarding set medios_pago "Galicia Visa Crédito, Mercado Pago" | --agregar "<medio>" | --quitar "<id o nombre>"',
  membresias: 'onboarding set membresias "comunidad coto, club dia" | "ninguna"',
  promos: "onboarding set promos --limpiar-ejemplos   (o cargá las reales con promo-card/promo-day y luego 'onboarding confirm promos')",
  hogar: 'onboarding set hogar --personas 3 --frecuencia <semanal|quincenal|mensual> --dias "sabado"',
  dieta: 'onboarding set dieta "sin tacc, sin lactosa" | "ninguna"',
  umbrales: "onboarding set umbrales --marginal 5000 --significativo 10000 --envio 3500",
  gmail: 'onboarding set gmail --cuenta "<tu_cuenta@gmail.com>"   (o: onboarding skip gmail)',
};

const filled = (v) => v !== undefined && v !== null && String(v).trim() !== "";
const orNull = (v) => (filled(v) ? v : null);

/**
 * Aplica la respuesta del usuario a una sección (la usan el CLI y el panel web).
 * `data` usa los nombres de los flags del CLI: ciudad, provincia, cp, usa, presencial, envio, sinEnvio, mayoristas,
 * lista, agregar, quitar, limpiarEjemplos, personas, frecuencia, dias, marginal, significativo, cuenta.
 * Devuelve { ok, error?, usage?, status, warnings, missing: [{question, command}] }. Modifica y marca `mp`,
 * pero NO lo persiste (eso lo hace quien llama).
 */
export function applySectionUpdate(mp, section, data = {}) {
  if (!SECTION_IDS.includes(section)) {
    return { ok: false, error: `Sección inválida '${section}'. Opciones: ${SECTION_IDS.join(", ")}` };
  }
  ensureOnboardingState(mp);
  const fail = () => ({ ok: false, error: "Faltan datos para esta sección.", usage: USAGE[section] });
  const warnings = [];
  const missing = [];
  // Si la sección seguía pendiente, sus valores actuales son DE EJEMPLO: un set parcial no debe confirmarlos.
  const wasPending = (mp.onboarding.sections[section]?.status ?? "pending") === "pending";
  let keepPending = false;

  switch (section) {
    case "ubicacion": {
      const city = orNull(data.ciudad);
      const province = orNull(data.provincia);
      const postalCode = orNull(data.cp);
      if (!city && !postalCode) return fail();
      if (!postalCode && wasPending) {
        // No dejamos el CP/provincia de la plantilla asociados a la ciudad real del usuario.
        mp.location = mp.location || {};
        const oldCp = String(mp.location.postal_code ?? "");
        mp.location.postal_code = null;
        if (!province) mp.location.province = null;
        for (const pref of Object.values(mp.store_channel_preferences || {})) {
          if (pref && oldCp && String(pref.postal_code ?? "") === oldCp) pref.postal_code = null;
        }
        keepPending = true;
        missing.push({ question: "¿Cuál es tu código postal?", command: "node scripts/super_cli.mjs onboarding set ubicacion --cp <codigo_postal>" });
      } else if (!postalCode) {
        warnings.push("Falta el código postal: es el que define stock y precios regionales en Carrefour y Día.");
      }
      setLocation(mp, { city, province, postalCode });
      break;
    }
    case "supermercados": {
      const opts = {
        use: orNull(data.usa) ?? orNull(data.lista),
        presencial: orNull(data.presencial),
        envio: orNull(data.envio),
        sinEnvio: orNull(data.sinEnvio),
        mayoristas: data.mayoristas ?? null,
      };
      if (!opts.use && !opts.presencial && !opts.envio && !opts.sinEnvio && opts.mayoristas === null) return fail();
      if (wasPending && !opts.use) {
        keepPending = true;
        missing.push({ question: "¿En qué súpers comprás?", command: 'node scripts/super_cli.mjs onboarding set supermercados --usa "coto,dia"' });
      }
      const { unknown } = setStores(mp, opts);
      if (unknown.length) {
        warnings.push(`Sin conector todavía para: ${unknown.join(", ")} (quedan anotados como nota; ver README "Cómo sumar nuevos supermercados").`);
        mp.user_profile = mp.user_profile || {};
        mp.user_profile.other_stores = [...new Set([...(mp.user_profile.other_stores || []), ...unknown])];
      }
      break;
    }
    case "medios_pago": {
      const value = orNull(data.lista);
      const add = orNull(data.agregar);
      const remove = orNull(data.quitar);
      if (!value && !add && !remove) return fail();
      // Con la sección pendiente, la lista actual es de EJEMPLO: "agregar" reemplaza en vez de sumarse a la plantilla.
      const replaceExamples = wasPending && add && !value;
      const rep = replaceExamples ? setPaymentMethods(mp, { replace: add, remove }) : setPaymentMethods(mp, { replace: value, add, remove });
      if (replaceExamples) warnings.push("Reemplacé los medios de pago de ejemplo de la plantilla por los que indicaste.");
      if (rep.unexcluded.length) warnings.push(`Dejé de excluir promos con: ${rep.unexcluded.join(", ")} (el usuario tiene ese medio).`);
      break;
    }
    case "membresias":
      if (!filled(data.lista)) return fail();
      setMemberships(mp, data.lista);
      break;
    case "promos": {
      if (!data.limpiarEjemplos) return fail();
      const r = clearExamplePromos(mp);
      warnings.push(`Quité ${r.removed} promos de ejemplo del calendario y dejé en 0% ${r.zeroed} reintegros de ejemplo (Neto = Góndola hasta cargar los reales).`);
      break;
    }
    case "hogar":
      if (!filled(data.personas) && !filled(data.frecuencia) && !filled(data.dias)) return fail();
      setHousehold(mp, { people: orNull(data.personas), frequency: orNull(data.frecuencia), days: orNull(data.dias) });
      break;
    case "dieta":
      if (!filled(data.lista)) return fail();
      setDietary(mp, data.lista);
      if (mp.user_profile.dietary_restrictions.length) {
        warnings.push("Al cotizar, priorizá variantes compatibles y guardá exclusiones por producto con 'prefer --exclude'.");
      }
      break;
    case "umbrales":
      if (!filled(data.marginal) && !filled(data.significativo) && !filled(data.envio)) return fail();
      setThresholds(mp, { marginal: orNull(data.marginal), significant: orNull(data.significativo), shipping: orNull(data.envio) });
      break;
    case "gmail": {
      const account = orNull(data.cuenta) ?? orNull(data.lista);
      if (!account) return fail();
      setGmail(mp, account);
      break;
    }
  }

  const status = keepPending ? "pending" : "confirmed";
  markSection(mp, section, status, data.source ? { source: data.source } : {});
  return { ok: true, status, warnings, missing };
}
