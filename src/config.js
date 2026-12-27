const path = require("path");

const ROOT = path.resolve(__dirname, "..");

module.exports = {
  ROOT,
  DATA_DIR: path.join(ROOT, "data"),
  PUBLIC_DIR: path.join(ROOT, "public"),
  LOG_DIR: path.join(ROOT, "logs"),
  RPC_URL: process.env.ANUBIS_RPC_URL || "https://rpc.anubispace.org",
  RPC_FALLBACKS: [
    "https://rpc.anubispace.org",
    "https://rpc2.anubispace.org",
    "https://rpc3.anubispace.org",
    "https://rpc4.anubispace.org",
  ],
  BLOCKSCOUT: "https://browser.anubispace.org/api/v2",
  EXPLORER: "https://browser.anubispace.org",
  OFFICIAL_API: "https://awakehelix.io/api/v1",
  OTC_URL: "https://otc.ailgns.io",
  CHAIN_ID: 6714,
  HOST: process.env.HOST || "127.0.0.1",
  PORT: Number(process.env.PORT || 8796),
  WINDOW_HOURS: Number(process.env.WINDOW_HOURS || 24),
  OTC_WINDOW_HOURS: Number(process.env.OTC_WINDOW_HOURS || 24),
  REFRESH_MS: Number(process.env.REFRESH_MS || 180000),
  // Local defaults stay fast. GitHub Actions uses gentler values to avoid shared-runner RPC throttling.
  SCAN_CHUNK_BLOCKS: Number(process.env.SCAN_CHUNK_BLOCKS || 4000),
  SCAN_CONCURRENCY: Number(process.env.SCAN_CONCURRENCY || 3),
  RECEIPT_CONCURRENCY: Number(process.env.RECEIPT_CONCURRENCY || 7),
  THRESHOLDS: {
    coreAi: 20000,
    watchAi: 100,
    eventAi: 100,
    notableTradeAi: 5, // 全市场活跃成交样本线；触发监测线仍为 eventAi
    topExternal: 50,
    // Verified source: buy-order remaining is DAI, so real live orders are much smaller than
    // first estimated. Largest order around 2.5k DAI; use 1k as the default visible big-order line.
    otcBigOrderDai: 1000,
    // 近 24h OTC 成交的最大一笔约 5,000 DAI；默认用 1,000 DAI 作为可查看的大单线，页面可切换。
    otcBigFillDai: 1000,
  },
  TOKEN: "0x256EdB652db43E721EC6A12B6b51b6967D3bb8cB",
  DAI: "0x83fd06F0846d9D90B3016bF670Efe2E0B11cDe14",
  USDT: "0xDfb6a28BC6DC51fed17c27C880F2c66cDd040A3e",
  LGNS: "0x4D1D808a081FdAc440703b3765FC61f8028C06B8",
  OTC: "0x36E54093f671e906bad7Eff534A1A1283cC05a10",
  // Second OTC venue: ailgns.dev AiLGNS OTC escrow (verified source AilgnsOtcEscrow.sol).
  // Unlike the official book above, makers escrow tokens in this contract; fills pay a 1% fee.
  OTC_DEV_ESCROW: "0x4e730BE6d46bE71223Ded5A32Dc45799f6D4bc15",
  POOLS: {
    "0x0a1cce65d995c6c5100e6f5ba3c388ef34cecaf0": {
      key: "AILGNS_DAI",
      label: "AiLGNS / DAI",
      short: "DAI 主池",
      token0: "AiLGNS",
      token1: "DAI",
      quote: "DAI",
      quoteDecimals: 18,
    },
    "0xc5029d6e80d2fdce321b2b51010e9ce3b1edf1a2": {
      key: "AILGNS_LGNS",
      label: "AiLGNS / LGNS",
      short: "LGNS 池",
      token0: "AiLGNS",
      token1: "LGNS",
      quote: "LGNS",
      quoteDecimals: 9,
    },
    "0xbfaae809c1803ec4ae73a506309b3036c48d65a8": {
      key: "AILGNS_GLGNS",
      label: "AiLGNS / gLGNS",
      short: "gLGNS 池",
      token0: "AiLGNS",
      token1: "gLGNS",
      quote: "gLGNS",
      quoteDecimals: 18,
    },
    "0x8a36a456e95cd55ea8cbd79ccc798fd1f716db68": {
      key: "AILGNS_USDT",
      label: "AiLGNS / USDT",
      short: "USDT 池",
      token0: "AiLGNS",
      token1: "USDT",
      quote: "USDT",
      quoteDecimals: 6,
    },
    "0x39ba6313f3c59cac5611b8cf308d084551e9d60f": {
      key: "AILGNS_A",
      label: "AiLGNS / A",
      short: "A 池",
      token0: "AiLGNS",
      token1: "A",
      quote: "A",
      quoteDecimals: 18,
    },
  },
  ROUTER_ROCKET: "0x3e412e02b6157fbe80b6c6697f3ce1142e629019",
  ROUTER_HELIX: "0x0527935979d10685b8571fa02a8dedbd6f3024e3",
  GAUGE_MANAGER: "0x5ddc8a13eabda89593beb885ab8b2afda26a3587",
  // Turbine (activation contract): ordinary wallets call activate(...) with DAI;
  // the contract itself buys AiLGNS from the main pool, so the end wallet is not
  // a direct pool buyer even though it receives AiLGNS in the same receipt.
  TURBINE: "0xE884A336550a4482Ca6A17A3F93aa30Ed4eD9BaD",
  // 已在之前核查中确认与协议管理相关的普通地址，不计入“外部大户”。
  PROTOCOL_ADDRESSES: {
    "0x1b10cc904aae3e39302dcb0c611d7b34bc955678":
      "AiLGNS 合约管理员关联地址",
  },
};
