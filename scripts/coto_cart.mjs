import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_BASE_DIR = path.resolve(__dirname, "..");

export const COTO_BASE_URL = "https://www.coto.com.ar";
export const COTO_CART_URL = `${COTO_BASE_URL}/carrito`;

/**
 * Parse key=value pairs from a dotenv file without mutating process.env
 * and without ever logging secret values.
 */
export function parseDotEnvContent(rawText) {
  const env = {};
  if (!rawText) return env;
  const lines = String(rawText).split(/\r?\n/);
  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const withoutExport = trimmed.startsWith("export ")
      ? trimmed.slice(7).trim()
      : trimmed;
    const eqIdx = withoutExport.indexOf("=");
    if (eqIdx <= 0) continue;
    const key = withoutExport.slice(0, eqIdx).trim();
    let val = withoutExport.slice(eqIdx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"') && val.length >= 2) ||
      (val.startsWith("'") && val.endsWith("'") && val.length >= 2)
    ) {
      const quote = val[0];
      val = val.slice(1, -1);
      if (quote === '"') {
        val = val
          .replace(/\\n/g, "\n")
          .replace(/\\r/g, "\r")
          .replace(/\\"/g, '"')
          .replace(/\\\\/g, "\\");
      }
    } else {
      const commentIdx = val.indexOf(" #");
      if (commentIdx >= 0) val = val.slice(0, commentIdx).trim();
    }
    if (key) env[key] = val;
  }
  return env;
}

/**
 * Read COTO_USER / COTO_PASS from process.env or <baseDir>/.env.
 */
export function loadCotoCredentials(baseDir = DEFAULT_BASE_DIR) {
  let fileEnv = {};
  const envPath = path.join(baseDir, ".env");
  try {
    if (fs.existsSync(envPath)) {
      fileEnv = parseDotEnvContent(fs.readFileSync(envPath, "utf8"));
    }
  } catch {
    fileEnv = {};
  }
  const user = String(process.env.COTO_USER || fileEnv.COTO_USER || "").trim();
  const pass = String(process.env.COTO_PASS || fileEnv.COTO_PASS || "").trim();
  return { user, pass };
}

export function hasCotoCredentials(baseDir = DEFAULT_BASE_DIR) {
  const { user, pass } = loadCotoCredentials(baseDir);
  return Boolean(user && pass);
}

/**
 * Extract 64-bit sessionConfirmationNumber as an exact string before JSON.parse
 * truncates precision beyond Number.MAX_SAFE_INTEGER.
 */
export function extractSessionConfirmationNumber(rawText) {
  const match = String(rawText || "").match(/"sessionConfirmationNumber"\s*:\s*(-?\d+)/);
  return match ? match[1] : null;
}

class SimpleCookieJar {
  constructor() {
    this.cookies = new Map();
  }

  ingest(headers) {
    if (!headers) return;
    const setCookies =
      typeof headers.getSetCookie === "function"
        ? headers.getSetCookie()
        : headers.get("set-cookie")
          ? [headers.get("set-cookie")]
          : [];
    for (const raw of setCookies) {
      if (!raw) continue;
      const firstSemi = raw.indexOf(";");
      const pair = (firstSemi >= 0 ? raw.slice(0, firstSemi) : raw).trim();
      const eq = pair.indexOf("=");
      if (eq <= 0) continue;
      const name = pair.slice(0, eq).trim();
      const value = pair.slice(eq + 1).trim();
      if (value === "" || value === '""') {
        this.cookies.delete(name);
      } else {
        this.cookies.set(name, value);
      }
    }
  }

  headerValue() {
    if (this.cookies.size === 0) return "";
    return Array.from(this.cookies.entries())
      .map(([k, v]) => `${k}=${v}`)
      .join("; ");
  }
}

async function cotoRequest(jar, urlPath, { method = "GET", body = null, dynSessConf = null } = {}) {
  const url = new URL(urlPath, COTO_BASE_URL);
  if (dynSessConf) {
    if (!url.searchParams.has("pushSite")) url.searchParams.set("pushSite", "CotoDigital");
    url.searchParams.set("_dynSessConf", dynSessConf);
  }

  const headers = {
    "User-Agent":
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    Accept: "application/json, text/plain, */*",
    "Accept-Language": "es-AR,es;q=0.9,en;q=0.8",
    Origin: COTO_BASE_URL,
    Referer: `${COTO_BASE_URL}/`,
  };
  const cookie = jar.headerValue();
  if (cookie) headers.Cookie = cookie;

  const init = {
    method,
    headers,
    signal: AbortSignal.timeout(15000),
  };
  if (body !== null && method !== "GET") {
    headers["Content-Type"] = "application/json;charset=UTF-8";
    init.body = JSON.stringify(body);
  }

  const res = await fetch(url.toString(), init);
  jar.ingest(res.headers);
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: res.status, ok: res.ok, text, json };
}

function normalizeCotoItem(item) {
  const skuId = String(item?.sku || item?.skuId || "").trim();
  const prodId = String(
    item?.product_id || item?.prodId || (skuId ? skuId.replace(/^sku/i, "prod") : "")
  ).trim();
  const qtyNum = Math.max(1, Math.round(Number(item?.qty || item?.quantity || 1)));
  return {
    name: String(item?.product_name || item?.requested_name || skuId || "Producto").trim(),
    skuId,
    prodId,
    quantity: qtyNum,
  };
}

