import http from "node:http";
import { URL } from "node:url";

function jsonResponse(res, status, payload) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store"
  });
  res.end(JSON.stringify(payload));
}

export function createGatewayServer({ trackerManager, host = "127.0.0.1" }) {
  let server = null;
  let port = null;

  async function handler(req, res) {
    const requestUrl = new URL(req.url || "/", "http://localhost");
    const pathname = requestUrl.pathname;
    try {
      if (pathname === "/api/health") {
        jsonResponse(res, 200, {
          ok: true,
          health: trackerManager.getHealth()
        });
        return;
      }

      if (pathname === "/api/events") {
        const limitRaw = Number(requestUrl.searchParams.get("limit") || 120);
        const limit = Math.max(1, Math.min(1000, Number.isFinite(limitRaw) ? limitRaw : 120));
        jsonResponse(res, 200, {
          ok: true,
          events: trackerManager.getRecentEvents(limit)
        });
        return;
      }

      if (pathname === "/api/learning") {
        const status = await trackerManager.getLearningStatus();
        jsonResponse(res, 200, {
          ok: true,
          status
        });
        return;
      }

      if (pathname === "/api/snapshot") {
        const snapshot = await trackerManager.exportLearningSnapshot();
        jsonResponse(res, 200, {
          ok: true,
          snapshot
        });
        return;
      }

      jsonResponse(res, 404, {
        ok: false,
        error: "not_found"
      });
    } catch (error) {
      jsonResponse(res, 500, {
        ok: false,
        error: String(error?.message || error)
      });
    }
  }

  async function start() {
    if (server) return getBaseUrl();
    server = http.createServer((req, res) => {
      handler(req, res).catch((error) => {
        jsonResponse(res, 500, {
          ok: false,
          error: String(error?.message || error)
        });
      });
    });
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, host, () => {
        const address = server.address();
        port = Number(typeof address === "object" && address?.port ? address.port : 0);
        server?.off("error", reject);
        resolve();
      });
    });
    return getBaseUrl();
  }

  function getBaseUrl() {
    return port ? `http://${host}:${port}` : null;
  }

  async function stop() {
    if (!server) return;
    await new Promise((resolve) => server.close(() => resolve(true)));
    server = null;
    port = null;
  }

  return {
    start,
    stop,
    getBaseUrl
  };
}
