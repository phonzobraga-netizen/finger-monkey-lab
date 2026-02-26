import os from "node:os";

export function sanitizeSupportMeta(value, depth = 0) {
  if (depth > 4) return "[truncated]";
  if (value == null) return value;
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (typeof value === "string") {
    return value
      .replace(/[A-Za-z]:\\[^"' ]+/g, "[redacted_path]")
      .replace(/\\\\\.\\pipe\\[^"' ]+/g, "[redacted_pipe]");
  }
  if (Array.isArray(value)) {
    return value.slice(0, 24).map((entry) => sanitizeSupportMeta(entry, depth + 1));
  }
  if (typeof value === "object") {
    const out = {};
    for (const [key, nested] of Object.entries(value)) {
      if (["imageDataUrl", "sharedMemoryKey", "absPath", "path"].includes(key)) continue;
      out[key] = sanitizeSupportMeta(nested, depth + 1);
    }
    return out;
  }
  return String(value);
}

export function buildSupportPackPayload({
  profile = "consumer",
  appVersion = "unknown",
  settings = {},
  health = {},
  learningStatus = {},
  events = [],
  exportedAt = Date.now()
} = {}) {
  return {
    exportedAt,
    app: {
      profile: String(profile || "consumer"),
      version: String(appVersion || "unknown")
    },
    os: {
      platform: os.platform(),
      release: os.release(),
      arch: os.arch(),
      cpuCount: Number(os.cpus()?.length || 0),
      totalMemoryMb: Math.round(os.totalmem() / (1024 * 1024))
    },
    health: sanitizeSupportMeta(health),
    learning: sanitizeSupportMeta(learningStatus),
    settings: sanitizeSupportMeta(settings),
    events: (Array.isArray(events) ? events : []).slice(0, 200).map((event) => ({
      ts: event?.ts,
      level: event?.level,
      source: event?.source,
      code: event?.code,
      message: sanitizeSupportMeta(event?.message),
      recoverable: Boolean(event?.recoverable),
      meta: sanitizeSupportMeta(event?.meta || {})
    }))
  };
}
