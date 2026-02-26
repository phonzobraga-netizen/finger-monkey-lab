function normalize(value) {
  return String(value || "").trim().toLowerCase();
}

export function isVirtualCameraLabel(label, patterns = []) {
  const normalized = normalize(label);
  if (!normalized) return false;
  return (patterns || []).some((pattern) => normalized.includes(normalize(pattern)));
}

export function rankCameras(cameras = [], patterns = []) {
  const list = Array.isArray(cameras) ? cameras : [];
  return list
    .map((camera, index) => {
      const label = normalize(camera?.label);
      let score = 0;

      if (label) score += 2;
      if (label.includes("usb")) score += 2;
      if (label.includes("hd")) score += 1;
      if (label.includes("integrated")) score += 1;
      if (label.includes("webcam")) score += 1;
      if (isVirtualCameraLabel(label, patterns)) score -= 100;

      return {
        ...camera,
        rankIndex: index,
        score
      };
    })
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return a.rankIndex - b.rankIndex;
    });
}

export function resolveCameraOrder(cameras = [], preferredId = "", patterns = []) {
  const ranked = rankCameras(cameras, patterns);
  if (!ranked.length) return [];

  const preferred = String(preferredId || "");
  if (!preferred) {
    return ranked.map((camera) => String(camera.deviceId || "")).filter(Boolean);
  }

  const preferredExists = ranked.some((camera) => camera.deviceId === preferred);
  if (!preferredExists) {
    return ranked.map((camera) => String(camera.deviceId || "")).filter(Boolean);
  }

  const rest = ranked.filter((camera) => camera.deviceId !== preferred);
  return [preferred, ...rest.map((camera) => String(camera.deviceId || "")).filter(Boolean)];
}
