const DEFAULT_STORES = ["coto", "carrefour", "dia", "masonline", "disco"];

function getActiveStores() {
  const compStores = Object.keys(state.raw?.comparison?.store_totals || {});
  if (compStores.length > 0) {
    const ordered = DEFAULT_STORES.filter((s) => compStores.includes(s));
    for (const extra of compStores) {
      if (!ordered.includes(extra)) ordered.push(extra);
    }
    return ordered;
  }
  return DEFAULT_STORES;
}

const POLICY_PLAIN = {
  strict: "Solo tu marca",
  flexible_brands: "Acepta similares",
  price_first: "La más barata",
  unknown: "Producto nuevo",
};

const CATEGORY_ICONS = [
  { re: /leche/i, icon: "🥛" },
  { re: /yogur/i, icon: "🥣" },
  { re: /queso|crema|manteca/i, icon: "🧀" },
  { re: /pan|salvado|lactal|tostad/i, icon: "🍞" },
  { re: /salchicha|chorizo|hamburguesa/i, icon: "🌭" },
  { re: /fideo|pasta|tallarin|spaghetti|mostachol/i, icon: "🍝" },
  { re: /arroz/i, icon: "🍚" },
  { re: /papel\s*higi/i, icon: "🧻" },
  { re: /rollo.*cocina|servilleta/i, icon: "🧻" },
  { re: /desodorante|antitranspirante|shampoo|jabon|acondicionador/i, icon: "🧴" },
  { re: /lavandina|detergente|limpia|desinfectante|suavizante/i, icon: "🧽" },
  { re: /yerba/i, icon: "🧉" },
  { re: /cafe|té|te\b|mate cocido/i, icon: "☕" },
  { re: /aceite|vinagre/i, icon: "🫙" },
  { re: /galletita|alfajor|dulce/i, icon: "🍪" },
  { re: /agua|gaseosa|jugo|soda|cerveza|vino/i, icon: "🥤" },
  { re: /carne|pollo|milanesa|atun/i, icon: "🥩" },
  { re: /polvo/i, icon: "🥛" },
];

const state = {
  raw: null,
  planMode: "auto_best", // "single" | "pair" | "custom" | "auto_best"
  variantMode: "preferred", // "preferred" | "savings"
  shippingMode: "delivery", // "delivery" | "hybrid" | "pickup"
  storeModeOverrides: {}, // storeKey -> "delivery" | "pickup"
  paymentMode: "mixed", // "mixed" | "credit" | "debit"
  storePaymentOverrides: {}, // storeKey -> "credit" | "debit"
  dayKey: "auto", // "auto" | "lunes" | ...
  qtyOverrides: {}, // rowIdx -> number
  customSelections: {}, // rowIdx -> storeKey
  promoOverrides: {}, // storeKey -> promoOptionId
  checkedOutItems: {}, // `${storeKey}::${sku}` -> boolean
  diaStockCheck: null, // { branch_name, checked_at, summary, results, bySku }
  diaStockLoading: false,
  showAllPromoStores: false,
  promosExpanded: false,
  bestDaysTab: "days", // "days" | "shipping" | "payment" | "scenarios" | "promos"
  productSearch: "",
  productFilter: "all", // "all" | "promo" | "alt"
  showChipDetails: false,
};

