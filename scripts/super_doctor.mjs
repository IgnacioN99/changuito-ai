#!/usr/bin/env node
/**
 * Pre-Flight Doctor para Changuito AI en Node.js.
 * Verifica:
 * 1. Sincronización .agents/ <-> .claude/
 * 2. Integridad de context/catalogo_canonico.json y context/preferencias.md
 * 3. Integridad de logs/shopping_insights.jsonl
 * 4. Configuración de medios de pago en context/medios_pago.json (Modo Sin Login)
 * 5. Conectividad HTTP JSON en vivo a los 5 supermercados (Coto, Carrefour, Día, MásOnline, Disco)
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { syncAgents, syncSkills } from "./dev/sync_claude_assets.mjs";
import { SEARCHABLE_STORES, STORE_NAMES, ensureBootstrapContext, searchSingleStore } from "./super_cli.mjs";
import { activeLessons, readRawRecords } from "./utils/lessons.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BASE_DIR = path.resolve(__dirname, "..");

async function main() {
  ensureBootstrapContext();
  console.log("=== 🩺 SUPER DOCTOR (Node.js): Diagnóstico Pre-Flight ===\n");
  let errors = 0;

  // 1. Check Dual-Runtime Sync
  const syncOk = syncAgents(true) && syncSkills(true);
  if (syncOk) {
    console.log("✅ [1/5] Sincronización Dual-Runtime (.agents/ <-> .claude/): OK");
  } else {
    console.log("⚠️ [1/5] Drift detectado entre .agents/ y .claude/. Ejecutá: node scripts/dev/sync_claude_assets.mjs");
    errors += 1;
  }

  // 2. Check Context & Canonical Catalog
  const catPath = path.join(BASE_DIR, "context", "catalogo_canonico.json");
  const prefPath = path.join(BASE_DIR, "context", "preferencias.md");
  if (fs.existsSync(catPath) && fs.existsSync(prefPath)) {
    const cat = JSON.parse(fs.readFileSync(catPath, "utf8"));
    const items = cat.items || {};
    const withEan = Object.values(items).filter((v) => v.ean).length;
    console.log(`✅ [2/5] Contexto y Catálogo Canónico: ${Object.keys(items).length} productos (${withEan} con EAN-13 verificado)`);
  } else {
    console.log("❌ [2/5] Faltan archivos en context/");
    errors += 1;
  }

  // 3. Check Ledgers Append-Only
  const rawIns = readRawRecords();
  const actIns = activeLessons(rawIns);
  console.log(`✅ [3/5] Ledger de Memoria (shopping_insights.jsonl): ${actIns.length} lecciones activas (${rawIns.length} eventos totales)`);

  // 4. Check Medios de Pago (context/medios_pago.json)
  const mpPath = path.join(BASE_DIR, "context", "medios_pago.json");
  if (fs.existsSync(mpPath)) {
    const mpData = JSON.parse(fs.readFileSync(mpPath, "utf8"));
    const nMethods = (mpData.owned_payment_methods || []).length;
    const nMemb = (mpData.owned_memberships || []).length;
    console.log(`✅ [4/5] Medios de Pago y Membresías: ${nMethods} medios de pago y ${nMemb} membresías activas (Modo Sin Login)`);
  } else {
    console.log("⚠️ [4/5] Archivo context/medios_pago.json no encontrado");
  }

  // 5. Check Conectividad en Vivo a los 5 Supermercados + Mayorista Vital
  console.log("\n🌐 [5/5] Probando conectores de catálogo en tiempo real (EAN 7790742363107)...");
  for (const st of SEARCHABLE_STORES) {
    const t0 = performance.now();
    const r = await searchSingleStore(st, { ean: "7790742363107", limit: 1 });
    const dtMs = Math.round(performance.now() - t0);
    if (r.length > 0 && !r[0].error) {
      const p = r[0];
      console.log(
        `   ✅ ${STORE_NAMES[st].padEnd(14)} | ${String(dtMs).padStart(4)} ms | $${p.price.toLocaleString("en-US", { minimumFractionDigits: 2 })} | ${p.name.slice(0, 45)}`
      );
    } else {
      const errMsg = r[0]?.error || "Sin respuesta";
      console.log(`   ❌ ${STORE_NAMES[st].padEnd(14)} | ${String(dtMs).padStart(4)} ms | ERROR: ${errMsg}`);
      errors += 1;
    }
  }

  console.log(
    "\n" + (errors === 0 ? "🎉 Todos los chequeos pasaron correctamente." : `⚠️ Diagnóstico finalizado con ${errors} advertencias/errores.`)
  );
  process.exit(errors === 0 ? 0 : 1);
}

main();
