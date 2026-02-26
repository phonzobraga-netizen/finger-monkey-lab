import { APP_META } from "../config.js";

function readVisibility(storage) {
  try {
    const value = storage?.getItem(APP_META.storageKeys.homeVisible);
    if (value == null) return true;
    return value !== "false";
  } catch {
    return true;
  }
}

function writeVisibility(storage, visible) {
  try {
    storage?.setItem(APP_META.storageKeys.homeVisible, String(Boolean(visible)));
  } catch {
    // Ignore storage write failures.
  }
}

export function createHomeGate({
  rootEl,
  enterBtn,
  rememberToggle,
  bannerEl,
  logoEl,
  storage = globalThis.localStorage
}) {
  let visible = readVisibility(storage);

  function setBranding({ bannerUrl, logoUrl }) {
    if (bannerUrl && bannerEl) bannerEl.src = bannerUrl;
    if (logoUrl && logoEl) logoEl.src = logoUrl;
  }

  function show() {
    visible = true;
    rootEl.classList.remove("hidden");
  }

  function hide() {
    visible = false;
    rootEl.classList.add("hidden");
  }

  function bind() {
    if (rememberToggle) {
      rememberToggle.checked = !readVisibility(storage);
    }

    enterBtn?.addEventListener("click", () => {
      const dontShow = Boolean(rememberToggle?.checked);
      writeVisibility(storage, !dontShow);
      hide();
    });
  }

  function init() {
    if (visible) show();
    else hide();
  }

  return {
    bind,
    init,
    show,
    hide,
    setBranding
  };
}
