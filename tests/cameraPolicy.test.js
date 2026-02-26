import test from "node:test";
import assert from "node:assert/strict";
import { isVirtualCameraLabel, rankCameras, resolveCameraOrder } from "../app/src/utils/cameraPolicy.js";

test("isVirtualCameraLabel detects common virtual camera names", () => {
  assert.equal(isVirtualCameraLabel("OBS Virtual Camera", ["obs", "snap camera"]), true);
  assert.equal(isVirtualCameraLabel("Integrated HD Camera", ["obs", "snap camera"]), false);
});

test("rankCameras prioritizes labeled physical cameras over virtual camera labels", () => {
  const ranked = rankCameras(
    [
      { deviceId: "a", label: "OBS Virtual Camera" },
      { deviceId: "b", label: "USB HD Webcam" },
      { deviceId: "c", label: "Integrated Camera" }
    ],
    ["obs", "snap camera"]
  );

  assert.equal(ranked[0].deviceId, "b");
  assert.equal(ranked[ranked.length - 1].deviceId, "a");
});

test("resolveCameraOrder keeps preferred camera first when available", () => {
  const order = resolveCameraOrder(
    [
      { deviceId: "a", label: "Integrated Camera" },
      { deviceId: "b", label: "USB HD Webcam" },
      { deviceId: "c", label: "OBS Virtual Camera" }
    ],
    "a",
    ["obs"]
  );

  assert.equal(order[0], "a");
  assert.ok(order.includes("b"));
});
