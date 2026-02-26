import { GESTURE_KEYS } from "../config.js";

export function buildConsumerAssetMap(gestureImages = []) {
  const mappedByGesture = new Map();
  let ignoredUnknown = 0;

  for (const asset of Array.isArray(gestureImages) ? gestureImages : []) {
    const key = asset?.inferredGestureKey;
    if (!key || !GESTURE_KEYS.includes(key)) {
      ignoredUnknown += 1;
      continue;
    }
    if (!mappedByGesture.has(key)) {
      mappedByGesture.set(key, {
        ...asset,
        selectedGestureKey: key
      });
    }
  }

  return {
    mappedByGesture,
    ignoredUnknown
  };
}
