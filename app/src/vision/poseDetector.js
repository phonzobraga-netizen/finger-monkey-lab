import { GESTURE_META, POSE_CONFIG, RULE_TRIGGER_CONFIG } from "../config.js";
import { clamp, distance, normalizedDistance } from "../utils/math.js";

function emptySignals() {
  return {
    indexUp: false,
    middleCurled: false,
    ringCurled: false,
    pinkyCurled: false,
    thumbSupport: false,
    notTightPinch: false,
    indexReach: false
  };
}

function vectorBetween(from, to) {
  return {
    x: (to?.x ?? 0) - (from?.x ?? 0),
    y: (to?.y ?? 0) - (from?.y ?? 0),
    z: (to?.z ?? 0) - (from?.z ?? 0)
  };
}

function dot(a, b) {
  return (a.x ?? 0) * (b.x ?? 0) + (a.y ?? 0) * (b.y ?? 0) + (a.z ?? 0) * (b.z ?? 0);
}

function magnitude(v) {
  return Math.hypot(v.x ?? 0, v.y ?? 0, v.z ?? 0);
}

function cosineBetween(a, b) {
  const denom = Math.max(1e-6, magnitude(a) * magnitude(b));
  return clamp(dot(a, b) / denom, -1, 1);
}

function fingerExtensionConfidence(landmarks, tip, pip, mcp) {
  const tipPoint = landmarks?.[tip];
  const pipPoint = landmarks?.[pip];
  const mcpPoint = landmarks?.[mcp];
  if (!tipPoint || !pipPoint || !mcpPoint) return 0;

  const base = Math.max(1e-5, distance(pipPoint, mcpPoint));
  const tipToMcp = distance(tipPoint, mcpPoint) / base;
  const tipToPip = distance(tipPoint, pipPoint) / base;

  const toMcp = vectorBetween(pipPoint, mcpPoint);
  const toTip = vectorBetween(pipPoint, tipPoint);
  const cos = cosineBetween(toMcp, toTip);

  // For a straight finger, vectors from PIP to MCP and PIP to TIP are nearly opposite.
  const straightness = clamp((-cos - 0.05) / 0.95, 0, 1);
  const reach = clamp((tipToMcp - 1.12) / 0.9, 0, 1);
  const length = clamp((tipToPip - 0.68) / 0.72, 0, 1);
  return clamp(straightness * 0.46 + reach * 0.34 + length * 0.2, 0, 1);
}

function fingerCurledConfidence(landmarks, tip, mcp, palmScale, extensionConfidence) {
  const tipPoint = landmarks?.[tip];
  const mcpPoint = landmarks?.[mcp];
  const wrist = landmarks?.[0];
  if (!tipPoint || !mcpPoint || !wrist) return 0;

  const tipToPalm = distance(tipPoint, wrist) / Math.max(1e-5, palmScale);
  const tipToMcp = distance(tipPoint, mcpPoint) / Math.max(1e-5, palmScale);
  const fold = clamp(1 - extensionConfidence, 0, 1);
  const nearPalm = clamp((1.34 - tipToPalm) / 0.94, 0, 1);
  const compact = clamp((1.06 - tipToMcp) / 0.72, 0, 1);
  return clamp(fold * 0.58 + nearPalm * 0.27 + compact * 0.15, 0, 1);
}

function mouthProximity(face, indexTip) {
  if (!face?.mouthNorm || !indexTip) return null;
  const size = Math.max(1e-5, Number(face.sizeNorm || 0.2));
  const dx = (indexTip.x ?? 0) - (face.mouthNorm.x ?? 0);
  const dy = (indexTip.y ?? 0) - (face.mouthNorm.y ?? 0);
  const dist = Math.hypot(dx, dy) / size;
  return clamp(1 - dist / 1.22, 0, 1);
}

function conditionScore(conditions) {
  const values = Object.values(conditions || {});
  if (!values.length) return 0;
  const hits = values.reduce((sum, value) => sum + Number(Boolean(value)), 0);
  return clamp(hits / values.length, 0, 1);
}

