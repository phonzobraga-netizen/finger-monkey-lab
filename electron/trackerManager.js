import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { access, constants, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { buildSupportPackPayload } from "./supportPack.js";

function decodeDataUrl(dataUrl) {
  const raw = String(dataUrl || "");
  const split = raw.split(",");
  if (split.length !== 2) throw new Error("Invalid imageDataUrl payload.");
  return Buffer.from(split[1], "base64");
}

function nowTs() {
  return Date.now();
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function sanitizeName(value) {
  return String(value || "")
    .replace(/[^a-zA-Z0-9_.-]/g, "_")
    .slice(0, 120);
}

function isBenignPythonWarning(line) {
  const text = String(line || "").toLowerCase();
  if (!text) return false;
  if (text.includes("futurewarning") && text.includes("google.api_core")) return true;
  if (text.includes("_python_version_support.py") && text.includes("futurewarning")) return true;
  return false;
}

async function fileExists(targetPath) {
  if (!targetPath) return false;
  try {
    await access(targetPath, constants.F_OK);
    return true;
  } catch {
    return false;
  }
}

export function createTrackerManager({
  appRoot,
  modelRoot,
  sidecarPath,
  sidecarExePath,
  maxQueueDepth = 8,
  requestTimeoutMs = 9000,
  maxRestartsPerMinute = 8
}) {
  const emitter = new EventEmitter();
  emitter.setMaxListeners(50);

  const tempRoot = path.join(os.tmpdir(), "monkers-tracker");
  const dataRoot = path.join(appRoot, "data");
  const restartWindowMs = 60_000;

  let server = null;
  let socket = null;
  let socketBuffer = "";
  let sidecarProc = null;
  let pipeName = "";
  let sessionId = null;
  let state = "cold_start";
  let running = false;
  let queueDepth = 0;
  let droppedFrames = 0;
  let restartCount = 0;
  let lastErrorCode = "";
  let lastLatencyMs = 0;
  let lastPipelineSource = "none";
  let lastHealthAt = 0;
  let lastResultAt = 0;
  let fatal = false;
  let stopping = false;
  let autoRecovering = false;
  let modelReady = false;
  let modelMode = "unknown";
  let modelVersion = "none";
  let learningStatus = {
    enabled: false,
    onlineUpdates: 0,
    periodicTrainRuns: 0,
    modelVersion: "none"
  };
  let learningEnabled = true;
  let lastSessionConfig = {
    cameraId: null,
    width: 640,
    height: 480,
    fps: 24
  };

  const events = [];
  const framePathsById = new Map();
  const pendingWaiters = new Map();
  const latestByType = new Map();
  const restartWindow = [];

  function recordEvent(level, source, code, message, recoverable = false, meta = {}) {
    const event = {
      ts: nowTs(),
      level,
      source,
      code,
      message: String(message || ""),
      recoverable: Boolean(recoverable),
      meta: meta && typeof meta === "object" ? meta : {}
    };
    events.unshift(event);
    while (events.length > 600) events.pop();
    emitter.emit("tracker_event", {
      type: source,
      payload: event
    });
    return event;
  }

  function resolvePending(type, payload) {
    const waiter = pendingWaiters.get(type);
    if (!waiter) {
      latestByType.set(type, payload);
      return;
    }
    pendingWaiters.delete(type);
    waiter.resolve(payload);
  }

  function rejectPending(type, error) {
    const waiter = pendingWaiters.get(type);
    if (!waiter) return;
    pendingWaiters.delete(type);
    waiter.reject(error);
  }

  function waitFor(type, timeoutMs = requestTimeoutMs) {
    if (latestByType.has(type)) {
      const cached = latestByType.get(type);
      latestByType.delete(type);
      return Promise.resolve(cached);
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pendingWaiters.delete(type);
        reject(new Error(`Timed out waiting for ${type}`));
      }, timeoutMs);
      pendingWaiters.set(type, {
        resolve: (payload) => {
          clearTimeout(timer);
          resolve(payload);
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        }
      });
    });
  }

  function getRecentEvents(limit = 120) {
    const safeLimit = Math.max(1, Math.min(1000, Number(limit || 120)));
    return events.slice(0, safeLimit);
  }

  function getHealth() {
    return {
      sessionId,
      state,
      running,
      fatal,
      queueDepth,
      droppedFrames,
      restartCount,
      lastErrorCode,
      lastLatencyMs,
      lastPipelineSource,
      lastHealthAt,
      lastResultAt,
      modelReady,
      modelMode,
      modelVersion,
      learningEnabled
    };
  }

  function sendMessage(msg) {
    if (!socket || socket.destroyed || socket.writableEnded || socket.closed || !socket.writable) {
      throw new Error("Tracker pipe is disconnected.");
    }
    socket.write(`${JSON.stringify(msg)}\n`);
  }

  function emitTrackerError(payload) {
    emitter.emit("tracker_event", {
      type: "tracker_error",
      payload: {
        ...payload,
        queueDepth,
        droppedFrames,
        state
      }
    });
    emitter.emit("tracker_error", {
      ...payload,
      queueDepth,
      droppedFrames,
      state
    });
  }

  function emitFallbackRequired(reason, details = {}) {
    emitter.emit("tracker_event", {
      type: "tracker_fallback_required",
      payload: {
        reason,
        ...details,
        ...getHealth()
      }
    });
  }

  function markTrackerUnusable(code, message, details = {}) {
    lastErrorCode = code;
    state = "fatal";
    fatal = true;
    running = false;
    recordEvent("error", "tracker_error", code, message, false, details);
    emitTrackerError({
      code,
      message,
      recoverable: false,
      ...details
    });
    emitFallbackRequired(code, details);
  }

  function onParsedMessage(message) {
    const type = String(message?.type || "");
    const payload = message?.payload || {};
    if (!type) return;

    if (type === "READY") {
      state = "recovering";
      running = true;
      resolvePending("READY", payload);
      emitter.emit("tracker_event", {
        type: "tracker_state",
        payload: { state, sessionId, ts: nowTs() }
      });
      return;
    }

    if (type === "RESULT") {
      const frameId = Number(payload.frameId || 0);
      if (frameId && framePathsById.has(frameId)) {
        const framePath = framePathsById.get(frameId);
        framePathsById.delete(frameId);
        queueDepth = Math.max(0, queueDepth - 1);
        rm(framePath, { force: true }).catch(() => undefined);
      }

      lastLatencyMs = Number(payload.latencyMs || 0);
      lastPipelineSource = String(payload.source || "none");
      lastHealthAt = nowTs();
      lastResultAt = nowTs();
      state = String(payload.recoveryState || state || "healthy");
      modelReady = Boolean(payload.modelReady ?? modelReady);
      modelVersion = String(payload.inferenceModelVersion || modelVersion || "none");

      emitter.emit("tracker_event", {
        type: "tracker_result",
        payload: {
          ...payload,
          queueDepth,
          droppedFrames,
          recoveryState: String(payload.recoveryState || state)
        }
      });
      emitter.emit("tracker_result", {
        ...payload,
        queueDepth,
        droppedFrames,
        recoveryState: String(payload.recoveryState || state)
      });
      return;
    }

    if (type === "STATE") {
      state = String(payload.state || state);
      emitter.emit("tracker_event", {
        type: "tracker_state",
        payload: {
          ...payload,
          queueDepth,
          droppedFrames
        }
      });
      emitter.emit("tracker_state", {
        ...payload,
        queueDepth,
        droppedFrames
      });
      return;
    }

    if (type === "MODEL_STATUS") {
      modelReady = Boolean(payload.ready);
      modelMode = String(payload.mode || payload.modelMode || modelMode || "unknown");
      if (payload.modelVersion) {
        modelVersion = String(payload.modelVersion);
      }

      resolvePending("MODEL_STATUS", payload);
      emitter.emit("tracker_event", {
        type: "tracker_model_status",
        payload: {
          ...payload,
          ...getHealth()
        }
      });

      if (running && !modelReady) {
        markTrackerUnusable(
          String(payload.code || "MODEL_RUNTIME_DEGRADED"),
          String(payload.message || "Tracking model became unavailable during runtime."),
          payload
        );
      }
      return;
    }

    if (type === "LEARNING_STATUS") {
      learningStatus = {
        ...learningStatus,
        ...(payload && typeof payload === "object" ? payload : {})
      };
      if (payload && typeof payload.enabled === "boolean") {
        learningEnabled = Boolean(payload.enabled);
      }
      if (learningStatus?.modelVersion) {
        modelVersion = String(learningStatus.modelVersion);
      }
      resolvePending("LEARNING_STATUS", learningStatus);
      emitter.emit("tracker_event", {
        type: "learning_status",
        payload: {
          ...learningStatus,
          ...getHealth()
        }
      });
      return;
    }

    if (type === "TRAIN_STATUS") {
      resolvePending("TRAIN_STATUS", payload);
      emitter.emit("tracker_event", {
        type: "learning_train_status",
        payload
      });
      return;
    }

    if (type === "ERROR") {
      const code = String(payload.code || "SIDECAR_ERROR");
      const recoverable = Boolean(payload.recoverable);
      lastErrorCode = code;
      if (!recoverable) {
        state = "fatal";
        fatal = true;
        running = false;
      }
      recordEvent(recoverable ? "warn" : "error", "tracker_error", code, payload.message || "Sidecar error", recoverable, payload);
      emitTrackerError({
        ...payload,
        code,
        recoverable
      });
      if (!recoverable) {
        rejectPending("READY", new Error(payload.message || code));
        rejectPending("MODEL_STATUS", new Error(payload.message || code));
        if (!stopping) {
          triggerAutoRecovery(code).catch(() => undefined);
        }
      }
      return;
    }

    if (type === "HEALTH") {
      lastHealthAt = nowTs();
      emitter.emit("tracker_event", {
        type: "tracker_health",
        payload: {
          ...payload,
          ...getHealth()
        }
      });
      emitter.emit("tracker_health", {
        ...payload,
        ...getHealth()
      });
      return;
    }

    if (type === "PONG") {
      resolvePending("PONG", payload);
    }
  }

  function onSocketData(chunk) {
    socketBuffer += chunk.toString("utf8");
    let idx = socketBuffer.indexOf("\n");
    while (idx >= 0) {
      const line = socketBuffer.slice(0, idx).trim();
      socketBuffer = socketBuffer.slice(idx + 1);
      if (line) {
        try {
          const msg = JSON.parse(line);
          onParsedMessage(msg);
        } catch (error) {
          recordEvent("warn", "tracker_error", "INVALID_JSON", error.message || String(error), true);
        }
      }
      idx = socketBuffer.indexOf("\n");
    }
  }

  function clearPending(reason = "Tracker disposed.") {
    const entries = [...pendingWaiters.entries()];
    pendingWaiters.clear();
    latestByType.clear();
    for (const [, waiter] of entries) {
      waiter.reject(new Error(reason));
    }
  }

  function pruneRestartWindow(now) {
    while (restartWindow.length && now - restartWindow[0] > restartWindowMs) {
      restartWindow.shift();
    }
    restartCount = restartWindow.length;
  }

  function noteRestartAttempt() {
    const now = nowTs();
    restartWindow.push(now);
    pruneRestartWindow(now);
  }

  function isRecoveryBudgetAvailable() {
    const now = nowTs();
    pruneRestartWindow(now);
    return restartWindow.length < maxRestartsPerMinute;
  }

  async function cleanupFrames() {
    const paths = [...framePathsById.values()];
    framePathsById.clear();
    queueDepth = 0;
    await Promise.all(paths.map((p) => rm(p, { force: true }).catch(() => undefined)));
  }

  async function ensureServer() {
    if (server) return;
    await mkdir(tempRoot, { recursive: true });
    await mkdir(dataRoot, { recursive: true });
    pipeName = `\\\\.\\pipe\\monkers_tracker_${process.pid}_${Date.now()}`;
    server = net.createServer((conn) => {
      socket = conn;
      socketBuffer = "";
      conn.on("data", onSocketData);
      conn.on("close", () => {
        socket = null;
        if (!stopping && running && sessionId) {
          recordEvent("warn", "tracker_error", "PIPE_DISCONNECTED", "Tracker pipe disconnected.", true);
          triggerAutoRecovery("PIPE_DISCONNECTED").catch(() => undefined);
        }
      });
      conn.on("error", (error) => {
        recordEvent("warn", "tracker_error", "PIPE_CONN_ERROR", error.message || String(error), true);
      });
    });

    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(pipeName, () => {
        server?.off("error", reject);
        resolve();
      });
    });
  }

  function waitForSocketConnection(timeoutMs = requestTimeoutMs) {
    return new Promise((resolve, reject) => {
      const start = nowTs();
      const check = () => {
        if (socket && !socket.destroyed && socket.writable) return resolve(true);
        if (nowTs() - start > timeoutMs) return reject(new Error("Tracker sidecar did not connect."));
        setTimeout(check, 40);
      };
      check();
    });
  }

  async function recyclePipeAndSidecar(reason = "RECYCLE") {
    recordEvent("warn", "tracker_error", "PIPE_RECYCLE", `Recycling sidecar (${reason}).`, true, { reason });
    if (socket && !socket.destroyed) {
      socket.destroy();
    }
    socket = null;
    if (sidecarProc && !sidecarProc.killed) {
      sidecarProc.kill();
      await sleep(40);
    }
    sidecarProc = null;
    await launchSidecar();
    await waitForSocketConnection(requestTimeoutMs);
  }

  async function initializeSessionOverPipe(configPayload, reasonCode = "INIT") {
    const maxInitAttempts = 3;
    let lastError = null;

    for (let attempt = 1; attempt <= maxInitAttempts; attempt += 1) {
      sessionId = randomUUID();
      latestByType.delete("READY");
      latestByType.delete("MODEL_STATUS");
      latestByType.delete("LEARNING_STATUS");

      try {
        await waitForSocketConnection(Math.min(requestTimeoutMs, 4000));
        sendMessage({
          type: "INIT",
          sessionId,
          payload: {
            config: { ...configPayload }
          }
        });

        await waitFor("READY", requestTimeoutMs);
        const modelStatus = await waitFor("MODEL_STATUS", requestTimeoutMs);
        return { modelStatus };
      } catch (error) {
        lastError = error;
        recordEvent(
          "warn",
          "tracker_error",
          "INIT_ATTEMPT_FAILED",
          error.message || String(error),
          true,
          { attempt, reasonCode }
        );
        if (attempt < maxInitAttempts) {
          await sleep(80);
          await recyclePipeAndSidecar(`${reasonCode}_attempt_${attempt}`);
        }
      }
    }

    throw lastError || new Error("Unable to initialize tracker session.");
  }

  async function resolveSidecarLaunch() {
    const args = [
      "--pipe",
      pipeName,
      "--model-root",
      modelRoot,
      "--data-root",
      dataRoot
    ];
    const forcedBin = process.env.MONKERS_SIDECAR_BIN;
    if (forcedBin) {
      return {
        command: forcedBin,
        args,
        mode: "forced_binary"
      };
    }

    if (await fileExists(sidecarExePath)) {
      return {
        command: sidecarExePath,
        args,
        mode: "native_exe"
      };
    }

    if (await fileExists(sidecarPath)) {
      return {
        command: process.env.MONKERS_PYTHON || "python",
        args: [sidecarPath, ...args],
        mode: "python_script"
      };
    }

    throw new Error("No tracker sidecar binary or script was found.");
  }

  async function launchSidecar() {
    if (sidecarProc && !sidecarProc.killed) return;
    const launch = await resolveSidecarLaunch();
    sidecarProc = spawn(launch.command, launch.args, {
      cwd: appRoot,
      windowsHide: true,
      env: {
        ...process.env,
        PYTHONWARNINGS: process.env.PYTHONWARNINGS || "ignore::FutureWarning"
      },
      stdio: ["ignore", "pipe", "pipe"]
    });

    recordEvent("info", "tracker_state", "SIDECAR_LAUNCH", `Starting sidecar (${launch.mode}).`, true, {
      mode: launch.mode
    });

    sidecarProc.stdout?.on("data", (chunk) => {
      const lines = String(chunk || "").split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
      for (const line of lines) {
        recordEvent("info", "tracker_state", "SIDECAR_LOG", line, true);
      }
    });

    sidecarProc.stderr?.on("data", (chunk) => {
      const lines = String(chunk || "").split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
      for (const line of lines) {
        if (isBenignPythonWarning(line)) {
          recordEvent("info", "tracker_state", "SIDECAR_STDERR_SUPPRESSED", line, true);
          continue;
        }
        recordEvent("warn", "tracker_error", "SIDECAR_STDERR", line, true);
      }
    });

    sidecarProc.on("error", (error) => {
      lastErrorCode = "SIDECAR_LAUNCH_FAILED";
      state = "fatal";
      fatal = true;
      running = false;
      recordEvent("error", "tracker_error", "SIDECAR_LAUNCH_FAILED", error.message || String(error), false);
      rejectPending("READY", error);
      rejectPending("MODEL_STATUS", error);
    });

    sidecarProc.on("exit", (code, signal) => {
      const expectedStop = stopping;
      running = false;
      const recoverable = code === 0;
      recordEvent(
        recoverable ? "info" : "error",
        "tracker_state",
        recoverable ? "SIDECAR_EXIT" : "SIDECAR_CRASH",
        `Sidecar exited (code=${code}, signal=${signal || "none"})`,
        recoverable
      );
      sidecarProc = null;
      if (!recoverable) {
        state = "fatal";
        fatal = true;
        lastErrorCode = "SIDECAR_CRASH";
      }
      emitter.emit("tracker_event", {
        type: "tracker_state",
        payload: getHealth()
      });
      if (!recoverable && !expectedStop && sessionId) {
        triggerAutoRecovery("SIDECAR_CRASH").catch(() => undefined);
      }
    });
  }

  async function triggerAutoRecovery(reason = "RECOVERY") {
    if (stopping || autoRecovering) return false;
    if (!sessionId) return false;

    if (!isRecoveryBudgetAvailable()) {
      markTrackerUnusable("RECOVERY_BUDGET_EXCEEDED", "Auto-recovery budget exceeded.", {
        reason,
        restartCount
      });
      return false;
    }

    autoRecovering = true;
    running = false;
    state = "recovering";
    emitter.emit("tracker_event", {
      type: "tracker_state",
      payload: {
        ...getHealth(),
        reason
      }
    });

    try {
      noteRestartAttempt();
      await cleanupFrames();

      await recyclePipeAndSidecar(reason);
      const { modelStatus } = await initializeSessionOverPipe(lastSessionConfig, "RECOVERY_INIT");
      if (!modelStatus?.ready) {
        markTrackerUnusable(
          String(modelStatus?.code || "MODEL_RUNTIME_DEGRADED"),
          String(modelStatus?.message || "Model became unavailable after recovery."),
          modelStatus || {}
        );
        return false;
      }

      fatal = false;
      state = "healthy";
      running = true;
      modelReady = true;
      lastErrorCode = "";
      emitter.emit("tracker_event", {
        type: "tracker_state",
        payload: {
          ...getHealth(),
          recoveredFrom: reason
        }
      });
      recordEvent("info", "tracker_state", "RECOVERY_SUCCESS", `Recovered tracker after ${reason}.`, true);
      return true;
    } catch (error) {
      markTrackerUnusable("AUTO_RECOVERY_FAILED", error.message || String(error), {
        reason
      });
      return false;
    } finally {
      autoRecovering = false;
    }
  }

  async function startSession(config = {}) {
    if (running && sessionId && modelReady) return getHealth();
    await ensureServer();

    lastSessionConfig = {
      cameraId: config.cameraId || null,
      width: Number(config.width || 640),
      height: Number(config.height || 480),
      fps: Number(config.fps || 24)
    };

    noteRestartAttempt();
    fatal = false;
    state = "recovering";
    stopping = false;
    modelReady = false;
    modelMode = "unknown";
    modelVersion = "none";

    await launchSidecar();

    const socketReady = await waitForSocketConnection(requestTimeoutMs);
    if (!socketReady) throw new Error("Tracker pipe unavailable.");

    await cleanupFrames();
    lastErrorCode = "";
    lastHealthAt = nowTs();
    lastResultAt = nowTs();

    const { modelStatus } = await initializeSessionOverPipe(lastSessionConfig, "START_SESSION").catch((error) => {
      markTrackerUnusable("TRACKER_UNUSABLE", "Tracker model readiness timeout.", {
        message: error.message
      });
      throw error;
    });

    if (!modelStatus?.ready) {
      markTrackerUnusable(
        String(modelStatus?.code || "MODEL_INIT_FAILED"),
        String(modelStatus?.message || "Tracker model initialization failed."),
        modelStatus || {}
      );
      throw new Error(String(modelStatus?.message || "Tracker model initialization failed."));
    }

    running = true;
    state = "healthy";
    modelReady = true;
    modelMode = String(modelStatus.mode || modelStatus.modelMode || "ready");
    if (modelStatus.modelVersion) {
      modelVersion = String(modelStatus.modelVersion);
    }

    await setLearningEnabled(learningEnabled).catch(() => undefined);
    emitter.emit("tracker_event", {
      type: "tracker_state",
      payload: getHealth()
    });
    return getHealth();
  }

  async function pushFrame(frameMeta = {}) {
    if (!running || !sessionId) {
      throw new Error("Tracker session is not running.");
    }
    const frameId = Number(frameMeta.frameId || 0);
    if (!frameId) throw new Error("frameId is required.");
    const ts = Number(frameMeta.timestamp || nowTs());

    if (queueDepth >= Math.max(1, maxQueueDepth)) {
      droppedFrames += 1;
      return {
        accepted: false,
        queueDepth,
        droppedFrames
      };
    }

    const bytes = decodeDataUrl(frameMeta.imageDataUrl);
    const fileName = `${sanitizeName(`frame_${frameId}_${ts}`)}.jpg`;
    const filePath = path.join(tempRoot, fileName);
    await writeFile(filePath, bytes);

    framePathsById.set(frameId, filePath);
    queueDepth += 1;

    try {
      sendMessage({
        type: "FRAME",
        sessionId,
        payload: {
          frameId,
          timestamp: ts,
          sharedMemoryKey: filePath
        }
      });
    } catch (error) {
      framePathsById.delete(frameId);
      queueDepth = Math.max(0, queueDepth - 1);
      await rm(filePath, { force: true }).catch(() => undefined);
      lastErrorCode = "FRAME_SEND_FAILED";
      recordEvent("warn", "tracker_error", "FRAME_SEND_FAILED", error.message || String(error), true);
      triggerAutoRecovery("FRAME_SEND_FAILED").catch(() => undefined);
      throw error;
    }

    return {
      accepted: true,
      queueDepth,
      droppedFrames
    };
  }

  async function submitDetectionFeedback(payload = {}) {
    if (!learningEnabled) {
      return {
        ok: false,
        reason: "learning_disabled",
        status: {
          ...learningStatus,
          enabled: false
        }
      };
    }
    if (!running || !sessionId) {
      return {
        ok: false,
        reason: "tracker_not_running"
      };
    }
    latestByType.delete("LEARNING_STATUS");
    sendMessage({
      type: "FEEDBACK",
      sessionId,
      payload
    });
    const status = await waitFor("LEARNING_STATUS", 8000);
    return {
      ok: true,
      status
    };
  }

  async function getLearningStatus() {
    if (!running || !sessionId) {
      return {
        ...learningStatus,
        enabled: learningEnabled
      };
    }
    latestByType.delete("LEARNING_STATUS");
    sendMessage({
      type: "GET_LEARNING_STATUS",
      sessionId,
      payload: {
        ts: nowTs()
      }
    });
    return waitFor("LEARNING_STATUS", 5000);
  }

  function getLearningEnabled() {
    return Boolean(learningEnabled);
  }

  async function setLearningEnabled(enabled) {
    const next = Boolean(enabled);
    learningEnabled = next;

    if (!running || !sessionId) {
      learningStatus = {
        ...learningStatus,
        enabled: next
      };
      return {
        ok: true,
        enabled: next
      };
    }

    latestByType.delete("LEARNING_STATUS");
    sendMessage({
      type: "SET_LEARNING_ENABLED",
      sessionId,
      payload: {
        enabled: next,
        ts: nowTs()
      }
    });
    const status = await waitFor("LEARNING_STATUS", 5000).catch(() => ({
      ...learningStatus,
      enabled: next
    }));
    learningStatus = {
      ...learningStatus,
      ...status,
      enabled: next
    };
    return {
      ok: true,
      enabled: next,
      status: learningStatus
    };
  }

  async function exportLearningSnapshot() {
    if (!running || !sessionId) {
      return {
        ok: false,
        reason: "tracker_not_running"
      };
    }
    latestByType.delete("TRAIN_STATUS");
    sendMessage({
      type: "EXPORT_LEARNING_SNAPSHOT",
      sessionId,
      payload: {
        ts: nowTs()
      }
    });
    return waitFor("TRAIN_STATUS", 12000);
  }

  async function stopSession() {
    if (!sessionId) return getHealth();
    stopping = true;
    try {
      if (socket && !socket.destroyed) {
        sendMessage({
          type: "STOP",
          sessionId,
          payload: { ts: nowTs() }
        });
      }
    } catch {
      // Ignore stop send errors.
    }
    running = false;
    state = "cold_start";
    sessionId = null;
    autoRecovering = false;
    modelReady = false;
    modelMode = "unknown";
    await cleanupFrames();
    if (sidecarProc && !sidecarProc.killed) {
      sidecarProc.kill();
    }
    sidecarProc = null;
    stopping = false;
    return getHealth();
  }

  async function ping() {
    if (!socket || socket.destroyed) throw new Error("Tracker socket unavailable.");
    sendMessage({
      type: "PING",
      sessionId,
      payload: { ts: nowTs() }
    });
    return waitFor("PONG", 3000);
  }

  async function exportDiagnostics() {
    const payload = {
      exportedAt: nowTs(),
      health: getHealth(),
      learningStatus,
      events
    };
    const outPath = path.join(tempRoot, `diagnostics-${Date.now()}.json`);
    await mkdir(tempRoot, { recursive: true });
    await writeFile(outPath, JSON.stringify(payload, null, 2), "utf8");
    const check = await readFile(outPath, "utf8");
    return {
      path: outPath,
      size: Buffer.byteLength(check, "utf8"),
      health: payload.health
    };
  }

  async function exportSupportPack(context = {}) {
    const supportRoot = path.join(dataRoot, "support");
    const payload = buildSupportPackPayload({
      exportedAt: nowTs(),
      profile: context.profile,
      appVersion: context.appVersion,
      settings: context.settings || {},
      health: getHealth(),
      learningStatus: {
        ...learningStatus,
        enabled: Boolean(learningEnabled)
      },
      events: getRecentEvents(200)
    });

    const outPath = path.join(supportRoot, `support-pack-${Date.now()}.json`);
    await mkdir(supportRoot, { recursive: true });
    await writeFile(outPath, JSON.stringify(payload, null, 2), "utf8");
    return {
      ok: true,
      path: outPath,
      size: Buffer.byteLength(JSON.stringify(payload), "utf8")
    };
  }

  async function dispose() {
    await stopSession();
    clearPending("Tracker manager disposed.");
    if (socket && !socket.destroyed) {
      socket.destroy();
    }
    socket = null;
    if (sidecarProc && !sidecarProc.killed) {
      sidecarProc.kill();
    }
    sidecarProc = null;
    if (server) {
      await new Promise((resolve) => server.close(() => resolve(true)));
      server = null;
    }
    await cleanupFrames();
  }

  return {
    startSession,
    stopSession,
    pushFrame,
    submitDetectionFeedback,
    getLearningStatus,
    getLearningEnabled,
    setLearningEnabled,
    exportLearningSnapshot,
    exportSupportPack,
    getHealth,
    ping,
    exportDiagnostics,
    getRecentEvents,
    dispose,
    on(event, handler) {
      emitter.on(event, handler);
      return () => emitter.off(event, handler);
    }
  };
}
