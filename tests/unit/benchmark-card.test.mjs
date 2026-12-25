import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { cardData, cardJson, cardMarkdown, commonHardware, formatTime, newestProtocol, publicModelName, whyExcluded } from "../../lib/benchmark-card.ts";
import { cardAlt, cardSvg, fitMono } from "../../lib/benchmark-card-svg.ts";

const spread = (median, count = 5) => ({ median, min: median * 0.9, max: median * 1.1, count });
const details = (over = {}) => ({
  mode: "standard",
  planned: { short: 5, long: 0 },
  runs: [],
  failed: 0,
  generation: spread(50),
  reading: spread(600),
  firstToken: spread(150),
  longGeneration: null,
  longReading: null,
  loadMs: 2400,
  settings: { temperature: 0, seed: 42, maxTokens: 300 },
  engine: { name: "Ollama", kind: "ollama", version: "0.20.1" },
  model: { parameters: "8.0B", quantization: "Q4_K_M", contextLength: 8192 },
  hardware: { chip: "Example Chip", memoryBytes: 64 * 1024 ** 3, gpu: { name: "Example GPU", memoryBytes: 16 * 1024 ** 3 }, platform: "linux", arch: "x64" },
  loam: "0.2.0",
  ...over,
});
const result = (over = {}) => ({
  id: 1, engine: "ollama", model: "meadow:8b", createdAt: new Date(2026, 11, 20, 23, 50).getTime(), cold: false,
  tokens: 200, tokensPerSecond: 50, promptPerSecond: 600, loadMs: 90, totalMs: 5000, protocol: 2, details: details(), ...over,
});
const card = (results, hardware = false) => cardData(results, { hardware });
const formats = (data) => ({ json: cardJson(data), markdown: cardMarkdown(data), light: cardSvg(data, { theme: "light" }), dark: cardSvg(data, { theme: "dark" }), alt: cardAlt(data) });

