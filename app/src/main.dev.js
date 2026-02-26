import {
  APP_META,
  CALIBRATION_CONFIG,
  CAMERA_CONFIG,
  DIAGNOSTICS_CONFIG,
  GATEWAY_CONFIG,
  GESTURE_KEYS,
  GESTURE_META,
  IPC_CONFIG,
  LEARNING_CONFIG,
  RECOVERY_CONFIG,
  RECOGNITION_CONFIG,
  SIDE_CAR_CONFIG,
  UI_CONFIG
} from "./config.js";
import { loadMemeAssets, summarizeGestureAssets } from "./assets/memeLibrary.js";
import { createErrorStore } from "./diagnostics/errorStore.js";
import { createGestureMappingPanel } from "./ui/gestureMappingPanel.js";
import { createHomeGate } from "./ui/homeGate.js";
import { createMiniGestureWindow } from "./ui/miniGestureWindow.js";
import { createStatusPanel } from "./ui/statusPanel.js";
import { lerp } from "./utils/math.js";
import { createFeedbackPanel } from "./ui/feedbackPanel.js";
import { blendGestureScores, normalizeTrackerFrameMeta } from "./vision/featureAdapter.js";
import { createLearningBridge } from "./vision/learningBridge.js";
import { createHandsController } from "./vision/handsController.js";
import { createSidecarController } from "./vision/sidecarController.js";
import { evaluateGestureByKey } from "./vision/poseDetector.js";
import {
  buildThresholds,
  createGestureRecognizer,
  loadCalibration,
  saveCalibration
} from "./vision/gestureRecognizer.js";

const homePageEl = document.getElementById("home-page");
const homeBannerEl = document.getElementById("home-banner");
const homeLogoEl = document.getElementById("home-logo");
const heroLogoEl = document.getElementById("hero-logo");
const enterBtn = document.getElementById("enter-btn");
const rememberHomeToggleEl = document.getElementById("home-remember-toggle");

const videoEl = document.getElementById("input-video");
const canvasEl = document.getElementById("overlay-canvas");
const miniWindowHostEl = document.getElementById("mini-window-host");

const cameraSelect = document.getElementById("camera-select");
const refreshBtn = document.getElementById("refresh-btn");
const startBtn = document.getElementById("start-btn");
const stopBtn = document.getElementById("stop-btn");
const calibrateBtn = document.getElementById("calibrate-btn");
const tutorialBtn = document.getElementById("tutorial-btn");
const clearHistoryBtn = document.getElementById("clear-history-btn");
const debugToggle = document.getElementById("debug-toggle");
const verboseToggle = document.getElementById("verbose-toggle");
const soundToggle = document.getElementById("sound-toggle");

const trackingValueEl = document.getElementById("tracking-value");
const handCountValueEl = document.getElementById("hand-count-value");
const candidateValueEl = document.getElementById("candidate-value");
const activeValueEl = document.getElementById("active-value");
const holdValueEl = document.getElementById("hold-value");
const statusMessageEl = document.getElementById("status-message");

const topConfidenceValueEl = document.getElementById("top-confidence-value");
const releaseTimerValueEl = document.getElementById("release-timer-value");
const assetSourceValueEl = document.getElementById("asset-source-value");
const faceValueEl = document.getElementById("face-value");
const mouthProximityValueEl = document.getElementById("mouth-proximity-value");
const confidenceGapValueEl = document.getElementById("confidence-gap-value");

const detectionsValueEl = document.getElementById("detections-value");
const switchesValueEl = document.getElementById("switches-value");
const uptimeValueEl = document.getElementById("uptime-value");
const recoveriesValueEl = document.getElementById("recoveries-value");
const trackerStateValueEl = document.getElementById("tracker-state-value");
const pipelineValueEl = document.getElementById("pipeline-value");
const latencyValueEl = document.getElementById("latency-value");
const queueDepthValueEl = document.getElementById("queue-depth-value");
const droppedFramesValueEl = document.getElementById("dropped-frames-value");
const restartCountValueEl = document.getElementById("restart-count-value");
const lastErrorCodeValueEl = document.getElementById("last-error-code-value");
const runtimeSourceValueEl = document.getElementById("runtime-source-value");
const learningStatusValueEl = document.getElementById("learning-status-value");
const learningModelValueEl = document.getElementById("learning-model-value");
const learningUpdatesValueEl = document.getElementById("learning-updates-value");
const exportDiagnosticsBtn = document.getElementById("export-diagnostics-btn");
const openGatewayBtn = document.getElementById("open-gateway-btn");
const gestureHistoryEl = document.getElementById("gesture-history");
const errorLogEl = document.getElementById("error-log");
const tutorialWrapEl = document.getElementById("tutorial-wrap");
const tutorialListEl = document.getElementById("tutorial-list");
const mappingPanelEl = document.getElementById("mapping-panel");
const feedbackPanelEl = document.getElementById("feedback-panel");
const debugStripEl = document.getElementById("debug-strip");
const calibrationModalEl = document.getElementById("calibration-modal");
const calibrationStepLabelEl = document.getElementById("calibration-step-label");
const calibrationInstructionEl = document.getElementById("calibration-instruction");
const calibrationProgressFillEl = document.getElementById("calibration-progress-fill");
const calibrationTimeRemainingEl = document.getElementById("calibration-time-remaining");
const calibrationCancelBtn = document.getElementById("calibration-cancel-btn");

const confidenceBarEls = {
  finger_in_mouth: document.getElementById("bar-finger-in-mouth"),
  index_finger_up: document.getElementById("bar-index-finger-up"),
  two_middle_fingers: document.getElementById("bar-two-middle-fingers")
};

const confidencePctEls = {
  finger_in_mouth: document.getElementById("conf-finger-in-mouth"),
  index_finger_up: document.getElementById("conf-index-finger-up"),
  two_middle_fingers: document.getElementById("conf-two-middle-fingers")
};

const statusPanel = createStatusPanel({
  trackingEl: trackingValueEl,
  scoreEl: candidateValueEl,
  holdEl: holdValueEl,
  cooldownEl: handCountValueEl,
  messageEl: statusMessageEl
});

const homeGate = createHomeGate({
  rootEl: homePageEl,
  enterBtn,
  rememberToggle: rememberHomeToggleEl,
  bannerEl: homeBannerEl,
  logoEl: homeLogoEl
});

const miniWindow = createMiniGestureWindow({
  hostEl: miniWindowHostEl,
  transitionMs: 120
});

