"use strict";

const fs = require("node:fs/promises");
const path = require("node:path");

/*
 * Read-only client for Awake Helix's public P-level API.
 *
 * collectLevels(walletAddresses) resolves to:
 * {
 *   fetchedAt: string,                    // ISO-8601 time this result was assembled
 *   source: string,                       // https://awakehelix.io/api/v1/level
 *   currentDay: number,                   // overview.currentDay
 *   evaluationDay: number,                // overview.day (the last evaluated day)
 *   evaluated: number,                    // overview.evaluated (wallets in the overview)
 *   distribution: [{ level: number, members: number, sharePct: number }],
 *   thresholds: object[],                 // copied from overview.thresholds as returned
 *   byAddress: {
 *     [addressLowercase]: {
 *       evaluated: boolean,
 *       level: number | null,
 *       veUsd: string | null,             // decimal string, kept as a string for precision
 *       selfPower: string | null,         // decimal string, kept as a string for precision
 *       zones: string[] | null,
 *       directCount: number | null,
 *       reason: string | null,
 *       lastEvaluatedDay: number | null,
 *       currentDay: number | null
 *     } | null                           // null means THIS address request failed
 *   },
 *   meta: {
 *     requestedAddresses: number,
 *     cacheTtlMs: number,
 *     cacheFile: "data/p-levels.json",
 *     cached: { overview: boolean, addresses: number },
 *     fetched: { overview: boolean, addresses: number },
 *     overviewStale: boolean,            // true when a stale cached overview was used as fallback
 *     overviewFallback: boolean,
 *     overviewError: string | null,      // why the overview refresh failed and fell back
 *     failedAddresses: number,
 *     cacheReadError: string | null,
 *     cacheWriteError: string | null
 *   },
 *   errors: [{ address: string, error: string }] // address request/normalization failures only
 * }
 *
 * sharePct is a percentage (0..100), rounded to four decimal places. Its denominator is
 * overview.evaluated when positive, otherwise the sum of distribution members.
 *
 * `evaluated: false` is a successful response, not an error: it stays in byAddress with
 * level:null (and normally null metrics) and does not appear in errors. A failed address
 * request is null in byAddress and has one errors entry; it never fails the whole call.
 * The overview is required: a failed refresh falls back to any valid cached overview
 * (even an expired one) and reports that via meta. If there is no cached overview, or the
 * cached one is malformed, collectLevels rejects with an Error with `cause` set.
 *
 * The cache lives at <project root>/data/p-levels.json. Overview and each wallet are
 * cached independently. Their TTL is LEVELS_CACHE_MS (default 300000 ms). A value of 0
 * disables fresh-cache reads (every entry is refreshed) but still writes successful
 * results; a negative/non-numeric value rejects with RangeError. Missing cached addresses
 * are fetched individually and merged with still-fresh entries. Corrupt cache data is
 * ignored and reported in meta.cacheReadError. Cache write failures do not fail the call.
 * Calls within this process are serialized so their read/merge/write cycles cannot race.
 *
 * Invalid arguments reject with TypeError: walletAddresses must be an array of
 * 0x-prefixed 40-hex-character EVM addresses. They are deduplicated case-insensitively.
 * Wallet requests run with concurrency 5. Each HTTP attempt times out after 10 seconds;
 * network/timeout errors, HTTP 408/425/429/5xx and invalid JSON are retried up to three
 * attempts with linear backoff. Other HTTP 4xx responses are not retried.
 */