describe("what a card may say", () => {
  // A marker in everything that is private, free text, or not known to this version.
  const d = details();
  const leaky = (model) => result({
    id: 987654321, engine: "SECRET-engine-id", model, hostname: "SECRET-host", chat: "SECRET-chat",
    details: {
      ...d,
      user: "SECRET-user",
      runs: [{ kind: "short", number: 417, tokens: 1, text: "SECRET-reply" }],
      generation: { ...d.generation, note: "SECRET-generation" },
      firstToken: { ...d.firstToken, note: "SECRET-first" },
      engine: { name: "SECRET-engine-name", kind: "openai", version: "http://SECRET-host:8080/v1", baseUrl: "http://SECRET-url" },
      model: { parameters: "SECRET-parameters", quantization: "/SECRET/quantization", contextLength: 8192, path: "/SECRET/path" },
      hardware: { ...d.hardware, hostname: "SECRET-hardware-host", serial: "SECRET-serial", platform: "SECRET-platform", gpu: { ...d.hardware.gpu, uuid: "SECRET-gpu" } },
      loam: "SECRET-version",
    },
  });

  for (const hardware of [false, true]) {
    it(`nothing private is in any format, hardware ${hardware ? "on" : "off"}`, () => {
      const data = card([leaky("/Users/SECRET-name/models/meadow-8b.gguf"), leaky("C:\\Users\\SECRET-name\\quartz.gguf"), leaky("SECRET-registry.example:5000/team/harbor")], hardware);
      assert.equal(data.models.length, 3);
      for (const [format, content] of Object.entries(formats(data))) {
        assert.doesNotMatch(content, /SECRET/i, format);
        assert.doesNotMatch(content, /987654321/, format);
        assert.match(content, /meadow-8b\.gguf/, format);
        assert.equal(content.includes("Example Chip"), hardware, `${format}: the chip`);
        assert.equal(content.includes("Example GPU"), hardware, `${format}: the graphics card`);
      }
      assert.equal(data.models[0].engine.name, "OpenAI-compatible");
    });
  }

  it("the JSON has these fields and no others", () => {
    const { models: [m], hardware, ...rest } = JSON.parse(cardJson(card([leaky("meadow:8b")], true)));
    assert.deepEqual(Object.keys(rest).sort(), ["format", "protocol", "source", "units", "version"]);
    assert.deepEqual(Object.keys(m).sort(), ["date", "engine", "firstTokenMs", "generation", "loadMs", "loam", "mode", "model", "parameters", "quantization", "reading", "readingLong"]);
    assert.deepEqual(Object.keys(m.generation).sort(), ["max", "median", "min", "runs"]);
    assert.deepEqual(Object.keys(m.engine).sort(), ["name", "version"]);
    assert.deepEqual(hardware, { chip: "Example Chip", memoryGb: 64, gpu: { name: "Example GPU", memoryGb: 16 }, os: null });
    assert.equal(m.date, "2026-12-20");
    assert.ok(!("hardware" in JSON.parse(cardJson(card([result()])))));
  });

  it("a preset's name is shown, anything else the user typed is not", () => {
    const name = (engine) => card([result({ details: details({ engine }) })]).models[0].engine.name;
    assert.equal(name({ name: "LM Studio", kind: "openai", version: null }), "LM Studio");
    assert.equal(name({ name: "Anna's LM Studio", kind: "openai", version: null }), "OpenAI-compatible");
    assert.equal(name({ name: "Work", kind: "ollama", version: null }), "Ollama");
    assert.equal(card([result({ engine: "my-server", details: null })]).models[0].engine, null);
  });

  it("a path is cut to its file, a name is left alone", () => {
    for (const [name, shown] of [
      ["meadow:8b", "meadow:8b"],
      ["publisher/meadow:8b", "publisher/meadow:8b"],
      ["hf.co/publisher/Meadow-GGUF:Q4_K_M", "hf.co/publisher/Meadow-GGUF:Q4_K_M"],
      ["/home/anna/meadow.gguf", "meadow.gguf"],
      ["~/models/meadow.gguf", "meadow.gguf"],
      ["./anna/meadow", "meadow"],
      ["anna/meadow.gguf", "meadow.gguf"],
      ["home/anna/models/meadow", "meadow"],
      ["C:\\Users\\anna\\meadow.gguf", "meadow.gguf"],
      ["C:/Users/anna/meadow.gguf", "meadow.gguf"],
      ["\\\\nas\\anna\\meadow", "meadow"],
      ["file:///Users/anna/meadow.gguf", "meadow.gguf"],
      ["registry.example:5000/meadow", "meadow"],
      ["/home/anna/meadow/", "meadow"],
    ]) assert.equal(publicModelName(name), shown, name);
  });
});

describe("which results", () => {
  it("one to five models, the fastest first, and never a sixth", () => {
    for (let n = 1; n <= 6; n++) {
      const data = card(Array.from({ length: n }, (_, i) => result({ id: i, model: `model-${i}`, details: details({ generation: spread(10 + i) }) })));
      const count = Math.min(n, 5);
      assert.equal(data.models.length, count);
      assert.equal(data.models[0].model, `model-${count - 1}`);
      const svg = cardSvg(data, { theme: "dark" });
      for (const m of data.models) assert.ok(svg.includes(m.model), m.model);
      assert.doesNotMatch(svg, /NaN|undefined|null|Infinity/);
    }
  });

  it("protocols are never mixed, and the reading speed of protocol 1 is left out", () => {
    const old = result({ id: 2, model: "old:8b", protocol: 1, details: null, promptPerSecond: 7777 });
    assert.equal(newestProtocol([old, result()]), 2);
    assert.match(whyExcluded(old, 2), /protocol 1/);
    assert.equal(whyExcluded(result(), 2), null);
    assert.deepEqual(card([old, result()]).models.map((m) => m.model), ["meadow:8b"]);
    const alone = card([old]);
    assert.equal(alone.protocol, 1);
    assert.equal(alone.models[0].reading, null);
    for (const [format, content] of Object.entries(formats(alone))) assert.doesNotMatch(content, /7777/, format);
  });

  it("a result without details is a single run, with no range", () => {
    const data = card([result({ details: null })]);
    assert.deepEqual(data.models[0].generation, { median: 50, min: 50, max: 50, runs: 1 });
    assert.equal(data.models[0].loadMs, null, "the model was already loaded");
    assert.equal(card([result({ details: null, cold: true, loadMs: 3000 })]).models[0].loadMs, 3000);
    for (const [format, content] of Object.entries(formats(data))) {
      assert.doesNotMatch(content, /Median|Range|Min to max/, format);
      if (format !== "json") assert.match(content, /Single run/i, format);
    }
  });

  it("missing figures are missing, not zero", () => {
    const data = card([result({ details: details({ reading: null, firstToken: null, loadMs: null, model: { parameters: null, quantization: null, contextLength: null } }) })]);
    const { markdown, dark } = formats(data);
    for (const content of [markdown, dark]) assert.doesNotMatch(content, /Reading|First token|Cold load|null|NaN/);
    const none = result({ tokensPerSecond: 0, details: details({ generation: null }) });
    assert.match(whyExcluded(none, 2), /no generation speed/);
    const empty = card([none]);
    assert.deepEqual(empty.models, []);
    assert.doesNotMatch(cardSvg(empty, { theme: "dark" }), /NaN|undefined/);
  });

  it("hardware is given only when every result was measured on the same", () => {
    assert.equal(commonHardware([]), null);
    assert.equal(commonHardware([result(), result({ details: null })]), null);
    assert.equal(commonHardware([result(), result({ details: details({ hardware: { ...details().hardware, chip: "Another" } }) })]), null);
    assert.equal(commonHardware([result(), result()]).os, "Linux");
  });
});

