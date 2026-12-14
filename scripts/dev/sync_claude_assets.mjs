#!/usr/bin/env node
// Sincronizador Dual-Runtime (.agents/ -> .claude/) en Node.js.
// Mantiene .agents/ como única fuente de verdad (Single Source of Truth) para Antigravity
// y genera automáticamente .claude/agents/ y .claude/skills/ para Claude Code.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BASE_DIR = path.resolve(__dirname, "../..");
const AGENTS_DIR = path.join(BASE_DIR, ".agents");
const CLAUDE_DIR = path.join(BASE_DIR, ".claude");

// Modelos de Antigravity -> alias de Claude Code. `inherit` usa el modelo de la sesión principal.
const MODEL_MAP = {
  inherit: "inherit",
  pro: "opus",
  flash: "haiku",
  flash_lite: "haiku",
};
const CLAUDE_MODELS = new Set(["inherit", "sonnet", "opus", "haiku"]);

// Herramientas de Antigravity -> herramientas nativas de Claude Code.
const TOOL_MAP = {
  view_file: "Read",
  grep_search: "Grep",
  list_dir: "Glob",
  find_by_name: "Glob",
  run_command: "Bash",
  replace_file_content: "Edit",
  multi_replace_file_content: "Edit",
  write_to_file: "Write",
};
const CLAUDE_TOOLS = new Set(["Read", "Grep", "Glob", "Bash", "Edit", "Write"]);
const DEFAULT_TOOLS = ["Read", "Grep", "Glob"];

const toLF = (s) => String(s).replace(/\r\n/g, "\n");

function unquote(v) {
  const s = String(v).trim();
  if (s.length >= 2 && s.startsWith('"') && s.endsWith('"')) {
    try {
      return JSON.parse(s);
    } catch {
      return s.slice(1, -1);
    }
  }
  if (s.length >= 2 && s.startsWith("'") && s.endsWith("'")) return s.slice(1, -1).replace(/''/g, "'");
  return s;
}

/** Parsea un frontmatter YAML simple (escalares y listas `- item`). Devuelve [meta, body]. */
export function parseFrontmatter(text) {
  text = toLF(text);
  if (!text.startsWith("---\n")) return [{}, text];
  const parts = text.split("\n---\n");
  if (parts.length < 2) return [{}, text];
  const rawFm = parts[0].slice(4);
  const body = parts.slice(1).join("\n---\n");
  const meta = {};
  let listKey = null;
  for (const line of rawFm.split("\n")) {
    const item = line.match(/^\s*-\s+(.+)$/);
    if (listKey && item) {
      meta[listKey].push(unquote(item[1]));
      continue;
    }
    listKey = null;
    const idx = line.indexOf(":");
    if (idx === -1 || /^\s/.test(line)) continue;
    const k = line.slice(0, idx).trim();
    const v = line.slice(idx + 1).trim();
    if (!k) continue;
    if (v === "") {
      meta[k] = [];
      listKey = k;
    } else {
      meta[k] = unquote(v);
    }
  }
  return [meta, body];
}

/** Traduce la lista de herramientas de .agents (string con comas o array) a nombres de Claude Code. */
function mapTools(rawTools, meta = {}) {
  let list;
  if (Array.isArray(rawTools)) list = rawTools;
  else if (typeof rawTools === "string" && rawTools.trim()) list = rawTools.split(",");
  else list = [];

  const out = [];
  for (const t of list.map((x) => String(x).trim()).filter(Boolean)) {
    const mapped = CLAUDE_TOOLS.has(t) ? t : TOOL_MAP[t];
    if (!mapped) {
      console.warn(`[WARN] Herramienta desconocida '${t}' en el agente '${meta.name || "?"}': se omite.`);
      continue;
    }
    if (!out.includes(mapped)) out.push(mapped);
  }
  const policy = String(meta.commandExecutionPolicy || "").trim().toLowerCase();
  const filtered = policy === "off" ? out.filter((t) => t !== "Bash") : out;
  return filtered.length > 0 ? filtered : [...DEFAULT_TOOLS];
}

