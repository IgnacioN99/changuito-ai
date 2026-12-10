#!/usr/bin/env node
/**
 * Motor en Node.js (v20+, 0 dependencias externas) de búsqueda, normalización por EAN-13/medida,
 * aprendizaje de preferencias y optimización combinatoria teórica (Góndola vs Neto con Reintegro)
 * para los 5 supermercados de Argentina:
 * - Coto Digital (https://www.cotodigital.com.ar)
 * - Carrefour (https://www.carrefour.com.ar)
 * - Día Online (https://diaonline.supermercadosdia.com.ar)
 * - MásOnline (https://www.masonline.com.ar)
 * - Disco (https://www.disco.com.ar)
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { atomicAppendJsonl, atomicWriteJson } from "./utils/atomic_writer.mjs";
import { activeLessons, addLesson, ensureInsightsSeed, pruneLesson, selectLessonsForBrief } from "./utils/lessons.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const BASE_DIR = path.resolve(__dirname, "..");
export const CONTEXT_DIR = path.join(BASE_DIR, "context");
export const LOGS_DIR = path.join(BASE_DIR, "logs");
export const CATALOG_PATH = path.join(CONTEXT_DIR, "catalogo_canonico.json");
export const MEDIOS_PAGO_PATH = path.join(CONTEXT_DIR, "medios_pago.json");
export const PREFERENCIAS_PATH = path.join(CONTEXT_DIR, "preferencias.md");
export const SNAPSHOTS_PATH = path.join(LOGS_DIR, "price_snapshots.jsonl");
export const PURCHASE_HISTORY_PATH = path.join(LOGS_DIR, "purchase_history.jsonl");
export const CONSUMPTION_PROFILES_PATH = path.join(LOGS_DIR, "consumption_profiles.json");
export const LATEST_COMP_PATH = path.join(LOGS_DIR, "latest_comparison.json");
export const PRIMED_BRIEF_PATH = path.join(LOGS_DIR, "primed_brief.json");
export const QUOTED_LISTS_PATH = path.join(LOGS_DIR, "quoted_lists_history.jsonl");
export const CONFIRMED_CART_PATH = path.join(LOGS_DIR, "confirmed_cart.json");
export const LISTA_ACTUAL_PATH = path.join(CONTEXT_DIR, "lista_actual.md");

export function ensureBootstrapContext() {
  fs.mkdirSync(CONTEXT_DIR, { recursive: true });
  fs.mkdirSync(LOGS_DIR, { recursive: true });
  const pairs = [
    [path.join(CONTEXT_DIR, "medios_pago.example.json"), MEDIOS_PAGO_PATH],
    [path.join(CONTEXT_DIR, "preferencias.example.md"), PREFERENCIAS_PATH],
    [path.join(CONTEXT_DIR, "lista_actual.example.md"), LISTA_ACTUAL_PATH],
  ];
  const created = [];
  for (const [src, dst] of pairs) {
    if (!fs.existsSync(dst) && fs.existsSync(src)) {
      fs.copyFileSync(src, dst);
      created.push(path.relative(BASE_DIR, dst));
    }
  }
  ensureInsightsSeed();
  return created;
}

const HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36",
  Accept: "application/json, text/plain, */*",
};

export const VTEX_STORES = {
  carrefour: { name: "Carrefour", baseUrl: "https://www.carrefour.com.ar" },
  dia: { name: "Día Online", baseUrl: "https://diaonline.supermercadosdia.com.ar" },
  masonline: { name: "MásOnline", baseUrl: "https://www.masonline.com.ar" },
  disco: { name: "Disco", baseUrl: "https://www.disco.com.ar" },
};

export const CART_REDIRECT_SUPPORT = {
  carrefour: {
    supported: true,
    mode: "vtex_permalink",
    baseUrl: "https://www.carrefour.com.ar",
    note: "Redirige directo al carrito de Carrefour con todos los SKUs y cantidades cargados (sin login previo).",
  },
  dia: {
    supported: true,
    mode: "vtex_permalink",
    baseUrl: "https://diaonline.supermercadosdia.com.ar",
    note: "Redirige directo al carrito de Día Online con los SKUs y la sucursal/seller configurados en tu zona (retiro en tienda o envío).",
  },
  masonline: {
    supported: true,
    mode: "vtex_permalink",
    baseUrl: "https://www.masonline.com.ar",
    note: "Redirige directo al carrito de MásOnline con todos los SKUs y cantidades cargados (sin login previo).",
  },
  disco: {
    supported: false,
    mode: "assisted_links",
    baseUrl: "https://www.disco.com.ar",
    note: "Disco (VTEX IO) deshabilitó /checkout/cart/add sin selección previa de sucursal/sesión. Usá los links directos por producto.",
  },
  coto: {
    supported: false,
    mode: "assisted_links",
    baseUrl: "https://www.cotodigital.com.ar",
    note: "Coto Digital soporta carga server-side 1-clic configurando COTO_USER y COTO_PASS en .env, o links asistidos por producto.",
  },
  vital: {
    supported: false,
    mode: "assisted_links",
    baseUrl: "https://tiendaonline.vital.com.ar",
    note: "Tienda Online Mayorista Vital cotiza precio unitario por bulto cerrado (ver UxB en cada producto) y requiere cuenta Vital para comprar online.",
  },
};

/**
 * Construye el permalink multi-SKU de VTEX (/checkout/cart/add) para las tiendas compatibles.
 * Agrupa cantidades si un mismo SKU + seller aparece repetido.
 */
export function buildVtexCartUrl(storeKey, items) {
  const meta = CART_REDIRECT_SUPPORT[storeKey];
  if (!meta?.supported || !Array.isArray(items) || items.length === 0) return null;

  const merged = new Map();
  for (const it of items) {
    const sku = String(it?.sku || "").trim();
    const qty = Math.max(1, parseInt(it?.qty ?? 1, 10) || 1);
    const seller = String(it?.seller_id || "1").trim() || "1";
    if (!sku) continue;
    const k = `${sku}::${seller}`;
    merged.set(k, (merged.get(k) || 0) + qty);
  }
  if (merged.size === 0) return null;

  const params = [];
  for (const [k, qty] of merged.entries()) {
    const [sku, seller] = k.split("::");
    params.push(`sku=${encodeURIComponent(sku)}&qty=${qty}&seller=${encodeURIComponent(seller)}`);
  }
  return `${meta.baseUrl}/checkout/cart/add?${params.join("&")}&sc=1`;
}

/**
 * Construye lotes de carga VTEX agrupados por cantidad cuando la tienda (Carrefour)
 * reordena parámetros repetidos en el CDN/proxy y cruzaría cantidades distintas.
 */
export function buildVtexCartBatches(storeKey, items) {
  const meta = CART_REDIRECT_SUPPORT[storeKey];
  if (!meta?.supported || !Array.isArray(items) || items.length === 0) return [];

  const merged = new Map();
  for (const it of items) {
    const sku = String(it?.sku || "").trim();
    const qty = Math.max(1, parseInt(it?.qty ?? 1, 10) || 1);
    const seller = String(it?.seller_id || "1").trim() || "1";
    if (!sku) continue;
    const k = `${sku}::${seller}`;
    const prev = merged.get(k);
    merged.set(k, {
      sku,
      seller_id: seller,
      qty: (prev?.qty || 0) + qty,
      product_name: it?.product_name || it?.requested_name || sku,
    });
  }
  if (merged.size === 0) return [];

  const allMerged = Array.from(merged.values());
  const distinctQtys = [...new Set(allMerged.map((x) => x.qty))].sort((a, b) => a - b);

  // Solo Carrefour requiere separar en lotes cuando hay más de una cantidad distinta
  if (storeKey !== "carrefour" || distinctQtys.length <= 1) {
    return [
      {
        qty: distinctQtys.length === 1 ? distinctQtys[0] : null,
        count: allMerged.length,
        url: buildVtexCartUrl(storeKey, allMerged),
        items: allMerged,
      },
    ];
  }

  return distinctQtys.map((qtyVal) => {
    const groupItems = allMerged.filter((x) => x.qty === qtyVal);
    return {
      qty: qtyVal,
      count: groupItems.length,
      url: buildVtexCartUrl(storeKey, groupItems),
      items: groupItems,
    };
  });
}

export const ALL_STORES = ["coto", "carrefour", "dia", "masonline", "disco"];
export const WHOLESALE_STORES = ["vital"];
export const SEARCHABLE_STORES = [...ALL_STORES, ...WHOLESALE_STORES];
export const STORE_NAMES = {
  coto: "Coto Digital / Sucursal",
  carrefour: "Carrefour",
  dia: "Día",
  masonline: "MásOnline / ChangoMás",
  disco: "Disco",
  vital: "Mayorista Vital",
  nini: "Mayorista Nini",
  maxiconsumo: "Mayorista Maxiconsumo",
};

export function loadMediosPago() {
  ensureBootstrapContext();
  if (fs.existsSync(MEDIOS_PAGO_PATH)) {
    try {
      return JSON.parse(fs.readFileSync(MEDIOS_PAGO_PATH, "utf8"));
    } catch {}
  }
  return {
    owned_payment_methods: [],
    owned_memberships: [],
    excluded_promo_keywords: [],
    theoretical_card_promos: {},
  };
}

export function saveMediosPago(medios) {
  atomicWriteJson(MEDIOS_PAGO_PATH, medios);
}

export function isPromoAllowed(promoText) {
  if (!promoText) return false;
  const mp = loadMediosPago();
  const norm = String(promoText).toLowerCase();
  for (const exc of mp.excluded_promo_keywords || []) {
    if (norm.includes(String(exc).toLowerCase())) return false;
  }
  return true;
}

export function normalizeText(text) {
  if (!text) return "";
  const ascii = String(text)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/(\d),(\d)/g, "$1.$2");
  return ascii.replace(/[^a-z0-9\s.]/g, " ").replace(/\s+/g, " ").trim();
}

export function extractUnitMeasure(name) {
  const norm = normalizeText(name);
  const m = norm.match(
    /(?:^|\s|x)(\d+(?:\.\d+)?)\s*(kg|kilo|kilos|g|gr|grs|gramos|l|lt|lts|litro|litros|ml|cc|cm3)\b/
  );
  if (!m) return [null, null];
  const val = parseFloat(m[1]);
  const unit = m[2];
  if (["kg", "kilo", "kilos"].includes(unit)) return [val, "kg"];
  if (["g", "gr", "grs", "gramos"].includes(unit)) return [val / 1000.0, "kg"];
  if (["l", "lt", "lts", "litro", "litros"].includes(unit)) return [val, "L"];
  if (["ml", "cc", "cm3"].includes(unit)) return [val / 1000.0, "L"];
  return [null, null];
}

export function parseVolumePromo(promoStr, basePrice = 0) {
  if (!promoStr || typeof promoStr !== "string") return null;
  const s = promoStr.toLowerCase();

  // 1. NxM patterns (3x2, 4x3, 2x1, 4x2, etc.)
  const nxmMatch = s.match(/\b(\d+)\s*[xX]\s*(\d+)\b/);
  if (nxmMatch) {
    const buyQty = parseInt(nxmMatch[1], 10);
    const payQty = parseInt(nxmMatch[2], 10);
    if (buyQty > payQty && buyQty <= 12) {
      const discountPct = Number((((buyQty - payQty) / buyQty) * 100).toFixed(1));
      const totalCost = basePrice > 0 ? Number((payQty * basePrice).toFixed(2)) : null;
      const unitAvg = totalCost ? Number((totalCost / buyQty).toFixed(2)) : null;
      return {
        type: "nxm",
        label: `${buyQty}x${payQty}`,
        buy_qty: buyQty,
        pay_qty: payQty,
        discount_pct: discountPct,
        total_cost: totalCost,
        unit_avg_price: unitAvg,
        raw: promoStr,
      };
    }
  }

  // 2. 2da unidad al X% (or 2do al X%)
  const sndMatch = s.match(/(?:2d[ao]|segund[ao]|segunda unidad)\s*(?:al|con)?\s*(\d+)%/i) ||
                   s.match(/(\d+)%\s*(?:en la\s*)?2d[ao]/i);
  if (sndMatch) {
    const pctOff = parseInt(sndMatch[1], 10);
    if (pctOff > 0 && pctOff <= 100) {
      const buyQty = 2;
      const discountPct = Number((pctOff / 2).toFixed(1));
      const factor = 1 + (1 - pctOff / 100);
      const totalCost = basePrice > 0 ? Number((factor * basePrice).toFixed(2)) : null;
      const unitAvg = totalCost ? Number((totalCost / buyQty).toFixed(2)) : null;
      return {
        type: "second_unit_discount",
        label: `2da al ${pctOff}%`,
        buy_qty: buyQty,
        pct_second_unit: pctOff,
        discount_pct: discountPct,
        total_cost: totalCost,
        unit_avg_price: unitAvg,
        raw: promoStr,
      };
    }
  }

  // 3. 3ra unidad al X%
  const trdMatch = s.match(/(?:3r[ao]|tercer[ao]|tercera unidad)\s*(?:al|con)?\s*(\d+)%/i);
  if (trdMatch) {
    const pctOff = parseInt(trdMatch[1], 10);
    if (pctOff > 0 && pctOff <= 100) {
      const buyQty = 3;
      const factor = 2 + (1 - pctOff / 100);
      const discountPct = Number(((pctOff / 3)).toFixed(1));
      const totalCost = basePrice > 0 ? Number((factor * basePrice).toFixed(2)) : null;
      const unitAvg = totalCost ? Number((totalCost / buyQty).toFixed(2)) : null;
      return {
        type: "third_unit_discount",
        label: `3ra al ${pctOff}%`,
        buy_qty: buyQty,
        pct_third_unit: pctOff,
        discount_pct: discountPct,
        total_cost: totalCost,
        unit_avg_price: unitAvg,
        raw: promoStr,
      };
    }
  }

  // 4. Llevando N unidades
  const llevMatch = s.match(/llevando\s*(\d+)\s*(?:o m[aá]s|unidades|u)?/i);
  if (llevMatch) {
    const buyQty = parseInt(llevMatch[1], 10);
    if (buyQty >= 2 && buyQty <= 12) {
      return {
        type: "volume_tier",
        label: `Llevando ${buyQty}+`,
        buy_qty: buyQty,
        raw: promoStr,
      };
    }
  }

  return null;
}