function esc(str) {
  return String(str ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function fmtMoney(n, decimals = 0) {
  return Number(n || 0).toLocaleString("es-AR", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

function getUserCity() {
  return state.raw?.medios_pago?.location?.city || "tu zona";
}

function stripCitySuffix(branchName) {
  if (!branchName) return "";
  const city = state.raw?.medios_pago?.location?.city;
  let out = String(branchName).replace(/^Sucursal\s+/i, "");
  if (city) {
    const escapedCity = city.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    out = out.replace(new RegExp(`,\\s*${escapedCity}$`, "i"), "");
  }
  return out;
}

// Sucursal de Día configurada por el usuario (sin hardcodear direcciones personales).
function diaBranch() {
  const raw =
    state.diaStockCheck?.branch_name ||
    state.raw?.medios_pago?.store_channel_preferences?.dia?.branch_name ||
    "";
  const s = stripCitySuffix(raw);
  return s || "tu sucursal Día";
}

// Solo permite links http(s) provenientes de datos de tiendas/API (bloquea javascript:, data:, etc.).
function safeUrl(u) {
  try {
    const x = new URL(String(u || ""), location.origin);
    return x.protocol === "https:" || x.protocol === "http:" ? x.href : "#";
  } catch {
    return "#";
  }
}

function showToast(msg) {
  const el = document.getElementById("toast");
  el.textContent = msg;
  el.classList.remove("hidden");
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => el.classList.add("hidden"), 3000);
}

function getCategoryIcon(name, canonicalKey = "") {
  const blob = `${canonicalKey || ""} ${name || ""}`;
  for (const entry of CATEGORY_ICONS) {
    if (entry.re.test(blob)) return entry.icon;
  }
  return "🛒";
}

function detectTodayDayKey() {
  const d = new Date().getDay();
  const map = ["sabado_domingo", "lunes", "martes", "miercoles", "jueves", "viernes", "sabado_domingo"];
  return map[d] || "lunes";
}

function cleanPromoTag(rawStr) {
  if (!rawStr || typeof rawStr !== "string") return "";
  const s = rawStr.trim();
  const nxm = s.match(/\b(\d+\s*[xX]\s*\d+)\b/);
  if (nxm) return nxm[1].toUpperCase().replace(/\s+/g, "");
  const snd = s.match(/(?:2d[ao]|segund[ao])\s*(?:unidad\s*)?(?:al|con)?\s*(\d+)%/i);
  if (snd) return `2da al ${snd[1]}%`;
  const trd = s.match(/(?:3r[ao]|tercer[ao])\s*(?:unidad\s*)?(?:al|con)?\s*(\d+)%/i);
  if (trd) return `3ra al ${trd[1]}%`;
  const pctOff = s.match(/(\d{1,2})\s*%\s*(?:dto|desc|off)?/i);
  if (pctOff) {
    const noAcum = /no acumulable/i.test(s) ? " (sin acum.)" : "";
    return `${pctOff[1]}% OFF${noAcum}`;
  }
  if (/comunidad/i.test(s)) return "Comunidad";
  if (/club\s*d[ií]a/i.test(s)) return "Club Día";
  if (/mi\s*carrefour/i.test(s)) return "Mi Carrefour";
  return s.length > 24 ? `${s.slice(0, 22)}…` : s;
}

function parseVolumePromo(promoStr, basePrice = 0) {
  if (!promoStr || typeof promoStr !== "string" || basePrice <= 0) return null;
  const s = promoStr.toLowerCase();

  const nxmMatch = s.match(/\b(\d+)\s*[xX]\s*(\d+)\b/);
  if (nxmMatch) {
    const buyQty = parseInt(nxmMatch[1], 10);
    const payQty = parseInt(nxmMatch[2], 10);
    if (buyQty > payQty && buyQty <= 12) {
      const discountPct = Number((((buyQty - payQty) / buyQty) * 100).toFixed(1));
      const totalCost = Number((payQty * basePrice).toFixed(2));
      return {
        type: "nxm",
        label: `${buyQty}x${payQty}`,
        buy_qty: buyQty,
        pay_qty: payQty,
        discount_pct: discountPct,
        unit_avg_price: Number((totalCost / buyQty).toFixed(2)),
      };
    }
  }

  const sndMatch = s.match(/(?:2d[ao]|segund[ao]|segunda unidad)\s*(?:al|con)?\s*(\d+)%/i) || s.match(/(\d+)%\s*(?:en la\s*)?2d[ao]/i);
  if (sndMatch) {
    const pctOff = parseInt(sndMatch[1], 10);
    if (pctOff > 0 && pctOff <= 100) {
      const totalCost = Number(((1 + (1 - pctOff / 100)) * basePrice).toFixed(2));
      return {
        type: "second_unit",
        label: `2da al ${pctOff}%`,
        buy_qty: 2,
        pct_off: pctOff,
        discount_pct: Number((pctOff / 2).toFixed(1)),
        unit_avg_price: Number((totalCost / 2).toFixed(2)),
      };
    }
  }

  const trdMatch = s.match(/(?:3r[ao]|tercer[ao]|tercera unidad)\s*(?:al|con)?\s*(\d+)%/i);
  if (trdMatch) {
    const pctOff = parseInt(trdMatch[1], 10);
    if (pctOff > 0 && pctOff <= 100) {
      const totalCost = Number(((2 + (1 - pctOff / 100)) * basePrice).toFixed(2));
      return {
        type: "third_unit",
        label: `3ra al ${pctOff}%`,
        buy_qty: 3,
        pct_off: pctOff,
        discount_pct: Number((pctOff / 3).toFixed(1)),
        unit_avg_price: Number((totalCost / 3).toFixed(2)),
      };
    }
  }
  return null;
}

/** "1397.50" | "1.397,50" | "1397,5" | "2.100" → número. */
function parsePublishedAmount(raw) {
  const t = String(raw || "").trim();
  if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(t)) return Number(t.replace(/\./g, "").replace(",", "."));
  if (/^\d+,\d+$/.test(t)) return Number(t.replace(",", "."));
  return Number(t.replace(/,/g, "")) || 0;
}

function computeEffectiveItemPricing(cand, qty) {
  const shelfPrice = Number(cand.price || 0);
  const rawList = Number(cand.list_price || shelfPrice);
  const listUnit = rawList > shelfPrice ? rawList : shelfPrice;
  const listSubtotal = Number((listUnit * qty).toFixed(2));

  // Algunos súpers (ej. Coto "70% 2da") publican como precio el PROMEDIO de la promo por volumen.
  // En ese caso la promo ya está "adentro" del precio: la base real es el precio de lista y la promo
  // solo aplica si se lleva la cantidad requerida (si no, se descontaría dos veces).
  // Solo lo damos por promediado si la promo PUBLICA ese promedio "($X)" igual al precio de góndola y no es
  // combinable: una oferta de góndola real que casualmente coincide con el promedio de un "2do al 50%
  // Combinable" no debe perderse.
  const preAveraged = rawList > shelfPrice && shelfPrice > 0 && (cand.promos || []).some((pStr) => {
    const s = String(pStr || "");
    const combinable = /combinable/i.test(s) || (/acumulable/i.test(s) && !/no\s+acumulable/i.test(s));
    if (combinable || !parseVolumePromo(s, listUnit)) return false;
    const m = s.match(/\(\s*\$\s*([\d.,]+)\s*\)/);
    if (!m) return false;
    const published = parsePublishedAmount(m[1]);
    return published > 0 && Math.abs(published - shelfPrice) / shelfPrice < 0.01;
  });
  const unitPrice = preAveraged ? listUnit : shelfPrice;
  const regularSubtotal = Number((unitPrice * qty).toFixed(2));

  let bestSub = regularSubtotal;
  let appliedVolLabel = "";
  let bestUpgradePromo = null;

  for (const pStr of cand.promos || []) {
    const vp = parseVolumePromo(pStr, unitPrice);
    if (!vp) continue;

    if (qty >= vp.buy_qty) {
      let promoSub = regularSubtotal;
      if (vp.type === "nxm") {
        const sets = Math.floor(qty / vp.buy_qty);
        const rem = qty % vp.buy_qty;
        promoSub = Number(((sets * vp.pay_qty + rem) * unitPrice).toFixed(2));
      } else if (vp.type === "second_unit") {
        const pairs = Math.floor(qty / 2);
        const rem = qty % 2;
        promoSub = Number(((pairs * (1 + (1 - vp.pct_off / 100)) + rem) * unitPrice).toFixed(2));
      } else if (vp.type === "third_unit") {
        const trios = Math.floor(qty / 3);
        const rem = qty % 3;
        promoSub = Number(((trios * (2 + (1 - vp.pct_off / 100)) + rem) * unitPrice).toFixed(2));
      }
      if (promoSub < bestSub) {
        bestSub = promoSub;
        appliedVolLabel = vp.label;
      }
    } else if (!bestUpgradePromo || vp.discount_pct > bestUpgradePromo.discount_pct) {
      bestUpgradePromo = vp;
    }
  }

  return {
    unitPrice,
    listUnit,
    listSubtotal,
    subtotal: bestSub,
    productDiscount: Number((listSubtotal - bestSub).toFixed(2)),
    appliedVolLabel,
    upgradePromo: bestUpgradePromo,
    preAveraged,
  };
}

function extractPctFromText(text) {
  const cleaned = String(text || "")
    .replace(/\d{1,2}\s*%\s*en\s*(?:la\s*)?(?:2d[ao]|3r[ao]|segund[ao]|tercer[ao]|productos|marcas|perfumería)[^+,;]*/gi, " ")
    .replace(/(?:2d[ao]|3r[ao]|segund[ao]|tercer[ao]|hasta)\s*(?:unidad\s*)?(?:al\s*)?\d{1,2}(?:\/\d{1,2})?\s*%\s*(?:en\s*(?:productos|marcas|perfumería)[^+,;]*)?/gi, " ");
  const m = cleaned.match(/(\d{1,2})\s*%/);
  return m ? parseInt(m[1], 10) / 100 : 0;
}

function extractCapFromText(text) {
  const s = String(text || "");
  if (/sin\s*tope/i.test(s)) return 0;
  const m = s.match(/tope[^$]*\$\s*([\d.]+)/i);
  if (m) return parseFloat(m[1].replace(/\./g, "")) || 0;
  if (/\btope\b/i.test(s)) return 5000;
  return 0;
}

/**
 * Extrae el monto mínimo de compra en ARS desde el texto de una promoción.
 */
function extractMinPurchaseFromText(text) {
  const s = String(text || "");
  if (!s) return 0;
  const patterns = [
    /(?:compra|monto|ticket)?\s*m[ií]n(?:im[ao])?\.?(?:\s*de)?\s*[:=]?\s*\$\s*([\d.]+)/i,
    /(?:compras?\s*)?(?:mayores|superiores)(?:\s*o\s*iguales)?\s*a\s*\$\s*([\d.]+)/i,
  ];
  for (const re of patterns) {
    const m = s.match(re);
    if (m) {
      const val = parseFloat(m[1].replace(/\./g, ""));
      if (Number.isFinite(val) && val > 0) return val;
    }
  }
  return 0;
}

/**
 * Determina si una promoción es NO acumulable con ofertas de góndola/catálogo.
 */
function isNonStackablePromo(hl) {
  if (!hl) return false;
  const obj = typeof hl === "string" ? { notes: hl } : hl;
  if (obj.non_stackable === true || obj.promo_mode === "max_over_list") return true;
  if (obj.non_stackable === false) return false;
  const blob = `${obj.title || ""} ${obj.label || ""} ${obj.discount || ""} ${obj.notes || ""} ${obj.condition || ""}`.toLowerCase();
  if (
    /\bno\s+(?:es\s+|se\s+)?acumulable\b|\bno\s+(?:se\s+)?acumula\b|excluyendo\s+(?:aquellos|productos|art[ií]culos)?\s*con\s+promociones|sobre\s+precio\s+(?:regular|de\s+lista)|toma\s+el\s+beneficio\s+mayor/i.test(blob)
  ) {
    return true;
  }
  if (/\bacumulable\b/i.test(blob)) {
    return false;
  }
  return false;
}

function isDeliverySupported(storeKey) {
  if (!storeKey) return true;
  const pref = state.raw?.medios_pago?.store_channel_preferences?.[storeKey];
  return pref?.delivery_supported !== false;
}

function isPickupSupported(storeKey) {
  if (!storeKey) return true;
  const pref = state.raw?.medios_pago?.store_channel_preferences?.[storeKey];
  if (!pref) return true;
  return pref.presencial_ok !== false && !pref.remote_only;
}

function isStoreAllowedInShippingMode(storeKey) {
  if (state.shippingMode === "delivery" && !isDeliverySupported(storeKey)) {
    return state.storeModeOverrides?.[storeKey] === "pickup";
  }
  if (state.shippingMode === "pickup" && !isPickupSupported(storeKey)) {
    return state.storeModeOverrides?.[storeKey] === "delivery";
  }
  return true;
}

function getStoreShippingMode(storeKey) {
  if (!isDeliverySupported(storeKey)) return "pickup";
  if (storeKey && state.storeModeOverrides?.[storeKey]) {
    return state.storeModeOverrides[storeKey];
  }
  if (state.shippingMode === "hybrid") {
    const prefs = state.raw?.medios_pago?.store_channel_preferences;
    if (storeKey && prefs?.[storeKey]?.hybrid_default) {
      return prefs[storeKey].hybrid_default;
    }
    if (storeKey === "coto") return "pickup";
    return "delivery";
  }
  if (state.shippingMode === "pickup") {
    return isPickupSupported(storeKey) ? "pickup" : "delivery";
  }
  return "delivery";
}

function getEffectiveChannelSummary(activePlan) {
  const stores = activePlan?.activeStores || [];
  if (stores.length === 0) {
    if (state.shippingMode === "hybrid") return "Mixto (Envío + Presencial)";
    return state.shippingMode === "pickup" ? "Presencial / Retiro ($0)" : "Envío online";
  }
  const modes = new Set(stores.map((st) => getStoreShippingMode(st)));
  if (modes.size > 1) return "Mixto (Presencial + Envío)";
  return modes.has("pickup") ? "Presencial / Retiro ($0)" : "Envío online";
}

function isChannelCompatible(channelStr, title = "", notes = "", storeKey = null) {
  const ch = String(channelStr || "").toLowerCase();
  const textBlob = `${title || ""} ${notes || ""}`.toLowerCase();
  const hasOnlineText = /\bonline\b|\bweb\b|\bapp\b/.test(textBlob);
  const isNfcOrPhysicalText =
    /exclusivamente para compras presenciales|solo presencial|\bnfc\b|contactless|caja f[ií]sica|sucursal f[ií]sica|no aplica en coto digital/.test(textBlob) ||
    (/\bpresencial\b/.test(textBlob) && !hasOnlineText);

  if (ch === "presencial_mayorista") {
    return false;
  }
  const targetMode = storeKey && storeKey !== "all"
    ? getStoreShippingMode(storeKey)
    : (state.shippingMode === "pickup" ? "pickup" : "delivery");
  if (targetMode === "delivery") {
    if (ch === "presencial" || ch === "presencial_exclusivo" || isNfcOrPhysicalText) return false;
    return ch.includes("online") || ch === "" || ch === "app_y_presencial";
  }
  return true;
}

function getChannelBadge(channelStr, title = "", notes = "") {
  const ch = String(channelStr || "").toLowerCase();
  const textBlob = `${title || ""} ${notes || ""}`.toLowerCase();
  if (ch === "presencial_mayorista") return { icon: "🏛️", label: "Mayorista presencial", onlineOk: false };
  if (
    ch === "presencial" ||
    ch === "presencial_exclusivo" ||
    /exclusivamente para compras presenciales|solo presencial|\bnfc\b|contactless/.test(textBlob) ||
    (/\bpresencial\b/.test(textBlob) && !/\bonline\b/.test(textBlob))
  ) {
    return { icon: "🏪", label: "Solo presencial", onlineOk: false };
  }
  if (ch === "online") return { icon: "🌐", label: "Solo Online", onlineOk: true };
  if (ch === "app_y_presencial") return { icon: "📱", label: "App / Presencial", onlineOk: true };
  return { icon: "🌐", label: "Online y sucursal", onlineOk: true };
}

function classifyPromoPaymentType(paymentText = "", title = "", notes = "") {
  const blob = `${paymentText || ""} ${title || ""} ${notes || ""}`.toLowerCase();
  if (/todos los medios|cualquier medio|cualquier tarjeta/.test(blob)) return "both";

  const hasExplicitCredit = /\bcr[eé]dito\b/.test(blob);
  const hasExplicitDebitOrWallet =
    /\bd[eé]bito\b|dinero en cuenta|personal pay|ual[aá]|cuenta dni|\byoy\b|mercado pago/.test(blob);
  const hasSantanderFlexible = /santander gold/.test(blob) && !/d[eé]bito/.test(blob);

  if (hasExplicitCredit && (hasExplicitDebitOrWallet || /billeteras|modo/.test(blob))) return "both";
  if (hasSantanderFlexible) return "both";
  if (hasExplicitDebitOrWallet && !hasExplicitCredit) return "debit";
  if (hasExplicitCredit && !hasExplicitDebitOrWallet) return "credit";
  return "both";
}

function getEffectiveStorePaymentScope(storeKey) {
  if (storeKey && state.storePaymentOverrides?.[storeKey]) {
    return state.storePaymentOverrides[storeKey];
  }
  return state.paymentMode || "mixed";
}

function isPromoPaymentCompatible(promoPaymentType, storeKey) {
  const scope = getEffectiveStorePaymentScope(storeKey);
  if (scope === "mixed") return true;
  if (scope === "credit") return promoPaymentType === "credit" || promoPaymentType === "both";
  if (scope === "debit") return promoPaymentType === "debit" || promoPaymentType === "both";
  return true;
}

function resolveStorePaymentSide(storeKey, promo) {
  const override = storeKey ? state.storePaymentOverrides?.[storeKey] : null;
  if (override === "credit" || override === "debit") return override;
  if (state.paymentMode === "credit") return "credit";
  if (state.paymentMode === "debit") return "debit";
  if (promo?.payment_type === "debit") return "debit";
  return "credit";
}

function getPromoOptionsForStore(storeKey, dayKeyOverride = state.dayKey) {
  const mp = state.raw?.medios_pago || {};
  const options = [];
  const payScope = getEffectiveStorePaymentScope(storeKey);

  if (dayKeyOverride === "auto") {
    const tPromo = mp.theoretical_card_promos?.[storeKey];
    if (tPromo) {
      const tText = `${tPromo.label || ""} ${tPromo.condition || ""}`;
      const payType = classifyPromoPaymentType(tPromo.label, "", tPromo.condition);
      if (isPromoPaymentCompatible(payType, storeKey)) {
        options.push({
          id: "theoretical_default",
          label: tPromo.label,
          pct: Number(tPromo.best_pct || 0),
          cap_ars: Number(tPromo.cap_ars || 0),
          min_purchase_ars: Number(tPromo.min_purchase_ars || extractMinPurchaseFromText(tText) || 0),
          non_stackable: isNonStackablePromo(tPromo),
          payment_type: payType,
          condition: tPromo.condition || "",
        });
      }
    }
  }

  const cal = mp.weekly_calendar || {};
  const daySources = dayKeyOverride === "auto"
    ? Object.entries(cal)
    : [[dayKeyOverride, cal[dayKeyOverride]]];

  for (const [dKey, dObj] of daySources) {
    if (!dObj) continue;
    for (const hl of dObj.highlights || []) {
      if (hl.store !== storeKey && hl.store !== "all") continue;
      if (!isChannelCompatible(hl.channel, hl.title, hl.notes, storeKey)) continue;
      const payType = classifyPromoPaymentType(hl.payment, hl.title, hl.notes);
      if (!isPromoPaymentCompatible(payType, storeKey)) continue;
      const pct = extractPctFromText(hl.discount);
      if (pct <= 0) continue;
      const combinedText = `${hl.title || ""} ${hl.discount || ""} ${hl.notes || ""}`;
      const cap = Number(hl.cap_ars || extractCapFromText(`${hl.discount} ${hl.notes || ""}`) || 0);
      const minPurchase = Number(hl.min_purchase_ars || extractMinPurchaseFromText(combinedText) || 0);
      const nonStackable = isNonStackablePromo(hl);
      const id = `cal_${dKey}_${hl.title.slice(0, 20).replace(/\W+/g, "_")}`;
      if (!options.some((o) => o.id === id)) {
        options.push({
          id,
          day_key: dKey,
          day_name: dObj.day_name,
          label: `${dObj.day_name}: ${hl.discount} (${hl.payment})`,
          payment: hl.payment || "",
          discount: hl.discount || "",
          pct,
          cap_ars: cap,
          min_purchase_ars: minPurchase,
          non_stackable: nonStackable,
          payment_type: payType,
          condition: hl.notes || hl.title,
        });
      }
    }
  }

  const noneLabel = payScope === "credit"
    ? "Tarjeta de Crédito sin promo bancaria (0%)"
    : payScope === "debit"
      ? "Dinero en cuenta / Débito sin promo (0%)"
      : dayKeyOverride !== "auto" && options.length === 0
        ? "Sin promo bancaria este día / envío (0%)"
        : "Sin promo bancaria / Efectivo (0%)";

  options.push({
    id: "none",
    label: noneLabel,
    pct: 0,
    cap_ars: 0,
    min_purchase_ars: 0,
    non_stackable: false,
    payment_type: "both",
    condition: "",
  });

  return options;
}

function evalPromoAmount(promo, grossSubtotal) {
  if (!promo || grossSubtotal <= 0 || promo.pct <= 0) {
    return { reintegro: 0, neto: grossSubtotal, belowMin: false, capped: false };
  }
  if (promo.min_purchase_ars > 0 && grossSubtotal < promo.min_purchase_ars) {
    return { reintegro: 0, neto: grossSubtotal, belowMin: true, capped: false };
  }
  const rawDisc = grossSubtotal * promo.pct;
  const capped = promo.cap_ars > 0 && rawDisc > promo.cap_ars;
  const reintegro = Number((promo.cap_ars > 0 ? Math.min(rawDisc, promo.cap_ars) : rawDisc).toFixed(2));
  const neto = Number((grossSubtotal - reintegro).toFixed(2));
  return { reintegro, neto, belowMin: false, capped };
}

/**
 * Evalúa una promoción ítem por ítem distinguiendo promos acumulables vs NO acumulables
 * (oferta propia del súper vs precio regular menos % bancario) y compra mínima/topes.
 */
function evalStorePromoDetailed(promo, items = []) {
  const list = Array.isArray(items) ? items : [];
  const normalized = list.map((it, idx) => {
    const gondolaNet = Number(it?.subtotal || 0);
    const rawList = Number(it?.list_subtotal ?? gondolaNet);
    const listSub = rawList > gondolaNet ? rawList : gondolaNet;
    const key = it?.row_idx !== undefined && it?.row_idx !== null ? it.row_idx : idx;
    const qty = Math.max(1, Number(it?.qty || 1));
    return { key, qty, gondolaNet, listSub };
  });

  const grossSubtotal = Number(normalized.reduce((s, it) => s + it.gondolaNet, 0).toFixed(2));
  const nonStackable = Boolean(promo?.non_stackable);
  const pct = Number(promo?.pct || 0);
  const cap = Number(promo?.cap_ars || 0);
  const minP = Number(promo?.min_purchase_ars || 0);
  const promoPctInt = Math.round(pct * 100);

  const buildPassiveDecisions = (mode) => {
    const itemDecisions = {};
    for (const it of normalized) {
      const storeOfferPct = it.listSub > it.gondolaNet
        ? Math.round((1 - it.gondolaNet / it.listSub) * 100)
        : 0;
      itemDecisions[it.key] = {
        row_idx: it.key,
        mode,
        useCardOverList: false,
        storeOfferPct,
        promoPct: promoPctInt,
        gondolaSubtotal: it.gondolaNet,
        listSubtotal: it.listSub,
        finalSubtotal: it.gondolaNet,
        unitFinalPrice: Number((it.gondolaNet / it.qty).toFixed(2)),
        bankReintegro: 0,
        incrementalSaving: 0,
        hasStoreDiscount: it.listSub > it.gondolaNet + 0.01,
      };
    }
    return itemDecisions;
  };

  if (!promo || grossSubtotal <= 0 || pct <= 0) {
    return {
      reintegro: 0,
      bankRefundTicket: 0,
      neto: grossSubtotal,
      belowMin: false,
      capped: false,
      non_stackable: nonStackable,
      eligibleListBase: 0,
      gondolaKeptSubtotal: grossSubtotal,
      cardBetterCount: 0,
      storeOfferBetterCount: 0,
      itemDecisions: buildPassiveDecisions("none"),
    };
  }

  if (minP > 0 && grossSubtotal < minP) {
    return {
      reintegro: 0,
      bankRefundTicket: 0,
      neto: grossSubtotal,
      belowMin: true,
      capped: false,
      non_stackable: nonStackable,
      eligibleListBase: 0,
      gondolaKeptSubtotal: grossSubtotal,
      cardBetterCount: 0,
      storeOfferBetterCount: 0,
      itemDecisions: buildPassiveDecisions("below_min"),
    };
  }

  // Caso A — Promo acumulable
  if (!nonStackable) {
    const rawDisc = grossSubtotal * pct;
    const capped = cap > 0 && rawDisc > cap + 1e-9;
    const reintegro = Number((cap > 0 ? Math.min(rawDisc, cap) : rawDisc).toFixed(2));
    const neto = Number((grossSubtotal - reintegro).toFixed(2));
    const effectiveRate = grossSubtotal > 0 ? reintegro / grossSubtotal : 0;
    const itemDecisions = {};
    for (const it of normalized) {
      const storeOfferPct = it.listSub > it.gondolaNet
        ? Math.round((1 - it.gondolaNet / it.listSub) * 100)
        : 0;
      const itemReintegro = Number((it.gondolaNet * effectiveRate).toFixed(2));
      const finalSubtotal = Number((it.gondolaNet - itemReintegro).toFixed(2));
      itemDecisions[it.key] = {
        row_idx: it.key,
        mode: "stackable",
        useCardOverList: false,
        storeOfferPct,
        promoPct: promoPctInt,
        gondolaSubtotal: it.gondolaNet,
        listSubtotal: it.listSub,
        finalSubtotal,
        unitFinalPrice: Number((finalSubtotal / it.qty).toFixed(2)),
        bankReintegro: itemReintegro,
        incrementalSaving: itemReintegro,
        hasStoreDiscount: it.listSub > it.gondolaNet + 0.01,
      };
    }
    return {
      reintegro,
      bankRefundTicket: reintegro,
      neto,
      belowMin: false,
      capped,
      non_stackable: false,
      eligibleListBase: grossSubtotal,
      gondolaKeptSubtotal: 0,
      cardBetterCount: normalized.length,
      storeOfferBetterCount: 0,
      itemDecisions,
    };
  }

  // Caso B — Promo NO acumulable (oferta de góndola vs precio regular con % tarjeta)
  const cardSet = new Set();
  for (const it of normalized) {
    const cardOverListNet = it.listSub * (1 - pct);
    if (cardOverListNet < it.gondolaNet - 1e-9) {
      cardSet.add(it.key);
    }
  }

  // Si hay tope, el prorrateo nunca debe dejar un ítem peor que su precio de góndola
  while (cardSet.size > 0 && cap > 0) {
    let candListBase = 0;
    for (const it of normalized) {
      if (cardSet.has(it.key)) candListBase += it.listSub;
    }
    const rawBank = candListBase * pct;
    if (rawBank <= cap + 1e-9 || candListBase <= 0) break;

    const effectiveRate = cap / candListBase;
    let worstKey = null;
    let worstExcess = 1e-9;
    for (const it of normalized) {
      if (!cardSet.has(it.key)) continue;
      const proratedNet = it.listSub * (1 - effectiveRate);
      const excess = proratedNet - it.gondolaNet;
      if (excess > worstExcess) {
        worstExcess = excess;
        worstKey = it.key;
      }
    }
    if (worstKey === null) break;
    cardSet.delete(worstKey);
  }

  let eligibleListBase = 0;
  let gondolaKeptSubtotal = 0;
  for (const it of normalized) {
    if (cardSet.has(it.key)) eligibleListBase += it.listSub;
    else gondolaKeptSubtotal += it.gondolaNet;
  }
  eligibleListBase = Number(eligibleListBase.toFixed(2));
  gondolaKeptSubtotal = Number(gondolaKeptSubtotal.toFixed(2));

  const rawBankReintegro = eligibleListBase * pct;
  const capped = cap > 0 && rawBankReintegro > cap + 1e-9;
  const actualBankReintegro = Number((cap > 0 ? Math.min(rawBankReintegro, cap) : rawBankReintegro).toFixed(2));
  const neto = Number((gondolaKeptSubtotal + (eligibleListBase - actualBankReintegro)).toFixed(2));
  const reintegro = Number(Math.max(0, grossSubtotal - neto).toFixed(2));

  const effectiveCardRate = eligibleListBase > 0 ? actualBankReintegro / eligibleListBase : 0;
  let cardBetterCount = 0;
  let storeOfferBetterCount = 0;
  const itemDecisions = {};

  for (const it of normalized) {
    const storeOfferPct = it.listSub > it.gondolaNet
      ? Math.round((1 - it.gondolaNet / it.listSub) * 100)
      : 0;
    if (cardSet.has(it.key)) {
      cardBetterCount += 1;
      const itemBankReintegro = Number((it.listSub * effectiveCardRate).toFixed(2));
      const finalSubtotal = Number((it.listSub - itemBankReintegro).toFixed(2));
      const incrementalSaving = Number(Math.max(0, it.gondolaNet - finalSubtotal).toFixed(2));
      itemDecisions[it.key] = {
        row_idx: it.key,
        mode: "card_over_list",
        useCardOverList: true,
        storeOfferPct,
        promoPct: promoPctInt,
        gondolaSubtotal: it.gondolaNet,
        listSubtotal: it.listSub,
        finalSubtotal,
        unitFinalPrice: Number((finalSubtotal / it.qty).toFixed(2)),
        bankReintegro: itemBankReintegro,
        incrementalSaving,
        hasStoreDiscount: it.listSub > it.gondolaNet + 0.01,
      };
    } else {
      storeOfferBetterCount += 1;
      itemDecisions[it.key] = {
        row_idx: it.key,
        mode: "store_offer_better",
        useCardOverList: false,
        storeOfferPct,
        promoPct: promoPctInt,
        gondolaSubtotal: it.gondolaNet,
        listSubtotal: it.listSub,
        finalSubtotal: it.gondolaNet,
        unitFinalPrice: Number((it.gondolaNet / it.qty).toFixed(2)),
        bankReintegro: 0,
        incrementalSaving: 0,
        hasStoreDiscount: it.listSub > it.gondolaNet + 0.01,
      };
    }
  }

  return {
    reintegro,
    bankRefundTicket: actualBankReintegro,
    neto,
    belowMin: false,
    capped,
    non_stackable: true,
    eligibleListBase,
    gondolaKeptSubtotal,
    cardBetterCount,
    storeOfferBetterCount,
    itemDecisions,
  };
}

function getActivePromoForStore(storeKey, itemsOrGross = 0, dayKeyOverride = state.dayKey, useOverride = true) {
  const opts = getPromoOptionsForStore(storeKey, dayKeyOverride);
  if (useOverride && dayKeyOverride === state.dayKey) {
    const chosenId = state.promoOverrides[storeKey];
    if (chosenId) {
      const found = opts.find((o) => o.id === chosenId);
      if (found) return found;
    }
  }
  const hasItems = Array.isArray(itemsOrGross) && itemsOrGross.length > 0;
  const hasGross = !Array.isArray(itemsOrGross) && Number(itemsOrGross) > 0;
  if (hasItems || hasGross) {
    let best = opts[0];
    let bestReint = -1;
    for (const o of opts) {
      const ev = hasItems
        ? evalStorePromoDetailed(o, itemsOrGross)
        : evalPromoAmount(o, itemsOrGross);
      if (
        ev.reintegro > bestReint + 0.01 ||
        (Math.abs(ev.reintegro - bestReint) <= 0.01 && o.day_key && !best?.day_key)
      ) {
        bestReint = ev.reintegro;
        best = o;
      }
    }
    return best;
  }
  return opts[0];
}

function calcStoreReintegro(storeKey, itemsOrGross, dayKeyOverride = state.dayKey, useOverride = true) {
  const promo = getActivePromoForStore(storeKey, itemsOrGross, dayKeyOverride, useOverride);
  if (Array.isArray(itemsOrGross)) {
    return { promo, ...evalStorePromoDetailed(promo, itemsOrGross) };
  }
  return { promo, ...evalPromoAmount(promo, itemsOrGross) };
}

function getRowQty(rowIdx) {
  if (state.qtyOverrides[rowIdx] !== undefined) return state.qtyOverrides[rowIdx];
  return state.raw?.comparison?.rows?.[rowIdx]?.requested?.qty || 1;
}

function getCandidateForRow(row, storeKey, variantMode = state.variantMode) {
  if (!row) return null;
  if (variantMode === "savings") return row.savings_stores?.[storeKey] || row.stores?.[storeKey] || null;
  return row.stores?.[storeKey] || row.savings_stores?.[storeKey] || null;
}

function evaluateSelections(selections, label, dayKeyOverride = state.dayKey, useOverride = true) {
  const comp = state.raw?.comparison;
  const mp = state.raw?.medios_pago || {};
  const rows = comp?.rows || [];
  const feeSetting = mp?.shipping_defaults?.standard_delivery_fee_ars;
  const feeRaw = feeSetting === null || feeSetting === undefined || feeSetting === "" ? NaN : Number(feeSetting);
  const deliveryFeeUnit = Number.isFinite(feeRaw) && feeRaw >= 0 ? feeRaw : 3500;

  const byStore = {};
  let foundCount = 0;
  let totalListPrice = 0;
  let totalGondola = 0;

  rows.forEach((row, idx) => {
    const storeKey = selections[idx];
    if (!storeKey) return;
    const cand = getCandidateForRow(row, storeKey, state.variantMode);
    if (!cand) return;

    const qty = getRowQty(idx);
    const pricing = computeEffectiveItemPricing(cand, qty);

    foundCount += 1;
    totalListPrice = Number((totalListPrice + pricing.listSubtotal).toFixed(2));
    totalGondola = Number((totalGondola + pricing.subtotal).toFixed(2));

    if (!byStore[storeKey]) {
      byStore[storeKey] = {
        store_key: storeKey,
        store_name: state.raw?.store_meta?.[storeKey]?.name || storeKey,
        list_subtotal: 0,
        subtotal: 0,
        items: [],
      };
    }

    byStore[storeKey].list_subtotal = Number((byStore[storeKey].list_subtotal + pricing.listSubtotal).toFixed(2));
    byStore[storeKey].subtotal = Number((byStore[storeKey].subtotal + pricing.subtotal).toFixed(2));
    byStore[storeKey].items.push({
      row_idx: idx,
      requested_name: row.requested?.display_name || row.requested?.raw,
      canonical_key: row.requested?.canonical_key || null,
      product_name: cand.name,
      brand: cand.brand || "",
      qty,
      unit_price: pricing.unitPrice,
      list_price: pricing.listUnit,
      subtotal: pricing.subtotal,
      list_subtotal: pricing.listSubtotal,
      applied_vol_label: pricing.appliedVolLabel,
      sku: cand.sku || "",
      product_id: cand.product_id || (cand.sku ? cand.sku.replace(/^sku/i, "prod") : ""),
      seller_id: cand.seller_id || "1",
      ean: cand.ean || "",
      image_url: cand.image_url || "",
      url: cand.url || "",
      promos: cand.promos || [],
    });
  });

  let totalReintegro = 0;
  let totalNeto = 0;
  let totalCreditDue = 0;
  let totalCashDue = 0;
  let shippingTotal = 0;
  let deliveryStoresCount = 0;
  const activeStores = Object.keys(byStore);
  for (const st of activeStores) {
    const b = byStore[st];
    const calc = calcStoreReintegro(st, b.items, dayKeyOverride, useOverride);
    const stMode = getStoreShippingMode(st);
    const stShippingFee = stMode === "delivery" ? deliveryFeeUnit : 0;
    if (stMode === "delivery") deliveryStoresCount += 1;
    b.shippingMode = stMode;
    b.shippingFee = stShippingFee;
    b.promo = calc.promo;
    b.paymentSide = resolveStorePaymentSide(st, b.promo);
    b.reintegro = calc.reintegro;
    b.bankRefundTicket = calc.bankRefundTicket;
    b.neto = calc.neto;
    b.belowMin = calc.belowMin;
    b.capped = calc.capped;
    b.non_stackable = calc.non_stackable;
    b.eligibleListBase = calc.eligibleListBase;
    b.gondolaKeptSubtotal = calc.gondolaKeptSubtotal;
    b.cardBetterCount = calc.cardBetterCount;
    b.storeOfferBetterCount = calc.storeOfferBetterCount;
    b.itemDecisions = calc.itemDecisions;
    b.product_discount = Number((b.list_subtotal - b.subtotal).toFixed(2));
    totalReintegro = Number((totalReintegro + calc.reintegro).toFixed(2));
    totalNeto = Number((totalNeto + calc.neto).toFixed(2));
    shippingTotal += stShippingFee;
    const storeTotalWithShipping = Number((calc.neto + stShippingFee).toFixed(2));
    if (b.paymentSide === "credit") {
      totalCreditDue = Number((totalCreditDue + storeTotalWithShipping).toFixed(2));
    } else {
      totalCashDue = Number((totalCashDue + storeTotalWithShipping).toFixed(2));
    }
  }

  const totalFinal = Number((totalNeto + shippingTotal).toFixed(2));
  const totalProductDiscount = Number((totalListPrice - totalGondola).toFixed(2));
  const baseRefShipping = shippingTotal > 0 ? deliveryFeeUnit : 0;
  const totalSavings = Number((totalListPrice + baseRefShipping - totalFinal).toFixed(2));

  return {
    label,
    selections,
    byStore,
    activeStores,
    foundCount,
    itemsCount: rows.length,
    totalListPrice,
    totalProductDiscount,
    totalGondola,
    totalReintegro,
    totalNeto,
    totalCreditDue,
    totalCashDue,
    shippingFee: deliveryFeeUnit,
    deliveryStoresCount,
    shippingTotal,
    totalFinal,
    totalSavings: Math.max(0, totalSavings),
  };
}

/**
 * Estima el subtotal efectivo post-promo de un ítem considerando promos acumulables vs no acumulables.
 */
function estimateItemEffectivePostPromoSubtotal(pricing, promo) {
  if (!pricing) return Infinity;
  if (!promo || promo.pct <= 0) return pricing.subtotal;
  if (promo.non_stackable) {
    return Math.min(pricing.subtotal, pricing.listSubtotal * (1 - promo.pct));
  }
  return pricing.subtotal * (1 - promo.pct);
}

function computeBestPlans(dayKeyOverride = state.dayKey, useOverride = true) {
  const rows = state.raw?.comparison?.rows || [];
  if (rows.length === 0) return { single: null, singlesByStore: {}, pair: null, custom: null, autoBest: null, active: null };

  const better = (a, b) => {
    if (!a) return false;
    if (!b) return true;
    if (a.foundCount !== b.foundCount) return a.foundCount > b.foundCount;
    return a.totalFinal < b.totalFinal;
  };

  const activeStoresList = getActiveStores();
  const eligibleStores = activeStoresList.filter((st) => isStoreAllowedInShippingMode(st));
  const poolStores = eligibleStores.length > 0 ? eligibleStores : activeStoresList;

  // Precompute pricing per row/store and full-store promo options for 2-store post-promo optimization
  const rowStoreData = rows.map((r, idx) => {
    const qty = getRowQty(idx);
    const perStore = {};
    for (const st of poolStores) {
      const cand = getCandidateForRow(r, st);
      if (cand) {
        perStore[st] = computeEffectiveItemPricing(cand, qty);
      }
    }
    return { idx, qty, perStore };
  });

  const fullStorePromo = {};
  for (const st of poolStores) {
    const items = [];
    for (const rd of rowStoreData) {
      const p = rd.perStore[st];
      if (!p) continue;
      items.push({
        row_idx: rd.idx,
        qty: rd.qty,
        subtotal: p.subtotal,
        list_subtotal: p.listSubtotal,
      });
    }
    fullStorePromo[st] = getActivePromoForStore(st, items, dayKeyOverride, useOverride);
  }

  // Best 1-store plan (+ mapa completo de cada cadena)
  let bestSingle = null;
  const singlesByStore = {};
  for (const st of poolStores) {
    const sel = {};
    rows.forEach((r, idx) => {
      if (rowStoreData[idx].perStore[st]) sel[idx] = st;
    });
    const plan = evaluateSelections(sel, "Todo en 1 súper", dayKeyOverride, useOverride);
    if (plan.foundCount > 0) {
      singlesByStore[st] = plan;
      if (better(plan, bestSingle)) bestSingle = plan;
    }
  }

  // Best 2-store plan (evalúa asignación por góndola y por precio efectivo post-promo del día activo)
  let bestPair = null;
  const assignPair = (sA, sB, promoA, promoB, usePostPromo) => {
    const sel = {};
    for (const rd of rowStoreData) {
      const pA = rd.perStore[sA];
      const pB = rd.perStore[sB];
      if (pA && pB) {
        const scoreA = usePostPromo ? estimateItemEffectivePostPromoSubtotal(pA, promoA) : pA.subtotal;
        const scoreB = usePostPromo ? estimateItemEffectivePostPromoSubtotal(pB, promoB) : pB.subtotal;
        sel[rd.idx] = scoreA <= scoreB ? sA : sB;
      } else if (pA) {
        sel[rd.idx] = sA;
      } else if (pB) {
        sel[rd.idx] = sB;
      }
    }
    return evaluateSelections(sel, "Dividir en 2 súpers", dayKeyOverride, useOverride);
  };

  for (let i = 0; i < poolStores.length; i++) {
    for (let j = i + 1; j < poolStores.length; j++) {
      const sA = poolStores[i];
      const sB = poolStores[j];
      const candidates = [
        assignPair(sA, sB, null, null, false),
        assignPair(sA, sB, fullStorePromo[sA], fullStorePromo[sB], true),
      ];
      const postPlan = candidates[1];
      const refinedA = postPlan.byStore[sA]?.promo;
      const refinedB = postPlan.byStore[sB]?.promo;
      if (
        (refinedA && refinedA.id !== fullStorePromo[sA]?.id) ||
        (refinedB && refinedB.id !== fullStorePromo[sB]?.id)
      ) {
        candidates.push(assignPair(sA, sB, refinedA || fullStorePromo[sA], refinedB || fullStorePromo[sB], true));
      }

      // Rebalanceo inteligente para alcanzar mínimos de compra (ej. $75k en MásOnline)
      // o evitar pasarse del tope de reintegro de un súper cuando el otro tiene promo vigente
      const tryRebalance = (baseSel, pA, pB, mode) => {
        const sel = { ...baseSel };
        const calcSub = (st) => rowStoreData.reduce((sum, rd) => (sel[rd.idx] === st ? sum + (rd.perStore[st]?.subtotal || 0) : sum), 0);
        const shared = rowStoreData.filter((rd) => rd.perStore[sA] && rd.perStore[sB]);

        if (mode === "minA" && pA?.min_purchase_ars > 0) {
          let subA = calcSub(sA);
          const movable = shared
            .filter((rd) => sel[rd.idx] === sB)
            .sort((x, y) => (
              (estimateItemEffectivePostPromoSubtotal(x.perStore[sA], pA) - estimateItemEffectivePostPromoSubtotal(x.perStore[sB], pB)) -
              (estimateItemEffectivePostPromoSubtotal(y.perStore[sA], pA) - estimateItemEffectivePostPromoSubtotal(y.perStore[sB], pB))
            ));
          for (const rd of movable) {
            if (subA >= pA.min_purchase_ars) break;
            sel[rd.idx] = sA;
            subA += rd.perStore[sA].subtotal;
          }
          return evaluateSelections(sel, "Dividir en 2 súpers", dayKeyOverride, useOverride);
        }

        if (mode === "minB" && pB?.min_purchase_ars > 0) {
          let subB = calcSub(sB);
          const movable = shared
            .filter((rd) => sel[rd.idx] === sA)
            .sort((x, y) => (
              (estimateItemEffectivePostPromoSubtotal(x.perStore[sB], pB) - estimateItemEffectivePostPromoSubtotal(x.perStore[sA], pA)) -
              (estimateItemEffectivePostPromoSubtotal(y.perStore[sB], pB) - estimateItemEffectivePostPromoSubtotal(y.perStore[sA], pA))
            ));
          for (const rd of movable) {
            if (subB >= pB.min_purchase_ars) break;
            sel[rd.idx] = sB;
            subB += rd.perStore[sB].subtotal;
          }
          return evaluateSelections(sel, "Dividir en 2 súpers", dayKeyOverride, useOverride);
        }

        if (mode === "capA" && pA?.cap_ars > 0 && pA?.pct > 0 && pB?.pct > 0) {
          const capLimitA = pA.cap_ars / pA.pct;
          let subA = calcSub(sA);
          const movable = shared
            .filter((rd) => sel[rd.idx] === sA)
            .sort((x, y) => (
              (estimateItemEffectivePostPromoSubtotal(x.perStore[sB], pB) - x.perStore[sA].subtotal) -
              (estimateItemEffectivePostPromoSubtotal(y.perStore[sB], pB) - y.perStore[sA].subtotal)
            ));
          for (const rd of movable) {
            if (subA <= capLimitA) break;
            sel[rd.idx] = sB;
            subA -= rd.perStore[sA].subtotal;
          }
          return evaluateSelections(sel, "Dividir en 2 súpers", dayKeyOverride, useOverride);
        }

        if (mode === "capB" && pB?.cap_ars > 0 && pB?.pct > 0 && pA?.pct > 0) {
          const capLimitB = pB.cap_ars / pB.pct;
          let subB = calcSub(sB);
          const movable = shared
            .filter((rd) => sel[rd.idx] === sB)
            .sort((x, y) => (
              (estimateItemEffectivePostPromoSubtotal(x.perStore[sA], pA) - x.perStore[sB].subtotal) -
              (estimateItemEffectivePostPromoSubtotal(y.perStore[sA], pA) - y.perStore[sB].subtotal)
            ));
          for (const rd of movable) {
            if (subB <= capLimitB) break;
            sel[rd.idx] = sA;
            subB -= rd.perStore[sB].subtotal;
          }
          return evaluateSelections(sel, "Dividir en 2 súpers", dayKeyOverride, useOverride);
        }
        return null;
      };

      const pA = fullStorePromo[sA];
      const pB = fullStorePromo[sB];
      const baseSel = postPlan.selections;
      for (const mode of ["minA", "minB", "capA", "capB"]) {
        const rebalanced = tryRebalance(baseSel, pA, pB, mode);
        if (rebalanced) candidates.push(rebalanced);
      }

      for (const plan of candidates) {
        if (plan.activeStores.length >= 2 && better(plan, bestPair)) {
          bestPair = plan;
        }
      }
    }
  }

  // Custom plan if user hand-picked any store
  let custom = null;
  if (useOverride && Object.keys(state.customSelections).length > 0) {
    const baseSel = (bestSingle || bestPair)?.selections || {};
    const merged = { ...baseSel, ...state.customSelections };
    custom = evaluateSelections(merged, "Selección manual", dayKeyOverride, useOverride);
  }

  const autoBest = bestPair && bestSingle
    ? (bestPair.totalFinal < bestSingle.totalFinal ? bestPair : bestSingle)
    : (bestSingle || bestPair);

  let active = autoBest;
  if (state.planMode === "single" && bestSingle) active = bestSingle;
  else if (state.planMode === "pair" && bestPair) active = bestPair;
  else if (useOverride && state.planMode === "custom" && custom) active = custom;

  return { single: bestSingle, singlesByStore, pair: bestPair, custom, autoBest, active };
}

function renderDaySelector() {
  const select = document.getElementById("daySelect");
  const cal = state.raw?.medios_pago?.weekly_calendar || {};
  const todayKey = detectTodayDayKey();
  const opts = [
    `<option value="auto">Distintos días (mejor promo por súper)</option>`,
    ...Object.entries(cal).map(([k, v]) => {
      const tag = k === todayKey ? " (Hoy)" : v.is_golden_day ? " 🌟" : "";
      return `<option value="${esc(k)}">${esc(v.day_name)}${tag}</option>`;
    }),
  ];
  select.innerHTML = opts.join("");
  select.value = state.dayKey;
}

function computeDayComparison(activePlan) {
  const cal = state.raw?.medios_pago?.weekly_calendar || {};
  const todayKey = detectTodayDayKey();
  const activeStores = activePlan?.activeStores || [];
  const shippingTotal = activePlan?.shippingTotal || 0;

  const days = Object.entries(cal).map(([dKey, dObj]) => {
    let totalReintegro = 0;
    let totalNeto = 0;
    const perStore = {};
    for (const st of activeStores) {
      const items = activePlan.byStore[st]?.items || [];
      const calc = calcStoreReintegro(st, items, dKey, false);
      perStore[st] = calc;
      totalReintegro = Number((totalReintegro + calc.reintegro).toFixed(2));
      totalNeto = Number((totalNeto + calc.neto).toFixed(2));
    }
    const totalFinal = Number((totalNeto + shippingTotal).toFixed(2));
    return {
      dKey,
      dayName: dObj.day_name || dKey,
      isGolden: Boolean(dObj.is_golden_day),
      isToday: dKey === todayKey,
      totalReintegro,
      totalNeto,
      totalFinal,
      perStore,
      highlights: Array.isArray(dObj.highlights) ? dObj.highlights : [],
    };
  });

  // Mejor día único (menor total final; en empate prioriza is_golden_day)
  let bestDay = null;
  for (const d of days) {
    if (
      !bestDay ||
      d.totalFinal < bestDay.totalFinal - 0.5 ||
      (Math.abs(d.totalFinal - bestDay.totalFinal) <= 0.5 && d.isGolden && !bestDay.isGolden)
    ) {
      bestDay = d;
    }
  }

  // Mejor día individual por cada supermercado activo
  const bestDayByStore = {};
  let splitMaxReintegro = 0;
  for (const st of activeStores) {
    let bestForSt = null;
    for (const d of days) {
      const calc = d.perStore[st];
      if (!calc) continue;
      if (
        !bestForSt ||
        calc.reintegro > bestForSt.reintegro + 0.5 ||
        (Math.abs(calc.reintegro - bestForSt.reintegro) <= 0.5 && d.isGolden && !bestForSt.isGolden)
      ) {
        bestForSt = { dKey: d.dKey, dayName: d.dayName, ...calc };
      }
    }
    if (bestForSt) {
      bestDayByStore[st] = bestForSt;
      splitMaxReintegro = Number((splitMaxReintegro + bestForSt.reintegro).toFixed(2));
    }
  }

  return { days, bestDay, bestDayByStore, splitMaxReintegro };
}

function getSavingThresholds() {
  const th = state.raw?.medios_pago?.saving_thresholds || {};
  return {
    marginalMax: Number(th.marginal_max_ars || 5000),
    significantMin: Number(th.significant_min_ars || 10000),
  };
}

function classifyDiff(diffArs, refLabel = "la más barata") {
  const { marginalMax, significantMin } = getSavingThresholds();
  const abs = Math.round(Number(diffArs || 0));
  if (abs <= 1) {
    return { tier: "best", badge: "🏆 Opción más barata", shortBadge: "Más barata" };
  }
  if (abs >= significantMin) {
    return {
      tier: "high",
      badge: `💸 Gastás $${fmtMoney(abs)} de más vs ${refLabel}`,
      shortBadge: `+$${fmtMoney(abs)} de más`,
    };
  }
  if (abs > marginalMax) {
    return {
      tier: "mid",
      badge: `⚖️ Gastás $${fmtMoney(abs)} de más vs ${refLabel}`,
      shortBadge: `+$${fmtMoney(abs)} de más`,
    };
  }
  return {
    tier: "low",
    badge: `🤏 +$${fmtMoney(abs)} vs ${refLabel} (no cambia la aguja)`,
    shortBadge: `+$${fmtMoney(abs)} · casi igual`,
  };
}

function formatPlanStoresSummary(plan, fallbackDayName = null) {
  const storeMeta = state.raw?.store_meta || {};
  return (plan?.activeStores || [])
    .map((st) => {
      const b = plan.byStore[st];
      const shortName = (storeMeta[st]?.name || st).replace(" Digital / Sucursal", "").replace(" Online", "");
      const modeTxt = b.shippingMode === "pickup" ? "Presencial $0" : "Envío";
      const pct = Math.round((b.promo?.pct || 0) * 100);
      const dayTxt = b.promo?.day_name || fallbackDayName;
      const promoPart = pct > 0 ? ` · -${pct}%` : "";
      const dayPart = dayTxt ? `${dayTxt} · ` : "";
      return `${shortName} (${dayPart}${modeTxt}${promoPart})`;
    })
    .join(" + ");
}

function computeStrategyScenarios() {
  const rows = state.raw?.comparison?.rows || [];
  const cal = state.raw?.medios_pago?.weekly_calendar || {};
  const storeMeta = state.raw?.store_meta || {};
  const todayKey = detectTodayDayKey();

  if (rows.length === 0) {
    return {
      scenarios: [],
      complete: [],
      incomplete: [],
      maxFoundCount: 0,
      cheapestComplete: null,
      bestMultiDay: null,
      bestSameDay: null,
      bestSingleStore: null,
    };
  }

  const autoPlans = computeBestPlans("auto", false);
  const scenarios = [];

  if (autoPlans.pair) {
    const daySet = new Set(
      autoPlans.pair.activeStores
        .map((st) => autoPlans.pair.byStore[st]?.promo?.day_key)
        .filter(Boolean)
    );
    scenarios.push({
      id: "multi_pair",
      kind: "multi_day",
      title: "🔀 Distintos días (2 súpers)",
      subtitle: daySet.size > 1 ? "Cada súper en su mejor día de promo" : "Combinación automática por súper",
      storesLine: formatPlanStoresSummary(autoPlans.pair),
      targetDayKey: "auto",
      targetPlanMode: "pair",
      forcedStore: null,
      plan: autoPlans.pair,
    });
  }

  for (const [dKey, dObj] of Object.entries(cal)) {
    const dayPlans = computeBestPlans(dKey, false);
    const dp = dayPlans.autoBest;
    if (!dp) continue;
    const dName = dObj.day_name || dKey;
    scenarios.push({
      id: `day_${dKey}`,
      kind: "same_day",
      dayKey: dKey,
      title: `📅 Todo el ${dName}`,
      subtitle: dp.activeStores.length > 1 ? "2 súpers ese mismo día" : "1 solo súper ese día",
      storesLine: formatPlanStoresSummary(dp, dName),
      targetDayKey: dKey,
      targetPlanMode: "auto_best",
      forcedStore: null,
      isToday: dKey === todayKey,
      isGolden: Boolean(dObj.is_golden_day),
      plan: dp,
    });
  }

  for (const [st, sPlan] of Object.entries(autoPlans.singlesByStore || {})) {
    const metaName = (storeMeta[st]?.name || st).replace(" Digital / Sucursal", "");
    const b = sPlan.byStore[st];
    const bestDayKey = b?.promo?.day_key || "auto";
    const bestDayName = b?.promo?.day_name || (b?.promo?.pct > 0 ? "Mejor promo" : "Cualquier día");
    scenarios.push({
      id: `single_${st}`,
      kind: "single_store",
      title: `🏪 Todo en ${metaName}`,
      subtitle: `1 solo súper · ${bestDayName}`,
      storesLine: formatPlanStoresSummary(sPlan, bestDayName),
      targetDayKey: bestDayKey,
      targetPlanMode: "custom",
      forcedStore: st,
      plan: sPlan,
    });
  }

  const maxFoundCount = Math.max(0, ...scenarios.map((s) => s.plan.foundCount || 0));
  const complete = scenarios
    .filter((s) => s.plan.foundCount === maxFoundCount)
    .sort((a, b) => a.plan.totalFinal - b.plan.totalFinal);
  const incomplete = scenarios
    .filter((s) => s.plan.foundCount < maxFoundCount)
    .sort((a, b) => b.plan.foundCount - a.plan.foundCount || a.plan.totalFinal - b.plan.totalFinal);

  const cheapestComplete = complete[0] || null;
  const cheapestTotal = cheapestComplete ? cheapestComplete.plan.totalFinal : 0;
  const cheapestRef = cheapestComplete
    ? cheapestComplete.title.replace(/^[^\wÁÉÍÓÚáéíóúÑñ]+/u, "").trim()
    : "la más barata";

  for (const s of [...complete, ...incomplete]) {
    const missingCount = maxFoundCount - (s.plan.foundCount || 0);
    s.missingCount = missingCount;
    s.diffFromBest = missingCount === 0
      ? Number((s.plan.totalFinal - cheapestTotal).toFixed(2))
      : null;
    s.diffInfo = s.diffFromBest !== null
      ? classifyDiff(s.diffFromBest, cheapestRef)
      : {
          tier: "incomplete",
          badge: `⚠️ Cubre ${s.plan.foundCount}/${maxFoundCount} productos`,
          shortBadge: `Faltan ${missingCount}`,
        };
  }

  const bestMultiDay = complete.find((s) => s.kind === "multi_day") || null;
  const bestSameDay = complete.find((s) => s.kind === "same_day") || null;
  const bestSingleStore = complete.find((s) => s.kind === "single_store") || null;

  return {
    scenarios: [...complete, ...incomplete],
    complete,
    incomplete,
    maxFoundCount,
    cheapestComplete,
    bestMultiDay,
    bestSameDay,
    bestSingleStore,
  };
}

function computePaymentComparison() {
  const prevPayMode = state.paymentMode;
  const prevStorePayOverrides = state.storePaymentOverrides;
  const prevPromoOverrides = state.promoOverrides;

  const modes = [
    { mode: "mixed", icon: "🔀", label: "Mixto", subLabel: "Combina crédito + en cuenta" },
    { mode: "credit", icon: "💳", label: "Todo Crédito", subLabel: "Pagás el mes que viene" },
    { mode: "debit", icon: "💵", label: "Todo En cuenta", subLabel: "Dinero en cuenta / débito hoy" },
  ];

  const results = [];
  try {
    state.storePaymentOverrides = {};
    state.promoOverrides = {};
    for (const m of modes) {
      state.paymentMode = m.mode;
      const plans = computeBestPlans(state.dayKey, false);
      results.push({ ...m, plan: plans.active });
    }
  } finally {
    state.paymentMode = prevPayMode;
    state.storePaymentOverrides = prevStorePayOverrides;
    state.promoOverrides = prevPromoOverrides;
  }

  const maxFound = Math.max(...results.map((r) => r.plan?.foundCount || 0), 0);
  const completePay = results
    .filter((r) => r.plan && (r.plan.foundCount || 0) === maxFound && r.plan.activeStores.length > 0);
  const cheapestPayTotal = completePay.length > 0
    ? Math.min(...completePay.map((r) => r.plan.totalFinal))
    : Infinity;
  const cheapestPayObj = completePay.find((r) => Math.abs(r.plan.totalFinal - cheapestPayTotal) < 0.01) || null;
  const cheapestPayRef = cheapestPayObj ? cheapestPayObj.label : "la más barata";

  return results.map((r) => {
    const isComplete = Boolean(r.plan && (r.plan.foundCount || 0) === maxFound && r.plan.activeStores.length > 0);
    const diffFromBest = isComplete && Number.isFinite(cheapestPayTotal)
      ? Number((r.plan.totalFinal - cheapestPayTotal).toFixed(2))
      : null;
    const diffInfo = diffFromBest !== null
      ? classifyDiff(diffFromBest, cheapestPayRef)
      : { tier: "incomplete", badge: "Sin cobertura", shortBadge: "Incompleto" };
    return {
      ...r,
      diffFromBest,
      diffInfo,
    };
  });
}

function computeShippingComparison() {
  const prevShipMode = state.shippingMode;
  const prevStoreModeOverrides = state.storeModeOverrides;
  const prevPromoOverrides = state.promoOverrides;

  const modes = [
    { mode: "delivery", icon: "🚚", label: "Envío" },
    { mode: "hybrid", icon: "🔀", label: "Mixto" },
    { mode: "pickup", icon: "🏪", label: "Todo presencial" },
  ];

  const results = [];
  try {
    state.storeModeOverrides = {};
    state.promoOverrides = {};
    for (const m of modes) {
      state.shippingMode = m.mode;
      const plans = computeBestPlans(state.dayKey, false);
      const stores = getActiveStores();
      results.push({
        ...m,
        plan: plans.active,
        included: stores.filter((st) => isStoreAllowedInShippingMode(st)),
        excluded: stores.filter((st) => !isStoreAllowedInShippingMode(st)),
      });
    }
  } finally {
    state.shippingMode = prevShipMode;
    state.storeModeOverrides = prevStoreModeOverrides;
    state.promoOverrides = prevPromoOverrides;
  }

  const maxFound = Math.max(...results.map((r) => r.plan?.foundCount || 0), 0);
  const completeShip = results.filter(
    (r) => r.plan && (r.plan.foundCount || 0) === maxFound && r.plan.activeStores.length > 0
  );
  const cheapestShipTotal = completeShip.length > 0
    ? Math.min(...completeShip.map((r) => r.plan.totalFinal))
    : Infinity;
  const cheapestShipObj = completeShip.find((r) => Math.abs(r.plan.totalFinal - cheapestShipTotal) < 0.01) || null;
  const cheapestShipRef = cheapestShipObj ? cheapestShipObj.label : "la más barata";

  return results.map((r) => {
    const foundCount = r.plan?.foundCount || 0;
    const isComplete = Boolean(r.plan && foundCount === maxFound && r.plan.activeStores.length > 0);
    const diffFromBest = isComplete && Number.isFinite(cheapestShipTotal)
      ? Number((r.plan.totalFinal - cheapestShipTotal).toFixed(2))
      : null;
    const diffInfo = diffFromBest !== null
      ? classifyDiff(diffFromBest, cheapestShipRef)
      : {
          tier: "incomplete",
          badge: `⚠️ Cubre ${foundCount}/${maxFound} prod.`,
          shortBadge: `Cubre ${foundCount}/${maxFound}`,
        };
    return {
      ...r,
      diffFromBest,
      diffInfo,
    };
  });
}

function shortStoreName(st) {
  return String(state.raw?.store_meta?.[st]?.name || st).split(" / ")[0];
}

function renderBestDaysPanel(activePlan, shippingComparisonPre = null) {
  const panel = document.getElementById("bestDaysPanel");
  if (!panel || !activePlan || activePlan.activeStores.length === 0) {
    if (panel) panel.classList.add("hidden");
    return;
  }
  panel.classList.remove("hidden");

  const mp = state.raw?.medios_pago || {};
  const cal = mp.weekly_calendar || {};
  const storeMeta = state.raw?.store_meta || {};
  const { marginalMax, significantMin } = getSavingThresholds();
  const { days, bestDay } = computeDayComparison(activePlan);
  const strategyData = computeStrategyScenarios();
  const {
    scenarios,
    cheapestComplete,
    bestMultiDay,
    bestSameDay,
    bestSingleStore,
  } = strategyData;

  const activeStoresSet = new Set(activePlan.activeStores);
  const isCustomSingleStore = state.planMode === "custom" && activePlan.activeStores.length === 1;
  const currentSingleStore = isCustomSingleStore ? activePlan.activeStores[0] : null;

  const sameDayByKey = {};
  for (const s of scenarios) {
    if (s.kind === "same_day" && s.dayKey) sameDayByKey[s.dayKey] = s;
  }

  // "Activa" = el plan que realmente muestran el hero y el ticket (mismos súpers y mismo total).
  const planSig = (p) => (p ? [...p.activeStores].sort().join("+") : "");
  const isSamePlan = (a, b) => Boolean(a && b) && planSig(a) === planSig(b) && Math.abs(a.totalFinal - b.totalFinal) < 1;
  const dayCardMatches = [
    ...(bestMultiDay ? [{ key: "auto", plan: bestMultiDay.plan }] : []),
    ...Object.keys(cal).map((dKey) => ({ key: dKey, plan: sameDayByKey[dKey]?.plan })),
  ].filter((c) => isSamePlan(c.plan, activePlan));
  const activeDayCardKey = (dayCardMatches.find((c) => c.key === state.dayKey) || dayCardMatches[0])?.key ?? null;
  const preferredScenarioKind = isCustomSingleStore
    ? "single_store"
    : state.dayKey !== "auto"
      ? "same_day"
      : state.planMode === "pair"
        ? "multi_day"
        : null;
  const matchingScenarios = scenarios.filter((sc) => isSamePlan(sc.plan, activePlan));
  const activeScenario =
    matchingScenarios.find(
      (sc) =>
        sc.kind === preferredScenarioKind &&
        (sc.kind !== "same_day" || sc.dayKey === state.dayKey) &&
        (sc.kind !== "single_store" || sc.forcedStore === currentSingleStore)
    ) ||
    matchingScenarios[0] ||
    null;

  // Verdict en 1 línea: .verdict-pill + máx. 1 .verdict-split principal si hay gap importante
  let mainSplitBullet = "";
  const gapSameDay = bestMultiDay && bestSameDay
    ? Math.round(bestSameDay.plan.totalFinal - bestMultiDay.plan.totalFinal)
    : 0;
  const sameDayClean = bestSameDay ? bestSameDay.title.replace("📅 ", "") : "";
  const hasSingleDiff = bestSingleStore && cheapestComplete && bestSingleStore.id !== cheapestComplete.id;
  const gapSingle = hasSingleDiff
    ? Math.round(bestSingleStore.plan.totalFinal - cheapestComplete.plan.totalFinal)
    : 0;
  const singleClean = bestSingleStore ? bestSingleStore.title.replace("🏪 ", "") : "";

  if (bestMultiDay && bestSameDay && gapSameDay >= significantMin) {
    mainSplitBullet = `<span class="verdict-split verdict-high">🔥 <strong>Distintos días vs mismo día:</strong> separando días ahorrás <strong>$${fmtMoney(gapSameDay)}</strong> vs ${esc(sameDayClean)}</span>`;
  } else if (hasSingleDiff && gapSingle >= significantMin) {
    mainSplitBullet = `<span class="verdict-split verdict-high">🏪 <strong>1 súper vs dividir:</strong> ${esc(singleClean)} cuesta <strong>$${fmtMoney(gapSingle)} más</strong></span>`;
  } else if (bestMultiDay && bestSameDay && gapSameDay > marginalMax) {
    mainSplitBullet = `<span class="verdict-split">⚖️ <strong>Distintos días:</strong> ahorrás <strong>$${fmtMoney(gapSameDay)}</strong> vs ${esc(sameDayClean)}</span>`;
  } else if (hasSingleDiff && gapSingle > marginalMax) {
    mainSplitBullet = `<span class="verdict-split">🏪 <strong>1 súper vs dividir:</strong> ${esc(singleClean)} +<strong>$${fmtMoney(gapSingle)}</strong></span>`;
  }

  const verdictHtml = cheapestComplete
    ? `
      <div class="best-day-verdict">
        <span class="verdict-pill">🏆 Más barata: <strong>${esc(cheapestComplete.title.replace(/^[^\wÁÉÍÓÚáéíóúÑñ]+/u, "").trim())}</strong> · $${fmtMoney(cheapestComplete.plan.totalFinal)} · ${esc(cheapestComplete.plan.activeStores.map(shortStoreName).join(" + "))}</span>
        ${mainSplitBullet}
      </div>
    `
    : "";

  // Tira superior: tarjeta "Distintos días" + los 6 días de la semana (cada uno re-optimizado)
  const multiCardHtml = bestMultiDay
    ? (() => {
        const isSelected = activeDayCardKey === "auto";
        const isWinner = cheapestComplete?.id === bestMultiDay.id;
        const p = bestMultiDay.plan;
        const storeBadges = p.activeStores
          .map((st) => {
            const b = p.byStore[st];
            const shortName = (storeMeta[st]?.name || st).split(" ")[0];
            const pct = Math.round((b.promo?.pct || 0) * 100);
            const dayShort = b.promo?.day_name ? ` ${b.promo.day_name.slice(0, 3)}` : "";
            return `<span class="day-promo-chip">${esc(shortName)}${esc(dayShort)}${pct > 0 ? ` ${pct}%` : ""}</span>`;
          })
          .join("");
        return `
          <button type="button" class="day-card day-card-multi ${isSelected ? "selected" : ""} ${isWinner ? "winner" : ""}" data-select-day="auto" aria-pressed="${isSelected}">
            <div class="day-card-top">
              <span class="day-card-name">🔀 Distintos días</span>
              <span class="day-card-badges">
                ${isWinner ? `<span class="day-badge best">Más barata</span>` : ""}
              </span>
            </div>
            <div class="day-card-price">$${fmtMoney(p.totalFinal)}</div>
            <div class="day-card-save ${bestMultiDay.diffFromBest > 0 ? `diff-tier-${bestMultiDay.diffInfo.tier}` : "text-green"}">
              ${bestMultiDay.diffFromBest > 0 ? esc(bestMultiDay.diffInfo.shortBadge) : `-$${fmtMoney(p.totalReintegro)} tarjeta`}
            </div>
            <div class="day-card-chips">${storeBadges}</div>
          </button>
        `;
      })()
    : "";

  const dayCardsHtml = Object.entries(cal)
    .map(([dKey, dObj]) => {
      const sc = sameDayByKey[dKey];
      const dp = sc?.plan;
      const fallbackDay = days.find((x) => x.dKey === dKey);
      const totalFinal = dp ? dp.totalFinal : (fallbackDay?.totalFinal || 0);
      const totalReint = dp ? dp.totalReintegro : (fallbackDay?.totalReintegro || 0);
      const isSelected = activeDayCardKey === dKey;
      const isDayFilter = !isSelected && state.dayKey === dKey;
      const isWinner = sc && cheapestComplete?.id === sc.id;
      const isToday = dKey === detectTodayDayKey();
      const storesUsed = dp ? dp.activeStores : activePlan.activeStores;
      const storeBadges = storesUsed
        .map((st) => {
          const calc = dp ? dp.byStore[st] : fallbackDay?.perStore[st];
          const shortName = (storeMeta[st]?.name || st).split(" ")[0];
          if (!calc || calc.reintegro <= 0) return "";
          const pctTxt = `${Math.round((calc.promo?.pct || 0) * 100)}%`;
          return `<span class="day-promo-chip">${esc(shortName)} ${pctTxt}</span>`;
        })
        .filter(Boolean)
        .join("");
      const diffTxt = sc && sc.diffFromBest > 0
        ? sc.diffInfo.shortBadge
        : (totalReint > 0 ? `-$${fmtMoney(totalReint)} tarjeta` : "Sin reintegro");
      const diffClass = sc && sc.diffFromBest > 0
        ? `diff-tier-${sc.diffInfo.tier}`
        : (totalReint > 0 ? "text-green" : "muted");

      return `
        <button type="button" class="day-card ${isSelected ? "selected" : ""} ${isDayFilter ? "day-filter-on" : ""} ${isWinner ? "winner" : ""}" data-select-day="${esc(dKey)}" aria-pressed="${isSelected}">
          <div class="day-card-top">
            <span class="day-card-name">${esc(dObj.day_name || dKey)}</span>
            <span class="day-card-badges">
              ${isToday ? `<span class="day-badge today">Hoy</span>` : ""}
              ${isWinner ? `<span class="day-badge best">Mejor</span>` : ""}
            </span>
          </div>
          <div class="day-card-price">$${fmtMoney(totalFinal)}</div>
          <div class="day-card-save ${diffClass}">${esc(diffTxt)}</div>
          <div class="day-card-chips">${storeBadges || `<span class="day-promo-chip muted-chip">Precio lista/oferta</span>`}</div>
        </button>
      `;
    })
    .join("");

  // Tabla / lista completa con TODAS las opciones y su diferencia exacta en pesos
  const scenariosRowsHtml = scenarios
    .map((sc) => {
      const p = sc.plan;
      const isCurrent = activeScenario?.id === sc.id;
      const shipTxt = p.shippingTotal > 0 ? `Envío +$${fmtMoney(p.shippingTotal)}` : "Presencial $0 envío";
      return `
        <button type="button" class="scenario-row ${isCurrent ? "active" : ""} tier-${sc.diffInfo.tier}" data-scenario-id="${esc(sc.id)}" aria-pressed="${isCurrent}">
          <div class="scenario-main">
            <div class="scenario-title-line">
              <span class="scenario-title">${esc(sc.title)}</span>
              ${isCurrent ? `<span class="scenario-active-tag">Activa</span>` : ""}
            </div>
            <div class="scenario-stores">${esc(sc.storesLine)} · <span class="muted">${esc(shipTxt)}</span></div>
          </div>
          <div class="scenario-numbers">
            <div class="scenario-price">$${fmtMoney(p.totalFinal)}</div>
            <div class="scenario-diff-pill tier-${sc.diffInfo.tier}" title="${esc(sc.diffInfo.badge)}">${esc(sc.diffInfo.shortBadge)}</div>
          </div>
        </button>
      `;
    })
    .join("");

  // Qué promos aplican: si dayKey === "auto", mostramos el mejor día (bestDay) y opción de cambiar por día;
  // si eligió un día específico, mostramos todas las promos de ese día.
  const inspectDayKey = state.dayKey === "auto" ? (bestDay?.dKey || detectTodayDayKey()) : state.dayKey;
  const inspectDayObj = cal[inspectDayKey] || { day_name: inspectDayKey, highlights: [] };

  const rawHighlights = inspectDayObj.highlights || [];
  const filteredHighlights = state.showAllPromoStores
    ? rawHighlights
    : rawHighlights.filter((hl) => activeStoresSet.has(hl.store) || hl.store === "all");

  const promosListHtml = filteredHighlights.length > 0
    ? filteredHighlights
        .map((hl) => {
          const chBadge = getChannelBadge(hl.channel, hl.title, hl.notes);
          const applicable = isChannelCompatible(hl.channel, hl.title, hl.notes, hl.store);
          const nonStack = isNonStackablePromo(hl);
          const minP = Number(hl.min_purchase_ars || extractMinPurchaseFromText(`${hl.title || ""} ${hl.discount || ""} ${hl.notes || ""}`) || 0);
          const stMode = hl.store && hl.store !== "all" ? getStoreShippingMode(hl.store) : state.shippingMode;
          const stLabel =
            hl.store === "all"
              ? "Todos los súpers"
              : hl.store === "vital_nini"
                ? "Mayoristas (Vital / Nini)"
                : storeMeta[hl.store]?.name || hl.store;
          const isInCart = activeStoresSet.has(hl.store) || hl.store === "all";
          return `
            <div class="promo-detail-card ${applicable ? "applicable" : "not-applicable"}">
              <div class="promo-detail-top">
                <span class="promo-store-pill ${isInCart ? "in-cart" : ""}">${esc(stLabel)}</span>
                <div class="promo-detail-pills">
                  <span class="badge-stack-mode ${nonStack ? "non-stack" : "stack"}">${nonStack ? "No acumulable" : "Acumulable"}</span>
                  ${minP > 0 ? `<span class="promo-min-pill">Mín. $${fmtMoney(minP)}</span>` : ""}
                  <span class="promo-channel-pill ${applicable ? "ok" : "warn"}">${chBadge.icon} ${esc(chBadge.label)}</span>
                </div>
              </div>
              <div class="promo-detail-discount">${esc(hl.discount)}</div>
              <div class="promo-detail-pay">💳 <strong>Medio de pago:</strong> ${esc(hl.payment)}</div>
              ${hl.notes ? `<div class="promo-detail-notes">${esc(hl.notes)}</div>` : ""}
              ${
                !applicable && stMode === "delivery"
                  ? `<div class="promo-detail-skip">⚠️ Requiere compra presencial en caja (cambiá a "🔀 Mixto" o "🏪 Presencial ($0)" para aplicarlo)</div>`
                  : ""
              }
            </div>
          `;
        })
        .join("")
    : `<p class="muted" style="margin:6px 0">No hay promos bancarias cargadas para tus súpers elegidos el ${esc(inspectDayObj.day_name)} en modalidad ${esc(getEffectiveChannelSummary(activePlan))}. Probá "Ver todos los súpers + Mayoristas" o elegí otro día arriba.</p>`;

  const paymentComparison = computePaymentComparison();
  const paymentCompareHtml = paymentComparison
    .map((c) => {
      if (!c.plan) return "";
      const isSelected = state.paymentMode === c.mode && Object.keys(state.storePaymentOverrides || {}).length === 0;
      const isBest = c.diffFromBest === 0;
      const diffText = c.diffFromBest === null
        ? c.diffInfo.shortBadge
        : isBest
          ? "🏆 Más barato"
          : c.diffInfo.shortBadge;
      const diffCls = isBest
        ? "pay-cmp-best"
        : c.diffInfo.tier === "high"
          ? "diff-tier-high"
          : c.diffInfo.tier === "mid"
            ? "diff-tier-mid"
            : "diff-tier-low";
      return `
        <button type="button" class="pay-cmp-card ${isSelected ? "active" : ""}" data-select-paymode="${esc(c.mode)}" aria-pressed="${isSelected}">
          <div class="pay-cmp-top">
            <span class="pay-cmp-title">${c.icon} ${esc(c.label)}</span>
            <span class="pay-cmp-price">$${fmtMoney(c.plan.totalFinal)}</span>
          </div>
          <div class="pay-cmp-split">Hoy: $${fmtMoney(c.plan.totalCashDue)} · Mes sig.: $${fmtMoney(c.plan.totalCreditDue)}</div>
          <div class="pay-cmp-diff ${diffCls}">${esc(diffText)}</div>
        </button>
      `;
    })
    .join("");

  const bestPayObj = paymentComparison.find((c) => c.diffFromBest === 0) || paymentComparison.find((c) => c.plan);
  const bestPayLabel = bestPayObj?.plan
    ? `${bestPayObj.label} $${fmtMoney(bestPayObj.plan.totalFinal)}`
    : "Comparar";

  const shippingComparison = shippingComparisonPre || computeShippingComparison();
  const bestShipObj = shippingComparison.find((c) => c.diffFromBest === 0) || shippingComparison.find((c) => c.plan);
  const bestShipLabel = bestShipObj?.plan
    ? `${bestShipObj.label} $${fmtMoney(bestShipObj.plan.totalFinal)}`
    : "Comparar";
  const shippingCompareHtml = shippingComparison
    .map((c) => {
      if (!c.plan) return "";
      const isSelected = state.shippingMode === c.mode && Object.keys(state.storeModeOverrides || {}).length === 0;
      const isBest = c.diffFromBest === 0;
      const diffText = c.diffFromBest === null
        ? c.diffInfo.badge
        : isBest
          ? "🏆 Más barata"
          : c.diffInfo.badge;
      const diffCls = isBest
        ? "pay-cmp-best"
        : c.diffInfo.tier === "high"
          ? "diff-tier-high"
          : c.diffInfo.tier === "mid"
            ? "diff-tier-mid"
            : "diff-tier-low";
      const storesTxt = (c.plan.activeStores || []).map(shortStoreName).join(" + ");
      const inclTxt = (c.included || []).map(shortStoreName).join(", ");
      const exclTxt = (c.excluded || []).map(shortStoreName).join(", ");
      const shipTxt = c.plan.shippingTotal > 0 ? `Envío $${fmtMoney(c.plan.shippingTotal)}` : "$0 envío";
      return `
        <button type="button" class="pay-cmp-card ${isSelected ? "active" : ""}" data-select-shipmode="${esc(c.mode)}" aria-pressed="${isSelected}">
          <div class="pay-cmp-top">
            <span class="pay-cmp-title">${c.icon} ${esc(c.label)}</span>
            <span class="pay-cmp-price">$${fmtMoney(c.plan.totalFinal)}</span>
          </div>
          <div class="pay-cmp-split">${esc(storesTxt || "Sin súpers")} · ${shipTxt} · ${c.plan.foundCount}/${c.plan.itemsCount} prod.</div>
          <div class="pay-cmp-diff ${diffCls}">${esc(diffText)}</div>
          <div class="pay-cmp-scope">Incluye: ${esc(inclTxt || "—")}${exclTxt ? ` · Fuera: ${esc(exclTxt)}` : ""}</div>
        </button>
      `;
    })
    .join("");

  const BEST_DAYS_TABS = ["days", "shipping", "payment", "scenarios", "promos"];
  if (!BEST_DAYS_TABS.includes(state.bestDaysTab)) state.bestDaysTab = "days";
  state.promosExpanded = state.bestDaysTab === "promos";
  const activeTab = state.bestDaysTab;

  // Delta en la pestaña solo si esa dimensión tiene una opción más barata que el plan activo (más que el umbral marginal).
  const sameCoverage = (p) => p && p.foundCount >= activePlan.foundCount;
  const minTotal = (plansList) => {
    const vals = plansList.filter(sameCoverage).map((p) => p.totalFinal);
    return vals.length > 0 ? Math.min(...vals) : Infinity;
  };
  const tabDeltaHtml = (minVal) => {
    const d = activePlan.totalFinal - minVal;
    return state.planMode !== "custom" && Number.isFinite(minVal) && d > marginalMax ? ` <span class="tab-delta">−$${fmtMoney(d)}</span>` : "";
  };
  const tabDefs = [
    {
      id: "days",
      label: "📅 Día",
      delta: tabDeltaHtml(minTotal([bestMultiDay?.plan, ...Object.values(sameDayByKey).map((s) => s.plan)])),
    },
    { id: "shipping", label: "🚚 Entrega", delta: tabDeltaHtml(minTotal(shippingComparison.map((c) => c.plan))) },
    { id: "payment", label: "💳 Pago", delta: tabDeltaHtml(minTotal(paymentComparison.map((c) => c.plan))) },
    { id: "scenarios", label: `📊 Todas (${scenarios.length})`, delta: tabDeltaHtml(minTotal([cheapestComplete?.plan])) },
    { id: "promos", label: `🏷️ Promos (${filteredHighlights.length})`, delta: "" },
  ];
  const tabsHtml = tabDefs
    .map(
      (t) => `<button type="button" role="tab" id="bd-tab-${t.id}" aria-controls="bd-panel" aria-selected="${activeTab === t.id}" tabindex="${activeTab === t.id ? "0" : "-1"}" class="best-days-tab ${activeTab === t.id ? "active" : ""}" data-bestdays-tab="${t.id}">${esc(t.label)}${t.delta}</button>`
    )
    .join("");

  panel.innerHTML = `
    <div class="best-days-header">
      <div class="best-days-header-main">
        <div class="best-days-title-row">
          <h3>📅 ¿Qué día y modalidad conviene comprar?</h3>
          ${state.dayKey !== "auto" || isCustomSingleStore ? `<button type="button" class="btn-xs" id="resetAutoDayBtn">🔀 Volver a Distintos días</button>` : ""}
        </div>
        ${verdictHtml}
      </div>
    </div>

    <div class="best-days-tabs" role="tablist" aria-label="Comparar por día, entrega, pago, todas las opciones y promos">
      ${tabsHtml}
    </div>

    <div role="tabpanel" id="bd-panel" aria-labelledby="bd-tab-${activeTab}">

    ${
      activeTab === "days"
        ? `<div class="days-strip">
            ${multiCardHtml}
            ${dayCardsHtml}
          </div>`
        : ""
    }

    ${
      activeTab === "shipping"
        ? `<div class="payment-compare-section">
            <div class="payment-compare-head">
              <span>🚚 <strong>Envío vs Mixto vs Todo presencial</strong> — según los súpers que marcaste para envío o para ir al local.</span>
            </div>
            <div class="payment-compare-strip">
              ${shippingCompareHtml}
            </div>
          </div>`
        : ""
    }

    ${
      activeTab === "payment"
        ? `<div class="payment-compare-section">
            <div class="payment-compare-head">
              <span>💳 <strong>Comparación por forma de pago</strong> — Crédito (mes sig.) vs En cuenta (hoy) vs Mixto</span>
            </div>
            <div class="payment-compare-strip">
              ${paymentCompareHtml}
            </div>
          </div>`
        : ""
    }

    ${
      activeTab === "scenarios"
        ? `<div class="scenarios-section">
            <div class="scenarios-head">
              <span>📊 <strong>Todas las opciones (${scenarios.length})</strong> — cuánto gastás de más vs ${cheapestComplete ? `<strong>${esc(cheapestComplete.title)} ($${fmtMoney(cheapestComplete.plan.totalFinal)})</strong>` : "la más barata"}</span>
              <span class="scenarios-legend">🤏 ≤ $${fmtMoney(marginalMax)} extra no cambia la aguja · 💸 ≥ $${fmtMoney(significantMin)} gastás mucho de más</span>
            </div>
            ${
              (() => {
                const excludedNoDelivery = getActiveStores().filter((st) => state.shippingMode === "delivery" && !isDeliverySupported(st));
                if (excludedNoDelivery.length === 0) return "";
                const names = excludedNoDelivery.map((st) => {
                  const br = state.raw?.medios_pago?.store_channel_preferences?.[st]?.branch_name;
                  return br ? `${storeMeta[st]?.name || st} (${br})` : (storeMeta[st]?.name || st);
                }).join(", ");
                return `<div class="no-delivery-banner">ℹ️ <strong>Sin envíos en ${esc(getUserCity())}:</strong> ${esc(names)} queda fuera de <em>Todo Envío</em>. Pasá a <strong>🔀 Mixto (Envío + Presencial)</strong> arriba para incluirlo con $0 de envío y stock real de sucursal.</div>`;
              })()
            }
            <div class="scenarios-list">
              ${activeScenario ? "" : `<div class="scenario-row scenario-current-custom">Tu armado actual: <strong>$${fmtMoney(activePlan.totalFinal)}</strong></div>`}
              ${scenariosRowsHtml}
            </div>
          </div>`
        : ""
    }

    ${
      activeTab === "promos"
        ? `<div class="promos-applied-section">
            <div class="promos-applied-head">
              <span>🏷️ <strong>Promos que aplican el ${esc(inspectDayObj.day_name)}</strong> (${esc(getEffectiveChannelSummary(activePlan))})</span>
              <button type="button" class="btn-xs" id="toggleAllStoresPromosBtn">
                ${state.showAllPromoStores ? "Mostrar solo súpers de mi carrito" : "Ver todos los súpers + Mayoristas"}
              </button>
            </div>
            <div class="promos-detail-grid">
              ${promosListHtml}
            </div>
          </div>`
        : ""
    }
    </div>
  `;

  panel.querySelectorAll("[data-bestdays-tab]").forEach((btn) => {
    btn.addEventListener("keydown", (e) => {
      const idx = BEST_DAYS_TABS.indexOf(btn.dataset.bestdaysTab);
      let next = null;
      if (e.key === "ArrowRight") next = BEST_DAYS_TABS[(idx + 1) % BEST_DAYS_TABS.length];
      else if (e.key === "ArrowLeft") next = BEST_DAYS_TABS[(idx - 1 + BEST_DAYS_TABS.length) % BEST_DAYS_TABS.length];
      else if (e.key === "Home") next = BEST_DAYS_TABS[0];
      else if (e.key === "End") next = BEST_DAYS_TABS[BEST_DAYS_TABS.length - 1];
      if (!next) return;
      e.preventDefault();
      state.bestDaysTab = next;
      state.promosExpanded = next === "promos";
      renderBestDaysPanel(activePlan, shippingComparison);
      panel.querySelector(`[data-bestdays-tab="${next}"]`)?.focus();
    });
    btn.addEventListener("click", () => {
      const tab = btn.dataset.bestdaysTab;
      state.bestDaysTab = tab;
      state.promosExpanded = state.bestDaysTab === "promos";
      preserveFocus(() => renderBestDaysPanel(activePlan, shippingComparison));
    });
  });

  panel.querySelectorAll("[data-select-day]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const dk = btn.dataset.selectDay;
      state.dayKey = dk === "auto" ? "auto" : (state.dayKey === dk ? "auto" : dk);
      state.customSelections = {};
      state.planMode = "auto_best";
      state.promoOverrides = {};
      const sel = document.getElementById("daySelect");
      if (sel) sel.value = state.dayKey;
      renderAll();
    });
  });

  panel.querySelectorAll("[data-select-paymode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.paymentMode = btn.dataset.selectPaymode || "mixed";
      state.storePaymentOverrides = {};
      state.promoOverrides = {};
      syncSegmented("#paymentModeToggle", state.paymentMode);
      renderAll();
    });
  });

  panel.querySelectorAll("[data-select-shipmode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.shippingMode = btn.dataset.selectShipmode || "hybrid";
      state.storeModeOverrides = {};
      state.promoOverrides = {};
      syncSegmented("#shippingToggle", state.shippingMode);
      renderAll();
    });
  });

  panel.querySelectorAll("[data-scenario-id]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const sc = scenarios.find((x) => x.id === btn.dataset.scenarioId);
      if (!sc) return;
      state.dayKey = sc.targetDayKey || "auto";
      state.promoOverrides = {};
      if (sc.forcedStore) {
        const nextCustom = {};
        const compRows = state.raw?.comparison?.rows || [];
        compRows.forEach((r, idx) => {
          if (getCandidateForRow(r, sc.forcedStore, state.variantMode)) {
            nextCustom[idx] = sc.forcedStore;
          }
        });
        state.customSelections = nextCustom;
        state.planMode = "custom";
      } else {
        state.customSelections = {};
        state.planMode = sc.targetPlanMode || "auto_best";
      }
      const sel = document.getElementById("daySelect");
      if (sel) sel.value = state.dayKey;
      renderAll();
    });
  });

  panel.querySelector("#resetAutoDayBtn")?.addEventListener("click", () => {
    state.dayKey = "auto";
    state.customSelections = {};
    state.planMode = "auto_best";
    state.promoOverrides = {};
    const sel = document.getElementById("daySelect");
    if (sel) sel.value = "auto";
    renderAll();
  });

  panel.querySelector("#toggleAllStoresPromosBtn")?.addEventListener("click", () => {
    state.showAllPromoStores = !state.showAllPromoStores;
    preserveFocus(() => renderBestDaysPanel(activePlan, shippingComparison));
  });
}

