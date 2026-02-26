import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";

test("native tracker ipc schema declares required request and response types", async () => {
  const filePath = path.join(process.cwd(), "native-tracker", "ipc-schema.json");
  const raw = await readFile(filePath, "utf8");
  const schema = JSON.parse(raw);

  assert.ok(Array.isArray(schema?.request?.types));
  assert.ok(Array.isArray(schema?.response?.types));

  for (const type of ["INIT", "FRAME", "STOP", "PING", "FEEDBACK", "GET_LEARNING_STATUS", "SET_LEARNING_ENABLED", "EXPORT_LEARNING_SNAPSHOT"]) {
    assert.ok(schema.request.types.includes(type), `Missing request type ${type}`);
  }
  for (const type of ["READY", "RESULT", "STATE", "ERROR", "HEALTH", "PONG", "MODEL_STATUS", "LEARNING_STATUS", "TRAIN_STATUS"]) {
    assert.ok(schema.response.types.includes(type), `Missing response type ${type}`);
  }
});
