/**
 * DAI -> HELIX power sale data from the public data page at ailgns.ai.
 * We only read its public JSON endpoint; no account, cookie or wallet access is used.
 * The schedule wording below is shown on https://ailgns.ai/data/helix:
 * quota resets at 00:00 UTC+8 and another 1,000,000 DAI is released at 12:00 UTC+8.
 */
const CFG = require("./config");
const { fetchJson, rpc, delay } = require("./helpers");

const POWER_SOURCE_PAGE = "https://ailgns.ai/data/helix";
const POWER_STATE_API = "https://ailgns.ai/api/v1/helix/state";
const POWER_RECAP_PAGE = "https://ailgns.ai/data/deposits";
const WEI = 10n ** 18n;

function plainTextFromHtml(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&#x27;|&#39;/gi, "'")
    .replace(/&quot;/gi, '"')
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Parse the visible daily recap text on ailgns.ai/data/deposits.
 * We only consume aggregate numbers and a public address; no personal data is involved.
 */
function parsePowerRecap(html) {
  const text = plainTextFromHtml(html);
  const head = text.match(/抢到额度的地址\s+([\d,]+)\s+首次存入\s*([\d,]+)\s*个\s*·\s*共\s*([\d,]+)\s*笔/);
  if (!head) throw new Error("ailgns.ai daily recap layout not recognized (participants)");
  const num = (x) => Number(String(x).replace(/,/g, ""));
  const roundSeen = new Set();
  const rounds = [];
  for (const m of text.matchAll(/(\d{2}:\d{2})\s*那轮\s*(\d+)\s*秒存满\s*(\d+)%/g)) {
    const key = `${m[1]}:${m[2]}:${m[3]}`;
    if (roundSeen.has(key)) continue;
    roundSeen.add(key);
    rounds.push({ window: m[1], seconds: Number(m[2]), fillPct: Number(m[3]) });
  }
  const last = text.match(/最后一笔\s*(\d{1,2}:\d{2}:\d{2})/);
  const max = text.match(/第一名\s+(0x[0-9a-fA-F]{4}…[0-9a-fA-F]{4})：\s*([\d,]+(?:\.\d+)?)\s*DAI/);
  // Recover the full max-depositor address from the title attribute near that line when available.
  let maxFull = null;
  const firstIdx = html.indexOf("第一名");
  if (firstIdx >= 0) {
    // The full address is in the expanded "top depositors" <ol> immediately after the summary line.
    // Page markup can vary between renders, so look at a generous window and accept title,
    // explorer href, or /address/ link forms rather than relying on one fixed byte offset.
    const nearby = html.slice(firstIdx, firstIdx + 30000);
    const m = nearby.match(/(?:title|href)="(?:https?:\/\/[^"]*\/address\/)?(0x[0-9a-fA-F]{40})"/);
    if (m) maxFull = m[1];
    // Last-resort match by the exact short-address prefix and suffix from the summary line.
    if (!maxFull) {
      const prefix = max[1].slice(0, 6).toLowerCase(), suffix = max[1].slice(-4).toLowerCase();
      const candidate = [...html.matchAll(/0x[0-9a-fA-F]{40}/g)].map((x) => x[0]).find((a) => a.toLowerCase().startsWith(prefix) && a.toLowerCase().endsWith(suffix));
      if (candidate) maxFull = candidate;
    }
  }
  if (!last || !max || rounds.length === 0) throw new Error("ailgns.ai daily recap layout not recognized (speed/max/last)");
  return {
    date: new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date()),
    source: POWER_RECAP_PAGE,
    fetchedAt: new Date().toISOString(),
    timezone: "Asia/Shanghai",
    participants: num(head[1]),
    firstTimeAddresses: num(head[2]),
    depositTransactions: num(head[3]),
    rounds,
    lastDepositAt: last[1],
    maxDepositDai: num(max[2]),
    maxDepositorShort: max[1],
    maxDepositor: maxFull,
  };
}