const recognizer = createGestureRecognizer();

const calibrationOffsets = loadCalibration(localStorage, APP_META.storageKeys.calibration);
let recognitionThresholds = buildThresholds(RECOGNITION_CONFIG.minConfidence, calibrationOffsets);

const mappingPanel = createGestureMappingPanel({
  containerEl: mappingPanelEl,
  onChange: onMappingChange
});

const errorStore = createErrorStore({
  capacity: DIAGNOSTICS_CONFIG.maxEvents
});

const learningBridge = createLearningBridge();

const sidecarController = createSidecarController({
  videoEl,
  canvasEl,
  onFrame: handleTrackingFrame,
  onError: handleTrackerError,
  onTrackerMeta: handleTrackerMetaEvent
});

const fallbackHandsController = createHandsController({
  videoEl,
  canvasEl,
  onFrame: handleTrackingFrame,
  onError: handleTrackerError
});

const feedbackPanel = createFeedbackPanel({
  containerEl: feedbackPanelEl,
  onFeedback: submitFeedbackLabel
});

const runtime = {
  stream: null,
  running: false,
  rafId: null,
  startedAt: performance.now(),
  lastFrameAt: performance.now(),
  soundEnabled: readBooleanSetting(APP_META.storageKeys.soundEnabled, true),
  debugVerbose: readBooleanSetting(APP_META.storageKeys.debugVerbose, false),
  sourceLabel: "--",
  detections: 0,
  switches: 0,
  recoveries: 0,
  history: [],
  errors: [],
  lastErrorStamp: "",
  lastErrorAt: 0,
  activeGestureKey: null,
  mappedAssets: [],
  mappedByGesture: new Map(),
  smoothedConfidences: Object.fromEntries(GESTURE_KEYS.map((key) => [key, 0])),
  lastPipelineRestartAt: 0,
  pipelineRestartInFlight: false,
  staleCheckResumeAt: 0,
  trackerState: "cold_start",
  pipelineSource: "none",
  latencyMs: 0,
  queueDepth: 0,
  droppedFrames: 0,
  sidecarRestartCount: 0,
  lastErrorCode: "none",
  runtimeSource: LEARNING_CONFIG.sourceNames.sidecar,
  learningStatus: {
    enabled: false,
    onlineUpdates: 0,
    periodicTrainRuns: 0,
    modelVersion: "none"
  },
  latestDecisionId: null,
  latestModelReady: false,
  activeStartedAt: 0,
  usingFallback: false,
  lastLearningPollAt: 0
};

const calibration = {
  running: false,
  steps: [],
  stepIndex: 0,
  stepElapsedMs: 0,
  stepWallMs: 0,
  lastFrameTs: 0,
  samples: {},
  gestureSteps: []
};

function readBooleanSetting(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (raw == null) return fallback;
    return raw === "true";
  } catch {
    return fallback;
  }
}

function writeBooleanSetting(key, value) {
  try {
    localStorage.setItem(key, String(Boolean(value)));
  } catch {
    // Ignore storage failures.
  }
}

function formatSeconds(ms) {
  return `${(Math.max(0, ms) / 1000).toFixed(1)}s`;
}

function setCalibrationModalState({ stepLabel, instruction, progress, remainingMs }) {
  if (calibrationStepLabelEl) calibrationStepLabelEl.textContent = stepLabel || "";
  if (calibrationInstructionEl) calibrationInstructionEl.textContent = instruction || "";
  if (calibrationProgressFillEl) {
    calibrationProgressFillEl.style.width = `${Math.round(Math.min(Math.max(progress || 0, 0), 1) * 100)}%`;
  }
  if (calibrationTimeRemainingEl) {
    calibrationTimeRemainingEl.textContent = `Time left: ${formatSeconds(remainingMs || 0)}`;
  }
}

function showCalibrationModal() {
  calibrationModalEl?.classList.remove("hidden");
}

function hideCalibrationModal() {
  calibrationModalEl?.classList.add("hidden");
  setCalibrationModalState({
    stepLabel: "",
    instruction: "",
    progress: 0,
    remainingMs: 0
  });
}

function cancelCalibration(message = "Calibration canceled.") {
  if (!calibration.running) return;
  calibration.running = false;
  calibrateBtn.disabled = false;
  hideCalibrationModal();
  statusPanel.set({ message });
}