describe("writing it", () => {
  it("a name is never taken for markup", () => {
    const data = card([result({ model: "a<b>&|`c`\u0007\n[x](y)" })]);
    const { markdown, dark } = formats(data);
    assert.ok(dark.includes("a&lt;b&gt;&amp;|`c`"));
    assert.doesNotMatch(dark, /[\u0000-\u0009\u000b-\u001f]/);
    assert.ok(markdown.includes("a\\<b\\>\\&\\|\\`c\\` \\[x\\](y)"), markdown);
    const row = markdown.split("\n").find((l) => l.includes("a\\<b"));
    const header = markdown.split("\n").find((l) => l.startsWith("| Model"));
    assert.equal(row.split(/(?<!\\)\|/).length, header.split("|").length, "as many cells as columns");
  });

  it("long names are cut to their width with an ellipsis", () => {
    assert.equal(fitMono("short", 20, 600), "short");
    const cut = fitMono("a".repeat(100), 20, 240);
    assert.match(cut, /^a+…$/);
    assert.ok(cut.length <= 20);
    assert.ok(fitMono("模".repeat(50), 20, 240).length <= 10);
    const svg = cardSvg(card([result({ model: `hf.co/publisher/Meadow-${"x".repeat(80)}` }), result()]), { theme: "light" });
    assert.match(svg, />Meadow-x+…</, "the publisher goes before the model does");
  });

  it("a long prompt's reading speed is never called just reading", () => {
    const long = details({ mode: "extended", longReading: spread(333) });
    const two = cardSvg(card([result({ details: long }), result({ id: 2, details: long })]), { theme: "dark" });
    assert.equal(two.match(/Long prompt 333 tok\/s/g).length, 2);
    assert.doesNotMatch(two, /Reading/);
    assert.match(cardSvg(card([result({ details: long })]), { theme: "dark" }), /Reading, long prompt/);
    // One model has only the short one: that is the one they have in common.
    assert.match(cardSvg(card([result({ details: long }), result({ id: 2 })]), { theme: "dark" }), /Reading 600 tok/);
  });

  it("a very slow model has a scale that reads well", () => {
    const svg = cardSvg(card([result({ details: details({ generation: spread(0.25) }) })]), { theme: "dark" });
    assert.match(svg, />0\.3 tok\/s</);
  });

  it("an old single run beside a newer result: no median and no mode claimed for both", () => {
    const { markdown } = formats(card([result({ id: 2, details: null }), result()]));
    assert.match(markdown, /1 to 5 runs per model · Protocol 2/);
    assert.doesNotMatch(markdown, /Median|\bmodes?\b/);
  });

  it("times read well", () => assert.deepEqual([92, 1180, 95_000].map(formatTime), ["92 ms", "1.2 s", "1.6 min"]));
});
