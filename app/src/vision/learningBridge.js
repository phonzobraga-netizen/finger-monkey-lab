export function createLearningBridge(desktopApi = globalThis.window?.desktopAPI) {
  async function submitFeedback(payload = {}) {
    if (!desktopApi?.submitDetectionFeedback) {
      return {
        ok: false,
        reason: "feedback_api_unavailable"
      };
    }
    return desktopApi.submitDetectionFeedback(payload);
  }

  async function getStatus() {
    if (!desktopApi?.getLearningStatus) {
      return {
        enabled: false,
        reason: "learning_api_unavailable"
      };
    }
    return desktopApi.getLearningStatus();
  }

  async function getEnabled() {
    if (!desktopApi?.getLearningEnabled) return true;
    return desktopApi.getLearningEnabled();
  }

  async function setEnabled(enabled) {
    if (!desktopApi?.setLearningEnabled) {
      return {
        ok: false,
        reason: "learning_toggle_unavailable"
      };
    }
    return desktopApi.setLearningEnabled(Boolean(enabled));
  }

  async function exportSnapshot() {
    if (!desktopApi?.exportLearningSnapshot) {
      return {
        ok: false,
        reason: "snapshot_api_unavailable"
      };
    }
    return desktopApi.exportLearningSnapshot();
  }

  async function openGatewayApp() {
    if (!desktopApi?.openGatewayApp) return false;
    return desktopApi.openGatewayApp();
  }

  async function getGatewayUrl() {
    if (!desktopApi?.getGatewayUrl) return null;
    return desktopApi.getGatewayUrl();
  }

  return {
    submitFeedback,
    getStatus,
    getEnabled,
    setEnabled,
    exportSnapshot,
    openGatewayApp,
    getGatewayUrl
  };
}
