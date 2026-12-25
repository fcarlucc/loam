// Which models the Discover screen lists for a computer, and in which order.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { CATALOG } from "../../lib/catalog.ts";
import { discover, measured, NO_FILTERS, SIZES } from "../../lib/discover.ts";

const model = (name, sizeGb, goodFor = ["chat"], capabilities = []) => ({ name, label: name, sizeGb, goodFor, capabilities });
const list = [model("tiny", 1), model("eyes", 4, ["chat", "vision"], ["vision"]), model("coder", 8, ["coding"], ["tools"]), model("big", 20, ["chat"], ["tools"]), model("huge", 65)];
const names = (memory, filters = {}) => discover(list, memory, { ...NO_FILTERS, ...filters }).map((m) => m.name);

describe("discover", () => {
  it("puts the best fit first and, among equals, the largest", () => {
    assert.deepEqual(names({ kind: "unified", ramGb: 16 }), ["coder", "eyes", "tiny", "huge", "big"]);
    assert.deepEqual(names({ kind: "gpu", ramGb: 32, gpuGb: 6 }), ["tiny", "eyes", "big", "coder", "huge"]);
  });
  it("without the computer's memory, claims no fit and goes by size", () => {
    assert.deepEqual(names(null), ["tiny", "eyes", "coder", "big", "huge"]);
    assert.equal(discover(list, null, NO_FILTERS)[0].fit, null);
  });
  it("combines the filters", () => {
    const mac = { kind: "unified", ramGb: 64 };
    assert.deepEqual(names(mac, { use: "chat", size: "large" }), ["big", "huge"]);
    assert.deepEqual(names(mac, { can: "tools" }), ["big", "coder"]);
    assert.deepEqual(names(mac, { can: "tools", use: "chat" }), ["big"]);
    assert.deepEqual(names(mac, { can: "vision", size: "large" }), []);
  });
  it("puts every size in one group only", () => {
    for (const gb of [0.5, 5, 5.1, 15, 15.1, 100]) assert.equal(SIZES.filter((s) => s.fits(gb)).length, 1, `${gb} GB`);
  });
  it("judges the same model by the computer it is on", () => {
    const fit = (memory) => discover(CATALOG, memory, NO_FILTERS).find((m) => m.name === "qwen3.5:9b").fit;
    assert.equal(fit({ kind: "unified", ramGb: 16 }), "good");
    assert.equal(fit({ kind: "gpu", ramGb: 16, gpuGb: 12 }), "good");
    assert.equal(fit({ kind: "gpu", ramGb: 16, gpuGb: 6 }), "slow");
    assert.equal(fit({ kind: "cpu", ramGb: 16 }), "slow");
    assert.equal(fit({ kind: "unified", ramGb: 8 }), "too-big");
  });
});

it("a measured speed is the latest of that model on that engine, or nothing", () => {
  const run = (engine, name, createdAt, tokensPerSecond) => ({ engine, model: name, createdAt, tokensPerSecond });
  const results = [run("ollama", "a", 2, 20), run("ollama", "a", 3, 30), run("ollama", "a", 1, 10), run("other", "a", 9, 90)];
  assert.equal(measured(results, "ollama", "a").tokensPerSecond, 30);
  assert.equal(measured(results, "ollama", "b"), null);
});
