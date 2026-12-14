// Tests de integración del CLI (offline). Corren SIEMPRE sobre una copia temporal del repo, en una ruta con
// espacios y "ñ", nunca sobre el perfil real del usuario: node --test test/cli.test.mjs
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
let TMP = "";

function copyIntoTmp() {
  TMP = fs.mkdtempSync(path.join(os.tmpdir(), "changuito con espacio ñ-"));
  fs.cpSync(path.join(ROOT, "scripts"), path.join(TMP, "scripts"), { recursive: true });
  fs.cpSync(path.join(ROOT, "web"), path.join(TMP, "web"), { recursive: true });
  fs.copyFileSync(path.join(ROOT, "package.json"), path.join(TMP, "package.json"));
  fs.mkdirSync(path.join(TMP, "context"), { recursive: true });
  fs.mkdirSync(path.join(TMP, "logs"), { recursive: true });
  // Solo plantillas y el catálogo compartido (versionado): jamás los archivos personales del usuario.
  for (const f of fs.readdirSync(path.join(ROOT, "context"))) {
    if (/\.example\./.test(f) || f === "catalogo_canonico.json") {
      fs.copyFileSync(path.join(ROOT, "context", f), path.join(TMP, "context", f));
    }
  }
  for (const f of fs.readdirSync(path.join(ROOT, "logs"))) {
    if (/\.example\.jsonl$/.test(f)) fs.copyFileSync(path.join(ROOT, "logs", f), path.join(TMP, "logs", f));
  }
}

function cli(...args) {
  const env = { ...process.env };
  delete env.DEBUG;
  const r = spawnSync(process.execPath, [path.join(TMP, "scripts", "super_cli.mjs"), ...args], {
    cwd: TMP,
    env,
    encoding: "utf8",
    timeout: 30000,
  });
  return { code: r.status, stdout: r.stdout || "", stderr: r.stderr || "" };
}

const tmpFile = (...p) => path.join(TMP, ...p);
const readMp = () => JSON.parse(fs.readFileSync(tmpFile("context", "medios_pago.json"), "utf8"));

before(() => {
  copyIntoTmp();
  assert.notEqual(path.resolve(TMP), path.resolve(ROOT));
});

after(() => {
  if (TMP && TMP.startsWith(os.tmpdir()) && path.resolve(TMP) !== path.resolve(ROOT)) {
    fs.rmSync(TMP, { recursive: true, force: true });
  }
});

test("--help sale con 0 y menciona onboarding (ruta con espacios y ñ)", () => {
  const r = cli("--help");
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /onboarding/);
  assert.match(r.stdout, /setup/);
});

test("comando desconocido sale con 2", () => {
  const r = cli("foo");
  assert.equal(r.code, 2);
  assert.match(r.stderr, /Comando desconocido: foo/);
});

test("setup inicializa el perfil desde las plantillas", () => {
  const r = cli("setup");
  assert.equal(r.code, 0, r.stderr);
  assert.ok(fs.existsSync(tmpFile("context", "medios_pago.json")));
});

test("purchase registra precios argentinos, presentación, pagado, motivo y notas", () => {
  const r = cli(
    "purchase",
    "--store", "coto",
    "--items", "2x leche_test @ 2.100 (sachet); 1x pan_test @ 1.234,50",
    "--total", "5.434,50",
    "--paid", "3500",
    "--motive", "reposicion",
    "--notes", "x"
  );
  assert.equal(r.code, 0, r.stderr);
  const rows = fs
    .readFileSync(tmpFile("logs", "purchase_history.jsonl"), "utf8")
    .split(/\r?\n/)
    .filter(Boolean)
    .map((l) => JSON.parse(l));
  const leche = rows.find((x) => x.name === "leche_test");
  const pan = rows.find((x) => x.name === "pan_test");
  assert.equal(leche.unit_price, 2100);
  assert.equal(leche.qty, 2);
  assert.equal(leche.presentation, "sachet");
  assert.equal(leche.mode, "reposicion");
  assert.equal(leche.reason, "x");
  assert.equal(leche.total_ticket_ars, 5434.5);
  assert.equal(leche.net_ticket_ars, 3500);
  assert.equal(pan.unit_price, 1234.5);
});

