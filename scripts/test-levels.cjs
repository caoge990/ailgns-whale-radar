#!/usr/bin/env node
"use strict";

// Live smoke test for src/levels.js.
// Usage: node scripts/test-levels.cjs [--refresh]
// --refresh sets LEVELS_CACHE_MS=0 for this run so every value comes from the API.

const { collectLevels } = require("../src/levels");

const ADDRESSES = [
  "0x5F717B03Dbc1Dc32725fDFB1e47043Cbb6b5eDab",
  "0xE98f3366aC45a799531e5E779079b364fABCcC00",
  "0x24853e9303ed3f98ad886645b7c047b5f9898c5d",
];

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function main() {
  if (process.argv.includes("--refresh")) process.env.LEVELS_CACHE_MS = "0";

  const result = await collectLevels(ADDRESSES);
  const expectedAddresses = Array.from(new Set(ADDRESSES.map((address) => address.toLowerCase())));

  console.log("P-level live smoke test");
  console.log(`source: ${result.source}`);
  console.log(`fetchedAt: ${result.fetchedAt}`);
  console.log(
    `overview: currentDay=${result.currentDay} evaluationDay=${result.evaluationDay} evaluated=${result.evaluated}`,
  );
  console.log("distribution:");
  for (const row of result.distribution) {
    console.log(`  P${row.level}: members=${row.members} sharePct=${row.sharePct}%`);
  }
  console.log(`thresholds: ${JSON.stringify(result.thresholds)}`);
  console.log("byAddress:");

  let unevaluated = 0;
  for (const address of expectedAddresses) {
    const record = result.byAddress[address];
    if (record === null) {
      console.log(`  ${address}: REQUEST FAILED`);
      continue;
    }
    console.log(
      `  ${address}: level=${record.level} evaluated=${record.evaluated} reason=${record.reason ?? "null"}`,
    );
    if (record.evaluated === false) {
      unevaluated++;
      assert(
        record.level === null,
        `${address}: evaluated:false must remain a valid record with level:null`,
      );
    }
  }
  console.log(
    `evaluated:false records: ${unevaluated} (valid records, not failures); failed addresses: ${result.errors.length}`,
  );
  console.log(`meta: ${JSON.stringify(result.meta)}`);
  if (result.errors.length > 0) console.log(`errors: ${JSON.stringify(result.errors)}`);

  assert(result.source === "https://awakehelix.io/api/v1/level", "unexpected source URL");
  assert(result.distribution.length > 0, "overview distribution is empty");
  assert(
    result.distribution.every(
      (row) =>
        Number.isFinite(row.level) &&
        Number.isFinite(row.members) &&
        Number.isFinite(row.sharePct),
    ),
    "distribution contains a non-numeric field",
  );
  const memberTotal = result.distribution.reduce((sum, row) => sum + row.members, 0);
  assert(memberTotal === result.evaluated, "distribution members do not add up to evaluated");
  const shareTotal = result.distribution.reduce((sum, row) => sum + row.sharePct, 0);
  assert(Math.abs(shareTotal - 100) < 0.01, "distribution shares do not add up to 100%");
  assert(
    JSON.stringify(Object.keys(result.byAddress)) === JSON.stringify(expectedAddresses),
    "byAddress keys are not the deduplicated lowercase input addresses",
  );
  assert(result.meta.requestedAddresses === expectedAddresses.length, "wrong requested count");
  assert(result.meta.failedAddresses === result.errors.length, "failed address count mismatch");
  assert(
    result.meta.cached.addresses + result.meta.fetched.addresses + result.meta.failedAddresses ===
      expectedAddresses.length,
    "address outcomes do not add up to the requested count",
  );
  assert(result.errors.length === 0, "one or more live wallet requests failed");
  assert(
    result.meta.cacheWriteError === null,
    `cache write failed: ${result.meta.cacheWriteError}`,
  );
  console.log("PASS");
}

main().catch((error) => {
  console.error(`FAILED: ${error.message}`);
  process.exitCode = 1;
});
