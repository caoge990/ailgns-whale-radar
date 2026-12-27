const { ethers } = require("ethers");
const fs = require("fs");
const path = require("path");
const CFG = require("./config");
const { fetchJson, mapLimit, lower } = require("./helpers");

const OTC_ABI = require("./abis/otc.json");

function numberFrom(v) {
  return Number(ethers.formatUnits(v, 18));
}

function paramsToObject(decoded) {
  const out = {};
  for (const p of decoded?.parameters || []) out[p.name] = p.value;
  return out;
}

async function readChain(provider, blockTag) {
  const c = new ethers.Contract(CFG.OTC, OTC_ABI, provider);
  const [
    priceBand,
    spot,
    buyGate,
    tokenSellFeeBps,
    gateStatus,
    minOrder,
    maxOrder,
    cumulative,
  ] = await Promise.all([
    c.getPriceBand({ blockTag }),
    c.getSpot({ blockTag }),
    c.getBuyGate({ blockTag }),
    c.getSellFeeBps({ blockTag }),
    c.gateStatus({ blockTag }),
    c.minOrderDAI({ blockTag }),
    c.maxOrderDAI({ blockTag }),
    c.cumulativeMatchedVolume({ blockTag }),
  ]);
  const getOrders = async (isBuy) => {
    let offset = 0;
    let all = [];
    let liveTotal = 0;
    let first = true;
    while (first || offset < liveTotal) {
      const [page, live, total] = await c.getLiveOrders(isBuy, offset, 100, { blockTag });
      if (first) {
        liveTotal = Number(live);
        first = false;
      }
      all.push(...page);
      offset += page.length;
      if (page.length === 0) break;
    }
    return all.map((o) => {
      const priceDai = numberFrom(o.price1e18);
      const remainingRaw = numberFrom(o.remaining);
      // Verified source: Order.remaining is denominated in the maker's escrowed asset:
      // buy orders = DAI, sell orders = AiLGNS. Do not treat buy remaining as Ai size.
      const amountAi = o.isBuy ? (priceDai > 0 ? remainingRaw / priceDai : 0) : remainingRaw;
      const notionalDai = o.isBuy ? remainingRaw : remainingRaw * priceDai;
      return {
        id: o.id.toString(),
        side: o.isBuy ? "buy" : "sell",
        maker: o.maker,
        makerShort: `${o.maker.slice(0, 6)}…${o.maker.slice(-4)}`,
        escrowed: Boolean(o.escrowed),
        amountAi,
        priceDai,
        notionalDai,
        remainingAmount: remainingRaw,
        remainingUnit: o.isBuy ? "DAI" : "AiLGNS",
        createdAt: new Date(Number(o.createdAt) * 1000).toISOString(),
        expiry: new Date(Number(o.expiry) * 1000).toISOString(),
        createdAtUnix: Number(o.createdAt),
        expiryUnix: Number(o.expiry),
        isBig: notionalDai >= CFG.THRESHOLDS.otcBigOrderDai,
      };
    });
  };
  const [buyOrders, sellOrders] = await Promise.all([getOrders(true), getOrders(false)]);
  // Authorized (non-escrowed) sell orders are only real depth while the maker still has enough
  // AiLGNS balance + allowance. Buy orders and escrowed sell orders are always solvent by contract.
  const allOrders = [...buyOrders, ...sellOrders];
  let solvent = { solvent: [], available: [], fillable: [] };
  try {
    solvent = await c.checkSolvency(allOrders.map((o) => BigInt(o.id)), { blockTag });
  } catch {}
  allOrders.forEach((o, i) => {
    const ok = solvent.solvent?.[i] == null ? true : Boolean(solvent.solvent[i]);
    const fillableRaw = solvent.fillable?.[i] == null ? o.remainingRaw : numberFrom(solvent.fillable[i]);
    o.solvent = ok;
    o.availableAmount = solvent.available?.[i] == null ? o.remainingRaw : numberFrom(solvent.available[i]);
    o.fillableRaw = fillableRaw;
    o.fillableAi = o.side === "buy" ? (o.priceDai > 0 ? fillableRaw / o.priceDai : 0) : fillableRaw;
    o.fillableDai = o.side === "buy" ? fillableRaw : fillableRaw * o.priceDai;
    o.fillablePct = o.amountAi > 0 ? Math.max(0, Math.min(100, (o.fillableAi / o.amountAi) * 100)) : 0;
    o.isBigFillable = o.fillableDai >= CFG.THRESHOLDS.otcBigOrderDai;
  });
  return {
    priceBand: {
      floorDai: numberFrom(priceBand.priceFloor),
      ceilDai: numberFrom(priceBand.priceCeil),
      spotDai: numberFrom(priceBand.spot1e18),
    },
    spot: {
      priceDai: numberFrom(spot.price1e18),
      reserveAi: numberFrom(spot.reserveAILGNS),
      reserveDai: numberFrom(spot.reserveDAI),
    },
    buyGate: {
      buyFeeBps: Number(buyGate.buyFeeBps),
      bps: Number(buyGate.bps),
      buyDisabled: Boolean(buyGate.buyDisabled),
    },
    tokenSellFeeBps: Number(tokenSellFeeBps),
    gateStatus: {
      ownerPaused: Boolean(gateStatus.ownerPaused),
      vaultTaxed: Boolean(gateStatus.vaultTaxed),
      poolThin: Boolean(gateStatus.poolThin),
      placingOpen: Boolean(gateStatus.placingOpen),
      fillingOpen: Boolean(gateStatus.fillingOpen),
    },
    minOrderDai: numberFrom(minOrder),
    maxOrderDai: numberFrom(maxOrder),
    cumulativeMatchedVolumeDai: numberFrom(cumulative),
    buyOrders,
    sellOrders,
  };
}

