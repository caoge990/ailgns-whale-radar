const fs = require("fs");
const path = require("path");
const { ethers } = require("ethers");
const CFG = require("./config");
const { fetchJson, rpc, mapLimit, addrFromTopic, chunkRanges, hex, lower, short } = require("./helpers");
const { buildLabelBook, classifyHolder } = require("./labels");
const { collectOtc } = require("./otc");
const { collectLevels } = require("./levels");

const OTC_ABI = require("./abis/otc.json");
const OTC_IFACE = new ethers.Interface(OTC_ABI);

const TRANSFER_TOPIC = ethers.id("Transfer(address,address,uint256)");
const SWAP_TOPIC = ethers.id("Swap(address,uint256,uint256,uint256,uint256,address)");
const MINT_TOPIC = ethers.id("Mint(address,uint256,uint256)");
const BURN_TOPIC = ethers.id("Burn(address,uint256,uint256,address)");
const ORDER_FILLED_TOPIC = OTC_IFACE.getEvent("OrderFilled").topicHash;
const ZERO = "0x0000000000000000000000000000000000000000";
// Public gateways can intermittently return HTML rate-limit/timeout pages (especially from
// shared CI runners). Rotate RPC endpoints with backoff; the caller may split a range on failure.
const RPC_READ_OPTIONS = {
  fallbackUrls: CFG.RPC_FALLBACKS,
  retries: 8,
  timeoutMs: 30000,
  minDelayMs: 800,
  maxDelayMs: 9000,
};
const RPC_RECEIPT_OPTIONS = {
  fallbackUrls: CFG.RPC_FALLBACKS,
  retries: 5,
  timeoutMs: 25000,
  minDelayMs: 450,
  maxDelayMs: 3500,
};

const CATEGORY_LABELS = {
  dex_buy: "DEX 买入",
  dex_sell: "卖到 DEX 池",
  otc_buy: "OTC 买入",
  otc_sell: "OTC 卖出",
  add_liquidity: "添加流动性",
  remove_liquidity: "撤出流动性",
  gauge_reward: "领取 Gauge 奖励",
  protocol_in: "协议转入",
  protocol_out: "协议转出",
  transfer_in: "收到转账",
  transfer_out: "转出",
};

function logStep(message) {
  console.log(`[collector ${new Date().toISOString()}] ${message}`);
}

function toNumber(raw, decimals = 18) {
  return Number(ethers.formatUnits(raw, decimals));
}

async function fetchHolders(labelBook, totalSupply) {
  let url = `${CFG.BLOCKSCOUT}/tokens/${CFG.TOKEN}/holders`;
  const holders = [];
  let pages = 0;
  let externalCount = 0;
  while (url && pages < 15 && externalCount < CFG.THRESHOLDS.topExternal) {
    const j = await fetchJson(url, { timeoutMs: 30000 });
    pages++;
    for (const item of j.items || []) {
      const address = item.address.hash;
      const raw = BigInt(item.value);
      const balanceAi = toNumber(raw, 18);
      const c = classifyHolder(address, item.address.is_contract, labelBook);
      const holder = {
        address,
        addressLower: lower(address),
        balanceAi,
        balanceRaw: raw.toString(),
        balanceUsd: balanceAi * sharedPrice,
        sharePct: totalSupply > 0n ? Number((raw * 1_000_000n) / totalSupply) / 10_000 : 0,
        isContract: Boolean(item.address.is_contract),
        group: c.group,
        label: c.label,
        labelKind: c.labelKind,
      };
      holders.push(holder);
      if (c.group === "external") externalCount++;
    }
    if (!j.next_page_params) break;
    url = `${CFG.BLOCKSCOUT}/tokens/${CFG.TOKEN}/holders?${new URLSearchParams(
      Object.entries(j.next_page_params).map(([k, v]) => [k, String(v)]),
    )}`;
  }
  return { holders, pages };
}

// Set by collectSnapshot before fetchHolders; avoids an extra price round-trip inside pagination.
let sharedPrice = 0;