const SHIP_MODE_LABELS = { delivery: "🚚 Envío", hybrid: "🔀 Mixto", pickup: "🏪 Todo presencial" };
const PAY_MODE_LABELS = { mixed: "Mixto", credit: "Crédito", debit: "Débito" };

function renderHeroAndPlans(plans, shippingComparisonPre = null) {
  const { single, pair, custom, active } = plans;
  const headline = document.getElementById("heroHeadline");
  const subtext = document.getElementById("heroSubtext");
  const eyebrow = document.getElementById("heroEyebrow");

  if (!active) return;

  const todayKey = detectTodayDayKey();
  const { marginalMax } = getSavingThresholds();

  if (eyebrow) {
    const isAuto = state.planMode === "auto_best" && state.dayKey === "auto";
    eyebrow.textContent = `${isAuto ? "💡 Mejor opción" : "🧭 Tu elección"} con ${SHIP_MODE_LABELS[state.shippingMode] || "🚚 Envío"} · 💳 pago ${PAY_MODE_LABELS[state.paymentMode] || "Mixto"}`;
  }

  // Línea de decisión: qué día, en qué súper y con qué medio de pago (todo dato dinámico pasa por esc()).
  let todayCost = 0;
  let todayDiffers = false;
  const decisionParts = active.activeStores.map((st) => {
    const b = active.byStore[st] || {};
    const promo = b.promo;
    const name = `<strong>${esc(shortStoreName(st))}</strong>`;
    const promoApplies = Boolean(promo && promo.pct > 0 && b.reintegro > 0);
    const dayMismatch = promoApplies && Boolean(promo.day_key) && promo.day_key !== todayKey;
    if (dayMismatch) todayDiffers = true;
    todayCost += (dayMismatch ? Number(b.subtotal || 0) : Number(b.neto || 0)) + Number(b.shippingFee || 0);
    if (!promoApplies) return `en ${name}, cualquier día`;
    const dayPart = promo.day_name ? `el <strong>${esc(promo.day_name)}</strong> ` : "";
    const payPart = promo.payment
      ? ` pagando con <strong>${esc(promo.payment)}</strong>`
      : promo.label
        ? ` con <strong>${esc(promo.label)}</strong>`
        : "";
    return `${dayPart}en ${name}${payPart}`;
  });

  const eqCells = [`<span class="eq-cell"><span class="eq-label">Góndola</span> $${fmtMoney(active.totalGondola)}</span>`];
  if (active.shippingTotal > 0) {
    eqCells.push(`<span class="eq-op" aria-hidden="true">+</span><span class="eq-cell"><span class="eq-label">Envío</span> $${fmtMoney(active.shippingTotal)}</span>`);
  }
  if (active.totalReintegro > 0) {
    eqCells.push(`<span class="eq-op" aria-hidden="true">−</span><span class="eq-cell eq-green"><span class="eq-label">Reintegro</span> $${fmtMoney(active.totalReintegro)}</span>`);
  }
  eqCells.push(`<span class="eq-op" aria-hidden="true">=</span><span class="eq-cell eq-total"><span class="eq-label">Neto</span> $${fmtMoney(active.totalFinal)}</span>`);

  headline.innerHTML = `
    <h2 class="hero-title hero-decision">Comprá ${decisionParts.join(" · ")}</h2>
    <div class="hero-total-row">
      <span class="hero-total">$${fmtMoney(active.totalFinal)}</span>
      <span class="hero-total-label">Neto estimado con reintegro</span>
    </div>
    <div class="hero-equation" title="El reintegro es teórico: según el banco puede acreditarse días después.">${eqCells.join("")}</div>
  `;

  const metaParts = [`${active.foundCount}/${active.itemsCount} productos`];
  if (active.totalSavings > 0) metaParts.push(`<span class="text-green">Ahorrás $${fmtMoney(active.totalSavings)} vs precio de lista</span>`);
  let detailsHtml = `<p class="muted hero-meta">${metaParts.join(" · ")}</p>`;
  if (todayDiffers) {
    detailsHtml += `<p class="hero-day-warn">Hoy no aplica: comprando hoy pagarías ≈ $${fmtMoney(todayCost)}</p>`;
  }
  const shipCmp = shippingComparisonPre || computeShippingComparison();
  const cheaperShip = shipCmp
    .filter((c) => c.plan && c.mode !== state.shippingMode && c.plan.foundCount >= active.foundCount)
    .sort((a, b) => a.plan.totalFinal - b.plan.totalFinal)[0];
  if (state.planMode !== "custom" && cheaperShip && cheaperShip.plan.totalFinal < active.totalFinal - marginalMax) {
    const diff = active.totalFinal - cheaperShip.plan.totalFinal;
    detailsHtml += `<button type="button" class="hero-nudge" data-switch-ship="${esc(cheaperShip.mode)}">${esc(cheaperShip.icon)} Con ${esc(cheaperShip.label)} pagás $${fmtMoney(cheaperShip.plan.totalFinal)} (−$${fmtMoney(diff)}) · Cambiar</button>`;
  }
  subtext.innerHTML = detailsHtml;
  subtext.querySelector("[data-switch-ship]")?.addEventListener("click", (e) => {
    const mode = e.currentTarget.dataset.switchShip;
    state.shippingMode = mode;
    state.storeModeOverrides = {};
    state.promoOverrides = {};
    syncSegmented("#shippingToggle", mode);
    renderAll();
  });

  const pills = [];
  if (single) {
    const sName = single.activeStores.map(shortStoreName).join("");
    const isAct = active === single;
    pills.push(`
      <button type="button" class="plan-pill ${isAct ? "active" : ""}" data-plan="single" aria-pressed="${isAct}">
        <div class="plan-pill-top">
          <span>🏪 1 solo súper</span>
          <span>$${fmtMoney(single.totalFinal)}</span>
        </div>
        <div class="plan-pill-sub">${esc(sName)} · más simple</div>
      </button>
    `);
  }

  if (pair && single) {
    const diff = Number((single.totalFinal - pair.totalFinal).toFixed(2));
    const isAct = active === pair;
    const pNames = pair.activeStores.map(shortStoreName).join(" + ");
    const shipDelta = Number((pair.shippingTotal - single.shippingTotal).toFixed(2));
    const subLabel = diff > 0
      ? `Ahorrás $${fmtMoney(diff)} extra vs 1 súper`
      : shipDelta > 0 && Math.abs(diff) <= shipDelta
        ? `+$${fmtMoney(Math.abs(diff))} vs 1 súper (2º envío $${fmtMoney(shipDelta)})`
        : `+$${fmtMoney(Math.abs(diff))} vs 1 súper`;
    pills.push(`
      <button type="button" class="plan-pill ${isAct ? "active" : ""}" data-plan="pair" aria-pressed="${isAct}">
        <div class="plan-pill-top">
          <span>✂️ Dividir en 2</span>
          <span>$${fmtMoney(pair.totalFinal)}</span>
        </div>
        <div class="plan-pill-sub">${esc(pNames)} · ${esc(subLabel)}</div>
      </button>
    `);
  }

  if (custom) {
    const isAct = active === custom;
    pills.push(`
      <button type="button" class="plan-pill ${isAct ? "active" : ""}" data-plan="custom" aria-pressed="${isAct}">
        <div class="plan-pill-top">
          <span>✋ Armado manual</span>
          <span>$${fmtMoney(custom.totalFinal)}</span>
        </div>
        <div class="plan-pill-sub">${custom.activeStores.length} súper(s) elegidos</div>
      </button>
    `);
  }

  const pillsEl = document.getElementById("planPills");
  pillsEl.innerHTML = pills.join("");
  pillsEl.querySelectorAll("[data-plan]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.planMode = btn.dataset.plan;
      if (state.planMode !== "custom") state.customSelections = {};
      renderAll();
    });
  });
}