export async function searchVtex(storeKey, { query = "", ean = "", limit = 8 } = {}) {
  const cfg = VTEX_STORES[storeKey];
  const base = cfg.baseUrl;
  const url = ean
    ? `${base}/api/catalog_system/pub/products/search?fq=alternateIds_Ean:${encodeURIComponent(ean)}`
    : `${base}/api/catalog_system/pub/products/search?ft=${encodeURIComponent(query)}&_from=0&_to=${limit - 1}`;

  let data = [];
  try {
    const resp = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(12000) });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    data = await resp.json();
  } catch (err) {
    return [{ store: storeKey, error: String(err.message || err) }];
  }

  const results = [];
  for (const prod of (Array.isArray(data) ? data : []).slice(0, limit)) {
    const item = prod?.items?.[0];
    const seller = item?.sellers?.[0];
    const offer = seller?.commertialOffer;
    if (!item || !seller || !offer) continue;

    const stock = Number(offer.AvailableQuantity || 0);
    const price = Number(offer.Price || 0);
    let listPrice = Number(offer.ListPrice || price);
    if (listPrice > price * 10) listPrice = price;
    if (price <= 0 || stock <= 0) continue;

    const teasers = offer.Teasers || offer.PromotionTeasers || [];
    const promoNames = [];
    for (const t of teasers) {
      const tname = t?.name || t?.["<Name>k__BackingField"];
      if (tname && isPromoAllowed(tname)) promoNames.push(tname);
    }
    if (listPrice > price * 1.01 && promoNames.length === 0) {
      const pct = Math.round((1.0 - price / listPrice) * 100);
      promoNames.push(`${pct}% OFF`);
    }

    const pname = String(prod.productName || item.nameComplete || "").trim();
    const [qtyNorm, unitBase] = extractUnitMeasure(pname);
    const unitPrice = qtyNorm && qtyNorm > 0 ? Number((price / qtyNorm).toFixed(2)) : null;
    const imageUrl = String(item?.images?.[0]?.imageUrl || "").trim();

    results.push({
      store: storeKey,
      store_name: cfg.name,
      name: pname,
      brand: String(prod.brand || "").trim(),
      ean: String(item.ean || "").trim(),
      sku: String(item.itemId || ""),
      seller_id: String(seller.sellerId || "1"),
      price,
      list_price: listPrice,
      unit_price: unitPrice,
      unit_base: unitBase,
      promos: promoNames,
      stock,
      image_url: imageUrl,
      url: prod.link || `${base}/${prod.linkText || ""}/p`,
    });
  }

  // En Carrefour y Día filtramos disponibilidad real por código postal / seller configurado via simulación VTEX:
  if ((storeKey === "carrefour" || storeKey === "dia") && results.length > 0) {
    try {
      const mp = loadMediosPago();
      const storePref = mp?.store_channel_preferences?.[storeKey] || {};
      const postalCode = String(storePref?.postal_code || mp?.location?.postal_code || "").trim();
      const targetSeller = storeKey === "dia" && storePref?.vtex_seller ? String(storePref.vtex_seller) : null;
      if (!postalCode && !targetSeller) {
        return results;
      }
      const simBody = {
        items: results.map((r) => ({
          id: r.sku,
          quantity: 1,
          seller: targetSeller || r.seller_id || "1",
        })),
        country: "ARG",
        ...(postalCode ? { postalCode } : {}),
        ...(Array.isArray(storePref?.geo_coordinates) ? { geoCoordinates: storePref.geo_coordinates } : {}),
      };

      const simResp = await fetch(
        `${base}/api/checkout/pub/orderForms/simulation?sc=1`,
        {
          method: "POST",
          headers: { ...HEADERS, "Content-Type": "application/json" },
          signal: AbortSignal.timeout(8000),
          body: JSON.stringify(simBody),
        }
      );
      if (simResp.ok) {
        const simJson = await simResp.json();
        const simItems = Array.isArray(simJson?.items) ? simJson.items : [];
        if (simItems.length > 0) {
          const simMap = new Map();
          for (const si of simItems) {
            if (si?.id) simMap.set(String(si.id), si);
          }
          const hasMatch = results.some((r) => simMap.has(String(r.sku)));
          if (hasMatch) {
            const filtered = [];
            for (const r of results) {
              const si = simMap.get(String(r.sku));
              if (!si || si.availability !== "available") continue;
              if (storeKey === "dia") {
                const simSellPrice = Number(
                  ((si.priceDefinition?.calculatedSellingPrice || si.sellingPrice || si.price || 0) / 100).toFixed(2)
                );
                const simListPrice = Number(
                  Math.max(simSellPrice, (si.listPrice || si.price || 0) / 100).toFixed(2)
                );
                r.seller_id = String(si.seller || targetSeller || r.seller_id || "1");
                if (storePref?.branch_name) {
                  r.branch_name = storePref.branch_name;
                }
                if (simSellPrice > 0) {
                  r.price = simSellPrice;
                  r.list_price = simListPrice;
                  const [qtyNorm] = extractUnitMeasure(r.name);
                  if (qtyNorm && qtyNorm > 0) {
                    r.unit_price = Number((simSellPrice / qtyNorm).toFixed(2));
                  }
                  const nonPctPromos = (r.promos || []).filter((p) => !/^\d+%\s*OFF$/i.test(p));
                  if (simListPrice > simSellPrice * 1.01) {
                    const pct = Math.round((1.0 - simSellPrice / simListPrice) * 100);
                    nonPctPromos.unshift(`${pct}% OFF`);
                  }
                  r.promos = nonPctPromos;
                }
              }
              filtered.push(r);
            }
            return filtered;
          }
        }
      }
    } catch {
      // Si falla la simulación regional, devolvemos los resultados de catálogo sin romper la búsqueda
    }
  }

  return results;
}

function findCotoRecords(obj) {
  if (!obj || typeof obj !== "object") return null;
  if (Array.isArray(obj)) {
    for (const it of obj) {
      const res = findCotoRecords(it);
      if (res) return res;
    }
    return null;
  }
  if (Array.isArray(obj.records) && obj.records.length > 0) {
    const first = obj.records[0];
    if (first && typeof first === "object" && ("records" in first || "attributes" in first)) {
      return obj.records;
    }
  }
  for (const val of Object.values(obj)) {
    const res = findCotoRecords(val);
    if (res) return res;
  }
  return null;
}

const COTO_CONSTRUCTOR_BASE = "https://ac.cnstrc.com";
const COTO_CONSTRUCTOR_KEY = "key_r6xzz4IAoTWcipni";

function normalizeCotoBranchId(rawBranch) {
  const clean = String(rawBranch || "").trim();
  if (!clean) return "";
  return /^\d+$/.test(clean) ? clean.padStart(3, "0") : clean;
}

export async function searchCotoConstructor({ query = "", ean = "", limit = 8, branchId = "" } = {}) {
  const term = String(ean || query || "").trim();
  if (!term) return [];
  const normBranch = normalizeCotoBranchId(
    branchId || loadMediosPago()?.store_channel_preferences?.coto?.branch_id || ""
  );
  const params = new URLSearchParams({
    key: COTO_CONSTRUCTOR_KEY,
    i: "super-optimizer-cnstrc",
    s: "1",
    c: "ciojs-client-2.54.0",
    num_results_per_page: String(Math.min(50, Math.max(limit, 8))),
  });
  const url = `${COTO_CONSTRUCTOR_BASE}/search/${encodeURIComponent(term)}?${params.toString()}`;
  const resp = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(8000) });
  if (!resp.ok) throw new Error(`Constructor HTTP ${resp.status}`);
  const payload = await resp.json();
  const rawResults = Array.isArray(payload?.response?.results) ? payload.response.results : [];

  const parsed = [];
  for (const item of rawResults) {
    const d = item?.data || {};
    const pean = d.product_main_ean ? String(d.product_main_ean).trim() : "";
    if (ean && pean !== String(ean).trim()) continue;

    const pname = String(d.sku_display_name || d.sku_description || item?.value || "").trim();
    if (!pname) continue;

    const priceEntries = Array.isArray(d.price) ? d.price : [];
    const branchPriceObj =
      (normBranch && priceEntries.find((p) => normalizeCotoBranchId(p?.store) === normBranch)) ||
      priceEntries.find((p) => String(p?.store) === "200") ||
      priceEntries[0] ||
      null;

    const listPrice =
      Number(branchPriceObj?.listPrice || d.product_list_price || branchPriceObj?.formatPrice || 0) || 0;
    let price = listPrice;
    const promos = [];

    for (const disc of Array.isArray(d.discounts) ? d.discounts : []) {
      if (!disc || typeof disc !== "object") continue;
      const txtDesc = String(disc.discountText || disc.takingText || "").trim();
      const comments = String(disc.comments || "").trim();
      if (!isPromoAllowed(`${txtDesc} ${comments}`)) continue;
      const cleanNum = String(disc.discountPrice || "")
        .replace(/[^0-9.,]/g, "")
        .replace(",", ".");
      const pVal = parseFloat(cleanNum);
      if (!Number.isNaN(pVal) && pVal > 0 && pVal < price) {
        price = pVal;
      }
      if (txtDesc) {
        let label = price < listPrice ? `${txtDesc} ($${price.toFixed(2)})` : txtDesc;
        if (comments) label += ` [${comments}]`;
        promos.push(label);
      }
    }

    if (price <= 0) continue;
    const availList = (Array.isArray(d.store_availability) ? d.store_availability : []).map(normalizeCotoBranchId);
    const branchAvailable = normBranch
      ? availList.includes(normBranch) || availList.includes("200")
      : availList.length > 0;

    const [qtyNorm, unitBase] = extractUnitMeasure(pname);
    const unitPrice = qtyNorm && qtyNorm > 0 ? Number((price / qtyNorm).toFixed(2)) : null;
    const prodId = String(d.id || "").trim();
    const skuId = String(d.sku_id || "").trim();
    const rawUrl = String(d.url || "").trim();
    const prodUrl = rawUrl
      ? rawUrl.startsWith("http")
        ? rawUrl
        : `https://www.cotodigital.com.ar/sitios/cdigi/productos/${rawUrl.replace(/^\/+/, "")}`
      : `https://www.cotodigital.com.ar/sitios/cdigi/browse?Ntt=${encodeURIComponent(pname)}`;

    parsed.push({
      store: "coto",
      store_name: "Coto Digital",
      name: pname,
      brand: String(d.product_brand || "").trim(),
      ean: pean,
      sku: skuId || prodId,
      product_id: prodId,
      price,
      list_price: listPrice,
      unit_price: unitPrice,
      unit_base: unitBase,
      promos,
      stock: branchAvailable ? 100 : 0,
      branch_available: branchAvailable,
      available_branches_count: availList.length,
      weighable: Boolean(d.product_weighable),
      image_url: String(d.product_medium_image_url || d.image_url || d.product_large_image_url || "").trim(),
      url: prodUrl,
    });
  }

  return parsed.filter((p) => p.stock > 0).slice(0, limit);
}

export async function searchCoto({ query = "", ean = "", limit = 8 } = {}) {
  const url = ean
    ? `https://www.cotodigital.com.ar/sitios/cdigi/browse?_dyncharset=utf-8&Ntk=product.eanPrincipal&Ntt=${encodeURIComponent(ean)}&format=json`
    : `https://www.cotodigital.com.ar/sitios/cdigi/browse?_dyncharset=utf-8&Ntt=${encodeURIComponent(query)}&format=json`;

  const [endecaOutcome, cnstrcOutcome] = await Promise.allSettled([
    (async () => {
      const resp = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(12000) });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      return resp.json();
    })(),
    searchCotoConstructor({ query, ean, limit: Math.max(limit, 12) }),
  ]);

  const cnstrcList = cnstrcOutcome.status === "fulfilled" ? cnstrcOutcome.value : [];
  const cnstrcBySku = new Map();
  const cnstrcByEan = new Map();
  for (const c of cnstrcList) {
    if (c.sku) cnstrcBySku.set(c.sku, c);
    if (c.product_id) cnstrcBySku.set(c.product_id, c);
    if (c.ean) cnstrcByEan.set(c.ean, c);
  }

  if (endecaOutcome.status === "rejected") {
    if (cnstrcList.length > 0) return cnstrcList.slice(0, limit);
    return [{ store: "coto", error: String(endecaOutcome.reason?.message || endecaOutcome.reason) }];
  }

  const data = endecaOutcome.value;
  const records = findCotoRecords(data) || [];
  const results = [];
  for (const rec of records.slice(0, limit)) {
    const sub = rec?.records?.[0] || rec;
    const attrs = sub?.attributes || rec?.attributes || {};
    const pname = String(attrs["product.displayName"]?.[0] || attrs["sku.displayName"]?.[0] || "").trim();
    if (!pname) continue;

    const brand = String(attrs["product.MARCA"]?.[0] || attrs["product.brand"]?.[0] || "").trim();
    let pean = String(attrs["product.eanPrincipal"]?.[0] || "").trim();
    const prodId = String(attrs["product.repositoryId"]?.[0] || "").trim();
    const skuId = String(attrs["sku.repositoryId"]?.[0] || "").trim();
    const cnMatch = cnstrcBySku.get(skuId) || cnstrcBySku.get(prodId) || (pean ? cnstrcByEan.get(pean) : null);
    if (!pean && cnMatch?.ean) pean = cnMatch.ean;

    const listPrice = parseFloat(attrs["sku.activePrice"]?.[0] || "0") || 0;
    let price = listPrice;
    const promos = [];

    try {
      const rawDesc = attrs["product.dtoDescuentos"]?.[0] || "[]";
      const descuentos = JSON.parse(rawDesc);
      if (Array.isArray(descuentos)) {
        for (const d of descuentos) {
          if (!d || typeof d !== "object") continue;
          const txtDesc = String(d.textoDescuento || "").trim();
          const pDescStr = String(d.precioDesc || "").replace("$", "").replace("c/u", "").trim();
          const comentarios = String(d.comentarios || "").trim();
          if (!isPromoAllowed(`${txtDesc} ${comentarios}`)) continue;
          const pVal = parseFloat(pDescStr);
          if (!Number.isNaN(pVal) && pVal > 0 && pVal < price) {
            price = pVal;
          }
          if (txtDesc) {
            let label = price < listPrice ? `${txtDesc} ($${price.toFixed(2)})` : txtDesc;
            if (comentarios) label += ` [${comentarios}]`;
            promos.push(label);
          }
        }
      }
    } catch {}

    if (price <= 0) continue;
    const [qtyNorm, unitBase] = extractUnitMeasure(pname);
    const unitPrice = qtyNorm && qtyNorm > 0 ? Number((price / qtyNorm).toFixed(2)) : null;
    const recState = (sub?.detailsAction || rec?.detailsAction)?.recordState || "";
    const prodUrl = recState
      ? `https://www.cotodigital.com.ar/sitios/cdigi/productos${recState.replace("?format=json", "")}`
      : `https://www.cotodigital.com.ar/sitios/cdigi/browse?Ntt=${encodeURIComponent(pname)}`;
    const imageUrl = String(
      attrs["product.mediumImage.url"]?.[0] ||
        attrs["product.largeImage.url"]?.[0] ||
        cnMatch?.image_url ||
        ""
    ).trim();

    results.push({
      store: "coto",
      store_name: "Coto Digital",
      name: pname,
      brand: brand || cnMatch?.brand || "",
      ean: pean,
      sku: skuId || prodId,
      product_id: prodId,
      price,
      list_price: listPrice,
      unit_price: unitPrice,
      unit_base: unitBase,
      promos,
      stock: cnMatch && cnMatch.branch_available === false ? 0 : 100,
      ...(cnMatch
        ? {
            branch_available: cnMatch.branch_available,
            available_branches_count: cnMatch.available_branches_count,
            weighable: cnMatch.weighable,
          }
        : {}),
      image_url: imageUrl,
      url: prodUrl,
    });
  }

  const inStockResults = results.filter((r) => r.stock > 0);
  if (inStockResults.length > 0) return inStockResults;
  if (results.length > 0) return results;
  return cnstrcList.slice(0, limit);
}

export async function searchVital({ query = "", ean = "", limit = 8 } = {}) {
  const base = "https://tiendaonline.vital.com.ar";
  const term = String(ean || query || "").trim();
  if (!term) return [];

  const params = new URLSearchParams({
    query: term,
    count: String(Math.min(50, Math.max(limit * 2, 8))),
    page: "1",
  });
  const url = `${base}/api/io/_v/api/intelligent-search/product_search?${params.toString()}`;

  let data = null;
  try {
    const resp = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(12000) });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    data = await resp.json();
  } catch (err) {
    return [{ store: "vital", error: String(err.message || err) }];
  }

  const rawProducts = Array.isArray(data?.products) ? data.products : [];
  const results = [];

  for (const prod of rawProducts) {
    if (results.length >= limit) break;
    const item = prod?.items?.[0];
    if (!item) continue;

    const itemEan = String(item.ean || "").trim();
    const multiEansProp =
      (Array.isArray(prod.properties)
        ? prod.properties.find((p) => p?.name === "MultipleEan")?.values
        : null) || [];
    const matchesExactEan =
      !ean ||
      itemEan === String(ean).trim() ||
      multiEansProp.some((v) => String(v || "").includes(`:${String(ean).trim()}--`));
    if (!matchesExactEan) continue;

    const seller =
      (Array.isArray(item.sellers)
        ? item.sellers.find(
            (s) =>
              Number(s?.commertialOffer?.AvailableQuantity || 0) > 0 &&
              Number(s?.commertialOffer?.Price || 0) > 0
          ) || item.sellers[0]
        : null) || null;
    const offer = seller?.commertialOffer;
    if (!seller || !offer) continue;

    const stock = Number(offer.AvailableQuantity || 0);
    const price = Number(offer.Price || 0);
    let listPrice = Number(offer.ListPrice || price);
    if (listPrice > price * 10 || listPrice < price) listPrice = price;
    if (price <= 0 || stock <= 0) continue;

    const multiplier = Math.max(1, Number(item.unitMultiplier || 1));
    const packPrice = Number((price * multiplier).toFixed(2));
    const teasers = offer.Teasers || offer.PromotionTeasers || [];
    const promoNames = [];
    for (const t of teasers) {
      const tname = t?.name || t?.["<Name>k__BackingField"];
      if (tname && isPromoAllowed(tname)) promoNames.push(tname);
    }
    if (listPrice > price * 1.01 && promoNames.length === 0) {
      const pct = Math.round((1.0 - price / listPrice) * 100);
      promoNames.push(`${pct}% OFF`);
    }
    if (multiplier > 1) {
      promoNames.push(`Bulto x${multiplier} u. ($${fmtMoney(packPrice)} bulto)`);
    }

    const pname = String(prod.productName || item.nameComplete || "").trim();
    if (!pname) continue;
    const [qtyNorm, unitBase] = extractUnitMeasure(pname);
    const unitPrice = qtyNorm && qtyNorm > 0 ? Number((price / qtyNorm).toFixed(2)) : null;
    const imageUrl = String(item?.images?.[0]?.imageUrl || "").trim();
    const rawLink = String(prod.link || "").trim();
    const prodUrl = rawLink
      ? rawLink.startsWith("http")
        ? rawLink
        : `${base}${rawLink.startsWith("/") ? "" : "/"}${rawLink}`
      : `${base}/${prod.linkText || ""}/p`;

    results.push({
      store: "vital",
      store_name: "Mayorista Vital",
      name: pname,
      brand: String(prod.brand || "").trim(),
      ean: itemEan || (ean ? String(ean).trim() : ""),
      sku: String(item.itemId || ""),
      seller_id: String(seller.sellerId || "1"),
      price,
      list_price: listPrice,
      unit_price: unitPrice,
      unit_base: unitBase,
      pack_multiplier: multiplier,
      pack_price: packPrice,
      promos: promoNames,
      stock,
      image_url: imageUrl,
      url: prodUrl,
    });
  }

  return results;
}

