#!/usr/bin/env node
// Sincronizador Dual-Runtime (.agents/ -> .claude/) en Node.js.
// Mantiene .agents/ como única fuente de verdad (Single Source of Truth) para Antigravity
// y genera automáticamente .claude/agents/ y .claude/skills/ para Claude Code.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BASE_DIR = path.resolve(__dirname, "../..");
const AGENTS_DIR = path.join(BASE_DIR, ".agents");
const CLAUDE_DIR = path.join(BASE_DIR, ".claude");

const MODEL_MAP = {
  inherit: "sonnet",
  pro: "opus",
  flash: "haiku",
  flash_lite: "haiku",
};

function parseFrontmatter(text) {
  if (!text.startsWith("---\n")) return [{}, text];
  const parts = text.split("\n---\n");
  if (parts.length < 2) return [{}, text];
  const rawFm = parts[0].slice(4);
  const body = parts.slice(1).join("\n---\n");
  const meta = {};
  for (const line of rawFm.split(/\r?\n/)) {
    const idx = line.indexOf(":");
    if (idx !== -1) {
      const k = line.slice(0, idx).trim();
      const v = line.slice(idx + 1).trim();
      meta[k] = v;
    }
  }
  return [meta, body];
}

function buildClaudeAgentMd(meta, body) {
  const name = meta.name || "agent";
  const desc = meta.description || "";
  const rawModel = meta.model || "inherit";
  const claudeModel = MODEL_MAP[rawModel] || "sonnet";
  const tools = meta.tools || "Read, Grep, Glob, Bash";
  return `---\nname: ${name}\ndescription: ${desc}\nmodel: ${claudeModel}\ntools: ${tools}\n---\n${body}`;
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

    if (!fs.existsSync(dstFile) || fs.readFileSync(dstFile, "utf8") !== expected) {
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
        const srcBuf = fs.readFileSync(fullSrc);
        if (!fs.existsSync(fullDst) || !fs.readFileSync(fullDst).equals(srcBuf)) {
          inSync = false;
          if (!checkOnly) {
            fs.mkdirSync(path.dirname(fullDst), { recursive: true });
            fs.copyFileSync(fullSrc, fullDst);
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

if (import.meta.url === `file://${process.argv[1]}`) {
  const checkOnly = process.argv.includes("--check");
  const ok1 = syncAgents(checkOnly);
  const ok2 = syncSkills(checkOnly);
  if (checkOnly && !(ok1 && ok2)) {
    process.exit(1);
  }
}