function renderAvatarHtml(imageUrl, catIcon, altText) {
  const imgSrc = imageUrl ? safeUrl(imageUrl) : "#";
  if (imgSrc !== "#") {
    return `
      <div class="prod-avatar">
        <img src="${esc(imgSrc)}" alt="${esc(altText)}" class="prod-thumb" loading="lazy"
             onerror="this.classList.add('hidden'); this.nextElementSibling.classList.remove('hidden');">
        <span class="prod-cat-icon hidden">${catIcon}</span>
        <span class="prod-cat-badge" title="Categoría">${catIcon}</span>
      </div>
    `;
  }
  return `
    <div class="prod-avatar">
      <span class="prod-cat-icon">${catIcon}</span>
    </div>
  `;
}

function rowMatchesSearch(row, q) {
  if (!q) return true;
  const req = row.requested || {};
  const baseHay = `${req.display_name || ""} ${req.raw || ""} ${req.canonical_key || ""}`.toLowerCase();
  if (baseHay.includes(q)) return true;
  for (const st of getActiveStores()) {
    for (const cand of [row.stores?.[st], row.savings_stores?.[st]]) {
      if (!cand) continue;
      const candHay = `${cand.name || ""} ${cand.brand || ""}`.toLowerCase();
      if (candHay.includes(q)) return true;
    }
  }
  return false;
}

