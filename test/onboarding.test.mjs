// Tests puros del módulo de onboarding (no escriben archivos): node --test test/onboarding.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildPaymentMethod,
  isNone,
  onboardingStatus,
  parseStoreList,
  setThresholds,
  splitList,
} from "../scripts/utils/onboarding.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TEMPLATE = JSON.parse(fs.readFileSync(path.join(ROOT, "context", "medios_pago.example.json"), "utf8"));
const freshTemplate = () => structuredClone(TEMPLATE);

test("splitList separa por coma y por ' y '", () => {
  assert.deepEqual(splitList("coto, dia y carrefour"), ["coto", "dia", "carrefour"]);
  assert.deepEqual(splitList(""), []);
});

test("isNone reconoce respuestas vacías o negativas", () => {
  assert.equal(isNone("ninguna"), true);
  assert.equal(isNone(""), true);
  assert.equal(isNone("Ninguno"), true);
  assert.equal(isNone("coto"), false);
});

test("parseStoreList separa súpers conocidos de los que no tienen conector", () => {
  assert.deepEqual(parseStoreList("Coto, Día y ChangoMás, Jumbo"), {
    known: ["coto", "dia", "masonline"],
    unknown: ["Jumbo"],
  });
});

test("buildPaymentMethod detecta banco y redes", () => {
  const galicia = buildPaymentMethod("Galicia Visa Crédito");
  assert.equal(galicia.id, "galicia");
  assert.deepEqual(galicia.networks, ["Visa", "Crédito"]);
  const galiciaMas = buildPaymentMethod("Galicia Más Mastercard");
  assert.equal(galiciaMas.id, "galicia_mas");
  assert.ok(galiciaMas.networks.includes("Mastercard"));
  const other = buildPaymentMethod("Billetera Rara");
  assert.equal(other.type, "other");
  assert.equal(other.id, "billetera_rara");
});

test("setThresholds guarda '0' como 0 (envío gratis) y no pisa lo omitido", () => {
  const mp = freshTemplate();
  setThresholds(mp, { marginal: "0", significant: "0", shipping: "0" });
  assert.equal(mp.saving_thresholds.marginal_max_ars, 0);
  assert.equal(mp.saving_thresholds.significant_min_ars, 0);
  assert.equal(mp.shipping_defaults.standard_delivery_fee_ars, 0);

  const mp2 = freshTemplate();
  setThresholds(mp2, { marginal: null, significant: "", shipping: "1500" });
  assert.equal(mp2.saving_thresholds.marginal_max_ars, TEMPLATE.saving_thresholds.marginal_max_ars);
  assert.equal(mp2.saving_thresholds.significant_min_ars, TEMPLATE.saving_thresholds.significant_min_ars);
  assert.equal(mp2.shipping_defaults.standard_delivery_fee_ars, 1500);
});

test("la plantilla arranca con todas las secciones pendientes", () => {
  const st = onboardingStatus(freshTemplate());
  assert.equal(st.complete, false);
  assert.ok(st.blocking_pending.includes("ubicacion"));
  assert.ok(st.pending.includes("promos"));
});
