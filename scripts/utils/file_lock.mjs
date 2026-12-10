#!/usr/bin/env node
/**
 * Cross-platform file lock utility (Node.js stdlib-only).
 * Uses exclusive file creation ('wx') with stale lock detection.
 */

import fs from "node:fs";
import path from "node:path";

const sleepSync = (ms) => {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
};

export function withFileLock(targetPath, fn, { timeoutMs = 5000, staleMs = 30000 } = {}) {
  const resolved = path.resolve(targetPath);
  const dir = path.dirname(resolved);
  fs.mkdirSync(dir, { recursive: true });
  const lockPath = `${resolved}.lock`;
  const start = Date.now();
  let fd = null;

  while (true) {
    try {
      fd = fs.openSync(lockPath, "wx");
      fs.writeFileSync(fd, `${process.pid}:${Date.now()}\n`, "utf8");
      break;
    } catch (err) {
      if (err.code !== "EEXIST") throw err;
      try {
        const stat = fs.statSync(lockPath);
        if (Date.now() - stat.mtimeMs > staleMs) {
          fs.unlinkSync(lockPath);
          continue;
        }
      } catch {
        // Lock removed concurrently
        continue;
      }
      if (Date.now() - start >= timeoutMs) {
        throw new Error(`Timeout waiting for file lock: ${lockPath}`);
      }
      sleepSync(40);
    }
  }

  try {
    return fn();
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {}
    }
    try {
      fs.unlinkSync(lockPath);
    } catch {}
  }
}
