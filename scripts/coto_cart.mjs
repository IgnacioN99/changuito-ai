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

const COTO_MAX_ITEMS_PER_SYNC = 100;
const COTO_MAX_QTY_PER_ITEM = 50;

function normalizeCotoItem(item) {
  const skuId = String(item?.sku || item?.skuId || "").trim();
  const prodId = String(
    item?.product_id || item?.prodId || (skuId ? skuId.replace(/^sku/i, "prod") : "")
  ).trim();
  const qtyRaw = Math.round(Number(item?.qty || item?.quantity || 1));
  const qtyNum = Number.isFinite(qtyRaw) ? Math.min(COTO_MAX_QTY_PER_ITEM, Math.max(1, qtyRaw)) : 1;
  return {
    name: String(item?.product_name || item?.requested_name || skuId || "Producto").trim(),
    skuId,
    prodId,
    quantity: qtyNum,
  };
}

/**
 * Open an authenticated Oracle ATG session on Coto Digital using COTO_USER / COTO_PASS.
 * Never logs or returns raw credentials or session cookies.
 */
async function openCotoSession({ baseDir = DEFAULT_BASE_DIR } = {}) {
  const { user, pass } = loadCotoCredentials(baseDir);
  if (!user || !pass) {
    const err = new Error(
      "Faltan COTO_USER y/o COTO_PASS en el archivo .env de la carpeta del proyecto."
    );
    err.code = "COTO_CREDENTIALS_MISSING";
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
  const initRes = await cotoRequest(jar, "/rest/model/atg/actors/cProfileActor/init", { dynSessConf });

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

  return { jar, dynSessConf, profileInit: initRes.json || {} };
}

function sanitizeCotoAddress(addr = {}, defaultId = null) {
  const id = String(addr.ID || addr.id || addr.addressId || "").trim();
  const branchRaw = String(addr.IDSUCURSAL || addr.idSucursal || "").trim();
  const branchId = branchRaw && /^\d+$/.test(branchRaw) ? branchRaw.padStart(3, "0") : branchRaw;
  return {
    id,
    nickname: String(addr.NICKNAME || "").trim() || null,
    locality: String(addr.DSLOCALIDAD || "").trim() || null,
    partido: String(addr.DSPARTIDO || "").trim() || null,
    province: String(addr.DSPROVINCIA || "").trim() || null,
    postal_code: String(addr.CPA || "").trim() || null,
    branch_id: branchId || null,
    branch_text: String(addr.TEXTO_SUCURSAL || "").trim() || null,
    cd_coverage: Boolean(addr.COBERTURACD),
    delivery_hours: String(addr.HORARIOS_ENTREGA || "").trim() || null,
    selected: Boolean(addr.DIRECCION_SELECCIONADA) || (defaultId ? String(defaultId) === id : false),
  };
}

function parseCotoCartPayload(payload = {}) {
  const output = payload?.output || {};
  const rawItems = output?.productoItems || {};
  const items = [];
  if (rawItems && typeof rawItems === "object") {
    for (const val of Object.values(rawItems)) {
      const ci = val?.commerceItem || {};
      const prod = val?.producto || {};
      const catRef = ci?.auxiliaryData?.catalogRef || {};
      const priceInfo = ci?.priceInfo || {};
      const qty = Number(ci?.quantity || 0);
      const amount = Number(priceInfo?.amount || 0);
      const listPrice = Number(priceInfo?.listPrice || 0);
      items.push({
        commerce_item_id: String(ci?.id || ""),
        product_id: String(ci?.productId || ""),
        sku_id: String(catRef?.repositoryId || ""),
        name: String(ci?.productDisplayName || prod?.descripcionLarga || "Producto").trim(),
        quantity: qty,
        unit_price: qty > 0 && amount > 0 ? Number((amount / qty).toFixed(2)) : listPrice,
        list_price: listPrice,
        amount,
        group: String(prod?.tipoGrupo?.descripcion || "").trim() || null,
        pickup_branch_id: prod?.tipoGrupo?.sucursalPickUp || val?.sucursalPickup || null,
        weighable: Boolean(prod?.unidad?.esPesable),
      });
    }
  }
  const selAddr = output?.domicilioSeleccionado
    ? sanitizeCotoAddress(output.domicilioSeleccionado)
    : null;

  return {
    ok: String(payload?.codigoError ?? output?.codigoError ?? "0") === "0",
    cart_id: String(output?.id || ""),
    state: String(output?.estado || ""),
    total_items: Number(output?.totalCarro ?? items.length),
    total_amount: Number(output?.montoTotal ?? 0),
    selected_address: selAddr,
    items,
    cart_url: COTO_CART_URL,
  };
}

function parseCotoGrillaGroup(groupObj) {
  if (!groupObj || typeof groupObj !== "object" || groupObj.mostrar === false) return null;
  const cabeceras = Array.isArray(groupObj.cabeceras) ? groupObj.cabeceras : [];
  let availableCount = 0;
  const days = cabeceras.map((cab) => {
    const bandas = Array.isArray(cab?.bandas) ? cab.bandas : [];
    const parsedBands = bandas.map((b) => {
      const rawQuota = String(b?.cupo ?? "").trim();
      const numQuota = /^\d+$/.test(rawQuota) ? Number(rawQuota) : 0;
      const available = rawQuota !== "" && rawQuota.toUpperCase() !== "X" && numQuota > 0;
      if (available) availableCount += 1;
      return {
        band: String(b?.banda || "").trim(),
        quota: available ? numQuota : 0,
        raw_quota: rawQuota,
        available,
        low_quota_warning: Boolean(b?.advertenciaCupos) && available,
      };
    });
    return {
      day: String(cab?.cabecera || "").trim(),
      available_bands: parsedBands.filter((x) => x.available).length,
      bands: parsedBands,
    };
  });

  return {
    title: String(groupObj.titulo || "Entrega").trim(),
    group_id: groupObj.idTipoGrupo ?? null,
    available_slots_count: availableCount,
    days,
  };
}

/**
 * Authenticate on Coto Digital using COTO_USER / COTO_PASS from .env and
 * populate the authenticated account's server-side Oracle ATG cart.
 */
export async function syncCotoCart({ items = [], clearFirst = false, baseDir = DEFAULT_BASE_DIR } = {}) {
  const normalized = (Array.isArray(items) ? items : [])
    .map(normalizeCotoItem)
    .filter((it) => it.skuId && it.prodId);

  if (normalized.length === 0) {
    const err = new Error("No hay ítems válidos con SKU/Product ID de Coto para cargar.");
    err.code = "COTO_NO_ITEMS";
    err.statusCode = 400;
    throw err;
  }

  if (normalized.length > COTO_MAX_ITEMS_PER_SYNC) {
    const err = new Error(`Máximo ${COTO_MAX_ITEMS_PER_SYNC} productos por carga al carrito de Coto.`);
    err.code = "COTO_TOO_MANY_ITEMS";
    err.statusCode = 400;
    throw err;
  }

  const { jar, dynSessConf } = await openCotoSession({ baseDir });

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

/**
 * Read current authenticated Coto Digital cart items and totals.
 */
export async function getCotoCart({ baseDir = DEFAULT_BASE_DIR } = {}) {
  const { jar, dynSessConf } = await openCotoSession({ baseDir });
  const cartRes = await cotoRequest(
    jar,
    "/rest/model/atg/actors/cCarritoActor/getCarrito?grp=0",
    { dynSessConf }
  );
  if (!cartRes.ok || !cartRes.json) {
    throw new Error(`Error consultando carrito de Coto (HTTP ${cartRes.status}).`);
  }
  return parseCotoCartPayload(cartRes.json);
}

/**
 * Clear all items from the authenticated Coto Digital cart.
 */
export async function clearCotoCart({ baseDir = DEFAULT_BASE_DIR } = {}) {
  const { jar, dynSessConf } = await openCotoSession({ baseDir });
  const clearRes = await cotoRequest(
    jar,
    "/rest/model/atg/actors/cCarritoActor/limpiarCarrito",
    {
      method: "POST",
      dynSessConf,
      body: {},
    }
  );
  const cartRes = await cotoRequest(
    jar,
    "/rest/model/atg/actors/cCarritoActor/getCarrito?grp=0",
    { dynSessConf }
  );
  return {
    ok: clearRes.ok && String(clearRes.json?.codigoError ?? "0") === "0",
    cart: parseCotoCartPayload(cartRes.json || {}),
  };
}

/**
 * Inspect delivery addresses, assigned Coto branch, and live delivery time-slot grid (getGrillaCupos).
 */
export async function getCotoDeliverySlots({ addressId = null, baseDir = DEFAULT_BASE_DIR } = {}) {
  const { jar, dynSessConf } = await openCotoSession({ baseDir });
  const addrRes = await cotoRequest(
    jar,
    "/rest/model/atg/actors/cProfileActor/getDireccionesEntrega",
    { dynSessConf }
  );
  if (!addrRes.ok || !addrRes.json) {
    throw new Error(`Error consultando domicilios de Coto (HTTP ${addrRes.status}).`);
  }

  const defaultId = addrRes.json?.defaultShippingAddressId || null;
  const rawAddresses = Array.isArray(addrRes.json?.domicilios) ? addrRes.json.domicilios : [];
  const addresses = rawAddresses.map((a) => sanitizeCotoAddress(a, defaultId));
  const targetAddressId =
    addressId ||
    defaultId ||
    addresses.find((a) => a.selected)?.id ||
    addresses[0]?.id ||
    null;

  let almacenSlots = null;
  let cdSlots = null;
  if (targetAddressId) {
    const slotsRes = await cotoRequest(
      jar,
      `/rest/model/atg/actors/cvActor/getGrillaCupos?idDomicilio=${encodeURIComponent(String(targetAddressId))}`,
      { dynSessConf }
    );
    if (slotsRes.ok && slotsRes.json) {
      almacenSlots = parseCotoGrillaGroup(slotsRes.json.resultAlmacen);
      cdSlots = parseCotoGrillaGroup(slotsRes.json.resultCD);
    }
  }

  const activeAddress = addresses.find((a) => a.id === String(targetAddressId)) || addresses[0] || null;
  return {
    ok: true,
    pickup_enabled: Boolean(addrRes.json?.habilitadoPickUp),
    default_address_id: defaultId ? String(defaultId) : null,
    selected_address_id: targetAddressId ? String(targetAddressId) : null,
    active_address: activeAddress,
    addresses,
    almacen_slots: almacenSlots,
    cd_slots: cdSlots,
  };
}

/**
 * List Coto Digital Pickup branches, optionally filtered by locality/name/id.
 */
export async function listCotoPickupBranches({ query = "", limit = 30, baseDir = DEFAULT_BASE_DIR } = {}) {
  const { jar, dynSessConf } = await openCotoSession({ baseDir });
  const pickRes = await cotoRequest(
    jar,
    "/rest/model/atg/actors/cCarritoActor/getSucursalesPickUp",
    { dynSessConf }
  );
  if (!pickRes.ok || !pickRes.json) {
    throw new Error(`Error consultando sucursales Pickup de Coto (HTTP ${pickRes.status}).`);
  }

  const rawList = Array.isArray(pickRes.json?.sucursalesPickUp) ? pickRes.json.sucursalesPickUp : [];
  const normQ = String(query || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();

  const branches = rawList
    .map((b) => ({
      id_suc: String(b?.idSuc ?? "").trim(),
      branch_code: /^\d+$/.test(String(b?.idSuc ?? "")) ? String(b.idSuc).padStart(3, "0") : String(b?.idSuc ?? ""),
      name: String(b?.nombre || "").trim(),
      format: String(b?.fmt || "").trim(),
      address: String(b?.direccion || "").trim(),
      locality: String(b?.localidad || "").trim(),
      delivery_hours: String(b?.horariosEntrega || "").trim(),
      pickup_sunday: Boolean(b?.pickupSunday),
    }))
    .filter((b) => {
      if (!normQ) return true;
      const blob = `${b.id_suc} ${b.branch_code} ${b.name} ${b.locality} ${b.address}`
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase();
      return blob.includes(normQ);
    });

  return {
    ok: String(pickRes.json?.codigoError ?? "0") === "0",
    total_branches: rawList.length,
    matched_count: branches.length,
    branches: branches.slice(0, Math.max(1, limit)),
  };
}

/**
 * Select a Coto Pickup branch for the current authenticated account session.
 */
export async function setCotoPickupBranch({ branchId, baseDir = DEFAULT_BASE_DIR } = {}) {
  const cleanId = String(branchId || "").trim();
  if (!cleanId) {
    const err = new Error("Indicá un idSucursal válido para Pickup de Coto.");
    err.code = "COTO_INVALID_BRANCH";
    err.statusCode = 400;
    throw err;
  }
  const { jar, dynSessConf } = await openCotoSession({ baseDir });
  const setRes = await cotoRequest(
    jar,
    "/rest/model/atg/actors/cProfileActor/agregarSucursalParaPickUp",
    {
      method: "POST",
      dynSessConf,
      body: { idSucursal: cleanId },
    }
  );
  return {
    ok: setRes.ok && String(setRes.json?.codigoError ?? "0") === "0",
    branch_id: cleanId,
    message: setRes.json?.mensajeError || null,
  };
}

/**
 * Run Coto Digital's pre-checkout validation and return cart readiness.
 */
export async function validateCotoPreCheckout({ baseDir = DEFAULT_BASE_DIR } = {}) {
  const { jar, dynSessConf } = await openCotoSession({ baseDir });
  const [valRes, cartRes] = await Promise.all([
    cotoRequest(jar, "/rest/model/atg/actors/cvActor/validarCarritoPreCheckout", { dynSessConf }),
    cotoRequest(jar, "/rest/model/atg/actors/cCarritoActor/getCarrito?grp=0", { dynSessConf }),
  ]);
  const code = valRes.json?.codigoError;
  const ok = valRes.ok && (code === 0 || code === "0");
  return {
    ok,
    codigo_error: code ?? null,
    message: String(valRes.json?.mensajeError || (ok ? "Validaciones del carrito OK" : "Error de validación")),
    minimum_gift_amount: Number(valRes.json?.montoMinimoRegalo || 0),
    cart: parseCotoCartPayload(cartRes.json || {}),
  };
}
