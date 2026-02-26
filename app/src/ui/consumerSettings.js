export function createConsumerSettings({
  rootEl,
  openBtn,
  closeBtn,
  learningToggleEl,
  appVersionEl,
  supportExportBtn,
  supportStatusEl,
  onLearningToggle,
  onExportSupport
}) {
  function open() {
    rootEl?.classList.remove("hidden");
  }

  function close() {
    rootEl?.classList.add("hidden");
  }

  function setAppVersion(version) {
    if (appVersionEl) appVersionEl.textContent = String(version || "unknown");
  }

  function setLearningEnabled(enabled) {
    if (learningToggleEl) learningToggleEl.checked = Boolean(enabled);
  }

  function setSupportStatus(message = "", tone = "info") {
    if (!supportStatusEl) return;
    supportStatusEl.textContent = message;
    supportStatusEl.classList.remove("warning", "error");
    if (tone === "warning") supportStatusEl.classList.add("warning");
    if (tone === "error") supportStatusEl.classList.add("error");
  }

  function setSupportBusy(busy) {
    if (supportExportBtn) supportExportBtn.disabled = Boolean(busy);
  }

  function bind() {
    openBtn?.addEventListener("click", open);
    closeBtn?.addEventListener("click", close);
    rootEl?.addEventListener("click", (event) => {
      if (event.target === rootEl) close();
    });
    learningToggleEl?.addEventListener("change", () => {
      onLearningToggle?.(Boolean(learningToggleEl.checked));
    });
    supportExportBtn?.addEventListener("click", () => {
      onExportSupport?.();
    });
  }

  return {
    bind,
    open,
    close,
    setAppVersion,
    setLearningEnabled,
    setSupportStatus,
    setSupportBusy
  };
}
