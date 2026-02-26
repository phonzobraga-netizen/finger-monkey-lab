import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { app, BrowserWindow } = require("electron");

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function parseApiBase() {
  const arg = process.argv.find((item) => item.startsWith("--api-base="));
  return arg ? arg.slice("--api-base=".length) : "http://127.0.0.1:47831";
}

function createWindow() {
  const apiBase = parseApiBase();
  const win = new BrowserWindow({
    width: 1200,
    height: 780,
    minWidth: 980,
    minHeight: 640,
    title: "Monkers Gateway",
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      preload: path.join(__dirname, "preload.cjs")
    }
  });
  win.removeMenu();
  win.loadFile(path.join(__dirname, "index.html"), {
    query: {
      apiBase
    }
  });
}

app.whenReady().then(createWindow);
app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