function rowMatchesFilter(row, idx, filter) {
  if (filter === "all") return true;
  const qty = getRowQty(idx);
  const targetEans = row.target_eans || [];
  if (filter === "promo") {
    for (const st of getActiveStores()) {
      if (!isStoreAllowedInShippingMode(st)) continue;
      const cand = getCandidateForRow(row, st);
      if (!cand) continue;
      const pricing = computeEffectiveItemPricing(cand, qty);
      if (pricing.listSubtotal > pricing.subtotal || pricing.appliedVolLabel || pricing.upgradePromo || cand.promos?.length) {
        return true;
      }
    }
    return false;
  }
  if (filter === "alt") {
    for (const st of getActiveStores()) {
      if (!isStoreAllowedInShippingMode(st)) continue;
      const cand = getCandidateForRow(row, st);
      if (!cand) continue;
      if (cand.variant_mode === "alternative" || (targetEans.length > 0 && cand.ean && !targetEans.includes(cand.ean))) {
        return true;
      }
    }
    return false;
  }
  return true;
}

function renderProducts(activePlan) {
  const rows = state.raw?.comparison?.rows || [];
  const q = (state.productSearch || "").trim().toLowerCase();
  const filter = state.productFilter || "all";
  const showDetails = Boolean(state.showChipDetails);

  const quickDiaBtn = document.getElementById("quickDiaStockBtn");
  if (quickDiaBtn) {
    const hasDia = Boolean(activePlan?.activeStores?.includes("dia"));
    quickDiaBtn.classList.toggle("hidden", !hasDia);
    quickDiaBtn.disabled = Boolean(state.diaStockLoading);
    quickDiaBtn.textContent = state.diaStockLoading ? "⏳ Stock Día..." : "🔎 Stock Día";
    quickDiaBtn.title = `Verificar stock en ${diaBranch()}`;
  }

  const filtered = rows
    .map((row, idx) => ({ row, idx }))
    .filter(({ row, idx }) => rowMatchesSearch(row, q) && rowMatchesFilter(row, idx, filter));

  document.getElementById("productsCount").textContent =
    filtered.length === rows.length ? String(rows.length) : `${filtered.length}/${rows.length}`;
  const container = document.getElementById("productsList");

  if (filtered.length === 0 && rows.length > 0) {
    container.innerHTML = `<div class="card products-empty-filter">No hay productos que coincidan con tu búsqueda o filtro actual.</div>`;
    return;
  }

  container.innerHTML = filtered
    .map(({ row, idx }) => {
      const req = row.requested || {};
      const qty = getRowQty(idx);
      const selectedStore = activePlan?.selections?.[idx] || null;
      const selectedCand = selectedStore ? getCandidateForRow(row, selectedStore) : null;
      const selectedPricing = selectedCand ? computeEffectiveItemPricing(selectedCand, qty) : null;
      const activeStoresList = getActiveStores();
      const firstValidCand = selectedCand || activeStoresList.map((s) => getCandidateForRow(row, s)).find(Boolean);
      const catIcon = getCategoryIcon(req.display_name || req.raw, req.canonical_key);
      const avatarHtml = renderAvatarHtml(firstValidCand?.image_url || "", catIcon, req.display_name || "");
      const policyText = POLICY_PLAIN[req.tier_policy || "unknown"] || "Flexible";
      const targetEans = row.target_eans || [];

      // Find cheapest effective subtotal across stores + best volume promo suggestion
      let minSub = Infinity;
      let cheapestStore = null;
      let volSuggestion = null;
      for (const st of getActiveStores()) {
        if (!isStoreAllowedInShippingMode(st)) continue;
        const c = getCandidateForRow(row, st);
        if (!c) continue;
        const pricing = computeEffectiveItemPricing(c, qty);
        if (pricing.subtotal < minSub - 0.01) {
          minSub = pricing.subtotal;
          cheapestStore = st;
        }
        if (pricing.upgradePromo && (!volSuggestion || pricing.upgradePromo.discount_pct > volSuggestion.promo.discount_pct)) {
          volSuggestion = { storeKey: st, storeName: state.raw?.store_meta?.[st]?.name || st, promo: pricing.upgradePromo };
        }
      }

      const chipsHtml = getActiveStores().map((st) => {
        const storeName = state.raw?.store_meta?.[st]?.name || st;
        const cand = getCandidateForRow(row, st);
        const allowed = isStoreAllowedInShippingMode(st);
        const storePref = state.raw?.medios_pago?.store_channel_preferences?.[st];
        if (!cand) {
          const missTxt = st === "dia" ? `Sin stock en ${esc(diaBranch())}` : "Sin stock";
          return `
            <button type="button" class="store-chip chip-missing" disabled>
              <div class="chip-top"><span class="chip-store-name">${esc(storeName)}</span></div>
              <div class="chip-prod-name">${missTxt}</div>
            </button>
          `;
        }

        const pricing = computeEffectiveItemPricing(cand, qty);
        const offPct = pricing.listSubtotal > pricing.subtotal
          ? Math.round((1 - pricing.subtotal / pricing.listSubtotal) * 100)
          : 0;
        const isSelected = selectedStore === st;
        const isCheapest = allowed && st === cheapestStore;
        const isAlt = cand.variant_mode === "alternative" || (targetEans.length > 0 && cand.ean && !targetEans.includes(cand.ean));

        const cleanTag = !pricing.appliedVolLabel && cand.promos?.length
          ? cleanPromoTag(cand.promos[0])
          : "";

        // Prioritarios (nunca se recortan): Más barato, Alternativa, Sin envío. Después: Elegido y descuentos.
        const keyBadges = [];
        if (isCheapest) keyBadges.push(`<span class="badge-best">✓ Más barato</span>`);
        if (isAlt) keyBadges.push(`<span class="badge-alt">Alternativa</span>`);
        if (!allowed) keyBadges.push(`<span class="badge-no-deliv">Sin envío</span>`);
        const promoBadges = [];
        if (isSelected) promoBadges.push(`<span class="badge-picked">Elegido</span>`);
        if (pricing.appliedVolLabel) promoBadges.push(`<span class="badge-off badge-applied">✓ ${esc(pricing.appliedVolLabel)}</span>`);
        else if (offPct > 0) promoBadges.push(`<span class="badge-off badge-applied">✓ -${offPct}%</span>`);
        if (pricing.upgradePromo) {
          promoBadges.push(`<span class="badge-promo-avail">Llevando ${esc(pricing.upgradePromo.buy_qty)}: ${esc(pricing.upgradePromo.label)}</span>`);
        } else if (!pricing.appliedVolLabel && offPct === 0 && cleanTag) {
          promoBadges.push(`<span class="badge-promo-avail">${esc(cleanTag)}</span>`);
        }
        const renderedBadges = [...keyBadges, ...(showDetails ? promoBadges : promoBadges.slice(0, 2))].join("");
        const deltaVsCheapest = pricing.subtotal - minSub;
        const chipAria = `${storeName}: $${fmtMoney(pricing.subtotal)}${isCheapest ? ", más barato" : deltaVsCheapest > 1 ? `, $${fmtMoney(deltaVsCheapest)} más caro` : ""}${isSelected ? ", elegido" : ""}${isAlt ? `, alternativa: ${cand.name}` : ""}`;
        const unitFactor = Number(cand.price) > 0 ? pricing.subtotal / (Number(cand.price) * qty) : 1;

        return `
          <button type="button" class="store-chip ${isSelected ? "chip-selected" : ""} ${isCheapest ? "chip-cheapest" : ""} ${!allowed ? "chip-no-delivery" : ""} ${showDetails ? "chip-detailed" : ""}"
                  ${allowed ? `data-pick-row="${idx}" data-pick-store="${esc(st)}" aria-pressed="${isSelected}"` : "disabled"}
                  aria-label="${esc(chipAria)}"
                  title="${!allowed ? esc(storePref?.notes || `No realiza envíos en ${getUserCity()}: cambiá a Mixto o Presencial`) : esc(cand.name)}">
            <div class="chip-top">
              <span class="chip-store-name">${esc(storeName)}</span>
              ${showDetails && cand.image_url && safeUrl(cand.image_url) !== "#" ? `<img src="${esc(safeUrl(cand.image_url))}" alt="" class="chip-mini-img" loading="lazy" onerror="this.remove()">` : ""}
            </div>
            <div class="chip-price-line">
              <span class="chip-price">$${fmtMoney(pricing.subtotal)}</span>
              ${pricing.listSubtotal > pricing.subtotal ? `<span class="text-strike">$${fmtMoney(pricing.listSubtotal)}</span>` : ""}
            </div>
            ${qty > 1 ? `<span class="chip-qty">${esc(qty)} × $${fmtMoney(pricing.subtotal / qty)}</span>` : ""}
            ${!isSelected && !isCheapest && deltaVsCheapest > 1 ? `<div class="chip-delta">+$${fmtMoney(deltaVsCheapest)}</div>` : ""}
            ${renderedBadges ? `<div class="chip-badges">${renderedBadges}</div>` : ""}
            ${showDetails || isAlt ? `<div class="chip-prod-name" title="${esc(cand.name)}">${esc(cand.name)}</div>` : ""}
            ${showDetails && cand.unit_price ? `<div class="chip-unit">$${fmtMoney(Number(cand.unit_price) * unitFactor)}/${esc(cand.unit_base || "u")}</div>` : ""}
          </button>
        `;
      }).join("");

      const selectedStoreBucket = selectedStore ? activePlan?.byStore?.[selectedStore] : null;
      const selectedDecision = selectedStoreBucket?.itemDecisions?.[idx] || null;
      const selectedStoreName = selectedStore ? (state.raw?.store_meta?.[selectedStore]?.name || selectedStore) : "";
      let promoDecisionHtml = "";
      if (selectedStoreBucket?.promo?.pct > 0 && selectedStoreBucket.non_stackable && selectedDecision && !selectedStoreBucket.belowMin) {
        if (selectedDecision.mode === "store_offer_better") {
          promoDecisionHtml = `
            <div class="promo-decision-banner store-offer-better">
              <span>🏷️ <strong>${esc(selectedStoreName)}:</strong> Conviene oferta súper (-${selectedDecision.storeOfferPct}%, no acumula con tarjeta ${selectedDecision.promoPct}%)</span>
              <span class="promo-decision-price">Pagás <strong>$${fmtMoney(selectedDecision.unitFinalPrice)} c/u</strong></span>
            </div>
          `;
        } else if (selectedDecision.mode === "card_over_list") {
          promoDecisionHtml = `
            <div class="promo-decision-banner card-over-list">
              <span>💳 <strong>${esc(selectedStoreName)}:</strong> Conviene precio regular + ${selectedDecision.promoPct}% tarjeta (≈ <strong>$${fmtMoney(selectedDecision.unitFinalPrice)} c/u</strong>)${selectedDecision.hasStoreDiscount ? ` vs -${selectedDecision.storeOfferPct}% súper` : ""}</span>
              ${selectedDecision.incrementalSaving > 0 ? `<span class="promo-decision-save">-$${fmtMoney(selectedDecision.incrementalSaving)} extra</span>` : ""}
            </div>
          `;
        }
      }

      return `
        <article class="product-card card">
          <div class="product-head">
            <div class="product-identity">
              ${avatarHtml}
              <div class="prod-title-wrap">
                <div class="prod-title">${esc(req.display_name || req.raw)}</div>
                <div class="prod-meta-row">
                  <span class="policy-pill">${esc(policyText)}</span>
                  ${
                    selectedPricing && cheapestStore && selectedStore !== cheapestStore && selectedPricing.subtotal - minSub > 1
                      ? `<span class="cheaper-hint">Más barato en ${esc(shortStoreName(cheapestStore))}: −$${fmtMoney(selectedPricing.subtotal - minSub)}</span>`
                      : ""
                  }
                </div>
              </div>
            </div>

            <div class="product-actions-right">
              ${
                selectedPricing
                  ? `<div class="prod-chosen-price">
                      <span class="prod-chosen-sub">$${fmtMoney(selectedPricing.subtotal)}</span>
                      <span class="prod-chosen-unit">${qty > 1 ? `${qty} × $${fmtMoney(selectedPricing.subtotal / qty)}` : `$${fmtMoney(selectedPricing.subtotal)} c/u`}</span>
                    </div>`
                  : ""
              }
              <div class="qty-stepper">
                <button type="button" class="qty-btn" data-qty-delta="-1" data-row="${idx}" aria-label="Restar una unidad de ${esc(req.display_name || req.raw)}">−</button>
                <span class="qty-val">${qty}</span>
                <button type="button" class="qty-btn" data-qty-delta="1" data-row="${idx}" aria-label="Sumar una unidad de ${esc(req.display_name || req.raw)}">+</button>
              </div>
            </div>
          </div>

          ${
            volSuggestion
              ? `<div class="vol-banner">
                  <span>🔥 <strong>${esc(volSuggestion.storeName)}</strong> tiene <strong>${esc(volSuggestion.promo.label)}</strong>: llevando <strong>${volSuggestion.promo.buy_qty} u.</strong> baja a <strong>$${fmtMoney(volSuggestion.promo.unit_avg_price)} c/u</strong> (-${volSuggestion.promo.discount_pct}%)</span>
                  <button type="button" class="vol-apply-btn" data-bump-row="${idx}" data-bump-qty="${volSuggestion.promo.buy_qty}" data-bump-store="${esc(volSuggestion.storeKey)}">
                    Aplicar (${volSuggestion.promo.buy_qty} u.)
                  </button>
                </div>`
              : ""
          }

          ${promoDecisionHtml}

          <div class="store-chips-grid">
            ${chipsHtml}
          </div>
        </article>
      `;
    })
    .join("");

  container.querySelectorAll("[data-qty-delta]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const idx = parseInt(btn.dataset.row, 10);
      const delta = parseInt(btn.dataset.qtyDelta, 10);
      state.qtyOverrides[idx] = Math.max(1, getRowQty(idx) + delta);
      renderAll();
    });
  });

  container.querySelectorAll("[data-pick-row]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const idx = parseInt(btn.dataset.pickRow, 10);
      const st = btn.dataset.pickStore;
      if (state.planMode !== "custom") {
        state.customSelections = { ...(activePlan?.selections || {}) };
        state.planMode = "custom";
      }
      state.customSelections[idx] = st;
      renderAll();
    });
  });

  container.querySelectorAll("[data-bump-row]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const idx = parseInt(btn.dataset.bumpRow, 10);
      const bumpQty = parseInt(btn.dataset.bumpQty, 10);
      const st = btn.dataset.bumpStore;
      if (state.planMode !== "custom") {
        state.customSelections = { ...(activePlan?.selections || {}) };
        state.planMode = "custom";
      }
      state.qtyOverrides[idx] = bumpQty;
      state.customSelections[idx] = st;
      showToast(`Cantidad actualizada a ${bumpQty} u. en ${state.raw?.store_meta?.[st]?.name || st}.`);
      renderAll();
    });
  });
}

function findFallbackStoreForRow(rowIdx, fromStore = "dia") {
  const row = state.raw?.comparison?.rows?.[rowIdx];
  if (!row) return null;
  const qty = getRowQty(rowIdx);
  let best = null;
  for (const st of getActiveStores()) {
    if (st === fromStore || !isStoreAllowedInShippingMode(st)) continue;
    const cand = getCandidateForRow(row, st, state.variantMode);
    if (!cand) continue;
    const pricing = computeEffectiveItemPricing(cand, qty);
    if (!best || pricing.subtotal < best.subtotal) {
      best = {
        storeKey: st,
        storeName: state.raw?.store_meta?.[st]?.name || st,
        subtotal: pricing.subtotal,
      };
    }
  }
  return best;
}

async function runDiaStockCheck(diaItems) {
  if (!Array.isArray(diaItems) || diaItems.length === 0) return null;
  const resp = await fetch("/api/dia/check-stock", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      items: diaItems.map((it) => ({
        row_idx: it.row_idx,
        sku: it.sku,
        qty: it.qty,
        product_name: it.product_name,
      })),
    }),
  });
  const data = await resp.json();
  if (!resp.ok || !data.ok) throw new Error(data.error || "Error al verificar stock en Día");
  const bySku = {};
  for (const r of data.results || []) {
    bySku[String(r.sku)] = r;
  }
  return { ...data, bySku };
}

function renderDiaStockBox(diaItems, activePlan) {
  const chk = state.diaStockCheck;
  const currentMap = {};
  for (const it of diaItems) {
    const r = chk?.bySku?.[String(it.sku)];
    if (r) currentMap[it.sku] = r;
  }
  const hasMatchedResults = Boolean(chk && Object.keys(currentMap).length > 0);

  let statusHtml = "";
  if (state.diaStockLoading) {
    statusHtml = `<div class="dia-stock-status">⏳ Consultando stock en tiempo real en ${esc(diaBranch())}...</div>`;
  } else if (hasMatchedResults) {
    const issueRows = [];
    let okCount = 0;
    let partialCount = 0;
    let outCount = 0;
    for (const it of diaItems) {
      const r = currentMap[it.sku];
      if (!r) continue;
      if (r.available_qty >= it.qty) {
        okCount += 1;
      } else {
        if (r.available_qty > 0) partialCount += 1;
        else outCount += 1;
        const alt = findFallbackStoreForRow(it.row_idx, "dia");
        issueRows.push({ it, r, alt });
      }
    }
    const timeLabel = chk.checked_at
      ? new Date(chk.checked_at).toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit" })
      : "";
    const sumCls = outCount > 0 || partialCount > 0 ? "warn" : "ok";
    const sumMsg =
      issueRows.length === 0
        ? `✅ Stock completo para las ${okCount} líneas (${timeLabel})`
        : `⚠️ ${okCount} OK · ${partialCount} parcial · ${outCount} sin stock (${timeLabel})`;

    const issuesHtml = issueRows
      .map(({ it, r, alt }) => {
        const icon = r.available_qty > 0 ? "⚠️" : "❌";
        const detail =
          r.available_qty > 0
            ? `pediste <strong>${esc(it.qty)}</strong>, quedan <strong>${esc(r.available_qty)}</strong>`
            : `<strong>sin stock</strong> ahora (pediste ${esc(it.qty)})`;
        return `
          <div class="dia-stock-warn-row">
            <div class="dia-warn-text">${icon} ${esc(it.product_name)}: ${detail}</div>
            <div class="dia-warn-actions">
              ${r.available_qty > 0 ? `<button type="button" class="btn-xs-inline" data-dia-adjust-row="${esc(it.row_idx)}" data-dia-adjust-qty="${esc(r.available_qty)}">Usar ${esc(r.available_qty)} u.</button>` : ""}
              ${alt ? `<button type="button" class="btn-xs-inline" data-dia-move-row="${esc(it.row_idx)}" data-dia-move-store="${esc(alt.storeKey)}">Pasar a ${esc(alt.storeName)} ($${fmtMoney(alt.subtotal)})</button>` : ""}
            </div>
          </div>
        `;
      })
      .join("");

    const canMoveAll = issueRows.some((x) => x.alt);
    statusHtml = `
      <div class="dia-stock-summary ${sumCls}">${sumMsg}</div>
      ${issuesHtml ? `<div class="dia-stock-issues">${issuesHtml}</div>` : ""}
      ${canMoveAll ? `<button type="button" class="btn-xs-inline dia-move-all-btn" data-dia-move-all-issues>🔄 Mover todos los faltantes/parciales a otro súper</button>` : ""}
    `;
  } else {
    statusHtml = `<div class="dia-stock-hint">Antes de ir a ${esc(diaBranch())}, chequeá en vivo si están todas tus cantidades pedidas.</div>`;
  }

  return `
    <div class="dia-stock-box">
      <button type="button" class="btn-dia-check" data-check-dia-stock ${state.diaStockLoading ? "disabled" : ""}>
        ${state.diaStockLoading ? `⏳ Verificando stock en ${esc(diaBranch())}...` : `🔎 Verificar stock ahora en ${esc(diaBranch())}`}
      </button>
      ${statusHtml}
    </div>
  `;
}

async function triggerDiaStockCheck(activePlan) {
  const diaBucket = activePlan?.byStore?.dia;
  if (!diaBucket || state.diaStockLoading) return;
  state.diaStockLoading = true;
  renderProducts(activePlan);
  renderTicket(activePlan);
  try {
    const res = await runDiaStockCheck(diaBucket.items);
    state.diaStockCheck = res;
    const s = res?.summary || {};
    if ((s.partial_count || 0) + (s.out_count || 0) > 0) {
      showToast(`Stock en ${diaBranch()}: ${s.ok_count} OK, ${s.partial_count} parcial, ${s.out_count} sin stock`);
    } else {
      showToast(`¡Stock completo en ${diaBranch()} para toda tu lista!`);
    }
  } catch (err) {
    showToast(`Error chequeando stock en Día: ${err.message}`);
  } finally {
    state.diaStockLoading = false;
    renderAll();
  }
}

function promoPayText(promo) {
  if (!promo) return "Cualquier medio de pago";
  if (promo.discount && promo.payment) {
    return `${promo.day_name ? `${promo.day_name}: ` : ""}${promo.discount} · ${promo.payment}`;
  }
  return promo.label || "Cualquier medio de pago";
}

