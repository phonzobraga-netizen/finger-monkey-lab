import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { createTrackerManager } from "./trackerManager.js";
import { createGatewayServer } from "./gatewayServer.js";
import { resolveAppProfile } from "./profile.js";

const require = createRequire(import.meta.url);
const { app, BrowserWindow, ipcMain, session } = require("electron");

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const appRoot = path.join(__dirname, "..");
const unpackedRoot = app.isPackaged ? path.join(process.resourcesPath, "app.asar.unpacked") : appRoot;
const appProfile = resolveAppProfile(process.env.MONKERS_APP_PROFILE);
const trackerManager = createTrackerManager({
  appRoot: unpackedRoot,
  modelRoot: path.join(unpackedRoot, "native-tracker", "models"),
  sidecarPath: path.join(unpackedRoot, "native-tracker", "sidecar.py"),
  sidecarExePath: path.join(unpackedRoot, "native-tracker", "build", "monkers-tracker.exe"),
  maxQueueDepth: 8,
  requestTimeoutMs: 20000,
  maxRestartsPerMinute: 8
});
const gatewayServer = createGatewayServer({
  trackerManager,
  host: "127.0.0.1"
});
let gatewayWindow = null;
const isDevProfile = appProfile === "dev";

function configurePermissions() {
  const allowed = new Set(["media", "camera", "microphone"]);

  session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback) => {
    callback(allowed.has(permission));
  });

  session.defaultSession.setPermissionCheckHandler((_webContents, permission) => {
    return allowed.has(permission);
  });
}

function createMainWindow() {
  const iconPath = path.join(__dirname, "..", "app", "public", "branding", "icon.ico");
  const indexName = isDevProfile ? "index.dev.html" : "index.html";
  const window = new BrowserWindow({
    width: 1366,
    height: 860,
    minWidth: 980,
    minHeight: 680,
    title: isDevProfile ? "Monkers Dev" : "Monkers",
    backgroundColor: "#081014",
    icon: iconPath,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      preload: path.join(__dirname, "preload.cjs")
    }
  });

  window.removeMenu();
  window.loadFile(path.join(__dirname, "..", "app", indexName));
}

function createGatewayWindow() {
  if (gatewayWindow && !gatewayWindow.isDestroyed()) {
    gatewayWindow.focus();
    return gatewayWindow;
  }

  const gatewayIndex = path.join(__dirname, "..", "gateway", "index.html");
  const preload = path.join(__dirname, "..", "gateway", "preload.cjs");
  const baseUrl = gatewayServer.getBaseUrl() || "";
  gatewayWindow = new BrowserWindow({
    width: 1200,
    height: 780,
    minWidth: 980,
    minHeight: 640,
    title: "Monkers Gateway",
    backgroundColor: "#0a1318",
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      preload
    }
  });
  gatewayWindow.removeMenu();
  gatewayWindow.on("closed", () => {
    gatewayWindow = null;
  });
  gatewayWindow.loadFile(gatewayIndex, {
    query: {
      apiBase: baseUrl
    }
  });
  return gatewayWindow;
}

function bindTrackerBridge() {
  function unavailable(reason = "unavailable_in_consumer_profile") {
    return {
      ok: false,
      reason
    };
  }

  const sendTrackerEvent = (event) => {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) {
        win.webContents.send("tracker:event", event);
      }
    }
  };

  trackerManager.on("tracker_event", sendTrackerEvent);

  ipcMain.handle("app:get-profile", async () => appProfile);
  ipcMain.handle("app:get-version", async () => app.getVersion());

  ipcMain.handle("tracker:start-session", async (_event, config) => {
    return trackerManager.startSession(config || {});
  });

  ipcMain.handle("tracker:stop-session", async () => {
    return trackerManager.stopSession();
  });

  ipcMain.handle("tracker:push-frame", async (_event, frameMeta) => {
    return trackerManager.pushFrame(frameMeta || {});
  });

  ipcMain.handle("tracker:get-health", async () => {
    return trackerManager.getHealth();
  });

  ipcMain.handle("tracker:export-diagnostics", async () => {
    if (!isDevProfile) return unavailable();
    return trackerManager.exportDiagnostics();
  });

  ipcMain.handle("learning:submit-feedback", async (_event, payload) => {
    return trackerManager.submitDetectionFeedback(payload || {});
  });

  ipcMain.handle("learning:get-status", async () => {
    return trackerManager.getLearningStatus();
  });

  ipcMain.handle("learning:get-enabled", async () => {
    return trackerManager.getLearningEnabled();
  });

  ipcMain.handle("learning:set-enabled", async (_event, payload) => {
    return trackerManager.setLearningEnabled(Boolean(payload?.enabled));
  });

  ipcMain.handle("learning:export-snapshot", async () => {
    if (!isDevProfile) return unavailable();
    return trackerManager.exportLearningSnapshot();
  });

  ipcMain.handle("app:export-support-pack", async (_event, payload) => {
    return trackerManager.exportSupportPack({
      profile: appProfile,
      appVersion: app.getVersion(),
      settings: payload?.settings || {}
    });
  });

  ipcMain.handle("gateway:open", async () => {
    if (!isDevProfile) return false;
    await gatewayServer.start().catch(() => undefined);
    createGatewayWindow();
    return true;
  });

  ipcMain.handle("gateway:url", async () => {
    if (!isDevProfile) return null;
    return gatewayServer.getBaseUrl();
  });
}

app.whenReady().then(() => {
  configurePermissions();
  if (isDevProfile) {
    gatewayServer.start().catch(() => undefined);
  }
  bindTrackerBridge();
  createMainWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createMainWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

app.on("before-quit", async () => {
  await trackerManager.dispose();
  await gatewayServer.stop();
});
