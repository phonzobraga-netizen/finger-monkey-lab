export function resolveAppProfile(rawProfile) {
  return String(rawProfile || "consumer").toLowerCase() === "dev" ? "dev" : "consumer";
}