/** Día de compra de un súper según su promo (si la promo es de un día puntual) y aviso si hoy no aplica. */
function storeDayLineHtml(b) {
  const promo = b?.promo;
  if (!promo?.day_key || !(promo.pct > 0)) return "";
  const notToday = promo.day_key !== detectTodayDayKey();
  const withoutPromo = Number(b.subtotal || 0) + Number(b.shippingFee || 0);
  return `<div class="store-day-line${notToday ? " warn" : ""}">📅 Comprá el <strong>${esc(promo.day_name || promo.day_key)}</strong>${
    notToday ? ` · Hoy no aplica: sin este descuento pagarías $${fmtMoney(withoutPromo)}` : ""
  }</div>`;
}

function renderTicket(activePlan) {
  const badge = document.getElementById("ticketStoresBadge");
  const listEl = document.getElementById("ticketStoresList");
  const totalsEl = document.getElementById("ticketTotals");
  const waBox = document.getElementById("ticketWhatsappBox");

  if (!activePlan || activePlan.activeStores.length === 0) {
    badge.textContent = "0 súpers";
    listEl.innerHTML = `<p class="muted">No hay productos seleccionados.</p>`;
    totalsEl.innerHTML = "";
    if (waBox) {
      waBox.classList.add("hidden");
      waBox.innerHTML = "";
    }
    return;
  }

  const { bestDayByStore } = computeDayComparison(activePlan);
  badge.textContent = `${activePlan.activeStores.length} ${activePlan.activeStores.length === 1 ? "súper" : "súpers"}`;

  listEl.innerHTML = activePlan.activeStores
    .map((st) => {
      const b = activePlan.byStore[st];
      const meta = state.raw?.store_meta?.[st] || { name: st };
      const options = getPromoOptionsForStore(st);
      const minP = Number(b.promo?.min_purchase_ars || 0);
      const pctReached = minP > 0 ? Math.min(100, Math.round((b.subtotal / minP) * 100)) : 100;
      const bestStDay = bestDayByStore[st];

      const showBankTicketDiff = b.non_stackable && b.bankRefundTicket > 0 && Math.abs(b.bankRefundTicket - b.reintegro) > 0.5;
      const stackBadge = b.promo?.pct > 0
        ? `<span class="badge-stack-mode ${b.non_stackable ? "non-stack" : "stack"}">${b.non_stackable ? "No acumulable" : "Acumulable"}</span>`
        : "";
      const stMode = b.shippingMode || getStoreShippingMode(st);
      const stPref = state.raw?.medios_pago?.store_channel_preferences?.[st];
      const isRemoteOnly = Boolean(stPref?.remote_only);
      const deliveryOk = isDeliverySupported(st);
      const branchLabel = stPref?.branch_name ? stripCitySuffix(stPref.branch_name) : "Sucursal";

      return `
        <div class="ticket-store-box">
          <div class="ticket-store-head">
            <div class="ticket-store-head-left">
              <span class="ticket-store-title">${esc(meta.name)} (${b.items.length} ítems)</span>
              <div class="ticket-store-badges">
                ${stackBadge}
                ${meta.membership ? `<span class="badge-memb">${esc(meta.membership.name)}</span>` : ""}
              </div>
            </div>
            <span class="ticket-store-neto">$${fmtMoney(b.neto)}</span>
          </div>
          ${storeDayLineHtml(b)}

          <div class="store-channel-row">
            ${
              deliveryOk
                ? `<div class="store-mode-toggle" role="group" aria-label="Canal en ${esc(meta.name)}">
                    <button type="button" class="store-mode-btn ${stMode === "delivery" ? "active" : ""}" data-store-mode="${esc(st)}" data-mode-val="delivery" aria-pressed="${stMode === "delivery"}">🚚 Envío ($${fmtMoney(activePlan.shippingFee)})</button>
                    <button type="button" class="store-mode-btn ${stMode === "pickup" ? "active" : ""}" data-store-mode="${esc(st)}" data-mode-val="pickup" aria-pressed="${stMode === "pickup"}">🏪 Presencial ($0)</button>
                  </div>`
                : `<span class="store-mode-pill-fixed" title="${esc(stPref?.notes || `Solo compra presencial en ${getUserCity()}`)}">🏪 Solo presencial ($0 · ${esc(branchLabel)})</span>`
            }
            ${isRemoteOnly ? `<span class="remote-hint" title="Queda lejos para ir presencial según tus preferencias">📍 Solo envío rec.</span>` : ""}
            ${!deliveryOk ? `<span class="remote-hint" title="${esc(stPref?.notes || "")}">🚫 Sin envíos</span>` : ""}
          </div>

          <select class="promo-select" data-store-promo="${esc(st)}" aria-label="Tarjeta o promo para ${esc(meta.name)}" title="${esc(b.promo?.label || "")}">
            ${options
              .map((o) => `<option value="${esc(o.id)}" title="${esc(o.label)}" ${o.id === b.promo?.id ? "selected" : ""}>${esc(o.label)}</option>`)
              .join("")}
          </select>

          ${
            b.belowMin
              ? `<div class="min-progress">
                  Te faltan <strong>$${fmtMoney(minP - b.subtotal)}</strong> para activar el beneficio (mín. $${fmtMoney(minP)}).
                  <div class="min-bar"><div class="min-bar-fill" style="width:${pctReached}%"></div></div>
                </div>`
              : ""
          }

          <details class="ticket-store-details">
            <summary class="ticket-store-details-summary">Ver desglose y pago · ${b.paymentSide === "credit" ? "💳 Crédito" : "💵 Débito / en cuenta"}</summary>
            <div class="ticket-store-details-body">
              <div class="store-pay-row">
                <div class="store-mode-toggle" role="group" aria-label="Forma de pago en ${esc(meta.name)}">
                  <button type="button" class="store-mode-btn ${b.paymentSide === "credit" ? "active" : ""}" data-store-pay="${esc(st)}" data-pay-val="credit" aria-pressed="${b.paymentSide === "credit"}">💳 Crédito (mes sig.)</button>
                  <button type="button" class="store-mode-btn ${b.paymentSide === "debit" ? "active" : ""}" data-store-pay="${esc(st)}" data-pay-val="debit" aria-pressed="${b.paymentSide === "debit"}">💵 En cuenta</button>
                </div>
              </div>

              ${
                b.promo?.condition && !/node scripts\/|\.json\b/i.test(b.promo.condition)
                  ? `<div class="promo-cond-hint">ℹ️ ${esc(b.promo.condition)}${b.capped && b.promo.cap_ars > 0 ? ` <strong>(Alcanzó tope de $${fmtMoney(b.promo.cap_ars)})</strong>` : ""}</div>`
                  : ""
              }
              ${
                b.non_stackable && b.promo?.pct > 0 && !b.belowMin
                  ? `<div class="nonstack-summary-box">
                      ⚖️ <strong>No acumulable:</strong> ${b.cardBetterCount} prod. con precio regular + tarjeta · ${b.storeOfferBetterCount} prod. con oferta súper
                    </div>`
                  : ""
              }
              ${
                bestStDay && bestStDay.reintegro > 0
                  ? `<div class="promo-bestday-tip">📅 Mejor día en ${esc(meta.name)}: <strong>${esc(bestStDay.dayName)}</strong> (-$${fmtMoney(bestStDay.reintegro)})</div>`
                  : ""
              }

              <div class="receipt-lines">
                ${
                  b.product_discount > 0
                    ? `<div class="receipt-row"><span>Precio sin ofertas</span><span>$${fmtMoney(b.list_subtotal)}</span></div>
                       <div class="receipt-row text-green"><span>Ofertas de productos</span><span>-$${fmtMoney(b.product_discount)}</span></div>`
                    : ""
                }
                <div class="receipt-row"><span>Góndola (cobra la caja)</span><strong>$${fmtMoney(b.subtotal)}</strong></div>
                ${
                  b.reintegro > 0
                    ? `<div class="receipt-row text-green"><span>${showBankTicketDiff ? "Reintegro extra vs góndola" : "Reintegro / descuento tarjeta"}${b.capped ? " (tope)" : ""}</span><span>-$${fmtMoney(b.reintegro)}</span></div>`
                    : ""
                }
                ${
                  showBankTicketDiff
                    ? `<div class="receipt-row muted-row"><span>Reintegro/dto. tarjeta s/ lista</span><span>-$${fmtMoney(b.bankRefundTicket)}</span></div>`
                    : ""
                }
                <div class="receipt-row strong"><span>Neto estimado en ${esc(meta.name)}</span><span>$${fmtMoney(b.neto)}</span></div>
              </div>
            </div>
          </details>
          ${st === "dia" ? renderDiaStockBox(b.items, activePlan) : ""}
        </div>
      `;
    })
    .join("");

  listEl.querySelectorAll(".promo-select").forEach((sel) => {
    sel.addEventListener("change", () => {
      state.promoOverrides[sel.dataset.storePromo] = sel.value;
      renderAll();
    });
  });

  listEl.querySelectorAll("[data-store-mode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const stKey = btn.dataset.storeMode;
      const nextMode = btn.dataset.modeVal;
      state.storeModeOverrides[stKey] = nextMode;
      delete state.promoOverrides[stKey];
      renderAll();
    });
  });

  listEl.querySelectorAll("[data-store-pay]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const stKey = btn.dataset.storePay;
      const nextPay = btn.dataset.payVal;
      state.storePaymentOverrides[stKey] = nextPay;
      delete state.promoOverrides[stKey];
      renderAll();
    });
  });

  listEl.querySelector("[data-check-dia-stock]")?.addEventListener("click", () => {
    triggerDiaStockCheck(activePlan);
  });

  listEl.querySelectorAll("[data-dia-adjust-row]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const idx = parseInt(btn.dataset.diaAdjustRow, 10);
      const qty = parseInt(btn.dataset.diaAdjustQty, 10);
      if (qty > 0) {
        state.qtyOverrides[idx] = qty;
        renderAll();
      }
    });
  });

  listEl.querySelectorAll("[data-dia-move-row]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const idx = parseInt(btn.dataset.diaMoveRow, 10);
      const targetSt = btn.dataset.diaMoveStore;
      if (state.planMode !== "custom") {
        state.customSelections = { ...(activePlan?.selections || {}) };
        state.planMode = "custom";
      }
      state.customSelections[idx] = targetSt;
      renderAll();
    });
  });

  listEl.querySelector("[data-dia-move-all-issues]")?.addEventListener("click", () => {
    const diaBucket = activePlan.byStore?.dia;
    if (!diaBucket || !state.diaStockCheck?.bySku) return;
    const nextCustom = state.planMode === "custom"
      ? { ...state.customSelections }
      : { ...(activePlan?.selections || {}) };
    let moved = 0;
    for (const it of diaBucket.items) {
      const r = state.diaStockCheck.bySku[String(it.sku)];
      if (!r || r.available_qty >= it.qty) continue;
      const alt = findFallbackStoreForRow(it.row_idx, "dia");
      if (alt) {
        nextCustom[it.row_idx] = alt.storeKey;
        moved += 1;
      }
    }
    if (moved > 0) {
      state.customSelections = nextCustom;
      state.planMode = "custom";
      showToast(`Se movieron ${moved} ítem(s) con faltante al otro súper.`);
      renderAll();
    }
  });

  const deliveryLabel = activePlan.deliveryStoresCount > 0
    ? `Envío (${activePlan.deliveryStoresCount} súper${activePlan.deliveryStoresCount > 1 ? "s" : ""})`
    : "Retiro / Presencial en tienda";

  totalsEl.innerHTML = `
    <div class="receipt-lines">
      <div class="receipt-row"><span>Precio sin ofertas</span><span>$${fmtMoney(activePlan.totalListPrice)}</span></div>
      ${activePlan.totalProductDiscount > 0 ? `<div class="receipt-row text-green"><span>Ofertas en productos</span><span>-$${fmtMoney(activePlan.totalProductDiscount)}</span></div>` : ""}
      <div class="receipt-row"><span>Góndola <small class="muted-inline">(lo que cobra la caja, antes de tarjeta)</small></span><span>$${fmtMoney(activePlan.totalGondola)}</span></div>
      ${activePlan.totalReintegro > 0 ? `<div class="receipt-row text-green"><span>Reintegro / descuento tarjeta <small class="muted-inline">(puede acreditarse después)</small></span><span>-$${fmtMoney(activePlan.totalReintegro)}</span></div>` : ""}
      <div class="receipt-row"><span>${deliveryLabel}</span><span>${activePlan.shippingTotal > 0 ? `+$${fmtMoney(activePlan.shippingTotal)}` : "$0"}</span></div>
    </div>
    <div class="total-final-row">
      <span>Neto estimado</span>
      <span class="text-green">$${fmtMoney(activePlan.totalFinal)}</span>
    </div>
    ${
      activePlan.totalCashDue > 0
        ? `<div class="ticket-split-row"><span>💵 Con débito / dinero en cuenta</span><strong>$${fmtMoney(activePlan.totalCashDue)}</strong></div>`
        : ""
    }
    ${
      activePlan.totalCreditDue > 0
        ? `<div class="ticket-split-row"><span>💳 Con crédito (próximo resumen)</span><strong>$${fmtMoney(activePlan.totalCreditDue)}</strong></div>`
        : ""
    }
    ${activePlan.totalSavings > 0 ? `<div class="savings-pill">🎉 Ahorrás $${fmtMoney(activePlan.totalSavings)} vs precio de lista</div>` : ""}
  `;

  listEl.classList.toggle("is-overflowing", listEl.scrollHeight > listEl.clientHeight + 2);

  // Mobile bottom summary
  const mobBar = document.getElementById("mobileStickyBar");
  mobBar.classList.remove("hidden");
  const nStores = activePlan.activeStores.length;
  document.getElementById("mobileStickySummary").innerHTML = `
    <span class="msb-meta">${nStores} ${nStores === 1 ? "súper" : "súpers"} · ${activePlan.foundCount} ${activePlan.foundCount === 1 ? "producto" : "productos"}</span>
    <span class="msb-total">Neto $${fmtMoney(activePlan.totalFinal)}</span>
  `;

  // Bloque WhatsApp siempre visible cuando haya ítems en el ticket
  if (waBox) {
    const waText = buildWhatsAppSummaryText(activePlan);
    const waHref = `https://wa.me/?text=${encodeURIComponent(waText)}`;
    waBox.classList.remove("hidden");
    waBox.innerHTML = `
      <div class="wa-actions-row">
        <button type="button" id="copyWhatsappBtn" class="btn btn-wa-copy">📋 Copiar resumen</button>
        <a href="${esc(waHref)}" target="_blank" rel="noopener noreferrer" class="btn-wa-open" title="Abrir en WhatsApp con el mensaje armado">💬 Enviar</a>
      </div>
      <div class="wa-preview-hint">Incluye precios por ítem, qué descuento aplicar en caja y el teórico final ($${fmtMoney(activePlan.totalFinal)}).</div>
    `;
    waBox.querySelector("#copyWhatsappBtn")?.addEventListener("click", async () => {
      const ok = await copyTextWithFallback(waText);
      showToast(ok ? "¡Resumen copiado para pegar en WhatsApp!" : "No se pudo copiar al portapapeles.");
    });
  }
}

async function copyTextWithFallback(text) {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback below
    }
  }
  if (typeof document !== "undefined") {
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      const copied = document.execCommand("copy");
      document.body.removeChild(ta);
      return Boolean(copied);
    } catch {
      return false;
    }
  }
  return false;
}

function buildWhatsAppSummaryText(activePlan) {
  if (!activePlan || !activePlan.activeStores || activePlan.activeStores.length === 0) return "";
  const cal = state.raw?.medios_pago?.weekly_calendar || {};
  const storeMeta = state.raw?.store_meta || {};
  const dayLabel = state.dayKey === "auto"
    ? "Automático (mejor promo)"
    : (cal[state.dayKey]?.day_name || state.dayKey);

  const modes = activePlan.activeStores.map((st) => activePlan.byStore[st]?.shippingMode || getStoreShippingMode(st));
  const hasDelivery = modes.includes("delivery");
  const hasPickup = modes.includes("pickup");
  const headerTitle = hasDelivery && hasPickup
    ? "🛒 *Lista Mixta (Presencial + Envío)*"
    : hasDelivery
      ? "🛒 *Lista de Compra (Envío)*"
      : "🛒 *Lista de Compra Presencial*";

  const lines = [
    `${headerTitle} — 📅 ${dayLabel}`,
    "",
  ];

  for (const st of activePlan.activeStores) {
    const b = activePlan.byStore[st];
    const meta = storeMeta[st] || { name: st };
    const stPref = state.raw?.medios_pago?.store_channel_preferences?.[st];
    const branchShort = stPref?.branch_name ? ` ${stripCitySuffix(stPref.branch_name)}` : "";
    const stMode = b.shippingMode || getStoreShippingMode(st);
    const modeTag = stMode === "pickup"
      ? `Presencial${branchShort} · $0 envío`
      : `Envío · $${fmtMoney(b.shippingFee || 0)}`;
    const payTag = b.paymentSide === "credit" ? "💳 Con crédito" : "💵 Con débito/cuenta";
    lines.push(`🏪 *${meta.name}* [${modeTag} · ${payTag}] (${b.items.length} ítems)`);

    if (b.promo?.pct > 0) {
      const stackLabel = b.non_stackable ? "No acumulable" : "Acumulable";
      lines.push(`💳 *Descuento a aplicar:* ${promoPayText(b.promo)} [${stackLabel}]`);
      if (b.promo.day_name) lines.push(`📅 _Comprá el ${b.promo.day_name}_`);
      if (b.belowMin) {
        const minP = Number(b.promo?.min_purchase_ars || 0);
        lines.push(`⚠️ _No llega al mínimo de $${fmtMoney(minP)}_ (sin descuento bancario)`);
      } else if (b.non_stackable) {
        lines.push(`⚖️ _Criterio:_ ${b.cardBetterCount} con tarjeta s/ lista · ${b.storeOfferBetterCount} con oferta súper`);
      }
    } else {
      lines.push(`💳 *Medio de pago:* Sin promo bancaria adicional`);
    }

    for (const it of b.items) {
      const dec = b.itemDecisions?.[it.row_idx];
      const volTag = it.applied_vol_label ? ` [${it.applied_vol_label}]` : "";
      const diaChk = st === "dia" ? state.diaStockCheck?.bySku?.[String(it.sku)] : null;
      const diaLbl = diaChk ? diaBranch() : "";
      const stockTag = diaChk
        ? (diaChk.available_qty >= it.qty
            ? ` [✅ Stock en ${diaLbl}]`
            : diaChk.available_qty > 0
              ? ` [⚠️ Stock en ${diaLbl}: ${diaChk.available_qty}/${it.qty}]`
              : ` [❌ Sin stock en ${diaLbl}]`)
        : "";
      if (b.non_stackable && !b.belowMin && dec?.mode === "card_over_list") {
        const pctInt = Math.round((b.promo?.pct || 0) * 100);
        lines.push(`• ${it.qty}x ${it.product_name}${volTag}${stockTag}: Góndola $${fmtMoney(it.subtotal)} → *Con tarjeta $${fmtMoney(dec.finalSubtotal)}* (_lista $${fmtMoney(it.list_subtotal)} -${pctInt}%_)`);
      } else if (b.non_stackable && !b.belowMin && dec?.mode === "store_offer_better") {
        lines.push(`• ${it.qty}x ${it.product_name}${volTag}${stockTag}: *Oferta súper $${fmtMoney(it.subtotal)}* (_lista $${fmtMoney(it.list_subtotal)}, -${dec.storeOfferPct}% supera tarjeta_)`);
      } else if (!b.belowMin && dec?.mode === "stackable" && b.promo?.pct > 0) {
        lines.push(`• ${it.qty}x ${it.product_name}${volTag}${stockTag}: Góndola $${fmtMoney(it.subtotal)} → *Teórico $${fmtMoney(dec.finalSubtotal)}*`);
      } else {
        lines.push(`• ${it.qty}x ${it.product_name}${volTag}${stockTag}: *$${fmtMoney(it.subtotal)}*`);
      }
    }

    lines.push(`Góndola: $${fmtMoney(b.subtotal)}`);
    if (b.reintegro > 0) {
      if (b.non_stackable && b.bankRefundTicket > 0 && Math.abs(b.bankRefundTicket - b.reintegro) > 0.5) {
        lines.push(`Reintegro/dto. tarjeta (s/ lista elegible): -$${fmtMoney(b.bankRefundTicket)}`);
        lines.push(`Ahorro extra real vs góndola: -$${fmtMoney(b.reintegro)}`);
      } else {
        lines.push(`Reintegro / descuento tarjeta${b.capped ? " (tope)" : ""}: -$${fmtMoney(b.reintegro)}`);
      }
    }
    lines.push(`*Neto estimado ${meta.name}: $${fmtMoney(b.neto)}*`);
    lines.push("");
  }

  lines.push("──────────────────");
  if (activePlan.totalProductDiscount > 0) {
    lines.push(`Precio lista (sin ofertas): $${fmtMoney(activePlan.totalListPrice)}`);
    lines.push(`Ofertas de productos: -$${fmtMoney(activePlan.totalProductDiscount)}`);
  }
  lines.push(`Góndola (lo que cobra la caja): $${fmtMoney(activePlan.totalGondola)}`);
  if (activePlan.totalReintegro > 0) {
    lines.push(`Reintegro / descuento tarjeta (puede acreditarse después): -$${fmtMoney(activePlan.totalReintegro)}`);
  }
  if (activePlan.shippingTotal > 0) {
    lines.push(`Envío (${activePlan.deliveryStoresCount} súper/s): +$${fmtMoney(activePlan.shippingTotal)}`);
  }
  lines.push(`*NETO ESTIMADO: $${fmtMoney(activePlan.totalFinal)}*`);
  if (activePlan.totalCashDue > 0) {
    lines.push(`💵 Con débito/cuenta: $${fmtMoney(activePlan.totalCashDue)}`);
  }
  if (activePlan.totalCreditDue > 0) {
    lines.push(`💳 Con crédito (próximo resumen): $${fmtMoney(activePlan.totalCreditDue)}`);
  }
  if (activePlan.totalSavings > 0) {
    lines.push(`🎉 *Ahorro estimado vs precio de lista: $${fmtMoney(activePlan.totalSavings)}*`);
  }

  return lines.join("\n");
}

let modalLastFocus = null;

function closeCheckoutModal() {
  const modal = document.getElementById("checkoutModal");
  if (!modal || modal.classList.contains("hidden")) return;
  modal.classList.add("hidden");
  document.body.classList.remove("modal-open");
  const back = modalLastFocus && modalLastFocus.isConnected ? modalLastFocus : document.getElementById("confirmBtn");
  modalLastFocus = null;
  back?.focus({ preventScroll: true });
}

function focusModalStart(modal) {
  const first = modal.querySelector(".btn-redirect, .btn-batch, [data-coto-sync]:not([disabled])") || document.getElementById("closeModalBtn");
  first?.focus({ preventScroll: true });
}

