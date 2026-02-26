export const APP_META = {
  name: "Monkers",
  storageKeys: {
    gestureMap: "monkers.gestureMap.v1",
    homeVisible: "monkers.showHome",
    calibration: "monkers.calibration.v1",
    soundEnabled: "monkers.soundEnabled.v1",
    debugVerbose: "monkers.debugVerbose.v1",
    learningEnabled: "monkers.learningEnabled.v1",
    lastCameraId: "monkers.lastCameraId.v1",
    onboardingCompleted: "monkers.onboardingCompleted.v1"
  }
};

export const APP_PROFILE_CONFIG = {
  envKey: "MONKERS_APP_PROFILE",
  defaultProfile: "consumer",
  values: {
    consumer: "consumer",
    dev: "dev"
  }
};

export const CAMERA_CONFIG = {
  width: 960,
  height: 720,
  frameRateIdeal: 60,
  frameRateMax: 60,
  virtualCameraPatterns: [
    "obs",
    "snap camera",
    "droidcam",
    "epoccam",
    "manycam",
    "xsplit",
    "camtwist"
  ]
};

export const IPC_CONFIG = {
  pushFps: 24,
  pushFpsLow: 18,
  adaptiveHighLatencyMs: 95,
  adaptiveLowLatencyMs: 60,
  adaptiveHighWindow: 8,
  adaptiveLowWindow: 25,
  jpegQuality: 0.72,
  maxQueueDepth: 8,
  requestTimeoutMs: 20000
};

export const TRACKING_CONFIG = {
  maxProcessFps: 26,
  maxNumHands: 2,
  modelComplexity: 1,
  minDetectionConfidence: 0.54,
  minTrackingConfidence: 0.46,
  smoothingAlpha: 0.24,
  lostHandGraceMs: 220,
  maxConsecutiveSendErrors: 6,
  faceProcessIntervalFrames: 2
};

export const SIDE_CAR_CONFIG = {
  enabled: true,
  width: 640,
  height: 480,
  frameFormat: "jpeg",
  startupTimeoutMs: 20000,
  pingIntervalMs: 1800,
  staleFrameMs: 1200
};

export const QUALITY_CONFIG = {
  blurThreshold: 45,
  lowLightThreshold: 38,
  gracePredictMs: 300,
  minFaceScore: 0.5,
  minHandConfidence: 0.35
};

export const RECOVERY_CONFIG = {
  softMissFrames: 7,
  hardMissFrames: 18,
  maxRestartsPerMinute: 8,
  restartCooldownMs: 2400
};

export const GATEWAY_CONFIG = {
  host: "127.0.0.1",
  refreshMs: 1200
};

export const LEARNING_CONFIG = {
  dbPath: "data/monkers-learning.db",
  fallbackModeName: "renderer_fallback",
  sourceNames: {
    sidecar: "native_sidecar",
    fallback: "renderer_fallback"
  },
  ensembleWeights: {
    rule: 0.55,
    online: 0.3,
    periodic: 0.15
  },
  minLabelConfidence: 0.55,
  autoFeedback: {
    enabled: true,
    positiveHoldMs: 900,
    positiveCooldownMs: 2400,
    falsePositiveCooldownMs: 1300,
    minConfidenceBoost: 0.07
  },
  statusPollMs: 2200
};

export const DIAGNOSTICS_CONFIG = {
  maxEvents: 250,
  uiRecentEvents: 12
};

export const FACE_CONFIG = {
  enabled: true,
  model: "short",
  minDetectionConfidence: 0.52,
  mouthCenterYOffsetRatio: 0.7
};

export const GESTURE_KEYS = [
  "finger_in_mouth",
  "index_finger_up",
  "two_middle_fingers"
];

export const GESTURE_META = {
  finger_in_mouth: {
    label: "Finger In Mouth",
    instruction: "Bring index finger toward mouth with support fingers folded.",
    keywordHints: ["mouth"]
  },
  index_finger_up: {
    label: "Index Finger Up",
    instruction: "Keep only index finger raised while others stay down.",
    keywordHints: ["index"]
  },
  two_middle_fingers: {
    label: "Two Middle Fingers",
    instruction: "Raise middle finger clearly (one hand or both hands).",
    keywordHints: ["middle"]
  }
};

