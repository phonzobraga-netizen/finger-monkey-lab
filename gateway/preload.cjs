const { contextBridge } = require("electron");

const search = typeof globalThis.location === "object" && typeof globalThis.location.search === "string"
  ? globalThis.location.search
  : "";
const apiBase = new URLSearchParams(search).get("apiBase") || "";

contextBridge.exposeInMainWorld("gatewayAPI", {
  getApiBase() {
    return apiBase;
  }
});
