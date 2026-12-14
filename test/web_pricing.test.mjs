// Tests puros del panel web (sin DOM ni red): node --test test/web_pricing.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { computeEffectiveItemPricing } from "../web/app.js";

test("computeEffectiveItemPricing: precio de góndola que ya es el promedio de '70% 2da' no se descuenta dos veces", () => {
  const cand = { price: 1397.5, list_price: 2150, promos: ["70% 2da ($1397.50) [No acumulable]"] };
  const q1 = computeEffectiveItemPricing(cand, 1);
  assert.equal(q1.subtotal, 2150);
  assert.equal(q1.appliedVolLabel, "");
  assert.equal(q1.upgradePromo?.buy_qty, 2, "con 1 unidad la promo queda como sugerencia");
  assert.equal(q1.upgradePromo?.unit_avg_price, 1397.5);
  assert.equal(computeEffectiveItemPricing(cand, 2).subtotal, 2795);
  const q3 = computeEffectiveItemPricing(cand, 3);
  assert.equal(q3.subtotal, 4945);
  assert.equal(q3.listSubtotal, 6450);
  assert.equal(q3.productDiscount, 1505);
});

test("computeEffectiveItemPricing: oferta de góndola + '2do al 50%' combinable mantiene el cálculo actual", () => {
  const cand = { price: 6985, list_price: 12700, promos: ["2do al 50% Combinable"] };
  const q1 = computeEffectiveItemPricing(cand, 1);
  assert.equal(q1.subtotal, 6985);
  assert.equal(q1.listSubtotal, 12700);
  assert.equal(computeEffectiveItemPricing(cand, 2).subtotal, 10477.5);
});

test("computeEffectiveItemPricing: sin precio de lista ni promos", () => {
  const p = computeEffectiveItemPricing({ price: 2200 }, 2);
  assert.equal(p.subtotal, 4400);
  assert.equal(p.listSubtotal, 4400);
  assert.equal(p.productDiscount, 0);
  assert.equal(p.appliedVolLabel, "");
});

test("computeEffectiveItemPricing: oferta de góndola real que coincide con el promedio de una promo combinable se respeta", () => {
  const cand = { price: 7500, list_price: 10000, promos: ["2do al 50% Combinable"] };
  assert.equal(computeEffectiveItemPricing(cand, 1).subtotal, 7500);
  assert.equal(computeEffectiveItemPricing(cand, 2).subtotal, 11250);
});

test("computeEffectiveItemPricing: sin promedio publicado '($X)' no se asume precio promediado", () => {
  const cand = { price: 6700, list_price: 10000, promos: ["3x2"] };
  assert.equal(computeEffectiveItemPricing(cand, 1).subtotal, 6700);
  assert.equal(computeEffectiveItemPricing(cand, 1).preAveraged, false);
});

test("computeEffectiveItemPricing: promedio publicado con formato argentino '($1.397,50)'", () => {
  const cand = { price: 1397.5, list_price: 2150, promos: ["70% 2da ($1.397,50) [No acumulable]"] };
  assert.equal(computeEffectiveItemPricing(cand, 1).subtotal, 2150);
  assert.equal(computeEffectiveItemPricing(cand, 2).subtotal, 2795);
});

test("CLI y panel web calculan el mismo subtotal (módulo compartido web/pricing.js)", async () => {
  const { itemSubtotal } = await import("../scripts/super_cli.mjs");
  const cases = [
    [{ price: 1397.5, list_price: 2150, promos: ["70% 2da ($1397.50) [No acumulable]"] }, [1, 2, 3]],
    [{ price: 6985, list_price: 12700, promos: ["2do al 50% Combinable"] }, [1, 2, 3]],
    [{ price: 7500, list_price: 10000, promos: ["2do al 50% Combinable"] }, [1, 2]],
    [{ price: 2200 }, [1, 4]],
  ];
  for (const [cand, qtys] of cases) {
    for (const q of qtys) assert.equal(itemSubtotal(cand, q), computeEffectiveItemPricing(cand, q).subtotal, `${JSON.stringify(cand)} x${q}`);
  }
  assert.equal(itemSubtotal(cases[0][0], 3), 4945, "yogur Coto: 2 con promo + 1 a precio de lista");
});