async function scanTransferCandidates(fromBlock, toBlock, trackedSet) {
  // Smaller ranges are gentler on gateways and make a single failed request cheaper to retry.
  const ranges = chunkRanges(fromBlock, toBlock, CFG.SCAN_CHUNK_BLOCKS);
  const candidates = new Map();
  const eventThresholdRaw = BigInt(CFG.THRESHOLDS.eventAi) * 10n ** 18n;
  const notableRaw = BigInt(CFG.THRESHOLDS.notableTradeAi) * 10n ** 18n;
  let totalTransfers = 0;
  let cursor = 0;
  let done = 0;
  const startedAt = Date.now();
  const isMarketVenue = (a) => Boolean(CFG.POOLS[a]) || a === lower(CFG.OTC);
  async function getTransferLogs(a, b, depth = 0) {
    try {
      return await rpc(CFG.RPC_URL, "eth_getLogs", [
        { address: CFG.TOKEN, fromBlock: hex(a), toBlock: hex(b), topics: [TRANSFER_TOPIC] },
      ], RPC_READ_OPTIONS);
    } catch (e) {
      if (b <= a || depth >= 2) throw e;
      const mid = Math.floor((a + b) / 2);
      logStep(`区块 ${a}-${b} 日志读取失败，拆成两段再试：${String(e.message).slice(0, 130)}`);
      // Run the two halves sequentially so this recovery path does not add more concurrency.
      const left = await getTransferLogs(a, mid, depth + 1);
      const right = await getTransferLogs(mid + 1, b, depth + 1);
      return [...left, ...right];
    }
  }
  async function worker() {
    while (cursor < ranges.length) {
      const [a, b] = ranges[cursor++];
      const logs = await getTransferLogs(a, b);
      for (const log of logs) {
        const from = addrFromTopic(log.topics[1]);
        const to = addrFromTopic(log.topics[2]);
        const raw = BigInt(log.data);
        totalTransfers++;
        const involvesTracked = trackedSet.has(from) || trackedSet.has(to);
        const isLarge = raw >= eventThresholdRaw;
        const isMarket = raw >= notableRaw && (isMarketVenue(from) || isMarketVenue(to));
        if (!involvesTracked && !isLarge && !isMarket) continue;
        const k = lower(log.transactionHash);
        let c = candidates.get(k);
        if (!c) {
          c = { txHash: log.transactionHash, tracked: false, large: false, market: false, block: parseInt(log.blockNumber, 16) };
          candidates.set(k, c);
        }
        if (involvesTracked) c.tracked = true;
        if (isLarge) c.large = true;
        if (isMarket) c.market = true;
      }
      done++;
      if (done % 4 === 0 || done === ranges.length) {
        logStep(`转账日志 ${done}/${ranges.length} 已扫描，候选交易 ${candidates.size}`);
      }
    }
  }
  await Promise.all(Array.from({ length: CFG.SCAN_CONCURRENCY }, () => worker()));
  return {
    candidates: [...candidates.values()],
    stats: {
      ranges: ranges.length,
      totalTransfers,
      candidateTransactions: candidates.size,
      scanMs: Date.now() - startedAt,
    },
  };
}

function parseAiTransfers(receiptLogs) {
  const net = new Map();
  const transfers = [];
  for (const l of receiptLogs) {
    if (lower(l.address) !== lower(CFG.TOKEN) || lower(l.topics[0]) !== lower(TRANSFER_TOPIC)) continue;
    const from = addrFromTopic(l.topics[1]);
    const to = addrFromTopic(l.topics[2]);
    const value = BigInt(l.data);
    net.set(from, (net.get(from) || 0n) - value);
    net.set(to, (net.get(to) || 0n) + value);
    transfers.push({ from, to, value });
  }
  return { net, transfers };
}

function pickCounterparty(net, actor, labels) {
  const actorNet = net.get(actor) || 0n;
  const positive = actorNet > 0n;
  let best = null;
  for (const [a, v] of net.entries()) {
    if (a === actor || a === ZERO || v === 0n) continue;
    const opposite = positive ? v < 0n : v > 0n;
    if (!opposite) continue;
    if ((labels.get(a)?.kind === "pool" || a === lower(CFG.OTC))) continue;
    if (!best || (v < 0n ? -v : v) > (best.v < 0n ? -best.v : best.v)) best = { a, v };
  }
  return best?.a || null;
}

