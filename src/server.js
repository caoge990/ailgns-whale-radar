const http = require("http");
const fs = require("fs");
const path = require("path");
const CFG = require("./config");
const { collectSnapshot } = require("./collector");
const { fetchPowerState, fetchPowerRecap } = require("./power");
const { fetchJson } = require("./helpers");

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
let powerCache = null;
let powerCacheAt = 0;
const POWER_TTL_MS = Number(process.env.POWER_TTL_MS || 20000);
// The daily recap HTML page is heavier and can be slow. It is cached separately so it never
// delays the chain-clock countdown; a scheduled background refresh keeps the last good stats.
let recapCache = null;
let recapCacheAt = 0;
let recapError = null;
let recapInFlight = null;
let recapInitialized = false;
const RECAP_TTL_MS = Number(process.env.POWER_RECAP_TTL_MS || 60000);

function shanghaiDate(ms) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(ms));
}

function seedRecapFromSnapshot() {
  if (recapInitialized) return;
  recapInitialized = true;
  try {
    const saved = JSON.parse(readData("snapshot.json") || "null");
    const r = saved?.power?.recap;
    if (r) {
      recapCache = r;
      recapCacheAt = Date.parse(r.fetchedAt || saved.power.fetchedAt) || 0;
    }
  } catch {}
}

function refreshRecapInBackground() {
  if (recapInFlight) return;
  recapInFlight = fetchPowerRecap({ timeoutMs: 15000, retries: 1 })
    .then((r) => { recapCache = r; recapCacheAt = Date.now(); recapError = null; })
    .catch((e) => { recapError = e.message || String(e); })
    .finally(() => { recapInFlight = null; });
}

function recapFields(base) {
  const chainDate = base.chainTime?.timestampMs ? shanghaiDate(base.chainTime.timestampMs) : null;
  const sameDay = recapCache && (!chainDate || !recapCache.date || recapCache.date === chainDate);
  return {
    recap: sameDay ? recapCache : null,
    recapError: recapError || (recapCache && !sameDay ? "daily recap is from a previous day; refreshing" : null),
    recapStale: Boolean(recapCache) && Date.now() - recapCacheAt > RECAP_TTL_MS * 2,
  };
}

async function getPower() {
  seedRecapFromSnapshot();
  let base;
  if (powerCache && Date.now() - powerCacheAt < POWER_TTL_MS) base = powerCache;
  else {
    try {
      base = await fetchPowerState();
      powerCache = base;
      powerCacheAt = Date.now();
    } catch (e) {
      if (powerCache) return { ...powerCache, stale: true, refreshError: e.message || String(e), ...recapFields(powerCache) };
      throw e;
    }
  }
  if (!recapCache || Date.now() - recapCacheAt > RECAP_TTL_MS) refreshRecapInBackground();
  return { ...base, ...recapFields(base) };
}

const OFFICIAL_API = "https://awakehelix.io/api/v1";
const levelProfileCache = new Map();
const LEVEL_PROFILE_TTL_MS = Number(process.env.LEVEL_PROFILE_TTL_MS || 60000);

async function getLevelProfile(address) {
  const a = String(address || "").toLowerCase();
  if (!/^0x[0-9a-f]{40}$/.test(a)) throw new Error("请输入 0x 开头的 40 位十六进制钱包地址");
  const hit = levelProfileCache.get(a);
  if (hit && Date.now() - hit.at < LEVEL_PROFILE_TTL_MS) return hit.data;
  const [l, c] = await Promise.allSettled([
    fetchJson(`${OFFICIAL_API}/level/${a}`, { retries: 2, timeoutMs: 15000 }),
    fetchJson(`${OFFICIAL_API}/community/${a}`, { retries: 2, timeoutMs: 15000 }),
  ]);
  if (l.status === "rejected" && c.status === "rejected") throw new Error("官方 P 等级与社区接口暂不可用");
  const lv = l.status === "fulfilled" ? l.value : null;
  const cm = c.status === "fulfilled" && c.value ? c.value : null;
  const team = Number(cm?.team || 0), direct = Number(cm?.direct || 0);
  const teamPower = Number(cm?.teamActivePower || 0);
  const result = {
    ok: true,
    fetchedAt: new Date().toISOString(),
    address: lv?.address || cm?.address || address,
    errors: { level: l.status === "rejected" ? String(l.reason?.message || l.reason) : null, community: c.status === "rejected" ? String(c.reason?.message || c.reason) : null },
    level: lv ? {
      evaluated: Boolean(lv.evaluated), level: lv.level ?? null, veUsd: lv.veUsd == null ? null : Number(lv.veUsd),
      selfPower: lv.selfPower == null ? null : Number(lv.selfPower), zones: lv.zones == null ? null : lv.zones.map(Number),
      directCount: lv.directCount ?? null, lastEvaluatedDay: lv.lastEvaluatedDay ?? null, currentDay: lv.currentDay ?? null, reason: lv.reason ?? null,
    } : null,
    community: cm ? {
      bound: Boolean(cm.bound), boundAt: cm.boundAt ?? null, referrer: cm.referrer ?? null, currentDay: cm.currentDay ?? null,
      directCount: direct, teamCount: team, indirectCount: Math.max(0, team - direct),
      // Official UI labels teamActivePower directly as a DAI amount (团队生效算力 DAI).
      // It is already in DAI-value terms; do NOT divide by the 1 DAI -> 2.5 Power rate.
      teamActivePower: cm.teamActivePower ?? "0", teamActivePowerDai: teamPower, teamPerformanceDai: teamPower,
      nodeDepth: cm.level ?? null,
    } : null,
  };
  levelProfileCache.set(a, { at: Date.now(), data: result });
  if (levelProfileCache.size > 500) levelProfileCache.delete(levelProfileCache.keys().next().value);
  return result;
}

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
    if (url.pathname === "/api/power") {
      try {
        // serverNowMs lets the browser project the cached chain-time anchor without
        // trusting the visitor's wall clock (the client only measures monotonic elapsed time).
        return json(res, 200, { ...(await getPower()), serverNowMs: Date.now() });
      } catch (e) {
        return json(res, 502, { ok: false, error: "DAI 算力额度数据暂不可用：" + (e.message || String(e)) });
      }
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
    if (url.pathname === "/api/level-leaders") {
      const body = readData("p-level-network.json");
      if (!body) return json(res, 503, { error: "P 等级高等级地址列表尚未生成" });
      res.writeHead(200, { "content-type": MIME[".json"], "cache-control": "no-store, max-age=0", "content-length": Buffer.byteLength(body) });
      return res.end(body);
    }
    if (url.pathname === "/api/level-profile") {
      try {
        return json(res, 200, await getLevelProfile(url.searchParams.get("address")));
      } catch (e) {
        return json(res, 400, { ok: false, error: e.message || String(e) });
      }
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
