// Where a newcomer stands, and what they are offered: the rules behind the guide of the first run.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ollamaMissing } from "../../scripts/ollama.mjs";
import { fitFor } from "../../lib/catalog.ts";
import { firstRun, starterModels, suggestModel } from "../../lib/first-run.ts";

const ollama = (over = {}) => ({ id: "ollama", name: "Ollama", kind: "ollama", builtin: true, online: true, models: [], supports: { pull: true, power: true }, ...over });
const studio = (over = {}) => ({ id: "lm", name: "LM Studio", kind: "openai", builtin: false, online: true, models: [], supports: { pull: false, power: false }, ...over });
const run = (engines, chats = 0, missing = false) => firstRun({ engines, chats, ollamaMissing: missing });
const mac = (ramGb) => ({ kind: "unified", ramGb });

describe("where a newcomer stands", () => {
  it("says nothing until both the engines and the chats are known", () => {
    assert.equal(run(null), null);
    assert.equal(run([ollama({ online: false })], null), null);
  });
  it("never bothers someone who has chats, whatever the engines do", () => {
    assert.equal(run([ollama()], 1), null);
    assert.equal(run([ollama({ online: false })], 3, true), null);
  });
  it("says that an engine must be installed only when that is known", () => {
    assert.deepEqual(run([ollama({ online: false })], 0, true), { state: "no-engine" });
    assert.equal(run([ollama({ online: false })], 0, false).state, "stopped");
    assert.equal(run([ollama({ online: true })], 0, true).state, "no-models", "installed since the app started");
  });
  it("offers to start Ollama where the app can", () => {
    assert.equal(run([ollama({ online: false })]).canStart, true);
    assert.equal(run([ollama({ online: false, supports: { pull: true, power: false } })]).canStart, false);
  });
  it("without Ollama, points at the engine that was added instead", () => {
    const step = run([ollama({ online: false }), studio({ online: false })], 0, true);
    assert.equal(step.state, "stopped");
    assert.equal(step.engine.name, "LM Studio");
  });
  it("with no model anywhere, prefers the engine that can download one", () => {
    const step = run([studio(), ollama()]);
    assert.deepEqual([step.state, step.engine.name, step.canDownload], ["no-models", "Ollama", true]);
    assert.equal(run([studio(), ollama({ online: false })]).canDownload, false);
  });
  it("is over as soon as any engine has a model", () => {
    assert.equal(run([ollama({ online: false }), studio({ models: ["m"] })]), null);
  });
});

describe("the models offered to start with", () => {
  it("are a quick one and the largest that runs well here, for every size of computer", () => {
    for (const memory of [mac(8), mac(16), mac(32), mac(64), mac(128), { kind: "gpu", ramGb: 32, gpuGb: 12 }, { kind: "cpu", ramGb: 16 }]) {
      const { quick, best } = starterModels(memory);
      assert.equal(fitFor(quick, memory), "good", JSON.stringify(memory));
      if (best) {
        assert.equal(fitFor(best, memory), "good");
        assert.ok(best.sizeGb > quick.sizeGb);
        assert.ok(best.goodFor.includes("chat"), `${best.name} is for one kind of work`);
      }
    }
    assert.ok(starterModels(mac(64)).best.sizeGb > starterModels(mac(16)).best.sizeGb);
  });
  it("leave out what would be slow on this chip", () => {
    assert.equal(starterModels({ ...mac(32), gbPerSecond: 200 }).best.name, "gpt-oss:20b");
  });
  it("are one, the smallest, where nothing runs well", () => {
    assert.deepEqual([starterModels(mac(4)).quick.name, starterModels(mac(4)).best], ["lfm3:1.7b", null]);
  });
});

describe("the model selected when none was used before", () => {
  const m = (model, gb) => ({ engine: "ollama", model, bytes: gb && gb * 1e9 });
  const pick = (models, memory) => suggestModel(models, memory)?.model;
  it("is the largest that runs well, not the first listed nor the largest of all", () => {
    assert.equal(pick([m("huge", 43), m("small", 2), m("middle", 5)], mac(16)), "middle");
  });
  it("is the smallest when none runs well", () => {
    assert.equal(pick([m("huge", 43), m("large", 20)], mac(8)), "large");
  });
  it("isn't a large one that would be slow here, if another fits", () => {
    const m2pro = { ...mac(32), gbPerSecond: 200 };
    assert.equal(pick([m("qwen3.8:27b", 17.7), m("qwen3.5:9b", 6.6)], m2pro), "qwen3.5:9b");
    assert.equal(pick([m("qwen3.8:27b", 17.7), m("gemma4:26b", 18.7)], m2pro), "gemma4:26b", "a mixture of experts, though it is larger");
  });
  it("is never one that only makes embeddings, if there is another", () => {
    assert.equal(pick([m("nomic-embed-text", 0.3), m("unknown", null)], mac(16)), "unknown");
  });
  it("works for engines that don't tell sizes, and for no models at all", () => {
    assert.equal(pick([m("a", null), m("b", null)], mac(16)), "a");
    assert.equal(suggestModel([], mac(16)), null);
  });
  it("is none, and the guide still shows, when what is there can't chat", () => {
    assert.equal(suggestModel([m("nomic-embed-text:latest", 0.3)], mac(16)), null);
    assert.equal(run([ollama({ models: ["nomic-embed-text:latest"] })]).state, "no-models");
    assert.equal(run([ollama({ models: ["nomic-embed-text:latest", "gemma2:2b"] })]), null);
  });
});

it("Ollama counts as missing only when there is no way it is on this computer", () => {
  const url = "http://localhost:11434";
  assert.equal(ollamaMissing({ url, brew: false, bin: null }), true);
  assert.equal(ollamaMissing({ url, brew: true, bin: null }), false);
  assert.equal(ollamaMissing({ url, brew: false, bin: "/usr/bin/ollama" }), false);
  assert.equal(ollamaMissing({ url: "http://192.168.1.5:11434", brew: false, bin: null }), false);
});
