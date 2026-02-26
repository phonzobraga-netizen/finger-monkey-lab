import test from "node:test";
import assert from "node:assert/strict";
import { blendGestureScores, normalizeTrackerFrameMeta } from "../app/src/vision/featureAdapter.js";

test("blendGestureScores falls back to rule-only when model scores are missing", () => {
  const rule = {
    finger_in_mouth: 0.8,
    index_finger_up: 0.2,
    two_middle_fingers: 0.1
  };
  const blended = blendGestureScores(rule, {}, {});
  assert.ok(blended.fused.finger_in_mouth > 0.7);
  assert.ok(blended.fused.finger_in_mouth <= 1);
});

test("normalizeTrackerFrameMeta extracts sidecar metadata fields", () => {
  const meta = normalizeTrackerFrameMeta({
    decisionId: "d1",
    featureVectorHash: "abc",
    modelReady: true,
    inferenceModelVersion: "online-10-periodic-2",
    onlineScores: { index_finger_up: 0.6 },
    fusedScores: { index_finger_up: 0.7 }
  });
  assert.equal(meta.decisionId, "d1");
  assert.equal(meta.modelReady, true);
  assert.equal(meta.modelVersion, "online-10-periodic-2");
  assert.ok(meta.onlineScores.index_finger_up > 0.5);
});
