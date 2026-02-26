import { GESTURE_KEYS, GESTURE_META } from "../config.js";

export function createFeedbackPanel({ containerEl, onFeedback }) {
  if (!containerEl) {
    return {
      setContext() {},
      setStatus() {}
    };
  }

  containerEl.innerHTML = "";

  const title = document.createElement("h3");
  title.textContent = "Feedback";

  const description = document.createElement("p");
  description.className = "feedback-help";
  description.textContent = "Label detections so Monkers can learn and reduce false positives.";

  const expectedSelect = document.createElement("select");
  expectedSelect.className = "feedback-select";
  const autoOption = document.createElement("option");
  autoOption.value = "";
  autoOption.textContent = "Expected gesture (optional)";
  expectedSelect.appendChild(autoOption);
  for (const key of GESTURE_KEYS) {
    const option = document.createElement("option");
    option.value = key;
    option.textContent = GESTURE_META[key]?.label || key;
    expectedSelect.appendChild(option);
  }

  const buttonsRow = document.createElement("div");
  buttonsRow.className = "feedback-buttons";

  const correctBtn = document.createElement("button");
  correctBtn.type = "button";
  correctBtn.textContent = "Mark Correct";

  const falseBtn = document.createElement("button");
  falseBtn.type = "button";
  falseBtn.textContent = "False Positive";

  const missedBtn = document.createElement("button");
  missedBtn.type = "button";
  missedBtn.textContent = "Missed Gesture";

  buttonsRow.appendChild(correctBtn);
  buttonsRow.appendChild(falseBtn);
  buttonsRow.appendChild(missedBtn);

  const status = document.createElement("div");
  status.className = "feedback-status";
  status.textContent = "No active decision yet.";

  containerEl.appendChild(title);
  containerEl.appendChild(description);
  containerEl.appendChild(expectedSelect);
  containerEl.appendChild(buttonsRow);
  containerEl.appendChild(status);

  let currentContext = {
    decisionId: null,
    activeGestureKey: null
  };

  async function emit(labelType) {
    if (!currentContext.decisionId && labelType !== "missed") {
      status.textContent = "No decision to label yet.";
      return;
    }
    const payload = {
      decisionId: currentContext.decisionId,
      predictedGesture: currentContext.activeGestureKey || null,
      expectedGesture: expectedSelect.value || currentContext.activeGestureKey || null,
      labelType,
      explicit: true,
      reason: "user_feedback"
    };
    const result = await onFeedback?.(payload);
    if (result?.ok === false) {
      status.textContent = `Feedback failed: ${result.reason || "unknown_error"}`;
      return;
    }
    status.textContent = `Feedback saved: ${labelType}.`;
  }

  correctBtn.addEventListener("click", () => emit("correct"));
  falseBtn.addEventListener("click", () => emit("false_positive"));
  missedBtn.addEventListener("click", () => emit("missed"));

  return {
    setContext({ decisionId, activeGestureKey }) {
      currentContext = {
        decisionId: decisionId || null,
        activeGestureKey: activeGestureKey || null
      };
      const activeLabel = activeGestureKey ? GESTURE_META[activeGestureKey]?.label || activeGestureKey : "none";
      status.textContent = `Decision: ${decisionId || "none"} | Active: ${activeLabel}`;
    },
    setStatus(message) {
      status.textContent = message || "";
    }
  };
}
