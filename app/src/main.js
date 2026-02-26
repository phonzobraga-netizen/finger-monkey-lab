import {
  APP_META,
  CAMERA_CONFIG,
  CONSUMER_UI_CONFIG,
  GESTURE_KEYS,
  GESTURE_META,
  IPC_CONFIG,
  LEARNING_CONFIG,
  RECOVERY_CONFIG,
  RECOGNITION_CONFIG,
  SIDE_CAR_CONFIG,
  TRACKING_STABILITY_CONFIG,
  UI_CONFIG
} from "./config.js";
import { buildConsumerAssetMap } from "./assets/consumerMapping.js";
import { loadMemeAssets } from "./assets/memeLibrary.js";
import { createErrorStore } from "./diagnostics/errorStore.js";
import { createConsumerSettings } from "./ui/consumerSettings.js";
import { mapFriendlyError } from "./ui/friendlyError.js";
import { createHomeGate } from "./ui/homeGate.js";
import { createMiniGestureWindow } from "./ui/miniGestureWindow.js";
import { createOnboardingTour } from "./ui/onboardingTour.js";
import { createStatusPanel } from "./ui/statusPanel.js";
import { resolveCameraOrder } from "./utils/cameraPolicy.js";
import { lerp } from "./utils/math.js";
import { transitionStartupState, withTimeout } from "./utils/startupState.js";
import { blendGestureScores, normalizeTrackerFrameMeta } from "./vision/featureAdapter.js";
import {
  buildThresholds,
  createGestureRecognizer
} from "./vision/gestureRecognizer.js";
import { createHandsController } from "./vision/handsController.js";
import { createLearningBridge } from "./vision/learningBridge.js";
import { evaluateGestureByKey } from "./vision/poseDetector.js";
import { createSidecarController } from "./vision/sidecarController.js";

const homePageEl = document.getElementById("home-page");
const homeBannerEl = document.getElementById("home-banner");
const homeLogoEl = document.getElementById("home-logo");
const heroLogoEl = document.getElementById("hero-logo");
const enterBtn = document.getElementById("enter-btn");
const rememberHomeToggleEl = document.getElementById("home-remember-toggle");

const videoEl = document.getElementById("input-video");
const canvasEl = document.getElementById("overlay-canvas");
const miniWindowHostEl = document.getElementById("mini-window-host");
const startupOverlayEl = document.getElementById("startup-overlay");
const startupTextEl = document.getElementById("startup-text");

const startBtn = document.getElementById("start-btn");
const stopBtn = document.getElementById("stop-btn");
const settingsBtn = document.getElementById("settings-btn");
const trackingValueEl = document.getElementById("tracking-value");
const activeValueEl = document.getElementById("active-value");
const statusMessageEl = document.getElementById("status-message");

const settingsSheetEl = document.getElementById("settings-sheet");
const settingsCloseBtn = document.getElementById("settings-close-btn");
const cameraSelectEl = document.getElementById("camera-select");
const soundToggleEl = document.getElementById("sound-toggle");
const learningToggleEl = document.getElementById("learning-toggle");
const supportExportBtn = document.getElementById("support-export-btn");
const supportStatusEl = document.getElementById("support-status");
const appVersionValueEl = document.getElementById("app-version-value");

const onboardingRootEl = document.getElementById("onboarding-tour");
const tourStepTitleEl = document.getElementById("tour-step-title");
const tourStepBodyEl = document.getElementById("tour-step-body");
const tourNextBtn = document.getElementById("tour-next-btn");
const tourSkipBtn = document.getElementById("tour-skip-btn");

const recognizer = createGestureRecognizer();
const learningBridge = createLearningBridge();
const errorStore = createErrorStore({ capacity: 200 });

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

const statusPanel = createStatusPanel({
  trackingEl: trackingValueEl,
  messageEl: statusMessageEl
});

const onboardingTour = createOnboardingTour({
  rootEl: onboardingRootEl,
  titleEl: tourStepTitleEl,
  bodyEl: tourStepBodyEl,
  nextBtn: tourNextBtn,
  skipBtn: tourSkipBtn,
  storage: localStorage,
  storageKey: APP_META.storageKeys.onboardingCompleted
});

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

const settingsUi = createConsumerSettings({
  rootEl: settingsSheetEl,
  openBtn: settingsBtn,
  closeBtn: settingsCloseBtn,
  learningToggleEl,
  appVersionEl: appVersionValueEl,
  supportExportBtn,
  supportStatusEl,
  onLearningToggle: handleLearningToggle,
  onExportSupport: exportSupportPack
});

function createRuleConditionCounters() {
  return Object.fromEntries(GESTURE_KEYS.map((key) => [key, {}]));
}

function createRuleDiagnosticsState() {
  return {
    conditionHitsByGesture: createRuleConditionCounters(),
    rejectionReasons: {},
    handLossGraceUses: 0,
    searchingTransitions: 0
  };
}