function openCheckoutModal(confirmed) {
  const modal = document.getElementById("checkoutModal");
  if (!modalLastFocus) modalLastFocus = document.activeElement;
  modal.classList.remove("hidden");
  document.body.classList.add("modal-open");

  const modeLabel = confirmed.shipping_mode === "hybrid"
    ? "Mixto: Envío + Presencial"
    : confirmed.shipping_mode === "delivery"
      ? "Envío a domicilio"
      : "Retiro en sucursal / Presencial";
  const todayKeyModal = detectTodayDayKey();
  const notTodayStores = Object.values(confirmed.stores || {}).filter(
    (so) => so?.promo?.day_key && so.promo.pct > 0 && so.promo.day_key !== todayKeyModal
  );
  const modalTitleEl = document.getElementById("modalTitle");
  if (modalTitleEl) modalTitleEl.textContent = notTodayStores.length > 0 ? "Listo para armar el carrito" : "Listo para comprar";
  document.getElementById("modalMetaText").textContent =
    `${confirmed.strategy_label} · ${modeLabel}${notTodayStores.length > 0 ? " · Comprá el día de la promo para que aplique el reintegro" : ""}`;

  const t = confirmed.totals || {};
  document.getElementById("modalTotalsStrip").innerHTML = `
    ${t.totalProductDiscount > 0 ? `<div><span class="muted">Ofertas en productos</span><br><strong class="text-green">-$${fmtMoney(t.totalProductDiscount)}</strong></div>` : ""}
    <div><span class="muted">Góndola</span><br><strong>$${fmtMoney(t.totalGondola)}</strong></div>
    <div><span class="muted">Reintegro tarjeta</span><br><strong class="text-green">-$${fmtMoney(t.totalReintegro)}</strong></div>
    <div><span class="muted">Envío</span><br><strong>${t.shippingTotal > 0 ? `+$${fmtMoney(t.shippingTotal)}` : "$0"}</strong></div>
    <div><span class="muted">Neto estimado</span><br><strong class="text-green">$${fmtMoney(t.totalFinal)}</strong></div>
  `;

  const confirmedStoresEntries = Object.entries(confirmed.stores || {});
  const hasPickupStore = confirmed.shipping_mode === "pickup"
    || confirmed.shipping_mode === "hybrid"
    || confirmedStoresEntries.some(([st, storeObj]) => (storeObj.shippingMode || getStoreShippingMode(st)) === "pickup");
  const hasDeliveryStore = confirmedStoresEntries.some(([st, storeObj]) => (storeObj.shippingMode || getStoreShippingMode(st)) === "delivery");

  const modalWaBar = document.getElementById("modalWhatsappBar");
  if (modalWaBar) {
    if (hasPickupStore) {
      const currentPlan = computeBestPlans()?.active;
      const waText = buildWhatsAppSummaryText(currentPlan);
      const waHref = `https://wa.me/?text=${encodeURIComponent(waText)}`;
      modalWaBar.classList.remove("hidden");
      modalWaBar.innerHTML = `
        <div>
          <strong>${hasDeliveryStore ? "📲 Lista Mixta (Presencial + Envío) para WhatsApp" : "📲 Compra Presencial lista para WhatsApp"}</strong>
          <div class="wa-preview-hint">Llevá en tu chat cada producto, precio, descuento aplicable y teórico final ($${fmtMoney(t.totalFinal)}).</div>
        </div>
        <div class="wa-actions-row">
          <button type="button" id="modalCopyWhatsappBtn" class="btn btn-wa-copy">📋 Copiar mensaje</button>
          <a href="${esc(waHref)}" target="_blank" rel="noopener noreferrer" class="btn-wa-open">💬 Abrir WhatsApp</a>
        </div>
      `;
      modalWaBar.querySelector("#modalCopyWhatsappBtn")?.addEventListener("click", async () => {
        const ok = await copyTextWithFallback(waText);
        showToast(ok ? "¡Resumen copiado para pegar en WhatsApp!" : "No se pudo copiar al portapapeles.");
      });
    } else {
      modalWaBar.classList.add("hidden");
      modalWaBar.innerHTML = "";
    }
  }

  const grid = document.getElementById("modalStoresGrid");
  grid.innerHTML = Object.entries(confirmed.stores || {})
    .map(([st, storeObj]) => {
      const items = storeObj.items || [];
      const copyPayload = items.map((it) => `${it.qty}x ${it.product_name} (EAN: ${it.ean || "N/A"} | SKU: ${it.sku})`).join("\n");

      let footerHtml;
      let setupHintHtml = "";
      const batches = Array.isArray(storeObj.cart_batches) ? storeObj.cart_batches : [];
      if (storeObj.redirect_supported && batches.length > 1) {
        footerHtml = `
          <div class="carrefour-batches-box">
            <div class="batches-hint">
              <strong>Carga por cantidad (${batches.length} clics en orden):</strong> Carrefour cruza cantidades distintas si van en un mismo link. Cada clic suma al mismo carrito sin borrar lo anterior:
            </div>
            <div class="batches-list">
              ${batches
                .map((b, i) => `
                  <a href="${esc(safeUrl(b.url))}" target="_blank" rel="noopener noreferrer" class="btn btn-batch" data-batch-link="${esc(st)}-${i}">
                    <span>Paso ${i + 1}: Cargar ${esc(b.count)} producto${b.count > 1 ? "s" : ""} <strong>(x${esc(b.qty)} u. c/u)</strong> ↗</span>
                    <span class="batch-done-tag hidden">✓ Abierto</span>
                  </a>
                `)
                .join("")}
            </div>
          </div>
        `;
      } else if (storeObj.redirect_supported && storeObj.cart_url) {
        footerHtml = `
          <a href="${esc(safeUrl(storeObj.cart_url))}" target="_blank" rel="noopener noreferrer" class="btn btn-redirect">
            🛒 Abrir carrito en ${esc(storeObj.store_name)} (${items.length} ítems) ↗
          </a>
          <p class="muted" style="font-size:0.76rem">Se abre en una pestaña nueva con tus productos ya cargados. Solo revisás y comprás.</p>
        `;
      } else if (st === "coto") {
        const cotoConfigured = Boolean(state.raw?.coto_credentials_configured);
        const cotoCartUrl = state.raw?.coto_cart_url || "https://www.coto.com.ar/carrito";
        footerHtml = cotoConfigured
          ? `
            <div class="coto-sync-box">
              <label class="coto-clear-label">
                <input type="checkbox" id="cotoClearFirst">
                <span>Vaciar carrito previo de Coto antes de cargar</span>
              </label>
              <button type="button" class="btn btn-redirect" data-coto-sync>
                🛒 Cargar carrito en mi cuenta de Coto (${items.length} ítems)
              </button>
              <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:6px">
                <button type="button" class="btn btn-secondary btn-xs" data-coto-slots style="flex:1">
                  🚚 Ver cupos de envío
                </button>
                <button type="button" class="btn btn-secondary btn-xs" data-coto-inspect style="flex:1">
                  🧺 Ver mi carrito / Validar
                </button>
              </div>
              <div id="cotoSyncStatus" class="coto-sync-status hidden" role="status" aria-live="polite"></div>
              <div id="cotoResyncBox" class="hidden">
                <button type="button" class="btn btn-outline btn-xs" data-coto-resync>Volver a cargar (vacía el carrito primero)</button>
              </div>
              <div id="cotoExtraInfo" class="coto-sync-status hidden" role="status" aria-live="polite" style="text-align:left;font-size:0.8rem"></div>
              <a href="${esc(safeUrl(cotoCartUrl))}" id="cotoOpenLink" target="_blank" rel="noopener noreferrer" class="btn btn-outline-link">
                Abrir mi carrito en Coto Digital ↗
              </a>
            </div>
            <button type="button" class="btn btn-secondary" data-copy-store="${esc(st)}">📋 Copiar lista (${items.length} ítems)</button>
          `
          : `
            <div class="checkout-actions-row">
              <button type="button" class="btn btn-secondary" data-copy-store="${esc(st)}">📋 Copiar lista (${items.length} ítems)</button>
              <a class="btn btn-outline btn-xs" href="${esc(safeUrl(cotoCartUrl))}" target="_blank" rel="noopener noreferrer">Abrir Coto Digital ↗</a>
            </div>
          `;
        if (!cotoConfigured) {
          setupHintHtml = `
            <details class="setup-hint">
              <summary>⚙️ ¿Querés que se cargue solo en tu cuenta de Coto?</summary>
              <p>Agregá <code>COTO_USER</code> y <code>COTO_PASS</code> en el archivo <code>.env</code> de la carpeta (usando <code>.env.example</code> como guía) y recargá la página para habilitar el botón 1-clic. Mientras tanto, usá los links de cada producto o copiá la lista.</p>
            </details>
          `;
        }
      } else {
        footerHtml = `
          <div class="note-box">
            <strong>Compra guiada:</strong> ${esc(storeObj.redirect_note)} Abrí cada producto abajo e ilo tildando a medida que lo agregás.
          </div>
          <button type="button" class="btn btn-secondary" data-copy-store="${esc(st)}">📋 Copiar lista (${items.length} ítems)</button>
        `;
      }

      const stMode = storeObj.shippingMode || getStoreShippingMode(st);
      const stChannelBadge = stMode === "pickup"
        ? `<span class="muted" style="font-size:0.78rem">🏪 Presencial ($0 envío)</span>`
        : `<span class="muted" style="font-size:0.78rem">🚚 Envío (${storeObj.shippingFee > 0 ? `$${fmtMoney(storeObj.shippingFee)}` : "gratis"})</span>`;

      return `
        <div class="checkout-store-card">
          <div class="checkout-store-head">
            <h3>${esc(storeObj.store_name)} ${stChannelBadge}</h3>
            <div class="checkout-store-total">
              <strong>Total en ${esc(storeObj.store_name)}: $${fmtMoney(Number(storeObj.neto || 0) + Number(storeObj.shippingFee || 0))}</strong>
              ${storeObj.shippingFee > 0 ? `<span class="muted">incluye envío $${fmtMoney(storeObj.shippingFee)}</span>` : ""}
            </div>
          </div>
          ${storeDayLineHtml(storeObj)}

          <div class="pay-reminder">
            💳 <strong>Cómo pagar:</strong> ${esc(promoPayText(storeObj.promo))}
          </div>

          ${footerHtml}

          ${storeObj.redirect_supported ? `<details class="checkout-items-details"><summary>Ver los ${items.length} productos</summary>` : ""}
          <ul class="checkout-items-list">
            ${items
              .map((it) => {
                const checkKey = `${st}::${it.sku || it.product_name}`;
                const isChecked = Boolean(state.checkedOutItems[checkKey]);
                return `
                  <li class="checkout-item-row ${isChecked ? "checked" : ""}">
                    <label class="checkout-item-left">
                      ${!storeObj.redirect_supported ? `<input type="checkbox" data-check-item="${esc(checkKey)}" ${isChecked ? "checked" : ""}>` : ""}
                      <span><strong>${esc(it.qty)}x</strong> ${esc(it.product_name)} · <strong>$${fmtMoney(it.subtotal)}</strong></span>
                    </label>
                    ${it.url ? `<a href="${esc(safeUrl(it.url))}" target="_blank" rel="noopener noreferrer" class="link-xs">Abrir ↗</a>` : ""}
                  </li>
                `;
              })
              .join("")}
          </ul>
          ${storeObj.redirect_supported ? "</details>" : ""}
          ${setupHintHtml}
          <textarea class="hidden" id="copyPayload_${esc(st)}">${esc(copyPayload)}</textarea>
        </div>
      `;
    })
    .join("");

  grid.querySelectorAll("[data-copy-store]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const txt = document.getElementById(`copyPayload_${btn.dataset.copyStore}`)?.value || "";
      const ok = await copyTextWithFallback(txt);
      showToast(ok ? "Lista copiada al portapapeles." : "No se pudo copiar.");
    });
  });

  grid.querySelectorAll("[data-check-item]").forEach((cb) => {
    cb.addEventListener("change", () => {
      state.checkedOutItems[cb.dataset.checkItem] = cb.checked;
      cb.closest(".checkout-item-row")?.classList.toggle("checked", cb.checked);
    });
  });

  grid.querySelectorAll("[data-batch-link]").forEach((lnk) => {
    lnk.addEventListener("click", () => {
      lnk.classList.add("batch-clicked");
      lnk.querySelector(".batch-done-tag")?.classList.remove("hidden");
    });
  });

  const cotoSyncBtn = grid.querySelector("[data-coto-sync]");
  if (cotoSyncBtn) {
    const cotoPrevLabel = cotoSyncBtn.textContent;
    const runCotoSync = async (forceClearFirst = false) => {
      const cotoItems = confirmed.stores?.coto?.items || [];
      const clearFirst = forceClearFirst || Boolean(document.getElementById("cotoClearFirst")?.checked);
      const statusBox = document.getElementById("cotoSyncStatus");
      const openLink = document.getElementById("cotoOpenLink");
      const resyncBox = document.getElementById("cotoResyncBox");
      const resyncBtn = grid.querySelector("[data-coto-resync]");
      let data = null;

      cotoSyncBtn.disabled = true;
      if (resyncBtn) resyncBtn.disabled = true;
      delete cotoSyncBtn.dataset.synced;
      const prevLabel = cotoPrevLabel;
      cotoSyncBtn.textContent = "⏳ Autenticando y cargando carrito en Coto...";
      if (statusBox) {
        statusBox.className = "coto-sync-status";
        statusBox.textContent = "Conectando con www.coto.com.ar...";
        statusBox.classList.remove("hidden");
      }

      try {
        const resp = await fetch("/api/coto/sync-cart", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ items: cotoItems, clearFirst }),
        });
        data = await resp.json().catch(() => ({ error: `Respuesta inválida del servidor (HTTP ${resp.status})` }));
        if (!resp.ok) {
          throw new Error(data.error || `Error HTTP ${resp.status}`);
        }
        if (data.ok || data.added_count > 0) cotoSyncBtn.dataset.synced = "1";
        if (data.ok) {
          statusBox.className = "coto-sync-status ok";
          statusBox.innerHTML = `✅ <strong>¡Listo! Se cargaron ${esc(data.added_count)}/${esc(data.total_items)} productos</strong> en tu cuenta de Coto${data.cleared ? " (carrito previo vaciado)" : ""}. Abrí el carrito abajo (si ya tenías Coto abierto, presioná F5).`;
          if (openLink) openLink.classList.add("btn-redirect");
          showToast(`¡Carrito de Coto cargado (${data.added_count} ítems)!`);
        } else if (data.added_count > 0) {
          statusBox.className = "coto-sync-status warn";
          const failedList = (data.failed || [])
            .map((f) => `<li><strong>${esc(f.name)}</strong> (x${esc(f.qty)}): ${esc(f.reason)}</li>`)
            .join("");
          statusBox.innerHTML = `⚠️ <strong>Cargados ${esc(data.added_count)}/${esc(data.total_items)} productos</strong> en tu cuenta de Coto. Sin stock suficiente en tu sucursal:<ul style="margin:6px 0 4px 16px;padding:0">${failedList}</ul><span>Abrí tu carrito abajo (F5 si ya tenías la pestaña abierta).</span>`;
          if (openLink) openLink.classList.add("btn-redirect");
          showToast(`Cargados ${data.added_count}/${data.total_items} en Coto (${data.failed_count} sin stock).`);
        } else {
          const failedNames = (data.failed || []).map((f) => `${f.name} (${f.reason})`).join(", ");
          statusBox.className = "coto-sync-status err";
          statusBox.textContent = `❌ No se pudo cargar ningún producto: ${failedNames || "Error desconocido"}`;
        }
      } catch (err) {
        if (statusBox) {
          statusBox.className = "coto-sync-status err";
          statusBox.textContent = `❌ ${err.message}`;
        }
      } finally {
        if (resyncBtn) resyncBtn.disabled = false;
        if (cotoSyncBtn.dataset.synced === "1") {
          // Ya se cargó en la cuenta real: no re-armar el botón (evita cargar dos veces).
          cotoSyncBtn.disabled = true;
          cotoSyncBtn.textContent = `✓ Cargado en Coto (${data?.added_count ?? 0}/${data?.total_items ?? cotoItems.length})`;
          resyncBox?.classList.remove("hidden");
        } else {
          cotoSyncBtn.disabled = false;
          cotoSyncBtn.textContent = prevLabel;
        }
      }
    };
    cotoSyncBtn.addEventListener("click", () => runCotoSync(false));
    grid.querySelector("[data-coto-resync]")?.addEventListener("click", () => runCotoSync(true));
  }

  const cotoSlotsBtn = grid.querySelector("[data-coto-slots]");
  if (cotoSlotsBtn) {
    cotoSlotsBtn.addEventListener("click", async () => {
      const infoBox = document.getElementById("cotoExtraInfo");
      cotoSlotsBtn.disabled = true;
      const prev = cotoSlotsBtn.textContent;
      cotoSlotsBtn.textContent = "⏳ Consultando cupos...";
      if (infoBox) {
        infoBox.className = "coto-sync-status";
        infoBox.textContent = "Consultando grilla de horarios de Coto Digital...";
        infoBox.classList.remove("hidden");
      }
      try {
        const resp = await fetch("/api/coto/slots");
        const data = await resp.json();
        if (!resp.ok || !data.ok) throw new Error(data.error || `HTTP ${resp.status}`);
        const grp = data.almacen_slots || data.cd_slots;
        const addr = data.active_address;
        const daysHtml = (grp?.days || [])
          .map((d) => {
            const bands = d.bands
              .map((b) =>
                b.available
                  ? `<span style="color:var(--ok,#1a8f4c);font-weight:600">🟢 ${esc(b.band)} (${esc(b.quota)})</span>`
                  : `<span class="muted">🔴 ${esc(b.band)}</span>`
              )
              .join(" · ");
            return `<li><strong>${esc(d.day)}:</strong> ${bands}</li>`;
          })
          .join("");
        if (infoBox) {
          infoBox.className = "coto-sync-status ok";
          infoBox.innerHTML = `🚚 <strong>Cupos en ${esc(addr?.locality || "tu domicilio")} (Suc. #${esc(addr?.branch_id || "-")})</strong>:<ul style="margin:6px 0 0 16px;padding:0">${daysHtml || "<li>Sin franjas informadas</li>"}</ul>`;
        }
      } catch (err) {
        if (infoBox) {
          infoBox.className = "coto-sync-status err";
          infoBox.textContent = `❌ ${err.message}`;
        }
      } finally {
        cotoSlotsBtn.disabled = false;
        cotoSlotsBtn.textContent = prev;
      }
    });
  }

  const cotoInspectBtn = grid.querySelector("[data-coto-inspect]");
  if (cotoInspectBtn) {
    cotoInspectBtn.addEventListener("click", async () => {
      const infoBox = document.getElementById("cotoExtraInfo");
      cotoInspectBtn.disabled = true;
      const prev = cotoInspectBtn.textContent;
      cotoInspectBtn.textContent = "⏳ Leyendo carrito...";
      if (infoBox) {
        infoBox.className = "coto-sync-status";
        infoBox.textContent = "Leyendo carrito actual y validando pre-checkout en Coto...";
        infoBox.classList.remove("hidden");
      }
      try {
        const resp = await fetch("/api/coto/validate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: "{}",
        });
        const data = await resp.json();
        if (!resp.ok) throw new Error(data.error || `HTTP ${resp.status}`);
        const cart = data.cart || {};
        const listHtml = (cart.items || [])
          .slice(0, 12)
          .map((it) => `<li>${esc(it.quantity)}x ${esc(it.name)} — <strong>$${fmtMoney(it.amount)}</strong></li>`)
          .join("");
        if (infoBox) {
          infoBox.className = `coto-sync-status ${data.ok ? "ok" : "warn"}`;
          infoBox.innerHTML = `${data.ok ? "✅" : "⚠️"} <strong>${esc(data.message || "Carrito leído")}</strong> · <strong>${esc(cart.total_items || 0)} ítems ($${fmtMoney(cart.total_amount || 0)})</strong>${listHtml ? `<ul style="margin:6px 0 0 16px;padding:0">${listHtml}</ul>` : ""}`;
        }
      } catch (err) {
        if (infoBox) {
          infoBox.className = "coto-sync-status err";
          infoBox.textContent = `❌ ${err.message}`;
        }
      } finally {
        cotoInspectBtn.disabled = false;
        cotoInspectBtn.textContent = prev;
      }
    });
  }

  focusModalStart(modal);
}

// ───────────── Perfil del usuario (onboarding progresivo) ─────────────
// Mismo flujo que el CLI ('onboarding set|confirm|skip'): POST /api/onboarding con la lógica compartida del servidor.
const PROFILE_STORES = [
  ["coto", "Coto"],
  ["carrefour", "Carrefour"],
  ["dia", "Día"],
  ["masonline", "MásOnline / ChangoMás"],
  ["disco", "Disco"],
];
const PROFILE_WHOLESALE = [
  ["vital", "Vital"],
  ["nini", "Nini"],
  ["maxiconsumo", "Maxiconsumo"],
];
const PROFILE_MEMBERSHIPS = [
  ["comunidad coto", "Comunidad Coto"],
  ["mi carrefour", "Mi Carrefour"],
  ["club dia", "Club Día"],
  ["masclub", "MásClub"],
];

function profileCheckboxes(name, options) {
  return options
    .map(([val, label]) => `<label class="pf-check"><input type="checkbox" name="${esc(name)}" value="${esc(val)}"> ${esc(label)}</label>`)
    .join("");
}

function profileFieldsHtml(id) {
  switch (id) {
    case "ubicacion":
      return `<label class="pf-field"><span>Ciudad o barrio</span><input name="ciudad" autocomplete="address-level2" placeholder="ej. Palermo" maxlength="80"></label>
        <label class="pf-field"><span>Provincia</span><input name="provincia" autocomplete="address-level1" placeholder="ej. Buenos Aires" maxlength="80"></label>
        <label class="pf-field"><span>Código postal</span><input name="cp" autocomplete="postal-code" inputmode="numeric" placeholder="ej. 1425" maxlength="8"></label>`;
    case "supermercados":
      return `<div class="pf-row"><span class="pf-label">Compro en</span>${profileCheckboxes("usa", PROFILE_STORES)}</div>
        <div class="pf-row"><span class="pf-label">Voy al local</span>${profileCheckboxes("presencial", PROFILE_STORES)}</div>
        <div class="pf-row"><span class="pf-label">Pido envío</span>${profileCheckboxes("envio", PROFILE_STORES)}</div>
        <div class="pf-row"><span class="pf-label">Mayoristas</span>${profileCheckboxes("mayoristas", PROFILE_WHOLESALE)}</div>`;
    case "medios_pago":
      return `<label class="pf-field pf-wide"><span>Bancos, tarjetas y billeteras</span><input name="lista" placeholder="ej. Galicia Visa Crédito, Mercado Pago, MODO, Cuenta DNI" maxlength="300"></label>`;
    case "membresias":
      return `<div class="pf-row">${profileCheckboxes("membresias", PROFILE_MEMBERSHIPS)}</div>
        <label class="pf-field"><span>Otra (opcional)</span><input name="otras" maxlength="80"></label>`;
    case "promos":
      return `<p class="muted pf-note">Podés limpiar los reintegros de ejemplo ahora (el Neto queda igual a la Góndola). Después podés cargar tus promos reales desde el chat con tu asistente.</p>`;
    case "hogar":
      return `<label class="pf-field"><span>Personas en casa</span><input name="personas" type="number" min="1" max="20" inputmode="numeric"></label>
        <label class="pf-field"><span>Frecuencia de la compra grande</span><select name="frecuencia"><option value="">Elegí…</option><option>semanal</option><option>quincenal</option><option>mensual</option></select></label>
        <label class="pf-field"><span>Días cómodos</span><input name="dias" placeholder="ej. sábado, domingo" maxlength="80"></label>`;
    case "dieta":
      return `<label class="pf-field pf-wide"><span>Restricciones (vacío = ninguna)</span><input name="lista" placeholder="ej. sin TACC, sin lactosa" maxlength="200"></label>`;
    case "umbrales":
      return `<label class="pf-field"><span>Ahorro que no vale la pena ($)</span><input name="marginal" type="number" min="0" inputmode="numeric"></label>
        <label class="pf-field"><span>Desde cuánto dividir la compra ($)</span><input name="significativo" type="number" min="0" inputmode="numeric"></label>
        <label class="pf-field"><span>Costo de envío habitual ($)</span><input name="envio" type="number" min="0" inputmode="numeric"></label>`;
    case "gmail":
      return `<label class="pf-field pf-wide"><span>Cuenta de Gmail</span><input name="cuenta" type="email" autocomplete="email" placeholder="tu_cuenta@gmail.com" maxlength="120"></label>`;
    default:
      return "";
  }
}

/** Arma el `data` de /api/onboarding con los mismos nombres que los flags del CLI. */
function profileFormData(id, form) {
  const val = (n) => (form.elements[n]?.value || "").trim();
  const checked = (n) => [...form.querySelectorAll(`input[name="${n}"]:checked`)].map((i) => i.value);
  switch (id) {
    case "supermercados": {
      const data = { usa: checked("usa").join(",") };
      if (checked("presencial").length) data.presencial = checked("presencial").join(",");
      if (checked("envio").length) data.envio = checked("envio").join(",");
      data.mayoristas = checked("mayoristas").join(",") || "ninguno";
      return data;
    }
    case "membresias": {
      const list = [...checked("membresias"), val("otras")].filter(Boolean);
      return { lista: list.length ? list.join(", ") : "ninguna" };
    }
    case "promos":
      return { limpiarEjemplos: true };
    case "dieta":
      return { lista: val("lista") || "ninguna" };
    default: {
      const data = {};
      for (const el of form.elements) {
        if (el.name && el.value.trim() !== "") data[el.name] = el.value.trim();
      }
      return data;
    }
  }
}

function profileRenderKey(flash) {
  return `${JSON.stringify(state.raw?.onboarding || null)}|${flash || ""}|${Boolean(state.profileOpen)}`;
}