async function readFills(provider, block, contract, hours) {
  const cutoff = block.timestamp * 1000 - hours * 3600 * 1000;
  const base = `${CFG.BLOCKSCOUT}/addresses/${CFG.OTC}/logs`;
  let url = base;
  let pages = 0;
  const rawFills = [];
  let reachedCutoff = false;
  while (url && pages < 240) {
    const j = await fetchJson(url, { timeoutMs: 30000 });
    const items = j.items || [];
    for (const item of items) {
      const ts = Date.parse(item.block_timestamp);
      if (ts < cutoff) reachedCutoff = true;
      const name = item.decoded?.method_call?.split("(")[0];
      if (name !== "OrderFilled") continue;
      if (ts < cutoff) continue;
      const p = paramsToObject(item.decoded);
      rawFills.push({
        id: String(p.id),
        txHash: item.transaction_hash,
        block: item.block_number,
        logIndex: item.index,
        timestamp: new Date(ts).toISOString(),
        timestampUnix: Math.floor(ts / 1000),
        taker: p.taker,
        amountAi: numberFrom(p.ailgnsAmount),
        daiAmount: numberFrom(p.daiAmount),
        daiFee: numberFrom(p.daiFee),
      });
    }
    pages++;
    if (reachedCutoff || !j.next_page_params) break;
    url = `${base}?${new URLSearchParams(
      Object.entries(j.next_page_params).map(([k, v]) => [k, String(v)]),
    )}`;
  }
  const ids = [...new Set(rawFills.map((f) => f.id))];
  const orderMap = new Map();
  await mapLimit(ids, 8, async (id) => {
    try {
      const o = await contract.getOrder(id, { blockTag: block.number });
      orderMap.set(id, {
        maker: o.maker ?? o[0],
        isBuy: Boolean(o.isBuy ?? o[1]),
        escrowed: Boolean(o.escrowed ?? o[2]),
        status: Number(o.status ?? o[3]),
        createdAt: Number(o.createdAt ?? o[4]),
        expiry: Number(o.expiry ?? o[5]),
        priceDai: numberFrom(o.price1e18 ?? o[9]),
      });
    } catch (e) {
      orderMap.set(id, null);
    }
  });
  const fills = rawFills
    .map((f) => {
      const o = orderMap.get(f.id);
      const makerSide = o ? (o.isBuy ? "buy" : "sell") : null;
      const takerSide = makerSide ? (makerSide === "buy" ? "sell" : "buy") : null;
      return {
        ...f,
        maker: o?.maker || null,
        makerSide,
        takerSide,
        escrowed: o?.escrowed ?? null,
        priceDai: f.amountAi > 0 ? f.daiAmount / f.amountAi : 0,
        daiPerAiField: o?.priceDai ?? null,
        isBig: f.daiAmount >= CFG.THRESHOLDS.otcBigFillDai,
      };
    })
    .sort((a, b) => b.block - a.block || b.logIndex - a.logIndex);
  return { fills, pages, orderLookupFailed: [...orderMap.values()].filter((v) => !v).length };
}