async function fetchPowerRecap({ timeoutMs = 10000, retries = 2 } = {}) {
  let last;
  for (let i = 0; i < retries; i++) {
    try {
      const res = await fetch(POWER_RECAP_PAGE, {
        headers: {
          accept: "text/html",
          "accept-language": "zh-CN,zh;q=0.9",
          "user-agent": "Mozilla/5.0 (compatible; AiLGNS-WhaleRadar/1.0; read-only data monitor)",
        },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status} ${POWER_RECAP_PAGE}`);
      return parsePowerRecap(await res.text());
    } catch (e) {
      last = e;
      if (i + 1 < retries) await delay(500 * (i + 1));
    }
  }
  throw last;
}

async function fetchPowerState({ timeoutMs = 15000, retries = 3 } = {}) {
  const rawPromise = fetchJson(POWER_STATE_API, {
    retries,
    timeoutMs,
    headers: {
      "user-agent": "Mozilla/5.0 (compatible; AiLGNS-WhaleRadar/1.0; read-only data monitor)",
      accept: "application/json",
    },
  });
  // The countdown must be anchored to Anubis block time, not the visitor's clock.
  // Read the latest block directly from RPC; keep the API's blockTime only as a fallback.
  const headPromise = rpc(
    CFG.RPC_URL,
    "eth_getBlockByNumber",
    ["latest", false],
    { fallbackUrls: CFG.RPC_FALLBACKS, retries: 3, timeoutMs: 12000 },
  ).then((block) => ({ block, receivedAt: Date.now() })).catch((e) => ({ error: e.message || String(e) }));
  const [raw, head] = await Promise.all([rawPromise, headPromise]);
  if (!raw?.ok || !raw.data) throw new Error("ailgns.ai power API returned an invalid payload");
  const d = raw.data;
  const dep = d.deposits;
  const capWei = BigInt(dep.dailyCap);
  const todayWei = BigInt(dep.today);
  const remainingWei = capWei > todayWei ? capWei - todayWei : 0n;
  const num = (v) => Number(BigInt(v)) / 1e18;
  const chainTime = head.block
    ? {
        timestampMs: Number(head.block.timestamp) * 1000,
        blockNumber: parseInt(head.block.number, 16),
        calibratedAt: new Date(head.receivedAt).toISOString(),
        source: "Anubis RPC · eth_getBlockByNumber(latest)",
        fallback: false,
      }
    : {
        timestampMs: Number(d.blockTime) * 1000,
        blockNumber: raw.block ?? null,
        calibratedAt: new Date().toISOString(),
        source: "ailgns.ai helix/state · blockTime fallback",
        fallback: true,
      };
  return {
    ok: true,
    fetchedAt: new Date().toISOString(),
    source: POWER_SOURCE_PAGE,
    endpoint: POWER_STATE_API,
    block: raw.block ?? null,
    blockTime: d.blockTime ?? null,
    chainTime,
    currentDay: d.clock?.currentDay ?? null,
    currentEpoch: d.clock?.currentEpoch ?? null,
    oraclePriceDai: d.oracle?.price ? num(d.oracle.price) : null,
    power: {
      totalActiveDai: d.power?.totalActive ? num(d.power.totalActive) : null,
      rateMultiplier: d.power?.rateBps != null ? Number(d.power.rateBps) / 10000 : null,
      payoutBps: d.power?.payoutBps != null ? Number(d.power.payoutBps) : null,
    },
    deposits: {
      open: Boolean(dep.open),
      todayDai: num(todayWei),
      dailyCapDai: num(capWei),
      remainingDai: num(remainingWei),
      queuedDai: dep.queued ? num(dep.queued) : 0,
      releasedTodayDai: dep.releasedToday ? num(dep.releasedToday) : 0,
      dailyReleaseCapDai: dep.dailyReleaseCap ? num(dep.dailyReleaseCap) : 0,
      todayWei: todayWei.toString(),
      dailyCapWei: capWei.toString(),
      remainingWei: remainingWei.toString(),
    },
    schedule: {
      timezone: "Asia/Shanghai",
      utcOffsetMinutes: 480,
      resetHour: 0,
      extraReleaseHour: 12,
      extraReleaseDai: 1000000,
    },
  };
}

module.exports = { fetchPowerState, fetchPowerRecap, parsePowerRecap, POWER_SOURCE_PAGE, POWER_STATE_API, POWER_RECAP_PAGE };