export async function searchSingleStore(storeKey, { query = "", ean = "", limit = 8 } = {}) {
  if (storeKey === "coto") return searchCoto({ query, ean, limit });
  if (storeKey === "vital") return searchVital({ query, ean, limit });
  if (VTEX_STORES[storeKey]) return searchVtex(storeKey, { query, ean, limit });
  return [{ store: storeKey, error: `Supermercado desconocido: ${storeKey}` }];
}

export async function searchAllStores({ query = "", ean = "", stores = ALL_STORES, limit = 8 } = {}) {
  const entries = await Promise.all(
    stores.map(async (st) => {
      try {
        const res = await searchSingleStore(st, { query, ean, limit });
        return [st, res];
      } catch (err) {
        return [st, [{ store: st, error: String(err.message || err) }]];
      }
    })
  );
  return Object.fromEntries(entries);
}

export function loadCatalog() {
  let cat = { items: {}, global_exclude_terms: [] };
  if (fs.existsSync(CATALOG_PATH)) {
    try {
      cat = JSON.parse(fs.readFileSync(CATALOG_PATH, "utf8"));
    } catch {}
  }
  if (fs.existsSync(CONSUMPTION_PROFILES_PATH)) {
    try {
      const profiles = JSON.parse(fs.readFileSync(CONSUMPTION_PROFILES_PATH, "utf8")) || {};
      for (const [k, cp] of Object.entries(profiles)) {
        if (cat.items?.[k] && cp && typeof cp === "object") {
          cat.items[k].consumption_profile = cp;
        }
      }
    } catch {}
  }
  return cat;
}

export function saveCatalog(catalog) {
  const cleanItems = {};
  let existingProfiles = {};
  if (fs.existsSync(CONSUMPTION_PROFILES_PATH)) {
    try {
      existingProfiles = JSON.parse(fs.readFileSync(CONSUMPTION_PROFILES_PATH, "utf8")) || {};
    } catch {}
  }
  let hasProfileUpdates = false;
  for (const [k, entry] of Object.entries(catalog.items || {})) {
    const copy = { ...entry };
    if (copy.consumption_profile) {
      existingProfiles[k] = copy.consumption_profile;
      hasProfileUpdates = true;
      delete copy.consumption_profile;
    }
    cleanItems[k] = copy;
  }
  if (hasProfileUpdates) {
    fs.mkdirSync(LOGS_DIR, { recursive: true });
    atomicWriteJson(CONSUMPTION_PROFILES_PATH, existingProfiles);
  }
  atomicWriteJson(CATALOG_PATH, { ...catalog, items: cleanItems });
}

export function passesFilters(candidate, { mustContain = [], excludeTerms = [] } = {}) {
  if (!candidate || candidate.error) return false;
  const blob = normalizeText(`${candidate.name || ""} ${candidate.brand || ""}`);
  for (const exc of excludeTerms) {
    const excNorm = normalizeText(exc);
    if (excNorm && blob.includes(excNorm)) return false;
  }
  for (const req of mustContain) {
    const reqNorm = normalizeText(req);
    if (reqNorm && !blob.includes(reqNorm)) return false;
  }
  return true;
}

export function scoreCandidate(
  candidate,
  query,
  {
    targetEan = null,
    preferredBrands = [],
    acceptableBrands = [],
    mustContain = [],
    excludeTerms = [],
    tierPolicy = "flexible_brands",
    mode = "preferred",
  } = {}
) {
  if (!passesFilters(candidate, { mustContain, excludeTerms })) return -1.0;

  if (targetEan && candidate.ean === targetEan && mode === "preferred") {
    return 1000.0;
  }

  const candName = normalizeText(candidate.name || "");
  const candBrand = normalizeText(candidate.brand || "");
  const qTokens = normalizeText(query).split(" ").filter(Boolean);
  if (qTokens.length === 0) return 0.0;

  const hits = qTokens.filter((t) => candName.includes(t) || candBrand.includes(t)).length;
  let score = (hits / qTokens.length) * 60.0;

  const isPrefBrand = preferredBrands.some((pb) => {
    const pbn = normalizeText(pb);
    return pbn && (candBrand.includes(pbn) || candName.includes(pbn));
  });
  const isAccBrand = acceptableBrands.some((ab) => {
    const abn = normalizeText(ab);
    return abn && (candBrand.includes(abn) || candName.includes(abn));
  });

  if (mode === "preferred") {
    if (isPrefBrand) score += 35.0;
    else if (isAccBrand) score += 15.0;
  } else {
    if (tierPolicy === "strict") {
      if (isPrefBrand) score += 35.0;
      else return -1.0;
    } else if (tierPolicy === "flexible_brands") {
      if (isPrefBrand || isAccBrand) score += 25.0;
      else if (preferredBrands.length > 0 || acceptableBrands.length > 0) return -1.0;
    } else {
      if (isPrefBrand || isAccBrand) score += 15.0;
    }
  }

  const [qQty, qUnit] = extractUnitMeasure(query);
  const [cQty, cUnit] = extractUnitMeasure(candidate.name || "");
  if (qQty && cQty && qUnit === cUnit) {
    if (Math.abs(qQty - cQty) < 0.05) score += 20.0;
    else score -= 25.0;
  }

  return score;
}

export function parseLineQty(rawText) {
  let clean = rawText.trim().replace(/^(?:[-*•]+(?:\s*\[[ xX]\])?|\d+[.)])\s*/, "").trim();
  let qty = 1;
  const mQty = clean.match(/^(\d+)\s*(?:x|un|unidades|paquetes|botellas|cajas|sach[eé]ts?)?\b\s*(.+)$/i);
  if (mQty) {
    const possibleQty = parseInt(mQty[1], 10);
    const rest = mQty[2].trim();
    if (!/^(l|lt|lts|litro|litros|kg|kilo|g|gr|ml|cc)\b/i.test(rest)) {
      qty = possibleQty;
      clean = rest;
    }
  }
  return [qty, clean];
}

export function resolveCanonicalItem(rawLine, catalog) {
  const [qty, clean] = parseLineQty(rawLine);

  const normClean = normalizeText(clean);
  const itemsDict = catalog.items || {};
  const globalExclude = catalog.global_exclude_terms || [];

  let bestKey = null;
  let bestEntry = null;
  let bestScore = 0;

  for (const [key, entry] of Object.entries(itemsDict)) {
    const aliases = [...(entry.aliases || []), entry.canonical_name || "", key.replaceAll("_", " ")];
    for (const al of aliases) {
      const normAl = normalizeText(al);
      if (!normAl) continue;
      let score = 0;
      if (normClean === normAl) {
        score = 10000 + normAl.length;
      } else {
        const escaped = normAl.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const regex = new RegExp(`(?:^|\\s)${escaped}(?:\\s|$)`);
        if (regex.test(normClean)) {
          score = 1000 + normAl.length;
        }
      }
      if (score > bestScore) {
        bestScore = score;
        bestKey = key;
        bestEntry = entry;
      }
    }
  }

  if (bestEntry) {
    return {
      raw: rawLine,
      qty,
      canonical_key: bestKey,
      display_name: bestEntry.canonical_name || clean,
      ean: bestEntry.ean || null,
      search_query: bestEntry.search_query || bestEntry.canonical_name || clean,
      tier_policy: bestEntry.tier_policy || "flexible_brands",
      preferred_brands: bestEntry.preferred_brands || [],
      acceptable_brands: bestEntry.acceptable_brands || bestEntry.preferred_brands || [],
      must_contain: bestEntry.must_contain || [],
      exclude_terms: [...globalExclude, ...(bestEntry.exclude_terms || [])],
      decision_notes: bestEntry.decision_notes || "",
    };
  }

  return {
    raw: rawLine,
    qty,
    canonical_key: null,
    display_name: clean,
    ean: null,
    search_query: clean,
    tier_policy: "unknown",
    preferred_brands: [],
    acceptable_brands: [],
    must_contain: [],
    exclude_terms: [...globalExclude],
    decision_notes: "",
  };
}

export const fmtMoney = (n, decimals = 0) =>
  Number(n || 0).toLocaleString("en-US", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });

export function calcTheoreticalNet(storeKey, grossSubtotal, mp) {
  const tPromos = mp?.theoretical_card_promos?.[storeKey];
  if (!tPromos || grossSubtotal <= 0) return [grossSubtotal, 0.0, ""];
  const minPurchase = Number(tPromos.min_purchase_ars || 0);
  if (minPurchase > 0 && grossSubtotal < minPurchase) {
    return [
      grossSubtotal,
      0.0,
      `${tPromos.label || storeKey} (⚠️ No alcanza compra mín. de $${fmtMoney(minPurchase)})`,
    ];
  }
  const pct = Number(tPromos.best_pct || 0);
  const cap = Number(tPromos.cap_ars || 0);
  const reintegro = cap > 0 ? Number(Math.min(grossSubtotal * pct, cap).toFixed(2)) : Number((grossSubtotal * pct).toFixed(2));
  const neto = Number((grossSubtotal - reintegro).toFixed(2));
  return [neto, reintegro, tPromos.label || ""];
}

export function computeComboMetrics(combo, mp) {
  if (!combo) return null;
  const shippingFee = Number(mp?.shipping_defaults?.standard_delivery_fee_ars || 3500);
  let totalNeto = 0;
  let totalReintegro = 0;
  const warnings = [];

  for (const [sKey, binfo] of Object.entries(combo.breakdown || {})) {
    const [ns, rs, label] = calcTheoreticalNet(sKey, binfo.subtotal, mp);
    totalNeto = Number((totalNeto + ns).toFixed(2));
    totalReintegro = Number((totalReintegro + rs).toFixed(2));
    if (label && label.includes("⚠️")) {
      warnings.push(`- ⚠️ **${binfo.store_name}**: El subtotal ($${fmtMoney(binfo.subtotal, 2)}) no llega a la compra mínima de $${fmtMoney(mp?.theoretical_card_promos?.[sKey]?.min_purchase_ars || 0)}.`);
    }
  }

  const storesCount = combo.stores_count || Object.keys(combo.breakdown || {}).length;
  const shippingTotal = storesCount * shippingFee;
  const totalConEnvio = Number((totalNeto + shippingTotal).toFixed(2));
  const totalConRetiro = totalNeto;

  return {
    totalNeto,
    totalReintegro,
    storesCount,
    shippingFee,
    shippingTotal,
    totalConEnvio,
    totalConRetiro,
    warnings,
  };
}

