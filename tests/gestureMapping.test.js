import test from "node:test";
import assert from "node:assert/strict";
import { evaluateGestureByKey, inferGestureKeyFromFileName } from "../app/src/vision/poseDetector.js";

function makeHand({ indexUp = false, middleUp = false, ringUp = false, pinkyUp = false } = {}) {
  const lm = Array.from({ length: 21 }, () => ({ x: 0, y: 0, z: 0 }));
  lm[0] = { x: 0, y: 0, z: 0 };
  lm[9] = { x: 0, y: 1, z: 0 };
  lm[6] = { x: 0.4, y: 0.5, z: 0 };
  lm[8] = { x: 0.45, y: indexUp ? 0.2 : 0.6, z: 0 };
  lm[10] = { x: 0.5, y: 0.5, z: 0 };
  lm[12] = { x: 0.5, y: middleUp ? 0.2 : 0.62, z: 0 };
  lm[14] = { x: 0.56, y: 0.5, z: 0 };
  lm[16] = { x: 0.56, y: ringUp ? 0.2 : 0.63, z: 0 };
  lm[18] = { x: 0.62, y: 0.5, z: 0 };
  lm[20] = { x: 0.62, y: pinkyUp ? 0.2 : 0.64, z: 0 };
  lm[4] = { x: 0.2, y: 0.7, z: 0 };
  lm[5] = { x: 0.25, y: 0.75, z: 0 };
  lm[13] = { x: 0.55, y: 0.75, z: 0 };
  lm[17] = { x: 0.62, y: 0.76, z: 0 };
  return lm;
}

test("filename mapping infers known keywords and leaves unknown null", () => {
  assert.equal(inferGestureKeyFromFileName("finger in mouth.jpg"), "finger_in_mouth");
  assert.equal(inferGestureKeyFromFileName("index finger up.jpg"), "index_finger_up");
  assert.equal(inferGestureKeyFromFileName("2 middle fingers.jpg"), "two_middle_fingers");
  assert.equal(inferGestureKeyFromFileName("random pose.jpg"), null);
});

test("index finger gesture produces confidence output", () => {
  const hand = makeHand({ indexUp: true });
  const result = evaluateGestureByKey("index_finger_up", [hand]);
  assert.equal(typeof result.confidence, "number");
  assert.ok(result.confidence >= 0);
});

test("double middle gesture confidence rises with two hands", () => {
  const left = makeHand({ middleUp: true });
  const right = makeHand({ middleUp: true });
  const result = evaluateGestureByKey("two_middle_fingers", [left, right]);
  assert.ok(result.confidence >= 0.5);
});
