#!/usr/bin/env node
/**
 * Append-only Shopping Insights & Lessons Manager in Node.js.
 * Supports:
 * - Strictly append-only JSONL records in logs/shopping_insights.jsonl
 * - Tombstone invalidation (superseded: true) so history is never mutated in-place
 * - Priority-ordered context selection with strict byte budget (prime)
 */

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { atomicAppendJsonl } from "./atomic_writer.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const BASE_DIR = path.resolve(__dirname, "../..");
export const INSIGHTS_PATH = path.join(BASE_DIR, "logs", "shopping_insights.jsonl");
export const INSIGHTS_EXAMPLE_PATH = path.join(BASE_DIR, "logs", "shopping_insights.example.jsonl");

export function ensureInsightsSeed(filePath = INSIGHTS_PATH) {
  if (!fs.existsSync(filePath) && filePath === INSIGHTS_PATH && fs.existsSync(INSIGHTS_EXAMPLE_PATH)) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.copyFileSync(INSIGHTS_EXAMPLE_PATH, filePath);
  }
}

export function readRawRecords(filePath = INSIGHTS_PATH) {
  ensureInsightsSeed(filePath);
  if (!fs.existsSync(filePath)) return [];
  const lines = fs.readFileSync(filePath, "utf8").split(/\r?\n/);
  const records = [];
  for (const raw of lines) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    try {
      const obj = JSON.parse(trimmed);
      if (obj && typeof obj === "object") records.push(obj);
    } catch {
      // Skip malformed line
    }
  }
  return records;
}

export function activeLessons(records = null, filePath = INSIGHTS_PATH) {
  const recs = records ?? readRawRecords(filePath);
  const supersededIds = new Set();

  for (const r of recs) {
    if (r.record_type === "tombstone" && r.target_id) {
      supersededIds.add(r.target_id);
    }
    if (r.supersedes_id) {
      supersededIds.add(r.supersedes_id);
    }
    for (const tag of r.tags || []) {
      if (typeof tag === "string" && (tag.startsWith("supersedes_") || tag.startsWith("corrects_"))) {
        const tid = tag.split("_").slice(1).join("_");
        if (tid) supersededIds.add(tid);
      }
    }
  }

  return recs.filter((r) => {
    if (r.record_type === "tombstone") return false;
    if (r.superseded) return false;
    const rid = r.id || "";
    if (rid && supersededIds.has(rid)) return false;
    return true;
  });
}

export function addLesson({
  insight,
  store = "GLOBAL",
  category = "GENERAL",
  tags = [],
  correctsId = null,
  pinned = false,
  filePath = INSIGHTS_PATH,
}) {
  const nowSec = Math.floor(Date.now() / 1000);
  const shortHash = crypto.randomBytes(3).toString("hex");
  const recId = `ins-${nowSec}-${shortHash}`;
  const cleanTags = [...new Set(tags.map((t) => String(t).trim()).filter(Boolean))];

  if (pinned && !cleanTags.includes("pinned")) {
    cleanTags.push("pinned");
  }
  if (correctsId) {
    const corrTag = `corrects_${correctsId}`;
    if (!cleanTags.includes(corrTag)) cleanTags.push(corrTag);
  }

  const nowIso = new Date().toISOString().replace(/\.\d{3}Z$/, " UTC").replace("T", " ");
  const record = {
    id: recId,
    timestamp_utc: nowIso,
    store: String(store).toLowerCase().trim(),
    category: String(category).toUpperCase().trim(),
    tags: cleanTags,
    insight: String(insight).trim(),
    supersedes_id: correctsId || null,
    superseded: false,
  };

  ensureInsightsSeed(filePath);
  atomicAppendJsonl(filePath, record);
  return record;
}

export function pruneLesson(targetId, reason = "Obsoleto o reemplazado", filePath = INSIGHTS_PATH) {
  const nowSec = Math.floor(Date.now() / 1000);
  const shortHash = crypto.randomBytes(2).toString("hex");
  const nowIso = new Date().toISOString().replace(/\.\d{3}Z$/, " UTC").replace("T", " ");
  const tombstone = {
    id: `tomb-${nowSec}-${shortHash}`,
    record_type: "tombstone",
    target_id: targetId,
    reason,
    timestamp_utc: nowIso,
  };
  atomicAppendJsonl(filePath, tombstone);
  return tombstone;
}

export function selectLessonsForBrief({
  stores = null,
  queryTerms = null,
  maxLessons = 15,
  maxBytes = 6000,
  filePath = INSIGHTS_PATH,
} = {}) {
  const active = activeLessons(null, filePath);
  const targetStores = new Set((stores || []).map((s) => s.toLowerCase()));
  const terms = (queryTerms || []).map((t) => t.toLowerCase()).filter(Boolean);

  function priorityKey(rec) {
    const tags = rec.tags || [];
    const isPinned =
      tags.includes("pinned") ||
      tags.some((t) => t.startsWith("corrects_") || t.startsWith("supersedes_")) ||
      Boolean(rec.supersedes_id);
    const recStore = (rec.store || "global").toLowerCase();
    const isGlobal = recStore === "global" || recStore === "all";
    const storeMatch = targetStores.has(recStore);
    const textBlob = `${rec.insight || ""} ${tags.join(" ")}`.toLowerCase();
    const termHits = terms.filter((t) => textBlob.includes(t)).length;

    let tier = 3;
    if (isPinned) tier = 0;
    else if (isGlobal) tier = 1;
    else if (storeMatch || termHits > 0) tier = 2;

    return { tier, termHits, ts: rec.timestamp_utc || "" };
  }

  const ranked = [...active].sort((a, b) => {
    const ka = priorityKey(a);
    const kb = priorityKey(b);
    if (ka.tier !== kb.tier) return ka.tier - kb.tier;
    if (ka.termHits !== kb.termHits) return kb.termHits - ka.termHits;
    return kb.ts.localeCompare(ka.ts);
  });

  const selected = [];
  const droppedIds = [];
  let usedBytes = 0;

  for (const rec of ranked) {
    const serialized = JSON.stringify(rec);
    const recBytes = Buffer.byteLength(serialized, "utf8");
    if (selected.length < maxLessons && usedBytes + recBytes <= maxBytes) {
      selected.push(rec);
      usedBytes += recBytes;
    } else {
      droppedIds.push(rec.id || "unknown");
    }
  }

  return {
    selected,
    selected_count: selected.length,
    total_active: active.length,
    used_bytes: usedBytes,
    max_bytes: maxBytes,
    dropped_ids: droppedIds,
  };
}