const ROOT = path.resolve(__dirname, "..");
const CACHE_FILE = path.join(ROOT, "data", "p-levels.json");
const CACHE_RELATIVE_PATH = "data/p-levels.json";
const CACHE_VERSION = 1;
const LEVEL_ENDPOINT = "https://awakehelix.io/api/v1/level";
const DEFAULT_CACHE_TTL_MS = 5 * 60 * 1000;
const ADDRESS_CONCURRENCY = 5;
const REQUEST_TIMEOUT_MS = 10_000;
const REQUEST_ATTEMPTS = 3;
const RETRY_BASE_DELAY_MS = 350;
const ADDRESS_PATTERN = /^0x[0-9a-fA-F]{40}$/;
const RETRYABLE_HTTP_STATUS = new Set([408, 425, 429]);

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function requireFiniteNumber(value, label) {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error(`Invalid P-level payload: ${label} must be a finite number`);
  }
  return value;
}

function nullableFiniteNumber(value, label) {
  if (value === null || value === undefined) return null;
  return requireFiniteNumber(value, label);
}

function nullableString(value, label) {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string") {
    throw new Error(`Invalid P-level payload: ${label} must be a string or null`);
  }
  return value;
}

function nullableStringArray(value, label) {
  if (value === null || value === undefined) return null;
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string")) {
    throw new Error(`Invalid P-level payload: ${label} must be an array of strings or null`);
  }
  return value.slice();
}

