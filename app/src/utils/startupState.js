export const STARTUP_STATES = [
  "idle",
  "preparing_camera",
  "tracker_booting",
  "quick_tuning",
  "running",
  "degraded",
  "error"
];

const transitions = {
  idle: new Set(["preparing_camera", "running", "error"]),
  preparing_camera: new Set(["tracker_booting", "degraded", "error"]),
  tracker_booting: new Set(["quick_tuning", "running", "degraded", "error"]),
  quick_tuning: new Set(["running", "degraded", "error"]),
  running: new Set(["degraded", "error", "idle"]),
  degraded: new Set(["running", "error", "idle"]),
  error: new Set(["preparing_camera", "idle"])
};

export function canTransitionStartupState(fromState, toState) {
  if (!STARTUP_STATES.includes(fromState)) return false;
  if (!STARTUP_STATES.includes(toState)) return false;
  return Boolean(transitions[fromState]?.has(toState));
}

export function transitionStartupState(currentState, nextState) {
  if (!canTransitionStartupState(currentState, nextState)) return currentState;
  return nextState;
}

export function isOverlayDeadlineExceeded(startedAt, hardMaxMs, nowMs) {
  const start = Number(startedAt || 0);
  const maxMs = Number(hardMaxMs || 0);
  const now = Number(nowMs || Date.now());
  if (maxMs <= 0) return false;
  return now - start >= maxMs;
}

export async function withTimeout(taskPromise, timeoutMs, timeoutError) {
  const maxMs = Math.max(1, Number(timeoutMs || 1));
  let timer = null;
  try {
    return await Promise.race([
      Promise.resolve(taskPromise),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(timeoutError || new Error("timeout")), maxMs);
      })
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