async function collectOtc(provider) {
  const start = Date.now();
  const block = await provider.getBlock("latest");
  const contract = new ethers.Contract(CFG.OTC, OTC_ABI, provider);
  const chain = await readChain(provider, block.number);
  const { fills, pages, orderLookupFailed } = await readFills(
    provider,
    block,
    contract,
    CFG.OTC_WINDOW_HOURS,
  );
  const allOrders = [...chain.buyOrders, ...chain.sellOrders];
  const sum = (arr, key) => arr.reduce((s, x) => s + Number(x[key]), 0);
  const weighted = (arr) => {
    const a = sum(arr, "amountAi");
    return a > 0 ? arr.reduce((s, x) => s + x.priceDai * x.amountAi, 0) / a : null;
  };
  const buyPrices = chain.buyOrders.map((o) => o.priceDai);
  const sellPrices = chain.sellOrders.map((o) => o.priceDai);
  const bestBid = buyPrices.length ? Math.max(...buyPrices) : null;
  const bestAsk = sellPrices.length ? Math.min(...sellPrices) : null;
  const mid = bestBid != null && bestAsk != null ? (bestBid + bestAsk) / 2 : null;
  const feeBps = 30; // AiLGNS_DAI_OTC.FEE_BPS：卖家支付 0.30%，从成交日志也能量化核对
  const bigFills = fills.filter((f) => f.isBig);
  const result = {
    meta: {
      generatedAt: new Date().toISOString(),
      blockNumber: block.number,
      blockTimestamp: new Date(block.timestamp * 1000).toISOString(),
      windowHours: CFG.OTC_WINDOW_HOURS,
      pagesScanned: pages,
      collectMs: Date.now() - start,
      orderLookupFailed,
      source: `AiLGNS_DAI_OTC ${CFG.OTC}（Blockscout 已验证源码/ABI）`,
      otcFeeBps: feeBps,
    },
    market: {
      ...chain.priceBand,
      spotDai: chain.spot.priceDai,
      reserveAi: chain.spot.reserveAi,
      reserveDai: chain.spot.reserveDai,
      bestBid,
      bestAsk,
      mid,
      spreadDai: bestBid != null && bestAsk != null ? bestAsk - bestBid : null,
      spreadPct: mid ? ((bestAsk - bestBid) / mid) * 100 : null,
      weightedBid: weighted(chain.buyOrders),
      weightedAsk: weighted(chain.sellOrders),
      buyDisabled: chain.buyGate.buyDisabled,
      tokenSellFeeBps: chain.tokenSellFeeBps,
      gateStatus: chain.gateStatus,
      minOrderDai: chain.minOrderDai,
      maxOrderDai: chain.maxOrderDai,
      cumulativeMatchedVolumeDai: chain.cumulativeMatchedVolumeDai,
    },
    stats: {
      liveOrders: allOrders.length,
      buyOrderCount: chain.buyOrders.length,
      sellOrderCount: chain.sellOrders.length,
      buyDepthAi: sum(chain.buyOrders, "amountAi"),
      buyNotionalDai: sum(chain.buyOrders, "notionalDai"),
      sellDepthAi: sum(chain.sellOrders, "amountAi"),
      sellNotionalDai: sum(chain.sellOrders, "notionalDai"),
      sellFillableAi: sum(chain.sellOrders, "fillableAi"),
      sellFillableNotionalDai: sum(chain.sellOrders, "fillableDai"),
      buyFillableAi: sum(chain.buyOrders, "fillableAi"),
      insolventSellOrders: chain.sellOrders.filter((o) => !o.solvent).length,
      bigFillableOrders: allOrders.filter((o) => o.isBigFillable).length,
      bigOpenOrders: allOrders.filter((o) => o.isBig).length,
      fills24h: fills.length,
      fillsVolumeAi24h: sum(fills, "amountAi"),
      fillsVolumeDai24h: sum(fills, "daiAmount"),
      bigFillsCount: bigFills.length,
      bigFillsDai: sum(bigFills, "daiAmount"),
    },
    orders: allOrders.sort((a, b) => b.notionalDai - a.notionalDai),
    fills,
    thresholds: {
      otcBigOrderDai: CFG.THRESHOLDS.otcBigOrderDai,
      otcBigFillDai: CFG.THRESHOLDS.otcBigFillDai,
    },
  };
  fs.mkdirSync(CFG.DATA_DIR, { recursive: true });
  const out = path.join(CFG.DATA_DIR, "otc.json");
  fs.writeFileSync(out + ".tmp", JSON.stringify(result, null, 2));
  fs.renameSync(out + ".tmp", out);
  return result;
}

module.exports = { collectOtc, readChain };

if (require.main === module) {
  const { ethers: E } = require("ethers");
  const p = new E.JsonRpcProvider(CFG.RPC_URL, undefined, { staticNetwork: true, timeout: 30000 });
  collectOtc(p)
    .then((r) => console.log(JSON.stringify({
      meta: r.meta,
      market: r.market,
      stats: r.stats,
      topOrders: r.orders.slice(0, 8),
      topFills: r.fills.slice(0, 8),
    }, null, 2)))
    .catch((e) => { console.error(e); process.exit(1); });
}