async function fetchReceipts(candidates) {
  let ok = 0;
  const errors = [];
  const receipts = await mapLimit(candidates, CFG.RECEIPT_CONCURRENCY, async (c) => {
    try {
      const r = await rpc(CFG.RPC_URL, "eth_getTransactionReceipt", [c.txHash], RPC_RECEIPT_OPTIONS);
      if (!r) throw new Error("empty receipt");
      ok++;
      return r;
    } catch (e) {
      errors.push({ txHash: c.txHash, error: e.message.slice(0, 160) });
      return null;
    }
  });
  return { receipts: receipts.filter(Boolean), ok, errors };
}

async function fetchBlockTimes(blockNumbers) {
  const numbers = [...new Set(blockNumbers.map((x) => Number(x)))];
  const map = new Map();
  await mapLimit(numbers, 5, async (bn) => {
    try {
      const b = await rpc(CFG.RPC_URL, "eth_getBlockByNumber", [hex(bn), false], RPC_RECEIPT_OPTIONS);
      map.set(bn, Number(b.timestamp));
    } catch (e) {
      map.set(bn, 0);
    }
  });
  return map;
}

function analyzeReceipt(receipt, timestamp, ctx) {
  const { trackedMap, labels, priceDai } = ctx;
  const { net, transfers } = parseAiTransfers(receipt.logs);
  const swaps = [];
  const mints = [];
  const burns = [];
  const otcFills = [];
  for (const l of receipt.logs) {
    const addr = lower(l.address);
    const topic = lower(l.topics?.[0] || "");
    if (CFG.POOLS[addr]) {
      if (topic === lower(SWAP_TOPIC)) swaps.push(addr);
      else if (topic === lower(MINT_TOPIC)) mints.push(addr);
      else if (topic === lower(BURN_TOPIC)) burns.push(addr);
    }
    if (addr === lower(CFG.OTC) && topic === lower(ORDER_FILLED_TOPIC)) {
      try {
        const ev = OTC_IFACE.parseLog(l);
        otcFills.push({
          orderId: ev.args.id.toString(),
          taker: lower(ev.args.taker),
          amountAi: toNumber(ev.args.ailgnsAmount),
          daiAmount: toNumber(ev.args.daiAmount),
          daiFee: toNumber(ev.args.daiFee),
        });
      } catch {}
    }
  }
  const txFrom = lower(receipt.from);
  const trackedActors = [...net.keys()].filter((a) => trackedMap.has(a) && (net.get(a) || 0n) !== 0n);
  const candidates = [];
  for (const a of trackedActors) candidates.push(a);
  // All-market feed: identify the main non-protocol AiLGNS recipient/sender in this transaction.
  let marketLead = null;
  for (const [a, v] of net.entries()) {
    if (v === 0n || a === ZERO || CFG.POOLS[a] || a === lower(CFG.OTC)) continue;
    if (labels.get(a) && labels.get(a).kind !== "external") continue;
    if (!marketLead || (v < 0n ? -v : v) > (net.get(marketLead) < 0n ? -net.get(marketLead) : net.get(marketLead))) marketLead = a;
  }
  if (!marketLead && txFrom !== ZERO && net.has(txFrom)) marketLead = txFrom;
  const largeHappened = [...net.values()].some((v) => (v < 0n ? -v : v) >= BigInt(CFG.THRESHOLDS.eventAi) * 10n ** 18n);
  const isMarketAction = swaps.length > 0 || otcFills.length > 0 || mints.length > 0 || burns.length > 0;
  if (marketLead && !trackedActors.includes(marketLead) && (isMarketAction || largeHappened)) {
    candidates.push(marketLead);
  }
  const events = [];
  for (const actor of [...new Set(candidates)]) {
    const rawNet = net.get(actor) || 0n;
    if (rawNet === 0n) continue;
    const amountAi = Math.abs(toNumber(rawNet, 18));
    const direction = rawNet > 0n ? "in" : "out";
    const tracked = trackedMap.has(actor);
    let category;
    let counterparty = null;
    let poolKey = null;
    let otcFill = null;
    if (otcFills.length > 0) {
      category = direction === "in" ? "otc_buy" : "otc_sell";
      counterparty = CFG.OTC;
      otcFill = otcFills.find((f) => f.taker === actor) || otcFills[0];
    } else if (swaps.length > 0) {
      category = direction === "in" ? "dex_buy" : "dex_sell";
      const chosen = swaps.includes("0x0a1cce65d995c6c5100e6f5ba3c388ef34cecaf0")
        ? "0x0a1cce65d995c6c5100e6f5ba3c388ef34cecaf0"
        : swaps[0];
      counterparty = chosen;
      poolKey = CFG.POOLS[chosen]?.key || null;
    } else if (mints.length > 0 && direction === "out") {
      category = "add_liquidity";
      counterparty = mints[0];
      poolKey = CFG.POOLS[mints[0]]?.key || null;
    } else if (burns.length > 0 && direction === "in") {
      category = "remove_liquidity";
      counterparty = burns[0];
      poolKey = CFG.POOLS[burns[0]]?.key || null;
    } else {
      const cp = pickCounterparty(net, actor, labels);
      counterparty = cp;
      const cpLab = cp ? labels.get(cp) : null;
      const fromGauge = [...transfers].some(
        (t) => t.to === actor && t.from === lower(CFG.GAUGE_MANAGER),
      );
      if (fromGauge && direction === "in") category = "gauge_reward";
      else if (cpLab && cpLab.kind === "protocol") category = direction === "in" ? "protocol_in" : "protocol_out";
      else category = direction === "in" ? "transfer_in" : "transfer_out";
    }
    const isLarge = amountAi >= CFG.THRESHOLDS.eventAi;
    const includeMarket = !tracked && isMarketAction && amountAi >= CFG.THRESHOLDS.notableTradeAi;
    if (!tracked && !includeMarket && !(isLarge && !isMarketAction)) continue;
    const block = parseInt(receipt.blockNumber, 16);
    const rec = trackedMap.get(actor);
    const lab = rec?.label || labels.get(actor)?.name || (actor === txFrom ? "未入榜交易地址" : "未跟踪地址");
    const e = {
      id: `${lower(receipt.transactionHash)}:${actor}`,
      txHash: receipt.transactionHash,
      block,
      timestamp: timestamp ? new Date(timestamp * 1000).toISOString() : null,
      timestampUnix: timestamp || null,
      actor,
      actorShort: short(actor),
      actorLabel: lab,
      actorTier: rec?.tier || (tracked ? "tracked" : "market"),
      tracked,
      direction,
      category,
      categoryLabel: CATEGORY_LABELS[category],
      amountAi,
      amountUsd: amountAi * priceDai,
      counterparty,
      counterpartyLabel: counterparty
        ? labels.get(counterparty)?.name || (counterparty === lower(CFG.OTC) ? "AiLGNS/DAI OTC" : short(counterparty))
        : null,
      poolKey: poolKey || null,
      isLarge,
      notable: tracked || isLarge || amountAi >= CFG.THRESHOLDS.notableTradeAi,
      otcOrderId: otcFill?.orderId || null,
      otcFeeDai: otcFill?.daiFee ?? null,
    };
    events.push(e);
  }
  return events;
}