test("purchase con fecha inválida sale con 1 sin escribir", () => {
  const before = fs.readFileSync(tmpFile("logs", "purchase_history.jsonl"), "utf8");
  const r = cli("purchase", "--items", "1x algo @ 100", "--date", "ayer");
  assert.equal(r.code, 1);
  assert.match(r.stderr, /Fecha inválida/);
  assert.equal(fs.readFileSync(tmpFile("logs", "purchase_history.jsonl"), "utf8"), before);
});

test("learn valida el EAN antes de escribir", () => {
  const cat = fs.readFileSync(tmpFile("context", "catalogo_canonico.json"), "utf8");
  const r = cli("learn", "zz_test", "--name", "algo");
  assert.equal(r.code, 1);
  assert.equal(fs.readFileSync(tmpFile("context", "catalogo_canonico.json"), "utf8"), cat);
});

test("promo-card mezcla con la promo anterior en vez de resetearla", () => {
  const prev = readMp().theoretical_card_promos.dia;
  const r = cli("promo-card", "dia", "--cap", "9.000");
  assert.equal(r.code, 0, r.stderr);
  const next = readMp().theoretical_card_promos.dia;
  assert.equal(next.cap_ars, 9000);
  assert.equal(next.best_pct, prev.best_pct);
  assert.equal(next.min_purchase_ars, prev.min_purchase_ars);
  assert.equal(next.label, prev.label);
  assert.match(r.stdout, /sección promos sigue con ejemplos/);
  assert.equal(cli("promo-card", "dia", "--pct", "150").code, 1);
  assert.equal(cli("promo-card", "jumbo_inexistente", "--pct", "10").code, 1);
});

test("onboarding set parcial no confirma datos de la plantilla", () => {
  const r = cli("onboarding", "set", "ubicacion", "--ciudad", "Rosario");
  assert.equal(r.code, 0, r.stderr);
  let mp = readMp();
  assert.equal(mp.onboarding.sections.ubicacion.status, "pending");
  assert.equal(mp.location.city, "Rosario");
  assert.equal(mp.location.postal_code, null);
  assert.match(r.stdout, /código postal/);

  const r2 = cli("onboarding", "set", "ubicacion", "--cp", "2000", "--provincia", "Santa Fe");
  assert.equal(r2.code, 0, r2.stderr);
  mp = readMp();
  assert.equal(mp.onboarding.sections.ubicacion.status, "confirmed");
  assert.equal(mp.location.postal_code, "2000");

  const r3 = cli("onboarding", "set", "medios_pago", "--agregar", "Galicia Visa Crédito");
  assert.equal(r3.code, 0, r3.stderr);
  assert.deepEqual(readMp().owned_payment_methods.map((m) => m.id), ["galicia"]);
});

test("medios_pago.json con JSON inválido nunca se sobrescribe", () => {
  const p = tmpFile("context", "medios_pago.json");
  // Coma final antes de la llave de cierre: el típico error de edición a mano.
  const orig = fs.readFileSync(p, "utf8").trimEnd();
  const malformed = orig.slice(0, orig.lastIndexOf("}")).trimEnd() + ",\n}\n";
  fs.writeFileSync(p, malformed);
  assert.throws(() => JSON.parse(malformed));

  const hook = cli("onboarding", "--hook");
  assert.equal(hook.code, 0, hook.stderr);
  assert.match(hook.stdout, /JSON inválido/);
  assert.equal(fs.readFileSync(p, "utf8"), malformed);

  const learn = cli("learn", "zz", "7790000000001");
  assert.equal(learn.code, 0, learn.stderr);
  assert.equal(fs.readFileSync(p, "utf8"), malformed);

  const dias = cli("dias");
  assert.equal(dias.code, 1);
  assert.match(dias.stderr, /^❌ .*JSON inválido/);
  assert.doesNotMatch(dias.stderr, /\n\s+at /);
  assert.equal(fs.readFileSync(p, "utf8"), malformed);
});

test("catálogo con JSON inválido no se pisa en learn", () => {
  const p = tmpFile("context", "catalogo_canonico.json");
  const malformed = fs.readFileSync(p, "utf8").replace(/\}\s*$/, "},\n");
  fs.writeFileSync(p, malformed);
  const r = cli("learn", "zz2", "7790000000002");
  assert.equal(r.code, 1);
  assert.match(r.stderr, /catalogo_canonico\.json tiene JSON inválido/);
  assert.equal(fs.readFileSync(p, "utf8"), malformed);
});