export const POSE_CONFIG = {
  middleCurledThreshold: 1.01,
  ringCurledThreshold: 1.01,
  pinkyCurledThreshold: 1.01,
  thumbSupportThreshold: 1.05,
  notTightPinchMin: 0.15,
  notTightPinchMax: 1.05,
  indexReachMin: 0.42,
  indexReachMax: 2.05,
  monkeyMinScore: 2.9,
  indexExtendedMin: 0.48,
  fingerCurledMin: 0.52,
  fingerExtendedMin: 0.5
};

export const RULE_TRIGGER_CONFIG = {
  profile: "balanced",
  indexExtendedEnter: 0.56,
  indexExtendedSustain: 0.48,
  otherFingersCurledEnter: 0.5,
  otherFingersCurledSustain: 0.42,
  middleExtendedEnter: 0.58,
  middleExtendedSustain: 0.5,
  middleDominanceEnter: 0.17,
  middleDominanceSustain: 0.11,
  mouthProximityEnter: 0.2,
  mouthProximitySustain: 0.14,
  mouthTooCloseForIndex: 0.18,
  minimumFingerInMouthConfidence: 0.34,
  minimumIndexConfidence: 0.46,
  minimumTwoMiddleConfidence: 0.5
};

export const TRACKING_STABILITY_CONFIG = {
  handPresenceGraceMs: 520,
  searchingTransitionMs: 380,
  handConfidenceDecayDuringGrace: 0.66,
  watchdogStaleRestartFactor: 1.35
};

export const RECOGNITION_CONFIG = {
  activationHoldMs: 280,
  releaseGraceMs: 460,
  switchLockMs: 160,
  candidateHoldMs: 140,
  minConfidenceGap: 0.1,
  confidenceSmoothingAlpha: 0.32,
  passiveFalsePositiveWindowMs: 380,
  minConfidence: {
    finger_in_mouth: 0.46,
    index_finger_up: 0.5,
    two_middle_fingers: 0.54
  }
};

export const CALIBRATION_CONFIG = {
  neutralStepDurationMs: 2600,
  sampleDurationMs: 4200,
  maxStepDurationMs: 7600,
  minSamplesPerStep: 24,
  maxOffset: 0.22,
  minOffset: -0.22
};

export const ASSET_CONFIG = {
  supportedImageExt: [".png", ".jpg", ".jpeg", ".webp"],
  fallbackBanner: "./public/branding/banner.jpg",
  fallbackLogo: "./public/branding/logo.jpg"
};

export const UI_CONFIG = {
  defaultMessage: "Match a mapped gesture to open the corresponding preview window.",
  tutorialTitle: "Quick Tutorial",
  maxHistory: 10
};

export const CONSUMER_UI_CONFIG = {
  startupDeadlines: {
    cameraRequestMs: 8000,
    videoPlayMs: 3000,
    sidecarBootMs: 5000,
    quickTuneTargetMs: 1200,
    quickTuneHardMs: 1800,
    overlayHardMaxMs: 1800
  },
  quickCalibrationMs: 1200,
  quickCalibrationHardMs: 1800,
  quickCalibrationMinSamples: 20,
  quickCalibrationMaxAdjust: 0.08,
  startupOverlayMinMs: 700,
  startupStateLabels: {
    idle: "Idle",
    preparing_camera: "Preparing camera",
    tracker_booting: "Starting tracking",
    quick_tuning: "Quick tune in progress",
    running: "Tracking",
    degraded: "Degraded",
    error: "Error"
  },
  tracking: {
    handPresenceGraceMs: TRACKING_STABILITY_CONFIG.handPresenceGraceMs,
    searchingTransitionMs: TRACKING_STABILITY_CONFIG.searchingTransitionMs
  }
};
