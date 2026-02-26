import test from "node:test";
import assert from "node:assert/strict";
import { resolveAppProfile } from "../electron/profile.js";

test("resolveAppProfile defaults to consumer", () => {
  assert.equal(resolveAppProfile(undefined), "consumer");
  assert.equal(resolveAppProfile(""), "consumer");
});

test("resolveAppProfile accepts dev value", () => {
  assert.equal(resolveAppProfile("dev"), "dev");
  assert.equal(resolveAppProfile("DEV"), "dev");
});

test("resolveAppProfile normalizes unknown values to consumer", () => {
  assert.equal(resolveAppProfile("qa"), "consumer");
});
