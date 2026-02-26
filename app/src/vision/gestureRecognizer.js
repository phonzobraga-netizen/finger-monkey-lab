import { CALIBRATION_CONFIG, RECOGNITION_CONFIG } from "../config.js";
import { clamp } from "../utils/math.js";

export function loadCalibration(storage, key) {
  try {
    const raw = storage?.getItem(key);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return {};
    return parsed;
  } catch {
    return {};
  }
}

export function saveCalibration(storage, key, value) {
  try {
    storage?.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage issues in private mode.
  }
}

export function buildThresholds(baseThresholds, calibrationOffsets = {}) {
  const out = {};
  for (const [key, value] of Object.entries(baseThresholds)) {
    const offset = Number(calibrationOffsets[key] || 0);
    out[key] = clamp(value + offset, 0.18, 0.92);
  }
  return out;
}

export function computeCalibrationOffset(sampleConfidence, baseThreshold) {
  const sample = clamp(Number(sampleConfidence || 0), 0, 1);
  const base = clamp(Number(baseThreshold || 0), 0, 1);
  const delta = (sample - base) * 0.36;
  return clamp(delta, CALIBRATION_CONFIG.minOffset, CALIBRATION_CONFIG.maxOffset);
}

function quantile(values, q) {
  if (!Array.isArray(values) || !values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const normalized = clamp(Number(q || 0), 0, 1);
  const idx = Math.floor(normalized * (sorted.length - 1));
  return Number(sorted[idx] || 0);
}

export function buildQuickCalibrationProfile({
  samplesByGesture = {},
  baseThresholds = RECOGNITION_CONFIG.minConfidence,
  maxAdjust = 0.08
} = {}) {
  const offsets = {};
  const thresholds = {};

  for (const [key, baseValue] of Object.entries(baseThresholds || {})) {
    const base = Number(baseValue || 0.4);
    const samples = Array.isArray(samplesByGesture[key]) ? samplesByGesture[key] : [];
    const p95 = quantile(samples, 0.95);
    const adjustment = clamp((p95 - base) * 0.3, -maxAdjust, maxAdjust);
    offsets[key] = adjustment;
    thresholds[key] = clamp(base + adjustment, 0.18, 0.92);
  }

  return {
    baselineNoise: Object.fromEntries(
      Object.entries(baseThresholds || {}).map(([key]) => [key, quantile(samplesByGesture[key] || [], 0.95)])
    ),
    offsets,
    thresholds
  };
}

export function createGestureRecognizer({
  activationHoldMs = RECOGNITION_CONFIG.activationHoldMs,
  releaseGraceMs = RECOGNITION_CONFIG.releaseGraceMs,
  switchLockMs = RECOGNITION_CONFIG.switchLockMs,
  candidateHoldMs = RECOGNITION_CONFIG.candidateHoldMs,
  minConfidenceGap = RECOGNITION_CONFIG.minConfidenceGap
} = {}) {
  let activeKey = null;
  let candidateKey = null;
  let candidateSince = 0;
  let lastActiveSeenAt = 0;
  let lastSwitchAt = 0;

  function reset() {
    activeKey = null;
    candidateKey = null;
    candidateSince = 0;
    lastActiveSeenAt = 0;
    lastSwitchAt = 0;
  }

  function findTopCandidate(confidences, thresholds) {
    let topKey = null;
    let topConfidence = 0;
    let secondConfidence = 0;

    for (const [key, confidenceRaw] of Object.entries(confidences || {})) {
      const confidence = Number(confidenceRaw || 0);
      const threshold = Number(thresholds?.[key] ?? 0.4);
      if (confidence < threshold) continue;
      if (confidence > topConfidence) {
        secondConfidence = topConfidence;
        topConfidence = confidence;
        topKey = key;
      } else if (confidence > secondConfidence) {
        secondConfidence = confidence;
      }
    }

    const confidenceGap = topConfidence - secondConfidence;
    const ambiguous = Boolean(topKey) && confidenceGap < minConfidenceGap;
    return {
      topKey: ambiguous ? null : topKey,
      topConfidence,
      secondConfidence,
      confidenceGap,
      ambiguous
    };
  }

  function update({ timestamp, confidences, thresholds }) {
    const now = Number.isFinite(timestamp) ? timestamp : performance.now();
    const { topKey, topConfidence, secondConfidence, confidenceGap, ambiguous } = findTopCandidate(confidences, thresholds);
    const activeConfidence = activeKey ? Number(confidences?.[activeKey] || 0) : 0;
    const activeThreshold = activeKey ? Number(thresholds?.[activeKey] ?? 0.4) : 0;
    const activeStillValid = Boolean(activeKey) && activeConfidence >= Math.max(0.16, activeThreshold - 0.05);
    let holdMs = 0;
    let released = false;
    let switched = false;

    if (topKey) {
      lastActiveSeenAt = now;
      if (candidateKey !== topKey) {
        candidateKey = topKey;
        candidateSince = now;
      }
      holdMs = Math.max(0, now - candidateSince);
    } else {
      candidateKey = null;
      candidateSince = 0;
      if (activeStillValid) {
        lastActiveSeenAt = now;
      }
    }

    if (!activeKey && candidateKey && holdMs >= activationHoldMs) {
      activeKey = candidateKey;
      lastSwitchAt = now;
      switched = true;
    } else if (activeKey && candidateKey && candidateKey !== activeKey) {
      const switchHold = Math.max(0, now - candidateSince);
      const canSwitch = now - lastSwitchAt >= switchLockMs;
      if (canSwitch && switchHold >= candidateHoldMs) {
        activeKey = candidateKey;
        lastSwitchAt = now;
        switched = true;
      }
    }

    let releaseTimerMs = 0;
    if (activeKey && !topKey && !activeStillValid) {
      const idleFor = now - lastActiveSeenAt;
      releaseTimerMs = Math.max(0, releaseGraceMs - idleFor);
      if (idleFor >= releaseGraceMs) {
        activeKey = null;
        released = true;
        releaseTimerMs = 0;
      }
    }

    return {
      candidateKey,
      activeKey,
      holdMs,
      released,
      switched,
      topConfidence,
      secondConfidence,
      confidenceGap,
      ambiguous,
      releaseTimerMs,
      confidences: { ...(confidences || {}) }
    };
  }

  return {
    reset,
    update
  };
}