async function collectSnapshot() {
  fs.mkdirSync(CFG.DATA_DIR, { recursive: true });
  const startedAt = Date.now();
  const provider = new ethers.JsonRpcProvider(CFG.RPC_URL, undefined, {
    staticNetwork: true,
    timeout: 30000,
  });
  const poolAbi = ["function getReserves() view returns (uint112,uint112,uint32)", "function token0() view returns (address)", "function token1() view returns (address)"];
  const mainPair = new ethers.Contract("0x0a1Cce65d995C6C5100e6F5bA3c388Ef34CEcaf0", poolAbi, provider);
  const token = new ethers.Contract(CFG.TOKEN, ["function totalSupply() view returns (uint256)"], provider);
  logStep("读取最新区块、AiLGNS 主池价格/供应、官方地址簿与 OTC 实时订单");
  const [block, mainReserves, supply, tokenInfo, protocolData, otc] = await Promise.all([
    provider.getBlock("latest"),
    mainPair.getReserves(),
    token.totalSupply(),
    fetchJson(`${CFG.BLOCKSCOUT}/tokens/${CFG.TOKEN}`),
    fetchJson(`${CFG.OFFICIAL_API}/protocol`),
    collectOtc(provider),
  ]);
  const priceDai = toNumber(mainReserves[1], 18) / toNumber(mainReserves[0], 18);
  sharedPrice = priceDai;
  const labelBook = buildLabelBook(protocolData.contracts || {});
  logStep("从 Blockscout 拉取持币地址并区分协议、合约、外部钱包");
  const holdersResult = await fetchHolders(labelBook, supply);
  // Verify the tracked external addresses directly from the token contract.
  const extRaw = holdersResult.holders.filter((h) => h.group === "external").slice(0, CFG.THRESHOLDS.topExternal);
  await mapLimit(extRaw, 8, async (h) => {
    try {
      const c = new ethers.Contract(CFG.TOKEN, ["function balanceOf(address) view returns (uint256)"], provider);
      const raw = await c.balanceOf(h.address);
      h.balanceAi = toNumber(raw, 18);
      h.balanceUsd = h.balanceAi * priceDai;
      h.sharePct = Number((raw * 1_000_000n) / supply) / 10_000;
    } catch {}
  });
  extRaw.sort((a, b) => b.balanceAi - a.balanceAi);
  const trackedMap = new Map();
  const whales = extRaw.map((h, i) => {
    let tier = "fallback";
    if (h.balanceAi >= CFG.THRESHOLDS.coreAi) tier = "core";
    else if (h.balanceAi >= CFG.THRESHOLDS.watchAi) tier = "watch";
    const w = {
      ...h,
      rank: i + 1,
      tier,
      tierLabel: tier === "core" ? "核心大户" : tier === "watch" ? "观察大户" : "Top 名单",
      label: h.label === "外部钱包" ? (labelBook.get(h.addressLower)?.badge ? labelBook.get(h.addressLower).name : "外部钱包") : h.label,
      badge: labelBook.get(h.addressLower)?.badge || null,
    };
    trackedMap.set(h.addressLower, w);
    return w;
  });
  const protocolHolders = holdersResult.holders
    .filter((h) => h.group === "protocol")
    .sort((a, b) => b.balanceAi - a.balanceAi)
    .map((h) => ({
      ...h,
      kind: labelBook.get(h.addressLower)?.kind || (h.isContract ? "contract" : "protocol"),
    }));
  // P 等级是独立的官方评估数据。让它与耗时的日志回执扫描并行读取，最后合并进同一个快照。
  let pLevelsError = null;
  const pLevelsPromise = collectLevels(whales.map((w) => w.address)).catch((e) => {
    pLevelsError = e.message || String(e);
    logStep(`P 等级读取失败（不影响大户与流向采集）：${pLevelsError}`);
    return null;
  });
  const totalTransferWindow = CFG.WINDOW_HOURS * 3600;
  const fromBlock = Math.max(0, block.number - totalTransferWindow + 1);
  logStep(`扫描近 ${CFG.WINDOW_HOURS} 小时 AiLGNS Transfer 日志：区块 ${fromBlock} → ${block.number}`);
  const scan = await scanTransferCandidates(fromBlock, block.number, new Set(trackedMap.keys()));
  logStep(`候选交易 ${scan.candidates.length} 笔，拉取交易回执并解码 Swap/Mint/Burn/OTC……`);
  const { receipts, errors } = await fetchReceipts(scan.candidates);
  const times = await fetchBlockTimes(receipts.map((r) => parseInt(r.blockNumber, 16)));
  const ctx = { trackedMap, labels: labelBook, priceDai };
  let events = [];
  for (const receipt of receipts) {
    const ts = times.get(parseInt(receipt.blockNumber, 16));
    if (receipt.status !== "0x1" && receipt.status !== 1) continue;
    events.push(...analyzeReceipt(receipt, ts, ctx));
  }
  events.sort((a, b) => b.block - a.block || b.id.localeCompare(a.id));
  const pLevels = await pLevelsPromise;
  if (pLevels) {
    for (const w of whales) {
      const info = pLevels.byAddress[w.addressLower] || null;
      w.pLevelInfo = info;
      w.pLevel = info?.evaluated ? info.level : null;
    }
  }

  const emptyStats = () => ({
    inflowAi: 0, outflowAi: 0, netFlowAi: 0,
    dexBuyAi: 0, dexSellAi: 0, otcBuyAi: 0, otcSellAi: 0,
    addLiquidityAi: 0, removeLiquidityAi: 0, rewardAi: 0, activityCount: 0,
  });
  const perWhale = new Map(whales.map((w) => [w.addressLower, emptyStats()]));
  for (const e of events) {
    if (!e.tracked) continue;
    const s = perWhale.get(lower(e.actor));
    if (!s) continue;
    if (e.direction === "in") s.inflowAi += e.amountAi;
    else s.outflowAi += e.amountAi;
    s.netFlowAi = s.inflowAi - s.outflowAi;
    if (e.category === "dex_buy") s.dexBuyAi += e.amountAi;
    if (e.category === "dex_sell") s.dexSellAi += e.amountAi;
    if (e.category === "otc_buy") s.otcBuyAi += e.amountAi;
    if (e.category === "otc_sell") s.otcSellAi += e.amountAi;
    if (e.category === "add_liquidity") s.addLiquidityAi += e.amountAi;
    if (e.category === "remove_liquidity") s.removeLiquidityAi += e.amountAi;
    if (e.category === "gauge_reward") s.rewardAi += e.amountAi;
    s.activityCount++;
  }
  for (const w of whales) {
    const s = perWhale.get(w.addressLower);
    Object.assign(w, s, {
      tier: w.tier,
      lastEvent: events.find((e) => e.tracked && lower(e.actor) === w.addressLower) || null,
    });
  }
  const sumTracked = (k) => whales.reduce((s, w) => s + Number(w[k] || 0), 0);
  const holdingsAi = sumTracked("balanceAi");
  const trackedEvents = events.filter((e) => e.tracked);
  const categoryCount = (arr, c) => arr.filter((e) => e.category === c).length;
  const sumCategory = (arr, c) => arr.filter((e) => e.category === c).reduce((s, e) => s + e.amountAi, 0);
  const inflowAi = trackedEvents.filter((e) => e.direction === "in").reduce((s, e) => s + e.amountAi, 0);
  const outflowAi = trackedEvents.filter((e) => e.direction === "out").reduce((s, e) => s + e.amountAi, 0);
  const largeEvents = events.filter((e) => e.isLarge && (e.tracked || ["dex_buy", "dex_sell", "otc_buy", "otc_sell"].includes(e.category)));
  const snapshot = {
    meta: {
      generatedAt: new Date().toISOString(),
      collectMs: Date.now() - startedAt,
      blockNumber: block.number,
      blockTimestamp: new Date(block.timestamp * 1000).toISOString(),
      windowHours: CFG.WINDOW_HOURS,
      windowStartBlock: fromBlock,
      windowEndBlock: block.number,
      holdersPages: holdersResult.pages,
      holdersTotal: Number(tokenInfo.holders_count || 0),
      totalTransfersScanned: scan.stats.totalTransfers,
      logRanges: scan.stats.ranges,
      logScanMs: scan.stats.scanMs,
      candidateTransactions: scan.candidates.length,
      receiptsDecoded: receipts.length - errors.length,
      receiptErrors: errors.length,
      receiptErrorSamples: errors.slice(0, 3),
      pLevelsError,
      sourceNote: "持币榜来自 Blockscout，再按链上余额校验；流量由 AiLGNS Transfer 日志与交易回执解码。",
      dataSources: {
        holders: `${CFG.BLOCKSCOUT}/tokens/${CFG.TOKEN}/holders`,
        rpc: CFG.RPC_URL,
        otc: CFG.OTC_URL,
      },
    },
    token: {
      symbol: "AiLGNS",
      name: "AiLGNS",
      address: CFG.TOKEN,
      decimals: 18,
      totalSupply: toNumber(supply, 18),
      holdersCount: Number(tokenInfo.holders_count || 0),
      priceDai,
      priceUsd: priceDai,
    },
    market: {
      mainPool: "0x0a1Cce65d995C6C5100e6F5bA3c388Ef34CEcaf0",
      mainPoolLabel: "RocketSwap AiLGNS / DAI",
      priceDai,
      reserveAi: toNumber(mainReserves[0], 18),
      reserveDai: toNumber(mainReserves[1], 18),
      tokenSupplyPctOfPool: (toNumber(supply, 18) / toNumber(mainReserves[0], 18)) * 100,
    },
    thresholds: {
      ...CFG.THRESHOLDS,
      eventAiLabel: "单笔余额变动 ≥100 AiLGNS",
      notableAiLabel: "全市场活跃成交样本 ≥5 AiLGNS",
    },
    metrics: {
      trackedCount: whales.length,
      coreCount: whales.filter((w) => w.tier === "core").length,
      watchCount: whales.filter((w) => w.tier === "watch").length,
      fallbackCount: whales.filter((w) => w.tier === "fallback").length,
      protocolAddressCount: protocolHolders.length,
      trackedHoldingsAi: holdingsAi,
      trackedHoldingsUsd: holdingsAi * priceDai,
      trackedSharePct: (holdingsAi / toNumber(supply, 18)) * 100,
      inflowAi, outflowAi, netFlowAi: inflowAi - outflowAi,
      netFlowUsd: (inflowAi - outflowAi) * priceDai,
      dexBuyAi: sumCategory(trackedEvents, "dex_buy"),
      dexSellAi: sumCategory(trackedEvents, "dex_sell"),
      otcBuyAi: sumCategory(trackedEvents, "otc_buy"),
      otcSellAi: sumCategory(trackedEvents, "otc_sell"),
      buyCount: categoryCount(trackedEvents, "dex_buy") + categoryCount(trackedEvents, "otc_buy"),
      sellCount: categoryCount(trackedEvents, "dex_sell") + categoryCount(trackedEvents, "otc_sell"),
      rewardAi: sumCategory(trackedEvents, "gauge_reward"),
      addLiquidityAi: sumCategory(trackedEvents, "add_liquidity"),
      removeLiquidityAi: sumCategory(trackedEvents, "remove_liquidity"),
      activeWhales: whales.filter((w) => w.activityCount > 0).length,
      trackedEventCount: trackedEvents.length,
      allEventCount: events.length,
      marketEventCount: events.filter((e) => !e.tracked).length,
      largeEventCount: largeEvents.length,
    },
    whales,
    protocolHolders: protocolHolders.slice(0, 30),
    pLevels,
    events,
    categoryLabels: CATEGORY_LABELS,
  };
  const outPath = path.join(CFG.DATA_DIR, "snapshot.json");
  fs.writeFileSync(outPath + ".tmp", JSON.stringify(snapshot, null, 2));
  fs.renameSync(outPath + ".tmp", outPath);
  logStep(`完成：${events.length} 条流向（其中跟踪大户 ${trackedEvents.length} 条），用时 ${Date.now() - startedAt}ms`);
  return snapshot;
}

module.exports = { collectSnapshot, analyzeReceipt, parseAiTransfers };

if (require.main === module) {
  collectSnapshot().then((s) => {
    console.log(JSON.stringify({ meta: s.meta, market: s.market, thresholds: s.thresholds, metrics: s.metrics, topWhales: s.whales.slice(0, 8).map(({ lastEvent, ...x }) => x), latestEvents: s.events.slice(0, 12), categoryLabels: s.categoryLabels }, null, 2));
  }).catch((e) => { console.error(e.stack || e); process.exit(1); });
}