const runtime = {
  profile: "consumer",
  stream: null,
  running: false,
  starting: false,
  startupState: "idle",
  startupToken: 0,
  startupTimeline: [],
  startupStartedAt: 0,
  overlayHardTimer: null,
  canStart: false,
  selectedCameraId: readStringSetting(APP_META.storageKeys.lastCameraId, ""),
  cameras: [],
  cameraOrder: [],
  mappedByGesture: new Map(),
  ignoredUnknownAssets: 0,
  sourceLabel: "--",
  activeGestureKey: null,
  smoothedConfidences: Object.fromEntries(GESTURE_KEYS.map((key) => [key, 0])),
  thresholds: buildThresholds(RECOGNITION_CONFIG.minConfidence, {}),
  soundEnabled: readBooleanSetting(APP_META.storageKeys.soundEnabled, true),
  learningEnabled: readBooleanSetting(APP_META.storageKeys.learningEnabled, true),
  usingFallback: false,
  trackerHealth: null,
  firstFrameSeen: false,
  hasHandRaw: false,
  hasHandEffective: false,
  handGraceActive: false,
  searchingActive: false,
  lastFrameAt: 0,
  lastHandSeenAt: 0,
  searchingSinceAt: 0,
  staleCheckResumeAt: 0,
  pipelineRestartInFlight: false,
  lastPipelineRestartAt: 0,
  sidecarRecoveryInFlight: false,
  lastSidecarRecoveryAt: 0,
  activeGestureStartedAt: 0,
  activeGestureDecisionId: null,
  dominantGestureKey: null,
  dominantGestureStreak: 0,
  lastAutoPositiveAt: 0,
  lastAutoPositiveDecisionId: "",
  lastAutoFalsePositiveAt: 0,
  feedbackInFlight: 0,
  rafId: null,
  lastLearningPollAt: 0,
  latestDecisionId: null,
  startupFriendly: null,
  ruleDiagnostics: createRuleDiagnosticsState()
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

function readStringSetting(key, fallback = "") {
  try {
    const raw = localStorage.getItem(key);
    if (typeof raw !== "string" || !raw.trim()) return fallback;
    return raw;
  } catch {
    return fallback;
  }
}

function writeSetting(key, value) {
  try {
    localStorage.setItem(key, String(value));
  } catch {
    // Ignore storage failures.
  }
}

function setStatusMessage(message, tone = "info") {
  statusPanel.set({ message: message || "" });
  statusMessageEl?.classList.remove("warning", "error");
  if (tone === "warning") statusMessageEl?.classList.add("warning");
  if (tone === "error") statusMessageEl?.classList.add("error");
}

function setTrackingLabel(label) {
  statusPanel.set({ tracking: label });
}

function appendStartupTimeline(state, message = "") {
  runtime.startupTimeline.push({
    ts: Date.now(),
    state: String(state || ""),
    message: String(message || "")
  });
  if (runtime.startupTimeline.length > 250) {
    runtime.startupTimeline = runtime.startupTimeline.slice(-250);
  }
}

function setStartupState(nextState, message = "", force = false) {
  const previous = runtime.startupState;
  const applied = force ? nextState : transitionStartupState(previous, nextState);
  runtime.startupState = applied;
  appendStartupTimeline(applied, message);

  if (applied === "idle") setTrackingLabel("Idle");
  if (applied === "preparing_camera" || applied === "tracker_booting" || applied === "quick_tuning") setTrackingLabel("Starting");
  if (applied === "running") setTrackingLabel("Tracking");
  if (applied === "degraded") setTrackingLabel("Recovering");
  if (applied === "error") setTrackingLabel("Error");
}

function setOverlayVisible(visible, text = "") {
  if (!startupOverlayEl) return;
  if (visible) {
    startupOverlayEl.classList.remove("hidden");
    if (startupTextEl) startupTextEl.textContent = text || "Preparing camera...";
    return;
  }
  startupOverlayEl.classList.add("hidden");
}

function setOverlayText(text) {
  if (startupTextEl) startupTextEl.textContent = String(text || "");
}

function beginStartupOverlay(token) {
  if (runtime.overlayHardTimer) {
    clearTimeout(runtime.overlayHardTimer);
    runtime.overlayHardTimer = null;
  }
  setOverlayVisible(true, "Preparing camera...");
  const hardMaxMs = Number(CONSUMER_UI_CONFIG.startupDeadlines.overlayHardMaxMs || 1800);
  runtime.overlayHardTimer = setTimeout(() => {
    if (token !== runtime.startupToken) return;
    setOverlayVisible(false);
  }, hardMaxMs);
}

function endStartupOverlay() {
  if (runtime.overlayHardTimer) {
    clearTimeout(runtime.overlayHardTimer);
    runtime.overlayHardTimer = null;
  }
  setOverlayVisible(false);
}

function setBrandingImages({ bannerImage, logoImage }) {
  if (bannerImage && homeBannerEl) homeBannerEl.src = bannerImage;
  if (logoImage) {
    if (homeLogoEl) homeLogoEl.src = logoImage;
    if (heroLogoEl) heroLogoEl.src = logoImage;
  }
  homeGate.setBranding({
    bannerUrl: bannerImage,
    logoUrl: logoImage
  });
}

function labelForGesture(gestureKey) {
  return GESTURE_META[gestureKey]?.label || "None";
}

function setRunningFlags({ running, starting }) {
  runtime.running = Boolean(running);
  runtime.starting = Boolean(starting);
  refreshStartAvailability();
  stopBtn.disabled = !(runtime.running || runtime.starting);
}

function clearStream() {
  if (!runtime.stream) return;
  runtime.stream.getTracks().forEach((track) => track.stop());
  runtime.stream = null;
  videoEl.srcObject = null;
}

function persistCameraId(cameraId) {
  runtime.selectedCameraId = String(cameraId || "");
  writeSetting(APP_META.storageKeys.lastCameraId, runtime.selectedCameraId);
}

function refreshStartAvailability() {
  const hasCamera = runtime.cameras.length > 0;
  const hasMapped = runtime.mappedByGesture.size > 0;
  runtime.canStart = hasCamera && hasMapped;
  startBtn.disabled = runtime.running || runtime.starting || !runtime.canStart;
}

function logRuntimeEvent(level, source, code, message, recoverable = false, meta = {}) {
  errorStore.push({
    ts: Date.now(),
    level,
    source,
    code,
    message: String(message || ""),
    recoverable: Boolean(recoverable),
    meta: meta && typeof meta === "object" ? meta : {}
  });
}

function clamp01(value) {
  return Math.min(1, Math.max(0, Number(value || 0)));
}

function incrementCounter(mapObj, key) {
  const normalizedKey = String(key || "unknown");
  mapObj[normalizedKey] = Number(mapObj[normalizedKey] || 0) + 1;
}

function recordRuleConditions(gestureKey, conditions = {}) {
  const counters = runtime.ruleDiagnostics.conditionHitsByGesture[gestureKey] || {};
  for (const [condition, met] of Object.entries(conditions)) {
    if (!met) continue;
    incrementCounter(counters, condition);
  }
  runtime.ruleDiagnostics.conditionHitsByGesture[gestureKey] = counters;
}

function recordRuleRejection(reason) {
  if (!reason || reason === "matched") return;
  incrementCounter(runtime.ruleDiagnostics.rejectionReasons, reason);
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

function setSoundEnabled(enabled) {
  runtime.soundEnabled = Boolean(enabled);
  if (soundToggleEl) soundToggleEl.checked = runtime.soundEnabled;
  writeSetting(APP_META.storageKeys.soundEnabled, runtime.soundEnabled);
}

async function setLearningEnabled(enabled, fromUi = false) {
  const next = Boolean(enabled);
  runtime.learningEnabled = next;
  writeSetting(APP_META.storageKeys.learningEnabled, next);
  settingsUi.setLearningEnabled(next);
  if (fromUi) {
    settingsUi.setSupportStatus("Updating learning preference...");
  }
  try {
    const response = await learningBridge.setEnabled(next);
    if (!response?.ok) {
      settingsUi.setSupportStatus("Could not update learning mode right now.", "warning");
      return;
    }
    settingsUi.setSupportStatus("Learning preference saved.");
  } catch {
    settingsUi.setSupportStatus("Could not reach tracker for learning update.", "warning");
  }
}

function handleLearningToggle(enabled) {
  setLearningEnabled(enabled, true).catch(() => undefined);
}

async function loadAssets() {
  const assets = await loadMemeAssets();
  runtime.sourceLabel = assets.source || "unknown";
  setBrandingImages({
    bannerImage: assets.bannerImage,
    logoImage: assets.logoImage
  });

  const mapped = buildConsumerAssetMap(assets.gestureImages);
  runtime.mappedByGesture = mapped.mappedByGesture;
  runtime.ignoredUnknownAssets = mapped.ignoredUnknown;
  refreshStartAvailability();

  if (!runtime.mappedByGesture.size) {
    setStatusMessage("No usable gesture images found. Add images named with mouth/index/middle.", "warning");
    return;
  }

  if (runtime.ignoredUnknownAssets > 0) {
    setStatusMessage("Some images were ignored because names are unclear.");
  } else {
    setStatusMessage("Ready. Press Start to begin.");
  }
}

async function requestCameraBootstrap() {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
    stream.getTracks().forEach((track) => track.stop());
  } catch {
    // Continue; enumerateDevices might still work.
  }
}

function buildCameraOptions(cameras) {
  cameraSelectEl.innerHTML = "";
  for (const camera of cameras) {
    const option = document.createElement("option");
    option.value = camera.deviceId;
    option.textContent = camera.label || `Camera ${cameraSelectEl.length + 1}`;
    cameraSelectEl.appendChild(option);
  }
}

async function refreshCameraList() {
  await requestCameraBootstrap();
  const devices = await navigator.mediaDevices.enumerateDevices();
  const cameras = devices.filter((device) => device.kind === "videoinput");
  runtime.cameras = cameras;

  if (!cameras.length) {
    cameraSelectEl.innerHTML = "";
    const option = document.createElement("option");
    option.value = "";
    option.textContent = "No camera found";
    cameraSelectEl.appendChild(option);
    refreshStartAvailability();
    setStatusMessage("No camera found. Connect one and reopen Settings.", "warning");
    return;
  }

  buildCameraOptions(cameras);
  runtime.cameraOrder = resolveCameraOrder(
    cameras,
    runtime.selectedCameraId,
    CAMERA_CONFIG.virtualCameraPatterns
  );
  const selected = runtime.cameraOrder[0] || cameras[0]?.deviceId || "";
  if (selected) {
    cameraSelectEl.value = selected;
    persistCameraId(selected);
  }

  refreshStartAvailability();
}

function buildCameraConstraintVariants(cameraId) {
  const highQuality = {
    width: { ideal: CAMERA_CONFIG.width },
    height: { ideal: CAMERA_CONFIG.height },
    frameRate: {
      ideal: CAMERA_CONFIG.frameRateIdeal,
      max: CAMERA_CONFIG.frameRateMax
    }
  };
  const balanced = {
    width: { ideal: 1280 },
    height: { ideal: 720 },
    frameRate: {
      ideal: 30,
      max: 30
    }
  };

  const variants = [];
  if (cameraId) {
    variants.push({ ...highQuality, deviceId: { exact: cameraId } });
    variants.push({ ...balanced, deviceId: { exact: cameraId } });
    variants.push({ deviceId: { exact: cameraId } });
    variants.push({ ...balanced, deviceId: { ideal: cameraId } });
  } else {
    variants.push(highQuality);
    variants.push(balanced);
  }
  variants.push(true);
  return variants;
}

async function acquireStreamForCamera(cameraId) {
  const timeoutMs = Number(CONSUMER_UI_CONFIG.startupDeadlines.cameraRequestMs || 8000);
  const variants = buildCameraConstraintVariants(cameraId);
  const perAttemptMs = Math.max(1200, Math.floor(timeoutMs / Math.max(1, variants.length)));
  let lastError = null;

  for (let index = 0; index < variants.length; index += 1) {
    const videoConstraints = variants[index];
    try {
      return await withTimeout(
        navigator.mediaDevices.getUserMedia({
          audio: false,
          video: videoConstraints
        }),
        perAttemptMs,
        new Error("camera_attempt_timeout")
      );
    } catch (error) {
      lastError = error;
      logRuntimeEvent("warn", "camera", "CAMERA_CONSTRAINT_RETRY", String(error), true, {
        cameraId: cameraId || "auto",
        variantIndex: index
      });
    }
  }

  throw lastError || new Error("camera_request_timeout");
}

async function startCameraWithFallbackOrder(startupToken) {
  const selected = cameraSelectEl?.value || runtime.selectedCameraId || "";
  const cameraOrder = resolveCameraOrder(
    runtime.cameras,
    selected,
    CAMERA_CONFIG.virtualCameraPatterns
  );
  runtime.cameraOrder = cameraOrder;
  const attempts = [...new Set([...cameraOrder.slice(0, 2), ""])];
  if (!attempts.length) {
    throw new Error("no_camera");
  }

  let lastError = null;
  for (const deviceId of attempts) {
    if (startupToken !== runtime.startupToken) {
      throw new Error("startup_aborted");
    }
    try {
      const stream = await acquireStreamForCamera(deviceId || null);
      const resolvedCameraId =
        deviceId ||
        stream?.getVideoTracks?.()?.[0]?.getSettings?.()?.deviceId ||
        "";
      return { stream, deviceId: resolvedCameraId };
    } catch (error) {
      lastError = error;
      logRuntimeEvent("warn", "camera", "CAMERA_CANDIDATE_FAILED", String(error), true, { deviceId });
    }
  }

  throw lastError || new Error("camera_failed");
}

async function tuneVideoTrack(track) {
  if (!track || typeof track.getCapabilities !== "function" || typeof track.applyConstraints !== "function") return;
  try {
    const capabilities = track.getCapabilities() || {};
    const base = {};
    const advanced = {};

    const focusModes = Array.isArray(capabilities.focusMode) ? capabilities.focusMode : [];
    if (focusModes.includes("continuous")) advanced.focusMode = "continuous";
    else if (focusModes.includes("single-shot")) advanced.focusMode = "single-shot";

    const exposureModes = Array.isArray(capabilities.exposureMode) ? capabilities.exposureMode : [];
    if (exposureModes.includes("continuous")) advanced.exposureMode = "continuous";
    else if (exposureModes.includes("auto")) advanced.exposureMode = "auto";

    const whiteBalanceModes = Array.isArray(capabilities.whiteBalanceMode) ? capabilities.whiteBalanceMode : [];
    if (whiteBalanceModes.includes("continuous")) advanced.whiteBalanceMode = "continuous";
    else if (whiteBalanceModes.includes("auto")) advanced.whiteBalanceMode = "auto";

    if (capabilities.frameRate && Number(capabilities.frameRate.max || 0) >= 24) {
      const target = Math.min(60, Math.max(24, Number(capabilities.frameRate.max || 30)));
      base.frameRate = { ideal: target };
    }

    const constraints = { ...base };
    if (Object.keys(advanced).length) {
      constraints.advanced = [advanced];
    }
    if (Object.keys(constraints).length) {
      await track.applyConstraints(constraints);
    }
  } catch (error) {
    logRuntimeEvent("warn", "camera", "TRACK_CONSTRAINT_TUNE_FAILED", String(error), true);
  }
}

async function attachVideoStream(stream) {
  const track = stream?.getVideoTracks?.()?.[0] || null;
  if (track) {
    await tuneVideoTrack(track);
  }
  videoEl.srcObject = stream;
  const timeoutMs = Number(CONSUMER_UI_CONFIG.startupDeadlines.videoPlayMs || 3000);
  await withTimeout(videoEl.play(), timeoutMs, new Error("video_play_timeout"));
}

function computeGestureConfidences(landmarksList, context = {}) {
  const confidences = {};
  const evaluations = {};
  let topKey = null;
  let topConfidence = -1;

  for (const key of GESTURE_KEYS) {
    if (!runtime.mappedByGesture.has(key)) {
      confidences[key] = 0;
      continue;
    }

    const result = evaluateGestureByKey(key, landmarksList, context);
    evaluations[key] = result;
    confidences[key] = Number(result.confidence || 0);
    recordRuleConditions(key, result.conditions || {});

    if (confidences[key] > topConfidence) {
      topConfidence = confidences[key];
      topKey = key;
    }
  }

  if (topKey && evaluations[topKey]?.triggerReason) {
    recordRuleRejection(evaluations[topKey].triggerReason);
  }

  return {
    confidences,
    evaluations
  };
}

function smoothGestureConfidences(confidences) {
  const smoothed = {};
  const alpha = Number(RECOGNITION_CONFIG.confidenceSmoothingAlpha || 0.32);
  for (const key of GESTURE_KEYS) {
    const previous = Number(runtime.smoothedConfidences[key] || 0);
    const next = Number(confidences[key] || 0);
    const value = lerp(previous, next, alpha);
    runtime.smoothedConfidences[key] = value;
    smoothed[key] = value;
  }
  return smoothed;
}

function applyConfidenceGuards(confidences, frame, hasHandEffective) {
  const quality = frame?.quality || {};
  const blurScore = Number(quality.blurScore || 0);
  const brightnessScore = Number(quality.brightnessScore || 0);
  const handPresenceAgeMs = Number(quality.handPresenceAgeMs || 0);
  const frameConfidence = Number(frame?.confidence || 0);

  let scale = 1;
  if (blurScore > 0 && blurScore < 28) {
    scale *= 0.62;
  } else if (blurScore > 0 && blurScore < 45) {
    scale *= 0.82;
  }

  if (brightnessScore > 0 && brightnessScore < 36) {
    scale *= 0.72;
  } else if (brightnessScore > 0 && brightnessScore < 52) {
    scale *= 0.88;
  }

  if (handPresenceAgeMs > 420) {
    scale *= 0.78;
  }
  if (frameConfidence > 0 && frameConfidence < 0.35) {
    scale *= 0.8;
  }
  if (!frame?.hasHand && !hasHandEffective) {
    scale = 0;
  } else if (!frame?.hasHand && hasHandEffective) {
    scale *= Number(TRACKING_STABILITY_CONFIG.handConfidenceDecayDuringGrace || 0.66);
  }

  const out = {};
  for (const key of GESTURE_KEYS) {
    const threshold = Number(runtime.thresholds[key] || 0.4);
    const floor = Math.max(0.24, threshold - 0.1);
    const adjusted = clamp01(Number(confidences[key] || 0) * scale);
    out[key] = adjusted >= floor ? adjusted : 0;
  }
  return out;
}

function applyDominantStreakGate(confidences) {
  let topKey = null;
  let topValue = 0;
  for (const key of GESTURE_KEYS) {
    const value = Number(confidences[key] || 0);
    if (value > topValue) {
      topValue = value;
      topKey = key;
    }
  }

  if (!topKey || topValue <= 0) {
    runtime.dominantGestureKey = null;
    runtime.dominantGestureStreak = 0;
    return Object.fromEntries(GESTURE_KEYS.map((key) => [key, 0]));
  }

  if (runtime.dominantGestureKey === topKey) {
    runtime.dominantGestureStreak += 1;
  } else {
    runtime.dominantGestureKey = topKey;
    runtime.dominantGestureStreak = 1;
  }

  if (runtime.dominantGestureStreak <= 1) {
    return Object.fromEntries(GESTURE_KEYS.map((key) => [key, 0]));
  }

  if (runtime.dominantGestureStreak === 2) {
    return {
      ...Object.fromEntries(GESTURE_KEYS.map((key) => [key, 0])),
      [topKey]: clamp01(topValue * 0.82)
    };
  }

  return confidences;
}

async function submitFeedbackLabel(payload = {}) {
  if (!runtime.learningEnabled) return { ok: false, reason: "learning_disabled" };
  runtime.feedbackInFlight += 1;
  try {
    return await learningBridge.submitFeedback(payload);
  } catch (error) {
    logRuntimeEvent("warn", "learning", "LEARNING_FEEDBACK_FAILED", String(error), true);
    return {
      ok: false,
      reason: "feedback_failed"
    };
  } finally {
    runtime.feedbackInFlight = Math.max(0, runtime.feedbackInFlight - 1);
  }
}

function resetInteractionState() {
  recognizer.reset();
  runtime.activeGestureKey = null;
  runtime.smoothedConfidences = Object.fromEntries(GESTURE_KEYS.map((key) => [key, 0]));
  runtime.firstFrameSeen = false;
  runtime.hasHandRaw = false;
  runtime.hasHandEffective = false;
  runtime.handGraceActive = false;
  runtime.searchingActive = false;
  runtime.lastFrameAt = performance.now();
  runtime.lastHandSeenAt = 0;
  runtime.searchingSinceAt = 0;
  runtime.staleCheckResumeAt = performance.now() + Math.max(1800, SIDE_CAR_CONFIG.staleFrameMs);
  runtime.pipelineRestartInFlight = false;
  runtime.lastPipelineRestartAt = 0;
  runtime.sidecarRecoveryInFlight = false;
  runtime.lastSidecarRecoveryAt = 0;
  runtime.activeGestureStartedAt = 0;
  runtime.activeGestureDecisionId = null;
  runtime.dominantGestureKey = null;
  runtime.dominantGestureStreak = 0;
  runtime.lastAutoPositiveAt = 0;
  runtime.lastAutoPositiveDecisionId = "";
  runtime.lastAutoFalsePositiveAt = 0;
  runtime.feedbackInFlight = 0;
  runtime.latestDecisionId = null;
  runtime.ruleDiagnostics = createRuleDiagnosticsState();
  activeValueEl.textContent = "None";
  miniWindow.hide();
}

async function startPrimaryTrackerWithTimeout() {
  const timeoutMs = Number(CONSUMER_UI_CONFIG.startupDeadlines.sidecarBootMs || 5000);
  return withTimeout(
    sidecarController.start({
      cameraId: runtime.selectedCameraId || null,
      width: SIDE_CAR_CONFIG.width,
      height: SIDE_CAR_CONFIG.height,
      fps: IPC_CONFIG.pushFps
    }),
    timeoutMs,
    new Error("tracker_start_timeout")
  );
}

async function waitForFirstTrackingFrame(startupToken, timeoutMs) {
  const startedAt = performance.now();
  const maxMs = Math.max(200, Number(timeoutMs || 2000));
  while (startupToken === runtime.startupToken) {
    if (runtime.firstFrameSeen) return true;
    if (performance.now() - startedAt >= maxMs) {
      throw new Error("first_frame_timeout");
    }
    await new Promise((resolve) => setTimeout(resolve, 40));
  }
  throw new Error("startup_aborted");
}

async function activateFallbackTracking(reason = "TRACKER_UNAVAILABLE") {
  if (runtime.usingFallback) return;
  runtime.usingFallback = true;
  await sidecarController.stop().catch(() => undefined);
  fallbackHandsController.setDebug(true);
  fallbackHandsController.start();
  setStartupState("degraded", "Running in safe tracking mode.");
  setStatusMessage("Advanced tracking is recovering. Safe tracking is active.", "warning");
  logRuntimeEvent("warn", "tracking", reason, "Fallback tracking enabled", true);
}

async function tryRecoverPrimaryTracker(reason = "SIDECAR_RECOVERY") {
  if (!runtime.running || runtime.starting || runtime.sidecarRecoveryInFlight || !runtime.usingFallback) return false;
  const now = performance.now();
  if (now - runtime.lastSidecarRecoveryAt < RECOVERY_CONFIG.restartCooldownMs) return false;
  runtime.sidecarRecoveryInFlight = true;
  runtime.lastSidecarRecoveryAt = now;

  try {
    await startPrimaryTrackerWithTimeout();
    fallbackHandsController.stop();
    runtime.usingFallback = false;
    if (runtime.startupState === "degraded") {
      setStartupState("running", "Advanced tracking restored.");
    }
    setStatusMessage("Tracking fully restored.");
    return true;
  } catch (error) {
    logRuntimeEvent("warn", "tracking", reason, String(error), true);
    return false;
  } finally {
    runtime.sidecarRecoveryInFlight = false;
  }
}

async function startTracking() {
  if (runtime.running || runtime.starting || !runtime.canStart) return;

  const startupToken = runtime.startupToken + 1;
  runtime.startupToken = startupToken;
  runtime.startupStartedAt = performance.now();
  runtime.startupFriendly = null;
  runtime.startupTimeline = [];

  setRunningFlags({ running: false, starting: true });
  resetInteractionState();
  beginStartupOverlay(startupToken);

  try {
    setStartupState("preparing_camera", "Preparing camera...");
    setOverlayText("Preparing camera...");
    setStatusMessage("Preparing camera...");

    const { stream, deviceId } = await startCameraWithFallbackOrder(startupToken);
    if (startupToken !== runtime.startupToken) {
      stream.getTracks().forEach((track) => track.stop());
      return;
    }
    runtime.stream = stream;
    persistCameraId(deviceId);
    cameraSelectEl.value = deviceId;

    await attachVideoStream(stream);
    if (startupToken !== runtime.startupToken) return;

    setStartupState("tracker_booting", "Starting tracking...");
    setOverlayText("Starting tracking...");
    setStatusMessage("Starting tracking...");
    sidecarController.setDebug(true);
    fallbackHandsController.setDebug(true);

    try {
      runtime.firstFrameSeen = false;
      await startPrimaryTrackerWithTimeout();
      await waitForFirstTrackingFrame(
        startupToken,
        Number(CONSUMER_UI_CONFIG.startupDeadlines.sidecarBootMs || 5000)
      );
      runtime.usingFallback = false;
    } catch (error) {
      logRuntimeEvent("warn", "tracking", "TRACKER_START_FAILED", String(error), true);
      const friendly = mapFriendlyError({
        stage: "sidecar",
        error,
        code: "SIDECAR_START_FAILED",
        recoverable: true
      });
      runtime.startupFriendly = friendly;
      await activateFallbackTracking("SIDECAR_START_FAILED");
    }
    if (startupToken !== runtime.startupToken) return;

    setRunningFlags({ running: true, starting: false });
    runtime.lastFrameAt = performance.now();
    runtime.staleCheckResumeAt = performance.now() + Math.max(2200, SIDE_CAR_CONFIG.staleFrameMs * 2);
    if (runtime.usingFallback) {
      setStartupState("degraded", "Running in safe mode while advanced tracking recovers.");
      setStatusMessage("Tracking started in safe mode.", "warning");
    } else {
      setStartupState("running", "Tracking ready.");
      setStatusMessage("Tracking ready.");
    }
  } catch (error) {
    const friendly = mapFriendlyError({
      stage: "camera",
      error,
      code: "CAMERA_START_FAILED",
      recoverable: false
    });
    runtime.startupFriendly = friendly;
    logRuntimeEvent("error", "startup", friendly.code, friendly.message, false, { action: friendly.action });

    setStartupState("error", friendly.title);
    setStatusMessage(`${friendly.message}${friendly.action ? ` ${friendly.action}` : ""}`, "error");
    await sidecarController.stop().catch(() => undefined);
    fallbackHandsController.stop();
    clearStream();
    resetInteractionState();
    setRunningFlags({ running: false, starting: false });
  } finally {
    if (startupToken === runtime.startupToken) {
      setRunningFlags({
        running: runtime.startupState === "running" || runtime.startupState === "degraded",
        starting: false
      });
    }
    endStartupOverlay();
  }
}

async function stopTracking({ silentMessage = false } = {}) {
  runtime.startupToken += 1;
  endStartupOverlay();
  runtime.starting = false;
  runtime.running = false;

  await sidecarController.stop().catch(() => undefined);
  fallbackHandsController.stop();
  clearStream();
  miniWindow.hide();
  resetInteractionState();
  setStartupState("idle", "Idle", true);
  setRunningFlags({ running: false, starting: false });
  if (!silentMessage) {
    setStatusMessage("Camera stopped. Press Start to begin.");
  }
}

async function restartTrackingPipeline(reason = "PIPELINE_RESTART") {
  if (!runtime.running || runtime.starting || runtime.usingFallback || runtime.pipelineRestartInFlight) return;
  const now = performance.now();
  if (now - runtime.lastPipelineRestartAt < RECOVERY_CONFIG.restartCooldownMs) return;
  runtime.pipelineRestartInFlight = true;
  runtime.lastPipelineRestartAt = now;

  setTrackingLabel("Recovering");
  setStatusMessage("Recovering tracking...", "warning");

  try {
    await sidecarController.stop().catch(() => undefined);
    await startPrimaryTrackerWithTimeout();
    runtime.lastFrameAt = performance.now();
    setTrackingLabel("Tracking");
    setStatusMessage("Tracking recovered.");
  } catch (error) {
    logRuntimeEvent("warn", "watchdog", reason, String(error), true);
    await activateFallbackTracking("PIPELINE_RESTART_FAILED");
  } finally {
    runtime.pipelineRestartInFlight = false;
  }
}

function getAssetForGesture(gestureKey) {
  return runtime.mappedByGesture.get(gestureKey) || null;
}

function applyActiveGesture(nextActive, timestamp) {
  const previous = runtime.activeGestureKey;
  runtime.activeGestureKey = nextActive || null;
  activeValueEl.textContent = labelForGesture(runtime.activeGestureKey);

  if (runtime.activeGestureKey === previous) return;

  if (!runtime.activeGestureKey) {
    runtime.activeGestureStartedAt = 0;
    runtime.activeGestureDecisionId = null;
    miniWindow.hide();
    playCue("release");
    return;
  }

  runtime.activeGestureStartedAt = Number(timestamp || performance.now());
  runtime.activeGestureDecisionId = runtime.latestDecisionId || null;
  const asset = getAssetForGesture(runtime.activeGestureKey);
  if (!asset) return;
  miniWindow.show({
    gestureKey: runtime.activeGestureKey,
    imageUrl: asset.url,
    label: labelForGesture(runtime.activeGestureKey),
    instruction: GESTURE_META[runtime.activeGestureKey]?.instruction || ""
  });
  playCue(previous ? "switch" : "detect");
}

function handleTrackingFrame(frame) {
  const now = Number(frame?.timestamp || performance.now());
  runtime.lastFrameAt = now;
  runtime.firstFrameSeen = true;
  const hasHandRaw = Boolean(frame?.hasHand);
  if (hasHandRaw) {
    runtime.lastHandSeenAt = now;
  }
  const handPresenceGraceMs = Number(
    TRACKING_STABILITY_CONFIG.handPresenceGraceMs ??
    CONSUMER_UI_CONFIG.tracking?.handPresenceGraceMs ??
    520
  );
  const hasHandEffective =
    hasHandRaw ||
    (runtime.lastHandSeenAt > 0 && now - runtime.lastHandSeenAt <= handPresenceGraceMs);
  runtime.hasHandRaw = hasHandRaw;
  runtime.hasHandEffective = hasHandEffective;

  if (!hasHandRaw && hasHandEffective) {
    if (!runtime.handGraceActive) {
      runtime.ruleDiagnostics.handLossGraceUses += 1;
      runtime.handGraceActive = true;
    }
  } else {
    runtime.handGraceActive = false;
  }

  const landmarksList = Array.isArray(frame?.landmarksList) ? frame.landmarksList : [];
  const ruleScored = hasHandRaw
    ? computeGestureConfidences(landmarksList, { face: frame?.face || null })
    : {
        confidences: Object.fromEntries(
          GESTURE_KEYS.map((key) => [key, Number(runtime.smoothedConfidences[key] || 0)])
        ),
        evaluations: {}
      };
  const featureMeta = normalizeTrackerFrameMeta(frame || {});
  runtime.latestDecisionId = featureMeta.decisionId || null;

  const blended = blendGestureScores(
    ruleScored.confidences,
    featureMeta.onlineScores,
    featureMeta.periodicScores
  );
  const smoothedConfidences = smoothGestureConfidences(blended.fused);

  const qualityGuarded = applyConfidenceGuards(smoothedConfidences, frame, hasHandEffective);
  const confidences = applyDominantStreakGate(qualityGuarded);

  if (runtime.starting) {
    return;
  }

  const previousActive = runtime.activeGestureKey;
  const previousActiveDecisionId = runtime.activeGestureDecisionId;
  const previousActiveStartedAt = runtime.activeGestureStartedAt;
  const result = recognizer.update({
    timestamp: now,
    confidences,
    thresholds: runtime.thresholds
  });

  applyActiveGesture(result.activeKey, now);

  if (!hasHandEffective) {
    if (!runtime.searchingSinceAt) {
      runtime.searchingSinceAt = now;
    }
    const searchingTransitionMs = Number(
      TRACKING_STABILITY_CONFIG.searchingTransitionMs ??
      CONSUMER_UI_CONFIG.tracking?.searchingTransitionMs ??
      380
    );
    if (now - runtime.searchingSinceAt >= searchingTransitionMs && !runtime.searchingActive) {
      runtime.searchingActive = true;
      runtime.ruleDiagnostics.searchingTransitions += 1;
      setTrackingLabel("Searching");
    }
    if (!result.activeKey) {
      setStatusMessage("Show your hand clearly and hold a gesture steady.");
    }
    return;
  }
  runtime.searchingSinceAt = 0;
  runtime.searchingActive = false;

  if (runtime.usingFallback) {
    setTrackingLabel("Recovering");
  } else {
    setTrackingLabel("Tracking");
  }

  if (result.activeKey) {
    setStatusMessage(`${labelForGesture(result.activeKey)} active.`);
  } else if (result.ambiguous) {
    setStatusMessage("Gesture is close. Hold one pose more clearly.");
  } else {
    setStatusMessage(UI_CONFIG.defaultMessage);
  }

  const activeRuleEvaluation = result.activeKey ? ruleScored.evaluations[result.activeKey] : null;
  const canAutoLabelByRule =
    !activeRuleEvaluation ||
    (
      activeRuleEvaluation.matched &&
      Number(activeRuleEvaluation.conditionScore || 0) >= 0.6 &&
      String(activeRuleEvaluation.triggerReason || "") === "matched"
    );

  if (
    LEARNING_CONFIG.autoFeedback?.enabled &&
    runtime.learningEnabled &&
    result.activeKey &&
    runtime.activeGestureStartedAt > 0 &&
    runtime.feedbackInFlight < 3 &&
    canAutoLabelByRule
  ) {
    const heldMs = now - runtime.activeGestureStartedAt;
    const minConfidence = Math.max(
      Number(LEARNING_CONFIG.minLabelConfidence || 0.55),
      Number(runtime.thresholds[result.activeKey] || 0.4) + Number(LEARNING_CONFIG.autoFeedback?.minConfidenceBoost || 0.07)
    );
    const positiveHoldMs = Number(LEARNING_CONFIG.autoFeedback?.positiveHoldMs || 900);
    const positiveCooldownMs = Number(LEARNING_CONFIG.autoFeedback?.positiveCooldownMs || 2400);

    if (
      heldMs >= positiveHoldMs &&
      Number(result.topConfidence || 0) >= minConfidence &&
      now - runtime.lastAutoPositiveAt >= positiveCooldownMs &&
      runtime.activeGestureDecisionId &&
      runtime.activeGestureDecisionId !== runtime.lastAutoPositiveDecisionId
    ) {
      runtime.lastAutoPositiveAt = now;
      runtime.lastAutoPositiveDecisionId = runtime.activeGestureDecisionId;
      submitFeedbackLabel({
        decisionId: runtime.activeGestureDecisionId,
        predictedGesture: result.activeKey,
        expectedGesture: result.activeKey,
        labelType: "correct",
        explicit: false,
        reason: "auto_stable_hold"
      }).catch(() => undefined);
    }
  }

  if (
    LEARNING_CONFIG.autoFeedback?.enabled &&
    runtime.learningEnabled &&
    previousActive &&
    previousActiveDecisionId &&
    !result.activeKey &&
    previousActiveStartedAt > 0
  ) {
    const activeDurationMs = now - previousActiveStartedAt;
    const falsePositiveCooldownMs = Number(LEARNING_CONFIG.autoFeedback?.falsePositiveCooldownMs || 1300);
    if (
      activeDurationMs <= Number(RECOGNITION_CONFIG.passiveFalsePositiveWindowMs || 380) &&
      now - runtime.lastAutoFalsePositiveAt >= falsePositiveCooldownMs
    ) {
      runtime.lastAutoFalsePositiveAt = now;
      submitFeedbackLabel({
        decisionId: previousActiveDecisionId,
        predictedGesture: previousActive,
        expectedGesture: null,
        labelType: "false_positive",
        explicit: false,
        reason: "auto_quick_release"
      }).catch(() => undefined);
    }
  }
}

function handleTrackerMetaEvent(event) {
  if (!event || typeof event !== "object") return;
  const type = String(event.type || "");
  const payload = event.payload || {};
  runtime.trackerHealth = payload;

  if (type === "tracker_fallback_required") {
    activateFallbackTracking(payload.reason || "TRACKER_UNAVAILABLE").catch(() => undefined);
    return;
  }

  if (type === "learning_status") {
    if (typeof payload.enabled === "boolean") {
      runtime.learningEnabled = Boolean(payload.enabled);
      settingsUi.setLearningEnabled(runtime.learningEnabled);
      writeSetting(APP_META.storageKeys.learningEnabled, runtime.learningEnabled);
    }
    return;
  }

  if (type === "tracker_error") {
    handleTrackerError({
      stage: "sidecar",
      code: payload.code || "TRACKER_ERROR",
      error: payload.message || "Tracker error",
      recoverable: payload.recoverable !== false
    });
  }
}

function handleTrackerError(payload) {
  const recoverable = payload?.recoverable !== false;
  const friendly = mapFriendlyError({
    stage: payload?.stage || "sidecar",
    error: payload?.error || null,
    code: payload?.code || "TRACKER_ERROR",
    recoverable
  });
  logRuntimeEvent(
    recoverable ? "warn" : "error",
    payload?.stage || "tracking",
    friendly.code,
    friendly.message,
    recoverable
  );

  const tone = friendly.code === "tracker_recovering" || friendly.code === "tracker_unavailable" ? "warning" : "error";
  setStatusMessage(`${friendly.message}${friendly.action ? ` ${friendly.action}` : ""}`, tone);

  if (!recoverable || friendly.code === "tracker_unavailable") {
    activateFallbackTracking(payload?.code || "TRACKER_UNAVAILABLE").catch(() => undefined);
    return;
  }
  setTrackingLabel("Recovering");
}

async function exportSupportPack() {
  settingsUi.setSupportBusy(true);
  settingsUi.setSupportStatus("Exporting support pack...");
  try {
    const response = await globalThis.window?.desktopAPI?.exportSupportPack?.({
      settings: {
        selectedCameraId: runtime.selectedCameraId || "",
        soundEnabled: runtime.soundEnabled,
        learningEnabled: runtime.learningEnabled,
        startupState: runtime.startupState,
        startupTimeline: runtime.startupTimeline.slice(-120),
        mappedGestures: [...runtime.mappedByGesture.keys()],
        ignoredUnknownAssets: runtime.ignoredUnknownAssets,
        sourceLabel: runtime.sourceLabel,
        trackingState: {
          hasHandRaw: runtime.hasHandRaw,
          hasHandEffective: runtime.hasHandEffective,
          searchingActive: runtime.searchingActive,
          lastHandSeenAt: runtime.lastHandSeenAt,
          searchingSinceAt: runtime.searchingSinceAt
        },
        ruleDiagnostics: {
          conditionHitsByGesture: runtime.ruleDiagnostics.conditionHitsByGesture,
          rejectionReasons: runtime.ruleDiagnostics.rejectionReasons,
          handLossGraceUses: runtime.ruleDiagnostics.handLossGraceUses,
          searchingTransitions: runtime.ruleDiagnostics.searchingTransitions
        },
        localEvents: errorStore.list().slice(0, 200)
      }
    });

    if (!response?.ok) {
      settingsUi.setSupportStatus("Could not export support pack right now.", "error");
      return;
    }
    settingsUi.setSupportStatus(`Support pack exported: ${response.path}`);
  } catch {
    settingsUi.setSupportStatus("Support export failed.", "error");
  } finally {
    settingsUi.setSupportBusy(false);
  }
}

function animate(now) {
  runtime.rafId = requestAnimationFrame(animate);
  if (!runtime.running || runtime.starting) return;

  if (!runtime.usingFallback) {
    const staleFor = now - runtime.lastFrameAt;
    const staleRestartThreshold =
      Number(SIDE_CAR_CONFIG.staleFrameMs || 1200) *
      Number(TRACKING_STABILITY_CONFIG.watchdogStaleRestartFactor || 1.35);
    if (now >= runtime.staleCheckResumeAt && staleFor > staleRestartThreshold) {
      restartTrackingPipeline(`frame_stalled_${Math.round(staleFor)}ms`).catch(() => undefined);
    }
  } else {
    tryRecoverPrimaryTracker("BACKGROUND_RECOVERY").catch(() => undefined);
  }

  if (now - runtime.lastLearningPollAt > Math.max(900, LEARNING_CONFIG.statusPollMs)) {
    runtime.lastLearningPollAt = now;
    learningBridge
      .getStatus()
      .then((status) => {
        if (typeof status?.enabled === "boolean") {
          runtime.learningEnabled = Boolean(status.enabled);
          settingsUi.setLearningEnabled(runtime.learningEnabled);
        }
      })
      .catch(() => undefined);
  }
}

function bindEvents() {
  homeGate.bind();
  homeGate.init();
  settingsUi.bind();
  onboardingTour.bind();

  startBtn.addEventListener("click", () => {
    startTracking().catch(() => undefined);
  });
  stopBtn.addEventListener("click", () => {
    stopTracking().catch(() => undefined);
  });

  cameraSelectEl.addEventListener("change", () => {
    const selected = String(cameraSelectEl.value || "");
    if (selected) persistCameraId(selected);
    setStatusMessage("Camera updated. Press Stop/Start to switch live feed.");
  });

  soundToggleEl.addEventListener("change", () => {
    setSoundEnabled(Boolean(soundToggleEl.checked));
  });

  window.addEventListener("beforeunload", () => {
    if (runtime.rafId) cancelAnimationFrame(runtime.rafId);
    stopTracking({ silentMessage: true }).catch(() => undefined);
  });
}

async function initProfile() {
  try {
    const profile = await globalThis.window?.desktopAPI?.getAppProfile?.();
    runtime.profile = profile === "dev" ? "dev" : "consumer";
  } catch {
    runtime.profile = "consumer";
  }
}

async function initVersion() {
  try {
    const version = await globalThis.window?.desktopAPI?.getAppVersion?.();
    settingsUi.setAppVersion(version || "unknown");
  } catch {
    settingsUi.setAppVersion("unknown");
  }
}

async function initLearningState() {
  settingsUi.setLearningEnabled(runtime.learningEnabled);
  try {
    const trackerEnabled = await learningBridge.getEnabled();
    runtime.learningEnabled = Boolean(trackerEnabled);
    writeSetting(APP_META.storageKeys.learningEnabled, runtime.learningEnabled);
    settingsUi.setLearningEnabled(runtime.learningEnabled);
  } catch {
    settingsUi.setLearningEnabled(runtime.learningEnabled);
  }
  await setLearningEnabled(runtime.learningEnabled).catch(() => undefined);
}

async function init() {
  bindEvents();
  setSoundEnabled(runtime.soundEnabled);
  setTrackingLabel("Idle");
  setStatusMessage("Preparing app...");
  stopBtn.disabled = true;
  startBtn.disabled = true;

  await initProfile();
  await initVersion();
  await initLearningState();
  await refreshCameraList();
  await loadAssets();

  const trackerHealth = await sidecarController.getHealth().catch(() => null);
  if (trackerHealth) {
    runtime.trackerHealth = trackerHealth;
  }

  if (!runtime.rafId) {
    animate(performance.now());
  }

  onboardingTour.maybeShow();
  setStartupState("idle", "Ready");
  if (runtime.canStart) {
    setStatusMessage("Ready. Press Start to begin.");
  }
}

init().catch((error) => {
  logRuntimeEvent("error", "init", "INIT_FAILED", String(error), false);
  setStartupState("error", "Initialization failed");
  setStatusMessage("Initialization failed. Restart the app and try again.", "error");
});