function errorMessage(error) {
  if (!(error instanceof Error)) return String(error);
  let message = error.message || error.name || "Unknown error";
  const cause = error.cause;
  if (cause && typeof cause === "object") {
    const detail = cause.code || cause.message;
    if (detail && !message.includes(String(detail))) message += ` (${detail})`;
  }
  return message;
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isRetryable(error) {
  if (!error || typeof error.status !== "number") return true;
  return error.status >= 500 || RETRYABLE_HTTP_STATUS.has(error.status);
}

async function fetchJson(url) {
  let lastError;
  for (let attempt = 1; attempt <= REQUEST_ATTEMPTS; attempt++) {
    try {
      const response = await fetch(url, {
        method: "GET",
        headers: { accept: "application/json" },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      if (!response.ok) {
        const statusText = response.statusText ? ` ${response.statusText}` : "";
        const error = new Error(`HTTP ${response.status}${statusText} for ${url}`);
        error.status = response.status;
        throw error;
      }
      try {
        return await response.json();
      } catch (cause) {
        const error = new Error(`Invalid JSON from ${url}: ${errorMessage(cause)}`, { cause });
        error.code = "INVALID_JSON";
        throw error;
      }
    } catch (error) {
      lastError = error;
      if (attempt >= REQUEST_ATTEMPTS || !isRetryable(error)) break;
      await delay(RETRY_BASE_DELAY_MS * attempt);
    }
  }
  throw lastError;
}

async function mapLimit(items, limit, mapper) {
  const output = new Array(items.length);
  let nextIndex = 0;
  async function worker() {
    while (nextIndex < items.length) {
      const index = nextIndex++;
      output[index] = await mapper(items[index], index);
    }
  }
  const workerCount = Math.min(Math.max(1, limit), items.length);
  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  return output;
}

function normalizeWalletAddresses(walletAddresses) {
  if (!Array.isArray(walletAddresses)) {
    throw new TypeError(
      "collectLevels(walletAddresses): walletAddresses must be an array of 0x-prefixed 40-hex-character addresses",
    );
  }
  const unique = new Set();
  for (let index = 0; index < walletAddresses.length; index++) {
    const address = walletAddresses[index];
    if (typeof address !== "string" || !ADDRESS_PATTERN.test(address)) {
      const shown = typeof address === "string" ? address : typeof address;
      throw new TypeError(
        `collectLevels(walletAddresses): invalid EVM address at index ${index}: ${shown}`,
      );
    }
    unique.add(address.toLowerCase());
  }
  return Array.from(unique);
}

function readCacheTtlMs() {
  const raw = process.env.LEVELS_CACHE_MS;
  if (raw === undefined || raw.trim() === "") return DEFAULT_CACHE_TTL_MS;
  const ttlMs = Number(raw);
  if (!Number.isFinite(ttlMs) || ttlMs < 0) {
    throw new RangeError("LEVELS_CACHE_MS must be a non-negative finite number of milliseconds");
  }
  return ttlMs;
}

function isFresh(fetchedAt, nowMs, ttlMs) {
  if (ttlMs <= 0) return false;
  const timestamp = Date.parse(fetchedAt);
  if (!Number.isFinite(timestamp) || timestamp > nowMs) return false;
  return nowMs - timestamp < ttlMs;
}

// Keep only the fields the public API uses. `day` stays named day in the on-disk payload,
// so this same normalizer can validate both a live response and a cached payload.
function normalizeOverviewPayload(raw) {
  if (!isPlainObject(raw)) {
    throw new Error("Invalid P-level overview payload: expected an object");
  }
  const currentDay = requireFiniteNumber(raw.currentDay, "overview.currentDay");
  const day = requireFiniteNumber(raw.day, "overview.day");
  const evaluated = requireFiniteNumber(raw.evaluated, "overview.evaluated");
  if (!Array.isArray(raw.distribution)) {
    throw new Error("Invalid P-level overview payload: overview.distribution must be an array");
  }
  const distribution = raw.distribution.map((row, index) => {
    if (!isPlainObject(row)) {
      throw new Error(`Invalid P-level overview payload: distribution[${index}] must be an object`);
    }
    return {
      level: requireFiniteNumber(row.level, `overview.distribution[${index}].level`),
      members: requireFiniteNumber(row.members, `overview.distribution[${index}].members`),
    };
  });
  let thresholds = [];
  if (raw.thresholds !== undefined && raw.thresholds !== null) {
    if (!Array.isArray(raw.thresholds)) {
      throw new Error("Invalid P-level overview payload: overview.thresholds must be an array");
    }
    thresholds = raw.thresholds.map((row, index) => {
      if (!isPlainObject(row)) {
        throw new Error(`Invalid P-level overview payload: thresholds[${index}] must be an object`);
      }
      return { ...row };
    });
  }
  return { currentDay, day, evaluated, distribution, thresholds };
}

function buildOverview(payload) {
  const memberTotal = payload.distribution.reduce((sum, row) => sum + row.members, 0);
  const denominator = payload.evaluated > 0 ? payload.evaluated : memberTotal;
  return {
    currentDay: payload.currentDay,
    evaluationDay: payload.day,
    evaluated: payload.evaluated,
    distribution: payload.distribution.map((row) => ({
      level: row.level,
      members: row.members,
      sharePct:
        denominator > 0
          ? Math.round((row.members / denominator) * 100 * 10000) / 10000
          : 0,
    })),
    thresholds: payload.thresholds,
  };
}

function normalizeWalletPayload(raw) {
  if (!isPlainObject(raw)) {
    throw new Error("Invalid P-level wallet payload: expected an object");
  }
  if (typeof raw.evaluated !== "boolean") {
    throw new Error("Invalid P-level wallet payload: evaluated must be a boolean");
  }
  return {
    evaluated: raw.evaluated,
    level: nullableFiniteNumber(raw.level, "wallet.level"),
    veUsd: nullableString(raw.veUsd, "wallet.veUsd"),
    selfPower: nullableString(raw.selfPower, "wallet.selfPower"),
    zones: nullableStringArray(raw.zones, "wallet.zones"),
    directCount: nullableFiniteNumber(raw.directCount, "wallet.directCount"),
    reason: nullableString(raw.reason, "wallet.reason"),
    lastEvaluatedDay: nullableFiniteNumber(raw.lastEvaluatedDay, "wallet.lastEvaluatedDay"),
    currentDay: nullableFiniteNumber(raw.currentDay, "wallet.currentDay"),
  };
}

function emptyCache() {
  return { version: CACHE_VERSION, overview: null, addresses: {} };
}

async function readCacheState() {
  let text;
  try {
    text = await fs.readFile(CACHE_FILE, "utf8");
  } catch (error) {
    if (error && error.code === "ENOENT") return { state: emptyCache(), error: null };
    return {
      state: emptyCache(),
      error: `Unable to read ${CACHE_RELATIVE_PATH}: ${errorMessage(error)}`,
    };
  }

  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    return {
      state: emptyCache(),
      error: `Unable to parse ${CACHE_RELATIVE_PATH}: ${errorMessage(error)}`,
    };
  }
  if (!isPlainObject(parsed) || parsed.version !== CACHE_VERSION) {
    return {
      state: emptyCache(),
      error: `Unsupported ${CACHE_RELATIVE_PATH} format; ignoring cache`,
    };
  }

  const state = emptyCache();
  if (isPlainObject(parsed.overview) && typeof parsed.overview.fetchedAt === "string") {
    try {
      state.overview = {
        fetchedAt: parsed.overview.fetchedAt,
        data: normalizeOverviewPayload(parsed.overview.data),
      };
    } catch {
      // A malformed entry is simply a cache miss.
    }
  }
  if (isPlainObject(parsed.addresses)) {
    for (const [rawKey, entry] of Object.entries(parsed.addresses)) {
      const key = rawKey.toLowerCase();
      if (
        !ADDRESS_PATTERN.test(key) ||
        !isPlainObject(entry) ||
        typeof entry.fetchedAt !== "string"
      ) {
        continue;
      }
      try {
        state.addresses[key] = {
          fetchedAt: entry.fetchedAt,
          data: normalizeWalletPayload(entry.data),
        };
      } catch {
        // A malformed entry is simply a cache miss.
      }
    }
  }
  return { state, error: null };
}

async function writeCacheState(state) {
  await fs.mkdir(path.dirname(CACHE_FILE), { recursive: true });
  const tempFile = `${CACHE_FILE}.${process.pid}.${Date.now()}.tmp`;
  try {
    await fs.writeFile(tempFile, `${JSON.stringify(state, null, 2)}\n`, "utf8");
    await fs.rename(tempFile, CACHE_FILE);
  } catch (error) {
    await fs.unlink(tempFile).catch(() => {});
    throw error;
  }
}

async function collectLevelsLocked(addresses) {
  const ttlMs = readCacheTtlMs();
  const nowMs = Date.now();
  const cacheResult = await readCacheState();
  const cache = cacheResult.state;
  let cacheDirty = false;

  let overviewFromCache = false;
  let overviewFetched = false;
  let overviewStale = false;
  let overviewFallback = false;
  let overviewError = null;
  let overviewFetchedAt = null;
  let rawOverview;

  const cachedOverviewIsFresh =
    cache.overview !== null && isFresh(cache.overview.fetchedAt, nowMs, ttlMs);
  if (cachedOverviewIsFresh) {
    rawOverview = cache.overview.data;
    overviewFromCache = true;
    overviewFetchedAt = cache.overview.fetchedAt;
  } else {
    try {
      const payload = normalizeOverviewPayload(await fetchJson(LEVEL_ENDPOINT));
      rawOverview = payload;
      overviewFetchedAt = new Date().toISOString();
      cache.overview = { fetchedAt: overviewFetchedAt, data: payload };
      cacheDirty = true;
      overviewFetched = true;
    } catch (error) {
      if (cache.overview === null) {
        throw new Error(
          `Unable to fetch P-level overview from ${LEVEL_ENDPOINT}: ${errorMessage(error)}`,
          { cause: error },
        );
      }
      // Unlike wallet entries, any valid cached overview is preferred to failing the call.
      rawOverview = cache.overview.data;
      overviewFromCache = true;
      overviewStale = true;
      overviewFallback = true;
      overviewError = errorMessage(error);
      overviewFetchedAt = cache.overview.fetchedAt;
    }
  }
  const overview = buildOverview(rawOverview);

  const results = new Map();
  const pending = [];
  let cachedAddresses = 0;
  let fetchedAddresses = 0;
  const addressFetchedAt = {};
  const staleAddresses = [];
  for (const address of addresses) {
    const entry = cache.addresses[address];
    if (entry && isFresh(entry.fetchedAt, nowMs, ttlMs)) {
      results.set(address, entry.data);
      addressFetchedAt[address] = entry.fetchedAt;
      cachedAddresses++;
    } else {
      pending.push(address);
    }
  }

  const outcomes = await mapLimit(pending, ADDRESS_CONCURRENCY, async (address) => {
    try {
      const raw = await fetchJson(`${LEVEL_ENDPOINT}/${address}`);
      if (isPlainObject(raw) && typeof raw.address === "string") {
        if (raw.address.toLowerCase() !== address) {
          throw new Error(
            `P-level response address mismatch: requested ${address}, received ${raw.address}`,
          );
        }
      }
      return { address, record: normalizeWalletPayload(raw) };
    } catch (error) {
      return { address, error: errorMessage(error) };
    }
  });

  const errors = [];
  for (const outcome of outcomes) {
    if ("error" in outcome) {
      const stale = cache.addresses[outcome.address];
      if (stale && stale.data) {
        // Prefer the last official value over silently turning a previously evaluated wallet
        // into "not evaluated". The age and error are reported explicitly.
        results.set(outcome.address, stale.data);
        addressFetchedAt[outcome.address] = stale.fetchedAt;
        staleAddresses.push(outcome.address);
        errors.push({ address: outcome.address, error: outcome.error, stale: true, cachedAt: stale.fetchedAt });
      } else {
        results.set(outcome.address, null);
        errors.push({ address: outcome.address, error: outcome.error });
      }
    } else {
      results.set(outcome.address, outcome.record);
      const fetchedAt = new Date().toISOString();
      addressFetchedAt[outcome.address] = fetchedAt;
      cache.addresses[outcome.address] = {
        fetchedAt,
        data: outcome.record,
      };
      fetchedAddresses++;
      cacheDirty = true;
    }
  }

  // Build the public map in caller order. Failed addresses are explicitly null.
  const byAddress = {};
  for (const address of addresses) {
    const record = results.get(address);
    byAddress[address] = record === undefined ? null : record;
  }

  let cacheWriteError = null;
  if (cacheDirty) {
    try {
      await writeCacheState(cache);
    } catch (error) {
      cacheWriteError = errorMessage(error);
    }
  }

  return {
    fetchedAt: new Date().toISOString(),
    source: LEVEL_ENDPOINT,
    currentDay: overview.currentDay,
    evaluationDay: overview.evaluationDay,
    evaluated: overview.evaluated,
    distribution: overview.distribution,
    thresholds: overview.thresholds,
    byAddress,
    meta: {
      requestedAddresses: addresses.length,
      cacheTtlMs: ttlMs,
      cacheFile: CACHE_RELATIVE_PATH,
      cached: { overview: overviewFromCache, addresses: cachedAddresses },
      fetched: { overview: overviewFetched, addresses: fetchedAddresses },
      overviewStale,
      overviewFallback,
      overviewError,
      failedAddresses: errors.length,
      unavailableAddresses: addresses.filter((a) => results.get(a) === null).length,
      staleAddresses,
      overviewFetchedAt,
      addressFetchedAt,
      cacheReadError: cacheResult.error,
      cacheWriteError,
    },
    errors,
  };
}

// Serialize calls within this module so concurrent refreshes merge cache state in order.
let collectionTail = Promise.resolve();

async function collectLevels(walletAddresses) {
  const addresses = normalizeWalletAddresses(walletAddresses);
  const previous = collectionTail;
  let release;
  collectionTail = new Promise((resolve) => {
    release = resolve;
  });
  await previous;
  try {
    return await collectLevelsLocked(addresses);
  } finally {
    release();
  }
}

module.exports = { collectLevels };