export function analyzeMonkeyPose(landmarks, config = POSE_CONFIG) {
  if (!Array.isArray(landmarks) || landmarks.length < 21) {
    return {
      matched: false,
      score: 0,
      confidence: 0,
      curledCount: 0,
      signals: emptySignals(),
      debug: {
        palmScale: 0,
        thumbToIndex: 0,
        indexReach: 0,
        indexExtended: 0,
        curledMean: 0
      }
    };
  }

  const posture = analyzeHandPosture(landmarks, config);
  const palmScale = Math.max(1e-5, distance(landmarks[0], landmarks[9]));
  const thumbToIndex = normalizedDistance(landmarks, 4, 8, palmScale);
  const indexReach = normalizedDistance(landmarks, 8, 0, palmScale);
  const curledMean = (posture.middleCurled + posture.ringCurled + posture.pinkyCurled) / 3;

  const signals = {
    indexUp: posture.indexExtended >= config.indexExtendedMin,
    middleCurled: posture.middleCurled >= config.fingerCurledMin,
    ringCurled: posture.ringCurled >= config.fingerCurledMin,
    pinkyCurled: posture.pinkyCurled >= config.fingerCurledMin,
    thumbSupport: normalizedDistance(landmarks, 4, 5, palmScale) < config.thumbSupportThreshold,
    notTightPinch: thumbToIndex > config.notTightPinchMin && thumbToIndex < config.notTightPinchMax,
    indexReach: indexReach > config.indexReachMin && indexReach < config.indexReachMax
  };

  const score = Object.values(signals).reduce((sum, hit) => sum + Number(hit), 0);
  const curledCount = Number(signals.middleCurled) + Number(signals.ringCurled) + Number(signals.pinkyCurled);
  const thumbNearIndex = clamp(1 - Math.abs(thumbToIndex - 0.52) / 0.52, 0, 1);
  const weightedScore = score + posture.indexExtended * 0.74 + curledMean * 0.96 + thumbNearIndex * 0.72;
  const confidence = clamp(weightedScore / 9.05, 0, 1);
  const matched =
    confidence >= 0.38 &&
    signals.thumbSupport &&
    signals.notTightPinch &&
    curledCount >= 1 &&
    posture.indexExtended >= config.indexExtendedMin;

  return {
    matched,
    score: weightedScore,
    confidence,
    curledCount,
    signals,
    debug: {
      palmScale,
      thumbToIndex,
      indexReach,
      indexExtended: posture.indexExtended,
      curledMean
    }
  };
}

export function analyzeHandPosture(landmarks, config = POSE_CONFIG) {
  if (!Array.isArray(landmarks) || landmarks.length < 21) {
    return {
      indexUp: false,
      middleUp: false,
      ringUp: false,
      pinkyUp: false,
      indexConfidence: 0,
      middleConfidence: 0,
      ringConfidence: 0,
      pinkyConfidence: 0,
      indexExtended: 0,
      middleExtended: 0,
      ringExtended: 0,
      pinkyExtended: 0,
      indexCurled: 0,
      middleCurled: 0,
      ringCurled: 0,
      pinkyCurled: 0
    };
  }

  const palmScale = Math.max(1e-5, distance(landmarks[0], landmarks[9]));
  const indexExtended = fingerExtensionConfidence(landmarks, 8, 6, 5);
  const middleExtended = fingerExtensionConfidence(landmarks, 12, 10, 9);
  const ringExtended = fingerExtensionConfidence(landmarks, 16, 14, 13);
  const pinkyExtended = fingerExtensionConfidence(landmarks, 20, 18, 17);

  const indexCurled = fingerCurledConfidence(landmarks, 8, 5, palmScale, indexExtended);
  const middleCurled = fingerCurledConfidence(landmarks, 12, 9, palmScale, middleExtended);
  const ringCurled = fingerCurledConfidence(landmarks, 16, 13, palmScale, ringExtended);
  const pinkyCurled = fingerCurledConfidence(landmarks, 20, 17, palmScale, pinkyExtended);

  return {
    indexUp: indexExtended >= config.fingerExtendedMin,
    middleUp: middleExtended >= config.fingerExtendedMin,
    ringUp: ringExtended >= config.fingerExtendedMin,
    pinkyUp: pinkyExtended >= config.fingerExtendedMin,
    indexConfidence: indexExtended,
    middleConfidence: middleExtended,
    ringConfidence: ringExtended,
    pinkyConfidence: pinkyExtended,
    indexExtended,
    middleExtended,
    ringExtended,
    pinkyExtended,
    indexCurled,
    middleCurled,
    ringCurled,
    pinkyCurled
  };
}

export function inferGestureKeyFromFileName(fileName) {
  const name = String(fileName || "").toLowerCase();
  if (!name) return null;

  for (const [gestureKey, meta] of Object.entries(GESTURE_META)) {
    if (meta.keywordHints.some((hint) => name.includes(hint))) return gestureKey;
  }

  return null;
}

