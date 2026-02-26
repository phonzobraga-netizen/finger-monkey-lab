const TOUR_STEPS = [
  {
    title: "Enable Camera",
    body: "Allow camera access when prompted so Monkers can see your hand."
  },
  {
    title: "Use Good Lighting",
    body: "Face a light source and keep your hand centered for reliable tracking."
  },
  {
    title: "Hold Gesture Steady",
    body: "Hold a pose for a moment to trigger clean, intentional detection."
  }
];

export function createOnboardingTour({
  rootEl,
  titleEl,
  bodyEl,
  nextBtn,
  skipBtn,
  storage,
  storageKey
}) {
  let stepIndex = 0;

  function setStorageComplete() {
    try {
      storage?.setItem(storageKey, "true");
    } catch {
      // Ignore storage write failures.
    }
  }

  function isCompleted() {
    try {
      return storage?.getItem(storageKey) === "true";
    } catch {
      return false;
    }
  }

  function renderStep() {
    const step = TOUR_STEPS[Math.min(stepIndex, TOUR_STEPS.length - 1)];
    if (titleEl) titleEl.textContent = step.title;
    if (bodyEl) bodyEl.textContent = step.body;
    if (nextBtn) {
      nextBtn.textContent = stepIndex >= TOUR_STEPS.length - 1 ? "Done" : "Next";
    }
  }

  function hide() {
    rootEl?.classList.add("hidden");
  }

  function show() {
    stepIndex = 0;
    renderStep();
    rootEl?.classList.remove("hidden");
  }

  function next() {
    if (stepIndex >= TOUR_STEPS.length - 1) {
      setStorageComplete();
      hide();
      return;
    }
    stepIndex += 1;
    renderStep();
  }

  function skip() {
    setStorageComplete();
    hide();
  }

  function bind() {
    nextBtn?.addEventListener("click", next);
    skipBtn?.addEventListener("click", skip);
  }

  function maybeShow() {
    if (!isCompleted()) {
      show();
    }
  }

  return {
    bind,
    maybeShow,
    show,
    hide
  };
}
