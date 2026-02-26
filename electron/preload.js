import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

const require = createRequire(import.meta.url);
const { contextBridge, ipcRenderer } = require("electron");

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.join(__dirname, "..");
const rootMemeDir = path.join(projectRoot, "meme");
const manifestPath = path.join(projectRoot, "app", "public", "memes", "manifest.json");
const supportedExt = new Set([".png", ".jpg", ".jpeg", ".webp"]);

function isImageFile(name) {
  return supportedExt.has(path.extname(name).toLowerCase());
}

function classifyMemeAsset(fileName) {
  const lowered = fileName.toLowerCase();
  if (lowered.includes("banner")) return "banner";
  if (lowered.includes("logo")) return "logo";
  return "gesture";
}

contextBridge.exposeInMainWorld("desktopAPI", {
  getAppProfile() {
    return ipcRenderer.invoke("app:get-profile");
  },
  getAppVersion() {
    return ipcRenderer.invoke("app:get-version");
  },
  async loadMemeManifest() {
    const raw = await readFile(manifestPath, "utf8");
    return JSON.parse(raw);
  },
  async listMemeAssets() {
    try {
      const entries = await readdir(rootMemeDir, { withFileTypes: true });
      const imageFiles = entries
        .filter((entry) => entry.isFile() && isImageFile(entry.name))
        .map((entry) => ({
          name: entry.name,
          absPath: path.join(rootMemeDir, entry.name),
          type: classifyMemeAsset(entry.name)
        }));

      const bannerFile = imageFiles.find((file) => file.type === "banner") || null;
      const logoFile = imageFiles.find((file) => file.type === "logo") || null;
      const gestureFiles = imageFiles.filter((file) => file.type === "gesture");

      return {
        source: "root_meme_dir",
        rootDir: rootMemeDir,
        gestureFiles,
        bannerFile,
        logoFile
      };
    } catch {
      return {
        source: "root_meme_dir_unavailable",
        rootDir: rootMemeDir,
        gestureFiles: [],
        bannerFile: null,
        logoFile: null
      };
    }
  },
  toFileUrl(absPath) {
    return pathToFileURL(absPath).toString();
  },
  startTrackerSession(config) {
    return ipcRenderer.invoke("tracker:start-session", config || {});
  },
  stopTrackerSession() {
    return ipcRenderer.invoke("tracker:stop-session");
  },
  pushTrackerFrame(frameMeta) {
    return ipcRenderer.invoke("tracker:push-frame", frameMeta || {});
  },
  onTrackerEvent(handler) {
    if (typeof handler !== "function") return () => undefined;
    const listener = (_event, payload) => handler(payload);
    ipcRenderer.on("tracker:event", listener);
    return () => ipcRenderer.removeListener("tracker:event", listener);
  },
  getTrackerHealth() {
    return ipcRenderer.invoke("tracker:get-health");
  },
  exportTrackerDiagnostics() {
    return ipcRenderer.invoke("tracker:export-diagnostics");
  },
  submitDetectionFeedback(payload) {
    return ipcRenderer.invoke("learning:submit-feedback", payload || {});
  },
  getLearningStatus() {
    return ipcRenderer.invoke("learning:get-status");
  },
  getLearningEnabled() {
    return ipcRenderer.invoke("learning:get-enabled");
  },
  setLearningEnabled(enabled) {
    return ipcRenderer.invoke("learning:set-enabled", {
      enabled: Boolean(enabled)
    });
  },
  exportLearningSnapshot() {
    return ipcRenderer.invoke("learning:export-snapshot");
  },
  exportSupportPack(payload) {
    return ipcRenderer.invoke("app:export-support-pack", payload || {});
  },
  openGatewayApp() {
    return ipcRenderer.invoke("gateway:open");
  },
  getGatewayUrl() {
    return ipcRenderer.invoke("gateway:url");
  }
});
