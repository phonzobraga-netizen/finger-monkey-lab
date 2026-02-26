import test from "node:test";
import assert from "node:assert/strict";
import {
  canTransitionStartupState,
  isOverlayDeadlineExceeded,
  transitionStartupState,
  withTimeout
} from "../app/src/utils/startupState.js";

test("startup state transition helper enforces allowed transitions", () => {
  assert.equal(canTransitionStartupState("idle", "preparing_camera"), true);
  assert.equal(canTransitionStartupState("idle", "running"), true);
  assert.equal(canTransitionStartupState("running", "quick_tuning"), false);
  assert.equal(transitionStartupState("running", "quick_tuning"), "running");
});

test("overlay deadline helper returns true only after deadline", () => {
  const start = 1000;
  assert.equal(isOverlayDeadlineExceeded(start, 1800, 2500), false);
  assert.equal(isOverlayDeadlineExceeded(start, 1800, 2800), true);
});

test("withTimeout resolves task before timeout and rejects after timeout", async () => {
  const ok = await withTimeout(Promise.resolve("ok"), 20);
  assert.equal(ok, "ok");

  await assert.rejects(
    () =>
      withTimeout(
        new Promise((resolve) => setTimeout(() => resolve("late"), 30)),
        5,
        new Error("timeout")
      ),
    /timeout/
  );
});