function clampValue(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

function quantile(values, q) {
  if (!Array.isArray(values) || !values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.floor(clampValue(q, 0, 1) * (sorted.length - 1));
  return Number(sorted[idx] || 0);
}

function calibrationStepLabel(stepKey, stepIndex, totalSteps) {
  if (stepKey === "__neutral__") return `Step ${stepIndex + 1}/${totalSteps}: Baseline`;
  return `Step ${stepIndex + 1}/${totalSteps}: ${labelForGesture(stepKey)}`;
}

function calibrationStepDuration(stepKey) {
  return stepKey === "__neutral__" ? CALIBRATION_CONFIG.neutralStepDurationMs : CALIBRATION_CONFIG.sampleDurationMs;
}

function deriveAdaptiveCalibrationOffset(gestureKey) {
  const base = Number(RECOGNITION_CONFIG.minConfidence[gestureKey] || 0.4);
  const neutralSamples = calibration.samples?.__neutral__?.[gestureKey] || [];
  const gestureSamples = calibration.samples?.[gestureKey] || [];

  const noiseP95 = quantile(neutralSamples, 0.95);
  const signalP72 = quantile(gestureSamples, 0.72);
  const signalP55 = quantile(gestureSamples, 0.55);

  if (!gestureSamples.length) return Number(calibrationOffsets[gestureKey] || 0);

  const lower = Math.max(base * 0.9, noiseP95 + 0.09);
  const upperRaw = signalP72 > 0 ? signalP72 - 0.05 : lower + 0.08;
  const upper = Math.max(lower + 0.03, upperRaw);
  const target = clampValue(signalP55 > 0 ? signalP55 - 0.02 : upper, lower, upper);
  const threshold = clampValue(target, 0.18, 0.92);
  return clampValue(threshold - base, CALIBRATION_CONFIG.minOffset, CALIBRATION_CONFIG.maxOffset);
}

function ensureAudioContext() {
  if (!globalThis.AudioContext && !globalThis.webkitAudioContext) return null;
  if (!ensureAudioContext.ctx) {
    const Ctor = globalThis.AudioContext || globalThis.webkitAudioContext;
    ensureAudioContext.ctx = new Ctor();
  }
  return ensureAudioContext.ctx;
}

function playCue(kind) {
  if (!runtime.soundEnabled) return;
  const ctx = ensureAudioContext();
  if (!ctx) return;

  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.connect(gain);
  gain.connect(ctx.destination);

  const freq = kind === "switch" ? 920 : kind === "release" ? 520 : 740;
  osc.frequency.value = freq;
  gain.gain.value = 0.001;
  gain.gain.exponentialRampToValueAtTime(0.08, ctx.currentTime + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.12);
  osc.start();
  osc.stop(ctx.currentTime + 0.12);
}

function formatUptime(ms) {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}m ${seconds}s`;
}

function labelForGesture(key) {
  return GESTURE_META[key]?.label || "none";
}

function updateAnalyticsUi(now = performance.now()) {
  detectionsValueEl.textContent = String(runtime.detections);
  switchesValueEl.textContent = String(runtime.switches);
  uptimeValueEl.textContent = formatUptime(now - runtime.startedAt);
  if (recoveriesValueEl) recoveriesValueEl.textContent = String(runtime.recoveries);
  updateTrackerDiagnosticsUi();
  updateLearningUi();
}

function updateHistoryUi() {
  gestureHistoryEl.innerHTML = "";
  if (!runtime.history.length) {
    const item = document.createElement("li");
    item.textContent = "No detections yet.";
    gestureHistoryEl.appendChild(item);
    return;
  }

  for (const line of runtime.history) {
    const item = document.createElement("li");
    item.textContent = line;
    gestureHistoryEl.appendChild(item);
  }
}

function updateErrorLogUi() {
  if (!errorLogEl) return;
  errorLogEl.innerHTML = "";
  if (!runtime.errors.length) {
    const item = document.createElement("li");
    item.textContent = "No errors yet.";
    errorLogEl.appendChild(item);
    return;
  }

  for (const line of runtime.errors) {
    const item = document.createElement("li");
    item.textContent = line;
    errorLogEl.appendChild(item);
  }
}

function extractErrorMessage(errorLike) {
  if (errorLike instanceof Error) return errorLike.message;
  if (typeof errorLike === "string") return errorLike;
  if (errorLike && typeof errorLike === "object" && typeof errorLike.message === "string") return errorLike.message;
  return String(errorLike);
}

function logRuntimeError(source, errorLike, { recoverable = false, code = "RUNTIME_ERROR", meta = {} } = {}) {
  const now = Date.now();
  const stamp = new Date(now).toLocaleTimeString();
  const message = extractErrorMessage(errorLike);
  const normalized = `${source}:${code}:${message}`;
  if (runtime.lastErrorStamp === normalized && now - runtime.lastErrorAt < 1800) {
    return;
  }

  runtime.lastErrorStamp = normalized;
  runtime.lastErrorAt = now;
  runtime.lastErrorCode = code;
  runtime.errors.unshift(`${stamp} [${recoverable ? "soft" : "hard"}] ${source}/${code}: ${message}`);
  runtime.errors = runtime.errors.slice(0, DIAGNOSTICS_CONFIG.uiRecentEvents);
  errorStore.push({
    ts: now,
    level: recoverable ? "warn" : "error",
    source,
    code,
    message,
    recoverable,
    meta
  });
  updateErrorLogUi();
}

function updateTrackerDiagnosticsUi() {
  if (trackerStateValueEl) trackerStateValueEl.textContent = runtime.trackerState;
  if (pipelineValueEl) pipelineValueEl.textContent = runtime.pipelineSource;
  if (latencyValueEl) latencyValueEl.textContent = `${Math.round(runtime.latencyMs)} ms`;
  if (queueDepthValueEl) queueDepthValueEl.textContent = String(runtime.queueDepth);
  if (droppedFramesValueEl) droppedFramesValueEl.textContent = String(runtime.droppedFrames);
  if (restartCountValueEl) restartCountValueEl.textContent = String(runtime.sidecarRestartCount);
  if (lastErrorCodeValueEl) lastErrorCodeValueEl.textContent = runtime.lastErrorCode || "none";
  if (runtimeSourceValueEl) runtimeSourceValueEl.textContent = runtime.runtimeSource || LEARNING_CONFIG.sourceNames.sidecar;
}

function updateLearningUi() {
  if (learningStatusValueEl) {
    learningStatusValueEl.textContent = runtime.learningStatus.enabled ? "active" : "idle";
  }
  if (learningModelValueEl) {
    learningModelValueEl.textContent = runtime.learningStatus.modelVersion || "none";
  }
  if (learningUpdatesValueEl) {
    learningUpdatesValueEl.textContent = String(runtime.learningStatus.onlineUpdates || 0);
  }
}

function applyLearningStatus(payload = {}) {
  runtime.learningStatus = {
    ...runtime.learningStatus,
    ...(payload && typeof payload === "object" ? payload : {})
  };
  updateLearningUi();
}

function applyTrackerHealth(payload = {}) {
  runtime.trackerState = String(payload.state || runtime.trackerState || "unknown");
  runtime.queueDepth = Number(payload.queueDepth ?? runtime.queueDepth ?? 0);
  runtime.droppedFrames = Number(payload.droppedFrames ?? runtime.droppedFrames ?? 0);
  runtime.sidecarRestartCount = Number(payload.restartCount ?? runtime.sidecarRestartCount ?? 0);
  runtime.lastErrorCode = String(payload.lastErrorCode || runtime.lastErrorCode || "none");
  if (payload.modelReady !== undefined) {
    runtime.latestModelReady = Boolean(payload.modelReady);
  }
  if (payload.modelVersion) {
    runtime.learningStatus.modelVersion = String(payload.modelVersion);
  }
  updateTrackerDiagnosticsUi();
  updateLearningUi();
}

async function activateFallbackTracking(reason = "tracker_unavailable") {
  if (runtime.usingFallback) return;
  runtime.usingFallback = true;
  runtime.runtimeSource = LEARNING_CONFIG.sourceNames.fallback;
  runtime.pipelineSource = LEARNING_CONFIG.sourceNames.fallback;
  runtime.trackerState = "fallback";
  sidecarController.stop().catch(() => undefined);
  fallbackHandsController.setDebug(Boolean(debugToggle.checked));
  fallbackHandsController.start();
  statusPanel.set({
    tracking: "fallback",
    message: `Fallback tracking active (${reason}).`
  });
  updateTrackerDiagnosticsUi();
}

function handleTrackerMetaEvent(event) {
  if (!event || typeof event !== "object") return;
  const type = String(event.type || "");
  const payload = event.payload || {};

  if (type === "tracker_state" || type === "tracker_health") {
    applyTrackerHealth(payload);
    if (payload.source) {
      runtime.pipelineSource = String(payload.source);
    }
    if (payload.latencyMs !== undefined) {
      runtime.latencyMs = Number(payload.latencyMs || 0);
    }
    updateTrackerDiagnosticsUi();
    return;
  }

  if (type === "tracker_model_status") {
    runtime.latestModelReady = Boolean(payload.ready);
    if (payload.modelVersion) {
      runtime.learningStatus.modelVersion = String(payload.modelVersion);
    }
    if (!runtime.latestModelReady && runtime.running) {
      activateFallbackTracking(payload.code || "MODEL_RUNTIME_DEGRADED");
    }
    updateLearningUi();
    return;
  }

  if (type === "learning_status") {
    applyLearningStatus(payload);
    return;
  }

  if (type === "tracker_fallback_required") {
    activateFallbackTracking(payload.reason || "TRACKER_UNUSABLE");
    return;
  }

  if (type === "tracker_error") {
    const recoverable = Boolean(payload.recoverable);
    const code = String(payload.code || "TRACKER_ERROR");
    logRuntimeError("sidecar", payload.message || "Tracker error", {
      recoverable,
      code,
      meta: payload
    });
    applyTrackerHealth(payload);
    if (!recoverable) {
      activateFallbackTracking(code);
    }
  }
}

function handleTrackerError(payload) {
  const recoverable = payload?.recoverable !== false;
  const source = payload?.stage || "sidecar";
  const code = String(payload?.code || "TRACKER_PIPELINE_ERROR");
  const details = payload?.error ?? payload;
  logRuntimeError(source, details, {
    recoverable,
    code,
    meta: payload
  });

  if (!recoverable) {
    activateFallbackTracking(code);
    return;
  }

  statusPanel.set({
    tracking: runtime.running ? "recovering" : "error",
    message: `Sidecar recovering (${code}).`
  });
}

function pushHistory(gestureKey) {
  const now = new Date();
  const stamp = now.toLocaleTimeString();
  runtime.history.unshift(`${stamp} - ${labelForGesture(gestureKey)}`);
  runtime.history = runtime.history.slice(0, UI_CONFIG.maxHistory);
  updateHistoryUi();
}

function setSoundEnabled(enabled) {
  runtime.soundEnabled = Boolean(enabled);
  soundToggle.checked = runtime.soundEnabled;
  writeBooleanSetting(APP_META.storageKeys.soundEnabled, runtime.soundEnabled);
}

function setVerboseDebug(enabled) {
  runtime.debugVerbose = Boolean(enabled);
  verboseToggle.checked = runtime.debugVerbose;
  debugStripEl.classList.toggle("hidden", !runtime.debugVerbose);
  writeBooleanSetting(APP_META.storageKeys.debugVerbose, runtime.debugVerbose);
}

async function exportDiagnosticsReport() {
  try {
    const trackerExport = await sidecarController.exportDiagnostics();
    const localExport = errorStore.exportJson();
    const summary = trackerExport?.path
      ? `Tracker diagnostics exported to ${trackerExport.path}`
      : "Tracker diagnostics exported.";
    statusPanel.set({
      message: `${summary} Local events size ${localExport.length} bytes.`
    });
    logRuntimeError("diagnostics", "Diagnostics export successful", {
      recoverable: true,
      code: "DIAGNOSTICS_EXPORTED"
    });
  } catch (error) {
    logRuntimeError("diagnostics", error, {
      recoverable: false,
      code: "DIAGNOSTICS_EXPORT_FAILED"
    });
    statusPanel.set({
      tracking: "error",
      message: "Failed to export diagnostics."
    });
  }
}

async function exportLearningSnapshotReport() {
  try {
    const exported = await learningBridge.exportSnapshot();
    if (exported?.ok === false) {
      statusPanel.set({ message: `Learning snapshot skipped: ${exported.reason}` });
      return;
    }
    statusPanel.set({
      message: `Learning snapshot exported to ${exported.path || "local data directory"}.`
    });
  } catch (error) {
    logRuntimeError("learning", error, {
      recoverable: false,
      code: "LEARNING_SNAPSHOT_EXPORT_FAILED"
    });
  }
}

async function submitFeedbackLabel(payload) {
  try {
    const result = await learningBridge.submitFeedback(payload);
    if (result?.status) {
      applyLearningStatus(result.status);
    } else if (result?.ok && result?.status == null) {
      const latest = await learningBridge.getStatus();
      applyLearningStatus(latest);
    }
    return result;
  } catch (error) {
    logRuntimeError("learning", error, {
      recoverable: true,
      code: "LEARNING_FEEDBACK_FAILED"
    });
    return {
      ok: false,
      reason: "feedback_failed"
    };
  }
}

function setRunning(next) {
  runtime.running = next;
  if (!next) {
    runtime.pipelineRestartInFlight = false;
    runtime.staleCheckResumeAt = 0;
  }
  stopBtn.disabled = !next;
}

function clearStream() {
  if (!runtime.stream) return;
  runtime.stream.getTracks().forEach((track) => track.stop());
  runtime.stream = null;
  videoEl.srcObject = null;
}

function applyMappedAssets(mappedAssets) {
  runtime.mappedAssets = mappedAssets;
  runtime.mappedByGesture = new Map();
  for (const item of mappedAssets) {
    const key = item.selectedGestureKey;
    if (!key || key === "ignore") continue;
    if (!GESTURE_KEYS.includes(key)) continue;
    if (!runtime.mappedByGesture.has(key)) {
      runtime.mappedByGesture.set(key, item);
    }
  }

  renderTutorial();
  refreshStartAvailability();
}

function refreshStartAvailability() {
  const unresolved = mappingPanel.hasUnresolved();
  const hasPlayable = runtime.mappedByGesture.size > 0;
  startBtn.disabled = runtime.running || unresolved || !hasPlayable;

  if (unresolved) {
    statusPanel.set({
      message: "Map all unknown files in Gesture Mapping before starting."
    });
  } else if (!hasPlayable) {
    statusPanel.set({
      message: "No playable mapped gesture assets found."
    });
  }
}

function renderTutorial() {
  tutorialListEl.innerHTML = "";
  const entries = [...runtime.mappedByGesture.entries()];
  if (!entries.length) {
    const li = document.createElement("li");
    li.textContent = "No mapped gestures yet.";
    tutorialListEl.appendChild(li);
    return;
  }

  for (const [gestureKey, asset] of entries) {
    const meta = GESTURE_META[gestureKey];
    if (!meta) continue;
    const li = document.createElement("li");
    li.textContent = `${meta.label}: ${meta.instruction} (${asset.fileName})`;
    tutorialListEl.appendChild(li);
  }

  if (!tutorialListEl.children.length) {
    const li = document.createElement("li");
    li.textContent = "No mapped gestures yet.";
    tutorialListEl.appendChild(li);
  }
}

function onMappingChange({ mappedAssets, unresolved }) {
  applyMappedAssets(mappedAssets);
  const summary = summarizeGestureAssets(mappedAssets);
  if (unresolved > 0) {
    statusPanel.set({
      message: `${unresolved} file(s) still need mapping.`
    });
  } else if (summary.mapped === 0) {
    statusPanel.set({
      message: "No active gesture mappings. Set each file to Auto or a gesture key."
    });
  } else {
    statusPanel.set({
      message: `${summary.mapped} mapped, ${summary.ignored} ignored. Ready to track.`
    });
  }
}

function setBrandingImages({ bannerImage, logoImage }) {
  if (bannerImage) homeBannerEl.src = bannerImage;
  if (logoImage) {
    homeLogoEl.src = logoImage;
    heroLogoEl.src = logoImage;
  }
  homeGate.setBranding({ bannerUrl: bannerImage, logoUrl: logoImage });
}

async function loadAssets() {
  const assets = await loadMemeAssets();
  runtime.sourceLabel = assets.source;
  assetSourceValueEl.textContent = assets.source;
  setBrandingImages({
    bannerImage: assets.bannerImage,
    logoImage: assets.logoImage
  });
  mappingPanel.setAssets(assets.gestureImages);
}

async function requestCameraBootstrap() {
  try {
    const bootstrap = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
    bootstrap.getTracks().forEach((track) => track.stop());
  } catch {
    // Continue; some systems still enumerate without bootstrap.
  }
}

async function refreshCameraList() {
  await requestCameraBootstrap();
  const devices = await navigator.mediaDevices.enumerateDevices();
  const cameras = devices.filter((device) => device.kind === "videoinput");

  cameraSelect.innerHTML = "";
  if (!cameras.length) {
    const option = document.createElement("option");
    option.value = "";
    option.textContent = "No camera found";
    cameraSelect.appendChild(option);
    statusPanel.set({ message: "No webcam found. Connect a camera and refresh." });
    return;
  }

  for (const camera of cameras) {
    const option = document.createElement("option");
    option.value = camera.deviceId;
    option.textContent = camera.label || `Camera ${cameraSelect.length + 1}`;
    cameraSelect.appendChild(option);
  }
}

function computeGestureConfidences(landmarksList, context = {}) {
  const confidences = {};
  const debugPayload = {};

  for (const key of GESTURE_KEYS) {
    if (!runtime.mappedByGesture.has(key)) {
      confidences[key] = 0;
      continue;
    }
    const result = evaluateGestureByKey(key, landmarksList, context);
    confidences[key] = result.confidence;
    debugPayload[key] = result;
  }

  return { confidences, debugPayload };
}

function smoothGestureConfidences(confidences) {
  const smoothed = {};
  const alpha = RECOGNITION_CONFIG.confidenceSmoothingAlpha;
  for (const key of GESTURE_KEYS) {
    const previous = Number(runtime.smoothedConfidences[key] || 0);
    const next = Number(confidences[key] || 0);
    const value = lerp(previous, next, alpha);
    runtime.smoothedConfidences[key] = value;
    smoothed[key] = value;
  }
  return smoothed;
}

function updateConfidenceUi(confidences) {
  for (const key of GESTURE_KEYS) {
    const pct = Math.round((confidences[key] || 0) * 100);
    const bar = confidenceBarEls[key];
    const text = confidencePctEls[key];
    if (bar) bar.style.width = `${pct}%`;
    if (text) text.textContent = `${pct}%`;
  }
}

async function startCalibration() {
  if (calibration.running) return;
  if (!runtime.running) {
    if (startBtn.disabled) {
      statusPanel.set({ message: "Cannot calibrate yet. Start is disabled until mappings are valid." });
      return;
    }
    statusPanel.set({ message: "Starting camera for calibration..." });
    await startTracking();
    if (!runtime.running) return;
  }
  const gestureSteps = GESTURE_KEYS.filter((key) => runtime.mappedByGesture.has(key));
  if (!gestureSteps.length) {
    statusPanel.set({ message: "Cannot calibrate yet. Map at least one gesture first." });
    return;
  }

  calibration.running = true;
  calibration.gestureSteps = gestureSteps;
  calibration.steps = ["__neutral__", ...gestureSteps];
  calibration.stepIndex = 0;
  calibration.stepElapsedMs = 0;
  calibration.stepWallMs = 0;
  calibration.lastFrameTs = performance.now();
  calibration.samples = {
    __neutral__: Object.fromEntries(gestureSteps.map((key) => [key, []]))
  };
  for (const step of gestureSteps) {
    calibration.samples[step] = [];
  }

  calibrateBtn.disabled = true;
  showCalibrationModal();
  const firstStep = calibration.steps[0];
  setCalibrationModalState({
    stepLabel: calibrationStepLabel(firstStep, 0, calibration.steps.length),
    instruction: "Baseline: keep a relaxed/neutral pose for a moment.",
    progress: 0,
    remainingMs: calibrationStepDuration(firstStep)
  });
  statusPanel.set({
    message: "Calibration started: baseline first, then guided gesture holds."
  });
}

function updateCalibration(confidences, timestamp, hasHand) {
  if (!calibration.running) return false;
  const activeStep = calibration.steps[calibration.stepIndex];
  if (!activeStep) return false;
  const stepDurationMs = calibrationStepDuration(activeStep);

  const deltaMs = Math.max(0, timestamp - calibration.lastFrameTs);
  calibration.lastFrameTs = timestamp;
  calibration.stepWallMs += deltaMs;

  let sampleCount = 0;
  if (activeStep === "__neutral__") {
    calibration.stepElapsedMs += deltaMs;
    for (const gestureKey of calibration.gestureSteps) {
      calibration.samples.__neutral__[gestureKey].push(Number(confidences[gestureKey] || 0));
      sampleCount = Math.max(sampleCount, calibration.samples.__neutral__[gestureKey].length);
    }
  } else {
    calibration.stepElapsedMs += hasHand ? deltaMs : deltaMs * 0.35;
    calibration.samples[activeStep].push(Number(confidences[activeStep] || 0));
    sampleCount = calibration.samples[activeStep].length;
  }

  const remaining = Math.max(0, stepDurationMs - calibration.stepElapsedMs);
  const progress = calibration.stepElapsedMs / stepDurationMs;
  const stepLabel = calibrationStepLabel(activeStep, calibration.stepIndex, calibration.steps.length);
  const instruction =
    activeStep === "__neutral__"
      ? "Keep hands down or relaxed. This captures false-positive baseline."
      : hasHand
        ? `Great. Keep holding ${labelForGesture(activeStep)}.`
        : `Show ${labelForGesture(activeStep)} clearly in frame.`;

  setCalibrationModalState({
    stepLabel,
    instruction,
    progress,
    remainingMs: remaining
  });

  statusPanel.set({
    message: `${stepLabel} (${sampleCount} samples)`
  });

  const hasEnoughTime = calibration.stepElapsedMs >= stepDurationMs;
  const hasEnoughSamples = sampleCount >= CALIBRATION_CONFIG.minSamplesPerStep;
  const stepTimedOut = calibration.stepWallMs >= CALIBRATION_CONFIG.maxStepDurationMs;
  const stepComplete =
    activeStep === "__neutral__"
      ? hasEnoughTime
      : (hasEnoughTime && hasEnoughSamples) || stepTimedOut;
  if (!stepComplete) return true;

  calibration.stepIndex += 1;
  if (calibration.stepIndex >= calibration.steps.length) {
    calibration.running = false;
    calibrateBtn.disabled = false;
    hideCalibrationModal();
    for (const gestureKey of calibration.gestureSteps) {
      calibrationOffsets[gestureKey] = deriveAdaptiveCalibrationOffset(gestureKey);
    }
    recognitionThresholds = buildThresholds(RECOGNITION_CONFIG.minConfidence, calibrationOffsets);
    saveCalibration(localStorage, APP_META.storageKeys.calibration, calibrationOffsets);
    statusPanel.set({ message: "Calibration complete. Updated confidence thresholds applied." });
    playCue("detect");
    return false;
  }

  calibration.stepElapsedMs = 0;
  calibration.stepWallMs = 0;
  calibration.lastFrameTs = timestamp;
  const nextStep = calibration.steps[calibration.stepIndex];
  setCalibrationModalState({
    stepLabel: calibrationStepLabel(nextStep, calibration.stepIndex, calibration.steps.length),
    instruction:
      nextStep === "__neutral__"
        ? "Keep hands down or relaxed."
        : `Now show ${labelForGesture(nextStep)} steady`,
    progress: 0,
    remainingMs: calibrationStepDuration(nextStep)
  });
  statusPanel.set({
    message:
      nextStep === "__neutral__"
        ? "Calibration baseline step."
        : `Calibration step: show ${labelForGesture(nextStep)}.`
  });
  playCue("switch");
  return true;
}

function getAssetForGesture(gestureKey) {
  return runtime.mappedByGesture.get(gestureKey) || null;
}

function handleTrackingFrame(frame) {
  const now = frame.timestamp;
  runtime.lastFrameAt = now;
  runtime.runtimeSource = String(frame.runtimeSource || runtime.runtimeSource || LEARNING_CONFIG.sourceNames.sidecar);
  runtime.usingFallback = runtime.runtimeSource === LEARNING_CONFIG.sourceNames.fallback;
  runtime.pipelineSource = String(frame.pipeline || runtime.pipelineSource || "none");
  runtime.latencyMs = Number(frame.latencyMs || runtime.latencyMs || 0);
  runtime.queueDepth = Number(frame.queueDepth ?? runtime.queueDepth ?? 0);
  runtime.droppedFrames = Number(frame.droppedFrames ?? runtime.droppedFrames ?? 0);
  runtime.trackerState = String(frame.recoveryState || runtime.trackerState || "healthy");
  updateTrackerDiagnosticsUi();

  if (frame.consecutiveSendErrors > 0) {
    logRuntimeError("tracking", `Transient send errors: ${frame.consecutiveSendErrors}`, {
      recoverable: true,
      code: "TRANSIENT_SEND_ERRORS"
    });
  }

  const { confidences: ruleScores, debugPayload } = computeGestureConfidences(frame.landmarksList || [], {
    face: frame.face || null
  });
  const featureMeta = normalizeTrackerFrameMeta(frame);
  const blended = blendGestureScores(
    ruleScores,
    featureMeta.onlineScores,
    featureMeta.periodicScores
  );
  const confidences = smoothGestureConfidences(blended.fused);
  updateConfidenceUi(confidences);

  if (updateCalibration(confidences, now, frame.hasHand)) {
    statusPanel.set({
      tracking: frame.hasHand ? "locked" : "searching",
      score: "calibrating",
      hold: "n/a",
      cooldown: String(frame.handCount || 0)
    });
    return;
  }

  const previousActive = runtime.activeGestureKey;
  const result = recognizer.update({
    timestamp: now,
    confidences,
    thresholds: recognitionThresholds
  });

  runtime.activeGestureKey = result.activeKey;
  runtime.latestDecisionId = featureMeta.decisionId || runtime.latestDecisionId;
  runtime.latestModelReady = Boolean(featureMeta.modelReady || runtime.latestModelReady);
  activeValueEl.textContent = labelForGesture(result.activeKey).toLowerCase();
  topConfidenceValueEl.textContent = result.topConfidence.toFixed(2);
  releaseTimerValueEl.textContent = `${Math.round(result.releaseTimerMs)} ms`;
  if (confidenceGapValueEl) confidenceGapValueEl.textContent = Number(result.confidenceGap || 0).toFixed(2);
  if (faceValueEl) faceValueEl.textContent = frame.face ? `yes (${Number(frame.face.score || 0).toFixed(2)})` : "none";
  if (mouthProximityValueEl) {
    mouthProximityValueEl.textContent = Number(debugPayload?.finger_in_mouth?.debug?.mouthProximity || 0).toFixed(2);
  }

  if (result.activeKey !== previousActive) {
    if (result.activeKey) {
      runtime.detections += 1;
      if (previousActive) runtime.switches += 1;
      runtime.activeStartedAt = now;
      const asset = getAssetForGesture(result.activeKey);
      if (asset) {
        miniWindow.show({
          gestureKey: result.activeKey,
          imageUrl: asset.url,
          label: labelForGesture(result.activeKey),
          instruction: GESTURE_META[result.activeKey]?.instruction || ""
        });
      } else {
        statusPanel.set({
          message: `Detected ${labelForGesture(result.activeKey)}, but no mapped image is available for it.`
        });
      }
      pushHistory(result.activeKey);
      playCue(previousActive ? "switch" : "detect");
      feedbackPanel.setContext({
        decisionId: runtime.latestDecisionId,
        activeGestureKey: result.activeKey
      });
    } else {
      if (previousActive && now - runtime.activeStartedAt <= RECOGNITION_CONFIG.passiveFalsePositiveWindowMs) {
        submitFeedbackLabel({
          decisionId: runtime.latestDecisionId,
          predictedGesture: previousActive,
          expectedGesture: null,
          labelType: "false_positive",
          explicit: false,
          reason: "passive_quick_release"
        }).catch(() => undefined);
      }
      miniWindow.hide();
      playCue("release");
      feedbackPanel.setContext({
        decisionId: runtime.latestDecisionId,
        activeGestureKey: null
      });
    }
  } else if (result.released) {
    miniWindow.hide();
  }

  statusPanel.set({
    tracking: frame.isGraceFallback ? "grace" : frame.hasHand ? "locked" : "searching",
    score: result.ambiguous ? "ambiguous" : labelForGesture(result.candidateKey).toLowerCase(),
    hold: `${Math.round(result.holdMs)} ms`,
    cooldown: String(frame.handCount || 0),
    message: result.activeKey
      ? `${labelForGesture(result.activeKey)} active.`
      : result.candidateKey === "finger_in_mouth" && !frame.face
        ? "Finger-in-mouth candidate seen, but no face detected yet."
      : result.ambiguous
        ? "Gesture confidence is close between classes. Hold one pose more clearly."
        : runtime.running
          ? UI_CONFIG.defaultMessage
          : "Press Start to begin."
  });
}

function resetSessionState() {
  recognizer.reset();
  calibration.running = false;
  calibration.stepIndex = 0;
  calibration.stepElapsedMs = 0;
  calibration.stepWallMs = 0;
  calibration.lastFrameTs = 0;
  calibration.steps = [];
  calibration.gestureSteps = [];
  calibration.samples = {};
  calibrateBtn.disabled = false;
  hideCalibrationModal();
  runtime.activeGestureKey = null;
  runtime.smoothedConfidences = Object.fromEntries(GESTURE_KEYS.map((key) => [key, 0]));
  runtime.lastFrameAt = performance.now();
  runtime.pipelineRestartInFlight = false;
  runtime.staleCheckResumeAt = performance.now() + Math.max(1600, SIDE_CAR_CONFIG.staleFrameMs);
  runtime.trackerState = "cold_start";
  runtime.pipelineSource = "none";
  runtime.latencyMs = 0;
  runtime.queueDepth = 0;
  runtime.droppedFrames = 0;
  runtime.latestDecisionId = null;
  runtime.latestModelReady = false;
  runtime.activeStartedAt = 0;
  runtime.usingFallback = false;
  runtime.runtimeSource = LEARNING_CONFIG.sourceNames.sidecar;
  activeValueEl.textContent = "none";
  topConfidenceValueEl.textContent = "0.00";
  releaseTimerValueEl.textContent = "0 ms";
  if (confidenceGapValueEl) confidenceGapValueEl.textContent = "0.00";
  if (faceValueEl) faceValueEl.textContent = "none";
  if (mouthProximityValueEl) mouthProximityValueEl.textContent = "0.00";
  feedbackPanel.setContext({
    decisionId: null,
    activeGestureKey: null
  });
  updateTrackerDiagnosticsUi();
  updateLearningUi();
}

async function startTracking() {
  if (runtime.running || startBtn.disabled) return;

  const videoConstraints = {
    width: { ideal: CAMERA_CONFIG.width },
    height: { ideal: CAMERA_CONFIG.height },
    frameRate: {
      ideal: CAMERA_CONFIG.frameRateIdeal,
      max: CAMERA_CONFIG.frameRateMax
    }
  };

  if (cameraSelect.value) videoConstraints.deviceId = { exact: cameraSelect.value };

  try {
    runtime.stream = await navigator.mediaDevices.getUserMedia({
      video: videoConstraints,
      audio: false
    });

    for (const track of runtime.stream.getVideoTracks()) {
      track.addEventListener("ended", () => {
        logRuntimeError("camera", "Video track ended", {
          recoverable: false,
          code: "CAMERA_TRACK_ENDED"
        });
        statusPanel.set({
          tracking: "error",
          message: "Camera stream ended. Press Start after reconnecting/selecting camera."
        });
        stopTracking();
      });
    }

    videoEl.srcObject = runtime.stream;
    await videoEl.play();

    resetSessionState();
    runtime.lastFrameAt = performance.now();
    runtime.staleCheckResumeAt = performance.now() + Math.max(2200, SIDE_CAR_CONFIG.staleFrameMs * 2);
    sidecarController.setDebug(Boolean(debugToggle.checked));
    fallbackHandsController.setDebug(Boolean(debugToggle.checked));
    runtime.runtimeSource = LEARNING_CONFIG.sourceNames.sidecar;
    try {
      await sidecarController.start({
        cameraId: cameraSelect.value || null,
        width: SIDE_CAR_CONFIG.width,
        height: SIDE_CAR_CONFIG.height,
        fps: IPC_CONFIG.pushFps
      });
      runtime.usingFallback = false;
      runtime.pipelineSource = LEARNING_CONFIG.sourceNames.sidecar;
    } catch (sidecarError) {
      logRuntimeError("sidecar", sidecarError, {
        recoverable: true,
        code: "SIDECAR_START_FAILED"
      });
      await activateFallbackTracking("SIDECAR_START_FAILED");
    }
    setRunning(true);
    refreshStartAvailability();
    statusPanel.set({
      tracking: runtime.usingFallback ? "fallback" : "searching",
      message: UI_CONFIG.defaultMessage
    });
  } catch (error) {
    logRuntimeError("camera", error, {
      recoverable: false,
      code: "CAMERA_START_FAILED"
    });
    statusPanel.set({
      tracking: "error",
      message: `Unable to start camera: ${String(error)}`
    });
    stopTracking();
  }
}

function stopTracking() {
  runtime.pipelineRestartInFlight = false;
  runtime.staleCheckResumeAt = 0;
  sidecarController.stop().catch(() => undefined);
  fallbackHandsController.stop();
  miniWindow.hide();
  clearStream();
  setRunning(false);
  resetSessionState();
  refreshStartAvailability();
  statusPanel.set({
    tracking: "idle",
    score: "none",
    hold: "0 ms",
    cooldown: "0",
    message: "Camera stopped. Press Start to resume."
  });
}

async function restartTrackingPipeline(reason) {
  if (!runtime.running) return;
  if (runtime.usingFallback) return;
  if (runtime.pipelineRestartInFlight) return;
  const now = performance.now();
  if (now - runtime.lastPipelineRestartAt < RECOVERY_CONFIG.restartCooldownMs) return;

  runtime.pipelineRestartInFlight = true;
  runtime.lastPipelineRestartAt = now;
  runtime.lastFrameAt = now;
  runtime.staleCheckResumeAt = now + Math.max(2000, SIDE_CAR_CONFIG.staleFrameMs * 2);
  runtime.recoveries += 1;
  logRuntimeError("watchdog", `Pipeline restart (${reason})`, {
    recoverable: true,
    code: "PIPELINE_RESTART"
  });
  try {
    await sidecarController.stop().catch(() => undefined);
    if (!runtime.running) return;
    await sidecarController.start({
      cameraId: cameraSelect.value || null,
      width: SIDE_CAR_CONFIG.width,
      height: SIDE_CAR_CONFIG.height,
      fps: IPC_CONFIG.pushFps
    });
    runtime.lastFrameAt = performance.now();
    statusPanel.set({
      tracking: "recovering",
      message: `Tracking recovery triggered: ${reason}.`
    });
  } catch (error) {
    logRuntimeError("watchdog", error, {
      recoverable: true,
      code: "PIPELINE_RESTART_FAILED"
    });
    activateFallbackTracking("PIPELINE_RESTART_FAILED").catch(() => undefined);
  } finally {
    runtime.pipelineRestartInFlight = false;
  }
}

function animate(now) {
  runtime.rafId = requestAnimationFrame(animate);
  if (runtime.running) {
    const staleFor = now - runtime.lastFrameAt;
    if (now >= runtime.staleCheckResumeAt && staleFor > SIDE_CAR_CONFIG.staleFrameMs) {
      restartTrackingPipeline(`frame stalled ${Math.round(staleFor)}ms`);
    }
    if (now - runtime.lastLearningPollAt > Math.max(800, LEARNING_CONFIG.statusPollMs)) {
      runtime.lastLearningPollAt = now;
      learningBridge
        .getStatus()
        .then((status) => applyLearningStatus(status))
        .catch(() => undefined);
    }
  }
  updateAnalyticsUi(now);
}

function bindEvents() {
  homeGate.bind();
  homeGate.init();

  refreshBtn.addEventListener("click", () => refreshCameraList());
  startBtn.addEventListener("click", () => startTracking());
  stopBtn.addEventListener("click", () => stopTracking());
  calibrateBtn.addEventListener("click", () => startCalibration());
  tutorialBtn.addEventListener("click", () => {
    tutorialWrapEl.classList.toggle("hidden");
  });
  clearHistoryBtn.addEventListener("click", () => {
    runtime.history = [];
    updateHistoryUi();
  });

  debugToggle.addEventListener("change", () => {
    const enabled = Boolean(debugToggle.checked);
    sidecarController.setDebug(enabled);
    fallbackHandsController.setDebug(enabled);
  });

  verboseToggle.addEventListener("change", () => {
    setVerboseDebug(Boolean(verboseToggle.checked));
  });

  soundToggle.addEventListener("change", () => {
    setSoundEnabled(Boolean(soundToggle.checked));
  });

  exportDiagnosticsBtn?.addEventListener("click", () => {
    exportDiagnosticsReport();
    exportLearningSnapshotReport().catch(() => undefined);
  });

  openGatewayBtn?.addEventListener("click", () => {
    learningBridge.openGatewayApp().catch((error) => {
      logRuntimeError("gateway", error, {
        recoverable: true,
        code: "GATEWAY_OPEN_FAILED"
      });
    });
  });

  calibrationCancelBtn?.addEventListener("click", () => {
    cancelCalibration("Calibration canceled. Previous profile kept.");
  });

  window.addEventListener("error", (event) => {
    logRuntimeError("window", event?.error || event?.message || "Unknown window error", {
      recoverable: false,
      code: "WINDOW_ERROR"
    });
  });

  window.addEventListener("unhandledrejection", (event) => {
    logRuntimeError("promise", event?.reason || "Unhandled promise rejection", {
      recoverable: false,
      code: "UNHANDLED_REJECTION"
    });
  });

  window.addEventListener("beforeunload", () => {
    if (runtime.rafId) cancelAnimationFrame(runtime.rafId);
    stopTracking();
  });
}

async function init() {
  startBtn.disabled = true;
  setSoundEnabled(runtime.soundEnabled);
  setVerboseDebug(runtime.debugVerbose);
  updateHistoryUi();
  updateErrorLogUi();

  bindEvents();
  await refreshCameraList();
  await loadAssets();
  const trackerHealth = await sidecarController.getHealth();
  if (trackerHealth) {
    applyTrackerHealth(trackerHealth);
  }
  const learningStatus = await learningBridge.getStatus().catch(() => null);
  if (learningStatus) {
    applyLearningStatus(learningStatus);
  }
  const gatewayUrl = await learningBridge.getGatewayUrl().catch(() => null);
  if (gatewayUrl) {
    feedbackPanel.setStatus(`Gateway ready at ${gatewayUrl}`);
  }
  updateAnalyticsUi();
  animate(performance.now());

  statusPanel.set({
    tracking: "idle",
    score: "none",
    hold: "0 ms",
    cooldown: "0",
    message: `Monkers ready. Asset source: ${runtime.sourceLabel}.`
  });
}

init().catch((error) => {
  logRuntimeError("init", error, {
    recoverable: false,
    code: "INIT_FAILED"
  });
  statusPanel.set({
    tracking: "error",
    message: `Initialization failed: ${String(error)}`
  });
});