export async function compareShoppingList(rawItems, stores = ALL_STORES, autoLearnEan = true) {
  const catalog = loadCatalog();
  const mp = loadMediosPago();
  let catalogDirty = false;
  const resolvedList = rawItems.filter((x) => x.trim()).map((x) => resolveCanonicalItem(x, catalog));

  const comparisonRows = [];
  const unknownItems = [];
  const storeTotals = Object.fromEntries(
    stores.map((s) => [
      s,
      {
        total: 0.0,
        savings_total: 0.0,
        found_count: 0,
        missing: [],
        swaps: [],
      },
    ])
  );

  for (const reqItem of resolvedList) {
    const query = reqItem.search_query;
    const ean = reqItem.ean;
    const qty = reqItem.qty;
    const prefBrands = reqItem.preferred_brands;
    const accBrands = reqItem.acceptable_brands;
    const mustContain = reqItem.must_contain;
    const excludeTerms = reqItem.exclude_terms;
    const tierPolicy = reqItem.tier_policy;

    const targetEans = ean
      ? String(ean)
          .split(",")
          .map((x) => x.trim())
          .filter(Boolean)
      : [];

    const [byStoreEanList, byStoreText] = await Promise.all([
      targetEans.length > 0
        ? Promise.all(targetEans.map((singleEan) => searchAllStores({ ean: singleEan, stores, limit: 3 })))
        : Promise.resolve([]),
      searchAllStores({ query, stores, limit: 8 }),
    ]);

    const byStoreEan = {};
    for (const st of stores) {
      byStoreEan[st] = [];
      for (const resMap of byStoreEanList) {
        for (const item of resMap[st] || []) {
          if (item && !item.error && !byStoreEan[st].some((x) => x.sku === item.sku && x.ean === item.ean)) {
            byStoreEan[st].push(item);
          }
        }
      }
    }

    let discoveredEan = targetEans[0] || "";
    if (targetEans.length === 0 && tierPolicy !== "price_first") {
      let bestOverall = null;
      let bestScore = 0.0;
      for (const st of stores) {
        for (const cand of byStoreText[st] || []) {
          const sc = scoreCandidate(cand, query, {
            preferredBrands: prefBrands,
            acceptableBrands: accBrands,
            mustContain,
            excludeTerms,
            tierPolicy,
            mode: "preferred",
          });
          if (sc > bestScore && cand.ean) {
            bestScore = sc;
            bestOverall = cand;
          }
        }
      }
      if (bestOverall && bestScore >= 95.0) {
        discoveredEan = bestOverall.ean;
        targetEans.push(discoveredEan);
        if (autoLearnEan && reqItem.canonical_key && catalog.items?.[reqItem.canonical_key]) {
          if (!catalog.items[reqItem.canonical_key].ean) {
            catalog.items[reqItem.canonical_key].ean = discoveredEan;
            catalogDirty = true;
          }
        }
        const missingEanStores = stores.filter(
          (st) => !(byStoreText[st] || []).some((c) => c.ean === discoveredEan)
        );
        if (missingEanStores.length > 0) {
          const extraEan = await searchAllStores({ ean: discoveredEan, stores: missingEanStores, limit: 2 });
          for (const [st, arr] of Object.entries(extraEan)) {
            byStoreEan[st] = [...(byStoreEan[st] || []), ...(arr || [])];
          }
        }
      }
    }

    const chosenPerStore = {};
    const savingsPerStore = {};
    const sampleOptionsForUnknown = [];

    for (const st of stores) {
      const rawCands = [...(byStoreEan[st] || []), ...(byStoreText[st] || [])];
      const uniqueCands = [];
      for (const rc of rawCands) {
        if (!rc || rc.error) continue;
        if (!uniqueCands.some((u) => u.sku === rc.sku && u.name === rc.name)) {
          uniqueCands.push(rc);
        }
      }
      let validCands = uniqueCands.filter((c) => passesFilters(c, { mustContain, excludeTerms }));
      if (validCands.length === 0 && tierPolicy !== "strict") {
        validCands = uniqueCands.filter((c) => passesFilters(c, { mustContain: [], excludeTerms }));
      }

      if (validCands.length === 0) {
        chosenPerStore[st] = null;
        savingsPerStore[st] = null;
        storeTotals[st].missing.push(reqItem.display_name);
        continue;
      }

      const matchesPrefBrand = (cand) => {
        const blob = normalizeText(`${cand.name || ""} ${cand.brand || ""}`);
        return prefBrands.some((pb) => {
          const pbn = normalizeText(pb);
          return pbn && blob.includes(pbn);
        });
      };

      const prefCands = [...validCands].sort((a, b) => {
        const aExact = targetEans.length > 0 && targetEans.includes(a.ean) ? (matchesPrefBrand(a) ? 2 : 1) : 0;
        const bExact = targetEans.length > 0 && targetEans.includes(b.ean) ? (matchesPrefBrand(b) ? 2 : 1) : 0;
        if (aExact !== bExact) return bExact - aExact;
        if (aExact > 0 && bExact > 0) {
          return Number(a.price || 999999) - Number(b.price || 999999);
        }
        const sa = Math.round(
          scoreCandidate(a, query, {
            targetEan: discoveredEan,
            preferredBrands: prefBrands,
            acceptableBrands: accBrands,
            mustContain,
            excludeTerms,
            tierPolicy,
            mode: "preferred",
          }) * 10
        );
        const sb = Math.round(
          scoreCandidate(b, query, {
            targetEan: discoveredEan,
            preferredBrands: prefBrands,
            acceptableBrands: accBrands,
            mustContain,
            excludeTerms,
            tierPolicy,
            mode: "preferred",
          }) * 10
        );
        if (sa !== sb) return sb - sa;
        return Number(a.price || 999999) - Number(b.price || 999999);
      });

      const bestPref = prefCands[0];
      chosenPerStore[st] = bestPref;

      let bestSav = bestPref;
      if (tierPolicy !== "strict") {
        const savFiltered = validCands.filter(
          (c) =>
            scoreCandidate(c, query, {
              preferredBrands: prefBrands,
              acceptableBrands: accBrands,
              mustContain,
              excludeTerms,
              tierPolicy,
              mode: "savings",
            }) >= 40.0
        );
        const savPool = savFiltered.length > 0 ? savFiltered : [bestPref];
        savPool.sort((a, b) => {
          const ua = Number(a.unit_price || a.price || 999999);
          const ub = Number(b.unit_price || b.price || 999999);
          if (ua !== ub) return ua - ub;
          return Number(a.price || 999999) - Number(b.price || 999999);
        });
        bestSav = savPool[0];
        if (bestSav.price > bestPref.price) bestSav = bestPref;
      }

      savingsPerStore[st] = bestSav;

      const subPref = Number((bestPref.price * qty).toFixed(2));
      const subSav = Number((bestSav.price * qty).toFixed(2));
      storeTotals[st].total = Number((storeTotals[st].total + subPref).toFixed(2));
      storeTotals[st].savings_total = Number((storeTotals[st].savings_total + subSav).toFixed(2));
      storeTotals[st].found_count += 1;

      if (bestSav.sku !== bestPref.sku && subSav < subPref) {
        storeTotals[st].swaps.push({
          item: reqItem.display_name,
          qty,
          from_name: bestPref.name,
          from_price: subPref,
          to_name: bestSav.name,
          to_price: subSav,
          saved: Number((subPref - subSav).toFixed(2)),
        });
      }

      if (!reqItem.canonical_key && sampleOptionsForUnknown.length < 4) {
        for (const vc of validCands.slice(0, 2)) {
          if (!sampleOptionsForUnknown.some((x) => x.name === vc.name)) {
            sampleOptionsForUnknown.push({
              store: STORE_NAMES[st],
              name: vc.name,
              brand: vc.brand || "",
              price: vc.price,
              ean: vc.ean || "",
            });
          }
        }
      }
    }

    if (!reqItem.canonical_key) {
      unknownItems.push({
        raw: reqItem.raw,
        display_name: reqItem.display_name,
        sample_options: sampleOptionsForUnknown,
      });
    }

    comparisonRows.push({
      requested: reqItem,
      discovered_ean: discoveredEan,
      target_eans: targetEans,
      stores: chosenPerStore,
      savings_stores: savingsPerStore,
    });
  }

  if (catalogDirty) saveCatalog(catalog);

  function buildComboItem(req, cand, qty, sub) {
    return {
      requested_name: req.display_name,
      canonical_key: req.canonical_key || null,
      product_name: cand.name,
      brand: cand.brand || "",
      qty,
      unit_price: cand.price,
      list_price: cand.list_price || cand.price,
      subtotal: sub,
      sku: cand.sku || "",
      product_id: cand.product_id || "",
      seller_id: cand.seller_id || "1",
      ean: cand.ean || "",
      image_url: cand.image_url || "",
      url: cand.url || "",
      promos: cand.promos || [],
    };
  }

  function evalSubset(subsetStores, rowKey) {
    let total = 0.0;
    let foundCount = 0;
    const missingItems = [];
    const byStoreAlloc = Object.fromEntries(subsetStores.map((s) => [s, []]));

    for (const row of comparisonRows) {
      const req = row.requested;
      const q = req.qty;
      const pBrands = req.preferred_brands || [];
      let bestS = null;
      let bestP = null;
      let bestSub = Infinity;
      let bestHasPref = false;

      for (const s of subsetStores) {
        const cand = row[rowKey]?.[s];
        if (!cand) continue;
        const sub = Number((cand.price * q).toFixed(2));
        const blob = normalizeText(`${cand.name || ""} ${cand.brand || ""}`);
        const hasPref =
          rowKey !== "stores" ||
          pBrands.length === 0 ||
          pBrands.some((pb) => {
            const pbn = normalizeText(pb);
            return pbn && blob.includes(pbn);
          });
        if ((hasPref && !bestHasPref) || (hasPref === bestHasPref && sub < bestSub)) {
          bestSub = sub;
          bestS = s;
          bestP = cand;
          bestHasPref = hasPref;
        }
      }

      if (bestS && bestP) {
        total = Number((total + bestSub).toFixed(2));
        foundCount += 1;
        byStoreAlloc[bestS].push(buildComboItem(req, bestP, q, bestSub));
      } else {
        missingItems.push(req.display_name);
      }
    }

    const activeStores = subsetStores.filter((s) => byStoreAlloc[s].length > 0);
    if (activeStores.length === 0) return null;

    const storeBreakdown = {};
    for (const s of activeStores) {
      const itemsInS = byStoreAlloc[s];
      const stSub = Number(itemsInS.reduce((acc, x) => acc + x.subtotal, 0).toFixed(2));
      storeBreakdown[s] = {
        store_key: s,
        store_name: STORE_NAMES[s] || s,
        subtotal: stSub,
        items_count: itemsInS.length,
        items: itemsInS,
      };
    }

    return {
      stores_used: activeStores.map((s) => STORE_NAMES[s] || s),
      store_keys: activeStores,
      stores_count: activeStores.length,
      found_count: foundCount,
      missing: missingItems,
      total,
      breakdown: storeBreakdown,
    };
  }

  function optimizeSubsetWithPromos(baseCombo, subsetStores, rowKey) {
    if (!baseCombo || subsetStores.length !== 2) return baseCombo;
    const sKeys = subsetStores;
    const storeA = sKeys.find((s) => {
      const minP = Number(mp?.theoretical_card_promos?.[s]?.min_purchase_ars || 0);
      const sub = baseCombo.breakdown[s]?.subtotal || 0;
      return minP > 0 && sub < minP;
    });
    if (!storeA) return baseCombo;

    const minRequired = Number(mp.theoretical_card_promos[storeA].min_purchase_ars);
    const currentSub = baseCombo.breakdown[storeA]?.subtotal || 0;
    const needed = minRequired - currentSub;
    if (needed <= 0) return baseCombo;

    const storeB = sKeys.find((s) => s !== storeA);
    const itemsInB = baseCombo.breakdown[storeB]?.items || [];

    const candidatesToShift = [];
    for (const itemB of itemsInB) {
      const row = comparisonRows.find((r) => r.requested.display_name === itemB.requested_name);
      const candA = row?.[rowKey]?.[storeA];
      if (candA) {
        const subA = Number((candA.price * itemB.qty).toFixed(2));
        const priceDiff = subA - itemB.subtotal;
        candidatesToShift.push({
          row,
          itemB,
          candA,
          subA,
          priceDiff,
        });
      }
    }

    candidatesToShift.sort((a, b) => a.priceDiff - b.priceDiff);

    let accumulated = 0;
    const toShift = [];
    for (const cand of candidatesToShift) {
      accumulated += cand.subA;
      toShift.push(cand);
      if (currentSub + accumulated >= minRequired) break;
    }

    if (currentSub + accumulated >= minRequired) {
      const newCombo = JSON.parse(JSON.stringify(baseCombo));
      for (const shift of toShift) {
        newCombo.breakdown[storeB].items = newCombo.breakdown[storeB].items.filter(
          (it) => it.requested_name !== shift.itemB.requested_name
        );
        newCombo.breakdown[storeB].subtotal = Number(
          (newCombo.breakdown[storeB].subtotal - shift.itemB.subtotal).toFixed(2)
        );
        newCombo.breakdown[storeA].items.push(
          buildComboItem(shift.row.requested, shift.candA, shift.itemB.qty, shift.subA)
        );
        newCombo.breakdown[storeA].subtotal = Number(
          (newCombo.breakdown[storeA].subtotal + shift.subA).toFixed(2)
        );
      }
      newCombo.total = Number(
        (newCombo.breakdown[storeA].subtotal + newCombo.breakdown[storeB].subtotal).toFixed(2)
      );
      newCombo.breakdown[storeA].items_count = newCombo.breakdown[storeA].items.length;
      newCombo.breakdown[storeB].items_count = newCombo.breakdown[storeB].items.length;

      const metricsBase = computeComboMetrics(baseCombo, mp);
      const metricsNew = computeComboMetrics(newCombo, mp);
      if (metricsNew && metricsBase && (metricsNew.totalConEnvio < metricsBase.totalConEnvio || metricsNew.totalNeto < metricsBase.totalNeto)) {
        return newCombo;
      }
    }

    return baseCombo;
  }

  const optimalMultiSavings = evalSubset(stores, "savings_stores");
  const optimalMultiPreferred = evalSubset(stores, "stores");

  function betterCombo(cand, curr) {
    if (!cand) return false;
    if (!curr) return true;
    if (cand.found_count !== curr.found_count) return cand.found_count > curr.found_count;
    const mCand = computeComboMetrics(cand, mp);
    const mCurr = computeComboMetrics(curr, mp);
    if (mCand && mCurr && mCand.totalConEnvio !== mCurr.totalConEnvio) {
      return mCand.totalConEnvio < mCurr.totalConEnvio;
    }
    return cand.total < curr.total;
  }

  let bestPairSavings = null;
  let bestPairPreferred = null;
  if (stores.length >= 2) {
    for (let i = 0; i < stores.length; i++) {
      for (let j = i + 1; j < stores.length; j++) {
        const pair = [stores[i], stores[j]];
        let cSav = evalSubset(pair, "savings_stores");
        cSav = optimizeSubsetWithPromos(cSav, pair, "savings_stores");
        if (betterCombo(cSav, bestPairSavings)) bestPairSavings = cSav;

        let cPref = evalSubset(pair, "stores");
        cPref = optimizeSubsetWithPromos(cPref, pair, "stores");
        if (betterCombo(cPref, bestPairPreferred)) bestPairPreferred = cPref;
      }
    }
  }

  let bestSingleSavings = null;
  let bestSinglePreferred = null;
  for (const s of stores) {
    const cSav = evalSubset([s], "savings_stores");
    if (betterCombo(cSav, bestSingleSavings)) bestSingleSavings = cSav;
    const cPref = evalSubset([s], "stores");
    if (betterCombo(cPref, bestSinglePreferred)) bestSinglePreferred = cPref;
  }

  const nowUtc = new Date().toISOString().replace(/\.\d{3}Z$/, " UTC").replace("T", " ");
  for (const row of comparisonRows) {
    const eanVal = row.discovered_ean || "";
    for (const [st, prod] of Object.entries(row.stores)) {
      if (!prod) continue;
      try {
        atomicAppendJsonl(SNAPSHOTS_PATH, {
          timestamp_utc: nowUtc,
          store: st,
          ean: prod.ean || eanVal,
          sku: prod.sku || "",
          name: prod.name || "",
          price: prod.price || 0.0,
          list_price: prod.list_price || 0.0,
          unit_price: prod.unit_price,
          unit_base: prod.unit_base,
          promos: prod.promos || [],
          event: "LIST_QUOTED",
        });
      } catch {}
    }
  }

  const listSnapshot = {
    list_id: `list-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    timestamp_utc: nowUtc,
    items_count: resolvedList.length,
    items: comparisonRows.map((row) => ({
      raw: row.requested.raw,
      canonical_key: row.requested.canonical_key,
      canonical_name: row.requested.display_name,
      qty: row.requested.qty,
      discovered_ean: row.discovered_ean || "",
      stores: Object.fromEntries(
        Object.entries(row.stores).map(([st, prod]) => [
          st,
          prod
            ? {
                name: prod.name,
                price: prod.price,
                list_price: prod.list_price,
                unit_price: prod.unit_price,
                unit_base: prod.unit_base,
                promos: prod.promos || [],
                subtotal: Number((prod.price * row.requested.qty).toFixed(2)),
              }
            : null,
        ])
      ),
    })),
  };
  try {
    atomicAppendJsonl(QUOTED_LISTS_PATH, listSnapshot);
  } catch {}

  const reportObj = {
    timestamp_utc: nowUtc,
    items_count: resolvedList.length,
    rows: comparisonRows,
    catalog_items: catalog.items || {},
    unknown_decision_items: unknownItems,
    optimal_combinations: {
      multi_store_savings: optimalMultiSavings,
      multi_store_preferred: optimalMultiPreferred,
      two_store_savings: bestPairSavings,
      two_store_preferred: bestPairPreferred,
      single_store_savings: bestSingleSavings,
      single_store_preferred: bestSinglePreferred,
    },
    store_totals: Object.fromEntries(
      Object.entries(storeTotals).map(([st, info]) => [
        st,
        {
          store_name: STORE_NAMES[st] || st,
          total: info.total,
          savings_total: info.savings_total,
          potential_savings: Number((info.total - info.savings_total).toFixed(2)),
          swaps: info.swaps,
          found_count: info.found_count,
          missing: info.missing,
        },
      ])
    ),
  };

  try {
    atomicWriteJson(LATEST_COMP_PATH, reportObj);
  } catch {}

  return reportObj;
}

function printCombinationPlan(title, combo, baselineTotal, mp) {
  if (!combo) return;
  const metrics = computeComboMetrics(combo, mp);
  const saved = baselineTotal > combo.total ? Number((baselineTotal - combo.total).toFixed(2)) : 0;
  const pct = baselineTotal > 0 && saved > 0 ? ((saved / baselineTotal) * 100).toFixed(1) : "0.0";
  const savBadge = saved > 0 ? ` — 🟢 **Ahorro en góndola: $${fmtMoney(saved)} (${pct}%)**` : "";
  const storesStr = combo.stores_used.join(" + ");

  console.log(
    `\n### ${title}: **${storesStr}** → Góndola: **$${fmtMoney(combo.total, 2)}** | 💳 **Neto Productos: $${fmtMoney(metrics.totalNeto, 2)}** *(Reintegro: -$${fmtMoney(metrics.totalReintegro)})* | 🚚 **Con Envío (${metrics.storesCount} fletes): $${fmtMoney(metrics.totalConEnvio, 2)}** | 🏪 **Con Retiro: $${fmtMoney(metrics.totalConRetiro, 2)}**${savBadge}\n`
  );
  if (metrics.warnings && metrics.warnings.length > 0) {
    for (const w of metrics.warnings) {
      console.log(`  ${w}`);
    }
  }
  for (const [sKey, binfo] of Object.entries(combo.breakdown)) {
    const [ns, rs, labelS] = calcTheoreticalNet(sKey, binfo.subtotal, mp);
    const itemsDesc = binfo.items
      .map((it) => `${it.qty}x *${it.product_name}* ($${fmtMoney(it.subtotal)})`)
      .join(", ");
    console.log(
      `- **${binfo.store_name}** — Caja: **$${fmtMoney(binfo.subtotal, 2)}** ➔ **Neto Teórico: $${fmtMoney(ns, 2)}** *(reintegro -$${fmtMoney(rs)})*: ${itemsDesc}`
    );
    if (labelS) {
      console.log(`  - 💳 *Medio de pago sugerido:* ${labelS}`);
    }
  }
}

