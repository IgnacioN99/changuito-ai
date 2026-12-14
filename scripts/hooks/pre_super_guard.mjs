#!/usr/bin/env node
/**
 * Guard PreToolUse (Claude Code / Antigravity) en Node.js. Sale con código 2 para BLOQUEAR:
 * 1. Lectura, edición o búsqueda sobre archivos `.env` / `.env.*` (se permite `.env.example`), en cualquier ruta,
 *    y cualquier comando de shell que mencione `.env` como archivo.
 * 2. Borrado o truncado (rm, unlink, shred, truncate, git rm sin --cached, git clean -x/-X, find -delete,
 *    redirección `>`) de la memoria del usuario DENTRO de este repo: context/medios_pago.json,
 *    context/preferencias.md, context/lista_actual.md, context/catalogo_canonico.json, context/catalogo_personal.json, logs/*.json(l)
 *    y los directorios context/ y logs/ completos. Los clones de prueba fuera del repo no se tocan.
 * 3. Sobrescritura con la herramienta Write de context/medios_pago.json, context/preferencias.md o logs/*.jsonl
 *    (salvo *.example.jsonl) dentro del repo: esos archivos se modifican solo vía `node scripts/super_cli.mjs`.
 * Fail-closed: si stdin trae algo que no es JSON válido (o el guard falla), bloquea. stdin vacío -> permite.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const IS_WIN = process.platform === "win32";

function block(msg) {
  process.stderr.write(`BLOCKED [pre_super_guard]: ${msg}\n`);
  process.exit(2);
}

/** Pasa barras invertidas a separador POSIX fuera de Windows (en Windows path ya acepta ambas). */
function toNative(p) {
  const s = String(p || "");
  return IS_WIN ? s : s.replace(/\\/g, "/");
}

/** Ruta relativa al repo (con "/") si `abs` está dentro de REPO_ROOT; si no, null. */
function repoRel(abs) {
  let rel = path.relative(REPO_ROOT, abs);
  if (IS_WIN && /^[a-z]:/i.test(rel)) return null;
  if (rel.startsWith("..") || path.isAbsolute(rel)) return null;
  rel = rel.split(path.sep).join("/");
  return rel;
}

function resolveFrom(cwd, p) {
  return path.resolve(toNative(cwd), toNative(p));
}

