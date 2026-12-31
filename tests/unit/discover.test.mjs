// Which models the Discover screen lists for a computer, and in which order.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { CATALOG } from "../../lib/catalog.ts";
import { discover, measured, quickerModel, NO_FILTERS, SIZES } from "../../lib/discover.ts";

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

describe("a speed measured here", () => {
  const mac = { kind: "unified", ramGb: 32, gbPerSecond: 200 };
  const found = (name, speed) => {
    const m = discover(CATALOG, mac, NO_FILTERS, new Map([[name, speed]])).find((m) => m.name === name);
    return [m.fit, m.judged];
  };
  it("says whether a model is slow, in place of the estimate", () => {
    assert.deepEqual(found("qwen3.8:27b", 25), ["good", "measured"]);
    assert.deepEqual(found("qwen3.5:9b", 6), ["slow", "measured"]);
    assert.deepEqual(found("qwen3.5:9b", 10), ["good", "measured"]);
  });
  it("says nothing about memory", () => {
    assert.deepEqual(found("gemma4:26b", 4), ["tight", "estimate"]);
    assert.deepEqual(found("gemma4:31b", 12), ["tight", "estimate"], "not slow after all, but it still nearly fills the memory");
    assert.deepEqual(found("gemma4:31b", 6), ["slow", "measured"]);
    assert.deepEqual(found("gpt-oss:120b", 40), ["too-big", "estimate"]);
  });
});

describe("what to try instead of a slow model", () => {
  const mac = { kind: "unified", ramGb: 32, gbPerSecond: 200 };
  const pick = (slow, { memory = mac, installed = [], speeds = [], catalog } = {}) => quickerModel(slow, { memory, installed, speeds: new Map([[slow, 5], ...speeds]), catalog })?.name;
  it("is one that fits well and has half as much to read, or less", () => {
    assert.equal(pick("qwen3.8:27b"), "gpt-oss:20b");
  });
  it("is an installed one first", () => {
    assert.equal(pick("qwen3.8:27b", { installed: ["qwen3.8:27b", "gemma4:26b-mlx"] }), "gemma4:26b-mlx");
    assert.equal(pick("qwen3.8:27b", { installed: ["muse-glimmer-1.5:30b"] }), "gpt-oss:20b", "as large as the slow one");
  });
  it("is never one that measured slow too", () => {
    assert.notEqual(pick("qwen3.8:27b", { installed: ["gpt-oss:20b"], speeds: [["gpt-oss:20b", 8]] }), "gpt-oss:20b");
  });
  it("is for the same kind of work", () => {
    const catalog = [model("slow", 20, ["coding"]), model("chatty", 6, ["chat"]), model("coder", 4, ["coding"])];
    assert.equal(pick("slow", { catalog }), "coder");
    assert.equal(pick("slow", { catalog: catalog.slice(0, 2) }), undefined);
  });
  it("isn't a build for a Mac elsewhere", () => {
    const pc = { kind: "gpu", ramGb: 32, gpuGb: 24 };
    assert.equal(pick("gemma4:31b", { memory: pc, installed: ["gemma4:12b-mlx"] }), "gemma4:26b");
  });
  it("is a small one for a model that isn't in the list, and nothing for the smallest", () => {
    assert.equal(pick("someone/model:latest"), "qwen3.5:4b");
    assert.equal(pick("lfm3:1.7b"), undefined);
  });
});

it("a measured speed is the latest of that model on that engine, or nothing", () => {
  const run = (engine, name, createdAt, tokensPerSecond) => ({ engine, model: name, createdAt, tokensPerSecond });
  const results = [run("ollama", "a", 2, 20), run("ollama", "a", 3, 30), run("ollama", "a", 1, 10), run("other", "a", 9, 90)];
  assert.equal(measured(results, "ollama", "a").tokensPerSecond, 30);
  assert.equal(measured(results, "ollama", "b"), null);
});