/** Escalar YAML seguro: se cita con comillas dobles si contiene caracteres conflictivos. */
function yamlScalar(v) {
  const s = String(v ?? "");
  if (s === "" || /: | #|^[\s'"`&*!|>%@{}\[\],?#-]|\s$|\n/.test(s)) return JSON.stringify(s);
  return s;
}

export function buildClaudeAgentMd(meta, body) {
  const name = meta.name || "agent";
  const desc = meta.description || "";
  const rawModel = String(meta.model || "inherit").trim();
  const claudeModel = MODEL_MAP[rawModel] || (CLAUDE_MODELS.has(rawModel) ? rawModel : "inherit");
  const tools = mapTools(meta.tools, meta).join(", ");
  return `---\nname: ${name}\ndescription: ${yamlScalar(desc)}\nmodel: ${claudeModel}\ntools: ${tools}\n---\n${toLF(body)}`;
}

export function syncAgents(checkOnly = false) {
  const srcAgents = path.join(AGENTS_DIR, "agents");
  const dstAgents = path.join(CLAUDE_DIR, "agents");
  if (!fs.existsSync(srcAgents)) return true;
  if (!checkOnly) fs.mkdirSync(dstAgents, { recursive: true });

  let inSync = true;
  const entries = fs.readdirSync(srcAgents, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const srcFile = path.join(srcAgents, entry.name, "agent.md");
    if (!fs.existsSync(srcFile)) continue;

    const raw = fs.readFileSync(srcFile, "utf8");
    const [meta, body] = parseFrontmatter(raw);
    if (!meta.name) meta.name = entry.name;
    const expected = buildClaudeAgentMd(meta, body);
    const dstFile = path.join(dstAgents, `${meta.name}.md`);

    if (!fs.existsSync(dstFile) || toLF(fs.readFileSync(dstFile, "utf8")) !== expected) {
      inSync = false;
      if (!checkOnly) {
        fs.writeFileSync(dstFile, expected, "utf8");
        console.log(`[SYNC] ${path.relative(BASE_DIR, srcFile)} -> ${path.relative(BASE_DIR, dstFile)}`);
      } else {
        console.log(`[DRIFT] ${path.relative(BASE_DIR, dstFile)} está desactualizado respecto a ${path.relative(BASE_DIR, srcFile)}`);
      }
    }
  }
  return inSync;
}

/** Normaliza CRLF -> LF en archivos de texto (los binarios con bytes NUL se dejan intactos). */
function normalizeEol(buf) {
  if (buf.includes(0)) return buf;
  return Buffer.from(toLF(buf.toString("utf8")), "utf8");
}

export function syncSkills(checkOnly = false) {
  const srcSkills = path.join(AGENTS_DIR, "skills");
  const dstSkills = path.join(CLAUDE_DIR, "skills");
  if (!fs.existsSync(srcSkills)) return true;
  if (!checkOnly) fs.mkdirSync(dstSkills, { recursive: true });

  let inSync = true;

  function walkDir(currentDir) {
    const entries = fs.readdirSync(currentDir, { withFileTypes: true });
    for (const entry of entries) {
      const fullSrc = path.join(currentDir, entry.name);
      if (entry.isDirectory()) {
        walkDir(fullSrc);
      } else if (entry.isFile()) {
        const rel = path.relative(srcSkills, fullSrc);
        const fullDst = path.join(dstSkills, rel);
        const srcBuf = normalizeEol(fs.readFileSync(fullSrc));
        if (!fs.existsSync(fullDst) || !normalizeEol(fs.readFileSync(fullDst)).equals(srcBuf)) {
          inSync = false;
          if (!checkOnly) {
            fs.mkdirSync(path.dirname(fullDst), { recursive: true });
            fs.writeFileSync(fullDst, srcBuf);
            console.log(`[SYNC] ${path.relative(BASE_DIR, fullSrc)} -> ${path.relative(BASE_DIR, fullDst)}`);
          } else {
            console.log(`[DRIFT] ${path.relative(BASE_DIR, fullDst)} difiere de ${path.relative(BASE_DIR, fullSrc)}`);
          }
        }
      }
    }
  }

  walkDir(srcSkills);
  return inSync;
}

function isEntryPoint() {
  try {
    return Boolean(process.argv[1]) && import.meta.url === pathToFileURL(fs.realpathSync(path.resolve(process.argv[1]))).href;
  } catch {
    return false;
  }
}

if (isEntryPoint()) {
  const checkOnly = process.argv.includes("--check");
  const ok1 = syncAgents(checkOnly);
  const ok2 = syncSkills(checkOnly);
  if (checkOnly && !(ok1 && ok2)) {
    process.exit(1);
  }
}
