#!/usr/bin/env node
/**
 * Servidor Web local (Node.js v20+, 0 dependencias externas) para visualizar
 * comparativas multi-supermercado, descuentos por producto, promos de tarjetas
 * de fidelidad/bancarias y confirmar la lista con redirección al carrito armado.
 */

import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  ALL_STORES,
  getActiveStores,
  BASE_DIR,
  CART_REDIRECT_SUPPORT,
  CONFIRMED_CART_PATH,
  LATEST_COMP_PATH,
  LISTA_ACTUAL_PATH,
  SEARCHABLE_STORES,
  STORE_NAMES,
  buildVtexCartBatches,
  buildVtexCartUrl,
  compareShoppingList,
  ensureBootstrapContext,
  loadCatalog,
  loadMediosPago,
  loadProfileWithOnboarding,
  saveMediosPago,
} from "./super_cli.mjs";
import { SECTION_IDS, applySectionUpdate, markSection, onboardingStatus, summarizeSection } from "./utils/onboarding.mjs";
import { atomicWriteJson } from "./utils/atomic_writer.mjs";
import {
  COTO_CART_URL,
  getCotoCart,
  getCotoDeliverySlots,
  hasCotoCredentials,
  listCotoPickupBranches,
  setCotoPickupBranch,
  syncCotoCart,
  validateCotoPreCheckout,
} from "./coto_cart.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WEB_DIR = path.join(BASE_DIR, "web");

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
};

function readJsonSafe(filePath, fallback = null) {
  if (!fs.existsSync(filePath)) return fallback;
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch {
    return fallback;
  }
}

function readListaActualLines() {
  if (!fs.existsSync(LISTA_ACTUAL_PATH)) return [];
  const lines = fs.readFileSync(LISTA_ACTUAL_PATH, "utf8").split(/\r?\n/);
  const items = [];
  for (const line of lines) {
    const s = line.trim();
    if (!s || s.startsWith("#") || s.startsWith(">")) continue;
    if (/^[-*•\d]/.test(s)) items.push(s.replace(/^[-*•]\s*/, "").trim());
  }
  return items;
}

function buildStoreMeta(mp) {
  const memberships = mp?.owned_memberships || [];
  const meta = {};
  for (const st of SEARCHABLE_STORES) {
    const redirectInfo = CART_REDIRECT_SUPPORT[st] || {
      supported: false,
      mode: "assisted_links",
      baseUrl: "",
      note: "",
    };
    const memb = memberships.find((m) => m.store === st) || null;
    const stPref = mp?.store_channel_preferences?.[st];
    const customNote = stPref?.notes && stPref?.delivery_supported === false ? stPref.notes : redirectInfo.note;
    meta[st] = {
      key: st,
      name: STORE_NAMES[st] || st,
      ...redirectInfo,
      note: customNote,
      membership: memb,
    };
  }
  return meta;
}

export function getFullState() {
  ensureBootstrapContext();
  const comparison = readJsonSafe(LATEST_COMP_PATH, null);
  const mediosPago = loadProfileWithOnboarding();
  const catalog = loadCatalog();
  const confirmedCart = readJsonSafe(CONFIRMED_CART_PATH, null);
  const listaActual = readListaActualLines();

  return {
    comparison,
    medios_pago: mediosPago,
    onboarding: onboardingStatus(mediosPago),
    catalog_items: catalog.items || {},
    confirmed_cart: confirmedCart,
    lista_actual: listaActual,
    store_meta: buildStoreMeta(mediosPago),
    coto_credentials_configured: hasCotoCredentials(BASE_DIR),
    coto_cart_url: COTO_CART_URL,
  };
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(body);
}

const MAX_ITEMS_PER_REQUEST = 100;

const SECURITY_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
};

/**
 * Hosts/Origins permitidos: solo loopback en el puerto real del socket.
 * Bloquea DNS rebinding (Host ajeno) y CSRF desde otros sitios (Origin/Sec-Fetch-Site).
 */
function allowedHostsFor(port) {
  return new Set([`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`]);
}

function allowedOriginsFor(port) {
  return new Set([`http://127.0.0.1:${port}`, `http://localhost:${port}`, `http://[::1]:${port}`]);
}

async function readBodyJson(req, maxBytes = 256 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error("Payload too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        const raw = Buffer.concat(chunks).toString("utf8").trim();
        resolve(raw ? JSON.parse(raw) : {});
      } catch (err) {
        reject(err);
      }
    });
    req.on("error", reject);
  });
}

