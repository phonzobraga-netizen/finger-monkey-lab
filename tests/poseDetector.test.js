import test from "node:test";
import assert from "node:assert/strict";
import { analyzeMonkeyPose, evaluateGestureByKey } from "../app/src/vision/poseDetector.js";

function createBlankHand() {
  return Array.from({ length: 21 }, () => ({ x: 0, y: 0, z: 0 }));
}

function createMonkeyLikeHand() {
  const lm = createBlankHand();
  lm[0] = { x: 0, y: 0, z: 0 };
  lm[4] = { x: -0.18, y: 0.7, z: 0 };
  lm[5] = { x: -0.28, y: 0.75, z: 0 };
  lm[6] = { x: 0.5, y: 0.6, z: 0 };
  lm[8] = { x: 0.6, y: 0.4, z: 0 };
  lm[9] = { x: 0, y: 1, z: 0 };
  lm[12] = { x: 0.08, y: 1.08, z: 0 };
  lm[13] = { x: -0.04, y: 0.95, z: 0 };
  lm[16] = { x: -0.04, y: 1.06, z: 0 };
  lm[17] = { x: -0.12, y: 0.93, z: 0 };
  lm[20] = { x: -0.12, y: 1.03, z: 0 };
  return lm;
}

function createIndexOnlyHand() {
  const lm = createBlankHand();
  lm[0] = { x: 0, y: 0, z: 0 };
  lm[5] = { x: 0.2, y: 0.24, z: 0 };
  lm[6] = { x: 0.24, y: 0.55, z: 0 };
  lm[8] = { x: 0.26, y: 0.96, z: 0 };
  lm[9] = { x: 0.02, y: 0.28, z: 0 };
  lm[10] = { x: 0.01, y: 0.43, z: 0 };
  lm[12] = { x: 0.05, y: 0.42, z: 0 };
  lm[13] = { x: -0.16, y: 0.24, z: 0 };
  lm[14] = { x: -0.16, y: 0.4, z: 0 };
  lm[16] = { x: -0.14, y: 0.38, z: 0 };
  lm[17] = { x: -0.28, y: 0.2, z: 0 };
  lm[18] = { x: -0.28, y: 0.32, z: 0 };
  lm[20] = { x: -0.26, y: 0.3, z: 0 };
  lm[4] = { x: 0.14, y: 0.16, z: 0 };
  return lm;
}

function rotateHand(hand, angleRad) {
  const anchor = hand[0] || { x: 0, y: 0, z: 0 };
  const cos = Math.cos(angleRad);
  const sin = Math.sin(angleRad);
  return hand.map((point) => {
    const x = point.x - anchor.x;
    const y = point.y - anchor.y;
    return {
      x: anchor.x + x * cos - y * sin,
      y: anchor.y + x * sin + y * cos,
      z: point.z
    };
  });
}

test("monkey pose returns confidence and debug payload", () => {
  const result = analyzeMonkeyPose(createMonkeyLikeHand());
  assert.equal(typeof result.matched, "boolean");
  assert.ok(result.confidence > 0);
  assert.ok(result.score > 0);
  assert.equal(typeof result.debug.thumbToIndex, "number");
});

test("evaluateGestureByKey returns confidence fields", () => {
  const hand = createMonkeyLikeHand();
  const result = evaluateGestureByKey("finger_in_mouth", [hand]);
  assert.equal(typeof result.confidence, "number");
  assert.equal(typeof result.matched, "boolean");
  assert.equal(typeof result.conditionScore, "number");
  assert.equal(typeof result.triggerReason, "string");
  assert.equal(typeof result.conditions, "object");
  assert.ok(result.debug);
});

test("missing landmarks resolves to zero confidence", () => {
  const result = analyzeMonkeyPose(null);
  assert.equal(result.matched, false);
  assert.equal(result.confidence, 0);
});

test("index gesture confidence survives hand rotation", () => {
  const base = createIndexOnlyHand();
  const rotated = rotateHand(base, Math.PI / 3);
  const baseResult = evaluateGestureByKey("index_finger_up", [base]);
  const rotatedResult = evaluateGestureByKey("index_finger_up", [rotated]);
  assert.ok(baseResult.confidence > 0.42);
  assert.ok(rotatedResult.confidence > 0.32);
  assert.ok(rotatedResult.confidence >= baseResult.confidence * 0.6);
});

test("finger in mouth confidence is reduced when hand is far from face", () => {
  const hand = createMonkeyLikeHand();
  const nearFace = {
    face: {
      mouthNorm: { x: hand[8].x, y: hand[8].y },
      sizeNorm: 0.5
    }
  };
  const farFace = {
    face: {
      mouthNorm: { x: hand[8].x + 0.9, y: hand[8].y + 0.9 },
      sizeNorm: 0.35
    }
  };

  const nearResult = evaluateGestureByKey("finger_in_mouth", [hand], nearFace);
  const farResult = evaluateGestureByKey("finger_in_mouth", [hand], farFace);
  assert.ok(nearResult.confidence > farResult.confidence);
});

test("finger in mouth requires a detected face", () => {
  const hand = createMonkeyLikeHand();
  const result = evaluateGestureByKey("finger_in_mouth", [hand], {});
  assert.equal(result.matched, false);
  assert.equal(result.triggerReason, "face_missing_for_mouth");
});

test("index finger rule rejects hand when index is in mouth zone", () => {
  const hand = createIndexOnlyHand();
  const result = evaluateGestureByKey("index_finger_up", [hand], {
    face: {
      mouthNorm: { x: hand[8].x, y: hand[8].y },
      sizeNorm: 0.42
    }
  });
  assert.equal(result.matched, false);
  assert.equal(result.triggerReason, "mouth_too_close_for_index");
});
