import test from "node:test";
import assert from "node:assert/strict";
import { createErrorStore } from "../app/src/diagnostics/errorStore.js";

test("error store dedupes repeated events and tracks counts", () => {
  const store = createErrorStore({ capacity: 10 });
  store.push({
    source: "tracker",
    code: "FRAME_STALL",
    message: "stalled",
    recoverable: true
  });
  store.push({
    source: "tracker",
    code: "FRAME_STALL",
    message: "stalled",
    recoverable: true
  });

  const events = store.list();
  assert.equal(events.length, 1);
  assert.equal(events[0].count, 2);
  assert.equal(events[0].code, "FRAME_STALL");
});

test("error store respects capacity and exports json", () => {
  const store = createErrorStore({ capacity: 2 });
  store.push({ source: "a", code: "A", message: "A" });
  store.push({ source: "b", code: "B", message: "B" });
  store.push({ source: "c", code: "C", message: "C" });
  const events = store.list();
  assert.equal(events.length, 2);
  assert.equal(events[0].code, "C");
  const json = store.exportJson();
  assert.ok(json.includes("\"events\""));
});
