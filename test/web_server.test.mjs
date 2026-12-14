// Tests offline de los controles de seguridad del panel web local.
// IMPORTANTE: ninguna request de este archivo debe pasar los controles hacia
// /api/state, /api/compare, /api/coto/* o /api/dia/* (tocan archivos personales,
// APIs en vivo o la cuenta de Coto). Cada caso falla exactamente un control.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { createWebHandler } from "../scripts/web_server.mjs";

let server;
let port;

before(async () => {
  server = http.createServer(createWebHandler());
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  port = server.address().port;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
});

function request({ method = "GET", path = "/", headers = {}, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: "127.0.0.1",
        port,
        method,
        path,
        agent: false,
        headers: { Host: `127.0.0.1:${port}`, Connection: "close", ...headers },
      },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () =>
          resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString("utf8") })
        );
        res.on("error", reject);
      }
    );
    req.on("error", reject);
    if (body !== null) req.write(body);
    req.end();
  });
}

test("Host ajeno (DNS rebinding) en GET / devuelve 403", async () => {
  const res = await request({ path: "/", headers: { Host: `evil.com:${port}` } });
  assert.equal(res.status, 403);
  assert.equal(JSON.parse(res.body).code, "FORBIDDEN_HOST");
  assert.equal(res.headers["x-content-type-options"], "nosniff");
});

test("POST /api/compare con Content-Type text/plain devuelve 415", async () => {
  const res = await request({
    method: "POST",
    path: "/api/compare",
    headers: { "Content-Type": "text/plain" },
    body: '{"itemsText":"1x leche"}',
  });
  assert.equal(res.status, 415);
  assert.equal(JSON.parse(res.body).code, "UNSUPPORTED_MEDIA_TYPE");
});

test("POST /api/coto/sync-cart con Origin ajeno devuelve 403", async () => {
  const res = await request({
    method: "POST",
    path: "/api/coto/sync-cart",
    headers: { "Content-Type": "application/json", Origin: "https://evil.com" },
    body: '{"items":[]}',
  });
  assert.equal(res.status, 403);
  assert.equal(JSON.parse(res.body).code, "FORBIDDEN_ORIGIN");
});

test("GET /api/state con Sec-Fetch-Site cross-site devuelve 403", async () => {
  const res = await request({ path: "/api/state", headers: { "Sec-Fetch-Site": "cross-site" } });
  assert.equal(res.status, 403);
  assert.equal(JSON.parse(res.body).code, "FORBIDDEN_ORIGIN");
});

test("Request target malformado devuelve 400 y el servidor sigue respondiendo", async () => {
  const bad = await request({ path: "//[" });
  assert.equal(bad.status, 400);
  const next = await request({ path: "/" });
  assert.equal(next.status, 200);
});

test("GET / con Host válido sirve index.html con headers de seguridad", async () => {
  for (const host of [`127.0.0.1:${port}`, `localhost:${port}`]) {
    const res = await request({ path: "/", headers: { Host: host } });
    assert.equal(res.status, 200);
    assert.match(res.headers["content-type"], /text\/html/);
    assert.equal(res.headers["x-content-type-options"], "nosniff");
    assert.equal(res.headers["x-frame-options"], "DENY");
    assert.equal(res.headers["referrer-policy"], "no-referrer");
  }
});