function renderProfileBanner() {
  const box = document.getElementById("profileBanner");
  if (!box) return;
  const ob = state.raw?.onboarding;
  const flash = state.profileFlash;
  // No re-renderizar los formularios si nada cambió: así no se borra lo que el usuario está escribiendo.
  if (profileRenderKey(flash) === state.profileRenderKey) return;
  state.profileFlash = null;
  state.profileRenderKey = profileRenderKey(null);
  const hasList = Boolean(state.raw?.lista_actual?.length) || Boolean(document.getElementById("listTextarea")?.value.trim());
  const requoteHtml = flash && hasList && ["ubicacion", "supermercados", "medios_pago"].includes(state.profileFlashSection)
    ? ` <button type="button" class="btn btn-primary btn-xs" data-pf-requote>Volver a cotizar</button>`
    : "";
  const flashHtml = flash ? `<p class="pf-flash" role="status" tabindex="-1">${esc(flash)}${requoteHtml}</p>` : "";
  if (!ob || ob.complete) {
    box.innerHTML = flash ? `${flashHtml}<p class="pf-headline">🎉 Perfil completo.</p>` : "";
    box.classList.toggle("hidden", !flash);
    box.classList.remove("pf-warn");
    return;
  }
  const pending = (ob.sections || []).filter((s) => s.status === "pending");
  const blocking = pending.filter((s) => s.blocking);
  const ordered = [...blocking, ...pending.filter((s) => !s.blocking)];
  const headline = blocking.length
    ? `<p class="pf-headline"><strong>⚠️ Estás viendo datos de ejemplo</strong> <span class="pf-progress">${esc(ob.progress)}</span></p>
       <p class="muted pf-missing">Faltan: ${blocking.map((s) => esc(s.title)).join(" · ")}</p>`
    : `<p class="pf-headline"><strong>🧭 Perfil casi listo</strong> <span class="pf-progress">${esc(ob.progress)}</span></p>
       <p class="muted pf-missing">Opcional: ${pending.map((s) => esc(s.title)).join(" · ")}</p>`;
  const open = Boolean(state.profileOpen);
  const sectionsHtml = ordered
    .map(
      (s) => `<form class="pf-section${s.blocking ? " pf-blocking" : ""}" data-section="${esc(s.id)}">
        <div class="pf-head"><strong>${esc(s.title)}</strong>${s.blocking ? ' <span class="pf-tag">antes de cotizar</span>' : ""}</div>
        <p class="pf-question">${esc(s.question)}</p>
        <p class="muted pf-current" title="${esc(s.current_value)}">Ejemplo actual: ${esc(s.current_value)}</p>
        <div class="pf-fields">${profileFieldsHtml(s.id)}</div>
        <div class="pf-actions">
          <button type="submit" class="btn btn-primary btn-xs" data-action="set">${s.id === "promos" ? "Limpiar promos de ejemplo" : "Guardar"}</button>
          ${/^(sin datos|no configurado)$/.test(s.current_value) ? "" : '<button type="button" class="btn btn-outline btn-xs" data-action="confirm">El valor actual está bien</button>'}
          <button type="button" class="btn btn-outline btn-xs" data-action="skip">Prefiero no decir</button>
          <span class="pf-status status-text" aria-live="polite"></span>
        </div>
      </form>`
    )
    .join("");
  box.innerHTML = `<div class="pf-banner-row">
      <div class="pf-banner-text">${headline}</div>
      <button type="button" class="btn ${blocking.length ? "btn-primary" : "btn-outline"} btn-xs" id="profileToggleBtn">${open ? "Cerrar" : "Completar perfil"}</button>
    </div>
    ${flashHtml}
    <div class="pf-sections${open ? "" : " hidden"}">${sectionsHtml}</div>`;
  box.classList.remove("hidden");
  box.classList.toggle("pf-warn", blocking.length > 0);
  box.classList.toggle("pf-open", open);
}

/** Validación mínima antes de guardar (solo "Guardar"; confirmar/omitir no llevan datos). */
function profileValidationError(id, form) {
  const val = (n) => (form.elements[n]?.value || "").trim();
  if (id === "ubicacion" && !val("cp")) return "Falta el código postal.";
  if (id === "supermercados" && form.querySelectorAll('input[name="usa"]:checked').length === 0) {
    return "Marcá al menos un súper en \"Compro en\".";
  }
  if (id === "medios_pago" && !val("lista")) return "Escribí al menos un banco, tarjeta o billetera.";
  return "";
}

async function submitProfileSection(form, action) {
  const id = form.dataset.section;
  const status = form.querySelector(".pf-status");
  const buttons = form.querySelectorAll("button");
  const body = { section: id, action };
  if (action === "set") {
    const invalid = profileValidationError(id, form);
    if (invalid) {
      status.textContent = `⚠️ ${invalid}`;
      return;
    }
    body.data = profileFormData(id, form);
  }
  buttons.forEach((b) => (b.disabled = true));
  status.textContent = "Guardando...";
  try {
    const resp = await fetch("/api/onboarding", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await resp.json();
    if (!resp.ok || !data.ok) throw new Error(data.error || `Error ${resp.status}`);
    const r = data.result || {};
    const notes = [...(r.warnings || []), ...(r.missing || []).map((m) => m.question)];
    state.raw = data.state;
    state.profileFlashSection = id;
    state.profileFlash = r.status === "pending"
      ? `📝 Guardado parcial: ${notes.join(" ")}`
      : `✅ Guardado: ${r.summary || ""}${notes.length ? ` · ${notes.join(" ")}` : ""}${["ubicacion", "supermercados", "medios_pago"].includes(id) ? " · Volvé a cotizar para aplicarlo." : ""}`;
    renderAll();
    const flashEl = document.querySelector("#profileBanner .pf-flash");
    if (flashEl) {
      flashEl.focus({ preventScroll: true });
      document.getElementById("profileBanner")?.scrollIntoView({ block: "nearest" });
    }
  } catch (err) {
    status.textContent = `❌ ${err.message}`;
    buttons.forEach((b) => (b.disabled = false));
  }
}

function initProfileBanner() {
  const box = document.getElementById("profileBanner");
  if (!box) return;
  box.addEventListener("click", (e) => {
    if (e.target.closest("[data-pf-requote]")) {
      runCompareFromEditor();
      return;
    }
    const toggle = e.target.closest("#profileToggleBtn");
    if (toggle) {
      state.profileOpen = !state.profileOpen;
      renderProfileBanner();
      return;
    }
    const btn = e.target.closest("button[data-action]");
    if (btn && btn.type === "button") {
      submitProfileSection(btn.closest("form"), btn.dataset.action);
    }
  });
  box.addEventListener("submit", (e) => {
    e.preventDefault();
    submitProfileSection(e.target, "set");
  });
}

// Al reemplazar innerHTML el foco cae a <body>: lo devolvemos al control equivalente re-renderizado.
const FOCUS_KEY_ATTRS = [
  "data-qty-delta",
  "data-row",
  "data-pick-row",
  "data-pick-store",
  "data-bestdays-tab",
  "data-select-day",
  "data-select-paymode",
  "data-select-shipmode",
  "data-scenario-id",
  "data-store-promo",
  "data-store-mode",
  "data-mode-val",
  "data-store-pay",
  "data-pay-val",
  "data-plan",
  "data-switch-ship",
];

function focusSelectorOf(el) {
  if (!el || el === document.body || typeof CSS === "undefined") return null;
  const parts = FOCUS_KEY_ATTRS.filter((a) => el.hasAttribute(a)).map((a) => `[${a}="${CSS.escape(el.getAttribute(a))}"]`);
  if (parts.length > 0) return `${el.tagName.toLowerCase()}${parts.join("")}`;
  if (el.id) return `#${CSS.escape(el.id)}`;
  return null;
}

function preserveFocus(render) {
  const prev = typeof document !== "undefined" ? document.activeElement : null;
  const selector = focusSelectorOf(prev);
  render();
  if (!selector || (prev && prev.isConnected && document.activeElement === prev)) return;
  const target = document.querySelector(selector);
  if (target && target !== document.activeElement) target.focus({ preventScroll: true });
}

function renderAll() {
  preserveFocus(renderAllInner);
}

function renderAllInner() {
  renderProfileBanner();
  renderEditorStoresText();
  const cityEl = document.getElementById("cityBadge");
  const sections = state.raw?.onboarding?.sections || [];
  if (cityEl) {
    const city = state.raw?.medios_pago?.location?.city || "Argentina";
    const ubicacionPending = sections.some((s) => s.id === "ubicacion" && s.status === "pending");
    // Regla 0.2: un valor de ejemplo nunca se presenta como del usuario.
    cityEl.textContent = ubicacionPending ? `${city} · ejemplo` : city;
    cityEl.classList.toggle("badge-example", ubicacionPending);
    cityEl.title = ubicacionPending ? "Ubicación de ejemplo: completá tu perfil" : "Tu ubicación (editable desde el perfil)";
  }
  const comp = state.raw?.comparison;
  const empty = document.getElementById("emptyState");
  const dash = document.getElementById("dashboardContent");
  const updatedEl = document.getElementById("lastUpdatedText");

  if (state.loadError) {
    empty.classList.add("hidden");
    dash.classList.add("hidden");
    updatedEl.textContent = "No se pudo cargar la cotización";
    return;
  }

  if (!comp || !comp.rows || comp.rows.length === 0) {
    document.body.classList.add("no-quote");
    empty.classList.remove("hidden");
    dash.classList.add("hidden");
    document.getElementById("mobileStickyBar").classList.add("hidden");
    updatedEl.textContent = "Sin cotización reciente";
    updatedEl.classList.remove("stale");
    renderEmptySteps(sections);
    return;
  }

  document.body.classList.remove("no-quote");
  empty.classList.add("hidden");
  dash.classList.remove("hidden");
  renderQuoteAge(updatedEl, comp);

  const plans = computeBestPlans();
  const shippingComparison = plans.active ? computeShippingComparison() : [];
  renderHeroAndPlans(plans, shippingComparison);
  renderBestDaysPanel(plans.active, shippingComparison);
  renderProducts(plans.active);
  renderTicket(plans.active);
  const srTotal = document.getElementById("srTotal");
  if (srTotal && plans.active) {
    const names = plans.active.activeStores.map(shortStoreName).join(" y ");
    srTotal.textContent = `${names}, neto estimado $${fmtMoney(plans.active.totalFinal)}`;
  }
}

function parseQuoteTimestamp(ts) {
  if (!ts) return null;
  const d = new Date(String(ts).replace(" UTC", "Z").replace(" ", "T"));
  return Number.isNaN(d.getTime()) ? null : d;
}

function renderQuoteAge(el, comp) {
  const d = parseQuoteTimestamp(comp.timestamp_utc);
  const count = `${comp.items_count} ${Number(comp.items_count) === 1 ? "producto" : "productos"}`;
  if (!d) {
    el.textContent = `Precios cotizados · ${count}`;
    el.removeAttribute("title");
    el.classList.remove("stale");
    return;
  }
  const diffSec = Math.round((d.getTime() - Date.now()) / 1000);
  const abs = Math.abs(diffSec);
  const rtf = new Intl.RelativeTimeFormat("es-AR", { numeric: "auto" });
  const rel = abs < 3600
    ? rtf.format(Math.round(diffSec / 60), "minute")
    : abs < 86400
      ? rtf.format(Math.round(diffSec / 3600), "hour")
      : rtf.format(Math.round(diffSec / 86400), "day");
  const stale = abs > 86400;
  el.textContent = `Precios de ${rel} · ${count}${stale ? " — volvé a cotizar" : ""}`;
  el.title = `Cotizado el ${new Intl.DateTimeFormat("es-AR", {
    dateStyle: "full",
    timeStyle: "short",
    timeZone: "America/Argentina/Buenos_Aires",
  }).format(d)}`;
  el.classList.toggle("stale", stale);
}

function renderEmptySteps(sections) {
  const profileDone = !sections.some((s) => s.status === "pending" && s.blocking);
  const step1 = document.getElementById("emptyStep1");
  const profileBtn = document.getElementById("emptyProfileBtn");
  const editBtn = document.getElementById("emptyEditBtn");
  step1?.classList.toggle("step-done", profileDone);
  profileBtn?.classList.toggle("hidden", profileDone);
  profileBtn?.classList.toggle("btn-primary", !profileDone);
  profileBtn?.classList.toggle("btn-outline", profileDone);
  editBtn?.classList.toggle("btn-primary", profileDone);
  editBtn?.classList.toggle("btn-outline", !profileDone);
}

function openProfileBanner() {
  state.profileOpen = true;
  renderProfileBanner();
  const box = document.getElementById("profileBanner");
  box?.scrollIntoView({ block: "start" });
  box?.querySelector("form input, form select")?.focus({ preventScroll: true });
}

async function fetchState() {
  const resp = await fetch("/api/state");
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  state.raw = await resp.json();
  state.loadError = false;
  const textarea = document.getElementById("listTextarea");
  if (state.raw?.lista_actual?.length > 0 && !textarea.value.trim()) {
    textarea.value = state.raw.lista_actual.join("\n");
  }
  const vitalCb = document.getElementById("includeVitalCheckbox");
  if (vitalCb) {
    vitalCb.checked = Boolean(state.raw?.comparison?.store_totals?.vital);
  }
  renderDaySelector();
  renderAll();
}

async function runCompareFromEditor() {
  const btn = document.getElementById("runCompareBtn");
  const status = document.getElementById("compareStatus");
  const itemsText = document.getElementById("listTextarea").value.trim();
  if (!itemsText) {
    status.textContent = "Escribí al menos un producto.";
    return;
  }
  const includeVital = Boolean(document.getElementById("includeVitalCheckbox")?.checked);
  // Solo los súpers que el usuario declaró usar (onboarding: store_channel_preferences.<st>.enabled).
  const baseStores = getEnabledStoreKeys();
  const targetStores = includeVital ? [...baseStores, "vital"] : baseStores;
  const section = document.getElementById("listEditorSection");
  btn.disabled = true;
  section?.setAttribute("aria-busy", "true");
  btn.textContent = `⏳ Buscando precios en ${targetStores.length} tiendas...`;
  status.textContent = "Consultando catálogos en vivo (puede tardar ~1 min)…";
  try {
    const resp = await fetch("/api/compare", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ itemsText, stores: targetStores, saveToListaActual: true }),
    });
    const data = await resp.json();
    if (!resp.ok || !data.ok) throw new Error(data.error || "Error al comparar");
    state.raw = data.state;
    state.qtyOverrides = {};
    state.customSelections = {};
    state.planMode = "auto_best";
    setEditorOpen(false);
    status.textContent = "";
    showToast("¡Precios e imágenes actualizados!");
    renderAll();
  } catch (err) {
    status.textContent = `Error: ${err.message}`;
  } finally {
    btn.disabled = false;
    section?.removeAttribute("aria-busy");
    btn.textContent = "🔍 Cotizar en vivo";
  }
}

async function confirmAndOpenModal() {
  const { active } = computeBestPlans();
  if (!active || active.activeStores.length === 0) {
    showToast("No hay productos para confirmar.");
    return;
  }
  const btn = document.getElementById("confirmBtn");
  const mobileBtn = document.getElementById("mobileConfirmBtn");
  if (btn.disabled) return;
  modalLastFocus = document.activeElement;
  btn.disabled = true;
  btn.textContent = "⏳ Preparando carrito...";
  if (mobileBtn) {
    mobileBtn.disabled = true;
    mobileBtn.textContent = "⏳ Preparando…";
  }
  const confirmedModes = active.activeStores.map((st) => active.byStore[st]?.shippingMode || getStoreShippingMode(st));
  const hasDelivery = confirmedModes.includes("delivery");
  const hasPickup = confirmedModes.includes("pickup");
  const effectiveShippingMode = hasDelivery && hasPickup ? "hybrid" : hasDelivery ? "delivery" : "pickup";

  try {
    const resp = await fetch("/api/confirm", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        strategy: state.planMode,
        strategyLabel: `${active.label} (${state.variantMode === "preferred" ? "Tus marcas" : "Más barato"})`,
        dayKey: state.dayKey,
        shippingMode: effectiveShippingMode,
        itemsByStore: active.byStore,
        totalsSummary: {
          totalListPrice: active.totalListPrice,
          totalProductDiscount: active.totalProductDiscount,
          totalGondola: active.totalGondola,
          totalReintegro: active.totalReintegro,
          totalNeto: active.totalNeto,
          shippingTotal: active.shippingTotal,
          totalFinal: active.totalFinal,
        },
      }),
    });
    const data = await resp.json();
    if (!resp.ok || !data.ok) throw new Error(data.error || "Error al confirmar");
    state.checkedOutItems = {};
    openCheckoutModal(data.confirmed_cart);
  } catch (err) {
    showToast(`Error: ${err.message}`);
  } finally {
    btn.disabled = false;
    btn.textContent = "✅ Confirmar y ver cómo comprar";
    if (mobileBtn) {
      mobileBtn.disabled = false;
      mobileBtn.textContent = "Comprar →";
    }
  }
}

function syncSegmented(selector, activeVal) {
  document.querySelectorAll(`${selector} .seg-btn`).forEach((b) => {
    const val = b.dataset.mode || b.dataset.variant || b.dataset.pay;
    b.classList.toggle("active", val === activeVal);
    b.setAttribute("aria-pressed", String(val === activeVal));
  });
}

function updateThemeButton() {
  const isDark = document.documentElement.getAttribute("data-theme") === "dark";
  const btn = document.getElementById("themeToggleBtn");
  btn.textContent = isDark ? "☀️" : "🌙";
  btn.title = isDark ? "Cambiar a modo claro" : "Cambiar a modo oscuro";
  btn.setAttribute("aria-label", btn.title);
}

function getEnabledStoreKeys() {
  const storePrefs = state.raw?.medios_pago?.store_channel_preferences || {};
  const userStores = DEFAULT_STORES.filter((s) => storePrefs[s]?.enabled !== false);
  return userStores.length > 0 ? userStores : DEFAULT_STORES;
}

function joinHumanList(names) {
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} y ${names[names.length - 1]}`;
}

function renderEditorStoresText() {
  const el = document.getElementById("editorStoresText");
  if (!el) return;
  const meta = state.raw?.store_meta || {};
  const names = getEnabledStoreKeys().map((st) => String(meta[st]?.name || st).split(" / ")[0]);
  el.textContent = names.length > 0 ? joinHumanList(names) : "tus súpers";
}

function setEditorOpen(open) {
  const section = document.getElementById("listEditorSection");
  const toggle = document.getElementById("toggleEditorBtn");
  section.classList.toggle("hidden", !open);
  toggle?.setAttribute("aria-expanded", String(open));
}

function openListEditor() {
  setEditorOpen(true);
  const section = document.getElementById("listEditorSection");
  const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
  section.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "start" });
  const ta = document.getElementById("listTextarea");
  if (ta) {
    ta.focus({ preventScroll: true });
    const end = ta.value.length;
    ta.setSelectionRange(end, end);
  }
}

function setupEvents() {
  updateThemeButton();
  // Alto real del header (cambia con el ancho / wrap): lo usan el ticket sticky y el scroll-padding.
  const topbar = document.querySelector(".topbar");
  if (topbar) {
    const setTopbarH = () => document.documentElement.style.setProperty("--topbar-h", `${topbar.offsetHeight}px`);
    setTopbarH();
    if ("ResizeObserver" in window) new ResizeObserver(setTopbarH).observe(topbar);
    else window.addEventListener("resize", setTopbarH);
  }
  document.getElementById("themeToggleBtn").addEventListener("click", () => {
    const isDark = document.documentElement.getAttribute("data-theme") === "dark";
    const next = isDark ? "light" : "dark";
    if (next === "dark") document.documentElement.setAttribute("data-theme", "dark");
    else document.documentElement.removeAttribute("data-theme");
    try {
      localStorage.setItem("superopt_theme", next);
    } catch {}
    updateThemeButton();
  });

  document.getElementById("daySelect").addEventListener("change", (e) => {
    state.dayKey = e.target.value;
    state.promoOverrides = {};
    renderAll();
  });

  document.querySelectorAll("#shippingToggle .seg-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.shippingMode = btn.dataset.mode;
      state.storeModeOverrides = {};
      state.promoOverrides = {};
      syncSegmented("#shippingToggle", state.shippingMode);
      renderAll();
    });
  });

  document.querySelectorAll("#variantModeToggle .seg-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.variantMode = btn.dataset.variant;
      syncSegmented("#variantModeToggle", state.variantMode);
      renderAll();
    });
  });

  document.querySelectorAll("#paymentModeToggle .seg-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.paymentMode = btn.dataset.pay || "mixed";
      state.storePaymentOverrides = {};
      state.promoOverrides = {};
      syncSegmented("#paymentModeToggle", state.paymentMode);
      renderAll();
    });
  });

  document.getElementById("toggleEditorBtn").addEventListener("click", () => {
    const isHidden = document.getElementById("listEditorSection").classList.contains("hidden");
    if (isHidden) openListEditor();
    else setEditorOpen(false);
  });
  document.getElementById("emptyEditBtn").addEventListener("click", openListEditor);
  document.getElementById("emptyProfileBtn")?.addEventListener("click", openProfileBanner);
  document.getElementById("cityBadge")?.addEventListener("click", openProfileBanner);
  document.getElementById("closeEditorBtn").addEventListener("click", () => {
    setEditorOpen(false);
    document.getElementById("toggleEditorBtn")?.focus();
  });

  document.getElementById("runCompareBtn").addEventListener("click", runCompareFromEditor);
  document.getElementById("confirmBtn").addEventListener("click", confirmAndOpenModal);
  document.getElementById("mobileConfirmBtn").addEventListener("click", confirmAndOpenModal);
  document.getElementById("mobileStickySummary")?.addEventListener("click", () => {
    const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
    document.querySelector(".ticket-card")?.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "start" });
  });
  // La barra inferior se oculta mientras el botón principal del ticket está a la vista (evita CTA duplicado).
  if ("IntersectionObserver" in window) {
    const mobBar = document.getElementById("mobileStickyBar");
    const io = new IntersectionObserver((entries) => {
      for (const entry of entries) mobBar?.classList.toggle("msb-hidden", entry.isIntersecting);
    });
    io.observe(document.getElementById("confirmBtn"));
  }

  document.getElementById("productSearchInput")?.addEventListener("input", (e) => {
    state.productSearch = e.target.value;
    renderProducts(computeBestPlans().active);
  });

  document.querySelectorAll("[data-prod-filter]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.productFilter = btn.dataset.prodFilter || "all";
      document.querySelectorAll("[data-prod-filter]").forEach((b) => {
        b.classList.toggle("active", b.dataset.prodFilter === state.productFilter);
        b.setAttribute("aria-pressed", String(b.dataset.prodFilter === state.productFilter));
      });
      renderProducts(computeBestPlans().active);
    });
  });

  document.getElementById("toggleChipDetailsBtn")?.addEventListener("click", (e) => {
    state.showChipDetails = !state.showChipDetails;
    const btn = e.currentTarget;
    btn.textContent = state.showChipDetails ? "Vista simple" : "Ver nombres y $/kg";
    btn.classList.toggle("active", state.showChipDetails);
    btn.setAttribute("aria-pressed", String(state.showChipDetails));
    renderProducts(computeBestPlans().active);
  });

  document.getElementById("quickDiaStockBtn")?.addEventListener("click", () => {
    triggerDiaStockCheck(computeBestPlans().active);
  });

  const modal = document.getElementById("checkoutModal");
  document.getElementById("closeModalBtn").addEventListener("click", closeCheckoutModal);
  modal.addEventListener("click", (e) => {
    if (e.target === modal) closeCheckoutModal();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !modal.classList.contains("hidden")) closeCheckoutModal();
  });
  // Trampa de foco: Tab / Shift+Tab no salen del diálogo abierto.
  modal.addEventListener("keydown", (e) => {
    if (e.key !== "Tab" || modal.classList.contains("hidden")) return;
    const focusables = [...modal.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]), select, textarea:not(.hidden), summary, [tabindex]:not([tabindex="-1"])')]
      .filter((el) => el.getClientRects().length > 0)
      // Lo que está dentro de un <details> cerrado no es alcanzable con Tab (salvo su <summary>):
      // si quedara como "último", el foco se escaparía del diálogo.
      .filter((el) => {
        const closed = el.closest("details:not([open])");
        return !closed || (el.tagName === "SUMMARY" && el.parentElement === closed);
      });
    if (focusables.length === 0) return;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  });
  // Red de seguridad: si el foco igual sale del diálogo abierto, vuelve al inicio del diálogo.
  document.addEventListener("focusin", (e) => {
    if (modal.classList.contains("hidden") || modal.contains(e.target)) return;
    focusModalStart(modal);
  });
}

if (typeof document !== "undefined") {
  setupEvents();
  initProfileBanner();
  fetchState().catch((err) => {
    console.error(err);
    state.loadError = true;
    renderAll();
    showToast("Error cargando datos del servidor.");
  });
}

export {
  state,
  profileFormData,
  extractPctFromText,
  extractCapFromText,
  extractMinPurchaseFromText,
  isNonStackablePromo,
  computeEffectiveItemPricing,
  getPromoOptionsForStore,
  evalPromoAmount,
  evalStorePromoDetailed,
  getActivePromoForStore,
  calcStoreReintegro,
  estimateItemEffectivePostPromoSubtotal,
  evaluateSelections,
  computeBestPlans,
  computeDayComparison,
  computeStrategyScenarios,
  computePaymentComparison,
  computeShippingComparison,
  classifyPromoPaymentType,
  resolveStorePaymentSide,
  classifyDiff,
  buildWhatsAppSummaryText,
  getStoreShippingMode,
  getEffectiveChannelSummary,
  isDeliverySupported,
  isPickupSupported,
  isStoreAllowedInShippingMode,
};
