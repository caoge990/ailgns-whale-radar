const { setTimeout: delay } = require("timers/promises");

async function fetchJson(url, { retries = 3, timeoutMs = 30000, headers = {} } = {}) {
  let last;
  for (let i = 0; i < retries; i++) {
    try {
      const res = await fetch(url, {
        headers: { accept: "application/json", ...headers },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status} ${url}`);
      return await res.json();
    } catch (e) {
      last = e;
      if (i + 1 < retries) await delay(500 * (i + 1));
    }
  }
  throw last;
}

async function rpc(url, method, params, {
  retries = 5,
  timeoutMs = 45000,
  fallbackUrls = [],
  minDelayMs = 600,
  maxDelayMs = 8000,
} = {}) {
  let last;
  const urls = [url, ...fallbackUrls.filter((u) => u && u !== url)];
  for (let i = 0; i < retries; i++) {
    const target = urls[i % urls.length];
    try {
      const res = await fetch(target, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json", "user-agent": "aiLGNS-whale-radar/1.0" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      // Public RPC gateways occasionally answer with an HTML timeout/rate-limit page.
      // Read text first so the error is explicit and can be retried on another endpoint.
      const text = await res.text();
      let json;
      try {
        json = JSON.parse(text);
      } catch {
        const snippet = text.replace(/\s+/g, " ").trim().slice(0, 110);
        throw new Error(`${method}: non-JSON RPC response (HTTP ${res.status}) from ${target}: ${snippet}`);
      }
      if (json.error) throw new Error(`${method}: ${json.error.message || JSON.stringify(json.error)}`);
      if (!res.ok) throw new Error(`${method}: HTTP ${res.status} from ${target}`);
      return json.result;
    } catch (e) {
      last = new Error(`${method} failed on ${target}: ${e.message || e}`, { cause: e });
      if (i + 1 < retries) {
        const backoff = Math.min(maxDelayMs, minDelayMs * Math.pow(1.65, i));
        await delay(Math.round(backoff + Math.random() * 250));
      }
    }
  }
  throw last;
}

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let cursor = 0;
  async function worker() {
    while (cursor < items.length) {
      const i = cursor++;
      out[i] = await fn(items[i], i);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => worker()));
  return out;
}

function hex(n) {
  return "0x" + Number(n).toString(16);
}

function addrFromTopic(topic) {
  return ("0x" + topic.slice(-40)).toLowerCase();
}

function chunkRanges(from, to, size = 4000) {
  const out = [];
  for (let a = from; a <= to; a += size) out.push([a, Math.min(a + size - 1, to)]);
  return out;
}

function lower(x) {
  return String(x || "").toLowerCase();
}

function short(addr) {
  if (!addr) return "—";
  return `${addr.slice(0, 6)}…${addr.slice(-4)}`;
}

module.exports = { fetchJson, rpc, mapLimit, hex, addrFromTopic, chunkRanges, lower, short, delay };
