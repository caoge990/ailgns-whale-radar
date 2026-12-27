const http = require("http");
const fs = require("fs");
const path = require("path");
const CFG = require("./config");
const { collectSnapshot } = require("./collector");

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

let collecting = false;
let lastAttempt = null;
let lastSuccess = null;
let lastError = null;
let lastDurationMs = null;
let nextRefreshAt = null;
let refreshTimer = null;

function logServer(message) {
  const line = `[server ${new Date().toISOString()}] ${message}`;
  console.log(line);
  try {
    fs.mkdirSync(CFG.LOG_DIR, { recursive: true });
    fs.appendFileSync(path.join(CFG.LOG_DIR, "server.log"), line + "\n");
  } catch {}
}

function statTime(file) {
  try {
    return fs.statSync(file).mtime.toISOString();
  } catch {
    return null;
  }
}

async function refresh(reason = "auto") {
  if (collecting) {
    logServer(`refresh skipped (already collecting): ${reason}`);
    return { started: false, running: true };
  }
  collecting = true;
  const started = Date.now();
  lastAttempt = new Date(started).toISOString();
  logServer(`refresh start (${reason})`);
  try {
    const snap = await collectSnapshot();
    lastSuccess = new Date().toISOString();
    lastError = null;
    lastDurationMs = Date.now() - started;
    logServer(`refresh ok: block ${snap.meta.blockNumber}, ${snap.events.length} flow events, ${lastDurationMs}ms`);
    return { started: true, ok: true };
  } catch (e) {
    lastError = e.message || String(e);
    lastDurationMs = Date.now() - started;
    logServer(`refresh FAILED: ${e.stack || e}`);
    return { started: true, ok: false, error: lastError };
  } finally {
    collecting = false;
    if (CFG.REFRESH_MS > 0) scheduleNext();
  }
}

function scheduleNext() {
  if (refreshTimer) clearTimeout(refreshTimer);
  const due = Date.now() + CFG.REFRESH_MS;
  nextRefreshAt = new Date(due).toISOString();
  refreshTimer = setTimeout(() => refresh("timer"), CFG.REFRESH_MS);
  refreshTimer.unref?.();
}

function json(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store, max-age=0",
    "content-length": Buffer.byteLength(body),
  });
  res.end(body);
}

function readData(name) {
  try {
    return fs.readFileSync(path.join(CFG.DATA_DIR, name), "utf8");
  } catch {
    return null;
  }
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://localhost");
    if (url.pathname === "/api/health") {
      return json(res, 200, {
        ok: true,
        service: "ailgns-whale-radar",
        version: "0.1.0",
        now: new Date().toISOString(),
        collecting,
        lastAttempt,
        lastSuccess,
        lastError,
        lastDurationMs,
        nextRefreshAt,
        refreshSeconds: CFG.REFRESH_MS / 1000,
        snapshotWrittenAt: statTime(path.join(CFG.DATA_DIR, "snapshot.json")),
        otcWrittenAt: statTime(path.join(CFG.DATA_DIR, "otc.json")),
      });
    }
    if (url.pathname === "/api/refresh" && req.method === "POST") {
      if (collecting) return json(res, 200, { ok: false, running: true });
      setTimeout(() => refresh("manual-api"), 10);
      return json(res, 202, { ok: true, started: true });
    }
    if (url.pathname === "/api/snapshot") {
      const body = readData("snapshot.json");
      if (!body) return json(res, 503, { error: "snapshot not ready" });
      res.writeHead(200, { "content-type": MIME[".json"], "cache-control": "no-store, max-age=0", "content-length": Buffer.byteLength(body) });
      return res.end(body);
    }
    if (url.pathname === "/api/otc") {
      const body = readData("otc.json");
      if (!body) return json(res, 503, { error: "otc snapshot not ready" });
      res.writeHead(200, { "content-type": MIME[".json"], "cache-control": "no-store, max-age=0", "content-length": Buffer.byteLength(body) });
      return res.end(body);
    }
    let file = url.pathname === "/" ? "/index.html" : url.pathname;
    try { file = decodeURIComponent(file); } catch { return json(res, 400, { error: "bad path" }); }
    const abs = path.resolve(CFG.PUBLIC_DIR, "." + file);
    if (!abs.startsWith(CFG.PUBLIC_DIR + path.sep)) return json(res, 403, { error: "forbidden" });
    if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) {
      res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
      return res.end("Not found");
    }
    const ext = path.extname(abs).toLowerCase();
    const body = fs.readFileSync(abs);
    res.writeHead(200, {
      "content-type": MIME[ext] || "application/octet-stream",
      "cache-control": ext === ".html" ? "no-store" : "no-cache",
      "content-length": body.length,
    });
    return res.end(body);
  } catch (e) {
    logServer(`request error: ${e.stack || e}`);
    if (!res.headersSent) return json(res, 500, { error: e.message || String(e) });
    res.end();
  }
});

server.listen(CFG.PORT, CFG.HOST, () => {
  logServer(`listening http://${CFG.HOST}:${CFG.PORT} · refresh every ${CFG.REFRESH_MS / 1000}s`);
  try {
    const st = fs.statSync(path.join(CFG.DATA_DIR, "snapshot.json"));
    const age = Date.now() - st.mtimeMs;
    if (CFG.REFRESH_MS > 0) {
      const wait = age > CFG.REFRESH_MS ? 1500 : Math.max(1000, CFG.REFRESH_MS - age);
      refreshTimer = setTimeout(() => refresh("startup-age"), wait);
      nextRefreshAt = new Date(Date.now() + wait).toISOString();
      refreshTimer.unref?.();
    }
  } catch {
    if (CFG.REFRESH_MS > 0) refresh("bootstrap");
  }
});

process.on("SIGINT", () => { logServer("SIGINT"); process.exit(0); });
process.on("SIGTERM", () => { logServer("SIGTERM"); process.exit(0); });
