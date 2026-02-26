export function createMiniGestureWindow({ hostEl, transitionMs = 120 }) {
  const root = document.createElement("div");
  root.className = "mini-gesture-window hidden";

  const image = document.createElement("img");
  image.className = "mini-gesture-image";
  image.alt = "Gesture target image";

  const title = document.createElement("div");
  title.className = "mini-gesture-title";

  const hint = document.createElement("div");
  hint.className = "mini-gesture-hint";

  root.appendChild(image);
  root.appendChild(title);
  root.appendChild(hint);
  hostEl.appendChild(root);

  let activeKey = null;
  let hideTimer = null;

  function clearHideTimer() {
    if (!hideTimer) return;
    clearTimeout(hideTimer);
    hideTimer = null;
  }

  function show({ gestureKey, imageUrl, label, instruction }) {
    if (!imageUrl) return;
    clearHideTimer();

    const switching = activeKey && activeKey !== gestureKey;
    activeKey = gestureKey;

    if (switching) {
      root.classList.add("switching");
      hideTimer = setTimeout(() => {
        image.src = imageUrl;
        title.textContent = label || "Gesture";
        hint.textContent = instruction || "";
        root.classList.remove("switching");
      }, transitionMs);
    } else {
      image.src = imageUrl;
      title.textContent = label || "Gesture";
      hint.textContent = instruction || "";
    }

    root.classList.remove("hidden");
  }

  function hide() {
    clearHideTimer();
    activeKey = null;
    root.classList.add("switching");
    hideTimer = setTimeout(() => {
      root.classList.add("hidden");
      root.classList.remove("switching");
      image.removeAttribute("src");
      title.textContent = "";
      hint.textContent = "";
    }, transitionMs);
  }

  return {
    show,
    hide,
    getActiveKey() {
      return activeKey;
    }
  };
}
