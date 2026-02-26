import { FACE_CONFIG, TRACKING_CONFIG } from "../config.js";
import { lerp } from "../utils/math.js";

const JOINT_LABELS = [
  { index: 0, label: "wrist" },
  { index: 4, label: "thumb_tip" },
  { index: 8, label: "index_tip" },
  { index: 12, label: "middle_tip" },
  { index: 16, label: "ring_tip" },
  { index: 20, label: "pinky_tip" }
];

function pickFace(results) {
  const detections = results?.detections || [];
  if (!detections.length) return null;
  const detection = detections[0];
  const box = detection?.locationData?.relativeBoundingBox;
  if (!box) return null;

  const x = Number(box.xMin || 0);
  const y = Number(box.yMin || 0);
  const width = Number(box.width || 0);
  const height = Number(box.height || 0);
  const centerX = x + width * 0.5;
  const centerY = y + height * 0.42;
  const mouthX = x + width * 0.5;
  const mouthY = y + height * FACE_CONFIG.mouthCenterYOffsetRatio;

  return {
    score: Number(detection?.score?.[0] || 0),
    bboxNorm: { x, y, width, height },
    centerNorm: { x: centerX, y: centerY },
    mouthNorm: { x: mouthX, y: mouthY },
    sizeNorm: Math.max(width, height)
  };
}