export function evaluateGestureByKey(gestureKey, handLandmarks = [], context = {}) {
  const triggerConfig = RULE_TRIGGER_CONFIG;
  const landmarksList = Array.isArray(handLandmarks) ? handLandmarks : [];
  const handPostures = landmarksList.map((landmarks) => analyzeHandPosture(landmarks));

  if (gestureKey === "finger_in_mouth") {
    const candidates = landmarksList.map((landmarks, index) => {
      const pose = analyzeMonkeyPose(landmarks);
      const posture = handPostures[index] || analyzeHandPosture(landmarks);
      const indexTip = landmarks?.[8] || null;
      const proximity = mouthProximity(context.face, indexTip);
      const curledSupport = (posture.middleCurled + posture.ringCurled + posture.pinkyCurled) / 3;
      const conditions = {
        has_face: Boolean(context.face),
        index_visible: Boolean(indexTip),
        index_near_mouth: proximity != null && proximity >= triggerConfig.mouthProximitySustain,
        index_extended: posture.indexExtended >= triggerConfig.indexExtendedSustain,
        support_fingers_curled: curledSupport >= triggerConfig.otherFingersCurledSustain
      };
      const candidateConfidence = clamp(
        pose.confidence * 0.58 +
        (proximity ?? 0) * 0.24 +
        posture.indexExtended * 0.12 +
        curledSupport * 0.06,
        0,
        1
      );
      return {
        pose,
        posture,
        indexTip,
        proximity,
        curledSupport,
        conditions,
        candidateConfidence
      };
    });
    const best = candidates.reduce((acc, item) => {
      return item.candidateConfidence > acc.candidateConfidence ? item : acc;
    }, {
      pose: { matched: false, score: 0, confidence: 0, debug: {} },
      posture: null,
      indexTip: null,
      proximity: null,
      curledSupport: 0,
      conditions: {
        has_face: Boolean(context.face),
        index_visible: false,
        index_near_mouth: false,
        index_extended: false,
        support_fingers_curled: false
      },
      candidateConfidence: 0
    });

    const proximity = best.proximity;
    const faceDetected = Boolean(context.face);
    const faceWeight = proximity == null ? 0.35 : 0.42 + proximity * 0.58;
    const adjustedConfidence = clamp(best.candidateConfidence * faceWeight, 0, 1);
    const nearFaceEnough = proximity != null && proximity >= triggerConfig.mouthProximityEnter;
    const matched =
      faceDetected &&
      nearFaceEnough &&
      best.posture?.indexExtended >= triggerConfig.indexExtendedSustain &&
      best.curledSupport >= triggerConfig.otherFingersCurledSustain &&
      adjustedConfidence >= triggerConfig.minimumFingerInMouthConfidence;

    let triggerReason = "matched";
    if (!faceDetected) {
      triggerReason = "face_missing_for_mouth";
    } else if (!best.conditions.index_near_mouth) {
      triggerReason = "mouth_not_reached";
    } else if (!best.conditions.index_extended) {
      triggerReason = "index_retracted";
    } else if (!best.conditions.support_fingers_curled) {
      triggerReason = "support_fingers_not_curled";
    } else if (!matched) {
      triggerReason = "mouth_conf_low";
    }

    return {
      matched,
      score: best.pose.score,
      confidence: adjustedConfidence,
      conditions: best.conditions,
      conditionScore: conditionScore(best.conditions),
      triggerReason,
      debug: {
        mode: "monkey_pose",
        ...best.pose.debug,
        mouthProximity: proximity ?? 0,
        faceDetected: Boolean(context.face),
        curledSupport: best.curledSupport
      }
    };
  }

  if (gestureKey === "index_finger_up") {
    let bestConfidence = 0;
    let bestNearMouth = 0;
    let bestPosture = null;
    let bestOthersCurled = 0;
    let bestOthersExtended = 0;
    for (let i = 0; i < handPostures.length; i += 1) {
      const posture = handPostures[i];
      const tip = landmarksList[i]?.[8] || null;
      const nearMouth = mouthProximity(context.face, tip);
      const othersCurled = (posture.middleCurled + posture.ringCurled + posture.pinkyCurled) / 3;
      const othersExtended = (posture.middleExtended + posture.ringExtended + posture.pinkyExtended) / 3;
      const farMouthBoost = nearMouth == null ? 0.08 : clamp((0.26 - nearMouth) / 0.26, 0, 1) * 0.17;
      const nearMouthPenalty =
        nearMouth == null ? 0 : clamp((nearMouth - triggerConfig.mouthTooCloseForIndex) / 0.62, 0, 1) * 0.44;
      const confidence = clamp(
        posture.indexExtended * 0.72 +
        othersCurled * 0.34 -
        othersExtended * 0.32 +
        farMouthBoost -
        nearMouthPenalty +
        0.02,
        0,
        1
      );
      if (confidence > bestConfidence) {
        bestConfidence = confidence;
        bestNearMouth = nearMouth || 0;
        bestPosture = posture;
        bestOthersCurled = othersCurled;
        bestOthersExtended = othersExtended;
      }
    }

    const conditions = {
      has_hand: handPostures.length > 0,
      index_extended: (bestPosture?.indexExtended || 0) >= triggerConfig.indexExtendedSustain,
      other_fingers_curled: bestOthersCurled >= triggerConfig.otherFingersCurledSustain,
      index_far_from_mouth: bestNearMouth <= triggerConfig.mouthTooCloseForIndex
    };
    const matched =
      handPostures.length > 0 &&
      (bestPosture?.indexExtended || 0) >= triggerConfig.indexExtendedEnter &&
      bestOthersCurled >= triggerConfig.otherFingersCurledEnter &&
      bestNearMouth <= triggerConfig.mouthTooCloseForIndex &&
      bestConfidence >= triggerConfig.minimumIndexConfidence;

    let triggerReason = "matched";
    if (!conditions.has_hand) {
      triggerReason = "no_hand";
    } else if (!conditions.index_extended) {
      triggerReason = "index_not_extended";
    } else if (!conditions.other_fingers_curled) {
      triggerReason = "other_fingers_not_curled";
    } else if (!conditions.index_far_from_mouth) {
      triggerReason = "mouth_too_close_for_index";
    } else if (!matched) {
      triggerReason = "index_conf_low";
    }

    return {
      matched,
      score: bestConfidence * 5,
      confidence: bestConfidence,
      conditions,
      conditionScore: conditionScore(conditions),
      triggerReason,
      debug: {
        mode: "index_only",
        handCount: handPostures.length,
        nearMouth: bestNearMouth,
        othersCurled: bestOthersCurled,
        othersExtended: bestOthersExtended
      }
    };
  }

  if (gestureKey === "two_middle_fingers") {
    let bestMiddleExtended = 0;
    let bestMiddleDominance = 0;
    let bestOthersCurled = 0;
    const middleOnlyConfidences = handPostures
      .map((posture) => {
        const othersCurled = (posture.indexCurled + posture.ringCurled + posture.pinkyCurled) / 3;
        const otherExtended = (posture.indexExtended + posture.ringExtended + posture.pinkyExtended) / 3;
        const middleDominance = clamp(
          posture.middleExtended - Math.max(posture.indexExtended, posture.ringExtended, posture.pinkyExtended),
          0,
          1
        );
        if (middleDominance > bestMiddleDominance) {
          bestMiddleDominance = middleDominance;
          bestMiddleExtended = posture.middleExtended;
          bestOthersCurled = othersCurled;
        }
        return clamp(
          posture.middleExtended * 0.62 +
          middleDominance * 0.28 +
          othersCurled * 0.24 -
          otherExtended * 0.35 +
          0.03,
          0,
          1
        );
      })
      .filter((value) => value > 0.08)
      .sort((a, b) => b - a);

    const pairConfidence =
      middleOnlyConfidences.length >= 2
        ? clamp((middleOnlyConfidences[0] + middleOnlyConfidences[1]) / 2 + 0.08, 0, 1)
        : 0;
    const singleFallback = middleOnlyConfidences[0] ? clamp(middleOnlyConfidences[0] * 0.74, 0, 1) : 0;
    const bestPair = Math.max(pairConfidence, singleFallback);
    const conditions = {
      has_hand: handPostures.length > 0,
      middle_extended: bestMiddleExtended >= triggerConfig.middleExtendedSustain,
      middle_dominant: bestMiddleDominance >= triggerConfig.middleDominanceSustain,
      other_fingers_curled: bestOthersCurled >= triggerConfig.otherFingersCurledSustain,
      two_hand_boost: pairConfidence > singleFallback
    };
    const matched =
      handPostures.length > 0 &&
      bestMiddleExtended >= triggerConfig.middleExtendedEnter &&
      bestMiddleDominance >= triggerConfig.middleDominanceEnter &&
      bestOthersCurled >= triggerConfig.otherFingersCurledSustain &&
      bestPair >= triggerConfig.minimumTwoMiddleConfidence;

    let triggerReason = "matched";
    if (!conditions.has_hand) {
      triggerReason = "no_hand";
    } else if (!conditions.middle_extended) {
      triggerReason = "middle_not_extended";
    } else if (!conditions.middle_dominant) {
      triggerReason = "middle_not_dominant";
    } else if (!conditions.other_fingers_curled) {
      triggerReason = "other_fingers_not_curled";
    } else if (!matched) {
      triggerReason = "middle_conf_low";
    }

    return {
      matched,
      score: bestPair * 6,
      confidence: bestPair,
      conditions,
      conditionScore: conditionScore(conditions),
      triggerReason,
      debug: {
        mode: "double_middle",
        handCount: handPostures.length,
        pairConfidence,
        singleFallback,
        middleDominance: bestMiddleDominance,
        middleExtended: bestMiddleExtended,
        othersCurled: bestOthersCurled
      }
    };
  }

  return {
    matched: false,
    score: 0,
    confidence: 0,
    conditions: {},
    conditionScore: 0,
    triggerReason: "unknown_gesture",
    debug: {
      mode: "unknown"
    }
  };
}
