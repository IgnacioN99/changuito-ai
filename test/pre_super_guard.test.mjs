// Tests table-driven del guard PreToolUse (offline, sin escribir archivos).
// Los literales de ".env" se arman por concatenación para que el propio guard no bloquee la edición de este archivo.
import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, "..");
const GUARD = path.join(REPO_ROOT, "scripts", "hooks", "pre_super_guard.mjs");
const ENV = "." + "env";
const OUTSIDE = path.resolve(REPO_ROOT, "..", "__guard_test_outside__");

const bash = (command, cwd = REPO_ROOT) => ({ tool_name: "Bash", tool_input: { command }, cwd });
const tool = (tool_name, tool_input, cwd = REPO_ROOT) => ({ tool_name, tool_input, cwd });

function runGuard(input) {
  const r = spawnSync(process.execPath, [GUARD], {
    input: typeof input === "string" ? input : JSON.stringify(input),
    encoding: "utf8",
  });
  return r.status;
}

const BLOCK = [
  ["cat .env", bash(`cat ${ENV}`)],
  ["cat ./.env", bash(`cat ./${ENV}`)],
  ["head -5 /x/.env", bash(`head -5 /x/${ENV}`)],
  ["grep PASS .env", bash(`grep PASS ${ENV}`)],
  ["cp .env /tmp/x", bash(`cp ${ENV} /tmp/x`)],
  ["node -e readFileSync('.env')", bash(`node -e "require('fs').readFileSync('${ENV}')"`)],
  ["cat .env.local", bash(`cat ${ENV}.local`)],
  ["Read .env", tool("Read", { file_path: path.join(REPO_ROOT, ENV) })],
  ["Read .env.local", tool("Read", { file_path: path.join(REPO_ROOT, `${ENV}.local`) })],
  ["Read .env fuera del repo", tool("Read", { file_path: path.join(OUTSIDE, ENV) })],
  ["Grep path .env", tool("Grep", { pattern: "PASS", path: path.join(REPO_ROOT, ENV) })],
  ["Edit .env", tool("Edit", { file_path: `${ENV}`, old_string: "a", new_string: "b" })],
  ["rm <REPO_ROOT>/logs/purchase_history.jsonl", bash(`rm ${path.join(REPO_ROOT, "logs", "purchase_history.jsonl")}`, OUTSIDE)],
  ["rm logs/purchase_history.jsonl (cwd repo)", bash("rm -f logs/purchase_history.jsonl")],
  ["rm -rf context", bash("rm -rf context")],
  ["rm logs/*.jsonl", bash("rm logs/*.jsonl")],
  ["sudo rm context/medios_pago.json", bash("sudo rm context/" + "medios_pago.json")],
  ["truncate -s 0 logs/shopping_insights.jsonl", bash("truncate -s 0 logs/shopping_insights.jsonl")],
  ["git clean -fdX (cwd repo)", bash("git clean -fdX")],
  ["git rm context/catalogo_canonico.json", bash("git rm context/catalogo_canonico.json")],
  ["find logs -delete", bash("find logs -name '*.jsonl' -delete")],
  ["> context/preferencias.md", bash("echo x > context/preferencias.md")],
  ["ls && rm logs/a.jsonl", bash("ls; rm logs/a.jsonl")],
  ["Write <REPO_ROOT>/context/medios_pago.json", tool("Write", { file_path: path.join(REPO_ROOT, "context", "medios_pago.json"), content: "{}" })],
  ["Write logs/purchase_history.jsonl", tool("Write", { file_path: path.join(REPO_ROOT, "logs", "purchase_history.jsonl"), content: "" })],
  ["S=<REPO_ROOT> && cd $S && rm logs/a.jsonl", bash(`S=${REPO_ROOT} && cd $S && rm logs/a.jsonl`, OUTSIDE)],
  ["rm $S/context/medios_pago.json con S=<REPO_ROOT>", bash(`S="${REPO_ROOT}"; rm "$S/context/` + `medios_pago.json"`, OUTSIDE)],
  ["rm $DESCONOCIDA/logs/a.jsonl (cwd repo)", bash("rm $DESCONOCIDA/logs/a.jsonl")],
  ["JSON inválido", "{esto no es json"],
];

const ALLOW = [
  ["cat .env.example", bash(`cat ${ENV}.example`)],
  ["cat foo.env", bash(`cat foo${ENV}`)],
  ["echo $NODE_ENV", bash("echo $NODE_ENV")],
  ["stdin vacío", ""],
  ["Read .env.example", tool("Read", { file_path: path.join(REPO_ROOT, `${ENV}.example`) })],
  ["git rm --cached context/catalogo_canonico.json", bash("git rm --cached context/catalogo_canonico.json")],
  ["rm /tmp/x/logs/a.jsonl (cwd /tmp/x)", bash("rm /tmp/x/logs/a.jsonl", "/tmp/x")],
  ["rm /tmp/x/logs/a.jsonl (cwd repo)", bash("rm /tmp/x/logs/a.jsonl")],
  ["cd /tmp/x && rm logs/a.jsonl (cwd repo)", bash("cd /tmp/x && rm logs/a.jsonl")],
  ["git clean -fdX fuera del repo", bash("git clean -fdX", OUTSIDE)],
  ["S=/tmp/x && cd $S && rm logs/a.jsonl (cwd repo)", bash("S=/tmp/x && cd $S && rm logs/a.jsonl")],
  ["S=/tmp/x; rm ${S}/logs/a.jsonl (cwd repo)", bash("S=/tmp/x; rm ${S}/logs/a.jsonl")],
  ["export S=/tmp/x && rm -rf $S/context (cwd repo)", bash("export S=/tmp/x && rm -rf $S/context")],
  ["rm -rf node_modules", bash("rm -rf node_modules")],
  ["append >> logs", bash("echo x >> /tmp/x/logs/a.jsonl")],
  ["2>/dev/null", bash("node scripts/super_cli.mjs prime 2>/dev/null")],
  ["node scripts/super_cli.mjs compare", bash("node scripts/super_cli.mjs compare --file context/lista_actual.md")],
  ["Read README.md", tool("Read", { file_path: "README.md" })],
  ["Write logs/x.example.jsonl", tool("Write", { file_path: path.join(REPO_ROOT, "logs", "x.example.jsonl"), content: "" })],
  ["Write medios_pago.json fuera del repo", tool("Write", { file_path: path.join(OUTSIDE, "context", "medios_pago.json"), content: "{}" })],
];

for (const [label, input] of BLOCK) {
  test(`bloquea: ${label}`, () => assert.equal(runGuard(input), 2));
}
for (const [label, input] of ALLOW) {
  test(`permite: ${label}`, () => assert.equal(runGuard(input), 0));
}