export function createHandsController({ videoEl, canvasEl, onFrame, onError }) {
  const ctx = canvasEl.getContext("2d");

  const hands = new window.Hands({
    locateFile: (file) => new URL(`../node_modules/@mediapipe/hands/${file}`, window.location.href).toString()
  });

  hands.setOptions({
    maxNumHands: TRACKING_CONFIG.maxNumHands,
    modelComplexity: TRACKING_CONFIG.modelComplexity,
    minDetectionConfidence: TRACKING_CONFIG.minDetectionConfidence,
    minTrackingConfidence: TRACKING_CONFIG.minTrackingConfidence
  });

  const canUseFace = FACE_CONFIG.enabled && typeof window.FaceDetection === "function";
  const faceDetector = canUseFace
    ? new window.FaceDetection({
        locateFile: (file) =>
          new URL(`../node_modules/@mediapipe/face_detection/${file}`, window.location.href).toString()
      })
    : null;

  if (faceDetector) {
    faceDetector.setOptions({
      model: FACE_CONFIG.model,
      minDetectionConfidence: FACE_CONFIG.minDetectionConfidence
    });
  }

  let handResults = null;
  let faceResults = null;
  let debugEnabled = true;
  let running = false;
  let processing = false;
  let rafId = null;
  let lastProcessedAt = 0;
  let frameCounter = 0;
  let smoothedTip = null;
  let consecutiveSendErrors = 0;
  let lastStableLandmarks = [];
  let lastStableSeenAt = 0;
  let lastStableConfidence = 0;
  let lastStableHandCount = 0;

  const minFrameIntervalMs = 1000 / Math.max(1, TRACKING_CONFIG.maxProcessFps);

  function clearOverlay() {
    ctx.clearRect(0, 0, canvasEl.width, canvasEl.height);
  }

  function drawHandDebug(landmarks, index) {
    if (!debugEnabled || !landmarks) return;
    const hue = index % 2 === 0 ? "#7afff2" : "#ffd88d";
    window.drawConnectors(ctx, landmarks, window.HAND_CONNECTIONS, {
      color: hue,
      lineWidth: 4
    });
    window.drawLandmarks(ctx, landmarks, {
      color: "#ffffff",
      lineWidth: 1,
      radius: 2.3
    });

    const wrist = landmarks[0];
    const middleMcp = landmarks[9];
    const indexMcp = landmarks[5];
    const pinkyMcp = landmarks[17];
    ctx.save();
    ctx.strokeStyle = "rgba(255,255,255,0.65)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(wrist.x * canvasEl.width, wrist.y * canvasEl.height);
    ctx.lineTo(middleMcp.x * canvasEl.width, middleMcp.y * canvasEl.height);
    ctx.moveTo(indexMcp.x * canvasEl.width, indexMcp.y * canvasEl.height);
    ctx.lineTo(pinkyMcp.x * canvasEl.width, pinkyMcp.y * canvasEl.height);
    ctx.stroke();
    ctx.restore();

    if (index === 0) {
      ctx.save();
      ctx.fillStyle = "rgba(223, 248, 255, 0.95)";
      ctx.font = "12px 'Segoe UI', sans-serif";
      for (const joint of JOINT_LABELS) {
        const point = landmarks?.[joint.index];
        if (!point) continue;
        ctx.fillText(joint.label, point.x * canvasEl.width + 6, point.y * canvasEl.height - 6);
      }
      ctx.restore();
    }
  }

  function drawFaceDebug(face) {
    if (!debugEnabled || !face) return;
    const x = face.bboxNorm.x * canvasEl.width;
    const y = face.bboxNorm.y * canvasEl.height;
    const width = face.bboxNorm.width * canvasEl.width;
    const height = face.bboxNorm.height * canvasEl.height;
    const mouthX = face.mouthNorm.x * canvasEl.width;
    const mouthY = face.mouthNorm.y * canvasEl.height;

    ctx.save();
    ctx.strokeStyle = "rgba(255, 160, 90, 0.85)";
    ctx.lineWidth = 2;
    ctx.strokeRect(x, y, width, height);
    ctx.fillStyle = "rgba(255, 130, 90, 0.9)";
    ctx.beginPath();
    ctx.arc(mouthX, mouthY, 4, 0, Math.PI * 2);
    ctx.fill();
    const radius = Math.max(12, Math.min(width, height) * 0.18);
    ctx.beginPath();
    ctx.arc(mouthX, mouthY, radius, 0, Math.PI * 2);
    ctx.strokeStyle = "rgba(255, 198, 96, 0.9)";
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = "rgba(255, 225, 150, 0.95)";
    ctx.font = "12px 'Segoe UI', sans-serif";
    ctx.fillText("mouth zone", mouthX + radius + 6, mouthY);
    ctx.restore();
  }

  function emitFrame(timestamp) {
    const rawLandmarksList = handResults?.multiHandLandmarks || [];
    const confidenceList = handResults?.multiHandedness || [];
    const hasRawHand = rawLandmarksList.length > 0;
    let landmarksList = rawLandmarksList;
    let hasHand = hasRawHand;
    let isGraceFallback = false;
    const face = pickFace(faceResults);
    const confidence = confidenceList.length
      ? confidenceList.reduce((sum, handedness) => sum + (handedness.score || 0), 0) / confidenceList.length
      : 0;

    if (hasRawHand) {
      lastStableLandmarks = rawLandmarksList;
      lastStableSeenAt = timestamp;
      lastStableConfidence = confidence;
      lastStableHandCount = rawLandmarksList.length;
    } else if (lastStableLandmarks.length && timestamp - lastStableSeenAt <= TRACKING_CONFIG.lostHandGraceMs) {
      landmarksList = lastStableLandmarks;
      hasHand = true;
      isGraceFallback = true;
    }

    clearOverlay();

    if (hasHand) {
      const tip = landmarksList[0][8];
      smoothedTip = smoothedTip
        ? {
            x: lerp(smoothedTip.x, tip.x, TRACKING_CONFIG.smoothingAlpha),
            y: lerp(smoothedTip.y, tip.y, TRACKING_CONFIG.smoothingAlpha)
          }
        : { x: tip.x, y: tip.y };
      for (let i = 0; i < landmarksList.length; i += 1) {
        drawHandDebug(landmarksList[i], i);
      }
    } else {
      smoothedTip = null;
    }

    drawFaceDebug(face);

    onFrame?.({
      timestamp,
      hasHand,
      landmarksList,
      indexTip: smoothedTip,
      confidence: hasRawHand ? confidence : lastStableConfidence,
      handCount: hasRawHand ? landmarksList.length : lastStableHandCount,
      face,
      isGraceFallback,
      consecutiveSendErrors,
      runtimeSource: "renderer_fallback",
      pipeline: "renderer_fallback"
    });
  }

  hands.onResults((results) => {
    handResults = results;
  });

  if (faceDetector) {
    faceDetector.onResults((results) => {
      faceResults = results;
    });
  }

  async function processFrame() {
    if (!running) return;
    rafId = requestAnimationFrame(processFrame);

    const now = performance.now();
    if (
      processing ||
      now - lastProcessedAt < minFrameIntervalMs ||
      videoEl.readyState < 2 ||
      !videoEl.videoWidth ||
      !videoEl.videoHeight
    ) {
      return;
    }

    if (canvasEl.width !== videoEl.videoWidth || canvasEl.height !== videoEl.videoHeight) {
      canvasEl.width = videoEl.videoWidth;
      canvasEl.height = videoEl.videoHeight;
    }

    processing = true;
    lastProcessedAt = now;
    frameCounter += 1;

    try {
      await hands.send({ image: videoEl });
      if (faceDetector && frameCounter % Math.max(1, TRACKING_CONFIG.faceProcessIntervalFrames) === 0) {
        await faceDetector.send({ image: videoEl });
      }
      consecutiveSendErrors = 0;
      emitFrame(now);
    } catch (error) {
      consecutiveSendErrors += 1;
      onError?.({
        stage: "tracking_send",
        error,
        recoverable: consecutiveSendErrors < TRACKING_CONFIG.maxConsecutiveSendErrors,
        consecutiveErrors: consecutiveSendErrors
      });
      if (consecutiveSendErrors < TRACKING_CONFIG.maxConsecutiveSendErrors) {
        emitFrame(now);
      }
    } finally {
      processing = false;
    }
  }

  return {
    start() {
      if (running) return;
      running = true;
      processFrame();
    },
    stop() {
      running = false;
      processing = false;
      smoothedTip = null;
      consecutiveSendErrors = 0;
      lastStableLandmarks = [];
      lastStableSeenAt = 0;
      lastStableConfidence = 0;
      lastStableHandCount = 0;
      if (rafId) cancelAnimationFrame(rafId);
      rafId = null;
      clearOverlay();
    },
    setDebug(enabled) {
      debugEnabled = Boolean(enabled);
      if (!debugEnabled) clearOverlay();
    }
  };
}
