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
let TMP_BASE = "";
const TMP_ROOT = fs.realpathSync.native(os.tmpdir());

// Copia recursiva con mkdirSync/copyFileSync. No usamos fs.cpSync: en Windows con Node 22.23 (implementación
// en C++) copia a otra ruta cuando el destino tiene caracteres no-ASCII como "ñ".
function copyDir(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const from = path.join(src, entry.name);
    const to = path.join(dst, entry.name);
    if (entry.isDirectory()) copyDir(from, to);
    else if (entry.isFile()) fs.copyFileSync(from, to);
  }
}

function copyIntoTmp() {
  // Carpeta única con prefijo ASCII y la parte con espacios + "ñ" creada con mkdirSync (evita depender de
  // mkdtemp/cpSync con rutas no-ASCII en Windows). realpath.native expande nombres 8.3 (C:\Users\RUNNER~1).
  // Seguimos probando espacios + "ñ", que es lo que importa.
  TMP_BASE = fs.mkdtempSync(path.join(TMP_ROOT, "changuito-test-"));
  TMP = path.join(TMP_BASE, "con espacio ñ");
  fs.mkdirSync(TMP);
  copyDir(path.join(ROOT, "scripts"), path.join(TMP, "scripts"));
  copyDir(path.join(ROOT, "web"), path.join(TMP, "web"));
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
  // Falla temprano y claro si la copia no quedó donde creemos (diagnóstico de rutas en Windows).
  assert.ok(fs.existsSync(path.join(TMP, "scripts", "super_cli.mjs")), `la copia temporal no está en ${TMP}`);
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
  if (TMP_BASE && TMP_BASE.startsWith(TMP_ROOT) && path.resolve(TMP_BASE) !== path.resolve(ROOT)) {
    fs.rmSync(TMP_BASE, { recursive: true, force: true });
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

// ── Catálogo compartido (versionado) vs personal (ignorado por Git) ──
function resetCatalogs() {
  // El test anterior deja el catálogo corrupto a propósito: partimos de copias limpias.
  fs.copyFileSync(path.join(ROOT, "context", "catalogo_canonico.json"), tmpFile("context", "catalogo_canonico.json"));
  fs.rmSync(tmpFile("context", "catalogo_personal.json"), { force: true });
}

test("prefer y learn escriben en catalogo_personal.json y nunca en el catálogo compartido", () => {
  resetCatalogs();
  const sharedBefore = fs.readFileSync(tmpFile("context", "catalogo_canonico.json"), "utf8");
  const key = Object.keys(JSON.parse(sharedBefore).items)[0];
  let r = cli("prefer", key, "--policy", "price_first", "--preferred", "MarcaTest");
  assert.equal(r.code, 0, r.stderr);
  r = cli("learn", "zz_overlay_test", "7790000000017", "--name", "Producto Overlay");
  assert.equal(r.code, 0, r.stderr);
  assert.equal(fs.readFileSync(tmpFile("context", "catalogo_canonico.json"), "utf8"), sharedBefore);
  const personal = JSON.parse(fs.readFileSync(tmpFile("context", "catalogo_personal.json"), "utf8"));
  assert.equal(personal.items[key].tier_policy, "price_first");
  assert.deepEqual(personal.items[key].preferred_brands, ["MarcaTest"]);
  assert.equal(personal.items[key].ean, undefined, "solo guarda los campos que difieren del compartido");
  assert.equal(personal.items.zz_overlay_test.ean, "7790000000017");
});

test("learn --shared aporta al catálogo compartido sin campos personales", () => {
  const r = cli("learn", "zz_shared_test", "7790000000024", "--name", "Compartido", "--shared", "--brands", "X");
  assert.equal(r.code, 0, r.stderr);
  const shared = JSON.parse(fs.readFileSync(tmpFile("context", "catalogo_canonico.json"), "utf8"));
  assert.equal(shared.items.zz_shared_test.ean, "7790000000024");
  for (const f of ["tier_policy", "preferred_brands", "acceptable_brands", "decision_notes"]) {
    assert.equal(f in shared.items.zz_shared_test, false, f);
  }
});

test("migrate-catalog --strip-shared mueve marcas/políticas al overlay sin cambiar el catálogo efectivo", async () => {
  resetCatalogs();
  const sharedPath = tmpFile("context", "catalogo_canonico.json");
  const shared = JSON.parse(fs.readFileSync(sharedPath, "utf8"));
  shared.items.zz_legacy = { canonical_name: "Legacy", ean: "7790000000031", tier_policy: "strict", preferred_brands: ["Vieja"], decision_notes: "nota" };
  fs.writeFileSync(sharedPath, JSON.stringify(shared, null, 2));
  const r = cli("migrate-catalog", "--strip-shared");
  assert.equal(r.code, 0, r.stderr);
  const after = JSON.parse(fs.readFileSync(sharedPath, "utf8"));
  assert.deepEqual(after.items.zz_legacy, { canonical_name: "Legacy", ean: "7790000000031" });
  const personal = JSON.parse(fs.readFileSync(tmpFile("context", "catalogo_personal.json"), "utf8"));
  assert.equal(personal.items.zz_legacy.tier_policy, "strict");
  assert.deepEqual(personal.items.zz_legacy.preferred_brands, ["Vieja"]);
});

test("panel web: POST /api/onboarding guarda la sección con la misma lógica que el CLI", async () => {
  // Otro test deja el perfil corrupto a propósito: partimos de la plantilla.
  fs.copyFileSync(tmpFile("context", "medios_pago.example.json"), tmpFile("context", "medios_pago.json"));
  const { pathToFileURL } = await import("node:url");
  const http = await import("node:http");
  // Importa el servidor de la COPIA temporal: BASE_DIR apunta a TMP, nunca al perfil real.
  const mod = await import(pathToFileURL(tmpFile("scripts", "web_server.mjs")).href);
  const server = http.createServer(mod.createWebHandler());
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const port = server.address().port;
  const post = (body) =>
    fetch(`http://127.0.0.1:${port}/api/onboarding`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }).then(async (r) => ({ status: r.status, json: await r.json() }));
  try {
    let r = await post({ section: "ubicacion", action: "set", data: { ciudad: "Mendoza", provincia: "Mendoza", cp: "5500" } });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(readMp().location.postal_code, "5500");
    assert.equal(readMp().onboarding.sections.ubicacion.status, "confirmed");
    assert.equal(readMp().onboarding.sections.ubicacion.source, "web");
    assert.ok(r.json.state.onboarding.sections.find((s) => s.id === "ubicacion").status === "confirmed");

    r = await post({ section: "dieta", action: "skip" });
    assert.equal(r.status, 200);
    assert.equal(readMp().onboarding.sections.dieta.status, "skipped");

    r = await post({ section: "hogar", action: "set", data: {} });
    assert.equal(r.status, 400, "sin datos no se confirma nada");
    assert.equal(readMp().onboarding.sections.hogar.status, "pending");
  } finally {
    await new Promise((r) => server.close(r));
  }
});
