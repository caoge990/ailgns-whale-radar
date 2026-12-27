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

async function rpc(url, method, params, { retries = 3, timeoutMs = 45000 } = {}) {
  let last;
  for (let i = 0; i < retries; i++) {
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      const json = await res.json();
      if (json.error) throw new Error(`${method}: ${json.error.message || JSON.stringify(json.error)}`);
      return json.result;
    } catch (e) {
      last = e;
      if (i + 1 < retries) await delay(350 * (i + 1));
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
