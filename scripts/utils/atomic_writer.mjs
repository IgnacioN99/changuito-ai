#!/usr/bin/env node
/**
 * Atomic file writing and append-only JSONL utilities in Node.js.
 * Guarantees no partial writes or corrupted JSON/JSONL files on crash or concurrent access.
 */

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { withFileLock } from "./file_lock.mjs";

export function atomicWriteText(targetPath, content) {
  const resolved = path.resolve(targetPath);
  const dir = path.dirname(resolved);
  fs.mkdirSync(dir, { recursive: true });

  return withFileLock(resolved, () => {
    const tmpPath = path.join(
      dir,
      `.${path.basename(resolved)}.${crypto.randomBytes(4).toString("hex")}.tmp`
    );
    let fd = null;
    try {
      fd = fs.openSync(tmpPath, "w");
      fs.writeFileSync(fd, content, "utf8");
      fs.fsyncSync(fd);
      fs.closeSync(fd);
      fd = null;
      fs.renameSync(tmpPath, resolved);
    } finally {
      if (fd !== null) {
        try {
          fs.closeSync(fd);
        } catch {}
      }
      if (fs.existsSync(tmpPath)) {
        try {
          fs.unlinkSync(tmpPath);
        } catch {}
      }
    }
  });
}

export function atomicWriteJson(targetPath, data) {
  const payload = JSON.stringify(data, null, 2) + "\n";
  atomicWriteText(targetPath, payload);
}

export function atomicAppendJsonl(targetPath, record) {
  const resolved = path.resolve(targetPath);
  const dir = path.dirname(resolved);
  fs.mkdirSync(dir, { recursive: true });
  const line = JSON.stringify(record) + "\n";

  return withFileLock(resolved, () => {
    const fd = fs.openSync(resolved, "a");
    try {
      fs.writeFileSync(fd, line, "utf8");
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
  });
}
