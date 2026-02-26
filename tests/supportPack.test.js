import test from "node:test";
import assert from "node:assert/strict";
import { buildSupportPackPayload, sanitizeSupportMeta } from "../electron/supportPack.js";

test("sanitizeSupportMeta redacts file paths and pipe names", () => {
  const input = {
    path: "C:\\Temp\\video.jpg",
    pipe: "\\\\.\\pipe\\monkers_tracker_123",
    nested: {
      message: "read C:\\temp\\a.jpg and \\\\.\\pipe\\abc"
    }
  };

  const out = sanitizeSupportMeta(input);
  assert.equal(out.path, undefined);
  assert.equal(out.nested.message.includes("[redacted_path]"), true);
  assert.equal(out.nested.message.includes("[redacted_pipe]"), true);
});

test("buildSupportPackPayload keeps essential metadata and strips sensitive fields", () => {
  const payload = buildSupportPackPayload({
    profile: "consumer",
    appVersion: "1.2.3",
    settings: {
      selectedCameraId: "camera-1",
      imageDataUrl: "data:image/jpeg;base64,AAAA"
    },
    health: {
      state: "healthy",
      sharedMemoryKey: "C:\\tmp\\frame.jpg"
    },
    events: [
      {
        ts: 1,
        level: "warn",
        source: "tracking",
        code: "PIPE_DISCONNECTED",
        message: "Pipe disconnected",
        recoverable: true,
        meta: { path: "C:\\tmp\\file.jpg" }
      }
    ]
  });

  assert.equal(payload.app.profile, "consumer");
  assert.equal(payload.app.version, "1.2.3");
  assert.equal(payload.health.sharedMemoryKey, undefined);
  assert.equal(payload.settings.imageDataUrl, undefined);
  assert.equal(payload.events.length, 1);
});