export function printMarkdownComparison(report, stores) {
  const mp = loadMediosPago();
  const sortedStores = [...stores].sort((a, b) => {
    const fa = report.store_totals[a].found_count;
    const fb = report.store_totals[b].found_count;
    if (fa !== fb) return fb - fa;
    const ta = fa > 0 ? report.store_totals[a].total : Infinity;
    const tb = fb > 0 ? report.store_totals[b].total : Infinity;
    return ta - tb;
  });

  const baselineSinglePref = sortedStores.length > 0 ? report.store_totals[sortedStores[0]].total : 0.0;
  const combos = report.optimal_combinations || {};

  console.log("\n## 🎯 1. Combinaciones Más Económicas de Compra (Góndola vs Reintegros vs Envíos)\n");
  console.log(
    "| Estrategia de Compra | Súpers a usar | Productos | Total Góndola | Reintegro Teórico | 💳 Neto Productos | 🚚 Con Envío (Fletes) | 🏪 Con Retiro | Ahorro Total |"
  );
  console.log("|---|---|---|---|---|---|---|---|---|");

  const summaryRows = [
    ["🏆 **Mínimo Absoluto (Mix Ahorro Multi-Súper)**", combos.multi_store_savings],
    ["🥈 **Dupla Más Económica (Máx. 2 Súpers - Ahorro)**", combos.two_store_savings],
    ["🥉 **1 Solo Súper Más Económico (Carrito Ahorro)**", combos.single_store_savings],
    ["💎 **Mix 100% Mis Marcas (Multi-Súper)**", combos.multi_store_preferred],
    ["🏪 **Dupla 100% Mis Marcas (Máx. 2 Súpers)**", combos.two_store_preferred],
    ["🛒 **1 Solo Súper 100% Mis Marcas (Tradicional)**", combos.single_store_preferred],
  ];

  const singleBaselineMetrics = computeComboMetrics(combos.single_store_savings || combos.single_store_preferred, mp);
  const baselineNetSingle = singleBaselineMetrics ? singleBaselineMetrics.totalConEnvio : baselineSinglePref;

  for (const [label, cobj] of summaryRows) {
    if (!cobj) continue;
    const metrics = computeComboMetrics(cobj, mp);
    const diff = Number((baselineNetSingle - metrics.totalConEnvio).toFixed(2));
    const pct = baselineNetSingle > 0 && diff > 0 ? ((diff / baselineNetSingle) * 100).toFixed(1) : "0.0";
    const savCol = diff > 0 ? `🟢 **-$${fmtMoney(diff)}** (-${pct}%)` : (diff < 0 ? `🔴 +$${fmtMoney(Math.abs(diff))}` : "-");
    console.log(
      `| ${label} | ${cobj.stores_used.join(" + ")} (${cobj.stores_count}) | ${cobj.found_count}/${report.items_count} | **$${fmtMoney(cobj.total, 2)}** | -$${fmtMoney(metrics.totalReintegro)} | **$${fmtMoney(metrics.totalNeto, 2)}** | **$${fmtMoney(metrics.totalConEnvio, 2)}** *(${metrics.storesCount} env.)* | **$${fmtMoney(metrics.totalConRetiro, 2)}** | ${savCol} |`
    );
  }

  printCombinationPlan(
    "🏆 Plan A — Combinación Más Económica Absoluta (Mix Ahorro Multi-Súper)",
    combos.multi_store_savings,
    baselineSinglePref,
    mp
  );
  if (
    combos.two_store_savings &&
    combos.multi_store_savings &&
    combos.two_store_savings.store_keys.join(",") !== combos.multi_store_savings.store_keys.join(",")
  ) {
    printCombinationPlan(
      "🥈 Plan B — Mejor Combinación en Máximo 2 Súpers (Modo Ahorro)",
      combos.two_store_savings,
      baselineSinglePref,
      mp
    );
  }
  printCombinationPlan(
    "💎 Plan C — Combinación Más Económica llevando 100% Tus Primeras Marcas",
    combos.multi_store_preferred,
    baselineSinglePref,
    mp
  );

  // 1.1 Recomendación Automática Delivery vs Retiro
  const singleBest = combos.single_store_savings || combos.single_store_preferred;
  const pairBest = combos.two_store_savings || combos.two_store_preferred;
  if (singleBest && pairBest) {
    const mSingle = computeComboMetrics(singleBest, mp);
    const mPair = computeComboMetrics(pairBest, mp);
    const diffDelivery = Number((mSingle.totalConEnvio - mPair.totalConEnvio).toFixed(2));
    const diffPickup = Number((mSingle.totalConRetiro - mPair.totalConRetiro).toFixed(2));

    console.log("\n### 💡 1.1 Recomendación Financiera y Logística Automática (Delivery vs Retiro)\n");
    console.log(`- 📦 **1 Solo Súper (${singleBest.stores_used.join(", ")}):**`);
    console.log(`  - Neto productos: **$${fmtMoney(mSingle.totalNeto, 2)}** + 1 envío ($${fmtMoney(mSingle.shippingFee)}) = **$${fmtMoney(mSingle.totalConEnvio, 2)}** puesto en casa.`);
    console.log(`- 🛒 **Combinación Dupla Óptima (${pairBest.stores_used.join(" + ")}):**`);
    console.log(`  - Neto productos: **$${fmtMoney(mPair.totalNeto, 2)}** + ${mPair.storesCount} envíos ($${fmtMoney(mPair.shippingTotal)}) = **$${fmtMoney(mPair.totalConEnvio, 2)}** puesto en casa.`);
    if (diffDelivery > 0) {
      console.log(`  - 🚚 **Con Envío a Domicilio:** 🟢 **SÍ conviene combinar:** Los ahorros en góndola superan el 2° flete, ahorrándote **$${fmtMoney(diffDelivery, 2)} netos** de bolsillo recibiendo ambos pedidos.`);
    } else {
      console.log(`  - 🚚 **Con Envío a Domicilio:** ℹ️ **Conviene 1 solo súper:** El costo del segundo flete ($${fmtMoney(mPair.shippingFee)}) supera la diferencia de precios en góndola por $${fmtMoney(Math.abs(diffDelivery), 2)}. Conviene pedir todo en ${singleBest.stores_used.join(", ")} por comodidad.`);
    }
    if (diffPickup > 0) {
      console.log(`  - 🏪 **Con Retiro en Tienda (Gratis):** 🟢 Combinar y retirar te ahorra **$${fmtMoney(diffPickup, 2)} netos** limpios de bolsillo.`);
    }
  }

  console.log("\n## 🏬 2. Comparativa Teórica si comprás TODO en 1 solo Supermercado\n");
  console.log(
    "| Supermercado | Productos | Góndola (Mis Marcas) | Góndola (Ahorro) | 💳 Neto Teórico (Ahorro + Reintegro) | Ahorro por Swaps |"
  );
  console.log("|---|---|---|---|---|---|");

  for (const st of sortedStores) {
    const info = report.store_totals[st];
    const saved = info.potential_savings;
    const savLabel = saved > 0 ? `🟢 **-$${fmtMoney(saved)}** (${info.swaps.length} cambio/s)` : "Sin cambios";
    const [netoSav, reintSav] = calcTheoreticalNet(st, info.savings_total, mp);
    console.log(
      `| **${info.store_name}** | ${info.found_count}/${report.items_count} | **$${fmtMoney(info.total, 2)}** | **$${fmtMoney(info.savings_total, 2)}** | **$${fmtMoney(netoSav, 2)}** *(-$${fmtMoney(reintSav)} reint.)* | ${savLabel} |`
    );
  }

  console.log(`\n## 📊 3. Detalle Producto por Producto (${report.items_count} ítems)\n`);
  const headers = [
    "Producto Solicitado",
    "Política",
    "Cant.",
    "EAN Base",
    ...stores.map((s) => STORE_NAMES[s]),
    "Más Barato (Marca Pref.)",
  ];
  console.log("| " + headers.join(" | ") + " |");
  console.log("|" + headers.map(() => "---").join("|") + "|");

  const policyBadges = {
    strict: "🔒 Fiel",
    flexible_brands: "🔄 Flex",
    price_first: "💰 Precio",
    unknown: "❓ Nuevo",
  };

  for (const row of report.rows) {
    const req = row.requested;
    const qty = req.qty;
    const ean = row.discovered_ean || "-";
    const pol = policyBadges[req.tier_policy || "unknown"] || "❓ Nuevo";
    const cells = [req.display_name, pol, String(qty), ean !== "-" ? `\`${ean}\`` : "-"];

    let bestStore = null;
    let bestSub = Infinity;
    let bestIsExact = false;

    for (const st of stores) {
      const prod = row.stores[st];
      if (!prod) {
        cells.push("❌ Sin stock/match");
        continue;
      }
      const sub = prod.price * qty;
      const targetEanSet = row.target_eans?.length ? row.target_eans : ean !== "-" ? [ean] : [];
      const blob = normalizeText(`${prod.name || ""} ${prod.brand || ""}`);
      const matchesPref =
        !req.preferred_brands?.length ||
        req.preferred_brands.some((pb) => {
          const pbn = normalizeText(pb);
          return pbn && blob.includes(pbn);
        });
      const isExactEan = targetEanSet.length > 0 && targetEanSet.includes(prod.ean) && matchesPref;
      if ((isExactEan && !bestIsExact) || (isExactEan === bestIsExact && sub < bestSub)) {
        bestSub = sub;
        bestStore = STORE_NAMES[st];
        bestIsExact = isExactEan;
      }

      const subBadge = (targetEanSet.length === 0 && matchesPref) || isExactEan ? "" : " ⚠️*Alt*";
      const promoStr = prod.promos?.length ? ` *(${prod.promos[0]})*` : "";
      const unitStr = prod.unit_price ? ` [$${Math.round(prod.unit_price)}/${prod.unit_base}]` : "";
      const shortName = prod.name.length > 36 ? prod.name.slice(0, 36) + "…" : prod.name;
      cells.push(
        `**$${fmtMoney(sub)}** ($${fmtMoney(prod.price)} c/u)${subBadge}${promoStr}${unitStr}<br><small>${shortName}</small>`
      );
    }

    cells.push(bestSub < Infinity ? `🏆 **${bestStore}** ($${fmtMoney(bestSub)})` : "-");
    console.log("| " + cells.join(" | ") + " |");
  }

  const anySwaps = sortedStores.some((s) => report.store_totals[s].swaps.length > 0);
  if (anySwaps) {
    console.log("\n### 🔄 Detalle de Reemplazos Inteligentes (Carrito B vs Carrito A)\n");
    for (const st of sortedStores) {
      const info = report.store_totals[st];
      for (const sw of info.swaps) {
        console.log(
          `- **${info.store_name}** (${sw.qty}x *${sw.item}*): Cambiando \`${sw.from_name}\` ($${fmtMoney(sw.from_price)}) ➔ **\`${sw.to_name}\`** (**$${fmtMoney(sw.to_price)}**) te ahorrás **$${fmtMoney(sw.saved)}**.`
        );
      }
    }
  }

  const qtyAlerts = [];
  for (const row of report.rows) {
    const req = row.requested;
    const cKey = req.canonical_key;
    const catEntry = cKey ? report.catalog_items?.[cKey] : null;
    const cp = catEntry?.consumption_profile;
    if (cp && cp.usual_qty && req.qty !== cp.usual_qty) {
      qtyAlerts.push({
        name: req.display_name,
        requested: req.qty,
        usual: cp.usual_qty,
        cadence: cp.avg_days_between_purchases,
        lastPrice: cp.last_unit_price,
        lastStore: cp.last_store,
      });
    }
  }

  if (qtyAlerts.length > 0) {
    console.log("\n### 📦 Validación de Cantidades: ¿Llevás lo de Siempre o Cantidad Distinta?\n");
    for (const a of qtyAlerts) {
      const cad = a.cadence ? ` *(reponés ~cada ${a.cadence} días)*` : "";
      const lastP = a.lastPrice ? ` Última vez pagaste **$${fmtMoney(a.lastPrice, 2)} c/u** en ${STORE_NAMES[a.lastStore] || a.lastStore}.` : "";
      console.log(
        `- **${a.name}**: En la lista pusiste **${a.requested} u.**, pero tu consumo habitual es **${a.usual} u.**${cad}.${lastP} ❓ *¿Querés cotizar por las **${a.usual} u.** de siempre o confirmar **${a.requested} u.** para esta compra?*`
      );
    }
  }

  const volumePromoAlerts = [];
  const seenVolumeKeys = new Set();
  for (const row of report.rows) {
    const req = row.requested;
    for (const [st, prod] of Object.entries(row.stores)) {
      if (!prod || !prod.promos?.length) continue;
      for (const pStr of prod.promos) {
        const vp = parseVolumePromo(pStr, prod.price);
        if (vp) {
          const dedupeKey = `${req.display_name}|${st}|${vp.label}`;
          if (seenVolumeKeys.has(dedupeKey)) continue;
          seenVolumeKeys.add(dedupeKey);
          volumePromoAlerts.push({
            itemName: req.display_name,
            requestedQty: req.qty,
            storeKey: st,
            storeName: STORE_NAMES[st] || st,
            prodName: prod.name,
            prodPrice: prod.price,
            promo: vp,
          });
        }
      }
    }
  }

  if (volumePromoAlerts.length > 0) {
    console.log("\n### 🎁 Promociones por Cantidad Disponibles (3x2, 2da al 70%/80%, Packs)\n");
    console.log("Detecté ofertas por volumen en los siguientes productos (útiles para stockearte si pensabas llevar menos unidades):\n");
    for (const v of volumePromoAlerts) {
      const qDiffMsg = v.requestedQty < v.promo.buy_qty
        ? `Pediste **${v.requestedQty} u.** en tu lista, pero con la promo llevando **${v.promo.buy_qty} u.**`
        : `Llevando **${v.promo.buy_qty} u.**`;
      const avgStr = v.promo.unit_avg_price ? ` (el precio unitario promedio baja a **$${fmtMoney(v.promo.unit_avg_price, 2)} c/u**, -${v.promo.discount_pct}% de ahorro)` : "";
      const totStr = v.promo.total_cost ? ` pagás **$${fmtMoney(v.promo.total_cost, 2)}** en total` : "";
      console.log(
        `- **${v.itemName}** en **${v.storeName}**: 🔥 **${v.promo.label}** (\`${v.promo.raw}\`)`
      );
      console.log(
        `  ↳ ${qDiffMsg}${totStr}${avgStr}. Producto: *${v.prodName}* ($${fmtMoney(v.prodPrice)} c/u).`
      );
    }
  }

  const weeklyCal = mp?.weekly_calendar || {};
  const activeStores = new Set(stores || []);

  console.log("\n### 🗓️ Estrategia Multi-Día Dinámica (Según promociones vigentes en medios_pago.json)\n");
  console.log("Para optimizar el gasto dividiendo la compra entre distintos días de la semana con tus tarjetas activas:");
  for (const [dayKey, dayData] of Object.entries(weeklyCal)) {
    const star = dayData.is_golden_day ? " 🌟" : "";
    const relevant = (dayData.highlights || []).filter(
      (h) => h.store === "all" || activeStores.has(h.store) || h.store === "vital_nini" || h.store === "maxiconsumo"
    );
    if (relevant.length === 0) continue;
    console.log(`- **${dayData.day_name}${star}:**`);
    for (const h of relevant) {
      const storeName = STORE_NAMES[h.store] || h.title;
      const notes = h.notes ? ` *(${h.notes})*` : "";
      console.log(`  - **${storeName}**: ${h.discount} (${h.payment}).${notes}`);
    }
  }

  const unknowns = report.unknown_decision_items || [];
  if (unknowns.length > 0) {
    console.log("\n### 🧠 Aprendizaje de Preferencias (Productos Nuevos sin Regla Guardada)\n");
    console.log(
      "Detecté productos que todavía no tienen tu regla de decisión en `context/catalogo_canonico.json`. Contame qué preferís para recordarlos siempre:"
    );
    for (const u of unknowns) {
      const optsStr = (u.sample_options || [])
        .slice(0, 3)
        .map((o) => `\`${o.name}\` ($${fmtMoney(o.price)} en ${o.store})`)
        .join(" / ");
      console.log(
        `- **${u.display_name}**: ¿Sos fiel a una marca específica (\`strict\`), aceptás 2-3 marcas según oferta (\`flexible_brands\`), o preferís el más barato (\`price_first\`)? Opciones vistas hoy: ${optsStr}`
      );
    }
  }
}

function getFlag(args, flagName, defaultVal = null) {
  const idx = args.indexOf(flagName);
  if (idx !== -1 && idx + 1 < args.length) return args[idx + 1];
  return defaultVal;
}

