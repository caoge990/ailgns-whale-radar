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

// ailgns.ai DAI-power sale snapshot used by the header countdown
assert.ok(snap.power && snap.power.deposits, "快照应包含 DAI 算力额度数据");
assert.equal(snap.power.source, "https://ailgns.ai/data/helix");
assert.equal(snap.power.schedule.resetHour, 0);
assert.equal(snap.power.schedule.extraReleaseHour, 12);
assert.ok(snap.power.chainTime.timestampMs > 0 && snap.power.chainTime.calibratedAt && snap.power.chainTime.source.includes("Anubis RPC"));
assert.ok(Number.isFinite(snap.power.deposits.dailyCapDai) && snap.power.deposits.dailyCapDai > 0);
assert.ok(snap.power.deposits.todayDai >= 0 && snap.power.deposits.remainingDai >= 0);
const recap = snap.power.recap;
assert.ok(recap, "快照应包含 ailgns.ai 当日抢额明细");
assert.equal(recap.date, new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(snap.power.chainTime.timestampMs)));
assert.ok(recap.participants > 0 && recap.depositTransactions >= recap.participants);
assert.ok(recap.firstTimeAddresses >= 0 && recap.firstTimeAddresses <= recap.participants);
assert.ok(recap.rounds.length >= 1 && recap.rounds.every((r) => r.seconds > 0 && r.fillPct > 0 && /^\d{2}:\d{2}$/.test(r.window)));
assert.ok(/^\d{1,2}:\d{2}:\d{2}$/.test(recap.lastDepositAt) && recap.maxDepositDai > 0);
  assert.ok(/^0x[0-9a-fA-F]{4}…[0-9a-fA-F]{4}$/.test(recap.maxDepositorShort));
  // The full address is an enrichment from a title/href. If markup omits it, the page can still
  // display the official short address; never fail a public deployment for that optional field.
  if (recap.maxDepositor != null) {
    assert.ok(/^0x[0-9a-fA-F]{40}$/.test(recap.maxDepositor));
    assert.ok(recap.maxDepositor.toLowerCase().startsWith(recap.maxDepositorShort.slice(0, 6).toLowerCase()));
    assert.ok(recap.maxDepositor.toLowerCase().endsWith(recap.maxDepositorShort.slice(-4).toLowerCase()));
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
const turbineBuys = tracked.filter((e) => e.category === "turbine_buy");
assert.ok(turbineBuys.length > 0, "应识别经 Turbine 激活的普通钱包买入");
assert.equal(turbineBuys.length, snap.metrics.turbineBuyCount);
assert.ok(Math.abs(turbineBuys.reduce((s, e) => s + e.amountAi, 0) - snap.metrics.turbineBuyAi) < 1e-6);
assert.ok(turbineBuys.every((e) => e.route === "Turbine.activate" && e.counterparty.toLowerCase() === "0xe884a336550a4482ca6a17a3f93aa30ed4ed9bad"));
const turbineUnlocks = tracked.filter((e) => e.category === "turbine_unlock");
assert.equal(turbineUnlocks.length, snap.metrics.turbineUnlockCount);
assert.ok(Math.abs(turbineUnlocks.reduce((s, e) => s + e.amountAi, 0) - snap.metrics.turbineUnlockAi) < 1e-6);
// Second OTC venue: ailgns.dev escrow fills + sell-order escrow locks must be separate from plain transfers.
const devEscrow = "0x4e730be6d46be71223ded5a32dc45799f6d4bc15";
const devEvents = tracked.filter((e) => e.otcVenue === "ailgns.dev");
assert.ok(devEvents.length > 0, "应识别 ailgns.dev OTC escrow 的资金动作");
assert.ok(devEvents.every((e) => e.counterparty.toLowerCase() === devEscrow && ["otc_buy", "otc_sell", "otc_lock", "otc_unlock"].includes(e.category)));
assert.ok(devEvents.filter((e) => e.category === "otc_sell").every((e) => e.direction === "out"));
assert.ok(devEvents.filter((e) => e.category === "otc_lock").every((e) => e.direction === "out" && e.otcOrderId));
// Direct dex_buy is only for wallets passing the direct-buy gate themselves (currently only FEE_EXEMPT).
assert.ok(tracked.filter((e) => e.category === "dex_buy").every((e) => e.route === null));
assert.ok(tracked.filter((e) => e.category === "dex_buy").every((e) => e.actor === "0xe98f3366ac45a799531e5e779079b364fabccc00"), "本轮 DEX 直接买入应只有 FEE_EXEMPT 地址");
for (const w of snap.whales) {
  const own = tracked.filter((e) => e.actor === w.addressLower);
  assert.equal(own.length, w.activityCount, `${w.address} 动作数不一致`);
  assert.ok(Math.abs((w.turbineBuyAi || 0) - own.filter((e) => e.category === "turbine_buy").reduce((s, e) => s + e.amountAi, 0)) < 1e-6);
  assert.ok(Math.abs((w.turbineUnlockAi || 0) - own.filter((e) => e.category === "turbine_unlock").reduce((s, e) => s + e.amountAi, 0)) < 1e-6);
  assert.ok(Math.abs((w.otcLockAi || 0) - own.filter((e) => e.category === "otc_lock").reduce((s, e) => s + e.amountAi, 0)) < 1e-6);
}

// P4+ leader summary is complete against official distribution; descendant counts are explicitly approximate.
const pNet = JSON.parse(fs.readFileSync(path.join(root, "data/p-level-network.json"), "utf8"));
assert.equal(pNet.rows.length, 6);
assert.equal(pNet.coverage.completeForHighLevelList, true);
assert.ok(pNet.rows.every((r) => r.level >= 4 && r.teamCount >= r.directCount && r.indirectCount === r.teamCount - r.directCount));
assert.ok(pNet.rows.every((r) => r.teamPerformanceDai > 0 && r.downlinePLevel.total >= 0));
assert.ok(pNet.rows.every((r) => Math.abs(r.teamPerformanceDai - r.teamActivePowerDai) < 1e-6 && Math.abs(r.teamActivePowerDai - Number(r.teamActivePower)) < 1e-6), "team performance must equal official teamActivePower DAI directly");
assert.ok(pNet.coverage.verifiedOfficialP1PlusFound < pNet.coverage.officialP1Plus, "descendant coverage must remain marked as approximate");

// OTC：当前两侧实时挂单
assert.ok(otc.market.spotDai > 0);
assert.equal(otc.orders.length, otc.stats.liveOrders);
assert.ok(otc.orders.every((o) => o.side === "buy" || o.side === "sell"));
for (const o of otc.orders) {
  if (o.side === "buy") {
    // Verified contract semantics: a buy order's remaining amount is DAI, not AiLGNS.
    assert.equal(o.remainingUnit, "DAI");
    assert.ok(Math.abs(o.amountAi - o.remainingAmount / o.priceDai) < 1e-9, `buy ${o.id} Ai quantity must be DAI remaining / price`);
    assert.ok(Math.abs(o.notionalDai - o.remainingAmount) < 1e-6, `buy ${o.id} notional must equal DAI remaining`);
    assert.ok(o.notionalDai <= otc.market.maxOrderDai + 1e-6, `buy ${o.id} cannot exceed max order DAI`);
  } else {
    assert.equal(o.remainingUnit, "AiLGNS");
    assert.ok(Math.abs(o.amountAi - o.remainingAmount) < 1e-9);
    assert.ok(Math.abs(o.notionalDai - o.amountAi * o.priceDai) < 1e-4);
  }
  assert.equal(o.isBig, o.notionalDai >= otc.thresholds.otcBigOrderDai);
  assert.ok(typeof o.solvent === "boolean" && Number.isFinite(o.fillableAi) && o.fillableAi >= 0 && o.fillableAi <= o.amountAi + 1e-9);
}
const sumO = (arr, k) => arr.reduce((s, x) => s + Number(x[k]), 0);
assert.ok(Math.abs(sumO(otc.orders, "amountAi") - otc.stats.buyDepthAi - otc.stats.sellDepthAi) < 1e-6);
assert.ok(Math.abs(sumO(otc.orders, "notionalDai") - otc.stats.buyNotionalDai - otc.stats.sellNotionalDai) < 1e-4);
assert.equal(otc.stats.bigOpenOrders, otc.orders.filter((o) => o.isBig).length);
assert.ok(Math.abs(sumO(otc.orders.filter((o) => o.side === "sell"), "fillableAi") - otc.stats.sellFillableAi) < 1e-6);
assert.equal(otc.stats.insolventSellOrders, otc.orders.filter((o) => o.side === "sell" && !o.solvent).length);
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
