import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { figuresOf, firstRun, headlineOf, isBenchmarkMode, isUnsteady, MAX_VARIATION, MODES, nextRun, planOf, PROMPT, promptFor, PROTOCOL, SAMPLING, spread } from "../../lib/benchmark.ts";
import { LONG_PROMPT } from "../../lib/benchmark-long.ts";

it("every run has another number of three digits, with another first digit, and none comes back for 900 runs", () => {
  for (const start of [firstRun(() => 0), firstRun(() => 0.9999), 417]) {
    const seen = new Set();
    for (let run = start, i = 0; i < 900; i++) {
      assert.ok(run >= 100 && run <= 999, String(run));
      const next = nextRun(run);
      assert.notEqual(String(next)[0], String(run)[0], `${run} then ${next}`);
      seen.add(run);
      run = next;
    }
    assert.equal(seen.size, 900);
  }
});

it("the protocol is written down as it is run", () => {
  const doc = readFileSync(new URL("../../docs/BENCHMARK.md", import.meta.url), "utf8");
  assert.ok(doc.includes(promptFor(417)), "the prompt, word for word");
  assert.ok(doc.includes(PROMPT));
  assert.match(doc, new RegExp(`Protocol ${PROTOCOL}\\b`));
  for (const value of [`"temperature": ${SAMPLING.temperature}`, `"seed": ${SAMPLING.seed}`, `"num_predict": ${SAMPLING.maxTokens}`]) assert.ok(doc.includes(value), value);
  for (const { label, short, long } of Object.values(MODES)) assert.ok(doc.includes(`| ${label} | ${short} | ${long} |`), label);
  assert.ok(doc.includes("lib/benchmark-long.ts") && doc.includes(LONG_PROMPT.split("\n").at(-1)), "the long prompt");
  assert.ok(doc.includes(`${MAX_VARIATION * 100}%`), "the limit of the variation");
});

it("the long prompt is long enough to time, and fits in a context of 4,096 with the answer", () => {
  const words = LONG_PROMPT.split(/\s+/).length;
  // English takes 1.2 to 1.5 tokens a word.
  assert.ok(words * 1.2 > 1200 && words * 1.5 + SAMPLING.maxTokens < 4096, String(words));
});

it("the modes", () => {
  assert.deepEqual(planOf("quick"), ["short"]);
  assert.deepEqual(planOf("extended"), ["short", "short", "short", "short", "short", "long", "long", "long"]);
  for (const bad of ["toString", "", null, 5, undefined]) assert.equal(isBenchmarkMode(bad), false, String(bad));
});

describe("the figures of a benchmark", () => {
  const run = (number, fields = {}) => ({
    kind: "short", number, tokens: 200, promptTokens: 30, tokensPerSecond: 40, promptPerSecond: 300, firstTokenMs: 100, loadMs: 50, totalMs: 5000, ...fields,
  });

  it("the median of an odd and an even count, of one run, and without what is missing", () => {
    assert.deepEqual(spread([30, 10, 20]), { median: 20, min: 10, max: 30, count: 3 });
    assert.deepEqual(spread([9, 100, 20, 31]), { median: 25.5, min: 9, max: 100, count: 4 });
    assert.deepEqual(spread([42.3]), { median: 42.3, min: 42.3, max: 42.3, count: 1 });
    assert.deepEqual(spread([null, 10, null, 20]), { median: 15, min: 10, max: 20, count: 2 });
    assert.equal(spread([null, null]), null);
    assert.equal(spread([]), null);
  });

  it("the speed is unsteady past a fifth of the median, from three runs on", () => {
    assert.equal(isUnsteady(spread([90, 100, 110])), false, "20% is not past it");
    assert.equal(isUnsteady(spread([89, 100, 110])), true);
    assert.equal(isUnsteady(spread([50, 100])), false, "two runs are too few");
    assert.equal(isUnsteady(null), false);
  });

  it("a run that loaded the model doesn't count for the first token", () => {
    const runs = [run(100, { loadMs: 9000, firstTokenMs: 9100, totalMs: 14000 }), run(467, { firstTokenMs: 120 }), run(834, { firstTokenMs: 140 })];
    assert.deepEqual(figuresOf(runs, 100).firstToken, { median: 130, min: 120, max: 140, count: 2 });
    assert.equal(figuresOf(runs, 100).loadMs, 9000);
    assert.deepEqual(figuresOf(runs, null).firstToken.count, 2, "nor if nobody asked for a cold start");
    assert.equal(figuresOf(runs, null).loadMs, null);
    assert.equal(figuresOf([run(100, { loadMs: 80 })], 100).firstToken, null, "a cold start is one however quick");
    // The engine doesn't say: the first run may have loaded it.
    assert.equal(figuresOf(runs.map((r) => ({ ...r, loadMs: null })), null).firstToken.count, 2);
    assert.deepEqual(headlineOf(runs, 100), { tokens: 200, tokensPerSecond: 40, promptPerSecond: 300, loadMs: 9000, totalMs: 5000 });
    assert.equal(headlineOf(runs, null).loadMs, 50);
  });

  it("the two prompts are kept apart, and only the short one makes the headline", () => {
    const long = (number, promptPerSecond) => run(number, { kind: "long", promptPerSecond, tokensPerSecond: 20, tokens: 300, totalMs: 9000 });
    const runs = [run(100), run(200, { tokensPerSecond: 44, tokens: 211 }), long(300, 800), long(400, 900), long(500, 1000)];
    const figures = figuresOf(runs, null);
    assert.deepEqual(figures.generation, { median: 42, min: 40, max: 44, count: 2 });
    assert.deepEqual(figures.longReading, { median: 900, min: 800, max: 1000, count: 3 });
    assert.deepEqual(figures.longGeneration, { median: 20, min: 20, max: 20, count: 3 });
    assert.deepEqual(headlineOf(runs, null), { tokens: 206, tokensPerSecond: 42, promptPerSecond: 300, loadMs: 50, totalMs: 5000 });
  });

  it("what the engine doesn't say is null, and zero only in the columns", () => {
    const runs = [run(100, { promptPerSecond: null, loadMs: null, firstTokenMs: null })];
    const figures = figuresOf(runs, null);
    assert.deepEqual([figures.reading, figures.firstToken, figures.loadMs, figures.longReading], [null, null, null, null]);
    assert.deepEqual([headlineOf(runs, null).promptPerSecond, headlineOf(runs, null).loadMs], [0, 0]);
    assert.equal(figuresOf([], null).generation, null, "every run failed");
  });
});
