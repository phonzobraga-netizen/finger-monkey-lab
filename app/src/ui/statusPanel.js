export function createStatusPanel({ trackingEl, scoreEl, holdEl, cooldownEl, messageEl }) {
  function set({ tracking, score, hold, cooldown, message }) {
    if (trackingEl && tracking !== undefined) trackingEl.textContent = tracking;
    if (scoreEl && score !== undefined) scoreEl.textContent = score;
    if (holdEl && hold !== undefined) holdEl.textContent = hold;
    if (cooldownEl && cooldown !== undefined) cooldownEl.textContent = cooldown;
    if (messageEl && typeof message === "string") messageEl.textContent = message;
  }

  return { set };
}
