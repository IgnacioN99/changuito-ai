#!/usr/bin/env node
/**
 * Pre-Flight Doctor para Changuito AI en Node.js.
 * Verifica:
 * 0. Versión de Node.js (>= 20)
 * 1. Sincronización .agents/ <-> .claude/
 * 2. Integridad de context/catalogo_canonico.json y context/preferencias.md
 * 3. Integridad de logs/shopping_insights.jsonl
 * 4. Configuración de medios de pago en context/medios_pago.json (Modo Sin Login)
 * 5. Conectividad HTTP JSON en vivo a los 5 súpers + mayorista Vital (se omite con --offline)
 *
 * Es de solo lectura: no crea ni modifica archivos del perfil (para inicializarlos: npm run setup).
 *
 * Flags:
 *   --offline  Omite el paso 5 (sin red; apto para CI).
 *   --strict   Las fallas de conectividad de los súpers cuentan como errores (por defecto son advertencias).
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { syncAgents, syncSkills } from "./dev/sync_claude_assets.mjs";
import { SEARCHABLE_STORES, STORE_NAMES, searchSingleStore } from "./super_cli.mjs";
import { ensureOnboardingState, onboardingStatus } from "./utils/onboarding.mjs";
import { INSIGHTS_EXAMPLE_PATH, INSIGHTS_PATH, activeLessons, readRawRecords } from "./utils/lessons.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BASE_DIR = path.resolve(__dirname, "..");

const args = process.argv.slice(2);
const OFFLINE = args.includes("--offline");
const STRICT = args.includes("--strict");

/** Lee y parsea un JSON; devuelve { data } o { error } sin lanzar. */
function readJson(p) {
  try {
    return { data: JSON.parse(fs.readFileSync(p, "utf8")) };
  } catch (err) {
    return { error: err };
  }
}

