import { DIAGNOSTICS_CONFIG } from "../config.js";

function normalizeEvent(event) {
  const ts = Number(event?.ts || Date.now());
  const level = String(event?.level || "error");
  const source = String(event?.source || "unknown");
  const code = String(event?.code || "UNKNOWN");
  const message = String(event?.message || "");
  const recoverable = Boolean(event?.recoverable);
  const meta = event?.meta && typeof event.meta === "object" ? event.meta : {};
  return {
    ts,
    level,
    source,
    code,
    message,
    recoverable,
    meta
  };
}

export function createErrorStore({ capacity = DIAGNOSTICS_CONFIG.maxEvents } = {}) {
  const events = [];
  const dedupeMap = new Map();

  function push(event) {
    const normalized = normalizeEvent(event);
    const key = `${normalized.source}:${normalized.code}:${normalized.message}`;
    const existing = dedupeMap.get(key);

    if (existing) {
      existing.count += 1;
      existing.lastSeen = normalized.ts;
      existing.meta = {
        ...existing.meta,
        ...normalized.meta
      };
      return existing;
    }

    const entry = {
      ...normalized,
      count: 1,
      firstSeen: normalized.ts,
      lastSeen: normalized.ts
    };
    events.unshift(entry);
    dedupeMap.set(key, entry);

    while (events.length > Math.max(1, capacity)) {
      const removed = events.pop();
      if (!removed) break;
      const removedKey = `${removed.source}:${removed.code}:${removed.message}`;
      dedupeMap.delete(removedKey);
    }
    return entry;
  }

  function list() {
    return events.map((entry) => ({ ...entry, meta: { ...entry.meta } }));
  }

  function clear() {
    events.length = 0;
    dedupeMap.clear();
  }

  function exportJson() {
    return JSON.stringify(
      {
        exportedAt: Date.now(),
        count: events.length,
        events: list()
      },
      null,
      2
    );
  }

  return {
    push,
    list,
    clear,
    exportJson
  };
}
