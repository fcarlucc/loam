import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { it } from "node:test";
import { firstRun, nextRun, PROMPT, promptFor, PROTOCOL, SAMPLING } from "../../lib/benchmark.ts";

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
});
