export function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

export function lerp(start, end, alpha) {
  return start + (end - start) * alpha;
}

export function distance(a, b) {
  return Math.hypot((a.x ?? 0) - (b.x ?? 0), (a.y ?? 0) - (b.y ?? 0), (a.z ?? 0) - (b.z ?? 0));
}

export function normalizedDistance(landmarks, aIdx, bIdx, scale) {
  return distance(landmarks[aIdx], landmarks[bIdx]) / Math.max(scale, 1e-5);
}