async function main() {
  console.log("=== 🩺 SUPER DOCTOR (Node.js): Diagnóstico Pre-Flight ===\n");
  let errors = 0;
  let warnings = 0;
  const rel = (p) => path.relative(BASE_DIR, p);

  // 0. Node.js version
  const nodeMajor = parseInt(String(process.versions.node).split(".")[0], 10);
  if (nodeMajor >= 20) {
    console.log(`✅ [0/5] Node.js v${process.versions.node} (requiere >= 20)`);
  } else {
    console.log(`❌ [0/5] Node.js v${process.versions.node}: Changuito AI requiere >= 20. Instalá la LTS desde https://nodejs.org`);
    errors += 1;
  }

  // 1. Check Dual-Runtime Sync
  let syncOk = false;
  try {
    syncOk = syncAgents(true) && syncSkills(true);
  } catch (err) {
    console.log(`❌ [1/5] No pude verificar .agents/ <-> .claude/: ${err.message || err}`);
  }
  if (syncOk) {
    console.log("✅ [1/5] Sincronización Dual-Runtime (.agents/ <-> .claude/): OK");
  } else {
    console.log("❌ [1/5] Drift detectado entre .agents/ y .claude/. Ejecutá: node scripts/dev/sync_claude_assets.mjs");
    errors += 1;
  }

  // 2. Check Context & Canonical Catalog
  const catPath = path.join(BASE_DIR, "context", "catalogo_canonico.json");
  const prefPath = path.join(BASE_DIR, "context", "preferencias.md");
  if (!fs.existsSync(catPath)) {
    console.log(`❌ [2/5] Falta ${rel(catPath)} (es parte del repo: restauralo con git)`);
    errors += 1;
  } else {
    const { data: cat, error } = readJson(catPath);
    if (error) {
      console.log(`❌ JSON inválido en ${rel(catPath)}: ${error.message}`);
      errors += 1;
    } else {
      const items = cat?.items || {};
      const withEan = Object.values(items).filter((v) => v && v.ean).length;
      console.log(`✅ [2/5] Contexto y Catálogo Canónico: ${Object.keys(items).length} productos (${withEan} con EAN-13 verificado)`);
      const leaked = Object.values(items).filter((v) => v && ("tier_policy" in v || "preferred_brands" in v)).length;
      if (leaked > 0) {
        console.log(`   ⚠️ ${leaked} productos del catálogo compartido tienen marcas/políticas personales → node scripts/super_cli.mjs migrate-catalog`);
        warnings += 1;
      }
    }
  }
  const personalCatPath = path.join(BASE_DIR, "context", "catalogo_personal.json");
  if (fs.existsSync(personalCatPath)) {
    const { data: pcat, error } = readJson(personalCatPath);
    if (error) {
      console.log(`❌ JSON inválido en ${rel(personalCatPath)}: ${error.message}`);
      errors += 1;
    } else {
      const rules = Object.values(pcat?.items || {}).filter((v) => v && v.tier_policy).length;
      console.log(`   ✅ Catálogo personal: ${Object.keys(pcat?.items || {}).length} productos con datos propios (${rules} con criterio de marca)`);
    }
  } else {
    console.log("   ▫️ Catálogo personal: todavía sin preferencias propias (se crea con 'prefer' / 'learn')");
  }
  if (!fs.existsSync(prefPath)) {
    console.log(`   ⚠️ Falta ${rel(prefPath)} → npm run setup`);
    warnings += 1;
  }
  const profilesPath = path.join(BASE_DIR, "logs", "consumption_profiles.json");
  if (fs.existsSync(profilesPath)) {
    const { error } = readJson(profilesPath);
    if (error) {
      console.log(`❌ JSON inválido en ${rel(profilesPath)}: ${error.message}`);
      errors += 1;
    }
  }

  // 3. Check Ledgers Append-Only (sin sembrar el ledger si todavía no existe)
  try {
    if (fs.existsSync(INSIGHTS_PATH)) {
      const rawIns = readRawRecords(INSIGHTS_PATH);
      const actIns = activeLessons(rawIns);
      console.log(`✅ [3/5] Ledger de Memoria (shopping_insights.jsonl): ${actIns.length} lecciones activas (${rawIns.length} eventos totales)`);
    } else {
      const rawEx = fs.existsSync(INSIGHTS_EXAMPLE_PATH) ? readRawRecords(INSIGHTS_EXAMPLE_PATH) : [];
      console.log(`⚠️ [3/5] Todavía no existe logs/shopping_insights.jsonl (plantilla con ${rawEx.length} lecciones) → npm run setup`);
      warnings += 1;
    }
  } catch (err) {
    console.log(`❌ [3/5] No pude leer el ledger de lecciones: ${err.message || err}`);
    errors += 1;
  }

  // 4. Check Medios de Pago (context/medios_pago.json) — solo lectura
  const mpPath = path.join(BASE_DIR, "context", "medios_pago.json");
  if (!fs.existsSync(mpPath)) {
    console.log("⚠️ [4/5] Falta context/medios_pago.json → npm run setup");
    warnings += 1;
  } else {
    const { data: mpData, error } = readJson(mpPath);
    if (error) {
      console.log(`❌ JSON inválido en ${rel(mpPath)}: ${error.message}`);
      errors += 1;
    } else {
      const nMethods = (mpData?.owned_payment_methods || []).length;
      const nMemb = (mpData?.owned_memberships || []).length;
      console.log(`✅ [4/5] Medios de Pago y Membresías: ${nMethods} medios de pago y ${nMemb} membresías activas (Modo Sin Login)`);
      // Estado del onboarding calculado en memoria (sin persistir migraciones). Perfil incompleto = advertencia.
      try {
        const mpCopy = structuredClone(mpData || {});
        ensureOnboardingState(mpCopy);
        const ob = onboardingStatus(mpCopy);
        if (ob.complete) {
          console.log(`   ✅ Perfil del usuario (onboarding): ${ob.progress} secciones confirmadas`);
        } else {
          console.log(`   ⚠️ Perfil del usuario (onboarding): ${ob.progress} confirmadas. Pendientes: ${ob.pending.join(", ")} → node scripts/super_cli.mjs onboarding --next`);
        }
      } catch (err) {
        console.log(`   ⚠️ No pude calcular el estado del onboarding: ${err.message || err}`);
        warnings += 1;
      }
    }
  }

  // 5. Check Conectividad en Vivo a los 5 súpers + mayorista Vital
  if (OFFLINE) {
    console.log("\n⏭️  [5/5] Conectividad en vivo (5 súpers + mayorista Vital): omitida (--offline)");
  } else {
    console.log("\n🌐 [5/5] Probando conectores en tiempo real de 5 súpers + mayorista Vital (EAN 7790742363107)...");
    for (const st of SEARCHABLE_STORES) {
      const t0 = performance.now();
      let r = [];
      try {
        r = await searchSingleStore(st, { ean: "7790742363107", limit: 1 });
      } catch (err) {
        r = [{ error: String(err.message || err) }];
      }
      const dtMs = Math.round(performance.now() - t0);
      const name = String(STORE_NAMES[st] || st).padEnd(14);
      if (r.length > 0 && !r[0].error) {
        const p = r[0];
        console.log(
          `   ✅ ${name} | ${String(dtMs).padStart(4)} ms | $${Number(p.price || 0).toLocaleString("en-US", { minimumFractionDigits: 2 })} | ${String(p.name || "").slice(0, 45)}`
        );
      } else {
        const errMsg = r[0]?.error || "Sin respuesta";
        console.log(`   ${STRICT ? "❌" : "⚠️"} ${name} | ${String(dtMs).padStart(4)} ms | ERROR: ${errMsg}`);
        if (STRICT) errors += 1;
        else warnings += 1;
      }
    }
  }

  console.log(
    "\n" +
      (errors === 0
        ? warnings === 0
          ? "🎉 Todos los chequeos pasaron correctamente."
          : `✅ Sin errores (${warnings} advertencias).`
        : `❌ Diagnóstico finalizado con ${errors} errores y ${warnings} advertencias.`)
  );
  process.exit(errors === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error("❌ " + (e.message || e));
  process.exit(1);
});
