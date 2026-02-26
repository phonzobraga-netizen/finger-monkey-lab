export function mapFriendlyError({ stage = "", error = null, code = "", recoverable = false } = {}) {
  const rawCode = String(code || "").toUpperCase();
  const name = String(error?.name || "");
  const message = String(error?.message || "");

  if (stage === "camera") {
    if (message.toLowerCase().includes("timeout") || message.includes("camera_request_timeout")) {
      return {
        code: "unknown",
        title: "Camera response timed out",
        message: "The camera did not respond in time.",
        action: "Check Windows camera privacy for desktop apps, then press Start again."
      };
    }
    if (name === "NotAllowedError") {
      return {
        code: "camera_denied",
        title: "Camera permission needed",
        message: "Please allow camera access in system/browser settings.",
        action: "Enable permission, then press Start again."
      };
    }
    if (name === "NotReadableError" || name === "AbortError") {
      return {
        code: "unknown",
        title: "Camera is unavailable",
        message: "We found a camera, but Windows could not open it.",
        action: "Check privacy settings, reconnect the camera, then press Start again."
      };
    }
    if (name === "NotFoundError" || name === "OverconstrainedError") {
      return {
        code: "no_camera",
        title: "No camera available",
        message: "A camera could not be found.",
        action: "Connect a camera and restart the app."
      };
    }
    return {
      code: "unknown",
      title: "Camera setup failed",
      message: "We couldn't start the camera.",
      action: "Close apps using your camera and try again."
    };
  }

  if (rawCode.includes("PIPELINE_RESTART")) {
    return {
      code: "tracker_recovering",
      title: "Recovering tracking",
      message: "Tracking paused briefly and is recovering."
    };
  }

  if (rawCode.includes("SIDECAR_START") || rawCode.includes("TRACKER_START")) {
    return {
      code: "tracker_start_failed",
      title: "Tracking engine unavailable",
      message: "Advanced tracking could not start.",
      action: "The app will switch to safe tracking mode automatically."
    };
  }

  if (
    rawCode.includes("TRACKER_UNUSABLE") ||
    rawCode.includes("AUTO_RECOVERY_FAILED") ||
    rawCode.includes("RECOVERY_BUDGET_EXCEEDED") ||
    rawCode.includes("TRACKER_UNAVAILABLE")
  ) {
    return {
      code: "tracker_unavailable",
      title: "Tracking interrupted",
      message: "Tracking became unstable.",
      action: "We switched to safe tracking mode."
    };
  }

  if (recoverable) {
    return {
      code: "tracker_recovering",
      title: "Recovering tracking",
      message: "Tracking is adjusting."
    };
  }

  if (message.toLowerCase().includes("timeout")) {
    return {
      code: "tracker_recovering",
      title: "Still starting",
      message: "Startup is taking longer than expected.",
      action: "The app is continuing in safe mode."
    };
  }

  return {
    code: "unknown",
    title: "Something went wrong",
    message: "Please try again.",
    action: "If this keeps happening, restart the app."
  };
}