function hasFlag(args, flagName) {
  return args.includes(flagName);
}

async function main() {
  ensureBootstrapContext();
  const argv = process.argv.slice(2);
  const sub = argv[0];
  const rest = argv.slice(1);

  if (sub === "setup" || sub === "init") {
    const created = ensureBootstrapContext();
    if (created.length > 0) {
      console.log(`✅ Perfil local inicializado: ${created.join(", ")}`);
    } else {
      console.log("✅ Tus archivos locales en context/ y logs/ ya existen (no se sobrescribió nada).");
    }
    console.log("💡 Editá context/medios_pago.json y context/preferencias.md para configurar tu ciudad, CP y tarjetas.");
    return;
  }

  if (sub === "schedule" || sub === "dias" || sub === "semana" || sub === "calendario") {
    const mp = loadMediosPago();
    const cal = mp.weekly_calendar || {};
    const cityLabel = mp?.location?.city || "Argentina";
    console.log(`\n=== 🗓️ Calendario Semanal de Promociones y Estrategia Multi-Día (${cityLabel}) ===\n`);
    console.log("Organizado por día para planificar compras online y presenciales con tus medios de pago:\n");
    for (const [dayKey, dayData] of Object.entries(cal)) {
      const star = dayData.is_golden_day ? " 🌟 (DÍA ESTRELLA RECOMENDADO)" : "";
      console.log(`### 📅 ${dayData.day_name}${star}\n`);
      for (const h of dayData.highlights || []) {
        const chBadge = h.channel.includes("presencial") ? (h.channel.includes("online") ? "🌐 Online + 🏪 Presencial" : "🏪 Solo Presencial") : "🌐 Solo Online / App";
        console.log(`- **${h.title}** [${chBadge}]`);
        console.log(`  - 🎁 **Beneficio:** ${h.discount}`);
        console.log(`  - 💳 **Medio de pago:** ${h.payment}`);
        console.log(`  - 💡 *Nota:* ${h.notes}\n`);
      }
    }
    return;
  }

  if (sub === "promo-card") {
    const store = rest[0]?.toLowerCase();
    if (!store) {
      console.error("Uso: node scripts/super_cli.mjs promo-card <coto|carrefour|dia|masonline|disco> --pct <0.20> --cap <8000> --label '<texto>' [--condition '<texto>']");
      process.exit(1);
    }
    const mp = loadMediosPago();
    mp.theoretical_card_promos = mp.theoretical_card_promos || {};
    const pctRaw = parseFloat(getFlag(rest, "--pct", "0"));
    const cap = parseFloat(getFlag(rest, "--cap", "0"));
    const label = getFlag(rest, "--label", "");
    const cond = getFlag(rest, "--condition", "");
    const pct = pctRaw > 1 ? pctRaw / 100 : pctRaw;
    mp.theoretical_card_promos[store] = {
      label: label || mp.theoretical_card_promos[store]?.label || `Promo ${Math.round(pct * 100)}%`,
      best_pct: pct,
      cap_ars: cap,
      condition: cond || mp.theoretical_card_promos[store]?.condition || "",
      last_updated_utc: new Date().toISOString(),
    };
    saveMediosPago(mp);
    console.log(`✅ Promoción teórica de tarjeta actualizada para '${store}': ${Math.round(pct * 100)}% (Tope: $${cap}). Label: "${mp.theoretical_card_promos[store].label}"`);
    return;
  }

  if (sub === "promo-day") {
    const dayKey = rest[0]?.toLowerCase();
    if (!dayKey) {
      console.error("Uso: node scripts/super_cli.mjs promo-day <lunes|martes|miercoles|jueves|viernes|sabado_domingo> --store <store> --title '<titulo>' --discount '<descuento>' --payment '<medio>' [--channel '<online_y_presencial|presencial|online>'] [--notes '<notas>'] [--golden]");
      process.exit(1);
    }
    const mp = loadMediosPago();
    mp.weekly_calendar = mp.weekly_calendar || {};
    if (!mp.weekly_calendar[dayKey]) {
      mp.weekly_calendar[dayKey] = {
        day_name: dayKey.charAt(0).toUpperCase() + dayKey.slice(1),
        highlights: [],
      };
    }
    if (hasFlag(rest, "--golden")) {
      mp.weekly_calendar[dayKey].is_golden_day = true;
    }
    const store = getFlag(rest, "--store", "all").toLowerCase();
    const title = getFlag(rest, "--title", "");
    const discount = getFlag(rest, "--discount", "");
    const payment = getFlag(rest, "--payment", "");
    const channel = getFlag(rest, "--channel", "online_y_presencial");
    const notes = getFlag(rest, "--notes", "");

    const hl = mp.weekly_calendar[dayKey].highlights || [];
    const idx = hl.findIndex((h) => h.store === store && (!title || h.title.toLowerCase() === title.toLowerCase()));
    const newEntry = {
      store,
      channel,
      title: title || `${store.toUpperCase()} Promo`,
      discount,
      payment,
      notes,
    };
    if (idx >= 0) {
      hl[idx] = newEntry;
    } else {
      hl.push(newEntry);
    }
    mp.weekly_calendar[dayKey].highlights = hl;
    saveMediosPago(mp);
    console.log(`✅ Calendario semanal actualizado para '${dayKey}' (${store}): ${discount} (${payment}).`);
    return;
  }

  if (sub === "search") {
    const query = rest[0] || "";
    const storesStr = getFlag(rest, "--stores");
    const includeVital = hasFlag(rest, "--vital") || hasFlag(rest, "--mayorista") || hasFlag(rest, "--all");
    const baseStores = storesStr ? storesStr.split(",").map((s) => s.trim()) : ALL_STORES;
    const stores = includeVital && !baseStores.includes("vital") ? [...baseStores, "vital"] : baseStores;
    const limit = parseInt(getFlag(rest, "--limit", "6"), 10);
    const res = await searchAllStores({ query, stores, limit });
    if (hasFlag(rest, "--json")) {
      console.log(JSON.stringify(res, null, 2));
      return;
    }
    for (const st of stores) {
      const items = res[st] || [];
      console.log(`\n=== ${STORE_NAMES[st] || st} (${items.length} resultados) ===`);
      items.forEach((it, i) => {
        if (it.error) {
          console.log(`  [ERROR] ${it.error}`);
          return;
        }
        const promos = it.promos?.length ? ` | Promos: ${it.promos.join(", ")}` : "";
        const uprice = it.unit_price ? ` ($${it.unit_price}/${it.unit_base})` : "";
        console.log(
          `  ${i + 1}. ${it.name} [${it.brand || ""}] -> $${fmtMoney(it.price, 2)}${uprice} (Lista: $${fmtMoney(it.list_price, 2)}) | EAN: ${it.ean || "N/A"} | SKU: ${it.sku}${promos}`
        );
      });
    }
    return;
  }

  if (sub === "ean") {
    const ean = rest[0] || "";
    const storesStr = getFlag(rest, "--stores");
    const stores = storesStr ? storesStr.split(",").map((s) => s.trim()) : SEARCHABLE_STORES;
    const res = await searchAllStores({ ean, stores, limit: 3 });
    if (hasFlag(rest, "--json")) {
      console.log(JSON.stringify(res, null, 2));
      return;
    }
    console.log(`\n=== Búsqueda exacta por código de barras EAN: ${ean} ===`);
    for (const st of stores) {
      const items = (res[st] || []).filter((x) => !x.error);
      if (items.length === 0) {
        console.log(`  - ${STORE_NAMES[st] || st}: Sin coincidencias`);
      } else {
        const it = items[0];
        const promos = it.promos?.length ? ` (${it.promos.join(", ")})` : "";
        console.log(`  - ${STORE_NAMES[st] || st}: $${fmtMoney(it.price, 2)}${promos} -> ${it.name} [SKU: ${it.sku}]`);
      }
    }
    return;
  }

  if (sub === "compare") {
    const storesStr = getFlag(rest, "--stores");
    const includeVital = hasFlag(rest, "--vital") || hasFlag(rest, "--mayorista");
    const baseStores = storesStr ? storesStr.split(",").map((s) => s.trim()) : ALL_STORES;
    const stores = includeVital && !baseStores.includes("vital") ? [...baseStores, "vital"] : baseStores;
    const itemsStr = getFlag(rest, "--items");
    const fileStr = getFlag(rest, "--file", path.join(CONTEXT_DIR, "lista_actual.md"));
    let rawItems = [];

    if (itemsStr) {
      rawItems = itemsStr.split(/(?<!\d),(?!\d)|[;\n]/).map((x) => x.trim()).filter(Boolean);
    } else if (fs.existsSync(fileStr)) {
      const lines = fs.readFileSync(fileStr, "utf8").split(/\r?\n/);
      for (const line of lines) {
        const s = line.trim();
        if (!s || s.startsWith("#") || s.startsWith(">")) continue;
        if (/^[-*•\d]/.test(s)) rawItems.push(s);
      }
    }

    if (rawItems.length === 0) {
      console.error("No se encontraron ítems para comparar.");
      process.exit(1);
    }

    const report = await compareShoppingList(rawItems, stores, true);
    if (hasFlag(rest, "--json")) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      printMarkdownComparison(report, stores);
      console.log("\n🌐 **Panel Web Interactivo y Carrito 1-Clic:** http://localhost:3456 *(iniciá con `npm run web` o `node scripts/super_cli.mjs web`)*");
    }
    if (hasFlag(rest, "--web")) {
      const port = parseInt(getFlag(rest, "--port", "3456"), 10) || 3456;
      const { startWebServer } = await import("./web_server.mjs");
      await startWebServer({ port });
    }
    return;
  }

  if (sub === "learn") {
    const key = rest[0];
    const ean = rest[1];
    const name = getFlag(rest, "--name", key);
    const query = getFlag(rest, "--query", name);
    const brandsStr = getFlag(rest, "--brands", "");
    const aliasesStr = getFlag(rest, "--aliases", "");

    const catalog = loadCatalog();
    catalog.items = catalog.items || {};
    const entry = catalog.items[key] || {
      canonical_name: name,
      ean,
      search_query: query,
      tier_policy: "flexible_brands",
      preferred_brands: [],
      acceptable_brands: [],
      must_contain: [],
      exclude_terms: [],
      aliases: [],
    };
    entry.ean = ean;
    if (name) entry.canonical_name = name;
    if (query) entry.search_query = query;
    if (brandsStr) entry.preferred_brands = brandsStr.split(",").map((b) => b.trim()).filter(Boolean);
    if (aliasesStr) {
      const newAliases = aliasesStr.split(",").map((a) => a.trim()).filter(Boolean);
      entry.aliases = [...new Set([...(entry.aliases || []), ...newAliases])];
    }
    catalog.items[key] = entry;
    saveCatalog(catalog);
    console.log(`Catálogo actualizado: [${key}] -> EAN ${ean} (${entry.canonical_name})`);
    return;
  }

  if (sub === "prefer") {
    const key = rest[0];
    const catalog = loadCatalog();
    catalog.items = catalog.items || {};
    const entry = catalog.items[key] || {
      canonical_name: getFlag(rest, "--name") || key.replaceAll("_", " "),
      ean: getFlag(rest, "--ean"),
      search_query: getFlag(rest, "--query") || getFlag(rest, "--name") || key.replaceAll("_", " "),
      tier_policy: "flexible_brands",
      preferred_brands: [],
      acceptable_brands: [],
      must_contain: [],
      exclude_terms: [],
      aliases: [key.replaceAll("_", " ")],
      decision_notes: "",
    };

    const name = getFlag(rest, "--name");
    const ean = getFlag(rest, "--ean");
    const query = getFlag(rest, "--query");
    const policy = getFlag(rest, "--policy");
    const preferred = getFlag(rest, "--preferred");
    const acceptable = getFlag(rest, "--acceptable");
    const mustContain = getFlag(rest, "--must-contain");
    const exclude = getFlag(rest, "--exclude");
    const aliases = getFlag(rest, "--aliases");
    const notes = getFlag(rest, "--notes");

    if (name) entry.canonical_name = name;
    if (ean) entry.ean = ean;
    if (query) entry.search_query = query;
    if (policy) entry.tier_policy = policy;
    if (preferred !== null) {
      entry.preferred_brands = preferred.split(",").map((x) => x.trim()).filter(Boolean);
    }
    if (acceptable !== null) {
      entry.acceptable_brands = acceptable.split(",").map((x) => x.trim()).filter(Boolean);
    } else if (preferred !== null && (!entry.acceptable_brands || entry.acceptable_brands.length === 0)) {
      entry.acceptable_brands = [...entry.preferred_brands];
    }
    if (mustContain !== null) {
      entry.must_contain = mustContain.split(",").map((x) => x.trim()).filter(Boolean);
    }
    if (exclude !== null) {
      entry.exclude_terms = [...new Set([...(entry.exclude_terms || []), ...exclude.split(",").map((x) => x.trim()).filter(Boolean)])];
    }
    if (aliases !== null) {
      entry.aliases = [...new Set([...(entry.aliases || []), ...aliases.split(",").map((x) => x.trim()).filter(Boolean)])];
    }
    if (notes) entry.decision_notes = notes;

    catalog.items[key] = entry;
    saveCatalog(catalog);
    console.log(
      `✅ Preferencia guardada en context/catalogo_canonico.json: [${key}] (${entry.canonical_name}) | Política: ${entry.tier_policy} | Marcas pref: ${JSON.stringify(entry.preferred_brands)} | Excluir: ${JSON.stringify(entry.exclude_terms)}`
    );
    return;
  }

  if (sub === "remember") {
    const pruneId = getFlag(rest, "--prune");
    if (pruneId) {
      const reason = getFlag(rest, "--reason", "Obsoleto o reemplazado");
      const tomb = pruneLesson(pruneId, reason);
      console.log(`Tombstone registrado: ${tomb.id} -> invalida ${pruneId}`);
      return;
    }
    if (hasFlag(rest, "--list") || !rest[0] || rest[0].startsWith("--")) {
      const act = activeLessons();
      console.log(`\n=== Lecciones Operativas Activas (${act.length}) ===`);
      for (const r of act) {
        const pin = (r.tags || []).includes("pinned") ? "📌 " : "";
        console.log(`- [${r.id}] ${pin}(${String(r.store || "").toUpperCase()} / ${r.category}): ${r.insight}`);
      }
      return;
    }
    const insight = rest[0];
    const store = getFlag(rest, "--store", "GLOBAL");
    const category = getFlag(rest, "--category", "GENERAL");
    const tagsStr = getFlag(rest, "--tags", "");
    const tags = tagsStr ? tagsStr.split(",").map((t) => t.trim()).filter(Boolean) : [];
    const correctsId = getFlag(rest, "--corrects");
    const pinned = hasFlag(rest, "--pin");

    const rec = addLesson({ insight, store, category, tags, correctsId, pinned });
    console.log(`Lección registrada en logs/shopping_insights.jsonl: [${rec.id}] (${rec.store.toUpperCase()}/${rec.category})`);
    return;
  }

  if (sub === "prime") {
    const listFile = getFlag(rest, "--file", path.join(CONTEXT_DIR, "lista_actual.md"));
    const budget = parseInt(getFlag(rest, "--budget", "8000"), 10);
    const catalog = loadCatalog();
    const mp = loadMediosPago();
    const rawItems = [];

    if (fs.existsSync(listFile)) {
      for (const line of fs.readFileSync(listFile, "utf8").split(/\r?\n/)) {
        const s = line.trim();
        if (!s || s.startsWith("#") || s.startsWith(">")) continue;
        if (/^[-*•\d]/.test(s)) rawItems.push(s);
      }
    }

    const resolved = rawItems.map((x) => resolveCanonicalItem(x, catalog));
    const queryTerms = [];
    for (const r of resolved) {
      queryTerms.push(...normalizeText(r.display_name).split(" ").filter(Boolean));
      for (const b of r.preferred_brands || []) queryTerms.push(normalizeText(b));
    }

    const lessonsPack = selectLessonsForBrief({
      stores: ALL_STORES,
      queryTerms,
      maxLessons: 15,
      maxBytes: Math.floor(budget / 2),
    });

    const prefsPath = path.join(CONTEXT_DIR, "preferencias.md");
    const prefsSummary = fs.existsSync(prefsPath) ? fs.readFileSync(prefsPath, "utf8").slice(0, 2000) : "";

    const consumptionProfiles = {};
    for (const [k, v] of Object.entries(catalog.items || {})) {
      if (v.consumption_profile) {
        consumptionProfiles[k] = {
          canonical_name: v.canonical_name,
          ...v.consumption_profile,
        };
      }
    }

    const brief = {
      generated_at_utc: new Date().toISOString().replace(/\.\d{3}Z$/, " UTC").replace("T", " "),
      active_shopping_list: resolved,
      user_preferences_md: prefsSummary,
      owned_payment_methods: mp.owned_payment_methods || [],
      owned_memberships: mp.owned_memberships || [],
      consumption_profiles: consumptionProfiles,
      operational_lessons: lessonsPack,
    };

    atomicWriteJson(PRIMED_BRIEF_PATH, brief);
    console.log(`✅ Context Pack generado en ${PRIMED_BRIEF_PATH}`);
    console.log(`   - Ítems en lista activa: ${resolved.length}`);
    console.log(`   - Perfiles de consumo habituales: ${Object.keys(consumptionProfiles).length}`);
    console.log(
      `   - Lecciones inyectadas: ${lessonsPack.selected_count} (${lessonsPack.used_bytes} bytes, ${lessonsPack.dropped_ids.length} descartadas)`
    );
    return;
  }

  if (sub === "purchase" || sub === "consumption") {
    const catalog = loadCatalog();
    catalog.items = catalog.items || {};
    const existingPurchases = [];
    if (fs.existsSync(PURCHASE_HISTORY_PATH)) {
      for (const line of fs.readFileSync(PURCHASE_HISTORY_PATH, "utf8").split(/\r?\n/)) {
        if (!line.trim()) continue;
        try {
          existingPurchases.push(JSON.parse(line));
        } catch {}
      }
    }

    if (sub === "consumption" || hasFlag(rest, "--list") || (!getFlag(rest, "--item") && !getFlag(rest, "--items"))) {
      console.log(`\n=== 📦 Perfil de Consumos Usuales e Historial de Compras (${existingPurchases.length} registros) ===\n`);
      console.log("| Producto Canónico | Cant. Usual | Última Compra | Súper | Últ. Precio Unit. | Variación vs Ant. | Modo | Motivo / Nota de Elección |");
      console.log("|---|---|---|---|---|---|---|---|");
      for (const [key, entry] of Object.entries(catalog.items)) {
        const cp = entry.consumption_profile || {};
        const uQty = cp.usual_qty ? `${cp.usual_qty} u.` : "-";
        const lastDate = cp.last_purchased_utc ? cp.last_purchased_utc.slice(0, 10) : "-";
        const cadStr = cp.avg_days_between_purchases ? ` *(~c/${cp.avg_days_between_purchases}d)*` : "";
        const stName = cp.last_store ? STORE_NAMES[cp.last_store] || cp.last_store : "-";
        const pStr = cp.last_unit_price ? `**$${fmtMoney(cp.last_unit_price, 2)}**` : "-";
        const deltaStr = cp.last_price_delta_pct !== undefined && cp.last_price_delta_pct !== null
          ? cp.last_price_delta_pct > 0
            ? `📈 +${cp.last_price_delta_pct}%`
            : cp.last_price_delta_pct < 0
            ? `📉 ${cp.last_price_delta_pct}%`
            : `= 0%`
          : "-";
        const modeStr = cp.last_mode === "stockeo" ? "📦 Stockeo" : cp.last_mode === "reposicion" ? "🔄 Reposición" : "-";
        const reasonStr = cp.last_reason || entry.decision_notes?.slice(0, 70) || "-";
        console.log(
          `| ${entry.canonical_name || key} | **${uQty}**${cadStr} | ${lastDate} | ${stName} | ${pStr} | ${deltaStr} | ${modeStr} | ${reasonStr} |`
        );
      }

      if (existingPurchases.length > 0) {
        console.log("\n### 🧾 Últimas Compras Registradas (`logs/purchase_history.jsonl`)\n");
        for (const p of existingPurchases.slice(-15)) {
          const modeTag = p.mode ? ` [${p.mode.toUpperCase()}]` : "";
          const reasonTag = p.reason ? ` — 💬 "${p.reason}"` : "";
          const payTag = p.payment ? ` (${p.payment})` : "";
          console.log(
            `- \`${p.timestamp_utc}\` | **${STORE_NAMES[p.store] || p.store}**${payTag} | **${p.qty}x** ${p.name} @ **$${fmtMoney(p.unit_price, 2)} c/u** (Subtotal: $${fmtMoney(p.subtotal, 2)})${modeTag}${reasonTag}`
          );
        }
      }
      return;
    }

    const store = (getFlag(rest, "--store", "coto") || "coto").toLowerCase();
    const mode = getFlag(rest, "--mode", null); // "reposicion" | "stockeo" | null
    const reason = getFlag(rest, "--reason", "");
    const payment = getFlag(rest, "--payment", "");
    const totalTicket = getFlag(rest, "--total", null);
    const netTicket = getFlag(rest, "--net", null);
    const singleItem = getFlag(rest, "--item");
    const multiItems = getFlag(rest, "--items");
    const userDate = getFlag(rest, "--date");
    const nowIso = userDate ? new Date(userDate).toISOString() : new Date().toISOString();
    const nowUtc = nowIso.replace(/\.\d{3}Z$/, " UTC").replace("T", " ");

    const rawPurchaseEntries = [];
    if (singleItem) {
      const q = parseInt(getFlag(rest, "--qty", "1"), 10) || 1;
      const p = parseFloat(String(getFlag(rest, "--price", "0")).replace(",", ".")) || 0;
      rawPurchaseEntries.push({ rawName: singleItem, qty: q, unitPrice: p, itemMode: mode, itemReason: reason });
    }
    if (multiItems) {
      const parts = multiItems.split(/;|\r?\n/).map((s) => s.trim()).filter(Boolean);
      for (const part of parts) {
        // Formats supported: "2x Leche Protein @ 2079 [stockeo: estaba en oferta]" or "1 Lavandina Ayudin 4L $4690"
        let text = part;
        let itemReason = reason;
        let itemMode = mode;
        const noteMatch = text.match(/\[(.*?)\]/);
        if (noteMatch) {
          const inside = noteMatch[1].trim();
          if (inside.toLowerCase().startsWith("stockeo")) {
            itemMode = "stockeo";
            itemReason = inside.replace(/^stockeo:?\s*/i, "").trim() || itemReason;
          } else if (inside.toLowerCase().startsWith("reposicion") || inside.toLowerCase().startsWith("reposición")) {
            itemMode = "reposicion";
            itemReason = inside.replace(/^reposici[oó]n:?\s*/i, "").trim() || itemReason;
          } else {
            itemReason = inside;
          }
          text = text.replace(noteMatch[0], "").trim();
        }
        let unitPrice = 0;
        const priceMatch = text.match(/(?:@|\$)\s*(\d+(?:[.,]\d+)?)\s*$/);
        if (priceMatch) {
          unitPrice = parseFloat(priceMatch[1].replace(",", "."));
          text = text.slice(0, priceMatch.index).trim();
        }
        const [qty, cleanName] = parseLineQty(text);
        rawPurchaseEntries.push({ rawName: cleanName, qty, unitPrice, itemMode, itemReason });
      }
    }

    console.log(`\n=== 🧾 Registro de Compra Real en ${STORE_NAMES[store] || store} (${nowUtc}) ===\n`);
    const debriefQuestions = [];
    let sumSubtotal = 0;

    let latestComp = null;
    if (fs.existsSync(LATEST_COMP_PATH)) {
      try {
        latestComp = JSON.parse(fs.readFileSync(LATEST_COMP_PATH, "utf8"));
      } catch {}
    }
    const driftPatternsDetected = [];

    for (const itemObj of rawPurchaseEntries) {
      const resolved = resolveCanonicalItem(`${itemObj.qty}x ${itemObj.rawName}`, catalog);
      const cKey = resolved.canonical_key;
      const eanMain = resolved.ean ? String(resolved.ean).split(",")[0].trim() : "";
      const prevForThisItem = existingPurchases.filter(
        (p) => (cKey && p.canonical_key === cKey) || normalizeText(p.name) === normalizeText(itemObj.rawName)
      );
      const lastPrev = prevForThisItem.length > 0 ? prevForThisItem[prevForThisItem.length - 1] : null;

      let deltaPct = null;
      let deltaMsg = "🆕 Primera compra registrada de este producto";
      if (lastPrev && lastPrev.unit_price > 0 && itemObj.unitPrice > 0) {
        const diff = itemObj.unitPrice - lastPrev.unit_price;
        deltaPct = Number(((diff / lastPrev.unit_price) * 100).toFixed(1));
        const sign = diff > 0 ? "+" : "";
        const icon = diff > 0 ? "📈" : diff < 0 ? "📉" : "=";
        deltaMsg = `${icon} ${sign}$${fmtMoney(diff, 2)} (${sign}${deltaPct}%) vs última compra ($${fmtMoney(lastPrev.unit_price, 2)} en ${STORE_NAMES[lastPrev.store] || lastPrev.store} el ${lastPrev.timestamp_utc.slice(0, 10)})`;
      }

      // Buscar precio cotizado al momento de armar la lista
      let quotedProd = null;
      let quotedAtUtc = latestComp?.timestamp_utc || null;
      if (latestComp?.rows) {
        for (const r of latestComp.rows) {
          const matchKey = cKey && r.requested?.canonical_key === cKey;
          const matchEan = eanMain && (r.discovered_ean === eanMain || String(r.requested?.ean || "").includes(eanMain));
          const matchName = normalizeText(r.requested?.raw || "").includes(normalizeText(itemObj.rawName)) ||
                            normalizeText(itemObj.rawName).includes(normalizeText(r.requested?.raw || ""));
          if (matchKey || matchEan || matchName) {
            quotedProd = r.stores?.[store] || null;
            if (quotedProd) break;
          }
        }
      }

      let driftDiff = null;
      let driftDeltaPct = null;
      let driftMsg = null;
      if (quotedProd && quotedProd.price > 0 && itemObj.unitPrice > 0) {
        driftDiff = Number((itemObj.unitPrice - quotedProd.price).toFixed(2));
        driftDeltaPct = Number(((driftDiff / quotedProd.price) * 100).toFixed(1));
        const qDateStr = quotedAtUtc ? quotedAtUtc.slice(0, 16) : "lista";
        if (driftDiff === 0) {
          driftMsg = `⚖️ $0.00 (0.0%) vs lista cotizada ($${fmtMoney(quotedProd.price, 2)} el ${qDateStr}) — Precio idéntico`;
        } else if (driftDiff > 0) {
          driftMsg = `⚠️ 📈 +$${fmtMoney(driftDiff, 2)} (+${driftDeltaPct}%) vs lista cotizada ($${fmtMoney(quotedProd.price, 2)} el ${qDateStr}) ➔ ¡AUMENTÓ AL COMPRAR!`;
        } else {
          driftMsg = `🎁 📉 -$${fmtMoney(Math.abs(driftDiff), 2)} (${driftDeltaPct}%) vs lista cotizada ($${fmtMoney(quotedProd.price, 2)} el ${qDateStr}) ➔ ¡BAJÓ AL COMPRAR!`;
        }

        if (Math.abs(driftDeltaPct) >= 0.5) {
          const itemTag = resolved.display_name || itemObj.rawName;
          const dir = driftDiff > 0 ? "aumento" : "baja";
          const patternMsg = `Variación Lista vs Compra en ${STORE_NAMES[store] || store}: ${itemTag} tuvo ${dir} de ${Math.abs(driftDeltaPct)}% ($${fmtMoney(quotedProd.price, 2)} cotizado ➔ $${fmtMoney(itemObj.unitPrice, 2)} pagado).`;
          driftPatternsDetected.push({
            item: itemTag,
            store,
            quoted_price: quotedProd.price,
            paid_price: itemObj.unitPrice,
            delta_pct: driftDeltaPct,
            delta_ars: driftDiff,
            quoted_at: quotedAtUtc,
            pattern_msg: patternMsg,
          });
        }
      }

      const subtotal = Number((itemObj.unitPrice * itemObj.qty).toFixed(2));
      sumSubtotal += subtotal;

      const record = {
        timestamp_utc: nowUtc,
        store,
        canonical_key: cKey,
        ean: eanMain,
        name: itemObj.rawName,
        canonical_name: resolved.display_name,
        qty: itemObj.qty,
        unit_price: itemObj.unitPrice,
        subtotal,
        mode: itemObj.itemMode || null,
        reason: itemObj.itemReason || "",
        payment: payment || "",
        total_ticket_ars: totalTicket ? parseFloat(totalTicket) : null,
        net_ticket_ars: netTicket ? parseFloat(netTicket) : null,
        quoted_unit_price: quotedProd ? quotedProd.price : null,
        quoted_at_utc: quotedProd ? quotedAtUtc : null,
        drift_delta_ars: driftDiff,
        drift_delta_pct: driftDeltaPct,
      };

      atomicAppendJsonl(PURCHASE_HISTORY_PATH, record);
      if (itemObj.unitPrice > 0) {
        atomicAppendJsonl(SNAPSHOTS_PATH, {
          timestamp_utc: nowUtc,
          store,
          ean: eanMain,
          sku: "user_purchase",
          name: itemObj.rawName,
          price: itemObj.unitPrice,
          list_price: itemObj.unitPrice,
          unit_price: null,
          unit_base: null,
          promos: itemObj.itemMode ? [`COMPRA_REAL:${itemObj.itemMode.toUpperCase()}`] : ["COMPRA_REAL"],
          event: "PURCHASE_REAL",
        });
      }

      if (cKey && catalog.items[cKey]) {
        const entry = catalog.items[cKey];
        const prevProfile = entry.consumption_profile || {};
        const allQtys = [...prevForThisItem.map((p) => p.qty), itemObj.qty];
        const avgQty = Math.round(allQtys.reduce((a, b) => a + b, 0) / allQtys.length);

        let avgDays = prevProfile.avg_days_between_purchases || null;
        if (lastPrev?.timestamp_utc) {
          const tPrev = Date.parse(lastPrev.timestamp_utc.replace(" UTC", "Z").replace(" ", "T"));
          const tNow = Date.parse(nowIso);
          if (!Number.isNaN(tPrev) && tNow > tPrev) {
            const daysDiff = Math.max(1, Math.round((tNow - tPrev) / (1000 * 60 * 60 * 24)));
            avgDays = avgDays ? Math.round((avgDays + daysDiff) / 2) : daysDiff;
          }
        }

        entry.consumption_profile = {
          usual_qty: avgQty,
          total_purchases: allQtys.length,
          last_purchased_utc: nowUtc,
          last_store: store,
          last_qty: itemObj.qty,
          last_unit_price: itemObj.unitPrice,
          last_price_delta_pct: deltaPct,
          last_mode: itemObj.itemMode || prevProfile.last_mode || null,
          last_reason: itemObj.itemReason || prevProfile.last_reason || "",
          avg_days_between_purchases: avgDays,
        };
      }

      console.log(
        `✅ **${itemObj.qty}x ${itemObj.rawName}** (${resolved.display_name}) — Unitario: **$${fmtMoney(itemObj.unitPrice, 2)}** | Subtotal: **$${fmtMoney(subtotal, 2)}**`
      );
      if (driftMsg) {
        console.log(`   ↳ 📋 ${driftMsg}`);
      }
      console.log(`   ↳ 🔄 ${deltaMsg}`);

      if (!itemObj.itemMode) {
        debriefQuestions.push(
          `📦 **${itemObj.rawName} (${itemObj.qty} u.):** ¿Compraste esta cantidad por **reposición** (se te había terminado) o para **stockearte** aprovechando el precio?`
        );
      }
      if (!itemObj.itemReason) {
        const normBought = normalizeText(itemObj.rawName);
        const normCanon = normalizeText(resolved.display_name);
        if (cKey && normBought !== normCanon) {
          debriefQuestions.push(
            `🔍 **Elección de presentación/marca en '${itemObj.rawName}':** ¿Qué te llevó a elegir esta opción específica (precio en góndola, falta de stock de la otra, tamaño o gusto)?`
          );
        }
      }
    }

    saveCatalog(catalog);
    console.log(`\n💰 **Subtotal ítems registrados:** $${fmtMoney(sumSubtotal, 2)}` + (totalTicket ? ` | **Total Ticket:** $${fmtMoney(parseFloat(totalTicket), 2)}` : "") + (netTicket ? ` | **Neto Final c/Reintegro:** $${fmtMoney(parseFloat(netTicket), 2)}` : ""));

    if (driftPatternsDetected.length > 0) {
      console.log("\n### 🔍 Detección de Patrones de Precios (Lista Cotizada vs. Compra Real)\n");
      for (const dp of driftPatternsDetected) {
        console.log(`- **${dp.item}** en **${STORE_NAMES[dp.store] || dp.store}**: ${dp.pattern_msg}`);
        if (Math.abs(dp.delta_pct) >= 2.0) {
          try {
            addLesson({
              insight: dp.pattern_msg,
              store: dp.store,
              category: "DRIFT",
              tags: ["drift", dp.store, "precio_cambiante"],
            });
          } catch {}
        }
      }
    }

    if (debriefQuestions.length > 0) {
      console.log("\n### 💬 Preguntas de Aprendizaje Post-Compra (para afinar tu perfil de consumo)");
      for (const q of debriefQuestions) {
        console.log(`- ${q}`);
      }
    }
    return;
  }

  if (sub === "history") {
    const query = (rest[0] || "").trim().toLowerCase();
    if (!fs.existsSync(SNAPSHOTS_PATH)) {
      console.log("Aún no existe historial en logs/price_snapshots.jsonl.");
      return;
    }
    const matches = [];
    for (const line of fs.readFileSync(SNAPSHOTS_PATH, "utf8").split(/\r?\n/)) {
      if (!line.trim()) continue;
      try {
        const rec = JSON.parse(line);
        if (rec.ean === query || String(rec.name || "").toLowerCase().includes(query)) {
          matches.push(rec);
        }
      } catch {}
    }
    console.log(`\n=== Historial de Precios para '${rest[0]}' (${matches.length} registros) ===`);
    for (const m of matches.slice(-25)) {
      const promos = m.promos?.length ? ` [${m.promos.join(", ")}]` : "";
      console.log(
        `  ${m.timestamp_utc} | ${(STORE_NAMES[m.store] || m.store).padEnd(14)} | $${fmtMoney(m.price, 2).padStart(9)} (Lista: $${fmtMoney(m.list_price, 2)}) | EAN: ${m.ean} | ${m.name}${promos}`
      );
    }
    return;
  }

  if (sub === "promos") {
    const mp = loadMediosPago();
    const myKeywords = (mp.owned_payment_methods || []).flatMap((m) => m.keywords || []);
    console.log("\n=== 💳 Promociones Bancarias y Billeteras en Vivo (Jina Reader) ===");
    console.log(`Filtrando por tus medios: ${(mp.owned_payment_methods || []).map((m) => m.name).join(" | ")}\n`);

    try {
      const jinaUrl = "https://r.jina.ai/https://www.carrefour.com.ar/descuentos-bancarios";
      const resp = await fetch(jinaUrl, {
        headers: { Accept: "text/plain", "User-Agent": HEADERS["User-Agent"] },
        signal: AbortSignal.timeout(15000),
      });
      if (resp.ok) {
        const md = await resp.text();
        const cards = md.split(/Comprando en:/i).slice(1);
        console.log("📌 [Carrefour — /descuentos-bancarios vía Jina Reader]:");
        let hits = 0;
        for (const card of cards) {
          const [headerPart, legalPart = ""] = card.split(/Ver legal/i);
          const cleanHeader = headerPart
            .split(/\r?\n/)
            .map((l) => l.trim())
            .filter((l) => l && !l.startsWith("![Image"))
            .join(" — ");
          const hLower = cleanHeader.toLowerCase();
          const isAllMethods = hLower.includes("todos los medios de pago");
          if ((myKeywords.some((k) => hLower.includes(k)) || isAllMethods) && isPromoAllowed(cleanHeader)) {
            const legalFirstLine = legalPart
              .trim()
              .split(/\r?\n/)
              .find((l) => l.trim().length > 20) || "";
            console.log(`  - ${cleanHeader}`);
            if (legalFirstLine) {
              console.log(`    ↳ Legal: ${legalFirstLine.slice(0, 180)}...`);
            }
            hits++;
          }
        }
        if (hits === 0) console.log("  - Sin coincidencias directas en el texto renderizado hoy.");
      }
    } catch (err) {
      console.log(`  [WARN] Error consultando Jina Reader: ${err.message}`);
    }

    try {
      const branchId = mp?.location?.vital_branch_id || null;
      const branchName = mp?.location?.vital_branch_name || mp?.location?.city || "Todas las sucursales";
      const rVital = await fetch("https://www.vital.com.ar/ofertas/", {
        headers: HEADERS,
        signal: AbortSignal.timeout(10000),
      });
      if (rVital.ok) {
        const htmlV = await rVital.text();
        const mFolletos = htmlV.match(/var folletos = (\[[\s\S]*?\]);/);
        if (mFolletos) {
          const folletos = JSON.parse(mFolletos[1]);
          const branchFolletos = branchId
            ? folletos.filter((f) => (f.sucursales || []).includes(branchId))
            : folletos.slice(0, 6);
          const idSuffix = branchId ? ` (id=${branchId})` : "";
          console.log(
            `\n📌 [Supermayorista Vital — ${branchName}${idSuffix}: ${branchFolletos.length} folletos vigentes]:`
          );
          for (const f of branchFolletos) {
            console.log(`  - [${f.date}] ${f.name} -> ${f.file || f.thumbnail}`);
          }
        }
      }
    } catch (err) {
      console.log(`  [WARN] Error consultando Vital: ${err.message}`);
    }

    try {
      const rNini = await fetch("https://www.nini.com.ar/revistaonline", {
        headers: HEADERS,
        signal: AbortSignal.timeout(10000),
      });
      if (rNini.ok) {
        const htmlN = await rNini.text();
        const pdfMatch = htmlN.match(/https:\/\/www\.nini\.com\.ar\/img\/revistas\/[^"'\s]+\.pdf/i);
        const pages = [...new Set([...htmlN.matchAll(/https:\/\/www\.nini\.com\.ar\/img\/revistas\/[^"'\s]+\.jpg/gi)].map((m) => m[0]))];
        console.log(`\n📌 [Mayorista Nini — Revista Semanal (${pages.length} páginas)]:`);
        if (pdfMatch) console.log(`  - PDF Semanal: ${pdfMatch[0]}`);
        if (pages.length) console.log(`  - Páginas JPG: ${pages[0]} ... ${pages[pages.length - 1]}`);
      }
    } catch (err) {
      console.log(`  [WARN] Error consultando Nini: ${err.message}`);
    }

    try {
      const rMaxi = await fetch("https://maxiconsumo.com", {
        headers: HEADERS,
        signal: AbortSignal.timeout(10000),
      });
      if (rMaxi.ok) {
        const maxiLabel = mp?.location?.maxiconsumo_branch_name
          ? ` — Sucursal ${mp.location.maxiconsumo_branch_name}`
          : "";
        console.log(`\n📌 [Mayorista Maxiconsumo${maxiLabel}]:`);
        console.log(`  - Tienda Online Mayorista: https://maxiconsumo.com`);
        console.log(`  - Folleto y Ofertas: https://maxiconsumo.com/sucursal_capital/ofertas`);
      }
    } catch (err) {
      console.log(`  [WARN] Error consultando Maxiconsumo: ${err.message}`);
    }
    return;
  }

  if (sub === "drift") {
    if (!fs.existsSync(PURCHASE_HISTORY_PATH)) {
      console.log("Aún no hay compras registradas en logs/purchase_history.jsonl.");
      return;
    }
    const lines = fs.readFileSync(PURCHASE_HISTORY_PATH, "utf8").split(/\r?\n/).filter(Boolean);
    const driftRecords = [];
    for (const l of lines) {
      try {
        const p = JSON.parse(l);
        if (p.drift_delta_pct !== undefined && p.drift_delta_pct !== null) {
          driftRecords.push(p);
        }
      } catch {}
    }
    if (driftRecords.length === 0) {
      console.log("\n📊 No se registraron variaciones entre cotizaciones y compras reales aún (o son compras anteriores al tracking de drift).");
      return;
    }
    console.log(`\n=== 📊 Historial de Variaciones y Detección de Patrones: Lista Cotizada vs. Compra Real (${driftRecords.length} registros) ===\n`);
    console.log("| Fecha Compra | Súper | Producto | Precio en Lista | Precio Pagado | Variación Δ% ($) | Diagnóstico / Patrón |");
    console.log("|---|---|---|---|---|---|---|");
    for (const d of driftRecords) {
      const stName = STORE_NAMES[d.store] || d.store;
      const qPrice = d.quoted_unit_price ? `$${fmtMoney(d.quoted_unit_price, 2)}` : "-";
      const pPrice = `$${fmtMoney(d.unit_price, 2)}`;
      const sign = d.drift_delta_ars > 0 ? "+" : "";
      const deltaStr = d.drift_delta_pct !== null ? `${sign}${d.drift_delta_pct}% (${sign}$${fmtMoney(d.drift_delta_ars, 2)})` : "-";
      const icon = d.drift_delta_ars > 0 ? "📈 Aumentó" : d.drift_delta_ars < 0 ? "📉 Bajó" : "⚖️ Mismo precio";
      console.log(
        `| ${d.timestamp_utc.slice(0, 10)} | ${stName} | ${d.canonical_name || d.name} | ${qPrice} | ${pPrice} | ${deltaStr} | ${icon} |`
      );
    }
    return;
  }

  if (sub === "list" || sub === "lista") {
    const setList = getFlag(rest, "--set", null);
    if (setList) {
      const nowUtc = new Date().toISOString().replace(/\.\d{3}Z$/, " UTC").replace("T", " ");
      const itemsArr = setList.split(";").map((s) => s.trim()).filter(Boolean);
      const content = `# Lista de Compras Actual\n\n> Actualizada: ${nowUtc}\n\n${itemsArr.map((it) => `- ${it}`).join("\n")}\n`;
      fs.writeFileSync(LISTA_ACTUAL_PATH, content, "utf8");
      console.log(`✅ Lista guardada en context/lista_actual.md con ${itemsArr.length} productos.`);
      return;
    }
    if (fs.existsSync(LISTA_ACTUAL_PATH)) {
      console.log(`\n=== 📋 Lista de Compras Activa (${LISTA_ACTUAL_PATH}) ===\n`);
      console.log(fs.readFileSync(LISTA_ACTUAL_PATH, "utf8"));
    } else {
      console.log("No existe context/lista_actual.md");
    }
    return;
  }

  if (sub === "coto") {
    const action = (rest[0] || "status").toLowerCase();
    const asJson = hasFlag(rest, "--json");
    const {
      hasCotoCredentials,
      getCotoCart,
      clearCotoCart,
      getCotoDeliverySlots,
      listCotoPickupBranches,
      setCotoPickupBranch,
      validateCotoPreCheckout,
    } = await import("./coto_cart.mjs");

    if (action === "status") {
      const configured = hasCotoCredentials(BASE_DIR);
      const out = { ok: true, configured, env_file: path.join(BASE_DIR, ".env") };
      if (asJson) {
        console.log(JSON.stringify(out, null, 2));
      } else {
        console.log(
          configured
            ? "✅ Credenciales de Coto Digital configuradas en .env (listas para carrito, cupos y pickup)."
            : "⚠️ Faltan COTO_USER y COTO_PASS en .env (ver .env.example)."
        );
      }
      return;
    }

    if (action === "cart") {
      const cart = await getCotoCart({ baseDir: BASE_DIR });
      if (asJson) {
        console.log(JSON.stringify(cart, null, 2));
        return;
      }
      const addrLabel = cart.selected_address
        ? ` | Localidad: ${cart.selected_address.locality || "-"} (Suc. #${cart.selected_address.branch_id || "-"})`
        : "";
      console.log(
        `\n=== 🛒 Carrito Actual en Coto Digital (${cart.total_items} ítems | Total: $${fmtMoney(cart.total_amount, 2)}${addrLabel}) ===\n`
      );
      if (cart.items.length === 0) {
        console.log("  (Carrito vacío)");
      } else {
        for (const it of cart.items) {
          console.log(
            `  - ${it.quantity}x ${it.name} [${it.sku_id}] -> $${fmtMoney(it.amount, 2)} ($${fmtMoney(it.unit_price, 2)} c/u)`
          );
        }
      }
      console.log(`\n🔗 Abrir carrito: ${cart.cart_url}`);
      return;
    }

    if (action === "clear") {
      const res = await clearCotoCart({ baseDir: BASE_DIR });
      if (asJson) {
        console.log(JSON.stringify(res, null, 2));
      } else {
        console.log(
          res.ok
            ? `✅ Carrito de Coto vaciado (ítems restantes: ${res.cart.total_items}).`
            : "⚠️ No se pudo vaciar el carrito de Coto."
        );
      }
      return;
    }

    if (action === "slots" || action === "cupos") {
      const addressId = getFlag(rest, "--address", null);
      const info = await getCotoDeliverySlots({ addressId, baseDir: BASE_DIR });
      if (asJson) {
        console.log(JSON.stringify(info, null, 2));
        return;
      }
      const addr = info.active_address;
      console.log(
        `\n=== 🚚 Cupos de Envío en Coto Digital — ${addr?.locality || "Domicilio"} (ID: ${info.selected_address_id || "-"}, Sucursal asignada: #${addr?.branch_id || "-"}) ===\n`
      );
      for (const grp of [info.almacen_slots, info.cd_slots].filter(Boolean)) {
        console.log(`📦 ${grp.title} (${grp.available_slots_count} franjas disponibles):`);
        for (const d of grp.days) {
          const bandsStr = d.bands
            .map((b) =>
              b.available
                ? `🟢 ${b.band} (${b.quota} cupos${b.low_quota_warning ? " ⚠️ últimos" : ""})`
                : `🔴 ${b.band} (agotado)`
            )
            .join(" | ");
          console.log(`  - ${d.day}: ${bandsStr}`);
        }
        console.log("");
      }
      return;
    }

    if (action === "pickup" || action === "sucursales") {
      const q = getFlag(rest, "--query", rest[1] && !rest[1].startsWith("--") ? rest[1] : "");
      const limit = parseInt(getFlag(rest, "--limit", "20"), 10) || 20;
      const res = await listCotoPickupBranches({ query: q, limit, baseDir: BASE_DIR });
      if (asJson) {
        console.log(JSON.stringify(res, null, 2));
        return;
      }
      console.log(
        `\n=== 🏪 Sucursales Coto Pickup (${res.matched_count}/${res.total_branches} coincidencias${q ? ` para '${q}'` : ""}) ===\n`
      );
      for (const b of res.branches) {
        console.log(
          `  - [#${b.id_suc}] ${b.name} (${b.format}) — ${b.address}, ${b.locality} | ${b.delivery_hours}`
        );
      }
      return;
    }

    if (action === "set-pickup") {
      const branchId = rest[1] || getFlag(rest, "--branch", "");
      const res = await setCotoPickupBranch({ branchId, baseDir: BASE_DIR });
      if (asJson) {
        console.log(JSON.stringify(res, null, 2));
      } else {
        console.log(
          res.ok
            ? `✅ Sucursal Pickup #${res.branch_id} seleccionada en Coto Digital.`
            : `⚠️ No se pudo seleccionar la sucursal #${res.branch_id}: ${res.message || "Error"}`
        );
      }
      return;
    }

    if (action === "validate" || action === "precheckout") {
      const res = await validateCotoPreCheckout({ baseDir: BASE_DIR });
      if (asJson) {
        console.log(JSON.stringify(res, null, 2));
      } else {
        console.log(
          `${res.ok ? "✅" : "⚠️"} Pre-Checkout Coto: ${res.message} | Carrito: ${res.cart.total_items} ítems ($${fmtMoney(res.cart.total_amount, 2)})`
        );
      }
      return;
    }

    console.log(
      "Uso: node scripts/super_cli.mjs coto <status|cart|slots|pickup [filtro]|set-pickup <idSuc>|validate|clear> [--json]"
    );
    return;
  }

  if (sub === "web" || sub === "ui") {
    const port = parseInt(getFlag(rest, "--port", process.env.PORT || "3456"), 10) || 3456;
    const { startWebServer } = await import("./web_server.mjs");
    await startWebServer({ port });
    return;
  }

  console.log(
    "Uso: node scripts/super_cli.mjs <search|ean|compare|coto|web|dias|promo-card|promo-day|prefer|learn|remember|prime|history|promos|purchase|consumption|drift|list> [opciones]"
  );
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
