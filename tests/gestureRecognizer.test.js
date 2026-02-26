import test from "node:test";
import assert from "node:assert/strict";
import {
  buildThresholds,
  computeCalibrationOffset,
  createGestureRecognizer
} from "../app/src/vision/gestureRecognizer.js";

const thresholds = {
  finger_in_mouth: 0.4,
  index_finger_up: 0.4,
  two_middle_fingers: 0.5
};

test("recognizer activates after hold and releases after grace", () => {
  const recognizer = createGestureRecognizer({
    activationHoldMs: 220,
    releaseGraceMs: 260,
    switchLockMs: 120,
    candidateHoldMs: 120
  });

  let out = recognizer.update({
    timestamp: 0,
    confidences: { finger_in_mouth: 0.7 },
    thresholds
  });
  assert.equal(out.activeKey, null);

  out = recognizer.update({
    timestamp: 250,
    confidences: { finger_in_mouth: 0.74 },
    thresholds
  });
  assert.equal(out.activeKey, "finger_in_mouth");

  out = recognizer.update({
    timestamp: 430,
    confidences: {},
    thresholds
  });
  assert.equal(out.activeKey, "finger_in_mouth");
  assert.ok(out.releaseTimerMs > 0);

  out = recognizer.update({
    timestamp: 760,
    confidences: {},
    thresholds
  });
  assert.equal(out.activeKey, null);
  assert.equal(out.released, true);
});

test("recognizer switches gesture after switch lock and candidate hold", () => {
  const recognizer = createGestureRecognizer({
    activationHoldMs: 200,
    releaseGraceMs: 260,
    switchLockMs: 120,
    candidateHoldMs: 100
  });

  recognizer.update({
    timestamp: 0,
    confidences: { finger_in_mouth: 0.8 },
    thresholds
  });
  recognizer.update({
    timestamp: 230,
    confidences: { finger_in_mouth: 0.8 },
    thresholds
  });

  let out = recognizer.update({
    timestamp: 260,
    confidences: { index_finger_up: 0.85 },
    thresholds
  });
  assert.equal(out.activeKey, "finger_in_mouth");

  out = recognizer.update({
    timestamp: 390,
    confidences: { index_finger_up: 0.85 },
    thresholds
  });
  assert.equal(out.activeKey, "index_finger_up");
  assert.equal(out.switched, true);
});

test("calibration helpers clamp offsets and thresholds", () => {
  const offset = computeCalibrationOffset(0.8, 0.4);
  assert.ok(offset > 0);

  const merged = buildThresholds(
    { finger_in_mouth: 0.4 },
    { finger_in_mouth: offset }
  );
  assert.ok(merged.finger_in_mouth <= 0.92);
  assert.ok(merged.finger_in_mouth >= 0.18);
});

test("recognizer suppresses ambiguous close-confidence candidates", () => {
  const recognizer = createGestureRecognizer({
    activationHoldMs: 180,
    releaseGraceMs: 260,
    switchLockMs: 120,
    candidateHoldMs: 120,
    minConfidenceGap: 0.08
  });

  let out = recognizer.update({
    timestamp: 0,
    confidences: {
      index_finger_up: 0.72,
      two_middle_fingers: 0.67
    },
    thresholds
  });
  assert.equal(out.candidateKey, null);
  assert.equal(out.ambiguous, true);

  out = recognizer.update({
    timestamp: 260,
    confidences: {
      index_finger_up: 0.76,
      two_middle_fingers: 0.6
    },
    thresholds
  });
  assert.equal(out.candidateKey, "index_finger_up");
});
