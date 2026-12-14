// Tests puros (sin escritura a disco) del sincronizador .agents/ -> .claude/.
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseFrontmatter, buildClaudeAgentMd } from "../scripts/dev/sync_claude_assets.mjs";

const AGENT_LF = [
  "---",
  "name: auditor_demo",
  "description: Úsalo proactivamente después de cada compare: audita el carrito.",
  "tools:",
  "  - view_file",
  "  - grep_search",
  "  - run_command",
  "  - view_file",
  'commandExecutionPolicy: "off"',
  "model: inherit",
  "version: 1.0.0",
  "---",
  "",
  "Cuerpo del agente.",
  "",
].join("\n");

const AGENT_CRLF = AGENT_LF.replace(/\n/g, "\r\n");

function frontmatterBlocks(md) {
  return md.split("\n").filter((l) => l === "---").length;
}

function fmLine(md, key) {
  const line = md.split("\n").find((l) => l.startsWith(`${key}:`));
  return line ? line.slice(key.length + 1).trim() : undefined;
}

for (const [label, input] of [
  ["LF", AGENT_LF],
  ["CRLF", AGENT_CRLF],
]) {
  test(`parseFrontmatter lee listas YAML y quita comillas (${label})`, () => {
    const [meta, body] = parseFrontmatter(input);
    assert.equal(meta.name, "auditor_demo");
    assert.deepEqual(meta.tools, ["view_file", "grep_search", "run_command", "view_file"]);
    assert.equal(meta.commandExecutionPolicy, "off");
    assert.equal(meta.model, "inherit");
    assert.ok(!body.includes("\r"));
    assert.match(body, /Cuerpo del agente\./);
  });

  test(`buildClaudeAgentMd mapea tools, quita Bash y conserva inherit (${label})`, () => {
    const [meta, body] = parseFrontmatter(input);
    const md = buildClaudeAgentMd(meta, body);
    assert.ok(!md.includes("\r"));
    assert.equal(frontmatterBlocks(md), 2, "un único bloque de frontmatter");
    assert.equal(fmLine(md, "tools"), "Read, Grep");
    assert.doesNotMatch(md, /tools:.*Bash/);
    assert.equal(fmLine(md, "model"), "inherit");
    // La descripción contiene ": " y debe quedar citada para ser YAML válido.
    assert.equal(fmLine(md, "description"), JSON.stringify(meta.description));
  });
}

test("tools como string con comas y nombres nativos de Claude", () => {
  const md = buildClaudeAgentMd({ name: "x", tools: "Bash, view_file, Read, replace_file_content" }, "body\n");
  assert.equal(fmLine(md, "tools"), "Bash, Read, Edit");
  assert.equal(fmLine(md, "model"), "inherit");
});

test("lista vacía o desconocida cae en Read, Grep, Glob", () => {
  const origWarn = console.warn;
  console.warn = () => {};
  try {
    const md = buildClaudeAgentMd({ name: "x", tools: ["herramienta_inexistente"] }, "body\n");
    assert.equal(fmLine(md, "tools"), "Read, Grep, Glob");
    const md2 = buildClaudeAgentMd({ name: "y", tools: ["run_command"], commandExecutionPolicy: "off" }, "body\n");
    assert.equal(fmLine(md2, "tools"), "Read, Grep, Glob");
  } finally {
    console.warn = origWarn;
  }
});

test("model pro -> opus", () => {
  const md = buildClaudeAgentMd({ name: "x", model: "pro" }, "body\n");
  assert.equal(fmLine(md, "model"), "opus");
});
