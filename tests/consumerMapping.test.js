import test from "node:test";
import assert from "node:assert/strict";
import { buildConsumerAssetMap } from "../app/src/assets/consumerMapping.js";

test("buildConsumerAssetMap keeps inferred gestures and skips unknown names", () => {
  const input = [
    { fileName: "index a.jpg", inferredGestureKey: "index_finger_up", url: "a" },
    { fileName: "middle.jpg", inferredGestureKey: "two_middle_fingers", url: "b" },
    { fileName: "unknown.jpg", inferredGestureKey: null, url: "c" }
  ];

  const mapped = buildConsumerAssetMap(input);
  assert.equal(mapped.ignoredUnknown, 1);
  assert.equal(mapped.mappedByGesture.size, 2);
  assert.equal(mapped.mappedByGesture.get("index_finger_up")?.fileName, "index a.jpg");
  assert.equal(mapped.mappedByGesture.get("two_middle_fingers")?.fileName, "middle.jpg");
});

test("buildConsumerAssetMap keeps first file per gesture and ignores duplicates", () => {
  const input = [
    { fileName: "index-first.jpg", inferredGestureKey: "index_finger_up", url: "a" },
    { fileName: "index-second.jpg", inferredGestureKey: "index_finger_up", url: "b" }
  ];

  const mapped = buildConsumerAssetMap(input);
  assert.equal(mapped.mappedByGesture.size, 1);
  assert.equal(mapped.mappedByGesture.get("index_finger_up")?.fileName, "index-first.jpg");
});
