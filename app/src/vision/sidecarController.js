import { IPC_CONFIG, SIDE_CAR_CONFIG } from "../config.js";

const JOINT_LABELS = [
  { index: 0, label: "wrist" },
  { index: 4, label: "thumb_tip" },
  { index: 8, label: "index_tip" },
  { index: 12, label: "middle_tip" },
  { index: 16, label: "ring_tip" },
  { index: 20, label: "pinky_tip" }
];

function toLandmarks(rawHands) {
  const hands = Array.isArray(rawHands) ? rawHands : [];
  return hands
    .map((hand) => {
      const landmarks = Array.isArray(hand?.landmarks) ? hand.landmarks : [];
      return landmarks
        .map((point) => ({
          x: Number(point?.x || 0),
          y: Number(point?.y || 0),
          z: Number(point?.z || 0)
        }))
        .slice(0, 21);
    })
    .filter((landmarks) => landmarks.length >= 21);
}

export function createSidecarController({ videoEl, canvasEl, onFrame, onError, onTrackerMeta }) {
  const desktopApi = globalThis.window?.desktopAPI;
  const overlayCtx = canvasEl.getContext("2d");
  const captureCanvas = document.createElement("canvas");
  const captureCtx = captureCanvas.getContext("2d");

  let running = false;
  let starting = false;
  let debugEnabled = true;
  let rafId = null;
  let frameId = 0;
  let lastSentAt = 0;
  let unsubscribe = null;
  let lifecycleToken = 0;
  let currentPushFps = Math.max(1, IPC_CONFIG.pushFps);
  let highLatencyStreak = 0;
  let lowLatencyStreak = 0;

  function getFrameIntervalMs() {
    return 1000 / Math.max(1, currentPushFps);
  }

  function updateAdaptivePushFps(latencyMs) {
    const latency = Number(latencyMs || 0);
    if (latency >= Number(IPC_CONFIG.adaptiveHighLatencyMs || 95)) {
      highLatencyStreak += 1;
      lowLatencyStreak = 0;
    } else if (latency <= Number(IPC_CONFIG.adaptiveLowLatencyMs || 60)) {
      lowLatencyStreak += 1;
      highLatencyStreak = 0;
    } else {
      highLatencyStreak = 0;
      lowLatencyStreak = 0;
    }

    if (highLatencyStreak >= Number(IPC_CONFIG.adaptiveHighWindow || 8)) {
      currentPushFps = Math.max(1, Number(IPC_CONFIG.pushFpsLow || 18));
      highLatencyStreak = 0;
    } else if (lowLatencyStreak >= Number(IPC_CONFIG.adaptiveLowWindow || 25)) {
      currentPushFps = Math.max(1, Number(IPC_CONFIG.pushFps || 24));
      lowLatencyStreak = 0;
    }
  }

  function clearOverlay() {
    overlayCtx.clearRect(0, 0, canvasEl.width, canvasEl.height);
  }

  function drawJointLabels(landmarks, color = "#d5f8ff") {
    overlayCtx.save();
    overlayCtx.fillStyle = color;
    overlayCtx.font = "12px 'Segoe UI', sans-serif";
    for (const joint of JOINT_LABELS) {
      const point = landmarks?.[joint.index];
      if (!point) continue;
      const x = point.x * canvasEl.width + 6;
      const y = point.y * canvasEl.height - 6;
      overlayCtx.fillText(joint.label, x, y);
    }
    overlayCtx.restore();
  }

  function drawFaceGuide(face) {
    if (!face?.bboxNorm) return;
    const x = face.bboxNorm.x * canvasEl.width;
    const y = face.bboxNorm.y * canvasEl.height;
    const width = face.bboxNorm.width * canvasEl.width;
    const height = face.bboxNorm.height * canvasEl.height;
    overlayCtx.save();
    overlayCtx.strokeStyle = "rgba(255, 160, 90, 0.85)";
    overlayCtx.lineWidth = 2;
    overlayCtx.strokeRect(x, y, width, height);

    if (face?.mouthNorm) {
      const mouthX = face.mouthNorm.x * canvasEl.width;
      const mouthY = face.mouthNorm.y * canvasEl.height;
      const radius = Math.max(12, Math.min(width, height) * 0.18);
      overlayCtx.beginPath();
      overlayCtx.arc(mouthX, mouthY, radius, 0, Math.PI * 2);
      overlayCtx.strokeStyle = "rgba(255, 198, 96, 0.9)";
      overlayCtx.lineWidth = 2;
      overlayCtx.stroke();
      overlayCtx.fillStyle = "rgba(255, 225, 150, 0.95)";
      overlayCtx.font = "12px 'Segoe UI', sans-serif";
      overlayCtx.fillText("mouth zone", mouthX + radius + 6, mouthY);
    }
    overlayCtx.restore();
  }

  function drawOverlay(landmarksList, face) {
    clearOverlay();
    if (!debugEnabled) return;

    for (let i = 0; i < landmarksList.length; i += 1) {
      const landmarks = landmarksList[i];
      const hue = i % 2 === 0 ? "#7afff2" : "#ffd88d";
      if (globalThis.window?.drawConnectors && globalThis.window?.HAND_CONNECTIONS) {
        globalThis.window.drawConnectors(overlayCtx, landmarks, globalThis.window.HAND_CONNECTIONS, {
          color: hue,
          lineWidth: 4
        });
      }
      if (globalThis.window?.drawLandmarks) {
        globalThis.window.drawLandmarks(overlayCtx, landmarks, {
          color: "#ffffff",
          lineWidth: 1,
          radius: 2.2
        });
      }
      if (i === 0) {
        drawJointLabels(landmarks);
      }
    }

    drawFaceGuide(face);
  }

  function handleTrackerEvent(event) {
    if (!running) return;
    const type = event?.type;
    const payload = event?.payload || {};

    if (type === "tracker_result") {
      const landmarksList = toLandmarks(payload.hands);
      const face = payload.face || null;
      updateAdaptivePushFps(payload.latencyMs);

      drawOverlay(landmarksList, face);

      onFrame?.({
        timestamp: Number(payload.ts || performance.now()),
        hasHand: landmarksList.length > 0,
        handCount: landmarksList.length,
        landmarksList,
        indexTip: landmarksList[0]?.[8] || null,
        confidence: Number(payload.confidence || 0),
        face,
        pipeline: String(payload.source || "primary_gpu"),
        quality: payload.quality || {},
        recoveryState: String(payload.recoveryState || "healthy"),
        latencyMs: Number(payload.latencyMs || 0),
        droppedFrames: Number(payload.droppedFrames || 0),
        modelReady: Boolean(payload.modelReady),
        inferenceModelVersion: String(payload.inferenceModelVersion || "none"),
        featureVectorHash: payload.featureVectorHash || null,
        decisionId: payload.decisionId || null,
        ruleScores: payload.ruleScores || {},
        onlineScores: payload.onlineScores || {},
        periodicScores: payload.periodicScores || {},
        fusedScores: payload.fusedScores || {},
        adaptivePushFps: currentPushFps,
        runtimeSource: "native_sidecar"
      });
      return;
    }

    if (type === "tracker_error") {
      onError?.({
        stage: "sidecar",
        error: payload?.message || "Sidecar error",
        code: payload?.code || "SIDECAR_ERROR",
        recoverable: payload?.recoverable !== false
      });
      return;
    }

    onTrackerMeta?.(event);
  }

  async function pushFrame(now) {
    if (!desktopApi?.pushTrackerFrame) return;
    if (!videoEl.videoWidth || !videoEl.videoHeight) return;
    if (now - lastSentAt < getFrameIntervalMs()) return;
    lastSentAt = now;

    const w = SIDE_CAR_CONFIG.width;
    const h = SIDE_CAR_CONFIG.height;
    if (captureCanvas.width !== w || captureCanvas.height !== h) {
      captureCanvas.width = w;
      captureCanvas.height = h;
    }

    if (canvasEl.width !== videoEl.videoWidth || canvasEl.height !== videoEl.videoHeight) {
      canvasEl.width = videoEl.videoWidth;
      canvasEl.height = videoEl.videoHeight;
    }

    captureCtx.drawImage(videoEl, 0, 0, w, h);
    const imageDataUrl = captureCanvas.toDataURL("image/jpeg", IPC_CONFIG.jpegQuality);
    frameId += 1;
    try {
      await desktopApi.pushTrackerFrame({
        frameId,
        timestamp: now,
        imageDataUrl
      });
    } catch (error) {
      onError?.({
        stage: "push_frame",
        error,
        recoverable: true
      });
    }
  }

  async function captureLoop() {
    if (!running) return;
    rafId = requestAnimationFrame(captureLoop);

    if (videoEl.readyState < 2 || !videoEl.videoWidth || !videoEl.videoHeight) {
      return;
    }
    await pushFrame(performance.now());
  }

  return {
    async start({ cameraId, width, height, fps }) {
      if (!desktopApi?.startTrackerSession || !desktopApi?.onTrackerEvent) {
        throw new Error("desktopAPI sidecar methods unavailable.");
      }
      if (running || starting) return;
      starting = true;
      const token = (lifecycleToken += 1);
      lastSentAt = 0;
      frameId = 0;
      currentPushFps = Math.max(1, IPC_CONFIG.pushFps);
      highLatencyStreak = 0;
      lowLatencyStreak = 0;

      if (!unsubscribe) {
        unsubscribe = desktopApi.onTrackerEvent((event) => handleTrackerEvent(event));
      }

      try {
        await desktopApi.startTrackerSession({
          cameraId: cameraId || null,
          width: Number(width || SIDE_CAR_CONFIG.width),
          height: Number(height || SIDE_CAR_CONFIG.height),
          fps: Number(fps || IPC_CONFIG.pushFps)
        });

        if (token !== lifecycleToken) {
          if (desktopApi?.stopTrackerSession) {
            await desktopApi.stopTrackerSession().catch(() => undefined);
          }
          return;
        }

        running = true;
        captureLoop();
      } finally {
        if (token === lifecycleToken) {
          starting = false;
        }
      }
    },
    async stop() {
      lifecycleToken += 1;
      starting = false;
      running = false;
      currentPushFps = Math.max(1, IPC_CONFIG.pushFps);
      highLatencyStreak = 0;
      lowLatencyStreak = 0;
      if (rafId) cancelAnimationFrame(rafId);
      rafId = null;
      clearOverlay();

      if (desktopApi?.stopTrackerSession) {
        try {
          await desktopApi.stopTrackerSession();
        } catch {
          // Ignore stop errors.
        }
      }
      if (typeof unsubscribe === "function") {
        unsubscribe();
      }
      unsubscribe = null;
    },
    setDebug(enabled) {
      debugEnabled = Boolean(enabled);
      if (!debugEnabled) clearOverlay();
    },
    async getHealth() {
      if (!desktopApi?.getTrackerHealth) return null;
      return desktopApi.getTrackerHealth();
    },
    async exportDiagnostics() {
      if (!desktopApi?.exportTrackerDiagnostics) return null;
      return desktopApi.exportTrackerDiagnostics();
    }
  };
}