// ---------- Reglas ----------
const ENV_FILE_RE = /(^|[\\/])\.env(\.(?!example$)[\w.-]+)?$/i;
const ENV_CMD_RE = /(^|[\s'"=\/\\:<>(`])\.env(?!\.example\b)(\.[\w.-]+)?(?=$|[\s'"\/\\;|&)<>`,])/i;

const FILE_TOOLS = new Set([
  "Read",
  "View",
  "view_file",
  "Edit",
  "MultiEdit",
  "Write",
  "Grep",
  "Glob",
  "NotebookEdit",
  "grep_search",
  "replace_file_content",
  "multi_replace_file_content",
  "write_to_file",
]);
const SHELL_TOOLS = new Set(["Bash", "run_command"]);
const WRITE_TOOLS = new Set(["Write", "write_to_file"]);

/** ¿La ruta relativa al repo es memoria protegida contra borrado? */
function isProtectedRel(rel) {
  if (rel === null) return false;
  if (rel === "" || rel === "." || rel === "*") return true; // el repo entero
  if (/^(context|logs)\/?$/.test(rel)) return true; // directorio completo
  if (/^(context|logs)\/[^/]*[*?[]/.test(rel)) return true; // glob dentro de context/ o logs/
  if (/^context\/(medios_pago\.json|preferencias\.md|lista_actual\.md|catalogo_canonico\.json|catalogo_personal\.json)$/.test(rel)) return true;
  if (/^logs\/.+\.jsonl?$/.test(rel)) return true;
  return false;
}

/** ¿La ruta relativa al repo no puede sobrescribirse con Write? */
function isWriteProtectedRel(rel) {
  if (rel === null) return false;
  if (/^context\/(medios_pago\.json|preferencias\.md)$/.test(rel)) return true;
  return /^logs\/.+\.jsonl$/.test(rel) && !/\.example\.jsonl$/.test(rel);
}

const PROTECTED_SUFFIX_RE = /(^|\/)(context\/(medios_pago\.json|preferencias\.md|lista_actual\.md|catalogo_canonico\.json|catalogo_personal\.json)|logs\/\S*\.jsonl?|context\/?|logs\/?)$/;

function tokenize(segment) {
  const out = [];
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let m;
  while ((m = re.exec(segment))) out.push(m[1] ?? m[2] ?? m[3]);
  return out;
}

/** Revisa un comando de shell en busca de borrados de memoria dentro del repo. */
function checkDeletion(cmdStr, startCwd) {
  let cwd = startCwd;
  const vars = {};
  // Sustituye $NAME / ${NAME} definidos antes en el mismo comando; las variables desconocidas quedan como están.
  const expand = (s) => s.replace(/\$\{?([A-Za-z_]\w*)\}?/g, (m, name) => (name in vars ? vars[name] : m));
  for (const rawSeg of cmdStr.split(/[;&|\n]+/)) {
    const seg = expand(rawSeg.trim().replace(/^\(+/, ""));
    if (!seg) continue;
    const assign = seg.match(/^(?:export\s+)?([A-Za-z_]\w*)=(?:"([^"]*)"|'([^']*)'|(\S*))\s*$/);
    if (assign) {
      vars[assign[1]] = assign[2] ?? assign[3] ?? assign[4] ?? "";
      continue;
    }
    const toks = tokenize(seg);
    const words = toks[0] === "sudo" ? toks.slice(1) : toks;
    const verb = words[0] || "";

    // Seguimos los `cd` para resolver rutas relativas del resto del comando.
    if (verb === "cd" || verb === "pushd") {
      if (words[1] && !words[1].startsWith("-") && !words[1].startsWith("~") && !words[1].includes("$")) {
        cwd = resolveFrom(cwd, words[1]);
      }
      continue;
    }

    const args = words.slice(1).filter((t) => t && !t.startsWith("-"));
    const cwdInRepo = repoRel(resolveFrom(cwd, ".")) !== null;
    // Rutas con variables ($HOME/...) no se pueden resolver: si el cwd está en el repo y el sufijo es protegido, se bloquea.
    const isProtectedToken = (t) =>
      t.includes("$") ? cwdInRepo && PROTECTED_SUFFIX_RE.test(t) : isProtectedRel(repoRel(resolveFrom(cwd, t)));
    const anyProtected = (list) => list.some(isProtectedToken);

    let destructive = false;
    let targets = args;
    if (/^(rm|unlink|shred|truncate)$/.test(verb)) {
      destructive = true;
    } else if (verb === "git" && words[1] === "rm") {
      destructive = !words.includes("--cached");
      targets = words.slice(2).filter((t) => !t.startsWith("-"));
    } else if (verb === "git" && words[1] === "clean" && /\s-[a-zA-Z]*[xX]/.test(` ${words.slice(2).join(" ")}`)) {
      // git clean -x/-X borra archivos ignorados (todo el perfil local). Objetivo: rutas dadas o el cwd.
      const paths = words.slice(2).filter((t) => !t.startsWith("-"));
      const inRepo = paths.length
        ? paths.some((t) => repoRel(resolveFrom(cwd, t)) !== null)
        : repoRel(resolveFrom(cwd, ".")) !== null;
      if (inRepo) block("Prohibido 'git clean -x/-X' dentro del repo: borraría el perfil y los logs locales del usuario.");
      continue;
    } else if (verb === "find" && words.includes("-delete")) {
      destructive = true;
      targets = [];
      for (const t of words.slice(1)) {
        if (t.startsWith("-") || t === "!" || t === "(") break;
        targets.push(t);
      }
      if (targets.length === 0) targets = ["."];
    }
    if (destructive && anyProtected(targets)) {
      block("Prohibido eliminar o truncar los archivos de memoria/contexto del usuario (context/, logs/).");
    }

    // Redirección `>` (no `>>`) sobre un archivo protegido.
    const redir = /(^|[^>&0-9])\d?>\|?\s*("[^"]*"|'[^']*'|[^\s;&|<>]+)/g;
    let m;
    while ((m = redir.exec(seg))) {
      const target = m[2].replace(/^["']|["']$/g, "");
      if (isProtectedToken(target)) {
        block("Prohibido sobrescribir con '>' los archivos de memoria/contexto del usuario.");
      }
    }
  }
}

function main(raw) {
  let payload;
  try {
    payload = JSON.parse(raw);
  } catch {
    block("payload de PreToolUse inválido (no es JSON); se bloquea por seguridad.");
  }
  if (!payload || typeof payload !== "object") block("payload de PreToolUse inválido.");

  const toolName = String(payload.tool_name || payload.tool || "");
  const toolInput = (payload.tool_input || payload.input || {}) ?? {};
  const cmdStr = String(toolInput.command || toolInput.CommandLine || "");
  const cwd = String(payload.cwd || toolInput.Cwd || process.cwd());
  const filePaths = [toolInput.file_path, toolInput.path, toolInput.AbsolutePath, toolInput.notebook_path, toolInput.TargetFile]
    .filter((p) => typeof p === "string" && p)
    .map((p) => p.replace(/\\/g, "/"));

  // 1. .env vía herramientas de archivo (en cualquier ruta).
  if (FILE_TOOLS.has(toolName)) {
    if (filePaths.some((p) => ENV_FILE_RE.test(p))) {
      block("Prohibido leer, buscar o modificar directamente .env (las credenciales no pasan por el agente).");
    }
    const glob = String(toolInput.glob || "");
    if (glob && /(^|[\\/{,])\.env(?!\.example\b)/i.test(glob)) {
      block("Prohibido buscar dentro de .env.");
    }
  }

  // 3. Write sobre archivos de perfil/logs del repo.
  if (WRITE_TOOLS.has(toolName)) {
    for (const p of filePaths) {
      if (isWriteProtectedRel(repoRel(resolveFrom(cwd, p)))) {
        block(`Prohibido sobrescribir ${p} con Write: usá los comandos de node scripts/super_cli.mjs (onboarding, promo-card, purchase...).`);
      }
    }
  }

  // 1 + 2. Comandos de shell.
  if (SHELL_TOOLS.has(toolName) || cmdStr) {
    if (ENV_CMD_RE.test(cmdStr)) {
      block("Prohibido acceder a .env desde la terminal (usá .env.example como referencia).");
    }
    checkDeletion(cmdStr, cwd);
  }
}

let raw = "";
try {
  raw = fs.readFileSync(0, "utf8").trim();
} catch {
  raw = "";
}
if (!raw) process.exit(0);

try {
  main(raw);
} catch (err) {
  block(`error interno del guard (${err && err.message ? err.message : err}); se bloquea por seguridad.`);
}
process.exit(0);