function parseItemsText(itemsText) {
  return String(itemsText || "")
    .split(/\r?\n|;/)
    .map((s) => s.trim())
    .filter((s) => s && !s.startsWith("#") && !s.startsWith(">"))
    .map((s) => (/^[-*•\d]/.test(s) ? s : `- ${s}`));
}

// Solo los campos que entiende applySectionUpdate, como texto acotado (o booleano para limpiarEjemplos).
const ONBOARDING_DATA_KEYS = [
  "lista", "ciudad", "provincia", "cp", "usa", "presencial", "envio", "sinEnvio", "mayoristas",
  "agregar", "quitar", "personas", "frecuencia", "dias", "marginal", "significativo", "cuenta",
];
export function sanitizeOnboardingData(raw) {
  const data = { source: "web" };
  if (!raw || typeof raw !== "object") return data;
  for (const k of ONBOARDING_DATA_KEYS) {
    const v = raw[k];
    if (v === undefined || v === null) continue;
    if (typeof v !== "string" && typeof v !== "number") continue;
    data[k] = String(v).slice(0, 300);
  }
  if (raw.limpiarEjemplos === true) data.limpiarEjemplos = true;
  return data;
}

export function createWebHandler() {
  const handleRequest = async (req, res) => {
    const port = req.socket?.localPort;
    const hostHeader = String(req.headers.host || "").toLowerCase();
    if (!allowedHostsFor(port).has(hostHeader)) {
      sendJson(res, 403, { ok: false, code: "FORBIDDEN_HOST", error: "Host no permitido." });
      return;
    }

    let urlObj;
    try {
      urlObj = new URL(req.url || "/", "http://127.0.0.1");
    } catch {
      res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Bad request");
      return;
    }
    const pathname = urlObj.pathname;

    if (pathname.startsWith("/api/")) {
      const origin = req.headers.origin;
      if (origin !== undefined && !allowedOriginsFor(port).has(String(origin).toLowerCase())) {
        sendJson(res, 403, { ok: false, code: "FORBIDDEN_ORIGIN", error: "Origen no permitido." });
        return;
      }
      const fetchSite = req.headers["sec-fetch-site"];
      if (fetchSite !== undefined && fetchSite !== "same-origin" && fetchSite !== "none") {
        sendJson(res, 403, { ok: false, code: "FORBIDDEN_ORIGIN", error: "Origen no permitido." });
        return;
      }
    }

    if (req.method !== "GET" && req.method !== "HEAD") {
      const contentType = String(req.headers["content-type"] || "").toLowerCase();
      if (!contentType.startsWith("application/json")) {
        sendJson(res, 415, {
          ok: false,
          code: "UNSUPPORTED_MEDIA_TYPE",
          error: "Content-Type debe ser application/json.",
        });
        return;
      }
    }

    if (req.method === "GET" && pathname === "/api/state") {
      sendJson(res, 200, getFullState());
      return;
    }

    if (req.method === "POST" && pathname === "/api/onboarding") {
      try {
        const body = await readBodyJson(req, 16 * 1024);
        const section = String(body.section || "");
        const action = String(body.action || "set");
        if (!SECTION_IDS.includes(section) || !["set", "confirm", "skip"].includes(action)) {
          sendJson(res, 400, { ok: false, error: "Sección o acción inválida." });
          return;
        }
        const mp = loadProfileWithOnboarding();
        let result = { ok: true, status: action === "skip" ? "skipped" : "confirmed", warnings: [], missing: [] };
        if (action === "set") {
          result = applySectionUpdate(mp, section, sanitizeOnboardingData(body.data));
          if (!result.ok) {
            sendJson(res, 400, { ok: false, error: "Completá al menos un dato de esta sección." });
            return;
          }
        } else {
          markSection(mp, section, action === "skip" ? "skipped" : "confirmed", { source: "web" });
        }
        saveMediosPago(mp);
        sendJson(res, 200, { ok: true, result: { ...result, summary: summarizeSection(section, mp) }, state: getFullState() });
      } catch (err) {
        if (err instanceof SyntaxError) {
          sendJson(res, 400, { ok: false, error: "JSON inválido." });
        } else if (/payload too large/i.test(String(err?.message))) {
          sendJson(res, 413, { ok: false, error: "Pedido demasiado grande." });
        } else if (err?.code === "INVALID_PROFILE_JSON") {
          // El usuario necesita saber qué archivo corregir; el mensaje no incluye contenido del perfil.
          sendJson(res, 500, { ok: false, error: String(err.message) });
        } else {
          console.error(err);
          sendJson(res, 500, { ok: false, error: "Error interno al guardar el perfil." });
        }
      }
      return;
    }

    if (req.method === "POST" && pathname === "/api/compare") {
      try {
        const body = await readBodyJson(req);
        const rawItems = parseItemsText(body.itemsText);
        if (rawItems.length === 0) {
          sendJson(res, 400, { ok: false, error: "Ingresá al menos un producto para comparar." });
          return;
        }
        if (rawItems.length > MAX_ITEMS_PER_REQUEST) {
          sendJson(res, 400, { ok: false, error: `Máximo ${MAX_ITEMS_PER_REQUEST} productos por comparación.` });
          return;
        }
        const stores = Array.isArray(body.stores) && body.stores.length > 0
          ? body.stores.filter((s) => SEARCHABLE_STORES.includes(s))
          : getActiveStores(loadMediosPago());

        if (body.saveToListaActual !== false) {
          const nowUtc = new Date().toISOString().replace(/\.\d{3}Z$/, " UTC").replace("T", " ");
          const cleanLines = rawItems.map((it) => `- ${it.replace(/^[-*•]\s*/, "")}`);
          const content = `# Lista de Compras Actual\n\n> Actualizada: ${nowUtc}\n\n${cleanLines.join("\n")}\n`;
          fs.writeFileSync(LISTA_ACTUAL_PATH, content, "utf8");
        }

        await compareShoppingList(rawItems, stores, true);
        sendJson(res, 200, { ok: true, state: getFullState() });
      } catch (err) {
        sendJson(res, 500, { ok: false, error: String(err.message || err) });
      }
      return;
    }

    if (req.method === "POST" && pathname === "/api/confirm") {
      try {
        const body = await readBodyJson(req);
        const itemsByStore = body.itemsByStore || {};
        const confirmedStores = {};

        for (const [storeKey, storePayload] of Object.entries(itemsByStore)) {
          const items = Array.isArray(storePayload?.items) ? storePayload.items : [];
          if (items.length === 0) continue;
          const redirectMeta = CART_REDIRECT_SUPPORT[storeKey] || {
            supported: false,
            mode: "assisted_links",
            baseUrl: "",
            note: "",
          };
          const cartUrl = buildVtexCartUrl(storeKey, items);
          const cartBatches = buildVtexCartBatches(storeKey, items);
          confirmedStores[storeKey] = {
            ...storePayload,
            store_key: storeKey,
            store_name: STORE_NAMES[storeKey] || storeKey,
            redirect_supported: Boolean(cartUrl),
            redirect_mode: redirectMeta.mode,
            redirect_note: redirectMeta.note,
            base_url: redirectMeta.baseUrl,
            cart_url: cartUrl,
            cart_batches: cartBatches,
          };
        }

        const confirmed = {
          confirmed_at_utc: new Date().toISOString().replace(/\.\d{3}Z$/, " UTC").replace("T", " "),
          strategy: body.strategy || "custom",
          strategy_label: body.strategyLabel || "Lista Confirmada",
          day_key: body.dayKey || "hoy",
          shipping_mode: body.shippingMode || "delivery",
          totals: body.totalsSummary || {},
          stores: confirmedStores,
        };

        atomicWriteJson(CONFIRMED_CART_PATH, confirmed);
        sendJson(res, 200, { ok: true, confirmed_cart: confirmed });
      } catch (err) {
        sendJson(res, 500, { ok: false, error: String(err.message || err) });
      }
      return;
    }

    if (req.method === "POST" && pathname === "/api/coto/sync-cart") {
      try {
        const body = await readBodyJson(req);
        const items = Array.isArray(body.items) ? body.items : [];
        if (items.length > MAX_ITEMS_PER_REQUEST) {
          sendJson(res, 400, {
            ok: false,
            code: "COTO_TOO_MANY_ITEMS",
            error: `Máximo ${MAX_ITEMS_PER_REQUEST} productos por carga al carrito de Coto.`,
          });
          return;
        }
        const result = await syncCotoCart({
          items,
          clearFirst: Boolean(body.clearFirst),
          baseDir: BASE_DIR,
        });
        sendJson(res, 200, result);
      } catch (err) {
        const statusCode = Number.isInteger(err?.statusCode) ? err.statusCode : 500;
        sendJson(res, statusCode, {
          ok: false,
          code: err?.code || "COTO_SYNC_ERROR",
          error: String(err?.message || err),
        });
      }
      return;
    }

    if (req.method === "GET" && pathname === "/api/coto/cart") {
      try {
        const result = await getCotoCart({ baseDir: BASE_DIR });
        sendJson(res, 200, result);
      } catch (err) {
        const statusCode = Number.isInteger(err?.statusCode) ? err.statusCode : 500;
        sendJson(res, statusCode, {
          ok: false,
          code: err?.code || "COTO_CART_ERROR",
          error: String(err?.message || err),
        });
      }
      return;
    }

    if (req.method === "GET" && pathname === "/api/coto/slots") {
      try {
        const addressId = urlObj.searchParams.get("addressId") || null;
        const result = await getCotoDeliverySlots({ addressId, baseDir: BASE_DIR });
        sendJson(res, 200, result);
      } catch (err) {
        const statusCode = Number.isInteger(err?.statusCode) ? err.statusCode : 500;
        sendJson(res, statusCode, {
          ok: false,
          code: err?.code || "COTO_SLOTS_ERROR",
          error: String(err?.message || err),
        });
      }
      return;
    }

    if (req.method === "GET" && pathname === "/api/coto/pickup") {
      try {
        const query = urlObj.searchParams.get("q") || "";
        const limit = parseInt(urlObj.searchParams.get("limit") || "25", 10) || 25;
        const result = await listCotoPickupBranches({ query, limit, baseDir: BASE_DIR });
        sendJson(res, 200, result);
      } catch (err) {
        const statusCode = Number.isInteger(err?.statusCode) ? err.statusCode : 500;
        sendJson(res, statusCode, {
          ok: false,
          code: err?.code || "COTO_PICKUP_ERROR",
          error: String(err?.message || err),
        });
      }
      return;
    }

    if (req.method === "POST" && pathname === "/api/coto/set-pickup") {
      try {
        const body = await readBodyJson(req);
        const result = await setCotoPickupBranch({ branchId: body.branchId, baseDir: BASE_DIR });
        sendJson(res, 200, result);
      } catch (err) {
        const statusCode = Number.isInteger(err?.statusCode) ? err.statusCode : 500;
        sendJson(res, statusCode, {
          ok: false,
          code: err?.code || "COTO_SET_PICKUP_ERROR",
          error: String(err?.message || err),
        });
      }
      return;
    }

    if (req.method === "POST" && pathname === "/api/coto/validate") {
      try {
        const result = await validateCotoPreCheckout({ baseDir: BASE_DIR });
        sendJson(res, 200, result);
      } catch (err) {
        const statusCode = Number.isInteger(err?.statusCode) ? err.statusCode : 500;
        sendJson(res, statusCode, {
          ok: false,
          code: err?.code || "COTO_VALIDATE_ERROR",
          error: String(err?.message || err),
        });
      }
      return;
    }

    if (req.method === "POST" && pathname === "/api/dia/check-stock") {
      try {
        const body = await readBodyJson(req);
        const items = Array.isArray(body.items) ? body.items : [];
        if (items.length > MAX_ITEMS_PER_REQUEST) {
          sendJson(res, 400, { ok: false, error: `Máximo ${MAX_ITEMS_PER_REQUEST} productos por verificación de stock.` });
          return;
        }
        const mp = loadMediosPago();
        const diaPref = mp?.store_channel_preferences?.dia || {};
        const seller = String(diaPref.vtex_seller || "1");
        const postalCode = String(diaPref.postal_code || mp?.location?.postal_code || "").trim();
        if (!postalCode) {
          sendJson(res, 400, {
            ok: false,
            error: "Configurá tu ubicación: node scripts/super_cli.mjs onboarding set ubicacion --cp <CP>",
          });
          return;
        }
        const geoCoordinates = Array.isArray(diaPref.geo_coordinates) ? diaPref.geo_coordinates : undefined;
        const branchName = String(diaPref.branch_name || mp?.location?.dia_branch_name || mp?.location?.city || "Día Online");

        if (items.length === 0) {
          sendJson(res, 200, {
            ok: true,
            branch_name: branchName,
            seller,
            checked_at: new Date().toISOString(),
            results: [],
            summary: { ok_count: 0, partial_count: 0, out_count: 0 },
          });
          return;
        }

        const simResp = await fetch(
          "https://diaonline.supermercadosdia.com.ar/api/checkout/pub/orderForms/simulation?sc=1",
          {
            method: "POST",
            headers: {
              "User-Agent":
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36",
              "Content-Type": "application/json",
              Accept: "application/json",
            },
            signal: AbortSignal.timeout(10000),
            body: JSON.stringify({
              items: items.map((it) => ({
                id: String(it.sku || ""),
                quantity: Math.max(1, parseInt(it.qty ?? 1, 10) || 1),
                seller,
              })),
              country: "ARG",
              postalCode,
              ...(geoCoordinates ? { geoCoordinates } : {}),
            }),
          }
        );

        if (!simResp.ok) {
          throw new Error(`Día VTEX HTTP ${simResp.status}`);
        }
        const simJson = await simResp.json();
        const simItems = Array.isArray(simJson?.items) ? simJson.items : [];

        const results = items.map((reqIt, idx) => {
          const skuStr = String(reqIt.sku || "");
          const requestedQty = Math.max(1, parseInt(reqIt.qty ?? 1, 10) || 1);
          const si =
            simItems.find((x) => Number(x?.requestIndex) === idx) ||
            simItems.find((x) => String(x?.id || "") === skuStr) ||
            null;
          const avail = si?.availability || "withoutStock";
          const availableQty = avail === "available" ? Math.max(0, Number(si?.quantity || 0)) : 0;
          const status =
            availableQty >= requestedQty
              ? "ok"
              : availableQty > 0
                ? "partial"
                : "out";
          const unitPrice = si
            ? Number(((si.priceDefinition?.calculatedSellingPrice || si.sellingPrice || si.price || 0) / 100).toFixed(2))
            : null;
          return {
            row_idx: reqIt.row_idx,
            sku: skuStr,
            product_name: reqIt.product_name || "",
            requested_qty: requestedQty,
            available_qty: availableQty,
            availability: avail,
            status,
            unit_price: unitPrice,
          };
        });

        const summary = {
          ok_count: results.filter((r) => r.status === "ok").length,
          partial_count: results.filter((r) => r.status === "partial").length,
          out_count: results.filter((r) => r.status === "out").length,
        };

        sendJson(res, 200, {
          ok: true,
          branch_name: branchName,
          seller,
          checked_at: new Date().toISOString(),
          results,
          summary,
        });
      } catch (err) {
        sendJson(res, 500, { ok: false, error: String(err.message || err) });
      }
      return;
    }

    if (req.method === "GET") {
      const safePath = pathname === "/" ? "/index.html" : pathname;
      const resolved = path.resolve(WEB_DIR, `.${safePath}`);
      if (!resolved.startsWith(WEB_DIR + path.sep) && resolved !== path.join(WEB_DIR, "index.html")) {
        res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("Forbidden");
        return;
      }
      if (fs.existsSync(resolved) && fs.statSync(resolved).isFile()) {
        const ext = path.extname(resolved).toLowerCase();
        res.writeHead(200, {
          "Content-Type": MIME_TYPES[ext] || "application/octet-stream",
          "Cache-Control": "no-store",
        });
        fs.createReadStream(resolved).pipe(res);
        return;
      }
    }

    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Not found");
  };

  return async (req, res) => {
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) res.setHeader(name, value);
    try {
      await handleRequest(req, res);
    } catch (err) {
      console.error(`[web] Error interno: ${err?.message || err}`);
      if (!res.headersSent) {
        sendJson(res, 500, { ok: false, error: "Error interno" });
      } else {
        res.destroy();
      }
    }
  };
}

export async function startWebServer({ port = 3456, host = "127.0.0.1" } = {}) {
  const server = http.createServer(createWebHandler());
  return new Promise((resolve, reject) => {
    server.on("error", (err) => {
      if (err.code === "EADDRINUSE") {
        console.log(`ℹ️ El servidor web ya está corriendo en http://${host}:${port}`);
        resolve(null);
        return;
      }
      reject(err);
    });
    server.listen(port, host, () => {
      console.log(`🌐 Changuito AI Web activo en http://${host}:${port}`);
      resolve(server);
    });
  });
}

const isMainModule = (() => {
  try {
    return !!process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(path.resolve(process.argv[1]))).href;
  } catch {
    return false;
  }
})();

if (isMainModule) {
  const portArgIdx = process.argv.indexOf("--port");
  const port = portArgIdx !== -1 && process.argv[portArgIdx + 1]
    ? parseInt(process.argv[portArgIdx + 1], 10)
    : parseInt(process.env.PORT || "3456", 10);
  startWebServer({ port }).catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
