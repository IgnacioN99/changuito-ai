// Tests unitarios puros (sin red ni escrituras): node --test test/core.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildVtexCartUrl,
  calcTheoreticalNet,
  computeComboMetrics,
  extractUnitMeasure,
  parseArsAmount,
  parseLineQty,
  parseVolumePromo,
} from "../scripts/super_cli.mjs";

test("parseLineQty: cantidades, viñetas y tamaños decimales", () => {
  const cases = [
    ["2.5 kg papa", [1, "2.5 kg papa"]],
    ["1,5L coca cola", [1, "1,5L coca cola"]],
    ["1/2 kg queso", [1, "1/2 kg queso"]],
    ["1. leche", [1, "leche"]],
    ["2x leche", [2, "leche"]],
    ["- [ ] 2x leche", [2, "leche"]],
    ["1 L leche", [1, "1 L leche"]],
    ["- 4 salchichas", [4, "salchichas"]],
    ["3 sachets leche", [3, "leche"]],
    ["* [x] 6 botellas agua", [6, "agua"]],
  ];
  for (const [input, expected] of cases) {
    assert.deepEqual(parseLineQty(input), expected, input);
  }
});

test("parseArsAmount: formatos argentinos", () => {
  const cases = [
    ["2.100", 2100],
    ["1.234,50", 1234.5],
    ["2100", 2100],
    ["12,5", 12.5],
    ["$ 3.450", 3450],
    ["$2.100.000", 2100000],
    ["4690.5", 4690.5],
  ];
  for (const [input, expected] of cases) {
    assert.equal(parseArsAmount(input), expected, input);
  }
  assert.ok(Number.isNaN(parseArsAmount("")));
  assert.ok(Number.isNaN(parseArsAmount(null)));
  assert.ok(Number.isNaN(parseArsAmount("abc")));
});

test("extractUnitMeasure normaliza gramos a kg", () => {
  assert.deepEqual(extractUnitMeasure("Yerba 500gr"), [0.5, "kg"]);
  assert.deepEqual(extractUnitMeasure("Aceite 1,5 L"), [1.5, "L"]);
  assert.deepEqual(extractUnitMeasure("Sin medida"), [null, null]);
});

test("parseVolumePromo: 2da al 70% y 3x2", () => {
  const snd = parseVolumePromo("2da al 70%", 1000);
  assert.equal(snd.type, "second_unit_discount");
  assert.equal(snd.unit_avg_price, 650);
  const nxm = parseVolumePromo("3x2", 900);
  assert.equal(nxm.label, "3x2");
  assert.equal(nxm.unit_avg_price, 600);
  assert.equal(parseVolumePromo("", 100), null);
});

test("buildVtexCartUrl agrupa SKUs repetidos y no soporta coto", () => {
  const url = buildVtexCartUrl("carrefour", [
    { sku: "123", qty: 1 },
    { sku: "123", qty: 2 },
    { sku: "456", qty: 1, seller_id: "2" },
  ]);
  assert.equal(
    url,
    "https://www.carrefour.com.ar/checkout/cart/add?sku=123&qty=3&seller=1&sku=456&qty=1&seller=2&sc=1"
  );
  assert.equal(buildVtexCartUrl("coto", [{ sku: "1", qty: 1 }]), null);
  assert.equal(buildVtexCartUrl("carrefour", []), null);
});

test("calcTheoreticalNet: tope, compra mínima y porcentaje sin tope", () => {
  const mp = {
    theoretical_card_promos: {
      coto: { label: "Tope", best_pct: 0.2, cap_ars: 5000, min_purchase_ars: 0 },
      dia: { label: "Minimo", best_pct: 0.2, cap_ars: 0, min_purchase_ars: 50000 },
      disco: { label: "SinTope", best_pct: 0.1, cap_ars: 0 },
    },
  };
  assert.deepEqual(calcTheoreticalNet("coto", 100000, mp), [95000, 5000, "Tope"]);
  const [netoMin, reinMin, labelMin] = calcTheoreticalNet("dia", 30000, mp);
  assert.equal(netoMin, 30000);
  assert.equal(reinMin, 0);
  assert.match(labelMin, /No alcanza compra mín/);
  assert.deepEqual(calcTheoreticalNet("disco", 10000, mp), [9000, 1000, "SinTope"]);
  assert.deepEqual(calcTheoreticalNet("carrefour", 10000, mp), [10000, 0, ""]);
});

test("computeComboMetrics respeta envío $0 y usa 3500 solo si falta", () => {
  const combo = { stores_count: 2, breakdown: { coto: { subtotal: 1000, store_name: "Coto" }, dia: { subtotal: 2000, store_name: "Día" } } };
  const free = computeComboMetrics(combo, { shipping_defaults: { standard_delivery_fee_ars: 0 } });
  assert.equal(free.shippingFee, 0);
  assert.equal(free.totalConEnvio, 3000);
  assert.equal(computeComboMetrics(combo, {}).shippingFee, 3500);
  assert.equal(computeComboMetrics(combo, { shipping_defaults: { standard_delivery_fee_ars: "" } }).shippingFee, 3500);
  assert.equal(computeComboMetrics(combo, { shipping_defaults: { standard_delivery_fee_ars: 1200 } }).shippingTotal, 2400);
});
