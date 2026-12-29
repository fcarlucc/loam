// Next.js makes requests of its own when the app runs from the source. These tests run Next's real functions with
// Loam's settings, so that an update of Next that changes how they work is noticed.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { NO_VERSION_CHECK } from "../../scripts/launch.mjs";

const require = createRequire(import.meta.url);
const ROOT = fileURLToPath(new URL("../..", import.meta.url));

// Runs `work` and returns the addresses asked for. The real fetch is called only for this computer.
async function requestsOf(work) {
  const asked = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, ...rest) => {
    asked.push(String(url));
    if (new URL(url).hostname !== "127.0.0.1") throw new Error("outside this computer");
    return realFetch(url, ...rest);
  };
  try {
    return { asked, result: await work() };
  } finally {
    globalThis.fetch = realFetch;
  }
}

test("Next doesn't ask for its security advisories", async () => {
  const { PHASE_DEVELOPMENT_SERVER } = require("next/constants");
  const config = await require("next/dist/server/config").default(PHASE_DEVELOPMENT_SERVER, ROOT);
  assert.equal(config.experimental.agentUpgrade, false);
  const { assessUpgrade, getUpgradeContext } = require("next/dist/lib/upgrade/nudge");
  const { asked, result } = await requestsOf(() => assessUpgrade(ROOT, getUpgradeContext(config)));
  assert.deepEqual(asked, []);
  assert.equal(result, null);
});

test("Next's check for a new version never leaves this computer", async () => {
  const { getVersionInfo } = require("next/dist/server/dev/hot-reloader-shared-utils");
  const before = process.env.npm_config_registry;
  Object.assign(process.env, NO_VERSION_CHECK);
  try {
    const { asked, result } = await requestsOf(getVersionInfo);
    assert.equal(asked.length, 1);
    assert.ok(asked[0].startsWith("http://127.0.0.1:9/"), asked[0]);
    assert.equal(result.staleness, "unknown");
    // Not even a connection: fetch refuses the port.
    await assert.rejects(fetch(asked[0]), (e) => e.cause?.message === "bad port");
  } finally {
    if (before === undefined) delete process.env.npm_config_registry;
    else process.env.npm_config_registry = before;
  }
});
