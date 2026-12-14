// Cálculo de precio efectivo por ítem (promos por cantidad, precios ya promediados).
// Módulo COMPARTIDO: lo usan el panel web (web/app.js, servido como /pricing.js) y el CLI
// (scripts/super_cli.mjs), para que ambos den exactamente los mismos totales.
// Sin dependencias ni acceso a DOM/red: funciones puras.

export function parseVolumePromo(promoStr, basePrice = 0) {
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
export function parsePublishedAmount(raw) {
  const t = String(raw || "").trim();
  if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(t)) return Number(t.replace(/\./g, "").replace(",", "."));
  if (/^\d+,\d+$/.test(t)) return Number(t.replace(",", "."));
  return Number(t.replace(/,/g, "")) || 0;
}

export function computeEffectiveItemPricing(cand, qty) {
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
