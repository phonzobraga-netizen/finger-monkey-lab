import test from "node:test";
import assert from "node:assert/strict";
import { mapFriendlyError } from "../app/src/ui/friendlyError.js";

test("mapFriendlyError maps camera permission denial", () => {
  const friendly = mapFriendlyError({
    stage: "camera",
    error: { name: "NotAllowedError" },
    code: "CAMERA_START_FAILED"
  });
  assert.equal(friendly.code, "camera_denied");
});

test("mapFriendlyError maps tracker start failure", () => {
  const friendly = mapFriendlyError({
    stage: "sidecar",
    code: "SIDECAR_START_FAILED"
  });
  assert.equal(friendly.code, "tracker_start_failed");
});

test("mapFriendlyError maps recoverable pipeline restart to recovering", () => {
  const friendly = mapFriendlyError({
    stage: "sidecar",
    code: "PIPELINE_RESTART_FAILED",
    recoverable: true
  });
  assert.equal(friendly.code, "tracker_recovering");
});

test("mapFriendlyError maps camera not-readable failures with actionable message", () => {
  const friendly = mapFriendlyError({
    stage: "camera",
    error: { name: "NotReadableError", message: "Could not start video source" },
    code: "CAMERA_START_FAILED"
  });
  assert.equal(friendly.title, "Camera is unavailable");
});

test("mapFriendlyError maps camera timeout failures", () => {
  const friendly = mapFriendlyError({
    stage: "camera",
    error: { name: "Error", message: "camera_request_timeout" },
    code: "CAMERA_START_FAILED"
  });
  assert.equal(friendly.title, "Camera response timed out");
});
