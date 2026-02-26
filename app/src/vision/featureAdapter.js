import { GESTURE_KEYS, LEARNING_CONFIG } from "../config.js";

function normalizeScoreMap(raw = {}) {
  const out = {};
  for (const key of GESTURE_KEYS) {
    out[key] = Number(raw?.[key] || 0);
  }
  return out;
}

function clamp01(value) {
  return Math.min(1, Math.max(0, Number(value || 0)));
}

export function blendGestureScores(ruleScores = {}, onlineScores = {}, periodicScores = {}, weights = LEARNING_CONFIG.ensembleWeights) {
  const rule = normalizeScoreMap(ruleScores);
  const online = normalizeScoreMap(onlineScores);
  const periodic = normalizeScoreMap(periodicScores);
  const hasOnline = Object.values(online).some((value) => value > 0.0001);
  const hasPeriodic = Object.values(periodic).some((value) => value > 0.0001);
  const rawWeights = {
    rule: Number(weights?.rule ?? 0.55),
    online: hasOnline ? Number(weights?.online ?? 0.3) : 0,
    periodic: hasPeriodic ? Number(weights?.periodic ?? 0.15) : 0
  };
  const total = Math.max(0.0001, rawWeights.rule + rawWeights.online + rawWeights.periodic);
  const normalized = {
    rule: rawWeights.rule / total,
    online: rawWeights.online / total,
    periodic: rawWeights.periodic / total
  };
  const fused = {};

  for (const key of GESTURE_KEYS) {
    fused[key] = clamp01(
      rule[key] * normalized.rule +
      online[key] * normalized.online +
      periodic[key] * normalized.periodic
    );
  }
  return {
    fused,
    normalizedWeights: normalized,
    rule,
    online,
    periodic
  };
}

export function normalizeTrackerFrameMeta(frame = {}) {
  return {
    decisionId: frame.decisionId || null,
    featureVectorHash: frame.featureVectorHash || null,
    modelReady: Boolean(frame.modelReady),
    modelVersion: String(frame.inferenceModelVersion || "none"),
    ruleScores: normalizeScoreMap(frame.ruleScores),
    onlineScores: normalizeScoreMap(frame.onlineScores),
    periodicScores: normalizeScoreMap(frame.periodicScores),
    fusedScores: normalizeScoreMap(frame.fusedScores),
    source: String(frame.pipeline || frame.source || "unknown")
  };
}
