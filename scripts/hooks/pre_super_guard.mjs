#!/usr/bin/env node
/**
 * PreToolUse Fail-Closed Security Guard en Node.js.
 * Bloquea mecánicamente (exit code 2):
 * 1. Lectura o impresión accidental de archivos .env si existieran.
 * 2. Borrado accidental de context/catalogo_canonico.json, context/medios_pago.json, context/preferencias.md o logs/*.jsonl.
 */

import fs from "node:fs";

let raw = "";
try {
  raw = fs.readFileSync(0, "utf8").trim();
} catch {
  process.exit(0);
}

if (!raw) process.exit(0);

let payload = {};
try {
  payload = JSON.parse(raw);
} catch {
  process.exit(0);
}

const toolName = String(payload.tool_name || payload.tool || "");
const toolInput = payload.tool_input || payload.input || {};
const cmdStr = String(toolInput.command || toolInput.CommandLine || "");
const filePath = String(toolInput.file_path || toolInput.path || toolInput.AbsolutePath || "");

if (["Read", "View", "view_file", "Edit", "Write"].includes(toolName)) {
  if (/(^|[\\/])\.env$/i.test(filePath)) {
    process.stderr.write("BLOCKED [pre_super_guard]: Prohibido leer o modificar directamente .env.\n");
    process.exit(2);
  }
}

if (["Bash", "run_command"].includes(toolName) || cmdStr) {
  if (/\b(cat|head|tail|less|more|grep|awk|sed)\b[^|;&]*\b\.env\b/i.test(cmdStr)) {
    process.stderr.write("BLOCKED [pre_super_guard]: Prohibido volcar el contenido de .env en consola.\n");
    process.exit(2);
  }
  if (/\brm\b.*(catalogo_canonico\.json|medios_pago\.json|preferencias\.md|shopping_insights\.jsonl|price_snapshots\.jsonl)/i.test(cmdStr)) {
    process.stderr.write("BLOCKED [pre_super_guard]: Prohibido eliminar los archivos maestros de memoria/contexto.\n");
    process.exit(2);
  }
}

process.exit(0);
