import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { canAnswer, drawOrder, drawPair, isVote, verdict, voteNames } from "../../lib/arena.ts";

describe("the draw of a blind comparison", () => {
  it("never draws a model against itself, and every ordered pair is as likely", () => {
    // Every combination of a 3 × 2 draw, by hand: six pairs, each exactly once.
    const seen = [];
    for (const a of [0, 1, 2]) {
      for (const b of [0, 1]) {
        const source = [(a + 0.5) / 3, (b + 0.5) / 2];
        seen.push(drawPair(["x", "y", "z"], () => source.shift()).join(""));
      }
    }
    assert.deepEqual(seen.sort(), ["xy", "xz", "yx", "yz", "zx", "zy"]);
  });

  it("needs two models, and stays in the list at the edges of the random source", () => {
    assert.equal(drawPair(["x"]), null);
    assert.deepEqual(drawPair(["x", "y"], () => 0), ["x", "y"]);
    assert.deepEqual(drawPair(["x", "y"], () => 1), ["y", "x"]);
  });

  it("says what was preferred", () => {
    assert.equal(verdict("b", ["x", "y"]), "You preferred y to x.");
    assert.equal(verdict("bad", ["x", "y"]), "Neither x nor y convinced you.");
  });
});

it("who answers first is drawn apart from the sides", () => {
  assert.deepEqual(drawOrder(() => 0.49), [0, 1]);
  assert.deepEqual(drawOrder(() => 0.5), [1, 0]);
});

it("over many draws, every pair and every side comes up about as often", () => {
  // A small generator with a fixed seed: the same draws every time.
  let seed = 42;
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  const counts = {};
  for (let i = 0; i < 12_000; i++) {
    const key = drawPair(["w", "x", "y", "z"], random).join("");
    counts[key] = (counts[key] ?? 0) + 1;
  }
  assert.equal(Object.keys(counts).length, 12);
  for (const [pair, n] of Object.entries(counts)) assert.ok(n > 850 && n < 1150, `${pair}: ${n} of 1000 expected`);
});

it("a model for embeddings isn't drawn, and only the four votes are votes", () => {
  assert.equal(canAnswer("nomic-embed-text:latest"), false);
  assert.equal(canAnswer("gemma2:27b"), true);
  for (const v of ["a", "b", "tie", "bad"]) assert.ok(isVote(v));
  for (const v of ["c", "", null, 1, "toString"]) assert.ok(!isVote(v));
  assert.equal(verdict(null, ["x", "y"]), "This round was between x and y.");
});

it("a kept vote names its models as the page does, and tells the same model on two engines apart", () => {
  const a = { engine: "ollama", model: "x" };
  const b = { engine: "lmstudio", model: "x" };
  const options = [{ choice: a, label: "x · Ollama" }, { choice: b, label: "x · LM Studio" }];
  assert.deepEqual(voteNames({ a, b }, options), ["x · Ollama", "x · LM Studio"]);
  assert.deepEqual(voteNames({ a, b }, []), ["x · ollama", "x · lmstudio"], "both gone");
  assert.deepEqual(voteNames({ a, b: { ...b, model: "y" } }, []), ["x", "y"]);
});