/**
 * Authenticate on Coto Digital using COTO_USER / COTO_PASS from .env and
 * populate the authenticated account's server-side Oracle ATG cart.
 */
export async function syncCotoCart({ items = [], clearFirst = false, baseDir = DEFAULT_BASE_DIR } = {}) {
  const { user, pass } = loadCotoCredentials(baseDir);
  if (!user || !pass) {
    const err = new Error(
      "Faltan COTO_USER y/o COTO_PASS en el archivo .env de la carpeta del proyecto."
    );
    err.code = "COTO_CREDENTIALS_MISSING";
    err.statusCode = 400;
    throw err;
  }

  const normalized = (Array.isArray(items) ? items : [])
    .map(normalizeCotoItem)
    .filter((it) => it.skuId && it.prodId);

  if (normalized.length === 0) {
    const err = new Error("No hay ítems válidos con SKU/Product ID de Coto para cargar.");
    err.code = "COTO_NO_ITEMS";
    err.statusCode = 400;
    throw err;
  }

  const jar = new SimpleCookieJar();

  // 1. Session confirmation token (exact 64-bit string)
  const sessRes = await cotoRequest(
    jar,
    "/rest/model/atg/rest/SessionConfirmationActor/getSessionConfirmationNumber"
  );
  const dynSessConf = extractSessionConfirmationNumber(sessRes.text);
  if (!sessRes.ok || !dynSessConf) {
    const err = new Error(
      `No se pudo iniciar sesión HTTP en Coto Digital (status ${sessRes.status}).`
    );
    err.code = "COTO_SESSION_ERROR";
    err.statusCode = 502;
    throw err;
  }

  // 2. Profile init
  await cotoRequest(jar, "/rest/model/atg/actors/cProfileActor/init", { dynSessConf });

  // 3. Login (JSON payload, IsAngular: true — no reCAPTCHA)
  const loginRes = await cotoRequest(jar, "/rest/model/atg/actors/cProfileActor/login", {
    method: "POST",
    dynSessConf,
    body: {
      login: user,
      password: pass,
      IsAngular: true,
    },
  });

  const loginCode = String(loginRes.json?.codigoError ?? "");
  if (!loginRes.ok || loginCode !== "0") {
    const remoteMsg =
      loginRes.json?.mensajeError ||
      loginRes.json?.message ||
      "Credenciales rechazadas por Coto Digital.";
    const err = new Error(`Login en Coto falló: ${remoteMsg}`);
    err.code = "COTO_AUTH_FAILED";
    err.statusCode = 401;
    throw err;
  }

  // 4. Select default delivery address so ATG order pricing/branch context is active
  let addressSelected = false;
  try {
    const addrRes = await cotoRequest(
      jar,
      "/rest/model/atg/actors/cProfileActor/getDireccionesEntrega",
      { dynSessConf }
    );
    const defaultAddrId =
      addrRes.json?.defaultShippingAddressId ||
      addrRes.json?.domicilios?.[0]?.ID ||
      addrRes.json?.domicilios?.[0]?.id ||
      addrRes.json?.domicilios?.[0]?.addressId ||
      null;
    if (defaultAddrId) {
      const chRes = await cotoRequest(
        jar,
        `/rest/model/atg/actors/cProfileActor/changeDeliveryAddress?selectedAddress=${encodeURIComponent(String(defaultAddrId))}`,
        { dynSessConf }
      );
      addressSelected = chRes.ok;
    }
  } catch {
    addressSelected = false;
  }

  // 5. Optional cart wipe
  let cleared = false;
  if (clearFirst) {
    const clearRes = await cotoRequest(
      jar,
      "/rest/model/atg/actors/cCarritoActor/limpiarCarrito",
      {
        method: "POST",
        dynSessConf,
        body: {},
      }
    );
    cleared = clearRes.ok && String(clearRes.json?.codigoError ?? "0") === "0";
  }

  // 6. Add items sequentially to avoid ATG order-lock race conditions on the session
  const added = [];
  const failed = [];
  for (const item of normalized) {
    try {
      const addRes = await cotoRequest(
        jar,
        "/rest/model/atg/actors/cCarritoActor/addOrRemoveItemToOrderV2",
        {
          method: "POST",
          dynSessConf,
          body: {
            skuId: item.skuId,
            quantity: item.quantity,
            prodId: item.prodId,
            sucPickUp: null,
            cambiaSuc: "true",
          },
        }
      );
      const errCode = addRes.json?.codigoError;
      const isOk =
        addRes.ok && (errCode === undefined || errCode === null || String(errCode) === "0");
      if (isOk) {
        added.push({
          name: item.name,
          sku: item.skuId,
          product_id: item.prodId,
          qty: item.quantity,
        });
      } else {
        failed.push({
          name: item.name,
          sku: item.skuId,
          product_id: item.prodId,
          qty: item.quantity,
          reason:
            addRes.json?.mensajeError ||
            addRes.json?.messageCode ||
            `HTTP ${addRes.status}`,
        });
      }
    } catch (e) {
      failed.push({
        name: item.name,
        sku: item.skuId,
        product_id: item.prodId,
        qty: item.quantity,
        reason: e.message || "Error de red",
      });
    }
  }

  return {
    ok: failed.length === 0 && added.length > 0,
    partial: added.length > 0 && failed.length > 0,
    total_items: normalized.length,
    added_count: added.length,
    failed_count: failed.length,
    added,
    failed,
    cleared,
    address_selected: addressSelected,
    cart_url: COTO_CART_URL,
  };
}
