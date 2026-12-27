const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const snap = JSON.parse(fs.readFileSync(path.join(root, "data/snapshot.json"), "utf8"));
const otc = JSON.parse(fs.readFileSync(path.join(root, "data/otc.json"), "utf8"));
const levels = require("../src/levels");

assert.equal(typeof levels.collectLevels, "function");
assert.equal(snap.meta.windowHours, 24);
assert.equal(snap.whales.length, 50, "外部大户 Top 50 应在榜");
assert.equal(snap.meta.pLevelsError, null, "大户 P 等级采集不应报错");
assert.ok(snap.meta.blockNumber > 20_000_000);
assert.ok(snap.token.priceDai > 0);
assert.equal(snap.metrics.trackedCount, snap.whales.length);

// 分层与排序
for (let i = 1; i < snap.whales.length; i++) {
  assert.ok(snap.whales[i - 1].balanceAi >= snap.whales[i].balanceAi, "大户榜需按余额降序");
}
for (const w of snap.whales) {
  if (w.balanceAi >= snap.thresholds.coreAi) assert.equal(w.tier, "core", `${w.address} 应为核心`);
  else if (w.balanceAi >= snap.thresholds.watchAi) assert.equal(w.tier, "watch", `${w.address} 应为观察`);
  else assert.equal(w.tier, "fallback");
}
const whaleSet = new Set(snap.whales.map((w) => w.addressLower));
const protoSet = new Set(snap.protocolHolders.map((p) => p.addressLower));
for (const a of whaleSet) assert.ok(!protoSet.has(a), `协议地址 ${a} 不应出现在外部大户榜`);

// P等级：已评估人数 = 各等级之和；钱包状态与大户榜一致
assert.ok(snap.pLevels && Array.isArray(snap.pLevels.distribution));
const members = snap.pLevels.distribution.reduce((s, x) => s + Number(x.members), 0);
assert.equal(members, snap.pLevels.evaluated, "distribution 人数之和应等于 evaluated");
assert.equal(snap.pLevels.meta.failedAddresses, 0, "本次应无 P等级地址请求失败");
for (const w of snap.whales) {
  assert.ok("pLevelInfo" in w, "大户应带 pLevelInfo");
  assert.ok(w.pLevelInfo === null || typeof w.pLevelInfo.evaluated === "boolean", "P等级字段应合法");
}

// 流向数据应按时间/区块倒序；统计应与事件重算一致
for (let i = 1; i < snap.events.length; i++) assert.ok(snap.events[i - 1].block >= snap.events[i].block, "事件需按区块倒序");
const tracked = snap.events.filter((e) => e.tracked);
assert.equal(tracked.length, snap.metrics.trackedEventCount);
const inflow = tracked.filter((e) => e.direction === "in").reduce((s, e) => s + e.amountAi, 0);
const outflow = tracked.filter((e) => e.direction === "out").reduce((s, e) => s + e.amountAi, 0);
assert.ok(Math.abs(inflow - snap.metrics.inflowAi) < 1e-6);
assert.ok(Math.abs(outflow - snap.metrics.outflowAi) < 1e-6);
assert.ok(Math.abs((inflow - outflow) - snap.metrics.netFlowAi) < 1e-6);
for (const w of snap.whales) {
  const own = tracked.filter((e) => e.actor === w.addressLower);
  assert.equal(own.length, w.activityCount, `${w.address} 动作数不一致`);
}

// OTC：当前两侧实时挂单
assert.ok(otc.market.spotDai > 0);
assert.equal(otc.orders.length, otc.stats.liveOrders);
assert.ok(otc.orders.every((o) => o.side === "buy" || o.side === "sell"));
assert.equal(otc.stats.bigOpenOrders, otc.orders.filter((o) => o.isBig).length);
assert.equal(otc.stats.bigFillsCount, otc.fills.filter((f) => f.isBig).length);
for (const f of otc.fills) {
  assert.ok(f.amountAi > 0 && f.priceDai > 0 && f.daiAmount > 0);
  assert.ok(["buy", "sell"].includes(f.takerSide));
}

(async () => {
  try {
    const [healthRes, snapshotRes, otcRes] = await Promise.all([
      fetch("http://127.0.0.1:8796/api/health", { signal: AbortSignal.timeout(1500) }),
      fetch("http://127.0.0.1:8796/api/snapshot", { signal: AbortSignal.timeout(1500) }),
      fetch("http://127.0.0.1:8796/api/otc", { signal: AbortSignal.timeout(1500) }),
    ]);
    assert.ok(healthRes.ok && snapshotRes.ok && otcRes.ok);
    const health = await healthRes.json();
    assert.equal(health.ok, true);
    assert.ok(health.refreshSeconds > 0, "服务端应启用定时刷新");
    console.log(`online health: ok · refresh ${health.refreshSeconds}s · snapshot ${health.snapshotWrittenAt}`);
  } catch (e) {
    if (e.name === "TimeoutError" || e.name === "TypeError") console.log("online check skipped: server not running");
    else throw e;
  }
  console.log(JSON.stringify({
    status: "PASS",
    snapshotAt: snap.meta.generatedAt,
    block: snap.meta.blockNumber,
    priceDai: snap.token.priceDai,
    trackedWhales: snap.whales.length,
    trackedEvents: tracked.length,
    pLevels: Object.fromEntries(snap.pLevels.distribution.map((x) => [`P${x.level}`, x.members])),
    whalePLevels: snap.whales.reduce((a, w) => { const k = w.pLevelInfo?.evaluated ? `P${w.pLevelInfo.level}` : "未评估"; a[k] = (a[k] || 0) + 1; return a; }, {}),
    otcLiveOrders: otc.stats.liveOrders,
    otcBigOpenOrders: otc.stats.bigOpenOrders,
    otcBigFills: otc.stats.bigFillsCount,
  }, null, 2));
})().catch((e) => { console.error(e); process.exit(1); });
