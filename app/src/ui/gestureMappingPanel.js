import { APP_META, GESTURE_KEYS, GESTURE_META } from "../config.js";

const UNMAPPED_VALUE = "__unmapped__";
const OPTIONS = [...GESTURE_KEYS, "ignore"];
const VALID_OPTION_SET = new Set(OPTIONS);

function normalizeSelection(value) {
  const key = typeof value === "string" ? value : "";
  return VALID_OPTION_SET.has(key) ? key : null;
}

function readStoredMap(storage) {
  try {
    const raw = storage?.getItem(APP_META.storageKeys.gestureMap);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return {};
    const sanitized = {};
    for (const [fileName, gestureKey] of Object.entries(parsed)) {
      const safeKey = normalizeSelection(gestureKey);
      if (safeKey) sanitized[fileName] = safeKey;
    }
    return sanitized;
  } catch {
    return {};
  }
}

function persistMap(storage, map) {
  try {
    storage?.setItem(APP_META.storageKeys.gestureMap, JSON.stringify(map));
  } catch {
    // Ignore unavailable storage.
  }
}

function humanizeOption(value) {
  if (value === "ignore") return "Ignore";
  return GESTURE_META[value]?.label || value;
}

export function createGestureMappingPanel({ containerEl, storage = globalThis.localStorage, onChange }) {
  let assets = [];
  let values = readStoredMap(storage);

  function emitChange() {
    onChange?.({
      values: { ...values },
      unresolved: getUnresolvedCount(),
      mappedAssets: getMappedAssets()
    });
  }

  function getMappedAssets() {
    return assets.map((asset) => {
      const selected = normalizeSelection(values[asset.fileName]);
      const inferred = normalizeSelection(asset.inferredGestureKey);
      return {
        ...asset,
        selectedGestureKey: selected || inferred || null
      };
    });
  }

  function getUnresolvedCount() {
    return getMappedAssets().filter((asset) => !asset.selectedGestureKey).length;
  }

  function updateValue(fileName, next) {
    if (next === UNMAPPED_VALUE) {
      delete values[fileName];
    } else if (normalizeSelection(next)) {
      values[fileName] = next;
    } else {
      delete values[fileName];
    }
    persistMap(storage, values);
    emitChange();
  }

  function render() {
    containerEl.innerHTML = "";
    const mapped = getMappedAssets();
    const unknown = mapped.filter((asset) => !asset.inferredGestureKey && !asset.selectedGestureKey);

    const description = document.createElement("p");
    description.className = "mapping-help";
    if (!mapped.length) {
      description.textContent = "No gesture images found. Add images to `meme/` then restart Monkers.";
    } else if (unknown.length > 0) {
      description.textContent = "Assign unknown file names before Start is enabled.";
    } else {
      description.textContent = "All files have known mappings. You can still override any assignment.";
    }
    containerEl.appendChild(description);

    if (!mapped.length) return;

    for (const item of mapped) {
      const row = document.createElement("div");
      row.className = "mapping-row";

      const nameEl = document.createElement("div");
      nameEl.className = "mapping-file";
      nameEl.textContent = item.fileName;

      const select = document.createElement("select");
      select.className = "mapping-select";

      const inferred = normalizeSelection(item.inferredGestureKey);
      const autoValue = inferred || UNMAPPED_VALUE;
      const current = normalizeSelection(values[item.fileName]) || autoValue;

      const optionAuto = document.createElement("option");
      optionAuto.value = UNMAPPED_VALUE;
      optionAuto.textContent = inferred
        ? `Auto (${humanizeOption(inferred)})`
        : "Unmapped";
      select.appendChild(optionAuto);

      for (const value of OPTIONS) {
        const option = document.createElement("option");
        option.value = value;
        option.textContent = humanizeOption(value);
        select.appendChild(option);
      }

      select.value = current;
      select.addEventListener("change", () => updateValue(item.fileName, select.value));

      row.appendChild(nameEl);
      row.appendChild(select);
      containerEl.appendChild(row);
    }
  }

  function setAssets(nextAssets) {
    assets = Array.isArray(nextAssets) ? nextAssets : [];
    render();
    emitChange();
  }

  function getResolvedMap() {
    const resolved = {};
    for (const item of getMappedAssets()) {
      if (item.selectedGestureKey) resolved[item.fileName] = item.selectedGestureKey;
    }
    return resolved;
  }

  function hasUnresolved() {
    return getUnresolvedCount() > 0;
  }

  return {
    setAssets,
    getResolvedMap,
    getMappedAssets,
    hasUnresolved
  };
}
